import * as path from "path";
import * as fs from "fs";
import sqlite3 from "sqlite3";

let _db: sqlite3.Database | null = null;

// ── Promisify helpers ─────────────────────────────────────────────────────────

function run(db: sqlite3.Database, sql: string, params: unknown[] = []): Promise<void> {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (err) => (err ? reject(err) : resolve()));
  });
}

function get<T = Record<string, unknown>>(
  db: sqlite3.Database,
  sql: string,
  params: unknown[] = []
): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row as T)));
  });
}

function all<T = Record<string, unknown>>(
  db: sqlite3.Database,
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows as T[])));
  });
}

function exec(db: sqlite3.Database, sql: string): Promise<void> {
  return new Promise((resolve, reject) => {
    db.exec(sql, (err) => (err ? reject(err) : resolve()));
  });
}

// ── DB init ───────────────────────────────────────────────────────────────────

export async function openDb(dbPath: string): Promise<sqlite3.Database> {
  if (_db) return _db;

  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new sqlite3.Database(dbPath);
  await exec(db, "PRAGMA journal_mode = WAL");
  await exec(db, "PRAGMA synchronous = NORMAL");
  await initSchema(db);
  _db = db;
  return db;
}

async function initSchema(db: sqlite3.Database): Promise<void> {
  await exec(db, `
    CREATE TABLE IF NOT EXISTS pvi_variables (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL,
      task       TEXT,
      scope      TEXT    NOT NULL DEFAULT 'global',
      data_type  TEXT,
      size       INTEGER,
      last_value TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_pvi_variables_name_task
      ON pvi_variables (name, COALESCE(task, ''));

    CREATE TABLE IF NOT EXISTS trend_samples (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id    TEXT    NOT NULL,
      ts            INTEGER NOT NULL,
      sample_values TEXT    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_trend_samples_session
      ON trend_samples (session_id, ts);

    CREATE TABLE IF NOT EXISTS watch_sessions (
      id          TEXT    PRIMARY KEY,
      variables   TEXT    NOT NULL,
      interval_ms INTEGER NOT NULL,
      max_samples INTEGER NOT NULL,
      started_at  INTEGER NOT NULL,
      stopped_at  INTEGER
    );
  `);
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface DbVariable {
  name: string;
  task: string | null;
  scope: string;
  dataType: string | null;
  size: number | null;
  lastValue: string | null;
  updatedAt: number;
}

// ── Variable helpers ──────────────────────────────────────────────────────────

/**
 * Upsert a batch of variables. Uses a transaction for performance.
 */
export async function upsertVariables(
  db: sqlite3.Database,
  variables: DbVariable[]
): Promise<number> {
  if (variables.length === 0) return 0;

  const sql = `
    INSERT INTO pvi_variables (name, task, scope, data_type, size, last_value, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(name, COALESCE(task, '')) DO UPDATE SET
      scope      = excluded.scope,
      data_type  = excluded.data_type,
      size       = excluded.size,
      last_value = excluded.last_value,
      updated_at = excluded.updated_at
  `;

  await run(db, "BEGIN");
  try {
    for (const v of variables) {
      await run(db, sql, [v.name, v.task ?? null, v.scope, v.dataType ?? null, v.size ?? null, v.lastValue ?? null, v.updatedAt]);
    }
    await run(db, "COMMIT");
  } catch (err) {
    await run(db, "ROLLBACK");
    throw err;
  }
  return variables.length;
}

/**
 * Query pvi_variables with optional filters.
 */
export async function queryVariables(
  db: sqlite3.Database,
  opts: {
    scope?: "all" | "global" | "local";
    task?: string;
    namePattern?: string;
    dataTypeFilter?: string[];
    limit?: number;
    offset?: number;
  }
): Promise<{ variables: DbVariable[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (opts.scope && opts.scope !== "all") {
    conditions.push("scope = ?");
    params.push(opts.scope);
  }
  if (opts.task) {
    conditions.push("task = ?");
    params.push(opts.task);
  }
  if (opts.namePattern) {
    conditions.push("name LIKE ?");
    params.push(`%${opts.namePattern}%`);
  }
  if (opts.dataTypeFilter && opts.dataTypeFilter.length > 0) {
    const placeholders = opts.dataTypeFilter.map(() => "?").join(", ");
    conditions.push(`UPPER(data_type) IN (${placeholders})`);
    for (const dt of opts.dataTypeFilter) params.push(dt.toUpperCase());
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const countRow = await get<{ cnt: number }>(
    db,
    `SELECT COUNT(*) AS cnt FROM pvi_variables ${where}`,
    params
  );

  const limit = opts.limit ?? 500;
  const offset = opts.offset ?? 0;

  const rows = await all<{
    name: string; task: string | null; scope: string;
    data_type: string | null; size: number | null;
    last_value: string | null; updated_at: number;
  }>(
    db,
    `SELECT name, task, scope, data_type, size, last_value, updated_at
     FROM pvi_variables ${where}
     ORDER BY scope, task, name
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  return {
    total: countRow?.cnt ?? 0,
    variables: rows.map((r) => ({
      name: r.name,
      task: r.task,
      scope: r.scope,
      dataType: r.data_type,
      size: r.size,
      lastValue: r.last_value,
      updatedAt: r.updated_at,
    })),
  };
}

export async function getLastRefreshTime(db: sqlite3.Database): Promise<string | null> {
  const row = await get<{ ts: number | null }>(
    db,
    "SELECT MAX(updated_at) AS ts FROM pvi_variables"
  );
  return row?.ts ? new Date(row.ts).toISOString() : null;
}

export async function getVariableCount(db: sqlite3.Database): Promise<number> {
  const row = await get<{ cnt: number }>(db, "SELECT COUNT(*) AS cnt FROM pvi_variables");
  return row?.cnt ?? 0;
}

/** Delete all variables for a given task (or all globals if task is null) before re-refresh. */
export async function deleteVariablesByTask(
  db: sqlite3.Database,
  task: string | null
): Promise<void> {
  if (task === null) {
    await run(db, "DELETE FROM pvi_variables WHERE task IS NULL");
  } else {
    await run(db, "DELETE FROM pvi_variables WHERE task = ?", [task]);
  }
}

// ── Watch session helpers ─────────────────────────────────────────────────────

export interface DbWatchSession {
  id: string;
  variables: string;  // JSON array of VariableRef
  intervalMs: number;
  maxSamples: number;
  startedAt: number;
  stoppedAt: number | null;
}

export async function upsertWatchSession(
  db: sqlite3.Database,
  session: DbWatchSession
): Promise<void> {
  await run(db, `
    INSERT INTO watch_sessions (id, variables, interval_ms, max_samples, started_at, stopped_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      stopped_at = excluded.stopped_at
  `, [session.id, session.variables, session.intervalMs, session.maxSamples, session.startedAt, session.stoppedAt ?? null]);
}

export async function updateWatchSessionStopped(
  db: sqlite3.Database,
  sessionId: string,
  stoppedAt: number
): Promise<void> {
  await run(db, "UPDATE watch_sessions SET stopped_at = ? WHERE id = ?", [stoppedAt, sessionId]);
}

export async function insertTrendSamplesBatch(
  db: sqlite3.Database,
  sessionId: string,
  samples: Array<{ timestamp: number; values: Record<string, string> }>
): Promise<void> {
  if (samples.length === 0) return;
  await run(db, "BEGIN");
  try {
    for (const s of samples) {
      await run(db, `
        INSERT INTO trend_samples (session_id, ts, sample_values) VALUES (?, ?, ?)
      `, [sessionId, s.timestamp, JSON.stringify(s.values)]);
    }
    await run(db, "COMMIT");
  } catch (err) {
    await run(db, "ROLLBACK");
    throw err;
  }
}

export async function getTrendSamplesFromDb(
  db: sqlite3.Database,
  sessionId: string,
  opts: { lastN?: number; since?: number } = {}
): Promise<Array<{ timestamp: number; values: Record<string, string> }>> {
  const conditions = ["session_id = ?"];
  const params: unknown[] = [sessionId];

  if (opts.since) {
    conditions.push("ts >= ?");
    params.push(opts.since);
  }

  const where = `WHERE ${conditions.join(" AND ")}`;
  let sql = `SELECT ts, sample_values FROM trend_samples ${where} ORDER BY ts ASC`;

  if (opts.lastN && opts.lastN > 0) {
    // Get last N by wrapping in a subquery
    sql = `SELECT ts, sample_values FROM (SELECT ts, sample_values FROM trend_samples ${where} ORDER BY ts DESC LIMIT ?) ORDER BY ts ASC`;
    params.push(opts.lastN);
  }

  const rows = await all<{ ts: number; sample_values: string }>(db, sql, params);
  return rows.map((r) => ({
    timestamp: r.ts,
    values: JSON.parse(r.sample_values) as Record<string, string>,
  }));
}

export async function getWatchSessionFromDb(
  db: sqlite3.Database,
  sessionId: string
): Promise<DbWatchSession | undefined> {
  return get<DbWatchSession>(db, "SELECT * FROM watch_sessions WHERE id = ?", [sessionId]);
}

export async function listWatchSessionsFromDb(
  db: sqlite3.Database
): Promise<Array<DbWatchSession & { sampleCount: number }>> {
  const rows = await all<DbWatchSession & { sampleCount: number }>(db, `
    SELECT w.*, COUNT(t.id) AS sampleCount
    FROM watch_sessions w
    LEFT JOIN trend_samples t ON t.session_id = w.id
    GROUP BY w.id
    ORDER BY w.started_at DESC
  `);
  return rows;
}

export async function deleteWatchSession(
  db: sqlite3.Database,
  sessionId: string
): Promise<void> {
  await run(db, "DELETE FROM trend_samples WHERE session_id = ?", [sessionId]);
  await run(db, "DELETE FROM watch_sessions WHERE id = ?", [sessionId]);
}
