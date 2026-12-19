/** Local Codex handoff. Only a recorded MikroTik call can bind this turn to a task. */
import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cleanSessionText, requestTitle } from "./observability/session-text";

interface HookEvent {
  session_id: string;
  turn_id: string;
  hook_event_name: string;
  prompt?: string;
  last_assistant_message?: string;
  tool_name?: string;
  tool_response?: {
    _meta?: Record<string, unknown>;
    content?: { type: string; text?: string }[];
  };
}

type Turn = {
  started: number;
  prompt?: string;
  task?: string;
  binding?: string;
  ambiguous?: boolean;
};
type Match = { id: string; binding: string; request: string; created: number };
const ttl = 60 * 60_000;

function publicText(value: unknown) {
  return typeof value === "string" && value.trim() && value.length <= 65536
    ? cleanSessionText(value)
    : "";
}

/** Never use a client-supplied task id alone, the last open session, a title or a time window. */
function attach(db: Database, event: HookEvent, turn: Turn) {
  const result = event.tool_response;
  const last = result?.content?.at(-1);
  const callId =
    result?._meta?.["mikrotik/toolCallId"] ??
    (last?.type === "text" && last.text?.match(/^Tool call ID: ([\da-f-]{36})$/i)?.[1]);
  if (typeof callId !== "string" || !/^[\da-f-]{36}$/i.test(callId)) return;
  const match = db
    .query<Match, [string, number]>(
      `SELECT t.id, t.binding, t.request, t.created
     FROM events e
              JOIN task_sessions t ON t.id = e.task_id
     WHERE e.id = ?
       AND e.ts >= ?
       AND t.state = 'open'
       AND t.archived = 0
       AND t.binding IS NOT NULL`,
    )
    .get(callId, turn.started);
  if (
    !match ||
    (result?._meta?.["mikrotik/taskSession"] && result._meta["mikrotik/taskSession"] !== match.id)
  )
    return;
  if (turn.task === match.id && turn.binding === match.binding) return;
  if (turn.task || turn.ambiguous) return { started: turn.started, ambiguous: true };
  const text = turn.prompt;
  if (text) {
    const now = Date.now();
    if (!match.request) {
      db.query("UPDATE task_sessions SET request=?,title=?,updated=? WHERE id=?").run(
        text,
        requestTitle(text),
        now,
        match.id,
      );
      db.query("INSERT INTO task_entries(task,ts,kind,text) VALUES(?,?,'start',?)").run(
        match.id,
        match.created,
        text,
      );
    } else if (
      match.created < turn.started &&
      !db
        .query(
          "SELECT 1 FROM task_entries WHERE task=? AND kind IN ('start','resume','answer') AND text=? AND ts>=?",
        )
        .get(match.id, text, turn.started)
    ) {
      db.query("INSERT INTO task_entries(task,ts,kind,text) VALUES(?,?,'resume',?)").run(
        match.id,
        turn.started,
        text,
      );
    }
  }
  return { started: turn.started, task: match.id, binding: match.binding };
}

function complete(db: Database, turn: Turn, message: string) {
  if (!turn.task || !turn.binding || !message) return;
  const now = Date.now();
  // Explicit finish/pause, idle expiry and later takeovers take priority.
  const changed = db
    .query(`UPDATE task_sessions
                            SET state='finished',
                                binding=NULL,
                                summary=?,
                                updated=?
                            WHERE id = ?
                              AND binding = ?
                              AND state = 'open'
                              AND archived = 0`)
    .run(message, now, turn.task, turn.binding);
  if (changed.changes)
    db.query("INSERT INTO task_entries(task,ts,kind,text) VALUES(?,?,'finished',?)").run(
      turn.task,
      now,
      message,
    );
}

/** No transcript access. A turn's temporary, redacted prompt is discarded at match, stop or interruption. */
export function handleCodexEvent(dir: string, event: HookEvent) {
  const config = join(dir, "enabled.json");
  if (
    existsSync(join(dir, "disabled")) ||
    !existsSync(config) ||
    !event.session_id ||
    !event.turn_id
  )
    return;
  const { dbPath, server } = JSON.parse(readFileSync(config, "utf8"));
  const key = createHash("sha256")
    .update(JSON.stringify([event.session_id, event.turn_id]))
    .digest("hex");
  const file = join(dir, `${key}.turn`);
  const now = Date.now();
  const kind = event.hook_event_name;
  if (kind === "UserPromptSubmit") {
    for (const name of readdirSync(dir)) {
      if (!/^[a-f0-9]{64}\.turn$/.test(name)) continue;
      const path = join(dir, name);
      if ((statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? now) < now - ttl)
        rmSync(path, { force: true });
    }
    writeFileSync(join(dir, "seen"), String(now), { mode: 0o600 });
    const prompt = publicText(event.prompt);
    if (prompt && !existsSync(file))
      writeFileSync(file, JSON.stringify({ started: now, prompt }), { mode: 0o600, flag: "wx" });
    return;
  }
  if (!existsSync(file)) return;
  if (kind === "Interrupt") return rmSync(file, { force: true });
  if (kind === "PostToolUse") {
    if (!event.tool_name?.startsWith(`mcp__${server}__`)) return;
  } else if (kind !== "Stop") return;
  // Do not open the events database just to discard a non-MikroTik prompt.
  const current: Turn = JSON.parse(readFileSync(file, "utf8"));
  if ((kind === "Stop" && !current.task) || current.started < now - ttl) {
    rmSync(file, { force: true });
    return;
  }
  const db = new Database(dbPath, { readwrite: true, create: false });
  try {
    db.run("PRAGMA busy_timeout=1500");
    const matched = db
      .transaction(() => {
        // Re-read under the writer lock. Parallel tool callbacks can share a turn.
        if (!existsSync(config) || !existsSync(file)) return false;
        const turn: Turn = JSON.parse(readFileSync(file, "utf8"));
        if (kind === "Stop") {
          complete(db, turn, publicText(event.last_assistant_message));
          return false;
        }
        const link = attach(db, event, turn);
        if (!link) return false;
        const temp = `${file}.${randomUUID()}`;
        try {
          writeFileSync(temp, JSON.stringify(link), { mode: 0o600, flag: "wx" });
          renameSync(temp, file);
        } finally {
          rmSync(temp, { force: true });
        }
        return !link.ambiguous;
      })
      .immediate();
    if (matched) writeFileSync(join(dir, "matched"), String(now), { mode: 0o600 });
  } finally {
    if (kind === "Stop") rmSync(file, { force: true });
    db.close();
  }
}

if (import.meta.main) {
  try {
    const input = await globalThis.Bun.stdin.text();
    handleCodexEvent(import.meta.dir, JSON.parse(input));
  } catch {
    // Hooks must never interrupt a chat or print a prompt, response or database error.
    try {
      writeFileSync(join(import.meta.dir, "failed"), String(Date.now()), { mode: 0o600 });
    } catch {}
  }
}
