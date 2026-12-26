import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { table, report, parts, ip } from "./read";
import { settings } from "./settings";
import { contains } from "./address";

const input = z.object({
  include_traps: z.boolean().default(false),
  include_access: z.boolean().default(false),
  manager_ip: ip.optional(),
});
export const inspectSnmpConfiguration = defineTool({
  name: "inspect_snmp_configuration",
  title: "Inspect SNMP configuration",
  description:
    "Read non-secret SNMP status, optional trap targets and access policies. No community names, authentication strings or keys are returned. Filter by one manager address. Does not send traps.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const status = await settings(ctx, "/snmp print", [
      "enabled",
      "src-address",
      "vrf",
      ...(a.include_traps
        ? ["trap-target", "trap-version", "trap-generators", "trap-interfaces"]
        : []),
    ]);
    const access = a.include_access
      ? await table(
          ctx,
          "/snmp community",
          "addresses,security,read-access,write-access,authentication-protocol,encryption-protocol,disabled",
        )
      : undefined;
    const rows = access
      ?.filter((r) => !a.manager_ip || parts(r.addresses).some((c) => contains(c, a.manager_ip!)))
      .map(({ ".id": _id, ...rest }) => rest);
    return report(ctx, { status, access: a.include_access ? (rows ?? null) : undefined });
  },
});
