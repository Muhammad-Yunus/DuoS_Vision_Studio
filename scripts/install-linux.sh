#!/usr/bin/env bash
# ==============================================================================
# DuoS Vision Studio — Linux & WSL 2 Toolchain Installer
# Target Hardware : Milk-V Duo S (Sophgo SG2000, Buildroot SDK V2)
# Usage:
#   ./scripts/install-linux.sh [options]
# Options:
#   --dry-run         Log planned actions without modifying the system
#   --apt-only        Install only system apt/dnf/pacman dependencies and exit
#   --skip-apt        Skip system package installation (assume deps pre-installed)
#   --sdk-only        Install only build tools, SDCC, and Milk-V Duo SDK V2
#                     (used by install-windows.ps1 inside WSL 2; skips Node/npm)
#   --skip-sdk        Skip cloning Milk-V Duo SDK V2 & host-tools
#   --skip-sdk-build  Skip compiling Milk-V Duo S SDK V2 libraries
#   --skip-tpu-mlir   Skip installing TPU-MLIR 1.7 Python 3.10 venv (~/tpu_env)
#   --tpu-mlir-only   Install/verify only TPU-MLIR 1.7 venv (+ patchelf/ca-certs)
#   --tpu-env-dir <p> Override TPU-MLIR venv directory (default: ~/tpu_env)
#   --build-full-os   Run full OS/image build (build_all) instead of modular SDK libs
#   --sdk-dir <path>  Override SDK installation directory (default: ~/milkv-duo-sdk)
#   --yes             Non-interactive mode for package manager commands
#   --help            Show this help message
# ==============================================================================
set -Eeuo pipefail

SCRIPT_DIR="${DUOS_SCRIPT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
REPO_ROOT="${DUOS_REPO_ROOT:-$(cd "${SCRIPT_DIR}/.." && pwd)}"
LOG_DIR="${REPO_ROOT}/logs"
mkdir -p "${LOG_DIR}"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
LOG_FILE="${LOG_DIR}/install-linux-${TIMESTAMP}.log"

DRY_RUN=0
APT_ONLY=0
SKIP_APT=0
SDK_ONLY=0
SKIP_SDK=0
SKIP_SDK_BUILD=0
SKIP_TPU_MLIR=0
TPU_MLIR_ONLY=0
BUILD_FULL_OS=0
AUTO_YES=0
SDK_DIR="${MILKV_DUO_SDK:-${HOME}/milkv-duo-sdk}"
TPU_ENV_DIR="${DUOS_TPU_ENV_DIR:-${HOME}/tpu_env}"
TPU_MLIR_READY=0
TPU_MLIR_STATUS="pending"
TPU_MLIR_ERROR=""
HOST_TOOLS_DIR=""
PKG_MGR=""
SUDO=""
APT_UPDATED=0

# Mirror all stdout/stderr into timestamped trace log
exec > >(tee -a "${LOG_FILE}") 2>&1

log() {
  local level="$1"
  shift
  printf '[%s] [%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${level}" "$*"
}

on_error() {
  local exit_code="$?"
  local line_no="$1"
  log "ERROR" "Failed at line ${line_no} (exit=${exit_code}): ${BASH_COMMAND}"
  log "ERROR" "Full trace saved to: ${LOG_FILE}"
  exit "${exit_code}"
}
trap 'on_error ${LINENO}' ERR

usage() {
  sed -n '2,22p' "${BASH_SOURCE[0]}"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --apt-only)
      APT_ONLY=1
      shift
      ;;
    --skip-apt)
      SKIP_APT=1
      shift
      ;;
    --sdk-only)
      SDK_ONLY=1
      shift
      ;;
    --skip-sdk)
      SKIP_SDK=1
      shift
      ;;
    --skip-sdk-build)
      SKIP_SDK_BUILD=1
      shift
      ;;
    --skip-tpu-mlir)
      SKIP_TPU_MLIR=1
      shift
      ;;
    --tpu-mlir-only)
      TPU_MLIR_ONLY=1
      SKIP_SDK=1
      SKIP_SDK_BUILD=1
      SDK_ONLY=1
      shift
      ;;
    --tpu-env-dir)
      if [[ $# -lt 2 || -z "$2" ]]; then
        log "ERROR" "--tpu-env-dir requires a non-empty path."
        exit 2
      fi
      TPU_ENV_DIR="$2"
      shift 2
      ;;
    --build-full-os)
      BUILD_FULL_OS=1
      shift
      ;;
    --sdk-dir)
      if [[ $# -lt 2 || -z "$2" ]]; then
        log "ERROR" "--sdk-dir requires a non-empty path."
        exit 2
      fi
      SDK_DIR="$2"
      shift 2
      ;;
    --yes|-y)
      AUTO_YES=1
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      log "ERROR" "Unknown argument: $1"
      usage
      exit 2
      ;;
  esac
done

# Reject empty, whitespace, or dangerous root paths
validate_target_dir() {
  local label="$1"
  local val="$2"
  case "${val}" in
    ""|"/"|"/usr"|"/bin"|"/etc"|"/var"|"/home"|"/root"|"/tmp"|"/opt")
      log "ERROR" "Refusing unsafe ${label} value: '${val}'"
      exit 2
      ;;
  esac
  if [[ "${val}" =~ [[:space:]\'\"\`\$\;\&\|] ]]; then
    log "ERROR" "Refusing ${label} containing whitespace or special shell characters: '${val}'"
    exit 2
  fi
}

validate_target_dir "--sdk-dir" "${SDK_DIR}"
validate_target_dir "--tpu-env-dir" "${TPU_ENV_DIR}"

if [[ "${SDK_DIR}" != /* ]]; then
  SDK_DIR="$(cd "$(dirname "${SDK_DIR}")" 2>/dev/null || pwd)/$(basename "${SDK_DIR}")"
fi
if [[ "${TPU_ENV_DIR}" != /* ]]; then
  TPU_ENV_DIR="$(cd "$(dirname "${TPU_ENV_DIR}")" 2>/dev/null || pwd)/$(basename "${TPU_ENV_DIR}")"
fi

HOST_TOOLS_DIR="$(dirname "${SDK_DIR}")/milkv-host-tools"

run_cmd() {
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "DRY-RUN" "$*"
    return 0
  fi
  log "CMD" "$*"
  "$@"
}

detect_wsl() {
  if grep -qiE '(microsoft|wsl)' /proc/version 2>/dev/null; then
    echo "1"
  else
    echo "0"
  fi
}

IS_WSL="$(detect_wsl)"

log "INFO" "================================================================="
log "INFO" "DuoS Vision Studio - Linux/WSL Installer started"
log "INFO" "Repo root    : ${REPO_ROOT}"
log "INFO" "Log file     : ${LOG_FILE}"
log "INFO" "SDK dir      : ${SDK_DIR}"
log "INFO" "Host tools   : ${HOST_TOOLS_DIR}"
log "INFO" "TPU-MLIR env : ${TPU_ENV_DIR} (skip-tpu-mlir=${SKIP_TPU_MLIR}, tpu-mlir-only=${TPU_MLIR_ONLY})"
log "INFO" "WSL mode     : ${IS_WSL} | apt-only=${APT_ONLY} | skip-apt=${SKIP_APT} | sdk-only=${SDK_ONLY} | skip-sdk=${SKIP_SDK} | build-full-os=${BUILD_FULL_OS} | skip-sdk-build=${SKIP_SDK_BUILD} | dry-run=${DRY_RUN}"
log "INFO" "================================================================="

if [[ "$(uname -s)" != "Linux" ]]; then
  log "ERROR" "This script supports Linux (or WSL 2) only. Detected OS: $(uname -s)"
  exit 1
fi

ARCH="$(uname -m)"
log "INFO" "Detected architecture: ${ARCH}"

# Detect sudo availability if non-root (fail fast if non-interactive and password required)
if [[ "${EUID}" -ne 0 && "${SKIP_APT}" -eq 0 ]]; then
  if command -v sudo >/dev/null 2>&1; then
    if sudo -n true >/dev/null 2>&1; then
      SUDO="sudo"
    elif [[ -t 0 ]]; then
      SUDO="sudo"
    else
      log "WARN" "sudo requires a password and stdin is non-interactive; package install commands will fail if missing packages are encountered."
      SUDO="sudo -n"
    fi
  else
    log "WARN" "Not running as root and 'sudo' not found. Missing system packages must be installed manually."
  fi
fi

# Detect system package manager
if command -v apt-get >/dev/null 2>&1; then
  PKG_MGR="apt"
elif command -v dnf >/dev/null 2>&1; then
  PKG_MGR="dnf"
elif command -v pacman >/dev/null 2>&1; then
  PKG_MGR="pacman"
else
  PKG_MGR="unknown"
fi
log "INFO" "Detected package manager: ${PKG_MGR}"

install_pkg() {
  local pkg="$1"
  if [[ "${SKIP_APT}" -eq 1 ]]; then
    log "WARN" "Skipping install of missing package '${pkg}' (--skip-apt)."
    return 0
  fi
  if [[ "${PKG_MGR}" == "apt" ]]; then
    if [[ "${APT_UPDATED}" -eq 0 ]]; then
      run_cmd ${SUDO} apt-get update
      APT_UPDATED=1
    fi
    local yes_flag=()
    [[ "${AUTO_YES}" -eq 1 ]] && yes_flag=(-y)
    run_cmd ${SUDO} env DEBIAN_FRONTEND=noninteractive apt-get install ${yes_flag[@]+"${yes_flag[@]}"} "${pkg}"
  elif [[ "${PKG_MGR}" == "dnf" ]]; then
    local yes_flag=()
    [[ "${AUTO_YES}" -eq 1 ]] && yes_flag=(-y)
    run_cmd ${SUDO} dnf install ${yes_flag[@]+"${yes_flag[@]}"} "${pkg}"
  elif [[ "${PKG_MGR}" == "pacman" ]]; then
    local yes_flag=(--needed)
    [[ "${AUTO_YES}" -eq 1 ]] && yes_flag+=(--noconfirm)
    run_cmd ${SUDO} pacman -S ${yes_flag[@]+"${yes_flag[@]}"} "${pkg}"
  else
    log "ERROR" "Unsupported package manager. Please install '${pkg}' manually."
    exit 1
  fi
}

ensure_cmd() {
  local cmd="$1"
  local pkg_apt="$2"
  local pkg_dnf="${3:-$2}"
  local pkg_pacman="${4:-$2}"
  if command -v "${cmd}" >/dev/null 2>&1; then
    log "OK" "Found existing '${cmd}' -> $(command -v "${cmd}")"
    return 0
  fi
  log "INFO" "Missing '${cmd}' - installing package..."
  if [[ "${SKIP_APT}" -eq 1 ]]; then
    if [[ "${DRY_RUN}" -eq 1 ]]; then
      log "DRY-RUN" "Would require '${cmd}' (missing while --skip-apt is set)."
      return 0
    fi
    log "ERROR" "Missing required command '${cmd}' while running with --skip-apt."
    exit 1
  fi
  case "${PKG_MGR}" in
    apt)    install_pkg "${pkg_apt}" ;;
    dnf)    install_pkg "${pkg_dnf}" ;;
    pacman) install_pkg "${pkg_pacman}" ;;
    *)
      log "ERROR" "Please install '${cmd}' manually (no supported package manager detected)."
      exit 1
      ;;
  esac
  if [[ "${DRY_RUN}" -eq 0 ]] && command -v "${cmd}" >/dev/null 2>&1; then
    log "OK" "Installed '${cmd}' -> $(command -v "${cmd}")"
  fi
}

# ------------------------------------------------------------------------------
# 1. Core host build & utility dependencies
# ------------------------------------------------------------------------------
if [[ "${TPU_MLIR_ONLY}" -eq 1 ]]; then
  log "INFO" "Checking TPU-MLIR-only host dependencies..."
  ensure_cmd curl curl curl curl
  ensure_cmd python3 python3 python3 python
else
  log "INFO" "Checking core dependencies..."
  ensure_cmd git git git git
  ensure_cmd curl curl curl curl
  ensure_cmd gcc build-essential gcc gcc
  ensure_cmd g++ build-essential gcc-c++ gcc
  ensure_cmd make build-essential make make
  ensure_cmd cmake cmake cmake cmake
  ensure_cmd python3 python3 python3 python
  ensure_cmd ssh openssh-client openssh-clients openssh
  ensure_cmd scp openssh-client openssh-clients openssh
  ensure_cmd ffprobe ffmpeg ffmpeg ffmpeg
  ensure_cmd sdcc sdcc sdcc sdcc
fi

# Extra prerequisites for TPU-MLIR 1.7 (runs even when --skip-sdk is passed!)
if [[ "${SKIP_TPU_MLIR}" -eq 0 && "${SKIP_APT}" -eq 0 ]]; then
  ensure_cmd patchelf patchelf patchelf patchelf
  if [[ "${PKG_MGR}" == "apt" ]] && ! dpkg -s ca-certificates >/dev/null 2>&1; then
    install_pkg ca-certificates
  fi
fi

# Extra Milk-V Duo SDK V2 build libs on Debian/Ubuntu (batched in one apt call)
# Default installs only what cvi_mpi / tdl_sdk need; image-packing tools are gated behind --build-full-os.
if [[ "${PKG_MGR}" == "apt" && "${SKIP_SDK}" -eq 0 && "${SKIP_APT}" -eq 0 ]]; then
  sdk_pkgs=(ninja-build pkg-config automake autoconf libtool wget bc jq python3-distutils scons python3-dev python3-pip libssl-dev device-tree-compiler rsync flex bison libncurses5 libncurses5-dev unzip python-is-python3 xz-utils xxd patchelf ca-certificates)
  if [[ "${BUILD_FULL_OS}" -eq 1 ]]; then
    sdk_pkgs+=(squashfs-tools android-sdk-libsparse-utils cpio fakeroot genext2fs dosfstools mtools tcl expect parallel slib)
  fi
  missing_sdk_pkgs=()
  for lib_pkg in "${sdk_pkgs[@]}"; do
    if dpkg -s "${lib_pkg}" >/dev/null 2>&1; then
      log "OK" "Package already installed: ${lib_pkg}"
    else
      missing_sdk_pkgs+=("${lib_pkg}")
    fi
  done
  if [[ "${#missing_sdk_pkgs[@]}" -gt 0 ]]; then
    log "INFO" "Installing ${#missing_sdk_pkgs[@]} SDK V2 prerequisite package(s)..."
    if [[ "${APT_UPDATED}" -eq 0 ]]; then
      run_cmd ${SUDO} apt-get update
      APT_UPDATED=1
    fi
    yes_flag=()
    [[ "${AUTO_YES}" -eq 1 ]] && yes_flag=(-y)
    run_cmd ${SUDO} env DEBIAN_FRONTEND=noninteractive apt-get install ${yes_flag[@]+"${yes_flag[@]}"} "${missing_sdk_pkgs[@]}"
  fi
fi

# Non-destructive libc backup for TPU-MLIR execstack compatibility on Ubuntu/WSL2
if [[ "${SKIP_TPU_MLIR}" -eq 0 && "${DRY_RUN}" -eq 0 && -f "/lib/x86_64-linux-gnu/libc.so.6" ]]; then
  if [[ -f "/lib/x86_64-linux-gnu/libc.so.6.bak" ]]; then
    log "OK" "libc.so.6 backup already exists: /lib/x86_64-linux-gnu/libc.so.6.bak"
  elif [[ "${EUID}" -eq 0 ]]; then
    cp -n /lib/x86_64-linux-gnu/libc.so.6 /lib/x86_64-linux-gnu/libc.so.6.bak || true
    log "OK" "Backed up /lib/x86_64-linux-gnu/libc.so.6 -> /lib/x86_64-linux-gnu/libc.so.6.bak"
  else
    log "INFO" "Not root; skipping /lib/x86_64-linux-gnu/libc.so.6 backup (done automatically in root/apt phase)."
  fi
fi

if [[ "${APT_ONLY}" -eq 1 ]]; then
  log "OK" "System package installation completed (--apt-only)."
  exit 0
fi

# ------------------------------------------------------------------------------
# 2. Node.js (>= 20) & npm (skipped when --sdk-only is passed from WSL 2)
# ------------------------------------------------------------------------------
if [[ "${SDK_ONLY}" -eq 0 ]]; then
  need_node=0
  if command -v node >/dev/null 2>&1; then
    NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
    if [[ "${NODE_MAJOR}" -ge 20 ]]; then
      log "OK" "Found existing Node.js $(node -v)"
    else
      log "WARN" "Node.js $(node -v) is older than v20. Please upgrade Node.js to >= 20."
      need_node=1
    fi
  else
    log "INFO" "Node.js not found."
    need_node=1
  fi

  if [[ "${need_node}" -eq 1 ]]; then
    if [[ "${PKG_MGR}" == "apt" ]]; then
      log "INFO" "Installing distro nodejs/npm (ensure Node >= 20; use nvm/NodeSource if older)..."
      install_pkg nodejs
      install_pkg npm
    elif [[ "${PKG_MGR}" == "dnf" ]]; then
      install_pkg nodejs
    elif [[ "${PKG_MGR}" == "pacman" ]]; then
      install_pkg nodejs
      install_pkg npm
    else
      log "ERROR" "Install Node.js >= 20 manually from https://nodejs.org/"
      exit 1
    fi
  fi

  if command -v npm >/dev/null 2>&1; then
    log "OK" "Found npm $(npm -v)"
    if [[ -f "${REPO_ROOT}/package.json" ]]; then
      if [[ -d "${REPO_ROOT}/node_modules" ]]; then
        log "OK" "node_modules already exists (skipping redundant install; run 'npm ci' to force refresh)."
      elif [[ -f "${REPO_ROOT}/package-lock.json" ]]; then
        run_cmd npm --prefix "${REPO_ROOT}" ci
      else
        run_cmd npm --prefix "${REPO_ROOT}" install
      fi
    fi
  else
    log "ERROR" "npm not available after Node.js check."
    exit 1
  fi
else
  log "INFO" "Skipping Node.js/npm inside Linux (--sdk-only mode; host runs Express natively)."
fi

# ------------------------------------------------------------------------------
# 3. Milk-V Duo Buildroot SDK V2 & Sophgo RISC-V host-tools
# ------------------------------------------------------------------------------
BIG_CORE_CC=""
LITTLE_CORE_CC=""

find_compiler() {
  local name="$1"
  if command -v "${name}" >/dev/null 2>&1; then
    command -v "${name}"
    return 0
  fi
  for candidate in \
    "${HOST_TOOLS_DIR}/gcc/riscv64-linux-musl-x86_64/bin/${name}" \
    "${HOST_TOOLS_DIR}/gcc/riscv64-elf-x86_64/bin/${name}" \
    "${SDK_DIR}/host-tools/gcc/riscv64-linux-musl-x86_64/bin/${name}" \
    "${SDK_DIR}/host-tools/gcc/riscv64-elf-x86_64/bin/${name}" \
    "/opt/milkv/host-tools/gcc/riscv64-linux-musl-x86_64/bin/${name}" \
    "/opt/milkv/host-tools/gcc/riscv64-elf-x86_64/bin/${name}"; do
    if [[ -x "${candidate}" ]]; then
      echo "${candidate}"
      return 0
    fi
  done
  return 1
}

if [[ "${SKIP_SDK}" -eq 0 ]]; then
  if [[ -d "${SDK_DIR}" && -d "${SDK_DIR}/cvi_mpi" ]]; then
    log "OK" "Found existing Milk-V Duo SDK V2 at ${SDK_DIR}"
  elif [[ -d "${SDK_DIR}" ]]; then
    log "WARN" "Directory ${SDK_DIR} already exists without cvi_mpi/. Reusing path as-is (verify SDK V2 layout)."
  else
    log "INFO" "Cloning Milk-V Duo Buildroot SDK V2 (shallow) into ${SDK_DIR}..."
    run_cmd git clone --depth 1 https://github.com/milkv-duo/duo-buildroot-sdk-v2.git "${SDK_DIR}"
  fi

  BIG_CORE_CC="$(find_compiler riscv64-unknown-linux-musl-gcc || true)"
  LITTLE_CORE_CC="$(find_compiler riscv64-unknown-elf-gcc || true)"

  if [[ -n "${BIG_CORE_CC}" && -n "${LITTLE_CORE_CC}" ]]; then
    log "OK" "Found existing RISC-V cross-compilers:"
    log "OK" "  Big Core    : ${BIG_CORE_CC}"
    log "OK" "  Little Core : ${LITTLE_CORE_CC}"
  else
    if [[ "${ARCH}" != "x86_64" ]]; then
      log "WARN" "Sophgo prebuilt host-tools target x86_64 Linux (detected ${ARCH}). Install RISC-V toolchains manually."
    else
      if [[ -d "${HOST_TOOLS_DIR}/.git" ]]; then
        log "OK" "Found existing host-tools repo at ${HOST_TOOLS_DIR}"
      else
        log "INFO" "Cloning Milk-V host-tools (RISC-V musl + elf toolchains) into ${HOST_TOOLS_DIR}..."
        run_cmd git clone --depth 1 https://github.com/milkv-duo/host-tools.git "${HOST_TOOLS_DIR}"
      fi
      BIG_CORE_CC="$(find_compiler riscv64-unknown-linux-musl-gcc || true)"
      LITTLE_CORE_CC="$(find_compiler riscv64-unknown-elf-gcc || true)"
    fi
  fi

  # Ensure envsetup_milkv.sh / build_all can locate host-tools inside SDK_DIR
  if [[ -d "${HOST_TOOLS_DIR}" && -d "${SDK_DIR}" && ! -e "${SDK_DIR}/host-tools" ]]; then
    run_cmd ln -sfn "${HOST_TOOLS_DIR}" "${SDK_DIR}/host-tools"
    log "OK" "Linked host-tools -> ${SDK_DIR}/host-tools"
  elif [[ -L "${SDK_DIR}/host-tools" ]]; then
    run_cmd ln -sfn "${HOST_TOOLS_DIR}" "${SDK_DIR}/host-tools"
  fi

  # Compile real Milk-V Duo S SDK V2 libraries (cvi_mpi + 3rd_party + cvitek_tpu_sdk + cvi_rtsp + tdl_sdk) when missing
  TPU_OUT_DIR="${SDK_DIR}/install/soc_sg2000_milkv_duos_musl_riscv64_sd/tpu_musl_riscv64"
  TPU_3RD_PARTY_DIR="${TPU_OUT_DIR}/third_party"
  TPU_SDK_DIR="${TPU_OUT_DIR}/cvitek_tpu_sdk"
  CVI_RTSP_LIB_DIR="${SDK_DIR}/cvi_rtsp/install/lib"
  has_cvi_libs=0
  has_3rd_party=0
  has_tpu_sdk=0
  has_cvi_rtsp=0
  has_tdl_libs=0
  TDL_LIB_DIR=""
  [[ -f "${SDK_DIR}/cvi_mpi/lib/libsys.so" || -f "${SDK_DIR}/cvi_mpi/lib/libsys.a" ]] && has_cvi_libs=1
  [[ -d "${TPU_3RD_PARTY_DIR}" ]] && has_3rd_party=1
  [[ -f "${TPU_SDK_DIR}/lib/libcviruntime.so" || -f "${TPU_SDK_DIR}/lib/libcviruntime.a" ]] && has_tpu_sdk=1
  [[ -f "${CVI_RTSP_LIB_DIR}/libcvi_rtsp.so" || -f "${CVI_RTSP_LIB_DIR}/libcvi_rtsp.a" ]] && has_cvi_rtsp=1
  if [[ -f "${SDK_DIR}/tdl_sdk/install/lib/libcvi_tdl.so" || -f "${SDK_DIR}/tdl_sdk/install/lib/libcvi_tdl.a" ]]; then
    has_tdl_libs=1
    TDL_LIB_DIR="${SDK_DIR}/tdl_sdk/install/lib"
  elif [[ -f "${SDK_DIR}/tdl_sdk/lib/libcvi_tdl.so" || -f "${SDK_DIR}/tdl_sdk/lib/libcvi_tdl.a" ]]; then
    has_tdl_libs=1
    TDL_LIB_DIR="${SDK_DIR}/tdl_sdk/lib"
  fi

  if [[ "${SKIP_SDK_BUILD}" -eq 1 ]]; then
    log "INFO" "Skipping Milk-V Duo S SDK V2 build (--skip-sdk-build)."
  elif [[ "${has_cvi_libs}" -eq 1 && "${has_tpu_sdk}" -eq 1 && "${has_cvi_rtsp}" -eq 1 && "${has_tdl_libs}" -eq 1 ]]; then
    log "OK" "Milk-V Duo S SDK V2 libraries already built (cvi_mpi, cvitek_tpu_sdk, cvi_rtsp & tdl_sdk)."
  elif [[ -z "${BIG_CORE_CC}" || -z "${LITTLE_CORE_CC}" ]]; then
    log "WARN" "Skipping SDK V2 build because RISC-V cross-compilers are missing."
  elif [[ "${BUILD_FULL_OS}" -eq 1 ]]; then
    log "INFO" "Building FULL Milk-V Duo S OS image (build_all, --build-full-os)... This takes a while on first run."
    extra_path="$(dirname "${BIG_CORE_CC}"):$(dirname "${LITTLE_CORE_CC}")"
    if [[ "${DRY_RUN}" -eq 1 ]]; then
      log "DRY-RUN" "cd ${SDK_DIR} && source build/envsetup_milkv.sh milkv-duos-musl-riscv64-sd && build_all"
    else
      [[ -t 1 ]] && stty onlcr 2>/dev/null || true
      bash -eo pipefail -c '
        cd "$1"
        export PATH="$2:$PATH"
        set +u
        source build/envsetup_milkv.sh milkv-duos-musl-riscv64-sd
        build_all
      ' _ "${SDK_DIR}" "${extra_path}"
      [[ -t 1 ]] && stty onlcr 2>/dev/null || true
      log "OK" "Milk-V Duo S full OS build_all completed."
    fi
  else
    log "INFO" "Building modular Milk-V Duo S SDK V2 libraries only (cvi_mpi + cvitek_tpu_sdk + cvi_rtsp + tdl_sdk; skipping U-Boot/Linux/Buildroot rootfs)."
    log "INFO" "Tip: pass --build-full-os if you also want a full SD card OS image."
    extra_path="$(dirname "${BIG_CORE_CC}"):$(dirname "${LITTLE_CORE_CC}")"
    if [[ "${DRY_RUN}" -eq 1 ]]; then
      log "DRY-RUN" "cd ${SDK_DIR} && source build/envsetup_milkv.sh milkv-duos-musl-riscv64-sd && build_middleware && build_3rd_party && build_tpu_sdk && build_cvi_rtsp && build_tdl_sdk"
    else
      [[ -t 1 ]] && stty onlcr 2>/dev/null || true
      if ! bash -eo pipefail -c '
        cd "$1"
        export PATH="$2:$PATH"
        need_cvi="$3"
        need_3rd="$4"
        need_tpu="$5"
        need_rtsp="$6"
        need_tdl="$7"
        tpu_3rd_dir="$8"
        tpu_sdk_dir="$9"
        cvi_rtsp_lib_dir="${10}"
        set +u
        source build/envsetup_milkv.sh milkv-duos-musl-riscv64-sd
        if [[ "$need_cvi" -eq 1 ]]; then
          if ! declare -F build_middleware >/dev/null 2>&1; then
            echo "[ERROR] build_middleware function not found in envsetup_milkv.sh." >&2
            declare -F | awk "{print \$3}" | grep "^build_" >&2 || true
            exit 20
          fi
          echo "[INFO] Running modular target: build_middleware"
          build_middleware
        fi
        if [[ "$need_tpu" -eq 1 && "$need_3rd" -eq 1 ]]; then
          if ! declare -F build_3rd_party >/dev/null 2>&1; then
            echo "[ERROR] build_3rd_party function not found in envsetup_milkv.sh (needed for $tpu_3rd_dir)." >&2
            declare -F | awk "{print \$3}" | grep "^build_" >&2 || true
            exit 24
          fi
          echo "[INFO] Running modular target: build_3rd_party"
          build_3rd_party
          if [[ ! -d "$tpu_3rd_dir" ]]; then
            echo "[ERROR] build_3rd_party finished, but expected folder is still missing: $tpu_3rd_dir" >&2
            exit 25
          fi
        fi
        if [[ "$need_tpu" -eq 1 ]]; then
          tpu_fn=""
          for cand in build_tpu_sdk build_tpu_sdk_rel build_cviruntime build_tpu build_mlir; do
            if declare -F "$cand" >/dev/null 2>&1; then
              tpu_fn="$cand"
              break
            fi
          done
          if [[ -n "$tpu_fn" ]]; then
            echo "[INFO] Running modular target: $tpu_fn"
            "$tpu_fn"
          elif [[ -x "$1/cviruntime/build_tpu_sdk.sh" ]]; then
            echo "[INFO] Running TPU SDK helper script: cviruntime/build_tpu_sdk.sh"
            (cd "$1/cviruntime" && ./build_tpu_sdk.sh)
          else
            echo "[ERROR] No TPU SDK build function found in envsetup_milkv.sh (needed for $tpu_sdk_dir)." >&2
            echo "[ERROR] Available build_* functions:" >&2
            declare -F | awk "{print \$3}" | grep "^build_" >&2 || true
            exit 22
          fi
          if [[ ! -d "$tpu_sdk_dir" ]]; then
            echo "[ERROR] TPU SDK build finished, but expected folder is still missing: $tpu_sdk_dir" >&2
            exit 23
          fi
        fi
        if [[ "$need_rtsp" -eq 1 ]]; then
          if ! declare -F build_cvi_rtsp >/dev/null 2>&1; then
            echo "[ERROR] build_cvi_rtsp function not found in envsetup_milkv.sh (needed for $cvi_rtsp_lib_dir)." >&2
            declare -F | awk "{print \$3}" | grep "^build_" >&2 || true
            exit 26
          fi
          echo "[INFO] Running modular target: build_cvi_rtsp"
          build_cvi_rtsp
          if [[ ! -f "$cvi_rtsp_lib_dir/libcvi_rtsp.so" && ! -f "$cvi_rtsp_lib_dir/libcvi_rtsp.a" ]]; then
            echo "[ERROR] build_cvi_rtsp finished, but libcvi_rtsp.{so,a} is still missing in: $cvi_rtsp_lib_dir" >&2
            exit 27
          fi
        fi
        if [[ "$need_tdl" -eq 1 ]]; then
          if ! declare -F build_tdl_sdk >/dev/null 2>&1; then
            echo "[ERROR] build_tdl_sdk function not found in envsetup_milkv.sh." >&2
            declare -F | awk "{print \$3}" | grep "^build_" >&2 || true
            exit 21
          fi
          echo "[INFO] Running modular target: build_tdl_sdk"
          build_tdl_sdk
        fi
      ' _ "${SDK_DIR}" "${extra_path}" "$((1 - has_cvi_libs))" "$((1 - has_3rd_party))" "$((1 - has_tpu_sdk))" "$((1 - has_cvi_rtsp))" "$((1 - has_tdl_libs))" "${TPU_3RD_PARTY_DIR}" "${TPU_SDK_DIR}" "${CVI_RTSP_LIB_DIR}"; then
        [[ -t 1 ]] && stty onlcr 2>/dev/null || true
        log "ERROR" "Modular SDK library build failed (build_middleware / build_3rd_party / build_tpu_sdk / build_cvi_rtsp / build_tdl_sdk)."
        log "ERROR" "If this SDK revision requires kernel/osdrv prerequisites before TPU/TDL, re-run with --build-full-os (or pass --skip-sdk-build to finish toolchain setup only)."
        exit 1
      fi
      [[ -t 1 ]] && stty onlcr 2>/dev/null || true
      log "OK" "Modular Milk-V Duo S SDK V2 library build completed."
    fi
  fi
else
  log "INFO" "Skipping Milk-V Duo SDK V2 & host-tools download (--skip-sdk)."
  BIG_CORE_CC="$(find_compiler riscv64-unknown-linux-musl-gcc || true)"
  LITTLE_CORE_CC="$(find_compiler riscv64-unknown-elf-gcc || true)"
fi

SDCC_BIN="$(command -v sdcc || true)"

# ------------------------------------------------------------------------------
# 3b. TPU-MLIR 1.7 Python 3.10 Environment (SG2000 / cv181x)
# ------------------------------------------------------------------------------
print_tpu_diagnostics() {
  local reason="$1"
  local env_parent
  env_parent="$(dirname "${TPU_ENV_DIR}")"
  [[ -d "${env_parent}" ]] || env_parent="${HOME}"
  log "WARN" "TPU-MLIR diagnostics (${reason}):"
  log "WARN" "  Arch          : ${ARCH} | WSL=${IS_WSL}"
  log "WARN" "  glibc version : $(ldd --version 2>/dev/null | head -n1 || echo unknown)"
  log "WARN" "  patchelf      : $(command -v patchelf || echo MISSING)"
  log "WARN" "  uv            : $(command -v uv || echo MISSING)"
  log "WARN" "  Disk (${env_parent}): $(df -h "${env_parent}" 2>/dev/null | awk 'NR==2{print $4 " free / " $2 " total (" $5 " used)"}' || echo unknown)"
  log "WARN" "  Disk (/tmp)   : $(df -h /tmp 2>/dev/null | awk 'NR==2{print $4 " free / " $2 " total (" $5 " used)"}' || echo unknown)"
  log "WARN" "  Retry command : ./scripts/install-linux.sh --skip-sdk --skip-apt --tpu-env-dir ${TPU_ENV_DIR}"
  log "WARN" "  Trace log     : ${LOG_FILE}"
}

clear_tpu_execstack() {
  if ! command -v patchelf >/dev/null 2>&1; then
    log "WARN" "patchelf not found; skipping execstack clearing (Ubuntu 24.04 / newer glibc may fail to load TPU-MLIR .so libraries)."
    return 0
  fi
  local checked=0
  local failed=0
  local so_file=""
  while IFS= read -r -d '' so_file; do
    checked=$((checked + 1))
    if ! patchelf --clear-execstack "${so_file}" 2>/dev/null; then
      failed=$((failed + 1))
    fi
  done < <(find "${TPU_ENV_DIR}" -type f -name "*.so*" -print0 2>/dev/null)
  log "INFO" "patchelf --clear-execstack completed (checked=${checked}, skipped_or_non_elf=${failed})."
}

verify_tpu_mlir_env() {
  local py="${TPU_ENV_DIR}/bin/python"
  if [[ ! -x "${py}" ]]; then
    TPU_MLIR_ERROR="missing_python_bin"
    log "ERROR" "TPU-MLIR verify failed: ${py} not found or not executable."
    return 1
  fi
  local tool=""
  for tool in model_transform.py run_calibration.py model_deploy.py; do
    if [[ ! -x "${TPU_ENV_DIR}/bin/${tool}" ]]; then
      TPU_MLIR_ERROR="missing_${tool}"
      log "ERROR" "TPU-MLIR verify failed: required CLI missing or not executable: ${TPU_ENV_DIR}/bin/${tool}"
      return 1
    fi
  done
  log "INFO" "Verifying Python packages inside ${TPU_ENV_DIR}..."
  if ! "${py}" -c "
import sys, importlib.metadata as m
import tpu_mlir, onnx, setuptools
tpu_ver = m.version('tpu_mlir')
print(f'[OK] Python={sys.version.split()[0]} tpu_mlir={tpu_ver} onnx={onnx.__version__} setuptools={setuptools.__version__}')
major = int(setuptools.__version__.split('.')[0])
if major >= 70:
    raise RuntimeError(f'setuptools {setuptools.__version__} >= 70 is incompatible with tpu_mlir==1.7')
"; then
    TPU_MLIR_ERROR="python_import_failed"
    log "ERROR" "TPU-MLIR verify failed during Python package import check."
    return 1
  fi
  log "INFO" "Running smoke test: model_transform.py --help ..."
  if ! PATH="${TPU_ENV_DIR}/bin:${PATH}" "${TPU_ENV_DIR}/bin/model_transform.py" --help >/dev/null 2>"${LOG_DIR}/tpu-verify-err.tmp"; then
    TPU_MLIR_ERROR="cli_smoke_test_failed"
    log "ERROR" "TPU-MLIR smoke test failed (model_transform.py --help):"
    sed 's/^/  /' "${LOG_DIR}/tpu-verify-err.tmp" 2>/dev/null || true
    rm -f "${LOG_DIR}/tpu-verify-err.tmp"
    return 1
  fi
  rm -f "${LOG_DIR}/tpu-verify-err.tmp"
  log "OK" "Smoke test passed: model_transform.py, run_calibration.py, model_deploy.py are ready."
  return 0
}

install_uv_safe() {
  local tmp_uv=""
  tmp_uv="$(mktemp "${TMPDIR:-/tmp}/duos-uv-install.XXXXXX.sh")"
  # Clean up temp installer script cleanly even on error
  if ! curl --proto '=https' --tlsv1.2 -fsSL "https://astral.sh/uv/install.sh" -o "${tmp_uv}"; then
    rm -f "${tmp_uv}"
    log "ERROR" "Failed to download uv installer from https://astral.sh/uv/install.sh (check internet/DNS/proxy)."
    return 1
  fi
  if [[ ! -s "${tmp_uv}" ]]; then
    rm -f "${tmp_uv}"
    log "ERROR" "Downloaded uv installer script is empty."
    return 1
  fi
  log "INFO" "Running verified uv installer script ($(wc -c < "${tmp_uv}") bytes)..."
  local rc=0
  sh "${tmp_uv}" || rc=$?
  rm -f "${tmp_uv}"
  if [[ "${rc}" -ne 0 ]]; then
    log "ERROR" "uv installer exited with code ${rc}."
    return "${rc}"
  fi
  export PATH="${HOME}/.local/bin:${HOME}/.cargo/bin:${PATH}"
  if ! command -v uv >/dev/null 2>&1; then
    log "ERROR" "uv installer finished, but 'uv' binary was not found in PATH (${HOME}/.local/bin)."
    return 1
  fi
  log "OK" "Installed uv -> $(command -v uv) ($(uv --version 2>/dev/null || echo unknown))"
  return 0
}

if [[ "${SKIP_TPU_MLIR}" -eq 1 ]]; then
  TPU_MLIR_STATUS="skipped"
  log "INFO" "Skipping TPU-MLIR 1.7 Python environment setup (--skip-tpu-mlir)."
elif [[ "${ARCH}" != "x86_64" ]]; then
  TPU_MLIR_STATUS="unsupported_arch"
  TPU_MLIR_ERROR="arch_${ARCH}"
  log "WARN" "TPU-MLIR 1.7 wheels target x86_64 Linux (detected ${ARCH}). Skipping ${TPU_ENV_DIR} setup."
elif [[ "${DRY_RUN}" -eq 1 ]]; then
  TPU_MLIR_STATUS="dry_run"
  log "DRY-RUN" "Download uv (TLS 1.2+ temp script), install Python 3.10, create venv ${TPU_ENV_DIR}, install tpu_mlir==1.7 tpu_mlir[onnx]==1.7 onnx setuptools<70, run patchelf --clear-execstack, run verify_tpu_mlir_env smoke test."
else
  tpu_t0="$(date +%s)"
  log "INFO" "-----------------------------------------------------------------"
  log "INFO" "Step 3b: Setting up TPU-MLIR 1.7 Python 3.10 environment"
  log "INFO" "  Target venv : ${TPU_ENV_DIR}"
  log "INFO" "  Packages    : tpu_mlir==1.7, tpu_mlir[onnx]==1.7, onnx, setuptools<70"
  log "INFO" "-----------------------------------------------------------------"
  export PATH="${HOME}/.local/bin:${HOME}/.cargo/bin:${PATH}"

  if verify_tpu_mlir_env 2>/dev/null; then
    TPU_MLIR_READY=1
    TPU_MLIR_STATUS="ready"
    log "OK" "Existing TPU-MLIR 1.7 environment verified & ready at ${TPU_ENV_DIR}."
  else
    TPU_MLIR_ERROR=""
    tpu_step_ok=1
    if ! command -v uv >/dev/null 2>&1; then
      log "INFO" "uv not found; installing uv package manager..."
      if ! install_uv_safe; then
        TPU_MLIR_ERROR="uv_install_failed"
        tpu_step_ok=0
      fi
    else
      log "OK" "Found existing uv -> $(command -v uv) ($(uv --version 2>/dev/null || echo unknown))"
    fi

    if [[ "${tpu_step_ok}" -eq 1 && ! -x "${TPU_ENV_DIR}/bin/python" ]]; then
      log "INFO" "Installing Python 3.10 via uv..."
      if ! uv python install 3.10; then
        TPU_MLIR_ERROR="python_3_10_install_failed"
        log "ERROR" "Failed executing: uv python install 3.10"
        tpu_step_ok=0
      elif ! uv venv "${TPU_ENV_DIR}" --python 3.10; then
        TPU_MLIR_ERROR="venv_create_failed"
        log "ERROR" "Failed executing: uv venv ${TPU_ENV_DIR} --python 3.10"
        tpu_step_ok=0
      fi
    elif [[ "${tpu_step_ok}" -eq 1 ]]; then
      log "OK" "Reusing existing Python venv at ${TPU_ENV_DIR}"
    fi

    if [[ "${tpu_step_ok}" -eq 1 ]]; then
      log "INFO" "Installing pinned packages (this may take several minutes on first run)..."
      if ! uv pip install --python "${TPU_ENV_DIR}/bin/python" "tpu_mlir==1.7" "tpu_mlir[onnx]==1.7" "onnx" "setuptools<70"; then
        TPU_MLIR_ERROR="pip_install_failed"
        log "ERROR" "Failed executing: uv pip install tpu_mlir==1.7 tpu_mlir[onnx]==1.7 onnx 'setuptools<70'"
        tpu_step_ok=0
      fi
    fi

    if [[ "${tpu_step_ok}" -eq 1 ]]; then
      clear_tpu_execstack
      if verify_tpu_mlir_env; then
        TPU_MLIR_READY=1
        TPU_MLIR_STATUS="ready"
      else
        tpu_step_ok=0
      fi
    fi

    if [[ "${tpu_step_ok}" -ne 1 ]]; then
      TPU_MLIR_STATUS="failed"
      print_tpu_diagnostics "${TPU_MLIR_ERROR:-unknown_error}"
      log "WARN" "Continuing setup so core RISC-V/SDCC toolchains finish. Review trace above to fix TPU-MLIR."
    fi
  fi
  tpu_elapsed="$(( $(date +%s) - tpu_t0 ))"
  log "INFO" "TPU-MLIR phase finished in ${tpu_elapsed}s (status=${TPU_MLIR_STATUS}, ready=${TPU_MLIR_READY})."
fi

# ------------------------------------------------------------------------------
# 4. Write non-secret environment configuration files
# ------------------------------------------------------------------------------
ENV_SH="${SCRIPT_DIR}/duos-env.sh"
if [[ "${DRY_RUN}" -eq 0 ]]; then
  {
    printf '# Auto-generated by scripts/install-linux.sh on %s\n' "${TIMESTAMP}"
    printf '# Source this file before native Linux builds: source scripts/duos-env.sh\n'
    printf 'export MILKV_DUO_SDK=%q\n' "${SDK_DIR}"
    printf 'export DUOS_TPU_ENV_DIR=%q\n' "${TPU_ENV_DIR}"
    [[ -n "${BIG_CORE_CC}" ]] && printf 'export PATH=%q":$PATH"\n' "$(dirname "${BIG_CORE_CC}")"
    [[ -n "${LITTLE_CORE_CC}" ]] && printf 'export PATH=%q":$PATH"\n' "$(dirname "${LITTLE_CORE_CC}")"
  } > "${ENV_SH}"
  chmod 0644 "${ENV_SH}"
  log "OK" "Wrote shell helper: ${ENV_SH}"

  # Write .duos-env.json only on native Linux (on WSL 2, install-windows.ps1 writes the Windows host config)
  if [[ "${SDK_ONLY}" -eq 0 ]]; then
    python3 - "${REPO_ROOT}/.duos-env.json" "${SDK_DIR}" "${BIG_CORE_CC}" "${LITTLE_CORE_CC}" "${SDCC_BIN}" "${TPU_ENV_DIR}" <<'PY'
import json, sys
out_path, sdk_dir, big_cc, little_cc, sdcc_bin, tpu_env_dir = sys.argv[1:7]
cfg = {
    "execBackend": "native-linux",
    "wslDistro": "",
    "sdkDir": sdk_dir,
    "bigCoreGcc": big_cc,
    "littleCoreGcc": little_cc,
    "sdcc": sdcc_bin,
    "tpuEnvDir": tpu_env_dir,
}
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(cfg, f, indent=2)
PY
    log "OK" "Wrote runtime config: ${REPO_ROOT}/.duos-env.json"
  fi
else
  log "DRY-RUN" "Would write ${ENV_SH} and ${REPO_ROOT}/.duos-env.json"
fi

# Emit machine-parseable summary line for install-windows.ps1
printf 'DUOS_RESULT sdkDir=%s bigCoreGcc=%s littleCoreGcc=%s sdcc=%s tpuEnvDir=%s tpuMlirReady=%s tpuMlirStatus=%s tpuMlirError=%s\n' \
  "${SDK_DIR}" "${BIG_CORE_CC}" "${LITTLE_CORE_CC}" "${SDCC_BIN}" "${TPU_ENV_DIR}" "${TPU_MLIR_READY}" "${TPU_MLIR_STATUS}" "${TPU_MLIR_ERROR}"

log "INFO" "================================================================="
log "INFO" "Summary:"
log "INFO" "  MILKV_DUO_SDK : ${SDK_DIR}"
log "INFO" "  TPU-MLIR Env  : ${TPU_ENV_DIR} (status=${TPU_MLIR_STATUS}, ready=${TPU_MLIR_READY}${TPU_MLIR_ERROR:+, error=${TPU_MLIR_ERROR}})"
log "INFO" "  Big Core GCC  : ${BIG_CORE_CC:-MISSING}"
log "INFO" "  Little Core   : ${LITTLE_CORE_CC:-MISSING}"
log "INFO" "  SDCC (8051)   : ${SDCC_BIN:-MISSING}"
log "INFO" "  SSH / SCP     : $(command -v ssh || echo MISSING) / $(command -v scp || echo MISSING)"
log "INFO" "  ffprobe       : $(command -v ffprobe || echo MISSING)"
log "INFO" "  SDK BuildMode : $(if [[ "${SKIP_SDK_BUILD}" -eq 1 ]]; then echo skipped; elif [[ "${BUILD_FULL_OS}" -eq 1 ]]; then echo full-os; else echo modular-libs; fi)"
log "INFO" "  Trace log     : ${LOG_FILE}"
if [[ "${TPU_MLIR_STATUS}" == "failed" ]]; then
  log "WARN" "  TPU-MLIR Note : Setup failed (${TPU_MLIR_ERROR}). Inspect ${LOG_FILE} or retry: ./scripts/install-linux.sh --tpu-mlir-only --yes"
fi
if [[ -f "${SDK_DIR}/cvi_mpi/lib/libsys.so" || -f "${SDK_DIR}/cvi_mpi/lib/libsys.a" ]]; then
  log "OK" "  CVI MPI Libs  : Built (${SDK_DIR}/cvi_mpi/lib)"
else
  log "WARN" "  CVI MPI Libs  : NOT BUILT YET (${SDK_DIR}/cvi_mpi/lib)"
fi
TPU_SDK_CHECK="${SDK_DIR}/install/soc_sg2000_milkv_duos_musl_riscv64_sd/tpu_musl_riscv64/cvitek_tpu_sdk/lib"
if [[ -f "${TPU_SDK_CHECK}/libcviruntime.so" || -f "${TPU_SDK_CHECK}/libcviruntime.a" ]]; then
  log "OK" "  TPU SDK Libs  : Built (${TPU_SDK_CHECK})"
else
  log "WARN" "  TPU SDK Libs  : NOT BUILT YET (${TPU_SDK_CHECK})"
fi
if [[ -f "${SDK_DIR}/cvi_rtsp/install/lib/libcvi_rtsp.so" || -f "${SDK_DIR}/cvi_rtsp/install/lib/libcvi_rtsp.a" ]]; then
  log "OK" "  CVI RTSP Libs : Built (${SDK_DIR}/cvi_rtsp/install/lib)"
else
  log "WARN" "  CVI RTSP Libs : NOT BUILT YET (${SDK_DIR}/cvi_rtsp/install/lib)"
fi
if [[ -f "${SDK_DIR}/tdl_sdk/install/lib/libcvi_tdl.so" || -f "${SDK_DIR}/tdl_sdk/install/lib/libcvi_tdl.a" ]]; then
  log "OK" "  TDL SDK Libs  : Built (${SDK_DIR}/tdl_sdk/install/lib)"
elif [[ -f "${SDK_DIR}/tdl_sdk/lib/libcvi_tdl.so" || -f "${SDK_DIR}/tdl_sdk/lib/libcvi_tdl.a" ]]; then
  log "OK" "  TDL SDK Libs  : Built (${SDK_DIR}/tdl_sdk/lib)"
else
  log "WARN" "  TDL SDK Libs  : NOT BUILT YET (${SDK_DIR}/tdl_sdk/install/lib)"
fi
log "INFO" "================================================================="
log "OK" "Linux/WSL setup completed."
