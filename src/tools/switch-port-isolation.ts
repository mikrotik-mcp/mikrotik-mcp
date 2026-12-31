/** Switch port isolation uses fixed port overrides or CRS isolation rules. */
import { rowOperation } from "./_row-operation";
import { switchTableChecks } from "./_checked-write";
import { crsList, routerUint32, switchPortNames } from "../core/schema";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

const path = "/interface ethernet switch port-isolation";
const source = z
  .string()
  .min(1)
  .refine((v) => !!v.trim() && (!v.startsWith("*") || /^\*[0-9a-fA-F]+$/.test(v)))
  .describe("Source port name or stable .id from list_switch_port_isolation.");
const destinations = z
  .string()
  .refine((v) => v === "" || v.split(",").every((s) => s.trim().length > 0))
  .describe(
    "Comma-separated switch ports or interface lists. An empty string blocks all forwarding on Marvell Prestera. Use unset to remove isolation.",
  );
const override = {
  forwarding_override: destinations.optional(),
  forwarding_override_ports: destinations
    .optional()
    .describe("Compatibility alias for forwarding_override."),
  comment: z
    .string()
    .optional()
    .describe("Unsupported on fixed port rows. Omit this legacy argument."),
};
const clear = z
  .array(
    z.enum([
      "forwarding-override",
      "forwarding_override",
      "forwarding-override-ports",
      "forwarding_override_ports",
    ]),
  )
  .length(1)
  .optional()
  .describe(
    "Use ['forwarding-override'] to restore default forwarding. This can open access to other ports.",
  );

function selector(id: string) {
  return `${id.startsWith("*") ? ".id" : "name"}=${quoted(id)}`;
}

async function changeIsolation(
  ctx: ToolContext,
  id: string,
  mode: "add" | "update" | "remove",
  a: {
    forwarding_override?: string;
    forwarding_override_ports?: string;
    comment?: string;
    unset?: string[];
  },
) {
  if (a.comment !== undefined)
    return "Error: Switch port isolation has no comment field. Omit comment.";
  if (a.forwarding_override !== undefined && a.forwarding_override_ports !== undefined)
    return "Error: Supply forwarding_override or its legacy alias, not both.";
  const value = a.forwarding_override ?? a.forwarding_override_ports;
  const unset = mode === "remove" || a.unset !== undefined;
  if (unset && value !== undefined)
    return "Error: Cannot set and unset forwarding-override together.";
  if (!unset && value === undefined)
    return mode === "add" ? "Error: Supply forwarding_override." : "No updates specified.";
  const find = new Cmd(`${path} find where`).raw(selector(id)).build();
  const write = unset
    ? new Cmd(`${path} unset`).raw("numbers=$ports").set("value-name", "forwarding-override")
    : new Cmd(`${path} set`).raw("numbers=$ports").set("forwarding-override", value!);
  // An explicitly empty override is different from an absent property.
  const absent = `[:typeof [${path} get number=[:pick $ports 0] value-name=forwarding-override]]="nil"`;
  const apply = `${write.build()}; :if ((${absent})=${unset}) do={ :put "accepted" }`;
  const body =
    mode === "add" ? `:if (${absent}) do={ ${apply} } else={ :put "configured" }` : apply;
  const cmd = new Cmd(
    `:do { :local ports [${find}]; :if ([:len $ports]=1) do={ ${body} } else={ :put "missing" } }`,
  );
  const result = await executeMikrotikCommand(cmd.build(), ctx)
    .then((r) => r.trim())
    .catch(() => "");
  if (result === "missing") return "Error: Expected one switch port. Refresh the port list.";
  if (result === "configured")
    return "Error: Port already has an override. Review it before using update_switch_port_isolation.";
  if (result !== "accepted")
    return "Error: Switch port isolation change unconfirmed. Read the port before retrying.";
  return unset
    ? "Forwarding override cleared. Default forwarding applies."
    : "Forwarding override set. Check current-forwarding-override for the resolved ports.";
}

const profile = z.enum(["promiscuous", "isolated", "community1", "community2"]).optional();

export const switchPortIsolationTools: ToolModule = [
  rowOperation({
    name: "manage_switch_port_isolation_rule",
    title: "Manage a CRS Port Isolation Rule",
    ...switchTableChecks("port-isolation"),
    operation: "manage",
    description:
      "Manage one static CRS1xx/2xx isolation or leakage rule. Add with explicit ports and type. Set or remove by stable id. Check management access first. For fixed per-port forwarding overrides use update_switch_port_isolation.",
    required: ["ports", "type"],
    fields: {
      ports: switchPortNames,
      type: z.enum(["src", "dst"]).optional().describe("src matches ingress, dst matches egress."),
      forwarding_type: crsList(["bridged", "routed"], "Forwarding types"),
      traffic_type: crsList(["unicast", "multicast", "broadcast"], "Traffic types")
        .or(z.literal(""))
        .describe(
          "Comma-separated unicast, multicast, broadcast or an explicit empty string for protocol-only rules.",
        ),
      registration_status: crsList(["known", "unknown"], "Registration status")
        .or(z.literal(""))
        .describe(
          "Comma-separated known, unknown or an explicit empty string for protocol-only rules.",
        ),
      protocol_type: crsList(["arp", "nd", "dhcpv4", "dhcpv6", "ripv1"], "Protocols"),
      flow_id: routerUint32.optional(),
      mac_profile: profile,
      port_profile: routerUint32.optional(),
      vlan_profile: profile,
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
    },
  }),
  defineTool({
    name: "add_switch_port_isolation",
    title: "Set an Initial Switch Port Override",
    annotations: WRITE,
    description:
      "Configure forwarding_override on one existing switch port without replacing a configured override. RouterOS uses set on fixed port rows. Empty overrides can block all forwarding. Use update_switch_port_isolation to change an existing value.",
    inputSchema: { port: source, ...override },
    handler: (a, ctx) => changeIsolation(ctx, a.port, "add", a),
  }),
  defineTool({
    name: "list_switch_port_isolation",
    title: "List Switch Port Isolation Entries",
    annotations: READ,
    description:
      "List switch port rows with stable IDs. Compare forwarding-override with current-forwarding-override to see the resolved destinations. Filter source port names with port_filter.",
    inputSchema: { port_filter: z.string().optional().describe("Source port name pattern") },
    async handler(a, ctx) {
      const cmd = new Cmd(`${path} print detail show-ids without-paging`);
      if (a.port_filter) cmd.raw(`where name~${quoted(a.port_filter)}`);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: Could not list switch port isolation.";
      return isEmpty(result)
        ? "No switch port-isolation entries found matching the criteria."
        : `SWITCH PORT-ISOLATION:\n\n${result}`;
    },
  }),
  defineTool({
    name: "get_switch_port_isolation",
    title: "Get Switch Port Isolation Entry",
    annotations: READ,
    description:
      "Inspect one source port by name or stable .id, including configured and resolved forwarding overrides.",
    inputSchema: { isolation_id: source },
    async handler(a, ctx) {
      const cmd = new Cmd(`${path} print detail show-ids without-paging where`).raw(
        selector(a.isolation_id),
      );
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: Could not inspect switch port isolation.";
      return isEmpty(result)
        ? "Switch port-isolation entry not found."
        : `SWITCH PORT-ISOLATION DETAILS:\n\n${result}`;
    },
  }),
  defineTool({
    name: "update_switch_port_isolation",
    title: "Update Switch Port Isolation Entry",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Replace the complete forwarding_override list of a switch port. On Marvell Prestera an empty string blocks all ingress forwarding from that port. Use unset=['forwarding-override'] to restore unrestricted default forwarding.",
    inputSchema: { isolation_id: source, ...override, unset: clear },
    handler: (a, ctx) => changeIsolation(ctx, a.isolation_id, "update", a),
  }),
  defineTool({
    name: "remove_switch_port_isolation",
    title: "Clear a Switch Port Forwarding Override",
    annotations: DESTRUCTIVE,
    description:
      "Restore default forwarding with unset forwarding-override. The hardware port remains. This can permit traffic to previously isolated ports.",
    inputSchema: { isolation_id: source },
    handler: (a, ctx) => changeIsolation(ctx, a.isolation_id, "remove", {}),
  }),
];
