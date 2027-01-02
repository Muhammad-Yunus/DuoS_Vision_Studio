/*
 * DuoS Vision Studio — Generated SG2000 Big Core Application
 * Project : H.264 RTSP IP Camera Recorder
 * Target  : Milk-V Duo S (Sophgo SG2000, RISC-V C906 @ 1GHz Linux)
 * Sensor  : OV5647_MIPI_2M_30FPS_10BIT (MIPI-CSI, board config from /mnt/data/sensor_cfg.ini)
 * SDK     : Milk-V Duo Buildroot SDK V2 (CVI Media SDK + Sophgo TDL SDK)
 * Order   : Cam_1 (OV5647 Camera) -> VI_0 (VI (Video Input)) -> ISP_0 (ISP (Image Signal Proc)) -> VPSS_0 (VPSS (Video Processing)) -> VENC_0 (VENC (H.264/H.265/JPEG/MJPEG)) -> VENC_1 (VENC (H.264/H.265/JPEG/MJPEG)) -> RTSP_0 (RTSP Server) -> REC_0 (Snapshot / Recorder)
 * ION Est : 142 MB / 256 MB (55%)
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
#include "cvi_ae.h"
#include "cvi_awb.h"
#include "cvi_sns_ctrl.h"
#include "cvi_mipi.h"
#ifdef HAVE_CVI_BIN
#include "cvi_bin.h"
#endif

extern ISP_SNS_OBJ_S stSnsOv5647_Obj;
/* TPU/TDL node not present — cvi_tdl.h omitted */

#define MAILBOX_DEV_PATH    "/dev/cvi-rtos-cmdqu"
#define CMDQU_SEND          _IOW('r', 1, struct cmdqu_t)
#define IPC_CMD_ID          0x01
#define IPC_TIMEOUT_MS      50
#define IPC_BLOCKING        0

#define SENSOR_NAME         "OV5647_MIPI_2M_30FPS_10BIT"
#define VI_DEV_ID           0
#define VI_CHN_ID           0
#define VI_WIDTH            1920
#define VI_HEIGHT           1080
#define VI_FPS              30
#define VI_RAW_PIX_FMT      PIXEL_FORMAT_RGB_BAYER_12BPP
#define VI_RAW_BIT_WIDTH    DATA_BITWIDTH_12
#define ISP_WDR_MODE        WDR_MODE_NONE
#define ISP_ENABLE_3A       1
  #define ISP_ENABLE_3DNR     1
  #define ISP_ENABLE_DEHAZE   0
  #define VPSS_CHN0_W         1280
#define VPSS_CHN0_H         720
#define VPSS_CHN1_W         1280
#define VPSS_CHN1_H         720
#define VPSS_CHN2_ENABLED   1
#define VPSS_CHN2_W         1280
#define VPSS_CHN2_H         720
#define MODEL_PATH          "/mnt/data/models/yolov8n_int8.cvimodel"
#define MODEL_QUANT         "INT8"
#define MODEL_INPUT_SIZE    "640x640"
#define CONF_THRESHOLD      0.65f
#define IOU_THRESHOLD       0.45f
#define NMS_MAX_DETECTIONS  50
#define NMS_CLASS_AWARE     1
#define TRACKER_TYPE        "ByteTrack"
#define TRACKER_MAX_MISSED  30
#define TRACKER_MIN_HITS    3
#define MQTT_ENABLED        1
#define MQTT_HOST           "127.0.0.1"
#define MQTT_PORT           1883
#define MQTT_TOPIC          "duos/detections"
#define REC_ENABLED         1
#define REC_MODE            "VIDEO"
#define REC_DIR             "/mnt/data/recordings"
#define REC_TRIGGER         "ON_DETECTION"
#define REC_INTERVAL_SEC    5
#define REC_DURATION_SEC    10
#define REC_MAX_FILES       1
#define I2S_ENABLED         0
/* USER CODE BEGIN DEFINES */
/* USER CODE END DEFINES */


#define VENC_WIDTH          1280
#define VENC_HEIGHT         720
#define VENC_FPS            30
#define VENC_BITRATE_KBPS   2048
#define VENC_GOP            30
#define RTSP_PORT           554
#define RTSP_PATH           "/live"
#define RTSP_MAX_CLIENTS    1
#define OSD_POSITION        "TOP_LEFT"
#define OSD_FONT_SIZE       20
#define OSD_SHOW_BBOX       1
#define OSD_SHOW_LABELS     1
#define OSD_SHOW_HUD        1
#define OSD_MODE_DEFAULT    1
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
static volatile sig_atomic_t g_venc_graceful_stop = 0;
static volatile int g_cleanup_done = 0;
static int g_mailbox_fd = -1;
static int g_mipi_dev_active = -1;
static int g_vi_bound_vpss = 0;
static int g_vi_dev_enabled = 0;
static int g_vi_chn_enabled = 0;
static int g_vi_pipe_created = 0;
static int g_vi_pipe_started = 0;
static int g_ae_registered = 0;
static int g_awb_registered = 0;
static int g_sns_registered = 0;
static int g_vpss_bound_venc = 0;
static int g_vpss_started = 0;
static int g_vpss_chn_enabled[3] = { 0, 0, 0 };
static int g_venc_created = 0;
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
                printf("[INFO] Stopping previous instance (pid=%d) via SIGUSR1 (VENC-only release)...\n", old_pid);
                /* Try SIGUSR1 first so the previous instance releases VENC Chn 0 cleanly
                 * without touching VI/ISP/SYS teardown; fall back to SIGKILL if stuck. */
                kill((pid_t)old_pid, SIGUSR1);
                for (int i = 0; i < 25; i++) {
                    if (kill((pid_t)old_pid, 0) != 0) break;
                    usleep(100000);
                }
                if (kill((pid_t)old_pid, 0) == 0) {
                    printf("[WARN] Previous instance (pid=%d) did not exit after SIGUSR1; sending SIGKILL...\n", old_pid);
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
        fprintf(fp, "%d\n", (int)getpid());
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
        printf("[INFO] Skipping preflight media reset (set DUOS_PREFLIGHT=1 to force VI/VPSS/VENC/ISP/SYS teardown)\n");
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
        VI_WIDTH, VI_HEIGHT, PIXEL_FORMAT_NV21, DATA_BITWIDTH_8, COMPRESS_MODE_NONE, 0);
    vb_cfg.astCommPool[0].u32BlkCnt = 6;

    vb_cfg.astCommPool[1].u32BlkSize = COMMON_GetPicBufferSize(
        VPSS_CHN0_W, VPSS_CHN0_H, PIXEL_FORMAT_RGB_888_PLANAR, DATA_BITWIDTH_8, COMPRESS_MODE_NONE, 0);
    vb_cfg.astCommPool[1].u32BlkCnt = 6;

    vb_cfg.astCommPool[2].u32BlkSize = COMMON_GetPicBufferSize(
        VPSS_CHN1_W, VPSS_CHN1_H, PIXEL_FORMAT_NV21, DATA_BITWIDTH_8, COMPRESS_MODE_NONE, 0);
    vb_cfg.astCommPool[2].u32BlkCnt = 6;

    preflight_reset_media();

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
    printf("[INFO] ION/VB initialized (budget est: 142/256 MB)\n");
    return 0;
}

typedef struct {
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
    *end = '\0';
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
        fprintf(stderr, "[WARN] Could not open %s (%s); using Milk-V Duo S OV5647 defaults\n",
                path, strerror(errno));
        return -1;
    }

    char line[256];
    int in_sensor_section = 0;
    while (fgets(line, sizeof(line), fp) != NULL) {
        char *s = trim_whitespace(line);
        if (*s == '\0' || *s == '#' || *s == ';') continue;
        if (*s == '[') {
            char *rb = strchr(s, ']');
            if (rb) {
                *rb = '\0';
                char *sec = trim_whitespace(s + 1);
                in_sensor_section = (strcmp(sec, "sensor") == 0);
            }
            continue;
        }
        if (!in_sensor_section) continue;
        char *eq = strchr(s, '=');
        if (!eq) continue;
        *eq = '\0';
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
        fprintf(stderr, "[WARN] ISP PQ bin %s not found (%s); using default ISP params\n",
                path, strerror(errno));
        return;
    }
    if (fseek(fp, 0, SEEK_END) != 0) {
        fclose(fp);
        return;
    }
    long fsize = ftell(fp);
    if (fsize <= 0 || fsize > 16L * 1024L * 1024L) {
        fprintf(stderr, "[WARN] ISP PQ bin %s has invalid size (%ld)\n", path, fsize);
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
        fprintf(stderr, "[WARN] Short read on ISP PQ bin %s (%zu/%ld)\n", path, nread, fsize);
        free(buf);
        return;
    }
    CVI_S32 ret = CVI_BIN_ImportBinData(buf, (CVI_U32)fsize);
    if (ret != CVI_SUCCESS) {
        fprintf(stderr, "[WARN] CVI_BIN_ImportBinData(%s) failed: 0x%x\n", path, ret);
    } else {
        printf("[OK] Loaded ISP PQ bin %s (%ld bytes)\n", path, fsize);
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
        printf("[INFO] Loaded /mnt/data/sensor_cfg.ini (bus=%d, addr=0x%02x, mipi_dev=%d, lanes=[%d,%d,%d,%d,%d])\n",
               cfg.bus_id, cfg.sns_i2c_addr, cfg.mipi_dev,
               cfg.lane_id[0], cfg.lane_id[1], cfg.lane_id[2], cfg.lane_id[3], cfg.lane_id[4]);
    } else {
        printf("[INFO] Using OV5647 defaults (bus=%d, addr=0x%02x, mipi_dev=%d, lanes=[%d,%d,%d,%d,%d])\n",
               cfg.bus_id, cfg.sns_i2c_addr, cfg.mipi_dev,
               cfg.lane_id[0], cfg.lane_id[1], cfg.lane_id[2], cfg.lane_id[3], cfg.lane_id[4]);
    }

    s32Ret = CVI_VI_SetDevNum(1);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetDevNum(1) failed: 0x%x\n", s32Ret);
        return -1;
    }

    /* Register AE/AWB 3A libraries and OV5647 sensor callbacks first so sensor context exists */
    memset(&ae_lib, 0, sizeof(ae_lib));
    ae_lib.s32Id = vi_pipe;
    strncpy(ae_lib.acLibName, CVI_AE_LIB_NAME, sizeof(ae_lib.acLibName) - 1);
    s32Ret = CVI_AE_Register(vi_pipe, &ae_lib);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_AE_Register failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_ae_registered = 1;

    memset(&awb_lib, 0, sizeof(awb_lib));
    awb_lib.s32Id = vi_pipe;
    strncpy(awb_lib.acLibName, CVI_AWB_LIB_NAME, sizeof(awb_lib.acLibName) - 1);
    s32Ret = CVI_AWB_Register(vi_pipe, &awb_lib);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_AWB_Register failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_awb_registered = 1;

    if (stSnsOv5647_Obj.pfnRegisterCallback) {
        s32Ret = stSnsOv5647_Obj.pfnRegisterCallback(vi_pipe, &ae_lib, &awb_lib);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] OV5647 pfnRegisterCallback failed: 0x%x\n", s32Ret);
            return -1;
        }
        g_sns_registered = 1;
    }

    /* Configure OV5647 I2C bus, slave address, and MIPI lane mapping */
    memset(&bus_info, 0, sizeof(bus_info));
    bus_info.s8I2cDev = (CVI_S8)cfg.bus_id;
    if (stSnsOv5647_Obj.pfnSetBusInfo) {
        s32Ret = stSnsOv5647_Obj.pfnSetBusInfo(vi_pipe, bus_info);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] OV5647 pfnSetBusInfo failed: 0x%x\n", s32Ret);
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
            fprintf(stderr, "[ERROR] OV5647 pfnPatchRxAttr failed: 0x%x\n", s32Ret);
            return -1;
        }
    }

    /* Bring up MIPI-CSI RX, sensor MCLK, reset, and I2C probe */
    memset(&combo_attr, 0, sizeof(combo_attr));
    if (stSnsOv5647_Obj.pfnGetRxAttr) {
        s32Ret = stSnsOv5647_Obj.pfnGetRxAttr(vi_pipe, &combo_attr);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] OV5647 pfnGetRxAttr failed: 0x%x\n", s32Ret);
            return -1;
        }
    }
    s32Ret = CVI_MIPI_SetSensorReset(cfg.mipi_dev, 1);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_MIPI_SetSensorReset(1) failed: 0x%x\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_MIPI_SetMipiReset(cfg.mipi_dev, 1);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_MIPI_SetMipiReset(1) failed: 0x%x\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_MIPI_SetMipiAttr(vi_pipe, (CVI_VOID *)&combo_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_MIPI_SetMipiAttr failed: 0x%x\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_MIPI_SetSensorClock(cfg.mipi_dev, 1);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_MIPI_SetSensorClock failed: 0x%x\n", s32Ret);
        return -1;
    }
    usleep(2000);
    s32Ret = CVI_MIPI_SetSensorReset(cfg.mipi_dev, 0);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_MIPI_SetSensorReset(0) failed: 0x%x\n", s32Ret);
        return -1;
    }
    usleep(10000);
    g_mipi_dev_active = cfg.mipi_dev;
    if (stSnsOv5647_Obj.pfnSnsProbe) {
        s32Ret = stSnsOv5647_Obj.pfnSnsProbe(vi_pipe);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] OV5647 pfnSnsProbe failed: 0x%x (check ribbon cable, bus_id=%d, addr=0x%02x)\n",
                    s32Ret, cfg.bus_id, cfg.sns_i2c_addr);
            return -1;
        }
        printf("[OK] OV5647 sensor probe succeeded on i2c-%d addr=0x%02x\n", cfg.bus_id, cfg.sns_i2c_addr);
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
        fprintf(stderr, "[ERROR] CVI_VI_SetDevAttr failed: 0x%x\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_VI_EnableDev(vi_dev);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_EnableDev failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vi_dev_enabled = 1;

    memset(&dev_bind_pipe, 0, sizeof(dev_bind_pipe));
    dev_bind_pipe.u32Num = 1;
    dev_bind_pipe.PipeId[0] = vi_pipe;
    s32Ret = CVI_VI_SetDevBindPipe(vi_dev, &dev_bind_pipe);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetDevBindPipe failed: 0x%x\n", s32Ret);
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
        fprintf(stderr, "[ERROR] CVI_VI_CreatePipe failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vi_pipe_created = 1;

    s32Ret = CVI_VI_StartPipe(vi_pipe);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_StartPipe failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vi_pipe_started = 1;

    /* Bind registered AE/AWB 3A libraries to ISP pipe before ISP init */
    memset(&bind_attr, 0, sizeof(bind_attr));
    bind_attr.sensorId = 0;
    bind_attr.stAeLib = ae_lib;
    bind_attr.stAwbLib = awb_lib;
    s32Ret = CVI_ISP_SetBindAttr(vi_pipe, &bind_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_SetBindAttr failed: 0x%x\n", s32Ret);
        return -1;
    }

    s32Ret = CVI_ISP_MemInit(vi_pipe);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_MemInit failed: 0x%x\n", s32Ret);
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
    if (bayer_env && bayer_env[0] != '\0') {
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
        fprintf(stderr, "[ERROR] CVI_ISP_SetPubAttr failed: 0x%x\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_ISP_Init(vi_pipe);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_ISP_Init failed: 0x%x\n", s32Ret);
        return -1;
    }
#ifdef HAVE_CVI_BIN
    load_isp_pqbin("/mnt/cfg/param/cvi_sdr_bin");
#else
    printf("[WARN] Built without HAVE_CVI_BIN; /mnt/cfg/param/cvi_sdr_bin not loaded\n");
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
                fprintf(stderr, "[WARN] CVI_ISP_SetModuleControl failed: 0x%x\n", s32Ret);
            }
        }
    }
    printf("[OK] ISP initialized (%dx%d @ %d fps, %s, WDR=%s, 3A=%s, 3DNR=%s, Dehaze=%s)\n",
           VI_WIDTH, VI_HEIGHT, VI_FPS, bayer_name,
           ISP_WDR_MODE == WDR_MODE_2To1_FRAME ? "2F_HDR" : "NONE",
           ISP_ENABLE_3A ? "ON" : "OFF",
           ISP_ENABLE_3DNR ? "ON" : "OFF",
           ISP_ENABLE_DEHAZE ? "ON" : "OFF");

    memset(&vi_chn_attr, 0, sizeof(vi_chn_attr));
    vi_chn_attr.stSize.u32Width = VI_WIDTH;
    vi_chn_attr.stSize.u32Height = VI_HEIGHT;
    vi_chn_attr.enPixelFormat = PIXEL_FORMAT_NV21;
    vi_chn_attr.stFrameRate.s32SrcFrameRate = VI_FPS;
    vi_chn_attr.stFrameRate.s32DstFrameRate = VI_FPS;

    s32Ret = CVI_VI_SetChnAttr(vi_pipe, vi_chn, &vi_chn_attr);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_SetChnAttr failed: 0x%x\n", s32Ret);
        return -1;
    }
    s32Ret = CVI_VI_EnableChn(vi_pipe, vi_chn);
    if (s32Ret == (CVI_S32)0xc00e8040) {
        printf("[WARN] CVI_VI_EnableChn hit 0xc00e8040 (stale buffer); resetting VI chn and retrying...\n");
        CVI_VI_DisableChn(vi_pipe, vi_chn);
        usleep(120000);
        s32Ret = CVI_VI_EnableChn(vi_pipe, vi_chn);
    }
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VI_EnableChn failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vi_chn_enabled = 1;
    printf("[OK] VI Chn %d enabled\n", vi_chn);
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
        /* Stale-group recovery: when the previous app instance was SIGKILLed
         * mid-stream, the kernel only STOPPED VPSS group 0 on close() but did
         * not destroy the group object, so it stays "occupied" and this
         * CreateGrp fails (0xc0068004) until a board reboot. A stopped group is
         * safe to tear down: UnBind + StopGrp + DestroyGrp clears the stale state
         * WITHOUT the full VI/ISP/SYS teardown (which double-releases the driver
         * and hangs the kernel). No-op on a fresh boot. */
        printf("[WARN] CVI_VPSS_CreateGrp failed 0x%x - clearing stale VPSS/VENC state and retrying...\n", s32Ret);
        {
            MMF_CHN_S s = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
            MMF_CHN_S d = { .enModId = CVI_ID_VENC, .s32DevId = 0, .s32ChnId = 0 };
            MMF_CHN_S s2 = { .enModId = CVI_ID_VI, .s32DevId = VI_DEV_ID, .s32ChnId = VI_CHN_ID };
            MMF_CHN_S d2 = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 0 };
            (void)CVI_SYS_UnBind(&s, &d);
            (void)CVI_SYS_UnBind(&s2, &d2);
            CVI_VENC_StopRecvFrame(0);
            (void)CVI_VENC_DestroyChn(0);
            CVI_VPSS_StopGrp(0);
            for (int c = 0; c < 3; c++) {
                CVI_VPSS_DisableChn(0, c);
            }
            CVI_VPSS_DestroyGrp(0);
            usleep(200000);
        }
        s32Ret = CVI_VPSS_CreateGrp(0, &grp_attr);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] CVI_VPSS_CreateGrp failed after stale-state clear: 0x%x\n", s32Ret);
            return -1;
        }
        printf("[OK] VPSS Grp 0 recovered from stale occupied state\n");
    }
    printf("[OK] VPSS Grp 0 created (%dx%d)\n", VI_WIDTH, VI_HEIGHT);

    memset(&chn_attr, 0, sizeof(chn_attr));
    chn_attr.u32Width = VPSS_CHN0_W;
    chn_attr.u32Height = VPSS_CHN0_H;
    chn_attr.enVideoFormat = VIDEO_FORMAT_LINEAR;
    chn_attr.enPixelFormat = PIXEL_FORMAT_NV21;
    chn_attr.stFrameRate.s32SrcFrameRate = -1;
    chn_attr.stFrameRate.s32DstFrameRate = -1;
    chn_attr.u32Depth = 1;
    chn_attr.bMirror = CVI_FALSE;
    chn_attr.bFlip = CVI_FALSE;
    if ((s32Ret = CVI_VPSS_SetChnAttr(0, 0, &chn_attr)) != CVI_SUCCESS ||
        (s32Ret = CVI_VPSS_EnableChn(0, 0)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] VPSS Chn0 setup failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vpss_chn_enabled[0] = 1;
    printf("[OK] VPSS Chn 0 enabled (%dx%d)\n", VPSS_CHN0_W, VPSS_CHN0_H);

    chn_attr.u32Width = VPSS_CHN1_W;
    chn_attr.u32Height = VPSS_CHN1_H;
    chn_attr.enPixelFormat = PIXEL_FORMAT_YUV_PLANAR_420;
    chn_attr.stFrameRate.s32SrcFrameRate = -1;
    chn_attr.stFrameRate.s32DstFrameRate = -1;
    chn_attr.u32Depth = 0;
    chn_attr.bMirror = CVI_FALSE;
    chn_attr.bFlip = CVI_FALSE;
    if ((s32Ret = CVI_VPSS_SetChnAttr(0, 1, &chn_attr)) != CVI_SUCCESS ||
        (s32Ret = CVI_VPSS_EnableChn(0, 1)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] VPSS Chn1 setup failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vpss_chn_enabled[1] = 1;
    printf("[OK] VPSS Chn 1 enabled (%dx%d)\n", VPSS_CHN1_W, VPSS_CHN1_H);

    chn_attr.u32Width = VPSS_CHN2_W;
    chn_attr.u32Height = VPSS_CHN2_H;
    chn_attr.enPixelFormat = PIXEL_FORMAT_NV21;
    chn_attr.stFrameRate.s32SrcFrameRate = -1;
    chn_attr.stFrameRate.s32DstFrameRate = -1;
    chn_attr.u32Depth = 1;
    chn_attr.bMirror = CVI_FALSE;
    chn_attr.bFlip = CVI_FALSE;
    if ((s32Ret = CVI_VPSS_SetChnAttr(0, 2, &chn_attr)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] VPSS Chn2 SetChnAttr failed: 0x%x\n", s32Ret);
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
            fprintf(stderr, "[ERROR] CVI_VB_CreatePool for VPSS Chn2 failed\n");
            return -1;
        }
        if ((s32Ret = CVI_VPSS_AttachVbPool(0, 2, vpss2_vb_pool)) != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] CVI_VPSS_AttachVbPool(0, 2, %d) failed: 0x%x\n", (int)vpss2_vb_pool, s32Ret);
            return -1;
        }
        printf("[OK] VPSS Chn 2 attached to dedicated VB pool %d (%u blocks x %u bytes)\n",
               (int)vpss2_vb_pool, vb_pool_cfg.u32BlkCnt, vb_pool_cfg.u32BlkSize);
    }
    if ((s32Ret = CVI_VPSS_EnableChn(0, 2)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] VPSS Chn2 EnableChn failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vpss_chn_enabled[2] = 1;
    printf("[OK] VPSS Chn 2 enabled (%dx%d)\n", VPSS_CHN2_W, VPSS_CHN2_H);

    if ((s32Ret = CVI_VPSS_StartGrp(0)) != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VPSS_StartGrp failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vpss_started = 1;
    printf("[OK] VPSS Grp 0 started\n");

    /* Setup VENC Chn 1 for JPEG snapshot encoding (VENC_1) — after VPSS started */
    {
        VENC_CHN_ATTR_S venc_chn_attr;
        memset(&venc_chn_attr, 0, sizeof(venc_chn_attr));
        venc_chn_attr.stVencAttr.enType = PT_H264;
        venc_chn_attr.stVencAttr.u32MaxPicWidth = VPSS_CHN2_W;
        venc_chn_attr.stVencAttr.u32MaxPicHeight = VPSS_CHN2_H;
        venc_chn_attr.stVencAttr.u32PicWidth = VPSS_CHN2_W;
        venc_chn_attr.stVencAttr.u32PicHeight = VPSS_CHN2_H;
        venc_chn_attr.stVencAttr.u32BufSize = (((CVI_U32)VPSS_CHN2_W * (CVI_U32)VPSS_CHN2_H * 3U / 4U) + 4095U) & ~4095U;
        venc_chn_attr.stVencAttr.u32Profile = 0;
        venc_chn_attr.stVencAttr.bByFrame = CVI_TRUE;
        venc_chn_attr.stRcAttr.enRcMode = VENC_RC_MODE_H264CBR;
        venc_chn_attr.stRcAttr.stH264Cbr.u32Gop = 1;
        venc_chn_attr.stRcAttr.stH264Cbr.u32StatTime = 2;
        venc_chn_attr.stRcAttr.stH264Cbr.u32SrcFrameRate = 30;
        venc_chn_attr.stRcAttr.stH264Cbr.fr32DstFrameRate = 30;
        venc_chn_attr.stRcAttr.stH264Cbr.u32BitRate = 4096;
        venc_chn_attr.stGopAttr.enGopMode = VENC_GOPMODE_NORMALP;
        venc_chn_attr.stGopAttr.stNormalP.s32IPQpDelta = 3;

        if ((s32Ret = CVI_VENC_CreateChn(1, &venc_chn_attr)) != CVI_SUCCESS) {
            fprintf(stderr, "[WARN] CVI_VENC_CreateChn(1) failed: 0x%x (Recorder disabled)\n", s32Ret);
        } else {


            VENC_RECV_PIC_PARAM_S jpg_recv = { .s32RecvPicNum = -1 };
            if ((s32Ret = CVI_VENC_StartRecvFrame(1, &jpg_recv)) != CVI_SUCCESS) {
                fprintf(stderr, "[WARN] CVI_VENC_StartRecvFrame(1) failed: 0x%x\n", s32Ret);
            } else {
                printf("[OK] VENC Chn 1 (H.264) started in non-bind manual mode (VPSS Chn2 -> SendFrame -> GetStream)\n");
            }
        }
    }

    MMF_CHN_S src_chn = { .enModId = CVI_ID_VI, .s32DevId = VI_DEV_ID, .s32ChnId = VI_CHN_ID };
    MMF_CHN_S dst_chn = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 0 };
    s32Ret = CVI_SYS_Bind(&src_chn, &dst_chn);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_SYS_Bind(VI->VPSS) failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vi_bound_vpss = 1;
    printf("[OK] VI -> VPSS bound\n");
    return 0;
}



static volatile uint64_t g_venc_send_ok = 0;
static volatile uint64_t g_venc_send_err = 0;
static volatile CVI_S32 g_last_send_err = 0;

static void *venc_feed_thread(void *arg) {
    (void)arg;
    int get_err_logged = 0;
    time_t last_send_warn = 0;
    printf("[INFO] VPSS Chn 1 -> YUV OSD -> VENC feeder thread started\n");
    while (g_running) {
        VIDEO_FRAME_INFO_S vframe;
        CVI_S32 ret = CVI_VPSS_GetChnFrame(0, 1, &vframe, 300);
        if (ret != CVI_SUCCESS) {
            if (!get_err_logged) {
                printf("[WARN] VPSS Chn 1 GetChnFrame failed: 0x%x\n", (unsigned int)ret);
                get_err_logged = 1;
            }
            usleep(10000);
            continue;
        }

        CVI_S32 sret = CVI_VENC_SendFrame(0, &vframe, 200);
        CVI_VPSS_ReleaseChnFrame(0, 1, &vframe);
        if (sret == CVI_SUCCESS) {
            g_venc_send_ok++;
        } else {
            g_venc_send_err++;
            g_last_send_err = sret;
            time_t now = time(NULL);
            if (now - last_send_warn >= 5) {
                last_send_warn = now;
                printf("[WARN] CVI_VENC_SendFrame err=0x%x (ok=%llu, err=%llu)\n",
                       (unsigned int)sret,
                       (unsigned long long)g_venc_send_ok,
                       (unsigned long long)g_venc_send_err);
            }
            usleep(10000);
        }
    }
    return NULL;
}

/* ── Zero-Dependency POSIX TCP MQTT 3.1.1 Client ──
 * Publishes duos/detections + duos/telemetry and subscribes to duos/config/set
 * for real-time threshold & OSD control without restarting the pipeline. */
static int g_mqtt_fd = -1;
static pthread_mutex_t g_mqtt_tx_lock = PTHREAD_MUTEX_INITIALIZER;
static volatile int g_mqtt_connected = 0;

static int mqtt_encode_rem_len(uint8_t *out, size_t len) {
    int n = 0;
    do {
        uint8_t b = (uint8_t)(len % 128U);
        len /= 128U;
        if (len > 0) b |= 0x80U;
        out[n++] = b;
    } while (len > 0 && n < 4);
    return n;
}

static int mqtt_send_bytes(int fd, const uint8_t *buf, size_t len) {
    size_t off = 0;
    while (off < len) {
        ssize_t n = send(fd, buf + off, len - off, MSG_NOSIGNAL);
        if (n <= 0) return -1;
        off += (size_t)n;
    }
    return 0;
}

static int mqtt_publish_qos0(const char *topic, const char *payload) {
    if (g_mqtt_fd < 0 || !g_mqtt_connected || !topic || !payload) return -1;
    size_t tlen = strlen(topic);
    size_t plen = strlen(payload);
    size_t rem = 2 + tlen + plen;
    uint8_t hdr[5];
    hdr[0] = 0x30; /* PUBLISH QoS 0 */
    int hlen = 1 + mqtt_encode_rem_len(hdr + 1, rem);
    uint8_t tl[2] = { (uint8_t)((tlen >> 8) & 0xFF), (uint8_t)(tlen & 0xFF) };
    pthread_mutex_lock(&g_mqtt_tx_lock);
    int ok = -1;
    if (g_mqtt_fd >= 0 && g_mqtt_connected) {
        if (mqtt_send_bytes(g_mqtt_fd, hdr, (size_t)hlen) == 0 &&
            mqtt_send_bytes(g_mqtt_fd, tl, 2) == 0 &&
            mqtt_send_bytes(g_mqtt_fd, (const uint8_t *)topic, tlen) == 0 &&
            mqtt_send_bytes(g_mqtt_fd, (const uint8_t *)payload, plen) == 0) {
            ok = 0;
        } else {
            close(g_mqtt_fd);
            g_mqtt_fd = -1;
            g_mqtt_connected = 0;
        }
    }
    pthread_mutex_unlock(&g_mqtt_tx_lock);
    return ok;
}

static int mqtt_connect_and_sub(const char *host, int port) {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return -1;
    struct timeval tv = { .tv_sec = 2, .tv_usec = 0 };
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons((uint16_t)port);
    if (inet_pton(AF_INET, host, &addr.sin_addr) != 1) {
        close(fd);
        return -1;
    }
    if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(fd);
        return -1;
    }

    char cid[40];
    snprintf(cid, sizeof(cid), "duos-app-%d", (int)getpid());
    size_t cid_len = strlen(cid);
    uint8_t pkt[128];
    size_t rem = 10 + 2 + cid_len;
    size_t pos = 0;
    pkt[pos++] = 0x10; /* CONNECT */
    pos += (size_t)mqtt_encode_rem_len(pkt + pos, rem);
    pkt[pos++] = 0x00; pkt[pos++] = 0x04;
    pkt[pos++] = 'M'; pkt[pos++] = 'Q'; pkt[pos++] = 'T'; pkt[pos++] = 'T';
    pkt[pos++] = 0x04; /* Protocol level 3.1.1 */
    pkt[pos++] = 0x02; /* Clean session, no auth */
    pkt[pos++] = 0x00; pkt[pos++] = 30; /* Keep alive 30s */
    pkt[pos++] = (uint8_t)((cid_len >> 8) & 0xFF);
    pkt[pos++] = (uint8_t)(cid_len & 0xFF);
    memcpy(pkt + pos, cid, cid_len);
    pos += cid_len;
    if (mqtt_send_bytes(fd, pkt, pos) < 0) { close(fd); return -1; }

    uint8_t ack[4];
    if (recv(fd, ack, 4, MSG_WAITALL) != 4 || ack[0] != 0x20 || ack[3] != 0x00) {
        close(fd);
        return -1;
    }

    /* Subscribe to duos/config/set */
    const char *sub_topic = "duos/config/set";
    size_t stlen = strlen(sub_topic);
    uint8_t spkt[64];
    size_t srem = 2 + 2 + stlen + 1;
    size_t sp = 0;
    spkt[sp++] = 0x82; /* SUBSCRIBE */
    sp += (size_t)mqtt_encode_rem_len(spkt + sp, srem);
    spkt[sp++] = 0x00; spkt[sp++] = 0x01; /* Packet ID */
    spkt[sp++] = (uint8_t)((stlen >> 8) & 0xFF);
    spkt[sp++] = (uint8_t)(stlen & 0xFF);
    memcpy(spkt + sp, sub_topic, stlen); sp += stlen;
    spkt[sp++] = 0x00; /* QoS 0 */
    if (mqtt_send_bytes(fd, spkt, sp) < 0) { close(fd); return -1; }

    pthread_mutex_lock(&g_mqtt_tx_lock);
    g_mqtt_fd = fd;
    g_mqtt_connected = 1;
    pthread_mutex_unlock(&g_mqtt_tx_lock);
    printf("[OK] MQTT connected to %s:%d (sub: duos/config/set)\n", host, port);
    return fd;
}

static int parse_json_float(const char *json, const char *key, float *out) {
    char pat[48];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char *p = strstr(json, pat);
    if (!p) return 0;
    p = strchr(p + strlen(pat), ':');
    if (!p) return 0;
    *out = (float)strtod(p + 1, NULL);
    return 1;
}

static int parse_json_bool(const char *json, const char *key, int *out) {
    char pat[48];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char *p = strstr(json, pat);
    if (!p) return 0;
    p = strchr(p + strlen(pat), ':');
    if (!p) return 0;
    p++;
    while (*p == ' ' || *p == '\t') p++;
    if (strncmp(p, "true", 4) == 0 || *p == '1') { *out = 1; return 1; }
    if (strncmp(p, "false", 5) == 0 || *p == '0') { *out = 0; return 1; }
    return 0;
}

static void apply_live_config_json(const char *json) {
    float fv = 0.0f;
    int bv = 0;
    int ai_changed = 0;
    if (parse_json_float(json, "conf", &fv) && fv >= 0.05f && fv <= 0.99f) {
        g_conf_threshold = fv;
        ai_changed = 1;
    }
    if (parse_json_float(json, "iou", &fv) && fv >= 0.05f && fv <= 0.99f) {
        g_iou_threshold = fv;
        ai_changed = 1;
    }
    if (strstr(json, "\"osd_mode\":\"mqtt_only\"") || strstr(json, "\"osd_mode\": \"mqtt_only\"")) {
        g_osd_enabled = 0;
    } else if (strstr(json, "\"osd_mode\":\"direct_yuv\"") || strstr(json, "\"osd_mode\": \"direct_yuv\"")) {
        g_osd_enabled = 1;
    }
    if (parse_json_bool(json, "show_bbox", &bv)) g_osd_show_bbox = bv;
    if (parse_json_bool(json, "show_labels", &bv)) g_osd_show_labels = bv;
    if (parse_json_bool(json, "show_hud", &bv)) g_osd_show_hud = bv;
    if (ai_changed) {
        g_ai_params_dirty = 1;
    }
    printf("[MQTT] Applied live config: conf=%.2f iou=%.2f osd=%d bbox=%d hud=%d\n",
           g_conf_threshold, g_iou_threshold, g_osd_enabled, g_osd_show_bbox, g_osd_show_hud);
}

static float read_cpu_pct_sample(void) {
    static unsigned long long prev_total = 0, prev_idle = 0;
    FILE *fp = fopen("/proc/stat", "r");
    if (!fp) return 0.0f;
    unsigned long long u=0, n=0, s=0, idle=0, iow=0, irq=0, sirq=0, st=0;
    if (fscanf(fp, "cpu %llu %llu %llu %llu %llu %llu %llu %llu",
               &u, &n, &s, &idle, &iow, &irq, &sirq, &st) < 4) {
        fclose(fp);
        return 0.0f;
    }
    fclose(fp);
    unsigned long long tot = u + n + s + idle + iow + irq + sirq + st;
    unsigned long long idl = idle + iow;
    float pct = 0.0f;
    if (prev_total > 0 && tot > prev_total) {
        unsigned long long dt = tot - prev_total;
        unsigned long long di = idl >= prev_idle ? (idl - prev_idle) : 0;
        pct = 100.0f * (float)(dt - di) / (float)dt;
    }
    prev_total = tot;
    prev_idle = idl;
    return pct < 0.0f ? 0.0f : (pct > 100.0f ? 100.0f : pct);
}

static void read_mem_mb(int *used_mb, int *total_mb) {
    *used_mb = 0; *total_mb = 0;
    FILE *fp = fopen("/proc/meminfo", "r");
    if (!fp) return;
    char key[64]; long val = 0; char unit[16];
    long mem_total = 0, mem_avail = 0;
    while (fscanf(fp, "%63s %ld %15s", key, &val, unit) >= 2) {
        if (strcmp(key, "MemTotal:") == 0) mem_total = val;
        else if (strcmp(key, "MemAvailable:") == 0) mem_avail = val;
    }
    fclose(fp);
    if (mem_total > 0) {
        *total_mb = (int)(mem_total / 1024L);
        *used_mb = (int)((mem_total - mem_avail) / 1024L);
    }
}

static float read_temp_c(void) {
    FILE *fp = fopen("/sys/class/thermal/thermal_zone0/temp", "r");
    if (!fp) return 0.0f;
    long mc = 0;
    if (fscanf(fp, "%ld", &mc) != 1) { fclose(fp); return 0.0f; }
    fclose(fp);
    return (float)mc / 1000.0f;
}

static int read_uptime_sec(void) {
    FILE *fp = fopen("/proc/uptime", "r");
    if (!fp) return 0;
    double up = 0.0;
    if (fscanf(fp, "%lf", &up) != 1) { fclose(fp); return 0; }
    fclose(fp);
    return (int)up;
}

static float read_load_1m(void) {
    FILE *fp = fopen("/proc/loadavg", "r");
    if (!fp) return 0.0f;
    float l1 = 0.0f;
    if (fscanf(fp, "%f", &l1) != 1) { fclose(fp); return 0.0f; }
    fclose(fp);
    return l1;
}

static void *mqtt_telemetry_thread(void *arg) {
    (void)arg;
    const char *host = getenv("DUOS_MQTT_HOST");
    if (!host || !host[0]) host = "127.0.0.1";
    const char *port_env = getenv("DUOS_MQTT_PORT");
    int port = (port_env && atoi(port_env) > 0) ? atoi(port_env) : 1883;

    time_t last_pub = 0;
    time_t last_ping = 0;
    time_t last_try = 0;
    uint8_t rx[1024];

    while (g_running) {
        time_t now = time(NULL);
        if (!g_mqtt_connected) {
            if (now - last_try >= 3) {
                last_try = now;
                mqtt_connect_and_sub(host, port);
            }
            usleep(200000);
            continue;
        }

        int fd = g_mqtt_fd;
        if (fd >= 0) {
            fd_set rfds;
            FD_ZERO(&rfds);
            FD_SET(fd, &rfds);
            struct timeval tv = { .tv_sec = 0, .tv_usec = 200000 };
            int s = select(fd + 1, &rfds, NULL, NULL, &tv);
            if (s > 0 && FD_ISSET(fd, &rfds)) {
                ssize_t n = recv(fd, rx, sizeof(rx) - 1, 0);
                if (n <= 0) {
                    pthread_mutex_lock(&g_mqtt_tx_lock);
                    if (g_mqtt_fd >= 0) { close(g_mqtt_fd); g_mqtt_fd = -1; }
                    g_mqtt_connected = 0;
                    pthread_mutex_unlock(&g_mqtt_tx_lock);
                    continue;
                }
                rx[n] = '\0';
                /* Parse incoming PUBLISH packets */
                if ((rx[0] & 0xF0) == 0x30 && n > 4) {
                    size_t idx = 1;
                    size_t rem = 0, mult = 1;
                    while (idx < (size_t)n && (rx[idx] & 0x80)) {
                        rem += (size_t)(rx[idx++] & 0x7F) * mult; mult *= 128;
                    }
                    if (idx < (size_t)n) rem += (size_t)(rx[idx++] & 0x7F) * mult;
                    if (idx + 2 <= (size_t)n) {
                        size_t tlen = ((size_t)rx[idx] << 8) | (size_t)rx[idx + 1];
                        idx += 2;
                        if (idx + tlen <= (size_t)n) {
                            const char *topic = (const char *)(rx + idx);
                            size_t plen = (idx + tlen <= (size_t)n) ? ((size_t)n - (idx + tlen)) : 0;
                            const char *payload = (const char *)(rx + idx + tlen);
                            (void)rem; (void)plen;
                            if (tlen == strlen("duos/config/set") && memcmp(topic, "duos/config/set", tlen) == 0) {
                                apply_live_config_json(payload);
                            }
                        }
                    }
                }
            }
        }

        if (now - last_ping >= 15) {
            last_ping = now;
            uint8_t ping[2] = { 0xC0, 0x00 };
            pthread_mutex_lock(&g_mqtt_tx_lock);
            if (g_mqtt_fd >= 0 && mqtt_send_bytes(g_mqtt_fd, ping, 2) < 0) {
                close(g_mqtt_fd); g_mqtt_fd = -1; g_mqtt_connected = 0;
            }
            pthread_mutex_unlock(&g_mqtt_tx_lock);
        }

        if (now - last_pub >= 1) {
            last_pub = now;
            float cpu = read_cpu_pct_sample();
            int mem_u = 0, mem_t = 0;
            read_mem_mb(&mem_u, &mem_t);
            float temp = read_temp_c();
            int up = read_uptime_sec();
            float l1 = read_load_1m();
            int tpu_pct = (int)g_tpu_util_pct;
            if (tpu_pct < 0) tpu_pct = 0;
            if (tpu_pct > 100) tpu_pct = 100;
            char msg[512];
            snprintf(
                msg, sizeof(msg),
                "{\"cpu_pct\":%.1f,\"tpu_pct\":%d,\"freertos_pct\":%d,\"mailbox_ok\":%s,"
                "\"mem_used_mb\":%d,\"mem_total_mb\":%d,\"temp_c\":%.1f,\"uptime_s\":%d,"
                "\"load_1m\":%.2f,\"fps\":%d,\"infer_ms\":%d,\"det_count\":%d,"
                "\"conf\":%.2f,\"iou\":%.2f,\"osd_mode\":\"%s\",\"show_bbox\":%s,"
                "\"show_hud\":%s,\"pid\":%d,\"app_running\":true}",
                cpu, tpu_pct, g_mailbox_ok ? (int)g_rtos_util_est : 0, g_mailbox_ok ? "true" : "false",
                mem_u, mem_t, temp, up, l1, (int)g_measured_fps, (int)g_last_infer_ms,
                (int)g_last_det_count, g_conf_threshold, g_iou_threshold,
                g_osd_enabled ? "direct_yuv" : "mqtt_only",
                g_osd_show_bbox ? "true" : "false", g_osd_show_hud ? "true" : "false",
                (int)getpid()
            );
            mqtt_publish_qos0("duos/telemetry", msg);
        }
    }

    pthread_mutex_lock(&g_mqtt_tx_lock);
    if (g_mqtt_fd >= 0) { close(g_mqtt_fd); g_mqtt_fd = -1; }
    g_mqtt_connected = 0;
    pthread_mutex_unlock(&g_mqtt_tx_lock);
    return NULL;
}

static int init_venc_and_osd(void) {
    CVI_S32 s32Ret;
    VENC_CHN_ATTR_S venc_attr;
    memset(&venc_attr, 0, sizeof(venc_attr));
    venc_attr.stVencAttr.enType = PT_H264;
    venc_attr.stVencAttr.u32MaxPicWidth = VENC_WIDTH;
    venc_attr.stVencAttr.u32MaxPicHeight = VENC_HEIGHT;
    venc_attr.stVencAttr.u32PicWidth = VENC_WIDTH;
    venc_attr.stVencAttr.u32PicHeight = VENC_HEIGHT;
    venc_attr.stVencAttr.u32BufSize = (((CVI_U32)VENC_WIDTH * (CVI_U32)VENC_HEIGHT * 3U / 4U) + 4095U) & ~4095U;
    venc_attr.stVencAttr.u32Profile = 0;
    venc_attr.stVencAttr.bByFrame = CVI_TRUE;
    venc_attr.stRcAttr.enRcMode = VENC_RC_MODE_H264CBR;
    venc_attr.stRcAttr.stH264Cbr.u32Gop = VENC_GOP;
    venc_attr.stRcAttr.stH264Cbr.u32StatTime = 2;
    venc_attr.stRcAttr.stH264Cbr.u32SrcFrameRate = VENC_FPS;
    venc_attr.stRcAttr.stH264Cbr.fr32DstFrameRate = VENC_FPS;
    venc_attr.stRcAttr.stH264Cbr.u32BitRate = VENC_BITRATE_KBPS;
    venc_attr.stGopAttr.enGopMode = VENC_GOPMODE_NORMALP;
    venc_attr.stGopAttr.stNormalP.s32IPQpDelta = 3;

    printf("[INFO] Creating VENC Chn 0 (%dx%d, buf=%u bytes, byFrame=%d)...\n",
           VENC_WIDTH, VENC_HEIGHT, venc_attr.stVencAttr.u32BufSize, (int)venc_attr.stVencAttr.bByFrame);
    s32Ret = CVI_VENC_CreateChn(0, &venc_attr);
    if (s32Ret != CVI_SUCCESS) {
        /* Stale-channel recovery: a SIGKILLed previous instance can leave the VENC
         * channel created but stopped (the kernel close() stops, not destroys, it).
         * Destroy then retry. No-op on a fresh boot. */
        printf("[WARN] CVI_VENC_CreateChn failed 0x%x - clearing stale VENC chn and retrying...\n", s32Ret);
        (void)CVI_VENC_StopRecvFrame(0);
        (void)CVI_VENC_ResetChn(0);
        (void)CVI_VENC_DestroyChn(0);
        usleep(200000);
        s32Ret = CVI_VENC_CreateChn(0, &venc_attr);
        if (s32Ret != CVI_SUCCESS) {
            fprintf(stderr, "[ERROR] CVI_VENC_CreateChn failed after stale-state clear: 0x%x\n", s32Ret);
            return -1;
        }
    }
    g_venc_created = 1;
    printf("[OK] VENC Chn 0 created\n");

    MMF_CHN_S vpss_src = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
    MMF_CHN_S venc_dst = { .enModId = CVI_ID_VENC, .s32DevId = 0, .s32ChnId = 0 };
    s32Ret = CVI_SYS_Bind(&vpss_src, &venc_dst);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_SYS_Bind(VPSS->VENC) failed: 0x%x\n", s32Ret);
        return -1;
    }
    g_vpss_bound_venc = 1;
    printf("[OK] VPSS Chn 1 -> VENC Chn 0 bound\n");

    printf("[INFO] Starting VENC Chn 0 recv frames...\n");
    VENC_RECV_PIC_PARAM_S recv_param = { .s32RecvPicNum = -1 };
    s32Ret = CVI_VENC_StartRecvFrame(0, &recv_param);
    if (s32Ret != CVI_SUCCESS) {
        fprintf(stderr, "[ERROR] CVI_VENC_StartRecvFrame failed: 0x%x\n", s32Ret);
        return -1;
    }
    printf("[OK] VENC Chn 0 started receiving frames\n");
    return 0;
}

static int send_mailbox_ipc(target_msg_t msg) {
    static int mailbox_err_logged = 0;
    if (g_mailbox_fd < 0) return -1;
    struct cmdqu_t cmd;
    memset(&cmd, 0, sizeof(cmd));
    cmd.ip_id = 0; /* IP_SYSTEM -> Little Core FreeRTOS */
    cmd.cmd_id = IPC_CMD_ID;
    cmd.block = IPC_BLOCKING;
    cmd.resv.mstime = IPC_TIMEOUT_MS;
    cmd.param_ptr = msg.raw;
    if (ioctl(g_mailbox_fd, CMDQU_SEND, &cmd) < 0) {
        g_mailbox_ok = 0;
        if (!mailbox_err_logged) {
            fprintf(stderr, "[WARN] mailbox ioctl failed: %s (suppressing repeats)\n", strerror(errno));
            mailbox_err_logged = 1;
        }
        return -1;
    }
    g_mailbox_ok = 1;
    g_rtos_util_est = 15.0f;
    return 0;
}



/* ── Lightweight Zero-Dependency RTSP/TCP (RFC 2326 + RFC 6184 H.264) ── */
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
    if (o < out_cap) out[o] = '\0';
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
        printf("[INFO] RTSP client disconnected (fd=%d)\n", c->fd);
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
            "RTSP/1.0 200 OK\r\nCSeq: %d\r\nPublic: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN\r\n\r\n",
            cseq
        );
    } else if (strncmp(req, "DESCRIBE ", 9) == 0) {
        char sprop[1024];
        sprop[0] = '\0';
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
            "v=0\r\n"
            "o=- 0 0 IN IP4 127.0.0.1\r\n"
            "s=DuoS Vision Studio\r\n"
            "t=0 0\r\n"
            "a=control:*\r\n"
            "m=video 0 RTP/AVP 96\r\n"
            "a=rtpmap:96 H264/90000\r\n"
            "a=fmtp:96 packetization-mode=1%s\r\n"
            "a=control:track0\r\n",
            sprop
        );
        if (sdp_len < 0) sdp_len = 0;
        if (sdp_len >= (int)sizeof(sdp)) sdp_len = (int)sizeof(sdp) - 1;
        n = snprintf(
            resp, sizeof(resp),
            "RTSP/1.0 200 OK\r\nCSeq: %d\r\nContent-Type: application/sdp\r\nContent-Length: %d\r\n\r\n%s",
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
            "RTSP/1.0 200 OK\r\nCSeq: %d\r\nTransport: RTP/AVP/TCP;unicast;interleaved=%d-%d\r\nSession: %u\r\n\r\n",
            cseq, ch0, ch1, sid
        );
    } else if (strncmp(req, "PLAY ", 5) == 0) {
        pthread_mutex_lock(&g_rtsp_lock);
        uint32_t sid = g_rtsp_clients[idx].session_id;
        n = snprintf(
            resp, sizeof(resp),
            "RTSP/1.0 200 OK\r\nCSeq: %d\r\nSession: %u\r\nRange: npt=0.000-\r\n\r\n",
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
        n = snprintf(resp, sizeof(resp), "RTSP/1.0 200 OK\r\nCSeq: %d\r\n\r\n", cseq);
        pthread_mutex_lock(&g_rtsp_lock);
        if (g_rtsp_clients[idx].fd >= 0 && n > 0) {
            send_all_nosig(g_rtsp_clients[idx].fd, (const uint8_t *)resp, (size_t)n);
        }
        rtsp_close_client_locked(idx);
        pthread_mutex_unlock(&g_rtsp_lock);
        return;
    } else {
        n = snprintf(resp, sizeof(resp), "RTSP/1.0 200 OK\r\nCSeq: %d\r\n\r\n", cseq);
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
        fprintf(stderr, "[ERROR] RTSP socket() failed: %s\n", strerror(errno));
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
        fprintf(stderr, "[ERROR] RTSP bind(:%d) failed: %s\n", RTSP_PORT, strerror(errno));
        close(listen_fd);
        return NULL;
    }
    if (listen(listen_fd, 8) < 0) {
        fprintf(stderr, "[ERROR] RTSP listen() failed: %s\n", strerror(errno));
        close(listen_fd);
        return NULL;
    }

    pthread_mutex_lock(&g_rtsp_lock);
    g_rtsp_listen_fd = listen_fd;
    pthread_mutex_unlock(&g_rtsp_lock);

    printf("[INFO] RTSP/TCP server listening on rtsp://0.0.0.0:%d%s (max %d clients)\n",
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
                    printf("[INFO] RTSP client connected from: %s\n", inet_ntoa(caddr.sin_addr));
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
                        printf("[INFO] RTSP client disconnected (fd=%d)\n", fd);
                        rtsp_close_client_locked(i);
                    }
                    pthread_mutex_unlock(&g_rtsp_lock);
                } else {
                    buf[r] = '\0';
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

static void *venc_stream_thread(void *arg) {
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
    printf("[INFO] VENC packetizer active (codec=H.264, bitrate=%dkbps, rtsp=:%d%s, fd=%d)\n",
           VENC_BITRATE_KBPS, RTSP_PORT, RTSP_PATH, venc_fd);

    while (g_running) {
        time_t now = time(NULL);
        if (now - last_report >= 5) {
            uint64_t df = total_frames - prev_report_frames;
            int dt = (int)(now - last_report);
            if (dt > 0) g_measured_fps = (float)df / (float)dt;
            last_report = now;
            if (total_frames == prev_report_frames) {
                printf("[WARN] VENC stalled (out=%llu, vpss_chn0=%llu, fd=%d, sel=%d, qret=0x%x, gret=0x%x, left_pics=%u, left_frm=%u, left_bytes=%u, cur_packs=%u)\n",
                       (unsigned long long)total_frames, (unsigned long long)g_vpss_chn0_frames,
                       venc_fd, last_sel, (unsigned int)last_qret, (unsigned int)last_gret,
                       last_left_pics, last_left_frm, last_left_bytes, last_packs);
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
                fprintf(stderr, "[ERROR] OOM allocating %u VENC_PACK_S\n", stStat.u32CurPacks);
                usleep(10000);
                break;
            }
            /* SG2000/CVI SDK requires u32PackCount to specify the allocated capacity of pstPack */
            stStream.u32PackCount = stStat.u32CurPacks;
            last_gret = CVI_VENC_GetStream(0, &stStream, 200);
            if (last_gret == CVI_SUCCESS) {
                total_frames++;
                size_t frame_bytes = 0;
                uint32_t ts = rtsp_rtp_ts_90khz();
                for (uint32_t i = 0; i < stStream.u32PackCount; i++) {
                    if (stStream.pstPack[i].u32Len > stStream.pstPack[i].u32Offset) {
                        const uint8_t *p = stStream.pstPack[i].pu8Addr + stStream.pstPack[i].u32Offset;
                        uint32_t l = stStream.pstPack[i].u32Len - stStream.pstPack[i].u32Offset;
                        frame_bytes += (size_t)l;
                        rtsp_push_h264_annexb(p, (size_t)l, ts, (i + 1 == stStream.u32PackCount) ? 1 : 0);
                    }
                }
                total_bytes_all += frame_bytes;
                if (total_frames == 1 || total_frames == 10 || total_frames == 30) {
                    printf("[OK] H.264 frame #%llu streamed (packs=%u, bytes=%zu, total=%llu)\n",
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
}

/* ── Recording Thread: Captures frames from VENC output (no fallback) ── */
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
    printf("[INFO] Recording thread started (mode=%s, trigger=%s, dir=%s)\n",
           REC_MODE, REC_TRIGGER, REC_DIR);
    printf("[INFO] VENC_1 codec=%s, duration=%d s, interval=%d s, max_files=%u\n",
           "H.264",
           REC_DURATION_SEC, REC_INTERVAL_SEC, REC_MAX_FILES);

    int recording_mode = -1; /* 0=SNAPSHOT (.jpg), 2=VIDEO (.mp4 H.264 single clip) */
    int venc_channel = 1;
    const int venc1_is_jpeg = 0;
    const int venc1_is_h264 = 1;
    if (strcmp(REC_MODE, "SNAPSHOT") == 0 && venc1_is_jpeg) {
        recording_mode = 0;
    } else if (strcmp(REC_MODE, "VIDEO") == 0 && venc1_is_h264) {
        recording_mode = 2;
    }

    if (recording_mode == -1) {
        if (strcmp(REC_MODE, "VIDEO") == 0) {
            fprintf(stderr, "[ERROR] VIDEO (.mp4) requires VENC_1 with Codec = H.264 (current VENC_1 codec: %s). Set VENC_1 Codec to H.264, then Regenerate, Build firmware, Flash.\n",
                    "H.264");
        } else if (strcmp(REC_MODE, "SNAPSHOT") == 0) {
            fprintf(stderr, "[ERROR] SNAPSHOT (.jpg) requires VENC_1 with Codec = MJPEG (current VENC_1 codec: %s). Set VENC_1 Codec to MJPEG, then Regenerate, Build firmware, Flash.\n",
                    "H.264");
        } else {
            fprintf(stderr, "[ERROR] Unsupported REC_MODE '%s' (supported: SNAPSHOT, VIDEO). Set Recorder Mode to SNAPSHOT or VIDEO, then Regenerate, Build firmware, Flash.\n", REC_MODE);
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

        /* 1. Decide whether this frame should be encoded & saved (MP4 VIDEO is continuous) */
        int should_capture = 1;
        if (recording_mode == 0 && warmup_done) {
            should_capture = 0;
            if (strcmp(REC_TRIGGER, "CONTINUOUS") == 0) {
                should_capture = 1;
            } else if (strcmp(REC_TRIGGER, "INTERVAL") == 0) {
                if (now - last_trigger_time >= REC_INTERVAL_SEC) {
                    should_capture = 1;
                    last_trigger_time = now;
                }
            } else if (strcmp(REC_TRIGGER, "ON_DETECTION") == 0) {
                should_capture = 1;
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
                fprintf(stderr, "[REC] CVI_VPSS_GetChnFrame(0,2) failed: ret=0x%x\n", fret);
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
                fprintf(stderr, "[REC] CVI_VENC_SendFrame(%d) failed: ret=0x%x fmt=%d %ux%u stride=%u phy=0x%llx\n",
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
                fprintf(stderr, "[REC] H.264 GetStream(%d) timed out after SendFrame\n", venc_channel);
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
                    fprintf(stderr, "[REC] VENC GetStream(%d) timed out after SendFrame (last ret=0x%x)\n", venc_channel, gret);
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
                    if (mp4_open(&mp4w, mp4_path, VPSS_CHN2_W, VPSS_CHN2_H, 90000, 30)) {
                        mp4_opened = 1;
                        fprintf(stderr, "[REC] Opened MP4 video target: %s\n", mp4_path);
                    } else {
                        fprintf(stderr, "[ERROR] Failed to open MP4 file: %s\n", mp4_path);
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
                fprintf(stderr, "[REC] Warmup done (%u encoded frames discarded), starting capture\n", warmup_count);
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
                printf("[REC] Saved JPEG snapshot: %s (%zu bytes)\n", filename, total_jpg);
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
                        fprintf(stderr, "[REC] Started MP4 H.264 recording (first IDR after warmup): %s\n", mp4_path);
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
            printf("[REC] Max files limit reached (%u), stopping recording\n", REC_MAX_FILES);
            fflush(stdout);
            break;
        }
        if (recording_mode == 2) {
            struct timespec end_ts;
            clock_gettime(CLOCK_MONOTONIC, &end_ts);
            uint64_t now_us = (uint64_t)end_ts.tv_sec * 1000000ULL + (uint64_t)(end_ts.tv_nsec / 1000L);
            if (mp4w.failed) {
                fprintf(stderr, "[ERROR] MP4 write error (disk full or I/O failure), aborting recording\n");
                fflush(stderr);
                break;
            }
            if (mp4_started && (now_us - mp4_start_us) >= (uint64_t)REC_DURATION_SEC * 1000000ULL) {
                fprintf(stderr, "[REC] MP4 duration reached (%d s), closing file and stopping recording\n", REC_DURATION_SEC);
                fflush(stderr);
                break;
            }
        }
    }

    if (mp4_opened == 1) {
        if (!mp4w.failed && mp4w.sample_count > 0) {
            uint32_t saved_samples = mp4w.sample_count;
            if (mp4_finalize(&mp4w)) {
                fprintf(stderr, "[REC] Saved complete MP4 video: %s (%u frames) - recorder thread exits (file kept)\n", mp4_path, saved_samples);
            } else {
                fprintf(stderr, "[ERROR] MP4 finalize failed (file removed): %s\n", mp4_path);
            }
        } else {
            mp4_abort(&mp4w);
        }
        fflush(stderr);
    }

    printf("[INFO] Recording thread stopped (captured %u frames)\n", frame_count);
    fflush(stdout);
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
    if (g_cleanup_done) return;
    g_cleanup_done = 1;
    printf("[INFO] Shutting down SG2000 media pipeline cleanly...\n");
    if (g_mailbox_fd >= 0) {
        close(g_mailbox_fd);
        g_mailbox_fd = -1;
    }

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
    if (g_sns_registered || g_ae_registered || g_awb_registered) {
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
    if (g_mipi_dev_active >= 0) {
        CVI_MIPI_SetSensorReset(g_mipi_dev_active, 1);
        CVI_MIPI_SetSensorClock(g_mipi_dev_active, 0);
        g_mipi_dev_active = -1;
    }
    CVI_SYS_Exit();
    CVI_VB_Exit();
    unlink(DUOS_PID_FILE);
    printf("[OK] SG2000 media pipeline cleanly terminated.\n");
}


static const int g_class_label_count = 0;
static void resolve_class_label(int cls_id, const char *sdk_name, char *out, size_t out_sz) {
    if (!out || out_sz == 0) return;
    if (sdk_name && sdk_name[0]) {
        snprintf(out, out_sz, "%s", sdk_name);
        return;
    }
    (void)g_class_label_count;
    snprintf(out, out_sz, "cls%d", cls_id);
}
static void json_escape_str(const char *src, char *dst, size_t dst_sz) {
    size_t j = 0;
    if (!dst || dst_sz == 0) return;
    if (!src) { dst[0] = '\0'; return; }
    for (size_t i = 0; src[i] && j + 2 < dst_sz; i++) {
        char c = src[i];
        if (c == '"' || c == '\\') {
            if (j + 3 >= dst_sz) break;
            dst[j++] = '\\';
            dst[j++] = c;
        } else if ((unsigned char)c >= 0x20) {
            dst[j++] = c;
        }
    }
    dst[j] = '\0';
}


int main(int argc, char **argv) {
    (void)argc; (void)argv;
    int exit_code = EXIT_FAILURE;
    pthread_t isp_tid = 0;
    int isp_started = 0;
    pthread_t mqtt_tid = 0;
    int mqtt_started = 0;
    pthread_t venc_tid = 0;
    int venc_started = 0;

    pthread_t rtsp_tid = 0;
    int rtsp_started = 0;
    pthread_t rec_tid = 0;
    int rec_started = 0;

    install_signal_handlers();
    acquire_single_instance_lock();
    atexit(cleanup_pipeline);
    setvbuf(stdout, NULL, _IONBF, 0);
    setvbuf(stderr, NULL, _IONBF, 0);

    printf("[INFO] Starting DuoS Vision Studio app: %s (pid=%d)\n", "H.264 RTSP IP Camera Recorder", (int)getpid());
    if (init_vb_and_sys() != 0) goto out;
    if (init_vi_isp_pipeline() != 0) goto out;
    if (init_vpss_and_bind() != 0) goto out;
    if (init_venc_and_osd() != 0) goto out;

    printf("[INFO] Opening mailbox %s...\n", MAILBOX_DEV_PATH);
    g_mailbox_fd = open(MAILBOX_DEV_PATH, O_RDWR);
    if (g_mailbox_fd < 0) {
        g_mailbox_ok = 0;
        fprintf(stderr, "[WARN] Mailbox device %s unavailable: %s\n", MAILBOX_DEV_PATH, strerror(errno));
    } else {
        g_mailbox_ok = 1;
    }

    /* Preflight validation: ensure REC_MODE matches VENC_1 codec before spawning recorder */
    if (strcmp(REC_MODE, "VIDEO") == 0 && !1) {
        fprintf(stderr, "[ERROR] REC_MODE=VIDEO requires VENC_1 codec=H.264, but VENC_1 codec is %s. Set VENC_1 Codec to H.264, then Regenerate, Build firmware, Flash.\n", "H.264");
        goto out;
    } else if (strcmp(REC_MODE, "SNAPSHOT") == 0 && !0) {
        fprintf(stderr, "[ERROR] REC_MODE=SNAPSHOT requires VENC_1 codec=MJPEG or JPEG, but VENC_1 codec is %s. Set VENC_1 Codec to MJPEG, then Regenerate, Build firmware, Flash.\n", "H.264");
        goto out;
    }

    /* Create recording directory if it doesn't exist */
    printf("[INFO] Ensuring recording directory exists: %s\n", REC_DIR);
    if (mkdir(REC_DIR, 0755) != 0 && errno != EEXIST) {
        fprintf(stderr, "[ERROR] Failed to create recording directory %s: %s\n", REC_DIR, strerror(errno));
        /* Continue without recording if directory creation fails */
    } else {
        printf("[OK] Recording directory ready: %s\n", REC_DIR);
    }



    if (pthread_create(&isp_tid, NULL, isp_run_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start ISP thread\n");
        goto out;
    }
    isp_started = 1;

    if (pthread_create(&mqtt_tid, NULL, mqtt_telemetry_thread, NULL) == 0) {
        mqtt_started = 1;
    }

    if (pthread_create(&rtsp_tid, NULL, rtsp_server_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start RTSP server thread\n");
        goto out;
    }
    rtsp_started = 1;

    if (pthread_create(&venc_tid, NULL, venc_stream_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start VENC stream thread\n");
        goto out;
    }
    venc_started = 1;



    if (pthread_create(&rec_tid, NULL, recording_thread, NULL) != 0) {
        fprintf(stderr, "[ERROR] Failed to start recording thread\n");
        goto out;
    }
    rec_started = 1;

    while (g_running) {
        VIDEO_FRAME_INFO_S frame;
        CVI_S32 vpss_ret = CVI_VPSS_GetChnFrame(0, 0, &frame, 1000);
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
                        printf("[INFO] VPSS Chn0 frame #%llu: %ux%u fmt=%d phy=0x%llx len=%u min=%u max=%u avg=%u nonzero=%u/%u\n",
                               (unsigned long long)g_vpss_chn0_frames,
                               frame.stVFrame.u32Width, frame.stVFrame.u32Height,
                               (int)frame.stVFrame.enPixelFormat,
                               (unsigned long long)phy, len,
                               pmin, pmax, samples ? (unsigned int)(sum / samples) : 0U,
                               nonzero, samples);
                        CVI_SYS_Munmap(buf, len);
                    } else {
                        printf("[WARN] VPSS Chn0 frame #%llu mmap failed (phy=0x%llx, len=%u)\n",
                               (unsigned long long)g_vpss_chn0_frames, (unsigned long long)phy, len);
                    }
                } else {
                    printf("[WARN] VPSS Chn0 frame #%llu empty buffer (phy=0x%llx, len=%u)\n",
                           (unsigned long long)g_vpss_chn0_frames, (unsigned long long)phy, len);
                }
            }

            CVI_VPSS_ReleaseChnFrame(0, 0, &frame);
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

        if (venc_started) pthread_join(venc_tid, NULL);
        if (rtsp_started) pthread_join(rtsp_tid, NULL);
        if (g_vpss_bound_venc) {
            MMF_CHN_S vs = { .enModId = CVI_ID_VPSS, .s32DevId = 0, .s32ChnId = 1 };
            MMF_CHN_S vd = { .enModId = CVI_ID_VENC, .s32DevId = 0, .s32ChnId = 0 };
            (void)CVI_SYS_UnBind(&vs, &vd);
            g_vpss_bound_venc = 0;
        }
        if (g_venc_created) {
            printf("[INFO] SIGUSR1: releasing VENC Chn 0 only (skipping VI/ISP/SYS teardown)...\n");
            (void)CVI_VENC_StopRecvFrame(0);
            (void)CVI_VENC_ResetChn(0);
            (void)CVI_VENC_DestroyChn(0);
            g_venc_created = 0;
            printf("[OK] VENC Chn 0 released; exiting cleanly.\n");
        }
        unlink(DUOS_PID_FILE);
        _exit(0);
    }

    if (venc_started) pthread_join(venc_tid, NULL);
    if (rtsp_started) pthread_join(rtsp_tid, NULL);
    if (rec_started) pthread_join(rec_tid, NULL);
    if (mqtt_started) pthread_join(mqtt_tid, NULL);
    if (isp_started) {
        CVI_ISP_Exit(VI_DEV_ID);
        pthread_join(isp_tid, NULL);
    }
    cleanup_pipeline();
    return exit_code;
}
