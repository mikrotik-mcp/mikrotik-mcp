import { beforeEach, expect, test, vi } from "vite-plus/test";
import { executeMikrotikCommand } from "../../src/core/connector";
import { assertDeviceAccess } from "../../src/core/scoped-access";
import {
  readPortalAccess,
  portalPolicySnapshot,
  portalRadiusAccounts,
} from "../../src/observability/portal-access";
import { portalAdminRoutes } from "../../src/observability/portal-admin-routes";
import { recordToolCall } from "../../src/observability/recorder";
import { listAccountVpnProfiles, setAccountVpnProfile } from "../../src/proxy-portal/account";

vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: vi.fn() }));
vi.mock("../../src/core/runtime", async (orig) => ({
  ...(await orig<typeof import("../../src/core/runtime")>()),
  resolveDeviceName: (name: string) => name,
}));
vi.mock("../../src/observability/portal-access", async (orig) => ({
  ...(await orig<typeof import("../../src/observability/portal-access")>()),
  readPortalAccess: vi.fn(),
  portalPolicySnapshot: vi.fn(),
  portalRadiusAccounts: vi.fn(),
}));
vi.mock("../../src/proxy-portal/account", () => ({
  listAccountVpnProfiles: vi.fn(),
  setAccountVpnProfile: vi.fn(),
}));
vi.mock("../../src/observability/recorder", () => ({ recordToolCall: vi.fn() }));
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
