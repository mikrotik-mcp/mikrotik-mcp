import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import { startProxySessionSampler } from "../../src/observability/proxy-sessions";
import { proxyUsageInterval } from "../../src/observability/proxy-usage-history";
import type { ProxyUsageStore } from "../../src/observability/proxy-usage-history";

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  safeMode: vi.fn(),
  container: vi.fn(),
  mount: vi.fn(),
  sftp: vi.fn(),
  entries: vi.fn(),
  read: vi.fn(),
  telegram: vi.fn(),
}));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: mocks.access }));
vi.mock("../../src/ssh/safe-mode", () => ({ getSafeModeManager: mocks.safeMode }));
vi.mock("../../src/observability/proxy-service", () => ({ readProxyContainer: mocks.container }));
vi.mock("../../src/core/connector", async (original) => ({
  ...(await original<typeof import("../../src/core/connector")>()),
  withDeviceSftp: mocks.sftp,
}));
vi.mock("../../src/core/proxy-files", async (original) => ({
  ...(await original<typeof import("../../src/core/proxy-files")>()),
  verifiedDirectoryEntries: mocks.entries,
  readUsageFile: mocks.read,
  verifyProxyMount: mocks.mount,
}));
vi.mock("../../src/mtproxy/service", async (original) => ({
  ...(await original<typeof import("../../src/mtproxy/service")>()),
  readMtproxySessionAudit: mocks.telegram,
}));

const start = Date.UTC(2026, 11, 4);
const socks5 = {
  containerName: "socks",
  accessDirectory: "/disk/socks",
  publicHost: "example.net",
  publicPort: 1080,
};
const whatsapp = {
  containerName: "wa",
  accessDirectory: "/disk/wa",
  usageDirectory: "/disk/wa-usage",
  publicHost: "example.net",
};
const mtproxy = { apiUrl: "https://127.0.0.1:9444", tokenFrom: "file:/tmp/example" };
function configure(devices: Record<string, unknown>) {
  setConfig(MikrotikConfigSchema.parse({ defaultDevice: "home", devices }));
}
const store = {
  claim: vi.fn(),
  release: vi.fn(),
  sessions: { record: vi.fn(), failure: vi.fn() },
};
const snapshot = () => ({
  version: 1,
  generation: "0".repeat(32),
  sampledAt: Date.now(),
  sessions: [],
});
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(start);
  store.claim.mockReturnValue(true);
  mocks.safeMode.mockReturnValue({ isActive: false });
  mocks.container.mockResolvedValue({ state: "running" });
  mocks.sftp.mockImplementation((_device, _risk, fn) => fn({}));
  mocks.entries.mockResolvedValue([{ filename: "sessions-v1.json" }]);
  mocks.read.mockImplementation(async () => snapshot());
  mocks.telegram.mockImplementation(async () => snapshot());
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  setConfig(MikrotikConfigSchema.parse({}));
});

test("collects each protocol through its private source, then distinguishes missing capability and broken samples", async () => {
  configure({ home: { socks5, mtproxy, whatsapp } });
  stop = startProxySessionSampler(store as unknown as ProxyUsageStore);
  await vi.advanceTimersByTimeAsync(0);
  for (const protocol of ["whatsapp", "socks5", "mtproxy"]) {
    expect(store.sessions.record).toHaveBeenCalledWith("home", protocol, start, snapshot());
    expect(store.release).toHaveBeenCalledWith("home", `audit-${protocol}`, start);
  }
  expect(mocks.mount).toHaveBeenCalledWith(
    "socks",
    expect.objectContaining({ device: "home", risk: "READ" }),
    "/run/socks-usage",
    "rw",
    "/disk/socks-usage",
  );
  expect(mocks.mount).toHaveBeenCalledWith(
    "wa",
    expect.objectContaining({ device: "home", risk: "READ" }),
    "/run/whatsapp-usage",
    "rw",
    "/disk/wa-usage",
  );
  mocks.telegram.mockResolvedValue(null);
  mocks.entries.mockImplementation(async (_sftp, dir) =>
    dir === "/disk/socks-usage" ? [] : [{ filename: "sessions-v1.json" }],
  );
  mocks.read.mockResolvedValue({ version: 42 });
  await vi.advanceTimersByTimeAsync(proxyUsageInterval);
  const next = start + proxyUsageInterval;
  expect(store.sessions.failure).toHaveBeenCalledWith("home", "mtproxy", next, "unsupported");
  expect(store.sessions.failure).toHaveBeenCalledWith("home", "socks5", next, "unsupported");
  expect(store.sessions.failure).toHaveBeenCalledWith("home", "whatsapp", next, "unavailable");
  expect(store.sessions.record).toHaveBeenCalledTimes(3);
});

test("skips disallowed and safe-mode targets before reading their session files or claiming a lease", async () => {
  configure({ home: { whatsapp }, paused: { socks5 }, disabled: { disabled: true, mtproxy } });
  mocks.access.mockImplementation((_devices, tool) => {
    if (tool === "list_whatsapp_user_access") throw new Error("forbidden");
  });
  mocks.safeMode.mockImplementation((device) => ({ isActive: device === "paused" }));
  stop = startProxySessionSampler(store as unknown as ProxyUsageStore);
  await vi.advanceTimersByTimeAsync(0);
  expect(store.claim).not.toHaveBeenCalled();
  expect(mocks.sftp).not.toHaveBeenCalled();
  expect(mocks.telegram).not.toHaveBeenCalled();
  expect(store.sessions.failure).not.toHaveBeenCalled();
});

test.each(["reconfigure", "revoke", "stop"])(
  "drops a pending read after %s without publishing stale data",
  async (change) => {
    configure({ home: { mtproxy } });
    const pending = Promise.withResolvers<ReturnType<typeof snapshot>>();
    mocks.telegram.mockReturnValueOnce(pending.promise);
    stop = startProxySessionSampler(store as unknown as ProxyUsageStore);
    await vi.advanceTimersByTimeAsync(proxyUsageInterval);
    expect(mocks.telegram).toHaveBeenCalledTimes(1);
    if (change === "reconfigure")
      configure({ home: { mtproxy: { ...mtproxy, apiUrl: "https://127.0.0.2:9444" } } });
    if (change === "revoke")
      mocks.access.mockImplementation(() => {
        throw new Error("forbidden");
      });
    if (change === "stop") stop();
    pending.resolve(snapshot());
    await vi.advanceTimersByTimeAsync(0);
    expect(store.sessions.record).not.toHaveBeenCalled();
    expect(store.sessions.failure).not.toHaveBeenCalled();
  },
);
