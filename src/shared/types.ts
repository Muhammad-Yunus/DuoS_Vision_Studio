export type CoreDomain = 'big_core' | 'little_core' | 'mcu_8051' | 'shared';

export type EditorMode = 'big_core' | 'little_core' | 'mcu_8051';

export type ViewMode = 'graph' | 'split' | 'code' | 'train_ml';

export type SignalBusType =
  | 'MIPI_RAW'
  | 'VI_FRAME'
  | 'ISP_YUV'
  | 'VPSS_CHN'
  | 'TPU_TENSOR'
  | 'BBOX_DATA'
  | 'EVENT_DATA'
  | 'BITSTREAM'
  | 'IPC_MSG'
  | 'RTOS_SYNC'
  | 'AUDIO_PCM'
  | 'HW_SIGNAL'
  | 'IRQ';

export type TransferMode = 'HW_BIND' | 'DMA_PULL' | 'IPC_QUEUE' | 'BUS_WIRE';

export interface NodePort {
  id: string;
  label: string;
  direction: 'input' | 'output';
  busType: SignalBusType;
  transferHint?: TransferMode;
  description?: string;
  /** When set (config key name), the port is only present if that config key is truthy. */
  when?: string;
}

export type NodeCategoryId =
  | 'video_pipeline'
  | 'tpu_ai'
  | 'multicore_ipc'
  | 'peripherals';

export type SchematicSymbolId =
  | 'camera'
  | 'vi'
  | 'isp'
  | 'vpss'
  | 'osd'
  | 'venc'
  | 'rtsp'
  | 'mjpeg'
  | 'storage'
  | 'mqtt'
  | 'webui'
  | 'tpu'
  | 'yolo'
  | 'scrfd'
  | 'nms'
  | 'tracker'
  | 'counter'
  | 'custom_fn'
  | 'ipc'
  | 'freertos'
  | 'rtos_sync'
  | 'mcu8051'
  | 'gpio'
  | 'pwm'
  | 'i2c'
  | 'spi'
  | 'uart'
  | 'adc'
  | 'i2s';

export interface IpcField {
  name: string;
  type: 'uint8_t' | 'uint16_t' | 'uint32_t' | 'int32_t' | 'float' | 'bool';
  comment?: string;
}

export interface CustomPortSpec {
  id: string;
  name: string;
  dataType:
    | 'int32_t'
    | 'uint32_t'
    | 'float'
    | 'double'
    | 'bool'
    | 'const char*'
    | 'int32_t[]'
    | 'float[]'
    | 'bbox_t*'
    | 'json_str'
    | 'macro';
}

export interface CountLineConfig {
  orientation: 'horizontal' | 'vertical' | 'custom';
  x1: number; // normalized 0..1
  y1: number;
  x2: number;
  y2: number;
  direction: 'left_to_right' | 'right_to_left' | 'both';
  label?: string;
}

export interface CountZonePoint {
  x: number; // normalized 0..1
  y: number;
}

export type WebUiWidgetType =
  | 'header'
  | 'mjpeg_stream'
  | 'counter_stats'
  | 'nms_controls'
  | 'snapshot_btn'
  | 'stream_control';

export interface WebUiWidget {
  id: string;
  type: WebUiWidgetType;
  title: string;
  colSpan: 1 | 2 | 3;
  text?: string;
  sourceNodeId?: string;
}

export interface WebUiDashboardVariant {
  id: string;
  projectSlug: string;
  name: string;
  widgets: WebUiWidget[];
  updatedAt: string;
}

export interface NodeConfig {
  // Common
  description?: string;
  customCode?: string;
  // Video / ISP / VPSS / VENC / RTSP / MJPEG / Storage
  sensor?: string;
  resolution?: string;
  fps?: number;
  pixelFormat?: string;
  rawFormat?: 'RAW10' | 'RAW12';
  viDevId?: number;
  viChnId?: number;
  mirror?: boolean;
  flip?: boolean;
  ispWdrMode?: 'NONE' | '2F_HDR';
  enable3A?: boolean;
  enable3DNR?: boolean;
  enableDehaze?: boolean;
  chn0Resolution?: string;
  chn0Format?: string;
  chn1Resolution?: string;
  chn1Format?: string;
  chn2Enabled?: boolean;
  chn2Resolution?: string;
  chn2Format?: string;
  codec?: 'H.264' | 'H.265' | 'MJPEG';
  rcMode?: 'CBR' | 'VBR' | 'AVBR';
  bitrateKbps?: number;
  gop?: number;
  rtspPort?: number;
  rtspPath?: string;
  maxClients?: number;
  streamProtocol?: 'MJPEG' | 'WebRTC' | 'BOTH';
  mjpegQuality?: number;
  mjpegFps?: number;
  recordMode?: 'SNAPSHOT' | 'VIDEO' | 'BOTH';
  recordDir?: string;
  recordTrigger?: 'CONTINUOUS' | 'ON_DETECTION' | 'INTERVAL';
  recordIntervalSec?: number;
  recordDurationSec?: number;
  maxFiles?: number;
  showBbox?: boolean;
  showFpsHud?: boolean;
  drawBoxes?: boolean;
  drawLabels?: boolean;
  drawFps?: boolean;
  osdPosition?: 'TOP_LEFT' | 'TOP_RIGHT' | 'BOTTOM_LEFT' | 'BOTTOM_RIGHT';
  osdFontSize?: number;
  osdMode?: 'direct_yuv' | 'mqtt_only';
  osdLayers?: OsdLayer[];
  mqttEnabled?: boolean;
  mqttHost?: string;
  mqttPort?: number;
  mqttTopic?: string;
  mqttQos?: 0 | 1;
  mqttIncludeRawJson?: boolean;
  // TPU / AI / Counter / Custom Function
  modelPath?: string;
  quantization?: 'INT8' | 'BF16' | 'FP16';
  inputSize?: string;
  confidence?: number;
  iouThreshold?: number;
  maxDetections?: number;
  classAwareNms?: boolean;
  classes?: string;
  trackerType?: 'ByteTrack' | 'SORT' | 'IOU';
  maxMissedFrames?: number;
  minTrackHits?: number;
  countMode?: 'line' | 'zone' | 'both';
  countLine?: CountLineConfig;
  countZone?: CountZonePoint[];
  countClassFilter?: string;
  fnName?: string;
  fnInputs?: CustomPortSpec[];
  fnOutputs?: CustomPortSpec[];
  webUiLayoutId?: string;
  // IPC / FreeRTOS / 8051
  cmdId?: number;
  channelName?: string;
  structName?: string;
  structFields?: IpcField[];
  ipcTimeoutMs?: number;
  ipcBlocking?: boolean;
  priority?: number;
  stackSize?: number;
  periodMs?: number;
  queueDepth?: number;
  itemType?: string;
  semType?: 'BINARY' | 'COUNTING';
  semMaxCount?: number;
  timerAutoReload?: boolean;
  isrEdge?: 'RISING' | 'FALLING' | 'BOTH';
  loopHz?: number;
  mcuMode?: 'HEARTBEAT' | 'LOW_POWER_WAKE' | 'POLL_IO' | 'CUSTOM';
  mcuCodeLang?: 'c' | 'asm51';
  wakePin?: string;
  // Peripherals
  pinId?: string;
  pinFunc?: string;
  pullMode?: 'NONE' | 'UP' | 'DOWN';
  direction?: 'OUT' | 'IN';
  defaultState?: 0 | 1;
  activeLevel?: 'HIGH' | 'LOW';
  pwmFreqHz?: number;
  pwmDutyPct?: number;
  pwmPolarity?: 'NORMAL' | 'INVERTED';
  i2cBus?: string;
  i2cAddr?: string;
  i2cSpeedHz?: number;
  spiBus?: string;
  spiClockHz?: number;
  spiMode?: 0 | 1 | 2 | 3;
  spiBitsPerWord?: 8 | 16;
  uartDev?: string;
  baudRate?: number;
  uartDataBits?: 7 | 8;
  uartParity?: 'NONE' | 'EVEN' | 'ODD';
  uartStopBits?: 1 | 2;
  adcChannel?: string;
  sampleRateHz?: number;
  adcVrefMv?: number;
  adcResolutionBits?: 12;
  i2sSampleRate?: 8000 | 16000 | 32000 | 44100 | 48000;
  i2sBitDepth?: 16 | 24 | 32;
  i2sChannels?: 1 | 2;
  i2sDirection?: 'TX' | 'RX' | 'DUPLEX';
  [key: string]: unknown;
}

export interface StudioNodeData extends Record<string, unknown> {
  typeId: string;
  instanceName: string;
  title: string;
  category: NodeCategoryId;
  domain: CoreDomain;
  headerBg: string;
  headerText: string;
  borderColor?: string;
  bodyTint: string;
  symbol: SchematicSymbolId;
  inputs: NodePort[];
  outputs: NodePort[];
  config: NodeConfig;
  ionMb: number;
  summaryLines?: string[];
  isGhost?: boolean;
}

export interface StudioEdgeData extends Record<string, unknown> {
  busType: SignalBusType;
  transferMode: TransferMode;
  label?: string;
  hasWarning?: boolean;
  hasError?: boolean;
  drcMessage?: string;
}

export interface StudioNode {
  id: string;
  type: 'schematic';
  position: { x: number; y: number };
  data: StudioNodeData;
}

export interface StudioEdge {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  type: 'manhattan';
  data: StudioEdgeData;
}

export type PinCategory = 'gpio' | 'comm' | 'adc' | 'system' | 'power';

export interface PinDefinition {
  id: string; // e.g., 'J3-1'
  header: 'J3' | 'J4';
  pinNumber: number; // 1..26 for J3, 27..52 for J4
  name: string;
  defaultFunc: string;
  category: PinCategory;
  voltage?: string;
  altFunctions: string[];
  reserved?: boolean;
  reservedReason?: string;
  physicalCol: number; // Visual column on board photo overlay
  physicalRow: 0 | 1; // 0 = outer edge, 1 = inner edge
}

export interface PinAllocation {
  pinId: string;
  nodeId: string;
  instanceName: string;
  func: string;
  category: PinCategory;
}

export type DrcSeverity = 'error' | 'warning' | 'info';

export interface DrcIssue {
  id: string;
  severity: DrcSeverity;
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
  pinId?: string;
}

export interface IonBreakdownItem {
  nodeId: string;
  instanceName: string;
  typeId: string;
  mb: number;
  detail: string;
}

export interface IonBudget {
  usedMb: number;
  totalMb: number;
  percentage: number;
  status: 'ok' | 'warning' | 'overflow';
  breakdown: IonBreakdownItem[];
}

export interface ProjectMetadata {
  slug: string;
  name: string;
  description: string;
  targetOs: string;
  board: string;
  soc: string;
  activeMode: EditorMode;
  boardIp: string;
  sshUser: string;
  sshPort: number;
  baudRate: number;
  updatedAt: string;
}

export interface ProjectBundle {
  project: ProjectMetadata;
  graph: {
    nodes: StudioNode[];
    edges: StudioEdge[];
    viewport?: { x: number; y: number; zoom: number };
  };
  pinmux: {
    allocations: Record<string, PinAllocation[]>;
  };
  resources: IonBudget;
  files: Record<string, string>;
  models: Array<{
    name: string;
    sizeBytes: number;
    inputSize: string;
    quantization: string;
    uploadedAt: string;
    sha256?: string;
    existsOnDisk?: boolean;
    onnxInfo?: OnnxAnalysis;
  }>;
  buildStatus?: BuildStatusInfo;
}

export interface BuildArtifactInfo {
  name: string;
  path: string;
  sizeBytes: number;
  mtime: string;
}

export interface BuildStatusInfo {
  hasArtifacts: boolean;
  artifacts: BuildArtifactInfo[];
  lastBuiltAt?: string;
  lastTarget?: EditorMode | 'all';
  lastSuccess?: boolean;
  lastDurationMs?: number;
  buildFingerprint?: string;
  isOutdated?: boolean;
}

export interface OnnxAnalysis {
  valid: boolean;
  irVersion: number;
  opsetVersion: number;
  producerName?: string;
  producerVersion?: string;
  inputName?: string;
  inputShape?: number[];
  inputSize?: string;
  outputNames?: string[];
  needsDowngrade: boolean;
  downgradeReasons: string[];
  error?: string;
}

export interface CalibImageInfo {
  name: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface TpuMlirEnvStatus {
  ready: boolean;
  execBackend: 'native-linux' | 'wsl2' | 'native-win32';
  wslDistro: string;
  tpuEnvDir: string;
  hasUv: boolean;
  hasVenv: boolean;
  hasTransform: boolean;
  hasCalib: boolean;
  hasDeploy: boolean;
  tpuMlirVersion?: string;
  onnxVersion?: string;
  hasTorch: boolean;
  torchVersion?: string;
  error?: string;
  checkedAt: string;
}

export interface MlirAlignmentIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
}

export interface MlirWorkState {
  activeModel?: string;
  downgradedModel?: string;
  transform?: {
    ok: boolean;
    modelName: string;
    sourceOnnx: string;
    mlirFile: string;
    mlirSizeBytes: number;
    inputShapes: string;
    mean: string;
    scale: string;
    pixelFormat: 'rgb' | 'bgr';
    keepAspectRatio: boolean;
    outputNames: string;
    completedAt: string;
  };
  calibration?: {
    ok: boolean;
    skipped?: boolean;
    tableFile: string;
    tableLines: number;
    inputNum: number;
    completedAt: string;
  };
  deploy?: {
    ok: boolean;
    quantize: 'INT8' | 'F16' | 'BF16';
    quantInput: boolean;
    customizationFormat: 'RGB_PLANAR' | 'BGR_PLANAR' | 'RGB_PACKED' | 'BGR_PACKED';
    fusePreprocess: boolean;
    alignedInput: boolean;
    outputModel: string;
    sizeBytes: number;
    completedAt: string;
  };
  boardDeploy?: {
    ok: boolean;
    modelName: string;
    boardIp: string;
    remotePath: string;
    remoteSizeBytes?: number;
    completedAt: string;
  };
  ptConvert?: {
    ok: boolean;
    sourcePt: string;
    outputOnnx: string;
    opsetDowngraded: boolean;
    completedAt: string;
  };
}

export interface ConsoleEntry {
  id: string;
  timestamp: string;
  channel: 'build' | 'uart' | 'system';
  level: 'INFO' | 'CMD' | 'OK' | 'WARN' | 'ERROR' | 'RX' | 'TX';
  text: string;
}

export type OsdLayerType = 'boxes' | 'keypoints' | 'text' | 'rect' | 'circle' | 'line' | 'fps';
export type OsdBoxStyle = 'rect' | 'brackets' | 'filled';
export type OsdHudPosition = 'TOP_LEFT' | 'TOP_RIGHT' | 'BOTTOM_LEFT' | 'BOTTOM_RIGHT' | 'CUSTOM';
export type OsdRuleField = 'label' | 'score' | 'w' | 'h' | 'x' | 'y';
export type OsdRuleOp = '=' | '!=' | '>' | '<' | '>=' | '<=' | 'contains';
export type OsdRuleTarget = 'both' | 'box' | 'text' | 'text_bg' | 'box_text_bg';

export interface OsdRule {
  id: string;
  field: OsdRuleField;
  op: OsdRuleOp;
  value: string;
  target: OsdRuleTarget;
  color: string;
}

export interface OsdLayer {
  id: string;
  name: string;
  type: OsdLayerType;
  visible: boolean;
  color: string;
  thickness: number; // 1..20
  fontSize: number; // 1..10 integer scale
  boxStyle?: OsdBoxStyle;
  hudPosition?: OsdHudPosition;
  showLabel?: boolean;
  labelExpr?: string; // e.g. "{label} {score_pct}%"
  showLabelBg?: boolean;
  labelBgColor?: string;
  labelOffsetX?: number; // px offset relative to detected box x1 (-500..500)
  labelOffsetY?: number; // px offset relative to default label y (-500..500)
  labelWidthMode?: 'fit' | 'match_box'; // fit text width or min = detected box width
  labelPadX?: number; // horizontal label padding in px (0..100)
  labelPadY?: number; // vertical label padding in px (0..100)
  text?: string;
  x?: number; // normalized 0..1000 or canvas pixel coordinates in 1920x1080 space
  y?: number;
  w?: number;
  h?: number;
  x2?: number;
  y2?: number;
  rules?: OsdRule[];
}

export interface LiveDetectionBox {
  id?: number;
  label: string;
  score: number;
  x: number;
  y: number;
  w: number;
  h: number;
  kps?: Array<{ x: number; y: number }>;
}

export interface LiveDetectionsPacket {
  ts: number;
  frame: number;
  model: string;
  fps: number;
  srcW: number;
  srcH: number;
  boxes: LiveDetectionBox[];
}

export interface TelemetryData {
  connected: boolean;
  boardIp: string;
  cpuBigCorePct: number;
  tpuPct: number;
  freertosPct: number;
  fps: number;
  inferenceMs: number;
  tempC: number;
  ionUsedMb: number;
  ionTotalMb: number;
  memUsedMb?: number;
  memTotalMb?: number;
  uptimeSec?: number;
  load1m?: number;
  appRunning?: boolean;
  appPid?: number;
  mqttConnected?: boolean;
  runnerInstalled?: boolean;
  detectionsCount?: number;
  lastTelemetryAt?: string;
  mailboxOk?: boolean;
  liveConf?: number;
  liveIou?: number;
  liveOsdMode?: 'direct_yuv' | 'mqtt_only';
  toolchains: {
    bigCoreGcc: boolean;
    littleCoreGcc: boolean;
    sdcc: boolean;
    ssh: boolean;
    scp: boolean;
    ffprobe: boolean;
    execBackend?: 'native-linux' | 'wsl2' | 'native-win32';
    wslDistro?: string;
    sdkDir?: string;
  };
}

export interface BuildResult {
  success: boolean;
  mode: 'real' | 'check_failed';
  target: EditorMode | 'all';
  artifacts: Array<{ name: string; path: string; sizeBytes: number }>;
  durationMs: number;
  logs: ConsoleEntry[];
  error?: string;
  buildStatus?: BuildStatusInfo;
}

export type PresetLevel = 'simple' | 'intermediate' | 'advance';

export interface PresetDefinition {
  id: string;
  name: string;
  level: PresetLevel;
  category?: string;
  description: string;
  nodes: StudioNode[];
  edges: StudioEdge[];
}
