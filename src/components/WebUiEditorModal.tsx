import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AddRegular,
  ArrowDownRegular,
  ArrowSyncRegular,
  ArrowUpRegular,
  CameraRegular,
  CheckmarkRegular,
  CopyRegular,
  DeleteRegular,
  DismissRegular,
  EditRegular,
  EyeRegular,
  LinkRegular,
  PlayRegular,
  SaveRegular,
  StopRegular,
  WarningRegular,
} from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';
import {
  CountLineConfig,
  CountZonePoint,
  StudioNode,
  WebUiDashboardVariant,
  WebUiWidget,
  WebUiWidgetType,
} from '../shared/types.ts';

interface WebUiEditorModalProps {
  open: boolean;
  boundNodeId: string;
  boundNodeName: string;
  selectedVariantId?: string;
  onBindVariant: (variantId: string) => void;
  onVariantsChanged?: (variants: WebUiDashboardVariant[]) => void;
  onClose: () => void;
}

interface WidgetSpec {
  type: WebUiWidgetType;
  label: string;
  defaultSpan: 1 | 2 | 3;
  requiresBinding: boolean;
  compatibleTypeIds: string[];
  bindingHint: string;
}

const WIDGET_SPECS: WidgetSpec[] = [
  {
    type: 'header',
    label: 'Custom Header',
    defaultSpan: 3,
    requiresBinding: false,
    compatibleTypeIds: [],
    bindingHint: 'Static title & subtitle banner',
  },
  {
    type: 'mjpeg_stream',
    label: 'Live MJPEG Stream',
    defaultSpan: 2,
    requiresBinding: true,
    compatibleTypeIds: ['mjpeg_stream', 'rtsp_server'],
    bindingHint: 'Requires MJPEG Stream or RTSP Server node',
  },
  {
    type: 'counter_stats',
    label: 'Line & Zone Counter',
    defaultSpan: 1,
    requiresBinding: true,
    compatibleTypeIds: ['object_counter'],
    bindingHint: 'Requires Object Counter node',
  },
  {
    type: 'nms_controls',
    label: 'Confidence / IoU NMS',
    defaultSpan: 1,
    requiresBinding: true,
    compatibleTypeIds: ['tpu_model'],
    bindingHint: 'Requires TPU Model node (live MQTT tuning)',
  },
  {
    type: 'snapshot_btn',
    label: 'Capture Snapshot',
    defaultSpan: 1,
    requiresBinding: true,
    compatibleTypeIds: ['mjpeg_stream', 'rtsp_server'],
    bindingHint: 'Requires MJPEG Stream or RTSP Server node',
  },
  {
    type: 'stream_control',
    label: 'Start / Stop Stream',
    defaultSpan: 1,
    requiresBinding: true,
    compatibleTypeIds: ['mjpeg_stream', 'rtsp_server', 'venc_enc'],
    bindingHint: 'Requires Stream or VENC node',
  },
];

const SPEC_BY_TYPE = Object.fromEntries(WIDGET_SPECS.map((s) => [s.type, s])) as Record<WebUiWidgetType, WidgetSpec>;

function makeDefaultWidgets(nodes: StudioNode[]): WebUiWidget[] {
  const streamNode = nodes.find((n) => n.data.typeId === 'mjpeg_stream' || n.data.typeId === 'rtsp_server');
  const counterNode = nodes.find((n) => n.data.typeId === 'object_counter');
  const tpuNode = nodes.find((n) => n.data.typeId === 'tpu_model');
  const list: WebUiWidget[] = [
    {
      id: 'w-hdr',
      type: 'header',
      title: 'Milk-V Duo S Vision Dashboard',
      colSpan: 3,
      text: 'Live stream, counters, NMS threshold tuning, and stream controls',
    },
    {
      id: 'w-mjpeg',
      type: 'mjpeg_stream',
      title: 'Live MJPEG Stream',
      colSpan: 2,
      sourceNodeId: streamNode?.id,
    },
    {
      id: 'w-cnt',
      type: 'counter_stats',
      title: 'Line & Zone Counter',
      colSpan: 1,
      sourceNodeId: counterNode?.id,
    },
    {
      id: 'w-nms',
      type: 'nms_controls',
      title: 'Confidence / IoU NMS',
      colSpan: 1,
      sourceNodeId: tpuNode?.id,
    },
    {
      id: 'w-snap',
      type: 'snapshot_btn',
      title: 'Capture Snapshot',
      colSpan: 1,
      sourceNodeId: streamNode?.id,
    },
    {
      id: 'w-ctrl',
      type: 'stream_control',
      title: 'Start / Stop Stream',
      colSpan: 1,
      sourceNodeId: streamNode?.id,
    },
  ];
  return list;
}

function makeVariantId(): string {
  return `webui_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function pointInPolygon(px: number, py: number, poly: CountZonePoint[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-6) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function lineSide(px: number, py: number, l: CountLineConfig): number {
  return (l.x2 - l.x1) * (py - l.y1) - (l.y2 - l.y1) * (px - l.x1);
}

export function WebUiEditorModal({
  open,
  boundNodeName,
  selectedVariantId,
  onBindVariant,
  onVariantsChanged,
  onClose,
}: WebUiEditorModalProps) {
  const project = useStudioStore((s) => s.project);
  const nodes = useStudioStore((s) => s.nodes);
  const telemetry = useStudioStore((s) => s.telemetry);
  const liveDetections = useStudioStore((s) => s.liveDetections);
  const sendLiveConfig = useStudioStore((s) => s.sendLiveConfig);
  const controlApp = useStudioStore((s) => s.controlApp);
  const runnerBusy = useStudioStore((s) => s.runnerBusy);
  const boardStatus = useStudioStore((s) => s.boardStatus);

  const [mode, setMode] = useState<'preview' | 'edit'>('edit');
  const [variants, setVariants] = useState<WebUiDashboardVariant[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [variantName, setVariantName] = useState<string>('Default Dashboard');
  const [widgets, setWidgets] = useState<WebUiWidget[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Live stream/control state
  const [mjpegKey, setMjpegKey] = useState(0);
  const [mjpegFailed, setMjpegFailed] = useState(false);
  const [snapBusy, setSnapBusy] = useState(false);
  const [snapStatus, setSnapStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [ctrlStatus, setCtrlStatus] = useState<string | null>(null);
  const [confPct, setConfPct] = useState(Math.round((telemetry.liveConf ?? 0.5) * 100));
  const [iouPct, setIouPct] = useState(Math.round((telemetry.liveIou ?? 0.45) * 100));

  // Real counter state keyed per counter widget
  const prevSideMapRef = useRef<Map<number, number>>(new Map());
  const [countIn, setCountIn] = useState(0);
  const [countOut, setCountOut] = useState(0);
  const [zoneInside, setZoneInside] = useState(0);

  const flash = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => setNotice((p) => (p?.text === text ? null : p)), 2400);
  };

  // Load all variants from SQLite when opened
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setConfirmDelete(false);
    fetch(`/api/projects/${encodeURIComponent(project.slug)}/web-ui/variants`)
      .then((r) => r.json())
      .then(async (data: { ok?: boolean; variants?: WebUiDashboardVariant[] }) => {
        if (!active) return;
        let list = Array.isArray(data.variants) ? data.variants : [];
        if (list.length === 0) {
          // Seed first real variant in SQLite so the project always has one valid variant
          const seedId = makeVariantId();
          const seedWidgets = makeDefaultWidgets(nodes);
          const resp = await fetch(
            `/api/projects/${encodeURIComponent(project.slug)}/web-ui/variants/${encodeURIComponent(seedId)}`,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: 'Default Dashboard', widgets: seedWidgets }),
            }
          );
          const saved = (await resp.json().catch(() => ({}))) as {
            ok?: boolean;
            variant?: WebUiDashboardVariant;
          };
          if (!active) return;
          if (saved.ok && saved.variant) {
            list = [saved.variant];
            onBindVariant(saved.variant.id);
          } else {
            list = [
              {
                id: seedId,
                projectSlug: project.slug,
                name: 'Default Dashboard',
                widgets: seedWidgets,
                updatedAt: new Date().toISOString(),
              },
            ];
          }
        }
        setVariants(list);
        onVariantsChanged?.(list);
        const target =
          (selectedVariantId && list.find((v) => v.id === selectedVariantId)) || list[0];
        setActiveId(target.id);
        setVariantName(target.name);
        setWidgets(Array.isArray(target.widgets) ? target.widgets : []);
      })
      .catch(() => {
        if (!active) return;
        flash('err', 'Failed to load Web UI variants from SQLite.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, project.slug]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const compatibleNodes = (type: WebUiWidgetType): StudioNode[] => {
    const spec = SPEC_BY_TYPE[type];
    if (!spec.requiresBinding) return [];
    return nodes.filter((n) => spec.compatibleTypeIds.includes(n.data.typeId));
  };

  const resolveBoundNode = (w: WebUiWidget): StudioNode | null => {
    const spec = SPEC_BY_TYPE[w.type];
    if (!spec.requiresBinding || !w.sourceNodeId) return null;
    const found = nodes.find((n) => n.id === w.sourceNodeId);
    if (!found || !spec.compatibleTypeIds.includes(found.data.typeId)) return null;
    return found;
  };

  // Derive RTSP URL from a specific bound stream node (or its upstream RTSP node)
  const resolveRtspUrl = (node: StudioNode): string => {
    const rtspNode =
      node.data.typeId === 'rtsp_server'
        ? node
        : nodes.find((n) => n.data.typeId === 'rtsp_server');
    if (!rtspNode) {
      return `rtsp://${project.boardIp}:554/live`;
    }
    const port = Number(rtspNode.data.config.rtspPort ?? 554);
    const streamPath = String(rtspNode.data.config.rtspPath ?? '/live');
    const norm = streamPath.startsWith('/') ? streamPath : `/${streamPath}`;
    return `rtsp://${project.boardIp}:${port}${norm}`;
  };

  // Update live line/zone counters strictly from the bound object_counter node
  const activeCounterNode = useMemo(() => {
    const cw = widgets.find((w) => w.type === 'counter_stats');
    if (!cw?.sourceNodeId) return null;
    return nodes.find((n) => n.id === cw.sourceNodeId && n.data.typeId === 'object_counter') ?? null;
  }, [widgets, nodes]);

  useEffect(() => {
    if (!open || !activeCounterNode || !liveDetections?.boxes) return;
    const srcW = Math.max(1, liveDetections.srcW || 1920);
    const srcH = Math.max(1, liveDetections.srcH || 1080);
    const line: CountLineConfig = (activeCounterNode.data.config.countLine as CountLineConfig | undefined) ?? {
      orientation: 'vertical',
      x1: 0.5,
      y1: 0.1,
      x2: 0.5,
      y2: 0.9,
      direction: 'both',
    };
    const zone: CountZonePoint[] = Array.isArray(activeCounterNode.data.config.countZone)
      ? (activeCounterNode.data.config.countZone as CountZonePoint[])
      : [];
    const filterRaw = String(activeCounterNode.data.config.countClassFilter ?? '*').trim();
    const filters =
      filterRaw && filterRaw !== '*'
        ? filterRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
        : null;

    let insideNow = 0;
    let deltaIn = 0;
    let deltaOut = 0;
    liveDetections.boxes.forEach((box, idx) => {
      if (filters && !filters.includes(String(box.label || '').toLowerCase())) return;
      const cx = (box.x + box.w / 2) / srcW;
      const cy = (box.y + box.h / 2) / srcH;
      if (zone.length >= 3 && pointInPolygon(cx, cy, zone)) insideNow += 1;
      const trackId = box.id ?? idx;
      const side = lineSide(cx, cy, line);
      const prev = prevSideMapRef.current.get(trackId);
      if (prev !== undefined) {
        if (prev < 0 && side >= 0 && (line.direction === 'both' || line.direction === 'left_to_right')) {
          deltaIn += 1;
        } else if (prev >= 0 && side < 0 && (line.direction === 'both' || line.direction === 'right_to_left')) {
          deltaOut += 1;
        }
      }
      prevSideMapRef.current.set(trackId, side);
    });
    setZoneInside(insideNow);
    if (deltaIn > 0) setCountIn((v) => v + deltaIn);
    if (deltaOut > 0) setCountOut((v) => v + deltaOut);
  }, [open, activeCounterNode, liveDetections]);

  const handleSelectVariant = (id: string) => {
    const found = variants.find((v) => v.id === id);
    if (!found) return;
    setActiveId(found.id);
    setVariantName(found.name);
    setWidgets(Array.isArray(found.widgets) ? found.widgets : []);
    setConfirmDelete(false);
  };

  const persistVariant = async (id: string, name: string, nextWidgets: WebUiWidget[]) => {
    setSaving(true);
    try {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(project.slug)}/web-ui/variants/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name.trim() || 'Untitled Web UI', widgets: nextWidgets }),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        variant?: WebUiDashboardVariant;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.variant) {
        flash('err', data.error || 'Failed to save variant');
        return null;
      }
      setVariants((prev) => {
        const exists = prev.some((v) => v.id === data.variant!.id);
        const updated = exists
          ? prev.map((v) => (v.id === data.variant!.id ? data.variant! : v))
          : [data.variant!, ...prev];
        onVariantsChanged?.(updated);
        return updated;
      });
      flash('ok', `Saved "${data.variant.name}"`);
      return data.variant;
    } catch (err) {
      flash('err', (err as Error).message);
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleNewVariant = async () => {
    const id = makeVariantId();
    const name = `Variant ${variants.length + 1}`;
    const starter = makeDefaultWidgets(nodes);
    const saved = await persistVariant(id, name, starter);
    if (saved) {
      setActiveId(saved.id);
      setVariantName(saved.name);
      setWidgets(saved.widgets);
      setConfirmDelete(false);
    }
  };

  const handleDuplicateVariant = async () => {
    const id = makeVariantId();
    const name = `${variantName.trim() || 'Dashboard'} Copy`;
    const copied = widgets.map((w) => ({
      ...w,
      id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    }));
    const saved = await persistVariant(id, name, copied);
    if (saved) {
      setActiveId(saved.id);
      setVariantName(saved.name);
      setWidgets(saved.widgets);
      setConfirmDelete(false);
    }
  };

  const handleDeleteVariant = async () => {
    if (!activeId || variants.length <= 1) {
      flash('err', 'At least one Web UI variant is required.');
      return;
    }
    try {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(project.slug)}/web-ui/variants/${encodeURIComponent(activeId)}`,
        { method: 'DELETE' }
      );
      if (!resp.ok) throw new Error('Delete failed');
      const remaining = variants.filter((v) => v.id !== activeId);
      setVariants(remaining);
      onVariantsChanged?.(remaining);
      const next = remaining[0];
      setActiveId(next.id);
      setVariantName(next.name);
      setWidgets(next.widgets);
      if (selectedVariantId === activeId) {
        onBindVariant(next.id);
      }
      setConfirmDelete(false);
      flash('ok', 'Variant deleted');
    } catch (err) {
      flash('err', (err as Error).message);
    }
  };

  const addWidget = (spec: WidgetSpec) => {
    const candidates = compatibleNodes(spec.type);
    setWidgets((prev) => [
      ...prev,
      {
        id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        type: spec.type,
        title: spec.label,
        colSpan: spec.defaultSpan,
        sourceNodeId: spec.requiresBinding ? candidates[0]?.id : undefined,
      },
    ]);
  };

  const updateWidget = (id: string, patch: Partial<WebUiWidget>) => {
    setWidgets((prev) => prev.map((w) => (w.id === id ? { ...w, ...patch } : w)));
  };

  const moveWidget = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= widgets.length) return;
    setWidgets((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const removeWidget = (id: string) => {
    setWidgets((prev) => prev.filter((w) => w.id !== id));
  };

  const handleCaptureSnapshot = async (rtspUrl: string) => {
    setSnapBusy(true);
    setSnapStatus(null);
    try {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(project.slug)}/recordings/snapshot`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rtspUrl }),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        file?: { name?: string };
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setSnapStatus({ kind: 'err', text: data.error || 'Snapshot failed' });
      } else {
        setSnapStatus({ kind: 'ok', text: `Saved ${data.file?.name || 'snapshot.jpg'}` });
      }
    } catch (err) {
      setSnapStatus({ kind: 'err', text: (err as Error).message });
    } finally {
      setSnapBusy(false);
    }
  };

  const handleStreamAction = async (action: 'start' | 'stop') => {
    setCtrlStatus(null);
    const r = await controlApp(action);
    if (r.ok) {
      setCtrlStatus(action === 'start' ? 'Stream started' : 'Stream stopped');
    } else {
      setCtrlStatus(r.error || `Failed to ${action}`);
    }
  };

  const colSpanClass = (span: 1 | 2 | 3) =>
    span === 3 ? 'md:col-span-3' : span === 2 ? 'md:col-span-2' : 'md:col-span-1';

  const renderUnboundNotice = (spec: WidgetSpec) => (
    <div className="rounded-md border border-dashed border-amber-300 bg-amber-50 p-3 text-[11px] text-amber-900 flex items-start gap-2">
      <WarningRegular className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
      <div>
        <div className="font-semibold">Unbound — cannot render live data</div>
        <div className="text-[10px] text-amber-800 mt-0.5">{spec.bindingHint}.</div>
      </div>
    </div>
  );

  const renderWidgetBody = (w: WebUiWidget) => {
    const spec = SPEC_BY_TYPE[w.type];
    const boundNode = resolveBoundNode(w);

    if (w.type === 'header') {
      return (
        <div className="bg-gradient-to-r from-[#064E3B] to-[#107C41] text-white rounded-md p-4 space-y-1">
          {mode === 'edit' ? (
            <input
              type="text"
              value={w.text ?? ''}
              onChange={(e) => updateWidget(w.id, { text: e.target.value })}
              placeholder="Optional subtitle..."
              className="w-full h-7 px-2 rounded bg-white/15 text-white placeholder:text-emerald-200 border border-white/25 text-xs outline-none"
            />
          ) : (
            <>
              <h2 className="text-lg font-semibold leading-tight">{w.title}</h2>
              {w.text && <p className="text-xs text-emerald-100">{w.text}</p>}
            </>
          )}
        </div>
      );
    }

    if (!boundNode) {
      return renderUnboundNotice(spec);
    }

    switch (w.type) {
      case 'mjpeg_stream': {
        const rtspUrl = resolveRtspUrl(boundNode);
        const fps = Math.max(1, Math.min(25, Number(boundNode.data.config.mjpegFps ?? 10)));
        return (
          <div className="space-y-2">
            <div className="relative w-full aspect-video bg-slate-950 rounded overflow-hidden border border-slate-300 flex items-center justify-center">
              {mode === 'edit' ? (
                <div className="text-center text-slate-300 px-3 space-y-1">
                  <div className="text-xs font-medium">Live MJPEG Stream Bound</div>
                  <div className="text-[10px] font-mono text-emerald-300">
                    {boundNode.data.instanceName} · {rtspUrl}
                  </div>
                </div>
              ) : !mjpegFailed ? (
                <img
                  key={mjpegKey}
                  src={`/api/stream/mjpeg?rtspUrl=${encodeURIComponent(rtspUrl)}&fps=${fps}`}
                  alt="Live MJPEG Stream"
                  onError={() => setMjpegFailed(true)}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center px-4 space-y-2 text-slate-300">
                  <div className="text-xs font-medium">Stream unavailable</div>
                  <div className="text-[10px] text-slate-400 font-mono break-all">{rtspUrl}</div>
                  <button
                    type="button"
                    onClick={() => {
                      setMjpegFailed(false);
                      setMjpegKey((k) => k + 1);
                    }}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-medium inline-flex items-center gap-1"
                  >
                    <ArrowSyncRegular className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
              <span className="truncate">Source: {boundNode.data.instanceName}</span>
              <span>{fps} fps</span>
            </div>
          </div>
        );
      }

      case 'counter_stats':
        return (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded border border-emerald-200 bg-emerald-50 p-2">
                <div className="text-[9.5px] text-emerald-700 font-medium">IN</div>
                <div className="text-xl font-bold font-mono text-emerald-900 tabular-nums">{countIn}</div>
              </div>
              <div className="rounded border border-sky-200 bg-sky-50 p-2">
                <div className="text-[9.5px] text-sky-700 font-medium">OUT</div>
                <div className="text-xl font-bold font-mono text-sky-900 tabular-nums">{countOut}</div>
              </div>
              <div className="rounded border border-violet-200 bg-violet-50 p-2">
                <div className="text-[9.5px] text-violet-700 font-medium">ZONE</div>
                <div className="text-xl font-bold font-mono text-violet-900 tabular-nums">{zoneInside}</div>
              </div>
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-500">
              <span className="font-mono">Source: {boundNode.data.instanceName}</span>
              <button
                type="button"
                onClick={() => {
                  setCountIn(0);
                  setCountOut(0);
                  prevSideMapRef.current.clear();
                }}
                className="text-rose-600 hover:underline font-medium"
              >
                Reset
              </button>
            </div>
          </div>
        );

      case 'nms_controls':
        return (
          <div className="space-y-2.5 text-[11px]">
            <div>
              <div className="flex justify-between">
                <span className="text-slate-600">Confidence</span>
                <span className="font-mono font-semibold">{confPct}%</span>
              </div>
              <input
                type="range"
                min={10}
                max={95}
                value={confPct}
                onChange={(e) => setConfPct(Number(e.target.value))}
                onMouseUp={() => void sendLiveConfig({ conf: confPct / 100 })}
                className="w-full"
              />
            </div>
            <div>
              <div className="flex justify-between">
                <span className="text-slate-600">IoU NMS</span>
                <span className="font-mono font-semibold">{iouPct}%</span>
              </div>
              <input
                type="range"
                min={10}
                max={90}
                value={iouPct}
                onChange={(e) => setIouPct(Number(e.target.value))}
                onMouseUp={() => void sendLiveConfig({ iou: iouPct / 100 })}
                className="w-full"
              />
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
              <span>Source: {boundNode.data.instanceName}</span>
              <span className={telemetry.mqttConnected ? 'text-emerald-700' : 'text-slate-400'}>
                {telemetry.mqttConnected ? 'MQTT live' : 'MQTT offline'}
              </span>
            </div>
          </div>
        );

      case 'snapshot_btn': {
        const rtspUrl = resolveRtspUrl(boundNode);
        return (
          <div className="space-y-2">
            <button
              type="button"
              disabled={snapBusy || mode === 'edit'}
              onClick={() => void handleCaptureSnapshot(rtspUrl)}
              className="w-full h-9 px-3 rounded-md bg-[#107C41] hover:bg-[#0D6835] disabled:opacity-50 text-white text-[11.5px] font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <CameraRegular className="w-4 h-4" />
              <span>{snapBusy ? 'Capturing...' : 'Capture Snapshot'}</span>
            </button>
            {snapStatus && (
              <div
                className={`text-[10px] px-2 py-1 rounded border font-mono ${
                  snapStatus.kind === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {snapStatus.text}
              </div>
            )}
            <div className="text-[10px] text-slate-500 font-mono truncate">
              Source: {boundNode.data.instanceName}
            </div>
          </div>
        );
      }

      case 'stream_control': {
        const canControl = boardStatus.sshOk && runnerBusy === null && mode === 'preview';
        return (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!canControl}
                onClick={() => void handleStreamAction('start')}
                className="h-9 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1"
              >
                <PlayRegular className="w-3.5 h-3.5" />
                <span>Start</span>
              </button>
              <button
                type="button"
                disabled={!canControl}
                onClick={() => void handleStreamAction('stop')}
                className="h-9 px-2.5 rounded-md bg-rose-600 hover:bg-rose-700 disabled:opacity-45 text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1"
              >
                <StopRegular className="w-3.5 h-3.5" />
                <span>Stop</span>
              </button>
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
              <span>Source: {boundNode.data.instanceName}</span>
              <span>
                {ctrlStatus ?? (telemetry.appRunning ? 'Running' : boardStatus.sshOk ? 'Stopped' : 'SSH offline')}
              </span>
            </div>
          </div>
        );
      }
    }
  };

  if (!open) return null;

  const isBoundToThisNode = Boolean(activeId && selectedVariantId === activeId);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-6xl h-[86vh] rounded-lg border border-slate-200 bg-[#F8FAFC] shadow-2xl flex flex-col overflow-hidden">
        {/* Header bar */}
        <div className="shrink-0 px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="text-[13px] font-semibold text-slate-900 whitespace-nowrap">
              Web UI Editor
            </span>
            <select
              value={activeId}
              onChange={(e) => handleSelectVariant(e.target.value)}
              className="h-7 px-2 text-[11.5px] font-medium border border-slate-300 rounded bg-white outline-none focus:border-[#107C41] max-w-[180px]"
              title="Select Web UI variant"
            >
              {variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={variantName}
              onChange={(e) => setVariantName(e.target.value)}
              placeholder="Variant name"
              className="h-7 w-36 px-2 text-[11px] border border-slate-300 rounded bg-white outline-none focus:border-[#107C41]"
              title="Rename active variant"
            />
            <button
              type="button"
              onClick={() => void handleNewVariant()}
              disabled={saving}
              className="h-7 px-2 rounded border border-slate-300 bg-white hover:bg-emerald-50 text-[10.5px] font-medium inline-flex items-center gap-1"
              title="Create new Web UI variant"
            >
              <AddRegular className="w-3.5 h-3.5 text-[#107C41]" />
              <span>New</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDuplicateVariant()}
              disabled={saving}
              className="h-7 px-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[10.5px] font-medium inline-flex items-center gap-1"
              title="Duplicate current variant"
            >
              <CopyRegular className="w-3.5 h-3.5 text-slate-600" />
            </button>
            {variants.length > 1 &&
              (!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="h-7 px-2 rounded border border-slate-300 bg-white hover:bg-rose-50 hover:border-rose-300 text-rose-600"
                  title="Delete active variant"
                >
                  <DeleteRegular className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleDeleteVariant()}
                  className="h-7 px-2 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10.5px] font-semibold"
                >
                  Confirm Delete
                </button>
              ))}
          </div>

          <div className="flex items-center gap-2">
            {notice && (
              <span
                className={`text-[10.5px] font-medium px-2 py-0.5 rounded border ${
                  notice.kind === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {notice.text}
              </span>
            )}
            <div className="flex items-center rounded border border-slate-300 overflow-hidden">
              <button
                type="button"
                onClick={() => setMode('edit')}
                className={`h-7 px-2.5 text-[11px] font-medium inline-flex items-center gap-1 ${
                  mode === 'edit' ? 'bg-[#107C41] text-white' : 'bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <EditRegular className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('preview')}
                className={`h-7 px-2.5 text-[11px] font-medium inline-flex items-center gap-1 ${
                  mode === 'preview' ? 'bg-[#107C41] text-white' : 'bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <EyeRegular className="w-3.5 h-3.5" />
                <span>Preview</span>
              </button>
            </div>
            <button
              type="button"
              onClick={async () => {
                const saved = await persistVariant(activeId, variantName, widgets);
                if (saved) onBindVariant(saved.id);
              }}
              disabled={saving || !activeId}
              className={`h-7 px-2.5 rounded text-[11px] font-semibold inline-flex items-center gap-1 border ${
                isBoundToThisNode
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-emerald-50'
              }`}
              title={`Bind this variant to ${boundNodeName}`}
            >
              {isBoundToThisNode ? (
                <CheckmarkRegular className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <LinkRegular className="w-3.5 h-3.5" />
              )}
              <span>{isBoundToThisNode ? `Bound: ${boundNodeName}` : `Bind to ${boundNodeName}`}</span>
            </button>
            <button
              type="button"
              disabled={saving || !activeId}
              onClick={() => void persistVariant(activeId, variantName, widgets)}
              className="h-7 px-3 rounded bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1"
            >
              <SaveRegular className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded text-slate-500 hover:bg-slate-200 hover:text-slate-900"
              title="Close Web UI Editor"
            >
              <DismissRegular className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {mode === 'edit' && (
            <aside className="w-60 shrink-0 bg-white border-r border-slate-200 p-3 space-y-2 overflow-y-auto">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                Widget Palette (6)
              </div>
              {WIDGET_SPECS.map((spec) => {
                const avail = compatibleNodes(spec.type).length;
                return (
                  <button
                    key={spec.type}
                    type="button"
                    onClick={() => addWidget(spec)}
                    className="w-full px-2.5 py-2 rounded border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-300 text-left space-y-0.5 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold text-slate-800 truncate">
                        {spec.label}
                      </span>
                      <AddRegular className="w-3.5 h-3.5 text-[#107C41] shrink-0" />
                    </div>
                    <div className="text-[9.5px] text-slate-500 leading-tight">
                      {spec.requiresBinding
                        ? avail > 0
                          ? `${avail} compatible node(s) on canvas`
                          : 'No compatible node on canvas yet'
                        : spec.bindingHint}
                    </div>
                  </button>
                );
              })}
            </aside>
          )}

          <main className="flex-1 overflow-y-auto p-4">
            {loading ? (
              <div className="text-xs text-slate-500 p-4">Loading Web UI variants...</div>
            ) : widgets.length === 0 ? (
              <div className="text-center text-xs text-slate-500 py-12">
                No widgets in this variant yet. Add one from the left palette.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 max-w-5xl mx-auto">
                {widgets.map((w, idx) => {
                  const spec = SPEC_BY_TYPE[w.type];
                  const candidates = compatibleNodes(w.type);
                  const boundOk = !spec.requiresBinding || Boolean(resolveBoundNode(w));
                  return (
                    <section
                      key={w.id}
                      className={`${colSpanClass(w.colSpan)} bg-white border ${
                        mode === 'edit'
                          ? boundOk
                            ? 'border-emerald-300 border-dashed'
                            : 'border-amber-400 border-dashed'
                          : 'border-slate-200'
                      } rounded-lg p-3 shadow-xs space-y-2`}
                    >
                      {mode === 'edit' ? (
                        <div className="space-y-1.5 pb-2 border-b border-slate-100">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={w.title}
                              onChange={(e) => updateWidget(w.id, { title: e.target.value })}
                              className="flex-1 min-w-0 h-6 px-1.5 text-[11px] font-semibold border border-slate-300 rounded outline-none"
                            />
                            <select
                              value={w.colSpan}
                              onChange={(e) =>
                                updateWidget(w.id, { colSpan: Number(e.target.value) as 1 | 2 | 3 })
                              }
                              className="h-6 px-1 text-[10px] border border-slate-300 rounded bg-white"
                            >
                              <option value={1}>1/3</option>
                              <option value={2}>2/3</option>
                              <option value={3}>Full</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => moveWidget(idx, -1)}
                              disabled={idx === 0}
                              className="p-0.5 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                            >
                              <ArrowUpRegular className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveWidget(idx, 1)}
                              disabled={idx === widgets.length - 1}
                              className="p-0.5 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                            >
                              <ArrowDownRegular className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeWidget(w.id)}
                              className="p-0.5 text-rose-500 hover:text-rose-700"
                            >
                              <DeleteRegular className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {spec.requiresBinding && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[9.5px] font-semibold text-slate-500 uppercase shrink-0">
                                Bind:
                              </span>
                              <select
                                value={w.sourceNodeId ?? ''}
                                onChange={(e) =>
                                  updateWidget(w.id, {
                                    sourceNodeId: e.target.value || undefined,
                                  })
                                }
                                className={`flex-1 min-w-0 h-6 px-1.5 font-mono text-[10px] border rounded bg-white outline-none ${
                                  boundOk ? 'border-emerald-300 text-slate-800' : 'border-amber-400 text-amber-800'
                                }`}
                              >
                                <option value="">— Unbound (no data) —</option>
                                {candidates.map((n) => (
                                  <option key={n.id} value={n.id}>
                                    {n.data.instanceName} ({n.data.typeId})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      ) : (
                        w.type !== 'header' && (
                          <h3 className="text-[12px] font-semibold text-slate-800">{w.title}</h3>
                        )
                      )}
                      {renderWidgetBody(w)}
                    </section>
                  );
                })}
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
