import { PviConfig, VariableRef, PviDataType } from "../types/pvi.js";
import { getConnection, isConnected } from "../utils/connection-state.js";
import {
  generateReadVariablesPil,
  generateWriteVariablePil,
  generateBatchWriteVariablesPil,
  generateListVariablesPil,
  generateOutputPath,
  cleanupFiles,
} from "../utils/pil-generator.js";
import { runPviTransfer, readOutputFile } from "../utils/pvi-runner.js";
import {
  parseVariableList,
  parseReadVariableLog,
} from "../utils/parsers.js";

// Tool schemas
export const pviReadVariableSchema = {
  name: "pvi_read_variable",
  description:
    "Read one or more PLC process variables. Supports global, local (task-scoped), structure members, and array elements. " +
    'Examples: simple "gTemp", struct "stSensor" with member "rValue", array with index 3, struct array "aSensors" index 0 member "rValue".',
  inputSchema: {
    type: "object" as const,
    properties: {
      variables: {
        type: "array",
        description: "Array of variables to read",
        items: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description: 'Variable name (e.g. "gTemp_Actual", "stSensor", "aIntArray")',
            },
            dataType: {
              type: "string",
              description: "Data type of the value being read",
              enum: [
                "BOOL", "SINT", "INT", "DINT", "USINT", "UINT", "UDINT",
                "REAL", "STRING", "TIME", "DATE_AND_TIME",
              ],
            },
            task: {
              type: "string",
              description: "Task name for local variables (optional)",
            },
            appModule: {
              type: "string",
              description: "Application module name (optional)",
            },
            member: {
              type: "string",
              description: 'Structure member via dot notation (e.g. "rValue", "aSensors[0].rValue")',
            },
            index: {
              type: "number",
              description: "Array index (e.g. 3 for myArray[3])",
            },
          },
          required: ["name", "dataType"],
        },
        minItems: 1,
      },
    },
    required: ["variables"],
  },
};

export const pviWriteVariableSchema = {
  name: "pvi_write_variable",
  description:
    "Write a value to a PLC process variable. Use with caution on production systems. " +
    'Reads back the value after writing to confirm. Supports types like BOOL ("TRUE"/"FALSE"), INT ("134"), REAL ("3.14"), STRING ("hello").',
  inputSchema: {
    type: "object" as const,
    properties: {
      name: {
        type: "string",
        description: "Variable name",
      },
      dataType: {
        type: "string",
        description: "Data type",
        enum: [
          "BOOL", "SINT", "INT", "DINT", "USINT", "UINT", "UDINT",
          "REAL", "STRING", "TIME", "DATE_AND_TIME",
        ],
      },
      value: {
        type: "string",
        description:
          'Value to write (e.g. "134", "TRUE", "3.14", "Hello", "T#3d_5h")',
      },
      task: {
        type: "string",
        description: "Task name for local variables (optional)",
      },
      appModule: {
        type: "string",
        description: "Application module name (optional)",
      },
      member: {
        type: "string",
        description: 'Structure member (e.g. "rValue")',
      },
      index: {
        type: "number",
        description: "Array index (e.g. 3)",
      },
    },
    required: ["name", "dataType", "value"],
  },
};

export const pviListVariablesSchema = {
  name: "pvi_list_variables",
  description:
    "List available PLC variables. Can list all variables, global only, or local variables for a specific task. " +
    "Returns name, scope, data type, size, and current value.",
  inputSchema: {
    type: "object" as const,
    properties: {
      scope: {
        type: "string",
        description: '"all", "global", or "local" (default: "all")',
        enum: ["all", "global", "local"],
      },
      task: {
        type: "string",
        description: 'Task name (required when scope is "local")',
      },
      appModule: {
        type: "string",
        description: "Application module name (optional)",
      },
    },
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
export async function handleReadVariable(
  args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const rawVars = args.variables as Array<{
    name: string;
    dataType: string;
    task?: string;
    appModule?: string;
    member?: string;
    index?: number;
  }>;

  const variables: VariableRef[] = rawVars.map((v) => ({
    name: v.name,
    dataType: v.dataType as PviDataType,
    task: v.task,
    appModule: v.appModule,
    member: v.member,
    index: v.index,
  }));

  const { pilPath, outputPath } = generateReadVariablesPil(
    conn,
    variables,
    config.tempDir
  );
  const logPath = generateOutputPath(config.tempDir, "readvar_log");

  try {
    const result = await runPviTransfer(pilPath, logPath, config);

    // Try output file first (file-based results)
    const outputContent = readOutputFile(outputPath);
    let parsedVars;
    if (outputContent.trim().length > 0) {
      parsedVars = parseVariableList(outputContent);
    } else {
      // Fall back to log-based parsing
      parsedVars = parseReadVariableLog(
        result.logContent,
        variables.map((v) => v.name)
      );
    }

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              variableCount: parsedVars.length,
              variables: parsedVars,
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

export async function handleWriteVariable(
  args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const variable: VariableRef = {
    name: args.name as string,
    dataType: args.dataType as PviDataType,
    task: args.task as string | undefined,
    appModule: args.appModule as string | undefined,
    member: args.member as string | undefined,
    index: args.index as number | undefined,
  };
  const value = args.value as string;

  const { pilPath, readOutputPath } = generateWriteVariablePil(
    conn,
    variable,
    value,
    config.tempDir
  );
  const logPath = generateOutputPath(config.tempDir, "writevar_log");

  try {
    const result = await runPviTransfer(pilPath, logPath, config);

    // Check log for write result and read-back
    const outputContent = readOutputFile(readOutputPath);
    const readBackVars = outputContent.trim().length > 0
      ? parseVariableList(outputContent)
      : parseReadVariableLog(result.logContent, [variable.name]);

    const readBackValue = readBackVars[0]?.value ?? "unknown";
    const writeError = result.logContent.includes("E#")
      ? result.logContent
          .split(/\r?\n/)
          .find((l) => l.trim().startsWith("E#"))
      : undefined;

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              success: !writeError,
              variable: variable.name,
              requestedValue: value,
              currentValue: readBackValue,
              error: writeError,
            },
            null,
            2
          ),
        },
      ],
    };
  } finally {
    cleanupFiles(pilPath, readOutputPath, logPath);
  }
}

export async function handleListVariables(
  args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const scope = (args.scope as "all" | "global" | "local") ?? "all";
  const task = args.task as string | undefined;
  const appModule = args.appModule as string | undefined;

  if (scope === "local" && !task) {
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            { error: 'Task name is required when scope is "local"' },
            null,
            2
          ),
        },
      ],
      isError: true,
    };
  }

  const { pilPath, outputPath } = generateListVariablesPil(
    conn,
    scope,
    config.tempDir,
    task,
    appModule
  );
  const logPath = generateOutputPath(config.tempDir, "listvar_log");

  try {
    await runPviTransfer(pilPath, logPath, config, 60000);

    const outputContent = readOutputFile(outputPath);
    const variables = parseVariableList(outputContent);

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              scope,
              task,
              appModule,
              variableCount: variables.length,
              variables,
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
// Batch Write
// =========================================================================

export const pviWriteVariablesBatchSchema = {
  name: "pvi_write_variables_batch",
  description:
    "Write multiple PLC variables in a single operation. Each variable is written sequentially, " +
    "then all are read back to confirm. Supports structure members and array elements.",
  inputSchema: {
    type: "object" as const,
    properties: {
      variables: {
        type: "array",
        description: "Array of variables to write",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Variable name" },
            dataType: {
              type: "string",
              description: "Data type",
              enum: [
                "BOOL", "SINT", "INT", "DINT", "USINT", "UINT", "UDINT",
                "REAL", "STRING", "TIME", "DATE_AND_TIME",
              ],
            },
            value: { type: "string", description: "Value to write" },
            task: { type: "string", description: "Task name (optional)" },
            appModule: { type: "string", description: "App module (optional)" },
            member: { type: "string", description: "Structure member (optional)" },
            index: { type: "number", description: "Array index (optional)" },
          },
          required: ["name", "dataType", "value"],
        },
        minItems: 1,
      },
    },
    required: ["variables"],
  },
};

export async function handleWriteVariablesBatch(
  args: Record<string, unknown>,
  config: PviConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const rawVars = args.variables as Array<{
    name: string;
    dataType: string;
    value: string;
    task?: string;
    appModule?: string;
    member?: string;
    index?: number;
  }>;

  const items = rawVars.map((v) => ({
    ref: {
      name: v.name,
      dataType: v.dataType as PviDataType,
      task: v.task,
      appModule: v.appModule,
      member: v.member,
      index: v.index,
    } as VariableRef,
    value: v.value,
  }));

  const { pilPath, outputPath } = generateBatchWriteVariablesPil(
    conn,
    items,
    config.tempDir
  );
  const logPath = generateOutputPath(config.tempDir, "batchwrite_log");

  try {
    const result = await runPviTransfer(pilPath, logPath, config);

    const outputContent = readOutputFile(outputPath);
    const readBackVars =
      outputContent.trim().length > 0
        ? parseVariableList(outputContent)
        : [];

    const results = items.map((item, idx) => ({
      variable: item.ref.name,
      requestedValue: item.value,
      currentValue: readBackVars[idx]?.value ?? "unknown",
    }));

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              success: !result.logContent.includes("E#"),
              variablesWritten: items.length,
              results,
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
