import { dhcpInterfaceCondition } from "./_row-operation";
import { z } from "zod";
import { addressInterval, numeric } from "../core/address-interval";
import { executeMikrotikCommand } from "../core/connector";
import { DANGEROUS, defineTool } from "../core/registry";
import { Cmd, quoted } from "../core/routeros";
import { dhcpLeaseTime } from "../core/schema";

export function validDhcpPool(network: string, gateway: string, ranges: string, relay?: string) {
  const net = addressInterval(network, 4);
  if (!net || numeric(network.split("/")[0]) !== net.low) return false;
  const gw = numeric(gateway);
  if (gw <= net.low || gw >= net.high) return false;
  const parts = ranges.split(",");
  const seen: { low: bigint; high: bigint }[] = [];
  for (const entry of parts) {
    const range = addressInterval(entry, 4);
    if (!range || entry.includes("/") || range.low <= net.low || range.high >= net.high)
      return false;
    const contains = (ip: bigint) => range.low <= ip && ip <= range.high;
    if (contains(gw) || (relay && contains(numeric(relay)))) return false;
    if (seen.some((r) => r.low <= range.high && range.low <= r.high)) return false;
    seen.push(range);
  }
  return true;
}

export const setupDhcpServer = defineTool({
  name: "setup_dhcp_server",
  title: "Set up an IPv4 DHCP network, pool and server",
  annotations: DANGEROUS,
  description:
    "Non-interactive equivalent of /ip dhcp-server setup. Review the dry run and check for overlapping pools or another DHCP server on the segment before applying. Creates a new pool, network and server. Requires an addressed interface for direct clients. Use relay for a remote network. On failure check all three menus before retrying.",
  inputSchema: {
    name: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,56}$/)
      .describe("New server name. The pool uses this name with -pool appended."),
    interface: z.string().min(1).max(128),
    network: z.cidrv4().describe("Client network, e.g. 192.0.2.0/24"),
    gateway: z.ipv4(),
    relay: z.ipv4().optional().describe("DHCP relay address. Omit for directly connected clients."),
    ippool: z
      .string()
      .min(1)
      .max(1024)
      .describe(
        "Comma-separated IPv4 ranges excluding the gateway and relay, e.g. 192.0.2.10-192.0.2.100",
      ),
    send_dns: z.boolean().describe("Send DNS server addresses to clients."),
    dns_servers: z
      .array(z.ipv4())
      .optional()
      .describe("When sending DNS, omit or leave empty to inherit the router DNS settings."),
    lease_time: dhcpLeaseTime.max(48).default("30m"),
    apply: z
      .boolean()
      .default(false)
      .describe("Set true only after reviewing the commands and network."),
  },
  async handler(a, ctx) {
    if (!a.send_dns && a.dns_servers?.length) return "Error: dns_servers requires send_dns=true.";
    if (!validDhcpPool(a.network, a.gateway, a.ippool, a.relay))
      return "Error: Use the network base, a usable gateway and disjoint client ranges inside the subnet excluding gateway and relay.";
    const poolName = `${a.name}-pool`;
    const relay = a.relay && a.relay !== "0.0.0.0" ? a.relay : undefined;
    const pool = new Cmd("/ip pool add").set("name", poolName).set("ranges", a.ippool);
    const network = new Cmd("/ip dhcp-server network add")
      .set("address", a.network)
      .set("gateway", a.gateway)
      .bool("dns-none", !a.send_dns)
      .opt("dns-server", a.dns_servers?.length ? a.dns_servers.join(",") : undefined);
    const server = new Cmd("/ip dhcp-server add")
      .set("name", a.name)
      .set("interface", a.interface)
      .set("address-pool", poolName)
      .set("lease-time", a.lease_time)
      .opt("relay", relay)
      .bool("disabled", true);
    if (!a.apply)
      return `DRY RUN — review before setting apply=true.\n${pool.build()}\n${network.build()}\n${server.build()}\nEnable only the newly created server after checking its pool.`;
    const check = relay
      ? new Cmd("/interface find where").set("name", a.interface)
      : new Cmd("/ip address find where")
          .raw(dhcpInterfaceCondition(a.interface))
          .raw("and")
          .set("network", a.network.split("/")[0])
          .raw("and !disabled");
    const hasPool = new Cmd("/ip pool find where").set("name", poolName);
    const hasNet = new Cmd("/ip dhcp-server network find where").set("address", a.network);
    const hasServer = new Cmd("/ip dhcp-server find where")
      .set("name", a.name)
      .raw("or (")
      .raw(dhcpInterfaceCondition(a.interface))
      .raw("and")
      .set("relay", relay ?? "0.0.0.0")
      .raw(")");
    // A RouterOS prefix does not compare equal to a host inside an allocation range.
    const reserved = a.ippool
      .split(",")
      .map((entry: string) => {
        const [start, end = start] = entry.split("-");
        return `(($ownIp >= [:toip ${quoted(start)}]) && ($ownIp <= [:toip ${quoted(end)}]))`;
      })
      .join(" || ");
    // Run in a single RouterOS scope. Only IDs returned by these adds may be removed.
    const script = `
      :local dhcpSetup do={
        :if ([:len [${check.build()}]] = 0) do={ :return "interface" };
        :if (([:len [${hasPool.build()}]] + [:len [${hasNet.build()}]] + [:len [${hasServer.build()}]]) > 0) do={ :return "conflict" };
        :foreach row in=[/ip address print as-value proplist=address] do={
          :local host [:tostr ($row->"address")];
          :local ownIp [:toip [:pick $host 0 [:find $host "/"]]];
          :if (${reserved}) do={ :return "reserved" };
        };
        :local newPool; :local newNet; :local newServer;
        :do {
          :set newPool [${pool.build()}];
          :set newNet [${network.build()}];
          :set newServer [${server.build()}];
          :if ([/ip dhcp-server get $newServer address-pool] != [/ip pool get $newPool name]) do={ :error "pool" };
          :if ([:tostr [/ip dhcp-server get $newServer interface]] != ${quoted(a.interface)}) do={ :error "interface" };
          /ip dhcp-server enable numbers=$newServer;
          :if ([/ip dhcp-server get $newServer disabled]) do={ :error "disabled" };
        } on-error={
          :if ([:len [:tostr $newServer]] > 0) do={ /ip dhcp-server remove numbers=$newServer };
          :if ([:len [:tostr $newNet]] > 0) do={ /ip dhcp-server network remove numbers=$newNet };
          :if ([:len [:tostr $newPool]] > 0) do={ /ip pool remove numbers=$newPool };
          :return "failed";
        };
        :return "created";
      }; :put [$dhcpSetup]`
      .trim()
      .split(/\n\s*/)
      .join(" ");
    const result = await executeMikrotikCommand(script, ctx).catch(() => "");
    switch (result.trim()) {
      case "created":
        return `Created pool ${poolName}, network ${a.network} and enabled DHCP server ${a.name}.`;
      case "interface":
        return "Error: Missing interface or directly connected network address.";
      case "reserved":
        return "Error: The pool includes an IP address assigned to the router.";
      case "conflict":
        return "Error: Existing pool, network or DHCP server conflicts with setup. No changes made.";
      case "failed":
        return "Error: DHCP setup failed. Removed rows created by this request.";
      default:
        return "Error: DHCP setup unconfirmed. Inspect the server, network and pool before retrying.";
    }
  },
});
