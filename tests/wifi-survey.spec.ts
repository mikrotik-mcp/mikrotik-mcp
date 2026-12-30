import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { runWifiSurvey } from "../src/core/wifi-survey";
import { quoteValue } from "../src/core/routeros";
import type { ToolContext } from "../src/core/context";

const { run } = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: run }));
const ctx: ToolContext = { device: "home-ax3", info: vi.fn(), error: vi.fn() };
const report = "CHANNEL,FLAGS,NETWORKS,LOAD,NOISE-FLOOR\n5745,,2,7,-98";
beforeEach(() => {
  vi.useFakeTimers();
  run.mockReset();
});
afterEach(() => vi.useRealTimers());
function replies(
  options: {
    lostLaunch?: boolean;
    failures?: number;
    header?: boolean;
    pending?: boolean;
    cleanup?: boolean;
    data?: string;
  } = {},
) {
  let failures = options.failures ?? 0;
  run.mockImplementation(async (cmd: string) => {
    if (cmd.startsWith(":execute")) {
      if (options.lostLaunch) throw new Error("SSH connection lost: EADDRNOTAVAIL");
      return "*a1";
    }
    if (cmd.startsWith("/file remove")) {
      if (options.cleanup) throw new Error("offline");
      return "";
    }
    if (failures-- > 0) throw new Error("offline");
    if (options.pending) return "MCP-SURVEY-PENDING";
    if (cmd.includes("-status.txt")) return "MCP-SURVEY-DONE\r\n";
    return options.header ? "CHANNEL,FLAGS,NETWORKS,LOAD,NOISE-FLOOR" : (options.data ?? report);
  });
}
async function invoke() {
  const promise = runWifiSurvey("/interface wifi", 'wifi "5GHz"', 5, ctx);
  await vi.advanceTimersByTimeAsync(70000);
  return promise;
}
describe("router-owned Wi-Fi survey", () => {
  test("survives lost launch acknowledgement and transient read failures without relaunch", async () => {
    replies({ lostLaunch: true, failures: 3 });
    expect(await invoke()).toContain(report);
    const launches = run.mock.calls.filter(([cmd]) => cmd.startsWith(":execute"));
    expect(launches).toHaveLength(1);
    expect(launches[0][0]).toContain("frequency-scan");
    expect(launches[0][0]).not.toContain("as-string");
    // The script is quoted as a whole, including the already-escaped interface.
    expect(launches[0][0]).toContain(quoteValue(quoteValue('wifi "5GHz"')).slice(1, -1));
    expect(run.mock.calls.filter(([cmd]) => cmd.startsWith("/file remove"))).toHaveLength(2);
  });
  test("an approved channel report retains only the unique requested output after recovery", async () => {
    replies({ lostLaunch: true });
    const result = runWifiSurvey("/interface wifi", "wifi1", 5, ctx, {
      frequency: "2412,5180-5240:20",
      rounds: 2,
      save_file: "office",
      freeze_frame_interval_ms: 100,
      proplist: ["channel", "load"],
    });
    await vi.advanceTimersByTimeAsync(70000);
    const output = await result;
    const file = output.match(/Saved report: (office-mcp-wifi-survey-[a-f0-9-]+\.txt)/)?.[1];
    expect(file).toBeTruthy();
    const commands = run.mock.calls.map(([cmd]) => cmd);
    expect(commands.filter((cmd) => cmd.startsWith(":execute"))).toHaveLength(1);
    for (const part of [
      "duration=5s",
      "2412,5180-5240:20",
      "rounds=2",
      "freeze-frame-interval=100ms",
      "channel,load",
      file,
    ])
      expect(commands[0]).toContain(part);
    expect(commands.filter((cmd) => cmd.startsWith("/file remove"))).toEqual([
      expect.stringContaining("-status.txt"),
    ]);
  });
  test("structured surveys keep native counters, the report path and cleanup warnings after a lost acknowledgement", async () => {
    replies({
      data: '[{"channel":"2412","load":0,"private":"drop"},{"channel":5180,"load":10,"nf":-98}]',
      lostLaunch: true,
      failures: 1,
      cleanup: true,
    });
    const output = runWifiSurvey("/interface wifi", "wifi1", 1, ctx, {
      as_value: true,
      without_paging: true,
      proplist: ["channel", "load"],
      save_file: "office",
    });
    await vi.advanceTimersByTimeAsync(68000);
    const result = JSON.parse(await output);
    expect(result).toEqual({
      rows: [
        { channel: "2412", load: 0 },
        { channel: 5180, load: 10 },
      ],
      saved_report: expect.stringMatching(/^office-mcp-wifi-survey-[a-f0-9-]+\.txt$/),
      warnings: [expect.stringContaining("-status.txt")],
    });
    const commands = run.mock.calls.map(([cmd]) => cmd);
    expect(commands.filter((cmd) => cmd.startsWith(":execute"))).toHaveLength(1);
    expect(commands[0]).toContain(
      "frequency-scan number=wifi1 duration=1s proplist=channel,load without-paging as-value",
    );
    expect(commands[0]).toContain("contents=[:serialize to=json options=json.no-string-conversion");
    expect(commands[0]).toContain(result.saved_report);
    expect(commands[0]).not.toContain("save-file=");
    expect(commands.filter((cmd) => cmd.startsWith("/file remove"))).toEqual([
      expect.stringContaining("-status.txt"),
    ]);
  });
  test("one structured channel is a row and disabling paging control omits the switch", async () => {
    replies({ data: '{"channel":"915","nf":-96,".id":"*1"}' });
    const output = runWifiSurvey("/interface wifi", "wifi1", 1, ctx, {
      as_value: true,
      without_paging: false,
    });
    await vi.advanceTimersByTimeAsync(68000);
    expect(JSON.parse(await output)).toEqual({ rows: [{ channel: "915", nf: -96 }] });
    expect(run.mock.calls[0]?.[0]).not.toContain("without-paging");
    expect(run.mock.calls.filter(([cmd]) => cmd.startsWith("/file remove"))).toHaveLength(2);
  });
  test.each(["[]", "null", "not JSON", '{"load":12}', '[{"channel":"2412"},{}]'])(
    "invalid structured report %s never triggers another survey",
    async (data) => {
      replies({ data });
      const result = runWifiSurvey("/interface wifi", "wifi1", 1, ctx, { as_value: true });
      await vi.advanceTimersByTimeAsync(68000);
      expect(await result).toMatch(/^Failed .*no channel measurements/);
      expect(run.mock.calls.filter(([cmd]) => cmd.startsWith(":execute"))).toHaveLength(1);
    },
  );
  test("deadline preserves files and never deletes or relaunches pending job", async () => {
    replies({ pending: true });
    const result = await invoke();
    expect(result).toContain("recovery deadline");
    expect(result).toContain("-status.txt");
    expect(run.mock.calls.filter(([cmd]) => cmd.startsWith(":execute"))).toHaveLength(1);
    expect(run.mock.calls.some(([cmd]) => cmd.startsWith("/file remove"))).toBe(false);
  });
  test.each(['CHANNEL,LOAD\r\n"915",5', "CHANNEL\n915"])(
    "accepts sub-GHz report %s",
    async (data) => {
      replies({ data });
      expect(await invoke()).toContain(data);
    },
  );
  test("header-only completed reports are not successful", async () => {
    replies({ header: true });
    expect(await invoke()).toContain("no channel measurements");
  });
  test("cleanup failure retains report and names exact files", async () => {
    replies({ cleanup: true });
    const result = await invoke();
    expect(result).toContain(report);
    expect(result).toContain("manual cleanup");
  });
  test("explicit launch rejection fails without polling or rescanning", async () => {
    run.mockResolvedValue("failure: not enough permissions");
    expect(await invoke()).toContain("Failed to start");
    expect(run).toHaveBeenCalledTimes(1);
  });
  test("background job error is reported rather than a partial report", async () => {
    replies();
    const base = run.getMockImplementation()!;
    run.mockImplementation((cmd: string) =>
      cmd.startsWith(":local") && cmd.includes("-status.txt") ? "MCP-SURVEY-FAILED" : base(cmd),
    );
    expect(await invoke()).toContain("background job failed");
  });
});
