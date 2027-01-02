import express from 'express';
import { spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import dotenv from 'dotenv';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  deleteCalibImage,
  deleteProject,
  deleteProjectModel,
  ensureDefaultProject,
  getCalibImagePath,
  listCalibImages,
  projectExists,
  readProjectBuildStatus,
  readProjectBundle,
  renameProject,
  resolveProjectDir,
  resolveSafeProjectFile,
  sanitizeSlug,
  saveCalibImages,
  saveProjectModelBinary,
  writeProjectBundleToDisk,
  writeSingleProjectFile,
} from './src/server/projectStore.ts';
import {
  analyzeOnnxFileOnDisk,
  deploySingleModelToBoard,
  detectTpuMlirEnv,
  extractModelLabels,
  readMlirWorkState,
  readSavedModelLabels,
  runModelCalibration,
  runModelDeploy,
  runModelTransform,
  runOnnxDowngrade,
  runPtToOnnx,
  setupTpuMlirEnv,
} from './src/server/tpuMlir.ts';
import {
  closeDb,
  deleteWebUiVariant,
  getWebUiLayout,
  listProjectsIndex,
  listRecentBuilds,
  listWebUiVariants,
  queryDetectionEvents,
  recordDetectionEvent,
  saveWebUiLayout,
  saveWebUiVariant,
} from './src/server/db.ts';
import {
  BoardLogSource,
  CameraConnector,
  CameraSetupAction,
  checkBoardConnection,
  controlBoardApp,
  deleteBoardFile,
  detectToolchains,
  downloadBoardFile,
  downloadBoardFolderZip,
  fetchBoardLogs,
  rebootBoard,
  generateLocalSshKey,
  getCachedToolchains,
  installBoardRunnerAndMqtt,
  installSshKeyToBoard,
  listBoardFiles,
  listRemoteBoardDir,
  listRemoteBoardModels,
  probeRtspEndpoint,
  runProjectBuild,
  runRealDeploy,
  setupBoardCameraOv5647,
  validateBoardTarget,
} from './src/server/toolchain.ts';
import { BoardMqttBridge } from './src/server/boardRunner.ts';
import { askEmbeddedAssistant } from './src/server/gemini.ts';
import {
  closeAllWebRtcSessions,
  createWebRtcAnswer,
  getWebRtcStats,
  isFfmpegAvailable,
  setWebRtcLogger,
  stopWebRtcSession,
  validateRtspUrl,
} from './src/server/webrtcBridge.ts';
import { ConsoleEntry, ProjectBundle } from './src/shared/types.ts';
import { STUDIO_PRESETS } from './src/shared/presets.ts';
import { APP_ROOT, APP_ROOT_SOURCE, DIST_DIR, DOTENV_PATH } from './src/server/paths.ts';

dotenv.config({ path: DOTENV_PATH });

const PORT = Number(process.env.PORT ?? 3000);

function logServer(level: 'INFO' | 'WARN' | 'ERROR', msg: string) {
  const ts = new Date().toISOString();
  const fn = level === 'ERROR' ? console.error : level === 'WARN' ? console.warn : console.log;
  fn(`[${ts}] [${level}] ${msg}`);
}

async function startServer() {
  setWebRtcLogger(logServer);
  logServer('INFO', `App root: ${APP_ROOT} (source=${APP_ROOT_SOURCE})`);
  ensureDefaultProject();
  const initialToolchains = await detectToolchains(true);
  logServer(
    'INFO',
    `Toolchains detected: bigCoreGcc=${initialToolchains.bigCoreGcc}, littleCoreGcc=${initialToolchains.littleCoreGcc}, sdcc=${initialToolchains.sdcc}, ssh=${initialToolchains.ssh}, scp=${initialToolchains.scp}, ffprobe=${initialToolchains.ffprobe}`
  );

  const app = express();
  app.disable('x-powered-by');
  // 96 MB allows full 64 MB binary model payloads after ~33% Base64 expansion
  app.use(express.json({ limit: '96mb' }));

  // Lightweight structured API request logger
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/')) {
      next();
      return;
    }
    const start = Date.now();
    res.on('finish', () => {
      const ms = Date.now() - start;
      logServer(res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO', `${req.method} ${req.path} ${res.statusCode} (${ms}ms)`);
    });
    next();
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const clients = new Set<WebSocket>();
  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.send(
      JSON.stringify({
        type: 'connected',
        payload: {
          toolchains: getCachedToolchains(),
          timestamp: new Date().toISOString(),
        },
      })
    );
    ws.on('error', (err) => {
      logServer('WARN', `WebSocket client error: ${err.message}`);
    });
    ws.on('close', () => clients.delete(ws));
  });
  wss.on('error', (err) => {
    logServer('ERROR', `WebSocket server error: ${err.message}`);
  });

  const broadcast = (type: string, payload: unknown) => {
    const msg = JSON.stringify({ type, payload });
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msg);
      }
    }
  };

  let activeProjectSlug = 'ov5647-ai-rtsp-pwm';
  let lastHistoryWriteMs = 0;

  const mqttBridge = new BoardMqttBridge({
    onTelemetry: (data) => {
      broadcast('telemetry', data);
    },
    onDetections: (data) => {
      broadcast('detections', data);
      const now = Date.now();
      if (data?.boxes && data.boxes.length > 0 && now - lastHistoryWriteMs >= 500) {
        lastHistoryWriteMs = now;
        try {
          for (const box of data.boxes.slice(0, 10)) {
            recordDetectionEvent({
              projectSlug: activeProjectSlug,
              label: box.label || 'object',
              classId: Number(box.id ?? 0),
              score: Number(box.score ?? 0),
              box: { x: box.x, y: box.y, w: box.w, h: box.h },
              fps: Number(data.fps ?? 0),
              boxCount: data.boxes.length,
            });
          }
        } catch {
          // non-fatal SQLite insert error
        }
      }
    },
    onStatus: (connected, host, port) => {
      broadcast('telemetry', { mqttConnected: connected });
      if (host) {
        logServer(connected ? 'INFO' : 'WARN', `MQTT bridge ${connected ? 'connected' : 'disconnected'} (${host}:${port})`);
      }
    },
    onLog: (level, message) => {
      broadcast('console', {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        channel: 'build',
        level: level === 'ok' ? 'OK' : level === 'error' ? 'ERROR' : level === 'warn' ? 'WARN' : 'INFO',
        text: message,
      });
    },
  });

  // REST API Routes
  app.get('/api/health', async (_req, res) => {
    const toolchains = getCachedToolchains();
    res.json({
      ok: true,
      toolchains,
      projects: listProjectsIndex().length,
      uptimeSec: Math.round(process.uptime()),
    });
  });

  app.get('/api/toolchains', async (req, res) => {
    const refresh = req.query.refresh === '1';
    const toolchains = await detectToolchains(refresh);
    broadcast('connected', { toolchains, timestamp: new Date().toISOString() });
    res.json({ toolchains });
  });

  app.get('/api/presets', (_req, res) => {
    res.json({ presets: STUDIO_PRESETS });
  });

  app.get('/api/projects', (_req, res) => {
    const projects = listProjectsIndex().map((p) => {
      try {
        return { ...p, buildStatus: readProjectBuildStatus(p.slug) };
      } catch {
        return { ...p, buildStatus: { hasArtifacts: false, artifacts: [] } };
      }
    });
    res.json({ projects });
  });

  app.get('/api/projects/:slug', (req, res) => {
    try {
      const bundle = readProjectBundle(req.params.slug);
      activeProjectSlug = bundle.project.slug;
      res.json(bundle);
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post('/api/projects', (req, res) => {
    try {
      const body = req.body as ProjectBundle & { createOnly?: boolean };
      if (!body?.project?.slug || !body?.project?.name || !Array.isArray(body?.graph?.nodes)) {
        res.status(400).json({ error: 'Invalid project payload: slug, name, and graph.nodes are required.' });
        return;
      }
      const safeSlug = sanitizeSlug(body.project.slug);
      if (body.createOnly && projectExists(safeSlug)) {
        res.status(409).json({ error: `Project with slug "${safeSlug}" already exists. Choose a different name or slug.` });
        return;
      }
      body.project.slug = safeSlug;
      const saved = writeProjectBundleToDisk(body);
      activeProjectSlug = saved.project.slug;
      res.json(saved);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/projects/:slug', (req, res) => {
    try {
      const { name } = req.body as { name?: string };
      const updated = renameProject(req.params.slug, String(name || ''));
      res.json({ ok: true, project: updated });
    } catch (err) {
      const msg = (err as Error).message;
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.delete('/api/projects/:slug', (req, res) => {
    try {
      deleteProject(req.params.slug);
      res.json({ ok: true, slug: sanitizeSlug(req.params.slug) });
    } catch (err) {
      const msg = (err as Error).message;
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.put('/api/projects/:slug/file', (req, res) => {
    try {
      const { path: relPath, content } = req.body as { path?: string; content?: string };
      if (!relPath || typeof content !== 'string') {
        res.status(400).json({ error: 'Missing path or content' });
        return;
      }
      writeSingleProjectFile(req.params.slug, relPath, content);
      res.json({ ok: true, path: relPath });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/models', async (req, res) => {
    try {
      const { name, contentBase64, inputSize, quantization } = req.body as {
        name?: string;
        contentBase64?: string;
        inputSize?: string;
        quantization?: string;
      };
      if (!name || !contentBase64) {
        res.status(400).json({ error: 'Real model file (name and contentBase64) is required.' });
        return;
      }
      const models = saveProjectModelBinary(req.params.slug, {
        name,
        contentBase64,
        inputSize: String(inputSize || '640x640'),
        quantization: String(quantization || 'INT8'),
      });
      const isPt = name.toLowerCase().endsWith('.pt');
      let ptConvert: { ok: boolean; outputFile?: string; error?: string } | undefined;
      if (isPt) {
        ptConvert = await runPtToOnnx(
          req.params.slug,
          name,
          (entry: ConsoleEntry) => broadcast('console', entry),
          Number((String(inputSize || '640x640').split('x')[1] || '640')) || 640
        );
        // runPtToOnnx rewrites models.json with the converted .onnx entry,
        // so the list captured above is stale — re-read it.
        return res.json({ ok: true, models: readProjectBundle(req.params.slug).models, ptConvert });
      }
      res.json({ ok: true, models, ptConvert });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/mlir/convert-pt', async (req, res) => {
    try {
      const { modelFile, imgsz } = (req.body || {}) as { modelFile?: string; imgsz?: number };
      const result = await runPtToOnnx(
        req.params.slug,
        String(modelFile || ''),
        (entry: ConsoleEntry) => broadcast('console', entry),
        Number(imgsz || 640)
      );
      const models = readProjectBundle(req.params.slug).models;
      const state = readMlirWorkState(req.params.slug);
      res.status(result.ok ? 200 : 422).json({ ...result, models, state });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.delete('/api/projects/:slug/models/:name', (req, res) => {
    try {
      const models = deleteProjectModel(req.params.slug, req.params.name);
      res.json({ ok: true, models });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/models/:name/deploy', async (req, res) => {
    try {
      const { boardIp, sshUser, sshPort } = (req.body || {}) as {
        boardIp?: string;
        sshUser?: string;
        sshPort?: number;
      };
      const result = await deploySingleModelToBoard(
        req.params.slug,
        req.params.name,
        (entry: ConsoleEntry) => broadcast('console', entry),
        { boardIp, sshUser, sshPort }
      );
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/projects/:slug/models/labels', (req, res) => {
    try {
      const name = String(req.query.name || '');
      const result = readSavedModelLabels(req.params.slug, name);
      res.json({ ok: true, labels: result.labels, file: result.file || null });
    } catch (err) {
      res.status(400).json({ ok: false, labels: [], error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/models/extract-labels', async (req, res) => {
    try {
      const { fileName } = (req.body || {}) as { fileName?: string };
      const result = await extractModelLabels(
        req.params.slug,
        String(fileName || ''),
        (entry: ConsoleEntry) => broadcast('console', entry)
      );
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, labels: [], error: (err as Error).message });
    }
  });

  // TPU-MLIR 1.7 environment & pipeline endpoints
  app.get('/api/tpu-mlir/status', async (_req, res) => {
    try {
      const status = await detectTpuMlirEnv();
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/tpu-mlir/setup', async (_req, res) => {
    try {
      const result = await setupTpuMlirEnv((entry: ConsoleEntry) => broadcast('console', entry));
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  // Calibration image dataset endpoints (INT8 only; >= 10 images)
  app.get('/api/projects/:slug/calib', (req, res) => {
    try {
      const images = listCalibImages(req.params.slug);
      res.json({ ok: true, images });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/calib', (req, res) => {
    try {
      const { images } = (req.body || {}) as {
        images?: Array<{ name: string; contentBase64: string }>;
      };
      const saved = saveCalibImages(req.params.slug, Array.isArray(images) ? images : []);
      res.json({ ok: true, images: saved });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/projects/:slug/calib/file/:name', (req, res) => {
    try {
      const filePath = getCalibImagePath(req.params.slug, req.params.name);
      if (!filePath) {
        res.status(404).json({ error: 'Calibration image not found' });
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.sendFile(filePath);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/projects/:slug/calib/:name', (req, res) => {
    try {
      const images = deleteCalibImage(req.params.slug, req.params.name);
      res.json({ ok: true, images });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/projects/:slug/mlir/state', (req, res) => {
    try {
      const state = readMlirWorkState(req.params.slug);
      const calibCount = listCalibImages(req.params.slug).length;
      res.json({ ok: true, state, calibCount });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/mlir/analyze', (req, res) => {
    try {
      const { modelFile } = (req.body || {}) as { modelFile?: string };
      const safeName = path.basename(String(modelFile || '').trim());
      if (!safeName || !safeName.toLowerCase().endsWith('.onnx')) {
        res.status(400).json({ ok: false, error: 'File ONNX tidak valid.' });
        return;
      }
      const absPath = resolveSafeProjectFile(req.params.slug, `models/${safeName}`);
      const analysis = analyzeOnnxFileOnDisk(absPath);
      res.json({ ok: true, analysis });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/mlir/downgrade', async (req, res) => {
    try {
      const { modelFile } = (req.body || {}) as { modelFile?: string };
      const result = await runOnnxDowngrade(
        req.params.slug,
        String(modelFile || ''),
        (entry: ConsoleEntry) => broadcast('console', entry)
      );
      const models = readProjectBundle(req.params.slug).models;
      const state = readMlirWorkState(req.params.slug);
      res.status(result.ok ? 200 : 422).json({ ...result, models, state });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/mlir/transform', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        modelName?: string;
        sourceOnnx?: string;
        inputShapes?: string;
        mean?: string;
        scale?: string;
        pixelFormat?: 'rgb' | 'bgr';
        keepAspectRatio?: boolean;
        outputNames?: string;
      };
      const result = await runModelTransform(
        req.params.slug,
        {
          modelName: String(body.modelName || ''),
          sourceOnnx: String(body.sourceOnnx || ''),
          inputShapes: String(body.inputShapes || ''),
          mean: String(body.mean || ''),
          scale: String(body.scale || ''),
          pixelFormat: body.pixelFormat === 'bgr' ? 'bgr' : 'rgb',
          keepAspectRatio: Boolean(body.keepAspectRatio),
          outputNames: body.outputNames ? String(body.outputNames) : '',
        },
        (entry: ConsoleEntry) => broadcast('console', entry)
      );
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/mlir/calibrate', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        modelName?: string;
        inputNum?: number;
        tableFile?: string;
      };
      const result = await runModelCalibration(
        req.params.slug,
        {
          modelName: body.modelName ? String(body.modelName) : undefined,
          inputNum: Number(body.inputNum || 10),
          tableFile: body.tableFile ? String(body.tableFile) : undefined,
        },
        (entry: ConsoleEntry) => broadcast('console', entry)
      );
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/mlir/deploy', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        quantize?: 'INT8' | 'F16' | 'BF16';
        quantInput?: boolean;
        customizationFormat?: 'RGB_PLANAR' | 'BGR_PLANAR' | 'RGB_PACKED' | 'BGR_PACKED';
        fusePreprocess?: boolean;
        alignedInput?: boolean;
        outputModel?: string;
      };
      const result = await runModelDeploy(
        req.params.slug,
        {
          quantize: body.quantize === 'F16' || body.quantize === 'BF16' ? body.quantize : 'INT8',
          quantInput: Boolean(body.quantInput),
          customizationFormat:
            body.customizationFormat === 'BGR_PLANAR' ||
            body.customizationFormat === 'RGB_PACKED' ||
            body.customizationFormat === 'BGR_PACKED'
              ? body.customizationFormat
              : 'RGB_PLANAR',
          fusePreprocess: Boolean(body.fusePreprocess),
          alignedInput: Boolean(body.alignedInput),
          outputModel: body.outputModel ? String(body.outputModel) : undefined,
        },
        (entry: ConsoleEntry) => broadcast('console', entry)
      );
      const models = readProjectBundle(req.params.slug).models;
      res.status(result.ok ? 200 : 422).json({ ...result, models });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/builds', (req, res) => {
    const slug = typeof req.query.slug === 'string' ? req.query.slug : undefined;
    res.json({ builds: listRecentBuilds(slug) });
  });

  app.post('/api/build', async (req, res) => {
    try {
      const { slug, target } = req.body as {
        slug?: string;
        target?: 'big_core' | 'little_core' | 'mcu_8051' | 'all';
      };
      if (!slug) {
        res.status(400).json({ error: 'Project slug is required' });
        return;
      }
      const allowedTargets = new Set(['big_core', 'little_core', 'mcu_8051', 'all']);
      const safeTarget = allowedTargets.has(target ?? '') ? (target as 'big_core' | 'little_core' | 'mcu_8051' | 'all') : 'big_core';
      const result = await runProjectBuild(
        slug,
        safeTarget,
        (entry: ConsoleEntry) => broadcast('console', entry)
      );
      res.status(result.success ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/deploy', async (req, res) => {
    try {
      const { slug, boardIp, sshUser, sshPort } = req.body as {
        slug?: string;
        boardIp?: string;
        sshUser?: string;
        sshPort?: number;
      };
      if (!slug) {
        res.status(400).json({ error: 'Project slug is required' });
        return;
      }
      const result = await runRealDeploy(
        slug,
        boardIp || '',
        (entry: ConsoleEntry) => broadcast('console', entry),
        { sshUser, sshPort }
      );
      if (result.ok && boardIp) {
        const valid = validateBoardTarget(boardIp, 1883, { allowPrivateLan: true });
        if (valid.ok) {
          mqttBridge.connect(valid.ip, 1883);
        }
      }
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/board/check', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
      };
      const status = await checkBoardConnection(
        String(boardIp || ''),
        Number(sshPort || 22),
        String(sshUser || 'root')
      );
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/board/ssh-key/generate', async (_req, res) => {
    try {
      const result = await generateLocalSshKey();
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/board/ssh-key/install', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser, password } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
        password?: string;
      };
      // Never log or persist password
      const result = await installSshKeyToBoard({
        boardIp: String(boardIp || ''),
        sshPort: Number(sshPort || 22),
        sshUser: String(sshUser || 'root'),
        password: typeof password === 'string' ? password : '',
      });
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/board/runner/install', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
      };
      const result = await installBoardRunnerAndMqtt(
        String(boardIp || ''),
        (entry: ConsoleEntry) => broadcast('console', entry),
        { sshUser, sshPort }
      );
      if (result.ok) {
        const valid = validateBoardTarget(String(boardIp || ''), 1883, { allowPrivateLan: true });
        if (valid.ok) {
          mqttBridge.connect(valid.ip, 1883);
        }
      }
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/board/app/control', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser, action } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
        action?: 'start' | 'stop' | 'restart' | 'status';
      };
      const allowed = new Set(['start', 'stop', 'restart', 'status']);
      const safeAction = allowed.has(action ?? '') ? (action as 'start' | 'stop' | 'restart' | 'status') : 'status';
      const result = await controlBoardApp(String(boardIp || ''), safeAction, { sshUser, sshPort });
      if (result.ok && result.status) {
        broadcast('telemetry', {
          appRunning: Boolean(result.status.app_running),
          appPid: Number(result.status.app_pid ?? 0),
          runnerInstalled: true,
        });
      }
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/board/reboot', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
      };
      const result = await rebootBoard(String(boardIp || ''), { sshUser, sshPort });
      if (result.ok) {
        broadcast('telemetry', { appRunning: false, appPid: 0 });
        broadcast('console', {
          id: `reboot-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          channel: 'build',
          level: 'WARN',
          text: `Reboot signal sent to ${String(boardIp || '')}. Waiting for board to come back online...`,
        });
      }
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/board/camera/setup', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser, action, connector } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
        action?: CameraSetupAction;
        connector?: CameraConnector;
      };
      const allowedActions = new Set<CameraSetupAction>(['detect', 'configure', 'test_start', 'test_stop']);
      const safeAction = allowedActions.has(action as CameraSetupAction)
        ? (action as CameraSetupAction)
        : 'detect';
      const safeConnector: CameraConnector = connector === 'J1' ? 'J1' : 'J2';
      const result = await setupBoardCameraOv5647(String(boardIp || ''), safeAction, {
        connector: safeConnector,
        sshUser,
        sshPort,
        onLog: (entry: ConsoleEntry) => broadcast('console', entry),
      });
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/board/logs', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser, source, lines } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
        source?: BoardLogSource;
        lines?: number;
      };
      const allowed = new Set<BoardLogSource>(['runtime', 'app', 'dmesg', 'syslog', 'mqtt', 'ps']);
      if (source !== undefined && !allowed.has(source)) {
        res.status(400).json({ ok: false, error: 'Invalid log source.' });
        return;
      }
      const result = await fetchBoardLogs(String(boardIp || ''), {
        source,
        lines,
        sshUser,
        sshPort,
      });
      if (result.ok && result.summary) {
        broadcast('telemetry', {
          appRunning: result.summary.appRunning,
          appPid: result.summary.appPid,
        });
      }
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/board/models', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
      };
      const result = await listRemoteBoardModels(String(boardIp || ''), {
        sshUser,
        sshPort,
      });
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, models: [], error: (err as Error).message });
    }
  });

  app.post('/api/board/browse', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser, dir } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
        dir?: string;
      };
      const result = await listRemoteBoardDir(String(boardIp || ''), String(dir || '/mnt/data/models'), {
        sshUser,
        sshPort,
      });
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, currentPath: '/', parentPath: null, entries: [], error: (err as Error).message });
    }
  });

  app.post('/api/board/files/list', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser, dir } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
        dir?: string;
      };
      const result = await listBoardFiles(String(boardIp || ''), String(dir || '/mnt/data/'), {
        sshUser,
        sshPort,
      });
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        currentPath: '/mnt/data',
        parentPath: '/mnt',
        entries: [],
        error: (err as Error).message,
      });
    }
  });

  app.post('/api/board/files/download', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser, filePath } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
        filePath?: string;
      };
      const result = await downloadBoardFile(String(boardIp || ''), String(filePath || ''), {
        sshUser,
        sshPort,
      });
      if (!result.ok || !result.data) {
        res.status(422).json({ ok: false, error: result.error || 'Failed to download file.' });
        return;
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${result.fileName.replace(/["\r\n]/g, '_')}"`
      );
      res.send(result.data);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/board/files/download-folder', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser, folderPath } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
        folderPath?: string;
      };
      const result = await downloadBoardFolderZip(String(boardIp || ''), String(folderPath || ''), {
        sshUser,
        sshPort,
      });
      if (!result.ok || !result.data) {
        res.status(422).json({ ok: false, error: result.error || 'Failed to zip and download folder.' });
        return;
      }
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${result.fileName.replace(/["\r\n]/g, '_')}"`
      );
      res.send(result.data);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/board/files/delete', async (req, res) => {
    try {
      const { boardIp, sshPort, sshUser, filePath } = req.body as {
        boardIp?: string;
        sshPort?: number;
        sshUser?: string;
        filePath?: string;
      };
      const result = await deleteBoardFile(String(boardIp || ''), String(filePath || ''), {
        sshUser,
        sshPort,
      });
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/board/mqtt/connect', (req, res) => {
    const { boardIp, port } = req.body as { boardIp?: string; port?: number };
    const safePort = Number(port || 1883);
    const valid = validateBoardTarget(String(boardIp || ''), safePort, { allowPrivateLan: true });
    if (!valid.ok) {
      res.status(400).json({ ok: false, error: valid.error });
      return;
    }
    mqttBridge.connect(valid.ip, valid.port);
    res.json({ ok: true, target: mqttBridge.getTarget() });
  });

  app.get('/api/board/mqtt/status', (_req, res) => {
    res.json({ ok: true, ...mqttBridge.getTarget() });
  });

  app.post('/api/board/config', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const payload: Record<string, unknown> = {};
    if (typeof body.conf === 'number' && Number.isFinite(body.conf)) {
      payload.conf = Math.max(0.05, Math.min(0.99, Number(body.conf.toFixed(2))));
    }
    if (typeof body.iou === 'number' && Number.isFinite(body.iou)) {
      payload.iou = Math.max(0.05, Math.min(0.99, Number(body.iou.toFixed(2))));
    }
    if (body.osd_mode === 'direct_yuv' || body.osd_mode === 'mqtt_only') {
      payload.osd_mode = body.osd_mode;
    }
    if (typeof body.show_bbox === 'boolean') payload.show_bbox = body.show_bbox;
    if (typeof body.show_labels === 'boolean') payload.show_labels = body.show_labels;
    if (typeof body.show_hud === 'boolean') payload.show_hud = body.show_hud;

    if (Object.keys(payload).length === 0) {
      res.status(400).json({ ok: false, error: 'No valid live configuration fields provided.' });
      return;
    }

    const published = mqttBridge.publish('duos/config/set', payload);
    res.json({ ok: published, published, payload, connected: mqttBridge.isConnected() });
  });

  app.get('/api/stream/status', async (req, res) => {
    try {
      const ip = typeof req.query.ip === 'string' ? req.query.ip : '192.168.42.1';
      const port = typeof req.query.port === 'string' ? Number(req.query.port) : 554;
      const streamPath = typeof req.query.path === 'string' ? req.query.path : '/live';
      const result = await probeRtspEndpoint(ip, Number.isFinite(port) ? port : 554, streamPath);
      res.json(result);
    } catch (err) {
      res.status(500).json({ reachable: false, error: (err as Error).message });
    }
  });

  app.post('/api/stream/webrtc/offer', async (req, res) => {
    try {
      const { rtspUrl, sdp, type, previousSessionId } = req.body as {
        rtspUrl?: string;
        sdp?: string;
        type?: 'offer';
        previousSessionId?: string;
      };
      if (!rtspUrl || !sdp) {
        res.status(400).json({ error: 'rtspUrl and SDP offer are required.' });
        return;
      }
      const answer = await createWebRtcAnswer({
        rtspUrl,
        sdp,
        type,
        previousSessionId,
      });
      res.json(answer);
    } catch (err) {
      res.status(422).json({ error: (err as Error).message });
    }
  });

  app.post('/api/stream/webrtc/stop', (req, res) => {
    const { sessionId } = req.body as { sessionId?: string };
    const stopped = stopWebRtcSession(String(sessionId || ''));
    res.json({ ok: true, stopped });
  });

  app.get('/api/stream/webrtc/stats', (_req, res) => {
    res.json(getWebRtcStats());
  });

  // Helper: capture one real JPEG frame from an RTSP URL via ffmpeg
  const captureRtspJpeg = async (safeRtspUrl: string, timeoutMs = 8000): Promise<Buffer> => {
    return new Promise((resolve, reject) => {
      const ff = spawn(
        'ffmpeg',
        ['-loglevel', 'error', '-rtsp_transport', 'tcp', '-i', safeRtspUrl, '-frames:v', '1', '-q:v', '4', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      const chunks: Buffer[] = [];
      let stderr = '';
      const timer = setTimeout(() => {
        try { ff.kill('SIGKILL'); } catch { /* ignore */ }
        reject(new Error('Timed out waiting for JPEG frame from RTSP stream.'));
      }, timeoutMs);
      ff.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
      ff.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
      ff.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      ff.on('close', (code) => {
        clearTimeout(timer);
        const buf = Buffer.concat(chunks);
        if (code === 0 && buf.length > 0) {
          resolve(buf);
        } else {
          reject(new Error(stderr.trim() || `ffmpeg exited with code ${code}`));
        }
      });
    });
  };

  app.get('/api/stream/mjpeg', async (req, res) => {
    const rawUrl = String(req.query.rtspUrl || '');
    const fps = Math.max(1, Math.min(25, Math.round(Number(req.query.fps || 10))));
    const valid = validateRtspUrl(rawUrl);
    if (!valid.ok) {
      res.status(400).json({ ok: false, error: valid.error });
      return;
    }
    if (!(await isFfmpegAvailable())) {
      res.status(503).json({ ok: false, error: 'ffmpeg is not installed on the host server; MJPEG bridge unavailable.' });
      return;
    }

    res.setHeader('Content-Type', 'multipart/x-mixed-replace; boundary=frame');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Connection', 'close');

    const ff = spawn(
      'ffmpeg',
      [
        '-loglevel', 'error',
        '-rtsp_transport', 'tcp',
        '-i', valid.url,
        '-vf', `fps=${fps}`,
        '-q:v', '5',
        '-f', 'image2pipe',
        '-vcodec', 'mjpeg',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    const SOI = Buffer.from([0xff, 0xd8]);
    const EOI = Buffer.from([0xff, 0xd9]);
    let buf = Buffer.alloc(0);
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      try { ff.kill('SIGTERM'); } catch { /* ignore */ }
    };

    ff.stdout.on('data', (chunk: Buffer) => {
      if (closed) return;
      buf = Buffer.concat([buf, chunk]);
      // Cap buffer to avoid runaway memory if stream is malformed
      if (buf.length > 8 * 1024 * 1024) {
        buf = Buffer.alloc(0);
        return;
      }
      while (true) {
        const start = buf.indexOf(SOI);
        if (start < 0) break;
        const end = buf.indexOf(EOI, start + 2);
        if (end < 0) break;
        const frame = buf.subarray(start, end + 2);
        buf = buf.subarray(end + 2);
        try {
          res.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`);
          res.write(frame);
          res.write('\r\n');
        } catch {
          cleanup();
          break;
        }
      }
    });

    ff.on('error', () => {
      cleanup();
      if (!res.headersSent) res.status(502).json({ ok: false, error: 'Failed to launch ffmpeg MJPEG worker.' });
      else res.end();
    });
    ff.on('close', () => {
      closed = true;
      if (!res.writableEnded) res.end();
    });
    req.on('close', cleanup);
  });

  app.get('/api/stream/snapshot', async (req, res) => {
    const rawUrl = String(req.query.rtspUrl || '');
    const valid = validateRtspUrl(rawUrl);
    if (!valid.ok) {
      res.status(400).json({ ok: false, error: valid.error });
      return;
    }
    if (!(await isFfmpegAvailable())) {
      res.status(503).json({ ok: false, error: 'ffmpeg is not installed on the host server.' });
      return;
    }
    try {
      const jpeg = await captureRtspJpeg(valid.url);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.send(jpeg);
    } catch (err) {
      res.status(502).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/projects/:slug/recordings', (req, res) => {
    try {
      const recDir = path.join(resolveProjectDir(req.params.slug), 'recordings');
      if (!fs.existsSync(recDir)) {
        res.json({ ok: true, files: [] });
        return;
      }
      const files = fs
        .readdirSync(recDir)
        .filter((f) => /\.(jpe?g|png|mp4|mkv|h264|h265)$/i.test(f))
        .map((name) => {
          const stat = fs.statSync(path.join(recDir, name));
          return { name, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      res.json({ ok: true, files });
    } catch (err) {
      res.status(400).json({ ok: false, files: [], error: (err as Error).message });
    }
  });

  app.get('/api/projects/:slug/recordings/file/:name', (req, res) => {
    try {
      const safeName = path.basename(String(req.params.name || ''));
      if (!safeName || !/\.(jpe?g|png|mp4|mkv)$/i.test(safeName)) {
        res.status(400).json({ error: 'Invalid recording filename' });
        return;
      }
      const absPath = resolveSafeProjectFile(req.params.slug, `recordings/${safeName}`);
      if (!fs.existsSync(absPath)) {
        res.status(404).json({ error: 'Recording not found' });
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(absPath);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/projects/:slug/recordings/snapshot', async (req, res) => {
    try {
      const { rtspUrl } = (req.body || {}) as { rtspUrl?: string };
      const valid = validateRtspUrl(String(rtspUrl || ''));
      if (!valid.ok) {
        res.status(400).json({ ok: false, error: valid.error });
        return;
      }
      if (!(await isFfmpegAvailable())) {
        res.status(503).json({ ok: false, error: 'ffmpeg is not installed on the host server.' });
        return;
      }
      const jpeg = await captureRtspJpeg(valid.url);
      const recDir = path.join(resolveProjectDir(req.params.slug), 'recordings');
      fs.mkdirSync(recDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `snap_${stamp}.jpg`;
      fs.writeFileSync(path.join(recDir, filename), jpeg);
      res.json({ ok: true, file: { name: filename, sizeBytes: jpeg.length, createdAt: new Date().toISOString() } });
    } catch (err) {
      res.status(502).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/projects/:slug/history', (req, res) => {
    try {
      const label = typeof req.query.label === 'string' ? req.query.label : undefined;
      const sinceIso = typeof req.query.since === 'string' ? req.query.since : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const result = queryDetectionEvents({
        projectSlug: sanitizeSlug(req.params.slug),
        label,
        sinceIso,
        limit: Number.isFinite(limit) ? limit : 50,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/projects/:slug/web-ui/variants', (req, res) => {
    try {
      const slug = sanitizeSlug(req.params.slug);
      const variants = listWebUiVariants(slug);
      res.json({ ok: true, variants });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.put('/api/projects/:slug/web-ui/variants/:id', (req, res) => {
    try {
      const slug = sanitizeSlug(req.params.slug);
      const safeId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      if (!safeId) {
        res.status(400).json({ ok: false, error: 'Valid variant id is required.' });
        return;
      }
      const { name, widgets } = (req.body || {}) as { name?: string; widgets?: unknown[] };
      if (!Array.isArray(widgets)) {
        res.status(400).json({ ok: false, error: 'widgets array is required.' });
        return;
      }
      const variant = saveWebUiVariant(slug, {
        id: safeId,
        name: String(name || 'Untitled Web UI'),
        widgets,
      });
      res.json({ ok: true, variant });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.delete('/api/projects/:slug/web-ui/variants/:id', (req, res) => {
    try {
      const slug = sanitizeSlug(req.params.slug);
      const safeId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      const deleted = deleteWebUiVariant(slug, safeId);
      res.json({ ok: true, deleted });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/projects/:slug/web-ui', (req, res) => {
    try {
      const slug = sanitizeSlug(req.params.slug);
      const layout = getWebUiLayout(slug);
      res.json({ ok: true, widgets: layout?.widgets ?? null, updatedAt: layout?.updatedAt ?? null });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.put('/api/projects/:slug/web-ui', (req, res) => {
    try {
      const slug = sanitizeSlug(req.params.slug);
      const { widgets } = (req.body || {}) as { widgets?: unknown[] };
      if (!Array.isArray(widgets)) {
        res.status(400).json({ ok: false, error: 'widgets array is required.' });
        return;
      }
      const saved = saveWebUiLayout(slug, widgets);
      res.json({ ok: true, updatedAt: saved.updatedAt });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.post('/api/ai-assistant', async (req, res) => {
    try {
      const { question, contextSummary } = req.body as {
        question?: string;
        contextSummary?: string;
      };
      if (!question?.trim()) {
        res.status(400).json({ error: 'Question is required' });
        return;
      }
      const reply = await askEmbeddedAssistant({
        question: question.trim(),
        contextSummary: contextSummary ?? '',
      });
      res.json({ reply });
    } catch (err) {
      const message = (err as Error).message || 'AI assistant request failed';
      res.status(500).json({ error: message });
    }
  });

  // Unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Vite dev middleware or static production serve
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const indexHtml = path.join(DIST_DIR, 'index.html');
    if (!fs.existsSync(indexHtml)) {
      throw new Error(
        `Missing production bundle "${indexHtml}". Run "npm run build" in "${APP_ROOT}" or set DUOS_APP_ROOT.`
      );
    }
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      res.sendFile(indexHtml);
    });
  }

  // Global Express error handler
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    logServer('ERROR', `Unhandled Express error: ${err.message}`);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  // Graceful shutdown
  const shutdown = (sig: string) => {
    logServer('INFO', `Received ${sig}, shutting down cleanly...`);
    mqttBridge.disconnect();
    closeAllWebRtcSessions();
    wss.close();
    server.close(() => {
      try {
        closeDb();
      } catch {
        // already closed
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  server.listen(PORT, '0.0.0.0', () => {
    logServer('INFO', `DuoS Vision Studio running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  logServer('ERROR', `Failed to start server: ${(err as Error).message}`);
  process.exit(1);
});
