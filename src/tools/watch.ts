import * as fs from "fs";
import { PviConfig, VariableRef, PviDataType } from "../types/pvi.js";
import { getConnection, isConnected } from "../utils/connection-state.js";
import { notConnectedError } from "../utils/tool-helpers.js";
import {
  generateWatchReadPil,
  generateOutputPath,
  cleanupFiles,
} from "../utils/pil-generator.js";
import { runPviTransfer, readOutputFile } from "../utils/pvi-runner.js";
import { parseVariableList } from "../utils/parsers.js";
import {
  createWatchSession,
  addSample,
  getWatchSession,
  stopWatchSession,
  setWatchTimer,
  removeWatchSession,
  listWatchSessions,
} from "../utils/trend-buffer.js";
import {
  openDb,
  upsertWatchSession,
  updateWatchSessionStopped,
  insertTrendSamplesBatch,
  getTrendSamplesFromDb,
  getWatchSessionFromDb,
  listWatchSessionsFromDb,
  deleteWatchSession,
} from "../utils/db.js";

// Tool schemas
export const pviWatchVariablesSchema = {
  name: "pvi_watch_variables",
  description:
    "Start monitoring PLC variables at a regular interval for trending. " +
    "Returns a watch ID for retrieving collected data. Maximum 50 variables per watch.",
  inputSchema: {
    type: "object" as const,
    properties: {
      variables: {
        type: "array",
        description: "Variables to monitor",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Variable name" },
            dataType: {
              type: "string",
              description: "Data type",
              enum: [
                "BOOL", "SINT", "INT", "DINT", "USINT", "UINT", "UDINT",
                "REAL", "LREAL", "STRING", "TIME", "DATE_AND_TIME",
              ],
            },
            task: { type: "string", description: "Task name (optional)" },
            appModule: {
              type: "string",
              description: "App module (optional)",
            },
          },
          required: ["name", "dataType"],
        },
        minItems: 1,
        maxItems: 50,
      },
      intervalMs: {
        type: "number",
        description: "Polling interval in milliseconds (default: 1000, min: 500)",
      },
      maxSamples: {
        type: "number",
        description: "Max samples to keep in buffer (default: 3600)",
      },
    },
    required: ["variables"],
  },
};

export const pviGetTrendDataSchema = {
  name: "pvi_get_trend_data",
  description:
    "Get collected trend data from a variable watch session. " +
    "Returns timestamped values for all watched variables.",
  inputSchema: {
    type: "object" as const,
    properties: {
      watchId: {
        type: "string",
        description: "Watch session ID from pvi_watch_variables",
      },
      lastN: {
        type: "number",
        description: "Return only the last N samples (default: all)",
      },
      since: {
        type: "string",
        description: "ISO timestamp - return samples after this time",
      },
      format: {
        type: "string",
        description: '"table" or "series" (default: "table")',
        enum: ["table", "series"],
      },
    },
    required: ["watchId"],
  },
};

export const pviStopWatchSchema = {
  name: "pvi_stop_watch",
  description:
    "Stop an active variable watch session. Trend data remains available until cleared or server restarts.",
  inputSchema: {
    type: "object" as const,
    properties: {
      watchId: {
        type: "string",
        description: "Watch session ID",
      },
      clearData: {
        type: "boolean",
        description: "Also clear collected trend data (default: false)",
      },
    },
    required: ["watchId"],
  },
};

// Handlers
export async function handleWatchVariables(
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
  }>;

  const variables: VariableRef[] = rawVars.map((v) => ({
    name: v.name,
    dataType: v.dataType as PviDataType,
    task: v.task,
    appModule: v.appModule,
  }));

  const intervalMs = Math.max((args.intervalMs as number) ?? 1000, 500);
  const maxSamples = (args.maxSamples as number) ?? config.watchMaxSamples;

  const session = createWatchSession(variables, intervalMs, maxSamples);

  // Persist session metadata to SQLite
  try {
    const db = await openDb(config.dbPath);
    await upsertWatchSession(db, {
      id: session.id,
      variables: JSON.stringify(variables),
      intervalMs,
      maxSamples,
      startedAt: session.startedAt,
      stoppedAt: null,
    });
  } catch { /* non-fatal */ }

  // Start polling loop
  const timer = setInterval(async () => {
    if (!isConnected()) return;

    const { pilPath, outputPath } = generateWatchReadPil(
      conn,
      variables,
      config.tempDir
    );
    const logPath = generateOutputPath(config.tempDir, "watch_log");

    try {
      await runPviTransfer(pilPath, logPath, config, 10000);

      const outputContent = readOutputFile(outputPath);
      if (outputContent.trim().length > 0) {
        const parsedVars = parseVariableList(outputContent);
        const values: Record<string, string> = {};
        for (const pv of parsedVars) {
          values[pv.name] = pv.value;
        }
        addSample(session.id, values);
      }
    } catch {
      // Skip failed reads in watch mode
    } finally {
      cleanupFiles(pilPath, outputPath, logPath);
    }
  }, intervalMs);

  setWatchTimer(session.id, timer);

  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          {
            watchId: session.id,
            variableCount: variables.length,
            variables: variables.map((v) => v.name),
            intervalMs,
            maxSamples,
            status: "started",
          },
          null,
          2
        ),
      },
    ],
  };
}

export async function handleGetTrendData(args: Record<string, unknown>, config: PviConfig) {
  const watchId = args.watchId as string;
  const lastN = args.lastN as number | undefined;
  const since = args.since as string | undefined;
  const format = (args.format as "table" | "series") ?? "table";
  const sinceTs = since ? new Date(since).getTime() : undefined;

  // Try in-memory first
  const session = getWatchSession(watchId);

  if (!session) {
    // Fall back to SQLite for stopped/expired sessions
    try {
      const db = await openDb(config.dbPath);
      const dbSession = await getWatchSessionFromDb(db, watchId);
      if (!dbSession) {
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ error: `Watch session not found: ${watchId}` }, null, 2) }],
          isError: true,
        };
      }
      const samples = await getTrendSamplesFromDb(db, watchId, { lastN, since: sinceTs });
      const variables: VariableRef[] = JSON.parse(dbSession.variables);
      const duration = ((dbSession.stoppedAt ?? Date.now()) - dbSession.startedAt) / 1000;
      return formatTrendResult(watchId, false, duration, samples, variables, format);
    } catch {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ error: `Watch session not found: ${watchId}` }, null, 2) }],
        isError: true,
      };
    }
  }

  let samples = [...session.samples];

  // Filter by time
  if (sinceTs) {
    samples = samples.filter((s) => s.timestamp >= sinceTs);
  }

  // Limit to last N
  if (lastN && lastN > 0 && samples.length > lastN) {
    samples = samples.slice(-lastN);
  }

  const isActive = session.timer !== null;
  const duration = ((session.stoppedAt ?? Date.now()) - session.startedAt) / 1000;
  return formatTrendResult(watchId, isActive, duration, samples, session.variables, format);
}

function formatTrendResult(
  watchId: string,
  isActive: boolean,
  duration: number,
  samples: Array<{ timestamp: number; values: Record<string, string> }>,
  variables: VariableRef[],
  format: "table" | "series"
) {
  if (format === "series") {
    const series: Record<string, Array<{ timestamp: number; value: string }>> = {};
    for (const varRef of variables) series[varRef.name] = [];
    for (const sample of samples) {
      for (const [name, value] of Object.entries(sample.values)) {
        if (!series[name]) series[name] = [];
        series[name].push({ timestamp: sample.timestamp, value });
      }
    }
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ watchId, active: isActive, durationSeconds: Math.round(duration), sampleCount: samples.length, series }, null, 2),
      }],
    };
  }

  // Table format (default)
  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        watchId,
        active: isActive,
        durationSeconds: Math.round(duration),
        sampleCount: samples.length,
        variables: variables.map((v) => v.name),
        samples: samples.map((s) => ({
          timestamp: new Date(s.timestamp).toISOString(),
          values: s.values,
        })),
      }, null, 2),
    }],
  };
}

export async function handleStopWatch(args: Record<string, unknown>, config: PviConfig) {
  const watchId = args.watchId as string;
  const clearData = (args.clearData as boolean) ?? false;

  const session = stopWatchSession(watchId);
  if (!session) {
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ error: `Watch session not found: ${watchId}` }, null, 2),
      }],
      isError: true,
    };
  }

  const samplesCollected = session.samples.length;
  const stoppedAt = session.stoppedAt ?? Date.now();
  const duration = (stoppedAt - session.startedAt) / 1000;

  // Flush samples + mark stopped in SQLite
  try {
    const db = await openDb(config.dbPath);
    await insertTrendSamplesBatch(db, watchId, session.samples);
    await updateWatchSessionStopped(db, watchId, stoppedAt);
  } catch { /* non-fatal */ }

  if (clearData) {
    removeWatchSession(watchId);
    try {
      const db = await openDb(config.dbPath);
      await deleteWatchSession(db, watchId);
    } catch { /* non-fatal */ }
  }

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        watchId,
        stopped: true,
        samplesCollected,
        durationSeconds: Math.round(duration),
        dataCleared: clearData,
        persistedToDb: !clearData,
      }, null, 2),
    }],
  };
}

// =========================================================================
// List Sessions
// =========================================================================

export const pviListWatchSessionsSchema = {
  name: "pvi_list_watch_sessions",
  description:
    "List all active and stopped variable watch sessions. Shows session IDs, variable names, sample counts, and status.",
  inputSchema: {
    type: "object" as const,
    properties: {},
  },
};

export async function handleListWatchSessions(config?: PviConfig) {
  const inMemory = listWatchSessions();
  const inMemoryIds = new Set(inMemory.map((s) => s.id));

  let dbSessions: Array<{ id: string; active: boolean; variableCount: number; variables: string[]; intervalMs: number; sampleCount: number; startedAt: string; stoppedAt?: string; source: string }> = [];

  if (config) {
    try {
      const db = await openDb(config.dbPath);
      const rows = await listWatchSessionsFromDb(db);
      dbSessions = rows
        .filter((r) => !inMemoryIds.has(r.id))  // skip ones already in memory
        .map((r) => {
          const vars: VariableRef[] = JSON.parse(r.variables);
          return {
            id: r.id,
            active: false,
            variableCount: vars.length,
            variables: vars.map((v) => v.name),
            intervalMs: r.intervalMs,
            sampleCount: r.sampleCount,
            startedAt: new Date(r.startedAt).toISOString(),
            stoppedAt: r.stoppedAt ? new Date(r.stoppedAt).toISOString() : undefined,
            source: "sqlite",
          };
        });
    } catch { /* non-fatal */ }
  }

  const allSessions = [
    ...inMemory.map((s) => ({ ...s, source: "memory" })),
    ...dbSessions,
  ];

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        sessionCount: allSessions.length,
        activeSessions: allSessions.filter((s) => s.active).length,
        sessions: allSessions,
      }, null, 2),
    }],
  };
}

// =========================================================================
// CSV Export
// =========================================================================

export const pviExportCsvSchema = {
  name: "pvi_export_csv",
  description:
    "Export trend data from a watch session to a CSV file. " +
    "Columns: timestamp + one column per variable.",
  inputSchema: {
    type: "object" as const,
    properties: {
      watchId: { type: "string", description: "Watch session ID" },
      filePath: { type: "string", description: "Absolute path for CSV output file" },
      lastN: { type: "number", description: "Export only last N samples (default: all)" },
    },
    required: ["watchId", "filePath"],
  },
};

export async function handleExportCsv(args: Record<string, unknown>, config: PviConfig) {
  const watchId = args.watchId as string;
  const filePath = args.filePath as string;
  const lastN = args.lastN as number | undefined;

  const session = getWatchSession(watchId);
  let samples: Array<{ timestamp: number; values: Record<string, string> }>;
  let varNames: string[];

  if (session) {
    let s = [...session.samples];
    if (lastN && lastN > 0 && s.length > lastN) s = s.slice(-lastN);
    samples = s;
    varNames = session.variables.map((v) => v.name);
  } else {
    // Fall back to SQLite
    try {
      const db = await openDb(config.dbPath);
      const dbSession = await getWatchSessionFromDb(db, watchId);
      if (!dbSession) {
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({ error: `Watch not found: ${watchId}` }, null, 2),
          }],
          isError: true,
        };
      }
      samples = await getTrendSamplesFromDb(db, watchId, { lastN });
      const vars: VariableRef[] = JSON.parse(dbSession.variables);
      varNames = vars.map((v) => v.name);
    } catch {
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({ error: `Watch not found: ${watchId}` }, null, 2),
        }],
        isError: true,
      };
    }
  }

  // Build CSV
  const header = ["timestamp", ...varNames].join(",");
  const rows = samples.map((s) => {
    const ts = new Date(s.timestamp).toISOString();
    const vals = varNames.map((n) => s.values[n] ?? "").join(",");
    return `${ts},${vals}`;
  });

  const csv = [header, ...rows].join("\r\n") + "\r\n";
  fs.writeFileSync(filePath, csv, "utf-8");

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        exported: true,
        filePath,
        sampleCount: samples.length,
        variableCount: varNames.length,
        fileSizeBytes: Buffer.byteLength(csv),
      }, null, 2),
    }],
  };
}

// =========================================================================
// Dashboard
// =========================================================================

export const pviDashboardSchema = {
  name: "pvi_dashboard",
  description:
    "Start a simple web dashboard for live trend visualization. " +
    "Opens a local HTTP server with a Chart.js-based trend chart that auto-refreshes.",
  inputSchema: {
    type: "object" as const,
    properties: {
      port: { type: "number", description: "HTTP port (default: 3333)" },
      watchId: { type: "string", description: "Watch session ID to display" },
    },
    required: ["watchId"],
  },
};

import * as http from "http";

let dashboardServer: http.Server | null = null;
let dashboardWatchId: string | null = null;

export async function handleDashboard(args: Record<string, unknown>) {
  const port = (args.port as number) ?? 3333;
  const watchId = args.watchId as string;

  const session = getWatchSession(watchId);
  if (!session) {
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ error: `Watch not found: ${watchId}` }, null, 2),
      }],
      isError: true,
    };
  }

  dashboardWatchId = watchId;

  // Stop existing server
  if (dashboardServer) {
    dashboardServer.close();
    dashboardServer = null;
  }

  dashboardServer = http.createServer((req, res) => {
    if (req.url === "/api/data") {
      // JSON API for trend data
      const sess = dashboardWatchId ? getWatchSession(dashboardWatchId) : null;
      if (!sess) {
        res.writeHead(404);
        res.end(JSON.stringify({ error: "no watch" }));
        return;
      }
      const last100 = sess.samples.slice(-100);
      res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify({
        watchId: dashboardWatchId,
        variables: sess.variables.map((v) => v.name),
        sampleCount: last100.length,
        samples: last100.map((s) => ({
          timestamp: new Date(s.timestamp).toISOString(),
          values: s.values,
        })),
      }));
    } else {
      // Serve dashboard HTML
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(getDashboardHtml(watchId));
    }
  });

  dashboardServer.listen(port);

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        started: true,
        url: `http://localhost:${port}`,
        watchId,
        apiEndpoint: `http://localhost:${port}/api/data`,
      }, null, 2),
    }],
  };
}

function getDashboardHtml(watchId: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>PVI Trend Dashboard</title>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; margin: 0; padding: 20px; background: #1a1a2e; color: #eee; }
  h1 { font-size: 18px; margin: 0 0 10px; color: #00d4ff; }
  .info { font-size: 12px; color: #888; margin-bottom: 10px; }
  canvas { background: #16213e; border-radius: 8px; }
  .stats { display: flex; gap: 20px; margin-top: 10px; font-size: 13px; }
  .stat { background: #16213e; padding: 8px 16px; border-radius: 6px; }
  .stat b { color: #00d4ff; }
</style>
</head>
<body>
<h1>PVI Trend Dashboard</h1>
<div class="info">Watch: ${watchId} | Auto-refresh: 1s</div>
<canvas id="chart" width="900" height="400"></canvas>
<div class="stats">
  <div class="stat">Samples: <b id="sampleCount">0</b></div>
  <div class="stat">Variables: <b id="varCount">0</b></div>
  <div class="stat">Last Update: <b id="lastUpdate">-</b></div>
</div>
<script>
const colors = ['#00d4ff','#ff6b6b','#51cf66','#ffd43b','#cc5de8','#ff922b','#20c997','#868e96'];
let chart;

async function fetchData() {
  try {
    const res = await fetch('/api/data');
    const data = await res.json();
    updateChart(data);
  } catch(e) { console.error(e); }
}

function updateChart(data) {
  const labels = data.samples.map(s => new Date(s.timestamp).toLocaleTimeString('en',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:1}));

  if (!chart) {
    chart = new Chart(document.getElementById('chart'), {
      type: 'line',
      data: { labels, datasets: data.variables.map((v,i) => ({
        label: v, data: data.samples.map(s => s.values[v] ?? null),
        borderColor: colors[i%colors.length], borderWidth: 1.5, pointRadius: 0, tension: 0.2,
      }))},
      options: { responsive: false, animation: false,
        scales: { x: { ticks: { color: '#888', maxTicksLimit: 10 }}, y: { ticks: { color: '#888' }}},
        plugins: { legend: { labels: { color: '#ccc', font: { size: 11 }}}},
      }
    });
  } else {
    chart.data.labels = labels;
    data.variables.forEach((v,i) => {
      if (!chart.data.datasets[i]) {
        chart.data.datasets.push({ label: v, data: [], borderColor: colors[i%colors.length], borderWidth: 1.5, pointRadius: 0, tension: 0.2 });
      }
      chart.data.datasets[i].data = data.samples.map(s => s.values[v] ?? null);
    });
    chart.update('none');
  }
  document.getElementById('sampleCount').textContent = data.sampleCount;
  document.getElementById('varCount').textContent = data.variables.length;
  document.getElementById('lastUpdate').textContent = new Date().toLocaleTimeString();
}

fetchData();
setInterval(fetchData, 1000);
</script>
</body>
</html>`;
}
