import { assertWhatsAppUsageAccess, readWhatsAppUsage } from "../whatsapp/usage";
import { getConfig, getDevice, resolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { readMtproxyUsage } from "../mtproxy/service";
import { getSocks5UsageSnapshot, socks5UsageReadTools } from "../socks5/usage";
import { getSafeModeManager } from "../ssh/safe-mode";
import { proxyUsageInterval } from "./proxy-usage-history";
import type { ProxyProtocol, ProxyUsageStore, UsageReading } from "./proxy-usage-history";

function assertReadable(device: string, protocol: ProxyProtocol) {
  if (protocol === "whatsapp") return assertWhatsAppUsageAccess(device);
  const permissions = protocol === "socks5" ? socks5UsageReadTools : ["list_mtproxy_users"];
  for (const permission of permissions) assertDeviceAccess([device], permission, "READ");
}
function configured(device: string, protocol: ProxyProtocol) {
  const target = getDevice(device);
  if (protocol === "whatsapp") return !!target.whatsapp?.usageDirectory;
  return protocol === "mtproxy" ? !!target.mtproxy?.usageMetrics : !!target.socks5?.accessDirectory;
}
export async function proxyUsageRoutes(req: Request, url: URL, store?: ProxyUsageStore) {
  if (url.pathname !== "/api/proxy-usage") return null;
  const json = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });
  if (req.method !== "GET") return json({ error: "Use GET." }, 405);
  const protocol = url.searchParams.get("protocol");
  const requested = url.searchParams.get("device");
  const period = url.searchParams.get("days") ?? "7";
  const days = period === "all" ? "all" : Number(period);
  const username = url.searchParams.get("username");
  if (
    !requested ||
    (protocol !== "socks5" && protocol !== "mtproxy") ||
    (days !== "all" && ![1, 7, 30, 90].includes(days)) ||
    (username !== null &&
      (!username || Buffer.byteLength(username) > 255 || /\p{Cc}/u.test(username)))
  )
    return json({ error: "Select a router, protocol and supported reporting period." }, 400);
  let device: string;
  try {
    device = resolveDeviceName(requested);
  } catch {
    return json({ error: "Unknown or disabled router." }, 404);
  }
  try {
    assertReadable(device, protocol);
  } catch {
    return json({ error: "Proxy usage is outside the current access scope." }, 403);
  }
  if (!store) return json({ error: "Proxy usage storage is unavailable." }, 503);
  return json(store.report(device, protocol, days, username, configured(device, protocol)));
}

export function startProxyUsageSampler(store: ProxyUsageStore) {
  let stopped = false;
  const pending = new Set<string>();
  async function sample(device: string, protocol: ProxyProtocol) {
    const key = JSON.stringify([device, protocol]);
    if (pending.has(key)) return;
    const target = getDevice(device);
    const ts = Date.now();
    try {
      assertReadable(device, protocol);
      if (!store.claim(device, protocol, ts)) return;
    } catch {
      return;
    }
    pending.add(key);
    try {
      let reading: UsageReading;
      if (protocol === "mtproxy") {
        const { users, uptimeMs } = await readMtproxyUsage(device);
        reading = { users, epoch: target.mtproxy!.apiUrl, startedAt: Date.now() - uptimeMs };
      } else if (protocol === "whatsapp") {
        reading = await readWhatsAppUsage(device);
      } else {
        reading = await getSocks5UsageSnapshot(device);
      }
      if (!stopped && target === getDevice(device)) {
        assertReadable(device, protocol);
        store.record(device, protocol, ts, reading);
      }
    } catch {
      if (!stopped) {
        try {
          store.failure(device, protocol, ts);
        } catch {
          /* Retry on the next sample. */
        }
      }
    } finally {
      pending.delete(key);
      if (!stopped) {
        try {
          store.release(device, protocol, ts);
        } catch {
          /* The lease also expires on its own. */
        }
      }
    }
  }
  function tick() {
    for (const [device, dc] of Object.entries(getConfig().devices)) {
      if (dc.disabled || dc.mac || getSafeModeManager(device).isActive) continue;
      for (const protocol of ["mtproxy", "socks5", "whatsapp"] as const) {
        if (configured(device, protocol)) void sample(device, protocol);
      }
    }
  }
  tick();
  const timer = setInterval(tick, proxyUsageInterval);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
