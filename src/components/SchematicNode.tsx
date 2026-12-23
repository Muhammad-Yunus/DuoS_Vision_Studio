import React from 'react';
import { Handle, NodeProps, Position } from '@xyflow/react';
import { SchematicSymbolId, StudioNodeData } from '../shared/types.ts';
import { BUS_STYLE_META } from '../shared/nodeCatalog.ts';
import { useStudioStore } from '../store/useStudioStore.ts';

function SchematicSymbol({ symbol, color }: { symbol: SchematicSymbolId; color: string }) {
  const stroke = color || '#334155';
  switch (symbol) {
    case 'camera':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="6" y="10" width="40" height="28" fill="#E2E8F0" fillOpacity="0.45" />
          <path d="M18 10L22 5H30L34 10" />
          <circle cx="26" cy="24" r="9" fill="#FFFFFF" />
          <circle cx="26" cy="24" r="4.5" fill="#94A3B8" fillOpacity="0.4" />
          <path d="M46 18L58 12V36L46 30" />
        </svg>
      );
    case 'vi':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="8" y="6" width="48" height="32" fill="#FFFFFF" />
          <path d="M8 14H56M8 30H56" strokeDasharray="3 2" strokeOpacity="0.5" />
          <path d="M16 22H42M36 16L43 22L36 28" strokeWidth="2.2" />
          <rect x="46" y="15" width="4" height="14" fill={stroke} fillOpacity="0.25" />
        </svg>
      );
    case 'isp':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="18" y="8" width="28" height="28" fill="#FFFFFF" />
          <path d="M12 14H18M12 22H18M12 30H18M46 14H52M46 22H52M46 30H52" />
          <path d="M24 2V8M32 2V8M40 2V8M24 36V42M32 36V42M40 36V42" />
          <path d="M23 28C26 16 32 16 35 22C38 28 40 24 41 18" strokeWidth="2" />
        </svg>
      );
    case 'vpss':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="6" y="8" width="22" height="28" fill="#FFFFFF" />
          <path d="M6 17H28M6 26H28M17 8V36" strokeOpacity="0.35" />
          <path d="M30 16H40M30 28H40M36 13L40 16L36 19M36 25L40 28L36 31" />
          <rect x="42" y="8" width="16" height="12" fill="#CCFBF1" />
          <rect x="42" y="24" width="16" height="12" fill="#E0F2FE" />
        </svg>
      );
    case 'tpu':
    case 'yolo':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.5">
          {/* Neural net nodes */}
          <line x1="14" y1="11" x2="32" y2="9" strokeOpacity="0.6" />
          <line x1="14" y1="11" x2="32" y2="22" strokeOpacity="0.6" />
          <line x1="14" y1="22" x2="32" y2="9" strokeOpacity="0.6" />
          <line x1="14" y1="22" x2="32" y2="22" strokeOpacity="0.6" />
          <line x1="14" y1="22" x2="32" y2="35" strokeOpacity="0.6" />
          <line x1="14" y1="33" x2="32" y2="22" strokeOpacity="0.6" />
          <line x1="14" y1="33" x2="32" y2="35" strokeOpacity="0.6" />
          <line x1="32" y1="9" x2="50" y2="16" strokeOpacity="0.6" />
          <line x1="32" y1="22" x2="50" y2="16" strokeOpacity="0.6" />
          <line x1="32" y1="22" x2="50" y2="29" strokeOpacity="0.6" />
          <line x1="32" y1="35" x2="50" y2="29" strokeOpacity="0.6" />
          {[11, 22, 33].map((cy) => (
            <circle key={`l-${cy}`} cx="14" cy={cy} r="3.5" fill="#F3E8FF" />
          ))}
          {[9, 22, 35].map((cy) => (
            <circle key={`m-${cy}`} cx="32" cy={cy} r="3.5" fill="#E9D5FF" />
          ))}
          {[16, 29].map((cy) => (
            <circle key={`r-${cy}`} cx="50" cy={cy} r="3.5" fill="#D8B4FE" />
          ))}
        </svg>
      );
    case 'nms':
    case 'tracker':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="8" y="7" width="30" height="24" strokeDasharray="3 2" strokeOpacity="0.55" />
          <rect x="20" y="13" width="30" height="24" fill="#FDF4FF" strokeWidth="2.1" />
          <path d="M20 20H32V13" fill={stroke} fillOpacity="0.18" />
          <circle cx="35" cy="25" r="3" fill={stroke} />
          <path d="M44 13L55 8" strokeOpacity="0.65" />
        </svg>
      );
    case 'osd':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="8" y="6" width="48" height="32" fill="#FFFFFF" />
          <rect x="15" y="13" width="18" height="19" stroke="#16A34A" strokeWidth="2" />
          <rect x="15" y="10" width="11" height="4" fill="#16A34A" stroke="none" />
          <path d="M38 15H50M38 21H48M38 27H45" strokeOpacity="0.65" />
        </svg>
      );
    case 'venc':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="6" y="10" width="14" height="24" fill="#FFEDD5" />
          <rect x="24" y="10" width="14" height="24" fill="#FED7AA" />
          <rect x="42" y="10" width="16" height="24" fill="#FFFFFF" />
          <path d="M45 27L48 16L52 29L55 18" stroke="#EA580C" strokeWidth="1.9" />
          <text x="13" y="25" fontSize="8" textAnchor="middle" fill={stroke} stroke="none" fontFamily="monospace" fontWeight="700">I</text>
          <text x="31" y="25" fontSize="8" textAnchor="middle" fill={stroke} stroke="none" fontFamily="monospace" fontWeight="700">P</text>
        </svg>
      );
    case 'rtsp':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <circle cx="32" cy="18" r="3.5" fill={stroke} />
          <path d="M32 21L22 39M32 21L42 39M26 32H38" />
          <path d="M23 12C19 15 19 21 23 24" strokeWidth="1.6" />
          <path d="M41 12C45 15 45 21 41 24" strokeWidth="1.6" />
          <path d="M18 7C11 13 11 23 18 29" strokeOpacity="0.6" strokeWidth="1.5" />
          <path d="M46 7C53 13 53 23 46 29" strokeOpacity="0.6" strokeWidth="1.5" />
        </svg>
      );
    case 'ipc':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="8" y="9" width="18" height="26" fill="#FFFFFF" />
          <rect x="38" y="9" width="18" height="26" fill="#FFFFFF" />
          <path d="M26 17H38M34 13L38 17L34 21" stroke="#D97706" strokeWidth="2" />
          <path d="M38 27H26M30 23L26 27L30 31" stroke="#D97706" strokeWidth="2" />
          <text x="17" y="25" fontSize="6.5" textAnchor="middle" fill={stroke} stroke="none" fontFamily="monospace" fontWeight="700">BIG</text>
          <text x="47" y="25" fontSize="6.5" textAnchor="middle" fill={stroke} stroke="none" fontFamily="monospace" fontWeight="700">LC</text>
        </svg>
      );
    case 'freertos':
    case 'mcu8051':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.7">
          <circle cx="32" cy="22" r="11" fill="#FFFFFF" />
          <circle cx="32" cy="22" r="4.5" fill="#DCFCE7" />
          <path d="M32 6V11M32 33V38M16 22H21M43 22H48M21 11L24 14M40 30L43 33M43 11L40 14M24 30L21 33" strokeWidth="2.4" />
        </svg>
      );
    case 'pwm':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.9">
          <path d="M6 31H13V13H25V31H33V13H45V31H58" />
          <line x1="6" y1="36" x2="58" y2="36" strokeOpacity="0.25" strokeWidth="1" />
        </svg>
      );
    case 'gpio':
    case 'i2c':
    case 'spi':
    case 'uart':
    case 'adc':
    default:
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="16" y="10" width="32" height="24" fill="#FFFFFF" />
          <path d="M8 16H16M8 22H16M8 28H16M48 16H56M48 22H56M48 28H56" />
          <text x="32" y="25" fontSize="9" textAnchor="middle" fill={stroke} stroke="none" fontFamily="monospace" fontWeight="700">
            {symbol.toUpperCase()}
          </text>
        </svg>
      );
  }
}

export function SchematicNode({ id, data }: NodeProps) {
  const nodeData = data as StudioNodeData;
  const editorMode = useStudioStore((s) => s.editorMode);
  const showNodePreviews = useStudioStore((s) => s.showNodePreviews);
  const drcIssues = useStudioStore((s) => s.drcIssues);

  const hasError = drcIssues.some((i) => i.nodeId === id && i.severity === 'error');
  const hasWarn = !hasError && drcIssues.some((i) => i.nodeId === id && i.severity === 'warning');

  const isInActiveMode =
    nodeData.domain === 'shared' || nodeData.domain === editorMode;
  const isGhost = !isInActiveMode && nodeData.typeId !== 'mailbox_ipc';

  const maxPorts = Math.max(nodeData.inputs.length, nodeData.outputs.length, 1);
  const bodyMinHeight = showNodePreviews ? 96 : Math.max(66, maxPorts * 26 + 24);

  // Subtle summary label shown when Node Previews toggle is active
  const previewDetail = (() => {
    const cfg = nodeData.config;
    if (nodeData.typeId === 'ov5647_cam' || nodeData.typeId === 'vi_input') {
      return `${cfg.resolution ?? '1080p'} @ ${cfg.fps ?? 30}fps`;
    }
    if (nodeData.typeId === 'vpss_proc') {
      return `c0:${cfg.chn0Resolution ?? '640²'} · c1:${cfg.chn1Resolution ?? '1080p'}`;
    }
    if (nodeData.typeId === 'tpu_model' || nodeData.typeId === 'yolov8_detector') {
      return `${cfg.quantization ?? 'INT8'} · ${cfg.inputSize ?? '640x640'}`;
    }
    if (nodeData.typeId === 'venc_enc') {
      return `${cfg.codec ?? 'H.264'} · ${cfg.bitrateKbps ?? 2048}kbps`;
    }
    if (nodeData.typeId === 'rtsp_server') {
      return `:${cfg.rtspPort ?? 554}${cfg.rtspPath ?? '/live'}`;
    }
    if (nodeData.category === 'peripherals') {
      return `${cfg.pinId ?? 'unassigned'} · ${cfg.pinFunc ?? 'GPIO'}`;
    }
    if (nodeData.typeId === 'freertos_task') {
      return `P${cfg.priority ?? 3} · ${cfg.periodMs ?? 20}ms`;
    }
    if (nodeData.typeId === 'mailbox_ipc') {
      return `CMD 0x${Number(cfg.cmdId ?? 1).toString(16).padStart(2, '0')} · ${cfg.structName ?? 'msg_t'}`;
    }
    return nodeData.ionMb > 0 ? `ION ${nodeData.ionMb} MB` : 'SG2000 Core';
  })();

  const resolvedBorderColor = hasError
    ? '#DC2626'
    : hasWarn
      ? '#D97706'
      : nodeData.borderColor || '#475569';

  return (
    <div
      className="select-none transition-opacity duration-150"
      style={{
        width: 192,
        borderRadius: 0,
        border: `1.25px solid ${resolvedBorderColor}`,
        backgroundColor: nodeData.bodyTint || '#FFFFFF',
        opacity: isGhost ? 0.38 : 1,
        boxShadow: hasError
          ? '0 0 0 1px rgba(220, 38, 38, 0.25)'
          : 'none',
      }}
    >
      {/* Flat color-coded header bar matching mockup */}
      <div
        className="px-2 py-1 flex items-center justify-between gap-1"
        style={{
          backgroundColor: nodeData.headerBg,
          color: nodeData.headerText,
          borderBottom: `1px solid ${resolvedBorderColor}`,
        }}
      >
        <div className="min-w-0 flex-1">
          <div className="text-[10.5px] font-semibold leading-tight truncate">
            {nodeData.title}
          </div>
          <div className="text-[9.5px] font-mono leading-tight opacity-85 truncate">
            {nodeData.instanceName}
          </div>
        </div>
      </div>

      {/* Main Schematic Body with Left Inputs / Centered SVG / Right Outputs */}
      <div
        className="relative flex flex-col items-center justify-center px-1.5 py-2"
        style={{ minHeight: bodyMinHeight }}
      >
        {/* Centered Schematic Hardware Symbol or VPSS summary matching mockup */}
        {nodeData.typeId === 'vpss_proc' ? (
          <div className="flex flex-col items-center justify-center text-center pointer-events-none px-8 py-0.5">
            <SchematicSymbol symbol={nodeData.symbol} color={nodeData.headerText} />
            <div className="mt-1 text-[8px] font-mono text-slate-600 leading-tight whitespace-nowrap">
              <div>{String(nodeData.config.chn0Resolution ?? '640x640')} RGB</div>
              <div>{String(nodeData.config.chn1Resolution ?? '1920x1080')} NV21</div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center pointer-events-none px-6">
            <SchematicSymbol symbol={nodeData.symbol} color={nodeData.headerText} />
            {nodeData.typeId === 'rtsp_server' && (
              <div className="mt-1 text-[8.5px] font-mono text-slate-600 truncate max-w-[144px]">
                rtsp://192.168.42.1:{String(nodeData.config.rtspPort ?? 554)}{String(nodeData.config.rtspPath ?? '/live')}
              </div>
            )}
            {showNodePreviews && nodeData.typeId !== 'rtsp_server' && (
              <div className="mt-1 px-1.5 py-0.5 bg-white/90 border border-slate-300 text-[8.5px] font-mono text-slate-700 max-w-[146px] truncate tabular-nums">
                {previewDetail}
              </div>
            )}
          </div>
        )}

        {/* Left Input Pin Terminals */}
        <div className="absolute left-0 top-0 bottom-0 flex flex-col justify-around py-1.5 pointer-events-none">
          {nodeData.inputs.map((port) => {
            const busStyle = BUS_STYLE_META[port.busType];
            return (
              <div key={port.id} className="relative flex items-center h-5 pointer-events-auto">
                <Handle
                  type="target"
                  position={Position.Left}
                  id={port.id}
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderColor: busStyle.color,
                    borderWidth: 1.5,
                    borderRadius: 0,
                  }}
                  title={`${port.label} (${port.busType})`}
                />
                <span className="ml-2 text-[8.5px] font-mono text-slate-700 bg-white/90 px-0.5 leading-none whitespace-nowrap">
                  {port.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Right Output Pin Terminals */}
        <div className="absolute right-0 top-0 bottom-0 flex flex-col justify-around py-1.5 items-end pointer-events-none">
          {nodeData.outputs.map((port) => {
            const busStyle = BUS_STYLE_META[port.busType];
            return (
              <div key={port.id} className="relative flex items-center justify-end h-5 pointer-events-auto">
                <span className="mr-2 text-[8.5px] font-mono text-slate-700 bg-white/90 px-0.5 leading-none whitespace-nowrap">
                  {port.label}
                </span>
                <Handle
                  type="source"
                  position={Position.Right}
                  id={port.id}
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderColor: busStyle.color,
                    borderWidth: 1.5,
                    borderRadius: 0,
                  }}
                  title={`${port.label} (${port.busType})`}
                />
              </div>
            );
          })}
        </div>
      </div>

      {(hasError || hasWarn) && (
        <div
          className={`px-1.5 py-0.5 text-[9px] font-medium flex items-center gap-1 border-t ${
            hasError
              ? 'bg-red-50 text-red-700 border-red-300'
              : 'bg-amber-50 text-amber-800 border-amber-300'
          }`}
        >
          <span>{hasError ? 'DRC Error' : 'DRC Warning'}</span>
        </div>
      )}
    </div>
  );
}
