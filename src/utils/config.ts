import * as fs from "fs";
import * as path from "path";
import * as os from "os";

export interface BnrConfig {
  // Build (from BnRMCP)
  buildExePath: string;
  projectsRoot: string;
  buildTimeoutMs: number;
  excludedDirs: string[];
  // PVI (from PVI-MCP-Server)
  transferExePath: string;
  plcIp: string;
  /** True when plcIp came from PVI_PLC_IP env var or Hardware.hw (not the built-in default) */
  plcIpExplicit: boolean;
  /** Where the PLC IP was resolved from */
  plcIpSource: "env" | "hardware.hw" | "default";
  waitTime: number;
  tempDir: string;
  watchMaxSamples: number;
  // Companion
  companionExePath: string;
  // SQLite
  dbPath: string;
}

// --- BR.AS.Build.exe auto-detection ---
const BUILD_CANDIDATES = [
  "C:/Program Files (x86)/BrAutomation/AS6/bin-en/BR.AS.Build.exe",
  "C:/Program Files/BrAutomation/AS6/bin-en/BR.AS.Build.exe",
  "C:/BrAutomation/AS6/bin-en/BR.AS.Build.exe",
];

function detectBuildExe(): string {
  for (const c of BUILD_CANDIDATES) {
    if (fs.existsSync(c)) return c;
  }
  const roots = [
    "C:/Program Files (x86)/BrAutomation",
    "C:/Program Files/BrAutomation",
    "C:/BrAutomation",
  ];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const entry of fs.readdirSync(root)) {
        if (!entry.startsWith("AS")) continue;
        const asDir = path.join(root, entry);
        const bins = fs.readdirSync(asDir).filter((d) => d.startsWith("bin-"));
        for (const bin of bins) {
          const exe = path.join(asDir, bin, "BR.AS.Build.exe");
          if (fs.existsSync(exe)) return exe;
        }
      }
    } catch { /* skip */ }
  }
  return "";
}

// --- PVITransfer.exe auto-detection ---
const TRANSFER_CANDIDATES = [
  "C:/Program Files (x86)/BrAutomation/PVI6/PVI/Tools/PVITransfer/PVITransfer.exe",
  "C:/Program Files/BrAutomation/PVI6/PVI/Tools/PVITransfer/PVITransfer.exe",
  "C:/BrAutomation/PVI/V4.12/PVI/Tools/PVITransfer/PVITransfer.exe",
];

function detectTransferExe(): string {
  for (const c of TRANSFER_CANDIDATES) {
    if (fs.existsSync(c)) return c;
  }
  const roots = [
    "C:/Program Files (x86)/BrAutomation",
    "C:/Program Files/BrAutomation",
    "C:/BrAutomation",
  ];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const entry of fs.readdirSync(root)) {
        if (!entry.startsWith("PVI")) continue;
        const found = findExe(path.join(root, entry), "PVITransfer.exe", 4);
        if (found) return found;
      }
    } catch { /* skip */ }
  }
  return "";
}

function findExe(dir: string, name: string, depth: number): string {
  if (depth <= 0) return "";
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) {
        return path.join(dir, e.name);
      }
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        const r = findExe(path.join(dir, e.name), name, depth - 1);
        if (r) return r;
      }
    }
  } catch { /* skip */ }
  return "";
}

// --- Hardware.hw IP auto-detection ---
/**
 * Scan Physical/<target>/Hardware.hw under projectsRoot and extract the
 * IF2 InternetAddress. Returns the first IP found, or "" if none.
 */
function detectHardwareIp(projectsRoot: string): string {
  if (!projectsRoot) return "";
  const physicalDir = path.join(projectsRoot, "Physical");
  if (!fs.existsSync(physicalDir)) return "";
  try {
    const entries = fs.readdirSync(physicalDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const hwFile = path.join(physicalDir, entry.name, "Hardware.hw");
      if (!fs.existsSync(hwFile)) continue;
      const content = fs.readFileSync(hwFile, "utf-8");
      // Match: <Parameter ID="InternetAddress" Value="x.x.x.x" />
      const m = content.match(/ID="InternetAddress"\s+Value="([^"]+)"/);
      if (m?.[1]) return m[1];
    }
  } catch { /* skip */ }
  return "";
}

// --- Companion auto-detection ---
function detectCompanionExe(): string {
  // Check if companion is built next to this server
  const candidates = [
    path.join(__dirname, "..", "..", "companion", "bin", "Release", "net481", "PviCompanion.exe"),
    path.join(__dirname, "..", "..", "companion", "bin", "Debug", "net481", "PviCompanion.exe"),
    path.join(__dirname, "..", "..", "companion", "bin", "Release", "net8.0-windows", "PviCompanion.exe"),
    path.join(__dirname, "..", "..", "companion", "bin", "Release", "net8.0", "PviCompanion.exe"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return "";
}

export function loadConfig(): BnrConfig {
  const tempDir = process.env.PVI_TEMP_DIR || path.join(os.tmpdir(), "pvi-mcp");
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }

  const projectsRoot = process.env.BR_PROJECTS_ROOT || process.cwd();

  // PLC IP resolution: env var → Hardware.hw → built-in default
  const envPlcIp = process.env.PVI_PLC_IP;
  const hwPlcIp = envPlcIp ? "" : detectHardwareIp(projectsRoot);
  const plcIp = envPlcIp || hwPlcIp || "192.168.0.10";
  const plcIpSource: BnrConfig["plcIpSource"] = envPlcIp
    ? "env"
    : hwPlcIp
    ? "hardware.hw"
    : "default";

  return {
    // Build
    buildExePath: process.env.BR_BUILD_EXE || detectBuildExe(),
    projectsRoot,
    buildTimeoutMs: process.env.BR_BUILD_TIMEOUT_MS
      ? parseInt(process.env.BR_BUILD_TIMEOUT_MS, 10)
      : 5 * 60 * 1000,
    excludedDirs: process.env.BR_EXCLUDED_DIRS
      ? process.env.BR_EXCLUDED_DIRS.split(",").map((d) => d.trim())
      : ["node_modules", "Temp", "Binaries", ".git"],
    // PVI
    transferExePath: process.env.PVI_TRANSFER_EXE || detectTransferExe(),
    plcIp,
    plcIpExplicit: plcIpSource !== "default",
    plcIpSource,
    waitTime: process.env.PVI_WAIT_TIME
      ? parseInt(process.env.PVI_WAIT_TIME, 10)
      : 30,
    tempDir,
    watchMaxSamples: process.env.PVI_WATCH_MAX_SAMPLES
      ? parseInt(process.env.PVI_WATCH_MAX_SAMPLES, 10)
      : 3600,
    // Companion
    companionExePath: process.env.PVI_COMPANION_EXE || detectCompanionExe(),
    // SQLite
    dbPath: process.env.BNR_DB_PATH || path.join(tempDir, "bnr-mcp.db"),
  };
}
