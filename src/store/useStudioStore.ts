import { create } from 'zustand';
import {
  BuildResult,
  BuildStatusInfo,
  ConsoleEntry,
  DrcIssue,
  EditorMode,
  IonBudget,
  LiveDetectionsPacket,
  NodeConfig,
  NodePort,
  PinAllocation,
  ProjectBundle,
  ProjectMetadata,
  StudioEdge,
  StudioNode,
  TelemetryData,
  ViewMode,
} from '../shared/types.ts';
import { DEFAULT_PRESET, STUDIO_PRESETS } from '../shared/presets.ts';
import {
  initBoardSoundUnlock,
  playBoardConnectedSound,
  playBoardDisconnectedSound,
} from '../utils/sound.ts';
import {
  calculateIonBudget,
  checkEdgeConnection,
  computePinAllocations,
  DrcContext,
  resolveTransferMode,
  runDrc,
} from '../shared/drc.ts';
import { createNodeFromTemplate, estimateNodeIonMb, resolveNodePorts, VPSS_PORT_ID_MIGRATION, NODE_TEMPLATES } from '../shared/nodeCatalog.ts';
import { generateProjectFiles } from '../shared/codegen.ts';
import { preserveUserCodeRegions } from '../shared/userCodeRegions.ts';

function makeConsole(
  channel: ConsoleEntry['channel'],
  level: ConsoleEntry['level'],
  text: string
): ConsoleEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
    channel,
    level,
    text,
  };
}

export interface BoardConnectionState {
  status: 'unknown' | 'checking' | 'ready' | 'needs_ssh' | 'offline';
  reachable: boolean;
  sshAvailable: boolean;
  sshOk: boolean;
  latencyMs?: number;
  sshError?: string;
  remoteInfo?: string;
  hasLocalKey: boolean;
  localPubKeyPath?: string;
  copyCommand: string;
  hostOs: string;
  checkedAt: string | null;
}

export interface BoardCheckApiResponse {
  ip?: string;
  port?: number;
  sshUser?: string;
  reachable: boolean;
  sshAvailable?: boolean;
  sshOk: boolean;
  latencyMs?: number;
  sshError?: string;
  remoteInfo?: string;
  hasLocalKey?: boolean;
  localPubKeyPath?: string;
  copyCommand?: string;
  hostOs?: string;
  checkedAt?: string;
}

let boardCheckSeq = 0;
let lastKnownBoardConnected: boolean | null = null;
initBoardSoundUnlock();

interface StudioState {
  // Project metadata & files
  project: ProjectMetadata;
  files: Record<string, string>;
  manualFiles: Record<string, boolean>;
  activeFile: string;
  models: ProjectBundle['models'];
  dirty: boolean;
  saving: boolean;
  backendError: string | null;
  buildStatus: BuildStatusInfo;
  boardStatus: BoardConnectionState;

  // IDE UI mode
  editorMode: EditorMode;
  viewMode: ViewMode;
  rightTab: 'preview' | 'properties';
  consoleTab: 'build' | 'uart' | 'board' | 'problems';
  consoleCollapsed: boolean;
  autoScroll: boolean;
  baudRate: number;
  lineEnding: 'NL & CR' | 'LF' | 'CR' | 'NONE';
  showNodePreviews: boolean;
  showMinimap: boolean;
  showPinOverlay: boolean;
  isBuilding: boolean;
  isDeploying: boolean;

  // Modals / drawers
  aiDrawerOpen: boolean;
  activeModal: null | 'architecture' | 'board' | 'projects' | 'help' | 'pinmux';

  // Graph & derived DRC
  nodes: StudioNode[];
  edges: StudioEdge[];
  viewport: { x: number; y: number; zoom: number } | null;
  viewportHydrateKey: number;
  historyPast: Array<{ nodes: StudioNode[]; edges: StudioEdge[] }>;
  historyFuture: Array<{ nodes: StudioNode[]; edges: StudioEdge[] }>;
  selectedNodeId: string | null;
  focusNodeRequest: { nodeId: string; ts: number } | null;
  drcIssues: DrcIssue[];
  ionBudget: IonBudget;
  pinAllocations: Record<string, PinAllocation[]>;

  // Console & Telemetry
  consoleLogs: ConsoleEntry[];
  telemetry: TelemetryData;
  liveDetections: LiveDetectionsPacket | null;
  runnerBusy: 'install' | 'start' | 'stop' | 'restart' | 'status' | 'reboot' | null;
  osdDesignerOpen: boolean;
  remoteModels: Array<{ name: string; sizeBytes: number; path: string }>;
  remoteModelsStatus: 'idle' | 'loading' | 'ok' | 'error';
  remoteModelsError: string | null;

  // Actions
  setEditorMode: (mode: EditorMode) => void;
  setViewMode: (mode: ViewMode) => void;
  setRightTab: (tab: 'preview' | 'properties') => void;
  setConsoleTab: (tab: 'build' | 'uart' | 'board' | 'problems') => void;
  setConsoleCollapsed: (collapsed: boolean) => void;
  setAutoScroll: (v: boolean) => void;
  setBaudRate: (baud: number) => void;
  setLineEnding: (le: 'NL & CR' | 'LF' | 'CR' | 'NONE') => void;
  toggleNodePreviews: () => void;
  toggleMinimap: () => void;
  togglePinOverlay: () => void;
  setAiDrawerOpen: (open: boolean) => void;
  setActiveModal: (modal: StudioState['activeModal']) => void;
  setActiveFile: (path: string) => void;
  updateFileContent: (path: string, content: string) => void;
  setBackendError: (err: string | null) => void;

  selectNode: (nodeId: string | null) => void;
  focusNode: (nodeId: string) => void;
  setViewport: (vp: { x: number; y: number; zoom: number }) => void;
  setNodesAndEdges: (nodes: StudioNode[], edges: StudioEdge[], skipRegen?: boolean) => void;
  updateNodeConfig: (nodeId: string, patch: Partial<NodeConfig>) => void;
  renameNodeInstance: (nodeId: string, newName: string) => void;
  addNodeFromTemplate: (typeId: string, position?: { x: number; y: number }) => StudioNode | null;
  deleteNode: (nodeId: string) => void;
  connectPorts: (
    source: string,
    sourceHandle: string,
    target: string,
    targetHandle: string
  ) => { ok: boolean; reason?: string };
  deleteEdge: (edgeId: string) => void;
  undo: () => void;
  redo: () => void;
  regenerateFiles: () => void;

  loadPreset: (presetId: string) => void;
  hydrateProject: (bundle: ProjectBundle) => void;
  createNewProject: (name: string, slugRaw: string, description: string) => Promise<{ ok: boolean; error?: string }>;
  saveProjectToServer: () => Promise<boolean>;
  buildProject: (target?: EditorMode | 'all') => Promise<BuildResult | null>;
  deployProject: () => Promise<void>;
  checkBoardStatus: (override?: { boardIp?: string; sshUser?: string; sshPort?: number }) => Promise<BoardConnectionState | null>;
  applyBoardCheckResult: (data: BoardCheckApiResponse) => void;
  refreshToolchains: () => Promise<void>;
  pushConsoleLog: (entry: ConsoleEntry) => void;
  clearConsoleLogs: () => void;
  updateTelemetry: (patch: Partial<TelemetryData>) => void;
  setLiveDetections: (pkt: LiveDetectionsPacket | null) => void;
  setOsdDesignerOpen: (open: boolean) => void;
  sendLiveConfig: (patch: {
    conf?: number;
    iou?: number;
    osd_mode?: 'direct_yuv' | 'mqtt_only';
    show_bbox?: boolean;
    show_labels?: boolean;
    show_hud?: boolean;
  }) => Promise<{ ok: boolean; connected?: boolean; error?: string }>;
  connectMqttBridge: (port?: number) => Promise<{ ok: boolean; error?: string }>;
  installRunnerService: () => Promise<{ ok: boolean; error?: string }>;
  controlApp: (
    action: 'start' | 'stop' | 'restart' | 'status'
  ) => Promise<{ ok: boolean; status?: { app_running?: boolean; app_pid?: number }; error?: string }>;
  rebootBoard: () => Promise<{ ok: boolean; error?: string }>;
  fetchBoardLogs: (
    source: 'runtime' | 'app' | 'dmesg' | 'syslog' | 'mqtt' | 'ps',
    lines?: number
  ) => Promise<{
    ok: boolean;
    source: string;
    output: string;
    fetchedAt?: string;
    summary?: {
      appRunning: boolean;
      appPid: number;
      appState: string;
      mqttRunning: boolean;
      mqttPid: number;
      rtspListening: boolean;
      mqttListening: boolean;
      uptime: string;
      memInfo: string;
    };
    error?: string;
  }>;
  fetchRemoteModels: () => Promise<void>;
  registerRemoteModel: (entry: { name: string; sizeBytes: number; path: string }) => void;
  updateBoardSettings: (patch: Partial<Pick<ProjectMetadata, 'boardIp' | 'sshUser' | 'sshPort' | 'baudRate'>>) => void;
  uploadModelBinary: (file: File, inputSize: string, quantization: string) => Promise<{ ok: boolean; models?: ProjectBundle['models']; ptConvert?: { ok: boolean; outputFile?: string; error?: string }; error?: string }>;
  setModels: (models: ProjectBundle['models']) => void;
  deleteModel: (name: string) => Promise<{ ok: boolean; error?: string }>;
}

const initialNodes = DEFAULT_PRESET.nodes.map((n) => ({ ...n, data: { ...n.data } }));
const initialEdges = DEFAULT_PRESET.edges.map((e) => ({ ...e, data: { ...e.data } }));
const initialDrc = runDrc(initialNodes, initialEdges, {
  models: [],
  remoteModels: [],
  remoteModelsStatus: 'idle',
});
const decoratedInitialEdges = initialEdges.map((e) => {
  const st = initialDrc.edgeStatusMap[e.id];
  return {
    ...e,
    data: {
      ...e.data,
      hasError: st?.hasError ?? false,
      hasWarning: st?.hasWarning ?? false,
      drcMessage: st?.message,
    },
  };
});

const MAX_HISTORY = 30;

// Sync saved node ports with the current template on load. Saved graphs may
// predate conditional-port support and can contain old ids, missing metadata,
// or missing conditional ports such as VPSS chn2. Templates are canonical for
// static node port definitions; visibility remains config-driven downstream.
function restorePortMetadata(nodes: StudioNode[]): StudioNode[] {
  return nodes.map((n) => {
    const tpl = NODE_TEMPLATES.find((t) => t.typeId === n.data.typeId);
    if (!tpl) return n;
    return {
      ...n,
      data: {
        ...n.data,
        inputs: tpl.inputs.map((p) => ({ ...p })),
        outputs: tpl.outputs.map((p) => ({ ...p })),
      },
    };
  });
}

function migrateLegacyVpssPorts(nodes: StudioNode[], edges: StudioEdge[]) {
  const nextNodes = nodes.map((n) => {
    if (n.data.typeId !== 'vpss_proc') return n;
    return {
      ...n,
      data: {
        ...n.data,
        outputs: n.data.outputs.map((p) => ({
          ...p,
          id: VPSS_PORT_ID_MIGRATION[p.id] ?? p.id,
          label: VPSS_PORT_ID_MIGRATION[p.id] ?? p.label,
        })),
      },
    };
  });
  const nodeById = new Map(nextNodes.map((n) => [n.id, n]));
  const nextEdges = edges.map((e) => {
    const src = nodeById.get(e.source);
    if (!src || src.data.typeId !== 'vpss_proc') return e;
    const mapped = VPSS_PORT_ID_MIGRATION[e.sourceHandle];
    if (!mapped) return e;
    return { ...e, sourceHandle: mapped };
  });
  return { nodes: nextNodes, edges: nextEdges };
}

function cloneGraphSnapshot(nodes: StudioNode[], edges: StudioEdge[]) {
  return {
    nodes: nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: { ...n.data, config: { ...n.data.config } },
    })),
    edges: edges.map((e) => ({ ...e, data: { ...e.data } })),
  };
}

function pushPast(
  past: Array<{ nodes: StudioNode[]; edges: StudioEdge[] }>,
  nodes: StudioNode[],
  edges: StudioEdge[]
) {
  return [...past.slice(-(MAX_HISTORY - 1)), cloneGraphSnapshot(nodes, edges)];
}

function recomputeGraphState(
  nodes: StudioNode[],
  edges: StudioEdge[],
  projectName: string,
  manualContext?: { prevFiles: Record<string, string>; manualFiles: Record<string, boolean> },
  drcContext?: DrcContext
) {
  // Do NOT filter node ports here — keep full set so conditional ports can be re-enabled.
  // Filtering is done at render time in SchematicNode.tsx via resolveNodePorts.
  const nextNodes = nodes.map((n) => {
    return {
      ...n,
      data: {
        ...n.data,
        ionMb: estimateNodeIonMb(n).mb,
      },
    };
  });
  const drc = runDrc(nextNodes, edges, drcContext);
  const nextEdges = edges.filter((e) => {
    const src = nextNodes.find((n) => n.id === e.source);
    const tgt = nextNodes.find((n) => n.id === e.target);
    if (!src || !tgt) return false;
    // Drop edges to hidden ports (e.g. VPSS chn2 disabled).
    const srcPorts = resolveNodePorts(src);
    const tgtPorts = resolveNodePorts(tgt);
    if (!srcPorts.outputs.some((p) => p.id === e.sourceHandle)) return false;
    if (!tgtPorts.inputs.some((p) => p.id === e.targetHandle)) return false;
    const st = drc.edgeStatusMap[e.id];
    return true;
  }).map((e) => {
    const st = drc.edgeStatusMap[e.id];
    return {
      ...e,
      data: {
        ...e.data,
        hasError: st?.hasError ?? false,
        hasWarning: st?.hasWarning ?? false,
        drcMessage: st?.message,
      },
    };
  });
  const generated = generateProjectFiles(projectName, nextNodes, nextEdges);
  const files: Record<string, string> = { ...generated };
  if (manualContext) {
    for (const [path, nextCode] of Object.entries(generated)) {
      const prevCode = manualContext.prevFiles[path];
      if (!prevCode) continue;
      if (manualContext.manualFiles[path]) {
        files[path] = prevCode;
      } else {
        files[path] = preserveUserCodeRegions(prevCode, nextCode);
      }
    }
    for (const [path, isManual] of Object.entries(manualContext.manualFiles)) {
      if (isManual && path in manualContext.prevFiles && !(path in files)) {
        files[path] = manualContext.prevFiles[path];
      }
    }
  }
  return {
    nodes: nextNodes,
    edges: nextEdges,
    drcIssues: drc.issues,
    ionBudget: drc.ion,
    pinAllocations: drc.pinAllocations,
    files,
  };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read local file'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export const useStudioStore = create<StudioState>((set, get) => ({
  project: {
    slug: 'ov5647-ai-rtsp-pwm',
    name: DEFAULT_PRESET.name,
    description: DEFAULT_PRESET.description,
    targetOs: 'Buildroot SDK V2',
    board: 'Milk-V Duo S (SG2000)',
    soc: 'SG2000',
    activeMode: 'big_core',
    boardIp: '192.168.42.1',
    sshUser: 'root',
    sshPort: 22,
    baudRate: 115200,
    updatedAt: new Date().toISOString(),
  },
  files: generateProjectFiles(DEFAULT_PRESET.name, initialNodes, decoratedInitialEdges),
  manualFiles: {},
  activeFile: 'src/big_core/main.c',
  models: [],
  dirty: false,
  saving: false,
  backendError: null,
  buildStatus: {
    hasArtifacts: false,
    artifacts: [],
  },
  boardStatus: {
    status: 'unknown',
    reachable: false,
    sshAvailable: true,
    sshOk: false,
    hasLocalKey: false,
    copyCommand: '',
    hostOs: '',
    checkedAt: null,
  },

  editorMode: 'big_core',
  viewMode: 'graph',
  rightTab: 'preview',
  consoleTab: 'build',
  consoleCollapsed: false,
  autoScroll: true,
  baudRate: 115200,
  lineEnding: 'NL & CR',
  showNodePreviews: false,
  showMinimap: false,
  showPinOverlay: true,
  isBuilding: false,
  isDeploying: false,

  aiDrawerOpen: false,
  activeModal: null,

  nodes: initialNodes,
  edges: decoratedInitialEdges,
  viewport: null,
  viewportHydrateKey: 0,
  historyPast: [],
  historyFuture: [],
  selectedNodeId: null,
  focusNodeRequest: null,
  drcIssues: initialDrc.issues,
  ionBudget: initialDrc.ion,
  pinAllocations: initialDrc.pinAllocations,

  consoleLogs: [],
  telemetry: {
    connected: false,
    boardIp: '192.168.42.1',
    cpuBigCorePct: 0,
    tpuPct: 0,
    freertosPct: 0,
    fps: 0,
    inferenceMs: 0,
    tempC: 0,
    ionUsedMb: initialDrc.ion.usedMb,
    ionTotalMb: 256,
    toolchains: {
      bigCoreGcc: false,
      littleCoreGcc: false,
      sdcc: false,
      ssh: false,
      scp: false,
      ffprobe: false,
    },
  },
  liveDetections: null,
  runnerBusy: null,
  osdDesignerOpen: false,
  remoteModels: [],
  remoteModelsStatus: 'idle',
  remoteModelsError: null,

  setEditorMode: (mode) =>
    set((s) => ({
      editorMode: mode,
      activeFile:
        mode === 'big_core'
          ? 'src/big_core/main.c'
          : mode === 'little_core'
            ? 'src/little_core/freertos_app.c'
            : 'src/mcu_8051/mcu8051_main.c',
      project: { ...s.project, activeMode: mode },
    })),

  setViewMode: (mode) => set({ viewMode: mode }),
  setRightTab: (tab) => set({ rightTab: tab }),
  setConsoleTab: (tab) => set({ consoleTab: tab, consoleCollapsed: false }),
  setConsoleCollapsed: (collapsed) => set({ consoleCollapsed: collapsed }),
  setAutoScroll: (v) => set({ autoScroll: v }),
  setBaudRate: (baud) =>
    set((s) => ({
      baudRate: baud,
      project: { ...s.project, baudRate: baud },
      dirty: true,
    })),
  setLineEnding: (le) => set({ lineEnding: le }),
  toggleNodePreviews: () => set((s) => ({ showNodePreviews: !s.showNodePreviews })),
  toggleMinimap: () => set((s) => ({ showMinimap: !s.showMinimap })),
  togglePinOverlay: () => set((s) => ({ showPinOverlay: !s.showPinOverlay })),
  setAiDrawerOpen: (open) => set({ aiDrawerOpen: open }),
  setActiveModal: (modal) => set({ activeModal: modal }),
  setActiveFile: (path) => set({ activeFile: path }),
  updateFileContent: (path, content) =>
    set((s) => ({
      files: { ...s.files, [path]: content },
      manualFiles: { ...s.manualFiles, [path]: true },
      dirty: true,
    })),
  setBackendError: (err) => set({ backendError: err }),

  selectNode: (nodeId) =>
    set((s) => ({
      selectedNodeId: nodeId,
      rightTab: nodeId ? 'properties' : s.rightTab,
    })),

  focusNode: (nodeId) =>
    set({
      selectedNodeId: nodeId,
      rightTab: 'properties',
      viewMode: 'graph',
      focusNodeRequest: { nodeId, ts: Date.now() },
    }),

  setViewport: (vp) => set({ viewport: vp }),

  setNodesAndEdges: (nodes, edges, skipRegen = false) =>
    set((s) => {
      if (skipRegen) {
        return { nodes, edges };
      }
      const res = recomputeGraphState(
        nodes,
        edges,
        s.project.name,
        { prevFiles: s.files, manualFiles: s.manualFiles },
        { models: s.models, remoteModels: s.remoteModels, remoteModelsStatus: s.remoteModelsStatus }
      );
      return {
        ...res,
        historyPast: pushPast(s.historyPast, s.nodes, s.edges),
        historyFuture: [],
        dirty: true,
        telemetry: { ...s.telemetry, ionUsedMb: res.ionBudget.usedMb },
      };
    }),

  updateNodeConfig: (nodeId, patch) =>
    set((s) => {
      const nextNodes = s.nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              data: {
                ...n.data,
                config: { ...n.data.config, ...patch },
              },
            }
          : n
      );
      const res = recomputeGraphState(
        nextNodes,
        s.edges,
        s.project.name,
        { prevFiles: s.files, manualFiles: s.manualFiles },
        { models: s.models, remoteModels: s.remoteModels, remoteModelsStatus: s.remoteModelsStatus }
      );
      return {
        ...res,
        historyPast: pushPast(s.historyPast, s.nodes, s.edges),
        historyFuture: [],
        dirty: true,
        telemetry: { ...s.telemetry, ionUsedMb: res.ionBudget.usedMb },
      };
    }),

  renameNodeInstance: (nodeId, newName) =>
    set((s) => {
      const trimmed = newName.trim();
      if (!trimmed) return s;
      const nextNodes = s.nodes.map((n) =>
        n.id === nodeId ? { ...n, data: { ...n.data, instanceName: trimmed } } : n
      );
      const res = recomputeGraphState(
        nextNodes,
        s.edges,
        s.project.name,
        { prevFiles: s.files, manualFiles: s.manualFiles },
        { models: s.models, remoteModels: s.remoteModels, remoteModelsStatus: s.remoteModelsStatus }
      );
      return {
        ...res,
        historyPast: pushPast(s.historyPast, s.nodes, s.edges),
        historyFuture: [],
        dirty: true,
      };
    }),

  addNodeFromTemplate: (typeId, position) => {
    const s = get();
    let idx = 0;
    const prefixMap: Record<string, string> = {
      ov5647_cam: 'Cam',
      vi_input: 'VI',
      isp_proc: 'ISP',
      vpss_proc: 'VPSS',
      osd_overlay: 'OSD',
      venc_enc: 'VENC',
      rtsp_server: 'RTSP',
      mjpeg_stream: 'MJPEG',
      storage_recorder: 'REC',
      web_ui_sink: 'WebUI',
      mqtt_publisher: 'MQTT',
      tpu_model: 'TPU',
      yolov8_detector: 'YOLO',
      scrfd_detector: 'SCRFD',
      nms_postproc: 'NMS',
      object_tracker: 'TRK',
      object_counter: 'CNT',
      bigcore_custom_fn: 'CFn',
      mailbox_ipc: 'IPC_Bridge',
      freertos_task: 'Task_LC',
      freertos_mutex: 'Mtx',
      freertos_semaphore: 'Sem',
      freertos_queue: 'Que',
      freertos_timer: 'Tmr',
      freertos_isr: 'ISR',
      mcu8051_loop: 'MCU8051',
      gpio_pin: 'GPIO',
      pwm_out: 'PWM',
      i2c_master: 'I2C',
      spi_master: 'SPI',
      uart_comm: 'UART',
      adc_read: 'ADC',
      i2s_audio: 'I2S',
    };
    const prefix = prefixMap[typeId] ?? 'Node';
    while (s.nodes.some((n) => n.id === `${prefix}_${idx}` || n.data.instanceName === `${prefix}_${idx}`)) {
      idx += 1;
    }
    const instanceName = `${prefix}_${idx}`;
    const pos = position ?? {
      x: 120 + (s.nodes.length % 4) * 55,
      y: 120 + (s.nodes.length % 4) * 45,
    };
    const node = createNodeFromTemplate(typeId, instanceName, pos);
    const nextNodes = [...s.nodes, node];
    const res = recomputeGraphState(
      nextNodes,
      s.edges,
      s.project.name,
      { prevFiles: s.files, manualFiles: s.manualFiles },
      { models: s.models, remoteModels: s.remoteModels, remoteModelsStatus: s.remoteModelsStatus }
    );
    set({
      ...res,
      historyPast: pushPast(s.historyPast, s.nodes, s.edges),
      historyFuture: [],
      selectedNodeId: node.id,
      rightTab: 'properties',
      dirty: true,
      telemetry: { ...s.telemetry, ionUsedMb: res.ionBudget.usedMb },
      consoleLogs: [
        ...s.consoleLogs.slice(-399),
        makeConsole('build', 'INFO', `Added schematic node ${instanceName} (${node.data.title}).`),
      ],
    });
    return node;
  },

  deleteNode: (nodeId) =>
    set((s) => {
      const nextNodes = s.nodes.filter((n) => n.id !== nodeId);
      const nextEdges = s.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      const res = recomputeGraphState(
        nextNodes,
        nextEdges,
        s.project.name,
        { prevFiles: s.files, manualFiles: s.manualFiles },
        { models: s.models, remoteModels: s.remoteModels, remoteModelsStatus: s.remoteModelsStatus }
      );
      return {
        ...res,
        historyPast: pushPast(s.historyPast, s.nodes, s.edges),
        historyFuture: [],
        selectedNodeId: s.selectedNodeId === nodeId ? null : s.selectedNodeId,
        dirty: true,
        telemetry: { ...s.telemetry, ionUsedMb: res.ionBudget.usedMb },
      };
    }),

  connectPorts: (source, sourceHandle, target, targetHandle) => {
    const s = get();
    const check = checkEdgeConnection(s.nodes, s.edges, source, sourceHandle, target, targetHandle);
    if (!check.ok) {
      if (check.reason && check.code !== 'DRC_DUPLICATE') {
        set({
          consoleLogs: [
            ...s.consoleLogs.slice(-399),
            makeConsole('build', 'WARN', `Blocked wire: ${check.reason}`),
          ],
        });
      }
      return { ok: false, reason: check.reason };
    }
    const srcNode = s.nodes.find((n) => n.id === source)!;
    const dstNode = s.nodes.find((n) => n.id === target)!;
    const srcPort = srcNode.data.outputs.find((p) => p.id === sourceHandle)!;
    const dstPort = dstNode.data.inputs.find((p) => p.id === targetHandle)!;

    const transferMode = resolveTransferMode(srcNode, sourceHandle, dstNode, srcPort.busType);
    const newEdge: StudioEdge = {
      id: `e-${source}-${sourceHandle}-${target}-${targetHandle}-${Date.now()}`,
      source,
      sourceHandle,
      target,
      targetHandle,
      type: 'manhattan',
      data: {
        busType: srcPort.busType,
        transferMode,
        label: srcPort.busType === 'IPC_MSG' ? 'CMDQU' : transferMode === 'DMA_PULL' ? 'DMA Pull' : undefined,
      },
    };
    const nextEdges = [...s.edges, newEdge];
    const res = recomputeGraphState(
      s.nodes,
      nextEdges,
      s.project.name,
      { prevFiles: s.files, manualFiles: s.manualFiles },
      { models: s.models, remoteModels: s.remoteModels, remoteModelsStatus: s.remoteModelsStatus }
    );
    const edgeErr = res.drcIssues.find((i) => i.edgeId === newEdge.id && i.severity === 'error');
    set({
      ...res,
      historyPast: pushPast(s.historyPast, s.nodes, s.edges),
      historyFuture: [],
      dirty: true,
      consoleLogs: [
        ...s.consoleLogs.slice(-399),
        makeConsole(
          'build',
          edgeErr ? 'WARN' : 'INFO',
          edgeErr
            ? `DRC flagged new link: ${edgeErr.message}`
            : `Connected ${srcNode.data.instanceName}.${srcPort.label} → ${dstNode.data.instanceName}.${dstPort.label} [${srcPort.busType}]`
        ),
      ],
    });
    return { ok: true, reason: edgeErr?.message };
  },

  deleteEdge: (edgeId) =>
    set((s) => {
      const nextEdges = s.edges.filter((e) => e.id !== edgeId);
      const res = recomputeGraphState(
        s.nodes,
        nextEdges,
        s.project.name,
        { prevFiles: s.files, manualFiles: s.manualFiles },
        { models: s.models, remoteModels: s.remoteModels, remoteModelsStatus: s.remoteModelsStatus }
      );
      return {
        ...res,
        historyPast: pushPast(s.historyPast, s.nodes, s.edges),
        historyFuture: [],
        dirty: true,
      };
    }),

  undo: () =>
    set((s) => {
      if (s.historyPast.length === 0) return s;
      const prev = s.historyPast[s.historyPast.length - 1];
      const nextPast = s.historyPast.slice(0, -1);
      const res = recomputeGraphState(
        prev.nodes,
        prev.edges,
        s.project.name,
        { prevFiles: s.files, manualFiles: s.manualFiles },
        { models: s.models, remoteModels: s.remoteModels, remoteModelsStatus: s.remoteModelsStatus }
      );
      return {
        ...res,
        historyPast: nextPast,
        historyFuture: [cloneGraphSnapshot(s.nodes, s.edges), ...s.historyFuture.slice(0, MAX_HISTORY - 1)],
        dirty: true,
        telemetry: { ...s.telemetry, ionUsedMb: res.ionBudget.usedMb },
      };
    }),

  redo: () =>
    set((s) => {
      if (s.historyFuture.length === 0) return s;
      const next = s.historyFuture[0];
      const nextFuture = s.historyFuture.slice(1);
      const res = recomputeGraphState(
        next.nodes,
        next.edges,
        s.project.name,
        { prevFiles: s.files, manualFiles: s.manualFiles },
        { models: s.models, remoteModels: s.remoteModels, remoteModelsStatus: s.remoteModelsStatus }
      );
      return {
        ...res,
        historyPast: pushPast(s.historyPast, s.nodes, s.edges),
        historyFuture: nextFuture,
        dirty: true,
        telemetry: { ...s.telemetry, ionUsedMb: res.ionBudget.usedMb },
      };
    }),

  regenerateFiles: () =>
    set((s) => {
      const generated = generateProjectFiles(s.project.name, s.nodes, s.edges);
      const merged: Record<string, string> = {};
      for (const [p, nextCode] of Object.entries(generated)) {
        const prevCode = s.files[p];
        merged[p] = prevCode ? preserveUserCodeRegions(prevCode, nextCode) : nextCode;
      }
      return {
        files: merged,
        manualFiles: {},
        dirty: true,
        consoleLogs: [
          ...s.consoleLogs.slice(-399),
          makeConsole('build', 'INFO', 'Regenerated C, CMakeLists.txt, FreeRTOS, 8051, and pinmux_setup.sh (USER CODE BEGIN/END regions preserved).'),
        ],
      };
    }),

  loadPreset: (presetId) => {
    const preset = STUDIO_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const s = get();
    const nodes = preset.nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: { ...n.data, config: { ...n.data.config } },
    }));
    const edges = preset.edges.map((e) => ({ ...e, data: { ...e.data } }));
    const res = recomputeGraphState(nodes, edges, preset.name, undefined, {
      models: s.models,
      remoteModels: s.remoteModels,
      remoteModelsStatus: s.remoteModelsStatus,
    });
    set({
      ...res,
      manualFiles: {},
      viewport: null,
      viewportHydrateKey: s.viewportHydrateKey + 1,
      historyPast: pushPast(s.historyPast, s.nodes, s.edges),
      historyFuture: [],
      project: {
        ...s.project,
        name: preset.name,
        description: preset.description,
      },
      selectedNodeId: null,
      dirty: true,
      telemetry: { ...s.telemetry, ionUsedMb: res.ionBudget.usedMb },
      consoleLogs: [
        ...s.consoleLogs.slice(-399),
        makeConsole('build', 'OK', `Loaded preset: "${preset.name}" (${edges.length} links). Save to write to disk.`),
      ],
    });
  },

  hydrateProject: (bundle) => {
    try {
      window.localStorage.setItem('duos:lastProjectSlug', bundle.project.slug);
    } catch {
      // ignore storage errors
    }
    const cur = get();
    const migrated = migrateLegacyVpssPorts(bundle.graph.nodes, bundle.graph.edges);
    const restored = restorePortMetadata(migrated.nodes);
    const res = recomputeGraphState(restored, migrated.edges, bundle.project.name, undefined, {
      models: bundle.models ?? [],
      remoteModels: cur.remoteModels,
      remoteModelsStatus: cur.remoteModelsStatus,
    });
    set((s) => ({
      ...res,
      project: bundle.project,
      files: { ...res.files, ...(bundle.files ?? {}) },
      manualFiles: {},
      models: bundle.models ?? [],
      viewport: bundle.graph.viewport ?? null,
      viewportHydrateKey: s.viewportHydrateKey + 1,
      historyPast: [],
      historyFuture: [],
      editorMode: bundle.project.activeMode ?? 'big_core',
      baudRate: bundle.project.baudRate ?? s.baudRate,
      dirty: false,
      backendError: null,
      buildStatus: bundle.buildStatus ?? { hasArtifacts: false, artifacts: [] },
      boardStatus:
        s.project.boardIp !== bundle.project.boardIp ||
        s.project.sshUser !== bundle.project.sshUser ||
        s.project.sshPort !== bundle.project.sshPort
          ? {
              ...s.boardStatus,
              status: 'unknown',
              reachable: false,
              sshOk: false,
              latencyMs: undefined,
              sshError: undefined,
              remoteInfo: undefined,
              checkedAt: null,
            }
          : s.boardStatus,
      telemetry: {
        ...s.telemetry,
        boardIp: bundle.project.boardIp,
        ionUsedMb: res.ionBudget.usedMb,
      },
      consoleLogs: [
        ...s.consoleLogs.slice(-399),
        makeConsole(
          'build',
          'INFO',
          `Loaded project "${bundle.project.name}" from ./projects/${bundle.project.slug}/ (${bundle.models?.length ?? 0} model file(s) on disk).`
        ),
      ],
    }));
  },

  createNewProject: async (name, slugRaw, description) => {
    const trimmedName = name.trim();
    const slug = slugRaw.trim() || trimmedName;
    if (!trimmedName) return { ok: false, error: 'Project name is required.' };
    const nodes = DEFAULT_PRESET.nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: { ...n.data, config: { ...n.data.config } },
    }));
    const edges = DEFAULT_PRESET.edges.map((e) => ({ ...e, data: { ...e.data } }));
    const payload: ProjectBundle = {
      project: {
        slug,
        name: trimmedName,
        description: description.trim(),
        targetOs: 'Buildroot SDK V2',
        board: 'Milk-V Duo S (SG2000)',
        soc: 'SG2000',
        activeMode: 'big_core',
        boardIp: get().project.boardIp,
        sshUser: get().project.sshUser,
        sshPort: get().project.sshPort,
        baudRate: get().project.baudRate,
        updatedAt: new Date().toISOString(),
      },
      graph: { nodes, edges },
      pinmux: { allocations: computePinAllocations(nodes) },
      resources: calculateIonBudget(nodes),
      files: generateProjectFiles(trimmedName, nodes, edges),
      models: [],
    };
    try {
      const resp = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, createOnly: true }),
      });
      const data = await resp.json().catch(() => ({ error: 'Invalid server response' }));
      if (!resp.ok) {
        return { ok: false, error: data.error || `HTTP ${resp.status}` };
      }
      get().hydrateProject(data as ProjectBundle);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  },

  saveProjectToServer: async () => {
    const s = get();
    set({ saving: true });
    try {
      const payload: ProjectBundle = {
        project: s.project,
        graph: {
          nodes: s.nodes,
          edges: s.edges,
          ...(s.viewport ? { viewport: s.viewport } : {}),
        },
        pinmux: { allocations: computePinAllocations(s.nodes) },
        resources: calculateIonBudget(s.nodes),
        files: s.files,
        models: s.models,
      };
      const resp = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
        throw new Error(err.error || 'Save failed');
      }
      const savedBundle = (await resp.json().catch(() => null)) as ProjectBundle | null;
      set((prev) => ({
        saving: false,
        dirty: false,
        backendError: null,
        buildStatus: savedBundle?.buildStatus ?? prev.buildStatus,
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'OK', `Saved project to ./projects/${prev.project.slug}/`),
        ],
      }));
      return true;
    } catch (err) {
      const msg = (err as Error).message;
      set((prev) => ({
        saving: false,
        backendError: msg,
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'ERROR', `Failed to save project: ${msg}`),
        ],
      }));
      return false;
    }
  },

  buildProject: async (target) => {
    const s = get();
    const drcErrors = s.drcIssues.filter((i) => i.severity === 'error');
    if (drcErrors.length > 0) {
      set((prev) => ({
        consoleTab: 'problems',
        consoleCollapsed: false,
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole(
            'build',
            'ERROR',
            `Build blocked: resolve ${drcErrors.length} DRC error(s) first (Save is still allowed).`
          ),
        ],
      }));
      return null;
    }
    const buildTarget = target ?? s.editorMode;
    set({ isBuilding: true, consoleTab: 'build', consoleCollapsed: false });
    const saved = await get().saveProjectToServer();
    if (!saved) {
      set({ isBuilding: false });
      return null;
    }
    const currentSlug = get().project.slug;
    try {
      const resp = await fetch('/api/build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: currentSlug, target: buildTarget }),
      });
      const data = (await resp.json()) as BuildResult & { error?: string };
      set((prev) => ({
        isBuilding: false,
        buildStatus: data.buildStatus ?? prev.buildStatus,
      }));
      if (!resp.ok && !Array.isArray(data.logs)) {
        throw new Error(data.error || `Build failed (HTTP ${resp.status})`);
      }
      return data;
    } catch (err) {
      set((prev) => ({
        isBuilding: false,
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'ERROR', `Build request error: ${(err as Error).message}`),
        ],
      }));
      return null;
    }
  },

  deployProject: async () => {
    const s = get();
    const drcErrors = s.drcIssues.filter((i) => i.severity === 'error');
    if (drcErrors.length > 0) {
      set((prev) => ({
        consoleTab: 'problems',
        consoleCollapsed: false,
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'ERROR', `Flash blocked: resolve ${drcErrors.length} DRC error(s) first.`),
        ],
      }));
      return;
    }
    if (!s.buildStatus.hasArtifacts) {
      set((prev) => ({
        consoleTab: 'build',
        consoleCollapsed: false,
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'ERROR', 'Flash blocked: project has not been built yet. Run Build first.'),
        ],
      }));
      return;
    }
    if (s.dirty || s.buildStatus.isOutdated) {
      set((prev) => ({
        consoleTab: 'build',
        consoleCollapsed: false,
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'ERROR', 'Flash blocked: canvas or source changed since last build. Rebuild first.'),
        ],
      }));
      return;
    }
    if (!s.boardStatus.sshOk) {
      set((prev) => ({
        consoleTab: 'build',
        consoleCollapsed: false,
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'ERROR', 'Flash blocked: SSH is not connected to Milk-V Duo S.'),
        ],
      }));
      return;
    }
    set({ isDeploying: true, consoleTab: 'build', consoleCollapsed: false });
    try {
      const resp = await fetch('/api/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: s.project.slug,
          boardIp: s.project.boardIp,
          sshUser: s.project.sshUser,
          sshPort: s.project.sshPort,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { error?: string; logs?: ConsoleEntry[] };
      if (!resp.ok && !Array.isArray(data.logs)) {
        throw new Error(data.error || `Deploy failed (HTTP ${resp.status})`);
      }
      set({ isDeploying: false });
    } catch (err) {
      set((prev) => ({
        isDeploying: false,
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'ERROR', `Deploy error: ${(err as Error).message}`),
        ],
      }));
    }
  },

  applyBoardCheckResult: (data) =>
    set((prev) => {
      const status: BoardConnectionState['status'] = data.sshOk
        ? 'ready'
        : data.reachable
          ? 'needs_ssh'
          : 'offline';
      const next: BoardConnectionState = {
        status,
        reachable: Boolean(data.reachable),
        sshAvailable: data.sshAvailable ?? prev.boardStatus.sshAvailable,
        sshOk: Boolean(data.sshOk),
        latencyMs: data.latencyMs,
        sshError: data.sshError,
        remoteInfo: data.remoteInfo,
        hasLocalKey: data.hasLocalKey ?? prev.boardStatus.hasLocalKey,
        localPubKeyPath: data.localPubKeyPath ?? prev.boardStatus.localPubKeyPath,
        copyCommand: data.copyCommand ?? prev.boardStatus.copyCommand,
        hostOs: data.hostOs ?? prev.boardStatus.hostOs,
        checkedAt: data.checkedAt ?? new Date().toISOString(),
      };
      const prevConnected = lastKnownBoardConnected;
      const nextConnected = next.sshOk;
      lastKnownBoardConnected = nextConnected;
      if (prevConnected === null) {
        if (nextConnected) {
          playBoardConnectedSound();
        }
      } else if (!prevConnected && nextConnected) {
        playBoardConnectedSound();
      } else if (prevConnected && !nextConnected) {
        playBoardDisconnectedSound();
      }
      return {
        boardStatus: next,
        telemetry: {
          ...prev.telemetry,
          connected: next.sshOk,
        },
      };
    }),

  checkBoardStatus: async (override) => {
    const seq = ++boardCheckSeq;
    const s = get();
    const boardIp = override?.boardIp ?? s.project.boardIp;
    const sshUser = override?.sshUser ?? s.project.sshUser;
    const sshPort = override?.sshPort ?? s.project.sshPort;

    set((prev) => ({
      boardStatus: {
        ...prev.boardStatus,
        status: 'checking',
      },
    }));

    try {
      const resp = await fetch('/api/board/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ boardIp, sshUser, sshPort }),
      });
      const data = (await resp.json().catch(() => ({}))) as BoardCheckApiResponse & { error?: string };
      if (seq !== boardCheckSeq) return null;
      if (!resp.ok) {
        const fallback: BoardCheckApiResponse = {
          reachable: false,
          sshOk: false,
          sshError: data.error || `HTTP ${resp.status}`,
        };
        get().applyBoardCheckResult(fallback);
        return get().boardStatus;
      }
      get().applyBoardCheckResult(data);
      return get().boardStatus;
    } catch (err) {
      if (seq !== boardCheckSeq) return null;
      get().applyBoardCheckResult({
        reachable: false,
        sshOk: false,
        sshError: (err as Error).message,
      });
      return get().boardStatus;
    }
  },

  refreshToolchains: async () => {
    try {
      const resp = await fetch('/api/toolchains?refresh=1');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as { toolchains: TelemetryData['toolchains'] };
      set((prev) => ({
        telemetry: { ...prev.telemetry, toolchains: data.toolchains },
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole(
            'build',
            'INFO',
            `Toolchains scanned: bigCoreGcc=${data.toolchains.bigCoreGcc}, littleCoreGcc=${data.toolchains.littleCoreGcc}, sdcc=${data.toolchains.sdcc}, ssh=${data.toolchains.ssh}, scp=${data.toolchains.scp}, ffprobe=${data.toolchains.ffprobe}`
          ),
        ],
      }));
    } catch (err) {
      set((prev) => ({
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'ERROR', `Toolchain scan failed: ${(err as Error).message}`),
        ],
      }));
    }
  },

  pushConsoleLog: (entry) =>
    set((s) => ({
      consoleLogs: [...s.consoleLogs.slice(-399), entry],
    })),

  clearConsoleLogs: () =>
    set((s) => {
      if (s.consoleTab === 'problems') return s;
      return {
        consoleLogs: s.consoleLogs.filter((l) =>
          s.consoleTab === 'build' ? l.channel !== 'build' : l.channel !== 'uart'
        ),
      };
    }),

  updateTelemetry: (patch) =>
    set((s) => ({
      telemetry: { ...s.telemetry, ...patch },
    })),

  setLiveDetections: (pkt) => set({ liveDetections: pkt }),

  setOsdDesignerOpen: (open) => set({ osdDesignerOpen: open }),

  sendLiveConfig: async (patch) => {
    try {
      const resp = await fetch('/api/board/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        connected?: boolean;
        error?: string;
      };
      if (!resp.ok) {
        return { ok: false, error: data.error || `HTTP ${resp.status}` };
      }
      return { ok: Boolean(data.ok), connected: Boolean(data.connected) };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  },

  connectMqttBridge: async (port = 1883) => {
    const s = get();
    try {
      const resp = await fetch('/api/board/mqtt/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ boardIp: s.project.boardIp, port }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      set((prev) => ({
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'INFO', `Connecting MQTT bridge to ${prev.project.boardIp}:${port}...`),
        ],
      }));
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  },

  installRunnerService: async () => {
    const s = get();
    set({ runnerBusy: 'install', consoleTab: 'build', consoleCollapsed: false });
    try {
      const resp = await fetch('/api/board/runner/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardIp: s.project.boardIp,
          sshUser: s.project.sshUser,
          sshPort: s.project.sshPort,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      set({ runnerBusy: null });
      if (!resp.ok || !data.ok) {
        return { ok: false, error: data.error || `HTTP ${resp.status}` };
      }
      set((prev) => ({
        telemetry: { ...prev.telemetry, runnerInstalled: true },
      }));
      return { ok: true };
    } catch (err) {
      const msg = (err as Error).message;
      set((prev) => ({
        runnerBusy: null,
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'ERROR', `Install runner error: ${msg}`),
        ],
      }));
      return { ok: false, error: msg };
    }
  },

  controlApp: async (action) => {
    const s = get();
    set({ runnerBusy: action });
    try {
      const resp = await fetch('/api/board/app/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardIp: s.project.boardIp,
          sshUser: s.project.sshUser,
          sshPort: s.project.sshPort,
          action,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: { app_running?: boolean; app_pid?: number };
        error?: string;
      };
      set({ runnerBusy: null });
      if (!resp.ok || !data.ok) {
        return { ok: false, error: data.error || `HTTP ${resp.status}` };
      }
      set((prev) => ({
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole(
            'build',
            'INFO',
            `Board app ${action}: running=${Boolean(data.status?.app_running)}, pid=${Number(data.status?.app_pid ?? 0)}`
          ),
        ],
      }));
      return { ok: true, status: data.status };
    } catch (err) {
      set({ runnerBusy: null });
      return { ok: false, error: (err as Error).message };
    }
  },

  rebootBoard: async () => {
    const s = get();
    set({ runnerBusy: 'reboot', consoleTab: 'build', consoleCollapsed: false });
    try {
      const resp = await fetch('/api/board/reboot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardIp: s.project.boardIp,
          sshUser: s.project.sshUser,
          sshPort: s.project.sshPort,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        set({ runnerBusy: null });
        return { ok: false, error: data.error || `HTTP ${resp.status}` };
      }

      set((prev) => ({
        runnerBusy: null,
        boardStatus: {
          ...prev.boardStatus,
          status: 'checking',
          reachable: false,
          sshOk: false,
          sshError: 'Rebooting board...',
        },
        telemetry: { ...prev.telemetry, appRunning: false, appPid: 0 },
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole(
            'build',
            'WARN',
            `Board ${prev.project.boardIp} is rebooting — polling SSH until back online...`
          ),
        ],
      }));

      // Poll up to ~45s for the Milk-V Duo S to finish rebooting
      let attempt = 0;
      const maxAttempts = 15;
      const pollTimer = window.setInterval(async () => {
        attempt += 1;
        const cur = get();
        if (attempt === 1) return; // give board a few seconds to actually go down
        const res = await cur.checkBoardStatus({
          boardIp: cur.project.boardIp,
          sshUser: cur.project.sshUser,
          sshPort: cur.project.sshPort,
        });
        if (res?.sshOk) {
          window.clearInterval(pollTimer);
          set((prev) => ({
            consoleLogs: [
              ...prev.consoleLogs.slice(-399),
              makeConsole(
                'build',
                'OK',
                `Milk-V Duo S (${prev.project.boardIp}) is back online after reboot!`
              ),
            ],
          }));
          void get().connectMqttBridge(1883);
        } else if (attempt >= maxAttempts) {
          window.clearInterval(pollTimer);
          set((prev) => ({
            consoleLogs: [
              ...prev.consoleLogs.slice(-399),
              makeConsole(
                'build',
                'WARN',
                'Board did not respond within 45s after reboot — check USB/network and click Check SSH.'
              ),
            ],
          }));
        }
      }, 3000);

      return { ok: true };
    } catch (err) {
      set({ runnerBusy: null });
      return { ok: false, error: (err as Error).message };
    }
  },

  fetchBoardLogs: async (source, lines = 120) => {
    const s = get();
    try {
      const resp = await fetch('/api/board/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardIp: s.project.boardIp,
          sshUser: s.project.sshUser,
          sshPort: s.project.sshPort,
          source,
          lines,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        source?: string;
        output?: string;
        fetchedAt?: string;
        summary?: {
          appRunning: boolean;
          appPid: number;
          appState: string;
          mqttRunning: boolean;
          mqttPid: number;
          rtspListening: boolean;
          mqttListening: boolean;
          uptime: string;
          memInfo: string;
        };
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        return {
          ok: false,
          source,
          output: data.output || '',
          error: data.error || `HTTP ${resp.status}`,
        };
      }
      return {
        ok: true,
        source: data.source || source,
        output: data.output || '',
        fetchedAt: data.fetchedAt,
        summary: data.summary,
      };
    } catch (err) {
      return { ok: false, source, output: '', error: (err as Error).message };
    }
  },

  fetchRemoteModels: async () => {
    const s = get();
    set({ remoteModelsStatus: 'loading', remoteModelsError: null });
    try {
      const resp = await fetch('/api/board/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardIp: s.project.boardIp,
          sshUser: s.project.sshUser,
          sshPort: s.project.sshPort,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        models?: Array<{ name: string; sizeBytes: number; path: string }>;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        set({
          remoteModelsStatus: 'error',
          remoteModelsError: data.error || `HTTP ${resp.status}`,
        });
        return;
      }
      const nextRemote = Array.isArray(data.models) ? data.models : [];
      set((prev) => {
        const mergedMap = new Map(prev.remoteModels.filter((m) => !m.path.startsWith('/mnt/data/models/')).map((m) => [m.path, m]));
        for (const m of nextRemote) mergedMap.set(m.path, m);
        const mergedRemote = Array.from(mergedMap.values()).sort((a, b) => a.path.localeCompare(b.path));
        const drc = runDrc(prev.nodes, prev.edges, {
          models: prev.models,
          remoteModels: mergedRemote,
          remoteModelsStatus: 'ok',
        });
        return {
          remoteModels: mergedRemote,
          remoteModelsStatus: 'ok',
          remoteModelsError: null,
          drcIssues: drc.issues,
          ionBudget: drc.ion,
          pinAllocations: drc.pinAllocations,
        };
      });
    } catch (err) {
      set({
        remoteModelsStatus: 'error',
        remoteModelsError: (err as Error).message,
      });
    }
  },

  registerRemoteModel: (entry) =>
    set((prev) => {
      const mergedMap = new Map(prev.remoteModels.map((m) => [m.path, m]));
      mergedMap.set(entry.path, entry);
      const mergedRemote = Array.from(mergedMap.values()).sort((a, b) => a.path.localeCompare(b.path));
      const drc = runDrc(prev.nodes, prev.edges, {
        models: prev.models,
        remoteModels: mergedRemote,
        remoteModelsStatus: 'ok',
      });
      return {
        remoteModels: mergedRemote,
        remoteModelsStatus: 'ok',
        remoteModelsError: null,
        drcIssues: drc.issues,
        ionBudget: drc.ion,
        pinAllocations: drc.pinAllocations,
      };
    }),

  updateBoardSettings: (patch) =>
    set((s) => {
      const targetChanged =
        (patch.boardIp !== undefined && patch.boardIp !== s.project.boardIp) ||
        (patch.sshUser !== undefined && patch.sshUser !== s.project.sshUser) ||
        (patch.sshPort !== undefined && patch.sshPort !== s.project.sshPort);
      const nextRemote = targetChanged ? [] : s.remoteModels;
      const nextRemoteStatus = targetChanged ? ('idle' as const) : s.remoteModelsStatus;
      const drc = targetChanged
        ? runDrc(s.nodes, s.edges, {
            models: s.models,
            remoteModels: nextRemote,
            remoteModelsStatus: nextRemoteStatus,
          })
        : null;
      return {
        project: { ...s.project, ...patch },
        remoteModels: nextRemote,
        remoteModelsStatus: nextRemoteStatus,
        ...(drc
          ? {
              drcIssues: drc.issues,
              ionBudget: drc.ion,
              pinAllocations: drc.pinAllocations,
            }
          : {}),
        boardStatus: targetChanged
          ? {
              ...s.boardStatus,
              status: 'unknown',
              reachable: false,
              sshOk: false,
              latencyMs: undefined,
              sshError: undefined,
              remoteInfo: undefined,
              checkedAt: null,
            }
          : s.boardStatus,
        telemetry: {
          ...s.telemetry,
          boardIp: patch.boardIp ?? s.telemetry.boardIp,
          connected: targetChanged ? false : s.telemetry.connected,
        },
        dirty: true,
      };
    }),

  uploadModelBinary: async (file, inputSize, quantization) => {
    const s = get();
    try {
      const contentBase64 = await fileToBase64(file);
      const resp = await fetch(`/api/projects/${encodeURIComponent(s.project.slug)}/models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: file.name,
          contentBase64,
          inputSize,
          quantization,
        }),
      });
      const data = (await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }))) as {
        models?: ProjectBundle['models'];
        ptConvert?: { ok: boolean; outputFile?: string; error?: string };
        error?: string;
      };
      if (!resp.ok || !data.models) {
        throw new Error(data.error || 'Model upload failed');
      }
      set((prev) => {
        const drc = runDrc(prev.nodes, prev.edges, {
          models: data.models!,
          remoteModels: prev.remoteModels,
          remoteModelsStatus: prev.remoteModelsStatus,
        });
        return {
          models: data.models!,
          drcIssues: drc.issues,
          ionBudget: drc.ion,
          pinAllocations: drc.pinAllocations,
          consoleLogs: [
            ...prev.consoleLogs.slice(-399),
            makeConsole('build', 'OK', `Uploaded real model ${file.name} (${file.size} bytes) to ./projects/${prev.project.slug}/models/`),
          ],
        };
      });
      return { ok: true, models: data.models!, ptConvert: data.ptConvert };
    } catch (err) {
      const msg = (err as Error).message;
      set((prev) => ({
        consoleLogs: [
          ...prev.consoleLogs.slice(-399),
          makeConsole('build', 'ERROR', `Model upload failed: ${msg}`),
        ],
      }));
      return { ok: false, error: msg };
    }
  },

  setModels: (models) =>
    set((prev) => {
      const drc = runDrc(prev.nodes, prev.edges, {
        models,
        remoteModels: prev.remoteModels,
        remoteModelsStatus: prev.remoteModelsStatus,
      });
      return {
        models,
        drcIssues: drc.issues,
        ionBudget: drc.ion,
        pinAllocations: drc.pinAllocations,
      };
    }),

  deleteModel: async (name) => {
    const s = get();
    try {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(s.project.slug)}/models/${encodeURIComponent(name)}`,
        { method: 'DELETE' }
      );
      const data = (await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }))) as {
        models?: ProjectBundle['models'];
        error?: string;
      };
      if (!resp.ok || !data.models) {
        throw new Error(data.error || 'Delete failed');
      }
      set((prev) => {
        const drc = runDrc(prev.nodes, prev.edges, {
          models: data.models!,
          remoteModels: prev.remoteModels,
          remoteModelsStatus: prev.remoteModelsStatus,
        });
        return {
          models: data.models!,
          drcIssues: drc.issues,
          ionBudget: drc.ion,
          pinAllocations: drc.pinAllocations,
          consoleLogs: [
            ...prev.consoleLogs.slice(-399),
            makeConsole('build', 'INFO', `Deleted model ${name} from ./projects/${prev.project.slug}/models/`),
          ],
        };
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  },
}));
