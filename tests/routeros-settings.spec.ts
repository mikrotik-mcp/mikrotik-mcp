import { bindings } from "../src/tools/operations/coverage";
import { settingsGetFields, settingsFields, settingsQueryFields } from "../src/core/routeros-menus";
import { cliToolForQuery, lookupSelection } from "../src/core/tool-search";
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

test("unqualified singleton get projects public properties before transport and again on return", async () => {
  const tool = "read_routeros_settings";
  for (const [menu, projection] of Object.entries(settingsQueryFields)) {
    const path = `/${menu.slice(1).replaceAll("/", " ")}`;
    const args = { menu, get_all: true };
    expect(lookupSelection(`:put [${path} get]`), menu).toEqual({ tool, args });
    const first = projection.split(",")[0]!;
    command.mockResolvedValueOnce(
      JSON.stringify({ [first]: false, password: "hidden", "on-event": "private", unknown: true }),
    );
    expect(JSON.parse((await run(tool, args)) as string)).toEqual({
      menu,
      values: { [first]: false },
    });
    const cli = command.mock.calls.at(-1)![0];
    expect(cli).toContain(`:local values [${path} get]`);
    expect(cli).toContain(
      `:foreach field in={${projection
        .split(",")
        .map((key) => JSON.stringify(key))
        .join(";")}}`,
    );
    expect(cli).not.toContain("value=$values");
  }
});

test.each(["/iot/mqtt", "/dude/settings"] as const)(
  "only a confirmed empty %s get returns an empty object",
  async (menu) => {
    const tool = "read_routeros_settings";
    const args = { menu, get_all: true };
    expect(settingsGetFields[menu]).toBe("");
    expect(bindings(`${menu}/get`, [])).toContainEqual({
      path: `${menu}/get`,
      tool,
      fields: [],
      source: "generic",
    });
    expect(cliToolForQuery(`${menu}/get`)).toBe(tool);
    for (const suffix of [
      " enabled",
      " value-name=enabled",
      " as-string",
      " as-string-value",
      " values=config",
      " where enabled",
      " [find]",
    ]) {
      expect(lookupSelection(`${menu}/get${suffix}`)).toBeUndefined();
    }
    expect(await run(tool, { menu })).toMatch(/^Error:/);
    expect(await run(tool, { menu, value_name: "enabled" })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("0\r\n");
    expect(JSON.parse((await run(tool, args)) as string)).toEqual({ menu, values: {} });
    const cli = command.mock.calls[0]![0];
    expect(cli).toContain(`[/${menu.slice(1).replaceAll("/", " ")} get]`);
    expect(cli).toContain('[:typeof $data]="array"');
    expect(cli).toContain(":put [:len $data]");
    for (const raw of ["1", "", "failure: dude is disabled", "0\n1", "password=hidden"]) {
      command.mockResolvedValueOnce(raw);
      expect(await run(tool, args)).toMatch(/^Error:(?!.*hidden)/);
    }
    command.mockRejectedValueOnce(new Error("failure: password=hidden"));
    expect(await run(tool, args)).toMatch(/^Error:(?!.*hidden)/);
  },
);

test("get_all distinguishes an empty device map from a projection without public fields", async () => {
  const tool = "read_routeros_settings";
  const args = { menu: "/interface/wifi/radio/settings", get_all: true };
  command
    .mockResolvedValueOnce("empty\r\n")
    .mockResolvedValueOnce("[]")
    .mockResolvedValueOnce("[]");
  expect(JSON.parse((await run(tool, args)) as string)).toEqual({ menu: args.menu, values: {} });
  const cli = command.mock.calls[0]![0];
  expect(cli).toContain('[:typeof $values]="array"');
  expect(cli).toContain("[:len $values]=0");
  expect(cli.indexOf(':put "empty"')).toBeLessThan(cli.indexOf(":foreach field"));
  expect(await run(tool, args)).toMatch(/^Error: No supported/);
  expect(await run(tool, { ...args, menu: "/system/dashboard/settings" })).toMatch(
    /^Error: No supported/,
  );
});

test("get_all keeps values=config separate from print config and rejects mixed selectors", async () => {
  const tool = "read_routeros_settings";
  const args = { menu: "/system/device-mode", get_all: true };
  for (const other of [
    { config: true },
    { print_mode: "oid" },
    { value_name: "mode" },
    { fields: ["mode"] },
    { as_string: true },
    { as_string_value: true },
    { menu: "/ip/dns", values: "all" },
  ]) {
    expect(await run(tool, { ...args, ...other })).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
  for (const values of ["config", "all"]) {
    command.mockResolvedValueOnce('{"mode":"advanced","secret":"private"}');
    expect(JSON.parse((await run(tool, { ...args, values })) as string).values).toEqual({
      mode: "advanced",
    });
    expect(command.mock.calls.at(-1)?.[0]).toContain(`[/system device-mode get values=${values}]`);
  }
});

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
