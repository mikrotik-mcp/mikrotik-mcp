import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { systemTools } from "../src/tools/system";

const execute = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: execute }));
const ctx: ToolContext = { device: "offline", info: vi.fn(), error: vi.fn() };

function call(name: string, args: Record<string, unknown> = {}) {
  const tool = systemTools.find((entry) => entry.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return tool.handler(args as never, ctx);
}

beforeEach(() => {
  vi.clearAllMocks();
  execute.mockResolvedValue("name=offline");
});

test.each([
  ["get_system_identity", "/system identity print", "No system identity found."],
  ["get_system_resources", "/system resource print", "No system resources found."],
  ["get_system_health", "/system health print", "No system health sensors available"],
  ["get_routerboard", "/system routerboard print", "No RouterBOARD information found."],
  ["get_system_clock", "/system clock print", "No system clock information found."],
  ["get_ntp_client", "/system ntp client print", "No NTP client information found."],
  ["get_installed_packages", "/system package print", "No installed packages found."],
  [
    "check_for_updates",
    "/system package update check-for-updates once",
    "No update information returned.",
  ],
  ["get_system_history", "/system history print", "No system history found."],
] as const)("%s reports data and empty output", async (name, command, empty) => {
  expect(await call(name)).toContain("name=offline");
  expect(execute).toHaveBeenLastCalledWith(command, ctx);
  execute.mockResolvedValueOnce("  ");
  expect(await call(name)).toContain(empty);
});

test.each([
  [
    "set_system_identity",
    { name: "Office Router" },
    "/system identity set",
    "/system identity get",
    "system identity",
  ],
  [
    "set_system_clock",
    { time_zone_autodetect: false },
    "/system clock set",
    "/system clock print",
    "system clock",
  ],
  [
    "set_ntp_client",
    { enabled: false, servers: "time.example", mode: "unicast", vrf: "main" },
    "/system ntp client set",
    "/system ntp client print",
    "NTP client",
  ],
] as const)(
  "%s writes then verifies, but skips verification on failure",
  async (name, args, prefix, read, label) => {
    if (name === "set_system_identity")
      execute.mockResolvedValueOnce("").mockResolvedValueOnce("true");
    if (name === "set_system_clock")
      execute.mockResolvedValueOnce("").mockResolvedValueOnce("time-zone-autodetect: no");
    if (name === "set_ntp_client")
      execute
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("found\nv=false\nv=time.example\nv=unicast\nv=main");
    expect(((await call(name, args)) as string).toLowerCase()).toContain(
      `${label.toLowerCase()} updated successfully`,
    );
    expect(String(execute.mock.calls[0]?.[0])).toContain(prefix);
    expect(execute.mock.calls.at(-1)?.[0]).toContain(read);
    execute.mockClear();
    execute.mockResolvedValueOnce("failure: denied");
    expect(await call(name, args)).toContain(`Failed to set ${label}`);
    expect(execute).toHaveBeenCalledTimes(1);
  },
);

test("clock with no settings is a no-op; false autodetect is an explicit setting", async () => {
  expect(await call("set_system_clock")).toBe("No clock settings specified.");
  expect(execute).not.toHaveBeenCalled();
  await call("set_system_clock", { time_zone_autodetect: false });
  expect(execute.mock.calls[0]?.[0]).toContain("time-zone-autodetect=no");
});

test.each([
  ["reboot_system", "/system reboot", "Reboot"],
  ["shutdown_system", "/system shutdown", "Shutdown"],
] as const)(
  "%s requires confirmation before sending its lifecycle command",
  async (name, command, label) => {
    expect(await call(name, { confirm: false })).toContain(`${label} not confirmed`);
    expect(execute).not.toHaveBeenCalled();
    expect(await call(name, { confirm: true })).toContain(`${label} command sent`);
    expect(execute).toHaveBeenCalledExactlyOnceWith(command, ctx);
  },
);

test("lifecycle and NTP schemas reject invalid inputs", () => {
  const schema = (name: string) =>
    z.object(systemTools.find((tool) => tool.name === name)!.inputSchema);
  expect(schema("reboot_system").safeParse({ confirm: "true" }).success).toBe(false);
  expect(schema("set_ntp_client").safeParse({ mode: "invalid" }).success).toBe(false);
});

const clock = z.object(systemTools.find((t) => t.name === "set_system_clock")!.inputSchema!);

test.each(["2027-02-29", "feb/30/2028", "2038-01-20", "1969-12-31", "2026-03-10 02:00:00"])(
  "clock rejects %s without calendar rollover",
  (date) => {
    expect(clock.safeParse({ date }).success).toBe(false);
  },
);
test.each(["99:00:00", "24:00:00", "23:60", "12:12:60", "1d", "86400"])(
  "clock rejects time rollover %s",
  (time) => {
    expect(clock.safeParse({ time }).success).toBe(false);
  },
);
test.each(["13:42", "01:02:03", "1:2:3", "10:15:20.55", "10"])(
  "clock accepts RouterOS local time %s",
  (time) => {
    expect(clock.safeParse({ date: "2028-2-29", time }).success).toBe(true);
  },
);

test("clock changes zone, date and time separately and checks the local result", async () => {
  execute
    .mockResolvedValueOnce("2026-12-07 12:09:26")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(
      "time: 13:45:01\r\ndate: 2028-02-29\r\ntime-zone-name: Europe/Riga\r\ntime-zone-autodetect: no",
    );
  expect(
    await call("set_system_clock", {
      date: "feb/29/2028",
      time: "13:45:00",
      time_zone_name: "Europe/Riga",
      time_zone_autodetect: false,
    }),
  ).toContain("updated successfully");
  expect(execute.mock.calls.map(([c]) => c)).toEqual([
    ":put [/system resource get build-time]",
    "/system clock set time-zone-name=Europe/Riga time-zone-autodetect=no",
    "/system clock set date=feb/29/2028",
    "/system clock set time=13:45:00",
    "/system clock print",
  ]);
});

test("an older date or unreadable build stops before any clock write", async () => {
  for (const build of ["dec/07/2026 12:09:26", "failure: denied"]) {
    execute.mockResolvedValueOnce(build);
    expect(
      await call("set_system_clock", { date: "jun/19/2026", time_zone_autodetect: false }),
    ).toContain("Error:");
  }
  expect(execute.mock.calls.every(([c]) => c === ":put [/system resource get build-time]")).toBe(
    true,
  );
});

test("clock does not claim success on ignored writes or continue after a partial change", async () => {
  execute
    .mockResolvedValueOnce("2026-12-07 12:09:26")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("date: 2026-12-29");
  expect(await call("set_system_clock", { date: "2038-01-19" })).toContain(
    "Failed to set system clock",
  );
  execute.mockClear();
  execute
    .mockResolvedValueOnce("2026-12-07 12:09:26")
    .mockResolvedValueOnce("")
    .mockRejectedValueOnce(new Error("lost"));
  expect(
    await call("set_system_clock", {
      date: "2027-01-02",
      time: "13:42",
      time_zone_autodetect: false,
    }),
  ).toContain("partial");
  expect(execute.mock.calls.at(-1)?.[0]).toBe("/system clock set date=2027-01-02");
  execute.mockResolvedValueOnce("").mockResolvedValueOnce("time: 15:45:00");
  expect(await call("set_system_clock", { time: "13:45:00" })).toContain(
    "Failed to set system clock",
  );
});

test("scoped history exposes attribution, never raw commands or assumed identity", async () => {
  const change = {
    action: "system identity changed",
    time: "2026-12-29 10:28:06",
    has_undo: true,
    has_redo: false,
  };
  execute.mockResolvedValueOnce(
    JSON.stringify([
      {
        ...change,
        by: "admin",
        target: "identity",
        owner: "ops",
        undo: "private",
        redo: "private",
      },
      { ...change, by: "", scheduler: "nightly", trace: "private", source: "private" },
    ]),
  );
  const result = await call("get_system_history", {
    limit: 2,
    since: change.time,
    until: change.time,
    action_filter: change.action,
  });
  expect(JSON.parse(result as string)).toEqual([
    {
      ...change,
      by: "admin",
      target: "identity",
      owner: "ops",
      policy: "unavailable",
      scheduler: "unavailable",
    },
    {
      ...change,
      by: "unavailable",
      target: "unavailable",
      owner: "unavailable",
      policy: "unavailable",
      scheduler: "nightly",
    },
  ]);
  const cmd = execute.mock.lastCall?.[0];
  expect(cmd).toContain(
    ':pick [/system history print as-value where action="system identity changed" and time>="2026-12-29 10:28:06" and time<="2026-12-29 10:28:06"] 0 2',
  );
  expect(cmd).toContain('"scheduler:"');
  expect(cmd).toContain('[:len ($r->"undo")]');
  expect(cmd).not.toMatch(/:put \$r|\/undo|\/redo/);
});
test("history bounds and malformed responses fail closed", async () => {
  for (const args of [{ limit: 101 }, { limit: 0 }, { since: "2026-02-30 00:00:00" }])
    await expect(call("get_system_history", args)).rejects.toThrow();
  expect(
    await call("get_system_history", {
      since: "2026-12-29 12:00:00",
      until: "2026-12-29 11:00:00",
    }),
  ).toContain("Error:");
  expect(execute).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce("[]").mockResolvedValueOnce("undo=private");
  expect(await call("get_system_history", { action_filter: "missing" })).toContain(
    "No system history",
  );
  expect(await call("get_system_history", { detail: true })).not.toContain("private");
});
