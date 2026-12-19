import { taskTime } from "./task-time";
import type { ToolAccess } from "../core/context";
import type { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { redactAuditText } from "./event";

export const taskInput = z.strictObject({
  action: z.enum([
    "prepare",
    "start",
    "resume",
    "status",
    "progress",
    "question",
    "answer",
    "pause",
    "finish",
  ]),
  request: z
    .string()
    .min(1)
    .max(65536)
    .optional()
    .describe(
      "Copy the user message verbatim including language, whitespace and Markdown. Omit secrets and private configuration.",
    ),
  id: z
    .string()
    .uuid()
    .optional()
    .describe("Required for resume, progress, question, answer, pause and finish."),
  message: z
    .string()
    .min(1)
    .max(16384)
    .optional()
    .describe(
      "Exact public progress update, assistant question or user answer. Omit credentials, private reasoning and system messages.",
    ),
  questionId: z
    .string()
    .uuid()
    .optional()
    .describe("For answer, the questionId returned by question."),
  options: z
    .array(z.string().min(1).max(1024))
    .min(1)
    .max(20)
    .optional()
    .describe("For question only. Exact choice labels in display order, if offered."),
  summary: z
    .string()
    .min(1)
    .max(65536)
    .optional()
    .describe(
      "On finish, the full final reply in the original Markdown, not a paraphrase. On pause, a handoff note. Omit secrets.",
    ),
  fresh: z
    .boolean()
    .optional()
    .describe("Start a different task despite related unfinished sessions."),
  remember: z
    .boolean()
    .optional()
    .describe("Save a useful, non-sensitive finish summary in enabled knowledge memory."),
});
export type TaskInput = z.infer<typeof taskInput>;
export const taskEdit = z.strictObject({
  id: z.string().uuid(),
  action: z.enum(["pause", "finish", "reopen", "rename", "archive", "restore"]),
  title: z.string().trim().min(1).max(140).optional(),
});
export const idleMs = 5 * 60_000;
type Task = {
  id: string;
  title: string;
  request: string;
  state: "open" | "idle" | "paused" | "ready" | "finished";
  summary: string;
  created: number;
  updated: number;
  archived: number;
};
type Link = { owner: string; binding: string };
type Entry = { kind: string; text: string; ts: number; questionId?: string; options?: string[] };

/** Keep question metadata on the same row without changing the table used by older servers. */
function readEntry(row: Entry): Entry {
  if (row.kind !== "question" && row.kind !== "answer") return row;
  const { text, questionId, options } = JSON.parse(row.text) as Entry;
  return { ...row, text, questionId, ...(options && { options }) };
}
type LearnedTool = { name: string; found: number; described: number; parameters: number };
export interface TaskDiscovery {
  record: (names: string[], kind: "find" | "describe", inline?: string) => void;
}
const discoveryByServer = new WeakMap<object, { id: string; discovery: TaskDiscovery }>();
const bindings = new WeakMap<object, string>();
/** A task follows one MCP connection at a time. Only the same principal can reclaim it. */
export function taskLink(server: object, subject: string | undefined, agent: string): Link {
  let binding = bindings.get(server);
  if (!binding) {
    binding = randomUUID();
    bindings.set(server, binding);
  }
  return {
    binding,
    owner: createHash("sha256")
      .update(subject ?? `local:${agent}`)
      .digest("hex"),
  };
}
function clean(s: string) {
  // Structured redaction serializes JSON. Preserve original spacing when nothing was masked.
  let safe = redactAuditText(s);
  if (safe !== s && /^\s*(?:\[|\{)/.test(s)) {
    // Comparing the original tokens also guards against duplicate keys lost by JSON.parse.
    const compact = s.replace(/"(?:\\.|[^"\\])*"|\s+/g, (part) => (part[0] === '"' ? part : ""));
    if (compact === safe) safe = s;
  }
  return safe.replace(/\b(?:sk-[\w-]{12,}|Bearer\s+[\w.~-]+)\b/gi, "[redacted]");
}
function requestTitle(text: string) {
  return text.trim().split(/\r?\n/, 1)[0]!.slice(0, 100);
}
function terms(s: string) {
  return new Set(
    s
      .normalize("NFKC")
      .toLowerCase()
      .replaceAll("ي", "ی")
      .replaceAll("ك", "ک")
      .match(/[\p{L}\p{N}]{2,}/gu) ?? [],
  );
}
// Push only invalidations. Titles, requests and commands stay behind the dashboard API.
const listeners = new Set<(id: string) => void>();
export function subscribeTasks(listener: (id: string) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function changed(id: string) {
  queueMicrotask(() => {
    for (const listener of listeners) listener(id);
  });
}
const fields = "id,title,request,state,summary,created,updated,archived";
const totals = `count(e.id) calls,coalesce(sum(e.is_error),0) errors,coalesce(sum(e.duration_ms),0) duration,
 count(distinct e.device) devices,coalesce(sum(e.command_count),0) commands`;

/** Local task journal. Retain the request once and reference the existing, redacted event history. */
export class TaskSessions {
  private timer: ReturnType<typeof setInterval>;
  private running = new Map<string, Set<{ tool: string }>>();
  constructor(private db: Database) {
    db.run(`CREATE TABLE IF NOT EXISTS task_sessions(
 id TEXT PRIMARY KEY,owner TEXT NOT NULL,binding TEXT UNIQUE,title TEXT NOT NULL,request TEXT NOT NULL,
 state TEXT NOT NULL,summary TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,updated INTEGER NOT NULL,archived INTEGER NOT NULL DEFAULT 0)`);
    db.run(
      "CREATE TABLE IF NOT EXISTS task_entries(task TEXT NOT NULL,ts INTEGER NOT NULL,kind TEXT NOT NULL,text TEXT NOT NULL)",
    );
    db.run("CREATE INDEX IF NOT EXISTS task_entries_task ON task_entries(task,ts)");
    db.run("CREATE INDEX IF NOT EXISTS task_owner ON task_sessions(owner,updated)");
    db.run("CREATE INDEX IF NOT EXISTS events_task ON events(task_id,ts)");
    db.run(`CREATE TABLE IF NOT EXISTS task_tools(
    task TEXT NOT NULL,name TEXT NOT NULL,found INTEGER NOT NULL,described INTEGER NOT NULL,
    parameters INTEGER NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(task,name))`);
    this.sweep();
    this.timer = setInterval(() => {
      try {
        this.sweep();
      } catch {
        /* Retry on next tick if another writer is busy. */
      }
    }, 15000);
    this.timer.unref?.();
  }
  close() {
    clearInterval(this.timer);
  }
  private note(id: string, kind: string, text = "", now = Date.now()) {
    this.db.query("INSERT INTO task_entries VALUES(?,?,?,?)").run(id, now, kind, text);
    changed(id);
  }
  /** Return unresolved questions even when the last eight entries no longer contain them. */
  private pendingQuestions(id: string) {
    return this.db
      .query<Entry, [string, string]>(
        `SELECT kind,text,ts FROM task_entries WHERE task=? AND kind='question'
       AND json_extract(text,'$.questionId') NOT IN
       (SELECT json_extract(text,'$.questionId') FROM task_entries WHERE task=? AND kind='answer')
       ORDER BY ts,rowid`,
      )
      .all(id, id)
      .map(readEntry);
  }
  private transition(id: string, state: Task["state"], summary = "", now = Date.now()) {
    this.db
      .query(
        "UPDATE task_sessions SET state=?, binding=NULL,updated=?,summary=coalesce(nullif(?,''),summary) WHERE id=?",
      )
      .run(state, now, summary, id);
    this.note(id, state, summary, now);
  }
  sweep(now = Date.now()) {
    // Another process may share the events database. Keep active long-running calls leased.
    for (const id of this.running.keys()) {
      this.db.query("UPDATE task_sessions SET updated=? WHERE id=? AND state='open'").run(now, id);
    }
    const stale = this.db
      .query<{ id: string }, [number]>(
        "SELECT id FROM task_sessions WHERE state='open' AND updated<=?",
      )
      .all(now - idleMs);
    for (const { id } of stale)
      if (!this.running.has(id)) {
        const change = this.db
          .query(
            "UPDATE task_sessions SET binding=NULL,state='idle' WHERE id=? AND state='open' AND updated<=?",
          )
          .run(id, now - idleMs);
        if (change.changes) this.note(id, "idle", "", now);
      }
  }
  private current(link: Link) {
    return this.db
      .query<Task, [string, string]>(
        `SELECT ${fields} FROM task_sessions WHERE owner=? AND binding=? AND state='open'`,
      )
      .get(link.owner, link.binding);
  }
  /** Snapshot association before execution so concurrent completion cannot reassign a call. */
  begin(link: Link, fallbackTitle?: string, tool = "") {
    let active = this.current(link);
    const created = !active && !!fallbackTitle;
    if (!active && fallbackTitle) {
      // Clients that did not supply a chat message still get an honest command history.
      const id = randomUUID(),
        now = Date.now();
      this.db
        .query(
          "INSERT INTO task_sessions(id,owner,binding,title,request,state,created,updated) VALUES(?,?,?,?,'','open',?,?)",
        )
        .run(id, link.owner, link.binding, clean(fallbackTitle), now, now);
      active = this.current(link);
    }
    if (!active) return;
    const id = active.id;
    const calls = this.running.get(id) ?? new Set<{ tool: string }>();
    const currentCall = { tool };
    calls.add(currentCall);
    this.running.set(id, calls);
    changed(id);
    return {
      id,
      created,
      done: () => {
        if (!calls.delete(currentCall)) return;
        if (!calls.size) this.running.delete(id);
        changed(id);
        this.db
          .query("UPDATE task_sessions SET updated=? WHERE id=? AND binding=?")
          .run(Date.now(), id, link.binding);
      },
    };
  }
  private candidates(owner: string, text: string) {
    const words = terms(text);
    const rows = this.db
      .query<Task, [string]>(
        `SELECT ${fields} FROM task_sessions WHERE owner=? AND archived=0 AND state!='finished' ORDER BY updated DESC LIMIT 500`,
      )
      .all(owner);
    return rows
      .map((t) => {
        const keys = terms(`${t.title} ${t.request}`);
        const hits = [...words].filter((w) => keys.has(w)).length;
        return {
          ...t,
          score: text === t.request ? 1 : hits / Math.max(1, words.size + keys.size - hits),
        };
      })
      .filter((t) => t.score >= 0.25)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
  }
  control(link: Link, input: TaskInput) {
    const { action, id } = input;
    const text = clean(input.request ?? "");
    const summary = clean(input.summary ?? "");
    this.sweep();
    return this.db
      .transaction(() => {
        const current = this.current(link);
        if (input.options && action !== "question")
          throw new Error("Options belong to a question.");
        if (input.questionId && action !== "answer")
          throw new Error("Only answers use questionId.");
        if (action === "status")
          return { current, pendingQuestions: current ? this.pendingQuestions(current.id) : [] };
        if (action === "progress" || action === "question" || action === "answer") {
          if (!current || current.id !== id) throw new Error("Use the active task ID.");
          if (!input.message?.trim()) throw new Error("Provide a user-visible message.");
          if (input.options?.some((choice) => !choice.trim())) throw new Error("Empty choice.");
          const questionId = action === "question" ? randomUUID() : input.questionId;
          if (
            action === "answer" &&
            (!questionId ||
              !this.pendingQuestions(id).some((entry) => entry.questionId === questionId))
          )
            throw new Error("Use a pending questionId from this session.");
          const now = Date.now();
          const text = clean(input.message);
          const body = questionId
            ? JSON.stringify({ questionId, text, options: input.options?.map(clean) })
            : text;
          this.note(id, action, body, now);
          this.db.query("UPDATE task_sessions SET updated=? WHERE id=?").run(now, id);
          return { id, state: current.state, recorded: true, questionId };
        }
        if (action === "resume" && !id) throw new Error("Provide the session ID to resume.");
        if (action === "prepare" || action === "start") {
          if (!text.trim()) throw new Error("Provide the user request without credentials.");
          // A first tool call may have opened a session before the client supplied its prompt.
          // Require the exact live binding and ID. Never merge by title or similarity.
          if (action === "start" && id) {
            if (!current || current.id !== id || input.fresh)
              throw new Error("Provide the current automatic session ID without fresh.");
            if (current.request) {
              if (current.request === text) return { current };
              throw new Error("Request already recorded. Use resume for a follow-up.");
            }
            this.db
              .query("UPDATE task_sessions SET request=?,title=?,updated=? WHERE id=?")
              .run(text, requestTitle(text), Date.now(), id);
            this.note(id, "start", text, current.created);
            return { current: this.current(link) };
          }
          const matches = this.candidates(link.owner, text);
          if (action === "prepare" || (matches.length && !input.fresh))
            return { current, matches, choiceRequired: matches.length > 0 };
        }
        if (action === "finish" || action === "pause") {
          if (input.summary !== undefined && !summary.trim())
            throw new Error("Provide a non-empty summary.");
          if (!current || current.id !== id) throw new Error("Use the active task ID.");
          this.transition(current.id, action === "finish" ? "finished" : "paused", summary);
          return { id: current.id, state: action === "finish" ? "finished" : "paused", summary };
        }
        const now = Date.now();
        if (action === "resume") {
          const target = this.db
            .query<Task & { binding: string | null }, [string, string]>(
              `SELECT ${fields},binding FROM task_sessions WHERE id=? AND owner=? AND archived=0`,
            )
            .get(id ?? "", link.owner);
          if (!target) throw new Error("Session not available.");
          if (target.binding && target.binding !== link.binding)
            throw new Error("Session still active elsewhere. Pause it or wait for idle closure.");
          if (current && current.id !== target.id) this.transition(current.id, "paused");
          this.db
            .query("UPDATE task_sessions SET binding=?,state='open',updated=? WHERE id=?")
            .run(link.binding, now, target.id);
          this.note(target.id, "resume", text);
          const recent = this.db
            .query(
              "SELECT tool,device,ts,is_error AS failed FROM events WHERE task_id=? ORDER BY ts DESC LIMIT 12",
            )
            .all(target.id);
          return {
            current: this.current(link),
            recent,
            history: this.entries(target.id).slice(-8),
            pendingQuestions: this.pendingQuestions(target.id),
          };
        }
        if (current) this.transition(current.id, "paused");
        const key = randomUUID();
        this.db
          .query(
            "INSERT INTO task_sessions(id,owner,binding,title,request,state,created,updated) VALUES(?,?,?,?,?,'open',?,?)",
          )
          .run(key, link.owner, link.binding, requestTitle(text), text, now, now);
        this.note(key, "start", text, now);
        return { current: this.current(link) };
      })
      .immediate();
  }
  /** Keep catalog names and discovery stages, never queries, arguments or cached device data. */
  discovery(server: object, id: string): TaskDiscovery {
    const previous = discoveryByServer.get(server);
    if (previous?.id === id) return previous.discovery;
    const discovery: TaskDiscovery = {
      record: (names, kind, inline) => {
        try {
          const put = this.db
            .query(`INSERT INTO task_tools(task,name,found,described,parameters,updated)
          VALUES(?,?,?,?,?,?) ON CONFLICT(task,name) DO UPDATE SET
          found=max(found,excluded.found),described=max(described,excluded.described),
          parameters=max(parameters,excluded.parameters),updated=excluded.updated`);
          const now = Date.now();
          this.db.transaction(() => {
            for (const name of names)
              put.run(
                id,
                name,
                Number(kind === "find"),
                Number(kind === "describe"),
                Number(kind === "describe" || name === inline),
                now,
              );
          })();
        } catch {
          /* Discovery bookkeeping must not prevent a tool lookup. */
        }
      },
    };
    discoveryByServer.set(server, { id, discovery });
    return discovery;
  }
  learned(id: string) {
    return this.db
      .query<LearnedTool, [string]>(
        "SELECT name,found,described,parameters FROM task_tools WHERE task=? ORDER BY described DESC,parameters DESC,updated DESC,name",
      )
      .all(id);
  }
  /** Reconstruct parameter hints from the current connection's published schemas. */
  toolMemory(id: string, tools: ToolAccess) {
    const found: string[] = [],
      described: string[] = [],
      ready: string[] = [];
    const parameters: Record<string, string[]> = {};
    let remaining = 12000;
    for (const row of this.learned(id)) {
      if (tools.shape(row.name) === undefined) continue;
      if (row.found) found.push(row.name);
      if (row.described) described.push(row.name);
      if (!row.parameters) continue;
      ready.push(row.name);
      const schema = tools.schema(row.name);
      if (!schema || remaining <= 0) continue;
      const required = new Set(Array.isArray(schema.required) ? schema.required : []);
      const hints = Object.entries(
        (schema.properties ?? {}) as Record<string, { type?: string }>,
      ).map(([key, v]) => `${key}${required.has(key) ? "" : "?"}:${v.type ?? "value"}`);
      const size = JSON.stringify(hints).length;
      if (size <= remaining) {
        parameters[row.name] = hints;
        remaining -= size;
      }
    }
    return { found, described, ready, parameters };
  }
  entries(id: string) {
    return this.db
      .query<Entry, [string]>(
        "SELECT kind,text,ts FROM task_entries WHERE task=? ORDER BY ts,rowid",
      )
      .all(id)
      .map(readEntry);
  }
  list(search = "", archived = false, offset = 0, range = "") {
    const q = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    const clause = search
      ? `WHERE t.archived=? AND (t.id LIKE ? ESCAPE '\\' OR t.title LIKE ? ESCAPE '\\' OR t.request LIKE ? ESCAPE '\\' OR t.summary LIKE ? ESCAPE '\\' OR EXISTS(SELECT 1 FROM task_entries n WHERE n.task=t.id AND n.text LIKE ? ESCAPE '\\') OR EXISTS(SELECT 1 FROM events c WHERE c.task_id=t.id AND (c.tool LIKE ? ESCAPE '\\' OR c.device LIKE ? ESCAPE '\\')))`
      : "WHERE t.archived=?";
    const params = search ? [Number(archived), q, q, q, q, q, q, q] : [Number(archived)];
    const page = this.db
      .query<
        Task & {
          calls: number;
          commands: number;
          duration: number;
          errors: number;
          devices: number;
        },
        (string | number)[]
      >(
        `SELECT t.*, ${totals} FROM (SELECT ${fields} FROM task_sessions t ${clause} ORDER BY updated DESC LIMIT 100 OFFSET ?) t LEFT JOIN events e ON e.task_id=t.id GROUP BY t.id ORDER BY t.updated DESC`,
      )
      .all(...params, offset);
    const stats = this.db
      .query(
        `SELECT count(distinct t.id) total,count(distinct CASE WHEN t.state='open' THEN t.id END) active,count(distinct CASE WHEN t.state='finished' THEN t.id END) finished,${totals} FROM task_sessions t LEFT JOIN events e ON e.task_id=t.id ${clause}`,
      )
      .get(...params);
    if (!range) return { page, stats };
    // Rolling windows end at the same instant for both charts, independent of pagination.
    const end = Date.now() + 1;
    const days = range === "28d" ? 28 : range === "7d" ? 7 : 1;
    const count = days === 1 ? 24 : 28;
    const start = end - days * 86400000;
    const width = (end - start) / count;
    const source = `FROM task_sessions t JOIN events e ON e.task_id=t.id ${clause} AND e.ts>=? AND e.ts<?`;
    const buckets = this.db
      .query(
        `SELECT CAST((e.ts - ?) / ? AS INTEGER) slot, ${totals} ${source} GROUP BY slot ORDER BY slot`,
      )
      .all(start, width, ...params, start, end);
    const tools = this.db
      .query(
        `SELECT e.tool, count(*) calls ${source} GROUP BY e.tool ORDER BY calls DESC,e.tool LIMIT 4`,
      )
      .all(...params, start, end);
    // Active tasks stay reachable even when the journal is on an older page.
    const live = this.db
      .query<{ id: string; title: string; created: number; updated: number }, (string | number)[]>(
        `SELECT t.id,t.title,t.created,t.updated,${totals} FROM task_sessions t LEFT JOIN events e ON e.task_id=t.id ${clause} AND t.state='open' GROUP BY t.id ORDER BY t.created DESC`,
      )
      .all(...params)
      .map((row) => ({
        ...row,
        running: this.running.get(row.id)?.size ?? 0,
        executing: Array.from(this.running.get(row.id) ?? [], (call) => call.tool).filter(Boolean),
        recent: this.db
          .query(
            "SELECT tool,ts,duration_ms AS duration,is_error AS failed FROM events WHERE task_id=? ORDER BY ts DESC LIMIT 16",
          )
          .all(row.id),
      }));
    // One indexed batch for the displayed history and all active cards, without entry text.
    const ids = [...new Set([...page, ...live].map((t) => t.id))];
    const history = new Map<string, Pick<Entry, "kind" | "ts">[]>();
    if (ids.length) {
      const changes = this.db
        .query<{ task: string; kind: string; ts: number }, [string]>(
          "SELECT task,kind,ts FROM task_entries WHERE task IN (SELECT value FROM json_each(?)) ORDER BY task,ts,rowid",
        )
        .all(JSON.stringify(ids));
      for (const row of changes) {
        const list = history.get(row.task) ?? [];
        list.push(row);
        history.set(row.task, list);
      }
    }
    const withTime = <T extends { id: string; created: number }>(row: T) => ({
      ...row,
      pendingCount: (history.get(row.id) ?? []).reduce(
        (n, item) => n + Number(item.kind === "question") - Number(item.kind === "answer"),
        0,
      ),
      ...taskTime(row.created, history.get(row.id) ?? []),
    });
    return {
      page: page.map(withTime),
      stats,
      live: live.map(withTime),
      activity: { start, width, count, buckets, tools },
    };
  }
  detail(id: string) {
    const task = this.db
      .query<Task, [string]>(`SELECT ${fields} FROM task_sessions WHERE id=?`)
      .get(id);
    if (!task) return null;
    return {
      task,
      entries: this.entries(id),
      learned: this.learned(id),
      byTool: this.db
        .query(
          `SELECT e.tool,e.risk,${totals} FROM events e WHERE e.task_id=? GROUP BY e.tool,e.risk ORDER BY calls DESC`,
        )
        .all(id),
      report: this.db
        .query(
          `SELECT e.device,${totals} FROM events e WHERE e.task_id=? GROUP BY e.device ORDER BY calls DESC`,
        )
        .all(id),
    };
  }
  edit(input: z.infer<typeof taskEdit>) {
    const { id, action } = input;
    this.db
      .transaction(() => {
        const task = this.db
          .query<Task, [string]>(`SELECT ${fields} FROM task_sessions WHERE id=?`)
          .get(id);
        if (!task) throw new Error("Unknown session");
        if (action === "rename" && input.title)
          this.db.query("UPDATE task_sessions SET title=? WHERE id=?").run(clean(input.title), id);
        else if (action === "archive" || action === "restore") {
          if (task.state === "open") throw new Error("Pause the active session before archiving.");
          this.db
            .query("UPDATE task_sessions SET archived=? WHERE id=?")
            .run(Number(action === "archive"), id);
        } else if (action === "pause" || action === "finish")
          this.transition(id, action === "pause" ? "paused" : "finished");
        else if (action === "reopen" && task.state !== "open" && !task.archived)
          this.transition(id, "ready");
        else throw new Error("Invalid session change.");
      })
      .immediate();
    changed(id);
  }
}
