import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test.each([
  ["generate_hotspot_vouchers", "uptime_limit", {}],
  ["add_hotspot_user", "limit_uptime", { name: "guest", password: "test" }],
  ["update_hotspot_user", "limit_uptime", { id: "*A" }],
] as const)(
  "%s accepts only whole seconds within RouterOS uptime bounds",
  async (name, key, base) => {
    const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
    const schema = z.object(tool.inputSchema ?? {});
    for (const value of ["1500ms", "4294967296s", "-1s"])
      expect(schema.safeParse({ confirm: true, ...base, [key]: value }).success).toBe(false);
    for (const value of ["0s", "1h30m", "01:30:00", "4294967295s"])
      expect(schema.parse({ confirm: true, ...base, [key]: value })).toHaveProperty(key, value);
  },
);

test("update_hotspot_user scopes a patch to the confirmed ID without defaults", async () => {
  const input = { id: "*B", confirm: true };
  expect(await run("update_hotspot_user", input)).toMatch(/^Error/);
  expect(await run("update_hotspot_user", { ...input, comment: "x", confirm: false })).toMatch(
    /^Error/,
  );
  expect(await run("update_hotspot_user", { ...input, comment: "x", unset: ["comment"] })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("update_hotspot_user", { ...input, profile: "staff", limit_bytes_total: 0 }),
  ).toContain("accepted");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/ip hotspot user set numbers=*B profile=staff limit-bytes-total=0",
  );
  expect(command.mock.calls[0]?.[0]).toBe(command.mock.calls[2]?.[0]);
});
const credentials = { password: 'test "value"', otp_secret: "KRSXG5BAORSXG5BA" };
const edit = {
  confirm: true,
  id: "*D",
  name: "new guest",
  confirm_current_name: "old guest",
  ...credentials,
};
test("credential edits require the old account name, a fresh ID and an available new name", async () => {
  const update = (patch: Record<string, unknown>) =>
    run("update_hotspot_user", { ...edit, ...patch });
  expect(await update({ confirm_current_name: undefined })).toContain("confirm_current_name");
  await expect(update({ otp_secret: "not a key" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await update({})).toContain("changed");
  expect(await update({})).toContain("unavailable");
  expect(command.mock.calls.every(([c]) => c.startsWith("/ip hotspot user print count-only"))).toBe(
    true,
  );
  command
    .mockReset()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await update({})).toContain("Account ID and name verified");
  const commands = command.mock.calls.map(([c]) => c);
  expect(commands[0]).toContain('.id=*D and name="old guest"');
  expect(commands[1]).toContain('where name="new guest"');
  expect(commands[2]).toContain(
    'set numbers=*D name="new guest" password="test \\"value\\"" otp-secret=KRSXG5BAORSXG5BA',
  );
  expect(commands[3]).toContain('.id=*D and name="new guest"');
  expect(commands[3]).not.toMatch(/password|otp-secret/);
});
test.each(["add_hotspot_user", "update_hotspot_user"])(
  "%s protects both fields on transport errors and in audits",
  async (tool) => {
    const input = { ...edit, name: "old guest" };
    if (tool === "update_hotspot_user") command.mockResolvedValueOnce("1");
    command.mockRejectedValueOnce(new Error(JSON.stringify(credentials)));
    const result = await run(tool, input);
    expect(result).toContain("unknown");
    expect(command.mock.calls.at(-1)?.[0]).toContain(`otp-secret=${credentials.otp_secret}`);
    if (tool === "add_hotspot_user")
      expect(command.mock.calls.at(-1)?.[0]).toContain("disabled=yes");
    const { auditArguments } = await import("../src/observability/event");
    for (const data of [
      result,
      JSON.stringify(auditArguments(tool, input, false)),
      JSON.stringify(auditArguments("invoke_tool", { tool, arguments: input }, false)),
    ]) {
      expect(data).not.toContain("value");
      expect(data).not.toContain(credentials.otp_secret);
    }
  },
);

test("update_hotspot_user stops on missing targets and RouterOS rejection", async () => {
  const input = { id: "*B", confirm: true, unset: ["comment"] };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: no permissions");
  expect(await run("update_hotspot_user", input)).toMatch(/^Error/);
  expect(await run("update_hotspot_user", input)).toContain("rejected");
  expect(command.mock.calls[2]?.[0]).toBe('/ip hotspot user set numbers=*B comment=""');
});

test("voucher redemption requires a unique waiting guest and a local voucher, then verifies one session", async () => {
  const name = "redeem_hotspot_voucher",
    input = {
      ip: "192.0.2.3",
      mac: "02:11:22:33:44:55",
      batch: "hotel",
      voucher_password: "g012abc",
      confirm_guest: "192.0.2.3 02:11:22:33:44:55",
    };
  expect(await run(name, { ...input, confirm_guest: "other" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run(name, input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: g012abc");
  expect(await run(name, input)).not.toContain(input.voucher_password);
  expect(command).toHaveBeenCalledTimes(5);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run(name, input)).toContain("Confirmed");
  expect(command.mock.calls[5]?.[0]).toContain("authorized=no and bypassed=no");
  expect(command.mock.calls[6]?.[0]).toContain('comment="voucher-batch: hotel"');
  expect(command.mock.calls[7]?.[0]).toContain(
    "/ip hotspot active login ip=192.0.2.3 mac-address=02:11:22:33:44:55 user=g012abc password=g012abc",
  );
  expect(command.mock.calls[8]?.[0]).toContain("/ip hotspot active print count-only");
  const { auditArguments } = await import("../src/observability/event");
  expect(JSON.stringify(auditArguments(name, input, false))).not.toContain(input.voucher_password);
});

test("domain vouchers require consent, a MAC-bound local account and a verified RADIUS session", async () => {
  const name = "redeem_hotspot_voucher";
  const guest = { ip: "192.0.2.3", mac: "02:ab:22:33:44:55", batch: "hotel" };
  const consent = `${guest.ip} ${guest.mac}`;
  const input = {
    ...guest,
    domain: "guest.test",
    voucher_user: "guest123",
    voucher_password: "issued123Voucher456",
    confirm_guest: `${consent} guest.test`,
  };
  for (const args of [
    { ...input, confirm_guest: consent },
    { ...input, voucher_user: undefined },
    { ...input, voucher_password: "g012abc" },
    { ...input, domain: undefined, confirm_guest: consent },
    { ...input, domain: undefined, voucher_user: undefined, confirm_guest: consent },
  ])
    expect(await run(name, args)).toMatch(/^Error/);
  await expect(run(name, { ...input, domain: "guest.test;print" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();

  for (let i = 0; i < 6; i++) {
    command.mockReset();
    for (let n = 0; n < i; n++) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce(i === 3 ? "2" : "0");
    expect(await run(name, input)).toMatch(/^Error/);
    expect(command).toHaveBeenCalledTimes(i + 1);
    expect(JSON.stringify(command.mock.calls)).not.toContain(input.voucher_password);
  }
  for (const count of ["0", "1"]) {
    command.mockReset();
    for (let n = 0; n < 6; n++) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("").mockResolvedValueOnce(count);
    const result = await run(name, input);
    expect(result).toMatch(count === "1" ? /^Confirmed/ : /^Error/);
    expect(result).not.toContain(input.voucher_password);
    const commands = command.mock.calls.map(([c]) => c);
    expect(commands[1]).toContain(
      '/user-manager user print count-only where comment="voucher-batch: hotel" and name=guest123 and disabled=no and caller-id=02:AB:22:33:44:55',
    );
    expect(commands[2]).toContain("split-user-domain=yes");
    expect(commands[3]).toBe('/radius print count-only where service~"hotspot" and disabled=no');
    expect(commands[4]).toContain("address=127.0.0.1");
    expect(commands[4]).toContain("domain=guest.test");
    expect(commands[5]).toContain("/user-manager get enabled");
    expect(commands[5]).toContain(
      "/user-manager router print count-only where address=127.0.0.1 and disabled=no",
    );
    expect(commands[6]).toContain("user=guest123 password=issued123Voucher456 domain=guest.test");
    expect(commands[7]).toContain(
      "user=guest123 and login-by=admin and radius=yes and domain=guest.test",
    );
    expect(commands).toHaveLength(8);
  }
});

test("HotSpot copies do not inherit OTP secrets and reject active destinations", async () => {
  const args = { name: "guest", password: "testphrase", confirm: true, copy_from: "*A" };
  expect(await run("add_hotspot_user", { ...args, disabled: false })).toContain("disabled");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("false");
  expect(await run("add_hotspot_user", args)).toContain("new OTP");
  expect(command.mock.calls[0]?.[0]).toContain(":len [");
  command
    .mockClear()
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("1");
  expect(await run("add_hotspot_user", args)).toContain("accepted");
  expect(command.mock.calls[2]?.[0]).toContain('otp-secret=""');
});

test.each(["MZXW6YTBOI", "mzxw6ytboi======"])(
  "normalize Base32 OTP padding in HotSpot creation and edits (%s)",
  async (key) => {
    const args = { ...edit, otp_secret: key };
    for (const tool of ["add_hotspot_user", "update_hotspot_user"]) {
      command.mockReset();
      if (tool === "update_hotspot_user")
        command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
      command.mockRejectedValueOnce(new Error("failure"));
      await run(tool, args);
      expect(command.mock.calls.at(-1)?.[0]).toContain('otp-secret="MZXW6YTBOI======"');
    }
    for (const invalid of ["A", "AAA", "MZXW6YTBOI=", "MZXW6YTB===="]) {
      await expect(run("add_hotspot_user", { ...args, otp_secret: invalid })).rejects.toThrow();
    }
  },
);
