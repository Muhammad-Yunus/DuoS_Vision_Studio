# DuoS Vision Studio — Cross-Platform Toolchain Installer

Instalasi ini mendukung **Linux (native)** dan **Windows + WSL 2 (on-demand)**:

- **Linux**: Semua dependensi host, Express server, SQLite, cross-compiler RISC-V, SDCC, dan Milk-V Duo SDK V2 dipasang langsung secara native.
- **Windows**: Express, Node.js, SQLite, Vite, SSH/SCP, dan FFmpeg berjalan **langsung di Windows**. **Tidak ada background service/daemon di dalam WSL 2** — backend Express hanya memanggil compiler Linux lewat `wsl.exe -d <distro> -- <cmd>` tepat saat build/validasi dijalankan.

Kedua skrip bersifat **idempotent** (pakai yang sudah ada, hanya instal yang belum ada) dan menyimpan trace log lengkap di folder `./logs/`.

---

## Linux (Native)

```bash
chmod +x scripts/install-linux.sh

# Simulasi / cek tanpa mengubah sistem
./scripts/install-linux.sh --dry-run

# Instalasi penuh (otomatis melewati yang sudah ada)
./scripts/install-linux.sh --yes
# Instalasi/perbaikan TPU-MLIR 1.7 saja (cepat, tanpa clone/build ulang SDK)
./scripts/install-linux.sh --tpu-mlir-only --yes
```

Opsi:
- `--dry-run` — cetak rencana perintah tanpa mengubah sistem
- `--sdk-only` — hanya dependensi build & SDK (dipakai otomatis dari WSL 2)
- `--skip-sdk` — lewati clone `duo-buildroot-sdk-v2` & `host-tools` (tetap memasang `patchelf` & TPU-MLIR 1.7)
- `--skip-tpu-mlir` — lewati instalasi venv Python 3.10 `tpu_mlir==1.7` (`~/tpu_env`)
- `--tpu-mlir-only` — hanya pasang/verifikasi venv TPU-MLIR 1.7 (+ `patchelf` & `ca-certificates`)
- `--tpu-env-dir <path>` — lokasi venv TPU-MLIR (default: `~/tpu_env`)
- `--sdk-dir <path>` — lokasi instalasi SDK (default: `~/milkv-duo-sdk`)
- `--yes` — mode non-interaktif untuk package manager

Helper environment shell akan ditulis ke `scripts/duos-env.sh` dan konfigurasi non-rahasia ke `.duos-env.json` (termasuk `tpuEnvDir` untuk konversi ONNX → `.cvimodel`).

---

## Windows (Host Windows + WSL 2 On-Demand)

Jalankan di **PowerShell**:

```powershell
# Simulasi / cek tanpa mengubah sistem
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -DryRun

# Instalasi penuh (otomatis termasuk venv TPU-MLIR 1.7 di dalam WSL 2)
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1

# Instalasi/perbaikan TPU-MLIR 1.7 saja di dalam WSL 2
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -TpuMlirOnly
```

Opsi:
- `-DryRun` — cetak rencana perintah tanpa mengubah sistem
- `-Distro Ubuntu-22.04` — pilih distro WSL 2 (default: auto-deteksi Ubuntu)
- `-SdkDir /home/<user>/milkv-duo-sdk` — lokasi SDK di dalam WSL 2
- `-SkipSdk` — lewati clone SDK V2 di dalam WSL 2 (tetap memasang `patchelf` & TPU-MLIR 1.7)
- `-SkipTpuMlir` — lewati instalasi venv Python 3.10 `tpu_mlir==1.7` di dalam WSL 2
- `-TpuMlirOnly` — hanya pasang/verifikasi venv TPU-MLIR 1.7 di dalam WSL 2
- `-TpuEnvDir /home/<user>/tpu_env` — lokasi venv TPU-MLIR di dalam WSL 2
- `-SkipNpm` — lewati `npm ci` di Windows

> Jika WSL 2 baru pertama kali diaktifkan, skrip akan berhenti dengan exit code `3010` dan meminta reboot Windows. Setelah reboot dan user Linux WSL dibuat, jalankan ulang perintah yang sama — semua langkah yang sudah selesai akan otomatis dilewati.

---

## Verifikasi Otomatis TPU-MLIR 1.7

Baik skrip Linux maupun Windows (via WSL 2) otomatis melakukan:
1. Unduh `uv` via HTTPS TLS 1.2+ ke file sementara (dibersihkan otomatis setelah selesai).
2. Buat venv Python 3.10 (`~/tpu_env`) dan pasang `tpu_mlir==1.7`, `tpu_mlir[onnx]==1.7`, `onnx`, dan `setuptools<70`.
3. Backup non-destruktif `/lib/x86_64-linux-gnu/libc.so.6` → `libc.so.6.bak` dan jalankan `patchelf --clear-execstack` (dengan hitungan file).
4. Verifikasi versi paket serta uji jalan `model_transform.py`, `run_calibration.py`, dan `model_deploy.py` (`--help` smoke test) — jika gagal, skrip mencetak diagnostik `glibc`, `patchelf`, `uv`, ruang disk, dan lokasi trace log.

## Tracing & Logging

- Linux log: `logs/install-linux-<timestamp>.log`
- Windows log: `logs/install-windows-<timestamp>.log` (+ `.transcript.log`)
- Konfigurasi bridge non-rahasia (gitignored): `.duos-env.json`

## Menjalankan Aplikasi

```bash
npm run dev
```

Saat berjalan di Windows dengan `.duos-env.json` berisi `"execBackend": "wsl2"`, buka menu **Board → Connection & Host Toolchain** di UI untuk melihat status live `wsl2` beserta ketersediaan tiap compiler di dalam WSL, dan tab **Models** untuk melihat status live TPU-MLIR 1.7.
