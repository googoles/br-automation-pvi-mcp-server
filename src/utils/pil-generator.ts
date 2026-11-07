import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { ConnectionParams, VariableRef, PviMemoryType } from "../types/pvi.js";

/**
 * Sanitize a string for safe embedding inside PIL double-quoted literals.
 * Strips characters that would break PIL string parsing: double-quotes, CR, LF.
 */
function sanitizePilString(s: string): string {
  return s.replace(/["'\r\n]/g, "");
}

/**
 * Ensure path uses backslashes for PVITransfer PIL embedding.
 * When a path comes from path.join() on Windows it already has backslashes.
 * When a path comes from user input it might have forward slashes.
 * This normalizes to backslash which PVITransfer expects.
 *
 * Note: PVITransfer reads PIL files as raw text and does NOT interpret
 * escape sequences like \r \n \t in file paths.
 */
function toFwdSlash(p: string): string {
  return p.replace(/\//g, "\\");
}

/**
 * Generate a unique temporary .pil file path
 */
export function generatePilPath(tempDir: string, prefix: string): string {
  const id = crypto.randomUUID().slice(0, 8);
  return path.join(tempDir, `${prefix}_${id}.pil`);
}

/**
 * Generate a temporary output file path
 */
export function generateOutputPath(tempDir: string, prefix: string): string {
  const id = crypto.randomUUID().slice(0, 8);
  return path.join(tempDir, `${prefix}_${id}.txt`);
}

/**
 * Build the Connection command line for a .pil script
 */
function connectionLine(conn: ConnectionParams): string {
  const ip = sanitizePilString(conn.ipAddress);
  const cpuParams =
    conn.port && conn.port !== 11169
      ? `/IP=${ip} /PT=${conn.port}`
      : `/IP=${ip}`;
  return `Connection "/IF=tcpip", "${cpuParams}", "WT=${conn.waitTime}"`;
}

/**
 * Build a full variable path string with structure/array support.
 * Supports:
 *   - Simple: "varName"
 *   - Task-scoped: "taskName\varName"
 *   - App module: "AppMod::varName"
 *   - Structure member: "varName.member"
 *   - Array element: "varName[3]"
 *   - Struct array member: "varName[0].member"
 *   - Combined: "AppMod::taskName\varName[0].member"
 */
function varPath(ref: VariableRef): string {
  let p = "";
  if (ref.appModule) p += `${sanitizePilString(ref.appModule)}::`;
  if (ref.task) p += `${sanitizePilString(ref.task)}\\`;
  p += sanitizePilString(ref.name);
  if (ref.index !== undefined) p += `[${ref.index}]`;
  if (ref.member) p += `.${sanitizePilString(ref.member)}`;
  return p;
}

function writePil(pilPath: string, lines: string[]): void {
  fs.writeFileSync(pilPath, lines.join("\r\n") + "\r\n", "utf-8");
}

// =========================================================================
// Connection & CPU Info
// =========================================================================

export function generatePingPil(
  conn: ConnectionParams,
  tempDir: string
): { pilPath: string } {
  const pilPath = generatePilPath(tempDir, "ping");
  writePil(pilPath, [
    `Remark "PVI MCP Server - Ping"`,
    connectionLine(conn),
    `PLCStatus`,
  ]);
  return { pilPath };
}

export function generateConnectPil(
  conn: ConnectionParams,
  tempDir: string
): { pilPath: string; outputPath: string } {
  const pilPath = generatePilPath(tempDir, "connect");
  const outputPath = generateOutputPath(tempDir, "connect_out");
  writePil(pilPath, [
    `Remark "PVI MCP Server - Connect"`,
    connectionLine(conn),
    `CPUType`,
    `SSWVersion`,
    `PLCStatus`,
  ]);
  return { pilPath, outputPath };
}

export function generateCpuInfoPil(
  conn: ConnectionParams,
  tempDir: string
): { pilPath: string; memOutputPath: string; hwOutputPath: string } {
  const pilPath = generatePilPath(tempDir, "cpuinfo");
  const memOutputPath = generateOutputPath(tempDir, "meminfo_out");
  const hwOutputPath = generateOutputPath(tempDir, "hwinfo_out");
  writePil(pilPath, [
    `Remark "PVI MCP Server - CPU Info"`,
    connectionLine(conn),
    `CPUType`,
    `SSWVersion`,
    `PLCStatus`,
    `MemoryInfo`,
    `HWInfo "ALL", "${toFwdSlash(hwOutputPath)}"`,
  ]);
  return { pilPath, memOutputPath, hwOutputPath };
}

// =========================================================================
// Variable Operations
// =========================================================================

export function generateReadVariablesPil(
  conn: ConnectionParams,
  variables: VariableRef[],
  tempDir: string
): { pilPath: string; outputPath: string } {
  const pilPath = generatePilPath(tempDir, "readvar");
  const outputPath = generateOutputPath(tempDir, "readvar_out");
  const lines = [
    `Remark "PVI MCP Server - Read Variables"`,
    connectionLine(conn),
  ];
  for (const v of variables) {
    lines.push(
      `ReadVariable "${varPath(v)}", "${v.dataType}", "${toFwdSlash(outputPath)}", "APPEND"`
    );
  }
  writePil(pilPath, lines);
  return { pilPath, outputPath };
}

export function generateWriteVariablePil(
  conn: ConnectionParams,
  variable: VariableRef,
  value: string,
  tempDir: string
): { pilPath: string; readOutputPath: string } {
  const pilPath = generatePilPath(tempDir, "writevar");
  const readOutputPath = generateOutputPath(tempDir, "writevar_out");
  writePil(pilPath, [
    `Remark "PVI MCP Server - Write Variable"`,
    connectionLine(conn),
    `WriteVariable "${varPath(variable)}", "${variable.dataType}", "${sanitizePilString(value)}"`,
    `ReadVariable "${varPath(variable)}", "${variable.dataType}", "${toFwdSlash(readOutputPath)}"`,
  ]);
  return { pilPath, readOutputPath };
}

export function generateBatchWriteVariablesPil(
  conn: ConnectionParams,
  variables: Array<{ ref: VariableRef; value: string }>,
  tempDir: string
): { pilPath: string; outputPath: string } {
  const pilPath = generatePilPath(tempDir, "batchwrite");
  const outputPath = generateOutputPath(tempDir, "batchwrite_out");
  const lines = [
    `Remark "PVI MCP Server - Batch Write Variables"`,
    connectionLine(conn),
  ];
  for (const item of variables) {
    lines.push(
      `WriteVariable "${varPath(item.ref)}", "${item.ref.dataType}", "${sanitizePilString(item.value)}"`
    );
  }
  // Read back all values
  for (const item of variables) {
    lines.push(
      `ReadVariable "${varPath(item.ref)}", "${item.ref.dataType}", "${toFwdSlash(outputPath)}", "APPEND"`
    );
  }
  writePil(pilPath, lines);
  return { pilPath, outputPath };
}

export function generateListVariablesPil(
  conn: ConnectionParams,
  scope: "all" | "global" | "local",
  tempDir: string,
  task?: string,
  appModule?: string
): { pilPath: string; outputPath: string } {
  const pilPath = generatePilPath(tempDir, "listvar");
  const outputPath = generateOutputPath(tempDir, "listvar_out");
  const lines = [
    `Remark "PVI MCP Server - List Variables"`,
    connectionLine(conn),
  ];
  const modulePrefix = appModule ? `"${appModule}::", ` : "";
  switch (scope) {
    case "all":
      lines.push(`VariableListAll ${modulePrefix}"${toFwdSlash(outputPath)}"`);
      break;
    case "global":
      lines.push(`VariableListGlobal ${modulePrefix}"${toFwdSlash(outputPath)}"`);
      break;
    case "local":
      if (task) {
        const taskRef = appModule ? `${appModule}::${task}` : task;
        lines.push(`VariableListLocal "${taskRef}", "${toFwdSlash(outputPath)}"`);
      } else {
        lines.push(`VariableListAll ${modulePrefix}"${toFwdSlash(outputPath)}"`);
      }
      break;
  }
  writePil(pilPath, lines);
  return { pilPath, outputPath };
}

export function generateWatchReadPil(
  conn: ConnectionParams,
  variables: VariableRef[],
  tempDir: string
): { pilPath: string; outputPath: string } {
  const pilPath = generatePilPath(tempDir, "watch");
  const outputPath = generateOutputPath(tempDir, "watch_out");
  const lines = [
    `Remark "PVI MCP Server - Watch Read"`,
    connectionLine(conn),
  ];
  for (const v of variables) {
    lines.push(
      `ReadVariable "${varPath(v)}", "${v.dataType}", "${toFwdSlash(outputPath)}", "APPEND"`
    );
  }
  writePil(pilPath, lines);
  return { pilPath, outputPath };
}

// =========================================================================
// Task & Module Lists
// =========================================================================

export function generateListTasksPil(
  conn: ConnectionParams,
  tempDir: string,
  appModule?: string
): { pilPath: string; outputPath: string } {
  const pilPath = generatePilPath(tempDir, "listtask");
  const outputPath = generateOutputPath(tempDir, "listtask_out");
  const lines = [
    `Remark "PVI MCP Server - List Tasks"`,
    connectionLine(conn),
  ];
  if (appModule) {
    lines.push(`TaskList "${appModule}::", "${toFwdSlash(outputPath)}"`);
  } else {
    lines.push(`TaskList "${toFwdSlash(outputPath)}"`);
  }
  writePil(pilPath, lines);
  return { pilPath, outputPath };
}

export function generateListModulesPil(
  conn: ConnectionParams,
  tempDir: string,
  appModule?: string
): { pilPath: string; outputPath: string } {
  const pilPath = generatePilPath(tempDir, "listmod");
  const outputPath = generateOutputPath(tempDir, "listmod_out");
  const lines = [
    `Remark "PVI MCP Server - List Modules"`,
    connectionLine(conn),
  ];
  if (appModule) {
    lines.push(`ModuleList "${appModule}::", "${toFwdSlash(outputPath)}"`);
  } else {
    lines.push(`ModuleList "${toFwdSlash(outputPath)}"`);
  }
  writePil(pilPath, lines);
  return { pilPath, outputPath };
}

// =========================================================================
// Module Upload/Download
// =========================================================================

export function generateDownloadModulePil(
  conn: ConnectionParams,
  filePath: string,
  memoryType: PviMemoryType,
  check: boolean,
  tempDir: string
): { pilPath: string } {
  const pilPath = generatePilPath(tempDir, "download");
  const checkParam = check ? `, "CHECK"` : "";
  writePil(pilPath, [
    `Remark "PVI MCP Server - Download Module"`,
    connectionLine(conn),
    `Download "${toFwdSlash(filePath)}", "${memoryType}"${checkParam}`,
  ]);
  return { pilPath };
}

export function generateUploadModulePil(
  conn: ConnectionParams,
  moduleName: string,
  filePath: string,
  tempDir: string,
  appModule?: string
): { pilPath: string } {
  const pilPath = generatePilPath(tempDir, "upload");
  const modRef = appModule ? `${appModule}::${moduleName}` : moduleName;
  writePil(pilPath, [
    `Remark "PVI MCP Server - Upload Module"`,
    connectionLine(conn),
    `Upload "${modRef}", "${toFwdSlash(filePath)}"`,
  ]);
  return { pilPath };
}

export function generateCheckModulePil(
  conn: ConnectionParams,
  filePath: string,
  tempDir: string
): { pilPath: string } {
  const pilPath = generatePilPath(tempDir, "checkmod");
  writePil(pilPath, [
    `Remark "PVI MCP Server - Check Module"`,
    connectionLine(conn),
    `CheckModule "${toFwdSlash(filePath)}", "Q"`,
  ]);
  return { pilPath };
}

// =========================================================================
// PLC Restart Commands
// =========================================================================

export function generateRestartPil(
  conn: ConnectionParams,
  mode: "Coldstart" | "Warmstart" | "Diagnose",
  timeout: number,
  tempDir: string
): { pilPath: string } {
  const pilPath = generatePilPath(tempDir, mode.toLowerCase());
  writePil(pilPath, [
    `Remark "PVI MCP Server - ${mode}"`,
    connectionLine(conn),
    `${mode} "${timeout}"`,
  ]);
  return { pilPath };
}

// =========================================================================
// Error Logbook
// =========================================================================

export function generateReadErrorLogPil(
  conn: ConnectionParams,
  tempDir: string
): { pilPath: string; outputPath: string } {
  const pilPath = generatePilPath(tempDir, "errlog");
  const outputPath = generateOutputPath(tempDir, "errlog_out");
  writePil(pilPath, [
    `Remark "PVI MCP Server - Read Error Logbook"`,
    connectionLine(conn),
    `ReadErrorLogBook "${toFwdSlash(outputPath)}"`,
  ]);
  return { pilPath, outputPath };
}

// =========================================================================
// Cleanup
// =========================================================================

export function cleanupFiles(...filePaths: string[]): void {
  for (const filePath of filePaths) {
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // ignore cleanup errors
    }
  }
}
