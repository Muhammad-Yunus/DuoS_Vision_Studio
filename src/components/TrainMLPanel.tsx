import React, { useState } from 'react';
import {
  ArrowUploadRegular,
  BrainCircuitRegular,
  CopyRegular,
  DeleteRegular,
} from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';

export function TrainMLPanel() {
  const models = useStudioStore((s) => s.models);
  const uploadModelBinary = useStudioStore((s) => s.uploadModelBinary);
  const deleteModel = useStudioStore((s) => s.deleteModel);
  const updateNodeConfig = useStudioStore((s) => s.updateNodeConfig);
  const pushConsoleLog = useStudioStore((s) => s.pushConsoleLog);
  const nodes = useStudioStore((s) => s.nodes);

  const [modelName, setModelName] = useState('custom_detector');
  const [inputSize, setInputSize] = useState('640x640');
  const [quantization, setQuantization] = useState<'INT8' | 'BF16'>('INT8');
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const lowerName = modelName.trim().toLowerCase();
  const isPt = lowerName.endsWith('.pt');
  const isCvimodel = lowerName.endsWith('.cvimodel');
  const baseName =
    modelName
      .replace(/\.(cvimodel|onnx|pt)$/i, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom_detector';

  const resMatch = inputSize.match(/(\d+)\s*[xX]\s*(\d+)/);
  const inputH = resMatch ? resMatch[1] : '640';
  const inputW = resMatch ? resMatch[2] : '640';

  const tpuScript = isCvimodel
    ? `# SG2000 (cv181x) Model Already Compiled (${quantization})
# Copy ${baseName}.cvimodel directly to target board /mnt/data/models/
scp ./models/${baseName}.cvimodel root@192.168.42.1:/mnt/data/models/

# Or re-run conversion from the original ONNX source:
model_transform.py \\
  --model_name ${baseName} \\
  --model_def ${baseName}.onnx \\
  --input_shapes [[1,3,${inputH},${inputW}]] \\
  --mean 0.0,0.0,0.0 --scale 0.0039216,0.0039216,0.0039216 \\
  --pixel_format rgb \\
  --mlir ${baseName}.mlir`
    : `# SG2000 (cv181x) TPU-MLIR Conversion Workflow (${quantization}${quantization === 'INT8' ? ' · 0.5 TOPS native' : ''})${
        isPt
          ? `\n# Step 0: Export PyTorch checkpoint to ONNX first\nyolo export model=${baseName}.pt format=onnx imgsz=${inputH} opset=12\n`
          : ''
      }
model_transform.py \\
  --model_name ${baseName} \\
  --model_def ${baseName}.onnx \\
  --input_shapes [[1,3,${inputH},${inputW}]] \\
  --mean 0.0,0.0,0.0 --scale 0.0039216,0.0039216,0.0039216 \\
  --pixel_format rgb \\
  --mlir ${baseName}.mlir

${
  quantization === 'INT8'
    ? `run_calibration.py ${baseName}.mlir \\
  --dataset ./calib_images \\
  --input_num 100 \\
  -o ${baseName}_cali_table

`
    : ''
}model_deploy.py \\
  --mlir ${baseName}.mlir \\
  --quantize ${quantization} \\
${quantization === 'INT8' ? `  --calibration_table ${baseName}_cali_table \\\n` : ''}  --processor cv181x \\
  --model ${baseName}_${quantization.toLowerCase()}.cvimodel`;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setModelName(file.name);
    setUploading(true);
    setStatusMsg(null);
    const res = await uploadModelBinary(file, inputSize, quantization);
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
      quantization,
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
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
          <div>
            <h1
              className="text-lg font-bold text-slate-900 flex items-center gap-2"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <BrainCircuitRegular className="w-5 h-5 text-[#107C41]" />
              <span>TPU Model Upload &amp; Conversion Workflow</span>
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              Upload real <code>.cvimodel</code>, <code>.onnx</code>, or <code>.pt</code> files to{' '}
              <code>./projects/&lt;slug&gt;/models/</code> with SHA-256 verification and generate TPU-MLIR CLI commands for SG2000 (<code>cv181x</code>).
            </p>
          </div>
        </div>

        {statusMsg && (
          <div
            className={`px-3 py-2 text-xs border ${
              statusMsg.type === 'ok'
                ? 'bg-[#F0FDF4] border-emerald-300 text-[#064E3B]'
                : 'bg-red-50 border-red-300 text-red-800'
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">Upload Real Model File</h2>
            <label
              className={`block border border-dashed border-emerald-400 bg-[#F0FDF4] p-5 text-center cursor-pointer hover:bg-[#DCFCE7] transition-colors ${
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

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1 col-span-2">
                <span className="text-[11px] text-slate-600 font-medium">TPU-MLIR Script Model Name</span>
                <input
                  type="text"
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  className="w-full h-8 px-2 font-mono text-[11.5px] border border-slate-300"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600 font-medium">Input Resolution</span>
                <select
                  value={inputSize}
                  onChange={(e) => setInputSize(e.target.value)}
                  className="w-full h-8 px-2 font-mono text-[11.5px] border border-slate-300 bg-white"
                >
                  <option value="320x320">320×320</option>
                  <option value="416x416">416×416</option>
                  <option value="640x640">640×640</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600 font-medium">Quantization</span>
                <select
                  value={quantization}
                  onChange={(e) => setQuantization(e.target.value as 'INT8' | 'BF16')}
                  className="w-full h-8 px-2 font-mono text-[11.5px] border border-slate-300 bg-white"
                >
                  <option value="INT8">INT8 (0.5 TOPS native)</option>
                  <option value="BF16">BF16 (Higher Precision)</option>
                </select>
              </label>
            </div>
          </div>

          <div className="bg-white border border-slate-200 p-4 space-y-2.5 flex flex-col">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">TPU-MLIR Conversion Script</h2>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(tpuScript);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="px-2 py-1 text-[11px] border border-slate-300 bg-slate-50 hover:bg-[#F0FDF4] flex items-center gap-1"
              >
                <CopyRegular className="w-3.5 h-3.5" />
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="flex-1 bg-slate-900 text-emerald-200 p-3 text-[10.5px] font-mono overflow-x-auto leading-relaxed">
              {tpuScript}
            </pre>
          </div>
        </div>

        <div className="bg-white border border-slate-200">
          <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Models on Disk</h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {models.length} file{models.length === 1 ? '' : 's'}
            </span>
          </div>
          {models.length === 0 ? (
            <div className="p-5 text-xs text-slate-500 text-center">
              No model binaries uploaded yet in <code>./projects/&lt;slug&gt;/models/</code>.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {models.map((m) => (
                <div
                  key={m.name}
                  className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-slate-900 truncate">{m.name}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums font-mono">
                      {m.quantization} · {m.inputSize} · {(m.sizeBytes / 1024).toFixed(1)} KB
                      {m.sha256 ? ` · sha256:${m.sha256.slice(0, 12)}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => bindToTpuNode(m.name)}
                      className="px-2.5 py-1 text-[11px] font-medium border border-emerald-300 bg-[#F0FDF4] text-[#0C5E31] hover:bg-[#DCFCE7] whitespace-nowrap"
                    >
                      Bind to TPU Node
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(m.name)}
                      title="Delete model from disk"
                      className="p-1 text-red-600 hover:bg-red-50 border border-transparent hover:border-red-200"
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
    </div>
  );
}
