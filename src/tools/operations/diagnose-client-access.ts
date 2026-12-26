import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { ip, flag, table, report, label } from "./read";
import { getConfig } from "../../core/runtime";

const input = z.object({
  client_mac: z.mac().optional(),
  client_ip: ip.optional(),
  service_alias: label.optional(),
  address_family: z.enum(["auto", "ipv4", "ipv6"]).default("auto"),
});
export const diagnoseClientAccess = defineTool({
  name: "diagnose_client_access",
  title: "Diagnose client access",
  description:
    "Correlate a single client with current v7 DHCP/ARP or IPv6 neighbor evidence, WiFi, bridge VLAN and default routes. Summarize policy and DNS context without attributing firewall hits to a client. No active tests. Use create_client_check to verify delivery.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    if (!!a.client_ip === !!a.client_mac) return "Error: Provide one IP or MAC.";
    const v6 =
      a.address_family === "ipv6" || (a.address_family === "auto" && a.client_ip?.includes(":"));
    if (a.client_ip && a.client_ip.includes(":") !== !!v6) return "Error: Address family mismatch.";
    const match: Record<string, string> = a.client_ip
      ? { address: a.client_ip }
      : { "mac-address": a.client_mac!.toUpperCase() };
    const path = v6 ? "/ipv6" : "/ip";
    const [lease, neighbors, defaults, filter, nat] = await Promise.all([
      v6
        ? null
        : table(
            ctx,
            "/ip dhcp-server lease",
            "address,mac-address,status,server,block-access,disabled",
            match,
          ),
      table(ctx, v6 ? "/ipv6 neighbor" : "/ip arp", "address,mac-address,interface,status", match),
      table(ctx, `${path} route`, "gateway,routing-table,active,disabled", {
        "dst-address": v6 ? "::/0" : "0.0.0.0/0",
      }),
      table(ctx, `${path} firewall filter`, "action,disabled", { chain: "forward" }),
      table(ctx, `${path} firewall nat`, "action,disabled", { chain: "srcnat" }),
    ]);
    const mac = a.client_mac ?? neighbors?.[0]?.["mac-address"] ?? lease?.[0]?.["mac-address"];
    const [bridge, wifi] = mac
      ? await Promise.all([
          table(ctx, "/interface bridge host", "on-interface,vid,bridge", { "mac-address": mac }),
          table(ctx, "/interface wifi registration-table", "interface,signal,uptime", {
            "mac-address": mac,
          }),
        ])
      : [null, null];
    const dns = a.service_alias && getConfig().serviceProbes?.targets?.[a.service_alias];
    const cache =
      dns && typeof dns === "object"
        ? await table(ctx, "/ip dns cache", "name,type,ttl", { name: dns.host })
        : null;
    const next = lease?.some((l) => flag(l["block-access"]))
      ? "Review blocked DHCP lease"
      : !neighbors?.length
        ? "Verify L2 and client addressing"
        : neighbors.some((n) => ["failed", "incomplete"].includes(n.status ?? ""))
          ? "Check neighbor resolution"
          : !defaults?.some((d) => flag(d.active))
            ? "Check policy routing and default gateway"
            : "Run a client DNS and application check";
    return report(ctx, {
      lease,
      neighbors,
      bridge,
      wifi,
      defaults,
      forward_rules: filter?.length,
      srcnat_rules: nat?.length,
      dns_cache: cache,
      client_delivery: "unverified",
      next,
    });
  },
});
