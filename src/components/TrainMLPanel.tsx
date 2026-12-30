import React, { useMemo, useState } from 'react';
import {
  ArrowDownloadRegular,
  ArrowUploadRegular,
  BrainCircuitRegular,
  CheckmarkRegular,
  ChevronDownRegular,
  ChevronRightRegular,
  CopyRegular,
  DeleteRegular,
} from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';

type PresetId = 'yolov11n' | 'yolov8n' | 'scrfd' | 'custom';
type QuantMode = 'INT8' | 'F16' | 'BF16';

interface MlirPreset {
  id: PresetId;
  label: string;
  modelName: string;
  modelDef: string;
  dataset: string;
  inputShapes: string;
  inputSize: string;
  mean: string;
  scale: string;
  pixelFormat: 'rgb' | 'bgr';
  keepAspectRatio: boolean;
  outputNames: string;
  inputNum: number;
  calibTable: string;
  quantize: QuantMode;
  quantInput: boolean;
  customizationFormat: 'RGB_PLANAR' | 'BGR_PLANAR' | 'RGB_PACKED' | 'BGR_PACKED';
  fusePreprocess: boolean;
  alignedInput: boolean;
  enableDowngrade: boolean;
}

const MLIR_PRESETS: MlirPreset[] = [
  {
    id: 'yolov11n',
    label: 'YOLOv11n 640×640',
    modelName: 'yolov11n',
    modelDef: 'yolov11n.onnx',
    dataset: './calib_images',
    inputShapes: '[[1,3,640,640]]',
    inputSize: '640x640',
    mean: '0.0,0.0,0.0',
    scale: '0.0039216,0.0039216,0.0039216',
    pixelFormat: 'rgb',
    keepAspectRatio: true,
    outputNames: '',
    inputNum: 100,
    calibTable: 'yolov11n_cali_table',
    quantize: 'INT8',
    quantInput: true,
    customizationFormat: 'RGB_PLANAR',
    fusePreprocess: true,
    alignedInput: false,
    enableDowngrade: true,
  },
  {
    id: 'yolov8n',
    label: 'YOLOv8n 640×640',
    modelName: 'yolov8n',
    modelDef: 'yolov8n.onnx',
    dataset: './calib_images',
    inputShapes: '[[1,3,640,640]]',
    inputSize: '640x640',
    mean: '0.0,0.0,0.0',
    scale: '0.0039216,0.0039216,0.0039216',
    pixelFormat: 'rgb',
    keepAspectRatio: true,
    outputNames: '',
    inputNum: 100,
    calibTable: 'yolov8n_cali_table',
    quantize: 'INT8',
    quantInput: true,
    customizationFormat: 'RGB_PLANAR',
    fusePreprocess: true,
    alignedInput: false,
    enableDowngrade: false,
  },
  {
    id: 'scrfd',
    label: 'SCRFD 768×432',
    modelName: 'scrfd_768_432',
    modelDef: 'scrfd_768_432.onnx',
    dataset: './calib_faces',
    inputShapes: '[[1,3,432,768]]',
    inputSize: '768x432',
    mean: '127.5,127.5,127.5',
    scale: '0.0078125,0.0078125,0.0078125',
    pixelFormat: 'rgb',
    keepAspectRatio: false,
    outputNames: '',
    inputNum: 100,
    calibTable: 'scrfd_cali_table',
    quantize: 'INT8',
    quantInput: true,
    customizationFormat: 'RGB_PLANAR',
    fusePreprocess: false,
    alignedInput: false,
    enableDowngrade: false,
  },
  {
    id: 'custom',
    label: 'Custom',
    modelName: 'custom_detector',
    modelDef: 'custom_detector.onnx',
    dataset: './calib_images',
    inputShapes: '[[1,3,640,640]]',
    inputSize: '640x640',
    mean: '0.0,0.0,0.0',
    scale: '0.0039216,0.0039216,0.0039216',
    pixelFormat: 'rgb',
    keepAspectRatio: false,
    outputNames: '',
    inputNum: 100,
    calibTable: 'custom_detector_cali_table',
    quantize: 'INT8',
    quantInput: true,
    customizationFormat: 'RGB_PLANAR',
    fusePreprocess: false,
    alignedInput: false,
    enableDowngrade: false,
  },
];

export function TrainMLPanel() {
  const models = useStudioStore((s) => s.models);
  const project = useStudioStore((s) => s.project);
  const uploadModelBinary = useStudioStore((s) => s.uploadModelBinary);
  const deleteModel = useStudioStore((s) => s.deleteModel);
  const updateNodeConfig = useStudioStore((s) => s.updateNodeConfig);
  const pushConsoleLog = useStudioStore((s) => s.pushConsoleLog);
  const nodes = useStudioStore((s) => s.nodes);

  const [presetId, setPresetId] = useState<PresetId>('yolov11n');
  const [envOpen, setEnvOpen] = useState(false);

  // Step 2: Optional ONNX downgrade
  const [enableDowngrade, setEnableDowngrade] = useState(true);

  // Step 3: model_transform.py
  const [modelName, setModelName] = useState('yolov11n');
  const [modelDef, setModelDef] = useState('yolov11n.onnx');
  const [dataset, setDataset] = useState('./calib_images');
  const [inputShapes, setInputShapes] = useState('[[1,3,640,640]]');
  const [inputSize, setInputSize] = useState('640x640');
  const [mean, setMean] = useState('0.0,0.0,0.0');
  const [scale, setScale] = useState('0.0039216,0.0039216,0.0039216');
  const [pixelFormat, setPixelFormat] = useState<'rgb' | 'bgr'>('rgb');
  const [keepAspectRatio, setKeepAspectRatio] = useState(true);
  const [outputNames, setOutputNames] = useState('');

  // Step 4: run_calibration.py
  const [inputNum, setInputNum] = useState(100);
  const [calibTable, setCalibTable] = useState('yolov11n_cali_table');

  // Step 5: model_deploy.py
  const [quantize, setQuantize] = useState<QuantMode>('INT8');
  const [quantInput, setQuantInput] = useState(true);
  const [customizationFormat, setCustomizationFormat] = useState<
    'RGB_PLANAR' | 'BGR_PLANAR' | 'RGB_PACKED' | 'BGR_PACKED'
  >('RGB_PLANAR');
  const [fusePreprocess, setFusePreprocess] = useState(true);
  const [alignedInput, setAlignedInput] = useState(false);
  const [outputModel, setOutputModel] = useState('yolov11n_int8_cv181x.cvimodel');

  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const safeBase =
    modelName
      .replace(/\.(cvimodel|onnx|pt)$/i, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom_detector';

  const applyPreset = (id: PresetId) => {
    const p = MLIR_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPresetId(id);
    setModelName(p.modelName);
    setModelDef(p.modelDef);
    setDataset(p.dataset);
    setInputShapes(p.inputShapes);
    setInputSize(p.inputSize);
    setMean(p.mean);
    setScale(p.scale);
    setPixelFormat(p.pixelFormat);
    setKeepAspectRatio(p.keepAspectRatio);
    setOutputNames(p.outputNames);
    setInputNum(p.inputNum);
    setCalibTable(p.calibTable);
    setQuantize(p.quantize);
    setQuantInput(p.quantInput);
    setCustomizationFormat(p.customizationFormat);
    setFusePreprocess(p.fusePreprocess);
    setAlignedInput(p.alignedInput);
    setEnableDowngrade(p.enableDowngrade);
    setOutputModel(`${p.modelName}_${p.quantize.toLowerCase()}_cv181x.cvimodel`);
  };

  const copyBlock = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1400);
  };

  const envSetupCmd = `# Step 1: Setup Python 3.10 venv + TPU-MLIR 1.7 (Ubuntu/WSL2)
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh
uv python install 3.10
uv venv tpu_env --python 3.10
source tpu_env/bin/activate

# Install pinned packages for SG2000 (cv181x)
uv pip install "tpu_mlir==1.7" "tpu_mlir[onnx]==1.7" onnx "setuptools<70"

# Backup libc and clear execstack flag on bundled libs if needed on WSL2/Ubuntu 24.04
sudo cp -n /lib/x86_64-linux-gnu/libc.so.6 /lib/x86_64-linux-gnu/libc.so.6.bak || true
if command -v patchelf >/dev/null; then
  find tpu_env -name "*.so*" -exec patchelf --clear-execstack {} \\; 2>/dev/null || true
fi`;

  const effectiveOnnx = enableDowngrade ? `${safeBase}_ir8_op17.onnx` : modelDef.trim() || `${safeBase}.onnx`;

  const downgradeCmd = `# Step 2 (Optional): Downgrade ONNX IR v8 / Opset v17 for tpu_mlir==1.7
python3 - <<'PY'
import onnx
from onnx import version_converter
m = onnx.load("${modelDef.trim() || `${safeBase}.onnx`}")
m = version_converter.convert_version(m, 17)
m.ir_version = 8
onnx.save(m, "${effectiveOnnx}")
print("Saved ${effectiveOnnx} (ir_version=8, opset=17)")
PY`;

  const transformCmd = useMemo(() => {
    const lines = [
      'model_transform.py \\',
      `  --model_name ${safeBase} \\`,
      `  --model_def ${effectiveOnnx} \\`,
      `  --input_shapes ${inputShapes.trim() || '[[1,3,640,640]]'} \\`,
      `  --mean ${mean.trim() || '0.0,0.0,0.0'} \\`,
      `  --scale ${scale.trim() || '0.0039216,0.0039216,0.0039216'} \\`,
      `  --pixel_format ${pixelFormat} \\`,
    ];
    if (keepAspectRatio) {
      lines.push('  --keep_aspect_ratio \\');
    }
    if (outputNames.trim()) {
      lines.push(`  --output_names ${outputNames.trim()} \\`);
    }
    lines.push(`  --mlir ${safeBase}.mlir`);
    return lines.join('\n');
  }, [safeBase, effectiveOnnx, inputShapes, mean, scale, pixelFormat, keepAspectRatio, outputNames]);

  const calibrationCmd = `run_calibration.py ${safeBase}.mlir \\
  --dataset ${dataset.trim() || './calib_images'} \\
  --input_num ${Math.max(1, Number(inputNum) || 100)} \\
  -o ${calibTable.trim() || `${safeBase}_cali_table`}`;

  const deployCmd = useMemo(() => {
    const lines = [
      'model_deploy.py \\',
      `  --mlir ${safeBase}.mlir \\`,
      `  --quantize ${quantize} \\`,
    ];
    if (quantize === 'INT8') {
      lines.push(`  --calibration_table ${calibTable.trim() || `${safeBase}_cali_table`} \\`);
    }
    if (quantInput) {
      lines.push('  --quant_input \\');
    }
    lines.push('  --processor cv181x \\');
    lines.push(`  --customization_format ${customizationFormat} \\`);
    if (fusePreprocess) {
      lines.push('  --fuse_preprocess \\');
    }
    if (alignedInput) {
      lines.push('  --aligned_input \\');
    }
    lines.push(`  --model ${outputModel.trim() || `${safeBase}_${quantize.toLowerCase()}_cv181x.cvimodel`}`);
    return lines.join('\n');
  }, [safeBase, quantize, calibTable, quantInput, customizationFormat, fusePreprocess, alignedInput, outputModel]);

  const scpCmd = `scp ${outputModel.trim() || `${safeBase}_${quantize.toLowerCase()}_cv181x.cvimodel`} ${project.sshUser || 'root'}@${project.boardIp || '192.168.42.1'}:/mnt/data/models/`;

  const fullScript = useMemo(() => {
    const parts = ['#!/usr/bin/env bash', 'set -euo pipefail', '', envSetupCmd, ''];
    if (enableDowngrade) {
      parts.push(downgradeCmd, '');
    }
    parts.push('# Step 3: Transform ONNX -> MLIR', transformCmd, '');
    if (quantize === 'INT8') {
      parts.push('# Step 4: INT8 Calibration', calibrationCmd, '');
    }
    parts.push('# Step 5: Deploy MLIR -> cv181x .cvimodel', deployCmd, '');
    parts.push('# Step 6: Copy to Milk-V Duo S', scpCmd, '');
    return parts.join('\n');
  }, [envSetupCmd, enableDowngrade, downgradeCmd, transformCmd, quantize, calibrationCmd, deployCmd, scpCmd]);

  const downloadScript = () => {
    const blob = new Blob([fullScript], { type: 'text/x-shellscript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `convert_${safeBase}_cv181x.sh`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const clean = file.name.replace(/\.(cvimodel|onnx|pt)$/i, '');
    setModelName(clean);
    setModelDef(file.name);
    setUploading(true);
    setStatusMsg(null);
    const res = await uploadModelBinary(file, inputSize, quantize === 'F16' ? 'BF16' : quantize);
    setUploading(false);
    if (res.ok) {
      setStatusMsg({ type: 'ok', text: `Uploaded ${file.name} (${(file.size / 1024).toFixed(1)} KB) to disk.` });
    } else {
      setStatusMsg({ type: 'error', text: res.error || 'Upload failed' });
    }
  };

  const bindToTpuNode = (name: string) => {
    const tpu = nodes.find(
      (n) =>
        n.data.typeId === 'tpu_model' ||
        n.data.typeId === 'yolov8_detector' ||
        n.data.typeId === 'scrfd_detector'
    );
    if (!tpu) {
      const msg = 'No TPU Model / YOLOv8 / SCRFD node found in the current graph. Add one first to bind this model.';
      setStatusMsg({ type: 'error', text: msg });
      pushConsoleLog({
        id: `ml-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        channel: 'build',
        level: 'WARN',
        text: msg,
      });
      return;
    }
    updateNodeConfig(tpu.id, {
      modelPath: `/mnt/data/models/${name}`,
      inputSize,
      quantization: quantize === 'F16' ? 'BF16' : quantize,
    });
    const msg = `Bound /mnt/data/models/${name} to ${tpu.data.instanceName}.`;
    setStatusMsg({ type: 'ok', text: msg });
    pushConsoleLog({
      id: `ml-${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
      channel: 'build',
      level: 'OK',
      text: msg,
    });
  };

  const handleDelete = async (name: string) => {
    const res = await deleteModel(name);
    if (res.ok) {
      setStatusMsg({ type: 'ok', text: `Removed ${name} from disk.` });
    } else {
      setStatusMsg({ type: 'error', text: res.error || 'Delete failed' });
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#F8FAFC] p-5">
      <div className="max-w-5xl mx-auto space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h1
              className="text-lg font-bold text-slate-900 flex items-center gap-2"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <BrainCircuitRegular className="w-5 h-5 text-[#107C41]" />
              <span>TPU-MLIR 1.7 Conversion Workflow (SG2000 / cv181x)</span>
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              Upload binary <code>.cvimodel</code>, <code>.onnx</code>, atau <code>.pt</code> dan bangun skrip konversi langkah demi langkah menggunakan <code>tpu_mlir==1.7</code>.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => copyBlock('full', fullScript)}
              className="h-8 px-3 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
            >
              {copiedKey === 'full' ? <CheckmarkRegular className="w-3.5 h-3.5 text-emerald-600" /> : <CopyRegular className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'full' ? 'Copied!' : 'Copy Full Script'}</span>
            </button>
            <button
              type="button"
              onClick={downloadScript}
              className="h-8 px-3 rounded bg-[#107C41] hover:bg-[#0D6835] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <ArrowDownloadRegular className="w-3.5 h-3.5" />
              <span>Download .sh</span>
            </button>
          </div>
        </div>

        {statusMsg && (
          <div
            className={`px-3 py-2 text-xs border rounded ${
              statusMsg.type === 'ok'
                ? 'bg-[#F0FDF4] border-emerald-300 text-[#064E3B]'
                : 'bg-red-50 border-red-300 text-red-800'
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        {/* Top Row: Upload + Models on Disk */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">Upload Real Model File</h2>
            <label
              className={`block border border-dashed border-emerald-400 bg-[#F0FDF4] rounded-md p-4 text-center cursor-pointer hover:bg-[#DCFCE7] transition-colors ${
                uploading ? 'opacity-60 pointer-events-none' : ''
              }`}
            >
              <ArrowUploadRegular className="w-6 h-6 text-[#107C41] mx-auto mb-1" />
              <div className="text-xs font-medium text-[#064E3B]">
                {uploading ? 'Uploading binary to project folder...' : 'Select local .cvimodel, .onnx, or .pt file'}
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                Writes actual bytes to ./projects/&lt;slug&gt;/models/ (max 64 MB)
              </div>
              <input
                type="file"
                accept=".cvimodel,.onnx,.pt"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
            </label>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Models on Disk</h2>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {models.length} file{models.length === 1 ? '' : 's'}
              </span>
            </div>
            {models.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 text-center my-auto">
                No model binaries uploaded yet in <code>./projects/&lt;slug&gt;/models/</code>.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                {models.map((m) => (
                  <div
                    key={m.name}
                    className="px-4 py-2 flex items-center justify-between gap-3 text-xs hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-slate-900 truncate">{m.name}</div>
                      <div className="text-[10.5px] text-slate-500 tabular-nums font-mono">
                        {m.quantization} · {m.inputSize} · {(m.sizeBytes / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => bindToTpuNode(m.name)}
                        className="px-2 py-1 text-[10.5px] font-medium rounded border border-emerald-300 bg-[#F0FDF4] text-[#0C5E31] hover:bg-[#DCFCE7] whitespace-nowrap"
                      >
                        Bind to TPU
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(m.name)}
                        title="Delete model from disk"
                        className="p-1 text-red-600 hover:bg-red-50 rounded"
                      >
                        <DeleteRegular className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Presets Bar */}
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-semibold text-slate-800">Workflow Preset</div>
          <div className="flex flex-wrap items-center gap-1.5">
            {MLIR_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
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

        {/* Step 1: Environment Setup (Collapsible) */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div
            onClick={() => setEnvOpen((v) => !v)}
            className="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              {envOpen ? <ChevronDownRegular className="w-4 h-4" /> : <ChevronRightRegular className="w-4 h-4" />}
              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px]">STEP 1</span>
              <span>Environment Setup (uv · Python 3.10 · tpu_mlir==1.7 · patchelf)</span>
            </div>
            <CopyBtn copied={copiedKey === 'step1'} onClick={() => copyBlock('step1', envSetupCmd)} />
          </div>
          {envOpen && (
            <div className="px-4 pb-4">
              <pre className="bg-slate-900 text-emerald-200 rounded-md p-3 text-[10.5px] font-mono overflow-x-auto leading-relaxed">
                {envSetupCmd}
              </pre>
            </div>
          )}
        </div>

        {/* Step 2: Optional ONNX Downgrade */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={enableDowngrade}
                onChange={(e) => setEnableDowngrade(e.target.checked)}
                className="w-4 h-4 accent-[#107C41] rounded"
              />
              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-mono text-[10px]">STEP 2</span>
              <span>Optional ONNX_Downgrade (IR v8 / Opset v17)</span>
            </label>
            {enableDowngrade && (
              <CopyBtn copied={copiedKey === 'step2'} onClick={() => copyBlock('step2', downgradeCmd)} />
            )}
          </div>
          {enableDowngrade && (
            <pre className="bg-slate-900 text-amber-200 rounded-md p-3 text-[10.5px] font-mono overflow-x-auto leading-relaxed">
              {downgradeCmd}
            </pre>
          )}
        </div>

        {/* Step 3: model_transform.py */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 font-mono text-[10px]">STEP 3</span>
              <span>model_transform.py (ONNX → MLIR)</span>
            </div>
            <CopyBtn copied={copiedKey === 'step3'} onClick={() => copyBlock('step3', transformCmd)} />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
            <FormField label="model_name" value={modelName} onChange={(v) => { setModelName(v); setPresetId('custom'); }} mono />
            <FormField label="model_def" value={modelDef} onChange={(v) => { setModelDef(v); setPresetId('custom'); }} mono />
            <FormField label="input_shapes" value={inputShapes} onChange={(v) => { setInputShapes(v); setPresetId('custom'); }} mono />
            <FormField label="mean" value={mean} onChange={(v) => { setMean(v); setPresetId('custom'); }} mono />
            <FormField label="scale" value={scale} onChange={(v) => { setScale(v); setPresetId('custom'); }} mono />
            <FormField label="dataset (calib)" value={dataset} onChange={setDataset} mono />
            <label className="space-y-1">
              <span className="text-[10.5px] font-medium text-slate-600">pixel_format</span>
              <select
                value={pixelFormat}
                onChange={(e) => setPixelFormat(e.target.value as 'rgb' | 'bgr')}
                className="w-full h-8 px-2 font-mono text-[11px] border border-slate-300 rounded bg-white"
              >
                <option value="rgb">rgb</option>
                <option value="bgr">bgr</option>
              </select>
            </label>
            <FormField label="output_names (optional)" value={outputNames} onChange={setOutputNames} mono placeholder="e.g. output0" />
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={keepAspectRatio}
                  onChange={(e) => setKeepAspectRatio(e.target.checked)}
                  className="w-4 h-4 accent-[#107C41] rounded"
                />
                <span className="font-mono text-[11px]">--keep_aspect_ratio</span>
              </label>
            </div>
          </div>
          <pre className="bg-slate-900 text-emerald-200 rounded-md p-3 text-[10.5px] font-mono overflow-x-auto leading-relaxed">
            {transformCmd}
          </pre>
        </div>

        {/* Step 4: run_calibration.py */}
        {quantize === 'INT8' && (
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-800 border border-violet-200 font-mono text-[10px]">STEP 4</span>
                <span>run_calibration.py (INT8 Calibration Table)</span>
              </div>
              <CopyBtn copied={copiedKey === 'step4'} onClick={() => copyBlock('step4', calibrationCmd)} />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[10.5px] font-medium text-slate-600">input_num</span>
                <input
                  type="number"
                  min={1}
                  max={2000}
                  value={inputNum}
                  onChange={(e) => setInputNum(Math.max(1, Number(e.target.value) || 100))}
                  className="w-full h-8 px-2 font-mono text-[11px] border border-slate-300 rounded"
                />
              </label>
              <FormField label="calib_table (-o)" value={calibTable} onChange={setCalibTable} mono />
            </div>
            <pre className="bg-slate-900 text-emerald-200 rounded-md p-3 text-[10.5px] font-mono overflow-x-auto leading-relaxed">
              {calibrationCmd}
            </pre>
          </div>
        )}

        {/* Step 5: model_deploy.py */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[10px]">STEP 5</span>
              <span>model_deploy.py (MLIR → cv181x .cvimodel)</span>
            </div>
            <CopyBtn copied={copiedKey === 'step5'} onClick={() => copyBlock('step5', deployCmd)} />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="text-[10.5px] font-medium text-slate-600">quantize</span>
              <select
                value={quantize}
                onChange={(e) => {
                  const q = e.target.value as QuantMode;
                  setQuantize(q);
                  setOutputModel(`${safeBase}_${q.toLowerCase()}_cv181x.cvimodel`);
                }}
                className="w-full h-8 px-2 font-mono text-[11px] border border-slate-300 rounded bg-white"
              >
                <option value="INT8">INT8 (0.5 TOPS native)</option>
                <option value="BF16">BF16</option>
                <option value="F16">F16</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10.5px] font-medium text-slate-600">customization_format</span>
              <select
                value={customizationFormat}
                onChange={(e) =>
                  setCustomizationFormat(
                    e.target.value as 'RGB_PLANAR' | 'BGR_PLANAR' | 'RGB_PACKED' | 'BGR_PACKED'
                  )
                }
                className="w-full h-8 px-2 font-mono text-[11px] border border-slate-300 rounded bg-white"
              >
                <option value="RGB_PLANAR">RGB_PLANAR</option>
                <option value="BGR_PLANAR">BGR_PLANAR</option>
                <option value="RGB_PACKED">RGB_PACKED</option>
                <option value="BGR_PACKED">BGR_PACKED</option>
              </select>
            </label>
            <FormField label="output_model" value={outputModel} onChange={setOutputModel} mono />
            <div className="md:col-span-3 flex flex-wrap items-center gap-4 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={quantInput}
                  onChange={(e) => setQuantInput(e.target.checked)}
                  className="w-4 h-4 accent-[#107C41] rounded"
                />
                <span className="font-mono text-[11px]">--quant_input</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fusePreprocess}
                  onChange={(e) => setFusePreprocess(e.target.checked)}
                  className="w-4 h-4 accent-[#107C41] rounded"
                />
                <span className="font-mono text-[11px]">--fuse_preprocess</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={alignedInput}
                  onChange={(e) => setAlignedInput(e.target.checked)}
                  className="w-4 h-4 accent-[#107C41] rounded"
                />
                <span className="font-mono text-[11px]">--aligned_input</span>
              </label>
              <span className="ml-auto font-mono text-[10.5px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                --processor cv181x
              </span>
            </div>
          </div>
          <pre className="bg-slate-900 text-emerald-200 rounded-md p-3 text-[10.5px] font-mono overflow-x-auto leading-relaxed">
            {deployCmd}
          </pre>
        </div>

        {/* Step 6: Copy to Board */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]">STEP 6</span>
              <span>Copy .cvimodel to Milk-V Duo S (/mnt/data/models/)</span>
            </div>
            <CopyBtn copied={copiedKey === 'step6'} onClick={() => copyBlock('step6', scpCmd)} />
          </div>
          <pre className="bg-slate-900 text-sky-200 rounded-md p-3 text-[10.5px] font-mono overflow-x-auto leading-relaxed">
            {scpCmd}
          </pre>
        </div>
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

function CopyBtn({ copied, onClick }: { copied: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="px-2 py-1 text-[10.5px] font-medium rounded border border-slate-300 bg-slate-50 hover:bg-[#F0FDF4] text-slate-700 flex items-center gap-1 shrink-0"
    >
      {copied ? <CheckmarkRegular className="w-3 h-3 text-emerald-600" /> : <CopyRegular className="w-3 h-3" />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}
