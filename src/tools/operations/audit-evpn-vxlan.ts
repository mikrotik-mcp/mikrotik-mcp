import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { missingEvpnFields } from "../../core/schema";
import { includesId, scope, table, label, ip, vlan, parts, report } from "./read";

const input = z.object({
  devices: z.array(label).min(2).max(8),
  vni: z.number().int().min(1).max(16777215),
  vlan_id: vlan.optional(),
  vrf: label.optional(),
  expected_vteps: z.array(ip).max(64).default([]),
});
export const auditEvpnVxlan = defineTool({
  name: "audit_evpn_vxlan",
  title: "Audit EVPN and VXLAN",
  description:
    "Compare one VNI on two to eight devices. Join configured VTEPs, learned FDB counts, bridge VLAN membership and EVPN instances, including VLAN and VNI ranges. missing lists absent bundle fields. evpn is null if the table is unavailable or exceeds 128 rows. Filter by the underlay VRF with vrf. ignored_vteps lists configured destinations with a different address family. Missing FDB entries alone cannot diagnose underlay failure.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const targets = scope(a.devices, "audit_evpn_vxlan", ctx);
    const sites = [];
    for (const c of targets) {
      const vx = await table(
        c,
        "/interface vxlan",
        "name,vni,vrf,vtep-vrf,vteps-ip-version,local-address,port,running,disabled",
        { vni: String(a.vni) },
      );
      // Underlay VRF was renamed in 7.20. Both keys are safe to project from get.
      const rows = vx?.filter((r) => !a.vrf || (r["vtep-vrf"] ?? r.vrf) === a.vrf),
        iface = rows?.length === 1 ? rows[0]?.name : undefined;
      if (!iface) {
        sites.push({ device: c.device, status: rows?.length === 0 ? "VNI absent" : "unknown" });
        continue;
      }
      const [remote, fdb, evpn, vlans] = await Promise.all([
        table(c, "/interface vxlan vteps", "interface,remote-ip", { interface: iface }),
        table(c, "/interface vxlan fdb", "interface,remote-ip", { interface: iface }),
        // RouterOS equality misses individual members of multi-VNI rows.
        table(
          c,
          "/routing bgp evpn",
          "name,vni,vrf,disabled,instance,rd,import.route-targets,export.route-targets",
        ),
        a.vlan_id ? table(c, "/interface bridge vlan", "vlan-ids,tagged,untagged,bridge") : null,
      ]);
      const family = rows?.[0]?.["vteps-ip-version"];
      const ignored =
        remote && (family === "ipv4" || family === "ipv6")
          ? remote.flatMap((r) => {
              const address = r["remote-ip"];
              return address && address.includes(":") !== (family === "ipv6") ? [address] : [];
            })
          : null;
      const seen = new Set([...(remote ?? []), ...(fdb ?? [])].map((r) => r["remote-ip"]));
      sites.push({
        device: c.device,
        tunnel: rows?.[0],
        evpn:
          evpn
            ?.filter((r) => includesId(r.vni, a.vni))
            .map((r) => ({
              ".id": r[".id"],
              name: r.name,
              instance: r.instance,
              vni: r.vni,
              vrf: r.vrf,
              disabled: r.disabled,
              missing: missingEvpnFields(r),
            })) ?? null,
        fdb_count: fdb?.length,
        ignored_vteps: ignored,
        unobserved_vteps: remote && fdb ? a.expected_vteps.filter((v) => !seen.has(v)) : null,
        vlan_rows: vlans?.filter(
          (v) =>
            includesId(v["vlan-ids"], a.vlan_id) &&
            [...parts(v.tagged), ...parts(v.untagged)].includes(iface),
        ),
      });
    }
    return report(ctx, { sites, underlay: "unverified" });
  },
});
