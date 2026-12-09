import { disconnectProxyUser } from "../core/proxy-client-control";
import { ProxyFileError } from "../core/proxy-files";
import { blockNativeOpenVpn, releaseNativeOpenVpn } from "./openvpn-native";
import { assignedIdentity, checksRetirement, ensureReplacement } from "./vpn-retirement";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createContext } from "../core/context";
import { getDevice } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import {
  accountMtproxyLinks,
  listMtproxy,
  mutateMtproxy,
  retirePortalTelegram,
} from "../mtproxy/service";
import {
  hasEnabledPortalAccount,
  portalProtocols,
  readPortalAccess,
} from "../observability/portal-access";
import type { PortalProtocol } from "../observability/portal-access";
import { setSocksAccess } from "../socks5/access";
import { accountProfile, disconnectAccountOpenVpn, syncAccountWireGuardPeer } from "./account";
import { AccountError, assertAccount, hasAccountVpnProfile } from "./account-storage";
import {
  activity,
  boundLimit,
  chargedStates,
  maxPortalLimit,
  ownerResource,
  portalCapacity,
  recordPortalActivity,
  resourceDb,
  resourceFields,
  resourceStoreMayExist,
} from "./resource-store";
import type { PortalActor, PortalResource } from "./resource-store";
import { publishWhatsAppResource } from "./whatsapp-resource";
export {
  portalLimitSummary,
  portalOperations,
  setPortalQuota,
  recordPortalActivity,
  portalActions,
} from "./resource-store";
export type { PortalResource, PortalActivity, PortalActor, PortalAction } from "./resource-store";

const inputSchema = z.strictObject({
  protocol: z.enum(portalProtocols),
  label: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{Cc}]+$/u),
  requestId: z
    .string()
    .min(16)
    .max(80)
    .regex(/^[a-zA-Z0-9_-]+$/),
});
export type ResourceInput = z.infer<typeof inputSchema>;
async function allowed(device: string, user: string, protocol: PortalProtocol) {
  assertAccount(user);
  if (
    !(await hasEnabledPortalAccount(device, user)) ||
    !(await readPortalAccess(device, user))[protocol]
  )
    throw new AccountError(403, "This account does not have access to the selected service.");
}
function legacyFlag(device: string, id: string) {
  return resourceDb(
    (db) =>
      !!db
        .query<{ legacy: number }, [string, string]>(
          "SELECT legacy FROM portal_resource WHERE device=? AND id=?",
        )
        .get(device, id)?.legacy,
  );
}
// Credentials managed by pre-portal versions are real slots, not free extra Telegram secrets.
const telegramInventory = new Map<
  string,
  { target: unknown; until: number; pending: Promise<void> }
>();
export async function refreshLegacyTelegram(device: string, fresh = false) {
  const target = getDevice(device).mtproxy;
  if (!target) return;
  const cache = telegramInventory.get(device);
  if (!fresh && cache && cache.target === target && cache.until > Date.now()) return cache.pending;
  const pending = (async () => {
    const { users } = await listMtproxy(createContext(undefined, device));
    const now = Date.now();
    const native = new Map(
      users
        .filter((r) => r.enabled && (!r.expiresAt || Date.parse(r.expiresAt) > now))
        .map((row) => [row.username, row]),
    );
    await resourceDb((db) =>
      db
        .transaction(() => {
          const existing = db
            .query<{ id: string; username: string; state: string }, [string]>(
              `SELECT id,username,state FROM portal_resource WHERE device=? AND legacy=1 AND state IN ${chargedStates}`,
            )
            .all(device);
          for (const row of existing) {
            const found = native.get(row.username);
            native.delete(row.username);
            if (row.state !== "active") continue;
            if (!found) {
              db.query("UPDATE portal_resource SET state='revoked',touched=? WHERE id=?").run(
                now,
                row.id,
              );
              activity(db, device, row.username, "resource.revoke", "system", "mtproxy", row.id);
            } else
              db.query("UPDATE portal_resource SET expiresAt=? WHERE id=?").run(
                found.expiresAt ? Date.parse(found.expiresAt) : null,
                row.id,
              );
          }
          for (const row of native.values())
            db.query(
              `INSERT INTO portal_resource(id,device,username,protocol,label,state,createdAt,expiresAt,requestId,touched,legacy) VALUES(?,?,?,'mtproxy','Existing Telegram credential','active',?,?,?,?,1)`,
            ).run(
              randomUUID(),
              device,
              row.username,
              now,
              row.expiresAt ? Date.parse(row.expiresAt) : null,
              randomUUID(),
              now,
            );
        })
        .immediate(),
    );
  })();
  const current = { target, until: Date.now() + 30000, pending };
  telegramInventory.set(device, current);
  try {
    await pending;
  } catch (e) {
    if (telegramInventory.get(device) === current) telegramInventory.delete(device);
    throw e;
  }
}
export function resourceConnectionAllowed(device: string, user: string, protocol: PortalProtocol) {
  if (!resourceStoreMayExist()) return Promise.resolve(true);
  return resourceDb((db) => {
    const row = db
      .query<{ total: number; active: number | null }, [string, string, string]>(
        "SELECT count(*) AS total,sum(state='active') AS active FROM portal_resource WHERE device=? AND username=? AND protocol=?",
      )
      .get(device, user, protocol);
    return !row?.total || !!row.active;
  });
}
export async function listPortalResources(
  device: string,
  user: string,
  allowedProtocols: readonly PortalProtocol[],
) {
  assertAccount(user);
  const unavailable: PortalProtocol[] = [];
  if (allowedProtocols.includes("mtproxy")) {
    try {
      await refreshLegacyTelegram(device);
    } catch {
      unavailable.push("mtproxy");
    }
  }
  return resourceDb((db) =>
    db.transaction(() => {
      const items = db
        .query<PortalResource, [string, string]>(
          `SELECT ${resourceFields} FROM portal_resource WHERE device=? AND username=? AND state IN ${chargedStates} ORDER BY createdAt DESC`,
        )
        .all(device, user)
        .filter((i) => allowedProtocols.includes(i.protocol));
      const limits = Object.fromEntries(
        allowedProtocols.map((p) => [
          p,
          {
            limit: boundLimit(db, device, user, p),
            used: items.filter((i) => i.protocol === p).length,
            maxLimit: maxPortalLimit(p),
          },
        ]),
      );
      return { items, limits, unavailable };
    })(),
  );
}
async function provision(device: string, item: PortalResource) {
  const { username, protocol, id } = item;
  const ctx = createContext(undefined, device);
  if (protocol === "mtproxy") {
    const result = await mutateMtproxy(
      ctx,
      "issue",
      { username, expiresAt: new Date(item.expiresAt!).toISOString() },
      id,
    );
    if (!result.ok) throw new AccountError(503, "Telegram credential could not be confirmed.");
  } else if (protocol === "whatsapp") await publishWhatsAppResource(device, username, id, true);
  else if (protocol === "socks5") await setSocksAccess(ctx, { username, enabled: true });
  else {
    if (!(await hasAccountVpnProfile(device, username, protocol)))
      throw new AccountError(409, "Ask the administrator to assign your VPN profile first.");
    if (protocol === "wireguard") await syncAccountWireGuardPeer(device, username, true);
    else await releaseNativeOpenVpn(device, username);
  }
}
async function retire(device: string, item: PortalResource) {
  const { username, protocol, id } = item;
  if (protocol === "whatsapp") await publishWhatsAppResource(device, username, id, false);
  if (protocol === "mtproxy") {
    if (await legacyFlag(device, id)) await retirePortalTelegram(device, id, username);
    else await retirePortalTelegram(device, id);
  }
  if (protocol === "wireguard") {
    const identity = await resourceDb(
      (db) =>
        db
          .query<{ identity: string | null }, [string]>(
            "SELECT identity FROM portal_resource WHERE id=?",
          )
          .get(id)?.identity,
    );
    if (!identity) throw new AccountError(409, "Missing assigned WireGuard peer identity.");
    const { syncVerifiedPeer, withPeerChange } = await import("./account-wireguard");
    await withPeerChange(device, () => syncVerifiedPeer(device, username, identity, false, true));
  }
  if (protocol === "openvpn") {
    assertDeviceAccess([device], "disconnect_ovpn_session", "DESTRUCTIVE");
    await blockNativeOpenVpn(device, username);
    await disconnectAccountOpenVpn(device, username);
  }
  if (protocol === "socks5") {
    try {
      await setSocksAccess(createContext(undefined, device), { username, enabled: false });
    } catch (e) {
      if (!(e instanceof ProxyFileError) || e.status !== 404) throw e;
    }
    await disconnectProxyUser(device, { protocol, username });
  }
}
export async function issuePortalResource(device: string, user: string, raw: ResourceInput) {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success)
    throw new AccountError(
      400,
      "Use a descriptive connection label and a valid request reference.",
    );
  const { protocol, label, requestId } = parsed.data;
  await allowed(device, user, protocol);
  try {
    return await issueAllowedResource(device, user, { protocol, label, requestId });
  } catch (error) {
    if (error instanceof AccountError && error.status === 422)
      await recordPortalActivity(device, user, "resource.limit", "user", protocol);
    throw error;
  }
}
async function issueAllowedResource(
  device: string,
  user: string,
  { protocol, label, requestId }: ResourceInput,
) {
  if (protocol === "mtproxy") await refreshLegacyTelegram(device, true);
  if (
    (protocol === "wireguard" || protocol === "openvpn") &&
    !(await hasAccountVpnProfile(device, user, protocol))
  )
    throw new AccountError(409, "Ask the administrator to assign your VPN profile first.");
  const identity = checksRetirement(protocol)
    ? await assignedIdentity(device, user, protocol)
    : null;
  if (checksRetirement(protocol) && identity)
    await ensureReplacement(device, user, protocol, identity);
  const { item, create } = await resourceDb((db) =>
    db
      .transaction(() => {
        const previous = db
          .query<PortalResource, [string, string, string]>(
            `SELECT ${resourceFields} FROM portal_resource WHERE device=? AND username=? AND requestId=?`,
          )
          .get(device, user, requestId);
        if (previous) {
          if (
            previous.protocol !== protocol ||
            previous.label !== label ||
            previous.state !== "active"
          )
            throw new AccountError(409, "The previous request is pending or already closed.");
          return { item: previous, create: false };
        }
        const used = db
          .query<{ n: number }, [string, string, string]>(
            `SELECT count(*) n FROM portal_resource WHERE device=? AND username=? AND protocol=? AND state IN ${chargedStates}`,
          )
          .get(device, user, protocol)!.n;
        const capacity = portalCapacity(db, device, protocol);
        if (
          used >= boundLimit(db, device, user, protocol) ||
          (capacity.limit !== null && capacity.used >= capacity.limit)
        )
          throw new AccountError(422, "The active connection limit has been reached.");
        const now = Date.now(),
          id = randomUUID();
        const expiry =
          protocol === "mtproxy"
            ? now + (getDevice(device).mtproxy?.maxCredentialHours ?? 24) * 3600000
            : null;
        db.query(
          `INSERT INTO portal_resource(id,device,username,protocol,label,state,createdAt,expiresAt,requestId,touched,identity) VALUES(?,?,?,?,?,'provisioning',?,?,?,?,?)`,
        ).run(id, device, user, protocol, label, now, expiry, requestId, now, identity);
        return { item: ownerResource(db, device, user, id), create: true };
      })
      .immediate(),
  );
  if (!create) return { item };
  try {
    await provision(device, item);
    if (checksRetirement(protocol) && identity !== (await assignedIdentity(device, user, protocol)))
      throw new AccountError(409, "The assigned profile changed during issuance.");
    await allowed(device, user, protocol);
    return await resourceDb((db) =>
      db
        .transaction(() => {
          const occupied = db
            .query<{ n: number }, [string, string, string]>(
              `SELECT count(*) n FROM portal_resource WHERE device=? AND username=? AND protocol=? AND state IN ${chargedStates}`,
            )
            .get(device, user, protocol)!.n;
          if (occupied > boundLimit(db, device, user, protocol))
            throw new AccountError(422, "The quota changed during issuance.");
          const changed = db
            .query(
              "UPDATE portal_resource SET state='active',touched=? WHERE device=? AND id=? AND state='provisioning'",
            )
            .run(Date.now(), device, item.id).changes;
          if (!changed)
            throw new AccountError(409, "The connection was withdrawn during issuance.");
          activity(db, device, user, "resource.issue", "user", protocol, item.id);
          return { item: ownerResource(db, device, user, item.id) };
        })
        .immediate(),
    );
  } catch (error) {
    await resourceDb((db) =>
      db
        .query(
          "UPDATE portal_resource SET state='revoking',touched=0 WHERE id=? AND device=? AND state='provisioning'",
        )
        .run(item.id, device),
    );
    await revokePortalResource(device, user, item.id, "system", protocol).catch(() => {});
    throw error;
  }
}
export async function openPortalResource(device: string, user: string, id: string) {
  const item = await resourceDb((db) => ownerResource(db, device, user, id));
  const { protocol } = item;
  const check = async () => {
    await allowed(device, user, protocol);
    const cur = await resourceDb((db) => ownerResource(db, device, user, id));
    if (checksRetirement(protocol)) {
      const bound = await resourceDb(
        (db) =>
          db
            .query<{ identity: string }, [string]>(
              "SELECT identity FROM portal_resource WHERE id=?",
            )
            .get(id)?.identity,
      );
      if (bound !== (await assignedIdentity(device, user, protocol)))
        throw new AccountError(
          409,
          "The assigned VPN identity has changed. Retire this connection and create a replacement.",
        );
    }
    if (cur.state !== "active" || (cur.expiresAt !== null && cur.expiresAt <= Date.now()))
      throw new AccountError(409, "This connection is no longer active.");
  };
  await check();
  const data =
    protocol === "mtproxy"
      ? await (async () => {
          const links = await accountMtproxyLinks(
            device,
            user,
            (await legacyFlag(device, id)) ? undefined : id,
            false,
          );
          return {
            protocol,
            filename: "telegram-proxy.txt",
            contentType: "text/plain",
            content: `${links.join("\n")}\n`,
            links,
          };
        })()
      : await accountProfile(device, user, protocol);
  await check();
  await recordPortalActivity(device, user, "resource.open", "user", protocol, id);
  return { ...data, resourceId: id };
}
export async function legacyPortalProfile(device: string, user: string, protocol: PortalProtocol) {
  await allowed(device, user, protocol);
  if (protocol === "mtproxy") await refreshLegacyTelegram(device, true);
  const active = await resourceDb((db) =>
    db
      .query<{ id: string }, [string, string, string, number]>(
        "SELECT id FROM portal_resource WHERE device=? AND username=? AND protocol=? AND state='active' AND (expiresAt IS NULL OR expiresAt>?) ORDER BY createdAt,id LIMIT 1",
      )
      .get(device, user, protocol, Date.now()),
  );
  const id =
    active?.id ??
    (
      await issuePortalResource(device, user, {
        protocol,
        label: "Personal connection",
        requestId: randomUUID(),
      })
    ).item.id;
  return openPortalResource(device, user, id);
}
export async function revokePortalResource(
  device: string,
  user: string,
  id: string,
  actor: PortalActor = "user",
  expectedProtocol?: PortalProtocol,
) {
  assertAccount(user);
  const claim = await resourceDb((db) =>
    db
      .transaction(() => {
        const item = ownerResource(db, device, user, id);
        if (expectedProtocol && expectedProtocol !== item.protocol)
          throw new AccountError(404, "Connection not found.");
        if (item.state === "revoked" || item.state === "expired") return { item, work: false };
        const now = Date.now();
        const lock = db
          .query(
            "UPDATE portal_resource SET state='revoking',touched=? WHERE id=? AND (state='active' OR touched<?)",
          )
          .run(now, id, now - 180000).changes;
        if (!lock) throw new AccountError(409, "A gateway operation is already in progress.");
        return { item, work: true };
      })
      .immediate(),
  );
  if (!claim.work) return { item: claim.item };
  try {
    await retire(device, claim.item);
  } catch (error) {
    await resourceDb((db) =>
      db.query("UPDATE portal_resource SET touched=0 WHERE id=? AND state='revoking'").run(id),
    );
    throw error;
  }
  return resourceDb((db) =>
    db
      .transaction(() => {
        const expired = claim.item.expiresAt !== null && claim.item.expiresAt <= Date.now();
        db.query("UPDATE portal_resource SET state=?,touched=? WHERE id=?").run(
          expired ? "expired" : "revoked",
          Date.now(),
          id,
        );
        activity(db, device, user, "resource.revoke", actor, claim.item.protocol, id);
        return { item: ownerResource(db, device, user, id) };
      })
      .immediate(),
  );
}
/** Recover charged reservations after crashes and remove native credentials when the RADIUS principal or policy is withdrawn. */
export async function reconcilePortalResources(device: string) {
  if (!resourceStoreMayExist()) return;
  const rows = await resourceDb((db) =>
    db
      .query<PortalResource, [string]>(
        `SELECT ${resourceFields} FROM portal_resource WHERE device=? AND state IN ${chargedStates} ORDER BY touched`,
      )
      .all(device),
  );
  const eligible = new Map<string, Partial<Record<PortalProtocol, boolean>>>();
  for (const item of rows) {
    try {
      if (item.state === "active" && (item.expiresAt === null || item.expiresAt > Date.now())) {
        let access = eligible.get(item.username);
        if (!access) {
          try {
            access = (await hasEnabledPortalAccount(device, item.username))
              ? await readPortalAccess(device, item.username)
              : {};
          } catch (e) {
            if ((e as { status?: number }).status !== 404) throw e;
            access = {};
          }
          eligible.set(item.username, access);
        }
        if (access[item.protocol]) continue;
      }
      await revokePortalResource(device, item.username, item.id, "system", item.protocol);
    } catch {
      /* Retry transient router and store failures without freeing the charged slot. */
    }
  }
}

export async function withdrawProtocolResources(
  device: string,
  user: string,
  protocol: PortalProtocol,
) {
  if (!resourceStoreMayExist()) return;
  const ids = await resourceDb((db) =>
    db
      .query<{ id: string }, [string, string, string]>(
        `SELECT id FROM portal_resource WHERE device=? AND username=? AND protocol=? AND state IN ${chargedStates}`,
      )
      .all(device, user, protocol),
  );
  let failure: unknown;
  for (const { id } of ids) {
    try {
      await revokePortalResource(device, user, id, "system", protocol);
    } catch (error) {
      failure = error;
    }
  }
  if (failure) throw failure;
}

/** Retire an administrator-assigned file even if it was distributed before the resource inventory existed. */
export async function retireAssignedVpnProfile(
  device: string,
  user: string,
  protocol: "wireguard" | "openvpn",
) {
  if (!(await hasAccountVpnProfile(device, user, protocol))) return;
  const identity = await assignedIdentity(device, user, protocol);
  await resourceDb((db) =>
    db
      .transaction(() => {
        const prior = db
          .query(
            "SELECT id FROM portal_resource WHERE device=? AND username=? AND protocol=? AND identity=?",
          )
          .get(device, user, protocol, identity);
        if (!prior) {
          const id = randomUUID(),
            now = Date.now();
          db.query(
            `INSERT INTO portal_resource(id,device,username,protocol,label,state,createdAt,requestId,touched,identity) VALUES(?,?,?,?,'Assigned VPN profile','active',?,?,?,?)`,
          ).run(id, device, user, protocol, now, id, now, identity);
        }
      })
      .immediate(),
  );
  await withdrawProtocolResources(device, user, protocol);
}
