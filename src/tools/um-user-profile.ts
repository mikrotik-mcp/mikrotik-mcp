import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { Cmd, commandUnsupported, looksLikeError, quoted } from "../core/routeros";
import { referenceCondition, rowId } from "./_row-operation";
import type { OpResult } from "./aaa-data";

export const publicUserFields = "name,disabled,group,shared-users,caller-id,attributes,comment";

/** RouterOS accepts a unique abbreviation as a group or batch plan. Pin only exact names. */
export async function managerReferences(ctx: ToolContext, group?: string, profile?: string) {
  const refs: { group?: string; profile?: string } = {};
  for (const key of ["group", "profile"] as const) {
    const name = key === "group" ? group : profile;
    if (name === undefined) continue;
    const path = key === "group" ? "/user-manager user group" : "/user-manager profile";
    const invalid = `Supply the full User Manager ${key} name. Refresh the list before retrying.`;
    if (typeof name !== "string" || !name.trim()) return invalid;
    const find = new Cmd(`${path} find where`).set("name", name);
    const id = (await executeMikrotikCommand(`:put [${find.build()}]`, ctx)).trim();
    if (commandUnsupported(id)) return "User Manager is not available on this device.";
    if (!rowId.safeParse(id).success) return invalid;
    refs[key] = id;
  }
  return refs;
}

// A set with an empty [find] succeeds silently. Bind and read back the same ID even on rename.
export async function editUmRecord(
  ctx: ToolContext,
  kind: "user" | "profile",
  name: string,
  updated: string,
  changes: Cmd,
  limit?: string | number,
  group?: string,
) {
  const path = `/user-manager ${kind}`;
  const fields = kind === "user" ? publicUserFields : "name,price,validity,override-shared-users";
  const read = new Cmd(`${path} print detail show-ids proplist=${fields} where .id=$uid`).raw(
    `and name=${quoted(updated)}`,
  );
  if (limit !== undefined)
    read.raw("and").set(kind === "user" ? "shared-users" : "override-shared-users", limit);
  if (group !== undefined) read.raw("and").raw(referenceCondition("group", group));
  const query = new Cmd(
    `:local handle [${path} find where name=${quoted(name)}]; :if ([:len $handle]=1) do={ :local uid [:pick $handle 0];`,
  )
    .raw(`${path} set numbers=$uid`)
    .raw(changes.build().trim())
    .raw(";")
    .raw(read.build())
    .raw("}")
    .build();
  const reply = await executeMikrotikCommand(query, ctx).catch((error) =>
    commandUnsupported(String(error)) ? "bad command name" : "",
  );
  if (commandUnsupported(reply)) return null;
  return !looksLikeError(reply) && /^[ \t]*\*[\dA-F]+\s/im.test(reply) ? reply : undefined;
}

/** RouterOS accepts unique prefixes for both sides of a User Manager link. Resolve full names on-device. */
export async function createManagerLink(
  ctx: ToolContext,
  link: { user: string; profile: string } | { profile: string; limitation: string },
  options = new Cmd(""),
  source?: string,
): Promise<OpResult> {
  const assignment = "user" in link;
  const [left, right] = assignment
    ? (["user", "profile"] as const)
    : (["profile", "limitation"] as const);
  const first = assignment ? link.user : link.profile;
  const second = assignment ? link.profile : link.limitation;
  if (typeof first !== "string" || typeof second !== "string" || !first.trim() || !second.trim())
    return { ok: false, message: "Supply both full names." };
  const path = `/user-manager ${left}-${right}`;
  const pair = `${referenceCondition(left, first)} and ${referenceCondition(right, second)}`;
  const lhs = new Cmd(`/user-manager ${left} find where`).set("name", first);
  const rhs = new Cmd(`/user-manager ${right} find where`).set("name", second);
  const add = new Cmd(`${path} add`)
    .raw(`${left}=[:pick $lhs 0] ${right}=[:pick $rhs 0]`)
    .raw(options.build().trim() || undefined)
    .opt("copy-from", source);
  const guard = ["([:len $lhs]=1)", "([:len $rhs]=1)"];
  if (source)
    guard.push(`([:len [${new Cmd(`${path} find where`).set(".id", source).build()}]]=1)`);
  if (!assignment) guard.push(`([:len [${path} find where ${pair}]]=0)`);
  const cmd = new Cmd(
    `:local lhs [${lhs.build()}]; :local rhs [${rhs.build()}]; :if (${guard.join(" && ")}) do={ :put [${add.build()}] } else={ :put "skipped" }`,
  );
  const reply = (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim();
  if (commandUnsupported(reply))
    return { ok: false, message: "User Manager is not available on this device." };
  if (reply === "skipped")
    return {
      ok: false,
      message: assignment
        ? "Check both exact names and the source assignment. Nothing added."
        : "Profile limitation already linked or a reference is missing. Nothing added.",
    };
  const id = rowId.safeParse(reply);
  if (id.success) {
    const read = new Cmd(`${path} print count-only where`).set(".id", id.data).raw("and").raw(pair);
    if ((await executeMikrotikCommand(read.build(), ctx).catch(() => "")).trim() === "1")
      return {
        ok: true,
        message: `${assignment ? "Profile assigned" : "Profile limitation linked"} and verified ${id.data}.`,
      };
  }
  return {
    ok: false,
    reviewRequired: true,
    message: "Link unconfirmed. Inspect the assignments before retrying.",
  };
}

const assignmentSchema = z
  .array(
    z.object({
      ".id": z
        .string()
        .regex(/^\*[0-9a-fA-F]+$/)
        .toUpperCase(),
      user: z.string(),
      profile: z.string(),
      state: z.enum(["waiting", "running-active", "running active", "running", "used"]),
    }),
  )
  .max(1000);
type Assignment = z.infer<typeof assignmentSchema>[number];
const active = (row: Assignment) => row.state.replaceAll(" ", "-") === "running-active";

/** Read IDs and assignment states together; never zip mutable print indexes with a second read. */
async function assignments(ctx: ToolContext, user: string): Promise<Assignment[]> {
  const query = new Cmd("/user-manager user-profile print")
    .raw("as-value where")
    .raw(referenceCondition("user", user))
    .build();
  const output = await executeMikrotikCommand(
    `:put [:serialize to=json value=[${query}] options=json.no-string-conversion]`,
    ctx,
  );
  if (output.length > 1_000_000) throw new Error("Assignment response too large");
  const rows = assignmentSchema.parse(JSON.parse(output));
  if (
    rows.some((row) => row.user !== user) ||
    new Set(rows.map((row) => row[".id"])).size !== rows.length
  )
    throw new Error("Invalid assignment identities");
  return rows;
}

/**
 * A service profile is a separate assignment, not a user property. Validate before
 * editing, reuse a non-expired assignment or create one, then activate and read it
 * back. Preserve other assignments/history; never reset counters or disconnect a
 * session. An uncertain write is reported for review, never replayed or undone blindly.
 */
export async function updateUmUserWithProfile(
  ctx: ToolContext,
  user: string,
  profile: string,
  pairs: [string, string][],
  group?: string,
): Promise<OpResult> {
  if (typeof profile !== "string" || !profile.trim() || !user.trim())
    return { ok: false, message: "A user name and a valid profile name are required." };
  const renamed = pairs.find(([key]) => key === "name")?.[1] ?? user;
  if (typeof renamed !== "string" || !renamed.trim())
    return { ok: false, message: "A valid user name is required." };
  let writeAttempted = false;
  try {
    for (const [menu, name] of [
      ["user", user],
      ["profile", profile],
    ]) {
      const count = await executeMikrotikCommand(
        new Cmd(`/user-manager ${menu} print count-only where`).set("name", name).build(),
        ctx,
      );
      if (count.trim() !== "1")
        return {
          ok: false,
          message: `The selected ${menu} could not be verified on this device. Refresh before saving.`,
        };
    }
    let rows = await assignments(ctx, user);
    if (rows.filter(active).length > 1)
      return {
        ok: false,
        message: "Multiple active profiles were returned. Review Assignments before saving.",
      };
    const eligible = rows.filter((row) => row.profile === profile && row.state !== "used");
    let target = eligible.find(active) ?? (eligible.length === 1 ? eligible[0] : undefined);
    if (!target && eligible.length > 1)
      return {
        ok: false,
        message: "Multiple pending assignments use this profile. Review Assignments before saving.",
      };

    const write = async (command: string) => {
      writeAttempted = true;
      const output = await executeMikrotikCommand(command, ctx);
      if (commandUnsupported(output) || looksLikeError(output))
        throw new Error("Router rejected update");
    };
    if (pairs.length) {
      const changes = new Cmd("");
      for (const [key, value] of pairs) changes.set(key, value);
      writeAttempted = true;
      const limit = pairs.find(([key]) => key === "shared-users")?.[1];
      if (!(await editUmRecord(ctx, "user", user, renamed, changes, limit, group)))
        throw new Error("User update unconfirmed");
    }
    // A rename updates RouterOS references. Re-read before using any assignment ID.
    rows = await assignments(ctx, renamed);
    if (target) {
      const targetId = target[".id"];
      target = rows.find(
        (row) => row[".id"] === targetId && row.profile === profile && row.state !== "used",
      );
      if (!target) throw new Error("Assignment changed during save");
    } else {
      // Another writer may have assigned this profile since the preflight; never add a duplicate.
      if (rows.some((row) => row.profile === profile && row.state !== "used"))
        throw new Error("Assignments changed during save");
      const previousIds = new Set(rows.map((row) => row[".id"]));
      writeAttempted = true;
      const created = await createManagerLink(ctx, { user: renamed, profile });
      if (!created.ok) throw new Error(created.message);
      rows = await assignments(ctx, renamed);
      const added = rows.filter(
        (row) => !previousIds.has(row[".id"]) && row.profile === profile && row.state !== "used",
      );
      if (added.length !== 1) throw new Error("New assignment could not be verified");
      target = added[0];
    }
    if (!active(target)) {
      const selector = new Cmd("find where")
        .set(".id", target[".id"])
        .raw("and")
        .raw(referenceCondition("user", renamed))
        .raw("and")
        .raw(referenceCondition("profile", profile))
        .build();
      await write(
        new Cmd("/user-manager user-profile activate-user-profile").raw(`[${selector}]`).build(),
      );
    }
    const current = (await assignments(ctx, renamed)).filter(active);
    if (
      current.length !== 1 ||
      current[0][".id"] !== target[".id"] ||
      current[0].profile !== profile
    )
      throw new Error("Activation could not be verified");
    return {
      ok: true,
      message: `User saved. Active profile: ${profile}. Existing connections may need to reconnect for new limits.`,
    };
  } catch {
    return writeAttempted
      ? {
          ok: false,
          reviewRequired: true,
          message:
            "Save could not be fully confirmed. User settings or profile assignments may have changed. Refresh Users and check Assignments before trying again; no automatic retry was made.",
        }
      : {
          ok: false,
          message:
            "Could not verify this user's profile assignments. No changes were made. Check connectivity and refresh before saving.",
        };
  }
}
