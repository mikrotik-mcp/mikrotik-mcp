import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test("quick diagnostics bound duration, row count and scope", async () => {
  const input = { interface: "lab", confirm: true };
  for (const extra of [
    { seconds: 0 },
    { seconds: 11 },
    { rows: 51 },
    { interface: "all" },
    { interface: "a,b" },
    { additional_interfaces: ["*"] },
    { proplist: ["raw"] },
    { show_frame: true },
    { ip_address: "192.0.2.1,!192.0.2.0/33" },
    { src_ipv6_address: "192.0.2.2" },
    { dst_mac_address: "02:00:00:00:00:01/24" },
    { ip_protocol: "tcp,!any" },
    { mac_protocol: "0X800" },
    { port: "80-90" },
    { src_port: "dns,,443" },
    { dst_port: 65536 },
    { size: "200-30" },
    { vlan_id: 4096 },
    { cpu: -1 },
    { freeze_frame_interval: "10ms" },
  ])
    await expect(run("quick_sniffer", { ...input, ...extra })).rejects.toThrow();
  expect(await run("quick_sniffer", { ...input, confirm: false })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("lab tcp 102");
  expect(await run("quick_sniffer", input)).toContain("tcp");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/tool sniffer quick interface=lab duration=3s rows=20 show-frame=no proplist=interface,time,dir,protocol,size without-paging",
  );
  expect(command).toHaveBeenCalledTimes(2);
});

const sample = { interface: "lab", confirm: true, as_value: true };
test("quick validates the entire sample scope before listening", async () => {
  for (const extra of [
    { additional_interfaces: ["lab"] },
    { proplist: ["dir", "dir"] },
    { freeze_frame_interval: "4s" },
  ])
    expect(await run("quick_sniffer", { ...sample, ...extra })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1");
  expect(await run("quick_sniffer", { ...sample, additional_interfaces: ["lab 2"] })).toMatch(
    /^Error/,
  );
  expect(command).toHaveBeenCalledExactlyOnceWith(
    '/interface print count-only where name=lab or name="lab 2"',
    ctx,
  );
});

test("quick scopes filters to one call and projects only requested metadata", async () => {
  const mac = "02:00:00:00:00:01";
  command
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce(
      '[{".id":"*1","raw":"hidden","size":70,"src-address":"192.0.2.1"},{"size":84}]',
    );
  const result = await run("quick_sniffer", {
    ...sample,
    additional_interfaces: ["lab2"],
    direction: "tx",
    proplist: ["size"],
    freeze_frame_interval: "1s",
    ip_address: "192.0.2.0/24,!192.0.2.5",
    src_ip_address: "192.0.2.1",
    dst_ip_address: "192.0.2.2",
    ipv6_address: "2001:db8::/64",
    src_ipv6_address: "2001:db8::1",
    dst_ipv6_address: "!2001:db8::2",
    mac_address: mac,
    src_mac_address: `!${mac}/FF:FF:FF:FF:FF:FF`,
    dst_mac_address: mac,
    ip_protocol: "tcp,!udp",
    mac_protocol: "0x800",
    port: "dns,https",
    src_port: 0,
    dst_port: "53,443,!8080",
    cpu: 0,
    size: "64-100,!80",
    vlan_id: "0,4095",
    operator_between_entries: "and",
  });
  expect(result).toBe('[{"size":70},{"size":84}]');
  const cmd = command.mock.calls[1]![0];
  expect(cmd).toContain(
    "/tool sniffer quick interface=lab,lab2 duration=3s rows=20 show-frame=no freeze-frame-interval=1000ms proplist=size without-paging direction=tx",
  );
  expect(cmd).toContain(
    "ip-address=192.0.2.0/24,!192.0.2.5 src-ip-address=192.0.2.1 dst-ip-address=192.0.2.2 ipv6-address=2001:db8::/64 src-ipv6-address=2001:db8::1 dst-ipv6-address=!2001:db8::2",
  );
  expect(cmd).toContain(
    `mac-address=${mac} src-mac-address=!${mac}/FF:FF:FF:FF:FF:FF dst-mac-address=${mac}`,
  );
  expect(cmd).toContain(
    "mac-protocol=0x800 ip-protocol=tcp,!udp port=dns,https src-port=0 dst-port=53,443,!8080 vlan-id=0,4095 cpu=0 size=64-100,!80 operator-between-entries=and as-value",
  );
  expect(command).toHaveBeenCalledTimes(2);
});

test("quick handles native empty and singleton responses and keeps only the last screen", async () => {
  for (const [raw, expected] of [
    ["null", "[]"],
    ['{"size":70,"src-address":"hidden"}', '[{"size":70}]'],
  ]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(raw);
    expect(await run("quick_sniffer", sample)).toBe(expected);
  }
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("Columns: SIZE\n70\nColumns: SIZE\n70\n80");
  expect(await run("quick_sniffer", { ...sample, as_value: false, proplist: ["size"] })).toBe(
    "Columns: SIZE\n70\n80",
  );
});

test("quick suppresses malformed or failed results without retrying", async () => {
  for (const raw of ['{"size":{"raw":"hidden"}}', "[{},{}]", "failure: hidden", "invalid JSON"]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(raw);
    expect(await run("quick_sniffer", { ...sample, rows: 1 })).toMatch(/^Error:(?!.*hidden)/);
  }
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("timeout"));
  expect(await run("quick_sniffer", sample)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(10);
});

test("temporary filters require both a named interface and confirmation before replacing saved filters", async () => {
  for (const input of [
    { port: 0 },
    { direction: "any" },
    { cpu: 0, confirm: true },
    { interface: "lab" },
    { confirm: false },
    { additional_interfaces: ["lab"] },
  ])
    expect(await run("start_sniffer", input)).toMatch(/^Error/);
  await expect(run("start_sniffer", { interface: "all", confirm: true })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1");
  expect(
    await run("start_sniffer", {
      interface: "lab",
      additional_interfaces: ["missing"],
      confirm: true,
    }),
  ).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
});

test("start uses run-only filters, verifies state and never rewrites saved settings", async () => {
  command
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("false")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("true");
  expect(
    await run("start_sniffer", {
      interface: "lab",
      additional_interfaces: ["lab2"],
      confirm: true,
      direction: "tx",
      dst_ip_address: "192.0.2.2",
      ip_protocol: "icmp,!udp",
      vlan_id: "3,10",
      cpu: 0,
      size: "64-100",
      operator_between_entries: "and",
    }),
  ).toContain("started");
  expect(command.mock.calls.map(([c]) => c)).toEqual([
    "/interface print count-only where name=lab or name=lab2",
    ":put [/tool sniffer get running]",
    "/tool sniffer start interface=lab,lab2 direction=tx dst-ip-address=192.0.2.2 ip-protocol=icmp,!udp vlan-id=3,10 cpu=0 size=64-100 operator-between-entries=and",
    ":put [/tool sniffer get running]",
  ]);
});

test("start leaves active and unknown sessions alone, and state mismatches never report success", async () => {
  for (const state of ["true", "", "failure: denied"]) {
    command.mockResolvedValueOnce(state);
    expect(await run("start_sniffer")).toMatch(/^Error/);
  }
  expect(command).toHaveBeenCalledTimes(3);
  command.mockResolvedValueOnce("false").mockResolvedValueOnce("").mockResolvedValueOnce("false");
  expect(await run("start_sniffer")).toContain("start not confirmed");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(await run("stop_sniffer")).toContain("stop not confirmed");
  expect(command).toHaveBeenCalledTimes(8);
});

test("saved settings expose all CLI properties, including renamed VLAN and explicit false or zero values", async () => {
  const keys = {
    file_limit: 120,
    file_name: "",
    filter_cpu: 0,
    filter_direction: "tx",
    filter_dst_ip_address: "192.0.2.2",
    filter_dst_ipv6_address: "2001:db8::2",
    filter_dst_mac_address: "02:00:00:00:00:02",
    filter_dst_port: "dns,https",
    filter_interface: "lab,lab2",
    filter_ip_address: "192.0.2.0/24",
    filter_ip_protocol: "icmp,!udp",
    filter_ipv6_address: "2001:db8::/64",
    filter_mac_address: "02:00:00:00:00:01",
    filter_mac_protocol: "ip",
    filter_operator_between_entries: "or",
    filter_port: 443,
    filter_size: "60-100",
    filter_src_ip_address: "192.0.2.1",
    filter_src_ipv6_address: "2001:db8::1",
    filter_src_mac_address: "02:00:00:00:00:01",
    filter_src_port: 0,
    filter_stream: true,
    filter_vlan: "3,10",
    max_packet_size: 4096,
    memory_limit: "1MiB",
    memory_scroll: false,
    only_headers: true,
    quick_rows: 7,
    quick_show_frame: false,
    streaming_enabled: false,
    streaming_server: "192.0.2.3:37008",
  };
  command.mockResolvedValueOnce("2").mockResolvedValueOnce("").mockResolvedValueOnce("running=no");
  expect(await run("update_sniffer_settings", keys)).toContain("running=no");
  const parts = command.mock.calls[1]![0].split(" ");
  expect(parts.slice(0, 3)).toEqual(["/tool", "sniffer", "set"]);
  expect(parts).toHaveLength(34);
  for (const [name, value] of Object.entries(keys)) {
    const encoded =
      name === "memory_limit"
        ? "1024"
        : value === ""
          ? '""'
          : typeof value === "boolean"
            ? value
              ? "yes"
              : "no"
            : String(value);
    expect(parts).toContain(`${name.replaceAll("_", "-")}=${encoded}`);
  }
  expect(command).toHaveBeenCalledTimes(3);
});

test("saved filters clear explicitly, capacity units never depend on RouterOS suffix parsing", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("running=no");
  await run("update_sniffer_settings", {
    filter_ip_protocol: "",
    filter_vlan: "",
    filter_interface: "",
    memory_limit: "10M",
  });
  expect(command.mock.calls[0]![0]).toBe(
    '/tool sniffer set filter-interface="" filter-ip-protocol="" filter-vlan="" memory-limit=10000',
  );
  command.mockResolvedValueOnce("").mockResolvedValueOnce("failure: denied");
  expect(await run("update_sniffer_settings", { memory_limit: 10 })).toContain("read-back failed");
  expect(command).toHaveBeenCalledTimes(4);
});

test("reject invalid saved sniffer settings before writing", async () => {
  for (const input of [
    { memory_limit: "9KiB" },
    { memory_limit: "5000GiB" },
    { memory_limit: "10GB" },
    { file_limit: 9 },
    { max_packet_size: 2047 },
    { max_packet_size: 65537 },
    { quick_rows: 0 },
    { filter_vlan: 4096 },
    { filter_port: "1-3" },
    { filter_interface: "lab,,lab2" },
    { filter_ip_protocol: "any" },
    { streaming_server: "192.0.2.2:65536" },
    { streaming_server: "example.test" },
  ])
    await expect(run("update_sniffer_settings", input)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
