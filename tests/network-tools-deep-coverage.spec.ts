import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { networkToolTools } from "../src/tools/network-tools";

const execute = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: execute }));

const ctx = { device: "lab", info: vi.fn() };
async function call(name: string, args: Record<string, unknown>) {
  const tool = networkToolTools.find((item) => item.name === name);
  if (!tool) throw new Error(`${name} missing`);
  return tool.handler(args as never, ctx as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  execute.mockResolvedValue("");
});

test("Torch accepts one numeric port, escapes the interface and bounds the sampling interval", async () => {
  const tool = networkToolTools.find((t) => t.name === "torch_interface")!;
  const schema = z.object(tool.inputSchema);
  for (const filter of [
    { port: "1080,1194" },
    { port: 0 },
    { port: 65536 },
    { duration_seconds: 16 },
    { duration_seconds: 0 },
    { src_address: "not-a-subnet" },
  ]) {
    expect(schema.safeParse({ interface: "ether1", ...filter }).success).toBe(false);
  }
  const args = schema.parse({
    interface: "fiber uplink",
    ip_protocol: "tcp",
    port: 1080,
    src_address: "192.0.2.1",
    dst_address: "203.0.113.0/24",
  });
  execute.mockResolvedValueOnce("old row\rnew row\r\n");
  expect(await call("torch_interface", args)).toBe("new row");
  expect(execute).toHaveBeenCalledWith(
    '/tool torch interface="fiber uplink" duration=5s ip-protocol=tcp port=1080 src-address=192.0.2.1 dst-address=203.0.113.0/24',
    ctx,
    { maxMs: 10000 },
  );
});

test("Torch reports device errors and empty samples distinctly", async () => {
  await expect(
    call("torch_interface", {
      interface: "ether1",
      ip_protocol: "icmp",
      port: 53,
      duration_seconds: 1,
    }),
  ).rejects.toThrow("ICMP");
  expect(execute).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce("failure: no such interface");
  expect(
    await call("torch_interface", { interface: "missing", duration_seconds: 1 }),
  ).toMatchObject({ isError: true });
  execute.mockResolvedValueOnce("\r\n");
  expect(await call("torch_interface", { interface: "ether1", duration_seconds: 1 })).toContain(
    "no flow data",
  );
});

test("ping bounds execution time and reports success, empty response, and router error", async () => {
  execute.mockResolvedValueOnce("sent=2 received=2 avg-rtt=12ms");
  expect(await call("ping", { address: "192.0.2.1", count: 2, interface: "ether2" })).toContain(
    "avg-rtt=12ms",
  );
  expect(execute).toHaveBeenCalledWith(expect.stringContaining("count=2"), ctx, { maxMs: 9000 });
  expect(execute.mock.calls[0][0]).toContain("interface=ether2");
  expect(await call("ping", { address: "192.0.2.1", count: 1 })).toContain("No response");
  execute.mockResolvedValueOnce("failure: no route");
  expect(await call("ping", { address: "192.0.2.1", count: 1 })).toContain("Failed to ping");
});

test("a long ping is kept under the time a host waits for a tool result", async () => {
  // 60 packets at the default 1 s ran for 59 s, and the host dropped the call ("No result received").
  execute.mockResolvedValueOnce("sent=60 received=60");
  const fitted = await call("ping", { address: "192.0.2.1", count: 60 });
  expect(execute.mock.calls.at(-1)?.[0]).toContain("interval=666ms");
  expect(execute.mock.calls.at(-1)?.[2]).toEqual({ maxMs: 48_000 });
  expect(fitted).toContain("sent every 666ms");

  // A short run is not touched.
  execute.mockResolvedValueOnce("sent=40 received=40");
  expect(await call("ping", { address: "192.0.2.1", count: 40 })).not.toContain("Note:");
  expect(execute.mock.calls.at(-1)?.[0]).not.toContain("interval=");

  // The caller's own interval is used as given, or refused. It is never changed.
  execute.mockResolvedValueOnce("sent=60 received=60");
  await call("ping", { address: "192.0.2.1", count: 60, interval: "200ms" });
  expect(execute.mock.calls.at(-1)?.[0]).toContain("interval=200ms");

  const sentBefore = execute.mock.calls.length;
  const refused = await call("ping", { address: "192.0.2.1", count: 100, interval: "1s" });
  expect(refused).toContain("Not run: 100 packets every 1s take 100 s");
  expect(refused).toContain("count 40 or less, or interval 400ms or less");
  expect(await call("ping", { address: "192.0.2.1", interval: "5ms" })).toContain("10ms or more");
  expect(execute.mock.calls.length).toBe(sentBefore);
});

test("traceroute requests DNS names and has a bounded read even if router streams forever", async () => {
  execute.mockResolvedValueOnce("1 10.0.0.1 1ms");
  expect(await call("traceroute", { address: "example.test", count: 2, use_dns: true })).toContain(
    "1 10.0.0.1",
  );
  expect(execute).toHaveBeenCalledWith(expect.stringContaining("use-dns"), ctx, { maxMs: 36_000 });
  expect(await call("traceroute", { address: "example.test", count: 1 })).toContain(
    "No route information",
  );
});

test("bandwidth test keeps credentials in command, caps runtime and handles unavailable peer", async () => {
  execute.mockResolvedValueOnce("rx-current=10Mbps");
  expect(
    await call("bandwidth_test", {
      address: "192.0.2.2",
      duration: 3,
      direction: "receive",
      protocol: "tcp",
      user: "tester",
      password: "secret",
    }),
  ).toContain("10Mbps");
  expect(execute).toHaveBeenCalledWith(expect.stringContaining("duration=3s"), ctx, {
    maxMs: 15_000,
  });
  expect(execute.mock.calls[0][0]).toContain("user=tester");
  expect(
    await call("bandwidth_test", {
      address: "192.0.2.2",
      duration: 3,
      direction: "both",
      protocol: "udp",
    }),
  ).toContain("No bandwidth test results");
  execute.mockResolvedValueOnce("failure: refused");
  expect(
    await call("bandwidth_test", {
      address: "192.0.2.2",
      duration: 3,
      direction: "both",
      protocol: "udp",
    }),
  ).toContain("Failed to run bandwidth test");
});

test("DNS command prints resolver expression and distinguishes empty result from failure", async () => {
  execute.mockResolvedValueOnce("203.0.113.7");
  expect(await call("resolve_dns", { name: "example.test", server: "1.1.1.1" })).toContain(
    "203.0.113.7",
  );
  expect(execute.mock.calls[0][0]).toContain(":put [");
  expect(execute.mock.calls[0][0]).toContain("server=1.1.1.1");
  expect(await call("resolve_dns", { name: "example.test" })).toContain("returned no address");
  execute.mockResolvedValueOnce("failure: dns unavailable");
  expect(await call("resolve_dns", { name: "example.test" })).toContain("Failed to resolve");
});

test("netwatch CRUD checks existence before deletion and verifies additions", async () => {
  execute.mockResolvedValueOnce("*2").mockResolvedValueOnce("host=192.0.2.3 status=up");
  expect(await call("add_netwatch", { host: "192.0.2.3", disabled: false })).toContain(
    "added successfully",
  );
  expect(execute.mock.calls[0][0]).toContain("/tool netwatch add");
  expect(await call("list_netwatch", { host_filter: "missing" })).toContain("No netwatch entries");
  expect(await call("get_netwatch", { host: "missing" })).toContain("not found");
  execute.mockResolvedValueOnce("");
  expect(await call("remove_netwatch", { host: "missing" })).toContain("not found");
  execute.mockResolvedValueOnce("*2").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await call("remove_netwatch", { host: "192.0.2.3" })).toContain("removed successfully");
  expect(execute.mock.calls.at(-2)?.[0]).toBe("/tool netwatch remove numbers=*2");
  expect(execute.mock.calls.at(-1)?.[0]).toContain("count-only where .id=*2");
});
