import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { quoteValue } from "../src/core/routeros";
import { wirelessTools } from "../src/tools/wireless";

const { run } = vi.hoisted(() => ({ run: vi.fn() }));
const { survey } = vi.hoisted(() => ({ survey: vi.fn() }));
vi.mock("../src/core/wifi-survey", () => ({ runWifiSurvey: survey }));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: run }));
const ctx: ToolContext = { device: "home-ax3", info: vi.fn(), error: vi.fn() };
const paths = ["/interface wifi", "/interface wifiwave2", "/interface wireless", "/interface wlan"];
const security =
  'name=home authentication-types=wpa2-psk,wpa3-psk encryption=ccmp passphrase="top secret" .eap-password=hidden';

function tool(name: string) {
  return wirelessTools.find((entry) => entry.name === name)!;
}
function invoke(name: string, args: Record<string, unknown> = {}) {
  const entry = tool(name);
  return entry.handler(z.object(entry.inputSchema ?? {}).parse(args), ctx);
}
function stack(path: string, output = security) {
  run.mockImplementation(async (command: string) => {
    if (command.endsWith(" print count-only")) {
      return command === `${path} print count-only` ? "2\r\n" : "bad command name";
    }
    if (command.includes("actual-configuration")) return "bad command name actual-configuration";
    if (!command.startsWith(path)) return "bad command name";
    return output;
  });
}
beforeEach(() => {
  run.mockReset();
  survey.mockReset();
  stack(paths[0]);
});

describe("Wi-Fi security and interface reads", () => {
  test.each(paths)("reads security presets on %s", async (path) => {
    stack(path);
    const menu =
      path === "/interface wifi" || path === "/interface wifiwave2"
        ? "security"
        : "security-profiles";
    expect(await invoke("list_wireless_security_profiles")).toContain("wpa2-psk,wpa3-psk");
    expect(run).toHaveBeenCalledWith(`${path} ${menu} print detail`, ctx);
    const result = await invoke("get_wireless_security_profile", { name: "home" });
    expect(run).toHaveBeenCalledWith(`${path} ${menu} print detail where name=home`, ctx);
    expect(result).toContain('passphrase="***"');
    expect(result).not.toContain("top secret");
    expect(result).not.toContain("hidden");
  });

  test("reads effective SSID/security separately from current-channel evidence", async () => {
    stack(
      paths[0],
      'name=wifi1 configuration.ssid="Home WiFi" security.authentication-types=wpa3-psk .passphrase=hidden channel.frequency=5180,5260',
    );
    const result = await invoke("get_wireless_interface", { name: "wifi1" });
    expect(result).toContain('configuration.ssid="Home WiFi"');
    expect(result).toContain("wpa3-psk");
    expect(result).toContain("not the actual operating channel");
    expect(result).not.toContain("hidden");
    expect(run).toHaveBeenCalledWith("/interface wifi print detail where name=wifi1", ctx);
    expect(
      run.mock.calls.every(([cmd]) => !/\b(set|add|remove|scan|frequency-scan)\b/.test(cmd)),
    ).toBe(true);
  });

  test("includes actual-configuration on older modern drivers", async () => {
    stack(paths[1], "name=wifi1 configuration=home");
    run.mockImplementation(async (cmd: string) => {
      if (cmd === "/interface wifi print count-only") return "bad command name";
      if (cmd.endsWith("count-only")) return "1";
      return cmd.includes("actual-configuration")
        ? "name=wifi1 ssid=Home authentication-types=wpa2-psk passphrase=hidden"
        : "name=wifi1 configuration=home";
    });
    const result = await invoke("get_wireless_interface", { name: "wifi1" });
    expect(result).toContain("ACTUAL CONFIGURATION");
    expect(result).toContain("ssid=Home");
    expect(result).not.toContain("hidden");
  });

  test("lists detail and safely escapes regex filters", async () => {
    const filter = 'wifi"; :put $secret\n/system reboot';
    const result = await invoke("list_wireless_interfaces", {
      name_filter: filter,
      running_only: true,
    });
    expect(run).toHaveBeenCalledWith(
      `/interface wifi print detail where name~${quoteValue(filter)} and running=yes`,
      ctx,
    );
    expect(result).not.toContain("top secret");
    expect(result).toContain("wpa3-psk");
  });

  test("reads registration details using an escaped interface filter", async () => {
    await invoke("get_wireless_registration_table", { interface: "wifi1" });
    expect(run).toHaveBeenCalledWith(
      "/interface wifi registration-table print detail where interface=wifi1",
      ctx,
    );
  });

  test("does not confuse an installed empty modern menu with the active legacy driver", async () => {
    stack(paths[2]);
    run.mockImplementation(async (cmd: string) => {
      if (cmd === "/interface wifi print count-only") return "0";
      if (cmd === "/interface wireless print count-only") return "2";
      if (cmd.endsWith("count-only")) return "bad command name";
      return security;
    });
    await invoke("get_wireless_security_profile", { name: "home" });
    expect(run).toHaveBeenCalledWith(
      "/interface wireless security-profiles print detail where name=home",
      ctx,
    );
  });

  test("an empty supported menu still allows reading configured profiles", async () => {
    run.mockImplementation(async (cmd: string) =>
      cmd === "/interface wifi print count-only"
        ? "0"
        : cmd.endsWith("count-only")
          ? "bad command name"
          : security,
    );
    expect(await invoke("list_wireless_security_profiles")).toContain("wpa3-psk");
  });

  test.each(["failure: not enough permissions (9)", "error: timeout", "", "unexpected text"])(
    "does not fall back to a different driver on probe failure %j",
    async (output) => {
      run.mockResolvedValue(output);
      await expect(invoke("get_wireless_interface", { name: "wifi1" })).rejects.toThrow(
        "Failed to detect",
      );
      expect(run).toHaveBeenCalledTimes(1);
    },
  );

  test("propagates transport failure", async () => {
    run.mockRejectedValue(new Error("SSH unavailable"));
    await expect(invoke("get_wireless_interface_status", { interface: "wifi1" })).rejects.toThrow(
      "SSH unavailable",
    );
  });

  test.each(["get_wireless_security_profile", "get_wireless_interface"])(
    "escapes names for %s",
    async (name) => {
      const input = 'home" ]; :put $secret; #\n/system reboot';
      await invoke(name, { name: input });
      expect(run.mock.calls.some(([cmd]) => cmd.endsWith(`where name=${quoteValue(input)}`))).toBe(
        true,
      );
      expect(run.mock.calls.every(([cmd]) => !/[\r\n]/.test(cmd))).toBe(true);
    },
  );

  test.each([
    "list_wireless_security_profiles",
    "get_wireless_security_profile",
    "get_wireless_interface",
    "get_wireless_registration_table",
    "get_wireless_interface_status",
  ])("%s reports device-side failures instead of successful data", async (name) => {
    stack(paths[0], "failure: not enough permissions (9)");
    expect(await invoke(name, { name: "home", interface: "wifi1" })).toContain("Failed to");
    expect(tool(name).annotations.readOnlyHint).toBe(true);
  });

  test("distinguishes no presets from an unknown profile", async () => {
    stack(paths[0], "");
    expect(await invoke("list_wireless_security_profiles")).toContain("No Wi-Fi security profiles");
    expect(await invoke("get_wireless_security_profile", { name: "home" })).toContain("not found");
  });
});

describe("runtime monitoring and bounded scans", () => {
  test.each(paths)("monitor reads %s once without disrupting clients", async (path) => {
    stack(path, "state: running\nchannel: 5500/ax/Ceee\nregistered-peers: 3");
    const result = await invoke("get_wireless_interface_status", { interface: "wifi1" });
    expect(run).toHaveBeenCalledWith(`${path} monitor wifi1 once`, ctx);
    expect(result).toContain("5500/ax/Ceee");
    expect(run.mock.calls.every(([cmd]) => !/\b(scan|frequency-scan|set)\b/.test(cmd))).toBe(true);
  });

  test.each(["scan_wireless_networks", "scan_wifi_channels"])(
    "%s cannot scan without explicit approval",
    async (name) => {
      expect(await invoke(name, { interface: "wifi1" })).toContain("explicit user approval");
      expect(run).not.toHaveBeenCalled();
      expect(tool(name).annotations.readOnlyHint).not.toBe(true);
      for (const duration of [0, 31, -1, 1.5]) {
        expect(() => invoke(name, { interface: "wifi1", duration, confirm: true })).toThrow();
      }
      expect(run).not.toHaveBeenCalled();
    },
  );

  test.each([paths[0], paths[1]])(
    "modern survey delegates %s to recoverable runner",
    async (path) => {
      stack(path);
      survey.mockResolvedValue("5180 2 25 -98");
      expect(
        await invoke("scan_wifi_channels", { interface: "wifi1", confirm: true, duration: 3 }),
      ).toContain("5180");
      expect(survey).toHaveBeenCalledWith(
        path,
        "wifi1",
        3,
        ctx,
        expect.objectContaining({ duration: 3 }),
      );
    },
  );

  test("channel surveys validate channel ranges, output columns and router filenames before SSH", async () => {
    const input = {
      interface: "wifi1",
      confirm: true,
      duration: 5,
      frequency: "2412,5180-5240:20",
      rounds: 2,
      save_file: "office",
      as_value: true,
      without_paging: true,
      proplist: ["channel", "load"],
      freeze_frame_interval_ms: 1000,
    };
    for (const bad of [
      { rounds: 0 },
      { frequency: "5240-5180:20" },
      { frequency: "2412-2472:0" },
      { frequency: "2412;:put 1" },
      { save_file: "../office" },
      { proplist: ["load"] },
      { freeze_frame_interval_ms: 19 },
    ])
      expect(() => invoke("scan_wifi_channels", { ...input, ...bad })).toThrow();
    expect(
      await invoke("scan_wifi_channels", { ...input, freeze_frame_interval_ms: 5001 }),
    ).toContain("Error:");
    expect(run).not.toHaveBeenCalled();
    stack(paths[0]);
    survey.mockResolvedValue("5180,32");
    await invoke("scan_wifi_channels", input);
    expect(survey).toHaveBeenCalledWith(paths[0], "wifi1", 5, ctx, input);
  });

  test("rejects modern RF surveys on legacy drivers", async () => {
    stack(paths[2]);
    expect(await invoke("scan_wifi_channels", { interface: "wlan1", confirm: true })).toContain(
      "Error:",
    );
    expect(run.mock.calls.every(([cmd]) => !cmd.includes("frequency-scan"))).toBe(true);
  });

  test("approved AP scans use bounded duration and escaped names", async () => {
    const name = 'wifi"; :put $secret\n';
    run.mockResolvedValueOnce("1").mockResolvedValueOnce("*3").mockResolvedValueOnce("channel 36");
    expect(await invoke("scan_wireless_networks", { interface: name, confirm: true })).toContain(
      "channel 36",
    );
    expect(run.mock.calls[1][0]).toBe(
      `:put [/interface wifi find where name=${quoteValue(name.trim())}]`,
    );
    expect(run).toHaveBeenLastCalledWith("/interface wifi scan number=*3 duration=5s", ctx, {
      maxMs: 15000,
    });
  });

  const scan = (args: Record<string, unknown> = {}) =>
    invoke("scan_wireless_networks", { interface: "radio1", confirm: true, ...args });

  test("mixed drivers resolve the named radio before one legacy scan", async () => {
    run
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("bad command name")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("failure: no radio");
    expect(
      await scan({ background: false, passive: true, rounds: 2, proplist: ["channel", "sig"] }),
    ).toMatch(/^Error/);
    expect(run.mock.calls[0][0]).toBe("/interface wifi print count-only where name=radio1");
    expect(run.mock.calls[4][0]).toBe(
      "/interface wireless scan number=*A duration=5s background=no passive=yes rounds=2 proplist=channel,sig",
    );
    expect(run).toHaveBeenCalledTimes(5);
  });

  test("modern JSON scans keep only requested columns and preserve empty surveys", async () => {
    for (const [result, expected] of [
      ['{".id":"*2","signal":-50,"ssid":"other"}', '[{"signal":-50}]'],
      ["null", "[]"],
      ["bad data", "Error: Invalid wireless scan results."],
    ]) {
      run.mockResolvedValueOnce("1").mockResolvedValueOnce("*3").mockResolvedValueOnce(result);
      expect(
        await scan({
          driver: "wifi",
          frequency: "2412,5180-5240:20",
          duration: 2,
          freeze_frame_interval_ms: 200,
          without_paging: true,
          proplist: ["signal"],
          as_value: true,
        }),
      ).toBe(expected);
      expect(run.mock.calls.at(-1)?.[0]).toContain(
        "scan number=*3 duration=2s frequency=2412,5180-5240:20 freeze-frame-interval=200ms proplist=signal without-paging as-value",
      );
    }
  });

  test("rejects cross-driver options, bad refresh, ambiguous IDs and unsafe names before scanning", async () => {
    for (const options of [
      { save_file: "../x" },
      { rounds: 0 },
      { proplist: ["sig", "sig"] },
      { frequency: "5300-5000:20" },
    ])
      expect(() => scan(options)).toThrow();
    expect(await scan({ freeze_frame_interval_ms: 5001 })).toMatch(/^Error/);
    expect(run).not.toHaveBeenCalled();
    run.mockResolvedValue("1");
    for (const options of [
      { driver: "wireless", frequency: "2412" },
      { driver: "wireless", proplist: ["signal"] },
      { driver: "wifi", background: false },
      { driver: "wifi", proplist: ["sig"] },
    ])
      expect(await scan(options)).toMatch(/^Error/);
    run.mockResolvedValueOnce("1").mockResolvedValueOnce("*1;*2");
    expect(await scan()).toMatch(/^Error/);
    run.mockResolvedValueOnce("0");
    expect(await scan({ driver: "wifi" })).toMatch(/^Error/);
    expect(run.mock.calls.every(([cmd]) => !cmd.includes(" scan "))).toBe(true);
  });

  test("retained scans check the file prefix before and after the single attempt", async () => {
    const save = () => scan({ driver: "wireless", save_file: "room1" });
    run.mockResolvedValueOnce("1").mockResolvedValueOnce("*B").mockResolvedValueOnce("1");
    expect(await save()).toContain("already exists");
    expect(run.mock.calls[2][0]).toBe('/file print count-only where name~"^room1"');
    for (const count of ["0", "1"]) {
      run
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("*B")
        .mockResolvedValueOnce("0")
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce(count);
      expect(await save()).toContain(count === "1" ? "file created" : "unconfirmed");
      expect(run.mock.calls.at(-2)?.[0]).toContain("save-file=room1");
    }
    expect(run.mock.calls.filter(([cmd]) => cmd.includes(" scan "))).toHaveLength(2);
  });

  test("no wireless support is reported explicitly", async () => {
    run.mockResolvedValue("bad command name");
    expect(await invoke("get_wireless_interface_status", { interface: "wifi1" })).toContain(
      "No wireless interface support",
    );
  });
});
