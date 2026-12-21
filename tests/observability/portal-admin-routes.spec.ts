import { listSocksAccess, setSocksAccess } from "../../src/socks5/access";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { executeMikrotikCommand } from "../../src/core/connector";
import { assertDeviceAccess } from "../../src/core/scoped-access";
import {
  commitPortalPolicy,
  managedPortalRules,
  delayPortalRelayUpdate,
  confirmPortalRelayUpdate,
  detectGatewayDrift,
  readPortalAccess,
  portalPolicySnapshot,
  portalRadiusAccounts,
} from "../../src/observability/portal-access";
import {
  portalAdminRoutes,
  startPortalPolicyReconciliation,
} from "../../src/observability/portal-admin-routes";
import { recordToolCall } from "../../src/observability/recorder";
import {
  listAccountVpnProfiles,
  setAccountVpnProfile,
  syncAccountWireGuardPeer,
} from "../../src/proxy-portal/account";

import {
  portalLimitSummary,
  resourceConnectionAllowed,
  reconcilePortalResources,
  withdrawProtocolResources,
  setPortalQuota,
  revokePortalResource,
} from "../../src/proxy-portal/resources";
vi.mock("../../src/proxy-portal/resources", async (orig) => ({
  ...(await orig<typeof import("../../src/proxy-portal/resources")>()),
  reconcilePortalResources: vi.fn(),
  resourceConnectionAllowed: vi.fn(),
  withdrawProtocolResources: vi.fn(),
  portalLimitSummary: vi.fn(),
  setPortalQuota: vi.fn(),
  revokePortalResource: vi.fn(),
}));
vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: vi.fn() }));
vi.mock("../../src/core/runtime", async (orig) => ({
  ...(await orig<typeof import("../../src/core/runtime")>()),
  tryResolveDeviceName: (name: string) => name,
  listDevices: () => ({ names: ["lab"], default: "lab" }),
}));
vi.mock("../../src/observability/portal-access", async (orig) => ({
  ...(await orig<typeof import("../../src/observability/portal-access")>()),
  managedPortalRules: vi.fn(),
  discoverPortalAccounts: vi.fn(),
  confirmPortalRelayUpdate: vi.fn(),
  delayPortalRelayUpdate: vi.fn(),
  detectGatewayDrift: vi.fn(),
  commitPortalPolicy: vi.fn(),
  readPortalAccess: vi.fn(),
  portalPolicySnapshot: vi.fn(),
  portalRadiusAccounts: vi.fn(),
}));
vi.mock("../../src/proxy-portal/account", () => ({
  syncAccountWireGuardPeer: vi.fn(),
  listAccountVpnProfiles: vi.fn(),
  setAccountVpnProfile: vi.fn(),
}));
vi.mock("../../src/observability/recorder", () => ({ recordToolCall: vi.fn() }));
vi.mock("../../src/socks5/access", async (orig) => ({
  ...(await orig<typeof import("../../src/socks5/access")>()),
  listSocksAccess: vi.fn(),
  setSocksAccess: vi.fn(),
}));
const origin = "https://dashboard.example.test";
function request(action: string, body?: unknown, requestOrigin = origin) {
  const url = new URL(`/api/portal-admin/${action}?device=lab&protocol=openvpn`, origin);
  const req =
    body === undefined
      ? new Request(url)
      : new Request(url, {
          method: "POST",
          headers: { origin: requestOrigin, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
  return portalAdminRoutes(req, url);
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(executeMikrotikCommand).mockResolvedValue(
    JSON.stringify([
      { name: "alice", disabled: "false" },
      { name: "bob", disabled: "yes" },
    ]),
  );
  vi.mocked(portalRadiusAccounts).mockResolvedValue([
    { username: "alice", globalDisabled: false },
    { username: "bob", globalDisabled: true },
  ]);
  vi.mocked(readPortalAccess).mockResolvedValue({
    openvpn: true,
    wireguard: true,
    socks5: false,
    mtproxy: false,
    whatsapp: false,
  });
  vi.mocked(portalPolicySnapshot).mockResolvedValue({
    enabled: true,
    adopted: true,
    defaultAllow: false,
    revision: 1,
    overrides: [],
    pending: [],
  });
  vi.mocked(listAccountVpnProfiles).mockResolvedValue([
    { username: "alice", protocol: "openvpn" },
    { username: "bob", protocol: "wireguard" },
  ]);
  vi.mocked(portalLimitSummary).mockImplementation(async (_device, proto) => ({
    capacity: { limit: proto === "mtproxy" ? 20 : null, used: proto === "mtproxy" ? 3 : 0 },
    globalLimit: proto === "mtproxy" ? 2 : 1,
    maxLimit: proto === "mtproxy" || proto === "whatsapp" ? 32 : 1,
    overrides: [],
  }));
});

test("exposes profile assignment metadata to the scoped admin without returning files", async () => {
  const response = await request("policy");
  expect(response?.status).toBe(200);
  expect(await response?.json()).toMatchObject({
    profiles: ["alice"],
    accounts: [
      { username: "alice", globalDisabled: false },
      { username: "bob", globalDisabled: true },
    ],
    canEdit: true,
  });
});
test("the matrix reads one account directory and profile index, with write scopes per column", async () => {
  vi.mocked(assertDeviceAccess).mockImplementation((_devices, name) => {
    if (name === "enable_wireguard_peer") throw new Error("read only");
  });
  const result = await request("matrix");
  expect(result?.status).toBe(200);
  const matrix = await result?.json();
  expect(matrix.accounts).toHaveLength(2);
  expect(Object.keys(matrix.protocols).sort()).toEqual([
    "mtproxy",
    "openvpn",
    "socks5",
    "whatsapp",
    "wireguard",
  ]);
  expect(matrix.protocols.openvpn).toMatchObject({ canEdit: true, profiles: ["alice"] });
  expect(matrix.protocols.wireguard).toMatchObject({
    canEdit: false,
    profiles: ["bob"],
    limits: { capacity: { limit: null, used: 0 }, globalLimit: 1, maxLimit: 1, overrides: [] },
  });
  expect(matrix.protocols.mtproxy).toMatchObject({
    limits: { capacity: { limit: 20, used: 3 }, globalLimit: 2, maxLimit: 32, overrides: [] },
  });
  expect(matrix.protocols.socks5).toMatchObject({
    profiles: [],
    limits: { capacity: { limit: null, used: 0 }, globalLimit: 1, maxLimit: 1, overrides: [] },
  });
  expect(portalRadiusAccounts).toHaveBeenCalledTimes(1);
  expect(listAccountVpnProfiles).toHaveBeenCalledTimes(1);
});

test("matrix keeps healthy columns independent and checks access before listing accounts", async () => {
  vi.mocked(listAccountVpnProfiles).mockRejectedValue(new Error("private diagnostic"));
  const body = await (await request("matrix"))?.json();
  expect(body.protocols.openvpn).toEqual({ error: "Policy unavailable for this protocol." });
  expect(body.protocols.whatsapp).toMatchObject({ enabled: true });
  expect(JSON.stringify(body)).not.toContain("private diagnostic");
  expect((await request("matrix", {}))?.status).toBe(405);
  vi.mocked(portalRadiusAccounts).mockClear();
  vi.mocked(assertDeviceAccess).mockImplementation(() => {
    throw new Error("denied");
  });
  expect((await request("matrix"))?.status).toBe(403);
  expect(portalRadiusAccounts).not.toHaveBeenCalled();
});

test("bulk policies use the complete directory and scoped write permissions, report durable queued work and audit the result", async () => {
  const matrix = await (await request("matrix"))?.json();
  const input = {
    scope: "bulk",
    protocol: "wireguard",
    rule: "allow",
    revision: 1,
    inventoryRevision: matrix.inventoryRevision,
    enableIfOff: true,
  };
  expect(input.inventoryRevision).toMatch(/^[a-f0-9]{64}$/);
  expect((await request("policy", { ...input, usernames: ["alice"] }))?.status).toBe(400);
  expect((await request("policy", input, "https://other.example.test"))?.status).toBe(403);
  vi.mocked(assertDeviceAccess).mockImplementation((_d, name) => {
    if (name === "enable_wireguard_peer") throw new Error("forbidden");
  });
  expect((await request("policy", input))?.status).toBe(403);
  expect(commitPortalPolicy).not.toHaveBeenCalled();
  vi.mocked(assertDeviceAccess).mockReset();
  const receipt = { affected: 1, skipped: 1, skippedDisabled: 1, skippedReplaced: 0 };
  vi.mocked(commitPortalPolicy).mockResolvedValue(receipt);
  vi.mocked(portalPolicySnapshot).mockRejectedValueOnce(new Error("private diagnostic"));
  vi.mocked(portalPolicySnapshot).mockResolvedValue({
    ...matrix.protocols.wireguard,
    pending: [{ username: "alice", enabled: 1, issue: null }],
  });
  const result = await request("policy", input);
  expect(result?.status).toBe(202);
  expect(await result?.json()).toMatchObject({
    ok: true,
    ...receipt,
    pending: 1,
    syncIssue: expect.stringContaining("retried"),
  });
  expect(commitPortalPolicy).toHaveBeenCalledWith("lab", input, matrix.accounts);
  expect(recordToolCall).toHaveBeenLastCalledWith(
    expect.objectContaining({
      args: expect.objectContaining({
        protocol: "wireguard",
        rule: "allow",
        scope: "bulk",
        pending: 1,
        ...receipt,
      }),
    }),
  );
  expect(JSON.stringify(vi.mocked(recordToolCall).mock.lastCall)).not.toContain(
    "private diagnostic",
  );
});
test("rejects cross-origin assignments, unknown accounts and a narrowed admin before storing any profile", async () => {
  const profile = { protocol: "openvpn", username: "alice", content: "PRIVATE TEST MATERIAL" };
  expect((await request("profile", profile, "https://other.example.test"))?.status).toBe(403);
  expect((await request("profile", { ...profile, username: "missing" }))?.status).toBe(404);
  vi.mocked(assertDeviceAccess).mockImplementation((_d, name) => {
    if (name === "disconnect_ovpn_session") throw new Error("blocked");
  });
  expect((await request("profile", profile))?.status).toBe(403);
  expect(setAccountVpnProfile).not.toHaveBeenCalled();
});
test("binds uploads to the chosen account and keeps private configuration out of the audit", async () => {
  const content = "client\nremote private.example.test\n";
  const response = await request("profile", { username: "bob", protocol: "openvpn", content });
  expect(response?.status).toBe(200);
  expect(setAccountVpnProfile).toHaveBeenCalledWith("lab", "bob", "openvpn", content, false);
  expect(recordToolCall).toHaveBeenCalledWith(
    expect.objectContaining({
      args: { action: "profile", operation: "assign", username: "bob", protocol: "openvpn" },
    }),
  );
  expect(JSON.stringify(vi.mocked(recordToolCall).mock.calls)).not.toContain(
    "private.example.test",
  );
});

test("monitoring paths cannot receive a policy mutation and require the protocol read scope", async () => {
  expect(
    (
      await request("operations", {
        scope: "global",
        enabled: true,
        defaultAllow: true,
        revision: 0,
        protocol: "openvpn",
      })
    )?.status,
  ).toBe(405);
  vi.mocked(assertDeviceAccess).mockImplementation((_d, tool) => {
    if (tool === "list_ovpn_sessions") throw new Error("Read scope denied");
  });
  expect((await request("history"))?.status).toBe(403);
  expect((await request("operations"))?.status).toBe(403);
});

test("rejects replaced RADIUS principals and foreign origins before mutating issued connections", async () => {
  vi.mocked(portalRadiusAccounts).mockResolvedValue([
    { username: "alice", identityChanged: true, globalDisabled: true },
  ]);
  const input = {
    username: "alice",
    protocol: "openvpn",
    id: "a29ab1af-a24b-43f9-ae38-0db22c72e35b",
  };
  expect((await request("revoke-issued", input))?.status).toBe(409);
  expect(
    (await request("quota", { protocol: "openvpn", username: "alice", limit: 1 }))?.status,
  ).toBe(409);
  expect((await request("disconnect", { protocol: "openvpn", username: "alice" }))?.status).toBe(
    409,
  );
  expect(
    (
      await request(
        "quota",
        { protocol: "openvpn", username: null, limit: 0 },
        "https://other.example.test",
      )
    )?.status,
  ).toBe(403);
});

test("scoped admin can inherit an account limit and passes immutable protocol and owner to native revoke", async () => {
  const id = "a29ab1af-a24b-43f9-ae38-0db22c72e35b";
  expect(
    (await request("quota", { protocol: "openvpn", username: "alice", limit: null }))?.status,
  ).toBe(200);
  expect(setPortalQuota).toHaveBeenCalledWith("lab", "openvpn", "alice", null);
  expect(
    (await request("revoke-issued", { protocol: "openvpn", username: "alice", id }))?.status,
  ).toBe(200);
  expect(revokePortalResource).toHaveBeenCalledWith("lab", "alice", id, "admin", "openvpn");
  vi.mocked(assertDeviceAccess).mockImplementation((_d, t) => {
    if (t === "disconnect_ovpn_session") throw new Error("Narrow scope");
  });
  expect(
    (await request("revoke-issued", { protocol: "openvpn", username: "alice", id }))?.status,
  ).toBe(403);
  expect(revokePortalResource).toHaveBeenCalledTimes(1);
});

test("inventory requests reject names outside the enabled registry before querying a router", async () => {
  const url = new URL("/api/portal-admin/matrix?device=missing", origin);
  expect((await portalAdminRoutes(new Request(url), url))?.status).toBe(404);
  expect(executeMikrotikCommand).not.toHaveBeenCalled();
});

test("reconciliation retries only failed accounts, respects quota and skips unchanged gateway users", async () => {
  vi.useFakeTimers();
  const wg = { device: "lab", protocol: "wireguard" } as const;
  const socks = { device: "lab", protocol: "socks5" } as const;
  vi.mocked(managedPortalRules).mockResolvedValue([wg, socks]);
  vi.mocked(reconcilePortalResources).mockResolvedValue(undefined);
  vi.mocked(resourceConnectionAllowed).mockImplementation(async (_, user) => user !== "limited");
  vi.mocked(listSocksAccess).mockResolvedValue({
    configured: true,
    users: [
      { username: "alice", enabled: true },
      { username: "bob", enabled: true },
    ],
  } as never);
  const pending = [
    { username: "alice", enabled: true },
    { username: "bob", enabled: false },
    { username: "limited", enabled: true },
  ];
  vi.mocked(portalPolicySnapshot).mockResolvedValue({ pending } as never);
  vi.mocked(syncAccountWireGuardPeer).mockRejectedValueOnce(new Error("private diagnostic"));
  const stop = startPortalPolicyReconciliation();
  try {
    await vi.advanceTimersByTimeAsync(60000);
    expect(delayPortalRelayUpdate).toHaveBeenCalledWith(
      wg,
      "alice",
      "The gateway could not verify this change.",
    );
    expect(confirmPortalRelayUpdate).not.toHaveBeenCalledWith(wg, "alice", true);
    expect(withdrawProtocolResources).toHaveBeenCalledWith("lab", "bob", "wireguard");
    expect(syncAccountWireGuardPeer).toHaveBeenCalledWith("lab", "limited", false);
    expect(confirmPortalRelayUpdate).toHaveBeenCalledWith(wg, "limited", true);
    expect(detectGatewayDrift).toHaveBeenCalledWith(
      socks,
      new Map([
        ["alice", true],
        ["bob", true],
      ]),
    );
    expect(setSocksAccess).not.toHaveBeenCalledWith(expect.anything(), {
      username: "alice",
      enabled: true,
    });
    expect(setSocksAccess).toHaveBeenCalledWith(expect.anything(), {
      username: "bob",
      enabled: false,
    });
    vi.mocked(portalPolicySnapshot).mockResolvedValue({ pending: pending.slice(0, 1) } as never);
    await vi.advanceTimersByTimeAsync(60000);
    expect(confirmPortalRelayUpdate).toHaveBeenCalledWith(wg, "alice", true);
    expect(delayPortalRelayUpdate).toHaveBeenCalledOnce();
  } finally {
    stop();
    vi.useRealTimers();
  }
});
