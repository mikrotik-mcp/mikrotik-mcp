/** VRRP High Availability — `/interface vrrp`. */
import { linkMemberError } from "./_interface-refs";
import { namedReferenceCondition } from "./_row-operation";
import { cliOptions } from "./_cli-options";
import { z } from "zod";
import type { ToolContext } from "../core/context";
import { inheritedInterfaceValue, prepareEventChange } from "./_checked-write";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { routerOSDurationNanos } from "../core/routeros-time";
import { redactSecrets } from "../utils/redact-secrets";
import { interfaceName, unsetProperties, portNumber, wholeSecondTimer } from "../core/schema";

export const vrrpInterval = z
  .string()
  .trim()
  .min(1)
  .max(128, { abort: true })
  .refine((value) => {
    const ns = routerOSDurationNanos(value);
    return ns !== null && ns >= 10000000n && ns <= 255000000000n && ns % 10000000n === 0n;
  }, "Supply 10ms to 255s in 10ms increments.")
  .describe(
    "Advertisement interval in 10ms increments, 10ms to 40.96s for VRRPv3 or 255s for VRRPv2. Values below 1s can cause unintended failover.",
  );

/** Check the protocol limit against the effective version and interval, including copied values. */
export async function vrrpTimingError(
  ctx: ToolContext,
  version: unknown,
  interval: unknown,
  source?: { name: string } | { id: string },
) {
  if (String(version) === "2") return;
  if (interval === undefined) {
    if (!source || String(version) !== "3") return;
    interval = await inheritedInterfaceValue(ctx, "/interface vrrp", source, "interval");
    if (!vrrpInterval.safeParse(interval).success)
      return "Error: Cannot verify the inherited VRRP interval. Supply interval explicitly.";
  }
  const duration = routerOSDurationNanos(String(interval));
  if (duration === null || duration <= 40_960_000_000n) return;
  if (source && version === undefined) {
    const current = await inheritedInterfaceValue(ctx, "/interface vrrp", source, "version");
    if (current === "2") return;
    if (current !== "3")
      return "Error: Cannot verify the inherited VRRP version. Supply version explicitly.";
  }
  return "Error: VRRPv3 accepts intervals up to 40.96s. VRRPv2 supports up to 255s.";
}
export const vrrpPassword = z
  .string()
  .max(16)
  .refine((v) => Buffer.byteLength(v) <= 16, "VRRP accepts at most 16 bytes.")
  .describe("VRRP authentication password, at most 16 bytes.");
const vrid = z
  .int()
  .min(0)
  .max(255)
  .describe("Use 1..255 for VRRP. RouterOS also stores reserved ID 0.");
const priority = z
  .int()
  .min(1)
  .max(255)
  .optional()
  .describe("Higher priority wins. Use 1..254, or 255 on a confirmed RouterOS 6 device.");
const authority = z
  .string()
  .optional()
  .describe("Exact VRRP name or ID, self to lead the group, or none to leave it.");
const VrrpAuth = z.enum(["none", "simple", "ah"]);
const VrrpVersion = z.enum(["2", "3"]);
const VrrpV3Proto = z.enum(["ipv4", "ipv6"]);

const vrrpOptions = cliOptions({
  arp: z.enum(["disabled", "enabled", "local-proxy-arp", "proxy-arp", "reply-only"]),
  "arp-timeout": wholeSecondTimer("auto"),
  "v3-checksum-as-v2": z.boolean().describe("IPv4 VRRPv3 checksum compatibility."),
  "remote-address": z.ipv4(),
  "connection-tracking-mode": z.enum(["passive-active", "active-active"]),
  "connection-tracking-port": portNumber(),
});

export const vrrpTools: ToolModule = [
  defineTool({
    name: "create_vrrp_interface",
    title: "Create VRRP Interface",
    annotations: WRITE,
    description:
      "Creates a Virtual Router Redundancy Protocol interface (`/interface vrrp add`) for active/standby " +
      "gateway high availability between MikroTik routers. Assign a matching `vrid` (1-255) on both routers " +
      "and higher `priority` on the primary.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      ...vrrpOptions.schema,
      name: interfaceName("VRRP interface name, e.g. 'vrrp-lan'"),
      interface: z.string().describe("Exact parent interface name or stable ID"),
      vrid: vrid.optional(),
      priority,
      interval: vrrpInterval.optional(),
      preemption_mode: z
        .boolean()
        .optional()
        .describe("Allow higher-priority router to preempt master"),
      version: VrrpVersion.optional().describe("VRRP protocol version: '2' or '3'"),
      v3_protocol: VrrpV3Proto.optional().describe("Address family for VRRP v3: 'ipv4' or 'ipv6'"),
      authentication: VrrpAuth.optional(),
      password: vrrpPassword.optional(),
      sync_connection_tracking: z
        .boolean()
        .optional()
        .describe("Sync firewall conntrack state between VRRP peers (RouterOS v7)"),
      group_master: z
        .string()
        .optional()
        .describe("Deprecated alias of group_authority. Supply only one."),
      group_authority: authority,
      on_master: z.string().optional().describe("Script to run when transitioning to master"),
      on_backup: z.string().optional().describe("Script to run when transitioning to backup"),
      on_fail: z.string().optional().describe("Script to run on VRRP failure"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.group_authority !== undefined && a.group_master !== undefined)
        return "Error: Supply group_authority or its legacy alias, not both.";
      const error = await vrrpTimingError(
        ctx,
        a.version,
        a.interval,
        a.copy_from ? { id: a.copy_from } : undefined,
      );
      if (error) return error;
      if (a.copy_from && !a.disabled) {
        const check = new Cmd("/interface vrrp print count-only where")
          .set(".id", a.copy_from)
          .raw('and on-master="" and on-backup="" and on-fail=""');
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Could not exclude inherited VRRP hooks. Copy with disabled=true and review before enabling.";
      }
      const problem = await linkMemberError(ctx, "/interface/vrrp", a);
      if (problem) return problem;
      ctx.info(
        `Creating VRRP interface: name=${a.name}, interface=${a.interface}, vrid=${a.vrid ?? (a.copy_from ? "inherited" : 1)}`,
      );
      const builder = new Cmd("/interface vrrp add")
        .set("name", a.name)
        .set("interface", a.interface)
        .opt("vrid", a.vrid ?? (a.copy_from ? undefined : 1))
        .opt("priority", a.priority ?? (a.copy_from ? undefined : 100))
        .opt("interval", a.interval)
        .bool("preemption-mode", a.preemption_mode)
        .opt("version", a.version)
        .opt("v3-protocol", a.v3_protocol)
        .opt("authentication", a.authentication)
        .opt("password", a.password)
        .bool("sync-connection-tracking", a.sync_connection_tracking)
        .opt("group-authority", a.group_authority)
        .opt("group-master", a.group_master)
        .opt("on-master", a.on_master)
        .opt("on-backup", a.on_backup)
        .opt("on-fail", a.on_fail)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const cmd = vrrpOptions.append(builder, a);
      if (a.copy_from)
        return addVerifiedRow("/interface vrrp", cmd, ctx, a)
          .then(redactSecrets)
          .catch(() => "Error: Copy unconfirmed. Check the table before retrying.");
      const result = await executeMikrotikCommand(cmd.build(), ctx).catch(() => undefined);
      if (result === undefined || (a.password !== undefined && looksLikeError(result)))
        return "Error: VRRP write unconfirmed. Verify state before retrying.";
      if (looksLikeError(result))
        return `Failed to create VRRP interface: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `/interface vrrp print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `VRRP interface created successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "list_vrrp_interfaces",
    title: "List VRRP Interfaces",
    annotations: READ,
    description:
      "Lists configured VRRP HA interfaces (`/interface vrrp print detail`) with master/backup flags, " +
      "VRID, priority, and parent interface.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
      interface_filter: z.string().optional().describe("Exact parent interface name or stable ID"),
    },
    async handler(a, ctx) {
      ctx.info("Listing VRRP interfaces");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.interface_filter)
        filters.push(namedReferenceCondition("/interface", "interface", a.interface_filter, true));
      const result = await executeMikrotikCommand(
        `/interface vrrp print detail${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No VRRP interfaces found."
        : `VRRP INTERFACES:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_vrrp_interface",
    title: "Update VRRP Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an existing VRRP interface (`/interface vrrp set [find name=...]`) — priority, " +
      "preemption, scripts, conntrack sync, or disabled state. Supports `unset`. Use an empty string to clear an event script. Script updates verify the selected ID without returning script text.",
    inputSchema: {
      ...vrrpOptions.schema,
      name: z.string().describe("Current VRRP interface name"),
      new_name: interfaceName("Optional new name").optional(),
      interface: z
        .string()
        .optional()
        .describe("Exact replacement parent interface name or stable ID"),
      vrid: vrid.optional(),
      priority,
      interval: vrrpInterval.optional(),
      preemption_mode: z.boolean().optional(),
      version: VrrpVersion.optional(),
      v3_protocol: VrrpV3Proto.optional(),
      authentication: VrrpAuth.optional(),
      password: vrrpPassword.optional(),
      sync_connection_tracking: z.boolean().optional(),
      group_master: z
        .string()
        .optional()
        .describe("Deprecated alias of group_authority. Supply only one."),
      group_authority: authority,
      on_master: z.string().optional(),
      on_backup: z.string().optional(),
      on_fail: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      if (a.group_authority !== undefined && a.group_master !== undefined)
        return "Error: Supply group_authority or its legacy alias, not both.";
      const error = await vrrpTimingError(ctx, a.version, a.interval, { name: a.name });
      if (error) return error;
      const problem = await linkMemberError(ctx, "/interface/vrrp", a, a.unset);
      if (problem) return problem;
      ctx.info(`Updating VRRP interface: name=${a.name}`);
      const events = await prepareEventChange(
        ctx,
        "/interface vrrp",
        a.name,
        a.new_name,
        { "on-master": a.on_master, "on-backup": a.on_backup, "on-fail": a.on_fail },
        a.unset,
      );
      if (typeof events === "string") return events;
      const base = events?.base ?? `/interface vrrp set [find name=${quoted(a.name)}]`;
      const builder = new Cmd(base)
        .opt("name", a.new_name)
        .opt("interface", a.interface)
        .opt("vrid", a.vrid)
        .opt("priority", a.priority)
        .opt("interval", a.interval)
        .bool("preemption-mode", a.preemption_mode)
        .opt("version", a.version)
        .opt("v3-protocol", a.v3_protocol)
        .opt("authentication", a.authentication)
        .opt("password", a.password)
        .bool("sync-connection-tracking", a.sync_connection_tracking)
        .opt("group-authority", a.group_authority)
        .opt("group-master", a.group_master)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const cmd = vrrpOptions.append(builder, a).unset(a.unset).build();
      if (events) return events.write(cmd);
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx).catch(() => undefined);
      if (result === undefined || (a.password !== undefined && looksLikeError(result)))
        return "Error: VRRP write unconfirmed. Verify state before retrying.";
      if (looksLikeError(result))
        return `Failed to update VRRP interface: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `/interface vrrp print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `VRRP interface '${a.name}' not found.`
        : `VRRP interface updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "remove_vrrp_interface",
    title: "Remove VRRP Interface",
    annotations: DESTRUCTIVE,
    description: "Permanently deletes a VRRP interface (`/interface vrrp remove`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing VRRP interface: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface vrrp print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `VRRP interface '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/interface vrrp remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result))
        return `Failed to remove VRRP interface: ${redactSecrets(result)}`;
      return `VRRP interface '${a.name}' removed successfully.`;
    },
  }),
];
