import { beforeEach, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import { userTools } from "../src/tools/users";

const command = vi.hoisted(() => vi.fn<(text: string) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/runtime")>()),
  getDevice: () => ({ username: "admin+ct" }),
}));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };
const run = (name: string, args: Record<string, unknown> = {}) => {
  const tool = userTools.find((entry) => entry.name === name);
  if (!tool) throw new Error(name);
  return tool.handler(args as never, ctx);
};
beforeEach(() => {
  command.mockReset().mockResolvedValue("");
});

test("group creation validates policies and verifies by returned id or name", async () => {
  expect(await run("add_user_group", { name: "ops", policy: ["unknown"] })).toContain(
    "Invalid policy",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("name=ops policy=read");
  expect(await run("add_user_group", { name: "ops", policy: ["read"], skin: "default" })).toContain(
    "created successfully",
  );
  expect(command.mock.calls[1][0]).toContain(".id=*A");
  command.mockResolvedValueOnce("2").mockResolvedValueOnce("");
  expect(await run("add_user_group", { name: "ops", policy: ["read"] })).toContain("with ID: 2");
  command.mockResolvedValueOnce("failure");
  expect(await run("add_user_group", { name: "ops", policy: ["read"] })).toContain(
    "Failed to create",
  );
  command.mockResolvedValueOnce("").mockResolvedValueOnce("name=ops");
  expect(await run("add_user_group", { name: "ops", policy: ["read"] })).toContain(
    "created successfully",
  );
  command.mockResolvedValueOnce("").mockResolvedValueOnce("");
  expect(await run("add_user_group", { name: "ops", policy: ["read"] })).toContain(
    "unable to verify",
  );
});

test("active sessions, disconnection and export report router responses", async () => {
  expect(await run("get_active_users")).toContain("No active users");
  command.mockResolvedValueOnce(
    " .id=*A name=ops address=192.0.2.1 via=ssh when=2026-01-01 12:00:00\n.id=*B name=ops address=192.0.2.2 via=ssh when=2026-01-01 12:01:00",
  );
  expect(await run("get_active_users")).toContain(".id=*B name=ops");
  const args = {
    user_id: "*A",
    expected_address: "192.0.2.1",
    expected_when: "2026-01-01 12:00:00",
  };
  command.mockResolvedValueOnce("failure: denied");
  expect(await run("disconnect_user", args)).toMatchObject({ isError: true });
  for (const status of ["missing", "changed", "protected"]) {
    command.mockResolvedValueOnce(status);
    expect(await run("disconnect_user", args)).toContain("Skipped");
  }
  command.mockResolvedValueOnce("removed");
  expect(await run("disconnect_user", args)).toContain("Logout requested");
  const script = command.mock.calls.at(-1)![0];
  for (const value of [
    ...Object.values(args),
    "admin",
    '/user active request-logout numbers=($row->".id")',
  ])
    expect(script).toContain(value);
  command.mockResolvedValueOnce("removed").mockResolvedValueOnce("0");
  expect(await run("disconnect_user", { ...args, method: "remove" })).toContain("no longer active");
  const remove = command.mock.calls.at(-2)![0];
  for (const value of [
    ...Object.values(args),
    "admin",
    '/user active remove numbers=($row->".id")',
  ])
    expect(remove).toContain(value);
  expect(remove).not.toContain("request-logout");
  command.mockResolvedValueOnce("removed").mockResolvedValueOnce("1");
  expect(await run("disconnect_user", { ...args, method: "remove" })).toMatchObject({
    isError: true,
  });
  command.mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("disconnect_user", args)).toContain("no longer active");
  expect(command.mock.calls.at(-1)?.[0]).toBe("/user active print count-only where .id=*A");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("disconnect_user", args)).toMatchObject({ isError: true });
  expect(await run("export_user_config")).toContain("user_config.rsc");
  command.mockResolvedValueOnce("saved");
  expect(await run("export_user_config", { filename: "backup" })).toContain("Export result: saved");
  command.mockResolvedValueOnce("failure: missing file");
  expect(await run("set_user_ssh_keys", { username: "ops", key_file: "key.pub" })).toContain(
    "Failed to import",
  );
});

test("group in use cannot be deleted", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("2");
  expect(await run("remove_user_group", { name: "ops" })).toContain("2 users are using");
  expect(command).toHaveBeenCalledTimes(2);
});

test("active user detail explicitly requests group and filters local logins even for radius=false", async () => {
  await run("get_active_users", { group: "ops team", via: "ssh", radius: false, detail: true });
  expect(command.mock.calls[0]?.[0]).toContain(
    'proplist=name,address,via,when,group,radius,by-romon where group="ops team" and via="ssh" and radius=no]',
  );
  await run("get_active_users", { radius: false });
  expect(command.mock.calls[1]?.[0]).toContain("print as-value where radius=no]");
});
