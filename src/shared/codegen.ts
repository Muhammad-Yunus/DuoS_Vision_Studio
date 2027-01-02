import { StudioEdge, StudioNode } from './types.ts';
import { calculateIonBudget } from './drc.ts';
import { PIN_BY_ID } from './pinout.ts';
import { generateDirectYuvOsdC, generateMqttClientC } from './osdCodegen.ts';
import { normalizeClassLabels, normalizeEnabledClassIds } from './classLabels.ts';

const AI_DETECTOR_TYPES = new Set(['tpu_model', 'yolov8_detector', 'scrfd_detector']);

export interface BigCoreBuildRequirements {
  usesOv5647: boolean;
  usesTdl: boolean;
  usesCviBin: boolean;
}

export function deriveBigCoreBuildRequirements(
  nodes: StudioNode[],
  srcContent: string
): BigCoreBuildRequirements {
  const graphTypes = new Set(nodes.map((n) => n.data.typeId));
  return {
    usesOv5647: graphTypes.has('ov5647_cam') || /\bstSnsOv5647_Obj\b/.test(srcContent),
    usesTdl:
      [...AI_DETECTOR_TYPES].some((typeId) => graphTypes.has(typeId)) ||
      /^\s*#\s*include\s+[<"]cvi_tdl\.h[>"]/m.test(srcContent),
    usesCviBin: graphTypes.has('isp_proc') || /\bCVI_BIN_ImportBinData\b/.test(srcContent),
  };
}

function topoSort(nodes: StudioNode[], edges: StudioEdge[]): StudioNode[] {
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    if (nodeMap.has(e.source) && nodeMap.has(e.target)) {
      adj.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  const ordered: StudioNode[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    const node = nodeMap.get(id);
    if (node) ordered.push(node);
    for (const nxt of adj.get(id) ?? []) {
      const nextDeg = (inDegree.get(nxt) ?? 1) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) queue.push(nxt);
    }
  }
  for (const n of nodes) {
    if (!ordered.some((o) => o.id === n.id)) ordered.push(n);
  }
  return ordered;
}

function parseRes(res?: string, defaultW = 1920, defaultH = 1080): { w: number; h: number } {
  if (!res) return { w: defaultW, h: defaultH };
  const m = String(res).match(/(\d+)\s*[xX]\s*(\d+)/);
  if (!m) return { w: defaultW, h: defaultH };
  const w = Math.max(64, Math.min(4096, parseInt(m[1], 10)));
  const h = Math.max(64, Math.min(4096, parseInt(m[2], 10)));
  return { w, h };
}

function escapeCString(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, ' ');
}

function sanitizeCIdent(val: string, fallback: string): string {
  const cleaned = val.replace(/[^a-zA-Z0-9_]/g, '_');
  if (!cleaned || /^[0-9]/.test(cleaned)) return fallback;
  return cleaned;
}

function sanitizeShellToken(val: string): string {
  return val.replace(/[^a-zA-Z0-9_/-]/g, '');
}

export function generateProjectFiles(
  projectName: string,
  nodes: StudioNode[],
  edges: StudioEdge[]
): Record<string, string> {
  const sorted = topoSort(nodes, edges);
  const ion = calculateIonBudget(nodes);

  const camNode = sorted.find((n) => n.data.typeId === 'ov5647_cam');
  const viNode = sorted.find((n) => n.data.typeId === 'vi_input');
  const ispNode = sorted.find((n) => n.data.typeId === 'isp_proc');
  const vpssNode = sorted.find((n) => n.data.typeId === 'vpss_proc');
  const tpuNode = sorted.find((n) => AI_DETECTOR_TYPES.has(n.data.typeId));
  const isScrfd = tpuNode?.data.typeId === 'scrfd_detector';
  // TDL post-process template. YOLOv10/v11 heads (DFL end2end, [1,4+N,8400])
  // do NOT match the YOLOv8 template's expected output layout, so opening a
  // YOLOv11 .cvimodel with the YOLOv8 template fails in onModelOpened with
  // 0xc0010102 (EN_CVI_TDL_FAILED_OPEN_MODEL, "stride not equal"). Select the
  // matching template from the node config (default yolov8 for backward compat).
  const rawModelPath = String(tpuNode?.data.config.modelPath ?? '').toLowerCase();
  const configuredArch = String(tpuNode?.data.config.modelArch ?? '').toLowerCase();
  const inferredArchFromPath = /yolo[v_-]?11/.test(rawModelPath)
    ? 'yolov11'
    : /yolo[v_-]?10/.test(rawModelPath)
      ? 'yolov10'
      : '';
  const modelArch =
    configuredArch && configuredArch !== 'yolov8'
      ? configuredArch
      : inferredArchFromPath || configuredArch || 'yolov8';
  const tdlModelEnum = isScrfd
    ? 'CVI_TDL_SUPPORTED_MODEL_SCRFDFACE'
    : modelArch === 'yolov11'
      ? 'CVI_TDL_SUPPORTED_MODEL_YOLOV11_DETECTION'
      : modelArch === 'yolov10'
        ? 'CVI_TDL_SUPPORTED_MODEL_YOLOV10_DETECTION'
        : 'CVI_TDL_SUPPORTED_MODEL_YOLOV8_DETECTION';
  const numClasses = Math.max(1, parseInt(String(tpuNode?.data.config.numClasses ?? '1'), 10) || 1);
  const isYoloDetection = !isScrfd;
  const classLabels = isYoloDetection ? normalizeClassLabels(tpuNode?.data.config.classLabels) : [];
  const enabledClassIds = isYoloDetection
    ? normalizeEnabledClassIds(tpuNode?.data.config.enabledClassIds, classLabels.length)
    : null;
  const hasClassFilter = Boolean(enabledClassIds !== null && classLabels.length > 0);
  const classLabelsBlock = isYoloDetection
    ? `
${
  classLabels.length > 0
    ? `static const char *const g_class_labels[] = {
${classLabels.map((lbl) => `    "${escapeCString(lbl)}"`).join(',\n')}
};
static const int g_class_label_count = ${classLabels.length};`
    : `static const int g_class_label_count = 0;`
}
static void resolve_class_label(int cls_id, const char *sdk_name, char *out, size_t out_sz) {
    if (!out || out_sz == 0) return;
    if (sdk_name && sdk_name[0]) {
        snprintf(out, out_sz, "%s", sdk_name);
        return;
    }
${
  classLabels.length > 0
    ? `    if (cls_id >= 0 && cls_id < g_class_label_count && g_class_labels[cls_id][0]) {
        snprintf(out, out_sz, "%s", g_class_labels[cls_id]);
        return;
    }`
    : `    (void)g_class_label_count;`
}
    snprintf(out, out_sz, "cls%d", cls_id);
}
static void json_escape_str(const char *src, char *dst, size_t dst_sz) {
    size_t j = 0;
    if (!dst || dst_sz == 0) return;
    if (!src) { dst[0] = '\\0'; return; }
    for (size_t i = 0; src[i] && j + 2 < dst_sz; i++) {
        char c = src[i];
        if (c == '"' || c == '\\\\') {
            if (j + 3 >= dst_sz) break;
            dst[j++] = '\\\\';
            dst[j++] = c;
        } else if ((unsigned char)c >= 0x20) {
            dst[j++] = c;
        }
    }
    dst[j] = '\\0';
}
${
  hasClassFilter
    ? `static int is_class_enabled(int cls_id) {
${
  enabledClassIds!.length === 0
    ? '    (void)cls_id;\n    return 0;'
    : `    static const int k_enabled[] = { ${enabledClassIds!.join(', ')} };
    for (size_t i = 0; i < sizeof(k_enabled) / sizeof(k_enabled[0]); i++) {
        if (k_enabled[i] == cls_id) return 1;
    }
    return 0;`
}
}`
    : ''
}
`
    : '';
  // Studio-generated fused-preprocess cvimodels (from the MLIR pipeline) bake the
  // 1/255 normalize into the TPU graph and must skip VPSS preprocess, while the
  // prebuilt SDK models (SCRFD face, YOLOv8 detector) are non-fused and REQUIRE
  // the VPSS 1/255 normalize. Gate the skip call to custom tpu_model nodes only.
  const isFusedCvimodel = tpuNode?.data.typeId === 'tpu_model';
  const nmsNode = sorted.find((n) => n.data.typeId === 'nms_postproc');
  const trackerNode = sorted.find((n) => n.data.typeId === 'object_tracker');
  const osdNode = sorted.find((n) => n.data.typeId === 'osd_overlay');
  const storageNode = sorted.find((n) => n.data.typeId === 'storage_recorder');
  const recStreamEdge = storageNode
    ? edges.find((e) => e.target === storageNode.id && e.targetHandle === 'stream_in')
    : undefined;
  const recTriggerConnected = storageNode
    ? edges.some((e) => e.target === storageNode.id && e.targetHandle === 'trigger_in')
    : false;
  const vencNodes = sorted.filter((n) => n.data.typeId === 'venc_enc');
  const vencNode0 = vencNodes.find((n) => n.data.instanceName === 'VENC_0');
  const vencNode1 =
    (recStreamEdge ? vencNodes.find((n) => n.id === recStreamEdge.source) : undefined) ??
    vencNodes.find((n) => n.data.instanceName === 'VENC_1');
  const vencNode2 = vencNodes.find((n) => n.data.instanceName === 'VENC_2');
  const vencNode = vencNode0; // Backward compatibility
  const rtspNode = sorted.find((n) => n.data.typeId === 'rtsp_server');
  const ipcNode = sorted.find((n) => n.data.typeId === 'mailbox_ipc');
  const taskNode = sorted.find((n) => n.data.typeId === 'freertos_task');
  const pwmNode = sorted.find((n) => n.data.typeId === 'pwm_out');
  const gpioNode = sorted.find((n) => n.data.typeId === 'gpio_pin');
  const i2cNode = sorted.find((n) => n.data.typeId === 'i2c_master');
  const spiNode = sorted.find((n) => n.data.typeId === 'spi_master');
  const uartNode = sorted.find((n) => n.data.typeId === 'uart_comm');
  const adcNode = sorted.find((n) => n.data.typeId === 'adc_read');
  const mcuNode = sorted.find((n) => n.data.typeId === 'mcu8051_loop');
  const periphNodes = sorted.filter((n) => n.data.category === 'peripherals');
  const mqttNode = sorted.find((n) => n.data.typeId === 'mqtt_publisher');
  const counterNode = sorted.find((n) => n.data.typeId === 'object_counter');
  const i2sNode = sorted.find((n) => n.data.typeId === 'i2s_audio');
  const customFnNodes = sorted.filter((n) => n.data.typeId === 'bigcore_custom_fn');
  const rtosTasks = sorted.filter((n) => n.data.typeId === 'freertos_task');
  const rtosMutexes = sorted.filter((n) => n.data.typeId === 'freertos_mutex');
  const rtosSems = sorted.filter((n) => n.data.typeId === 'freertos_semaphore');
  const rtosQueues = sorted.filter((n) => n.data.typeId === 'freertos_queue');
  const rtosTimers = sorted.filter((n) => n.data.typeId === 'freertos_timer');
  const rtosIsrs = sorted.filter((n) => n.data.typeId === 'freertos_isr');
  const mqttTopic = escapeCString(String(mqttNode?.data.config.mqttTopic ?? 'duos/detections'));
  const mqttHostCfg = escapeCString(String(mqttNode?.data.config.mqttHost ?? '127.0.0.1'));
  const mqttPortCfg = Math.max(1, Math.min(65535, Number(mqttNode?.data.config.mqttPort ?? 1883)));
  const mqttEnabledCfg = mqttNode ? Boolean(mqttNode.data.config.mqttEnabled ?? true) : true;
  const ipcFields = Array.isArray(ipcNode?.data.config.structFields) && ipcNode.data.config.structFields.length > 0
    ? ipcNode.data.config.structFields
    : [
        { name: 'class_id', type: 'uint8_t' as const, comment: 'Detected class ID' },
        { name: 'x_norm', type: 'uint8_t' as const, comment: 'Normalized X (0..255)' },
        { name: 'y_norm', type: 'uint8_t' as const, comment: 'Normalized Y (0..255)' },
        { name: 'conf_pct', type: 'uint8_t' as const, comment: 'Confidence (0..100)' },
      ];
  const ipcFieldDecls = ipcFields
    .map((f) => {
      const safeName = String(f.name || 'field').replace(/[^a-zA-Z0-9_]/g, '_') || 'field';
      const cType = f.type || 'uint8_t';
      const cmt = f.comment ? ` /* ${f.comment.replace(/\*\//g, '')} */` : '';
      return `        ${cType} ${safeName};${cmt}`;
    })
    .join('\n');

  const sensorName = escapeCString(String(camNode?.data.config.sensor ?? 'OV5647'));
  const useOv5647 = !camNode || sensorName.toUpperCase().includes('OV5647');
  const camRes = parseRes(
    viNode?.data.config.resolution ?? camNode?.data.config.resolution,
    1920,
    1080
  );
  const viDevId = Math.max(0, Math.min(1, Number(viNode?.data.config.viDevId ?? 0)));
  const viChnId = Math.max(0, Math.min(1, Number(viNode?.data.config.viChnId ?? 0)));

  const vpssMirror = vpssNode?.data.config.mirror ? 1 : 0;
  const vpssFlip = vpssNode?.data.config.flip ? 1 : 0;

  const chn0Res = parseRes(
    vpssNode?.data.config.chn0Resolution,
    isScrfd ? 768 : 640,
    isScrfd ? 432 : 640
  );
  const chn1Res = parseRes(vpssNode?.data.config.chn1Resolution, 1920, 1080);
  const chn2Enabled = Boolean(vpssNode?.data.config.chn2Enabled);
  const chn2Res = parseRes(vpssNode?.data.config.chn2Resolution, 640, 360);
  const chn0FormatRaw = String(vpssNode?.data.config.chn0Format ?? 'RGB_888_PLANAR');
  const chn1FormatRaw = String(vpssNode?.data.config.chn1Format ?? 'NV21');
  const chn2FormatRaw = String(vpssNode?.data.config.chn2Format ?? 'NV21');

  const mapPixelFormat = (fmt: string, fallback: string) => {
    switch (fmt.toUpperCase()) {
      case 'NV21':
        return 'PIXEL_FORMAT_NV21';
      case 'NV12':
        return 'PIXEL_FORMAT_NV12';
      case 'YUV420P':
        return 'PIXEL_FORMAT_YUV_PLANAR_420';
      case 'RGB_888_PLANAR':
      case 'RGB888_PLANAR':
        return 'PIXEL_FORMAT_RGB_888_PLANAR';
      case 'RGB_888':
      case 'RGB888':
        return 'PIXEL_FORMAT_RGB_888';
      case 'ARGB1555':
      case 'ARGB_1555':
        return 'PIXEL_FORMAT_ARGB_1555';
      case 'ARGB8888':
      case 'ARGB_8888':
        return 'PIXEL_FORMAT_ARGB_8888';
      default:
        return fallback;
    }
  };

  const viRawFormatRaw = String(viNode?.data.config.rawFormat ?? 'RAW12').toUpperCase();
  const viRawIs10Bit = viRawFormatRaw === 'RAW10';
  const viRawPixFmt = viRawIs10Bit ? 'PIXEL_FORMAT_RGB_BAYER_10BPP' : 'PIXEL_FORMAT_RGB_BAYER_12BPP';
  const viBitWidth = viRawIs10Bit ? 'DATA_BITWIDTH_10' : 'DATA_BITWIDTH_12';
  const viChnPixFmt = 'PIXEL_FORMAT_NV21';
  const chn0PixFmt = mapPixelFormat(chn0FormatRaw, 'PIXEL_FORMAT_RGB_888_PLANAR');
  const chn1PixFmt = mapPixelFormat(chn1FormatRaw, 'PIXEL_FORMAT_NV21');
  const chn2PixFmt = mapPixelFormat(chn2FormatRaw, 'PIXEL_FORMAT_NV21');
  const osdPixFmt = mapPixelFormat(
    String(osdNode?.data.config.pixelFormat ?? 'ARGB_1555'),
    'PIXEL_FORMAT_ARGB_1555'
  );
  const osdPosition = escapeCString(String(osdNode?.data.config.osdPosition ?? 'TOP_LEFT'));
  const osdFontSize = Math.max(12, Math.min(48, Number(osdNode?.data.config.osdFontSize ?? 20)));
  const osdShowBbox =
    osdNode?.data.config.showBbox === false || osdNode?.data.config.drawBoxes === false ? 0 : 1;
  const osdShowLabels = osdNode?.data.config.drawLabels === false ? 0 : 1;
  const osdShowHud =
    osdNode?.data.config.showFpsHud === false || osdNode?.data.config.drawFps === false ? 0 : 1;
  const osdMode = osdNode?.data.config.osdMode === 'mqtt_only' ? 'mqtt_only' : 'direct_yuv';
  const osdEnabledInit = osdMode === 'direct_yuv' ? 1 : 0;
  const osdLayers = osdNode?.data.config.osdLayers;

  const ispWdrMode = String(ispNode?.data.config.ispWdrMode ?? 'NONE');
  const ispWdrModeC = ispWdrMode === '2F_HDR' ? 'WDR_MODE_2To1_FRAME' : 'WDR_MODE_NONE';
  const ispEnable3A = ispNode?.data.config.enable3A !== false;
  const ispEnable3DNR = ispNode?.data.config.enable3DNR !== false;
  const ispEnableDehaze = Boolean(ispNode?.data.config.enableDehaze);
  const fps = Math.max(
    1,
    Math.min(120, Number(vencNode?.data.config.fps ?? viNode?.data.config.fps ?? camNode?.data.config.fps ?? 30))
  );
  const codec = vencNode?.data.config.codec ?? 'H.264';
  const rcMode = vencNode?.data.config.rcMode ?? 'CBR';
  const vencRes = parseRes(vencNode?.data.config.resolution ?? vpssNode?.data.config.chn1Resolution, chn1Res.w, chn1Res.h);
  const payloadType =
    codec === 'H.265' ? 'PT_H265' : codec === 'MJPEG' ? 'PT_MJPEG' : 'PT_H264';

  const conf = Math.max(
    0.05,
    Math.min(
      0.99,
      Number(nmsNode?.data.config.confidence ?? tpuNode?.data.config.confidence ?? (isScrfd ? 0.5 : 0.65))
    )
  );
  const iou = Math.max(
    0.05,
    Math.min(0.99, Number(nmsNode?.data.config.iouThreshold ?? tpuNode?.data.config.iouThreshold ?? 0.45))
  );
  const maxDetections = Math.max(1, Math.min(300, Number(nmsNode?.data.config.maxDetections ?? 50)));
  const classAwareNms = nmsNode?.data.config.classAwareNms === false ? 0 : 1;
  const tpuQuant = escapeCString(String(tpuNode?.data.config.quantization ?? 'INT8'));
  const tpuInputSize = escapeCString(
    String(tpuNode?.data.config.inputSize ?? (isScrfd ? '768x432' : '640x640'))
  );
  const trackerType = escapeCString(String(trackerNode?.data.config.trackerType ?? 'ByteTrack'));
  const trackerMaxMissed = Math.max(1, Math.min(300, Number(trackerNode?.data.config.maxMissedFrames ?? 30)));
  const trackerMinHits = Math.max(1, Math.min(30, Number(trackerNode?.data.config.minTrackHits ?? 3)));

  const bitrateKbps = Math.max(128, Math.min(16384, Number(vencNode?.data.config.bitrateKbps ?? 2048)));
  const gop = Math.max(1, Math.min(300, Number(vencNode?.data.config.gop ?? 30)));
  const rtspPort = Math.max(1, Math.min(65535, Number(rtspNode?.data.config.rtspPort ?? 554)));
  const rtspPath = escapeCString(String(rtspNode?.data.config.rtspPath ?? '/live'));
  const rtspMaxClients = Math.max(1, Math.min(16, Number(rtspNode?.data.config.maxClients ?? 4)));
  const defaultModelPath = isScrfd
    ? '/mnt/data/models/scrfd_768_432_int8_1x.cvimodel'
    : '/mnt/data/models/yolov8n_int8.cvimodel';
  const modelPath = escapeCString(String(tpuNode?.data.config.modelPath ?? defaultModelPath));
  const safeProjectName = escapeCString(projectName);

  const structName = sanitizeCIdent(String(ipcNode?.data.config.structName ?? 'target_msg_t'), 'target_msg_t');
  const cmdId = Math.max(0, Math.min(255, Number(ipcNode?.data.config.cmdId ?? 0x01)));
  const ipcTimeoutMs = Math.max(0, Math.min(10000, Number(ipcNode?.data.config.ipcTimeoutMs ?? 50)));
  const ipcBlocking = ipcNode?.data.config.ipcBlocking ? 1 : 0;

  const pipelineOrderComment = sorted
    .map((n) => `${n.data.instanceName} (${n.data.title})`)
    .join(' -> ');

  const buildVencRcConfigFor = (
    targetCodec: string,
    targetRcMode: string,
    gopExpr: string,
    fpsExpr: string,
    bitrateExpr: string,
    attrVar: string,
    indent: string
  ) => {
    if (targetCodec === 'H.265') {
      if (targetRcMode === 'VBR') {
        return `${indent}${attrVar}.stRcAttr.enRcMode = VENC_RC_MODE_H265VBR;
${indent}${attrVar}.stRcAttr.stH265Vbr.u32Gop = ${gopExpr};
${indent}${attrVar}.stRcAttr.stH265Vbr.u32StatTime = 2;
${indent}${attrVar}.stRcAttr.stH265Vbr.u32SrcFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH265Vbr.fr32DstFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH265Vbr.u32MaxBitRate = ${bitrateExpr};`;
      }
      if (targetRcMode === 'AVBR') {
        return `${indent}${attrVar}.stRcAttr.enRcMode = VENC_RC_MODE_H265AVBR;
${indent}${attrVar}.stRcAttr.stH265AVbr.u32Gop = ${gopExpr};
${indent}${attrVar}.stRcAttr.stH265AVbr.u32StatTime = 2;
${indent}${attrVar}.stRcAttr.stH265AVbr.u32SrcFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH265AVbr.fr32DstFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH265AVbr.u32MaxBitRate = ${bitrateExpr};`;
      }
      return `${indent}${attrVar}.stRcAttr.enRcMode = VENC_RC_MODE_H265CBR;
${indent}${attrVar}.stRcAttr.stH265Cbr.u32Gop = ${gopExpr};
${indent}${attrVar}.stRcAttr.stH265Cbr.u32StatTime = 2;
${indent}${attrVar}.stRcAttr.stH265Cbr.u32SrcFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH265Cbr.fr32DstFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH265Cbr.u32BitRate = ${bitrateExpr};`;
    }
    if (targetCodec === 'MJPEG') {
      if (targetRcMode === 'VBR') {
        return `${indent}${attrVar}.stRcAttr.enRcMode = VENC_RC_MODE_MJPEGVBR;
${indent}${attrVar}.stRcAttr.stMjpegVbr.u32StatTime = 2;
${indent}${attrVar}.stRcAttr.stMjpegVbr.u32SrcFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stMjpegVbr.fr32DstFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stMjpegVbr.u32MaxBitRate = ${bitrateExpr};`;
      }
      return `${indent}${attrVar}.stRcAttr.enRcMode = VENC_RC_MODE_MJPEGCBR;
${indent}${attrVar}.stRcAttr.stMjpegCbr.u32StatTime = 2;
${indent}${attrVar}.stRcAttr.stMjpegCbr.u32SrcFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stMjpegCbr.fr32DstFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stMjpegCbr.u32BitRate = ${bitrateExpr};`;
    }
    if (targetRcMode === 'VBR') {
      return `${indent}${attrVar}.stRcAttr.enRcMode = VENC_RC_MODE_H264VBR;
${indent}${attrVar}.stRcAttr.stH264Vbr.u32Gop = ${gopExpr};
${indent}${attrVar}.stRcAttr.stH264Vbr.u32StatTime = 2;
${indent}${attrVar}.stRcAttr.stH264Vbr.u32SrcFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH264Vbr.fr32DstFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH264Vbr.u32MaxBitRate = ${bitrateExpr};`;
    }
    if (targetRcMode === 'AVBR') {
      return `${indent}${attrVar}.stRcAttr.enRcMode = VENC_RC_MODE_H264AVBR;
${indent}${attrVar}.stRcAttr.stH264AVbr.u32Gop = ${gopExpr};
${indent}${attrVar}.stRcAttr.stH264AVbr.u32StatTime = 2;
${indent}${attrVar}.stRcAttr.stH264AVbr.u32SrcFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH264AVbr.fr32DstFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH264AVbr.u32MaxBitRate = ${bitrateExpr};`;
    }
    return `${indent}${attrVar}.stRcAttr.enRcMode = VENC_RC_MODE_H264CBR;
${indent}${attrVar}.stRcAttr.stH264Cbr.u32Gop = ${gopExpr};
${indent}${attrVar}.stRcAttr.stH264Cbr.u32StatTime = 2;
${indent}${attrVar}.stRcAttr.stH264Cbr.u32SrcFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH264Cbr.fr32DstFrameRate = ${fpsExpr};
${indent}${attrVar}.stRcAttr.stH264Cbr.u32BitRate = ${bitrateExpr};`;
  };
  const vencRcConfig = buildVencRcConfigFor(
    codec,
    rcMode,
    'VENC_GOP',
    'VENC_FPS',
    'VENC_BITRATE_KBPS',
    'venc_attr',
    '    '
  );
  const venc1RcConfig =
    vencNode1 && vencNode1.data.config.codec === 'H.264'
      ? buildVencRcConfigFor(
          'H.264',
          String(vencNode1.data.config.rcMode ?? 'CBR'),
          String(Math.max(1, Math.min(300, Number(vencNode1.data.config.gop ?? 30)))),
          String(Math.max(1, Math.min(120, Number(vencNode1.data.config.fps ?? 26)))),
          String(Math.max(128, Math.min(16384, Number(vencNode1.data.config.bitrateKbps ?? 1024)))),
          'venc_chn_attr',
          '        '
        )
      : '';

  const mainC = `/*
 * DuoS Vision Studio — Generated SG2000 Big Core Application
 * Project : ${safeProjectName}
 * Target  : Milk-V Duo S (Sophgo SG2000, RISC-V C906 @ 1GHz Linux)
 * Sensor  : ${sensorName} (MIPI-CSI, board config from /mnt/data/sensor_cfg.ini)
 * SDK     : Milk-V Duo Buildroot SDK V2 (CVI Media SDK + Sophgo TDL SDK)
 * Order   : ${pipelineOrderComment}
 * ION Est : ${ion.usedMb} MB / ${ion.totalMb} MB (${ion.percentage}%)
 *
 * Mailbox IPC note:
 *   cmdqu_t.param_ptr carries a 32-bit word directly over the SG2000 hardware
 *   mailbox without allocating a shared DMA buffer. Fields are packed into
 *   uint32_t [class_id:8 | x_norm:8 | y_norm:8 | conf_pct:8] so zero data is
 *   truncated between Big Core (Linux) and Little Core (FreeRTOS).
 */

#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <errno.h>
#include <signal.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/select.h>
#include <sys/stat.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <time.h>
#include <pthread.h>
#include <ctype.h>
#include <strings.h>

#include "cvi_sys.h"
#include "cvi_vb.h"
#include "cvi_vi.h"
#include "cvi_isp.h"
#include "cvi_vpss.h"
#include "cvi_venc.h"
#include "cvi_region.h"
#include "cvi_buffer.h"
${
  useOv5647
    ? `#include "cvi_ae.h"
#include "cvi_awb.h"
#include "cvi_sns_ctrl.h"
#include "cvi_mipi.h"
#ifdef HAVE_CVI_BIN
#include "cvi_bin.h"
#endif

extern ISP_SNS_OBJ_S stSnsOv5647_Obj;`
    : '/* Non-OV5647 sensor selected — static OV5647 driver omitted */'
}
${tpuNode ? '#include "cvi_tdl.h"' : '/* TPU/TDL node not present — cvi_tdl.h omitted */'}

#define MAILBOX_DEV_PATH    "/dev/cvi-rtos-cmdqu"
#define CMDQU_SEND          _IOW('r', 1, struct cmdqu_t)
#define IPC_CMD_ID          0x${cmdId.toString(16).padStart(2, '0')}
#define IPC_TIMEOUT_MS      ${ipcTimeoutMs}
#define IPC_BLOCKING        ${ipcBlocking}

#define SENSOR_NAME         "${sensorName}"
#define VI_DEV_ID           ${viDevId}
#define VI_CHN_ID           ${viChnId}
#define VI_WIDTH            ${camRes.w}
#define VI_HEIGHT           ${camRes.h}
#define VI_FPS              ${fps}
#define VI_RAW_PIX_FMT      ${viRawPixFmt}
#define VI_RAW_BIT_WIDTH    ${viBitWidth}
#define ISP_WDR_MODE        ${ispWdrModeC}
#define ISP_ENABLE_3A       ${ispEnable3A ? 1 : 0}
#define ISP_ENABLE_3DNR     ${ispEnable3DNR ? 1 : 0}
#define ISP_ENABLE_DEHAZE   ${ispEnableDehaze ? 1 : 0}
#define VPSS_CHN0_W         ${chn0Res.w}
#define VPSS_CHN0_H         ${chn0Res.h}
#define VPSS_CHN1_W         ${chn1Res.w}
#define VPSS_CHN1_H         ${chn1Res.h}
#define VPSS_CHN2_ENABLED   ${chn2Enabled ? 1 : 0}
#define VPSS_CHN2_W         ${chn2Res.w}
#define VPSS_CHN2_H         ${chn2Res.h}
#define MODEL_PATH          "${modelPath}"
#define MODEL_QUANT         "${tpuQuant}"
#define MODEL_INPUT_SIZE    "${tpuInputSize}"
#define CONF_THRESHOLD      ${conf.toFixed(2)}f
#define IOU_THRESHOLD       ${iou.toFixed(2)}f
#define NMS_MAX_DETECTIONS  ${maxDetections}
#define NMS_CLASS_AWARE     ${classAwareNms}
#define TRACKER_TYPE        "${trackerType}"
#define TRACKER_MAX_MISSED  ${trackerMaxMissed}
#define TRACKER_MIN_HITS    ${trackerMinHits}
#define MQTT_ENABLED        ${mqttEnabledCfg ? 1 : 0}
#define MQTT_HOST           "${mqttHostCfg}"
#define MQTT_PORT           ${mqttPortCfg}
#define MQTT_TOPIC          "${mqttTopic}"
${
  storageNode
    ? `#define REC_ENABLED         1
#define REC_MODE            "${escapeCString(String(storageNode.data.config.recordMode ?? 'SNAPSHOT'))}"
#define REC_DIR             "${escapeCString(String(storageNode.data.config.recordDir ?? '/mnt/data/recordings'))}"
#define REC_TRIGGER_CONNECTED ${recTriggerConnected ? 1 : 0}
#define REC_INTERVAL_SEC    ${Math.max(1, Number(storageNode.data.config.recordIntervalSec ?? 5))}
#define REC_DURATION_SEC    ${Math.max(1, Math.min(3600, Number(storageNode.data.config.recordDurationSec ?? 30)))}
#define REC_MAX_FILES       ${Math.max(1, Number(storageNode.data.config.maxFiles ?? 200))}`
    : '#define REC_ENABLED         0'
}
${
  i2sNode
    ? `#define I2S_ENABLED         1
#define I2S_SAMPLE_RATE     ${Number(i2sNode.data.config.i2sSampleRate ?? 16000)}
#define I2S_BIT_DEPTH       ${Number(i2sNode.data.config.i2sBitDepth ?? 16)}
#define I2S_CHANNELS        ${Number(i2sNode.data.config.i2sChannels ?? 1)}
#define I2S_DIR             "${escapeCString(String(i2sNode.data.config.i2sDirection ?? 'DUPLEX'))}"`
    : '#define I2S_ENABLED         0'
}
/* USER CODE BEGIN DEFINES */
/* USER CODE END DEFINES */

${
  counterNode
    ? (() => {
        const line = counterNode.data.config.countLine ?? {
          orientation: 'horizontal' as const,
          x1: 0.1,
          y1: 0.55,
          x2: 0.9,
          y2: 0.55,
          direction: 'both' as const,
        };
        const zone = Array.isArray(counterNode.data.config.countZone) && counterNode.data.config.countZone.length >= 3
          ? counterNode.data.config.countZone
          : [
              { x: 0.2, y: 0.25 },
              { x: 0.8, y: 0.25 },
              { x: 0.8, y: 0.8 },
              { x: 0.2, y: 0.8 },
            ];
        const dirEnum = line.direction === 'left_to_right' ? 1 : line.direction === 'right_to_left' ? 2 : 0;
        const zoneXs = zone.map((p) => `${Number(p.x).toFixed(4)}f`).join(', ');
        const zoneYs = zone.map((p) => `${Number(p.y).toFixed(4)}f`).join(', ');
        return `/* Real Line & Zone Counter engine (mode=${counterNode.data.config.countMode ?? 'both'}) */
static volatile uint32_t g_line_in_count = 0U;
static volatile uint32_t g_line_out_count = 0U;
static volatile uint32_t g_zone_count = 0U;
static const float k_cnt_x1 = ${Number(line.x1).toFixed(4)}f, k_cnt_y1 = ${Number(line.y1).toFixed(4)}f;
static const float k_cnt_x2 = ${Number(line.x2).toFixed(4)}f, k_cnt_y2 = ${Number(line.y2).toFixed(4)}f;
static const int k_cnt_dir = ${dirEnum}; /* 0=both, 1=L->R, 2=R->L */
static const float k_zone_x[] = { ${zoneXs} };
static const float k_zone_y[] = { ${zoneYs} };
static const int k_zone_n = ${zone.length};

static int duos_point_in_zone(float px, float py) {
    int inside = 0;
    for (int i = 0, j = k_zone_n - 1; i < k_zone_n; j = i++) {
        float xi = k_zone_x[i], yi = k_zone_y[i];
        float xj = k_zone_x[j], yj = k_zone_y[j];
        int intersect = ((yi > py) != (yj > py)) &&
                        (px < (xj - xi) * (py - yi) / ((yj - yi) + 1e-6f) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

static int duos_line_side(float px, float py) {
    float cross = (k_cnt_x2 - k_cnt_x1) * (py - k_cnt_y1) - (k_cnt_y2 - k_cnt_y1) * (px - k_cnt_x1);
    return cross > 0.0f ? 1 : (cross < 0.0f ? -1 : 0);
}

static void duos_update_line_crossing(int prev_side, int curr_side) {
    if (prev_side == 0 || curr_side == 0 || prev_side == curr_side) return;
    if (prev_side < 0 && curr_side > 0) {
        if (k_cnt_dir == 0 || k_cnt_dir == 1) g_line_in_count++;
    } else if (prev_side > 0 && curr_side < 0) {
        if (k_cnt_dir == 0 || k_cnt_dir == 2) g_line_out_count++;
    }
}
`;
      })()
    : ''
}
#define VENC_WIDTH          ${vencRes.w}
#define VENC_HEIGHT         ${vencRes.h}
#define VENC_FPS            ${fps}
#define VENC_BITRATE_KBPS   ${bitrateKbps}
#define VENC_GOP            ${gop}
#define RTSP_PORT           ${rtspPort}
#define RTSP_PATH           "${rtspPath}"
#define RTSP_MAX_CLIENTS    ${rtspMaxClients}
#define OSD_POSITION        "${osdPosition}"
#define OSD_FONT_SIZE       ${osdFontSize}
#define OSD_SHOW_BBOX       ${osdShowBbox}
#define OSD_SHOW_LABELS     ${osdShowLabels}
#define OSD_SHOW_HUD        ${osdShowHud}
#define OSD_MODE_DEFAULT    ${osdEnabledInit}
#define DUOS_PID_FILE       "/tmp/duos_vision_app.pid"

/* Exact 32-bit packed mailbox payload shared with FreeRTOS Little Core */
typedef union {
    struct __attribute__((packed)) {
        uint8_t class_id;   /* [0:7]   detected class index (0..255) */
        uint8_t x_norm;     /* [8:15]  center X scaled 0..255 */
        uint8_t y_norm;     /* [16:23] center Y scaled 0..255 */
        uint8_t conf_pct;   /* [24:31] confidence 0..100 */
    } fields;
    uint32_t raw;
} ${structName};

struct cmdqu_t {
    uint8_t  ip_id;
    uint8_t  cmd_id;
    uint8_t  block;
    union {
        uint32_t mstime;
        uint32_t ret;
    } resv;
    uint32_t param_ptr;
};

static volatile sig_atomic_t g_running = 1;
static volatile sig_atomic_t g_venc_graceful_stop = 0;
static volatile int g_cleanup_done = 0;
static int g_mailbox_fd = -1;
static int g_mipi_dev_active = -1;
static int g_vi_bound_vpss = 0;
static int g_vi_dev_enabled = 0;
static int g_vi_chn_enabled = 0;
static int g_vi_pipe_created = 0;
static int g_vi_pipe_started = 0;
${
  useOv5647
    ? `static int g_ae_registered = 0;
static int g_awb_registered = 0;
static int g_sns_registered = 0;`
    : ''
}
static int g_vpss_bound_venc = 0;
static int g_vpss_started = 0;
static int g_vpss_chn_enabled[3] = { 0, 0, 0 };
static int g_venc_created = 0;
static int g_venc1_created = 0;
${
  storageNode
    ? 'static volatile int g_rec_trigger_active = REC_TRIGGER_CONNECTED ? 0 : 1;'
    : ''
}
static volatile uint64_t g_vpss_chn0_frames = 0;
static volatile CVI_S32 g_last_vpss_err = 0;

/* Live runtime parameters controllable via MQTT duos/config/set */
static volatile float g_conf_threshold = CONF_THRESHOLD;
static volatile float g_iou_threshold = IOU_THRESHOLD;
static volatile int g_ai_params_dirty = 0;
static volatile int g_osd_enabled = OSD_MODE_DEFAULT;
static volatile int g_osd_show_bbox = OSD_SHOW_BBOX;
static volatile int g_osd_show_labels = OSD_SHOW_LABELS;
static volatile int g_osd_show_hud = OSD_SHOW_HUD;

/* Real-time telemetry metrics */
static volatile float g_measured_fps = 0.0f;
static volatile float g_last_infer_ms = 0.0f;
static volatile float g_tpu_util_pct = 0.0f;
static volatile int g_mailbox_ok = 0;
static volatile float g_rtos_util_est = 0.0f;
static volatile int g_last_det_count = 0;
${tpuNode ? 'static cvitdl_handle_t g_tdl_handle = NULL;' : ''}

/* --------------------------------------------------------------------------
 * EV_TRACE per-frame monotonic profiling (zero overhead when disabled)
 * Activated only when EV_TRACE=1 or TPU_ENABLE_PMU=1 in environment.
 * Emits a single-frame snapshot (EV_TRACE_FRAME, default 30) buffered in RAM
 * and flushed to stdout at the end of that frame.
 * -------------------------------------------------------------------------- */
static int g_ev_trace_enabled = 0;
static int g_ev_trace_target_frame = 30;
static int g_ev_trace_emitted = 0;
static int g_ev_trace_emit_tpu_wall = 0;

static pthread_mutex_t g_ev_trace_mu = PTHREAD_MUTEX_INITIALIZER;
static double g_ev_last_vpss1_ms = 0.0;
static double g_ev_last_osd_ms = 0.0;
static double g_ev_last_venc_send_ms = 0.0;
static double g_ev_last_venc_get_ms = 0.0;
static double g_ev_last_rtsp_ms = 0.0;
static double g_ev_last_ipc_ms = 0.0;
static int g_ev_has_vpss1 = 0;
static int g_ev_has_osd = 0;
static int g_ev_has_venc_send = 0;
static int g_ev_has_venc_get = 0;
static int g_ev_has_rtsp = 0;
static int g_ev_has_ipc = 0;

static inline double ev_now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1e6;
}

static inline double ev_clamp0(double v) {
    return (v < 0.0) ? 0.0 : v;
}

static void ev_trace_init(void) {
    const char *ev = getenv("EV_TRACE");
    const char *pmu = getenv("TPU_ENABLE_PMU");
    int ev_on = (ev && strcmp(ev, "1") == 0);
    int pmu_on = (pmu && strcmp(pmu, "1") == 0);
    g_ev_trace_enabled = (ev_on || pmu_on) ? 1 : 0;
    /* Emit wall-clock tpu_tiu only when TPU_ENABLE_PMU is off so hardware PMU bars stay intact */
    g_ev_trace_emit_tpu_wall = (ev_on && !pmu_on) ? 1 : 0;
    const char *frm = getenv("EV_TRACE_FRAME");
    if (frm && frm[0] != '\0') {
        int parsed = atoi(frm);
        if (parsed >= 1) g_ev_trace_target_frame = parsed;
    }
    g_ev_trace_emitted = 0;
}

static inline void ev_trace_span(int frame, const char *track, const char *label,
                                 double start_rel_ms, double dur_ms) {
    printf("[EV_TRACE] {\\"frame\\":%d,\\"track\\":\\"%s\\",\\"label\\":\\"%s\\",\\"start_ms\\":%.2f,\\"dur_ms\\":%.2f}\\n",
           frame, track, label, ev_clamp0(start_rel_ms), ev_clamp0(dur_ms));
}

static inline void ev_trace_summary(int frame, double frame_ms, double cpu_ms) {
    printf("[EV_TRACE] {\\"frame\\":%d,\\"frame_ms\\":%.2f,\\"cpu_ms\\":%.2f}\\n",
           frame, ev_clamp0(frame_ms), ev_clamp0(cpu_ms));
    fflush(stdout);
}

static inline void ev_trace_counter_tpu(double t_ms, float tpu_util_pct) {
    double util = (double)tpu_util_pct;
    if (util < 0.0) util = 0.0;
    if (util > 100.0) util = 100.0;
    printf("[EV_TRACE] {\\"t_ms\\":%.2f,\\"tpu_util_pct\\":%.1f}\\n",
           ev_clamp0(t_ms), util);
}

typedef struct {
    int active;
    int frame;
    double t0_ms;
    double vpss0_s, vpss0_e;
    double pre_s, pre_e;
    double tpu_s, tpu_e;
    double post_s, post_e;
    double ipc_s, ipc_e;
    int has_vpss0, has_pre, has_tpu, has_post, has_ipc;
} ev_trace_snap_t;

static void ev_trace_flush_snapshot(const ev_trace_snap_t *s, double frame_end_ms, float tpu_util_pct) {
    if (!s || !s->active) return;
    double vpss1_ms = 0.0, osd_ms = 0.0, venc_send_ms = 0.0, venc_get_ms = 0.0, rtsp_ms = 0.0, ipc_async_ms = 0.0;
    int has_vpss1 = 0, has_osd = 0, has_venc_send = 0, has_venc_get = 0, has_rtsp = 0, has_ipc_async = 0;

    pthread_mutex_lock(&g_ev_trace_mu);
    vpss1_ms = g_ev_last_vpss1_ms; has_vpss1 = g_ev_has_vpss1;
    osd_ms = g_ev_last_osd_ms; has_osd = g_ev_has_osd;
    venc_send_ms = g_ev_last_venc_send_ms; has_venc_send = g_ev_has_venc_send;
    venc_get_ms = g_ev_last_venc_get_ms; has_venc_get = g_ev_has_venc_get;
    rtsp_ms = g_ev_last_rtsp_ms; has_rtsp = g_ev_has_rtsp;
    ipc_async_ms = g_ev_last_ipc_ms; has_ipc_async = g_ev_has_ipc;
    pthread_mutex_unlock(&g_ev_trace_mu);

    double cpu_ms = 0.0;
    double cursor = 0.0;

    if (s->has_vpss0) {
        double d = ev_clamp0(s->vpss0_e - s->vpss0_s);
        ev_trace_span(s->frame, "mmf", "VPSS GetChnFrame (Chn0)", s->vpss0_s - s->t0_ms, d);
        cursor = ev_clamp0(s->vpss0_e - s->t0_ms);
    }
    if (has_vpss1 && vpss1_ms > 0.0) {
        ev_trace_span(s->frame, "mmf", "VPSS GetChnFrame (Chn1)", 0.0, vpss1_ms);
    }
    if (s->has_pre) {
        double d = ev_clamp0(s->pre_e - s->pre_s);
        ev_trace_span(s->frame, "cpu_pre", "Input Prep / DMA Pull", s->pre_s - s->t0_ms, d);
        cpu_ms += d;
        cursor = ev_clamp0(s->pre_e - s->t0_ms);
    }
    if (s->has_tpu) {
        double tpu_rel = ev_clamp0(s->tpu_s - s->t0_ms);
        double tpu_d = ev_clamp0(s->tpu_e - s->tpu_s);
        if (g_ev_trace_emit_tpu_wall) {
            ev_trace_span(s->frame, "tpu_tiu", "TPU Forward (wall)", tpu_rel, tpu_d);
        }
        ev_trace_counter_tpu(tpu_rel + tpu_d * 0.5, tpu_util_pct);
        cursor = tpu_rel + tpu_d;
    }
    if (s->has_post) {
        double d = ev_clamp0(s->post_e - s->post_s);
        if (s->has_ipc) {
            double ipc_d = ev_clamp0(s->ipc_e - s->ipc_s);
            if (d > ipc_d) d -= ipc_d;
        }
        ev_trace_span(s->frame, "cpu_post", "Postprocess / NMS", s->post_s - s->t0_ms, d);
        cpu_ms += d;
        cursor = ev_clamp0(s->post_s - s->t0_ms) + d;
    }
    if (has_osd && osd_ms > 0.0) {
        ev_trace_span(s->frame, "cpu_post", "OSD / Draw Overlay", cursor, osd_ms);
        cpu_ms += osd_ms;
        cursor += osd_ms;
    }
    double venc_d = (has_venc_send ? venc_send_ms : 0.0) + (has_venc_get ? venc_get_ms : 0.0);
    if (venc_d > 0.0) {
        ev_trace_span(s->frame, "cpu_post", "VENC Encode", cursor, venc_d);
        cpu_ms += venc_d;
        cursor += venc_d;
    }
    if (has_rtsp && rtsp_ms > 0.0) {
        ev_trace_span(s->frame, "cpu_post", "RTSP Push", cursor, rtsp_ms);
        cpu_ms += rtsp_ms;
        cursor += rtsp_ms;
    }
    if (s->has_ipc) {
        double d = ev_clamp0(s->ipc_e - s->ipc_s);
        ev_trace_span(s->frame, "cpu_post", "Mailbox IPC", s->ipc_s - s->t0_ms, d);
        cpu_ms += d;
        cursor = ev_clamp0(s->ipc_e - s->t0_ms);
    } else if (has_ipc_async && ipc_async_ms > 0.0) {
        ev_trace_span(s->frame, "cpu_post", "Mailbox IPC", cursor, ipc_async_ms);
        cpu_ms += ipc_async_ms;
        cursor += ipc_async_ms;
    }

    double frame_ms = ev_clamp0(frame_end_ms - s->t0_ms);
    if (cursor > frame_ms) frame_ms = cursor;
    ev_trace_summary(s->frame, frame_ms, cpu_ms);
}

static void force_hw_release_minimal(void) {
    MMF_CHN_S vi_s = { .enModId = CVI_ID_VI, .s32DevId = VI_DEV_ID, .s32ChnId = VI_CHN_ID };
    MMF_CHN_S vp_d = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 0 };
    CVI_SYS_UnBind(&vi_s, &vp_d);
    CVI_VENC_StopRecvFrame(0);
    CVI_VENC_DestroyChn(0);
    CVI_VPSS_StopGrp(0);
    CVI_VPSS_DisableChn(0, 0);
    CVI_VPSS_DisableChn(0, 1);
    CVI_VPSS_DisableChn(0, 2);
    CVI_VPSS_DestroyGrp(0);
    CVI_VI_DisableChn(VI_DEV_ID, VI_CHN_ID);
    CVI_ISP_Exit(VI_DEV_ID);
    CVI_VI_StopPipe(VI_DEV_ID);
    CVI_VI_DestroyPipe(VI_DEV_ID);
    CVI_VI_DisableDev(VI_DEV_ID);
    CVI_SYS_Exit();
    CVI_VB_Exit();
}

static void handle_sigint(int sig) {
    /* Any terminating signal (SIGTERM/SIGINT/SIGHUP/SIGQUIT) -> immediate exit.
     *
     * The kernel's device-close path releases VI/VPSS/VENC/ISP/MAILBOX cleanly on
     * process exit (verified: dmesg shows vi_release/vpss_release complete after
     * a plain SIGKILL). Running user-space cleanup_pipeline() on the first
     * signal double-releases the SG2000 media driver (the kernel releases it
     * AGAIN on close()), busy-waiting vi_stop_streaming and hanging the process
     * inside the kernel forever -- immune to SIGKILL (SigPnd=0x100, wchan=0,
     * ~1 core spun in stime). That is the recurring 467->882->1272 stuck loop.
     * So we skip user-space teardown and let the kernel close the devices. */
    (void)sig;
    unlink(DUOS_PID_FILE);
    _exit(128 + sig);
}

static void handle_sigusr1(int sig) {
    /* Safe VENC-only graceful stop: sets a flag so main() joins ONLY encoder/RTSP
     * threads, destroys ONLY VENC Chn 0, and calls _exit(0) — skipping VI/ISP/SYS/VB
     * teardown entirely so the SG2000 driver can never hit the double-release
     * vi_stop_streaming hang (Fix #4). Without this, SIGKILLing a streaming app
     * leaves kernel cvi_venc stuck (base_mod_jobs_init: already inited) until reboot.
     * On older binaries without this handler, POSIX default SIGUSR1 terminates cleanly. */
    (void)sig;
    g_venc_graceful_stop = 1;
    g_running = 0;
}

static void install_signal_handlers(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = handle_sigint;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = 0; /* Do NOT set SA_RESTART so blocking syscalls abort immediately */
    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGTERM, &sa, NULL);
    sigaction(SIGHUP, &sa, NULL);
    sigaction(SIGQUIT, &sa, NULL);

    struct sigaction sa_usr1;
    memset(&sa_usr1, 0, sizeof(sa_usr1));
    sa_usr1.sa_handler = handle_sigusr1;
    sigemptyset(&sa_usr1.sa_mask);
    sa_usr1.sa_flags = 0;
    sigaction(SIGUSR1, &sa_usr1, NULL);

    signal(SIGPIPE, SIG_IGN);
}

static void acquire_single_instance_lock(void) {
    FILE *fp = fopen(DUOS_PID_FILE, "r");
    if (fp) {
        int old_pid = 0;
        if (fscanf(fp, "%d", &old_pid) == 1 && old_pid > 1 && old_pid != (int)getpid()) {
            if (kill((pid_t)old_pid, 0) == 0) {
                printf("[INFO] Stopping previous instance (pid=%d) via SIGUSR1 (VENC-only release)...\\n", old_pid);
                /* Try SIGUSR1 first so the previous instance releases VENC Chn 0 cleanly
                 * without touching VI/ISP/SYS teardown; fall back to SIGKILL if stuck. */
                kill((pid_t)old_pid, SIGUSR1);
                for (int i = 0; i < 25; i++) {
                    if (kill((pid_t)old_pid, 0) != 0) break;
                    usleep(100000);
                }
                if (kill((pid_t)old_pid, 0) == 0) {
                    printf("[WARN] Previous instance (pid=%d) did not exit after SIGUSR1; sending SIGKILL...\\n", old_pid);
                    kill((pid_t)old_pid, SIGKILL);
                    for (int i = 0; i < 50; i++) {
                        if (kill((pid_t)old_pid, 0) != 0) break;
                        usleep(100000);
                    }
                }
                unlink(DUOS_PID_FILE);
            }
        }
        fclose(fp);
    }
    fp = fopen(DUOS_PID_FILE, "w");
    if (fp) {
        fprintf(fp, "%d\\n", (int)getpid());
        fclose(fp);
    }
}

static void preflight_reset_media(void) {
    /* Destructive media reset (CVI_ISP/SYS/VB_Exit + VPSS/VENC/VI teardown) is ONLY
     * safe in a process that has already brought up the pipeline. Calling these _Exit
     * routines on a fresh process (before CVI_SYS_Init) tears down the un-initialized
     * ISP buffer manager / ION allocator, and the subsequent VIPipe Allocate then
     * segfaults deterministically inside libisp.so (see kernel: "unhandled signal 11
     * ... in libisp.so"). It is therefore gated off by default.
     *
     * Opt-in with DUOS_PREFLIGHT=1 when a previously CRASHED run left the VI/ISP
     * hardware in a stuck state and you need a forced release before re-init.
     */
    const char *pref = getenv("DUOS_PREFLIGHT");
    if (!pref || pref[0] != '1') {
        printf("[INFO] Skipping preflight media reset (set DUOS_PREFLIGHT=1 to force VI/VPSS/VENC/ISP/SYS teardown)\\n");
        return;
    }
    force_hw_release_minimal();
    usleep(50000);
}

static int init_vb_and_sys(void) {
    VB_CONFIG_S vb_cfg;
    memset(&vb_cfg, 0, sizeof(vb_cfg));
    vb_cfg.u32MaxPoolCnt = 3;

    vb_cfg.astCommPool[0].u32BlkSize = COMMON_GetPicBufferSize(
        VI_WIDTH, VI_HEIGHT, ${viChnPixFmt}, DATA_BITWIDTH_8, COMPRESS_MODE_NONE, 0);
    vb_cfg.astCommPool[0].u32BlkCnt = 6;

    vb_cfg.astCommPool[1].u32BlkSize = COMMON_GetPicBufferSize(
        VPSS_CHN0_W, VPSS_CHN0_H, ${chn0PixFmt}, DATA_BITWIDTH_8, COMPRESS_MODE_NONE, 0);
    vb_cfg.astCommPool[1].u32BlkCnt = 6;

    vb_cfg.astCommPool[2].u32BlkSize = COMMON_GetPicBufferSize(
        VPSS_CHN1_W, VPSS_CHN1_H, ${chn1PixFmt}, DATA_BITWIDTH_8, COMPRESS_MODE_NONE, 0);
    vb_cfg.astCommPool[2].u32BlkCnt = 6;

    preflight_reset_media();

    CVI_S32 s32Ret = CVI_VB_SetConfig(&vb_cfg);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VB_SetConfig failed: 0x%x\\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_VB_Init();
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VB_Init failed: 0x%x\\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_SYS_Init();
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_SYS_Init failed: 0x%x\\n", s32Ret);
        CVI_VB_Exit();
        return -1;
    }
    printf("[INFO] ION/VB initialized (budget est: ${ion.usedMb}/${ion.totalMb} MB)\\n");
    return 0;
}

${
  useOv5647
    ? `typedef struct {
    int bus_id;
    int sns_i2c_addr;
    int mipi_dev;
    int lane_id[5];
    int pn_swap[5];
} sensor_cfg_t;

static char *trim_whitespace(char *s) {
    char *end;
    while (*s && isspace((unsigned char)*s)) s++;
    end = s + strlen(s);
    while (end > s && isspace((unsigned char)end[-1])) end--;
    *end = '\\0';
    return s;
}

static void parse_int_list5(const char *val, int out[5]) {
    const char *p = val;
    for (int i = 0; i < 5 && *p; i++) {
        char *end = NULL;
        while (*p && (isspace((unsigned char)*p) || *p == ',')) p++;
        if (!*p) break;
        long v = strtol(p, &end, 0);
        if (end == p) break;
        out[i] = (int)v;
        p = end;
    }
}

static int load_sensor_cfg_ini(const char *path, sensor_cfg_t *cfg) {
    /* Defaults match Milk-V Duo S /mnt/data/sensor_cfg.ini */
    cfg->bus_id = 2;
    cfg->sns_i2c_addr = 36; /* 0x24 decimal, matching sample_common_sensor.c */
    cfg->mipi_dev = 0;
    cfg->lane_id[0] = 5; cfg->lane_id[1] = 3; cfg->lane_id[2] = 4;
    cfg->lane_id[3] = -1; cfg->lane_id[4] = -1;
    for (int i = 0; i < 5; i++) cfg->pn_swap[i] = 0;

    FILE *fp = fopen(path, "r");
    if (!fp) {
        fprintf(stderr, "[WARN] Could not open %s (%s); using Milk-V Duo S OV5647 defaults\\n",
                path, strerror(errno));
        return -1;
    }

    char line[256];
    int in_sensor_section = 0;
    while (fgets(line, sizeof(line), fp) != NULL) {
        char *s = trim_whitespace(line);
        if (*s == '\\0' || *s == '#' || *s == ';') continue;
        if (*s == '[') {
            char *rb = strchr(s, ']');
            if (rb) {
                *rb = '\\0';
                char *sec = trim_whitespace(s + 1);
                in_sensor_section = (strcmp(sec, "sensor") == 0);
            }
            continue;
        }
        if (!in_sensor_section) continue;
        char *eq = strchr(s, '=');
        if (!eq) continue;
        *eq = '\\0';
        char *key = trim_whitespace(s);
        char *val = trim_whitespace(eq + 1);
        if (strcmp(key, "bus_id") == 0) {
            cfg->bus_id = atoi(val);
        } else if (strcmp(key, "sns_i2c_addr") == 0) {
            cfg->sns_i2c_addr = (int)strtol(val, NULL, 0);
        } else if (strcmp(key, "mipi_dev") == 0) {
            cfg->mipi_dev = atoi(val);
        } else if (strcmp(key, "lane_id") == 0) {
            parse_int_list5(val, cfg->lane_id);
        } else if (strcmp(key, "pn_swap") == 0) {
            parse_int_list5(val, cfg->pn_swap);
        }
    }
    fclose(fp);
    return 0;
}

#ifdef HAVE_CVI_BIN
static void load_isp_pqbin(const char *path) {
    FILE *fp = fopen(path, "rb");
    if (!fp) {
        fprintf(stderr, "[WARN] ISP PQ bin %s not found (%s); using default ISP params\\n",
                path, strerror(errno));
        return;
    }
    if (fseek(fp, 0, SEEK_END) != 0) {
        fclose(fp);
        return;
    }
    long fsize = ftell(fp);
    if (fsize <= 0 || fsize > 16L * 1024L * 1024L) {
        fprintf(stderr, "[WARN] ISP PQ bin %s has invalid size (%ld)\\n", path, fsize);
        fclose(fp);
        return;
    }
    rewind(fp);
    CVI_U8 *buf = (CVI_U8 *)malloc((size_t)fsize);
    if (!buf) {
        fclose(fp);
        return;
    }
    size_t nread = fread(buf, 1, (size_t)fsize, fp);
    fclose(fp);
    if (nread != (size_t)fsize) {
        fprintf(stderr, "[WARN] Short read on ISP PQ bin %s (%zu/%ld)\\n", path, nread, fsize);
        free(buf);
        return;
    }
    CVI_S32 ret = CVI_BIN_ImportBinData(buf, (CVI_U32)fsize);
    if (ret != CVI_SUCCESS) {
        fprintf(stderr, "[WARN] CVI_BIN_ImportBinData(%s) failed: 0x%x\\n", path, ret);
    } else {
        printf("[OK] Loaded ISP PQ bin %s (%ld bytes)\\n", path, fsize);
    }
    free(buf);
}
#endif

static int init_vi_isp_pipeline(void) {
    const VI_DEV vi_dev = VI_DEV_ID;
    const VI_PIPE vi_pipe = VI_DEV_ID;
    const VI_CHN vi_chn = VI_CHN_ID;
    sensor_cfg_t cfg;
    ISP_SNS_COMMBUS_U bus_info;
    RX_INIT_ATTR_S rx_init;
    SNS_COMBO_DEV_ATTR_S combo_attr;
    VI_DEV_ATTR_S vi_dev_attr;
    VI_DEV_BIND_PIPE_S dev_bind_pipe;
    VI_PIPE_ATTR_S pipe_attr;
    ALG_LIB_S ae_lib;
    ALG_LIB_S awb_lib;
    ISP_BIND_ATTR_S bind_attr;
    ISP_PUB_ATTR_S pub_attr;
    VI_CHN_ATTR_S vi_chn_attr;
    CVI_S32 s32Ret;

    if (load_sensor_cfg_ini("/mnt/data/sensor_cfg.ini", &cfg) == 0) {
        printf("[INFO] Loaded /mnt/data/sensor_cfg.ini (bus=%d, addr=0x%02x, mipi_dev=%d, lanes=[%d,%d,%d,%d,%d])\\n",
               cfg.bus_id, cfg.sns_i2c_addr, cfg.mipi_dev,
               cfg.lane_id[0], cfg.lane_id[1], cfg.lane_id[2], cfg.lane_id[3], cfg.lane_id[4]);
    } else {
        printf("[INFO] Using OV5647 defaults (bus=%d, addr=0x%02x, mipi_dev=%d, lanes=[%d,%d,%d,%d,%d])\\n",
               cfg.bus_id, cfg.sns_i2c_addr, cfg.mipi_dev,
               cfg.lane_id[0], cfg.lane_id[1], cfg.lane_id[2], cfg.lane_id[3], cfg.lane_id[4]);
    }

    s32Ret = CVI_VI_SetDevNum(1);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetDevNum(1) failed: 0x%x\\n", s32Ret);
        return -1;
    }

${
  ispEnable3A
    ? `    /* Register AE/AWB 3A libraries and OV5647 sensor callbacks first so sensor context exists */
    memset(&ae_lib, 0, sizeof(ae_lib));
    ae_lib.s32Id = vi_pipe;
    strncpy(ae_lib.acLibName, CVI_AE_LIB_NAME, sizeof(ae_lib.acLibName) - 1);
    s32Ret = CVI_AE_Register(vi_pipe, &ae_lib);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_AE_Register failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_ae_registered = 1;

    memset(&awb_lib, 0, sizeof(awb_lib));
    awb_lib.s32Id = vi_pipe;
    strncpy(awb_lib.acLibName, CVI_AWB_LIB_NAME, sizeof(awb_lib.acLibName) - 1);
    s32Ret = CVI_AWB_Register(vi_pipe, &awb_lib);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_AWB_Register failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_awb_registered = 1;

    if (stSnsOv5647_Obj.pfnRegisterCallback) {
        s32Ret = stSnsOv5647_Obj.pfnRegisterCallback(vi_pipe, &ae_lib, &awb_lib);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] OV5647 pfnRegisterCallback failed: 0x%x\\n", s32Ret);
            return -1;
        }
        g_sns_registered = 1;
    }`
    : '    /* ISP 3A (AE/AWB/AF) disabled by ISP_0 node config */'
}

    /* Configure OV5647 I2C bus, slave address, and MIPI lane mapping */
    memset(&bus_info, 0, sizeof(bus_info));
    bus_info.s8I2cDev = (CVI_S8)cfg.bus_id;
    if (stSnsOv5647_Obj.pfnSetBusInfo) {
        s32Ret = stSnsOv5647_Obj.pfnSetBusInfo(vi_pipe, bus_info);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] OV5647 pfnSetBusInfo failed: 0x%x\\n", s32Ret);
            return -1;
        }
    }
    if (stSnsOv5647_Obj.pfnPatchI2cAddr) {
        stSnsOv5647_Obj.pfnPatchI2cAddr(cfg.sns_i2c_addr);
    }

    memset(&rx_init, 0, sizeof(rx_init));
    rx_init.MipiDev = cfg.mipi_dev;
    for (int i = 0; i < 5; i++) {
        rx_init.as16LaneId[i] = (CVI_S16)cfg.lane_id[i];
        rx_init.as8PNSwap[i] = (CVI_S8)cfg.pn_swap[i];
    }
    if (stSnsOv5647_Obj.pfnPatchRxAttr) {
        s32Ret = stSnsOv5647_Obj.pfnPatchRxAttr(&rx_init);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] OV5647 pfnPatchRxAttr failed: 0x%x\\n", s32Ret);
            return -1;
        }
    }

    /* Bring up MIPI-CSI RX, sensor MCLK, reset, and I2C probe */
    memset(&combo_attr, 0, sizeof(combo_attr));
    if (stSnsOv5647_Obj.pfnGetRxAttr) {
        s32Ret = stSnsOv5647_Obj.pfnGetRxAttr(vi_pipe, &combo_attr);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] OV5647 pfnGetRxAttr failed: 0x%x\\n", s32Ret);
            return -1;
        }
    }
    s32Ret = CVI_MIPI_SetSensorReset(cfg.mipi_dev, 1);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_MIPI_SetSensorReset(1) failed: 0x%x\\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_MIPI_SetMipiReset(cfg.mipi_dev, 1);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_MIPI_SetMipiReset(1) failed: 0x%x\\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_MIPI_SetMipiAttr(vi_pipe, (CVI_VOID *)&combo_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_MIPI_SetMipiAttr failed: 0x%x\\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_MIPI_SetSensorClock(cfg.mipi_dev, 1);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_MIPI_SetSensorClock failed: 0x%x\\n", s32Ret);
        return -1;
    }
    usleep(2000);
    s32Ret = CVI_MIPI_SetSensorReset(cfg.mipi_dev, 0);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_MIPI_SetSensorReset(0) failed: 0x%x\\n", s32Ret);
        return -1;
    }
    usleep(10000);
    g_mipi_dev_active = cfg.mipi_dev;
    if (stSnsOv5647_Obj.pfnSnsProbe) {
        s32Ret = stSnsOv5647_Obj.pfnSnsProbe(vi_pipe);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] OV5647 pfnSnsProbe failed: 0x%x (check ribbon cable, bus_id=%d, addr=0x%02x)\\n",
                    s32Ret, cfg.bus_id, cfg.sns_i2c_addr);
            return -1;
        }
        printf("[OK] OV5647 sensor probe succeeded on i2c-%d addr=0x%02x\\n", cfg.bus_id, cfg.sns_i2c_addr);
    }

    /* Configure and enable VI device + bind to VI pipe */
    memset(&vi_dev_attr, 0, sizeof(vi_dev_attr));
    vi_dev_attr.enIntfMode = VI_MODE_MIPI;
    vi_dev_attr.enWorkMode = VI_WORK_MODE_1Multiplex;
    vi_dev_attr.enScanMode = VI_SCAN_PROGRESSIVE;
    for (int i = 0; i < 4; i++) vi_dev_attr.as32AdChnId[i] = -1;
    vi_dev_attr.enDataSeq = VI_DATA_SEQ_YUYV;
    vi_dev_attr.stSize.u32Width = VI_WIDTH;
    vi_dev_attr.stSize.u32Height = VI_HEIGHT;
    vi_dev_attr.enInputDataType = VI_DATA_TYPE_RGB;
    vi_dev_attr.stWDRAttr.enWDRMode = WDR_MODE_NONE;
    vi_dev_attr.snrFps = VI_FPS;

    s32Ret = CVI_VI_SetDevAttr(vi_dev, &vi_dev_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetDevAttr failed: 0x%x\\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_VI_EnableDev(vi_dev);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_EnableDev failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vi_dev_enabled = 1;

    memset(&dev_bind_pipe, 0, sizeof(dev_bind_pipe));
    dev_bind_pipe.u32Num = 1;
    dev_bind_pipe.PipeId[0] = vi_pipe;
    s32Ret = CVI_VI_SetDevBindPipe(vi_dev, &dev_bind_pipe);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetDevBindPipe failed: 0x%x\\n", s32Ret);
        return -1;
    }

    /* Create and start VI pipe for raw Bayer capture into ISP */
    memset(&pipe_attr, 0, sizeof(pipe_attr));
    pipe_attr.enPipeBypassMode = VI_PIPE_BYPASS_NONE;
    pipe_attr.bYuvSkip = CVI_FALSE;
    pipe_attr.bIspBypass = CVI_FALSE;
    pipe_attr.u32MaxW = VI_WIDTH;
    pipe_attr.u32MaxH = VI_HEIGHT;
    pipe_attr.enPixFmt = VI_RAW_PIX_FMT;
    pipe_attr.enCompressMode = COMPRESS_MODE_NONE;
    pipe_attr.enBitWidth = VI_RAW_BIT_WIDTH;
    pipe_attr.bNrEn = ISP_ENABLE_3DNR ? CVI_TRUE : CVI_FALSE;
    pipe_attr.bSharpenEn = CVI_FALSE;
    pipe_attr.stFrameRate.s32SrcFrameRate = -1;
    pipe_attr.stFrameRate.s32DstFrameRate = -1;
    pipe_attr.bDiscardProPic = CVI_FALSE;
    pipe_attr.bYuvBypassPath = CVI_FALSE;

    s32Ret = CVI_VI_CreatePipe(vi_pipe, &pipe_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_CreatePipe failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vi_pipe_created = 1;

    s32Ret = CVI_VI_StartPipe(vi_pipe);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_StartPipe failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vi_pipe_started = 1;

${
  ispEnable3A
    ? `    /* Bind registered AE/AWB 3A libraries to ISP pipe before ISP init */
    memset(&bind_attr, 0, sizeof(bind_attr));
    bind_attr.sensorId = 0;
    bind_attr.stAeLib = ae_lib;
    bind_attr.stAwbLib = awb_lib;
    s32Ret = CVI_ISP_SetBindAttr(vi_pipe, &bind_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_SetBindAttr failed: 0x%x\\n", s32Ret);
        return -1;
    }`
    : ''
}

    s32Ret = CVI_ISP_MemInit(vi_pipe);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_MemInit failed: 0x%x\\n", s32Ret);
        return -1;
    }

    memset(&pub_attr, 0, sizeof(pub_attr));
    pub_attr.stWndRect.s32X = 0;
    pub_attr.stWndRect.s32Y = 0;
    pub_attr.stWndRect.u32Width = VI_WIDTH;
    pub_attr.stWndRect.u32Height = VI_HEIGHT;
    pub_attr.stSnsSize.u32Width = VI_WIDTH;
    pub_attr.stSnsSize.u32Height = VI_HEIGHT;
    pub_attr.f32FrameRate = (CVI_FLOAT)VI_FPS;
    ISP_BAYER_FORMAT_E bayer_fmt = BAYER_BGGR;
    const char *bayer_name = "BAYER_BGGR";
    const char *bayer_env = getenv("DUOS_BAYER");
    if (bayer_env && bayer_env[0] != '\\0') {
        int b = atoi(bayer_env);
        if (b == 0) { bayer_fmt = BAYER_RGGB; bayer_name = "BAYER_RGGB"; }
        else if (b == 1) { bayer_fmt = BAYER_GRBG; bayer_name = "BAYER_GRBG"; }
        else if (b == 2) { bayer_fmt = BAYER_GBRG; bayer_name = "BAYER_GBRG"; }
        else if (b == 3) { bayer_fmt = BAYER_BGGR; bayer_name = "BAYER_BGGR"; }
    }
    pub_attr.enBayer = bayer_fmt;
    pub_attr.enWDRMode = ISP_WDR_MODE;
    pub_attr.u8SnsMode = 0;

    s32Ret = CVI_ISP_SetPubAttr(vi_pipe, &pub_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_SetPubAttr failed: 0x%x\\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_ISP_Init(vi_pipe);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_Init failed: 0x%x\\n", s32Ret);
        return -1;
    }
#ifdef HAVE_CVI_BIN
    load_isp_pqbin("/mnt/cfg/param/cvi_sdr_bin");
#else
    printf("[WARN] Built without HAVE_CVI_BIN; /mnt/cfg/param/cvi_sdr_bin not loaded\\n");
#endif
    {
        ISP_MODULE_CTRL_U mod_ctrl;
        memset(&mod_ctrl, 0, sizeof(mod_ctrl));
        s32Ret = CVI_ISP_GetModuleControl(vi_pipe, &mod_ctrl);
        if (s32Ret == CVI_SUCCESS) {
            mod_ctrl.bitBypass3dnr = ISP_ENABLE_3DNR ? 0 : 1;
            mod_ctrl.bitBypassDehaze = ISP_ENABLE_DEHAZE ? 0 : 1;
            s32Ret = CVI_ISP_SetModuleControl(vi_pipe, &mod_ctrl);
            if (s32Ret != CVI_SUCCESS) {
                fprintf(stderr, "[WARN] CVI_ISP_SetModuleControl failed: 0x%x\\n", s32Ret);
            }
        }
    }
    printf("[OK] ISP initialized (%dx%d @ %d fps, %s, WDR=%s, 3A=%s, 3DNR=%s, Dehaze=%s)\\n",
           VI_WIDTH, VI_HEIGHT, VI_FPS, bayer_name,
           ISP_WDR_MODE == WDR_MODE_2To1_FRAME ? "2F_HDR" : "NONE",
           ISP_ENABLE_3A ? "ON" : "OFF",
           ISP_ENABLE_3DNR ? "ON" : "OFF",
           ISP_ENABLE_DEHAZE ? "ON" : "OFF");

    memset(&vi_chn_attr, 0, sizeof(vi_chn_attr));
    vi_chn_attr.stSize.u32Width = VI_WIDTH;
    vi_chn_attr.stSize.u32Height = VI_HEIGHT;
    vi_chn_attr.enPixelFormat = ${viChnPixFmt};
    vi_chn_attr.stFrameRate.s32SrcFrameRate = VI_FPS;
    vi_chn_attr.stFrameRate.s32DstFrameRate = VI_FPS;

    s32Ret = CVI_VI_SetChnAttr(vi_pipe, vi_chn, &vi_chn_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetChnAttr failed: 0x%x\\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_VI_EnableChn(vi_pipe, vi_chn);
    if (s32Ret == (CVI_S32)0xc00e8040) {
        printf("[WARN] CVI_VI_EnableChn hit 0xc00e8040 (stale buffer); resetting VI chn and retrying...\\n");
        CVI_VI_DisableChn(vi_pipe, vi_chn);
        usleep(120000);
        s32Ret = CVI_VI_EnableChn(vi_pipe, vi_chn);
    }
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_EnableChn failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vi_chn_enabled = 1;
    printf("[OK] VI Chn %d enabled\\n", vi_chn);
    return 0;
}`
    : `static int init_vi_isp_pipeline(void) {
    VI_DEV_ATTR_S vi_dev_attr;
    VI_CHN_ATTR_S vi_chn_attr;
    CVI_S32 s32Ret;

    memset(&vi_dev_attr, 0, sizeof(vi_dev_attr));
    vi_dev_attr.stSize.u32Width = VI_WIDTH;
    vi_dev_attr.stSize.u32Height = VI_HEIGHT;
    vi_dev_attr.enInputDataType = VI_DATA_TYPE_RGB;

    s32Ret = CVI_VI_SetDevAttr(VI_DEV_ID, &vi_dev_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetDevAttr failed: 0x%x\\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_VI_EnableDev(VI_DEV_ID);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_EnableDev failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vi_dev_enabled = 1;

    memset(&vi_chn_attr, 0, sizeof(vi_chn_attr));
    vi_chn_attr.stSize.u32Width = VI_WIDTH;
    vi_chn_attr.stSize.u32Height = VI_HEIGHT;
    vi_chn_attr.enPixelFormat = ${viChnPixFmt};
    vi_chn_attr.stFrameRate.s32SrcFrameRate = VI_FPS;
    vi_chn_attr.stFrameRate.s32DstFrameRate = VI_FPS;

    s32Ret = CVI_VI_SetChnAttr(VI_DEV_ID, VI_CHN_ID, &vi_chn_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetChnAttr failed: 0x%x\\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_VI_EnableChn(VI_DEV_ID, VI_CHN_ID);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_EnableChn failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vi_chn_enabled = 1;

    s32Ret = CVI_ISP_Init(VI_DEV_ID);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_Init failed: 0x%x\\n", s32Ret);
        return -1;
    }
    return 0;
}`
}

static int init_vpss_and_bind(void) {
    VPSS_GRP_ATTR_S grp_attr;
    VPSS_CHN_ATTR_S chn_attr;
    CVI_S32 s32Ret;

    memset(&grp_attr, 0, sizeof(grp_attr));
    grp_attr.u32MaxW = VI_WIDTH;
    grp_attr.u32MaxH = VI_HEIGHT;
    grp_attr.enPixelFormat = ${viChnPixFmt};
    grp_attr.stFrameRate.s32SrcFrameRate = -1;
    grp_attr.stFrameRate.s32DstFrameRate = -1;

    s32Ret = CVI_VPSS_CreateGrp(0, &grp_attr);
    if (s32Ret != CVI_SUCCESS) {
        /* Stale-group recovery: when the previous app instance was SIGKILLed
         * mid-stream, the kernel only STOPPED VPSS group 0 on close() but did
         * not destroy the group object, so it stays "occupied" and this
         * CreateGrp fails (0xc0068004) until a board reboot. A stopped group is
         * safe to tear down: UnBind + StopGrp + DestroyGrp clears the stale state
         * WITHOUT the full VI/ISP/SYS teardown (which double-releases the driver
         * and hangs the kernel). No-op on a fresh boot. */
        printf("[WARN] CVI_VPSS_CreateGrp failed 0x%x - clearing stale VPSS/VENC state and retrying...\\n", s32Ret);
        {
            MMF_CHN_S s = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
            MMF_CHN_S d = { .enModId = CVI_ID_VENC, .s32DevId = 0, .s32ChnId = 0 };
            MMF_CHN_S s2 = { .enModId = CVI_ID_VI, .s32DevId = VI_DEV_ID, .s32ChnId = VI_CHN_ID };
            MMF_CHN_S d2 = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 0 };
            (void)CVI_SYS_UnBind(&s, &d);
            (void)CVI_SYS_UnBind(&s2, &d2);
            CVI_VENC_StopRecvFrame(0);
            (void)CVI_VENC_DestroyChn(0);
            ${vencNode1 ? 'CVI_VENC_StopRecvFrame(1);\n            (void)CVI_VENC_DestroyChn(1);' : ''}
            CVI_VPSS_StopGrp(0);
            for (int c = 0; c < 3; c++) {
                CVI_VPSS_DisableChn(0, c);
            }
            CVI_VPSS_DestroyGrp(0);
            usleep(200000);
        }
        s32Ret = CVI_VPSS_CreateGrp(0, &grp_attr);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] CVI_VPSS_CreateGrp failed after stale-state clear: 0x%x\\n", s32Ret);
            return -1;
        }
        printf("[OK] VPSS Grp 0 recovered from stale occupied state\\n");
    }
    printf("[OK] VPSS Grp 0 created (%dx%d)\\n", VI_WIDTH, VI_HEIGHT);

    memset(&chn_attr, 0, sizeof(chn_attr));
    chn_attr.u32Width = VPSS_CHN0_W;
    chn_attr.u32Height = VPSS_CHN0_H;
    chn_attr.enVideoFormat = VIDEO_FORMAT_LINEAR;
    chn_attr.enPixelFormat = ${chn0PixFmt};
    chn_attr.stFrameRate.s32SrcFrameRate = -1;
    chn_attr.stFrameRate.s32DstFrameRate = -1;
    chn_attr.u32Depth = 1;
    chn_attr.bMirror = ${vpssMirror ? 'CVI_TRUE' : 'CVI_FALSE'};
    chn_attr.bFlip = ${vpssFlip ? 'CVI_TRUE' : 'CVI_FALSE'};
    if ((s32Ret = CVI_VPSS_SetChnAttr(0, 0, &chn_attr)) != CVI_SUCCESS ||
        (s32Ret = CVI_VPSS_EnableChn(0, 0)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] VPSS Chn0 setup failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vpss_chn_enabled[0] = 1;
    printf("[OK] VPSS Chn 0 enabled (%dx%d fmt=${chn0FormatRaw})\\n", VPSS_CHN0_W, VPSS_CHN0_H);

    chn_attr.u32Width = VPSS_CHN1_W;
    chn_attr.u32Height = VPSS_CHN1_H;
    chn_attr.enPixelFormat = ${chn1PixFmt};
    chn_attr.stFrameRate.s32SrcFrameRate = -1;
    chn_attr.stFrameRate.s32DstFrameRate = -1;
    chn_attr.u32Depth = ${osdNode && vencNode ? 1 : 0};
    chn_attr.bMirror = ${vpssMirror ? 'CVI_TRUE' : 'CVI_FALSE'};
    chn_attr.bFlip = ${vpssFlip ? 'CVI_TRUE' : 'CVI_FALSE'};
    if ((s32Ret = CVI_VPSS_SetChnAttr(0, 1, &chn_attr)) != CVI_SUCCESS ||
        (s32Ret = CVI_VPSS_EnableChn(0, 1)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] VPSS Chn1 setup failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vpss_chn_enabled[1] = 1;
    printf("[OK] VPSS Chn 1 enabled (%dx%d fmt=${chn1FormatRaw})\\n", VPSS_CHN1_W, VPSS_CHN1_H);
${
  chn2Enabled
    ? `
    chn_attr.u32Width = VPSS_CHN2_W;
    chn_attr.u32Height = VPSS_CHN2_H;
    chn_attr.enPixelFormat = ${chn2PixFmt};
    chn_attr.stFrameRate.s32SrcFrameRate = -1;
    chn_attr.stFrameRate.s32DstFrameRate = -1;
    chn_attr.u32Depth = 1;
    chn_attr.bMirror = ${vpssMirror ? 'CVI_TRUE' : 'CVI_FALSE'};
    chn_attr.bFlip = ${vpssFlip ? 'CVI_TRUE' : 'CVI_FALSE'};
    if ((s32Ret = CVI_VPSS_SetChnAttr(0, 2, &chn_attr)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] VPSS Chn2 SetChnAttr failed: 0x%x\\n", s32Ret);
        return -1;
    }
    {
        VB_POOL_CONFIG_S vb_pool_cfg;
        memset(&vb_pool_cfg, 0, sizeof(vb_pool_cfg));
        vb_pool_cfg.u32BlkSize = COMMON_GetPicBufferSize(
            VPSS_CHN2_W, VPSS_CHN2_H, chn_attr.enPixelFormat, DATA_BITWIDTH_8, COMPRESS_MODE_NONE, 0);
        vb_pool_cfg.u32BlkCnt = 6;
        vb_pool_cfg.enRemapMode = VB_REMAP_MODE_CACHED;
        VB_POOL vpss2_vb_pool = CVI_VB_CreatePool(&vb_pool_cfg);
        if (vpss2_vb_pool == VB_INVALID_POOLID) {
            fprintf(stderr, "[ERROR] CVI_VB_CreatePool for VPSS Chn2 failed\\n");
            return -1;
        }
        if ((s32Ret = CVI_VPSS_AttachVbPool(0, 2, vpss2_vb_pool)) != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] CVI_VPSS_AttachVbPool(0, 2, %d) failed: 0x%x\\n", (int)vpss2_vb_pool, s32Ret);
            return -1;
        }
        printf("[OK] VPSS Chn 2 attached to dedicated VB pool %d (%u blocks x %u bytes)\\n",
               (int)vpss2_vb_pool, vb_pool_cfg.u32BlkCnt, vb_pool_cfg.u32BlkSize);
    }
    if ((s32Ret = CVI_VPSS_EnableChn(0, 2)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] VPSS Chn2 EnableChn failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vpss_chn_enabled[2] = 1;
    printf("[OK] VPSS Chn 2 enabled (%dx%d fmt=${chn2FormatRaw})\\n", VPSS_CHN2_W, VPSS_CHN2_H);`
    : ''
}

    if ((s32Ret = CVI_VPSS_StartGrp(0)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VPSS_StartGrp failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vpss_started = 1;
    printf("[OK] VPSS Grp 0 started\\n");
${
  chn2Enabled && vencNode1
    ? `
    /* Setup VENC Chn 1 for recorder encoding (${vencNode1.data.instanceName}) — non-bind manual mode */
    {
        VENC_CHN_ATTR_S venc_chn_attr;
        memset(&venc_chn_attr, 0, sizeof(venc_chn_attr));
${vencNode1.data.config.codec === 'H.264' ? `        venc_chn_attr.stVencAttr.enType = PT_H264;
        venc_chn_attr.stVencAttr.u32MaxPicWidth = VPSS_CHN2_W;
        venc_chn_attr.stVencAttr.u32MaxPicHeight = VPSS_CHN2_H;
        venc_chn_attr.stVencAttr.u32PicWidth = VPSS_CHN2_W;
        venc_chn_attr.stVencAttr.u32PicHeight = VPSS_CHN2_H;
        venc_chn_attr.stVencAttr.u32BufSize = (((CVI_U32)VPSS_CHN2_W * (CVI_U32)VPSS_CHN2_H * 3U / 4U) + 4095U) & ~4095U;
        venc_chn_attr.stVencAttr.u32Profile = 0;
        venc_chn_attr.stVencAttr.bByFrame = CVI_TRUE;
${venc1RcConfig}
        venc_chn_attr.stGopAttr.enGopMode = VENC_GOPMODE_NORMALP;
        venc_chn_attr.stGopAttr.stNormalP.s32IPQpDelta = 3;
` : `        venc_chn_attr.stVencAttr.enType = ${vencNode1.data.config.codec === 'MJPEG' ? 'PT_MJPEG' : 'PT_JPEG'};
        venc_chn_attr.stVencAttr.u32MaxPicWidth = VPSS_CHN2_W;
        venc_chn_attr.stVencAttr.u32MaxPicHeight = VPSS_CHN2_H;
        venc_chn_attr.stVencAttr.u32PicWidth = VPSS_CHN2_W;
        venc_chn_attr.stVencAttr.u32PicHeight = VPSS_CHN2_H;
        venc_chn_attr.stVencAttr.u32BufSize = (((CVI_U32)VPSS_CHN2_W * (CVI_U32)VPSS_CHN2_H * 2U) + 4095U) & ~4095U;
        venc_chn_attr.stVencAttr.u32Profile = 0;
        venc_chn_attr.stVencAttr.bByFrame = CVI_TRUE;
        venc_chn_attr.stVencAttr.stAttrJpege.bSupportDCF = CVI_FALSE;
        venc_chn_attr.stVencAttr.stAttrJpege.stMPFCfg.u8LargeThumbNailNum = 0;
        venc_chn_attr.stVencAttr.stAttrJpege.enReceiveMode = VENC_PIC_RECEIVE_SINGLE;
        ${vencNode1.data.config.codec === 'MJPEG' ? `        venc_chn_attr.stRcAttr.enRcMode = VENC_RC_MODE_MJPEGFIXQP;
        venc_chn_attr.stRcAttr.stMjpegFixQp.u32Qfactor = ${Math.max(1, Math.min(99, Number(vencNode1.data.config.jpegQuality ?? 80)))};
        venc_chn_attr.stRcAttr.stMjpegFixQp.u32SrcFrameRate = ${Math.max(1, Math.min(120, Number(vencNode1.data.config.fps ?? 30)))};
        venc_chn_attr.stRcAttr.stMjpegFixQp.fr32DstFrameRate = ${Math.max(1, Math.min(120, Number(vencNode1.data.config.fps ?? 30)))};
        venc_chn_attr.stRcAttr.stMjpegFixQp.bVariFpsEn = CVI_FALSE;` : `        venc_chn_attr.stRcAttr.enRcMode = VENC_RC_MODE_MJPEGCBR;
        venc_chn_attr.stRcAttr.stMjpegCbr.u32StatTime = 2;
        venc_chn_attr.stRcAttr.stMjpegCbr.u32SrcFrameRate = ${Math.max(1, Math.min(120, Number(vencNode1.data.config.fps ?? 30)))};
        venc_chn_attr.stRcAttr.stMjpegCbr.fr32DstFrameRate = ${Math.max(1, Math.min(120, Number(vencNode1.data.config.fps ?? 30)))};
        venc_chn_attr.stRcAttr.stMjpegCbr.u32BitRate = ${Math.max(128, Math.min(16384, Number(vencNode1.data.config.bitrateKbps ?? 1024)))};`}
`}
        s32Ret = CVI_VENC_CreateChn(1, &venc_chn_attr);
        if (s32Ret != CVI_SUCCESS) {
            printf("[WARN] CVI_VENC_CreateChn(1) failed 0x%x - clearing stale VENC chn 1 and retrying...\\n", s32Ret);
            (void)CVI_VENC_StopRecvFrame(1);
            (void)CVI_VENC_ResetChn(1);
            (void)CVI_VENC_DestroyChn(1);
            usleep(100000);
            s32Ret = CVI_VENC_CreateChn(1, &venc_chn_attr);
        }
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[WARN] CVI_VENC_CreateChn(1) failed: 0x%x (Recorder disabled)\\n", s32Ret);
        } else {
            g_venc1_created = 1;
${vencNode1.data.config.codec !== 'H.264' && vencNode1.data.config.codec !== 'MJPEG' ? `            VENC_JPEG_PARAM_S jpg_param;
            memset(&jpg_param, 0, sizeof(jpg_param));
            jpg_param.u32Qfactor = ${Math.max(1, Math.min(99, Number(vencNode1.data.config.jpegQuality ?? 80)))};
            if ((s32Ret = CVI_VENC_SetJpegParam(1, &jpg_param)) != CVI_SUCCESS) {
                fprintf(stderr, "[WARN] CVI_VENC_SetJpegParam(1) failed: 0x%x\\n", s32Ret);
            }` : ''}

            VENC_RECV_PIC_PARAM_S jpg_recv = { .s32RecvPicNum = -1 };
            if ((s32Ret = CVI_VENC_StartRecvFrame(1, &jpg_recv)) != CVI_SUCCESS) {
                fprintf(stderr, "[WARN] CVI_VENC_StartRecvFrame(1) failed: 0x%x\\n", s32Ret);
            } else {
                printf("[OK] VENC Chn 1 (${vencNode1.data.config.codec}) started in non-bind manual mode (VPSS Chn2 %dx%d -> SendFrame -> GetStream)\\n", VPSS_CHN2_W, VPSS_CHN2_H);
            }
        }
    }`
    : ''
}

    MMF_CHN_S src_chn = { .enModId = CVI_ID_VI, .s32DevId = VI_DEV_ID, .s32ChnId = VI_CHN_ID };
    MMF_CHN_S dst_chn = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 0 };
    s32Ret = CVI_SYS_Bind(&src_chn, &dst_chn);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_SYS_Bind(VI->VPSS) failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vi_bound_vpss = 1;
    printf("[OK] VI -> VPSS bound\\n");
    return 0;
}

${
  osdNode
    ? generateDirectYuvOsdC(osdLayers, 'brackets')
    : ''
}

static volatile uint64_t g_venc_send_ok = 0;
static volatile uint64_t g_venc_send_err = 0;
static volatile CVI_S32 g_last_send_err = 0;

static void *venc_feed_thread(void *arg) {
    (void)arg;
    int get_err_logged = 0;
    time_t last_send_warn = 0;
    printf("[INFO] VPSS Chn 1 -> YUV OSD -> VENC feeder thread started\\n");
    while (g_running) {
        VIDEO_FRAME_INFO_S vframe;
        double ev_v1_s = g_ev_trace_enabled ? ev_now_ms() : 0.0;
        CVI_S32 ret = CVI_VPSS_GetChnFrame(0, 1, &vframe, 300);
        double ev_v1_e = g_ev_trace_enabled ? ev_now_ms() : 0.0;
        if (ret != CVI_SUCCESS) {
            if (!get_err_logged) {
                printf("[WARN] VPSS Chn 1 GetChnFrame failed: 0x%x\\n", (unsigned int)ret);
                get_err_logged = 1;
            }
            usleep(10000);
            continue;
        }
${osdNode ? `        double ev_osd_s = g_ev_trace_enabled ? ev_now_ms() : 0.0;
        osd_apply_boxes_nv21(&vframe);
        double ev_osd_e = g_ev_trace_enabled ? ev_now_ms() : 0.0;` : ''}
        double ev_vs_s = g_ev_trace_enabled ? ev_now_ms() : 0.0;
        CVI_S32 sret = CVI_VENC_SendFrame(0, &vframe, 200);
        double ev_vs_e = g_ev_trace_enabled ? ev_now_ms() : 0.0;
        CVI_VPSS_ReleaseChnFrame(0, 1, &vframe);
        if (g_ev_trace_enabled && !g_ev_trace_emitted) {
            pthread_mutex_lock(&g_ev_trace_mu);
            g_ev_last_vpss1_ms = ev_clamp0(ev_v1_e - ev_v1_s);
            g_ev_has_vpss1 = 1;
${osdNode ? '            g_ev_last_osd_ms = ev_clamp0(ev_osd_e - ev_osd_s);\n            g_ev_has_osd = 1;' : ''}
            g_ev_last_venc_send_ms = ev_clamp0(ev_vs_e - ev_vs_s);
            g_ev_has_venc_send = 1;
            pthread_mutex_unlock(&g_ev_trace_mu);
        }
        if (sret == CVI_SUCCESS) {
            g_venc_send_ok++;
        } else {
            g_venc_send_err++;
            g_last_send_err = sret;
            time_t now = time(NULL);
            if (now - last_send_warn >= 5) {
                last_send_warn = now;
                printf("[WARN] CVI_VENC_SendFrame err=0x%x (ok=%llu, err=%llu)\\n",
                       (unsigned int)sret,
                       (unsigned long long)g_venc_send_ok,
                       (unsigned long long)g_venc_send_err);
            }
            usleep(10000);
        }
    }
    return NULL;
}

${generateMqttClientC()}

static int init_venc_and_osd(void) {
    CVI_S32 s32Ret;
${
  vencNode
    ? `    VENC_CHN_ATTR_S venc_attr;
    memset(&venc_attr, 0, sizeof(venc_attr));
    venc_attr.stVencAttr.enType = ${payloadType};
    venc_attr.stVencAttr.u32MaxPicWidth = VENC_WIDTH;
    venc_attr.stVencAttr.u32MaxPicHeight = VENC_HEIGHT;
    venc_attr.stVencAttr.u32PicWidth = VENC_WIDTH;
    venc_attr.stVencAttr.u32PicHeight = VENC_HEIGHT;
    venc_attr.stVencAttr.u32BufSize = (((CVI_U32)VENC_WIDTH * (CVI_U32)VENC_HEIGHT * 3U / 4U) + 4095U) & ~4095U;
    venc_attr.stVencAttr.u32Profile = 0;
    venc_attr.stVencAttr.bByFrame = CVI_TRUE;
${vencRcConfig}
${
  codec !== 'MJPEG'
    ? `    venc_attr.stGopAttr.enGopMode = VENC_GOPMODE_NORMALP;
    venc_attr.stGopAttr.stNormalP.s32IPQpDelta = 3;`
    : ''
}

    printf("[INFO] Creating VENC Chn 0 (%dx%d, buf=%u bytes, byFrame=%d)...\\n",
           VENC_WIDTH, VENC_HEIGHT, venc_attr.stVencAttr.u32BufSize, (int)venc_attr.stVencAttr.bByFrame);
    s32Ret = CVI_VENC_CreateChn(0, &venc_attr);
    if (s32Ret != CVI_SUCCESS) {
        /* Stale-channel recovery: a SIGKILLed previous instance can leave the VENC
         * channel created but stopped (the kernel close() stops, not destroys, it).
         * Destroy then retry. No-op on a fresh boot. */
        printf("[WARN] CVI_VENC_CreateChn failed 0x%x - clearing stale VENC chn and retrying...\\n", s32Ret);
        (void)CVI_VENC_StopRecvFrame(0);
        (void)CVI_VENC_ResetChn(0);
        (void)CVI_VENC_DestroyChn(0);
        usleep(200000);
        s32Ret = CVI_VENC_CreateChn(0, &venc_attr);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] CVI_VENC_CreateChn failed after stale-state clear: 0x%x\\n", s32Ret);
            return -1;
        }
    }
    g_venc_created = 1;
    printf("[OK] VENC Chn 0 created\\n");

${
  osdNode
    ? `    printf("[OK] Direct YUV OSD mode: VPSS Chn 1 -> CPU box draw -> CVI_VENC_SendFrame\\n");`
    : `    MMF_CHN_S vpss_src = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
    MMF_CHN_S venc_dst = { .enModId = CVI_ID_VENC, .s32DevId = 0, .s32ChnId = 0 };
    s32Ret = CVI_SYS_Bind(&vpss_src, &venc_dst);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_SYS_Bind(VPSS->VENC) failed: 0x%x\\n", s32Ret);
        return -1;
    }
    g_vpss_bound_venc = 1;
    printf("[OK] VPSS Chn 1 -> VENC Chn 0 bound\\n");`
}

    printf("[INFO] Starting VENC Chn 0 recv frames...\\n");
    VENC_RECV_PIC_PARAM_S recv_param = { .s32RecvPicNum = -1 };
    s32Ret = CVI_VENC_StartRecvFrame(0, &recv_param);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VENC_StartRecvFrame failed: 0x%x\\n", s32Ret);
        return -1;
    }
    printf("[OK] VENC Chn 0 started receiving frames\\n");`
    : '    (void)s32Ret;\n    /* VENC not instantiated in graph */'
}
    return 0;
}

static int send_mailbox_ipc(${structName} msg) {
    static int mailbox_err_logged = 0;
    if (g_mailbox_fd < 0) return -1;
    struct cmdqu_t cmd;
    memset(&cmd, 0, sizeof(cmd));
    cmd.ip_id = 0; /* IP_SYSTEM -> Little Core FreeRTOS */
    cmd.cmd_id = IPC_CMD_ID;
    cmd.block = IPC_BLOCKING;
    cmd.resv.mstime = IPC_TIMEOUT_MS;
    cmd.param_ptr = msg.raw;
    double ev_ipc_s = g_ev_trace_enabled ? ev_now_ms() : 0.0;
    if (ioctl(g_mailbox_fd, CMDQU_SEND, &cmd) < 0) {
        g_mailbox_ok = 0;
        if (!mailbox_err_logged) {
            fprintf(stderr, "[WARN] mailbox ioctl failed: %s (suppressing repeats)\\n", strerror(errno));
            mailbox_err_logged = 1;
        }
        return -1;
    }
    if (g_ev_trace_enabled && !g_ev_trace_emitted) {
        double ev_ipc_d = ev_clamp0(ev_now_ms() - ev_ipc_s);
        pthread_mutex_lock(&g_ev_trace_mu);
        g_ev_last_ipc_ms = ev_ipc_d;
        g_ev_has_ipc = 1;
        pthread_mutex_unlock(&g_ev_trace_mu);
    }
    g_mailbox_ok = 1;
    g_rtos_util_est = 15.0f;
    return 0;
}

${customFnNodes
  .map((fn) => {
    const fnName = String(fn.data.config.fnName ?? 'custom_fn').replace(/[^a-zA-Z0-9_]/g, '_') || 'custom_fn';
    const mapInType = (dt: string) => {
      switch (dt) {
        case 'int32_t[]':
          return 'const int32_t*';
        case 'float[]':
          return 'const float*';
        case 'json_str':
          return 'const char*';
        case 'macro':
          return 'int32_t';
        case 'bbox_t*':
          return 'const void*';
        default:
          return dt;
      }
    };
    const mapOutType = (dt: string) => {
      switch (dt) {
        case 'int32_t[]':
          return 'int32_t**';
        case 'float[]':
          return 'float**';
        case 'json_str':
          return 'char**';
        case 'macro':
          return 'int32_t*';
        case 'bbox_t*':
          return 'void**';
        default:
          return `${dt}*`;
      }
    };
    const ins = Array.isArray(fn.data.config.fnInputs) ? fn.data.config.fnInputs : [];
    const outs = Array.isArray(fn.data.config.fnOutputs) ? fn.data.config.fnOutputs : [];
    const params = [
      ...ins.map((p, i) => `${mapInType(p.dataType)} ${String(p.name || `in_${i}`).replace(/[^a-zA-Z0-9_]/g, '_')}`),
      ...outs.map((p, i) => `${mapOutType(p.dataType)} ${String(p.name || `out_${i}`).replace(/[^a-zA-Z0-9_]/g, '_')}`),
    ];
    const body = String(fn.data.config.customCode ?? '/* custom logic */').trimEnd();
    return `/* Scoped Big Core Custom C node: ${fn.data.instanceName} */
static void ${fnName}(${params.length ? params.join(', ') : 'void'}) {
${body.split('\n').map((l) => `    ${l}`).join('\n')}
}
`;
  })
  .join('\n')}

${
  vencNode && rtspNode
    ? `/* ── Lightweight Zero-Dependency RTSP/TCP (RFC 2326 + RFC 6184 H.264) ── */
#define RTSP_MAX_CLIENTS_CAP 16
#define RTSP_MTU_PAYLOAD     1350
#define RTSP_PARAM_MAX       512

typedef struct {
    int fd;
    int playing;
    int rtp_ch;
    uint16_t seq;
    uint32_t ssrc;
    uint32_t session_id;
} rtsp_client_t;

static pthread_mutex_t g_rtsp_lock = PTHREAD_MUTEX_INITIALIZER;
static rtsp_client_t g_rtsp_clients[RTSP_MAX_CLIENTS_CAP];
static int g_rtsp_listen_fd = -1;
static uint8_t g_sps_buf[RTSP_PARAM_MAX];
static size_t g_sps_len = 0;
static uint8_t g_pps_buf[RTSP_PARAM_MAX];
static size_t g_pps_len = 0;
static int g_rtsp_init_done = 0;

static void rtsp_clients_init(void) {
    pthread_mutex_lock(&g_rtsp_lock);
    if (!g_rtsp_init_done) {
        for (int i = 0; i < RTSP_MAX_CLIENTS_CAP; i++) {
            g_rtsp_clients[i].fd = -1;
            g_rtsp_clients[i].playing = 0;
            g_rtsp_clients[i].rtp_ch = 0;
            g_rtsp_clients[i].seq = 0;
            g_rtsp_clients[i].ssrc = 0x53473230U + (uint32_t)i;
            g_rtsp_clients[i].session_id = 0;
        }
        g_rtsp_init_done = 1;
    }
    pthread_mutex_unlock(&g_rtsp_lock);
}

static void rtsp_close_client_locked(int idx) {
    if (g_rtsp_clients[idx].fd >= 0) {
        close(g_rtsp_clients[idx].fd);
        g_rtsp_clients[idx].fd = -1;
    }
    g_rtsp_clients[idx].playing = 0;
}

static int send_all_nosig(int fd, const uint8_t *buf, size_t len) {
    size_t off = 0;
    while (off < len) {
        ssize_t n = send(fd, buf + off, len - off, MSG_NOSIGNAL);
        if (n <= 0) return -1;
        off += (size_t)n;
    }
    return 0;
}

static size_t base64_encode(const uint8_t *in, size_t in_len, char *out, size_t out_cap) {
    static const char tbl[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t i = 0, o = 0;
    while (i < in_len && o + 4 < out_cap) {
        uint32_t a = in[i++];
        uint32_t b = (i < in_len) ? in[i++] : 0;
        uint32_t c = (i < in_len) ? in[i++] : 0;
        uint32_t triple = (a << 16) | (b << 8) | c;
        out[o++] = tbl[(triple >> 18) & 0x3FU];
        out[o++] = tbl[(triple >> 12) & 0x3FU];
        out[o++] = tbl[(triple >> 6) & 0x3FU];
        out[o++] = tbl[triple & 0x3FU];
    }
    if (in_len % 3 == 1 && o >= 2) {
        out[o - 1] = '=';
        out[o - 2] = '=';
    } else if (in_len % 3 == 2 && o >= 1) {
        out[o - 1] = '=';
    }
    if (o < out_cap) out[o] = '\\0';
    return o;
}

static uint32_t rtsp_rtp_ts_90khz(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    uint64_t ms = (uint64_t)ts.tv_sec * 1000ULL + (uint64_t)(ts.tv_nsec / 1000000ULL);
    return (uint32_t)(ms * 90ULL);
}

static void rtsp_send_rtp_interleaved_locked(
    int idx,
    const uint8_t *payload,
    size_t payload_len,
    int marker,
    uint32_t ts_90khz
) {
    rtsp_client_t *c = &g_rtsp_clients[idx];
    if (c->fd < 0 || !c->playing || payload_len > 1480) return;
    uint8_t pkt[4 + 12 + 1480];
    size_t rtp_len = 12 + payload_len;
    uint16_t seq = c->seq++;
    pkt[0] = '$';
    pkt[1] = (uint8_t)(c->rtp_ch & 0xFF);
    pkt[2] = (uint8_t)((rtp_len >> 8) & 0xFF);
    pkt[3] = (uint8_t)(rtp_len & 0xFF);
    pkt[4] = 0x80;
    pkt[5] = (uint8_t)((marker ? 0x80 : 0x00) | 96);
    pkt[6] = (uint8_t)((seq >> 8) & 0xFF);
    pkt[7] = (uint8_t)(seq & 0xFF);
    pkt[8] = (uint8_t)((ts_90khz >> 24) & 0xFF);
    pkt[9] = (uint8_t)((ts_90khz >> 16) & 0xFF);
    pkt[10] = (uint8_t)((ts_90khz >> 8) & 0xFF);
    pkt[11] = (uint8_t)(ts_90khz & 0xFF);
    pkt[12] = (uint8_t)((c->ssrc >> 24) & 0xFF);
    pkt[13] = (uint8_t)((c->ssrc >> 16) & 0xFF);
    pkt[14] = (uint8_t)((c->ssrc >> 8) & 0xFF);
    pkt[15] = (uint8_t)(c->ssrc & 0xFF);
    memcpy(pkt + 16, payload, payload_len);
    if (send_all_nosig(c->fd, pkt, 4 + rtp_len) < 0) {
        printf("[INFO] RTSP client disconnected (fd=%d)\\n", c->fd);
        rtsp_close_client_locked(idx);
    }
}

static void rtsp_push_h264_nal_locked(
    int idx,
    const uint8_t *nal,
    size_t nal_len,
    uint32_t ts_90khz,
    int is_last_nal
) {
    if (nal_len == 0) return;
    if (nal_len <= RTSP_MTU_PAYLOAD) {
        rtsp_send_rtp_interleaved_locked(idx, nal, nal_len, is_last_nal, ts_90khz);
        return;
    }
    uint8_t nal_hdr = nal[0];
    uint8_t fu_indicator = (uint8_t)((nal_hdr & 0xE0U) | 28U);
    uint8_t nal_type = (uint8_t)(nal_hdr & 0x1FU);
    size_t off = 1;
    uint8_t fu_buf[2 + RTSP_MTU_PAYLOAD];
    while (off < nal_len && g_rtsp_clients[idx].fd >= 0 && g_rtsp_clients[idx].playing) {
        size_t chunk = nal_len - off;
        if (chunk > RTSP_MTU_PAYLOAD - 2) chunk = RTSP_MTU_PAYLOAD - 2;
        int start = (off == 1);
        int end = (off + chunk == nal_len);
        fu_buf[0] = fu_indicator;
        fu_buf[1] = (uint8_t)((start ? 0x80U : 0x00U) | (end ? 0x40U : 0x00U) | nal_type);
        memcpy(fu_buf + 2, nal + off, chunk);
        rtsp_send_rtp_interleaved_locked(idx, fu_buf, 2 + chunk, (end && is_last_nal) ? 1 : 0, ts_90khz);
        off += chunk;
    }
}

static void rtsp_push_h264_annexb(const uint8_t *data, size_t len, uint32_t ts_90khz, int is_last_pack) {
    if (!data || len < 4) return;
    size_t i = 0;
    while (i + 3 < len) {
        size_t sc_len = 0;
        if (data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1) {
            sc_len = 3;
        } else if (i + 4 < len && data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 0 && data[i + 3] == 1) {
            sc_len = 4;
        }
        if (sc_len == 0) {
            i++;
            continue;
        }
        size_t nal_start = i + sc_len;
        size_t j = nal_start;
        while (j + 3 < len) {
            if (data[j] == 0 && data[j + 1] == 0 &&
                (data[j + 2] == 1 || (j + 4 < len && data[j + 2] == 0 && data[j + 3] == 1))) {
                break;
            }
            j++;
        }
        size_t nal_end = (j + 3 < len) ? j : len;
        while (nal_end > nal_start && data[nal_end - 1] == 0) nal_end--;
        size_t nal_len = nal_end - nal_start;
        if (nal_len > 0) {
            const uint8_t *nal = data + nal_start;
            uint8_t nal_type = (uint8_t)(nal[0] & 0x1FU);
            int is_last = is_last_pack && (j + 3 >= len);
            pthread_mutex_lock(&g_rtsp_lock);
            if (nal_type == 7 && nal_len <= RTSP_PARAM_MAX) {
                memcpy(g_sps_buf, nal, nal_len);
                g_sps_len = nal_len;
            } else if (nal_type == 8 && nal_len <= RTSP_PARAM_MAX) {
                memcpy(g_pps_buf, nal, nal_len);
                g_pps_len = nal_len;
            }
            for (int c = 0; c < RTSP_MAX_CLIENTS_CAP; c++) {
                if (g_rtsp_clients[c].fd >= 0 && g_rtsp_clients[c].playing) {
                    rtsp_push_h264_nal_locked(c, nal, nal_len, ts_90khz, is_last);
                }
            }
            pthread_mutex_unlock(&g_rtsp_lock);
        }
        i = j;
    }
}

static int parse_rtsp_cseq(const char *req) {
    const char *p = strstr(req, "CSeq:");
    if (!p) p = strstr(req, "cseq:");
    return p ? atoi(p + 5) : 1;
}

static void handle_rtsp_request(int idx, const char *req) {
    int cseq = parse_rtsp_cseq(req);
    char resp[2048];
    int n = 0;

    if (strncmp(req, "OPTIONS ", 8) == 0) {
        n = snprintf(
            resp, sizeof(resp),
            "RTSP/1.0 200 OK\\r\\nCSeq: %d\\r\\nPublic: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN\\r\\n\\r\\n",
            cseq
        );
    } else if (strncmp(req, "DESCRIBE ", 9) == 0) {
        char sprop[1024];
        sprop[0] = '\\0';
        pthread_mutex_lock(&g_rtsp_lock);
        if (g_sps_len > 0 && g_sps_len <= 256 && g_pps_len > 0 && g_pps_len <= 256) {
            char sps_b64[360];
            char pps_b64[360];
            base64_encode(g_sps_buf, g_sps_len, sps_b64, sizeof(sps_b64));
            base64_encode(g_pps_buf, g_pps_len, pps_b64, sizeof(pps_b64));
            snprintf(sprop, sizeof(sprop), ";sprop-parameter-sets=%s,%s", sps_b64, pps_b64);
        }
        pthread_mutex_unlock(&g_rtsp_lock);
        char sdp[1400];
        int sdp_len = snprintf(
            sdp, sizeof(sdp),
            "v=0\\r\\n"
            "o=- 0 0 IN IP4 127.0.0.1\\r\\n"
            "s=DuoS Vision Studio\\r\\n"
            "t=0 0\\r\\n"
            "a=control:*\\r\\n"
            "m=video 0 RTP/AVP 96\\r\\n"
            "a=rtpmap:96 ${codec === 'H.265' ? 'H265/90000' : codec === 'MJPEG' ? 'JPEG/90000' : 'H264/90000'}\\r\\n"
            ${codec === 'H.264' ? '"a=fmtp:96 packetization-mode=1%s\\r\\n"' : '"%s"'}
            "a=control:track0\\r\\n",
            ${codec === 'H.264' ? 'sprop' : '""'}
        );
        if (sdp_len < 0) sdp_len = 0;
        if (sdp_len >= (int)sizeof(sdp)) sdp_len = (int)sizeof(sdp) - 1;
        n = snprintf(
            resp, sizeof(resp),
            "RTSP/1.0 200 OK\\r\\nCSeq: %d\\r\\nContent-Type: application/sdp\\r\\nContent-Length: %d\\r\\n\\r\\n%s",
            cseq, sdp_len, sdp
        );
    } else if (strncmp(req, "SETUP ", 6) == 0) {
        int ch0 = 0, ch1 = 1;
        const char *it = strstr(req, "interleaved=");
        if (it) {
            if (sscanf(it + 12, "%d-%d", &ch0, &ch1) < 1) {
                ch0 = 0;
                ch1 = 1;
            }
        }
        pthread_mutex_lock(&g_rtsp_lock);
        if (g_rtsp_clients[idx].session_id == 0) {
            g_rtsp_clients[idx].session_id = 100000U + (uint32_t)idx + (uint32_t)time(NULL);
        }
        g_rtsp_clients[idx].rtp_ch = ch0;
        uint32_t sid = g_rtsp_clients[idx].session_id;
        pthread_mutex_unlock(&g_rtsp_lock);
        n = snprintf(
            resp, sizeof(resp),
            "RTSP/1.0 200 OK\\r\\nCSeq: %d\\r\\nTransport: RTP/AVP/TCP;unicast;interleaved=%d-%d\\r\\nSession: %u\\r\\n\\r\\n",
            cseq, ch0, ch1, sid
        );
    } else if (strncmp(req, "PLAY ", 5) == 0) {
        pthread_mutex_lock(&g_rtsp_lock);
        uint32_t sid = g_rtsp_clients[idx].session_id;
        n = snprintf(
            resp, sizeof(resp),
            "RTSP/1.0 200 OK\\r\\nCSeq: %d\\r\\nSession: %u\\r\\nRange: npt=0.000-\\r\\n\\r\\n",
            cseq, sid
        );
        if (g_rtsp_clients[idx].fd >= 0 && n > 0) {
            if (send_all_nosig(g_rtsp_clients[idx].fd, (const uint8_t *)resp, (size_t)n) < 0) {
                rtsp_close_client_locked(idx);
            } else {
                g_rtsp_clients[idx].playing = 1;
                uint32_t ts = rtsp_rtp_ts_90khz();
                if (g_sps_len > 0) rtsp_push_h264_nal_locked(idx, g_sps_buf, g_sps_len, ts, 0);
                if (g_pps_len > 0) rtsp_push_h264_nal_locked(idx, g_pps_buf, g_pps_len, ts, 0);
            }
        }
        pthread_mutex_unlock(&g_rtsp_lock);
        return;
    } else if (strncmp(req, "TEARDOWN ", 9) == 0) {
        n = snprintf(resp, sizeof(resp), "RTSP/1.0 200 OK\\r\\nCSeq: %d\\r\\n\\r\\n", cseq);
        pthread_mutex_lock(&g_rtsp_lock);
        if (g_rtsp_clients[idx].fd >= 0 && n > 0) {
            send_all_nosig(g_rtsp_clients[idx].fd, (const uint8_t *)resp, (size_t)n);
        }
        rtsp_close_client_locked(idx);
        pthread_mutex_unlock(&g_rtsp_lock);
        return;
    } else {
        n = snprintf(resp, sizeof(resp), "RTSP/1.0 200 OK\\r\\nCSeq: %d\\r\\n\\r\\n", cseq);
    }

    if (n > 0) {
        pthread_mutex_lock(&g_rtsp_lock);
        if (g_rtsp_clients[idx].fd >= 0) {
            if (send_all_nosig(g_rtsp_clients[idx].fd, (const uint8_t *)resp, (size_t)n) < 0) {
                rtsp_close_client_locked(idx);
            }
        }
        pthread_mutex_unlock(&g_rtsp_lock);
    }
}

static void *rtsp_server_thread(void *arg) {
    (void)arg;
    rtsp_clients_init();
    int listen_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (listen_fd < 0) {
        fprintf(stderr, "[ERROR] RTSP socket() failed: %s\\n", strerror(errno));
        return NULL;
    }
    int opt = 1;
    setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(RTSP_PORT);

    if (bind(listen_fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        fprintf(stderr, "[ERROR] RTSP bind(:%d) failed: %s\\n", RTSP_PORT, strerror(errno));
        close(listen_fd);
        return NULL;
    }
    if (listen(listen_fd, 8) < 0) {
        fprintf(stderr, "[ERROR] RTSP listen() failed: %s\\n", strerror(errno));
        close(listen_fd);
        return NULL;
    }

    pthread_mutex_lock(&g_rtsp_lock);
    g_rtsp_listen_fd = listen_fd;
    pthread_mutex_unlock(&g_rtsp_lock);

    printf("[INFO] RTSP/TCP server listening on rtsp://0.0.0.0:%d%s (max %d clients)\\n",
           RTSP_PORT, RTSP_PATH, RTSP_MAX_CLIENTS);

    while (g_running) {
        fd_set rfds;
        FD_ZERO(&rfds);
        FD_SET(listen_fd, &rfds);
        int max_fd = listen_fd;

        pthread_mutex_lock(&g_rtsp_lock);
        for (int i = 0; i < RTSP_MAX_CLIENTS_CAP; i++) {
            int fd = g_rtsp_clients[i].fd;
            if (fd >= 0) {
                FD_SET(fd, &rfds);
                if (fd > max_fd) max_fd = fd;
            }
        }
        pthread_mutex_unlock(&g_rtsp_lock);

        struct timeval tv = { .tv_sec = 0, .tv_usec = 200000 };
        int ret = select(max_fd + 1, &rfds, NULL, NULL, &tv);
        if (ret <= 0) continue;

        if (FD_ISSET(listen_fd, &rfds)) {
            struct sockaddr_in caddr;
            socklen_t clen = sizeof(caddr);
            int cfd = accept(listen_fd, (struct sockaddr *)&caddr, &clen);
            if (cfd >= 0) {
                int slot = -1;
                int active = 0;
                pthread_mutex_lock(&g_rtsp_lock);
                for (int i = 0; i < RTSP_MAX_CLIENTS_CAP; i++) {
                    if (g_rtsp_clients[i].fd >= 0) active++;
                    else if (slot < 0) slot = i;
                }
                if (slot >= 0 && active < RTSP_MAX_CLIENTS) {
                    g_rtsp_clients[slot].fd = cfd;
                    g_rtsp_clients[slot].playing = 0;
                    g_rtsp_clients[slot].seq = 0;
                    g_rtsp_clients[slot].session_id = 0;
                    printf("[INFO] RTSP client connected from: %s\\n", inet_ntoa(caddr.sin_addr));
                } else {
                    close(cfd);
                }
                pthread_mutex_unlock(&g_rtsp_lock);
            }
        }

        for (int i = 0; i < RTSP_MAX_CLIENTS_CAP; i++) {
            pthread_mutex_lock(&g_rtsp_lock);
            int fd = g_rtsp_clients[i].fd;
            pthread_mutex_unlock(&g_rtsp_lock);
            if (fd >= 0 && FD_ISSET(fd, &rfds)) {
                char buf[2048];
                ssize_t r = recv(fd, buf, sizeof(buf) - 1, 0);
                if (r <= 0) {
                    pthread_mutex_lock(&g_rtsp_lock);
                    if (g_rtsp_clients[i].fd == fd) {
                        printf("[INFO] RTSP client disconnected (fd=%d)\\n", fd);
                        rtsp_close_client_locked(i);
                    }
                    pthread_mutex_unlock(&g_rtsp_lock);
                } else {
                    buf[r] = '\\0';
                    if (buf[0] != '$') {
                        handle_rtsp_request(i, buf);
                    }
                }
            }
        }
    }

    pthread_mutex_lock(&g_rtsp_lock);
    for (int i = 0; i < RTSP_MAX_CLIENTS_CAP; i++) {
        rtsp_close_client_locked(i);
    }
    if (g_rtsp_listen_fd >= 0) {
        close(g_rtsp_listen_fd);
        g_rtsp_listen_fd = -1;
    }
    pthread_mutex_unlock(&g_rtsp_lock);
    return NULL;
}

`
    : ''
}${
  vencNode
    ? `static void *venc_stream_thread(void *arg) {
    (void)arg;
    VENC_STREAM_S stStream;
    VENC_CHN_STATUS_S stStat;
    uint64_t total_frames = 0;
    uint64_t prev_report_frames = 0;
    uint64_t total_bytes_all = 0;
    CVI_S32 last_qret = CVI_SUCCESS;
    CVI_S32 last_gret = CVI_SUCCESS;
    uint32_t last_packs = 0;
    uint32_t last_left_pics = 0;
    uint32_t last_left_frm = 0;
    uint32_t last_left_bytes = 0;
    int last_sel = 0;
    int venc_fd = CVI_VENC_GetFd(0);
    time_t last_report = time(NULL);
    printf("[INFO] VENC packetizer active (codec=${codec}, bitrate=%dkbps, rtsp=:%d%s, fd=%d)\\n",
           VENC_BITRATE_KBPS, RTSP_PORT, RTSP_PATH, venc_fd);
${codec !== 'H.264' && rtspNode ? '    printf("[WARN] Built-in RFC-6184 RTP packetizer currently streams H.264 NALUs; switch VENC codec to H.264 for live RTSP playback.\\n");\n' : ''}
    while (g_running) {
        time_t now = time(NULL);
        if (now - last_report >= 5) {
            uint64_t df = total_frames - prev_report_frames;
            int dt = (int)(now - last_report);
            if (dt > 0) g_measured_fps = (float)df / (float)dt;
            last_report = now;
            if (total_frames == prev_report_frames) {
                printf("[WARN] VENC stalled (out=%llu, vpss_chn0=%llu, fd=%d, sel=%d, qret=0x%x, gret=0x%x, left_pics=%u, left_frm=%u, left_bytes=%u, cur_packs=%u${osdNode ? ', send_ok=%llu, send_err=%llu, send_last=0x%x' : ''})\\n",
                       (unsigned long long)total_frames, (unsigned long long)g_vpss_chn0_frames,
                       venc_fd, last_sel, (unsigned int)last_qret, (unsigned int)last_gret,
                       last_left_pics, last_left_frm, last_left_bytes, last_packs${osdNode ? ',\n                       (unsigned long long)g_venc_send_ok, (unsigned long long)g_venc_send_err, (unsigned int)g_last_send_err' : ''});
            }
            prev_report_frames = total_frames;
        }
        int should_read = 0;
        if (venc_fd >= 0 && venc_fd < FD_SETSIZE) {
            fd_set rfds;
            struct timeval tv = { .tv_sec = 0, .tv_usec = 30000 };
            FD_ZERO(&rfds);
            FD_SET(venc_fd, &rfds);
            last_sel = select(venc_fd + 1, &rfds, NULL, NULL, &tv);
            if (last_sel >= 0) {
                /* Always poll QueryStatus on wakeup or 30ms timeout so stream never stalls after frame #1 */
                should_read = 1;
            } else if (errno != EINTR) {
                usleep(20000);
            }
        } else {
            last_sel = -2;
            should_read = 1;
        }
        if (!should_read) continue;

        /* Drain all currently encoded packets before waiting again */
        for (int burst = 0; burst < 8 && g_running; burst++) {
            memset(&stStat, 0, sizeof(stStat));
            last_qret = CVI_VENC_QueryStatus(0, &stStat);
            last_left_pics = stStat.u32LeftPics;
            last_left_frm = stStat.u32LeftStreamFrames;
            last_left_bytes = stStat.u32LeftStreamBytes;
            last_packs = stStat.u32CurPacks;
            if (last_qret != CVI_SUCCESS || stStat.u32CurPacks == 0) {
                break;
            }
            memset(&stStream, 0, sizeof(stStream));
            stStream.pstPack = (VENC_PACK_S *)calloc(stStat.u32CurPacks, sizeof(VENC_PACK_S));
            if (!stStream.pstPack) {
                fprintf(stderr, "[ERROR] OOM allocating %u VENC_PACK_S\\n", stStat.u32CurPacks);
                usleep(10000);
                break;
            }
            /* SG2000/CVI SDK requires u32PackCount to specify the allocated capacity of pstPack */
            stStream.u32PackCount = stStat.u32CurPacks;
            double ev_vg_s = g_ev_trace_enabled ? ev_now_ms() : 0.0;
            last_gret = CVI_VENC_GetStream(0, &stStream, 200);
            double ev_vg_e = g_ev_trace_enabled ? ev_now_ms() : 0.0;
            if (last_gret == CVI_SUCCESS) {
                total_frames++;
                size_t frame_bytes = 0;
${
  rtspNode && codec === 'H.264'
    ? `                uint32_t ts = rtsp_rtp_ts_90khz();
                double ev_rtsp_s = g_ev_trace_enabled ? ev_now_ms() : 0.0;
                for (uint32_t i = 0; i < stStream.u32PackCount; i++) {
                    if (stStream.pstPack[i].u32Len > stStream.pstPack[i].u32Offset) {
                        const uint8_t *p = stStream.pstPack[i].pu8Addr + stStream.pstPack[i].u32Offset;
                        uint32_t l = stStream.pstPack[i].u32Len - stStream.pstPack[i].u32Offset;
                        frame_bytes += (size_t)l;
                        rtsp_push_h264_annexb(p, (size_t)l, ts, (i + 1 == stStream.u32PackCount) ? 1 : 0);
                    }
                }
                double ev_rtsp_e = g_ev_trace_enabled ? ev_now_ms() : 0.0;
                if (g_ev_trace_enabled && !g_ev_trace_emitted) {
                    pthread_mutex_lock(&g_ev_trace_mu);
                    g_ev_last_venc_get_ms = ev_clamp0(ev_vg_e - ev_vg_s);
                    g_ev_has_venc_get = 1;
                    g_ev_last_rtsp_ms = ev_clamp0(ev_rtsp_e - ev_rtsp_s);
                    g_ev_has_rtsp = 1;
                    pthread_mutex_unlock(&g_ev_trace_mu);
                }`
    : `                for (uint32_t i = 0; i < stStream.u32PackCount; i++) {
                    if (stStream.pstPack[i].u32Len > stStream.pstPack[i].u32Offset) {
                        frame_bytes += (size_t)(stStream.pstPack[i].u32Len - stStream.pstPack[i].u32Offset);
                    }
                }
                if (g_ev_trace_enabled && !g_ev_trace_emitted) {
                    pthread_mutex_lock(&g_ev_trace_mu);
                    g_ev_last_venc_get_ms = ev_clamp0(ev_vg_e - ev_vg_s);
                    g_ev_has_venc_get = 1;
                    pthread_mutex_unlock(&g_ev_trace_mu);
                }`
}
                total_bytes_all += frame_bytes;
                if (total_frames == 1 || total_frames == 10 || total_frames == 30) {
                    printf("[OK] ${codec} frame #%llu streamed (packs=%u, bytes=%zu, total=%llu)\\n",
                           (unsigned long long)total_frames, stStream.u32PackCount, frame_bytes,
                           (unsigned long long)total_bytes_all);
                }
                CVI_VENC_ReleaseStream(0, &stStream);
                free(stStream.pstPack);
            } else {
                free(stStream.pstPack);
                break;
            }
        }
    }
    return NULL;
}`
    : ''
}

${
  storageNode
    ? `/* ── Recording Thread: Captures frames from VENC output (no fallback) ── */
/* MP4_MUXER_BEGIN */
/* Pure-C MP4 (ISO BMFF) muxer for H.264 Annex-B or raw NAL packs (no external deps) */
typedef struct {
    FILE *fp;
    char path[256];
    int width;
    int height;
    uint32_t timescale;
    uint32_t nominal_fps;
    uint8_t sps[128];
    uint8_t pps[128];
    uint32_t sps_len;
    uint32_t pps_len;
    uint32_t *chunk_offsets;
    uint32_t *sample_sizes;
    uint64_t *sample_ts_us;
    uint32_t sample_count;
    uint32_t sample_cap;
    uint32_t *stss_list;
    uint32_t stss_count;
    uint32_t stss_cap;
    uint8_t *au_buf;
    size_t au_len;
    size_t au_cap;
    uint8_t *scratch;
    size_t scratch_cap;
    long mdat_hdr_pos;
    int failed;
} mp4_writer_t;

typedef void (*mp4_nal_cb)(const uint8_t *nal, size_t nlen, void *ctx);

static void mp4_wr_u8(FILE *fp, uint32_t v) { fputc((int)(v & 0xFF), fp); }
static void mp4_wr_u16(FILE *fp, uint32_t v) { mp4_wr_u8(fp, v >> 8); mp4_wr_u8(fp, v); }
static void mp4_wr_u32(FILE *fp, uint32_t v) { mp4_wr_u8(fp, v >> 24); mp4_wr_u8(fp, v >> 16); mp4_wr_u8(fp, v >> 8); mp4_wr_u8(fp, v); }
static void mp4_wr_be32(uint8_t *p, uint32_t v) { p[0] = (uint8_t)(v >> 24); p[1] = (uint8_t)(v >> 16); p[2] = (uint8_t)(v >> 8); p[3] = (uint8_t)v; }

static long mp4_box_begin(FILE *fp, const char *type) {
    long pos = ftell(fp);
    mp4_wr_u32(fp, 0);
    fwrite(type, 1, 4, fp);
    return pos;
}

static void mp4_box_end(FILE *fp, long pos) {
    long end = ftell(fp);
    if (end < pos) return;
    fseek(fp, pos, SEEK_SET);
    mp4_wr_u32(fp, (uint32_t)(end - pos));
    fseek(fp, end, SEEK_SET);
}

static void mp4_release_bufs(mp4_writer_t *w) {
    free(w->chunk_offsets); w->chunk_offsets = NULL;
    free(w->sample_sizes); w->sample_sizes = NULL;
    free(w->sample_ts_us); w->sample_ts_us = NULL;
    free(w->stss_list); w->stss_list = NULL;
    free(w->au_buf); w->au_buf = NULL;
    free(w->scratch); w->scratch = NULL;
    w->sample_cap = w->stss_cap = 0;
    w->au_cap = w->scratch_cap = w->au_len = 0;
}

static void mp4_abort(mp4_writer_t *w) {
    if (w->fp) { fclose(w->fp); w->fp = NULL; }
    if (w->path[0]) remove(w->path);
    mp4_release_bufs(w);
}

static int mp4_open(mp4_writer_t *w, const char *path, int width, int height, uint32_t timescale, uint32_t nominal_fps) {
    memset(w, 0, sizeof(*w));
    snprintf(w->path, sizeof(w->path), "%s", path);
    w->width = width;
    w->height = height;
    w->timescale = timescale ? timescale : 90000U;
    w->nominal_fps = nominal_fps ? nominal_fps : 26U;
    w->scratch_cap = 4U * 1024U * 1024U;
    w->scratch = (uint8_t *)malloc(w->scratch_cap);
    w->au_cap = 256U * 1024U;
    w->au_buf = (uint8_t *)malloc(w->au_cap);
    w->sample_cap = 1024U;
    w->chunk_offsets = (uint32_t *)malloc(w->sample_cap * sizeof(uint32_t));
    w->sample_sizes = (uint32_t *)malloc(w->sample_cap * sizeof(uint32_t));
    w->sample_ts_us = (uint64_t *)malloc(w->sample_cap * sizeof(uint64_t));
    w->stss_cap = 64U;
    w->stss_list = (uint32_t *)malloc(w->stss_cap * sizeof(uint32_t));
    if (!w->scratch || !w->au_buf || !w->chunk_offsets || !w->sample_sizes || !w->sample_ts_us || !w->stss_list) {
        mp4_release_bufs(w);
        return 0;
    }
    w->fp = fopen(path, "w+b");
    if (!w->fp) {
        mp4_release_bufs(w);
        return 0;
    }
    long ftyp = mp4_box_begin(w->fp, "ftyp");
    fwrite("isom", 1, 4, w->fp);
    mp4_wr_u32(w->fp, 0x200);
    fwrite("isomiso2avc1mp41", 1, 16, w->fp);
    mp4_box_end(w->fp, ftyp);
    w->mdat_hdr_pos = ftell(w->fp);
    mp4_wr_u32(w->fp, 0);
    fwrite("mdat", 1, 4, w->fp);
    return 1;
}

static void mp4_walk_nalus(mp4_writer_t *w, const uint8_t **ptrs, const size_t *lens, int count, mp4_nal_cb cb, void *ctx) {
    if (!w || !w->scratch || !cb || count <= 0) return;
    size_t total = 0;
    for (int i = 0; i < count; i++) {
        if (ptrs[i] && lens[i] > 0) {
            if (lens[i] > w->scratch_cap - total) return;
            memcpy(w->scratch + total, ptrs[i], lens[i]);
            total += lens[i];
        }
    }
    if (total == 0) return;

    int has_start_code = 0;
    for (size_t i = 0; i + 2 < total; i++) {
        if (w->scratch[i] == 0 && w->scratch[i + 1] == 0 && w->scratch[i + 2] == 1) {
            has_start_code = 1;
            break;
        }
    }

    if (!has_start_code) {
        for (int i = 0; i < count; i++) {
            if (ptrs[i] && lens[i] > 0) cb(ptrs[i], lens[i], ctx);
        }
        return;
    }

    size_t pos = 0;
    size_t nal_start = (size_t)-1;
    while (pos + 2 < total) {
        if (w->scratch[pos] == 0 && w->scratch[pos + 1] == 0 && w->scratch[pos + 2] == 1) {
            size_t sc_pos = pos;
            if (nal_start != (size_t)-1) {
                size_t end = sc_pos;
                while (end > nal_start && w->scratch[end - 1] == 0) end--;
                if (end > nal_start) cb(w->scratch + nal_start, end - nal_start, ctx);
            }
            size_t next = sc_pos + 3;
            while (next < total && w->scratch[next] == 0) next++;
            nal_start = next;
            pos = next;
        } else {
            pos++;
        }
    }
    if (nal_start != (size_t)-1 && nal_start < total) {
        size_t end = total;
        while (end > nal_start && w->scratch[end - 1] == 0) end--;
        if (end > nal_start) cb(w->scratch + nal_start, end - nal_start, ctx);
    }
}

static void mp4_cb_save_param(const uint8_t *nal, size_t nlen, void *ctx) {
    mp4_writer_t *w = (mp4_writer_t *)ctx;
    if (!nal || nlen == 0) return;
    uint32_t type = nal[0] & 0x1F;
    if (type == 7 && nlen <= sizeof(w->sps)) {
        memcpy(w->sps, nal, nlen);
        w->sps_len = (uint32_t)nlen;
    } else if (type == 8 && nlen <= sizeof(w->pps)) {
        memcpy(w->pps, nal, nlen);
        w->pps_len = (uint32_t)nlen;
    }
}

static void mp4_extract_sps_pps(mp4_writer_t *w, const uint8_t **ptrs, const size_t *lens, int count) {
    mp4_walk_nalus(w, ptrs, lens, count, mp4_cb_save_param, w);
}

static void mp4_cb_find_idr(const uint8_t *nal, size_t nlen, void *ctx) {
    int *found = (int *)ctx;
    if (*found || !nal || nlen == 0) return;
    if ((nal[0] & 0x1F) == 5) *found = 1;
}

static int mp4_ptrs_have_idr(mp4_writer_t *w, const uint8_t **ptrs, const size_t *lens, int count) {
    int found = 0;
    mp4_walk_nalus(w, ptrs, lens, count, mp4_cb_find_idr, &found);
    return found;
}

typedef struct { mp4_writer_t *w; int is_key; int has_vcl; } mp4_au_ctx;

static void mp4_cb_collect_au(const uint8_t *nal, size_t nlen, void *ctx) {
    mp4_au_ctx *c = (mp4_au_ctx *)ctx;
    mp4_writer_t *w = c->w;
    if (w->failed || !nal || nlen == 0) return;
    uint32_t type = nal[0] & 0x1F;
    if (type != 1 && type != 5 && type != 6) return;
    if (w->au_len + 4 + nlen > w->au_cap) {
        size_t new_cap = w->au_cap ? w->au_cap : 262144U;
        while (new_cap < w->au_len + 4 + nlen) new_cap *= 2U;
        uint8_t *nb = (uint8_t *)realloc(w->au_buf, new_cap);
        if (!nb) { w->failed = 1; return; }
        w->au_buf = nb;
        w->au_cap = new_cap;
    }
    mp4_wr_be32(w->au_buf + w->au_len, (uint32_t)nlen);
    memcpy(w->au_buf + w->au_len + 4, nal, nlen);
    w->au_len += 4 + nlen;
    if (type == 5) c->is_key = 1;
    if (type == 1 || type == 5) c->has_vcl = 1;
}

static int mp4_grow_samples(mp4_writer_t *w) {
    if (w->sample_count < w->sample_cap) return 1;
    uint32_t new_cap = w->sample_cap ? w->sample_cap * 2U : 1024U;
    uint32_t *no = (uint32_t *)realloc(w->chunk_offsets, new_cap * sizeof(uint32_t));
    uint32_t *ns = (uint32_t *)realloc(w->sample_sizes, new_cap * sizeof(uint32_t));
    uint64_t *nt = (uint64_t *)realloc(w->sample_ts_us, new_cap * sizeof(uint64_t));
    if (no) w->chunk_offsets = no;
    if (ns) w->sample_sizes = ns;
    if (nt) w->sample_ts_us = nt;
    if (!no || !ns || !nt) { w->failed = 1; return 0; }
    w->sample_cap = new_cap;
    return 1;
}

static int mp4_write_access_unit(mp4_writer_t *w, const uint8_t **ptrs, const size_t *lens, int count, uint64_t ts_us) {
    if (w->failed || !w->fp) return 0;
    mp4_au_ctx au;
    au.w = w; au.is_key = 0; au.has_vcl = 0;
    w->au_len = 0;
    mp4_walk_nalus(w, ptrs, lens, count, mp4_cb_collect_au, &au);
    if (w->failed || !au.has_vcl || w->au_len == 0) { w->au_len = 0; return 0; }
    if (!mp4_grow_samples(w)) { w->au_len = 0; return 0; }
    if (au.is_key && w->stss_count >= w->stss_cap) {
        uint32_t ncap = w->stss_cap ? w->stss_cap * 2U : 64U;
        uint32_t *nl = (uint32_t *)realloc(w->stss_list, ncap * sizeof(uint32_t));
        if (!nl) { w->failed = 1; w->au_len = 0; return 0; }
        w->stss_list = nl;
        w->stss_cap = ncap;
    }
    long fpos = ftell(w->fp);
    if (fpos < 0 || (uint64_t)fpos + (uint64_t)w->au_len >= 0xFFF00000ULL) { w->failed = 1; w->au_len = 0; return 0; }
    size_t to_write = w->au_len;
    size_t written = fwrite(w->au_buf, 1, to_write, w->fp);
    w->au_len = 0;
    if (written != to_write) { w->failed = 1; return 0; }
    w->chunk_offsets[w->sample_count] = (uint32_t)fpos;
    w->sample_sizes[w->sample_count] = (uint32_t)to_write;
    w->sample_ts_us[w->sample_count] = ts_us;
    w->sample_count++;
    if (au.is_key) w->stss_list[w->stss_count++] = w->sample_count;
    return 1;
}

static void mp4_write_matrix(FILE *fp) {
    mp4_wr_u32(fp, 0x00010000U); mp4_wr_u32(fp, 0); mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 0); mp4_wr_u32(fp, 0x00010000U); mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 0); mp4_wr_u32(fp, 0); mp4_wr_u32(fp, 0x40000000U);
}

static uint32_t mp4_delta_at(mp4_writer_t *w, uint32_t k) {
    uint32_t n = w->sample_count;
    uint64_t dus = 0;
    if (n == 0) return w->timescale / w->nominal_fps;
    if (k + 1U < n && w->sample_ts_us[k + 1U] > w->sample_ts_us[k]) {
        dus = w->sample_ts_us[k + 1U] - w->sample_ts_us[k];
    } else if (n >= 2U && w->sample_ts_us[n - 1U] > w->sample_ts_us[0]) {
        dus = (w->sample_ts_us[n - 1U] - w->sample_ts_us[0]) / (uint64_t)(n - 1U);
    }
    if (dus == 0) dus = 1000000ULL / (uint64_t)w->nominal_fps;
    uint32_t d = (uint32_t)((dus * (uint64_t)w->timescale) / 1000000ULL);
    return d ? d : 1U;
}

static int mp4_finalize(mp4_writer_t *w) {
    if (!w->fp) { mp4_release_bufs(w); return 0; }
    if (w->sample_count == 0 || w->sps_len < 4 || w->pps_len == 0) {
        mp4_abort(w);
        return 0;
    }
    fflush(w->fp);
    long mdat_end = ftell(w->fp);
    fseek(w->fp, w->mdat_hdr_pos, SEEK_SET);
    mp4_wr_u32(w->fp, (uint32_t)(mdat_end - w->mdat_hdr_pos));
    fseek(w->fp, mdat_end, SEEK_SET);

    uint64_t span_us = (w->sample_ts_us[w->sample_count - 1U] >= w->sample_ts_us[0])
        ? (w->sample_ts_us[w->sample_count - 1U] - w->sample_ts_us[0]) : 0ULL;
    uint64_t total_us = span_us;
    if (w->sample_count >= 2U) total_us += span_us / (uint64_t)(w->sample_count - 1U);
    else total_us += 1000000ULL / (uint64_t)w->nominal_fps;
    uint32_t duration_units = (uint32_t)((total_us * (uint64_t)w->timescale) / 1000000ULL);
    if (duration_units == 0) duration_units = 1;

    FILE *fp = w->fp;
    long moov = mp4_box_begin(fp, "moov");

    long mvhd = mp4_box_begin(fp, "mvhd");
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, w->timescale);
    mp4_wr_u32(fp, duration_units);
    mp4_wr_u32(fp, 0x00010000U);
    mp4_wr_u16(fp, 0x0100U);
    mp4_wr_u16(fp, 0);
    mp4_wr_u32(fp, 0); mp4_wr_u32(fp, 0);
    mp4_write_matrix(fp);
    for (int i = 0; i < 6; i++) mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 2);
    mp4_box_end(fp, mvhd);

    long trak = mp4_box_begin(fp, "trak");
    long tkhd = mp4_box_begin(fp, "tkhd");
    mp4_wr_u32(fp, 0x00000003U);
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 1);
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, duration_units);
    mp4_wr_u32(fp, 0); mp4_wr_u32(fp, 0);
    mp4_wr_u16(fp, 0); mp4_wr_u16(fp, 0); mp4_wr_u16(fp, 0); mp4_wr_u16(fp, 0);
    mp4_write_matrix(fp);
    mp4_wr_u32(fp, ((uint32_t)w->width) << 16);
    mp4_wr_u32(fp, ((uint32_t)w->height) << 16);
    mp4_box_end(fp, tkhd);

    long mdia = mp4_box_begin(fp, "mdia");
    long mdhd = mp4_box_begin(fp, "mdhd");
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, w->timescale);
    mp4_wr_u32(fp, duration_units);
    mp4_wr_u16(fp, 0x55C4U);
    mp4_wr_u16(fp, 0);
    mp4_box_end(fp, mdhd);

    long hdlr = mp4_box_begin(fp, "hdlr");
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 0);
    fwrite("vide", 1, 4, fp);
    mp4_wr_u32(fp, 0); mp4_wr_u32(fp, 0); mp4_wr_u32(fp, 0);
    fwrite("VideoHandler", 1, sizeof("VideoHandler"), fp);
    mp4_box_end(fp, hdlr);

    long minf = mp4_box_begin(fp, "minf");
    long vmhd = mp4_box_begin(fp, "vmhd");
    mp4_wr_u32(fp, 0x00000001U);
    mp4_wr_u16(fp, 0);
    mp4_wr_u16(fp, 0); mp4_wr_u16(fp, 0); mp4_wr_u16(fp, 0);
    mp4_box_end(fp, vmhd);

    long dinf = mp4_box_begin(fp, "dinf");
    long dref = mp4_box_begin(fp, "dref");
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 1);
    long urlb = mp4_box_begin(fp, "url ");
    mp4_wr_u32(fp, 0x00000001U);
    mp4_box_end(fp, urlb);
    mp4_box_end(fp, dref);
    mp4_box_end(fp, dinf);

    long stbl = mp4_box_begin(fp, "stbl");
    long stsd = mp4_box_begin(fp, "stsd");
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 1);
    long avc1 = mp4_box_begin(fp, "avc1");
    for (int i = 0; i < 6; i++) mp4_wr_u8(fp, 0);
    mp4_wr_u16(fp, 1);
    mp4_wr_u16(fp, 0); mp4_wr_u16(fp, 0);
    mp4_wr_u32(fp, 0); mp4_wr_u32(fp, 0); mp4_wr_u32(fp, 0);
    mp4_wr_u16(fp, (uint32_t)(w->width & 0xFFFF));
    mp4_wr_u16(fp, (uint32_t)(w->height & 0xFFFF));
    mp4_wr_u32(fp, 0x00480000U);
    mp4_wr_u32(fp, 0x00480000U);
    mp4_wr_u32(fp, 0);
    mp4_wr_u16(fp, 1);
    for (int i = 0; i < 32; i++) mp4_wr_u8(fp, 0);
    mp4_wr_u16(fp, 0x0018U);
    mp4_wr_u16(fp, 0xFFFFU);
    long avcc = mp4_box_begin(fp, "avcC");
    mp4_wr_u8(fp, 1);
    mp4_wr_u8(fp, w->sps[1]);
    mp4_wr_u8(fp, w->sps[2]);
    mp4_wr_u8(fp, w->sps[3]);
    mp4_wr_u8(fp, 0xFF);
    mp4_wr_u8(fp, 0xE1);
    mp4_wr_u16(fp, w->sps_len);
    fwrite(w->sps, 1, w->sps_len, fp);
    mp4_wr_u8(fp, 1);
    mp4_wr_u16(fp, w->pps_len);
    fwrite(w->pps, 1, w->pps_len, fp);
    mp4_box_end(fp, avcc);
    mp4_box_end(fp, avc1);
    mp4_box_end(fp, stsd);

    long stts = mp4_box_begin(fp, "stts");
    mp4_wr_u32(fp, 0);
    long stts_cnt_pos = ftell(fp);
    mp4_wr_u32(fp, 0);
    uint32_t run_entries = 0;
    for (uint32_t i = 0; i < w->sample_count;) {
        uint32_t d = mp4_delta_at(w, i);
        uint32_t run = 1;
        while (i + run < w->sample_count && mp4_delta_at(w, i + run) == d) run++;
        mp4_wr_u32(fp, run);
        mp4_wr_u32(fp, d);
        run_entries++;
        i += run;
    }
    long stts_end = ftell(fp);
    fseek(fp, stts_cnt_pos, SEEK_SET);
    mp4_wr_u32(fp, run_entries);
    fseek(fp, stts_end, SEEK_SET);
    mp4_box_end(fp, stts);

    long stsc = mp4_box_begin(fp, "stsc");
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 1);
    mp4_wr_u32(fp, 1);
    mp4_wr_u32(fp, 1);
    mp4_wr_u32(fp, 1);
    mp4_box_end(fp, stsc);

    long stsz = mp4_box_begin(fp, "stsz");
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, w->sample_count);
    for (uint32_t i = 0; i < w->sample_count; i++) mp4_wr_u32(fp, w->sample_sizes[i]);
    mp4_box_end(fp, stsz);

    long stco = mp4_box_begin(fp, "stco");
    mp4_wr_u32(fp, 0);
    mp4_wr_u32(fp, w->sample_count);
    for (uint32_t i = 0; i < w->sample_count; i++) mp4_wr_u32(fp, w->chunk_offsets[i]);
    mp4_box_end(fp, stco);

    long stss = mp4_box_begin(fp, "stss");
    mp4_wr_u32(fp, 0);
    if (w->stss_count > 0) {
        mp4_wr_u32(fp, w->stss_count);
        for (uint32_t i = 0; i < w->stss_count; i++) mp4_wr_u32(fp, w->stss_list[i]);
    } else {
        mp4_wr_u32(fp, 1);
        mp4_wr_u32(fp, 1);
    }
    mp4_box_end(fp, stss);

    mp4_box_end(fp, stbl);
    mp4_box_end(fp, minf);
    mp4_box_end(fp, mdia);
    mp4_box_end(fp, trak);
    mp4_box_end(fp, moov);

    fflush(fp);
    fclose(fp);
    w->fp = NULL;
    mp4_release_bufs(w);
    return 1;
}
/* MP4_MUXER_END */

static void *recording_thread(void *arg) {
    (void)arg;
    printf("[INFO] Recording thread started (mode=%s, trigger=%s, dir=%s, src=VPSS_CHN2_ONLY)\\n",
           REC_MODE, REC_TRIGGER_CONNECTED ? "PORT_EVENT" : "AUTO", REC_DIR);
    printf("[INFO] VENC_1 codec=%s, rc=%s, duration=%d s, interval=%d s, max_files=%u\\n",
           "${vencNode1 ? vencNode1.data.config.codec : 'N/A'}",
           "${vencNode1 ? (vencNode1.data.config.codec === 'MJPEG' ? 'FIXQP' : (vencNode1.data.config.rcMode ?? 'CBR')) : 'N/A'}",
           REC_DURATION_SEC, REC_INTERVAL_SEC, REC_MAX_FILES);

    int recording_mode = -1; /* 0=SNAPSHOT (.jpg), 2=VIDEO (.mp4 H.264 single clip) */
    int venc_channel = 1;
    const int venc1_is_jpeg = ${(vencNode1 && vencNode1.data.config.codec === 'MJPEG') ? '1' : '0'};
    const int venc1_is_h264 = ${(vencNode1 && vencNode1.data.config.codec === 'H.264') ? '1' : '0'};
    if (strcmp(REC_MODE, "SNAPSHOT") == 0 && venc1_is_jpeg) {
        recording_mode = 0;
    } else if (strcmp(REC_MODE, "VIDEO") == 0 && venc1_is_h264) {
        recording_mode = 2;
    }

    if (recording_mode == -1) {
        if (strcmp(REC_MODE, "VIDEO") == 0) {
            fprintf(stderr, "[ERROR] VIDEO (.mp4) requires VENC_1 with Codec = H.264 (current VENC_1 codec: %s). Set VENC_1 Codec to H.264, then Regenerate, Build firmware, Flash.\\n",
                    "${vencNode1 ? vencNode1.data.config.codec : 'N/A'}");
        } else if (strcmp(REC_MODE, "SNAPSHOT") == 0) {
            fprintf(stderr, "[ERROR] SNAPSHOT (.jpg) requires VENC_1 with Codec = MJPEG (current VENC_1 codec: %s). Set VENC_1 Codec to MJPEG, then Regenerate, Build firmware, Flash.\\n",
                    "${vencNode1 ? vencNode1.data.config.codec : 'N/A'}");
        } else {
            fprintf(stderr, "[ERROR] Unsupported REC_MODE '%s' (supported: SNAPSHOT, VIDEO). Set Recorder Mode to SNAPSHOT or VIDEO, then Regenerate, Build firmware, Flash.\\n", REC_MODE);
        }
        fflush(stderr);
        return NULL;
    }

    mkdir(REC_DIR, 0755);

    uint32_t file_counter = 0;
    time_t last_trigger_time = 0;
    uint32_t frame_count = 0;
    int warmup_done = 0;
    uint32_t warmup_count = 0;
    time_t last_gf_log = 0;
    time_t last_sf_log = 0;
    time_t last_gs_log = 0;

    mp4_writer_t mp4w;
    memset(&mp4w, 0, sizeof(mp4w));
    int mp4_opened = 0;
    int mp4_started = 0;
    uint64_t mp4_start_us = 0;
    char mp4_path[256] = {0};
    const uint8_t *pack_ptrs[128];
    size_t pack_lens[128];

    while (g_running) {
        time_t now = time(NULL);

        /* 1. Decide whether this frame should be encoded & saved.
         * Trigger port unconnected -> auto-capture after warmup (VIDEO continuous, SNAPSHOT per interval).
         * Trigger port connected   -> wait until g_rec_trigger_active is signaled by event/detector. */
        int should_capture = 1;
        if (warmup_done) {
            if (recording_mode == 0) {
                should_capture = 0;
                if (now - last_trigger_time >= REC_INTERVAL_SEC) {
                    if (!REC_TRIGGER_CONNECTED || g_rec_trigger_active) {
                        should_capture = 1;
                        last_trigger_time = now;
                        if (REC_TRIGGER_CONNECTED) g_rec_trigger_active = 0;
                    }
                }
            } else if (recording_mode == 2 && !mp4_started && REC_TRIGGER_CONNECTED && !g_rec_trigger_active) {
                should_capture = 0;
            }
        }

        if (!should_capture) {
            VIDEO_FRAME_INFO_S drain_frame;
            memset(&drain_frame, 0, sizeof(drain_frame));
            if (CVI_VPSS_GetChnFrame(0, 2, &drain_frame, 0) == CVI_SUCCESS) {
                CVI_VPSS_ReleaseChnFrame(0, 2, &drain_frame);
            }
            usleep(50000);
            continue;
        }

        /* 2. Pull fresh NV21 frame from VPSS Chn 2 (non-bind manual pipeline) */
        VIDEO_FRAME_INFO_S vpss_frame;
        memset(&vpss_frame, 0, sizeof(vpss_frame));
        CVI_S32 fret = CVI_VPSS_GetChnFrame(0, 2, &vpss_frame, 500);
        if (fret != CVI_SUCCESS) {
            if (now != last_gf_log) {
                last_gf_log = now;
                fprintf(stderr, "[REC] CVI_VPSS_GetChnFrame(0,2) failed: ret=0x%x\\n", fret);
            }
            usleep(20000);
            continue;
        }

        /* 3. Submit frame to VENC Chn 1 (non-bind reads directly from frame phys addr) */
        CVI_S32 sret = CVI_VENC_SendFrame(venc_channel, &vpss_frame, 1000);
        if (sret != CVI_SUCCESS) {
            CVI_VPSS_ReleaseChnFrame(0, 2, &vpss_frame);
            if (now != last_sf_log) {
                last_sf_log = now;
                fprintf(stderr, "[REC] CVI_VENC_SendFrame(%d) failed: ret=0x%x fmt=%d %ux%u stride=%u phy=0x%llx\\n",
                        venc_channel, sret,
                        (int)vpss_frame.stVFrame.enPixelFormat,
                        vpss_frame.stVFrame.u32Width, vpss_frame.stVFrame.u32Height,
                        vpss_frame.stVFrame.u32Stride[0],
                        (unsigned long long)vpss_frame.stVFrame.u64PhyAddr[0]);
            }
            usleep(50000);
            continue;
        }

        /* 4. Poll GetStream until encoded. Hold vpss_frame until encode is done, release exactly once. */
        VENC_STREAM_S enc_stream;
        memset(&enc_stream, 0, sizeof(enc_stream));
        int got = 0;

        if (recording_mode == 2) {
            for (int qi = 0; qi < 200 && g_running; qi++) {
                VENC_CHN_STATUS_S stStat;
                memset(&stStat, 0, sizeof(stStat));
                CVI_S32 qret = CVI_VENC_QueryStatus(venc_channel, &stStat);
                if (qret == CVI_SUCCESS && stStat.u32CurPacks > 0) {
                    enc_stream.pstPack = (VENC_PACK_S *)calloc(stStat.u32CurPacks, sizeof(VENC_PACK_S));
                    if (enc_stream.pstPack) {
                        enc_stream.u32PackCount = stStat.u32CurPacks;
                        if (CVI_VENC_GetStream(venc_channel, &enc_stream, 200) == CVI_SUCCESS) {
                            got = 1;
                        }
                    }
                    break;
                }
                usleep(5000);
            }
            if (!got && now != last_gs_log) {
                last_gs_log = now;
                fprintf(stderr, "[REC] H.264 GetStream(%d) timed out after SendFrame\\n", venc_channel);
            }
        } else {
            enc_stream.pstPack = (VENC_PACK_S *)calloc(1, sizeof(VENC_PACK_S));
            if (enc_stream.pstPack) {
                CVI_S32 gret = -1;
                for (int wait_i = 0; wait_i < 200 && g_running; wait_i++) {
                    enc_stream.u32PackCount = 1;
                    gret = CVI_VENC_GetStream(venc_channel, &enc_stream, 0);
                    if (gret == CVI_SUCCESS) {
                        got = 1;
                        break;
                    }
                    usleep(5000);
                }
                if (!got && now != last_gs_log) {
                    last_gs_log = now;
                    fprintf(stderr, "[REC] VENC GetStream(%d) timed out after SendFrame (last ret=0x%x)\\n", venc_channel, gret);
                }
            }
        }

        if (!got) {
            if (enc_stream.pstPack) free(enc_stream.pstPack);
            CVI_VPSS_ReleaseChnFrame(0, 2, &vpss_frame);
            usleep(10000);
            continue;
        }

        uint32_t pc = enc_stream.u32PackCount < 128 ? enc_stream.u32PackCount : 128;
        for (uint32_t k = 0; k < pc; k++) {
            if (enc_stream.pstPack[k].u32Len > enc_stream.pstPack[k].u32Offset) {
                pack_ptrs[k] = enc_stream.pstPack[k].pu8Addr + enc_stream.pstPack[k].u32Offset;
                pack_lens[k] = (size_t)(enc_stream.pstPack[k].u32Len - enc_stream.pstPack[k].u32Offset);
            } else {
                pack_ptrs[k] = NULL;
                pack_lens[k] = 0;
            }
        }

        if (!warmup_done) {
            if (recording_mode == 2) {
                if (!mp4_opened) {
                    time_t wts = time(NULL);
                    struct tm *wtm = localtime(&wts);
                    snprintf(mp4_path, sizeof(mp4_path), "%s/vid_%04d%02d%02d_%02d%02d%02d.mp4",
                             REC_DIR, wtm->tm_year + 1900, wtm->tm_mon + 1, wtm->tm_mday,
                             wtm->tm_hour, wtm->tm_min, wtm->tm_sec);
                    if (mp4_open(&mp4w, mp4_path, VPSS_CHN2_W, VPSS_CHN2_H, 90000, ${Math.max(1, Math.min(120, Number(vencNode1 && vencNode1.data.config.fps ? vencNode1.data.config.fps : 26)))})) {
                        mp4_opened = 1;
                        fprintf(stderr, "[REC] Opened MP4 video target: %s\\n", mp4_path);
                    } else {
                        fprintf(stderr, "[ERROR] Failed to open MP4 file: %s\\n", mp4_path);
                        mp4_opened = -1;
                    }
                    fflush(stderr);
                }
                if (mp4_opened == 1) {
                    mp4_extract_sps_pps(&mp4w, pack_ptrs, pack_lens, (int)pc);
                }
            }
            CVI_VENC_ReleaseStream(venc_channel, &enc_stream);
            free(enc_stream.pstPack);
            CVI_VPSS_ReleaseChnFrame(0, 2, &vpss_frame);
            warmup_count++;
            if (warmup_count >= 10) {
                warmup_done = 1;
                fprintf(stderr, "[REC] Warmup done (%u encoded frames discarded), starting capture\\n", warmup_count);
            }
            continue;
        }

        if (recording_mode == 0) {
            char filename[256];
            time_t now_ts = time(NULL);
            struct tm *tm_info = localtime(&now_ts);
            snprintf(filename, sizeof(filename), "%s/snap_%04d%02d%02d_%02d%02d%02d_%03u.jpg",
                     REC_DIR,
                     tm_info->tm_year + 1900, tm_info->tm_mon + 1, tm_info->tm_mday,
                     tm_info->tm_hour, tm_info->tm_min, tm_info->tm_sec,
                     file_counter++);

            FILE *fp = fopen(filename, "wb");
            if (fp) {
                size_t total_jpg = 0;
                for (uint32_t i = 0; i < enc_stream.u32PackCount; i++) {
                    if (enc_stream.pstPack[i].u32Len > enc_stream.pstPack[i].u32Offset) {
                        const uint8_t *p = enc_stream.pstPack[i].pu8Addr + enc_stream.pstPack[i].u32Offset;
                        size_t l = enc_stream.pstPack[i].u32Len - enc_stream.pstPack[i].u32Offset;
                        fwrite(p, 1, l, fp);
                        total_jpg += l;
                    }
                }
                fclose(fp);
                frame_count++;
                printf("[REC] Saved JPEG snapshot: %s (%zu bytes)\\n", filename, total_jpg);
                fflush(stdout);
            }
        } else if (recording_mode == 2) {
            struct timespec mono_ts;
            clock_gettime(CLOCK_MONOTONIC, &mono_ts);
            uint64_t ts_us = (uint64_t)mono_ts.tv_sec * 1000000ULL + (uint64_t)(mono_ts.tv_nsec / 1000L);

            if (mp4_opened == 1) {
                mp4_extract_sps_pps(&mp4w, pack_ptrs, pack_lens, (int)pc);
                if (!mp4_started) {
                    if (mp4_ptrs_have_idr(&mp4w, pack_ptrs, pack_lens, (int)pc)) {
                        mp4_started = 1;
                        mp4_start_us = ts_us;
                        mp4_write_access_unit(&mp4w, pack_ptrs, pack_lens, (int)pc, ts_us);
                        fprintf(stderr, "[REC] Started MP4 H.264 recording (first IDR after warmup): %s\\n", mp4_path);
                        fflush(stderr);
                    }
                } else {
                    mp4_write_access_unit(&mp4w, pack_ptrs, pack_lens, (int)pc, ts_us);
                    frame_count++;
                }
            }
        }

        CVI_VENC_ReleaseStream(venc_channel, &enc_stream);
        free(enc_stream.pstPack);
        CVI_VPSS_ReleaseChnFrame(0, 2, &vpss_frame);

        if (recording_mode == 0 && file_counter >= REC_MAX_FILES) {
            printf("[REC] Max files limit reached (%u), stopping recording\\n", REC_MAX_FILES);
            fflush(stdout);
            break;
        }
        if (recording_mode == 2) {
            struct timespec end_ts;
            clock_gettime(CLOCK_MONOTONIC, &end_ts);
            uint64_t now_us = (uint64_t)end_ts.tv_sec * 1000000ULL + (uint64_t)(end_ts.tv_nsec / 1000L);
            if (mp4w.failed) {
                fprintf(stderr, "[ERROR] MP4 write error (disk full or I/O failure), aborting recording\\n");
                fflush(stderr);
                break;
            }
            if (mp4_started && (now_us - mp4_start_us) >= (uint64_t)REC_DURATION_SEC * 1000000ULL) {
                fprintf(stderr, "[REC] MP4 duration reached (%d s), closing file and stopping recording\\n", REC_DURATION_SEC);
                fflush(stderr);
                break;
            }
        }
    }

    if (mp4_opened == 1) {
        if (!mp4w.failed && mp4w.sample_count > 0) {
            uint32_t saved_samples = mp4w.sample_count;
            if (mp4_finalize(&mp4w)) {
                fprintf(stderr, "[REC] Saved complete MP4 video: %s (%u frames) - recorder thread exits (file kept)\\n", mp4_path, saved_samples);
            } else {
                fprintf(stderr, "[ERROR] MP4 finalize failed (file removed): %s\\n", mp4_path);
            }
        } else {
            mp4_abort(&mp4w);
        }
        fflush(stderr);
    }

    printf("[INFO] Recording thread stopped (captured %u frames)\\n", frame_count);
    fflush(stdout);
    return NULL;
}`
    : ''
}

static void *isp_run_thread(void *arg) {
    (void)arg;
    CVI_S32 s32Ret = CVI_ISP_Run(0);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_Run exited with 0x%x\\n", s32Ret);
    }
    return NULL;
}

static void cleanup_pipeline(void) {
    if (g_cleanup_done) return;
    g_cleanup_done = 1;
    printf("[INFO] Shutting down SG2000 media pipeline cleanly...\\n");
    if (g_mailbox_fd >= 0) {
        close(g_mailbox_fd);
        g_mailbox_fd = -1;
    }
${tpuNode ? '    if (g_tdl_handle) { CVI_TDL_DestroyHandle(g_tdl_handle); g_tdl_handle = NULL; }' : ''}
    if (g_vpss_bound_venc) {
        MMF_CHN_S s = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
        MMF_CHN_S d = { .enModId = CVI_ID_VENC, .s32DevId = 0, .s32ChnId = 0 };
        CVI_SYS_UnBind(&s, &d);
        g_vpss_bound_venc = 0;
    }
    if (g_venc1_created) {
        CVI_VENC_StopRecvFrame(1);
        CVI_VENC_DestroyChn(1);
        g_venc1_created = 0;
    }
    if (g_venc_created) {
        CVI_VENC_StopRecvFrame(0);
        CVI_VENC_DestroyChn(0);
        g_venc_created = 0;
    }
    if (g_vi_bound_vpss) {
        MMF_CHN_S s = { .enModId = CVI_ID_VI, .s32DevId = VI_DEV_ID, .s32ChnId = VI_CHN_ID };
        MMF_CHN_S d = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 0 };
        CVI_SYS_UnBind(&s, &d);
        g_vi_bound_vpss = 0;
    }
    if (g_vpss_started) {
        CVI_VPSS_StopGrp(0);
        for (int c = 0; c < 3; c++) {
            if (g_vpss_chn_enabled[c]) {
                CVI_VPSS_DisableChn(0, c);
                g_vpss_chn_enabled[c] = 0;
            }
        }
        CVI_VPSS_DestroyGrp(0);
        g_vpss_started = 0;
    } else {
        for (int c = 0; c < 3; c++) {
            if (g_vpss_chn_enabled[c]) {
                CVI_VPSS_DisableChn(0, c);
                g_vpss_chn_enabled[c] = 0;
            }
        }
    }
    if (g_vi_chn_enabled) {
        CVI_VI_DisableChn(VI_DEV_ID, VI_CHN_ID);
        g_vi_chn_enabled = 0;
    }
${
  useOv5647
    ? `    if (g_sns_registered || g_ae_registered || g_awb_registered) {
        ALG_LIB_S ae_lib;
        ALG_LIB_S awb_lib;
        memset(&ae_lib, 0, sizeof(ae_lib));
        memset(&awb_lib, 0, sizeof(awb_lib));
        ae_lib.s32Id = VI_DEV_ID;
        awb_lib.s32Id = VI_DEV_ID;
        strncpy(ae_lib.acLibName, CVI_AE_LIB_NAME, sizeof(ae_lib.acLibName) - 1);
        strncpy(awb_lib.acLibName, CVI_AWB_LIB_NAME, sizeof(awb_lib.acLibName) - 1);
        if (g_sns_registered && stSnsOv5647_Obj.pfnUnRegisterCallback) {
            stSnsOv5647_Obj.pfnUnRegisterCallback(VI_DEV_ID, &ae_lib, &awb_lib);
            g_sns_registered = 0;
        }
        if (g_awb_registered) {
            CVI_AWB_UnRegister(VI_DEV_ID, &awb_lib);
            g_awb_registered = 0;
        }
        if (g_ae_registered) {
            CVI_AE_UnRegister(VI_DEV_ID, &ae_lib);
            g_ae_registered = 0;
        }
    }`
    : ''
}
    if (g_vi_pipe_started) {
        CVI_VI_StopPipe(VI_DEV_ID);
        g_vi_pipe_started = 0;
    }
    if (g_vi_pipe_created) {
        CVI_VI_DestroyPipe(VI_DEV_ID);
        g_vi_pipe_created = 0;
    }
    if (g_vi_dev_enabled) {
        CVI_VI_DisableDev(VI_DEV_ID);
        g_vi_dev_enabled = 0;
    }
${
  useOv5647
    ? `    if (g_mipi_dev_active >= 0) {
        CVI_MIPI_SetSensorReset(g_mipi_dev_active, 1);
        CVI_MIPI_SetSensorClock(g_mipi_dev_active, 0);
        g_mipi_dev_active = -1;
    }`
    : ''
}
    CVI_SYS_Exit();
    CVI_VB_Exit();
    unlink(DUOS_PID_FILE);
    printf("[OK] SG2000 media pipeline cleanly terminated.\\n");
}

${classLabelsBlock}
int main(int argc, char **argv) {
    (void)argc; (void)argv;
    int exit_code = EXIT_FAILURE;
    pthread_t isp_tid = 0;
    int isp_started = 0;
    pthread_t mqtt_tid = 0;
    int mqtt_started = 0;
${vencNode ? '    pthread_t venc_tid = 0;\n    int venc_started = 0;' : ''}
${vencNode && osdNode ? '    pthread_t venc_feed_tid = 0;\n    int venc_feed_started = 0;' : ''}
${vencNode && rtspNode ? '    pthread_t rtsp_tid = 0;\n    int rtsp_started = 0;' : ''}
${storageNode ? '    pthread_t rec_tid = 0;\n    int rec_started = 0;' : ''}

    install_signal_handlers();
    acquire_single_instance_lock();
    atexit(cleanup_pipeline);
    setvbuf(stdout, NULL, _IONBF, 0);
    setvbuf(stderr, NULL, _IONBF, 0);
    ev_trace_init();

    printf("[INFO] Starting DuoS Vision Studio app: %s (pid=%d)\\n", "${safeProjectName}", (int)getpid());
    if (init_vb_and_sys() != 0) goto out;
    if (init_vi_isp_pipeline() != 0) goto out;
    if (init_vpss_and_bind() != 0) goto out;
    if (init_venc_and_osd() != 0) goto out;

    printf("[INFO] Opening mailbox %s...\\n", MAILBOX_DEV_PATH);
    g_mailbox_fd = open(MAILBOX_DEV_PATH, O_RDWR);
    if (g_mailbox_fd < 0) {
        g_mailbox_ok = 0;
        fprintf(stderr, "[WARN] Mailbox device %s unavailable: %s\\n", MAILBOX_DEV_PATH, strerror(errno));
    } else {
        g_mailbox_ok = 1;
    }

${
  storageNode
    ? `    /* Preflight validation: ensure REC_MODE matches VENC_1 codec before spawning recorder */
    if (strcmp(REC_MODE, "VIDEO") == 0 && !${(vencNode1 && vencNode1.data.config.codec === 'H.264') ? '1' : '0'}) {
        fprintf(stderr, "[ERROR] REC_MODE=VIDEO requires VENC_1 codec=H.264, but VENC_1 codec is %s. Set VENC_1 Codec to H.264, then Regenerate, Build firmware, Flash.\\n", "${vencNode1 ? vencNode1.data.config.codec : 'N/A'}");
        goto out;
    } else if (strcmp(REC_MODE, "SNAPSHOT") == 0 && !${(vencNode1 && vencNode1.data.config.codec === 'MJPEG') ? '1' : '0'}) {
        fprintf(stderr, "[ERROR] REC_MODE=SNAPSHOT requires VENC_1 codec=MJPEG, but VENC_1 codec is %s. Set VENC_1 Codec to MJPEG, then Regenerate, Build firmware, Flash.\\n", "${vencNode1 ? vencNode1.data.config.codec : 'N/A'}");
        goto out;
    }

    /* Create recording directory if it doesn't exist */
    printf("[INFO] Ensuring recording directory exists: %s\\n", REC_DIR);
    if (mkdir(REC_DIR, 0755) != 0 && errno != EEXIST) {
        fprintf(stderr, "[ERROR] Failed to create recording directory %s: %s\\n", REC_DIR, strerror(errno));
        /* Continue without recording if directory creation fails */
    } else {
        printf("[OK] Recording directory ready: %s\\n", REC_DIR);
    }`
    : ''
}

${
  tpuNode
    ? `    printf("[INFO] Initializing TDL and loading model %s...\\n", MODEL_PATH);
    if (CVI_TDL_CreateHandle(&g_tdl_handle) == CVI_SUCCESS) {
${isYoloDetection ? `        cvtdl_det_algo_param_t alg_param = CVI_TDL_GetDetectionAlgoParam(g_tdl_handle, ${tdlModelEnum});
        alg_param.cls = ${numClasses};
        CVI_TDL_SetDetectionAlgoParam(g_tdl_handle, ${tdlModelEnum}, alg_param);
` : ''}        CVI_S32 tdl_ret = CVI_TDL_OpenModel(g_tdl_handle, ${tdlModelEnum}, MODEL_PATH);
        if (tdl_ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] Failed to load TPU model %s (0x%x, arch=${tdlModelEnum}, cls=${numClasses})\\n", MODEL_PATH, tdl_ret);
            fprintf(stderr, "[HINT] Check Model Arch/Num Classes, fused preprocess, or 6-branch raw head. Board syslog: grep TDLSDK /var/log/messages | tail -n 10\\n");
            goto out;
        }
${isFusedCvimodel ? `        /* Fused-preprocess model: the 1/255 normalize is baked into the TPU graph,
            so VPSS preprocessing must be skipped. Otherwise the input is scaled
            twice (x1/255^2 -> ~0) and no detection ever fires. Prebuilt SDK
            models (SCRFD/YOLOv8) are non-fused and keep VPSS preprocessing. */
        CVI_TDL_SetSkipVpssPreprocess(g_tdl_handle, ${tdlModelEnum}, true);
` : ''}        CVI_TDL_SetModelThreshold(g_tdl_handle, ${tdlModelEnum}, g_conf_threshold);
        CVI_TDL_SetModelNmsThreshold(g_tdl_handle, ${tdlModelEnum}, g_iou_threshold);
        printf("[INFO] Loaded ${isScrfd ? 'SCRFD face' : 'TPU'} model %s (conf=%.2f, iou=%.2f)\\n", MODEL_PATH, g_conf_threshold, g_iou_threshold);
    } else {
        fprintf(stderr, "[ERROR] CVI_TDL_CreateHandle failed\\n");
        goto out;
    }`
    : ''
}

    if (pthread_create(&isp_tid, NULL, isp_run_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start ISP thread\\n");
        goto out;
    }
    isp_started = 1;

    if (pthread_create(&mqtt_tid, NULL, mqtt_telemetry_thread, NULL) == 0) {
        mqtt_started = 1;
    }

${
  vencNode && rtspNode
    ? `    if (pthread_create(&rtsp_tid, NULL, rtsp_server_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start RTSP server thread\\n");
        goto out;
    }
    rtsp_started = 1;`
    : ''
}

${
  vencNode
    ? `    if (pthread_create(&venc_tid, NULL, venc_stream_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start VENC stream thread\\n");
        goto out;
    }
    venc_started = 1;`
    : ''
}

${
  vencNode && osdNode
    ? `    if (pthread_create(&venc_feed_tid, NULL, venc_feed_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start VENC feeder thread\\n");
        goto out;
    }
    venc_feed_started = 1;`
    : ''
}

${
  storageNode
    ? `    if (pthread_create(&rec_tid, NULL, recording_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start recording thread\\n");
        goto out;
    }
    rec_started = 1;`
    : ''
}

    while (g_running) {
        VIDEO_FRAME_INFO_S frame;
        ev_trace_snap_t ev_snap;
        memset(&ev_snap, 0, sizeof(ev_snap));
        int ev_this_frame = (g_ev_trace_enabled && !g_ev_trace_emitted &&
                             (int)(g_vpss_chn0_frames + 1) == g_ev_trace_target_frame);
        if (ev_this_frame) {
            ev_snap.active = 1;
            ev_snap.frame = g_ev_trace_target_frame;
            ev_snap.t0_ms = ev_now_ms();
            ev_snap.vpss0_s = ev_snap.t0_ms;
        }
        CVI_S32 vpss_ret = CVI_VPSS_GetChnFrame(0, 0, &frame, 1000);
        if (ev_this_frame) {
            ev_snap.vpss0_e = ev_now_ms();
            ev_snap.has_vpss0 = 1;
        }
        if (vpss_ret == CVI_SUCCESS) {
            g_vpss_chn0_frames++;
            if (g_vpss_chn0_frames == 1 || g_vpss_chn0_frames == 30) {
                uint64_t phy = frame.stVFrame.u64PhyAddr[0];
                uint32_t len = frame.stVFrame.u32Length[0];
                if (phy != 0 && len > 0) {
                    uint8_t *buf = (uint8_t *)CVI_SYS_Mmap(phy, len);
                    if (buf && buf != (uint8_t *)-1) {
                        uint32_t samples = 0, nonzero = 0, pmin = 255, pmax = 0;
                        uint64_t sum = 0;
                        uint32_t step = len > 4096U ? (len / 4096U) : 1U;
                        for (uint32_t i = 0; i < len && samples < 4096U; i += step) {
                            uint8_t v = buf[i];
                            if (v < pmin) pmin = v;
                            if (v > pmax) pmax = v;
                            if (v != 0) nonzero++;
                            sum += v;
                            samples++;
                        }
                        printf("[INFO] Main loop VPSS Chn0 frame #%llu: %ux%u fmt=%d phy=0x%llx len=%u min=%u max=%u avg=%u nonzero=%u/%u\\n",
                               (unsigned long long)g_vpss_chn0_frames,
                               frame.stVFrame.u32Width, frame.stVFrame.u32Height,
                               (int)frame.stVFrame.enPixelFormat,
                               (unsigned long long)phy, len,
                               pmin, pmax, samples ? (unsigned int)(sum / samples) : 0U,
                               nonzero, samples);
                        CVI_SYS_Munmap(buf, len);
                    } else {
                        printf("[WARN] Main loop VPSS Chn0 frame #%llu mmap failed (phy=0x%llx, len=%u)\\n",
                               (unsigned long long)g_vpss_chn0_frames, (unsigned long long)phy, len);
                    }
                } else {
                    printf("[WARN] Main loop VPSS Chn0 frame #%llu empty buffer (phy=0x%llx, len=%u)\\n",
                           (unsigned long long)g_vpss_chn0_frames, (unsigned long long)phy, len);
                }
            }
${
  tpuNode
    ? isScrfd
      ? `            static time_t last_ai_log = 0;
            static struct timespec last_det_pub = { 0, 0 };
            if (ev_this_frame) {
                ev_snap.pre_s = ev_now_ms();
            }
            if (g_ai_params_dirty && g_tdl_handle) {
                g_ai_params_dirty = 0;
                CVI_TDL_SetModelThreshold(g_tdl_handle, ${tdlModelEnum}, g_conf_threshold);
                CVI_TDL_SetModelNmsThreshold(g_tdl_handle, ${tdlModelEnum}, g_iou_threshold);
                printf("[AI] Updated live SCRFD thresholds: conf=%.2f iou=%.2f\\n", g_conf_threshold, g_iou_threshold);
            }
            struct timespec t_ai0, t_ai1;
            clock_gettime(CLOCK_MONOTONIC, &t_ai0);
            if (ev_this_frame) {
                ev_snap.pre_e = ev_now_ms();
                ev_snap.has_pre = 1;
                ev_snap.tpu_s = ev_snap.pre_e;
            }
            cvtdl_face_t face_meta;
            memset(&face_meta, 0, sizeof(face_meta));
            CVI_S32 ai_ret = g_tdl_handle
                ? CVI_TDL_FaceDetection(g_tdl_handle, &frame, ${tdlModelEnum}, &face_meta)
                : CVI_FAILURE;
            clock_gettime(CLOCK_MONOTONIC, &t_ai1);
            if (ev_this_frame) {
                ev_snap.tpu_e = ev_now_ms();
                ev_snap.has_tpu = 1;
                ev_snap.post_s = ev_snap.tpu_e;
            }
            float infer_ms = (float)((t_ai1.tv_sec - t_ai0.tv_sec) * 1000.0 + (t_ai1.tv_nsec - t_ai0.tv_nsec) / 1000000.0);
            g_last_infer_ms = infer_ms;
            if (g_measured_fps > 0.5f) {
                float duty = infer_ms * g_measured_fps * 0.1f;
                if (duty > 100.0f) duty = 100.0f;
                g_tpu_util_pct = duty;
            } else {
                float duty = infer_ms * 1.5f;
                if (duty > 100.0f) duty = 100.0f;
                g_tpu_util_pct = duty;
            }
            float fw = (float)(frame.stVFrame.u32Width > 0 ? frame.stVFrame.u32Width : VPSS_CHN0_W);
            float fh = (float)(frame.stVFrame.u32Height > 0 ? frame.stVFrame.u32Height : VPSS_CHN0_H);
            if (ai_ret == CVI_SUCCESS) {
                int draw_n = (int)face_meta.size;
                if (draw_n > 16) draw_n = 16;
                g_last_det_count = (int)face_meta.size;
${storageNode && recTriggerConnected ? '                if (face_meta.size > 0) { g_rec_trigger_active = 1; }\n' : ''}${
  osdNode
    ? `                osd_rect_t rects[OSD_MAX_RECTS];
                memset(rects, 0, sizeof(rects));
                for (int i = 0; i < draw_n && i < OSD_MAX_RECTS; i++) {
                    rects[i].x1 = (int)(face_meta.info[i].bbox.x1 * (float)VPSS_CHN1_W / fw);
                    rects[i].y1 = (int)(face_meta.info[i].bbox.y1 * (float)VPSS_CHN1_H / fh);
                    rects[i].x2 = (int)(face_meta.info[i].bbox.x2 * (float)VPSS_CHN1_W / fw);
                    rects[i].y2 = (int)(face_meta.info[i].bbox.y2 * (float)VPSS_CHN1_H / fh);
                    rects[i].score = face_meta.info[i].bbox.score;
                    rects[i].class_id = 0;
                    strncpy(rects[i].label, "face", sizeof(rects[i].label) - 1);
                    if (face_meta.info[i].pts.size > 0 && face_meta.info[i].pts.x && face_meta.info[i].pts.y) {
                        int kc = (int)face_meta.info[i].pts.size;
                        if (kc > OSD_MAX_KPS) kc = OSD_MAX_KPS;
                        rects[i].kp_count = kc;
                        for (int k = 0; k < kc; k++) {
                            rects[i].kp_x[k] = (int)(face_meta.info[i].pts.x[k] * (float)VPSS_CHN1_W / fw);
                            rects[i].kp_y[k] = (int)(face_meta.info[i].pts.y[k] * (float)VPSS_CHN1_H / fh);
                        }
                    }
                }
                osd_draw_boxes(rects, draw_n);`
    : ''
}
                if (g_mqtt_connected) {
                    int64_t since_pub = (int64_t)(t_ai1.tv_sec - last_det_pub.tv_sec) * 1000LL +
                                        (int64_t)(t_ai1.tv_nsec - last_det_pub.tv_nsec) / 1000000LL;
                    if (since_pub >= 66) {
                        last_det_pub = t_ai1;
                        char djson[1536];
                        int pos = snprintf(djson, sizeof(djson), "{\\"w\\":%d,\\"h\\":%d,\\"infer_ms\\":%.1f,\\"boxes\\":[",
                                           VPSS_CHN1_W, VPSS_CHN1_H, infer_ms);
                        for (int i = 0; i < draw_n && pos < (int)sizeof(djson) - 128; i++) {
                            int x1 = (int)(face_meta.info[i].bbox.x1 * (float)VPSS_CHN1_W / fw);
                            int y1 = (int)(face_meta.info[i].bbox.y1 * (float)VPSS_CHN1_H / fh);
                            int x2 = (int)(face_meta.info[i].bbox.x2 * (float)VPSS_CHN1_W / fw);
                            int y2 = (int)(face_meta.info[i].bbox.y2 * (float)VPSS_CHN1_H / fh);
                            pos += snprintf(djson + pos, sizeof(djson) - (size_t)pos,
                                            "%s{\\"x1\\":%d,\\"y1\\":%d,\\"x2\\":%d,\\"y2\\":%d,\\"score\\":%.3f,\\"cls\\":0,\\"label\\":\\"face\\"}",
                                            i > 0 ? "," : "", x1, y1, x2, y2, face_meta.info[i].bbox.score);
                        }
                        if (pos < (int)sizeof(djson) - 4) {
                            snprintf(djson + pos, sizeof(djson) - (size_t)pos, "]}");
                            if (MQTT_ENABLED) mqtt_publish_qos0(MQTT_TOPIC, djson);
                        }
                    }
                }
                if (face_meta.size > 0 && g_mailbox_fd >= 0) {
                    const cvtdl_face_info_t *best = &face_meta.info[0];
                    float cx = 0.5f * (best->bbox.x1 + best->bbox.x2);
                    float cy = 0.5f * (best->bbox.y1 + best->bbox.y2);
                    ${structName} msg;
                    msg.fields.class_id = 0; /* face */
                    msg.fields.x_norm   = (uint8_t)((cx / fw) * 255.0f);
                    msg.fields.y_norm   = (uint8_t)((cy / fh) * 255.0f);
                    msg.fields.conf_pct = (uint8_t)(best->bbox.score * 100.0f);
                    if (ev_this_frame) { ev_snap.ipc_s = ev_now_ms(); }
                    send_mailbox_ipc(msg);
                    if (ev_this_frame) { ev_snap.ipc_e = ev_now_ms(); ev_snap.has_ipc = 1; }
                }
                time_t now_ai = time(NULL);
                if (now_ai - last_ai_log >= 1) {
                    last_ai_log = now_ai;
                    if (face_meta.size > 0) {
                        const cvtdl_face_info_t *best = &face_meta.info[0];
                        printf("[AI] SCRFD ret=0x%x faces=%u best=(%.2f) [%.0f,%.0f,%.0f,%.0f] inf=%.1fms src=%ux%u\\n",
                               (unsigned int)ai_ret, face_meta.size, best->bbox.score,
                               best->bbox.x1, best->bbox.y1, best->bbox.x2, best->bbox.y2,
                               infer_ms, (unsigned int)fw, (unsigned int)fh);
                    } else {
                        printf("[AI] SCRFD ret=0x%x faces=0 inf=%.1fms src=%ux%u\\n",
                               (unsigned int)ai_ret, infer_ms, (unsigned int)fw, (unsigned int)fh);
                    }
                }
                CVI_TDL_Free(&face_meta);
                if (ev_this_frame) { ev_snap.post_e = ev_now_ms(); ev_snap.has_post = 1; }
            } else {
                if (ev_this_frame) { ev_snap.post_e = ev_now_ms(); ev_snap.has_post = 1; }
                g_last_det_count = 0;
                time_t now_ai = time(NULL);
                if (now_ai - last_ai_log >= 1) {
                    last_ai_log = now_ai;
                    printf("[AI] SCRFD failed ret=0x%x src=%ux%u\\n",
                           (unsigned int)ai_ret, (unsigned int)fw, (unsigned int)fh);
                }
            }`
      : `            static time_t last_ai_log = 0;
            static struct timespec last_det_pub = { 0, 0 };
            if (ev_this_frame) {
                ev_snap.pre_s = ev_now_ms();
            }
            if (g_ai_params_dirty && g_tdl_handle) {
                g_ai_params_dirty = 0;
                CVI_TDL_SetModelThreshold(g_tdl_handle, ${tdlModelEnum}, g_conf_threshold);
                CVI_TDL_SetModelNmsThreshold(g_tdl_handle, ${tdlModelEnum}, g_iou_threshold);
                printf("[AI] Updated live TDL thresholds: conf=%.2f iou=%.2f\\n", g_conf_threshold, g_iou_threshold);
            }
            struct timespec t_ai0, t_ai1;
            clock_gettime(CLOCK_MONOTONIC, &t_ai0);
            if (ev_this_frame) {
                ev_snap.pre_e = ev_now_ms();
                ev_snap.has_pre = 1;
                ev_snap.tpu_s = ev_snap.pre_e;
            }
            cvtdl_object_t obj_meta;
            memset(&obj_meta, 0, sizeof(obj_meta));
            CVI_S32 ai_ret = g_tdl_handle
                ? CVI_TDL_Detection(g_tdl_handle, &frame, ${tdlModelEnum}, &obj_meta)
                : CVI_FAILURE;
            clock_gettime(CLOCK_MONOTONIC, &t_ai1);
            if (ev_this_frame) {
                ev_snap.tpu_e = ev_now_ms();
                ev_snap.has_tpu = 1;
                ev_snap.post_s = ev_snap.tpu_e;
            }
            float infer_ms = (float)((t_ai1.tv_sec - t_ai0.tv_sec) * 1000.0 + (t_ai1.tv_nsec - t_ai0.tv_nsec) / 1000000.0);
            g_last_infer_ms = infer_ms;
            if (g_measured_fps > 0.5f) {
                float duty = infer_ms * g_measured_fps * 0.1f;
                if (duty > 100.0f) duty = 100.0f;
                g_tpu_util_pct = duty;
            } else {
                float duty = infer_ms * 1.5f;
                if (duty > 100.0f) duty = 100.0f;
                g_tpu_util_pct = duty;
            }
            float fw = (float)(frame.stVFrame.u32Width > 0 ? frame.stVFrame.u32Width : VPSS_CHN0_W);
            float fh = (float)(frame.stVFrame.u32Height > 0 ? frame.stVFrame.u32Height : VPSS_CHN0_H);
            if (ai_ret == CVI_SUCCESS) {
                int draw_n = (int)obj_meta.size;
                if (draw_n > 16) draw_n = 16;
                int kept_n = 0;
${
  osdNode
    ? `                osd_rect_t rects[OSD_MAX_RECTS];
                memset(rects, 0, sizeof(rects));
                for (int i = 0; i < draw_n && kept_n < OSD_MAX_RECTS; i++) {
${hasClassFilter ? '                    if (!is_class_enabled(obj_meta.info[i].classes)) continue;\n' : ''}                    rects[kept_n].x1 = (int)(obj_meta.info[i].bbox.x1 * (float)VPSS_CHN1_W / fw);
                    rects[kept_n].y1 = (int)(obj_meta.info[i].bbox.y1 * (float)VPSS_CHN1_H / fh);
                    rects[kept_n].x2 = (int)(obj_meta.info[i].bbox.x2 * (float)VPSS_CHN1_W / fw);
                    rects[kept_n].y2 = (int)(obj_meta.info[i].bbox.y2 * (float)VPSS_CHN1_H / fh);
                    rects[kept_n].score = obj_meta.info[i].bbox.score;
                    rects[kept_n].class_id = obj_meta.info[i].classes;
                    resolve_class_label(obj_meta.info[i].classes, obj_meta.info[i].name, rects[kept_n].label, sizeof(rects[kept_n].label));
                    kept_n++;
                }
                g_last_det_count = kept_n;
${storageNode && recTriggerConnected ? '                if (kept_n > 0) { g_rec_trigger_active = 1; }\n' : ''}                osd_draw_boxes(rects, kept_n);`
    : `                for (int i = 0; i < draw_n; i++) {
${hasClassFilter ? '                    if (!is_class_enabled(obj_meta.info[i].classes)) continue;\n' : ''}                    kept_n++;
                }
                g_last_det_count = kept_n;
${storageNode && recTriggerConnected ? '                if (kept_n > 0) { g_rec_trigger_active = 1; }\n' : ''}`
}
                if (g_mqtt_connected) {
                    int64_t since_pub = (int64_t)(t_ai1.tv_sec - last_det_pub.tv_sec) * 1000LL +
                                        (int64_t)(t_ai1.tv_nsec - last_det_pub.tv_nsec) / 1000000LL;
                    if (since_pub >= 66) {
                        last_det_pub = t_ai1;
                        char djson[1536];
                        int pub_n = 0;
                        int pos = snprintf(djson, sizeof(djson), "{\\"w\\":%d,\\"h\\":%d,\\"infer_ms\\":%.1f,\\"boxes\\":[",
                                           VPSS_CHN1_W, VPSS_CHN1_H, infer_ms);
                        for (int i = 0; i < draw_n && pos < (int)sizeof(djson) - 128; i++) {
${hasClassFilter ? '                            if (!is_class_enabled(obj_meta.info[i].classes)) continue;\n' : ''}                            int x1 = (int)(obj_meta.info[i].bbox.x1 * (float)VPSS_CHN1_W / fw);
                            int y1 = (int)(obj_meta.info[i].bbox.y1 * (float)VPSS_CHN1_H / fh);
                            int x2 = (int)(obj_meta.info[i].bbox.x2 * (float)VPSS_CHN1_W / fw);
                            int y2 = (int)(obj_meta.info[i].bbox.y2 * (float)VPSS_CHN1_H / fh);
                            char raw_lbl[64];
                            char esc_lbl[128];
                            resolve_class_label(obj_meta.info[i].classes, obj_meta.info[i].name, raw_lbl, sizeof(raw_lbl));
                            json_escape_str(raw_lbl, esc_lbl, sizeof(esc_lbl));
                            pos += snprintf(djson + pos, sizeof(djson) - (size_t)pos,
                                            "%s{\\"x1\\":%d,\\"y1\\":%d,\\"x2\\":%d,\\"y2\\":%d,\\"score\\":%.3f,\\"cls\\":%d,\\"label\\":\\"%s\\"}",
                                            pub_n > 0 ? "," : "", x1, y1, x2, y2, obj_meta.info[i].bbox.score, obj_meta.info[i].classes, esc_lbl);
                            pub_n++;
                        }
                        if (pos < (int)sizeof(djson) - 4) {
                            snprintf(djson + pos, sizeof(djson) - (size_t)pos, "]}");
                            if (MQTT_ENABLED) mqtt_publish_qos0(MQTT_TOPIC, djson);
                        }
                    }
                }
                if (obj_meta.size > 0 && g_mailbox_fd >= 0) {
                    const cvtdl_object_info_t *best = &obj_meta.info[0];
                    float cx = 0.5f * (best->bbox.x1 + best->bbox.x2);
                    float cy = 0.5f * (best->bbox.y1 + best->bbox.y2);
                    ${structName} msg;
                    msg.fields.class_id = (uint8_t)(best->classes & 0xFF);
                    msg.fields.x_norm   = (uint8_t)((cx / fw) * 255.0f);
                    msg.fields.y_norm   = (uint8_t)((cy / fh) * 255.0f);
                    msg.fields.conf_pct = (uint8_t)(best->bbox.score * 100.0f);
                    if (ev_this_frame) { ev_snap.ipc_s = ev_now_ms(); }
                    send_mailbox_ipc(msg);
                    if (ev_this_frame) { ev_snap.ipc_e = ev_now_ms(); ev_snap.has_ipc = 1; }
                }
                time_t now_ai = time(NULL);
                if (now_ai - last_ai_log >= 1) {
                    last_ai_log = now_ai;
                    if (obj_meta.size > 0) {
                        const cvtdl_object_info_t *best = &obj_meta.info[0];
                        printf("[AI] TDL ret=0x%x objs=%u best=(cls=%d,%.2f) [%.0f,%.0f,%.0f,%.0f] inf=%.1fms src=%ux%u\\n",
                               (unsigned int)ai_ret, obj_meta.size, best->classes, best->bbox.score,
                               best->bbox.x1, best->bbox.y1, best->bbox.x2, best->bbox.y2,
                               infer_ms, (unsigned int)fw, (unsigned int)fh);
                    } else {
                        printf("[AI] TDL ret=0x%x objs=0 inf=%.1fms src=%ux%u\\n",
                               (unsigned int)ai_ret, infer_ms, (unsigned int)fw, (unsigned int)fh);
                    }
                }
                CVI_TDL_Free(&obj_meta);
                if (ev_this_frame) { ev_snap.post_e = ev_now_ms(); ev_snap.has_post = 1; }
            } else {
                if (ev_this_frame) { ev_snap.post_e = ev_now_ms(); ev_snap.has_post = 1; }
                g_last_det_count = 0;
                time_t now_ai = time(NULL);
                if (now_ai - last_ai_log >= 1) {
                    last_ai_log = now_ai;
                    printf("[AI] TDL failed ret=0x%x src=%ux%u\\n",
                           (unsigned int)ai_ret, (unsigned int)fw, (unsigned int)fh);
                }
            }`
    : ''
}
            CVI_VPSS_ReleaseChnFrame(0, 0, &frame);
            if (ev_this_frame) {
                double ev_frame_end = ev_now_ms();
                g_ev_trace_emitted = 1;
                ev_trace_flush_snapshot(&ev_snap, ev_frame_end, g_tpu_util_pct);
            }
        } else {
            g_last_vpss_err = vpss_ret;
            usleep(10000);
        }
    }
    exit_code = EXIT_SUCCESS;

out:
    g_running = 0;
    if (g_venc_graceful_stop) {
        /* VENC-only release: never call cleanup_pipeline() or CVI_ISP_Exit/VI/SYS/VB
         * teardown here so the SG2000 driver cannot hit the double-release hang. */
${vencNode && osdNode ? '        if (venc_feed_started) pthread_join(venc_feed_tid, NULL);' : ''}
${vencNode ? '        if (venc_started) pthread_join(venc_tid, NULL);' : ''}
${vencNode && rtspNode ? '        if (rtsp_started) pthread_join(rtsp_tid, NULL);' : ''}
${storageNode ? '        if (rec_started) pthread_join(rec_tid, NULL);' : ''}
${
  vencNode
    ? `        if (g_vpss_bound_venc) {
            MMF_CHN_S vs = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
            MMF_CHN_S vd = { .enModId = CVI_ID_VENC, .s32DevId = 0, .s32ChnId = 0 };
            (void)CVI_SYS_UnBind(&vs, &vd);
            g_vpss_bound_venc = 0;
        }
        if (g_venc_created) {
            printf("[INFO] SIGUSR1: releasing VENC Chn 0 only (skipping VI/ISP/SYS teardown)...\\n");
            (void)CVI_VENC_StopRecvFrame(0);
            (void)CVI_VENC_ResetChn(0);
            (void)CVI_VENC_DestroyChn(0);
            g_venc_created = 0;
            printf("[OK] VENC Chn 0 released; exiting cleanly.\\n");
        }`
    : ''
}
${
  vencNode1
    ? `        if (g_venc1_created) {
            printf("[INFO] SIGUSR1: releasing VENC Chn 1...\\n");
            (void)CVI_VENC_StopRecvFrame(1);
            (void)CVI_VENC_ResetChn(1);
            (void)CVI_VENC_DestroyChn(1);
            g_venc1_created = 0;
            printf("[OK] VENC Chn 1 released.\\n");
        }`
    : ''
}
        unlink(DUOS_PID_FILE);
        fflush(stdout);
        _exit(0);
    }
${vencNode && osdNode ? '    if (venc_feed_started) pthread_join(venc_feed_tid, NULL);' : ''}
${vencNode ? '    if (venc_started) pthread_join(venc_tid, NULL);' : ''}
${vencNode && rtspNode ? '    if (rtsp_started) pthread_join(rtsp_tid, NULL);' : ''}
${storageNode ? '    if (rec_started) pthread_join(rec_tid, NULL);' : ''}
    if (mqtt_started) pthread_join(mqtt_tid, NULL);
    if (isp_started) {
        CVI_ISP_Exit(VI_DEV_ID);
        pthread_join(isp_tid, NULL);
    }
    cleanup_pipeline();
    return exit_code;
}
`;

  const cmakeLists = `cmake_minimum_required(VERSION 3.16)
project(duos_vision_app C CXX)

set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 17)

if(NOT DEFINED ENV{MILKV_DUO_SDK})
  message(FATAL_ERROR "MILKV_DUO_SDK environment variable must point to Milk-V Duo Buildroot SDK V2")
endif()

set(CVI_SDK_DIR "$ENV{MILKV_DUO_SDK}/cvi_mpi" CACHE PATH "Sophgo CVI Media SDK V2")
${tpuNode ? 'set(TDL_SDK_DIR "$ENV{MILKV_DUO_SDK}/tdl_sdk" CACHE PATH "Sophgo TDL SDK")\nset(TPU_SDK_DIR "$ENV{MILKV_DUO_SDK}/install/soc_sg2000_milkv_duos_musl_riscv64_sd/tpu_musl_riscv64/cvitek_tpu_sdk" CACHE PATH "Sophgo TPU Runtime SDK")' : ''}

include_directories(
  \${CVI_SDK_DIR}/include
  \${CVI_SDK_DIR}/include/linux
  \${CVI_SDK_DIR}/include/isp/cv181x
${tpuNode ? '  ${TDL_SDK_DIR}/include' : ''}
)

link_directories(
  \${CVI_SDK_DIR}/lib
${tpuNode ? '  ${TDL_SDK_DIR}/install/lib\n  ${TDL_SDK_DIR}/lib\n  ${TPU_SDK_DIR}/lib' : ''}
)

add_executable(duos_vision_app main.c)
target_compile_options(duos_vision_app PRIVATE -O2 -Wall -Wextra)
target_link_libraries(duos_vision_app
  -Wl,--start-group
${useOv5647 ? '  ${CVI_SDK_DIR}/lib/libsns_ov5647.a\n' : ''}  sys
  vi
  isp
  isp_algo
  ae
  awb
  vpss
  vo
  venc
  rgn
  -Wl,--end-group
${tpuNode ? '  cvi_tdl\n  cviruntime' : ''}
  pthread
  m
)
`;

  const pinmuxLines = periphNodes.map((n) => {
    const pinId = String(n.data.config.pinId ?? '');
    const pinDef = PIN_BY_ID[pinId];
    const func = sanitizeShellToken(String(n.data.config.pinFunc ?? pinDef?.defaultFunc ?? 'GPIO'));
    const pinLabel = sanitizeShellToken(pinDef ? pinDef.name.split(' ')[0] : pinId);
    const inst = sanitizeShellToken(n.data.instanceName);
    if (!pinLabel || !func) {
      return `echo "[SKIP] ${inst}: missing pin or function assignment"`;
    }
    let detail = '';
    if (n.data.typeId === 'gpio_pin') {
      detail = `dir=${n.data.config.direction ?? 'OUT'}, pull=${n.data.config.pullMode ?? 'NONE'}, active=${n.data.config.activeLevel ?? 'HIGH'}, default=${n.data.config.defaultState ?? 0}`;
    } else if (n.data.typeId === 'pwm_out') {
      detail = `freq=${n.data.config.pwmFreqHz ?? 50}Hz, duty=${n.data.config.pwmDutyPct ?? 7.5}%, polarity=${n.data.config.pwmPolarity ?? 'NORMAL'}`;
    } else if (n.data.typeId === 'i2c_master') {
      detail = `bus=${n.data.config.i2cBus ?? '/dev/i2c-2'}, addr=${n.data.config.i2cAddr ?? '0x3C'}, speed=${n.data.config.i2cSpeedHz ?? 400000}Hz`;
    } else if (n.data.typeId === 'spi_master') {
      detail = `bus=${n.data.config.spiBus ?? '/dev/spidev2.0'}, clk=${n.data.config.spiClockHz ?? 10000000}Hz, mode=${n.data.config.spiMode ?? 0}, bpw=${n.data.config.spiBitsPerWord ?? 8}`;
    } else if (n.data.typeId === 'uart_comm') {
      detail = `dev=${n.data.config.uartDev ?? '/dev/ttyS1'}, baud=${n.data.config.baudRate ?? 115200}, ${n.data.config.uartDataBits ?? 8}${String(n.data.config.uartParity ?? 'NONE')[0]}${n.data.config.uartStopBits ?? 1}`;
    } else if (n.data.typeId === 'adc_read') {
      detail = `ch=${n.data.config.adcChannel ?? 'ADC1'}, rate=${n.data.config.sampleRateHz ?? 100}Hz, vref=${n.data.config.adcVrefMv ?? 1800}mV, bits=${n.data.config.adcResolutionBits ?? 12}`;
    }
    return `# ${inst}: ${detail || n.data.title}
echo "[PINMUX] ${inst} -> ${pinId} (${pinLabel}) = ${func}"
duo-pinmux -w ${pinLabel}/${func}`;
  });

  const pinmuxSh = `#!/bin/sh
# Generated Milk-V Duo S (SG2000) Pinmux Setup Script
# Project: ${safeProjectName}
set -eu

command -v duo-pinmux >/dev/null 2>&1 || {
  echo "[ERROR] duo-pinmux utility not found on target board." >&2
  exit 1
}

echo "[INFO] Configuring J3/J4 pinmux via duo-pinmux..."
${
  pinmuxLines.length > 0
    ? pinmuxLines.join('\n\n')
    : 'echo "[INFO] No external J3/J4 peripherals assigned."'
}

echo "[OK] Pinmux configuration applied."
`;

  const queueDepth = Math.max(1, Math.min(64, Number(taskNode?.data.config.queueDepth ?? 8)));
  const pwmDutyPct = Math.max(0, Math.min(100, Number(pwmNode?.data.config.pwmDutyPct ?? 7.5)));
  const pwmPolarity = escapeCString(String(pwmNode?.data.config.pwmPolarity ?? 'NORMAL'));
  const freertosPeripherals = [
    gpioNode ? `GPIO(${gpioNode.data.config.pinId ?? 'J3-14'}, dir=${gpioNode.data.config.direction ?? 'OUT'}, pull=${gpioNode.data.config.pullMode ?? 'NONE'})` : '',
    i2cNode ? `I2C(${i2cNode.data.config.i2cBus ?? '/dev/i2c-2'} @ ${i2cNode.data.config.i2cSpeedHz ?? 400000}Hz, addr=${i2cNode.data.config.i2cAddr ?? '0x3C'})` : '',
    spiNode ? `SPI(${spiNode.data.config.spiBus ?? '/dev/spidev2.0'} @ ${spiNode.data.config.spiClockHz ?? 10000000}Hz, mode=${spiNode.data.config.spiMode ?? 0})` : '',
    uartNode ? `UART(${uartNode.data.config.uartDev ?? '/dev/ttyS1'} @ ${uartNode.data.config.baudRate ?? 115200}bps)` : '',
    adcNode ? `ADC(${adcNode.data.config.adcChannel ?? 'ADC1'}, ${adcNode.data.config.sampleRateHz ?? 100}Hz, ${adcNode.data.config.adcVrefMv ?? 1800}mV)` : '',
  ].filter(Boolean);

  const freertosC = `/*
 * DuoS Vision Studio — Generated Little Core FreeRTOS Application
 * Target      : Milk-V Duo S (SG2000, RISC-V C906 @ 700MHz FreeRTOS)
 * Toolchain   : riscv64-unknown-elf-gcc
 * Tasks       : ${rtosTasks.length} | Mutexes: ${rtosMutexes.length} | Semaphores: ${rtosSems.length} | Queues: ${rtosQueues.length} | Timers: ${rtosTimers.length} | ISRs: ${rtosIsrs.length}
 * Peripherals : ${freertosPeripherals.length ? freertosPeripherals.join(' | ') : 'None'}
 */

#include <stdio.h>
#include <stdint.h>
#include <stdbool.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include "semphr.h"
#include "timers.h"
#include "cvi_mailbox.h"
/* USER CODE BEGIN INCLUDES */
/* USER CODE END INCLUDES */

#define IPC_CMD_ID          0x${cmdId.toString(16).padStart(2, '0')}
#define TASK_PRIORITY       (${Math.max(1, Math.min(7, Number(taskNode?.data.config.priority ?? 3)))})
#define TASK_STACK_WORDS    (${Math.max(256, Math.round(Number(taskNode?.data.config.stackSize ?? 4096) / 4))})
#define TASK_PERIOD_MS      (${Math.max(1, Number(taskNode?.data.config.periodMs ?? 20))})
#define QUEUE_DEPTH         (${queueDepth})
#define PWM_FREQ_HZ         (${Math.max(1, Number(pwmNode?.data.config.pwmFreqHz ?? 50))})
#define PWM_DUTY_PERMILLE   (${Math.round(pwmDutyPct * 10)})
#define PWM_POLARITY        "${pwmPolarity}"
#define PWM_PIN_FUNC        "${escapeCString(String(pwmNode?.data.config.pinFunc ?? 'PWM_4'))}"
/* USER CODE BEGIN DEFINES */
/* USER CODE END DEFINES */

/* Matches Big Core mailbox_ipc structFields layout */
typedef union {
    struct __attribute__((packed)) {
${ipcFieldDecls}
    } fields;
    uint32_t raw;
} ${structName};

static QueueHandle_t g_ipc_queue = NULL;
${rtosMutexes.map((m) => `static SemaphoreHandle_t g_mtx_${m.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')} = NULL;`).join('\n')}
${rtosSems.map((s) => `static SemaphoreHandle_t g_sem_${s.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')} = NULL;`).join('\n')}
${rtosQueues.map((q) => `static QueueHandle_t g_que_${q.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')} = NULL;`).join('\n')}
${rtosTimers.map((t) => `static TimerHandle_t g_tmr_${t.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')} = NULL;`).join('\n')}
/* USER CODE BEGIN GLOBALS */
/* USER CODE END GLOBALS */

void mailbox_rx_isr(uint8_t cmd_id, uint32_t param) {
    if (cmd_id != IPC_CMD_ID || g_ipc_queue == NULL) return;
    ${structName} msg;
    msg.raw = param;
    BaseType_t woken = pdFALSE;
    if (xQueueSendFromISR(g_ipc_queue, &msg, &woken) == pdTRUE) {
        portYIELD_FROM_ISR(woken);
    }
}

${rtosIsrs
  .map((isr) => {
    const safe = isr.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const body = String(isr.data.config.customCode ?? 'BaseType_t woken = pdFALSE;\n(void)woken;').trimEnd();
    return `/* External GPIO/IRQ ISR: ${isr.data.instanceName} (edge=${isr.data.config.isrEdge ?? 'RISING'}) */
void ext_isr_${safe}(void) {
${body.split('\n').map((l) => `    ${l}`).join('\n')}
}
`;
  })
  .join('\n')}
${rtosTimers
  .map((tmr) => {
    const safe = tmr.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const body = String(tmr.data.config.customCode ?? '/* periodic callback */').trimEnd();
    return `/* FreeRTOS Soft Timer callback: ${tmr.data.instanceName} */
static void vTimerCb_${safe}(TimerHandle_t xTimer) {
    (void)xTimer;
${body.split('\n').map((l) => `    ${l}`).join('\n')}
}
`;
  })
  .join('\n')}
${(rtosTasks.length > 0 ? rtosTasks : [])
  .map((t) => {
    const safe = t.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const period = Math.max(1, Number(t.data.config.periodMs ?? 20));
    const prio = Math.max(1, Math.min(7, Number(t.data.config.priority ?? 3)));
    const body = String(
      t.data.config.customCode ??
        '/* Add task logic here or edit in the Task inspector */'
    ).trimEnd();
    return `static void vTask_${safe}(void *pvParameters) {
    (void)pvParameters;
    ${structName} rx_msg;
    TickType_t last_wake = xTaskGetTickCount();
    printf("[RTOS] %s started (prio=%d, period=%dms)\\n", "${escapeCString(t.data.instanceName)}", ${prio}, ${period});

    for (;;) {
        bool has_ipc_msg = (xQueueReceive(g_ipc_queue, &rx_msg, 0) == pdTRUE);
        (void)has_ipc_msg;
${body.split('\n').map((l) => `        ${l}`).join('\n')}
        /* USER CODE BEGIN LOOP_${safe.toUpperCase()} */
        /* USER CODE END LOOP_${safe.toUpperCase()} */
        vTaskDelayUntil(&last_wake, pdMS_TO_TICKS(${period}));
    }
}
`;
  })
  .join('\n')}
int freertos_user_app_init(void) {
    g_ipc_queue = xQueueCreate(QUEUE_DEPTH, sizeof(${structName}));
    if (g_ipc_queue == NULL) {
        printf("[RTOS][ERROR] Failed to allocate IPC queue\\n");
        return -1;
    }
${rtosMutexes.map((m) => `    g_mtx_${m.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')} = xSemaphoreCreateMutex();`).join('\n')}
${rtosSems
  .map((s) => {
    const safe = s.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const isCount = String(s.data.config.semType ?? 'BINARY') === 'COUNTING';
    const maxCnt = Math.max(1, Number(s.data.config.semMaxCount ?? 8));
    return isCount
      ? `    g_sem_${safe} = xSemaphoreCreateCounting(${maxCnt}, 0);`
      : `    g_sem_${safe} = xSemaphoreCreateBinary();`;
  })
  .join('\n')}
${rtosQueues
  .map((q) => {
    const safe = q.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const depth = Math.max(1, Number(q.data.config.queueDepth ?? 16));
    const itemType = String(q.data.config.itemType ?? 'uint32_t').replace(/[^a-zA-Z0-9_ ]/g, '') || 'uint32_t';
    return `    g_que_${safe} = xQueueCreate(${depth}, sizeof(${itemType}));`;
  })
  .join('\n')}
${rtosTimers
  .map((t) => {
    const safe = t.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const period = Math.max(1, Number(t.data.config.periodMs ?? 500));
    const autoReload = t.data.config.timerAutoReload !== false ? 'pdTRUE' : 'pdFALSE';
    return `    g_tmr_${safe} = xTimerCreate("${escapeCString(t.data.instanceName)}", pdMS_TO_TICKS(${period}), ${autoReload}, NULL, vTimerCb_${safe});
    if (g_tmr_${safe} != NULL) xTimerStart(g_tmr_${safe}, 0);`;
  })
  .join('\n')}
    /* USER CODE BEGIN INIT */
    /* USER CODE END INIT */
${rtosTasks
  .map((t) => {
    const safe = t.data.instanceName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const stackWords = Math.max(256, Math.round(Number(t.data.config.stackSize ?? 4096) / 4));
    const prio = Math.max(1, Math.min(7, Number(t.data.config.priority ?? 3)));
    return `    if (xTaskCreate(vTask_${safe}, "${escapeCString(t.data.instanceName)}", ${stackWords}, NULL, ${prio}, NULL) != pdPASS) return -1;`;
  })
  .join('\n')}
    return 0;
}
`;

  const mcuLoopHz = Math.max(1, Math.min(1000, Number(mcuNode?.data.config.loopHz ?? 2)));
  const mcuMode = escapeCString(String(mcuNode?.data.config.mcuMode ?? 'HEARTBEAT'));
  const mcuWakePin = escapeCString(String(mcuNode?.data.config.wakePin ?? 'J4-47'));
  const mcuCodeLang = String(mcuNode?.data.config.mcuCodeLang ?? 'c');
  const mcuCustomCode = String(
    mcuNode?.data.config.customCode ??
      'heartbeat ^= 0x01;\nif (heartbeat) P1 |= 0x01;\nelse P1 &= (uint8_t)~0x01;'
  ).trimEnd();
  const mcu8051C = `/*
 * DuoS Vision Studio — Generated SG2000 DW8051 RTC/PWR Firmware
 * Target   : Internal 8051 subsystem (native PWR pins J4-47..J4-50 only)
 * Mode     : ${mcuMode} | Language: ${mcuCodeLang.toUpperCase()}
 * Wake Pin : ${mcuWakePin} (PWR_GPIO_0..3 / MCU_I2C / PWR_UART0)
 * Compiler : sdcc -mmcs51 mcu8051_main.c
 */

#include <stdint.h>
/* USER CODE BEGIN INCLUDES */
/* USER CODE END INCLUDES */

#define LOOP_HZ     ${mcuLoopHz}
#define IPC_CMD_ID  0x${cmdId.toString(16).padStart(2, '0')}
#define MCU_MODE    "${mcuMode}"
#define WAKE_PIN    "${mcuWakePin}"
/* USER CODE BEGIN DEFINES */
/* USER CODE END DEFINES */

__sfr __at(0x80) P0;
__sfr __at(0x90) P1;
__sfr __at(0xA0) P2;
__sfr __at(0xB0) P3;
__sfr __at(0x88) TCON;
__sfr __at(0x89) TMOD;
__sfr __at(0x8A) TL0;
__sfr __at(0x8B) TL1;
__sfr __at(0x8C) TH0;
__sfr __at(0x8D) TH1;
__sfr __at(0xA8) IE;
__sfr __at(0xB8) IP;
__sfr __at(0xD0) PSW;
__sfr __at(0x98) SCON;
__sfr __at(0x99) SBUF;

typedef struct {
${ipcFieldDecls}
} ipc_rx_data_t;

volatile uint8_t ipc_rx_flag = 0;
volatile ipc_rx_data_t ipc_rx_data;
/* USER CODE BEGIN GLOBALS */
/* USER CODE END GLOBALS */

static void delay_ms(uint16_t ms) {
    volatile uint16_t i, j;
    for (i = 0; i < ms; i++) {
        for (j = 0; j < 120; j++) {
            /* busy wait */
        }
    }
}

void main(void) {
    uint8_t heartbeat = 0;
    P0 = 0x00;
    P1 = 0x00;
    /* USER CODE BEGIN INIT */
    /* USER CODE END INIT */

    while (1) {
${
  mcuCodeLang === 'asm51'
    ? `        __asm\n${mcuCustomCode.split('\n').map((l) => `        ${l}`).join('\n')}\n        __endasm;`
    : mcuCustomCode.split('\n').map((l) => `        ${l}`).join('\n')
}
        /* USER CODE BEGIN LOOP */
        /* USER CODE END LOOP */
        delay_ms(1000 / LOOP_HZ);
    }
}
`;

  return {
    'src/big_core/main.c': mainC,
    'src/big_core/CMakeLists.txt': cmakeLists,
    'src/big_core/pinmux_setup.sh': pinmuxSh,
    'src/little_core/freertos_app.c': freertosC,
    'src/mcu_8051/mcu8051_main.c': mcu8051C,
  };
}
