import React, { useMemo, useState } from 'react';
import {
  CameraRegular,
  ChevronDownRegular,
  ChevronLeftRegular,
  ChevronRightRegular,
  CodeRegular,
  CubeRegular,
  DataBarVerticalRegular,
  DeveloperBoardRegular,
  EyeRegular,
  FlashRegular,
  GaugeRegular,
  GridRegular,
  LiveRegular,
  PlugConnectedRegular,
  SearchRegular,
  SerialPortRegular,
  SlideMultipleRegular,
  TargetRegular,
  VideoRegular,
} from '@fluentui/react-icons';
import { NODE_CATEGORIES, NODE_TEMPLATES } from '../shared/nodeCatalog.ts';
import { NodeCategoryId, SchematicSymbolId } from '../shared/types.ts';
import { useStudioStore } from '../store/useStudioStore.ts';

function getSymbolIcon(symbol: SchematicSymbolId) {
  const cls = 'w-4 h-4 shrink-0 text-slate-600';
  switch (symbol) {
    case 'camera':
      return <CameraRegular className={cls} />;
    case 'vi':
      return <VideoRegular className={cls} />;
    case 'isp':
      return <SlideMultipleRegular className={cls} />;
    case 'vpss':
      return <GridRegular className={cls} />;
    case 'osd':
      return <EyeRegular className={cls} />;
    case 'venc':
      return <CubeRegular className={cls} />;
    case 'rtsp':
    case 'mjpeg':
      return <LiveRegular className={cls} />;
    case 'storage':
      return <CubeRegular className={cls} />;
    case 'mqtt':
      return <PlugConnectedRegular className={cls} />;
    case 'webui':
      return <GridRegular className={cls} />;
    case 'tpu':
      return <DeveloperBoardRegular className={cls} />;
    case 'yolo':
    case 'counter':
      return <TargetRegular className={cls} />;
    case 'custom_fn':
      return <CodeRegular className={cls} />;
    case 'nms':
      return <DataBarVerticalRegular className={cls} />;
    case 'tracker':
      return <TargetRegular className={cls} />;
    case 'ipc':
      return <PlugConnectedRegular className={cls} />;
    case 'freertos':
    case 'rtos_sync':
      return <CodeRegular className={cls} />;
    case 'mcu8051':
      return <DeveloperBoardRegular className={cls} />;
    case 'pwm':
      return <FlashRegular className={cls} />;
    case 'adc':
    case 'i2s':
      return <GaugeRegular className={cls} />;
    default:
      return <SerialPortRegular className={cls} />;
  }
}

export function NodeLibraryPanel() {
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Record<NodeCategoryId, boolean>>({
    video_pipeline: true,
    tpu_ai: true,
    multicore_ipc: true,
    peripherals: true,
  });

  const editorMode = useStudioStore((s) => s.editorMode);
  const addNodeFromTemplate = useStudioStore((s) => s.addNodeFromTemplate);

  const filteredTemplates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return NODE_TEMPLATES.filter((t) => {
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.shortDesc.toLowerCase().includes(q) ||
        t.typeId.toLowerCase().includes(q)
      );
    });
  }, [query]);

  const toggleCat = (id: NodeCategoryId) =>
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  if (collapsed) {
    return (
      <aside className="w-8 shrink-0 bg-white border-r border-slate-200 flex flex-col items-center h-full">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Expand Block Library"
          aria-label="Expand Block Library"
          className="w-full h-full flex flex-col items-center justify-start gap-2.5 pt-3 pb-4 hover:bg-[#F0FDF4] text-[#1E293B] hover:text-[#107C41] transition-colors cursor-pointer select-none"
        >
          <ChevronRightRegular className="w-3.5 h-3.5 shrink-0" />
          <span
            className="text-[10.5px] font-semibold tracking-[0.14em] uppercase whitespace-nowrap"
            style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
          >
            BLOCK LIBRARY
          </span>
        </button>
      </aside>
    );
  }

  return (
    <aside className="w-[214px] shrink-0 bg-white border-r border-slate-200 flex flex-col h-full overflow-hidden">
      <div className="px-3 pt-3 pb-2.5">
        <div className="flex items-center justify-between mb-2 gap-1">
          <h2 className="text-[11px] font-semibold tracking-wider text-[#1E293B] uppercase truncate">
            Block Library ({filteredTemplates.length})
          </h2>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title="Collapse Block Library"
            aria-label="Collapse Block Library"
            className="p-0.5 rounded text-slate-400 hover:text-slate-800 hover:bg-slate-100 shrink-0"
          >
            <ChevronLeftRegular className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="relative">
          <SearchRegular className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search nodes..."
            className="w-full h-8 pl-8 pr-2.5 text-[12px] bg-white border border-slate-300 rounded-md focus:border-[#107C41] outline-none transition-colors"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-1.5 pb-3">
        {NODE_CATEGORIES.map((cat) => {
          const items = filteredTemplates.filter((t) => t.category === cat.id);
          if (items.length === 0) return null;
          const isOpen = expanded[cat.id];
          return (
            <div key={cat.id} className="mb-1.5">
              <button
                type="button"
                onClick={() => toggleCat(cat.id)}
                className="w-full px-1.5 py-1.5 flex items-center gap-1.5 text-left hover:bg-slate-50 rounded transition-colors"
              >
                {isOpen ? (
                  <ChevronDownRegular className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                ) : (
                  <ChevronRightRegular className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                )}
                <span className="text-[10.5px] font-semibold text-[#475569] tracking-wide uppercase truncate">
                  {cat.label}
                </span>
              </button>

              {isOpen && (
                <div className="space-y-0.5 pl-1">
                  {items.map((tpl) => {
                    const is8051AllowedPeriph =
                      tpl.typeId === 'gpio_pin' ||
                      tpl.typeId === 'i2c_master' ||
                      tpl.typeId === 'uart_comm';
                    const isPeriph = tpl.category === 'peripherals';
                    const dimForMode =
                      (tpl.domain !== 'shared' &&
                        tpl.domain !== editorMode &&
                        tpl.typeId !== 'mailbox_ipc') ||
                      (editorMode === 'mcu_8051' && isPeriph && !is8051AllowedPeriph);
                    const badge =
                      editorMode === 'mcu_8051' && isPeriph
                        ? is8051AllowedPeriph
                          ? 'PWR'
                          : 'No 8051'
                        : null;
                    return (
                      <button
                        key={tpl.typeId}
                        type="button"
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/duos-node', tpl.typeId);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onClick={() => addNodeFromTemplate(tpl.typeId)}
                        title={
                          editorMode === 'mcu_8051' && isPeriph && !is8051AllowedPeriph
                            ? `${tpl.title}: Not natively accessible from SG2000 8051 subsystem — use Little Core (FreeRTOS) or Big Core.`
                            : editorMode === 'mcu_8051' && is8051AllowedPeriph
                              ? `${tpl.title}: 8051 accesses PWR/RTC pins only (J4-47..J4-50).`
                              : `${tpl.shortDesc} — Click or drag onto canvas`
                        }
                        className={`w-full px-2 py-1.5 flex items-center justify-between gap-1.5 text-left rounded-md hover:bg-[#F0FDF4] transition-colors cursor-grab active:cursor-grabbing ${
                          dimForMode ? 'opacity-45' : 'opacity-100'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {getSymbolIcon(tpl.symbol)}
                          <span className="text-[12px] font-medium text-[#1E293B] truncate leading-tight">
                            {tpl.title}
                          </span>
                        </div>
                        {badge && (
                          <span
                            className={`shrink-0 rounded px-1 py-0 text-[8.5px] font-mono font-semibold border ${
                              badge === 'PWR'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-600 border-rose-200'
                            }`}
                          >
                            {badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
