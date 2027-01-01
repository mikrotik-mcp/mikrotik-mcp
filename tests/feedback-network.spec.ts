import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import { executeMikrotikCommand } from "../src/core/connector";
import { ipServiceTools } from "../src/tools/ip-service";
import { networkToolTools } from "../src/tools/network-tools";
import { sstpTools } from "../src/tools/sstp";
import { pppoeTools } from "../src/tools/pppoe";

vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
const exec = vi.mocked(executeMikrotikCommand);
const original = getConfig();
const tools = [...ipServiceTools, ...networkToolTools, ...sstpTools, ...pppoeTools];
async function run(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
  const tool = tools.find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(args), {
    device: "a",
    info: vi.fn(),
    error: vi.fn(),
    signal,
  });
}
beforeEach(() => {
  exec.mockReset();
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { a: { host: "192.0.2.1" }, b: { host: "192.0.2.2" } },
      defaultDevice: "a",
    }),
  );
});
afterEach(() => {
  setConfig(original);
  vi.useRealTimers();
});

test("only supported web modules are changed and omitted settings are checked", async () => {
  const before = '{"rest-plain":true,"index-secure":true,"unexpected":"hidden"}';
  const args = { settings: { "rest-plain": false }, confirm_access: true };
  exec
    .mockResolvedValueOnce(before)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('{"rest-plain":false,"index-secure":true}');
  expect(await run("update_webserver_settings", args)).toBe(
    '{"rest-plain":false,"index-secure":true}',
  );
  expect(exec.mock.calls[1][0]).toBe("/ip service webserver set rest-plain=no");
  exec
    .mockResolvedValueOnce(before)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('{"rest-plain":false,"index-secure":false}');
  expect(await run("update_webserver_settings", args)).toContain("unconfirmed");
  exec.mockResolvedValueOnce("bad command name webserver");
  expect(await run("get_webserver_settings", {})).toContain("unavailable");
  await expect(
    run("update_webserver_settings", { ...args, settings: { "rest;": true } }),
  ).rejects.toThrow();
});
test("SNI creation guards duplicates and verifies the exact backend on the returned ID", async () => {
  const args = { sni: "a.test", certificate: "none", ip_address: "192.0.2.5", port: 443 };
  exec.mockResolvedValueOnce("exists").mockResolvedValueOnce("*A").mockResolvedValueOnce("1");
  expect(await run("add_reverse_proxy_record", args)).toContain("already exists");
  expect(await run("add_reverse_proxy_record", args)).toContain("*A verified");
  expect(exec.mock.calls[0][0]).toContain("find where sni=a.test");
  expect(exec.mock.calls[2][0]).toContain(
    ".id=*A and sni=a.test and ip-address=192.0.2.5 and port=443 and certificate=none and disabled=yes",
  );
  const row = {
    id: "*A",
    sni: "a.test",
    disabled: true,
    certificate: "none",
    "ip-address": "192.0.2.5",
    port: 443,
  };
  exec.mockResolvedValueOnce(JSON.stringify({ rows: [{ ...row, comment: "hidden" }], total: 1 }));
  const result = await run("list_reverse_proxy_records", { include_backend: true });
  expect(result).toMatchObject({ structuredContent: { rows: [row] } });
  expect(JSON.stringify(result)).not.toContain("hidden");
});
test.each([{ port: 8443 }, { ciphers: "aes256-gcm-sha384" }])(
  "SSTP only changes %j by ID",
  async (change) => {
    const row = { ".id": "*4", name: "client", ciphers: "aes256-sha", port: 443 };
    exec
      .mockResolvedValueOnce(JSON.stringify([row]))
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify([{ ...row, ...change }]));
    expect(await run("update_sstp_client", { name: "client", ...change })).toContain("*4");
    expect(exec.mock.calls[1][0]).toBe(
      `/interface sstp-client set numbers=*4 ${Object.entries(change)[0].join("=")}`,
    );
    expect(exec.mock.calls[2][0]).toContain("where .id=*4");
  },
);
test("PPPoE requires confirmation, skips disabled rows, schedules both steps once and separates link from admin state", async () => {
  const args = { name: "wan", confirm_target: "wan" };
  expect(await run("reconnect_pppoe_client", { ...args, confirm_target: "other" })).toContain(
    "Confirm",
  );
  expect(exec).not.toHaveBeenCalled();
  exec
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*5")
    .mockResolvedValueOnce("*1")
    .mockResolvedValueOnce("false\nfalse");
  expect(await run("reconnect_pppoe_client", args)).toContain("No reconnect");
  expect(exec.mock.calls[0][0]).toContain("name=wan and disabled=no");
  expect(await run("reconnect_pppoe_client", args)).toContain("not running");
  expect(exec.mock.calls[2][0]).toMatch(
    /:execute .*disabled=no.*disable \*5; :delay 500ms; .*enable \*5/,
  );
  exec.mockResolvedValueOnce("*5").mockRejectedValueOnce(new Error("SSH lost"));
  expect(await run("reconnect_pppoe_client", args)).toContain("unconfirmed");
  expect(exec).toHaveBeenCalledTimes(6);
});
const sample = {
  interface: "ether2",
  duration_seconds: 4,
  ping: { device: "b", address: "192.0.2.1" },
};
test.each([true, false])(
  "Torch distinguishes zero visible traffic from missed window, overlap=%s",
  async (overlap) => {
    vi.useFakeTimers();
    const order: string[] = [];
    exec.mockImplementation(async (_, ctx, opts) => {
      order.push(ctx.device!);
      if (ctx.device === "b" && !overlap) await new Promise((resolve) => setTimeout(resolve, 4500));
      opts?.onData?.("MCP_BE");
      opts?.onData?.("GIN\n");
      await new Promise((resolve) => setTimeout(resolve, ctx.device === "a" ? 4000 : 500));
      opts?.onData?.("MCP_END\n");
      return "MCP_BEGIN\nMCP_END\n";
    });
    const result = run("torch_interface", sample);
    await vi.runAllTimersAsync();
    expect(order).toEqual(["a", "b"]);
    expect(await result).toMatchObject({
      text: expect.stringContaining(overlap ? '"status":"overlap"' : '"status":"missed"'),
    });
    expect(vi.getTimerCount()).toBe(0);
  },
);
test.each(["timeout", "cancel"])("Torch releases both reads on %s", async (mode) => {
  vi.useFakeTimers();
  const abort = new AbortController();
  const released: string[] = [];
  exec.mockImplementation(async (_, ctx, opts) => {
    opts?.onData?.("MCP_BEGIN\n");
    return new Promise((resolve) =>
      opts?.signal?.addEventListener(
        "abort",
        () => {
          released.push(ctx.device!);
          resolve("");
        },
        { once: true },
      ),
    );
  });
  const result = run("torch_interface", sample, abort.signal);
  if (mode === "cancel") abort.abort();
  await vi.runAllTimersAsync();
  expect(await result).toMatchObject({
    isError: true,
    text: expect.stringContaining("incomplete"),
  });
  expect(released.sort()).toEqual(["a", "b"]);
  expect(vi.getTimerCount()).toBe(0);
});
