import { withDeviceSftp } from "../core/connector";
import { createContext } from "../core/context";
import { proxyProtocols } from "../core/proxy-client-control";
import { readUsageFile, verifiedDirectoryEntries, verifyProxyMount } from "../core/proxy-files";
import { parseProxySessionSnapshot } from "../core/proxy-session-audit";
import { getConfig, getDevice, resolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { readMtproxySessionAudit } from "../mtproxy/service";
import { getSafeModeManager } from "../ssh/safe-mode";
import { readProxyContainer } from "./proxy-service";
import { assertUsageReadable } from "./proxy-usage";
import { proxyUsageInterval } from "./proxy-usage-history";
import type { ProxyProtocol, ProxyUsageStore } from "./proxy-usage-history";

function assertAuditReadable(device: string, protocol: ProxyProtocol) {
  assertUsageReadable(device, protocol);
  if (protocol === "whatsapp") assertDeviceAccess([device], "list_whatsapp_user_access", "READ");
}
function configured(device: string, protocol: ProxyProtocol) {
  const target = getDevice(device);
  if (protocol === "mtproxy") return !!target.mtproxy;
  if (protocol === "socks5") return !!target.socks5?.accessDirectory;
  return !!target.whatsapp?.usageDirectory;
}

async function readFileSnapshot(
  device: string,
  protocol: "socks5" | "whatsapp",
  guard: () => void,
) {
  const target = getDevice(device);
  const containerName = target[protocol]?.containerName;
  const dir =
    protocol === "socks5" && target.socks5?.accessDirectory
      ? `${target.socks5.accessDirectory}-usage`
      : protocol === "whatsapp"
        ? target.whatsapp?.usageDirectory
        : undefined;
  if (!containerName || !dir) throw new Error("Missing session audit source.");
  const mount = protocol === "socks5" ? "/run/socks-usage" : "/run/whatsapp-usage";
  const ctx = createContext(undefined, device);
  ctx.risk = "READ";
  const [container] = await Promise.all([
    readProxyContainer(device, containerName),
    verifyProxyMount(containerName, ctx, mount, "rw", dir),
  ]);
  if (!container.state.split(", ").includes("running")) throw new Error("Proxy is not running.");
  return withDeviceSftp(device, "read", async (sftp) => {
    guard();
    const entries = await verifiedDirectoryEntries(sftp, dir);
    if (!entries.some((entry) => entry.filename === "sessions-v1.json")) return null;
    return parseProxySessionSnapshot(
      await readUsageFile(sftp, dir, entries, 8 * 1024 * 1024, "sessions-v1.json"),
      protocol,
    );
  });
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

export function proxySessionRoutes(req: Request, url: URL, store?: ProxyUsageStore) {
  if (url.pathname !== "/api/proxy-sessions") return null;
  if (req.method !== "GET") return json({ error: "Use GET." }, 405);
  const parsed = proxyProtocols.safeParse(url.searchParams.get("protocol"));
  const requested = url.searchParams.get("device");
  const limitText = url.searchParams.get("limit") ?? "50";
  const offsetText = url.searchParams.get("offset") ?? "0";
  const limit = Number(limitText);
  const offset = Number(offsetText);
  if (
    !requested ||
    !parsed.success ||
    !/^\d{1,3}$/.test(limitText) ||
    limit < 1 ||
    limit > 100 ||
    !/^\d{1,16}$/.test(offsetText) ||
    !Number.isSafeInteger(offset)
  )
    return json({ error: "Select a router, protocol and valid page." }, 400);
  const protocol = parsed.data;
  let device: string;
  try {
    device = resolveDeviceName(requested);
  } catch {
    return json({ error: "Unknown or disabled router." }, 404);
  }
  try {
    assertAuditReadable(device, protocol);
  } catch {
    return json({ error: "Proxy session audit is outside the current access scope." }, 403);
  }
  if (!store) return json({ error: "Proxy session storage is unavailable." }, 503);
  return json(store.sessions.report(device, protocol, configured(device, protocol), limit, offset));
}

export function startProxySessionSampler(store: ProxyUsageStore) {
  let stopped = false;
  const pending = new Set<string>();
  async function sample(device: string, protocol: ProxyProtocol) {
    const key = JSON.stringify([device, protocol]);
    if (pending.has(key)) return;
    const target = getDevice(device);
    function guard() {
      if (stopped || target !== getDevice(device) || getSafeModeManager(device).isActive)
        throw new Error("Proxy session collection suspended.");
      assertAuditReadable(device, protocol);
    }
    const lease = `audit-${protocol}` as const;
    const attempt = Date.now();
    try {
      guard();
      if (!store.claim(device, lease, attempt)) return;
    } catch {
      return;
    }
    pending.add(key);
    try {
      const reading =
        protocol === "mtproxy"
          ? await readMtproxySessionAudit(device)
          : await readFileSnapshot(device, protocol, guard);
      guard();
      if (reading === null) store.sessions.failure(device, protocol, attempt, "unsupported");
      else store.sessions.record(device, protocol, attempt, reading);
    } catch {
      try {
        guard();
        store.sessions.failure(device, protocol, attempt, "unavailable");
      } catch {
        /* The collector lost its scope or stopped during this read. */
      }
    } finally {
      pending.delete(key);
      if (!stopped) {
        try {
          store.release(device, lease, attempt);
        } catch {
          /* The lease expires independently. */
        }
      }
    }
  }
  function tick() {
    for (const [device, target] of Object.entries(getConfig().devices)) {
      if (target.disabled || target.mac || getSafeModeManager(device).isActive) continue;
      for (const protocol of proxyProtocols.options) {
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
