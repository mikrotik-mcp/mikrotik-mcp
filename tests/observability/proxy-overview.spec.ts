// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, expect, test, vi } from "vite-plus/test";
import { api, postJson } from "../../ui/observability/services/api";
import { WhatsAppProxyView } from "../../ui/observability/pages/proxies/whatsapp-proxy";
import { whatsappShareLink } from "../../ui/observability/pages/alerts/whatsapp-connection";
import { MtProxyView } from "../../ui/observability/pages/proxies/mtproxy";
import { SocksProxyView } from "../../ui/observability/pages/proxies/socks-proxy";
import { ProxySessionAudit } from "../../ui/observability/pages/proxies/proxy-session-audit";
import type { DevicesPayload } from "../../ui/observability/types";
import type { ProxyUsageHistory } from "../../src/observability/proxy-usage-history";

vi.mock("../../ui/observability/services/api", () => ({
  api: vi.fn(),
  postJson: vi.fn(),
  withToken: (path: string) => path,
}));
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
  vi.mocked(postJson).mockReset();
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
test.each([
  ["socks5", SocksProxyView],
  ["mtproxy", MtProxyView],
  ["whatsapp", WhatsAppProxyView],
] as const)(
  "%s Audit lists distinct sessions, local geo, directional counters, and clears on denial",
  async (protocol, View) => {
    const start = Date.UTC(2026, 11, 4, 8, 24);
    const session = {
      id: "s1",
      username: "test-user",
      sourceIp: "2001:db8::1",
      state: "closed",
      location: { city: "Berlin", country: "Germany", countryCode: "DE" },
      startedAt: start,
      lastSeenAt: start + 22_000,
      endedAt: start + 22_000,
      uploadBytes: 123,
      downloadBytes: 456,
    };
    const audit = {
      status: "collecting",
      sampledAt: start + 60_000,
      total: 52,
      rows: [
        session,
        {
          ...session,
          id: "s2",
          sourceIp: "192.168.10.1",
          state: "active",
          endedAt: null,
          lastSeenAt: start + 15_000,
          location: null,
        },
        {
          ...session,
          id: "s3",
          username: null,
          sourceIp: "192.168.10.2",
          state: "interrupted",
          endedAt: null,
          lastSeenAt: start + 5_000,
          location: null,
        },
      ],
    };
    let deny = false;
    vi.mocked(api).mockImplementation(async (path) => {
      if (path.startsWith("/api/proxy-sessions?")) {
        if (deny) throw Object.assign(new Error("Audit access denied"), { status: 403 });
        return path.endsWith("offset=50") ? { ...audit, rows: [session] } : audit;
      }
      if (path.startsWith("/api/proxy-usage?")) return usage;
      if (path.startsWith("/api/whatsapp/usage?")) return { ...usage, channels: [], live: null };
      return service;
    });
    await act(async () => root.render(h(View, { devices })));
    expect(
      vi.mocked(api).mock.calls.some(([path]) => path.startsWith("/api/proxy-sessions?")),
    ).toBe(false);
    await click("Audit");
    expect(api).toHaveBeenCalledWith(
      `/api/proxy-sessions?device=home&protocol=${protocol}&limit=50&offset=0`,
      expect.anything(),
    );
    const table = host.querySelector<HTMLElement>('[aria-label="Session audit table"]')!;
    const rows = [...table.querySelectorAll("tbody tr")];
    expect(rows).toHaveLength(3);
    expect(rows[0].querySelector("img")?.getAttribute("src")).toBe("/api/flag/de");
    expect(rows[0].textContent).toContain("2001:db8::1");
    expect(rows[0].textContent).toContain("Berlin, Germany");
    expect(rows[0].querySelector("time")?.dateTime).toBe(new Date(start).toISOString());
    expect(rows[0].textContent).toContain("00:00:22");
    expect(rows[0].querySelector('[data-col="download"]')?.textContent).toBe("456 B");
    expect(rows[0].querySelector('[data-col="upload"]')?.textContent).toBe("123 B");
    expect(rows[1].textContent).toContain("Location unavailable");
    expect(rows[1].textContent).toContain("00:00:15");
    expect(rows[2].textContent).toContain(protocol === "whatsapp" ? "Shared IP" : "Unknown user");
    expect(rows[2].textContent).toContain("At least 00:00:05");
    await click("Next");
    expect(api).toHaveBeenCalledWith(
      `/api/proxy-sessions?device=home&protocol=${protocol}&limit=50&offset=50`,
      expect.anything(),
    );
    await act(async () =>
      host.querySelector<HTMLTableRowElement>(".proxy-session-table tbody tr")!.click(),
    );
    const drawer = document.querySelector('[aria-label="Connection details"]');
    expect(drawer?.textContent).toContain("2001:db8::1");
    expect(drawer?.textContent).toContain("Ended at");
    expect(drawer?.textContent).toContain("123 B");
    deny = true;
    await click("Refresh");
    expect(host.textContent).toContain("Audit access denied");
    expect(host.textContent).not.toContain("2001:db8::1");
    expect(host.querySelector(".proxy-session-table")).toBeNull();
    expect(document.querySelector('[aria-label="Connection details"]')).toBeNull();
  },
);

test.each(["resolved", "pending"])(
  "refreshes a cold location once and keeps the session visible when the lookup is %s",
  async (result) => {
    vi.useFakeTimers();
    try {
      let reads = 0;
      vi.mocked(api).mockImplementation(async () => {
        reads++;
        const location =
          reads > 1 && result === "resolved"
            ? { city: "Berlin", country: "Germany", countryCode: "de" }
            : null;
        const row = {
          id: "one",
          username: "account",
          sourceIp: "8.8.8.8",
          startedAt: 1,
          lastSeenAt: 2,
          endedAt: null,
          state: "active",
          uploadBytes: 10,
          downloadBytes: 20,
          location,
          locationPending: !location && reads < 3,
        };
        return { status: "collecting", rows: [row], sampledAt: 2, total: 1 };
      });
      await act(async () =>
        root.render(h(ProxySessionAudit, { device: "home", protocol: "socks5" })),
      );
      expect(host.textContent).toContain("8.8.8.8");
      expect(host.textContent).toContain("Looking up location…");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(999);
      });
      expect(reads).toBe(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(reads).toBe(2);
      expect(host.textContent).toContain(
        result === "resolved" ? "Berlin, Germany" : "Looking up location…",
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(14_999);
      });
      expect(reads).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(reads).toBe(3);
      expect(host.textContent).toContain("8.8.8.8");
      expect(host.textContent).toContain(
        result === "resolved" ? "Berlin, Germany" : "Location unavailable",
      );
    } finally {
      vi.useRealTimers();
    }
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

test.each([
  ["whatsapp", WhatsAppProxyView],
  ["socks5", SocksProxyView],
  ["mtproxy", MtProxyView],
] as const)(
  "separates live and eligible %s users, opens individual trends and confirms only the selected disconnect",
  async (protocol, View) => {
    const path = `/api/proxy-clients?device=home&protocol=${protocol}`;
    const online = { username: "Ali & Co", active: 2, eligible: true, canDisconnect: true };
    const directory = {
      configured: true,
      checkedAt: Date.now(),
      onlineAsOf: Date.now(),
      canDisconnect: true,
      eligibilityAvailable: true,
      sharedActive: protocol === "whatsapp" ? 1 : null,
      users: [
        online,
        { username: "Mina", active: 0, eligible: true, canDisconnect: false },
        { username: "Revoked", active: 0, eligible: false, canDisconnect: false },
      ],
    };
    vi.mocked(api).mockImplementation(async (url) => {
      if (url === path) return directory;
      if (url.startsWith("/api/proxy-usage?"))
        return { ...usage, shared: protocol === "whatsapp" ? metrics : undefined };
      if (url.startsWith("/api/whatsapp/usage?")) return { ...usage, channels: [], live: null };
      return service;
    });
    vi.mocked(postJson)
      .mockResolvedValueOnce({ error: "Relay control unavailable" })
      .mockResolvedValueOnce({ ok: true });
    await act(async () => root.render(h(View, { devices })));
    const list = () => host.querySelector('[aria-label="Proxy users"]');
    expect(list()?.textContent).toContain(online.username);
    if (protocol === "whatsapp") {
      expect(list()?.textContent).toContain("Mina");
      expect(list()?.textContent).toContain("Revoked");
      await click("Connected", host.querySelector('[aria-label="Users to display"]')!);
    }
    expect(list()?.textContent).not.toContain("Mina");
    expect(host.querySelector(".proxy-live-counts")?.textContent).toContain(
      `${protocol === "whatsapp" ? 3 : 2}Connections`,
    );
    if (protocol === "whatsapp")
      expect(host.querySelector(".proxy-shared-total")?.textContent).toContain("Shared IPs");
    await click("With access", host.querySelector('[aria-label="Users to display"]')!);
    expect(list()?.textContent).toContain("Mina");
    expect(list()?.textContent).not.toContain("Revoked");
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="View usage for Mina"]')!.click(),
    );
    expect(api).toHaveBeenCalledWith(
      `/api/proxy-usage?device=home&protocol=${protocol}&days=7&username=Mina`,
      expect.anything(),
    );
    await click("Share", host);
    expect(host.querySelector('[aria-label="Share of transfer"]')?.textContent).toContain(
      online.username,
    );
    await act(async () =>
      list()!.querySelector<HTMLButtonElement>('[aria-label="Disconnect Ali & Co"]')!.click(),
    );
    const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(dialog()?.textContent).toContain(
      protocol === "whatsapp" ? "portal leases" : "credentials can reconnect",
    );
    expect(postJson).not.toHaveBeenCalled();
    await click("Disconnect user", dialog()!);
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain(
      "Relay control unavailable",
    );
    await click("Disconnect user", dialog()!);
    expect(postJson).toHaveBeenCalledWith(path, { username: "Ali & Co" });
    expect(dialog()).toBeNull();
    expect(host.querySelector(".proxy-directory [role=status]")?.textContent).toContain(
      "Disconnect confirmed",
    );
    expect(
      list()!.querySelector<HTMLButtonElement>('[aria-label="Disconnect Ali & Co"]')?.disabled,
    ).toBe(true);
  },
);

test("unknown live measurements never imply zero users or an actionable disconnect", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/api/proxy-clients?")
      ? {
          configured: true,
          checkedAt: 1,
          onlineAsOf: null,
          canDisconnect: true,
          eligibilityAvailable: true,
          users: [{ username: "Mina", eligible: true, active: null, canDisconnect: false }],
        }
      : path.startsWith("/api/proxy-usage?")
        ? usage
        : service,
  );
  await act(async () => root.render(h(SocksProxyView, { devices })));
  expect(host.querySelector(".proxy-live-counts strong")?.textContent).toBe("—");
  expect(host.querySelector(".proxy-directory")?.textContent).toContain(
    "Awaiting live account data",
  );
  await click("With access", host.querySelector('[aria-label="Users to display"]')!);
  expect(host.querySelector(".proxy-client-list")?.textContent).toContain("Activity unknown");
  expect(host.querySelector('[aria-label="Disconnect Mina"]')).toBeNull();
});

test("keeps a retained account selectable when it has no usage in the current window", async () => {
  fixture({ ...usage, knownUsers: ["Ali & Co", "Former user"] });
  await act(async () => root.render(h(MtProxyView, { devices })));
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Usage by user"]')!.click(),
  );
  const former = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
    item.textContent?.includes("Former user"),
  );
  expect(former).toBeDefined();
  await act(async () => former!.click());
  expect(api).toHaveBeenCalledWith(
    "/api/proxy-usage?device=home&protocol=mtproxy&days=7&username=Former+user",
    expect.anything(),
  );
});

test("shows full usernames, historical membership and measured transfer for connected accounts", async () => {
  const liveName = "account-with-a-long-authenticated-username";
  const pastName = "long-retained-username-no-longer-in-radius";
  const names = [liveName, "idle", "new-session"];
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.startsWith("/api/proxy-clients?"))
      return {
        configured: true,
        onlineAsOf: Date.now(),
        eligibilityAvailable: true,
        sharedActive: 1,
        users: names.map((username, index) => ({
          username,
          eligible: true,
          active: 1,
          inRadius: true,
          recentBytes: [2048, 0, null][index],
          canDisconnect: false,
        })),
      };
    if (path.startsWith("/api/proxy-usage?"))
      return {
        ...usage,
        users: [liveName, pastName].map((username) => ({
          username,
          ...metrics,
          lastActivityAt: bucketMs,
        })),
      };
    if (path.startsWith("/api/whatsapp/usage?")) return { ...usage, channels: [], live: null };
    return service;
  });
  await act(async () => root.render(h(WhatsAppProxyView, { devices })));
  const ranks = [...host.querySelectorAll(".proxy-ranking .clients-talker-identity")];
  const ranking = (name: string) =>
    ranks.find((row) => row.querySelector("bdi")?.textContent === name);
  expect(ranking(liveName)?.textContent).toContain("Connected");
  expect(ranking(pastName)?.textContent).toContain("Historical account · Offline");
  await click("View connected users");
  const onlineRows = [...host.querySelectorAll(".proxy-client-list li")];
  expect(onlineRows).toHaveLength(3);
  for (const [name, value] of [
    [liveName, "2.0 KiB transferred"],
    ["idle", "0 B transferred"],
    ["new-session", "Awaiting a transfer sample"],
  ]) {
    expect(
      onlineRows.find((row) => row.querySelector("bdi")?.textContent === name)?.textContent,
    ).toContain(value);
  }
  expect(host.querySelector(".proxy-client-list")?.textContent).not.toContain(pastName);
});

test("lists WhatsApp accounts with no named samples without assigning them aggregate traffic", async () => {
  const directory = [
    { username: "Idle", active: 0, eligible: true, canDisconnect: false },
    { username: "Blocked", active: 0, eligible: false, canDisconnect: false },
  ];
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.startsWith("/api/proxy-clients?"))
      return {
        configured: true,
        checkedAt: 1,
        onlineAsOf: 1,
        canDisconnect: false,
        eligibilityAvailable: true,
        users: directory,
      };
    if (path.startsWith("/api/proxy-usage?")) {
      const selected = new URL(path, "http://localhost").searchParams.has("username");
      return {
        ...usage,
        series: selected ? [] : usage.series,
        users: [],
        knownUsers: ["Idle", "Archived"],
      };
    }
    if (path.startsWith("/api/whatsapp/usage?")) return { ...usage, channels: [], live: null };
    return service;
  });
  await act(async () => root.render(h(WhatsAppProxyView, { devices })));
  const rows = [...host.querySelectorAll<HTMLTableRowElement>(".proxy-table tbody tr")];
  expect(
    rows
      .map((row) => row.querySelector("th")!.textContent!.trim())
      .sort((a, b) => a.localeCompare(b)),
  ).toEqual(["Archived", "Blocked", "Idle"]);
  for (const row of rows) {
    const cells = [...row.querySelectorAll("td")].map((cell) => cell.textContent);
    expect(cells.join(" ")).not.toMatch(/\d/);
  }
  const ranking = host.querySelector(".proxy-ranking");
  for (const name of ["Idle", "Blocked", "Archived"])
    expect(ranking?.textContent).not.toContain(name);
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Usage by user"]')!.click(),
  );
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  for (const name of ["Idle", "Blocked", "Archived"])
    expect(options.filter((option) => option.textContent?.trim() === name)).toHaveLength(1);
  await act(async () =>
    options.find((option) => option.textContent?.trim() === "Blocked")!.click(),
  );
  expect(api).toHaveBeenCalledWith(
    "/api/proxy-usage?device=home&protocol=whatsapp&days=7&username=Blocked",
    expect.anything(),
  );
  expect(host.querySelectorAll(".proxy-table tbody tr")).toHaveLength(1);
  expect(host.querySelector(".proxy-table tbody th")?.textContent?.trim()).toBe("Blocked");
  expect(host.querySelector(".proxy-usage .proxy-timeline .proxy-history-plot")).toBeNull();
});

test("drops a selected directory-only WhatsApp identity when directory access expires", async () => {
  let canReadDirectory = true;
  const name = "Directory-only account";
  vi.useFakeTimers();
  try {
    vi.mocked(api).mockImplementation(async (path) => {
      if (path.startsWith("/api/proxy-clients?")) {
        if (!canReadDirectory)
          throw Object.assign(new Error("Directory read forbidden"), { status: 403 });
        return {
          configured: true,
          checkedAt: 1,
          onlineAsOf: 1,
          canDisconnect: false,
          eligibilityAvailable: true,
          users: [{ username: name, active: 0, eligible: true, canDisconnect: false }],
        };
      }
      if (path.startsWith("/api/proxy-usage?"))
        return { ...usage, users: [], knownUsers: ["Retained"] };
      if (path.startsWith("/api/whatsapp/usage?")) return { ...usage, channels: [], live: null };
      return service;
    });
    await act(async () => root.render(h(WhatsAppProxyView, { devices })));
    await act(async () =>
      host.querySelector<HTMLButtonElement>(`[aria-label="View usage for ${name}"]`)!.click(),
    );
    expect(host.querySelector(".proxy-timeline")?.textContent).toContain(name);
    canReadDirectory = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_001);
    });
    expect(host.textContent).not.toContain(name);
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Usage by user"]')!
        .click(),
    );
    const picker = document.querySelector('[role="listbox"]');
    expect(picker?.textContent).not.toContain(name);
    expect(picker?.textContent).toContain("Retained");
  } finally {
    vi.useRealTimers();
  }
});

test.each(["Forbidden by access scope", "Directory temporarily unavailable"])(
  "drops the last readable account directory after a failed refresh (%s)",
  async (reason) => {
    let readable = true;
    vi.mocked(api).mockImplementation(async (url) => {
      if (url.startsWith("/api/proxy-clients?")) {
        if (!readable) throw new Error(reason);
        return {
          configured: true,
          checkedAt: 1,
          onlineAsOf: 1,
          canDisconnect: true,
          eligibilityAvailable: true,
          users: [{ username: "Private name", active: 1, eligible: true, canDisconnect: true }],
        };
      }
      return url.startsWith("/api/proxy-usage?") ? usage : service;
    });
    vi.mocked(postJson).mockImplementation(async () => {
      readable = false;
      return { ok: true };
    });
    await act(async () => root.render(h(SocksProxyView, { devices })));
    const panel = host.querySelector(".proxy-presence")!;
    expect(panel.textContent).toContain("Access granted");
    await act(async () =>
      panel.querySelector<HTMLButtonElement>('[aria-label="Disconnect Private name"]')!.click(),
    );
    await click("Disconnect user", document.querySelector('[role="alertdialog"]')!);
    expect(panel.querySelector('[role="alert"]')?.textContent).toContain(reason);
    expect(panel.textContent).not.toContain("Private name");
    expect(panel.textContent).not.toContain("Access granted");
    await click("With access", panel);
    expect(panel.querySelector('[aria-label="Proxy users"]')).toBeNull();
    expect(panel.querySelectorAll(".proxy-live-counts strong")[2]?.textContent).toBe("—");
  },
);

test.each([401, 403])(
  "a history HTTP %i removes prior charts, the selected identity and historical options on refresh",
  async (status) => {
    let denied = false;
    vi.useFakeTimers();
    try {
      vi.mocked(api).mockImplementation(async (url) => {
        if (url.startsWith("/api/proxy-clients?"))
          return {
            configured: true,
            checkedAt: 1,
            onlineAsOf: null,
            canDisconnect: false,
            eligibilityAvailable: false,
            users: [],
          };
        if (url.startsWith("/api/proxy-usage?")) {
          if (denied)
            throw Object.assign(new Error("Historical access is no longer available"), { status });
          return usage;
        }
        return service;
      });
      await act(async () => root.render(h(SocksProxyView, { devices })));
      await click("Ali & Co");
      expect(host.querySelector(".proxy-timeline")?.textContent).toContain("Ali & Co");
      denied = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_001);
      });
      expect(host.querySelector(".proxy-timeline")?.textContent).not.toContain("Ali & Co");
      expect(host.querySelector(".proxy-usage")?.textContent).not.toContain("Ali & Co");
      expect(host.querySelector(".proxy-history-plot")).toBeNull();
      await act(async () =>
        host
          .querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Usage by user"]')!
          .click(),
      );
      expect(document.querySelector('[role="listbox"]')?.textContent).not.toContain("Ali & Co");
    } finally {
      vi.useRealTimers();
    }
  },
);
