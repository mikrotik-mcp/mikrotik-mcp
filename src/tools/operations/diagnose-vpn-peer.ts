import { isRouterOS6 } from "../../core/routeros-v6";
import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { table, report, parts } from "./read";
import { quoteValue } from "../../core/routeros";
import { contains } from "./address";
const prefix = z.union([z.cidrv4(), z.cidrv6()]);
const input = z.object({
  vpn_type: z.enum(["wireguard", "ipsec"]),
  peer_id: z.string().regex(/^\*[0-9a-fA-F]+$/),
  local_prefix: prefix,
  remote_prefix: prefix,
  previous_rx: z.number().nonnegative().optional(),
  previous_tx: z.number().nonnegative().optional(),
});
export const diagnoseVpnPeer = defineTool({
  name: "diagnose_vpn_peer",
  title: "Diagnose VPN peer forwarding",
  description:
    "Compare v7 WireGuard peer allowed prefixes or IPsec policy selectors against the declared remote and local networks. Include current route, NAT and tunnel counters. The remote router and delivery are unverified. No keys are requested.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const legacy = await isRouterOS6(ctx);
    const wg = a.vpn_type === "wireguard",
      v6 = a.remote_prefix.includes(":");
    if (v6 !== a.local_prefix.includes(":")) return "Error: Mixed families.";
    const path = v6 ? "/ipv6" : "/ip";
    const [peers, routes, nat] = await Promise.all([
      table(
        ctx,
        wg ? "/interface wireguard peers" : "/ip ipsec policy",
        wg
          ? "allowed-address,interface,last-handshake,rx,tx,disabled"
          : "src-address,dst-address,ph2-state,peer,disabled,action",
        { ".id": a.peer_id },
      ),
      table(
        ctx,
        legacy ? `${path} route` : "/routing route",
        "dst-address,active,gateway,routing-table",
        {},
        128,
        `${quoteValue(a.remote_prefix.split("/")[0]!)} in dst-address`,
      ),
      table(ctx, `${path} firewall nat`, "chain,action,src-address,dst-address,disabled", {
        chain: "srcnat",
      }),
    ]);
    const peer = peers?.length === 1 ? peers[0] : undefined;
    const includes = (outer: string, inner: string) =>
      contains(outer, inner.split("/")[0]!) &&
      Number(outer.split("/")[1] ?? (v6 ? 128 : 32)) <= Number(inner.split("/")[1]);
    const matched = peer
      ? wg
        ? parts(peer["allowed-address"]).some((p) => includes(p, a.remote_prefix))
        : includes(peer["src-address"] ?? "", a.local_prefix) &&
          includes(peer["dst-address"] ?? "", a.remote_prefix)
      : null;
    const delta = (old: number | undefined, key: string) =>
      old !== undefined && Number(peer?.[key]) >= old ? Number(peer?.[key]) - old : null;
    return report(ctx, {
      peer,
      selectors_cover: matched,
      routes,
      nat,
      rx_delta: delta(a.previous_rx, "rx"),
      tx_delta: delta(a.previous_tx, "tx"),
      next: !peer
        ? "Check stable peer or policy ID"
        : !matched
          ? "Review peer prefixes and direction"
          : "Check return path and NAT exemptions",
    });
  },
});
