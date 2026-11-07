import * as net from "net";
import { ConnectionParams } from "../types/pvi.js";

let currentConnection: ConnectionParams | null = null;

export function setConnection(params: ConnectionParams): void {
  currentConnection = { ...params };
}

export function getConnection(): ConnectionParams | null {
  return currentConnection;
}

export function clearConnection(): void {
  currentConnection = null;
}

export function isConnected(): boolean {
  return currentConnection !== null;
}

/**
 * TCP-level probe: check if a host:port is accepting connections.
 * Returns true if reachable, false on timeout or error.
 */
export function probeTcp(host: string, port: number, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(timeoutMs);
    socket.on("connect", () => { socket.destroy(); resolve(true); });
    socket.on("timeout", () => { socket.destroy(); resolve(false); });
    socket.on("error", () => { socket.destroy(); resolve(false); });
    socket.connect(port, host);
  });
}

/**
 * Detect ARSim by checking if localhost:11169 is listening.
 * Returns ConnectionParams if ARSim is found, null otherwise.
 */
export function detectArsim(waitTime = 15): Promise<ConnectionParams | null> {
  return probeTcp("127.0.0.1", 11169).then((ok) =>
    ok ? { ipAddress: "127.0.0.1", waitTime, port: 11169 } : null
  );
}
