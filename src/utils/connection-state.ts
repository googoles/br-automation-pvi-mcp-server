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
 * Detect ARSim by checking if localhost:11169 is listening.
 * Returns ConnectionParams if ARSim is found, null otherwise.
 */
export function detectArsim(waitTime = 15): Promise<ConnectionParams | null> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const port = 11169;
    const host = "127.0.0.1";

    socket.setTimeout(2000);

    socket.on("connect", () => {
      socket.destroy();
      resolve({ ipAddress: host, waitTime, port });
    });

    socket.on("timeout", () => {
      socket.destroy();
      resolve(null);
    });

    socket.on("error", () => {
      socket.destroy();
      resolve(null);
    });

    socket.connect(port, host);
  });
}
