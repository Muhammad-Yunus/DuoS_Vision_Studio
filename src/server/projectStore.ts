import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  BuildArtifactInfo,
  BuildStatusInfo,
  CalibImageInfo,
  EditorMode,
  OnnxAnalysis,
  ProjectBundle,
  ProjectMetadata,
  StudioEdge,
  StudioNode,
} from '../shared/types.ts';
import { DEFAULT_PRESET } from '../shared/presets.ts';
import { calculateIonBudget, computePinAllocations } from '../shared/drc.ts';
import { generateProjectFiles } from '../shared/codegen.ts';
import { deleteProjectIndex, listRecentBuilds, upsertProjectIndex } from './db.ts';
import { PROJECTS_ROOT } from './paths.ts';
import { analyzeOnnxFileOnDisk } from './tpuMlir.ts';

export { PROJECTS_ROOT };
export const DEFAULT_PROJECT_SLUG = 'ov5647-ai-rtsp-pwm';
const ALLOWED_MODEL_EXT = new Set(['.cvimodel', '.onnx', '.pt']);
const MAX_MODEL_BYTES = 64 * 1024 * 1024; // 64 MB cap
const ALLOWED_CALIB_EXT = new Set(['.jpg', '.jpeg', '.png', '.bmp', '.webp']);
const MAX_CALIB_BYTES = 10 * 1024 * 1024; // 10 MB per image
const MAX_CALIB_COUNT = 200;

if (!fs.existsSync(PROJECTS_ROOT)) {
  fs.mkdirSync(PROJECTS_ROOT, { recursive: true });
}

export function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'duos-project';
}

export function resolveProjectDir(slug: string): string {
  const safeSlug = sanitizeSlug(slug);
  const target = path.resolve(PROJECTS_ROOT, safeSlug);
  if (!target.startsWith(PROJECTS_ROOT + path.sep)) {
    throw new Error('Invalid project path');
  }
  return target;
}

export function resolveSafeProjectFile(slug: string, relPath: string): string {
  const projectDir = resolveProjectDir(slug);
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
    throw new Error(`Invalid relative file path: ${relPath}`);
  }
  const full = path.resolve(projectDir, normalized);
  if (!full.startsWith(projectDir + path.sep)) {
    throw new Error('Path traversal rejected');
  }
  return full;
}

function writeFileAtomic(filePath: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, content);
  fs.renameSync(tmpPath, filePath);
}

function readJsonStrict<T>(filePath: string, label: string): T {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing required file ${label} (${path.basename(filePath)})`);
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch (err) {
    throw new Error(`Corrupted JSON in ${label}: ${(err as Error).message}`);
  }
}

function ensureDirs(projectDir: string): void {
  const subdirs = [
    'src/big_core',
    'src/little_core',
    'src/mcu_8051',
    'models',
    'calib_images',
    'mlir_work',
    'build',
  ];
  for (const sub of subdirs) {
    fs.mkdirSync(path.join(projectDir, sub), { recursive: true });
  }
}

function collectSourceFiles(projectDir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const srcRoot = path.join(projectDir, 'src');
  if (!fs.existsSync(srcRoot)) return files;

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        const rel = path.relative(projectDir, abs).replace(/\\/g, '/');
        files[rel] = fs.readFileSync(abs, 'utf8');
      }
    }
  };
  walk(srcRoot);
  return files;
}

function readRealModels(projectDir: string): ProjectBundle['models'] {
  const modelsDir = path.join(projectDir, 'models');
  if (!fs.existsSync(modelsDir)) return [];

  const metaPath = path.join(modelsDir, 'models.json');
  const metaList: Array<{
    name: string;
    inputSize?: string;
    quantization?: string;
    uploadedAt?: string;
    sha256?: string;
    onnxInfo?: OnnxAnalysis;
  }> = fs.existsSync(metaPath)
    ? (() => {
        try {
          const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })()
    : [];

  const metaByName = new Map(metaList.map((m) => [m.name, m]));
  const result: ProjectBundle['models'] = [];
  let metaDirty = false;

  for (const entry of fs.readdirSync(modelsDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!ALLOWED_MODEL_EXT.has(ext)) continue;
    const abs = path.join(modelsDir, entry.name);
    const stat = fs.statSync(abs);
    const meta = metaByName.get(entry.name);
    let onnxInfo = meta?.onnxInfo;
    let inputSize = meta?.inputSize ?? '640x640';

    if (ext === '.onnx' && !onnxInfo) {
      onnxInfo = analyzeOnnxFileOnDisk(abs);
      if (onnxInfo.inputSize && !meta?.inputSize) {
        inputSize = onnxInfo.inputSize;
      }
      if (meta) {
        meta.onnxInfo = onnxInfo;
        meta.inputSize = inputSize;
      } else {
        metaList.push({
          name: entry.name,
          inputSize,
          quantization: 'INT8',
          uploadedAt: stat.mtime.toISOString(),
          onnxInfo,
        });
      }
      metaDirty = true;
    }

    result.push({
      name: entry.name,
      sizeBytes: stat.size,
      inputSize,
      quantization: meta?.quantization ?? 'INT8',
      uploadedAt: meta?.uploadedAt ?? stat.mtime.toISOString(),
      sha256: meta?.sha256,
      existsOnDisk: true,
      onnxInfo,
    });
  }

  if (metaDirty) {
    try {
      writeFileAtomic(metaPath, JSON.stringify(metaList, null, 2));
    } catch {
      // Non-fatal metadata cache write
    }
  }
  return result;
}

export function writeProjectBundleToDisk(bundle: ProjectBundle): ProjectBundle {
  const slug = sanitizeSlug(bundle.project.slug);
  const dir = resolveProjectDir(slug);
  ensureDirs(dir);

  const now = new Date().toISOString();
  const projectMeta: ProjectMetadata = {
    ...bundle.project,
    slug,
    updatedAt: now,
  };

  const nodes = Array.isArray(bundle.graph.nodes) ? bundle.graph.nodes : [];
  const edges = Array.isArray(bundle.graph.edges) ? bundle.graph.edges : [];
  const pinAllocations = computePinAllocations(nodes);
  const resources = calculateIonBudget(nodes);

  const generated = generateProjectFiles(projectMeta.name, nodes, edges);
  const filesToWrite = { ...generated, ...(bundle.files ?? {}) };

  writeFileAtomic(path.join(dir, 'project.json'), JSON.stringify(projectMeta, null, 2));
  writeFileAtomic(
    path.join(dir, 'graph.json'),
    JSON.stringify(
      {
        nodes,
        edges,
        viewport: bundle.graph.viewport ?? { x: 0, y: 0, zoom: 0.85 },
      },
      null,
      2
    )
  );
  writeFileAtomic(
    path.join(dir, 'pinmux.json'),
    JSON.stringify({ allocations: pinAllocations }, null, 2)
  );
  writeFileAtomic(path.join(dir, 'resources.json'), JSON.stringify(resources, null, 2));

  for (const [relPath, content] of Object.entries(filesToWrite)) {
    const filePath = resolveSafeProjectFile(slug, relPath);
    if (typeof content !== 'string') continue;
    writeFileAtomic(filePath, content);
  }

  upsertProjectIndex({
    slug: projectMeta.slug,
    name: projectMeta.name,
    description: projectMeta.description,
    folderPath: `./projects/${slug}`,
    targetOs: projectMeta.targetOs,
    board: projectMeta.board,
    activeMode: projectMeta.activeMode,
    boardIp: projectMeta.boardIp,
    updatedAt: now,
  });

  return readProjectBundle(slug);
}

export function readProjectBundle(slug: string): ProjectBundle {
  const safeSlug = sanitizeSlug(slug);
  const dir = resolveProjectDir(safeSlug);
  const project = readJsonStrict<ProjectMetadata>(path.join(dir, 'project.json'), 'project.json');
  const graph = readJsonStrict<{
    nodes: StudioNode[];
    edges: StudioEdge[];
    viewport?: { x: number; y: number; zoom: number };
  }>(path.join(dir, 'graph.json'), 'graph.json');
  const pinmux = readJsonStrict<ProjectBundle['pinmux']>(path.join(dir, 'pinmux.json'), 'pinmux.json');
  const resources = readJsonStrict<ProjectBundle['resources']>(
    path.join(dir, 'resources.json'),
    'resources.json'
  );

  const files = collectSourceFiles(dir);
  const models = readRealModels(dir);
  const buildStatus = readProjectBuildStatus(safeSlug);

  return { project, graph, pinmux, resources, files, models, buildStatus };
}

const KNOWN_BUILD_ARTIFACTS = [
  { name: 'duos_vision_app.elf', rel: 'build/duos_vision_app.elf' },
  { name: 'freertos_app.o', rel: 'build/freertos_app.o' },
  { name: 'mcu8051_main.ihx', rel: 'build/mcu8051_main.ihx' },
];

interface BuildMetaFile {
  builtAt: string;
  target: EditorMode | 'all';
  durationMs: number;
  fingerprint: string;
  artifacts: Array<{ name: string; path: string; sizeBytes: number }>;
}

export function computeProjectBuildFingerprint(slug: string): string {
  const safeSlug = sanitizeSlug(slug);
  const dir = resolveProjectDir(safeSlug);
  const hash = crypto.createHash('sha256');

  const graphPath = path.join(dir, 'graph.json');
  if (fs.existsSync(graphPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(graphPath, 'utf8')) as {
        nodes?: unknown;
        edges?: unknown;
      };
      hash.update('GRAPH:');
      hash.update(JSON.stringify({ nodes: parsed.nodes ?? [], edges: parsed.edges ?? [] }));
    } catch {
      hash.update(fs.readFileSync(graphPath));
    }
  }

  const files = collectSourceFiles(dir);
  for (const rel of Object.keys(files).sort()) {
    hash.update(`\nFILE:${rel}\n`);
    hash.update(files[rel]);
  }

  return hash.digest('hex').slice(0, 24);
}

export function writeProjectBuildMeta(
  slug: string,
  meta: {
    target: EditorMode | 'all';
    durationMs: number;
    artifacts: Array<{ name: string; path: string; sizeBytes: number }>;
  }
): BuildStatusInfo {
  const safeSlug = sanitizeSlug(slug);
  const dir = resolveProjectDir(safeSlug);
  const buildDir = path.join(dir, 'build');
  fs.mkdirSync(buildDir, { recursive: true });
  const payload: BuildMetaFile = {
    builtAt: new Date().toISOString(),
    target: meta.target,
    durationMs: meta.durationMs,
    fingerprint: computeProjectBuildFingerprint(safeSlug),
    artifacts: meta.artifacts,
  };
  writeFileAtomic(path.join(buildDir, 'build_meta.json'), JSON.stringify(payload, null, 2));
  return readProjectBuildStatus(safeSlug);
}

export function readProjectBuildStatus(slug: string): BuildStatusInfo {
  const safeSlug = sanitizeSlug(slug);
  const dir = resolveProjectDir(safeSlug);
  const artifacts: BuildArtifactInfo[] = [];

  for (const item of KNOWN_BUILD_ARTIFACTS) {
    const abs = path.join(dir, item.rel);
    if (!fs.existsSync(abs)) continue;
    try {
      const stat = fs.statSync(abs);
      if (stat.isFile() && stat.size > 0) {
        artifacts.push({
          name: item.name,
          path: item.rel,
          sizeBytes: stat.size,
          mtime: stat.mtime.toISOString(),
        });
      }
    } catch {
      // ignore unreadable stat
    }
  }

  let meta: BuildMetaFile | null = null;
  const metaPath = path.join(dir, 'build', 'build_meta.json');
  if (fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as BuildMetaFile;
    } catch {
      meta = null;
    }
  }

  let lastDbBuild: ReturnType<typeof listRecentBuilds>[number] | undefined;
  try {
    lastDbBuild = listRecentBuilds(safeSlug)[0];
  } catch {
    lastDbBuild = undefined;
  }

  const hasArtifacts = artifacts.length > 0;
  const latestMtime = artifacts
    .map((a) => a.mtime)
    .sort()
    .at(-1);

  const currentFp = hasArtifacts && meta?.fingerprint ? computeProjectBuildFingerprint(safeSlug) : undefined;
  const isOutdated = Boolean(hasArtifacts && meta?.fingerprint && currentFp && meta.fingerprint !== currentFp);

  const validTarget =
    meta?.target === 'big_core' || meta?.target === 'little_core' || meta?.target === 'mcu_8051' || meta?.target === 'all'
      ? meta.target
      : lastDbBuild?.target === 'big_core' ||
          lastDbBuild?.target === 'little_core' ||
          lastDbBuild?.target === 'mcu_8051' ||
          lastDbBuild?.target === 'all'
        ? (lastDbBuild.target as EditorMode | 'all')
        : undefined;

  return {
    hasArtifacts,
    artifacts,
    lastBuiltAt: meta?.builtAt ?? latestMtime ?? (lastDbBuild?.success ? lastDbBuild.createdAt : undefined),
    lastTarget: validTarget,
    lastSuccess: hasArtifacts ? (meta ? true : Boolean(lastDbBuild?.success ?? true)) : lastDbBuild ? Boolean(lastDbBuild.success) : undefined,
    lastDurationMs: meta?.durationMs ?? lastDbBuild?.durationMs,
    buildFingerprint: meta?.fingerprint,
    isOutdated,
  };
}

export function projectExists(slug: string): boolean {
  const safeSlug = sanitizeSlug(slug);
  const dir = resolveProjectDir(safeSlug);
  return fs.existsSync(path.join(dir, 'project.json'));
}

export function deleteProject(slug: string): void {
  const safeSlug = sanitizeSlug(slug);
  const dir = resolveProjectDir(safeSlug);
  if (!fs.existsSync(dir)) {
    throw new Error(`Project "${safeSlug}" not found.`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  deleteProjectIndex(safeSlug);
}

export function renameProject(slug: string, newNameRaw: string): ProjectMetadata {
  const safeSlug = sanitizeSlug(slug);
  const newName = String(newNameRaw || '').trim().slice(0, 120);
  if (!newName) {
    throw new Error('Project name cannot be empty.');
  }
  const dir = resolveProjectDir(safeSlug);
  const metaPath = path.join(dir, 'project.json');
  if (!fs.existsSync(metaPath)) {
    throw new Error(`Project "${safeSlug}" not found.`);
  }
  const current = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ProjectMetadata;
  const updated: ProjectMetadata = {
    ...current,
    name: newName,
    updatedAt: new Date().toISOString(),
  };
  writeFileAtomic(metaPath, JSON.stringify(updated, null, 2));
  upsertProjectIndex({
    slug: safeSlug,
    name: updated.name,
    description: updated.description || '',
    folderPath: `./projects/${safeSlug}`,
    targetOs: updated.targetOs || 'buildroot',
    board: updated.board || 'Milk-V Duo S (SG2000)',
    activeMode: updated.activeMode || 'big_core',
    boardIp: updated.boardIp || '192.168.42.1',
    updatedAt: updated.updatedAt,
  });
  return updated;
}

export function writeSingleProjectFile(
  slug: string,
  relPath: string,
  content: string
): void {
  const filePath = resolveSafeProjectFile(slug, relPath);
  writeFileAtomic(filePath, content);
}

export function saveProjectModelBinary(
  slug: string,
  payload: {
    name: string;
    contentBase64: string;
    inputSize: string;
    quantization: string;
  }
): ProjectBundle['models'] {
  const dir = resolveProjectDir(slug);
  const modelsDir = path.join(dir, 'models');
  fs.mkdirSync(modelsDir, { recursive: true });

  const safeName = path.basename(String(payload.name)).replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_MODEL_EXT.has(ext)) {
    throw new Error(`Unsupported model extension "${ext}". Allowed: .cvimodel, .onnx, .pt`);
  }
  if (!payload.contentBase64 || typeof payload.contentBase64 !== 'string') {
    throw new Error('Model binary payload is required (no empty/fake metadata entries allowed).');
  }

  const buffer = Buffer.from(payload.contentBase64, 'base64');
  if (buffer.length === 0) {
    throw new Error('Uploaded model file is empty (0 bytes).');
  }
  if (buffer.length > MAX_MODEL_BYTES) {
    throw new Error(`Model file exceeds ${MAX_MODEL_BYTES / (1024 * 1024)} MB limit.`);
  }

  const targetPath = resolveSafeProjectFile(slug, `models/${safeName}`);
  writeFileAtomic(targetPath, buffer);

  const onnxInfo = ext === '.onnx' ? analyzeOnnxFileOnDisk(targetPath) : undefined;
  const resolvedInputSize = onnxInfo?.inputSize || String(payload.inputSize || '640x640');

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const metaPath = path.join(modelsDir, 'models.json');
  const list: Array<{
    name: string;
    inputSize: string;
    quantization: string;
    uploadedAt: string;
    sha256: string;
    onnxInfo?: OnnxAnalysis;
  }> = fs.existsSync(metaPath)
    ? (() => {
        try {
          const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })()
    : [];

  const nextItem = {
    name: safeName,
    inputSize: resolvedInputSize,
    quantization: String(payload.quantization || 'INT8'),
    uploadedAt: new Date().toISOString(),
    sha256,
    ...(onnxInfo ? { onnxInfo } : {}),
  };
  const idx = list.findIndex((m) => m.name === safeName);
  if (idx >= 0) {
    list[idx] = nextItem;
  } else {
    list.unshift(nextItem);
  }
  writeFileAtomic(metaPath, JSON.stringify(list, null, 2));

  return readRealModels(dir);
}

// =============================================================================
// Calibration Images (projects/<slug>/calib_images/)
// =============================================================================

function looksLikeSupportedImage(buf: Buffer, ext: string): boolean {
  if (buf.length < 12) return false;
  if (ext === '.jpg' || ext === '.jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (ext === '.png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (ext === '.bmp') {
    return buf[0] === 0x42 && buf[1] === 0x4d;
  }
  if (ext === '.webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function listCalibImages(slug: string): CalibImageInfo[] {
  const calibDir = resolveSafeProjectFile(slug, 'calib_images');
  if (!fs.existsSync(calibDir)) return [];
  const items: CalibImageInfo[] = [];
  for (const entry of fs.readdirSync(calibDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!ALLOWED_CALIB_EXT.has(ext)) continue;
    const abs = path.join(calibDir, entry.name);
    const stat = fs.statSync(abs);
    items.push({
      name: entry.name,
      sizeBytes: stat.size,
      uploadedAt: stat.mtime.toISOString(),
    });
  }
  items.sort((a, b) => a.name.localeCompare(b.name));
  return items;
}

export function saveCalibImages(
  slug: string,
  items: Array<{ name: string; contentBase64: string }>
): CalibImageInfo[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Minimal 1 file gambar harus dikirim.');
  }
  const calibDir = resolveSafeProjectFile(slug, 'calib_images');
  fs.mkdirSync(calibDir, { recursive: true });
  const existing = listCalibImages(slug);
  if (existing.length + items.length > MAX_CALIB_COUNT) {
    throw new Error(`Maksimal ${MAX_CALIB_COUNT} gambar kalibrasi per proyek.`);
  }

  for (const item of items) {
    const rawName = path.basename(String(item?.name || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
    const ext = path.extname(rawName).toLowerCase();
    if (!ALLOWED_CALIB_EXT.has(ext)) {
      throw new Error(`Format file "${rawName}" tidak didukung. Gunakan .jpg, .jpeg, .png, .bmp, atau .webp.`);
    }
    if (!item?.contentBase64 || typeof item.contentBase64 !== 'string') {
      throw new Error(`Data gambar kosong untuk "${rawName}".`);
    }
    const base64Clean = item.contentBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    const buffer = Buffer.from(base64Clean, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_CALIB_BYTES) {
      throw new Error(`Ukuran "${rawName}" tidak valid (maks ${MAX_CALIB_BYTES / (1024 * 1024)} MB per gambar).`);
    }
    if (!looksLikeSupportedImage(buffer, ext)) {
      throw new Error(`Isi file "${rawName}" bukan gambar ${ext} yang valid.`);
    }
    const targetPath = resolveSafeProjectFile(slug, `calib_images/${rawName}`);
    writeFileAtomic(targetPath, buffer);
  }

  return listCalibImages(slug);
}

export function deleteCalibImage(slug: string, name: string): CalibImageInfo[] {
  const safeName = path.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_CALIB_EXT.has(ext)) {
    throw new Error(`Nama file gambar tidak valid: "${name}"`);
  }
  const targetPath = resolveSafeProjectFile(slug, `calib_images/${safeName}`);
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
  return listCalibImages(slug);
}

export function getCalibImagePath(slug: string, name: string): string | null {
  const safeName = path.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_CALIB_EXT.has(ext)) return null;
  const targetPath = resolveSafeProjectFile(slug, `calib_images/${safeName}`);
  if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) return null;
  return targetPath;
}

export function deleteProjectModel(slug: string, name: string): ProjectBundle['models'] {
  const dir = resolveProjectDir(slug);
  const safeName = path.basename(String(name)).replace(/[^a-zA-Z0-9._-]/g, '_');
  const targetPath = resolveSafeProjectFile(slug, `models/${safeName}`);
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
  const metaPath = path.join(dir, 'models', 'models.json');
  if (fs.existsSync(metaPath)) {
    try {
      const list = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (Array.isArray(list)) {
        const filtered = list.filter((m) => m.name !== safeName);
        writeFileAtomic(metaPath, JSON.stringify(filtered, null, 2));
      }
    } catch {
      // Ignore corrupt metadata during deletion; file itself is already removed
    }
  }
  return readRealModels(dir);
}

export function ensureDefaultProject(): ProjectBundle {
  const dir = resolveProjectDir(DEFAULT_PROJECT_SLUG);
  if (fs.existsSync(path.join(dir, 'project.json'))) {
    const bundle = readProjectBundle(DEFAULT_PROJECT_SLUG);
    upsertProjectIndex({
      slug: bundle.project.slug,
      name: bundle.project.name,
      description: bundle.project.description,
      folderPath: `./projects/${bundle.project.slug}`,
      targetOs: bundle.project.targetOs,
      board: bundle.project.board,
      activeMode: bundle.project.activeMode,
      boardIp: bundle.project.boardIp,
      updatedAt: bundle.project.updatedAt,
    });
    return bundle;
  }

  const now = new Date().toISOString();
  const nodes = DEFAULT_PRESET.nodes;
  const edges = DEFAULT_PRESET.edges;
  return writeProjectBundleToDisk({
    project: {
      slug: DEFAULT_PROJECT_SLUG,
      name: DEFAULT_PRESET.name,
      description: DEFAULT_PRESET.description,
      targetOs: 'Buildroot SDK V2',
      board: 'Milk-V Duo S (SG2000)',
      soc: 'SG2000',
      activeMode: 'big_core',
      boardIp: '192.168.42.1',
      sshUser: 'root',
      sshPort: 22,
      baudRate: 115200,
      updatedAt: now,
    },
    graph: {
      nodes,
      edges,
      viewport: { x: 0, y: 0, zoom: 0.85 },
    },
    pinmux: { allocations: computePinAllocations(nodes) },
    resources: calculateIonBudget(nodes),
    files: generateProjectFiles(DEFAULT_PRESET.name, nodes, edges),
    models: [],
  });
}
