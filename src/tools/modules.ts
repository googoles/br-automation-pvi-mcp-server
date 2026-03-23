import { PviConfig, PviMemoryType } from "../types/pvi.js";
import { getConnection, isConnected } from "../utils/connection-state.js";
import {
  generateDownloadModulePil,
  generateUploadModulePil,
  generateCheckModulePil,
  generateOutputPath,
  cleanupFiles,
} from "../utils/pil-generator.js";
import { runPviTransfer } from "../utils/pvi-runner.js";
import { parseCheckModuleResult } from "../utils/parsers.js";

// Tool schemas
export const pviDownloadModuleSchema = {
  name: "pvi_download_module",
  description:
    "Transfer a module file (.br) from the PC to the PLC. " +
    "Use CHECK option to verify before transferring. Memory types: RAM, ROM, SYSROM, FIXRAM.",
  inputSchema: {
    type: "object" as const,
    properties: {
      filePath: {
        type: "string",
        description: 'Absolute path to the module file (e.g. "C:\\Modules\\task1.br")',
      },
      memoryType: {
        type: "string",
        description: "Target memory: RAM, ROM, SYSROM, FIXRAM",
        enum: ["RAM", "ROM", "SYSROM", "FIXRAM"],
      },
      check: {
        type: "boolean",
        description: "Verify module before transfer (default: false)",
      },
    },
    required: ["filePath", "memoryType"],
  },
};

export const pviUploadModuleSchema = {
  name: "pvi_upload_module",
  description:
    "Read a module from the PLC and save it to a file on the PC.",
  inputSchema: {
    type: "object" as const,
    properties: {
      moduleName: {
        type: "string",
        description: "Name of the module on the PLC",
      },
      filePath: {
        type: "string",
        description: "Absolute path to save the module file",
      },
      appModule: {
        type: "string",
        description: "Application module name (optional)",
      },
    },
    required: ["moduleName", "filePath"],
  },
};

export const pviCheckModuleSchema = {
  name: "pvi_check_module",
  description:
    "Compare a local module file with the version on the PLC. " +
    "Returns: 0=equal, 9=file newer, 10=missing on PLC, 11=file older, 12=file missing, 13-16=other differences.",
  inputSchema: {
    type: "object" as const,
    properties: {
      filePath: {
        type: "string",
        description: "Absolute path to the module file to compare",
      },
    },
    required: ["filePath"],
  },
};

function notConnectedError() {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          { error: "Not connected to PLC. Use pvi_connect first." },
          null,
          2
        ),
      },
    ],
    isError: true,
  };
}

// Handlers
export async function handleDownloadModule(
  args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const filePath = args.filePath as string;
  const memoryType = args.memoryType as PviMemoryType;
  const check = (args.check as boolean) ?? false;

  const { pilPath } = generateDownloadModulePil(
    conn,
    filePath,
    memoryType,
    check,
    config.tempDir
  );
  const logPath = generateOutputPath(config.tempDir, "download_log");

  try {
    const result = await runPviTransfer(pilPath, logPath, config, 120000);

    const success = result.logContent.includes("SUCCESSFUL") && !result.logContent.includes("E#");

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              success,
              filePath,
              memoryType,
              checked: check,
              error: success ? undefined : result.errorMessage || result.logContent,
            },
            null,
            2
          ),
        },
      ],
    };
  } finally {
    cleanupFiles(pilPath, logPath);
  }
}

export async function handleUploadModule(
  args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const moduleName = args.moduleName as string;
  const filePath = args.filePath as string;
  const appModule = args.appModule as string | undefined;

  const { pilPath } = generateUploadModulePil(
    conn,
    moduleName,
    filePath,
    config.tempDir,
    appModule
  );
  const logPath = generateOutputPath(config.tempDir, "upload_log");

  try {
    const result = await runPviTransfer(pilPath, logPath, config, 120000);

    const success = result.logContent.includes("SUCCESSFUL") && !result.logContent.includes("E#");

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              success,
              moduleName,
              filePath,
              error: success ? undefined : result.errorMessage || result.logContent,
            },
            null,
            2
          ),
        },
      ],
    };
  } finally {
    cleanupFiles(pilPath, logPath);
  }
}

export async function handleCheckModule(
  args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const filePath = args.filePath as string;

  const { pilPath } = generateCheckModulePil(conn, filePath, config.tempDir);
  const logPath = generateOutputPath(config.tempDir, "checkmod_log");

  try {
    const result = await runPviTransfer(pilPath, logPath, config);
    const checkResult = parseCheckModuleResult(result.logContent);

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              filePath,
              resultCode: checkResult.code,
              description: checkResult.description,
            },
            null,
            2
          ),
        },
      ],
    };
  } finally {
    cleanupFiles(pilPath, logPath);
  }
}
