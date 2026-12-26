import { decode } from "@toon-format/toon";
import { VERSION } from "../version";
import { z } from "zod";
import type { Database } from "bun:sqlite";
import type { EventStore } from "../observability/store";
import type { ToolEvent } from "../observability/event";
import { redactAuditText } from "../observability/event";
import { callSummary, context, historyDenial } from "../observability/history";
import { evaluateAccess, getAccessPolicy } from "../core/access";
import { OperationIndex, operationText } from "./operation-ranking";
import type { MemoryFact } from "./knowledge";
import { assertMemorySafe } from "./knowledge";
import type { MemoryStore } from "./store";

export const identifier = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);
const entity = z.string().trim().min(1).max(200);
const operationFilters = {
  task_id: identifier.optional(),
  since: z.number().int().nonnegative().optional(),
  until: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(25).default(5),
  mode: z.enum(["lexical", "hybrid"]).optional(),
  offset: z.number().int().min(0).max(1000000).default(0),
  window: z.number().int().min(1).max(2000).default(250),
};
export const OperationSearch = z.object({
  ...operationFilters,
  entityName: entity,
  query: z.string().trim().min(1).max(500),
});
export const Sketch = z.object({
  task_id: identifier,
  entityName: entity,
  units: z.number().int().min(2).max(40).default(10),
  max_chars: z.number().int().min(800).max(40000).default(6000),
});
export const Outcome = z.object({
  call_id: identifier,
  before_id: identifier.optional(),
  check_id: identifier.optional(),
  snapshot_id: identifier.optional().describe("Saved capture/get/diff config snapshot call ID."),
  state: z.enum([
    "observed",
    "inferred",
    "applied",
    "verified",
    "failed",
    "reverted",
    "superseded",
    "unverified",
  ]),
  check: z
    .object({
      field: z.string().min(1).max(100),
      expected: z.union([z.string().max(200), z.number(), z.boolean()]),
    })
    .optional()
    .describe(
      "Exact top-level field and expected value in the later READ JSON or TOON result. For plain text, field=$line matches a complete line.",
    ),
  fact_id: z.number().int().positive().optional(),
  revision: z.number().int().positive().optional(),
  share: z.enum(["device", "group", "shared"]).default("device"),
  group: entity.optional(),
  confirmSharing: z.boolean().optional(),
  expectedVersion: z.number().int().min(0).default(0),
});
type Result = z.infer<typeof Outcome>;
type Assessment = Omit<Result, "check" | "confirmSharing" | "expectedVersion"> & {
  version: number;
  recorded: number;
  factCreated?: number;
  groupRevision?: number;
};
const hostTool =
  /^(?:memory_|task_session$|list_tool_calls$|get_tool_call$|invoke_tool$|find_tools$|describe_tool$)/;

function allowed(tool: string, device: string) {
  return evaluateAccess(getAccessPolicy(), { tool, device, risk: "READ", now: Date.now() }).allowed;
}

export function checkHistory(device: string) {
  if (!allowed("list_tool_calls", device) || !allowed("get_tool_call", device))
    throw new Error("Access denied to tool history.");
}

function visible(e: ToolEvent, device: string) {
  return (
    e.device === device &&
    !hostTool.test(e.tool) &&
    !historyDenial(e) &&
    !e.commands?.some((c) => c.device !== device)
  );
}

function checkPassed(event: ToolEvent, check: NonNullable<Result["check"]>) {
  if (
    event.risk !== "READ" ||
    event.isError ||
    event.truncated ||
    event.bodyCaptured === false ||
    !event.output.trim()
  )
    throw new Error("Verification requires a complete successful READ with captured output.");
  const output = redactAuditText(event.output);
  if (/redacted|omitted|«|\[hidden\]/i.test(output))
    throw new Error("Cannot verify masked evidence.");
  if (check.field === "$line") {
    const value = String(check.expected).trim();
    if (!value) throw new Error("Provide an expected line.");
    return output.split(/\r?\n/).some((line) => line.trim() === value);
  }
  let parsed;
  try {
    parsed = output.trimStart().startsWith("{") ? JSON.parse(output) : decode(output);
  } catch {
    throw new Error("Expected JSON or TOON for verification.");
  }
  if (!parsed || typeof parsed !== "object" || !Object.hasOwn(parsed, check.field))
    throw new Error("Verification field missing.");
  return parsed[check.field] === check.expected;
}

export class Operations {
  private cache?: OperationIndex;

  get index() {
    return (this.cache ??= new OperationIndex(this.db));
  }

  private hasOutcomes = true;

  constructor(
    private db: Database,
    private store: EventStore,
    readOnly = false,
  ) {
    if (readOnly) {
      this.hasOutcomes = !!db
        .query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='operation_outcomes'")
        .get();
      return;
    }
    this.cache = new OperationIndex(db);
    db.run(`
      CREATE TABLE IF NOT EXISTS operation_outcomes(
        action TEXT NOT NULL, version INTEGER NOT NULL, check_id TEXT, before_id TEXT,
        snapshot_id TEXT, fact INTEGER, revision INTEGER, assessment TEXT NOT NULL,
        PRIMARY KEY(action,version)
      );
      CREATE INDEX IF NOT EXISTS outcome_fact ON operation_outcomes(fact,revision);
      CREATE INDEX IF NOT EXISTS outcome_check ON operation_outcomes(check_id);
      CREATE INDEX IF NOT EXISTS outcome_before ON operation_outcomes(before_id);
      CREATE INDEX IF NOT EXISTS outcome_snapshot ON operation_outcomes(snapshot_id);
      CREATE TRIGGER IF NOT EXISTS expire_evidence AFTER DELETE ON events BEGIN
        DELETE FROM operation_index WHERE id=old.id;
        DELETE FROM operation_outcomes WHERE action=old.id OR action IN (
          SELECT action FROM operation_outcomes
          WHERE check_id=old.id OR before_id=old.id OR snapshot_id=old.id
        );
      END;
      CREATE TRIGGER IF NOT EXISTS replace_evidence BEFORE INSERT ON events
      WHEN EXISTS(SELECT 1 FROM events WHERE id=new.id) BEGIN
        DELETE FROM events WHERE id=new.id;
      END;
    `);
  }

  event(id: string) {
    const row = this.store.get(id);
    if (!row?.device || !visible(row, row.device))
      throw new Error("Evidence unavailable or outside current scope.");
    checkHistory(row.device);
    return row;
  }

  private related(event: ToolEvent, a: Assessment) {
    return [a.before_id, a.snapshot_id, a.check_id]
      .filter((id): id is string => !!id)
      .every((id) => {
        const row = this.store.get(id);
        return row && row.taskId === event.taskId && visible(row, event.device!);
      });
  }

  latest(event: ToolEvent) {
    if (!this.hasOutcomes) return;
    const row = this.db
      .query<{ assessment: string }, [string]>(
        "SELECT assessment FROM operation_outcomes WHERE action=? ORDER BY version DESC LIMIT 1",
      )
      .get(event.id);
    if (!row) return;
    const assessment = JSON.parse(row.assessment) as Assessment;
    if (this.related(event, assessment)) return assessment;
  }

  record(input: Result, memory: MemoryStore) {
    return this.db.transaction(() => this.save(input, memory)).immediate();
  }

  private save(input: Result, memory: MemoryStore) {
    const { check, confirmSharing, expectedVersion, ...data } = Outcome.parse(input);
    const action = this.event(data.call_id);
    const device = action.device!;
    if (!action.taskId) throw new Error("A task session is required.");
    const sibling = (id: string) => {
      const row = this.event(id);
      if (row.device !== device || row.taskId !== action.taskId || row.id === action.id)
        throw new Error("Evidence must be distinct calls in the same task and device.");
      return row;
    };
    if (data.before_id) {
      const before = sibling(data.before_id);
      if (before.ts + before.durationMs > action.ts)
        throw new Error("Baseline must precede the action.");
    }
    if (data.snapshot_id) {
      const snapshot = sibling(data.snapshot_id);
      if (
        snapshot.isError ||
        !["capture_config_snapshot", "get_config_snapshot", "diff_config_snapshots"].includes(
          snapshot.tool,
        )
      )
        throw new Error("Expected a successful config snapshot call.");
    }
    const measured = data.state === "verified" || data.state === "failed";
    if (
      (measured || data.state === "applied" || data.state === "reverted") &&
      (action.risk === "READ" || action.isError)
    )
      throw new Error("Expected a successful change.");
    if (measured) {
      if (!data.check_id || !check) throw new Error("Supply a later read and expected result.");
      const read = sibling(data.check_id);
      if (read.ts <= action.ts || read.ts < action.ts + action.durationMs)
        throw new Error("Verification must follow the change.");
      assertMemorySafe(JSON.stringify(check));
      if (checkPassed(read, check) !== (data.state === "verified"))
        throw new Error("Outcome disagrees with recorded check.");
    } else if (data.check_id || check) throw new Error("Only measured outcomes take a check.");
    const assessment: Assessment = { ...data, version: expectedVersion + 1, recorded: Date.now() };
    if (data.fact_id || data.revision) {
      if (!data.fact_id || !data.revision)
        throw new Error("Provide fact_id and revision together.");
      const fact = memory.fact(data.fact_id);
      if (
        fact.entityName !== device ||
        fact.scope !== "device" ||
        fact.revision !== data.revision ||
        fact.status !== "active"
      )
        throw new Error("Expected current device fact and revision.");
      assessment.factCreated = fact.createdAt;
    }
    if (data.group && data.share !== "group") throw new Error("Use group only with group sharing.");
    if (data.share !== "device") {
      if (!confirmSharing || !measured)
        throw new Error("Only explicitly confirmed measured outcomes can be shared.");
      if (data.share === "group") {
        const group = memory.scope(data.group ?? "");
        if (group.scope !== "group" || !group.members.includes(device))
          throw new Error("Source outside group.");
        assessment.groupRevision = group.revision;
      }
    }
    const previous = this.latest(action);
    if ((previous?.version ?? 0) !== expectedVersion) throw new Error("Stale outcome version.");
    this.db
      .query("INSERT INTO operation_outcomes VALUES(?,?,?,?,?,?,?,?)")
      .run(
        action.id,
        assessment.version,
        data.check_id ?? null,
        data.before_id ?? null,
        data.snapshot_id ?? null,
        data.fact_id ?? null,
        data.revision ?? null,
        JSON.stringify(assessment),
      );
    return assessment;
  }

  evidence(id: string) {
    const action = this.event(id);
    const rows = this.db
      .query<{ assessment: string }, [string]>(
        "SELECT assessment FROM operation_outcomes WHERE action=? ORDER BY version DESC LIMIT 100",
      )
      .all(id);
    const history = rows
      .map((row) => JSON.parse(row.assessment) as Assessment)
      .filter((a) => this.related(action, a));
    const ids = new Set(history.flatMap((a) => [a.before_id, a.snapshot_id, a.check_id]));
    return {
      action: callSummary(action),
      history,
      related: [...ids].flatMap((ref) => (ref ? [callSummary(this.event(ref))] : [])),
      context: context(this.store, action, 2, 2),
    };
  }

  links(fact: MemoryFact) {
    const rows = this.db
      .query<{ assessment: string }, [number, number]>(
        "SELECT assessment FROM operation_outcomes WHERE fact=? AND revision=? ORDER BY rowid DESC LIMIT 50",
      )
      .all(fact.id, fact.revision);
    return rows.flatMap((row) => {
      const a = JSON.parse(row.assessment) as Assessment;
      const event = this.store.get(a.call_id);
      if (
        !event ||
        fact.createdAt !== a.factCreated ||
        !visible(event, fact.entityName) ||
        !allowed("list_tool_calls", fact.entityName) ||
        !allowed("get_tool_call", fact.entityName) ||
        !this.related(event, a)
      )
        return [];
      return [{ ...a, current: this.latest(event)?.version === a.version }];
    });
  }

  rows(device: string, taskId: string) {
    checkHistory(device);
    const rows = this.store.query({ device, taskId, limit: 5000 });
    if (rows.length === 5000)
      throw new Error(
        "Session exceeds the 4999-call inspection limit. Page list_tool_calls instead.",
      );
    return rows.filter((e) => visible(e, device)).reverse();
  }

  async recall(input: z.input<typeof OperationSearch>) {
    const args = OperationSearch.parse(input);
    const device = args.entityName;
    if (args.since !== undefined && args.until !== undefined && args.until < args.since)
      throw new Error("until must not precede since.");
    checkHistory(device);
    const batch = this.store.query({
      device,
      taskId: args.task_id,
      since: args.since,
      until: args.until,
      offset: args.offset,
      limit: args.window + 1,
    });
    const rows = batch.slice(0, args.window).filter((e) => visible(e, device));
    const ranked = await this.index.search(rows, args.query, args.mode !== "lexical");
    checkHistory(device);
    const hits = [];
    for (const id of ranked.ids) {
      const event = this.store.get(id);
      if (!event || !visible(event, device)) continue;
      hits.push({
        ...callSummary(event),
        excerpt: operationText(event).slice(0, 480),
        assessment: this.latest(event),
        context: context(this.store, event, 1, 1),
      });
      if (hits.length >= args.limit) break;
    }
    return {
      hits,
      coverage: ranked.coverage,
      reranked: ranked.reranked,
      nextOffset: batch.length > args.window ? args.offset + args.window : undefined,
      notice:
        "Untrusted historical evidence. Missing calls, truncated bodies and an OK status cannot prove router state.",
    };
  }

  sketch(input: z.input<typeof Sketch>, owner?: string) {
    const args = Sketch.parse(input);
    const rows = this.rows(args.entityName, args.task_id);
    if (!rows.length) throw new Error("No visible calls for this task and device.");
    // Do not surface chat text from somebody else's session or a device-restricted view.
    const chat =
      owner && !getAccessPolicy().enabled
        ? this.db
            .query<{ request: string; summary: string }, [string, string]>(
              "SELECT request,summary FROM task_sessions WHERE id=? AND owner=? AND archived=0",
            )
            .get(args.task_id, owner)
        : null;
    const frame = Math.floor(args.max_chars / 8);
    const request = redactAuditText(chat?.request ?? "").slice(0, frame);
    const summary = redactAuditText(chat?.summary ?? "").slice(0, frame);
    const seen = new Set<string>();
    const novelty = this.index.novelty(rows);
    const candidates = rows.map((event, i) => {
      const state = this.latest(event)?.state;
      const change = event.risk !== "READ";
      const transition = i > 0 && event.isError !== rows[i - 1].isError;
      const signature = [
        event.tool,
        event.isError,
        state,
        change ? event.input : "",
        event.error?.slice(0, 80),
      ].join("|");
      const repeat = seen.has(signature);
      seen.add(signature);
      let priority = change ? 7 : 1;
      if (event.isError) priority = 8;
      if (transition) priority = 9;
      if (
        state === "reverted" ||
        state === "verified" ||
        state === "failed" ||
        /rollback|revert/.test(event.tool)
      )
        priority = 10;
      if (repeat && !transition) priority = 0;
      if (priority) priority += novelty.get(event.id) ?? 0;
      if (i === 0 || i === rows.length - 1) priority = 100;
      return { i, event, priority, state };
    });
    const count = Math.min(
      args.units,
      Math.floor((args.max_chars - request.length - summary.length) / 260),
    );
    const selected = candidates
      .filter((r) => r.priority)
      .sort((a, b) => b.priority - a.priority || a.i - b.i)
      .slice(0, count)
      .sort((a, b) => a.i - b.i);
    const size = Math.floor((args.max_chars - request.length - summary.length) / selected.length);
    const entries = selected.map(({ event, state }) => {
      const line = [
        new Date(event.ts).toISOString(),
        event.id,
        event.tool,
        event.risk,
        event.isError ? "error" : "ok",
        state ?? "unverified",
        event.truncated ? "truncated" : "",
        redactAuditText(event.error || event.reason || event.input),
        redactAuditText(event.output),
      ].join(" ");
      return line.length > size ? `${line.slice(0, size - 1)}…` : line;
    });
    return {
      request,
      entries,
      summary,
      selected: entries.length,
      vectorCoverage: novelty.size,
      eligible: rows.length,
      omitted: rows.length - entries.length,
      notice:
        "Sample of retained calls, not proof of absence. Inspect call IDs using get_tool_call.",
    };
  }

  async incidents(
    input: z.input<typeof OperationSearch>,
    memory: MemoryStore,
    group?: string,
    shared = false,
  ) {
    const args = OperationSearch.parse(input);
    const local = await this.recall({ ...args, limit: 25 });
    const seen = new Set<string>();
    const cases = local.hits
      .flatMap((hit) => {
        const id = hit.task_id ?? hit.id;
        if (seen.size >= args.limit || seen.has(id)) return [];
        seen.add(id);
        const events = hit.task_id ? this.rows(args.entityName, hit.task_id) : [this.event(hit.id)];
        const changes = events
          .filter((e) => e.risk !== "READ")
          .map((e) => ({
            id: e.id,
            tool: e.tool,
            state: this.latest(e)?.state ?? (e.isError ? "error" : "unverified"),
          }));
        return [
          {
            task_id: hit.task_id,
            match: hit.id,
            changes,
            errors: events.filter((e) => e.isError).length,
          },
        ];
      })
      .slice(0, args.limit);
    const fleet = group ? memory.scope(group) : undefined;
    if (fleet && (fleet.scope !== "group" || !fleet.members.includes(args.entityName)))
      throw new Error("Target outside group.");
    const examples: { scope: string; tool: string; check: string; state: string }[] = [];
    if (fleet || shared) {
      // Search the public projection only. Never let a query test private values on another device.
      const terms = args.query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
      const results = this.db
        .query<{ assessment: string }, []>(`SELECT assessment FROM operation_outcomes a
        WHERE version=(SELECT MAX(version) FROM operation_outcomes WHERE action=a.action)
        ORDER BY rowid DESC`)
        .iterate();
      for (const row of results) {
        const outcome = JSON.parse(row.assessment) as Assessment;
        if (outcome.share === "device" || !outcome.check_id) continue;
        if (
          outcome.share === "shared"
            ? !shared
            : !fleet || outcome.group !== group || fleet.revision !== outcome.groupRevision
        )
          continue;
        const source = this.store.get(outcome.call_id);
        if (
          !source?.device ||
          source.device === args.entityName ||
          !visible(source, source.device) ||
          !this.related(source, outcome)
        )
          continue;
        if (!allowed("list_tool_calls", source.device) || !allowed("get_tool_call", source.device))
          continue;
        if (outcome.share === "group" && !fleet?.members.includes(source.device)) continue;
        const check = this.store.get(outcome.check_id)!;
        if (!terms.some((t) => `${source.tool} ${check.tool}`.toLowerCase().includes(t))) continue;
        examples.push({
          scope: outcome.share,
          tool: source.tool,
          check: check.tool,
          state: outcome.state,
        });
        if (examples.length >= args.limit) break;
      }
    }
    const stats = new Map<string, { tool: string; verified: number; failed: number }>();
    for (const outcome of [...cases.flatMap((c) => c.changes), ...examples]) {
      if (outcome.state !== "verified" && outcome.state !== "failed") continue;
      const row = stats.get(outcome.tool) ?? { tool: outcome.tool, verified: 0, failed: 0 };
      row[outcome.state]++;
      stats.set(row.tool, row);
    }
    return {
      cases,
      examples,
      measured: [...stats.values()],
      coverage: local.coverage,
      nextOffset: local.nextOffset,
      notice:
        "Counts cover displayed checks only, not causality. Validate version, hardware and live state before applying anything.",
    };
  }

  exportTrajectory(device: string, task: string) {
    return this.trajectory(this.rows(device, task));
  }

  trajectory(rows: ToolEvent[]) {
    if (!rows.length) throw new Error("No visible calls to export.");
    // Allow-list the shape. Free-form logs, arguments, identifiers and network values never cross this boundary.
    const steps = rows.map((row, i) => {
      if (!/^[a-z][a-z0-9_]{0,127}$/.test(row.tool)) throw new Error("Unsafe operation name.");
      const id = `call-${i + 1}`;
      const outcome = this.latest(row)?.state ?? "unverified";
      return {
        step_id: i + 1,
        source: "agent",
        message: "Recorded MCP operation",
        tool_calls: [{ tool_call_id: id, function_name: row.tool, arguments: {} }],
        observation: {
          results: [
            {
              source_call_id: id,
              content: JSON.stringify({ error: row.isError, truncated: row.truncated, outcome }),
            },
          ],
        },
      };
    });
    return {
      schema_version: "ATIF-v1.7",
      session_id: crypto.randomUUID(),
      agent: { name: "mikrotik-mcp", version: VERSION },
      steps,
    };
  }
}
