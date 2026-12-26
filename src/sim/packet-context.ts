import { addressInterval, numeric } from "../core/address-interval";
import { parseExport, recordsOf } from "../policy/parse";
import { buildModel, rulesOf } from "./model";
import { traverseChain } from "./firewall";
import type { SimPacket } from "./firewall";

export function packetContext(text: string, p: SimPacket) {
  const v6 = p.dstAddress.includes(":"),
    family = v6 ? 6 : 4,
    base = v6 ? "/ipv6" : "/ip";
  const parsed = parseExport(text),
    model = buildModel(text, family);
  const active = (path: string) =>
    recordsOf(parsed, path).filter((r) => !["yes", "true"].includes(r.fields.disabled));
  const rawRules = active(`${base}/firewall/raw`);
  const raw = traverseChain(model, rulesOf(rawRules, []), "prerouting", p);
  const steps = raw.steps.map(({ line, action, index, chain }) => ({ line, action, index, chain }));
  const matches = (ip: string, range: string) => {
    const bounds = addressInterval(range, family);
    if (!bounds) return false;
    const n = numeric(ip);
    return n >= bounds.low && n <= bounds.high;
  };
  const queues = active("/queue/simple")
    .filter((r) =>
      r.fields.target
        ?.split(",")
        .some((s) => s === p.inInterface || matches(p.srcAddress, s) || matches(p.dstAddress, s)),
    )
    .map((r) => ({
      line: r.line,
      name: r.fields.name,
      max_limit: r.fields["max-limit"],
      parent: r.fields.parent,
    }));
  const invalid = rawRules.some((r) => r.op !== "add") || parsed.unparsed.length > 0;
  return { model, parsed, active, matches, queues, raw: invalid ? "unknown" : raw.verdict, steps };
}
export function traceV6(text: string, p: SimPacket, gateway?: string) {
  const { model, parsed, active, matches, raw, steps } = packetContext(text, p);
  const addresses = active("/ipv6/address");
  const local = addresses.some(
    (r) => r.fields.address && matches(p.dstAddress, r.fields.address.split("/")[0]!),
  );
  const path = local ? "input" : "forward";
  const unknown = (reason: string, candidates: string[] = []) => ({
    status: "unknown" as const,
    reason,
    path,
    candidates,
    steps,
    egress: undefined,
    gateway: undefined,
    connected: false,
  });
  if (raw === "drop") return { ...unknown("RAW drop"), status: "blocked" as const };
  if (
    raw !== "accept" ||
    parsed.unparsed.length ||
    model.dynamicRouteSources.length ||
    [
      "/ipv6/firewall/nat",
      "/ipv6/firewall/mangle",
      "/routing/rule",
      "/ip/vrf",
      "/ipv6/dhcp-client",
      "/interface/bridge/filter",
      "/ip/ipsec/policy",
    ].some((k) => active(k).length) ||
    active("/ipv6/firewall/filter").some(
      (r) => r.op !== "add" || r.fields["connection-nat-state"],
    ) ||
    active("/ipv6/firewall/address-list").some((r) => r.fields.dynamic || r.fields.timeout) ||
    addresses.some(
      (r) =>
        r.op !== "add" ||
        !r.fields.address ||
        !addressInterval(r.fields.address, 6) ||
        r.fields["from-pool"],
    )
  )
    return unknown("Incomplete export or unsupported dynamic policy");
  const routes = active("/ipv6/route");
  if (
    routes.some(
      (r) =>
        r.op !== "add" ||
        r.fields["check-gateway"] ||
        r.fields["routing-mark"] ||
        !addressInterval(r.fields["dst-address"] ?? "::/0", 6),
    )
  )
    return unknown("Unsupported static route");
  const eligible = [
    ...addresses.map((r) => ({
      prefix: r.fields.address!,
      distance: 0,
      gateway: r.fields.interface,
      connected: true,
      discard: false,
      line: r.line,
    })),
    ...routes
      .filter((r) => (r.fields["routing-table"] ?? "main") === "main")
      .map((r) => ({
        prefix: r.fields["dst-address"] ?? "::/0",
        distance: Number(r.fields.distance ?? 1),
        gateway: r.fields.gateway,
        connected: false,
        discard: ["blackhole", "unreachable", "prohibit"].some(
          (k) => ["yes", "true"].includes(r.fields[k] ?? "") || r.fields.type === k,
        ),
        line: r.line,
      })),
  ]
    .filter((r) => matches(p.dstAddress, r.prefix))
    .map((r) => ({ ...r, bits: Number(r.prefix.split("/")[1] ?? 128) }))
    .sort((a, b) => b.bits - a.bits || a.distance - b.distance);
  const winners = eligible.filter(
    (e) => e.bits === eligible[0]?.bits && e.distance === eligible[0]?.distance,
  );
  const route = gateway
    ? winners.find((r) => r.gateway === gateway)
    : winners.length === 1
      ? winners[0]
      : undefined;
  const candidates = winners.map((r) => r.gateway ?? "discard");
  let egress: string | undefined;
  if (!local) {
    if (!route)
      return unknown(
        winners.length
          ? "ECMP requires one declared winning gateway"
          : "No supported route in export",
        candidates,
      );
    if (route.discard) return { ...unknown("Discard route"), status: "blocked" as const };
    if (!route.gateway || route.gateway.includes(",") || route.gateway.includes("@"))
      return unknown("Unresolved gateway");
    const [gw, zone] = route.gateway.split("%");
    const links =
      gw?.includes(":") && addressInterval(gw, 6)
        ? addresses.filter((r) => matches(gw, r.fields.address!))
        : [];
    egress = gw!.includes(":")
      ? (zone ?? (links.length === 1 ? links[0]?.fields.interface : undefined))
      : gw;
    if (!egress) return unknown("Unresolved IPv6 next hop");
  }
  const filter = traverseChain(model, model.filter, path, { ...p, outInterface: egress });
  return {
    status:
      filter.verdict === "accept"
        ? ("modelled" as const)
        : filter.verdict === "unknown"
          ? ("unknown" as const)
          : ("blocked" as const),
    path,
    egress,
    gateway: route?.gateway,
    connected: !!route?.connected,
    candidates,
    reason: filter.verdict,
    steps: [
      ...steps,
      ...filter.steps.map(({ line, index, action, chain }) => ({ line, index, action, chain })),
    ],
  };
}
