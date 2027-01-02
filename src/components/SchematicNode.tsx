import React, { useEffect } from 'react';
import { Handle, NodeProps, Position, useUpdateNodeInternals } from '@xyflow/react';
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
    case 'scrfd':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <path d="M12 13V7H19M45 7H52V13M52 31V37H45M19 37H12V31" strokeWidth="2.1" />
          <ellipse cx="32" cy="22" rx="10" ry="12" fill="#F3E8FF" fillOpacity="0.65" />
          <circle cx="28" cy="19" r="1.4" fill={stroke} stroke="none" />
          <circle cx="36" cy="19" r="1.4" fill={stroke} stroke="none" />
          <circle cx="32" cy="23.5" r="1.2" fill={stroke} stroke="none" />
          <circle cx="29" cy="27.5" r="1.2" fill={stroke} stroke="none" />
          <circle cx="35" cy="27.5" r="1.2" fill={stroke} stroke="none" />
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
    case 'mjpeg':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="6" y="8" width="52" height="28" fill="#FFFFFF" />
          <path d="M12 28L22 18L30 26L40 15L52 28" strokeWidth="1.8" />
          <circle cx="20" cy="15" r="3" fill={stroke} fillOpacity="0.3" />
          <text x="32" y="34" fontSize="6.5" textAnchor="middle" fill={stroke} stroke="none" fontFamily="monospace" fontWeight="700">MJPEG</text>
        </svg>
      );
    case 'storage':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="12" y="8" width="40" height="28" rx="2" fill="#FFFFFF" />
          <line x1="12" y1="18" x2="52" y2="18" />
          <rect x="18" y="23" width="12" height="7" fill={stroke} fillOpacity="0.2" />
          <circle cx="44" cy="26.5" r="2.2" fill={stroke} stroke="none" />
        </svg>
      );
    case 'mqtt':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <circle cx="16" cy="30" r="4" fill={stroke} fillOpacity="0.2" />
          <path d="M16 20C21.5 20 26 24.5 26 30" />
          <path d="M16 12C26 12 34 20 34 30" />
          <path d="M36 22H56M49 16L56 22L49 28" strokeWidth="2" />
        </svg>
      );
    case 'webui':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="6" y="7" width="52" height="30" fill="#FFFFFF" />
          <line x1="6" y1="14" x2="58" y2="14" />
          <rect x="11" y="18" width="22" height="14" fill={stroke} fillOpacity="0.14" />
          <rect x="37" y="18" width="16" height="6" fill={stroke} fillOpacity="0.22" />
          <rect x="37" y="27" width="16" height="5" fill={stroke} fillOpacity="0.14" />
        </svg>
      );
    case 'counter':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="8" y="6" width="48" height="32" fill="#FFFFFF" />
          <line x1="32" y1="6" x2="32" y2="38" stroke="#DC2626" strokeDasharray="3 2" strokeWidth="2" />
          <path d="M14 22H27M23 18L27 22L23 26" stroke="#16A34A" strokeWidth="1.9" />
          <path d="M37 22H50M46 18L50 22L46 26" stroke="#0284C7" strokeWidth="1.9" />
        </svg>
      );
    case 'custom_fn':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <rect x="10" y="7" width="44" height="30" fill="#FFFFFF" />
          <text x="32" y="27" fontSize="14" textAnchor="middle" fill={stroke} stroke="none" fontFamily="monospace" fontWeight="700">f(x)</text>
        </svg>
      );
    case 'rtos_sync':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <circle cx="22" cy="22" r="9" fill="#DCFCE7" />
          <circle cx="42" cy="22" r="9" fill="#E0F2FE" />
          <path d="M27 18L37 18M34 15L37 18L34 21M37 26L27 26M30 23L27 26L30 29" strokeWidth="1.6" />
        </svg>
      );
    case 'i2s':
      return (
        <svg viewBox="0 0 64 44" className="w-14 h-10" fill="none" stroke={stroke} strokeWidth="1.8">
          <path d="M8 22H14L18 11L23 33L28 8L33 36L38 15L42 29L46 18L50 22H56" strokeWidth="2" />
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

const NODE_W = 192; // 12 * 16
const HEADER_H = 32; // 2 * 16
const BODY_H = 96; // 6 * 16
const NODE_H = HEADER_H + BODY_H; // 128 = 8 * 16

/**
 * Compute exact 16px-grid-snapped vertical handle center offsets from the node top edge.
 * - 1 port  -> [80] (exact center of 96px body)
 * - 2 ports -> [64, 96] (32px top, 32px gap, 32px bottom)
 * - 3 ports -> [48, 80, 112] (16px top, 32px gap, 16px bottom)
 */
function getPortYPositions(count: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [80];
  if (count === 2) return [64, 96];
  if (count === 3) return [48, 80, 112];
  const step = Math.max(16, Math.floor((BODY_H - 16) / (count - 1) / 16) * 16);
  const startY = HEADER_H + Math.round(((BODY_H - step * (count - 1)) / 2) / 16) * 16;
  return Array.from({ length: count }, (_, i) => startY + i * step);
}

export function SchematicNode({ id, data }: NodeProps) {
  const nodeData = data as StudioNodeData;
  const updateNodeInternals = useUpdateNodeInternals();
  const editorMode = useStudioStore((s) => s.editorMode);
  const showNodePreviews = useStudioStore((s) => s.showNodePreviews);
  const drcIssues = useStudioStore((s) => s.drcIssues);

  const hasError = drcIssues.some((i) => i.nodeId === id && i.severity === 'error');
  const hasWarn = !hasError && drcIssues.some((i) => i.nodeId === id && i.severity === 'warning');

  const isInActiveMode =
    nodeData.domain === 'shared' || nodeData.domain === editorMode;
  const isGhost = !isInActiveMode && nodeData.typeId !== 'mailbox_ipc';

  // Use stable port positions based on total ports (visible + hidden).
  // This ensures chn1 stays at the same position when chn2 is toggled,
  // preventing edge position shifts when conditional ports appear/disappear.
  const allOutputYs = getPortYPositions(nodeData.outputs.length);
  const inputYs = getPortYPositions(nodeData.inputs.length);
  const visibleOutputs = nodeData.outputs.filter((p) => !p.when || (nodeData.config && nodeData.config[p.when]));
  const outputYs = visibleOutputs.map((p) => {
    const idx = nodeData.outputs.findIndex((op) => op.id === p.id);
    return allOutputYs[idx] ?? 80;
  });
  const portSignature = [
    ...nodeData.inputs.map((p) => `${p.id}:${p.direction}:${p.busType}`),
    ...nodeData.outputs.map((p) => `${p.id}:${p.direction}:${p.busType}:${p.when ?? ''}:${Boolean(p.when && nodeData.config?.[p.when])}`),
  ].join('|');

  useEffect(() => {
    updateNodeInternals([id]);
  }, [id, portSignature, updateNodeInternals]);

  // Subtle summary label shown when Node Previews toggle is active
  const previewDetail = (() => {
    const cfg = nodeData.config;
    if (nodeData.typeId === 'ov5647_cam' || nodeData.typeId === 'vi_input') {
      return `${cfg.resolution ?? '1080p'} @ ${cfg.fps ?? 30}fps`;
    }
    if (nodeData.typeId === 'vpss_proc') {
      return `c0:${cfg.chn0Resolution ?? '640²'} · c1:${cfg.chn1Resolution ?? '1080p'}`;
    }
    if (
      nodeData.typeId === 'tpu_model' ||
      nodeData.typeId === 'yolov8_detector' ||
      nodeData.typeId === 'scrfd_detector'
    ) {
      const fallbackRes = nodeData.typeId === 'scrfd_detector' ? '768x432' : '640x640';
      return `${cfg.quantization ?? 'INT8'} · ${cfg.inputSize ?? fallbackRes}`;
    }
    if (nodeData.typeId === 'venc_enc') {
      return `${cfg.codec ?? 'H.264'} · ${cfg.bitrateKbps ?? 2048}kbps`;
    }
    if (nodeData.typeId === 'rtsp_server') {
      return `:${cfg.rtspPort ?? 554}${cfg.rtspPath ?? '/live'}`;
    }
    if (nodeData.typeId === 'mjpeg_stream') {
      return `${cfg.streamProtocol ?? 'BOTH'} · ${cfg.mjpegFps ?? 10}fps`;
    }
    if (nodeData.typeId === 'storage_recorder') {
      return `${cfg.recordMode ?? 'SNAPSHOT'} · ${cfg.recordTrigger ?? 'ON_DETECTION'}`;
    }
    if (nodeData.typeId === 'mqtt_publisher') {
      return `${cfg.mqttTopic ?? 'duos/detections'}`;
    }
    if (nodeData.typeId === 'object_counter') {
      return `${cfg.countMode ?? 'both'} · ${cfg.countLine?.direction ?? 'both'}`;
    }
    if (nodeData.typeId === 'bigcore_custom_fn') {
      return `${cfg.fnName ?? 'user_fn'}()`;
    }
    if (nodeData.typeId === 'i2s_audio') {
      return `${cfg.i2sSampleRate ?? 16000}Hz · ${cfg.i2sBitDepth ?? 16}b`;
    }
    if (nodeData.category === 'peripherals') {
      return `${cfg.pinId ?? 'unassigned'} · ${cfg.pinFunc ?? 'GPIO'}`;
    }
    if (nodeData.typeId === 'freertos_task') {
      return `P${cfg.priority ?? 3} · ${cfg.periodMs ?? 20}ms`;
    }
    if (nodeData.typeId === 'freertos_queue') {
      return `depth:${cfg.queueDepth ?? 8}`;
    }
    if (nodeData.typeId === 'freertos_timer') {
      return `${cfg.periodMs ?? 100}ms ${cfg.timerAutoReload !== false ? 'auto' : '1x'}`;
    }
    if (nodeData.typeId === 'freertos_isr') {
      return `${cfg.isrEdge ?? 'RISING'} · ${cfg.pinId ?? 'IRQ'}`;
    }
    if (nodeData.typeId === 'mcu8051_loop') {
      return `${cfg.loopHz ?? 100}Hz · ${(cfg.mcuCodeLang ?? 'c').toUpperCase()}`;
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
      className="relative select-none transition-opacity duration-150"
      style={{
        width: NODE_W,
        height: NODE_H,
        borderRadius: 0,
        boxSizing: 'border-box',
        backgroundColor: nodeData.bodyTint || '#FFFFFF',
        opacity: isGhost ? 0.38 : 1,
        boxShadow: hasError
          ? `inset 0 0 0 1.5px ${resolvedBorderColor}, 0 0 0 1px rgba(220, 38, 38, 0.25)`
          : `inset 0 0 0 1.25px ${resolvedBorderColor}`,
      }}
    >
      {/* Fixed 32px color-coded header bar (2 grid units) */}
      <div
        className="px-2 flex items-center justify-between gap-1 overflow-hidden"
        style={{
          height: HEADER_H,
          backgroundColor: nodeData.headerBg,
          color: nodeData.headerText,
          boxShadow: `inset 0 1.25px 0 0 ${resolvedBorderColor}, inset 1.25px 0 0 0 ${resolvedBorderColor}, inset -1.25px 0 0 0 ${resolvedBorderColor}, inset 0 -1px 0 0 ${resolvedBorderColor}`,
        }}
      >
        <div className="min-w-0 flex-1">
          <div className="text-[10.5px] font-semibold leading-[1.15] truncate">
            {nodeData.title}
          </div>
          <div className="text-[9px] font-mono leading-[1.15] opacity-85 truncate">
            {nodeData.instanceName}
          </div>
        </div>
        {(hasError || hasWarn) && (
          <span
            className={`shrink-0 px-1 py-0.5 text-[7.5px] font-bold uppercase tracking-tight border leading-none ${
              hasError
                ? 'bg-red-50 text-red-700 border-red-400'
                : 'bg-amber-50 text-amber-800 border-amber-400'
            }`}
            title={hasError ? 'DRC Error' : 'DRC Warning'}
          >
            {hasError ? 'ERR' : 'WARN'}
          </span>
        )}
      </div>

      {/* Fixed 96px schematic body (6 grid units) */}
      <div
        className="relative flex flex-col items-center justify-center px-6 overflow-hidden"
        style={{ height: BODY_H }}
      >
        {nodeData.typeId === 'vpss_proc' ? (
          <div className="flex flex-col items-center justify-center text-center pointer-events-none">
            <SchematicSymbol symbol={nodeData.symbol} color={nodeData.headerText} />
            <div className="mt-1 text-[7.5px] font-mono text-slate-600 leading-tight whitespace-nowrap">
              <div>{String(nodeData.config.chn0Resolution ?? '640x640')} {String(nodeData.config.chn0Format ?? 'RGB').split('_')[0]}</div>
              <div>{String(nodeData.config.chn1Resolution ?? '1920x1080')} {String(nodeData.config.chn1Format ?? 'NV21')}</div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center pointer-events-none">
            <SchematicSymbol symbol={nodeData.symbol} color={nodeData.headerText} />
            {nodeData.typeId === 'rtsp_server' && (
              <div className="mt-1 text-[7.5px] font-mono text-slate-600 truncate max-w-[140px]">
                :{String(nodeData.config.rtspPort ?? 554)}{String(nodeData.config.rtspPath ?? '/live')}
              </div>
            )}
            {showNodePreviews && nodeData.typeId !== 'rtsp_server' && (
              <div className="mt-1 px-1.5 py-0.5 bg-white/95 border border-slate-300 text-[7.5px] font-mono text-slate-700 max-w-[136px] truncate tabular-nums leading-none">
                {previewDetail}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Exact grid-snapped Left Input Handles + labels */}
      {nodeData.inputs.map((port, idx) => {
        const busStyle = BUS_STYLE_META[port.busType];
        const portY = inputYs[idx];
        return (
          <React.Fragment key={port.id}>
            <Handle
              type="target"
              position={Position.Left}
              id={port.id}
              style={{
                position: 'absolute',
                left: 0,
                top: portY,
                width: 8,
                height: 8,
                transform: 'translate(-50%, -50%)',
                backgroundColor: '#FFFFFF',
                borderStyle: 'solid',
                borderColor: busStyle.color,
                borderWidth: 1.5,
                borderRadius: 0,
                zIndex: 10,
              }}
              title={`${port.label} (${port.busType})`}
            />
            <span
              className="absolute left-2 text-[8px] font-mono text-slate-700 bg-white/90 px-0.5 leading-none whitespace-nowrap pointer-events-none"
              style={{
                top: portY,
                transform: 'translateY(-50%)',
              }}
            >
              {port.label}
            </span>
          </React.Fragment>
        );
      })}

      {/* Exact grid-snapped Right Output Handles + labels */}
      {visibleOutputs.map((port, idx) => {
        const busStyle = BUS_STYLE_META[port.busType];
        const portY = outputYs[idx];
        return (
          <React.Fragment key={port.id}>
            <span
              className="absolute right-2 text-[8px] font-mono text-slate-700 bg-white/90 px-0.5 leading-none whitespace-nowrap pointer-events-none text-right"
              style={{
                top: portY,
                transform: 'translateY(-50%)',
              }}
            >
              {port.label}
            </span>
            <Handle
              type="source"
              position={Position.Right}
              id={port.id}
              style={{
                position: 'absolute',
                right: 0,
                top: portY,
                left: 'auto',
                width: 8,
                height: 8,
                transform: 'translate(50%, -50%)',
                backgroundColor: '#FFFFFF',
                borderStyle: 'solid',
                borderColor: busStyle.color,
                borderWidth: 1.5,
                borderRadius: 0,
                zIndex: 10,
              }}
              title={`${port.label} (${port.busType})`}
            />
          </React.Fragment>
        );
      })}
    </div>
  );
}
