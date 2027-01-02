import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Background,
  BackgroundVariant,
  Connection,
  EdgeChangeset,
  MiniMap,
  NodeChangeset,
  ReactFlow,
  ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AddRegular,
  ArrowRedoRegular,
  ArrowUndoRegular,
  CheckmarkCircleFilled,
  CheckmarkCircleRegular,
  DismissCircleRegular,
  ErrorCircleFilled,
  EyeRegular,
  FullScreenMaximizeRegular,
  SubtractRegular,
  WarningFilled,
  WarningRegular,
} from '@fluentui/react-icons';
import { SchematicNode } from './SchematicNode.tsx';
import { ManhattanEdge } from './ManhattanEdge.tsx';
import { useStudioStore } from '../store/useStudioStore.ts';
import { StudioEdge, StudioNode } from '../shared/types.ts';
import { checkEdgeConnection } from '../shared/drc.ts';

const nodeTypes = { schematic: SchematicNode };
const edgeTypes = { manhattan: ManhattanEdge };

export function NodeGraphCanvas() {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const rfRef = useRef<ReactFlowInstance<StudioNode, StudioEdge> | null>(null);

  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const drcIssues = useStudioStore((s) => s.drcIssues);
  const ionBudget = useStudioStore((s) => s.ionBudget);
  const showNodePreviews = useStudioStore((s) => s.showNodePreviews);
  const showMinimap = useStudioStore((s) => s.showMinimap);
  const focusNodeRequest = useStudioStore((s) => s.focusNodeRequest);
  const viewport = useStudioStore((s) => s.viewport);
  const viewportHydrateKey = useStudioStore((s) => s.viewportHydrateKey);
  const setViewport = useStudioStore((s) => s.setViewport);
  const setNodesAndEdges = useStudioStore((s) => s.setNodesAndEdges);
  const connectPorts = useStudioStore((s) => s.connectPorts);
  const selectNode = useStudioStore((s) => s.selectNode);
  const addNodeFromTemplate = useStudioStore((s) => s.addNodeFromTemplate);
  const toggleNodePreviews = useStudioStore((s) => s.toggleNodePreviews);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const canUndo = useStudioStore((s) => s.historyPast.length > 0);
  const canRedo = useStudioStore((s) => s.historyFuture.length > 0);
  const buildStatus = useStudioStore((s) => s.buildStatus);
  const dirty = useStudioStore((s) => s.dirty);
  const setConsoleTab = useStudioStore((s) => s.setConsoleTab);

  const errorCount = useMemo(
    () => drcIssues.filter((i) => i.severity === 'error').length,
    [drcIssues]
  );
  const warnCount = useMemo(
    () => drcIssues.filter((i) => i.severity === 'warning').length,
    [drcIssues]
  );

  const hasDrcError = errorCount > 0;
  const hasBuildArtifacts = buildStatus.hasArtifacts;
  const buildIsStale = Boolean(hasBuildArtifacts && (dirty || buildStatus.isOutdated));
  const formatArtifactSize = (bytes: number) =>
    bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const artifactSummary = hasBuildArtifacts
    ? buildStatus.artifacts.map((a) => `${a.name} (${formatArtifactSize(a.sizeBytes)})`).join(', ')
    : 'No compiled artifacts in build/';
  const builtTimeLabel = buildStatus.lastBuiltAt
    ? new Date(buildStatus.lastBuiltAt).toLocaleString()
    : '';
  const buildStatusTitle = hasBuildArtifacts
    ? hasDrcError
      ? `Previously built${builtTimeLabel ? ` (${builtTimeLabel})` : ''}: ${artifactSummary} — current canvas has ${errorCount} DRC error(s), fix & rebuild before flashing`
      : buildIsStale
        ? `Previously built${builtTimeLabel ? ` (${builtTimeLabel})` : ''}: ${artifactSummary} — canvas or code changed since last build, rebuild required before flashing`
        : `Built & ready to flash${builtTimeLabel ? ` (${builtTimeLabel})` : ''}: ${artifactSummary}`
    : 'Not built yet — run Build to generate firmware artifacts before flashing';

  // Zoom / center on requested DRC problem node
  useEffect(() => {
    if (!focusNodeRequest || !rfRef.current) return;
    const node = nodes.find((n) => n.id === focusNodeRequest.nodeId);
    if (node) {
      rfRef.current.setCenter(node.position.x + 96, node.position.y + 64, {
        zoom: 1.05,
        duration: 280,
      });
    }
  }, [focusNodeRequest, nodes]);

  // Restore saved viewport on project hydrate/preset change, or fitView if none saved
  const lastHydrateKeyRef = useRef<number>(0);
  useEffect(() => {
    if (!rfRef.current || viewportHydrateKey === lastHydrateKeyRef.current) return;
    lastHydrateKeyRef.current = viewportHydrateKey;
    const savedVp = useStudioStore.getState().viewport;
    if (savedVp && Number.isFinite(savedVp.x) && Number.isFinite(savedVp.y) && Number.isFinite(savedVp.zoom)) {
      void rfRef.current.setViewport(savedVp, { duration: 0 });
    } else {
      window.requestAnimationFrame(() => {
        void rfRef.current?.fitView({ padding: 0.12, duration: 0 });
      });
    }
  }, [viewportHydrateKey]);

  const onNodesChange = useCallback(
    (changes: NodeChangeset<StudioNode>) => {
      const hasRemove = changes.getByType('remove').length > 0;
      const nextNodes = changes.applyTo(nodes);
      setNodesAndEdges(nextNodes, edges, !hasRemove);
    },
    [nodes, edges, setNodesAndEdges]
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<StudioEdge>) => {
      const hasRemove = changes.getByType('remove').length > 0;
      const nextEdges = changes.applyTo(edges);
      setNodesAndEdges(nodes, nextEdges, !hasRemove);
    },
    [nodes, edges, setNodesAndEdges]
  );

  const isValidConnection = useCallback(
    (conn: Connection | StudioEdge) =>
      checkEdgeConnection(
        nodes,
        edges,
        conn.source,
        conn.sourceHandle,
        conn.target,
        conn.targetHandle
      ).ok,
    [nodes, edges]
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (conn.source && conn.sourceHandle && conn.target && conn.targetHandle) {
        connectPorts(conn.source, conn.sourceHandle, conn.target, conn.targetHandle);
      }
    },
    [connectPorts]
  );

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const typeId = event.dataTransfer.getData('application/duos-node');
      if (!typeId || !rfRef.current) return;
      const pos = rfRef.current.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      addNodeFromTemplate(typeId, {
        x: Math.round((pos.x - 96) / 16) * 16,
        y: Math.round((pos.y - 64) / 16) * 16,
      });
    },
    [addNodeFromTemplate]
  );

  return (
    <div ref={wrapperRef} className="relative flex-1 min-w-0 min-h-0 h-full bg-white overflow-hidden">
      {/* Top Floating Canvas Toolbar matching mockup */}
      <div className="absolute top-2.5 left-3 right-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
        <button
          type="button"
          onClick={() => setConsoleTab('problems')}
          className={`pointer-events-auto flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] font-medium rounded-md border shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-colors whitespace-nowrap shrink-0 ${
            errorCount > 0
              ? 'bg-red-50 text-red-800 border-red-300 hover:bg-red-100'
              : warnCount > 0
                ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                : 'bg-[#ECFDF5] text-[#0C5E31] border-[#A7F3D0] hover:bg-[#DCFCE7]'
          }`}
        >
          {errorCount > 0 ? (
            <ErrorCircleFilled className="w-3.5 h-3.5 text-red-600 shrink-0" />
          ) : warnCount > 0 ? (
            <WarningFilled className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          ) : (
            <CheckmarkCircleFilled className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
          )}
          <span className="tabular-nums">
            {errorCount > 0
              ? `DRC: ${errorCount} error${errorCount > 1 ? 's' : ''}`
              : `DRC Valid (${edges.length} links)`}
            {' - '}
            ION {ionBudget.usedMb}/{ionBudget.totalMb}MB
          </span>
        </button>

        <div className="pointer-events-auto flex items-center gap-2 shrink-0">
          <div
            role="status"
            aria-live="polite"
            title={buildStatusTitle}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] font-semibold rounded-md border shadow-[0_1px_2px_rgba(15,23,42,0.05)] whitespace-nowrap shrink-0 select-none cursor-default ${
              !hasBuildArtifacts
                ? 'bg-white/95 text-slate-600 border-slate-300'
                : buildIsStale || hasDrcError
                  ? 'bg-amber-50/95 text-amber-800 border-amber-300'
                  : 'bg-emerald-50/95 text-emerald-800 border-emerald-300'
            }`}
          >
            {!hasBuildArtifacts ? (
              <DismissCircleRegular className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : buildIsStale || hasDrcError ? (
              <WarningRegular className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            ) : (
              <CheckmarkCircleRegular className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            )}
            <span>
              {!hasBuildArtifacts
                ? 'Not built'
                : hasDrcError
                  ? 'Fix DRC'
                  : buildIsStale
                    ? 'Outdated'
                    : 'Built'}
            </span>
          </div>
          <div className="flex items-center bg-white/95 border border-slate-300 rounded-md shadow-[0_1px_2px_rgba(15,23,42,0.05)] divide-x divide-slate-200 overflow-hidden shrink-0">
            <button
              type="button"
              onClick={undo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="h-[30px] w-[30px] flex items-center justify-center text-slate-700 hover:bg-[#F0FDF4] hover:text-[#107C41] disabled:text-slate-300 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
            >
              <ArrowUndoRegular className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={!canRedo}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
              className="h-[30px] w-[30px] flex items-center justify-center text-slate-700 hover:bg-[#F0FDF4] hover:text-[#107C41] disabled:text-slate-300 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
            >
              <ArrowRedoRegular className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={toggleNodePreviews}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] font-medium rounded-md border shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-colors whitespace-nowrap shrink-0 ${
              showNodePreviews
                ? 'bg-[#107C41] text-white border-[#0C5E31]'
                : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <EyeRegular className="w-3.5 h-3.5" />
            <span>Node Previews</span>
          </button>
        </div>
      </div>

      {/* React Flow Schematic Canvas */}
      <ReactFlow<StudioNode, StudioEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onInit={(inst) => {
          rfRef.current = inst;
          if (viewport && Number.isFinite(viewport.x) && Number.isFinite(viewport.y) && Number.isFinite(viewport.zoom)) {
            void inst.setViewport(viewport, { duration: 0 });
          } else {
            window.requestAnimationFrame(() => {
              void inst.fitView({ padding: 0.12, duration: 0 });
            });
          }
        }}
        onMoveEnd={(_e, vp) => {
          setViewport({
            x: Math.round(vp.x * 100) / 100,
            y: Math.round(vp.y * 100) / 100,
            zoom: Math.round(vp.zoom * 1000) / 1000,
          });
        }}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        isValidConnection={isValidConnection}
        onConnect={onConnect}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onNodeClick={(_e, node) => selectNode(node.id)}
        onPaneClick={() => selectNode(null)}
        minZoom={0.35}
        maxZoom={2.0}
        nodeOrigin={[0, 0]}
        snapToGrid
        snapGrid={[16, 16]}
        deleteKeyCode={['Delete', 'Backspace']}
        className="light bg-white"
        style={{ backgroundColor: '#FFFFFF' }}
      >
        <Background
          id="grid-minor"
          variant={BackgroundVariant.Lines}
          gap={16}
          lineWidth={1}
          color="#EAEFF5"
        />
        <Background
          id="grid-major"
          variant={BackgroundVariant.Lines}
          gap={80}
          lineWidth={1}
          color="#CBD5E1"
        />
        {showMinimap && (
          <MiniMap
            pannable
            zoomable
            nodeColor={(n) => (n.data as StudioNode['data']).headerBg || '#CBD5E1'}
            maskColor="rgba(241, 245, 249, 0.72)"
            style={{ width: 148, height: 96 }}
          />
        )}
      </ReactFlow>

      {/* Bottom-left floating canvas zoom controls matching mockup */}
      <div className="absolute bottom-3 left-3 z-20 flex flex-col bg-white border border-slate-200 rounded-md shadow-sm divide-y divide-slate-200 overflow-hidden">
        <button
          type="button"
          onClick={() => rfRef.current?.zoomIn({ duration: 180 })}
          title="Zoom In"
          className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-[#F0FDF4] hover:text-[#107C41]"
        >
          <AddRegular className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => rfRef.current?.zoomOut({ duration: 180 })}
          title="Zoom Out"
          className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-[#F0FDF4] hover:text-[#107C41]"
        >
          <SubtractRegular className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => rfRef.current?.fitView({ padding: 0.12, duration: 220 })}
          title="Reset / Fit View"
          className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-[#F0FDF4] hover:text-[#107C41]"
        >
          <FullScreenMaximizeRegular className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
