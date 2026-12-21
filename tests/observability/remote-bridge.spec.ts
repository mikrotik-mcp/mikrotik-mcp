import { afterEach, test, expect, vi } from "vite-plus/test";
import { runRemoteDashboard } from "../../src/observability/remote";
const mocks = vi.hoisted(() => ({ serve: vi.fn(), stop: vi.fn(), page: vi.fn(), warn: vi.fn() }));
vi.mock("bun", () => ({ serve: mocks.serve }));
vi.mock("../../src/paths", () => ({ UI_DIST_DIR: "/fixture" }));
vi.mock("node:fs", () => ({ readFileSync: mocks.page }));
vi.mock("../../src/logger", () => ({ logger: { info: vi.fn(), warn: mocks.warn } }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
function fixture(host: string, token?: string) {
  mocks.serve.mockReturnValue({ stop: mocks.stop });
  const handle = runRemoteDashboard({ server: "https://router.example", host, port: 9000, token });
  const config = mocks.serve.mock.calls[0]![0];
  const upgrade = vi.fn();
  const call = (path: string, init?: RequestInit): Promise<Response> =>
    config.fetch(new Request(`http://localhost:9000${path}`, init), { upgrade });
  return { handle, call, upgrade, socket: config.websocket };
}
test("remote bridge serves local HTML and strips upstream transfer headers", async () => {
  mocks.page.mockReturnValue("local page");
  const fetch = vi.fn(
    async () =>
      new Response("payload", { headers: { "content-length": "123", "content-encoding": "gzip" } }),
  );
  vi.stubGlobal("fetch", fetch);
  const { call, handle } = fixture("localhost", "fixture");
  expect(await (await call("/")).text()).toBe("local page");
  expect((await call("/api", { headers: { origin: "http://other.example" } })).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
  mocks.page.mockReturnValue(undefined);
  for (const [path, method] of [
    ["/api", "POST"],
    ["/api", "HEAD"],
    ["/index.html", "GET"],
  ] as const) {
    const res = await call(path, { method });
    expect(res.headers.has("content-encoding")).toBe(false);
    expect(res.headers.has("content-length")).toBe(false);
  }
  expect(fetch).toHaveBeenCalledTimes(3);
  handle.stop();
  expect(mocks.stop).toHaveBeenCalledWith(true);
});
test("upstream failures distinguish client cancellation", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValueOnce("offline").mockRejectedValue(new Error("lost")),
  );
  const { call, handle } = fixture("0.0.0.0");
  expect(mocks.warn).toHaveBeenCalledOnce();
  expect((await call("/api")).status).toBe(502);
  expect((await call("/api")).status).toBe(502);
  expect((await call("/api", { signal: AbortSignal.abort() })).status).toBe(499);
  handle.stop();
});
test("WebSocket messages wait for upstream open and teardown propagates", async () => {
  class Upstream {
    static OPEN = 1;
    readyState = 0;
    send = vi.fn();
    close = vi.fn();
    onmessage?: (msg: { data: string }) => void;
    onerror?: () => void;
    onclose?: () => void;
  }
  vi.stubGlobal("WebSocket", Upstream);
  const { call, handle, socket, upgrade } = fixture("127.0.0.1");
  const init = { headers: { upgrade: "WebSocket" } };
  expect((await call("/live", init)).status).toBe(400);
  upgrade.mockReturnValue(true);
  expect(await call("/live", init)).toBeUndefined();
  const ws = { data: upgrade.mock.calls[0]![1].data, send: vi.fn(), close: vi.fn() };
  expect(ws.data.target).toBe("wss://router.example/live");
  socket.open(ws);
  const upstream = ws.data.upstream as Upstream;
  socket.message(ws, "before");
  expect(upstream.send).not.toHaveBeenCalled();
  upstream.readyState = 1;
  socket.message(ws, "hello");
  expect(upstream.send).toHaveBeenCalledWith("hello");
  upstream.onmessage?.({ data: "world" });
  expect(ws.send).toHaveBeenCalledWith("world");
  upstream.onclose?.();
  upstream.onerror?.();
  expect(ws.close).toHaveBeenCalledTimes(2);
  socket.close(ws);
  expect(upstream.close).toHaveBeenCalledOnce();
  handle.stop();
});
