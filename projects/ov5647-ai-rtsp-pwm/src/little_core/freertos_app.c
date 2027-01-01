/*
 * DuoS Vision Studio — Generated Little Core FreeRTOS Application
 * Target      : Milk-V Duo S (SG2000, RISC-V C906 @ 700MHz FreeRTOS)
 * Toolchain   : riscv64-unknown-elf-gcc
 * Peripherals : None
 */

#include <stdio.h>
#include <stdint.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include "cvi_mailbox.h"

#define IPC_CMD_ID          0x01
#define TASK_PRIORITY       (3)
#define TASK_STACK_WORDS    (1024)
#define TASK_PERIOD_MS      (20)
#define QUEUE_DEPTH         (8)
#define PWM_FREQ_HZ         (50)
#define PWM_DUTY_PERMILLE   (75)
#define PWM_POLARITY        "NORMAL"
#define PWM_PIN_FUNC        "PWM_4"

/* Matches Big Core 32-bit packed cmdqu_t.param_ptr bit layout */
typedef union {
    struct __attribute__((packed)) {
        uint8_t class_id;
        uint8_t x_norm;
        uint8_t y_norm;
        uint8_t conf_pct;
    } fields;
    uint32_t raw;
} target_msg_t;

static QueueHandle_t g_ipc_queue = NULL;

void mailbox_rx_isr(uint8_t cmd_id, uint32_t param) {
    if (cmd_id != IPC_CMD_ID || g_ipc_queue == NULL) return;
    target_msg_t msg;
    msg.raw = param;
    BaseType_t woken = pdFALSE;
    if (xQueueSendFromISR(g_ipc_queue, &msg, &woken) == pdTRUE) {
        portYIELD_FROM_ISR(woken);
    }
}

static void vVisionControlTask(void *pvParameters) {
    (void)pvParameters;
    target_msg_t rx_msg;
    TickType_t last_wake = xTaskGetTickCount();

    printf("[RTOS] %s started (prio=%d, period=%dms, queue=%d, pwm=%s @ %dHz duty=%d.%d%% pol=%s)\n",
           "Task_LC_0",
           TASK_PRIORITY, TASK_PERIOD_MS, QUEUE_DEPTH, PWM_PIN_FUNC, PWM_FREQ_HZ,
           PWM_DUTY_PERMILLE / 10, PWM_DUTY_PERMILLE % 10, PWM_POLARITY);

    for (;;) {
        if (xQueueReceive(g_ipc_queue, &rx_msg, pdMS_TO_TICKS(TASK_PERIOD_MS)) == pdTRUE) {
            /* Normalized coordinate 0..255 -> 5%..10% servo pulse width */
            uint32_t duty_permille = 50U + ((uint32_t)rx_msg.fields.x_norm * 50U) / 255U;
            (void)duty_permille;
        }
        vTaskDelayUntil(&last_wake, pdMS_TO_TICKS(TASK_PERIOD_MS));
    }
}

int freertos_user_app_init(void) {
    g_ipc_queue = xQueueCreate(QUEUE_DEPTH, sizeof(target_msg_t));
    if (g_ipc_queue == NULL) {
        printf("[RTOS][ERROR] Failed to allocate IPC queue\n");
        return -1;
    }
    BaseType_t ok = xTaskCreate(
        vVisionControlTask,
        "Task_LC_0",
        TASK_STACK_WORDS,
        NULL,
        TASK_PRIORITY,
        NULL
    );
    return (ok == pdPASS) ? 0 : -1;
}
