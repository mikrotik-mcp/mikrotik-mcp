import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { DeviceConfig } from "../config";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd } from "../core/routeros";
import { getDevice, resolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { resolveSecret } from "../core/secret-ref";

export class MtproxyError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

class UnconfirmedWrite extends MtproxyError {
  constructor() {
    super(
      502,
      "Telemt may have applied the change. Refresh the credential list before trying again. If a credential exists and its link is missing, rotate its secret.",
    );
  }
}

export const operations = {
  users: { name: "list_mtproxy_users", risk: "READ" },
  issue: { name: "issue_mtproxy_user", risk: "WRITE" },
  rotate: { name: "rotate_mtproxy_user_secret", risk: "DESTRUCTIVE" },
  expiry: { name: "update_mtproxy_user_expiry", risk: "WRITE_IDEMPOTENT" },
  revoke: { name: "revoke_mtproxy_user", risk: "DESTRUCTIVE" },
} as const;
export type MtproxyAction = keyof typeof operations;
const hour = 3_600_000;
const defaultCredentialHours = 24;
const username = z
  .string()
  .min(1)
  .refine(
    (name) => Buffer.byteLength(name) <= 35 && !/[\p{Cc}]/u.test(name),
    "Use an account name of up to 35 UTF-8 bytes without control characters.",
  );
const expiresAt = z.iso
  .datetime({ offset: true })
  .describe("Future RFC 3339 expiration within the configured maximum credential lifetime.");
export const accountInput = z.strictObject({ username });
export const expiryInput = z.strictObject({ username, expiresAt });

export function canManage(device: string, action: MtproxyAction) {
  try {
    assertDeviceAccess([device], operations[action].name, operations[action].risk);
    if (action !== "users" && action !== "revoke")
      assertDeviceAccess([device], "get_user_manager_user", "READ");
    return true;
  } catch {
    return false;
  }
}

// The device hash isolates routers sharing a control plane. Base64url reversibly maps
// existing User Manager names, including non-ASCII names, into Telemt's 64-byte ID.
function prefixOf(device: string) {
  return `um-${createHash("sha256").update(device).digest("hex").slice(0, 12)}-`;
}
type Target = NonNullable<DeviceConfig["mtproxy"]>;

async function request(
  target: Target,
  path: string,
  method: string,
  body?: unknown,
  revision?: string,
  beforeSend?: () => void,
) {
  let res: Response;
  const write = method !== "GET";
  let dispatched = false;
  try {
    const token = resolveSecret(target.tokenFrom);
    if (!token || /[\s\p{Cc}]/u.test(token)) throw new Error("Invalid control token.");
    const ca = target.caFile ? await readFile(target.caFile, "utf8") : undefined;
    if (target.caFile && !ca?.includes("-----BEGIN CERTIFICATE-----"))
      throw new Error("Missing PEM certificate in the configured CA file.");
    beforeSend?.();
    dispatched = true;
    res = await fetch(new URL(path, target.apiUrl), {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(revision ? { "if-match": revision } : {}),
      },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(write ? 40_000 : 10_000),
      ...(ca ? { tls: { ca, rejectUnauthorized: true } } : {}),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    if (error instanceof MtproxyError) throw error;
    if (write && dispatched) throw new UnconfirmedWrite();
    throw new MtproxyError(
      502,
      "Cannot reach the private Telemt API. Check its address, token source and TLS trust.",
    );
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    if (write && (res.status >= 500 || res.status === 408)) throw new UnconfirmedWrite();
    if (res.status === 404)
      throw new MtproxyError(404, "MTProxy credential or API endpoint was not found.");
    if (res.status === 409)
      throw new MtproxyError(409, "Telemt reported a conflict. Refresh the user list.");
    throw new MtproxyError(502, `Telemt rejected the operation (HTTP ${res.status}).`);
  }
  const envelope = z
    .object({ ok: z.literal(true), data: z.unknown(), revision: z.string().optional() })
    .safeParse(await res.json().catch(() => null));
  if (!envelope.success) {
    if (write) throw new UnconfirmedWrite();
    throw new MtproxyError(502, "Telemt did not confirm the requested operation.");
  }
  return {
    data: envelope.data.data,
    revision: envelope.data.revision,
    pending: res.status === 202,
  };
}

const userInfo = z.object({
  username: z.string(),
  enabled: z.boolean(),
  expiration_rfc3339: z.string().nullish(),
});
const encodedLinks = z.object({
  classic: z.array(z.string()),
  secure: z.array(z.string()),
  tls: z.array(z.string()),
});
function validate<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success)
    throw new MtproxyError(
      502,
      "Unexpected Telemt response. Refresh the credential list before retrying.",
    );
  return result.data;
}

async function hasAccount(ctx: ToolContext, name: string, disabled: boolean) {
  try {
    assertDeviceAccess([resolveDeviceName(ctx.device)], "get_user_manager_user", "READ");
  } catch {
    throw new MtproxyError(403, "User Manager account lookup is outside the current access scope.");
  }
  const cmd = new Cmd("/user-manager user print count-only where")
    .set("name", name)
    .raw("and")
    .bool("disabled", disabled);
  let count: string;
  try {
    count = (await executeMikrotikCommand(cmd.build(), { ...ctx, risk: "READ" })).trim();
  } catch {
    throw new MtproxyError(503, "Could not verify the User Manager account.");
  }
  if (count === "0") return false;
  if (count !== "1")
    throw new MtproxyError(503, "Could not verify the User Manager account state.");
  return true;
}

function verifyLink(link: string, secret: string) {
  const url = URL.parse(link);
  if (
    !url ||
    url.protocol !== "tg:" ||
    url.host !== "proxy" ||
    url.pathname ||
    url.username ||
    url.password ||
    url.hash
  )
    return false;
  const server = url.searchParams.get("server") ?? "";
  const port = Number(url.searchParams.get("port"));
  const value = url.searchParams.get("secret")?.toLowerCase() ?? "";
  const key = secret.toLowerCase();
  return (
    [...url.searchParams.keys()].length === 3 &&
    !["unknown", "0.0.0.0", "::", "[::]"].includes(server.toLowerCase()) &&
    z.union([z.hostname(), z.ipv4(), z.ipv6()]).safeParse(server).success &&
    Number.isInteger(port) &&
    port > 0 &&
    port <= 65535 &&
    (value === key ||
      value === `dd${key}` ||
      (value.startsWith(`ee${key}`) && value.length > 34 && /^(?:[a-f\d]{2})+$/i.test(value)))
  );
}

function requireCurrentTarget(device: string, action: MtproxyAction, target: Target) {
  if (!canManage(device, action) || getDevice(device).mtproxy !== target)
    throw new MtproxyError(403, "The selected target or its access scope has changed.");
}

function credentialId(device: string, name: string) {
  return prefixOf(device) + Buffer.from(name).toString("base64url");
}

function requireRevision(revision: string | undefined) {
  if (!revision || !/^[a-f\d]{64}$/i.test(revision))
    throw new MtproxyError(502, "Telemt did not return a valid revision for this credential.");
  return revision;
}

async function deleteCredential(target: Target, id: string, guard: () => void, revision?: string) {
  const result = await request(target, `/v1/users/${id}`, "DELETE", undefined, revision, guard);
  const deleted = validate(
    z.object({ username: z.literal(id), in_runtime: z.boolean() }),
    result.data,
  );
  return { ok: true, pending: result.pending || deleted.in_runtime };
}

/** Confirm absence on the router again after reading this exact Telemt revision. */
export async function revokeInactiveCredential(
  ctx: ToolContext,
  target: Target,
  name: string,
  isRunning: () => boolean,
) {
  const device = resolveDeviceName(ctx.device);
  const guard = () => {
    if (!isRunning()) throw new MtproxyError(409, "Reconciliation has stopped.");
    requireCurrentTarget(device, "users", target);
    requireCurrentTarget(device, "revoke", target);
    try {
      assertDeviceAccess([device], "get_user_manager_user", "READ");
    } catch {
      throw new MtproxyError(
        403,
        "User Manager account lookup is outside the current access scope.",
      );
    }
  };
  guard();
  if (await hasAccount(ctx, name, false)) return "enabled";
  const id = credentialId(device, name);
  const before = await request(target, `/v1/users/${id}`, "GET", undefined, undefined, guard);
  validate(userInfo.extend({ username: z.literal(id) }), before.data);
  const revision = requireRevision(before.revision);
  guard();
  const inactive = (await hasAccount(ctx, name, true)) ? "disabled" : "deleted";
  guard();
  if (await hasAccount(ctx, name, false)) return "enabled";
  await deleteCredential(target, id, guard, revision);
  return inactive;
}

export async function listMtproxy(ctx: ToolContext) {
  const device = resolveDeviceName(ctx.device);
  if (!canManage(device, "users"))
    throw new MtproxyError(403, "Credential management is outside the current access scope.");
  const target = getDevice(device).mtproxy;
  const access = {
    maxCredentialHours: target?.maxCredentialHours ?? defaultCredentialHours,
    canIssue: !!target && canManage(device, "issue"),
    canUpdate: !!target && canManage(device, "expiry"),
    canRotate: !!target && canManage(device, "rotate"),
    canRevoke: !!target && canManage(device, "revoke"),
  };
  if (!target) return { configured: false, users: [], ...access };
  const { data } = await request(target, "/v1/users", "GET", undefined, undefined, () =>
    requireCurrentTarget(device, "users", target),
  );
  const prefix = prefixOf(device);
  const users = validate(z.array(userInfo), data).flatMap((row) => {
    if (!row.username.startsWith(prefix)) return [];
    const suffix = row.username.slice(prefix.length);
    const name = Buffer.from(suffix, "base64url").toString("utf8");
    if (!username.safeParse(name).success || Buffer.from(name).toString("base64url") !== suffix)
      return [];
    return [{ username: name, enabled: row.enabled, expiresAt: row.expiration_rfc3339 ?? null }];
  });
  return { configured: true, users, ...access };
}

function credentialLinks(
  data: unknown,
  id: string,
  key: string,
  expectedExpiry: number,
  maxLifetime: number,
) {
  const user = validate(userInfo.extend({ username: z.literal(id), links: encodedLinks }), data);
  const expiry = Date.parse(user.expiration_rfc3339 ?? "");
  if (
    !user.enabled ||
    expiry !== expectedExpiry ||
    expiry <= Date.now() ||
    expiry > Date.now() + maxLifetime
  )
    throw new MtproxyError(
      409,
      "The credential's status or expiration changed. Refresh the list before rotating.",
    );
  const { secure, classic, tls } = user.links;
  const links = [...new Set([...secure, ...classic, ...tls])].filter((link) =>
    verifyLink(link, key),
  );
  if (!links.length)
    throw new MtproxyError(
      502,
      "Telemt returned no matching Telegram link. Check its public link settings and refresh the credential list.",
    );
  return links;
}

export async function mutateMtproxy(
  ctx: ToolContext,
  action: Exclude<MtproxyAction, "users">,
  raw: unknown,
) {
  const device = resolveDeviceName(ctx.device);
  if (!canManage(device, action))
    throw new MtproxyError(403, "Credential management is outside the current access scope.");
  const target = getDevice(device).mtproxy;
  if (!target)
    throw new MtproxyError(409, "The private Telemt API is not configured for this router.");
  const input = (action === "issue" || action === "expiry" ? expiryInput : accountInput).parse(raw);
  const name = input.username;
  const id = credentialId(device, name);
  const guard = () => requireCurrentTarget(device, action, target);
  const path = `/v1/users/${id}`;
  if (action === "revoke") return deleteCredential(target, id, guard);
  const maxHours = target.maxCredentialHours ?? defaultCredentialHours;
  const maxLifetime = maxHours * hour;
  const until = "expiresAt" in input ? String(input.expiresAt) : undefined;
  if (until) {
    const remaining = Date.parse(until) - Date.now();
    if (remaining <= 0 || remaining > maxLifetime)
      throw new MtproxyError(400, `Set an expiration within the next ${maxHours} hours.`);
  }
  if (!(await hasAccount({ ...ctx, device }, name, false)))
    throw new MtproxyError(409, "An existing, enabled User Manager account is required.");
  if (action === "expiry") {
    const result = await request(
      target,
      path,
      "PATCH",
      { expiration_rfc3339: until },
      undefined,
      guard,
    );
    const user = validate(userInfo.extend({ username: z.literal(id) }), result.data);
    if (!user.expiration_rfc3339 || Date.parse(user.expiration_rfc3339) !== Date.parse(until!))
      throw new MtproxyError(502, "Telemt did not confirm the requested expiration.");
    return { ok: true, pending: result.pending };
  }
  let revision: string | undefined;
  let expectedExpiry = Date.parse(until ?? "");
  if (action === "rotate") {
    const before = await request(target, path, "GET", undefined, undefined, guard);
    const user = validate(userInfo.extend({ username: z.literal(id) }), before.data);
    const expiry = Date.parse(user.expiration_rfc3339 ?? "");
    if (
      !user.enabled ||
      !Number.isFinite(expiry) ||
      expiry <= Date.now() ||
      expiry > Date.now() + maxLifetime
    )
      throw new MtproxyError(
        409,
        "Enable the credential and set a valid expiration before rotating it.",
      );
    revision = requireRevision(before.revision);
    expectedExpiry = expiry;
  }
  // Keep the nonce only in this request. A read after a lost response must prove
  // this exact mutation succeeded, even when other administrators rotate concurrently.
  const key = randomBytes(16).toString("hex");
  try {
    const result =
      action === "issue"
        ? await request(
            target,
            "/v1/users",
            "POST",
            { username: id, expiration_rfc3339: until, secret: key },
            undefined,
            guard,
          )
        : await request(target, `${path}/rotate-secret`, "POST", { secret: key }, revision, guard);
    const data = validate(z.object({ secret: z.literal(key), user: z.unknown() }), result.data);
    const links = credentialLinks(data.user, id, key, expectedExpiry, maxLifetime);
    return { ok: true, pending: result.pending, links };
  } catch (error) {
    if (!(error instanceof UnconfirmedWrite)) throw error;
    try {
      const confirmed = await request(target, path, "GET", undefined, undefined, guard);
      const links = credentialLinks(confirmed.data, id, key, expectedExpiry, maxLifetime);
      if (!(await hasAccount({ ...ctx, device }, name, false))) throw error;
      guard();
      // GET confirms the persisted credential; the original hot-reload acknowledgement was lost.
      return { ok: true, pending: true, links };
    } catch (readback) {
      if (readback instanceof MtproxyError && readback.status === 403) throw readback;
      throw error;
    }
  }
}
