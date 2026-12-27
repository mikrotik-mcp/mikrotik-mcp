import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { wirelessTools } from "../src/tools/wireless";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "wifi", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = wirelessTools.find((entry) => entry.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => {
  command.mockReset();
});

test.each([true, false])(
  "assigns an existing profile and verifies it, modern=%s",
  async (modern) => {
    if (!modern)
      command
        .mockResolvedValueOnce("bad command name wifi")
        .mockResolvedValueOnce("bad command name wifiwave2");
    command.mockResolvedValue("1");
    const result = await run("set_wireless_security_profile", {
      interface_name: "wifi1",
      security_profile: "guest wifi",
    });
    expect(result).toContain("verified");
    const path = modern ? "/interface wifi" : "/interface wireless";
    const field = modern ? "security" : "security-profile";
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      `${path} set [find name=wifi1] ${field}="guest wifi"`,
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain(`and ${field}="guest wifi"`);
  },
);
test("assignment fails closed on a missing profile or failed readback", async () => {
  const input = { interface_name: "wifi1", security_profile: "guest" };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run("set_wireless_security_profile", input)).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await run("set_wireless_security_profile", input)).toContain("not confirmed");
});

test.each([true, false])(
  "creates a named PSK profile and verifies it, modern=%s",
  async (modern) => {
    if (!modern)
      command
        .mockResolvedValueOnce("bad command name wifi")
        .mockResolvedValueOnce("bad command name wifiwave2");
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    const result = await run("create_wireless_security_profile", {
      name: "guest wifi",
      passphrase: "random sample",
    });
    expect(result).toContain("created");
    expect(result).not.toContain("random sample");
    expect(command.mock.calls.at(-2)?.[0]).toContain(
      modern
        ? 'wifi security add name="guest wifi" authentication-types=wpa2-psk passphrase="random sample"'
        : 'wireless security-profiles add name="guest wifi" authentication-types=wpa2-psk mode=dynamic-keys wpa2-pre-shared-key="random sample"',
    );
  },
);
test("rejects duplicate names, unsupported authentication and short secrets before writing", async () => {
  const input = { name: "guest", passphrase: "random sample" };
  await expect(
    run("create_wireless_security_profile", { ...input, passphrase: "short" }),
  ).rejects.toThrow();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run("create_wireless_security_profile", input)).toContain("already used");
  command
    .mockResolvedValueOnce("bad command name wifi")
    .mockResolvedValueOnce("bad command name wifiwave2")
    .mockResolvedValueOnce("1");
  expect(
    await run("create_wireless_security_profile", { ...input, authentication: "wpa3-psk" }),
  ).toContain("Legacy");
  expect(command.mock.calls.every(([cmd]) => !cmd.includes(" add"))).toBe(true);
});
test("never echoes a secret in a RouterOS error", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("failure: random sample");
  const result = await run("create_wireless_security_profile", {
    name: "office",
    passphrase: "random sample",
  });
  expect(result).toContain("Error:");
  expect(result).not.toContain("random sample");
});

test("removes a profile only after checking both modern reference types", async () => {
  for (const value of ["1", "1", "0", "0", "", "0"]) command.mockResolvedValueOnce(value);
  expect(await run("remove_wireless_security_profile", { name: "guest wifi" })).toContain(
    "removed",
  );
  expect(command.mock.calls.at(-2)?.[0]).toBe(
    '/interface wifi security remove [find name="guest wifi"]',
  );
});
test.each(["1", "failure: no permission"])(
  "refuses removal when the configuration reference check returns %s",
  async (value) => {
    for (const reply of ["1", "1", "0", value]) command.mockResolvedValueOnce(reply);
    expect(await run("remove_wireless_security_profile", { name: "guest" })).toContain("Error:");
    expect(command.mock.calls.some(([cmd]) => cmd.includes(" remove"))).toBe(false);
  },
);

test("lists only selected access fields on modern Wi-Fi with stable IDs", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(".id=*AA;action=reject");
  expect(
    await run("list_wireless_access_list", { mac: "aa:bb:cc:dd:ee:ff", interface: "wifi1" }),
  ).toContain("*AA");
  const cmd = command.mock.calls[1]![0];
  expect(cmd).toContain(
    "/interface wifi access-list print as-value proplist=action,interface,mac-address,disabled,signal-range,comment",
  );
  expect(cmd).toContain("where mac-address=AA:BB:CC:DD:EE:FF and interface=wifi1");
});
test("access rules distinguish spaces from dashes in existing interface names", async () => {
  const rows = new Map([
    ['"wifi lab"', ".id=*1;interface=wifi lab;action=accept"],
    ["wifi-lab", ".id=*2;interface=wifi-lab;action=reject"],
  ]);
  command.mockImplementation(async (cmd) => {
    if (cmd.endsWith("print count-only")) return "2";
    const filter = cmd.split(" where interface=")[1]?.slice(0, -1);
    return rows.get(filter) ?? "";
  });
  const name = "list_wireless_access_list";
  expect(await run(name, { interface: "wifi lab" })).toBe(rows.get('"wifi lab"'));
  expect(await run(name, { interface: "wifi-lab" })).toBe(rows.get("wifi-lab"));
  expect(await run(name, { interface: "wifi  lab" })).toContain("No matching");
  await expect(run(name, { interface: "wifi\nlab" })).rejects.toThrow();
});

test("legacy access rules use authentication and forwarding", async () => {
  command
    .mockResolvedValueOnce("bad command name wifi")
    .mockResolvedValueOnce("bad command name wifiwave2")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("");
  expect(await run("list_wireless_access_list")).toContain("No matching");
  expect(command.mock.calls.at(-1)?.[0]).toContain("proplist=authentication,forwarding");
});

test.each([true, false])("creates an exact MAC access rule, modern=%s", async (modern) => {
  if (!modern)
    command
      .mockResolvedValueOnce("bad command name wifi")
      .mockResolvedValueOnce("bad command name wifiwave2");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F");
  expect(
    await run("create_wireless_access_list", {
      mac: "aa:bb:cc:dd:ee:ff",
      action: "reject",
      comment: "Guest rule",
    }),
  ).toContain("*F");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    modern ? 'comment="Guest rule" action=reject]' : 'comment="Guest rule" authentication=no]',
  );
});
test("rejects malformed MACs before issuing a command", async () => {
  await expect(
    run("create_wireless_access_list", { mac: "aa;invalid", action: "reject" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("removes by stable access ID and checks it disappeared", async () => {
  await expect(run("remove_wireless_access_list_entry", { entry_id: "1" })).rejects.toThrow();
  for (const value of ["1", "1", "", "0"]) command.mockResolvedValueOnce(value);
  expect(await run("remove_wireless_access_list_entry", { entry_id: "*A" })).toContain("removed");
  expect(command.mock.calls[2]?.[0]).toBe("/interface wifi access-list remove numbers=*A");
});
