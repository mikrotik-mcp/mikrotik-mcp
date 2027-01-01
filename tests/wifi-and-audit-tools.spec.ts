import { wifiOptimizerTools } from "../src/tools/wifi-optimizer";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import { resetSessionScope } from "../src/core/access";
import { buildToolIndex, searchToolIndex } from "../src/core/tool-search";
import { dedicatedToolHintForCommand } from "../src/tools/raw-command";
import { wirelessTools } from "../src/tools/wireless";
import { toolGatewayTools } from "../src/tools/tool-gateway";
import { configureRecorder, shutdownRecorder } from "../src/observability/recorder";
import type { ToolEvent } from "../src/observability/event";
import type { EventStore } from "../src/observability/store";
import { logger } from "../src/logger";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

const { run } = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: run }));

const ctx: ToolContext = { device: "home-ax3", info: vi.fn(), error: vi.fn() };
const originalConfig = getConfig();

function invokeWireless(name: string, args: Record<string, unknown> = {}) {
  const entry = wirelessTools.find((t) => t.name === name)!;
  return entry.handler(z.object(entry.inputSchema ?? {}).parse(args), ctx);
}

function mockStack(path: string, handler?: (cmd: string) => string) {
  run.mockImplementation(async (cmd: string) => {
    if (cmd.endsWith(" print count-only")) {
      return cmd === `${path} print count-only` ? "2\r\n" : "bad command name";
    }
    if (handler) return handler(cmd);
    return "";
  });
}

beforeEach(() => {
  run.mockReset();
});

afterEach(() => {
  shutdownRecorder();
  resetSessionScope();
  setConfig(originalConfig);
});

describe("list_wifi_radios — worst-case, corner-case, and happy paths", () => {
  test("rejects when no wireless stack is detected", async () => {
    run.mockResolvedValue("bad command name");
    expect(await invokeWireless("list_wifi_radios")).toContain("No wireless interface support");
  });

  test("rejects on legacy /interface wireless stack", async () => {
    mockStack("/interface wireless");
    const res = await invokeWireless("list_wifi_radios");
    expect(res).toContain("requires /interface wifi or /interface wifiwave2");
    expect(res).toContain("/interface wireless");
  });

  test("reports device-side error with secrets redacted", async () => {
    mockStack("/interface wifi", () => "failure: passphrase=topsecret denied");
    const res = await invokeWireless("list_wifi_radios");
    expect(res).toContain("Failed to list Wi-Fi radios");
    expect(res).not.toContain("topsecret");
  });

  test("distinguishes empty global list vs missing filtered interface", async () => {
    mockStack("/interface wifi", () => "");
    expect(await invokeWireless("list_wifi_radios")).toContain("No Wi-Fi radios found.");
    expect(await invokeWireless("list_wifi_radios", { interface: "wifi 5GHz" })).toContain(
      "No Wi-Fi radio found for interface 'wifi 5GHz'.",
    );
  });

  test("quotes interface names with spaces and special characters safely", async () => {
    mockStack("/interface wifi", () => '0 L radio-mac=04:F4:1C:EF:B7:B4 interface="wifi 5GHz"');
    const malicious = 'wifi 5GHz"; /system reboot';
    await invokeWireless("list_wifi_radios", { interface: malicious });
    expect(run).toHaveBeenCalledWith(
      '/interface wifi radio print detail where interface="wifi 5GHz\\"; /system reboot"',
      ctx,
    );
  });

  test("lists radios on modern /interface wifi and /interface wifiwave2", async () => {
    mockStack(
      "/interface wifi",
      () => '0 L radio-mac=04:F4:1C:EF:B7:B4 interface="wifi 5GHz" current-max-reg-power=30',
    );
    const res = await invokeWireless("list_wifi_radios");
    expect(run).toHaveBeenCalledWith("/interface wifi radio print detail", ctx);
    expect(res).toContain("WI-FI RADIOS (/interface wifi)");
    expect(res).toContain("current-max-reg-power=30");
  });
});

describe("get_wireless_registration_table stats mode", () => {
  test("defaults to print detail and switches to print stats when stats=true", async () => {
    mockStack("/interface wifi", () => "0 A interface=wifi1 tx-rate=1201.0Mbps");
    await invokeWireless("get_wireless_registration_table", { interface: "wifi 5GHz" });
    expect(run).toHaveBeenCalledWith(
      '/interface wifi registration-table print detail where interface="wifi 5GHz"',
      ctx,
    );

    run.mockClear();
    const res = await invokeWireless("get_wireless_registration_table", {
      interface: "wifi 5GHz",
      stats: true,
    });
    expect(run).toHaveBeenCalledWith(
      '/interface wifi registration-table print stats where interface="wifi 5GHz"',
      ctx,
    );
    expect(res).toContain("tx-rate=1201.0Mbps");
  });
});

describe("update_wireless_interface — modern v7 /interface wifi dotted mapping vs legacy", () => {
  test("returns No updates specified when only name is provided", async () => {
    mockStack("/interface wifi", (cmd) => (cmd.includes("where name=") ? "1" : ""));
    expect(await invokeWireless("update_wireless_interface", { name: "wifi 5GHz" })).toBe(
      "No updates specified.",
    );
  });

  test("returns failure with redacted secrets when RouterOS rejects set", async () => {
    mockStack("/interface wifi", (cmd) => {
      if (cmd.includes("count-only where name=")) return "1";
      if (cmd.includes(" set ")) return "failure: invalid passphrase=mysecret";
      return "";
    });
    const res = await invokeWireless("update_wireless_interface", {
      name: "wifi 5GHz",
      tx_power: 22,
    });
    expect(res).toContain("Failed to update wireless interface");
    expect(res).not.toContain("mysecret");
  });

  test("maps modern v7 wifi tuning properties to dotted configuration/channel/security/steering keys", async () => {
    mockStack("/interface wifi", (cmd) => {
      if (cmd.includes("configuration add country="))
        return JSON.stringify([{ type: "completion", completion: "Taiwan" }]);
      if (cmd.includes("count-only where name=")) return "1";
      if (cmd.includes(" set ")) return "";
      if (cmd.includes("print detail")) return 'name="wifi 2GHz" passphrase="secret"';
      return "";
    });
    const res = await invokeWireless("update_wireless_interface", {
      name: "wifi 2GHz",
      ssid: "useStrict 2G",
      frequency: "2437",
      band: "2ghz-ax",
      channel_width: "20mhz",
      skip_dfs_channels: "disabled",
      country: "Taiwan",
      chains: "0,1",
      tx_power: 18,
      multicast_enhance: "enabled",
      qos_classifier: "priority",
      authentication_types: "wpa2-psk,wpa3-psk",
      ft: true,
      ft_over_ds: true,
      rrm: true,
      wnm: true,
    });
    const setCmd = run.mock.calls.find(([c]) => c.includes(" set "))?.[0] as string;
    expect(setCmd).toContain('/interface wifi set [find name="wifi 2GHz"]');
    expect(setCmd).toContain('configuration.ssid="useStrict 2G"');
    expect(setCmd).toContain("configuration.country=Taiwan");
    expect(setCmd).toContain("configuration.chains=0,1");
    expect(setCmd).toContain("configuration.tx-power=18");
    expect(setCmd).toContain("configuration.multicast-enhance=enabled");
    expect(setCmd).toContain("configuration.qos-classifier=priority");
    expect(setCmd).toContain("channel.frequency=2437");
    expect(setCmd).toContain("channel.band=2ghz-ax");
    expect(setCmd).toContain("channel.width=20mhz");
    expect(setCmd).toContain("channel.skip-dfs-channels=disabled");
    expect(setCmd).toContain("security.authentication-types=wpa2-psk,wpa3-psk");
    expect(setCmd).toContain("security.ft=yes");
    expect(setCmd).toContain("security.ft-over-ds=yes");
    expect(setCmd).toContain("steering.rrm=yes");
    expect(setCmd).toContain("steering.wnm=yes");
    expect(res).toContain("Wireless interface updated successfully");
    expect(res).not.toContain('"secret"');
  });

  test("preserves flat legacy keys on /interface wireless", async () => {
    mockStack("/interface wireless", (cmd) => {
      if (cmd.includes("count-only where name=")) return "1";
      if (cmd.includes(" set ")) return "";
      return "name=wlan1 ssid=Legacy";
    });
    await invokeWireless("update_wireless_interface", {
      name: "wlan1",
      ssid: "Legacy",
      frequency: "2437",
      channel_width: "20mhz",
      tx_power: 18,
      country: "taiwan",
      security_profile: "default",
    });
    const setCmd = run.mock.calls.find(([c]) => c.includes(" set "))?.[0] as string;
    expect(setCmd).toContain('/interface wireless set [find name="wlan1"]');
    expect(setCmd).toContain("ssid=Legacy");
    expect(setCmd).toContain("frequency=2437");
    expect(setCmd).toContain("channel-width=20mhz");
    expect(setCmd).toContain("tx-power=18");
    expect(setCmd).toContain("country=taiwan");
    expect(setCmd).toContain("security-profile=default");
    expect(setCmd).not.toContain("configuration.ssid");
  });
});

describe("list_tool_calls — audit history tool", () => {
  function registerListToolCalls() {
    let cb!: (args: Record<string, unknown>) => Promise<CallToolResult>;
    const tool = toolGatewayTools.find((t) => t.name === "list_tool_calls")!;
    tool.register(
      {
        registerTool: (_name: string, _cfg: unknown, fn: typeof cb) => {
          cb = fn;
        },
      } as never,
      { deviceNames: ["home-ax3"] },
    );
    return (args: Record<string, unknown> = {}) => cb(args);
  }

  function makeStore(events: ToolEvent[]): EventStore {
    return {
      insert: () => {},
      get: (id) => events.find((e) => e.id === id) ?? null,
      query: (f) =>
        events.filter((e) => {
          if (f.tool && e.tool !== f.tool) return false;
          if (f.device && e.device !== f.device) return false;
          if (f.status === "error" && !e.isError) return false;
          if (f.status === "ok" && e.isError) return false;
          if (f.since !== undefined && e.ts < f.since) return false;
          if (f.until !== undefined && e.ts > f.until) return false;
          return true;
        }),
      total: () => events.length,
      delete: () => 0,
      clear: () => 0,
      prune: () => 0,
      close: () => {},
    };
  }

  test("errors cleanly when dashboard recording is disabled", async () => {
    vi.spyOn(logger, "info").mockImplementation(() => {});
    vi.spyOn(logger, "error").mockImplementation(() => {});
    setConfig(MikrotikConfigSchema.parse({ devices: { "home-ax3": { host: "192.0.2.1" } } }));
    const call = registerListToolCalls();
    const res = await call({});
    expect(res.isError).toBe(true);
    expect(res.content[0]?.type === "text" && res.content[0].text).toContain("unavailable");
  });

  test("rejects invalid since/until timestamps", async () => {
    vi.spyOn(logger, "info").mockImplementation(() => {});
    vi.spyOn(logger, "error").mockImplementation(() => {});
    setConfig(MikrotikConfigSchema.parse({ devices: { "home-ax3": { host: "192.0.2.1" } } }));
    configureRecorder({
      store: makeStore([]),
      capture: { captureBody: true, maxBodyBytes: 16_384 },
      maxEvents: 1000,
      transport: "stdio",
    });
    const call = registerListToolCalls();
    const res = await call({ since: "not-a-date" });
    expect(res.isError).toBe(true);
    expect(res.content[0]?.type === "text" && res.content[0].text).toContain("Invalid since");
  });

  test("returns filtered redacted summaries and per-tool counts", async () => {
    vi.spyOn(logger, "info").mockImplementation(() => {});
    vi.spyOn(logger, "error").mockImplementation(() => {});
    setConfig(MikrotikConfigSchema.parse({ devices: { "home-ax3": { host: "192.0.2.1" } } }));
    const ts1 = Date.parse("2026-12-10T10:00:00Z");
    const ts2 = Date.parse("2026-12-10T14:00:00Z");
    configureRecorder({
      store: makeStore([
        {
          id: "call-1",
          ts: ts1,
          tool: "run_routeros_command",
          title: "Run CLI",
          risk: "WRITE",
          device: "home-ax3",
          transport: "stdio",
          durationMs: 42,
          isError: false,
          input: '{"command":"/interface/wifi/set passphrase=supersecret"}',
          output: "",
          outputBytes: 0,
          hasStructured: false,
          truncated: false,
        },
        {
          id: "call-2",
          ts: ts2,
          tool: "list_wireless_interfaces",
          title: "List WiFi",
          risk: "READ",
          device: "home-ax3",
          transport: "stdio",
          durationMs: 18,
          isError: false,
          input: "{}",
          output: "",
          outputBytes: 0,
          hasStructured: false,
          truncated: false,
        },
      ]),
      capture: { captureBody: true, maxBodyBytes: 16_384 },
      maxEvents: 1000,
      transport: "stdio",
    });
    const call = registerListToolCalls();
    const res = await call({ tool: "run_routeros_command", since: "2026-12-10T00:00:00Z" });
    expect(res.isError).not.toBe(true);
    const body = res.structuredContent as {
      count: number;
      byTool: Record<string, number>;
      calls: Array<{ id: string; input: string }>;
    };
    expect(body.count).toBe(1);
    expect(body.byTool.run_routeros_command).toBe(1);
    expect(body.calls[0]?.id).toBe("call-1");
    expect(body.calls[0]?.input).not.toContain("supersecret");
  });
});

describe("tool-search wifi/wireless synonyms & raw-command Wi-Fi hints", () => {
  test("find_tools lexical index maps wifi queries to wireless tools", () => {
    const index = buildToolIndex(
      wirelessTools.map((t) => ({
        name: t.name,
        title: t.title,
        description: t.description,
        module: "wireless",
        group: "Wireless",
        params: Object.keys(t.inputSchema ?? {}),
      })),
    );
    const statusHits = searchToolIndex(index, "wifi interface status monitor", 5).map(
      (h) => h.name,
    );
    expect(statusHits).toContain("get_wireless_interface_status");

    const updateHits = searchToolIndex(index, "update wifi tx-power steering roaming", 5).map(
      (h) => h.name,
    );
    expect(updateHits).toContain("update_wireless_interface");

    const radioHits = searchToolIndex(index, "wifi radio chains max power", 5).map((h) => h.name);
    expect(radioHits).toContain("list_wifi_radios");
  });

  test("raw-command emits dedicated hints for Wi-Fi and bridge port commands", () => {
    expect(dedicatedToolHintForCommand('/interface/wifi/monitor "wifi 5GHz" once')).toContain(
      "get_wireless_interface_status",
    );
    expect(dedicatedToolHintForCommand("/interface/wifi/radio/print detail")).toContain(
      "list_wifi_radios",
    );
    expect(dedicatedToolHintForCommand("/interface/wifi/registration-table/print stats")).toContain(
      "get_wireless_registration_table",
    );
    expect(dedicatedToolHintForCommand("/interface/wifi/set [find default-name=wifi1]")).toContain(
      "update_wireless_interface",
    );
    expect(
      dedicatedToolHintForCommand("/interface/bridge/port/print detail where interface=wifi1"),
    ).toContain("list_bridge_ports");
    // Only the table reader can preserve a pattern on the member interface.
    expect(
      dedicatedToolHintForCommand('/interface/bridge/port/print where interface~"wifi"'),
    ).toContain("read_routeros_table");
  });
});

test("optional noise telemetry cannot hide a supported channel reading", async () => {
  run
    .mockResolvedValueOnce('[{"name":"wifi1"}]')
    .mockResolvedValueOnce("input does not match any value of proplist")
    .mockResolvedValueOnce('[{"channel":"5180/ax"}]')
    .mockResolvedValueOnce("[]");
  expect(await invokeWireless("inspect_wifi_radio", { interface: "wifi1" })).toContain("5180/ax");
  expect(run.mock.calls[2][0]).not.toContain("noise-floor");
});

test("effective radio inspection requests no secrets or station identities", async () => {
  run
    .mockResolvedValueOnce(
      '[{"name":"wifi1","configuration":"home","channel.frequency":[5180,5200],"security.authentication-types":"wpa3-psk","security.passphrase":"secret"}]',
    )
    .mockResolvedValueOnce('[{"noise-floor":-93,"channel":"5180/ax"}]')
    .mockResolvedValueOnce(
      '[{".id":"*C","mac-address":"AA:BB:CC:DD:EE:FF","signal":-52,"username":"secret"}]',
    );
  const out = (await invokeWireless("inspect_wifi_radio", { interface: "wifi1" })) as string;
  expect(JSON.parse(out)).toMatchObject({
    effective: { "channel.frequency": "5180,5200", "security.authentication-types": "wpa3-psk" },
    radio: { "noise-floor": "-93" },
    registrations: [{ station: 1, signal: "-52" }],
  });
  expect(out).not.toMatch(/secret|AA:BB|\.id/);
  const commands = run.mock.calls.map(([cmd]) => cmd);
  expect(commands[0]).toContain("wifi print detail as-value");
  expect(commands[1]).toContain("numbers=wifi1 once");
  expect(commands[2]).toContain("where interface=wifi1");
  expect(commands.join(" ")).not.toMatch(/scan|passphrase|mac-address|username|show-sensitive/);
});
test("radio inspection distinguishes missing telemetry from zero registrations", async () => {
  run
    .mockResolvedValueOnce('[{"name":"wifi1"}]')
    .mockRejectedValueOnce(new Error("secret"))
    .mockResolvedValueOnce("bad command name")
    .mockResolvedValueOnce("[]");
  expect(await invokeWireless("inspect_wifi_radio", { interface: "wifi1" })).toContain(
    '"radio":"unavailable","registrations":[]',
  );
});

const trialInput = {
  interface: "wifi1",
  profile: "test5",
  ping_target: "192.0.2.1",
  confirm: true,
};
const direct = '[{".id":"*A","name":"wifi1","channel":"old"}]';
const inherited = '[{".id":"*A","name":"wifi1"}]';
test.each([
  [direct, "channel=old"],
  [inherited, "!channel"],
])("trial arms rollback before switching %s", async (row, restore) => {
  run
    .mockResolvedValueOnce(row)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('[{"time":"2ms"}]')
    .mockResolvedValueOnce("*F")
    .mockRejectedValueOnce(new Error("disconnected"));
  const out = await invokeOptimizer("trial_wifi_channel", trialInput);
  expect(JSON.parse(out as string)).toMatchObject({
    job_id: "*F",
    before: ["2ms"],
    trial_latency: "unavailable",
  });
  const launch = run.mock.calls[3][0] as string;
  expect(launch).toContain(":execute");
  expect(launch).toContain(":delay 60s");
  expect(launch).toContain(restore);
  expect(launch.indexOf("script job find")).toBeGreaterThan(launch.indexOf(restore));
  expect(launch.indexOf("script job find")).toBeLessThan(launch.lastIndexOf("channel=test5"));
  expect(run.mock.calls[2][0]).toContain("count=4 interval=500ms");
});
test("channel preview is read only and lost acknowledgement never retries", async () => {
  run.mockResolvedValueOnce(direct).mockResolvedValueOnce("1");
  expect(await invokeOptimizer("trial_wifi_channel", { ...trialInput, confirm: false })).toContain(
    '"preview":true',
  );
  expect(run).toHaveBeenCalledTimes(2);
  run
    .mockResolvedValueOnce(direct)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("[]")
    .mockRejectedValueOnce(new Error("lost"));
  expect(await invokeOptimizer("trial_wifi_channel", trialInput)).toContain("unconfirmed");
  expect(run).toHaveBeenCalledTimes(6);
  run.mockResolvedValueOnce(inherited).mockResolvedValueOnce("0");
  expect(
    await invokeOptimizer("get_wifi_channel_trial_status", { interface: "wifi1", job_id: "*F" }),
  ).toContain('"channel":null,"job":"absent"');
});
async function invokeOptimizer(name: string, input: Record<string, unknown>) {
  const tool = wifiOptimizerTools.find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input), ctx);
}
