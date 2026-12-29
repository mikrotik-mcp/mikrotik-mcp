/** ZeroTier SD-WAN — `/zerotier` & `/zerotier interface` & `/zerotier controller`. */
import { prepareRename, replacementName } from "./_checked-write";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import {
  nodeAddress,
  memberAddressFilter,
  instanceAddressFilter,
} from "./operations/manage-zerotier-membership";
import { resolveSingleRowId, rowId, rowOperation } from "./_row-operation";
import { projectedRows } from "./_projected-rows";
import {
  DANGEROUS,
  DESTRUCTIVE,
  READ,
  WRITE,
  WRITE_IDEMPOTENT,
  defineTool,
} from "../core/registry";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted } from "../core/routeros";
import {
  interfaceName,
  zerotierIdentitySecret,
  zerotierPort,
  zerotierNetwork as networkId,
  zerotierPriorities,
  zerotierControllerFields,
  wholeSecondTimer,
  routeDistance,
  unsetProperties,
  zerotierHintFields,
} from "../core/schema";
import type { ToolContext } from "../core/context";

const copySource = addSelectors.copy_from.describe(
  "Copy by stable .id on add only. Supply disabled=true and review inherited settings before enabling.",
);

// The instance identity includes the private key. Only request its public component.
async function publicInstances(ctx: ToolContext, name?: string, id?: string) {
  const rows = await projectedRows(
    new Cmd("/zerotier print"),
    [
      ".id",
      "name",
      "port",
      "interfaces",
      "route-distance",
      "backup-priorities",
      "disabled",
      "identity.public",
      "state",
      "moons",
      "online",
      "tcp-fallback",
      "comment",
    ],
    ctx,
    name === undefined ? undefined : new Cmd("where").set("name", name),
  );
  if (
    !rows ||
    (name !== undefined && (rows.length !== 1 || rows[0]?.name !== name || rows[0]?.[".id"] !== id))
  )
    return;
  return rows
    .map((row) =>
      Object.entries(row)
        .map(([k, v]) => `${k}=${v}`)
        .join(";"),
    )
    .join("\n");
}

export const zerotierTools: ToolModule = [
  defineTool({
    name: "list_zerotier",
    title: "List ZeroTier Instances, Interfaces & Peers",
    annotations: READ,
    description:
      "Inspects ZeroTier SD-WAN configuration and runtime state on RouterOS v7 " +
      "(`/zerotier print` with public fields and row IDs, `/zerotier interface print detail`, and optionally `/zerotier peer print`). " +
      "Requires the `zerotier` extra package (ARM/ARM64).",
    inputSchema: {
      include_peers: z.boolean().default(true),
    },
    async handler(a, ctx) {
      ctx.info("Listing ZeroTier status");
      const instances = await publicInstances(ctx);
      if (instances === undefined) return "Error: Could not read public ZeroTier instance fields.";
      const ifaces = await executeMikrotikCommand("/zerotier interface print detail", ctx);
      const parts = [
        `ZEROTIER INSTANCES:\n\n${isEmpty(instances) ? "(none)" : instances}`,
        `ZEROTIER INTERFACES:\n\n${isEmpty(ifaces) ? "(none)" : ifaces}`,
      ];
      if (a.include_peers) {
        const peers = await executeMikrotikCommand("/zerotier peer print", ctx);
        parts.push(`ZEROTIER PEERS:\n\n${isEmpty(peers) ? "(none)" : peers}`);
      }
      return parts.join("\n\n");
    },
  }),

  defineTool({
    name: "update_zerotier_instance",
    title: "Update ZeroTier Instance",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Tune one uniquely named ZeroTier instance by verified ID. Set port=0 for automatic selection. To replace a disabled instance identity, supply disabled=true, confirm_identity_id and zerotier_identity_secret separately from ordinary changes. This changes the node address. Keep the original node offline.",
    inputSchema: {
      new_name: replacementName,
      name: z.string().default("zt1").describe("ZeroTier instance name (default: 'zt1')"),
      port: zerotierPort.optional(),
      zerotier_identity_secret: zerotierIdentitySecret,
      confirm_identity_id: rowId
        .optional()
        .describe(
          "For identity restoration only. Repeat the disabled instance .id from list_zerotier.",
        ),
      interfaces: z.string().optional().describe("Interface list or 'all'"),
      backup_priorities: zerotierPriorities.optional(),
      route_distance: routeDistance().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating ZeroTier instance: name=${a.name}`);
      if (a.unset?.includes("identity"))
        return "Error: Do not unset the ZeroTier instance identity.";
      const identity = a.zerotier_identity_secret;
      if (identity || a.confirm_identity_id) {
        const id = a.confirm_identity_id;
        if (
          !identity ||
          !id ||
          !a.disabled ||
          !a.name.trim() ||
          a.new_name !== undefined ||
          a.port !== undefined ||
          a.route_distance !== undefined ||
          a.interfaces !== undefined ||
          a.backup_priorities !== undefined ||
          a.comment !== undefined ||
          a.unset?.length
        )
          return "Error: Restore only the identity with name, confirm_identity_id and disabled=true.";
        const check = new Cmd("/zerotier print count-only where")
          .set(".id", id)
          .raw("and")
          .set("name", a.name)
          .raw("and disabled=yes");
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Expected a disabled instance matching that ID and name.";
        const publicId = identity.slice(0, identity.lastIndexOf(":"));
        const other = new Cmd("/zerotier print count-only where")
          .raw(`.id!=${quoted(id)} and`)
          .raw(instanceAddressFilter(publicId));
        if ((await executeMikrotikCommand(other.build(), ctx)).trim() !== "0")
          return "Error: Duplicate or inaccessible ZeroTier address.";
        const write = new Cmd("/zerotier set").set("numbers", id).set("identity", identity);
        try {
          if (looksLikeError(await executeMikrotikCommand(write.build(), ctx)))
            return "Error: RouterOS rejected the ZeroTier identity.";
          if (
            (
              await executeMikrotikCommand(
                check.raw("and").set("identity.public", publicId).build(),
                ctx,
              )
            ).trim() === "1"
          )
            return "Verified the public identity on the disabled ZeroTier instance.";
        } catch {
          // A transport error may contain the identity. Never replay a key change.
        }
        return "Error: Identity change unconfirmed. Verify state before retrying.";
      }
      const rename = await prepareRename("/zerotier", a, ctx);
      if (typeof rename === "string") return rename;
      const base = rename?.base ?? "/zerotier set";
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt("port", a.port)
        .opt("interfaces", a.interfaces);
      if (a.backup_priorities !== undefined) cmd.set("backup-priorities", a.backup_priorities);
      cmd
        .opt("route-distance", a.route_distance)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset);
      if (cmd.build() === base) return "No updates specified.";
      if (rename) return rename.write(cmd.build());
      const id = await resolveSingleRowId("/zerotier", "name", a.name, undefined, ctx);
      if (!id) return "Error: Expected one matching ZeroTier instance.";
      const result = await executeMikrotikCommand(cmd.set("numbers", id).build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the ZeroTier instance update.";
      const details = await publicInstances(ctx, a.name, id);
      if (!details) return "Error: ZeroTier instance update unconfirmed. Refresh before retrying.";
      return `ZeroTier instance updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "add_zerotier_interface",
    title: "Add ZeroTier Network Interface",
    annotations: WRITE,
    description:
      "Joins a ZeroTier 16-hex-digit network (`/zerotier interface add`) on an existing ZeroTier instance.",
    inputSchema: {
      copy_from: copySource,
      arp_timeout: wholeSecondTimer("auto").optional(),
      disable_running_check: z.boolean().optional(),

      name: interfaceName("Interface name, e.g. 'zerotier1'"),
      instance: z.string().default("zt1").describe("ZeroTier instance name"),
      network: networkId.describe("16-character hex ZeroTier network ID"),
      allow_default: z.boolean().optional().describe("Accept default route from ZeroTier"),
      allow_global: z.boolean().optional().describe("Accept global IP routes"),
      allow_managed: z
        .boolean()
        .optional()
        .describe(
          "Accept managed IPs and routes. Defaults to true for new interfaces and inherits for copies.",
        ),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      if (a.copy_from && !a.disabled) return "Error: Stage interface copies with disabled=true.";
      ctx.info(`Adding ZeroTier interface: name=${a.name}, network=${a.network}`);
      const cmd = new Cmd("/zerotier interface add")
        .set("name", a.name)
        .set("instance", a.instance)
        .set("network", a.network)
        .opt("arp-timeout", a.arp_timeout)
        .bool("disable-running-check", a.disable_running_check)
        .bool("allow-default", a.allow_default)
        .bool("allow-global", a.allow_global)
        .bool("allow-managed", a.allow_managed ?? (a.copy_from ? undefined : true))
        .opt("comment", a.comment)
        .flag("disabled", a.disabled);
      if (a.copy_from) return addVerifiedRow("/zerotier interface", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to add ZeroTier interface: ${result}`;
      const details = await executeMikrotikCommand(
        `/zerotier interface print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `ZeroTier interface added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "update_zerotier_interface",
    title: "Update ZeroTier Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates a ZeroTier network interface (`/zerotier interface set [find name=...]`). Supports `unset`.",
    inputSchema: {
      instance: z.string().trim().min(1).optional(),
      network: networkId.optional(),

      arp_timeout: wholeSecondTimer("auto").optional(),
      disable_running_check: z.boolean().optional(),

      name: z.string(),
      new_name: interfaceName("Optional new name").optional(),
      allow_default: z.boolean().optional(),
      allow_global: z.boolean().optional(),
      allow_managed: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating ZeroTier interface: name=${a.name}`);
      const base = `/zerotier interface set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt("arp-timeout", a.arp_timeout)
        .bool("disable-running-check", a.disable_running_check)
        .opt("instance", a.instance)
        .opt("network", a.network)
        .bool("allow-default", a.allow_default)
        .bool("allow-global", a.allow_global)
        .bool("allow-managed", a.allow_managed)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update ZeroTier interface: ${result}`;
      const details = await executeMikrotikCommand(
        `/zerotier interface print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `ZeroTier interface '${a.name}' not found.`
        : `ZeroTier interface updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_zerotier_interface",
    title: "Remove ZeroTier Interface",
    annotations: DESTRUCTIVE,
    description: "Leaves and deletes a ZeroTier network interface (`/zerotier interface remove`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing ZeroTier interface: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/zerotier interface print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `ZeroTier interface '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/zerotier interface remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove ZeroTier interface: ${result}`;
      return `ZeroTier interface '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "list_zerotier_controller",
    title: "List ZeroTier Self-Hosted Controller & Members",
    annotations: READ,
    description:
      "Lists self-hosted ZeroTier controller networks and authorized members " +
      "with stable member IDs. Filter members by controller name or row ID.",
    inputSchema: {
      network_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing ZeroTier controller");
      const ctrl = await executeMikrotikCommand("/zerotier controller print detail", ctx);
      const members = await projectedRows(
        new Cmd("/zerotier controller member print"),
        [
          ".id",
          "network",
          "zt-address",
          "name",
          "authorized",
          "disabled",
          "bridge",
          "ip-address",
          "last-seen",
          "lost",
          "comment",
        ],
        ctx,
        a.network_filter ? new Cmd("where").set("network", a.network_filter) : undefined,
      );
      if (looksLikeError(ctrl) || !members)
        return "Error: Could not read the ZeroTier controller and its members.";
      return `ZEROTIER CONTROLLER:\n\n${isEmpty(ctrl) ? "(none)" : ctrl}\n\nMEMBERS:\n\n${members.length ? JSON.stringify(members) : "(none)"}`;
    },
  }),
  defineTool({
    name: "manage_zerotier_member",

    title: "Change one ZeroTier controller member",
    annotations: DANGEROUS,
    description:
      "Authorize or deauthorize a single existing ZeroTier member. Confirm the network ID and the 10-digit ZeroTier node address after checking list_zerotier_controller. May grant or interrupt network access.",
    inputSchema: {
      network: networkId,
      address: nodeAddress,
      authorized: z.boolean(),
      confirm_target: z
        .string()
        .describe("Repeat authorize or revoke, network ID and node address separated by spaces."),
    },
    async handler(a, ctx) {
      const target = `${a.authorized ? "authorize" : "revoke"} ${a.network} ${a.address}`;
      if (a.confirm_target !== target)
        return "Error: Review and confirm the exact authorization change.";
      // Members reference the controller row, not its public network ID.
      const controller = new Cmd("/zerotier controller find where")
        .set("network", a.network.toLowerCase())
        .build();
      const where = new Cmd("where")
        .raw(`network=[${controller}]`)
        .raw("and")
        .raw(memberAddressFilter(a.address))
        .build();
      const find = new Cmd("/zerotier controller member find").raw(where);
      const id = rowId.safeParse(
        (
          await executeMikrotikCommand(new Cmd(":put").raw(`[${find.build()}]`).build(), ctx)
        ).trim(),
      );
      if (!id.success) return "Error: Expected one controller member.";
      const cmd = new Cmd("/zerotier controller member set")
        .set("numbers", id.data)
        .bool("authorized", a.authorized);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: Member authorization change rejected.";
      const post = new Cmd("/zerotier controller member print count-only")
        .raw(where)
        .raw("and")
        .set(".id", id.data)
        .raw("and")
        .bool("authorized", a.authorized);
      if ((await executeMikrotikCommand(post.build(), ctx)).trim() !== "1")
        return "Error: Could not verify member authorization.";
      return "Member authorization verified.";
    },
  }),
  rowOperation({
    name: "manage_zerotier_controller",
    title: "Manage zerotier controller",
    path: "/zerotier controller",
    operation: "manage",
    description:
      "Manage a ZeroTier controller network. Creation requires name and instance. Explicitly review network privacy and routes.",
    fields: {
      copy_from: copySource,
      instance: z.string().trim().min(1).optional(),
      name: z.string().trim().min(1).optional(),
      network: networkId.optional(),
      ip_range: zerotierControllerFields["ip-range"].optional(),
      ip6_range: zerotierControllerFields["ip6-range"].optional(),
      ip6_rfc4193: z.boolean().optional(),
      ip6_6plane: z.boolean().optional(),
      routes: zerotierControllerFields.routes.optional(),
      mtu: zerotierControllerFields.mtu.optional(),
      broadcast: z.boolean().optional(),
      multicast_limit: zerotierControllerFields["multicast-limit"].optional(),
      private: z.boolean().optional(),
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
    },
    required: ["instance", "name"],
    validate: (a, op) => {
      if (a.copy_from && (!a.network || !a.disabled))
        return "Supply a new network ID and disabled=true when copying a controller.";
      if (op === "add" && a.private !== true)
        return "New networks must be private. Review member access before enabling.";
    },
  }),
  rowOperation({
    name: "manage_zerotier_peer_hint",
    title: "Manage zerotier peer hint",
    path: "/zerotier peer hint",
    operation: "manage",
    description:
      "Manage a peer hint with a public identity and address/port list. Private identity material is not accepted.",
    fields: {
      copy_from: copySource,
      ...zerotierHintFields,
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
    },
    required: ["instance", "identity", "addresses"],
    validate: (a) => {
      if (a.copy_from && !a.disabled) return "Stage peer hint copies with disabled=true.";
    },
  }),
];
