import { arcGenerator, modelName } from "../memory/narratives";
/** Dashboard protocol adapted from the upstream server, see third-party/memory-dashboard. */
import { z } from "zod";
import { referenceInput, referenceGraph, referenceMap } from "../memory/rosetta-graph";
import { settings } from "../embeddings/runtime";
import { defaults, EngineSchema } from "../embeddings/settings";
import { RecallSchema } from "../memory/knowledge";
import type { MemoryStore } from "../memory/store";
import { getEventStore } from "./recorder";
import { engineRoutes, engineVersion } from "./memory-engine";
import { adherence, memoryErrors, performanceReport } from "./memory-metrics";

const basic = new Set([
  "profile",
  "mode",
  "toolProfile",
  "rerank",
  "autoRecord",
  "lessons",
  "autoArchive",
  "downloads",
]);
const fields = Object.entries(EngineSchema.shape).map(([field, schema]) => {
  const key = field as keyof typeof defaults;
  const spec = z.toJSONSchema(schema);
  const section = /Cloud|downloads/.test(field)
    ? "Privacy and downloads"
    : /Archive|Record|retention|activity|lessons/.test(field)
      ? "Journal and retention"
      : /MB|worker|batch|Seconds|timeout/.test(field)
        ? "Resources"
        : "Search and models";
  return {
    field: key,
    key: `memory.${field}`,
    section,
    tier: basic.has(field) ? "default" : "advanced",
    type:
      spec.type === "boolean"
        ? "bool"
        : spec.type === "integer"
          ? "int"
          : spec.type === "number"
            ? "float"
            : "str",
    choices: spec.enum,
    min: spec.minimum,
    max: spec.maximum,
    help: field.startsWith("allowCloud")
      ? "Permit sending this corpus and queries to OpenAI. Off by default."
      : `Default · ${defaults[key]}`,
  };
});
const requestKey = z.strictObject({
  key: z.string(),
  value: z.union([z.number(), z.string(), z.boolean()]).optional(),
  version: z.string().length(64),
});
const recall = z.strictObject({
  query: z.string().trim().min(1).max(500),
  top_k: z.number().int().min(1).max(50),
  rerank: z.boolean(),
});
const source = (key: keyof typeof defaults) =>
  defaults[key] === settings()[key] ? "default" : "workspace";

/** The dashboard only receives workspace records, timing metadata and a typed settings allowlist. */
export async function memoryDashboard(
  req: Request,
  url: URL,
  store: MemoryStore,
  body: (req: Request) => Promise<unknown>,
  json: (data: unknown, status?: number) => Response,
) {
  const path = url.pathname.slice("/api/memory/dashboard/".length);
  const memory = store.insights;
  const num = (key: string, fallback: number, max: number) =>
    z.coerce
      .number()
      .int()
      .min(1)
      .max(max)
      .parse(url.searchParams.get(key) ?? fallback);
  const days = () => num("days", 7, 90);
  const hours = () => num("hours", 24, 168);
  if (req.method === "GET") {
    switch (path) {
      case "knowledge-map":
      case "knowledge": {
        const input = referenceInput.parse({
          query: url.searchParams.get("query") ?? "",
          node: url.searchParams.get("node") ?? undefined,
          offset: Number(url.searchParams.get("offset") ?? 0),
          start: Number(url.searchParams.get("start") ?? 0),
          limit: num("limit", 12, 30),
        });
        const result =
          path === "knowledge-map" ? await referenceMap(input) : await referenceGraph(input);
        return json(result ?? { unavailable: true });
      }
      case "stats":
        return json(memory.stats());
      case "graph":
        return json(memory.graph(num("limit", 320, 400)));
      case "entities":
        return json(memory.entities(num("limit", 100, 500), url.searchParams.get("kind")));
      case "events":
        return json(memory.events(num("limit", 50, 1000)));
      case "entity_events":
        return json({
          events: memory.events(
            num("limit", 20, 100),
            num("entity_id", 0, Number.MAX_SAFE_INTEGER),
          ),
        });
      case "activity":
        return json(memory.activity(days()));
      case "lessons":
        return json(memory.lessons(days()));
      case "arcs":
        return json(memory.arcs(url.searchParams.get("preview") === "1"));
      case "arc_events":
        return json(
          memory.arcEvents(
            z.enum(["preview", "local", "ollama"]).parse(url.searchParams.get("source")),
            num("id", 0, Number.MAX_SAFE_INTEGER),
            z.coerce
              .number()
              .int()
              .min(0)
              .max(Number.MAX_SAFE_INTEGER)
              .parse(url.searchParams.get("offset") ?? 0),
          ),
        );
      case "adherence":
        return json(adherence(getEventStore(), memory, days()));
      case "perf":
        return json(performanceReport(getEventStore(), memory, hours()));
      case "errors":
        return json(memoryErrors(getEventStore(), hours(), store.index.errors(hours())));
      case "dedup_candidates":
        return json(memory.pairs(num("limit", 200, 200)));
      case "config":
        return json({
          version: engineVersion(),
          settings: fields.map(({ field, ...s }) => ({
            ...s,
            source: source(field),
            value: settings()[field],
          })),
        });
    }
    if (path.startsWith("event/")) return json(memory.event(path.slice(6)));
  }
  if (req.method !== "POST") return json({ error: "Unknown dashboard operation" }, 404);
  const origin = req.headers.get("origin");
  if (
    (origin && origin !== url.origin) ||
    req.headers.get("sec-fetch-site") === "cross-site" ||
    req.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return json({ error: "A same-origin JSON request is required" }, 403);
  const data = await body(req);
  if (path === "config_set" || path === "config_reset") {
    const change = requestKey.parse(data);
    const key = fields.find((f) => f.key === change.key)?.field;
    if (!key) return json({ error: "Unknown setting" }, 400);
    if (path === "config_set" && change.value === undefined)
      return json({ error: "Value required" }, 400);
    const value = path === "config_reset" ? defaults[key] : change.value;
    const response = await engineRoutes(
      req,
      "engine",
      async () => ({ engine: { ...settings(), [key]: value }, version: change.version }),
      json,
    );
    if (!response.ok) return response;
    return json({
      ok: true,
      version: engineVersion(),
      source: source(key),
      value: settings()[key],
    });
  }
  if (path === "recall") {
    const r = recall.parse(data);
    const result = await store.search(
      RecallSchema.parse({ query: r.query, limit: r.top_k, explain: true, maxChars: 16000 }),
      r.rerank,
    );
    const results = result.items.map((f) => {
      const ulid = `${f.id}-${f.revision}`;
      const e = memory.event(ulid);
      return {
        ulid,
        tier: e.tier,
        event_type: e.event_type,
        importance: e.importance,
        content: f.content,
        score: f.ranking?.score,
        bm25_score: f.ranking?.bm25,
        vec_score: f.ranking?.vector,
        rerank: f.ranking?.rerank,
      };
    });
    return json({
      results,
      n_results: results.length,
      n_total_in_workspace: store.health().active,
      confidence: result.items[0]?.confidence ?? 0,
      elapsed_ms: result.retrieval?.elapsedMs,
      mode: result.retrieval?.mode,
      fallback: result.retrieval?.fallback,
    });
  }
  if (path === "run") {
    const { cmd, model } = z
      .strictObject({ cmd: z.enum(["dedupe", "arcs"]), model: modelName.optional() })
      .parse(data);
    const start = performance.now();
    if (cmd === "arcs" && model) {
      try {
        const count = await memory.narratives.generate(arcGenerator(model, req.signal));
        return json({ ok: true, count, seconds: (performance.now() - start) / 1000 });
      } catch {
        return json(
          { error: "Could not generate arcs. Check the installed local Ollama model and retry." },
          502,
        );
      }
    }
    if (cmd === "arcs") memory.cluster();
    else await store.index.rescan();
    return json({ ok: true, seconds: (performance.now() - start) / 1000 });
  }
  if (path === "dedup_sweep") {
    const { threshold } = z
      .strictObject({ threshold: z.union([z.literal(0.92), z.literal(0.88)]) })
      .parse(data);
    return json(await memory.sweep(threshold));
  }
  if (path === "dedup_merge" || path === "dedup_keep_both")
    return json(memory.resolve(data, path === "dedup_merge"));
  const match = /^(pin|unpin|archive|delete)\/(\d+-\d+)$/.exec(path);
  if (match) {
    const { hard } = z.strictObject({ hard: z.boolean().default(false) }).parse(data);
    return json(memory.change(match[2], match[1], hard));
  }
  return json({ error: "Unknown dashboard operation" }, 404);
}
