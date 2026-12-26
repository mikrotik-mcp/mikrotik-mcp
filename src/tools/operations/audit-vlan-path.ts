import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { flag, parts, vlan, label, table, scope, report } from "./read";

const input = z.object({
  vlan_id: vlan,
  management_vlan: vlan.optional(),
  hops: z
    .array(
      z.object({
        device: label,
        bridge: label,
        port: label,
        mode: z.enum(["tagged", "untagged"]),
        stp_state: z
          .enum(["forwarding", "blocking", "discarding"])
          .optional()
          .describe("Observed bridge monitor state"),
      }),
    )
    .min(1)
    .max(24),
});
export const auditVlanPath = defineTool({
  name: "audit_vlan_path",
  title: "Audit an ordered VLAN path",
  description:
    "Check declared hops from ingress to egress on authorized RouterOS v7 devices. Include the bridge as a tagged endpoint only when the CPU must participate. Null data, unsupported tables and over 128 entries per bridge are unknown. No link discovery or writes.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const targets = scope(
      a.hops.map((h) => h.device),
      "audit_vlan_path",
      ctx,
    );
    const cache = new Map<string, Awaited<ReturnType<typeof load>>>();
    async function load(c: typeof ctx, bridge: string) {
      return Promise.all([
        table(
          c,
          "/interface bridge vlan",
          "vlan-ids,tagged,untagged,current-tagged,current-untagged,disabled",
          { bridge },
        ),
        table(
          c,
          "/interface bridge port",
          "interface,pvid,frame-types,ingress-filtering,disabled",
          { bridge },
        ),
      ]);
    }
    const hops = [];
    for (const [i, h] of a.hops.entries()) {
      const key = JSON.stringify([h.device, h.bridge]);
      if (!cache.has(key)) cache.set(key, await load(targets[i]!, h.bridge));
      const [vlans, ports] = cache.get(key)!;
      const port = ports?.find((p) => p.interface === h.port);
      const memberships = (id: number) =>
        vlans?.filter(
          (v) =>
            !flag(v.disabled) &&
            parts(v["vlan-ids"]).some((s) => {
              const [lo, hi] = s.split("-");
              return +lo! <= id && id <= Number(hi ?? lo);
            }),
        );
      const member = (id: number, mode: string) =>
        memberships(id)?.some((v) => parts(v[`current-${mode}`] ?? v[mode]).includes(h.port));
      const problems = [];
      if (member(a.vlan_id, h.mode) === false) problems.push("membership");
      if (h.stp_state && h.stp_state !== "forwarding") problems.push("STP");
      if (port) {
        if (flag(port.disabled)) problems.push("disabled");
        if (h.mode === "untagged" && port.pvid && Number(port.pvid) !== a.vlan_id)
          problems.push("PVID");
        if (
          port["frame-types"] ===
          (h.mode === "tagged"
            ? "admit-only-untagged-and-priority-tagged"
            : "admit-only-vlan-tagged")
        )
          problems.push("frame-types");
      }
      hops.push({
        ...h,
        port_state: port,
        management_member:
          a.management_vlan && vlans
            ? member(a.management_vlan, "tagged") || member(a.management_vlan, "untagged")
            : undefined,
        problems,
        status: problems.length
          ? "mismatch"
          : !vlans || (!port && h.port !== h.bridge)
            ? "unknown"
            : "membership observed",
      });
    }
    return report(ctx, {
      hops,
      first_mismatch:
        hops.findIndex((h) => h.problems.length) > -1
          ? hops.findIndex((h) => h.problems.length)
          : null,
    });
  },
});
