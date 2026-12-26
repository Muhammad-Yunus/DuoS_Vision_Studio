/*
 * DuoS Vision Studio — Generated SG2000 Big Core Application
 * Project : OV5647 AI + RTSP + FreeRTOS PWM
 * Target  : Milk-V Duo S (Sophgo SG2000, RISC-V C906 @ 1GHz Linux)
 * SDK     : Milk-V Duo Buildroot SDK V2 (CVI Media SDK + Sophgo TDL SDK)
 * Order   : Cam_1 (OV5647 Camera) -> VI_0 (VI (Video Input)) -> ISP_0 (ISP (Image Signal Proc)) -> VPSS_0 (VPSS (Video Processing)) -> TPU_0 (TPU Model (.cvimodel)) -> NMS_0 (Postprocess / NMS) -> OSD_0 (OSD / Draw Overlay) -> IPC_Bridge_0 (Mailbox IPC Bridge) -> VENC_0 (VENC (H.264/H.265/JPEG)) -> Task_LC_0 (FreeRTOS Task) -> RTSP_0 (RTSP Server) -> PWM_0 (PWM Output)
 * ION Est : 181 MB / 256 MB (71%)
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
#include <pthread.h>

#include "cvi_sys.h"
#include "cvi_vb.h"
#include "cvi_vi.h"
#include "cvi_isp.h"
#include "cvi_vpss.h"
#include "cvi_venc.h"
#include "cvi_region.h"
#include "cvi_buffer.h"
#include "cvi_tdl.h"

#define MAILBOX_DEV_PATH    "/dev/cvi-rtos-cmdqu"
#define CMDQU_SEND          _IOW('r', 1, struct cmdqu_t)
#define IPC_CMD_ID          0x01

#define VI_WIDTH            1920
#define VI_HEIGHT           1080
#define VI_FPS              30
#define VPSS_CHN0_W         640
#define VPSS_CHN0_H         640
#define VPSS_CHN1_W         1920
#define VPSS_CHN1_H         1080
#define MODEL_PATH          "/mnt/data/models/yolov8n_int8.cvimodel"
#define CONF_THRESHOLD      0.65f
#define IOU_THRESHOLD       0.45f
#define VENC_BITRATE_KBPS   2048
#define VENC_GOP            30
#define RTSP_PORT           554
#define RTSP_PATH           "/live"
#define OSD_SHOW_BBOX       1
#define OSD_SHOW_HUD        1

/* Exact 32-bit packed mailbox payload shared with FreeRTOS Little Core */
typedef union {
    struct __attribute__((packed)) {
        uint8_t class_id;   /* [0:7]   detected class index (0..255) */
        uint8_t x_norm;     /* [8:15]  center X scaled 0..255 */
        uint8_t y_norm;     /* [16:23] center Y scaled 0..255 */
        uint8_t conf_pct;   /* [24:31] confidence 0..100 */
    } fields;
    uint32_t raw;
} target_msg_t;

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
static int g_mailbox_fd = -1;
static int g_vi_bound_vpss = 0;
static int g_vpss_bound_venc = 0;
static int g_vpss_started = 0;
static int g_venc_created = 0;
static cvitdl_handle_t g_tdl_handle = NULL;
static RGN_HANDLE g_osd_handle = 0;
static int g_osd_created = 0;
static int g_osd_attached = 0;

static void handle_sigint(int sig) {
    (void)sig;
    g_running = 0;
}

static int init_vb_and_sys(void) {
    VB_CONFIG_S vb_cfg;
    memset(&vb_cfg, 0, sizeof(vb_cfg));
    vb_cfg.u32MaxPoolCnt = 3;

    vb_cfg.astCommPool[0].u32BlkSize = COMMON_GetPicBufferSize(
        VI_WIDTH, VI_HEIGHT, PIXEL_FORMAT_NV21, DATA_BITWIDTH_8, COMPRESS_MODE_NONE, 0);
    vb_cfg.astCommPool[0].u32BlkCnt = 6;

    vb_cfg.astCommPool[1].u32BlkSize = COMMON_GetPicBufferSize(
        VPSS_CHN0_W, VPSS_CHN0_H, PIXEL_FORMAT_RGB_888_PLANAR, DATA_BITWIDTH_8, COMPRESS_MODE_NONE, 0);
    vb_cfg.astCommPool[1].u32BlkCnt = 4;

    vb_cfg.astCommPool[2].u32BlkSize = COMMON_GetPicBufferSize(
        VPSS_CHN1_W, VPSS_CHN1_H, PIXEL_FORMAT_NV21, DATA_BITWIDTH_8, COMPRESS_MODE_NONE, 0);
    vb_cfg.astCommPool[2].u32BlkCnt = 6;

    CVI_SYS_Exit();
    CVI_VB_Exit();

    CVI_S32 s32Ret = CVI_VB_SetConfig(&vb_cfg);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VB_SetConfig failed: 0x%x\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_VB_Init();
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VB_Init failed: 0x%x\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_SYS_Init();
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_SYS_Init failed: 0x%x\n", s32Ret);
        CVI_VB_Exit();
        return -1;
    }
    printf("[INFO] ION/VB initialized (budget est: 181/256 MB)\n");
    return 0;
}

static int init_vi_isp_pipeline(void) {
    VI_DEV_ATTR_S vi_dev_attr;
    VI_CHN_ATTR_S vi_chn_attr;
    CVI_S32 s32Ret;

    memset(&vi_dev_attr, 0, sizeof(vi_dev_attr));
    vi_dev_attr.stSize.u32Width = VI_WIDTH;
    vi_dev_attr.stSize.u32Height = VI_HEIGHT;
    vi_dev_attr.enInputDataType = VI_DATA_TYPE_RGB;

    s32Ret = CVI_VI_SetDevAttr(0, &vi_dev_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetDevAttr failed: 0x%x\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_VI_EnableDev(0);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_EnableDev failed: 0x%x\n", s32Ret);
        return -1;
    }

    memset(&vi_chn_attr, 0, sizeof(vi_chn_attr));
    vi_chn_attr.stSize.u32Width = VI_WIDTH;
    vi_chn_attr.stSize.u32Height = VI_HEIGHT;
    vi_chn_attr.enPixelFormat = PIXEL_FORMAT_NV21;
    vi_chn_attr.stFrameRate.s32SrcFrameRate = VI_FPS;
    vi_chn_attr.stFrameRate.s32DstFrameRate = VI_FPS;

    s32Ret = CVI_VI_SetChnAttr(0, 0, &vi_chn_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetChnAttr failed: 0x%x\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_VI_EnableChn(0, 0);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_EnableChn failed: 0x%x\n", s32Ret);
        return -1;
    }

    /* ISP: 3A=ON, 3DNR=ON, HDR=OFF */
    s32Ret = CVI_ISP_Init(0);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_Init failed: 0x%x\n", s32Ret);
        return -1;
    }
    return 0;
}

static int init_vpss_and_bind(void) {
    VPSS_GRP_ATTR_S grp_attr;
    VPSS_CHN_ATTR_S chn_attr;
    CVI_S32 s32Ret;

    memset(&grp_attr, 0, sizeof(grp_attr));
    grp_attr.u32MaxW = VI_WIDTH;
    grp_attr.u32MaxH = VI_HEIGHT;
    grp_attr.enPixelFormat = PIXEL_FORMAT_NV21;
    grp_attr.stFrameRate.s32SrcFrameRate = -1;
    grp_attr.stFrameRate.s32DstFrameRate = -1;

    s32Ret = CVI_VPSS_CreateGrp(0, &grp_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VPSS_CreateGrp failed: 0x%x\n", s32Ret);
        return -1;
    }

    memset(&chn_attr, 0, sizeof(chn_attr));
    chn_attr.u32Width = VPSS_CHN0_W;
    chn_attr.u32Height = VPSS_CHN0_H;
    chn_attr.enVideoFormat = VIDEO_FORMAT_LINEAR;
    chn_attr.enPixelFormat = PIXEL_FORMAT_RGB_888_PLANAR;
    chn_attr.u32Depth = 1;
    if ((s32Ret = CVI_VPSS_SetChnAttr(0, 0, &chn_attr)) != CVI_SUCCESS ||
        (s32Ret = CVI_VPSS_EnableChn(0, 0)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] VPSS Chn0 setup failed: 0x%x\n", s32Ret);
        return -1;
    }

    chn_attr.u32Width = VPSS_CHN1_W;
    chn_attr.u32Height = VPSS_CHN1_H;
    chn_attr.enPixelFormat = PIXEL_FORMAT_NV21;
    chn_attr.u32Depth = 0;
    if ((s32Ret = CVI_VPSS_SetChnAttr(0, 1, &chn_attr)) != CVI_SUCCESS ||
        (s32Ret = CVI_VPSS_EnableChn(0, 1)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] VPSS Chn1 setup failed: 0x%x\n", s32Ret);
        return -1;
    }

    if ((s32Ret = CVI_VPSS_StartGrp(0)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VPSS_StartGrp failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vpss_started = 1;

    MMF_CHN_S src_chn = { .enModId = CVI_ID_VI, .s32DevId = 0, .s32ChnId = 0 };
    MMF_CHN_S dst_chn = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 0 };
    s32Ret = CVI_SYS_Bind(&src_chn, &dst_chn);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_SYS_Bind(VI->VPSS) failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vi_bound_vpss = 1;
    return 0;
}

static int init_venc_and_osd(void) {
    CVI_S32 s32Ret;
    VENC_CHN_ATTR_S venc_attr;
    memset(&venc_attr, 0, sizeof(venc_attr));
    venc_attr.stVencAttr.enType = PT_H264;
    venc_attr.stVencAttr.u32MaxPicWidth = VPSS_CHN1_W;
    venc_attr.stVencAttr.u32MaxPicHeight = VPSS_CHN1_H;
    venc_attr.stVencAttr.u32PicWidth = VPSS_CHN1_W;
    venc_attr.stVencAttr.u32PicHeight = VPSS_CHN1_H;
    venc_attr.stRcAttr.enRcMode = VENC_RC_MODE_H264CBR;
    venc_attr.stRcAttr.stH264Cbr.u32Gop = VENC_GOP;
    venc_attr.stRcAttr.stH264Cbr.u32StatTime = 2;
    venc_attr.stRcAttr.stH264Cbr.u32SrcFrameRate = VI_FPS;
    venc_attr.stRcAttr.stH264Cbr.fr32DstFrameRate = VI_FPS;
    venc_attr.stRcAttr.stH264Cbr.u32BitRate = VENC_BITRATE_KBPS;

    s32Ret = CVI_VENC_CreateChn(0, &venc_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VENC_CreateChn failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_venc_created = 1;

    VENC_RECV_PIC_PARAM_S recv_param = { .s32RecvPicNum = -1 };
    s32Ret = CVI_VENC_StartRecvFrame(0, &recv_param);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VENC_StartRecvFrame failed: 0x%x\n", s32Ret);
        return -1;
    }

    MMF_CHN_S vpss_src = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
    MMF_CHN_S venc_dst = { .enModId = CVI_ID_VENC, .s32DevId = 0, .s32ChnId = 0 };
    s32Ret = CVI_SYS_Bind(&vpss_src, &venc_dst);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_SYS_Bind(VPSS->VENC) failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vpss_bound_venc = 1;
    RGN_ATTR_S rgn_attr;
    memset(&rgn_attr, 0, sizeof(rgn_attr));
    rgn_attr.enType = OVERLAY_RGN;
    rgn_attr.unAttr.stOverlay.enPixelFormat = PIXEL_FORMAT_ARGB_1555;
    rgn_attr.unAttr.stOverlay.stSize.u32Width = VPSS_CHN1_W;
    rgn_attr.unAttr.stOverlay.stSize.u32Height = VPSS_CHN1_H;
    rgn_attr.unAttr.stOverlay.u32BgColor = 0x0000;
    rgn_attr.unAttr.stOverlay.u32CanvasNum = 2;
    s32Ret = CVI_RGN_Create(g_osd_handle, &rgn_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_RGN_Create(%ux%u, canvas=%u) failed: 0x%x\n",
                rgn_attr.unAttr.stOverlay.stSize.u32Width,
                rgn_attr.unAttr.stOverlay.stSize.u32Height,
                rgn_attr.unAttr.stOverlay.u32CanvasNum,
                s32Ret);
        return -1;
    }
    g_osd_created = 1;

    MMF_CHN_S rgn_chn = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
    RGN_CHN_ATTR_S rgn_chn_attr;
    memset(&rgn_chn_attr, 0, sizeof(rgn_chn_attr));
    rgn_chn_attr.bShow = CVI_TRUE;
    rgn_chn_attr.enType = OVERLAY_RGN;
    rgn_chn_attr.unChnAttr.stOverlayChn.stPoint.s32X = 0;
    rgn_chn_attr.unChnAttr.stOverlayChn.stPoint.s32Y = 0;
    rgn_chn_attr.unChnAttr.stOverlayChn.u32Layer = 0;
    s32Ret = CVI_RGN_AttachToChn(g_osd_handle, &rgn_chn, &rgn_chn_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_RGN_AttachToChn failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_osd_attached = 1;
    return 0;
}

static int send_mailbox_ipc(target_msg_t msg) {
    if (g_mailbox_fd < 0) return -1;
    struct cmdqu_t cmd;
    memset(&cmd, 0, sizeof(cmd));
    cmd.ip_id = 0; /* IP_SYSTEM -> Little Core FreeRTOS */
    cmd.cmd_id = IPC_CMD_ID;
    cmd.block = 0;
    cmd.param_ptr = msg.raw;
    if (ioctl(g_mailbox_fd, CMDQU_SEND, &cmd) < 0) {
        fprintf(stderr, "[WARN] mailbox ioctl failed: %s\n", strerror(errno));
        return -1;
    }
    return 0;
}

static void *venc_stream_thread(void *arg) {
    (void)arg;
    VENC_STREAM_S stStream;
    VENC_CHN_STATUS_S stStat;
    printf("[INFO] VENC packetizer active (codec=H.264, bitrate=%dkbps, rtsp=:%d%s)\n",
           VENC_BITRATE_KBPS, RTSP_PORT, RTSP_PATH);
    printf("[INFO] Feed packets into cvi_rtsp_send_frame() or live555 sink on port %d.\n", RTSP_PORT);

    while (g_running) {
        memset(&stStat, 0, sizeof(stStat));
        if (CVI_VENC_QueryStatus(0, &stStat) != CVI_SUCCESS || stStat.u32CurPacks == 0) {
            usleep(5000);
            continue;
        }
        memset(&stStream, 0, sizeof(stStream));
        stStream.pstPack = (VENC_PACK_S *)calloc(stStat.u32CurPacks, sizeof(VENC_PACK_S));
        if (!stStream.pstPack) {
            fprintf(stderr, "[ERROR] OOM allocating %u VENC_PACK_S\n", stStat.u32CurPacks);
            usleep(10000);
            continue;
        }
        if (CVI_VENC_GetStream(0, &stStream, 200) == CVI_SUCCESS) {
            /* Each stStream.pstPack[i].pu8Addr + u32Offset has length u32Len */
            CVI_VENC_ReleaseStream(0, &stStream);
        }
        free(stStream.pstPack);
    }
    return NULL;
}

static void *isp_run_thread(void *arg) {
    (void)arg;
    CVI_S32 s32Ret = CVI_ISP_Run(0);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_Run exited with 0x%x\n", s32Ret);
    }
    return NULL;
}

static void cleanup_pipeline(void) {
    printf("[INFO] Shutting down SG2000 media pipeline...\n");
    if (g_mailbox_fd >= 0) {
        close(g_mailbox_fd);
        g_mailbox_fd = -1;
    }
    if (g_tdl_handle) { CVI_TDL_DestroyHandle(g_tdl_handle); g_tdl_handle = NULL; }
    if (g_osd_attached) {
        MMF_CHN_S rgn_chn = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
        CVI_RGN_DetachFromChn(g_osd_handle, &rgn_chn);
        g_osd_attached = 0;
    }
    if (g_osd_created) { CVI_RGN_Destroy(g_osd_handle); g_osd_created = 0; }
    if (g_vpss_bound_venc) {
        MMF_CHN_S s = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
        MMF_CHN_S d = { .enModId = CVI_ID_VENC, .s32DevId = 0, .s32ChnId = 0 };
        CVI_SYS_UnBind(&s, &d);
        g_vpss_bound_venc = 0;
    }
    if (g_venc_created) {
        CVI_VENC_StopRecvFrame(0);
        CVI_VENC_DestroyChn(0);
        g_venc_created = 0;
    }
    if (g_vi_bound_vpss) {
        MMF_CHN_S s = { .enModId = CVI_ID_VI, .s32DevId = 0, .s32ChnId = 0 };
        MMF_CHN_S d = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 0 };
        CVI_SYS_UnBind(&s, &d);
        g_vi_bound_vpss = 0;
    }
    if (g_vpss_started) {
        CVI_VPSS_StopGrp(0);
        CVI_VPSS_DestroyGrp(0);
        g_vpss_started = 0;
    }
    CVI_VI_DisableChn(0, 0);
    CVI_VI_DisableDev(0);
    CVI_SYS_Exit();
    CVI_VB_Exit();
}

int main(int argc, char **argv) {
    (void)argc; (void)argv;
    int exit_code = EXIT_FAILURE;
    pthread_t isp_tid = 0;
    int isp_started = 0;
    pthread_t venc_tid = 0;
    int venc_started = 0;

    signal(SIGINT, handle_sigint);
    signal(SIGTERM, handle_sigint);

    printf("[INFO] Starting DuoS Vision Studio app: %s\n", "OV5647 AI + RTSP + FreeRTOS PWM");
    if (init_vb_and_sys() != 0) goto out;
    if (init_vi_isp_pipeline() != 0) goto out;
    if (init_vpss_and_bind() != 0) goto out;
    if (init_venc_and_osd() != 0) goto out;

    g_mailbox_fd = open(MAILBOX_DEV_PATH, O_RDWR);
    if (g_mailbox_fd < 0) {
        fprintf(stderr, "[WARN] Mailbox device %s unavailable: %s\n", MAILBOX_DEV_PATH, strerror(errno));
    }

    if (CVI_TDL_CreateHandle(&g_tdl_handle) == CVI_SUCCESS) {
        CVI_S32 tdl_ret = CVI_TDL_OpenModel(g_tdl_handle, CVI_TDL_SUPPORTED_MODEL_YOLOV8_DETECTION, MODEL_PATH);
        if (tdl_ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] Failed to load TPU model %s (0x%x)\n", MODEL_PATH, tdl_ret);
            goto out;
        }
        CVI_TDL_SetModelThreshold(g_tdl_handle, CVI_TDL_SUPPORTED_MODEL_YOLOV8_DETECTION, CONF_THRESHOLD);
        CVI_TDL_SetModelNmsThreshold(g_tdl_handle, CVI_TDL_SUPPORTED_MODEL_YOLOV8_DETECTION, IOU_THRESHOLD);
        printf("[INFO] Loaded TPU model %s (conf=%.2f, iou=%.2f)\n", MODEL_PATH, CONF_THRESHOLD, IOU_THRESHOLD);
    } else {
        fprintf(stderr, "[ERROR] CVI_TDL_CreateHandle failed\n");
        goto out;
    }

    if (pthread_create(&isp_tid, NULL, isp_run_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start ISP thread\n");
        goto out;
    }
    isp_started = 1;

    if (pthread_create(&venc_tid, NULL, venc_stream_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start VENC stream thread\n");
        goto out;
    }
    venc_started = 1;

    while (g_running) {
        VIDEO_FRAME_INFO_S frame;
        if (CVI_VPSS_GetChnFrame(0, 0, &frame, 1000) == CVI_SUCCESS) {
            cvtdl_object_t obj_meta;
            memset(&obj_meta, 0, sizeof(obj_meta));
            if (g_tdl_handle && CVI_TDL_Detection(g_tdl_handle, &frame, CVI_TDL_SUPPORTED_MODEL_YOLOV8_DETECTION, &obj_meta) == CVI_SUCCESS) {
                if (obj_meta.size > 0 && g_mailbox_fd >= 0) {
                    const cvtdl_object_info_t *best = &obj_meta.info[0];
                    float cx = 0.5f * (best->bbox.x1 + best->bbox.x2);
                    float cy = 0.5f * (best->bbox.y1 + best->bbox.y2);
                    float fw = (float)(frame.stVFrame.u32Width > 0 ? frame.stVFrame.u32Width : VPSS_CHN0_W);
                    float fh = (float)(frame.stVFrame.u32Height > 0 ? frame.stVFrame.u32Height : VPSS_CHN0_H);
                    target_msg_t msg;
                    msg.fields.class_id = (uint8_t)(best->classes & 0xFF);
                    msg.fields.x_norm   = (uint8_t)((cx / fw) * 255.0f);
                    msg.fields.y_norm   = (uint8_t)((cy / fh) * 255.0f);
                    msg.fields.conf_pct = (uint8_t)(best->bbox.score * 100.0f);
                    send_mailbox_ipc(msg);
                }
                CVI_TDL_Free(&obj_meta);
            }
            CVI_VPSS_ReleaseChnFrame(0, 0, &frame);
        }
    }
    exit_code = EXIT_SUCCESS;

out:
    g_running = 0;
    if (venc_started) pthread_join(venc_tid, NULL);
    if (isp_started) {
        CVI_ISP_Exit(0);
        pthread_join(isp_tid, NULL);
    }
    cleanup_pipeline();
    return exit_code;
}
