import { beforeEach, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import { wirelessTools } from "../src/tools/wireless";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "wireless-deep", info: vi.fn(), error: vi.fn() };
const run = (name: string, args: Record<string, unknown> = {}) => {
  const tool = wirelessTools.find((item) => item.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return tool.handler(args as never, ctx);
};
const issued = () => command.mock.calls.map(([text]) => text);
beforeEach(() => command.mockReset());

test("modern detection skips empty wifi and selects populated wifiwave2", async () => {
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("channel: 5180/80");
  expect(await run("get_wireless_interface_status", { interface: "wifi1" })).toContain(
    "channel: 5180/80",
  );
  expect(issued()).toEqual([
    "/interface wifi print count-only",
    "/interface wifiwave2 print count-only",
    "/interface wifiwave2 monitor wifi1 once",
  ]);
});

test("legacy create requires a parent and avoids a write", async () => {
  command
    .mockResolvedValueOnce("bad command name wifi")
    .mockResolvedValueOnce("bad command name wifiwave2")
    .mockResolvedValueOnce("1");
  expect(await run("create_wireless_interface", { name: "wlan2", ssid: "Guest" })).toContain(
    "master_interface is required",
  );
  expect(issued().every((text) => text.endsWith("print count-only"))).toBe(true);
});

test("legacy create uses legacy properties and verifies detail", async () => {
  command
    .mockResolvedValueOnce("bad command name wifi")
    .mockResolvedValueOnce("bad command name wifiwave2")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0 name=wlan2 ssid=Guest");
  expect(
    await run("create_wireless_interface", {
      name: "wlan2",
      master_interface: "wlan1",
      radio_name: "lab",
      ssid: "Guest",
      security_profile: "secure",
      hide_ssid: true,
    }),
  ).toContain("created successfully using /interface wireless");
  expect(issued()[3]).toContain("where name=wlan1 and (wireless-protocol=802.11");
  expect(issued()[4]).toContain("master-interface=wlan1");
  expect(issued()[4]).toContain("radio-name=lab");
  expect(issued()[4]).toContain("security-profile=secure");
  expect(issued()[4]).toContain("hide-ssid=yes");
  expect(issued()[5]).toBe('/interface wireless print detail where name="wlan2"');
});

test("detection error is redacted and no mutation follows", async () => {
  command.mockResolvedValueOnce("failure: password=secret invalid count");
  await expect(run("disable_wireless_interface", { name: "wifi1" })).rejects.toThrow(
    "Failed to detect wireless support",
  );
  expect(issued()).toEqual(["/interface wifi print count-only"]);
});

test("scan requires confirmation before probing or disconnecting", async () => {
  expect(
    await run("scan_wireless_networks", { interface: "wifi1", duration: 5, confirm: false }),
  ).toContain("explicit user approval");
  expect(command).not.toHaveBeenCalled();
});

test("modern interface detail includes effective configuration with secrets redacted", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0 name=wifi1 ssid=Office password=secret")
    .mockResolvedValueOnce("0 name=wifi1 authentication-types=wpa2-psk passphrase=secret");
  const out = await run("get_wireless_interface", { name: "wifi1" });
  expect(out).toContain("ACTUAL CONFIGURATION");
  expect(out).toContain("authentication-types=wpa2-psk");
  expect(out).not.toContain("password=secret");
  expect(out).not.toContain("passphrase=secret");
  expect(issued()[2]).toBe("/interface wifi actual-configuration print detail where name=wifi1");
});

test("remove checks existence and does not send delete for absent interface", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run("remove_wireless_interface", { name: "wifi9" })).toContain("not found");
  expect(issued()).toEqual([
    "/interface wifi print count-only",
    ":put [/interface wifi find where name=wifi9]",
  ]);
});

test("wireless removal pins the chosen driver and verifies the resolved ID", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*ab")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await run("remove_wireless_interface", { driver: "wireless", name: "work ap" })).toContain(
    "removed successfully",
  );
  expect(issued()).toEqual([
    "/interface wireless print count-only",
    ':put [/interface wireless find where name="work ap"]',
    "/interface wireless remove numbers=*ab",
    "/interface wireless print count-only where .id=*ab",
  ]);
});

test("wireless removal rejects ambiguous selectors, wrong IDs and unverified changes", async () => {
  const tool = "remove_wireless_interface";
  expect(await run(tool, { name: "lab", numbers: "*A" })).toContain("exactly one");
  expect(await run(tool)).toContain("exactly one");
  expect(await run(tool, { numbers: "*A" })).toContain("driver");
  expect(command).not.toHaveBeenCalled();
  for (const result of ["*A;*B", "*B", "failure: denied", ""]) {
    command.mockResolvedValueOnce("2").mockResolvedValueOnce(result);
    expect(await run(tool, { driver: "wifi", numbers: "*A" })).toMatch(/^Error/);
  }
  expect(issued().some((c) => c.includes(" remove "))).toBe(false);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run(tool, { driver: "wifi", numbers: "*A" })).toContain("unconfirmed");
  expect(issued().filter((c) => c.includes(" remove "))).toEqual([
    "/interface wifi remove numbers=*A",
  ]);
});
