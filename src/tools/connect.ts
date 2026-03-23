import { ConnectionParams } from "../types/pvi.js";
import { BnrConfig } from "../utils/config.js";
import {
  setConnection,
  clearConnection,
  getConnection,
  detectArsim,
} from "../utils/connection-state.js";
import {
  generateConnectPil,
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
    "Auto-detect and connect to a B&R PLC. First checks for ARSim on localhost:11169, " +
    "then falls back to PVI_PLC_IP environment variable. Returns connection details and detection method.",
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
  // 1. Try ARSim on localhost
  const arsim = await detectArsim(config.waitTime);
  if (arsim) {
    const { pilPath, outputPath } = generateConnectPil(arsim, config.tempDir);
    const logPath = generateOutputPath(config.tempDir, "autoconnect_log");
    try {
      const result = await runPviTransfer(pilPath, logPath, config);
      const parsed = parseConnectLog(result.logContent);
      if (parsed.connected) {
        setConnection(arsim);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              connected: true,
              detectionMethod: "ARSim (localhost:11169)",
              cpuType: parsed.cpuType,
              arVersion: parsed.arVersion,
              plcStatus: parsed.plcStatus,
              connectionParams: arsim,
            }, null, 2),
          }],
        };
      }
    } finally {
      cleanupFiles(pilPath, outputPath, logPath);
    }
  }

  // 2. Fall back to PVI_PLC_IP
  if (config.plcIp && config.plcIp !== "192.168.0.10") {
    const fallback: ConnectionParams = { ipAddress: config.plcIp, waitTime: config.waitTime, port: 11169 };
    const { pilPath, outputPath } = generateConnectPil(fallback, config.tempDir);
    const logPath = generateOutputPath(config.tempDir, "autoconnect_fb_log");
    try {
      const result = await runPviTransfer(pilPath, logPath, config);
      const parsed = parseConnectLog(result.logContent);
      if (parsed.connected) {
        setConnection(fallback);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              connected: true,
              detectionMethod: `PVI_PLC_IP (${config.plcIp})`,
              cpuType: parsed.cpuType,
              arVersion: parsed.arVersion,
              plcStatus: parsed.plcStatus,
              connectionParams: fallback,
            }, null, 2),
          }],
        };
      }
    } finally {
      cleanupFiles(pilPath, outputPath, logPath);
    }
  }

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        connected: false,
        error: "No PLC found. ARSim not running on localhost:11169, PVI_PLC_IP not reachable.",
        triedAddresses: ["127.0.0.1:11169", config.plcIp ? `${config.plcIp}:11169` : "(none)"],
      }, null, 2),
    }],
    isError: true,
  };
}
