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

test("reads regulatory data for radio zero and quotes the country", async () => {
  command.mockResolvedValueOnce("ranges: 2402-2482");
  expect(await run("get_wifi_radio_reg_info", { radio: 0, country: "United Kingdom" })).toContain(
    "ranges",
  );
  expect(command.mock.calls[0]?.[0]).toBe(
    '/interface wifi radio reg-info number=0 country="United Kingdom"',
  );
  await expect(
    run("get_wifi_radio_reg_info", { radio: "[find]", country: "test" }),
  ).rejects.toThrow();
  command.mockResolvedValueOnce("failure: no matching radio");
  expect(await run("get_wifi_radio_reg_info", { radio: "*A", country: "test" })).toMatch(/^Error/);
});

test("structured regulatory lookup selects only nonempty ranges", async () => {
  const input = { radio: "*A", country: "United Kingdom", as_value: true };
  const name = "get_wifi_radio_reg_info";
  const ranges = ["2402-2482", "5170-5250"];
  command.mockResolvedValueOnce(JSON.stringify({ ranges, private: "drop" }));
  expect(await run(name, input)).toBe(JSON.stringify({ ranges }));
  expect(command.mock.calls[0]?.[0]).toContain(
    '[/interface wifi radio reg-info number=*A country="United Kingdom" as-value]',
  );
  for (const invalid of [
    "null",
    "no such item",
    '{"ranges":[]}',
    '{"ranges":[1]}',
    '{"other":"private"}',
  ]) {
    command.mockResolvedValueOnce(invalid);
    expect(await run(name, input)).toMatch(/^Error:/);
  }
});
test("legacy wireless information is a bounded info lookup, including zero antenna gain", async () => {
  const name = "get_legacy_wireless_info";
  for (const input of [
    { topic: "country-info" },
    { topic: "hw-info" },
    { topic: "country-list", band: "5ghz-a" },
  ])
    expect(await run(name, input)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("supported");
  for (const [topic, options, tail] of [
    ["country-list", {}, ""],
    ["country-info", { country: "Canada" }, " country=Canada"],
    ["hw-info", { interface: "wlan1" }, " interface=wlan1"],
    ...["allowed-channels", "scan-list", "default-scan-list"].map(
      (topic) => [topic, { antenna_gain: 0 }, " antenna-gain=0"] as const,
    ),
  ] as const) {
    expect(await run(name, { topic, ...options })).toBe("supported");
    expect(command.mock.calls.at(-1)?.[0]).toBe(`/interface wireless info ${topic}${tail}`);
  }
});

test("legacy information lookups use the channel choices specific to the info menu", async () => {
  const name = "get_legacy_wireless_info",
    topic = "allowed-channels";
  for (const bad of [
    { band: "5ghz-ax" },
    { channel_width: "20/40mhz-XX" },
    { dfs_mode: "auto" },
    { frequency_mode: "other" },
    { installation: "outside" },
  ])
    await expect(run(name, { topic, ...bad })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("supported");
  await run(name, {
    topic,
    interface: "wlan1",
    country: "Canada",
    band: "5ghz-a/n/ac",
    channel_width: "20/40mhz-Ce",
    antenna_gain: 0,
    dfs_mode: "radar-detect",
    frequency_mode: "regulatory-domain",
    installation: "indoor",
  });
  expect(command.mock.calls[0]?.[0]).toBe(
    "/interface wireless info allowed-channels interface=wlan1 country=Canada band=5ghz-a/n/ac channel-width=20/40mhz-Ce antenna-gain=0 dfs-mode=radar-detect frequency-mode=regulatory-domain installation=indoor",
  );
});

test("alignment audio sends only the bounded test value", async () => {
  const name = "test_wireless_alignment_audio";
  await expect(run(name, { test_value: 4 })).rejects.toThrow();
  await expect(run(name, { test_value: 123, confirm_audible_test: true })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("bad command name test-audio");
  const input = { test_value: 2, confirm_audible_test: true };
  expect(await run(name, input)).toContain("onsite");
  expect(command.mock.calls[0]?.[0]).toBe("/interface wireless align test-audio test-value=2");
  expect(await run(name, input)).toMatch(/^Error/);
});

test("legacy radio sampling fails closed on unknown settings and exposes only counters", async () => {
  const name = "measure_legacy_radio_counters",
    input = { id: "*A", confirm_test_radio: "*A" };
  expect(await run(name, { ...input, id: "*B" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("bad command name");
  expect(await run(name, input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("processed-packets: 42\r\naddress: private\nmetadata");
  expect(await run(name, input)).toBe("processed-packets: 42");
  expect(command.mock.calls[3]?.[0]).toContain("get streaming-enabled");
  expect(command.mock.calls[4]?.[0]).toContain(
    "proplist=processed-packets,memory-over-limit-packets once",
  );
});

test("legacy radio JSON returns only requested numeric counters", async () => {
  const name = "measure_legacy_radio_counters";
  const args = {
    id: "*A",
    confirm_test_radio: "*A",
    proplist: ["file-size", "memory-size"],
    without_paging: true,
    as_value: true,
  };
  for (const proplist of [[], ["memory-size", "memory-size"], ["src"]])
    await expect(run(name, { ...args, proplist })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  const sample = (raw: string) => {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("true").mockResolvedValueOnce(raw);
    return run(name, args);
  };
  expect(
    await sample('{"file-size":0,"memory-size":"27","src":"private","processed-packets":100}'),
  ).toBe('{"file-size":0,"memory-size":"27"}');
  expect(command.mock.calls[1]?.[0]).toContain("packet print count-only as-value");
  expect(command.mock.calls[2]?.[0]).toContain(
    "sniff interface=*A proplist=file-size,memory-size once without-paging as-value]]",
  );
  for (const raw of [
    '{"file-size":{"name":"private"}}',
    '{"file-size":"private"}',
    '{"file-size":-1}',
    "null",
    "failure: private",
  ]) {
    const value = await sample(raw);
    expect(value).toMatch(/^Error/);
    expect(value).not.toContain("private");
  }
});

test("legacy radio commands bind their native arguments and expose just the counter list", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  const { cliToolForQuery } = await import("../src/core/tool-search");
  for (const [suffix, tool, fields] of [
    [
      "sniffer/sniff",
      "measure_legacy_radio_counters",
      ["interface", "once", "as-value", "proplist", "without-paging"],
    ],
    ["sniffer/save", "save_lab_radio_headers", ["file-name"]],
    ["snooper/snoop", "measure_legacy_channel_load", ["interface", "once"]],
  ] as const) {
    const path = `/interface/wireless/${suffix}`;
    expect(cliToolForQuery(path)).toBe(tool);
    expect(bindings(path, [])[0]?.fields.sort()).toEqual([...fields].sort());
  }
  const input = { menu: "/interface/wireless/sniffer", operation: "sniff" };
  const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", input)));
  expect(doc.monitor).toEqual({
    tool: "measure_legacy_radio_counters",
    id_required: true,
    selector_key: "id",
  });
  expect(doc.fields).toHaveLength(11);
  expect(doc.warning).toContain("confirm_test_radio");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("null")
    .mockResolvedValueOnce('[{"type":"completion","completion":"memory-size"}]');
  expect(await run("describe_routeros_fields", { ...input, live: true })).toContain(
    "No sniff fields",
  );
  const live = JSON.parse(
    z
      .string()
      .parse(await run("describe_routeros_fields", { ...input, live: true, field: "memory-size" })),
  );
  expect(live.fields).toEqual([{ name: "memory-size", advertised: true, input_key: "proplist" }]);
  expect(command.mock.calls[1]?.[0]).toContain(
    'input="/interface wireless sniffer sniff proplist="',
  );
});

test("legacy airtime reads only a single on-channel bandwidth summary", async () => {
  const name = "measure_legacy_channel_load",
    input = { id: "*A", confirm_test_radio: "*A" };
  const sample = "BAND FREQ USE BW NET-COUNT STA-COUNT\r\n2.4ghz-b 2417MHz 1.3% 6.83kbps 0 1";
  expect(await run(name, { ...input, id: "*B" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const mode of ["true", "", "bad command name"]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(mode);
    expect(await run(name, input)).toMatch(/^Error/);
  }
  expect(command.mock.calls.some(([s]) => s.includes("snooper snoop"))).toBe(false);
  const measure = async (raw: string) => {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("false").mockResolvedValueOnce(raw);
    return run(name, input);
  };
  expect(await measure(sample)).toBe("Channel utilization: 1.3%\nBandwidth: 6.83kbps");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/interface wireless snooper snoop interface=*A once",
  );
  for (const bad of [
    `${sample}\n5ghz-a 5180MHz 5% 2Mbps 1 4`,
    sample.replace("1.3%", "110%"),
    "failure: private",
    `${sample}\nSTA: private`,
  ]) {
    const result = await measure(bad);
    expect(result).toMatch(/^Error/);
    expect(result).not.toContain("private");
  }
});

test("local header samples require an empty buffer and an unused lab stem", async () => {
  const name = "save_lab_radio_headers",
    input = { id: "*A", basename: "lab-air", exclusive_lab: true, confirm_target: "*A lab-air" };
  for (const basename of ["../lab-sample", "lab-test;quit", "lab-capture.pcap", "flash/lab-data"])
    await expect(run(name, { ...input, basename })).rejects.toThrow();
  expect(await run(name, { ...input, id: "*B" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("false");
  expect(await run(name, input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
  const check = command.mock.calls[0]![0];
  expect(check).toContain("get only-headers] = true");
  expect(check).toContain("get streaming-enabled] = false");
  expect(check).toContain("get multiple-channels] = false");
  expect(check).toContain("get file-name");
  expect(check).toContain("packet print count-only as-value] = 0");
  expect(check).toContain("/file print count-only as-value where");
  expect(check).toContain("name=lab-air.pcap");
  expect(check).not.toContain("sniffer save");
  command.mockResolvedValueOnce("true").mockResolvedValueOnce("failure: private");
  const failure = await run(name, input);
  expect(failure).toMatch(/^Error/);
  expect(failure).not.toContain("private");
  command
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("processed-packets: 3\nlab-saved")
    .mockResolvedValueOnce("0");
  expect(await run(name, input)).toMatch(/^Error/);
  command
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("lab-saved")
    .mockResolvedValueOnce("1");
  expect(await run(name, input)).toContain("Verified");
  const script = command.mock.calls.at(-2)![0];
  expect(script).toContain("sniffer sniff interface=*A proplist=processed-packets once");
  expect(script).toContain("where interface=$labName and (src=$labMac or dst=$labMac)");
  expect(script).toContain("$labCount <= 128");
  expect(script.indexOf("sniffer save file-name=lab-air")).toBeGreaterThan(
    script.indexOf("src=$labMac"),
  );
  expect(command.mock.calls.at(-1)![0]).toContain("name=lab-air.pcapng");
});
