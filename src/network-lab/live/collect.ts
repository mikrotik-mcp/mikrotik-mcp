import { managedPaths } from "./peers";
import { vpnEvidence } from "./vpn";
import { identityEvidence } from "./identity";
import { inspectRouter } from "./scripts";
import { inventory } from "./inventory";
import { defaults } from "./routes";
import { resolveDeviceName } from "../../core/runtime";
import { assertDeviceAccess } from "../../core/scoped-access";
import { createContext } from "../../core/context";
import { getSafeModeManager } from "../../ssh/safe-mode";
import { checkedRead } from "../../home/read";
import { Cmd } from "../../core/routeros";
import { parseSystemResource } from "../../core/routeros-parse";
import { parseInterfaceStats } from "../../observability/interface-stats";
import type { ToolContext } from "../../core/context";

export async function frame(ctx: ToolContext) {
  const resources = parseSystemResource(
    await checkedRead(new Cmd("/system resource print").build(), ctx),
  );
  const detail = await checkedRead(new Cmd("/interface print detail without-paging").build(), ctx);
  const stats = await checkedRead(
    new Cmd("/interface print stats-detail without-paging").build(),
    ctx,
  );
  const interfaces = parseInterfaceStats(detail, stats).filter((i) => !i.disabled);
  if (!interfaces.length || !resources) throw new Error("Missing frame");
  const { totalMemory, freeMemory, cpuLoad } = resources;
  return {
    at: Date.now(),
    cpu: cpuLoad,
    memory:
      totalMemory && freeMemory !== undefined
        ? Math.round((1 - freeMemory / totalMemory) * 100)
        : undefined,
    reachable: true,
    gaps: interfaces.length > 256 ? ["Interface list limited to 256"] : [],
    interfaces: interfaces.slice(0, 256).map((i) => ({
      name: i.name,
      type: i.type,
      running: i.running,
      mtu: i.mtu,
      rx: i.rxBytes ?? undefined,
      tx: i.txBytes ?? undefined,
    })),
  };
}
const readers = {
  peers: {
    tools: ["list_ip_addresses", "list_interfaces"],
    read: (ctx: ToolContext) => managedPaths(ctx),
  },
  probe: {
    tools: ["list_ip_addresses", "list_interfaces", "ping"],
    read: (ctx: ToolContext) => managedPaths(ctx, true),
  },
  vpn: { tools: ["list_wireguard_peers", "get_ppp_active"], read: vpnEvidence },
  identity: {
    tools: ["get_ip_cloud", "list_ip_addresses", "list_ipv6_addresses", "lookup_ip_intelligence"],
    read: identityEvidence,
  },
  scripts: { tools: ["get_script", "list_scripts"], read: inspectRouter },
  inventory: {
    tools: [
      "list_routes",
      "list_ipv6_routes",
      "list_interfaces",
      "list_interface_lists",
      "list_interface_list_members",
      "list_routing_tables",
      "list_routing_rules",
      "list_mangle_rules",
      "list_ipv6_mangle_rules",
    ],
    read: inventory,
  },
  defaults: { tools: ["list_routes", "list_ipv6_routes"], read: defaults },
  frame: { tools: ["get_system_resources", "list_interfaces", "get_interface_stats"], read: frame },
};
export type Channel = keyof typeof readers;
export async function collect(channel: string, target: string) {
  if (!Object.hasOwn(readers, channel)) throw new Error("Unknown evidence type");
  const device = resolveDeviceName(target);
  assertDeviceAccess([device], "read_network_lab_evidence", "READ");
  const entry = readers[channel as Channel];
  for (const tool of entry.tools) assertDeviceAccess([device], tool, "READ");
  if (getSafeModeManager(device).isActive) throw new Error("Safe Mode active");
  return { device, at: Date.now(), data: await entry.read(createContext(undefined, device)) };
}
