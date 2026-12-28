import { z } from "zod";
import type { ToolContext } from "../core/context";
import { Cmd, looksLikeError, containsRawParserError } from "../core/routeros";
import { parseRecords } from "../core/routeros-parse";
import { RelationError, timestamp, GraphAt } from "./temporal";
import type { Dependencies } from "./temporal";

const name = z.string().trim().min(1).max(200);
const time = GraphAt.shape.at;
export const Reconcile = z.strictObject({
  from: name.describe("Source entity. For live checks use the exact configured device key."),
  relationType: name,
  source: z
    .enum(["observed", "routeros"])
    .describe(
      "Supply a complete target set, or read the selected router using uses_gateway, routes_via, bridge_pvid, wireguard_peer or dhcp_lease",
    ),
  targets: z
    .array(name)
    .max(500)
    .optional()
    .describe("Complete set for this source and type. [] means confirmed absent."),
  observedAt: time.optional(),
  evidenceRef: name.optional(),
});

export const BuildAnalysis = z.strictObject({
  runner: name,
  before: time,
  after: time,
  baselineRef: name.optional(),
  buildRef: name.optional(),
  stages: z
    .array(
      z.strictObject({
        name,
        kind: z.enum(["network", "compute", "other"]),
        beforeMs: z.number().int().nonnegative(),
        afterMs: z.number().int().nonnegative(),
      }),
    )
    .min(1)
    .max(100),
});

/** Only fixed read commands are eligible. Restrict peer output to public fields. */
const probes = {
  uses_gateway: new Cmd("/ip route print detail without-paging where")
    .set("dst-address", "0.0.0.0/0")
    .set("active", "yes")
    .set("routing-table", "main"),
  routes_via: new Cmd("/ip route print detail without-paging where")
    .set("active", "yes")
    .set("routing-table", "main"),
  bridge_pvid: new Cmd("/interface bridge port print detail without-paging where").set(
    "disabled",
    "no",
  ),
  wireguard_peer: new Cmd(
    "/interface wireguard peers print detail without-paging proplist=interface,public-key where",
  ).set("disabled", "no"),
  dhcp_lease: new Cmd("/ip dhcp-server lease print detail without-paging where").set(
    "status",
    "bound",
  ),
};

function probeName(value: string): value is keyof typeof probes {
  return Object.hasOwn(probes, value);
}

/** Empty or incomplete reads cannot establish absence. Return only normalized identifiers. */
export function observedTargets(type: keyof typeof probes, output: string) {
  if (looksLikeError(output) || containsRawParserError(output)) return null;
  const { rows } = parseRecords(output);
  if (!rows.length || rows.length > 500) return null;
  const result = new Set<string>();
  for (const r of rows) {
    if (type === "uses_gateway" || type === "routes_via") {
      const dst = r["dst-address"];
      if (
        !dst ||
        !r.gateway?.trim() ||
        (type === "uses_gateway" && dst !== "0.0.0.0/0") ||
        (r["routing-table"] && r["routing-table"] !== "main")
      )
        return null;
      for (const gateway of r.gateway.split(",")) {
        if (!gateway.trim()) return null;
        result.add(type === "uses_gateway" ? gateway.trim() : `${dst} via ${gateway.trim()}`);
      }
    } else {
      const [left, right] =
        type === "bridge_pvid"
          ? [r.interface, r.pvid]
          : type === "wireguard_peer"
            ? [r.interface, r["public-key"]]
            : [r["active-mac-address"] || r["mac-address"], r["active-address"] || r.address];
      if (!left || !right) return null;
      result.add(`${left}=${right}`);
    }
  }
  return [...result];
}

/** Compare exactly one observed scope, never infer deletions outside that scope. */
export async function reconcile(
  graph: Dependencies,
  input: z.infer<typeof Reconcile>,
  ctx?: ToolContext,
) {
  const q = Reconcile.parse(input);
  let targets: string[], at: number;
  if (q.source === "routeros") {
    if (!ctx || q.targets || q.observedAt !== undefined || !probeName(q.relationType))
      throw new RelationError(
        "Live checks require a supported relation type, a selected device and no supplied targets or time.",
      );
    const { tryResolveDeviceName, resolveDeviceName } = await import("../core/runtime");
    const device = ctx.device ? tryResolveDeviceName(ctx.device) : resolveDeviceName();
    if (device !== q.from) throw new RelationError("Source must equal the selected device key.");
    const { executeMikrotikCommand } = await import("../core/connector");
    const cmd = probes[q.relationType].build();
    const result = observedTargets(
      q.relationType,
      await executeMikrotikCommand(cmd, ctx, { maxMs: 10000 }),
    );
    if (!result || result.length > 500 || result.some((t) => t.length > 200))
      return {
        status: "unknown" as const,
        source: q.source,
        from: q.from,
        reason: "Could not establish a complete target set from this RouterOS read.",
      };
    targets = result;
    at = Date.now();
  } else {
    if (!q.targets)
      throw new RelationError("Supply all observed targets, including [] for confirmed absence.");
    targets = [...new Set(q.targets)];
    at = timestamp(q.observedAt ?? Date.now());
  }
  const expected = graph.targets(q.from, q.relationType, at);
  const missing = expected.filter((t) => !targets.includes(t)),
    unexpected = targets.filter((t) => !expected.includes(t));
  return {
    status: missing.length || unexpected.length ? ("drift" as const) : ("match" as const),
    source: q.source,
    from: q.from,
    relationType: q.relationType,
    observedAt: at,
    evidenceRef: q.evidenceRef,
    expected,
    observed: targets,
    missing,
    unexpected,
  };
}

/** Compare paired stage measurements. Neither a route change nor a download regression proves causality. */
export function analyzeBuild(graph: Dependencies, input: z.infer<typeof BuildAnalysis>) {
  const q = BuildAnalysis.parse(input),
    before = timestamp(q.before),
    after = timestamp(q.after);
  if (before >= after) throw new RelationError("Baseline must precede the build.");
  if (new Set(q.stages.map((s) => s.name)).size !== q.stages.length)
    throw new RelationError("Use unique stage names.");
  const baseline = graph.targets(q.runner, "uses_gateway", before),
    current = graph.targets(q.runner, "uses_gateway", after);
  const gatewayChanged =
    baseline.length && current.length ? JSON.stringify(baseline) !== JSON.stringify(current) : null;
  const stages = q.stages
    .map((s) => ({ ...s, deltaMs: s.afterMs - s.beforeMs }))
    .sort((a, b) => b.deltaMs - a.deltaMs);
  const slower = stages.filter((s) => s.deltaMs > 0);
  const network = slower.some((s) => s.kind === "network");
  const finding = !slower.length
    ? "No measured stage regressed."
    : !network
      ? "No measured network stage regressed. Investigate the slower stages first."
      : gatewayChanged
        ? "Network time increased and recorded gateways changed. Verify the runner route, registry and cache."
        : "Network time increased. Check the runner route, registry and cache before attributing the delay.";
  return {
    runner: q.runner,
    before,
    after,
    baselineRef: q.baselineRef,
    buildRef: q.buildRef,
    baseline,
    current,
    gatewayChanged,
    stages,
    finding,
    caveat:
      "Recorded dependencies and paired durations alone cannot establish cause. Parallel stage times are not wall time.",
  };
}
