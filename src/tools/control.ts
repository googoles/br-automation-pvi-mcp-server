import { PviConfig } from "../types/pvi.js";
import { getConnection, isConnected } from "../utils/connection-state.js";
import {
  generateRestartPil,
  generateOutputPath,
  cleanupFiles,
} from "../utils/pil-generator.js";
import { runPviTransfer } from "../utils/pvi-runner.js";

// Tool schemas
export const pviColdstartSchema = {
  name: "pvi_coldstart",
  description:
    "Cold restart the PLC. Clears all non-retained variables. " +
    "CAUTION: This will stop all running programs. Set confirm=true to execute.",
  inputSchema: {
    type: "object" as const,
    properties: {
      confirm: {
        type: "boolean",
        description: "Must be true to execute (safety guard)",
      },
      timeout: {
        type: "number",
        description: "Timeout in seconds (default: 60)",
      },
    },
    required: ["confirm"],
  },
};

export const pviWarmstartSchema = {
  name: "pvi_warmstart",
  description:
    "Warm restart the PLC. Retained variables are preserved. " +
    "CAUTION: This will restart all programs. Set confirm=true to execute.",
  inputSchema: {
    type: "object" as const,
    properties: {
      confirm: {
        type: "boolean",
        description: "Must be true to execute (safety guard)",
      },
      timeout: {
        type: "number",
        description: "Timeout in seconds (default: 60)",
      },
    },
    required: ["confirm"],
  },
};

export const pviDiagnosticsSchema = {
  name: "pvi_diagnostics",
  description:
    "Enter diagnostics mode on the PLC. All tasks are stopped but modules remain loaded. " +
    "CAUTION: This will stop task execution. Set confirm=true to execute.",
  inputSchema: {
    type: "object" as const,
    properties: {
      confirm: {
        type: "boolean",
        description: "Must be true to execute (safety guard)",
      },
      timeout: {
        type: "number",
        description: "Timeout in seconds (default: 60)",
      },
    },
    required: ["confirm"],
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

async function handleRestart(
  mode: "Coldstart" | "Warmstart" | "Diagnose",
  args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();

  const confirm = args.confirm as boolean;
  if (!confirm) {
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              error: `Safety guard: set confirm=true to execute ${mode}. This will affect the running PLC.`,
            },
            null,
            2
          ),
        },
      ],
      isError: true,
    };
  }

  const conn = getConnection()!;
  const timeout = (args.timeout as number) ?? 60;

  const { pilPath } = generateRestartPil(conn, mode, timeout, config.tempDir);
  const logPath = generateOutputPath(config.tempDir, `${mode.toLowerCase()}_log`);

  try {
    const result = await runPviTransfer(pilPath, logPath, config, (timeout + 30) * 1000);

    const success = result.logContent.includes("SUCCESSFUL");

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              command: mode,
              success,
              timeout,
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

export async function handleColdstart(
  args: Record<string, unknown>,
  config: PviConfig
) {
  return handleRestart("Coldstart", args, config);
}

export async function handleWarmstart(
  args: Record<string, unknown>,
  config: PviConfig
) {
  return handleRestart("Warmstart", args, config);
}

export async function handleDiagnostics(
  args: Record<string, unknown>,
  config: PviConfig
) {
  return handleRestart("Diagnose", args, config);
}
