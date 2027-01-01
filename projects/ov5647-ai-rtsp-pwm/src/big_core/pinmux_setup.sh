#!/bin/sh
# Generated Milk-V Duo S (SG2000) Pinmux Setup Script
# Project: OV5647 AI + RTSP + FreeRTOS PWM
set -eu

command -v duo-pinmux >/dev/null 2>&1 || {
  echo "[ERROR] duo-pinmux utility not found on target board." >&2
  exit 1
}

echo "[INFO] Configuring J3/J4 pinmux via duo-pinmux..."
# PWM_0: freq=50Hz, duty=7.5%, polarity=NORMAL
echo "[PINMUX] PWM_0 -> J3-7 (GP2) = PWM_4"
duo-pinmux -w GP2/PWM_4

echo "[OK] Pinmux configuration applied."
