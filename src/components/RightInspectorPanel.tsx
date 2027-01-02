import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowSyncRegular,
  CameraOffRegular,
  CameraRegular,
  ChevronLeftRegular,
  ChevronRightRegular,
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
import { getPinsForPeripheral, isPinAccessibleBy8051, PIN_BY_ID } from '../shared/pinout.ts';
import { OsdDesignerModal } from './OsdDesignerModal.tsx';
import { CameraSetupModal } from './CameraSetupModal.tsx';
import { ClassLabelsEditor } from './ClassLabelsEditor.tsx';
import { RemoteModelBrowserModal } from './RemoteModelBrowserModal.tsx';
import { ScopedCodeEditor } from './ScopedCodeEditor.tsx';
import { WebUiEditorModal } from './WebUiEditorModal.tsx';
import { parseResPair } from '../shared/drc.ts';
import {
  CountLineConfig,
  CountZonePoint,
  CustomPortSpec,
  LiveDetectionsPacket,
  OsdLayer,
  WebUiDashboardVariant,
} from '../shared/types.ts';
import { DEFAULT_OSD_LAYERS, formatOsdLabel, resolveHudCoords } from '../shared/osdDefaults.ts';
import {
  buildOsdBitmapRuns,
  clampOsdFontScale,
  clampOsdThickness,
  getOsdBitmapTextSize,
  getOsdBracketArm,
} from '../shared/osdFont.ts';
import { Paintbrush } from 'lucide-react';
import { OV5647_SENSOR_CFG_DEFAULTS } from '../shared/nodeCatalog.ts';

const DEFAULT_PANEL_WIDTH = 320;
const MIN_PANEL_WIDTH = 280;
const MAX_PANEL_WIDTH = 640;

export function RightInspectorPanel() {
  const rightTab = useStudioStore((s) => s.rightTab);
  const setRightTab = useStudioStore((s) => s.setRightTab);

  const [collapsed, setCollapsed] = useState(false);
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
    <>
      {collapsed ? (
        <aside className="w-8 shrink-0 bg-white border-l border-slate-200 flex flex-col items-center h-full">
          <button
            type="button"
            onClick={() => {
              setRightTab('preview');
              setCollapsed(false);
            }}
            title="Expand Camera Preview"
            aria-label="Expand Camera Preview"
            className={`w-8 h-8 shrink-0 flex items-center justify-center border-b border-slate-200 transition-colors ${
              rightTab === 'preview'
                ? 'text-[#107C41] bg-[#F0FDF4]'
                : 'text-slate-500 hover:bg-[#F0FDF4] hover:text-[#107C41]'
            }`}
          >
            <CameraRegular className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setRightTab('properties');
              setCollapsed(false);
            }}
            title="Expand Node Properties"
            aria-label="Expand Node Properties"
            className={`w-8 h-8 shrink-0 flex items-center justify-center border-b border-slate-200 transition-colors ${
              rightTab === 'properties'
                ? 'text-[#107C41] bg-[#F0FDF4]'
                : 'text-slate-500 hover:bg-[#F0FDF4] hover:text-[#107C41]'
            }`}
          >
            <OptionsRegular className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            title="Expand Camera Preview & Node Properties"
            aria-label="Expand Camera Preview & Node Properties"
            className="flex-1 w-full flex flex-col items-center justify-start gap-2.5 pt-3 pb-4 hover:bg-[#F0FDF4] text-[#0F172A] hover:text-[#107C41] transition-colors cursor-pointer select-none"
          >
            <ChevronLeftRegular className="w-3.5 h-3.5 shrink-0" />
            <span
              className="text-[10.5px] font-semibold tracking-wide whitespace-nowrap"
              style={{ writingMode: 'vertical-rl' }}
            >
              Camera Preview &amp; Node Properties
            </span>
          </button>
        </aside>
      ) : null}

      <aside
        style={collapsed ? undefined : { width: panelWidth }}
        className={
          collapsed
            ? 'hidden'
            : 'relative shrink-0 bg-white border-l border-slate-200 flex flex-col h-full overflow-hidden'
        }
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
            onClick={() => setCollapsed(true)}
            title="Collapse Camera Preview & Node Properties"
            aria-label="Collapse Camera Preview & Node Properties"
            className="p-1 text-slate-500 hover:text-[#107C41] shrink-0 rounded hover:bg-[#F0FDF4]"
          >
            <ChevronRightRegular className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* Keep CameraPreviewTab mounted so live RTSP/WebRTC streaming is never disconnected when switching tabs or collapsing */}
          <div className={rightTab === 'preview' ? 'block h-full' : 'hidden'}>
            <CameraPreviewTab />
          </div>
          {rightTab === 'properties' && <NodePropertiesTab />}
        </div>
      </aside>
    </>
  );
}

function CameraPreviewTab() {
  const project = useStudioStore((s) => s.project);
  const nodes = useStudioStore((s) => s.nodes);
  const telemetry = useStudioStore((s) => s.telemetry);
  const boardStatus = useStudioStore((s) => s.boardStatus);
  const liveDetections = useStudioStore((s) => s.liveDetections);
  const connectMqttBridge = useStudioStore((s) => s.connectMqttBridge);
  const pushConsoleLog = useStudioStore((s) => s.pushConsoleLog);

  const rtspNode = useMemo(() => nodes.find((n) => n.data.typeId === 'rtsp_server'), [nodes]);
  const osdNode = useMemo(() => nodes.find((n) => n.data.typeId === 'osd_overlay'), [nodes]);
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
  const edges = useStudioStore((s) => s.edges);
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
  const setViewMode = useStudioStore((s) => s.setViewMode);
  const [remoteBrowserOpen, setRemoteBrowserOpen] = useState(false);
  const [remoteHint, setRemoteHint] = useState<string | null>(null);
  const [camCheckBusy, setCamCheckBusy] = useState(false);
  const [camSetupOpen, setCamSetupOpen] = useState(false);
  const [camCheckError, setCamCheckError] = useState<string | null>(null);
  const [camCheckResult, setCamCheckResult] = useState<{
    detected?: boolean;
    sensorCfgLink?: string;
    ispBinLink?: string;
  } | null>(null);

  const runCameraCheck = useCallback(async () => {
    if (!boardStatus.sshOk || camCheckBusy) return;
    setCamCheckBusy(true);
    setCamCheckError(null);
    try {
      const resp = await fetch('/api/board/camera/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardIp: project.boardIp || '192.168.42.1',
          sshUser: project.sshUser || 'root',
          sshPort: project.sshPort || 22,
          action: 'detect',
          connector: 'J2',
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        detected?: boolean;
        sensorCfgLink?: string;
        ispBinLink?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setCamCheckError(data.error || `Camera check failed (HTTP ${resp.status})`);
        return;
      }
      setCamCheckResult({
        detected: data.detected,
        sensorCfgLink: data.sensorCfgLink,
        ispBinLink: data.ispBinLink,
      });
    } catch (err) {
      setCamCheckError((err as Error).message || 'Camera check failed.');
    } finally {
      setCamCheckBusy(false);
    }
  }, [boardStatus.sshOk, camCheckBusy, project.boardIp, project.sshPort, project.sshUser]);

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
              value="OV5647 (2MP Milk-V Duo S)"
              className={SELECT_CLS}
            >
              <option value="OV5647 (2MP Milk-V Duo S)">OV5647 (2MP Milk-V Duo S)</option>
            </select>
          </Field>
          <SectionTitle label="Sensor Configuration (read-only)" />
          <div className="space-y-1 rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px]">
            {[
              ['Source', '/mnt/data/sensor_cfg.ini (board)'],
              ['I2C Bus', String(OV5647_SENSOR_CFG_DEFAULTS.busId)],
              ['I2C Address', OV5647_SENSOR_CFG_DEFAULTS.i2cAddr],
              ['MIPI Device', String(OV5647_SENSOR_CFG_DEFAULTS.mipiDev)],
              ['MIPI Lanes (lane_id)', OV5647_SENSOR_CFG_DEFAULTS.laneId],
              ['PN Swap', OV5647_SENSOR_CFG_DEFAULTS.pnSwap],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-2">
                <span className="text-slate-500">{k}</span>
                <span className="font-mono text-slate-700">{v}</span>
              </div>
            ))}
          </div>
          <p className="mt-1 text-[10px] leading-tight text-slate-400">
            Defaults shown; the device loads the live values from /mnt/data/sensor_cfg.ini at boot.
          </p>

          <SectionTitle label="Board Camera Tools (J2)" />
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={!boardStatus.sshOk || camCheckBusy}
                onClick={() => void runCameraCheck()}
                className="h-7 px-2 text-[10.5px] font-medium bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed rounded flex items-center justify-center gap-1"
              >
                <ArrowSyncRegular className={`w-3.5 h-3.5 ${camCheckBusy ? 'animate-spin' : ''}`} />
                <span>{camCheckBusy ? 'Checking...' : 'Check Camera'}</span>
              </button>
              <button
                type="button"
                disabled={!boardStatus.sshOk}
                onClick={() => setCamSetupOpen(true)}
                className="h-7 px-2 text-[10.5px] font-semibold bg-[#107C41] hover:bg-[#0C5E31] disabled:opacity-50 disabled:cursor-not-allowed text-white rounded flex items-center justify-center gap-1"
              >
                <CameraRegular className="w-3.5 h-3.5" />
                <span>Camera Setup</span>
              </button>
            </div>

            {!boardStatus.sshOk && (
              <p className="text-[10px] leading-tight text-amber-700">
                Connect SSH to your Milk-V Duo S in the top Device menu to check or configure the camera.
              </p>
            )}

            {camCheckError && (
              <div className="rounded border border-rose-200 bg-rose-50 px-2 py-1.5 text-[10px] text-rose-700">
                {camCheckError}
              </div>
            )}

            {camCheckResult && (
              <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5 space-y-1 text-[10px] font-mono">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">I2C2 (0x36)</span>
                  <span
                    className={
                      camCheckResult.detected
                        ? 'text-emerald-700 font-semibold'
                        : 'text-amber-700 font-semibold'
                    }
                  >
                    {camCheckResult.detected ? 'DETECTED' : 'NOT FOUND'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 shrink-0">sensor_cfg.ini</span>
                  <span
                    className={`truncate ${
                      camCheckResult.sensorCfgLink?.includes('OV5647_J2')
                        ? 'text-emerald-700 font-semibold'
                        : 'text-amber-700 font-semibold'
                    }`}
                    title={camCheckResult.sensorCfgLink || '(missing)'}
                  >
                    {camCheckResult.sensorCfgLink || '(missing)'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 shrink-0">cvi_sdr_bin</span>
                  <span
                    className={`truncate ${
                      camCheckResult.ispBinLink?.includes('cvi_sdr_bin_OV5647.bin')
                        ? 'text-emerald-700 font-semibold'
                        : 'text-amber-700 font-semibold'
                    }`}
                    title={camCheckResult.ispBinLink || '(missing)'}
                  >
                    {camCheckResult.ispBinLink || '(missing)'}
                  </span>
                </div>
              </div>
            )}
          </div>

          <CameraSetupModal
            open={camSetupOpen}
            boardIp={project.boardIp || '192.168.42.1'}
            sshUser={project.sshUser || 'root'}
            sshPort={project.sshPort || 22}
            sshOk={boardStatus.sshOk}
            onClose={() => setCamSetupOpen(false)}
            onConfigured={({ sensorCfgLink, ispBinLink }) => {
              setCamCheckResult((prev) => ({
                detected: prev?.detected,
                sensorCfgLink: sensorCfgLink ?? prev?.sensorCfgLink,
                ispBinLink: ispBinLink ?? prev?.ispBinLink,
              }));
            }}
          />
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
              <option value="1920x1080">1920×1080 (1080p)</option>
            </select>
          </Field>
          <Field label="Frame Rate (FPS)">
            <select
              value={Number(cfg.fps ?? 30)}
              onChange={(e) => updateNodeConfig(node.id, { fps: Number(e.target.value) })}
              className={SELECT_CLS}
            >
              <option value={30}>30 FPS</option>
            </select>
          </Field>
          <Field label="Raw Pixel Format">
            <select
              value={String(cfg.rawFormat ?? 'RAW12')}
              onChange={(e) => updateNodeConfig(node.id, { rawFormat: e.target.value as 'RAW10' | 'RAW12' })}
              className={SELECT_CLS}
            >
              <option value="RAW12">BAYER RAW12</option>
              <option value="RAW10">BAYER RAW10</option>
            </select>
          </Field>
        </>
      )}

      {node.data.typeId === 'isp_proc' && (
        <>
          <SectionTitle label="ISP Configuration" />
          <Field label="WDR / Dynamic Range">
            <select
              value={String(cfg.ispWdrMode ?? 'NONE')}
              onChange={(e) =>
                updateNodeConfig(node.id, {
                  ispWdrMode: e.target.value as 'NONE' | '2F_HDR',
                })
              }
              className={SELECT_CLS}
            >
              <option value="NONE">Linear (SDR)</option>
              <option value="2F_HDR">2-Frame HDR</option>
            </select>
          </Field>
          <div className="space-y-1.5 pt-1">
            <div className="text-[10.5px] font-semibold text-slate-600 uppercase tracking-wider">
              ISP Blocks
            </div>
            <CheckToggle label="3A (AE / AWB / AF)" checked={cfg.enable3A !== false} onChange={(v) => updateNodeConfig(node.id, { enable3A: v })} />
            <CheckToggle label="3DNR Noise Reduction" checked={cfg.enable3DNR !== false} onChange={(v) => updateNodeConfig(node.id, { enable3DNR: v })} />
            <CheckToggle label="Dehaze Filter" checked={Boolean(cfg.enableDehaze)} onChange={(v) => updateNodeConfig(node.id, { enableDehaze: v })} />
          </div>
        </>
      )}

      {node.data.typeId === 'vpss_proc' && (
        <>
          <SectionTitle label="VPSS Multi-Channel" />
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
          <p className="text-[10px] leading-tight text-slate-400">
            When enabled, the chn2 output port becomes available for DMA_PULL wiring.
          </p>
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
          <div className="space-y-1.5 pt-2">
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

      {node.data.typeId === 'venc_enc' && (() => {
        const vencCodec = String(cfg.codec ?? 'H.264');
        const isMjpeg = vencCodec === 'MJPEG';
        const isVenc1 = node.data.instanceName === 'VENC_1';
        const rcValue = String(cfg.rcMode ?? 'CBR');
        return (
        <>
          <SectionTitle label="Hardware Video Encoder" />
          <div className={isMjpeg && isVenc1 ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-2'}>
            <Field label="Codec">
              <select
                value={vencCodec}
                onChange={(e) => {
                  const nextCodec = e.target.value as 'H.264' | 'H.265' | 'MJPEG';
                  const patch: Partial<typeof cfg> = { codec: nextCodec };
                  if (nextCodec === 'MJPEG' && rcValue === 'AVBR') {
                    patch.rcMode = 'CBR';
                  }
                  updateNodeConfig(node.id, patch);
                }}
                className={SELECT_CLS}
              >
                <option value="H.264">H.264 (AVC) — RTSP / MP4</option>
                <option value="MJPEG">MJPEG — JPEG Snapshot</option>
                <option value="H.265">H.265 (HEVC) — Encode only</option>
              </select>
            </Field>
            {!(isMjpeg && isVenc1) && (
              <Field label="Rate Control">
                <select
                  value={isMjpeg && rcValue === 'AVBR' ? 'CBR' : rcValue}
                  onChange={(e) => updateNodeConfig(node.id, { rcMode: e.target.value as 'CBR' | 'VBR' | 'AVBR' })}
                  className={SELECT_CLS}
                >
                  <option value="CBR">CBR (Constant)</option>
                  <option value="VBR">VBR (Variable)</option>
                  {!isMjpeg && <option value="AVBR">AVBR (Adaptive)</option>}
                </select>
              </Field>
            )}
          </div>
          {vencCodec === 'H.265' && (
            <p className="text-[10px] leading-tight text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
              Built-in RTSP (RFC-6184) and MP4 muxer support <code className="font-mono">H.264</code> only; Snapshot supports <code className="font-mono">MJPEG</code> only. H.265 triggers a DRC error when wired to RTSP or Recorder.
            </p>
          )}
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
              </select>
            </Field>
            <Field label="Target FPS">
              <select
                value={Number(cfg.fps ?? 30)}
                onChange={(e) => updateNodeConfig(node.id, { fps: Number(e.target.value) })}
                className={SELECT_CLS}
              >
                <option value={30}>30 FPS</option>
              </select>
            </Field>
          </div>
          {isMjpeg && isVenc1 ? (
            <>
              <Field label="JPEG Quality (Qfactor 1–99)">
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={Number(cfg.jpegQuality ?? 80)}
                  onChange={(e) =>
                    updateNodeConfig(node.id, {
                      jpegQuality: Math.max(1, Math.min(99, Number(e.target.value) || 80)),
                    })
                  }
                  className={INPUT_CLS}
                />
              </Field>
              <p className="text-[10px] leading-tight text-slate-500">
                VENC_1 MJPEG uses hardware <code className="font-mono">FIXQP</code> mode (Qfactor) for JPEG snapshots. Rate control, bitrate, and GOP do not apply to MJPEG on VENC_1.
              </p>
            </>
          ) : (
            <div className={isMjpeg ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-2'}>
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
              {!isMjpeg && (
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
              )}
            </div>
          )}
        </>
        );
      })()}

      {node.data.typeId === 'rtsp_server' && (
        <>
          <SectionTitle label="RTSP Streaming Server" />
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
          {node.data.typeId === 'scrfd_detector' ? (
            <Field label="Input Tensor">
              <select
                value={String(cfg.inputSize ?? '768x432')}
                onChange={(e) => updateNodeConfig(node.id, { inputSize: e.target.value })}
                className={SELECT_CLS}
              >
                <option value="768x432">768×432 (SCRFD)</option>
                <option value="640x640">640×640</option>
                <option value="416x416">416×416</option>
                <option value="320x320">320×320</option>
                <option value="224x224">224×224</option>
              </select>
            </Field>
          ) : (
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
                  value={String(cfg.inputSize ?? '640x640')}
                  onChange={(e) => updateNodeConfig(node.id, { inputSize: e.target.value })}
                  className={SELECT_CLS}
                >
                  <option value="224x224">224×224</option>
                  <option value="320x320">320×320</option>
                  <option value="416x416">416×416</option>
                  <option value="640x640">640×640</option>
                </select>
              </Field>
            </div>
          )}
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
              Fixed architecture: <code className="font-mono">CVI_TDL_SUPPORTED_MODEL_SCRFDFACE</code> (1 class:{' '}
              <code className="font-mono">face</code>) using <code className="font-mono">CVI_TDL_FaceDetection()</code>.
              Precision follows the selected <code className="font-mono">.cvimodel</code> file. Set{' '}
              <strong>VPSS Chn0 Res</strong> to match <strong>Input Tensor</strong>.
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
          <ScopedCodeEditor
            title={`FreeRTOS Task: vTask_${node.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`}
            nodeId={node.id}
            scope="little_core"
            nodeKind="task"
            language="c"
            height={170}
            value={String(
              cfg.customCode ??
                `/* Runs inside while(1) of vTask_${node.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')} */\n/* Access IPC structs & FreeRTOS handles via autocomplete */\n`
            )}
            onChange={(next) => updateNodeConfig(node.id, { customCode: next })}
          />
        </>
      )}

      {node.data.typeId === 'freertos_mutex' && (
        <>
          <SectionTitle label="FreeRTOS Mutex (Little Core)" />
          <p className="text-[10.5px] text-slate-600 leading-snug">
            Creates handle{' '}
            <code className="font-mono text-emerald-700">
              g_mtx_{node.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}
            </code>{' '}
            via <code className="font-mono">xSemaphoreCreateMutex()</code>. Wire only to Little Core FreeRTOS tasks/timers.
          </p>
          <Field label="Description / Protected Resource">
            <input
              type="text"
              value={String(cfg.description ?? 'Shared I2C/SPI bus lock')}
              onChange={(e) => updateNodeConfig(node.id, { description: e.target.value })}
              className={INPUT_CLS}
            />
          </Field>
        </>
      )}

      {node.data.typeId === 'freertos_semaphore' && (
        <>
          <SectionTitle label="FreeRTOS Semaphore (Little Core)" />
          <p className="text-[10.5px] text-slate-600 leading-snug">
            Creates handle{' '}
            <code className="font-mono text-emerald-700">
              g_sem_{node.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}
            </code>
            . Use <code className="font-mono">xSemaphoreGiveFromISR()</code> from ISR blocks or{' '}
            <code className="font-mono">xSemaphoreTake()</code> in tasks.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Semaphore Type">
              <select
                value={String(cfg.semType ?? 'BINARY')}
                onChange={(e) =>
                  updateNodeConfig(node.id, { semType: e.target.value as 'BINARY' | 'COUNTING' })
                }
                className={SELECT_CLS}
              >
                <option value="BINARY">Binary</option>
                <option value="COUNTING">Counting</option>
              </select>
            </Field>
            <Field label="Max Count">
              <input
                type="number"
                min={1}
                max={255}
                disabled={cfg.semType !== 'COUNTING'}
                value={Number(cfg.semMaxCount ?? 10)}
                onChange={(e) =>
                  updateNodeConfig(node.id, { semMaxCount: Math.max(1, Number(e.target.value) || 1) })
                }
                className={INPUT_CLS}
              />
            </Field>
          </div>
        </>
      )}

      {node.data.typeId === 'freertos_queue' && (
        <>
          <SectionTitle label="FreeRTOS Queue (Little Core)" />
          <p className="text-[10.5px] text-slate-600 leading-snug">
            Creates handle{' '}
            <code className="font-mono text-emerald-700">
              g_que_{node.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}
            </code>{' '}
            via <code className="font-mono">xQueueCreate()</code>.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Queue Depth">
              <input
                type="number"
                min={1}
                max={256}
                value={Number(cfg.queueDepth ?? 8)}
                onChange={(e) =>
                  updateNodeConfig(node.id, { queueDepth: Math.max(1, Number(e.target.value) || 8) })
                }
                className={INPUT_CLS}
              />
            </Field>
            <Field label="Item C Type">
              <select
                value={String(cfg.itemType ?? 'uint32_t')}
                onChange={(e) => updateNodeConfig(node.id, { itemType: e.target.value })}
                className={SELECT_CLS}
              >
                <option value="uint8_t">uint8_t</option>
                <option value="uint16_t">uint16_t</option>
                <option value="uint32_t">uint32_t</option>
                <option value="int32_t">int32_t</option>
                <option value="float">float</option>
              </select>
            </Field>
          </div>
        </>
      )}

      {node.data.typeId === 'freertos_timer' && (
        <>
          <SectionTitle label="FreeRTOS Software Timer" />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Period (ms)">
              <input
                type="number"
                min={1}
                max={60000}
                value={Number(cfg.periodMs ?? 500)}
                onChange={(e) =>
                  updateNodeConfig(node.id, { periodMs: Math.max(1, Number(e.target.value) || 500) })
                }
                className={INPUT_CLS}
              />
            </Field>
            <Field label="Reload Mode">
              <select
                value={cfg.timerAutoReload !== false ? 'AUTO' : 'ONESHOT'}
                onChange={(e) =>
                  updateNodeConfig(node.id, { timerAutoReload: e.target.value === 'AUTO' })
                }
                className={SELECT_CLS}
              >
                <option value="AUTO">Auto-reload</option>
                <option value="ONESHOT">One-shot</option>
              </select>
            </Field>
          </div>
          <ScopedCodeEditor
            title={`Timer Callback: vTimerCb_${node.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`}
            nodeId={node.id}
            scope="little_core"
            nodeKind="timer"
            language="c"
            height={150}
            value={String(cfg.customCode ?? `/* Timer callback (keep short & non-blocking) */\n`)}
            onChange={(next) => updateNodeConfig(node.id, { customCode: next })}
          />
        </>
      )}

      {node.data.typeId === 'freertos_isr' && (
        <>
          <SectionTitle label="FreeRTOS External Interrupt / ISR" />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Trigger Edge">
              <select
                value={String(cfg.isrEdge ?? 'RISING')}
                onChange={(e) =>
                  updateNodeConfig(node.id, {
                    isrEdge: e.target.value as 'RISING' | 'FALLING' | 'BOTH',
                  })
                }
                className={SELECT_CLS}
              >
                <option value="RISING">Rising Edge</option>
                <option value="FALLING">Falling Edge</option>
                <option value="BOTH">Both Edges</option>
              </select>
            </Field>
            <Field label="Pin Label">
              <input
                type="text"
                value={String(cfg.pinId ?? 'J4-31')}
                onChange={(e) => updateNodeConfig(node.id, { pinId: e.target.value })}
                className={INPUT_CLS}
              />
            </Field>
          </div>
          <ScopedCodeEditor
            title={`ISR Handler: ext_isr_${node.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`}
            nodeId={node.id}
            scope="little_core"
            nodeKind="isr"
            language="c"
            height={150}
            value={String(
              cfg.customCode ??
                `BaseType_t woken = pdFALSE;\n/* Use *FromISR APIs only */\nportYIELD_FROM_ISR(woken);\n`
            )}
            onChange={(next) => updateNodeConfig(node.id, { customCode: next })}
          />
        </>
      )}

      {node.data.typeId === 'mjpeg_stream' && (
        <>
          <SectionTitle label="MJPEG / WebRTC Browser Stream" />
          <Field label="Protocol">
            <select
              value={String(cfg.streamProtocol ?? 'BOTH')}
              onChange={(e) =>
                updateNodeConfig(node.id, {
                  streamProtocol: e.target.value as 'MJPEG' | 'WebRTC' | 'BOTH',
                })
              }
              className={SELECT_CLS}
            >
              <option value="BOTH">MJPEG + WebRTC Bridge</option>
              <option value="MJPEG">MJPEG HTTP Stream</option>
              <option value="WebRTC">WebRTC H.264</option>
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Target FPS">
              <input
                type="number"
                min={1}
                max={30}
                value={Number(cfg.mjpegFps ?? 10)}
                onChange={(e) =>
                  updateNodeConfig(node.id, {
                    mjpegFps: Math.max(1, Math.min(30, Number(e.target.value) || 10)),
                  })
                }
                className={INPUT_CLS}
              />
            </Field>
            <Field label="JPEG Quality (1–31)">
              <input
                type="number"
                min={1}
                max={31}
                value={Number(cfg.mjpegQuality ?? 5)}
                onChange={(e) =>
                  updateNodeConfig(node.id, {
                    mjpegQuality: Math.max(1, Math.min(31, Number(e.target.value) || 5)),
                  })
                }
                className={INPUT_CLS}
              />
            </Field>
          </div>
          <p className="text-[10px] text-slate-500">
            Served via <code className="font-mono">/api/stream/mjpeg</code> using host <code className="font-mono">ffmpeg</code>.
          </p>
        </>
      )}

      {node.data.typeId === 'storage_recorder' && (
        <>
          <SectionTitle label="Snapshot / Video Recorder" />
          <Field label="Mode">
            <select
              value={String(cfg.recordMode ?? 'SNAPSHOT') === 'VIDEO' ? 'VIDEO' : 'SNAPSHOT'}
              onChange={(e) =>
                updateNodeConfig(node.id, {
                  recordMode: e.target.value as 'SNAPSHOT' | 'VIDEO',
                })
              }
              className={SELECT_CLS}
            >
              <option value="SNAPSHOT">JPEG Snapshot (.jpg)</option>
              <option value="VIDEO">Video Segment (.mp4)</option>
            </select>
          </Field>
          <p className="text-[10px] leading-tight text-slate-500">
            Trigger is controlled by the <code className="font-mono">Trigger</code> input port: when unconnected, recording starts automatically after warmup; when wired to a detector/event, it waits for a trigger event.
          </p>
          <Field label="Target Board Folder">
            <input
              type="text"
              value={String(cfg.recordDir ?? '/mnt/data/recordings')}
              onChange={(e) => updateNodeConfig(node.id, { recordDir: e.target.value })}
              className={INPUT_CLS}
            />
          </Field>
          {String(cfg.recordMode ?? 'SNAPSHOT') === 'VIDEO' ? (
            <>
              <Field label="Duration (sec)">
                <input
                  type="number"
                  min={1}
                  max={3600}
                  value={Number(cfg.recordDurationSec ?? 30)}
                  onChange={(e) =>
                    updateNodeConfig(node.id, {
                      recordDurationSec: Math.max(1, Math.min(3600, Number(e.target.value) || 30)),
                    })
                  }
                  className={INPUT_CLS}
                />
              </Field>
              <p className="text-[10px] text-slate-500">
                Records one complete <code className="font-mono">.mp4</code> (H.264) video on the board for the set duration, then stops. File is never overwritten or auto-deleted. Requires <code className="font-mono">VENC_1</code> Codec = H.264.
              </p>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Interval (sec)">
                  <input
                    type="number"
                    min={1}
                    max={3600}
                    value={Number(cfg.recordIntervalSec ?? 10)}
                    onChange={(e) =>
                      updateNodeConfig(node.id, { recordIntervalSec: Math.max(1, Number(e.target.value) || 10) })
                    }
                    className={INPUT_CLS}
                  />
                </Field>
                <Field label="Max Files">
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={Number(cfg.maxFiles ?? 200)}
                    onChange={(e) =>
                      updateNodeConfig(node.id, { maxFiles: Math.max(1, Number(e.target.value) || 200) })
                    }
                    className={INPUT_CLS}
                  />
                </Field>
              </div>
              <p className="text-[10px] text-slate-500">
                Saves <code className="font-mono">.jpg</code> snapshots and stops after reaching Max Files. Requires <code className="font-mono">VENC_1</code> Codec = MJPEG.
              </p>
            </>
          )}
        </>
      )}

      {node.data.typeId === 'mqtt_publisher' && (
        <>
          <SectionTitle label="MQTT Publisher (Big Core)" />
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <Field label="Broker Host">
                <input
                  type="text"
                  value={String(cfg.mqttHost ?? '127.0.0.1')}
                  onChange={(e) => updateNodeConfig(node.id, { mqttHost: e.target.value })}
                  className={INPUT_CLS}
                />
              </Field>
            </div>
            <Field label="Port">
              <input
                type="number"
                min={1}
                max={65535}
                value={Number(cfg.mqttPort ?? 1883)}
                onChange={(e) =>
                  updateNodeConfig(node.id, { mqttPort: Number(e.target.value) || 1883 })
                }
                className={INPUT_CLS}
              />
            </Field>
          </div>
          <Field label="Publish Topic">
            <input
              type="text"
              value={String(cfg.mqttTopic ?? 'duos/detections')}
              onChange={(e) => updateNodeConfig(node.id, { mqttTopic: e.target.value })}
              className={INPUT_CLS}
            />
          </Field>
          <CheckToggle
            label="Include Raw BBox JSON"
            checked={cfg.mqttIncludeRawJson !== false}
            onChange={(v) => updateNodeConfig(node.id, { mqttIncludeRawJson: v })}
          />
          <p className="text-[10px] text-slate-500 leading-snug">
            Explicit 1:1 representation of the built-in <code className="font-mono">duos_mqttd</code> telemetry &amp; detection publisher.
          </p>
        </>
      )}

      {node.data.typeId === 'web_ui_sink' && (
        <WebUiSinkInspector
          nodeId={node.id}
          instanceName={node.data.instanceName}
          selectedVariantId={typeof cfg.webUiLayoutId === 'string' ? cfg.webUiLayoutId : undefined}
          onChangeVariant={(variantId) => updateNodeConfig(node.id, { webUiLayoutId: variantId })}
        />
      )}

      {node.data.typeId === 'object_counter' && (
        <ObjectCounterInspector
          config={cfg}
          onChange={(patch) => updateNodeConfig(node.id, patch)}
        />
      )}

      {node.data.typeId === 'bigcore_custom_fn' && (
        <BigCoreCustomFnInspector
          nodeId={node.id}
          instanceName={node.data.instanceName}
          config={cfg}
          onChange={(patch) => updateNodeConfig(node.id, patch)}
        />
      )}

      {node.data.typeId === 'mcu8051_loop' && (
        <>
          <SectionTitle label="8051 Subsystem (DW8051)" />
          <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] text-amber-900 leading-snug">
            <strong>SG2000 Hardware Scope:</strong> 8051 only accesses PWR/RTC pins{' '}
            <code className="font-mono">J4-47..J4-50</code> (<code className="font-mono">PWR_GPIO_0..3</code>,{' '}
            <code className="font-mono">MCU_I2C</code>, <code className="font-mono">PWR_UART0</code>). PWM/SPI/ADC/I2S are not accessible from 8051.
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Operating Mode">
              <select
                value={String(cfg.mcuMode ?? 'HEARTBEAT')}
                onChange={(e) =>
                  updateNodeConfig(node.id, {
                    mcuMode: e.target.value as 'HEARTBEAT' | 'LOW_POWER_WAKE' | 'POLL_IO' | 'CUSTOM',
                  })
                }
                className={SELECT_CLS}
              >
                <option value="HEARTBEAT">HEARTBEAT (LED / WDT)</option>
                <option value="LOW_POWER_WAKE">LOW_POWER_WAKE (Sleep)</option>
                <option value="POLL_IO">POLL_IO (PWR Scan)</option>
                <option value="CUSTOM">CUSTOM (C / ASM)</option>
              </select>
            </Field>
            <Field label="Code Language">
              <select
                value={String(cfg.mcuCodeLang ?? 'c')}
                onChange={(e) =>
                  updateNodeConfig(node.id, { mcuCodeLang: e.target.value as 'c' | 'asm51' })
                }
                className={SELECT_CLS}
              >
                <option value="c">C (SDCC)</option>
                <option value="asm51">8051 Assembly</option>
              </select>
            </Field>
          </div>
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
            <Field label="Wake Pin (PWR Domain)">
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
          <ScopedCodeEditor
            title={`8051 Loop (${(cfg.mcuCodeLang ?? 'c') === 'asm51' ? 'ASM51' : 'SDCC C'})`}
            nodeId={node.id}
            scope="mcu_8051"
            nodeKind="mcu8051"
            language={cfg.mcuCodeLang === 'asm51' ? 'asm51' : 'c'}
            height={170}
            value={String(
              cfg.customCode ??
                (cfg.mcuCodeLang === 'asm51'
                  ? `; Embedded in __asm ... __endasm;\nCPL P1.0\nNOP\n`
                  : `/* Runs inside 8051 while(1) loop */\nP1 ^= 0x01;\n`)
            )}
            onChange={(next) => updateNodeConfig(node.id, { customCode: next })}
          />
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
          {(() => {
            const linkedTo8051 = edges.some((e) => {
              const otherId = e.source === node.id ? e.target : e.target === node.id ? e.source : null;
              if (!otherId) return false;
              return nodes.find((n) => n.id === otherId)?.data.typeId === 'mcu8051_loop';
            });
            if (!linkedTo8051 || isPinAccessibleBy8051(String(cfg.pinId ?? ''))) return null;
            return (
              <div className="rounded border border-rose-300 bg-rose-50 px-2 py-1.5 text-[10px] text-rose-800 leading-snug">
                <strong>8051 Pin Error:</strong> Connected to 8051 but <code className="font-mono">{String(cfg.pinId ?? 'unset')}</code> is outside the PWR/RTC domain. Use <code className="font-mono">J4-47..J4-50</code>.
              </div>
            );
          })()}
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
                    {isPinAccessibleBy8051(p.id) ? ' [PWR/8051]' : ''}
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
          {node.data.typeId === 'i2s_audio' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Sample Rate">
                  <select
                    value={Number(cfg.i2sSampleRate ?? 16000)}
                    onChange={(e) =>
                      updateNodeConfig(node.id, {
                        i2sSampleRate: Number(e.target.value) as 8000 | 16000 | 32000 | 44100 | 48000,
                      })
                    }
                    className={SELECT_CLS}
                  >
                    <option value={8000}>8 kHz</option>
                    <option value={16000}>16 kHz (Voice)</option>
                    <option value={32000}>32 kHz</option>
                    <option value={44100}>44.1 kHz</option>
                    <option value={48000}>48 kHz (PCM)</option>
                  </select>
                </Field>
                <Field label="Bit Depth">
                  <select
                    value={Number(cfg.i2sBitDepth ?? 16)}
                    onChange={(e) =>
                      updateNodeConfig(node.id, {
                        i2sBitDepth: Number(e.target.value) as 16 | 24 | 32,
                      })
                    }
                    className={SELECT_CLS}
                  >
                    <option value={16}>16-bit</option>
                    <option value={24}>24-bit</option>
                    <option value={32}>32-bit</option>
                  </select>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Channels">
                  <select
                    value={Number(cfg.i2sChannels ?? 2)}
                    onChange={(e) =>
                      updateNodeConfig(node.id, { i2sChannels: Number(e.target.value) as 1 | 2 })
                    }
                    className={SELECT_CLS}
                  >
                    <option value={1}>Mono (1ch)</option>
                    <option value={2}>Stereo (2ch)</option>
                  </select>
                </Field>
                <Field label="Direction">
                  <select
                    value={String(cfg.i2sDirection ?? 'DUPLEX')}
                    onChange={(e) =>
                      updateNodeConfig(node.id, {
                        i2sDirection: e.target.value as 'TX' | 'RX' | 'DUPLEX',
                      })
                    }
                    className={SELECT_CLS}
                  >
                    <option value="TX">TX (Speaker)</option>
                    <option value="RX">RX (Mic)</option>
                    <option value="DUPLEX">Full Duplex</option>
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

const DEFAULT_COUNT_LINE: CountLineConfig = {
  orientation: 'vertical',
  x1: 0.5,
  y1: 0.1,
  x2: 0.5,
  y2: 0.9,
  direction: 'both',
  label: 'Gate A',
};

const DEFAULT_COUNT_ZONE: CountZonePoint[] = [
  { x: 0.2, y: 0.25 },
  { x: 0.8, y: 0.25 },
  { x: 0.8, y: 0.75 },
  { x: 0.2, y: 0.75 },
];

function ObjectCounterInspector({
  config,
  onChange,
}: {
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const mode = String(config.countMode ?? 'both') as 'line' | 'zone' | 'both';
  const line = (config.countLine as CountLineConfig | undefined) ?? DEFAULT_COUNT_LINE;
  const zone = Array.isArray(config.countZone)
    ? (config.countZone as CountZonePoint[])
    : DEFAULT_COUNT_ZONE;

  const setOrientation = (ori: CountLineConfig['orientation']) => {
    const next: CountLineConfig =
      ori === 'horizontal'
        ? { ...line, orientation: ori, x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 }
        : ori === 'vertical'
          ? { ...line, orientation: ori, x1: 0.5, y1: 0.1, x2: 0.5, y2: 0.9 }
          : { ...line, orientation: ori };
    onChange({ countLine: next });
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Number(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)).toFixed(2));
    const ny = Number(Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)).toFixed(2));
    if (mode === 'zone') {
      onChange({ countZone: [...zone, { x: nx, y: ny }] });
    }
  };

  const zonePts = zone.map((p) => `${p.x * 240},${p.y * 135}`).join(' ');

  return (
    <div className="space-y-2">
      <SectionTitle label="Line & Zone Counter" />
      <div className="grid grid-cols-2 gap-2">
        <Field label="Count Mode">
          <select
            value={mode}
            onChange={(e) => onChange({ countMode: e.target.value as 'line' | 'zone' | 'both' })}
            className={SELECT_CLS}
          >
            <option value="line">Line Crossing</option>
            <option value="zone">Polygon Zone</option>
            <option value="both">Line + Zone</option>
          </select>
        </Field>
        <Field label="Class Filter">
          <input
            type="text"
            value={String(config.countClassFilter ?? '*')}
            onChange={(e) => onChange({ countClassFilter: e.target.value })}
            placeholder="person,car or *"
            className={INPUT_CLS}
          />
        </Field>
      </div>

      {/* Live interactive geometry preview */}
      <div className="rounded border border-slate-200 bg-slate-900 p-1.5">
        <svg
          viewBox="0 0 240 135"
          className={`w-full h-auto block bg-[#0F172A] rounded ${mode === 'zone' ? 'cursor-crosshair' : ''}`}
          onClick={handleSvgClick}
        >
          <rect x="0" y="0" width="240" height="135" fill="none" stroke="#334155" strokeWidth="1" />
          {(mode === 'zone' || mode === 'both') && zone.length >= 3 && (
            <polygon points={zonePts} fill="rgba(16, 185, 129, 0.2)" stroke="#10B981" strokeWidth="1.5" />
          )}
          {(mode === 'line' || mode === 'both') && (
            <>
              <line
                x1={line.x1 * 240}
                y1={line.y1 * 135}
                x2={line.x2 * 240}
                y2={line.y2 * 135}
                stroke="#F43F5E"
                strokeWidth="2.5"
              />
              <circle cx={line.x1 * 240} cy={line.y1 * 135} r="3.5" fill="#FDE047" />
              <circle cx={line.x2 * 240} cy={line.y2 * 135} r="3.5" fill="#38BDF8" />
            </>
          )}
        </svg>
        <div className="mt-1 flex items-center justify-between text-[9.5px] text-slate-400 px-0.5">
          <span>{mode === 'zone' ? 'Click canvas to append polygon vertex' : 'Red line = crossing boundary'}</span>
          {mode !== 'line' && (
            <button
              type="button"
              onClick={() => onChange({ countZone: DEFAULT_COUNT_ZONE })}
              className="text-emerald-400 hover:underline"
            >
              Reset zone
            </button>
          )}
        </div>
      </div>

      {(mode === 'line' || mode === 'both') && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Orientation">
              <select
                value={line.orientation}
                onChange={(e) => setOrientation(e.target.value as CountLineConfig['orientation'])}
                className={SELECT_CLS}
              >
                <option value="vertical">Vertical</option>
                <option value="horizontal">Horizontal</option>
                <option value="custom">Custom Angle</option>
              </select>
            </Field>
            <Field label="Direction">
              <select
                value={line.direction}
                onChange={(e) =>
                  onChange({
                    countLine: {
                      ...line,
                      direction: e.target.value as CountLineConfig['direction'],
                    },
                  })
                }
                className={SELECT_CLS}
              >
                <option value="both">Both Directions</option>
                <option value="left_to_right">L → R / In</option>
                <option value="right_to_left">R → L / Out</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {(['x1', 'y1', 'x2', 'y2'] as const).map((k) => (
              <Field key={k} label={k.toUpperCase()}>
                <input
                  type="number"
                  step={0.05}
                  min={0}
                  max={1}
                  value={Number(line[k])}
                  onChange={(e) =>
                    onChange({
                      countLine: {
                        ...line,
                        [k]: Math.max(0, Math.min(1, Number(e.target.value) || 0)),
                      },
                    })
                  }
                  className={INPUT_CLS}
                />
              </Field>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const PORT_DATA_TYPES: CustomPortSpec['dataType'][] = [
  'int32_t',
  'uint32_t',
  'float',
  'double',
  'bool',
  'const char*',
  'int32_t[]',
  'float[]',
  'bbox_t*',
  'json_str',
  'macro',
];

function BigCoreCustomFnInspector({
  nodeId,
  instanceName,
  config,
  onChange,
}: {
  nodeId: string;
  instanceName: string;
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const fnInputs = Array.isArray(config.fnInputs) ? (config.fnInputs as CustomPortSpec[]) : [];
  const fnOutputs = Array.isArray(config.fnOutputs) ? (config.fnOutputs as CustomPortSpec[]) : [];

  const updateList = (key: 'fnInputs' | 'fnOutputs', next: CustomPortSpec[]) => {
    onChange({ [key]: next });
  };

  const renderPortTable = (label: string, key: 'fnInputs' | 'fnOutputs', items: CustomPortSpec[]) => (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</span>
        <button
          type="button"
          onClick={() =>
            updateList(key, [
              ...items,
              {
                id: `${key}_${Date.now()}`,
                name: `${key === 'fnInputs' ? 'in' : 'out'}_${items.length}`,
                dataType: 'int32_t',
              },
            ])
          }
          className="text-[10px] font-semibold text-[#107C41] hover:underline"
        >
          + Add
        </button>
      </div>
      {items.length === 0 ? (
        <div className="text-[10px] text-slate-400 italic">No parameters</div>
      ) : (
        items.map((p, idx) => (
          <div key={p.id} className="grid grid-cols-[1fr_92px_20px] gap-1 items-center">
            <input
              type="text"
              value={p.name}
              onChange={(e) => {
                const copy = [...items];
                copy[idx] = { ...p, name: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') };
                updateList(key, copy);
              }}
              className="h-6 px-1.5 font-mono text-[10.5px] border border-slate-300 rounded outline-none"
            />
            <select
              value={p.dataType}
              onChange={(e) => {
                const copy = [...items];
                copy[idx] = { ...p, dataType: e.target.value as CustomPortSpec['dataType'] };
                updateList(key, copy);
              }}
              className="h-6 px-1 font-mono text-[10px] border border-slate-300 rounded bg-white outline-none"
            >
              {PORT_DATA_TYPES.map((dt) => (
                <option key={dt} value={dt}>
                  {dt}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => updateList(key, items.filter((_, i) => i !== idx))}
              className="text-rose-500 hover:text-rose-700 text-[12px] leading-none"
              title="Remove parameter"
            >
              ×
            </button>
          </div>
        ))
      )}
    </div>
  );

  return (
    <div className="space-y-2.5">
      <SectionTitle label="Big Core Custom C Function" />
      <Field label="C Function Name">
        <input
          type="text"
          value={String(config.fnName ?? `fn_${instanceName.toLowerCase()}`)}
          onChange={(e) =>
            onChange({ fnName: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') })
          }
          className={INPUT_CLS}
        />
      </Field>
      {renderPortTable('Inputs', 'fnInputs', fnInputs)}
      {renderPortTable('Outputs (by pointer)', 'fnOutputs', fnOutputs)}
      <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[9.5px] text-slate-700 break-all">
        <span className="text-slate-400">Generated: </span>
        static void {String(config.fnName ?? `fn_${instanceName.toLowerCase()}`).replace(/[^a-zA-Z0-9_]/g, '_') || 'custom_fn'}(
        {[
          ...fnInputs.map((p, i) => {
            const t =
              p.dataType === 'int32_t[]'
                ? 'const int32_t*'
                : p.dataType === 'float[]'
                  ? 'const float*'
                  : p.dataType === 'json_str'
                    ? 'const char*'
                    : p.dataType === 'macro'
                      ? 'int32_t'
                      : p.dataType === 'bbox_t*'
                        ? 'const void*'
                        : p.dataType;
            return `${t} ${p.name || `in_${i}`}`;
          }),
          ...fnOutputs.map((p, i) => {
            const t =
              p.dataType === 'int32_t[]'
                ? 'int32_t**'
                : p.dataType === 'float[]'
                  ? 'float**'
                  : p.dataType === 'json_str'
                    ? 'char**'
                    : p.dataType === 'macro'
                      ? 'int32_t*'
                      : p.dataType === 'bbox_t*'
                        ? 'void**'
                        : `${p.dataType}*`;
            return `${t} ${p.name || `out_${i}`}`;
          }),
        ].join(', ') || 'void'}
        )
      </div>
      <ScopedCodeEditor
        title={`C Function: ${String(config.fnName ?? instanceName)}()`}
        nodeId={nodeId}
        scope="big_core"
        nodeKind="custom_fn"
        language="c"
        height={180}
        fnInputs={fnInputs}
        fnOutputs={fnOutputs}
        value={String(config.customCode ?? `/* Implement custom Big Core processing logic */\n`)}
        onChange={(next) => onChange({ customCode: next })}
      />
    </div>
  );
}

function WebUiSinkInspector({
  nodeId,
  instanceName,
  selectedVariantId,
  onChangeVariant,
}: {
  nodeId: string;
  instanceName: string;
  selectedVariantId?: string;
  onChangeVariant: (variantId: string) => void;
}) {
  const projectSlug = useStudioStore((s) => s.project.slug);
  const nodes = useStudioStore((s) => s.nodes);
  const [editorOpen, setEditorOpen] = useState(false);
  const [variants, setVariants] = useState<WebUiDashboardVariant[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/projects/${encodeURIComponent(projectSlug)}/web-ui/variants`)
      .then((r) => r.json())
      .then((data: { ok?: boolean; variants?: WebUiDashboardVariant[] }) => {
        if (!active) return;
        const list = Array.isArray(data.variants) ? data.variants : [];
        setVariants(list);
        if (!selectedVariantId && list.length > 0) {
          onChangeVariant(list[0].id);
        }
      })
      .catch(() => {
        // leave empty
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectSlug]);

  const activeVariant = variants.find((v) => v.id === selectedVariantId) ?? variants[0];
  const streamCount = nodes.filter(
    (n) => n.data.typeId === 'mjpeg_stream' || n.data.typeId === 'rtsp_server'
  ).length;
  const counterCount = nodes.filter((n) => n.data.typeId === 'object_counter').length;
  const tpuCount = nodes.filter((n) => n.data.typeId === 'tpu_model').length;

  return (
    <div className="space-y-2.5">
      <SectionTitle label="Web UI Dashboard Sink" />
      <Field label="Bound Web UI Variant">
        <select
          value={selectedVariantId ?? ''}
          onChange={(e) => onChangeVariant(e.target.value)}
          disabled={loading}
          className={SELECT_CLS}
        >
          {variants.length === 0 ? (
            <option value="">No saved variants yet</option>
          ) : (
            variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({v.widgets?.length ?? 0} widgets)
              </option>
            ))
          )}
        </select>
      </Field>
      <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-2 space-y-1 text-[10px] text-slate-600">
        <div className="font-semibold text-slate-700">Available Data Sources on Canvas</div>
        <div className="font-mono flex justify-between">
          <span>Stream (MJPEG / RTSP)</span>
          <span className={streamCount > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-400'}>
            {streamCount}
          </span>
        </div>
        <div className="font-mono flex justify-between">
          <span>Line &amp; Zone Counter</span>
          <span className={counterCount > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-400'}>
            {counterCount}
          </span>
        </div>
        <div className="font-mono flex justify-between">
          <span>TPU Model (NMS)</span>
          <span className={tpuCount > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-400'}>
            {tpuCount}
          </span>
        </div>
      </div>
      {activeVariant && (
        <div className="text-[10px] text-slate-500 leading-snug">
          Active: <span className="font-semibold text-slate-700">{activeVariant.name}</span> (saved in SQLite)
        </div>
      )}
      <button
        type="button"
        onClick={() => setEditorOpen(true)}
        className="w-full h-8 px-3 rounded-md bg-[#107C41] hover:bg-[#0D6835] text-white text-[11.5px] font-semibold transition-colors"
      >
        Open Web UI Editor
      </button>
      <WebUiEditorModal
        open={editorOpen}
        boundNodeId={nodeId}
        boundNodeName={instanceName}
        selectedVariantId={selectedVariantId}
        onBindVariant={(id) => onChangeVariant(id)}
        onVariantsChanged={setVariants}
        onClose={() => setEditorOpen(false)}
      />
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
