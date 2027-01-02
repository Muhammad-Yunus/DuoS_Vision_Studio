#!/bin/sh
# Generated Milk-V Duo S (SG2000) Pinmux Setup Script
# Project: OV5647 AI + RTSP + FreeRTOS PWM
set -eu

command -v duo-pinmux >/dev/null 2>&1 || {
  echo "[ERROR] duo-pinmux utility not found on target board." >&2
  exit 1
}

echo "[INFO] Configuring J3/J4 pinmux via duo-pinmux..."
echo "[INFO] No external J3/J4 peripherals assigned."

echo "[OK] Pinmux configuration applied."
