import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AddRegular,
  ChevronLeftRegular,
  ChevronRightRegular,
  EyeOffRegular,
  EyeRegular,
  FullScreenMaximizeRegular,
  OrganizationRegular,
  SubtractRegular,
  TableRegular,
} from '@fluentui/react-icons';
import { J3_PINS, J4_PINS, PIN_CATEGORY_META } from '../shared/pinout.ts';
import { PinDefinition } from '../shared/types.ts';
import { useStudioStore } from '../store/useStudioStore.ts';

const MIN_PREVIEW_ZOOM = 0.8;
const MAX_PREVIEW_ZOOM = 4;
const DEFAULT_LEFT_WIDTH = 248;
const MIN_LEFT_WIDTH = 220;
const MAX_LEFT_WIDTH = 620;

export function DevicePreviewPanel() {
  const [collapsed, setCollapsed] = useState(false);
  const [panelWidth, setPanelWidth] = useState(DEFAULT_LEFT_WIDTH);
  const [isResizing, setIsResizing] = useState(false);
  const resizeStartRef = useRef<{ x: number; width: number } | null>(null);
  const [hoveredPin, setHoveredPin] = useState<PinDefinition | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const handleResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      resizeStartRef.current = { x: e.clientX, width: panelWidth };
      setIsResizing(true);
    },
    [panelWidth]
  );

  useEffect(() => {
    if (!isResizing) return;
    let rafId: number | null = null;
    let latestX = resizeStartRef.current?.x ?? 0;

    const onMove = (e: MouseEvent) => {
      if (!resizeStartRef.current) return;
      latestX = e.clientX;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!resizeStartRef.current) return;
        const delta = latestX - resizeStartRef.current.x;
        const next = Math.max(
          MIN_LEFT_WIDTH,
          Math.min(MAX_LEFT_WIDTH, resizeStartRef.current.width + delta)
        );
        setPanelWidth(next);
      });
    };
    const onUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      resizeStartRef.current = null;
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

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  zoomRef.current = zoom;
  panRef.current = pan;

  const clampZoom = useCallback(
    (value: number) => Math.max(MIN_PREVIEW_ZOOM, Math.min(MAX_PREVIEW_ZOOM, Math.round(value * 100) / 100)),
    []
  );

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const stepZoom = useCallback(
    (delta: number) => {
      const prevZ = zoomRef.current;
      const nextZ = clampZoom(prevZ + delta);
      if (nextZ === prevZ) return;
      const ratio = nextZ / prevZ;
      setZoom(nextZ);
      setPan((p) => ({ x: Math.round(p.x * ratio * 10) / 10, y: Math.round(p.y * ratio * 10) / 10 }));
    },
    [clampZoom]
  );

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || collapsed) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - (rect.left + rect.width / 2);
      const cy = e.clientY - (rect.top + rect.height / 2);
      const prevZ = zoomRef.current;
      const prevP = panRef.current;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZ = clampZoom(prevZ * factor);
      if (nextZ === prevZ) return;
      const ratio = nextZ / prevZ;
      // Zoom smoothly around cursor position relative to viewport center
      setZoom(nextZ);
      setPan({
        x: Math.round((cx - (cx - prevP.x) * ratio) * 10) / 10,
        y: Math.round((cy - (cy - prevP.y) * ratio) * 10) / 10,
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [clampZoom, collapsed]);

  const onViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: panRef.current.x,
      originY: panRef.current.y,
      moved: false,
    };
    setIsPanning(true);
  };

  const onViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) drag.moved = true;
    setPan({ x: drag.originX + dx, y: drag.originY + dy });
  };

  const endPan = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setIsPanning(false);
  };

  const showPinOverlay = useStudioStore((s) => s.showPinOverlay);
  const togglePinOverlay = useStudioStore((s) => s.togglePinOverlay);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const ionBudget = useStudioStore((s) => s.ionBudget);
  const pinAllocations = useStudioStore((s) => s.pinAllocations);
  const nodes = useStudioStore((s) => s.nodes);
  const focusNode = useStudioStore((s) => s.focusNode);

  const activeTags = useMemo(() => {
    const tags = new Set<string>();
    for (const n of nodes) {
      if (n.data.typeId === 'ov5647_cam') tags.add('OV5647');
      if (
        n.data.typeId === 'tpu_model' ||
        n.data.typeId === 'yolov8_detector' ||
        n.data.typeId === 'scrfd_detector'
      ) tags.add('TPU 0.5 TOPS');
      if (n.data.typeId === 'vi_input' || n.data.typeId === 'isp_proc') tags.add('VI/ISP');
      if (n.data.typeId === 'vpss_proc') tags.add('VPSS');
      if (n.data.typeId === 'uart_comm') tags.add('UART');
      if (n.data.typeId === 'i2c_master') tags.add('I2C');
      if (n.data.typeId === 'spi_master') tags.add('SPI');
      if (n.data.typeId === 'pwm_out') tags.add('PWM');
      if (n.data.typeId === 'gpio_pin') tags.add('GPIO');
      if (n.data.typeId === 'adc_read') tags.add('ADC');
      if (n.data.typeId === 'freertos_task') tags.add('FreeRTOS');
      if (n.data.typeId === 'mcu8051_loop') tags.add('8051');
    }
    return Array.from(tags);
  }, [nodes]);

  const segments = 24;
  const filledSegments = Math.min(
    segments,
    Math.round((Math.min(ionBudget.percentage, 100) / 100) * segments)
  );
  const barColor =
    ionBudget.status === 'overflow'
      ? '#DC2626'
      : ionBudget.status === 'warning'
        ? '#D97706'
        : '#107C41';

  const renderPinDot = (pin: PinDefinition, header: 'J3' | 'J4') => {
    const allocs = pinAllocations[pin.id] ?? [];
    const hasConflict = allocs.length > 1 || (allocs.length > 0 && pin.reserved);
    const isAssigned = allocs.length > 0;
    const catMeta = PIN_CATEGORY_META[pin.category];

    // Measured pin-tip centers on 1797988359514_e84de483.jpg (1728x2304, exact 3:4 aspect)
    // Includes tiny ~0.3° camera perspective tilt across the 2x13 dual-row headers
    const t = pin.physicalCol / 12;
    const leftPct =
      header === 'J3'
        ? 28.75 + t * (74.35 - 28.75)
        : 28.75 + t * (74.22 - 28.75);
    const topPct =
      header === 'J3'
        ? pin.physicalRow === 0
          ? 48.18 + t * (47.92 - 48.18)
          : 51.02 + t * (50.76 - 51.02)
        : pin.physicalRow === 0
          ? 91.16 + t * (91.24 - 91.16)
          : 93.96 + t * (94.08 - 93.96);

    // J3 cols 5..11 sit physically underneath the white OV5647 FPC ribbon cable
    const underRibbon = header === 'J3' && pin.physicalCol >= 5 && pin.physicalCol <= 11;
    const active = isAssigned || hasConflict;
    const dotColor = hasConflict ? '#DC2626' : isAssigned ? '#16A34A' : catMeta.color;
    const isTopRow = pin.physicalRow === 0;
    const labelText = active
      ? allocs.length > 1
        ? `${allocs.length}! ${allocs[0].instanceName}`
        : allocs[0].instanceName
      : '';
    const shortLabel = labelText.length > 12 ? `${labelText.slice(0, 11)}…` : labelText;
    const activeTitle = active
      ? `${pin.id}: ${allocs.map((a) => `${a.instanceName} (${a.func})`).join(', ')}`
      : `${pin.id} ${pin.name}`;

    return (
      <div
        key={pin.id}
        style={{ left: `${leftPct}%`, top: `${topPct}%` }}
        className={`absolute -translate-x-1/2 -translate-y-1/2 ${
          active ? 'z-20' : 'z-0 hover:z-30'
        }`}
      >
        <button
          type="button"
          onMouseEnter={() => setHoveredPin(pin)}
          onMouseLeave={() => setHoveredPin(null)}
          onClick={() => {
            if (allocs[0]) {
              focusNode(allocs[0].nodeId);
            } else {
              setActiveModal('pinmux');
            }
          }}
          style={{
            backgroundColor: dotColor,
            filter: active ? 'none' : 'saturate(0.4)',
            boxShadow: hasConflict
              ? '0 0 0 2px #FFFFFF, 0 0 8px 2px rgba(220,38,38,0.75)'
              : isAssigned
                ? '0 0 0 2px #FFFFFF, 0 0 7px 1.5px rgba(22,163,74,0.7)'
                : undefined,
          }}
          className={`block rounded-full transition-all duration-150 hover:scale-150 hover:opacity-100 hover:[filter:none] cursor-pointer ${
            active
              ? 'w-[9px] h-[9px] opacity-100 border border-white'
              : underRibbon
                ? 'w-[6px] h-[6px] opacity-20 border border-white/50'
                : 'w-[6px] h-[6px] opacity-35 border border-white/60'
          }`}
          title={activeTitle}
          aria-label={activeTitle}
        />

        {active && (
          <button
            type="button"
            onMouseEnter={() => setHoveredPin(pin)}
            onMouseLeave={() => setHoveredPin(null)}
            onClick={() => {
              if (allocs[0]) focusNode(allocs[0].nodeId);
            }}
            title={activeTitle}
            style={{
              transform: isTopRow ? 'rotate(-55deg)' : 'rotate(55deg)',
              transformOrigin: isTopRow ? 'left center' : 'left center',
            }}
            className={`absolute left-1/2 pointer-events-auto whitespace-nowrap font-mono text-[8px] font-bold leading-none px-1 py-[2px] rounded-[2px] border shadow-sm cursor-pointer transition-opacity flex items-center gap-0.5 ${
              isTopRow ? 'bottom-[7px]' : 'top-[7px]'
            } ${
              hasConflict
                ? 'bg-red-600 text-white border-white ring-1 ring-red-700/40'
                : 'bg-[#064E3B] text-emerald-50 border-white ring-1 ring-emerald-700/40'
            }`}
          >
            <span
              className={`w-[5px] h-[1px] shrink-0 ${hasConflict ? 'bg-red-200' : 'bg-emerald-300'}`}
              aria-hidden="true"
            />
            <span>{shortLabel}</span>
          </button>
        )}
      </div>
    );
  };

  if (collapsed) {
    return (
      <aside className="w-8 shrink-0 bg-white border-r border-slate-200 flex flex-col items-center h-full">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Expand Device Preview & Pinout Configurator"
          aria-label="Expand Device Preview & Pinout Configurator"
          className="w-full h-full flex flex-col items-center justify-start gap-2.5 pt-3 pb-4 hover:bg-[#F0FDF4] text-[#0F172A] hover:text-[#107C41] transition-colors cursor-pointer select-none"
        >
          <ChevronRightRegular className="w-3.5 h-3.5 shrink-0" />
          <span
            className="text-[10.5px] font-semibold tracking-wide whitespace-nowrap"
            style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
          >
            Device Preview &amp; Pinout Configurator
          </span>
        </button>
      </aside>
    );
  }

  return (
    <aside
      style={{ width: `${panelWidth}px` }}
      className="relative shrink-0 bg-white border-r border-slate-200 flex flex-col h-full overflow-hidden"
    >
      {/* Right-edge resize handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize Device Preview panel"
        title="Drag to resize Device Preview panel"
        onMouseDown={handleResizeStart}
        className={`absolute top-0 right-0 bottom-0 w-1.5 z-40 cursor-col-resize transition-colors ${
          isResizing ? 'bg-[#107C41]/60' : 'hover:bg-[#107C41]/30'
        }`}
      />
      {/* Header matching mockup */}
      <div className="px-3 pt-3 pb-1 flex items-center justify-between gap-1">
        <h2 className="text-[12px] font-semibold text-[#0F172A] truncate">
          Device Preview &amp; Pinout Configurator
        </h2>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={togglePinOverlay}
            title={showPinOverlay ? 'Hide J3/J4 pin overlay' : 'Show J3/J4 pin overlay'}
            aria-label={showPinOverlay ? 'Hide J3/J4 pin overlay' : 'Show J3/J4 pin overlay'}
            className={`p-1 rounded transition-colors ${
              showPinOverlay
                ? 'text-[#107C41] bg-emerald-50 hover:bg-emerald-100'
                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {showPinOverlay ? (
              <EyeRegular className="w-3.5 h-3.5" />
            ) : (
              <EyeOffRegular className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveModal('pinmux')}
            title="Open Full J3/J4 Pinmux Table"
            aria-label="Open Full J3/J4 Pinmux Table"
            className="p-1 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <TableRegular className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title="Collapse Device Preview & Pinout Configurator"
            aria-label="Collapse Device Preview & Pinout Configurator"
            className="p-1 rounded text-slate-400 hover:bg-slate-100 hover:text-slate-900"
          >
            <ChevronLeftRegular className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Seamless White Hardware Preview */}
      <div className="flex-1 overflow-y-auto px-3 pt-1 pb-2.5 flex flex-col gap-2">
        <div
          ref={viewportRef}
          onPointerDown={onViewportPointerDown}
          onPointerMove={onViewportPointerMove}
          onPointerUp={endPan}
          onPointerCancel={endPan}
          onDoubleClick={resetView}
          title="Scroll to zoom, drag to pan, double-click to reset"
          className={`relative w-full bg-white flex items-center justify-center flex-1 min-h-[296px] overflow-hidden rounded border border-slate-100 select-none touch-none ${
            isPanning ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {/* Natively-sized 3:4 wrapper avoids GPU scale blur and keeps pin coords pixel-locked */}
          <div
            style={{
              width: `${Math.round(Math.max(180, Math.min(panelWidth - 36, 480)) * zoom)}px`,
              left: `calc(50% + ${pan.x}px)`,
              top: `calc(50% + ${pan.y - 10}px)`,
              transform: 'translate(-50%, -50%)',
            }}
            className="absolute aspect-[3/4]"
          >
            {!imgFailed ? (
              <img
                src="/assets/1797988359514_e84de483.jpg"
                alt="Milk-V Duo S (SG2000) connected to OV5647 MIPI-CSI camera module"
                referrerPolicy="no-referrer"
                draggable={false}
                decoding="sync"
                onError={() => setImgFailed(true)}
                className="w-full h-full block select-none pointer-events-none"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center p-4 text-center text-xs text-slate-500">
                Milk-V Duo S (SG2000) + OV5647 Camera
              </div>
            )}

            {showPinOverlay && !imgFailed && (
              <>
                {J3_PINS.map((pin) => renderPinDot(pin, 'J3'))}
                {J4_PINS.map((pin) => renderPinDot(pin, 'J4'))}
              </>
            )}
          </div>

          {/* Floating Zoom / Reset controls */}
          <div className="absolute top-1.5 right-1.5 z-30 flex flex-col bg-white/95 border border-slate-200 rounded shadow-sm divide-y divide-slate-200 overflow-hidden">
            <button
              type="button"
              onClick={() => stepZoom(0.3)}
              title="Zoom in preview"
              aria-label="Zoom in preview"
              className="w-6 h-6 flex items-center justify-center text-slate-600 hover:bg-[#F0FDF4] hover:text-[#107C41]"
            >
              <AddRegular className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => stepZoom(-0.3)}
              title="Zoom out preview"
              aria-label="Zoom out preview"
              className="w-6 h-6 flex items-center justify-center text-slate-600 hover:bg-[#F0FDF4] hover:text-[#107C41]"
            >
              <SubtractRegular className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={resetView}
              title={`Reset zoom & pan (${Math.round(zoom * 100)}%)`}
              aria-label="Reset preview zoom and pan"
              className="w-6 h-6 flex items-center justify-center text-slate-600 hover:bg-[#F0FDF4] hover:text-[#107C41]"
            >
              <FullScreenMaximizeRegular className="w-3 h-3" />
            </button>
          </div>

          {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
            <button
              type="button"
              onClick={resetView}
              title="Click to reset zoom"
              className="absolute top-1.5 left-1.5 z-30 px-1.5 py-0.5 text-[9.5px] font-mono font-semibold bg-white/90 border border-slate-200 rounded text-slate-700 hover:bg-[#F0FDF4] hover:text-[#107C41] tabular-nums"
            >
              {Math.round(zoom * 100)}%
            </button>
          )}

          {hoveredPin && (
            <div className="absolute left-1 right-1 bottom-1 bg-slate-900/95 text-white px-2 py-1.5 rounded text-[10px] leading-tight pointer-events-none z-40">
              <div className="flex items-center justify-between font-mono">
                <span className="font-semibold text-emerald-300">
                  {hoveredPin.id} ({hoveredPin.name})
                </span>
                <span className="text-slate-300">
                  {PIN_CATEGORY_META[hoveredPin.category].shortLabel}
                </span>
              </div>
              <div className="text-slate-200 mt-0.5">
                {pinAllocations[hoveredPin.id]?.length
                  ? `Mapped: ${pinAllocations[hoveredPin.id].map((a) => `${a.instanceName} (${a.func})`).join(', ')}`
                  : hoveredPin.reserved
                    ? `Reserved: ${hoveredPin.reservedReason}`
                    : `Alt: ${hoveredPin.altFunctions.slice(0, 3).join(', ')}`}
              </div>
            </div>
          )}
        </div>

        {/* Legend Strip distinguishing soft unused pins vs bright active/assigned pins */}
        <div className="space-y-1 text-[9.5px] text-slate-600 px-0.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pb-1 border-b border-slate-100">
            <span className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-[#064E3B]">
              <span
                className="w-2.5 h-2.5 rounded-full inline-block shrink-0 bg-[#16A34A] border border-white"
                style={{ boxShadow: '0 0 0 1px #16A34A' }}
              />
              <span>Active (Labeled)</span>
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-red-700">
              <span
                className="w-2.5 h-2.5 rounded-full inline-block shrink-0 bg-[#DC2626] border border-white"
                style={{ boxShadow: '0 0 0 1px #DC2626' }}
              />
              <span>Conflict</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 text-slate-500">
            {([
              ['gpio', 'GPIO'],
              ['comm', 'Comm'],
              ['adc', 'ADC'],
              ['system', 'System'],
              ['power', 'Power'],
            ] as const).map(([cat, label]) => (
              <span key={cat} className="inline-flex items-center gap-1 whitespace-nowrap">
                <span
                  className="w-1.5 h-1.5 rounded-full inline-block shrink-0 opacity-45"
                  style={{ backgroundColor: PIN_CATEGORY_META[cat].color }}
                />
                <span>{label}</span>
              </span>
            ))}
          </div>
        </div>

        {/* Rounded Resources Card matching mockup */}
        <div className="border border-slate-200 rounded-md bg-white p-3 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between">
            <h3 className="text-[12.5px] font-semibold text-[#0F172A]">Resources</h3>
            <button
              type="button"
              onClick={() => setActiveModal('architecture')}
              title="Open Sophgo SG2000 SoC Block Diagram"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-[#107C41] border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 transition-colors"
            >
              <OrganizationRegular className="w-3 h-3 shrink-0" />
              <span>Diagram</span>
            </button>
          </div>

          <div className="grid grid-cols-[54px_1fr] gap-y-2 text-[10.5px] items-start">
            <span className="text-slate-500">SoC:</span>
            <span className="text-slate-900 font-medium leading-snug">
              SG2000<br />
              <span className="text-[9.5px] text-slate-600 font-normal">
                (RISC-V 1GHz C906 + 700MHz + 8051)
              </span>
            </span>

            <span className="text-slate-500">ION/CMA Pool:</span>
            <div className="space-y-1">
              <div
                className={`font-mono font-semibold text-[10px] tabular-nums ${
                  ionBudget.status === 'overflow'
                    ? 'text-red-600'
                    : ionBudget.status === 'warning'
                      ? 'text-amber-700'
                      : 'text-slate-900'
                }`}
              >
                ION: {ionBudget.usedMb}MB / {ionBudget.totalMb}MB
              </div>
              <div className="flex items-center gap-[2px] h-2.5">
                {Array.from({ length: segments }).map((_, i) => (
                  <div
                    key={i}
                    className="flex-1 h-full rounded-[1.5px]"
                    style={{
                      backgroundColor: i < filledSegments ? barColor : '#E2E8F0',
                    }}
                  />
                ))}
                <span className="ml-1 text-[9.5px] font-mono tabular-nums text-slate-600">
                  {ionBudget.percentage}%
                </span>
              </div>
            </div>

            <span className="text-slate-500 pt-0.5">Tags:</span>
            <div className="flex flex-wrap gap-1">
              {activeTags.map((tag) => (
                <span
                  key={tag}
                  className="px-1.5 py-0.5 text-[9.5px] font-mono bg-slate-50 border border-slate-200 rounded text-slate-700 whitespace-nowrap"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
