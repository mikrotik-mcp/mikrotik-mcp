import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const caps = vi.hoisted(() => vi.fn());
vi.mock("../src/core/capability-cache", () => ({ getCapabilities: caps }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => {
  command.mockReset();
  caps
    .mockReset()
    .mockResolvedValue({ board: "CHR QEMU", version: { major: 7, minor: 26, raw: "7.26rc4" } });
});

test("filters profile limitation links by both exact names", async () => {
  command.mockResolvedValueOnce("profile=basic limitation=cap");
  expect(
    await run("list_user_manager_profile_limitations", {
      profile: "basic",
      limitation: "daily cap",
    }),
  ).toContain("profile=basic");
  expect(command.mock.calls[0]?.[0]).toBe(
    '/user-manager profile-limitation print detail show-ids where ([:tostr $"profile"]="basic") and ([:tostr $"limitation"]="daily cap")',
  );
});
test("reports missing User Manager separately from empty links", async () => {
  command.mockResolvedValueOnce("bad command name user-manager").mockResolvedValueOnce("");
  expect(await run("list_user_manager_profile_limitations")).toContain("not available");
  expect(await run("list_user_manager_profile_limitations")).toContain("No matching");
});

test("links exactly one profile limitation and rejects duplicates", async () => {
  const input = { profile: "weekly plan", limitation: "cap" };
  command.mockResolvedValueOnce("skipped").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await run("add_user_manager_profile_limitation", input)).toContain("already linked");
  expect(command).toHaveBeenCalledTimes(1);
  expect(await run("add_user_manager_profile_limitation", input)).toContain("linked");
  expect(command.mock.calls[1]?.[0]).toContain(
    '/user-manager profile find where name="weekly plan"',
  );
  expect(command.mock.calls[1]?.[0]).toContain("/user-manager limitation find where name=cap");
  expect(command.mock.calls[2]?.[0]).toContain(
    'where .id=*F and ([:tostr $"profile"]="weekly plan")',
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
  command
    .mockResolvedValueOnce("*0")
    .mockResolvedValueOnce("*B")
    .mockResolvedValue("account material");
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
    ":put [/user-manager user group find where name=default]",
  );
  expect(command.mock.calls[1]?.[0]).toBe(":put [/user-manager profile find where name=basic]");
  expect(command.mock.calls[2]?.[0]).toBe(
    '/user-manager user add-batch-users username-prefix=lab number-of-users=2 username-length=29 username-characters=numbers,uppercase password-length=24 password-characters=lowercase,numbers profile=*B group=*0 caller-id=bind shared-users=unlimited comment="lab only" disabled=yes',
  );
  await batch({ disabled: false }, "batch lab 2 enabled");
  expect(command.mock.calls[3]?.[0]).toContain(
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
test.each(["7.17.2", "7.25.3", "7.26rc4"])(
  "payment preview and manual add on CHR %s",
  async (raw) => {
    caps.mockResolvedValue({ board: "CHR QEMU", version: { raw } });
    const menu = "/user-manager/payment";
    expect(await run("add_routeros_item", { menu })).toContain(raw);
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { currency: "USD", price: 1, profile: "plan", user: "lab" },
      }),
    ).toContain(`Error: CHR ${raw} rejects`);
    expect(command).not.toHaveBeenCalled();
  },
);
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

test("assignment copies bind both full names and verify a single new id", async () => {
  const input = { user: "alice", profile: "gold", copy_from: "*A" };
  command
    .mockResolvedValueOnce("skipped")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect(await run("assign_user_manager_profile", input)).toContain("Nothing added");
  expect(command).toHaveBeenCalledTimes(1);
  expect(await run("assign_user_manager_profile", input)).toContain("unconfirmed");
  expect(await run("assign_user_manager_profile", input)).toContain("verified *F");
  const wire = command.mock.calls[0][0];
  expect(wire).toContain("user find where name=alice");
  expect(wire).toContain("profile find where name=gold");
  expect(wire).toContain("user-profile find where .id=*A");
  expect(wire).toContain("user=[:pick $lhs 0] profile=[:pick $rhs 0] copy-from=*A]");
  expect(command.mock.lastCall?.[0]).toContain(
    'where .id=*F and ([:tostr $"user"]="alice") and ([:tostr $"profile"]="gold")',
  );
});

test("abbreviations and ambiguous groups never reach account writes", async () => {
  const account = { name: "test", group: "sta", disabled: true };
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*1;*2")
    .mockResolvedValueOnce("*1")
    .mockResolvedValueOnce("");
  expect(await run("add_user_manager_user", { ...account, password: "example" })).toContain(
    "full User Manager group",
  );
  expect(await run("update_user_manager_user", account)).toContain("full User Manager group");
  expect(
    await run("prepare_user_manager_output", {
      request: { action: "batch", prefix: "lab", count: 2, group: "staff", profile: "ba" },
      confirm_target: "batch lab 2",
    }),
  ).toContain("full User Manager profile");
  expect(command.mock.calls.every(([cmd]) => cmd.includes(" find where name="))).toBe(true);
});

test("a group edit pins the ID and checks the full saved name", async () => {
  command.mockResolvedValueOnce("*0").mockResolvedValueOnce("*5 name=amy group=staff");
  expect(await run("update_user_manager_user", { name: "amy", group: "staff" })).toContain(
    "successfully",
  );
  const cmd = command.mock.lastCall?.[0];
  expect(cmd).toContain("set numbers=$uid group=*0");
  expect(cmd).toContain('and ([:tostr $"group"]="staff")');
});

test.each([17, 25])(
  "7.%i uses native User Manager methods on list, create and reset",
  async (minor) => {
    caps.mockResolvedValue({ version: { major: 7, minor } });
    const menu = "/user-manager/user/group";
    const properties = { name: "lab", "outer-auths": "eap-tls", "inner-auths": "" };
    command
      .mockResolvedValueOnce("lab eap-tls")
      .mockResolvedValueOnce("*1")
      .mockResolvedValueOnce("1");
    expect(await run("list_user_manager_user_groups")).toContain("eap-tls");
    expect(command.mock.calls[0]?.[0]).toBe(
      "/user-manager user group print proplist=name,outer-auths,inner-auths",
    );
    await run("add_routeros_item", { menu, properties, confirm_menu: menu });
    expect(command.mock.calls[1]?.[0]).toContain('outer-auths=eap-tls inner-auths=""');
    command.mockReset().mockImplementation(async (cmd) => {
      if (cmd.includes("/console inspect"))
        return "self reset cmd\nchild numbers arg\nchild name arg\nchild outer-auths arg\nchild inner-auths arg";
      if (cmd.includes(" reset numbers=")) return "";
      return JSON.stringify({
        ".id": "*1",
        name: "lab",
        default: false,
        "outer-auths": ["eap-tls"],
        "inner-auths": [],
      });
    });
    const req = { menu, id: "*1", properties };
    const plan = JSON.parse(z.string().parse(await run("reset_routeros_properties", req)));
    expect(plan.command).toContain("outer-auths=eap-tls");
    expect(
      await run("reset_routeros_properties", { ...req, confirm_target: plan.confirm_target }),
    ).toContain("verified");
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { name: "lab", "allowed-auth-methods": "eap-tls" },
      }),
    ).toContain("requires outer-auths");
  },
);

test.each([
  ["/user-manager/user", "group"],
  ["/user-manager/user-profile", "user"],
  ["/user-manager/user-profile", "profile"],
  ["/user-manager/profile-limitation", "limitation"],
  ["/user-manager/profile-limitation", "profile"],
])("exact %s %s filters compare the entire saved name", async (menu, field) => {
  command.mockResolvedValue("");
  await run("read_routeros_table", {
    menu,
    ids_only: true,
    filters: [{ field, value: "gold", operator: "!=" }],
  });
  expect(command.mock.lastCall?.[0]).toContain(`([:tostr $"${field}"]!="gold")`);
  if (field === "user") {
    expect(await run("describe_routeros_fields", { menu, operation: "get", field })).toContain(
      "user",
    );
    command.mockResolvedValue("value=alice");
    expect(await run("read_routeros_table", { menu, id: "*1", value_name: "user" })).toContain(
      '"user":"alice"',
    );
  }
});

test("profile activation confirms the assignment, refuses stale previews and checks running-active", async () => {
  const action = "/user-manager/user-profile/activate-user-profile",
    id = "*A",
    input = { action, id },
    tool = "run_routeros_item_action";
  const row = (state = "waiting", user = "alice") =>
    JSON.stringify([{ ".id": id, state, user, profile: "gold" }]);
  command
    .mockResolvedValueOnce(row())
    .mockResolvedValueOnce(row("waiting", "bob"))
    .mockResolvedValueOnce(row("used"))
    .mockResolvedValueOnce(row("running-active"));
  const preview = z.string().parse(await run(tool, input));
  const confirm_target = JSON.stringify(["test", action, id, "alice", "gold", "waiting"]);
  expect(preview).toContain(confirm_target);
  expect(await run(tool, { ...input, confirm_target })).toContain("mismatch");
  expect(await run(tool, input)).toContain("Only a waiting");
  expect(await run(tool, input)).toContain("already active");
  expect(command.mock.calls.every(([cmd]) => !cmd.includes(" activate-user-profile "))).toBe(true);
  for (const [state, result] of [
    ["running", "not active"],
    ["waiting", "unconfirmed"],
    ["running-active", "verified active"],
  ]) {
    command
      .mockResolvedValueOnce(row())
      .mockResolvedValueOnce("accepted")
      .mockResolvedValueOnce(row(state));
    expect(await run(tool, { ...input, confirm_target })).toContain(result);
    expect(command.mock.calls.at(-2)?.[0]).toContain(
      'where .id=*A and ([:tostr $"user"]="alice") and ([:tostr $"profile"]="gold") and state=waiting',
    );
    expect(command.mock.calls.at(-2)?.[0]).toContain("activate-user-profile numbers=$hits");
  }
});

test("schedule edits reject an abbreviated reference before writing", async () => {
  const menu = "/user-manager/profile-limitation";
  command.mockResolvedValue("0");
  for (const field of ["profile", "limitation"]) {
    const reply = await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { [field]: "lab" },
    });
    expect(reply).toContain(`exact ${field} name`);
    expect(command.mock.lastCall?.[0]).toBe(
      `/user-manager ${field} print count-only where name=lab`,
    );
  }
  expect(command.mock.calls.every(([cmd]) => !cmd.includes(" set "))).toBe(true);
});
