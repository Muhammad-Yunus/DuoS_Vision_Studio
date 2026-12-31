export interface ClassLabelPreset {
  id: string;
  label: string;
  labels: string[];
}

const COCO_PEOPLE_VEHICLES = [
  'person',
  'bicycle',
  'car',
  'motorcycle',
  'airplane',
  'bus',
  'train',
  'truck',
  'boat',
  'traffic light',
  'fire hydrant',
  'stop sign',
  'parking meter',
  'bench',
];

const COCO_ANIMALS = [
  'bird',
  'cat',
  'dog',
  'horse',
  'sheep',
  'cow',
  'elephant',
  'bear',
  'zebra',
  'giraffe',
];

const COCO_ACCESSORIES_SPORTS = [
  'backpack',
  'umbrella',
  'handbag',
  'tie',
  'suitcase',
  'frisbee',
  'skis',
  'snowboard',
  'sports ball',
  'kite',
  'baseball bat',
  'baseball glove',
  'skateboard',
  'surfboard',
  'tennis racket',
];

const COCO_DINING_FOOD = [
  'bottle',
  'wine glass',
  'cup',
  'fork',
  'knife',
  'spoon',
  'bowl',
  'banana',
  'apple',
  'sandwich',
  'orange',
  'broccoli',
  'carrot',
  'hot dog',
  'pizza',
  'donut',
  'cake',
];

const COCO_HOME_ELECTRONICS = [
  'chair',
  'couch',
  'potted plant',
  'bed',
  'dining table',
  'toilet',
  'tv',
  'laptop',
  'mouse',
  'remote',
  'keyboard',
  'cell phone',
  'microwave',
  'oven',
  'toaster',
  'sink',
  'refrigerator',
  'book',
  'clock',
  'vase',
  'scissors',
  'teddy bear',
  'hair drier',
  'toothbrush',
];

export const COCO_80_LABELS: string[] = [
  ...COCO_PEOPLE_VEHICLES,
  ...COCO_ANIMALS,
  ...COCO_ACCESSORIES_SPORTS,
  ...COCO_DINING_FOOD,
  ...COCO_HOME_ELECTRONICS,
];

export const LABEL_PRESETS: ClassLabelPreset[] = [
  { id: 'coco80', label: 'COCO 80', labels: COCO_80_LABELS },
  { id: 'person', label: 'Person (1)', labels: ['person'] },
  { id: 'vehicles', label: 'Vehicles (4)', labels: ['car', 'motorcycle', 'bus', 'truck'] },
];

function cleanLabelEntry(entry: string): string {
  return entry.replace(/\r/g, '').trim();
}

/**
 * Parses class labels from:
 * - JSON array: ["person", "cup"]
 * - JSON object: {"0": "person", "1": "cup"}
 * - Ultralytics Python dict: {0: 'person', 1: 'cup'}
 * - Plain text / .names (1 label per line, optional "0: label" / "0=label" prefix)
 * - Comma-separated single line
 */
export function parseClassLabelsInput(raw: string): string[] {
  const text = String(raw || '').trim();
  if (!text) return [];

  // 1. Try JSON array or object
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((v) => cleanLabelEntry(String(v ?? ''))).filter(Boolean);
      }
      if (parsed && typeof parsed === 'object') {
        const entries = Object.entries(parsed as Record<string, unknown>)
          .map(([k, v]) => ({ idx: Number(k), label: cleanLabelEntry(String(v ?? '')) }))
          .filter((e) => e.label);
        if (entries.every((e) => Number.isFinite(e.idx) && e.idx >= 0)) {
          entries.sort((a, b) => a.idx - b.idx);
          const maxIdx = entries[entries.length - 1]?.idx ?? -1;
          if (maxIdx >= 0 && maxIdx < 500) {
            const out = new Array<string>(maxIdx + 1).fill('');
            for (const e of entries) out[e.idx] = e.label;
            return out.map((lbl, i) => lbl || `cls${i}`);
          }
        }
        return entries.map((e) => e.label);
      }
    } catch {
      // Fall through to Python dict parser
    }

    // 2. Python dict format: {0: 'person', 1: 'bicycle', ...}
    if (text.startsWith('{')) {
      const dictPairs: Array<{ idx: number; label: string }> = [];
      const re = /(\d+)\s*:\s*(['"])((?:\\.|(?!\2).)*)\2/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(text)) !== null) {
        const idx = Number(match[1]);
        const val = cleanLabelEntry(match[3].replace(/\\(['"])/g, '$1'));
        if (Number.isFinite(idx) && idx >= 0 && val) {
          dictPairs.push({ idx, label: val });
        }
      }
      if (dictPairs.length > 0) {
        dictPairs.sort((a, b) => a.idx - b.idx);
        const maxIdx = dictPairs[dictPairs.length - 1].idx;
        if (maxIdx < 500) {
          const out = new Array<string>(maxIdx + 1).fill('');
          for (const p of dictPairs) out[p.idx] = p.label;
          return out.map((lbl, i) => lbl || `cls${i}`);
        }
        return dictPairs.map((p) => p.label);
      }
    }
  }

  // 3. Multi-line .txt / .names format
  if (text.includes('\n') || text.includes('\r')) {
    return text
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\d+\s*[:=]\s*/, ''))
      .map(cleanLabelEntry)
      .filter((line) => line.length > 0 && !line.startsWith('#'));
  }

  // 4. Single line: comma-separated list or single label
  if (text.includes(',')) {
    return text
      .split(',')
      .map((s) => s.replace(/^\s*\d+\s*[:=]\s*/, ''))
      .map(cleanLabelEntry)
      .filter(Boolean);
  }

  return [cleanLabelEntry(text.replace(/^\s*\d+\s*[:=]\s*/, ''))].filter(Boolean);
}

export function normalizeClassLabels(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => cleanLabelEntry(String(v ?? ''))).filter(Boolean);
  }
  if (typeof value === 'string') {
    return parseClassLabelsInput(value);
  }
  return [];
}

export function serializeClassLabels(labels: string[]): string {
  return labels.map(cleanLabelEntry).filter(Boolean).join('\n');
}

export function normalizeEnabledClassIds(value: unknown, totalLabels: number): number[] | null {
  if (!Array.isArray(value)) return null;
  const valid = Array.from(
    new Set(
      value
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n) && n >= 0 && (totalLabels <= 0 || n < totalLabels))
    )
  ).sort((a, b) => a - b);
  if (totalLabels > 0 && valid.length === totalLabels) return null;
  return valid;
}

export function getLabelBaseName(fileName: string): string {
  return fileName
    .replace(/\.(cvimodel|onnx|pt|names|txt|json)$/i, '')
    .replace(/_(int8|f16|bf16|fp16)_cv181x$/i, '')
    .replace(/_cv181x$/i, '');
}
