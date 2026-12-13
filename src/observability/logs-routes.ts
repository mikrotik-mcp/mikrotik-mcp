import { z } from "zod";
import { evaluateAccess, getAccessPolicy } from "../core/access";
import { executeMikrotikCommand } from "../core/connector";
import { createContext } from "../core/context";
import { Cmd, looksLikeError, quoted } from "../core/routeros";
import { getConfig, listDevices } from "../core/runtime";
import { selectToolModules } from "../tools";
import { redactAuditText } from "./event";
import { validLogReader, logReaderPaused, setLogReaderPaused, trackLogRead } from "./log-readers";

// CHR rejects "from" on /log. Select only the last IDs on the router, including
// the case where there is exactly one record, without accepting a CLI filter.
const limit = 200;
const read = new Cmd("/log print as-value")
  .set("proplist", "time,topics,message")
  .raw("where .id in $page")
  .build();
/** Anchor older pages to a row ID so incoming events cannot shift the page boundary. */
export function logPage(before: string | null) {
  const end = before ? `[:find $ids [:toid ${quoted(before)}]]` : "[:len $ids]";
  return new Cmd(
    [
      `:do { :local ids [/log find]; :local n ${end};`,
      ':if ([:typeof $n]="nil") do={ :put "expired" } else={',
      `:local start 0; :if ($n>${limit}) do={ :set start ($n-${limit}) };`,
      ':local page [:pick $ids $start $n]; :local rows [:toarray ""];',
      `:if ($n>0) do={ :set rows [${read}] };`,
      ':put [:serialize to=json options=json.no-string-conversion value={"rows"=$rows;"total"=$n;"offset"=[/system clock get gmt-offset]}] } }',
    ].join(" "),
  ).build();
}

const snapshot = z.object({
  total: z.number().int().nonnegative(),
  offset: z.number().int().min(-86400).max(86400),
  rows: z
    .array(
      z.object({
        ".id": z.string().min(1).max(64),
        time: z.string().max(64),
        topics: z.union([z.array(z.string()), z.string()]),
        message: z.string(),
      }),
    )
    .max(limit),
});

/** Convert the router's wall clock to an instant before merging different sites. */
export function parseLogSnapshot(raw: string) {
  const { rows, total, offset } = snapshot.parse(JSON.parse(raw));
  return { total, rows: rows.map((row) => normalizeLog(row, offset)) };
}

export function normalizeLog(row: z.infer<typeof snapshot>["rows"][number], offset: number) {
  const ms = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?$/.test(row.time)
    ? Date.parse(`${row.time.replace(" ", "T")}Z`) - offset * 1000
    : Number.NaN;
  const topics = Array.isArray(row.topics) ? row.topics : row.topics.split(",");
  return {
    id: row[".id"],
    time: row.time,
    timestamp: Number.isFinite(ms) ? ms : null,
    topics: topics.map((topic) => topic.trim()).filter(Boolean),
    message: redactAuditText(row.message),
  };
}

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Check the same device, module and read scope as get_logs for history and live connections. */
export function logSources() {
  const cfg = getConfig();
  const enabled = selectToolModules(cfg.tools).some((group) =>
    group.some((t) => t.name === "get_logs"),
  );
  const policy = getAccessPolicy();
  return enabled
    ? listDevices().names.filter(
        (device) =>
          evaluateAccess(policy, {
            tool: "get_logs",
            risk: "READ",
            device,
            now: Date.now(),
          }).allowed,
      )
    : [];
}

/** Return one independent snapshot per device. No search terms or log bodies enter the event store. */
export async function logsRoutes(req: Request, url: URL) {
  if (url.pathname === "/api/logs/pause") {
    if (req.method !== "POST") return reply({ error: "Only POST is supported." }, 405);
    if (
      !req.headers.get("content-type")?.startsWith("application/json") ||
      req.headers.get("sec-fetch-site") === "cross-site"
    )
      return reply({ error: "Expected a dashboard JSON request." }, 403);
    const input = z
      .strictObject({
        reader: z.string().refine(validLogReader),
        paused: z.boolean(),
      })
      .safeParse(await req.json().catch(() => null));
    if (!input.success) return reply({ error: "Invalid log reader control." }, 400);
    const { reader, paused } = input.data;
    setLogReaderPaused(reader, paused);
    return reply({ paused });
  }
  if (req.method !== "GET") return reply({ error: "Only GET is supported." }, 405);
  const routers = logSources();
  if (url.pathname === "/api/logs/routers") {
    const current = getConfig().defaultDevice;
    return reply({ routers, defaultRouter: routers.includes(current) ? current : routers[0] });
  }
  const device = url.searchParams.get("device");
  if (!device || !routers.includes(device))
    return reply({ error: "Log access unavailable for this router." }, 403);
  const before = url.searchParams.get("before");
  if (before !== null && !/^\*[A-Fa-f0-9]{1,16}$/.test(before))
    return reply({ error: "Invalid log entry ID." }, 400);
  const reader = url.searchParams.get("reader") ?? undefined;
  if (reader !== undefined && !validLogReader(reader))
    return reply({ error: "Invalid log reader." }, 400);
  if (logReaderPaused(reader)) return reply({ error: "Log reader paused." }, 409);
  const ctx = createContext(undefined, device);
  ctx.risk = "READ";
  const pause = new AbortController();
  const untrack = trackLogRead(reader, () => pause.abort());
  const signal = reader ? AbortSignal.any([req.signal, pause.signal]) : req.signal;
  let raw: string;
  try {
    signal.throwIfAborted();
    raw = await executeMikrotikCommand(logPage(before), ctx, { maxMs: 12000, signal });
    signal.throwIfAborted();
  } catch {
    if (pause.signal.aborted) return reply({ error: "Log reader paused." }, 409);
    return reply({ error: "Could not read logs. Check the router connection." }, 502);
  } finally {
    untrack();
  }
  if (!logSources().includes(device)) return reply({ error: "Router access changed." }, 403);
  try {
    if (raw.trim() === "expired")
      return reply({ error: "Older entries have left the router buffer." }, 409);
    return reply(parseLogSnapshot(raw));
  } catch {
    return reply(
      {
        error: looksLikeError(raw)
          ? "RouterOS rejected the log read. Check permissions and JSON support."
          : "Incomplete log response. Retry the read.",
      },
      502,
    );
  }
}
