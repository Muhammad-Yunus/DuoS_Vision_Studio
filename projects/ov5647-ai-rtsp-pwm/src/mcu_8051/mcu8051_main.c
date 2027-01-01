/*
 * DuoS Vision Studio — Generated SG2000 8051 MCU Firmware
 * Target   : Internal 8051 subsystem (low-power wake / auxiliary IO)
 * Mode     : HEARTBEAT
 * Wake Pin : J4-47
 * Compiler : sdcc -mmcs51 mcu8051_main.c
 */

#include <stdint.h>

#define LOOP_HZ     100
#define MCU_MODE    "HEARTBEAT"
#define WAKE_PIN    "J4-47"

__sfr __at(0x80) P0;
__sfr __at(0x90) P1;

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

    while (1) {
        heartbeat ^= 0x01;
        if (heartbeat) {
            P1 |= 0x01;
        } else {
            P1 &= (uint8_t)~0x01;
        }
        delay_ms(1000 / LOOP_HZ);
    }
}
