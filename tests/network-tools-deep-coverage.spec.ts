import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { networkToolTools } from "../src/tools/network-tools";
import { speedTestTools } from "../src/tools/tool-speed-test";
import { diagnosticExtrasTools } from "../src/tools/tool-diagnostics-extra";

const execute = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: execute }));
const capabilities = vi.hoisted(() => vi.fn());
vi.mock(import("../src/core/capability-cache"), async (original) => ({
  ...(await original()),
  getCapabilities: capabilities,
}));

const ctx = { device: "lab", info: vi.fn() };
async function call(name: string, args: Record<string, unknown>) {
  const tool = networkToolTools.find((item) => item.name === name);
  if (!tool) throw new Error(`${name} missing`);
  return tool.handler(args as never, ctx as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  capabilities.mockReset().mockResolvedValue({ version: { major: 7, minor: 26 } });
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

const torchSchema = z.object(
  networkToolTools.find((t) => t.name === "torch_interface")!.inputSchema,
);
const torch = (filter: Record<string, unknown>) =>
  call("torch_interface", torchSchema.parse({ interface: "ether1", ...filter }));

test("Torch turns off the opposite classifiers and produces a frame within one second", async () => {
  execute.mockResolvedValueOnce('{"ip-protocol":"icmpv6"}');
  const result = await torch({
    mac_protocol: "ipv6",
    ip_protocol: "icmpv6",
    src_address6: "!2001:db8::/32",
    dst_address6: "fe80::2",
    duration_seconds: 1,
    port: "any",
    cpu: "any",
    dscp: 0,
    vlan_id: 0,
    proplist: ["cpu", "ip-protocol", "rx", "tx"],
    as_value: true,
    without_paging: true,
  });
  expect(result).toBe('{"ip-protocol":"icmpv6"}');
  expect(execute).toHaveBeenCalledWith(
    ":put [:serialize to=json options=json.no-string-conversion value=[/tool torch interface=ether1 duration=1s ip-protocol=icmpv6 port=any src-address6=!2001:db8::/32 dst-address6=fe80::2 mac-protocol=ipv6 vlan-id=0 dscp=0 cpu=any freeze-frame-interval=500ms proplist=cpu,ip-protocol,rx,tx without-paging !src-address !dst-address as-value]]",
    ctx,
    { maxMs: 6000 },
  );
});
test("Torch handles named ports, protocol numbers, VLAN and DSCP edges and CPU zero", async () => {
  await torch({
    mac_protocol: 2048,
    ip_protocol: 6,
    port: "ssh",
    cpu: 0,
    vlan_id: 4095,
    dscp: 63,
    src_address: "!192.0.2.0/24",
    freeze_frame_interval: 0.02,
  });
  expect(execute.mock.calls[0]![0]).toContain(
    "ip-protocol=6 port=ssh src-address=!192.0.2.0/24 mac-protocol=2048 vlan-id=4095 dscp=63 cpu=0 freeze-frame-interval=20ms !src-address6 !dst-address6",
  );
  await torch({ mac_protocol: "arp", vlan_id: "any" });
  expect(execute.mock.calls[1]![0]).toContain(
    "mac-protocol=arp vlan-id=any !src-address !dst-address !src-address6 !dst-address6 !ip-protocol !port !dscp",
  );
  await torch({
    mac_protocol: "any",
    ip_protocol: "sctp",
    dscp: "any",
    port: 65535,
    src_address: "192.0.2.2",
    dst_address6: "2001:db8::/32",
  });
  expect(execute.mock.calls[2]![0]).not.toContain("!");
});
test("Torch rejects invalid filters and contradictory classifiers before sampling", async () => {
  for (const bad of [
    { src_address6: "192.0.2.1" },
    { dst_address6: "!::/129" },
    { src_address: "!!192.0.2.1" },
    { port: "ssh,https" },
    { port: "not-a-service" },
    { dscp: 64 },
    { vlan_id: 4096 },
    { cpu: 1000 },
    { cpu: -1 },
    { ip_protocol: 256 },
    { mac_protocol: "bad" },
    { mac_protocol: 65536 },
    { freeze_frame_interval: 0.019 },
    { proplist: ["secret"] },
  ])
    expect(torchSchema.safeParse({ interface: "ether1", ...bad }).success).toBe(false);
  for (const bad of [
    { mac_protocol: "ip", dst_address6: "::1" },
    { mac_protocol: 34525, src_address: "192.0.2.2" },
    { mac_protocol: "ipv6", ip_protocol: "icmp" },
    { mac_protocol: "arp", dscp: 0 },
    { mac_protocol: "lldp", port: 80 },
    { ip_protocol: 58, port: "https" },
    { freeze_frame_interval: 1, duration_seconds: 1 },
  ])
    await expect(torch(bad)).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
});
test("Torch registers all eleven documented CLI filters", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  expect(bindings("/tool/torch", [])).toContainEqual(
    expect.objectContaining({
      tool: "torch_interface",
      fields: expect.arrayContaining([
        "interface",
        "src-address",
        "dst-address",
        "src-address6",
        "dst-address6",
        "mac-protocol",
        "ip-protocol",
        "port",
        "vlan-id",
        "dscp",
        "cpu",
      ]),
    }),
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

  // Four requests spaced five seconds apart finish after the old 12s read deadline.
  await call("ping", { address: "127.0.0.1", count: 4, interval: "5s" });
  expect(execute.mock.calls.at(-1)?.[2]).toEqual({ maxMs: 26000 });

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
  execute.mockResolvedValueOnce("status: done testing\nrx-total-average: 10Mbps");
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

test("bandwidth tests apply independent rate caps, stream counts and packet ranges", async () => {
  const tool = networkToolTools.find((t) => t.name === "bandwidth_test")!;
  expect(tool.annotations?.readOnlyHint).not.toBe(true);
  execute.mockResolvedValueOnce(
    "status: running\r\nstatus: done testing\r\ntx-total-average: 192kbps\r\nrx-total-average: 3Mbps",
  );
  const result = await call(tool.name, {
    address: "fe80::1%ether2",
    protocol: "udp",
    direction: "both",
    connection_count: 2,
    local_udp_tx_size: "52-256",
    remote_udp_tx_size: 64000,
    local_tx_speed: "250k",
    remote_tx_speed: "5M",
    random_data: true,
    interval: 0.021,
    user: "tester",
    password: 'x"; $secret',
  });
  expect(result).toContain("done testing");
  const cmd = execute.mock.calls[0]![0];
  expect(cmd).toContain(
    'address="fe80::1%ether2" direction=both duration=5s interval=21ms protocol=udp',
  );
  expect(cmd).toContain(
    "local-tx-speed=250000 remote-tx-speed=5000000 connection-count=2 random-data=yes",
  );
  expect(cmd).toContain(
    'local-udp-tx-size=52-256 remote-udp-tx-size=64000 user=tester password="x\\"; \\$secret"',
  );
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  expect(redactSecrets(cmd)).not.toMatch(/tester|secret/);
  const { bindings } = await import("../src/tools/operations/coverage");
  expect(bindings("/tool/bandwidth-test", [])).toContainEqual(
    expect.objectContaining({
      tool: tool.name,
      fields: expect.arrayContaining([
        "local-udp-tx-size",
        "remote-udp-tx-size",
        "local-tx-speed",
        "remote-tx-speed",
        "connection-count",
        "random-data",
      ]),
    }),
  );
});
test("bandwidth test keeps incomplete results and diagnostics out of success output", async () => {
  for (const raw of [
    "status: running\nrx-total-average: 2Mbps",
    "status: done testing\ntx-total-average: 3Mbps",
    "status: authentication failed\nprivate",
    "failure: private",
    new Error("private"),
  ]) {
    if (typeof raw === "string") execute.mockResolvedValueOnce(raw);
    else execute.mockRejectedValueOnce(raw);
    const reply = await call("bandwidth_test", { address: "peer.example.org" });
    expect(reply).toMatch(/^Error:/);
    expect(reply).not.toContain("private");
  }
  expect(execute.mock.calls[0]![0]).toContain(
    "protocol=tcp local-tx-speed=10000000 remote-tx-speed=10000000 connection-count=1 random-data=no",
  );
});

test("bandwidth snapshots verify both directions before filtering and preserve early zeroes", async () => {
  const input = {
    address: "192.0.2.2",
    direction: "both",
    as_value: true,
    proplist: ["rx-total-average"],
    duration: 2,
    freeze_frame_interval: "200ms",
    without_paging: true,
  };
  const row = {
    status: "done testing",
    "rx-total-average": 0,
    "tx-total-average": 128,
    ".id": "*1",
  };
  execute.mockResolvedValueOnce(JSON.stringify(row));
  expect(await call("bandwidth_test", input)).toBe('{"rx-total-average":0}');
  expect(execute.mock.calls[0]?.[0]).toContain(
    "freeze-frame-interval=200ms without-paging proplist=rx-total-average,status,tx-total-average as-value",
  );
  for (const sample of [
    { ...row, status: "running" },
    { ...row, "tx-total-average": null },
    { ...row, "rx-total-average": -1 },
  ]) {
    execute.mockResolvedValueOnce(JSON.stringify(sample));
    expect(await call("bandwidth_test", input)).toMatch(/^Error/);
  }
  execute.mockResolvedValueOnce(JSON.stringify({ ...row, status: "connecting" }));
  expect(
    await call("bandwidth_test", {
      ...input,
      once: true,
      proplist: ["status", "rx-total-average"],
    }),
  ).toBe('{"status":"connecting","rx-total-average":0}');
  expect(execute.mock.calls.at(-1)?.[0]).toContain(" once ");
  execute.mockResolvedValueOnce('{"status":"authentication failed"}');
  expect(await call("bandwidth_test", { ...input, once: true })).toMatch(/^Error/);
});

test("speed test separates the overall observation window from the five phase durations", async () => {
  const tool = speedTestTools[0]!;
  const address = "192.0.2.2";
  const schema = z.object(tool.inputSchema!);
  const run = (opts = {}) =>
    tool.handler(schema.parse({ address, duration: 5, ...opts }) as never, ctx as never);
  expect(tool.annotations?.readOnlyHint).not.toBe(true);
  expect(tool.annotations?.openWorldHint).toBe(true);
  for (const bad of [
    { duration: 4 },
    { connection_count: 256 },
    { proplist: ["loss", "loss"] },
    { proplist: ["rx-current"] },
    { address: "fe80::1" },
  ])
    expect(schema.safeParse({ address, ...bad }).success).toBe(false);
  for (const bad of [
    { password: "secret" },
    { once: true, sample_duration: "2s" },
    { sample_duration: "1s", interval: "2s" },
    { sample_duration: "1s", freeze_frame_interval: "2s" },
  ])
    expect(await run(bad)).toMatch(/^Error/);
  expect(execute).not.toHaveBeenCalled();
  const sample = { status: "ping", loss: "0% (0/12)", "time-remaining": "00:00:29" };
  execute.mockResolvedValueOnce(JSON.stringify(sample));
  expect(
    await run({
      sample_duration: "2s",
      interval: "500ms",
      connection_count: 255,
      as_value: true,
      proplist: ["loss"],
    }),
  ).toBe('{"loss":"0% (0/12)"}');
  expect(execute).toHaveBeenCalledWith(
    expect.stringContaining(
      "test-duration=5s connection-count=255 duration=2s interval=500ms proplist=loss,status as-value",
    ),
    ctx,
    { maxMs: 17000 },
  );
  execute.mockResolvedValueOnce(JSON.stringify(sample));
  expect(await run({ once: true, proplist: ["status"] })).toBe("status: ping");
  const complete = {
    status: "done",
    "tcp-download": "1.2Mbps local-cpu-load:2%",
    "tcp-upload": "123Kbps",
    "udp-download": "1Mbps",
    "udp-upload": "2Mbps",
  };
  const opts = {
    as_value: true,
    proplist: ["tcp-upload"],
    user: "tester",
    password: 'sample"pass',
  };
  for (const raw of [
    "null",
    "[]",
    "invalid",
    JSON.stringify(sample),
    JSON.stringify({ ...complete, "udp-upload": "" }),
    JSON.stringify({ ...complete, "tcp-upload": '123Kbps sample"pass' }),
    "failure: private",
    new Error("private"),
  ]) {
    if (typeof raw === "string") execute.mockResolvedValueOnce(raw);
    else execute.mockRejectedValueOnce(raw);
    const result = await run(opts);
    expect(result).toMatch(/^Error/);
    expect(result).not.toContain("private");
  }
  execute.mockResolvedValueOnce(JSON.stringify(complete));
  expect(await run(opts)).toBe('{"tcp-upload":"123Kbps"}');
  const text = Object.entries(complete)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\r\n");
  execute.mockResolvedValueOnce(text);
  expect(await run()).toContain("udp-upload: 2Mbps");
  execute.mockResolvedValueOnce(`${text}\r\nstatus: udp upload`);
  expect(await run()).toMatch(/^Error/);
});

test.each([
  ["bandwidth_test", "status: connecting", { status: "connecting" }],
  ["speed_test", "status: ping", { status: "ping" }],
  ["ping_speed", "average: 0bps", { average: "0bps" }],
] as const)(
  "%s verifies a new sample without repeating the measurement",
  async (name, line, field) => {
    const tool = [...networkToolTools, ...speedTestTools, ...diagnosticExtrasTools].find(
      (t) => t.name === name,
    )!;
    const schema = z.object(tool.inputSchema!);
    const run = (extra = {}) =>
      tool.handler(
        schema.parse({
          address: "192.0.2.2",
          as_value: true,
          progress_file: "rates.txt",
          append: true,
          confirm_file: "rates.txt append",
          ...extra,
        }) as never,
        ctx as never,
      );
    expect(() => run({ progress_file: "../rates.txt" })).toThrow();
    expect(await run({ confirm_file: "rates.txt" })).toMatch(/^Error/);
    expect(await run({ progress_file: undefined })).toMatch(/^Error/);
    expect(execute).not.toHaveBeenCalled();
    execute.mockResolvedValueOnce("guard");
    expect(await run()).toContain("No traffic sent");
    execute.mockResolvedValueOnce("saved:117").mockResolvedValueOnce(line);
    expect(JSON.parse(z.string().parse(await run()))).toEqual({
      file: "rates.txt",
      sample_only: true,
      ...field,
    });
    expect(execute.mock.calls[1]?.[0]).toContain("file=rates.txt append");
    expect(execute.mock.calls[1]?.[0]).not.toContain("as-value");
    expect(execute.mock.calls[2]?.[0]).toContain(":local start 117;");
    for (const invalid of [
      "status: authentication failed",
      "average: private",
      `${line}: unexpected`,
    ]) {
      execute.mockResolvedValueOnce("saved:0").mockResolvedValueOnce(invalid);
      const result = await run({ append: false, confirm_file: "rates.txt" });
      expect(result).toMatch(/^Error/);
      expect(result).not.toContain(invalid);
    }
    expect(execute).toHaveBeenCalledTimes(9);
  },
);

test("RouterOS 6 projects the requested counters and validates final rates in one test", async () => {
  capabilities.mockResolvedValue({ version: { major: 6, minor: 49 } });
  const input = { address: "192.0.2.2", proplist: ["rx-total-average"], as_value: true };
  execute.mockResolvedValueOnce("5:57968,\r\n12:done testing,");
  expect(await call("bandwidth_test", input)).toBe('{"rx-total-average":57968}');
  expect(execute.mock.calls[0]?.[0]).toContain(":local row [/tool bandwidth-test");
  expect(execute.mock.calls[0]?.[0]).not.toMatch(/serialize|proplist/);
  expect(
    await call("bandwidth_test", { ...input, progress_file: "rate.txt", confirm_file: "rate.txt" }),
  ).toContain("Native proplist unavailable");
  expect(execute).toHaveBeenCalledTimes(1);
  execute.mockResolvedValueOnce("0:,\n12:done testing,");
  expect(await call("bandwidth_test", input)).toMatch(/^Error/);
});

test("older RouterOS 7 can select replies locally but cannot silently broaden a log", async () => {
  capabilities.mockResolvedValue({ version: { major: 7, minor: 17 } });
  const input = { address: "192.0.2.2", once: true, as_value: true, proplist: ["status"] };
  const inspect = "self bandwidth-test cmd\nchild file arg\nchild once arg";
  execute
    .mockResolvedValueOnce(inspect)
    .mockResolvedValueOnce('{"status":"connecting","rx-current":0}');
  expect(await call("bandwidth_test", input)).toBe('{"status":"connecting"}');
  expect(execute.mock.calls[1]?.[0]).not.toContain("proplist");
  execute.mockResolvedValueOnce(inspect);
  expect(
    await call("bandwidth_test", { ...input, progress_file: "rate.txt", confirm_file: "rate.txt" }),
  ).toContain("Native proplist unavailable");
  expect(execute).toHaveBeenCalledTimes(3);
});

test("ping-speed returns the selected numeric rate and rejects absent data", async () => {
  const tool = diagnosticExtrasTools.find((t) => t.name === "ping_speed")!;
  const input = z
    .object(tool.inputSchema!)
    .parse({ address: "192.0.2.1", as_value: true, proplist: ["average"], once: true });
  const run = () => tool.handler(input as never, ctx as never);
  execute.mockResolvedValueOnce('{"current":50,"average":0}');
  expect(await run()).toBe('{"average":0}');
  for (const response of ["", "{}", '{"current":42}', "failure: not allowed by device-mode"]) {
    execute.mockResolvedValueOnce(response);
    expect(await run()).toMatch(/^Error/);
  }
});
test("bandwidth test validates transport, duration, packet range, scope, credentials and limits", async () => {
  const input = { address: "192.0.2.2" };
  for (const bad of [
    { address: "fe80::2" },
    { address: "bad; command" },
    { address: "10.1.1.300" },
    { duration: 61 },
    { remote_tx_speed: 0 },
    { local_tx_speed: "101G" },
    { local_tx_speed: "-1" },
    { remote_tx_speed: "0M" },
    { local_udp_tx_size: 51 },
    { remote_udp_tx_size: "52-64001" },
    { local_udp_tx_size: "128-52" },
    { local_udp_tx_size: "51-1024" },
    { connection_count: 256 },
    { connection_count: 0 },
    { interval: 0.0201 },
    { interval: 5.1 },
    { user: "x".repeat(33) },
    { password: "x".repeat(33) },
  ]) {
    await expect(call("bandwidth_test", { ...input, protocol: "udp", ...bad })).rejects.toThrow();
  }
  for (const bad of [
    { password: "secret" },
    { local_udp_tx_size: 128 },
    { remote_udp_tx_size: "52-64" },
    { interval: 2, duration: 1 },
  ]) {
    expect(await call("bandwidth_test", { ...input, ...bad })).toMatch(/^Error:/);
  }
  expect(execute).not.toHaveBeenCalled();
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
