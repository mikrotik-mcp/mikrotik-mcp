import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MikrotikConfigSchema } from "../src/config";
import type { ToolContext } from "../src/core/context";
import { getConfig, setConfig } from "../src/core/runtime";
import { firmwareLifecycleTools } from "../src/tools/firmware-lifecycle";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));

const original = getConfig();
const ctx: ToolContext = { device: "lab", info: vi.fn(), error: vi.fn() };
const available =
  "channel: stable\ninstalled-version: 7.20\nlatest-version: 7.21\nstatus: New version is available";
const current =
  "channel: stable\ninstalled-version: 7.21\nlatest-version: 7.21\nstatus: System is already up to date";

function tool(name: string) {
  const found = firmwareLifecycleTools.find((entry) => entry.name === name);
  if (!found) throw new Error(`Missing firmware tool: ${name}`);
  return found;
}

beforeEach(() => {
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { lab: { host: "192.0.2.1", port: 22 }, edge: { host: "192.0.2.2", port: 22 } },
      defaultDevice: "lab",
    }),
  );
  command.mockReset();
  command.mockImplementation(async (text) => {
    if (text.startsWith("/system scheduler print count-only")) return "0";
    if (text.includes("clock get date")) return "2026-10-24 20:12:34";
    if (text.startsWith(":local slot [")) return "scheduled";
    if (text === "/system resource print")
      return "version: 7.20\narchitecture-name: arm64\nboard-name: lab\nuptime: 1d\ncpu-load: 12\nfree-memory: 536870912\ntotal-memory: 1073741824";
    if (text === "/system package print detail")
      return "0 name=routeros version=7.20 disabled=false";
    if (text === "/system routerboard print")
      return "model: hAP ax3\ncurrent-firmware: 7.20\nupgrade-firmware: 7.21";
    if (text === "/system package update print" || text.endsWith("check-for-updates once"))
      return available;
    if (text === "/ip route print count-only") return "3";
    if (text === "/interface print detail")
      return "0 R name=ether1 running=true\n1 name=ether2 running=false";
    if (text === "/ppp active print count-only") return "2";
    if (text.includes("dhcp-server lease print count-only")) return "4";
    return "";
  });
});
afterEach(() => setConfig(original));

test("single and fleet checks read firmware state for the selected routers", async () => {
  const single = await tool("firmware_check").handler({ fleet: false }, ctx);
  expect(single).toContain("7.21");
  expect(command.mock.calls.map(([text]) => text)).toContain(
    "/system package update check-for-updates once",
  );

  command.mockClear();
  const fleet = await tool("firmware_check").handler(
    { fleet: true, devices: ["lab", "edge"] },
    ctx,
  );
  expect(fleet).toContain("lab");
  expect(fleet).toContain("edge");
  expect(
    command.mock.calls.filter(([text]) => text === "/system package update check-for-updates once"),
  ).toHaveLength(2);
});

test("fleet check rejects unknown router names before any device command", async () => {
  expect(await tool("firmware_check").handler({ fleet: true, devices: ["ghost"] }, ctx)).toContain(
    "Unknown device(s): ghost",
  );
  expect(command).not.toHaveBeenCalled();
});

test("firmware stage does not download when no update is available", async () => {
  command.mockImplementation(async (text) =>
    text === "/system package update print" || text.endsWith("check-for-updates once")
      ? current
      : "",
  );
  const result = await tool("firmware_stage").handler({}, ctx);
  expect(result).toContain("No update available");
  expect(command.mock.calls.map(([text]) => text)).not.toContain("/system package update download");
});

test("firmware stage sets a channel, downloads, and reports post-download status", async () => {
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(available)
    .mockResolvedValueOnce(available)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(
      available.replace(
        "New version is available",
        "Downloaded, please reboot router to upgrade it",
      ),
    );
  const result = await tool("firmware_stage").handler({ channel: "stable" }, ctx);
  expect(result).toContain("FIRMWARE STAGED");
  expect(result).toContain("7.21");
  expect(command.mock.calls.map(([text]) => text)).toContain(
    "/system package update set channel=stable",
  );
  expect(command.mock.calls.map(([text]) => text)).toContain("/system package update download");
});

test("firmware stage rejects failed checks and channel drift before or after download", async () => {
  const stage = tool("firmware_stage");
  const schema = z.object(stage.inputSchema!);
  const input = schema.parse({ channel: "development" });
  expect(() => schema.parse({ channel: "nightly" })).toThrow();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(available)
    .mockResolvedValueOnce(available);
  expect(await stage.handler(input as never, ctx)).toContain("channel was not confirmed");
  expect(command.mock.calls[0]?.[0]).toBe("/system package update set channel=development");
  command.mockResolvedValueOnce("status: ERROR: cannot resolve");
  expect(await stage.handler({}, ctx)).toContain("Update check failed");
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" download"))).toBe(false);
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(available.replace("stable", "development"))
    .mockResolvedValueOnce(available.replace("stable", "development"))
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(available.replace("New version is available", "Downloaded"));
  expect(await stage.handler(input as never, ctx)).toContain("download was not confirmed");
});

test("firmware stage aborts after channel or download failure", async () => {
  command.mockImplementation(async (text) =>
    text.includes("set channel=") ? "failure: denied" : "",
  );
  expect(await tool("firmware_stage").handler({ channel: "stable" }, ctx)).toContain(
    "Failed to set channel",
  );
  expect(command.mock.calls.map(([text]) => text)).not.toContain("/system package update download");
  command.mockImplementation(async (text) =>
    text === "/system package update print" || text.endsWith("check-for-updates once")
      ? available
      : text.endsWith("update download")
        ? "failure: disk full"
        : "",
  );
  expect(await tool("firmware_stage").handler({}, ctx)).toContain(
    "Failed to download update packages",
  );
});

test("upgrade requires confirmation and an available version", async () => {
  expect(await tool("firmware_upgrade").handler({ confirm: false }, ctx)).toContain(
    "Upgrade not confirmed",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockImplementation(async (text) =>
    text === "/system package update print" ? current : "",
  );
  expect(await tool("firmware_upgrade").handler({ confirm: true }, ctx)).toContain(
    "No update available",
  );
  expect(command.mock.calls.map(([text]) => text)).not.toContain("/system package update install");
});

test("scheduled upgrade captures health and creates one scheduler entry", async () => {
  const result = await tool("firmware_upgrade").handler(
    {
      confirm: true,
      schedule_time: "03:00:00",
      schedule_date: "oct/25/2026",
      upgrade_routerboard: true,
      capture_health: true,
    },
    ctx,
  );
  expect(result).toContain("FIRMWARE UPGRADE SCHEDULED");
  expect(result).toContain("PRE-UPGRADE HEALTH SNAPSHOT");
  const issued = command.mock.calls.map(([text]) => text);
  expect(issued.some((text) => text.includes("/system scheduler remove [find"))).toBe(false);
  expect(
    issued.some(
      (text) =>
        text.includes("/system scheduler add") &&
        text.includes("03:00:00") &&
        text.includes('on-event=":put 0"') &&
        text.includes("start-date=2026-10-25") &&
        text.includes('get $slot next-run]]="2026-10-25 03:00:00"') &&
        text.includes("scheduler set $slot on-event=") &&
        text.includes("scheduler remove $slot"),
    ),
  ).toBe(true);
  expect(issued).not.toContain("/system package update install");
});

test("immediate upgrade initiates install only after readiness check", async () => {
  const result = await tool("firmware_upgrade").handler(
    { confirm: true, capture_health: false, upgrade_routerboard: true },
    ctx,
  );
  expect(result).toContain("UPGRADE INITIATED");
  const issued = command.mock.calls.map(([text]) => text);
  expect(issued).toContain("/system routerboard upgrade");
  expect(issued).toContain("/system package update install");
  expect(issued.indexOf("/system routerboard upgrade")).toBeLessThan(
    issued.indexOf("/system package update install"),
  );
});

test("package selection reaches the download and both install paths", async () => {
  await tool("firmware_stage").handler({ ignore_missing: false }, ctx);
  const input = { confirm: true, capture_health: false, ignore_missing: true };
  await tool("firmware_upgrade").handler({ ...input, schedule_time: "01:30:00" }, ctx);
  await tool("firmware_upgrade").handler(input, ctx);
  const issued = command.mock.calls.map(([text]) => text);
  expect(issued).toContain("/system package update download ignore-missing=no");
  expect(issued.find((text) => text.includes("/system scheduler add"))).toContain(
    "/system package update install ignore-missing=yes",
  );
  expect(issued).toContain("/system package update install ignore-missing=yes");
});

test.each([
  ["firmware_stage", "download"],
  ["firmware_upgrade", "install"],
])("%s samples only one package request and checks hidden status", async (name, verb) => {
  const t = tool(name);
  const parse = (options: Record<string, unknown>) =>
    z.object(t.inputSchema!).parse({ confirm: true, capture_health: false, ...options }) as never;
  for (const options of [
    { once: true, duration: "1s" },
    { interval: "200ms" },
    { duration: "1s", interval: "20ms" },
    { proplist: ["status", "status"] },
  ]) {
    expect(await t.handler(parse({ ...options, channel: "testing" }), ctx)).toMatch(/^Error/);
  }
  expect(() => parse({ proplist: ["changelog"] })).toThrow();
  expect(command).not.toHaveBeenCalled();
  const original = command.getMockImplementation()!;
  const prefix = `/system package update ${verb}`;
  let reply = '{"status":"finding out latest version...","channel":"stable","secret":"hide"}';
  command.mockImplementation(async (c, context) =>
    c.includes(prefix) ? reply : original(c, context),
  );
  const options = parse({
    as_value: true,
    ignore_missing: false,
    duration: "0.5s",
    interval: "200ms",
    freeze_frame_interval: "200ms",
    without_paging: true,
    proplist: ["channel"],
  });
  expect(await t.handler(options, ctx)).toBe('{"channel":"stable"}');
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    `${prefix} ignore-missing=no duration=500ms interval=200ms freeze-frame-interval=200ms without-paging as-value proplist=channel,status]]`,
  );
  for (const bad of [
    '{"status":"ERROR: could not resolve dns name","channel":"stable"}',
    '{"channel":"stable"}',
    "[]",
  ]) {
    reply = bad;
    expect(await t.handler(options, ctx)).toMatch(/^Error/);
  }
  reply = "channel: stable\r\n status: finding out latest version...";
  expect(await t.handler(parse({ once: true, proplist: ["channel"] }), ctx)).toBe(
    "channel: stable",
  );
  expect(command.mock.calls.at(-1)?.[0]).toBe(`${prefix} once proplist=channel,status`);
  expect(command.mock.calls.filter(([c]) => c.includes(prefix))).toHaveLength(5);
});

test.each([
  ["firmware_stage", "download"],
  ["firmware_upgrade", "install"],
])("%s verifies a single package file request without retrying maintenance", async (name, verb) => {
  const t = tool(name);
  const file = "usb1/update.txt";
  const submit = (options = {}) =>
    t.handler(
      z.object(t.inputSchema!).parse({
        confirm: true,
        capture_health: false,
        file,
        confirm_file: file,
        ignore_missing: "unset",
        ...options,
      }) as never,
      ctx,
    );
  for (const options of [
    { file: undefined },
    { confirm_file: "other" },
    { append: true },
    { as_value: true },
    { once: false },
    { duration: "1s" },
    { interval: "1s" },
  ])
    expect(await submit({ ...options, channel: "testing", upgrade_routerboard: true })).toMatch(
      /^Error/,
    );
  if (verb === "install")
    expect(await submit({ schedule_time: "23:00:00" })).toContain("Scheduled");
  expect(command).not.toHaveBeenCalled();
  const original = command.getMockImplementation()!;
  const prefix = `/system package update ${verb}`;
  let preflight = "false";
  let receipt = "saved:72";
  let sample = "180";
  command.mockImplementation(async (c, context) => {
    if (c.startsWith("/console inspect"))
      return `self ${verb} cmd\nchild file arg\nchild append arg\nchild once arg\nchild proplist arg`;
    if (c.startsWith(":put") && c.includes("/file find")) return preflight;
    if (c.includes(prefix)) return receipt;
    if (c.includes("/file read")) return sample;
    return original(c, context);
  });
  expect(await submit({ freeze_frame_interval: "200ms" })).toContain("unavailable");
  expect(await submit({ channel: "testing", upgrade_routerboard: true })).toContain("directory");
  expect(
    command.mock.calls.some(
      ([c]) => c.includes("update set") || c.includes("routerboard upgrade") || c.includes(prefix),
    ),
  ).toBe(false);
  preflight = "true";
  const result = await submit({
    append: true,
    confirm_file: `${file} append`,
    proplist: ["channel"],
  });
  expect(result).toContain("Appended one sample to usb1/update.txt (108 new bytes)");
  expect(result).toContain("firmware_status");
  expect(command.mock.calls.at(-2)?.[0]).toContain(
    `${prefix} !ignore-missing once proplist=channel,status file=usb1/update.txt append`,
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain("offset=72");
  expect(command.mock.calls.at(-1)?.[0]).toContain("status:[ ]*(ERROR");
  receipt = "saved:0";
  sample = "failed";
  expect(await submit()).toContain("reported a package update failure");
  receipt = "guard";
  expect(await submit()).toContain("Nothing written");
  receipt = "";
  expect(await submit()).toMatch(/^Error: .*firmware_status/);
  expect(command.mock.calls.filter(([c]) => c.includes(prefix))).toHaveLength(4);
});

test("firmware scheduling cannot fall through to immediate install or overwrite another window", async () => {
  const t = tool("firmware_upgrade");
  const schema = z.object(t.inputSchema!);
  const run = (opts: Record<string, unknown>) =>
    t.handler(schema.parse({ confirm: true, capture_health: false, ...opts }) as never, ctx);
  for (const args of [
    { schedule_time: "24:00:00" },
    { schedule_time: "" },
    { schedule_date: "2026-02-29" },
  ])
    expect(() => run(args)).toThrow();
  expect(await run({ schedule_date: "2026-12-24" })).toContain("requires schedule_time");
  const schedule_time = "01:30:00";
  expect(await run({ schedule_time, as_value: true })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  expect(await run({ schedule_time, schedule_date: "oct/24/2026" })).toContain("future");
  command.mockResolvedValueOnce(available).mockResolvedValueOnce("1");
  expect(await run({ schedule_time })).toContain("free upgrade schedule name");
  expect(
    command.mock.calls.some(
      ([c]) =>
        c.includes("scheduler add") ||
        c.includes("update install") ||
        c.includes("scheduler remove"),
    ),
  ).toBe(false);
  expect(await run({ schedule_time })).toContain("2026-10-25 01:30:00");
  expect(command.mock.calls.at(-1)?.[0]).toContain("start-date=2026-10-25");
  const previous = command.getMockImplementation()!;
  command.mockImplementation(async (c, context) =>
    c.includes("scheduler add") ? "mismatch" : previous(c, context),
  );
  expect(await run({ schedule_time, schedule_date: "2028-12-30" })).toContain("Failed to schedule");
});

test("incomplete download and lost installation replies cannot confirm a reboot", async () => {
  const t = tool("firmware_upgrade");
  const run = () => t.handler({ confirm: true, capture_health: false }, ctx);
  for (const status of ["downloading 1%", "interrupted", "not enough disk space", "unknown", ""]) {
    command.mockResolvedValueOnce(available.replace("New version is available", status));
    expect(await run()).toContain("No verified update");
  }
  command.mockResolvedValueOnce(available).mockRejectedValueOnce(new Error("SSH closed"));
  expect(await run()).toContain("outcome unknown");
  expect(command.mock.calls.filter(([c]) => c.includes("update install"))).toHaveLength(1);
});

test("post-upgrade status compares versions and reports pending RouterBOARD firmware", async () => {
  const result = await tool("firmware_status").handler(
    { post_check: true, pre_snapshot_version: "7.19" },
    ctx,
  );
  expect(result).toContain("POST-UPGRADE HEALTH SNAPSHOT");
  expect(result).toContain("Version upgraded: 7.19 → 7.20");
  expect(result).toContain("RouterBOARD firmware upgrade available");
  expect(command.mock.calls.map(([text]) => text)).toContain(
    '/system scheduler print detail where name="mcp-firmware-upgrade"',
  );
});
test("staging rejects drift between a fresh result and the last read before download", async () => {
  for (const drift of [
    available.replace("stable", "testing"),
    available.replace("7.21", "7.22"),
    available.replace("7.20", "7.19"),
  ]) {
    command.mockResolvedValueOnce(available).mockResolvedValueOnce(drift);
    expect(await tool("firmware_stage").handler({}, ctx)).toContain("Channel or version changed");
  }
  expect(command.mock.calls.some(([text]) => text.includes(" download"))).toBe(false);
});

test.each([
  "status: ERROR: could not resolve dns name",
  "",
  "installed-version: 7.20",
  available.split("status:")[0]!,
])("incomplete or failed result %s takes precedence over cached release data", async (raw) => {
  const previous = command.getMockImplementation()!;
  command.mockImplementation(async (text, c) =>
    text.endsWith("check-for-updates once") ? raw : previous(text, c),
  );
  for (const fleet of [false, true])
    expect(await tool("firmware_check").handler({ fleet }, ctx)).toContain(
      "No verified update result",
    );
  expect(await tool("firmware_stage").handler({}, ctx)).toContain("No packages requested");
  expect(command.mock.calls.every(([c]) => c.endsWith("check-for-updates once"))).toBe(true);
});

test("incomplete checks never advertise current firmware or install cached results", async () => {
  for (const raw of [
    "installed-version: 7.20\nstatus: finding out latest version...",
    available.replace("New version is available", "ERROR: could not resolve dns name"),
  ]) {
    command.mockImplementation(async (text) =>
      text === "/system package update print" ? raw : "",
    );
    expect(await tool("firmware_check").handler({ fleet: true }, ctx)).toContain(
      "No verified update result",
    );
    expect(await tool("firmware_stage").handler({}, ctx)).toContain("No verified update result");
    expect(await tool("firmware_upgrade").handler({ confirm: true }, ctx)).toContain(
      "No verified update result",
    );
  }
  expect(command.mock.calls.some(([text]) => /update (download|install)/.test(text))).toBe(false);
});

test("incomplete or missing firmware inventories do not fabricate versions", async () => {
  for (const value of ["", "0 comment=unknown"]) {
    command.mockResolvedValue(value);
    const result = await tool("firmware_check").handler({ fleet: true }, ctx);
    expect(result).toContain("lab");
    expect(result).not.toContain("undefined");
    expect(await tool("firmware_status").handler({ post_check: false }, ctx)).not.toContain(
      "POST-UPGRADE HEALTH",
    );
  }
});
test("the scheduler can reject an upgrade and RouterBOOT warnings remain visible", async () => {
  const previous = command.getMockImplementation()!;
  command.mockImplementation(async (text, context) =>
    text.includes("scheduler add") || text.includes("routerboard upgrade")
      ? "failure: denied"
      : previous(text, context),
  );
  const upgrade = tool("firmware_upgrade");
  expect(await upgrade.handler({ confirm: true, schedule_time: "01:00:00" }, ctx)).toContain(
    "Failed to schedule",
  );
  expect(
    await upgrade.handler(
      { confirm: true, schedule_time: undefined, upgrade_routerboard: true },
      ctx,
    ),
  ).toContain("upgrade warning");
  expect(await upgrade.handler({ confirm: true, upgrade_routerboard: false }, ctx)).toContain(
    "UPGRADE INITIATED",
  );
  expect(await tool("firmware_status").handler({ post_check: true }, ctx)).toContain(
    "POST-UPGRADE HEALTH",
  );
});

test("a rejected install never reports an initiated reboot", async () => {
  const respond = command.getMockImplementation()!;
  command.mockImplementation(async (text, context) =>
    text === "/system package update install"
      ? "status: ERROR: missing package"
      : respond(text, context),
  );
  expect(
    await tool("firmware_upgrade").handler({ confirm: true, capture_health: false }, ctx),
  ).toContain("rejected the package installation");
});

test("a progress row is polled without triggering a second channel check", async () => {
  command.mockResolvedValueOnce("status: finding out latest version...");
  expect(await tool("firmware_stage").handler({}, ctx)).toContain("download was not confirmed");
  expect(command.mock.calls.filter(([cmd]) => cmd.endsWith("check-for-updates once"))).toHaveLength(
    1,
  );
  expect(command.mock.calls[1]?.[0]).toBe("/system package update print");
});
