import { PresetDefinition, StudioEdge, StudioNode } from './types.ts';
import { createNodeFromTemplate } from './nodeCatalog.ts';

// Strict 16px schematic grid coordinates (Node size = 192x128, horizontal gutter = 64px, vertical corridor = 64px)
const C0 = 48;
const C1 = 304;
const C2 = 560;
const C3 = 816;
const C4 = 1072;

const R0 = 48;
const R1 = 240;
const R2 = 432;
const R3 = 624;

function pos(col: number, row: number): { x: number; y: number } {
  return { x: col, y: row };
}

function edge(
  id: string,
  source: string,
  sourceHandle: string,
  target: string,
  targetHandle: string,
  busType: StudioEdge['data']['busType'],
  transferMode: StudioEdge['data']['transferMode'],
  label?: string
): StudioEdge {
  return {
    id,
    source,
    sourceHandle,
    target,
    targetHandle,
    type: 'manhattan',
    data: { busType, transferMode, label },
  };
}

// ============================================================================
// SIMPLE PRESETS (6)
// ============================================================================

// 1. Blink On-Board LED (8051)
const blinkLedNodes: StudioNode[] = [
  createNodeFromTemplate('mcu8051_loop', 'MCU8051_0', pos(C0, R0), {
    loopHz: 2,
    mcuMode: 'HEARTBEAT',
  }),
  createNodeFromTemplate('gpio_pin', 'LED_Blue', pos(C1, R0), {
    pinId: 'J4-47',
    pinFunc: 'PWR_GPIO_0',
    direction: 'OUT',
    defaultState: 0,
    activeLevel: 'HIGH',
  }),
];
const blinkLedEdges: StudioEdge[] = [
  edge('s1-1', 'MCU8051_0', 'io_out', 'LED_Blue', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', '2Hz Toggle'),
];

// 2. GPIO Button & Status LED
const gpioBtnNodes: StudioNode[] = [
  createNodeFromTemplate('gpio_pin', 'BTN_User', pos(C0, R0), {
    pinId: 'J4-31',
    pinFunc: 'GPIOB_14',
    direction: 'IN',
    pullMode: 'UP',
    activeLevel: 'LOW',
  }),
  createNodeFromTemplate('mcu8051_loop', 'MCU8051_0', pos(C1, R0), {
    loopHz: 50,
    mcuMode: 'POLL_IO',
  }),
  createNodeFromTemplate('gpio_pin', 'LED_Status', pos(C2, R0), {
    pinId: 'J4-30',
    pinFunc: 'GPIOB_13',
    direction: 'OUT',
    defaultState: 0,
    activeLevel: 'HIGH',
  }),
];
const gpioBtnEdges: StudioEdge[] = [
  edge('s2-1', 'BTN_User', 'irq_out', 'MCU8051_0', 'irq_in', 'IRQ', 'BUS_WIRE', 'BTN IRQ'),
  edge('s2-2', 'MCU8051_0', 'io_out', 'LED_Status', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', 'Drive LED'),
];

// 3. PWM Servo Sweep (FreeRTOS)
const pwmServoNodes: StudioNode[] = [
  createNodeFromTemplate('mailbox_ipc', 'IPC_Cmd', pos(C0, R0), {
    cmdId: 0x02,
    channelName: 'CMDQU_SERVO_ANGLE',
    structName: 'servo_cmd_t',
  }),
  createNodeFromTemplate('freertos_task', 'Task_Servo', pos(C1, R0), {
    priority: 4,
    periodMs: 20,
    stackSize: 4096,
    queueDepth: 8,
  }),
  createNodeFromTemplate('pwm_out', 'PWM_Servo', pos(C2, R0), {
    pinId: 'J3-7',
    pinFunc: 'PWM_4',
    pwmFreqHz: 50,
    pwmDutyPct: 7.5,
    pwmPolarity: 'NORMAL',
  }),
];
const pwmServoEdges: StudioEdge[] = [
  edge('s3-1', 'IPC_Cmd', 'ipc_out', 'Task_Servo', 'cmd_in', 'IPC_MSG', 'IPC_QUEUE', 'CMDQU'),
  edge('s3-2', 'Task_Servo', 'hw_out', 'PWM_Servo', 'pwm_in', 'HW_SIGNAL', 'BUS_WIRE', '50Hz PWM'),
];

// 4. UART Telemetry Logger
const uartLogNodes: StudioNode[] = [
  createNodeFromTemplate('freertos_task', 'Task_Log', pos(C0, R0), {
    priority: 2,
    periodMs: 100,
  }),
  createNodeFromTemplate('uart_comm', 'UART_GPS', pos(C1, R0), {
    pinId: 'J3-20',
    pinFunc: 'UART1_TX',
    uartDev: '/dev/ttyS1',
    baudRate: 115200,
    uartDataBits: 8,
    uartParity: 'NONE',
    uartStopBits: 1,
  }),
];
const uartLogEdges: StudioEdge[] = [
  edge('s4-1', 'Task_Log', 'hw_out', 'UART_GPS', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', '115200 TX'),
];

// 5. I2C Sensor Reader
const i2cSensNodes: StudioNode[] = [
  createNodeFromTemplate('freertos_task', 'Task_Sens', pos(C0, R0), {
    priority: 3,
    periodMs: 50,
  }),
  createNodeFromTemplate('i2c_master', 'I2C_BME280', pos(C1, R0), {
    pinId: 'J3-18',
    pinFunc: 'I2C2_SDA',
    i2cBus: '/dev/i2c-2',
    i2cAddr: '0x76',
    i2cSpeedHz: 400000,
  }),
  createNodeFromTemplate('uart_comm', 'UART_Out', pos(C2, R0), {
    pinId: 'J3-20',
    pinFunc: 'UART1_TX',
    uartDev: '/dev/ttyS1',
    baudRate: 115200,
  }),
];
const i2cSensEdges: StudioEdge[] = [
  edge('s5-1', 'Task_Sens', 'hw_out', 'I2C_BME280', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', 'I2C Cmd'),
  edge('s5-2', 'I2C_BME280', 'sig_out', 'UART_Out', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', 'JSON Log'),
];

// 6. ADC Battery Monitor
const adcBatNodes: StudioNode[] = [
  createNodeFromTemplate('adc_read', 'ADC_Bat', pos(C0, R0), {
    pinId: 'J3-16',
    pinFunc: 'ADC1',
    adcChannel: 'SARADC_CH1',
    sampleRateHz: 10,
    adcVrefMv: 1800,
    adcResolutionBits: 12,
  }),
  createNodeFromTemplate('pwm_out', 'PWM_Buzzer', pos(C1, R0), {
    pinId: 'J3-14',
    pinFunc: 'PWM_0',
    pwmFreqHz: 2000,
    pwmDutyPct: 50,
  }),
];
const adcBatEdges: StudioEdge[] = [
  edge('s6-1', 'ADC_Bat', 'sig_out', 'PWM_Buzzer', 'pwm_in', 'HW_SIGNAL', 'BUS_WIRE', 'Low-Volt Alert'),
];

// ============================================================================
// INTERMEDIATE PRESETS (7)
// ============================================================================

// 7. OV5647 Raw Camera Capture (VI)
const rawCapNodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0), {
    resolution: '1920x1080',
    fps: 30,
    lanes: 2,
  }),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0), {
    resolution: '1920x1080',
    fps: 30,
  }),
];
const rawCapEdges: StudioEdge[] = [
  edge('m7-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND', 'MIPI 2-Lane'),
];

// 8. Camera Pipeline (VI -> ISP -> VPSS)
const camIspVpssNodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0), { resolution: '1920x1080', fps: 30 }),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0), { resolution: '1920x1080', fps: 30 }),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0), {
    resolution: '1920x1080',
    enable3A: true,
    enable3DNR: true,
  }),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0), {
    chn0Resolution: '640x640',
    chn1Resolution: '1280x720',
  }),
];
const camIspVpssEdges: StudioEdge[] = [
  edge('m8-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND'),
  edge('m8-2', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND'),
  edge('m8-3', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND'),
];

// 9. H.264 RTSP IP Camera
const rtspH264Nodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0), { resolution: '1920x1080', fps: 30 }),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0), { resolution: '1920x1080', fps: 30 }),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0), { resolution: '1920x1080', enable3A: true, enable3DNR: true }),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0), { chn1Resolution: '1920x1080' }),
  createNodeFromTemplate('osd_overlay', 'OSD_0', pos(C1, R1), { drawBoxes: false, drawLabels: true, drawFps: true }),
  createNodeFromTemplate('venc_enc', 'VENC_0', pos(C2, R1), { codec: 'H.264', rcMode: 'CBR', bitrateKbps: 2048, gop: 30 }),
  createNodeFromTemplate('rtsp_server', 'RTSP_0', pos(C3, R1), { rtspPort: 554, rtspPath: '/live', rtspTransport: 'TCP' }),
];
const rtspH264Edges: StudioEdge[] = [
  edge('m9-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND'),
  edge('m9-2', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND'),
  edge('m9-3', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND'),
  edge('m9-4', 'VPSS_0', 'chn1_nv21', 'OSD_0', 'video_in', 'VPSS_CHN', 'HW_BIND', 'NV21'),
  edge('m9-5', 'OSD_0', 'video_out', 'VENC_0', 'venc_in', 'BITSTREAM', 'HW_BIND'),
  edge('m9-6', 'VENC_0', 'h264_out', 'RTSP_0', 'stream_in', 'BITSTREAM', 'HW_BIND', 'H.264'),
];

// 10. H.265 Low-Bitrate Stream + OSD HUD
const rtspH265Nodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0), { resolution: '1280x720', fps: 25 }),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0), { resolution: '1280x720', fps: 25 }),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0), { resolution: '1280x720', enable3A: true, enable3DNR: true, enableDehaze: true }),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0), { chn0Resolution: '320x320', chn1Resolution: '1280x720' }),
  createNodeFromTemplate('osd_overlay', 'OSD_HUD', pos(C1, R1), { drawBoxes: false, drawLabels: true, drawFps: true, osdPosition: 'TOP_LEFT' }),
  createNodeFromTemplate('venc_enc', 'VENC_HEVC', pos(C2, R1), { codec: 'H.265', rcMode: 'VBR', resolution: '1280x720', bitrateKbps: 1024, gop: 50, fps: 25 }),
  createNodeFromTemplate('rtsp_server', 'RTSP_HEVC', pos(C3, R1), { rtspPort: 8554, rtspPath: '/hevc', rtspTransport: 'TCP' }),
];
const rtspH265Edges: StudioEdge[] = [
  edge('m10-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND'),
  edge('m10-2', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND'),
  edge('m10-3', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND'),
  edge('m10-4', 'VPSS_0', 'chn1_nv21', 'OSD_HUD', 'video_in', 'VPSS_CHN', 'HW_BIND', '720p NV21'),
  edge('m10-5', 'OSD_HUD', 'video_out', 'VENC_HEVC', 'venc_in', 'BITSTREAM', 'HW_BIND'),
  edge('m10-6', 'VENC_HEVC', 'h264_out', 'RTSP_HEVC', 'stream_in', 'BITSTREAM', 'HW_BIND', 'H.265'),
];

// 11. Dual-Channel VPSS + MJPEG Stream
const mjpegNodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0), { resolution: '1280x720', fps: 15 }),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0), { resolution: '1280x720', fps: 15 }),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0), { resolution: '1280x720', enable3A: true, enable3DNR: false }),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0), { chn0Resolution: '640x640', chn1Resolution: '1280x720', chn2Enabled: true, chn2Resolution: '640x360' }),
  createNodeFromTemplate('osd_overlay', 'OSD_0', pos(C1, R1), { drawBoxes: false, drawFps: true }),
  createNodeFromTemplate('venc_enc', 'VENC_JPEG', pos(C2, R1), { codec: 'MJPEG', resolution: '1280x720', bitrateKbps: 4096, fps: 15, gop: 1 }),
  createNodeFromTemplate('rtsp_server', 'RTSP_JPEG', pos(C3, R1), { rtspPort: 554, rtspPath: '/mjpeg' }),
];
const mjpegEdges: StudioEdge[] = [
  edge('m11-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND'),
  edge('m11-2', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND'),
  edge('m11-3', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND'),
  edge('m11-4', 'VPSS_0', 'chn1_nv21', 'OSD_0', 'video_in', 'VPSS_CHN', 'HW_BIND'),
  edge('m11-5', 'OSD_0', 'video_out', 'VENC_JPEG', 'venc_in', 'BITSTREAM', 'HW_BIND'),
  edge('m11-6', 'VENC_JPEG', 'h264_out', 'RTSP_JPEG', 'stream_in', 'BITSTREAM', 'HW_BIND', 'MJPEG'),
];

// 12. SPI Display & I2C Control Hub
const spiI2cNodes: StudioNode[] = [
  createNodeFromTemplate('mailbox_ipc', 'IPC_UI', pos(C0, R0), { cmdId: 0x05, structName: 'ui_frame_t' }),
  createNodeFromTemplate('freertos_task', 'Task_UI', pos(C1, R0), { priority: 3, periodMs: 33 }),
  createNodeFromTemplate('spi_master', 'SPI_LCD', pos(C2, R0), {
    pinId: 'J3-9',
    pinFunc: 'SPI2_SCK',
    spiBus: '/dev/spidev2.0',
    spiClockHz: 20000000,
    spiMode: 0,
  }),
  createNodeFromTemplate('i2c_master', 'I2C_Touch', pos(C2, R1), {
    pinId: 'J3-18',
    pinFunc: 'I2C2_SDA',
    i2cBus: '/dev/i2c-2',
    i2cAddr: '0x38',
    i2cSpeedHz: 400000,
  }),
  createNodeFromTemplate('pwm_out', 'PWM_BL', pos(C3, R0), {
    pinId: 'J3-24',
    pinFunc: 'PWM_2',
    pwmFreqHz: 1000,
    pwmDutyPct: 80,
  }),
];
const spiI2cEdges: StudioEdge[] = [
  edge('m12-1', 'IPC_UI', 'ipc_out', 'Task_UI', 'cmd_in', 'IPC_MSG', 'IPC_QUEUE', 'CMDQU'),
  edge('m12-2', 'Task_UI', 'hw_out', 'SPI_LCD', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', 'SPI 20MHz'),
  edge('m12-3', 'Task_UI', 'hw_out', 'I2C_Touch', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', 'I2C Touch'),
  edge('m12-4', 'SPI_LCD', 'sig_out', 'PWM_BL', 'pwm_in', 'HW_SIGNAL', 'BUS_WIRE', 'Backlight'),
];

// 13. Big/Little Core Mailbox Heartbeat
const ipcHeartbeatNodes: StudioNode[] = [
  createNodeFromTemplate('mailbox_ipc', 'IPC_HB', pos(C0, R0), { cmdId: 0x10, structName: 'heartbeat_t' }),
  createNodeFromTemplate('freertos_task', 'Task_LC', pos(C1, R0), { priority: 3, periodMs: 100 }),
  createNodeFromTemplate('mcu8051_loop', 'MCU8051_0', pos(C2, R0), { loopHz: 10, mcuMode: 'HEARTBEAT' }),
  createNodeFromTemplate('gpio_pin', 'GPIO_LED', pos(C3, R0), { pinId: 'J4-47', pinFunc: 'PWR_GPIO_0', direction: 'OUT' }),
];
const ipcHeartbeatEdges: StudioEdge[] = [
  edge('m13-1', 'IPC_HB', 'ipc_out', 'Task_LC', 'cmd_in', 'IPC_MSG', 'IPC_QUEUE', 'CMDQU'),
  edge('m13-2', 'Task_LC', 'irq_out', 'MCU8051_0', 'irq_in', 'IRQ', 'BUS_WIRE', 'HB_IRQ'),
  edge('m13-3', 'MCU8051_0', 'io_out', 'GPIO_LED', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', 'LED'),
];

// ============================================================================
// ADVANCE PRESETS (7)
// ============================================================================

// 14. DEFAULT: OV5647 AI + RTSP + FreeRTOS PWM
const defaultNodes: StudioNode[] = [
  // Row 0: Cam_1 -> VI_0 -> ISP_0 -> VPSS_0
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0)),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0)),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0)),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0)),

  // Row 1: TPU_0 -> NMS_0 -> OSD_0
  createNodeFromTemplate('tpu_model', 'TPU_0', pos(C1, R1)),
  createNodeFromTemplate('nms_postproc', 'NMS_0', pos(C2, R1)),
  createNodeFromTemplate('osd_overlay', 'OSD_0', pos(C3, R1)),

  // Row 2: VENC_0 -> RTSP_0
  createNodeFromTemplate('venc_enc', 'VENC_0', pos(C2, R2)),
  createNodeFromTemplate('rtsp_server', 'RTSP_0', pos(C3, R2)),

  // Row 3: IPC_Bridge_0 -> Task_LC_0 -> PWM_0
  createNodeFromTemplate('mailbox_ipc', 'IPC_Bridge_0', pos(C1, R3)),
  createNodeFromTemplate('freertos_task', 'Task_LC_0', pos(C2, R3)),
  createNodeFromTemplate('pwm_out', 'PWM_0', pos(C3, R3), { pinId: 'J3-7', pinFunc: 'PWM_4' }),
];

const defaultEdges: StudioEdge[] = [
  edge('e-cam-vi', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND', 'MIPI'),
  edge('e-vi-isp', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND', 'HW Bind'),
  edge('e-isp-vpss', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND', 'HW Bind'),

  edge('e-vpss-tpu', 'VPSS_0', 'chn0_rgb', 'TPU_0', 'img_in', 'VPSS_CHN', 'DMA_PULL', 'DMA 640²'),
  edge('e-vpss-osd', 'VPSS_0', 'chn1_nv21', 'OSD_0', 'video_in', 'VPSS_CHN', 'HW_BIND', 'NV21 1080p'),

  edge('e-tpu-nms', 'TPU_0', 'tensor_out', 'NMS_0', 'tensor_in', 'TPU_TENSOR', 'DMA_PULL', 'Tensor'),
  edge('e-nms-osd', 'NMS_0', 'boxes_out', 'OSD_0', 'overlay_in', 'BBOX_DATA', 'DMA_PULL', 'Boxes'),
  edge('e-osd-venc', 'OSD_0', 'video_out', 'VENC_0', 'venc_in', 'BITSTREAM', 'HW_BIND', 'RGN Frame'),
  edge('e-venc-rtsp', 'VENC_0', 'h264_out', 'RTSP_0', 'stream_in', 'BITSTREAM', 'HW_BIND', 'H.264'),

  edge('e-nms-ipc', 'NMS_0', 'target_out', 'IPC_Bridge_0', 'ipc_in', 'IPC_MSG', 'IPC_QUEUE', 'Target'),
  edge('e-ipc-task', 'IPC_Bridge_0', 'ipc_out', 'Task_LC_0', 'cmd_in', 'IPC_MSG', 'IPC_QUEUE', 'CMDQU'),
  edge('e-task-pwm', 'Task_LC_0', 'hw_out', 'PWM_0', 'pwm_in', 'HW_SIGNAL', 'BUS_WIRE', 'PWM_4'),
];

// 15. YOLOv8 + ByteTrack + OSD + H.265 RTSP
const yoloTrackNodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0), { resolution: '1920x1080', fps: 30 }),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0), { resolution: '1920x1080', fps: 30 }),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0), { resolution: '1920x1080', enable3A: true, enable3DNR: true }),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0), { chn0Resolution: '640x640', chn1Resolution: '1920x1080' }),
  createNodeFromTemplate('yolov8_detector', 'YOLO_0', pos(C1, R1), { confidence: 0.55, iouThreshold: 0.45 }),
  createNodeFromTemplate('object_tracker', 'TRK_0', pos(C2, R1), { trackerType: 'ByteTrack', maxMissedFrames: 15 }),
  createNodeFromTemplate('osd_overlay', 'OSD_0', pos(C3, R1)),
  createNodeFromTemplate('venc_enc', 'VENC_0', pos(C2, R2), { codec: 'H.265', rcMode: 'CBR', bitrateKbps: 2560 }),
  createNodeFromTemplate('rtsp_server', 'RTSP_0', pos(C3, R2), { rtspPort: 554, rtspPath: '/track' }),
];
const yoloTrackEdges: StudioEdge[] = [
  edge('a15-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND'),
  edge('a15-2', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND'),
  edge('a15-3', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND'),
  edge('a15-4', 'VPSS_0', 'chn0_rgb', 'YOLO_0', 'img_in', 'VPSS_CHN', 'DMA_PULL', 'DMA 640²'),
  edge('a15-5', 'VPSS_0', 'chn1_nv21', 'OSD_0', 'video_in', 'VPSS_CHN', 'HW_BIND'),
  edge('a15-6', 'YOLO_0', 'boxes_out', 'TRK_0', 'boxes_in', 'BBOX_DATA', 'DMA_PULL'),
  edge('a15-7', 'TRK_0', 'tracked_out', 'OSD_0', 'overlay_in', 'BBOX_DATA', 'DMA_PULL'),
  edge('a15-8', 'OSD_0', 'video_out', 'VENC_0', 'venc_in', 'BITSTREAM', 'HW_BIND'),
  edge('a15-9', 'VENC_0', 'h264_out', 'RTSP_0', 'stream_in', 'BITSTREAM', 'HW_BIND', 'H.265'),
];

// 16. Autonomous Pan-Tilt Turret (YOLOv8 + Dual PWM + IPC)
const turretNodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0)),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0)),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0)),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0)),
  createNodeFromTemplate('yolov8_detector', 'YOLO_0', pos(C1, R1)),
  createNodeFromTemplate('object_tracker', 'TRK_0', pos(C2, R1), { trackerType: 'ByteTrack' }),
  createNodeFromTemplate('osd_overlay', 'OSD_0', pos(C3, R1)),
  createNodeFromTemplate('mailbox_ipc', 'IPC_PTZ', pos(C0, R2), { cmdId: 0x20, structName: 'ptz_target_t' }),
  createNodeFromTemplate('freertos_task', 'Task_PTZ', pos(C1, R2), { priority: 5, periodMs: 10 }),
  createNodeFromTemplate('pwm_out', 'PWM_Pan', pos(C2, R2), { pinId: 'J3-7', pinFunc: 'PWM_4', pwmFreqHz: 50 }),
  createNodeFromTemplate('pwm_out', 'PWM_Tilt', pos(C2, R3), { pinId: 'J3-8', pinFunc: 'PWM_5', pwmFreqHz: 50 }),
  createNodeFromTemplate('venc_enc', 'VENC_0', pos(C3, R2), { codec: 'H.264', bitrateKbps: 2048 }),
  createNodeFromTemplate('rtsp_server', 'RTSP_0', pos(C3, R3), { rtspPath: '/turret' }),
];
const turretEdges: StudioEdge[] = [
  edge('a16-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND'),
  edge('a16-2', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND'),
  edge('a16-3', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND'),
  edge('a16-4', 'VPSS_0', 'chn0_rgb', 'YOLO_0', 'img_in', 'VPSS_CHN', 'DMA_PULL', 'DMA 640²'),
  edge('a16-5', 'VPSS_0', 'chn1_nv21', 'OSD_0', 'video_in', 'VPSS_CHN', 'HW_BIND'),
  edge('a16-6', 'YOLO_0', 'boxes_out', 'TRK_0', 'boxes_in', 'BBOX_DATA', 'DMA_PULL'),
  edge('a16-7', 'TRK_0', 'tracked_out', 'OSD_0', 'overlay_in', 'BBOX_DATA', 'DMA_PULL'),
  edge('a16-8', 'OSD_0', 'video_out', 'VENC_0', 'venc_in', 'BITSTREAM', 'HW_BIND'),
  edge('a16-9', 'VENC_0', 'h264_out', 'RTSP_0', 'stream_in', 'BITSTREAM', 'HW_BIND'),
  edge('a16-10', 'TRK_0', 'target_ipc', 'IPC_PTZ', 'ipc_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('a16-11', 'IPC_PTZ', 'ipc_out', 'Task_PTZ', 'cmd_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('a16-12', 'Task_PTZ', 'hw_out', 'PWM_Pan', 'pwm_in', 'HW_SIGNAL', 'BUS_WIRE', 'PAN'),
  edge('a16-13', 'Task_PTZ', 'hw_out', 'PWM_Tilt', 'pwm_in', 'HW_SIGNAL', 'BUS_WIRE', 'TILT'),
];

// 17. Smart Access Gate (TPU + UART + GPIO Relay + 8051)
const gateNodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0)),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0)),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0)),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0)),
  createNodeFromTemplate('tpu_model', 'TPU_Face', pos(C1, R1)),
  createNodeFromTemplate('nms_postproc', 'NMS_0', pos(C2, R1), { confidence: 0.75 }),
  createNodeFromTemplate('mailbox_ipc', 'IPC_Gate', pos(C0, R2), { cmdId: 0x30, structName: 'gate_evt_t' }),
  createNodeFromTemplate('freertos_task', 'Task_Gate', pos(C1, R2), { priority: 4, periodMs: 25 }),
  createNodeFromTemplate('gpio_pin', 'GPIO_Relay', pos(C2, R2), { pinId: 'J4-30', pinFunc: 'GPIOB_13', direction: 'OUT' }),
  createNodeFromTemplate('uart_comm', 'UART_Reader', pos(C2, R3), { pinId: 'J3-20', pinFunc: 'UART1_TX', baudRate: 9600 }),
  createNodeFromTemplate('mcu8051_loop', 'MCU8051_0', pos(C3, R2), { loopHz: 20, mcuMode: 'LOW_POWER_WAKE' }),
];
const gateEdges: StudioEdge[] = [
  edge('a17-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND'),
  edge('a17-2', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND'),
  edge('a17-3', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND'),
  edge('a17-4', 'VPSS_0', 'chn0_rgb', 'TPU_Face', 'img_in', 'VPSS_CHN', 'DMA_PULL', 'DMA 640²'),
  edge('a17-5', 'TPU_Face', 'tensor_out', 'NMS_0', 'tensor_in', 'TPU_TENSOR', 'DMA_PULL'),
  edge('a17-6', 'NMS_0', 'target_out', 'IPC_Gate', 'ipc_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('a17-7', 'IPC_Gate', 'ipc_out', 'Task_Gate', 'cmd_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('a17-8', 'Task_Gate', 'hw_out', 'GPIO_Relay', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', 'Unlock'),
  edge('a17-9', 'Task_Gate', 'hw_out', 'UART_Reader', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', 'RFID Log'),
  edge('a17-10', 'Task_Gate', 'irq_out', 'MCU8051_0', 'irq_in', 'IRQ', 'BUS_WIRE', 'Wake'),
];

// 18. Smart Industrial Inspection (H.265 + HDR + SPI + Alarm)
const inspectionNodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0), { resolution: '1920x1080', fps: 25 }),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0), { resolution: '1920x1080', fps: 25 }),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0), { enableHDR: true, enableDehaze: true, ispWdrMode: '2F_HDR' }),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0)),
  createNodeFromTemplate('yolov8_detector', 'YOLO_0', pos(C0, R1)),
  createNodeFromTemplate('object_tracker', 'TRK_0', pos(C1, R1)),
  createNodeFromTemplate('osd_overlay', 'OSD_0', pos(C2, R1)),
  createNodeFromTemplate('venc_enc', 'VENC_0', pos(C3, R1), { codec: 'H.265', bitrateKbps: 3072 }),
  createNodeFromTemplate('mailbox_ipc', 'IPC_Bridge_0', pos(C0, R2)),
  createNodeFromTemplate('freertos_task', 'Task_LC_0', pos(C1, R2)),
  createNodeFromTemplate('gpio_pin', 'GPIO_Alarm', pos(C2, R2), { pinId: 'J4-30', pinFunc: 'GPIOB_13' }),
  createNodeFromTemplate('spi_master', 'SPI_PLC', pos(C2, R3), { pinId: 'J3-9', pinFunc: 'SPI2_SCK', spiClockHz: 10000000 }),
  createNodeFromTemplate('rtsp_server', 'RTSP_0', pos(C3, R2), { rtspPath: '/inspect' }),
];
const inspectionEdges: StudioEdge[] = [
  edge('i-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND'),
  edge('i-2', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND'),
  edge('i-3', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND'),
  edge('i-4', 'VPSS_0', 'chn0_rgb', 'YOLO_0', 'img_in', 'VPSS_CHN', 'DMA_PULL', 'DMA 640²'),
  edge('i-5', 'VPSS_0', 'chn1_nv21', 'OSD_0', 'video_in', 'VPSS_CHN', 'HW_BIND'),
  edge('i-6', 'YOLO_0', 'boxes_out', 'TRK_0', 'boxes_in', 'BBOX_DATA', 'DMA_PULL'),
  edge('i-7', 'TRK_0', 'tracked_out', 'OSD_0', 'overlay_in', 'BBOX_DATA', 'DMA_PULL'),
  edge('i-8', 'OSD_0', 'video_out', 'VENC_0', 'venc_in', 'BITSTREAM', 'HW_BIND'),
  edge('i-9', 'VENC_0', 'h264_out', 'RTSP_0', 'stream_in', 'BITSTREAM', 'HW_BIND'),
  edge('i-10', 'TRK_0', 'target_ipc', 'IPC_Bridge_0', 'ipc_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('i-11', 'IPC_Bridge_0', 'ipc_out', 'Task_LC_0', 'cmd_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('i-12', 'Task_LC_0', 'hw_out', 'GPIO_Alarm', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE'),
  edge('i-13', 'Task_LC_0', 'hw_out', 'SPI_PLC', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE'),
];

// 19. Low-Power Event Camera (8051 Wake + AI + RTSP)
const mcuNodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0), { resolution: '1280x720', fps: 15 }),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0), { resolution: '1280x720', fps: 15 }),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0), { resolution: '1280x720' }),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0), { chn0Resolution: '320x320', chn1Resolution: '1280x720' }),
  createNodeFromTemplate('tpu_model', 'TPU_Motion', pos(C1, R1), { inputSize: '320x320' }),
  createNodeFromTemplate('nms_postproc', 'NMS_0', pos(C2, R1)),
  createNodeFromTemplate('osd_overlay', 'OSD_0', pos(C3, R1)),
  createNodeFromTemplate('venc_enc', 'VENC_0', pos(C2, R2), { codec: 'H.265', resolution: '1280x720', bitrateKbps: 1024, fps: 15 }),
  createNodeFromTemplate('rtsp_server', 'RTSP_0', pos(C3, R2), { rtspPath: '/event' }),
  createNodeFromTemplate('mailbox_ipc', 'IPC_Wake', pos(C0, R3)),
  createNodeFromTemplate('mcu8051_loop', 'MCU8051_0', pos(C1, R3), { loopHz: 10, mcuMode: 'LOW_POWER_WAKE' }),
  createNodeFromTemplate('gpio_pin', 'GPIO_PIR', pos(C2, R3), { pinId: 'J4-47', pinFunc: 'PWR_GPIO_0', direction: 'IN' }),
  createNodeFromTemplate('adc_read', 'ADC_Bat', pos(C3, R3), { pinId: 'J3-16', pinFunc: 'ADC1' }),
  createNodeFromTemplate('i2c_master', 'I2C_PMIC', pos(C4, R3), { pinId: 'J3-18', pinFunc: 'I2C2_SDA' }),
];
const mcuEdges: StudioEdge[] = [
  edge('m-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND'),
  edge('m-2', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND'),
  edge('m-3', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND'),
  edge('m-4', 'VPSS_0', 'chn0_rgb', 'TPU_Motion', 'img_in', 'VPSS_CHN', 'DMA_PULL', 'DMA 320²'),
  edge('m-5', 'VPSS_0', 'chn1_nv21', 'OSD_0', 'video_in', 'VPSS_CHN', 'HW_BIND'),
  edge('m-6', 'TPU_Motion', 'tensor_out', 'NMS_0', 'tensor_in', 'TPU_TENSOR', 'DMA_PULL'),
  edge('m-7', 'NMS_0', 'boxes_out', 'OSD_0', 'overlay_in', 'BBOX_DATA', 'DMA_PULL'),
  edge('m-8', 'OSD_0', 'video_out', 'VENC_0', 'venc_in', 'BITSTREAM', 'HW_BIND'),
  edge('m-9', 'VENC_0', 'h264_out', 'RTSP_0', 'stream_in', 'BITSTREAM', 'HW_BIND'),
  edge('m-10', 'NMS_0', 'target_out', 'IPC_Wake', 'ipc_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('m-11', 'IPC_Wake', 'ipc_out', 'MCU8051_0', 'cmd_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('m-12', 'GPIO_PIR', 'irq_out', 'MCU8051_0', 'irq_in', 'IRQ', 'BUS_WIRE', 'PIR IRQ'),
  edge('m-13', 'ADC_Bat', 'sig_out', 'I2C_PMIC', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE', 'Batt'),
];

// 20. SG2000 Full-Stack Showcase (All Subsystems)
const fullstackNodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', pos(C0, R0), { resolution: '1920x1080', fps: 30 }),
  createNodeFromTemplate('vi_input', 'VI_0', pos(C1, R0), { resolution: '1920x1080', fps: 30 }),
  createNodeFromTemplate('isp_proc', 'ISP_0', pos(C2, R0), { resolution: '1920x1080', enable3A: true, enable3DNR: true }),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', pos(C3, R0), { chn0Resolution: '640x640', chn1Resolution: '1920x1080' }),

  createNodeFromTemplate('tpu_model', 'TPU_0', pos(C0, R1)),
  createNodeFromTemplate('nms_postproc', 'NMS_0', pos(C1, R1)),
  createNodeFromTemplate('object_tracker', 'TRK_0', pos(C2, R1), { trackerType: 'ByteTrack' }),
  createNodeFromTemplate('osd_overlay', 'OSD_0', pos(C3, R1)),

  createNodeFromTemplate('mailbox_ipc', 'IPC_Main', pos(C0, R2)),
  createNodeFromTemplate('freertos_task', 'Task_RT', pos(C1, R2), { priority: 4, periodMs: 20 }),
  createNodeFromTemplate('venc_enc', 'VENC_0', pos(C2, R2), { codec: 'H.264', bitrateKbps: 2048 }),
  createNodeFromTemplate('rtsp_server', 'RTSP_0', pos(C3, R2), { rtspPath: '/showcase' }),

  createNodeFromTemplate('mcu8051_loop', 'MCU8051_0', pos(C0, R3), { loopHz: 50, mcuMode: 'LOW_POWER_WAKE' }),
  createNodeFromTemplate('pwm_out', 'PWM_0', pos(C1, R3), { pinId: 'J3-7', pinFunc: 'PWM_4' }),
  createNodeFromTemplate('i2c_master', 'I2C_0', pos(C2, R3), { pinId: 'J3-18', pinFunc: 'I2C2_SDA' }),
  createNodeFromTemplate('uart_comm', 'UART_0', pos(C3, R3), { pinId: 'J3-20', pinFunc: 'UART1_TX' }),
];
const fullstackEdges: StudioEdge[] = [
  edge('f20-1', 'Cam_1', 'mipi_out', 'VI_0', 'mipi_in', 'MIPI_RAW', 'HW_BIND'),
  edge('f20-2', 'VI_0', 'vi_out', 'ISP_0', 'vi_in', 'VI_FRAME', 'HW_BIND'),
  edge('f20-3', 'ISP_0', 'isp_out', 'VPSS_0', 'isp_in', 'ISP_YUV', 'HW_BIND'),
  edge('f20-4', 'VPSS_0', 'chn0_rgb', 'TPU_0', 'img_in', 'VPSS_CHN', 'DMA_PULL', 'DMA 640²'),
  edge('f20-5', 'VPSS_0', 'chn1_nv21', 'OSD_0', 'video_in', 'VPSS_CHN', 'HW_BIND'),
  edge('f20-6', 'TPU_0', 'tensor_out', 'NMS_0', 'tensor_in', 'TPU_TENSOR', 'DMA_PULL'),
  edge('f20-7', 'NMS_0', 'boxes_out', 'TRK_0', 'boxes_in', 'BBOX_DATA', 'DMA_PULL'),
  edge('f20-8', 'TRK_0', 'tracked_out', 'OSD_0', 'overlay_in', 'BBOX_DATA', 'DMA_PULL'),
  edge('f20-9', 'OSD_0', 'video_out', 'VENC_0', 'venc_in', 'BITSTREAM', 'HW_BIND'),
  edge('f20-10', 'VENC_0', 'h264_out', 'RTSP_0', 'stream_in', 'BITSTREAM', 'HW_BIND'),
  edge('f20-11', 'TRK_0', 'target_ipc', 'IPC_Main', 'ipc_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('f20-12', 'IPC_Main', 'ipc_out', 'Task_RT', 'cmd_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('f20-13', 'Task_RT', 'irq_out', 'MCU8051_0', 'irq_in', 'IRQ', 'BUS_WIRE', 'WAKE'),
  edge('f20-14', 'Task_RT', 'hw_out', 'PWM_0', 'pwm_in', 'HW_SIGNAL', 'BUS_WIRE'),
  edge('f20-15', 'Task_RT', 'hw_out', 'I2C_0', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE'),
  edge('f20-16', 'I2C_0', 'sig_out', 'UART_0', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE'),
];

export const STUDIO_PRESETS: PresetDefinition[] = [
  // ---- SIMPLE (6) ----
  {
    id: 'blink-onboard-led',
    name: 'Blink On-Board LED (8051)',
    level: 'simple',
    description: 'Minimal bare-metal 8051 heartbeat toggling the Milk-V Duo S status LED at 2 Hz.',
    nodes: blinkLedNodes,
    edges: blinkLedEdges,
  },
  {
    id: 'gpio-button-led',
    name: 'GPIO Button & Status LED',
    level: 'simple',
    description: 'Pull-up push button interrupt routed through 8051 loop to drive a GPIO status LED.',
    nodes: gpioBtnNodes,
    edges: gpioBtnEdges,
  },
  {
    id: 'pwm-servo-sweep',
    name: 'PWM Servo Sweep (FreeRTOS)',
    level: 'simple',
    description: 'Little Core FreeRTOS task receiving CMDQU angle commands to drive 50 Hz servo PWM_4.',
    nodes: pwmServoNodes,
    edges: pwmServoEdges,
  },
  {
    id: 'uart-telemetry-logger',
    name: 'UART Telemetry Logger',
    level: 'simple',
    description: 'Periodic FreeRTOS task streaming serial telemetry frames over UART1 (115200 8N1).',
    nodes: uartLogNodes,
    edges: uartLogEdges,
  },
  {
    id: 'i2c-sensor-reader',
    name: 'I2C Sensor Reader (BME280)',
    level: 'simple',
    description: 'Poll an I2C2 environmental sensor (0x76 @ 400 kHz) and forward readings to UART1.',
    nodes: i2cSensNodes,
    edges: i2cSensEdges,
  },
  {
    id: 'adc-battery-monitor',
    name: 'ADC Battery Monitor (12-bit)',
    level: 'simple',
    description: 'Sample 1.8V SARADC_CH1 battery rail and trigger a PWM buzzer alert on low voltage.',
    nodes: adcBatNodes,
    edges: adcBatEdges,
  },

  // ---- INTERMEDIATE (7) ----
  {
    id: 'ov5647-raw-capture',
    name: 'OV5647 Raw Camera Capture (VI)',
    level: 'intermediate',
    description: 'Direct 2-lane MIPI-CSI capture from OV5647 into SG2000 Video Input (VI) buffers.',
    nodes: rawCapNodes,
    edges: rawCapEdges,
  },
  {
    id: 'camera-isp-vpss',
    name: 'Camera Pipeline (VI → ISP → VPSS)',
    level: 'intermediate',
    description: 'Hardware-bound 1080p pipeline with 3A/3DNR ISP and dual-channel VPSS scaler.',
    nodes: camIspVpssNodes,
    edges: camIspVpssEdges,
  },
  {
    id: 'h264-rtsp-ipcam',
    name: 'H.264 RTSP IP Camera',
    level: 'intermediate',
    description: '1080p30 IP camera with OSD timestamp overlay, CBR H.264 encoder, and RTSP server.',
    nodes: rtspH264Nodes,
    edges: rtspH264Edges,
  },
  {
    id: 'h265-rtsp-osd',
    name: 'H.265 Stream + OSD HUD',
    level: 'intermediate',
    description: 'Low-bitrate 720p25 H.265 stream with Dehaze ISP and corner OSD telemetry HUD.',
    nodes: rtspH265Nodes,
    edges: rtspH265Edges,
  },
  {
    id: 'vpss-mjpeg-snapshot',
    name: 'Dual-Chn VPSS + MJPEG Stream',
    level: 'intermediate',
    description: 'Multi-channel VPSS (chn0/chn1/chn2) feeding low-latency MJPEG encoding over RTSP.',
    nodes: mjpegNodes,
    edges: mjpegEdges,
  },
  {
    id: 'spi-display-i2c-hub',
    name: 'SPI Display & I2C Control Hub',
    level: 'intermediate',
    description: 'FreeRTOS UI controller driving a 20 MHz SPI2 LCD, PWM backlight, and I2C touch panel.',
    nodes: spiI2cNodes,
    edges: spiI2cEdges,
  },
  {
    id: 'mailbox-ipc-heartbeat',
    name: 'Big/Little Core Mailbox Heartbeat',
    level: 'intermediate',
    description: 'Three-domain heartbeat bridging Linux Mailbox IPC → FreeRTOS → 8051 status LED.',
    nodes: ipcHeartbeatNodes,
    edges: ipcHeartbeatEdges,
  },

  // ---- ADVANCE (7) ----
  {
    id: 'ov5647-ai-rtsp-pwm',
    name: 'OV5647 AI + RTSP + FreeRTOS PWM',
    level: 'advance',
    description: 'Default dual-core vision pipeline: OV5647 → VI → ISP → VPSS → TPU/NMS → OSD → H.264 RTSP with Mailbox IPC to FreeRTOS PWM.',
    nodes: defaultNodes,
    edges: defaultEdges,
  },
  {
    id: 'yolov8-tracker-rtsp',
    name: 'YOLOv8 + ByteTrack + H.265 RTSP',
    level: 'advance',
    description: 'Prebuilt TDL YOLOv8 detector with ByteTrack multi-object IDs rendered via OSD to H.265 RTSP.',
    nodes: yoloTrackNodes,
    edges: yoloTrackEdges,
  },
  {
    id: 'pan-tilt-turret',
    name: 'Autonomous Pan-Tilt Turret (Dual PWM)',
    level: 'advance',
    description: 'Closed-loop tracking turret: YOLOv8 + ByteTrack → IPC → FreeRTOS PID → dual Pan/Tilt PWM servos.',
    nodes: turretNodes,
    edges: turretEdges,
  },
  {
    id: 'smart-access-gate',
    name: 'Smart Access Gate (TPU + Relay + 8051)',
    level: 'advance',
    description: 'Face/object TPU verification with GPIO door relay, UART RFID logger, and 8051 wake trigger.',
    nodes: gateNodes,
    edges: gateEdges,
  },
  {
    id: 'industrial-inspection',
    name: 'Industrial Inspection (HDR + SPI PLC)',
    level: 'advance',
    description: '2F-HDR/Dehaze ISP, YOLOv8 + ByteTrack, H.265 RTSP, GPIO alarm, and SPI2 PLC signalling.',
    nodes: inspectionNodes,
    edges: inspectionEdges,
  },
  {
    id: 'low-power-event-cam',
    name: 'Low-Power Event Camera (8051 Wake)',
    level: 'advance',
    description: 'Battery-aware PIR/8051 wake architecture paired with 320² TPU detection, ADC/I2C PMIC, and H.265 RTSP.',
    nodes: mcuNodes,
    edges: mcuEdges,
  },
  {
    id: 'sg2000-fullstack-showcase',
    name: 'SG2000 Full-Stack Showcase',
    level: 'advance',
    description: 'Complete heterogeneous demo combining VI/ISP/VPSS, TPU/NMS/ByteTrack, OSD, H.264 RTSP, IPC, FreeRTOS, 8051, PWM, I2C & UART.',
    nodes: fullstackNodes,
    edges: fullstackEdges,
  },
];

export const DEFAULT_PRESET =
  STUDIO_PRESETS.find((p) => p.id === 'ov5647-ai-rtsp-pwm') ?? STUDIO_PRESETS[0];
