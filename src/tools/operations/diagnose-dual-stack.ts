import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { probeFamilies, resolveAlias } from "./probe";
import { flag, table } from "./read";
import { executeMikrotikCommand } from "../../core/connector";

const input = z.object({
  service_alias: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  vantage_points: z
    .array(z.enum(["host", "router"]))
    .min(1)
    .max(2)
    .default(["host"]),
  tables: z
    .array(z.string().regex(/^[A-Za-z0-9_.-]{1,63}$/))
    .min(1)
    .max(4)
    .default(["main"])
    .describe("Router HTTPS checks use main or a matching enabled VRF"),
  families: z
    .array(z.enum(["ipv4", "ipv6"]))
    .min(1)
    .max(2)
    .default(["ipv4", "ipv6"]),
  timeout_ms: z.number().int().min(100).max(5000).default(2000),
});
export const diagnoseDualStack = defineTool({
  name: "diagnose_dual_stack",
  title: "Diagnose dual-stack service access",
  description:
    "Test an administrator-approved service alias from the MCP host. Pin the full approved DNS answer set, then run one TCP, TLS and HTTPS check per requested family up to the configured probe type. Optionally compare pinned router HTTPS HEAD results per VRF. DNS comes from the MCP host. No client delivery inference.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    try {
      const host = a.vantage_points.includes("host");
      const router = [];
      if (a.vantage_points.includes("router")) {
        const { target, ips, ms } = await resolveAlias(a.service_alias, a.timeout_ms);
        if (target.kind !== "https") return "Error: Router checks require an HTTPS alias.";
        const { fetchCommand } = await import("../../service-routing/service");
        const vrfs = a.tables.some((n) => n !== "main")
          ? await table(ctx, "/ip vrf", "name,disabled")
          : [];
        for (const vrf of new Set(a.tables))
          for (const family of new Set(a.families)) {
            const address = ips.find((ip) => ip.includes(":") === (family === "ipv6"));
            if (
              !address ||
              (vrf !== "main" && !vrfs?.some((r) => r.name === vrf && !flag(r.disabled)))
            ) {
              router.push({ vrf, family, status: address ? "unverified VRF" : "no answer" });
              continue;
            }
            const start = Date.now();
            let status = "unknown";
            try {
              const raw = await executeMikrotikCommand(
                fetchCommand(
                  address,
                  vrf,
                  target.host,
                  target.path,
                  target.port,
                  undefined,
                  `${ms}ms`,
                ),
                ctx,
                { maxMs: ms + 3000 },
              );
              const r = JSON.parse(raw);
              if (r.status === "finished")
                status =
                  r.code === undefined || (r.code >= 200 && r.code < 300)
                    ? "HTTPS passed"
                    : "HTTP error";
            } catch {
              /* No conclusive response. */
            }
            router.push({ vrf, family, address, status, elapsed_ms: Date.now() - start });
          }
      }
      return JSON.stringify({
        source: host ? "MCP host" : "router",
        at: new Date().toISOString(),
        results: host ? await probeFamilies(a.service_alias, a.timeout_ms, a.families) : undefined,
        device: ctx.device,
        router,
      });
    } catch {
      return "Error: Verify service approval and DNS answers before probing.";
    }
  },
});
