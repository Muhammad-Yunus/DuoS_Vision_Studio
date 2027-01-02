/*
 * DuoS Vision Studio — Generated Little Core FreeRTOS Application
 * Target      : Milk-V Duo S (SG2000, RISC-V C906 @ 700MHz FreeRTOS)
 * Toolchain   : riscv64-unknown-elf-gcc
 * Tasks       : 0 | Mutexes: 0 | Semaphores: 0 | Queues: 0 | Timers: 0 | ISRs: 0
 * Peripherals : None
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

#define IPC_CMD_ID          0x01
#define TASK_PRIORITY       (3)
#define TASK_STACK_WORDS    (1024)
#define TASK_PERIOD_MS      (20)
#define QUEUE_DEPTH         (8)
#define PWM_FREQ_HZ         (50)
#define PWM_DUTY_PERMILLE   (75)
#define PWM_POLARITY        "NORMAL"
#define PWM_PIN_FUNC        "PWM_4"
/* USER CODE BEGIN DEFINES */
/* USER CODE END DEFINES */

/* Matches Big Core mailbox_ipc structFields layout */
typedef union {
    struct __attribute__((packed)) {
        uint8_t class_id; /* Detected class ID */
        uint8_t x_norm; /* Normalized X (0..255) */
        uint8_t y_norm; /* Normalized Y (0..255) */
        uint8_t conf_pct; /* Confidence (0..100) */
    } fields;
    uint32_t raw;
} target_msg_t;

static QueueHandle_t g_ipc_queue = NULL;




/* USER CODE BEGIN GLOBALS */
/* USER CODE END GLOBALS */

void mailbox_rx_isr(uint8_t cmd_id, uint32_t param) {
    if (cmd_id != IPC_CMD_ID || g_ipc_queue == NULL) return;
    target_msg_t msg;
    msg.raw = param;
    BaseType_t woken = pdFALSE;
    if (xQueueSendFromISR(g_ipc_queue, &msg, &woken) == pdTRUE) {
        portYIELD_FROM_ISR(woken);
    }
}




int freertos_user_app_init(void) {
    g_ipc_queue = xQueueCreate(QUEUE_DEPTH, sizeof(target_msg_t));
    if (g_ipc_queue == NULL) {
        printf("[RTOS][ERROR] Failed to allocate IPC queue\n");
        return -1;
    }




    /* USER CODE BEGIN INIT */
    /* USER CODE END INIT */

    return 0;
}
