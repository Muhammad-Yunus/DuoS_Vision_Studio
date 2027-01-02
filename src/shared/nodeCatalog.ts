import {
  CoreDomain,
  NodeCategoryId,
  NodeConfig,
  NodePort,
  SchematicSymbolId,
  SignalBusType,
  StudioNode,
} from './types.ts';

export const OV5647_SENSOR_CFG_DEFAULTS = {
  busId: 2,
  i2cAddr: '0x24',
  mipiDev: 0,
  laneId: '5, 3, 4, -1, -1',
  pnSwap: '0, 0, 0, 0, 0',
} as const;

export const VPSS_PORT_ID_MIGRATION: Record<string, string> = {
  chn0_rgb: 'chn0',
  chn1_nv21: 'chn1',
  chn2_nv21: 'chn2',
};

export function resolveNodePorts(node: StudioNode): { inputs: NodePort[]; outputs: NodePort[] } {
  const cfg = node.data.config as Record<string, unknown>;
  const filter = (ports: NodePort[]) =>
    ports.filter((p) => !p.when || Boolean(cfg[p.when]));
  return {
    inputs: filter(node.data.inputs),
    outputs: filter(node.data.outputs),
  };
}

export const BUS_STYLE_META: Record<
  SignalBusType,
  {
    color: string;
    strokeWidth: number;
    dashArray?: string;
    label: string;
    description: string;
  }
> = {
  MIPI_RAW: {
    color: '#4F46E5',
    strokeWidth: 2.5,
    label: 'MIPI_RAW',
    description: '2-lane MIPI-CSI raw Bayer sensor bus (OV5647 → VI)',
  },
  VI_FRAME: {
    color: '#3B82F6',
    strokeWidth: 2.5,
    label: 'VI_FRAME',
    description: 'Zero-copy hardware-bound video frame (VI → ISP)',
  },
  ISP_YUV: {
    color: '#2563EB',
    strokeWidth: 2.5,
    label: 'ISP_YUV',
    description: 'Hardware-bound processed YUV420/NV21 stream (ISP → VPSS)',
  },
  VPSS_CHN: {
    color: '#2563EB',
    strokeWidth: 2.25,
    label: 'VPSS_CHN',
    description: 'Scaled VPSS output channel (RGB888 / NV21)',
  },
  TPU_TENSOR: {
    color: '#9333EA',
    strokeWidth: 2,
    label: 'TPU_TENSOR',
    description: 'INT8/BF16 quantized inference tensor output',
  },
  BBOX_DATA: {
    color: '#C026D3',
    strokeWidth: 2,
    label: 'BBOX_DATA',
    description: 'Filtered bounding box / tracker target struct array',
  },
  BITSTREAM: {
    color: '#EA580C',
    strokeWidth: 2.5,
    label: 'BITSTREAM',
    description: 'Encoded H.264 / H.265 / MJPEG NAL unit stream',
  },
  IPC_MSG: {
    color: '#D97706',
    strokeWidth: 2,
    dashArray: '5 3',
    label: 'IPC_MSG',
    description: 'Mailbox CMDQU inter-core message (/dev/cvi-rtos-cmdqu)',
  },
  HW_SIGNAL: {
    color: '#16A34A',
    strokeWidth: 1.75,
    label: 'HW_SIGNAL',
    description: 'Single peripheral control line (GPIO/PWM/I2C/SPI/UART)',
  },
  IRQ: {
    color: '#DC2626',
    strokeWidth: 1.75,
    dashArray: '3 3',
    label: 'IRQ',
    description: 'Hardware interrupt / wakeup trigger line',
  },
  EVENT_DATA: {
    color: '#0891B2',
    strokeWidth: 2,
    dashArray: '4 2',
    label: 'EVENT_DATA',
    description: 'Structured JSON/counter/telemetry event stream',
  },
  RTOS_SYNC: {
    color: '#059669',
    strokeWidth: 1.75,
    dashArray: '4 3',
    label: 'RTOS_SYNC',
    description: 'FreeRTOS synchronization handle (Mutex / Semaphore / Queue / Timer)',
  },
  AUDIO_PCM: {
    color: '#7C3AED',
    strokeWidth: 2,
    label: 'AUDIO_PCM',
    description: 'I2S/PCM bidirectional digital audio sample bus',
  },
};

export interface NodeTemplate {
  typeId: string;
  title: string;
  prefix: string;
  category: NodeCategoryId;
  domain: CoreDomain;
  headerBg: string;
  headerText: string;
  borderColor: string;
  bodyTint: string;
  symbol: SchematicSymbolId;
  shortDesc: string;
  defaultIonMb: number;
  inputs: NodePort[];
  outputs: NodePort[];
  defaultConfig: NodeConfig;
}

export const NODE_CATEGORIES: Array<{
  id: NodeCategoryId;
  label: string;
  subtitle: string;
}> = [
  {
    id: 'video_pipeline',
    label: 'Video Pipeline',
    subtitle: 'Big Core — CVI/TDL SDK',
  },
  {
    id: 'tpu_ai',
    label: 'TPU / AI',
    subtitle: '0.5 TOPS @ INT8',
  },
  {
    id: 'multicore_ipc',
    label: 'Multi-Core & IPC',
    subtitle: 'C906 FreeRTOS / 8051',
  },
  {
    id: 'peripherals',
    label: 'Peripherals',
    subtitle: 'Mapped to J3 / J4',
  },
];

export const NODE_TEMPLATES: NodeTemplate[] = [
  // VIDEO PIPELINE (Big Core)
  {
    typeId: 'ov5647_cam',
    title: 'OV5647 Camera',
    prefix: 'Cam',
    category: 'video_pipeline',
    domain: 'big_core',
    headerBg: '#DBEAFE',
    headerText: '#1E3A8A',
    borderColor: '#6366F1',
    bodyTint: '#F8FAFF',
    symbol: 'camera',
    shortDesc: 'MIPI-CSI 2-lane image sensor',
    defaultIonMb: 12,
    inputs: [],
    outputs: [
      { id: 'mipi_out', label: 'Video Out', direction: 'output', busType: 'MIPI_RAW', transferHint: 'HW_BIND' },
    ],
    defaultConfig: {
      sensor: 'OV5647_MIPI_2M_30FPS_10BIT',
      resolution: '1920x1080',
      fps: 30,
      lanes: 2,
      pixelFormat: 'RAW_BAYER_10BIT',
    },
  },
  {
    typeId: 'vi_input',
    title: 'VI (Video Input)',
    prefix: 'VI',
    category: 'video_pipeline',
    domain: 'big_core',
    headerBg: '#DBEAFE',
    headerText: '#1E3A8A',
    borderColor: '#4F46E5',
    bodyTint: '#F8FAFF',
    symbol: 'vi',
    shortDesc: 'CSI receiver & raw DMA buffer',
    defaultIonMb: 28,
    inputs: [
      { id: 'mipi_in', label: 'Video In', direction: 'input', busType: 'MIPI_RAW' },
    ],
    outputs: [
      { id: 'vi_out', label: 'Out', direction: 'output', busType: 'VI_FRAME', transferHint: 'HW_BIND' },
    ],
    defaultConfig: {
      resolution: '1920x1080',
      fps: 30,
      pixelFormat: 'RAW_BAYER_10BIT',
    },
  },
  {
    typeId: 'isp_proc',
    title: 'ISP (Image Signal Proc)',
    prefix: 'ISP',
    category: 'video_pipeline',
    domain: 'big_core',
    headerBg: '#DBEAFE',
    headerText: '#1E3A8A',
    borderColor: '#3B82F6',
    bodyTint: '#F8FBFF',
    symbol: 'isp',
    shortDesc: '3A, 3DNR, Dehaze, 2F-HDR, LDC',
    defaultIonMb: 32,
    inputs: [
      { id: 'vi_in', label: 'In', direction: 'input', busType: 'VI_FRAME' },
    ],
    outputs: [
      { id: 'isp_out', label: 'Out', direction: 'output', busType: 'ISP_YUV', transferHint: 'HW_BIND' },
    ],
    defaultConfig: {
      resolution: '1920x1080',
      pixelFormat: 'NV21',
      enable3A: true,
      enable3DNR: true,
      enableDehaze: false,
      enableHDR: false,
    },
  },
  {
    typeId: 'vpss_proc',
    title: 'VPSS (Video Processing)',
    prefix: 'VPSS',
    category: 'video_pipeline',
    domain: 'big_core',
    headerBg: '#DBEAFE',
    headerText: '#1E3A8A',
    borderColor: '#2563EB',
    bodyTint: '#F8FBFF',
    symbol: 'vpss',
    shortDesc: 'Multi-channel crop / scale / CSC',
    defaultIonMb: 44,
    inputs: [
      { id: 'isp_in', label: 'In', direction: 'input', busType: 'ISP_YUV' },
    ],
    outputs: [
      { id: 'chn0', label: 'chn0', direction: 'output', busType: 'VPSS_CHN', transferHint: 'DMA_PULL' },
      { id: 'chn1', label: 'chn1', direction: 'output', busType: 'VPSS_CHN', transferHint: 'HW_BIND' },
      { id: 'chn2', label: 'chn2', direction: 'output', busType: 'VPSS_CHN', transferHint: 'DMA_PULL', when: 'chn2Enabled' },
    ],
    defaultConfig: {
      chn0Resolution: '640x640',
      chn0Format: 'RGB_888_PLANAR',
      chn1Resolution: '1920x1080',
      chn1Format: 'NV21',
      chn2Enabled: false,
    },
  },
  {
    typeId: 'osd_overlay',
    title: 'OSD / Draw Overlay',
    prefix: 'OSD',
    category: 'video_pipeline',
    domain: 'big_core',
    headerBg: '#FCE7F3',
    headerText: '#831843',
    borderColor: '#DB2777',
    bodyTint: '#FFF7FB',
    symbol: 'osd',
    shortDesc: 'CVI_RGN bounding box & HUD',
    defaultIonMb: 10,
    inputs: [
      { id: 'video_in', label: 'Video In', direction: 'input', busType: 'VPSS_CHN' },
      { id: 'overlay_in', label: 'Overlay In', direction: 'input', busType: 'BBOX_DATA' },
    ],
    outputs: [
      { id: 'video_out', label: 'Video Out', direction: 'output', busType: 'BITSTREAM', transferHint: 'HW_BIND' },
    ],
    defaultConfig: {
      drawBoxes: true,
      drawLabels: true,
      drawFps: true,
      pixelFormat: 'ARGB_1555',
    },
  },
  {
    typeId: 'venc_enc',
    title: 'VENC (H.264/H.265/JPEG/MJPEG)',
    prefix: 'VENC',
    category: 'video_pipeline',
    domain: 'big_core',
    headerBg: '#FFEDD5',
    headerText: '#7C2D12',
    borderColor: '#EA580C',
    bodyTint: '#FFFBF5',
    symbol: 'venc',
    shortDesc: 'Hardware video codec engine',
    defaultIonMb: 28,
    inputs: [
      { id: 'venc_in', label: 'In', direction: 'input', busType: 'BITSTREAM' },
    ],
    outputs: [
      { id: 'h264_out', label: 'H.264 Out', direction: 'output', busType: 'BITSTREAM', transferHint: 'HW_BIND' },
    ],
    defaultConfig: {
      codec: 'H.264',
      resolution: '1920x1080',
      fps: 30,
      bitrateKbps: 2048,
      gop: 30,
    },
  },
  {
    typeId: 'rtsp_server',
    title: 'RTSP Server',
    prefix: 'RTSP',
    category: 'video_pipeline',
    domain: 'big_core',
    headerBg: '#FFEDD5',
    headerText: '#7C2D12',
    borderColor: '#D97706',
    bodyTint: '#FFFDF7',
    symbol: 'rtsp',
    shortDesc: 'Low-latency network video stream',
    defaultIonMb: 8,
    inputs: [
      { id: 'stream_in', label: 'Stream In', direction: 'input', busType: 'BITSTREAM' },
    ],
    outputs: [],
    defaultConfig: {
      rtspPort: 554,
      rtspPath: '/live',
      maxClients: 4,
    },
  },
  {
    typeId: 'mjpeg_stream',
    title: 'MJPEG / WebRTC Stream',
    prefix: 'STREAM',
    category: 'video_pipeline',
    domain: 'big_core',
    headerBg: '#FFEDD5',
    headerText: '#7C2D12',
    borderColor: '#EA580C',
    bodyTint: '#FFFBF5',
    symbol: 'mjpeg',
    shortDesc: 'Browser-ready MJPEG & WebRTC sink',
    defaultIonMb: 4,
    inputs: [
      { id: 'stream_in', label: 'Stream In', direction: 'input', busType: 'BITSTREAM' },
    ],
    outputs: [
      { id: 'event_out', label: 'UI Feed', direction: 'output', busType: 'EVENT_DATA' },
    ],
    defaultConfig: {
      streamProtocol: 'BOTH',
      mjpegQuality: 75,
      mjpegFps: 15,
      rtspPort: 554,
      rtspPath: '/live',
    },
  },
  {
    typeId: 'storage_recorder',
    title: 'Snapshot / Recorder',
    prefix: 'REC',
    category: 'video_pipeline',
    domain: 'big_core',
    headerBg: '#FFEDD5',
    headerText: '#7C2D12',
    borderColor: '#EA580C',
    bodyTint: '#FFFBF5',
    symbol: 'storage',
    shortDesc: 'Save JPEG snapshots / video files',
    defaultIonMb: 4,
    inputs: [
      { id: 'stream_in', label: 'Stream In', direction: 'input', busType: 'BITSTREAM' },
      { id: 'trigger_in', label: 'Trigger', direction: 'input', busType: 'EVENT_DATA' },
    ],
    outputs: [],
    defaultConfig: {
      recordMode: 'SNAPSHOT',
      recordDir: '/mnt/data/recordings',
      recordTrigger: 'ON_DETECTION',
      recordIntervalSec: 5,
      recordDurationSec: 30,
      maxFiles: 200,
    },
  },
  {
    typeId: 'web_ui_sink',
    title: 'Web UI Dashboard',
    prefix: 'WEBUI',
    category: 'video_pipeline',
    domain: 'big_core',
    headerBg: '#E0F2FE',
    headerText: '#075985',
    borderColor: '#0284C7',
    bodyTint: '#F0F9FF',
    symbol: 'webui',
    shortDesc: 'Serves WYSIWYG browser UI & history',
    defaultIonMb: 0,
    inputs: [
      { id: 'event_in', label: 'Data In', direction: 'input', busType: 'EVENT_DATA' },
    ],
    outputs: [],
    defaultConfig: {
      description: 'Customize live MJPEG, frame snapshot, JSON, counters & SQLite history in the Web UI tab.',
    },
  },

  // TPU / AI (0.5 TOPS @ INT8)
  {
    typeId: 'tpu_model',
    title: 'TPU Model (.cvimodel)',
    prefix: 'TPU',
    category: 'tpu_ai',
    domain: 'big_core',
    headerBg: '#EDE9FE',
    headerText: '#5B21B6',
    borderColor: '#7C3AED',
    bodyTint: '#FCFAFF',
    symbol: 'tpu',
    shortDesc: 'Sophgo 0.5 TOPS INT8 runtime',
    defaultIonMb: 24,
    inputs: [
      { id: 'img_in', label: 'Img', direction: 'input', busType: 'VPSS_CHN', transferHint: 'DMA_PULL' },
    ],
    outputs: [
      { id: 'tensor_out', label: 'Out', direction: 'output', busType: 'TPU_TENSOR', transferHint: 'DMA_PULL' },
    ],
    defaultConfig: {
      modelPath: '',
      quantization: 'INT8',
      inputSize: '640x640',
      // TDL post-process template. Must match the model architecture, else
      // the .cvimodel fails to open (0xc0010102). yolov8 / yolov10 / yolov11.
      modelArch: 'yolov8',
      // Number of classes (cls tensor channels). Set via
      // CVI_TDL_SetDetectionAlgoParam before OpenModel; TDL parser needs it
      // to match the cls output branch (default template value is 80).
      numClasses: 1,
    },
  },
  {
    typeId: 'yolov8_detector',
    title: 'YOLOv8 / TDL Detector',
    prefix: 'YOLO',
    category: 'tpu_ai',
    domain: 'big_core',
    headerBg: '#EDE9FE',
    headerText: '#5B21B6',
    borderColor: '#7C3AED',
    bodyTint: '#FCFAFF',
    symbol: 'yolo',
    shortDesc: 'Prebuilt TDL SDK object detector',
    defaultIonMb: 28,
    inputs: [
      { id: 'img_in', label: 'Img In', direction: 'input', busType: 'VPSS_CHN', transferHint: 'DMA_PULL' },
    ],
    outputs: [
      { id: 'boxes_out', label: 'Boxes Out', direction: 'output', busType: 'BBOX_DATA' },
    ],
    defaultConfig: {
      modelPath: '',
      quantization: 'INT8',
      inputSize: '640x640',
      confidence: 0.65,
      iouThreshold: 0.45,
      classes: 'person, car, pcb, cup',
    },
  },
  {
    typeId: 'scrfd_detector',
    title: 'SCRFD Face Detector',
    prefix: 'SCRFD',
    category: 'tpu_ai',
    domain: 'big_core',
    headerBg: '#EDE9FE',
    headerText: '#5B21B6',
    borderColor: '#7C3AED',
    bodyTint: '#FCFAFF',
    symbol: 'scrfd',
    shortDesc: 'TDL SDK face & landmark detector',
    defaultIonMb: 20,
    inputs: [
      { id: 'img_in', label: 'Img In', direction: 'input', busType: 'VPSS_CHN', transferHint: 'DMA_PULL' },
    ],
    outputs: [
      { id: 'boxes_out', label: 'Faces Out', direction: 'output', busType: 'BBOX_DATA' },
      { id: 'target_out', label: 'Target Data', direction: 'output', busType: 'IPC_MSG', transferHint: 'IPC_QUEUE' },
    ],
    defaultConfig: {
      modelPath: '',
      quantization: 'INT8',
      inputSize: '768x432',
      confidence: 0.5,
      iouThreshold: 0.45,
    },
  },
  {
    typeId: 'nms_postproc',
    title: 'Postprocess / NMS',
    prefix: 'NMS',
    category: 'tpu_ai',
    domain: 'big_core',
    headerBg: '#FAE8FF',
    headerText: '#86198F',
    borderColor: '#C026D3',
    bodyTint: '#FEF8FF',
    symbol: 'nms',
    shortDesc: 'Box decode & non-max suppression',
    defaultIonMb: 0,
    inputs: [
      { id: 'tensor_in', label: 'In', direction: 'input', busType: 'TPU_TENSOR' },
    ],
    outputs: [
      { id: 'boxes_out', label: 'Boxes Out', direction: 'output', busType: 'BBOX_DATA' },
      { id: 'target_out', label: 'Target Data', direction: 'output', busType: 'IPC_MSG', transferHint: 'IPC_QUEUE' },
    ],
    defaultConfig: {
      confidence: 0.65,
      iouThreshold: 0.45,
      classes: 'person, laptop, pcb, cup',
    },
  },
  {
    typeId: 'object_tracker',
    title: 'Object Tracker',
    prefix: 'TRK',
    category: 'tpu_ai',
    domain: 'big_core',
    headerBg: '#FAE8FF',
    headerText: '#701A75',
    borderColor: '#A21CAF',
    bodyTint: '#FEF8FF',
    symbol: 'tracker',
    shortDesc: 'Multi-object ID tracking (ByteTrack)',
    defaultIonMb: 2,
    inputs: [
      { id: 'boxes_in', label: 'Boxes In', direction: 'input', busType: 'BBOX_DATA' },
    ],
    outputs: [
      { id: 'tracked_out', label: 'Tracked Out', direction: 'output', busType: 'BBOX_DATA' },
      { id: 'target_ipc', label: 'Target IPC', direction: 'output', busType: 'IPC_MSG', transferHint: 'IPC_QUEUE' },
    ],
    defaultConfig: {
      trackerType: 'ByteTrack',
    },
  },
  {
    typeId: 'object_counter',
    title: 'Line & Zone Counter',
    prefix: 'CNT',
    category: 'tpu_ai',
    domain: 'big_core',
    headerBg: '#EDE9FE',
    headerText: '#5B21B6',
    borderColor: '#7C3AED',
    bodyTint: '#FCFAFF',
    symbol: 'counter',
    shortDesc: 'Dynamic line crossing & zone count',
    defaultIonMb: 1,
    inputs: [
      { id: 'boxes_in', label: 'Boxes In', direction: 'input', busType: 'BBOX_DATA' },
    ],
    outputs: [
      { id: 'boxes_out', label: 'Boxes Out', direction: 'output', busType: 'BBOX_DATA' },
      { id: 'event_out', label: 'Counts Out', direction: 'output', busType: 'EVENT_DATA' },
      { id: 'target_ipc', label: 'IPC Out', direction: 'output', busType: 'IPC_MSG', transferHint: 'IPC_QUEUE' },
    ],
    defaultConfig: {
      countMode: 'both',
      countLine: {
        orientation: 'horizontal',
        x1: 0.1,
        y1: 0.55,
        x2: 0.9,
        y2: 0.55,
        direction: 'both',
        label: 'Gate Line',
      },
      countZone: [
        { x: 0.2, y: 0.25 },
        { x: 0.8, y: 0.25 },
        { x: 0.8, y: 0.8 },
        { x: 0.2, y: 0.8 },
      ],
      countClassFilter: '',
    },
  },
  {
    typeId: 'mqtt_publisher',
    title: 'MQTT Publisher',
    prefix: 'MQTT',
    category: 'tpu_ai',
    domain: 'big_core',
    headerBg: '#E0F2FE',
    headerText: '#075985',
    borderColor: '#0284C7',
    bodyTint: '#F0F9FF',
    symbol: 'mqtt',
    shortDesc: 'Explicit 1:1 MQTT JSON publisher',
    defaultIonMb: 0,
    inputs: [
      { id: 'boxes_in', label: 'Boxes In', direction: 'input', busType: 'BBOX_DATA' },
      { id: 'event_in', label: 'Events In', direction: 'input', busType: 'EVENT_DATA' },
    ],
    outputs: [
      { id: 'event_out', label: 'Feed Out', direction: 'output', busType: 'EVENT_DATA' },
    ],
    defaultConfig: {
      mqttEnabled: true,
      mqttHost: '127.0.0.1',
      mqttPort: 1883,
      mqttTopic: 'duos/detections',
      mqttQos: 0,
      mqttIncludeRawJson: true,
    },
  },
  {
    typeId: 'bigcore_custom_fn',
    title: 'Big Core Custom C',
    prefix: 'CFN',
    category: 'tpu_ai',
    domain: 'big_core',
    headerBg: '#F1F5F9',
    headerText: '#0F172A',
    borderColor: '#475569',
    bodyTint: '#F8FAFC',
    symbol: 'custom_fn',
    shortDesc: 'Scoped C function (typed I/O)',
    defaultIonMb: 0,
    inputs: [
      { id: 'boxes_in', label: 'Boxes In', direction: 'input', busType: 'BBOX_DATA' },
      { id: 'event_in', label: 'Event In', direction: 'input', busType: 'EVENT_DATA' },
    ],
    outputs: [
      { id: 'boxes_out', label: 'Boxes Out', direction: 'output', busType: 'BBOX_DATA' },
      { id: 'event_out', label: 'Event Out', direction: 'output', busType: 'EVENT_DATA' },
      { id: 'target_ipc', label: 'IPC Out', direction: 'output', busType: 'IPC_MSG', transferHint: 'IPC_QUEUE' },
    ],
    defaultConfig: {
      fnName: 'custom_filter_step',
      fnInputs: [
        { id: 'in_1', name: 'obj_count', dataType: 'int32_t' },
        { id: 'in_2', name: 'best_score', dataType: 'float' },
        { id: 'in_3', name: 'best_label', dataType: 'const char*' },
      ],
      fnOutputs: [
        { id: 'out_1', name: 'allow_alert', dataType: 'bool' },
        { id: 'out_2', name: 'risk_score', dataType: 'float' },
      ],
      customCode: `/* Scoped Big Core C function — params & outputs match the table above. */\n*allow_alert = (obj_count > 0 && best_score >= 0.55f);\n*risk_score = (*allow_alert) ? (best_score * 100.0f) : 0.0f;\n(void)best_label;\n`,
    },
  },

  // MULTI-CORE & IPC
  {
    typeId: 'mailbox_ipc',
    title: 'Mailbox IPC Bridge',
    prefix: 'IPC_Bridge',
    category: 'multicore_ipc',
    domain: 'shared',
    headerBg: '#FEF3C7',
    headerText: '#92400E',
    borderColor: '#F59E0B',
    bodyTint: '#FFFDF5',
    symbol: 'ipc',
    shortDesc: 'CMDQU Big Core ↔ Little / 8051',
    defaultIonMb: 0,
    inputs: [
      { id: 'ipc_in', label: 'Msg In', direction: 'input', busType: 'IPC_MSG' },
    ],
    outputs: [
      { id: 'ipc_out', label: 'Mailbox Out', direction: 'output', busType: 'IPC_MSG', transferHint: 'IPC_QUEUE' },
    ],
    defaultConfig: {
      cmdId: 0x01,
      channelName: 'CMDQU_DETECTION_TARGET',
      structName: 'target_msg_t',
      structFields: [
        { name: 'target_id', type: 'uint16_t', comment: 'Tracked class ID' },
        { name: 'x_center', type: 'uint16_t', comment: 'Normalized X (0..1000)' },
        { name: 'y_center', type: 'uint16_t', comment: 'Normalized Y (0..1000)' },
        { name: 'confidence', type: 'uint8_t', comment: 'Score percentage' },
      ],
    },
  },
  {
    typeId: 'freertos_task',
    title: 'FreeRTOS Task',
    prefix: 'Task_LC',
    category: 'multicore_ipc',
    domain: 'little_core',
    headerBg: '#DCFCE7',
    headerText: '#14532D',
    borderColor: '#16A34A',
    bodyTint: '#F7FEF9',
    symbol: 'freertos',
    shortDesc: 'Little Core C906 @ 700MHz task',
    defaultIonMb: 0,
    inputs: [
      { id: 'cmd_in', label: 'IPC In', direction: 'input', busType: 'IPC_MSG' },
      { id: 'sync_in', label: 'Sync In', direction: 'input', busType: 'RTOS_SYNC' },
    ],
    outputs: [
      { id: 'sync_out', label: 'Sync Out', direction: 'output', busType: 'RTOS_SYNC' },
      { id: 'hw_out', label: 'Cmd Out', direction: 'output', busType: 'HW_SIGNAL', transferHint: 'BUS_WIRE' },
      { id: 'irq_out', label: 'IRQ Out', direction: 'output', busType: 'IRQ', transferHint: 'BUS_WIRE' },
    ],
    defaultConfig: {
      priority: 3,
      stackSize: 4096,
      periodMs: 20,
      queueDepth: 8,
      customCode: `/* Runs inside vTask loop; rx_msg reflects Big Core mailbox_ipc struct fields. */\nif (has_ipc_msg) {\n    /* Example: map normalized coordinate to PWM duty (5%..10%) */\n    uint32_t duty_permille = 50U + ((uint32_t)rx_msg.fields.x_norm * 50U) / 255U;\n    (void)duty_permille;\n}\n`,
    },
  },
  {
    typeId: 'freertos_mutex',
    title: 'FreeRTOS Mutex',
    prefix: 'MTX',
    category: 'multicore_ipc',
    domain: 'little_core',
    headerBg: '#BBF7D0',
    headerText: '#14532D',
    borderColor: '#15803D',
    bodyTint: '#F0FDF4',
    symbol: 'rtos_sync',
    shortDesc: 'SemaphoreHandle_t mutual exclusion',
    defaultIonMb: 0,
    inputs: [
      { id: 'sync_in', label: 'Lock Req', direction: 'input', busType: 'RTOS_SYNC' },
    ],
    outputs: [
      { id: 'sync_out', label: 'Handle', direction: 'output', busType: 'RTOS_SYNC' },
    ],
    defaultConfig: {
      description: 'Protects shared Little Core peripheral buses (I2C/SPI/UART) across tasks.',
    },
  },
  {
    typeId: 'freertos_semaphore',
    title: 'FreeRTOS Semaphore',
    prefix: 'SEM',
    category: 'multicore_ipc',
    domain: 'little_core',
    headerBg: '#BBF7D0',
    headerText: '#14532D',
    borderColor: '#15803D',
    bodyTint: '#F0FDF4',
    symbol: 'rtos_sync',
    shortDesc: 'Binary or counting task signal',
    defaultIonMb: 0,
    inputs: [
      { id: 'sync_in', label: 'Give', direction: 'input', busType: 'RTOS_SYNC' },
    ],
    outputs: [
      { id: 'sync_out', label: 'Take', direction: 'output', busType: 'RTOS_SYNC' },
    ],
    defaultConfig: {
      semType: 'BINARY',
      semMaxCount: 8,
    },
  },
  {
    typeId: 'freertos_queue',
    title: 'FreeRTOS Queue',
    prefix: 'QUE',
    category: 'multicore_ipc',
    domain: 'little_core',
    headerBg: '#BBF7D0',
    headerText: '#14532D',
    borderColor: '#15803D',
    bodyTint: '#F0FDF4',
    symbol: 'rtos_sync',
    shortDesc: 'Inter-task message passing FIFO',
    defaultIonMb: 0,
    inputs: [
      { id: 'sync_in', label: 'Send', direction: 'input', busType: 'RTOS_SYNC' },
    ],
    outputs: [
      { id: 'sync_out', label: 'Recv', direction: 'output', busType: 'RTOS_SYNC' },
    ],
    defaultConfig: {
      queueDepth: 16,
      itemType: 'uint32_t',
    },
  },
  {
    typeId: 'freertos_timer',
    title: 'FreeRTOS Soft Timer',
    prefix: 'TMR',
    category: 'multicore_ipc',
    domain: 'little_core',
    headerBg: '#BBF7D0',
    headerText: '#14532D',
    borderColor: '#15803D',
    bodyTint: '#F0FDF4',
    symbol: 'rtos_sync',
    shortDesc: 'Periodic / one-shot xTimer callback',
    defaultIonMb: 0,
    inputs: [
      { id: 'sync_in', label: 'Ctrl', direction: 'input', busType: 'RTOS_SYNC' },
    ],
    outputs: [
      { id: 'sync_out', label: 'Notify', direction: 'output', busType: 'RTOS_SYNC' },
    ],
    defaultConfig: {
      periodMs: 500,
      timerAutoReload: true,
      customCode: `/* Runs inside FreeRTOS timer callback (keep non-blocking). */\nstatic uint32_t tick_count = 0U;\ntick_count++;\n(void)tick_count;\n`,
    },
  },
  {
    typeId: 'freertos_isr',
    title: 'FreeRTOS Ext ISR',
    prefix: 'ISR',
    category: 'multicore_ipc',
    domain: 'little_core',
    headerBg: '#BBF7D0',
    headerText: '#14532D',
    borderColor: '#15803D',
    bodyTint: '#F0FDF4',
    symbol: 'rtos_sync',
    shortDesc: 'GPIO/IRQ interrupt -> FromISR signal',
    defaultIonMb: 0,
    inputs: [
      { id: 'irq_in', label: 'IRQ In', direction: 'input', busType: 'IRQ' },
    ],
    outputs: [
      { id: 'sync_out', label: 'FromISR', direction: 'output', busType: 'RTOS_SYNC' },
    ],
    defaultConfig: {
      isrEdge: 'RISING',
      customCode: `/* Keep ISR fast; use FromISR APIs only. */\nBaseType_t woken = pdFALSE;\n(void)woken;\n`,
    },
  },
  {
    typeId: 'mcu8051_loop',
    title: '8051 Loop',
    prefix: 'MCU8051',
    category: 'multicore_ipc',
    domain: 'mcu_8051',
    headerBg: '#D1FAE5',
    headerText: '#064E3B',
    borderColor: '#059669',
    bodyTint: '#F4FDF8',
    symbol: 'mcu8051',
    shortDesc: 'DW8051 RTC/PWR bare-metal (C / ASM)',
    defaultIonMb: 0,
    inputs: [
      { id: 'cmd_in', label: 'IPC In', direction: 'input', busType: 'IPC_MSG' },
      { id: 'irq_in', label: 'IRQ In', direction: 'input', busType: 'IRQ' },
    ],
    outputs: [
      { id: 'io_out', label: 'PWR IO', direction: 'output', busType: 'HW_SIGNAL', transferHint: 'BUS_WIRE' },
    ],
    defaultConfig: {
      loopHz: 2,
      mcuMode: 'HEARTBEAT',
      mcuCodeLang: 'c',
      wakePin: 'J4-47',
      customCode: `/* SG2000 DW8051 PWR domain: native pins J4-47..J4-50 only. */\nheartbeat ^= 0x01;\nif (heartbeat) {\n    P1 |= 0x01;\n} else {\n    P1 &= (uint8_t)~0x01;\n}\n`,
    },
  },

  // PERIPHERALS (Mapped to J3/J4)
  {
    typeId: 'gpio_pin',
    title: 'GPIO Pin',
    prefix: 'GPIO',
    category: 'peripherals',
    domain: 'shared',
    headerBg: '#DCFCE7',
    headerText: '#14532D',
    borderColor: '#16A34A',
    bodyTint: '#F7FEF9',
    symbol: 'gpio',
    shortDesc: 'Digital input / output pin',
    defaultIonMb: 0,
    inputs: [
      { id: 'sig_in', label: 'Drive', direction: 'input', busType: 'HW_SIGNAL' },
    ],
    outputs: [
      { id: 'irq_out', label: 'IRQ Out', direction: 'output', busType: 'IRQ' },
    ],
    defaultConfig: {
      pinId: 'J4-30',
      pinFunc: 'GPIOB_13',
      pullMode: 'NONE',
    },
  },
  {
    typeId: 'pwm_out',
    title: 'PWM Output',
    prefix: 'PWM',
    category: 'peripherals',
    domain: 'shared',
    headerBg: '#DCFCE7',
    headerText: '#14532D',
    borderColor: '#16A34A',
    bodyTint: '#F7FEF9',
    symbol: 'pwm',
    shortDesc: 'Servo / motor / LED PWM drive',
    defaultIonMb: 0,
    inputs: [
      { id: 'pwm_in', label: 'In', direction: 'input', busType: 'HW_SIGNAL' },
    ],
    outputs: [],
    defaultConfig: {
      pinId: 'J3-7',
      pinFunc: 'PWM_4',
      pwmFreqHz: 50,
      pwmDutyPct: 7.5,
    },
  },
  {
    typeId: 'i2c_master',
    title: 'I2C Master',
    prefix: 'I2C',
    category: 'peripherals',
    domain: 'shared',
    headerBg: '#DBEAFE',
    headerText: '#1E3A8A',
    borderColor: '#2563EB',
    bodyTint: '#F8FBFF',
    symbol: 'i2c',
    shortDesc: 'I2C bus master (400kHz)',
    defaultIonMb: 0,
    inputs: [
      { id: 'sig_in', label: 'Cmd', direction: 'input', busType: 'HW_SIGNAL' },
    ],
    outputs: [
      { id: 'sig_out', label: 'Data', direction: 'output', busType: 'HW_SIGNAL' },
    ],
    defaultConfig: {
      pinId: 'J3-18',
      pinFunc: 'I2C2_SDA',
      i2cBus: '/dev/i2c-2',
      i2cAddr: '0x3C',
    },
  },
  {
    typeId: 'spi_master',
    title: 'SPI Master',
    prefix: 'SPI',
    category: 'peripherals',
    domain: 'shared',
    headerBg: '#DBEAFE',
    headerText: '#1E3A8A',
    borderColor: '#2563EB',
    bodyTint: '#F8FBFF',
    symbol: 'spi',
    shortDesc: 'High-speed SPI bus master',
    defaultIonMb: 0,
    inputs: [
      { id: 'sig_in', label: 'TX', direction: 'input', busType: 'HW_SIGNAL' },
    ],
    outputs: [
      { id: 'sig_out', label: 'RX', direction: 'output', busType: 'HW_SIGNAL' },
    ],
    defaultConfig: {
      pinId: 'J3-9',
      pinFunc: 'SPI2_SCK',
      spiBus: '/dev/spidev2.0',
      spiClockHz: 10000000,
    },
  },
  {
    typeId: 'uart_comm',
    title: 'UART TX/RX',
    prefix: 'UART',
    category: 'peripherals',
    domain: 'shared',
    headerBg: '#E0E7FF',
    headerText: '#312E81',
    borderColor: '#4F46E5',
    bodyTint: '#F8F9FF',
    symbol: 'uart',
    shortDesc: 'Serial peripheral link',
    defaultIonMb: 0,
    inputs: [
      { id: 'sig_in', label: 'TX', direction: 'input', busType: 'HW_SIGNAL' },
    ],
    outputs: [
      { id: 'sig_out', label: 'RX', direction: 'output', busType: 'HW_SIGNAL' },
    ],
    defaultConfig: {
      pinId: 'J3-20',
      pinFunc: 'UART1_TX',
      uartDev: '/dev/ttyS1',
      baudRate: 115200,
    },
  },
  {
    typeId: 'adc_read',
    title: 'ADC Read (12-bit)',
    prefix: 'ADC',
    category: 'peripherals',
    domain: 'shared',
    headerBg: '#FEF3C7',
    headerText: '#78350F',
    borderColor: '#D97706',
    bodyTint: '#FFFDF5',
    symbol: 'adc',
    shortDesc: '12-bit SAR analog input (1.8V)',
    defaultIonMb: 0,
    inputs: [],
    outputs: [
      { id: 'sig_out', label: 'Value', direction: 'output', busType: 'HW_SIGNAL' },
    ],
    defaultConfig: {
      pinId: 'J3-16',
      pinFunc: 'ADC1',
      adcChannel: 'SARADC_CH1',
      sampleRateHz: 100,
    },
  },
  {
    typeId: 'i2s_audio',
    title: 'I2S Audio',
    prefix: 'I2S',
    category: 'peripherals',
    domain: 'shared',
    headerBg: '#DCFCE7',
    headerText: '#14532D',
    borderColor: '#16A34A',
    bodyTint: '#F7FEF9',
    symbol: 'i2s',
    shortDesc: 'PCM audio bus (Big/Little Core only)',
    defaultIonMb: 2,
    inputs: [
      { id: 'sig_in', label: 'TX In', direction: 'input', busType: 'HW_SIGNAL' },
    ],
    outputs: [
      { id: 'audio_out', label: 'PCM Out', direction: 'output', busType: 'AUDIO_PCM' },
    ],
    defaultConfig: {
      pinId: 'J4-42',
      pinFunc: 'I2S_BCLK',
      i2sSampleRate: 16000,
      i2sBitDepth: 16,
      i2sChannels: 1,
      i2sDirection: 'DUPLEX',
    },
  },
];

export const TEMPLATE_BY_ID: Record<string, NodeTemplate> = Object.fromEntries(
  NODE_TEMPLATES.map((t) => [t.typeId, t])
);

function parseResPixels(res?: string): { w: number; h: number } {
  if (!res) return { w: 1920, h: 1080 };
  const match = res.match(/(\d+)\s*[xX]\s*(\d+)/);
  if (!match) return { w: 1920, h: 1080 };
  return { w: parseInt(match[1], 10), h: parseInt(match[2], 10) };
}

// Compute realistic SG2000 VB/ION memory requirement (MB) for a node
export function estimateNodeIonMb(node: StudioNode): { mb: number; detail: string } {
  const { typeId, config } = node.data;
  switch (typeId) {
    case 'ov5647_cam': {
      const { w, h } = parseResPixels(config.resolution);
      const scale = (w * h) / (1920 * 1080);
      const mb = Math.max(4, Math.round(12 * scale));
      return { mb, detail: `MIPI ring buffer (${config.resolution ?? '1080p'})` };
    }
    case 'vi_input': {
      const { w, h } = parseResPixels(config.resolution);
      const scale = (w * h) / (1920 * 1080);
      const mb = Math.max(8, Math.round(28 * scale));
      return { mb, detail: `4x RAW Bayer VB blocks` };
    }
    case 'isp_proc': {
      const { w, h } = parseResPixels(config.resolution);
      const scale = (w * h) / (1920 * 1080);
      const hdrExtra = config.enableHDR ? 8 : 0;
      const dnrExtra = config.enable3DNR ? 4 : 0;
      const mb = Math.max(10, Math.round(28 * scale) + hdrExtra + dnrExtra);
      return { mb, detail: `3A/ISP working pool${config.enableHDR ? ' + HDR' : ''}` };
    }
    case 'vpss_proc': {
      const r0 = parseResPixels(config.chn0Resolution ?? '640x640');
      const r1 = parseResPixels(config.chn1Resolution ?? '1920x1080');
      const c0Mb = Math.max(4, Math.round(((r0.w * r0.h * 3) / (1024 * 1024)) * 5));
      const c1Mb = Math.max(8, Math.round(((r1.w * r1.h * 1.5) / (1024 * 1024)) * 11));
      const c2Mb = config.chn2Enabled ? 10 : 0;
      const mb = c0Mb + c1Mb + c2Mb;
      return { mb, detail: `Chn0 RGB (${c0Mb}MB) + Chn1 NV21 (${c1Mb}MB)` };
    }
    case 'osd_overlay':
      return { mb: 10, detail: 'ARGB1555 RGN canvas pool' };
    case 'venc_enc': {
      const { w, h } = parseResPixels(config.resolution);
      const scale = (w * h) / (1920 * 1080);
      const codecFactor = config.codec === 'H.265' ? 1.15 : 1.0;
      const mb = Math.max(8, Math.round(28 * scale * codecFactor));
      return { mb, detail: `${config.codec ?? 'H.264'} bitstream & ref frames` };
    }
    case 'rtsp_server':
      return { mb: 8, detail: `Live555 ring buffer (:${config.rtspPort ?? 554})` };
    case 'tpu_model':
    case 'yolov8_detector':
    case 'scrfd_detector': {
      const fallbackRes = node.data.typeId === 'scrfd_detector' ? '768x432' : '640x640';
      const { w, h } = parseResPixels(config.inputSize ?? fallbackRes);
      const scale = (w * h) / (640 * 640);
      const qFactor = config.quantization === 'BF16' || config.quantization === 'FP16' ? 1.6 : 1.0;
      const mb = Math.max(12, Math.round(24 * scale * qFactor));
      return { mb, detail: `cviruntime weights & arena (${config.quantization ?? 'INT8'})` };
    }
    case 'object_tracker':
      return { mb: 2, detail: 'Tracklet state table' };
    default:
      return { mb: 0, detail: 'No ION/CMA allocation' };
  }
}

export function createNodeFromTemplate(
  typeId: string,
  instanceName: string,
  position: { x: number; y: number },
  overrides?: Partial<NodeConfig>
): StudioNode {
  const tpl = TEMPLATE_BY_ID[typeId];
  if (!tpl) {
    throw new Error(`Unknown node template: ${typeId}`);
  }
  const mergedConfig: NodeConfig = {
    ...tpl.defaultConfig,
    ...(overrides ?? {}),
    ...(tpl.defaultConfig.structFields
      ? {
          structFields: (overrides?.structFields ?? tpl.defaultConfig.structFields).map((f) => ({
            ...f,
          })),
        }
      : {}),
  };
  const baseNode: StudioNode = {
    id: instanceName,
    type: 'schematic',
    position,
    data: {
      typeId: tpl.typeId,
      instanceName,
      title: tpl.title,
      category: tpl.category,
      domain: tpl.domain,
      headerBg: tpl.headerBg,
      headerText: tpl.headerText,
      borderColor: tpl.borderColor,
      bodyTint: tpl.bodyTint,
      symbol: tpl.symbol,
      inputs: tpl.inputs.map((p) => ({ ...p })),
      outputs: tpl.outputs.map((p) => ({ ...p })),
      config: mergedConfig,
      ionMb: tpl.defaultIonMb,
    },
  };
  baseNode.data.ionMb = estimateNodeIonMb(baseNode).mb;
  return baseNode;
}
