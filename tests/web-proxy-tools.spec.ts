import { z } from "zod";
import { firewallFilterTools } from "../src/tools/firewall-filter";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import { deviceModeTools } from "../src/tools/device-mode";
import { ipv6FirewallFilterTools } from "../src/tools/ipv6-firewall-filter";
import { webProxyTools } from "../src/tools/web-proxy";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const capabilities = vi.hoisted(() => vi.fn());
vi.mock("../src/core/capability-cache", () => ({ getCapabilities: capabilities }));
const ctx: ToolContext = { device: "home-ax3", info: vi.fn(), error: vi.fn() };
const run = (tools: typeof webProxyTools, name: string, args: Record<string, unknown> = {}) =>
  tools.find((tool) => tool.name === name)!.handler(args as never, ctx);
beforeEach(() => {
  command.mockReset().mockResolvedValue("");
});

test("proxy settings update quotes values and reads back without guessing success", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("enabled: yes\nport: 8080");
  const result = await run(webProxyTools, "update_web_proxy", {
    enabled: true,
    port: 8080,
    src_address: "10.64.61.1",
    max_cache_size: "none",
    confirm_firewall_ready: true,
  });
  expect(command.mock.calls[0][0]).toBe(
    "/ip proxy set enabled=yes port=8080 src-address=10.64.61.1 max-cache-size=none",
  );
  expect(result).toContain("enabled: yes");
});

test("proxy refuses to open its listener without explicit firewall confirmation", async () => {
  expect(await run(webProxyTools, "update_web_proxy", { enabled: true })).toContain(
    "Refusing to enable",
  );
  expect(command).not.toHaveBeenCalled();
});

test("proxy access insertion resolves an ordinal before writing and reads its assigned ID", async () => {
  command
    .mockResolvedValueOnce("*A\n*B")
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce("0 action=deny dst-address=10.0.0.0/8");
  const result = await run(webProxyTools, "add_web_proxy_access_rule", {
    action: "deny",
    dst_address: "10.0.0.0/8",
    place_before: "0",
  });
  expect(command.mock.calls[1][0]).toContain("place-before=*A");
  expect(result).toContain("created successfully (id *C)");
});

test("stage a proxy rule with inverted selectors and an explicit destination", async () => {
  const name = "add_web_proxy_access_rule";
  const schema = z.object(webProxyTools.find((t) => t.name === name)!.inputSchema!);
  for (const bad of [
    { dst_port: "80,0" },
    { local_port: 65536 },
    { dst_port: "1-0" },
    { method: "unknown" },
    { copy_from: "all" },
  ])
    expect(schema.safeParse({ action: "deny", ...bad }).success).toBe(false);
  for (const bad of [
    { action: "redirect" },
    { action: "url-append" },
    { action: "deny", action_data: "x" },
  ])
    expect(await run(webProxyTools, name, bad)).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("0 X action=url-append disabled=yes");
  const args = schema.parse({
    copy_from: "*A",
    action: "url-append",
    action_data: "lab=1",
    method: "!POST",
    dst_host: "*.example.invalid",
    path: "/lab/*",
    dst_port: "!443,8000-8100",
    local_port: "!8080",
    disabled: true,
  });
  await run(webProxyTools, name, args);
  const sent = command.mock.calls[1]![0].replaceAll('"', "");
  for (const [key, value] of Object.entries(args))
    expect(sent).toContain(`${key.replaceAll("_", "-")}=${value === true ? "yes" : String(value)}`);
});
test("proxy access move uses a stable ID instead of an ordinal", async () => {
  let moved = false;
  command.mockImplementation(async (text) => {
    if (!text) return "";
    if (text?.includes("print count-only")) return "1";
    if (text?.startsWith(":foreach")) return moved ? "*B\n*A" : "*A\n*B";
    if (text === "/ip proxy access move *B *A") {
      moved = true;
      return "";
    }
    throw new Error(`Unexpected command: ${text}`);
  });
  expect(
    await run(webProxyTools, "move_web_proxy_access_rule", { rule_id: "*B", destination: 0 }),
  ).toContain("position 0");
  expect(moved).toBe(true);
});

test("device-mode update is a pending physical request, not a claim of activation", async () => {
  command.mockResolvedValue("1");
  const result = await run(deviceModeTools, "update_device_mode_features", {
    proxy: true,
    hotspot: true,
    email: true,
    physical_confirmation_available: true,
  });
  expect(command.mock.calls[0][0]).toContain("where .id=$job");
  expect(command.mock.calls[0][0]).toContain(
    "/system device-mode update proxy=yes hotspot=yes email=yes",
  );
  expect(result).toContain("physical confirmation is required");
});

test("device-mode separates physical timeout from the progress window and sends one request", async () => {
  const tool = deviceModeTools.find((t) => t.name === "update_device_mode_features")!;
  const schema = z.object(tool.inputSchema!);
  const input = {
    physical_confirmation_available: true,
    scheduler: true,
    activation_timeout: "10s",
  };
  const update = (opts: Record<string, unknown>) =>
    tool.handler(schema.parse({ ...input, ...opts }) as never, ctx);
  for (const activation_timeout of ["9s", "1d1s", "10.5s", "invalid"])
    expect(() => update({ activation_timeout })).toThrow();
  expect(await update({ once: true, duration: "1s" })).toMatch(/^Error/);
  expect(await update({ scheduler: undefined, once: true })).toMatch(/No feature/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(
    '{"update":"turn off power in 9s to activate changes","secret":"hide"}',
  );
  expect(
    await update({
      duration: "500ms",
      interval: "200ms",
      freeze_frame_interval: "200ms",
      without_paging: true,
      as_value: true,
    }),
  ).toBe('{"update":"turn off power in 9s to activate changes"}');
  expect(command.mock.calls[0]?.[0]).toContain(
    "scheduler=yes activation-timeout=10s duration=500ms interval=200ms freeze-frame-interval=200ms without-paging as-value",
  );
  command.mockResolvedValueOnce("update: turn off power in 10s to activate changes");
  expect(await update({ once: true })).toContain("10s");
  for (const sample of ['{"update":""}', '{"update":"failed"}', "{}"]) {
    command.mockResolvedValueOnce(sample);
    expect(await update({ as_value: true })).toMatch(/^Error/);
  }
  expect(command).toHaveBeenCalledTimes(5);
});

test("device-mode refuses an unverified background request", async () => {
  command.mockResolvedValue("0");
  expect(
    await run(deviceModeTools, "update_device_mode_features", {
      container: true,
      physical_confirmation_available: true,
    }),
  ).toContain("Could not verify");
});

test("device-mode exposes every documented feature and maps API names to RouterOS properties", async () => {
  const tool = deviceModeTools.find((item) => item.name === "update_device_mode_features")!;
  const featureKeys = [
    "scheduler",
    "socks",
    "fetch",
    "pptp",
    "l2tp",
    "bandwidth_test",
    "traffic_gen",
    "sniffer",
    "ipsec",
    "romon",
    "proxy",
    "hotspot",
    "smb",
    "email",
    "zerotier",
    "container",
    "install_any_version",
    "partitions",
    "routerboard",
  ];
  for (const key of featureKeys) expect(key in tool.inputSchema!).toBe(true);
  command.mockResolvedValue("1");
  await run(deviceModeTools, "update_device_mode_features", {
    ...Object.fromEntries(featureKeys.map((key) => [key, true])),
    activation_timeout: "5m",
    flagging_enabled: true,
    flagged: false,
    confirm_flagged_audit_complete: true,
    physical_confirmation_available: true,
  });
  const sent = command.mock.calls[0][0];
  for (const key of featureKeys) expect(sent).toContain(`${key.replaceAll("_", "-")}=yes`);
  expect(sent).toContain("activation-timeout=5m flagging-enabled=yes flagged=no");
});

test("device-mode blocks mode override reset and flagged clearing without specific confirmation", async () => {
  expect(
    await run(deviceModeTools, "update_device_mode_features", {
      mode: "advanced",
      physical_confirmation_available: true,
    }),
  ).toContain("confirm_mode_resets_overrides=true");
  expect(
    await run(deviceModeTools, "update_device_mode_features", {
      flagged: false,
      physical_confirmation_available: true,
    }),
  ).toContain("confirm_flagged_audit_complete=true");
  expect(command).not.toHaveBeenCalled();
});

test("IPv6 move resolves destination ID and confirms resulting order", async () => {
  let moved = false;
  command.mockImplementation(async (text) => {
    if (!text) return "";
    if (text?.includes("print count-only")) return "1";
    if (text?.startsWith(":foreach")) return moved ? "*B\n*A" : "*A\n*B";
    if (text === "/ipv6 firewall filter move *B *A") {
      moved = true;
      return "";
    }
    throw new Error(`Unexpected command: ${text}`);
  });
  expect(
    await run(ipv6FirewallFilterTools, "move_ipv6_filter_rule", { rule_id: "*B", destination: 0 }),
  ).toContain("position 0");
  expect(moved).toBe(true);
});

test.each([
  [webProxyTools, "move_web_proxy_access_rule", "/ip proxy access"],
  [firewallFilterTools, "move_filter_rule", "/ip firewall filter"],
  [ipv6FirewallFilterTools, "move_ipv6_filter_rule", "/ipv6 firewall filter"],
] as const)("moves down, appends and checks the final order in $2", async (tools, name, path) => {
  const rows = ["*1", "*2", "*3"];
  command.mockImplementation(async (text) => {
    if (text.startsWith(":foreach")) return rows.join("\n");
    if (text.includes("print count-only")) return "1";
    if (text.startsWith(`${path} move *1`)) {
      rows.splice(rows.indexOf("*1"), 1);
      const target = text.split(" move *1")[1]?.trim();
      rows.splice(target ? rows.indexOf(target) : rows.length, 0, "*1");
      return "";
    }
    throw new Error(text);
  });
  for (const destination of [1, 2]) {
    expect(await run(tools, name, { rule_id: "*1", destination })).toContain(
      `moved to position ${destination}`,
    );
    expect(rows[destination]).toBe("*1");
  }
  expect(command.mock.calls.map(([c]) => c).filter((c) => c.includes(" move "))).toEqual([
    `${path} move *1 *3`,
    `${path} move *1`,
  ]);
});

test("proxy accepts exact KiB and second values and rejects truncation and overflow", async () => {
  const schema = z.object(webProxyTools.find((t) => t.name === "update_web_proxy")!.inputSchema!);
  for (const value of [0, "none", "unlimited", "256KiB", "1.5M", ".5G", "1T", 4294967295])
    expect(schema.safeParse({ max_cache_size: value }).success).toBe(true);
  for (const params of [
    { max_cache_size: "0.1k" },
    { max_cache_size: "1MiB" },
    { max_cache_size: "5T" },
    { max_cache_size: "" },
    { max_cache_object_size: 0 },
    { max_client_connections: 4294967296 },
    { max_server_connections: 4294967296 },
    { max_fresh_time: "1500ms" },
    { max_fresh_time: "4294967296s" },
    { src_address: "bad address" },
  ])
    expect(schema.safeParse(params).success).toBe(false);
  command.mockResolvedValueOnce("").mockResolvedValueOnce("enabled: no");
  await run(
    webProxyTools,
    "update_web_proxy",
    schema.parse({
      max_cache_object_size: "2K",
      cache_administrator: "",
      max_fresh_time: "0s",
      max_cache_size: 0,
    }),
  );
  expect(command.mock.calls[0]?.[0]).toBe(
    '/ip proxy set max-fresh-time=0s max-cache-object-size=2K max-cache-size=0 cache-administrator=""',
  );
});
test("proxy monitoring selects only requested fields and serializes as-value on the router", async () => {
  const schema = z.object(webProxyTools.find((t) => t.name === "monitor_web_proxy")!.inputSchema!);
  for (const proplist of [[], ["hits", "hits"], ["uri"]])
    expect(schema.safeParse({ proplist }).success).toBe(false);
  await run(
    webProxyTools,
    "monitor_web_proxy",
    schema.parse({ as_value: true, proplist: ["status", "hits"] }),
  );
  expect(command.mock.calls[0]?.[0]).toBe(
    ":put [:serialize to=json options=json.no-string-conversion value=[/ip proxy monitor once as-value proplist=status,hits]]",
  );
  await run(webProxyTools, "monitor_web_proxy");
  expect(command.mock.calls[1]?.[0]).toBe("/ip proxy monitor once");
  await run(webProxyTools, "list_web_proxy_access_rules");
  expect(command.mock.calls[2]?.[0]).toBe("/ip proxy access print detail show-ids");
});

test("RouterOS 6 keeps the plain proxy monitor and reads access IDs through as-value", async () => {
  capabilities
    .mockResolvedValueOnce({ version: { major: 6 } })
    .mockResolvedValueOnce({ version: { major: 6 } });
  expect(await run(webProxyTools, "monitor_web_proxy", { as_value: true })).toContain(
    "require RouterOS 7",
  );
  expect(command).not.toHaveBeenCalled();
  await run(webProxyTools, "list_web_proxy_access_rules");
  expect(command.mock.calls[0]?.[0]).toContain("/ip proxy access print as-value");
  expect(command.mock.calls[0]?.[0]).not.toContain("show-ids");
  await run(webProxyTools, "monitor_web_proxy");
  expect(command.mock.calls[1]?.[0]).toBe("/ip proxy monitor once");
});
