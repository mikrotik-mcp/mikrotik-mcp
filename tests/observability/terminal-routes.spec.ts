/**
 * Dashboard terminal: who may use it, how a command is classified, how the
 * router's inspect replies are parsed, and what the run route streams.
 * No router: the device choke point is mocked.
 */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { shellLineView } from "../../ui/observability/pages/terminal/terminal-xterm";
import { DeviceConnectionError } from "../../src/core/device-connection-error";
import {
  classifyCommand,
  createTerminalRoutes,
  parseCompletions,
  parseFoundTools,
  parseHighlight,
  parseSyntaxHelp,
  rankCommands,
  runDueSchedules,
  stopTerminalScheduler,
  terminalAccess,
} from "../../src/observability/terminal-routes";

vi.mock("bun:sqlite", () => import("../_stubs/sqlite"));

const state = vi.hoisted(() => ({
  readOnly: false,
  run: vi.fn(),
  capture: vi.fn(),
  safe: {
    isActive: false,
    enable: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
  },
  history: [] as Record<string, unknown>[],
}));
vi.mock("../../src/core/connector", async (original) => ({
  ...(await original<typeof import("../../src/core/connector")>()),
  executeMikrotikCommand: state.run,
}));
vi.mock("../../src/tools/tool-gateway", () => ({
  toolGatewayTools: [{ name: "find_tools", handler: async () => "" }],
}));
vi.mock("../../src/ssh/safe-mode", () => ({
  getSafeModeManager: () => state.safe,
}));
vi.mock("../../src/tools/config-snapshot", () => ({
  configSnapshotTools: [
    {
      name: "capture_config_snapshot",
      inputSchema: {},
      handler: (...a: unknown[]) => state.capture(...a),
    },
    { name: "diff_config_snapshots", inputSchema: {}, handler: async () => "CONFIG DIFF\n+added" },
  ],
}));
vi.mock("../../src/core/runtime", () => ({
  getConfig: () => ({ readOnly: state.readOnly }),
  onConfigChanged: vi.fn(),
  resolveDeviceName: (name?: string) => name ?? "lab",
}));

const routes = (denied: string | null = null) =>
  createTerminalRoutes({
    denied: () => denied,
    store: async () =>
      ({
        addHistory: (entry: Record<string, unknown>) => state.history.push(entry),
      }) as never,
  });
const call = (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
  const url = new URL(`http://127.0.0.1:9090${path}`);
  return routes()(
    new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) }),
    url,
  );
};
const lines = async (res: Response | null) =>
  (await res!.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

beforeEach(() => {
  state.readOnly = false;
  state.run.mockReset();
  state.capture.mockReset();
  state.history = [];
});

describe("terminal access", () => {
  it("is on without a token, and the setting turns it off", () => {
    expect(terminalAccess({})).toBeNull();
    expect(terminalAccess(undefined)).toBeNull();
    expect(terminalAccess({ terminal: true })).toBeNull();
    expect(terminalAccess({ terminal: false })).toMatch(/turned off/);
  });

  it("answers 403 on every route but state when denied", async () => {
    const denied = routes("locked");
    const at = (path: string) => new URL(`http://127.0.0.1:9090${path}`);
    const stateRes = await denied(
      new Request(at("/api/terminal/state")),
      at("/api/terminal/state"),
    );
    expect(await stateRes!.json()).toMatchObject({ enabled: false, reason: "locked" });
    const run = at("/api/terminal/run");
    const res = await denied(
      new Request(run, { method: "POST", body: '{"command":"/log print"}' }),
      run,
    );
    expect(res!.status).toBe(403);
    expect(state.run).not.toHaveBeenCalled();
  });
});

describe("command classification", () => {
  it("treats prints, exports and diagnostics as reads", () => {
    for (const command of [
      "/ip address print",
      "ip address print detail where disabled=no",
      "/export",
      "/ping 1.1.1.1 count=3",
      "/tool traceroute 1.1.1.1",
      ":put hello",
    ])
      expect(classifyCommand(command), command).toBe("READ");
  });
  it("treats everything else as a write, and removals as destructive", () => {
    expect(classifyCommand("/ip address add address=10.0.0.1/24 interface=ether1")).toBe("WRITE");
    expect(classifyCommand(":put [/system reset-configuration]")).toBe("DESTRUCTIVE");
    expect(classifyCommand("/ip firewall filter remove [find]")).toBe("DESTRUCTIVE");
    expect(classifyCommand("/system reboot")).toBe("DESTRUCTIVE");
    expect(classifyCommand("/ip address print; /system reboot")).toBe("DESTRUCTIVE");
  });
});

describe("router inspect replies", () => {
  it("reads one token class per input byte", () => {
    expect(parseHighlight("highlight=dir;dir;none;obj-inactive;type=highlight\r\n")).toEqual([
      "dir",
      "dir",
      "none",
      "obj-inactive",
    ]);
    expect(parseHighlight("")).toEqual([]);
  });
  it("keeps BGP suggestions even when the text table would omit SHOW", async () => {
    const item = { completion: "local.role", style: "arg", offset: 28, preference: 96, show: true };
    state.run.mockResolvedValueOnce(
      JSON.stringify([
        { ...item, show: false },
        { ...item, preference: 90, completion: "afi" },
        item,
      ]),
    );
    const response = await call("/api/terminal/complete", {
      input: "/routing/bgp/connection/add ",
    });
    expect(await response!.json()).toEqual({
      completions: [
        { completion: "local.role", offset: 28, style: "arg" },
        { completion: "afi", offset: 28, style: "arg" },
      ],
    });
    expect(state.run.mock.calls[0]?.[0]).toContain(
      '/console/inspect request=completion input="/routing/bgp/connection/add " as-value proplist=completion,style,offset,preference,show',
    );
    expect(parseCompletions(JSON.stringify(item))).toHaveLength(1);
    expect(parseCompletions("null")).toEqual([]);
    expect(parseCompletions('[{"completion":')).toEqual([]);
    expect(
      parseCompletions(
        JSON.stringify([
          { ...item, show: "false" },
          { ...item, offset: -1 },
        ]),
      ),
    ).toEqual([]);
  });
  it("retains text completion on devices without serialize", async () => {
    state.run
      .mockResolvedValueOnce("bad command name serialize")
      .mockResolvedValueOnce("completion address dir 4 96 yes");
    const response = await call("/api/terminal/complete", { input: "/ip/addr" });
    expect(await response!.json()).toEqual({
      completions: [{ completion: "address", style: "dir", offset: 4 }],
    });
    expect(state.run.mock.calls[1]?.[0]).toBe("/console/inspect request=completion input=/ip/addr");
  });
  it("keeps shown completions, best first, with their offset", () => {
    const print = [
      "Columns: TYPE, COMPLETION, STYLE, OFFSET, PREFERENCE, SHOW",
      "TYPE        COMPLETION  STYLE        OFFSET  PREFERENCE  SHOW",
      "completion  /           dir               8  95          yes ",
      "completion  address     dir               4  96          yes ",
      "completion              none              8  -1          no  ",
      "completion  ;           syntax-meta       8  40          no  ",
    ].join("\r\n");
    expect(parseCompletions(print)).toEqual([
      { completion: "address", style: "dir", offset: 4 },
      { completion: "/", style: "dir", offset: 8 },
    ]);
  });
});

describe("shared view", () => {
  it("shows one router's commands from the moment of sharing, oldest first", async () => {
    const before = Date.now() - 60_000;
    const entries = [
      { id: 3, ts: Date.now() + 2000, device: "lab", command: "/log print" },
      { id: 2, ts: Date.now() + 1000, device: "lab", command: "/ip address print" },
      { id: 1, ts: before, device: "lab", command: "/old print" },
    ];
    const route = createTerminalRoutes({
      denied: () => null,
      store: async () => ({ listHistory: () => entries }) as never,
    });
    stopTerminalScheduler();
    const at = (path: string) => new URL(`http://127.0.0.1:9090${path}`);
    const made = await route(
      new Request(at("/api/terminal/share"), { method: "POST", body: '{"device":"lab"}' }),
      at("/api/terminal/share"),
    );
    const { id } = (await made!.json()) as { id: string };
    const view = await route(
      new Request(at(`/api/terminal/shared?id=${id}`)),
      at(`/api/terminal/shared?id=${id}`),
    );
    const body = (await view!.json()) as { device: string; entries: { command: string }[] };
    expect(body.device).toBe("lab");
    expect(body.entries.map((entry) => entry.command)).toEqual(["/ip address print", "/log print"]);
    const missing = await route(
      new Request(at("/api/terminal/shared?id=nope")),
      at("/api/terminal/shared?id=nope"),
    );
    expect(missing!.status).toBe(404);
  });
});

describe("scheduled commands", () => {
  const memory = () => {
    const rows: Record<string, unknown>[] = [];
    const marks: Record<string, unknown>[] = [];
    return {
      rows,
      marks,
      store: {
        listSchedules: () => rows,
        addSchedule: (item: Record<string, unknown>) => rows.push({ id: rows.length + 1, ...item }),
        deleteSchedule: () => 1,
        addHistory: (entry: Record<string, unknown>) => state.history.push(entry),
        markScheduleRun: (id: number, run: Record<string, unknown>) => marks.push({ id, ...run }),
      },
    };
  };
  const post = async (store: unknown, body: unknown) => {
    const url = new URL("http://127.0.0.1:9090/api/terminal/schedules");
    const route = createTerminalRoutes({ denied: () => null, store: async () => store as never });
    stopTerminalScheduler();
    return route(new Request(url, { method: "POST", body: JSON.stringify(body) }), url);
  };

  it("accepts a read, and refuses a change or a repeat under a minute", async () => {
    const m = memory();
    expect((await post(m.store, { device: "lab", command: "/system reboot" }))!.status).toBe(400);
    expect(
      (await post(m.store, { device: "lab", command: "/log print", everyMs: 5000 }))!.status,
    ).toBe(400);
    expect(m.rows).toHaveLength(0);
    const ok = await post(m.store, { device: "lab", command: "/log print", everyMs: 60_000 });
    expect(ok!.status).toBe(200);
    expect(m.rows[0]).toMatchObject({ device: "lab", command: "/log print", everyMs: 60_000 });
  });

  it("records router refusals and unavailable transports for one shot schedules", async () => {
    const m = memory();
    const command = "/log print";
    for (const at of [Date.now() + 1000, undefined, 0])
      expect((await post(m.store, { command, at }))?.status).toBe(200);
    state.run
      .mockResolvedValueOnce("failure: refused")
      .mockRejectedValueOnce("offline")
      .mockRejectedValueOnce(new Error("lost"));
    expect(await runDueSchedules(m.store as never, Date.now() + 5000)).toBe(3);
    expect(m.marks.every((mark) => mark.ok === false)).toBe(true);
    m.rows.length = 50;
    expect((await post(m.store, { command }))?.status).toBe(400);
  });
  it("runs what is due, saves it, and sets the next run", async () => {
    const m = memory();
    m.rows.push(
      { id: 1, device: "lab", command: "/log print", everyMs: 60_000, nextRun: 1000 },
      { id: 2, device: "lab", command: "/ip address print", everyMs: 0, nextRun: 1000 },
      { id: 3, device: "lab", command: "/log print", everyMs: 0, nextRun: 9_999_999 },
      { id: 4, device: "lab", command: "/system reboot", everyMs: 0, nextRun: 1000 },
    );
    state.run.mockResolvedValue("line 1\nline 2");
    expect(await runDueSchedules(m.store as never, 5000)).toBe(3);
    expect(m.marks).toEqual([
      expect.objectContaining({ id: 1, ok: true, next: 65_000, note: "2 lines" }),
      expect.objectContaining({ id: 2, ok: true, next: null }),
      // A stored change is never run, whatever put it there.
      expect.objectContaining({ id: 4, ok: false, note: "Only reads may be scheduled." }),
    ]);
    expect(state.run).toHaveBeenCalledTimes(2);
    expect(state.history).toHaveLength(3);
  });
});

describe("suggestions", () => {
  it("ranks known commands by the words of the question, each command once", () => {
    const known = [
      "/ip firewall filter print",
      "/ip address print",
      "/ip firewall filter print",
      "/log print",
    ];
    expect(rankCommands("show firewall filter rules", known)).toEqual([
      "/ip firewall filter print",
    ]);
    expect(rankCommands("ip print", known)).toEqual([
      "/ip firewall filter print",
      "/ip address print",
      "/log print",
    ]);
    expect(rankCommands("a ?", known)).toEqual([]);
  });
  it("reads tool names and titles from a find_tools answer", () => {
    const answer =
      'Found 2 tools for "nat":\n\n1. create_nat_rule  [Firewall NAT]\n   Create NAT Rule — adds a rule · params: chain\n   Run: …\n\n' +
      "2. list_nat_rules  [Firewall NAT]\n   List NAT Rules — lists them · params: none\n   Run: …";
    expect(parseFoundTools(answer)).toEqual([
      { name: "create_nat_rule", title: "Create NAT Rule" },
      { name: "list_nat_rules", title: "List NAT Rules" },
    ]);
  });
});

describe("router syntax help", () => {
  it("reads each explanation, keeps a semicolon inside a text, drops empty records", () => {
    const reply =
      "nested=0;nonorm=true;symbol=;symbol-type=collection;text=;type=syntax;" +
      "nested=1;nonorm=false;symbol=address;symbol-type=explanation;text=Local IP address;type=syntax;" +
      "nested=1;nonorm=false;symbol=;symbol-type=definition;text=ether1 | lo | ...;type=syntax;" +
      "nested=2;nonorm=false;symbol=wg-rw;symbol-type=explanation;text=WG server; phones;type=syntax\r\n";
    expect(parseSyntaxHelp(reply)).toEqual([
      { symbol: "address", text: "Local IP address", nested: 1 },
      { symbol: "", text: "ether1 | lo | ...", nested: 1 },
      { symbol: "wg-rw", text: "WG server; phones", nested: 2 },
    ]);
    expect(parseSyntaxHelp("")).toEqual([]);
  });
});

describe("safe mode", () => {
  const act = async (action: string) =>
    (await call("/api/terminal/safe-mode", { device: "lab", action }))!;

  it("enables, commits and rolls back through the device's Safe Mode session", async () => {
    state.safe.enable.mockImplementation(async () => {
      state.safe.isActive = true;
      return "Safe mode enabled.";
    });
    state.safe.commit.mockResolvedValue({ ok: true, message: "Changes kept." });
    state.safe.rollback.mockResolvedValue("Rolled back.");
    expect(await (await act("enable")).json()).toEqual({
      ok: true,
      message: "Safe mode enabled.",
      active: true,
    });
    expect(await (await act("commit")).json()).toMatchObject({
      ok: true,
      message: "Changes kept.",
    });
    expect(await (await act("rollback")).json()).toMatchObject({ message: "Rolled back." });
    state.safe.isActive = false;
  });

  it("reports a failed enable or commit as not ok, and rejects other actions", async () => {
    state.safe.enable.mockResolvedValue("Error: could not open the session");
    state.safe.commit.mockResolvedValue({ ok: false, message: "Nothing was saved." });
    expect(await (await act("enable")).json()).toMatchObject({ ok: false });
    expect(await (await act("commit")).json()).toMatchObject({ ok: false });
    expect((await act("explode")).status).toBe(400);
    state.readOnly = true;
    expect((await act("enable")).status).toBe(403);
  });
});

describe("interactive shell shortcuts", () => {
  it("recognizes normal prompts and both task viewer widths", () => {
    expect(shellLineView("normal", "[admin@CHR] > ")).toBe("prompt");
    expect(shellLineView("normal", "[admin@CHR][2] /ip/firewall> ")).toBe("prompt");
    for (const footer of ["   B Back Q Close", "B Back Q Close PgUp/PgDown Scroll D Dump T Next"]) {
      expect(shellLineView("alternate", footer)).toBe("task");
      expect(shellLineView("normal", footer)).toBe("busy");
    }
  });
  it.each([
    "Password:",
    "[admin@CHR][1] <SAFE> ",
    "[admin@CHR] > /quit",
    "[admin@CHR] > /file print >",
  ])("ignores %s", (line) => {
    expect(shellLineView("normal", line)).toBe("busy");
  });
});

describe("run route", () => {
  it.each([
    "/task next",
    "/task/next",
    "/quit;",
    "/system/telnet 192.0.2.1",
    "/tool mac-telnet interface=none",
  ])("redirects %s to the owning session", async (command) => {
    const response = await call("/api/terminal/run", { device: "lab", command });
    if (!response) throw new Error("Missing terminal response");
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("interactive Shell");
    expect(state.run).not.toHaveBeenCalled();
  });

  it("streams output, then an end record, and saves the command", async () => {
    state.run.mockImplementation(async (_command, _ctx, opts) => {
      opts.onData("line 1\r\n");
      opts.onData("line 2\r\n");
      return "line 1\r\nline 2\r\n";
    });
    const out = await lines(
      await call("/api/terminal/run", { device: "lab", command: " /log print " }),
    );
    expect(out.map((m) => m.t)).toEqual(["start", "out", "out", "end"]);
    expect(out[0]).toMatchObject({ device: "lab", risk: "READ" });
    expect(out.at(-1)).toMatchObject({ ok: true, retryable: false });
    expect(state.run.mock.calls[0][0]).toBe("/log print");
    expect(state.history[0]).toMatchObject({ device: "lab", command: "/log print", ok: true });
  });

  it("reports a command RouterOS rejected as failed and not retryable", async () => {
    state.run.mockResolvedValue("syntax error (line 1 column 5)");
    const end = (await lines(await call("/api/terminal/run", { command: "/ip adress print" }))).at(
      -1,
    );
    expect(end).toMatchObject({ ok: false, retryable: false });
  });

  it("allows a retry only when the retry cannot repeat a change", async () => {
    const endOf = async (command: string) =>
      (await lines(await call("/api/terminal/run", { command }))).at(-1);
    // Never reached the router: any command may be sent again.
    state.run.mockRejectedValue(new DeviceConnectionError("lab", "connect failed"));
    expect(await endOf("/ip address add address=10.0.0.1/24 interface=ether1")).toMatchObject({
      ok: false,
      retryable: true,
    });
    // Lost after dispatch: a read may repeat, a write may already have run.
    state.run.mockRejectedValue(new Error("SSH connection closed before command completion."));
    expect(await endOf("/ip address print")).toMatchObject({ retryable: true });
    expect(await endOf("/ip address add address=10.0.0.1/24 interface=ether1")).toMatchObject({
      retryable: false,
    });
  });

  it("takes a snapshot before a change when asked, and never before a read", async () => {
    state.run.mockResolvedValue("");
    state.capture.mockResolvedValue("captured");
    const write = "/ip address add address=10.0.0.1/24 interface=ether1";
    const end = (
      await lines(await call("/api/terminal/run", { command: write, snapshot: true }))
    ).at(-1);
    expect(end).toMatchObject({ ok: true, snapshot: true });
    expect(state.capture).toHaveBeenCalledOnce();
    await lines(await call("/api/terminal/run", { command: "/log print", snapshot: true }));
    await lines(await call("/api/terminal/run", { command: write }));
    expect(state.capture).toHaveBeenCalledOnce();
  });

  it("does not run the change when the snapshot fails", async () => {
    state.capture.mockRejectedValue(new Error("disk full"));
    const end = (
      await lines(await call("/api/terminal/run", { command: "/system reboot", snapshot: true }))
    ).at(-1);
    expect(end).toMatchObject({ ok: false, retryable: false, snapshot: false });
    expect(end.error).toMatch(/NOT run.*disk full/);
    expect(state.run).not.toHaveBeenCalled();
  });

  it("reports what changed since the newest snapshot", async () => {
    const res = await call("/api/terminal/changes", { device: "lab" });
    expect(await res!.json()).toEqual({ text: "CONFIG DIFF\n+added" });
  });

  it("refuses writes on a read-only server and rejects cross-origin requests", async () => {
    state.readOnly = true;
    expect((await call("/api/terminal/run", { command: "/system reboot" }))!.status).toBe(403);
    expect((await call("/api/terminal/run", { command: "/log print" }))!.status).toBe(200);
    state.readOnly = false;
    const url = new URL("http://127.0.0.1:9090/api/terminal/run");
    const foreign = await routes()(
      new Request(url, {
        method: "POST",
        headers: { origin: "https://evil.example" },
        body: '{"command":"/log print"}',
      }),
      url,
    );
    expect(foreign!.status).toBe(403);
  });
});

describe("terminal persistence", () => {
  async function fixture() {
    const { openTerminalStore } = await import("../../src/observability/terminal-store");
    const store = await openTerminalStore(":memory:");
    stopTerminalScheduler();
    const route = createTerminalRoutes({ denied: () => null, store: async () => store });
    const send = async (path: string, body?: object, method = body ? "POST" : "GET") => {
      const url = new URL(`http://localhost/api/terminal/${path}`);
      const response = await route(new Request(url, { method, body: JSON.stringify(body) }), url);
      expect(response!.status).toBe(200);
      return response!.json();
    };
    return { store, send };
  }
  it("filters history and preserves a favorite when its label changes", async () => {
    const { store, send } = await fixture();
    try {
      const command = "/system clock print";
      const item = { command, device: "lab", output: "x".repeat(200001), ts: 1, ok: true, ms: 2.6 };
      const id = store.addHistory(item);
      store.addHistory({ ...item, device: "other", ok: false, error: "timeout" });
      expect(await send("history?device=lab&q=clock&limit=1")).toMatchObject({ entries: [{ id }] });
      expect((await send("history")).entries).toHaveLength(2);
      expect((await send("suggest")).tools).toEqual([]);
      const rows = store.listHistory({ device: "lab", q: "CLOCK" });
      expect(rows).toMatchObject([{ id, ms: 3, ok: true }]);
      expect(rows[0].output.length).toBe(200000);
      const { favorite } = await send("favorites", { command });
      await send("favorites", { command, label: "Clock" });
      expect(await send("favorites")).toMatchObject({
        favorites: [{ id: favorite.id, label: "Clock" }],
      });
      expect(await send("suggest?q=clock")).toMatchObject({ commands: [command] });
      expect(await send("favorites", { id: favorite.id }, "DELETE")).toEqual({ removed: 1 });
      expect(await send("history", { id }, "DELETE")).toEqual({ removed: 1 });
      expect(store.listHistory()).toMatchObject([{ device: "other", ok: false, error: "timeout" }]);
      expect(await send("history", { device: "other" }, "DELETE")).toEqual({ removed: 1 });
    } finally {
      stopTerminalScheduler();
      store.close();
    }
  });
  it("persists one-shot completion and removes the finished schedule", async () => {
    const { store, send } = await fixture();
    try {
      const { id } = await send("schedules", { device: "lab", command: "/system clock print" });
      store.markScheduleRun(id, { at: 123, ok: true, note: "done", next: null });
      expect(await send("schedules")).toMatchObject({
        schedules: [{ id, lastRun: 123, lastOk: true, lastNote: "done", nextRun: null }],
      });
      expect(await send("schedules", { id }, "DELETE")).toEqual({ removed: 1 });
      expect(store.listSchedules()).toEqual([]);
    } finally {
      stopTerminalScheduler();
      store.close();
    }
  });
});
vi.mock("../../src/observability/terminal-shell", async (orig) => ({
  ...(await orig<object>()),
  listRecordings: () => [{ id: "fixture" }],
  readRecording: (id: string) => (id === "fixture" ? "cast" : undefined),
  deleteRecording: (id: string) => id === "fixture",
  openShell: () => new Response("shell"),
}));
it("handles recordings, closed sessions and read-only shell access", async () => {
  const terminal = (path: string, data?: object, method?: string) =>
    call(`/api/terminal/${path}`, data, method);
  expect(await (await terminal("recordings"))?.json()).toEqual({ recordings: [{ id: "fixture" }] });
  expect(await (await terminal("recording?id=fixture"))?.text()).toBe("cast");
  expect((await terminal("recording"))?.status).toBe(404);
  expect(await (await terminal("recordings", { id: "fixture" }, "DELETE"))?.json()).toEqual({
    ok: true,
  });
  for (const action of ["input", "resize", "close"])
    expect(await (await terminal(`shell/${action}`, { id: "gone" }))?.json()).toEqual({
      ok: false,
    });
  expect(await (await terminal("shell/open", {}))?.text()).toBe("shell");
  expect(
    (await terminal("shell/grant", { id: "gone", command: "/quit", outputBytes: 0 }))?.status,
  ).toBe(409);
  state.readOnly = true;
  expect(
    (await terminal("shell/grant", { id: "gone", command: "/quit", outputBytes: 0 }))?.status,
  ).toBe(403);
  expect((await terminal("shell/open", {}))?.status).toBe(403);
});
it("probe sanitizes identity output, and console inspectors handle empty output", async () => {
  state.run
    .mockResolvedValue("")
    .mockResolvedValueOnce("router\nsecret")
    .mockRejectedValueOnce("down")
    .mockRejectedValueOnce(new Error("down"));
  const post = async (path: string, body: object = {}) =>
    (await call(`/api/terminal/${path}`, body))?.json();
  expect(await post("probe")).toMatchObject({ identity: "router", ok: true });
  for (let i = 0; i < 2; i++)
    expect(await post("probe")).toMatchObject({ ok: false, error: "down" });
  expect(await post("highlight")).toEqual({ tokens: [] });
  expect(await post("highlight", { input: "/ip" })).toEqual({ tokens: [] });
  expect(await post("complete")).toEqual({ completions: [] });
  expect(await post("syntax")).toEqual({ items: [] });
  for (const path of ["favorites", "schedules", "run"])
    expect((await call(`/api/terminal/${path}`, {}))?.status).toBe(400);
  for (const path of ["favorites", "schedules"])
    expect((await call(`/api/terminal/${path}`, {}, "DELETE"))?.status).toBe(400);
  expect((await call("/api/terminal/other", {}, "PUT"))?.status).toBe(405);
  const url = new URL("http://localhost/api/terminal/run");
  expect((await routes()(new Request(url, { method: "POST", body: "{" }), url))?.status).toBe(400);
});
it("expires stale shares and supports explicit release", async () => {
  const route = routes();
  const send = async (path: string, data: object) => {
    const url = new URL(`http://localhost/api/terminal/${path}`);
    return route(new Request(url, { method: "POST", body: JSON.stringify(data) }), url);
  };
  const first = await (await send("share", {}))?.json();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 90000000);
  try {
    const second = await (await send("share", {}))?.json();
    expect(await (await send("unshare", first))?.json()).toEqual({ ok: false });
    expect(await (await send("unshare", second))?.json()).toEqual({ ok: true });
  } finally {
    clock.mockRestore();
    stopTerminalScheduler();
  }
});
