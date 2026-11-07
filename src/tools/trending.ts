import { BnrConfig } from "../utils/config.js";
import { getConnection, isConnected } from "../utils/connection-state.js";
import { getCompanion, markCompanionConnected, stopCompanion } from "../utils/companion.js";
import { notConnectedError } from "../utils/tool-helpers.js";

// Tool schemas
export const pviFastWatchSchema = {
  name: "pvi_fast_watch",
  description:
    "Start high-frequency variable monitoring via C# PVIServices companion process. " +
    "Supports 10-100ms polling intervals (much faster than PVITransfer-based trending). " +
    "Requires the companion process to be built (dotnet build companion/).",
  inputSchema: {
    type: "object" as const,
    properties: {
      variables: {
        type: "array",
        description: "Variables to monitor",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Variable name (e.g. PviTest\\rTestReal)" },
            dataType: { type: "string", description: "Data type (BOOL, INT, REAL, etc.)" },
          },
          required: ["name", "dataType"],
        },
        minItems: 1,
        maxItems: 50,
      },
      intervalMs: {
        type: "number",
        description: "Polling interval in milliseconds (default: 100, min: 10)",
      },
      maxSamples: {
        type: "number",
        description: "Max samples in buffer (default: 10000)",
      },
    },
    required: ["variables"],
  },
};

export const pviFastTrendChartSchema = {
  name: "pvi_fast_trend_chart",
  description:
    "Generate a trend chart (PNG image) from fast watch data. " +
    "Returns a base64-encoded PNG image of the time-series plot.",
  inputSchema: {
    type: "object" as const,
    properties: {
      watchId: { type: "string", description: "Watch session ID from pvi_fast_watch" },
      width: { type: "number", description: "Chart width in pixels (default: 800)" },
      height: { type: "number", description: "Chart height in pixels (default: 400)" },
      lastN: { type: "number", description: "Only chart the last N samples" },
    },
    required: ["watchId"],
  },
};

export const pviFastStopSchema = {
  name: "pvi_fast_stop",
  description: "Stop a fast watch session. Data remains available for charting until companion stops.",
  inputSchema: {
    type: "object" as const,
    properties: {
      watchId: { type: "string", description: "Watch session ID" },
    },
    required: ["watchId"],
  },
};

function companionNotAvailable(exePath: string) {
  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        error: "C# companion process not available.",
        hint: exePath
          ? "Run: dotnet build companion/PviCompanion.csproj -c Release"
          : "Set PVI_COMPANION_EXE or build the companion project.",
      }, null, 2),
    }],
    isError: true,
  };
}

// Handlers
export async function handleFastWatch(args: Record<string, unknown>, config: BnrConfig) {
  if (!isConnected()) return notConnectedError();
  if (!config.companionExePath) return companionNotAvailable("");

  const conn = getConnection()!;
  const variables = args.variables as Array<{ name: string; dataType: string }>;
  const intervalMs = Math.max((args.intervalMs as number) ?? 100, 10);
  const maxSamples = (args.maxSamples as number) ?? 10000;

  try {
    const companion = getCompanion(config.companionExePath);
    if (!companion.isRunning) {
      await companion.start();
    }

    // Connect companion to PLC
    const connectResp = await companion.send("connect", {
      ip: conn.ipAddress,
      port: conn.port,
    });
    if (connectResp.ok) {
      markCompanionConnected(true);
    }

    // Start watching
    const resp = await companion.send("startWatch", {
      variables,
      intervalMs,
      maxSamples,
    });

    if (!resp.ok) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ error: resp.error }, null, 2) }],
        isError: true,
      };
    }

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          watchId: resp.data?.watchId,
          variableCount: variables.length,
          intervalMs,
          maxSamples,
          status: "started",
          engine: "C# PVIServices (high-frequency)",
        }, null, 2),
      }],
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text" as const, text: JSON.stringify({ error: message }, null, 2) }],
      isError: true,
    };
  }
}

export async function handleFastTrendChart(args: Record<string, unknown>, config: BnrConfig) {
  if (!config.companionExePath) return companionNotAvailable("");

  const watchId = args.watchId as string;
  const width = (args.width as number) ?? 800;
  const height = (args.height as number) ?? 400;
  const lastN = args.lastN as number | undefined;

  try {
    const companion = getCompanion(config.companionExePath);
    if (!companion.isRunning) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ error: "Companion not running" }, null, 2) }],
        isError: true,
      };
    }

    const resp = await companion.send("getChart", {
      watchId,
      width,
      height,
      format: "png",
      lastN,
    }, 60000);

    if (!resp.ok) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ error: resp.error }, null, 2) }],
        isError: true,
      };
    }

    const base64 = resp.data?.base64 as string;
    const sampleCount = resp.data?.sampleCount as number;

    const content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> = [
      { type: "text", text: JSON.stringify({ watchId, sampleCount, width, height, format: "png" }, null, 2) },
    ];

    if (base64) {
      content.push({ type: "image", data: base64, mimeType: "image/png" });
    }

    return { content };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text" as const, text: JSON.stringify({ error: message }, null, 2) }],
      isError: true,
    };
  }
}

export async function handleFastStop(args: Record<string, unknown>, config: BnrConfig) {
  if (!config.companionExePath) return companionNotAvailable("");

  const watchId = args.watchId as string;

  try {
    const companion = getCompanion(config.companionExePath);
    if (!companion.isRunning) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ error: "Companion not running" }, null, 2) }],
        isError: true,
      };
    }

    const resp = await companion.send("stopWatch", { watchId });

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          watchId,
          stopped: resp.ok,
          samplesCollected: resp.data?.samplesCollected,
          error: resp.error,
        }, null, 2),
      }],
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text" as const, text: JSON.stringify({ error: message }, null, 2) }],
      isError: true,
    };
  }
}
