import { ChildProcess, spawn } from "child_process";
import * as readline from "readline";

export interface CompanionRequest {
  id: number;
  cmd: string;
  params: Record<string, unknown>;
}

export interface CompanionResponse {
  id: number;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
}

/**
 * Manages the C# PviCompanion subprocess.
 * Communication via JSON lines over stdin/stdout.
 */
export class CompanionProcess {
  private process: ChildProcess | null = null;
  private requestId = 0;
  private pending = new Map<number, {
    resolve: (value: CompanionResponse) => void;
    reject: (reason: Error) => void;
  }>();
  private reader: readline.Interface | null = null;

  constructor(private exePath: string) {}

  get isRunning(): boolean {
    return this.process !== null && !this.process.killed;
  }

  async start(): Promise<void> {
    if (this.isRunning) return;

    // Determine how to launch: .exe directly or via dotnet
    const isDll = this.exePath.endsWith(".dll");
    const cmd = isDll ? "dotnet" : this.exePath;
    const args = isDll ? [this.exePath] : [];

    this.process = spawn(cmd, args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    this.process.on("exit", () => {
      this.process = null;
      // Reject all pending requests
      for (const [, p] of this.pending) {
        p.reject(new Error("Companion process exited"));
      }
      this.pending.clear();
    });

    // Read JSON lines from stdout
    this.reader = readline.createInterface({ input: this.process.stdout! });
    this.reader.on("line", (line) => {
      try {
        const resp = JSON.parse(line) as CompanionResponse;
        const p = this.pending.get(resp.id);
        if (p) {
          this.pending.delete(resp.id);
          p.resolve(resp);
        }
      } catch {
        // Ignore non-JSON lines (stderr from companion)
      }
    });

    // Wait a moment for process to start
    await new Promise((r) => setTimeout(r, 500));

    if (!this.isRunning) {
      throw new Error(`Failed to start companion: ${this.exePath}`);
    }
  }

  stop(): void {
    if (this.process) {
      this.process.kill();
      this.process = null;
    }
    if (this.reader) {
      this.reader.close();
      this.reader = null;
    }
  }

  async send(cmd: string, params: Record<string, unknown> = {}, timeoutMs = 30000): Promise<CompanionResponse> {
    if (!this.isRunning || !this.process?.stdin) {
      throw new Error("Companion process not running. Call start() first.");
    }

    const id = ++this.requestId;
    const request: CompanionRequest = { id, cmd, params };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Companion request timeout (${timeoutMs}ms): ${cmd}`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (resp) => {
          clearTimeout(timer);
          resolve(resp);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.process!.stdin!.write(JSON.stringify(request) + "\n");
    });
  }
}

// Singleton instance
let companion: CompanionProcess | null = null;

/** Whether the companion's internal PVI connection to the PLC is active */
let _companionPviConnected = false;

export function getCompanion(exePath: string): CompanionProcess {
  if (!companion || !companion.isRunning) {
    companion = new CompanionProcess(exePath);
    _companionPviConnected = false;
  }
  return companion;
}

export function stopCompanion(): void {
  if (companion) {
    companion.stop();
    companion = null;
  }
  _companionPviConnected = false;
}

/** Mark whether the companion has an active PVI connection to the PLC. */
export function markCompanionConnected(connected: boolean): void {
  _companionPviConnected = connected;
}

/** True if the companion process is running AND has an active PVI connection. */
export function isCompanionConnected(): boolean {
  return _companionPviConnected && (companion?.isRunning ?? false);
}

/**
 * Query the companion's status (connected, sessionCount, activeSessions).
 * Returns null if the companion is not running.
 */
export async function getCompanionStatus(): Promise<{
  connected: boolean;
  sessionCount: number;
  activeSessions: string[];
} | null> {
  if (!companion?.isRunning) return null;
  try {
    const resp = await companion.send("getStatus", {}, 5000);
    if (!resp.ok || !resp.data) return null;
    return {
      connected: resp.data.connected as boolean,
      sessionCount: resp.data.sessionCount as number,
      activeSessions: resp.data.activeSessions as string[],
    };
  } catch {
    return null;
  }
}
