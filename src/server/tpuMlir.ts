import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import {
  ConsoleEntry,
  MlirAlignmentIssue,
  MlirWorkState,
  OnnxAnalysis,
  TpuMlirEnvStatus,
} from '../shared/types.ts';
import {
  getLabelBaseName,
  parseClassLabelsInput,
  serializeClassLabels,
} from '../shared/classLabels.ts';
import {
  readProjectBundle,
  resolveProjectDir,
  resolveSafeProjectFile,
} from './projectStore.ts';
import {
  probeTcpPort,
  resolveExecContext,
  runSpawned,
  sanitizePosixPath,
  toTargetPath,
  validateBoardTarget,
  wrapLinuxScript,
} from './toolchain.ts';

const execFileAsync = promisify(execFile);

const SAFE_MODEL_FILE_RE = /^[A-Za-z0-9._-]+$/;
const SAFE_BASE_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_SHAPE_RE = /^\[\[\d{1,4},\d{1,3},\d{1,4},\d{1,4}\]\]$/;
const SAFE_FLOATS_RE = /^\d+(?:\.\d+)?(?:\s*,\s*\d+(?:\.\d+)?){0,3}$/;
const SAFE_OUTPUT_NAMES_RE = /^[A-Za-z0-9_./:-]+(?:\s*,\s*[A-Za-z0-9_./:-]+)*$/;

const PIXEL_FORMATS = new Set(['rgb', 'bgr']);
const QUANT_MODES = new Set(['INT8', 'F16', 'BF16']);
const CUSTOM_FORMATS = new Set(['RGB_PLANAR', 'BGR_PLANAR', 'RGB_PACKED', 'BGR_PACKED']);

function makeLog(level: ConsoleEntry['level'], text: string): ConsoleEntry {
  return {
    id: `mlir-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
    channel: 'build',
    level,
    text,
  };
}

// =============================================================================
// Pure-TypeScript ONNX Protobuf Header Parser (no external dependencies)
// =============================================================================

function readVarint(buf: Buffer, pos: number, end: number): { value: number; next: number } | null {
  let result = 0;
  let shift = 0;
  let cur = pos;
  while (cur < end && cur < pos + 10) {
    const byte = buf[cur++];
    if (shift < 53) {
      result += (byte & 0x7f) * Math.pow(2, shift);
    }
    if ((byte & 0x80) === 0) {
      return { value: result, next: cur };
    }
    shift += 7;
  }
  return null;
}

function skipField(buf: Buffer, wireType: number, pos: number, end: number): number | null {
  switch (wireType) {
    case 0: {
      const v = readVarint(buf, pos, end);
      return v ? v.next : null;
    }
    case 1:
      return pos + 8 <= end ? pos + 8 : null;
    case 2: {
      const len = readVarint(buf, pos, end);
      if (!len || len.next + len.value > end) return null;
      return len.next + len.value;
    }
    case 5:
      return pos + 4 <= end ? pos + 4 : null;
    default:
      return null;
  }
}

function parseDimShape(buf: Buffer, start: number, end: number): number[] {
  const dims: number[] = [];
  let pos = start;
  while (pos < end) {
    const tag = readVarint(buf, pos, end);
    if (!tag) break;
    const field = tag.value >>> 3;
    const wire = tag.value & 7;
    pos = tag.next;
    // TensorShapeProto.dim = field 1 (repeated Dimension)
    if (field === 1 && wire === 2) {
      const len = readVarint(buf, pos, end);
      if (!len || len.next + len.value > end) break;
      const dEnd = len.next + len.value;
      let dPos = len.next;
      let dimVal = -1;
      while (dPos < dEnd) {
        const dt = readVarint(buf, dPos, dEnd);
        if (!dt) break;
        const df = dt.value >>> 3;
        const dw = dt.value & 7;
        dPos = dt.next;
        if (df === 1 && dw === 0) {
          const dv = readVarint(buf, dPos, dEnd);
          if (!dv) break;
          dimVal = dv.value;
          dPos = dv.next;
        } else {
          const nx = skipField(buf, dw, dPos, dEnd);
          if (nx === null) break;
          dPos = nx;
        }
      }
      dims.push(dimVal);
      pos = dEnd;
    } else {
      const nx = skipField(buf, wire, pos, end);
      if (nx === null) break;
      pos = nx;
    }
  }
  return dims;
}

function parseValueInfo(buf: Buffer, start: number, end: number): { name?: string; shape?: number[] } {
  let name: string | undefined;
  let shape: number[] | undefined;
  let pos = start;
  while (pos < end) {
    const tag = readVarint(buf, pos, end);
    if (!tag) break;
    const field = tag.value >>> 3;
    const wire = tag.value & 7;
    pos = tag.next;
    if (field === 1 && wire === 2) {
      const len = readVarint(buf, pos, end);
      if (!len || len.next + len.value > end) break;
      name = buf.subarray(len.next, len.next + len.value).toString('utf8');
      pos = len.next + len.value;
    } else if (field === 2 && wire === 2) {
      // TypeProto
      const len = readVarint(buf, pos, end);
      if (!len || len.next + len.value > end) break;
      const tEnd = len.next + len.value;
      let tPos = len.next;
      while (tPos < tEnd) {
        const tt = readVarint(buf, tPos, tEnd);
        if (!tt) break;
        const tf = tt.value >>> 3;
        const tw = tt.value & 7;
        tPos = tt.next;
        if (tf === 1 && tw === 2) {
          // TypeProto.Tensor
          const tl = readVarint(buf, tPos, tEnd);
          if (!tl || tl.next + tl.value > tEnd) break;
          const tsEnd = tl.next + tl.value;
          let tsPos = tl.next;
          while (tsPos < tsEnd) {
            const st = readVarint(buf, tsPos, tsEnd);
            if (!st) break;
            const sf = st.value >>> 3;
            const sw = st.value & 7;
            tsPos = st.next;
            if (sf === 2 && sw === 2) {
              // Tensor.shape
              const sl = readVarint(buf, tsPos, tsEnd);
              if (!sl || sl.next + sl.value > tsEnd) break;
              shape = parseDimShape(buf, sl.next, sl.next + sl.value);
              tsPos = sl.next + sl.value;
            } else {
              const nx = skipField(buf, sw, tsPos, tsEnd);
              if (nx === null) break;
              tsPos = nx;
            }
          }
          tPos = tsEnd;
        } else {
          const nx = skipField(buf, tw, tPos, tEnd);
          if (nx === null) break;
          tPos = nx;
        }
      }
      pos = tEnd;
    } else {
      const nx = skipField(buf, wire, pos, end);
      if (nx === null) break;
      pos = nx;
    }
  }
  return { name, shape };
}

function parseGraphInfo(
  buf: Buffer,
  start: number,
  end: number
): { inputName?: string; inputShape?: number[]; outputNames: string[] } {
  const inputs: Array<{ name?: string; shape?: number[] }> = [];
  const outputNames: string[] = [];
  const initializerNames = new Set<string>();
  let pos = start;
  while (pos < end) {
    const tag = readVarint(buf, pos, end);
    if (!tag) break;
    const field = tag.value >>> 3;
    const wire = tag.value & 7;
    pos = tag.next;
    // Skip node (1) and large tensor payloads quickly!
    if (field === 11 && wire === 2) {
      const len = readVarint(buf, pos, end);
      if (!len || len.next + len.value > end) break;
      if (inputs.length < 16) {
        inputs.push(parseValueInfo(buf, len.next, len.next + len.value));
      }
      pos = len.next + len.value;
    } else if (field === 12 && wire === 2) {
      const len = readVarint(buf, pos, end);
      if (!len || len.next + len.value > end) break;
      const vi = parseValueInfo(buf, len.next, len.next + len.value);
      if (vi.name && outputNames.length < 16) outputNames.push(vi.name);
      pos = len.next + len.value;
    } else if (field === 5 && wire === 2) {
      // Initializer TensorProto: only capture name (field 8) if present near end
      const len = readVarint(buf, pos, end);
      if (!len || len.next + len.value > end) break;
      const iEnd = len.next + len.value;
      // Only inspect small headers; skip raw_data safely
      let iPos = len.next;
      while (iPos < iEnd) {
        const it = readVarint(buf, iPos, iEnd);
        if (!it) break;
        const inf = it.value >>> 3;
        const iw = it.value & 7;
        iPos = it.next;
        if (inf === 8 && iw === 2) {
          const nl = readVarint(buf, iPos, iEnd);
          if (!nl || nl.next + nl.value > iEnd) break;
          initializerNames.add(buf.subarray(nl.next, nl.next + nl.value).toString('utf8'));
          iPos = nl.next + nl.value;
        } else {
          const nx = skipField(buf, iw, iPos, iEnd);
          if (nx === null) break;
          iPos = nx;
        }
      }
      pos = iEnd;
    } else {
      const nx = skipField(buf, wire, pos, end);
      if (nx === null) break;
      pos = nx;
    }
  }
  const realInput = inputs.find((inp) => inp.name && !initializerNames.has(inp.name)) ?? inputs[0];
  return {
    inputName: realInput?.name,
    inputShape: realInput?.shape,
    outputNames,
  };
}

export function parseOnnxBuffer(buf: Buffer): OnnxAnalysis {
  if (!buf || buf.length < 8) {
    return {
      valid: false,
      irVersion: 0,
      opsetVersion: 0,
      needsDowngrade: false,
      downgradeReasons: [],
      error: 'File too small to be a valid ONNX protobuf.',
    };
  }
  try {
    let irVersion = 0;
    let opsetVersion = 0;
    let producerName: string | undefined;
    let producerVersion: string | undefined;
    let inputName: string | undefined;
    let inputShape: number[] | undefined;
    let outputNames: string[] = [];

    let pos = 0;
    const end = buf.length;
    while (pos < end) {
      const tag = readVarint(buf, pos, end);
      if (!tag) break;
      const field = tag.value >>> 3;
      const wire = tag.value & 7;
      pos = tag.next;
      if (field === 1 && wire === 0) {
        const v = readVarint(buf, pos, end);
        if (!v) break;
        irVersion = v.value;
        pos = v.next;
      } else if (field === 2 && wire === 2) {
        const len = readVarint(buf, pos, end);
        if (!len || len.next + len.value > end) break;
        producerName = buf.subarray(len.next, len.next + len.value).toString('utf8');
        pos = len.next + len.value;
      } else if (field === 3 && wire === 2) {
        const len = readVarint(buf, pos, end);
        if (!len || len.next + len.value > end) break;
        producerVersion = buf.subarray(len.next, len.next + len.value).toString('utf8');
        pos = len.next + len.value;
      } else if (field === 7 && wire === 2) {
        const len = readVarint(buf, pos, end);
        if (!len || len.next + len.value > end) break;
        const g = parseGraphInfo(buf, len.next, len.next + len.value);
        inputName = g.inputName;
        inputShape = g.inputShape;
        outputNames = g.outputNames;
        pos = len.next + len.value;
      } else if (field === 8 && wire === 2) {
        const len = readVarint(buf, pos, end);
        if (!len || len.next + len.value > end) break;
        const oEnd = len.next + len.value;
        let oPos = len.next;
        let domain = '';
        let ver = 0;
        while (oPos < oEnd) {
          const ot = readVarint(buf, oPos, oEnd);
          if (!ot) break;
          const of = ot.value >>> 3;
          const ow = ot.value & 7;
          oPos = ot.next;
          if (of === 1 && ow === 2) {
            const dl = readVarint(buf, oPos, oEnd);
            if (!dl || dl.next + dl.value > oEnd) break;
            domain = buf.subarray(dl.next, dl.next + dl.value).toString('utf8');
            oPos = dl.next + dl.value;
          } else if (of === 2 && ow === 0) {
            const vv = readVarint(buf, oPos, oEnd);
            if (!vv) break;
            ver = vv.value;
            oPos = vv.next;
          } else {
            const nx = skipField(buf, ow, oPos, oEnd);
            if (nx === null) break;
            oPos = nx;
          }
        }
        if (domain === '' || domain === 'ai.onnx') {
          opsetVersion = ver;
        }
        pos = oEnd;
      } else {
        const nx = skipField(buf, wire, pos, end);
        if (nx === null) break;
        pos = nx;
      }
    }

    const valid = irVersion > 0 && (opsetVersion > 0 || Boolean(inputName) || outputNames.length > 0);
    const downgradeReasons: string[] = [];
    if (irVersion > 8) downgradeReasons.push(`IR version ${irVersion} > 8 (tpu_mlir==1.7 supports up to IR v8)`);
    if (opsetVersion > 17) downgradeReasons.push(`Opset version ${opsetVersion} > 17 (recommended Opset v17)`);

    let inputSize: string | undefined;
    if (inputShape && inputShape.length === 4 && inputShape[2] > 0 && inputShape[3] > 0) {
      inputSize = `${inputShape[3]}x${inputShape[2]}`;
    }

    return {
      valid,
      irVersion,
      opsetVersion,
      producerName,
      producerVersion,
      inputName,
      inputShape,
      inputSize,
      outputNames,
      needsDowngrade: downgradeReasons.length > 0,
      downgradeReasons,
      error: valid ? undefined : 'Could not detect valid ONNX IR/Opset metadata.',
    };
  } catch (err) {
    return {
      valid: false,
      irVersion: 0,
      opsetVersion: 0,
      needsDowngrade: false,
      downgradeReasons: [],
      error: `ONNX parse failed: ${(err as Error).message}`,
    };
  }
}

export function analyzeOnnxFileOnDisk(filePath: string): OnnxAnalysis {
  if (!fs.existsSync(filePath)) {
    return {
      valid: false,
      irVersion: 0,
      opsetVersion: 0,
      needsDowngrade: false,
      downgradeReasons: [],
      error: 'ONNX file not found on disk.',
    };
  }
  const buf = fs.readFileSync(filePath);
  return parseOnnxBuffer(buf);
}

// =============================================================================
// Workspace State Persistence (projects/<slug>/mlir_work/mlir_state.json)
// =============================================================================

function getMlirStatePath(slug: string): string {
  return resolveSafeProjectFile(slug, 'mlir_work/mlir_state.json');
}

export function readMlirWorkState(slug: string): MlirWorkState {
  const filePath = getMlirStatePath(slug);
  if (!fs.existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as MlirWorkState) : {};
  } catch {
    return {};
  }
}

export function saveMlirWorkState(slug: string, patch: Partial<MlirWorkState>): MlirWorkState {
  const dir = resolveSafeProjectFile(slug, 'mlir_work');
  fs.mkdirSync(dir, { recursive: true });
  const prev = readMlirWorkState(slug);
  const next: MlirWorkState = { ...prev, ...patch };
  fs.writeFileSync(getMlirStatePath(slug), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

// =============================================================================
// Alignment Validation (Model Transform vs Model Deploy)
// =============================================================================

export function checkDeployAlignment(
  transform: MlirWorkState['transform'] | undefined,
  deployOpts: {
    quantize: 'INT8' | 'F16' | 'BF16';
    quantInput: boolean;
    customizationFormat: 'RGB_PLANAR' | 'BGR_PLANAR' | 'RGB_PACKED' | 'BGR_PACKED';
    fusePreprocess: boolean;
    alignedInput: boolean;
  },
  hasCalibTable: boolean
): MlirAlignmentIssue[] {
  const issues: MlirAlignmentIssue[] = [];
  if (!transform?.ok) {
    issues.push({
      level: 'error',
      code: 'NO_MLIR',
      message: 'Step Model Transform belum dijalankan. Buat file .mlir terlebih dahulu.',
    });
    return issues;
  }

  if (deployOpts.quantize === 'INT8' && !hasCalibTable) {
    issues.push({
      level: 'error',
      code: 'MISSING_CALIB_TABLE',
      message: 'Mode INT8 wajib memiliki calibration table. Jalankan Step Calibration dulu (atau ganti ke F16/BF16).',
    });
  }

  const fmtIsRgb = deployOpts.customizationFormat.startsWith('RGB');
  const fmtIsBgr = deployOpts.customizationFormat.startsWith('BGR');
  if (transform.pixelFormat === 'rgb' && fmtIsBgr) {
    issues.push({
      level: 'warning',
      code: 'COLOR_ORDER_MISMATCH',
      message: `pixel_format di Transform adalah "rgb" tetapi customization_format di Deploy adalah "${deployOpts.customizationFormat}". Jika tidak disengaja, warna input saat inferensi bisa tertukar.`,
    });
  } else if (transform.pixelFormat === 'bgr' && fmtIsRgb) {
    issues.push({
      level: 'warning',
      code: 'COLOR_ORDER_MISMATCH',
      message: `pixel_format di Transform adalah "bgr" tetapi customization_format di Deploy adalah "${deployOpts.customizationFormat}".`,
    });
  }

  if (deployOpts.fusePreprocess && !deployOpts.quantInput && deployOpts.quantize === 'INT8') {
    issues.push({
      level: 'warning',
      code: 'FUSE_QUANT_INPUT',
      message: 'INT8 dengan fuse_preprocess di SG2000 (cv181x) umumnya disarankan mengaktifkan quant_input agar input VPSS langsung uint8.',
    });
  }

  if (deployOpts.alignedInput && !deployOpts.fusePreprocess) {
    issues.push({
      level: 'warning',
      code: 'ALIGNED_WITHOUT_FUSE',
      message: 'aligned_input biasanya hanya dipakai bersama fuse_preprocess untuk input stride-aligned dari hardware VPSS.',
    });
  }

  return issues;
}

// =============================================================================
// TPU-MLIR 1.7 Environment Detection & Setup (Native Linux / WSL 2)
// =============================================================================

const PROBE_SCRIPT = `
set -e
ENV_DIR="$1"
if [ -z "$ENV_DIR" ]; then ENV_DIR="$HOME/tpu_env"; fi
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
HAS_UV=0; command -v uv >/dev/null 2>&1 && HAS_UV=1
HAS_VENV=0; [ -x "$ENV_DIR/bin/python" ] && HAS_VENV=1
HAS_TF=0; [ -x "$ENV_DIR/bin/model_transform.py" ] && HAS_TF=1
HAS_CB=0; [ -x "$ENV_DIR/bin/run_calibration.py" ] && HAS_CB=1
HAS_DP=0; [ -x "$ENV_DIR/bin/model_deploy.py" ] && HAS_DP=1
TPU_VER=""; ONNX_VER=""; HAS_TORCH=0; TORCH_VER=""
if [ "$HAS_VENV" -eq 1 ]; then
  TPU_VER=$("$ENV_DIR/bin/python" -c "import importlib.metadata as m; print(m.version('tpu_mlir'))" 2>/dev/null || true)
  ONNX_VER=$("$ENV_DIR/bin/python" -c "import onnx; print(onnx.__version__)" 2>/dev/null || true)
  TORCH_VER=$("$ENV_DIR/bin/python" -c "import torch; print(torch.__version__)" 2>/dev/null || true)
  if [ -n "$TORCH_VER" ]; then HAS_TORCH=1; fi
fi
printf 'DUOS_TPU_ENV dir=%s uv=%s venv=%s tf=%s cb=%s dp=%s tpu_ver=%s onnx_ver=%s torch=%s torch_ver=%s\\n' \
  "$ENV_DIR" "$HAS_UV" "$HAS_VENV" "$HAS_TF" "$HAS_CB" "$HAS_DP" "$TPU_VER" "$ONNX_VER" "$HAS_TORCH" "$TORCH_VER"
`;

export async function detectTpuMlirEnv(): Promise<TpuMlirEnvStatus> {
  const ctx = resolveExecContext();
  const checkedAt = new Date().toISOString();
  if (ctx.backend === 'native-win32') {
    return {
      ready: false,
      execBackend: ctx.backend,
      wslDistro: '',
      tpuEnvDir: ctx.tpuEnvDir || '~/tpu_env',
      hasUv: false,
      hasVenv: false,
      hasTransform: false,
      hasCalib: false,
      hasDeploy: false,
      hasTorch: false,
      error: 'Windows tanpa WSL 2 tidak mendukung TPU-MLIR. Jalankan scripts/install-windows.ps1.',
      checkedAt,
    };
  }

  const configuredDir = ctx.tpuEnvDir ? sanitizePosixPath(ctx.tpuEnvDir) : '';
  const wrapped = wrapLinuxScript(ctx, PROBE_SCRIPT, [configuredDir]);
  try {
    const { stdout } = await execFileAsync(wrapped.bin, wrapped.args, { timeout: 12_000 });
    const line = stdout.split(/\r?\n/).find((l) => l.startsWith('DUOS_TPU_ENV '));
    if (!line) {
      return {
        ready: false,
        execBackend: ctx.backend,
        wslDistro: ctx.wslDistro,
        tpuEnvDir: configuredDir || '~/tpu_env',
      hasUv: false,
      hasVenv: false,
      hasTransform: false,
      hasCalib: false,
      hasDeploy: false,
      hasTorch: false,
      error: 'Probe output unexpected.',
        checkedAt,
      };
    }
    const kv: Record<string, string> = {};
    for (const part of line.slice('DUOS_TPU_ENV '.length).trim().split(/\s+/)) {
      const idx = part.indexOf('=');
      if (idx > 0) kv[part.slice(0, idx)] = part.slice(idx + 1);
    }
    const hasVenv = kv.venv === '1';
    const hasTransform = kv.tf === '1';
    const hasCalib = kv.cb === '1';
    const hasDeploy = kv.dp === '1';
    const ready = hasVenv && hasTransform && hasCalib && hasDeploy && Boolean(kv.tpu_ver);
    return {
      ready,
      execBackend: ctx.backend,
      wslDistro: ctx.wslDistro,
      tpuEnvDir: kv.dir || configuredDir || '~/tpu_env',
      hasUv: kv.uv === '1',
      hasVenv,
      hasTransform,
      hasCalib,
      hasDeploy,
      hasTorch: kv.torch === '1',
      torchVersion: kv.torch_ver || undefined,
      tpuMlirVersion: kv.tpu_ver || undefined,
      onnxVersion: kv.onnx_ver || undefined,
      checkedAt,
    };
  } catch (err) {
    return {
      ready: false,
      execBackend: ctx.backend,
      wslDistro: ctx.wslDistro,
      tpuEnvDir: configuredDir || '~/tpu_env',
      hasUv: false,
      hasVenv: false,
      hasTransform: false,
      hasCalib: false,
      hasDeploy: false,
      hasTorch: false,
      error: (err as Error).message,
      checkedAt,
    };
  }
}

const SETUP_SCRIPT = `
set -euo pipefail
ENV_DIR="$1"
if [ -z "$ENV_DIR" ]; then ENV_DIR="$HOME/tpu_env"; fi
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
if ! command -v uv >/dev/null 2>&1; then
  echo "[INFO] Installing uv..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
fi
if [ ! -x "$ENV_DIR/bin/python" ]; then
  echo "[INFO] Installing Python 3.10 & creating venv at $ENV_DIR..."
  uv python install 3.10
  uv venv "$ENV_DIR" --python 3.10
fi
echo "[INFO] Installing tpu_mlir==1.7, tpu_mlir[onnx]==1.7, onnx, setuptools<70..."
# opencv-python-headless==4.8.0.74 is a hard pin of tpu-mlir 1.7 that PyPI
# has marked "yanked". uv refuses transitive yanked deps but allows an
# explicit request, so pin it up-front (warning is expected, harmless).
uv pip install --python "$ENV_DIR/bin/python" "opencv-python-headless==4.8.0.74" 2>/dev/null || true
echo "[INFO] Installing torch (CPU) + ultralytics for .pt -> .onnx conversion..."
# torch/ultralytics pull setuptools>=78; the final "setuptools<70" pin below
# restores the tpu-mlir 1.7 requirement afterwards.
uv pip install --python "$ENV_DIR/bin/python" torch --index-url https://download.pytorch.org/whl/cpu
uv pip install --python "$ENV_DIR/bin/python" ultralytics
uv pip install --python "$ENV_DIR/bin/python" "tpu_mlir==1.7" "tpu_mlir[onnx]==1.7" "onnx" "setuptools<70"
if command -v patchelf >/dev/null 2>&1; then
  echo "[INFO] Clearing execstack flags on bundled .so libraries..."
  find "$ENV_DIR" -type f -name "*.so*" -exec patchelf --clear-execstack {} \\; 2>/dev/null || true
fi
"$ENV_DIR/bin/python" -c "import tpu_mlir, onnx; print('[OK] Verified onnx=' + onnx.__version__)"
`;

export async function setupTpuMlirEnv(
  emitLog: (entry: ConsoleEntry) => void
): Promise<{ ok: boolean; status: TpuMlirEnvStatus; logs: ConsoleEntry[]; error?: string }> {
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog(level, text);
    logs.push(entry);
    emitLog(entry);
  };
  const ctx = resolveExecContext();
  if (ctx.backend === 'native-win32') {
    const status = await detectTpuMlirEnv();
    const error = 'WSL 2 tidak tersedia. Jalankan scripts/install-windows.ps1 di PowerShell.';
    push('ERROR', error);
    return { ok: false, status, logs, error };
  }
  const configuredDir = ctx.tpuEnvDir ? sanitizePosixPath(ctx.tpuEnvDir) : '';
  const wrapped = wrapLinuxScript(ctx, SETUP_SCRIPT, [configuredDir]);
  push('INFO', `Menyiapkan environment TPU-MLIR 1.7 (${ctx.backend}${ctx.wslDistro ? `:${ctx.wslDistro}` : ''})...`);
  try {
    const code = await runSpawned(wrapped.bin, wrapped.args, process.cwd(), push, 300_000);
    const status = await detectTpuMlirEnv();
    if (code !== 0 || !status.ready) {
      const error = status.error || `Setup TPU-MLIR exited with code ${code}`;
      push('ERROR', error);
      return { ok: false, status, logs, error };
    }
    push('OK', `TPU-MLIR ${status.tpuMlirVersion} siap di ${status.tpuEnvDir}`);
    return { ok: true, status, logs };
  } catch (err) {
    const error = (err as Error).message;
    push('ERROR', error);
    const status = await detectTpuMlirEnv();
    return { ok: false, status, logs, error };
  }
}

// =============================================================================
// Execution Helpers for Downgrade / Transform / Calibrate / Deploy
// =============================================================================

function parseMlirErrors(logs: ConsoleEntry[]): string | undefined {
  const errLine = logs
    .map((l) => l.text)
    .reverse()
    .find((t) => /error|exception|traceback|assertionerror|runtimeerror|valueerror|not found|failed/i.test(t));
  return errLine;
}

const DOWNGRADE_PY_WRAPPER = `
set -euo pipefail
ENV_DIR="$1"; IN_FILE="$2"; OUT_FILE="$3"
if [ -z "$ENV_DIR" ]; then ENV_DIR="$HOME/tpu_env"; fi
"$ENV_DIR/bin/python" - "$IN_FILE" "$OUT_FILE" <<'PY'
import sys, onnx
from onnx import version_converter, checker
src, dst = sys.argv[1], sys.argv[2]
print(f"[INFO] Loading {src}...")
m = onnx.load(src)
old_ir = m.ir_version
old_op = max((op.version for op in m.opset_import if op.domain in ("", "ai.onnx")), default=0)
print(f"[INFO] Detected IR={old_ir}, Opset={old_op}")
if old_op > 17:
    print("[INFO] Converting Opset -> 17...")
    try:
        m = version_converter.convert_version(m, 17)
        print("[INFO] version_converter succeeded")
    except Exception as e:
        # onnx 1.14.0's version_converter lacks the opset-18 -> 17 "Split" adapter
        # ("No Adapter From Version $18 for Split"). Fallback: manual opset_import
        # downgrade. Valid only when no op in the graph uses an opset-18-only
        # attribute/semantics; the checker validates that.
        print(f"[WARN] version_converter failed ({e}); using manual opset downgrade")
        for o in m.opset_import:
            if o.domain in ("", "ai.onnx") and o.version > 17:
                o.version = 17
        checker.check_model(m)
        print("[OK] Manual opset downgrade verified by onnx.checker")
if m.ir_version > 8:
    print("[INFO] Downgrading IR version -> 8...")
    m.ir_version = 8
onnx.save(m, dst)
print(f"[OK] Saved {dst} (ir_version={m.ir_version}, opset={max((op.version for op in m.opset_import if op.domain in ('', 'ai.onnx')), default=0)})")
PY
`;

export async function runOnnxDowngrade(
  slug: string,
  rawFileName: string,
  emitLog: (entry: ConsoleEntry) => void
): Promise<{
  ok: boolean;
  outputFile?: string;
  analysis?: OnnxAnalysis;
  logs: ConsoleEntry[];
  error?: string;
}> {
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog(level, text);
    logs.push(entry);
    emitLog(entry);
  };

  const safeName = path.basename(String(rawFileName || '')).trim();
  if (!safeName || !SAFE_MODEL_FILE_RE.test(safeName) || !safeName.toLowerCase().endsWith('.onnx')) {
    const error = `Invalid ONNX filename: "${rawFileName}"`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const inPath = resolveSafeProjectFile(slug, `models/${safeName}`);
  if (!fs.existsSync(inPath)) {
    const error = `ONNX file not found: models/${safeName}`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const base = safeName.replace(/\.onnx$/i, '').replace(/_ir8_op17$/i, '');
  const outName = `${base}_ir8_op17.onnx`;
  const outPath = resolveSafeProjectFile(slug, `models/${outName}`);

  const ctx = resolveExecContext();
  if (ctx.backend === 'native-win32') {
    const error = 'WSL 2 tidak tersedia. Jalankan scripts/install-windows.ps1.';
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const configuredDir = ctx.tpuEnvDir ? sanitizePosixPath(ctx.tpuEnvDir) : '';
  const wrapped = wrapLinuxScript(ctx, DOWNGRADE_PY_WRAPPER, [
    configuredDir,
    toTargetPath(ctx, inPath),
    toTargetPath(ctx, outPath),
  ]);

  push('INFO', `Menjalankan ONNX Downgrade: ${safeName} → ${outName}`);
  try {
    const code = await runSpawned(wrapped.bin, wrapped.args, resolveProjectDir(slug), push, 120_000);
    if (code !== 0 || !fs.existsSync(outPath)) {
      const error = parseMlirErrors(logs) || `ONNX downgrade failed (exit ${code})`;
      push('ERROR', error);
      return { ok: false, logs, error };
    }
    const analysis = analyzeOnnxFileOnDisk(outPath);
    const stat = fs.statSync(outPath);
    // Register downgraded model in models.json
    const modelsDir = resolveSafeProjectFile(slug, 'models');
    const metaPath = path.join(modelsDir, 'models.json');
    const list: Array<Record<string, unknown>> = fs.existsSync(metaPath)
      ? (() => {
          try {
            const p = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
            return Array.isArray(p) ? p : [];
          } catch {
            return [];
          }
        })()
      : [];
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
    const nextItem = {
      name: outName,
      inputSize: analysis.inputSize || '640x640',
      quantization: 'INT8',
      uploadedAt: new Date().toISOString(),
      sha256,
      onnxInfo: analysis,
    };
    const idx = list.findIndex((m) => m.name === outName);
    if (idx >= 0) list[idx] = nextItem;
    else list.unshift(nextItem);
    fs.writeFileSync(metaPath, JSON.stringify(list, null, 2), 'utf8');

    saveMlirWorkState(slug, { downgradedModel: outName, activeModel: outName });
    push('OK', `Downgrade selesai: ${outName} (${(stat.size / 1024).toFixed(1)} KB · IR v${analysis.irVersion}, Opset v${analysis.opsetVersion}).`);
    return { ok: true, outputFile: outName, analysis, logs };
  } catch (err) {
    const error = (err as Error).message;
    push('ERROR', error);
    return { ok: false, logs, error };
  }
}

// =============================================================================
// PT -> ONNX Conversion (auto on upload .pt, via ultralytics / torch.jit)
// =============================================================================

const PT2ONNX_WRAPPER = `
set -euo pipefail
ENV_DIR="$1"; SRC_PT="$2"; OUT_ONNX="$3"; IMGSZ="$4"
if [ -z "$ENV_DIR" ]; then ENV_DIR="$HOME/tpu_env"; fi
"$ENV_DIR/bin/python" - "$SRC_PT" "$OUT_ONNX" "$IMGSZ" <<'PY'
import os, sys
src, dst, imgsz = sys.argv[1], sys.argv[2], int(sys.argv[3])
if not os.path.exists(src):
    print(f"[ERROR] File .pt tidak ditemukan: {src}")
    sys.exit(2)
print(f"[INFO] Loading {src} (imgsz={imgsz})...")
try:
    import torch
except Exception:
    print("[ERROR] torch tidak terpasang di venv TPU. Jalankan 'Setup Environment' dulu (versi terbaru menginstall torch CPU + ultralytics).")
    sys.exit(3)
print(f"[INFO] torch {torch.__version__} terdeteksi")
# TDL post-process (YoloV8/V10/V11 parser) REQUIRES the raw spatial per-stride
# head outputs (6 tensors: box DFL [1,64,h,w] x3 + cls [1,C,h,w] x3), NOT the
# single decoded [1,4+N,anchors] end2end output — onModelOpened computes
# stride=input/feat per output and a single [1,C,8400] tensor fails with
# "stride not equal" (0xc0010102). Patch Detect.forward to return the 6 raw
# branches, exactly as the SDK TDL YOLOv8 deploy helper prescribes.
import types
mode = None
try:
    from ultralytics import YOLO
    y = YOLO(src)
    det = y.model.model[-1]
    def forward6(self, x):
        x_reg = [self.cv2[i](x[i]) for i in range(self.nl)]
        x_cls = [self.cv3[i](x[i]) for i in range(self.nl)]
        return x_reg + x_cls
    det.forward = types.MethodType(forward6, det)
    produced = os.path.splitext(src)[0] + ".onnx"
    y.export(format="onnx", imgsz=imgsz)
    if os.path.exists(produced):
        os.replace(produced, dst)
        mode = "ultralytics-6branch"
        print(f"[INFO] ultralytics YOLO.export 6-branch head sukses (task={y.task}, nc={getattr(det, 'nc', '?')})")
    else:
        print(f"[WARN] ultralytics 6-branch export tak menghasilkan file - coba export default...")
except Exception as e:
    print(f"[WARN] ultralytics 6-branch export gagal ({type(e).__name__}: {str(e)[:160]}) - mencoba ultralytics default...")
if mode is None:
    try:
        from ultralytics import YOLO
        y2 = YOLO(src)
        produced = os.path.splitext(src)[0] + ".onnx"
        y2.export(format="onnx", imgsz=imgsz)
        if os.path.exists(produced):
            os.replace(produced, dst)
            mode = "ultralytics-default"
            print(f"[WARN] ultralytics export default (decoded head) — TDL mungkin gagal parse output")
    except Exception as e:
        print(f"[WARN] ultralytics export gagal ({type(e).__name__}: {str(e)[:160]}) - mencoba torch.jit scripted fallback...")
if mode is None:
    try:
        jm = torch.jit.load(src, map_location="cpu")
        jm.eval()
        probe = torch.randn(1, 3, imgsz, imgsz)
        with torch.no_grad():
            sample_out = jm(probe)
        outs = sample_out if isinstance(sample_out, (list, tuple)) else [sample_out]
        torch.onnx.export(
            jm, probe, dst,
            input_names=["images"],
            output_names=[f"out{i}" for i in range(len(outs))],
            opset_version=17,
        )
        mode = "torch.jit"
        print(f"[INFO] torch.jit scripted export sukses ({len(outs)} output tensor)")
    except Exception as e:
        print(f"[ERROR] torch.jit export gagal: {type(e).__name__}: {str(e)[:200]}")
        sys.exit(4)
# Normalize to TPU-MLIR 1.7 constraints: IR <= 8, opset <= 17
import onnx
m = onnx.load(dst)
old_ir = m.ir_version
old_op = max((o.version for o in m.opset_import if o.domain in ("", "ai.onnx")), default=0)
if old_op > 17:
    from onnx import checker
    for o in m.opset_import:
        if o.domain in ("", "ai.onnx") and o.version > 17:
            o.version = 17
    checker.check_model(m)
    print(f"[INFO] Opset {old_op} -> 17 (manual downgrade, divalidasi onnx.checker)")
if m.ir_version > 8:
    m.ir_version = 8
    print(f"[INFO] IR {old_ir} -> 8")
onnx.save(m, dst)
new_op = max((o.version for o in m.opset_import if o.domain in ("", "ai.onnx")), default=0)
print(f"[OK] PT -> ONNX selesai: {dst} ({os.path.getsize(dst)} bytes) via {mode} (IR={m.ir_version}, Opset={new_op})")
PY
`;

export async function runPtToOnnx(
  slug: string,
  ptFile: string,
  emitLog: (entry: ConsoleEntry) => void,
  imgsz = 640
): Promise<{
  ok: boolean;
  outputFile?: string;
  analysis?: OnnxAnalysis;
  logs: ConsoleEntry[];
  error?: string;
}> {
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog(level, text);
    logs.push(entry);
    emitLog(entry);
  };

  const safeName = path.basename(String(ptFile || '').trim());
  if (!safeName || !SAFE_MODEL_FILE_RE.test(safeName) || !safeName.toLowerCase().endsWith('.pt')) {
    const error = `File .pt tidak valid: "${ptFile}"`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }
  const safeImgsz = Number.isFinite(imgsz) ? Math.max(320, Math.min(1280, Math.round(imgsz))) : 640;
  const ptPath = resolveSafeProjectFile(slug, `models/${safeName}`);
  if (!fs.existsSync(ptPath)) {
    const error = `File .pt tidak ditemukan: models/${safeName}`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const ctx = resolveExecContext();
  if (ctx.backend === 'native-win32') {
    const error = 'WSL 2 tidak tersedia. Jalankan scripts/install-windows.ps1.';
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const status = await detectTpuMlirEnv();
  if (!status.hasVenv) {
    const error = 'Environment TPU belum disetup (venv tidak ada). Jalankan "Setup Environment" dulu.';
    push('ERROR', error);
    return { ok: false, logs, error };
  }
  if (!status.hasTorch) {
    const error = 'torch belum terpasang di venv TPU. Jalankan ulang "Setup Environment" (versi terbaru menginstall torch CPU + ultralytics).';
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const outName = `${safeName.replace(/\.pt$/i, '')}.onnx`;
  const outPath = resolveSafeProjectFile(slug, `models/${outName}`);
  const configuredDir = ctx.tpuEnvDir ? sanitizePosixPath(ctx.tpuEnvDir) : '';
  const wrapped = wrapLinuxScript(ctx, PT2ONNX_WRAPPER, [
    configuredDir,
    toTargetPath(ctx, ptPath),
    toTargetPath(ctx, outPath),
    String(safeImgsz),
  ]);

  push('INFO', `Mengonversi ${safeName} -> ${outName} (imgsz ${safeImgsz}) via torch...`);
  try {
    const code = await runSpawned(wrapped.bin, wrapped.args, resolveProjectDir(slug), push, 300_000);
    if (code !== 0 || !fs.existsSync(outPath)) {
      const error = parseMlirErrors(logs) || `Konversi PT -> ONNX gagal (exit ${code})`;
      push('ERROR', error);
      return { ok: false, logs, error };
    }
    const analysis = analyzeOnnxFileOnDisk(outPath);
    const stat = fs.statSync(outPath);
    // Register converted ONNX in models.json
    const modelsDir = resolveSafeProjectFile(slug, 'models');
    const metaPath = path.join(modelsDir, 'models.json');
    const list: Array<Record<string, unknown>> = fs.existsSync(metaPath)
      ? (() => {
          try {
            const p = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
            return Array.isArray(p) ? p : [];
          } catch {
            return [];
          }
        })()
      : [];
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
    const nextItem = {
      name: outName,
      inputSize: analysis.inputSize || '640x640',
      quantization: 'INT8',
      uploadedAt: new Date().toISOString(),
      sha256,
      onnxInfo: analysis,
    };
    const idx = list.findIndex((m) => m.name === outName);
    if (idx >= 0) list[idx] = nextItem;
    else list.unshift(nextItem);
    fs.writeFileSync(metaPath, JSON.stringify(list, null, 2), 'utf8');

    saveMlirWorkState(slug, {
      activeModel: outName,
      ptConvert: {
        ok: true,
        sourcePt: safeName,
        outputOnnx: outName,
        opsetDowngraded: true,
        completedAt: new Date().toISOString(),
      },
    });
    push('OK', `Konversi selesai: ${outName} (${(stat.size / 1024 / 1024).toFixed(1)} MB · IR v${analysis.irVersion}, Opset v${analysis.opsetVersion}).`);
    // Best-effort auto-extract class labels from converted ONNX or source PT
    try {
      const lblRes = await extractModelLabels(slug, outName, emitLog);
      logs.push(...lblRes.logs);
      if (!lblRes.ok) {
        const ptLblRes = await extractModelLabels(slug, safeName, emitLog);
        logs.push(...ptLblRes.logs);
      }
    } catch {
      // non-fatal
    }
    return { ok: true, outputFile: outName, analysis, logs };
  } catch (err) {
    const error = (err as Error).message;
    push('ERROR', error);
    return { ok: false, logs, error };
  }
}

const TRANSFORM_SCRIPT = `
set -euo pipefail
ENV_DIR="$1"; WORK_DIR="$2"; MODEL_NAME="$3"; MODEL_DEF="$4"; INPUT_SHAPES="$5"; MEAN="$6"; SCALE="$7"; PIX_FMT="$8"; KEEP_AR="$9"; OUT_NAMES="\${10}"
if [ -z "$ENV_DIR" ]; then ENV_DIR="$HOME/tpu_env"; fi
export PATH="$ENV_DIR/bin:$PATH"
cd "$WORK_DIR"
ARGS=(--model_name "$MODEL_NAME" --model_def "$MODEL_DEF" --input_shapes "$INPUT_SHAPES" --mean "$MEAN" --scale "$SCALE" --pixel_format "$PIX_FMT" --mlir "\${MODEL_NAME}.mlir")
if [ "$KEEP_AR" = "1" ]; then ARGS+=(--keep_aspect_ratio); fi
if [ -n "$OUT_NAMES" ]; then ARGS+=(--output_names "$OUT_NAMES"); fi
"$ENV_DIR/bin/model_transform.py" "\${ARGS[@]}"
`;

export async function runModelTransform(
  slug: string,
  opts: {
    modelName: string;
    sourceOnnx: string;
    inputShapes: string;
    mean: string;
    scale: string;
    pixelFormat: 'rgb' | 'bgr';
    keepAspectRatio: boolean;
    outputNames?: string;
  },
  emitLog: (entry: ConsoleEntry) => void
): Promise<{
  ok: boolean;
  mlirFile?: string;
  mlirSizeBytes?: number;
  state?: MlirWorkState;
  logs: ConsoleEntry[];
  error?: string;
}> {
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog(level, text);
    logs.push(entry);
    emitLog(entry);
  };

  const modelName = String(opts.modelName || '').trim();
  const sourceOnnx = path.basename(String(opts.sourceOnnx || '').trim());
  const inputShapes = String(opts.inputShapes || '').trim().replace(/\s+/g, '');
  const mean = String(opts.mean || '').trim().replace(/\s+/g, '');
  const scale = String(opts.scale || '').trim().replace(/\s+/g, '');
  const pixelFormat = PIXEL_FORMATS.has(opts.pixelFormat) ? opts.pixelFormat : 'rgb';
  const outputNames = String(opts.outputNames || '').trim();

  if (!SAFE_BASE_NAME_RE.test(modelName)) {
    const error = 'model_name hanya boleh huruf, angka, underscore (_), atau strip (-).';
    push('ERROR', error);
    return { ok: false, logs, error };
  }
  if (!sourceOnnx || !SAFE_MODEL_FILE_RE.test(sourceOnnx) || !sourceOnnx.toLowerCase().endsWith('.onnx')) {
    const error = `Source ONNX tidak valid: "${opts.sourceOnnx}"`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }
  if (!SAFE_SHAPE_RE.test(inputShapes)) {
    const error = `Format input_shapes tidak valid (contoh: [[1,3,640,640]]).`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }
  if (!SAFE_FLOATS_RE.test(mean) || !SAFE_FLOATS_RE.test(scale)) {
    const error = 'Format mean/scale harus angka dipisah koma (contoh: 0.0,0.0,0.0).';
    push('ERROR', error);
    return { ok: false, logs, error };
  }
  if (outputNames && !SAFE_OUTPUT_NAMES_RE.test(outputNames)) {
    const error = 'Format output_names mengandung karakter tidak valid.';
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const onnxPath = resolveSafeProjectFile(slug, `models/${sourceOnnx}`);
  if (!fs.existsSync(onnxPath)) {
    const error = `File ONNX tidak ditemukan: models/${sourceOnnx}`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const workDir = resolveSafeProjectFile(slug, 'mlir_work');
  fs.mkdirSync(workDir, { recursive: true });
  const mlirFile = `${modelName}.mlir`;
  const mlirPath = resolveSafeProjectFile(slug, `mlir_work/${mlirFile}`);

  const ctx = resolveExecContext();
  if (ctx.backend === 'native-win32') {
    const error = 'WSL 2 tidak tersedia. Jalankan scripts/install-windows.ps1.';
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const configuredDir = ctx.tpuEnvDir ? sanitizePosixPath(ctx.tpuEnvDir) : '';
  const wrapped = wrapLinuxScript(ctx, TRANSFORM_SCRIPT, [
    configuredDir,
    toTargetPath(ctx, workDir),
    modelName,
    toTargetPath(ctx, onnxPath),
    inputShapes,
    mean,
    scale,
    pixelFormat,
    opts.keepAspectRatio ? '1' : '0',
    outputNames,
  ]);

  push('INFO', `Menjalankan transformasi ${sourceOnnx} → ${mlirFile} (${inputShapes}, ${pixelFormat})...`);
  try {
    const code = await runSpawned(wrapped.bin, wrapped.args, workDir, push, 240_000);
    if (code !== 0 || !fs.existsSync(mlirPath)) {
      const error = parseMlirErrors(logs) || `model_transform gagal (exit ${code})`;
      push('ERROR', error);
      return { ok: false, logs, error };
    }
    const stat = fs.statSync(mlirPath);
    const state = saveMlirWorkState(slug, {
      activeModel: sourceOnnx,
      transform: {
        ok: true,
        modelName,
        sourceOnnx,
        mlirFile,
        mlirSizeBytes: stat.size,
        inputShapes,
        mean,
        scale,
        pixelFormat,
        keepAspectRatio: Boolean(opts.keepAspectRatio),
        outputNames,
        completedAt: new Date().toISOString(),
      },
      // Invalidate downstream calibration/deploy if transform changed
      calibration: undefined,
      deploy: undefined,
    });
    push('OK', `Transform berhasil: ${mlirFile} (${(stat.size / 1024).toFixed(1)} KB).`);
    return { ok: true, mlirFile, mlirSizeBytes: stat.size, state, logs };
  } catch (err) {
    const error = (err as Error).message;
    push('ERROR', error);
    return { ok: false, logs, error };
  }
}

const CALIB_SCRIPT = `
set -euo pipefail
ENV_DIR="$1"; WORK_DIR="$2"; MLIR_FILE="$3"; DATASET_DIR="$4"; INPUT_NUM="$5"; TABLE_FILE="$6"
if [ -z "$ENV_DIR" ]; then ENV_DIR="$HOME/tpu_env"; fi
export PATH="$ENV_DIR/bin:$PATH"
cd "$WORK_DIR"
# run_calibration.py suffixes the -o target (.1, .2, ...) when the file
# already exists, which makes the output name non-deterministic and breaks
# the later deploy step that looks for the canonical table name. Remove
# stale outputs of THIS table first so -o always lands on TABLE_FILE.
rm -f "$TABLE_FILE" "$TABLE_FILE".[0-9]
"$ENV_DIR/bin/run_calibration.py" "$MLIR_FILE" --dataset "$DATASET_DIR" --input_num "$INPUT_NUM" -o "$TABLE_FILE"
`;

export async function runModelCalibration(
  slug: string,
  opts: {
    modelName?: string;
    inputNum: number;
    tableFile?: string;
  },
  emitLog: (entry: ConsoleEntry) => void
): Promise<{
  ok: boolean;
  tableFile?: string;
  tableLines?: number;
  state?: MlirWorkState;
  logs: ConsoleEntry[];
  error?: string;
}> {
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog(level, text);
    logs.push(entry);
    emitLog(entry);
  };

  const prevState = readMlirWorkState(slug);
  const modelName = String(opts.modelName || prevState.transform?.modelName || '').trim();
  if (!prevState.transform?.ok || !prevState.transform.mlirFile) {
    const error = 'Jalankan Step Model Transform terlebih dahulu sebelum kalibrasi INT8.';
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const calibDir = resolveSafeProjectFile(slug, 'calib_images');
  const allowedImgExt = new Set(['.jpg', '.jpeg', '.png', '.bmp', '.webp']);
  const images = fs.existsSync(calibDir)
    ? fs.readdirSync(calibDir).filter((f) => allowedImgExt.has(path.extname(f).toLowerCase()))
    : [];
  if (images.length < 10) {
    const error = `Dataset kalibrasi minimal 10 gambar (saat ini: ${images.length}). Upload gambar kalibrasi terlebih dahulu.`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const safeTable = path.basename(
    String(opts.tableFile || `${modelName}_cali_table`).replace(/[^A-Za-z0-9._-]/g, '_')
  );
  const inputNum = Math.max(10, Math.min(images.length, Number(opts.inputNum) || images.length));
  const workDir = resolveSafeProjectFile(slug, 'mlir_work');
  const tablePath = resolveSafeProjectFile(slug, `mlir_work/${safeTable}`);

  const ctx = resolveExecContext();
  if (ctx.backend === 'native-win32') {
    const error = 'WSL 2 tidak tersedia. Jalankan scripts/install-windows.ps1.';
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const configuredDir = ctx.tpuEnvDir ? sanitizePosixPath(ctx.tpuEnvDir) : '';
  const wrapped = wrapLinuxScript(ctx, CALIB_SCRIPT, [
    configuredDir,
    toTargetPath(ctx, workDir),
    prevState.transform.mlirFile,
    toTargetPath(ctx, calibDir),
    String(inputNum),
    safeTable,
  ]);

  push('INFO', `Menjalankan kalibrasi INT8 dengan ${inputNum} gambar (tersedia ${images.length})...`);
  try {
    // INT8 calibration runs a real inference pass per sample image on the
    // CPU. A full model can easily exceed 8 minutes; 480s used to SIGKILL
    // the WSL child mid-run (or right after the table finished), which
    // also killed a completed calibration. 15 minutes is the safe ceiling.
    const code = await runSpawned(wrapped.bin, wrapped.args, workDir, push, 900_000);
    if (code !== 0 || !fs.existsSync(tablePath)) {
      const error = parseMlirErrors(logs) || `run_calibration gagal (exit ${code})`;
      push('ERROR', error);
      return { ok: false, logs, error };
    }
    const content = fs.readFileSync(tablePath, 'utf8');
    const lines = content.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).length;
    const state = saveMlirWorkState(slug, {
      calibration: {
        ok: true,
        skipped: false,
        tableFile: safeTable,
        tableLines: lines,
        inputNum,
        completedAt: new Date().toISOString(),
      },
      deploy: undefined,
    });
    push('OK', `Kalibrasi INT8 selesai: ${safeTable} (${lines} tensor entries).`);
    return { ok: true, tableFile: safeTable, tableLines: lines, state, logs };
  } catch (err) {
    const error = (err as Error).message;
    push('ERROR', error);
    return { ok: false, logs, error };
  }
}

const DEPLOY_SCRIPT = `
set -euo pipefail
ENV_DIR="$1"; WORK_DIR="$2"; MLIR_FILE="$3"; QUANT="$4"; CALIB_TABLE="$5"; QUANT_INPUT="$6"; CUST_FMT="$7"; FUSE_PP="$8"; ALIGN_IN="$9"; OUT_MODEL="\${10}"
if [ -z "$ENV_DIR" ]; then ENV_DIR="$HOME/tpu_env"; fi
export PATH="$ENV_DIR/bin:$PATH"
cd "$WORK_DIR"
ARGS=(--mlir "$MLIR_FILE" --quantize "$QUANT" --processor cv181x --customization_format "$CUST_FMT" --model "$OUT_MODEL")
if [ "$QUANT" = "INT8" ] && [ -n "$CALIB_TABLE" ]; then ARGS+=(--calibration_table "$CALIB_TABLE"); fi
if [ "$QUANT_INPUT" = "1" ]; then ARGS+=(--quant_input); fi
if [ "$FUSE_PP" = "1" ]; then ARGS+=(--fuse_preprocess); fi
if [ "$ALIGN_IN" = "1" ]; then ARGS+=(--aligned_input); fi
"$ENV_DIR/bin/model_deploy.py" "\${ARGS[@]}"
`;

export async function runModelDeploy(
  slug: string,
  opts: {
    quantize: 'INT8' | 'F16' | 'BF16';
    quantInput: boolean;
    customizationFormat: 'RGB_PLANAR' | 'BGR_PLANAR' | 'RGB_PACKED' | 'BGR_PACKED';
    fusePreprocess: boolean;
    alignedInput: boolean;
    outputModel?: string;
  },
  emitLog: (entry: ConsoleEntry) => void
): Promise<{
  ok: boolean;
  outputModel?: string;
  sizeBytes?: number;
  alignmentIssues: MlirAlignmentIssue[];
  state?: MlirWorkState;
  logs: ConsoleEntry[];
  error?: string;
}> {
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog(level, text);
    logs.push(entry);
    emitLog(entry);
  };

  const prevState = readMlirWorkState(slug);
  const quantize = QUANT_MODES.has(opts.quantize) ? opts.quantize : 'INT8';
  const customizationFormat = CUSTOM_FORMATS.has(opts.customizationFormat)
    ? opts.customizationFormat
    : 'RGB_PLANAR';

  const hasCalibTable = Boolean(
    prevState.calibration?.ok &&
      !prevState.calibration.skipped &&
      prevState.calibration.tableFile &&
      fs.existsSync(resolveSafeProjectFile(slug, `mlir_work/${prevState.calibration.tableFile}`))
  );

  const alignmentIssues = checkDeployAlignment(
    prevState.transform,
    {
      quantize,
      quantInput: Boolean(opts.quantInput),
      customizationFormat,
      fusePreprocess: Boolean(opts.fusePreprocess),
      alignedInput: Boolean(opts.alignedInput),
    },
    hasCalibTable
  );

  const blocking = alignmentIssues.find((i) => i.level === 'error');
  if (blocking) {
    push('ERROR', blocking.message);
    return { ok: false, alignmentIssues, logs, error: blocking.message };
  }
  for (const w of alignmentIssues) {
    push('WARN', `[ALIGN] ${w.message}`);
  }

  const baseName = prevState.transform!.modelName;
  const rawOut = String(opts.outputModel || `${baseName}_${quantize.toLowerCase()}_cv181x.cvimodel`).trim();
  const safeOut = path.basename(rawOut.replace(/[^A-Za-z0-9._-]/g, '_'));
  const outputModel = safeOut.toLowerCase().endsWith('.cvimodel') ? safeOut : `${safeOut}.cvimodel`;

  const workDir = resolveSafeProjectFile(slug, 'mlir_work');
  const workOutPath = resolveSafeProjectFile(slug, `mlir_work/${outputModel}`);
  const finalModelPath = resolveSafeProjectFile(slug, `models/${outputModel}`);

  const ctx = resolveExecContext();
  if (ctx.backend === 'native-win32') {
    const error = 'WSL 2 tidak tersedia. Jalankan scripts/install-windows.ps1.';
    push('ERROR', error);
    return { ok: false, alignmentIssues, logs, error };
  }

  const configuredDir = ctx.tpuEnvDir ? sanitizePosixPath(ctx.tpuEnvDir) : '';
  const wrapped = wrapLinuxScript(ctx, DEPLOY_SCRIPT, [
    configuredDir,
    toTargetPath(ctx, workDir),
    prevState.transform!.mlirFile,
    quantize,
    quantize === 'INT8' ? prevState.calibration!.tableFile : '',
    opts.quantInput ? '1' : '0',
    customizationFormat,
    opts.fusePreprocess ? '1' : '0',
    opts.alignedInput ? '1' : '0',
    outputModel,
  ]);

  push('INFO', `Menjalankan deploy MLIR → ${outputModel} (${quantize}, cv181x, ${customizationFormat})...`);
  try {
    // model_deploy compiles the full graph on the CPU (same 247-op class of
    // work as calibration). 360s was too tight; use the same 15-minute ceiling.
    const code = await runSpawned(wrapped.bin, wrapped.args, workDir, push, 900_000);
    if (code !== 0 || !fs.existsSync(workOutPath)) {
      const error = parseMlirErrors(logs) || `model_deploy gagal (exit ${code})`;
      push('ERROR', error);
      return { ok: false, alignmentIssues, logs, error };
    }

    fs.mkdirSync(path.dirname(finalModelPath), { recursive: true });
    fs.copyFileSync(workOutPath, finalModelPath);
    const stat = fs.statSync(finalModelPath);
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(finalModelPath)).digest('hex');

    // Update models.json
    const metaPath = resolveSafeProjectFile(slug, 'models/models.json');
    const list: Array<Record<string, unknown>> = fs.existsSync(metaPath)
      ? (() => {
          try {
            const p = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
            return Array.isArray(p) ? p : [];
          } catch {
            return [];
          }
        })()
      : [];
    const sm = prevState.transform!.inputShapes.match(/\[\[\d+,\d+,(\d+),(\d+)\]\]/);
    const inputSize = sm ? `${sm[2]}x${sm[1]}` : '640x640';
    const nextItem = {
      name: outputModel,
      inputSize,
      quantization: quantize === 'F16' ? 'BF16' : quantize,
      uploadedAt: new Date().toISOString(),
      sha256,
    };
    const idx = list.findIndex((m) => m.name === outputModel);
    if (idx >= 0) list[idx] = nextItem;
    else list.unshift(nextItem);
    fs.writeFileSync(metaPath, JSON.stringify(list, null, 2), 'utf8');

    const calPatch =
      quantize !== 'INT8'
        ? {
            calibration: {
              ok: true,
              skipped: true,
              tableFile: '',
              tableLines: 0,
              inputNum: 0,
              completedAt: new Date().toISOString(),
            },
          }
        : {};

    const state = saveMlirWorkState(slug, {
      ...calPatch,
      deploy: {
        ok: true,
        quantize,
        quantInput: Boolean(opts.quantInput),
        customizationFormat,
        fusePreprocess: Boolean(opts.fusePreprocess),
        alignedInput: Boolean(opts.alignedInput),
        outputModel,
        sizeBytes: stat.size,
        completedAt: new Date().toISOString(),
      },
    });
    push('OK', `Model berhasil di-compile: ${outputModel} (${(stat.size / (1024 * 1024)).toFixed(2)} MB, sha256:${sha256.slice(0, 12)}).`);
    return { ok: true, outputModel, sizeBytes: stat.size, alignmentIssues, state, logs };
  } catch (err) {
    const error = (err as Error).message;
    push('ERROR', error);
    return { ok: false, alignmentIssues, logs, error };
  }
}

export async function deploySingleModelToBoard(
  slug: string,
  rawModelName: string,
  emitLog: (entry: ConsoleEntry) => void,
  override?: { boardIp?: string; sshUser?: string; sshPort?: number }
): Promise<{
  ok: boolean;
  remotePath?: string;
  remoteSizeBytes?: number;
  state?: MlirWorkState;
  logs: ConsoleEntry[];
  error?: string;
}> {
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog(level, text);
    logs.push(entry);
    emitLog(entry);
  };

  const bundle = readProjectBundle(slug);
  const safeName = path.basename(String(rawModelName || '').trim());
  if (!safeName || !SAFE_MODEL_FILE_RE.test(safeName) || !safeName.toLowerCase().endsWith('.cvimodel')) {
    const error = `Nama file model tidak valid (wajib .cvimodel): "${rawModelName}"`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const localPath = resolveSafeProjectFile(slug, `models/${safeName}`);
  if (!fs.existsSync(localPath)) {
    const error = `Model tidak ditemukan di disk: models/${safeName}`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const sshUser = String(override?.sshUser || bundle.project.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(override?.sshPort || bundle.project.sshPort || 22);
  const target = validateBoardTarget(override?.boardIp || bundle.project.boardIp, sshPort, {
    allowPrivateLan: true,
  });
  if (!target.ok) {
    push('ERROR', target.error);
    return { ok: false, logs, error: target.error };
  }

  const probe = await probeTcpPort(target.ip, target.port, 2000);
  if (!probe.reachable) {
    const error = `Board tidak terjangkau di ${target.ip}:${target.port} (${probe.error}).`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const localStat = fs.statSync(localPath);
  const sshOpts = [
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=5',
    '-o', 'StrictHostKeyChecking=accept-new',
  ];
  const remotePath = `/mnt/data/models/${safeName}`;
  const projectDir = resolveProjectDir(slug);

  push('INFO', `Membuat direktori /mnt/data/models di ${target.ip}...`);
  const mkCode = await runSpawned(
    'ssh',
    [...sshOpts, '-p', String(target.port), `${sshUser}@${target.ip}`, 'mkdir -p /mnt/data/models'],
    projectDir,
    push,
    15_000
  );
  if (mkCode !== 0) {
    const error = `SSH gagal (exit ${mkCode}). Pastikan SSH key sudah terpasang.`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  push('INFO', `Mengirim ${safeName} (${(localStat.size / (1024 * 1024)).toFixed(2)} MB) via SCP ke ${target.ip}:${remotePath}...`);
  const scpCode = await runSpawned(
    'scp',
    [...sshOpts, '-P', String(target.port), localPath, `${sshUser}@${target.ip}:${remotePath}`],
    projectDir,
    push,
    120_000
  );
  if (scpCode !== 0) {
    const error = `SCP gagal (exit ${scpCode}).`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  // Verify remote file size
  let remoteSizeBytes = localStat.size;
  try {
    const { stdout } = await execFileAsync(
      'ssh',
      [...sshOpts, '-p', String(target.port), `${sshUser}@${target.ip}`, `wc -c < "${remotePath}"`],
      { timeout: 10_000 }
    );
    const parsedSize = Number(stdout.trim());
    if (Number.isFinite(parsedSize) && parsedSize > 0) {
      remoteSizeBytes = parsedSize;
    }
  } catch {
    // keep local stat fallback
  }

  if (remoteSizeBytes !== localStat.size) {
    const error = `Ukuran file remote (${remoteSizeBytes}) tidak cocok dengan lokal (${localStat.size}).`;
    push('ERROR', error);
    return { ok: false, logs, error };
  }

  const state = saveMlirWorkState(slug, {
    boardDeploy: {
      ok: true,
      modelName: safeName,
      boardIp: target.ip,
      remotePath,
      remoteSizeBytes,
      completedAt: new Date().toISOString(),
    },
  });
  push('OK', `Deploy berhasil & terverifikasi: ${remotePath} (${(remoteSizeBytes / (1024 * 1024)).toFixed(2)} MB) di ${target.ip}.`);
  return { ok: true, remotePath, remoteSizeBytes, state, logs };
}

// =============================================================================
// Class Label Extraction (.onnx metadata_props & .pt Ultralytics names)
// =============================================================================

export function extractOnnxMetadataNames(filePath: string): string[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const buf = fs.readFileSync(filePath);
    let pos = 0;
    const end = buf.length;
    while (pos < end) {
      const tag = readVarint(buf, pos, end);
      if (!tag) break;
      const field = tag.value >>> 3;
      const wire = tag.value & 7;
      pos = tag.next;
      if (field === 14 && wire === 2) {
        // ModelProto.metadata_props (StringStringEntryProto: 1=key, 2=value)
        const len = readVarint(buf, pos, end);
        if (!len || len.next + len.value > end) break;
        const mEnd = len.next + len.value;
        let mPos = len.next;
        let key = '';
        let val = '';
        while (mPos < mEnd) {
          const mt = readVarint(buf, mPos, mEnd);
          if (!mt) break;
          const mf = mt.value >>> 3;
          const mw = mt.value & 7;
          mPos = mt.next;
          if ((mf === 1 || mf === 2) && mw === 2) {
            const sl = readVarint(buf, mPos, mEnd);
            if (!sl || sl.next + sl.value > mEnd) break;
            const s = buf.subarray(sl.next, sl.next + sl.value).toString('utf8');
            if (mf === 1) key = s;
            else val = s;
            mPos = sl.next + sl.value;
          } else {
            const nx = skipField(buf, mw, mPos, mEnd);
            if (nx === null) break;
            mPos = nx;
          }
        }
        if ((key === 'names' || key === 'labels' || key === 'class_names') && val) {
          const parsed = parseClassLabelsInput(val);
          if (parsed.length > 0) return parsed;
        }
        pos = mEnd;
      } else {
        const nx = skipField(buf, wire, pos, end);
        if (nx === null) break;
        pos = nx;
      }
    }
  } catch {
    return [];
  }
  return [];
}

export function readSavedModelLabels(
  slug: string,
  fileName: string
): { labels: string[]; file?: string } {
  const modelsDir = resolveSafeProjectFile(slug, 'models');
  if (!fs.existsSync(modelsDir)) return { labels: [] };
  const safe = path.basename(String(fileName || '').trim());
  const base = getLabelBaseName(safe);
  const candidates = [
    `${base}.names`,
    `${safe}.names`,
    `${base}.txt`,
    `${base}_labels.txt`,
    `${base}.json`,
  ];
  for (const cand of candidates) {
    const abs = path.join(modelsDir, cand);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const parsed = parseClassLabelsInput(fs.readFileSync(abs, 'utf8'));
      if (parsed.length > 0) return { labels: parsed, file: cand };
    }
  }
  return { labels: [] };
}

const EXTRACT_PT_LABELS_SCRIPT = `
set -euo pipefail
ENV_DIR="$1"; SRC_PT="$2"
if [ -z "$ENV_DIR" ]; then ENV_DIR="$HOME/tpu_env"; fi
"$ENV_DIR/bin/python" - "$SRC_PT" <<'PY'
import json, sys
src = sys.argv[1]
names = None
try:
    from ultralytics import YOLO
    y = YOLO(src)
    names = getattr(y, "names", None)
except Exception:
    pass
if names is None:
    try:
        import torch
        ckpt = torch.load(src, map_location="cpu", weights_only=False)
        if isinstance(ckpt, dict):
            m = ckpt.get("model") or ckpt.get("ema")
            if m is not None and hasattr(m, "names"):
                names = m.names
            elif "names" in ckpt:
                names = ckpt["names"]
    except Exception:
        pass
if isinstance(names, dict):
    items = sorted(((int(k), str(v)) for k, v in names.items()), key=lambda x: x[0])
    out = [v for _, v in items]
elif isinstance(names, (list, tuple)):
    out = [str(v) for v in names]
else:
    out = []
print("__DUOS_LABELS__" + json.dumps(out))
PY
`;

export async function extractModelLabels(
  slug: string,
  fileName: string,
  emitLog: (entry: ConsoleEntry) => void
): Promise<{
  ok: boolean;
  labels: string[];
  savedFile?: string;
  source?: string;
  logs: ConsoleEntry[];
  error?: string;
}> {
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog(level, text);
    logs.push(entry);
    emitLog(entry);
  };

  const safeName = path.basename(String(fileName || '').trim());
  if (!safeName || !SAFE_MODEL_FILE_RE.test(safeName)) {
    const error = `Nama file model tidak valid: "${fileName}"`;
    push('ERROR', error);
    return { ok: false, labels: [], logs, error };
  }
  const lower = safeName.toLowerCase();
  const modelPath = resolveSafeProjectFile(slug, `models/${safeName}`);
  if (!fs.existsSync(modelPath)) {
    const error = `File model tidak ditemukan: models/${safeName}`;
    push('ERROR', error);
    return { ok: false, labels: [], logs, error };
  }

  let labels: string[] = [];
  let source = '';

  if (lower.endsWith('.onnx')) {
    push('INFO', `Mengekstrak metadata class labels dari ${safeName}...`);
    labels = extractOnnxMetadataNames(modelPath);
    source = 'onnx-metadata';
  } else if (lower.endsWith('.pt')) {
    const ctx = resolveExecContext();
    if (ctx.backend === 'native-win32') {
      const error = 'WSL 2 tidak tersedia untuk ekstrak label dari .pt.';
      push('ERROR', error);
      return { ok: false, labels: [], logs, error };
    }
    const status = await detectTpuMlirEnv();
    if (!status.hasVenv || !status.hasTorch) {
      const error = 'torch belum tersedia di venv TPU. Jalankan "Setup Environment" atau ekstrak dari file .onnx.';
      push('ERROR', error);
      return { ok: false, labels: [], logs, error };
    }
    push('INFO', `Mengekstrak class names dari ${safeName} via Python/torch...`);
    const configuredDir = ctx.tpuEnvDir ? sanitizePosixPath(ctx.tpuEnvDir) : '';
    const wrapped = wrapLinuxScript(ctx, EXTRACT_PT_LABELS_SCRIPT, [
      configuredDir,
      toTargetPath(ctx, modelPath),
    ]);
    try {
      const code = await runSpawned(wrapped.bin, wrapped.args, resolveProjectDir(slug), push, 90_000);
      if (code !== 0) {
        const error = `Gagal membaca metadata .pt (exit ${code}).`;
        push('ERROR', error);
        return { ok: false, labels: [], logs, error };
      }
      const line = logs
        .map((l) => l.text)
        .reverse()
        .find((t) => t.startsWith('__DUOS_LABELS__'));
      if (line) {
        const parsed = JSON.parse(line.slice('__DUOS_LABELS__'.length));
        labels = parseClassLabelsInput(JSON.stringify(parsed));
      }
      source = 'pt-metadata';
    } catch (err) {
      const error = (err as Error).message;
      push('ERROR', error);
      return { ok: false, labels: [], logs, error };
    }
  } else {
    // For .cvimodel: check if a matching .names file already exists
    const existing = readSavedModelLabels(slug, safeName);
    if (existing.labels.length > 0) {
      push('OK', `Ditemukan ${existing.labels.length} label tersimpan di ${existing.file}.`);
      return { ok: true, labels: existing.labels, savedFile: existing.file, source: 'saved-names', logs };
    }
    const error = 'File .cvimodel tidak menyimpan nama kelas. Pilih file .onnx/.pt sumber untuk ekstrak label, atau isi manual di node TPU.';
    push('WARN', error);
    return { ok: false, labels: [], logs, error };
  }

  if (labels.length === 0) {
    const error = `Tidak ada metadata class names di dalam ${safeName}.`;
    push('WARN', error);
    return { ok: false, labels: [], logs, error };
  }

  const outFile = `${getLabelBaseName(safeName)}.names`;
  const outPath = resolveSafeProjectFile(slug, `models/${outFile}`);
  fs.writeFileSync(outPath, serializeClassLabels(labels) + '\n', 'utf8');
  push('OK', `Berhasil ekstrak ${labels.length} class labels dari ${safeName} → models/${outFile}`);
  return { ok: true, labels, savedFile: outFile, source, logs };
}

