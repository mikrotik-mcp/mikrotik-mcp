/** IP Storage & Media Services — `/ip smb`, `/ip tftp`, and `/ip media`. */
import { projectedText } from "./_projected-rows";
import { rowOperation } from "./_row-operation";
import { isRouterOS6, isRouterOS725OrLater } from "../core/routeros-v6";
import { z } from "zod";
import type { ToolContext } from "../core/context";
import { addressInterval } from "../core/address-interval";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { exactServiceNames } from "./_service-reset";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted } from "../core/routeros";

export const tftpClients = z
  .string()
  .refine(
    (value) =>
      value === "" ||
      value
        .split(",")
        .every(
          (item) =>
            !!addressInterval(item, 4) || (!/[-%]/.test(item) && !!addressInterval(item, 6)),
        ),
  )
  .describe(
    "Comma-separated IPv4 addresses, ranges or subnets and IPv6 addresses or prefixes. Empty matches every client.",
  );

export const mediaPath = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((v) => !v.split("/").some((part) => !part || part === ".." || part === "."))
  .describe("Use a nonempty relative directory. An omitted directory can expose all files.");

/** Check the effective client restriction, including any inherited by an edit or copy. */
export async function mediaClientError(
  ctx: ToolContext,
  source: unknown,
  ip: unknown,
  hostname: unknown,
) {
  const hasIp = ip !== undefined && ip !== "0.0.0.0";
  if (hasIp && hostname) return "Choose allowed-ip or allowed-hostname, not both.";
  if (typeof source !== "string") return;
  const check = new Cmd("/ip media print count-only where").set(".id", source).raw("and !dynamic");
  if (hasIp && hostname === undefined) check.raw("and").set("allowed-hostname", "");
  else if (hostname && ip === undefined) check.raw("and").set("allowed-ip", "0.0.0.0");
  else return;
  if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
    return "Check the static share. Clear the inherited hostname with an empty string or the IP with 0.0.0.0.";
}

function validateMedia(a: Record<string, unknown>, op: string, ctx: ToolContext) {
  if (op === "add" && a.copy_from) {
    if (a.disabled === false) return "Stage media copies disabled.";
    a.disabled = true;
  }
  // CHR has no media unset command and rejects !field on set.
  if (Array.isArray(a.unset)) {
    for (const field of a.unset) {
      const key = String(field).replaceAll("-", "_");
      if (a[key] !== undefined)
        return "Cannot set and unset the same media field or clear it twice.";
      a[key] = key === "allowed_ip" ? "0.0.0.0" : "";
    }
    delete a.unset;
  }
  return mediaClientError(ctx, a.id ?? a.copy_from, a.allowed_ip, a.allowed_hostname);
}

const stagedCopy = addSelectors.copy_from.describe(
  "Copy by stable .id. Copies are staged disabled. Review inherited access restrictions before enabling.",
);

export const ipStorageServicesTools: ToolModule = [
  // ── SMB — `/ip smb` ──────────────────────────────────────────────────────
  defineTool({
    name: "get_smb_settings",
    title: "Get IP SMB Server Settings, Shares & Users",
    annotations: READ,
    description:
      "Reads MikroTik SMB file-sharing configuration (`/ip smb print`, `/ip smb shares print detail`, " +
      "selected user fields and stable IDs from `/ip smb users print`).",
    async handler(_a, ctx) {
      ctx.info("Getting /ip smb settings, shares, and users");
      const settings = await executeMikrotikCommand("/ip smb print", ctx);
      const shares = await executeMikrotikCommand("/ip smb shares print detail", ctx);
      const users = await projectedText(
        new Cmd("/ip smb users print as-value"),
        [".id", "name", "read-only", "disabled"],
        ctx,
      );
      return [
        `SMB SETTINGS:\n\n${isEmpty(settings) ? "(none)" : settings}`,
        `SMB SHARES:\n\n${isEmpty(shares) ? "(none)" : shares}`,
        `SMB USERS:\n\n${users === undefined ? "(unavailable)" : users || "(none)"}`,
      ].join("\n\n");
    },
  }),

  defineTool({
    name: "update_smb_settings",
    title: "Update IP SMB Server Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configures global SMB server settings (`/ip smb set`) — enable/disable, domain, interfaces, comment.",
    inputSchema: {
      enabled: z.enum(["yes", "no", "auto"]).optional(),
      domain: z.string().min(1).optional().describe("Workgroup / SMB domain name"),
      interfaces: z.string().min(1).optional().describe("Comma-separated interface names or 'all'"),
      comment: z.string().min(1).optional(),
    },
    async handler(a, ctx) {
      ctx.info("Updating /ip smb settings");
      const error = await exactServiceNames(ctx, "/ip/smb", { interfaces: a.interfaces });
      if (error) return error;
      const cmd = new Cmd("/ip smb set")
        .opt("enabled", a.enabled)
        .opt("domain", a.domain)
        .opt("interfaces", a.interfaces)
        .opt("comment", a.comment)
        .build();
      if (cmd === "/ip smb set") return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update SMB settings: ${result}`;
      const details = await executeMikrotikCommand("/ip smb print", ctx);
      return `SMB settings updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "add_smb_share",
    title: "Add SMB Share",
    annotations: WRITE,
    description:
      "Creates an SMB network share (`/ip smb shares add`) exposing a router disk/directory.",
    inputSchema: {
      copy_from: stagedCopy,
      name: z.string().describe("Share name"),
      directory: z.string().describe("Directory path on router/USB disk, e.g. 'usb1/share'"),
      valid_users: z.string().optional().describe("Comma-separated allowed SMB users"),
      read_only: z.boolean().optional(),
      require_encryption: z.boolean().optional(),
      invalid_users: z.string().trim().min(1).optional(),
      max_sessions: z.number().int().min(0).optional().describe("Legacy SMB shares only"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.copy_from && a.disabled === false) return "Error: Copies must be staged disabled.";
      if (a.max_sessions !== undefined && (await isRouterOS725OrLater(ctx)))
        return "Error: SMB shares do not accept max-sessions on this version.";
      ctx.info(`Adding SMB share: name=${a.name}, dir=${a.directory}`);
      const legacy = await isRouterOS6(ctx);
      if (legacy && a.read_only)
        return "Error: RouterOS 6 enforces read-only access on SMB users, not individual shares.";
      const cmd = new Cmd("/ip smb shares add")
        .set("name", a.name)
        .set("directory", a.directory)
        .opt("valid-users", a.valid_users)
        .opt("invalid-users", a.invalid_users)
        .bool("require-encryption", a.require_encryption)
        .bool("read-only", legacy ? undefined : (a.read_only ?? (a.copy_from ? undefined : false)))
        .opt("max-sessions", a.max_sessions)
        .opt("comment", a.comment)
        .flag("disabled", a.copy_from ? true : a.disabled);
      if (a.copy_from) return addVerifiedRow("/ip smb shares", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to add SMB share: ${result}`;
      const details = await executeMikrotikCommand(
        `/ip smb shares print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `SMB share added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_smb_share",
    title: "Remove SMB Share",
    annotations: DESTRUCTIVE,
    description: "Deletes an SMB share definition (`/ip smb shares remove [find name=...]`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing SMB share: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/ip smb shares print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `SMB share '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/ip smb shares remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove SMB share: ${result}`;
      return `SMB share '${a.name}' removed successfully.`;
    },
  }),

  // ── TFTP — `/ip tftp` ────────────────────────────────────────────────────
  defineTool({
    name: "list_tftp_rules",
    title: "List TFTP Server Rules",
    annotations: READ,
    description: "Lists TFTP server access/mapping rules (`/ip tftp print detail`).",
    async handler(_a, ctx) {
      ctx.info("Listing /ip tftp rules");
      const result = await executeMikrotikCommand("/ip tftp print detail", ctx);
      return isEmpty(result) ? "No TFTP rules configured." : `TFTP RULES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_tftp_rule",
    title: "Add TFTP Server Rule",
    annotations: WRITE,
    description:
      "Adds a TFTP file-serving rule (`/ip tftp add`) for PXE boot or device provisioning.",
    inputSchema: {
      copy_from: stagedCopy,
      place_before: addSelectors.place_before,
      req_filename: z.string().describe("Requested filename regex, e.g. '.*' or 'pxelinux.0'"),
      real_filename: z.string().describe("Actual path on router storage"),
      ip_addresses: tftpClients.optional(),
      allow: z.boolean().optional(),
      read_only: z.boolean().optional(),
      allow_overwrite: z
        .boolean()
        .optional()
        .describe("Allow uploads to replace existing files on a writable rule"),
      allow_rollover: z.boolean().optional(),
      reading_window_size: z.enum(["none", "pipelining"]).optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.copy_from && a.disabled === false) return "Error: Copies must be staged disabled.";
      ctx.info(`Adding TFTP rule: req=${a.req_filename} -> ${a.real_filename}`);
      const cmd = new Cmd("/ip tftp add")
        .set("req-filename", a.req_filename)
        .set("real-filename", a.real_filename)
        .opt("ip-addresses", a.ip_addresses)
        .bool("allow", a.allow ?? (a.copy_from ? undefined : true))
        .bool("read-only", a.read_only ?? (a.copy_from ? undefined : true))
        .bool("allow-overwrite", a.allow_overwrite)
        .bool("allow-rollover", a.allow_rollover)
        .opt("reading-window-size", a.reading_window_size)
        .opt("comment", a.comment)
        .flag("disabled", a.copy_from ? true : a.disabled);
      if (a.copy_from || a.place_before) return addVerifiedRow("/ip tftp", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to add TFTP rule: ${result}`;
      const details = await executeMikrotikCommand("/ip tftp print detail", ctx);
      return `TFTP rule added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_tftp_rule",
    title: "Remove TFTP Server Rule",
    annotations: DESTRUCTIVE,
    description: "Removes a TFTP rule by `.id` (`/ip tftp remove`).",
    inputSchema: { rule_id: z.string().describe("Rule ID from list_tftp_rules, e.g. '*1'") },
    async handler(a, ctx) {
      ctx.info(`Removing TFTP rule: id=${a.rule_id}`);
      const result = await executeMikrotikCommand(`/ip tftp remove ${quoted(a.rule_id)}`, ctx);
      if (looksLikeError(result)) return `Failed to remove TFTP rule: ${result}`;
      return `TFTP rule '${a.rule_id}' removed successfully.`;
    },
  }),

  // ── Media (DLNA) — `/ip media` ───────────────────────────────────────────
  defineTool({
    name: "get_media_settings",
    title: "Get DLNA Media Server Settings & Shares",
    annotations: READ,
    description:
      "Reads DLNA media server settings and shared directories (`/ip media settings print` and `/ip media print`).",
    async handler(_a, ctx) {
      ctx.info("Getting /ip media settings");
      const settings = await executeMikrotikCommand("/ip media settings print", ctx);
      const shares = await executeMikrotikCommand("/ip media print detail", ctx);
      return `MEDIA SETTINGS:\n\n${isEmpty(settings) ? "(none)" : settings}\n\nMEDIA SHARES:\n\n${isEmpty(shares) ? "(none)" : shares}`;
    },
  }),

  defineTool({
    name: "update_media_settings",
    title: "Update DLNA Media Server Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configure DLNA media settings. RouterOS 7.17 supports thumbnails here. Enable or disable individual shares using update_media_share.",
    inputSchema: {
      enabled: z.boolean().optional(),
      interface: z.string().optional(),
      thumbnails: z
        .string()
        .optional()
        .describe("Thumbnail storage path. An empty string clears the setting."),
    },
    async handler(a, ctx) {
      ctx.info("Updating /ip media settings");
      const settings = new Cmd("/ip media settings set");
      if (a.thumbnails !== undefined) settings.set("thumbnails", a.thumbnails);
      const cmd = settings.bool("enabled", a.enabled).opt("interface", a.interface).build();
      if (cmd === "/ip media settings set") return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update media settings: ${result}`;
      const details = await executeMikrotikCommand("/ip media settings print", ctx);
      return `Media settings updated successfully:\n\n${details}`;
    },
  }),
  rowOperation({
    name: "add_media_share",
    title: "Add media share",
    path: "/ip media",
    operation: "add",
    validate: validateMedia,
    staticOnly: true,
    description:
      "Add one DLNA share. Choose one client IP or DHCP host name. Copies start disabled. Review inherited access before enabling",
    fields: {
      copy_from: addSelectors.copy_from,
      path: mediaPath,
      interface: z.string().trim().min(1),
      friendly_name: z.string().trim().min(1).optional(),
      allowed_ip: z.ipv4().optional(),
      allowed_hostname: z.string().trim().optional(),
      disabled: z.boolean().optional(),
    },
  }),
  rowOperation({
    name: "update_media_share",
    title: "Update media share",
    path: "/ip media",
    operation: "set",
    staticOnly: true,
    managedUnset: ["allowed-ip", "allowed-hostname", "friendly-name"],
    validate: validateMedia,
    description:
      "Update one static DLNA share. Use one client IP or DHCP host name. Clear the IP with 0.0.0.0 or the host name with an empty string. The unset list also clears these filters and friendly-name. Clearing both filters allows all clients",
    fields: {
      path: mediaPath.optional(),
      interface: z.string().trim().min(1).optional(),
      friendly_name: z.string().trim().min(1).optional(),
      allowed_ip: z.ipv4().optional(),
      allowed_hostname: z.string().trim().optional(),
      disabled: z.boolean().optional(),
    },
  }),
  rowOperation({
    name: "remove_media_share",
    title: "Remove media share",
    path: "/ip media",
    operation: "remove",
    staticOnly: true,
    description:
      "Remove one DLNA share. Review the directory, local interface and permitted client before confirming",
    fields: {},
  }),
];
