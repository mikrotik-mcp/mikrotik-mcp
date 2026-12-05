import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { portalBridgeHandler, readBridgeToken } from "../src/proxy-portal/bridge";

const state = vi.hoisted(() => ({
  enabled: vi.fn(),
  policy: vi.fn(),
  profile: vi.fn(),
  overview: vi.fn(),
  revoke: vi.fn(),
}));
vi.mock("../src/observability/portal-access", () => ({
  hasEnabledPortalAccount: state.enabled,
  readPortalAccess: state.policy,
}));
vi.mock("../src/proxy-portal/account", () => ({
  accountOverview: state.overview,
  accountProfile: state.profile,
  revokeAccountDevice: state.revoke,
  startAccountWireguardSampler: vi.fn(),
}));

const handle = portalBridgeHandler("home", "private-test-token", {});
function call(data: unknown, token = "private-test-token") {
  return handle(
    new Request("https://private.example/internal/portal", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(data),
    }),
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  state.enabled.mockResolvedValue(true);
  state.policy.mockResolvedValue({ socks5: true });
});

describe("private portal bridge", () => {
  it("authenticates the relay before accepting a subject", async () => {
    expect((await call({ action: "access", username: "alice" }, "wrong")).status).toBe(401);
    expect(state.enabled).not.toHaveBeenCalled();
    expect((await call({ action: "access", username: "alice", device: "elsewhere" })).status).toBe(
      400,
    );
  });

  it("uses the bound router and the live account policy", async () => {
    const req = { action: "profile", username: "alice", protocol: "socks5" };
    state.profile.mockResolvedValue({ content: "client settings" });
    expect((await call(req)).status).toBe(200);
    expect(state.profile).toHaveBeenCalledWith("home", "alice", "socks5");
    expect((await call({ ...req, protocol: "wireguard" })).status).toBe(403);
    state.enabled.mockResolvedValue(false);
    expect((await call(req)).status).toBe(403);
  });

  it("withholds secrets if access changes while retrieving them", async () => {
    state.policy.mockResolvedValueOnce({ openvpn: true }).mockResolvedValue({});
    state.profile.mockResolvedValue({ content: "private-profile-content" });
    const res = await call({ action: "profile", username: "alice", protocol: "openvpn" });
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("private-profile-content");
  });
});

it("checks private account data again after the history lookup", async () => {
  state.overview.mockResolvedValue({ devices: ["private-session"] });
  state.policy.mockResolvedValueOnce({ socks5: true }).mockResolvedValue({});
  const result = await call({ action: "overview", username: "alice", days: 7 });
  expect(result.status).toBe(403);
  expect(await result.text()).not.toContain("private-session");
});

it("requires owner-private bearer storage and refuses filesystem aliases", () => {
  const dir = mkdtempSync(join(tmpdir(), "portal-credential-"));
  const file = join(dir, "token");
  try {
    writeFileSync(file, `${"ab".repeat(32)}\n`, { mode: 0o600 });
    expect(readBridgeToken(file)).toHaveLength(64);
    chmodSync(file, 0o644);
    expect(() => readBridgeToken(file)).toThrow();
    chmodSync(file, 0o600);
    const link = join(dir, "linked");
    symlinkSync(file, link);
    expect(() => readBridgeToken(link)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
