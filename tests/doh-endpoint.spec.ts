import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { dnsTools } from "../src/tools/dns";
import { executeMikrotikCommand } from "../src/core/connector";
import { auditArguments, auditOutput } from "../src/observability/event";
import { redactSecrets } from "../src/utils/redact-secrets";
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
const exec = vi.mocked(executeMikrotikCommand);
const tool = dnsTools.find((t) => t.name === "test_doh_endpoint")!;
const ctx = { device: "chr", info: vi.fn(), error: vi.fn() };
const input = { url: "https://resolver.example/private", name: "foo.test" };
const run = async (extra: Record<string, unknown> = {}) =>
  tool.handler(z.object(tool.inputSchema ?? {}).parse({ ...input, ...extra }), ctx);
const question = "03666f6f04746573740000010001";
const success = `finished|200|000081800001000100000000${question}c00c000100010000003c0004c0000201`;
beforeEach(() => exec.mockReset());
test("one verified memory-only POST preserves hostname with a pinned address", async () => {
  exec.mockResolvedValueOnce(success);
  expect(JSON.parse((await run({ destination_ip: "192.0.2.1" })) as string)).toEqual({
    elapsed_ms: expect.any(Number),
    http_status: 200,
    rcode: 0,
    answer_count: 1,
  });
  expect(exec).toHaveBeenCalledTimes(1);
  const [cmd, , opts] = exec.mock.calls[0]!;
  for (const field of [
    "https://resolver.example/private",
    "address=192.0.2.1",
    "check-certificate=yes",
    "http-max-redirect-count=0",
    "output=user as-value",
    "duration=5s",
    "idle-timeout=5s",
    "http-method=post",
    question,
  ])
    expect(cmd).toContain(field);
  expect(cmd).not.toContain("/ip dns");
  expect(opts?.maxMs).toBe(7000);
  expect(redactSecrets(cmd)).not.toContain(question);
  expect(redactSecrets(cmd)).not.toContain("private");
});
test("a negative DNS response is valid", async () => {
  exec.mockResolvedValueOnce(`finished|200|000081830001000000000000${question}`);
  expect(JSON.parse((await run()) as string)).toMatchObject({ rcode: 3, answer_count: 0 });
});
test.each([
  ["failure: SSL: name verification failed", "TLS verification failed"],
  ["requesting||", "timeout"],
  ["failure: Status 403, Forbidden", "http_status=403"],
  ["finished|200|abcd", "Malformed"],
  [success.slice(0, -6), "Malformed"],
  [success.replace("666f6f", "626172"), "mismatched"],
])("handles %s safely", async (reply, expected) => {
  exec.mockResolvedValueOnce(reply);
  expect(await run()).toContain(expected);
});
test("transport exceptions and wrapped event inputs omit question and URL", async () => {
  exec.mockRejectedValueOnce(new Error("timeout foo.test private"));
  expect(await run()).not.toContain("private");
  for (const [name, args] of [
    [tool.name, input],
    ["invoke_tool", { name: tool.name, arguments: input }],
  ] as const) {
    expect(JSON.stringify(auditArguments(name, args, false))).not.toMatch(/foo.test|private/);
    expect(auditOutput(name, args, input.url, true)).not.toContain("private");
  }
});
test.each([
  "http://resolver.test",
  "https://user@resolver.test",
  "https://resolver.test/path?token=x",
  "https://resolver.test/#fragment",
])("refuses %s before I/O", async (url) => {
  expect(await run({ url })).toContain("Error:");
  expect(exec).not.toHaveBeenCalled();
});
test("bounds the timeout before I/O", async () => {
  await expect(run({ timeout_seconds: 11 })).rejects.toThrow();
  expect(exec).not.toHaveBeenCalled();
});
