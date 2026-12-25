import { spawn, ChildProcess } from 'child_process';
import crypto from 'crypto';
import dgram from 'dgram';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { MediaStreamTrack, RTCPeerConnection, RtpPacket, useH264 } from 'werift';
import { validateBoardTarget } from './toolchain.ts';

const execFileAsync = promisify(execFile);

const ICE_GATHER_TIMEOUT_MS = 3000;
const INGEST_IDLE_GRACE_MS = 5000;
const MAX_FFMPEG_RESTARTS = 3;
const FFMPEG_RESTART_BASE_MS = 1200;

interface RtspIngest {
  rtspUrl: string;
  udp: dgram.Socket;
  udpPort: number;
  ffmpeg: ChildProcess | null;
  subscribers: Set<MediaStreamTrack>;
  idleTimer: NodeJS.Timeout | null;
  restartTimer: NodeJS.Timeout | null;
  restartCount: number;
  stopped: boolean;
  packetsReceived: number;
  lastPacketAt: number;
  transport: 'tcp' | 'udp';
  lastError?: string;
}

interface WebRtcViewerSession {
  id: string;
  rtspUrl: string;
  pc: RTCPeerConnection;
  track: MediaStreamTrack;
  ingest: RtspIngest;
  closed: boolean;
  createdAt: number;
}

const ingestsByUrl = new Map<string, RtspIngest>();
const sessionsById = new Map<string, WebRtcViewerSession>();

let cachedFfmpegAvailable: { ts: number; ok: boolean } | null = null;
let onLogCallback: ((level: 'INFO' | 'WARN' | 'ERROR', msg: string) => void) | null = null;

export function setWebRtcLogger(fn: (level: 'INFO' | 'WARN' | 'ERROR', msg: string) => void) {
  onLogCallback = fn;
}

function log(level: 'INFO' | 'WARN' | 'ERROR', msg: string) {
  if (onLogCallback) {
    onLogCallback(level, `[webrtc] ${msg}`);
  }
}

export async function isFfmpegAvailable(): Promise<boolean> {
  if (cachedFfmpegAvailable && Date.now() - cachedFfmpegAvailable.ts < 30_000) {
    return cachedFfmpegAvailable.ok;
  }
  const probeBin = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    await execFileAsync(probeBin, ['ffmpeg'], { timeout: 2000 });
    cachedFfmpegAvailable = { ts: Date.now(), ok: true };
    return true;
  } catch {
    cachedFfmpegAvailable = { ts: Date.now(), ok: false };
    return false;
  }
}

export function validateRtspUrl(
  rawUrl: string
): { ok: true; url: string; ip: string; port: number; path: string } | { ok: false; error: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'RTSP URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: `Invalid RTSP URL: "${trimmed}"` };
  }
  if (parsed.protocol !== 'rtsp:') {
    return { ok: false, error: 'Only rtsp:// URLs are supported.' };
  }
  const port = parsed.port ? Number(parsed.port) : 554;
  const hostCheck = validateBoardTarget(parsed.hostname, port, { allowPrivateLan: true });
  if (!hostCheck.ok) {
    return { ok: false, error: hostCheck.error };
  }
  const safePath =
    '/' + (parsed.pathname || '/live').replace(/^\/+/, '').replace(/[^a-zA-Z0-9._\-/]/g, '');
  const cleanSearch = parsed.search ? parsed.search.replace(/[\r\n\0]/g, '') : '';
  const url = `rtsp://${hostCheck.ip}:${hostCheck.port}${safePath}${cleanSearch}`;
  return { ok: true, url, ip: hostCheck.ip, port: hostCheck.port, path: safePath };
}

function killProcessGracefully(proc: ChildProcess | null) {
  if (!proc || proc.killed || proc.exitCode !== null) return;
  try {
    proc.kill('SIGTERM');
  } catch {
    return;
  }
  const forceKill = setTimeout(() => {
    try {
      if (proc.exitCode === null) proc.kill('SIGKILL');
    } catch {
      // already exited
    }
  }, 1500);
  forceKill.unref();
}

function startFfmpegForIngest(ingest: RtspIngest) {
  if (ingest.stopped) return;

  const args = [
    '-hide_banner',
    '-loglevel', 'warning',
    '-rtsp_transport', ingest.transport,
    '-fflags', '+nobuffer+discardcorrupt',
    '-flags', 'low_delay',
    '-analyzeduration', '500000',
    '-probesize', '500000',
    '-i', ingest.rtspUrl,
    '-an',
    '-c:v', 'copy',
    '-bsf:v', 'dump_extra=freq=keyframe',
    '-payload_type', '96',
    '-pkt_size', '1200',
    '-f', 'rtp',
    `rtp://127.0.0.1:${ingest.udpPort}?pkt_size=1200`,
  ];

  log(
    'INFO',
    `Starting FFmpeg H.264 passthrough (${ingest.transport.toUpperCase()}) for ${ingest.rtspUrl} -> 127.0.0.1:${ingest.udpPort}`
  );
  const proc = spawn('ffmpeg', args, { shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
  ingest.ffmpeg = proc;

  proc.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8').trim();
    if (!text) return;
    const firstLine = text.split(/\r?\n/)[0];
    ingest.lastError = firstLine;
    if (/error|failed|refused|timed out|invalid|unrecognized|not found|unsupported/i.test(text)) {
      log('WARN', `ffmpeg(${ingest.rtspUrl}): ${firstLine}`);
    }
  });

  proc.on('error', (err) => {
    ingest.lastError = err.message;
    log('ERROR', `ffmpeg spawn error for ${ingest.rtspUrl}: ${err.message}`);
  });

  proc.on('close', (code, signal) => {
    if (ingest.ffmpeg === proc) {
      ingest.ffmpeg = null;
    }
    if (ingest.stopped) return;

    log(
      'WARN',
      `ffmpeg exited for ${ingest.rtspUrl} (transport=${ingest.transport}, code=${code}, signal=${signal}, packets=${ingest.packetsReceived}${ingest.lastError ? `, err="${ingest.lastError}"` : ''})`
    );

    // If TCP yielded zero packets, try UDP once for embedded RTSP servers that prefer UDP
    if (ingest.subscribers.size > 0 && ingest.restartCount < MAX_FFMPEG_RESTARTS) {
      if (ingest.packetsReceived === 0 && ingest.transport === 'tcp') {
        ingest.transport = 'udp';
      }
      const delayMs = FFMPEG_RESTART_BASE_MS * Math.pow(2, ingest.restartCount);
      ingest.restartCount += 1;
      log(
        'INFO',
        `Restarting ffmpeg (${ingest.transport.toUpperCase()}) for ${ingest.rtspUrl} in ${delayMs}ms (attempt ${ingest.restartCount}/${MAX_FFMPEG_RESTARTS})`
      );
      ingest.restartTimer = setTimeout(() => {
        ingest.restartTimer = null;
        if (!ingest.stopped && ingest.subscribers.size > 0) {
          startFfmpegForIngest(ingest);
        }
      }, delayMs);
    }
  });
}

function destroyIngest(ingest: RtspIngest) {
  if (ingest.stopped) return;
  ingest.stopped = true;
  if (ingest.idleTimer) {
    clearTimeout(ingest.idleTimer);
    ingest.idleTimer = null;
  }
  if (ingest.restartTimer) {
    clearTimeout(ingest.restartTimer);
    ingest.restartTimer = null;
  }
  ingestsByUrl.delete(ingest.rtspUrl);
  killProcessGracefully(ingest.ffmpeg);
  ingest.ffmpeg = null;
  try {
    ingest.udp.close();
  } catch {
    // already closed
  }
  log('INFO', `Stopped RTSP ingest for ${ingest.rtspUrl} (packets=${ingest.packetsReceived})`);
}

async function getOrCreateIngest(rtspUrl: string): Promise<RtspIngest> {
  const existing = ingestsByUrl.get(rtspUrl);
  if (existing && !existing.stopped) {
    if (existing.idleTimer) {
      clearTimeout(existing.idleTimer);
      existing.idleTimer = null;
    }
    if (!existing.ffmpeg && !existing.restartTimer) {
      existing.restartCount = 0;
      startFfmpegForIngest(existing);
    }
    return existing;
  }

  const udp = dgram.createSocket('udp4');
  await new Promise<void>((resolve, reject) => {
    udp.once('error', reject);
    udp.bind(0, '127.0.0.1', () => {
      udp.removeListener('error', reject);
      resolve();
    });
  });

  const addr = udp.address();
  const udpPort = typeof addr === 'object' && addr ? addr.port : 0;
  if (!udpPort) {
    udp.close();
    throw new Error('Failed to bind local UDP port for RTP ingest.');
  }

  const ingest: RtspIngest = {
    rtspUrl,
    udp,
    udpPort,
    ffmpeg: null,
    subscribers: new Set(),
    idleTimer: null,
    restartTimer: null,
    restartCount: 0,
    stopped: false,
    packetsReceived: 0,
    lastPacketAt: 0,
    transport: 'tcp',
  };

  udp.on('message', (msg) => {
    if (ingest.stopped || ingest.subscribers.size === 0) return;
    let packet: RtpPacket;
    try {
      packet = RtpPacket.deSerialize(msg);
    } catch {
      return;
    }
    if (ingest.packetsReceived === 0) {
      ingest.restartCount = 0;
      log('INFO', `First RTP packet received from ${rtspUrl} (pt=${packet.header.payloadType}, len=${msg.length})`);
    }
    ingest.packetsReceived += 1;
    ingest.lastPacketAt = Date.now();

    for (const track of ingest.subscribers) {
      if (track.stopped) continue;
      try {
        track.writeRtp(packet);
      } catch {
        // Ignore transient write errors when a peer is closing
      }
    }
  });

  udp.on('error', (err) => {
    if (!ingest.stopped) {
      log('WARN', `UDP ingest socket error for ${rtspUrl}: ${err.message}`);
    }
  });

  ingestsByUrl.set(rtspUrl, ingest);
  startFfmpegForIngest(ingest);
  return ingest;
}

function closeSession(sessionId: string) {
  const session = sessionsById.get(sessionId);
  if (!session || session.closed) return;
  session.closed = true;
  sessionsById.delete(sessionId);

  session.ingest.subscribers.delete(session.track);
  try {
    session.track.stop();
  } catch {
    // ignore
  }
  try {
    session.pc.close();
  } catch {
    // ignore
  }

  if (session.ingest.subscribers.size === 0 && !session.ingest.idleTimer) {
    session.ingest.idleTimer = setTimeout(() => {
      if (session.ingest.subscribers.size === 0) {
        destroyIngest(session.ingest);
      }
    }, INGEST_IDLE_GRACE_MS);
    session.ingest.idleTimer.unref();
  }
  log('INFO', `Closed WebRTC session ${sessionId} (remaining viewers=${session.ingest.subscribers.size})`);
}

async function waitForIceGatheringComplete(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sub.unSubscribe();
      resolve();
    };
    const sub = pc.iceGatheringStateChange.subscribe((state) => {
      if (state === 'complete') finish();
    });
    const timer = setTimeout(finish, timeoutMs);
  });
}

export async function createWebRtcAnswer(params: {
  rtspUrl: string;
  sdp: string;
  type?: 'offer';
  previousSessionId?: string;
}): Promise<{ sessionId: string; sdp: string; type: 'answer'; rtspUrl: string }> {
  if (params.previousSessionId) {
    closeSession(params.previousSessionId);
  }

  const valid = validateRtspUrl(params.rtspUrl);
  if (!valid.ok) {
    throw new Error(valid.error);
  }

  const hasFfmpeg = await isFfmpegAvailable();
  if (!hasFfmpeg) {
    throw new Error(
      'FFmpeg is not installed on the host PATH. Install FFmpeg to enable live WebRTC RTSP bridging.'
    );
  }

  if (!params.sdp || typeof params.sdp !== 'string' || !params.sdp.includes('m=video')) {
    throw new Error('Invalid WebRTC SDP offer (missing video media section).');
  }

  const ingest = await getOrCreateIngest(valid.url);

  const pc = new RTCPeerConnection({
    codecs: {
      video: [
        useH264({
          parameters: 'profile-level-id=42e01f;packetization-mode=1;level-asymmetry-allowed=1',
        }),
        useH264({
          parameters: 'profile-level-id=42001f;packetization-mode=1;level-asymmetry-allowed=1',
        }),
        useH264({
          parameters: 'profile-level-id=4d001f;packetization-mode=1;level-asymmetry-allowed=1',
        }),
        useH264({
          parameters: 'profile-level-id=64001f;packetization-mode=1;level-asymmetry-allowed=1',
        }),
      ],
    },
    iceServers: [],
    // Required so localhost browsers can establish ICE over UDP loopback even with mDNS candidates
    iceAdditionalHostAddresses: ['127.0.0.1'],
  });

  const track = new MediaStreamTrack({ kind: 'video' });
  const sessionId = crypto.randomBytes(12).toString('hex');

  try {
    await pc.setRemoteDescription({ type: 'offer', sdp: params.sdp });

    const videoTransceiver = pc.getTransceivers().find((t) => t.kind === 'video');
    if (!videoTransceiver) {
      throw new Error('No video transceiver found in WebRTC SDP offer.');
    }
    videoTransceiver.direction = 'sendonly';
    await videoTransceiver.sender.replaceTrack(track);

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIceGatheringComplete(pc, ICE_GATHER_TIMEOUT_MS);

    const finalSdp = pc.localDescription?.sdp || answer.sdp;
    if (!finalSdp || !finalSdp.includes('H264')) {
      throw new Error(
        'Browser did not negotiate H.264 codec for WebRTC video. Use a Chromium/Firefox/Edge browser with H.264 support.'
      );
    }

    const session: WebRtcViewerSession = {
      id: sessionId,
      rtspUrl: valid.url,
      pc,
      track,
      ingest,
      closed: false,
      createdAt: Date.now(),
    };

    sessionsById.set(sessionId, session);
    ingest.subscribers.add(track);

    pc.connectionStateChange.subscribe((state) => {
      log('INFO', `Session ${sessionId} connectionState=${state} (packets=${ingest.packetsReceived})`);
      if (state === 'closed' || state === 'failed') {
        closeSession(sessionId);
      }
    });

    pc.iceConnectionStateChange.subscribe((state) => {
      log('INFO', `Session ${sessionId} iceConnectionState=${state}`);
    });

    log('INFO', `Created WebRTC session ${sessionId} for ${valid.url} (viewers=${ingest.subscribers.size})`);
    return {
      sessionId,
      sdp: finalSdp,
      type: 'answer',
      rtspUrl: valid.url,
    };
  } catch (err) {
    try {
      track.stop();
    } catch {
      // ignore
    }
    try {
      pc.close();
    } catch {
      // ignore
    }
    if (ingest.subscribers.size === 0 && !ingest.idleTimer) {
      ingest.idleTimer = setTimeout(() => {
        if (ingest.subscribers.size === 0) destroyIngest(ingest);
      }, INGEST_IDLE_GRACE_MS);
      ingest.idleTimer.unref();
    }
    throw err;
  }
}

export function stopWebRtcSession(sessionId: string): boolean {
  if (!sessionId || !sessionsById.has(sessionId)) return false;
  closeSession(sessionId);
  return true;
}

export function getWebRtcStats() {
  return {
    activeSessions: sessionsById.size,
    activeIngests: ingestsByUrl.size,
    ingests: Array.from(ingestsByUrl.values()).map((i) => ({
      rtspUrl: i.rtspUrl,
      transport: i.transport,
      viewers: i.subscribers.size,
      packetsReceived: i.packetsReceived,
      lastPacketAgeMs: i.lastPacketAt ? Date.now() - i.lastPacketAt : null,
      lastError: i.lastError,
    })),
  };
}

export function closeAllWebRtcSessions() {
  for (const id of Array.from(sessionsById.keys())) {
    closeSession(id);
  }
  for (const ingest of Array.from(ingestsByUrl.values())) {
    destroyIngest(ingest);
  }
}
