import { CustomPortSpec, IpcField } from './types.ts';

export interface CodeSnippetItem {
  id: string;
  title: string;
  category: string;
  description: string;
  code: string;
  tags?: string[];
}

export interface SnippetContext {
  scope: 'big_core' | 'little_core' | 'mcu_8051';
  language: 'c' | 'asm51';
  nodeKind?: 'task' | 'timer' | 'isr' | 'custom_fn' | 'mcu8051';
  structName: string;
  ipcFields: IpcField[];
  mtxHandle?: string;
  semHandle?: string;
  queHandle?: string;
  tmrHandle?: string;
  hasCounter?: boolean;
  hasClassLabels?: boolean;
  fnInputs?: CustomPortSpec[];
  fnOutputs?: CustomPortSpec[];
}

export function buildScopedSnippets(ctx: SnippetContext): CodeSnippetItem[] {
  const firstField = ctx.ipcFields[0]?.name ?? 'target_id';
  const scoreField = ctx.ipcFields.find((f) => /conf|score/i.test(f.name))?.name ?? ctx.ipcFields[ctx.ipcFields.length - 1]?.name ?? firstField;
  const mtx = ctx.mtxHandle ?? 'g_mtx_lock';
  const sem = ctx.semHandle ?? 'g_sem_evt';
  const que = ctx.queHandle ?? 'g_que_data';
  const tmr = ctx.tmrHandle ?? 'g_tmr_hb';

  if (ctx.scope === 'big_core') {
    const firstIn = ctx.fnInputs?.[0]?.name ?? 'value';
    const firstOut = ctx.fnOutputs?.[0]?.name ?? 'result';
    return [
      {
        id: 'bc-ipc-send',
        title: 'Send Mailbox IPC to Little Core',
        category: 'IPC Bridge',
        description: `Pack ${ctx.structName} fields and push via CMDQU mailbox (/dev/cvi-rtos-cmdqu).`,
        code: `${ctx.structName} msg;
msg.raw = 0U;
msg.fields.${firstField} = 1;
msg.fields.${scoreField} = 95;
if (send_mailbox_ipc(msg) != 0) {
    fprintf(stderr, "[CUSTOM] Mailbox send failed (cmd=0x%02X)\\n", IPC_CMD_ID);
}`,
      },
      {
        id: 'bc-counter-threshold',
        title: 'Check Line & Zone Counter Threshold',
        category: 'Vision & Counting',
        description: 'Read live IN/OUT/ZONE globals and trigger an action when limit exceeded.',
        code: `${
          ctx.hasCounter
            ? `uint32_t total_cross = g_line_in_count + g_line_out_count;
if (g_zone_count >= 3U || total_cross >= 100U) {
    printf("[ALERT] zone=%u in=%u out=%u\\n",
           g_zone_count, g_line_in_count, g_line_out_count);
    ${ctx.structName} msg;
    msg.raw = 0U;
    msg.fields.${firstField} = (uint16_t)g_zone_count;
    send_mailbox_ipc(msg);
}`
            : `/* Add an Object Counter node to expose g_line_in_count / g_zone_count */
printf("[CUSTOM] Counter globals require an Object Counter node on canvas\\n");`
        }`,
      },
      {
        id: 'bc-resolve-label',
        title: 'Resolve Class ID to Label String',
        category: 'Vision & Counting',
        description: 'Uses the exact 4-arg resolve_class_label() generated in main.c.',
        code: `char lbl[64];
int cls_id = 0;
resolve_class_label(cls_id, NULL, lbl, sizeof(lbl));
printf("[CUSTOM] cls=%d -> %s\\n", cls_id, lbl);`,
      },
      {
        id: 'bc-output-flag',
        title: 'Threshold Filter & Output Pointer',
        category: 'Data & DSP',
        description: `Compare input "${firstIn}" against threshold and write output pointer "*${firstOut}".`,
        code: `if (${firstOut} == NULL) return;
if (${firstIn} >= 50) {
    *${firstOut} = 1;
} else {
    *${firstOut} = 0;
}`,
      },
      {
        id: 'bc-debounce',
        title: 'Debounce / N-Frame Hold Filter',
        category: 'Data & DSP',
        description: 'Require N consecutive active frames before raising an event.',
        code: `static uint32_t s_streak = 0U;
const uint32_t k_required_frames = 5U;
int active = (${firstIn} > 0);
if (active) {
    if (s_streak < k_required_frames) s_streak++;
} else {
    s_streak = 0U;
}
if (s_streak == k_required_frames) {
    printf("[CUSTOM] Debounced event confirmed!\\n");
}`,
      },
      {
        id: 'bc-ema',
        title: 'EMA Moving-Average Smoothing',
        category: 'Data & DSP',
        description: 'Smooth noisy sensor/score values with exponential moving average.',
        code: `static float s_ema = 0.0f;
const float alpha = 0.2f; /* 0.05 = slow, 0.5 = fast */
s_ema = alpha * (float)(${firstIn}) + (1.0f - alpha) * s_ema;
printf("[CUSTOM] smoothed=%.2f\\n", s_ema);`,
      },
      {
        id: 'bc-clamp-map',
        title: 'Clamp & Map Numeric Range',
        category: 'Data & DSP',
        description: 'Convert pixel/sensor value (0..1000) into servo angle or PWM range.',
        code: `int32_t v = (int32_t)(${firstIn});
if (v < 0) v = 0;
if (v > 1000) v = 1000;
int32_t out_mapped = 500 + (v * 2000) / 1000; /* 500..2500 us */
printf("[CUSTOM] mapped=%d\\n", out_mapped);`,
      },
      {
        id: 'bc-bbox-area',
        title: 'Bounding Box Area & Aspect Ratio',
        category: 'Vision & Counting',
        description: 'Reject tiny false-positive boxes before triggering actuators.',
        code: `float bx = 0.1f, by = 0.2f, bw = 0.3f, bh = 0.4f;
float area = bw * bh;
float ratio = (bh > 1e-4f) ? (bw / bh) : 0.0f;
if (area >= 0.02f && ratio >= 0.25f && ratio <= 3.5f) {
    printf("[CUSTOM] valid bbox area=%.3f ratio=%.2f (cx=%.2f, cy=%.2f)\\n",
           area, ratio, bx + bw * 0.5f, by + bh * 0.5f);
}`,
      },
      {
        id: 'bc-sysfs-gpio',
        title: 'Toggle Linux Sysfs GPIO (Big Core)',
        category: 'Hardware I/O',
        description: 'Write 0/1 to an exported Linux GPIO value file on Big Core.',
        code: `static int s_led = 0;
s_led ^= 1;
FILE *fp = fopen("/sys/class/gpio/gpio432/value", "w");
if (fp) {
    fputc(s_led ? '1' : '0', fp);
    fclose(fp);
} else {
    fprintf(stderr, "[CUSTOM] GPIO sysfs open failed\\n");
}`,
      },
      {
        id: 'bc-json-log',
        title: 'Format Structured JSON Event',
        category: 'Telemetry',
        description: 'Print a valid JSON object ready for stdout/MQTT/log parsing.',
        code: `char buf[160];
snprintf(buf, sizeof(buf),
         "{\\"cmd\\":\\"0x%02X\\",\\"val\\":%d,\\"max_det\\":%d}",
         IPC_CMD_ID, (int)(${firstIn}), NMS_MAX_DETECTIONS);
printf("%s\\n", buf);`,
      },
    ];
  }

  if (ctx.scope === 'little_core') {
    const snippets: CodeSnippetItem[] = [
      {
        id: 'rtos-toggle-led',
        title: 'Toggle LED / Heartbeat Counter',
        category: 'GPIO & Basic',
        description: 'Periodic state toggle with serial log inside a FreeRTOS task or timer.',
        code: `static uint8_t s_led = 0U;
static uint32_t s_ticks = 0U;
s_led ^= 1U;
s_ticks++;
/* Replace with SG2000 GPIO mmio/driver call for your assigned pin */
if ((s_ticks % 10U) == 0U) {
    printf("[RTOS] LED=%u ticks=%lu\\n", (unsigned)s_led, (unsigned long)s_ticks);
}`,
      },
      {
        id: 'rtos-ipc-react',
        title: 'Read Mailbox IPC Message',
        category: 'IPC Bridge',
        description: `React when Big Core sends a ${ctx.structName} packet over CMDQU.`,
        code: `if (has_ipc_msg) {
    printf("[RTOS] IPC cmd=0x%02X %s=%u %s=%u\\n",
           IPC_CMD_ID,
           "${firstField}", (unsigned)rx_msg.fields.${firstField},
           "${scoreField}", (unsigned)rx_msg.fields.${scoreField});
    if (rx_msg.fields.${scoreField} >= 60U) {
        /* Trigger actuator / semaphore / PWM update here */
    }
}`,
      },
      {
        id: 'rtos-mutex',
        title: 'Mutex Lock / Critical Section',
        category: 'Sync Primitives',
        description: `Protect shared I2C/SPI/UART bus using ${mtx}.`,
        code: `if (${mtx} != NULL && xSemaphoreTake(${mtx}, pdMS_TO_TICKS(50)) == pdTRUE) {
    /* Critical section: safe access to shared peripheral/buffer */
    xSemaphoreGive(${mtx});
} else {
    printf("[RTOS][WARN] Mutex timeout: ${mtx}\\n");
}`,
      },
      {
        id: 'rtos-sem-wait',
        title: 'Wait on Binary Semaphore (Task)',
        category: 'Sync Primitives',
        description: `Block task until an ISR or producer signals ${sem}.`,
        code: `if (${sem} != NULL && xSemaphoreTake(${sem}, pdMS_TO_TICKS(TASK_PERIOD_MS)) == pdTRUE) {
    printf("[RTOS] Semaphore signaled: ${sem}\\n");
    /* Handle deferred event here */
}`,
      },
      {
        id: 'rtos-sem-give',
        title: 'Signal Counting/Binary Semaphore (Task)',
        category: 'Sync Primitives',
        description: `Wake consumer task by releasing ${sem}.`,
        code: `if (${sem} != NULL) {
    if (xSemaphoreGive(${sem}) != pdTRUE) {
        printf("[RTOS][WARN] Semaphore full/unavailable: ${sem}\\n");
    }
}`,
      },
      {
        id: 'rtos-queue-send',
        title: 'Send Item to FreeRTOS Queue',
        category: 'Queue',
        description: `Push a uint32_t event code into ${que} without blocking.`,
        code: `uint32_t evt_code = has_ipc_msg ? (uint32_t)rx_msg.fields.${firstField} : 0U;
if (${que} != NULL && xQueueSend(${que}, &evt_code, 0) != pdTRUE) {
    printf("[RTOS][WARN] Queue full: ${que}\\n");
}`,
      },
      {
        id: 'rtos-queue-recv',
        title: 'Receive Item from FreeRTOS Queue',
        category: 'Queue',
        description: `Pop next queued item from ${que} with timeout.`,
        code: `uint32_t rx_item = 0U;
if (${que} != NULL && xQueueReceive(${que}, &rx_item, pdMS_TO_TICKS(20)) == pdTRUE) {
    printf("[RTOS] Queue RX=%lu\\n", (unsigned long)rx_item);
}`,
      },
      {
        id: 'rtos-isr-sem',
        title: 'ISR: Defer Event via Semaphore',
        category: 'ISR (*FromISR)',
        description: `Fast interrupt handler signaling ${sem} and yielding if higher-priority task wakes.`,
        code: `BaseType_t woken = pdFALSE;
if (${sem} != NULL) {
    xSemaphoreGiveFromISR(${sem}, &woken);
}
portYIELD_FROM_ISR(woken);`,
      },
      {
        id: 'rtos-isr-queue',
        title: 'ISR: Push Event Code to Queue',
        category: 'ISR (*FromISR)',
        description: `ISR-safe enqueue into ${que} using xQueueSendFromISR().`,
        code: `BaseType_t woken = pdFALSE;
uint32_t irq_evt = 1U;
if (${que} != NULL) {
    xQueueSendFromISR(${que}, &irq_evt, &woken);
}
portYIELD_FROM_ISR(woken);`,
      },
      {
        id: 'rtos-timer-cb',
        title: 'Soft Timer Callback (Non-blocking)',
        category: 'Software Timer',
        description: 'Fast periodic timer callback — never call vTaskDelay() inside a timer!',
        code: `static uint32_t s_beats = 0U;
s_beats++;
if (${sem} != NULL) {
    xSemaphoreGive(${sem});
}
(void)s_beats;`,
      },
      {
        id: 'rtos-timer-reset',
        title: 'Start / Reset Software Timer',
        category: 'Software Timer',
        description: `Reset one-shot watchdog or periodic timer ${tmr} from a task.`,
        code: `if (${tmr} != NULL) {
    xTimerReset(${tmr}, pdMS_TO_TICKS(10));
}`,
      },
      {
        id: 'rtos-pwm-calc',
        title: 'Compute PWM Duty / Servo Pulse',
        category: 'Peripherals',
        description: 'Derive safe PWM duty (0..1000 permille) from mailbox X coordinate.',
        code: `int32_t duty_pm = PWM_DUTY_PERMILLE;
if (has_ipc_msg) {
    int32_t x = (int32_t)rx_msg.fields.${firstField};
    if (x < 0) x = 0;
    if (x > 1000) x = 1000;
    /* Map 0..1000 -> 50..100 permille (1ms..2ms @ 50Hz servo) */
    duty_pm = 50 + (x * 50) / 1000;
}
(void)duty_pm;`,
      },
      {
        id: 'rtos-debounce',
        title: 'Button Debounce Counter (Task)',
        category: 'GPIO & Basic',
        description: 'Software debounce across consecutive task ticks (no busy-wait).',
        code: `static uint8_t s_stable = 0U;
static uint8_t s_cnt = 0U;
uint8_t raw_btn = 0U; /* replace with actual GPIO read */
if (raw_btn != s_stable) {
    if (++s_cnt >= 3U) {
        s_stable = raw_btn;
        s_cnt = 0U;
        if (s_stable && ${sem} != NULL) xSemaphoreGive(${sem});
    }
} else {
    s_cnt = 0U;
}`,
      },
      {
        id: 'rtos-tick-rate',
        title: 'Rate-Limit Log with Tick Count',
        category: 'Timing',
        description: 'Print status once per second without blocking the fast control loop.',
        code: `static TickType_t s_last_log = 0;
TickType_t now = xTaskGetTickCount();
if ((now - s_last_log) >= pdMS_TO_TICKS(1000)) {
    s_last_log = now;
    printf("[RTOS] alive tick=%lu prio=%d period=%dms\\n",
           (unsigned long)now, TASK_PRIORITY, TASK_PERIOD_MS);
}`,
      },
    ];
    if (ctx.nodeKind === 'isr') {
      return [...snippets.filter((s) => s.category.includes('ISR')), ...snippets.filter((s) => !s.category.includes('ISR'))];
    }
    if (ctx.nodeKind === 'timer') {
      return [...snippets.filter((s) => s.category.includes('Timer')), ...snippets.filter((s) => !s.category.includes('Timer'))];
    }
    return snippets;
  }

  // 8051 scope — ASM51 vs SDCC C
  if (ctx.language === 'asm51') {
    return [
      {
        id: 'asm-toggle-led',
        title: 'Toggle PWR LED (P1.0 / J4-47)',
        category: 'GPIO (PWR)',
        description: 'Atomic single-bit complement on Port 1 bit 0.',
        code: `; Toggle PWR_GPIO_0 (J4-47)
CPL P1.0
NOP`,
      },
      {
        id: 'asm-set-clr',
        title: 'Set / Clear PWR Pin High-Low',
        category: 'GPIO (PWR)',
        description: 'Explicitly drive P1.0 high or low using SETB / CLR.',
        code: `SETB P1.0   ; Drive PWR_GPIO_0 HIGH
NOP
NOP
CLR  P1.0   ; Drive PWR_GPIO_0 LOW`,
      },
      {
        id: 'asm-poll-btn',
        title: 'Poll Button (P1.1) & Drive LED (P1.0)',
        category: 'GPIO (PWR)',
        description: 'Read active-low button on J4-48 and mirror to LED on J4-47.',
        code: `JB   P1.1, BTN_RELEASED
SETB P1.0   ; Pressed (active low) -> LED ON
SJMP BTN_DONE
BTN_RELEASED:
CLR  P1.0   ; Released -> LED OFF
BTN_DONE:
NOP`,
      },
      {
        id: 'asm-delay-loop',
        title: 'Nested Software Delay Loop',
        category: 'Timing',
        description: 'Busy-wait loop using R2 and R3 registers with DJNZ.',
        code: `MOV  R2, #0x40
DLY_OUTER:
MOV  R3, #0xFF
DLY_INNER:
DJNZ R3, DLY_INNER
DJNZ R2, DLY_OUTER`,
      },
      {
        id: 'asm-port-mask',
        title: 'Read-Modify-Write Port Mask (P1)',
        category: 'GPIO (PWR)',
        description: 'Safely toggle lower 4 PWR bits without disturbing upper nibble.',
        code: `MOV  A, P1
XRL  A, #0x0F   ; Toggle bits 0..3
ORL  A, #0x01   ; Force bit 0 HIGH
ANL  A, #0xF7   ; Force bit 3 LOW
MOV  P1, A`,
      },
      {
        id: 'asm-shift-pattern',
        title: '4-Bit Rotating LED Pattern',
        category: 'GPIO (PWR)',
        description: 'Rotate accumulator left to walk a 1 across P1.0..P1.3.',
        code: `MOV  A, P1
ANL  A, #0x0F
JNZ  SHIFT_OK
MOV  A, #0x01
SHIFT_OK:
RL   A
ANL  A, #0x0F
MOV  P1, A`,
      },
      {
        id: 'asm-cjne',
        title: 'Counter Compare & Branch (CJNE)',
        category: 'Control Flow',
        description: 'Count 10 ticks in R4 then toggle P1.0.',
        code: `INC  R4
CJNE R4, #10, SKIP_TOGGLE
MOV  R4, #0
CPL  P1.0
SKIP_TOGGLE:
NOP`,
      },
      {
        id: 'asm-timer0-init',
        title: 'Configure Timer 0 (Mode 1, 16-bit)',
        category: 'Timer & IRQ',
        description: 'Initialize TMOD/TH0/TL0 and start Timer 0 (TR0).',
        code: `ANL  TMOD, #0xF0
ORL  TMOD, #0x01   ; Timer 0 Mode 1 (16-bit)
MOV  TH0, #0xFC    ; Preload high byte
MOV  TL0, #0x18    ; Preload low byte
SETB TCON.4        ; Start TR0`,
      },
      {
        id: 'asm-irq-enable',
        title: 'Enable External Interrupt 0 (INT0)',
        category: 'Timer & IRQ',
        description: 'Configure falling-edge INT0 and enable EX0 + global EA.',
        code: `SETB TCON.0   ; IT0 = 1 (falling edge)
SETB IE.0     ; EX0 = 1
SETB IE.7     ; EA  = 1 (global enable)`,
      },
      {
        id: 'asm-uart-tx',
        title: 'Send Byte on PWR_UART0 (SBUF)',
        category: 'UART',
        description: 'Transmit ASCII "A" (0x41) and poll TI flag.',
        code: `MOV  SBUF, #0x41   ; Load 'A'
WAIT_TI:
JNB  SCON.1, WAIT_TI
CLR  SCON.1        ; Clear TI flag`,
      },
    ];
  }

  // 8051 SDCC C
  return [
    {
      id: 'c51-toggle-led',
      title: 'Toggle PWR LED (P1.0 / J4-47)',
      category: 'GPIO (PWR)',
      description: 'Clean heartbeat toggle on native SG2000 PWR_GPIO_0.',
      code: `heartbeat ^= 0x01U;
if (heartbeat) {
    P1 |= 0x01U;
} else {
    P1 &= (uint8_t)~0x01U;
}`,
    },
    {
      id: 'c51-multi-pin',
      title: '4-Pin PWR Walking Pattern (J4-47..50)',
      category: 'GPIO (PWR)',
      description: 'Shift an active output bit across PWR_GPIO_0..3.',
      code: `static uint8_t mask = 0x01U;
P1 = (uint8_t)((P1 & 0xF0U) | mask);
mask <<= 1;
if (mask > 0x08U) {
    mask = 0x01U;
}`,
    },
    {
      id: 'c51-poll-btn',
      title: 'Poll Wake Button (P1.1) + Debounce',
      category: 'GPIO (PWR)',
      description: 'Read active-low input on J4-48 with software debounce.',
      code: `static uint8_t btn_prev = 1U;
uint8_t btn_now = (P1 & 0x02U) ? 1U : 0U;
if (btn_now == 0U && btn_prev == 1U) {
    delay_ms(15);
    if ((P1 & 0x02U) == 0U) {
        P1 ^= 0x01U; /* Toggle LED on press */
    }
}
btn_prev = btn_now;`,
    },
    {
      id: 'c51-ipc-rx',
      title: 'React to Mailbox IPC from Big Core',
      category: 'IPC Bridge',
      description: `Check ipc_rx_flag and read ipc_rx_data.${firstField}.`,
      code: `if (ipc_rx_flag) {
    ipc_rx_flag = 0U;
    if (ipc_rx_data.${scoreField} >= 60U) {
        P1 |= 0x01U;
    } else {
        P1 &= (uint8_t)~0x01U;
    }
}`,
    },
    {
      id: 'c51-soft-pwm',
      title: 'Software PWM on PWR_GPIO_0',
      category: 'Timing',
      description: 'Simple 10-step software PWM duty cycle for status LED dimming.',
      code: `static uint8_t phase = 0U;
const uint8_t duty = 3U; /* 0..10 (30%) */
if (phase < duty) {
    P1 |= 0x01U;
} else {
    P1 &= (uint8_t)~0x01U;
}
phase = (uint8_t)((phase + 1U) % 10U);`,
    },
    {
      id: 'c51-timer0',
      title: 'Timer 0 16-Bit Overflow Check',
      category: 'Timer & IRQ',
      description: 'Initialize Mode 1 Timer 0 once and react to TF0 overflow.',
      code: `static uint8_t tmr_ready = 0U;
if (!tmr_ready) {
    TMOD = (uint8_t)((TMOD & 0xF0U) | 0x01U);
    TH0 = 0xFCU;
    TL0 = 0x18U;
    TCON |= 0x10U; /* TR0 = 1 */
    tmr_ready = 1U;
}
if (TCON & 0x20U) { /* TF0 overflow */
    TCON &= (uint8_t)~0x20U;
    TH0 = 0xFCU;
    TL0 = 0x18U;
    P1 ^= 0x01U;
}`,
    },
    {
      id: 'c51-uart-tx',
      title: 'Send Byte on PWR_UART0 (SBUF)',
      category: 'UART',
      description: 'Transmit a heartbeat character over PWR_UART0 when TI is ready.',
      code: `static uint8_t tx_div = 0U;
if (++tx_div >= 10U) {
    tx_div = 0U;
    SBUF = 'H';
    while ((SCON & 0x02U) == 0U) { /* wait TI */ }
    SCON &= (uint8_t)~0x02U;
}`,
    },
    {
      id: 'c51-irq-setup',
      title: 'Enable INT0 Falling-Edge Interrupt',
      category: 'Timer & IRQ',
      description: 'Arm global EA and EX0 using IE/TCON SFR registers.',
      code: `static uint8_t irq_init = 0U;
if (!irq_init) {
    TCON |= 0x01U; /* IT0 = falling edge */
    IE   |= 0x81U; /* EA=1, EX0=1 */
    irq_init = 1U;
}`,
    },
    {
      id: 'c51-wdt-counter',
      title: 'Safe-State Heartbeat Divider',
      category: 'Control Flow',
      description: 'Blink slowly at fixed divider rate relative to LOOP_HZ.',
      code: `static uint16_t div_cnt = 0U;
div_cnt++;
if (div_cnt >= (uint16_t)LOOP_HZ) {
    div_cnt = 0U;
    P1 ^= 0x01U;
}`,
    },
    {
      id: 'c51-inline-asm',
      title: 'Inline ASM51 Atomic Toggle in C',
      category: 'GPIO (PWR)',
      description: 'Embed SDCC __asm ... __endasm; directly inside C loop.',
      code: `__asm
    CPL P1.0
    NOP
__endasm;`,
    },
  ];
}
