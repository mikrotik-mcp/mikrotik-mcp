import { beforeEach, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import { z } from "zod";
import { ipCloudTools } from "../src/tools/ip-cloud";

const command = vi.hoisted(() => vi.fn());
const version = vi.hoisted(() => ({ major: 7, minor: 16 }));
vi.mock("../src/core/capability-cache", () => ({ getCapabilities: async () => ({ version }) }));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };
const run = (name: string, args: Record<string, unknown> = {}) =>
  ipCloudTools.find((t) => t.name === name)!.handler(args as never, ctx);
beforeEach(() => {
  version.minor = 16;
  command.mockReset();
  command.mockResolvedValue("");
});

function status(values: Record<string, string>) {
  command.mockImplementationOnce(async (cmd: string) => {
    const keys = cmd.match(/:foreach k in=\{([^}]+)\}/)?.[1]?.split(";") ?? [];
    return keys
      .map((k) => {
        const v = values[JSON.parse(k)] ?? "";
        return `${Buffer.byteLength(v)}:${v},`;
      })
      .join("\n");
  });
}

test("cloud interval validation rejects silent truncation and out-of-range values", () => {
  const input = z.object(ipCloudTools.find((t) => t.name === "set_ip_cloud")!.inputSchema!);
  for (const value of ["59.999s", "1m1ms", "4294967296s", "0", "never", ""])
    expect(input.safeParse({ ddns_update_interval: value }).success).toBe(false);
  for (const value of ["60s", "1m", "00:01:00", "none", "4294967295s"])
    expect(input.safeParse({ ddns_update_interval: value }).success).toBe(true);
});

test.each([
  { ddns_enabled: true },
  { ddns_update_interval: "60s" },
  { update_time: false },
  { vpn_prefer_relay_code: "EUR1" },
  { vpn_prefer_relay_code: "" },
])("rejects mismatched cloud readback for %j", async (input) => {
  command.mockResolvedValueOnce("");
  status({
    "ddns-enabled": "auto",
    "update-time": "true",
    "ddns-update-interval": "none",
    status: "updated",
  });
  expect(await run("set_ip_cloud", input)).toContain("unconfirmed");
});
test("advanced cloud verification reads the local-address option before operational status", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(await run("set_ip_cloud_advanced", { use_local_address: false })).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(2);
});

test("read reports empty and populated cloud state", async () => {
  expect(await run("get_ip_cloud")).toBe("No IP cloud information returned.");
  status({ "dns-name": "router.sn.mynetname.net", "vpn-private-key": "secret" });
  expect(await run("get_ip_cloud")).toContain("router.sn.mynetname.net");
  for (const [cmd] of command.mock.calls) {
    expect(cmd).toContain("/ip cloud print as-value");
    expect(cmd).not.toMatch(/private-key|client-config/);
  }
  command.mockResolvedValueOnce("vpn-private-key: secret");
  expect(await run("get_ip_cloud")).toMatch(/^Error/);
});

test("set skips empty update and preserves explicit false and interval", async () => {
  expect(await run("set_ip_cloud")).toBe("No updates specified.");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  status({ "ddns-enabled": "no", "update-time": "true", "ddns-update-interval": "60m" });
  expect(
    await run("set_ip_cloud", {
      ddns_enabled: false,
      update_time: true,
      ddns_update_interval: "1h",
    }),
  ).toContain("ddns-enabled: no");
  expect(command.mock.calls.map(([text]) => text)).toEqual([
    "/ip cloud set ddns-enabled=no update-time=yes ddns-update-interval=1h",
    expect.stringContaining("/ip cloud print as-value"),
  ]);
});

test("7.17+ uses auto for false without revoking VPN access", async () => {
  version.minor = 17;
  expect(await run("set_ip_cloud", { ddns_enabled: "no" })).toContain("auto");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  status({
    "ddns-enabled": "auto",
    "back-to-home-vpn": "enabled",
    "vpn-prefer-relay-code": "EUR1",
  });
  expect(
    await run("set_ip_cloud", { ddns_enabled: false, vpn_prefer_relay_code: "EUR1" }),
  ).toContain("back-to-home-vpn: enabled");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/ip cloud set ddns-enabled=auto vpn-prefer-relay-code=EUR1",
  );
});

test("all write failures suppress status read", async () => {
  for (const [name, args] of [
    ["set_ip_cloud", { ddns_enabled: true }],
    ["force_cloud_update", {}],
    ["set_ip_cloud_advanced", { use_local_address: false }],
  ] as const) {
    command.mockReset().mockResolvedValue("failure: denied");
    expect(await run(name, args)).toContain("failure: denied");
    expect(command).toHaveBeenCalledOnce();
  }
});

test("force update and advanced option read status after success", async () => {
  command.mockResolvedValueOnce("");
  status({ status: "updated" });
  command.mockResolvedValueOnce("");
  command.mockResolvedValueOnce("false");
  status({ "update-time": "false" });
  expect(await run("force_cloud_update")).toContain("status: updated");
  expect(await run("set_ip_cloud_advanced", { use_local_address: false })).toContain(
    "update-time: no",
  );
  expect(command.mock.calls.map(([text]) => text)).toEqual([
    "/ip cloud force-update",
    expect.stringContaining("/ip cloud print as-value"),
    "/ip cloud advanced set use-local-address=no",
    ":put [/ip cloud advanced get use-local-address]",
    expect.stringContaining("/ip cloud print as-value"),
  ]);
});

test("clearing the relay preference restores automatic selection independently of DDNS", async () => {
  version.minor = 26;
  command.mockResolvedValueOnce("");
  status({
    "ddns-enabled": "yes",
    "back-to-home-vpn": "enabled",
    "vpn-prefer-relay-code": "",
    "vpn-private-key": "secret",
  });
  expect(await run("set_ip_cloud", { vpn_prefer_relay_code: "" })).toBe(
    "IP cloud updated:\n\nddns-enabled: yes\nback-to-home-vpn: enabled",
  );
  expect(command.mock.calls[0]?.[0]).toBe('/ip cloud set vpn-prefer-relay-code=""');
});
test("explicit auto is not silently downgraded to no before RouterOS 7.17", async () => {
  expect(await run("set_ip_cloud", { ddns_enabled: "auto" })).toContain("requires RouterOS 7.17");
  expect(command).not.toHaveBeenCalled();
  version.minor = 17;
  command.mockResolvedValueOnce("");
  status({ "ddns-enabled": "auto" });
  expect(await run("set_ip_cloud", { ddns_enabled: "auto" })).toContain("ddns-enabled: auto");
  expect(command.mock.calls[0]?.[0]).toBe("/ip cloud set ddns-enabled=auto");
});
