import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import { setLogReaderPaused } from "../../src/observability/log-readers";
import { subscribeLogs } from "../../src/observability/logs-live";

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
afterEach(() => {
  configure();
  vi.useRealTimers();
});
function viewer() {
  return { send: vi.fn((_text: string) => 1), close: vi.fn(), getBufferedAmount: () => 0 };
}
const time = "2026-12-14 08:04:40";
function start(reader?: string) {
  vi.useFakeTimers();
  command.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(
    JSON.stringify({
      total: 1,
      offset: 3600,
      rows: [{ ".id": "*1", time, topics: "system,info", message: "initial" }],
    }),
  );
  const a = viewer(),
    stop = subscribeLogs("east", a, reader);
  const { onData, signal, follow } = command.mock.calls[0][2];
  expect(follow).toBe(true);
  expect(command.mock.calls[0][0]).toContain("follow-only show-ids");
  return { a, stop, onData, signal };
}
test("a single follow and first page bridge the startup race and feed multiple tabs without polling", async () => {
  const { a, stop, onData, signal } = start();
  onData("36");
  onData(`00\r\n\r*1 ${time} system,info initial\r\n\r*2 ${time} system,error pass`);
  onData("word=PRIVATE\r\n");
  await vi.advanceTimersByTimeAsync(300000);
  expect(a.send).toHaveBeenCalledTimes(2);
  expect(a.send.mock.calls[1][0]).not.toContain("PRIVATE");
  expect(JSON.parse(a.send.mock.calls[1][0])).toMatchObject({
    type: "append",
    total: 2,
    rows: [
      { id: "*2", topics: ["system", "error"], timestamp: Date.parse("2026-12-14T07:04:40Z") },
    ],
  });
  const b = viewer(),
    leave = subscribeLogs("east", b);
  expect(JSON.parse(b.send.mock.calls[0][0]).rows).toHaveLength(2);
  expect(command).toHaveBeenCalledTimes(2);
  stop();
  expect(signal.aborted).toBe(false);
  onData(`\r*3 ${time} script,info next\r\n`);
  await vi.advanceTimersByTimeAsync(40);
  expect(b.send).toHaveBeenCalledTimes(2);
  expect(a.send).toHaveBeenCalledTimes(2);
  leave();
  expect(signal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
test("disabled routers cannot subscribe and revocation cancels delivery", () => {
  const off = viewer();
  subscribeLogs("off", off);
  expect(off.close).toHaveBeenCalledWith(1008, expect.any(String));
  expect(command).not.toHaveBeenCalled();
  const { a, signal } = start();
  configure({ access: { enabled: true, denyTools: ["get_logs"] } });
  expect(a.close).toHaveBeenCalledWith(1008, expect.any(String));
  expect(signal.aborted).toBe(true);
});
test("invalid or unbounded output closes the feed without disclosing diagnostics", () => {
  const { a, onData, signal } = start();
  onData("x".repeat(65537));
  expect(a.send).not.toHaveBeenCalled();
  expect(signal.aborted).toBe(true);
});
test("a slow consumer is disconnected without stopping other viewers", async () => {
  const { a, onData, signal } = start();
  a.send.mockReturnValue(0);
  const b = viewer();
  subscribeLogs("east", b);
  onData("3600\r\n");
  await vi.advanceTimersByTimeAsync(10);
  expect(a.close).toHaveBeenCalledWith(1013, expect.any(String));
  expect(signal.aborted).toBe(false);
  expect(b.send).toHaveBeenCalledOnce();
});

test("rotation markers split across SSH chunks keep a full router buffer streaming", async () => {
  const { a, onData, signal, stop } = start();
  onData("3600\r\n");
  await vi.advanceTimersByTimeAsync(1);
  // A full buffer reports the removed ID without a timestamp or a message.
  onData("\r*1 ");
  onData("\r");
  onData(`\n\r*AB12 ${time} system,info replacement\r\n`);
  await vi.advanceTimersByTimeAsync(40);
  expect(signal.aborted).toBe(false);
  expect(a.close).not.toHaveBeenCalled();
  expect(a.send).toHaveBeenCalledTimes(2);
  expect(JSON.parse(a.send.mock.calls[1][0])).toMatchObject({
    type: "append",
    total: 1,
    rows: [{ id: "*AB12", message: "replacement" }],
  });
  const b = viewer();
  const leave = subscribeLogs("east", b);
  expect(JSON.parse(b.send.mock.calls[0][0])).toMatchObject({
    type: "snapshot",
    total: 1,
    rows: [{ id: "*AB12" }],
  });
  expect(command).toHaveBeenCalledTimes(2);
  leave();
  stop();
});

test("rotation during startup and bursts of expired IDs never become log messages", async () => {
  const { a, onData, signal, stop } = start();
  onData("3600\r\n\r*FF01 \r\n");
  await vi.advanceTimersByTimeAsync(40);
  onData("\r*1 \r\n\r*FF02\r\n");
  await vi.advanceTimersByTimeAsync(40);
  expect(a.send).toHaveBeenCalledOnce();
  expect(signal.aborted).toBe(false);
  onData(`\r*FF03 ${time} script,info next\r\n`);
  await vi.advanceTimersByTimeAsync(40);
  expect(JSON.parse(a.send.mock.calls[1][0])).toMatchObject({
    type: "append",
    total: 1,
    rows: [{ id: "*FF03" }],
  });
  stop();
});

test("a corrupt record is not silently treated as a buffer eviction", () => {
  const { a, onData } = start();
  onData("3600\r\n\r*1 missing timestamp\r\n");
  expect(a.close).toHaveBeenCalledWith(1011, expect.any(String));
});

test("server pause aborts follow and seed across tabs and rejects stale subscriptions", async () => {
  const reader = "a".repeat(32);
  const { a, stop, signal, onData } = start(reader);
  const b = viewer();
  const leave = subscribeLogs("east", b, reader);
  onData("0\r\n");
  const seed = command.mock.calls[1][2].signal;
  expect(seed.aborted).toBe(false);
  setLogReaderPaused(reader, true);
  expect(signal.aborted).toBe(true);
  expect(seed.aborted).toBe(true);
  for (const ws of [a, b]) expect(ws.close).toHaveBeenCalledWith(4001, expect.any(String));
  onData(`*2 ${time} system,info late\r\n`);
  await vi.advanceTimersByTimeAsync(60000);
  expect(a.send).not.toHaveBeenCalled();
  expect(b.send).not.toHaveBeenCalled();
  const stale = viewer();
  subscribeLogs("east", stale, reader);
  expect(stale.close).toHaveBeenCalledWith(4001, expect.any(String));
  setLogReaderPaused(reader, false);
  expect(command).toHaveBeenCalledTimes(2);
  command.mockClear();
  const resumed = start(reader);
  stop();
  leave();
  expect(resumed.signal.aborted).toBe(false);
  resumed.stop();
  expect(resumed.signal.aborted).toBe(true);
});

test("pause preserves a different browser's subscription to the same router", () => {
  const reader = "b".repeat(32);
  const { signal, stop } = start(reader);
  const other = viewer();
  const leave = subscribeLogs("east", other, "c".repeat(32));
  setLogReaderPaused(reader, true);
  stop();
  expect(signal.aborted).toBe(false);
  expect(other.close).not.toHaveBeenCalled();
  leave();
  expect(signal.aborted).toBe(true);
  setLogReaderPaused(reader, false);
});
