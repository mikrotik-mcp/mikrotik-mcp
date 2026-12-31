/**
 * Event persistence backed by Bun's native SQLite (`bun:sqlite`).
 *
 * `bun:sqlite` is imported **dynamically** inside {@link openSqliteStore} so the
 * static import graph stays Node-loadable: the registry imports the recorder,
 * which imports *types* from here only — the Bun runtime module is pulled in
 * solely when the dashboard is actually enabled at serve time.
 *
 * The schema is intentionally flat (one row per tool call) and the SQL is
 * minimal — insert, filtered select, get-by-id, prune. All analytics live in the
 * pure `stats.ts` so they need no database and stay unit-testable.
 */
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
} from "node:fs";
import { dirname } from "node:path";
import { Operations } from "../memory/operations";
import { TaskSessions } from "./task-sessions";
import type { Database } from "bun:sqlite";
import { auditArguments, auditOutput, redactAuditText } from "./event";
import type { Risk, ToolEvent } from "./event";

/** Filters accepted by {@link EventStore.query}. */
export interface EventFilter {
  taskId?: string;
  anchor?: { side: "before" | "after"; ts: number; id: string };
  limit?: number;
  offset?: number;
  tool?: string;
  risk?: Risk;
  device?: string;
  /** `ok` or `error`. */
  status?: "ok" | "error";
  /** Free-text match across tool/title/input/output/error. */
  q?: string;
  /** Lower bound on `ts` (epoch ms), inclusive. */
  since?: number;
  /** Upper bound on `ts` (epoch ms), inclusive. */
  until?: number;
}

type SummaryWindow = Pick<EventFilter, "since" | "limit">;

/** Storage interface (a SQLite implementation today; swappable for tests). */
export interface EventStore {
  tasks?: TaskSessions;
  readonly operations?: Operations;
  insert(e: ToolEvent): void;
  query(filter: EventFilter): ToolEvent[];
  /** Dashboard aggregations do not need captured commands, bodies or diagnostic logs. */
  summaries?(window: SummaryWindow): ToolEvent[];
  /** Compact timing metadata for the memory performance and adherence views. */
  timings?(
    since: number,
  ): Pick<ToolEvent, "ts" | "tool" | "durationMs" | "isError" | "risk" | "phases">[];
  get(id: string): ToolEvent | null;
  /** Total rows currently stored. */
  total(): number;
  /** Delete specific events by id. Returns the number of rows actually removed. */
  delete(ids: string[]): number;
  /** Delete every stored event. Returns the number of rows removed. */
  clear(): number;
  /** Trim to at most `maxEvents` rows, dropping the oldest. Returns rows removed. */
  prune(maxEvents: number): number;
  close(): void;
}

interface Row {
  id: string;
  ts: number;
  tool: string;
  title: string;
  risk: string;
  device: string | null;
  transport: string | null;
  task_id: string | null;
  command_count: number;
  device_transport: string | null;
  rest_fallback: string | null;
  duration_ms: number;
  is_error: number;
  error: string | null;
  input: string;
  output: string;
  output_bytes: number;
  has_structured: number;
  truncated: number;
  reason: string | null;
  diagnostics: string | null;
}

function rowToEvent(r: Row): ToolEvent {
  let args: unknown;
  let input = r.input;
  if (input) {
    try {
      args = JSON.parse(input);
      input = JSON.stringify(auditArguments(r.tool, args, false));
    } catch {
      // Truncated legacy JSON can end inside an escaped credential or a container env value.
      input = "[Incomplete input omitted]";
    }
  }
  let diagnostics: Partial<ToolEvent> = {};
  if (r.diagnostics) {
    try {
      diagnostics = JSON.parse(redactAuditText(r.diagnostics)) ?? {};
    } catch {
      // A damaged legacy payload must not hide the rest of the audit page.
    }
  }
  return {
    id: r.id,
    ts: r.ts,
    tool: r.tool,
    title: r.title,
    risk: r.risk as Risk,
    device: r.device ?? undefined,
    transport: r.transport ?? undefined,
    deviceTransport: (r.device_transport ?? undefined) as ToolEvent["deviceTransport"],
    restFallback: r.rest_fallback ? redactAuditText(r.rest_fallback) : undefined,
    durationMs: r.duration_ms,
    isError: r.is_error === 1,
    error: r.error ? redactAuditText(r.error) : undefined,
    input,
    output:
      r.output && r.tool === "invoke_tool" && !args
        ? "[Incomplete tool capture omitted]"
        : auditOutput(r.tool, args, r.output, r.is_error === 1),
    outputBytes: r.output_bytes,
    hasStructured: r.has_structured === 1,
    truncated: r.truncated === 1,
    reason: r.reason ? redactAuditText(r.reason) : undefined,
    taskId: r.task_id ?? undefined,
    commandCount: r.command_count || undefined,
    commands: diagnostics.commands,
    clientSource: diagnostics.clientSource,
    phases: diagnostics.phases,
    logs: diagnostics.logs,
    logsTruncated: diagnostics.logsTruncated,
    bodyCaptured: diagnostics.bodyCaptured,
  };
}

/** DDL split into individual statements (run one at a time). */
const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS events (
     id TEXT PRIMARY KEY,
     ts INTEGER NOT NULL,
     tool TEXT NOT NULL,
     title TEXT NOT NULL,
     risk TEXT NOT NULL,
     device TEXT,
     transport TEXT,
     duration_ms REAL NOT NULL,
     is_error INTEGER NOT NULL,
     error TEXT,
     input TEXT NOT NULL,
     output TEXT NOT NULL,
     output_bytes INTEGER NOT NULL,
     has_structured INTEGER NOT NULL,
     truncated INTEGER NOT NULL,
     reason TEXT,
     device_transport TEXT,
     rest_fallback TEXT,
     diagnostics TEXT
   )`,
  "CREATE INDEX IF NOT EXISTS idx_events_page ON events(ts,id)",
  "CREATE INDEX IF NOT EXISTS idx_events_tool_recent ON events(tool,ts DESC)",
  "CREATE INDEX IF NOT EXISTS idx_events_device_time ON events(device,ts)",
  "CREATE INDEX IF NOT EXISTS idx_events_failures ON events(ts,id) WHERE is_error=1",
  "DROP INDEX IF EXISTS idx_events_ts",
  "DROP INDEX IF EXISTS idx_events_tool",
  "DROP INDEX IF EXISTS idx_events_tool_time",
  "DROP INDEX IF EXISTS idx_events_error",
];

/** Column additions for existing databases (idempotent — new DBs already have them). */
const MIGRATIONS = {
  task_id: "TEXT",
  command_count: "INTEGER DEFAULT 0",
  reason: "TEXT",
  device_transport: "TEXT",
  rest_fallback: "TEXT",
  diagnostics: "TEXT",
};

class SqliteEventStore implements EventStore {
  readonly tasks?: TaskSessions;
  private history?: Operations;
  get operations(): Operations {
    return (this.history ??= new Operations(this.db, this, this.readOnly));
  }
  private readonly db: Database;
  constructor(
    db: Database,
    private readOnly = false,
  ) {
    this.db = db;
    // Let SQLite map up to 64 MiB of local history for scans, including worker readers.
    db.run("PRAGMA mmap_size = 67108864");
    if (readOnly) return;
    db.run("PRAGMA busy_timeout = 5000");
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = NORMAL");
    db.transaction(() => {
      for (const stmt of SCHEMA_STATEMENTS) db.run(stmt);
      const columns = new Set(
        db
          .query<{ name: string }, []>("PRAGMA table_info(events)")
          .all()
          .map((row) => row.name),
      );
      for (const [name, type] of Object.entries(MIGRATIONS)) {
        if (!columns.has(name)) db.run(`ALTER TABLE events ADD COLUMN ${name} ${type}`);
      }
    }).immediate();
    this.tasks = new TaskSessions(db);
  }

  insert(e: ToolEvent): void {
    this.db
      .query(
        `INSERT OR REPLACE INTO events
         (id, ts, tool, title, risk, device, transport, device_transport, rest_fallback,
          duration_ms, is_error, error,
          input, output, output_bytes, has_structured, truncated, reason, diagnostics,task_id,command_count)
         VALUES ($id,$ts,$tool,$title,$risk,$device,$transport,$devtransport,$restfallback,
                 $dur,$err,$errmsg,
          $input,$output,$obytes,$structured,$trunc,$reason,$diagnostics,$task,$commands)`,
      )
      .run({
        $task: e.taskId ?? null,
        $commands: e.commandCount ?? 0,
        $id: e.id,
        $ts: e.ts,
        $tool: e.tool,
        $title: e.title,
        $risk: e.risk,
        $device: e.device ?? null,
        $transport: e.transport ?? null,
        $devtransport: e.deviceTransport ?? null,
        $restfallback: e.restFallback ?? null,
        $dur: e.durationMs,
        $err: e.isError ? 1 : 0,
        $errmsg: e.error ?? null,
        $input: e.input,
        $output: e.output,
        $obytes: e.outputBytes,
        $structured: e.hasStructured ? 1 : 0,
        $trunc: e.truncated ? 1 : 0,
        $reason: e.reason ?? null,
        $diagnostics: JSON.stringify({
          commands: e.commands,
          clientSource: e.clientSource,
          phases: e.phases,
          logs: e.logs,
          logsTruncated: e.logsTruncated,
          bodyCaptured: e.bodyCaptured,
        }),
      });
  }

  timings(since: number) {
    const rows = this.db
      .query(
        `SELECT ts,tool,risk,duration_ms AS durationMs,is_error AS failed,
 CASE WHEN json_valid(diagnostics) THEN json_extract(diagnostics,'$.phases') END AS phase
 FROM events WHERE ts>=? ORDER BY ts DESC`,
      )
      .all(since) as {
      ts: number;
      tool: string;
      risk: Risk;
      durationMs: number;
      failed: number;
      phase: string | null;
    }[];
    return rows.map(({ failed, phase, ...row }) => ({
      ...row,
      phases: phase ? (JSON.parse(phase) as ToolEvent["phases"]) : undefined,
      isError: !!failed,
    }));
  }

  summaries({ since, limit = 200 }: SummaryWindow): ToolEvent[] {
    // Match query()'s window before aggregation. Avoid JSON parsing and body
    // redaction on the MCP event loop, including for large legacy captures.
    const clause = since == null ? "" : "WHERE ts >= $since";
    const rows = this.db
      .query(`SELECT id, task_id,command_count,ts, tool, title, risk, device, transport, device_transport, duration_ms, is_error, output_bytes, error, has_structured, truncated
      FROM events ${clause} ORDER BY ts DESC,id DESC LIMIT $limit`)
      .all({
        ...(since == null ? {} : { $since: since }),
        $limit: Math.min(Math.max(limit, 1), 5000),
      }) as Omit<Row, "input" | "output" | "reason" | "diagnostics" | "rest_fallback">[];
    return rows.map((r) => ({
      title: r.title,
      taskId: r.task_id ?? undefined,
      commandCount: r.command_count || undefined,
      transport: r.transport ?? undefined,
      deviceTransport: (r.device_transport ?? undefined) as ToolEvent["deviceTransport"],
      hasStructured: r.has_structured === 1,
      truncated: r.truncated === 1,
      input: "",
      output: "",
      id: r.id,
      ts: r.ts,
      tool: r.tool,
      risk: r.risk as Risk,
      device: r.device ?? undefined,
      durationMs: r.duration_ms,
      isError: r.is_error === 1,
      outputBytes: r.output_bytes,
      error: r.error ? redactAuditText(r.error) : undefined,
    }));
  }

  query(filter: EventFilter): ToolEvent[] {
    const where: string[] = [];
    const params: Record<string, string | number> = {};
    const order = filter.anchor?.side === "after" ? "ASC" : "DESC";
    if (filter.anchor) {
      const op = order === "ASC" ? ">" : "<";
      where.push(`(ts,id) ${op} ($anchorTs,$anchorId)`);
      params.$anchorTs = filter.anchor.ts;
      params.$anchorId = filter.anchor.id;
    }
    if (filter.taskId) {
      where.push("task_id = $task");
      params.$task = filter.taskId;
    }
    if (filter.tool) {
      where.push("tool = $tool");
      params.$tool = filter.tool;
    }
    if (filter.risk) {
      where.push("risk = $risk");
      params.$risk = filter.risk;
    }
    if (filter.device) {
      where.push("device = $device");
      params.$device = filter.device;
    }
    if (filter.status) {
      where.push(filter.status === "error" ? "is_error = 1" : "is_error = 0");
    }
    if (filter.since != null) {
      where.push("ts >= $since");
      params.$since = filter.since;
    }
    if (filter.until != null) {
      where.push("ts <= $until");
      params.$until = filter.until;
    }
    if (filter.q) {
      where.push(
        "(id LIKE $q OR tool LIKE $q OR title LIKE $q OR input LIKE $q OR output LIKE $q OR error LIKE $q OR reason LIKE $q)",
      );
      params.$q = `%${filter.q}%`;
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const limit = Math.min(Math.max(filter.limit ?? 200, 1), 5000);
    const offset = Math.max(filter.offset ?? 0, 0);
    if (filter.q) {
      // A raw legacy match may be a secret. Count and paginate only visible matches.
      const needle = filter.q.toLowerCase();
      const matches: ToolEvent[] = [];
      let visible = 0;
      const candidates = this.db.query<Row, Record<string, string | number>>(
        `SELECT * FROM events ${clause} ORDER BY ts ${order},id ${order}`,
      );
      for (const row of candidates.iterate(params)) {
        const event = rowToEvent(row);
        const fields = [
          event.id,
          event.tool,
          event.title,
          event.input,
          event.output,
          event.error,
          event.reason,
        ];
        if (!fields.some((value) => value?.toLowerCase().includes(needle))) continue;
        if (visible++ < offset) continue;
        matches.push(event);
        if (matches.length === limit) break;
      }
      return matches;
    }
    const rows = this.db
      .query(
        `SELECT * FROM events ${clause} ORDER BY ts ${order},id ${order} LIMIT $limit OFFSET $offset`,
      )
      .all({ ...params, $limit: limit, $offset: offset }) as Row[];
    return rows.map(rowToEvent);
  }

  get(id: string): ToolEvent | null {
    const row = this.db.query("SELECT * FROM events WHERE id = $id").get({ $id: id }) as Row | null;
    return row ? rowToEvent(row) : null;
  }

  total(): number {
    const r = this.db.query("SELECT COUNT(*) AS n FROM events").get() as { n: number };
    return r.n;
  }

  delete(ids: string[]): number {
    if (ids.length === 0) return 0;
    return this.db
      .query("DELETE FROM events WHERE id IN (SELECT value FROM json_each(?))")
      .run(JSON.stringify(ids)).changes;
  }

  clear(): number {
    return this.db.query("DELETE FROM events").run().changes;
  }

  prune(maxEvents: number): number {
    if (!Number.isSafeInteger(maxEvents) || maxEvents < 0)
      throw new RangeError("Invalid event retention limit");
    return this.db
      .query(`DELETE FROM events WHERE (ts,id) <= (
        SELECT ts,id FROM events ORDER BY ts DESC,id DESC LIMIT 1 OFFSET ?
      )`)
      .run(maxEvents).changes;
  }

  close(): void {
    this.tasks?.close();
    this.db.close();
  }
}

/** SQLite derives new sidecar permissions from the main file. Secure previous sidecars before reopening. */
function protectAuditFile(path: string, create: boolean) {
  let fd: number;
  try {
    fd = openSync(
      path,
      constants.O_RDWR |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK |
        (create ? constants.O_CREAT : 0),
      0o600,
    );
  } catch (error) {
    if (!create && (error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  try {
    const file = fstatSync(fd);
    const uid = process.getuid?.();
    if (!file.isFile() || file.nlink !== 1 || (uid !== undefined && file.uid !== uid))
      throw new Error(
        "Dashboard audit storage requires a single-link regular file owned by the service.",
      );
    if (uid !== undefined && (file.mode & 0o077) !== 0) fchmodSync(fd, 0o600);
  } finally {
    closeSync(fd);
  }
}

/**
 * Open (or create) a SQLite-backed event store at `path` (`:memory:` for an
 * ephemeral store). Dynamically imports `bun:sqlite` so this module is safe to
 * reference from Node-loaded code paths that never call it.
 */
export async function openSqliteStore(path: string): Promise<EventStore> {
  if (path !== ":memory:") {
    const parent = dirname(path);
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    const dir = lstatSync(parent);
    const uid = process.getuid?.();
    if (
      !dir.isDirectory() ||
      (uid !== undefined && ((dir.mode & 0o022) !== 0 || (dir.uid !== uid && dir.uid !== 0)))
    ) {
      throw new Error(
        "The dashboard audit directory must be protected against other local writers.",
      );
    }
    protectAuditFile(path, true);
    for (const suffix of ["-wal", "-shm", "-journal"]) protectAuditFile(path + suffix, false);
  }
  const { Database } = await import("bun:sqlite");
  const db = new Database(path, { create: true });
  try {
    return new SqliteEventStore(db);
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function openEventReader(path: string) {
  protectAuditFile(path, false);
  const { Database } = await import("bun:sqlite");
  return new SqliteEventStore(new Database(path, { readonly: true }), true);
}

/** Standalone export must not run migrations, resume tasks or start the dashboard. */
export async function* exportRecordedTasks(path: string, device: string, task?: string, since = 0) {
  const { Database } = await import("bun:sqlite");
  const db = new Database(path, { readonly: true });
  const store = new SqliteEventStore(db, true);
  try {
    const tasks = db.query<
      { id: string },
      [string, number, string | null, string | null]
    >(`SELECT task_id AS id FROM events
      WHERE device=? AND ts>=? AND task_id IS NOT NULL AND (? IS NULL OR task_id=?)
      GROUP BY task_id ORDER BY min(ts),task_id`);
    for (const { id } of tasks.iterate(device, since, task ?? null, task ?? null)) {
      const rows = store.operations.rows(device, id).filter((e) => e.ts >= since);
      if (rows.length) yield store.operations.trajectory(rows);
    }
  } finally {
    store.close();
  }
}
