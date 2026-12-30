import { profileTools } from "../src/tools/tool-profile";
import { ipServiceTools } from "../src/tools/ip-service";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { addressListTools } from "../src/tools/address-list";
import { bridgeFirewallTools } from "../src/tools/bridge-firewall";
import { interfaceTools } from "../src/tools/interfaces";
import { ipSettingsTools } from "../src/tools/ip-settings";
import { dedicatedToolHintForCommand } from "../src/tools/raw-command";

const { run } = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: run }));

const ctx: ToolContext = { device: "home-ax3", info: vi.fn(), error: vi.fn() };

function invokeFrom(mod: typeof interfaceTools, name: string, args: Record<string, unknown> = {}) {
  const entry = mod.find((t) => t.name === name)!;
  const parsed = z.object(entry.inputSchema ?? {}).parse(args);
  return entry.handler(parsed, ctx);
}

beforeEach(() => {
  run.mockReset();
});

describe("CPU profiling", () => {
  const profile = (args: Record<string, unknown>) => invokeFrom(profileTools, "profile_cpu", args);
  test.each(["total", "all", 0, "1"])("checks the device before selecting cpu %s", async (cpu) => {
    run.mockResolvedValueOnce("2\r\n").mockResolvedValueOnce("total 5%");
    await profile({ cpu, freeze_frame_interval: 0.02 });
    expect(run).toHaveBeenNthCalledWith(1, ":put [/system resource get cpu-count]", ctx);
    expect(run).toHaveBeenNthCalledWith(
      2,
      `/tool profile duration=5s cpu=${String(cpu)} freeze-frame-interval=20ms`,
      ctx,
    );
  });
  test("single-core routers use the only available view", async () => {
    run.mockResolvedValueOnce("1").mockResolvedValueOnce("total 4%");
    await profile({ cpu: "0" });
    expect(run).toHaveBeenLastCalledWith("/tool profile duration=5s", ctx);
  });
  test("returns the final public sample for single and multi-row profiles", async () => {
    const input = { duration: 2, as_value: true, without_paging: true };
    run.mockResolvedValueOnce('{".id":"*1","name":"total","usage":0}');
    expect(await profile(input)).toBe('{"name":"total","usage":0}');
    expect(run.mock.calls[0]?.[0]).toContain("[/tool profile duration=2s without-paging as-value]");
    run.mockResolvedValueOnce('[{"cpu":0,"name":"kernel","usage":5},{"name":"cpu0","usage":5}]');
    expect(JSON.parse(z.string().parse(await profile(input)))).toEqual([
      { name: "kernel", cpu: 0, usage: 5 },
      { name: "cpu0", usage: 5 },
    ]);
    for (const bad of ["null", "failure: unsupported", '{"other":"unrequested"}']) {
      run.mockResolvedValueOnce(bad);
      expect(await profile(input)).toMatch(/^Error:/);
    }
  });
  test("unknown or nonexistent cores never start a misleading sample", async () => {
    run.mockResolvedValueOnce("2").mockResolvedValueOnce("failure: no count");
    expect(await profile({ cpu: "2" })).toContain("Error:");
    expect(await profile({ cpu: "all" })).toContain("Error:");
    expect(run).toHaveBeenCalledTimes(2);
  });
  test("rejects malformed core and frame options before I/O", async () => {
    for (const cpu of ["cpu0", "1,2", -1, 0.5]) expect(() => profile({ cpu })).toThrow();
    for (const freeze_frame_interval of [0.019, 0.0201, 30.001])
      expect(() => profile({ freeze_frame_interval })).toThrow();
    expect(await profile({ duration: 1, freeze_frame_interval: 2 })).toContain("Error:");
    expect(run).not.toHaveBeenCalled();
  });
});

describe("new dedicated interface tools (worst-case & corner-case first)", () => {
  test("monitor_interface_traffic passes multiple names as one RouterOS array expression", async () => {
    run.mockResolvedValueOnce("name: ether3 wg-gre-nl2\nrx-bits-per-second: 5.6Mbps 915kbps");
    const result = await invokeFrom(interfaceTools, "monitor_interface_traffic", {
      interfaces: [" ether3 ", "wg-gre-nl2"],
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(
      '/interface monitor-traffic ("ether3","wg-gre-nl2") once',
      ctx,
    );
    expect(result).toContain("name: ether3 wg-gre-nl2");
  });

  test("monitor_interface_traffic rejects empty array, trims whitespace, quotes special names, and surfaces RouterOS errors", async () => {
    const entry = interfaceTools.find((t) => t.name === "monitor_interface_traffic")!;
    const schema = z.object(entry.inputSchema ?? {});
    expect(schema.safeParse({ interfaces: [] }).success).toBe(false);
    expect(schema.safeParse({ interfaces: [""] }).success).toBe(false);

    expect(
      await invokeFrom(interfaceTools, "monitor_interface_traffic", {
        interfaces: ["ether1", " "],
      }),
    ).toContain("blank entries");
    // Whitespace-only entries
    expect(
      await invokeFrom(interfaceTools, "monitor_interface_traffic", { interfaces: ["   "] }),
    ).toContain("Provide at least one interface name");
    expect(run).not.toHaveBeenCalled();

    // RouterOS error
    run.mockResolvedValueOnce("input does not match any value of interface");
    const errRes = await invokeFrom(interfaceTools, "monitor_interface_traffic", {
      interfaces: ["nonexistent"],
    });
    expect(errRes).toContain("Failed to monitor interface traffic");

    // Empty output
    run.mockResolvedValueOnce("");
    const emptyRes = await invokeFrom(interfaceTools, "monitor_interface_traffic", {
      interfaces: ["ether3"],
    });
    expect(emptyRes).toContain("No traffic data returned");
    expect(run).toHaveBeenLastCalledWith('/interface monitor-traffic "ether3" once', ctx);

    // Happy path with special characters (<ovpn-ali>)
    run.mockResolvedValueOnce("rx-bits-per-second: 1.2Mbps");
    const okRes = await invokeFrom(interfaceTools, "monitor_interface_traffic", {
      interfaces: ["wifi 5GHz", "<ovpn-ali>", 'a",b$1'],
    });
    expect(run).toHaveBeenLastCalledWith(
      String.raw`/interface monitor-traffic ("wifi 5GHz","<ovpn-ali>","a\",b\$1") once`,
      ctx,
    );
    expect(okRes).toContain('INTERFACE TRAFFIC (wifi 5GHz, <ovpn-ali>, a",b$1)');
  });

  test("get_ethernet_stats handles errors, empty output, and exact/partial quoting", async () => {
    run.mockResolvedValueOnce("bad command name ethernet");
    expect(await invokeFrom(interfaceTools, "get_ethernet_stats", { name: "ether3" })).toContain(
      "Failed to get ethernet stats",
    );

    run.mockResolvedValueOnce("");
    expect(await invokeFrom(interfaceTools, "get_ethernet_stats", { name: "ether99" })).toContain(
      "No Ethernet interface stats found",
    );

    run.mockResolvedValueOnce("rx-bytes: 1000");
    const res = await invokeFrom(interfaceTools, "get_ethernet_stats", {
      name: 'ether "3"',
      name_filter: "ether",
    });
    expect(run).toHaveBeenLastCalledWith(
      '/interface ethernet print stats where name="ether \\"3\\"" name~"ether"',
      ctx,
    );
    expect(res).toContain("ETHERNET STATS:");
  });

  test("list_interface_lists and list_interface_list_members handle empty output and filters", async () => {
    run.mockResolvedValueOnce("");
    expect(
      await invokeFrom(interfaceTools, "list_interface_lists", { name_filter: "MISSING" }),
    ).toContain("No interface lists found");

    run.mockResolvedValueOnce("0 name=WAN");
    const lists = await invokeFrom(interfaceTools, "list_interface_lists", { name_filter: "WAN" });
    expect(run).toHaveBeenLastCalledWith('/interface list print where name~"WAN"', ctx);
    expect(lists).toContain("INTERFACE LISTS:");

    run.mockResolvedValueOnce("");
    expect(
      await invokeFrom(interfaceTools, "list_interface_list_members", {
        list_filter: "FIBER_OVPN",
        dynamic_only: true,
      }),
    ).toContain("No interface list members found");
    expect(run).toHaveBeenLastCalledWith(
      '/interface list member print where list~"FIBER_OVPN" dynamic=yes',
      ctx,
    );
  });
});

describe("enhanced filters & parity fixes from raw-command audit", () => {
  test("list_address_lists supports count_only for large lists without dumping entries", async () => {
    run.mockResolvedValueOnce("1758\r\n");
    const res = await invokeFrom(addressListTools, "list_address_lists", {
      list_filter: "IR",
      count_only: true,
    });
    expect(run).toHaveBeenCalledWith(
      '/ip firewall address-list print count-only where list~"IR"',
      ctx,
    );
    expect(res).toBe("FIREWALL ADDRESS-LISTS COUNT: 1758");
  });

  test("list_firewall_connections validates port bounds and filters by dst_port_filter & src_port_filter", async () => {
    const entry = ipSettingsTools.find((t) => t.name === "list_firewall_connections")!;
    const schema = z.object(entry.inputSchema ?? {});
    expect(schema.safeParse({ dst_port_filter: 0 }).success).toBe(false);
    expect(schema.safeParse({ dst_port_filter: 70000 }).success).toBe(false);

    run.mockResolvedValueOnce("9\r\n");
    const cnt = await invokeFrom(ipSettingsTools, "list_firewall_connections", {
      protocol_filter: "udp",
      dst_port_filter: 1194,
      count_only: true,
    });
    expect(run).toHaveBeenCalledWith(
      '/ip firewall connection print count-only where protocol="udp" dst-port=1194',
      ctx,
    );
    expect(cnt).toBe("FIREWALL CONNECTIONS COUNT: 9");
  });

  test("create_bridge_filter_rule forwards in_interface_list and place_before and returns exact :put .id", async () => {
    run
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*A\r\n")
      .mockResolvedValueOnce("0 chain=input action=mark-packet in-interface-list=FIBER_WIFI");
    const res = await invokeFrom(bridgeFirewallTools, "create_bridge_filter_rule", {
      chain: "input",
      action: "mark-packet",
      in_bridge: "bridge",
      in_interface_list: "FIBER_WIFI",
      mac_protocol: "ip",
      new_packet_mark: "wifi-fiber-ingress",
      place_before: "*2",
    });
    expect(run).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("in-interface-list=FIBER_WIFI"),
      ctx,
    );
    expect(run).toHaveBeenNthCalledWith(2, expect.stringContaining("place-before=*2"), ctx);
    expect(res).toContain("id *A");
  });

  test("dedicatedToolHintForCommand maps every audited raw command to real existing tools", () => {
    expect(dedicatedToolHintForCommand("/interface/monitor-traffic ether3 once")).toContain(
      "monitor_interface_traffic",
    );
    expect(dedicatedToolHintForCommand("/interface/list/member/print")).toContain(
      "list_interface_list_members",
    );
    expect(dedicatedToolHintForCommand("/interface/ethernet/print stats")).toContain(
      "get_ethernet_stats",
    );
    expect(
      dedicatedToolHintForCommand(
        "/queue/interface/set [find interface=ether3] queue=only-hardware-queue",
      ),
    ).toContain("update_queue_interface");
    expect(dedicatedToolHintForCommand("/tool/profile duration=2")).toContain("profile_cpu");
    expect(dedicatedToolHintForCommand("/system/routerboard/print")).toContain("get_routerboard");
  });
});

test("management inspection scopes the port and service reads to static selections", async () => {
  run
    .mockResolvedValueOnce('[{"name":"br1","vlan-filtering":true}]')
    .mockResolvedValueOnce("use-ip-firewall: yes")
    .mockResolvedValueOnce('[{"interface":"ether1","pvid":100}]')
    .mockResolvedValueOnce('[{"name":"ssh","address":"192.0.2.0/24"}]');
  const out = await invokeFrom(ipServiceTools, "inspect_management_access", {
    bridge: "br1",
    service: "ssh",
  });
  expect(JSON.parse(out as string)).toMatchObject({
    settings: { "use-ip-firewall": "yes" },
    ports: [{ interface: "ether1" }],
    allowed_sources: "192.0.2.0/24",
  });
  expect(run.mock.calls[2][0]).toContain("where bridge=br1");
  expect(run.mock.calls[3][0]).toContain("where name=ssh and !dynamic");
});

test("clearing service restrictions is explicit and preview never writes", async () => {
  const input = { name: "ssh", clear_address: true };
  expect(await invokeFrom(ipServiceTools, "set_ip_service", { ...input, preview: true })).toContain(
    'address=""',
  );
  expect(
    await invokeFrom(ipServiceTools, "set_ip_service", { ...input, address: "192.0.2.0/24" }),
  ).toContain("Cannot");
  expect(run).not.toHaveBeenCalled();
  run.mockResolvedValueOnce("0 name=ssh");
  expect(await invokeFrom(ipServiceTools, "set_ip_service", input)).toContain("alternate access");
  expect(run).toHaveBeenCalledOnce();
});

test("bridge creation never guesses a missing ID", async () => {
  run.mockResolvedValueOnce("");
  expect(
    await invokeFrom(bridgeFirewallTools, "create_bridge_filter_rule", {
      chain: "mgmt",
      action: "drop",
    }),
  ).toContain("Do not retry");
  expect(run).toHaveBeenCalledOnce();
});

test("service inspection also resolves available-from when address is omitted", async () => {
  run
    .mockResolvedValueOnce('[{"name":"br1"}]')
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("[]")
    .mockResolvedValueOnce('[{"name":"ssh"}]')
    .mockResolvedValueOnce('[{"name":"ssh","available-from":"192.0.2.0/24"}]');
  const out = await invokeFrom(ipServiceTools, "inspect_management_access", {
    bridge: "br1",
    service: "ssh",
  });
  expect(JSON.parse(out as string).allowed_sources).toBe("192.0.2.0/24");
});

test("IPv4 address list IDs stay tied to filtered, reordered and dynamic entries", async () => {
  const list = (args: Record<string, unknown>) =>
    invokeFrom(addressListTools, "list_address_lists", {
      list_filter: "lab",
      show_ids: true,
      ...args,
    });
  const first = "*1 list=lab address=192.0.2.1 dynamic=no";
  const second = "*2 list=lab address=192.0.2.2 dynamic=no";
  for (const rows of [
    [first, second],
    [second, first],
  ]) {
    run.mockResolvedValueOnce(rows.join("\n"));
    expect(await list({ detail: true })).toContain(rows.join("\n"));
    expect(run.mock.lastCall?.[0]).toBe(
      '/ip firewall address-list print detail show-ids where list~"lab"',
    );
  }
  run
    .mockResolvedValueOnce(second)
    .mockResolvedValueOnce("0 list=lab address=192.0.2.2")
    .mockResolvedValueOnce("*3 D lab 192.0.2.3")
    .mockResolvedValueOnce("");
  expect(await list({ address_filter: "192.0.2.2" })).toContain("*2");
  expect(run.mock.lastCall?.[0]).toContain('show-ids where list~"lab" address~"192.0.2.2"');
  expect(
    await invokeFrom(addressListTools, "get_address_list_entry", { entry_id: "*2" }),
  ).toContain("192.0.2.2");
  expect(run.mock.lastCall?.[0]).toContain('where .id="*2"');
  expect(await list({ dynamic_only: true })).toContain("*3 D");
  expect(run.mock.lastCall?.[0]).toContain("dynamic=yes");
  expect(await list({ address_filter: "missing" })).toContain("No address-list entries");
});
