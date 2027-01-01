/*
 * DuoS Vision Studio — Generated Little Core FreeRTOS Application
 * Target      : Milk-V Duo S (SG2000, RISC-V C906 @ 700MHz FreeRTOS)
 * Toolchain   : riscv64-unknown-elf-gcc
 * Tasks       : 1 | Mutexes: 0 | Semaphores: 0 | Queues: 0 | Timers: 0 | ISRs: 0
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
        uint16_t target_id; /* Tracked class ID */
        uint16_t x_center; /* Normalized X (0..1000) */
        uint16_t y_center; /* Normalized Y (0..1000) */
        uint8_t confidence; /* Score percentage */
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



static void vTask_task_lc_0(void *pvParameters) {
    (void)pvParameters;
    target_msg_t rx_msg;
    TickType_t last_wake = xTaskGetTickCount();
    printf("[RTOS] %s started (prio=%d, period=%dms)\n", "Task_LC_0", 3, 20);

    for (;;) {
        bool has_ipc_msg = (xQueueReceive(g_ipc_queue, &rx_msg, 0) == pdTRUE);
        (void)has_ipc_msg;
        /* Runs inside vTask loop; rx_msg reflects Big Core mailbox_ipc struct fields. */
        if (has_ipc_msg) {
            /* Example: map normalized coordinate to PWM duty (5%..10%) */
            uint32_t duty_permille = 50U + ((uint32_t)rx_msg.fields.confidence * 50U) / 255U;
            (void)duty_permille;
        }
        /* USER CODE BEGIN LOOP_TASK_LC_0 */
        /* USER CODE END LOOP_TASK_LC_0 */
        vTaskDelayUntil(&last_wake, pdMS_TO_TICKS(20));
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
    if (xTaskCreate(vTask_task_lc_0, "Task_LC_0", 1024, NULL, 3, NULL) != pdPASS) return -1;
    return 0;
}
