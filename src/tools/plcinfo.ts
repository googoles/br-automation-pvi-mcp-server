import { PviConfig } from "../types/pvi.js";
import { getConnection, isConnected } from "../utils/connection-state.js";
import { notConnectedError } from "../utils/tool-helpers.js";
import {
  generateCpuInfoPil,
  generateListTasksPil,
  generateListModulesPil,
  generateReadErrorLogPil,
  generateOutputPath,
  cleanupFiles,
} from "../utils/pil-generator.js";
import { runPviTransfer, readOutputFile } from "../utils/pvi-runner.js";
import {
  parseConnectLog,
  parseMemoryInfo,
  parseHwInfo,
  parseTaskList,
  parseErrorLog,
  parseModuleList,
} from "../utils/parsers.js";

// Tool schemas
export const pviGetCpuInfoSchema = {
  name: "pvi_get_cpu_info",
  description:
    "Get PLC information including CPU type, AR version, PLC status, memory info, and hardware info.",
  inputSchema: {
    type: "object" as const,
    properties: {},
  },
};

export const pviListTasksSchema = {
  name: "pvi_list_tasks",
  description:
    "List all tasks running on the PLC. Returns task name, version, memory type, and date.",
  inputSchema: {
    type: "object" as const,
    properties: {
      appModule: {
        type: "string",
        description: "Filter by application module name (optional)",
      },
    },
  },
};

export const pviListModulesSchema = {
  name: "pvi_list_modules",
  description:
    "List all modules on the PLC including system and application modules. " +
    "Returns name, version, memory type, module type, and date.",
  inputSchema: {
    type: "object" as const,
    properties: {
      appModule: {
        type: "string",
        description: "Filter by application module name (optional)",
      },
    },
  },
};

// Handlers
export async function handleGetCpuInfo(
  _args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const { pilPath, memOutputPath, hwOutputPath } = generateCpuInfoPil(
    conn,
    config.tempDir
  );
  const logPath = generateOutputPath(config.tempDir, "cpuinfo_log");

  try {
    const result = await runPviTransfer(pilPath, logPath, config);

    // Parse basic info from log (CPUType, SSWVersion, PLCStatus)
    const basicInfo = parseConnectLog(result.logContent);

    // Parse memory info from log
    const memory = parseMemoryInfo(result.logContent);

    // Parse HW info from output file
    const hwContent = readOutputFile(hwOutputPath);
    const hardware = parseHwInfo(hwContent);

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              cpuType: basicInfo.cpuType,
              arVersion: basicInfo.arVersion,
              plcStatus: basicInfo.plcStatus,
              memory,
              hardware,
            },
            null,
            2
          ),
        },
      ],
    };
  } finally {
    cleanupFiles(pilPath, memOutputPath, hwOutputPath, logPath);
  }
}

export async function handleListTasks(
  args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const appModule = args.appModule as string | undefined;
  const { pilPath, outputPath } = generateListTasksPil(
    conn,
    config.tempDir,
    appModule
  );
  const logPath = generateOutputPath(config.tempDir, "listtask_log");

  try {
    await runPviTransfer(pilPath, logPath, config);

    const outputContent = readOutputFile(outputPath);
    const tasks = parseTaskList(outputContent);

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              appModule,
              taskCount: tasks.length,
              tasks,
            },
            null,
            2
          ),
        },
      ],
    };
  } finally {
    cleanupFiles(pilPath, outputPath, logPath);
  }
}

export async function handleListModules(
  args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const appModule = args.appModule as string | undefined;
  const { pilPath, outputPath } = generateListModulesPil(
    conn,
    config.tempDir,
    appModule
  );
  const logPath = generateOutputPath(config.tempDir, "listmod_log");

  try {
    await runPviTransfer(pilPath, logPath, config);

    const outputContent = readOutputFile(outputPath);
    const modules = parseModuleList(outputContent);

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              appModule,
              moduleCount: modules.length,
              modules,
            },
            null,
            2
          ),
        },
      ],
    };
  } finally {
    cleanupFiles(pilPath, outputPath, logPath);
  }
}

// =========================================================================
// Error Logbook
// =========================================================================

export const pviReadErrorLogSchema = {
  name: "pvi_read_error_log",
  description:
    "Read the PLC error logbook. Returns error entries with timestamps and error codes.",
  inputSchema: {
    type: "object" as const,
    properties: {},
  },
};

export async function handleReadErrorLog(
  _args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const { pilPath, outputPath } = generateReadErrorLogPil(conn, config.tempDir);
  const logPath = generateOutputPath(config.tempDir, "errlog_log");

  try {
    await runPviTransfer(pilPath, logPath, config, 30000);

    const outputContent = readOutputFile(outputPath);
    const entries = parseErrorLog(outputContent);

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              entryCount: entries.length,
              entries,
            },
            null,
            2
          ),
        },
      ],
    };
  } finally {
    cleanupFiles(pilPath, outputPath, logPath);
  }
}
