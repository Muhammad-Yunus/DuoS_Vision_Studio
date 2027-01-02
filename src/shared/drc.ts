import {
  DrcIssue,
  IonBreakdownItem,
  IonBudget,
  PinAllocation,
  ProjectBundle,
  SignalBusType,
  StudioEdge,
  StudioNode,
  TransferMode,
} from './types.ts';
import { estimateNodeIonMb } from './nodeCatalog.ts';
import { isPinAccessibleBy8051, PIN_BY_ID } from './pinout.ts';

export interface DrcContext {
  models?: ProjectBundle['models'];
  remoteModels?: Array<{ name: string; sizeBytes: number; path: string }>;
  remoteModelsStatus?: 'idle' | 'loading' | 'ok' | 'error';
}

export const SG2000_ION_TOTAL_MB = 256;

// Allowed wire type connections (source -> target[])
const COMPATIBLE_BUS_MAP: Record<SignalBusType, SignalBusType[]> = {
  MIPI_RAW: ['MIPI_RAW'],
  VI_FRAME: ['VI_FRAME'],
  ISP_YUV: ['ISP_YUV'],
  VPSS_CHN: ['VPSS_CHN', 'BITSTREAM'],
  TPU_TENSOR: ['TPU_TENSOR'],
  BBOX_DATA: ['BBOX_DATA'],
  EVENT_DATA: ['EVENT_DATA'],
  BITSTREAM: ['BITSTREAM'],
  IPC_MSG: ['IPC_MSG'],
  RTOS_SYNC: ['RTOS_SYNC'],
  AUDIO_PCM: ['AUDIO_PCM'],
  HW_SIGNAL: ['HW_SIGNAL'],
  IRQ: ['IRQ'],
};

export function areBusTypesCompatible(
  sourceType: SignalBusType,
  targetType: SignalBusType
): boolean {
  return (COMPATIBLE_BUS_MAP[sourceType] ?? []).includes(targetType);
}

export function resolveTransferMode(
  sourceNode: StudioNode,
  sourceHandle: string,
  targetNode: StudioNode,
  busType: SignalBusType
): TransferMode {
  if (busType === 'IPC_MSG') return 'IPC_QUEUE';
  if (busType === 'HW_SIGNAL' || busType === 'IRQ') return 'BUS_WIRE';
  // VPSS -> TPU, YOLOv8, or SCRFD requires DMA pull (CVI_VPSS_GetChnFrame)
  if (
    sourceNode.data.typeId === 'vpss_proc' &&
    (sourceHandle === 'chn0' ||
      targetNode.data.typeId === 'tpu_model' ||
      targetNode.data.typeId === 'yolov8_detector' ||
      targetNode.data.typeId === 'scrfd_detector')
  ) {
    return 'DMA_PULL';
  }
  if (busType === 'TPU_TENSOR' || busType === 'BBOX_DATA') return 'DMA_PULL';
  return 'HW_BIND';
}

export function calculateIonBudget(nodes: StudioNode[]): IonBudget {
  const breakdown: IonBreakdownItem[] = [];
  let usedMb = 0;

  for (const node of nodes) {
    const { mb, detail } = estimateNodeIonMb(node);
    if (mb > 0) {
      usedMb += mb;
      breakdown.push({
        nodeId: node.id,
        instanceName: node.data.instanceName,
        typeId: node.data.typeId,
        mb,
        detail,
      });
    }
  }

  const percentage = Math.round((usedMb / SG2000_ION_TOTAL_MB) * 100);
  const status: IonBudget['status'] =
    percentage > 100 ? 'overflow' : percentage > 80 ? 'warning' : 'ok';

  return {
    usedMb,
    totalMb: SG2000_ION_TOTAL_MB,
    percentage,
    status,
    breakdown,
  };
}

export function computePinAllocations(
  nodes: StudioNode[]
): Record<string, PinAllocation[]> {
  const map: Record<string, PinAllocation[]> = {};
  for (const node of nodes) {
    if (node.data.category !== 'peripherals') continue;
    const pinId = node.data.config.pinId;
    if (!pinId) continue;
    const pinDef = PIN_BY_ID[pinId];
    const func = String(node.data.config.pinFunc ?? pinDef?.defaultFunc ?? 'GPIO');
    if (!map[pinId]) map[pinId] = [];
    map[pinId].push({
      pinId,
      nodeId: node.id,
      instanceName: node.data.instanceName,
      func,
      category: pinDef?.category ?? 'gpio',
    });
  }
  return map;
}

const VIDEO_PIPELINE_TYPES = new Set([
  'ov5647_cam',
  'vi_input',
  'isp_proc',
  'vpss_proc',
  'osd_overlay',
  'venc_enc',
  'rtsp_server',
]);

const AI_DETECTOR_TYPES = new Set([
  'tpu_model',
  'yolov8_detector',
  'scrfd_detector',
]);

export function parseResPair(value: unknown): { w: number; h: number; label: string } | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const m = trimmed.match(/^(\d+)\s*[x×X]\s*(\d+)$/);
  if (m) {
    const w = Number(m[1]);
    const h = Number(m[2]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { w, h, label: `${w}x${h}` };
    }
    return null;
  }
  // Support NCHW string e.g. "1,3,416,416"
  const nchw = trimmed.match(/^\d+\s*,\s*\d+\s*,\s*(\d+)\s*,\s*(\d+)$/);
  if (nchw) {
    const h = Number(nchw[1]);
    const w = Number(nchw[2]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { w, h, label: `${w}x${h}` };
    }
  }
  return null;
}

function getInterconnectRoleError(
  src: StudioNode,
  sourceHandle: string,
  dst: StudioNode,
  targetHandle: string
): { code: string; message: string } | null {
  // VPSS channel role checks
  if (src.data.typeId === 'vpss_proc') {
    const dstPort = dst.data.inputs.find((p) => p.id === targetHandle);
    if (dstPort?.busType === 'BITSTREAM') {
      if (sourceHandle === 'chn2' && (dst.data.typeId === 'storage_recorder' || dst.data.typeId === 'venc_enc')) {
        // CHN2 feeds Storage/Recorder or VENC (for JPEG/MJPEG encoding)
      } else if (sourceHandle !== 'chn1' || dst.data.typeId !== 'venc_enc') {
        return {
          code: 'DRC_CHANNEL_MISMATCH',
          message: `${src.data.instanceName}.${sourceHandle} can only bypass OSD straight into VENC (from chn1), not ${dst.data.instanceName}.`,
        };
      }
    }
    if (sourceHandle === 'chn0' && dst.data.typeId === 'osd_overlay') {
      return {
        code: 'DRC_CHANNEL_MISMATCH',
        message: `${src.data.instanceName}.chn0 (AI RGB tensor) cannot drive ${dst.data.instanceName} (expects NV21 video from chn1).`,
      };
    }
    if (sourceHandle === 'chn1' && AI_DETECTOR_TYPES.has(dst.data.typeId)) {
      return {
        code: 'DRC_CHANNEL_MISMATCH',
        message: `${src.data.instanceName}.chn1 (NV21 video) cannot drive ${dst.data.instanceName} (expects RGB tensor from chn0).`,
      };
    }
    // CHN2 can connect to storage_recorder (snapshot/recording) or venc_enc (for JPEG/MJPEG encoding)
    if (sourceHandle === 'chn2') {
      const allowedTargets = new Set(['storage_recorder', 'venc_enc']);
      if (!allowedTargets.has(dst.data.typeId)) {
        return {
          code: 'DRC_CHANNEL_MISMATCH',
          message: `${src.data.instanceName}.chn2 (secondary NV21 video) can only connect to Storage/Recorder or VENC (${src.data.instanceName} → ${dst.data.instanceName} not allowed).`,
        };
      }
    }
  }

  // BITSTREAM stage disambiguation: OSD outputs uncompressed NV21/RGN frame, VENC outputs encoded H.264/H.265/MJPEG
  if (src.data.typeId === 'osd_overlay' && dst.data.typeId !== 'venc_enc' && sourceHandle === 'video_out') {
    return {
      code: 'DRC_STREAM_ORDER',
      message: `${src.data.instanceName} outputs raw RGN/NV21 video and cannot bypass VENC straight into ${dst.data.instanceName} (must connect to VENC encoder input).`,
    };
  }
  const ENCODED_SINKS = new Set(['rtsp_server', 'mjpeg_stream', 'storage_recorder']);
  if (src.data.typeId === 'venc_enc' && sourceHandle === 'h264_out') {
    if (dst.data.typeId === 'venc_enc') {
      return {
        code: 'DRC_STREAM_ORDER',
        message: `${src.data.instanceName} outputs encoded bitstream and cannot feed another encoder (${dst.data.instanceName}).`,
      };
    }
    if (!ENCODED_SINKS.has(dst.data.typeId)) {
      return {
        code: 'DRC_STREAM_ORDER',
        message: `${src.data.instanceName}.${sourceHandle} must connect to RTSP Server, MJPEG/WebRTC Stream, or Snapshot/Recorder.`,
      };
    }
  }
  // Allow VPSS Chn1 directly into VENC for simple no-OSD video pipelines? No, warn/keep strict unless direct port type matches!

  // BBOX_DATA ordering: avoid chaining object_tracker -> object_tracker
  if (src.data.typeId === 'object_tracker' && dst.data.typeId === 'object_tracker') {
    return {
      code: 'DRC_BBOX_ORDER',
      message: `Redundant tracker chain: ${src.data.instanceName} should wire its tracked boxes to Counter, OSD Overlay, or MQTT Publisher.`,
    };
  }

  // RTOS_SYNC strict Little Core FreeRTOS domain isolation
  const srcPort = src.data.outputs.find((p) => p.id === sourceHandle);
  if (srcPort?.busType === 'RTOS_SYNC') {
    if (src.data.domain !== 'little_core' || dst.data.domain !== 'little_core') {
      return {
        code: 'DRC_RTOS_SYNC_DOMAIN',
        message: `FreeRTOS sync primitives (${src.data.instanceName} → ${dst.data.instanceName}) can only connect between Little Core FreeRTOS blocks.`,
      };
    }
  }

  // SG2000 DW8051 hardware peripheral isolation: ONLY J4-47..J4-50 (PWR_GPIO_0..3 / MCU_I2C / PWR_UART0)
  if (src.data.typeId === 'mcu8051_loop' && srcPort?.busType === 'HW_SIGNAL') {
    const allowed8051Types = new Set(['gpio_pin', 'i2c_master', 'uart_comm']);
    if (!allowed8051Types.has(dst.data.typeId)) {
      return {
        code: 'DRC_8051_PIN_INVALID',
        message: `SG2000 8051 subsystem cannot natively drive ${dst.data.title} (${dst.data.instanceName}). Use Little Core (FreeRTOS) or Big Core for PWM/SPI/ADC/I2S.`,
      };
    }
    const pinId = dst.data.config.pinId ? String(dst.data.config.pinId) : undefined;
    if (pinId && !isPinAccessibleBy8051(pinId)) {
      return {
        code: 'DRC_8051_PIN_INVALID',
        message: `Pin ${pinId} on ${dst.data.instanceName} is outside the SG2000 8051 PWR/RTC domain. Assign J4-47..J4-50 (PWR_GPIO_0..3, MCU_I2C, PWR_UART0) or drive it from Little Core / Big Core.`,
      };
    }
  }

  // IPC_MSG strict routing:
  // - Big Core producers -> mailbox_ipc.ipc_in ONLY
  // - mailbox_ipc.ipc_out -> freertos_task.cmd_in or mcu8051_loop.cmd_in ONLY
  if (src.data.typeId === 'mailbox_ipc' && sourceHandle === 'ipc_out') {
    if (dst.data.typeId !== 'freertos_task' && dst.data.typeId !== 'mcu8051_loop') {
      return {
        code: 'DRC_IPC_ROUTING',
        message: `${src.data.instanceName} (CMDQU mailbox bridge) must target a FreeRTOS task (Little Core) or 8051 MCU loop, not ${dst.data.instanceName}.`,
      };
    }
  }
  if (src.data.domain === 'big_core' && srcPort?.busType === 'IPC_MSG') {
    if (dst.data.typeId !== 'mailbox_ipc' || targetHandle !== 'ipc_in') {
      return {
        code: 'DRC_IPC_ROUTING',
        message: `${src.data.instanceName} (Big Core IPC event) must route through a Mailbox IPC Bridge (ipc_in) before crossing cores.`,
      };
    }
  }

  // IRQ routing: 8051 & FreeRTOS ISR accept IRQ from GPIO (or FreeRTOS -> 8051)
  if (dst.data.typeId === 'mcu8051_loop' && targetHandle === 'irq_in') {
    if (src.data.typeId !== 'gpio_pin' && src.data.typeId !== 'freertos_task') {
      return {
        code: 'DRC_IRQ_ROUTING',
        message: `${dst.data.instanceName}.irq_in only accepts IRQ triggers from a GPIO pin or FreeRTOS task.`,
      };
    }
  }
  if (dst.data.typeId === 'freertos_isr' && targetHandle === 'irq_in') {
    if (src.data.typeId !== 'gpio_pin') {
      return {
        code: 'DRC_IRQ_ROUTING',
        message: `${dst.data.instanceName}.irq_in accepts external IRQ signals from a GPIO pin.`,
      };
    }
  }

  return null;
}

function createsCycle(
  edges: StudioEdge[],
  source: string,
  target: string
): boolean {
  const visited = new Set<string>();
  const stack = [target];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === source) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const e of edges) {
      if (e.source === curr && !visited.has(e.target)) {
        stack.push(e.target);
      }
    }
  }
  return false;
}

export function checkEdgeConnection(
  nodes: StudioNode[],
  edges: StudioEdge[],
  source: string | null | undefined,
  sourceHandle: string | null | undefined,
  target: string | null | undefined,
  targetHandle: string | null | undefined
): { ok: boolean; code?: string; reason?: string } {
  if (!source || !target || !sourceHandle || !targetHandle) {
    return { ok: false, code: 'DRC_PORT_INVALID', reason: 'Select an output pin and an input pin.' };
  }
  if (source === target) {
    return { ok: false, code: 'DRC_SELF_LOOP', reason: 'Cannot connect a node to itself.' };
  }
  const srcNode = nodes.find((n) => n.id === source);
  const dstNode = nodes.find((n) => n.id === target);
  if (!srcNode || !dstNode) {
    return { ok: false, code: 'DRC_PORT_INVALID', reason: 'Invalid endpoint node.' };
  }
  const srcPort = srcNode.data.outputs.find((p) => p.id === sourceHandle);
  const dstPort = dstNode.data.inputs.find((p) => p.id === targetHandle);
  if (!srcPort || !dstPort) {
    return { ok: false, code: 'DRC_PORT_INVALID', reason: 'Connect an output pin to an input pin.' };
  }
  const duplicate = edges.some(
    (e) =>
      e.source === source &&
      e.sourceHandle === sourceHandle &&
      e.target === target &&
      e.targetHandle === targetHandle
  );
  if (duplicate) {
    return { ok: false, code: 'DRC_DUPLICATE', reason: 'Connection already exists.' };
  }
  if (!areBusTypesCompatible(srcPort.busType, dstPort.busType)) {
    return {
      ok: false,
      code: 'DRC_BUS_MISMATCH',
      reason: `Incompatible bus type: ${srcNode.data.instanceName}.${srcPort.label} (${srcPort.busType}) cannot drive ${dstNode.data.instanceName}.${dstPort.label} (${dstPort.busType}).`,
    };
  }
  const roleErr = getInterconnectRoleError(srcNode, sourceHandle, dstNode, targetHandle);
  if (roleErr) {
    return { ok: false, code: roleErr.code, reason: roleErr.message };
  }
  const dstIsRemoteCore =
    dstNode.data.domain === 'little_core' || dstNode.data.domain === 'mcu_8051';
  if (VIDEO_PIPELINE_TYPES.has(srcNode.data.typeId) && dstIsRemoteCore) {
    return {
      ok: false,
      code: 'DRC_DOMAIN_ISOLATION',
      reason: `Domain isolation violation: ${srcNode.data.instanceName} (Big Core Video) cannot connect directly to ${dstNode.data.instanceName} (${dstNode.data.domain}). Route through a Mailbox IPC Bridge.`,
    };
  }
  if (
    srcNode.data.domain === 'big_core' &&
    dstIsRemoteCore &&
    srcNode.data.typeId !== 'mailbox_ipc'
  ) {
    return {
      ok: false,
      code: 'DRC_MISSING_IPC_BRIDGE',
      reason: `Cross-core link requires Mailbox IPC Bridge between ${srcNode.data.instanceName} and ${dstNode.data.instanceName}.`,
    };
  }
  if (createsCycle(edges, source, target)) {
    return {
      ok: false,
      code: 'DRC_CYCLE',
      reason: `Feedback loop blocked: ${srcNode.data.instanceName} → ${dstNode.data.instanceName} creates a cycle.`,
    };
  }
  return { ok: true };
}

export function runDrc(
  nodes: StudioNode[],
  edges: StudioEdge[],
  context?: DrcContext
): {
  issues: DrcIssue[];
  ion: IonBudget;
  pinAllocations: Record<string, PinAllocation[]>;
  edgeStatusMap: Record<string, { hasError: boolean; hasWarning: boolean; message?: string }>;
} {
  const issues: DrcIssue[] = [];
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const edgeStatusMap: Record<
    string,
    { hasError: boolean; hasWarning: boolean; message?: string }
  > = {};

  const markEdge = (
    edgeId: string,
    severity: 'error' | 'warning',
    message: string
  ) => {
    const prev = edgeStatusMap[edgeId] ?? { hasError: false, hasWarning: false };
    edgeStatusMap[edgeId] = {
      hasError: prev.hasError || severity === 'error',
      hasWarning: prev.hasWarning || severity === 'warning',
      message: prev.message ? `${prev.message}; ${message}` : message,
    };
  };

  // 1. Strict Wire Type Matching + 2. Domain Isolation + 3. HW Bind vs DMA Pull
  for (const edge of edges) {
    const src = nodeById.get(edge.source);
    const dst = nodeById.get(edge.target);
    if (!src || !dst) continue;

    const srcPort = src.data.outputs.find((p) => p.id === edge.sourceHandle);
    const dstPort = dst.data.inputs.find((p) => p.id === edge.targetHandle);

    if (!srcPort || !dstPort) {
      const msg = `Disconnected or invalid port reference on ${src.data.instanceName} → ${dst.data.instanceName}`;
      issues.push({
        id: `drc-port-${edge.id}`,
        severity: 'error',
        code: 'DRC_PORT_INVALID',
        message: msg,
        edgeId: edge.id,
        nodeId: dst.id,
      });
      markEdge(edge.id, 'error', msg);
      continue;
    }

    if (!areBusTypesCompatible(srcPort.busType, dstPort.busType)) {
      const msg = `Incompatible bus type: ${src.data.instanceName}.${srcPort.label} (${srcPort.busType}) cannot drive ${dst.data.instanceName}.${dstPort.label} (${dstPort.busType})`;
      issues.push({
        id: `drc-bus-${edge.id}`,
        severity: 'error',
        code: 'DRC_BUS_MISMATCH',
        message: msg,
        edgeId: edge.id,
        nodeId: dst.id,
      });
      markEdge(edge.id, 'error', msg);
    }

    const roleErr = getInterconnectRoleError(src, edge.sourceHandle, dst, edge.targetHandle);
    if (roleErr) {
      issues.push({
        id: `drc-role-${edge.id}`,
        severity: 'error',
        code: roleErr.code,
        message: roleErr.message,
        edgeId: edge.id,
        nodeId: dst.id,
      });
      markEdge(edge.id, 'error', roleErr.message);
    }

    // Domain Isolation: Video pipeline cannot wire directly to FreeRTOS or 8051
    const srcIsVideo = VIDEO_PIPELINE_TYPES.has(src.data.typeId);
    const dstIsRemoteCore =
      dst.data.domain === 'little_core' || dst.data.domain === 'mcu_8051';
    if (srcIsVideo && dstIsRemoteCore) {
      const msg = `Domain isolation violation: ${src.data.instanceName} (Big Core Video) cannot connect directly to ${dst.data.instanceName} (${dst.data.domain}). Route through a Mailbox IPC Bridge.`;
      issues.push({
        id: `drc-dom-${edge.id}`,
        severity: 'error',
        code: 'DRC_DOMAIN_ISOLATION',
        message: msg,
        edgeId: edge.id,
        nodeId: dst.id,
      });
      markEdge(edge.id, 'error', msg);
    }

    // Cross-core IPC without Mailbox IPC Bridge
    if (
      src.data.domain === 'big_core' &&
      dstIsRemoteCore &&
      src.data.typeId !== 'mailbox_ipc'
    ) {
      const msg = `Cross-core link requires Mailbox IPC Bridge between ${src.data.instanceName} and ${dst.data.instanceName}.`;
      issues.push({
        id: `drc-ipc-${edge.id}`,
        severity: 'error',
        code: 'DRC_MISSING_IPC_BRIDGE',
        message: msg,
        edgeId: edge.id,
        nodeId: dst.id,
      });
      markEdge(edge.id, 'error', msg);
    }

    // Tensor / Resolution Consistency: VPSS Chn0 -> TPU/YOLO/SCRFD
    if (
      src.data.typeId === 'vpss_proc' &&
      edge.sourceHandle === 'chn0' &&
      AI_DETECTOR_TYPES.has(dst.data.typeId)
    ) {
      const vpssRes = parseResPair(src.data.config.chn0Resolution ?? '640x640');
      const defaultInput = dst.data.typeId === 'scrfd_detector' ? '768x432' : '640x640';
      const tpuRes = parseResPair(dst.data.config.inputSize ?? defaultInput);
      if (vpssRes && tpuRes && (vpssRes.w !== tpuRes.w || vpssRes.h !== tpuRes.h)) {
        const msg = `Tensor mismatch: ${src.data.instanceName}.chn0 outputs ${vpssRes.label}, but ${dst.data.instanceName} expects ${tpuRes.label}. Match both resolutions and ensure the .cvimodel was compiled for ${tpuRes.label}.`;
        issues.push({
          id: `drc-tensor-${edge.id}`,
          severity: 'error',
          code: 'DRC_TENSOR_MISMATCH',
          message: msg,
          edgeId: edge.id,
          nodeId: dst.id,
        });
        markEdge(edge.id, 'error', msg);
      }
    }

    // Software DMA pull advisory (not fatal error, informative warning or info)
    const mode = resolveTransferMode(src, edge.sourceHandle, dst, srcPort.busType);
    if (mode === 'DMA_PULL' && src.data.typeId === 'vpss_proc') {
      issues.push({
        id: `drc-dma-${edge.id}`,
        severity: 'info',
        code: 'DRC_DMA_PULL',
        message: `DMA pull active: ${src.data.instanceName}.${srcPort.label} → ${dst.data.instanceName} uses CVI_VPSS_GetChnFrame (CPU/ION copy).`,
        edgeId: edge.id,
        nodeId: dst.id,
      });
    }
  }

  // 11. Resolution Consistency: VPSS Chn1 / Chn2 -> (optional OSD) -> VENC
  for (const vpssEdge of edges) {
    const vpss = nodeById.get(vpssEdge.source);
    const nextNode = nodeById.get(vpssEdge.target);
    if (!vpss || !nextNode) continue;
    if (
      vpss.data.typeId !== 'vpss_proc' ||
      (vpssEdge.sourceHandle !== 'chn1' && vpssEdge.sourceHandle !== 'chn2')
    ) {
      continue;
    }

    const chn = vpssEdge.sourceHandle;
    const targetVencEdges: Array<{ venc: StudioNode; edgeId: string }> = [];
    if (nextNode.data.typeId === 'venc_enc') {
      targetVencEdges.push({ venc: nextNode, edgeId: vpssEdge.id });
    } else if (nextNode.data.typeId === 'osd_overlay') {
      for (const oe of edges) {
        if (oe.source === nextNode.id) {
          const maybeVenc = nodeById.get(oe.target);
          if (maybeVenc && maybeVenc.data.typeId === 'venc_enc') {
            targetVencEdges.push({ venc: maybeVenc, edgeId: oe.id });
          }
        }
      }
    }

    const vpssRes = parseResPair(
      chn === 'chn2'
        ? (vpss.data.config.chn2Resolution ?? '640x360')
        : (vpss.data.config.chn1Resolution ?? '1920x1080')
    );
    if (!vpssRes) continue;
    for (const { venc, edgeId } of targetVencEdges) {
      const vencRes = parseResPair(venc.data.config.resolution ?? '1920x1080');
      if (vencRes && (vpssRes.w !== vencRes.w || vpssRes.h !== vencRes.h)) {
        const msg = `Resolution mismatch: ${vpss.data.instanceName}.${chn} outputs ${vpssRes.label}, but ${venc.data.instanceName} is configured for ${vencRes.label}.`;
        issues.push({
          id: `drc-res-${vpssEdge.id}-${venc.id}`,
          severity: 'warning',
          code: 'DRC_RES_MISMATCH',
          message: msg,
          edgeId,
          nodeId: venc.id,
        });
        markEdge(edgeId, 'warning', msg);
      }
    }
  }

  // 11b. Codec Compatibility: VENC -> RTSP (H.264 only) and VENC -> Recorder (VIDEO=H.264, SNAPSHOT=MJPEG)
  for (const edge of edges) {
    const src = nodeById.get(edge.source);
    const dst = nodeById.get(edge.target);
    if (!src || !dst || src.data.typeId !== 'venc_enc') continue;

    const codec = String(src.data.config.codec ?? 'H.264');
    if (dst.data.typeId === 'rtsp_server') {
      if (codec !== 'H.264') {
        const msg = `Codec mismatch: ${src.data.instanceName} uses ${codec}, but ${dst.data.instanceName} built-in RFC-6184 RTSP server only supports H.264. Set ${src.data.instanceName} Codec to H.264.`;
        issues.push({
          id: `drc-codec-rtsp-${edge.id}`,
          severity: 'error',
          code: 'DRC_CODEC_MISMATCH',
          message: msg,
          edgeId: edge.id,
          nodeId: src.id,
        });
        markEdge(edge.id, 'error', msg);
      }
    } else if (dst.data.typeId === 'storage_recorder' && edge.targetHandle === 'stream_in') {
      const recMode = String(dst.data.config.recordMode ?? 'SNAPSHOT').toUpperCase();
      if (recMode === 'VIDEO' && codec !== 'H.264') {
        const msg = `Codec mismatch: ${dst.data.instanceName} is in VIDEO (.mp4) mode, which requires ${src.data.instanceName} Codec = H.264 (currently ${codec}).`;
        issues.push({
          id: `drc-codec-rec-${edge.id}`,
          severity: 'error',
          code: 'DRC_CODEC_MISMATCH',
          message: msg,
          edgeId: edge.id,
          nodeId: dst.id,
        });
        markEdge(edge.id, 'error', msg);
      } else if (recMode === 'SNAPSHOT' && codec !== 'MJPEG') {
        const msg = `Codec mismatch: ${dst.data.instanceName} is in SNAPSHOT (.jpg) mode, which requires ${src.data.instanceName} Codec = MJPEG (currently ${codec}).`;
        issues.push({
          id: `drc-codec-rec-${edge.id}`,
          severity: 'error',
          code: 'DRC_CODEC_MISMATCH',
          message: msg,
          edgeId: edge.id,
          nodeId: dst.id,
        });
        markEdge(edge.id, 'error', msg);
      } else if (recMode !== 'VIDEO' && recMode !== 'SNAPSHOT') {
        const msg = `Unsupported recorder mode "${recMode}" on ${dst.data.instanceName}. Choose SNAPSHOT (.jpg) or VIDEO (.mp4).`;
        issues.push({
          id: `drc-recmode-${dst.id}`,
          severity: 'error',
          code: 'DRC_CODEC_MISMATCH',
          message: msg,
          edgeId: edge.id,
          nodeId: dst.id,
        });
        markEdge(edge.id, 'error', msg);
      }
    }
  }

  // 11c. Encoder / VPSS / Recorder Configuration Advisory Warnings
  for (const n of nodes) {
    if (n.data.typeId === 'venc_enc') {
      const codec = String(n.data.config.codec ?? 'H.264');
      const rcMode = String(n.data.config.rcMode ?? 'CBR');
      const gop = Number(n.data.config.gop ?? 30);
      const bitrateKbps = Number(n.data.config.bitrateKbps ?? 2048);
      const res = parseResPair(n.data.config.resolution ?? '1920x1080');

      if ((codec === 'H.264' || codec === 'H.265') && Number.isFinite(gop) && gop <= 1) {
        issues.push({
          id: `drc-venc-gop-${n.id}`,
          severity: 'warning',
          code: 'DRC_VENC_GOP_LOW',
          message: `${n.data.instanceName} uses GOP = ${gop} (All-I), which produces very large frames and bitrate spikes. Increase GOP to 30 unless All-I encoding is required.`,
          nodeId: n.id,
        });
      }
      if (codec === 'MJPEG' && rcMode === 'AVBR') {
        issues.push({
          id: `drc-venc-rc-${n.id}`,
          severity: 'warning',
          code: 'DRC_VENC_RC_UNSUPPORTED',
          message: `${n.data.instanceName} has Rate Control = AVBR with MJPEG, which is unsupported and falls back to CBR/FIXQP. Select CBR or VBR.`,
          nodeId: n.id,
        });
      }
      if (
        (codec === 'H.264' || codec === 'H.265') &&
        res &&
        res.w * res.h <= 640 * 480 &&
        Number.isFinite(bitrateKbps) &&
        bitrateKbps >= 6144
      ) {
        issues.push({
          id: `drc-venc-br-${n.id}`,
          severity: 'warning',
          code: 'DRC_VENC_BITRATE_HIGH',
          message: `${n.data.instanceName} bitrate (${bitrateKbps} kbps) is very high for ${res.label} ${codec}. Consider 1024–2048 kbps to save storage and bandwidth.`,
          nodeId: n.id,
        });
      }
    } else if (n.data.typeId === 'storage_recorder') {
      const hasStreamIn = edges.some(
        (e) => e.target === n.id && e.targetHandle === 'stream_in' && nodeById.has(e.source)
      );
      const hasTriggerIn = edges.some(
        (e) => e.target === n.id && e.targetHandle === 'trigger_in' && nodeById.has(e.source)
      );
      if (!hasStreamIn && hasTriggerIn) {
        issues.push({
          id: `drc-rec-nostream-${n.id}`,
          severity: 'warning',
          code: 'DRC_REC_NO_STREAM',
          message: `${n.data.instanceName} has a Trigger wired but no Stream In connected from VENC.`,
          nodeId: n.id,
        });
      }
    }
  }
  for (const edge of edges) {
    const src = nodeById.get(edge.source);
    const dst = nodeById.get(edge.target);
    if (!src || !dst) continue;
    if (
      src.data.typeId === 'vpss_proc' &&
      edge.sourceHandle === 'chn2' &&
      !Boolean(src.data.config.chn2Enabled)
    ) {
      const msg = `${src.data.instanceName}.chn2 is wired to ${dst.data.instanceName}, but Chn2 Substream is disabled in ${src.data.instanceName}.`;
      issues.push({
        id: `drc-chn2-off-${edge.id}`,
        severity: 'warning',
        code: 'DRC_CHN_DISABLED',
        message: msg,
        edgeId: edge.id,
        nodeId: src.id,
      });
      markEdge(edge.id, 'warning', msg);
    }
  }

  // 4. ION / CMA Pool Overflow Check (256 MB budget)
  const ion = calculateIonBudget(nodes);
  if (ion.status === 'overflow') {
    issues.push({
      id: 'drc-ion-overflow',
      severity: 'error',
      code: 'DRC_ION_OVERFLOW',
      message: `ION/CMA pool overflow: ${ion.usedMb} MB exceeds SG2000 256 MB budget (${ion.percentage}%). Lower resolution or disable unused VPSS channels.`,
      nodeId: ion.breakdown[0]?.nodeId,
    });
  } else if (ion.status === 'warning') {
    issues.push({
      id: 'drc-ion-warn',
      severity: 'warning',
      code: 'DRC_ION_HIGH',
      message: `ION/CMA pool utilization high: ${ion.usedMb} MB / ${ion.totalMb} MB (${ion.percentage}%). Consider reserving headroom for TPU runtime buffers.`,
      nodeId: ion.breakdown[0]?.nodeId,
    });
  }

  // 5. Pinmux Conflict Detection
  const pinAllocations = computePinAllocations(nodes);
  for (const [pinId, allocs] of Object.entries(pinAllocations)) {
    const pinDef = PIN_BY_ID[pinId];
    if (pinDef?.reserved) {
      for (const a of allocs) {
        issues.push({
          id: `drc-pin-res-${pinId}-${a.nodeId}`,
          severity: 'error',
          code: 'DRC_PIN_RESERVED',
          message: `Pin ${pinId} (${pinDef.name}) is reserved (${pinDef.reservedReason ?? 'system pin'}) and cannot be reassigned to ${a.instanceName}.`,
          nodeId: a.nodeId,
          pinId,
        });
      }
    }
    if (allocs.length > 1) {
      const names = allocs.map((a) => a.instanceName).join(', ');
      issues.push({
        id: `drc-pin-dup-${pinId}`,
        severity: 'error',
        code: 'DRC_PIN_CONFLICT',
        message: `Pinmux conflict on ${pinId}: shared by multiple nodes (${names}). Assign unique J3/J4 header pins.`,
        nodeId: allocs[1].nodeId,
        pinId,
      });
    }
  }

  // 6. Cycle Detection (DFS)
  const adj = new Map<string, Array<{ to: string; edgeId: string }>>();
  for (const e of edges) {
    if (!adj.has(e.source)) adj.set(e.source, []);
    adj.get(e.source)!.push({ to: e.target, edgeId: e.id });
  }
  const color = new Map<string, 0 | 1 | 2>(); // 0=white, 1=gray, 2=black
  const reportedCycles = new Set<string>();

  const dfs = (u: string) => {
    color.set(u, 1);
    for (const { to, edgeId } of adj.get(u) ?? []) {
      const c = color.get(to) ?? 0;
      if (c === 1 && !reportedCycles.has(edgeId)) {
        reportedCycles.add(edgeId);
        const uName = nodeById.get(u)?.data.instanceName ?? u;
        const vName = nodeById.get(to)?.data.instanceName ?? to;
        const msg = `Cycle detected in pipeline: ${uName} → ${vName} forms a feedback loop.`;
        issues.push({
          id: `drc-cycle-${edgeId}`,
          severity: 'error',
          code: 'DRC_CYCLE',
          message: msg,
          edgeId,
          nodeId: u,
        });
        markEdge(edgeId, 'error', msg);
      } else if (c === 0) {
        dfs(to);
      }
    }
    color.set(u, 2);
  };

  for (const n of nodes) {
    if ((color.get(n.id) ?? 0) === 0) dfs(n.id);
  }

  // 7. Duplicate Instance Name Check
  const nameMap = new Map<string, StudioNode[]>();
  for (const n of nodes) {
    const key = n.data.instanceName.trim().toLowerCase();
    if (!key) continue;
    const list = nameMap.get(key) ?? [];
    list.push(n);
    nameMap.set(key, list);
  }
  for (const [key, list] of nameMap.entries()) {
    if (list.length > 1) {
      issues.push({
        id: `drc-dup-name-${key}`,
        severity: 'error',
        code: 'DRC_DUP_NAME',
        message: `Duplicate instance name "${list[0].data.instanceName}" used by ${list.length} nodes. Rename instances to be unique.`,
        nodeId: list[1].id,
      });
    }
  }

  // 8. Disconnected / Orphan Node Advisory
  if (nodes.length > 1) {
    const connectedIds = new Set<string>();
    for (const e of edges) {
      if (nodeById.has(e.source) && nodeById.has(e.target)) {
        connectedIds.add(e.source);
        connectedIds.add(e.target);
      }
    }
    for (const n of nodes) {
      if (!connectedIds.has(n.id)) {
        issues.push({
          id: `drc-orphan-${n.id}`,
          severity: 'warning',
          code: 'DRC_ORPHAN_NODE',
          message: `Node ${n.data.instanceName} (${n.data.title}) is not connected to any pipeline link.`,
          nodeId: n.id,
        });
      }
    }
  }

  // 9. Single-Instance SG2000 Hardware Resource Conflict (DevId=0)
  const SINGLETON_HW_TYPES: Array<{ typeId: string; label: string }> = [
    { typeId: 'ov5647_cam', label: 'MIPI CSI camera sensor' },
    { typeId: 'vi_input', label: 'VI DevId=0' },
    { typeId: 'isp_proc', label: 'ISP DevId=0' },
    { typeId: 'vpss_proc', label: 'VPSS Grp=0' },
  ];
  for (const { typeId, label } of SINGLETON_HW_TYPES) {
    const matches = nodes.filter((n) => n.data.typeId === typeId);
    if (matches.length > 1) {
      const names = matches.map((m) => m.data.instanceName).join(', ');
      issues.push({
        id: `drc-hw-conflict-${typeId}`,
        severity: 'error',
        code: 'DRC_HW_CONFLICT',
        message: `Hardware conflict: multiple nodes (${names}) claim single-instance ${label}. Generated C code supports one ${label} instance.`,
        nodeId: matches[1].id,
      });
    }
  }

  // 12. Cross-Core Mailbox IPC Integrity (cmdId collisions & incomplete endpoints)
  const ipcNodes = nodes.filter((n) => n.data.typeId === 'mailbox_ipc');
  const cmdIdMap = new Map<number, StudioNode[]>();
  for (const ipc of ipcNodes) {
    const rawCmd = Number(ipc.data.config.cmdId ?? 0x01);
    const cmdId = Number.isFinite(rawCmd) ? Math.max(0, Math.min(255, rawCmd)) : 0x01;
    const list = cmdIdMap.get(cmdId) ?? [];
    list.push(ipc);
    cmdIdMap.set(cmdId, list);

    const hasProducer = edges.some((e) => e.target === ipc.id && nodeById.has(e.source));
    const hasConsumer = edges.some((e) => e.source === ipc.id && nodeById.has(e.target));
    if (!hasProducer && !hasConsumer) {
      issues.push({
        id: `drc-ipc-idle-${ipc.id}`,
        severity: 'warning',
        code: 'DRC_IPC_UNCONNECTED',
        message: `Mailbox IPC ${ipc.data.instanceName} has no Big Core producer or Little Core/8051 consumer connected.`,
        nodeId: ipc.id,
      });
    } else if (!hasConsumer) {
      issues.push({
        id: `drc-ipc-nocons-${ipc.id}`,
        severity: 'warning',
        code: 'DRC_IPC_UNCONNECTED',
        message: `Mailbox IPC ${ipc.data.instanceName} receives events from Big Core, but no Little Core FreeRTOS task or 8051 loop consumes it.`,
        nodeId: ipc.id,
      });
    }
  }
  for (const [cmdId, list] of cmdIdMap.entries()) {
    if (list.length > 1) {
      const hex = `0x${cmdId.toString(16).padStart(2, '0').toUpperCase()}`;
      const names = list.map((m) => m.data.instanceName).join(', ');
      issues.push({
        id: `drc-ipc-cmdid-${cmdId}`,
        severity: 'error',
        code: 'DRC_IPC_CMDID_CONFLICT',
        message: `CMDQU Mailbox cmd_id conflict (${hex}): shared by ${names}. Assign a unique command ID per bridge.`,
        nodeId: list[1].id,
      });
    }
  }

  // 13. TPU Model Required, Extension, Availability & Real Tensor Match Check
  if (context) {
    const localCvi = (context.models ?? []).filter((m) =>
      m.name.toLowerCase().endsWith('.cvimodel')
    );
    const localByName = new Map(localCvi.map((m) => [m.name, m]));
    const remoteByPath = new Map((context.remoteModels ?? []).map((m) => [m.path, m]));
    const remoteByName = new Map((context.remoteModels ?? []).map((m) => [m.name, m]));

    for (const n of nodes) {
      if (!AI_DETECTOR_TYPES.has(n.data.typeId)) continue;
      const modelPath = String(n.data.config.modelPath ?? '').trim();
      if (!modelPath) {
        issues.push({
          id: `drc-model-req-${n.id}`,
          severity: 'error',
          code: 'DRC_MODEL_REQUIRED',
          message: `${n.data.instanceName}: model path is required. Upload a .cvimodel in Models or locate an existing .cvimodel on the remote Milk-V board.`,
          nodeId: n.id,
        });
        continue;
      }
      if (!modelPath.toLowerCase().endsWith('.cvimodel')) {
        issues.push({
          id: `drc-model-ext-${n.id}`,
          severity: 'error',
          code: 'DRC_MODEL_INVALID_EXT',
          message: `${n.data.instanceName}: "${modelPath}" is not a .cvimodel file. SG2000 TPU only runs compiled .cvimodel binaries.`,
          nodeId: n.id,
        });
        continue;
      }
      const fileName = modelPath.split('/').pop() || modelPath;
      const localEntry = localByName.get(fileName);
      const remoteEntry =
        remoteByPath.get(modelPath) ??
        (modelPath === `/mnt/data/models/${fileName}` ? remoteByName.get(fileName) : undefined);

      if (!localEntry && !remoteEntry) {
        issues.push({
          id: `drc-model-missing-${n.id}`,
          severity: 'error',
          code: 'DRC_MODEL_NOT_FOUND',
          message: `${n.data.instanceName}: model "${fileName}" was not found in project Models or verified on the remote Milk-V board. Upload it or click "Locate remote..." over SSH.`,
          nodeId: n.id,
        });
        continue;
      }

      if (localEntry?.inputSize) {
        const modelRes = parseResPair(localEntry.inputSize);
        const defaultInput = n.data.typeId === 'scrfd_detector' ? '768x432' : '640x640';
        const cfgRes = parseResPair(n.data.config.inputSize ?? defaultInput);
        if (modelRes && cfgRes && (modelRes.w !== cfgRes.w || modelRes.h !== cfgRes.h)) {
          issues.push({
            id: `drc-model-tensor-${n.id}`,
            severity: 'error',
            code: 'DRC_MODEL_TENSOR_MISMATCH',
            message: `${n.data.instanceName}: .cvimodel "${localEntry.name}" expects input ${modelRes.label}, but Input Tensor is set to ${cfgRes.label}. Re-convert the model at ${cfgRes.label} or match Input Tensor to ${modelRes.label}.`,
            nodeId: n.id,
          });
        }
      }
    }
  }

  return { issues, ion, pinAllocations, edgeStatusMap };
}
