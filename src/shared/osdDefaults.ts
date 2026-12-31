import { OsdLayer } from './types.ts';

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
    showLabelBg: true,
    labelBgColor: '#000000',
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
];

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
