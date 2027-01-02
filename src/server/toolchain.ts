import { execFile, spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import zlib from 'zlib';
import { deriveBigCoreBuildRequirements } from '../shared/codegen.ts';
import { BuildResult, ConsoleEntry, EditorMode } from '../shared/types.ts';
import {
  readProjectBuildStatus,
  readProjectBundle,
  resolveProjectDir,
  writeProjectBuildMeta,
} from './projectStore.ts';
import { recordBuild } from './db.ts';
import { APP_ROOT, APP_ROOT_SOURCE, ENV_FILE_PATH } from './paths.ts';
import { DUOS_MQTTD_SOURCE_C, INIT_SCRIPT_SH, RUNNER_SCRIPT_SH } from './boardRunner.ts';

const execFileAsync = promisify(execFile);

export type ExecBackend = 'native-linux' | 'wsl2' | 'native-win32';

export interface ToolchainStatus {
  bigCoreGcc: boolean;
  littleCoreGcc: boolean;
  sdcc: boolean;
  ssh: boolean;
  scp: boolean;
  ffprobe: boolean;
  execBackend: ExecBackend;
  wslDistro: string;
  sdkDir: string;
  appRoot: string;
  appRootSource: string;
  configPath: string;
  configSource: string;
  configError?: string;
  bigCoreGccPath: string;
  littleCoreGccPath: string;
  sdccPath: string;
  checkedAt: string;
}

export interface DuosRuntimeEnv {
  execBackend?: ExecBackend;
  wslDistro?: string;
  sdkDir?: string;
  bigCoreGcc?: string;
  littleCoreGcc?: string;
  sdcc?: string;
  tpuEnvDir?: string;
}

const VALID_DISTRO_RE = /^[A-Za-z0-9._-]+$/;
const VALID_POSIX_PATH_RE = /^\/[A-Za-z0-9._+\-/]+$/;
const TOOLCHAIN_CACHE_TTL_MS = 60_000;
const CVI_BIG_CORE_RUNTIME_LINK_FLAGS = [
  '-shared-libgcc',
  '-Wl,-Bstatic',
  '-latomic',
  '-Wl,-Bdynamic',
  '-lpthread',
  '-lm',
];
let toolchainCache: { ts: number; data: ToolchainStatus } | null = null;

function sanitizeDistro(raw: string | undefined): string {
  const val = String(raw || '').trim();
  return val && VALID_DISTRO_RE.test(val) ? val : '';
}

export function sanitizePosixPath(raw: string | undefined): string {
  const val = String(raw || '').trim();
  if (!val || val.includes('..') || !VALID_POSIX_PATH_RE.test(val)) return '';
  return val;
}

export function winPathToWsl(winPath: string): string {
  const normalized = winPath.replace(/\\/g, '/');
  const m = normalized.match(/^([A-Za-z]):\/(.*)$/);
  if (!m) return normalized;
  return `/mnt/${m[1].toLowerCase()}/${m[2]}`;
}

interface LoadedEnvFile {
  exists: boolean;
  path: string;
  env: DuosRuntimeEnv | null;
  error?: string;
}

function readDuosEnvFile(): LoadedEnvFile {
  if (!fs.existsSync(ENV_FILE_PATH)) {
    return { exists: false, path: ENV_FILE_PATH, env: null };
  }
  try {
    const raw = fs.readFileSync(ENV_FILE_PATH, 'utf8');
    if (raw.charCodeAt(0) === 0xfeff) {
      return {
        exists: true,
        path: ENV_FILE_PATH,
        env: null,
        error: `Invalid ${ENV_FILE_PATH}: file starts with a UTF-8 BOM. Re-save as UTF-8 (without BOM) or re-run scripts/install-windows.ps1.`,
      };
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        exists: true,
        path: ENV_FILE_PATH,
        env: null,
        error: `Invalid ${ENV_FILE_PATH}: expected a JSON object.`,
      };
    }
    return { exists: true, path: ENV_FILE_PATH, env: parsed as DuosRuntimeEnv };
  } catch (err) {
    return {
      exists: true,
      path: ENV_FILE_PATH,
      env: null,
      error: `Failed to parse ${ENV_FILE_PATH}: ${(err as Error).message}`,
    };
  }
}

export interface ResolvedExecContext {
  backend: ExecBackend;
  wslDistro: string;
  sdkDir: string;
  bigCoreGcc: string;
  littleCoreGcc: string;
  sdcc: string;
  tpuEnvDir: string;
  configPath: string;
  configSource: string;
  configError?: string;
}

export function resolveExecContext(): ResolvedExecContext {
  const cfg = readDuosEnvFile();
  const errors: string[] = [];

  if (cfg.exists && cfg.error) {
    console.error(`[toolchain] ${cfg.error}`);
    return {
      backend: process.platform === 'win32' ? 'native-win32' : 'native-linux',
      wslDistro: '',
      sdkDir: '',
      bigCoreGcc: '',
      littleCoreGcc: '',
      sdcc: '',
      tpuEnvDir: '',
      configPath: cfg.path,
      configSource: cfg.path,
      configError: cfg.error,
    };
  }

  if (cfg.exists && cfg.env) {
    const fileEnv = cfg.env;
    const rawSdk = process.env.MILKV_DUO_SDK?.trim() || fileEnv.sdkDir?.trim() || '';
    const sdkDir = rawSdk ? sanitizePosixPath(rawSdk) : '';
    if (rawSdk && !sdkDir) {
      errors.push(`Invalid sdkDir "${rawSdk}" in ${cfg.path} (expected absolute POSIX path).`);
    }

    const rawBig = String(fileEnv.bigCoreGcc ?? '').trim();
    const bigCoreGcc = sanitizePosixPath(rawBig);
    if (!bigCoreGcc) {
      errors.push(`Missing or invalid bigCoreGcc "${rawBig}" in ${cfg.path} (expected absolute POSIX path).`);
    }

    const rawLittle = String(fileEnv.littleCoreGcc ?? '').trim();
    const littleCoreGcc = sanitizePosixPath(rawLittle);
    if (!littleCoreGcc) {
      errors.push(`Missing or invalid littleCoreGcc "${rawLittle}" in ${cfg.path} (expected absolute POSIX path).`);
    }

    const rawSdcc = String(fileEnv.sdcc ?? '').trim();
    const sdcc = sanitizePosixPath(rawSdcc);
    if (!sdcc) {
      errors.push(`Missing or invalid sdcc "${rawSdcc}" in ${cfg.path} (expected absolute POSIX path).`);
    }

    const rawTpuEnv = process.env.DUOS_TPU_ENV_DIR?.trim() || fileEnv.tpuEnvDir?.trim() || '';
    const tpuEnvDir = rawTpuEnv ? sanitizePosixPath(rawTpuEnv) : '';

    let backend: ExecBackend = process.platform === 'win32' ? 'native-win32' : 'native-linux';
    let wslDistro = '';

    if (process.platform === 'win32') {
      if (fileEnv.execBackend === 'native-win32') {
        backend = 'native-win32';
      } else {
        const rawDistro = process.env.DUOS_WSL_DISTRO || fileEnv.wslDistro;
        wslDistro = sanitizeDistro(rawDistro);
        if (!wslDistro) {
          errors.push(`Missing or invalid wslDistro "${String(rawDistro ?? '').trim()}" in ${cfg.path}.`);
          backend = 'native-win32';
        } else {
          backend = 'wsl2';
        }
      }
    }

    const configError = errors.length > 0 ? errors.join(' ') : undefined;
    if (configError) {
      console.error(`[toolchain] ${configError}`);
    }

    return {
      backend,
      wslDistro,
      sdkDir,
      bigCoreGcc,
      littleCoreGcc,
      sdcc,
      tpuEnvDir,
      configPath: cfg.path,
      configSource: cfg.path,
      configError,
    };
  }

  // No .duos-env.json at the canonical repo root path
  if (process.platform === 'win32') {
    const configError = `Missing ${cfg.path} (appRoot=${APP_ROOT}, source=${APP_ROOT_SOURCE}). Run scripts/install-windows.ps1 from the repository root, or set DUOS_APP_ROOT when launching from a copied directory.`;
    console.error(`[toolchain] ${configError}`);
    return {
      backend: 'native-win32',
      wslDistro: '',
      sdkDir: '',
      bigCoreGcc: '',
      littleCoreGcc: '',
      sdcc: '',
      tpuEnvDir: '',
      configPath: cfg.path,
      configSource: 'missing',
      configError,
    };
  }

  const rawSdk = process.env.MILKV_DUO_SDK?.trim() || '';
  const sdkDir = rawSdk ? sanitizePosixPath(rawSdk) : '';
  const rawTpuEnv = process.env.DUOS_TPU_ENV_DIR?.trim() || '';
  const tpuEnvDir = rawTpuEnv ? sanitizePosixPath(rawTpuEnv) : '';
  const configError =
    rawSdk && !sdkDir
      ? `Invalid MILKV_DUO_SDK "${rawSdk}" (expected absolute POSIX path).`
      : undefined;

  return {
    backend: 'native-linux',
    wslDistro: '',
    sdkDir,
    bigCoreGcc: 'riscv64-unknown-linux-musl-gcc',
    littleCoreGcc: 'riscv64-unknown-elf-gcc',
    sdcc: 'sdcc',
    tpuEnvDir,
    configPath: cfg.path,
    configSource: 'PATH (no .duos-env.json)',
    configError,
  };
}

export function wrapLinuxCommand(
  ctx: ResolvedExecContext,
  cmd: string,
  args: string[]
): { bin: string; args: string[] } {
  if (ctx.backend === 'wsl2' && ctx.wslDistro) {
    return {
      bin: 'wsl.exe',
      args: ['-d', ctx.wslDistro, '--', cmd, ...args],
    };
  }
  return { bin: cmd, args };
}

/**
 * Run a multi-line shell script (with positional args $1..$n) on the WSL 2
 * backend. wsl.exe re-serializes argv into a single command line, which
 * mangles embedded newlines / double-quotes / `$(...)` in the script body.
 * Workaround: embed `set -- <args>` + script into base64 and feed it through
 * a single-line outer command (`printf %s B64 | base64 -d | bash`) that has
 * no shell metacharacters of its own. Native Linux keeps plain `bash -c`.
 */
export function wrapLinuxScript(
  ctx: ResolvedExecContext,
  script: string,
  args: string[]
): { bin: string; args: string[] } {
  if (ctx.backend === 'wsl2' && ctx.wslDistro) {
    const quoted = args
      .map((a) => `'${String(a).replace(/'/g, `'\\''`)}'`)
      .join(' ');
    const full = `#!/bin/bash\nset -- ${quoted}\n${script}\n`;
    const b64 = Buffer.from(full, 'utf8').toString('base64');
    const outer = `printf %s ${b64} | base64 -d | bash`;
    return { bin: 'wsl.exe', args: ['-d', ctx.wslDistro, '--', 'bash', '-c', outer] };
  }
  return { bin: 'bash', args: ['-c', script, '_', ...args] };
}

export function toTargetPath(ctx: ResolvedExecContext, filePath: string): string {
  return ctx.backend === 'wsl2' ? winPathToWsl(filePath) : filePath;
}

async function hasHostCommandAsync(cmd: string): Promise<boolean> {
  const probeBin = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    await execFileAsync(probeBin, [cmd], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

async function checkLinuxPath(
  ctx: ResolvedExecContext,
  targetPath: string,
  flag: '-f' | '-d'
): Promise<{ exists: boolean; error?: string }> {
  const wrapped = wrapLinuxCommand(ctx, 'test', [flag, targetPath]);
  try {
    await execFileAsync(wrapped.bin, wrapped.args, { timeout: 8000 });
    return { exists: true };
  } catch (err) {
    const e = err as { code?: number | string; killed?: boolean; stderr?: string; message?: string };
    // `test -f/-d` exits with status 1 when the path simply does not exist
    if (e.code === 1 && !e.killed && !e.stderr?.trim()) {
      return { exists: false };
    }
    return {
      exists: false,
      error: e.stderr?.trim() || e.message || String(e.code ?? 'unknown error'),
    };
  }
}

function checkLinuxFile(ctx: ResolvedExecContext, filePath: string) {
  return checkLinuxPath(ctx, filePath, '-f');
}

function checkLinuxDir(ctx: ResolvedExecContext, dirPath: string) {
  return checkLinuxPath(ctx, dirPath, '-d');
}

async function findLinuxHeaderDir(
  ctx: ResolvedExecContext,
  searchRoot: string,
  headerName: string,
  maxDepth = 6
): Promise<string> {
  const wrapped = wrapLinuxCommand(ctx, 'find', [
    searchRoot,
    '-maxdepth',
    String(maxDepth),
    '-type',
    'f',
    '-name',
    headerName,
  ]);
  try {
    const { stdout } = await execFileAsync(wrapped.bin, wrapped.args, { timeout: 8000 });
    const firstMatch = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.startsWith('/'));
    return firstMatch ? path.posix.dirname(firstMatch) : '';
  } catch {
    return '';
  }
}

async function findExistingLinuxLibDir(
  ctx: ResolvedExecContext,
  candidates: Array<{ dir: string; files: string[] }>
): Promise<{ dir: string; error?: string }> {
  let firstError: string | undefined;
  for (const { dir, files } of candidates) {
    const results = await Promise.all(
      files.map((file) => checkLinuxFile(ctx, path.posix.join(dir, file)))
    );
    if (results.some((r) => r.exists)) {
      return { dir };
    }
    const err = results.find((r) => r.error)?.error;
    if (err && !firstError) firstError = err;
  }
  return { dir: '', error: firstError };
}

async function hasLinuxCommandAsync(ctx: ResolvedExecContext, cmdOrPath: string): Promise<boolean> {
  if (ctx.backend === 'native-win32' || !cmdOrPath) return false;
  const isAbsPath = cmdOrPath.startsWith('/');
  const checkCmd = isAbsPath ? 'test' : 'which';
  const checkArgs = isAbsPath ? ['-x', cmdOrPath] : [cmdOrPath];
  const wrapped = wrapLinuxCommand(ctx, checkCmd, checkArgs);
  try {
    await execFileAsync(wrapped.bin, wrapped.args, { timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

async function warmUpWsl(ctx: ResolvedExecContext): Promise<void> {
  if (ctx.backend !== 'wsl2' || !ctx.wslDistro) return;
  // WSL 3 suspends idle VMs; the first wsl.exe call pays a multi-second cold
  // start that blows past the short probe/syntax-check timeouts. Resume the
  // distro once with a generous budget so subsequent probes run on a live VM.
  try {
    await execFileAsync('wsl.exe', ['-d', ctx.wslDistro, '--', 'true'], { timeout: 90_000 });
  } catch {
    // distro missing or resume failed - probes below will report the real error
  }
}

async function probeToolchains(ctx: ResolvedExecContext): Promise<ToolchainStatus> {
  await warmUpWsl(ctx);
  const [bigCoreGcc, littleCoreGcc, sdcc, ssh, scp, ffprobe] = await Promise.all([
    hasLinuxCommandAsync(ctx, ctx.bigCoreGcc),
    hasLinuxCommandAsync(ctx, ctx.littleCoreGcc),
    hasLinuxCommandAsync(ctx, ctx.sdcc),
    hasHostCommandAsync('ssh'),
    hasHostCommandAsync('scp'),
    hasHostCommandAsync('ffprobe'),
  ]);
  const data: ToolchainStatus = {
    bigCoreGcc,
    littleCoreGcc,
    sdcc,
    ssh,
    scp,
    ffprobe,
    execBackend: ctx.backend,
    wslDistro: ctx.wslDistro,
    sdkDir: ctx.sdkDir,
    appRoot: APP_ROOT,
    appRootSource: APP_ROOT_SOURCE,
    configPath: ctx.configPath,
    configSource: ctx.configSource,
    configError: ctx.configError,
    bigCoreGccPath: ctx.bigCoreGcc,
    littleCoreGccPath: ctx.littleCoreGcc,
    sdccPath: ctx.sdcc,
    checkedAt: new Date().toISOString(),
  };
  toolchainCache = { ts: Date.now(), data };
  return data;
}

export async function detectToolchains(force = false): Promise<ToolchainStatus> {
  if (!force && toolchainCache && Date.now() - toolchainCache.ts < TOOLCHAIN_CACHE_TTL_MS) {
    return toolchainCache.data;
  }
  const ctx = resolveExecContext();
  return probeToolchains(ctx);
}

export function getCachedToolchains(): ToolchainStatus {
  return (
    toolchainCache?.data ?? {
      bigCoreGcc: false,
      littleCoreGcc: false,
      sdcc: false,
      ssh: false,
      scp: false,
      ffprobe: false,
      execBackend: process.platform === 'win32' ? 'native-win32' : 'native-linux',
      wslDistro: '',
      sdkDir: '',
      appRoot: APP_ROOT,
      appRootSource: APP_ROOT_SOURCE,
      configPath: ENV_FILE_PATH,
      configSource: 'uninitialized',
      bigCoreGccPath: '',
      littleCoreGccPath: '',
      sdccPath: '',
      checkedAt: new Date(0).toISOString(),
    }
  );
}

function makeLog(
  channel: ConsoleEntry['channel'],
  level: ConsoleEntry['level'],
  text: string
): ConsoleEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
    channel,
    level,
    text,
  };
}

export function runSpawned(
  cmd: string,
  args: string[],
  cwd: string,
  push: (level: ConsoleEntry['level'], text: string) => void,
  timeoutMs = 30_000
): Promise<number> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { cwd, shell: false });
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`Command timed out after ${timeoutMs}ms: ${cmd}`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line.trim()) push('INFO', line);
      }
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line.trim()) push('WARN', line);
      }
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });
}

export function validateBoardTarget(
  rawIp: string,
  rawPort: number,
  options: { allowPrivateLan: boolean }
): { ok: true; ip: string; port: number } | { ok: false; error: string } {
  const ip = String(rawIp || '').trim();
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: `Invalid TCP port: ${rawPort}` };
  }
  const match = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) {
    return { ok: false, error: `Invalid IPv4 address: "${ip}"` };
  }
  const octets = match.slice(1).map((n) => Number(n));
  if (octets.some((n) => n < 0 || n > 255)) {
    return { ok: false, error: `IPv4 octet out of range: "${ip}"` };
  }
  const [a, b] = octets;
  // Always block loopback, unspecified, multicast, and cloud link-local metadata
  if (a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224) {
    return { ok: false, error: `Blocked address range for target: "${ip}"` };
  }
  if (!options.allowPrivateLan) {
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      return { ok: false, error: `Private LAN target blocked: "${ip}"` };
    }
  }
  return { ok: true, ip, port };
}

export async function probeTcpPort(
  ip: string,
  port: number,
  timeoutMs = 1500
): Promise<{ reachable: boolean; latencyMs?: number; error?: string }> {
  const started = Date.now();
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (res: { reachable: boolean; latencyMs?: number; error?: string }) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(res);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      finish({ reachable: true, latencyMs: Date.now() - started });
    });
    socket.once('timeout', () => {
      finish({ reachable: false, error: `Connection timed out (${timeoutMs}ms)` });
    });
    socket.once('error', (err: NodeJS.ErrnoException) => {
      finish({ reachable: false, error: err.code || err.message });
    });
    socket.connect(port, ip);
  });
}

export async function probeRtspEndpoint(rawIp: string, rawPort = 554, rawPath = '/live') {
  const toolchains = await detectToolchains();
  const safePath = '/' + String(rawPath || '/live').replace(/^\/+/, '').replace(/[^a-zA-Z0-9._\-/]/g, '');
  const valid = validateBoardTarget(rawIp, rawPort, { allowPrivateLan: true });
  const rtspUrl = `rtsp://${valid.ok ? valid.ip : rawIp}:${valid.ok ? valid.port : rawPort}${safePath}`;
  if (!valid.ok) {
    return {
      reachable: false,
      rtspUrl,
      ffprobeAvailable: toolchains.ffprobe,
      streamVerified: false,
      error: valid.error,
    };
  }
  const probe = await probeTcpPort(valid.ip, valid.port, 1500);
  if (!probe.reachable || !toolchains.ffprobe) {
    return {
      reachable: probe.reachable,
      latencyMs: probe.latencyMs,
      rtspUrl,
      ffprobeAvailable: toolchains.ffprobe,
      streamVerified: false,
      error: probe.error,
    };
  }

  // TCP port is open and ffprobe is installed: verify actual RTSP stream metadata
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v', 'error',
        '-rtsp_transport', 'tcp',
        '-rw_timeout', '2500000',
        '-show_entries', 'stream=codec_name,width,height',
        '-of', 'json',
        rtspUrl,
      ],
      { timeout: 4000 }
    );
    const parsed = JSON.parse(stdout || '{}') as {
      streams?: Array<{ codec_name?: string; width?: number; height?: number }>;
    };
    const videoStream = (parsed.streams ?? []).find((s) => s.codec_name);
    return {
      reachable: true,
      latencyMs: probe.latencyMs,
      rtspUrl,
      ffprobeAvailable: true,
      streamVerified: Boolean(videoStream),
      codec: videoStream?.codec_name,
      resolution:
        videoStream?.width && videoStream?.height
          ? `${videoStream.width}x${videoStream.height}`
          : undefined,
    };
  } catch (err) {
    return {
      reachable: true,
      latencyMs: probe.latencyMs,
      rtspUrl,
      ffprobeAvailable: true,
      streamVerified: false,
      error: `TCP open, ffprobe check failed: ${(err as Error).message.split('\n')[0]}`,
    };
  }
}

export async function runProjectBuild(
  slug: string,
  target: EditorMode | 'all',
  emitLog: (entry: ConsoleEntry) => void
): Promise<BuildResult> {
  const start = Date.now();
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog('build', level, text);
    logs.push(entry);
    emitLog(entry);
  };

  const bundle = readProjectBundle(slug);
  const projectDir = resolveProjectDir(slug);
  const buildDir = path.join(projectDir, 'build');
  fs.mkdirSync(buildDir, { recursive: true });

  const ctx = resolveExecContext();
  const artifacts: BuildResult['artifacts'] = [];
  const targets: EditorMode[] =
    target === 'all' ? ['big_core', 'little_core', 'mcu_8051'] : [target];

  push(
    'INFO',
    `Starting real build for target=${target} in ./projects/${slug}/ (backend=${ctx.backend}${ctx.wslDistro ? `, distro=${ctx.wslDistro}` : ''}, config=${ctx.configSource})`
  );

  if (ctx.configError) {
    push('ERROR', ctx.configError);
    const durationMs = Date.now() - start;
    fs.writeFileSync(
      path.join(buildDir, 'build.log'),
      logs.map((l) => `[${l.timestamp}] [${l.level}] ${l.text}`).join('\n'),
      'utf8'
    );
    recordBuild({ projectSlug: slug, target, mode: 'check_failed', success: false, durationMs, artifactPath: '' });
    return { success: false, mode: 'check_failed', target, artifacts, durationMs, logs, error: ctx.configError };
  }

  const toolchains = await probeToolchains(ctx);

  // Step 1: Validate pinmux shell script with real sh -n (native Linux or on-demand WSL 2)
  const pinmuxSh = path.join(projectDir, 'src', 'big_core', 'pinmux_setup.sh');
  if (fs.existsSync(pinmuxSh)) {
    if (ctx.backend === 'native-win32') {
      push('WARN', 'Skipping POSIX sh -n validation (no WSL 2 distro detected on Windows). Run scripts/install-windows.ps1 to enable.');
    } else {
      const shArgs = ['-n', toTargetPath(ctx, pinmuxSh)];
      const wrappedSh = wrapLinuxCommand(ctx, 'sh', shArgs);
      push('CMD', `${wrappedSh.bin} ${wrappedSh.args.join(' ')}`);
      try {
        const shCode = await runSpawned(wrappedSh.bin, wrappedSh.args, projectDir, push, 30_000);
        if (shCode !== 0) {
          throw new Error(`pinmux_setup.sh syntax check failed (exit ${shCode})`);
        }
        push('OK', 'pinmux_setup.sh passed POSIX sh syntax validation.');
      } catch (err) {
        const msg = (err as Error).message;
        push('ERROR', msg);
        const durationMs = Date.now() - start;
        fs.writeFileSync(
          path.join(buildDir, 'build.log'),
          logs.map((l) => `[${l.timestamp}] [${l.level}] ${l.text}`).join('\n'),
          'utf8'
        );
        recordBuild({ projectSlug: slug, target, mode: 'check_failed', success: false, durationMs, artifactPath: '' });
        return { success: false, mode: 'check_failed', target, artifacts, durationMs, logs, error: msg };
      }
    }
  }

  let buildError: string | undefined;

  for (const t of targets) {
    if (t === 'big_core') {
      if (!toolchains.bigCoreGcc) {
        buildError =
          ctx.backend === 'native-win32'
            ? `Missing WSL 2 backend (check ${ctx.configPath}). Run scripts/install-windows.ps1 to configure Milk-V Duo SDK V2.`
            : `Missing cross-compiler "${ctx.bigCoreGcc}" (source: ${ctx.configSource}). Run scripts/install-linux.sh or scripts/install-windows.ps1.`;
        push('ERROR', buildError);
        break;
      }
      const sdkDir = ctx.sdkDir;
      const srcFileNative = path.join(projectDir, 'src', 'big_core', 'main.c');
      const srcFile = toTargetPath(ctx, srcFileNative);
      const srcContent = fs.existsSync(srcFileNative) ? fs.readFileSync(srcFileNative, 'utf8') : '';
      const requirements = deriveBigCoreBuildRequirements(bundle.graph.nodes ?? [], srcContent);
      const usesTdl = requirements.usesTdl;
      const outFileNative = path.join(buildDir, 'duos_vision_app.elf');
      const outFile = toTargetPath(ctx, outFileNative);
      const args = ['-O2', '-Wall', '-Wextra', '-march=rv64gc', srcFile, '-o', outFile];
      if (sdkDir) {
        const safeSdk = sanitizePosixPath(sdkDir);
        if (safeSdk) {
          const cviIncludeDir = path.posix.join(safeSdk, 'cvi_mpi/include');
          const cviLinuxIncludeDir = path.posix.join(safeSdk, 'cvi_mpi/include/linux');
          const cviIspIncludeDir = path.posix.join(safeSdk, 'cvi_mpi/include/isp/cv181x');
          const cviLibDir = path.posix.join(safeSdk, 'cvi_mpi/lib');
          const tdlIncludeDir = path.posix.join(safeSdk, 'tdl_sdk/include');
          const tdlInstallLibDir = path.posix.join(safeSdk, 'tdl_sdk/install/lib');
          const tdlLegacyLibDir = path.posix.join(safeSdk, 'tdl_sdk/lib');
          const tpuLibDir = path.posix.join(
            safeSdk,
            'install/soc_sg2000_milkv_duos_musl_riscv64_sd/tpu_musl_riscv64/cvitek_tpu_sdk/lib'
          );
          const expectedSysHeader = path.posix.join(cviIncludeDir, 'cvi_sys.h');

          const headerCheck = await checkLinuxFile(ctx, expectedSysHeader);
          if (!headerCheck.exists) {
            const detail = headerCheck.error ? ` (${headerCheck.error})` : '';
            buildError = `Missing "${expectedSysHeader}" in SDK V2 directory "${safeSdk}"${detail}. Verify SDK layout with: find "${safeSdk}" -maxdepth 4 -name cvi_sys.h`;
            push('ERROR', buildError);
            break;
          }

          const cviLibCheck = await findExistingLinuxLibDir(ctx, [
            { dir: cviLibDir, files: ['libsys.so', 'libsys.a'] },
          ]);
          if (!cviLibCheck.dir) {
            const detail = cviLibCheck.error ? ` [probe error: ${cviLibCheck.error}]` : '';
            buildError = `Milk-V Duo SDK V2 libraries are not built yet in "${cviLibDir}" (missing libsys.so / libsys.a)${detail}. Build the middleware libraries in WSL first: cd "${safeSdk}" && source build/envsetup_milkv.sh milkv-duos-musl-riscv64-sd && build_middleware (or re-run scripts/install-windows.ps1).`;
            push('ERROR', buildError);
            break;
          }

          let resolvedTdlLibDir = '';
          if (usesTdl) {
            const tdlLibCheck = await findExistingLinuxLibDir(ctx, [
              { dir: tdlInstallLibDir, files: ['libcvi_tdl.so', 'libcvi_tdl.a'] },
              { dir: tdlLegacyLibDir, files: ['libcvi_tdl.so', 'libcvi_tdl.a'] },
            ]);
            if (!tdlLibCheck.dir) {
              const detail = tdlLibCheck.error ? ` [probe error: ${tdlLibCheck.error}]` : '';
              buildError = `Missing compiled TDL SDK libraries in "${tdlInstallLibDir}" (or "${tdlLegacyLibDir}")${detail}. Re-run scripts/install-windows.ps1 to build cvitek_tpu_sdk + tdl_sdk.`;
              push('ERROR', buildError);
              break;
            }
            resolvedTdlLibDir = tdlLibCheck.dir;

            const tpuLibCheck = await findExistingLinuxLibDir(ctx, [
              { dir: tpuLibDir, files: ['libcviruntime.so', 'libcviruntime.a'] },
            ]);
            if (!tpuLibCheck.dir) {
              const detail = tpuLibCheck.error ? ` [probe error: ${tpuLibCheck.error}]` : '';
              buildError = `Missing compiled TPU runtime library (libcviruntime.so / .a) in "${tpuLibDir}"${detail}. Re-run scripts/install-windows.ps1 to build cvitek_tpu_sdk.`;
              push('ERROR', buildError);
              break;
            }
          }

          const usesOv5647 = requirements.usesOv5647;
          const ov5647StaticLib = path.posix.join(cviLibDir, 'libsns_ov5647.a');
          let linkMipi = false;
          if (usesOv5647) {
            const ov5647Check = await checkLinuxFile(ctx, ov5647StaticLib);
            if (!ov5647Check.exists) {
              const detail = ov5647Check.error ? ` (${ov5647Check.error})` : '';
              buildError = `Missing static sensor library "${ov5647StaticLib}"${detail}. Static linking is required because Milk-V Duo S rootfs has no libsns_ov5647.so.`;
              push('ERROR', buildError);
              break;
            }
            const mipiLibCheck = await findExistingLinuxLibDir(ctx, [
              { dir: cviLibDir, files: ['libmipi.so', 'libmipi.a'] },
            ]);
            linkMipi = Boolean(mipiLibCheck.dir);
          }

          const usesCviBin = requirements.usesCviBin;
          let linkCviBin = false;
          let linkAf = false;
          if (usesCviBin) {
            const cviBinHeader = await checkLinuxFile(ctx, path.posix.join(cviIncludeDir, 'cvi_bin.h'));
            const cviBinLib = await findExistingLinuxLibDir(ctx, [
              { dir: cviLibDir, files: ['libcvi_bin.so', 'libcvi_bin.a'] },
            ]);
            const cviBinIspLib = await findExistingLinuxLibDir(ctx, [
              { dir: cviLibDir, files: ['libcvi_bin_isp.so', 'libcvi_bin_isp.a'] },
            ]);
            const afLib = await findExistingLinuxLibDir(ctx, [
              { dir: cviLibDir, files: ['libaf.so', 'libaf.a'] },
            ]);
            linkAf = Boolean(afLib.dir);
            linkCviBin = Boolean(cviBinHeader.exists && cviBinLib.dir && cviBinIspLib.dir);
          }

          if (linkCviBin) {
            args.push('-DHAVE_CVI_BIN');
          }
          args.push(
            `-I${cviIncludeDir}`,
            `-I${cviLinuxIncludeDir}`,
            `-I${cviIspIncludeDir}`,
            `-L${cviLibDir}`,
            `-Wl,-rpath-link=${cviLibDir}`,
            '-Wl,--start-group'
          );
          if (usesOv5647) {
            args.push(ov5647StaticLib);
            if (linkMipi) {
              args.push('-lmipi');
            }
          }
          args.push(
            '-lsys',
            '-lvi',
            '-lisp',
            '-lisp_algo',
            '-lae',
            '-lawb',
            '-lvpss',
            '-lvo',
            '-lvenc',
            '-lrgn'
          );
          if (linkCviBin) {
            if (linkAf) {
              args.push('-laf');
            }
            args.push('-lcvi_bin', '-lcvi_bin_isp');
          }
          args.push('-Wl,--end-group');
          if (usesTdl) {
            args.push(
              `-I${tdlIncludeDir}`,
              `-L${resolvedTdlLibDir}`,
              `-L${tpuLibDir}`,
              `-Wl,-rpath-link=${resolvedTdlLibDir}`,
              `-Wl,-rpath-link=${tpuLibDir}`,
              '-lcvi_tdl',
              '-lcviruntime'
            );
          }
          args.push(...CVI_BIG_CORE_RUNTIME_LINK_FLAGS);
        } else {
          push('WARN', `Ignoring non-POSIX SDK directory path: "${sdkDir}"`);
        }
      }
      const wrapped = wrapLinuxCommand(ctx, ctx.bigCoreGcc, args);
      push('CMD', `${wrapped.bin} ${wrapped.args.join(' ')}`);
      try {
        const code = await runSpawned(wrapped.bin, wrapped.args, projectDir, push, 60_000);
        if (code !== 0) {
          buildError = `riscv64-unknown-linux-musl-gcc failed with exit code ${code}`;
          push('ERROR', buildError);
          break;
        }
        const stat = fs.statSync(outFileNative);
        artifacts.push({ name: 'duos_vision_app.elf', path: 'build/duos_vision_app.elf', sizeBytes: stat.size });
        push('OK', `Built duos_vision_app.elf (${stat.size} bytes).`);
      } catch (err) {
        buildError = (err as Error).message;
        push('ERROR', buildError);
        break;
      }
    } else if (t === 'little_core') {
      if (!toolchains.littleCoreGcc) {
        buildError =
          ctx.backend === 'native-win32'
            ? `Missing WSL 2 backend (check ${ctx.configPath}). Run scripts/install-windows.ps1 first.`
            : `Missing cross-compiler "${ctx.littleCoreGcc}" (source: ${ctx.configSource}). Run scripts/install-linux.sh or scripts/install-windows.ps1.`;
        push('ERROR', buildError);
        break;
      }
      const srcFile = toTargetPath(ctx, path.join(projectDir, 'src', 'little_core', 'freertos_app.c'));
      const outFileNative = path.join(buildDir, 'freertos_app.o');
      const outFile = toTargetPath(ctx, outFileNative);
      // Match official Milk-V Duo S freertos/cvitek/scripts/toolchain-riscv64-elf.cmake flags
      const args = [
        '-O2',
        '-std=gnu11',
        '-march=rv64imafdc',
        '-mabi=lp64d',
        '-ffunction-sections',
        '-fdata-sections',
        '-Wno-pointer-to-int-cast',
        '-fno-builtin',
        '-Wno-missing-field-initializers',
        '-Wall',
        '-Wextra',
        '-mcmodel=medany',
        '-DFREERTOS_BSP',
        '-DLINUX_BSP_128MB',
        '-D__riscv_xlen=64',
        '-DTHEAD_C906',
        '-DCONFIG_64BIT',
        '-DRISCV_FPU',
        '-c',
        srcFile,
        '-o',
        outFile,
      ];
      if (ctx.sdkDir) {
        const safeSdk = sanitizePosixPath(ctx.sdkDir);
        if (safeSdk) {
          const freertosIncDir = path.posix.join(safeSdk, 'freertos/Source/include');
          const expectedFreeRtosHeader = path.posix.join(freertosIncDir, 'FreeRTOS.h');
          const headerCheck = await checkLinuxFile(ctx, expectedFreeRtosHeader);
          if (!headerCheck.exists) {
            const detail = headerCheck.error ? ` (${headerCheck.error})` : '';
            buildError = `Missing "${expectedFreeRtosHeader}" in SDK V2 directory "${safeSdk}"${detail}. Verify FreeRTOS layout with: find "${safeSdk}/freertos" -maxdepth 4 -name FreeRTOS.h`;
            push('ERROR', buildError);
            break;
          }

          const candidateIncDirs = [
            freertosIncDir,
            path.posix.join(safeSdk, 'freertos/cvitek/kernel/include'),
            path.posix.join(safeSdk, 'freertos/cvitek/kernel/include/riscv64'),
            path.posix.join(safeSdk, 'freertos/cvitek/arch/riscv64/include'),
            path.posix.join(safeSdk, 'freertos/cvitek/common/include'),
            path.posix.join(safeSdk, 'freertos/cvitek/driver/common/include'),
            path.posix.join(safeSdk, 'freertos/cvitek/driver/mailbox/include'),
            path.posix.join(safeSdk, 'freertos/cvitek/driver/rtos_cmdqu/include'),
            path.posix.join(safeSdk, 'freertos/cvitek/driver/spinlock/include'),
            path.posix.join(safeSdk, 'freertos/cvitek/task/comm/include'),
            path.posix.join(safeSdk, 'freertos/cvitek/hal/cv181x/config'),
            path.posix.join(safeSdk, 'freertos/cvitek/hal/cv181x/common/include'),
          ];
          const [dirChecks, cvitekPortDir, mailboxHeaderDir] = await Promise.all([
            Promise.all(candidateIncDirs.map(async (dir) => ({ dir, ...(await checkLinuxDir(ctx, dir)) }))),
            findLinuxHeaderDir(ctx, path.posix.join(safeSdk, 'freertos/cvitek'), 'portmacro.h', 6),
            findLinuxHeaderDir(ctx, path.posix.join(safeSdk, 'freertos'), 'cvi_mailbox.h', 6),
          ]);

          const incDirs: string[] = [];
          const pushInc = (dir: string) => {
            if (dir && !incDirs.includes(dir)) incDirs.push(dir);
          };
          // Put core FreeRTOS + CVITEK portmacro (if any) before upstream Source/portable/GCC/RISC-V
          pushInc(freertosIncDir);
          if (cvitekPortDir) {
            pushInc(cvitekPortDir);
          } else {
            pushInc(path.posix.join(safeSdk, 'freertos/Source/portable/GCC/RISC-V'));
          }
          for (const check of dirChecks) {
            if (check.exists) pushInc(check.dir);
          }
          if (mailboxHeaderDir) {
            pushInc(mailboxHeaderDir);
          } else {
            push('WARN', `cvi_mailbox.h not found under ${safeSdk}/freertos (verify FreeRTOS SDK layout).`);
          }
          for (const dir of incDirs) {
            args.push(`-I${dir}`);
          }
        } else {
          push('WARN', `Ignoring non-POSIX SDK directory path: "${ctx.sdkDir}"`);
        }
      }
      const wrapped = wrapLinuxCommand(ctx, ctx.littleCoreGcc, args);
      push('CMD', `${wrapped.bin} ${wrapped.args.join(' ')}`);
      try {
        const code = await runSpawned(wrapped.bin, wrapped.args, projectDir, push, 60_000);
        if (code !== 0) {
          buildError = `riscv64-unknown-elf-gcc failed with exit code ${code}`;
          push('ERROR', buildError);
          break;
        }
        const stat = fs.statSync(outFileNative);
        artifacts.push({ name: 'freertos_app.o', path: 'build/freertos_app.o', sizeBytes: stat.size });
        push('OK', `Built freertos_app.o (${stat.size} bytes).`);
      } catch (err) {
        buildError = (err as Error).message;
        push('ERROR', buildError);
        break;
      }
    } else if (t === 'mcu_8051') {
      if (!toolchains.sdcc) {
        buildError =
          ctx.backend === 'native-win32'
            ? `Missing WSL 2 backend (check ${ctx.configPath}). Run scripts/install-windows.ps1 first.`
            : `Missing compiler "${ctx.sdcc}" (source: ${ctx.configSource}). Run scripts/install-linux.sh or scripts/install-windows.ps1.`;
        push('ERROR', buildError);
        break;
      }
      const srcFile = toTargetPath(ctx, path.join(projectDir, 'src', 'mcu_8051', 'mcu8051_main.c'));
      const outFileNative = path.join(buildDir, 'mcu8051_main.ihx');
      const outFile = toTargetPath(ctx, outFileNative);
      const args = ['-mmcs51', srcFile, '-o', outFile];
      const wrapped = wrapLinuxCommand(ctx, ctx.sdcc, args);
      push('CMD', `${wrapped.bin} ${wrapped.args.join(' ')}`);
      try {
        const code = await runSpawned(wrapped.bin, wrapped.args, projectDir, push, 60_000);
        if (code !== 0) {
          buildError = `sdcc failed with exit code ${code}`;
          push('ERROR', buildError);
          break;
        }
        const stat = fs.statSync(outFileNative);
        artifacts.push({ name: 'mcu8051_main.ihx', path: 'build/mcu8051_main.ihx', sizeBytes: stat.size });
        push('OK', `Built mcu8051_main.ihx (${stat.size} bytes).`);
      } catch (err) {
        buildError = (err as Error).message;
        push('ERROR', buildError);
        break;
      }
    }
  }

  fs.writeFileSync(
    path.join(buildDir, 'build.log'),
    logs.map((l) => `[${l.timestamp}] [${l.level}] ${l.text}`).join('\n'),
    'utf8'
  );

  const success = !buildError;
  const durationMs = Date.now() - start;
  recordBuild({
    projectSlug: slug,
    target,
    mode: success ? 'real' : 'check_failed',
    success,
    durationMs,
    artifactPath: artifacts[0]?.path ?? '',
  });

  const buildStatus = success
    ? writeProjectBuildMeta(slug, { target, durationMs, artifacts })
    : readProjectBuildStatus(slug);

  return {
    success,
    mode: success ? 'real' : 'check_failed',
    target,
    artifacts,
    durationMs,
    logs,
    error: buildError,
    buildStatus,
  };
}

export async function runRealDeploy(
  slug: string,
  rawBoardIp: string,
  emitLog: (entry: ConsoleEntry) => void,
  override?: { sshUser?: string; sshPort?: number }
): Promise<{ ok: boolean; error?: string; logs: ConsoleEntry[] }> {
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog('build', level, text);
    logs.push(entry);
    emitLog(entry);
  };

  const bundle = readProjectBundle(slug);
  const projectDir = resolveProjectDir(slug);
  const sshUser = String(override?.sshUser || bundle.project.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(override?.sshPort || bundle.project.sshPort || 22);

  const target = validateBoardTarget(rawBoardIp || bundle.project.boardIp, sshPort, {
    allowPrivateLan: true,
  });
  if (!target.ok) {
    push('ERROR', target.error);
    return { ok: false, error: target.error, logs };
  }

  const toolchains = await detectToolchains(true);
  if (!toolchains.ssh || !toolchains.scp) {
    const err = 'Missing "ssh" / "scp" binaries on host. Install OpenSSH client to deploy to Milk-V Duo S.';
    push('ERROR', err);
    return { ok: false, error: err, logs };
  }

  const elfPath = path.join(projectDir, 'build', 'duos_vision_app.elf');
  const freertosObjPath = path.join(projectDir, 'build', 'freertos_app.o');
  const mcuIhxPath = path.join(projectDir, 'build', 'mcu8051_main.ihx');
  const pinmuxPath = path.join(projectDir, 'src', 'big_core', 'pinmux_setup.sh');

  const appArtifacts = [elfPath, freertosObjPath, mcuIhxPath].filter((p) => fs.existsSync(p));
  if (appArtifacts.length === 0) {
    const err = 'No compiled artifacts found in build/ (expected duos_vision_app.elf, freertos_app.o, or mcu8051_main.ihx). Run a real Build first.';
    push('ERROR', err);
    return { ok: false, error: err, logs };
  }

  const modelsDir = path.join(projectDir, 'models');
  const modelFiles = fs.existsSync(modelsDir)
    ? fs
        .readdirSync(modelsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && path.extname(e.name).toLowerCase() === '.cvimodel')
        .map((e) => path.join(modelsDir, e.name))
    : [];

  push('INFO', `Probing SSH endpoint ${target.ip}:${target.port}...`);
  const probe = await probeTcpPort(target.ip, target.port, 2000);
  if (!probe.reachable) {
    const err = `Board unreachable at ${target.ip}:${target.port} (${probe.error}). Verify USB-RNDIS cable and IP.`;
    push('ERROR', err);
    return { ok: false, error: err, logs };
  }

  const sshOpts = [
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=5',
    '-o', 'ServerAliveInterval=3',
    '-o', 'ServerAliveCountMax=2',
    '-o', 'StrictHostKeyChecking=accept-new',
  ];

  // Step 1: Stop any running app instance safely via SIGUSR1 (VENC-only release),
  // falling back to SIGKILL if it is an older/stuck binary.
  // SIGTERM is deliberately NEVER used: on older binaries it triggers full
  // user-space teardown (cleanup_pipeline) -> double-release -> vi_stop_streaming
  // busy-wait. SIGUSR1 only releases VENC Chn 0 and calls _exit(0) on new binaries
  // (preventing kernel cvi_venc "mod(VENC) job init fail, already inited" stale
  // state across app restarts/flashes), and defaults to plain immediate termination
  // on older binaries without a SIGUSR1 handler.
  // Step markers & MemAvailable help distinguish kernel lockup vs OOM vs exFAT stall.
  const prepCmd =
    'echo "[STEP] prep start"; ' +
    'MEM=$(awk \'/^MemTotal:/{t=int($2/1024)} /^MemAvailable:/{a=int($2/1024)} /^MemFree:/{f=int($2/1024)} END{avail=(a>0?a:f); printf "%d/%dMB",avail,t}\' /proc/meminfo 2>/dev/null || echo "?"); ' +
    'echo "[INFO] Board RAM free: $MEM"; ' +
    'PIDS=$(pidof duos_vision_app.elf 2>/dev/null || true); ' +
    'if [ -n "$PIDS" ]; then ' +
      'echo "[STEP] stopping app (SIGUSR1 VENC-only, fallback SIGKILL)"; ' +
      'kill -USR1 $PIDS 2>/dev/null || true; ' +
      'i=0; while [ "$i" -lt 25 ]; do ' +
        'P=$(pidof duos_vision_app.elf 2>/dev/null || true); [ -z "$P" ] && break; ' +
        'if sleep 0.1 2>/dev/null; then i=$((i+1)); else sleep 1; i=$((i+10)); fi; ' +
      'done; ' +
    'fi; ' +
    'PIDS=$(pidof duos_vision_app.elf 2>/dev/null || true); ' +
    'if [ -n "$PIDS" ]; then echo "[WARN] App still alive after SIGUSR1; sending SIGKILL"; kill -9 $PIDS 2>/dev/null || true; sleep 1; fi; ' +
    'AP=$(pidof duos_vision_app.elf 2>/dev/null | awk \'{print $1}\'); ' +
    'if [ -n "$AP" ]; then kill -9 "$AP" 2>/dev/null || true; sleep 2; fi; ' +
    'AP=$(pidof duos_vision_app.elf 2>/dev/null | awk \'{print $1}\'); ' +
    'if [ -n "$AP" ]; then ST=$(awk \'/^State:/{print $2}\' "/proc/$AP/status" 2>/dev/null || echo "?"); echo "[FATAL] duos_vision_app.elf (pid=$AP state=$ST) survived SIGKILL - kernel-stuck, binary is busy on /mnt/data (exFAT). Power-cycle/REBOOT the board, then retry."; exit 7; fi; ' +
    'echo "[STEP] mkdir & lightweight backup"; ' +
    'mkdir -p /mnt/data/duos_app /mnt/data/duos_app_bak /mnt/data/models; ' +
    'if [ -f /mnt/data/duos_app/duos_vision_app.elf ]; then cp -f /mnt/data/duos_app/duos_vision_app.elf /mnt/data/duos_app_bak/duos_vision_app.elf 2>/dev/null || echo "[WARN] backup copy skipped"; fi; ' +
    'echo "[STEP] prep ok"';
  push('CMD', `ssh -p ${target.port} ${sshUser}@${target.ip} "check RAM, stop app (SIGUSR1->SIGKILL), verify stopped, backup ELF, mkdir"`);
  const mkdirCode = await runSpawned(
    'ssh',
    [...sshOpts, '-p', String(target.port), `${sshUser}@${target.ip}`, prepCmd],
    projectDir,
    push,
    25_000
  );
  if (mkdirCode !== 0) {
    const err =
      mkdirCode === 7
        ? 'App nyangkut di kernel (survived SIGKILL). Power-cycle/reboot board dulu lalu Flash ulang.'
        : `ssh pre-flash prep failed (exit ${mkdirCode}). Jika board tidak merespon SSH, kemungkinan CPU/kernel hang (single-core C906B) atau I/O exFAT stall — power-cycle board lalu cek tab Board Logs -> dmesg.`;
    push('ERROR', err);
    return { ok: false, error: err, logs };
  }

  // Deploy app artifacts + pinmux_setup.sh
  // The executable binary is staged to a `.new` name then renamed over the
  // original. Writing to a fresh inode avoids ETXTBSY (text-file-busy) on
  // /mnt/data (exFAT) if the old binary is still mapped by a running process.
  const filesToCopy = fs.existsSync(pinmuxPath) ? [...appArtifacts, pinmuxPath] : appArtifacts;
  const stagedElf = appArtifacts.find((p) => path.basename(p) === 'duos_vision_app.elf');
  const nonElfFiles = filesToCopy.filter((p) => p !== stagedElf);
  const remoteTarget = `${sshUser}@${target.ip}:/mnt/data/duos_app/`;
  const remoteStagedElf = stagedElf
    ? `${sshUser}@${target.ip}:/mnt/data/duos_app/duos_vision_app.elf.new`
    : null;
  if (nonElfFiles.length > 0) {
    push('CMD', `scp -P ${target.port} ${nonElfFiles.map((p) => path.relative(projectDir, p)).join(' ')} ${remoteTarget}`);
    const scpCode = await runSpawned(
      'scp',
      [...sshOpts, '-P', String(target.port), ...nonElfFiles, remoteTarget],
      projectDir,
      push,
      45_000
    );
    if (scpCode !== 0) {
      const err = `scp failed with exit code ${scpCode}`;
      push('ERROR', err);
      return { ok: false, error: err, logs };
    }
  }
  if (stagedElf) {
    push('CMD', `scp -P ${target.port} ${path.relative(projectDir, stagedElf)} ${remoteStagedElf}`);
    const scpCode = await runSpawned(
      'scp',
      [...sshOpts, '-P', String(target.port), stagedElf, remoteStagedElf!],
      projectDir,
      push,
      45_000
    );
    if (scpCode !== 0) {
      const err = `scp failed with exit code ${scpCode}`;
      push('ERROR', err);
      return { ok: false, error: err, logs };
    }
  }
  if (remoteStagedElf) {
    push('CMD', `ssh -p ${target.port} ${sshUser}@${target.ip} "mv -f duos_vision_app.elf.new duos_vision_app.elf"`);
    const mvCode = await runSpawned(
      'ssh',
      [...sshOpts, '-p', String(target.port), `${sshUser}@${target.ip}`, 'cd /mnt/data/duos_app && mv -f duos_vision_app.elf.new duos_vision_app.elf && chmod +x duos_vision_app.elf'],
      projectDir,
      push,
      15_000
    );
    if (mvCode !== 0) {
      const err = `Staged binary rename failed (exit ${mvCode}).`;
      push('ERROR', err);
      return { ok: false, error: err, logs };
    }
    push('OK', 'Staged duos_vision_app.elf into place (rename avoids ETXTBSY on running binary).');
  }

  // Deploy any .cvimodel files on disk to /mnt/data/models/
  if (modelFiles.length > 0) {
    const remoteModels = `${sshUser}@${target.ip}:/mnt/data/models/`;
    push('CMD', `scp -P ${target.port} ${modelFiles.map((p) => path.relative(projectDir, p)).join(' ')} ${remoteModels}`);
    const modelCode = await runSpawned(
      'scp',
      [...sshOpts, '-P', String(target.port), ...modelFiles, remoteModels],
      projectDir,
      push,
      90_000
    );
    if (modelCode !== 0) {
      const err = `scp model upload failed with exit code ${modelCode}`;
      push('ERROR', err);
      return { ok: false, error: err, logs };
    }
    push('OK', `Uploaded ${modelFiles.length} .cvimodel file(s) to /mnt/data/models/.`);
  }

  if (fs.existsSync(pinmuxPath)) {
    push('CMD', `ssh -p ${target.port} ${sshUser}@${target.ip} "chmod +x /mnt/data/duos_app/pinmux_setup.sh /mnt/data/duos_app/duos_vision_app.elf && /mnt/data/duos_app/pinmux_setup.sh"`);
    const sshCode = await runSpawned(
      'ssh',
      [
        ...sshOpts,
        '-p',
        String(target.port),
        `${sshUser}@${target.ip}`,
        'chmod +x /mnt/data/duos_app/pinmux_setup.sh && (chmod +x /mnt/data/duos_app/duos_vision_app.elf 2>/dev/null || true) && /mnt/data/duos_app/pinmux_setup.sh',
      ],
      projectDir,
      push,
      30_000
    );
    if (sshCode !== 0) {
      const err = `ssh pinmux execution failed with exit code ${sshCode}`;
      push('ERROR', err);
      return { ok: false, error: err, logs };
    }
  }

  // Step 4: Auto-start app cleanly (prefers installed runner + MQTT broker)
  const startCmd =
    'if [ -x /mnt/data/duos_runner/runner.sh ]; then /mnt/data/duos_runner/runner.sh start; ' +
    'elif [ -x /mnt/data/duos_app/duos_vision_app.elf ]; then ' +
    'DUOS_MQTT_HOST=127.0.0.1 DUOS_MQTT_PORT=1883 nohup /mnt/data/duos_app/duos_vision_app.elf >/tmp/duos_app.log 2>&1 </dev/null & echo $! > /tmp/duos_vision_app.pid; sleep 2; ' +
    'kill -0 "$(cat /tmp/duos_vision_app.pid 2>/dev/null)" 2>/dev/null && echo "[OK] duos_vision_app.elf started (pid=$(cat /tmp/duos_vision_app.pid))" || { echo "[ERROR] App exited early"; tail -n 15 /tmp/duos_app.log; exit 1; }; fi';
  push('CMD', `ssh -p ${target.port} ${sshUser}@${target.ip} "auto-start duos_vision_app.elf"`);
  const startCode = await runSpawned(
    'ssh',
    [...sshOpts, '-p', String(target.port), `${sshUser}@${target.ip}`, startCmd],
    projectDir,
    push,
    25_000
  );
  if (startCode !== 0) {
    push('WARN', `App deployed to ${target.ip}, but auto-start exited with code ${startCode}. Check /tmp/duos_app.log.`);
  } else {
    push('OK', `Deployed & started ${appArtifacts.map((p) => path.basename(p)).join(', ')} on ${target.ip}.`);
  }
  return { ok: true, logs };
}

export interface BoardConnectionStatus {
  ip: string;
  port: number;
  sshUser: string;
  reachable: boolean;
  latencyMs?: number;
  sshAvailable: boolean;
  sshOk: boolean;
  sshError?: string;
  remoteInfo?: string;
  hasLocalKey: boolean;
  localPubKeyPath?: string;
  copyCommand: string;
  hostOs: string;
  checkedAt: string;
}

function findLocalSshKey(): { privPath: string; pubPath: string } | null {
  const sshDir = path.join(os.homedir(), '.ssh');
  const candidates = ['id_ed25519', 'id_rsa', 'id_ecdsa'];
  for (const name of candidates) {
    const privPath = path.join(sshDir, name);
    const pubPath = `${privPath}.pub`;
    if (fs.existsSync(privPath) && fs.existsSync(pubPath)) {
      return { privPath, pubPath };
    }
  }
  return null;
}

function buildCopyKeyCommand(ip: string, port: number, sshUser: string, pubPath?: string): string {
  const portFlag = port !== 22 ? ` -p ${port}` : '';
  if (process.platform === 'win32') {
    const keyExpr = pubPath ? `"${pubPath}"` : `"$env:USERPROFILE\\.ssh\\id_ed25519.pub"`;
    return `Get-Content ${keyExpr} | ssh${portFlag} ${sshUser}@${ip} "umask 077; mkdir -p ~/.ssh; cat >> ~/.ssh/authorized_keys"`;
  }
  return `ssh-copy-id${portFlag} ${sshUser}@${ip}`;
}

export async function checkBoardConnection(
  rawIp: string,
  rawPort = 22,
  rawUser = 'root'
): Promise<BoardConnectionStatus> {
  const sshUser = String(rawUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const valid = validateBoardTarget(rawIp, Number(rawPort || 22), { allowPrivateLan: true });
  const localKey = findLocalSshKey();
  const checkedAt = new Date().toISOString();

  if (!valid.ok) {
    return {
      ip: String(rawIp || '').trim(),
      port: Number(rawPort || 22),
      sshUser,
      reachable: false,
      sshAvailable: await hasHostCommandAsync('ssh'),
      sshOk: false,
      sshError: valid.error,
      hasLocalKey: Boolean(localKey),
      localPubKeyPath: localKey?.pubPath,
      copyCommand: buildCopyKeyCommand(String(rawIp || '192.168.42.1').trim(), Number(rawPort || 22), sshUser, localKey?.pubPath),
      hostOs: process.platform,
      checkedAt,
    };
  }

  const [probe, sshAvailable] = await Promise.all([
    probeTcpPort(valid.ip, valid.port, 1800),
    hasHostCommandAsync('ssh'),
  ]);

  const base: BoardConnectionStatus = {
    ip: valid.ip,
    port: valid.port,
    sshUser,
    reachable: probe.reachable,
    latencyMs: probe.latencyMs,
    sshAvailable,
    sshOk: false,
    hasLocalKey: Boolean(localKey),
    localPubKeyPath: localKey?.pubPath,
    copyCommand: buildCopyKeyCommand(valid.ip, valid.port, sshUser, localKey?.pubPath),
    hostOs: process.platform,
    checkedAt,
  };

  if (!probe.reachable) {
    return { ...base, sshError: probe.error || 'Board unreachable' };
  }
  if (!sshAvailable) {
    return { ...base, sshError: 'OpenSSH client (ssh) not found on host PATH' };
  }

  try {
    const { stdout } = await execFileAsync(
      'ssh',
      [
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=4',
        '-o', 'StrictHostKeyChecking=accept-new',
        '-p', String(valid.port),
        `${sshUser}@${valid.ip}`,
        'echo DUOS_SSH_OK && uname -sr',
      ],
      { timeout: 6500 }
    );
    const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const ok = lines.includes('DUOS_SSH_OK');
    const remoteInfo = lines.find((l) => l !== 'DUOS_SSH_OK');
    return {
      ...base,
      sshOk: ok,
      remoteInfo,
      sshError: ok ? undefined : 'Unexpected SSH response',
    };
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    const detail = (e.stderr || e.message || 'SSH authentication failed').split(/\r?\n/)[0].trim();
    return {
      ...base,
      sshOk: false,
      sshError: detail || 'SSH key authentication failed (BatchMode=yes)',
    };
  }
}

export async function generateLocalSshKey(): Promise<{
  ok: boolean;
  created: boolean;
  pubKeyPath: string;
  pubKeyPreview: string;
  error?: string;
}> {
  const existing = findLocalSshKey();
  if (existing) {
    const pub = fs.readFileSync(existing.pubPath, 'utf8').trim();
    return {
      ok: true,
      created: false,
      pubKeyPath: existing.pubPath,
      pubKeyPreview: pub.length > 64 ? `${pub.slice(0, 42)}...${pub.slice(-18)}` : pub,
    };
  }

  const hasKeygen = await hasHostCommandAsync('ssh-keygen');
  if (!hasKeygen) {
    return {
      ok: false,
      created: false,
      pubKeyPath: '',
      pubKeyPreview: '',
      error: 'ssh-keygen not found on host PATH. Install OpenSSH client first.',
    };
  }

  const sshDir = path.join(os.homedir(), '.ssh');
  fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(sshDir, 'id_ed25519');
  const pubPath = `${keyPath}.pub`;

  try {
    await execFileAsync(
      'ssh-keygen',
      ['-t', 'ed25519', '-N', '', '-C', 'duos-vision-studio', '-f', keyPath],
      { timeout: 10_000 }
    );
    const pub = fs.readFileSync(pubPath, 'utf8').trim();
    return {
      ok: true,
      created: true,
      pubKeyPath: pubPath,
      pubKeyPreview: pub.length > 64 ? `${pub.slice(0, 42)}...${pub.slice(-18)}` : pub,
    };
  } catch (err) {
    return {
      ok: false,
      created: false,
      pubKeyPath: '',
      pubKeyPreview: '',
      error: (err as Error).message,
    };
  }
}

export async function installSshKeyToBoard(params: {
  boardIp: string;
  sshPort: number;
  sshUser: string;
  password: string;
}): Promise<{ ok: boolean; error?: string; status?: BoardConnectionStatus }> {
  const sshUser = String(params.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const valid = validateBoardTarget(params.boardIp, Number(params.sshPort || 22), {
    allowPrivateLan: true,
  });
  if (!valid.ok) {
    return { ok: false, error: valid.error };
  }
  if (!params.password) {
    return { ok: false, error: 'One-time SSH password is required to copy your key to the board.' };
  }

  let localKey = findLocalSshKey();
  if (!localKey) {
    const gen = await generateLocalSshKey();
    if (!gen.ok) return { ok: false, error: gen.error || 'Failed to generate local SSH key.' };
    localKey = findLocalSshKey();
    if (!localKey) return { ok: false, error: 'Generated SSH key could not be located.' };
  }

  const pubKey = fs.readFileSync(localKey.pubPath, 'utf8').trim();
  if (!pubKey || !/^ssh-(ed25519|rsa|ecdsa)\s+/i.test(pubKey)) {
    return { ok: false, error: 'Local SSH public key appears invalid.' };
  }

  const sshAvailable = await hasHostCommandAsync('ssh');
  if (!sshAvailable) {
    return { ok: false, error: 'OpenSSH client (ssh) not found on host PATH.' };
  }

  // Write ephemeral askpass + secret file in OS temp dir (0600); never logged, always deleted
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duos-askpass-'));
  const secretFile = path.join(tmpDir, 'pw');
  const askpassFile = path.join(tmpDir, process.platform === 'win32' ? 'askpass.cmd' : 'askpass.sh');

  try {
    fs.writeFileSync(secretFile, params.password, { encoding: 'utf8', mode: 0o600 });
    if (process.platform === 'win32') {
      fs.writeFileSync(askpassFile, `@echo off\r\ntype "${secretFile}"\r\n`, { encoding: 'utf8' });
    } else {
      fs.writeFileSync(askpassFile, `#!/bin/sh\ncat "${secretFile}"\n`, { encoding: 'utf8', mode: 0o700 });
    }

    const remoteCmd =
      'umask 077; mkdir -p ~/.ssh; touch ~/.ssh/authorized_keys; k=$(cat); grep -qxF "$k" ~/.ssh/authorized_keys 2>/dev/null || printf "%s\\n" "$k" >> ~/.ssh/authorized_keys';

    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        'ssh',
        [
          '-o', 'NumberOfPasswordPrompts=1',
          '-o', 'PubkeyAuthentication=no',
          '-o', 'PreferredAuthentications=password,keyboard-interactive',
          '-o', 'ConnectTimeout=8',
          '-o', 'StrictHostKeyChecking=accept-new',
          '-p', String(valid.port),
          `${sshUser}@${valid.ip}`,
          remoteCmd,
        ],
        {
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: {
            ...process.env,
            SSH_ASKPASS: askpassFile,
            SSH_ASKPASS_REQUIRE: 'force',
            DISPLAY: process.env.DISPLAY || 'duos:0',
          },
        }
      );

      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('SSH key install timed out. Try the manual copy command instead.'));
      }, 12_000);

      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolve();
        } else {
          const detail = stderr.split(/\r?\n/).find((l) => l.trim()) || `ssh exited with code ${code}`;
          reject(new Error(detail));
        }
      });

      child.stdin.write(`${pubKey}\n`);
      child.stdin.end();
    });

    const status = await checkBoardConnection(valid.ip, valid.port, sshUser);
    return {
      ok: status.sshOk,
      status,
      error: status.sshOk ? undefined : status.sshError || 'Key copied, but BatchMode SSH check still failed.',
    };
  } catch (err) {
    return {
      ok: false,
      error: (err as Error).message,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  }
}

export async function installBoardRunnerAndMqtt(
  rawBoardIp: string,
  emitLog: (entry: ConsoleEntry) => void,
  override?: { sshUser?: string; sshPort?: number }
): Promise<{ ok: boolean; error?: string; status?: Record<string, unknown>; logs: ConsoleEntry[] }> {
  const logs: ConsoleEntry[] = [];
  const push = (level: ConsoleEntry['level'], text: string) => {
    const entry = makeLog('build', level, text);
    logs.push(entry);
    emitLog(entry);
  };

  const sshUser = String(override?.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(override?.sshPort || 22);
  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    push('ERROR', target.error);
    return { ok: false, error: target.error, logs };
  }

  const ctx = resolveExecContext();
  const toolchains = await probeToolchains(ctx);
  if (!toolchains.bigCoreGcc) {
    const err = `Missing cross-compiler "${ctx.bigCoreGcc}" to build duos_mqttd.elf.`;
    push('ERROR', err);
    return { ok: false, error: err, logs };
  }
  if (!toolchains.ssh || !toolchains.scp) {
    const err = 'Missing ssh/scp client on host.';
    push('ERROR', err);
    return { ok: false, error: err, logs };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duos-runner-'));
  try {
    const srcC = path.join(tmpDir, 'duos_mqttd.c');
    const outElf = path.join(tmpDir, 'duos_mqttd.elf');
    const runnerSh = path.join(tmpDir, 'runner.sh');
    const initSh = path.join(tmpDir, 'S99duos_runner');

    fs.writeFileSync(srcC, DUOS_MQTTD_SOURCE_C, { encoding: 'utf8', mode: 0o644 });
    fs.writeFileSync(runnerSh, RUNNER_SCRIPT_SH.replace(/\r\n/g, '\n'), { encoding: 'utf8', mode: 0o755 });
    fs.writeFileSync(initSh, INIT_SCRIPT_SH.replace(/\r\n/g, '\n'), { encoding: 'utf8', mode: 0o755 });

    const gccArgs = ['-O2', '-Wall', '-Wextra', '-march=rv64gc', toTargetPath(ctx, srcC), '-o', toTargetPath(ctx, outElf)];
    const wrapped = wrapLinuxCommand(ctx, ctx.bigCoreGcc, gccArgs);
    push('INFO', 'Cross-compiling zero-dependency MQTT 3.1.1 broker (duos_mqttd.elf)...');
    push('CMD', `${wrapped.bin} ${wrapped.args.join(' ')}`);
    const ccCode = await runSpawned(wrapped.bin, wrapped.args, tmpDir, push, 45_000);
    if (ccCode !== 0 || !fs.existsSync(outElf)) {
      const err = `Failed to compile duos_mqttd.elf (exit ${ccCode}).`;
      push('ERROR', err);
      return { ok: false, error: err, logs };
    }
    push('OK', `Built duos_mqttd.elf (${fs.statSync(outElf).size} bytes).`);

    const sshOpts = [
      '-o', 'BatchMode=yes',
      '-o', 'ConnectTimeout=5',
      '-o', 'StrictHostKeyChecking=accept-new',
    ];

    push('INFO', `Uploading runner & MQTT broker to ${sshUser}@${target.ip}...`);
    const mkCmd =
      'mkdir -p /mnt/data/duos_runner /etc/init.d && ' +
      'killall -TERM duos_mqttd.elf 2>/dev/null || true; ' +
      'i=0; while [ "$i" -lt 15 ]; do ' +
        'P=$(pidof duos_mqttd.elf 2>/dev/null || true); [ -z "$P" ] && break; ' +
        'if sleep 0.1 2>/dev/null; then i=$((i+1)); else sleep 1; i=$((i+10)); fi; ' +
      'done; ' +
      'killall -KILL duos_mqttd.elf 2>/dev/null || true';
    const mkCode = await runSpawned(
      'ssh',
      [...sshOpts, '-p', String(target.port), `${sshUser}@${target.ip}`, mkCmd],
      tmpDir,
      push,
      15_000
    );
    if (mkCode !== 0) {
      return { ok: false, error: `SSH mkdir/stop mqttd failed (exit ${mkCode}).`, logs };
    }

    const scpMqtt = await runSpawned(
      'scp',
      [...sshOpts, '-P', String(target.port), outElf, `${sshUser}@${target.ip}:/mnt/data/duos_runner/duos_mqttd.elf.new`],
      tmpDir,
      push,
      30_000
    );
    if (scpMqtt !== 0) {
      return { ok: false, error: `SCP duos_mqttd.elf upload failed (exit ${scpMqtt}).`, logs };
    }

    const scpRunner = await runSpawned(
      'scp',
      [...sshOpts, '-P', String(target.port), runnerSh, `${sshUser}@${target.ip}:/mnt/data/duos_runner/runner.sh.new`],
      tmpDir,
      push,
      30_000
    );
    if (scpRunner !== 0) {
      return { ok: false, error: `SCP runner.sh upload failed (exit ${scpRunner}).`, logs };
    }

    const scpInit = await runSpawned(
      'scp',
      [...sshOpts, '-P', String(target.port), initSh, `${sshUser}@${target.ip}:/etc/init.d/S99duos_runner`],
      tmpDir,
      push,
      20_000
    );
    if (scpInit !== 0) {
      push('WARN', `Could not write /etc/init.d/S99duos_runner (exit ${scpInit}); runner installed manually.`);
    }

    const startCmd =
      'mv -f /mnt/data/duos_runner/duos_mqttd.elf.new /mnt/data/duos_runner/duos_mqttd.elf && ' +
      'mv -f /mnt/data/duos_runner/runner.sh.new /mnt/data/duos_runner/runner.sh && ' +
      'chmod +x /mnt/data/duos_runner/duos_mqttd.elf /mnt/data/duos_runner/runner.sh && ' +
      '(chmod +x /etc/init.d/S99duos_runner 2>/dev/null || true) && ' +
      '/mnt/data/duos_runner/runner.sh mqtt-start && /mnt/data/duos_runner/runner.sh status';
    const actCode = await runSpawned(
      'ssh',
      [...sshOpts, '-p', String(target.port), `${sshUser}@${target.ip}`, startCmd],
      tmpDir,
      push,
      20_000
    );
    if (actCode !== 0) {
      return { ok: false, error: `Failed to start duos_mqttd on board (exit ${actCode}).`, logs };
    }

    const statusLine = logs.map((l) => l.text).reverse().find((t) => t.trim().startsWith('{'));
    let status: Record<string, unknown> | undefined;
    if (statusLine) {
      try {
        status = JSON.parse(statusLine) as Record<string, unknown>;
      } catch {
        // ignore
      }
    }
    push('OK', `Runner & MQTT broker (:1883, no-auth) active on ${target.ip}.`);
    return { ok: true, status, logs };
  } catch (err) {
    const msg = (err as Error).message;
    push('ERROR', msg);
    return { ok: false, error: msg, logs };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export async function controlBoardApp(
  rawBoardIp: string,
  action: 'start' | 'stop' | 'restart' | 'status',
  override?: { sshUser?: string; sshPort?: number }
): Promise<{ ok: boolean; action: string; output: string; status?: Record<string, unknown>; error?: string }> {
  const sshUser = String(override?.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(override?.sshPort || 22);
  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    return { ok: false, action, output: '', error: target.error };
  }

  const allowedActions = new Set(['start', 'stop', 'restart', 'status']);
  const safeAction = allowedActions.has(action) ? action : 'status';
  const remoteCmd =
    safeAction === 'status'
      ? 'if [ -x /mnt/data/duos_runner/runner.sh ]; then /mnt/data/duos_runner/runner.sh status; else pid="$(pidof duos_vision_app.elf 2>/dev/null | awk \'{print $1}\' || true)"; [ -n "$pid" ] && printf \'{"app_running":true,"app_pid":%s,"mqtt_running":false,"mqtt_pid":0}\\n\' "$pid" || echo \'{"app_running":false,"app_pid":0,"mqtt_running":false,"mqtt_pid":0}\'; fi'
      : safeAction === 'stop'
        ? 'if [ -x /mnt/data/duos_runner/runner.sh ]; then /mnt/data/duos_runner/runner.sh stop; else killall -KILL duos_vision_app.elf 2>/dev/null || true; sleep 1; rm -f /tmp/duos_vision_app.pid; echo "[OK] App stopped"; fi'
        : safeAction === 'start'
          ? 'if [ -x /mnt/data/duos_runner/runner.sh ]; then /mnt/data/duos_runner/runner.sh start; else DUOS_MQTT_HOST=127.0.0.1 DUOS_MQTT_PORT=1883 nohup /mnt/data/duos_app/duos_vision_app.elf >/tmp/duos_app.log 2>&1 </dev/null & echo $! > /tmp/duos_vision_app.pid; sleep 1; echo "[OK] App started"; fi'
          : 'if [ -x /mnt/data/duos_runner/runner.sh ]; then /mnt/data/duos_runner/runner.sh restart; else killall -KILL duos_vision_app.elf 2>/dev/null || true; sleep 1; DUOS_MQTT_HOST=127.0.0.1 DUOS_MQTT_PORT=1883 nohup /mnt/data/duos_app/duos_vision_app.elf >/tmp/duos_app.log 2>&1 </dev/null & echo $! > /tmp/duos_vision_app.pid; sleep 1; echo "[OK] App restarted"; fi';

  try {
    const { stdout, stderr } = await execFileAsync(
      'ssh',
      [
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=5',
        '-o', 'StrictHostKeyChecking=accept-new',
        '-p', String(target.port),
        `${sshUser}@${target.ip}`,
        remoteCmd,
      ],
      { timeout: 20_000 }
    );
    const out = `${stdout}${stderr ? `\n${stderr}` : ''}`.trim();
    const statusLine = stdout.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
    let status: Record<string, unknown> | undefined;
    if (statusLine) {
      try {
        status = JSON.parse(statusLine) as Record<string, unknown>;
      } catch {
        // ignore
      }
    }
    return { ok: true, action: safeAction, output: out, status };
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string; code?: string | number };
    const out = `${e.stdout || ''}${e.stderr || ''}`.trim();
    const statusLine = out.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
    let status: Record<string, unknown> | undefined;
    if (statusLine) {
      try {
        status = JSON.parse(statusLine) as Record<string, unknown>;
      } catch {
        // ignore
      }
    }
    const stuck = Number(status?.app_stuck === true ? 1 : 0) === 1 || out.includes('survived SIGKILL');
    if (e.code === 7 || stuck) {
      return {
        ok: false,
        action: safeAction,
        output: out,
        status,
        error: `App nyangkut di kernel (survived SIGKILL) — binary busy di /mnt/data (exFAT). REBOOT board dulu, baru ulang ${safeAction}.`,
      };
    }
    return {
      ok: false,
      action: safeAction,
      output: out,
      status,
      error: out || e.message || 'SSH command failed',
    };
  }
}

export type BoardLogSource = 'runtime' | 'app' | 'dmesg' | 'syslog' | 'mqtt' | 'ps';

export interface BoardRuntimeSummary {
  appRunning: boolean;
  appPid: number;
  appState: string;
  mqttRunning: boolean;
  mqttPid: number;
  rtspListening: boolean;
  mqttListening: boolean;
  uptime: string;
  memInfo: string;
}

export async function rebootBoard(
  rawBoardIp: string,
  override?: { sshUser?: string; sshPort?: number }
): Promise<{ ok: boolean; output: string; error?: string }> {
  const sshUser = String(override?.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(override?.sshPort || 22);
  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    return { ok: false, output: '', error: target.error };
  }

  // Sync exFAT/filesystems first, then detach reboot so SSH exits cleanly instead of hanging.
  const remoteCmd =
    'sync; (sleep 1; /sbin/reboot || reboot || /sbin/reboot -f) >/dev/null 2>&1 </dev/null & echo "[OK] Reboot triggered"';

  try {
    const { stdout, stderr } = await execFileAsync(
      'ssh',
      [
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=5',
        '-o', 'ServerAliveInterval=3',
        '-o', 'ServerAliveCountMax=2',
        '-o', 'StrictHostKeyChecking=accept-new',
        '-p', String(target.port),
        `${sshUser}@${target.ip}`,
        remoteCmd,
      ],
      { timeout: 10_000 }
    );
    const out = `${stdout}${stderr ? `\n${stderr}` : ''}`.trim();
    return { ok: true, output: out || '[OK] Reboot triggered' };
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const out = `${e.stdout || ''}${e.stderr || ''}`.trim();
    // Connection drop right after issuing reboot is expected on fast kernels
    if (out.includes('[OK] Reboot triggered') || /closed by remote host|broken pipe/i.test(out)) {
      return { ok: true, output: out || '[OK] Reboot triggered' };
    }
    return { ok: false, output: out, error: out || e.message || 'SSH reboot failed' };
  }
}

export async function fetchBoardLogs(
  rawBoardIp: string,
  options: {
    source?: BoardLogSource;
    lines?: number;
    sshUser?: string;
    sshPort?: number;
  }
): Promise<{
  ok: boolean;
  source: BoardLogSource;
  lines: number;
  output: string;
  summary?: BoardRuntimeSummary;
  fetchedAt: string;
  error?: string;
}> {
  const sshUser = String(options.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(options.sshPort || 22);
  const allowedSources = new Set<BoardLogSource>(['runtime', 'app', 'dmesg', 'syslog', 'mqtt', 'ps']);
  const source: BoardLogSource = allowedSources.has(options.source as BoardLogSource)
    ? (options.source as BoardLogSource)
    : 'runtime';
  const lines = Math.max(20, Math.min(500, Math.round(Number(options.lines) || 120)));
  const fetchedAt = new Date().toISOString();

  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    return { ok: false, source, lines, output: '', fetchedAt, error: target.error };
  }

  let remoteCmd: string;
  if (source === 'dmesg') {
    remoteCmd = `dmesg 2>&1 | tail -n ${lines}`;
  } else if (source === 'syslog') {
    remoteCmd = [
      'if [ -f /var/log/messages ]; then',
      `echo "=== TDLSDK (/var/log/messages, last ${Math.min(lines, 120)}) ===";`,
      `grep TDLSDK /var/log/messages 2>/dev/null | tail -n ${Math.min(lines, 120)} || echo "(no TDLSDK entries yet)";`,
      `echo "=== /var/log/messages (last ${lines}) ===";`,
      `tail -n ${lines} /var/log/messages 2>&1;`,
      'elif command -v logread >/dev/null 2>&1; then',
      `echo "=== TDLSDK (logread, last ${Math.min(lines, 120)}) ===";`,
      `logread 2>/dev/null | grep TDLSDK | tail -n ${Math.min(lines, 120)} || echo "(no TDLSDK entries yet)";`,
      `echo "=== logread (last ${lines}) ===";`,
      `logread 2>&1 | tail -n ${lines};`,
      'else',
      'echo "(no /var/log/messages or logread found on board)";',
      'fi',
    ].join(' ');
  } else if (source === 'app') {
    remoteCmd = `if [ -f /tmp/duos_app.log ]; then tail -n ${lines} /tmp/duos_app.log 2>&1; else echo "(log file /tmp/duos_app.log not found)"; fi`;
  } else if (source === 'mqtt') {
    remoteCmd = `if [ -f /tmp/duos_mqttd.log ]; then tail -n ${lines} /tmp/duos_mqttd.log 2>&1; else echo "(log file /tmp/duos_mqttd.log not found)"; fi`;
  } else if (source === 'ps') {
    remoteCmd = 'ps -ef 2>/dev/null || ps';
  } else {
    remoteCmd = [
      'app_pid="$(pidof duos_vision_app.elf 2>/dev/null | awk \'{print $1}\' || true)"',
      'app_state=""',
      '[ -n "$app_pid" ] && [ -r "/proc/$app_pid/status" ] && app_state="$(awk \'/^State:/ {print $2}\' "/proc/$app_pid/status" 2>/dev/null || true)"',
      'mqtt_pid="$(pidof duos_mqttd.elf 2>/dev/null | awk \'{print $1}\' || true)"',
      'rtsp_listen=0',
      '(grep -qE \':022A[[:space:]].*[[:space:]]0A[[:space:]]\' /proc/net/tcp /proc/net/tcp6 2>/dev/null) && rtsp_listen=1',
      'mqtt_listen=0',
      '(grep -qE \':075B[[:space:]].*[[:space:]]0A[[:space:]]\' /proc/net/tcp /proc/net/tcp6 2>/dev/null) && mqtt_listen=1',
      'up="$(awk \'{s=int($1); m=int(s/60); h=int(m/60); m=m%60; s=s%60; if(h>0) printf "%dh %dm %ds",h,m,s; else printf "%dm %ds",m,s}\' /proc/uptime 2>/dev/null || echo \'?\')"',
      'mem="$(awk \'/^MemTotal:/{t=int($2/1024)} /^MemAvailable:/{a=int($2/1024)} /^MemFree:/{f=int($2/1024)} END{avail=(a>0?a:f); printf "%d/%d MB free",avail,t}\' /proc/meminfo 2>/dev/null || echo \'?\')"',
      'printf "__DUOS_SUMMARY__ app_pid=%s app_state=%s mqtt_pid=%s rtsp=%s mqtt=%s uptime=%s mem=%s\\n" "${app_pid:-0}" "${app_state:-NONE}" "${mqtt_pid:-0}" "$rtsp_listen" "$mqtt_listen" "$(echo "$up" | tr \' \' \'_\')" "$(echo "$mem" | tr \' \' \'_\')"',
      'echo "=== Runtime Status ==="',
      'echo "App    : $([ -n "$app_pid" ] && echo "RUNNING pid=$app_pid state=${app_state:-?}" || echo "STOPPED")"',
      'echo "MQTT   : $([ -n "$mqtt_pid" ] && echo "RUNNING pid=$mqtt_pid" || echo "STOPPED")"',
      'echo "RTSP   : $([ "$rtsp_listen" = "1" ] && echo ":554 LISTEN" || echo ":554 CLOSED")"',
      'echo "Broker : $([ "$mqtt_listen" = "1" ] && echo ":1883 LISTEN" || echo ":1883 CLOSED")"',
      'echo "Uptime : $up | Memory: $mem"',
      'if [ -r /proc/cvitek/venc ]; then echo "--- /proc/cvitek/venc ---"; head -n 20 /proc/cvitek/venc 2>/dev/null || true; fi',
      `echo "=== /tmp/duos_app.log (last ${lines}) ==="`,
      `if [ -f /tmp/duos_app.log ]; then tail -n ${lines} /tmp/duos_app.log 2>&1; else echo "(log file /tmp/duos_app.log not found)"; fi`,
    ].join('; ');
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      'ssh',
      [
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=5',
        '-o', 'StrictHostKeyChecking=accept-new',
        '-p', String(target.port),
        `${sshUser}@${target.ip}`,
        remoteCmd,
      ],
      { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }
    );

    let summary: BoardRuntimeSummary | undefined;
    const rawLines = stdout.split(/\r?\n/);
    const filtered: string[] = [];
    for (const line of rawLines) {
      if (line.startsWith('__DUOS_SUMMARY__ ')) {
        const kv: Record<string, string> = {};
        for (const pair of line.slice('__DUOS_SUMMARY__ '.length).trim().split(/\s+/)) {
          const eq = pair.indexOf('=');
          if (eq > 0) kv[pair.slice(0, eq)] = pair.slice(eq + 1);
        }
        const appPid = Number(kv.app_pid || 0);
        const mqttPid = Number(kv.mqtt_pid || 0);
        summary = {
          appRunning: appPid > 0,
          appPid,
          appState: kv.app_state && kv.app_state !== 'NONE' ? kv.app_state : '',
          mqttRunning: mqttPid > 0,
          mqttPid,
          rtspListening: kv.rtsp === '1',
          mqttListening: kv.mqtt === '1',
          uptime: (kv.uptime || '?').replace(/_/g, ' '),
          memInfo: (kv.mem || '?').replace(/_/g, ' '),
        };
      } else {
        filtered.push(line);
      }
    }

    const out = `${filtered.join('\n')}${stderr ? `\n${stderr}` : ''}`.trim();
    return { ok: true, source, lines, output: out, summary, fetchedAt };
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const out = `${e.stdout || ''}${e.stderr || ''}`.trim();
    return {
      ok: false,
      source,
      lines,
      output: out,
      fetchedAt,
      error: out || e.message || 'Failed to read board logs over SSH',
    };
  }
}

export interface RemoteBoardModel {
  name: string;
  sizeBytes: number;
  path: string;
}

export async function listRemoteBoardModels(
  rawBoardIp: string,
  options: { sshUser?: string; sshPort?: number } = {}
): Promise<{
  ok: boolean;
  models: RemoteBoardModel[];
  error?: string;
}> {
  const sshUser = String(options.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(options.sshPort || 22);
  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    return { ok: false, models: [], error: target.error };
  }

  const remoteCmd =
    'if [ -d /mnt/data/models ]; then ' +
    'for f in /mnt/data/models/*.cvimodel; do ' +
    '[ -f "$f" ] || continue; ' +
    's=$(wc -c < "$f" 2>/dev/null || echo 0); ' +
    'printf "%s\\t%s\\n" "$(basename "$f")" "$s"; ' +
    'done; fi';

  try {
    const { stdout } = await execFileAsync(
      'ssh',
      [
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=5',
        '-o', 'ServerAliveInterval=3',
        '-o', 'ServerAliveCountMax=2',
        '-o', 'StrictHostKeyChecking=accept-new',
        '-p', String(target.port),
        `${sshUser}@${target.ip}`,
        remoteCmd,
      ],
      { timeout: 10_000, maxBuffer: 512 * 1024 }
    );

    const models: RemoteBoardModel[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const [rawName, rawSize] = trimmed.split('\t');
      const name = (rawName || '').trim();
      if (!name || !name.toLowerCase().endsWith('.cvimodel')) continue;
      if (name.includes('/') || name.includes('..')) continue;
      const sizeBytes = Math.max(0, Number(rawSize) || 0);
      models.push({ name, sizeBytes, path: `/mnt/data/models/${name}` });
    }
    models.sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, models };
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    return {
      ok: false,
      models: [],
      error: (e.stderr || e.message || 'Failed to list remote /mnt/data/models').trim(),
    };
  }
}

export interface RemoteDirEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  sizeBytes: number;
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export async function listRemoteBoardDir(
  rawBoardIp: string,
  rawDir: string,
  options: { sshUser?: string; sshPort?: number } = {}
): Promise<{
  ok: boolean;
  currentPath: string;
  parentPath: string | null;
  entries: RemoteDirEntry[];
  fallbackNote?: string;
  error?: string;
}> {
  const sshUser = String(options.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(options.sshPort || 22);
  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    return { ok: false, currentPath: '/', parentPath: null, entries: [], error: target.error };
  }

  let requested = String(rawDir || '/mnt/data/models').trim();
  if (!requested || requested.includes('\0') || /[\r\n]/.test(requested)) {
    return {
      ok: false,
      currentPath: '/mnt/data/models',
      parentPath: '/mnt/data',
      entries: [],
      error: 'Invalid remote directory path.',
    };
  }
  if (!requested.startsWith('/')) {
    requested = `/mnt/data/models`;
  }
  requested = path.posix.normalize(requested);
  if (requested.length > 1 && requested.endsWith('/')) {
    requested = requested.slice(0, -1);
  }

  const quotedReq = shellSingleQuote(requested);
  const remoteCmd = [
    `REQ=${quotedReq}`,
    'CUR="$REQ"',
    'FALLBACK=""',
    'if [ ! -d "$CUR" ]; then',
    '  TRY="$CUR"',
    '  while [ "$TRY" != "/" ] && [ ! -d "$TRY" ]; do TRY=$(dirname "$TRY"); done',
    '  [ -d "$TRY" ] || TRY="/"',
    '  FALLBACK="Directory $REQ does not exist on board; showing $TRY"',
    '  CUR="$TRY"',
    'fi',
    'printf "__DUOS_CUR__\\t%s\\n" "$CUR"',
    '[ -n "$FALLBACK" ] && printf "__DUOS_NOTE__\\t%s\\n" "$FALLBACK"',
    'for entry in "$CUR"/* "$CUR"/.[!.]*; do',
    '  [ -e "$entry" ] || continue',
    '  base=$(basename "$entry")',
    '  if [ -d "$entry" ]; then',
    '    printf "D\\t%s\\t0\\n" "$base"',
    '  elif [ -f "$entry" ]; then',
    '    case "$base" in',
    '      *.cvimodel|*.CVIMODEL)',
    '        sz=$(wc -c < "$entry" 2>/dev/null || echo 0)',
    '        printf "F\\t%s\\t%s\\n" "$base" "$sz"',
    '        ;;',
    '    esac',
    '  fi',
    'done',
  ].join('; ');

  try {
    const { stdout } = await execFileAsync(
      'ssh',
      [
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=5',
        '-o', 'ServerAliveInterval=3',
        '-o', 'ServerAliveCountMax=2',
        '-o', 'StrictHostKeyChecking=accept-new',
        '-p', String(target.port),
        `${sshUser}@${target.ip}`,
        remoteCmd,
      ],
      { timeout: 10_000, maxBuffer: 1024 * 1024 }
    );

    let currentPath = requested;
    let fallbackNote: string | undefined;
    const dirs: RemoteDirEntry[] = [];
    const files: RemoteDirEntry[] = [];

    for (const line of stdout.split(/\r?\n/)) {
      if (!line) continue;
      if (line.startsWith('__DUOS_CUR__\t')) {
        currentPath = path.posix.normalize(line.slice('__DUOS_CUR__\t'.length).trim() || '/');
        continue;
      }
      if (line.startsWith('__DUOS_NOTE__\t')) {
        fallbackNote = line.slice('__DUOS_NOTE__\t'.length).trim();
        continue;
      }
      const parts = line.split('\t');
      if (parts.length < 3) continue;
      const [kind, rawName, rawSize] = parts;
      const name = rawName.trim();
      if (!name || name === '.' || name === '..' || name.includes('/')) continue;
      const fullPath = currentPath === '/' ? `/${name}` : `${currentPath}/${name}`;
      if (kind === 'D') {
        dirs.push({ name, path: fullPath, type: 'dir', sizeBytes: 0 });
      } else if (kind === 'F' && name.toLowerCase().endsWith('.cvimodel')) {
        files.push({
          name,
          path: fullPath,
          type: 'file',
          sizeBytes: Math.max(0, Number(rawSize) || 0),
        });
      }
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => a.name.localeCompare(b.name));
    const parentPath = currentPath === '/' ? null : path.posix.dirname(currentPath);

    return {
      ok: true,
      currentPath,
      parentPath,
      entries: [...dirs, ...files],
      fallbackNote,
    };
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    return {
      ok: false,
      currentPath: requested,
      parentPath: requested === '/' ? null : path.posix.dirname(requested),
      entries: [],
      error: (e.stderr || e.message || 'Failed to browse remote board directory').trim(),
    };
  }
}

export type CameraSetupAction = 'detect' | 'configure' | 'test_start' | 'test_stop';
export type CameraConnector = 'J2' | 'J1';

export interface CameraSetupResult {
  ok: boolean;
  action: CameraSetupAction;
  connector: CameraConnector;
  detected?: boolean;
  sensorCfgLink?: string;
  ispBinLink?: string;
  demoModelExists?: boolean;
  demoRunning?: boolean;
  demoPid?: number;
  rtspUrl?: string;
  output: string;
  error?: string;
}

export async function setupBoardCameraOv5647(
  rawBoardIp: string,
  action: CameraSetupAction,
  options?: {
    connector?: CameraConnector;
    sshUser?: string;
    sshPort?: number;
    onLog?: (entry: ConsoleEntry) => void;
  }
): Promise<CameraSetupResult> {
  const safeAction: CameraSetupAction =
    action === 'detect' || action === 'configure' || action === 'test_start' || action === 'test_stop'
      ? action
      : 'detect';
  const connector: CameraConnector = options?.connector === 'J1' ? 'J1' : 'J2';
  const sshUser = String(options?.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(options?.sshPort || 22);
  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    return { ok: false, action: safeAction, connector, output: '', error: target.error };
  }

  const pushLog = (level: ConsoleEntry['level'], text: string) => {
    options?.onLog?.({
      id: `cam-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
      channel: 'build',
      level,
      text,
    });
  };

  const sensorIniName = connector === 'J1' ? 'sensor_cfg_OV5647_J1.ini' : 'sensor_cfg_OV5647_J2.ini';
  const rtspUrl = `rtsp://${target.ip}/h264`;

  let remoteCmd = '';
  if (safeAction === 'detect') {
    remoteCmd = [
      'echo "=== I2C BUS 2 ==="',
      'if command -v i2cdetect >/dev/null 2>&1; then i2cdetect -y -r 2 2>&1 || true; else echo "I2CDETECT_MISSING"; fi',
      'echo "=== SENSOR_CFG ==="',
      'readlink /mnt/data/sensor_cfg.ini 2>/dev/null || (test -e /mnt/data/sensor_cfg.ini && echo "(regular file)" || echo "(missing)")',
      'echo "=== ISP_BIN ==="',
      'readlink /mnt/cfg/param/cvi_sdr_bin 2>/dev/null || (test -e /mnt/cfg/param/cvi_sdr_bin && echo "(regular file)" || echo "(missing)")',
      'echo "=== DEMO_MODEL ==="',
      'if [ -f /mnt/cvimodel/scrfd_768_432_int8_1x.cvimodel ]; then echo "EXISTS"; else echo "MISSING"; fi',
      'echo "=== DEMO_PID ==="',
      'pidof sample_vi_fd 2>/dev/null | awk \'{print $1}\' || echo "0"',
    ].join('; ');
  } else if (safeAction === 'configure') {
    remoteCmd = [
      `INI="/mnt/data/${sensorIniName}"`,
      'ISP_TARGET="/mnt/cfg/param/cvi_sdr_bin_OV5647.bin"',
      'if [ ! -f "$INI" ]; then echo "ERR_NO_INI:$INI"; exit 11; fi',
      'if [ ! -f "$ISP_TARGET" ]; then echo "ERR_NO_ISP:$ISP_TARGET"; exit 12; fi',
      'cd /mnt/data || exit 13',
      'if [ -L sensor_cfg.ini ] || [ -e sensor_cfg.ini ]; then unlink sensor_cfg.ini 2>/dev/null || rm -f sensor_cfg.ini; fi',
      `ln -s "${sensorIniName}" sensor_cfg.ini || exit 14`,
      'cd /mnt/cfg/param || exit 15',
      'if [ -e cvi_sdr_bin ] && [ ! -L cvi_sdr_bin ] && [ ! -e cvi_sdr_bin.bak ]; then mv cvi_sdr_bin cvi_sdr_bin.bak || exit 16; fi',
      'if [ -L cvi_sdr_bin ] || [ -e cvi_sdr_bin ]; then unlink cvi_sdr_bin 2>/dev/null || rm -f cvi_sdr_bin; fi',
      'ln -s cvi_sdr_bin_OV5647.bin cvi_sdr_bin || exit 17',
      'sync',
      'echo "=== SENSOR_CFG ==="',
      'readlink /mnt/data/sensor_cfg.ini 2>/dev/null || echo "(unknown)"',
      'echo "=== ISP_BIN ==="',
      'readlink /mnt/cfg/param/cvi_sdr_bin 2>/dev/null || echo "(unknown)"',
      'echo "[OK] OV5647 sensor & ISP calibration configured"',
    ].join('; ');
  } else if (safeAction === 'test_start') {
    remoteCmd = [
      'MODEL="/mnt/cvimodel/scrfd_768_432_int8_1x.cvimodel"',
      'if [ ! -f "$MODEL" ]; then echo "ERR_NO_MODEL:$MODEL"; exit 21; fi',
      'BIN="$(command -v sample_vi_fd 2>/dev/null || true)"',
      'if [ -z "$BIN" ] && [ -x /mnt/system/usr/bin/sample_vi_fd ]; then BIN="/mnt/system/usr/bin/sample_vi_fd"; fi',
      'if [ -z "$BIN" ]; then echo "ERR_NO_BIN:sample_vi_fd"; exit 22; fi',
      'killall sample_vi_fd 2>/dev/null || true',
      'sleep 1',
      'export LD_LIBRARY_PATH="/mnt/system/lib:/mnt/system/usr/lib:/mnt/system/usr/lib/3rd${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"',
      'nohup "$BIN" "$MODEL" >/tmp/sample_vi_fd.log 2>&1 </dev/null &',
      'PID=$!',
      'echo "$PID" > /tmp/sample_vi_fd.pid',
      'sleep 2',
      'if kill -0 "$PID" 2>/dev/null; then echo "DEMO_STATE=RUNNING:$PID"; else echo "DEMO_STATE=EXITED:$PID"; fi',
      'echo "=== DEMO_LOG ==="',
      'tail -n 25 /tmp/sample_vi_fd.log 2>/dev/null || true',
    ].join('; ');
  } else {
    remoteCmd = [
      'killall sample_vi_fd 2>/dev/null || true',
      'sleep 1',
      'rm -f /tmp/sample_vi_fd.pid',
      'PID="$(pidof sample_vi_fd 2>/dev/null | awk \'{print $1}\' || echo "0")"',
      'echo "DEMO_PID=$PID"',
      'echo "[OK] sample_vi_fd stopped"',
    ].join('; ');
  }

  pushLog('CMD', `ssh -p ${target.port} ${sshUser}@${target.ip} "[OV5647 ${safeAction} (${connector})]"`);

  try {
    const { stdout, stderr } = await execFileAsync(
      'ssh',
      [
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=5',
        '-o', 'StrictHostKeyChecking=accept-new',
        '-p', String(target.port),
        `${sshUser}@${target.ip}`,
        remoteCmd,
      ],
      { timeout: 25_000 }
    );
    const out = `${stdout}${stderr ? `\n${stderr}` : ''}`.trim();

    const extractSection = (name: string): string => {
      const m = out.match(new RegExp(`=== ${name} ===\\r?\\n([\\s\\S]*?)(?=\\r?\\n=== [A-Z0-9_]+ ===|$)`));
      return m ? m[1].trim() : '';
    };

    if (safeAction === 'detect') {
      const i2cSection = extractSection('I2C BUS 2');
      const detected = /(^|\s)36(\s|$)/.test(i2cSection) || /^30:.*(\b36\b|\bUU\b)/m.test(i2cSection);
      const sensorCfgLink = extractSection('SENSOR_CFG');
      const ispBinLink = extractSection('ISP_BIN');
      const demoModelExists = extractSection('DEMO_MODEL') === 'EXISTS';
      const demoPid = Number(extractSection('DEMO_PID')) || 0;
      pushLog(
        detected ? 'OK' : 'WARN',
        detected
          ? `OV5647 terdeteksi pada I2C bus 2 (0x36). sensor_cfg=${sensorCfgLink}, cvi_sdr_bin=${ispBinLink}`
          : i2cSection.includes('I2CDETECT_MISSING')
            ? 'Utility i2cdetect tidak ditemukan pada board.'
            : 'OV5647 (0x36) belum terdeteksi pada I2C bus 2. Periksa kabel pita FPC pada port kamera.'
      );
      return {
        ok: true,
        action: safeAction,
        connector,
        detected,
        sensorCfgLink,
        ispBinLink,
        demoModelExists,
        demoRunning: demoPid > 0,
        demoPid,
        rtspUrl,
        output: out,
      };
    }

    if (safeAction === 'configure') {
      const sensorCfgLink = extractSection('SENSOR_CFG');
      const ispBinLink = extractSection('ISP_BIN');
      pushLog('OK', `Konfigurasi OV5647 (${connector}) berhasil: ${sensorCfgLink} & ${ispBinLink}`);
      return {
        ok: true,
        action: safeAction,
        connector,
        sensorCfgLink,
        ispBinLink,
        rtspUrl,
        output: out,
      };
    }

    if (safeAction === 'test_start') {
      const stateMatch = out.match(/DEMO_STATE=(RUNNING|EXITED):(\d+)/);
      const running = stateMatch?.[1] === 'RUNNING';
      const demoPid = Number(stateMatch?.[2] || 0);
      const logTail = extractSection('DEMO_LOG');
      pushLog(
        running ? 'OK' : 'ERROR',
        running
          ? `sample_vi_fd berjalan (pid=${demoPid}). Stream RTSP: ${rtspUrl}`
          : `sample_vi_fd langsung berhenti. Cek log: ${logTail.slice(0, 240)}`
      );
      return {
        ok: running,
        action: safeAction,
        connector,
        demoRunning: running,
        demoPid,
        rtspUrl,
        output: logTail || out,
        error: running ? undefined : 'sample_vi_fd berhenti saat startup. Pastikan OV5647 terhubung dan konfigurasi sudah diterapkan.',
      };
    }

    const pidMatch = out.match(/DEMO_PID=(\d+)/);
    const demoPid = Number(pidMatch?.[1] || 0);
    pushLog('OK', `sample_vi_fd dihentikan (pid=${demoPid}).`);
    return {
      ok: true,
      action: safeAction,
      connector,
      demoRunning: demoPid > 0,
      demoPid,
      rtspUrl,
      output: out,
    };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const out = `${e.stdout || ''}${e.stderr ? `\n${e.stderr}` : ''}`.trim();
    let error = out || e.message || 'SSH camera setup failed';
    if (out.includes('ERR_NO_INI:')) {
      error = `File konfigurasi ${sensorIniName} tidak ditemukan di /mnt/data/ board.`;
    } else if (out.includes('ERR_NO_ISP:')) {
      error = 'File kalibrasi cvi_sdr_bin_OV5647.bin tidak ditemukan di /mnt/cfg/param/ board.';
    } else if (out.includes('ERR_NO_MODEL:')) {
      error = 'Model bawaan /mnt/cvimodel/scrfd_768_432_int8_1x.cvimodel tidak ditemukan di board.';
    } else if (out.includes('ERR_NO_BIN:sample_vi_fd')) {
      error = 'Binary demo sample_vi_fd tidak ditemukan di PATH board.';
    }
    pushLog('ERROR', error);
    return {
      ok: false,
      action: safeAction,
      connector,
      rtspUrl,
      output: out,
      error,
    };
  }
}

export interface BoardFileEntry {
  name: string;
  path: string;
  type: 'dir' | 'file' | 'symlink';
  sizeBytes: number;
  permissions: string;
  mtime: string;
  symlinkTarget?: string;
}

const PROTECTED_REMOTE_PATHS = new Set([
  '/',
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/lib',
  '/mnt',
  '/mnt/cfg',
  '/mnt/data',
  '/proc',
  '/root',
  '/run',
  '/sbin',
  '/sys',
  '/tmp',
  '/usr',
  '/var',
]);

function normalizeRemoteAbsPath(raw: string): { ok: true; path: string } | { ok: false; error: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.includes('\0') || /[\r\n]/.test(trimmed)) {
    return { ok: false, error: 'Invalid remote path.' };
  }
  if (!trimmed.startsWith('/')) {
    return { ok: false, error: 'Remote path must be an absolute path starting with /.' };
  }
  let normalized = path.posix.normalize(trimmed);
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  if (!normalized.startsWith('/')) {
    return { ok: false, error: 'Normalized remote path is invalid.' };
  }
  return { ok: true, path: normalized };
}

function buildSshBaseArgs(port: number): string[] {
  return [
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=5',
    '-o', 'ServerAliveInterval=3',
    '-o', 'ServerAliveCountMax=2',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-p', String(port),
  ];
}

export async function listBoardFiles(
  rawBoardIp: string,
  rawDir: string,
  options: { sshUser?: string; sshPort?: number } = {}
): Promise<{
  ok: boolean;
  currentPath: string;
  parentPath: string | null;
  entries: BoardFileEntry[];
  fallbackNote?: string;
  error?: string;
}> {
  const sshUser = String(options.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(options.sshPort || 22);
  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    return { ok: false, currentPath: '/mnt/data', parentPath: '/mnt', entries: [], error: target.error };
  }

  const parsed = normalizeRemoteAbsPath(rawDir || '/mnt/data');
  if (!parsed.ok) {
    return {
      ok: false,
      currentPath: '/mnt/data',
      parentPath: '/mnt',
      entries: [],
      error: parsed.error,
    };
  }
  const requested = parsed.path;
  const quotedReq = shellSingleQuote(requested);

  const remoteCmd = [
    `REQ=${quotedReq}`,
    'CUR="$REQ"',
    'FALLBACK=""',
    'if [ ! -d "$CUR" ]; then',
    '  TRY="$CUR"',
    '  while [ "$TRY" != "/" ] && [ ! -d "$TRY" ]; do TRY=$(dirname "$TRY"); done',
    '  [ -d "$TRY" ] || TRY="/"',
    '  FALLBACK="Directory $REQ does not exist on board; showing $TRY"',
    '  CUR="$TRY"',
    'fi',
    'printf "__DUOS_CUR__\\t%s\\n" "$CUR"',
    '[ -n "$FALLBACK" ] && printf "__DUOS_NOTE__\\t%s\\n" "$FALLBACK"',
    'for entry in "$CUR"/* "$CUR"/.[!.]* "$CUR"/..?*; do',
    '  [ -L "$entry" ] || [ -e "$entry" ] || continue',
    '  base=$(basename "$entry")',
    '  meta=$(ls -ld -- "$entry" 2>/dev/null || true)',
    '  perm=$(printf "%s" "$meta" | awk \'{print $1}\')',
    '  mtime=$(printf "%s" "$meta" | awk \'{print $6" "$7" "$8}\')',
    '  if [ -L "$entry" ]; then',
    '    tgt=$(readlink -- "$entry" 2>/dev/null || true)',
    '    printf "L\\t0\\t%s\\t%s\\t%s\\t%s\\n" "$perm" "$mtime" "$tgt" "$base"',
    '  elif [ -d "$entry" ]; then',
    '    printf "D\\t0\\t%s\\t%s\\t\\t%s\\n" "$perm" "$mtime" "$base"',
    '  elif [ -f "$entry" ]; then',
    '    sz=$(wc -c < "$entry" 2>/dev/null | tr -d " " || echo 0)',
    '    printf "F\\t%s\\t%s\\t%s\\t\\t%s\\n" "$sz" "$perm" "$mtime" "$base"',
    '  fi',
    'done',
  ].join('\n');

  try {
    const { stdout } = await execFileAsync(
      'ssh',
      [...buildSshBaseArgs(target.port), `${sshUser}@${target.ip}`, remoteCmd],
      { timeout: 12_000, maxBuffer: 4 * 1024 * 1024 }
    );

    let currentPath = requested;
    let fallbackNote: string | undefined;
    const dirs: BoardFileEntry[] = [];
    const others: BoardFileEntry[] = [];

    for (const line of stdout.split(/\r?\n/)) {
      if (!line) continue;
      if (line.startsWith('__DUOS_CUR__\t')) {
        const cur = line.slice('__DUOS_CUR__\t'.length).trim() || '/';
        currentPath = path.posix.normalize(cur);
        continue;
      }
      if (line.startsWith('__DUOS_NOTE__\t')) {
        fallbackNote = line.slice('__DUOS_NOTE__\t'.length).trim();
        continue;
      }
      const parts = line.split('\t');
      if (parts.length < 6) continue;
      const [kind, rawSize, permissions, mtime, symlinkTarget, ...nameParts] = parts;
      const name = nameParts.join('\t');
      if (!name || name === '.' || name === '..' || name.includes('/')) continue;
      const fullPath = currentPath === '/' ? `/${name}` : `${currentPath}/${name}`;
      if (kind === 'D') {
        dirs.push({
          name,
          path: fullPath,
          type: 'dir',
          sizeBytes: 0,
          permissions: permissions || '',
          mtime: mtime || '',
        });
      } else if (kind === 'L') {
        others.push({
          name,
          path: fullPath,
          type: 'symlink',
          sizeBytes: 0,
          permissions: permissions || '',
          mtime: mtime || '',
          symlinkTarget: symlinkTarget || undefined,
        });
      } else if (kind === 'F') {
        others.push({
          name,
          path: fullPath,
          type: 'file',
          sizeBytes: Math.max(0, Number(rawSize) || 0),
          permissions: permissions || '',
          mtime: mtime || '',
        });
      }
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name));
    others.sort((a, b) => a.name.localeCompare(b.name));
    const parentPath = currentPath === '/' ? null : path.posix.dirname(currentPath);

    return {
      ok: true,
      currentPath,
      parentPath,
      entries: [...dirs, ...others],
      fallbackNote,
    };
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    return {
      ok: false,
      currentPath: requested,
      parentPath: requested === '/' ? null : path.posix.dirname(requested),
      entries: [],
      error: (e.stderr || e.message || 'Failed to browse directory on board').trim(),
    };
  }
}

export async function downloadBoardFile(
  rawBoardIp: string,
  rawFilePath: string,
  options: { sshUser?: string; sshPort?: number } = {}
): Promise<{
  ok: boolean;
  fileName: string;
  data?: Buffer;
  error?: string;
}> {
  const sshUser = String(options.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(options.sshPort || 22);
  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    return { ok: false, fileName: 'download', error: target.error };
  }

  const parsed = normalizeRemoteAbsPath(rawFilePath);
  if (!parsed.ok) {
    return { ok: false, fileName: 'download', error: parsed.error };
  }
  const safePath = parsed.path;
  const safeName =
    path.posix.basename(safePath).replace(/["\r\n\\]/g, '_') || 'download';
  const quotedPath = shellSingleQuote(safePath);

  const remoteCmd = [
    `F=${quotedPath}`,
    'if [ ! -f "$F" ]; then echo "__DUOS_ERR__:NOT_FILE" >&2; exit 3; fi',
    'exec cat -- "$F"',
  ].join('\n');

  try {
    const { stdout } = await execFileAsync(
      'ssh',
      [...buildSshBaseArgs(target.port), `${sshUser}@${target.ip}`, remoteCmd],
      {
        timeout: 30_000,
        maxBuffer: 64 * 1024 * 1024,
        encoding: 'buffer',
      }
    );
    return {
      ok: true,
      fileName: safeName,
      data: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout),
    };
  } catch (err) {
    const e = err as { stderr?: Buffer | string; message?: string };
    const stderrText = Buffer.isBuffer(e.stderr)
      ? e.stderr.toString('utf8')
      : String(e.stderr || '');
    const error = stderrText.includes('__DUOS_ERR__:NOT_FILE')
      ? `Target is not a readable regular file: ${safePath}`
      : (stderrText || e.message || 'Failed to download file from board').trim();
    return { ok: false, fileName: safeName, error };
  }
}

export async function deleteBoardFile(
  rawBoardIp: string,
  rawFilePath: string,
  options: { sshUser?: string; sshPort?: number } = {}
): Promise<{
  ok: boolean;
  deletedPath: string;
  error?: string;
}> {
  const sshUser = String(options.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(options.sshPort || 22);
  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    return { ok: false, deletedPath: '', error: target.error };
  }

  const parsed = normalizeRemoteAbsPath(rawFilePath);
  if (!parsed.ok) {
    return { ok: false, deletedPath: '', error: parsed.error };
  }
  const safePath = parsed.path;
  if (PROTECTED_REMOTE_PATHS.has(safePath)) {
    return { ok: false, deletedPath: safePath, error: `Refusing to delete protected path: ${safePath}` };
  }

  const quotedPath = shellSingleQuote(safePath);
  const remoteCmd = [
    `F=${quotedPath}`,
    'if [ -d "$F" ] && [ ! -L "$F" ]; then echo "__DUOS_ERR__:IS_DIR" >&2; exit 4; fi',
    'if [ ! -e "$F" ] && [ ! -L "$F" ]; then echo "__DUOS_ERR__:MISSING" >&2; exit 5; fi',
    'rm -f -- "$F"',
    'sync',
  ].join('\n');

  try {
    await execFileAsync(
      'ssh',
      [...buildSshBaseArgs(target.port), `${sshUser}@${target.ip}`, remoteCmd],
      { timeout: 10_000, maxBuffer: 256 * 1024 }
    );
    return { ok: true, deletedPath: safePath };
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    const stderrText = String(e.stderr || '');
    let error = (stderrText || e.message || 'Failed to delete file on board').trim();
    if (stderrText.includes('__DUOS_ERR__:IS_DIR')) {
      error = 'Only files and symlinks can be deleted here (directories are protected).';
    } else if (stderrText.includes('__DUOS_ERR__:MISSING')) {
      error = `File not found on board: ${safePath}`;
    }
    return { ok: false, deletedPath: safePath, error };
  }
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Buffer(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sanitizeZipEntryName(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = cleaned.split('/').filter((p) => p && p !== '.' && p !== '..');
  return parts.join('/');
}

function parseTarEntries(tarBuf: Buffer): Array<{ name: string; isDir: boolean; data: Buffer }> {
  const entries: Array<{ name: string; isDir: boolean; data: Buffer }> = [];
  let offset = 0;
  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    offset += 512;
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const rawPrefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const fullName = rawPrefix ? `${rawPrefix}/${rawName}` : rawName;
    const sizeOctal = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim();
    const size = sizeOctal ? parseInt(sizeOctal, 8) : 0;
    const typeFlag = String.fromCharCode(header[156] || 48);

    const safeSize = Number.isFinite(size) && size >= 0 ? size : 0;
    const data = tarBuf.subarray(offset, Math.min(tarBuf.length, offset + safeSize));
    offset += Math.ceil(safeSize / 512) * 512;

    if (typeFlag === '5' || typeFlag === '0' || typeFlag === '\0') {
      const cleanName = sanitizeZipEntryName(fullName);
      if (!cleanName) continue;
      if (typeFlag === '5') {
        entries.push({ name: cleanName.endsWith('/') ? cleanName : `${cleanName}/`, isDir: true, data: Buffer.alloc(0) });
      } else {
        entries.push({ name: cleanName, isDir: false, data: Buffer.from(data) });
      }
    }
  }
  return entries;
}

function buildZipBuffer(entries: Array<{ name: string; isDir: boolean; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.isDir ? Buffer.alloc(0) : entry.data;
    const compressed = entry.isDir ? Buffer.alloc(0) : zlib.deflateRawSync(uncompressed);
    const method = entry.isDir ? 0 : 8;
    const crc = entry.isDir ? 0 : crc32Buffer(uncompressed);

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4); // version needed
    localHdr.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHdr.writeUInt16LE(method, 8);
    localHdr.writeUInt16LE(0, 10); // mod time
    localHdr.writeUInt16LE(0x5421, 12); // mod date
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compressed.length, 18);
    localHdr.writeUInt32LE(uncompressed.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, compressed);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4); // version made by
    centralHdr.writeUInt16LE(20, 6); // version needed
    centralHdr.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHdr.writeUInt16LE(method, 10);
    centralHdr.writeUInt16LE(0, 12);
    centralHdr.writeUInt16LE(0x5421, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(compressed.length, 20);
    centralHdr.writeUInt32LE(uncompressed.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE(entry.isDir ? 0x10 : 0, 38);
    centralHdr.writeUInt32LE(localOffset, 42);

    centralParts.push(centralHdr, nameBuf);
    localOffset += localHdr.length + nameBuf.length + compressed.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

export async function downloadBoardFolderZip(
  rawBoardIp: string,
  rawFolderPath: string,
  options: { sshUser?: string; sshPort?: number } = {}
): Promise<{
  ok: boolean;
  fileName: string;
  data?: Buffer;
  error?: string;
}> {
  const sshUser = String(options.sshUser || 'root').replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
  const sshPort = Number(options.sshPort || 22);
  const target = validateBoardTarget(rawBoardIp, sshPort, { allowPrivateLan: true });
  if (!target.ok) {
    return { ok: false, fileName: 'folder.zip', error: target.error };
  }

  const parsed = normalizeRemoteAbsPath(rawFolderPath);
  if (!parsed.ok) {
    return { ok: false, fileName: 'folder.zip', error: parsed.error };
  }
  const safePath = parsed.path;
  if (safePath === '/') {
    return { ok: false, fileName: 'folder.zip', error: 'Refusing to archive root directory /.' };
  }

  const parentDir = path.posix.dirname(safePath);
  const folderName = path.posix.basename(safePath);
  const safeZipBase = folderName.replace(/["\r\n\\/]/g, '_') || 'folder';
  const quotedPath = shellSingleQuote(safePath);
  const quotedParent = shellSingleQuote(parentDir);
  const quotedBase = shellSingleQuote(folderName);

  const remoteCmd = [
    `D=${quotedPath}`,
    'if [ ! -d "$D" ]; then echo "__DUOS_ERR__:NOT_DIR" >&2; exit 3; fi',
    'if ! command -v tar >/dev/null 2>&1; then echo "__DUOS_ERR__:NO_TAR" >&2; exit 4; fi',
    `exec tar -cf - -C ${quotedParent} -- ${quotedBase}`,
  ].join('\n');

  try {
    const { stdout } = await execFileAsync(
      'ssh',
      [...buildSshBaseArgs(target.port), `${sshUser}@${target.ip}`, remoteCmd],
      {
        timeout: 60_000,
        maxBuffer: 128 * 1024 * 1024,
        encoding: 'buffer',
      }
    );
    const tarBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
    const entries = parseTarEntries(tarBuf);
    const zipBuf = buildZipBuffer(entries);
    return {
      ok: true,
      fileName: `${safeZipBase}.zip`,
      data: zipBuf,
    };
  } catch (err) {
    const e = err as { stderr?: Buffer | string; message?: string };
    const stderrText = Buffer.isBuffer(e.stderr)
      ? e.stderr.toString('utf8')
      : String(e.stderr || '');
    let error = (stderrText || e.message || 'Failed to archive folder from board').trim();
    if (stderrText.includes('__DUOS_ERR__:NOT_DIR')) {
      error = `Target is not a directory: ${safePath}`;
    } else if (stderrText.includes('__DUOS_ERR__:NO_TAR')) {
      error = 'tar utility is not available on the board.';
    }
    return { ok: false, fileName: `${safeZipBase}.zip`, error };
  }
}

