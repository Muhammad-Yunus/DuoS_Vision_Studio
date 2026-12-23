import { PresetDefinition, StudioEdge, StudioNode } from './types.ts';
import { createNodeFromTemplate } from './nodeCatalog.ts';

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

// Default Preset: "OV5647 AI + RTSP + FreeRTOS PWM" (clean 4-row schematic grid with 60px gutters & 74px corridors)
const defaultNodes: StudioNode[] = [
  // Row 1: Cam_1 -> VI_0 -> ISP_0 -> VPSS_0
  createNodeFromTemplate('ov5647_cam', 'Cam_1', { x: 20, y: 20 }),
  createNodeFromTemplate('vi_input', 'VI_0', { x: 272, y: 20 }),
  createNodeFromTemplate('isp_proc', 'ISP_0', { x: 524, y: 20 }),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', { x: 776, y: 20 }),

  // Row 2: TPU_0 -> NMS_0 -> OSD_0
  createNodeFromTemplate('tpu_model', 'TPU_0', { x: 272, y: 200 }),
  createNodeFromTemplate('nms_postproc', 'NMS_0', { x: 524, y: 200 }),
  createNodeFromTemplate('osd_overlay', 'OSD_0', { x: 776, y: 200 }),

  // Row 3: VENC_0 -> RTSP_0
  createNodeFromTemplate('venc_enc', 'VENC_0', { x: 524, y: 380 }),
  createNodeFromTemplate('rtsp_server', 'RTSP_0', { x: 776, y: 380 }),

  // Row 4: IPC_Bridge_0 -> Task_LC_0 -> PWM_0
  createNodeFromTemplate('mailbox_ipc', 'IPC_Bridge_0', { x: 272, y: 560 }),
  createNodeFromTemplate('freertos_task', 'Task_LC_0', { x: 524, y: 560 }),
  createNodeFromTemplate('pwm_out', 'PWM_0', { x: 776, y: 560 }, { pinId: 'J3-7', pinFunc: 'PWM_4' }),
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

// Preset 2: "Smart Industrial Inspection"
const inspectionNodes: StudioNode[] = [
  createNodeFromTemplate('ov5647_cam', 'Cam_1', { x: 20, y: 20 }, { resolution: '1920x1080', fps: 25 }),
  createNodeFromTemplate('vi_input', 'VI_0', { x: 272, y: 20 }, { resolution: '1920x1080' }),
  createNodeFromTemplate('isp_proc', 'ISP_0', { x: 524, y: 20 }, { enableHDR: true, enableDehaze: true }),
  createNodeFromTemplate('vpss_proc', 'VPSS_0', { x: 776, y: 20 }),
  createNodeFromTemplate('yolov8_detector', 'YOLO_0', { x: 20, y: 210 }),
  createNodeFromTemplate('object_tracker', 'TRK_0', { x: 272, y: 210 }),
  createNodeFromTemplate('osd_overlay', 'OSD_0', { x: 524, y: 210 }),
  createNodeFromTemplate('venc_enc', 'VENC_0', { x: 776, y: 210 }, { codec: 'H.265', bitrateKbps: 3072 }),
  createNodeFromTemplate('mailbox_ipc', 'IPC_Bridge_0', { x: 20, y: 400 }),
  createNodeFromTemplate('freertos_task', 'Task_LC_0', { x: 272, y: 400 }),
  createNodeFromTemplate('gpio_pin', 'GPIO_Alarm', { x: 524, y: 400 }, { pinId: 'J4-30', pinFunc: 'GPIOB_13' }),
  createNodeFromTemplate('rtsp_server', 'RTSP_0', { x: 776, y: 400 }, { rtspPath: '/inspect' }),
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
];

// Preset 3: "8051 Low-Power Wake & Sensor Hub"
const mcuNodes: StudioNode[] = [
  createNodeFromTemplate('adc_read', 'ADC_0', { x: 20, y: 140 }, { pinId: 'J3-16', pinFunc: 'ADC1' }),
  createNodeFromTemplate('mcu8051_loop', 'MCU8051_0', { x: 272, y: 140 }),
  createNodeFromTemplate('gpio_pin', 'GPIO_Wake', { x: 524, y: 30 }, { pinId: 'J4-47', pinFunc: 'PWR_GPIO_0' }),
  createNodeFromTemplate('i2c_master', 'I2C_Sens', { x: 524, y: 240 }, { pinId: 'J3-18', pinFunc: 'I2C2_SDA' }),
  createNodeFromTemplate('mailbox_ipc', 'IPC_Wake', { x: 272, y: 410 }),
  createNodeFromTemplate('freertos_task', 'Task_LC_0', { x: 524, y: 410 }),
  createNodeFromTemplate('pwm_out', 'PWM_LED', { x: 776, y: 410 }, { pinId: 'J3-14', pinFunc: 'PWM_0' }),
];

const mcuEdges: StudioEdge[] = [
  edge('m-1', 'ADC_0', 'sig_out', 'MCU8051_0', 'cmd_in', 'HW_SIGNAL', 'BUS_WIRE'),
  edge('m-2', 'MCU8051_0', 'io_out', 'GPIO_Wake', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE'),
  edge('m-3', 'MCU8051_0', 'io_out', 'I2C_Sens', 'sig_in', 'HW_SIGNAL', 'BUS_WIRE'),
  edge('m-4', 'Task_LC_0', 'irq_out', 'MCU8051_0', 'irq_in', 'IRQ', 'BUS_WIRE', 'WAKE_IRQ'),
  edge('m-5', 'IPC_Wake', 'ipc_out', 'Task_LC_0', 'cmd_in', 'IPC_MSG', 'IPC_QUEUE'),
  edge('m-6', 'Task_LC_0', 'hw_out', 'PWM_LED', 'pwm_in', 'HW_SIGNAL', 'BUS_WIRE'),
];

export const STUDIO_PRESETS: PresetDefinition[] = [
  {
    id: 'ov5647-ai-rtsp-pwm',
    name: 'OV5647 AI + RTSP + FreeRTOS PWM',
    description: 'Full SG2000 dual-core vision pipeline: OV5647 → VI → ISP → VPSS → TPU/NMS → OSD → H.264 RTSP with Mailbox IPC to FreeRTOS PWM.',
    nodes: defaultNodes,
    edges: defaultEdges,
  },
  {
    id: 'industrial-inspection',
    name: 'Smart Industrial Inspection (H.265)',
    description: 'HDR/Dehaze ISP with YOLOv8 TDL Detector, ByteTrack object tracking, H.265 RTSP, and FreeRTOS GPIO alarm output.',
    nodes: inspectionNodes,
    edges: inspectionEdges,
  },
  {
    id: 'mcu8051-wake-hub',
    name: '8051 Low-Power Wake & Sensor Hub',
    description: 'Bare-metal 8051 sensor polling loop bridged with FreeRTOS PWM LED indicator and ADC monitoring.',
    nodes: mcuNodes,
    edges: mcuEdges,
  },
];

export const DEFAULT_PRESET = STUDIO_PRESETS[0];
