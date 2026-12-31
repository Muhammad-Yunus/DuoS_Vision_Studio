import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Circle,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Grid,
  Minus,
  MousePointer2,
  Paintbrush,
  Plus,
  Scan,
  Sparkles,
  Square,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import {
  OsdBoxStyle,
  OsdHudPosition,
  OsdLayer,
  OsdLayerType,
  OsdRule,
  OsdRuleField,
  OsdRuleOp,
  OsdRuleTarget,
} from '../shared/types.ts';
import {
  DEFAULT_OSD_LAYERS,
  DEFAULT_OSD_LABEL_EXPR,
  OSD_COLOR_SWATCHES,
  OSD_EXPR_TOKENS,
  formatOsdLabel,
  resolveHudCoords,
} from '../shared/osdDefaults.ts';
import {
  buildOsdBitmapRuns,
  clampOsdFontScale,
  clampOsdThickness,
  getOsdBitmapTextSize,
  getOsdBracketArm,
} from '../shared/osdFont.ts';

function BitmapText5x7({
  text,
  x,
  y,
  scale,
  fill,
}: {
  text: string;
  x: number;
  y: number;
  scale: number;
  fill: string;
}) {
  const runs = useMemo(() => buildOsdBitmapRuns(text, x, y, scale), [text, x, y, scale]);
  return (
    <g fill={fill} shapeRendering="crispEdges">
      {runs.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} />
      ))}
    </g>
  );
}

interface OsdDesignerModalProps {
  open: boolean;
  initialLayers?: OsdLayer[];
  initialMode?: 'direct_yuv' | 'mqtt_only';
  onClose: () => void;
  onSave: (layers: OsdLayer[], mode: 'direct_yuv' | 'mqtt_only') => void;
}

type DesignerTool = 'move' | 'text' | 'rect' | 'circle' | 'line';

const RES_PRESETS = [
  { id: '1920x1080', label: '1920×1080 (Full HD)', w: 1920, h: 1080 },
  { id: '1280x720', label: '1280×720 (HD)', w: 1280, h: 720 },
  { id: '640x480', label: '640×480 (VGA)', w: 640, h: 480 },
];

function evaluateRuleMatch(
  rule: OsdRule,
  vars: { label: string; score: number; x: number; y: number; w: number; h: number }
): boolean {
  if (rule.field === 'label') {
    const a = vars.label.toLowerCase();
    const b = String(rule.value || '').toLowerCase();
    if (rule.op === '!=') return a !== b;
    if (rule.op === 'contains') return b.length > 0 && a.includes(b);
    return a === b;
  }
  const actual =
    rule.field === 'score'
      ? vars.score
      : rule.field === 'w'
        ? vars.w
        : rule.field === 'h'
          ? vars.h
          : rule.field === 'x'
            ? vars.x
            : vars.y;
  const target = Number(rule.value);
  if (!Number.isFinite(target)) return false;
  switch (rule.op) {
    case '=':
      return Math.abs(actual - target) < 0.0001;
    case '!=':
      return Math.abs(actual - target) >= 0.0001;
    case '>':
      return actual > target;
    case '<':
      return actual < target;
    case '>=':
      return actual >= target;
    case '<=':
      return actual <= target;
    default:
      return false;
  }
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export const OsdDesignerModal: React.FC<OsdDesignerModalProps> = ({
  open,
  initialLayers,
  initialMode = 'direct_yuv',
  onClose,
  onSave,
}) => {
  const [layers, setLayers] = useState<OsdLayer[]>(() =>
    Array.isArray(initialLayers) && initialLayers.length > 0
      ? structuredClone(initialLayers)
      : structuredClone(DEFAULT_OSD_LAYERS)
  );
  const [osdMode, setOsdMode] = useState<'direct_yuv' | 'mqtt_only'>(initialMode);
  const [selectedId, setSelectedId] = useState<string>(
    () => (Array.isArray(initialLayers) && initialLayers[0]?.id) || DEFAULT_OSD_LAYERS[0].id
  );
  const [tool, setTool] = useState<DesignerTool>('move');
  const [resId, setResId] = useState<string>('1920x1080');
  const [transparentBg, setTransparentBg] = useState(true);
  const [showGrid, setShowGrid] = useState(false);

  // Preview test variables (in 1920x1080 logical space or % score)
  const [testLabel, setTestLabel] = useState('face');
  const [testScore, setTestScore] = useState('0.93');
  const [testW, setTestW] = useState('460');
  const [testH, setTestH] = useState('520');

  const svgRef = useRef<SVGSVGElement | null>(null);
  const exprInputRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<{
    layerId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origX2?: number;
    origY2?: number;
  } | null>(null);

  const selectedLayer = useMemo(
    () => layers.find((l) => l.id === selectedId) ?? layers[0] ?? null,
    [layers, selectedId]
  );

  const previewRes = useMemo(
    () => RES_PRESETS.find((r) => r.id === resId) ?? RES_PRESETS[0],
    [resId]
  );

  const previewBoxColors = useMemo(() => {
    const scoreNum = Math.max(0, Math.min(1, Number(testScore) || 0));
    const wNum = Math.max(40, Math.min(previewRes.w, Number(testW) || 460));
    const hNum = Math.max(40, Math.min(previewRes.h, Number(testH) || 520));
    const xNum = Math.round((previewRes.w - wNum) / 2);
    const yNum = Math.round((previewRes.h - hNum) / 2);
    const boxLayer = layers.find((l) => l.type === 'boxes');
    let boxColor = boxLayer?.color || '#00FF88';
    let textColor = boxLayer?.color || '#00FF88';
    let textBgColor = boxLayer?.labelBgColor || '#000000';
    let matchedRuleId: string | null = null;
    for (const rule of boxLayer?.rules ?? []) {
      if (
        evaluateRuleMatch(rule, {
          label: testLabel,
          score: scoreNum,
          x: xNum,
          y: yNum,
          w: wNum,
          h: hNum,
        })
      ) {
        if (rule.target === 'both' || rule.target === 'box' || rule.target === 'box_text_bg') boxColor = rule.color;
        if (rule.target === 'both' || rule.target === 'text') textColor = rule.color;
        if (rule.target === 'text_bg' || rule.target === 'box_text_bg') textBgColor = rule.color;
        matchedRuleId = rule.id;
        break;
      }
    }
    return { boxColor, textColor, textBgColor, matchedRuleId, x: xNum, y: yNum, w: wNum, h: hNum, score: scoreNum };
  }, [layers, previewRes.w, previewRes.h, testLabel, testScore, testW, testH]);

  if (!open) return null;

  const updateLayer = (id: string, patch: Partial<OsdLayer>) => {
    setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const addLayer = (type: OsdLayerType, cx = 420, cy = 260) => {
    if (type === 'fps') {
      const existing = layers.find((l) => l.type === 'fps');
      if (existing) {
        updateLayer(existing.id, { visible: true });
        setSelectedId(existing.id);
        setTool('move');
        return;
      }
    }
    const newId = uid('layer');
    const base: OsdLayer = {
      id: newId,
      name:
        type === 'boxes'
          ? 'Detection Boxes'
          : type === 'keypoints'
            ? 'Face Keypoints'
            : type === 'fps'
              ? 'FPS / Latency HUD'
              : type === 'text'
                ? 'Label Text'
                : type === 'rect'
                  ? 'Zone Rect'
                  : type === 'circle'
                    ? 'Marker Circle'
                    : 'Guide Line',
      type,
      visible: true,
      color:
        type === 'keypoints'
          ? '#38BDF8'
          : type === 'boxes'
            ? '#00FF88'
            : type === 'fps'
              ? '#34D399'
              : '#FACC15',
      thickness: type === 'keypoints' ? 6 : type === 'fps' ? 1 : 5,
      fontSize: type === 'text' ? 3 : 2,
      boxStyle: type === 'boxes' ? 'brackets' : 'rect',
      hudPosition: type === 'fps' ? 'TOP_LEFT' : undefined,
      showLabel: true,
      labelExpr: DEFAULT_OSD_LABEL_EXPR,
      showLabelBg: true,
      labelBgColor: '#000000',
      labelOffsetX: 0,
      labelOffsetY: 0,
      labelWidthMode: 'fit',
      labelPadX: 6,
      labelPadY: type === 'fps' ? 4 : 6,
      text: type === 'text' ? 'DUOS CAM 01' : undefined,
      x: type === 'fps' ? 16 : cx,
      y: type === 'fps' ? 16 : cy,
      w: type === 'circle' ? 180 : 320,
      h: type === 'circle' ? 180 : 200,
      x2: cx + 320,
      y2: cy + 80,
      rules: type === 'boxes' ? [] : undefined,
    };
    setLayers((prev) => [...prev, base]);
    setSelectedId(newId);
    setTool('move');
  };

  const moveLayer = (id: string, dir: -1 | 1) => {
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === id);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const duplicateLayer = (layer: OsdLayer) => {
    const copy: OsdLayer = {
      ...structuredClone(layer),
      id: uid('layer'),
      name: `${layer.name} copy`,
      x: (layer.x ?? 100) + 40,
      y: (layer.y ?? 100) + 40,
      x2: layer.x2 !== undefined ? layer.x2 + 40 : undefined,
      y2: layer.y2 !== undefined ? layer.y2 + 40 : undefined,
    };
    setLayers((prev) => [...prev, copy]);
    setSelectedId(copy.id);
  };

  const deleteLayer = (id: string) => {
    setLayers((prev) => {
      const next = prev.filter((l) => l.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id ?? '');
      }
      return next;
    });
  };

  const addRule = (layerId: string) => {
    const layer = layers.find((l) => l.id === layerId);
    if (!layer) return;
    const newRule: OsdRule = {
      id: uid('rule'),
      field: 'score',
      op: '>=',
      value: '0.75',
      target: 'both',
      color: '#38BDF8',
    };
    updateLayer(layerId, { rules: [...(layer.rules ?? []), newRule] });
  };

  const updateRule = (layerId: string, ruleId: string, patch: Partial<OsdRule>) => {
    const layer = layers.find((l) => l.id === layerId);
    if (!layer) return;
    updateLayer(layerId, {
      rules: (layer.rules ?? []).map((r) => (r.id === ruleId ? { ...r, ...patch } : r)),
    });
  };

  const moveRule = (layerId: string, ruleId: string, dir: -1 | 1) => {
    const layer = layers.find((l) => l.id === layerId);
    if (!layer?.rules) return;
    const idx = layer.rules.findIndex((r) => r.id === ruleId);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= layer.rules.length) return;
    const copy = [...layer.rules];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    updateLayer(layerId, { rules: copy });
  };

  const deleteRule = (layerId: string, ruleId: string) => {
    const layer = layers.find((l) => l.id === layerId);
    if (!layer) return;
    updateLayer(layerId, { rules: (layer.rules ?? []).filter((r) => r.id !== ruleId) });
  };

  const svgCoords = (evt: React.MouseEvent<SVGSVGElement>): { x: number; y: number } => {
    const el = svgRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: Math.round(((evt.clientX - rect.left) / Math.max(1, rect.width)) * 1920),
      y: Math.round(((evt.clientY - rect.top) / Math.max(1, rect.height)) * 1080),
    };
  };

  const handleSvgClick = (evt: React.MouseEvent<SVGSVGElement>) => {
    if (tool === 'move') return;
    const { x, y } = svgCoords(evt);
    addLayer(tool, Math.max(0, Math.min(1800, x)), Math.max(0, Math.min(1000, y)));
  };

  const handleLayerPointerDown = (
    evt: React.MouseEvent,
    layer: OsdLayer,
    resolvedPos?: { x: number; y: number }
  ) => {
    if (tool !== 'move' || layer.type === 'boxes' || layer.type === 'keypoints') return;
    evt.stopPropagation();
    setSelectedId(layer.id);
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    dragRef.current = {
      layerId: layer.id,
      startX: ((evt.clientX - rect.left) / Math.max(1, rect.width)) * 1920,
      startY: ((evt.clientY - rect.top) / Math.max(1, rect.height)) * 1080,
      origX: resolvedPos?.x ?? layer.x ?? 100,
      origY: resolvedPos?.y ?? layer.y ?? 100,
      origX2: layer.x2,
      origY2: layer.y2,
    };
  };

  const handleSvgMouseMove = (evt: React.MouseEvent<SVGSVGElement>) => {
    if (!dragRef.current || !svgRef.current) return;
    const d = dragRef.current;
    const rect = svgRef.current.getBoundingClientRect();
    const curX = ((evt.clientX - rect.left) / Math.max(1, rect.width)) * 1920;
    const curY = ((evt.clientY - rect.top) / Math.max(1, rect.height)) * 1080;
    const dx = Math.round(curX - d.startX);
    const dy = Math.round(curY - d.startY);
    const draggedLayer = layers.find((l) => l.id === d.layerId);
    updateLayer(d.layerId, {
      x: Math.max(0, Math.min(1900, d.origX + dx)),
      y: Math.max(0, Math.min(1060, d.origY + dy)),
      ...(draggedLayer?.type === 'fps' ? { hudPosition: 'CUSTOM' as OsdHudPosition } : {}),
      ...(d.origX2 !== undefined ? { x2: Math.max(0, Math.min(1920, d.origX2 + dx)) } : {}),
      ...(d.origY2 !== undefined ? { y2: Math.max(0, Math.min(1080, d.origY2 + dy)) } : {}),
    });
  };

  const handleSvgMouseUp = () => {
    dragRef.current = null;
  };

  const renderInwardRectBorder = (x: number, y: number, w: number, h: number, color: string, t: number) => {
    const tt = Math.max(1, Math.min(t, Math.floor(Math.min(w, h) / 2)));
    return (
      <g fill={color} shapeRendering="crispEdges">
        <rect x={x} y={y} width={w} height={tt} />
        <rect x={x} y={y + h - tt} width={w} height={tt} />
        <rect x={x} y={y} width={tt} height={h} />
        <rect x={x + w - tt} y={y} width={tt} height={h} />
      </g>
    );
  };

  const renderCornerBrackets = (x: number, y: number, w: number, h: number, color: string, t: number) => {
    const arm = getOsdBracketArm(w, h);
    const tt = Math.max(1, Math.min(t, arm));
    return (
      <g fill={color} shapeRendering="crispEdges">
        {/* Top-left */}
        <rect x={x} y={y} width={arm} height={tt} />
        <rect x={x} y={y} width={tt} height={arm} />
        {/* Top-right */}
        <rect x={x + w - arm} y={y} width={arm} height={tt} />
        <rect x={x + w - tt} y={y} width={tt} height={arm} />
        {/* Bottom-left */}
        <rect x={x} y={y + h - tt} width={arm} height={tt} />
        <rect x={x} y={y + h - arm} width={tt} height={arm} />
        {/* Bottom-right */}
        <rect x={x + w - arm} y={y + h - tt} width={arm} height={tt} />
        <rect x={x + w - tt} y={y + h - arm} width={tt} height={arm} />
      </g>
    );
  };

  const checkerboardBg = transparentBg
    ? {
        backgroundImage:
          'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
        backgroundSize: '20px 20px',
        backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
        backgroundColor: '#f8fafc',
      }
    : { backgroundColor: '#0f172a' };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-[1180px] max-h-[92vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shrink-0">
              <Paintbrush className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-slate-900 truncate">
                OSD / Draw Overlay Designer
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Desain bounding box, label 5×7 bitmap, keypoints, bentuk statis &amp; Dynamic IF-Rules (Direct YUV NV21 / MQTT)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={resId}
              onChange={(e) => setResId(e.target.value)}
              className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {RES_PRESETS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-[1fr_360px] bg-slate-50/70">
          {/* Left: Toolbar + Live Preview Canvas + Test Variables */}
          <div className="p-4 flex flex-col gap-3 overflow-y-auto">
            {/* Tool Strip */}
            <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'move', label: 'Move', icon: MousePointer2 },
                  { id: 'text', label: 'Text', icon: Type },
                  { id: 'rect', label: 'Rect', icon: Square },
                  { id: 'circle', label: 'Circle', icon: Circle },
                  { id: 'line', label: 'Line', icon: Minus },
                ] as Array<{ id: DesignerTool; label: string; icon: React.ComponentType<{ className?: string }> }>
              ).map((t) => {
                const Icon = t.icon;
                const active = tool === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => setTool(t.id)}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
              <div className="w-px h-5 bg-slate-200 mx-1" />
              <button
                onClick={() => addLayer('boxes')}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition-colors"
              >
                <Scan className="w-3.5 h-3.5" />
                + Boxes
              </button>
              <button
                onClick={() => addLayer('keypoints')}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100 transition-colors"
              >
                <Crosshair className="w-3.5 h-3.5" />
                + Keypoints
              </button>
              <button
                onClick={() => addLayer('fps')}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  layers.some((l) => l.type === 'fps' && l.visible !== false)
                    ? 'bg-violet-100 text-violet-800 border-violet-300'
                    : 'bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                + FPS
              </button>
              <button
                onClick={() => setShowGrid((v) => !v)}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ml-auto ${
                  showGrid
                    ? 'bg-amber-50 text-amber-700 border-amber-300'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                Grid
              </button>
            </div>

            {/* Preview Frame */}
            <div className="bg-slate-950 rounded-xl p-4 flex items-center justify-center border border-slate-800 shadow-inner">
              <div
                className="relative w-full max-w-[680px] aspect-video rounded-md overflow-hidden border border-slate-400/50"
                style={checkerboardBg}
              >
                <svg
                  ref={svgRef}
                  viewBox={`0 0 ${previewRes.w} ${previewRes.h}`}
                  className={`w-full h-full select-none ${tool === 'move' ? 'cursor-default' : 'cursor-crosshair'}`}
                  onClick={handleSvgClick}
                  onMouseMove={handleSvgMouseMove}
                  onMouseUp={handleSvgMouseUp}
                  onMouseLeave={handleSvgMouseUp}
                >
                  {showGrid && (
                    <g stroke="rgba(100,116,139,0.28)" strokeWidth="1">
                      {[1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6].map((frac) => {
                        const gx = Math.round(previewRes.w * frac);
                        return <line key={`gx-${gx}`} x1={gx} y1={0} x2={gx} y2={previewRes.h} />;
                      })}
                      {[1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6].map((frac) => {
                        const gy = Math.round(previewRes.h * frac);
                        return <line key={`gy-${gy}`} x1={0} y1={gy} x2={previewRes.w} y2={gy} />;
                      })}
                    </g>
                  )}

                  {layers.map((layer) => {
                    if (!layer.visible) return null;
                    const isSel = layer.id === selectedLayer?.id;
                    const scaleX = previewRes.w / 1920;
                    const scaleY = previewRes.h / 1080;
                    if (layer.type === 'boxes') {
                      const { x, y, w, h, boxColor, textColor, textBgColor, score } = previewBoxColors;
                      const thick = clampOsdThickness(layer.thickness, 5);
                      const fontScale = clampOsdFontScale(layer.fontSize, 3);
                      return (
                        <g key={layer.id} onClick={() => setSelectedId(layer.id)}>
                          {layer.boxStyle === 'filled' && (
                            <>
                              <rect
                                x={x}
                                y={y}
                                width={w}
                                height={h}
                                fill={boxColor}
                                fillOpacity={0.22}
                              />
                              {renderInwardRectBorder(x, y, w, h, boxColor, thick)}
                            </>
                          )}
                          {layer.boxStyle === 'rect' && renderInwardRectBorder(x, y, w, h, boxColor, thick)}
                          {(layer.boxStyle === 'brackets' || !layer.boxStyle) &&
                            renderCornerBrackets(x, y, w, h, boxColor, thick)}
                          {layer.showLabel !== false && (() => {
                            const labelText = formatOsdLabel(layer.labelExpr, {
                              label: testLabel || 'face',
                              score,
                              classId: 0,
                              idx: 0,
                              x,
                              y,
                              w,
                              h,
                            });
                            const padX = Math.max(0, Math.min(100, Math.round(Number(layer.labelPadX ?? fontScale))));
                            const padY = Math.max(0, Math.min(100, Math.round(Number(layer.labelPadY ?? fontScale))));
                            const offsetX = Math.max(-500, Math.min(500, Math.round(Number(layer.labelOffsetX ?? 0))));
                            const offsetY = Math.max(-500, Math.min(500, Math.round(Number(layer.labelOffsetY ?? 0))));
                            const textSize = getOsdBitmapTextSize(labelText, fontScale);
                            const fitBgW = textSize.w + padX * 2;
                            const bgW = layer.labelWidthMode === 'match_box' ? Math.max(fitBgW, w) : fitBgW;
                            const bgH = textSize.h + padY * 2;
                            const bgX = Math.max(0, x + offsetX);
                            let bgY = y - bgH - 4 + offsetY;
                            if (bgY < 4) bgY = y + 6;
                            const showBg = layer.showLabelBg !== false;
                            const bgColor = textBgColor || '#000000';
                            return (
                              <g>
                                {showBg && bgW > 0 && bgH > 0 && (
                                  <rect
                                    x={bgX}
                                    y={bgY}
                                    width={bgW}
                                    height={bgH}
                                    fill={bgColor}
                                    shapeRendering="crispEdges"
                                  />
                                )}
                                <BitmapText5x7
                                  text={labelText}
                                  x={bgX + padX}
                                  y={bgY + padY}
                                  scale={fontScale}
                                  fill={textColor}
                                />
                              </g>
                            );
                          })()}
                        </g>
                      );
                    }
                    if (layer.type === 'keypoints') {
                      const { x, y, w, h } = previewBoxColors;
                      const pts = [
                        { px: x + w * 0.32, py: y + h * 0.36 },
                        { px: x + w * 0.68, py: y + h * 0.36 },
                        { px: x + w * 0.5, py: y + h * 0.54 },
                        { px: x + w * 0.36, py: y + h * 0.72 },
                        { px: x + w * 0.64, py: y + h * 0.72 },
                      ];
                      const rad = Math.max(2, Math.min(20, Math.round(Number(layer.thickness ?? 4))));
                      return (
                        <g key={layer.id} onClick={() => setSelectedId(layer.id)}>
                          {pts.map((p, idx) => (
                            <circle key={idx} cx={p.px} cy={p.py} r={rad} fill={layer.color} />
                          ))}
                        </g>
                      );
                    }
                    if (layer.type === 'fps') {
                      const fontScale = clampOsdFontScale(layer.fontSize, 2);
                      const padX = Math.max(0, Math.min(100, Math.round(Number(layer.labelPadX ?? 2))));
                      const padY = Math.max(0, Math.min(100, Math.round(Number(layer.labelPadY ?? 2))));
                      const hudText = 'FPS:26 DET:2 INF:49ms';
                      const textSize = getOsdBitmapTextSize(hudText, fontScale);
                      const bgW = textSize.w + padX * 2;
                      const bgH = textSize.h + padY * 2;
                      const logicalPos = resolveHudCoords(layer, 1920, 1080, bgW, bgH, 16);
                      const pos =
                        layer.hudPosition === 'CUSTOM'
                          ? { x: Math.round(logicalPos.x * scaleX), y: Math.round(logicalPos.y * scaleY) }
                          : resolveHudCoords(layer, previewRes.w, previewRes.h, bgW, bgH, 16);
                      return (
                        <g
                          key={layer.id}
                          className="cursor-move"
                          onMouseDown={(e) => handleLayerPointerDown(e, layer, logicalPos)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(layer.id);
                          }}
                        >
                          <rect
                            x={pos.x}
                            y={pos.y}
                            width={bgW}
                            height={bgH}
                            fill={layer.showLabelBg === false ? 'none' : layer.labelBgColor || '#000000'}
                            stroke={isSel ? '#FACC15' : 'none'}
                            strokeDasharray="6 4"
                            strokeWidth="2"
                            shapeRendering="crispEdges"
                          />
                          <BitmapText5x7
                            text={hudText}
                            x={pos.x + padX}
                            y={pos.y + padY}
                            scale={fontScale}
                            fill={layer.color}
                          />
                        </g>
                      );
                    }
                    if (layer.type === 'text') {
                      const fontScale = clampOsdFontScale(layer.fontSize, 2);
                      const padX = Math.max(0, Math.min(100, Math.round(Number(layer.labelPadX ?? fontScale))));
                      const padY = Math.max(0, Math.min(100, Math.round(Number(layer.labelPadY ?? fontScale))));
                      const tx = Math.round((layer.x ?? 40) * scaleX);
                      const ty = Math.round((layer.y ?? 80) * scaleY);
                      const txt = layer.text || 'DUOS';
                      const textSize = getOsdBitmapTextSize(txt, fontScale);
                      const bgW = textSize.w + padX * 2;
                      const bgH = textSize.h + padY * 2;
                      return (
                        <g
                          key={layer.id}
                          className="cursor-move"
                          onMouseDown={(e) => handleLayerPointerDown(e, layer)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(layer.id);
                          }}
                        >
                          <rect
                            x={tx}
                            y={ty}
                            width={bgW}
                            height={bgH}
                            fill={layer.showLabelBg === false ? 'none' : layer.labelBgColor || '#000000'}
                            stroke={isSel ? '#FACC15' : 'none'}
                            strokeDasharray="6 4"
                            strokeWidth="2"
                            shapeRendering="crispEdges"
                          />
                          <BitmapText5x7
                            text={txt}
                            x={tx + padX}
                            y={ty + padY}
                            scale={fontScale}
                            fill={layer.color}
                          />
                        </g>
                      );
                    }
                    if (layer.type === 'rect') {
                      const rx = Math.round((layer.x ?? 120) * scaleX);
                      const ry = Math.round((layer.y ?? 120) * scaleY);
                      const rw = Math.round((layer.w ?? 320) * scaleX);
                      const rh = Math.round((layer.h ?? 200) * scaleY);
                      const rt = clampOsdThickness(layer.thickness, 3);
                      return (
                        <g
                          key={layer.id}
                          className="cursor-move"
                          onMouseDown={(e) => handleLayerPointerDown(e, layer)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(layer.id);
                          }}
                        >
                          {layer.boxStyle === 'filled' && (
                            <rect x={rx} y={ry} width={rw} height={rh} fill={layer.color} fillOpacity={0.2} />
                          )}
                          {layer.boxStyle === 'brackets'
                            ? renderCornerBrackets(rx, ry, rw, rh, layer.color, rt)
                            : renderInwardRectBorder(rx, ry, rw, rh, layer.color, rt)}
                        </g>
                      );
                    }
                    if (layer.type === 'circle') {
                      const ct = clampOsdThickness(layer.thickness, 3);
                      const r = Math.max(4, Math.round(((layer.w ?? 160) / 2) * scaleX));
                      return (
                        <circle
                          key={layer.id}
                          cx={Math.round((layer.x ?? 400) * scaleX)}
                          cy={Math.round((layer.y ?? 300) * scaleY)}
                          r={Math.max(2, r - ct / 2)}
                          fill="none"
                          stroke={layer.color}
                          strokeWidth={ct}
                          strokeDasharray={isSel ? '8 5' : undefined}
                          className="cursor-move"
                          onMouseDown={(e) => handleLayerPointerDown(e, layer)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(layer.id);
                          }}
                        />
                      );
                    }
                    return (
                      <line
                        key={layer.id}
                        x1={Math.round((layer.x ?? 100) * scaleX)}
                        y1={Math.round((layer.y ?? 100) * scaleY)}
                        x2={Math.round((layer.x2 ?? 480) * scaleX)}
                        y2={Math.round((layer.y2 ?? 200) * scaleY)}
                        stroke={layer.color}
                        strokeWidth={clampOsdThickness(layer.thickness, 3)}
                        className="cursor-move"
                        onMouseDown={(e) => handleLayerPointerDown(e, layer)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedId(layer.id);
                        }}
                      />
                    );
                  })}
                </svg>
              </div>
            </div>

            {/* Bottom Controls: Render Mode + Background + Preview Test Vars */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={transparentBg}
                    onChange={(e) => setTransparentBg(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  Transparent Checkerboard
                </label>

                <div className="flex items-center gap-1.5 bg-slate-100 rounded-lg p-0.5 text-[11px] font-medium">
                  <button
                    onClick={() => setOsdMode('direct_yuv')}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      osdMode === 'direct_yuv'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Direct YUV (On-Board)
                  </button>
                  <button
                    onClick={() => setOsdMode('mqtt_only')}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      osdMode === 'mqtt_only'
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    MQTT Only (Web Canvas)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-0.5">
                    Test Label
                  </label>
                  <input
                    value={testLabel}
                    onChange={(e) => setTestLabel(e.target.value)}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-0.5">
                    Test Score (0–1)
                  </label>
                  <input
                    value={testScore}
                    onChange={(e) => setTestScore(e.target.value)}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-0.5">
                    Box Width
                  </label>
                  <input
                    value={testW}
                    onChange={(e) => setTestW(e.target.value)}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-0.5">
                    Box Height
                  </label>
                  <input
                    value={testH}
                    onChange={(e) => setTestH(e.target.value)}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="text-[11px] text-slate-500 font-mono">
                {previewRes.w}×{previewRes.h} px · {layers.length} layer(s) ·{' '}
                {Math.round(previewBoxColors.score * 100)}% ·{' '}
                {previewBoxColors.w * previewBoxColors.h} px² ·{' '}
                {osdMode === 'direct_yuv' ? 'NV21 Direct Render' : 'Stream Clean + MQTT'}
              </div>
            </div>
          </div>

          {/* Right: Layers List + Selected Layer Properties + Dynamic IF-Rules */}
          <div className="border-l border-slate-200 bg-white flex flex-col overflow-y-auto p-4 gap-4">
            {/* Layers */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-900">
                  Layers ({layers.length})
                </span>
                <span className="text-[10px] text-slate-400">Top draws last</span>
              </div>
              <div className="flex flex-col gap-1.5">
                {layers.map((layer, idx) => {
                  const active = layer.id === selectedLayer?.id;
                  return (
                    <div
                      key={layer.id}
                      onClick={() => setSelectedId(layer.id)}
                      className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg border cursor-pointer transition-colors ${
                        active
                          ? 'bg-amber-50 border-amber-300 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                        {layer.type}
                      </span>
                      <span className="text-xs font-medium truncate flex-1">{layer.name}</span>
                      {layer.rules && layer.rules.length > 0 && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                          {layer.rules.length}R
                        </span>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          moveLayer(layer.id, -1);
                        }}
                        disabled={idx === 0}
                        className="p-0.5 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          moveLayer(layer.id, 1);
                        }}
                        disabled={idx === layers.length - 1}
                        className="p-0.5 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          updateLayer(layer.id, { visible: !layer.visible });
                        }}
                        className="p-0.5 text-slate-400 hover:text-slate-700"
                      >
                        {layer.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          duplicateLayer(layer);
                        }}
                        className="p-0.5 text-slate-400 hover:text-slate-700"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteLayer(layer.id);
                        }}
                        className="p-0.5 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Selected Layer Properties */}
            {selectedLayer && (
              <div className="pt-3 border-t border-slate-200 flex flex-col gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Layer Name
                  </label>
                  <input
                    value={selectedLayer.name}
                    onChange={(e) => updateLayer(selectedLayer.id, { name: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                {(selectedLayer.type === 'boxes' || selectedLayer.type === 'rect') && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Box Style
                    </label>
                    <select
                      value={selectedLayer.boxStyle || 'brackets'}
                      onChange={(e) =>
                        updateLayer(selectedLayer.id, { boxStyle: e.target.value as OsdBoxStyle })
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    >
                      <option value="brackets">Corner Brackets (HUD)</option>
                      <option value="rect">Solid Rectangle</option>
                      <option value="filled">Translucent Fill + Border</option>
                    </select>
                  </div>
                )}

                {selectedLayer.type === 'text' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Static Text
                    </label>
                    <input
                      value={selectedLayer.text || ''}
                      onChange={(e) => updateLayer(selectedLayer.id, { text: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                )}

                {/* Color Picker + Swatches */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Color
                  </label>
                  <div className="flex items-center gap-2 mb-2">
                    <input
                      type="color"
                      value={selectedLayer.color}
                      onChange={(e) => updateLayer(selectedLayer.id, { color: e.target.value })}
                      className="w-8 h-7 rounded border border-slate-200 cursor-pointer bg-white"
                    />
                    <input
                      value={selectedLayer.color}
                      onChange={(e) => updateLayer(selectedLayer.id, { color: e.target.value })}
                      className="flex-1 px-2 py-1 text-xs font-mono border border-slate-200 rounded-lg uppercase"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {OSD_COLOR_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        onClick={() => updateLayer(selectedLayer.id, { color: hex })}
                        className={`w-5 h-5 rounded border transition-transform hover:scale-110 ${
                          selectedLayer.color.toLowerCase() === hex.toLowerCase()
                            ? 'ring-2 ring-slate-900 border-white'
                            : 'border-slate-300'
                        }`}
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    ))}
                  </div>
                </div>

                {selectedLayer.type === 'boxes' && (
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedLayer.showLabel !== false}
                      onChange={(e) => updateLayer(selectedLayer.id, { showLabel: e.target.checked })}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    Show Box Label &amp; Score
                  </label>
                )}

                {selectedLayer.type === 'fps' && (
                  <div className="flex flex-col gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        HUD Position
                      </label>
                      <select
                        value={selectedLayer.hudPosition || 'TOP_LEFT'}
                        onChange={(e) =>
                          updateLayer(selectedLayer.id, {
                            hudPosition: e.target.value as OsdHudPosition,
                          })
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="TOP_LEFT">Top Left</option>
                        <option value="TOP_RIGHT">Top Right</option>
                        <option value="BOTTOM_LEFT">Bottom Left</option>
                        <option value="BOTTOM_RIGHT">Bottom Right</option>
                        <option value="CUSTOM">Custom (Drag / X, Y)</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                          X (px)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={1900}
                          value={selectedLayer.x ?? 16}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              hudPosition: 'CUSTOM',
                              x: Math.max(0, Math.min(1900, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                          Y (px)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={1060}
                          value={selectedLayer.y ?? 16}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              hudPosition: 'CUSTOM',
                              y: Math.max(0, Math.min(1060, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md bg-white"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {((selectedLayer.type === 'boxes' && selectedLayer.showLabel !== false) ||
                  selectedLayer.type === 'text' ||
                  selectedLayer.type === 'fps') && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col gap-2">
                    {selectedLayer.type === 'boxes' && (() => {
                      const currentExpr = selectedLayer.labelExpr ?? DEFAULT_OSD_LABEL_EXPR;
                      const insertToken = (tok: string) => {
                        const el = exprInputRef.current;
                        if (el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
                          const start = el.selectionStart;
                          const end = el.selectionEnd;
                          const next = currentExpr.slice(0, start) + tok + currentExpr.slice(end);
                          updateLayer(selectedLayer.id, { labelExpr: next });
                          requestAnimationFrame(() => {
                            el.focus();
                            const caret = start + tok.length;
                            el.setSelectionRange(caret, caret);
                          });
                        } else {
                          updateLayer(selectedLayer.id, { labelExpr: currentExpr + tok });
                        }
                      };
                      const sampleText = formatOsdLabel(currentExpr, {
                        label: testLabel || 'face',
                        score: previewBoxColors.score,
                        classId: 0,
                        idx: 0,
                        x: previewBoxColors.x,
                        y: previewBoxColors.y,
                        w: previewBoxColors.w,
                        h: previewBoxColors.h,
                      });
                      return (
                        <div className="flex flex-col gap-1.5 pb-2 border-b border-slate-200/80">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-[11px] font-semibold text-slate-700">
                              Label Format Expression
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                updateLayer(selectedLayer.id, { labelExpr: DEFAULT_OSD_LABEL_EXPR })
                              }
                              className="text-[10px] font-medium text-slate-500 hover:text-slate-900 underline"
                            >
                              Reset
                            </button>
                          </div>
                          <input
                            ref={exprInputRef}
                            value={currentExpr}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, { labelExpr: e.target.value })
                            }
                            placeholder="{label} {score_pct}%"
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          />
                          <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                            <span>Preview:</span>
                            <span className="font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-900 text-emerald-300 truncate">
                              {sampleText || '(empty)'}
                            </span>
                          </div>
                          <div className="pt-0.5">
                            <div className="text-[9px] font-bold uppercase tracking-wide text-slate-400 mb-1">
                              BBOX_DATA Quick Insert
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {OSD_EXPR_TOKENS.map((t) => (
                                <button
                                  key={t.token}
                                  type="button"
                                  onClick={() => insertToken(t.token)}
                                  title={t.desc}
                                  className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-white border border-slate-200 text-slate-700 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 transition-colors"
                                >
                                  {t.token}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedLayer.showLabelBg !== false}
                        onChange={(e) =>
                          updateLayer(selectedLayer.id, { showLabelBg: e.target.checked })
                        }
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      Label Background
                    </label>
                    {selectedLayer.showLabelBg !== false ? (
                      <>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={selectedLayer.labelBgColor || '#000000'}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, { labelBgColor: e.target.value })
                            }
                            className="w-8 h-7 rounded border border-slate-200 cursor-pointer bg-white"
                          />
                          <input
                            value={selectedLayer.labelBgColor || '#000000'}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, { labelBgColor: e.target.value })
                            }
                            className="flex-1 px-2 py-1 text-xs font-mono border border-slate-200 rounded-lg uppercase bg-white"
                          />
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {OSD_COLOR_SWATCHES.map((hex) => (
                            <button
                              key={`bg-${hex}`}
                              onClick={() =>
                                updateLayer(selectedLayer.id, { labelBgColor: hex })
                              }
                              className={`w-5 h-5 rounded border transition-transform hover:scale-110 ${
                                (selectedLayer.labelBgColor || '#000000').toLowerCase() ===
                                hex.toLowerCase()
                                  ? 'ring-2 ring-slate-900 border-white'
                                  : 'border-slate-300'
                              }`}
                              style={{ backgroundColor: hex }}
                              title={hex}
                            />
                          ))}
                        </div>
                      </>
                    ) : (
                      <p className="text-[10px] text-slate-500">
                        Transparent — teks digambar langsung tanpa latar belakang.
                      </p>
                    )}

                    {/* Padding X / Y */}
                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/80">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                          Padding X (px)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={selectedLayer.labelPadX ?? (selectedLayer.type === 'text' ? 8 : selectedLayer.fontSize ?? 6)}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              labelPadX: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                          Padding Y (px)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={selectedLayer.labelPadY ?? (selectedLayer.type === 'text' ? 6 : selectedLayer.fontSize ?? 6)}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              labelPadY: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md bg-white"
                        />
                      </div>
                    </div>

                    {/* Offset X / Y & Min Width (for detection box labels) */}
                    {selectedLayer.type === 'boxes' && (
                      <>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              Offset X (px)
                            </label>
                            <input
                              type="number"
                              min={-500}
                              max={500}
                              value={selectedLayer.labelOffsetX ?? 0}
                              onChange={(e) =>
                                updateLayer(selectedLayer.id, {
                                  labelOffsetX: Math.max(-500, Math.min(500, Number(e.target.value) || 0)),
                                })
                              }
                              className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              Offset Y (px)
                            </label>
                            <input
                              type="number"
                              min={-500}
                              max={500}
                              value={selectedLayer.labelOffsetY ?? 0}
                              onChange={(e) =>
                                updateLayer(selectedLayer.id, {
                                  labelOffsetY: Math.max(-500, Math.min(500, Number(e.target.value) || 0)),
                                })
                              }
                              className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md bg-white"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                            Label Min Width
                          </label>
                          <select
                            value={selectedLayer.labelWidthMode || 'fit'}
                            onChange={(e) =>
                              updateLayer(selectedLayer.id, {
                                labelWidthMode: e.target.value as 'fit' | 'match_box',
                              })
                            }
                            className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md bg-white"
                          >
                            <option value="fit">Fit Text Width</option>
                            <option value="match_box">Min = Detection Box Width</option>
                          </select>
                        </div>
                      </>
                    )}
                  </div>
                )}

                <div className={`grid gap-2 ${selectedLayer.type === 'fps' ? 'grid-cols-1' : 'grid-cols-2'}`}>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Font Scale
                    </label>
                    <select
                      value={selectedLayer.fontSize}
                      onChange={(e) =>
                        updateLayer(selectedLayer.id, { fontSize: Number(e.target.value) })
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((s) => (
                        <option key={s} value={s}>
                          {s}x
                        </option>
                      ))}
                    </select>
                  </div>
                  {selectedLayer.type !== 'fps' && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Thickness
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={selectedLayer.thickness}
                        onChange={(e) =>
                          updateLayer(selectedLayer.id, {
                            thickness: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                          })
                        }
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-lg"
                      />
                    </div>
                  )}
                </div>

                {/* Dynamic IF-Rules (for boxes layer) */}
                {selectedLayer.type === 'boxes' && (
                  <div className="pt-3 border-t border-slate-200">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                        <span className="text-xs font-semibold text-slate-900">
                          Dynamic Rules
                        </span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                          {(selectedLayer.rules ?? []).length}
                        </span>
                      </div>
                      <button
                        onClick={() => addRule(selectedLayer.id)}
                        className="flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
                      >
                        <Plus className="w-3 h-3" />
                        Add Rule
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500 mb-2">
                      <span>Top rule wins · else fallback</span>
                      <span className="flex items-center gap-1 font-mono">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-slate-300"
                          style={{ backgroundColor: selectedLayer.color }}
                        />
                        {selectedLayer.color}
                      </span>
                    </div>

                    <div className="flex flex-col gap-2">
                      {(selectedLayer.rules ?? []).map((rule, rIdx) => {
                        const isMatched = previewBoxColors.matchedRuleId === rule.id;
                        return (
                          <div
                            key={rule.id}
                            className={`p-2.5 rounded-xl border flex flex-col gap-2 ${
                              isMatched
                                ? 'bg-emerald-50/70 border-emerald-300'
                                : 'bg-slate-50 border-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 uppercase">
                              <span>
                                IF {isMatched ? '· MATCHED' : ''}
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => moveRule(selectedLayer.id, rule.id, -1)}
                                  disabled={rIdx === 0}
                                  className="hover:text-slate-800 disabled:opacity-30"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  onClick={() => moveRule(selectedLayer.id, rule.id, 1)}
                                  disabled={rIdx === (selectedLayer.rules?.length ?? 1) - 1}
                                  className="hover:text-slate-800 disabled:opacity-30"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                                <button
                                  onClick={() => deleteRule(selectedLayer.id, rule.id)}
                                  className="hover:text-rose-600"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-[1fr_68px] gap-1.5">
                              <select
                                value={rule.field}
                                onChange={(e) =>
                                  updateRule(selectedLayer.id, rule.id, {
                                    field: e.target.value as OsdRuleField,
                                  })
                                }
                                className="px-2 py-1 text-[11px] bg-white border border-slate-200 rounded-md"
                              >
                                <option value="label">label</option>
                                <option value="score">score</option>
                                <option value="w">width</option>
                                <option value="h">height</option>
                                <option value="x">x</option>
                                <option value="y">y</option>
                              </select>
                              <select
                                value={rule.op}
                                onChange={(e) =>
                                  updateRule(selectedLayer.id, rule.id, {
                                    op: e.target.value as OsdRuleOp,
                                  })
                                }
                                className="px-1.5 py-1 text-[11px] bg-white border border-slate-200 rounded-md"
                              >
                                <option value="=">=</option>
                                <option value="!=">!=</option>
                                <option value=">">&gt;</option>
                                <option value="<">&lt;</option>
                                <option value=">=">&gt;=</option>
                                <option value="<=">&lt;=</option>
                                <option value="contains">contains</option>
                              </select>
                            </div>

                            <div className="grid grid-cols-[1fr_118px] gap-1.5">
                              <input
                                value={rule.value}
                                onChange={(e) =>
                                  updateRule(selectedLayer.id, rule.id, { value: e.target.value })
                                }
                                placeholder="value"
                                className="px-2 py-1 text-[11px] bg-white border border-slate-200 rounded-md"
                              />
                              <select
                                value={rule.target}
                                onChange={(e) =>
                                  updateRule(selectedLayer.id, rule.id, {
                                    target: e.target.value as OsdRuleTarget,
                                  })
                                }
                                className="px-1.5 py-1 text-[11px] bg-white border border-slate-200 rounded-md"
                              >
                                <option value="both">Box &amp; Text</option>
                                <option value="box">Box Only</option>
                                <option value="text">Text Only</option>
                                <option value="text_bg">Text Bg</option>
                                <option value="box_text_bg">Box &amp; Text Bg</option>
                              </select>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] font-bold text-slate-500">THEN</span>
                                <input
                                  type="color"
                                  value={rule.color}
                                  onChange={(e) =>
                                    updateRule(selectedLayer.id, rule.id, { color: e.target.value })
                                  }
                                  className="w-6 h-5 rounded border border-slate-200 cursor-pointer"
                                />
                                <span className="text-[10px] font-mono text-slate-600 uppercase">
                                  {rule.color}
                                </span>
                              </div>
                              <div className="flex items-center gap-1">
                                {OSD_COLOR_SWATCHES.slice(0, 6).map((hex) => (
                                  <button
                                    key={hex}
                                    onClick={() =>
                                      updateRule(selectedLayer.id, rule.id, { color: hex })
                                    }
                                    className="w-3.5 h-3.5 rounded-sm border border-slate-300"
                                    style={{ backgroundColor: hex }}
                                  />
                                ))}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-white flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">
            Aturan &amp; bentuk di-compile ke C Direct-YUV (NV21) pada <code className="font-mono text-slate-700">main.c</code>; mode render juga dapat diganti live via MQTT.
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              onClick={() => onSave(layers, osdMode)}
              className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors"
            >
              Save Drawing Layers
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
