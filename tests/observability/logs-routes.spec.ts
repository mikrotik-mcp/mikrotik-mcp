import { beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import { logsRoutes, parseLogSnapshot } from "../../src/observability/logs-routes";

const command = vi.hoisted(() => vi.fn());
vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: command }));
function configure(options: Record<string, unknown> = {}) {
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { east: {}, west: {}, off: { disabled: true } },
      defaultDevice: "east",
      readOnly: true,
      ...options,
    }),
  );
}
beforeEach(() => {
  configure();
  command.mockReset();
});
const get = (path: string, method = "GET") => {
  const url = new URL(`https://dashboard.invalid/api/logs${path}`);
  return logsRoutes(new Request(url, { method }), url);
};
const row = {
  ".id": "*5",
  time: "2026-12-13 16:30:11.123",
  topics: ["script", "warning"],
  message: 'message password="two words" token=sample',
};
const sample = JSON.stringify({ rows: [row], total: 315, offset: -18000 });

test("exposes only enabled and permitted routers, including under read-only access", async () => {
  configure({ access: { enabled: true, denyDevices: ["east"] } });
  expect(await (await get("/routers")).json()).toEqual({
    routers: ["west"],
    defaultRouter: "west",
  });
  for (const device of ["off", "east", "East", "missing", "__proto__", ""]) {
    expect((await get(`?device=${device}`)).status).toBe(403);
  }
  expect((await get("?device=west", "POST")).status).toBe(405);
  configure({ tools: { disabledModules: ["logs"] } });
  expect((await get("?device=west")).status).toBe(403);
  configure({ access: { enabled: true, denyTools: ["get_logs"] } });
  expect((await get("?device=west")).status).toBe(403);
  expect(command).not.toHaveBeenCalled();
});
test("selects a bounded tail, normalises router time and redacts free text", async () => {
  command.mockResolvedValueOnce(sample);
  const result = await get("?device=west&filter=ignored-input");
  expect(result.headers.get("cache-control")).toBe("no-store");
  const payload = await result.json();
  expect(payload.total).toBe(315);
  expect(payload.rows[0]).toMatchObject({
    id: "*5",
    timestamp: Date.parse("2026-12-13T21:30:11.123Z"),
    time: row.time,
    topics: row.topics,
  });
  expect(payload.rows[0].message).not.toMatch(/two words|sample/);
  const [text, ctx, opts] = command.mock.calls[0]!;
  expect(text).toContain("$n-200");
  expect(text).toContain("where .id in $page");
  expect(text).not.toMatch(/from=|ignored-input|follow/);
  expect(ctx).toMatchObject({ device: "west", risk: "READ" });
  expect(opts.signal).toBeDefined();
});
test("allows an empty buffer and handles a single topic and unknown date", () => {
  expect(parseLogSnapshot('{"total":0,"rows":[],"offset":0}').rows).toEqual([]);
  const data = parseLogSnapshot(
    JSON.stringify({
      total: 1,
      offset: 0,
      rows: [{ ...row, time: "09:30:10", topics: "script,info" }],
    }),
  );
  expect(data.rows[0]).toMatchObject({ timestamp: null, topics: ["script", "info"] });
});
test("does not return data if access changed during the read", async () => {
  command.mockImplementationOnce(() => {
    configure({ access: { enabled: true, denyDevices: ["west"] } });
    return sample;
  });
  expect((await get("?device=west")).status).toBe(403);
});
test("separates device failures from empty logs without exposing diagnostics", async () => {
  command
    .mockRejectedValueOnce(new Error("private message"))
    .mockResolvedValueOnce('{"rows":[{"message":"private message"');
  for (let i = 0; i < 2; i++) {
    const result = await get("?device=east");
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain("private message");
  }
});

test("uses a bounded ID cursor for earlier pages, never a caller-provided expression", async () => {
  for (const bad of ["", "0", "*1; /quit", "*1\n", "*x", "*12345678901234567"]) {
    expect((await get(`?device=east&before=${encodeURIComponent(bad)}`)).status).toBe(400);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(sample).mockResolvedValueOnce("expired");
  expect((await get("?device=east&before=*7A")).status).toBe(200);
  expect(command.mock.calls[0]?.[0]).toContain('[:find $ids [:toid "*7A"]]');
  expect((await get("?device=east&before=*1")).status).toBe(409);
});

function control(reader: string, paused: unknown, site = "same-origin") {
  const url = new URL("https://dashboard.invalid/api/logs/pause");
  return logsRoutes(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": site },
      body: JSON.stringify({ reader, paused }),
    }),
    url,
  );
}

test("pause cancels pending history, drops late results and blocks new reads until resumed", async () => {
  const reader = "a".repeat(32);
  const path = `?device=east&before=*5&reader=${reader}`;
  let finish!: (raw: string) => void;
  command.mockReturnValueOnce(
    new Promise<string>((resolve) => {
      finish = resolve;
    }),
  );
  const pending = get(path);
  const signal = command.mock.calls[0][2].signal;
  expect(signal.aborted).toBe(false);
  expect(await (await control(reader, true)).json()).toEqual({ paused: true });
  expect(signal.aborted).toBe(true);
  finish(sample);
  expect((await pending).status).toBe(409);
  expect((await get(path)).status).toBe(409);
  expect(command).toHaveBeenCalledOnce();
  expect(await (await control(reader, false)).json()).toEqual({ paused: false });
  command.mockResolvedValueOnce(sample);
  expect((await get(path)).status).toBe(200);
  expect(command).toHaveBeenCalledTimes(2);
});

test("pause controls reject invalid and cross-site requests without router access", async () => {
  const reader = "b".repeat(32);
  expect((await get("/pause")).status).toBe(405);
  expect((await control(reader, true, "cross-site")).status).toBe(403);
  expect((await control(reader, "false")).status).toBe(400);
  expect((await control("", true)).status).toBe(400);
  expect((await get("?device=east&reader=bad")).status).toBe(400);
  expect(command).not.toHaveBeenCalled();
});
