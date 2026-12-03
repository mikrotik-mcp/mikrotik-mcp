import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { getAccessPolicy, installAccessPolicy } from "../../src/core/access";
import { executeMikrotikCommand } from "../../src/core/connector";
import { getConfig, setConfig } from "../../src/core/runtime";
import { aaaRoutes } from "../../src/observability/dashboard";

vi.mock("../../src/core/connector", async (actual) => ({
  ...(await actual<typeof import("../../src/core/connector")>()),
  executeMikrotikCommand: vi.fn(),
}));
const run = vi.mocked(executeMikrotikCommand);
const originalConfig = getConfig();
const originalAccess = getAccessPolicy();
beforeEach(() => {
  run.mockReset();
  setConfig(
    MikrotikConfigSchema.parse({ devices: { home: { host: "192.0.2.3" } }, defaultDevice: "home" }),
  );
  installAccessPolicy({ enabled: false, scope: {} });
});
afterEach(() => {
  setConfig(originalConfig);
  installAccessPolicy(originalAccess);
});
async function call(
  action: string,
  body?: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  const url = new URL(`http://localhost/api/aaa/${action}?device=home`);
  const req = body
    ? new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ device: "home", ...body }),
      })
    : new Request(url);
  return (await aaaRoutes(req, url))!;
}
test("returns masked User Manager passwords and OTPs and rejects denied inventory reads", async () => {
  run
    .mockResolvedValueOnce('0 name=ali password="fixture-password" otp-secret="fixture-otp"')
    .mockResolvedValueOnce("*A");
  const allowed = await call("list/um-users");
  expect(allowed.status).toBe(200);
  const payload = await allowed.text();
  expect(payload).toContain("••••••");
  expect(payload).not.toContain("fixture-password");
  expect(payload).not.toContain("fixture-otp");
  run.mockClear();
  installAccessPolicy({
    enabled: true,
    scope: {
      denyTools: [
        "list_user_manager_users",
        "list_user_manager_profiles",
        "list_user_manager_user_profiles",
      ],
    },
  });
  for (const slug of ["um-users", "um-profiles", "um-user-profiles"])
    expect((await call(`list/${slug}`)).status).toBe(403);
  expect(run).not.toHaveBeenCalled();
});
test("validates every profile assignment capability before any part of an account is written", async () => {
  for (const denied of [
    "list_user_manager_profiles",
    "list_user_manager_user_profiles",
    "assign_user_manager_profile",
  ]) {
    installAccessPolicy({ enabled: true, scope: { denyTools: [denied] } });
    for (const action of ["add", "update"])
      expect(
        (
          await call(action, {
            slug: "um-users",
            id: "ali",
            fields: { name: "ali", password: "fixture", profile: "daily" },
          })
        ).status,
      ).toBe(403);
  }
  expect(run).not.toHaveBeenCalled();
});
test("honors read-only mode on edits, rejects a denied revocation, and bounds same-origin JSON before writes", async () => {
  const account = { slug: "um-users", id: "ali", fields: { name: "ali" } };
  setConfig({ ...getConfig(), readOnly: true });
  for (const action of ["add", "update", "toggle", "remove"])
    expect((await call(action, account)).status).toBe(403);
  setConfig({ ...getConfig(), readOnly: false });
  installAccessPolicy({
    enabled: true,
    scope: { denyTools: ["remove_user_manager_user", "aaa_mutate"] },
  });
  expect((await call("remove", account)).status).toBe(403);
  expect((await call("remove", { slug: "um-user-profiles", id: "*A" })).status).toBe(403);
  const rejectedHeaders: Record<string, string>[] = [
    { origin: "https://elsewhere.test" },
    { "sec-fetch-site": "cross-site" },
    { "content-type": "text/plain" },
  ];
  for (const headers of rejectedHeaders)
    expect((await call("add", account, headers)).status).toBe(403);
  expect((await call("add", { ...account, fields: { name: "x".repeat(9000) } })).status).toBe(413);
  expect(run).not.toHaveBeenCalled();
});
