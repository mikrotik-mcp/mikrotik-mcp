/**
 * AAA (RADIUS + User Manager) data layer — structured fetch + mutation helpers
 * shared by the observability dashboard's `/api/aaa/*` routes and the AAA MCP
 * App view. The MCP tools in `radius.ts` / `user-manager.ts` return human text;
 * a UI needs rows + a stable id, so this module parses `print detail` into
 * records, attaches RouterOS's stable `.id` (via `[find]`, zipped in print
 * order), and redacts secrets — one implementation both surfaces call.
 *
 * Mutations are keyed by a STABLE identifier, never the volatile print index:
 *   • RADIUS / user-profiles / sessions → RouterOS `.id` (e.g. `*1`)
 *   • User Manager users/profiles/routers/limitations → their unique `name`
 * Allowed attribute keys are whitelisted per entity so a request can only set
 * the fields the matching tool exposes (never an arbitrary RouterOS option).
 */
import { z } from "zod";
import { portNumber, radiusCreationError, radiusFields } from "../core/schema";
import { exactServiceNames } from "./_service-reset";
import { limitationFields, profileFields, userFields } from "../core/user-manager-fields";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { commandUnsupported, isEmpty, looksLikeError, quoteValue, Cmd } from "../core/routeros";
import { parseKeyValues, parseRecords } from "../core/routeros-parse";
import {
  createManagerLink,
  editUmRecord,
  managerReferences,
  updateUmUserWithProfile,
} from "./um-user-profile";

export const UM_NOT_AVAILABLE =
  "User Manager is not available on this device (the user-manager package is not installed).";

/** A parsed RouterOS record (string values), with secrets already redacted. */
export type AaaRow = Record<string, string>;

/** Result of a mutation, shared by the dashboard (JSON) and the view. */
export interface OpResult {
  ok: boolean;
  message: string;
  /** User exists, but its requested initial profile could not be confirmed. Do not retry creation. */
  created?: boolean;
  /** A multi-step edit may have applied. Refresh instead of blindly resubmitting the draft. */
  reviewRequired?: boolean;
}

/** A read returning rows plus whether the backing package/menu is available. */
export interface AaaList {
  available: boolean;
  rows: AaaRow[];
}

/** RouterOS attribute keys whose values must never be shown to a UI. */
const SECRET_KEYS = new Set(["secret", "password", "shared-secret", "otp-secret"]);
const REDACTED = "••••••";

/** The AAA entities this layer manages — menu path, stable id key, capabilities. */
export interface AaaEntity {
  /** RouterOS menu path, e.g. `user-manager user`. */
  menu: string;
  /** Stable identifier column used to locate a row for mutation. */
  key: ".id" | "name";
  /** Whitelisted attribute keys settable via add/update. */
  fields: string[];
  /** Whether enable/disable (a `disabled` toggle) applies. */
  toggle?: boolean;
  /** Read-only entities (e.g. accounting sessions) reject mutations. */
  readonly?: boolean;
  /** True for User Manager menus (so a missing package is reported nicely). */
  um?: boolean;
}

const RADIUS_FIELDS = [
  "address",
  "secret",
  "service",
  "authentication-port",
  "accounting-port",
  "timeout",
  "radsec-timeout",
  "require-message-auth",
  "src-address",
  "realm",
  "called-id",
  "domain",
  "protocol",
  "certificate",
  "accounting-backup",
  "comment",
  "disabled",
];

const UM_USER_FIELDS = [
  "name",
  "password",
  "group",
  "shared-users",
  "attributes",
  "caller-id",
  "otp-secret",
  "comment",
  "disabled",
];

const UM_PROFILE_FIELDS = [
  "name",
  "name-for-users",
  "validity",
  "price",
  "starts-when",
  "override-shared-users",
  "comment",
];

const UM_ROUTER_FIELDS = [
  "name",
  "address",
  "shared-secret",
  "coa-port",
  "protocol",
  "comment",
  "disabled",
];

const UM_LIMITATION_FIELDS = [
  "name",
  "rate-limit-rx",
  "rate-limit-tx",
  "rate-limit-min-rx",
  "rate-limit-min-tx",
  "rate-limit-burst-rx",
  "rate-limit-burst-tx",
  "rate-limit-burst-threshold-rx",
  "rate-limit-burst-threshold-tx",
  "rate-limit-burst-time-rx",
  "rate-limit-burst-time-tx",
  "rate-limit-priority",
  "download-limit",
  "upload-limit",
  "transfer-limit",
  "uptime-limit",
  "reset-counters-interval",
  "reset-counters-start-time",
  "comment",
];

/** Registry of every manageable AAA entity, keyed by the REST/UI slug. */
export const AAA_ENTITIES: Record<string, AaaEntity> = {
  radius: { menu: "radius", key: ".id", fields: RADIUS_FIELDS, toggle: true },
  "um-users": {
    menu: "user-manager user",
    key: "name",
    fields: UM_USER_FIELDS,
    toggle: true,
    um: true,
  },
  "um-profiles": { menu: "user-manager profile", key: "name", fields: UM_PROFILE_FIELDS, um: true },
  "um-user-profiles": {
    menu: "user-manager user-profile",
    key: ".id",
    fields: ["user", "profile"],
    um: true,
  },
  "um-routers": {
    menu: "user-manager router",
    key: "name",
    fields: UM_ROUTER_FIELDS,
    toggle: true,
    um: true,
  },
  "um-limitations": {
    menu: "user-manager limitation",
    key: "name",
    fields: UM_LIMITATION_FIELDS,
    um: true,
  },
  "um-sessions": { menu: "user-manager session", key: ".id", fields: [], readonly: true, um: true },
};

/** Redact secret-bearing columns in a parsed row for safe display. */
function redactRow(r: AaaRow): AaaRow {
  const out: AaaRow = {};
  for (const [k, v] of Object.entries(r)) out[k] = SECRET_KEYS.has(k) && v ? REDACTED : v;
  return out;
}

/**
 * The ordered list of stable `.id`s for a menu (matches `print` order), via
 * `:put [/<menu> find]`. RouterOS `print detail` doesn't surface `.id`, so we
 * fetch it separately and zip by position — `find` and `print` iterate the same
 * internal list in the same order.
 */
async function idsFor(menu: string, ctx: ToolContext): Promise<string[]> {
  const out = await executeMikrotikCommand(`:put [/${menu} find]`, ctx);
  if (looksLikeError(out) || commandUnsupported(out)) return [];
  return out
    .trim()
    .split(/[;\s]+/)
    .filter(Boolean);
}

/** Build a `[find <key>=<value>]` selector with the value safely quoted. */
function findClause(entity: AaaEntity, id: string): string {
  return `[find ${entity.key}=${quoteValue(id)}]`;
}

/** Reject a slug we don't manage (defence-in-depth for the REST layer). */
function entityFor(slug: string): AaaEntity {
  const e = AAA_ENTITIES[slug];
  if (!e) throw new Error(`Unknown AAA entity '${slug}'.`);
  return e;
}

/** List an entity's rows (with stable `.id` + redacted secrets). */
export async function listAaaEntity(ctx: ToolContext, slug: string): Promise<AaaList> {
  const entity = entityFor(slug);
  const out = await executeMikrotikCommand(`/${entity.menu} print detail`, ctx);
  if (commandUnsupported(out)) return { available: false, rows: [] };
  if (looksLikeError(out))
    throw new Error("Router rejected the AAA read. Check permissions and connectivity.");
  if (isEmpty(out)) return { available: true, rows: [] };
  const rows = parseRecords(out).rows;
  // Attach the stable `.id` (zipped by print order) unless the parser already
  // captured one, then redact any secret columns.
  const ids = await idsFor(entity.menu, ctx);
  return {
    available: true,
    rows: rows.map((r, i) => redactRow({ ...r, ".id": r[".id"] ?? ids[i] ?? "" })),
  };
}

const radiusPort = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(portNumber())
  .describe("Use a port from 1 to 65535.");
const radiusLimits = {
  ...radiusFields,
  "authentication-port": radiusPort,
  "accounting-port": radiusPort,
};

/** Reject invalid AAA form fields before sending a write to RouterOS. */
function checkAaaFields(slug: string, fields: AaaRow): OpResult | undefined {
  const limits =
    slug === "radius"
      ? radiusLimits
      : slug === "um-profiles"
        ? profileFields
        : slug === "um-users"
          ? userFields
          : slug === "um-limitations"
            ? limitationFields
            : undefined;
  if (!limits) return;
  for (const [key, schema] of Object.entries(limits)) {
    const value = fields[key];
    if (value !== undefined && value !== "" && !schema.safeParse(value).success)
      return { ok: false, message: `${key} — ${schema.description}` };
  }
}

/** Keep only whitelisted, non-empty attribute keys for an entity. */
async function pickFields(
  ctx: ToolContext,
  entity: AaaEntity,
  fields: AaaRow,
): Promise<[string, string][] | string> {
  if (entity.menu === "user-manager user" && fields.group !== undefined && fields.group !== "") {
    const refs = await managerReferences(ctx, fields.group);
    if (typeof refs === "string") return refs;
    fields = { ...fields, ...refs };
  }
  return entity.fields
    .filter((k) => fields[k] !== undefined && fields[k] !== "")
    .map((k) => [k, fields[k]] as [string, string]);
}

function applyFields(cmd: Cmd, pairs: [string, string][]): Cmd {
  for (const [k, v] of pairs) cmd.set(k, v);
  return cmd;
}

/** RouterOS or SSH may echo the submitted RADIUS secret on failure. */
async function writeRadius(cmd: string, ctx: ToolContext, message: string): Promise<OpResult> {
  const out = await executeMikrotikCommand(cmd, ctx).catch(() => undefined);
  if (out === undefined || looksLikeError(out) || commandUnsupported(out))
    return {
      ok: false,
      reviewRequired: true,
      message: "RADIUS write unconfirmed. Refresh the table before retrying.",
    };
  return { ok: true, message };
}

/** Create a row from whitelisted fields, optionally assigning a new UM user's initial profile. */
export async function addAaaEntity(
  ctx: ToolContext,
  slug: string,
  fields: AaaRow,
): Promise<OpResult> {
  const entity = entityFor(slug);
  const error = checkAaaFields(slug, fields);
  if (error) return error;
  if (entity.readonly) return { ok: false, message: `${slug} is read-only.` };
  if (slug === "um-user-profiles")
    return createManagerLink(ctx, { user: fields.user, profile: fields.profile });
  // A profile is an assignment, not an attribute accepted by /user-manager user add.
  if (slug === "radius") {
    if (!fields.address) return { ok: false, message: "Supply a RADIUS server address." };
    const message = radiusCreationError({
      protocol: fields.protocol,
      secret: fields.secret,
      certificate: fields.certificate,
      disabled: fields.disabled === "yes",
    });
    if (message) return { ok: false, message };
  }
  const profile = slug === "um-users" ? fields.profile : undefined;
  const assignProfile = profile !== undefined && profile !== "";
  if (assignProfile) {
    if (
      typeof profile !== "string" ||
      !profile.trim() ||
      typeof fields.name !== "string" ||
      !fields.name.trim()
    )
      return { ok: false, message: "A user name and a valid profile name are required." };
    const count = await executeMikrotikCommand(
      new Cmd("/user-manager profile print count-only where").set("name", profile).build(),
      ctx,
    );
    if (commandUnsupported(count)) return { ok: false, message: UM_NOT_AVAILABLE };
    if (count.trim() !== "1")
      return {
        ok: false,
        message:
          "The selected profile could not be found or verified on this device. Refresh profiles before creating the user.",
      };
  }
  const pairs = await pickFields(ctx, entity, fields);
  if (typeof pairs === "string") return { ok: false, message: pairs };
  if (pairs.length === 0) return { ok: false, message: "No fields supplied." };
  if (slug === "um-profiles" && !fields.validity) pairs.push(["validity", "unlimited"]);
  const cmd = applyFields(new Cmd(`/${entity.menu} add`), pairs).build();
  if (slug === "radius" && fields.secret) return writeRadius(cmd, ctx, "Created.");
  const out = await executeMikrotikCommand(cmd, ctx);
  if (commandUnsupported(out)) return { ok: false, message: UM_NOT_AVAILABLE };
  if (looksLikeError(out)) return { ok: false, message: out.trim() };
  if (assignProfile) {
    const partial: OpResult = {
      ok: false,
      created: true,
      message: `User '${fields.name}' was created, but profile '${profile}' could not be confirmed. Check the Assignments tab before assigning it again; do not recreate the user.`,
    };
    try {
      const assigned = await createManagerLink(ctx, { user: fields.name, profile });
      if (!assigned.ok) return partial;
      return { ok: true, message: "User created and profile assigned." };
    } catch {
      // A timeout can happen after the router applied the assignment. Never replay either write.
      return partial;
    }
  }
  return { ok: true, message: "Created." };
}

/** Update a row located by its stable id. */
export async function updateAaaEntity(
  ctx: ToolContext,
  slug: string,
  id: string,
  fields: AaaRow,
): Promise<OpResult> {
  const entity = entityFor(slug);
  const error = checkAaaFields(slug, fields);
  if (error) return error;
  if (entity.readonly) return { ok: false, message: `${slug} is read-only.` };
  const pairs = await pickFields(ctx, entity, fields);
  if (typeof pairs === "string") return { ok: false, message: pairs };
  if (slug === "um-user-profiles")
    return {
      ok: false,
      message:
        "Assignments cannot be edited in place. Review the existing assignment and add the intended profile.",
    };
  if (slug === "um-users" && fields.profile !== undefined && fields.profile !== "")
    return updateUmUserWithProfile(ctx, id, fields.profile, pairs, fields.group || undefined);
  if (pairs.length === 0) return { ok: false, message: "No updates supplied." };
  if (slug === "um-users" || slug === "um-profiles") {
    const user = slug === "um-users";
    const reply = await editUmRecord(
      ctx,
      user ? "user" : "profile",
      id,
      fields.name || id,
      applyFields(new Cmd(""), pairs),
      fields[user ? "shared-users" : "override-shared-users"] || undefined,
      user ? fields.group || undefined : undefined,
    );
    if (reply === null) return { ok: false, message: UM_NOT_AVAILABLE };
    return reply
      ? { ok: true, message: "Updated." }
      : {
          ok: false,
          reviewRequired: true,
          message: "Update unconfirmed. Refresh the table before retrying.",
        };
  }
  const cmd = applyFields(new Cmd(`/${entity.menu} set ${findClause(entity, id)}`), pairs).build();
  if (slug === "radius" && fields.secret) return writeRadius(cmd, ctx, "Updated.");
  const out = await executeMikrotikCommand(cmd, ctx);
  if (commandUnsupported(out)) return { ok: false, message: UM_NOT_AVAILABLE };
  if (looksLikeError(out)) return { ok: false, message: out.trim() };
  return { ok: true, message: "Updated." };
}

/** Permanently remove a row located by its stable id (existence-checked). */
export async function removeAaaEntity(
  ctx: ToolContext,
  slug: string,
  id: string,
): Promise<OpResult> {
  const entity = entityFor(slug);
  if (entity.readonly) return { ok: false, message: `${slug} is read-only.` };
  const count = await executeMikrotikCommand(
    `/${entity.menu} print count-only where ${entity.key}=${quoteValue(id)}`,
    ctx,
  );
  if (commandUnsupported(count)) return { ok: false, message: UM_NOT_AVAILABLE };
  if (count.trim() === "0") return { ok: false, message: `${slug} '${id}' not found.` };
  const out = await executeMikrotikCommand(`/${entity.menu} remove ${findClause(entity, id)}`, ctx);
  if (looksLikeError(out)) return { ok: false, message: out.trim() };
  return { ok: true, message: "Removed." };
}

/** Enable/disable a row via its `disabled` flag (works for every togglable menu). */
export async function toggleAaaEntity(
  ctx: ToolContext,
  slug: string,
  id: string,
  enable: boolean,
): Promise<OpResult> {
  const entity = entityFor(slug);
  if (!entity.toggle) return { ok: false, message: `${slug} cannot be enabled/disabled.` };
  const cmd = new Cmd(`/${entity.menu} set ${findClause(entity, id)}`)
    .set("disabled", enable ? "no" : "yes")
    .build();
  const out = await executeMikrotikCommand(cmd, ctx);
  if (commandUnsupported(out)) return { ok: false, message: UM_NOT_AVAILABLE };
  if (looksLikeError(out)) return { ok: false, message: out.trim() };
  return { ok: true, message: enable ? "Enabled." : "Disabled." };
}

// ── Singletons: RADIUS incoming (CoA) + User Manager settings ────────────────

/** Parse RouterOS singleton settings (`key: value`) into one redacted row. */
function parseSingleton(out: string): AaaRow {
  return redactRow(parseKeyValues(out));
}

export async function getRadiusIncoming(ctx: ToolContext): Promise<AaaRow> {
  const out = await executeMikrotikCommand("/radius incoming print", ctx);
  if (looksLikeError(out)) throw new Error("Unable to read RADIUS incoming settings.");
  return parseSingleton(out);
}

export async function setRadiusIncoming(ctx: ToolContext, fields: AaaRow): Promise<OpResult> {
  if (fields.port && !radiusPort.safeParse(fields.port).success)
    return { ok: false, message: radiusPort.description! };
  if (fields.vrf) {
    const error = await exactServiceNames(ctx, "/radius/incoming", { vrf: fields.vrf });
    if (error) return { ok: false, message: error };
  }
  const cmd = new Cmd("/radius incoming set");
  if (fields.accept !== undefined && fields.accept !== "") cmd.set("accept", fields.accept);
  if (fields.port !== undefined && fields.port !== "") cmd.set("port", fields.port);
  if (fields.vrf) cmd.set("vrf", fields.vrf);
  const built = cmd.build();
  if (!built.includes("=")) return { ok: false, message: "No updates supplied." };
  const out = await executeMikrotikCommand(built, ctx);
  if (looksLikeError(out)) return { ok: false, message: out.trim() };
  return { ok: true, message: "RADIUS incoming (CoA) updated." };
}

export async function resetRadiusCounters(ctx: ToolContext): Promise<OpResult> {
  const out = await executeMikrotikCommand("/radius reset-counters", ctx);
  if (looksLikeError(out)) return { ok: false, message: out.trim() };
  return { ok: true, message: "RADIUS counters reset." };
}

export async function getUmSettings(
  ctx: ToolContext,
): Promise<{ available: boolean; settings: AaaRow }> {
  const out = await executeMikrotikCommand("/user-manager print", ctx);
  if (commandUnsupported(out)) return { available: false, settings: {} };
  if (looksLikeError(out)) throw new Error("Unable to read User Manager settings.");
  return { available: true, settings: parseSingleton(out) };
}

const UM_SETTINGS_FIELDS = [
  "enabled",
  "certificate",
  "radsec-certificate",
  "accounting-port",
  "authentication-port",
  "use-profiles",
];

export async function setUmSettings(ctx: ToolContext, fields: AaaRow): Promise<OpResult> {
  const cmd = new Cmd("/user-manager set");
  let any = false;
  for (const k of UM_SETTINGS_FIELDS) {
    if (fields[k] !== undefined && fields[k] !== "") {
      cmd.set(k, fields[k]);
      any = true;
    }
  }
  if (!any) return { ok: false, message: "No updates supplied." };
  const out = await executeMikrotikCommand(cmd.build(), ctx);
  if (commandUnsupported(out)) return { ok: false, message: UM_NOT_AVAILABLE };
  if (looksLikeError(out)) return { ok: false, message: out.trim() };
  return { ok: true, message: "User Manager settings updated." };
}
