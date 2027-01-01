/** Link Aggregation / Bonding — `/interface bonding`. */
import { monitorHelp, monitorOptions, readMonitor, hasMonitorOptions } from "./_monitor";
import { resetFields } from "../core/routeros-config-fields";
import { readRowValues, referenceCondition, resolveSingleRowId } from "./_row-operation";
import type { BondMembers } from "./_interface-refs";
import { linkMemberError } from "./_interface-refs";
import { inheritedInterfaceValue } from "./_checked-write";
import { missingLinkFields, routerOSVersion } from "../core/routeros-v6";
import { routerOSDurationNanos } from "../core/routeros-time";
import type { ToolContext } from "../core/context";
import { Arp, interfaceTimers } from "./_interface-options";
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { interfaceName, wholeMillisecondTimer, unsetProperties } from "../core/schema";

const bondSlaves = z
  .string()
  .describe("Comma-separated exact member names or IDs, e.g. 'sfp1,sfp2'");
const bondPrimary = z
  .string()
  .optional()
  .describe("Exact preferred member name or ID, or none to clear it");
const BondingMode = z.enum([
  "802.3ad",
  "active-backup",
  "balance-alb",
  "balance-rr",
  "balance-tlb",
  "balance-xor",
  "broadcast",
]);

const lacpOptions = {
  lacp_user_key: z.number().int().min(0).max(1023).optional(),
  esi: z
    .string()
    .regex(/^(?:[0-9a-fA-F]{2}:){9}[0-9a-fA-F]{2}$/)
    .optional()
    .describe("Ten-byte EVPN Ethernet segment identifier for 802.3ad"),
  lacp_strict: z
    .boolean()
    .optional()
    .describe("Count only collecting and distributing slaves towards min-links"),
};

const LinkMonitoring = z.enum(["mii", "arp", "none"]);

const bondTimer = wholeMillisecondTimer(0);
const address = z.ipv4();
export const bondTargets = z
  .string()
  .refine((value) => {
    if (value === "") return true;
    const targets = value.split(",");
    return targets.length <= 16 && targets.every((ip) => address.safeParse(ip).success);
  }, "Use up to 16 comma-separated IPv4 addresses.")
  .describe(
    "Up to 16 comma-separated IPv4 addresses. Empty text clears targets when ARP monitoring is off.",
  );
export const bondTimers = {
  "arp-timeout": interfaceTimers["arp-timeout"],
  "mii-interval": bondTimer,
  "arp-interval": bondTimer,
  "up-delay": bondTimer,
  "down-delay": bondTimer,
};
export const bondMtu = z.int().min(68).max(65536);
export const bondMlagId = z
  .int()
  .min(0)
  .max(4294967295)
  .describe("0..1023 on RouterOS 7.26, 0..4294967295 on 7.25.3. Zero clears the ID.");
export const bondPriority = z.int().min(1).max(65535);
const bondOptions = {
  ...lacpOptions,
  arp_timeout: bondTimers["arp-timeout"].optional(),
  lacp_system_priority: bondPriority.optional(),
  min_links: z.int().min(0).max(4294967295).optional(),
  mlag_id: bondMlagId.optional(),
  mtu: bondMtu.optional(),
  arp_ip_targets: bondTargets.optional(),
  mii_interval: bondTimer.optional(),
  arp_interval: bondTimer.optional(),
  up_delay: bondTimer.optional(),
  down_delay: bondTimer.optional(),
};

/** A new or reset bond defaults to MII. Edits and copies keep omitted monitor settings. */
export async function bondError(
  ctx: ToolContext,
  input: {
    mlag_id?: unknown;
    link_monitoring?: unknown;
    mii_interval?: unknown;
    arp_interval?: unknown;
    arp_ip_targets?: unknown;
  },
  source?: { name: string } | { id: string },
) {
  if (Number(input.mlag_id) > 1023) {
    const version = await routerOSVersion(ctx.device);
    if (version && (version.major > 7 || (version.major === 7 && version.minor >= 26)))
      return "Error: RouterOS 7.26 limits mlag-id to 0..1023.";
  }
  let monitor = input.link_monitoring;
  const zero = (v: unknown) =>
    v === 0 || (typeof v === "string" && routerOSDurationNanos(v.trim()) === 0n);
  if (!monitor && source) {
    if (!zero(input.mii_interval) && !zero(input.arp_interval) && input.arp_ip_targets !== "")
      return;
    monitor = await inheritedInterfaceValue(ctx, "/interface bonding", source, "link-monitoring");
    if (!LinkMonitoring.safeParse(monitor).success)
      return "Error: Cannot verify the current link monitor.";
  }
  monitor ??= "mii";
  if (monitor !== "arp" && monitor !== "mii") return;
  let interval = monitor === "mii" ? input.mii_interval : input.arp_interval;
  if (source && interval === undefined && input.link_monitoring !== undefined) {
    interval = await inheritedInterfaceValue(
      ctx,
      "/interface bonding",
      source,
      monitor === "mii" ? "mii-interval" : "arp-interval",
    );
    if (!bondTimer.safeParse(interval).success)
      return "Error: Cannot verify the inherited monitoring interval.";
  }
  if (zero(interval))
    return `Error: ${monitor}-interval must be at least 1ms for ${monitor} monitoring.`;
  if (monitor === "arp") {
    const targets =
      input.arp_ip_targets ??
      (source
        ? await inheritedInterfaceValue(ctx, "/interface bonding", source, "arp-ip-targets")
        : undefined);
    if (!targets) return "Error: ARP monitoring requires at least one IPv4 target.";
  }
}

const path = "/interface bonding";
const spec = resetFields["/interface/bonding"]!;
const keys = [spec.values, spec.switches].join(" ").split(" ");

function bondValueMatches(key: string, expected: string, saved: string) {
  if (expected === saved) return true;
  if (key === "slaves" || key === "arp-ip-targets") return expected.replaceAll(",", ";") === saved;
  if (key === "esi" || key === "forced-mac-address" || key === "lacp-system-id")
    return expected.toUpperCase() === saved.toUpperCase();
  // Zero clears the optional IDs. An omitted ID reads back as empty.
  if (key === "mlag-id" || key === "lacp-user-key") return expected === "0" && saved === "";
  if (!Object.hasOwn(bondTimers, key)) return false;
  const nanos = routerOSDurationNanos(expected);
  if (key === "arp-timeout" && nanos === 0n) return saved === "auto";
  return nanos !== null && nanos === routerOSDurationNanos(saved);
}

/** Check the requested configuration on the same bond, including member order. */
export async function verifyBond(
  ctx: ToolContext,
  id: string,
  fields: Record<string, string | number | boolean>,
) {
  const find = new Cmd(`${path} find where`).set(".id", id);
  if (fields.name !== undefined) find.raw("and").set("name", String(fields.name));
  if (fields.comment !== undefined)
    find.raw("and").raw(referenceCondition("comment", String(fields.comment)));
  const selected = keys.filter((k) => k !== "name" && k !== "comment" && fields[k] !== undefined);
  const values = await readRowValues(ctx, path, find, selected);
  const failed = selected.filter(
    (k, i) => !values || !bondValueMatches(k, String(fields[k]), values[i]!),
  );
  if (!values || failed.length)
    return `Error: Bond settings unconfirmed${failed.length ? ` (${failed.join(", ")})` : ""}. Inspect the interface before retrying.`;
}

/** Write pinned IDs but compare the names RouterOS returns through get. */
async function writeBond(
  ctx: ToolContext,
  input: Record<string, unknown> & {
    name: string;
    copy_from?: string;
    new_name?: string;
    unset?: string[];
  },
  adding: boolean,
) {
  const members: BondMembers = {};
  const error = await linkMemberError(ctx, "/interface/bonding", input, input.unset, members);
  if (error) return error;
  const cmd = new Cmd("");
  const fields: Record<string, string | number | boolean> = {};
  for (const key of keys) {
    const value = key === "name" && !adding ? input.new_name : input[key.replaceAll("-", "_")];
    if (value === undefined) continue;
    const member = key === "slaves" || key === "primary" ? members[key] : undefined;
    if (typeof value === "boolean") cmd.bool(key, value);
    else if (typeof value === "number" || typeof value === "string")
      cmd.set(key, member?.ids ?? value);
    else return `Error: Expected a scalar for ${key}.`;
    fields[key] = member?.names ?? value;
  }
  for (const field of input.unset ?? []) {
    const key = field.trim().replace(/^!/, "").replaceAll("_", "-");
    if (fields[key] !== undefined) return `Error: Set or clear ${key} only once.`;
    if (!["esi", "forced-mac-address", "lacp-system-id", "comment", "arp-ip-targets"].includes(key))
      return `Error: Supply an explicit value for ${key} instead of unsetting it.`;
    fields[key] = "";
  }
  const options = cmd.unset(input.unset).build().trim();
  if (!options) return "No updates specified.";
  if (adding) {
    return addVerifiedRow(path, new Cmd(`${path} add`).raw(options), ctx, input, (id) =>
      verifyBond(ctx, id, fields),
    );
  }
  const id = await resolveSingleRowId(path, "name", input.name, undefined, ctx);
  if (!id) return `Bonding interface '${input.name}' not found.`;
  const edit = new Cmd(`${path} set`).set("numbers", id).raw(options);
  const reply = await executeMikrotikCommand(edit.build(), ctx);
  if (looksLikeError(reply)) return `Failed to update bonding interface: ${reply}`;
  return (
    (await verifyBond(ctx, id, { name: input.name, ...fields })) ??
    `Bonding interface updated and verified ${id}.`
  );
}

export const bondingTools: ToolModule = [
  defineTool({
    name: "create_bonding_interface",
    title: "Create Bonding (LAG / LACP) Interface",
    annotations: WRITE,
    description:
      "Creates an Ethernet link-aggregation / bonding interface (`/interface bonding add`) — " +
      "supports 802.3ad (LACP), active-backup, balance-rr, balance-xor, broadcast, balance-tlb, and balance-alb.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      arp: Arp.optional(),

      ...bondOptions,
      lacp_mode: z.enum(["passive", "active"]).optional(),
      lacp_system_id: z.mac().optional(),
      forced_mac_address: z.mac().optional(),

      name: interfaceName("Bonding interface name, e.g. 'bond-uplink'"),
      slaves: bondSlaves,
      mode: BondingMode.optional().describe(
        "Defaults to 802.3ad for new bonds. Copies inherit the source mode.",
      ),
      transmit_hash_policy: z
        .enum(["layer-2", "layer-2-and-3", "layer-3-and-4", "encap-2-and-3", "encap-3-and-4"])
        .optional()
        .describe("Transmit hash policy for 802.3ad / balance-xor"),
      lacp_rate: z.enum(["1sec", "30secs"]).optional().describe("LACPDU rate for 802.3ad"),
      link_monitoring: LinkMonitoring.optional().describe("Link monitoring method: mii, arp, none"),
      primary: bondPrimary,
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const error = await bondError(ctx, a, a.copy_from ? { id: a.copy_from } : undefined);
      if (error) return error;
      if (
        a.copy_from &&
        a.mlag_id !== 0 &&
        !missingLinkFields("/interface/bonding", await routerOSVersion(ctx.device)).includes(
          "mlag-id",
        )
      ) {
        const match = new Cmd("/interface bonding print count-only where");
        if (a.mlag_id === undefined) match.set(".id", a.copy_from).raw("and !mlag-id");
        else match.set("mlag-id", a.mlag_id);
        const count = await executeMikrotikCommand(match.build(), ctx).catch(() => "");
        if (count.trim() !== (a.mlag_id === undefined ? "1" : "0"))
          return "Error: Cannot confirm a unique MLAG ID for the copy. Supply an unused mlag_id or 0 to clear it.";
      }
      const mode = a.mode ?? (a.copy_from ? undefined : "802.3ad");
      if (
        mode !== "802.3ad" &&
        (a.esi || a.lacp_strict !== undefined || a.lacp_user_key !== undefined)
      ) {
        const match = new Cmd("/interface bonding print count-only where")
          .opt(".id", a.copy_from)
          .raw("and mode=802.3ad");
        if (
          mode !== undefined ||
          !a.copy_from ||
          (await executeMikrotikCommand(match.build(), ctx)).trim() !== "1"
        )
          return "Error: ESI, lacp_strict and lacp_user_key require 802.3ad.";
      }
      return writeBond(ctx, { ...a, mode }, true);
    },
  }),

  defineTool({
    name: "list_bonding_interfaces",
    title: "List Bonding Interfaces",
    annotations: READ,
    description:
      "Lists all bonding / LAG interfaces (`/interface bonding print detail`). Optional `name_filter`.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing bonding interfaces");
      const filters = a.name_filter ? [`name~${quoted(a.name_filter)}`] : [];
      const result = await executeMikrotikCommand(
        `/interface bonding print detail${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result) ? "No bonding interfaces found." : `BONDING INTERFACES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "monitor_bonding_interface",
    title: "Monitor Bonding Interface Status",
    annotations: READ,
    description:
      `Reads live bonding link status (\`/interface bonding monitor ... once\`) — active/inactive slaves, ` +
      `LACP state, and partner info.${monitorHelp}`,
    inputSchema: { ...monitorOptions, name: z.string().describe("Bonding interface name") },
    async handler(a, ctx) {
      if (hasMonitorOptions(a)) return readMonitor("/interface/bonding", a, ctx);
      ctx.info(`Monitoring bonding interface: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface bonding monitor [find name=${quoted(a.name)}] once`,
        ctx,
      );
      return isEmpty(result)
        ? `Bonding interface '${a.name}' not found.`
        : `BONDING STATUS (${a.name}):\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_bonding_interface",
    title: "Update Bonding Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Resolves the current name to one bond ID, applies `/interface bonding set` and verifies the requested values. Use primary=none to clear the preferred member.",
    inputSchema: {
      arp: Arp.optional(),

      ...bondOptions,
      lacp_mode: z.enum(["passive", "active"]).optional(),
      lacp_system_id: z.mac().optional(),
      forced_mac_address: z.mac().optional(),

      name: z.string().describe("Current bonding interface name"),
      new_name: interfaceName("Optional new name").optional(),
      slaves: bondSlaves.optional(),
      mode: BondingMode.optional(),
      transmit_hash_policy: z
        .enum(["layer-2", "layer-2-and-3", "layer-3-and-4", "encap-2-and-3", "encap-3-and-4"])
        .optional(),
      lacp_rate: z.enum(["1sec", "30secs"]).optional(),
      link_monitoring: LinkMonitoring.optional(),
      primary: bondPrimary,
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      if (
        a.mode &&
        a.mode !== "802.3ad" &&
        (a.esi || a.lacp_strict !== undefined || a.lacp_user_key !== undefined)
      )
        return "Error: ESI, lacp_strict and lacp_user_key require 802.3ad.";
      const clearTargets =
        a.unset?.includes("arp_ip_targets") || a.unset?.includes("arp-ip-targets");
      if (clearTargets && a.arp_ip_targets !== undefined)
        return "Error: Set or clear arp_ip_targets only once.";
      const error = await bondError(ctx, clearTargets ? { ...a, arp_ip_targets: "" } : a, {
        name: a.name,
      });
      if (error) return error;
      return writeBond(ctx, a, false);
    },
  }),

  defineTool({
    name: "remove_bonding_interface",
    title: "Remove Bonding Interface",
    annotations: DESTRUCTIVE,
    description: "Permanently deletes a bonding interface (`/interface bonding remove`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing bonding interface: name=${a.name}`);
      const id = await resolveSingleRowId(path, "name", a.name, undefined, ctx);
      if (!id) return `Bonding interface '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        new Cmd(`${path} remove`).set("numbers", id).build(),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove bonding interface: ${result}`;
      const check = new Cmd(`${path} print count-only where`).set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
        return "Error: Bond removal unconfirmed. Inspect the interface before retrying.";
      return `Bonding interface '${a.name}' removed successfully.`;
    },
  }),
];
