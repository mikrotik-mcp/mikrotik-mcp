import { beforeEach, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import { userTools } from "../src/tools/users";

const version = vi.hoisted(() => vi.fn<() => { major: number; minor: number } | null>());
vi.mock("../src/core/routeros-v6", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/routeros-v6")>()),
  routerOSVersion: version,
}));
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
  version.mockReset().mockReturnValue(null);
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

test.each([19, 20, 26])(
  "selects one session command on RouterOS 7.%i without retry",
  async (minor) => {
    version.mockReturnValue({ major: 7, minor });
    const args = { user_id: "*A", expected_address: "192.0.2.1", expected_when: "login" };
    const method = minor < 20 ? "request-logout" : "remove";
    expect(
      await run("disconnect_user", { ...args, method: minor < 20 ? "remove" : "request-logout" }),
    ).toMatchObject({ isError: true });
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("removed").mockResolvedValueOnce("0");
    expect(await run("disconnect_user", args)).toContain(
      minor < 20 ? "Logout requested" : "no longer active",
    );
    expect(command.mock.calls[0]?.[0]).toContain(`/user active ${method} numbers=`);
    expect(command).toHaveBeenCalledTimes(minor < 20 ? 1 : 2);
    if (minor >= 20)
      expect(command.mock.calls[1]?.[0]).toBe("/user active print count-only where .id=*A");
  },
);
test("rejects session disconnect before any RouterOS 6 write", async () => {
  version.mockReturnValue({ major: 6, minor: 49 });
  expect(
    await run("disconnect_user", {
      user_id: "*A",
      expected_address: "192.0.2.1",
      expected_when: "login",
    }),
  ).toMatchObject({ isError: true, text: expect.stringContaining("RouterOS 6") });
  expect(command).not.toHaveBeenCalled();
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
    'proplist=name,address,via,when,group,radius,by-romon where ([:tostr $"group"]="ops team") and ([:tostr $"via"]="ssh") and radius=no]',
  );
  await run("get_active_users", { radius: false });
  expect(command.mock.calls[1]?.[0]).toContain("print as-value where radius=no]");
});

function projected(...fields: string[]) {
  return fields.map((field) => `${Buffer.byteLength(field)}:${field},`).join("\n");
}

test("active_only selects exact non-RADIUS accounts once and preserves list filters", async () => {
  command
    .mockResolvedValueOnce(["lab", "lab", "lab 2"].map((n) => projected(n)).join("\n"))
    .mockResolvedValueOnce("*4 lab");
  expect(
    await run("list_users", { active_only: true, show_ids: true, disabled_only: true }),
  ).toContain("*4 lab");
  expect(command.mock.calls[0]?.[0]).toContain("/user active print as-value where !radius");
  expect(command.mock.calls[1]?.[0]).toBe(
    '/user print show-ids where disabled=yes (name="lab" or name="lab 2")',
  );
  await run("list_user_groups", { show_ids: true });
  expect(command.mock.calls[2]?.[0]).toBe("/user group print show-ids");
});

test("active_only never falls back to all users on an empty or malformed session list", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("failure: no access");
  expect(await run("list_users", { active_only: true })).toContain("No active");
  expect(await run("list_users", { active_only: true })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(2);
});

const account = {
  copy_from: "*2",
  name: "newuser",
  password: "sample-only",
  group: "lab",
  disabled: true,
};
test("local copies require an exact group, a password and a disabled destination", async () => {
  for (const override of [
    { password: "" },
    { group: undefined },
    { disabled: false },
    { copy_from: "1" },
  ]) {
    expect(await run("add_user", { ...account, ...override })).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("add_user", account)).toContain("exact name");
  expect(command.mock.calls[0]?.[0]).toBe(":put [/user group find where name=lab]");
  expect(command).toHaveBeenCalledTimes(1);
});

test.each([
  ["true", true],
  ["", true],
  ["false", false],
  ["unknown", false],
] as const)(
  "verify disabled account copies when the projected flag is '%s'",
  async (disabled, verified) => {
    command
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*3")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(projected("*3", "newuser", "lab", disabled));
    const result = await run("add_user", account);
    expect(result).toContain(verified ? "verified *3" : "unconfirmed");
    expect(command.mock.calls[2]?.[0]).toBe(
      ":put [/user add name=newuser password=sample-only group=*F disabled=yes copy-from=*2]",
    );
    expect(command.mock.calls[4]?.[0]).toContain(
      "/user print as-value where .id=*3 and disabled=yes",
    );
    expect(result).not.toContain(account.password);
  },
);

test.each([
  "",
  projected("*4", "newuser", "lab", ""),
  projected("*3", "other", "lab", ""),
  projected("*3", "newuser", "other", ""),
])("a missing or mismatched disabled row cannot confirm a copy (%#)", async (readback) => {
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*3")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(readback);
  expect(await run("add_user", account)).toContain("unconfirmed");
  expect(command.mock.calls.filter(([cmd]) => cmd.includes("/user add "))).toHaveLength(1);
});

test("account copy errors never echo a password", async () => {
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockRejectedValueOnce(new Error(account.password));
  const result = await run("add_user", account);
  expect(result).toContain("unconfirmed");
  expect(result).not.toContain(account.password);
});

test("legacy add and print can use opposite hex case without changing the account ID", async () => {
  command
    .mockResolvedValueOnce("*0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*b")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(projected("*B", "newuser", "lab", ""));
  expect(await run("add_user", account)).toContain("verified *b");
});

test.each(["add_user", "update_user"])(
  "%s refuses a group abbreviation before writing",
  async (tool) => {
    expect(await run(tool, { name: "test", group: "fu", password: "example" })).toContain(
      "exact name",
    );
    expect(command).toHaveBeenCalledExactlyOnceWith(":put [/user group find where name=fu]", ctx);
  },
);

test.each(["enable_user", "disable_user", "update_user", "update_user_group"])(
  "%s refuses empty and missing readbacks",
  async (tool) => {
    const request = { name: "unknown", comment: "check" };
    command.mockResolvedValueOnce("missing").mockResolvedValueOnce("");
    expect(await run(tool, request)).toContain("not found");
    expect(await run(tool, request)).toContain("unconfirmed");
  },
);

test("a router refusal to rename a login is reported without echoing credentials", async () => {
  command.mockRejectedValueOnce(new Error("failure: user name can't be changed password=private"));
  const result = await run("update_user", { name: "lab", new_name: "newlab", password: "private" });
  expect(result).toContain("refused to change");
  expect(result).not.toContain("private");
  expect(command).toHaveBeenCalledTimes(1);
});

test("clearing a group skin sets and checks the default", async () => {
  command.mockResolvedValueOnce("0 name=lab skin=default");
  expect(await run("update_user_group", { name: "lab", skin: "" })).toContain("successfully");
  expect(command.mock.calls[0]?.[0]).toContain("set numbers=$uid skin=default");
  expect(command.mock.calls[0]?.[0]).toContain("where .id=$uid and name=lab and skin=default");
});

const sourceRights =
  "local;read;!telnet;!ssh;!ftp;!reboot;!write;!policy;!test;!winbox;!password;!web;!sniff;!sensitive;!api;!romon;!rest-api";
test.each([[], ["read"], ["!read"]].map((policy) => ({ policy })))(
  "group copy denies every unlisted right with $policy",
  async ({ policy }) => {
    const selected = sourceRights.replace(
      "local;read",
      policy.includes("read") ? "!local;read" : "!local;!read",
    );
    command
      .mockResolvedValueOnce(projected("*4", "base", sourceRights))
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*5")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(projected("*5", "ops", selected.split(";").reverse().join(";")));
    const result = await run("add_user_group", { name: "ops", copy_from: "*4", policy });
    expect(result).toContain("verified *5");
    expect(command.mock.calls[2]?.[0]).toContain(
      `policy=${selected.replaceAll(";", ",")} copy-from=*4`,
    );
  },
);
test("unknown grants block copying and inherited grants fail verification", async () => {
  const input = { name: "ops", copy_from: "*4" };
  command.mockResolvedValueOnce(projected("*4", "base", `${sourceRights};future`));
  expect(await run("add_user_group", input)).toContain("No group added");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockResolvedValueOnce(projected("*4", "base", sourceRights))
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*5")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(projected("*5", "ops", sourceRights));
  expect(await run("add_user_group", input)).toContain("permissions unconfirmed");
});
