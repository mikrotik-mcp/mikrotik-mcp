/** 802.1X authenticator — `/interface dot1x server`. */
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { isRouterOS6, legacyPrint } from "../core/routeros-v6";
import { vlanId } from "../core/schema";
import { dedicatedUnset } from "../core/routeros-config-fields";
import { routerOSDurationNanos } from "../core/routeros-time";
import { rowId, resolveSingleRowId } from "./_row-operation";
import type { ToolContext } from "../core/context";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { yesno, whereClause, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

const AuthTypes = z.enum(["dot1x", "mac-auth", "dot1x,mac-auth", "mac-auth,dot1x"]);
const MacAuthMode = z.enum(["mac-as-username", "mac-as-username-and-password"]);

const RadiusMacFormat = z.enum([
  "XX-XX-XX-XX-XX-XX",
  "XX:XX:XX:XX:XX:XX",
  "XXXXXXXXXXXX",
  "xx-xx-xx-xx-xx-xx",
  "xx:xx:xx:xx:xx:xx",
  "xxxxxxxxxxxx",
]);

const path = "/interface dot1x server";
const serverId = z
  .string()
  .trim()
  .min(1)
  .refine((v) => !v.startsWith("*") || rowId.safeParse(v).success)
  .describe("Exact interface name or stable RouterOS .id");
function resolveServer(target: string, ctx: ToolContext) {
  const id = target.startsWith("*");
  return resolveSingleRowId(
    path,
    "interface",
    id ? undefined : target,
    id ? target : undefined,
    ctx,
  );
}
const vlanNumber = vlanId();
const vlan = z
  .union([
    vlanNumber,
    z
      .string()
      .regex(/^(?:\d+|0x[0-9a-fA-F]+)$/)
      .refine((v) => vlanNumber.safeParse(Number(v)).success),
    z.literal("none"),
  ])
  .describe("VLAN ID 1..4094 or none to clear. Requires bridge VLAN filtering.");
const timer = z
  .string()
  .trim()
  .refine((value) => {
    const ns = routerOSDurationNanos(value);
    return (
      ns !== null && ns >= 100_000_000n && ns <= 42_949_672_950_000_000n && ns % 10_000_000n === 0n
    );
  }, "Use 100ms through 42949672.95s in 10ms increments.")
  .describe("100ms through 42949672.95s in 10ms increments.");
function seconds(min: number) {
  return z
    .string()
    .trim()
    .refine((value) => {
      const ns = routerOSDurationNanos(value);
      return (
        ns !== null &&
        ns % 1_000_000_000n === 0n &&
        ns >= BigInt(min) * 1_000_000_000n &&
        ns <= 4_294_967_295_000_000_000n
      );
    }, `Use ${min}..4294967295 whole seconds.`);
}
const reauth = z.union([seconds(1), z.literal("none")]);
const settings = {
  auth_timeout: timer.optional(),
  retrans_timeout: timer.optional(),
  radius_mac_format: RadiusMacFormat.optional(),
  auth_types: AuthTypes.optional(),
  accounting: z.boolean().optional(),
  interim_update: seconds(0).optional().describe("Whole seconds, e.g. 5m or 0s."),
  mac_auth_mode: MacAuthMode.optional(),
  guest_vlan_id: vlan.optional().describe("1..4094 or none to clear. Incompatible with mac-auth."),
  reject_vlan_id: vlan.optional(),
  server_fail_vlan_id: vlan.optional(),
  reauth_timeout: reauth.optional().describe("Legacy name for reauth_period. Use none to clear."),
  reauth_period: reauth
    .optional()
    .describe("RouterOS 7.25+. Positive whole seconds or none to clear."),
  comment: z.string().optional(),
};
const resettable = dedicatedUnset["/interface/dot1x/server"]!.split(" ");
type ServerFields = z.infer<z.ZodObject<typeof settings>> & {
  interface?: string;
  disabled?: boolean;
  unset?: string[];
};

function serverOptions(a: ServerFields) {
  if (a.reauth_period !== undefined && a.reauth_timeout !== undefined)
    return "Error: Specify either reauth_period or reauth_timeout, not both.";
  if (
    a.guest_vlan_id !== undefined &&
    a.guest_vlan_id !== "none" &&
    a.auth_types?.includes("mac-auth")
  )
    return "Error: A guest VLAN cannot be used with mac-auth.";
  const clear = new Set(a.unset?.map((k) => k.replaceAll("_", "-")));
  if (clear.has("reauth-period") && clear.has("reauth-timeout"))
    return "Error: Clear just one alias of the reauthentication period.";
  const options = new Cmd("");
  const verify = new Cmd("");
  for (const key of ["interface", ...Object.keys(settings), "disabled"]) {
    const value = a[key as keyof ServerFields];
    if (value === undefined || Array.isArray(value)) continue;
    const field = key.replaceAll("_", "-");
    if (
      clear.has(field) ||
      (field.startsWith("reauth-") && (clear.has("reauth-period") || clear.has("reauth-timeout")))
    )
      return `Error: Do not set and unset ${field} together.`;
    if (value === "none" && resettable.includes(field)) {
      clear.add(field);
      continue;
    }
    const normalized =
      typeof value === "boolean"
        ? yesno(value)
        : field.endsWith("-vlan-id")
          ? Number(value)
          : value;
    options.set(field, normalized);
    // MAC-specific properties are hidden while MAC authentication is inactive.
    if (key === "radius_mac_format" || key === "mac_auth_mode")
      verify.raw("and (auth-types=dot1x or").set(field, normalized).raw(")");
    else if (key === "comment" && value === "") verify.raw("and !comment");
    else verify.raw("and").set(field, normalized);
  }
  for (const field of clear) {
    if (!resettable.includes(field)) return `Error: Unsupported 802.1X unset field ${field}.`;
    options.unset([field]);
    verify.raw("and").unset([field]);
  }
  return { args: options.build().trim(), check: verify.build().trim() };
}
async function checkServer(id: string, check: string, ctx: ToolContext) {
  const cmd = new Cmd(`${path} print count-only where`).set(".id", id).raw(check);
  const count = await executeMikrotikCommand(cmd.build(), ctx).catch(() => "");
  if (count.trim() !== "1")
    return "Error: 802.1X server change unconfirmed. Inspect the original ID before retrying.";
}
export const dot1xServerTools: ToolModule = [
  defineTool({
    name: "add_dot1x_server",
    title: "Add 802.1X Server (Authenticator) Entry",
    annotations: WRITE,
    description:
      "Creates an 802.1X authenticator entry on an interface (`/interface dot1x server add`), " +
      "enabling port-based network access control (IEEE 802.1X) enforced against a RADIUS server. " +
      "Use this to require EAP supplicant authentication (`dot1x`), MAC-bypass authentication " +
      "(`mac-auth`), or both on a physical port before granting network access. " +
      "For viewing existing entries use `list_dot1x_servers`; for modifying use `update_dot1x_server`; " +
      "for removal use `remove_dot1x_server`. " +
      "Returns a verified ID for disabled copies and full detail for standard creation.\n\n" +
      "Notes:\n" +
      "    auth_types: 'dot1x' (EAP supplicant), 'mac-auth' (MAC bypass), or\n" +
      "        'dot1x,mac-auth' or 'mac-auth,dot1x' (both).\n" +
      "    guest_vlan_id / reject_vlan_id / server_fail_vlan_id: VLAN to assign\n" +
      "        when there is no supplicant, on auth failure, or when RADIUS is\n" +
      "        unreachable (number, or 'none').\n" +
      "    interim_update: RADIUS interim-accounting update interval, e.g. '5m' or '0s'.",
    inputSchema: {
      ...settings,
      copy_from: addSelectors.copy_from.describe(
        "Copy a stable row to an unused interface with disabled=true. Review inherited settings before enabling.",
      ),
      interface: z.string().trim().min(1),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      if (a.copy_from && !a.disabled) return "Error: Stage 802.1X copies with disabled=true.";
      const fields = serverOptions(a);
      if (typeof fields === "string") return fields;
      const cmd = new Cmd(`${path} add`).raw(fields.args);
      if (a.copy_from) {
        const findCreated = new Cmd(`${path} find where`).set("interface", a.interface);
        return addVerifiedRow(path, cmd, ctx, { copy_from: a.copy_from, findCreated }, (id) =>
          checkServer(id, fields.check, ctx),
        ).catch(() => "Error: 802.1X copy unconfirmed. Verify state before retrying.");
      }
      const result = await executeMikrotikCommand(`:put [${cmd.build()}]`, ctx);
      if (looksLikeError(result)) return `Failed to add dot1x server: ${result}`;
      const id = rowId.safeParse(result.trim());
      if (!id.success)
        return "Error: 802.1X server creation unconfirmed. Inspect the interface before retrying.";
      const issue = await checkServer(id.data, fields.check, ctx);
      if (issue) return issue;
      const details = await executeMikrotikCommand(
        new Cmd(`${path} print detail where`).set(".id", id.data).build(),
        ctx,
      );
      return !isEmpty(details) && !looksLikeError(details)
        ? `Dot1x server added successfully:\n\n${details}`
        : "Dot1x server addition completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_dot1x_servers",
    title: "List 802.1X Server (Authenticator) Entries",
    annotations: READ,
    description:
      "Lists all 802.1X authenticator entries (`/interface dot1x server print`). " +
      "Optionally filter by interface name (`interface_filter`) or restrict output to disabled entries only (`disabled_only=true`). " +
      "For full detail on a single entry use `get_dot1x_server`. " +
      "Returns the tabular RouterOS print output including each entry's `.id`, interface, auth-types, and VLAN assignments.",
    inputSchema: {
      interface_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing dot1x servers");
      const filters: string[] = [];
      if (a.interface_filter) filters.push(`interface=${quoted(a.interface_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");

      const read = `/interface dot1x server print show-ids${whereClause(filters)}`;
      const result = await executeMikrotikCommand(
        (await isRouterOS6(ctx)) ? legacyPrint(read) : read,
        ctx,
      );
      return isEmpty(result)
        ? "No dot1x servers found matching the criteria."
        : `DOT1X SERVERS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_dot1x_server",
    title: "Get 802.1X Server (Authenticator) Entry Detail",
    annotations: READ,
    description:
      "Retrieves full detail of a single 802.1X authenticator entry (`/interface dot1x server print detail`). " +
      "Accepts either the RouterOS `.id` (e.g. `*1`, from `list_dot1x_servers`) or the interface name (e.g. `ether2`) as `server_id`; " +
      "Use the exact interface name or the stable ID from the listing. " +
      "For a summary list of all entries use `list_dot1x_servers`. " +
      "Returns the detailed entry or a not-found message if no match exists.",
    inputSchema: {
      server_id: serverId,
    },
    async handler(a, ctx) {
      const probe = new Cmd(`${path} print detail where`).set(
        a.server_id.startsWith("*") ? ".id" : "interface",
        a.server_id,
      );
      const result = await executeMikrotikCommand(probe.build(), ctx);
      return isEmpty(result)
        ? `Dot1x server '${a.server_id}' not found.`
        : `DOT1X SERVER DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_dot1x_server",
    title: "Update 802.1X Server (Authenticator) Entry",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing 802.1X authenticator entry (`/interface dot1x server set`) identified by interface name or RouterOS `.id`. " +
      "Pass `server_id` as a `.id` string (starts with `*`, e.g. `*1` — obtain from `list_dot1x_servers`) or as the interface name (e.g. `ether2`). " +
      'Omit any optional field to leave it unchanged; pass `comment=""` to clear the comment. ' +
      "For creating a new entry use `add_dot1x_server`; for deletion use `remove_dot1x_server`. " +
      "Returns the updated entry's full detail after the change.",
    inputSchema: {
      interface: z.string().trim().min(1).optional(),

      ...settings,
      unset: z
        .array(z.string().refine((key) => resettable.includes(key.replaceAll("_", "-"))))
        .optional()
        .describe("Clear a guest, reject or server-fail VLAN or the reauthentication period."),
      server_id: serverId,
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const fields = serverOptions(a);
      if (typeof fields === "string") return fields;
      if (!fields.args) return "No updates specified.";
      const id = await resolveServer(a.server_id, ctx);
      if (!id) return "Error: 802.1X server not found or ambiguous. Refresh the listing.";
      const cmd = new Cmd(`${path} set`).set("numbers", id).raw(fields.args);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to update dot1x server: ${result}`;
      const issue = await checkServer(id, fields.check, ctx);
      if (issue) return issue;
      const details = await executeMikrotikCommand(
        new Cmd(`${path} print detail where`).set(".id", id).build(),
        ctx,
      );
      if (isEmpty(details) || looksLikeError(details))
        return "Error: 802.1X details unavailable. Inspect the original ID before retrying.";
      return `Dot1x server updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_dot1x_server",
    title: "Remove 802.1X Server (Authenticator) Entry",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes an 802.1X authenticator entry (`/interface dot1x server remove`) identified by interface name or RouterOS `.id`. " +
      "Pass `server_id` as a `.id` string (starts with `*`, e.g. `*1` — obtain from `list_dot1x_servers`) or as the interface name (e.g. `ether2`). " +
      "Resolves exactly one stable ID before deletion and verifies its absence afterwards. " +
      "For creating an entry use `add_dot1x_server`; for non-destructive disabling use `update_dot1x_server` with `disabled=true`.",
    inputSchema: {
      server_id: serverId,
    },
    async handler(a, ctx) {
      const id = await resolveServer(a.server_id, ctx);
      if (!id) return "Error: 802.1X server not found or ambiguous. Refresh the listing.";
      const cmd = new Cmd(`${path} remove`).set("numbers", id);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to remove dot1x server: ${result}`;
      const check = new Cmd(`${path} print count-only where`).set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "0")
        return "Error: 802.1X removal unconfirmed. Inspect the original ID before retrying.";
      return `Dot1x server '${a.server_id}' removed successfully.`;
    },
  }),
];
