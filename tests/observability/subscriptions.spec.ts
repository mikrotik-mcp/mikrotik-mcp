import { afterEach, test, expect, vi } from "vite-plus/test";
import { subscription, accountUsage } from "../../src/observability/subscriptions";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
let clock = Date.now();
function stub(chunks: string[], identity: object = {}) {
  vi.useFakeTimers();
  clock += 120000;
  vi.setSystemTime(clock);
  const proc = {
    kill: vi.fn(),
    stdin: { write: vi.fn(), flush: vi.fn(), end: vi.fn() },
    stdout: chunks.map((c) => new TextEncoder().encode(c)),
  };
  const spawn = vi.fn((cmd: string[]) =>
    cmd[1] === "auth" ? { stdout: JSON.stringify(identity) } : proc,
  );
  vi.stubGlobal("Bun", { which: () => "/fixture", spawn });
  return { proc, spawn };
}
test("Codex reads account metadata once, then falls back safely when the CLI disappears", async () => {
  const { proc, spawn } = stub([
    '\n{"id":1}\n{"id":2,"res',
    'ult":{"account":{"type":"chatgpt"}}}\n{"id":3,"result":{"rateLimits":{"planType":"pro","primary":{"usedPercent":110}}}}\n',
  ]);
  const result = await subscription("ChatGPT");
  expect(result).toMatchObject({ plan: "pro", windows: [{ left: 0, reset: null }] });
  expect(await subscription("ChatGPT")).toEqual(result);
  expect(spawn).toHaveBeenCalledOnce();
  expect(proc.kill).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(31000);
  vi.stubGlobal("Bun", { which: () => null });
  expect((await subscription("ChatGPT")).status).toBe("Missing CLI");
});
test("Claude reads bounded rate windows and never exposes identity fields", async () => {
  const { proc } = stub(
    [
      '{"response":{"request_id":"1"}}\n{"response":{"request_id":"2","response":{"subscription_type":"max","rate_limits":{"seven_day":{"percent":30,"resetsAt":"bad"}}}}}\n',
    ],
    { loggedIn: true, email: "private" },
  );
  expect(await subscription("Claude")).toEqual({
    provider: "Claude",
    plan: "max",
    status: "Signed in",
    windows: [{ left: 70, minutes: 10080, reset: null }],
  });
  expect(proc.stdin.end).toHaveBeenCalledOnce();
  expect(
    accountUsage("Claude", { loggedIn: true }, { rate_limits: { five_hour: { utilization: -1 } } })
      .windows,
  ).toEqual([]);
});
test("unsigned, malformed and oversized replies are safe and close stdio", async () => {
  for (const chunk of ['{"id":2,"result":{}}\n', "bad\n", "a".repeat(2000001)]) {
    const { proc } = stub([chunk]);
    expect((await subscription("ChatGPT")).status).toBe(
      chunk.startsWith("{") ? "Sign in" : "Unavailable",
    );
    expect(proc.kill).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(31000);
    vi.useRealTimers();
  }
  const { spawn } = stub([], { authMethod: "api_key" });
  expect((await subscription("Claude")).status).toBe("API key");
  expect(spawn).toHaveBeenCalledOnce();
});
