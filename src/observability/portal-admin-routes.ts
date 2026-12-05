import { z } from "zod";
import { createContext } from "../core/context";
import { disconnectProxyUser } from "../core/proxy-client-control";
import { ProxyFileError } from "../core/proxy-files";
import { setInput } from "../core/proxy-policy";
import { getDevice, listDevices, resolveDeviceName } from "../core/runtime";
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
import { AccountError } from "../proxy-portal/account-storage";
import { DashboardInputError, readOperationBody } from "./bounded-request";
import { recordToolCall } from "./recorder";
import {
  commitPortalPolicy,
  confirmPortalRelayUpdate,
  detectGatewayDrift,
  delayPortalRelayUpdate,
  discoverPortalAccounts,
  managedPortalRules,
  portalPolicyEdit,
  portalPolicySnapshot,
  portalRadiusAccounts,
  portalProtocols,
  readPortalAccess,
} from "./portal-access";
import type { PortalProtocol } from "./portal-access";

const protocol = z.enum(portalProtocols);
const profile = z.strictObject({
  protocol: z.enum(["openvpn", "wireguard"]),
  username: setInput.shape.username,
  content: z.string().min(1).max(262144).nullable(),
});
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
      if (checkDrift) await detectGatewayDrift(key, gatewayUsers);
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
      if (gatewayUsers?.get(username) === !!enabled) {
        await confirmPortalRelayUpdate(key, username, enabled);
        continue;
      }
      if (protocol === "openvpn" && !enabled) await disconnectAccountOpenVpn(device, username);
      else if (protocol === "whatsapp")
        await setWhatsAppAccess(ctx, { username, enabled: !!enabled });
      else if (protocol === "socks5") {
        try {
          await setSocksAccess(ctx, { username, enabled: !!enabled });
        } catch (e) {
          if (enabled || !(e instanceof ProxyFileError) || e.status !== 404) throw e;
          // A deleted RADIUS account cannot log in again. Close any already admitted sockets.
          await disconnectProxyUser(device, { protocol, username });
        }
      } else if (protocol === "wireguard")
        await syncAccountWireGuardPeer(device, username, !!enabled);
      else if (protocol === "mtproxy" && credentials?.has(username)) {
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

export async function portalAdminRoutes(req: Request, url: URL): Promise<Response | null> {
  const base = "/api/portal-admin/";
  if (!url.pathname.startsWith(base)) return null;
  const action = url.pathname.slice(base.length);
  if (!["policy", "retry", "profile"].includes(action)) return reply({ error: "Not found." }, 404);
  const requested = url.searchParams.get("device");
  if (!requested) return reply({ error: "Select a router." }, 400);
  let device: string;
  try {
    device = resolveDeviceName(requested);
  } catch {
    return reply({ error: "Unknown or disabled router." }, 404);
  }
  try {
    guard(device);
    if (req.method === "GET" && action === "policy") {
      const selected = protocol.parse(url.searchParams.get("protocol"));
      const [settings, accounts, files] = await Promise.all([
        portalPolicySnapshot({ device, protocol: selected }),
        accountsFor(device),
        selected === "openvpn" || selected === "wireguard" ? listAccountVpnProfiles(device) : [],
      ]);
      let canEdit = true;
      try {
        guardProtocolWrite(device, selected);
      } catch {
        canEdit = false;
      }
      const profiles = files.filter((f) => f.protocol === selected).map((f) => f.username);
      return reply({ ...settings, accounts, profiles, canEdit });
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
        if (action === "profile") {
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
          await setAccountVpnProfile(
            device,
            input.username,
            input.protocol,
            input.content,
            !!account &&
              !account.globalDisabled &&
              access[input.protocol] &&
              input.content !== null,
          );
        } else if (action === "retry") {
          const selected = z.strictObject({ protocol }).parse(raw).protocol;
          audit = { action, protocol: selected };
          await applyPending(device, selected);
        } else {
          const edit = portalPolicyEdit.parse(raw);
          audit = { action, ...edit };
          const accounts = await accountsFor(device);
          guardProtocolWrite(device, edit.protocol);
          await commitPortalPolicy(device, edit, accounts);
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
          output: ok ? "Portal update confirmed." : "Portal update requires review.",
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
    if (e instanceof DashboardInputError || e instanceof AccountError)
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
