import { numeric } from "../core/address-interval";
import { siteAddressEntries, siteAddressMatches } from "./site-address-lists";
import { lookupIpLocation } from "../core/ip-location";
import { isPublicIpLiteral } from "./geo";
import { isIP } from "node:net";
import { getFlowCollector } from "../flows/collector";
import type { SiteFilters, SiteActivityStore } from "./site-activity";
import { SITE_DNS_PORT } from "./site-activity-collector";

export async function siteActivityRoutes(
  req: Request,
  url: URL,
  store?: SiteActivityStore,
  dnsListening = false,
  routers: string[] = [],
): Promise<Response | null> {
  if (
    ![
      "/api/site-activity",
      "/api/site-activity/export",
      "/api/site-activity/policy",
      "/api/site-activity/live",
    ].includes(url.pathname)
  )
    return null;
  if (!store)
    return Response.json({ error: "Site activity storage is unavailable" }, { status: 503 });
  if (url.pathname.endsWith("/live")) {
    if (req.method !== "GET") return new Response(null, { status: 405 });
    let cleanup: () => void = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        const send = (s: string) => controller.enqueue(encoder.encode(s));
        let pending: ReturnType<typeof setTimeout> | undefined;
        const notify = () => {
          pending ??= setTimeout(() => {
            pending = undefined;
            send("data: changed\n\n");
          }, 250);
        };
        const ping = setInterval(() => send(": ping\n\n"), 15000);
        const abort = () => {
          cleanup();
          controller.close();
        };
        cleanup = () => {
          clearInterval(ping);
          clearTimeout(pending);
          store.updates.removeEventListener("change", notify);
          req.signal.removeEventListener("abort", abort);
        };
        store.updates.addEventListener("change", notify);
        req.signal.addEventListener("abort", abort, { once: true });
        send(": connected\n\n");
      },
      cancel() {
        cleanup();
      },
    });
    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
      },
    });
  }
  if (url.pathname.endsWith("/policy")) {
    if (req.method === "GET") return Response.json(store.policy());
    if (req.method !== "PUT")
      return Response.json({ error: "Method not allowed" }, { status: 405 });
    try {
      const body: unknown = await req.json();
      if (!body || typeof body !== "object") throw new Error("Invalid policy");
      const policy = body as Record<string, unknown>;
      if (
        (policy.device !== undefined &&
          (typeof policy.device !== "string" || !routers.includes(policy.device))) ||
        typeof policy.enabled !== "boolean" ||
        !Array.isArray(policy.owners) ||
        policy.owners.length > 100 ||
        policy.owners.some(
          (owner) => typeof owner !== "string" || !owner.trim() || owner.length > 256,
        ) ||
        (policy.until !== null &&
          (!Number.isSafeInteger(policy.until) || Number(policy.until) <= Date.now()))
      )
        throw new Error("Invalid policy");
      store.setPolicy({
        ...(typeof policy.device === "string" ? { device: policy.device } : {}),
        enabled: policy.enabled,
        owners: [...new Set(policy.owners as string[])],
        until: policy.until as number | null,
      });
      return Response.json(store.policy());
    } catch {
      return Response.json({ error: "Invalid activity policy" }, { status: 400 });
    }
  }
  if (req.method !== "GET") return Response.json({ error: "Method not allowed" }, { status: 405 });
  const now = Date.now();
  const from = Number(url.searchParams.get("from") ?? now - 86_400_000);
  const to = Number(url.searchParams.get("to") ?? now);
  const client = url.searchParams.get("client") ?? "";
  const search = (url.searchParams.get("search") ?? "").trim().toLowerCase();
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const kind = url.searchParams.get("kind") ?? "";
  const owner = url.searchParams.get("owner") ?? "";
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to < from ||
    to - from > 30 * 86_400_000 ||
    (client && !isIP(client)) ||
    search.length > 128 ||
    owner.length > 256 ||
    !["", "wifi", "lan", "lan-wifi", "openvpn", "wireguard", "proxy", "unknown"].includes(kind) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 100_000
  )
    return Response.json({ error: "Invalid activity filters" }, { status: 400 });
  try {
    const source = new Set(url.searchParams.getAll("sourceList"));
    const destination = new Set(url.searchParams.getAll("destinationList"));
    const filters: SiteFilters = { from, to, client, search, kind, owner };
    if (source.size) filters.sourceMatches = [];
    if (destination.size) filters.destinationMatches = [];
    const listNames = new Set<string>();
    const unavailable = new Set<string>();
    const endpoints = store
      .endpoints(from, to)
      .filter((row) => routers.includes(row.router) && isIP(row.ip));
    await Promise.all(
      [...Map.groupBy(endpoints, (row) => row.router)].map(async ([router, addresses]) => {
        await Promise.all(
          [...Map.groupBy(addresses, (row) => isIP(row.ip))].map(async ([family, ips]) => {
            try {
              const entries = await siteAddressEntries(router, family);
              for (const entry of entries) listNames.add(entry.row.list);
              for (const [names, matches] of [
                [source, filters.sourceMatches],
                [destination, filters.destinationMatches],
              ] as const) {
                if (!matches) continue;
                const ranges = entries.filter((entry) => names.has(entry.row.list));
                for (const { ip } of ips) {
                  const n = numeric(ip);
                  if (ranges.some((r) => r.low <= n && n <= r.high)) matches.push([router, ip]);
                }
              }
            } catch {
              unavailable.add(router);
            }
          }),
        );
      }),
    );
    if (unavailable.size && (source.size || destination.size))
      return Response.json(
        { error: `Address lists unavailable for ${[...unavailable].join(", ")}` },
        { status: 503 },
      );
    if (url.pathname.endsWith("/export")) {
      const csv = (value: string | number | null) =>
        `"${String(value ?? "")
          .replace(/"/g, '""')
          .replace(/^([=+@-])/, "'$1")}"`;
      const columns = [
        "Client IP",
        "Connection",
        "Owner",
        "Router",
        "Domain",
        "Destination IP",
        "Evidence",
        "First seen",
        "Last seen",
        "Observations",
        "Bytes",
      ];
      const rows = store
        .visits(filters, 0, 10_000)
        .map((r) => [
          r.client,
          r.kind,
          r.owner,
          r.device,
          r.domain,
          r.destination,
          r.source,
          new Date(r.firstSeen).toISOString(),
          new Date(r.lastSeen).toISOString(),
          r.connections,
          r.bytes,
        ]);
      return new Response([columns, ...rows].map((row) => row.map(csv).join(",")).join("\n"), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": "attachment; filename=site-activity.csv",
          "cache-control": "no-store",
        },
      });
    }
    const clients = store.clients(from, to);
    const visits = store.visits(filters, offset);
    const summary = store.summary(filters);
    const identities = store.identities(from, to);
    const addresses = new Set(
      [
        ...clients,
        ...visits.flatMap((row) => [row.client, row.destination, row.owner]),
        ...identities.map((row) => row.owner),
        ...summary.groups.map((group) => group.label),
      ].filter((address) => isIP(address)),
    );
    const locations = Object.fromEntries(
      await Promise.all(
        [...addresses].map(async (ip) => {
          if (!isPublicIpLiteral(ip)) return [ip, { public: false }];
          const geo = await lookupIpLocation(ip);
          return [
            ip,
            {
              public: true,
              country: geo.country,
              code: geo.country_code,
              city: geo.cityName,
              organization: geo.asn_organization,
            },
          ];
        }),
      ),
    );
    const addressLists = Object.fromEntries(
      await Promise.all(
        [
          ...Map.groupBy(
            visits.filter((v) => routers.includes(v.router)),
            (v) => v.router,
          ),
        ].map(async ([router, rows]) => {
          const ips = [
            ...new Set(
              rows.flatMap((row) => [row.client, row.destination]).filter((ip) => isIP(ip)),
            ),
          ];
          return [router, await siteAddressMatches(router, ips)];
        }),
      ),
    );
    return Response.json({
      from,
      to,
      routers,
      clients,
      locations,
      addressLists,
      listNames: [...listNames].sort(),
      unavailableLists: [...unavailable],
      identities,
      policy: store.policy(),
      visits,
      summary,
      collection: {
        flows: getFlowCollector().stats(),
        dnsListening,
        dnsPort: SITE_DNS_PORT,
        proxyLogs: "polled",
      },
      note: "Only observed traffic is shown. DNS evidence is client-specific and time-limited; IP-only rows have no reliable hostname. HTTPS paths and page content are not collected.",
    });
  } catch {
    return Response.json({ error: "Could not read site activity" }, { status: 503 });
  }
}
