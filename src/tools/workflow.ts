import * as path from "path";
import { BnrConfig } from "../utils/config.js";
import { isConnected, getConnection } from "../utils/connection-state.js";
import { runBuild } from "../utils/build-runner.js";
import { parseBuildOutput } from "../utils/build-parser.js";
import { runPviTransfer, readOutputFile } from "../utils/pvi-runner.js";
import {
  generateDownloadModulePil,
  generateRestartPil,
  generateReadVariablesPil,
  generateCpuInfoPil,
  generateListTasksPil,
  generateReadErrorLogPil,
  generateOutputPath,
  cleanupFiles,
} from "../utils/pil-generator.js";
import {
  parseConnectLog,
  parseMemoryInfo,
  parseVariableList,
  parseTaskList,
  parseErrorLog,
} from "../utils/parsers.js";
import { VariableRef, PviDataType, PviMemoryType } from "../types/pvi.js";

// =========================================================================
// pvi_deploy_workflow
// =========================================================================

export const pviDeployWorkflowSchema = {
  name: "pvi_deploy_workflow",
  description:
    "Full deploy pipeline in one call: Build → Download modules → Restart → Verify variables. " +
    'For target="arsim" uses BuildAndTransfer mode (skips download/restart). ' +
    'For target="hardware" requires an active PVI connection. ' +
    "Returns per-step results so partial failures are diagnosable. confirm=true required.",
  inputSchema: {
    type: "object" as const,
    properties: {
      projectPath: {
        type: "string",
        description: "Absolute path to the .apj project file",
      },
      configuration: {
        type: "string",
        description: "Configuration name to build (default: first project configuration)",
      },
      target: {
        type: "string",
        description: '"hardware" (default) or "arsim"',
        enum: ["hardware", "arsim"],
      },
      filePaths: {
        type: "array",
        description: "Module .br files to download to PLC (hardware only, optional)",
        items: { type: "string" },
      },
      memoryType: {
        type: "string",
        description: "Target memory for download: RAM (default), ROM, SYSROM, FIXRAM",
        enum: ["RAM", "ROM", "SYSROM", "FIXRAM"],
      },
      restartMode: {
        type: "string",
        description: '"warmstart" (default), "coldstart", or "none"',
        enum: ["warmstart", "coldstart", "none"],
      },
      verifyVariables: {
        type: "array",
        description: "Variables to read back after deploy for verification",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            dataType: {
              type: "string",
              enum: [
                "BOOL", "SINT", "INT", "DINT", "USINT", "UINT", "UDINT",
                "REAL", "LREAL", "STRING", "TIME", "DATE_AND_TIME",
              ],
            },
          },
          required: ["name", "dataType"],
        },
      },
      confirm: {
        type: "boolean",
        description: "Must be true to execute (safety guard for restart step)",
      },
    },
    required: ["projectPath", "confirm"],
  },
};

export async function handleDeployWorkflow(
  args: Record<string, unknown>,
  config: BnrConfig
) {
  const projectPath = args.projectPath as string;
  const configuration = args.configuration as string | undefined;
  const target = (args.target as "hardware" | "arsim") ?? "hardware";
  const filePaths = (args.filePaths as string[]) ?? [];
  const memoryType = ((args.memoryType as string) ?? "RAM") as PviMemoryType;
  const restartMode = (args.restartMode as "warmstart" | "coldstart" | "none") ?? "warmstart";
  const verifyVariables = (args.verifyVariables as Array<{ name: string; dataType: string }>) ?? [];
  const confirm = args.confirm as boolean;

  if (!confirm) {
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ error: "confirm must be true to execute the deploy workflow." }, null, 2),
      }],
      isError: true,
    };
  }

  const steps: Record<string, unknown> = {};

  // ── Step 1: Build ────────────────────────────────────────────────────────
  const t0 = Date.now();
  const buildMode = target === "arsim" ? "BuildAndTransfer" : "Build";
  const buildResult = await runBuild({
    buildExePath: config.buildExePath,
    projectPath,
    configuration,
    buildMode,
    simulation: target === "arsim",
    timeoutMs: config.buildTimeoutMs,
  });
  const buildEntries = parseBuildOutput(buildResult.stdout + "\n" + buildResult.stderr);
  const buildErrors = buildEntries.filter((e) => e.level === "error");
  const buildWarnings = buildEntries.filter((e) => e.level === "warning");

  steps.build = {
    success: buildResult.success,
    exitCode: buildResult.exitCode,
    statusMessage: buildResult.statusMessage,
    errorCount: buildErrors.length,
    warningCount: buildWarnings.length,
    errors: buildErrors,
    durationMs: Date.now() - t0,
  };

  if (!buildResult.success) {
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ success: false, target, failedAt: "build", steps }, null, 2),
      }],
      isError: true,
    };
  }

  // ARSim: BuildAndTransfer already handled transfer — skip download/restart
  if (target === "arsim") {
    const verifyStep = await runVerify(verifyVariables, config);
    if (verifyStep) steps.verify = verifyStep;
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ success: true, target, steps }, null, 2),
      }],
    };
  }

  // ── Hardware path ─────────────────────────────────────────────────────────
  if (!isConnected()) {
    steps.download = { success: false, error: "Not connected to PLC. Use pvi_connect first." };
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ success: false, target, failedAt: "download", steps }, null, 2),
      }],
      isError: true,
    };
  }

  // ── Step 2: Download modules ──────────────────────────────────────────────
  if (filePaths.length > 0) {
    const conn = getConnection()!;
    const t2 = Date.now();
    const downloadResults: Array<{ file: string; success: boolean; error?: string }> = [];
    let allDownloaded = true;

    for (const filePath of filePaths) {
      const { pilPath } = generateDownloadModulePil(conn, filePath, memoryType, false, config.tempDir);
      const logPath = generateOutputPath(config.tempDir, "wf_dl_log");
      try {
        const r = await runPviTransfer(pilPath, logPath, config, 120000);
        const ok = r.logContent.includes("SUCCESSFUL") && !r.logContent.includes("E#");
        downloadResults.push({ file: path.basename(filePath), success: ok, error: ok ? undefined : r.errorMessage });
        if (!ok) allDownloaded = false;
      } finally {
        cleanupFiles(pilPath, logPath);
      }
    }

    steps.download = {
      success: allDownloaded,
      filesDownloaded: downloadResults.filter((r) => r.success).length,
      total: filePaths.length,
      results: downloadResults,
      durationMs: Date.now() - t2,
    };

    if (!allDownloaded) {
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({ success: false, target, failedAt: "download", steps }, null, 2),
        }],
        isError: true,
      };
    }
  }

  // ── Step 3: Restart ───────────────────────────────────────────────────────
  if (restartMode !== "none") {
    const conn = getConnection()!;
    const t3 = Date.now();
    const mode = restartMode === "coldstart" ? "Coldstart" : "Warmstart";
    const timeoutSec = 60;
    const { pilPath } = generateRestartPil(conn, mode, timeoutSec, config.tempDir);
    const logPath = generateOutputPath(config.tempDir, "wf_restart_log");
    try {
      const r = await runPviTransfer(pilPath, logPath, config, (timeoutSec + 30) * 1000);
      const ok = r.logContent.includes("SUCCESSFUL");
      steps.restart = {
        success: ok,
        mode: restartMode,
        error: ok ? undefined : r.errorMessage,
        durationMs: Date.now() - t3,
      };
      if (!ok) {
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({ success: false, target, failedAt: "restart", steps }, null, 2),
          }],
          isError: true,
        };
      }
    } finally {
      cleanupFiles(pilPath, logPath);
    }
  }

  // ── Step 4: Verify variables ──────────────────────────────────────────────
  const verifyStep = await runVerify(verifyVariables, config);
  if (verifyStep) steps.verify = verifyStep;

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({ success: true, target, steps }, null, 2),
    }],
  };
}

async function runVerify(
  verifyVariables: Array<{ name: string; dataType: string }>,
  config: BnrConfig
): Promise<Record<string, unknown> | null> {
  if (verifyVariables.length === 0 || !isConnected()) return null;

  const conn = getConnection()!;
  const t = Date.now();
  const varRefs: VariableRef[] = verifyVariables.map((v) => ({
    name: v.name,
    dataType: v.dataType as PviDataType,
  }));

  const { pilPath, outputPath } = generateReadVariablesPil(conn, varRefs, config.tempDir);
  const logPath = generateOutputPath(config.tempDir, "wf_verify_log");
  try {
    await runPviTransfer(pilPath, logPath, config);
    const content = readOutputFile(outputPath);
    const variables = parseVariableList(content);
    return { success: true, variableCount: variables.length, variables, durationMs: Date.now() - t };
  } catch (e) {
    return { success: false, error: String(e), durationMs: Date.now() - t };
  } finally {
    cleanupFiles(pilPath, outputPath, logPath);
  }
}

// =========================================================================
// pvi_health_report
// =========================================================================

export const pviHealthReportSchema = {
  name: "pvi_health_report",
  description:
    "Snapshot PLC health in one call: CPU info, task list, and recent error log. " +
    "Equivalent to running pvi_get_cpu_info + pvi_list_tasks + pvi_read_error_log together.",
  inputSchema: {
    type: "object" as const,
    properties: {
      lastNErrors: {
        type: "number",
        description: "Return only the last N error log entries (default: 10)",
      },
    },
  },
};

export async function handleHealthReport(
  args: Record<string, unknown>,
  config: BnrConfig
) {
  if (!isConnected()) {
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ error: "Not connected to PLC. Use pvi_connect first." }, null, 2),
      }],
      isError: true,
    };
  }

  const conn = getConnection()!;
  const lastNErrors = (args.lastNErrors as number) ?? 10;

  // Run all three PIL queries sequentially
  const report: Record<string, unknown> = {};

  // ── CPU Info ──────────────────────────────────────────────────────────────
  {
    const { pilPath, memOutputPath, hwOutputPath } = generateCpuInfoPil(conn, config.tempDir);
    const logPath = generateOutputPath(config.tempDir, "health_cpu_log");
    try {
      const r = await runPviTransfer(pilPath, logPath, config);
      const basic = parseConnectLog(r.logContent);
      const memory = parseMemoryInfo(r.logContent);
      report.cpu = {
        cpuType: basic.cpuType,
        arVersion: basic.arVersion,
        plcStatus: basic.plcStatus,
        memory,
      };
    } catch (e) {
      report.cpu = { error: String(e) };
    } finally {
      cleanupFiles(pilPath, memOutputPath, hwOutputPath, logPath);
    }
  }

  // ── Task List ─────────────────────────────────────────────────────────────
  {
    const { pilPath, outputPath } = generateListTasksPil(conn, config.tempDir);
    const logPath = generateOutputPath(config.tempDir, "health_task_log");
    try {
      await runPviTransfer(pilPath, logPath, config);
      const tasks = parseTaskList(readOutputFile(outputPath));
      report.tasks = { taskCount: tasks.length, tasks };
    } catch (e) {
      report.tasks = { error: String(e) };
    } finally {
      cleanupFiles(pilPath, outputPath, logPath);
    }
  }

  // ── Error Log ─────────────────────────────────────────────────────────────
  {
    const { pilPath, outputPath } = generateReadErrorLogPil(conn, config.tempDir);
    const logPath = generateOutputPath(config.tempDir, "health_err_log");
    try {
      await runPviTransfer(pilPath, logPath, config, 30000);
      const allEntries = parseErrorLog(readOutputFile(outputPath));
      const entries = lastNErrors > 0 ? allEntries.slice(-lastNErrors) : allEntries;
      report.errorLog = { totalEntries: allEntries.length, showing: entries.length, entries };
    } catch (e) {
      report.errorLog = { error: String(e) };
    } finally {
      cleanupFiles(pilPath, outputPath, logPath);
    }
  }

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify(report, null, 2),
    }],
  };
}
