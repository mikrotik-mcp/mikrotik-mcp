import { afterEach, expect, it, vi } from "vite-plus/test";
import { proxyUsageRoutes, startProxyUsageSampler } from "../../src/observability/proxy-usage";
import {
  proxyUsageInterval,
  sharedWhatsAppAccount,
} from "../../src/observability/proxy-usage-history";

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  whatsapp: vi.fn(),
  socks: vi.fn(),
  mt: vi.fn(),
  safe: { isActive: false },
  device: {
    mtproxy: { usageMetrics: true, apiUrl: "http://example.test" },
    socks5: { accessDirectory: "socks" },
    whatsapp: { usageDirectory: "chat" },
  },
}));
vi.mock("../../src/core/runtime", () => ({
  onConfigChanged: vi.fn(),
  getConfig: () => ({ devices: { lab: mocks.device, disabled: { disabled: true } } }),
  getDevice: () => mocks.device,
  resolveDeviceName: (name: string) => {
    if (name !== "lab") throw new Error("unknown");
    return name;
  },
}));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: mocks.access }));
vi.mock("../../src/ssh/safe-mode", () => ({ getSafeModeManager: () => mocks.safe }));
vi.mock("../../src/whatsapp/usage", () => ({
  assertWhatsAppUsageAccess: vi.fn(),
  readWhatsAppUsage: mocks.whatsapp,
}));
vi.mock("../../src/mtproxy/service", () => ({ readMtproxyUsage: mocks.mt }));
vi.mock("../../src/socks5/usage", () => ({
  socks5UsageReadTools: ["read"],
  getSocks5UsageSnapshot: mocks.socks,
}));

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  mocks.safe.isActive = false;
});
it("checks device scope and the separate WhatsApp account permission before reading stored usage", async () => {
  const accountReport = vi.fn(() => ({ total: 10 }));
  const route = async (query: string, method = "GET") => {
    const url = new URL(`http://localhost/api/proxy-usage?${query}`);
    return (await proxyUsageRoutes(new Request(url, { method }), url, { accountReport } as never))!;
  };
  const query = "device=lab&protocol=whatsapp&days=all&username=a";
  expect((await route(query, "POST")).status).toBe(405);
  expect((await route("device=lab&protocol=mtproxy&days=5")).status).toBe(400);
  expect((await route("device=unknown&protocol=socks5")).status).toBe(404);
  mocks.access.mockImplementationOnce(() => {
    throw new Error("denied");
  });
  expect((await route(query)).status).toBe(403);
  expect(mocks.access).toHaveBeenCalledWith(["lab"], "list_whatsapp_user_access", "READ");
  expect(accountReport).not.toHaveBeenCalled();
  expect(await (await route(query)).json()).toEqual({ total: 10 });
  expect(accountReport).toHaveBeenCalledWith("lab", "whatsapp", "all", "a", true);
});
it("keeps channel samples when account data is missing and releases leases on failure", async () => {
  vi.useFakeTimers();
  const store = { claim: vi.fn(() => true), release: vi.fn(), record: vi.fn(), failure: vi.fn() };
  mocks.mt.mockResolvedValue({ users: [], uptimeMs: 42 });
  mocks.socks.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ users: [] });
  mocks.whatsapp.mockResolvedValueOnce({ epoch: "a" }).mockResolvedValue({
    epoch: "b",
    accounts: { epoch: "gate", users: [], shared: { connections: 3 } },
  });
  const stop = startProxyUsageSampler(store as never);
  const now = Date.now();
  await vi.advanceTimersByTimeAsync(0);
  expect(store.record).toHaveBeenCalledWith("lab", "whatsapp", now, { epoch: "a" });
  expect(store.record).toHaveBeenCalledWith(
    "lab",
    "mtproxy",
    now,
    expect.objectContaining({ startedAt: now - 42 }),
  );
  expect(store.failure).toHaveBeenCalledWith("lab", "whatsapp-accounts", now);
  expect(store.failure).toHaveBeenCalledWith("lab", "socks5", now);
  expect(store.release).toHaveBeenCalledTimes(3);
  mocks.safe.isActive = true;
  await vi.advanceTimersByTimeAsync(proxyUsageInterval);
  expect(store.claim).toHaveBeenCalledTimes(3);
  mocks.safe.isActive = false;
  await vi.advanceTimersByTimeAsync(proxyUsageInterval);
  expect(store.record).toHaveBeenCalledWith(
    "lab",
    "whatsapp-accounts",
    Date.now(),
    expect.objectContaining({
      epoch: "b",
      generation: "gate",
      users: [{ username: sharedWhatsAppAccount, connections: 3 }],
    }),
  );
  stop();
  await vi.advanceTimersByTimeAsync(proxyUsageInterval);
  expect(store.release).toHaveBeenCalledTimes(6);
});
