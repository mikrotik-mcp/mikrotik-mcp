import { settingsFields, settingsQueryFields } from "../src/core/routeros-menus";
import { cliToolForQuery } from "../src/core/tool-search";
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

test("every supported global settings menu selects literal fields on the device", async () => {
  for (const [menu, projection] of Object.entries(settingsFields)) {
    const first = projection.split(",")[0]!;
    expect(projection).toMatch(/^[a-z0-9.,-]+$/);
    // Wiliot exposes a numeric refresh interval, never the token itself.
    const fields = projection
      .split(",")
      .filter((k) => !(menu === "/iot/wiliot/options" && k === "token-refresh-handicap"));
    expect(fields.join(",")).not.toMatch(/password|passphrase|signature|token|secret|private-key/);
    expect(cliToolForQuery(`${menu}/print`)).toBe("read_routeros_settings");
    command.mockResolvedValueOnce(
      JSON.stringify({ [first]: false, password: "sensitive", unknown: true }),
    );
    const result = await run("read_routeros_settings", { menu });
    expect(JSON.parse(result as string)).toEqual({ menu, values: { [first]: false } });
    const cli = command.mock.calls.at(-1)?.[0];
    expect(cli).toContain(`[${menu.replaceAll("/", " ").trim().replace(/^/, "/")} print as-value]`);
    expect(cli).not.toContain("show-sensitive");
    expect(cli).toContain(
      `in={${projection
        .split(",")
        .map((key) => `"${key}"`)
        .join(";")}}`,
    );
  }
});
test("switch statistics preserve per-port counters only on explicit request", async () => {
  const menu = "/interface/ethernet/switch/stats";
  const fields = ["rs-fec-corrected", "tx-drop-queue7-packet", "rx-1024-1518"];
  const counters = Object.fromEntries(fields.map((key) => [key, [0, 7, 42]]));
  expect(settingsQueryFields[menu].split(",")).toHaveLength(124);
  expect(settingsFields[menu].split(",")).toHaveLength(12);
  command.mockResolvedValueOnce(JSON.stringify({ ...counters, "rx-bytes": [99] }));
  const result = await run("read_routeros_settings", { menu, fields });
  expect(JSON.parse(result as string).values).toEqual(counters);
  expect(command.mock.calls[0][0]).toContain(
    'in={"rs-fec-corrected";"tx-drop-queue7-packet";"rx-1024-1518"}',
  );
  expect(
    await run("read_routeros_settings", { menu, value_name: "tx-drop-queue8-packet" }),
  ).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

test("fails closed on unknown settings paths and unrecognized replies", async () => {
  await expect(run("read_routeros_settings", { menu: "/system/script" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const raw of ['{"password":"secret"}', "failure: command rejected", "[]", "bad JSON"]) {
    command.mockResolvedValueOnce(raw);
    expect(await run("read_routeros_settings", { menu: "/user-manager/database" })).toMatch(
      /^Error/,
    );
  }
});

test.each(["mode", "reset", "wps"])(
  "RouterBOARD %s button status excludes event scripts",
  async (button) => {
    const menu = `/system/routerboard/${button}-button`;
    command.mockResolvedValueOnce(
      JSON.stringify({ enabled: false, "hold-time": "3s", "on-event": "private" }),
    );
    const result = await run("read_routeros_settings", { menu });
    expect(JSON.parse(result as string).values).toEqual({ enabled: false, "hold-time": "3s" });
    expect(command.mock.calls[0]?.[0]).not.toContain("on-event");
  },
);

test("distinguishes empty projections and interrupted hardware reads from malformed settings", async () => {
  const menu = "/system/routerboard/settings";
  command
    .mockResolvedValueOnce("[]\r\n")
    .mockResolvedValueOnce("interrupted\n")
    .mockResolvedValueOnce("[1]");
  expect(await run("read_routeros_settings", { menu })).toMatch(
    /^Error: No supported settings returned/,
  );
  expect(await run("read_routeros_settings", { menu })).toMatch(
    /^Error: RouterOS interrupted.*hardware/,
  );
  expect(await run("read_routeros_settings", { menu })).toMatch(/^Error: Expected RouterOS JSON/);
});

test.each([
  ["/ip/ipsec/statistics", "in-state-mismatches"],
  ["/ip/firewall/connection/tracking", "total-ip6-entries"],
  ["/system/resource", "write-sect-since-reboot"],
  ["/ip/ssh", "password-authentication"],
  ["/interface/l2tp-server/server", "l2tpv3-cookie-length"],
  ["/disk/settings", "auto-smb-user"],
  ["/interface/lte/settings", "sim-slot"],
  ["/interface/wifi/cap", "current-caps-man-identity"],
  ["/ip/neighbor/discovery-settings", "lldp-poe-in-power"],
  ["/system/routerboard/settings", "memory-data-rate"],
  ["/system/gps", "gps-antenna-select"],
  ["/system/license", "expires-in"],
  ["/interface/ethernet/switch/stats", "tx-drop"],
  ["/user/settings", "minimum-password-length"],
  ["/mpls/settings", "mpls-fast-path-packets"],
  ["/ipv6/settings", "ipv6-fasttrack-bytes"],
])("reads public %s %s via get and explicit print", async (menu, key) => {
  const name = "read_routeros_settings";
  expect(cliToolForQuery(`${menu}/get value-name=${key}`)).toBe(name);
  command.mockResolvedValueOnce("value=0\r\n");
  expect(JSON.parse((await run(name, { menu, value_name: key })) as string)).toEqual({
    menu,
    values: { [key]: "0" },
  });
  expect(command.mock.calls[0]?.[0]).toContain(`get value-name=${key}`);
  command.mockResolvedValueOnce(JSON.stringify({ [key]: 0, password: "hidden" }));
  expect(JSON.parse((await run(name, { menu, fields: [key] })) as string)).toEqual({
    menu,
    values: { [key]: 0 },
  });
  expect(command.mock.calls[1]?.[0]).toContain(`in={"${key}"}`);
});

test.each([
  ["/ip/cloud", "vpn-wireguard-client-config"],
  ["/ip/cloud", "vpn-peer-private-key"],
  ["/interface/l2tp-server/server", "ipsec-secret"],
  ["/cmr", "local-id"],
  ["/cmr/client", "local-id"],
  ["/interface/wifi/easymesh", "dpp-priv-proto-key"],
  ["/ip/dns", "use-doh-server"],
  ["/snmp", "trap-community"],
  ["/system/gps", "init-string"],
  ["/system/license", "old-software-id"],
  ["/system/license", "software-id"],
  ["/system/license", "system-id"],
  ["/tool/sms", "sim-pin"],
  ["/user-manager/advanced", "paypal-signature"],
  ["/user-manager/advanced", "paypal-password"],
  ["/user-manager/advanced", "web-private-password"],
])("blocks sensitive %s %s before I/O", async (menu, key) => {
  for (const selector of [{ value_name: key }, { fields: [key] }]) {
    expect(await run("read_routeros_settings", { menu, ...selector })).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
});
