/** Users, user groups, active sessions, and SSH keys — `/user`. */
import {
  defineTool,
  DANGEROUS,
  WRITE_IDEMPOTENT,
  WRITE,
  READ,
  DESTRUCTIVE,
} from "../core/registry";
import { accountingInterval, sshFingerprint } from "../core/schema";
import { inspectPublicKey } from "../ssh/public-key";
import { projectedRecords } from "./_projected-rows";
import { addVerifiedRow } from "./_create-rule";
import { rowId, referenceCondition, resolveSingleRowId } from "./_row-operation";
import type { ToolContext } from "../core/context";
import { parseItemId } from "./_resolve-rule-id";
import { getDevice } from "../core/runtime";
import { routerOSDurationNanos } from "../core/routeros-time";
import { isRouterOS6, legacyPrint, routerOSVersion } from "../core/routeros-v6";
import { z } from "zod";
import { exactServiceNames } from "./_service-reset";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import { whereClause, quoteValue, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";
import { redactSecrets } from "../utils";

const VALID_POLICIES = [
  "local",
  "telnet",
  "ssh",
  "ftp",
  "reboot",
  "read",
  "write",
  "policy",
  "test",
  "winbox",
  "password",
  "web",
  "sniff",
  "sensitive",
  "api",
  "romon",
  "rest-api",
];
const legacyPolicies = ["dude", "tikapp"];
const v6Policies = [...VALID_POLICIES.filter((p) => p !== "rest-api"), ...legacyPolicies];
const policies = z.array(
  z.enum([...VALID_POLICIES, ...legacyPolicies].flatMap((p) => [p, `!${p}`])),
);
async function policyError(entries: string[], ctx: ToolContext) {
  const values = new Set(entries);
  for (const p of values) {
    const name = p.replace(/^!/, "");
    if (!VALID_POLICIES.includes(name) && !legacyPolicies.includes(name))
      return "Invalid policy. Select a supported group permission.";
    if (values.has(name) && values.has(`!${name}`))
      return `Error: Cannot grant and revoke ${name} together.`;
    if (name === "rest-api" && (await isRouterOS6(ctx)))
      return "Error: RouterOS 6 does not support the rest-api policy.";
    if (legacyPolicies.includes(name)) {
      const version = await routerOSVersion(ctx.device);
      if (version && (version.major > 7 || (version.major === 7 && version.minor >= 17)))
        return `Error: Unsupported legacy policy ${name} on this RouterOS release.`;
    }
  }
}

async function groupRights(id: string, ctx: ToolContext) {
  const rows = await projectedRecords(
    new Cmd("/user group print as-value where").set(".id", id),
    [".id", "name", "policy"],
    ctx,
  );
  const row = rows?.[0];
  if (
    rows?.length !== 1 ||
    !row ||
    row[".id"]?.toUpperCase() !== id.toUpperCase() ||
    !row.name ||
    !row.policy
  )
    return;
  const rights = row.policy.split(";");
  const names = rights.map((p) => p.replace(/^!/, ""));
  // Require the complete policy list before expanding denials for a copy.
  const required = (await isRouterOS6(ctx)) ? v6Policies : VALID_POLICIES;
  if (
    new Set(names).size !== names.length ||
    !names.every((name) => VALID_POLICIES.includes(name) || legacyPolicies.includes(name)) ||
    !required.every((name) => names.includes(name)) ||
    (required === v6Policies && names.length !== required.length)
  )
    return;
  return { name: row.name, rights, names };
}

const BUILTIN_GROUPS = ["read", "write", "full"];

/** Expand a group's complete grant list so reset cannot retain an omitted permission. */
export function resetGroupPolicy(value: string) {
  const entries = value === "" ? [] : value.split(",");
  const names = entries.map((p) => p.replace(/^!/, ""));
  if (
    !policies.safeParse(entries).success ||
    new Set(names).size !== names.length ||
    names.some((p) => !VALID_POLICIES.includes(p))
  )
    return;
  return VALID_POLICIES.map((p) => (entries.includes(p) ? p : `!${p}`)).join(",");
}

export const inactivitySettings = {
  inactivity_policy: z.enum(["none", "logout", "lockscreen"]).optional(),
  inactivity_timeout: z
    .string()
    .trim()
    .refine((value) => {
      const ns = routerOSDurationNanos(value);
      return (
        ns !== null && ns >= 60_000_000_000n && ns <= 86_400_000_000_000n && ns % 1_000_000n === 0n
      );
    }, "Expected an inactivity timeout from 1m through 1d in whole milliseconds.")
    .optional()
    .describe(
      "Console idle timeout from 1m through 1d. Accepts whole milliseconds, e.g. 60.5s, 60000ms or 00:01:00.",
    ),
};

interface UpdateUserArgs {
  inactivity_policy?: string;
  inactivity_timeout?: string;
  name: string;
  new_name?: string;
  password?: string;
  group?: string;
  address?: string;
  comment?: string;
  disabled?: boolean;
}

/** Check the saved identity and requested access level even on releases without show-ids. */
function accountCheck(name: string, group?: string, disabled?: boolean) {
  const check = new Cmd("and").set("name", name);
  if (group !== undefined) check.raw("and").raw(referenceCondition("group", group));
  if (disabled !== undefined) check.raw("and").bool("disabled", disabled);
  return check;
}

/** Empty find results silently succeed on RouterOS. Keep the same ID through rename and readback. */
async function editLocalRecord(
  ctx: ToolContext,
  path: "/user" | "/user group",
  name: string,
  changes: Cmd,
  check: Cmd,
) {
  if (!changes.build().trim()) return "No updates specified.";
  const find = new Cmd(`${path} find where`).set("name", name);
  if (path === "/user") find.raw("and !dynamic");
  const cmd = new Cmd(
    `:local ids [${find.build()}]; :if ([:len $ids]=1) do={ :local uid [:pick $ids 0];`,
  )
    .raw(`${path} set numbers=$uid`)
    .raw(changes.build().trim())
    .raw(`; ${path} print detail where .id=$uid ${check.build()} } else={ :put "missing" }`);
  const renameRejected = /failure: user name can't be changed/i;
  const result = await executeMikrotikCommand(cmd.build(), ctx).catch((error) =>
    renameRejected.test(String(error)) ? "rename-rejected" : "",
  );
  if (result === "rename-rejected" || renameRejected.test(result))
    return "Error: RouterOS refused to change the local login name. Check get_user before retrying other changes.";
  const label = path === "/user" ? "User" : "User group";
  if (result.trim() === "missing")
    return `Error: ${label} not found or ambiguous. Nothing changed.`;
  if (looksLikeError(result) || !/(?:^|\s)name=/.test(result))
    return `Error: ${label} update unconfirmed. Verify state before retrying.`;
  return `${label} updated successfully:\n\n${redactSecrets(result)}`;
}

const groupError =
  "Error: Group lookup unconfirmed. Select an existing group by exact name. No account changed.";

/** Shared by update_user / enable_user / disable_user. */
async function runUpdateUser(
  a: UpdateUserArgs,
  ctx: Parameters<typeof executeMikrotikCommand>[1],
): Promise<string> {
  ctx.info(`Updating user: name=${a.name}`);

  const group = await resolveSingleRowId("/user group", "name", a.group, undefined, ctx).catch(
    () => undefined,
  );
  if (a.group !== undefined && !group) return groupError;
  const cmd = new Cmd("");
  cmd
    .opt("name", a.new_name)
    .opt("password", a.password)
    .opt("inactivity-policy", a.inactivity_policy)
    .opt("inactivity-timeout", a.inactivity_timeout)
    .opt("group", group);
  const check = accountCheck(a.new_name ?? a.name, a.group, a.disabled);
  if (a.address !== undefined) cmd.set("address", a.address);
  if (a.address === "") check.raw("and").set("address", "");
  if (a.comment !== undefined) cmd.set("comment", a.comment);
  cmd.bool("disabled", a.disabled);
  return editLocalRecord(ctx, "/user", a.name, cmd, check);
}

const sshUser = z.string().trim().min(1);
const keyInfo = z
  .string()
  .optional()
  .describe(
    "Key label. An inline key's trailing comment takes precedence. For file imports the explicit label takes precedence.",
  );
const sshWarning =
  "Adding a key can disable password login for this user. Verify alternate management access first.";
// RouterOS accepts a unique account prefix for user=. Resolve the exact owner inside the write.
function publicKeyOwner(username: string) {
  const find = new Cmd("/user find where").raw(`name=${quoted(username)}`);
  return `user=[${find.build()}]`;
}

function userKeys(username: string, ctx: ToolContext) {
  return projectedRecords(
    new Cmd("/user ssh-keys print as-value where").set("user", username),
    [".id", "user", "key-type", "bits", "fingerprint", "info", "comment"],
    ctx,
  );
}

const privateKeyFile = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9_-](?:[A-Za-z0-9._ -]*[A-Za-z0-9_-])?$/)
  .describe("Root filename, for example id_rsa or client.pem. RouterOS can delete it on import.");

async function importUserKey(
  cmd: Cmd,
  user: string,
  privateKey: boolean,
  ctx: ToolContext,
  info?: string,
) {
  const menu = privateKey ? "/user ssh-keys private" : "/user ssh-keys";
  const list = () =>
    projectedRecords(
      new Cmd(`${menu} print as-value where`).set("user", user),
      [".id", "user", "info"],
      ctx,
    );
  const uncertain =
    "Error: Failed to import SSH key or verify the new row. Inspect the account and source file before retrying.";
  const before = await list();
  if (!before || before.some((row) => row.user !== user || !rowId.safeParse(row[".id"]).success))
    return "Error: Failed to import SSH key. Could not verify existing keys.";
  try {
    const raw = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
    if (
      looksLikeError(raw) ||
      (raw && !/^(?:public |private |ssh )*key imported(?: successfully)?[.!]?$/i.test(raw))
    )
      return uncertain;
    const after = await list();
    if (!after || after.length !== before.length + 1) return uncertain;
    const existing = new Set(before.map((row) => row[".id"]));
    const [added, extra] = after.filter((row) => !existing.has(row[".id"]));
    if (
      !added ||
      extra ||
      added.user !== user ||
      !rowId.safeParse(added[".id"]).success ||
      (info && added.info !== info)
    )
      return uncertain;
    return privateKey
      ? `Request accepted. Verified private SSH key ${added[".id"]} for the selected user.`
      : `SSH key imported successfully for user '${user}'. Verified public key ${added[".id"]}.`;
  } catch {
    return uncertain;
  }
}

export const userTools: ToolModule = [
  defineTool({
    name: "add_user",
    title: "Add Local User Account",
    annotations: WRITE,
    description:
      "Create a local user account (`/user add`) — grants interactive access to the router via SSH, Winbox, web, telnet, or API. " +
      "The `group` parameter (default: `read`) sets permissions; built-in groups are `read`, `write`, `full`; use `add_user_group` to create custom groups. " +
      "Use `address` to restrict login to a specific IP/subnet. For PPP/dial-in credentials use `create_ppp_secret` instead. " +
      "Copies return the verified account ID. Other creations return account details.",
    inputSchema: {
      ...inactivitySettings,
      name: z.string(),
      password: z.string(),
      group: z
        .string()
        .optional()
        .describe("Exact group. Defaults to read for ordinary creation. Required when copying."),
      copy_from: rowId
        .optional()
        .describe(
          "Local .id from list_users with show_ids. Requires disabled=true, a new password, group and name. Omitted address and inactivity settings are inherited.",
        ),
      address: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const group = a.group ?? "read";
      ctx.info(`Adding user: name=${a.name}, group=${group}`);
      if (
        a.copy_from !== undefined &&
        (!rowId.safeParse(a.copy_from).success ||
          !a.name.trim() ||
          !a.password.trim() ||
          !a.group?.trim() ||
          a.disabled !== true)
      )
        return "Error: Copy requires a stable ID, new name, password, explicit group and disabled=true.";
      const groupId = await resolveSingleRowId("/user group", "name", group, undefined, ctx).catch(
        () => undefined,
      );
      if (!groupId) return groupError;
      const cmd = new Cmd("/user add")
        .set("name", a.name)
        .set("password", a.password)
        .set("group", groupId)
        .opt("address", a.address)
        .opt("inactivity-policy", a.inactivity_policy)
        .opt("inactivity-timeout", a.inactivity_timeout)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled);

      if (a.copy_from !== undefined) {
        return addVerifiedRow("/user", cmd, ctx, a, async (id) => {
          const rows = await projectedRecords(
            // RouterOS 7.17.2 filters by disabled but omits the flag from print as-value.
            new Cmd("/user print as-value where").set(".id", id).raw("and").bool("disabled", true),
            [".id", "name", "group", "disabled"],
            ctx,
          );
          const user = rows?.[0];
          if (
            id.toUpperCase() === a.copy_from?.toUpperCase() ||
            rows?.length !== 1 ||
            // RouterOS 6 and 7.17.2 return *b from add but *B from print as-value.
            user?.[".id"]?.toUpperCase() !== id.toUpperCase() ||
            user.name !== a.name ||
            user.group !== group ||
            (user.disabled !== "true" && user.disabled !== "")
          )
            return `Error: Account ${id} or disabled status unconfirmed. Check list_users before proceeding.`;
        }).catch(() => "Error: Account creation unconfirmed. Check list_users before retrying.");
      }
      const uncertain = "Error: User creation unconfirmed. Check list_users before retrying.";
      const result = await executeMikrotikCommand(`:put [${cmd.build()}]`, ctx).catch(() => "");
      const userId = rowId.safeParse(result.trim());
      if (!userId.success) return uncertain;
      const details = await executeMikrotikCommand(
        new Cmd("/user print detail where")
          .set(".id", userId.data)
          .raw(accountCheck(a.name, group, a.disabled).build())
          .build(),
        ctx,
      ).catch(() => "");
      if (looksLikeError(details) || !/(?:^|\s)name=/.test(details)) return uncertain;
      return `User created successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "list_users",
    title: "List Local User Accounts",
    annotations: READ,
    description:
      "List local router user accounts (`/user print`) — shows each account's group, address restriction, and enabled/disabled state. " +
      "Supports optional filters: `name_filter` (name substring match), `group_filter` (exact group name), `disabled_only`. " +
      "Use active_only for accounts with at least one local (non-RADIUS) session. " +
      "Passwords are redacted from output. For currently logged-in sessions use `get_active_users`. For PPP dial-in secrets use `create_ppp_secret`.",
    inputSchema: {
      show_ids: z.boolean().optional().describe("Include stable .id values for copy_from."),
      name_filter: z.string().optional(),
      group_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
      active_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Listing users with filters: name=${a.name_filter}, group=${a.group_filter}`);
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.group_filter) filters.push(referenceCondition("group", a.group_filter));
      if (a.disabled_only) filters.push("disabled=yes");

      if (a.active_only) {
        const sessions = await projectedRecords(
          new Cmd("/user active print as-value where !radius"),
          ["name"],
          ctx,
        );
        if (!sessions) return "Error: Unable to verify active local sessions.";
        const names = [
          ...new Set(
            sessions.map((session) => session.name).filter((name): name is string => !!name),
          ),
        ];
        if (!names.length) return "No active local users found.";
        filters.push(`(${names.map((name) => `name=${quoted(name)}`).join(" or ")})`);
      }
      const cmd = new Cmd("/user print")
        .raw(a.show_ids ? "show-ids" : "")
        .raw(whereClause(filters).trim())
        .build();
      const result = await executeMikrotikCommand(
        a.show_ids && (await isRouterOS6(ctx))
          ? legacyPrint(cmd, ".id,name,group,address,disabled,last-logged-in,comment")
          : cmd,
        ctx,
      );
      if (looksLikeError(result)) return "Error: Unable to list local users.";
      if (isEmpty(result)) return "No users found matching the criteria.";
      return `USERS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_user",
    title: "Get Local User Account Details",
    annotations: READ,
    description:
      "Fetch full detail for a single local user account (`/user print detail where name=...`). " +
      "Identified by login `name`. Passwords are redacted from output. " +
      "For all accounts use `list_users`; for currently active sessions use `get_active_users`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting user details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/user print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (isEmpty(result)) return `User '${a.name}' not found.`;
      return `USER DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_user",
    title: "Update Local User Account",
    annotations: { ...DESTRUCTIVE, readOnlyHint: false },
    description:
      "Modify one local account by exact name and verify its stable ID after /user set. " +
      "Set `password`, `group`, allowed source `address` (pass empty string to remove address restriction), `comment`, or `disabled` state. RouterOS can refuse `new_name` on an existing account. " +
      "For toggling enabled/disabled state only, prefer `enable_user` or `disable_user`. " +
      "Returns the updated user detail with passwords redacted.",
    inputSchema: {
      ...inactivitySettings,
      name: z.string(),
      new_name: z.string().optional(),
      password: z.string().min(1).optional(),
      group: z
        .string()
        .min(1)
        .optional()
        .describe("Exact local group name. Use list_user_groups to check available permissions."),
      address: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      return runUpdateUser(a, ctx);
    },
  }),

  defineTool({
    name: "remove_user",
    title: "Remove Local User Account",
    annotations: DESTRUCTIVE,
    description:
      "Permanently delete a local user account (`/user remove [find name=...]`). " +
      "Refuses to remove the built-in `admin` account. Verifies the user exists before removing. " +
      "To temporarily block access without deleting use `disable_user`. To end a live session without deleting the account use `disconnect_user`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing user: name=${a.name}`);

      // Don't allow removal of admin user
      if (a.name.toLowerCase() === "admin") return "Cannot remove the admin user.";

      const count = await executeMikrotikCommand(
        `/user print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `User '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/user remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove user: ${result}`;
      return `User '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "disable_user",
    title: "Disable Local User Account",
    annotations: { ...DESTRUCTIVE, readOnlyHint: false },
    description:
      "Disable one local user by exact name and verify disabled=yes, preventing new logins without deleting the account. " +
      "To re-enable use `enable_user`. For a full attribute update use `update_user`. To permanently delete the account use `remove_user`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      return runUpdateUser({ name: a.name, disabled: true }, ctx);
    },
  }),

  defineTool({
    name: "enable_user",
    title: "Enable Local User Account",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Re-enable one local user by exact name and verify disabled=no. " +
      "To disable use `disable_user`. For a full attribute update use `update_user`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      return runUpdateUser({ name: a.name, disabled: false }, ctx);
    },
  }),

  defineTool({
    name: "add_user_group",
    title: "Add User Group",
    annotations: WRITE,
    description:
      "Create a custom user group (`/user group add`) that defines a named permission policy for router access. " +
      "List permissions individually. Prefix a permission with ! to deny it. Unlisted permissions are denied. Omitting policy grants no permissions. " +
      "The built-in groups (`read`, `write`, `full`) already exist on the device; this tool does not guard against those names — attempting to create a group with a duplicate name will be rejected by the device. Assign users to the new group via `add_user` or `update_user`. " +
      "Copies return the verified group ID. Other creations return group details.",
    inputSchema: {
      name: z.string(),
      copy_from: rowId
        .optional()
        .describe(
          "Group .id from list_user_groups with show_ids. Copies skin and comment unless overridden. Supply all desired grants. No grants by default.",
        ),
      policy: policies
        .default([])
        .describe(
          "Permissions to grant. Unlisted rights are denied. Prefix a permission with ! to deny explicitly. dude and tikapp are legacy names.",
        ),
      skin: z.string().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding user group: name=${a.name}`);

      const policy: string[] = a.policy ?? [];
      const invalid = await policyError(policy, ctx);
      if (invalid) return invalid;

      let selected = policy;
      if (a.copy_from !== undefined) {
        if (!a.name.trim() || !rowId.safeParse(a.copy_from).success)
          return "Error: Provide a group name and stable source ID.";
        const source = await groupRights(a.copy_from, ctx);
        if (
          !source ||
          source.name === a.name ||
          policy.some((p) => !source.names.includes(p.replace(/^!/, "")))
        )
          return "Error: Verify the source permissions and choose a different group name. No group added.";
        // On 7.26rc4 copy-from with policy="" inherits every source grant.
        selected = source.names.map((p) => (policy.includes(p) ? p : `!${p}`));
      }
      const cmd = new Cmd("/user group add")
        .set("name", a.name)
        .set("policy", selected.join(","))
        .opt("skin", a.skin)
        .opt("comment", a.comment);

      if (a.copy_from)
        return addVerifiedRow("/user group", cmd, ctx, a, async (id) => {
          const created = await groupRights(id, ctx);
          if (
            id.toUpperCase() === a.copy_from?.toUpperCase() ||
            !created ||
            created.name !== a.name ||
            created.rights.length !== selected.length ||
            !selected.every((p) => created.rights.includes(p))
          )
            return `Error: Group ${
              id
            } permissions unconfirmed. Inspect the group before assigning users.`;
        });
      const result = await executeMikrotikCommand(cmd.build(), ctx);

      if (result.trim()) {
        const groupId = parseItemId(result);
        if (groupId) {
          const details = await executeMikrotikCommand(
            `/user group print detail where .id=${groupId}`,
            ctx,
          );
          if (details.trim()) return `User group created successfully:\n\n${details}`;
          return `User group created with ID: ${result}`;
        }
        return `Failed to create user group: ${result}`;
      }

      const details = await executeMikrotikCommand(
        `/user group print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (details.trim()) return `User group created successfully:\n\n${details}`;
      return "User group creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_user_groups",
    title: "List User Groups",
    annotations: READ,
    description:
      "List all user groups (`/user group print`), including built-in groups (`read`, `write`, `full`) and custom ones, showing their policy sets. " +
      "Supports optional filters: `name_filter` (name substring), `policy_filter` (policy substring). " +
      "To see individual user accounts use `list_users`; to see which users belong to a specific group use `list_users` with `group_filter`.",
    inputSchema: {
      show_ids: z.boolean().optional().describe("Include stable .id values for copy_from."),
      name_filter: z.string().optional(),
      policy_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Listing user groups with filters: name=${a.name_filter}`);
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.policy_filter) filters.push(`policy~${quoted(a.policy_filter)}`);

      const cmd = new Cmd("/user group print")
        .raw(a.show_ids ? "show-ids" : "")
        .raw(whereClause(filters).trim())
        .build();
      const result = await executeMikrotikCommand(
        a.show_ids && (await isRouterOS6(ctx))
          ? legacyPrint(cmd, ".id,name,policy,skin,comment")
          : cmd,
        ctx,
      );
      if (looksLikeError(result)) return "Error: Unable to list user groups.";
      if (isEmpty(result)) return "No user groups found matching the criteria.";
      return `USER GROUPS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_user_group",
    title: "Get User Group Details",
    annotations: READ,
    description:
      "Fetch full detail for a single user group (`/user group print detail where name=...`), showing its complete policy list and skin setting. " +
      "For all groups use `list_user_groups`. To see which users belong to this group use `list_users` with `group_filter`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting user group details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/user group print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (isEmpty(result)) return `User group '${a.name}' not found.`;
      return `USER GROUP DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_user_group",
    title: "Update User Group",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modify one custom user group by exact name and verify its stable ID after /user group set. " +
      "Can change group name (`new_name`), `policy` list, `skin`, or `comment`. " +
      "Refuses to modify built-in groups (`read`, `write`, `full`). " +
      'Only the listed permissions change. For example, ["read","!write"] grants read and revokes write. Omitted rights are preserved. ' +
      "Returns the updated group detail.",
    inputSchema: {
      name: z.string(),
      new_name: z.string().optional(),
      policy: policies
        .min(1)
        .optional()
        .describe(
          "Changes only. Prefix with ! to revoke. Unlisted rights stay unchanged. dude and tikapp are legacy names.",
        ),
      skin: z.string().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Updating user group: name=${a.name}`);

      // Don't allow modification of built-in groups
      if (BUILTIN_GROUPS.includes(a.name)) return `Cannot modify built-in group '${a.name}'.`;

      const invalid = await policyError(a.policy ?? [], ctx);
      if (invalid) return invalid;
      const cmd = new Cmd("");
      cmd.opt("name", a.new_name).opt("policy", a.policy?.join(","));
      const check = accountCheck(a.new_name ?? a.name);
      if (a.skin !== undefined) {
        cmd.set("skin", a.skin || "default");
        check.raw("and").set("skin", a.skin || "default");
      }
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      return editLocalRecord(ctx, "/user group", a.name, cmd, check);
    },
  }),

  defineTool({
    name: "remove_user_group",
    title: "Remove User Group",
    annotations: DESTRUCTIVE,
    description:
      "Delete a custom user group (`/user group remove [find name=...]`). " +
      "Refuses to remove built-in groups (`read`, `write`, `full`). " +
      "Checks that no users are currently assigned to the group — reassign or remove those users first via `update_user` or `remove_user`. " +
      "To remove individual user accounts use `remove_user`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing user group: name=${a.name}`);

      // Don't allow removal of built-in groups
      if (BUILTIN_GROUPS.includes(a.name)) return `Cannot remove built-in group '${a.name}'.`;

      const count = await executeMikrotikCommand(
        `/user group print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `User group '${a.name}' not found.`;

      // Check if group is in use
      const usersCount = await executeMikrotikCommand(
        `/user print count-only where ${referenceCondition("group", a.name)}`,
        ctx,
      );
      if (usersCount.trim() !== "0") {
        return `Cannot remove group '${a.name}': ${usersCount.trim()} users are using this group.`;
      }

      const result = await executeMikrotikCommand(
        `/user group remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove user group: ${result}`;
      return `User group '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "get_active_users",
    title: "List Active User Sessions",
    annotations: READ,
    description:
      "List currently logged-in user sessions (`/user active print`), showing who is connected right now via SSH, Winbox, web, telnet, or API, with source address and session start time. " +
      "Filter by exact name, group, address, via, radius, by_romon, when or user_id. Set detail to include group, RADIUS status and RoMON origin. For the full account list use `list_users`. To forcibly end a session use `disconnect_user` with the `.id` from this output.",
    inputSchema: {
      name: z.string().min(1).optional().describe("Exact logged-in account name."),
      group: z.string().min(1).optional().describe("Exact user group."),
      address: z.string().min(1).optional().describe("Exact source IP or MAC address."),
      via: z
        .enum([
          "unknown",
          "winbox",
          "console",
          "telnet",
          "ftp",
          "web",
          "ssh",
          "mac-telnet",
          "bandwidth-test",
          "api",
          "romon",
          "rest-api",
        ])
        .optional(),
      radius: z.boolean().optional().describe("Select RADIUS logins or local logins."),
      user_id: rowId
        .optional()
        .describe("Session .id from /user active, independent of MAC server row IDs."),
      when: z
        .string()
        .min(1)
        .optional()
        .describe("Exact session start time as printed by this router."),
      by_romon: z
        .union([z.boolean(), z.mac()])
        .optional()
        .describe("Select sessions by RoMON origin. Use true, false or the exact agent MAC."),
      detail: z
        .boolean()
        .default(false)
        .describe("Include group, radius and by-romon in each row."),
    },
    async handler(a, ctx) {
      ctx.info("Getting active users");
      // RouterOS omits group from the default as-value response.
      const legacyDetail = a.detail && (await isRouterOS6(ctx));
      const cmd = new Cmd("/user active print as-value").raw(
        a.detail && !legacyDetail ? "proplist=name,address,via,when,group,radius,by-romon" : "",
      );
      const filters = Object.entries({
        name: a.name,
        group: a.group,
        address: a.address,
        via: a.via,
        when: a.when,
      }).flatMap(([key, value]) => {
        if (value === undefined) return [];
        return [
          key === "group" || key === "via"
            ? referenceCondition(key, value)
            : `${key}=${quoted(value)}`,
        ];
      });
      if (a.radius !== undefined) filters.push(new Cmd("").bool("radius", a.radius).build().trim());
      if (a.user_id) filters.push(new Cmd("").set(".id", a.user_id).build().trim());
      if (a.by_romon !== undefined)
        filters.push(
          typeof a.by_romon === "boolean"
            ? new Cmd("").switch("by-romon", a.by_romon).build().trim()
            : `by-romon=${quoted(a.by_romon.toUpperCase())}`,
        );
      // Implicit conjunction before .id fails with "missing value for where".
      if (filters.length) cmd.raw("where").raw(filters.join(" and "));
      const extra = a.detail
        ? ' . " group=" . ($row->"group") . " radius=" . ($row->"radius") . " by-romon=" . ($row->"by-romon")'
        : "";
      // v6 lacks proplist and drops RADIUS status even in print detail.
      const loop = legacyDetail
        ? `:foreach session in=[${cmd.build()}] do={:local row [/user active get number=($session->".id")]; `
        : `:foreach row in=[${cmd.build()}] do={`;
      const result = await executeMikrotikCommand(
        `${loop}:put (".id=" . ($row->".id") . " name=" . ($row->"name") . " address=" . ($row->"address") . " via=" . ($row->"via") . " when=" . ($row->"when")${extra})}`,
        ctx,
      ).catch(() => "failure: active session unavailable");
      if (looksLikeError(result)) return "Error: Unable to read active users.";
      if (isEmpty(result)) return "No active users found.";
      return `ACTIVE USERS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "disconnect_user",
    title: "Disconnect Active User Session",
    annotations: DESTRUCTIVE,
    description:
      "End one active session. Omit method to select remove on RouterOS 7.20+ or request-logout on older supported builds. " +
      "Supply .id, address and when from get_active_users. Skips changed sessions and protects all sessions of the MCP management account. " +
      "Does NOT delete the user account — to delete the account use `remove_user`. To prevent future logins without deleting use `disable_user`.",
    inputSchema: {
      user_id: z.string().regex(/^\*[0-9a-fA-F]+$/),
      method: z
        .enum(["request-logout", "remove"])
        .optional()
        .describe(
          "Pin the exact RouterOS command. Omit to use the device version. No fallback disconnect is attempted.",
        ),
      expected_address: z.string().min(1),
      expected_when: z.string().min(1),
    },
    async handler(a, ctx) {
      const version = await routerOSVersion(ctx.device);
      if (version?.major === 6)
        return { isError: true, text: "RouterOS 6 lacks both active user logout commands." };
      const current =
        version && (version.major > 7 || version.minor >= 20) ? "remove" : "request-logout";
      if (version && a.method && a.method !== current)
        return {
          isError: true,
          text: `This RouterOS version uses /user active ${current}. No session was changed.`,
        };
      const method = a.method ?? current;
      // RouterOS strips terminal options (e.g. +ct) from /user active names.
      const account = getDevice(ctx.device).username.split("+")[0];
      // Check inside the same command as removal to avoid an SSH round trip between them.
      const cmd = new Cmd(
        ':local outcome "missing"; :foreach row in=[/user active print as-value] do={',
      )
        .raw(`:if ([:tostr ($row->".id")] = ${quoted(a.user_id)}) do={`)
        .raw(`:if (($row->"name") = ${quoted(account)}) do={:set outcome "protected"} else={`)
        .raw(
          `:if (([:tostr ($row->"address")] = ${quoted(a.expected_address)}) && ([:tostr ($row->"when")] = ${quoted(a.expected_when)})) do={`,
        )
        .raw(
          `/user active ${method === "remove" ? "remove" : "request-logout"} numbers=($row->".id"); :set outcome "removed"} else={:set outcome "changed"}}}}; :put $outcome`,
        )
        .build();
      const result = (await executeMikrotikCommand(`{ ${cmd} }`, ctx)).trim();
      if (["missing", "changed", "protected"].includes(result))
        return `Skipped session ${a.user_id}: ${result}.`;
      // request-logout can end the RouterOS script before :put. Reconcile
      // the original session ID without ever retrying the disconnect.
      if (!result || (method === "remove" && result === "removed")) {
        const check = new Cmd("/user active print count-only where").set(".id", a.user_id);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() === "0")
          return `User session ${a.user_id} is no longer active.`;
        return {
          isError: true,
          text: "Session removal unconfirmed. Verify with get_active_users before retrying.",
        };
      }
      if (result !== "removed")
        return {
          isError: true,
          text: "Failed to disconnect session. Check get_active_users before retrying.",
        };
      return `Logout requested for user session ${a.user_id}. Verify with get_active_users.`;
    },
  }),

  defineTool({
    name: "export_user_config",
    title: "Export User Configuration to File",
    annotations: WRITE,
    description:
      "Export the router's user accounts and user-group configuration as a RouterOS script (`/user export file=<filename>`). " +
      "The file is saved on the router's flash storage as `<filename>.rsc`. If `filename` is omitted, defaults to `user_config`. " +
      "The exported script can be used to restore user accounts on another device.",
    inputSchema: { filename: z.string().optional() },
    async handler(a, ctx) {
      ctx.info("Exporting user configuration");
      const filename = a.filename || "user_config";
      const result = await executeMikrotikCommand(`/user export file=${quoteValue(filename)}`, ctx);
      if (!result.trim()) return `User configuration exported to ${filename}.rsc`;
      return `Export result: ${result}`;
    },
  }),

  defineTool({
    name: "add_user_ssh_key",
    title: "Assign an OpenSSH Public Key to a User",
    annotations: DANGEROUS,
    description: `Use /user ssh-keys add for one OpenSSH public line. Omit confirm_target to preview the device, username and SHA256 fingerprint locally. Verify them independently and repeat the target to apply. With copy_from, confirm the source ID too and supply a fresh public key. Use set_user_ssh_keys for files. ${
      sshWarning
    }`,
    inputSchema: {
      username: sshUser,
      copy_from: rowId
        .optional()
        .describe(
          "Stable source .id from list_user_ssh_keys. Inherit info and comment unless overridden. Requires a new public key unused on the router.",
        ),
      key: z
        .string()
        .max(16384)
        .describe("Single public OpenSSH RSA, Ed25519 or ECDSA line. No private keys or PEM."),
      info: keyInfo,
      comment: z.string().optional(),
      confirm_target: z
        .string()
        .optional()
        .describe(
          "Repeat the exact target from the preview, including the source ID when copying.",
        ),
    },
    async handler(a, ctx) {
      const parsed = inspectPublicKey(a.key);
      if (!parsed) return "Error: Expected a valid single OpenSSH public key.";
      const source = a.copy_from?.toUpperCase();
      const target = JSON.stringify([
        ctx.device ?? "default",
        a.username,
        parsed.fingerprint,
        ...(source ? [source] : []),
      ]);
      const label =
        parsed.label && a.info !== undefined ? " The key's trailing comment overrides info." : "";
      if (a.confirm_target === undefined)
        return `Preview only. ${sshWarning}${label} Confirm with confirm_target: ${target}`;
      if (a.confirm_target !== target)
        return "Error: Confirm the exact device, username, key fingerprint and any copy source.";

      let info = parsed.label || a.info;
      let comment = a.comment;
      if (source) {
        const rows = await projectedRecords(
          new Cmd("/user ssh-keys print as-value where").set(".id", source),
          [".id", "fingerprint", "info", "comment"],
          ctx,
        );
        const row = rows?.[0];
        if (!row?.fingerprint || rows?.length !== 1 || row[".id"]?.toUpperCase() !== source)
          return "Error: Missing or unreadable source. Refresh list_user_ssh_keys.";
        if (row.fingerprint === parsed.fingerprint)
          return "Error: Use a new public key for the copy.";
        info ??= row.info;
        comment ??= row.comment;
      }
      const duplicate = new Cmd("/user ssh-keys print count-only where").set(
        "fingerprint",
        parsed.fingerprint,
      );
      if (!source) duplicate.raw("and").set("user", a.username);
      if ((await executeMikrotikCommand(duplicate.build(), ctx).catch(() => "")).trim() !== "0")
        return "Error: Public key already assigned or unavailable for verification. Check list_user_ssh_keys.";
      const cmd = new Cmd("/user ssh-keys add")
        .raw(publicKeyOwner(a.username))
        .set("key", a.key)
        .opt("copy-from", source);
      if (a.info !== undefined) cmd.set("info", a.info);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      const uncertain =
        "Error: Public key assignment unconfirmed. Check list_user_ssh_keys before retrying.";
      const result = await executeMikrotikCommand(
        new Cmd(":put").raw(`[${cmd.build()}]`).build(),
        ctx,
      ).catch(() => undefined);
      if (result === undefined) return uncertain;
      if (looksLikeError(result)) return "Error: RouterOS rejected the public key.";
      const id = rowId.safeParse(result.trim());
      if (
        (!id.success && (source || result.trim())) ||
        (source && id.data?.toUpperCase() === source)
      )
        return uncertain;
      const rows = await userKeys(a.username, ctx);
      const found = rows?.filter(
        (r) => r.user === a.username && r.fingerprint === parsed.fingerprint,
      );
      const assigned = found?.[0];
      const verified = rowId.safeParse(assigned?.[".id"]);
      if (
        found?.length !== 1 ||
        !verified.success ||
        (id.success && verified.data.toUpperCase() !== id.data.toUpperCase()) ||
        (info !== undefined && assigned?.info !== info) ||
        (comment !== undefined && assigned?.comment !== comment)
      )
        return uncertain;
      return `SSH public key ${verified.data} verified for ${a.username} (${parsed.fingerprint}).${label}`;
    },
  }),
  defineTool({
    name: "set_user_ssh_keys",
    title: "Import SSH Public Key for User",
    annotations: DANGEROUS,
    description: `Import a public key file already on the router with /user ssh-keys import. RouterOS may delete the source file. Use add_user_ssh_key for a single OpenSSH line. ${
      sshWarning
    }`,
    inputSchema: {
      username: sshUser,
      key_file: z.string().trim().min(1),
      info: keyInfo,
    },
    async handler(a, ctx) {
      const cmd = new Cmd("/user ssh-keys import")
        .raw(publicKeyOwner(a.username))
        .set("public-key-file", a.key_file)
        .opt("info", a.info);
      return importUserKey(cmd, a.username, false, ctx, a.info);
    },
  }),
  defineTool({
    name: "list_user_ssh_keys",
    title: "List User SSH Keys",
    annotations: READ,
    description:
      "List public SSH key metadata and stable .id values for one username. Use key_id from this listing with remove_user_ssh_key.",
    inputSchema: { username: sshUser },
    async handler(a, ctx) {
      const rows = await userKeys(a.username, ctx);
      if (!rows || rows.some((r) => r.user !== a.username || !rowId.safeParse(r[".id"]).success))
        return "Error: Could not verify the user's SSH key listing.";
      if (!rows.length) return `No SSH keys found for user '${a.username}'.`;
      return `SSH KEYS for ${a.username}:\n\n${JSON.stringify(rows)}`;
    },
  }),
  defineTool({
    name: "remove_user_ssh_key",
    title: "Remove User SSH Key",
    annotations: DESTRUCTIVE,
    description:
      "Remove one public SSH key by stable .id from list_user_ssh_keys. Confirm alternate access before removing the last working key. Checks the ID before and after removal.",
    inputSchema: { key_id: rowId },
    async handler(a, ctx) {
      const id = rowId.parse(a.key_id);
      const check = new Cmd("/user ssh-keys print count-only where").set(".id", id).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Expected one SSH key. Refresh list_user_ssh_keys.";
      const cmd = new Cmd("/user ssh-keys remove").set("numbers", id);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Failed to remove SSH key.";
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "0")
        return "Error: SSH key removal unconfirmed. Refresh list_user_ssh_keys.";
      return `SSH key ${id} removed successfully.`;
    },
  }),

  // ── User AAA — `/user aaa` ───────────────────────────────────────────────
  defineTool({
    name: "get_user_aaa",
    title: "Get Router User AAA / RADIUS Settings",
    annotations: READ,
    description:
      "Reads global router login AAA/RADIUS settings (`/user aaa print`) — whether router " +
      "administrators authenticate via RADIUS (`use-radius`), accounting, default group, and " +
      "excluded groups. For PPP client AAA use get_ppp_aaa.",
    async handler(_a, ctx) {
      ctx.info("Getting /user aaa settings");
      const result = await executeMikrotikCommand("/user aaa print", ctx);
      return isEmpty(result)
        ? "Unable to read user AAA settings."
        : `USER AAA SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_user_aaa",
    title: "Update Router User AAA / RADIUS Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates router administrator AAA/RADIUS settings (`/user aaa set`) — toggle RADIUS " +
      "authentication (`use_radius`), accounting, `default_group`, `exclude_groups`, and `interim_update`.",
    inputSchema: {
      use_radius: z.boolean().optional().describe("Authenticate router admin logins via RADIUS"),
      accounting: z.boolean().optional().describe("Send RADIUS accounting for admin logins"),
      default_group: z
        .string()
        .min(1)
        .optional()
        .describe("Fallback user group for RADIUS users (e.g. 'read', 'full')"),
      exclude_groups: z
        .string()
        .optional()
        .describe("Comma-separated local groups excluded from RADIUS"),
      interim_update: accountingInterval.optional(),
    },
    async handler(a, ctx) {
      ctx.info("Updating /user aaa settings");
      const error = await exactServiceNames(ctx, "/user/aaa", {
        "default-group": a.default_group,
        "exclude-groups": a.exclude_groups,
      });
      if (error) return error;
      const cmd = new Cmd("/user aaa set")
        .bool("use-radius", a.use_radius)
        .bool("accounting", a.accounting)
        .opt("default-group", a.default_group)
        .opt("interim-update", a.interim_update);
      if (a.exclude_groups !== undefined) cmd.set("exclude-groups", a.exclude_groups);
      if (cmd.build() === "/user aaa set") return "No updates specified.";
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to update user AAA settings: ${result}`;
      const details = await executeMikrotikCommand("/user aaa print", ctx);
      return `User AAA settings updated successfully:\n\n${details}`;
    },
  }),
  defineTool({
    name: "maintain_router_user",

    title: "Expire a local password or import a user-owned SSH key",
    annotations: DANGEROUS,
    description:
      "Expire one local password, or import a trusted private SSH key for outbound connections. Confirm the account ID and name. Use import-private-key with an encrypted PKCS#8 file and passphrase, or explicitly import-unencrypted-key for a local PKCS#1 RSA or PKCS#8 file. RouterOS may delete the source file. Verify ownership and independent admin access first.",
    inputSchema: {
      action: z.enum(["expire-password", "import-private-key", "import-unencrypted-key"]),
      id: z.string().regex(/^\*[0-9a-fA-F]+$/),
      user: z.string().regex(/^[A-Za-z0-9_.@-]{1,64}$/),
      private_key_file: privateKeyFile.optional(),
      file: privateKeyFile
        .optional()
        .describe("Legacy alias for private_key_file. Specify only one."),
      info: z.string().optional().describe("Label for an imported key."),
      passphrase: z.string().min(1).max(512).optional(),
      confirm_target: z
        .string()
        .describe("Repeat action, ID, username and applicable filename separated by spaces."),
    },
    async handler(a, ctx) {
      const file = a.private_key_file ?? a.file;
      const importing = a.action !== "expire-password";
      const encrypted = a.action === "import-private-key";
      if (
        (a.file !== undefined && a.private_key_file !== undefined) ||
        (!importing && a.info !== undefined) ||
        importing !== (file !== undefined) ||
        encrypted !== (a.passphrase !== undefined)
      )
        return "Error: Use one file for import and a passphrase only for import-private-key.";
      if (a.confirm_target !== [a.action, a.id, a.user, file].filter(Boolean).join(" "))
        return "Error: Confirm the exact account operation.";
      const check = new Cmd("/user print count-only where")
        .set(".id", a.id)
        .raw("and")
        .set("name", a.user);
      try {
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Account name and ID do not match.";
        if (file !== undefined) {
          const present = new Cmd("/file print count-only where")
            .set("name", file)
            .raw("and size>0");
          if ((await executeMikrotikCommand(present.build(), ctx)).trim() !== "1")
            return "Error: File missing or inaccessible.";
          // Only a boolean leaves the device, even for an incorrectly named file.
          const header = encrypted
            ? "^-----BEGIN ENCRYPTED PRIVATE KEY-----"
            : "^-----BEGIN (RSA )?PRIVATE KEY-----";
          const probe = new Cmd(":put ([:pick [/file get")
            .raw(quoted(file))
            .raw(`contents] 0 40]~${quoted(header)})`);
          if ((await executeMikrotikCommand(probe.build(), ctx)).trim() !== "true")
            return "Error: Key format does not match the confirmed import. OpenSSH private files are unsupported.";
          const cmd = new Cmd("/user ssh-keys private import")
            .set("user", a.user)
            .set("private-key-file", file)
            .set("passphrase", a.passphrase ?? "")
            .opt("info", a.info);
          return importUserKey(cmd, a.user, true, ctx, a.info);
        }
        const cmd = new Cmd("/user expire-password").set("numbers", a.id);
        const raw = await executeMikrotikCommand(cmd.build(), ctx);
        if (looksLikeError(raw)) return "Error: Account operation rejected.";
        if (
          (await executeMikrotikCommand(check.raw("and expired=yes").build(), ctx)).trim() !== "1"
        )
          return "Error: Password expiration unconfirmed. Verify state before retrying.";
        return "Request accepted. Verified the expired flag on the selected account.";
      } catch {
        return "Error: Account operation unconfirmed. Verify state before retrying.";
      }
    },
  }),
  defineTool({
    name: "pin_router_ssh_host",

    title: "Pin a verified Ed25519 host key for router SSH clients",
    annotations: DANGEROUS,
    description:
      "Add a public Ed25519 host key to RouterOS known hosts for one IPv4 or IPv6 address. Obtain the expected SHA256 fingerprint independently from the host owner. Never replaces existing pins or changes local account keys.",
    inputSchema: {
      copy_from: rowId
        .optional()
        .describe(
          "Copy metadata from this stable .id. Supply the new host, public key and independently verified fingerprint.",
        ),
      host: z.union([z.ipv4(), z.ipv6()]),
      public_key: z.string().regex(/^ssh-ed25519 [A-Za-z0-9+/]{68}$/),
      expected_fingerprint: sshFingerprint,
      confirm_host: z.string(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      if (a.host !== a.confirm_host) return "Error: Confirm the exact address.";
      const bytes = Uint8Array.from(atob(a.public_key.slice("ssh-ed25519 ".length)), (x) =>
        x.charCodeAt(0),
      );
      const prefix = `${String.fromCharCode(0, 0, 0, 11)}ssh-ed25519${String.fromCharCode(0, 0, 0, 32)}`;
      if (bytes.length !== 51 || String.fromCharCode(...bytes.slice(0, 19)) !== prefix)
        return "Error: Invalid Ed25519 public key.";
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const fingerprint = `SHA256:${btoa(String.fromCharCode(...digest)).replace(/=+$/, "")}`;
      if (fingerprint !== a.expected_fingerprint) return "Error: Host key fingerprint mismatch.";
      if (a.copy_from) {
        const source = new Cmd("/ip ssh known-hosts print count-only where").set(
          ".id",
          a.copy_from,
        );
        if ((await executeMikrotikCommand(source.build(), ctx)).trim() !== "1")
          return "Error: Missing host key source. Refresh known hosts.";
      }
      const check = new Cmd("/ip ssh known-hosts print count-only where").set("host", a.host);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
        return "Error: Existing or unavailable host entry. No change.";
      const cmd = new Cmd("/ip ssh known-hosts add")
        .set("host", a.host)
        .set("key", a.public_key)
        .opt("copy-from", a.copy_from)
        .opt("comment", a.comment);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (
        looksLikeError(result) ||
        (
          await executeMikrotikCommand(
            check.raw("and").set("fingerprint", fingerprint).build(),
            ctx,
          )
        ).trim() !== "1"
      )
        return "Error: Host key not verified. Inspect known hosts before retrying.";
      return "Pinned host key fingerprint verified.";
    },
  }),
];
