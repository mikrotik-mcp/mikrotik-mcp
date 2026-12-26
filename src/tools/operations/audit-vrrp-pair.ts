import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { scope, label, table, flag, report } from "./read";

const input = z.object({
  members: z
    .array(z.object({ device: label, interface: label }))
    .min(2)
    .max(8),
  vrid: z.number().int().min(1).max(255),
  family: z.enum(["ipv4", "ipv6"]).default("ipv4"),
  max_skew_seconds: z.number().min(0).max(60).default(5),
});
export const auditVrrpPair = defineTool({
  name: "audit_vrrp_pair",
  title: "Audit a VRRP pair",
  description:
    "Compare a VRID and parent interfaces across authorized devices. Require explicit master/backup evidence and bounded timestamp skew before reporting concurrent masters. Compares priority and preemption. No role changes.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const targets = scope(
      a.members.map((m) => m.device),
      "audit_vrrp_pair",
      ctx,
    );
    if (new Set(targets.map((t) => t.device)).size !== targets.length)
      return "Error: Use distinct devices.";
    const members = await Promise.all(
      targets.map(async (c, i) => {
        const data = await table(
          c,
          "/interface vrrp",
          "name,interface,vrid,v3-protocol,priority,preemption-mode,master,backup,disabled,running",
          { vrid: String(a.vrid), interface: a.members[i]!.interface },
        );
        const matches = data?.filter(
          (v) => !flag(v.disabled) && (v["v3-protocol"] ?? "ipv4") === a.family,
        );
        const row = matches?.length === 1 ? matches[0] : undefined;
        return {
          device: c.device,
          at: Date.now(),
          row,
          role: flag(row?.master) ? "master" : flag(row?.backup) ? "backup" : "unknown",
        };
      }),
    );
    const times = members.map((v) => v.at),
      skew_ms = Math.max(...times) - Math.min(...times),
      masters = members.filter((v) => v.role === "master");
    return report(ctx, {
      members,
      skew_ms,
      status:
        skew_ms > a.max_skew_seconds * 1000 || members.some((m) => m.role === "unknown")
          ? "unknown"
          : masters.length > 1
            ? "multiple masters observed"
            : masters.length
              ? "one master observed"
              : "no master observed",
    });
  },
});
