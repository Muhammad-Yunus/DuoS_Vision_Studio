# DuoS Vision Studio — CHANGELOG FIXES
Catatan perbaikan terverifikasi. Terbaru di atas.
<!-- ENTRI BARU DI BAWAH BARIS INI -->

### Fix #10 — Build `sh -n pinmux_setup.sh` timeout 10000ms setiap kali WSL dingin (WSL 3 auto-suspend): Gejala + Akar
| | |
|---|---|
| Tanggal | 2026-12-31 |
| File | `src/server/toolchain.ts` (fungsi baru `warmUpWsl()` dipanggil di awal `probeToolchains()`, timeout `sh -n` 10_000 → 30_000) |
| Masalah | Build (target=all maupun big_core) selalu gagal di step pre-check: `[ERROR] Command timed out after 10000ms: wsl.exe` saat menjalankan `sh -n .../pinmux_setup.sh`. WSL 3.0.5 meng-suspend VM setelah ~8 detik idle; cold-start/resume distro makan >10 detik sehingga setiap build setelah jeda (atau setelah `probeToolchains` menjalankan `which` beberapa kali) gagal di gate syntax check. |
| Akar | `runProjectBuild()` memanggil `probeToolchains()` yang menjalankan 3 probe `which` (timeout 8s masing-masing) — di VM dingin, WSL cold-start terjadi di probe pertama dan memakan budget timeout berikutnya; lalu syntax check `sh -n` (timeout 10s) ikut gagal karena VM belum sepenuhnya siap. Tidak ada warm-up eksplisit. |
| Fix | (1) `warmUpWsl(ctx)`: sebelum probe, jalankan `wsl.exe -d <distro> -- true` dengan timeout 90s — resume distro sekali, semua probe & compile berikutnya jalan di VM yang sudah hidup. (2) Timeout `sh -n` dinaikkan 10s → 30s sebagai jaring pengaman. Compile gcc tetap 60s (cukup karena VM sudah warm). |
| Verifikasi | ✅ TERVERIFIKASI — build `face-detection` target=all setelah fix: SUCCESS, 3 artifact (`duos_vision_app.elf` 166248 B, `freertos_app.o` 5008 B, `mcu8051_main.ihx` 588 B), durasi 148.7s (termasuk warm-up saat WSL dingin). Sebelum fix: gagal 2× berturut di step `sh -n`. `npm run lint` (tsc --noEmit) bersih. |
| Pelajaran | (1) WSL 3 auto-suspend idle VM — anggap WSL SELALU dingin di command pertama; siapkan budget cold-start (resumen distro ~10-90s). (2) Probe toolchain multi-`which` memperburuk cold-start karena tiap probe punya budget timeout sendiri. (3) Jangan pakai timeout 8-10s untuk command WSL pertama di satu sesi; minimal warm-up sekali dengan budget longgar. |
| Log Keyword | `Command timed out after 10000ms: wsl.exe`, `sh -n`, `pinmux_setup.sh`, `warmUpWsl`, WSL auto-suspend, cold-start |
| Deploy | ✅ LIVE di source (commit menyusul) — terverifikasi build lokal 2026-12-31 |

### Fix #9 — YOLOv11 objs=0 di semua threshold (INT8 & F16) — normalisasi ganda VPSS×TPU: Gejala + Akar
| | |
|---|---|
| Tanggal | 2026-12-31 |
| File | `src/shared/codegen.ts` (panggilan baru `CVI_TDL_SetSkipVpssPreprocess(..., true)` setelah `CVI_TDL_OpenModel` sukses), `projects/ov5647-ai-rtsp-pwm/src/big_core/main.c` (patch langsung untuk binary di board) |
| Masalah | `CVI_TDL_Detection` selalu `objs=0` (ret=0x0) untuk YOLOv11 di board, di SEMUA conf threshold (0.05–0.65) dan di kedua quantisasi. Kontrol INT8 vs F16 identik (F16 inf ~190ms vs INT8 ~50ms membuktikan model beda aktif) → kuantisasi tersingkir. Model no-fuse (`fusePreprocess=false`) gagal `OpenModel` `0xc0010102` → jalur no-fuse tak didukung TDL class YOLOv11. |
| Akar | Deploy memakai `fusePreprocess=true`: faktor ×1/255 (scale=0.0039216, dari transform ONNX input float [0,1]) di-bake ke graph TPU. Namun TDL `Core` default `m_skip_vpss_preprocess=false` → VPSS tetap apply normalize ×1/255 (factor=0.003922 hardcoded di `YoloV8Detection` ctor) SEBELUM frame masuk model → input efektif ×1/255² ≈ 0 → semua logit ≈ 0 → tak ada deteksi. Doc SDK resmi `tdl_sdk/tutorial/2-core.md:122`: *"If you already done the 'scaling and quantization' step with the Middleware's binding mode, you can skip the VPSS preprocess with `CVI_TDL_SetSkipVpssPreprocess`"*. Firmware studio tidak pernah memanggilnya (sample SDK `sample_stream_fr.c:148` memanggil `SetSkipVpssPreprocess(..., false)` = VPSS aktif untuk model NON-fused; untuk fused harus `true`). Log early frame corroborate: `VPSS Chn0 frame #1: min=0 max=0 avg=0` lalu frame #30 `avg=115` (frame pertama kosong karena pipeline belum stabil). |
| Fix | Tambah `CVI_TDL_SetSkipVpssPreprocess(g_tdl_handle, <modelEnum>, true)` tepat setelah `CVI_TDL_OpenModel` sukses (sebelum threshold) di codegen — satu baris, semua model TDL fused. Model fused F16 (`yolov11n_best_f16_cv181x.cvimodel`, 7.08 MB, md5 `34f8fc1a`) di-swap ke path INT8 (`/mnt/data/models/yolov11n_best_int8_cv181x.cvimodel`) untuk test; binary baru 166424 B di `/mnt/data/duos_app/`. |
| Verifikasi | ✅ TERVERIFIKASI di board 192.168.42.1 — binary baru + model fused: `grep -c "objs=[1-9]"` = **168 baris deteksi**, conf terukur 0.73–0.94, bbox bergerak mengikuti target (mis. `[23,317]→[438,250]→[532,232]`, bukan satu titik statis = bukan false positive), inference ~185ms (F16). Kontrol sebelum fix: 0 baris deteksi di semua threshold. Target chick di depan kamera terkonfirmasi oleh user (box terlihat di stream). Catatan: model di path sekarang masih F16 (untuk diagnosis); INT8 3.08 MB di-backup `yolov11n_best_int8_cv181x.cvimodel.bak`. |
| Pelajaran | (1) **Fused-preprocess = kontraksi 1/255 pindah dari VPSS ke TPU**; kalau TDL tetap menjalankan VPSS normalize, input diskala dua kali → ≈0 → objs=0 sunyi (ret tetap 0x0, tidak ada error). (2) Isolasi INT8 vs F16 adalah kontrol yang murah & menentukan: jika keduanya gagal identik, bug-nya di jalur bersama (preprocess/decode), bukan kuantisasi. (3) `model_deploy.py` menolak `--customization_format` saat non-fused (assert di entry.py:370) dan TDL gagal `OpenModel` untuk model non-fused YOLOv11 — di TDL, fused adalah satu-satunya jalur yang valid. (4) Selalu cek `2-core.md` saat model fused; doc eksplisit menyebut `SetSkipVpssPreprocess` untuk skenario ini. |
| Log Keyword | `objs=0`, `inf=19`, `SetSkipVpssPreprocess`, `double normalize`, `1/255`, `fusePreprocess`, `0xc0010102` (jalur no-fuse), `avg=0`, `34f8fc1a` |
| Deploy | ✅ LIVE 2026-12-31 — INT8 fused (md5 `4bd88f9d`, 3.08 MB) di path, binary 166424 B: `objs=2-3, conf 0.81-0.83, inf≈49ms` (bukti INT8 aktif; F16 ~185ms). Fix skip-VPSS terkonfirmasi di kedua quantisasi. Catatan: saat video/target MATI, model tetap emit box kecil statis (hallusinasi scene kosong) — conf 0.65 default masih lolos; naikkan threshold bila perlu. |

### Fix #8 — Model YOLOv11 gagal load di board `0xc0010102` (template post-proses TDL salah: v8 untuk model v11): Gejala + Akar
| | |
|---|---|
| Tanggal | 2026-12-31 |
| File | `src/shared/codegen.ts` (config baru `modelArch` → pemetaan `CVI_TDL_SUPPORTED_MODEL_YOLOV8/V10/V11_DETECTION`, default `yolov8`), `src/shared/nodeCatalog.ts` (`tpu_model` default `modelArch: 'yolov8'`), `src/components/RightInspectorPanel.tsx` (dropdown **Model Arch** di panel TPU), `projects/ov5647-ai-rtsp-pwm/graph.json` (`TPU_0.modelArch='yolov11'`), `projects/ov5647-ai-rtsp-pwm/src/big_core/main.c` (regenerasi codegen → emit `YOLOV11_DETECTION`) |
| Masalah | Setelah pipeline TPU-MLIR sukses (Fix #7: kalibrasi + deploy → `yolov11n_best_int8_cv181x.cvimodel` 3.28 MB ter-upload ke `/mnt/data/models/`), app di board gagal load model: `CVI_TDL_OpenModel` return `0xc0010102`, app exit. ScrFD (752 KB) load normal → cviruntime/TPU sehat. |
| Akar | `0xc0010102` = `CVI_TDL_DEF_ERR(module=1 CORE, func=1 CORE, errid=2)` = **`CVI_TDL_ERR_OPEN_MODEL`** (rumus dari `cvtdl_errno.h`: `0xC0000000 \| module<<16 \| func<<8 \| errid`). Syslog board memberi baris kuncinya: `[TDLSDK] [E] stride not equal, stridew:640, strideh:0, featw:1, feath:8400` → `Failed to open model: CVI_TDL_SUPPORTED_MODEL_YOLOV8_DETECTION`. Firmware (codegen.ts:85 lama) hardcode template **YOLOv8** untuk semua node `tpu_model`, padahal model = **YOLOv11** (output ONNX `[1,5,8400]` = 4 box + 1 kelas, DFL terlipat di kepala). Kepala v11 tak cocok layout yang diharapkan post-proses v8 → `onModelOpened` gagal. SDK punya `CVI_TDL_SUPPORTED_MODEL_YOLOV11_DETECTION` (`cvi_tdl_core.h:166`) tapi tak pernah dipakai codegen. |
| Fix | (a) Node `tpu_model` dapat config `modelArch` (`yolov8`\|`yolov10`\|`yolov11`, default `yolov8` → proyek lama tidak berubah perilaku). (b) codegen memetakan `modelArch` → enum TDL yang benar (`YOLOV8`/`YOLOV10`/`YOLOV11_DETECTION`) untuk `CVI_TDL_OpenModel` + `SetModelThreshold`/`SetModelNmsThreshold`/`CVI_TDL_Detection`. (c) UI: dropdown Model Arch di inspector TPU. (d) `graph.json` proyek → `modelArch: 'yolov11'`. Catatan: `CVI_TDL_YOLOV10_Detection` instance TDL .so adalah `YoloV10Detection` (v10/v11 berbagi head DFL). |
| Verifikasi | ✅ TERVERIFIKASI 2026-12-31 — build + flash firmware (codegen emit `YOLOV11_DETECTION`); log board: `[INFO] Loaded TPU model /mnt/data/models/yolov11n_best_int8_cv181x.cvimodel` (bukan `0xc0010102`), `CVI_TDL_Detection` ret=0x0. (Deteksi objs=0 yang mengikuti adalah masalah LAIN → Fix #9.) |
| Pelajaran | (1) Decode error CVI/TDL: `0xC0MMFEEE` → module<<16, func<<8, errid; `0xc0010102` = CORE/CORE/EN_CVI_TDL_FAILED_OPEN_MODEL. (2) Template post-proses TDL (`CVI_TDL_SUPPORTED_MODEL_*`) adalah KONTRAK: kepala output model harus cocok versi template (v8 ≠ v11 head layout) — mismatch = gagal `onModelOpened`, bukan error runtime. (3) Syslog board (`logread`/`/var/log/messages`, tag `TDLSDK` local7) menyimpan error internal yang tidak masuk stdout app — selalu cek syslog saat `CVI_TDL_*` gagal. (4) ScrFD load OK + model lain gagal = isolasi bagus: runtime sehat, masalah di pasangan template↔model. |
| Log Keyword | `0xc0010102`, `CVI_TDL_ERR_OPEN_MODEL`, `EN_CVI_TDL_FAILED_OPEN_MODEL`, `stride not equal`, `CVI_TDL_SUPPORTED_MODEL_YOLOV8_DETECTION`, `YOLOV11_DETECTION`, `modelArch`, `feath:8400` |
| Deploy | ✅ LIVE 2026-12-31 — `YOLOV11_DETECTION` aktif di board (log `Loaded TPU model`), terkonfirmasi bersama Fix #9. |

### Fix #7 — Step 5 kalibrasi INT8 timeout 480s (SIGKILL WSL, kill proses selesai) + nama tabel nondeterministik `.1`: Gejala + Akar
| | |
|---|---|
| Tanggal | 2026-12-31 |
| File | `src/server/tpuMlir.ts` (timeout `runModelCalibration` 480s→900s, `runModelDeploy` 360s→900s, `CALIB_SCRIPT` tambah `rm -f "$TABLE_FILE" "$TABLE_FILE".[0-9]` sebelum run) |
| Masalah | Step 5 (Calibration Dataset & Kalibrasi INT8) gagal `Command timed out after 480000ms: wsl.exe` saat progress `tune op` ~94% (233/247). Temuan forensik: tabel `yolov11n_best_cali_table.1` SUDAH selesai 8 detik sebelum timeout (10:50:31, 247 op, 252 baris) — timeout membunuh run yang hampir/udah selesai. Juga: `run_state.json` tak mencatat `calibration` karena nama tabel aktual = `yolov11n_best_cali_table.1` (suffix otomatis), bukan `yolov11n_best_cali_table` → Step 6 deploy akan lewat tabel tak ada. |
| Akar | (1) Timeout 480s terlalu ketat: step 5 melakukan pass inference CPU per sample gambar (`run_calibration.py` tune op 247 op × input_num gambar) — model besar lewat batas. `runSpawned` timeout = SIGKILL `wsl.exe` → membunuh SELURUH proses WSL (termasuk run yang sudah selesai). (2) `run_calibration.py` menyuffix `-o` (`.1`, `.2`, …) bila file sudah ada → nama output nondeterministik; `runModelCalibration` menyimpan nama kanonis `safeTable` ke work state → mismatch di step deploy. Tabel `.1` yang tersisa berasal dari run parsial sebelumnya (run pertama 10:4x ter-SIGKILL sebelum simpan, tabel awal terisi, run kedua disuffix `.1`). |
| Fix | (a) Timeout kalibrasi 480s→**900s** (15 menit, ceiling aman) + komentar. (b) Timeout deploy 360s→**900s** (kompilasi 247 op sama kelas kerja). (c) `CALIB_SCRIPT`: `rm -f "$TABLE_FILE" "$TABLE_FILE".[0-9]` SEBELUM `run_calibration.py` → output selalu mendarat di nama kanonis (deterministik), work state cocok dengan file. |
| Verifikasi | ✅ TERVERIFIKASI — `mlir_state.json`: `calibration.ok=true`, `tableFile="yolov11n_best_cali_table"` (**tanpa suffix `.1`** — fix (c) bekerja, nama deterministik), `tableLines=247`; `deploy.ok=true` → `yolov11n_best_int8_cv181x.cvimodel` 3.28 MB; `boardDeploy.ok=true` (remote 3.28 MB, 04:26 UTC). Log build: `Uploaded 2 .cvimodel file(s) to /mnt/data/models/` ✓, `VPSS Grp 0 recovered` ✓ (Fix #4), app start PID 2915. (Gagal load model `0xc0010102` adalah masalah LAIN → Fix #8.) |
| Pelajaran | (1) Timeout blocking `runSpawned` di WSL = SIGKILL seluruh distro, bukan hanya child — jangan set timeout < durasi kerja nyata; kalibrasi/kompilasi INT8 model besar bisa >8 menit di CPU. (2) Tool yang auto-suffix file output saat collision (`run_calibration.py`) membuat nama file nondeterministik → selalu bersihkan output lama sebelum run bila nama output harus tetap. (3) Forensik: cek `mlir_work/` untuk tabel parsial saat "timeout" — run bisa saja SUDAH selesai, hanya ter-SIGKILL saat cleanup. |
| Log Keyword | `Command timed out after 480000ms`, `tune op`, `run_calibration.py`, `cali_table.1`, `900s`, `rm -f .TABLE_FILE` |
| Deploy | ✅ LIVE 2026-12-31 11:02 — build studio + `server.cjs` regenerate; pipeline Step 5→6→board deploy E2E terverifikasi (tabel kanonis 247 baris, cvimodel di board). |

### Fix #6 — Dukungan konversi `.pt` (PyTorch) → ONNX di pipeline TPU-MLIR: Gejala + Akar
| | |
|---|---|
| Tanggal | 2026-12-31 |
| File | `src/server/tpuMlir.ts` (`PROBE_SCRIPT`+torch, `SETUP_SCRIPT`+torch/ultralytics, `PT2ONNX_WRAPPER`, `runPtToOnnx()`), `src/shared/types.ts` (`TpuMlirEnvStatus.hasTorch`/`torchVersion`, `MlirWorkState.ptConvert`), `server.ts` (upload route auto-convert + route `mlir/convert-pt`), `src/store/useStudioStore.ts` (`uploadModelBinary` return `ptConvert`), `src/components/TrainMLPanel.tsx` (branch `.pt` + metric torch + teks dropzone) |
| Masalah | Workflow TPU-MLIR hanya menerima `.onnx`/`.cvimodel`. User yang melatih model (ultralytics/YOLO, `.pt`) tak bisa masuk pipeline tanpa konversi manual di luar Studio; `.pt` tak dikonversi dan tak terdaftar sebagai model ONNX yang bisa dianalisis/dikalibrasi/di-deploy. |
| Akar | Tidak ada langkah konversi `.pt`→ONNX di stack TPU. tpu-mlir 1.7 butuh ONNX IR≤8 & opset≤17; export `.pt` modern (ultralytics/torch) menghasilkan opset 18+ → perlu normalisasi opset/IR setelah export agar cocok constraint TPU-MLIR 1.7. |
| Fix | (a) `SETUP_SCRIPT` install `torch` (CPU wheel) + `ultralytics` ke venv TPU, lalu pin ulang `setuptools<70` (torch/ultralytics meng-upgrade setuptools→78 yang memecah tpu-mlir 1.7). (b) `PROBE_SCRIPT` deteksi `hasTorch`/`torchVersion`. (c) `PT2ONNX_WRAPPER`: export via `ultralytics.YOLO.export` (primary) atau `torch.jit` scripted (fallback), lalu normalisasi IR≤8/opset≤17 (manual opset downgrade + `onnx.checker` bila perlu) → simpan `.onnx` berdampingan. (d) `runPtToOnnx()` memvalidasi file, cek env (hasVenv+hasTorch), jalankan wrapper, daftarkan hasil di `models.json` + `onnxInfo`, simpan work state `ptConvert`. (e) Upload `.pt` otomatis trigger konversi (server), UI menampilkan status sukses/gagal & auto-select ONNX hasil. |
| Verifikasi | E2E di WSL (`/home/ubuntu/tpu_env`, torch 2.14.1+cpu, ultralytics 8.4.268, onnx 1.14.0, setuptools dipin kembali 69.5.1): `yolov11n_best.pt` (5.5 MB) → ultralytics `YOLO.export` (opset 18) → manual opset downgrade 18→17 + IR 8 → output `_test_wrap.onnx` (10.57 MB, IR=8 opset=17) OK. `import tpu_mlir, ultralytics, torch, onnx` semua OK post-pin. `npm run lint` (tsc) ✓, `npm run build` ✓, `node native/build.mjs` ✓ (server.cjs ter-regenerate: string probe `HAS_TORCH`/setup `ultralytics`/wrapper ada). |
| Pelajaran | Torch/ultralytics memaksa `setuptools>=78`; tpu-mlir 1.7 butuh `setuptools<70`. Urutan install: torch+ultralytics DIHUBUNGAN (belum) lalu pin `setuptools<70` DI AKHIR supaya pin menang. `.pt` ultralytics export selalu opset 18 (era onnx 1.14) → selalu butuh normalisasi opset sebelum TPU-MLIR. Drive `D:` tak ter-mount di distro WSL ini (hanya `/mnt/c`) → validasi pakai salinan `.pt` ke `/home/ubuntu`. |
| Log Keyword | `PT2ONNX_WRAPPER`, `runPtToOnnx`, `hasTorch`, `ultralytics`, `YOLO.export`, `torch.jit`, `opset 18 -> 17`, `setuptools<70`, `ptConvert` |
| Deploy | ✅ LIVE 2026-12-31 10:36 — `DuoSVisionStudio.exe` ter-build ulang + `server.cjs` regenerate (probe `HAS_TORCH` & wrapper PT→ONNX ada). Tinggal: jalankan "Setup Environment" sekali (install torch/ultralytics di venv), lalu upload `.pt` → konversi otomatis. |

### Fix #5 — Downgrade ONNX IR8/Opset-18 gagal: "No Adapter From Version $18 for Split": Gejala + Akar
| | |
|---|---|
| Tanggal | 2026-12-31 |
| File | `src/server/tpuMlir.ts` (`DOWNGRADE_PY_WRAPPER`) |
| Masalah | Tombol "Downgrade ONNX (IR v8 / Opset v17)" gagal: `RuntimeError: version_converter/BaseConverter.h:68: No Adapter From Version $18 for Split` untuk model IR8/Opset-18 (mis. `yolo11n-box-final-model-yellow-ball.onnx`, 320 node, 10× Split, semua op stabil 17→18). |
| Akar | Venv TPU pin `onnx==1.14.0` (era ONNX 1.14 / opset-18). Graph `version_converter` bawaan onnx 1.14 **tidak menyertakan adapter opset 18→17 untuk op Split** — bug/limitasi onnx 1.14, bukan masalah model. Modelnya sendiri sah: semua op yang dipakai (Conv/Mul/Sigmoid/Concat/Split/Resize/…) tidak berubah semantiknya antar opset 17↔18. |
| Fix | Wrapper downgrade kini: (1) coba `version_converter.convert_version(m, 17)` seperti sebelumnya; (2) bila gagal → fallback **manual opset downgrade** (set `opset_import` 18→17, IR→8) + validasi `onnx.checker.check_model()` sebelum save. Fallback aman karena checker memverifikasi semantik op terhadap opset tujuan. |
| Verifikasi | E2E di WSL (venv `/home/ubuntu/tpu_env`, onnx 1.14.0): jalan wrapper baruan → `[WARN] version_converter failed (...No Adapter... Split); using manual opset downgrade` → `checker PASSED` → output `yolo11n-box-final-model-yellow-ball_ir8_op17.onnx` (10.663277 B, ir_version=8, opset_import [('',17)]). Scan atribut Split: tak ada `num_outputs`/atribut khas opset-18. File tes dihapus; `npm run build` ✓. |
| Pelajaran | Jangan andalkan `onnx.version_converter` untuk opset-18→17 di onnx 1.14 (adapter tak lengkap). Fallback manual opset_import + `checker.check_model` sah selama tak ada op yang pakai atribut/semantik opset baru. Error `No Adapter From Version $N` = bug converter onnx, bukan model rusak. |
| Log Keyword | `No Adapter From Version`, `Split`, `BaseConverter.h`, `version_converter`, `ir_version=8, opset=17`, `checker` |
| Deploy | ✅ LIVE 2026-12-31 09:45 — `DuoSVisionStudio.exe` + `server.cjs` regenerate (string `Manual opset downgrade verified by onnx.checker` ada di bundle). Tinggal jalankan tombol Downgrade di UI. |

### Fix #4 — SIGTERM ke app streaming → kernel-stuck abadi (467→882→1272): double-release driver SG2000 + grup VPSS "occupied" sisa SIGKILL: Gejala + Akar
| | |
|---|---|
| Tanggal | 2026-12-31 |
| File | `projects/ov5647-ai-rtsp-pwm/src/big_core/main.c` (handler signal → `_exit()`, single-instance lock KILL-only, recovery grup/channel VPSS+VENC "stale occupied" di `init_vpss_and_bind`/`init_venc_and_osd`), `src/shared/codegen.ts` (template disinkron: handler, lock, recovery), `src/server/boardRunner.ts` (`RUNNER_SCRIPT_SH app_stop` KILL-only), `src/server/toolchain.ts` (prepCmd KILL-only + tidak delegasi ke runner lama; fallback `controlBoardApp` KILL-only) |
| Masalah | (a) SIGTERM ke app yang sedang streaming → proses stuck di kernel abadi, imun SIGKILL (`SigPnd=0x100`, ~1 core spun di stime) → binary busy di /mnt/data (exFAT) → flash ETXTBSY → reboot berulang. (b) Setelah SIGKILL app streaming, start berikutnya gagal `CVI_VPSS_CreateGrp: Grp(0) is occupied (0xc0068004)` sampai reboot. |
| Akar | (a) **Double-release**: jalur "graceful" SIGTERM menjalankan teardown user-space (`cleanup_pipeline`: `CVI_VI_StopPipe`/`CVI_SYS_Exit`/`CVI_VB_Exit` → `close()` fd driver), lalu kernel release driver SG2000 **lagi** saat `close()` saat keluar → `vi_stop_streaming: wait count(9)` busy-wait di kernel tanpa cek signal. (b) Kernel `close()` hanya **stop** grup VPSS, tidak destroy objeknya → flag "occupied" tersisa di driver; create ulang gagal. Tes empiris: SIGKILL langsung (tanpa teardown user-space) → `vi_release`/`vpss_release` tuntas di dmesg, mati bersih. |
| Fix | (a) Handler SIGTERM/SIGINT/SIGHUP/SIGQUIT → `_exit(128+sig)` segera (skip teardown user-space; biarkan kernel `close()` yang release — terbukti bersih). Runner + toolchain: **stop KILL-only** (jangan pernah SIGTERM; runner lama di board tak boleh didelegasi di prepCmd). (b) Di init: bila `CVI_VPSS_CreateGrp` gagal → recovery minimal (UnBind + StopGrp + DisableChn×3 + DestroyGrp + VENC stop/destroy + `usleep(200000)`) lalu retry create; no-op di boot segar. |
| Verifikasi | Board 192.168.42.1 (reboot bersih dulu): start pid 453 → stop KILL-only → `app_stuck:false`, dmesg `vi_stop_streaming 9→8→7, vi_release/vpss_release` tuntas (±1s, tak stuck). Start berikutnya → log `[WARN] CVI_VPSS_CreateGrp failed 0xc0068004 - clearing stale... [OK] VPSS Grp 0 recovered`, app running pid 1584, AI SCRFD 17.5ms. Siklus stop→start ulangan 2× (pid 1584→1769) tanpa reboot, recovery konsisten. ELF rebuild 162144 B @ 03:19, runner baru terpasang `/mnt/data/duos_runner/runner.sh` + `/etc/init.d/S99duos_runner`. `npm run build` ✓, `node native/build.mjs` ✓ (server.cjs 3:20, string recovery ada). |
| Pelajaran | Jangan pernah kirim SIGTERM ke app media streaming — selalu SIGKILL langsung. Reboot bukan kebutuhan sistem, tapi konsekuensi double-release; dengan handler `_exit()` + stop KILL-only + recovery stale-state di init, siklus stop→flash→start tanpa reboot. `atexit(cleanup_pipeline)` dipertahankan hanya untuk jalur init-failure (aman karena pipeline tak streaming penuh saat gagal). |
| Log Keyword | `vi_stop_streaming`, `Grp(0) is occupied`, `0xc0068004`, `SigPnd=0x100`, `recovered from stale occupied state`, `467->882->1272`, `double-release` |
| Deploy | ✅ LIVE board 192.168.42.1 2026-12-31 03:21 (runner + ELF 162144 B terpasang & terverifikasi). Exe re-link ✅ 2026-12-31 03:35 (`DuoSVisionStudio.exe` + `server.cjs` regenerate, string recovery ada). |

### Fix #1 — wsl.exe merusak quoting script multi-baris di TPU-MLIR: Gejala + Akar
| | |
|---|---|
| Tanggal | 2026-12-31 |
| File | `src/server/toolchain.ts` (`wrapLinuxScript` baru), `src/server/tpuMlir.ts` (6 call-site: PROBE/SETUP/DOWNGRADE/TRANSFORM/CALIB/DEPLOY) |
| Masalah | Tombol "Setup Environment" (Models) error: `bash: command substitution ... syntax error near 'm.version'`. `$(...)` & `"` di script patah. |
| Akar | `wsl.exe -d <distro> -- bash -c <multi-line script>` → wsl.exe me-flatten argv jadi 1 string command-line; newlines hilang, `"` di-escape jadi `\"`, sehingga command-substitution `$(...)` rusak. Bukan bug logika script, tapi cara penyampaian. |
| Fix | Helper `wrapLinuxScript(ctx, script, args)`: di backend wsl2, embed `#!/bin/bash\nset -- <args>\n<script>` ke base64, panggil lewat 1 baris outer `printf %s <b64> \|\| base64 -d \|\| bash` (tanpa metacharacter). Native Linux tetap `bash -c`. Args disingle-quote aman utk spasi/kutip. |
| Verifikasi | Tes standalone: probe asli (dengan `$(...)` + `python -c`) → `DUOS_TPU_ENV ... venv=1 tf=1 cb=1 dp=1 tpu_ver=1.7 onnx_ver=1.14.0`, READY=true. Exit-code propagation (exit 7) lolos. Script 3.3KB lolos. `tsc --noEmit` exit 0. |
| Pelajaran | Jangan inline script multi-baris sebagai argumen `wsl.exe`. Selalu base64 + `base64 -d \|\| bash`. Cek exit code, jangan cuma stdout. |
| Log Keyword | `wsl.exe`, `base64 -d \|\| bash`, `wrapLinuxScript`, `syntax error near`, `command substitution` |
| Deploy | ✅ Live di exe build 2026-12-31 02:14 |

### Fix #2 — `tpu_mlir==1.7` tak bisa diinstall (dep di-yank): Gejala + Akar
| | |
|---|---|
| Tanggal | 2026-12-31 |
| File | `src/server/tpuMlir.ts` (`SETUP_SCRIPT`) |
| Masalah | `uv pip install tpu_mlir==1.7` → `No solution found: opencv-python-headless==4.8.0.74 was yanked`. Venv jadi tak pernah lengkap. |
| Akar | `tpu-mlir==1.7` hard-pin `opencv-python-headless==4.8.0.74`; PyPI men-mark versi itu "yanked" (deprecatеd → 4.8.0.76). uv menolak yanked dep transitive, tapi mengizinkan bila diminta eksplisit. |
| Fix | Sebelum install tpu_mlir, pre-pin eksplisit: `uv pip install ... "opencv-python-headless==4.8.0.74" \|\| true` (warning yanked diabaikan, aman). |
| Verifikasi | Di `/home/ubuntu/tpu_env`: `import tpu_mlir, onnx` → `tpu_mlir 1.7 onnx 1.14.0`; `bin/model_deploy.py`, `model_transform.py`, `run_calibration.py` ada. Tes di venv fresh `/tmp` juga OK. |
| Pelajaran | Pin eksplisit versi yanked itu sah di uv; hanya yanked transitive yang diblok. |
| Log Keyword | `opencv-python-headless`, `yanked`, `tpu_mlir==1.7`, `No solution found` |
| Deploy | ✅ Live di exe build 2026-12-31 02:14 |

### Fix #3 — Deploy board: binary busy (ETXTBSY) + proses tak bisa di-kill: Gejala + Akar
| | |
|---|---|
| Tanggal | 2026-12-31 |
| File | `src/server/toolchain.ts` (prep stop-verify + staging `.new` + `mv`), `src/server/boardRunner.ts` |
| Masalah | `scp: dest open "duos_vision_app.elf": Failure` (exit code kosong). Flash gagal karena app masih running. |
| Akar | 2 hal: (a) step `stop` tak diverifikasi — apapun hasilnya lanjut ke scp; (b) `/mnt/data` exFAT tak bisa overwrite binary yang masih di-map proses running (ETXTBSY). Pada kasus ini pid 467 bahkan imun SIGKILL (state `R`, wchan `0`, single-thread — sisa crash preflight lama). |
| Fix | (a) prep: setelah SIGKILL, `pidof` lagi; bila masih hidup → error jelas "stuck, REBOOT board" (exit 7), tak lanjut. (b) staging: ELF di-scp ke `duos_vision_app.elf.new` lalu `mv -f` ke nama asli (rename hanya ganti directory entry, kebal ETXTBSY). |
| Verifikasi | **PENDING** — board di-reboot (pid 467 hilang, broker auto-start pid 193, exFAT aman). Belum re-jalankan full deploy untuk membuktikan staging. `tsc --noEmit` exit 0. |
| Pelajaran | exFAT/NTFS menolak overwrite binary running; selalu staging+rename. Verifikasi stop dengan `pidof`, jangan percaya `kill \|\| true`. |
| Log Keyword | `dest open`, `ETXTBSY`, `text file busy`, `survived SIGKILL`, `.elf.new` |
| Deploy | ✅ LIVE 2026-12-31 03:21 — flash penuh sukses via staging `.elf.new` + `mv -f` setelah runner KILL-only (Fix #4): app stop bersih, ELF 162144 B ter-deploy & running (pid 1769), tanpa reboot. Root cause "survived SIGKILL" diperbaiki permanen di Fix #4. |
