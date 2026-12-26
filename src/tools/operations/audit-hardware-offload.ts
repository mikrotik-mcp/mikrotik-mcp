import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { table, report, label, flag } from "./read";
import { executeMikrotikCommand } from "../../core/connector";
import { looksLikeError } from "../../core/routeros";
import { parseKeyValues } from "../../core/routeros-parse";

const input = z.object({ switch: label, bridge: label, ports: z.array(label).max(64).optional() });
export const auditHardwareOffload = defineTool({
  name: "audit_hardware_offload",
  title: "Audit switch hardware offload",
  description:
    "Compare configured bridge hardware offload with observed hw-offload flags, switch and per-port L3 settings and the L3 resource monitor. A switch setting alone does not establish a hardware data path. Missing chip telemetry is unknown.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const [bridge, chip, ports, raw] = await Promise.all([
      table(ctx, "/interface bridge port", "interface,hw,hw-offload,disabled", {
        bridge: a.bridge,
      }),
      table(ctx, "/interface ethernet switch", "name,type,l3-hw-offloading", { name: a.switch }),
      table(ctx, "/interface ethernet switch port", "name,switch,l3-hw-offloading", {
        switch: a.switch,
      }),
      executeMikrotikCommand("/interface ethernet switch l3hw-settings monitor once", ctx, {
        maxMs: 5000,
      }).catch(() => ""),
    ]);
    const links = bridge
      ?.filter((r) => !a.ports || a.ports.includes(r.interface ?? ""))
      .map((r) => {
        const port = ports?.find((p) => p.name === r.interface);
        return {
          port: r.interface,
          configured: r.hw,
          observed: r["hw-offload"] ?? "unknown",
          l3: port?.["l3-hw-offloading"] ?? "unknown",
          review: flag(r.hw) && ["no", "false"].includes(r["hw-offload"] ?? ""),
        };
      });
    return report(ctx, {
      links,
      chip,
      resources: raw && !looksLikeError(raw) ? parseKeyValues(raw) : null,
      missing: a.ports?.filter((p) => !links?.some((l) => l.port === p)),
    });
  },
});
