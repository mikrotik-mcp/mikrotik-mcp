import {
  telegramResourceName,
  telegramOwners,
  sumTelegramCounters,
} from "../proxy-portal/telegram-accounting";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { DeviceConfig } from "../config";
import { createContext } from "../core/context";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { parseProxySessionSnapshot } from "../core/proxy-session-audit";
import { Cmd } from "../core/routeros";
import { getDevice, listDevices, resolveDeviceName } from "../core/runtime";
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

// Telemt namespaces are derived from public registry keys, including when a caller
// selected a device through a display label or an implicit default.
function mtproxyDeviceName(name?: string): string {
  const selected = resolveDeviceName(name);
  const key = listDevices().names.find((entry) => entry === selected);
  if (!key) throw new MtproxyError(404, "The selected device is unavailable.");
  return key;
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
  bounded?: "metrics" | "audit",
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
      // Telemt may reload the admin listener after a write. Each RPC uses a new connection.
      keepalive: false,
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
  let payload: unknown;
  if (bounded) {
    // Limit both endpoints while streaming; neither requires a Content-Length header.
    const reader = res.body?.getReader();
    if (!reader) throw new MtproxyError(502, "Telemt returned an empty response.");
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 8 * 1024 * 1024)
          throw new MtproxyError(502, "Telemt response exceeds the read limit.");
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    const text = Buffer.concat(chunks).toString("utf8");
    if (bounded === "metrics") return { data: text, revision: undefined, pending: false };
    try {
      payload = JSON.parse(text);
    } catch {
      throw new MtproxyError(502, "Telemt returned an invalid session audit.");
    }
  } else {
    payload = await res.json().catch(() => null);
  }
  const envelope = z
    .object({ ok: z.literal(true), data: z.unknown(), revision: z.string().optional() })
    .safeParse(payload);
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

function accountName(device: string, id: string) {
  const prefix = prefixOf(device);
  if (!id.startsWith(prefix)) return null;
  const suffix = id.slice(prefix.length);
  const name = Buffer.from(suffix, "base64url").toString("utf8");
  return username.safeParse(name).success && Buffer.from(name).toString("base64url") === suffix
    ? name
    : null;
}

/** Older Telemt images keep their normal access-management and metrics APIs. */
export async function mtproxyDisconnectSupported(name: string): Promise<boolean> {
  const device = mtproxyDeviceName(name);
  const target = getDevice(device).mtproxy;
  if (!target || !canManage(device, "users")) return false;
  const guard = () => requireCurrentTarget(device, "users", target);
  try {
    const response = await request(
      target,
      "/v1/mcp/session-control",
      "GET",
      undefined,
      undefined,
      guard,
    );
    guard();
    return z.object({ version: z.literal(1), writable: z.literal(true) }).safeParse(response.data)
      .success;
  } catch (error) {
    if (error instanceof MtproxyError && error.status === 404) return false;
    throw error;
  }
}

/** Cancel the current owners for one device-scoped native Telegram credential. */
export async function disconnectMtproxySessions(name: string, username: string): Promise<void> {
  const device = mtproxyDeviceName(name);
  const input = accountInput.parse({ username });
  const ids = await telegramOwners(device, input.username, true);
  const nativeIds = [credentialId(device, input.username), ...ids.keys()];
  for (const id of nativeIds) {
    try {
      await disconnectNativeSessions(device, id);
    } catch (error) {
      if (!(error instanceof MtproxyError && error.status === 404 && nativeIds.length > 1))
        throw error;
    }
  }
}
async function disconnectNativeSessions(device: string, id: string) {
  const target = getDevice(device).mtproxy;
  if (!target) throw new MtproxyError(409, "MTProxy is not configured.");
  const guard = () => {
    assertDeviceAccess([device], "disconnect_proxy_user", "WRITE");
    requireCurrentTarget(device, "users", target);
  };
  guard();
  if (!(await mtproxyDisconnectSupported(device))) {
    throw new MtproxyError(409, "This Telemt installation does not support session disconnect.");
  }
  try {
    const response = await request(
      target,
      `/v1/users/${id}/disconnect`,
      "POST",
      undefined,
      undefined,
      guard,
    );
    guard();
    if (
      !z
        .object({ username: z.literal(id), signalled: z.number().int().nonnegative() })
        .safeParse(response.data).success
    )
      throw new UnconfirmedWrite();
  } catch (error) {
    if (error instanceof UnconfirmedWrite)
      throw new MtproxyError(
        502,
        "Disconnect could not be confirmed. Refresh the connected users before retrying.",
      );
    throw error;
  }
}

/** Return authenticated sessions owned by the selected router's User Manager namespace. */
export async function readMtproxySessionAudit(name: string) {
  const device = mtproxyDeviceName(name);
  const target = getDevice(device).mtproxy;
  if (!target) return null;
  const guard = () => requireCurrentTarget(device, "users", target);
  let raw: unknown;
  try {
    raw = (
      await request(target, "/v1/mcp/session-audit", "GET", undefined, undefined, guard, "audit")
    ).data;
  } catch (error) {
    guard();
    if (error instanceof MtproxyError && error.status === 404) return null;
    throw error;
  }
  guard();
  const snapshot = parseProxySessionSnapshot(raw, "mtproxy");
  const aliases = snapshot.sessions.some((s) => s.username?.startsWith("pa-"))
    ? await telegramOwners(device)
    : new Map<string, string>();
  const sessions = snapshot.sessions.flatMap((session) => {
    const username =
      session.username && (aliases.get(session.username) ?? accountName(device, session.username));
    return username ? [{ ...session, username }] : [];
  });
  return { ...snapshot, sessions };
}

export async function readMtproxyUsage(name: string) {
  const device = mtproxyDeviceName(name);
  const target = getDevice(device).mtproxy;
  if (!target?.usageMetrics)
    throw new MtproxyError(409, "Telemt usage metrics are not configured.");
  const guard = () => requireCurrentTarget(device, "users", target);
  const result = await request(target, "/metrics", "GET", undefined, undefined, guard, "metrics");
  guard();
  const aliases = await telegramOwners(device);
  const sample = parseMtproxyUsage(device, String(result.data), aliases);
  if (aliases.size)
    sample.users = await sumTelegramCounters(device, sample.uptimeMs, sample.users, aliases);
  return sample;
}

export function parseMtproxyUsage(
  device: string,
  raw: string,
  aliases = new Map<string, string>(),
) {
  const uptime = /^telemt_uptime_seconds (\d+(?:\.\d+)?)\s*$/m.exec(raw);
  const emitted =
    /^telemt_telemetry_user_series_users\{family="stats",status="emitted"\} (\d+)\s*$/m.exec(raw);
  if (
    !uptime ||
    !emitted ||
    !/^telemt_telemetry_user_enabled 1\s*$/m.test(raw) ||
    !/^telemt_telemetry_user_series_users\{family="stats",status="suppressed"\} 0\s*$/m.test(raw)
  )
    throw new MtproxyError(502, "Complete per-user Telemt metrics are unavailable.");
  const rows = new Map<
    string,
    Partial<Record<"connections" | "activeConnections" | "uploadBytes" | "downloadBytes", number>>
  >();
  const keys = {
    connections_total: "connections",
    connections_current: "activeConnections",
    octets_from_client_total: "uploadBytes",
    octets_to_client_total: "downloadBytes",
  } as const;
  const seen = new Set<string>();
  const lines =
    /^telemt_user_(connections_total|connections_current|octets_from_client_total|octets_to_client_total)\{user="([A-Za-z0-9_.-]+)"\} (\d+)\s*$/gm;
  for (const match of raw.matchAll(lines)) {
    seen.add(match[2]!);
    const name = aliases.has(match[2]!) ? match[2]! : accountName(device, match[2]!);
    if (!name) continue;
    const key = keys[match[1] as keyof typeof keys];
    const row = rows.get(name) ?? {};
    const value = Number(match[3]);
    if (row[key] !== undefined || !Number.isSafeInteger(value))
      throw new MtproxyError(502, "Invalid Telemt account counter.");
    row[key] = value;
    rows.set(name, row);
  }
  if (seen.size !== Number(emitted[1]))
    throw new MtproxyError(502, "Telemt did not return counters for all emitted users.");
  const users = Array.from(rows, ([username, row]) => {
    const { connections, activeConnections, uploadBytes, downloadBytes } = row;
    if (
      connections === undefined ||
      activeConnections === undefined ||
      uploadBytes === undefined ||
      downloadBytes === undefined
    )
      throw new MtproxyError(502, "Incomplete Telemt account counters.");
    return { username, connections, activeConnections, uploadBytes, downloadBytes };
  });
  return { uptimeMs: Number(uptime[1]) * 1000, users };
}

function requireRevision(revision: string | undefined) {
  if (!revision || !/^[a-f\d]{64}$/i.test(revision))
    throw new MtproxyError(502, "Telemt did not return a valid revision for this credential.");
  return revision;
}

async function confirmAfterWrite<T>(error: unknown, confirm: () => Promise<T>): Promise<T> {
  if (!(error instanceof UnconfirmedWrite)) throw error;
  try {
    return await confirm();
  } catch {
    throw error;
  }
}

function evidenceGuard(device: string, target: Target, writeGuard: () => void) {
  return () => {
    writeGuard();
    requireCurrentTarget(device, "users", target);
  };
}

async function deleteCredential(
  device: string,
  target: Target,
  id: string,
  guard: () => void,
  revision?: string,
) {
  try {
    const result = await request(target, `/v1/users/${id}`, "DELETE", undefined, revision, guard);
    const deleted = validate(
      z.object({ username: z.literal(id), in_runtime: z.boolean() }),
      result.data,
    );
    return { ok: true, pending: result.pending || deleted.in_runtime };
  } catch (error) {
    return confirmAfterWrite(error, async () => {
      const readGuard = evidenceGuard(device, target, guard);
      // A 404 can also mean the endpoint is unavailable. Only a complete, authenticated
      // list at a real configuration revision can establish that this credential is absent.
      const list = await request(target, "/v1/users", "GET", undefined, undefined, readGuard);
      requireRevision(list.revision);
      if (validate(z.array(userInfo), list.data).some((user) => user.username === id)) throw error;
      readGuard();
      return { ok: true, pending: true };
    });
  }
}

/** Confirm absence on the router again after reading this exact Telemt revision. */
export async function revokeInactiveCredential(
  ctx: ToolContext,
  target: Target,
  name: string,
  isRunning: () => boolean,
) {
  const device = mtproxyDeviceName(ctx.device);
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
  await deleteCredential(device, target, id, guard, revision);
  return inactive;
}

export async function listMtproxy(ctx: ToolContext) {
  const device = mtproxyDeviceName(ctx.device);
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
  const users = validate(z.array(userInfo), data).flatMap((row) => {
    const name = accountName(device, row.username);
    if (name === null) return [];
    return [{ username: name, enabled: row.enabled, expiresAt: row.expiration_rfc3339 ?? null }];
  });
  return { configured: true, users, ...access };
}

/** Reads the current links for a single verified RADIUS identity without rotating its secret. */
export async function accountMtproxyLinks(
  device: string,
  name: string,
  resourceId?: string,
  createMissing = true,
) {
  accountInput.parse({ username: name });
  const ctx = createContext(undefined, device);
  const target = getDevice(device).mtproxy;
  if (!target) throw new MtproxyError(404, "MTProxy is not configured.");
  const guard = () => requireCurrentTarget(device, "users", target);
  guard();
  if (!(await hasAccount(ctx, name, false))) throw new MtproxyError(403, "Account unavailable.");
  const id = resourceId ? telegramResourceName(device, resourceId) : credentialId(device, name);
  const read = () => request(target, `/v1/users/${id}`, "GET", undefined, undefined, guard);
  let result;
  try {
    result = await read();
  } catch (error) {
    if (!createMissing || resourceId || !(error instanceof MtproxyError) || error.status !== 404)
      throw error;
    const expiresAt = new Date(
      Date.now() + (target.maxCredentialHours ?? defaultCredentialHours) * hour,
    ).toISOString();
    try {
      const issued = await mutateMtproxy(ctx, "issue", { username: name, expiresAt });
      if ("links" in issued && issued.links?.length) return issued.links;
    } catch (conflict) {
      // Parallel first downloads may both see a missing key. Only read the winner's credential.
      if (!(conflict instanceof MtproxyError) || conflict.status !== 409) throw conflict;
    }
    result = await read();
  }
  const user = validate(
    userInfo.extend({ username: z.literal(id), links: encodedLinks }),
    result.data,
  );
  guard();
  if (
    !user.enabled ||
    (user.expiration_rfc3339 != null && !(Date.parse(user.expiration_rfc3339) > Date.now()))
  )
    throw new MtproxyError(403, "This Telegram credential has expired or was disabled.");
  const links = [
    ...new Set([...user.links.secure, ...user.links.classic, ...user.links.tls]),
  ].filter((link) => {
    const value = URL.parse(link)?.searchParams.get("secret") ?? "";
    const key = value.length === 32 ? value : value.slice(2, 34);
    return /^[a-f0-9]{32}$/i.test(key) && verifyLink(link, key);
  });
  if (!links.length) throw new MtproxyError(409, "There are no client links for this credential.");
  return links;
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
  resourceId?: string,
) {
  const device = mtproxyDeviceName(ctx.device);
  if (!canManage(device, action))
    throw new MtproxyError(403, "Credential management is outside the current access scope.");
  const target = getDevice(device).mtproxy;
  if (!target)
    throw new MtproxyError(409, "The private Telemt API is not configured for this router.");
  const input = (action === "issue" || action === "expiry" ? expiryInput : accountInput).parse(raw);
  const name = input.username;
  const id = resourceId ? telegramResourceName(device, resourceId) : credentialId(device, name);
  const guard = () => requireCurrentTarget(device, action, target);
  const path = `/v1/users/${id}`;
  if (action === "revoke") return deleteCredential(device, target, id, guard);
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
  const readGuard = evidenceGuard(device, target, guard);
  if (action === "expiry") {
    const confirmExpiry = (data: unknown) => {
      const user = validate(userInfo.extend({ username: z.literal(id) }), data);
      if (!user.expiration_rfc3339 || Date.parse(user.expiration_rfc3339) !== Date.parse(until!))
        throw new MtproxyError(502, "Telemt did not confirm the requested expiration.");
    };
    try {
      const result = await request(
        target,
        path,
        "PATCH",
        { expiration_rfc3339: until },
        undefined,
        guard,
      );
      confirmExpiry(result.data);
      return { ok: true, pending: result.pending };
    } catch (error) {
      return confirmAfterWrite(error, async () => {
        const observed = await request(target, path, "GET", undefined, undefined, readGuard);
        requireRevision(observed.revision);
        confirmExpiry(observed.data);
        readGuard();
        return { ok: true, pending: true };
      });
    }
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
    return confirmAfterWrite(error, async () => {
      const confirmed = await request(target, path, "GET", undefined, undefined, readGuard);
      requireRevision(confirmed.revision);
      const links = credentialLinks(confirmed.data, id, key, expectedExpiry, maxLifetime);
      if (!(await hasAccount({ ...ctx, device }, name, false))) throw error;
      readGuard();
      // GET confirms the persisted credential; the original hot-reload acknowledgement was lost.
      return { ok: true, pending: true, links };
    });
  }
}

/** Confirm both the persistent credential and existing sockets have been retired before recording success. */
export async function retirePortalTelegram(selected: string, id: string, legacyUser?: string) {
  if (!selected) throw new MtproxyError(404, "The selected device is unavailable.");
  const device = mtproxyDeviceName(selected);
  const native = legacyUser ? credentialId(device, legacyUser) : telegramResourceName(device, id),
    target = getDevice(device).mtproxy;
  if (!target) throw new MtproxyError(409, "MTProxy is not configured.");
  const guard = () => {
    requireCurrentTarget(device, "users", target);
    requireCurrentTarget(device, "revoke", target);
  };
  const list = await request(target, "/v1/users", "GET", undefined, undefined, guard);
  requireRevision(list.revision);
  const exists = validate(z.array(userInfo), list.data).some((row) => row.username === native);
  if (exists) {
    const path = `/v1/users/${native}`;
    const before = await request(target, path, "GET", undefined, undefined, guard);
    validate(userInfo.extend({ username: z.literal(native) }), before.data);
    // Deny new logins even if this relay cannot acknowledge closing its current streams.
    let closeFailed = false;
    try {
      await disconnectNativeSessions(device, native);
    } catch {
      closeFailed = true;
    }
    const result = await deleteCredential(
      device,
      target,
      native,
      guard,
      requireRevision(before.revision),
    );
    if (result.pending) throw new MtproxyError(409, "Telegram is applying the revocation.");
    if (!closeFailed) return;
  }
  const audit = await request(
    target,
    "/v1/mcp/session-audit",
    "GET",
    undefined,
    undefined,
    guard,
    "audit",
  );
  const snapshot = parseProxySessionSnapshot(audit.data, "mtproxy");
  if (
    snapshot.sessions.some((session) => session.username === native && session.state === "active")
  )
    throw new MtproxyError(409, "Telegram streams are still closing.");
}
