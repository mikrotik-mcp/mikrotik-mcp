import { z } from "zod";
import { getConfig, tryResolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { queryShape } from "../tools/veyr";
import { health, queueFor } from "./service";
import { statistics } from "./pipeline";
import { capabilities, manifest } from "./protocol";
import { recordToolCall } from "../observability/recorder";
let clients = 0;
let period = 0,
  requests = 0;
export function veyrRoute(req: Request, url: URL, canReveal = false, expires = Infinity) {
  const json = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  if (req.method !== "GET") return json({}, 405);
  if (Date.now() - period >= 1000) {
    period = Date.now();
    requests = 0;
  }
  if (++requests > 200) return json({}, 429);
  const path = url.pathname.slice("/api/veyr/".length);
  const device = url.searchParams.get("device") ?? "";
  const allowed = (d: string, tool: string) => {
    if (!d || tryResolveDeviceName(d) !== d) return false;
    try {
      assertDeviceAccess([d], `veyr_${tool}`, "READ");
      return true;
    } catch {
      return false;
    }
  };
  if (path === "devices")
    return json(
      Object.keys(getConfig().devices)
        .filter((d) => allowed(d, "get_health"))
        .map(health),
    );
  const tools: Record<string, string> = {
    stats: "get_stats",
    health: "get_health",
    capabilities: "get_capabilities",
    schema: "get_feature_schema",
    observations: "get_observations",
    stream: "get_observations",
  };
  const match = /^observations\/([a-f0-9]{64})\/evidence$/.exec(path);
  if (!match && !Object.hasOwn(tools, path)) return json({}, 404);
  const tool = match ? "get_observation_evidence" : tools[path]!;
  if (!allowed(device, tool)) return json({}, 403);
  if (path === "schema") return json(manifest);
  const queue = queueFor(device);
  if (path === "capabilities") return json({ ...health(device), capabilities });
  if (path === "stats") {
    const window = z.coerce
      .number()
      .int()
      .min(1)
      .max(120000)
      .safeParse(url.searchParams.get("window_ms") ?? 60000);
    return window.success
      ? json({ ...health(device), sample: statistics(queue, window.data) })
      : json({}, 400);
  }
  if (match) {
    queue?.prune(Date.now());
    const entry = queue?.entries.find((e) => e.cursor === match[1]);
    recordToolCall({
      device,
      tool: "veyr_get_observation_evidence",
      title: "Veyr evidence via HTTP",
      risk: "READ",
      ts: Date.now(),
      durationMs: 0,
      isError: !canReveal || !entry?.evidence,
      args: { event_id: match[1] },
      output: "[redacted]",
      hasStructured: false,
    });
    if (!canReveal) return json({}, 403);
    return entry?.evidence
      ? json({
          ...entry.evidence,
          source_ip: entry.evidence.source,
          destination_ip: entry.evidence.destination,
          device,
          correlation: entry.cursor,
          data: entry.input.observation.data,
          event_id: entry.cursor,
          at_ms: entry.input.observation.at_ms,
        })
      : json({}, 404);
  }
  if (path !== "observations" && path !== "stream") return json(health(device));
  if (!queue) return json({ reason: health(device).reason }, 503);
  const parsed = z.object(queryShape).safeParse({
    ...Object.fromEntries(url.searchParams),
    cursor: req.headers.get("last-event-id") ?? url.searchParams.get("cursor") ?? undefined,
  });
  if (
    !parsed.success ||
    (parsed.data.feature_version && parsed.data.feature_version !== manifest.version)
  )
    return json({}, 400);
  const q = parsed.data;
  if (path === "observations") {
    try {
      return json({ device, ...queue.read(q) });
    } catch {
      return json({ error: "CONSUMER_LIMIT" }, 429);
    }
  }
  if (clients >= queue.config.streamClients) return json({}, 429);
  clients++;
  let timer: ReturnType<typeof setInterval>,
    closed = false,
    last = Date.now(),
    cursor = q.cursor ?? (q.consumer_id ? queue.consumers.get(q.consumer_id) : undefined);
  const cancel = () => {
    if (closed) return;
    closed = true;
    clients--;
    clearInterval(timer);
    req.signal.removeEventListener("abort", cancel);
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (s: string) => controller.enqueue(new TextEncoder().encode(s));
      req.signal.addEventListener("abort", cancel, { once: true });
      send(": connected\n\n");
      timer = setInterval(() => {
        if (
          Date.now() >= expires ||
          queue !== queueFor(device) ||
          !allowed(device, tool) ||
          Date.now() - last > 60000
        ) {
          cancel();
          controller.close();
          return;
        }
        if (!controller.desiredSize) return;
        const batch = queue.read({ ...q, consumer_id: undefined, limit: q.limit ?? 32, cursor });
        if (batch.gap) {
          send('event: gap\ndata: {"resume":false}\n\n');
          cursor = undefined;
        }
        if (batch.observations.length) {
          let payload = "";
          for (const item of batch.observations) {
            cursor = item.observation.event_id;
            payload += `id: ${cursor}\nevent: observation\ndata: ${JSON.stringify(item)}\n\n`;
          }
          send(payload);
          last = Date.now();
        } else if (Date.now() - last >= 15000) {
          send(": heartbeat\n\n");
          last = Date.now();
        }
      }, 10);
    },
    cancel,
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
