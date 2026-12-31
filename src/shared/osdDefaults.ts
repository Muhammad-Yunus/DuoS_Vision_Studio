import { OsdLayer } from './types.ts';

export const DEFAULT_OSD_LABEL_EXPR = '{label} {score_pct}%';

export interface OsdExprToken {
  token: string;
  label: string;
  desc: string;
}

export const OSD_EXPR_TOKENS: OsdExprToken[] = [
  { token: '{label}', label: 'label', desc: 'Class name (e.g. face, person)' },
  { token: '{score_pct}', label: 'score_pct', desc: 'Confidence % integer (0–100)' },
  { token: '{score}', label: 'score', desc: 'Confidence float (0.00–1.00)' },
  { token: '{class_id}', label: 'class_id', desc: 'Numeric class ID' },
  { token: '{idx}', label: 'idx', desc: 'Detection index (0..N)' },
  { token: '{x}', label: 'x', desc: 'Box left X (x1)' },
  { token: '{y}', label: 'y', desc: 'Box top Y (y1)' },
  { token: '{x2}', label: 'x2', desc: 'Box right X (x2)' },
  { token: '{y2}', label: 'y2', desc: 'Box bottom Y (y2)' },
  { token: '{w}', label: 'w', desc: 'Box width (px)' },
  { token: '{h}', label: 'h', desc: 'Box height (px)' },
  { token: '{cx}', label: 'cx', desc: 'Center X (px)' },
  { token: '{cy}', label: 'cy', desc: 'Center Y (px)' },
  { token: '{area}', label: 'area', desc: 'Box area (w × h px²)' },
];

export interface OsdLabelVars {
  label: string;
  score: number;
  classId?: number;
  idx?: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Formats an OSD label expression template for UI preview and live Web Canvas overlay. */
export function formatOsdLabel(template: string | undefined, vars: OsdLabelVars): string {
  const tpl = template && template.length > 0 ? template : DEFAULT_OSD_LABEL_EXPR;
  const x1 = Math.round(vars.x);
  const y1 = Math.round(vars.y);
  const w = Math.max(0, Math.round(vars.w));
  const h = Math.max(0, Math.round(vars.h));
  const x2 = x1 + w;
  const y2 = y1 + h;
  const cx = Math.round((x1 + x2) / 2);
  const cy = Math.round((y1 + y2) / 2);
  const score = Math.max(0, Math.min(1, Number(vars.score) || 0));
  const scorePct = Math.round(score * 100);
  const label = vars.label || 'obj';

  return tpl.replace(/\{([a-zA-Z0-9_%]+)\}/g, (match, rawKey: string) => {
    const key = rawKey.toLowerCase();
    switch (key) {
      case 'label': return label;
      case 'score_pct': return String(scorePct);
      case 'score%': return `${scorePct}%`;
      case 'score': return score.toFixed(2);
      case 'class_id': return String(Math.round(vars.classId ?? 0));
      case 'idx':
      case 'id': return String(Math.round(vars.idx ?? 0));
      case 'x':
      case 'x1': return String(x1);
      case 'y':
      case 'y1': return String(y1);
      case 'x2': return String(x2);
      case 'y2': return String(y2);
      case 'w': return String(w);
      case 'h': return String(h);
      case 'cx': return String(cx);
      case 'cy': return String(cy);
      case 'area': return String(w * h);
      default: return match;
    }
  });
}

function escapeCPrintfLiteral(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\r\n]/g, ' ')
    .replace(/%/g, '%%');
}

/** Compiles an OSD label expression into a safe C snprintf statement reading from local_rects[i]. */
export function compileOsdLabelExprToC(template: string | undefined): string {
  const tpl = template && template.length > 0 ? template : DEFAULT_OSD_LABEL_EXPR;
  const re = /\{([a-zA-Z0-9_%]+)\}/g;
  let fmt = '';
  const args: string[] = [];
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(tpl)) !== null) {
    if (m.index > lastIdx) {
      fmt += escapeCPrintfLiteral(tpl.slice(lastIdx, m.index));
    }
    const key = m[1].toLowerCase();
    switch (key) {
      case 'label':
        fmt += '%s';
        args.push('(local_rects[i].label[0] ? local_rects[i].label : "obj")');
        break;
      case 'score_pct':
        fmt += '%d';
        args.push('((int)(local_rects[i].score * 100.0f + 0.5f))');
        break;
      case 'score%':
        fmt += '%d%%';
        args.push('((int)(local_rects[i].score * 100.0f + 0.5f))');
        break;
      case 'score':
        fmt += '%.2f';
        args.push('(local_rects[i].score)');
        break;
      case 'class_id':
        fmt += '%d';
        args.push('(local_rects[i].class_id)');
        break;
      case 'idx':
      case 'id':
        fmt += '%d';
        args.push('(i)');
        break;
      case 'x':
      case 'x1':
        fmt += '%d';
        args.push('(local_rects[i].x1)');
        break;
      case 'y':
      case 'y1':
        fmt += '%d';
        args.push('(local_rects[i].y1)');
        break;
      case 'x2':
        fmt += '%d';
        args.push('(local_rects[i].x2)');
        break;
      case 'y2':
        fmt += '%d';
        args.push('(local_rects[i].y2)');
        break;
      case 'w':
        fmt += '%d';
        args.push('(local_rects[i].x2 - local_rects[i].x1)');
        break;
      case 'h':
        fmt += '%d';
        args.push('(local_rects[i].y2 - local_rects[i].y1)');
        break;
      case 'cx':
        fmt += '%d';
        args.push('((local_rects[i].x1 + local_rects[i].x2) / 2)');
        break;
      case 'cy':
        fmt += '%d';
        args.push('((local_rects[i].y1 + local_rects[i].y2) / 2)');
        break;
      case 'area':
        fmt += '%d';
        args.push('((local_rects[i].x2 - local_rects[i].x1) * (local_rects[i].y2 - local_rects[i].y1))');
        break;
      default:
        fmt += escapeCPrintfLiteral(m[0]);
        break;
    }
    lastIdx = re.lastIndex;
  }
  if (lastIdx < tpl.length) {
    fmt += escapeCPrintfLiteral(tpl.slice(lastIdx));
  }
  if (args.length === 0) {
    return `snprintf(lbuf, sizeof(lbuf), "${fmt}");`;
  }
  return `snprintf(lbuf, sizeof(lbuf), "${fmt}", ${args.join(', ')});`;
}

export const DEFAULT_OSD_LAYERS: OsdLayer[] = [
  {
    id: 'layer-boxes-default',
    name: 'Detection Boxes',
    type: 'boxes',
    visible: true,
    color: '#00FF88',
    thickness: 5,
    fontSize: 3,
    boxStyle: 'brackets',
    showLabel: true,
    labelExpr: DEFAULT_OSD_LABEL_EXPR,
    showLabelBg: true,
    labelBgColor: '#000000',
    labelOffsetX: 0,
    labelOffsetY: 0,
    labelWidthMode: 'fit',
    labelPadX: 6,
    labelPadY: 6,
    rules: [
      {
        id: 'rule-high-conf',
        field: 'score',
        op: '>=',
        value: '0.75',
        target: 'both',
        color: '#00FF88',
      },
      {
        id: 'rule-low-conf',
        field: 'score',
        op: '<',
        value: '0.55',
        target: 'both',
        color: '#F59E0B',
      },
    ],
  },
  {
    id: 'layer-fps-default',
    name: 'FPS / Latency HUD',
    type: 'fps',
    visible: true,
    color: '#34D399',
    thickness: 1,
    fontSize: 2,
    showLabelBg: true,
    labelBgColor: '#000000',
    labelPadX: 6,
    labelPadY: 4,
    hudPosition: 'TOP_LEFT',
    x: 16,
    y: 16,
  },
];

/** Resolves top-left coordinates for an FPS HUD layer given frame and box dimensions. */
export function resolveHudCoords(
  layer: OsdLayer,
  frameW: number,
  frameH: number,
  boxW: number,
  boxH: number,
  margin = 16
): { x: number; y: number } {
  const pos = layer.hudPosition || 'TOP_LEFT';
  if (pos === 'TOP_RIGHT') return { x: Math.max(0, frameW - boxW - margin), y: margin };
  if (pos === 'BOTTOM_LEFT') return { x: margin, y: Math.max(0, frameH - boxH - margin) };
  if (pos === 'BOTTOM_RIGHT') {
    return { x: Math.max(0, frameW - boxW - margin), y: Math.max(0, frameH - boxH - margin) };
  }
  if (pos === 'CUSTOM') {
    return {
      x: Math.max(0, Math.round(layer.x ?? margin)),
      y: Math.max(0, Math.round(layer.y ?? margin)),
    };
  }
  return { x: margin, y: margin };
}

export const OSD_COLOR_SWATCHES = [
  '#00FF88',
  '#00FF00',
  '#38BDF8',
  '#FACC15',
  '#F97316',
  '#EF4444',
  '#EC4899',
  '#FFFFFF',
  '#000000',
];

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = String(hex || '#00FF00').replace(/[^0-9a-fA-F]/g, '');
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  if (clean.length >= 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return { r: 0, g: 255, b: 0 };
}

/** Converts #RRGGBB to BT.601 limited-range Y, U, V bytes matching the SG2000 NV21/NV12 encoder. */
export function hexToYuv601(hex: string): { y: number; u: number; v: number } {
  const { r, g, b } = hexToRgb(hex);
  const y = Math.round(16 + 0.257 * r + 0.504 * g + 0.098 * b);
  const u = Math.round(128 - 0.148 * r - 0.291 * g + 0.439 * b);
  const v = Math.round(128 + 0.439 * r - 0.368 * g - 0.071 * b);
  const clamp = (n: number) => Math.max(0, Math.min(255, n));
  return { y: clamp(y), u: clamp(u), v: clamp(v) };
}

export function getEffectiveOsdLayers(raw: unknown): OsdLayer[] {
  if (Array.isArray(raw) && raw.length > 0) {
    return raw as OsdLayer[];
  }
  return DEFAULT_OSD_LAYERS;
}
