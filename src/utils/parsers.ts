import { VariableValue, TaskInfo, ModuleInfo, MemorySection } from "../types/pvi.js";

/**
 * Parse PVITransfer log output into structured sections.
 * Log format:
 *   PROCESS STARTED: date, time
 *   1: @START@ "script.pil"
 *   2: Command1
 *   Command1 SUCCESSFUL  (or Command1 result lines...)
 *   3: Command2
 *   ...
 *   N: @END@ "script.pil"
 *   PROCESS FINISHED (SUCCESS): date, time
 *
 * Command results appear between the command echo and "SUCCESSFUL" marker.
 */
export function parseLogSections(logContent: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  const lines = logContent.split(/\r?\n/);

  let currentCommand = "";
  let currentResults: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();

    // Skip process start/end markers
    if (
      trimmed.startsWith("PROCESS STARTED") ||
      trimmed.startsWith("PROCESS FINISHED") ||
      trimmed.match(/^\d+:\s*@(START|END)@/)
    ) {
      continue;
    }

    // New numbered command line (e.g. "2: Connection ...")
    const numberedMatch = trimmed.match(/^\d+:\s*(.+)$/);
    if (numberedMatch) {
      // Save previous command results
      if (currentCommand) {
        sections.set(currentCommand, currentResults);
      }
      currentCommand = numberedMatch[1].trim();
      currentResults = [];
      continue;
    }

    // SUCCESSFUL marker for the current command
    if (trimmed.endsWith("SUCCESSFUL")) {
      // The SUCCESSFUL line often repeats the command — extract just the status
      if (currentCommand) {
        sections.set(currentCommand, currentResults);
      }
      currentCommand = "";
      currentResults = [];
      continue;
    }

    // Result line for the current command
    if (currentCommand && trimmed.length > 0) {
      // Skip lines that just echo the command back
      if (trimmed === currentCommand) continue;
      currentResults.push(trimmed);
    }
  }

  // Save last command
  if (currentCommand && currentResults.length > 0) {
    sections.set(currentCommand, currentResults);
  }

  return sections;
}

/**
 * Parse the log output from a connect PIL (CPUType, SSWVersion, PLCStatus)
 */
export function parseConnectLog(logContent: string): {
  connected: boolean;
  cpuType: string;
  arVersion: string;
  plcStatus: string;
  error?: string;
} {
  // Check for connection failure
  if (logContent.includes("E#") && !logContent.includes("SUCCESSFUL")) {
    const errorMatch = logContent.match(/E#(\d+)/);
    return {
      connected: false,
      cpuType: "",
      arVersion: "",
      plcStatus: "",
      error: `Connection failed: ${errorMatch ? errorMatch[0] : "unknown error"}`,
    };
  }

  const connected = logContent.includes("SUCCESSFUL");

  // Extract results from log sections
  const sections = parseLogSections(logContent);

  let cpuType = "unknown";
  let arVersion = "unknown";
  let plcStatus = "unknown";

  for (const [cmd, results] of sections) {
    if (cmd === "CPUType" && results.length > 0) {
      cpuType = results[0];
    } else if (cmd === "SSWVersion" && results.length > 0) {
      arVersion = results[0];
    } else if (cmd === "PLCStatus" && results.length > 0) {
      plcStatus = results[0];
    }
  }

  return { connected, cpuType, arVersion, plcStatus };
}

/**
 * Parse variable list output file.
 * Format: VariableName, scope, DataType, SizeInBytes, Value
 * Or from ReadVariable output: VariableName, scope, datatype, value
 */
export function parseVariableList(content: string): VariableValue[] {
  const variables: VariableValue[] = [];
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);

  for (const line of lines) {
    // Skip section headers like [TaskList] or [VariableList]
    if (line.trim().startsWith("[")) continue;

    const parts = splitCsvLine(line);
    if (parts.length >= 4) {
      variables.push({
        name: parts[0].trim(),
        scope: parts[1]?.trim() || "global",
        dataType: parts[2]?.trim() || "unknown",
        size: parts[3] ? parseInt(parts[3].trim(), 10) : undefined,
        value: parts.slice(4).join(",").trim() || "",
      });
    } else if (parts.length >= 2) {
      variables.push({
        name: parts[0].trim(),
        scope: "global",
        dataType: parts[1]?.trim() || "unknown",
        value: parts.slice(2).join(",").trim() || "",
      });
    }
  }

  return variables;
}

/**
 * Parse ReadVariable result from log content.
 * The log shows the command and its result on subsequent lines.
 */
export function parseReadVariableLog(
  logContent: string,
  variableNames: string[]
): VariableValue[] {
  const sections = parseLogSections(logContent);
  const variables: VariableValue[] = [];

  for (const varName of variableNames) {
    let found = false;
    for (const [cmd, results] of sections) {
      if (cmd.startsWith("ReadVariable") && cmd.includes(`"${varName}"`)) {
        if (results.length > 0 && results[0].startsWith("E#")) {
          variables.push({
            name: varName,
            scope: "unknown",
            dataType: "unknown",
            value: "",
            error: results[0],
          });
        } else {
          variables.push({
            name: varName,
            scope: "unknown",
            dataType: "unknown",
            value: results[0] || "",
          });
        }
        found = true;
        break;
      }
    }
    if (!found) {
      variables.push({
        name: varName,
        scope: "unknown",
        dataType: "unknown",
        value: "",
        error: "No result found in log",
      });
    }
  }

  return variables;
}

/**
 * Parse task list output file
 * Format: taskname version, memtype, date
 * With header: [TaskList]
 */
export function parseTaskList(content: string): TaskInfo[] {
  const tasks: TaskInfo[] = [];
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) continue; // skip headers like [TaskList]

    // Format: "TaskName Version, MemoryType, Date"
    // The name and version are space-separated, then comma-separated fields
    const commaIdx = trimmed.indexOf(",");
    if (commaIdx === -1) {
      // Just a name, no other info
      tasks.push({ name: trimmed, version: "", memoryType: "", date: "" });
      continue;
    }

    const nameVersion = trimmed.substring(0, commaIdx).trim();
    const rest = trimmed.substring(commaIdx + 1);
    const restParts = rest.split(",").map((s) => s.trim());

    // Split nameVersion by last space (name might contain spaces? unlikely for tasks)
    const spaceIdx = nameVersion.lastIndexOf(" ");
    const name = spaceIdx >= 0 ? nameVersion.substring(0, spaceIdx) : nameVersion;
    const version = spaceIdx >= 0 ? nameVersion.substring(spaceIdx + 1) : "";

    tasks.push({
      name,
      version,
      memoryType: restParts[0] || "",
      date: restParts[1] || "",
    });
  }

  return tasks;
}

/**
 * Parse module list output file
 */
export function parseModuleList(content: string): ModuleInfo[] {
  const modules: ModuleInfo[] = [];
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) continue;

    const commaIdx = trimmed.indexOf(",");
    if (commaIdx === -1) {
      modules.push({
        name: trimmed,
        version: "",
        memoryType: "",
        moduleType: "",
        date: "",
      });
      continue;
    }

    const nameVersion = trimmed.substring(0, commaIdx).trim();
    const rest = trimmed.substring(commaIdx + 1);
    const restParts = rest.split(",").map((s) => s.trim());

    const spaceIdx = nameVersion.lastIndexOf(" ");
    const name = spaceIdx >= 0 ? nameVersion.substring(0, spaceIdx) : nameVersion;
    const version = spaceIdx >= 0 ? nameVersion.substring(spaceIdx + 1) : "";

    modules.push({
      name,
      version,
      memoryType: restParts[0] || "",
      moduleType: restParts[1] || "",
      date: restParts[2] || "",
    });
  }

  return modules;
}

/**
 * Parse MemoryInfo output using INI-style section parsing.
 * Format:
 *   [SYSROM]
 *   MemorySize=507904
 *   FreeMemory=205284
 *   [ROM]
 *   FreeMemory=506888
 *   ...
 */
export function parseMemoryInfo(logContent: string): Record<string, MemorySection> {
  const memory: Record<string, MemorySection> = {
    sysrom: {},
    rom: {},
    ram: {},
    fixram: {},
  };

  const lines = logContent.split(/\r?\n/);
  let currentSection = "";

  for (const line of lines) {
    const trimmed = line.trim();

    // Section header: [SYSROM], [ROM], [RAM], [FIXRAM]
    const sectionMatch = trimmed.match(/^\[(\w+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1].toLowerCase();
      continue;
    }

    // Key=Value pairs within a section
    if (currentSection && memory[currentSection]) {
      const kvMatch = trimmed.match(/^(\w+)\s*=\s*(\d+)$/);
      if (kvMatch) {
        const key = kvMatch[1].toLowerCase();
        const value = parseInt(kvMatch[2], 10);
        if (key === "memorysize") {
          memory[currentSection].total = value;
        } else if (key === "freememory") {
          memory[currentSection].free = value;
        }
      }
    }
  }

  return memory;
}

/**
 * Parse error logbook output from ReadErrorLogBook.
 * B&R format: DD.MM.YYYY HH:MM:SS  <ErrorCode>  <Text>  [<Source>]
 * Falls back to { raw } for lines that don't match.
 */
export function parseErrorLog(content: string): Array<{
  timestamp?: string;
  errorCode?: string;
  text?: string;
  source?: string;
  raw: string;
}> {
  const entries = [];
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);

  // Pattern: DD.MM.YYYY HH:MM:SS  <code>  <text>  [<source>]
  // Code is typically 4-digit hex (e.g. F001) or decimal (e.g. 4001)
  const pattern = /^(\d{2}\.\d{2}\.\d{4}\s+\d{2}:\d{2}:\d{2})\s+([0-9A-Fa-f]+)\s+(.*?)(?:\s{2,}(\S+))?\s*$/;

  for (const line of lines) {
    const trimmed = line.trim();
    const m = trimmed.match(pattern);
    if (m) {
      entries.push({
        timestamp: m[1].replace(/\s+/, " "),
        errorCode: m[2],
        text: m[3].trim(),
        source: m[4] ?? undefined,
        raw: trimmed,
      });
    } else {
      entries.push({ raw: trimmed });
    }
  }
  return entries;
}

/**
 * Parse CheckModule result code from log
 */
export function parseCheckModuleResult(logContent: string): { code: number; description: string } {
  const codeDescriptions: Record<number, string> = {
    0: "Module versions are equal",
    9: "File is newer than PLC module",
    10: "Module missing on PLC",
    11: "File is older than PLC module",
    12: "File missing on PC",
    13: "Version is different",
    14: "Length is different",
    15: "Created timestamp is different",
    16: "Modified timestamp is different",
  };

  const lines = logContent.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    // Look for the numeric result
    const numMatch = trimmed.match(/^(\d+)$/);
    if (numMatch) {
      const code = parseInt(numMatch[1], 10);
      return {
        code,
        description: codeDescriptions[code] || `Unknown result code: ${code}`,
      };
    }
    // Look for error codes
    if (trimmed.startsWith("E#")) {
      return { code: -1, description: trimmed };
    }
  }

  return { code: -1, description: "No result found in log" };
}

/**
 * Parse HW info output file
 */
export function parseHwInfo(content: string): Record<string, string> {
  const hw: Record<string, string> = {};
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);

  for (const line of lines) {
    if (line.trim().startsWith("[")) continue;
    const colonMatch = line.match(/^(.+?)\s*[:=]\s*(.+)$/);
    if (colonMatch) {
      hw[colonMatch[1].trim()] = colonMatch[2].trim();
    }
  }

  return hw;
}

/**
 * Split a CSV-like line, handling basic quoting and brackets.
 * Commas inside [] (e.g. array indices like [0,3]) are not treated as separators.
 */
function splitCsvLine(line: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuote = false;
  let bracketDepth = 0;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuote = !inQuote;
    } else if (ch === "[" && !inQuote) {
      bracketDepth++;
      current += ch;
    } else if (ch === "]" && !inQuote) {
      bracketDepth--;
      current += ch;
    } else if (ch === "," && !inQuote && bracketDepth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}
