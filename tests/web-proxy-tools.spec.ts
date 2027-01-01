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
const access = vi.hoisted(() => vi.fn());
vi.mock("../src/core/scoped-access", () => ({ assertDeviceAccess: access }));
const ctx: ToolContext = { device: "home-ax3", info: vi.fn(), error: vi.fn() };
const run = (tools: typeof webProxyTools, name: string, args: Record<string, unknown> = {}) =>
  tools.find((tool) => tool.name === name)!.handler(args as never, ctx);
beforeEach(() => {
  command.mockReset().mockResolvedValue("");
  access.mockReset();
});

test("proxy settings stay unchanged unless upload diagnostics are requested", async () => {
  command.mockResolvedValueOnce("enabled: yes");
  expect(await run(webProxyTools, "get_web_proxy")).toBe("enabled: yes");
  expect(command).toHaveBeenCalledWith("/ip proxy print", ctx);
  command
    .mockClear()
    .mockResolvedValueOnce(
      "10.0.0.1\r\n*72 10.0.0.1/32 0 tcp false false false\r\n*84 10.0.0.2 99 tcp false false false\r\n2w3d17:30:42\r\n",
    );
  const result = await run(webProxyTools, "get_web_proxy", { upload_counters: true });
  expect(command).toHaveBeenCalledTimes(1);
  const script = command.mock.calls[0][0];
  expect(script).toContain(":put [/ip proxy get src-address]");
  expect(script).toContain(
    'find where chain=output and action=mark-routing and comment~"[Pp]roxy"',
  );
  expect(script).toContain(":put [/system resource get uptime]");
  if (typeof result === "string") throw new TypeError("Missing structured proxy snapshot");
  expect(JSON.parse(result.text)).toEqual(result.structuredContent);
  expect(result.structuredContent).toEqual({
    srcAddress: "10.0.0.1",
    routerUptimeSeconds: 1531842,
    rules: [
      {
        id: "*72",
        srcAddress: "10.0.0.1/32",
        bytes: "0",
        protocol: "tcp",
        passthrough: false,
        disabled: false,
        invalid: false,
        matched: true,
      },
      {
        id: "*84",
        srcAddress: "10.0.0.2",
        bytes: "99",
        protocol: "tcp",
        passthrough: false,
        disabled: false,
        invalid: false,
        matched: false,
      },
    ],
  });
});

test("proxy diagnostics enforce the sampler's read permissions before running the script", async () => {
  access.mockImplementation((_, name) => {
    if (name === "list_mangle_rules") throw new Error("blocked");
  });
  expect(await run(webProxyTools, "get_web_proxy", { upload_counters: true })).toMatch(/^Error:/);
  access.mockReset();
  const tool = webProxyTools.find((tool) => tool.name === "get_web_proxy")!;
  const tools = { shape: (name: string) => (name === "get_system_resources" ? undefined : {}) };
  expect(
    await tool.handler({ upload_counters: true } as never, {
      ...ctx,
      tools: tools as ToolContext["tools"],
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});

test("proxy diagnostics reject failed or incomplete reads without leaking raw output", async () => {
  for (const output of [
    "10.0.0.1\nfailure: private detail\n1h",
    "10.0.0.1\n*1 10.0.0.1 1 tcp false false false",
    "999.0.0.1\n1h",
  ]) {
    command.mockResolvedValueOnce(output);
    const result = await run(webProxyTools, "get_web_proxy", { upload_counters: true });
    expect(result).toMatch(/^Error:/);
    expect(result).not.toContain("private detail");
  }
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
  command.mockResolvedValue("*A\r\n1");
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
  expect(result).toContain('job_id="*A"');
  expect(result).toContain("normal reboot cancels");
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
  ).toBe('{"update":"turn off power in 9s to activate changes","pending_verified":false}');
  expect(command.mock.calls[0]?.[0]).toContain(
    "scheduler=yes activation-timeout=10s duration=500ms interval=200ms freeze-frame-interval=200ms without-paging as-value",
  );
  command.mockResolvedValueOnce("update: turn off power in 10s to activate changes");
  expect(await update({ once: true })).toMatch(
    /Pending state unverified.*Do not power cycle.*SSH command.*\n.*10s/,
  );
  for (const sample of ['{"update":""}', '{"update":"failed"}', "{}"]) {
    command.mockResolvedValueOnce(sample);
    expect(await update({ as_value: true })).toMatch(/^Error/);
  }
  expect(command).toHaveBeenCalledTimes(5);
});

test("device-mode verifies only a fresh countdown and never infers a pending job from the log", async () => {
  const tool = deviceModeTools.find((item) => item.name === "update_device_mode_features")!;
  const schema = z.object(tool.inputSchema!);
  const input = {
    scheduler: false,
    physical_confirmation_available: true,
    progress_file: "mode.txt",
    confirm_file: "mode.txt append",
    append: true,
    as_value: true,
  };
  const update = (opts = {}) => tool.handler(schema.parse({ ...input, ...opts }) as never, ctx);
  expect(() => update({ progress_file: "../mode.txt" })).toThrow();
  expect(await update({ progress_file: undefined })).toMatch(/^Error/);
  expect(await update({ confirm_file: "mode.txt" })).toMatch(/^Error/);
  expect(await update({ once: true, duration: "1s" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("guard");
  expect(await update()).toContain("No update requested");
  const value = "turn off power in 29s to activate changes";
  command.mockResolvedValueOnce("saved:84").mockResolvedValueOnce(`update: ${value}`);
  expect(JSON.parse(z.string().parse(await update()))).toEqual({
    update: value,
    pending_verified: false,
  });
  const write = command.mock.calls[1]![0];
  expect(write).toContain("attempt-count]>=3");
  expect(write).toContain("/system device-mode update scheduler=no file=mode.txt append");
  expect(write).not.toContain("as-value");
  expect(command.mock.calls[2]![0]).toContain(":local start 84;");
  command.mockResolvedValueOnce("saved:0").mockResolvedValueOnce("update: private text");
  expect(await update({ append: false, confirm_file: "mode.txt" })).toMatch(
    /^Error: Device-mode sample unverified/,
  );
  expect(
    command.mock.calls.filter(([cmd]) => cmd.includes("/system device-mode update")),
  ).toHaveLength(3);
});

test("device-mode rejects attempt counter resets even when the router shows a countdown", async () => {
  const input = { scheduler: true, physical_confirmation_available: true };
  const reset = "too many unsuccessful attempts, turn off power in 4m to reset attempt-count";
  for (const [options, reply] of [
    [{}, "limit"],
    [{ once: true }, `update: ${reset}`],
    [{ as_value: true }, JSON.stringify({ update: reset })],
    [{ progress_file: "check.txt", confirm_file: "check.txt" }, "limit"],
  ] as const) {
    command.mockResolvedValueOnce(reply);
    expect(
      await run(deviceModeTools, "update_device_mode_features", { ...input, ...options }),
    ).toContain("attempt limit");
  }
  expect(command).toHaveBeenCalledTimes(4);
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
  command.mockResolvedValue("*A\r\n1");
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
