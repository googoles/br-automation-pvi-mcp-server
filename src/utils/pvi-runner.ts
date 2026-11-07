import { execFile } from "child_process";
import * as fs from "fs";
import { PviConfig } from "../types/pvi.js";

export interface PviRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  logContent: string;
  success: boolean;
  errorMessage?: string;
}

/**
 * Execute a PVITransfer .pil script in silent mode
 */
export function runPviTransfer(
  pilPath: string,
  logPath: string,
  config: PviConfig,
  timeoutMs = 30000
): Promise<PviRunResult> {
  if (!config.transferExePath) {
    return Promise.resolve({
      exitCode: -1,
      stdout: "",
      stderr: "",
      logContent: "",
      success: false,
      errorMessage:
        "PVITransfer.exe path not configured. Set PVI_TRANSFER_EXE environment variable or ensure B&R PVI is installed.",
    });
  }

  if (!fs.existsSync(config.transferExePath)) {
    return Promise.resolve({
      exitCode: -1,
      stdout: "",
      stderr: "",
      logContent: "",
      success: false,
      errorMessage: `PVITransfer.exe not found at: ${config.transferExePath}`,
    });
  }

  return new Promise((resolve) => {
    const args = ["-silent", `-${pilPath}`, `-${logPath}`];

    execFile(
      config.transferExePath,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        let exitCode = 0;
        if (error && "code" in error && typeof error.code === "number") {
          exitCode = error.code;
        } else if (error) {
          resolve({
            exitCode: -1,
            stdout: stdout ?? "",
            stderr: stderr ?? error.message,
            logContent: readLogSafe(logPath),
            success: false,
            errorMessage: `PVITransfer process error: ${error.message}`,
          });
          return;
        }

        const logContent = readLogSafe(logPath);

        resolve({
          exitCode,
          stdout: stdout ?? "",
          stderr: stderr ?? "",
          logContent,
          success: exitCode === 0,
          errorMessage:
            exitCode !== 0
              ? `PVITransfer exited with code ${exitCode}`
              : undefined,
        });
      }
    );
  });
}

/**
 * Read a file safely, returning empty string on error
 */
function readLogSafe(filePath: string): string {
  try {
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, "utf-8");
    }
  } catch {
    // ignore
  }
  return "";
}

/**
 * Read an output file safely
 */
export function readOutputFile(filePath: string): string {
  try {
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, "utf-8");
    }
  } catch {
    // ignore
  }
  return "";
}
