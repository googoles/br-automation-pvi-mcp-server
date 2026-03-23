# br-automation-pvi-mcp-server

Unified MCP (Model Context Protocol) server for B&R Automation Studio — build projects, connect to PLCs via PVI, read/write variables, trend data, and generate charts, all from Claude or any MCP-compatible AI assistant.

**30 tools** | TypeScript + C# companion | MIT License

---

## Features

| Category | Tools | Description |
|----------|-------|-------------|
| **Build** | 4 | Build AS6 projects, transfer to target, parse build logs |
| **Connect** | 4 | ANSL/TCP connection to PLC or ARSim, auto-detect |
| **Variables** | 4 | Read/write scalars, structs, arrays, batch operations |
| **Watch** | 5 | Poll variables, export CSV, live web dashboard |
| **Fast Trend** | 3 | High-frequency monitoring (10-100ms) via C# companion + PNG charts |
| **PLC Info** | 4 | CPU info, task list, module list, error logbook |
| **Modules** | 3 | Upload/download/compare `.br` module files |
| **Control** | 3 | Coldstart, warmstart, diagnostics mode (with safety confirmation) |

## Prerequisites

### Required

| Dependency | Version | Purpose |
|------------|---------|---------|
| **B&R Automation Studio 6** | AS6 | Provides `BR.AS.Build.exe` and `PVITransfer.exe` |
| **B&R PVI 6** | PVI 6.x | PLC communication runtime (installed with AS6) |
| **Node.js** | 18+ | MCP server runtime |
| **npm** | 9+ | Package manager |

### Optional (for high-frequency trending)

| Dependency | Version | Purpose |
|------------|---------|---------|
| **.NET Framework 4.8.1** | x86 | Required by `BR.AN.PviServices.dll` |
| **MSBuild / dotnet CLI** | .NET SDK 8.0+ | Building the C# companion |
| **Windows** | 10/11 | PVIServices is Windows-only (x86) |

> **Important:** `BR.AN.PviServices.dll` is a PE32 (x86) .NET Framework assembly. It does **not** work under .NET 8.0 x64. The companion must target `net481` with `PlatformTarget=x86`.

### Auto-Detected Paths

The server auto-detects B&R installation paths. Override with environment variables if needed:

| Component | Default Locations |
|-----------|-------------------|
| `BR.AS.Build.exe` | `C:\Program Files (x86)\BrAutomation\AS6\bin-en\BR.AS.Build.exe` |
| `PVITransfer.exe` | `C:\Program Files (x86)\BrAutomation\PVI6\PVI\Tools\PVITransfer\PVITransfer.exe` |
| `PviCompanion.exe` | `companion\bin\Release\net481\PviCompanion.exe` (relative to project) |

## Installation

```bash
# Clone
git clone https://github.com/googoles/br-automation-pvi-mcp-server.git
cd br-automation-pvi-mcp-server

# Install dependencies
npm install

# Build TypeScript
npm run build

# (Optional) Build C# companion for high-frequency trending
npm run build:companion
# or manually:
dotnet build companion/PviCompanion.csproj -c Release
```

## Configuration

### Claude Desktop / Claude Code

Add to your MCP settings (`claude_desktop_config.json` or Claude Code settings):

```json
{
  "mcpServers": {
    "bnr": {
      "command": "node",
      "args": ["C:/path/to/BnR-MCP-Server/dist/index.js"],
      "env": {
        "PVI_PLC_IP": "192.168.0.10",
        "BR_PROJECTS_ROOT": "C:/Users/you/projects"
      }
    }
  }
}
```

### Environment Variables

All configuration is optional — sensible defaults are provided.

| Variable | Default | Description |
|----------|---------|-------------|
| `BR_BUILD_EXE` | *(auto-detect)* | Path to `BR.AS.Build.exe` |
| `BR_PROJECTS_ROOT` | Current directory | Root directory for project scanning |
| `BR_BUILD_TIMEOUT_MS` | `300000` (5 min) | Build timeout in milliseconds |
| `BR_EXCLUDED_DIRS` | `node_modules,Temp,Binaries,.git` | Directories to skip when scanning |
| `PVI_TRANSFER_EXE` | *(auto-detect)* | Path to `PVITransfer.exe` |
| `PVI_PLC_IP` | `192.168.0.10` | Default PLC IP address |
| `PVI_WAIT_TIME` | `30` | Connection timeout in seconds |
| `PVI_TEMP_DIR` | `%TEMP%/pvi-mcp` | Temp directory for PIL scripts |
| `PVI_WATCH_MAX_SAMPLES` | `3600` | Max samples per watch session |
| `PVI_COMPANION_EXE` | *(auto-detect)* | Path to `PviCompanion.exe` |

## Total Workflow

The complete development-to-debugging cycle using BnR-MCP-Server:

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        TOTAL WORKFLOW                                  │
│                                                                       │
│  ┌─────────┐    ┌─────────┐    ┌─────────┐    ┌─────────┐            │
│  │ 1.SETUP │───▶│ 2.BUILD │───▶│3.CONNECT│───▶│ 4.DEBUG │            │
│  └─────────┘    └─────────┘    └─────────┘    └─────────┘            │
│       │              │              │              │                   │
│       ▼              ▼              ▼              ▼                   │
│  Install &      Build AS6      Connect to     Read/Write              │
│  Configure      Project        PLC/ARSim      Variables               │
│                                                    │                   │
│                                                    ▼                   │
│  ┌─────────┐    ┌─────────┐    ┌─────────┐    ┌─────────┐            │
│  │8.CONTROL│◀───│7.EXPORT │◀───│ 6.CHART │◀───│ 5.TREND │            │
│  └─────────┘    └─────────┘    └─────────┘    └─────────┘            │
│       │              │              │              │                   │
│       ▼              ▼              ▼              ▼                   │
│  Restart PLC    CSV / Web       PNG Chart     Watch & Fast            │
│  Diagnostics    Dashboard       OxyPlot       Trend (10ms+)           │
│                                                                       │
└─────────────────────────────────────────────────────────────────────────┘
```

### Step 1 — Setup

```
npm install && npm run build          # Build MCP server
npm run build:companion               # (Optional) Build C# companion
```

Add MCP server to Claude config → ready to use.

### Step 2 — Build Project

```
"Build my project"
  → list_projects        Find .apj files in workspace
  → get_project_info     Check configurations
  → build_project        Build (mode: Build / Rebuild / BuildAndTransfer)
  → parse_build_log      Review errors & warnings
```

```
┌──────────────────────────────────────────────────────────────┐
│  AS6 Project (.apj)                                         │
│                                                             │
│  ┌─────────┐    ┌──────────────┐    ┌───────────────────┐   │
│  │ Sources │───▶│BR.AS.Build.exe│───▶│ Build Output      │   │
│  │ .st .c  │    │              │    │ ✓ 0 = Success     │   │
│  └─────────┘    │ -buildMode   │    │ ⚠ 1 = Warnings   │   │
│                 │  "Build"     │    │ ✗ 3 = Errors      │   │
│                 │  "Rebuild"   │    └───────────────────┘   │
│                 │  "BuildAnd   │             │               │
│                 │   Transfer"  │             ▼               │
│                 └──────────────┘    ┌───────────────────┐   │
│                                    │ parse_build_log    │   │
│                                    │ → structured JSON  │   │
│                                    └───────────────────┘   │
└──────────────────────────────────────────────────────────────┘
```

**BuildAndTransfer** — builds the project and transfers the installation package to the connected target (ARSim or real PLC). This is the B&R standard "Transfer to target" mechanism:

```
Sources → BUILD → Modules (.br) → PACK → Installation Package → TRANSFER → PLC
```

### Step 3 — Connect to PLC

```
"Connect to my PLC"
  → pvi_auto_connect     Try ARSim (localhost) first, then PVI_PLC_IP
  → pvi_connect          Manual: specify IP address
  → get_config           Verify paths and connection state
```

```
┌───────────────────────────────────────────────────────────────┐
│  Connection Flow                                             │
│                                                              │
│  pvi_auto_connect                                            │
│       │                                                      │
│       ├──▶ Try 127.0.0.1:11169 (ARSim) ──▶ Connected?       │
│       │         │                              │             │
│       │         │ No                          Yes ──▶ Done   │
│       │         ▼                                            │
│       ├──▶ Try PVI_PLC_IP env var ────────▶ Connected?       │
│       │         │                              │             │
│       │         │ No                          Yes ──▶ Done   │
│       │         ▼                                            │
│       └──▶ Try 192.168.0.10 (default) ───▶ Connected?       │
│                                                │             │
│                                    Yes ──▶ Done │             │
│                                                              │
│  Response: CPU type, AR version, PLC status, serial number   │
└───────────────────────────────────────────────────────────────┘
```

### Step 4 — Debug (Read/Write Variables)

```
"What is the current temperature?"
  → pvi_list_variables           List all available variables
  → pvi_read_variable            Read single variable (scalar/struct/array)
  → pvi_write_variable           Write single variable with read-back
  → pvi_write_variables_batch    Write multiple variables at once
```

```
┌─────────────────────────────────────────────────────────────────┐
│  Variable Access Patterns                                      │
│                                                                │
│  Scalar:    pvi_read_variable { name: "gTemperature" }         │
│                                                                │
│  Struct:    pvi_read_variable { name: "stSensor",              │
│                                 member: "rValue",              │
│                                 task: "Control" }              │
│                                                                │
│  Array:     pvi_read_variable { name: "aValues", index: 3 }   │
│                                                                │
│  Nested:    pvi_read_variable { name: "stBatch",               │
│                                 member: "aSensors[0].rValue" } │
│                                                                │
│  Batch:     pvi_write_variables_batch {                        │
│               variables: [                                     │
│                 { name: "gSetpoint", value: "75.0" },          │
│                 { name: "gMode",     value: "2"    }           │
│               ]                                                │
│             }                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### Step 5 — Trend (Monitor Over Time)

Two trending engines available — choose based on speed requirements:

```
┌────────────────────────────────────────────────────────────────┐
│                                                               │
│  PVITransfer Trending (500ms+)     C# Companion (10-100ms)   │
│  ─────────────────────────────     ────────────────────────   │
│  pvi_watch_variables               pvi_fast_watch             │
│  pvi_get_trend_data                pvi_fast_trend_chart       │
│  pvi_stop_watch                    pvi_fast_stop              │
│                                                               │
│  ┌──────────┐  spawn    ┌───────────────┐  persistent conn   │
│  │ Node.js  │─────────▶ │PVITransfer.exe│ ────▶ PLC          │
│  │ (poll)   │  per read │ (one-shot)    │                    │
│  └──────────┘           └───────────────┘                    │
│       vs.                                                     │
│  ┌──────────┐  stdin/   ┌───────────────┐  event-driven      │
│  │ Node.js  │──stdout──▶│PviCompanion   │ ────▶ PLC          │
│  │ (IPC)    │  JSON     │ .exe (x86)    │  PVIServices       │
│  └──────────┘           └───────────────┘                    │
│                                                               │
└────────────────────────────────────────────────────────────────┘
```

```
"Monitor temperature every 500ms for 30 seconds"
  → pvi_watch_variables    Start polling
  → (wait 30 seconds)
  → pvi_get_trend_data     Retrieve time-series data
  → pvi_stop_watch         Stop session

"Fast-trend 4 variables at 100ms"
  → pvi_fast_watch         Start C# companion monitoring
  → pvi_fast_trend_chart   Generate PNG chart
  → pvi_fast_stop          Stop session
```

### Step 6 — Chart (Visualize)

```
┌─────────────────────────────────────────────────────────────┐
│  Visualization Options                                     │
│                                                            │
│  ┌─────────────────┐    ┌──────────────────────────────┐   │
│  │ pvi_fast_trend   │    │ pvi_dashboard                │   │
│  │ _chart           │    │                              │   │
│  │                  │    │  ┌────────────────────────┐  │   │
│  │  OxyPlot PNG     │    │  │  Chart.js Live View    │  │   │
│  │  ┌────────────┐  │    │  │  localhost:3333        │  │   │
│  │  │ ╱╲  ╱╲     │  │    │  │                        │  │   │
│  │  │╱  ╲╱  ╲╱╲  │  │    │  │  Auto-refresh 2s      │  │   │
│  │  │          ╲  │  │    │  │  Multi-variable       │  │   │
│  │  └────────────┘  │    │  └────────────────────────┘  │   │
│  │  Base64 PNG      │    │  Open in browser             │   │
│  │  in MCP response │    │                              │   │
│  └─────────────────┘    └──────────────────────────────┘   │
│                                                            │
└─────────────────────────────────────────────────────────────┘
```

### Step 7 — Export

```
"Export the trend data"
  → pvi_export_csv       Save to CSV file (timestamp + variable columns)
  → pvi_dashboard        Or open live web dashboard in browser

CSV output:
  timestamp,gTemperature,gPressure,gFlowRate
  2026-03-22T10:00:00.123,72.5,1.013,15.2
  2026-03-22T10:00:00.623,72.8,1.014,15.1
  ...
```

### Step 8 — PLC Control & Diagnostics

```
"Check PLC status and restart"
  → pvi_get_cpu_info       CPU type, AR version, memory, status
  → pvi_list_tasks         All running tasks with versions
  → pvi_list_modules       All modules (system + application)
  → pvi_read_error_log     Error logbook entries
  → pvi_warmstart          Warm restart (preserves retained vars)
  → pvi_coldstart          Cold restart (clears non-retained vars)
  → pvi_diagnostics        Enter diagnostics mode
```

```
┌────────────────────────────────────────────────────────────┐
│  PLC Restart Modes                                        │
│                                                           │
│  ┌────────────┐  Retained vars   ┌──────────────────────┐ │
│  │ WARMSTART  │  preserved ✓     │ Safest — programs    │ │
│  │            │                  │ restart, data kept   │ │
│  └────────────┘                  └──────────────────────┘ │
│                                                           │
│  ┌────────────┐  Non-retained    ┌──────────────────────┐ │
│  │ COLDSTART  │  cleared ✗       │ Clean slate — only   │ │
│  │            │  Retained ✓      │ RETAIN vars survive  │ │
│  └────────────┘                  └──────────────────────┘ │
│                                                           │
│  ┌────────────┐  Tasks stopped   ┌──────────────────────┐ │
│  │ DIAGNOSTICS│  Modules loaded  │ Debug mode — inspect │ │
│  │            │                  │ without execution    │ │
│  └────────────┘                  └──────────────────────┘ │
│                                                           │
│  All require { confirm: true } — safety guard             │
└────────────────────────────────────────────────────────────┘
```

### End-to-End Example (Natural Language)

A typical conversation with Claude using all workflow steps:

```
You:    "Build ECELL_Base and transfer to ARSim"
Claude: → build_project (BuildAndTransfer, simulation=true)
        ✓ Build succeeded (0 errors, 2 warnings)
        ✓ Transferred to ARSim

You:    "Connect and show me what's running"
Claude: → pvi_auto_connect → Connected to ARSim (127.0.0.1)
        → pvi_get_cpu_info → AR V6.10.2, CPU: X20CP1586
        → pvi_list_tasks   → MainTask, Control, PviTest (3 tasks)

You:    "Read the sensor temperature"
Claude: → pvi_read_variable { name: "stSensor", member: "rValue" }
        → Temperature: 72.5°C

You:    "Watch temperature and pressure for 1 minute"
Claude: → pvi_watch_variables { variables: [...], intervalMs: 500 }
        → (collecting 120 samples over 60 seconds...)
        → pvi_get_trend_data
        → Temperature: 72.1–73.8°C, Pressure: 1.012–1.015 bar

You:    "Export that to CSV and show me a chart"
Claude: → pvi_export_csv { filePath: "C:/data/trend.csv" }
        → pvi_dashboard → Open http://localhost:3333

You:    "Warm restart the PLC"
Claude: → pvi_warmstart { confirm: true }
        ✓ PLC warm restarted — retained variables preserved
```

---

## Usage

### Connect to ARSim (Simulator)

```
pvi_auto_connect     → auto-detects ARSim on localhost
pvi_connect          → manual: { ipAddress: "127.0.0.1" }
```

### Connect to Real PLC

```
pvi_connect          → { ipAddress: "192.168.0.10" }
```

### Build & Transfer

```
build_project        → { projectPath: "C:/projects/MyProject.apj", buildMode: "Build" }
build_project        → { projectPath: "...", buildMode: "BuildAndTransfer", simulation: true }
```

### Read/Write Variables

```
pvi_read_variable    → { name: "gTemperature" }
pvi_read_variable    → { name: "stSensor", member: "rValue", task: "MainTask" }
pvi_read_variable    → { name: "aValues", index: 3 }
pvi_write_variable   → { name: "gSetpoint", value: "75.5", dataType: "REAL" }
```

### Trend Data

```
pvi_watch_variables  → { variables: [...], intervalMs: 500 }
pvi_get_trend_data   → { watchId: "..." }
pvi_export_csv       → { watchId: "...", filePath: "C:/data/trend.csv" }
pvi_dashboard        → { watchId: "..." }   // opens Chart.js dashboard at localhost:3333
pvi_stop_watch       → { watchId: "..." }
```

### High-Frequency Trending (C# Companion)

```
pvi_fast_watch       → { variables: [...], intervalMs: 100 }
pvi_fast_trend_chart → { watchId: "..." }    // generates PNG chart via OxyPlot
pvi_fast_stop        → { watchId: "..." }
```

### PLC Control (requires `confirm: true`)

```
pvi_warmstart        → { confirm: true }
pvi_coldstart        → { confirm: true }
pvi_diagnostics      → { confirm: true }
```

## All 30 Tools

| # | Tool | Category | Description |
|---|------|----------|-------------|
| 1 | `build_project` | Build | Build AS6 project (Build / Rebuild / BuildAndTransfer) |
| 2 | `list_projects` | Build | Scan directory for `.apj` project files |
| 3 | `get_project_info` | Build | Read project metadata and configurations |
| 4 | `parse_build_log` | Build | Parse build output into structured errors/warnings |
| 5 | `pvi_connect` | Connect | Connect to PLC via ANSL/TCP |
| 6 | `pvi_disconnect` | Connect | Disconnect and clear connection state |
| 7 | `pvi_auto_connect` | Connect | Auto-detect ARSim or PLC |
| 8 | `get_config` | Connect | Show current server configuration |
| 9 | `pvi_read_variable` | Variables | Read scalar, struct member, or array element |
| 10 | `pvi_write_variable` | Variables | Write a single variable with read-back confirmation |
| 11 | `pvi_list_variables` | Variables | List all/global/local variables with values |
| 12 | `pvi_write_variables_batch` | Variables | Write multiple variables in one operation |
| 13 | `pvi_watch_variables` | Watch | Start polling variables at interval (500ms+) |
| 14 | `pvi_get_trend_data` | Watch | Get collected time-series data |
| 15 | `pvi_stop_watch` | Watch | Stop a watch session |
| 16 | `pvi_export_csv` | Watch | Export trend data to CSV file |
| 17 | `pvi_dashboard` | Watch | Live web dashboard with Chart.js |
| 18 | `pvi_fast_watch` | Fast Trend | High-frequency monitoring (10-100ms) via C# companion |
| 19 | `pvi_fast_trend_chart` | Fast Trend | Generate PNG trend chart via OxyPlot |
| 20 | `pvi_fast_stop` | Fast Trend | Stop fast watch session |
| 21 | `pvi_get_cpu_info` | PLC Info | CPU type, AR version, memory, hardware |
| 22 | `pvi_list_tasks` | PLC Info | List all running tasks |
| 23 | `pvi_list_modules` | PLC Info | List all modules (system + application) |
| 24 | `pvi_read_error_log` | PLC Info | Read PLC error logbook |
| 25 | `pvi_download_module` | Modules | Transfer `.br` file PC → PLC |
| 26 | `pvi_upload_module` | Modules | Transfer module PLC → PC |
| 27 | `pvi_check_module` | Modules | Compare local vs PLC module version |
| 28 | `pvi_coldstart` | Control | Cold restart (clears non-retained variables) |
| 29 | `pvi_warmstart` | Control | Warm restart (preserves retained variables) |
| 30 | `pvi_diagnostics` | Control | Enter diagnostics mode (stops tasks) |

## Architecture

```
┌─────────────────────────────────────────────────────┐
│  Claude / MCP Client                                │
└──────────────────┬──────────────────────────────────┘
                   │ MCP Protocol (stdio)
┌──────────────────▼──────────────────────────────────┐
│  BnR-MCP-Server  (Node.js / TypeScript)             │
│                                                     │
│  ┌─────────┐ ┌──────────┐ ┌───────┐ ┌───────────┐  │
│  │ Build   │ │Variables │ │Watch  │ │ Control   │  │
│  │ tools   │ │ tools    │ │tools  │ │ tools     │  │
│  └────┬────┘ └────┬─────┘ └───┬───┘ └─────┬─────┘  │
│       │           │           │            │        │
│  ┌────▼───────────▼───────────▼────────────▼─────┐  │
│  │  PIL Generator → PVITransfer.exe → Parser     │  │
│  └───────────────────────────────────────────────┘  │
│       │                                             │
│  ┌────▼──────────────────────────┐                  │
│  │  C# Companion (optional)     │                  │
│  │  PviCompanion.exe (x86)      │                  │
│  │  BR.AN.PviServices + OxyPlot │                  │
│  └──────────────────────────────┘                  │
└──────────────────┬──────────────────────────────────┘
                   │ ANSL/TCP (port 11169)
┌──────────────────▼──────────────────────────────────┐
│  B&R PLC  or  ARSim                                 │
└─────────────────────────────────────────────────────┘
```

## ⚠️ Warnings & Dangers

**Read carefully before use. This software interacts directly with industrial control systems.**

### Risk of Physical Damage and Injury

- This server can **start, stop, and restart PLCs** that may be controlling physical machinery, motors, actuators, or other industrial equipment.
- Executing `pvi_coldstart`, `pvi_warmstart`, or `pvi_diagnostics` will **immediately halt all running programs** on the target PLC.
- Stopping a PLC connected to active equipment (conveyors, presses, robots, HVAC, pumps, etc.) can result in **equipment damage, process failures, or personal injury**.
- **Never use this tool on a PLC connected to live production equipment** without first ensuring the physical process is in a safe, stopped state and that all personnel are clear of the machinery.

### Risk of Data Loss

- A **coldstart** clears all non-retained variables. Any unsaved runtime state will be **permanently lost**.
- Transferring a program to a running PLC will **overwrite the existing program**. Always maintain a backup of your project before transferring.

### Network and Unauthorized Access

- This server communicates with PLCs over the network. Exposing it without authentication on an accessible network may allow **unauthorized parties to control your PLC**.
- Restrict access to trusted hosts only. **Do not expose this server to the public internet.**

### AI Decision-Making Risks

- This server is designed to be called by AI assistants. **AI models can make mistakes**, misinterpret instructions, or take unintended actions.
- Always supervise AI operations on real hardware. Do not rely on AI autonomy for safety-critical systems.
- Destructive commands (`coldstart`, `warmstart`, program transfer) require `confirm: true` as a safety guard — but **this is not a substitute for human oversight**.

### No Warranty

This software is provided "as is" without warranty of any kind. The authors are **not liable** for any damages, equipment failures, data loss, or injuries resulting from its use. See [LICENSE](LICENSE) for full terms.

---

## Restrictions & Known Limitations

### PVITransfer-Based Tools
- **Polling interval** minimum is ~500ms (PVITransfer process spawn overhead)
- **ReadVariable file output** can return empty for some data types — use `pvi_list_variables` as fallback
- **Module download on ARSim** fails with PVI Error #11156 — use `build_project` with `BuildAndTransfer` mode instead
- **PIL script execution** is sequential — each tool call spawns a new `PVITransfer.exe` process

### C# Companion (Fast Trending)
- **Windows-only** — `BR.AN.PviServices.dll` is a Windows x86 assembly
- **.NET Framework 4.8.1 required** — .NET 8.0 x64 causes silent communication failures
- **Local task variables** get PVI Error 11033 via PVIServices `Variable` objects — only global variables are supported for fast trending. Use PVITransfer-based `pvi_watch_variables` for local variables
- **WinForms message pump required** — `[STAThread]` + `Application.Run()` needed for PVI event delivery

### PLC Control
- `pvi_coldstart`, `pvi_warmstart`, `pvi_diagnostics` require explicit `confirm: true` parameter
- **No undo** — restart commands take effect immediately
- Not recommended on production systems without operator awareness

### General
- **Single connection** — one PLC connection at a time
- **No OPC UA** — communication is via PVI/ANSL only (OPC UA planned for future)
- **No real-time guarantees** — trending timestamps are approximate (depends on OS scheduling)
- **Temp files** — PIL scripts and output files are created in `PVI_TEMP_DIR` and cleaned up after use

## Project Structure

```
BnR-MCP-Server/
├── src/
│   ├── index.ts                 # MCP server entry — 30 tools registered
│   ├── tools/
│   │   ├── build.ts             # build_project, list_projects, get_project_info, parse_build_log
│   │   ├── connect.ts           # pvi_connect, pvi_disconnect, pvi_auto_connect, get_config
│   │   ├── control.ts           # pvi_coldstart, pvi_warmstart, pvi_diagnostics
│   │   ├── logs.ts              # pvi_read_error_log
│   │   ├── modules.ts           # pvi_download/upload/check_module
│   │   ├── plcinfo.ts           # pvi_get_cpu_info, pvi_list_tasks, pvi_list_modules
│   │   ├── projects.ts          # Project scanning utilities
│   │   ├── trending.ts          # pvi_fast_watch, pvi_fast_trend_chart, pvi_fast_stop
│   │   ├── variables.ts         # pvi_read/write/list_variables, pvi_write_variables_batch
│   │   └── watch.ts             # pvi_watch/get_trend/stop_watch, pvi_export_csv, pvi_dashboard
│   ├── types/
│   │   ├── build.ts             # Build-related type definitions
│   │   └── pvi.ts               # PVI-related type definitions
│   └── utils/
│       ├── build-parser.ts      # Parse BR.AS.Build.exe output
│       ├── build-runner.ts      # Execute build commands
│       ├── companion.ts         # C# companion process manager
│       ├── config.ts            # Environment config + auto-detection
│       ├── connection-state.ts  # Global PLC connection state
│       ├── parsers.ts           # PVITransfer output parsers
│       ├── pil-generator.ts     # PIL script generator
│       ├── pvi-runner.ts        # PVITransfer.exe executor
│       └── trend-buffer.ts      # In-memory trend data buffer
├── companion/
│   ├── PviCompanion.csproj      # .NET Framework 4.8.1 (x86)
│   ├── Program.cs               # Entry point + JSON IPC
│   ├── PviClient.cs             # PVIServices wrapper
│   └── ChartGenerator.cs        # OxyPlot PNG chart generation
├── package.json
├── tsconfig.json
└── .claude-plugin/
    └── plugin.json              # Claude plugin manifest
```

## Development

```bash
# Build TypeScript (watch mode not available — rebuild manually)
npm run build

# Build C# companion
npm run build:companion

# Start server directly (for testing)
npm start

# Test with ARSim
# 1. Open your project in Automation Studio
# 2. Start ARSim: Online → Simulation
# 3. Transfer project: Online → Transfer to target
# 4. The MCP server will auto-detect ARSim on localhost
```

## GitHub Repository

### Repository Name

```
br-automation-pvi-mcp-server
```

> Explicitly includes **PVI** to distinguish this project from other B&R tooling and make it discoverable by developers searching for PVI-based automation integrations.

### Recommended Topics

Add these tags under **About → Topics** on your GitHub repository page:

```
mcp-server
b-and-r
automation-studio
plc
pvi
industrial-automation
claude
typescript
dotnet
windows
```

## License

MIT

## Author

Yunsoo Jang (장윤수)
