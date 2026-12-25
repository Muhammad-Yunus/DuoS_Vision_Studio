import React, { useMemo, useState } from 'react';
import { ArrowSyncRegular, ChevronLeftRegular, ChevronRightRegular, TableRegular } from '@fluentui/react-icons';
import { J3_PINS, J4_PINS, PIN_CATEGORY_META } from '../shared/pinout.ts';
import { PinDefinition } from '../shared/types.ts';
import { useStudioStore } from '../store/useStudioStore.ts';

export function DevicePreviewPanel() {
  const [collapsed, setCollapsed] = useState(false);
  const [hoveredPin, setHoveredPin] = useState<PinDefinition | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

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

    return (
      <button
        key={pin.id}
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
          left: `${leftPct}%`,
          top: `${topPct}%`,
          backgroundColor: hasConflict ? '#DC2626' : isAssigned ? '#16A34A' : catMeta.color,
        }}
        className={`absolute -translate-x-1/2 -translate-y-1/2 w-[3.3%] aspect-square min-w-[5.5px] min-h-[5.5px] max-w-[8px] max-h-[8px] rounded-full border border-white transition-transform hover:scale-150 hover:opacity-100 hover:z-20 ${
          isAssigned || hasConflict
            ? 'ring-[1.5px] ring-white/95 scale-125 z-10'
            : underRibbon
              ? 'opacity-45'
              : 'opacity-85'
        }`}
        aria-label={`${pin.id} ${pin.name}`}
      />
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
    <aside className="w-[248px] shrink-0 bg-white border-r border-slate-200 flex flex-col h-full overflow-hidden">
      {/* Header matching mockup */}
      <div className="px-3 pt-3 pb-1 flex items-center justify-between gap-1">
        <h2 className="text-[12px] font-semibold text-[#0F172A] truncate">
          Device Preview &amp; Pinout Configurator
        </h2>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={togglePinOverlay}
            title="Toggle J3/J4 pin highlight overlay"
            className="p-1 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <TableRegular className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setActiveModal('pinmux')}
            title="Open Full J3/J4 Pinmux Table"
            className="p-1 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <ArrowSyncRegular className="w-3.5 h-3.5" />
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
        <div className="w-full bg-white flex items-center justify-center flex-1 min-h-[260px]">
          {/* Tight 3:4 wrapper locks pin overlay coordinates directly to photo pixels */}
          <div className="relative w-full max-w-[224px] mx-auto aspect-[3/4]">
            {!imgFailed ? (
              <img
                src="/assets/1797988359514_e84de483.jpg"
                alt="Milk-V Duo S (SG2000) connected to OV5647 MIPI-CSI camera module"
                referrerPolicy="no-referrer"
                draggable={false}
                onError={() => setImgFailed(true)}
                className="w-full h-full block select-none"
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

            {hoveredPin && (
              <div className="absolute left-1 right-1 bottom-1 bg-slate-900/95 text-white px-2 py-1.5 rounded text-[10px] leading-tight pointer-events-none z-30">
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
        </div>

        {/* Single-line Legend Strip matching mockup */}
        <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 text-[9.5px] text-slate-600 px-0.5">
          {([
            ['gpio', 'Active GPIO'],
            ['comm', 'Comm'],
            ['adc', 'Analog'],
            ['system', 'System'],
            ['power', 'Power'],
          ] as const).map(([cat, label]) => (
            <span key={cat} className="inline-flex items-center gap-1 whitespace-nowrap">
              <span
                className="w-2 h-2 rounded-full inline-block shrink-0"
                style={{ backgroundColor: PIN_CATEGORY_META[cat].color }}
              />
              <span>{label}</span>
            </span>
          ))}
        </div>

        {/* Rounded Resources Card matching mockup */}
        <div className="border border-slate-200 rounded-md bg-white p-3 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between">
            <h3 className="text-[12.5px] font-semibold text-[#0F172A]">Resources</h3>
            <button
              type="button"
              onClick={() => setActiveModal('architecture')}
              className="text-[10px] font-medium text-[#107C41] hover:underline"
            >
              Diagram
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
