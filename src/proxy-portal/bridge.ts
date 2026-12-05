import { serve } from "bun";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { constants, closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { getConfig } from "../core/runtime";
import {
  hasEnabledPortalAccount,
  portalPasskeySubject,
  readPortalAccess,
} from "../observability/portal-access";
import type { OpenVpnHistoryStore } from "../observability/openvpn-history";
import type { ProxyUsageStore } from "../observability/proxy-usage-history";
import { accountOverview, revokeAccountDevice, startAccountWireguardSampler } from "./account";

import {
  issuePortalResource,
  legacyPortalProfile,
  listPortalResources,
  openPortalResource,
  recordPortalActivity,
  resourceConnectionAllowed,
  revokePortalResource,
} from "./resources";

type Stores = { usage?: ProxyUsageStore; openvpn?: OpenVpnHistoryStore };
const protocols = ["openvpn", "wireguard", "mtproxy", "whatsapp", "socks5"] as const;

const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("resources"), username: z.string() }),
  z.strictObject({
    action: z.literal("issueResource"),
    username: z.string(),
    protocol: z.enum(protocols),
    label: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[^\p{Cc}]+$/u),
    requestId: z.uuid(),
  }),
  z.strictObject({ action: z.literal("openResource"), username: z.string(), id: z.uuid() }),
  z.strictObject({ action: z.literal("revokeResource"), username: z.string(), id: z.uuid() }),
  z.strictObject({
    action: z.literal("connectionAccess"),
    username: z.string(),
    protocol: z.literal("openvpn"),
  }),
  z.strictObject({
    action: z.literal("activity"),
    username: z.string(),
    event: z.enum([
      "login",
      "logout",
      "network.renew",
      "session.revoke",
      "passkey.enroll",
      "passkey.remove",
    ]),
    eventId: z.string().regex(/^[a-f0-9]{32}$/),
    at: z.number().int().nonnegative().safe(),
  }),
  z.strictObject({ action: z.literal("access"), username: z.string() }),
  z.strictObject({ action: z.literal("passkeyAccount"), username: z.string() }),
  z.strictObject({ action: z.literal("overview"), username: z.string(), days: z.number().int() }),
  z.strictObject({
    action: z.literal("profile"),
    username: z.string(),
    protocol: z.enum(protocols),
  }),
  z.strictObject({
    action: z.literal("revoke"),
    username: z.string(),
    id: z.string().min(1).max(256),
  }),
]);

function reply(status: number, data: unknown): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/** Only the trusted RADIUS portal may assert the subject. Never mount this on the dashboard port. */
export function portalBridgeHandler(device: string, token: string, stores: Stores) {
  const credential = Buffer.from(`Bearer ${token}`);
  return async (request: Request): Promise<Response> => {
    if (new URL(request.url).pathname !== "/internal/portal" || request.method !== "POST")
      return reply(404, {});
    const received = Buffer.from(request.headers.get("authorization") ?? "");
    if (received.length !== credential.length || !timingSafeEqual(received, credential))
      return reply(401, {});
    let body: z.infer<typeof command>;
    try {
      body = command.parse(await request.json());
    } catch {
      return reply(400, {});
    }
    const username = body?.username;
    if (
      typeof username !== "string" ||
      !username ||
      username.length > 253 ||
      /\p{Cc}/u.test(username)
    )
      return reply(400, {});
    try {
      if (body.action === "activity") {
        await recordPortalActivity(
          device,
          username,
          body.event,
          "user",
          body.event === "network.renew" ? "whatsapp" : undefined,
          undefined,
          { id: body.eventId, at: body.at },
        );
        return reply(200, { ok: true });
      }
      if (!(await hasEnabledPortalAccount(device, username))) return reply(403, {});
      const access = await readPortalAccess(device, username);
      const allowed = protocols.filter((p) => access[p]);
      if (!allowed.length) return reply(403, {});
      if (body.action === "connectionAccess") {
        return reply(200, {
          allowed:
            access[body.protocol] &&
            (await resourceConnectionAllowed(device, username, body.protocol)),
        });
      }
      if (body.action === "resources")
        return reply(200, await listPortalResources(device, username, allowed));
      if (body.action === "issueResource") {
        if (!access[body.protocol]) return reply(403, {});
        return reply(
          200,
          await issuePortalResource(device, username, {
            protocol: body.protocol,
            label: body.label,
            requestId: body.requestId,
          }),
        );
      }
      if (body.action === "openResource") {
        const profile = await openPortalResource(device, username, body.id);
        if (
          !(await hasEnabledPortalAccount(device, username)) ||
          !(await readPortalAccess(device, username))[profile.protocol]
        )
          return reply(403, {});
        return reply(200, profile);
      }
      if (body.action === "revokeResource")
        return reply(200, await revokePortalResource(device, username, body.id));
      if (body.action === "access") return reply(200, { allowed });
      if (body.action === "passkeyAccount")
        return reply(200, { subject: await portalPasskeySubject(device, username), allowed });
      if (body.action === "overview") {
        if (![1, 7, 30, 90].includes(body.days)) return reply(400, {});
        const [overview, resources] = await Promise.all([
          accountOverview(device, username, allowed, stores, body.days),
          listPortalResources(device, username, allowed),
        ]);
        if (!(await hasEnabledPortalAccount(device, username))) return reply(403, {});
        const current = await readPortalAccess(device, username);
        if (allowed.some((protocol) => !current[protocol])) return reply(403, {});
        await recordPortalActivity(device, username, "overview");
        return reply(200, { ...overview, resources });
      }
      if (body.action === "profile") {
        const protocol = allowed.find((p) => p === body.protocol);
        if (!protocol) return reply(403, {});
        const profile = await legacyPortalProfile(device, username, protocol);
        if (
          !(await hasEnabledPortalAccount(device, username)) ||
          !(await readPortalAccess(device, username))[protocol]
        )
          return reply(403, {});
        return reply(200, profile);
      }
      if (body.action === "revoke" && typeof body.id === "string" && body.id.length <= 256) {
        await revokeAccountDevice(device, username, body.id, allowed);
        await recordPortalActivity(device, username, "device.revoke");
        return reply(200, { ok: true });
      }
      return reply(400, {});
    } catch (error) {
      // Responses to the public portal must never include RouterOS errors or profile material.
      const status = (error as { status?: number } | null)?.status;
      return reply(status && [400, 403, 404, 409, 422, 429].includes(status) ? status : 503, {});
    }
  };
}

/** The private bridge credential authorizes requests for every enrolled account. */
export function readBridgeToken(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd);
    if (
      !file.isFile() ||
      file.nlink !== 1 ||
      file.size < 64 ||
      file.size > 66 ||
      (file.mode & 0o077) !== 0 ||
      (process.getuid && file.uid !== 0 && file.uid !== process.getuid())
    )
      throw new Error(
        "Use a private regular file owned by the dashboard process or root for the portal token",
      );
    const token = readFileSync(fd, "utf8");
    if (!/^[0-9a-f]{64}(?:\r?\n)?$/.test(token))
      throw new Error("Portal token must contain 32 random hex-encoded bytes");
    return token.slice(0, 64);
  } finally {
    closeSync(fd);
  }
}

export function startPortalBridge(stores: Stores) {
  const host = process.env.PROXY_PORTAL_BRIDGE_HOST;
  if (!host) return;
  const device = process.env.PROXY_PORTAL_DEVICE ?? getConfig().defaultDevice;
  if (!device || !Object.hasOwn(getConfig().devices, device))
    throw new Error("Unknown PROXY_PORTAL_DEVICE");
  const port = Number(process.env.PROXY_PORTAL_BRIDGE_PORT ?? 9444);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid bridge port");
  const token = readBridgeToken(process.env.PROXY_PORTAL_TOKEN_FILE ?? "");
  const cert = process.env.PROXY_PORTAL_BRIDGE_CERT;
  const key = process.env.PROXY_PORTAL_BRIDGE_KEY;
  if (Boolean(cert) !== Boolean(key) || (!cert && !["127.0.0.1", "::1"].includes(host)))
    throw new Error("Provide both TLS files when binding the portal bridge on the network");
  const server = serve({
    hostname: host,
    port,
    tls: cert && key ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined,
    maxRequestBodySize: 4096,
    idleTimeout: 45,
    fetch: portalBridgeHandler(device, token, stores),
  });
  const stop = startAccountWireguardSampler(device);
  return {
    binding: { device, port, transport: cert ? ("https" as const) : ("http" as const) },
    stop() {
      stop();
      void server.stop(true);
    },
  };
}
