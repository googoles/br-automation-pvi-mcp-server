import { BnrConfig } from "../utils/config.js";
import { getConnection, isConnected } from "../utils/connection-state.js";
import { notConnectedError } from "../utils/tool-helpers.js";
import {
  generateListVariablesPil,
  generateOutputPath,
  cleanupFiles,
} from "../utils/pil-generator.js";
import { runPviTransfer, readOutputFile } from "../utils/pvi-runner.js";
import { parseVariableList } from "../utils/parsers.js";
import {
  openDb,
  upsertVariables,
  queryVariables,
  getLastRefreshTime,
  deleteVariablesByTask,
  getVariableCount,
} from "../utils/db.js";

// ── Schemas ───────────────────────────────────────────────────────────────────

export const pviRefreshVariablesSchema = {
  name: "pvi_refresh_variables",
  description:
    "Fetch all PLC variables via PVITransfer and store them in a local SQLite database. " +
    "Run this once after connecting to build the variable index. " +
    "Subsequent queries use pvi_query_variables (fast, no PLC round-trip needed).",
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
        description: 'Task name — required when scope is "local"',
      },
      appModule: {
        type: "string",
        description: "Application module name (optional)",
      },
    },
  },
};

export const pviQueryVariablesSchema = {
  name: "pvi_query_variables",
  description:
    "Query the local SQLite variable index (populated by pvi_refresh_variables). " +
    "Fast SQL-based filtering — no PLC round-trip. " +
    "Returns name, task, scope, data type, size, last known value.",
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
        description: "Filter by task name",
      },
      namePattern: {
        type: "string",
        description: 'Substring match on variable name (e.g. "Reactor", "pH")',
      },
      dataTypeFilter: {
        type: "array",
        description: 'Only return variables of these data types (e.g. ["REAL", "BOOL"])',
        items: { type: "string" },
      },
      limit: {
        type: "number",
        description: "Max variables to return (default: 500)",
      },
      offset: {
        type: "number",
        description: "Rows to skip for pagination (default: 0)",
      },
    },
  },
};

export const pviDbStatusSchema = {
  name: "pvi_db_status",
  description:
    "Show SQLite variable database status: total variable count, last refresh time, and database path.",
  inputSchema: { type: "object" as const, properties: {} },
};

// ── Handlers ──────────────────────────────────────────────────────────────────

export async function handleRefreshVariables(
  args: Record<string, unknown>,
  config: BnrConfig
) {
  if (!isConnected()) return notConnectedError();
  const conn = getConnection()!;

  const scope = (args.scope as "all" | "global" | "local") ?? "all";
  const task = args.task as string | undefined;
  const appModule = args.appModule as string | undefined;

  if (scope === "local" && !task) {
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ error: 'Task name is required when scope is "local"' }, null, 2),
      }],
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
  const logPath = generateOutputPath(config.tempDir, "refreshvar_log");

  try {
    await runPviTransfer(pilPath, logPath, config, 60000);

    const outputContent = readOutputFile(outputPath);
    const parsed = parseVariableList(outputContent);

    const now = Date.now();
    const db = await openDb(config.dbPath);

    // Purge stale entries for this task before re-inserting
    await deleteVariablesByTask(db, task ?? null);

    const dbVars = parsed.map((v) => ({
      name: v.name,
      task: task ?? null,
      scope: v.scope ?? (task ? "local" : "global"),
      dataType: v.dataType ?? null,
      size: v.size ?? null,
      lastValue: v.value ?? null,
      updatedAt: now,
    }));

    const count = await upsertVariables(db, dbVars);

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          success: true,
          variablesUpserted: count,
          scope,
          task: task ?? null,
          refreshedAt: new Date(now).toISOString(),
          dbPath: config.dbPath,
        }, null, 2),
      }],
    };
  } finally {
    cleanupFiles(pilPath, outputPath, logPath);
  }
}

export async function handleQueryVariables(
  args: Record<string, unknown>,
  config: BnrConfig
) {
  const db = await openDb(config.dbPath);

  const total = await getVariableCount(db);
  if (total === 0) {
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          error: "Variable database is empty. Run pvi_refresh_variables first.",
        }, null, 2),
      }],
      isError: true,
    };
  }

  const { variables, total: matched } = await queryVariables(db, {
    scope: args.scope as "all" | "global" | "local" | undefined,
    task: args.task as string | undefined,
    namePattern: args.namePattern as string | undefined,
    dataTypeFilter: args.dataTypeFilter as string[] | undefined,
    limit: args.limit as number | undefined,
    offset: args.offset as number | undefined,
  });

  const limit = (args.limit as number) ?? 500;

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        variableCount: variables.length,
        totalMatched: matched,
        limited: matched > limit,
        variables: variables.map((v) => ({
          name: v.name,
          task: v.task,
          scope: v.scope,
          dataType: v.dataType,
          size: v.size,
          lastValue: v.lastValue,
          updatedAt: v.updatedAt ? new Date(v.updatedAt).toISOString() : null,
        })),
      }, null, 2),
    }],
  };
}

export async function handleDbStatus(
  _args: Record<string, unknown>,
  config: BnrConfig
) {
  const db = await openDb(config.dbPath);
  const count = await getVariableCount(db);
  const lastRefresh = await getLastRefreshTime(db);

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        dbPath: config.dbPath,
        variableCount: count,
        lastRefresh: lastRefresh ?? "never",
      }, null, 2),
    }],
  };
}
