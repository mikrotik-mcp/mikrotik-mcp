// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, expect, test, vi } from "vite-plus/test";
import { api, postJson } from "../../ui/observability/api";
import { WhatsAppProxyView } from "../../ui/observability/whatsapp-proxy";
import { whatsappShareLink } from "../../ui/observability/whatsapp-connection";
import { MtProxyView } from "../../ui/observability/mtproxy";
import { SocksProxyView } from "../../ui/observability/socks-proxy";
import type { DevicesPayload } from "../../ui/observability/types";
import type { ProxyUsageHistory } from "../../src/observability/proxy-usage-history";

vi.mock("../../ui/observability/api", () => ({ api: vi.fn(), postJson: vi.fn() }));
vi.mock("../../ui/observability/components/ui/chart", () => ({
  ChartContainer: ({ children }: { children: unknown }) => children,
  ChartTooltip: () => null,
  ChartTooltipContent: () => null,
}));
const { chartData } = vi.hoisted(() => ({ chartData: vi.fn() }));
vi.mock("recharts", () => ({
  BarChart: ({ data }: { data: unknown }) => {
    chartData(data);
    return null;
  },
  Bar: () => null,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));
const devices: DevicesPayload = {
  devices: [{ name: "home" }],
  defaultDevice: "home",
} as DevicesPayload;
const bucketMs = 3_600_000;
const metrics = {
  bytes: 3072,
  uploadBytes: 1024,
  downloadBytes: 2048,
  connections: 8,
  peakActive: 3,
};
const usage: ProxyUsageHistory = {
  configured: true,
  status: "collecting",
  firstSampleAt: bucketMs,
  lastAttemptAt: 3 * bucketMs,
  lastSampleAt: 3 * bucketMs,
  intervalMs: 30_000,
  from: bucketMs,
  to: 3 * bucketMs,
  bucketMs,
  totals: metrics,
  series: [
    { ts: bucketMs, ...metrics },
    { ts: 3 * bucketMs, ...metrics },
  ],
  users: [{ username: "Ali & Co", lastActivityAt: bucketMs, ...metrics }],
};
const service = {
  configured: true,
  container: {
    name: "socks",
    state: "running",
    interface: "veth1",
    startOnBoot: true,
    logging: false,
    memoryMax: "192MiB",
    memoryCurrent: "50MiB",
  },
  endpoint: { host: "example.test", port: 1080 },
  capabilities: { start: true, stop: true, settings: true },
  routing: [{ comment: "Domestic destinations", action: "mark-routing", table: "fiber" }],
  native: { enabled: "no" },
};
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const click = async (text: string, scope: ParentNode = document) => {
  const button = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
    (el) => el.textContent?.trim() === text,
  );
  expect(button, `Button ${text}`).toBeDefined();
  await act(async () => button!.click());
};
const fixture = (history: ProxyUsageHistory = usage) =>
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/api/proxy-usage?")
      ? history
      : path.startsWith("/api/mtproxy/users?")
        ? {
            configured: true,
            users: [],
            sync: { status: "ok", intervalSeconds: 30, lastCheckedAt: null },
          }
        : service,
  );
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(host);
  root = createRoot(host);
  fixture();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test.each([
  ["mtproxy", MtProxyView],
  ["socks5", SocksProxyView],
] as const)(
  "shows router-scoped analytics and links to RADIUS for %s access",
  async (protocol, View) => {
    await act(async () => root.render(h(View, { devices })));
    expect(host.querySelector('a[href^="#aaa/protocol-access"]')?.getAttribute("href")).toBe(
      `#aaa/protocol-access?device=home&protocol=${protocol}`,
    );
    expect(host.querySelector('[role="switch"]')).toBeNull();
    expect(host.textContent).not.toContain("Issue link");
    expect(host.querySelector(".proxy-table")?.textContent).toContain("Ali & Co");
    expect(chartData).toHaveBeenLastCalledWith([
      { ts: bucketMs, ...metrics },
      { ts: 2 * bucketMs },
      { ts: 3 * bucketMs, ...metrics },
    ]);
    await click("30d");
    await click("Ali & Co");
    expect(api).toHaveBeenCalledWith(
      `/api/proxy-usage?device=home&protocol=${protocol}&days=30&username=Ali+%26+Co`,
      expect.anything(),
    );
    expect(postJson).not.toHaveBeenCalled();
  },
);
test("requests the full retained history, labels multi-day buckets, and opens an account usage drawer", async () => {
  const dayMs = 86_400_000;
  fixture({
    ...usage,
    bucketMs: 2 * dayMs,
    from: 0,
    to: 10 * dayMs,
    series: [{ ts: 0, ...metrics }],
  });
  await act(async () => root.render(h(SocksProxyView, { devices })));
  await click("All time");
  expect(api).toHaveBeenCalledWith(
    "/api/proxy-usage?device=home&protocol=socks5&days=all",
    expect.anything(),
  );
  expect(host.textContent).toContain("2-day intervals (UTC)");
  await act(async () => host.querySelector<HTMLTableRowElement>("tbody tr")!.click());
  const drawer = document.querySelector('[aria-label="Proxy usage for Ali & Co"]');
  expect(drawer?.textContent).toContain("Peak concurrent connections");
  expect(drawer?.textContent).toContain("All time");
});
test("marks unmeasured and unavailable metrics independently from genuine zero traffic", async () => {
  fixture({
    ...usage,
    status: "unavailable",
    totals: { ...metrics, bytes: 0, uploadBytes: null, downloadBytes: null, connections: null },
    series: [],
    users: [],
  });
  await act(async () => root.render(h(MtProxyView, { devices })));
  expect(host.textContent).toContain("Usage counters are unavailable");
  expect(host.querySelector(".monitor-metric-value")?.textContent).toBe("—");
  expect(chartData).not.toHaveBeenCalled();
  fixture({
    ...usage,
    totals: { ...metrics, bytes: 0, uploadBytes: null, downloadBytes: null, connections: null },
    series: [{ ts: bucketMs, ...metrics }],
  });
  await click("24h");
  expect(host.querySelector(".monitor-metric-value")?.textContent).toBe("0 B");
  expect(host.textContent).toContain("Counter unavailable");
  expect(host.querySelector(".proxy-plot-legend")?.textContent).toBe("Transfer");
});
test("retains the SOCKS5 configuration, routing, and explicit disconnect confirmation", async () => {
  vi.mocked(postJson).mockResolvedValue({ ok: true });
  await act(async () => root.render(h(SocksProxyView, { devices })));
  expect(host.textContent).toContain("example.test");
  await click("Service");
  await click("Settings");
  const label = [...document.querySelectorAll("label")].find(
    (el) => el.textContent?.trim() === "Container logging",
  );
  await act(async () => label!.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
  await click("Save settings");
  expect(postJson).toHaveBeenCalledWith("/api/socks/service?device=home", {
    action: "settings",
    logging: true,
  });
  await click("Stop");
  expect(postJson).toHaveBeenCalledTimes(1);
  await click("Stop container");
  expect(postJson).toHaveBeenCalledWith("/api/socks/service?device=home", { action: "stop" });
  await click("Traffic paths");
  expect(host.textContent).toContain("Domestic destinations");
  await click("Native RouterOS");
  expect(host.textContent).toContain("Native RouterOS SOCKS");
});

test("WhatsApp reports the two upstreams independently, filters channel history and shares the selected endpoint", async () => {
  const endpoint = { host: "relay.example.test", chatPort: 5222, mediaPort: 7777 };
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/api/whatsapp/service?")
      ? {
          configured: true,
          accessConfigured: true,
          portalUrl: "https://relay.example.test:8443/",
          endpoint,
          container: { name: "test-relay", state: "running" },
          capabilities: { start: false, stop: false },
          metricsConfigured: true,
        }
      : {
          ...usage,
          live: {
            sampledAt: Date.now(),
            chat: { activeConnections: 2, backendUp: true },
            media: { activeConnections: 0, backendUp: false },
          },
          channels: [],
        },
  );
  await act(async () => root.render(h(WhatsAppProxyView, { devices })));
  expect(host.querySelector('[data-channel="chat"]')?.textContent).toContain("Upstream reachable");
  expect(host.querySelector('[data-channel="media"]')?.textContent).toContain("Upstream down");
  await click("Media", host.querySelector('[aria-label="History channel"]')!);
  expect(api).toHaveBeenCalledWith(
    "/api/whatsapp/usage?device=home&days=7&channel=media",
    expect.anything(),
  );
  await click("Connect a phone");
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.querySelector<HTMLAnchorElement>("a")?.href).toBe(
    "https://relay.example.test:8443/",
  );
  expect(dialog.querySelector('img[alt="WhatsApp sign-in portal QR code"]')).toBeTruthy();
  await click("Show WhatsApp settings", dialog);
  expect(dialog.querySelector<HTMLAnchorElement>("a")?.href).toBe(whatsappShareLink(endpoint));
  expect(whatsappShareLink(endpoint)).toBe(
    "https://wa.me/proxy?host=relay.example.test&chatPort=5222&mediaPort=7777&chatTLS=false",
  );
  expect(whatsappShareLink({ ...endpoint, chatPort: 443 })).toMatch(/chatTLS=true$/);
  expect(dialog.querySelector('img[alt="WhatsApp mobile proxy QR code"]')).toBeTruthy();
  expect(dialog.textContent).toContain("Connect manually");
  expect(postJson).not.toHaveBeenCalled();
});

test.each([
  [false, "https://relay.example.test:8443/"],
  [true, undefined],
  [true, "http://relay.example.test:8443/"],
  [true, "https://other.example.test:8443/"],
])(
  "withholds phone setup when a managed same-host HTTPS portal cannot be verified (%s, %s)",
  async (accessConfigured, portalUrl) => {
    vi.mocked(api).mockImplementation(async (path) =>
      path.startsWith("/api/whatsapp/service?")
        ? {
            configured: true,
            accessConfigured,
            portalUrl,
            endpoint: { host: "relay.example.test", chatPort: 443, mediaPort: 587 },
            container: { state: "running", name: "relay" },
            capabilities: { start: false, stop: true },
          }
        : { ...usage, live: null, channels: [] },
    );
    await act(async () => root.render(h(WhatsAppProxyView, { devices })));
    expect(host.textContent).toContain("Waiting for the access portal.");
    expect(host.textContent).not.toContain("Connect a phone");
    expect(host.querySelector('a[href^="https://"], img[alt*="QR"]')).toBeNull();
  },
);
