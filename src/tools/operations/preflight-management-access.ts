import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label, ip } from "./read";
import { portNumber } from "../../core/schema";
import { contains } from "./address";
const state = z.object({
  enabled: z.boolean().optional(),
  port: portNumber().optional(),
  allowed_prefixes: z
    .array(z.union([z.cidrv4(), z.cidrv6(), ip]))
    .max(128)
    .optional()
    .describe("An explicit empty list means unrestricted"),
  allowed_ingress: z.array(label).max(128).optional(),
  vlan_reachable: z.boolean().optional(),
  input_allowed: z.boolean().optional(),
  return_route: z.boolean().optional(),
  vrf_reachable: z.boolean().optional(),
});
const input = z.object({
  plan_id: label,
  management_source: ip,
  ingress: label,
  service: label,
  port: portNumber(),
  before: state,
  after: state,
  fallback_path: label.optional(),
});
export const preflightManagementAccess = defineTool({
  name: "preflight_management_access",
  title: "Preflight management access",
  description:
    "Offline comparison of observed and proposed access facts. Supply the intended post-change service and path, including firewall and return-route verdicts. Unknown facts cannot clear a change. Does not execute a plan or prove connectivity.",
  annotations: READ,
  noDevice: true,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, _ctx) {
    function evaluate(s: z.infer<typeof state>) {
      const checks = {
        service: s.enabled,
        port: s.port === undefined ? undefined : s.port === a.port,
        source:
          s.allowed_prefixes &&
          (!s.allowed_prefixes.length ||
            s.allowed_prefixes.some((p) => contains(p, a.management_source))),
        ingress: s.allowed_ingress?.includes(a.ingress),
        vlan: s.vlan_reachable,
        firewall: s.input_allowed,
        return_route: s.return_route,
        vrf: s.vrf_reachable,
      };
      const failed = Object.keys(checks).filter((k) => checks[k as keyof typeof checks] === false),
        unknown = Object.keys(checks).filter((k) => checks[k as keyof typeof checks] === undefined);
      return {
        failed,
        unknown,
        status: failed.length ? "blocked" : unknown.length ? "unknown" : "consistent",
      };
    }
    const before = evaluate(a.before),
      after = evaluate(a.after);
    return JSON.stringify({
      plan: a.plan_id,
      service: a.service,
      before,
      after,
      new_failures: after.failed.filter((k) => !before.failed.includes(k)),
      fallback_declared: !!a.fallback_path,
      requires_review: true,
    });
  },
});
