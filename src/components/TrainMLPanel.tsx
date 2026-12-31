import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowClockwiseRegular,
  ArrowUploadRegular,
  BrainCircuitRegular,
  CheckmarkCircleFilled,
  CheckmarkRegular,
  ChevronDownRegular,
  ChevronRightRegular,
  CloudArrowUpRegular,
  DeleteRegular,
  DismissCircleFilled,
  ImageRegular,
  PlayRegular,
  SubtractCircleRegular,
  WarningFilled,
} from '@fluentui/react-icons';
import {
  CalibImageInfo,
  ConsoleEntry,
  MlirAlignmentIssue,
  MlirWorkState,
  OnnxAnalysis,
  TpuMlirEnvStatus,
} from '../shared/types.ts';
import { useStudioStore } from '../store/useStudioStore.ts';
import { COCO_80_LABELS } from '../shared/classLabels.ts';

type PresetId = 'yolov11n' | 'yolov8n' | 'scrfd' | 'custom';
type QuantMode = 'INT8' | 'F16' | 'BF16';
type CustomFormat = 'RGB_PLANAR' | 'BGR_PLANAR' | 'RGB_PACKED' | 'BGR_PACKED';
type StepKey = 'env' | 'model' | 'downgrade' | 'transform' | 'calibration' | 'deploy' | 'board';
type StepStatus = 'done' | 'running' | 'needed' | 'skipped' | 'error' | 'pending';

interface MlirPreset {
  id: PresetId;
  label: string;
  modelName: string;
  inputShapes: string;
  inputSize: string;
  mean: string;
  scale: string;
  pixelFormat: 'rgb' | 'bgr';
  keepAspectRatio: boolean;
  outputNames: string;
  quantize: QuantMode;
  quantInput: boolean;
  customizationFormat: CustomFormat;
  fusePreprocess: boolean;
  alignedInput: boolean;
}

const MLIR_PRESETS: MlirPreset[] = [
  {
    id: 'yolov11n',
    label: 'YOLOv11n 640×640',
    modelName: 'yolov11n',
    inputShapes: '[[1,3,640,640]]',
    inputSize: '640x640',
    mean: '0.0,0.0,0.0',
    scale: '0.0039216,0.0039216,0.0039216',
    pixelFormat: 'rgb',
    keepAspectRatio: true,
    outputNames: '',
    quantize: 'INT8',
    quantInput: true,
    customizationFormat: 'RGB_PLANAR',
    fusePreprocess: true,
    alignedInput: false,
  },
  {
    id: 'yolov8n',
    label: 'YOLOv8n 640×640',
    modelName: 'yolov8n',
    inputShapes: '[[1,3,640,640]]',
    inputSize: '640x640',
    mean: '0.0,0.0,0.0',
    scale: '0.0039216,0.0039216,0.0039216',
    pixelFormat: 'rgb',
    keepAspectRatio: true,
    outputNames: '',
    quantize: 'INT8',
    quantInput: true,
    customizationFormat: 'RGB_PLANAR',
    fusePreprocess: true,
    alignedInput: false,
  },
  {
    id: 'scrfd',
    label: 'SCRFD 768×432',
    modelName: 'scrfd_768_432',
    inputShapes: '[[1,3,432,768]]',
    inputSize: '768x432',
    mean: '127.5,127.5,127.5',
    scale: '0.0078125,0.0078125,0.0078125',
    pixelFormat: 'rgb',
    keepAspectRatio: false,
    outputNames: '',
    quantize: 'INT8',
    quantInput: true,
    customizationFormat: 'RGB_PLANAR',
    fusePreprocess: false,
    alignedInput: false,
  },
  {
    id: 'custom',
    label: 'Custom',
    modelName: 'custom_detector',
    inputShapes: '[[1,3,640,640]]',
    inputSize: '640x640',
    mean: '0.0,0.0,0.0',
    scale: '0.0039216,0.0039216,0.0039216',
    pixelFormat: 'rgb',
    keepAspectRatio: false,
    outputNames: '',
    quantize: 'INT8',
    quantInput: true,
    customizationFormat: 'RGB_PLANAR',
    fusePreprocess: false,
    alignedInput: false,
  },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export function TrainMLPanel() {
  const models = useStudioStore((s) => s.models);
  const project = useStudioStore((s) => s.project);
  const nodes = useStudioStore((s) => s.nodes);
  const uploadModelBinary = useStudioStore((s) => s.uploadModelBinary);
  const setModels = useStudioStore((s) => s.setModels);
  const deleteModel = useStudioStore((s) => s.deleteModel);
  const updateNodeConfig = useStudioStore((s) => s.updateNodeConfig);
  const pushConsoleLog = useStudioStore((s) => s.pushConsoleLog);

  const [presetId, setPresetId] = useState<PresetId>('yolov11n');
  const [envStatus, setEnvStatus] = useState<TpuMlirEnvStatus | null>(null);
  const [envLoading, setEnvLoading] = useState(false);
  const [workState, setWorkState] = useState<MlirWorkState>({});
  const [calibImages, setCalibImages] = useState<CalibImageInfo[]>([]);
  const [calibUploading, setCalibUploading] = useState(false);

  // Active ONNX selected for pipeline
  const [activeOnnx, setActiveOnnx] = useState<string>('');
  const [activeAnalysis, setActiveAnalysis] = useState<OnnxAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  // Step 4: Transform inputs
  const [modelName, setModelName] = useState('yolov11n');
  const [inputShapes, setInputShapes] = useState('[[1,3,640,640]]');
  const [inputSize, setInputSize] = useState('640x640');
  const [mean, setMean] = useState('0.0,0.0,0.0');
  const [scale, setScale] = useState('0.0039216,0.0039216,0.0039216');
  const [pixelFormat, setPixelFormat] = useState<'rgb' | 'bgr'>('rgb');
  const [keepAspectRatio, setKeepAspectRatio] = useState(true);
  const [outputNames, setOutputNames] = useState('');

  // Step 5: Calibration inputs
  const [inputNum, setInputNum] = useState(10);
  const [calibTable, setCalibTable] = useState('yolov11n_cali_table');

  // Step 6: Deploy inputs
  const [quantize, setQuantize] = useState<QuantMode>('INT8');
  const [quantInput, setQuantInput] = useState(true);
  const [customizationFormat, setCustomizationFormat] = useState<CustomFormat>('RGB_PLANAR');
  const [fusePreprocess, setFusePreprocess] = useState(true);
  const [alignedInput, setAlignedInput] = useState(false);
  const [outputModel, setOutputModel] = useState('yolov11n_int8_cv181x.cvimodel');

  // Step 7: Board deploy model selection
  const [boardTargetModel, setBoardTargetModel] = useState('');

  // Per-step run state & logs
  const [runningStep, setRunningStep] = useState<StepKey | null>(null);
  const [stepLogs, setStepLogs] = useState<Partial<Record<StepKey, ConsoleEntry[]>>>({});
  const [stepErrors, setStepErrors] = useState<Partial<Record<StepKey, string>>>({});
  const [expandedLogs, setExpandedLogs] = useState<Partial<Record<StepKey, boolean>>>({});
  const [uploadingModel, setUploadingModel] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'error' | 'warn'; text: string } | null>(null);

  const modelInputRef = useRef<HTMLInputElement | null>(null);
  const calibInputRef = useRef<HTMLInputElement | null>(null);

  const safeBase = useMemo(
    () =>
      modelName
        .replace(/\.(cvimodel|onnx|pt)$/i, '')
        .replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom_detector',
    [modelName]
  );

  const cviModels = useMemo(
    () => models.filter((m) => m.name.toLowerCase().endsWith('.cvimodel')),
    [models]
  );

  const onnxModels = useMemo(
    () => models.filter((m) => m.name.toLowerCase().endsWith('.onnx')),
    [models]
  );

  const pushToastLog = useCallback(
    (level: ConsoleEntry['level'], text: string) => {
      pushConsoleLog({
        id: `ml-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        channel: 'build',
        level,
        text,
      });
    },
    [pushConsoleLog]
  );

  const refreshEnv = useCallback(async () => {
    setEnvLoading(true);
    try {
      const resp = await fetch('/api/tpu-mlir/status');
      const data = (await resp.json()) as { ok?: boolean; status?: TpuMlirEnvStatus };
      if (data.status) setEnvStatus(data.status);
    } catch (err) {
      setEnvStatus({
        ready: false,
        execBackend: 'native-linux',
        wslDistro: '',
        tpuEnvDir: '~/tpu_env',
        hasUv: false,
        hasVenv: false,
        hasTransform: false,
        hasCalib: false,
        hasDeploy: false,
        hasTorch: false,
        error: (err as Error).message,
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setEnvLoading(false);
    }
  }, []);

  const refreshProjectMlir = useCallback(async () => {
    if (!project.slug) return;
    try {
      const [stateResp, calibResp] = await Promise.all([
        fetch(`/api/projects/${encodeURIComponent(project.slug)}/mlir/state`),
        fetch(`/api/projects/${encodeURIComponent(project.slug)}/calib`),
      ]);
      if (stateResp.ok) {
        const sData = (await stateResp.json()) as { state?: MlirWorkState };
        if (sData.state) {
          setWorkState(sData.state);
          if (sData.state.activeModel) {
            setActiveOnnx((prev) => prev || sData.state!.activeModel || '');
          }
          if (sData.state.deploy?.outputModel) {
            setBoardTargetModel((prev) => prev || sData.state!.deploy!.outputModel);
          }
        }
      }
      if (calibResp.ok) {
        const cData = (await calibResp.json()) as { images?: CalibImageInfo[] };
        if (Array.isArray(cData.images)) {
          setCalibImages(cData.images);
          setInputNum((prev) => (cData.images!.length >= 10 ? Math.min(Math.max(prev, 10), cData.images!.length) : 10));
        }
      }
    } catch {
      // Ignore transient initial fetch errors
    }
  }, [project.slug]);

  useEffect(() => {
    void refreshEnv();
  }, [refreshEnv]);

  useEffect(() => {
    void refreshProjectMlir();
  }, [refreshProjectMlir]);

  // Sync active ONNX selection when models load
  useEffect(() => {
    if (!activeOnnx && onnxModels.length > 0) {
      const pick = onnxModels[0];
      setActiveOnnx(pick.name);
      if (pick.onnxInfo) {
        setActiveAnalysis(pick.onnxInfo);
        if (pick.onnxInfo.inputShape && pick.onnxInfo.inputShape.length === 4) {
          const [n, c, h, w] = pick.onnxInfo.inputShape.map((v) => (v > 0 ? v : 1));
          setInputShapes(`[[${n},${c},${h},${w}]]`);
          setInputSize(`${w}x${h}`);
        }
        if (pick.onnxInfo.outputNames?.length && pick.onnxInfo.outputNames.length <= 4) {
          setOutputNames(pick.onnxInfo.outputNames.join(','));
        }
      }
      const cleanBase = pick.name.replace(/\.onnx$/i, '').replace(/_ir8_op17$/i, '');
      setModelName(cleanBase);
      setCalibTable(`${cleanBase}_cali_table`);
      setOutputModel(`${cleanBase}_${quantize.toLowerCase()}_cv181x.cvimodel`);
    }
  }, [activeOnnx, onnxModels, quantize]);

  // Keep boardTargetModel pointing to a valid .cvimodel if one exists
  useEffect(() => {
    if (!boardTargetModel && cviModels.length > 0) {
      setBoardTargetModel(cviModels[0].name);
    }
  }, [boardTargetModel, cviModels]);

  // If activeOnnx exists in models list, keep its analysis synced
  useEffect(() => {
    if (!activeOnnx) return;
    const found = onnxModels.find((m) => m.name === activeOnnx);
    if (found?.onnxInfo) {
      setActiveAnalysis(found.onnxInfo);
    }
  }, [activeOnnx, onnxModels]);

  const selectOnnxForPipeline = async (name: string) => {
    setActiveOnnx(name);
    setBanner(null);
    const cleanBase = name.replace(/\.onnx$/i, '').replace(/_ir8_op17$/i, '');
    setModelName(cleanBase);
    setCalibTable(`${cleanBase}_cali_table`);
    setOutputModel(`${cleanBase}_${quantize.toLowerCase()}_cv181x.cvimodel`);

    const local = onnxModels.find((m) => m.name === name);
    if (local?.onnxInfo) {
      applyOnnxAnalysisToForm(local.onnxInfo);
      return;
    }

    setAnalyzing(true);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/mlir/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelFile: name }),
      });
      const data = (await resp.json()) as { ok?: boolean; analysis?: OnnxAnalysis; error?: string };
      if (data.ok && data.analysis) {
        applyOnnxAnalysisToForm(data.analysis);
      } else {
        setBanner({ type: 'error', text: data.error || 'Gagal membaca metadata ONNX.' });
      }
    } catch (err) {
      setBanner({ type: 'error', text: (err as Error).message });
    } finally {
      setAnalyzing(false);
    }
  };

  const applyOnnxAnalysisToForm = (info: OnnxAnalysis) => {
    setActiveAnalysis(info);
    if (info.inputShape && info.inputShape.length === 4) {
      const [, c, h, w] = info.inputShape;
      if (c > 0 && h > 0 && w > 0) {
        setInputShapes(`[[1,${c},${h},${w}]]`);
        setInputSize(`${w}x${h}`);
      }
    } else if (info.inputSize) {
      const m = info.inputSize.match(/^(\d+)x(\d+)$/);
      if (m) setInputShapes(`[[1,3,${m[2]},${m[1]}]]`);
    }
    if (info.outputNames && info.outputNames.length > 0 && info.outputNames.length <= 4) {
      setOutputNames(info.outputNames.join(','));
    }
  };

  const applyPreset = (id: PresetId) => {
    const p = MLIR_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPresetId(id);
    if (!activeOnnx) setModelName(p.modelName);
    setInputShapes(p.inputShapes);
    setInputSize(p.inputSize);
    setMean(p.mean);
    setScale(p.scale);
    setPixelFormat(p.pixelFormat);
    setKeepAspectRatio(p.keepAspectRatio);
    setOutputNames(p.outputNames);
    setQuantize(p.quantize);
    setQuantInput(p.quantInput);
    setCustomizationFormat(p.customizationFormat);
    setFusePreprocess(p.fusePreprocess);
    setAlignedInput(p.alignedInput);
    const base = activeOnnx ? safeBase : p.modelName;
    setCalibTable(`${base}_cali_table`);
    setOutputModel(`${base}_${p.quantize.toLowerCase()}_cv181x.cvimodel`);
  };

  const handleModelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingModel(true);
    setBanner(null);
    const res = await uploadModelBinary(file, inputSize, quantize === 'F16' ? 'BF16' : quantize);
    setUploadingModel(false);
    if (!res.ok) {
      setBanner({ type: 'error', text: res.error || 'Upload gagal.' });
      return;
    }

    const uploaded = res.models?.find((m) => m.name === file.name.replace(/[^a-zA-Z0-9._-]/g, '_'));
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.onnx') && uploaded) {
      setActiveOnnx(uploaded.name);
      const base = uploaded.name.replace(/\.onnx$/i, '').replace(/_ir8_op17$/i, '');
      setModelName(base);
      setCalibTable(`${base}_cali_table`);
      setOutputModel(`${base}_${quantize.toLowerCase()}_cv181x.cvimodel`);
      if (uploaded.onnxInfo) {
        applyOnnxAnalysisToForm(uploaded.onnxInfo);
        if (uploaded.onnxInfo.needsDowngrade) {
          setBanner({
            type: 'warn',
            text: `Uploaded ${uploaded.name} · Terdeteksi IR v${uploaded.onnxInfo.irVersion} / Opset v${uploaded.onnxInfo.opsetVersion}. Downgrade otomatis diperlukan di Step 3.`,
          });
        } else if (uploaded.onnxInfo.valid) {
          setBanner({
            type: 'ok',
            text: `Uploaded ${uploaded.name} · IR v${uploaded.onnxInfo.irVersion}, Opset v${uploaded.onnxInfo.opsetVersion} — langsung kompatibel dengan TPU-MLIR 1.7!`,
          });
        } else {
          setBanner({
            type: 'warn',
            text: `Uploaded ${uploaded.name}, tetapi header ONNX belum terbaca lengkap.`,
          });
        }
      }
    } else if (lower.endsWith('.cvimodel') && uploaded) {
      setBoardTargetModel(uploaded.name);
      setBanner({
        type: 'ok',
        text: `Uploaded ${uploaded.name} (${formatBytes(uploaded.sizeBytes)}) siap di-bind ke node TPU atau dikirim ke board.`,
      });
    } else if (lower.endsWith('.pt')) {
      if (res.ptConvert?.ok) {
        const out = res.models?.find((m) => m.name === res.ptConvert!.outputFile);
        if (out) {
          setActiveOnnx(out.name);
          const base = out.name.replace(/\.onnx$/i, '').replace(/_ir8_op17$/i, '');
          setModelName(base);
          setCalibTable(`${base}_cali_table`);
          setOutputModel(`${base}_${quantize.toLowerCase()}_cv181x.cvimodel`);
          if (out.onnxInfo) applyOnnxAnalysisToForm(out.onnxInfo);
          setBanner({
            type: 'ok',
            text: `Uploaded ${file.name} → dikonversi otomatis ke ${out.name} (IR v${out.onnxInfo?.irVersion ?? '?'}, Opset v${out.onnxInfo?.opsetVersion ?? '?'}) — siap di pipeline TPU-MLIR.`,
          });
        } else {
          setBanner({
            type: 'warn',
            text: `${file.name} dikonversi ke ${res.ptConvert.outputFile}, tetapi model hasil belum ditemukan di list.`,
          });
        }
      } else if (res.ptConvert) {
        setBanner({
          type: 'error',
          text: `Uploaded ${file.name}, tetapi konversi PT → ONNX gagal: ${res.ptConvert.error || 'lihat console'}.`,
        });
      } else {
        setBanner({
          type: 'warn',
          text: `Uploaded ${file.name} (${formatBytes(file.size)}). Konversi PT → ONNX tidak dijalankan — periksa environment TPU di Step 1.`,
        });
      }
    } else {
      setBanner({
        type: 'ok',
        text: `Uploaded ${file.name} (${formatBytes(file.size)}).`,
      });
    }
  };

  const handleCalibUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setCalibUploading(true);
    setBanner(null);
    try {
      const payload = await Promise.all(
        files.map(async (f) => ({
          name: f.name,
          contentBase64: await fileToBase64(f),
        }))
      );
      const resp = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/calib`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images: payload }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        images?: CalibImageInfo[];
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.images) {
        throw new Error(data.error || 'Gagal mengunggah gambar kalibrasi.');
      }
      setCalibImages(data.images);
      setInputNum((prev) => Math.max(10, Math.min(data.images!.length, prev < 10 ? data.images!.length : prev)));
      setBanner({
        type: 'ok',
        text: `Berhasil menambahkan ${files.length} gambar kalibrasi (total: ${data.images.length} gambar).`,
      });
    } catch (err) {
      setBanner({ type: 'error', text: (err as Error).message });
    } finally {
      setCalibUploading(false);
    }
  };

  const handleDeleteCalib = async (name: string) => {
    try {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(project.slug)}/calib/${encodeURIComponent(name)}`,
        { method: 'DELETE' }
      );
      const data = (await resp.json()) as { ok?: boolean; images?: CalibImageInfo[]; error?: string };
      if (data.ok && data.images) {
        setCalibImages(data.images);
      }
    } catch {
      // Ignore
    }
  };

  const runEnvSetup = async () => {
    setRunningStep('env');
    setStepErrors((p) => ({ ...p, env: undefined }));
    setExpandedLogs((p) => ({ ...p, env: true }));
    setBanner(null);
    try {
      const resp = await fetch('/api/tpu-mlir/setup', { method: 'POST' });
      const data = (await resp.json()) as {
        ok?: boolean;
        status?: TpuMlirEnvStatus;
        logs?: ConsoleEntry[];
        error?: string;
      };
      if (data.logs) setStepLogs((p) => ({ ...p, env: data.logs }));
      if (data.status) setEnvStatus(data.status);
      if (!resp.ok || !data.ok) {
        const msg = data.error || 'Setup environment TPU-MLIR gagal.';
        setStepErrors((p) => ({ ...p, env: msg }));
        setBanner({ type: 'error', text: msg });
      } else {
        setBanner({ type: 'ok', text: `TPU-MLIR ${data.status?.tpuMlirVersion || '1.7'} siap digunakan.` });
      }
    } catch (err) {
      const msg = (err as Error).message;
      setStepErrors((p) => ({ ...p, env: msg }));
    } finally {
      setRunningStep(null);
    }
  };

  const runDowngrade = async () => {
    if (!activeOnnx) return;
    setRunningStep('downgrade');
    setStepErrors((p) => ({ ...p, downgrade: undefined }));
    setExpandedLogs((p) => ({ ...p, downgrade: true }));
    setBanner(null);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/mlir/downgrade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelFile: activeOnnx }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        outputFile?: string;
        analysis?: OnnxAnalysis;
        models?: typeof models;
        state?: MlirWorkState;
        logs?: ConsoleEntry[];
        error?: string;
      };
      if (data.logs) setStepLogs((p) => ({ ...p, downgrade: data.logs }));
      if (data.models) setModels(data.models);
      if (data.state) setWorkState(data.state);
      if (!resp.ok || !data.ok) {
        const msg = data.error || 'ONNX downgrade gagal.';
        setStepErrors((p) => ({ ...p, downgrade: msg }));
        setBanner({ type: 'error', text: msg });
      } else if (data.outputFile) {
        setActiveOnnx(data.outputFile);
        if (data.analysis) applyOnnxAnalysisToForm(data.analysis);
        setBanner({
          type: 'ok',
          text: `Downgrade selesai: ${data.outputFile} (IR v${data.analysis?.irVersion ?? 8}, Opset v${data.analysis?.opsetVersion ?? 17}).`,
        });
      }
    } catch (err) {
      const msg = (err as Error).message;
      setStepErrors((p) => ({ ...p, downgrade: msg }));
    } finally {
      setRunningStep(null);
    }
  };

  const runTransform = async () => {
    if (!activeOnnx) return;
    setRunningStep('transform');
    setStepErrors((p) => ({ ...p, transform: undefined }));
    setExpandedLogs((p) => ({ ...p, transform: true }));
    setBanner(null);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/mlir/transform`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: safeBase,
          sourceOnnx: activeOnnx,
          inputShapes,
          mean,
          scale,
          pixelFormat,
          keepAspectRatio,
          outputNames,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        mlirFile?: string;
        mlirSizeBytes?: number;
        state?: MlirWorkState;
        logs?: ConsoleEntry[];
        error?: string;
      };
      if (data.logs) setStepLogs((p) => ({ ...p, transform: data.logs }));
      if (data.state) setWorkState(data.state);
      if (!resp.ok || !data.ok) {
        const msg = data.error || 'Transformasi ONNX → MLIR gagal.';
        setStepErrors((p) => ({ ...p, transform: msg }));
        setBanner({ type: 'error', text: msg });
      } else {
        setBanner({
          type: 'ok',
          text: `Transformasi berhasil: ${data.mlirFile} (${formatBytes(data.mlirSizeBytes || 0)}).`,
        });
      }
    } catch (err) {
      const msg = (err as Error).message;
      setStepErrors((p) => ({ ...p, transform: msg }));
    } finally {
      setRunningStep(null);
    }
  };

  const runCalibration = async () => {
    setRunningStep('calibration');
    setStepErrors((p) => ({ ...p, calibration: undefined }));
    setExpandedLogs((p) => ({ ...p, calibration: true }));
    setBanner(null);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/mlir/calibrate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: safeBase,
          inputNum: Math.max(10, Math.min(calibImages.length, Number(inputNum) || calibImages.length)),
          tableFile: calibTable,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        tableFile?: string;
        tableLines?: number;
        state?: MlirWorkState;
        logs?: ConsoleEntry[];
        error?: string;
      };
      if (data.logs) setStepLogs((p) => ({ ...p, calibration: data.logs }));
      if (data.state) setWorkState(data.state);
      if (!resp.ok || !data.ok) {
        const msg = data.error || 'Kalibrasi INT8 gagal.';
        setStepErrors((p) => ({ ...p, calibration: msg }));
        setBanner({ type: 'error', text: msg });
      } else {
        setBanner({
          type: 'ok',
          text: `Kalibrasi selesai: ${data.tableFile} (${data.tableLines ?? 0} entri tensor).`,
        });
      }
    } catch (err) {
      const msg = (err as Error).message;
      setStepErrors((p) => ({ ...p, calibration: msg }));
    } finally {
      setRunningStep(null);
    }
  };

  const runDeployCompile = async () => {
    setRunningStep('deploy');
    setStepErrors((p) => ({ ...p, deploy: undefined }));
    setExpandedLogs((p) => ({ ...p, deploy: true }));
    setBanner(null);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/mlir/deploy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quantize,
          quantInput,
          customizationFormat,
          fusePreprocess,
          alignedInput,
          outputModel,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        outputModel?: string;
        sizeBytes?: number;
        models?: typeof models;
        state?: MlirWorkState;
        logs?: ConsoleEntry[];
        error?: string;
      };
      if (data.logs) setStepLogs((p) => ({ ...p, deploy: data.logs }));
      if (data.models) setModels(data.models);
      if (data.state) setWorkState(data.state);
      if (!resp.ok || !data.ok) {
        const msg = data.error || 'Compile .cvimodel gagal.';
        setStepErrors((p) => ({ ...p, deploy: msg }));
        setBanner({ type: 'error', text: msg });
      } else if (data.outputModel) {
        setBoardTargetModel(data.outputModel);
        setBanner({
          type: 'ok',
          text: `Berhasil compile ${data.outputModel} (${formatBytes(data.sizeBytes || 0)}) — siap dikirim ke board!`,
        });
      }
    } catch (err) {
      const msg = (err as Error).message;
      setStepErrors((p) => ({ ...p, deploy: msg }));
    } finally {
      setRunningStep(null);
    }
  };

  const runBoardDeploy = async (modelOverride?: string) => {
    const targetName = modelOverride || boardTargetModel;
    if (!targetName) return;
    setBoardTargetModel(targetName);
    setRunningStep('board');
    setStepErrors((p) => ({ ...p, board: undefined }));
    setExpandedLogs((p) => ({ ...p, board: true }));
    setBanner(null);
    try {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(project.slug)}/models/${encodeURIComponent(targetName)}/deploy`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            boardIp: project.boardIp,
            sshUser: project.sshUser,
            sshPort: project.sshPort,
          }),
        }
      );
      const data = (await resp.json()) as {
        ok?: boolean;
        remotePath?: string;
        remoteSizeBytes?: number;
        state?: MlirWorkState;
        logs?: ConsoleEntry[];
        error?: string;
      };
      if (data.logs) setStepLogs((p) => ({ ...p, board: data.logs }));
      if (data.state) setWorkState(data.state);
      if (!resp.ok || !data.ok) {
        const msg = data.error || 'Deploy model ke board gagal.';
        setStepErrors((p) => ({ ...p, board: msg }));
        setBanner({ type: 'error', text: msg });
      } else {
        setBanner({
          type: 'ok',
          text: `Terkirim & terverifikasi di ${project.boardIp}:${data.remotePath} (${formatBytes(data.remoteSizeBytes || 0)}).`,
        });
      }
    } catch (err) {
      const msg = (err as Error).message;
      setStepErrors((p) => ({ ...p, board: msg }));
    } finally {
      setRunningStep(null);
    }
  };

  const [extractingLabelModel, setExtractingLabelModel] = useState<string | null>(null);

  const extractLabelsForModel = async (fileName: string) => {
    setExtractingLabelModel(fileName);
    try {
      const resp = await fetch(`/api/projects/${project.slug}/models/extract-labels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        labels?: string[];
        savedFile?: string;
        source?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok || !Array.isArray(data.labels) || data.labels.length === 0) {
        const msg = data.error || `Tidak ada label di dalam ${fileName}.`;
        setBanner({ type: 'warn', text: msg });
        pushToastLog('WARN', msg);
        return;
      }
      const tpu = nodes.find(
        (n) => n.data.typeId === 'tpu_model' || n.data.typeId === 'yolov8_detector'
      );
      if (tpu) {
        updateNodeConfig(tpu.id, {
          classLabels: data.labels,
          enabledClassIds: undefined,
          classes: 'all',
          numClasses: data.labels.length,
        });
      }
      const msg = tpu
        ? `Extracted ${data.labels.length} labels from ${fileName} → models/${data.savedFile} & applied to ${tpu.data.instanceName}.`
        : `Extracted ${data.labels.length} labels from ${fileName} → models/${data.savedFile}.`;
      setBanner({ type: 'ok', text: msg });
      pushToastLog('OK', msg);
    } catch (err) {
      const msg = `Gagal ekstrak label: ${(err as Error).message}`;
      setBanner({ type: 'error', text: msg });
      pushToastLog('ERROR', msg);
    } finally {
      setExtractingLabelModel(null);
    }
  };

  const bindToTpuNode = async (name: string) => {
    const tpu = nodes.find(
      (n) =>
        n.data.typeId === 'tpu_model' ||
        n.data.typeId === 'yolov8_detector' ||
        n.data.typeId === 'scrfd_detector'
    );
    if (!tpu) {
      const msg = 'Belum ada node TPU / YOLOv8 / SCRFD di canvas. Tambahkan dulu agar bisa di-bind.';
      setBanner({ type: 'error', text: msg });
      pushToastLog('WARN', msg);
      return;
    }
    const lower = name.toLowerCase();
    const inferredArch = /yolo[v_-]?11/.test(lower)
      ? 'yolov11'
      : /yolo[v_-]?10/.test(lower)
        ? 'yolov10'
        : /yolo[v_-]?8/.test(lower)
          ? 'yolov8'
          : undefined;
    const isCoco80 = /80[_-]?class/.test(lower) || /coco/.test(lower);
    const patch: Record<string, unknown> = {
      modelPath: `/mnt/data/models/${name}`,
      inputSize,
      quantization: quantize === 'F16' ? 'BF16' : quantize,
    };
    let loadedLabelsCount = 0;
    if (tpu.data.typeId !== 'scrfd_detector') {
      if (inferredArch) patch.modelArch = inferredArch;
      try {
        const resp = await fetch(
          `/api/projects/${project.slug}/models/labels?name=${encodeURIComponent(name)}`
        );
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          labels?: string[];
        };
        if (resp.ok && data.ok && Array.isArray(data.labels) && data.labels.length > 0) {
          patch.classLabels = data.labels;
          patch.enabledClassIds = undefined;
          patch.classes = 'all';
          patch.numClasses = data.labels.length;
          loadedLabelsCount = data.labels.length;
        } else if (isCoco80) {
          patch.classLabels = COCO_80_LABELS;
          patch.enabledClassIds = undefined;
          patch.classes = 'all';
          patch.numClasses = 80;
          loadedLabelsCount = 80;
        }
      } catch {
        if (isCoco80) {
          patch.classLabels = COCO_80_LABELS;
          patch.enabledClassIds = undefined;
          patch.classes = 'all';
          patch.numClasses = 80;
          loadedLabelsCount = 80;
        }
      }
    }
    updateNodeConfig(tpu.id, patch);
    const metaParts: string[] = [];
    if (patch.modelArch) metaParts.push(`arch=${patch.modelArch}`);
    if (patch.numClasses) metaParts.push(`cls=${patch.numClasses}`);
    if (loadedLabelsCount > 0) metaParts.push(`${loadedLabelsCount} labels`);
    const suffix = metaParts.length > 0 ? ` (${metaParts.join(', ')})` : '';
    const msg = `Bound /mnt/data/models/${name} → ${tpu.data.instanceName}${suffix}.`;
    setBanner({ type: 'ok', text: msg });
    pushToastLog('OK', msg);
  };

  const handleDeleteModel = async (name: string) => {
    const res = await deleteModel(name);
    if (res.ok) {
      if (activeOnnx === name) {
        setActiveOnnx('');
        setActiveAnalysis(null);
      }
      if (boardTargetModel === name) setBoardTargetModel('');
      setBanner({ type: 'ok', text: `Dihapus ${name} dari disk.` });
    } else {
      setBanner({ type: 'error', text: res.error || 'Gagal menghapus model.' });
    }
  };

  // Real-time alignment validation mirroring backend checkDeployAlignment
  const alignmentIssues = useMemo<MlirAlignmentIssue[]>(() => {
    const issues: MlirAlignmentIssue[] = [];
    const transformPixel = workState.transform?.ok ? workState.transform.pixelFormat : pixelFormat;
    const hasCalib = Boolean(workState.calibration?.ok && !workState.calibration.skipped);

    if (!workState.transform?.ok) {
      issues.push({
        level: 'error',
        code: 'NO_MLIR',
        message: 'Jalankan Step 4 (Model Transform) terlebih dahulu untuk membuat file .mlir.',
      });
    }
    if (quantize === 'INT8' && !hasCalib) {
      issues.push({
        level: 'error',
        code: 'MISSING_CALIB_TABLE',
        message: 'Mode INT8 wajib memiliki calibration table dari Step 5 (atau ubah ke F16/BF16).',
      });
    }
    if (transformPixel === 'rgb' && customizationFormat.startsWith('BGR')) {
      issues.push({
        level: 'warning',
        code: 'COLOR_ORDER_MISMATCH',
        message: `pixel_format "rgb" berbeda dengan customization_format "${customizationFormat}" — warna input bisa tertukar saat inferensi.`,
      });
    } else if (transformPixel === 'bgr' && customizationFormat.startsWith('RGB')) {
      issues.push({
        level: 'warning',
        code: 'COLOR_ORDER_MISMATCH',
        message: `pixel_format "bgr" berbeda dengan customization_format "${customizationFormat}".`,
      });
    }
    if (fusePreprocess && !quantInput && quantize === 'INT8') {
      issues.push({
        level: 'warning',
        code: 'FUSE_QUANT_INPUT',
        message: 'Untuk INT8 + fuse_preprocess di SG2000, aktifkan quant_input agar input VPSS langsung uint8.',
      });
    }
    if (alignedInput && !fusePreprocess) {
      issues.push({
        level: 'warning',
        code: 'ALIGNED_WITHOUT_FUSE',
        message: 'aligned_input umumnya dipakai bersama fuse_preprocess.',
      });
    }
    return issues;
  }, [workState.transform, workState.calibration, pixelFormat, quantize, customizationFormat, fusePreprocess, quantInput, alignedInput]);

  // Compute timeline status for each step
  const statusOf = useMemo<Record<StepKey, StepStatus>>(() => {
    const envSt: StepStatus =
      runningStep === 'env'
        ? 'running'
        : stepErrors.env
          ? 'error'
          : envStatus?.ready
            ? 'done'
            : envStatus
              ? 'needed'
              : 'pending';

    const modelSt: StepStatus = activeOnnx ? 'done' : 'pending';

    const downgradeSt: StepStatus =
      runningStep === 'downgrade'
        ? 'running'
        : stepErrors.downgrade
          ? 'error'
          : !activeOnnx
            ? 'pending'
            : activeAnalysis?.needsDowngrade
              ? 'needed'
              : activeAnalysis?.valid
                ? 'skipped'
                : 'pending';

    const transformDone = Boolean(workState.transform?.ok);
    const transformSt: StepStatus =
      runningStep === 'transform'
        ? 'running'
        : stepErrors.transform
          ? 'error'
          : transformDone
            ? 'done'
            : 'pending';

    const calibDone = Boolean(workState.calibration?.ok && !workState.calibration.skipped);
    const calibSt: StepStatus =
      runningStep === 'calibration'
        ? 'running'
        : stepErrors.calibration
          ? 'error'
          : quantize !== 'INT8'
            ? 'skipped'
            : calibDone
              ? 'done'
              : calibImages.length < 10
                ? 'needed'
                : 'pending';

    const deployDone = Boolean(workState.deploy?.ok && workState.deploy.quantize === quantize);
    const deploySt: StepStatus =
      runningStep === 'deploy'
        ? 'running'
        : stepErrors.deploy
          ? 'error'
          : deployDone
            ? 'done'
            : 'pending';

    const boardDone = Boolean(
      workState.boardDeploy?.ok && workState.boardDeploy.modelName === boardTargetModel
    );
    const boardSt: StepStatus =
      runningStep === 'board'
        ? 'running'
        : stepErrors.board
          ? 'error'
          : boardDone
            ? 'done'
            : 'pending';

    return {
      env: envSt,
      model: modelSt,
      downgrade: downgradeSt,
      transform: transformSt,
      calibration: calibSt,
      deploy: deploySt,
      board: boardSt,
    };
  }, [
    runningStep,
    stepErrors,
    envStatus,
    activeOnnx,
    activeAnalysis,
    workState,
    quantize,
    calibImages.length,
    boardTargetModel,
  ]);

  const hasBlockingDeployError = alignmentIssues.some((i) => i.level === 'error');
  const toggleLog = (k: StepKey) => setExpandedLogs((p) => ({ ...p, [k]: !p[k] }));
  const completedCount = Object.values(statusOf).filter((s) => s === 'done' || s === 'skipped').length;

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#F8FAFC] p-5">
      <div className="max-w-5xl mx-auto space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h1
              className="text-lg font-bold text-slate-900 flex items-center gap-2"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <BrainCircuitRegular className="w-5 h-5 text-[#107C41]" />
              <span>Model Conversion Timeline (SG2000 · TPU-MLIR 1.7)</span>
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              Upload <code>.onnx</code> untuk analisis otomatis, jalankan tiap tahap langsung dari Studio, dan deploy <code>.cvimodel</code> ke board tanpa salin perintah manual.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Progress</div>
              <div className="text-sm font-mono font-bold text-slate-900 tabular-nums">{completedCount} / 7 tahap</div>
            </div>
            <button
              type="button"
              onClick={() => {
                void refreshEnv();
                void refreshProjectMlir();
              }}
              className="h-8 px-3 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
            >
              <ArrowClockwiseRegular className={`w-3.5 h-3.5 ${envLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {banner && (
          <div
            className={`px-3 py-2 text-xs border rounded flex items-start justify-between gap-3 ${
              banner.type === 'ok'
                ? 'bg-[#F0FDF4] border-emerald-300 text-[#064E3B]'
                : banner.type === 'warn'
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-red-50 border-red-300 text-red-800'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-[11px] font-medium opacity-70 hover:opacity-100 shrink-0"
            >
              Tutup
            </button>
          </div>
        )}

        {/* Quick Preset Strip + Models Inventory */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-slate-900 mb-2">Preset Parameter Model</div>
              <div className="flex flex-wrap gap-1.5">
                {MLIR_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p.id)}
                    className={`px-2.5 py-1.5 rounded text-xs font-medium border transition-colors ${
                      presetId === p.id
                        ? 'bg-[#107C41] text-white border-[#107C41]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="text-[11px] text-slate-500 leading-relaxed">
              Preset mengisi nilai awal <code>mean</code>, <code>scale</code>, <code>pixel_format</code>, dan kuantisasi. Dimensi input tetap menyesuaikan otomatis dari file <code>.onnx</code> yang diunggah.
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
            <div className="px-3.5 py-2 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <div className="text-xs font-semibold text-slate-900">Models on Disk</div>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {models.length} file
              </span>
            </div>
            {models.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 text-center my-auto">
                Belum ada file model di <code>./projects/{project.slug}/models/</code>.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                {models.map((m) => {
                  const isOnnx = m.name.toLowerCase().endsWith('.onnx');
                  const isCvi = m.name.toLowerCase().endsWith('.cvimodel');
                  const isSelected = activeOnnx === m.name || boardTargetModel === m.name;
                  return (
                    <div
                      key={m.name}
                      className={`px-3.5 py-2 flex items-center justify-between gap-2 text-xs ${
                        isSelected ? 'bg-[#F0FDF4]/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-slate-900 truncate flex items-center gap-1.5">
                          <span className="truncate">{m.name}</span>
                          {isOnnx && m.onnxInfo?.valid && (
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-sans font-medium ${
                                m.onnxInfo.needsDowngrade
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              IR {m.onnxInfo.irVersion} · Op {m.onnxInfo.opsetVersion}
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-slate-500 font-mono tabular-nums">
                          {m.quantization} · {m.inputSize} · {formatBytes(m.sizeBytes)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isOnnx && (
                          <button
                            type="button"
                            onClick={() => void selectOnnxForPipeline(m.name)}
                            className={`px-2 py-1 text-[10.5px] font-medium rounded border whitespace-nowrap ${
                              activeOnnx === m.name
                                ? 'bg-[#107C41] text-white border-[#107C41]'
                                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {activeOnnx === m.name ? 'Active' : 'Use'}
                          </button>
                        )}
                        {!isCvi && (
                          <button
                            type="button"
                            disabled={extractingLabelModel !== null}
                            onClick={() => void extractLabelsForModel(m.name)}
                            title="Ekstrak ulang class labels dari metadata model (.onnx / .pt)"
                            className="px-2 py-1 text-[10.5px] font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                          >
                            {extractingLabelModel === m.name ? 'Extracting...' : 'Extract Labels'}
                          </button>
                        )}
                        {isCvi && (
                          <>
                            <button
                              type="button"
                              onClick={() => void bindToTpuNode(m.name)}
                              className="px-2 py-1 text-[10.5px] font-medium rounded border border-emerald-300 bg-[#F0FDF4] text-[#0C5E31] hover:bg-[#DCFCE7] whitespace-nowrap"
                            >
                              Bind TPU
                            </button>
                            <button
                              type="button"
                              onClick={() => void runBoardDeploy(m.name)}
                              disabled={runningStep !== null}
                              className="px-2 py-1 text-[10.5px] font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                            >
                              Deploy
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteModel(m.name)}
                          title="Hapus file model"
                          className="p-1 text-red-600 hover:bg-red-50 rounded"
                        >
                          <DeleteRegular className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* 7-Step Interactive Timeline */}
        <div className="relative pl-9 space-y-3">
          {/* Vertical timeline rail */}
          <div className="absolute left-[13px] top-4 bottom-4 w-[2px] bg-slate-200" aria-hidden="true" />

          {/* STEP 1: Environment */}
          <TimelineStep
            index={1}
            title="Environment TPU-MLIR 1.7"
            status={statusOf.env}
            badge={
              envStatus?.ready
                ? `Siap · ${envStatus.execBackend === 'wsl2' ? `WSL 2 (${envStatus.wslDistro})` : 'Linux'}`
                : envStatus
                  ? 'Perlu Setup'
                  : 'Memeriksa...'
            }
            actions={
              <button
                type="button"
                onClick={() => void runEnvSetup()}
                disabled={runningStep !== null}
                className="h-7 px-2.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-800 disabled:opacity-50 flex items-center gap-1"
              >
                <ArrowClockwiseRegular className={`w-3.5 h-3.5 ${runningStep === 'env' ? 'animate-spin' : ''}`} />
                <span>{envStatus?.ready ? 'Verify / Reinstall' : 'Setup Environment'}</span>
              </button>
            }
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <MetricCell label="Backend" value={envStatus?.execBackend === 'wsl2' ? `WSL 2 (${envStatus.wslDistro})` : envStatus?.execBackend || '—'} />
              <MetricCell label="tpu_mlir" value={envStatus?.tpuMlirVersion || 'Belum terpasang'} ok={Boolean(envStatus?.tpuMlirVersion)} />
              <MetricCell label="onnx" value={envStatus?.onnxVersion || '—'} ok={Boolean(envStatus?.onnxVersion)} />
              <MetricCell label="torch (.pt→ONNX)" value={envStatus?.hasTorch ? envStatus.torchVersion || 'siap' : 'Belum terpasang'} ok={Boolean(envStatus?.hasTorch)} />
            </div>
            <p className="text-[11px] text-slate-500 mt-2">
              Setup Python 3.10 &amp; <code>tpu_mlir==1.7</code> kini otomatis dijalankan oleh skrip instalasi (<code>install-windows.ps1</code> lewat WSL 2 atau <code>install-linux.sh</code> di Linux). Gunakan tombol di kanan hanya jika ingin memasang ulang atau memperbaiki environment.
            </p>
            {stepErrors.env && <InlineError text={stepErrors.env} />}
            <LogDrawer
              logs={stepLogs.env}
              open={Boolean(expandedLogs.env)}
              onToggle={() => toggleLog('env')}
            />
          </TimelineStep>

          {/* STEP 2: Upload & Auto-Analyze ONNX */}
          <TimelineStep
            index={2}
            title="Upload Model & Deteksi Otomatis ONNX"
            status={statusOf.model}
            badge={
              activeOnnx
                ? analyzing
                  ? 'Menganalisis...'
                  : activeAnalysis?.valid
                    ? activeAnalysis.needsDowngrade
                      ? 'Perlu Downgrade'
                      : 'Kompatibel'
                    : activeOnnx
                : 'Menunggu File'
            }
            actions={
              <button
                type="button"
                onClick={() => modelInputRef.current?.click()}
                disabled={uploadingModel}
                className="h-7 px-2.5 rounded bg-[#107C41] hover:bg-[#0D6835] text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
              >
                <ArrowUploadRegular className="w-3.5 h-3.5" />
                <span>{uploadingModel ? 'Mengunggah...' : activeOnnx ? 'Ganti File' : 'Upload Model'}</span>
              </button>
            }
          >
            <input
              ref={modelInputRef}
              type="file"
              accept=".cvimodel,.onnx,.pt"
              onChange={(e) => void handleModelUpload(e)}
              className="hidden"
            />
            {!activeOnnx ? (
              <div
                onClick={() => modelInputRef.current?.click()}
                className="border border-dashed border-emerald-400 bg-[#F0FDF4] hover:bg-[#DCFCE7] rounded-md p-4 text-center cursor-pointer transition-colors"
              >
                <ArrowUploadRegular className="w-5 h-5 text-[#107C41] mx-auto mb-1" />
                <div className="text-xs font-medium text-[#064E3B]">
                  Pilih <code>.onnx</code> / <code>.pt</code> untuk konversi (atau <code>.cvimodel</code> siap pakai)
                </div>
                <div className="text-[10.5px] text-slate-500 mt-0.5">
                  <code>.pt</code> dikonversi otomatis ke ONNX (torch/ultralytics, opset ≤17). Versi IR, Opset, input shape, dan kebutuhan downgrade terdeteksi saat upload.
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <MetricCell label="File Aktif" value={activeOnnx} mono />
                  <MetricCell
                    label="IR Version"
                    value={activeAnalysis?.irVersion ? `IR v${activeAnalysis.irVersion}` : '—'}
                    ok={activeAnalysis?.valid ? activeAnalysis.irVersion <= 8 : undefined}
                  />
                  <MetricCell
                    label="Opset"
                    value={activeAnalysis?.opsetVersion ? `Opset v${activeAnalysis.opsetVersion}` : '—'}
                    ok={activeAnalysis?.valid ? activeAnalysis.opsetVersion <= 17 : undefined}
                  />
                  <MetricCell
                    label="Input Shape"
                    value={
                      activeAnalysis?.inputShape?.length
                        ? `[${activeAnalysis.inputShape.join(',')}]`
                        : inputSize
                    }
                    mono
                  />
                </div>
                {activeAnalysis?.outputNames && activeAnalysis.outputNames.length > 0 && (
                  <div className="text-[11px] text-slate-600">
                    Output tensors:{' '}
                    <span className="font-mono text-slate-800">
                      {activeAnalysis.outputNames.join(', ')}
                    </span>
                  </div>
                )}
                {activeAnalysis?.error && !activeAnalysis.valid && (
                  <InlineError text={activeAnalysis.error} />
                )}
              </div>
            )}
          </TimelineStep>

          {/* STEP 3: Automatic ONNX Downgrade */}
          <TimelineStep
            index={3}
            title="Downgrade ONNX (IR v8 / Opset v17)"
            status={statusOf.downgrade}
            badge={
              statusOf.downgrade === 'skipped'
                ? 'Dilewati (Sudah Sesuai)'
                : statusOf.downgrade === 'needed'
                  ? 'Wajib Dijalankan'
                  : statusOf.downgrade === 'running'
                    ? 'Memproses...'
                    : statusOf.downgrade === 'error'
                      ? 'Gagal'
                      : 'Menunggu Model'
            }
            actions={
              activeOnnx && activeAnalysis?.needsDowngrade ? (
                <button
                  type="button"
                  onClick={() => void runDowngrade()}
                  disabled={runningStep !== null || !envStatus?.ready}
                  className="h-7 px-3 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                >
                  <PlayRegular className="w-3.5 h-3.5" />
                  <span>{runningStep === 'downgrade' ? 'Downgrading...' : 'Jalankan Downgrade'}</span>
                </button>
              ) : undefined
            }
          >
            {statusOf.downgrade === 'skipped' ? (
              <div className="text-xs text-slate-600">
                Model <code>{activeOnnx}</code> sudah menggunakan <strong>IR v{activeAnalysis?.irVersion}</strong> dan <strong>Opset v{activeAnalysis?.opsetVersion}</strong>, jadi tahap ini otomatis dilewati.
              </div>
            ) : activeAnalysis?.needsDowngrade ? (
              <div className="space-y-1.5 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                <div className="font-semibold">Alasan downgrade otomatis terdeteksi:</div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                  {activeAnalysis.downgradeReasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="text-xs text-slate-500">
                Akan otomatis aktif jika model <code>.onnx</code> yang diunggah memakai IR &gt; 8 atau Opset &gt; 17.
              </div>
            )}
            {stepErrors.downgrade && <InlineError text={stepErrors.downgrade} />}
            <LogDrawer
              logs={stepLogs.downgrade}
              open={Boolean(expandedLogs.downgrade)}
              onToggle={() => toggleLog('downgrade')}
            />
          </TimelineStep>

          {/* STEP 4: Model Transform (ONNX -> MLIR) */}
          <TimelineStep
            index={4}
            title="Model Transform (ONNX → MLIR)"
            status={statusOf.transform}
            badge={
              workState.transform?.ok
                ? `Berhasil · ${formatBytes(workState.transform.mlirSizeBytes)}`
                : runningStep === 'transform'
                  ? 'Berjalan...'
                  : stepErrors.transform
                    ? 'Gagal'
                    : 'Siap Dijalankan'
            }
            actions={
              <button
                type="button"
                onClick={() => void runTransform()}
                disabled={runningStep !== null || !activeOnnx || !envStatus?.ready}
                className="h-7 px-3 rounded bg-[#107C41] hover:bg-[#0D6835] text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
              >
                <PlayRegular className="w-3.5 h-3.5" />
                <span>{runningStep === 'transform' ? 'Memproses...' : workState.transform?.ok ? 'Jalankan Ulang' : 'Jalankan Transform'}</span>
              </button>
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <FormField label="Model Name" value={modelName} onChange={(v) => { setModelName(v); setPresetId('custom'); }} mono />
              <FormField label="Input Shapes" value={inputShapes} onChange={(v) => { setInputShapes(v); setPresetId('custom'); }} mono placeholder="[[1,3,640,640]]" />
              <label className="space-y-1">
                <span className="text-[10.5px] font-medium text-slate-600">Pixel Format</span>
                <select
                  value={pixelFormat}
                  onChange={(e) => setPixelFormat(e.target.value as 'rgb' | 'bgr')}
                  className="w-full h-8 px-2 font-mono text-[11px] border border-slate-300 rounded bg-white"
                >
                  <option value="rgb">rgb</option>
                  <option value="bgr">bgr</option>
                </select>
              </label>
              <FormField label="Mean" value={mean} onChange={(v) => { setMean(v); setPresetId('custom'); }} mono />
              <FormField label="Scale" value={scale} onChange={(v) => { setScale(v); setPresetId('custom'); }} mono />
              <FormField label="Output Names (opsional)" value={outputNames} onChange={setOutputNames} mono placeholder="otomatis dari model" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 mt-2.5 text-xs">
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={keepAspectRatio}
                  onChange={(e) => setKeepAspectRatio(e.target.checked)}
                  className="w-4 h-4 accent-[#107C41] rounded"
                />
                <span>Keep Aspect Ratio</span>
              </label>
              {workState.transform?.ok && (
                <div className="text-[11px] font-mono text-emerald-800 bg-[#F0FDF4] border border-emerald-200 px-2 py-0.5 rounded">
                  Output: {workState.transform.mlirFile} ({formatBytes(workState.transform.mlirSizeBytes)})
                </div>
              )}
            </div>
            {stepErrors.transform && <InlineError text={stepErrors.transform} />}
            <LogDrawer
              logs={stepLogs.transform}
              open={Boolean(expandedLogs.transform)}
              onToggle={() => toggleLog('transform')}
            />
          </TimelineStep>

          {/* STEP 5: Calibration Dataset & INT8 Calibration */}
          <TimelineStep
            index={5}
            title="Calibration Dataset & Kalibrasi (Khusus INT8)"
            status={statusOf.calibration}
            badge={
              quantize !== 'INT8'
                ? `Dilewati (${quantize})`
                : workState.calibration?.ok && !workState.calibration.skipped
                  ? `Berhasil · ${workState.calibration.tableLines} entri`
                  : `${calibImages.length}/10 min gambar`
            }
            actions={
              quantize === 'INT8' ? (
                <button
                  type="button"
                  onClick={() => void runCalibration()}
                  disabled={
                    runningStep !== null ||
                    !envStatus?.ready ||
                    !workState.transform?.ok ||
                    calibImages.length < 10
                  }
                  className="h-7 px-3 rounded bg-[#107C41] hover:bg-[#0D6835] text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                >
                  <PlayRegular className="w-3.5 h-3.5" />
                  <span>{runningStep === 'calibration' ? 'Mengkalibrasi...' : 'Jalankan Kalibrasi'}</span>
                </button>
              ) : undefined
            }
          >
            {quantize !== 'INT8' ? (
              <div className="text-xs text-slate-600">
                Mode kuantisasi saat ini adalah <strong>{quantize}</strong>. Kalibrasi dataset <strong>hanya wajib untuk INT8</strong>, sehingga langkah ini otomatis dilewati. Ubah mode kuantisasi di Step 6 jika ingin memakai INT8.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-medium text-slate-700">
                      Gambar Kalibrasi ({calibImages.length} file · minimal 10)
                    </span>
                    <span
                      className={`text-[10.5px] px-2 py-0.5 rounded font-medium ${
                        calibImages.length >= 10
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {calibImages.length >= 10 ? 'Siap' : `Kurang ${10 - calibImages.length}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => calibInputRef.current?.click()}
                    disabled={calibUploading}
                    className="h-7 px-2.5 rounded border border-emerald-400 bg-[#F0FDF4] hover:bg-[#DCFCE7] text-[#064E3B] text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                  >
                    <ImageRegular className="w-3.5 h-3.5" />
                    <span>{calibUploading ? 'Mengunggah...' : 'Upload Gambar Kalibrasi'}</span>
                  </button>
                  <input
                    ref={calibInputRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.bmp,.webp"
                    multiple
                    onChange={(e) => void handleCalibUpload(e)}
                    className="hidden"
                  />
                </div>

                {/* Progress bar toward minimum 10 images */}
                <div className="h-2 w-full bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${calibImages.length >= 10 ? 'bg-[#107C41]' : 'bg-amber-500'}`}
                    style={{ width: `${Math.min(100, (calibImages.length / 10) * 100)}%` }}
                  />
                </div>

                {calibImages.length > 0 && (
                  <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2 max-h-36 overflow-y-auto pr-1">
                    {calibImages.map((img) => (
                      <div
                        key={img.name}
                        className="group relative aspect-square rounded border border-slate-200 overflow-hidden bg-slate-100"
                        title={`${img.name} (${formatBytes(img.sizeBytes)})`}
                      >
                        <img
                          src={`/api/projects/${encodeURIComponent(project.slug)}/calib/file/${encodeURIComponent(img.name)}`}
                          alt={img.name}
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                        <button
                          type="button"
                          onClick={() => void handleDeleteCalib(img.name)}
                          className="absolute top-0.5 right-0.5 p-0.5 rounded bg-slate-900/75 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Hapus gambar"
                        >
                          <DeleteRegular className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <label className="space-y-1">
                    <span className="text-[10.5px] font-medium text-slate-600">Jumlah Sampel (input_num)</span>
                    <input
                      type="number"
                      min={10}
                      max={Math.max(10, calibImages.length)}
                      value={inputNum}
                      onChange={(e) => setInputNum(Math.max(10, Number(e.target.value) || 10))}
                      className="w-full h-8 px-2 font-mono text-[11px] border border-slate-300 rounded"
                    />
                  </label>
                  <FormField label="Nama Calibration Table" value={calibTable} onChange={setCalibTable} mono />
                </div>

                {workState.calibration?.ok && !workState.calibration.skipped && (
                  <div className="text-[11px] font-mono text-emerald-800 bg-[#F0FDF4] border border-emerald-200 px-2 py-1 rounded">
                    Output: {workState.calibration.tableFile} ({workState.calibration.tableLines} entri tensor · {workState.calibration.inputNum} sampel)
                  </div>
                )}
              </div>
            )}
            {stepErrors.calibration && <InlineError text={stepErrors.calibration} />}
            <LogDrawer
              logs={stepLogs.calibration}
              open={Boolean(expandedLogs.calibration)}
              onToggle={() => toggleLog('calibration')}
            />
          </TimelineStep>

          {/* STEP 6: Model Deploy (MLIR -> .cvimodel) */}
          <TimelineStep
            index={6}
            title="Compile Model (MLIR → .cvimodel)"
            status={statusOf.deploy}
            badge={
              workState.deploy?.ok && workState.deploy.quantize === quantize
                ? `Berhasil · ${formatBytes(workState.deploy.sizeBytes)}`
                : hasBlockingDeployError
                  ? 'Perlu Prasyarat'
                  : 'Siap Compile'
            }
            actions={
              <button
                type="button"
                onClick={() => void runDeployCompile()}
                disabled={runningStep !== null || !envStatus?.ready || hasBlockingDeployError}
                className="h-7 px-3 rounded bg-[#107C41] hover:bg-[#0D6835] text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
              >
                <PlayRegular className="w-3.5 h-3.5" />
                <span>{runningStep === 'deploy' ? 'Meng-compile...' : 'Compile .cvimodel'}</span>
              </button>
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[10.5px] font-medium text-slate-600">Kuantisasi</span>
                <select
                  value={quantize}
                  onChange={(e) => {
                    const q = e.target.value as QuantMode;
                    setQuantize(q);
                    setOutputModel(`${safeBase}_${q.toLowerCase()}_cv181x.cvimodel`);
                  }}
                  className="w-full h-8 px-2 font-mono text-[11px] border border-slate-300 rounded bg-white"
                >
                  <option value="INT8">INT8 (0.5 TOPS, wajib kalibrasi)</option>
                  <option value="BF16">BF16 (tanpa kalibrasi)</option>
                  <option value="F16">F16 (tanpa kalibrasi)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10.5px] font-medium text-slate-600">Customization Format</span>
                <select
                  value={customizationFormat}
                  onChange={(e) => setCustomizationFormat(e.target.value as CustomFormat)}
                  className="w-full h-8 px-2 font-mono text-[11px] border border-slate-300 rounded bg-white"
                >
                  <option value="RGB_PLANAR">RGB_PLANAR</option>
                  <option value="BGR_PLANAR">BGR_PLANAR</option>
                  <option value="RGB_PACKED">RGB_PACKED</option>
                  <option value="BGR_PACKED">BGR_PACKED</option>
                </select>
              </label>
              <FormField label="Output File (.cvimodel)" value={outputModel} onChange={setOutputModel} mono />
            </div>

            <div className="flex flex-wrap items-center gap-4 mt-2.5 text-xs">
              <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={quantInput}
                  onChange={(e) => setQuantInput(e.target.checked)}
                  className="w-4 h-4 accent-[#107C41] rounded"
                />
                <span>quant_input</span>
              </label>
              <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fusePreprocess}
                  onChange={(e) => setFusePreprocess(e.target.checked)}
                  className="w-4 h-4 accent-[#107C41] rounded"
                />
                <span>fuse_preprocess</span>
              </label>
              <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={alignedInput}
                  onChange={(e) => setAlignedInput(e.target.checked)}
                  className="w-4 h-4 accent-[#107C41] rounded"
                />
                <span>aligned_input</span>
              </label>
              <span className="ml-auto font-mono text-[10.5px] px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                Processor: cv181x (SG2000)
              </span>
            </div>

            {/* Alignment Check Banner */}
            {alignmentIssues.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {alignmentIssues.map((iss) => (
                  <div
                    key={iss.code}
                    className={`px-2.5 py-1.5 rounded border text-[11px] flex items-start gap-2 ${
                      iss.level === 'error'
                        ? 'bg-red-50 border-red-200 text-red-800'
                        : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}
                  >
                    <WarningFilled className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{iss.message}</span>
                  </div>
                ))}
              </div>
            )}

            {workState.deploy?.ok && (
              <div className="mt-2.5 text-[11px] font-mono text-emerald-800 bg-[#F0FDF4] border border-emerald-200 px-2 py-1 rounded">
                Output: {workState.deploy.outputModel} ({formatBytes(workState.deploy.sizeBytes)}) · {workState.deploy.quantize} · {workState.deploy.customizationFormat}
              </div>
            )}
            {stepErrors.deploy && <InlineError text={stepErrors.deploy} />}
            <LogDrawer
              logs={stepLogs.deploy}
              open={Boolean(expandedLogs.deploy)}
              onToggle={() => toggleLog('deploy')}
            />
          </TimelineStep>

          {/* STEP 7: Deploy to Milk-V Duo S */}
          <TimelineStep
            index={7}
            title="Deploy ke Milk-V Duo S"
            status={statusOf.board}
            badge={
              workState.boardDeploy?.ok && workState.boardDeploy.modelName === boardTargetModel
                ? `Terkirim · ${workState.boardDeploy.boardIp}`
                : cviModels.length > 0
                  ? 'Siap Kirim'
                  : 'Menunggu .cvimodel'
            }
            actions={
              <button
                type="button"
                onClick={() => void runBoardDeploy()}
                disabled={runningStep !== null || !boardTargetModel}
                className="h-7 px-3 rounded bg-[#107C41] hover:bg-[#0D6835] text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
              >
                <CloudArrowUpRegular className="w-3.5 h-3.5" />
                <span>{runningStep === 'board' ? 'Mengirim...' : 'Deploy ke Board'}</span>
              </button>
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[10.5px] font-medium text-slate-600">Pilih File .cvimodel</span>
                <select
                  value={boardTargetModel}
                  onChange={(e) => setBoardTargetModel(e.target.value)}
                  className="w-full h-8 px-2 font-mono text-[11px] border border-slate-300 rounded bg-white"
                >
                  {cviModels.length === 0 ? (
                    <option value="">Belum ada .cvimodel di disk</option>
                  ) : (
                    cviModels.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name} ({formatBytes(m.sizeBytes)})
                      </option>
                    ))
                  )}
                </select>
              </label>
              <MetricCell
                label="Tujuan di Board"
                value={`${project.sshUser || 'root'}@${project.boardIp || '192.168.42.1'}:/mnt/data/models/${boardTargetModel || '...'}`}
                mono
              />
            </div>
            {workState.boardDeploy?.ok && (
              <div className="mt-2.5 text-[11px] font-mono text-emerald-800 bg-[#F0FDF4] border border-emerald-200 px-2 py-1 rounded flex flex-wrap items-center justify-between gap-2">
                <span>
                  Terverifikasi: {workState.boardDeploy.remotePath} (
                  {formatBytes(workState.boardDeploy.remoteSizeBytes || 0)}) di{' '}
                  {workState.boardDeploy.boardIp}
                </span>
                <button
                  type="button"
                  onClick={() => bindToTpuNode(workState.boardDeploy!.modelName)}
                  className="px-2 py-0.5 rounded bg-white border border-emerald-300 text-[#0C5E31] font-sans font-semibold hover:bg-emerald-50"
                >
                  Bind ke Node TPU
                </button>
              </div>
            )}
            {stepErrors.board && <InlineError text={stepErrors.board} />}
            <LogDrawer
              logs={stepLogs.board}
              open={Boolean(expandedLogs.board)}
              onToggle={() => toggleLog('board')}
            />
          </TimelineStep>
        </div>
      </div>
    </div>
  );
}

function TimelineStep({
  index,
  title,
  status,
  badge,
  actions,
  children,
}: {
  index: number;
  title: string;
  status: StepStatus;
  badge?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const badgeClass =
    status === 'done'
      ? 'bg-emerald-100 text-emerald-800'
      : status === 'running'
        ? 'bg-sky-100 text-sky-800'
        : status === 'needed'
          ? 'bg-amber-100 text-amber-800'
          : status === 'skipped'
            ? 'bg-slate-100 text-slate-600'
            : status === 'error'
              ? 'bg-red-100 text-red-800'
              : 'bg-slate-100 text-slate-600';

  return (
    <div className="relative">
      {/* Node icon on left rail */}
      <div
        className="absolute -left-9 top-3 w-7 h-7 rounded-full flex items-center justify-center bg-[#F8FAFC] z-10"
        aria-hidden="true"
      >
        {status === 'done' ? (
          <CheckmarkCircleFilled className="w-6 h-6 text-[#107C41]" />
        ) : status === 'running' ? (
          <div className="w-5 h-5 rounded-full border-2 border-sky-600 border-t-transparent animate-spin" />
        ) : status === 'needed' ? (
          <WarningFilled className="w-5 h-5 text-amber-500" />
        ) : status === 'skipped' ? (
          <SubtractCircleRegular className="w-5 h-5 text-slate-400" />
        ) : status === 'error' ? (
          <DismissCircleFilled className="w-5 h-5 text-red-600" />
        ) : (
          <div className="w-5 h-5 rounded-full border-2 border-slate-300 bg-white flex items-center justify-center text-[10px] font-mono font-bold text-slate-500">
            {index}
          </div>
        )}
      </div>

      <div
        className={`bg-white border rounded-lg overflow-hidden ${
          status === 'needed'
            ? 'border-amber-300'
            : status === 'error'
              ? 'border-red-300'
              : status === 'done'
                ? 'border-emerald-200'
                : 'border-slate-200'
        }`}
      >
        <div className="px-4 py-2.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[10.5px] font-mono font-bold text-slate-400">0{index}</span>
            <h2 className="text-xs font-semibold text-slate-900 truncate">{title}</h2>
            {badge && (
              <span className={`text-[10px] px-2 py-0.5 rounded font-medium whitespace-nowrap ${badgeClass}`}>
                {badge}
              </span>
            )}
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </div>
        <div className="p-3.5">{children}</div>
      </div>
    </div>
  );
}

function MetricCell({
  label,
  value,
  mono,
  ok,
}: {
  label: string;
  value: string;
  mono?: boolean;
  ok?: boolean;
}) {
  return (
    <div className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 min-w-0">
      <div className="text-[10px] text-slate-500 font-medium">{label}</div>
      <div
        className={`text-[11px] font-semibold truncate flex items-center gap-1 ${
          mono ? 'font-mono' : ''
        } ${ok === true ? 'text-emerald-700' : ok === false ? 'text-amber-700' : 'text-slate-900'}`}
        title={value}
      >
        {ok === true && <CheckmarkRegular className="w-3 h-3 shrink-0" />}
        <span className="truncate">{value}</span>
      </div>
    </div>
  );
}

function FormField({
  label,
  value,
  onChange,
  mono,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  mono?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="space-y-1">
      <span className="text-[10.5px] font-medium text-slate-600">{label}</span>
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full h-8 px-2 text-[11px] border border-slate-300 rounded ${mono ? 'font-mono' : ''}`}
      />
    </label>
  );
}

function InlineError({ text }: { text: string }) {
  return (
    <div className="mt-2 px-2.5 py-1.5 rounded bg-red-50 border border-red-200 text-[11px] text-red-800">
      {text}
    </div>
  );
}

function LogDrawer({
  logs,
  open,
  onToggle,
}: {
  logs?: ConsoleEntry[];
  open: boolean;
  onToggle: () => void;
}) {
  if (!logs || logs.length === 0) return null;
  return (
    <div className="mt-2.5 border border-slate-200 rounded overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        className="w-full px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200/70 text-[11px] font-medium text-slate-700 flex items-center justify-between"
      >
        <span className="flex items-center gap-1">
          {open ? <ChevronDownRegular className="w-3.5 h-3.5" /> : <ChevronRightRegular className="w-3.5 h-3.5" />}
          <span>Log Eksekusi ({logs.length} baris)</span>
        </span>
        <span className="font-mono text-[10px] text-slate-500">
          {logs[logs.length - 1]?.level}
        </span>
      </button>
      {open && (
        <div className="bg-slate-950 text-slate-200 p-2.5 max-h-48 overflow-y-auto font-mono text-[10.5px] leading-relaxed space-y-0.5">
          {logs.map((entry) => (
            <div
              key={entry.id}
              className={
                entry.level === 'ERROR'
                  ? 'text-red-300'
                  : entry.level === 'WARN'
                    ? 'text-amber-300'
                    : entry.level === 'OK'
                      ? 'text-emerald-300'
                      : 'text-slate-200'
              }
            >
              <span className="text-slate-500 mr-1.5">{entry.timestamp}</span>
              <span className="whitespace-pre-wrap break-words">{entry.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
