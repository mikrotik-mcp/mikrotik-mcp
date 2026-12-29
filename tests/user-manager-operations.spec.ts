import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({
    board: "CHR QEMU",
    version: { major: 7, minor: 26, raw: "7.26rc4" },
  }),
}));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test("filters profile limitation links by both exact names", async () => {
  command.mockResolvedValueOnce("profile=basic limitation=cap");
  expect(
    await run("list_user_manager_profile_limitations", {
      profile: "basic",
      limitation: "daily cap",
    }),
  ).toContain("profile=basic");
  expect(command.mock.calls[0]?.[0]).toBe(
    '/user-manager profile-limitation print detail show-ids where profile=basic and limitation="daily cap"',
  );
});
test("reports missing User Manager separately from empty links", async () => {
  command.mockResolvedValueOnce("bad command name user-manager").mockResolvedValueOnce("");
  expect(await run("list_user_manager_profile_limitations")).toContain("not available");
  expect(await run("list_user_manager_profile_limitations")).toContain("No matching");
});

test("links exactly one profile limitation and rejects duplicates", async () => {
  const input = { profile: "weekly plan", limitation: "cap" };
  command.mockResolvedValueOnce("1");
  expect(await run("add_user_manager_profile_limitation", input)).toContain("already linked");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("add_user_manager_profile_limitation", input)).toContain("linked");
  expect(command.mock.calls[2]?.[0]).toBe(
    '/user-manager profile-limitation add profile="weekly plan" limitation=cap',
  );
});

test("User Manager backups check a unique .umb file and default to no overwrite", async () => {
  const input = { name: "lab-backup", confirm: true };
  await expect(
    run("save_user_manager_database", { ...input, name: "../test.umb" }),
  ).rejects.toThrow();
  expect(await run("save_user_manager_database", { ...input, confirm: false })).toMatch(/^Error/);
  command.mockResolvedValueOnce("1");
  expect(await run("save_user_manager_database", input)).toContain("exists");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("save_user_manager_database", input)).toContain("lab-backup.umb");
  expect(command.mock.calls[2]?.[0]).toBe("/user-manager database save name=lab-backup");
  expect(command.mock.calls[3]?.[0]).toBe("/file print count-only where name=lab-backup.umb");
});

test.each([
  [{ action: "report" }, "report", "generate-report columns=uptime,download,upload"],
  [
    { action: "voucher", id: "*A", user: "alice", private_storage: true },
    "voucher *A alice",
    "generate-voucher numbers=*A",
  ],
  [{ action: "batch", prefix: "staff", count: 2 }, "batch staff 2", "disabled=yes"],
] as const)("User Manager %j suppresses raw results", async (request, confirm_target, expected) => {
  expect(await run("prepare_user_manager_output", { request, confirm_target: "other" })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  if (request.action === "voucher") command.mockResolvedValueOnce("1");
  command.mockResolvedValueOnce("private-value");
  const result = await run("prepare_user_manager_output", { request, confirm_target });
  expect(result).toContain("submitted");
  expect(result).not.toContain("private-value");
  expect(command.mock.calls.at(-1)?.[0]).toContain(expected);
});

test("replacing one backup requires its exact filename and cannot verify an old file as new", async () => {
  const input = { name: "lab", confirm: true, overwrite: true, confirm_overwrite: "lab.umb" };
  expect(
    await run("save_user_manager_database", { ...input, confirm_overwrite: "other.umb" }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await run("save_user_manager_database", input)).toMatch(/^Error/);
  expect(await run("save_user_manager_database", input)).toContain("Replacement requested");
  expect(command.mock.calls[2]?.[0]).toBe("/user-manager database save name=lab overwrite=yes");
  expect(command).toHaveBeenCalledTimes(3);
});

test("User Manager reports and vouchers support selected columns and trusted templates", async () => {
  const tool = "prepare_user_manager_output";
  const report = {
    action: "report",
    columns: ["username", "session-start", "uptime"],
    report_template: "monthly.html",
  };
  const voucher = {
    action: "voucher",
    id: "*A",
    user: "alice",
    private_storage: true,
    voucher_template: "export.csv",
  };
  await expect(
    run(tool, {
      request: { ...report, report_template: "../private.html" },
      confirm_target: "report",
    }),
  ).rejects.toThrow();
  await expect(
    run(tool, {
      request: { ...report, columns: ["username", "username"] },
      confirm_target: "report",
    }),
  ).rejects.toThrow();
  await expect(
    run(tool, {
      request: { ...voucher, private_storage: false },
      confirm_target: "voucher *A alice",
    }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("sensitive content");
  await run(tool, { request: report, confirm_target: "report" });
  expect(command.mock.calls[0]?.[0]).toBe(
    "/user-manager generate-report columns=username,session-start,uptime report-template=monthly.html",
  );
  expect(await run(tool, { request: voucher, confirm_target: "voucher *A alice" })).not.toContain(
    "sensitive content",
  );
  expect(command.mock.calls[2]?.[0]).toBe(
    "/user-manager user generate-voucher numbers=*A voucher-template=export.csv",
  );
});
test("batch length includes the prefix and activation requires explicit approval", async () => {
  const batch = (opts: Record<string, unknown>, confirm_target = "batch lab 2") =>
    run("prepare_user_manager_output", {
      request: { action: "batch", prefix: "lab", count: 2, ...opts },
      confirm_target,
    });
  for (const invalid of [
    { username_length: 30 },
    { password_length: "same-as-username", password_characters: ["numbers"] },
    { disabled: false },
  ]) {
    expect(await batch(invalid)).toMatch(/^Error/);
  }
  for (const password_length of ["empty", "same-as-username", 10])
    expect(await batch({ disabled: false, password_length }, "batch lab 2 enabled")).toMatch(
      /^Error/,
    );
  await expect(batch({ password_length: 33 })).rejects.toThrow();
  await expect(batch({ username_characters: ["uppercase", "uppercase"] })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("account material");
  expect(
    await batch({
      username_length: 29,
      username_characters: ["numbers", "uppercase"],
      password_length: 24,
      password_characters: ["lowercase", "numbers"],
      profile: "basic",
      group: "default",
      caller_id: "bind",
      shared_users: "unlimited",
      comment: "lab only",
    }),
  ).not.toContain("account material");
  expect(command.mock.calls[0]?.[0]).toBe(
    '/user-manager user add-batch-users username-prefix=lab number-of-users=2 username-length=29 username-characters=numbers,uppercase password-length=24 password-characters=lowercase,numbers profile=basic group=default caller-id=bind shared-users=unlimited comment="lab only" disabled=yes',
  );
  await batch({ disabled: false }, "batch lab 2 enabled");
  expect(command.mock.calls[1]?.[0]).toContain(
    "password-length=16 password-characters=uppercase,lowercase,numbers disabled=no",
  );
});
test("session limits include RouterOS named modes and user reads exclude credentials", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("name=lab");
  await run("add_user_manager_profile", { name: "lab", override_shared_users: "off" });
  expect(command.mock.calls[0]?.[0]).toContain("validity=unlimited override-shared-users=off");
  command.mockResolvedValueOnce("*1 name=test");
  await run("update_user_manager_user", { name: "test", shared_users: "unlimited" });
  expect(command.mock.calls[2]?.[0]).toContain("shared-users=unlimited");
  command.mockResolvedValueOnce("name=test").mockResolvedValueOnce("name=test");
  await run("list_user_manager_users", {});
  await run("get_user_manager_user", { name: "test" });
  for (const [text] of command.mock.calls.slice(3)) {
    expect(text).toContain("print detail proplist=name,disabled,group,shared-users");
    expect(text).not.toMatch(/password|otp-secret/);
  }
});

const planMenu = "/user-manager/profile";
test.each([
  ["validity", "0s"],
  ["validity", "10ms"],
  ["validity", "12.5s"],
  ["validity", "4294967296s"],
  ["price", 1.009],
  ["price", "1.999"],
  ["price", "01.20"],
  ["price", -1],
  ["price", "42949672.96"],
  ["override_shared_users", 2147483648],
  ["override_shared_users", "4294967295"],
] as const)(
  "rejects lossy profile %s=%s across create and both edit paths",
  async (field, value) => {
    await expect(
      run("add_user_manager_profile", { name: "plan", [field]: value }),
    ).rejects.toThrow();
    await expect(
      run("update_user_manager_profile", { id: "*1", confirm: true, [field]: value }),
    ).rejects.toThrow();
    expect(
      await run("edit_routeros_item", {
        menu: planMenu,
        id: "*1",
        confirm_target: `${planMenu} *1`,
        properties: { [field.replaceAll("_", "-")]: value },
      }),
    ).toContain("Error:");
    expect(command).not.toHaveBeenCalled();
  },
);
test("profile amounts use decimal units and whole-second durations up to the device bounds", async () => {
  command.mockResolvedValue("");
  await run("add_user_manager_profile", {
    name: "plan",
    validity: "1.5h",
    price: 0.29,
    override_shared_users: "2147483647",
  });
  expect(command.mock.calls[0]?.[0]).toContain(
    "validity=1.5h price=0.29 override-shared-users=2147483647",
  );
  await run("add_user_manager_profile", {
    name: "max",
    validity: "4294967295s",
    price: "42949672.95",
  });
  expect(command.mock.calls[2]?.[0]).toContain("price=42949672.95");
});
test("account and bulk limits reject silent clamping and advertise the verified range", async () => {
  const shared_users = 2147483648;
  await expect(run("update_user_manager_user", { name: "one", shared_users })).rejects.toThrow();
  await expect(
    run("prepare_user_manager_output", {
      request: { action: "batch", prefix: "test", count: 2, shared_users },
      confirm_target: "batch test 2",
    }),
  ).rejects.toThrow();
  const described = await run("describe_routeros_fields", {
    menu: "/user-manager/user",
    operation: "set",
  });
  expect(described).toContain("2147483647");
  expect(command).not.toHaveBeenCalled();
});
test("profile reads and filters agree on units, while explicit raw get retains hundredths", async () => {
  const input = { menu: planMenu, id: "*1", value_name: "price" };
  command
    .mockResolvedValueOnce(
      '{"total":3,"rows":[{".id":"*1","price":109},{".id":"*2","price":120},{".id":"*3","price":0}]}',
    )
    .mockResolvedValueOnce("value=1.09")
    .mockResolvedValueOnce("value=109");
  const list = JSON.parse(
    z
      .string()
      .parse(
        await run("read_routeros_table", { menu: planMenu, fields: ["price"], order_by: "price" }),
      ),
  );
  expect(list.rows.map((r: { price: number }) => r.price)).toEqual([0, 1.09, 1.2]);
  expect(JSON.parse(z.string().parse(await run("read_routeros_table", input))).values.price).toBe(
    "1.09",
  );
  expect(command.mock.calls[1]?.[0]).toContain("value-name=price as-string");
  expect(
    JSON.parse(z.string().parse(await run("read_routeros_table", { ...input, as_string: false })))
      .values.price,
  ).toBe("109");
  expect(command.mock.calls[2]?.[0]).not.toContain("as-string");
  expect(
    await run("read_routeros_table", {
      menu: planMenu,
      filters: [{ field: "price", value: "01.20" }],
    }),
  ).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(3);
});
test("payment preview explains CHR rejection and add stops before writing on 7.26rc4 CHR", async () => {
  const menu = "/user-manager/payment";
  expect(await run("add_routeros_item", { menu })).toContain("CHR 7.26rc4");
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { currency: "USD", price: 1, profile: "plan", user: "lab" },
    }),
  ).toMatch(/^Error: CHR 7.26rc4/);
  expect(command).not.toHaveBeenCalled();
});
test("payment message verifies the selected ID and never returns its text", async () => {
  const menu = "/user-manager/payment";
  const input = {
    menu,
    id: "*2",
    confirm_target: `${menu} *2`,
    properties: { "user-message": 'check "$x"' },
  };
  command
    .mockResolvedValueOnce("true\r\n")
    .mockResolvedValueOnce("false")
    .mockRejectedValueOnce(new Error('check "$x"'));
  expect(await run("edit_routeros_item", input)).toBe("Payment message verified.");
  const wire = command.mock.calls[0]?.[0];
  expect(wire).toContain("/user-manager payment find where .id=*2");
  expect(wire).toContain("/user-manager payment get number=*2 value-name=user-message");
  expect(wire).toContain("\\$x");
  for (let i = 0; i < 2; i++)
    expect(await run("edit_routeros_item", input)).toMatch(/^Error: Payment message unconfirmed/);
});

test("a missing or unverifiable user cannot report success or leak write errors", async () => {
  for (const raw of ["", "Flags: X - DISABLED", "failure: password=fixture"]) {
    command.mockResolvedValueOnce(raw);
    const out = await run("update_user_manager_user", { name: "none", password: "fixture" });
    expect(out).toContain("unconfirmed");
    expect(out).not.toContain("fixture");
  }
  command.mockResolvedValueOnce("*F X name=new shared-users=2");
  expect(
    await run("update_user_manager_user", { name: "one", new_name: "new", shared_users: 2 }),
  ).toContain("updated successfully");
  const wire = command.mock.calls.at(-1)?.[0];
  expect(wire).toContain('find where name="one"');
  expect(wire).toContain('where .id=$uid and name="new" and shared-users=2');
});
