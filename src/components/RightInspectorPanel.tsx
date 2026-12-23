import React, { useEffect, useMemo, useState } from 'react';
import {
  CameraOffRegular,
  CameraRegular,
  DeleteRegular,
  DismissRegular,
  LiveRegular,
  OptionsRegular,
  WarningRegular,
} from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';
import { getPinsForPeripheral, PIN_BY_ID } from '../shared/pinout.ts';

export function RightInspectorPanel() {
  const rightTab = useStudioStore((s) => s.rightTab);
  const setRightTab = useStudioStore((s) => s.setRightTab);
  const selectNode = useStudioStore((s) => s.selectNode);

  return (
    <aside className="w-[300px] shrink-0 bg-white border-l border-slate-200 flex flex-col h-full overflow-hidden">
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
  const updateNodeConfig = useStudioStore((s) => s.updateNodeConfig);
  const pushConsoleLog = useStudioStore((s) => s.pushConsoleLog);

  const rtspNode = useMemo(() => nodes.find((n) => n.data.typeId === 'rtsp_server'), [nodes]);
  const nmsNode = useMemo(() => nodes.find((n) => n.data.typeId === 'nms_postproc'), [nodes]);
  const tpuNode = useMemo(
    () => nodes.find((n) => n.data.typeId === 'tpu_model' || n.data.typeId === 'yolov8_detector'),
    [nodes]
  );
  const osdNode = useMemo(() => nodes.find((n) => n.data.typeId === 'osd_overlay'), [nodes]);

  const targetThresholdNode = nmsNode ?? tpuNode;
  const confidencePct = Math.round(Number(targetThresholdNode?.data.config.confidence ?? 0.65) * 100);
  const iouPct = Math.round(Number(targetThresholdNode?.data.config.iouThreshold ?? 0.45) * 100);
  const showBbox = osdNode ? osdNode.data.config.showBbox !== false : false;
  const showFpsHud = osdNode ? osdNode.data.config.showFpsHud !== false : false;

  const defaultRtspUrl = useMemo(() => {
    const port = Number(rtspNode?.data.config.rtspPort ?? 554);
    const streamPath = String(rtspNode?.data.config.rtspPath ?? '/live');
    const normalizedPath = streamPath.startsWith('/') ? streamPath : `/${streamPath}`;
    return `rtsp://${project.boardIp}:${port}${normalizedPath}`;
  }, [rtspNode, project.boardIp]);

  const [rtspUrl, setRtspUrl] = useState(defaultRtspUrl);
  const [rtspState, setRtspState] = useState<'idle' | 'connecting' | 'reachable' | 'offline'>('idle');
  const [rtspDetail, setRtspDetail] = useState<string>('');

  useEffect(() => {
    setRtspUrl(defaultRtspUrl);
  }, [defaultRtspUrl]);

  useEffect(() => {
    setRtspState('idle');
    setRtspDetail('');
  }, [rtspUrl]);

  const handleConnectRtsp = async () => {
    const targetUrl = rtspUrl.trim() || defaultRtspUrl;
    let hostIp = project.boardIp;
    let port = Number(rtspNode?.data.config.rtspPort ?? 554);
    let streamPath = String(rtspNode?.data.config.rtspPath ?? '/live');
    try {
      const parsed = new URL(targetUrl);
      if (parsed.hostname) hostIp = parsed.hostname;
      if (parsed.port) port = Number(parsed.port);
      if (parsed.pathname && parsed.pathname !== '/') streamPath = parsed.pathname;
    } catch {
      setRtspState('offline');
      setRtspDetail('Invalid RTSP URL format');
      pushConsoleLog({
        id: `rtsp-${Date.now()}-badurl`,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        channel: 'build',
        level: 'ERROR',
        text: `Invalid RTSP URL: "${targetUrl}"`,
      });
      return;
    }

    setRtspState('connecting');
    setRtspDetail('');
    pushConsoleLog({
      id: `rtsp-${Date.now()}-req`,
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
      channel: 'build',
      level: 'INFO',
      text: `Probing RTSP endpoint ${hostIp}:${port}${streamPath} (${targetUrl})...`,
    });

    try {
      const res = await fetch(
        `/api/stream/status?ip=${encodeURIComponent(hostIp)}&port=${encodeURIComponent(String(port))}&path=${encodeURIComponent(streamPath)}`
      );
      const data = (await res.json()) as {
        reachable?: boolean;
        latencyMs?: number;
        ffprobeAvailable?: boolean;
        streamVerified?: boolean;
        codec?: string;
        resolution?: string;
        error?: string;
      };
      if (data.reachable) {
        setRtspState('reachable');
        const verifiedInfo = data.streamVerified
          ? `Live ${data.codec ?? 'video'}${data.resolution ? ` ${data.resolution}` : ''} (${data.latencyMs ?? 0}ms) · browser needs WebRTC/HLS/MJPEG bridge`
          : `TCP open (${data.latencyMs ?? 0}ms) · ${data.ffprobeAvailable ? 'no live RTSP stream detected' : 'browser needs WebRTC/HLS/MJPEG bridge'}`;
        setRtspDetail(verifiedInfo);
        pushConsoleLog({
          id: `rtsp-${Date.now()}-ok`,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          channel: 'build',
          level: 'OK',
          text: `RTSP ${hostIp}:${port}${streamPath} reachable (${data.latencyMs ?? 0}ms, verified=${Boolean(data.streamVerified)}${data.codec ? `, codec=${data.codec}` : ''}${data.resolution ? `, res=${data.resolution}` : ''}, ffprobe=${data.ffprobeAvailable}).`,
        });
      } else {
        setRtspState('offline');
        setRtspDetail(data.error || 'Unreachable');
        pushConsoleLog({
          id: `rtsp-${Date.now()}-off`,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          channel: 'build',
          level: 'WARN',
          text: `RTSP offline (${hostIp}:${port}): ${data.error || 'unreachable'}.`,
        });
      }
    } catch (err) {
      setRtspState('offline');
      setRtspDetail((err as Error).message);
      pushConsoleLog({
        id: `rtsp-${Date.now()}-err`,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        channel: 'build',
        level: 'ERROR',
        text: `Stream probe failed: ${(err as Error).message}`,
      });
    }
  };

  return (
    <div className="p-3 space-y-3">
      {/* Dark Preview Container — BLANK viewport until real decoded stream exists */}
      <div className="bg-[#1B2735] rounded-lg p-3 space-y-2.5 border border-slate-800">
        <div className="flex items-center gap-1.5 text-[11px] text-slate-200 px-0.5 truncate">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              rtspState === 'reachable' ? 'bg-emerald-400' : 'bg-slate-500'
            }`}
          />
          <span className="truncate font-medium">
            {rtspState === 'reachable'
              ? `RTSP Reachable · (${project.boardIp})`
              : rtspState === 'offline'
                ? `RTSP Offline · (${project.boardIp})`
                : `No Signal · Milk-V Duo S (${project.boardIp})`}
          </span>
        </div>

        {/* Clean Blank Preview Viewport */}
        <div className="relative w-full aspect-[16/10] bg-[#0B121B] rounded-md overflow-hidden border border-slate-700/70 flex flex-col items-center justify-center text-slate-500 gap-1.5 px-3 text-center">
          <CameraOffRegular className="w-7 h-7 text-slate-600" />
          <span className="text-[11px] font-medium text-slate-400">
            {rtspState === 'connecting'
              ? 'Probing RTSP endpoint...'
              : rtspState === 'reachable'
                ? rtspDetail
                : rtspState === 'offline'
                  ? `Offline · ${rtspDetail}`
                  : 'Preview blank — RTSP not connected'}
          </span>
        </div>

        <input
          type="text"
          value={rtspUrl}
          onChange={(e) => setRtspUrl(e.target.value)}
          placeholder="rtsp://192.168.42.1:554/live"
          aria-label="RTSP Stream URL"
          className="w-full h-7 px-2 rounded bg-[#0F172A] border border-slate-700 text-[10.5px] font-mono text-slate-200 placeholder:text-slate-500 outline-none focus:border-[#16A34A]"
        />

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            disabled={rtspState === 'connecting'}
            onClick={() => void handleConnectRtsp()}
            className="h-8 px-3.5 rounded-md bg-[#15803D] hover:bg-[#166534] disabled:opacity-60 text-white text-[11.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <LiveRegular className="w-3.5 h-3.5" />
            <span>{rtspState === 'connecting' ? 'Probing...' : 'Connect RTSP'}</span>
          </button>
          <span className="text-[11px] font-mono tabular-nums text-slate-300 shrink-0">
            FPS: {telemetry.connected ? telemetry.fps : '--'}
          </span>
        </div>
      </div>

      {/* Pipeline Parameters synced directly to NMS/TPU/OSD schematic nodes */}
      <div className="border border-slate-200 rounded-md p-3 space-y-3 bg-white">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-[#0F172A]">Pipeline Parameters</h3>
          <span className="text-[9.5px] font-mono text-slate-400">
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
              if (targetThresholdNode) {
                updateNodeConfig(targetThresholdNode.id, {
                  confidence: Number((Number(e.target.value) / 100).toFixed(2)),
                });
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
              if (targetThresholdNode) {
                updateNodeConfig(targetThresholdNode.id, {
                  iouThreshold: Number((Number(e.target.value) / 100).toFixed(2)),
                });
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
            onChange={(v) => osdNode && updateNodeConfig(osdNode.id, { showBbox: v })}
          />
          <CheckToggle
            label={`FPS / Latency HUD${osdNode ? '' : ' (no OSD node)'}`}
            checked={showFpsHud}
            disabled={!osdNode}
            onChange={(v) => osdNode && updateNodeConfig(osdNode.id, { showFpsHud: v })}
          />
        </div>
      </div>

      {/* Live Resource Monitor Card */}
      <div className="border border-slate-200 rounded-md p-3 space-y-2.5 bg-white">
        <h3 className="text-[13px] font-semibold text-[#0F172A]">Live Resource Monitor</h3>
        <ResourceBar label="CPU" sub="Big Core" pct={telemetry.cpuBigCorePct} connected={telemetry.connected} />
        <ResourceBar label="TPU" sub="" pct={telemetry.tpuPct} connected={telemetry.connected} />
        <ResourceBar label="FreeRTOS" sub="" pct={telemetry.freertosPct} connected={telemetry.connected} />
      </div>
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
  const models = useStudioStore((s) => s.models);
  const updateNodeConfig = useStudioStore((s) => s.updateNodeConfig);
  const renameNodeInstance = useStudioStore((s) => s.renameNodeInstance);
  const deleteNode = useStudioStore((s) => s.deleteNode);

  const node = nodes.find((n) => n.id === selectedNodeId);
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

      {(node.data.typeId === 'ov5647_cam' ||
        node.data.typeId === 'vi_input' ||
        node.data.typeId === 'isp_proc') && (
        <>
          <Field label="Resolution">
            <select
              value={String(cfg.resolution ?? '1920x1080')}
              onChange={(e) => updateNodeConfig(node.id, { resolution: e.target.value })}
              className="w-full h-7 px-2 text-[11.5px] border border-slate-300 rounded bg-white outline-none focus:border-[#107C41]"
            >
              <option value="1920x1080">1920×1080 (1080p)</option>
              <option value="1280x720">1280×720 (720p)</option>
              <option value="2592x1944">2592×1944 (5MP OV5647)</option>
              <option value="640x480">640×480 (VGA)</option>
            </select>
          </Field>
          {node.data.typeId !== 'isp_proc' && (
            <Field label="Frame Rate (FPS)">
              <input
                type="number"
                min={5}
                max={60}
                value={Number(cfg.fps ?? 30)}
                onChange={(e) => updateNodeConfig(node.id, { fps: Number(e.target.value) })}
                className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded outline-none focus:border-[#107C41]"
              />
            </Field>
          )}
        </>
      )}

      {node.data.typeId === 'isp_proc' && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[10.5px] font-semibold text-slate-600 uppercase tracking-wider">
            ISP Blocks
          </div>
          <CheckToggle label="3A (AE / AWB / AF)" checked={Boolean(cfg.enable3A)} onChange={(v) => updateNodeConfig(node.id, { enable3A: v })} />
          <CheckToggle label="3DNR Noise Reduction" checked={Boolean(cfg.enable3DNR)} onChange={(v) => updateNodeConfig(node.id, { enable3DNR: v })} />
          <CheckToggle label="Dehaze Filter" checked={Boolean(cfg.enableDehaze)} onChange={(v) => updateNodeConfig(node.id, { enableDehaze: v })} />
          <CheckToggle label="2F-HDR (+8 MB ION)" checked={Boolean(cfg.enableHDR)} onChange={(v) => updateNodeConfig(node.id, { enableHDR: v })} />
          <CheckToggle label="Lens Distortion Correction (LDC)" checked={Boolean(cfg.enableLDC)} onChange={(v) => updateNodeConfig(node.id, { enableLDC: v })} />
        </div>
      )}

      {node.data.typeId === 'vpss_proc' && (
        <>
          <Field label="Chn0 (TPU DMA) Resolution">
            <select
              value={String(cfg.chn0Resolution ?? '640x640')}
              onChange={(e) => updateNodeConfig(node.id, { chn0Resolution: e.target.value })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded bg-white"
            >
              <option value="320x320">320×320 RGB888</option>
              <option value="640x640">640×640 RGB888</option>
              <option value="1280x720">1280×720 RGB888</option>
            </select>
          </Field>
          <Field label="Chn1 (Video/OSD) Resolution">
            <select
              value={String(cfg.chn1Resolution ?? '1920x1080')}
              onChange={(e) => updateNodeConfig(node.id, { chn1Resolution: e.target.value })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded bg-white"
            >
              <option value="1920x1080">1920×1080 NV21</option>
              <option value="1280x720">1280×720 NV21</option>
              <option value="2592x1944">2592×1944 NV21 (High ION)</option>
            </select>
          </Field>
          <CheckToggle label="Enable Chn2 Substream (+10 MB ION)" checked={Boolean(cfg.chn2Enabled)} onChange={(v) => updateNodeConfig(node.id, { chn2Enabled: v })} />
        </>
      )}

      {node.data.typeId === 'venc_enc' && (
        <>
          <Field label="Codec">
            <select
              value={String(cfg.codec ?? 'H.264')}
              onChange={(e) => updateNodeConfig(node.id, { codec: e.target.value as 'H.264' | 'H.265' | 'MJPEG' })}
              className="w-full h-7 px-2 text-[11.5px] border border-slate-300 rounded bg-white"
            >
              <option value="H.264">H.264 (AVC)</option>
              <option value="H.265">H.265 (HEVC)</option>
              <option value="MJPEG">MJPEG</option>
            </select>
          </Field>
          <Field label="Bitrate (kbps)">
            <input
              type="number"
              step={256}
              value={Number(cfg.bitrateKbps ?? 2048)}
              onChange={(e) => updateNodeConfig(node.id, { bitrateKbps: Number(e.target.value) })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded"
            />
          </Field>
        </>
      )}

      {node.data.typeId === 'rtsp_server' && (
        <>
          <Field label="RTSP Port">
            <input
              type="number"
              value={Number(cfg.rtspPort ?? 554)}
              onChange={(e) => updateNodeConfig(node.id, { rtspPort: Number(e.target.value) })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded"
            />
          </Field>
          <Field label="Stream Path">
            <input
              type="text"
              value={String(cfg.rtspPath ?? '/live')}
              onChange={(e) => updateNodeConfig(node.id, { rtspPath: e.target.value })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded"
            />
          </Field>
        </>
      )}

      {(node.data.typeId === 'tpu_model' || node.data.typeId === 'yolov8_detector') && (
        <>
          <Field label="Model Path (.cvimodel)">
            {(() => {
              const currentModelPath = String(cfg.modelPath ?? '/mnt/data/models/yolov8n_int8.cvimodel');
              const existsInList = models.some((m) => `/mnt/data/models/${m.name}` === currentModelPath);
              return (
                <select
                  value={currentModelPath}
                  onChange={(e) => updateNodeConfig(node.id, { modelPath: e.target.value })}
                  className="w-full h-7 px-2 font-mono text-[10.5px] border border-slate-300 rounded bg-white"
                >
                  {!existsInList && (
                    <option value={currentModelPath}>
                      {currentModelPath.split('/').pop() || currentModelPath} (not uploaded yet)
                    </option>
                  )}
                  {models.map((m) => (
                    <option key={m.name} value={`/mnt/data/models/${m.name}`}>
                      {m.name} ({m.quantization})
                    </option>
                  ))}
                </select>
              );
            })()}
          </Field>
          <Field label="Quantization">
            <select
              value={String(cfg.quantization ?? 'INT8')}
              onChange={(e) => updateNodeConfig(node.id, { quantization: e.target.value as 'INT8' | 'BF16' | 'FP16' })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded bg-white"
            >
              <option value="INT8">INT8 (0.5 TOPS native)</option>
              <option value="BF16">BF16</option>
              <option value="FP16">FP16</option>
            </select>
          </Field>
        </>
      )}

      {node.data.typeId === 'nms_postproc' && (
        <>
          <Field label="Confidence Threshold">
            <input
              type="number"
              step={0.05}
              min={0.1}
              max={0.99}
              value={Number(cfg.confidence ?? 0.65)}
              onChange={(e) => updateNodeConfig(node.id, { confidence: Number(e.target.value) })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded"
            />
          </Field>
          <Field label="IoU Threshold">
            <input
              type="number"
              step={0.05}
              min={0.1}
              max={0.99}
              value={Number(cfg.iouThreshold ?? 0.45)}
              onChange={(e) => updateNodeConfig(node.id, { iouThreshold: Number(e.target.value) })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded"
            />
          </Field>
        </>
      )}

      {node.data.typeId === 'freertos_task' && (
        <>
          <Field label="Task Priority (1..7)">
            <input
              type="number"
              min={1}
              max={7}
              value={Number(cfg.priority ?? 3)}
              onChange={(e) => updateNodeConfig(node.id, { priority: Number(e.target.value) })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded"
            />
          </Field>
          <Field label="Loop Period (ms)">
            <input
              type="number"
              value={Number(cfg.periodMs ?? 20)}
              onChange={(e) => updateNodeConfig(node.id, { periodMs: Number(e.target.value) })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded"
            />
          </Field>
        </>
      )}

      {node.data.typeId === 'mailbox_ipc' && (
        <div className="space-y-2">
          <Field label="C Struct Name">
            <input
              type="text"
              value={String(cfg.structName ?? 'target_msg_t')}
              onChange={(e) => updateNodeConfig(node.id, { structName: e.target.value })}
              className="w-full h-7 px-2 font-mono text-[11.5px] border border-slate-300 rounded"
            />
          </Field>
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
              className="w-full h-7 px-2 font-mono text-[11px] border border-slate-300 rounded bg-white"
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
                className="w-full h-7 px-2 font-mono text-[11px] border border-slate-300 rounded bg-white"
              >
                {currentPinDef.altFunctions.map((fn) => (
                  <option key={fn} value={fn}>
                    {fn}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </>
      )}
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
