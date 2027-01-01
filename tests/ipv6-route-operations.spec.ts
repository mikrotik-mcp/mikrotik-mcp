import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
const caps = vi.hoisted(() => vi.fn());
vi.mock("../src/core/capability-cache", () => ({ getCapabilities: caps }));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => {
  command.mockReset();
  caps.mockReset().mockResolvedValue({ version: { major: 7, minor: 25 } });
});

test.each([
  ["list_routes", "DAc 192.0.2.0/24 ether1 0"],
  ["list_ipv6_routes", "DAc fe80::/64 ether1 0"],
  ["list_ipv6_routes", "DAc dst-address=::/0 routing-table=main"],
])("%s keeps connected routes without row numbers", async (list, row) => {
  command.mockResolvedValueOnce(
    `Flags: D - dynamic; A - active\r\nColumns: DST-ADDRESS, GATEWAY\r\n${row}`,
  );
  expect(await run(list)).toContain(row);
});

test.each([
  ["list_routes", "/ip route", "198.51.100.0/24"],
  ["list_ipv6_routes", "/ipv6 route", "2001:db8:411::/64"],
])(
  "%s supports connected routes and exact destination or gateway",
  async (list, path, exact_dst) => {
    command.mockResolvedValue("0 row");
    await run(list, {
      print_mode: "brief",
      show_ids: true,
      exact_dst,
      exact_gateway: "lab.1",
      routing_table_filter: "lab",
      distance_filter: 0,
    });
    expect(command.mock.lastCall![0]).toBe(
      `${path} print brief show-ids where dst-address="${exact_dst}" gateway="lab.1" ([:tostr $"routing-table"]="lab") distance=0`,
    );
    await run(list, { print_mode: "stats", static_only: true });
    expect(command.mock.lastCall![0]).toBe(`${path} print stats where static=yes`);
    await run(list, { print_mode: "value-list", dst_filter: "lab" });
    expect(command.mock.lastCall![0]).toBe(`${path} print value-list where dst-address~"lab"`);
    for (const args of [
      { exact_dst, dst_filter: "x" },
      { exact_gateway: "a", gateway_filter: "b" },
      { print_mode: "detail", terse: true },
      { print_mode: "value-list", show_ids: true },
    ])
      expect(await run(list, args)).toMatch(/^Error:/);
    expect(command).toHaveBeenCalledTimes(3);
  },
);

test.each([
  ["list_ip_addresses", "/ip address", "192.0.2.1/24"],
  ["list_ipv6_addresses", "/ipv6 address", "2001:db8:411::1/64"],
])(
  "%s defaults to IDs, preserves exact matches and supports compact layouts",
  async (list, path, exact_address) => {
    command.mockResolvedValue("0 row");
    await run(list);
    expect(command.mock.lastCall![0]).toBe(`${path} print show-ids`);
    await run(list, { print_mode: "detail", exact_address });
    expect(command.mock.lastCall![0]).toBe(
      `${path} print detail show-ids where address="${exact_address}"`,
    );
    await run(list, { print_mode: "value-list", interface_filter: "bridge" });
    expect(command.mock.lastCall![0]).toBe(
      `${path} print value-list where ([:tostr $"interface"]="bridge")`,
    );
    await run(list, { print_mode: "terse", show_ids: false, exact_address });
    expect(command.mock.lastCall![0]).toContain(`${path} find where address="${exact_address}"`);
    expect(command.mock.lastCall![0]).toContain(
      "print terse without-paging from=[:pick $ids 0 100]",
    );
    expect(await run(list, { print_mode: "value-list", show_ids: true })).toMatch(/^Error:/);
    expect(await run(list, { exact_address, address_filter: "lab" })).toMatch(/^Error:/);
    expect(command).toHaveBeenCalledTimes(4);
    command.mockResolvedValue("failure: no such interface");
    expect(await run(list)).toMatch(/^Error:/);
  },
);

test.each([
  ["ip", "192.0.2.1/24", "192.0.2.7"],
  ["ipv6", "2001:db8:20::1/72", "2001:db8:20::7"],
])(
  "%s address copies check overlap using the inherited mask and require an exact destination",
  async (family, source, address) => {
    const name = `add_${family}_address`,
      path = `/${family} address`,
      args = { address, interface: "lab", copy_from: "*A" };
    command
      .mockResolvedValueOnce(source)
      .mockResolvedValueOnce(`0 address=${source} interface=src`);
    expect(await run(name, args)).toContain("overlap");
    expect(command.mock.calls[0][0]).toBe(`:put [${path} get number=*A value-name=address]`);
    command.mockClear().mockResolvedValueOnce("failure: no such item");
    expect(await run(name, args)).toContain("source prefix");
    expect(command).toHaveBeenCalledOnce();
    command
      .mockClear()
      .mockResolvedValueOnce(source)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("0");
    expect(await run(name, args)).toContain("destination interface");
    expect(command.mock.calls.at(-1)?.[0]).toBe("/interface print count-only where name=lab");
    command
      .mockClear()
      .mockResolvedValueOnce(source)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0");
    expect(await run(name, args)).toContain("unconfirmed");
    expect(command.mock.calls[4][0]).toContain(`address=${address}/${source.split("/")[1]}`);
    if (family === "ipv6") expect(command.mock.calls[4][0]).toContain("advertise=no");
    expect(command.mock.calls.at(-1)?.[0]).toContain('.id=*F and ([:tostr $"interface"]="lab")');
  },
);

test.each(["ip", "ipv6"])(
  "%s address lookups distinguish a bridge from its port and preserve negated flags",
  async (family) => {
    const list = `list_${family}_addresses`;
    command.mockResolvedValue("0 row");
    await run(list, {
      interface_filter: "port",
      actual_interface: "br",
      vrf: "main",
      slave: true,
      dynamic: false,
      invalid: "no",
    });
    expect(command.mock.calls[0][0]).toContain(
      'where ([:tostr $"interface"]="port") ([:tostr $"actual-interface"]="br") ([:tostr $"vrf"]="main") !dynamic invalid=no slave',
    );
    expect(await run(list, { dynamic: false, dynamic_only: true })).toMatch(/^Error:/);
    expect(command).toHaveBeenCalledOnce();
  },
);

test.each(["ip", "ipv6"])(
  "%s address detail and deletion reject ambiguous rows and verify IDs",
  async (family) => {
    const get = `get_${family}_address`,
      remove = `remove_${family}_address`;
    const args = { address_id: family === "ip" ? "192.0.2.3/24" : "2001:db8::1/64" };
    command.mockResolvedValueOnce("*A;*B");
    expect(await run(get, args)).toContain("ambiguous");
    expect(command).toHaveBeenCalledOnce();
    command.mockResolvedValueOnce("*A").mockResolvedValueOnce("*B address=wrong");
    expect(await run(get, args)).toMatch(/^Error:/);
    command
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("")
      .mockRejectedValueOnce(new Error("offline"));
    expect(await run(remove, args)).toContain("unverified");
    expect(command.mock.calls.at(-1)?.[0]).toBe(`/${family} address print count-only where .id=*A`);
  },
);

test("IPv4 reassignments verify the saved interface by stable ID", async () => {
  const args = { address_id: "*A", interface: "lan" };
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("0");
  expect(await run("update_ip_address", args)).toContain("destination interface");
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockClear()
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("");
  expect(await run("update_ip_address", args)).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    'where .id=*A and ([:tostr $"interface"]="lan")',
  );
});

test.each([
  ["add_route", "list_routes", "/ip route", "198.51.100.0/24"],
  ["add_ipv6_route", "list_ipv6_routes", "/ipv6 route", "2001:db8:144::/64"],
])(
  "%s copies a static route and verifies only the new ID",
  async (add, list, path, dst_address) => {
    const input = { dst_address, copy_from: "*B" };
    await expect(run(add, { ...input, copy_from: "1" })).rejects.toThrow();
    expect(await run(add, { dst_address })).toContain("gateway");
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("skipped")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce(`dst-address=${dst_address}`);
    expect(await run(add, input)).toContain("No matching static");
    expect(command.mock.calls[0]?.[0]).toBe(
      `:if ([:len [${path} find where .id=*B and static=yes]] = 1) do={ :put [${path} add copy-from=*B dst-address=${dst_address}] } else={ :put "skipped" }`,
    );
    expect(
      await run(add, { ...input, type: "unicast", gateway: "lab", disabled: false }),
    ).toContain("ID: *F");
    expect(command.mock.calls[1]?.[0]).toContain("gateway=lab disabled=no !blackhole");
    expect(command.mock.calls[2]?.[0]).toBe(`${path} print detail where .id=*F and static=yes`);
    command.mockResolvedValueOnce("*1").mockResolvedValueOnce("no such item");
    expect(await run(add, { dst_address, type: "blackhole", disabled: true })).toContain(
      "readback failed",
    );
    expect(command.mock.calls[3]?.[0]).toBe(
      `:put [${path} add dst-address=${dst_address} disabled=yes blackhole]`,
    );
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("*F");
    await run(list, { show_ids: true, detail: true, static_only: true });
    expect(command.mock.calls.at(-1)?.[0]).toBe(`${path} print detail show-ids where static=yes`);
    await run(list, { show_ids: true, terse: true, distance_filter: 15 });
    expect(command.mock.calls.at(-1)?.[0]).toContain(`${path} find where distance=15`);
    expect(command.mock.calls.at(-1)?.[0]).toContain("print terse without-paging show-ids");
  },
);

test("update_ipv6_route scopes a patch to the confirmed ID without defaults", async () => {
  const input = { id: "*B", confirm: true };
  expect(await run("update_ipv6_route", input)).toMatch(/^Error/);
  expect(await run("update_ipv6_route", { ...input, comment: "x", confirm: false })).toMatch(
    /^Error/,
  );
  expect(await run("update_ipv6_route", { ...input, comment: "x", unset: ["comment"] })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("update_ipv6_route", { ...input, distance: 22, disabled: false })).toContain(
    "accepted",
  );
  expect(command.mock.calls[1]?.[0]).toBe("/ipv6 route set numbers=*B distance=22 disabled=no");
  expect(command.mock.calls[0]?.[0]).toBe(command.mock.calls[2]?.[0]);
});
test("IPv6 checks each cleared override and rejects conflicting values", async () => {
  const input = { id: "*B", confirm: true, unset: ["distance", "target-scope"] };
  expect(await run("update_ipv6_route", { ...input, target_scope: 1 })).toMatch(/^Error/);
  expect(await run("update_ipv6_route", { ...input, unset: ["distance", "distance"] })).toMatch(
    /^Error/,
  );
  await expect(run("update_ipv6_route", { ...input, unset: ["routing-table"] })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("update_ipv6_route", { ...input, comment: "keep" })).toContain("unconfirmed");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/ipv6 route set numbers=*B comment=keep !distance !target-scope",
  );
  expect(command.mock.calls[2]?.[0]).toBe(
    "/ipv6 route print count-only where .id=*B and static=yes and (!distance or distance=1) and (!target-scope or target-scope=10)",
  );
});

test("update_ipv6_route stops on missing targets and RouterOS rejection", async () => {
  const input = { id: "*B", confirm: true, unset: ["comment"] };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: no permissions");
  expect(await run("update_ipv6_route", input)).toMatch(/^Error/);
  expect(await run("update_ipv6_route", input)).toContain("rejected");
  expect(command.mock.calls[2]?.[0]).toBe('/ipv6 route set numbers=*B comment=""');
});

test.each([
  ["blackhole", "blackhole", true],
  ["unicast", "!blackhole", false],
] as const)(
  "verifies static route type %s and hardware suppression",
  async (type, flag, suppress_hw_offload) => {
    command
      .mockResolvedValueOnce("self set cmd\nchild suppress-hw-offload arg")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(
      await run("update_ipv6_route", { id: "*A", confirm: true, type, suppress_hw_offload }),
    ).toContain("accepted");
    expect(command.mock.calls[1]?.[0]).toBe(
      "/ipv6 route print count-only where .id=*A and static=yes",
    );
    expect(command.mock.calls[2]?.[0]).toBe(
      `/ipv6 route set numbers=*A ${flag} suppress-hw-offload=${suppress_hw_offload ? "yes" : "no"}`,
    );
    expect(command.mock.calls[3]?.[0]).toContain(
      `and static=yes and ${flag} and suppress-hw-offload=${suppress_hw_offload ? "yes" : "no"}`,
    );
  },
);
test("does not claim success after a failed route type readback", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("update_ipv6_route", { id: "*A", confirm: true, type: "blackhole" })).toContain(
    "unconfirmed",
  );
  expect(command).toHaveBeenCalledTimes(3);
});

test("IPv6 route lookup distinguishes lowercase IDs, quoted prefixes and empty legends", async () => {
  const header = "Flags: X - disabled, A - active, D - dynamic\r\n # DST-ADDRESS GATEWAY";
  const route_id = "2001:db8:1::/64";
  const row = `${header}\n 0 X dst-address=${route_id}`;
  command.mockResolvedValueOnce(row).mockResolvedValueOnce(row).mockResolvedValue(header);
  expect(await run("get_ipv6_route", { route_id: "*8000000a" })).toContain(row);
  expect(command.mock.calls[0]?.[0]).toBe("/ipv6 route print detail where .id=*8000000a");
  expect(await run("get_ipv6_route", { route_id })).toContain(row);
  expect(command.mock.calls[1]?.[0]).toBe(
    `/ipv6 route print detail where dst-address="${route_id}"`,
  );
  expect(await run("get_ipv6_route", { route_id })).toContain("not found");
});

test.each(["enable", "disable", "remove"])(
  "%s verifies a single static IPv6 route",
  async (action) => {
    const tool = `${action}_ipv6_route`;
    for (const route_id of ["all", "1", "*1,*2", "*1; print"])
      await expect(run(tool, { route_id })).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
    const args = { route_id: "*B" };
    command
      .mockResolvedValueOnce("skipped")
      .mockResolvedValueOnce("changed")
      .mockResolvedValueOnce("failure: no such item")
      .mockResolvedValueOnce("changed")
      .mockResolvedValueOnce(action === "remove" ? "0" : "1");
    expect(await run(tool, args)).toContain("not found");
    expect(command).toHaveBeenCalledTimes(1);
    expect(await run(tool, args)).toContain("did not match");
    expect(await run(tool, args)).toContain(`${action}d.`);
    const match = "/ipv6 route find where .id=*B and static=yes";
    expect(command.mock.calls[0]?.[0]).toContain(
      `:if ([:len [${match}]]=1) do={ /ipv6 route ${action === "remove" ? "remove numbers=*B" : `set numbers=*B disabled=${action === "disable" ? "yes" : "no"}`}`,
    );
    expect(command.mock.lastCall?.[0]).toBe(
      `:put [:len [${match}${action === "remove" ? "" : action === "disable" ? " and disabled" : " and !disabled"}]]`,
    );
  },
);

test.each([
  ["list_routes", "/ip route"],
  ["list_ipv6_routes", "/ipv6 route"],
])("RouterOS 6 %s keeps stable IDs and flags", async (list, path) => {
  caps.mockResolvedValue({ version: { major: 6 } });
  command.mockResolvedValue("*A disabled=true");
  await run(list, {
    print_mode: "detail",
    show_ids: true,
    distance_filter: 0,
    routing_table_filter: "main",
  });
  const script = command.mock.lastCall![0];
  expect(script).toContain(
    `${path} print detail as-value where ${path === "/ip route" ? "!routing-mark " : ""}distance=0`,
  );
  expect(script).toContain(`[:tostr [${path} get $item]]`);
  await run(list, { print_mode: "terse", show_ids: true });
  expect(command.mock.lastCall![0]).toContain(
    "print terse without-paging as-value from=[:pick $ids 0 100]",
  );
  expect(await run(list, { print_mode: "stats" })).toContain("RouterOS 6 lacks");
  if (path === "/ipv6 route") {
    expect(await run(list, { print_mode: "value-list" })).toContain("RouterOS 6 lacks");
    expect(await run(list, { routing_table_filter: "lab" })).toContain("No IPv6 routes");
  }
  expect(command).toHaveBeenCalledTimes(2);
});

test("RouterOS 6 IPv6 routes accept main and verify implicit unicast", async () => {
  caps.mockResolvedValue({ version: { major: 6 } });
  const dst_address = "2001:db8:1::/64",
    args = { id: "*B", confirm: true };
  for (const input of [
    { routing_table: "lab" },
    { type: "blackhole" },
    { vrf_interface: "lab" },
    { pref_src: "::1" },
  ]) {
    expect(await run("add_ipv6_route", { dst_address, gateway: "lab", ...input })).toMatch(
      /^Error:/,
    );
    expect(await run("update_ipv6_route", { ...args, ...input })).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce(`dst-address=${dst_address}`)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValue("1");
  expect(
    await run("add_ipv6_route", { dst_address, gateway: "lab", routing_table: "main" }),
  ).toContain("successfully");
  expect(command.mock.calls[0]?.[0]).not.toMatch(/routing-(mark|table)/);
  expect(
    await run("update_ipv6_route", { ...args, routing_table: "main", type: "unicast" }),
  ).toContain("accepted");
  expect(command.mock.lastCall?.[0]).toContain("and (type=unicast or !type)");
  expect(await run("update_ipv6_route", { ...args, routing_table: "main" })).toContain("already");
  expect(command.mock.lastCall?.[0]).toContain("print count-only");
});

test.each(["/ip/route", "/ipv6/route"])(
  "%s inventory on RouterOS 6 reads flags and the main table",
  async (menu) => {
    caps.mockResolvedValue({ version: { major: 6 } });
    const filters = [{ field: "routing-table", value: "main" }];
    command.mockResolvedValueOnce("1\n2:*B,\n4:true,\n0:,\n").mockResolvedValueOnce("value=");
    const result = await run("read_routeros_table", {
      menu,
      fields: ["disabled", "routing-table"],
      filters,
    });
    expect(JSON.parse(z.string().parse(result)).rows).toEqual([
      { ".id": "*B", disabled: "true", "routing-table": "main" },
    ]);
    expect(command.mock.lastCall![0]).toContain(
      `find where ${menu === "/ip/route" ? "!routing-mark" : "true"}`,
    );
    expect(command.mock.lastCall![0]).toContain("get number=$ref");
    expect(
      await run("read_routeros_table", { menu, id: "*B", value_name: "routing-table" }),
    ).toContain('"routing-table":"main"');
    expect(command.mock.lastCall![0]).toContain(
      menu === "/ip/route" ? "value-name=routing-mark" : "value=main",
    );
  },
);
