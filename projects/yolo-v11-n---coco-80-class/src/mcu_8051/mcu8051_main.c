/*
 * DuoS Vision Studio — Generated SG2000 DW8051 RTC/PWR Firmware
 * Target   : Internal 8051 subsystem (native PWR pins J4-47..J4-50 only)
 * Mode     : HEARTBEAT | Language: C
 * Wake Pin : J4-47 (PWR_GPIO_0..3 / MCU_I2C / PWR_UART0)
 * Compiler : sdcc -mmcs51 mcu8051_main.c
 */

#include <stdint.h>
/* USER CODE BEGIN INCLUDES */
/* USER CODE END INCLUDES */

#define LOOP_HZ     2
#define IPC_CMD_ID  0x01
#define MCU_MODE    "HEARTBEAT"
#define WAKE_PIN    "J4-47"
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
        uint16_t target_id; /* Tracked class ID */
        uint16_t x_center; /* Normalized X (0..1000) */
        uint16_t y_center; /* Normalized Y (0..1000) */
        uint8_t confidence; /* Score percentage */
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
        heartbeat ^= 0x01;
        if (heartbeat) P1 |= 0x01;
        else P1 &= (uint8_t)~0x01;
        /* USER CODE BEGIN LOOP */
        /* USER CODE END LOOP */
        delay_ms(1000 / LOOP_HZ);
    }
}
