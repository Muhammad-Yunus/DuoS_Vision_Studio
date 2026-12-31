import { OsdLayer, OsdRule } from './types.ts';
import { compileOsdLabelExprToC, getEffectiveOsdLayers, hexToYuv601 } from './osdDefaults.ts';

function cEsc(val: string): string {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\r\n]/g, ' ');
}

function buildRuleConditionC(r: OsdRule): string {
  const numVal = Number(r.value);
  const safeNum = Number.isFinite(numVal) ? numVal : 0;
  const escStr = cEsc(r.value);

  if (r.field === 'label') {
    if (r.op === '!=') return `strcasecmp(det->label, "${escStr}") != 0`;
    if (r.op === 'contains') return `str_contains_ci(det->label, "${escStr}")`;
    return `strcasecmp(det->label, "${escStr}") == 0`;
  }

  const expr =
    r.field === 'score'
      ? 'det->score'
      : r.field === 'w'
        ? '(float)(det->x2 - det->x1)'
        : r.field === 'h'
          ? '(float)(det->y2 - det->y1)'
          : r.field === 'x'
            ? '(float)det->x1'
            : '(float)det->y1';

  const op =
    r.op === '='
      ? '=='
      : r.op === '!='
        ? '!='
        : r.op === '>' || r.op === '<' || r.op === '>=' || r.op === '<='
          ? r.op
          : '==';

  return `(${expr} ${op} ${safeNum.toFixed(3)}f)`;
}

/** Generates the full Direct-YUV (NV21/NV12) drawing engine with 5x7 font, shapes, HUD brackets, keypoints, and compiled IF-rules. */
export function generateDirectYuvOsdC(
  rawLayers: unknown,
  defaultBoxStyle = 'brackets'
): string {
  const layers = getEffectiveOsdLayers(rawLayers);
  const boxLayer = layers.find((l) => l.type === 'boxes' && l.visible !== false);
  const kpLayer = layers.find((l) => l.type === 'keypoints' && l.visible !== false);
  const staticLayers = layers.filter(
    (l) => l.visible !== false && (l.type === 'text' || l.type === 'rect' || l.type === 'circle' || l.type === 'line')
  );

  const boxColorYuv = hexToYuv601(boxLayer?.color || '#00FF88');
  const boxThick = Math.max(1, Math.min(20, Math.round(Number(boxLayer?.thickness ?? 5))));
  const boxFontScale = Math.max(1, Math.min(10, Math.round(Number(boxLayer?.fontSize ?? 3))));
  const boxStyleRaw = boxLayer?.boxStyle || defaultBoxStyle;
  const boxStyleCode = boxStyleRaw === 'filled' ? 2 : boxStyleRaw === 'rect' ? 0 : 1;
  const boxShowLabel = boxLayer?.showLabel === false ? 0 : 1;
  const boxLabelSnprintf = compileOsdLabelExprToC(boxLayer?.labelExpr);
  const boxShowLabelBg = boxLayer?.showLabelBg === false ? 0 : 1;
  const boxLabelBgYuv = hexToYuv601(boxLayer?.labelBgColor || '#000000');
  const boxLabelOffsetX = Math.max(-500, Math.min(500, Math.round(Number(boxLayer?.labelOffsetX ?? 0))));
  const boxLabelOffsetY = Math.max(-500, Math.min(500, Math.round(Number(boxLayer?.labelOffsetY ?? 0))));
  const boxLabelPadX = Math.max(0, Math.min(100, Math.round(Number(boxLayer?.labelPadX ?? boxFontScale))));
  const boxLabelPadY = Math.max(0, Math.min(100, Math.round(Number(boxLayer?.labelPadY ?? boxFontScale))));
  const boxLabelMatchWidth = boxLayer?.labelWidthMode === 'match_box' ? 1 : 0;

  const kpColorYuv = hexToYuv601(kpLayer?.color || '#38BDF8');
  const kpRadius = Math.max(2, Math.min(20, Math.round(Number(kpLayer?.thickness ?? 4))));

  const fpsLayer = layers.find((l) => l.type === 'fps');
  const fpsLayerExists = Boolean(fpsLayer);
  const fpsVisible = fpsLayer ? (fpsLayer.visible !== false ? 1 : 0) : 1;
  const fpsColorYuv = hexToYuv601(fpsLayer?.color || '#34D399');
  const fpsShowBg = fpsLayer ? (fpsLayer.showLabelBg === false ? 0 : 1) : 1;
  const fpsBgYuv = hexToYuv601(fpsLayer?.labelBgColor || '#000000');
  const fpsScale = Math.max(1, Math.min(10, Math.round(Number(fpsLayer?.fontSize ?? 2))));
  const fpsPadX = Math.max(0, Math.min(100, Math.round(Number(fpsLayer?.labelPadX ?? 2))));
  const fpsPadY = Math.max(0, Math.min(100, Math.round(Number(fpsLayer?.labelPadY ?? 2))));
  const fpsPos = fpsLayer?.hudPosition || 'TOP_LEFT';
  const fpsX = Math.max(0, Math.round(Number(fpsLayer?.x ?? 16)));
  const fpsY = Math.max(0, Math.round(Number(fpsLayer?.y ?? 16)));
  const fpsCoordCode =
    fpsPos === 'TOP_RIGHT'
      ? `int hx = w - hw - 16; int hy = 16;`
      : fpsPos === 'BOTTOM_LEFT'
        ? `int hx = 16; int hy = h - hh - 16;`
        : fpsPos === 'BOTTOM_RIGHT'
          ? `int hx = w - hw - 16; int hy = h - hh - 16;`
          : fpsPos === 'CUSTOM'
            ? `int hx = (${fpsX} * w) / 1920; int hy = (${fpsY} * h) / 1080;`
            : `int hx = 16; int hy = 16;`;

  const ruleSnippets = (boxLayer?.rules ?? []).map((r) => {
    const ryuv = hexToYuv601(r.color || '#00FF88');
    const cond = buildRuleConditionC(r);
    const applyBox = r.target === 'both' || r.target === 'box' || r.target === 'box_text_bg';
    const applyText = r.target === 'both' || r.target === 'text';
    const applyBg = r.target === 'text_bg' || r.target === 'box_text_bg';
    return `    if (!matched && ${cond}) {
        matched = 1;
${applyBox ? `        box_c.y = ${ryuv.y}; box_c.u = ${ryuv.u}; box_c.v = ${ryuv.v};` : ''}
${applyText ? `        txt_c.y = ${ryuv.y}; txt_c.u = ${ryuv.u}; txt_c.v = ${ryuv.v};` : ''}
${applyBg ? `        bg_c.y = ${ryuv.y}; bg_c.u = ${ryuv.u}; bg_c.v = ${ryuv.v};` : ''}
    }`;
  });

  const staticDrawCalls = staticLayers.map((l) => {
    const yuv = hexToYuv601(l.color || '#FFFFFF');
    const thick = Math.max(1, Math.min(20, Math.round(Number(l.thickness ?? 3))));
    const fs = Math.max(1, Math.min(10, Math.round(Number(l.fontSize ?? 2))));
    const x1 = Math.round(Number(l.x ?? 40));
    const y1 = Math.round(Number(l.y ?? 40));
    const lw = Math.round(Number(l.w ?? 200));
    const lh = Math.round(Number(l.h ?? 100));
    const x2 = Math.round(Number(l.x2 ?? x1 + lw));
    const y2 = Math.round(Number(l.y2 ?? y1 + lh));
    if (l.type === 'text') {
      const text = cEsc(l.text || l.name || 'DUOS');
      const showBg = l.showLabelBg === false ? 0 : 1;
      const bgYuv = hexToYuv601(l.labelBgColor || '#000000');
      const padX = Math.max(0, Math.min(100, Math.round(Number(l.labelPadX ?? fs))));
      const padY = Math.max(0, Math.min(100, Math.round(Number(l.labelPadY ?? fs))));
      return `    { yuv_color_t c = {${yuv.y}, ${yuv.u}, ${yuv.v}}; yuv_color_t bg = {${bgYuv.y}, ${bgYuv.u}, ${bgYuv.v}}; osd_draw_text_yuv(y_buf, stride_y, uv_buf, stride_uv, w, h, is_nv12, (${x1} * w) / 1920, (${y1} * h) / 1080, "${text}", ${fs}, c, ${showBg}, bg, ${padX}, ${padY}, 0); }`;
    }
    if (l.type === 'rect') {
      return `    { yuv_color_t c = {${yuv.y}, ${yuv.u}, ${yuv.v}}; osd_draw_box_style(y_buf, stride_y, uv_buf, stride_uv, w, h, is_nv12, (${x1} * w) / 1920, (${y1} * h) / 1080, (${x1 + lw} * w) / 1920, (${y1 + lh} * h) / 1080, ${thick}, ${l.boxStyle === 'filled' ? 2 : l.boxStyle === 'brackets' ? 1 : 0}, c); }`;
    }
    if (l.type === 'circle') {
      const r = Math.max(4, Math.round(lw / 2));
      return `    { yuv_color_t c = {${yuv.y}, ${yuv.u}, ${yuv.v}}; osd_draw_circle_yuv(y_buf, stride_y, uv_buf, stride_uv, w, h, is_nv12, (${x1} * w) / 1920, (${y1} * h) / 1080, (${r} * w) / 1920, ${thick}, c); }`;
    }
    return `    { yuv_color_t c = {${yuv.y}, ${yuv.u}, ${yuv.v}}; osd_draw_line_yuv(y_buf, stride_y, uv_buf, stride_uv, w, h, is_nv12, (${x1} * w) / 1920, (${y1} * h) / 1080, (${x2} * w) / 1920, (${y2} * h) / 1080, ${thick}, c); }`;
  });

  return `/* ── Zero-RGN Direct YUV (NV21/NV12) Custom Overlay Renderer ──
 * Supports custom shapes, HUD brackets, 5x7 bitmap text, SCRFD keypoints,
 * and compiled IF-rules from the DuoS OSD Drawing Designer. */
#define OSD_MAX_RECTS 16
#define OSD_MAX_KPS   5

typedef struct { uint8_t y, u, v; } yuv_color_t;

typedef struct {
    int x1, y1, x2, y2;
    float score;
    int class_id;
    char label[24];
    int kp_count;
    int kp_x[OSD_MAX_KPS];
    int kp_y[OSD_MAX_KPS];
} osd_rect_t;

static pthread_mutex_t g_osd_boxes_lock = PTHREAD_MUTEX_INITIALIZER;
static osd_rect_t g_osd_boxes[OSD_MAX_RECTS];
static int g_osd_box_count = 0;
static struct timespec g_osd_boxes_ts = { 0, 0 };
static int g_osd_nv21_ok_logged = 0;

static int str_contains_ci(const char *haystack, const char *needle) {
    if (!haystack || !needle || !needle[0]) return 0;
    size_t nlen = strlen(needle);
    for (const char *p = haystack; *p; p++) {
        if (strncasecmp(p, needle, nlen) == 0) return 1;
    }
    return 0;
}

static void osd_draw_boxes(const osd_rect_t *rects, int count) {
    if (count < 0) count = 0;
    if (count > OSD_MAX_RECTS) count = OSD_MAX_RECTS;
    pthread_mutex_lock(&g_osd_boxes_lock);
    for (int i = 0; i < count; i++) g_osd_boxes[i] = rects[i];
    g_osd_box_count = count;
    clock_gettime(CLOCK_MONOTONIC, &g_osd_boxes_ts);
    pthread_mutex_unlock(&g_osd_boxes_lock);
}

static inline void osd_put_px(
    uint8_t *y_buf, uint32_t y_stride,
    uint8_t *uv_buf, uint32_t uv_stride,
    int w, int h, int is_nv12, int x, int y, yuv_color_t c
) {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    if (y_buf && y_stride > 0) y_buf[(size_t)y * y_stride + (size_t)x] = c.y;
    if (uv_buf && uv_stride > 0 && (x & 1) == 0 && (y & 1) == 0) {
        size_t off = (size_t)(y / 2) * uv_stride + (size_t)x;
        if (is_nv12) { uv_buf[off] = c.u; if (x + 1 < w) uv_buf[off + 1] = c.v; }
        else         { uv_buf[off] = c.v; if (x + 1 < w) uv_buf[off + 1] = c.u; }
    }
}

static void osd_fill_rect_fast(
    uint8_t *y_buf, uint32_t y_stride,
    uint8_t *uv_buf, uint32_t uv_stride,
    int w, int h, int is_nv12, int x1, int y1, int x2, int y2, yuv_color_t c
) {
    if (x1 < 0) x1 = 0;
    if (y1 < 0) y1 = 0;
    if (x2 >= w) x2 = w - 1;
    if (y2 >= h) y2 = h - 1;
    if (x2 < x1 || y2 < y1) return;
    uint8_t uv0 = is_nv12 ? c.u : c.v;
    uint8_t uv1 = is_nv12 ? c.v : c.u;
    if (y_buf && y_stride > 0) {
        size_t span = (size_t)(x2 - x1 + 1);
        for (int y = y1; y <= y2; y++) {
            memset(y_buf + (size_t)y * y_stride + (size_t)x1, c.y, span);
        }
    }
    if (uv_buf && uv_stride > 0) {
        int uv_h = h / 2;
        int ux1 = x1 & ~1;
        int uy1 = y1 / 2;
        int uy2 = y2 / 2;
        if (uy2 >= uv_h) uy2 = uv_h - 1;
        for (int cy = uy1; cy <= uy2; cy++) {
            uint8_t *row = uv_buf + (size_t)cy * uv_stride;
            for (int x = ux1; x <= x2; x += 2) {
                row[x] = uv0;
                if (x + 1 < w) row[x + 1] = uv1;
            }
        }
    }
}

static void osd_draw_line_yuv(
    uint8_t *y_buf, uint32_t y_stride,
    uint8_t *uv_buf, uint32_t uv_stride,
    int w, int h, int is_nv12, int x0, int y0, int x1, int y1, int thick, yuv_color_t c
) {
    int dx = abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    int dy = -abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    int err = dx + dy;
    int r = thick > 1 ? thick / 2 : 0;
    for (;;) {
        if (r == 0) osd_put_px(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x0, y0, c);
        else osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x0 - r, y0 - r, x0 + r, y0 + r, c);
        if (x0 == x1 && y0 == y1) break;
        int e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
    }
}

static void osd_draw_circle_yuv(
    uint8_t *y_buf, uint32_t y_stride,
    uint8_t *uv_buf, uint32_t uv_stride,
    int w, int h, int is_nv12, int cx, int cy, int rad, int thick, yuv_color_t c
) {
    if (rad <= 0) return;
    int inner = rad - thick;
    if (inner < 0) inner = 0;
    int r2_out = rad * rad;
    int r2_in = inner * inner;
    for (int dy = -rad; dy <= rad; dy++) {
        int y = cy + dy;
        if (y < 0 || y >= h) continue;
        for (int dx = -rad; dx <= rad; dx++) {
            int d2 = dx * dx + dy * dy;
            if (d2 <= r2_out && d2 >= r2_in) {
                osd_put_px(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, cx + dx, y, c);
            }
        }
    }
}

static void osd_draw_filled_circle_yuv(
    uint8_t *y_buf, uint32_t y_stride,
    uint8_t *uv_buf, uint32_t uv_stride,
    int w, int h, int is_nv12, int cx, int cy, int rad, yuv_color_t c
) {
    osd_draw_circle_yuv(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, cx, cy, rad, rad + 1, c);
}

static void osd_draw_box_style(
    uint8_t *y_buf, uint32_t y_stride,
    uint8_t *uv_buf, uint32_t uv_stride,
    int w, int h, int is_nv12, int x1, int y1, int x2, int y2, int t, int style, yuv_color_t c
) {
    if (x1 < 0) x1 = 0;
    if (y1 < 0) y1 = 0;
    if (x2 >= w) x2 = w - 1;
    if (y2 >= h) y2 = h - 1;
    x1 &= ~1; y1 &= ~1; x2 &= ~1; y2 &= ~1;
    if (x2 <= x1 + 4 || y2 <= y1 + 4) return;
    if (t < 1) t = 1;

    if (style == 2) {
        /* Translucent tint: blend chroma + mild luma shift inside box */
        int uv_h = h / 2;
        uint8_t uv0 = is_nv12 ? c.u : c.v;
        uint8_t uv1 = is_nv12 ? c.v : c.u;
        if (uv_buf && uv_stride > 0) {
            for (int cy = y1 / 2; cy <= y2 / 2 && cy < uv_h; cy++) {
                uint8_t *row = uv_buf + (size_t)cy * uv_stride;
                for (int x = x1; x <= x2; x += 2) {
                    row[x] = (uint8_t)((row[x] * 3 + uv0) / 4);
                    if (x + 1 < w) row[x + 1] = (uint8_t)((row[x + 1] * 3 + uv1) / 4);
                }
            }
        }
    }

    if (style == 1) {
        /* HUD Corner Brackets (exact inward t-px strokes) */
        int bw = x2 - x1;
        int bh = y2 - y1;
        int arm = (bw < bh ? bw : bh) / 4;
        if (arm < 16) arm = 16;
        if (arm > 120) arm = 120;
        int te = t - 1;
        /* Top-left */
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x1, y1, x1 + arm - 1, y1 + te, c);
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x1, y1, x1 + te, y1 + arm - 1, c);
        /* Top-right */
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x2 - arm + 1, y1, x2, y1 + te, c);
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x2 - te, y1, x2, y1 + arm - 1, c);
        /* Bottom-left */
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x1, y2 - te, x1 + arm - 1, y2, c);
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x1, y2 - arm + 1, x1 + te, y2, c);
        /* Bottom-right */
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x2 - arm + 1, y2 - te, x2, y2, c);
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x2 - te, y2 - arm + 1, x2, y2, c);
    } else {
        /* Solid Rectangle Border (exact inward t-px strokes) */
        int te = t - 1;
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x1, y1, x2, y1 + te, c);
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x1, y2 - te, x2, y2, c);
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x1, y1, x1 + te, y2, c);
        osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x2 - te, y1, x2, y2, c);
    }
}

/* Compact 5x7 ASCII bitmap glyph lookup (A-Z, 0-9, punctuation) */
static void osd_glyph_5x7(char ch, uint8_t out[7]) {
    if (ch >= 'a' && ch <= 'z') ch = (char)(ch - 'a' + 'A');
    static const uint8_t g_space[7] = {0x00,0x00,0x00,0x00,0x00,0x00,0x00};
    static const uint8_t g_pct[7]   = {0x18,0x19,0x02,0x04,0x08,0x13,0x03};
    static const uint8_t g_dot[7]   = {0x00,0x00,0x00,0x00,0x00,0x0C,0x0C};
    static const uint8_t g_colon[7] = {0x00,0x0C,0x0C,0x00,0x0C,0x0C,0x00};
    static const uint8_t g_dash[7]  = {0x00,0x00,0x00,0x1F,0x00,0x00,0x00};
    static const uint8_t g_slash[7] = {0x01,0x02,0x02,0x04,0x08,0x08,0x10};
    static const uint8_t g_under[7] = {0x00,0x00,0x00,0x00,0x00,0x00,0x1F};
    static const uint8_t g_lpar[7]  = {0x02,0x04,0x08,0x08,0x08,0x04,0x02};
    static const uint8_t g_rpar[7]  = {0x08,0x04,0x02,0x02,0x02,0x04,0x08};
    static const uint8_t g_lbrk[7]  = {0x0E,0x08,0x08,0x08,0x08,0x08,0x0E};
    static const uint8_t g_rbrk[7]  = {0x0E,0x02,0x02,0x02,0x02,0x02,0x0E};
    static const uint8_t g_comma[7] = {0x00,0x00,0x00,0x00,0x04,0x04,0x08};
    static const uint8_t g_hash[7]  = {0x0A,0x0A,0x1F,0x0A,0x1F,0x0A,0x0A};
    static const uint8_t g_eq[7]    = {0x00,0x00,0x1F,0x00,0x1F,0x00,0x00};
    static const uint8_t g_plus[7]  = {0x00,0x04,0x04,0x1F,0x04,0x04,0x00};
    static const uint8_t g_pipe[7]  = {0x04,0x04,0x04,0x04,0x04,0x04,0x04};
    static const uint8_t g_star[7]  = {0x00,0x0A,0x04,0x1F,0x04,0x0A,0x00};
    static const uint8_t g_digits[10][7] = {
        {0x0E,0x11,0x13,0x15,0x19,0x11,0x0E}, /* 0 */
        {0x04,0x0C,0x04,0x04,0x04,0x04,0x0E}, /* 1 */
        {0x0E,0x11,0x01,0x06,0x08,0x10,0x1F}, /* 2 */
        {0x1F,0x02,0x04,0x06,0x01,0x11,0x0E}, /* 3 */
        {0x02,0x06,0x0A,0x12,0x1F,0x02,0x02}, /* 4 */
        {0x1F,0x10,0x1E,0x01,0x01,0x11,0x0E}, /* 5 */
        {0x06,0x08,0x10,0x1E,0x11,0x11,0x0E}, /* 6 */
        {0x1F,0x01,0x02,0x04,0x08,0x08,0x08}, /* 7 */
        {0x0E,0x11,0x11,0x0E,0x11,0x11,0x0E}, /* 8 */
        {0x0E,0x11,0x11,0x0F,0x01,0x02,0x0C}, /* 9 */
    };
    static const uint8_t g_alpha[26][7] = {
        {0x0E,0x11,0x11,0x1F,0x11,0x11,0x11}, /* A */
        {0x1E,0x11,0x11,0x1E,0x11,0x11,0x1E}, /* B */
        {0x0E,0x11,0x10,0x10,0x10,0x11,0x0E}, /* C */
        {0x1C,0x12,0x11,0x11,0x11,0x12,0x1C}, /* D */
        {0x1F,0x10,0x10,0x1E,0x10,0x10,0x1F}, /* E */
        {0x1F,0x10,0x10,0x1E,0x10,0x10,0x10}, /* F */
        {0x0E,0x11,0x10,0x17,0x11,0x11,0x0F}, /* G */
        {0x11,0x11,0x11,0x1F,0x11,0x11,0x11}, /* H */
        {0x0E,0x04,0x04,0x04,0x04,0x04,0x0E}, /* I */
        {0x07,0x02,0x02,0x02,0x02,0x12,0x0C}, /* J */
        {0x11,0x12,0x14,0x18,0x14,0x12,0x11}, /* K */
        {0x10,0x10,0x10,0x10,0x10,0x10,0x1F}, /* L */
        {0x11,0x1B,0x15,0x15,0x11,0x11,0x11}, /* M */
        {0x11,0x19,0x15,0x13,0x11,0x11,0x11}, /* N */
        {0x0E,0x11,0x11,0x11,0x11,0x11,0x0E}, /* O */
        {0x1E,0x11,0x11,0x1E,0x10,0x10,0x10}, /* P */
        {0x0E,0x11,0x11,0x11,0x15,0x12,0x0D}, /* Q */
        {0x1E,0x11,0x11,0x1E,0x14,0x12,0x11}, /* R */
        {0x0F,0x10,0x10,0x0E,0x01,0x01,0x1E}, /* S */
        {0x1F,0x04,0x04,0x04,0x04,0x04,0x04}, /* T */
        {0x11,0x11,0x11,0x11,0x11,0x11,0x0E}, /* U */
        {0x11,0x11,0x11,0x11,0x11,0x0A,0x04}, /* V */
        {0x11,0x11,0x11,0x15,0x15,0x1B,0x11}, /* W */
        {0x11,0x11,0x0A,0x04,0x0A,0x11,0x11}, /* X */
        {0x11,0x11,0x0A,0x04,0x04,0x04,0x04}, /* Y */
        {0x1F,0x01,0x02,0x04,0x08,0x10,0x1F}, /* Z */
    };
    const uint8_t *src = g_space;
    if (ch >= '0' && ch <= '9') src = g_digits[ch - '0'];
    else if (ch >= 'A' && ch <= 'Z') src = g_alpha[ch - 'A'];
    else if (ch == '%') src = g_pct;
    else if (ch == '.') src = g_dot;
    else if (ch == ':') src = g_colon;
    else if (ch == '-') src = g_dash;
    else if (ch == '/') src = g_slash;
    else if (ch == '_') src = g_under;
    else if (ch == '(') src = g_lpar;
    else if (ch == ')') src = g_rpar;
    else if (ch == '[') src = g_lbrk;
    else if (ch == ']') src = g_rbrk;
    else if (ch == ',') src = g_comma;
    else if (ch == '#') src = g_hash;
    else if (ch == '=') src = g_eq;
    else if (ch == '+') src = g_plus;
    else if (ch == '|') src = g_pipe;
    else if (ch == '*') src = g_star;
    memcpy(out, src, 7);
}

static void osd_draw_text_yuv(
    uint8_t *y_buf, uint32_t y_stride,
    uint8_t *uv_buf, uint32_t uv_stride,
    int w, int h, int is_nv12, int x, int y, const char *str, int scale, yuv_color_t c,
    int draw_bg, yuv_color_t bg, int pad_x, int pad_y, int min_w
) {
    if (!str || !str[0]) return;
    if (scale < 1) scale = 1;
    if (scale > 10) scale = 10;
    if (pad_x < 0) pad_x = 0;
    if (pad_y < 0) pad_y = 0;
    if (x < 0) x = 0;
    if (y < 0) y = 0;
    int len = (int)strlen(str);
    if (draw_bg) {
        int text_w = len * 6 * scale - scale;
        if (text_w < 0) text_w = 0;
        int bg_w = text_w + pad_x * 2;
        if (min_w > bg_w) bg_w = min_w;
        int bg_h = 7 * scale + pad_y * 2;
        if (bg_w > 0 && bg_h > 0) {
            osd_fill_rect_fast(y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12, x, y, x + bg_w - 1, y + bg_h - 1, bg);
        }
    }
    int cx = x + pad_x;
    int cy = y + pad_y;
    for (int i = 0; i < len; i++) {
        uint8_t rows[7];
        osd_glyph_5x7(str[i], rows);
        for (int r = 0; r < 7; r++) {
            for (int col = 0; col < 5; col++) {
                if (rows[r] & (1U << (4 - col))) {
                    osd_fill_rect_fast(
                        y_buf, y_stride, uv_buf, uv_stride, w, h, is_nv12,
                        cx + col * scale, cy + r * scale,
                        cx + (col + 1) * scale - 1, cy + (r + 1) * scale - 1, c
                    );
                }
            }
        }
        cx += 6 * scale;
    }
}

static void osd_eval_rules(const osd_rect_t *det, yuv_color_t *out_box, yuv_color_t *out_txt, yuv_color_t *out_bg) {
    yuv_color_t box_c = { ${boxColorYuv.y}, ${boxColorYuv.u}, ${boxColorYuv.v} };
    yuv_color_t txt_c = { ${boxColorYuv.y}, ${boxColorYuv.u}, ${boxColorYuv.v} };
    yuv_color_t bg_c = { ${boxLabelBgYuv.y}, ${boxLabelBgYuv.u}, ${boxLabelBgYuv.v} };
    int matched = 0;
    (void)det; (void)matched;
${ruleSnippets.join('\n')}
    *out_box = box_c;
    *out_txt = txt_c;
    *out_bg = bg_c;
}

static void osd_apply_boxes_nv21(VIDEO_FRAME_INFO_S *vf) {
    if (!vf || !g_osd_enabled) return;
    PIXEL_FORMAT_E fmt = vf->stVFrame.enPixelFormat;
    if (fmt != PIXEL_FORMAT_NV21 && fmt != PIXEL_FORMAT_NV12) return;

    osd_rect_t local_rects[OSD_MAX_RECTS];
    int count = 0;
    struct timespec now, ts;
    clock_gettime(CLOCK_MONOTONIC, &now);

    pthread_mutex_lock(&g_osd_boxes_lock);
    count = g_osd_box_count;
    ts = g_osd_boxes_ts;
    for (int i = 0; i < count; i++) local_rects[i] = g_osd_boxes[i];
    pthread_mutex_unlock(&g_osd_boxes_lock);

    int64_t age_ms = (int64_t)(now.tv_sec - ts.tv_sec) * 1000LL +
                     (int64_t)(now.tv_nsec - ts.tv_nsec) / 1000000LL;
    if (age_ms > 1000) count = 0;

    int show_bbox = g_osd_show_bbox;
    int show_labels = g_osd_show_labels;
    int show_hud = g_osd_show_hud;
    if (!show_bbox && !show_hud && ${staticLayers.length === 0 ? '1' : '0'}) return;

    int w = (int)vf->stVFrame.u32Width;
    int h = (int)vf->stVFrame.u32Height;
    uint64_t phy_y = vf->stVFrame.u64PhyAddr[0];
    uint32_t len_y = vf->stVFrame.u32Length[0];
    uint32_t stride_y = vf->stVFrame.u32Stride[0];
    uint64_t phy_uv = vf->stVFrame.u64PhyAddr[1];
    uint32_t len_uv = vf->stVFrame.u32Length[1];
    uint32_t stride_uv = vf->stVFrame.u32Stride[1];
    if (phy_y == 0 || len_y == 0 || stride_y == 0 || w <= 0 || h <= 0) return;
    if ((size_t)len_y < (size_t)stride_y * (size_t)h) return;

    uint8_t *y_buf = (uint8_t *)CVI_SYS_Mmap(phy_y, len_y);
    if (!y_buf || y_buf == (uint8_t *)-1) return;

    uint8_t *uv_buf = NULL;
    int uv_mapped = 0;
    if (phy_uv != 0 && len_uv > 0 && stride_uv > 0 && (size_t)len_uv >= (size_t)stride_uv * (size_t)(h / 2)) {
        uint8_t *m = (uint8_t *)CVI_SYS_Mmap(phy_uv, len_uv);
        if (m && m != (uint8_t *)-1) { uv_buf = m; uv_mapped = 1; }
    }

    int is_nv12 = (fmt == PIXEL_FORMAT_NV12) ? 1 : 0;

    if (show_bbox) {
        for (int i = 0; i < count; i++) {
            yuv_color_t box_c, txt_c, lbl_bg;
            osd_eval_rules(&local_rects[i], &box_c, &txt_c, &lbl_bg);
            osd_draw_box_style(
                y_buf, stride_y, uv_buf, stride_uv, w, h, is_nv12,
                local_rects[i].x1, local_rects[i].y1, local_rects[i].x2, local_rects[i].y2,
                ${boxThick}, ${boxStyleCode}, box_c
            );
            if (show_labels && ${boxShowLabel}) {
                char lbuf[96];
                ${boxLabelSnprintf}
                int tx = local_rects[i].x1 + ${boxLabelOffsetX};
                int lbl_h = 7 * ${boxFontScale} + ${boxLabelPadY * 2};
                int ty = local_rects[i].y1 - lbl_h - 4 + ${boxLabelOffsetY};
                if (ty < 4) ty = local_rects[i].y1 + 6;
                int min_w = ${boxLabelMatchWidth} ? (local_rects[i].x2 - local_rects[i].x1) : 0;
                osd_draw_text_yuv(y_buf, stride_y, uv_buf, stride_uv, w, h, is_nv12, tx, ty, lbuf, ${boxFontScale}, txt_c, ${boxShowLabelBg}, lbl_bg, ${boxLabelPadX}, ${boxLabelPadY}, min_w);
            }
${
  kpLayer
    ? `            if (local_rects[i].kp_count > 0) {
                yuv_color_t kpc = { ${kpColorYuv.y}, ${kpColorYuv.u}, ${kpColorYuv.v} };
                for (int k = 0; k < local_rects[i].kp_count && k < OSD_MAX_KPS; k++) {
                    osd_draw_filled_circle_yuv(y_buf, stride_y, uv_buf, stride_uv, w, h, is_nv12,
                                               local_rects[i].kp_x[k], local_rects[i].kp_y[k], ${kpRadius}, kpc);
                }
            }`
    : ''
}
        }
    }

${staticDrawCalls.join('\n')}

    if (show_hud && ${fpsVisible}) {
        char hbuf[64];
        snprintf(hbuf, sizeof(hbuf), "FPS:%d DET:%d INF:%dms", (int)g_measured_fps, count, (int)g_last_infer_ms);
        yuv_color_t hc = { ${fpsLayerExists ? `${fpsColorYuv.y}, ${fpsColorYuv.u}, ${fpsColorYuv.v}` : '235, 128, 128'} };
        yuv_color_t hbg = { ${fpsBgYuv.y}, ${fpsBgYuv.u}, ${fpsBgYuv.v} };
        int hlen = (int)strlen(hbuf);
        int hw = hlen * 6 * ${fpsScale} - ${fpsScale} + ${fpsPadX * 2};
        int hh = 7 * ${fpsScale} + ${fpsPadY * 2};
        (void)hw; (void)hh;
        ${fpsCoordCode}
        if (hx < 0) hx = 0;
        if (hy < 0) hy = 0;
        osd_draw_text_yuv(y_buf, stride_y, uv_buf, stride_uv, w, h, is_nv12, hx, hy, hbuf, ${fpsScale}, hc, ${fpsShowBg}, hbg, ${fpsPadX}, ${fpsPadY}, 0);
    }

    if (!g_osd_nv21_ok_logged) {
        printf("[OK] Direct YUV OSD overlay active (%dx%d, strideY=%u, strideUV=%u, fmt=%d)\\n",
               w, h, stride_y, stride_uv, (int)fmt);
        g_osd_nv21_ok_logged = 1;
    }

    if (uv_mapped) CVI_SYS_Munmap(uv_buf, len_uv);
    CVI_SYS_Munmap(y_buf, len_y);
}`;
}

export function generateMqttClientC(): string {
  return `/* ── Zero-Dependency POSIX TCP MQTT 3.1.1 Client ──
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
    printf("[OK] MQTT connected to %s:%d (sub: duos/config/set)\\n", host, port);
    return fd;
}

static int parse_json_float(const char *json, const char *key, float *out) {
    char pat[48];
    snprintf(pat, sizeof(pat), "\\"%s\\"", key);
    const char *p = strstr(json, pat);
    if (!p) return 0;
    p = strchr(p + strlen(pat), ':');
    if (!p) return 0;
    *out = (float)strtod(p + 1, NULL);
    return 1;
}

static int parse_json_bool(const char *json, const char *key, int *out) {
    char pat[48];
    snprintf(pat, sizeof(pat), "\\"%s\\"", key);
    const char *p = strstr(json, pat);
    if (!p) return 0;
    p = strchr(p + strlen(pat), ':');
    if (!p) return 0;
    p++;
    while (*p == ' ' || *p == '\\t') p++;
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
    if (strstr(json, "\\"osd_mode\\":\\"mqtt_only\\"") || strstr(json, "\\"osd_mode\\": \\"mqtt_only\\"")) {
        g_osd_enabled = 0;
    } else if (strstr(json, "\\"osd_mode\\":\\"direct_yuv\\"") || strstr(json, "\\"osd_mode\\": \\"direct_yuv\\"")) {
        g_osd_enabled = 1;
    }
    if (parse_json_bool(json, "show_bbox", &bv)) g_osd_show_bbox = bv;
    if (parse_json_bool(json, "show_labels", &bv)) g_osd_show_labels = bv;
    if (parse_json_bool(json, "show_hud", &bv)) g_osd_show_hud = bv;
    if (ai_changed) {
        g_ai_params_dirty = 1;
    }
    printf("[MQTT] Applied live config: conf=%.2f iou=%.2f osd=%d bbox=%d hud=%d\\n",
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
                rx[n] = '\\0';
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
                "{\\"cpu_pct\\":%.1f,\\"tpu_pct\\":%d,\\"freertos_pct\\":%d,\\"mailbox_ok\\":%s,"
                "\\"mem_used_mb\\":%d,\\"mem_total_mb\\":%d,\\"temp_c\\":%.1f,\\"uptime_s\\":%d,"
                "\\"load_1m\\":%.2f,\\"fps\\":%d,\\"infer_ms\\":%d,\\"det_count\\":%d,"
                "\\"conf\\":%.2f,\\"iou\\":%.2f,\\"osd_mode\\":\\"%s\\",\\"show_bbox\\":%s,"
                "\\"show_hud\\":%s,\\"pid\\":%d,\\"app_running\\":true}",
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
}`;
}
