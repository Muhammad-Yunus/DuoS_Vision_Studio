import {
  DrcIssue,
  IonBreakdownItem,
  IonBudget,
  PinAllocation,
  SignalBusType,
  StudioEdge,
  StudioNode,
  TransferMode,
} from './types.ts';
import { estimateNodeIonMb } from './nodeCatalog.ts';
import { PIN_BY_ID } from './pinout.ts';

export const SG2000_ION_TOTAL_MB = 256;

// Allowed wire type connections (source -> target[])
const COMPATIBLE_BUS_MAP: Record<SignalBusType, SignalBusType[]> = {
  MIPI_RAW: ['MIPI_RAW'],
  VI_FRAME: ['VI_FRAME'],
  ISP_YUV: ['ISP_YUV'],
  VPSS_CHN: ['VPSS_CHN'],
  TPU_TENSOR: ['TPU_TENSOR'],
  BBOX_DATA: ['BBOX_DATA'],
  BITSTREAM: ['BITSTREAM'],
  IPC_MSG: ['IPC_MSG'],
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
    (sourceHandle === 'chn0_rgb' ||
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

export function runDrc(nodes: StudioNode[], edges: StudioEdge[]): {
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

  return { issues, ion, pinAllocations, edgeStatusMap };
}
