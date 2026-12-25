import React from 'react';
import { BaseEdge, EdgeLabelRenderer, EdgeProps, useEdges, useNodes } from '@xyflow/react';
import { BUS_STYLE_META } from '../shared/nodeCatalog.ts';
import { StudioEdgeData, StudioNode } from '../shared/types.ts';
import { useStudioStore } from '../store/useStudioStore.ts';

interface Rect {
  id: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

type MeasuredStudioNode = StudioNode & {
  measured?: { width?: number; height?: number };
};

const GRID = 16;
const DEFAULT_NODE_W = 192;
const DEFAULT_NODE_H = 128;

function snap(v: number): number {
  return Math.round(v / GRID) * GRID;
}

function getNodeRect(n: MeasuredStudioNode): Rect {
  const w = n.measured?.width ?? DEFAULT_NODE_W;
  const h = n.measured?.height ?? DEFAULT_NODE_H;
  return {
    id: n.id,
    left: n.position.x,
    right: n.position.x + w,
    top: n.position.y,
    bottom: n.position.y + h,
  };
}

function hSegHitsAny(y: number, xA: number, xB: number, rects: Rect[], pad = 6): boolean {
  const minX = Math.min(xA, xB);
  const maxX = Math.max(xA, xB);
  for (const r of rects) {
    if (y > r.top - pad && y < r.bottom + pad && maxX > r.left - pad && minX < r.right + pad) {
      return true;
    }
  }
  return false;
}

function vSegHitsAny(x: number, yA: number, yB: number, rects: Rect[], pad = 6): boolean {
  const minY = Math.min(yA, yB);
  const maxY = Math.max(yA, yB);
  for (const r of rects) {
    if (x > r.left - pad && x < r.right + pad && maxY > r.top - pad && minY < r.bottom + pad) {
      return true;
    }
  }
  return false;
}

function buildOrthogonalSvg(pts: Array<[number, number]>): string {
  if (pts.length === 0) return '';
  // Collapse consecutive duplicate or collinear points so SVG stays crisp and clean
  const cleaned: Array<[number, number]> = [];
  for (const [rx, ry] of pts) {
    const p: [number, number] = [Math.round(rx), Math.round(ry)];
    const last = cleaned[cleaned.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    if (cleaned.length >= 2) {
      const prev = cleaned[cleaned.length - 2];
      const sameX = prev[0] === last[0] && last[0] === p[0];
      const sameY = prev[1] === last[1] && last[1] === p[1];
      if (sameX || sameY) {
        cleaned[cleaned.length - 1] = p;
        continue;
      }
    }
    cleaned.push(p);
  }
  return cleaned
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`)
    .join(' ');
}

/**
 * Find the closest horizontal corridor Y between xA and xB that does not
 * intersect any node bounding box.
 */
function findClearCorridorY(
  preferredY: number,
  xA: number,
  xB: number,
  rects: Rect[],
  directionBias: 1 | -1
): number {
  const start = snap(preferredY);
  if (!hSegHitsAny(start, xA, xB, rects, 6)) {
    return start;
  }
  for (let step = GRID; step <= 640; step += GRID) {
    const first = start + step * directionBias;
    if (!hSegHitsAny(first, xA, xB, rects, 6)) return first;
    const second = start - step * directionBias;
    if (!hSegHitsAny(second, xA, xB, rects, 6)) return second;
  }
  return start;
}

/**
 * Find a clear vertical gutter X between yA and yB snapped to the 16px grid.
 */
function findClearGutterX(
  preferredX: number,
  yA: number,
  yB: number,
  rects: Rect[],
  directionBias: 1 | -1
): number {
  const start = snap(preferredX);
  if (!vSegHitsAny(start, yA, yB, rects, 6)) {
    return start;
  }
  for (let step = GRID; step <= 480; step += GRID) {
    const first = start + step * directionBias;
    if (!vSegHitsAny(first, yA, yB, rects, 6)) return first;
    const second = start - step * directionBias;
    if (!vSegHitsAny(second, yA, yB, rects, 6)) return second;
  }
  return start;
}

/**
 * Obstacle-aware, lane-separated 90° orthogonal Manhattan router.
 * - Adjacent horizontal links draw straight crisp lines with zero U-loops.
 * - Staggered exits/entries keep parallel buses separated cleanly.
 * - Cross-row feedback links travel through clear inter-row corridors without
 *   cutting through node bodies.
 */
function computeSmartManhattanPath(params: {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  srcRect: Rect | undefined;
  tgtRect: Rect | undefined;
  allRects: Rect[];
  sourceLane: number;
  targetLane: number;
  corridorLane: number;
}): { path: string; labelX: number; labelY: number } {
  const { srcRect, tgtRect, allRects, sourceLane, targetLane, corridorLane } = params;
  // Anchor wire endpoints directly to exact handle centers so wires never float off pins
  const sx = params.sx;
  const sy = params.sy;
  const tx = params.tx;
  const ty = params.ty;

  const obstacleRects = allRects.filter(
    (r) => r.id !== srcRect?.id && r.id !== tgtRect?.id
  );
  const dx = tx - sx;
  const dy = ty - sy;

  // 1. Clean forward routing (target lies to the right of source)
  if (dx >= GRID) {
    // Straight horizontal wire when ports sit on the same grid line and path is unobstructed
    if (Math.abs(sy - ty) < 1 && !hSegHitsAny(sy, sx + GRID, tx - GRID, obstacleRects, 4)) {
      const flatY = Math.round((sy + ty) / 2);
      return {
        path: buildOrthogonalSvg([
          [sx, flatY],
          [tx, flatY],
        ]),
        labelX: snap((sx + tx) / 2),
        labelY: flatY,
      };
    }

    // Standard 3-segment forward Z-route snapped squarely inside the horizontal gutter
    const minStub = GRID;
    const centerX = snap((sx + tx) / 2);
    const laneOffset = (sourceLane - targetLane) * GRID;
    const candidateMidX = snap(
      Math.max(sx + minStub, Math.min(tx - minStub, centerX + laneOffset))
    );

    if (
      !vSegHitsAny(candidateMidX, sy, ty, obstacleRects, 6) &&
      !hSegHitsAny(sy, sx + 4, candidateMidX, obstacleRects, 4) &&
      !hSegHitsAny(ty, candidateMidX, tx - 4, obstacleRects, 4)
    ) {
      return {
        path: buildOrthogonalSvg([
          [sx, sy],
          [candidateMidX, sy],
          [candidateMidX, ty],
          [tx, ty],
        ]),
        labelX: candidateMidX,
        labelY: snap((sy + ty) / 2),
      };
    }

    // Forward multi-column jump blocked by an intermediate node: use a clear 16px-snapped corridor
    const exitX = findClearGutterX(sx + GRID * (1 + sourceLane), sy, sy + (dy >= 0 ? 48 : -48), obstacleRects, 1);
    const entryX = findClearGutterX(tx - GRID * (1 + targetLane), ty, sy, obstacleRects, -1);
    const baseY = dy >= 0
      ? (srcRect ? snap(srcRect.bottom) + GRID * (1 + (corridorLane % 3)) : sy + GRID * 4)
      : (srcRect ? snap(srcRect.top) - GRID * (1 + (corridorLane % 3)) : sy - GRID * 4);
    const corridorY = findClearCorridorY(baseY, exitX, entryX, allRects, dy >= 0 ? 1 : -1);

    return {
      path: buildOrthogonalSvg([
        [sx, sy],
        [exitX, sy],
        [exitX, corridorY],
        [entryX, corridorY],
        [entryX, ty],
        [tx, ty],
      ]),
      labelX: snap((exitX + entryX) / 2),
      labelY: corridorY,
    };
  }

  // 2. Wrap-around / backward row-to-row routing snapped to 16px inter-row corridors
  const goingDown = dy >= 0;
  const dir: 1 | -1 = goingDown ? 1 : -1;

  const exitPreferred = sx + GRID * (1 + Math.min(sourceLane, 2));
  const entryPreferred = tx - GRID * (1 + Math.min(targetLane, 2));

  const laneStep = (corridorLane % 3) + 1;
  const gapAfterSource = goingDown
    ? (srcRect ? snap(srcRect.bottom) + GRID * laneStep : sy + GRID * 4)
    : (srcRect ? snap(srcRect.top) - GRID * laneStep : sy - GRID * 4);

  const minXSpan = Math.min(exitPreferred, entryPreferred);
  const maxXSpan = Math.max(exitPreferred, entryPreferred);
  const corridorY = findClearCorridorY(gapAfterSource, minXSpan, maxXSpan, allRects, dir);

  const exitX = findClearGutterX(exitPreferred, sy, corridorY, obstacleRects, 1);
  const entryX = findClearGutterX(entryPreferred, corridorY, ty, obstacleRects, -1);

  return {
    path: buildOrthogonalSvg([
      [sx, sy],
      [exitX, sy],
      [exitX, corridorY],
      [entryX, corridorY],
      [entryX, ty],
      [tx, ty],
    ]),
    labelX: snap((exitX + entryX) / 2),
    labelY: corridorY,
  };
}

export function ManhattanEdge({
  id,
  source,
  sourceHandleId,
  target,
  targetHandleId,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  selected,
}: EdgeProps) {
  const edgeData = (data ?? {}) as StudioEdgeData;
  const showNodePreviews = useStudioStore((s) => s.showNodePreviews);
  const allNodes = useNodes() as MeasuredStudioNode[];
  const allEdges = useEdges();
  const busMeta = BUS_STYLE_META[edgeData.busType ?? 'HW_SIGNAL'];

  const strokeColor = edgeData.hasError
    ? '#DC2626'
    : selected
      ? '#107C41'
      : busMeta.color;

  const rects = allNodes.map(getNodeRect);
  const rectById = new Map(rects.map((r) => [r.id, r]));
  const srcRect = rectById.get(source);
  const tgtRect = rectById.get(target);

  const isWrapEdge = (e: { source: string; target: string }) => {
    const sr = rectById.get(e.source);
    const tr = rectById.get(e.target);
    if (!sr || !tr) return false;
    return tr.left <= sr.right + 4;
  };

  // Count wrap-around lanes separately so forward Z-routes stay centered and never collide with wrap verticals
  const wrapOutEdges = allEdges
    .filter((e) => e.source === source && isWrapEdge(e))
    .sort((a, b) => {
      const ta = rectById.get(a.target);
      const tb = rectById.get(b.target);
      const da = Math.abs((ta?.left ?? 0) - (srcRect?.right ?? 0)) + Math.abs((ta?.top ?? 0) - (srcRect?.top ?? 0));
      const db = Math.abs((tb?.left ?? 0) - (srcRect?.right ?? 0)) + Math.abs((tb?.top ?? 0) - (srcRect?.top ?? 0));
      if (da !== db) return da - db;
      return String(a.sourceHandle ?? '').localeCompare(String(b.sourceHandle ?? ''));
    });
  const sourceLane = Math.max(0, wrapOutEdges.findIndex((e) => e.id === id));

  const wrapInEdges = allEdges
    .filter((e) => e.target === target && isWrapEdge(e))
    .sort((a, b) => {
      const sa = rectById.get(a.source);
      const sb = rectById.get(b.source);
      const da = Math.abs((sa?.right ?? 0) - (tgtRect?.left ?? 0)) + Math.abs((sa?.top ?? 0) - (tgtRect?.top ?? 0));
      const db = Math.abs((sb?.right ?? 0) - (tgtRect?.left ?? 0)) + Math.abs((sb?.top ?? 0) - (tgtRect?.top ?? 0));
      if (da !== db) return da - db;
      return String(a.targetHandle ?? '').localeCompare(String(b.targetHandle ?? ''));
    });
  const targetLane = Math.max(0, wrapInEdges.findIndex((e) => e.id === id));

  // Separate wrap-back edges leaving the same horizontal row band.
  // - If from the same source node: closer target gets the upper lane.
  // - If from different source nodes on the same row: leftmost source gets the upper lane so
  //   wires starting further right pass underneath with zero crossings.
  const srcRowY = srcRect ? Math.round(srcRect.top / 40) * 40 : 0;
  const rowWrapEdges = allEdges
    .filter((e) => {
      const sr = rectById.get(e.source);
      if (!sr) return false;
      return Math.round(sr.top / 40) * 40 === srcRowY && isWrapEdge(e);
    })
    .sort((a, b) => {
      const sa = rectById.get(a.source);
      const sb = rectById.get(b.source);
      if ((sa?.left ?? 0) !== (sb?.left ?? 0)) {
        return (sa?.left ?? 0) - (sb?.left ?? 0);
      }
      const ta = rectById.get(a.target);
      const tb = rectById.get(b.target);
      const xa = ta?.left ?? 0;
      const xb = tb?.left ?? 0;
      if (xa !== xb) return xb - xa;
      return `${a.id}:${sourceHandleId ?? ''}:${targetHandleId ?? ''}`.localeCompare(
        `${b.id}`
      );
    });
  const corridorLane = Math.max(0, rowWrapEdges.findIndex((e) => e.id === id));

  const { path, labelX, labelY } = computeSmartManhattanPath({
    sx: sourceX,
    sy: sourceY,
    tx: targetX,
    ty: targetY,
    srcRect,
    tgtRect,
    allRects: rects,
    sourceLane,
    targetLane,
    corridorLane,
  });

  const showLabel =
    edgeData.hasError ||
    showNodePreviews ||
    selected ||
    (edgeData.transferMode === 'DMA_PULL' && edgeData.label?.includes('DMA'));

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={{
          stroke: strokeColor,
          strokeWidth: selected ? busMeta.strokeWidth + 1 : busMeta.strokeWidth,
          strokeDasharray: edgeData.hasError ? '5 3' : busMeta.dashArray,
          strokeLinecap: 'square',
          strokeLinejoin: 'miter',
          fill: 'none',
        }}
      />
      {showLabel && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'all',
            }}
            className={`px-1 py-0.5 text-[8.5px] font-mono leading-none border whitespace-nowrap ${
              edgeData.hasError
                ? 'bg-red-50 text-red-700 border-red-400'
                : edgeData.transferMode === 'DMA_PULL'
                  ? 'bg-cyan-50 text-cyan-900 border-cyan-400'
                  : 'bg-white/95 text-slate-700 border-slate-300'
            }`}
            title={edgeData.drcMessage || busMeta.description}
          >
            {edgeData.hasError
              ? 'DRC ERR'
              : edgeData.label || busMeta.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
