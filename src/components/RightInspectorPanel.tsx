import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CameraOffRegular,
  CameraRegular,
  DeleteRegular,
  DismissRegular,
  FolderOpenRegular,
  FullScreenMaximizeRegular,
  LiveRegular,
  OptionsRegular,
  StopRegular,
  WarningRegular,
} from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';
import { getPinsForPeripheral, PIN_BY_ID } from '../shared/pinout.ts';
import { OsdDesignerModal } from './OsdDesignerModal.tsx';
import { ClassLabelsEditor } from './ClassLabelsEditor.tsx';
import { RemoteModelBrowserModal } from './RemoteModelBrowserModal.tsx';
import { parseResPair } from '../shared/drc.ts';
import { LiveDetectionsPacket, OsdLayer } from '../shared/types.ts';
import { DEFAULT_OSD_LAYERS, formatOsdLabel, resolveHudCoords } from '../shared/osdDefaults.ts';
import {
  buildOsdBitmapRuns,
  clampOsdFontScale,
  clampOsdThickness,
  getOsdBitmapTextSize,
  getOsdBracketArm,
} from '../shared/osdFont.ts';
import { Paintbrush } from 'lucide-react';

const DEFAULT_PANEL_WIDTH = 320;
const MIN_PANEL_WIDTH = 280;
const MAX_PANEL_WIDTH = 640;

export function RightInspectorPanel() {
  const rightTab = useStudioStore((s) => s.rightTab);
  const setRightTab = useStudioStore((s) => s.setRightTab);
  const selectNode = useStudioStore((s) => s.selectNode);

  const [panelWidth, setPanelWidth] = useState(DEFAULT_PANEL_WIDTH);
  const [isResizing, setIsResizing] = useState(false);
  const dragStartRef = useRef<{ x: number; width: number } | null>(null);

  const handleResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      dragStartRef.current = { x: e.clientX, width: panelWidth };
      setIsResizing(true);
    },
    [panelWidth]
  );

  useEffect(() => {
    if (!isResizing) return;
    let rafId: number | null = null;
    let latestX = dragStartRef.current?.x ?? 0;

    const onMove = (e: MouseEvent) => {
      if (!dragStartRef.current) return;
      latestX = e.clientX;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!dragStartRef.current) return;
        const delta = dragStartRef.current.x - latestX;
        const next = Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, dragStartRef.current.width + delta));
        setPanelWidth(next);
      });
    };
    const onUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      dragStartRef.current = null;
      setIsResizing(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isResizing]);

  return (
    <aside
      style={{ width: panelWidth }}
      className="relative shrink-0 bg-white border-l border-slate-200 flex flex-col h-full overflow-hidden"
    >
      {/* Drag-resize handle on left border */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize right inspector panel"
        title="Drag left/right to resize panel (double-click to reset)"
        onMouseDown={handleResizeStart}
        onDoubleClick={() => setPanelWidth(DEFAULT_PANEL_WIDTH)}
        className={`absolute left-0 top-0 bottom-0 w-1.5 -translate-x-1/2 z-30 cursor-col-resize transition-colors hover:bg-[#107C41]/60 ${
          isResizing ? 'bg-[#107C41]' : 'bg-transparent'
        }`}
      />
      {/* Tabs matching mockup */}
      <div className="h-10 shrink-0 px-2 border-b border-slate-200 bg-white flex items-center justify-between gap-1">
        <div className="flex items-center gap-1 flex-1 min-w-0">
          <button
            type="button"
            onClick={() => setRightTab('preview')}
            className={`flex-1 h-7 px-2 rounded-md flex items-center justify-center gap-1.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
              rightTab === 'preview'
                ? 'bg-[#F1F5F9] text-[#0F172A] font-semibold border border-slate-200'
                : 'text-slate-500 hover:text-slate-900 border border-transparent'
            }`}
          >
            <CameraRegular className="w-3.5 h-3.5" />
            <span>Camera Preview</span>
          </button>
          <button
            type="button"
            onClick={() => setRightTab('properties')}
            className={`flex-1 h-7 px-2 rounded-md flex items-center justify-center gap-1.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
              rightTab === 'properties'
                ? 'bg-[#F1F5F9] text-[#0F172A] font-semibold border border-slate-200'
                : 'text-slate-500 hover:text-slate-900 border border-transparent'
            }`}
          >
            <OptionsRegular className="w-3.5 h-3.5" />
            <span>Node Properties</span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            selectNode(null);
            setRightTab('preview');
          }}
          title="Close inspector selection"
          className="p-1 text-slate-400 hover:text-slate-700 shrink-0"
        >
          <DismissRegular className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {rightTab === 'preview' ? <CameraPreviewTab /> : <NodePropertiesTab />}
      </div>
    </aside>
  );
}

function CameraPreviewTab() {
  const project = useStudioStore((s) => s.project);
  const nodes = useStudioStore((s) => s.nodes);
  const telemetry = useStudioStore((s) => s.telemetry);
  const boardStatus = useStudioStore((s) => s.boardStatus);
  const liveDetections = useStudioStore((s) => s.liveDetections);
  const updateNodeConfig = useStudioStore((s) => s.updateNodeConfig);
  const sendLiveConfig = useStudioStore((s) => s.sendLiveConfig);
  const connectMqttBridge = useStudioStore((s) => s.connectMqttBridge);
  const pushConsoleLog = useStudioStore((s) => s.pushConsoleLog);

  const liveCfgTimerRef = useRef<number | null>(null);
  const scheduleLiveConfig = useCallback(
    (patch: {
      conf?: number;
      iou?: number;
      osd_mode?: 'direct_yuv' | 'mqtt_only';
      show_bbox?: boolean;
      show_labels?: boolean;
      show_hud?: boolean;
    }) => {
      if (liveCfgTimerRef.current !== null) {
        window.clearTimeout(liveCfgTimerRef.current);
      }
      liveCfgTimerRef.current = window.setTimeout(() => {
        liveCfgTimerRef.current = null;
        void sendLiveConfig(patch);
      }, 120);
    },
    [sendLiveConfig]
  );

  useEffect(() => {
    return () => {
      if (liveCfgTimerRef.current !== null) {
        window.clearTimeout(liveCfgTimerRef.current);
      }
    };
  }, []);

  const rtspNode = useMemo(() => nodes.find((n) => n.data.typeId === 'rtsp_server'), [nodes]);
  const nmsNode = useMemo(() => nodes.find((n) => n.data.typeId === 'nms_postproc'), [nodes]);
  const tpuNode = useMemo(
    () =>
      nodes.find(
        (n) =>
          n.data.typeId === 'tpu_model' ||
          n.data.typeId === 'yolov8_detector' ||
          n.data.typeId === 'scrfd_detector'
      ),
    [nodes]
  );
  const osdNode = useMemo(() => nodes.find((n) => n.data.typeId === 'osd_overlay'), [nodes]);

  const targetThresholdNode = nmsNode ?? tpuNode;
  const confidencePct = Math.round(Number(targetThresholdNode?.data.config.confidence ?? 0.65) * 100);
  const iouPct = Math.round(Number(targetThresholdNode?.data.config.iouThreshold ?? 0.45) * 100);
  const showBbox = osdNode
    ? osdNode.data.config.showBbox !== false && osdNode.data.config.drawBoxes !== false
    : false;
  const showFpsHud = osdNode
    ? osdNode.data.config.showFpsHud !== false && osdNode.data.config.drawFps !== false
    : false;

  const defaultRtspUrl = useMemo(() => {
    const port = Number(rtspNode?.data.config.rtspPort ?? 554);
    const streamPath = String(rtspNode?.data.config.rtspPath ?? '/live');
    const normalizedPath = streamPath.startsWith('/') ? streamPath : `/${streamPath}`;
    return `rtsp://${project.boardIp}:${port}${normalizedPath}`;
  }, [rtspNode, project.boardIp]);

  const [rtspUrl, setRtspUrl] = useState(defaultRtspUrl);
  const [rtspState, setRtspState] = useState<'idle' | 'connecting' | 'live' | 'reconnecting' | 'offline'>('idle');
  const [rtspDetail, setRtspDetail] = useState<string>('');
  const [hasVideoFrame, setHasVideoFrame] = useState(false);
  const [liveFps, setLiveFps] = useState<number | null>(null);
  const [liveRes, setLiveRes] = useState<string>('');
  const [isExpanded, setIsExpanded] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const expandedVideoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const expandedOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const wantConnectedRef = useRef(false);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const activeUrlRef = useRef(defaultRtspUrl);
  const frameStatsRef = useRef<{ count: number; lastTs: number; handle: number | null }>({
    count: 0,
    lastTs: 0,
    handle: null,
  });

  const stopWebRtcLocal = useCallback((notifyServer: boolean) => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    const prevSession = sessionIdRef.current;
    sessionIdRef.current = null;

    if (pcRef.current) {
      try {
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.ontrack = null;
        pcRef.current.close();
      } catch {
        // ignore
      }
      pcRef.current = null;
    }
    mediaStreamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (expandedVideoRef.current) {
      expandedVideoRef.current.srcObject = null;
    }
    setHasVideoFrame(false);
    setLiveFps(null);
    setLiveRes('');

    if (notifyServer && prevSession) {
      fetch('/api/stream/webrtc/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: prevSession }),
      }).catch(() => {});
    }
  }, []);

  const handleDisconnectRtsp = useCallback(() => {
    wantConnectedRef.current = false;
    retryCountRef.current = 0;
    stopWebRtcLocal(true);
    setRtspState('idle');
    setRtspDetail('');
    setIsExpanded(false);
  }, [stopWebRtcLocal]);

  useEffect(() => {
    setRtspUrl(defaultRtspUrl);
  }, [defaultRtspUrl]);

  useEffect(() => {
    if (isExpanded && expandedVideoRef.current && mediaStreamRef.current) {
      expandedVideoRef.current.srcObject = mediaStreamRef.current;
      expandedVideoRef.current.play().catch(() => {});
    }
  }, [isExpanded]);

  const effectiveOsdMode: 'direct_yuv' | 'mqtt_only' =
    osdNode?.data.config.osdMode === 'mqtt_only' || telemetry.liveOsdMode === 'mqtt_only'
      ? 'mqtt_only'
      : 'direct_yuv';

  const drawMqttOverlay = useCallback(
    (
      canvas: HTMLCanvasElement | null,
      video: HTMLVideoElement | null,
      pkt: LiveDetectionsPacket | null
    ) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const rect = canvas.getBoundingClientRect();
      const cw = Math.max(1, Math.round(rect.width));
      const ch = Math.max(1, Math.round(rect.height));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      ctx.clearRect(0, 0, cw, ch);

      if (effectiveOsdMode !== 'mqtt_only' || !pkt || Date.now() - pkt.ts > 1500) {
        return;
      }

      const srcW = Math.max(1, pkt.srcW || video?.videoWidth || 1920);
      const srcH = Math.max(1, pkt.srcH || video?.videoHeight || 1080);

      // Compute object-contain display rectangle inside canvas
      const srcAspect = srcW / srcH;
      const dstAspect = cw / ch;
      let drawW = cw;
      let drawH = ch;
      let offX = 0;
      let offY = 0;
      if (srcAspect > dstAspect) {
        drawH = cw / srcAspect;
        offY = (ch - drawH) / 2;
      } else {
        drawW = ch * srcAspect;
        offX = (cw - drawW) / 2;
      }
      const scaleX = drawW / srcW;
      const scaleY = drawH / srcH;

      const layers = (osdNode?.data.config.osdLayers as OsdLayer[] | undefined) ?? DEFAULT_OSD_LAYERS;
      const boxLayer = layers.find((l) => l.type === 'boxes' && l.visible !== false);
      const color = boxLayer?.color || '#00FF88';
      const boxStyle = boxLayer?.boxStyle || 'brackets';
      const showLbl = boxLayer?.showLabel !== false && osdNode?.data.config.drawLabels !== false;
      const showLblBg = boxLayer?.showLabelBg !== false;
      const lblBgColor = boxLayer?.labelBgColor || '#000000';
      const fontScale = clampOsdFontScale(boxLayer?.fontSize, 3);
      const thick = clampOsdThickness(boxLayer?.thickness, 5);
      const padX = Math.max(0, Math.min(100, Math.round(Number(boxLayer?.labelPadX ?? fontScale))));
      const padY = Math.max(0, Math.min(100, Math.round(Number(boxLayer?.labelPadY ?? fontScale))));
      const offLblX = Math.max(-500, Math.min(500, Math.round(Number(boxLayer?.labelOffsetX ?? 0))));
      const offLblY = Math.max(-500, Math.min(500, Math.round(Number(boxLayer?.labelOffsetY ?? 0))));
      const matchBoxW = boxLayer?.labelWidthMode === 'match_box';

      const drawInwardBorder = (bx: number, by: number, bw: number, bh: number, bt: number) => {
        const tx = Math.max(1, bt * scaleX);
        const ty = Math.max(1, bt * scaleY);
        ctx.fillStyle = color;
        ctx.fillRect(bx, by, bw, ty);
        ctx.fillRect(bx, by + bh - ty, bw, ty);
        ctx.fillRect(bx, by, tx, bh);
        ctx.fillRect(bx + bw - tx, by, tx, bh);
      };

      const drawBitmapText = (txt: string, ox: number, oy: number, s: number, fill: string) => {
        ctx.fillStyle = fill;
        const runs = buildOsdBitmapRuns(txt, 0, 0, s);
        for (const r of runs) {
          ctx.fillRect(ox + r.x * scaleX, oy + r.y * scaleY, Math.max(1, r.w * scaleX), Math.max(1, r.h * scaleY));
        }
      };

      if (showBbox) {
        for (const box of pkt.boxes) {
          const x = offX + box.x * scaleX;
          const y = offY + box.y * scaleY;
          const w = box.w * scaleX;
          const h = box.h * scaleY;
          if (boxStyle === 'filled') {
            ctx.fillStyle = `${color}28`;
            ctx.fillRect(x, y, w, h);
            drawInwardBorder(x, y, w, h, thick);
          } else if (boxStyle === 'rect') {
            drawInwardBorder(x, y, w, h, thick);
          } else {
            const armSrc = getOsdBracketArm(box.w, box.h);
            const armX = armSrc * scaleX;
            const armY = armSrc * scaleY;
            const tx = Math.max(1, Math.min(thick, armSrc) * scaleX);
            const ty = Math.max(1, Math.min(thick, armSrc) * scaleY);
            ctx.fillStyle = color;
            ctx.fillRect(x, y, armX, ty);
            ctx.fillRect(x, y, tx, armY);
            ctx.fillRect(x + w - armX, y, armX, ty);
            ctx.fillRect(x + w - tx, y, tx, armY);
            ctx.fillRect(x, y + h - ty, armX, ty);
            ctx.fillRect(x, y + h - armY, tx, armY);
            ctx.fillRect(x + w - armX, y + h - ty, armX, ty);
            ctx.fillRect(x + w - tx, y + h - armY, tx, armY);
          }
          if (showLbl) {
            const text = formatOsdLabel(boxLayer?.labelExpr, {
              label: box.label || 'face',
              score: box.score,
              classId: box.id ?? 0,
              idx: pkt.boxes.indexOf(box),
              x: box.x,
              y: box.y,
              w: box.w,
              h: box.h,
            });
            const tSize = getOsdBitmapTextSize(text, fontScale);
            const fitBgW = tSize.w + padX * 2;
            const bgWSrc = matchBoxW ? Math.max(fitBgW, box.w) : fitBgW;
            const bgHSrc = tSize.h + padY * 2;
            const lxSrc = Math.max(0, box.x + offLblX);
            let lySrc = box.y - bgHSrc - 4 + offLblY;
            if (lySrc < 4) lySrc = box.y + 6;
            const lx = offX + lxSrc * scaleX;
            const ly = offY + lySrc * scaleY;
            if (showLblBg && bgWSrc > 0 && bgHSrc > 0) {
              ctx.fillStyle = lblBgColor;
              ctx.fillRect(lx, ly, bgWSrc * scaleX, bgHSrc * scaleY);
            }
            drawBitmapText(text, lx + padX * scaleX, ly + padY * scaleY, fontScale, color);
          }
        }
      }
      const fpsLayer = layers.find((l) => l.type === 'fps');
      const shouldDrawFps = fpsLayer ? fpsLayer.visible !== false : showFpsHud;
      if (shouldDrawFps) {
        const hud = `FPS:${pkt.fps || liveFps || 0} DET:${pkt.boxes.length}`;
        const hudScale = clampOsdFontScale(fpsLayer?.fontSize, 2);
        const hudPadX = Math.max(0, Math.min(100, Math.round(Number(fpsLayer?.labelPadX ?? 2))));
        const hudPadY = Math.max(0, Math.min(100, Math.round(Number(fpsLayer?.labelPadY ?? 2))));
        const hSize = getOsdBitmapTextSize(hud, hudScale);
        const hwSrc = hSize.w + hudPadX * 2;
        const hhSrc = hSize.h + hudPadY * 2;
        const hudPosSrc = fpsLayer
          ? resolveHudCoords(fpsLayer, srcW, srcH, hwSrc, hhSrc, 16)
          : { x: 16, y: 16 };
        const hx = offX + hudPosSrc.x * scaleX;
        const hy = offY + hudPosSrc.y * scaleY;
        if (!fpsLayer || fpsLayer.showLabelBg !== false) {
          ctx.fillStyle = fpsLayer?.labelBgColor || 'rgba(15,23,42,0.75)';
          ctx.fillRect(hx, hy, hwSrc * scaleX, hhSrc * scaleY);
        }
        drawBitmapText(hud, hx + hudPadX * scaleX, hy + hudPadY * scaleY, hudScale, fpsLayer?.color || '#34D399');
      }
    },
    [effectiveOsdMode, liveFps, osdNode, showBbox, showFpsHud]
  );

  useEffect(() => {
    drawMqttOverlay(overlayCanvasRef.current, videoRef.current, liveDetections);
    if (isExpanded) {
      drawMqttOverlay(expandedOverlayCanvasRef.current, expandedVideoRef.current, liveDetections);
    }
    if (!liveDetections || effectiveOsdMode !== 'mqtt_only') return;
    const clearTimer = window.setTimeout(() => {
      drawMqttOverlay(overlayCanvasRef.current, videoRef.current, liveDetections);
      if (isExpanded) {
        drawMqttOverlay(expandedOverlayCanvasRef.current, expandedVideoRef.current, liveDetections);
      }
    }, 1600);
    return () => window.clearTimeout(clearTimer);
  }, [liveDetections, effectiveOsdMode, isExpanded, drawMqttOverlay]);

  // Measure real decoded FPS from the active <video> element
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hasVideoFrame) {
      setLiveFps(null);
      return;
    }
    const stats = frameStatsRef.current;
    stats.count = 0;
    stats.lastTs = performance.now();
    let cancelled = false;

    const rVfc = (
      video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: (now: number) => void) => number;
        cancelVideoFrameCallback?: (id: number) => void;
      }
    ).requestVideoFrameCallback;
    const cVfc = (
      video as HTMLVideoElement & {
        cancelVideoFrameCallback?: (id: number) => void;
      }
    ).cancelVideoFrameCallback;

    if (typeof rVfc === 'function') {
      const tick = (now: number) => {
        if (cancelled) return;
        stats.count += 1;
        const elapsed = now - stats.lastTs;
        if (elapsed >= 1000) {
          setLiveFps(Math.round((stats.count * 1000) / elapsed));
          stats.count = 0;
          stats.lastTs = now;
        }
        if (video.videoWidth > 0 && video.videoHeight > 0) {
          setLiveRes(`${video.videoWidth}x${video.videoHeight}`);
        }
        stats.handle = rVfc.call(video, tick);
      };
      stats.handle = rVfc.call(video, tick);
      return () => {
        cancelled = true;
        if (stats.handle !== null && typeof cVfc === 'function') {
          cVfc.call(video, stats.handle);
        }
        stats.handle = null;
      };
    }

    const intervalId = window.setInterval(() => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setLiveRes(`${video.videoWidth}x${video.videoHeight}`);
      }
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [hasVideoFrame]);

  useEffect(() => {
    const onUnload = () => {
      if (sessionIdRef.current) {
        navigator.sendBeacon?.(
          '/api/stream/webrtc/stop',
          new Blob([JSON.stringify({ sessionId: sessionIdRef.current })], {
            type: 'application/json',
          })
        );
      }
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      wantConnectedRef.current = false;
      stopWebRtcLocal(true);
    };
  }, [stopWebRtcLocal]);

  const startWebRtcSession = useCallback(
    async (targetUrl: string, isRetry: boolean) => {
      const prevSession = sessionIdRef.current;
      stopWebRtcLocal(false);

      let hostIp = project.boardIp;
      let port = Number(rtspNode?.data.config.rtspPort ?? 554);
      let streamPath = String(rtspNode?.data.config.rtspPath ?? '/live');
      try {
        const parsed = new URL(targetUrl);
        if (parsed.protocol !== 'rtsp:') {
          throw new Error('URL must start with rtsp://');
        }
        if (parsed.hostname) hostIp = parsed.hostname;
        if (parsed.port) port = Number(parsed.port);
        if (parsed.pathname && parsed.pathname !== '/') streamPath = parsed.pathname;
      } catch (err) {
        wantConnectedRef.current = false;
        setRtspState('offline');
        setRtspDetail((err as Error).message || 'Invalid RTSP URL');
        pushConsoleLog({
          id: `rtsp-${Date.now()}-badurl`,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          channel: 'build',
          level: 'ERROR',
          text: `Invalid RTSP URL: "${targetUrl}"`,
        });
        return;
      }

      setRtspState(isRetry ? 'reconnecting' : 'connecting');
      setRtspDetail(isRetry ? 'Reconnecting WebRTC stream...' : 'Probing RTSP endpoint...');

      if (!isRetry) {
        pushConsoleLog({
          id: `rtsp-${Date.now()}-req`,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          channel: 'build',
          level: 'INFO',
          text: `Connecting WebRTC bridge to ${targetUrl}...`,
        });
      }

      try {
        // Fast probe for real RTSP reachability and codec validation
        const probeRes = await fetch(
          `/api/stream/status?ip=${encodeURIComponent(hostIp)}&port=${encodeURIComponent(String(port))}&path=${encodeURIComponent(streamPath)}`
        );
        const probeData = (await probeRes.json()) as {
          reachable?: boolean;
          latencyMs?: number;
          ffprobeAvailable?: boolean;
          streamVerified?: boolean;
          codec?: string;
          resolution?: string;
          error?: string;
        };

        if (!wantConnectedRef.current) return;

        if (!probeData.reachable) {
          throw new Error(probeData.error || `Board unreachable at ${hostIp}:${port}`);
        }
        if (probeData.codec && probeData.codec.toLowerCase() !== 'h264') {
          throw new Error(`Unsupported codec "${probeData.codec}" (WebRTC bridge expects H.264).`);
        }

        setRtspDetail(
          probeData.resolution
            ? `Negotiating WebRTC (${probeData.resolution})...`
            : 'Negotiating WebRTC...'
        );

        const pc = new RTCPeerConnection({ iceServers: [] });
        pcRef.current = pc;

        pc.addTransceiver('video', { direction: 'recvonly' });

        pc.ontrack = (event) => {
          const stream = event.streams[0] ?? new MediaStream([event.track]);
          mediaStreamRef.current = stream;
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.play().catch(() => {});
          }
          if (expandedVideoRef.current) {
            expandedVideoRef.current.srcObject = stream;
            expandedVideoRef.current.play().catch(() => {});
          }
        };

        pc.onconnectionstatechange = () => {
          if (pcRef.current !== pc) return;
          const st = pc.connectionState;
          if (st === 'connected') {
            retryCountRef.current = 0;
            setRtspDetail('WebRTC connected — waiting for first H.264 keyframe...');
          } else if ((st === 'disconnected' || st === 'failed') && wantConnectedRef.current) {
            setHasVideoFrame(false);
            if (retryCountRef.current < 3) {
              const delayMs = [1500, 3000, 5000][retryCountRef.current] ?? 5000;
              retryCountRef.current += 1;
              setRtspState('reconnecting');
              setRtspDetail(`Signal lost — retrying (${retryCountRef.current}/3)...`);
              if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
              retryTimerRef.current = window.setTimeout(() => {
                retryTimerRef.current = null;
                if (wantConnectedRef.current) {
                  void startWebRtcSession(activeUrlRef.current, true);
                }
              }, delayMs);
            } else {
              wantConnectedRef.current = false;
              stopWebRtcLocal(true);
              setRtspState('offline');
              setRtspDetail('WebRTC connection lost.');
            }
          }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        // Wait briefly for host ICE candidates to finish gathering
        if (pc.iceGatheringState !== 'complete') {
          await new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, 1500);
            const onChange = () => {
              if (pc.iceGatheringState === 'complete') {
                window.clearTimeout(timer);
                pc.removeEventListener('icegatheringstatechange', onChange);
                resolve();
              }
            };
            pc.addEventListener('icegatheringstatechange', onChange);
          });
        }

        if (!wantConnectedRef.current || pcRef.current !== pc) {
          pc.close();
          return;
        }

        const localSdp = pc.localDescription?.sdp || offer.sdp;
        const answerRes = await fetch('/api/stream/webrtc/offer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rtspUrl: targetUrl,
            sdp: localSdp,
            type: 'offer',
            previousSessionId: prevSession || undefined,
          }),
        });
        const answerData = (await answerRes.json()) as {
          sessionId?: string;
          sdp?: string;
          type?: RTCSdpType;
          error?: string;
        };

        if (!answerRes.ok || !answerData.sdp || !answerData.sessionId) {
          throw new Error(answerData.error || 'WebRTC signaling failed');
        }

        if (!wantConnectedRef.current || pcRef.current !== pc) {
          fetch('/api/stream/webrtc/stop', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: answerData.sessionId }),
          }).catch(() => {});
          return;
        }

        sessionIdRef.current = answerData.sessionId;
        await pc.setRemoteDescription({
          type: answerData.type || 'answer',
          sdp: answerData.sdp,
        });

        setRtspState('connecting');
        setRtspDetail('ICE connected — waiting for H.264 keyframe...');
        pushConsoleLog({
          id: `rtsp-${Date.now()}-neg`,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          channel: 'build',
          level: 'INFO',
          text: `WebRTC signaling ready for ${targetUrl} (${probeData.latencyMs ?? 0}ms${probeData.resolution ? `, ${probeData.resolution}` : ''}) — waiting for video frames...`,
        });

        // Surface real backend RTP/FFmpeg diagnostics if frames don't arrive within 4s
        window.setTimeout(async () => {
          if (pcRef.current !== pc || !wantConnectedRef.current) return;
          const v = videoRef.current;
          if (v && v.videoWidth > 0 && v.readyState >= 2) return;
          try {
            const stRes = await fetch('/api/stream/webrtc/stats');
            const stData = (await stRes.json()) as {
              ingests?: Array<{
                rtspUrl: string;
                transport?: string;
                packetsReceived: number;
                lastError?: string;
              }>;
            };
            const ing = stData.ingests?.[0];
            if (ing) {
              const info = `Waiting for frames (ICE=${pc.iceConnectionState}, RTP=${ing.packetsReceived}, ${ing.transport?.toUpperCase() ?? 'TCP'}${ing.lastError ? `, ${ing.lastError}` : ''})`;
              setRtspDetail(info);
              pushConsoleLog({
                id: `rtsp-${Date.now()}-diag`,
                timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
                channel: 'build',
                level: ing.packetsReceived > 0 ? 'INFO' : 'WARN',
                text: `WebRTC diag: ${info}`,
              });
            }
          } catch {
            // ignore diagnostic fetch error
          }
        }, 4000);
      } catch (err) {
        const msg = (err as Error).message || 'Connection failed';
        stopWebRtcLocal(true);
        if (wantConnectedRef.current && isRetry && retryCountRef.current < 3) {
          const delayMs = [1500, 3000, 5000][retryCountRef.current] ?? 5000;
          retryCountRef.current += 1;
          setRtspState('reconnecting');
          setRtspDetail(`Retrying (${retryCountRef.current}/3): ${msg}`);
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            if (wantConnectedRef.current) {
              void startWebRtcSession(activeUrlRef.current, true);
            }
          }, delayMs);
          return;
        }
        wantConnectedRef.current = false;
        setRtspState('offline');
        setRtspDetail(msg);
        pushConsoleLog({
          id: `rtsp-${Date.now()}-err`,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          channel: 'build',
          level: 'ERROR',
          text: `WebRTC RTSP failed (${targetUrl}): ${msg}`,
        });
      }
    },
    [project.boardIp, pushConsoleLog, rtspNode, stopWebRtcLocal]
  );

  const handleConnectRtsp = async () => {
    const targetUrl = rtspUrl.trim() || defaultRtspUrl;
    activeUrlRef.current = targetUrl;
    wantConnectedRef.current = true;
    retryCountRef.current = 0;
    await startWebRtcSession(targetUrl, false);
  };

  return (
    <div className="p-3 space-y-3">
      {/* Dark Preview Container — Live WebRTC H.264 bridge from Milk-V Duo S RTSP */}
      <div className="bg-[#1B2735] rounded-lg p-3 space-y-2.5 border border-slate-800">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-200 truncate">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                rtspState === 'live'
                  ? 'bg-emerald-400 animate-pulse'
                  : rtspState === 'connecting' || rtspState === 'reconnecting'
                    ? 'bg-amber-400 animate-pulse'
                    : rtspState === 'offline'
                      ? 'bg-rose-400'
                      : 'bg-slate-500'
              }`}
            />
            <span className="truncate font-medium">
              {rtspState === 'live'
                ? `Live WebRTC · ${liveRes || rtspDetail || project.boardIp}`
                : rtspState === 'reconnecting'
                  ? `Reconnecting · (${project.boardIp})`
                  : rtspState === 'connecting'
                    ? `Connecting · (${project.boardIp})`
                    : rtspState === 'offline'
                      ? `Stream Offline · (${project.boardIp})`
                      : `No Signal · Milk-V Duo S (${project.boardIp})`}
            </span>
          </div>
          {rtspState === 'live' && (
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              title="Expand Live Preview"
              className="text-slate-400 hover:text-white transition-colors shrink-0"
            >
              <FullScreenMaximizeRegular className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Video Viewport — keep <video> rendered so Chromium never throttles WebRTC decoding */}
        <div className="relative w-full aspect-[16/10] bg-[#0B121B] rounded-md overflow-hidden border border-slate-700/70 flex items-center justify-center">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedData={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setLiveRes(`${v.videoWidth}x${v.videoHeight}`);
              }
              setHasVideoFrame(true);
              setRtspState('live');
              setRtspDetail(`H264${v.videoWidth > 0 ? ` ${v.videoWidth}x${v.videoHeight}` : ''} · WebRTC`);
            }}
            onPlaying={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setLiveRes(`${v.videoWidth}x${v.videoHeight}`);
              }
              setHasVideoFrame(true);
              setRtspState('live');
            }}
            className={`absolute inset-0 w-full h-full object-contain bg-black transition-opacity ${
              hasVideoFrame ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <canvas
            ref={overlayCanvasRef}
            className="absolute inset-0 w-full h-full pointer-events-none z-10"
          />
          {!hasVideoFrame && (
            <div className="relative z-10 flex flex-col items-center justify-center text-slate-500 gap-1.5 px-3 text-center">
              <CameraOffRegular className="w-7 h-7 text-slate-600" />
              <span className="text-[11px] font-medium text-slate-400">
                {rtspState === 'connecting' || rtspState === 'reconnecting'
                  ? rtspDetail || 'Connecting WebRTC...'
                  : rtspState === 'offline'
                    ? `Offline · ${rtspDetail}`
                    : 'Preview blank — RTSP not connected'}
              </span>
            </div>
          )}
        </div>

        <input
          type="text"
          value={rtspUrl}
          onChange={(e) => setRtspUrl(e.target.value)}
          placeholder="rtsp://192.168.42.1/h264"
          aria-label="RTSP Stream URL"
          className="w-full h-7 px-2 rounded bg-[#0F172A] border border-slate-700 text-[10.5px] font-mono text-slate-200 placeholder:text-slate-500 outline-none focus:border-[#16A34A]"
        />

        <div className="flex items-center justify-between gap-2 pt-0.5">
          {rtspState === 'live' || rtspState === 'connecting' || rtspState === 'reconnecting' ? (
            <button
              type="button"
              onClick={handleDisconnectRtsp}
              className="h-8 px-3.5 rounded-md bg-rose-700 hover:bg-rose-800 text-white text-[11.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <StopRegular className="w-3.5 h-3.5" />
              <span>Disconnect</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleConnectRtsp()}
              className="h-8 px-3.5 rounded-md bg-[#15803D] hover:bg-[#166534] text-white text-[11.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <LiveRegular className="w-3.5 h-3.5" />
              <span>Connect RTSP</span>
            </button>
          )}
          <span className="text-[11px] font-mono tabular-nums text-slate-300 shrink-0">
            FPS: {rtspState === 'live' && liveFps !== null ? liveFps : telemetry.connected ? telemetry.fps : '--'}
          </span>
        </div>
      </div>

      {/* In-app Expanded Live Preview Modal */}
      {isExpanded && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-4"
          onClick={() => setIsExpanded(false)}
        >
          <div
            className="relative w-full max-w-5xl bg-[#0B121B] rounded-lg border border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-3 py-2 bg-[#1B2735] border-b border-slate-700 text-xs text-slate-200">
              <div className="flex items-center gap-2 font-mono">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>{activeUrlRef.current}</span>
                {liveRes && <span className="text-slate-400">· {liveRes}</span>}
                {liveFps !== null && <span className="text-slate-400">· {liveFps} fps</span>}
              </div>
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="text-slate-300 hover:text-white p-1"
                aria-label="Close expanded preview"
              >
                <DismissRegular className="w-4 h-4" />
              </button>
            </div>
            <div className="relative bg-black flex items-center justify-center">
              <video
                ref={expandedVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full max-h-[80vh] object-contain bg-black"
              />
              <canvas
                ref={expandedOverlayCanvasRef}
                className="absolute inset-0 w-full h-full pointer-events-none"
              />
            </div>
          </div>
        </div>
      )}

      {/* Pipeline Parameters synced directly to NMS/TPU/OSD schematic nodes + live MQTT */}
      <div className="border border-slate-200 rounded-md p-3 space-y-3 bg-white">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <h3 className="text-[13px] font-semibold text-[#0F172A] truncate">Pipeline Parameters</h3>
            <span
              className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide shrink-0 ${
                telemetry.mqttConnected
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-slate-100 text-slate-500 border border-slate-200'
              }`}
            >
              {telemetry.mqttConnected ? 'MQTT Live' : 'Build-time'}
            </span>
          </div>
          <span className="text-[9.5px] font-mono text-slate-400 shrink-0">
            {targetThresholdNode ? targetThresholdNode.data.instanceName : 'No TPU/NMS'}
          </span>
        </div>

        <div className={`space-y-1.5 ${!targetThresholdNode ? 'opacity-50' : ''}`}>
          <div className="flex justify-between text-[11.5px]">
            <span className="text-slate-700">Confidence Threshold</span>
            <span className="font-mono font-semibold tabular-nums text-slate-900">
              {confidencePct}%
            </span>
          </div>
          <input
            type="range"
            min={10}
            max={95}
            disabled={!targetThresholdNode}
            value={Math.max(10, Math.min(95, confidencePct))}
            onChange={(e) => {
              const conf = Number((Number(e.target.value) / 100).toFixed(2));
              if (targetThresholdNode) {
                updateNodeConfig(targetThresholdNode.id, { confidence: conf });
                scheduleLiveConfig({ conf });
              }
            }}
            className="w-full milkv-slider disabled:cursor-not-allowed"
            style={{
              background: (() => {
                const pct = Math.max(0, Math.min(100, (confidencePct - 10) / 0.85));
                return `linear-gradient(to right, #107C41 ${pct}%, #CBD5E1 ${pct}%)`;
              })(),
            }}
          />
        </div>

        <div className={`space-y-1.5 ${!targetThresholdNode ? 'opacity-50' : ''}`}>
          <div className="flex justify-between text-[11.5px]">
            <span className="text-slate-700">IoU NMS Threshold</span>
            <span className="font-mono font-semibold tabular-nums text-slate-900">
              {iouPct}%
            </span>
          </div>
          <input
            type="range"
            min={10}
            max={90}
            disabled={!targetThresholdNode}
            value={Math.max(10, Math.min(90, iouPct))}
            onChange={(e) => {
              const iou = Number((Number(e.target.value) / 100).toFixed(2));
              if (targetThresholdNode) {
                updateNodeConfig(targetThresholdNode.id, { iouThreshold: iou });
                scheduleLiveConfig({ iou });
              }
            }}
            className="w-full milkv-slider disabled:cursor-not-allowed"
            style={{
              background: (() => {
                const pct = Math.max(0, Math.min(100, (iouPct - 10) / 0.8));
                return `linear-gradient(to right, #107C41 ${pct}%, #CBD5E1 ${pct}%)`;
              })(),
            }}
          />
        </div>

        <div className={`space-y-2 pt-0.5 ${!osdNode ? 'opacity-50' : ''}`}>
          <CheckToggle
            label={`Bounding Box${osdNode ? '' : ' (no OSD node)'}`}
            checked={showBbox}
            disabled={!osdNode}
            onChange={(v) => {
              if (osdNode) {
                updateNodeConfig(osdNode.id, { showBbox: v, drawBoxes: v });
                void sendLiveConfig({ show_bbox: v });
              }
            }}
          />
          <CheckToggle
            label={`FPS / Latency HUD${osdNode ? '' : ' (no OSD node)'}`}
            checked={showFpsHud}
            disabled={!osdNode}
            onChange={(v) => {
              if (osdNode) {
                updateNodeConfig(osdNode.id, { showFpsHud: v, drawFps: v });
                void sendLiveConfig({ show_hud: v });
              }
            }}
          />
        </div>
      </div>

      {/* Live Resource Monitor Card */}
      <div className="border border-slate-200 rounded-md p-3 space-y-2.5 bg-white">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-[#0F172A]">Live Resource Monitor</h3>
          {boardStatus.reachable && !telemetry.mqttConnected && (
            <button
              type="button"
              onClick={() => void connectMqttBridge(1883)}
              className="text-[10px] font-semibold text-[#107C41] hover:underline whitespace-nowrap"
            >
              Connect MQTT
            </button>
          )}
        </div>
        {(() => {
          const active = Boolean(telemetry.mqttConnected || telemetry.connected);
          const upSec = Number(telemetry.uptimeSec ?? 0);
          const upStr =
            upSec > 0
              ? upSec >= 3600
                ? `${Math.floor(upSec / 3600)}h ${Math.floor((upSec % 3600) / 60)}m`
                : `${Math.floor(upSec / 60)}m ${upSec % 60}s`
              : '--';
          return (
            <>
              <ResourceBar label="CPU" sub="Big Core" pct={telemetry.cpuBigCorePct} connected={active} />
              <ResourceBar label="TPU" sub="Duty" pct={telemetry.tpuPct} connected={active} />
              <div className="grid grid-cols-[62px_1fr_auto] items-center gap-2 text-[11.5px]">
                <div className="leading-tight">
                  <div className="font-medium text-slate-800">FreeRTOS</div>
                  <div className="text-[9.5px] text-slate-400">Mailbox</div>
                </div>
                <div className="text-[10px] text-slate-500">
                  {active ? (telemetry.mailboxOk ? 'IPC device open' : 'Unavailable') : 'Offline'}
                </div>
                <span
                  className={`font-mono font-semibold text-[10px] px-1.5 py-0.5 rounded border ${
                    active && telemetry.mailboxOk
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-100 text-slate-500 border-slate-200'
                  }`}
                >
                  {active ? (telemetry.mailboxOk ? 'OK' : 'N/A') : '--'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100 text-[10.5px]">
                <StatCell
                  label="RAM"
                  value={
                    active && telemetry.memTotalMb
                      ? `${telemetry.memUsedMb ?? 0}/${telemetry.memTotalMb} MB`
                      : '--'
                  }
                />
                <StatCell
                  label="Temp"
                  value={active && telemetry.tempC > 0 ? `${telemetry.tempC.toFixed(1)} °C` : '--'}
                />
                <StatCell label="Uptime" value={active ? upStr : '--'} />
                <StatCell
                  label="Load 1m"
                  value={active && telemetry.load1m !== undefined ? telemetry.load1m.toFixed(2) : '--'}
                />
                <StatCell
                  label="App PID"
                  value={
                    telemetry.appRunning
                      ? `${telemetry.appPid || 'Running'}`
                      : active
                        ? 'Stopped'
                        : '--'
                  }
                />
                <StatCell
                  label="Infer / Det"
                  value={
                    active
                      ? `${telemetry.inferenceMs || 0}ms · ${telemetry.detectionsCount ?? 0}`
                      : '--'
                  }
                />
              </div>
            </>
          );
        })()}
      </div>
    </div>
  );
}

function StatCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-2 py-1 rounded bg-slate-50 border border-slate-100 flex items-center justify-between gap-1">
      <span className="text-slate-500">{label}</span>
      <span className="font-mono font-semibold text-slate-800 tabular-nums truncate">{value}</span>
    </div>
  );
}

function CheckToggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      className={`flex items-center gap-2 text-[12px] text-slate-800 select-none ${
        disabled ? 'cursor-not-allowed' : 'cursor-pointer'
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 accent-[#107C41] rounded disabled:cursor-not-allowed"
      />
      <span>{label}</span>
    </label>
  );
}

function ResourceBar({
  label,
  sub,
  pct,
  connected,
}: {
  label: string;
  sub: string;
  pct: number;
  connected: boolean;
}) {
  return (
    <div className="grid grid-cols-[62px_1fr_34px] items-center gap-2 text-[11.5px]">
      <div className="leading-tight">
        <div className="font-medium text-slate-800">{label}</div>
        {sub && <div className="text-[9.5px] text-slate-400">{sub}</div>}
      </div>
      <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
        <div
          className="h-full bg-[#107C41] rounded-full transition-all duration-300"
          style={{ width: `${connected ? Math.min(100, Math.max(0, pct)) : 0}%` }}
        />
      </div>
      <span className="font-mono font-semibold tabular-nums text-right text-slate-700 text-[11px]">
        {connected ? `${pct}%` : '0%'}
      </span>
    </div>
  );
}

function NodePropertiesTab() {
  const selectedNodeId = useStudioStore((s) => s.selectedNodeId);
  const nodes = useStudioStore((s) => s.nodes);
  const drcIssues = useStudioStore((s) => s.drcIssues);
  const pinAllocations = useStudioStore((s) => s.pinAllocations);
  const project = useStudioStore((s) => s.project);
  const models = useStudioStore((s) => s.models);
  const boardStatus = useStudioStore((s) => s.boardStatus);
  const remoteModels = useStudioStore((s) => s.remoteModels);
  const remoteModelsStatus = useStudioStore((s) => s.remoteModelsStatus);
  const fetchRemoteModels = useStudioStore((s) => s.fetchRemoteModels);
  const registerRemoteModel = useStudioStore((s) => s.registerRemoteModel);
  const updateNodeConfig = useStudioStore((s) => s.updateNodeConfig);
  const renameNodeInstance = useStudioStore((s) => s.renameNodeInstance);
  const deleteNode = useStudioStore((s) => s.deleteNode);
  const sendLiveConfig = useStudioStore((s) => s.sendLiveConfig);
  const osdDesignerOpen = useStudioStore((s) => s.osdDesignerOpen);
  const setOsdDesignerOpen = useStudioStore((s) => s.setOsdDesignerOpen);
  const [remoteBrowserOpen, setRemoteBrowserOpen] = useState(false);
  const [remoteHint, setRemoteHint] = useState<string | null>(null);

  const node = nodes.find((n) => n.id === selectedNodeId);
  const isTpuNode =
    node?.data.typeId === 'tpu_model' ||
    node?.data.typeId === 'yolov8_detector' ||
    node?.data.typeId === 'scrfd_detector';

  useEffect(() => {
    if (!isTpuNode || !boardStatus.sshOk) return;
    void fetchRemoteModels();
  }, [isTpuNode, boardStatus.sshOk, fetchRemoteModels]);

  if (!node) {
    return (
      <div className="p-6 text-center space-y-2">
        <OptionsRegular className="w-7 h-7 text-slate-300 mx-auto" />
        <p className="text-xs text-slate-500">
          Select any schematic node on the canvas to inspect and edit its SG2000 parameters.
        </p>
      </div>
    );
  }

  const cfg = node.data.config;
  const nodeIssues = drcIssues.filter((i) => i.nodeId === node.id);
  const availPins =
    node.data.category === 'peripherals' ? getPinsForPeripheral(node.data.typeId) : [];
  const currentPinDef = cfg.pinId ? PIN_BY_ID[String(cfg.pinId)] : undefined;

  return (
    <div className="p-3 space-y-3 text-xs">
      <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-200">
        <div>
          <div className="text-[12.5px] font-semibold text-slate-900">{node.data.title}</div>
          <div className="text-[10.5px] font-mono text-slate-500">
            Domain: {node.data.domain} · ION: {node.data.ionMb} MB
          </div>
        </div>
        <button
          type="button"
          onClick={() => deleteNode(node.id)}
          title="Delete Node"
          className="p-1 text-red-600 hover:bg-red-50 rounded border border-transparent hover:border-red-200"
        >
          <DeleteRegular className="w-4 h-4" />
        </button>
      </div>

      {nodeIssues.length > 0 && (
        <div className="space-y-1">
          {nodeIssues.map((iss) => (
            <div
              key={iss.id}
              className={`p-2 rounded text-[10.5px] border flex items-start gap-1.5 ${
                iss.severity === 'error'
                  ? 'bg-red-50 border-red-300 text-red-800'
                  : iss.severity === 'warning'
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-sky-50 border-sky-200 text-sky-900'
              }`}
            >
              <WarningRegular className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{iss.message}</span>
            </div>
          ))}
        </div>
      )}

      <Field label="Instance ID">
        <input
          type="text"
          value={node.data.instanceName}
          onChange={(e) => renameNodeInstance(node.id, e.target.value)}
          className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded focus:border-[#107C41] outline-none"
        />
      </Field>

      {node.data.typeId === 'ov5647_cam' && (
        <>
          <SectionTitle label="Sensor & MIPI-CSI" />
          <Field label="Sensor Model">
            <select
              value={String(cfg.sensor ?? 'OV5647')}
              onChange={(e) => updateNodeConfig(node.id, { sensor: e.target.value })}
              className={SELECT_CLS}
            >
              <option value="OV5647">OV5647 (5MP Milk-V Duo S)</option>
              <option value="GC2083">GC2083 (2MP Low-light)</option>
              <option value="GC4653">GC4653 (4MP QHD)</option>
              <option value="IMX307">IMX307 (2MP Starvis)</option>
              <option value="IMX335">IMX335 (5MP HDR)</option>
            </select>
          </Field>
          <Field label="Resolution">
            <select
              value={String(cfg.resolution ?? '1920x1080')}
              onChange={(e) => updateNodeConfig(node.id, { resolution: e.target.value })}
              className={SELECT_CLS}
            >
              <option value="640x480">640×480 (VGA)</option>
              <option value="1280x720">1280×720 (720p)</option>
              <option value="1920x1080">1920×1080 (1080p)</option>
              <option value="2592x1944">2592×1944 (5MP OV5647)</option>
            </select>
          </Field>
          <Field label="Frame Rate (FPS)">
            <select
              value={Number(cfg.fps ?? 30)}
              onChange={(e) => updateNodeConfig(node.id, { fps: Number(e.target.value) })}
              className={SELECT_CLS}
            >
              <option value={10}>10 FPS</option>
              <option value={15}>15 FPS</option>
              <option value={25}>25 FPS</option>
              <option value={30}>30 FPS</option>
              <option value={60}>60 FPS</option>
            </select>
          </Field>
          <Field label="MIPI-CSI Lanes">
            <select
              value={Number(cfg.lanes ?? 2)}
              onChange={(e) => updateNodeConfig(node.id, { lanes: Number(e.target.value) })}
              className={SELECT_CLS}
            >
              <option value={2}>2-Lane MIPI-CSI</option>
              <option value={4}>4-Lane MIPI-CSI</option>
            </select>
          </Field>
          <Field label="Raw Pixel Format">
            <select
              value={String(cfg.pixelFormat ?? 'RAW10')}
              onChange={(e) => updateNodeConfig(node.id, { pixelFormat: e.target.value })}
              className={SELECT_CLS}
            >
              <option value="RAW10">BAYER RAW10</option>
              <option value="RAW12">BAYER RAW12</option>
              <option value="NV21">NV21 (YUV420SP)</option>
            </select>
          </Field>
        </>
      )}

      {node.data.typeId === 'vi_input' && (
        <>
          <SectionTitle label="Video Input (VI)" />
          <div className="grid grid-cols-2 gap-2">
            <Field label="VI Dev ID">
              <select
                value={Number(cfg.viDevId ?? 0)}
                onChange={(e) => updateNodeConfig(node.id, { viDevId: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={0}>Dev 0</option>
                <option value={1}>Dev 1</option>
              </select>
            </Field>
            <Field label="VI Chn ID">
              <select
                value={Number(cfg.viChnId ?? 0)}
                onChange={(e) => updateNodeConfig(node.id, { viChnId: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={0}>Chn 0</option>
                <option value={1}>Chn 1</option>
              </select>
            </Field>
          </div>
          <Field label="Resolution">
            <select
              value={String(cfg.resolution ?? '1920x1080')}
              onChange={(e) => updateNodeConfig(node.id, { resolution: e.target.value })}
              className={SELECT_CLS}
            >
              <option value="640x480">640×480 (VGA)</option>
              <option value="1280x720">1280×720 (720p)</option>
              <option value="1920x1080">1920×1080 (1080p)</option>
              <option value="2592x1944">2592×1944 (5MP)</option>
            </select>
          </Field>
          <Field label="Frame Rate (FPS)">
            <select
              value={Number(cfg.fps ?? 30)}
              onChange={(e) => updateNodeConfig(node.id, { fps: Number(e.target.value) })}
              className={SELECT_CLS}
            >
              <option value={10}>10 FPS</option>
              <option value={15}>15 FPS</option>
              <option value={25}>25 FPS</option>
              <option value={30}>30 FPS</option>
              <option value={60}>60 FPS</option>
            </select>
          </Field>
          <Field label="Pixel Format">
            <select
              value={String(cfg.pixelFormat ?? 'NV21')}
              onChange={(e) => updateNodeConfig(node.id, { pixelFormat: e.target.value })}
              className={SELECT_CLS}
            >
              <option value="NV21">NV21 (YUV420SP)</option>
              <option value="NV12">NV12 (YUV420SP)</option>
              <option value="YUV420P">YUV420P (Planar)</option>
            </select>
          </Field>
          <div className="space-y-1.5 pt-1">
            <CheckToggle
              label="Horizontal Mirror"
              checked={Boolean(cfg.mirror)}
              onChange={(v) => updateNodeConfig(node.id, { mirror: v })}
            />
            <CheckToggle
              label="Vertical Flip"
              checked={Boolean(cfg.flip)}
              onChange={(v) => updateNodeConfig(node.id, { flip: v })}
            />
          </div>
        </>
      )}

      {node.data.typeId === 'isp_proc' && (
        <>
          <SectionTitle label="ISP Configuration" />
          <Field label="Resolution">
            <select
              value={String(cfg.resolution ?? '1920x1080')}
              onChange={(e) => updateNodeConfig(node.id, { resolution: e.target.value })}
              className={SELECT_CLS}
            >
              <option value="1280x720">1280×720 (720p)</option>
              <option value="1920x1080">1920×1080 (1080p)</option>
              <option value="2592x1944">2592×1944 (5MP)</option>
            </select>
          </Field>
          <Field label="Output Pixel Format">
            <select
              value={String(cfg.pixelFormat ?? 'NV21')}
              onChange={(e) => updateNodeConfig(node.id, { pixelFormat: e.target.value })}
              className={SELECT_CLS}
            >
              <option value="NV21">NV21 (Recommended)</option>
              <option value="NV12">NV12</option>
              <option value="YUV420P">YUV420P</option>
            </select>
          </Field>
          <Field label="WDR / Dynamic Range">
            <select
              value={String(cfg.ispWdrMode ?? (cfg.enableHDR ? '2F_HDR' : 'NONE'))}
              onChange={(e) =>
                updateNodeConfig(node.id, {
                  ispWdrMode: e.target.value as 'NONE' | '2F_HDR',
                  enableHDR: e.target.value === '2F_HDR',
                })
              }
              className={SELECT_CLS}
            >
              <option value="NONE">Linear (SDR)</option>
              <option value="2F_HDR">2-Frame HDR (+8 MB ION)</option>
            </select>
          </Field>
          <div className="space-y-1.5 pt-1">
            <div className="text-[10.5px] font-semibold text-slate-600 uppercase tracking-wider">
              ISP Blocks
            </div>
            <CheckToggle label="3A (AE / AWB / AF)" checked={cfg.enable3A !== false} onChange={(v) => updateNodeConfig(node.id, { enable3A: v })} />
            <CheckToggle label="3DNR Noise Reduction" checked={cfg.enable3DNR !== false} onChange={(v) => updateNodeConfig(node.id, { enable3DNR: v })} />
            <CheckToggle label="Dehaze Filter" checked={Boolean(cfg.enableDehaze)} onChange={(v) => updateNodeConfig(node.id, { enableDehaze: v })} />
            <CheckToggle label="Lens Distortion Correction (LDC)" checked={Boolean(cfg.enableLDC)} onChange={(v) => updateNodeConfig(node.id, { enableLDC: v })} />
          </div>
        </>
      )}

      {node.data.typeId === 'vpss_proc' && (
        <>
          <SectionTitle label="VPSS Multi-Channel" />
          <Field label="Bind Mode">
            <select
              value={String(cfg.vpssBindMode ?? 'HW_BIND')}
              onChange={(e) => updateNodeConfig(node.id, { vpssBindMode: e.target.value as 'HW_BIND' | 'DMA_PULL' })}
              className={SELECT_CLS}
            >
              <option value="HW_BIND">HW_BIND (Zero-copy online)</option>
              <option value="DMA_PULL">DMA_PULL (Offline buffer)</option>
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Chn0 (AI) Res">
              <select
                value={String(cfg.chn0Resolution ?? '640x640')}
                onChange={(e) => updateNodeConfig(node.id, { chn0Resolution: e.target.value })}
                className={SELECT_CLS}
              >
                <option value="320x320">320×320</option>
                <option value="416x416">416×416</option>
                <option value="640x640">640×640</option>
                <option value="768x432">768×432 (SCRFD)</option>
                <option value="1280x720">1280×720</option>
              </select>
            </Field>
            <Field label="Chn0 Format">
              <select
                value={String(cfg.chn0Format ?? 'RGB_888_PLANAR')}
                onChange={(e) => updateNodeConfig(node.id, { chn0Format: e.target.value })}
                className={SELECT_CLS}
              >
                <option value="RGB_888_PLANAR">RGB888P</option>
                <option value="RGB_888">RGB888</option>
                <option value="NV21">NV21</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Chn1 (Video) Res">
              <select
                value={String(cfg.chn1Resolution ?? '1920x1080')}
                onChange={(e) => updateNodeConfig(node.id, { chn1Resolution: e.target.value })}
                className={SELECT_CLS}
              >
                <option value="640x480">640×480</option>
                <option value="1280x720">1280×720</option>
                <option value="1920x1080">1920×1080</option>
                <option value="2592x1944">2592×1944</option>
              </select>
            </Field>
            <Field label="Chn1 Format">
              <select
                value={String(cfg.chn1Format ?? 'NV21')}
                onChange={(e) => updateNodeConfig(node.id, { chn1Format: e.target.value })}
                className={SELECT_CLS}
              >
                <option value="NV21">NV21</option>
                <option value="NV12">NV12</option>
                <option value="YUV420P">YUV420P</option>
              </select>
            </Field>
          </div>
          <CheckToggle
            label="Enable Chn2 Substream (+10 MB ION)"
            checked={Boolean(cfg.chn2Enabled)}
            onChange={(v) => updateNodeConfig(node.id, { chn2Enabled: v })}
          />
          {Boolean(cfg.chn2Enabled) && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Chn2 Res">
                <select
                  value={String(cfg.chn2Resolution ?? '640x360')}
                  onChange={(e) => updateNodeConfig(node.id, { chn2Resolution: e.target.value })}
                  className={SELECT_CLS}
                >
                  <option value="320x240">320×240</option>
                  <option value="640x360">640×360</option>
                  <option value="640x480">640×480</option>
                  <option value="1280x720">1280×720</option>
                </select>
              </Field>
              <Field label="Chn2 Format">
                <select
                  value={String(cfg.chn2Format ?? 'NV21')}
                  onChange={(e) => updateNodeConfig(node.id, { chn2Format: e.target.value })}
                  className={SELECT_CLS}
                >
                  <option value="NV21">NV21</option>
                  <option value="NV12">NV12</option>
                </select>
              </Field>
            </div>
          )}
        </>
      )}

      {node.data.typeId === 'osd_overlay' && (() => {
        const activeLayers = (cfg.osdLayers as OsdLayer[] | undefined) ?? DEFAULT_OSD_LAYERS;
        const modeLabel =
          cfg.osdMode === 'mqtt_only' ? 'MQTT Only (Web Canvas)' : 'Direct YUV NV21 (On-Board)';
        const hasBoxes = activeLayers.some((l) => l.type === 'boxes' && l.visible !== false);
        const hasLabels = activeLayers.some(
          (l) => l.type === 'boxes' && l.visible !== false && l.showLabel !== false
        );
        const fpsL = activeLayers.find((l) => l.type === 'fps');
        const hasFps = fpsL ? fpsL.visible !== false : cfg.showFpsHud !== false && cfg.drawFps !== false;
        return (
          <>
            <SectionTitle label="OSD / Region Overlay" />
            <button
              type="button"
              onClick={() => setOsdDesignerOpen(true)}
              className="w-full h-8 px-3 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
            >
              <Paintbrush className="w-3.5 h-3.5 text-amber-600" />
              <span>Open Overlay Designer</span>
            </button>
            <div className="rounded-md border border-slate-200 bg-slate-50/80 p-2.5 space-y-1.5 text-[11px] text-slate-600">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Render Mode</span>
                <span className="font-semibold text-slate-800 truncate">{modeLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Active Layers</span>
                <span className="font-mono font-semibold text-slate-800">
                  {activeLayers.filter((l) => l.visible !== false).length} / {activeLayers.length}
                </span>
              </div>
              <div className="flex flex-wrap gap-1 pt-1">
                {hasBoxes && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-medium">
                    Boxes
                  </span>
                )}
                {hasLabels && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-medium">
                    Labels
                  </span>
                )}
                {hasFps && (
                  <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 text-[10px] font-medium">
                    FPS HUD
                  </span>
                )}
              </div>
              <p className="text-[10px] text-slate-400 pt-0.5">
                Semua pengaturan render mode, box, label, rule, dan FPS HUD dikelola di Overlay Designer.
              </p>
            </div>
            <OsdDesignerModal
              open={osdDesignerOpen}
              initialLayers={cfg.osdLayers as OsdLayer[] | undefined}
              initialMode={cfg.osdMode === 'mqtt_only' ? 'mqtt_only' : 'direct_yuv'}
              onClose={() => setOsdDesignerOpen(false)}
              onSave={(layers, mode) => {
                const nextBoxes = layers.some((l) => l.type === 'boxes' && l.visible !== false);
                const nextLabels = layers.some(
                  (l) => l.type === 'boxes' && l.visible !== false && l.showLabel !== false
                );
                const nextFpsLayer = layers.find((l) => l.type === 'fps');
                const nextFps = nextFpsLayer ? nextFpsLayer.visible !== false : false;
                updateNodeConfig(node.id, {
                  osdLayers: layers,
                  osdMode: mode,
                  showBbox: nextBoxes,
                  drawBoxes: nextBoxes,
                  drawLabels: nextLabels,
                  showFpsHud: nextFps,
                  drawFps: nextFps,
                });
                void sendLiveConfig({
                  osd_mode: mode,
                  show_bbox: nextBoxes,
                  show_labels: nextLabels,
                  show_hud: nextFps,
                });
                setOsdDesignerOpen(false);
              }}
            />
          </>
        );
      })()}

      {node.data.typeId === 'venc_enc' && (
        <>
          <SectionTitle label="Hardware Video Encoder" />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Codec">
              <select
                value={String(cfg.codec ?? 'H.264')}
                onChange={(e) => updateNodeConfig(node.id, { codec: e.target.value as 'H.264' | 'H.265' | 'MJPEG' })}
                className={SELECT_CLS}
              >
                <option value="H.264">H.264 (AVC)</option>
                <option value="H.265">H.265 (HEVC)</option>
                <option value="MJPEG">MJPEG</option>
              </select>
            </Field>
            <Field label="Rate Control">
              <select
                value={String(cfg.rcMode ?? 'CBR')}
                onChange={(e) => updateNodeConfig(node.id, { rcMode: e.target.value as 'CBR' | 'VBR' | 'AVBR' })}
                className={SELECT_CLS}
              >
                <option value="CBR">CBR (Constant)</option>
                <option value="VBR">VBR (Variable)</option>
                <option value="AVBR">AVBR (Adaptive)</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Resolution">
              <select
                value={String(cfg.resolution ?? '1920x1080')}
                onChange={(e) => updateNodeConfig(node.id, { resolution: e.target.value })}
                className={SELECT_CLS}
              >
                <option value="640x480">640×480</option>
                <option value="1280x720">1280×720</option>
                <option value="1920x1080">1920×1080</option>
                <option value="2592x1944">2592×1944</option>
              </select>
            </Field>
            <Field label="Target FPS">
              <select
                value={Number(cfg.fps ?? 30)}
                onChange={(e) => updateNodeConfig(node.id, { fps: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={10}>10 FPS</option>
                <option value={15}>15 FPS</option>
                <option value={25}>25 FPS</option>
                <option value={30}>30 FPS</option>
                <option value={60}>60 FPS</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Bitrate (kbps)">
              <select
                value={Number(cfg.bitrateKbps ?? 2048)}
                onChange={(e) => updateNodeConfig(node.id, { bitrateKbps: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={512}>512 kbps</option>
                <option value={1024}>1024 kbps</option>
                <option value={1536}>1536 kbps</option>
                <option value={2048}>2048 kbps</option>
                <option value={3072}>3072 kbps</option>
                <option value={4096}>4096 kbps</option>
                <option value={6144}>6144 kbps</option>
                <option value={8192}>8192 kbps</option>
              </select>
            </Field>
            <Field label="GOP (frames)">
              <select
                value={Number(cfg.gop ?? 30)}
                onChange={(e) => updateNodeConfig(node.id, { gop: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={1}>1 (All-I)</option>
                <option value={15}>15</option>
                <option value={30}>30</option>
                <option value={60}>60</option>
                <option value={90}>90</option>
              </select>
            </Field>
          </div>
        </>
      )}

      {node.data.typeId === 'rtsp_server' && (
        <>
          <SectionTitle label="RTSP Streaming Server" />
          <div className="grid grid-cols-2 gap-2">
            <Field label="RTSP Port">
              <input
                type="number"
                min={1}
                max={65535}
                value={Number(cfg.rtspPort ?? 554)}
                onChange={(e) => updateNodeConfig(node.id, { rtspPort: Number(e.target.value) })}
                className={INPUT_CLS}
              />
            </Field>
            <Field label="Transport">
              <select
                value={String(cfg.rtspTransport ?? 'TCP')}
                onChange={(e) =>
                  updateNodeConfig(node.id, { rtspTransport: e.target.value as 'TCP' | 'UDP' | 'AUTO' })
                }
                className={SELECT_CLS}
              >
                <option value="TCP">TCP (Interleaved)</option>
                <option value="UDP">UDP (Low latency)</option>
                <option value="AUTO">AUTO</option>
              </select>
            </Field>
          </div>
          <Field label="Stream Path">
            <input
              type="text"
              value={String(cfg.rtspPath ?? '/live')}
              onChange={(e) => updateNodeConfig(node.id, { rtspPath: e.target.value })}
              className={INPUT_CLS}
            />
          </Field>
          <Field label="Max Concurrent Clients">
            <select
              value={Number(cfg.maxClients ?? 4)}
              onChange={(e) => updateNodeConfig(node.id, { maxClients: Number(e.target.value) })}
              className={SELECT_CLS}
            >
              <option value={1}>1 client</option>
              <option value={2}>2 clients</option>
              <option value={4}>4 clients</option>
              <option value={8}>8 clients</option>
            </select>
          </Field>
        </>
      )}

      {(node.data.typeId === 'tpu_model' ||
        node.data.typeId === 'yolov8_detector' ||
        node.data.typeId === 'scrfd_detector') && (
        <>
          <SectionTitle
            label={
              node.data.typeId === 'scrfd_detector'
                ? 'SCRFD Face Detection Model'
                : 'TPU Inference Model'
            }
          />
          <Field label="Model Path (.cvimodel) *">
            {(() => {
              const rawModelPath = String(cfg.modelPath ?? '').trim();
              const isEmpty = rawModelPath.length === 0;
              const isCviExt = !isEmpty && rawModelPath.toLowerCase().endsWith('.cvimodel');
              const localCviModels = models.filter((m) =>
                m.name.toLowerCase().endsWith('.cvimodel')
              );
              const localByName = new Map(localCviModels.map((m) => [m.name, m]));
              const remoteByPath = new Map(remoteModels.map((m) => [m.path, m]));
              const remoteByName = new Map(remoteModels.map((m) => [m.name, m]));

              const currentName = rawModelPath ? rawModelPath.split('/').pop() || rawModelPath : '';
              const localEntry = !isEmpty ? localByName.get(currentName) : undefined;
              const remoteEntry = !isEmpty
                ? remoteByPath.get(rawModelPath) ??
                  (rawModelPath === `/mnt/data/models/${currentName}`
                    ? remoteByName.get(currentName)
                    : undefined)
                : undefined;

              const isValidChoice = Boolean(isCviExt && (localEntry || remoteEntry));
              const selectValue = isValidChoice
                ? localEntry
                  ? `/mnt/data/models/${localEntry.name}`
                  : remoteEntry!.path
                : '';
              const showRequiredError = !isValidChoice;

              const remoteDirStart = (() => {
                if (rawModelPath.startsWith('/')) {
                  const slash = rawModelPath.lastIndexOf('/');
                  if (slash > 0) return rawModelPath.slice(0, slash);
                }
                return '/mnt/data/models';
              })();

              return (
                <div className="space-y-1.5">
                  <select
                    value={selectValue}
                    onChange={(e) => {
                      setRemoteHint(null);
                      updateNodeConfig(node.id, { modelPath: e.target.value });
                    }}
                    className={`${SELECT_CLS} ${
                      showRequiredError
                        ? '!border-rose-500 !bg-rose-50/60 !text-rose-800 focus:!border-rose-600'
                        : ''
                    }`}
                  >
                    <option value="">
                      — Select .cvimodel model (required) —
                    </option>
                    {localCviModels.length > 0 && (
                      <optgroup label="From Project Models (.cvimodel)">
                        {localCviModels.map((m) => {
                          const tags: string[] = [];
                          if (m.quantization) tags.push(m.quantization);
                          if (m.inputSize) tags.push(m.inputSize);
                          return (
                            <option key={`local-${m.name}`} value={`/mnt/data/models/${m.name}`}>
                              {m.name}
                              {tags.length > 0 ? ` (${tags.join(' · ')})` : ''}
                            </option>
                          );
                        })}
                      </optgroup>
                    )}
                    {remoteModels.length > 0 && (
                      <optgroup label="From Remote Board (Milk-V)">
                        {remoteModels.map((rm) => (
                          <option key={`remote-${rm.path}`} value={rm.path}>
                            {rm.path} ({(rm.sizeBytes / (1024 * 1024)).toFixed(2)} MB)
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (!boardStatus.sshOk) {
                          setRemoteHint(
                            'SSH is not connected. Connect to the Milk-V Duo S over SSH to locate a remote .cvimodel.'
                          );
                          return;
                        }
                        setRemoteHint(null);
                        setRemoteBrowserOpen(true);
                      }}
                      className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[10.5px] font-medium transition-colors ${
                        boardStatus.sshOk
                          ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      <FolderOpenRegular className="w-3.5 h-3.5" />
                      <span>Locate remote...</span>
                    </button>
                    {boardStatus.sshOk && (
                      <button
                        type="button"
                        disabled={remoteModelsStatus === 'loading'}
                        onClick={() => void fetchRemoteModels()}
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-[10.5px] text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {remoteModelsStatus === 'loading' ? 'Checking...' : 'Refresh board'}
                      </button>
                    )}
                  </div>

                  {remoteHint && (
                    <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] text-amber-800">
                      {remoteHint}
                    </div>
                  )}

                  <div className="text-[10px] leading-snug">
                    {isEmpty ? (
                      <span className="text-rose-600 font-medium">
                        Required: upload a .cvimodel in Models or locate an existing .cvimodel on the remote board.
                      </span>
                    ) : !isCviExt ? (
                      <span className="text-rose-600 font-medium">
                        Invalid file extension: only .cvimodel files are supported on SG2000 TPU.
                      </span>
                    ) : remoteEntry ? (
                      <span className="text-emerald-700 font-medium">
                        Verified on board: <span className="font-mono">{remoteEntry.path}</span> (
                        {(remoteEntry.sizeBytes / (1024 * 1024)).toFixed(2)} MB)
                      </span>
                    ) : localEntry ? (
                      <span className="text-amber-700">
                        Selected from project Models (will upload to /mnt/data/models on Flash)
                      </span>
                    ) : (
                      <span className="text-rose-600 font-medium">
                        Required: &ldquo;{currentName}&rdquo; was not found in project Models or on the remote board.
                      </span>
                    )}
                  </div>

                  <RemoteModelBrowserModal
                    open={remoteBrowserOpen}
                    initialDir={remoteDirStart}
                    boardIp={project.boardIp || '192.168.42.1'}
                    sshUser={project.sshUser || 'root'}
                    sshPort={project.sshPort || 22}
                    sshOk={boardStatus.sshOk}
                    onClose={() => setRemoteBrowserOpen(false)}
                    onSelect={(entry) => {
                      setRemoteHint(null);
                      registerRemoteModel(entry);
                      updateNodeConfig(node.id, { modelPath: entry.path });
                    }}
                  />
                </div>
              );
            })()}
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Quantization">
              <select
                value={String(cfg.quantization ?? 'INT8')}
                onChange={(e) => updateNodeConfig(node.id, { quantization: e.target.value as 'INT8' | 'BF16' | 'FP16' })}
                className={SELECT_CLS}
              >
                <option value="INT8">INT8 (0.5 TOPS)</option>
                <option value="BF16">BF16</option>
                <option value="FP16">FP16</option>
              </select>
            </Field>
            <Field label="Model Arch">
              <select
                value={String(cfg.modelArch ?? 'yolov8')}
                onChange={(e) => updateNodeConfig(node.id, { modelArch: e.target.value })}
                className={SELECT_CLS}
              >
                <option value="yolov8">YOLOv8 / custom YOLOv8</option>
                <option value="yolov10">YOLOv10</option>
                <option value="yolov11">YOLOv11</option>
              </select>
            </Field>
            <Field label="Num Classes">
              <input
                type="number"
                min={1}
                value={String(cfg.numClasses ?? 1)}
                onChange={(e) => updateNodeConfig(node.id, { numClasses: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                className={SELECT_CLS}
              />
            </Field>
            <Field label="Input Tensor">
              <select
                value={String(cfg.inputSize ?? (node.data.typeId === 'scrfd_detector' ? '768x432' : '640x640'))}
                onChange={(e) => updateNodeConfig(node.id, { inputSize: e.target.value })}
                className={SELECT_CLS}
              >
                <option value="224x224">224×224</option>
                <option value="320x320">320×320</option>
                <option value="416x416">416×416</option>
                <option value="640x640">640×640</option>
                <option value="768x432">768×432 (SCRFD)</option>
              </select>
            </Field>
          </div>
          {(() => {
            const currentPath = String(cfg.modelPath ?? '').trim();
            if (!currentPath) return null;
            const currentName = currentPath.split('/').pop() || '';
            const localEntry = models.find((m) => m.name === currentName);
            const modelRes = parseResPair(localEntry?.inputSize);
            const cfgRes = parseResPair(
              String(cfg.inputSize ?? (node.data.typeId === 'scrfd_detector' ? '768x432' : '640x640'))
            );
            if (!modelRes || !cfgRes || (modelRes.w === cfgRes.w && modelRes.h === cfgRes.h)) {
              return null;
            }
            return (
              <div className="rounded border border-rose-300 bg-rose-50 px-2.5 py-2 text-[11px] leading-snug text-rose-800 space-y-1.5">
                <div>
                  <strong>DRC Tensor Error:</strong>{' '}
                  <code className="font-mono">{currentName}</code> expects{' '}
                  <strong className="font-mono">{modelRes.label}</strong>, while Input Tensor is{' '}
                  <strong className="font-mono">{cfgRes.label}</strong>. Re-convert the model at{' '}
                  <code className="font-mono">{cfgRes.label}</code> or match Input Tensor.
                </div>
                <button
                  type="button"
                  onClick={() => updateNodeConfig(node.id, { inputSize: modelRes.label })}
                  className="rounded border border-rose-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-rose-700 hover:bg-rose-100"
                >
                  Match Input Tensor to {modelRes.label}
                </button>
              </div>
            );
          })()}
          <div className="grid grid-cols-2 gap-2">
            <Field label="Confidence">
              <input
                type="number"
                step={0.05}
                min={0.05}
                max={0.99}
                value={Number(cfg.confidence ?? (node.data.typeId === 'scrfd_detector' ? 0.5 : 0.65))}
                onChange={(e) => updateNodeConfig(node.id, { confidence: Number(e.target.value) })}
                className={INPUT_CLS}
              />
            </Field>
            <Field label="IoU Threshold">
              <input
                type="number"
                step={0.05}
                min={0.05}
                max={0.99}
                value={Number(cfg.iouThreshold ?? 0.45)}
                onChange={(e) => updateNodeConfig(node.id, { iouThreshold: Number(e.target.value) })}
                className={INPUT_CLS}
              />
            </Field>
          </div>
          {node.data.typeId === 'scrfd_detector' ? (
            <div className="rounded border border-[#DDD6FE] bg-[#F5F3FF] px-2.5 py-2 text-[11px] leading-snug text-[#5B21B6]">
              Generates <code className="font-mono">CVI_TDL_SUPPORTED_MODEL_SCRFDFACE</code> with{' '}
              <code className="font-mono">CVI_TDL_FaceDetection()</code>. Set <strong>VPSS Chn0 Res</strong> to{' '}
              <code className="font-mono">768x432</code> to match the model tensor.
            </div>
          ) : (
            <ClassLabelsEditor
              classLabels={cfg.classLabels}
              enabledClassIds={cfg.enabledClassIds}
              numClasses={Math.max(1, parseInt(String(cfg.numClasses ?? 1), 10) || 1)}
              onChange={(patch) => updateNodeConfig(node.id, patch)}
            />
          )}
        </>
      )}

      {node.data.typeId === 'nms_postproc' && (
        <>
          <SectionTitle label="NMS Post-Processing" />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Confidence Threshold">
              <input
                type="number"
                step={0.05}
                min={0.05}
                max={0.99}
                value={Number(cfg.confidence ?? 0.65)}
                onChange={(e) => updateNodeConfig(node.id, { confidence: Number(e.target.value) })}
                className={INPUT_CLS}
              />
            </Field>
            <Field label="IoU Threshold">
              <input
                type="number"
                step={0.05}
                min={0.05}
                max={0.99}
                value={Number(cfg.iouThreshold ?? 0.45)}
                onChange={(e) => updateNodeConfig(node.id, { iouThreshold: Number(e.target.value) })}
                className={INPUT_CLS}
              />
            </Field>
          </div>
          <Field label="Max Detections">
            <select
              value={Number(cfg.maxDetections ?? 50)}
              onChange={(e) => updateNodeConfig(node.id, { maxDetections: Number(e.target.value) })}
              className={SELECT_CLS}
            >
              <option value={10}>10 boxes</option>
              <option value={25}>25 boxes</option>
              <option value={50}>50 boxes</option>
              <option value={100}>100 boxes</option>
              <option value={200}>200 boxes</option>
            </select>
          </Field>
          <CheckToggle
            label="Class-Aware NMS"
            checked={cfg.classAwareNms !== false}
            onChange={(v) => updateNodeConfig(node.id, { classAwareNms: v })}
          />
        </>
      )}

      {node.data.typeId === 'object_tracker' && (
        <>
          <SectionTitle label="Multi-Object Tracker" />
          <Field label="Tracker Algorithm">
            <select
              value={String(cfg.trackerType ?? 'ByteTrack')}
              onChange={(e) =>
                updateNodeConfig(node.id, { trackerType: e.target.value as 'ByteTrack' | 'SORT' | 'IOU' })
              }
              className={SELECT_CLS}
            >
              <option value="ByteTrack">ByteTrack (Recommended)</option>
              <option value="SORT">SORT (Kalman + Hungarian)</option>
              <option value="IOU">IOU Fast Matcher</option>
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Max Missed Frames">
              <select
                value={Number(cfg.maxMissedFrames ?? 30)}
                onChange={(e) => updateNodeConfig(node.id, { maxMissedFrames: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={10}>10 frames</option>
                <option value={20}>20 frames</option>
                <option value={30}>30 frames</option>
                <option value={60}>60 frames</option>
              </select>
            </Field>
            <Field label="Min Track Hits">
              <select
                value={Number(cfg.minTrackHits ?? 3)}
                onChange={(e) => updateNodeConfig(node.id, { minTrackHits: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={1}>1 hit</option>
                <option value={2}>2 hits</option>
                <option value={3}>3 hits</option>
                <option value={5}>5 hits</option>
              </select>
            </Field>
          </div>
        </>
      )}

      {node.data.typeId === 'freertos_task' && (
        <>
          <SectionTitle label="FreeRTOS Task (Little Core)" />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Priority">
              <select
                value={Number(cfg.priority ?? 3)}
                onChange={(e) => updateNodeConfig(node.id, { priority: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                {[1, 2, 3, 4, 5, 6, 7].map((p) => (
                  <option key={p} value={p}>
                    P{p} {p === 1 ? '(Idle+1)' : p === 7 ? '(Highest)' : ''}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Stack Size">
              <select
                value={Number(cfg.stackSize ?? 4096)}
                onChange={(e) => updateNodeConfig(node.id, { stackSize: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={1024}>1 KB</option>
                <option value={2048}>2 KB</option>
                <option value={4096}>4 KB</option>
                <option value={8192}>8 KB</option>
                <option value={16384}>16 KB</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Loop Period">
              <select
                value={Number(cfg.periodMs ?? 20)}
                onChange={(e) => updateNodeConfig(node.id, { periodMs: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={5}>5 ms (200 Hz)</option>
                <option value={10}>10 ms (100 Hz)</option>
                <option value={20}>20 ms (50 Hz)</option>
                <option value={50}>50 ms (20 Hz)</option>
                <option value={100}>100 ms (10 Hz)</option>
                <option value={500}>500 ms (2 Hz)</option>
                <option value={1000}>1000 ms (1 Hz)</option>
              </select>
            </Field>
            <Field label="IPC Queue Depth">
              <select
                value={Number(cfg.queueDepth ?? 8)}
                onChange={(e) => updateNodeConfig(node.id, { queueDepth: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={4}>4 msgs</option>
                <option value={8}>8 msgs</option>
                <option value={16}>16 msgs</option>
                <option value={32}>32 msgs</option>
              </select>
            </Field>
          </div>
        </>
      )}

      {node.data.typeId === 'mcu8051_loop' && (
        <>
          <SectionTitle label="8051 Subsystem" />
          <Field label="Operating Mode">
            <select
              value={String(cfg.mcuMode ?? 'HEARTBEAT')}
              onChange={(e) =>
                updateNodeConfig(node.id, {
                  mcuMode: e.target.value as 'HEARTBEAT' | 'LOW_POWER_WAKE' | 'POLL_IO',
                })
              }
              className={SELECT_CLS}
            >
              <option value="HEARTBEAT">HEARTBEAT (LED / Watchdog)</option>
              <option value="LOW_POWER_WAKE">LOW_POWER_WAKE (Deep Sleep)</option>
              <option value="POLL_IO">POLL_IO (Sensor Scan)</option>
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Loop Rate">
              <select
                value={Number(cfg.loopHz ?? 100)}
                onChange={(e) => updateNodeConfig(node.id, { loopHz: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={1}>1 Hz</option>
                <option value={2}>2 Hz</option>
                <option value={10}>10 Hz</option>
                <option value={50}>50 Hz</option>
                <option value={100}>100 Hz</option>
                <option value={250}>250 Hz</option>
                <option value={500}>500 Hz</option>
                <option value={1000}>1000 Hz</option>
              </select>
            </Field>
            <Field label="Wake Pin">
              <select
                value={String(cfg.wakePin ?? 'J4-47')}
                onChange={(e) => updateNodeConfig(node.id, { wakePin: e.target.value })}
                className={SELECT_CLS}
              >
                <option value="J4-47">J4-47 (PWR_GPIO_0)</option>
                <option value="J4-48">J4-48 (PWR_GPIO_1)</option>
                <option value="J4-49">J4-49 (PWR_GPIO_2)</option>
                <option value="J4-50">J4-50 (PWR_GPIO_3)</option>
              </select>
            </Field>
          </div>
        </>
      )}

      {node.data.typeId === 'mailbox_ipc' && (
        <div className="space-y-2">
          <SectionTitle label="Mailbox IPC Bridge" />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Command ID (Hex)">
              <input
                type="number"
                min={0}
                max={255}
                value={Number(cfg.cmdId ?? 1)}
                onChange={(e) => updateNodeConfig(node.id, { cmdId: Number(e.target.value) })}
                className={INPUT_CLS}
              />
            </Field>
            <Field label="Timeout (ms)">
              <select
                value={Number(cfg.ipcTimeoutMs ?? 50)}
                onChange={(e) => updateNodeConfig(node.id, { ipcTimeoutMs: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={0}>0 ms (Async)</option>
                <option value={10}>10 ms</option>
                <option value={50}>50 ms</option>
                <option value={100}>100 ms</option>
                <option value={500}>500 ms</option>
              </select>
            </Field>
          </div>
          <Field label="Channel Name">
            <input
              type="text"
              value={String(cfg.channelName ?? 'vision_ctrl')}
              onChange={(e) => updateNodeConfig(node.id, { channelName: e.target.value })}
              className={INPUT_CLS}
            />
          </Field>
          <Field label="C Struct Name">
            <input
              type="text"
              value={String(cfg.structName ?? 'target_msg_t')}
              onChange={(e) => updateNodeConfig(node.id, { structName: e.target.value })}
              className={INPUT_CLS}
            />
          </Field>
          <CheckToggle
            label="Blocking Send (Wait ACK)"
            checked={Boolean(cfg.ipcBlocking)}
            onChange={(v) => updateNodeConfig(node.id, { ipcBlocking: v })}
          />
          <div className="border border-slate-200 rounded bg-slate-50 p-2 font-mono text-[10px] space-y-0.5 text-slate-700">
            <div className="text-slate-500">typedef struct {'{'}</div>
            {(cfg.structFields ?? []).map((f, idx) => (
              <div key={idx} className="pl-2">
                <span className="text-emerald-700">{f.type}</span> {f.name};
              </div>
            ))}
            <div className="text-slate-500">{'}'} {String(cfg.structName ?? 'target_msg_t')};</div>
          </div>
        </div>
      )}

      {node.data.category === 'peripherals' && (
        <>
          <SectionTitle label="Pinmux & Peripheral Config" />
          <Field label="J3 / J4 Physical Pin">
            <select
              value={String(cfg.pinId ?? '')}
              onChange={(e) => {
                const nextPin = PIN_BY_ID[e.target.value];
                updateNodeConfig(node.id, {
                  pinId: e.target.value,
                  pinFunc: nextPin?.altFunctions[0] ?? nextPin?.defaultFunc ?? 'GPIO',
                });
              }}
              className={SELECT_CLS}
            >
              {availPins.map((p) => {
                const inUse = (pinAllocations[p.id] ?? []).some((a) => a.nodeId !== node.id);
                return (
                  <option key={p.id} value={p.id}>
                    {p.id} · {p.name}
                    {p.reserved ? ' [RESERVED]' : inUse ? ' [CONFLICT]' : ''}
                  </option>
                );
              })}
            </select>
          </Field>

          {currentPinDef && (
            <Field label="Pinmux Function">
              <select
                value={String(cfg.pinFunc ?? currentPinDef.defaultFunc)}
                onChange={(e) => updateNodeConfig(node.id, { pinFunc: e.target.value })}
                className={SELECT_CLS}
              >
                {currentPinDef.altFunctions.map((fn) => (
                  <option key={fn} value={fn}>
                    {fn}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {node.data.typeId === 'gpio_pin' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Direction">
                  <select
                    value={String(cfg.direction ?? 'OUT')}
                    onChange={(e) => updateNodeConfig(node.id, { direction: e.target.value as 'OUT' | 'IN' })}
                    className={SELECT_CLS}
                  >
                    <option value="OUT">Output</option>
                    <option value="IN">Input</option>
                  </select>
                </Field>
                <Field label="Pull Resistor">
                  <select
                    value={String(cfg.pullMode ?? 'NONE')}
                    onChange={(e) => updateNodeConfig(node.id, { pullMode: e.target.value as 'NONE' | 'UP' | 'DOWN' })}
                    className={SELECT_CLS}
                  >
                    <option value="NONE">None (Floating)</option>
                    <option value="UP">Pull-Up</option>
                    <option value="DOWN">Pull-Down</option>
                  </select>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Active Level">
                  <select
                    value={String(cfg.activeLevel ?? 'HIGH')}
                    onChange={(e) => updateNodeConfig(node.id, { activeLevel: e.target.value as 'HIGH' | 'LOW' })}
                    className={SELECT_CLS}
                  >
                    <option value="HIGH">Active HIGH</option>
                    <option value="LOW">Active LOW</option>
                  </select>
                </Field>
                <Field label="Default State">
                  <select
                    value={Number(cfg.defaultState ?? 0)}
                    onChange={(e) => updateNodeConfig(node.id, { defaultState: Number(e.target.value) as 0 | 1 })}
                    className={SELECT_CLS}
                  >
                    <option value={0}>0 (LOW)</option>
                    <option value={1}>1 (HIGH)</option>
                  </select>
                </Field>
              </div>
            </>
          )}

          {node.data.typeId === 'pwm_out' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Frequency">
                  <select
                    value={Number(cfg.pwmFreqHz ?? 50)}
                    onChange={(e) => updateNodeConfig(node.id, { pwmFreqHz: Number(e.target.value) })}
                    className={SELECT_CLS}
                  >
                    <option value={50}>50 Hz (Servo)</option>
                    <option value={100}>100 Hz</option>
                    <option value={500}>500 Hz</option>
                    <option value={1000}>1 kHz (LED/Motor)</option>
                    <option value={5000}>5 kHz</option>
                    <option value={10000}>10 kHz</option>
                    <option value={25000}>25 kHz (Fan)</option>
                  </select>
                </Field>
                <Field label="Polarity">
                  <select
                    value={String(cfg.pwmPolarity ?? 'NORMAL')}
                    onChange={(e) => updateNodeConfig(node.id, { pwmPolarity: e.target.value as 'NORMAL' | 'INVERTED' })}
                    className={SELECT_CLS}
                  >
                    <option value="NORMAL">Normal</option>
                    <option value="INVERTED">Inverted</option>
                  </select>
                </Field>
              </div>
              <Field label={`Duty Cycle (${Number(cfg.pwmDutyPct ?? 7.5)}%)`}>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  max={100}
                  value={Number(cfg.pwmDutyPct ?? 7.5)}
                  onChange={(e) => updateNodeConfig(node.id, { pwmDutyPct: Number(e.target.value) })}
                  className={INPUT_CLS}
                />
              </Field>
            </>
          )}

          {node.data.typeId === 'i2c_master' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label="I2C Bus">
                  <select
                    value={String(cfg.i2cBus ?? '/dev/i2c-2')}
                    onChange={(e) => updateNodeConfig(node.id, { i2cBus: e.target.value })}
                    className={SELECT_CLS}
                  >
                    <option value="/dev/i2c-0">/dev/i2c-0</option>
                    <option value="/dev/i2c-1">/dev/i2c-1</option>
                    <option value="/dev/i2c-2">/dev/i2c-2</option>
                    <option value="/dev/i2c-3">/dev/i2c-3</option>
                  </select>
                </Field>
                <Field label="Bus Speed">
                  <select
                    value={Number(cfg.i2cSpeedHz ?? 400000)}
                    onChange={(e) => updateNodeConfig(node.id, { i2cSpeedHz: Number(e.target.value) })}
                    className={SELECT_CLS}
                  >
                    <option value={100000}>100 kHz (Standard)</option>
                    <option value={400000}>400 kHz (Fast)</option>
                    <option value={1000000}>1 MHz (Fast+)</option>
                  </select>
                </Field>
              </div>
              <Field label="Slave Address (7-bit Hex)">
                <input
                  type="text"
                  value={String(cfg.i2cAddr ?? '0x3C')}
                  onChange={(e) => updateNodeConfig(node.id, { i2cAddr: e.target.value })}
                  placeholder="0x3C"
                  className={INPUT_CLS}
                />
              </Field>
            </>
          )}

          {node.data.typeId === 'spi_master' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label="SPI Device">
                  <select
                    value={String(cfg.spiBus ?? '/dev/spidev2.0')}
                    onChange={(e) => updateNodeConfig(node.id, { spiBus: e.target.value })}
                    className={SELECT_CLS}
                  >
                    <option value="/dev/spidev1.0">/dev/spidev1.0</option>
                    <option value="/dev/spidev2.0">/dev/spidev2.0</option>
                    <option value="/dev/spidev3.0">/dev/spidev3.0</option>
                  </select>
                </Field>
                <Field label="Clock Speed">
                  <select
                    value={Number(cfg.spiClockHz ?? 10000000)}
                    onChange={(e) => updateNodeConfig(node.id, { spiClockHz: Number(e.target.value) })}
                    className={SELECT_CLS}
                  >
                    <option value={1000000}>1 MHz</option>
                    <option value={4000000}>4 MHz</option>
                    <option value={10000000}>10 MHz</option>
                    <option value={20000000}>20 MHz</option>
                    <option value={40000000}>40 MHz</option>
                  </select>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="SPI Mode">
                  <select
                    value={Number(cfg.spiMode ?? 0)}
                    onChange={(e) => updateNodeConfig(node.id, { spiMode: Number(e.target.value) as 0 | 1 | 2 | 3 })}
                    className={SELECT_CLS}
                  >
                    <option value={0}>Mode 0 (CPOL=0, CPHA=0)</option>
                    <option value={1}>Mode 1 (CPOL=0, CPHA=1)</option>
                    <option value={2}>Mode 2 (CPOL=1, CPHA=0)</option>
                    <option value={3}>Mode 3 (CPOL=1, CPHA=1)</option>
                  </select>
                </Field>
                <Field label="Bits / Word">
                  <select
                    value={Number(cfg.spiBitsPerWord ?? 8)}
                    onChange={(e) => updateNodeConfig(node.id, { spiBitsPerWord: Number(e.target.value) as 8 | 16 })}
                    className={SELECT_CLS}
                  >
                    <option value={8}>8-bit</option>
                    <option value={16}>16-bit</option>
                  </select>
                </Field>
              </div>
            </>
          )}

          {node.data.typeId === 'uart_comm' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label="UART Device">
                  <select
                    value={String(cfg.uartDev ?? '/dev/ttyS1')}
                    onChange={(e) => updateNodeConfig(node.id, { uartDev: e.target.value })}
                    className={SELECT_CLS}
                  >
                    <option value="/dev/ttyS1">/dev/ttyS1</option>
                    <option value="/dev/ttyS2">/dev/ttyS2</option>
                    <option value="/dev/ttyS3">/dev/ttyS3</option>
                    <option value="/dev/ttyS4">/dev/ttyS4</option>
                  </select>
                </Field>
                <Field label="Baud Rate">
                  <select
                    value={Number(cfg.baudRate ?? 115200)}
                    onChange={(e) => updateNodeConfig(node.id, { baudRate: Number(e.target.value) })}
                    className={SELECT_CLS}
                  >
                    <option value={9600}>9600</option>
                    <option value={19200}>19200</option>
                    <option value={38400}>38400</option>
                    <option value={57600}>57600</option>
                    <option value={115200}>115200</option>
                    <option value={921600}>921600</option>
                  </select>
                </Field>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <Field label="Data Bits">
                  <select
                    value={Number(cfg.uartDataBits ?? 8)}
                    onChange={(e) => updateNodeConfig(node.id, { uartDataBits: Number(e.target.value) as 7 | 8 })}
                    className={SELECT_CLS}
                  >
                    <option value={7}>7</option>
                    <option value={8}>8</option>
                  </select>
                </Field>
                <Field label="Parity">
                  <select
                    value={String(cfg.uartParity ?? 'NONE')}
                    onChange={(e) => updateNodeConfig(node.id, { uartParity: e.target.value as 'NONE' | 'EVEN' | 'ODD' })}
                    className={SELECT_CLS}
                  >
                    <option value="NONE">None</option>
                    <option value="EVEN">Even</option>
                    <option value="ODD">Odd</option>
                  </select>
                </Field>
                <Field label="Stop Bits">
                  <select
                    value={Number(cfg.uartStopBits ?? 1)}
                    onChange={(e) => updateNodeConfig(node.id, { uartStopBits: Number(e.target.value) as 1 | 2 })}
                    className={SELECT_CLS}
                  >
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                  </select>
                </Field>
              </div>
            </>
          )}

          {node.data.typeId === 'adc_read' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label="ADC Channel">
                  <select
                    value={String(cfg.adcChannel ?? 'ADC1')}
                    onChange={(e) => updateNodeConfig(node.id, { adcChannel: e.target.value })}
                    className={SELECT_CLS}
                  >
                    <option value="ADC1">ADC1 (GP10)</option>
                    <option value="ADC2">ADC2 (GP11)</option>
                    <option value="ADC3">ADC3 (GP26)</option>
                  </select>
                </Field>
                <Field label="Sample Rate">
                  <select
                    value={Number(cfg.sampleRateHz ?? 100)}
                    onChange={(e) => updateNodeConfig(node.id, { sampleRateHz: Number(e.target.value) })}
                    className={SELECT_CLS}
                  >
                    <option value={1}>1 Hz</option>
                    <option value={10}>10 Hz</option>
                    <option value={50}>50 Hz</option>
                    <option value={100}>100 Hz</option>
                    <option value={500}>500 Hz</option>
                    <option value={1000}>1 kHz</option>
                  </select>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Vref (mV)">
                  <select
                    value={Number(cfg.adcVrefMv ?? 1800)}
                    onChange={(e) => updateNodeConfig(node.id, { adcVrefMv: Number(e.target.value) })}
                    className={SELECT_CLS}
                  >
                    <option value={1800}>1800 mV (SG2000)</option>
                    <option value={3300}>3300 mV (Divider)</option>
                  </select>
                </Field>
                <Field label="Resolution">
                  <select
                    value={Number(cfg.adcResolutionBits ?? 12)}
                    onChange={() => updateNodeConfig(node.id, { adcResolutionBits: 12 })}
                    className={SELECT_CLS}
                  >
                    <option value={12}>12-bit SAR</option>
                  </select>
                </Field>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

const SELECT_CLS =
  'w-full h-7 px-2 font-mono text-[11px] border border-slate-300 rounded bg-white outline-none focus:border-[#107C41]';
const INPUT_CLS =
  'w-full h-7 px-2 font-mono text-[11px] border border-slate-300 rounded outline-none focus:border-[#107C41]';

function SectionTitle({ label }: { label: string }) {
  return (
    <div className="pt-1 pb-0.5 text-[10px] font-semibold text-slate-500 uppercase tracking-wider border-b border-slate-100">
      {label}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[10.5px] font-medium text-slate-600">{label}</span>
      {children}
    </label>
  );
}
