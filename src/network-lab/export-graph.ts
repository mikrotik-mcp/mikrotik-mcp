import { parseExport } from "../policy/parse";
import { graph } from "./dependencies";

// A local allowlist projection. Never retain the export, comments, scripts, keys or addresses.
export function exportGraph(text: string) {
  if (text.length > 500000) throw new Error("Use a redacted export excerpt under 500 KB.");
  const model = parseExport(text);
  return projectGraph(model, model.unparsed.length);
}
export function projectGraph(
  model: {
    sections: {
      path: string;
      records: { fields: Record<string, string>; line: number; op: string }[];
    }[];
  },
  skipped = 0,
) {
  const nodes = new Map<string, { name: string; kind: string; requires: string[] }>();

  const id = (kind: string, value: string) => `${kind} · ${value.replace(/^!/, "")}`;
  function upsert(name: string, kind: string, targets: string[] = []) {
    const requires = [...new Set([...(nodes.get(name)?.requires ?? []), ...targets])];
    if (
      (nodes.size >= 200 && !nodes.has(name)) ||
      requires.length > 64 ||
      name.length > 120 ||
      requires.some((r) => r.length > 120)
    )
      throw new Error(
        "Narrow the excerpt to 200 objects, 64 links per object and names under 120 characters.",
      );
    nodes.set(name, { name, kind, requires });
  }
  for (const { path, records } of model.sections)
    for (const { fields: f, line, op } of records) {
      if (!["add", "set"].includes(op) || ["yes", "true"].includes(f.disabled)) {
        skipped++;
        continue;
      }
      const ref = (kind: string, value?: string) => (value ? [id(kind, value)] : []);
      if (path === "/routing/table" && f.name) upsert(id("Table", f.name), "Routing table");
      else if (path === "/interface/list" && f.name) upsert(id("Group", f.name), "Interface list");
      else if (path === "/interface/list/member" && f.list && f.interface)
        upsert(id("Group", f.list), "Interface list", ref("Interface", f.interface));
      else if (path === "/interface" && f.name)
        upsert(id("Interface", f.name), f.type || "Interface");
      else if (
        /^\/interface\/(wireguard|bridge|vlan|ethernet|gre|gre6|ipip|eoip|bonding|pppoe-client|ovpn-client|wifi|wireless)$/.test(
          path,
        ) &&
        f.name
      ) {
        upsert(id("Interface", f.name), path.split("/").at(-1)!, ref("Interface", f.interface));
      } else if (path === "/interface/wireguard/peers" && f.interface) {
        upsert(`Peer · L${line}`, "WireGuard peer", ref("Interface", f.interface));
      } else if (/^\/ip(v6)?\/route$/.test(path)) {
        const route = `Route · L${line}`;
        const via: string[] = [];
        for (const gateway of (f.gateway ?? "").split(",")) {
          const [hop, table] = gateway.split("@");
          if (table) via.push(id("Table", table));
          const intf = hop.includes("%") ? hop.split("%")[1] : hop;
          if (intf && !/^[\d.]+$|:/.test(intf)) via.push(id("Interface", intf));
        }
        upsert(route, path === "/ip/route" ? "IPv4 route" : "IPv6 route", via);
        upsert(id("Table", f["routing-table"] || "main"), "Routing table", [route]);
      } else if (/^\/(ip|ipv6)\/firewall\//.test(path) || path === "/routing/rule") {
        const list = path.startsWith("/ipv6/") ? "IPv6 list" : "IPv4 list";
        if (path.endsWith("/address-list") && f.list) upsert(id(list, f.list), "Address list");
        else if (/\/(mangle|filter|nat|raw|rule)$/.test(path)) {
          upsert(`Rule · L${line}`, path.split("/").at(-1)!, [
            ...ref("Table", f["new-routing-mark"] || f.table || f["routing-mark"]),
            ...ref("Interface", f["in-interface"] || f.interface),
            ...ref("Interface", f["out-interface"]),
            ...ref("Group", f["in-interface-list"]),
            ...ref("Group", f["out-interface-list"]),
            ...ref(list, f["src-address-list"]),
            ...ref(list, f["dst-address-list"]),
          ]);
        } else skipped++;
      } else skipped++;
    }
  if (!nodes.size)
    throw new Error(
      "No supported active objects. Include interfaces, routes, lists or firewall rules.",
    );
  return { ...graph.parse({ nodes: [...nodes.values()] }), skipped };
}
