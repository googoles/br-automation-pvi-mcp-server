import { TrendSample, WatchSession, VariableRef } from "../types/pvi.js";
import * as crypto from "crypto";

const watchSessions = new Map<string, WatchSession>();

/**
 * Create a new watch session
 */
export function createWatchSession(
  variables: VariableRef[],
  intervalMs: number,
  maxSamples: number
): WatchSession {
  const session: WatchSession = {
    id: crypto.randomUUID(),
    variables,
    intervalMs,
    maxSamples,
    samples: [],
    timer: null,
    startedAt: Date.now(),
  };

  watchSessions.set(session.id, session);
  return session;
}

/**
 * Add a sample to a watch session (ring buffer behavior)
 */
export function addSample(
  sessionId: string,
  values: Record<string, string>
): void {
  const session = watchSessions.get(sessionId);
  if (!session) return;

  const sample: TrendSample = {
    timestamp: Date.now(),
    values,
  };

  session.samples.push(sample);

  // Ring buffer: remove oldest if over limit
  while (session.samples.length > session.maxSamples) {
    session.samples.shift();
  }
}

/**
 * Get a watch session by ID
 */
export function getWatchSession(sessionId: string): WatchSession | undefined {
  return watchSessions.get(sessionId);
}

/**
 * Stop a watch session's timer
 */
export function stopWatchSession(sessionId: string): WatchSession | undefined {
  const session = watchSessions.get(sessionId);
  if (!session) return undefined;

  if (session.timer) {
    clearInterval(session.timer);
    session.timer = null;
  }
  session.stoppedAt = Date.now();
  return session;
}

/**
 * Set the timer handle for a watch session
 */
export function setWatchTimer(
  sessionId: string,
  timer: ReturnType<typeof setInterval>
): void {
  const session = watchSessions.get(sessionId);
  if (session) {
    session.timer = timer;
  }
}

/**
 * Remove a watch session and its data
 */
export function removeWatchSession(sessionId: string): boolean {
  const session = watchSessions.get(sessionId);
  if (!session) return false;

  if (session.timer) {
    clearInterval(session.timer);
  }
  watchSessions.delete(sessionId);
  return true;
}

/**
 * Get all active watch session IDs
 */
export function getActiveWatchIds(): string[] {
  const ids: string[] = [];
  for (const [id, session] of watchSessions) {
    if (session.timer !== null) {
      ids.push(id);
    }
  }
  return ids;
}

/**
 * List summary of all watch sessions (active and stopped)
 */
export function listWatchSessions(): Array<{
  id: string;
  active: boolean;
  variableCount: number;
  variables: string[];
  intervalMs: number;
  sampleCount: number;
  startedAt: string;
  stoppedAt?: string;
}> {
  const result = [];
  for (const [, session] of watchSessions) {
    result.push({
      id: session.id,
      active: session.timer !== null,
      variableCount: session.variables.length,
      variables: session.variables.map((v) => v.name),
      intervalMs: session.intervalMs,
      sampleCount: session.samples.length,
      startedAt: new Date(session.startedAt).toISOString(),
      stoppedAt: session.stoppedAt
        ? new Date(session.stoppedAt).toISOString()
        : undefined,
    });
  }
  return result;
}

/**
 * Stop all active watch sessions
 */
export function stopAllWatches(): number {
  let count = 0;
  for (const [id, session] of watchSessions) {
    if (session.timer) {
      clearInterval(session.timer);
      session.timer = null;
      session.stoppedAt = Date.now();
      count++;
    }
  }
  return count;
}
