import { beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import { proxyClientRoutes } from "../../src/observability/proxy-clients";
import type { ProxyUsageStore } from "../../src/observability/proxy-usage-history";
const { access, policy, kick, online, audit } = vi.hoisted(() => ({
  access: vi.fn(),
  policy: vi.fn(),
  kick: vi.fn(),
  online: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: access }));
vi.mock("../../src/socks5/access", async (original) => ({
  ...(await original<typeof import("../../src/socks5/access")>()),
  listSocksAccess: policy,
}));
vi.mock("../../src/whatsapp/access", async (original) => ({
  ...(await original<typeof import("../../src/whatsapp/access")>()),
  listWhatsAppAccess: policy,
}));
vi.mock("../../src/core/proxy-disconnect-file", async (original) => ({
  ...(await original<typeof import("../../src/core/proxy-disconnect-file")>()),
  disconnectFileSessions: kick,
}));
vi.mock("../../src/observability/recorder", () => ({ recordToolCall: audit }));
function request(init?: RequestInit, query = "device=r&protocol=socks5") {
  const url = new URL(`http://dashboard.local/api/proxy-clients?${query}`);
  return proxyClientRoutes(new Request(url, init), url, {
    online,
  } as unknown as ProxyUsageStore).then((r) => r!);
}
beforeEach(() => {
  vi.resetAllMocks();
  setConfig(
    MikrotikConfigSchema.parse({
      defaultDevice: "r",
      devices: {
        r: {
          whatsapp: {
            containerName: "wa",
            publicHost: "relay.example",
            accessDirectory: "/disk/wa-policy",
          },
          socks5: {
            containerName: "gate",
            publicHost: "relay.example",
            publicPort: 1080,
            accessDirectory: "/disk/policy",
          },
        },
      },
    }),
  );
  online.mockReturnValue({
    sampledAt: 42,
    disconnectSupported: true,
    sharedActive: null,
    users: [
      { username: "used", active: 2 },
      { username: "retired", active: 1 },
    ],
  });
  policy.mockResolvedValue({
    configured: true,
    users: [
      { username: "used", enabled: true },
      { username: "idle", enabled: true },
      { username: "retired", enabled: true, globalDisabled: true },
      { username: "denied", enabled: false },
    ],
  });
});
test("lists the WhatsApp RADIUS roster with effective access when no one is connected", async () => {
  const query = "device=r&protocol=whatsapp";
  online.mockReturnValue(null);
  const full = await (await request(undefined, query)).json();
  expect(full.users).toEqual([
    {
      username: "denied",
      eligible: false,
      inRadius: true,
      recentBytes: null,
      active: null,
      canDisconnect: false,
    },
    {
      username: "idle",
      eligible: true,
      inRadius: true,
      recentBytes: null,
      active: null,
      canDisconnect: false,
    },
    {
      username: "retired",
      eligible: false,
      inRadius: true,
      recentBytes: null,
      active: null,
      canDisconnect: false,
    },
    {
      username: "used",
      eligible: true,
      inRadius: true,
      recentBytes: null,
      active: null,
      canDisconnect: false,
    },
  ]);
  online.mockReturnValue({
    sampledAt: 42,
    users: [{ username: "former", active: 1, recentBytes: 64 }],
  });
  let live = await (await request(undefined, query)).json();
  expect(live.users.find((u: { username: string }) => u.username === "former")).toMatchObject({
    eligible: false,
    inRadius: false,
    recentBytes: 64,
    active: 1,
  });
  access.mockImplementation((_devices, tool) => {
    if (tool === "list_user_manager_users") throw new Error("Directory outside scope");
  });
  live = await (await request(undefined, query)).json();
  expect(policy).toHaveBeenCalledTimes(2);
  expect(live).toMatchObject({
    eligibilityAvailable: false,
    users: [{ username: "former", eligible: null, inRadius: null, recentBytes: 64, active: 1 }],
  });
});
test("distinguishes fresh connections, inactive eligible users and in-flight sessions of disabled accounts", async () => {
  const result = await (await request()).json();
  expect(result).toMatchObject({ onlineAsOf: 42, eligibilityAvailable: true, canDisconnect: true });
  expect(result.users).toEqual([
    { username: "used", eligible: true, active: 2, canDisconnect: true },
    { username: "retired", eligible: false, active: 1, canDisconnect: true },
    { username: "idle", eligible: true, active: 0, canDisconnect: false },
  ]);
  online.mockReturnValue(null);
  expect((await (await request()).json()).users).toEqual([
    { username: "idle", eligible: true, active: null, canDisconnect: false },
    { username: "used", eligible: true, active: null, canDisconnect: false },
  ]);
  policy.mockRejectedValue(new Error("not available"));
  expect(await (await request()).json()).toMatchObject({
    eligibilityAvailable: false,
    onlineAsOf: null,
    users: [],
  });
});
test("checks device scope and origin before dispatching one targeted, audited protocol operation", async () => {
  const op = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "used" }),
  };
  expect(
    (await request({ ...op, headers: { ...op.headers, origin: "https://other.invalid" } })).status,
  ).toBe(403);
  expect((await request({ ...op, body: '{"username":"used","enabled":false}' })).status).toBe(400);
  access.mockImplementation((_d, name) => {
    if (name === "disconnect_proxy_user") throw new Error("denied");
  });
  expect((await request(op)).status).toBe(403);
  expect(kick).not.toHaveBeenCalled();
  access.mockReset();
  expect((await request(op)).status).toBe(200);
  expect(kick).toHaveBeenCalledWith("r", "socks5", "used");
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({ tool: "disconnect_proxy_user", isError: false }),
  );
  access.mockImplementation(() => {
    throw new Error("outside");
  });
  expect((await request()).status).toBe(403);
});
vi.mock("../../src/mtproxy/service", async (original) => ({
  ...(await original<object>()),
  listMtproxy: async () => ({
    users: [
      { username: "used", enabled: true, expiresAt: null },
      { username: "past", enabled: true, expiresAt: "2001-01-01" },
      { username: "gone", enabled: true, expiresAt: null },
    ],
  }),
  mtproxyDisconnectSupported: async () => true,
}));
vi.mock("../../src/core/proxy-policy", async (original) => ({
  ...(await original<object>()),
  listProxyRadiusAccounts: async () => [
    { username: "used" },
    { username: "past" },
    { username: "gone", globalDisabled: true },
  ],
}));
test("Telegram eligibility requires both a valid credential and an enabled account", async () => {
  setConfig(
    MikrotikConfigSchema.parse({
      defaultDevice: "r",
      devices: {
        r: {
          mtproxy: {
            apiUrl: "https://control.example.test",
            tokenFrom: "env:TELEMT_FIXTURE_API_TOKEN",
          },
        },
      },
    }),
  );
  const response = await request(undefined, "device=r&protocol=mtproxy");
  expect(await response.json()).toMatchObject({
    eligibilityAvailable: true,
    users: [
      { username: "used", eligible: true },
      { username: "retired", eligible: false },
    ],
  });
});
test("unsupported methods, malformed disconnects and unconfigured policies are distinguished", async () => {
  expect((await request(undefined, "")).status).toBe(400);
  expect((await request({ method: "PUT" })).status).toBe(405);
  for (const body of ["{", "{}"])
    expect(
      (
        await request({
          method: "POST",
          body,
          headers: { "content-type": "application/json", origin: "http://dashboard.local" },
        })
      ).status,
    ).toBe(400);
  policy.mockResolvedValue({ configured: false });
  expect(await (await request()).json()).toMatchObject({ eligibilityAvailable: false });
});
