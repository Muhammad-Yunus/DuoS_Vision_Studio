<div align="center">

<img src="public/duos-icon.svg" alt="DuoS Vision Studio Icon" width="68" height="68" />

# DuoS Vision Studio

**Visual Embedded IDE for Milk-V Duo S (Sophgo SG2000) — Design, Validate, Compile, and Deploy Heterogeneous Vision Pipelines in One Workspace.**

[![Target Board](https://img.shields.io/badge/Board-Milk--V%20Duo%20S-107C41?style=flat-square)](https://milkv.io/duo-s)
[![SoC](https://img.shields.io/badge/SoC-Sophgo%20SG2000%20(RISC--V%20%2B%208051)-0F766E?style=flat-square)](https://milkv.io/docs/duo/getting-started/duos)
[![SDK](https://img.shields.io/badge/SDK-Buildroot%20SDK%20V2-0369A1?style=flat-square)](https://github.com/milkv-duo/duo-buildroot-sdk-v2)
[![TPU](https://img.shields.io/badge/TPU-0.5%20TOPS%20INT8-6D28D9?style=flat-square)](https://github.com/sophgo/tpu-mlir)
[![React](https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.3-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)
[![Express](https://img.shields.io/badge/Express-4.21-1E293B?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
[![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-003B57?style=flat-square&logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![Platform](https://img.shields.io/badge/Host-Linux%20%7C%20Windows%20%2B%20WSL%202-334155?style=flat-square)](scripts/README.md)

</div>

---

## Screenshots

### Visual Node Graph & Live WebRTC Preview

![DuoS Vision Studio — Node Graph Workspace & Live WebRTC SCRFD Stream](docs/duos-vision-studio-main.png)

### Workspace Views

<table>
  <tr>
    <td width="33.3%" align="center">
      <img src="docs/Screenshot_2026-12-23_131040.png" alt="Multi-Core Code Editor (Monaco)" width="100%" />
      <br />
      <sub><b>Code Editor</b> — Generated C, CMake, FreeRTOS, 8051 &amp; Pinmux</sub>
    </td>
    <td width="33.3%" align="center">
      <img src="docs/Screenshot_2026-12-23_131047.png" alt="TPU Model Upload & Conversion Workflow" width="100%" />
      <br />
      <sub><b>Models</b> — Upload <code>.cvimodel/.onnx/.pt</code> &amp; TPU-MLIR Script</sub>
    </td>
    <td width="33.3%" align="center">
      <img src="docs/Screenshot_2026-12-23_131102.png" alt="SG2000 Embedded AI Assistant" width="100%" />
      <br />
      <sub><b>AI Assistant</b> — Context-aware SG2000 &amp; CVI SDK Help</sub>
    </td>
  </tr>
</table>

---

## Key Capabilities

- **Visual Pipeline Schematic (`@xyflow/react`)**: Build OV5647 → VI → ISP → VPSS → TPU/NMS → OSD → VENC → RTSP → Mailbox IPC → FreeRTOS/PWM pipelines with crisp 90° Manhattan orthogonal wire routing, schematic grid lines, viewport persistence, and undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z`).
- **Real-Time DRC & ION/CMA Budget**: Validates bus compatibility, domain isolation (Big Core vs Little Core FreeRTOS vs 8051), cycles, duplicate instance names, orphan nodes, singleton `DevId=0` hardware conflicts, J3/J4 pinmux reservations/collisions, and the SG2000 256 MB ION pool.
- **Multi-Core Code Generation**: Emits real `main.c`, `CMakeLists.txt` (conditional `cvi_tdl`/`cviruntime` linking), `pinmux_setup.sh`, `freertos_app.c`, and `mcu8051_main.c` while preserving manual edits in Monaco Editor.
- **TPU Model Management**: Upload real `.cvimodel`, `.onnx`, or `.pt` binaries (up to 64 MB) to `./projects/<slug>/models/` with SHA-256 verification and generate extension-aware TPU-MLIR conversion scripts (`INT8` / `BF16`).
- **Hardware Connectivity**: Probe live RTSP endpoints (`TCP` + `ffprobe` codec/resolution check), attach USB-to-TTL serial via Web Serial API with disconnect detection, and deploy binaries/models to Milk-V Duo S over SSH/SCP (`BatchMode=yes`).
- **Native Linux & Windows + WSL 2 Bridge**: On Windows, Express/Vite/SQLite/SSH/FFmpeg run natively on Windows while cross-compilers execute on demand via `wsl.exe -d <distro> -- <cmd>` (no background daemon needed).

---

## Project Structure

```text
.
├── docs/                          # README screenshots & visual assets
│   ├── duos-vision-studio-main.png
│   ├── Screenshot_2026-12-23_131040.png
│   ├── Screenshot_2026-12-23_131047.png
│   └── Screenshot_2026-12-23_131102.png
├── public/
│   └── duos-icon.svg              # Custom SG2000 + vision lens app icon
├── projects/                      # Persistent user projects on disk
│   └── ov5647-ai-rtsp-pwm/        # Default starter project (graph, code, models)
├── scripts/                       # Idempotent cross-platform toolchain installers
│   ├── install-linux.sh           # Native Linux installer + tracing logs
│   ├── install-windows.ps1        # Windows host + WSL 2 on-demand installer
│   └── README.md                  # Installer flags & usage reference
├── data/                          # SQLite database (auto-created at runtime)
├── server.ts                      # Express API + WebSocket server + Vite middleware
├── src/
│   ├── App.tsx                    # Workspace shell, hydration, WS & ErrorBoundaries
│   ├── main.tsx                   # React entry point
│   ├── index.css                  # Tailwind CSS v4 + React Flow schematic styling
│   ├── components/
│   │   ├── TopToolbar.tsx         # Menus, core mode switcher, view switcher, Build/Deploy
│   │   ├── DevicePreviewPanel.tsx # Milk-V Duo S photo + J3/J4 pin overlay & ION meter
│   │   ├── NodeLibraryPanel.tsx   # Searchable SG2000 node catalog (drag & drop)
│   │   ├── NodeGraphCanvas.tsx    # React Flow canvas, grid, DRC badge, viewport sync
│   │   ├── SchematicNode.tsx      # Custom SG2000 schematic block nodes
│   │   ├── ManhattanEdge.tsx      # Obstacle-aware 90° orthogonal wire router
│   │   ├── CodeWorkspace.tsx      # File explorer + Monaco Editor w/ edit tracking
│   │   ├── TrainMLPanel.tsx       # Model upload (SHA-256) & TPU-MLIR script builder
│   │   ├── RightInspectorPanel.tsx# RTSP probe, pipeline sliders & node properties
│   │   ├── BottomConsole.tsx      # Build Log, Web Serial UART Terminal & DRC Problems
│   │   ├── AIAssistantDrawer.tsx  # SG2000 context-aware Gemini assistant drawer
│   │   ├── Modals.tsx             # Architecture, Board/Toolchain, Projects, Pinmux, Help
│   │   ├── ErrorBoundary.tsx      # Per-panel recoverable React error boundary
│   │   └── theme.ts               # Fluent UI light theme overrides
│   ├── store/
│   │   └── useStudioStore.ts      # Zustand store (graph, undo/redo, manualFiles, API)
│   ├── shared/                    # Shared isomorphic domain logic (client + server)
│   │   ├── types.ts               # Core TypeScript types & IPC contracts
│   │   ├── nodeCatalog.ts         # Node templates & ION memory estimators
│   │   ├── pinout.ts              # Physical J3/J4 52-pin Duo S definitions
│   │   ├── presets.ts             # Pre-wired SG2000 vision pipeline presets
│   │   ├── drc.ts                 # Design Rule Check & ION/pinmux conflict engine
│   │   └── codegen.ts             # C, CMake, FreeRTOS, 8051 & pinmux generator
│   └── server/
│       ├── db.ts                  # SQLite metadata & index layer (better-sqlite3)
│       ├── projectStore.ts        # Safe filesystem project/model read-write & validation
│       ├── toolchain.ts           # Linux/WSL2 toolchain runner, build, deploy & ffprobe
│       └── gemini.ts              # Server-side @google/genai assistant integration
├── .env.example                   # Environment variable template (no secrets)
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## Apps System Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser IDE (React 19 + Vite)"]
        UI["Schematic Canvas\n(React Flow)"]
        CODE["Monaco Editor\n(C / CMake / SH)"]
        ML["Models Panel\n(TPU-MLIR)"]
        CONS["Bottom Console\n(Build / UART / DRC)"]
        STORE["Zustand Store\n+ DRC + Codegen"]
        UI <--> STORE
        CODE <--> STORE
        ML <--> STORE
        CONS <--> STORE
    end

    subgraph Host["Host Backend (Express + WebSocket · Port 3000)"]
        API["REST API (/api/*)\n& WS Telemetry"]
        FS["Project Store\n(./projects/&lt;slug&gt;)"]
        DB["SQLite Index\n(better-sqlite3)"]
        TC["Toolchain Runner\n(native-linux | wsl2)"]
        AI["Gemini Proxy\n(/api/ai/chat)"]
        API --> FS
        API --> DB
        API --> TC
        API --> AI
    end

    subgraph Target["Milk-V Duo S (Sophgo SG2000)"]
        BIG["Big Core (C906 @ 1GHz)\nLinux / CVI Media + TDL"]
        LITTLE["Little Core (C906 @ 700MHz)\nFreeRTOS + PWM/IO"]
        MCU["8051 MCU\nBare-metal Wake/Aux"]
        BIG <-->|"Hardware Mailbox\n(cmdqu_t 32-bit)"| LITTLE
    end

    STORE <-->|"HTTP JSON + WS"| API
    CONS <-->|"Web Serial API"| Target
    TC -->|"SSH / SCP\n(BatchMode=yes)"| BIG
    BIG -.->|"RTSP Stream\n(TCP + ffprobe)"| API
```

**Data & Execution Flow:**
1. Every graph edit runs isomorphic **DRC + ION/CMA budgeting** in `src/shared/drc.ts` and regenerates firmware sources via `src/shared/codegen.ts` (without overwriting manually edited files in Monaco).
2. Projects persist atomically to both `./projects/<slug>/` (source files, `graph.json`, `models/*.cvimodel`) and SQLite metadata (`src/server/db.ts`).
3. Builds run through `src/server/toolchain.ts` with `shell: false`, streaming logs over WebSocket to the **Build Log** tab. On Windows hosts, Linux cross-compilers are invoked on demand inside WSL 2 (`wsl.exe -d <distro> -- ...`).
4. Deploys copy generated binaries, `pinmux_setup.sh`, and `.cvimodel` assets over SSH/SCP to `/mnt/data/duos_app` and `/mnt/data/models` on the Duo S board.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend UI** | React 19, TypeScript, Tailwind CSS v4, Fluent UI React v9 (`@fluentui/react-components`, `@fluentui/react-icons`), Lucide Icons |
| **Graph & Editor** | `@xyflow/react` (custom schematic nodes + orthogonal Manhattan edge router), `@monaco-editor/react` |
| **State Management** | Zustand (undo/redo history, viewport sync, manual file edit protection) |
| **Backend & Realtime** | Node.js, Express 4, `ws` (WebSocket log & telemetry streaming), `tsx`, `dotenv` |
| **Persistence** | `better-sqlite3`, filesystem project bundles (`./projects/<slug>/`) |
| **Hardware & Media** | Web Serial API (UART), `ssh` / `scp`, `ffprobe` (RTSP stream verification) |
| **Embedded Targets** | Milk-V Duo Buildroot SDK V2, Sophgo CVI Media SDK, TDL SDK, TPU-MLIR (`cv181x`), `riscv64-unknown-linux-musl-gcc`, `riscv64-unknown-elf-gcc`, `sdcc` (8051) |
| **AI Assistant (Optional)** | `@google/genai` via server-side proxy route |

---

## How to Build

### 1. Prerequisites & Toolchain Installation

The repository includes **idempotent** setup scripts that detect existing tools, install only missing dependencies, and write detailed trace logs to `./logs/`.

**Linux (native):**
```bash
chmod +x scripts/install-linux.sh

# Dry-run check (no system changes)
./scripts/install-linux.sh --dry-run

# Full install (skip existing dependencies automatically)
./scripts/install-linux.sh --yes
```

**Windows (Host Windows + WSL 2 on-demand):**
```powershell
# Dry-run check
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -DryRun

# Full install
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
```

> See [`scripts/README.md`](scripts/README.md) for all flags (`--sdk-only`, `--skip-sdk`, `--sdk-dir`, `-Distro`, `-SkipNpm`) and `.duos-env.json` bridge configuration.

### 2. Environment Variables

Copy `.env.example` to `.env` and fill in values if using the optional AI Assistant:

```bash
cp .env.example .env
```

```env
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
APP_URL="http://localhost:3000"
```

### 3. Build the Web IDE

```bash
# Install Node dependencies
npm install

# Type-check with TypeScript
npm run lint

# Build production frontend bundle (outputs to dist/)
npm run build
```

### 4. Build Embedded Firmware Targets

Click **Build** (or **Tools → Build All Cores**) inside the IDE. Under the hood, the backend verifies available toolchains and invokes:
- **Big Core (`src/big_core/`)**: `cmake` + `riscv64-unknown-linux-musl-gcc` against `MILKV_DUO_SDK` (`cvi_mpi`, plus `tdl_sdk` when a TPU node is present).
- **Little Core (`src/little_core/`)**: `riscv64-unknown-elf-gcc` for FreeRTOS mailbox task compilation.
- **8051 MCU (`src/mcu_8051/`)**: `sdcc -mmcs51 mcu8051_main.c`.

---

## How to Deploy

### 1. Run DuoS Vision Studio

**Development mode (Express + WebSocket + Vite middleware on port `3000`):**
```bash
npm run dev
```

**Production mode:**
```bash
npm run build
npm start
```

Open `http://localhost:3000` in Chrome or Edge (recommended for Web Serial API UART access).

### 2. Deploy Firmware & Models to Milk-V Duo S

1. Connect the Milk-V Duo S over USB-RNDIS (default IP `192.168.42.1`) or Ethernet.
2. Open **Board → Connection & SSH Profile...** and verify the board IP, SSH user (`root`), SSH port (`22`), and host toolchain status (`native-linux` or `wsl2`).
3. Ensure SSH key authentication is configured on the board (deployments use `BatchMode=yes` to avoid hanging on password prompts):
   ```bash
   ssh-copy-id root@192.168.42.1
   ```
4. Click **Build**, then click **Flash / Deploy**. The backend automatically:
   - Creates `/mnt/data/duos_app` and `/mnt/data/models` on the target board.
   - Uploads built firmware artifacts (`duos_vision_app.elf`, `freertos_app.o`, `mcu8051_main.ihx`).
   - Copies uploaded `.cvimodel` binaries from `./projects/<slug>/models/` to `/mnt/data/models/`.
   - Transfers and executes `pinmux_setup.sh` if present.
5. Monitor boot logs and runtime output via the **UART Terminal** tab (`Connect Serial`) or probe the live video stream in the **Camera Preview** tab (`Connect RTSP`).

---

## Repository Note on `public/assets/aistudio/`

`public/assets/aistudio/` is excluded via `.gitignore` so local runtime/attached assets are not pushed to remote repositories. If this directory was previously tracked in your Git remote, untrack it without deleting local files:

```bash
git rm -r --cached public/assets/aistudio
git commit -m "chore: stop tracking public/assets/aistudio"
```
