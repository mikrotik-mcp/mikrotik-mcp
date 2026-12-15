import { setPortalCapacity } from "../proxy-portal/resource-store";
import { blockNativeOpenVpn, releaseNativeOpenVpn } from "../proxy-portal/openvpn-native";
import { hasAccountVpnProfile, AccountError } from "../proxy-portal/account-storage";
import { z } from "zod";
import { createContext } from "../core/context";
import { disconnectProxyUser } from "../core/proxy-client-control";
import { ProxyFileError } from "../core/proxy-files";
import { setInput } from "../core/proxy-policy";
import { getDevice, listDevices, tryResolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import {
  disconnectMtproxySessions,
  mtproxyDisconnectSupported,
  listMtproxy,
  MtproxyError,
  mutateMtproxy,
} from "../mtproxy/service";
import { listSocksAccess, setSocksAccess } from "../socks5/access";
import { listWhatsAppAccess, setWhatsAppAccess } from "../whatsapp/access";
import {
  disconnectAccountOpenVpn,
  listAccountVpnProfiles,
  setAccountVpnProfile,
  syncAccountWireGuardPeer,
} from "../proxy-portal/account";
import { DashboardInputError, readOperationBody } from "./bounded-request";
import { recordToolCall } from "./recorder";
import {
  commitPortalPolicy,
  confirmPortalRelayUpdate,
  detectGatewayDrift,
  delayPortalRelayUpdate,
  discoverPortalAccounts,
  managedPortalRules,
  portalInventoryRevision,
  portalPolicyEdit,
  portalPolicySnapshot,
  portalRadiusAccounts,
  portalProtocols,
  readPortalAccess,
} from "./portal-access";
import type { PortalProtocol } from "./portal-access";

import {
  retireAssignedVpnProfile,
  reconcilePortalResources,
  resourceConnectionAllowed,
  withdrawProtocolResources,
  refreshLegacyTelegram,
  portalLimitSummary,
  portalOperations,
  setPortalQuota,
  revokePortalResource,
  recordPortalActivity,
} from "../proxy-portal/resources";
import { assertPortalTelemetry, portalAccountHistory } from "./portal-account-history";
import { portalAtlasAnalytics } from "./portal-atlas-analytics";
import {
  portalAtlasGateway,
  portalGatewayEdit,
  savePortalAtlasGateway,
} from "./portal-atlas-gateway";
import type { PortalBridgeBinding } from "./portal-atlas-gateway";
import type { PortalHistoryStores } from "./portal-account-history";

const protocol = z.enum(portalProtocols);
const profile = z.strictObject({
  protocol: z.enum(["openvpn", "wireguard"]),
  username: setInput.shape.username,
  content: z.string().min(1).max(262144).nullable(),
});
const accountName = setInput.shape.username;
const quota = z.strictObject({
  protocol,
  username: accountName.nullable(),
  limit: z.number().int().min(0).max(32).nullable(),
});
const capacity = z.strictObject({
  protocol,
  limit: z.number().int().nonnegative().safe().nullable(),
});
const issued = z.strictObject({ protocol, username: accountName, id: z.uuid() });
const disconnect = z.strictObject({
  protocol: z.enum(["socks5", "mtproxy", "whatsapp", "openvpn"]),
  username: accountName,
});
const pageOffset = z.coerce.number().int().min(0).max(1_000_000);
const daysWindow = z.coerce
  .number()
  .pipe(z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]));
async function currentOwner(device: string, username: string) {
  const account = (await portalRadiusAccounts(device, username)).find(
    (a) => a.username === username,
  );
  if (!account) throw new DashboardInputError(404, "User Manager account does not exist.");
  if (account.identityChanged)
    throw new DashboardInputError(409, "This username belongs to a different RADIUS identity.");
}
function guardDisconnect(device: string, selected: PortalProtocol) {
  try {
    assertDeviceAccess(
      [device],
      selected === "openvpn" ? "disconnect_ovpn_session" : "disconnect_proxy_user",
      selected === "openvpn" ? "DESTRUCTIVE" : "WRITE",
    );
  } catch {
    throw new DashboardInputError(403, "Disconnect is outside the current dashboard scope.");
  }
}

const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } });
const active = new Set<string>();

function guard(device: string, write = false) {
  try {
    assertDeviceAccess([device], "list_user_manager_users", "READ");
    if (write) assertDeviceAccess([device], "update_user_manager_user", "WRITE_IDEMPOTENT");
  } catch {
    throw new DashboardInputError(
      403,
      "User Manager access is outside the current dashboard scope.",
    );
  }
}

function guardProtocolWrite(device: string, protocol: PortalProtocol) {
  guard(device, true);
  try {
    switch (protocol) {
      case "openvpn":
        assertDeviceAccess([device], "disconnect_ovpn_session", "DESTRUCTIVE");
        break;
      case "wireguard":
        assertDeviceAccess([device], "enable_wireguard_peer", "WRITE_IDEMPOTENT");
        assertDeviceAccess([device], "disable_wireguard_peer", "WRITE_IDEMPOTENT");
        break;
      case "mtproxy":
        assertDeviceAccess([device], "issue_mtproxy_user", "WRITE");
        assertDeviceAccess([device], "revoke_mtproxy_user", "DESTRUCTIVE");
        assertDeviceAccess([device], "disconnect_proxy_user", "WRITE");
        break;
      default:
        assertDeviceAccess([device], `set_${protocol}_user_access`, "WRITE_IDEMPOTENT");
    }
  } catch {
    throw new DashboardInputError(
      403,
      "Gateway access management is outside the current dashboard scope.",
    );
  }
}

async function accountsFor(device: string) {
  guard(device);
  return portalRadiusAccounts(device);
}

type ProfileIndex = ReturnType<typeof listAccountVpnProfiles>;

async function protocolColumn(device: string, selected: PortalProtocol, index?: ProfileIndex) {
  const vpn = selected === "openvpn" || selected === "wireguard";
  const [settings, files, limits] = await Promise.all([
    portalPolicySnapshot({ device, protocol: selected }),
    vpn ? (index ?? listAccountVpnProfiles(device)) : [],
    portalLimitSummary(device, selected).catch(() => undefined),
  ]);
  let canEdit = true;
  try {
    guardProtocolWrite(device, selected);
  } catch {
    canEdit = false;
  }
  return {
    ...settings,
    canEdit,
    profiles: files.filter((file) => file.protocol === selected).map((file) => file.username),
    ...(limits ? { limits } : {}),
  };
}

async function exclusive<T>(device: string, work: () => Promise<T>): Promise<T> {
  if (active.has(device))
    throw new DashboardInputError(409, "The router is applying a portal change. Retry shortly.");
  active.add(device);
  try {
    return await work();
  } finally {
    active.delete(device);
  }
}

async function applyPending(
  device: string,
  protocol: PortalProtocol,
  checkDrift = false,
  limit = 32,
) {
  guardProtocolWrite(device, protocol);
  const ctx = createContext(undefined, device);
  const key = { device, protocol };
  let { pending } = await portalPolicySnapshot(key);
  if (!pending.length && !checkDrift) return;
  let credentials: Set<string> | undefined;
  let gatewayUsers: Map<string, boolean> | undefined;
  if ((checkDrift || pending.length > 1) && (protocol === "whatsapp" || protocol === "socks5")) {
    const current = await (protocol === "socks5" ? listSocksAccess(ctx) : listWhatsAppAccess(ctx));
    if (current.configured) {
      gatewayUsers = new Map(current.users.map((u) => [u.username, u.enabled]));
      if (checkDrift) {
        const native = new Map(gatewayUsers);
        if (protocol === "socks5")
          for (const [username, isEnabled] of native) {
            if (!(await resourceConnectionAllowed(device, username, protocol)) && !isEnabled)
              native.delete(username);
          }
        await detectGatewayDrift(key, native);
      }
    }
  }
  if (protocol === "mtproxy" && getDevice(device).mtproxy) {
    credentials = new Set((await listMtproxy(ctx)).users.map((row) => row.username));
    if (checkDrift)
      await detectGatewayDrift(
        { device, protocol },
        new Map([...credentials].map((name) => [name, true])),
      );
  }
  if (checkDrift) ({ pending } = await portalPolicySnapshot(key));
  if (!pending.length) return;
  // Continue past a single failed account. Every failed write remains durable for the next pass.
  const canDisconnectTelegram =
    protocol === "mtproxy" && credentials?.size && pending.some((p) => credentials?.has(p.username))
      ? await mtproxyDisconnectSupported(device).catch(() => false)
      : false;
  let error: unknown;
  for (const { username, enabled } of pending.slice(0, limit)) {
    try {
      guard(device, true);
      const singleton = protocol === "wireguard" || protocol === "socks5";
      const effective =
        !!enabled && (!singleton || (await resourceConnectionAllowed(device, username, protocol)));
      if (!enabled) await withdrawProtocolResources(device, username, protocol);
      if (gatewayUsers?.get(username) === effective) {
        await confirmPortalRelayUpdate(key, username, enabled);
        continue;
      }
      if (protocol === "openvpn") {
        if (!enabled) {
          if (await hasAccountVpnProfile(device, username, "openvpn"))
            await blockNativeOpenVpn(device, username);
          await disconnectAccountOpenVpn(device, username);
        } else if (await resourceConnectionAllowed(device, username, protocol))
          await releaseNativeOpenVpn(device, username);
      } else if (protocol === "whatsapp")
        await setWhatsAppAccess(ctx, { username, enabled: !!enabled });
      else if (protocol === "socks5") {
        try {
          await setSocksAccess(ctx, { username, enabled: effective });
        } catch (e) {
          if (enabled || !(e instanceof ProxyFileError) || e.status !== 404) throw e;
          // A deleted RADIUS account cannot log in again. Close any already admitted sockets.
          await disconnectProxyUser(device, { protocol, username });
        }
      } else if (protocol === "wireguard")
        await syncAccountWireGuardPeer(device, username, effective);
      else if (protocol === "mtproxy" && !enabled && credentials?.has(username)) {
        let closeFailed = false;
        if (canDisconnectTelegram) {
          try {
            await disconnectMtproxySessions(device, username);
          } catch {
            closeFailed = true;
          }
        }
        const result = await mutateMtproxy(ctx, "revoke", { username });
        if (closeFailed || ("pending" in result && result.pending))
          throw new DashboardInputError(409, "Telemt is applying the credential revocation.");
      }
      await confirmPortalRelayUpdate({ device, protocol }, username, enabled);
    } catch (e) {
      error = e;
      const reason =
        e instanceof ProxyFileError ||
        e instanceof AccountError ||
        e instanceof MtproxyError ||
        e instanceof DashboardInputError
          ? e.message
          : "The gateway could not verify this change.";
      await delayPortalRelayUpdate({ device, protocol }, username, reason);
    }
  }
  if (error)
    throw new DashboardInputError(
      502,
      "Policy saved. One or more gateway updates are pending. Check the proxy or peer configuration and retry.",
    );
}

export function startPortalPolicyReconciliation() {
  let running = false;
  let stopped = false;
  const timer = setInterval(async () => {
    if (running || stopped) return;
    running = true;
    try {
      const byDevice = new Map<string, PortalProtocol[]>();
      for (const key of await managedPortalRules()) {
        const protocols = byDevice.get(key.device) ?? [];
        protocols.push(key.protocol);
        byDevice.set(key.device, protocols);
      }
      for (const device of listDevices().names) {
        if (stopped) break;
        await reconcilePortalResources(device).catch(() => undefined);
      }
      for (const [device, protocols] of byDevice) {
        if (stopped || active.has(device) || !listDevices().names.includes(device)) continue;
        await exclusive(device, async () => {
          guard(device, true);
          const accounts = await accountsFor(device);
          for (const protocol of protocols) {
            if (stopped) break;
            await discoverPortalAccounts({ device, protocol }, accounts);
            await applyPending(device, protocol, true).catch(() => undefined);
          }
        }).catch(() => undefined);
      }
    } catch {
      /* A transient store or router error is retried at the next interval. */
    } finally {
      running = false;
    }
  }, 60_000);
  timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

export async function portalAdminRoutes(
  req: Request,
  url: URL,
  stores: PortalHistoryStores = {},
  binding?: PortalBridgeBinding,
): Promise<Response | null> {
  const base = "/api/portal-admin/";
  if (!url.pathname.startsWith(base)) return null;
  const action = url.pathname.slice(base.length);
  if (
    ![
      "policy",
      "matrix",
      "analytics",
      "gateway",
      "retry",
      "profile",
      "operations",
      "history",
      "quota",
      "capacity",
      "revoke-issued",
      "disconnect",
    ].includes(action)
  )
    return reply({ error: "Not found." }, 404);
  const requested = url.searchParams.get("device");
  if (!requested) return reply({ error: "Select a router." }, 400);
  // Only a public, enabled registry key may identify the inventory under review.
  const selected = tryResolveDeviceName(requested);
  const device = listDevices().names.find((key) => key === selected);
  if (!device) return reply({ error: "Unknown or disabled router." }, 404);
  try {
    guard(device);
    if (action === "analytics") {
      if (req.method !== "GET") return reply({ error: "Use GET." }, 405);
      const days = daysWindow.parse(url.searchParams.get("days") ?? "7");
      return reply(await portalAtlasAnalytics(device, days, stores));
    }
    if (action === "gateway" && req.method === "GET") {
      let canEdit = true;
      try {
        guard(device, true);
      } catch {
        canEdit = false;
      }
      return reply({ ...(await portalAtlasGateway(device, binding)), canEdit });
    }
    if (action === "operations" || action === "history") {
      if (req.method !== "GET") return reply({ error: "Use GET." }, 405);
      const selected = protocol.parse(url.searchParams.get("protocol"));
      const username = accountName.nullable().parse(url.searchParams.get("username"));
      assertPortalTelemetry(device, selected);
      if (username !== null) await currentOwner(device, username);
      if (action === "operations") {
        const itemOffset = pageOffset.parse(url.searchParams.get("itemsOffset") ?? 0);
        const activityOffset = pageOffset.parse(url.searchParams.get("activityOffset") ?? 0);
        let inventoryComplete = true;
        if (selected === "mtproxy") {
          try {
            await refreshLegacyTelegram(device);
          } catch {
            inventoryComplete = false;
          }
        }
        return reply({
          ...(await portalOperations(
            device,
            selected,
            username ?? undefined,
            itemOffset,
            activityOffset,
          )),
          inventoryComplete,
        });
      }
      const days = daysWindow.parse(url.searchParams.get("days") ?? "7");
      const offset = z.coerce
        .number()
        .int()
        .min(0)
        .max(1000000)
        .parse(url.searchParams.get("offset") ?? "0");
      let canDisconnect = selected !== "wireguard";
      try {
        guard(device, true);
        guardDisconnect(device, selected);
      } catch {
        canDisconnect = false;
      }
      return reply({
        ...(await portalAccountHistory(device, selected, username, days, offset, stores)),
        canDisconnect,
      });
    }
    if (action === "matrix") {
      if (req.method !== "GET") return reply({ error: "Use GET." }, 405);
      const accounts = await accountsFor(device);
      const index = listAccountVpnProfiles(device);
      const columns = await Promise.all(
        portalProtocols.map(async (selected) => {
          try {
            return [selected, await protocolColumn(device, selected, index)] as const;
          } catch {
            return [selected, { error: "Policy unavailable for this protocol." }] as const;
          }
        }),
      );
      return reply({
        accounts,
        inventoryRevision: portalInventoryRevision(device, accounts),
        protocols: Object.fromEntries(columns),
      });
    }
    if (req.method === "GET" && action === "policy") {
      const selected = protocol.parse(url.searchParams.get("protocol"));
      const [accounts, column] = await Promise.all([
        accountsFor(device),
        protocolColumn(device, selected),
      ]);
      return reply({
        ...column,
        accounts,
        inventoryRevision: portalInventoryRevision(device, accounts),
      });
    }
    if (req.method !== "POST") return reply({ error: "Use POST." }, 405);
    guard(device, true);
    if (
      req.headers.get("sec-fetch-site") === "cross-site" ||
      req.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json"
    )
      return reply({ error: "A same-origin JSON request is required." }, 403);
    const raw: unknown = JSON.parse(
      await readOperationBody(req, action === "profile" ? 350_000 : 8192),
    );
    return await exclusive(device, async () => {
      const started = Date.now();
      let ok = false;
      let audit: Record<string, unknown> = { action };
      try {
        if (action === "gateway") {
          const parsed = portalGatewayEdit.safeParse(raw);
          if (!parsed.success)
            throw new DashboardInputError(
              400,
              "Use an HTTPS portal origin without credentials, a path or a query.",
            );
          await savePortalAtlasGateway(device, parsed.data);
        } else if (action === "capacity") {
          const input = capacity.parse(raw);
          audit = { action, ...input };
          guardProtocolWrite(device, input.protocol);
          await setPortalCapacity(device, input.protocol, input.limit);
        } else if (action === "quota") {
          const input = quota.parse(raw);
          audit = { action, ...input };
          guardProtocolWrite(device, input.protocol);
          if (input.username !== null) await currentOwner(device, input.username);
          await setPortalQuota(device, input.protocol, input.username, input.limit);
        } else if (action === "revoke-issued") {
          const input = issued.parse(raw);
          audit = { action, ...input };
          guardProtocolWrite(device, input.protocol);
          await currentOwner(device, input.username);
          await revokePortalResource(device, input.username, input.id, "admin", input.protocol);
        } else if (action === "disconnect") {
          const input = disconnect.parse(raw);
          audit = { action, ...input };
          guardDisconnect(device, input.protocol);
          await currentOwner(device, input.username);
          if (input.protocol === "openvpn") await disconnectAccountOpenVpn(device, input.username);
          else await disconnectProxyUser(device, input);
          await recordPortalActivity(
            device,
            input.username,
            "device.revoke",
            "admin",
            input.protocol,
          );
        } else if (action === "profile") {
          const input = profile.parse(raw);
          audit = {
            action,
            protocol: input.protocol,
            username: input.username,
            operation: input.content === null ? "remove" : "assign",
          };
          const accounts = await accountsFor(device);
          const account = accounts.find((a) => a.username === input.username);
          if (account?.identityChanged && input.content !== null)
            throw new DashboardInputError(
              409,
              "This username belongs to a different RADIUS account. Assign a unique username before publishing a profile.",
            );
          if (!account && input.content !== null)
            throw new DashboardInputError(404, "User Manager account does not exist.");
          const access = await readPortalAccess(device, input.username);
          guardProtocolWrite(device, input.protocol);
          if (input.content === null)
            await retireAssignedVpnProfile(device, input.username, input.protocol);
          await setAccountVpnProfile(
            device,
            input.username,
            input.protocol,
            input.content,
            !!account &&
              !account.globalDisabled &&
              access[input.protocol] &&
              input.content !== null &&
              (await resourceConnectionAllowed(device, input.username, input.protocol)),
          );
        } else if (action === "retry") {
          const selected = z.strictObject({ protocol }).parse(raw).protocol;
          audit = { action, protocol: selected };
          await applyPending(device, selected);
        } else {
          const edit = portalPolicyEdit.parse(raw);
          audit = { action, ...edit };
          guardProtocolWrite(device, edit.protocol);
          const accounts = await accountsFor(device);
          const bulk = await commitPortalPolicy(device, edit, accounts);
          if (bulk) {
            // Return a durable receipt even when the relay is offline or the queue exceeds one pass.
            let syncIssue: string | undefined;
            try {
              await applyPending(device, edit.protocol, false, 4);
            } catch {
              syncIssue =
                "The gateway could not confirm all changes. Pending updates will be retried.";
            }
            const pending = (await portalPolicySnapshot({ device, protocol: edit.protocol }))
              .pending.length;
            audit = { ...audit, ...bulk, pending, syncIssue };
            ok = true;
            return reply({ ok, ...bulk, pending, syncIssue }, pending || syncIssue ? 202 : 200);
          }
          await applyPending(device, edit.protocol);
        }
        ok = true;
        return reply({ ok });
      } finally {
        recordToolCall({
          device,
          tool: "manage_portal_access",
          title: "Manage Proxy Portal Access",
          risk: "WRITE_IDEMPOTENT",
          ts: started,
          durationMs: Date.now() - started,
          isError: !ok,
          args: audit,
          output: !ok
            ? "Portal update requires review."
            : audit.pending || audit.syncIssue
              ? "Policy saved. Gateway verification pending."
              : "Portal update confirmed.",
          hasStructured: false,
        });
      }
    });
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return reply(
        { error: "Invalid portal settings. Check the username, protocol and profile format." },
        400,
      );
    if (
      e instanceof DashboardInputError ||
      e instanceof AccountError ||
      e instanceof ProxyFileError ||
      e instanceof MtproxyError
    )
      return reply({ error: e.message }, e.status);
    return reply(
      {
        error:
          "The portal operation could not be verified. Check the User Manager, profile store and gateway configuration.",
      },
      502,
    );
  }
}
