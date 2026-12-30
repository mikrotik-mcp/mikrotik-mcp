import { monitorHelp, monitorOptions, readMonitor, hasMonitorOptions } from "./_monitor";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import {
  managerRate,
  managerQuota,
  managerTime,
  counterInterval,
  counterStart,
  sessionLimit,
  profileLimit,
  profilePrice,
  profileValidity,
} from "../core/user-manager-fields";
import { routerOSVersion } from "../core/routeros-v6";
import { rowId, rowOperation } from "./_row-operation";
import {
  DANGEROUS,
  WRITE_IDEMPOTENT,
  WRITE,
  READ,
  DESTRUCTIVE,
  defineTool,
  withRequires,
} from "../core/registry";
/**
 * RouterOS v7 User Manager — `/user-manager`.
 *
 * The built-in RADIUS server (settings, users, profiles, user-profile
 * assignments, RADIUS clients/routers, limitations and sessions). The
 * `user-manager` package may not be installed; read tools detect that via
 * `commandUnsupported` and return a friendly message instead of a raw error.
 */
import { accountingStatus, portNumber, radiusProtocol, unsetProperties } from "../core/schema";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import type { ToolModule } from "../core/registry";
import {
  whereClause,
  looksLikeError,
  isEmpty,
  commandUnsupported,
  Cmd,
  quoted,
} from "../core/routeros";
import { redactSecrets } from "../utils";
import { editUmRecord, publicUserFields } from "./um-user-profile";
import { provisionUserManagerRouter } from "./user-manager-nas";

const NOT_AVAILABLE = "User Manager is not available on this device (package not installed).";

export const managerDirectory = z
  .string()
  .max(240)
  .regex(/^\/?[\p{L}\p{N}_-][\p{L}\p{N}_. -]*(?:\/[\p{L}\p{N}_-][\p{L}\p{N}_. -]*)*$/u)
  .refine((path) => path.split("/").every((p) => p === p.trim()))
  .describe(
    "Use a local directory such as /user-manager5 or disk1/User Manager. Omit trailing slashes and relative path segments.",
  );

/** A different database can restore different RADIUS and payment settings. Never fetch the credentials. */
export async function inactiveManagerPath(ctx: ToolContext) {
  try {
    const state = JSON.parse(
      await executeMikrotikCommand(
        ':put [:serialize to=json options=json.no-string-conversion value={"path"=[/user-manager database get db-path];"enabled"=[/user-manager get enabled];"payments"=[/user-manager advanced get paypal-allow]}]',
        ctx,
      ),
    );
    if (state?.enabled === false && state.payments === false)
      return managerDirectory.safeParse(state.path).data;
  } catch {
    // Do not infer a stopped service from an absent package or an unreadable database.
  }
}

/** Recheck both services and the active database on the router immediately before changing records. */
export function guardManagerDatabase(current: string, command: string, extra = "") {
  return `:if (([/user-manager get enabled]=false) and ([/user-manager advanced get paypal-allow]=false) and ([/user-manager database get db-path]=${quoted(current)})${extra}) do={ ${command} } else={ :put "changed" }`;
}

const accountingId = z
  .string()
  .min(1)
  .describe("Exact acct-session-id as text, including leading zeros.");
const characterSets = z
  .array(z.enum(["uppercase", "lowercase", "numbers"]))
  .min(1)
  .max(3)
  .refine((v) => new Set(v).size === v.length);
const templateFile = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}\.(?:[hH][tT][mM][lL]?|[xX][mM][lL]|[cC][sS][vV])$/);
const reportColumns = z
  .array(
    z.enum([
      "username",
      "session-start",
      "session-end",
      "user-ip",
      "calling-station-id",
      "uptime",
      "download",
      "upload",
      "acct-session-id",
      "nas-ip-address",
      "nas-port-type",
      "nas-port-id",
      "terminate-cause",
      "nas-identifier",
    ]),
  )
  .min(1)
  .max(14)
  .refine((v) => new Set(v).size === v.length);
// RouterOS does not accept .id in the User Manager proplist.
const limitationInputs = {
  rate_limit_rx: managerRate.optional().describe("User upload in bits per second, e.g. 10M"),
  rate_limit_tx: managerRate.optional().describe("User download in bits per second, e.g. 10M"),
  rate_limit_min_rx: managerRate.optional().describe("Guaranteed upload rate"),
  rate_limit_min_tx: managerRate.optional().describe("Guaranteed download rate"),
  rate_limit_burst_rx: managerRate.optional().describe("Upload burst rate"),
  rate_limit_burst_tx: managerRate.optional().describe("Download burst rate"),
  rate_limit_burst_threshold_rx: managerRate.optional().describe("Upload burst threshold"),
  rate_limit_burst_threshold_tx: managerRate.optional().describe("Download burst threshold"),
  rate_limit_burst_time_rx: managerTime.optional().describe("Upload burst time in whole seconds"),
  rate_limit_burst_time_tx: managerTime.optional().describe("Download burst time in whole seconds"),
  rate_limit_priority: z
    .int()
    .min(0)
    .max(8)
    .optional()
    .describe("Queue priority 1..8 or 0 for the default"),
  download_limit: managerQuota.optional().describe("Download cap in bytes, e.g. 5G"),
  upload_limit: managerQuota.optional().describe("Upload cap in bytes, e.g. 5G"),
  transfer_limit: managerQuota.optional().describe("Total transfer cap in bytes, e.g. 10G"),
  uptime_limit: managerTime.optional().describe("Uptime cap in whole seconds, e.g. 1d"),
  reset_counters_interval: counterInterval.optional(),
  reset_counters_start_time: counterStart.optional(),
};

const userManagerToolsDefs: ToolModule = [
  // ── SETTINGS `/user-manager` ──────────────────────────────────────────────
  defineTool({
    name: "get_user_manager_settings",
    title: "Get User Manager Global Settings",
    annotations: READ,
    description:
      "Reads the global User Manager daemon configuration (`/user-manager print`) — the top-level" +
      " `enabled` flag, TLS certificate, and whether the profile/payment subsystem is active" +
      " (`use-profiles`). Use this to inspect whether the built-in RADIUS server is running before" +
      " calling any other user-manager tools. Returns the current settings block, or a NOT_AVAILABLE" +
      " message if the user-manager package is not installed on the device.",
    async handler(_a, ctx) {
      ctx.info("Getting User Manager settings");
      const result = await executeMikrotikCommand("/user-manager print", ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      return isEmpty(result)
        ? "No User Manager settings found."
        : `USER MANAGER SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_user_manager_settings",
    title: "Set User Manager Global Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates the global User Manager daemon configuration (`/user-manager set`) — toggle the" +
      " built-in RADIUS server on/off (`enabled`), set the TLS certificate, or enable the" +
      " profile/payment subsystem (`use_profiles`). Applies changes idempotently to the single" +
      " global settings entry; returns the full updated settings after applying. For per-user" +
      " changes use update_user_manager_user; for profile creation use add_user_manager_profile.",
    inputSchema: {
      require_message_auth: z.enum(["no", "yes-access-request"]).optional(),

      enabled: z.boolean().optional().describe("Enable or disable the User Manager server"),
      certificate: z.string().optional().describe("TLS certificate name for RADIUS over TLS"),
      radsec_certificate: z
        .string()
        .optional()
        .describe("Certificate name for RadSec (RADIUS over TLS)"),
      accounting_port: portNumber().optional().describe("UDP port for RADIUS accounting"),
      authentication_port: portNumber().optional().describe("UDP port for RADIUS authentication"),
      use_profiles: z.boolean().optional().describe("Enable the profile/payment subsystem"),
    },
    async handler(a, ctx) {
      ctx.info("Updating User Manager settings");
      const cmd = new Cmd("/user-manager set")
        .bool("enabled", a.enabled)
        .opt("certificate", a.certificate)
        .opt("radsec-certificate", a.radsec_certificate)
        .opt("accounting-port", a.accounting_port)
        .opt("authentication-port", a.authentication_port)
        .opt("require-message-auth", a.require_message_auth)
        .bool("use-profiles", a.use_profiles)
        .build();
      if (cmd === "/user-manager set") return "No updates specified.";

      const result = await executeMikrotikCommand(cmd, ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Failed to update User Manager settings: ${result}`;

      const details = await executeMikrotikCommand("/user-manager print", ctx);
      return `User Manager settings updated successfully:\n\n${details}`;
    },
  }),

  // ── USERS `/user-manager user` ────────────────────────────────────────────
  defineTool({
    name: "list_user_manager_user_groups",
    title: "List User Manager Authentication Groups",
    annotations: READ,
    description:
      "Read User Manager group names and the allowed RADIUS authentication methods and offered EAP methods (such as PAP, CHAP and EAP) from /user-manager user group. Optionally select one exact group name.",
    inputSchema: { name: z.string().min(1).optional() },
    async handler(a, ctx) {
      const cmd = new Cmd(
        "/user-manager user group print proplist=name,allowed-auth-methods,offered-eap-methods,outer-auths,inner-auths",
      );
      if (a.name) cmd.raw("where").set("name", a.name);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return { isError: true, text: NOT_AVAILABLE };
      if (looksLikeError(result))
        return { isError: true, text: "Could not read the User Manager authentication groups." };
      return isEmpty(result) ? "No matching User Manager groups." : result;
    },
  }),

  defineTool({
    name: "add_user_manager_user",
    title: "Add User Manager RADIUS User",
    annotations: WRITE,
    description:
      "Creates a new user in the User Manager RADIUS database (`/user-manager user add`) — for" +
      " hotspot, PPP, or 802.1X authentication managed by the built-in RADIUS server. Not for" +
      " local router login accounts; for those use add_user. Supply `name` and `password`;" +
      " optionally set `group`, `shared_users` (max simultaneous sessions), and custom RADIUS" +
      " `attributes`. Returns the created user's detail with secrets redacted.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: z.string().describe("Login name for the user"),
      password: z.string().describe("Login password for the user"),
      group: z.string().optional(),
      shared_users: sessionLimit.optional(),
      attributes: z.string().optional().describe("Custom RADIUS attributes"),
      caller_id: z.string().optional().describe("Caller ID the user is restricted to (e.g. MAC)"),
      otp_secret: z
        .string()
        .optional()
        .describe("Base32 OTP shared secret. Supply a new secret when copying an OTP user."),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding User Manager user: name=${a.name}`);
      const cmd = new Cmd("/user-manager user add")
        .set("name", a.name)
        .set("password", a.password)
        .opt("group", a.group)
        .opt("shared-users", a.shared_users)
        .opt("attributes", a.attributes)
        .opt("caller-id", a.caller_id)
        .opt("otp-secret", a.otp_secret)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) {
        if (!a.password || a.otp_secret === "") return "Error: Copy credentials cannot be empty.";
        try {
          if (a.otp_secret === undefined) {
            const read = new Cmd("/user-manager user get")
              .set("number", a.copy_from)
              .set("value-name", "otp-secret");
            if (
              (await executeMikrotikCommand(`:put ([:len [${read.build()}]] = 0)`, ctx)).trim() !==
              "true"
            )
              return "Error: Supply a new OTP secret when copying an OTP user.";
            cmd.set("otp-secret", "");
          }
          return await addVerifiedRow("/user-manager user", cmd, ctx, a);
        } catch {
          return "Error: Could not verify the User Manager copy. Inspect the table before retrying.";
        }
      }

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result))
        return `Failed to add User Manager user: ${redactSecrets(result)}`;

      const details = await executeMikrotikCommand(
        `/user-manager user print detail proplist=${publicUserFields} where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `User Manager user created successfully:\n\n${redactSecrets(details)}`
        : "User Manager user creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_user_manager_users",
    title: "List User Manager RADIUS Users",
    annotations: READ,
    description:
      "Returns all users in the User Manager RADIUS database (`/user-manager user print`) — the" +
      " accounts that authenticate against the built-in RADIUS server for hotspot, PPP, or 802.1X." +
      " Optionally filter by partial `name_filter`. Not for local router login accounts; for those" +
      " use list_users. Returns user list with secrets redacted; for full" +
      " single-user detail use get_user_manager_user.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing User Manager users");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/user-manager user print detail proplist=${publicUserFields}${whereClause(filters)}`,
        ctx,
      );
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      return isEmpty(result)
        ? "No User Manager users found matching the criteria."
        : `USER MANAGER USERS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_user_manager_user",
    title: "Get User Manager RADIUS User Detail",
    annotations: READ,
    description:
      "Returns full detail for a single User Manager RADIUS user" +
      " (`/user-manager user print detail where name=`) — all fields including group," +
      " shared-users limit, RADIUS attributes, and status, with secrets redacted. Use when you" +
      " need the complete record for one user by exact name. To browse all users use" +
      " list_user_manager_users; to modify the record use update_user_manager_user." +
      " Set exists_only to verify presence or removal without fetching account data.",
    inputSchema: {
      name: z.string(),
      exists_only: z.boolean().optional().describe("Return only whether this exact user exists"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting User Manager user details: name=${a.name}`);
      if (a.exists_only) {
        const cmd = new Cmd("/user-manager user print count-only where").set("name", a.name);
        const count = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
        if (commandUnsupported(count)) return { isError: true, text: NOT_AVAILABLE };
        if (count === "1") return "User exists.";
        if (count === "0") return "User does not exist.";
        return {
          isError: true,
          text: "Unable to verify a single User Manager account by that name.",
        };
      }
      const result = await executeMikrotikCommand(
        `/user-manager user print detail proplist=${publicUserFields} where name=${quoted(a.name)}`,
        ctx,
      );
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      return isEmpty(result)
        ? `User Manager user '${a.name}' not found.`
        : `USER MANAGER USER DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_user_manager_user",
    title: "Update User Manager RADIUS User",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing User Manager RADIUS user (`/user-manager user set` by stable ID after an exact name lookup)" +
      " — change name, password, group, shared-users limit, RADIUS attributes, comment, or" +
      " enabled/disabled state. Locate the user by its current `name` (from" +
      " list_user_manager_users or get_user_manager_user). Returns the updated record with" +
      " secrets redacted. To permanently delete the user use remove_user_manager_user.",
    inputSchema: {
      unset: unsetProperties,
      name: z.string().describe("Current name of the user to update"),
      new_name: z.string().optional(),
      password: z.string().optional(),
      group: z.string().optional(),
      shared_users: sessionLimit.optional(),
      attributes: z.string().optional(),
      caller_id: z.string().optional().describe("Caller ID the user is restricted to (e.g. MAC)"),
      otp_secret: z.string().optional().describe("Base32 OTP shared secret for two-factor auth"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Updating User Manager user: name=${a.name}`);
      const cmd = new Cmd("")
        .opt("name", a.new_name)
        .opt("password", a.password)
        .opt("group", a.group)
        .opt("shared-users", a.shared_users)
        .opt("attributes", a.attributes)
        .opt("caller-id", a.caller_id)
        .opt("otp-secret", a.otp_secret)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset);
      if (!cmd.build().trim()) return "No updates specified.";
      const details = await editUmRecord(
        ctx,
        "user",
        a.name,
        a.new_name ?? a.name,
        cmd,
        a.shared_users,
      );
      if (details === null) return NOT_AVAILABLE;
      if (!details)
        return "Error: User Manager user update unconfirmed. Verify the name and current settings before retrying.";
      return `User Manager user updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "remove_user_manager_user",
    title: "Remove User Manager RADIUS User",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a User Manager RADIUS user (`/user-manager user remove [find name=...]`)" +
      " — verifies the user exists via count-only check first, then removes them. Does NOT" +
      " automatically remove the user's profile assignments; check list_user_manager_user_profiles" +
      " first. To disable without deleting use update_user_manager_user with `disabled=true`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing User Manager user: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/user-manager user print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (commandUnsupported(count)) return NOT_AVAILABLE;
      if (count.trim() === "0") return `User Manager user '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/user-manager user remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove User Manager user: ${result}`;
      return `User Manager user '${a.name}' removed successfully.`;
    },
  }),

  // ── PROFILES `/user-manager profile` ──────────────────────────────────────
  defineTool({
    name: "add_user_manager_profile",
    title: "Add User Manager Service Profile",
    annotations: WRITE,
    description:
      "Creates a new User Manager service/billing profile (`/user-manager profile add`) — a named" +
      " plan template that defines validity period (e.g. '30d'), price, and session override" +
      " limits (`starts_when`, `override_shared_users`) that can be assigned to users. Profiles are" +
      " templates only; to link a profile to a specific user use assign_user_manager_profile. For" +
      " rate/quota constraints attach a limitation (add_user_manager_limitation). Returns the" +
      " created profile's detail.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: z.string().describe("Profile name"),
      name_for_users: z
        .string()
        .optional()
        .describe("Display name shown to users. On copies this defaults to the new profile name."),
      validity: profileValidity
        .optional()
        .describe(
          `${profileValidity.description} Defaults to unlimited. Copies inherit the source validity.`,
        ),
      price: profilePrice.optional(),
      starts_when: z.enum(["assigned", "first-auth"]).optional(),
      override_shared_users: profileLimit.optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding User Manager profile: name=${a.name}`);
      const cmd = new Cmd("/user-manager profile add")
        .set("name", a.name)
        .opt("name-for-users", a.name_for_users ?? (a.copy_from ? a.name : undefined))
        .opt("validity", a.validity ?? (a.copy_from ? undefined : "unlimited"))
        .opt("price", a.price)
        .opt("starts-when", a.starts_when)
        .opt("override-shared-users", a.override_shared_users)
        .opt("comment", a.comment);
      if (a.copy_from) return addVerifiedRow("/user-manager profile", cmd, ctx, a);

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Failed to add User Manager profile: ${result}`;

      const details = await executeMikrotikCommand(
        `/user-manager profile print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `User Manager profile created successfully:\n\n${details}`
        : "User Manager profile creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_user_manager_profiles",
    title: "List User Manager Service Profiles",
    annotations: READ,
    description:
      "Returns all User Manager service/billing profile templates (`/user-manager profile print`)" +
      " — the named plans defining validity, price, and session limits. Optionally filter by" +
      " partial `name_filter`. Not the same as user-profile assignments; to see which profiles" +
      " are linked to which users use list_user_manager_user_profiles. Returns profile list.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing User Manager profiles");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/user-manager profile print${whereClause(filters)}`,
        ctx,
      );
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      return isEmpty(result)
        ? "No User Manager profiles found matching the criteria."
        : `USER MANAGER PROFILES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "remove_user_manager_profile",
    title: "Remove User Manager Service Profile",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a User Manager service/billing profile" +
      " (`/user-manager profile remove [find name=...]`) — verifies existence via count-only check" +
      " first, then removes the plan template. Does NOT automatically remove existing user-profile" +
      " assignments that reference this profile; check list_user_manager_user_profiles before" +
      " removing to avoid orphaned assignments. For creating a profile use add_user_manager_profile.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing User Manager profile: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/user-manager profile print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (commandUnsupported(count)) return NOT_AVAILABLE;
      if (count.trim() === "0") return `User Manager profile '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/user-manager profile remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove User Manager profile: ${result}`;
      return `User Manager profile '${a.name}' removed successfully.`;
    },
  }),

  // ── USER-PROFILE ASSIGNMENT `/user-manager user-profile` ──────────────────
  defineTool({
    name: "assign_user_manager_profile",
    title: "Assign Service Profile to User Manager User",
    annotations: WRITE,
    description:
      "Creates a user-profile assignment in User Manager (`/user-manager user-profile add`) —" +
      " links an existing service profile plan to a specific user so the user inherits the plan's" +
      " limits (rate, transfer, validity). Both `user` and `profile` must already exist; to create" +
      " a user use add_user_manager_user; to create a profile use add_user_manager_profile. To view" +
      " existing assignments use list_user_manager_user_profiles.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      user: z.string().describe("User to assign the profile to"),
      profile: z.string().describe("Profile to assign"),
    },
    async handler(a, ctx) {
      ctx.info(`Assigning profile '${a.profile}' to user '${a.user}'`);
      const cmd = new Cmd("/user-manager user-profile add")
        .set("user", a.user)
        .set("profile", a.profile);
      if (a.copy_from) return addVerifiedRow("/user-manager user-profile", cmd, ctx, a);

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Failed to assign profile: ${result}`;
      return `Assigned profile '${a.profile}' to user '${a.user}'.\n\n${result}`;
    },
  }),

  defineTool({
    name: "unassign_user_manager_profile",
    title: "Unassign one User Manager profile",
    annotations: DESTRUCTIVE,
    description:
      "Remove one exact user-profile assignment by stable ID after verifying user and profile. Preserve other assignments and the shared profile. Inspect list_user_manager_sessions with exact_user before and after cleanup.",
    inputSchema: {
      id: z.string().regex(/^\*[\da-fA-F]+$/),
      user: z.string().min(1),
      profile: z.string().min(1),
    },
    async handler(a, ctx) {
      const selector = new Cmd("/user-manager user-profile find where")
        .set(".id", a.id)
        .set("user", a.user)
        .set("profile", a.profile)
        .build();
      const count = new Cmd("/user-manager user-profile print count-only where")
        .set(".id", a.id)
        .build();
      const before = (await executeMikrotikCommand(count, ctx)).trim();
      if (commandUnsupported(before)) return NOT_AVAILABLE;
      if (before === "0") return "Assignment already absent. Nothing removed.";
      if (before !== "1")
        return { isError: true, text: "Cannot verify a single assignment. Nothing removed." };
      const out = await executeMikrotikCommand(
        `:do { :local ids [${selector}]; :if ([:len $ids]=1) do={/user-manager user-profile remove [:pick $ids 0]; :put "removed"} else={:put "changed"} }`,
        ctx,
      );
      if (out.trim() === "changed") return "Assignment changed or missing. Nothing removed.";
      if (out.trim() !== "removed" || (await executeMikrotikCommand(count, ctx)).trim() !== "0")
        return {
          isError: true,
          text: "Removal not verified. Inspect assignments before retrying.",
        };
      return `Assignment ${a.id} removed. Shared profile retained.`;
    },
  }),
  defineTool({
    name: "list_user_manager_user_profiles",
    title: "List User Manager User-Profile Assignments",
    annotations: READ,
    description:
      "Returns all User Manager user-to-profile assignment records" +
      " (`/user-manager user-profile print`) — shows which service profile plan is linked to each" +
      " user. Optionally filter by partial `user_filter`. Not the same as listing profile" +
      " definitions; for the plan templates themselves use list_user_manager_profiles. To create an" +
      " assignment use assign_user_manager_profile.",
    inputSchema: {
      user_filter: z.string().optional().describe("Partial user match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing User Manager user-profiles");
      const filters: string[] = [];
      if (a.user_filter) filters.push(`user~${quoted(a.user_filter)}`);

      const result = await executeMikrotikCommand(
        `:foreach row in=[/user-manager user-profile print as-value${whereClause(filters)}] do={:put $row}`,
        ctx,
      );
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      return isEmpty(result)
        ? "No User Manager user-profiles found matching the criteria."
        : `USER MANAGER USER-PROFILES:\n\n${result}`;
    },
  }),

  // ── ROUTERS (RADIUS clients / NAS) `/user-manager router` ─────────────────
  provisionUserManagerRouter,
  defineTool({
    name: "add_user_manager_router",
    title: "Add User Manager RADIUS Client (Router/NAS)",
    annotations: WRITE,
    description:
      "Registers a new RADIUS client (router or NAS device) in User Manager" +
      " (`/user-manager router add`) — the network device that forwards authentication requests to" +
      " this built-in RADIUS server. Requires a friendly `name`, the client's IP `address`, and a" +
      " `shared_secret`; optionally set the CoA port. Not related to IP routing; for routing table" +
      " entries use add_route. Returns the created entry with secrets redacted.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: z.string().describe("Friendly name for the RADIUS client"),
      address: z.string().describe("IP address of the RADIUS client"),
      shared_secret: z.string().describe("Shared secret for the RADIUS client"),
      coa_port: portNumber().optional().describe("Change-of-Authorization port"),
      protocol: radiusProtocol.optional().describe("RADIUS transport protocol for this client"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding User Manager router: name=${a.name}, address=${a.address}`);
      const cmd = new Cmd("/user-manager router add")
        .set("name", a.name)
        .set("address", a.address)
        .set("shared-secret", a.shared_secret)
        .opt("coa-port", a.coa_port)
        .opt("protocol", a.protocol)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) {
        if (!a.shared_secret) return "Error: Copy credentials cannot be empty.";
        try {
          return await addVerifiedRow("/user-manager router", cmd, ctx, a);
        } catch {
          return "Error: Could not verify the User Manager copy. Inspect the table before retrying.";
        }
      }

      const result = await executeMikrotikCommand(cmd.build(), ctx).catch(() => undefined);
      if (result === undefined)
        return "Failed to add User Manager router. Check the router before retrying.";
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return "Failed to add User Manager router.";

      const details = await executeMikrotikCommand(
        `/user-manager router print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `User Manager router created successfully:\n\n${redactSecrets(details)}`
        : "User Manager router creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_user_manager_routers",
    title: "List User Manager RADIUS Clients (Routers/NAS)",
    annotations: READ,
    description:
      "Returns all RADIUS clients (routers/NAS devices) registered in User Manager" +
      " (`/user-manager router print`) — the devices authorized to forward authentication requests" +
      " to this built-in RADIUS server. Filter by partial `name_filter`, exact name or exact source address. Not related to" +
      " IP routing; for routing table entries use list_routes. Returns entries with secrets redacted.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
      name: z.string().min(1).optional().describe("Exact NAS name"),
      address: z.union([z.ipv4(), z.ipv6()]).optional().describe("Exact NAS source IP address"),
    },
    async handler(a, ctx) {
      ctx.info("Listing User Manager routers");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.name) filters.push(`name=${quoted(a.name)}`);
      if (a.address) filters.push(`address=${quoted(a.address)}`);

      const version = await routerOSVersion(ctx.device);
      const fields =
        version?.major === 7 && version.minor <= 17
          ? "name,address,coa-port,disabled,comment"
          : "name,address,protocol,coa-port,disabled,comment";
      const result = await executeMikrotikCommand(
        `/user-manager router print proplist=${fields}${whereClause(filters)}`,
        ctx,
      );
      if (commandUnsupported(result)) return { isError: true, text: NOT_AVAILABLE };
      if (looksLikeError(result))
        return { isError: true, text: "Could not read the User Manager routers." };
      return isEmpty(result)
        ? "No User Manager routers found matching the criteria."
        : `USER MANAGER ROUTERS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "monitor_user_manager_router",
    title: "Monitor User Manager NAS Request Counters",
    annotations: READ,
    description: `Read Access-Request, authentication failure, accounting, CoA and disconnect counters for an exact User Manager NAS (router) name using /user-manager router monitor.${
      monitorHelp
    }`,
    inputSchema: { ...monitorOptions, name: z.string().min(1) },
    async handler(a, ctx) {
      if (hasMonitorOptions(a)) return readMonitor("/user-manager/router", a, ctx);
      const lookup = new Cmd("/user-manager router find where").set("name", a.name);
      const id = (await executeMikrotikCommand(`:put [${lookup.build()}]`, ctx)).trim();
      if (commandUnsupported(id)) return { isError: true, text: NOT_AVAILABLE };
      if (!/^\*[\da-f]+$/i.test(id))
        return { isError: true, text: "Could not resolve one User Manager router by that name." };
      const sample = await executeMikrotikCommand(
        new Cmd("/user-manager router monitor").raw(id).raw("once").build(),
        ctx,
      );
      if (!/\baccess-requests\s*[:=]\s*\d+/i.test(sample) || looksLikeError(sample)) {
        return { isError: true, text: "Could not read the NAS request counters." };
      }
      return sample;
    },
  }),

  defineTool({
    name: "remove_user_manager_router",
    title: "Remove User Manager RADIUS Client (Router/NAS)",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes a RADIUS client (router/NAS) from User Manager" +
      " (`/user-manager router remove [find name=...]`) — verifies existence via count-only check" +
      " first, then deletes the entry. The device will no longer be able to forward authentication" +
      " requests to this RADIUS server after removal. Not related to IP routing; for routing table" +
      " management use remove_route.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing User Manager router: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/user-manager router print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (commandUnsupported(count)) return NOT_AVAILABLE;
      if (count.trim() === "0") return `User Manager router '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/user-manager router remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove User Manager router: ${result}`;
      return `User Manager router '${a.name}' removed successfully.`;
    },
  }),

  // ── LIMITATIONS `/user-manager limitation` ────────────────────────────────
  defineTool({
    name: "add_user_manager_limitation",
    title: "Add User Manager Limitation Template",
    annotations: WRITE,
    description:
      "Creates a new User Manager limitation template (`/user-manager limitation add`) — a reusable" +
      " named set of rate and quota constraints: upload rate (`rate_limit_rx`, e.g. '10M')," +
      " download rate (`rate_limit_tx`), total transfer cap (`transfer_limit`, e.g. '10G'), and" +
      " uptime cap (`uptime_limit`, e.g. '1d'). Limitations are templates attached to profiles, not" +
      " users directly; for service plan templates use add_user_manager_profile. Returns the created" +
      " limitation's detail.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: z.string().describe("Limitation name"),
      ...limitationInputs,
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding User Manager limitation: name=${a.name}`);
      const cmd = new Cmd("/user-manager limitation add")
        .set("name", a.name)
        .opt("rate-limit-rx", a.rate_limit_rx)
        .opt("rate-limit-tx", a.rate_limit_tx)
        .opt("rate-limit-min-rx", a.rate_limit_min_rx)
        .opt("rate-limit-min-tx", a.rate_limit_min_tx)
        .opt("rate-limit-burst-rx", a.rate_limit_burst_rx)
        .opt("rate-limit-burst-tx", a.rate_limit_burst_tx)
        .opt("rate-limit-burst-threshold-rx", a.rate_limit_burst_threshold_rx)
        .opt("rate-limit-burst-threshold-tx", a.rate_limit_burst_threshold_tx)
        .opt("rate-limit-burst-time-rx", a.rate_limit_burst_time_rx)
        .opt("rate-limit-burst-time-tx", a.rate_limit_burst_time_tx)
        .opt("rate-limit-priority", a.rate_limit_priority)
        .opt("download-limit", a.download_limit)
        .opt("upload-limit", a.upload_limit)
        .opt("transfer-limit", a.transfer_limit)
        .opt("uptime-limit", a.uptime_limit)
        .opt("reset-counters-interval", a.reset_counters_interval)
        .opt("reset-counters-start-time", a.reset_counters_start_time)
        .opt("comment", a.comment);
      if (a.copy_from) return addVerifiedRow("/user-manager limitation", cmd, ctx, a);

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Failed to add User Manager limitation: ${result}`;

      const details = await executeMikrotikCommand(
        `/user-manager limitation print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `User Manager limitation created successfully:\n\n${details}`
        : "User Manager limitation creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_user_manager_limitations",
    title: "List User Manager Limitation Templates",
    annotations: READ,
    description:
      "Returns all User Manager limitation templates (`/user-manager limitation print`) — the named" +
      " rate/quota constraint definitions (rate-limit-rx/tx, transfer-limit, uptime-limit) that can" +
      " be attached to service profiles. Optionally filter by partial `name_filter`. Limitations are" +
      " distinct from profile plan templates; for those use list_user_manager_profiles.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing User Manager limitations");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/user-manager limitation print${whereClause(filters)}`,
        ctx,
      );
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      return isEmpty(result)
        ? "No User Manager limitations found matching the criteria."
        : `USER MANAGER LIMITATIONS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "remove_user_manager_limitation",
    title: "Remove User Manager Limitation Template",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a User Manager limitation template" +
      " (`/user-manager limitation remove [find name=...]`) — verifies existence via count-only" +
      " check first, then removes the constraint definition. Does NOT check whether the limitation" +
      " is still referenced by any profiles; verify with list_user_manager_profiles before removing" +
      " to avoid orphaned references. For listing limitations use list_user_manager_limitations.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing User Manager limitation: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/user-manager limitation print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (commandUnsupported(count)) return NOT_AVAILABLE;
      if (count.trim() === "0") return `User Manager limitation '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/user-manager limitation remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove User Manager limitation: ${result}`;
      return `User Manager limitation '${a.name}' removed successfully.`;
    },
  }),

  // ── SESSIONS `/user-manager session` ──────────────────────────────────────
  defineTool({
    name: "list_user_manager_sessions",
    title: "List User Manager Accounting Sessions",
    annotations: READ,
    description:
      "Returns User Manager RADIUS accounting session records (`/user-manager session print`) — the" +
      " log of authentication and accounting events for users connecting through registered RADIUS" +
      " clients. Optionally filter by user_filter, exact_user, acct_session_id or one received status. Use show_ids for stable row IDs and ended_only for completed records. Restrict to active sessions" +
      " with `active_only=true`. Returns session data including bytes transferred, uptime, and" +
      " status. For the user accounts themselves use list_user_manager_users; for registered RADIUS" +
      " clients use list_user_manager_routers.",
    inputSchema: {
      user_filter: z.string().optional().describe("Partial user match"),
      exact_user: z
        .string()
        .min(1)
        .optional()
        .describe("Exact account for before/after session checks, without regex matching"),
      acct_session_id: accountingId.optional(),
      status_filter: accountingStatus
        .optional()
        .describe("Require this accounting status among the received messages."),
      ended_only: z.boolean().default(false).describe("Only inactive sessions with an end time."),
      show_ids: z
        .boolean()
        .default(false)
        .describe("Show stable .id values instead of console row numbers."),
      active_only: z.boolean().default(false).describe("Only show currently active sessions"),
    },
    async handler(a, ctx) {
      ctx.info("Listing User Manager sessions");
      const filters: string[] = [];
      if (a.user_filter) filters.push(`user~${quoted(a.user_filter)}`);
      if (a.exact_user) filters.push(`user=${quoted(a.exact_user)}`);
      if (a.active_only && a.ended_only) return "Error: Choose either active_only or ended_only.";
      if (a.acct_session_id) filters.push(`acct-session-id=${quoted(a.acct_session_id)}`);
      if (a.status_filter) filters.push(`(${quoted(a.status_filter)} in status)`);
      if (a.active_only) filters.push("active=yes");
      if (a.ended_only) filters.push("!active and ended");

      const result = await executeMikrotikCommand(
        new Cmd("/user-manager session print")
          .raw(a.show_ids ? "show-ids" : "")
          .raw(filters.length ? `where ${filters.join(" and ")}` : "")
          .build(),
        ctx,
      );
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      return isEmpty(result)
        ? "No User Manager sessions found matching the criteria."
        : `USER MANAGER SESSIONS:\n\n${result}`;
    },
  }),
  defineTool({
    name: "copy_user_manager_session",
    title: "Copy a Closed User Manager Accounting Record",
    annotations: DANGEROUS,
    description:
      "Duplicate one ended /user-manager session record with add copy-from. This also duplicates usage counters and can inflate accounting reports. Use only for an intentional historical duplicate. It does not reconnect a user. Inspect list_user_manager_sessions with show_ids first. A matching active or duplicate record blocks the copy.",
    inputSchema: {
      copy_from: rowId,
      expected_user: z.string().min(1).describe("Exact user on the source record."),
      expected_acct_session_id: accountingId,
      confirm_duplicate_accounting: z
        .boolean()
        .describe("Confirm that duplicate usage may be counted in reports."),
    },
    async handler(a, ctx) {
      if (!a.confirm_duplicate_accounting)
        return "Error: Confirm duplication of the accounting record and its usage counters.";
      const path = "/user-manager session";
      const identity = `user=${quoted(a.expected_user)} and acct-session-id=${quoted(a.expected_acct_session_id)}`;
      const matches = new Cmd(`${path} find where`).raw(identity).build();
      const ended = (id: string) =>
        new Cmd(`${path} find where`)
          .set(".id", id)
          .raw(`and !active and ended and ${identity}`)
          .build();
      const add = new Cmd(`${path} add`).set("copy-from", a.copy_from).build();
      // Keep the stale-row and duplicate checks on the router with the write.
      const cmd = `:if (([:len [${matches}]]=1) and ([:len [${ended(a.copy_from)}]]=1)) do={:put [${add}]} else={:put "changed"}`;
      const result = (await executeMikrotikCommand(cmd, ctx).catch(() => "")).trim();
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (result === "changed")
        return "Error: No copy made. Expected one matching ended session with no duplicates.";
      const unverified =
        "Error: Copy unconfirmed. Inspect list_user_manager_sessions with show_ids before retrying.";
      if (!rowId.safeParse(result).success || result.toUpperCase() === a.copy_from.toUpperCase())
        return unverified;
      const verified = await executeMikrotikCommand(
        `:put (([:len [${matches}]]=2) and ([:len [${ended(a.copy_from)}]]=1) and ([:len [${ended(result)}]]=1))`,
        ctx,
      ).catch(() => "");
      return verified.trim() === "true"
        ? `Copied and verified ended accounting record ${a.copy_from} as ${result}. Reports may count its usage twice.`
        : unverified;
    },
  }),
  defineTool({
    name: "list_user_manager_profile_limitations",
    title: "List User Manager Profile Limitations",
    annotations: READ,
    description:
      "List /user-manager profile-limitation links between service profiles and quota or rate limitations. Shows schedules and stable IDs. Filter by exact profile or limitation name.",
    inputSchema: {
      profile: z.string().min(1).optional(),
      limitation: z.string().min(1).optional(),
    },
    async handler(a, ctx) {
      const cmd = new Cmd("/user-manager profile-limitation print detail show-ids");
      if (a.profile || a.limitation)
        cmd
          .raw("where")
          .opt("profile", a.profile)
          .raw(a.profile && a.limitation ? "and" : undefined)
          .opt("limitation", a.limitation);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return "Error: Failed to list profile limitations.";
      return isEmpty(result) ? "No matching profile limitations." : redactSecrets(result);
    },
  }),
  defineTool({
    name: "add_user_manager_profile_limitation",
    title: "Link a User Manager Limitation to a Profile",
    annotations: WRITE,
    description:
      "Link an existing profile and limitation in /user-manager profile-limitation with an optional time window and weekdays. Omit them for the full schedule on new links or to inherit the source schedule on copies. Refuses an existing pair, including a scheduled one. Inspect list_user_manager_profile_limitations first. This can change subscribers' service.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      from_time: managerTime.optional(),
      till_time: managerTime.optional(),
      weekdays: z
        .string()
        .regex(
          /^(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:,(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday))*$/,
        )
        .optional(),

      profile: z.string().trim().min(1),
      limitation: z.string().trim().min(1),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      const check = new Cmd("/user-manager profile-limitation print count-only where")
        .set("profile", a.profile)
        .raw("and")
        .set("limitation", a.limitation)
        .build();
      const existing = await executeMikrotikCommand(check, ctx);
      if (commandUnsupported(existing)) return NOT_AVAILABLE;
      if (existing.trim() !== "0")
        return "Error: Profile limitation already linked or could not be checked.";
      const cmd = new Cmd("/user-manager profile-limitation add")
        .set("profile", a.profile)
        .set("limitation", a.limitation)
        .opt("from-time", a.from_time)
        .opt("till-time", a.till_time)
        .opt("weekdays", a.weekdays)
        .opt("comment", a.comment);
      if (a.copy_from)
        return addVerifiedRow("/user-manager profile-limitation", cmd, ctx, a, async () =>
          (await executeMikrotikCommand(check, ctx)).trim() === "1"
            ? undefined
            : "Error: Link not confirmed. Inspect before retrying.",
        );
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: Could not link the limitation. Verify both names.";
      return (await executeMikrotikCommand(check, ctx)).trim() === "1"
        ? "Profile limitation linked."
        : "Error: Link not confirmed. Inspect before retrying.";
    },
  }),
  defineTool({
    name: "save_user_manager_database",

    title: "Back up the User Manager database",
    annotations: DANGEROUS,
    description:
      "Save the RADIUS User Manager database to a new .umb file on the router. This sensitive backup is separate from the system backup. Provide a base name without the .umb extension. To replace one existing backup, set overwrite and repeat the exact filename with its .umb extension in confirm_overwrite. Keep a separate copy before replacement.",
    inputSchema: {
      name: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
      confirm: z.boolean(),
      overwrite: z.boolean().optional(),
      confirm_overwrite: z.string().optional(),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Error: Confirm creation of the sensitive User Manager backup.";
      const filename = `${a.name}.umb`;
      if (a.overwrite ? a.confirm_overwrite !== filename : a.confirm_overwrite !== undefined)
        return "Error: Confirm replacement with the exact .umb filename only when overwrite is true.";
      const check = new Cmd("/file print count-only where").set("name", filename).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== (a.overwrite ? "1" : "0"))
        return a.overwrite
          ? "Error: Expected one existing .umb backup."
          : "Error: File exists or destination could not be checked.";
      const cmd = new Cmd("/user-manager database save")
        .set("name", a.name)
        .bool("overwrite", a.overwrite);
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 60000 });
      if (looksLikeError(result)) return "Error: User Manager backup failed.";
      if (a.overwrite)
        return "Replacement requested. The old file already existed. Verify completion and contents separately before relying on this backup.";
      // Saving is asynchronous. Retry only the read, never the backup.
      for (let attempt = 0; attempt < 6; attempt++) {
        const count = (await executeMikrotikCommand(check, ctx)).trim();
        if (count === "1")
          return `Backup file verified: ${filename}. Protect the file as sensitive data.`;
        if (count !== "0") break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return "Error: Backup file not verified. Check list_files before retrying.";
    },
  }),
  defineTool({
    name: "prepare_user_manager_output",

    title: "Prepare a User Manager report, voucher or batch of accounts",
    annotations: DANGEROUS,
    description:
      "Generate a local report, a voucher for one verified user or up to 20 RADIUS accounts. Keep generated files private. Defaults to disabled accounts with generated passwords. Enabled accounts require explicit confirmation and random passwords. Results omit credentials and file contents.",
    inputSchema: {
      request: z.discriminatedUnion("action", [
        z.strictObject({
          action: z.literal("report"),
          columns: reportColumns.optional(),
          report_template: templateFile
            .optional()
            .describe("Trusted filename under um5files/PRIVATE/TEMPLATES/reports."),
        }),
        z.strictObject({
          action: z.literal("voucher"),
          id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
          user: z.string().min(1).max(64),
          private_storage: z.literal(true),
          voucher_template: templateFile
            .optional()
            .describe(
              "Trusted filename under um5files/PRIVATE/TEMPLATES/vouchers, e.g. export.csv.",
            ),
        }),
        z.strictObject({
          action: z.literal("batch"),
          prefix: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,15}$/),
          count: z.number().int().min(1).max(20),
          username_length: z
            .number()
            .int()
            .min(3)
            .max(32)
            .optional()
            .describe("Random characters, excluding the prefix. Total at most 32."),
          username_characters: characterSets.optional(),
          password_length: z
            .union([z.number().int().min(3).max(32), z.enum(["empty", "same-as-username"])])
            .optional()
            .describe(
              "Defaults to 16. Nonrandom passwords are restricted to disabled accounts. Replace them before activation.",
            ),
          password_characters: characterSets.optional(),
          profile: z.string().trim().min(1).optional(),
          group: z.string().trim().min(1).optional(),
          caller_id: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("Calling-Station-Id restriction or bind for first login."),
          shared_users: sessionLimit.optional(),
          comment: z.string().optional(),
          disabled: z
            .boolean()
            .optional()
            .describe(
              "Defaults to true. To activate immediately append enabled to confirm_target.",
            ),
        }),
      ]),
      confirm_target: z
        .string()
        .describe(
          "Repeat report, voucher ID username, or batch prefix count, separated by spaces. Append enabled for an active batch.",
        ),
    },
    async handler(a, ctx) {
      const r = a.request;
      const approval =
        r.action === "report"
          ? "report"
          : r.action === "voucher"
            ? ["voucher", r.id, r.user].join(" ")
            : ["batch", r.prefix, r.count, r.disabled === false ? "enabled" : undefined]
                .filter(Boolean)
                .join(" ");
      if (a.confirm_target !== approval) return "Error: Confirm action and target.";
      let cmd: Cmd;
      if (r.action === "voucher") {
        const check = new Cmd("/user-manager user print count-only where")
          .set(".id", r.id)
          .raw("and")
          .set("name", r.user);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Verify the user and ID.";
        cmd = new Cmd("/user-manager user generate-voucher")
          .set("numbers", r.id)
          .set("voucher-template", r.voucher_template ?? "printable_vouchers.html");
      } else if (r.action === "batch") {
        const usernameLength = r.username_length ?? 10;
        const passwordLength = r.password_length ?? 16;
        if (r.prefix.length + usernameLength > 32)
          return "Error: Username length including prefix exceeds 32.";
        if (typeof passwordLength !== "number" && r.password_characters)
          return "Error: Character sets require generated passwords.";
        if (r.disabled === false && (typeof passwordLength !== "number" || passwordLength < 16))
          return "Error: Enabled accounts require generated passwords of at least 16 characters.";
        cmd = new Cmd("/user-manager user add-batch-users")
          .set("username-prefix", r.prefix)
          .set("number-of-users", r.count)
          .set("username-length", usernameLength)
          .opt("username-characters", r.username_characters?.join(","))
          .set("password-length", passwordLength)
          .opt(
            "password-characters",
            typeof passwordLength === "number"
              ? (r.password_characters?.join(",") ?? "uppercase,lowercase,numbers")
              : undefined,
          )
          .opt("profile", r.profile)
          .opt("group", r.group)
          .opt("caller-id", r.caller_id)
          .opt("shared-users", r.shared_users)
          .opt("comment", r.comment)
          .bool("disabled", r.disabled ?? true);
      } else {
        cmd = new Cmd("/user-manager generate-report")
          .set("columns", r.columns?.join(",") ?? "uptime,download,upload")
          .set("report-template", r.report_template ?? "report_default.html");
      }
      try {
        const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 });
        if (looksLikeError(raw)) return "Error: User Manager request rejected.";
        return "Request submitted. Check User Manager and protect any generated files.";
      } catch {
        return "Error: Unconfirmed request. Verify generated records or files before retrying.";
      }
    },
  }),
  rowOperation({
    name: "update_user_manager_profile",
    title: "Update user manager profile",
    path: "/user-manager profile",
    operation: "set",
    description: "Edit one User Manager profile without deleting the row or replacing credentials",
    fields: {
      name: z.string().trim().min(1).optional(),
      name_for_users: z.string().trim().min(1).optional(),
      validity: profileValidity.optional(),
      starts_when: z.enum(["first-auth", "assigned"]).optional(),
      override_shared_users: profileLimit.optional(),
      price: profilePrice.optional(),
      comment: z.string().optional(),
    },
  }),
  rowOperation({
    name: "update_user_manager_limitation",
    title: "Update user manager limitation",
    path: "/user-manager limitation",
    operation: "set",
    description:
      "Edit one User Manager limitation without deleting the row or replacing credentials",
    fields: {
      name: z.string().trim().min(1).optional(),
      ...limitationInputs,
      comment: z.string().optional(),
    },
  }),
  rowOperation({
    name: "update_user_manager_router",
    title: "Update user manager router",
    path: "/user-manager router",
    operation: "set",
    description: "Edit one User Manager router without deleting the row or replacing credentials",
    fields: {
      name: z.string().trim().min(1).optional(),
      address: z.string().trim().min(1).optional(),
      coa_port: z.number().int().min(1).max(65535).optional(),
      protocol: radiusProtocol.optional(),
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
    },
  }),
];

// User Manager ships as a separate, optional package.
export const userManagerTools: ToolModule = withRequires(
  { packages: ["user-manager"] },
  userManagerToolsDefs,
);
