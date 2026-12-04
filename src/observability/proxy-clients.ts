import { z } from "zod";
import {
  canDisconnect,
  disconnectInput,
  disconnectProxyUser,
  proxyProtocols,
} from "../core/proxy-client-control";
import { createContext } from "../core/context";
import { ProxyFileError } from "../core/proxy-files";
import { listProxyRadiusAccounts } from "../core/proxy-policy";
import { getDevice, resolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { listMtproxy, MtproxyError, mtproxyDisconnectSupported } from "../mtproxy/service";
import { listSocksAccess } from "../socks5/access";
import { listWhatsAppAccess } from "../whatsapp/access";
import { DashboardInputError, readOperationBody } from "./bounded-request";
import { assertUsageReadable } from "./proxy-usage";
import type { ProxyProtocol, ProxyUsageStore } from "./proxy-usage-history";
import { recordToolCall } from "./recorder";

export interface ProxyClientDirectory {
  configured: boolean;
  checkedAt: number;
  onlineAsOf: number | null;
  eligibilityAvailable: boolean;
  canDisconnect: boolean;
  sharedActive: number | null;
  users: {
    username: string;
    eligible: boolean | null;
    /** WhatsApp directory membership and transferred bytes in the last observed interval. */
    inRadius?: boolean | null;
    recentBytes?: number | null;
    active: number | null;
    canDisconnect: boolean;
  }[];
}

async function accountEligibility(
  device: string,
  protocol: ProxyProtocol,
): Promise<Map<string, boolean>> {
  const ctx = createContext(undefined, device);
  if (protocol === "mtproxy") {
    assertDeviceAccess([device], "list_user_manager_users", "READ");
    const [credentials, radius] = await Promise.all([
      listMtproxy(ctx),
      listProxyRadiusAccounts(ctx),
    ]);
    const allowed = new Set(
      radius.filter((user) => !user.globalDisabled).map((user) => user.username),
    );
    return new Map(
      credentials.users
        .filter(
          (user) =>
            user.enabled &&
            allowed.has(user.username) &&
            (user.expiresAt === null || Date.parse(user.expiresAt) > Date.now()),
        )
        .map((user) => [user.username, true]),
    );
  }
  const access = protocol === "socks5" ? await listSocksAccess(ctx) : await listWhatsAppAccess(ctx);
  if (!access.configured)
    throw new ProxyFileError(409, "The proxy has no managed per-account policy.");
  const accounts = new Map<string, boolean>();
  for (const user of access.users) {
    const eligible = user.enabled && !user.globalDisabled;
    if (protocol === "whatsapp" || eligible) accounts.set(user.username, eligible);
  }
  return accounts;
}

const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "cache-control": "no-store" } });
export async function proxyClientRoutes(req: Request, url: URL, store?: ProxyUsageStore) {
  if (url.pathname !== "/api/proxy-clients") return null;
  const parsed = proxyProtocols.safeParse(url.searchParams.get("protocol"));
  const requested = url.searchParams.get("device");
  if (!parsed.success || !requested)
    return json({ error: "Select a router and a supported proxy." }, 400);
  const protocol = parsed.data;
  let device: string;
  try {
    device = resolveDeviceName(requested);
  } catch {
    return json({ error: "Unknown or disabled router." }, 404);
  }
  const target = getDevice(device)[protocol];
  try {
    if (req.method === "GET") {
      const allowRead = () => {
        // Independently bound reads: a permitted inventory remains useful before metrics
        // are configured, and traffic grants do not imply permission to enumerate UM.
        try {
          assertUsageReadable(device, protocol);
          if (protocol === "whatsapp")
            assertDeviceAccess([device], "list_whatsapp_user_access", "READ");
          return true;
        } catch {
          return false;
        }
      };
      const allowEligibility = () => {
        try {
          assertDeviceAccess(
            [device],
            protocol === "mtproxy" ? "list_mtproxy_users" : `list_${protocol}_user_access`,
            "READ",
          );
          assertDeviceAccess([device], "list_user_manager_users", "READ");
          return true;
        } catch {
          return false;
        }
      };
      if (!allowRead() && !allowEligibility())
        return json({ error: "Outside the current device access scope." }, 403);
      const checkedAt = Date.now();
      const online = target && allowRead() ? store?.online(device, protocol, checkedAt) : null;
      const [eligibility, support] = await Promise.all([
        target && allowEligibility()
          ? accountEligibility(device, protocol).catch(() => null)
          : null,
        protocol === "mtproxy" && online && canDisconnect(device)
          ? mtproxyDisconnectSupported(device).catch(() => false)
          : (online?.disconnectSupported ?? false),
      ]);
      if (
        target !== getDevice(device)[protocol] ||
        (eligibility && !allowEligibility()) ||
        (online && !allowRead())
      )
        return json({ error: "The device or access scope changed. Refresh the clients." }, 403);
      const active = new Map(online?.users.map((row) => [row.username, row]));
      const names = new Set([...(eligibility?.keys() ?? []), ...active.keys()]);
      const kick = !!target && !!support && canDisconnect(device);
      const result: ProxyClientDirectory = {
        configured: !!target,
        checkedAt,
        onlineAsOf: online?.sampledAt ?? null,
        eligibilityAvailable: eligibility !== null,
        sharedActive: online?.sharedActive ?? null,
        canDisconnect: kick,
        users: [...names]
          .map((username) => {
            const live = active.get(username);
            const count = online ? (live?.active ?? 0) : null;
            return {
              username,
              ...(protocol === "whatsapp" && {
                inRadius: eligibility?.has(username) ?? null,
                recentBytes: live?.recentBytes ?? null,
              }),
              eligible: eligibility ? (eligibility.get(username) ?? false) : null,
              active: count,
              canDisconnect: kick && (count ?? 0) > 0,
            };
          })
          .sort(
            (a, b) => (b.active ?? 0) - (a.active ?? 0) || a.username.localeCompare(b.username),
          ),
      };
      return json(result);
    }
    if (req.method !== "POST") return json({ error: "Use GET or POST." }, 405);
    if (
      (req.headers.has("origin") && req.headers.get("origin") !== url.origin) ||
      req.headers.get("sec-fetch-site") === "cross-site" ||
      req.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json"
    )
      return json({ error: "A same-origin JSON request is required." }, 403);
    if (!canDisconnect(device))
      return json({ error: "Proxy disconnect is outside the current access scope." }, 403);
    const { username } = disconnectInput
      .pick({ username: true })
      .parse(JSON.parse(await readOperationBody(req)));
    const ts = Date.now();
    let ok = false;
    try {
      const result = await disconnectProxyUser(device, { protocol, username });
      ok = true;
      return json(result);
    } finally {
      recordToolCall({
        device,
        risk: "WRITE",
        tool: "disconnect_proxy_user",
        title: "Disconnect proxy sessions",
        ts,
        durationMs: Date.now() - ts,
        isError: !ok,
        args: { protocol, username, source: "dashboard" },
        output: ok ? "Runtime confirmed the targeted disconnect." : "Disconnect not confirmed.",
        hasStructured: false,
      });
    }
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return json({ error: "Invalid proxy disconnect request." }, 400);
    if (
      e instanceof ProxyFileError ||
      e instanceof MtproxyError ||
      e instanceof DashboardInputError
    )
      return json({ error: e.message }, e.status);
    return json(
      {
        error:
          "The proxy operation could not be verified. Refresh the connected users before retrying.",
      },
      502,
    );
  }
}
