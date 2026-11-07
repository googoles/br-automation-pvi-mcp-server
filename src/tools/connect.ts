import { ConnectionParams } from "../types/pvi.js";
import { BnrConfig } from "../utils/config.js";
import {
  setConnection,
  clearConnection,
  getConnection,
  detectArsim,
  probeTcp,
} from "../utils/connection-state.js";
import {
  generateConnectPil,
  generatePingPil,
  generateOutputPath,
  cleanupFiles,
} from "../utils/pil-generator.js";
import { runPviTransfer } from "../utils/pvi-runner.js";
import { parseConnectLog } from "../utils/parsers.js";
import { stopAllWatches } from "../utils/trend-buffer.js";

// Tool schemas
export const pviConnectSchema = {
  name: "pvi_connect",
  description:
    "Connect to a B&R PLC via PVI (ANSL/TCP). Tests the connection and saves parameters for subsequent tool calls. " +
    "Returns CPU type, AR version, and PLC status on success.",
  inputSchema: {
    type: "object" as const,
    properties: {
      ipAddress: { type: "string", description: 'PLC IP address (e.g. "192.168.0.10")' },
      waitTime: { type: "number", description: "Connection timeout in seconds (default: 30)" },
      port: { type: "number", description: "PVI ANSL port (default: 11169)" },
    },
    required: ["ipAddress"],
  },
};

export const pviDisconnectSchema = {
  name: "pvi_disconnect",
  description: "Disconnect from the current PLC. Stops any active variable watches and clears stored connection parameters.",
  inputSchema: { type: "object" as const, properties: {} },
};

export const pviAutoConnectSchema = {
  name: "pvi_auto_connect",
  description:
    "Auto-detect and connect to a B&R PLC. When PVI_PLC_IP is explicitly configured, tries the hardware PLC first, " +
    "then falls back to ARSim on localhost:11169. Otherwise tries ARSim first.",
  inputSchema: { type: "object" as const, properties: {} },
};

// Handlers
export async function handlePviConnect(args: Record<string, unknown>, config: BnrConfig) {
  const ipAddress = args.ipAddress as string;
  const waitTime = (args.waitTime as number) ?? config.waitTime;
  const port = (args.port as number) ?? 11169;

  const conn: ConnectionParams = { ipAddress, waitTime, port };
  const { pilPath, outputPath } = generateConnectPil(conn, config.tempDir);
  const logPath = generateOutputPath(config.tempDir, "connect_log");

  try {
    const result = await runPviTransfer(pilPath, logPath, config);
    const parsed = parseConnectLog(result.logContent);
    if (parsed.connected) setConnection(conn);

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          connected: parsed.connected,
          cpuType: parsed.cpuType,
          arVersion: parsed.arVersion,
          plcStatus: parsed.plcStatus,
          connectionParams: { ipAddress, waitTime, port },
          error: parsed.error,
        }, null, 2),
      }],
    };
  } finally {
    cleanupFiles(pilPath, outputPath, logPath);
  }
}

export async function handlePviDisconnect() {
  const wasConnected = getConnection() !== null;
  const watchesStopped = stopAllWatches();
  clearConnection();

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({ disconnected: true, wasConnected, watchesStopped }, null, 2),
    }],
  };
}

export async function handlePviAutoConnect(_args: Record<string, unknown>, config: BnrConfig) {
  const tried: string[] = [];

  async function tryConnect(conn: ConnectionParams, method: string) {
    const { pilPath, outputPath } = generateConnectPil(conn, config.tempDir);
    const logPath = generateOutputPath(config.tempDir, "autoconnect_log");
    tried.push(`${conn.ipAddress}:${conn.port}`);
    try {
      const result = await runPviTransfer(pilPath, logPath, config);
      const parsed = parseConnectLog(result.logContent);
      if (parsed.connected) {
        setConnection(conn);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              connected: true,
              detectionMethod: method,
              cpuType: parsed.cpuType,
              arVersion: parsed.arVersion,
              plcStatus: parsed.plcStatus,
              connectionParams: conn,
            }, null, 2),
          }],
        };
      }
      return null;
    } finally {
      cleanupFiles(pilPath, outputPath, logPath);
    }
  }

  // When PVI_PLC_IP is explicitly set: hardware first, then ARSim fallback
  if (config.plcIpExplicit) {
    const hw: ConnectionParams = { ipAddress: config.plcIp, waitTime: config.waitTime, port: 11169 };
    const hwResult = await tryConnect(hw, `hardware PLC (${config.plcIp})`);
    if (hwResult) return hwResult;

    const arsim = await detectArsim(config.waitTime);
    if (arsim) {
      const arsimResult = await tryConnect(arsim, "ARSim (localhost:11169)");
      if (arsimResult) return arsimResult;
    }
  } else {
    // No explicit IP: ARSim first, then hardware IP as last resort
    const arsim = await detectArsim(config.waitTime);
    if (arsim) {
      const arsimResult = await tryConnect(arsim, "ARSim (localhost:11169)");
      if (arsimResult) return arsimResult;
    }

    if (config.plcIp) {
      const hw: ConnectionParams = { ipAddress: config.plcIp, waitTime: config.waitTime, port: 11169 };
      const hwResult = await tryConnect(hw, `PVI_PLC_IP (${config.plcIp})`);
      if (hwResult) return hwResult;
    }
  }

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        connected: false,
        error: "No PLC found. Neither hardware PLC nor ARSim responded.",
        triedAddresses: tried,
      }, null, 2),
    }],
    isError: true,
  };
}

// =========================================================================
// pvi_ping
// =========================================================================

export const pviPingSchema = {
  name: "pvi_ping",
  description:
    "Check if a PLC is reachable. Mode 'tcp' is a fast TCP socket probe (~2s). " +
    "Mode 'pvi' (default) runs a full PVITransfer connection and returns PLC status. " +
    "Defaults to the current connection's IP if no address is provided.",
  inputSchema: {
    type: "object" as const,
    properties: {
      ipAddress: {
        type: "string",
        description: "Target IP address (defaults to current connection IP)",
      },
      port: {
        type: "number",
        description: "ANSL port (default: 11169)",
      },
      mode: {
        type: "string",
        description: '"tcp" for fast socket probe, "pvi" for full PVI status check (default: "pvi")',
        enum: ["tcp", "pvi"],
      },
    },
  },
};

export async function handlePviPing(
  args: Record<string, unknown>,
  config: BnrConfig
) {
  const port = (args.port as number) ?? 11169;
  const mode = (args.mode as "tcp" | "pvi") ?? "pvi";

  // Resolve target IP: explicit arg → current connection → config default
  const ipAddress =
    (args.ipAddress as string | undefined) ??
    getConnection()?.ipAddress ??
    config.plcIp;

  const t0 = Date.now();

  if (mode === "tcp") {
    const reachable = await probeTcp(ipAddress, port);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          reachable,
          ipAddress,
          port,
          latencyMs: Date.now() - t0,
          method: "tcp",
        }, null, 2),
      }],
    };
  }

  // mode === "pvi"
  const conn: ConnectionParams = { ipAddress, waitTime: config.waitTime, port };
  const { pilPath } = generatePingPil(conn, config.tempDir);
  const logPath = generateOutputPath(config.tempDir, "ping_log");

  try {
    const result = await runPviTransfer(pilPath, logPath, config);
    const parsed = parseConnectLog(result.logContent);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          reachable: parsed.connected,
          ipAddress,
          port,
          latencyMs: Date.now() - t0,
          method: "pvi",
          plcStatus: parsed.plcStatus ?? null,
          cpuType: parsed.cpuType ?? null,
          arVersion: parsed.arVersion ?? null,
          error: parsed.error ?? null,
        }, null, 2),
      }],
    };
  } finally {
    cleanupFiles(pilPath, logPath);
  }
}

// =========================================================================
// pvi_switch_target
// =========================================================================

export const pviSwitchTargetSchema = {
  name: "pvi_switch_target",
  description:
    "Disconnect from the current PLC and reconnect to a different target in one call. " +
    '"hardware" connects to PVI_PLC_IP, "arsim" connects to ARSim on localhost:11169, ' +
    '"auto" uses the same logic as pvi_auto_connect.',
  inputSchema: {
    type: "object" as const,
    properties: {
      target: {
        type: "string",
        description: '"hardware", "arsim", or "auto"',
        enum: ["hardware", "arsim", "auto"],
      },
    },
    required: ["target"],
  },
};

export async function handlePviSwitchTarget(
  args: Record<string, unknown>,
  config: BnrConfig
) {
  const target = args.target as "hardware" | "arsim" | "auto";

  // Disconnect cleanly
  stopAllWatches();
  clearConnection();

  if (target === "auto") {
    return handlePviAutoConnect({}, config);
  }

  const ipAddress = target === "arsim" ? "127.0.0.1" : config.plcIp;
  return handlePviConnect({ ipAddress, waitTime: config.waitTime, port: 11169 }, config);
}
