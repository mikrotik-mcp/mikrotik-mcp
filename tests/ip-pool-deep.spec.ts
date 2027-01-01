import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { ipv6PoolTools } from "../src/tools/ipv6-pool";
import { dhcpTools } from "../src/tools/dhcp";
import { ipPoolTools } from "../src/tools/ip-pool";

const execute = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: execute }));

const ctx = { device: "lab", info: vi.fn() };
async function call(name: string, args: Record<string, unknown>) {
  const tool = [...ipPoolTools, ...ipv6PoolTools, ...dhcpTools].find(
    (entry) => entry.name === name,
  );
  if (!tool) throw new Error(`${name} missing`);
  return tool.handler(z.object(tool.inputSchema!).parse(args) as never, ctx as never);
}

beforeEach(() => {
  execute.mockReset();
  execute.mockResolvedValue("");
});

test("creation reports a router rejection", async () => {
  execute.mockResolvedValueOnce("failure: invalid range");
  expect(await call("create_ip_pool", { name: "bad", ranges: "bad" })).toContain(
    "Failed to create",
  );
});

test("update does not send a no-op and can clear the next-pool chain", async () => {
  expect(await call("update_ip_pool", { name: "clients" })).toBe("No updates specified.");
  expect(execute).not.toHaveBeenCalled();
  execute
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*F name=clients");
  expect(
    await call("update_ip_pool", { name: "clients", next_pool: "", comment: "managed" }),
  ).toContain("updated successfully");
  expect(execute.mock.calls[2][0]).toBe("/ip pool set numbers=*F next-pool=none comment=managed");
  expect(execute.mock.calls[3][0]).toContain("where .id=*F and name=clients and !next-pool");
});

test("remove refuses an occupied pool before any delete", async () => {
  execute.mockResolvedValueOnce("*A").mockResolvedValueOnce("2");
  expect(await call("remove_ip_pool", { name: "clients" })).toContain(
    "addresses are currently in use",
  );
  expect(execute.mock.calls.some((args) => String(args[0]).includes("/ip pool remove"))).toBe(
    false,
  );
});

test("expansion appends to the native range array without interpreting comments or line breaks", async () => {
  const input = { name: "clients", additional_ranges: "192.0.2.1-192.0.2.2, 198.51.100.0/28" };
  execute
    .mockResolvedValueOnce("missing")
    .mockResolvedValueOnce("name=clients")
    .mockResolvedValueOnce(
      "expanded\r\n*F ;;; ranges=wrong\r\n name=clients ranges=192.0.2.1-192.0.2.2,\r\n 198.51.100.0/28",
    );
  expect(await call("expand_ip_pool", input)).toContain("not found");
  expect(await call("expand_ip_pool", input)).toContain("unconfirmed");
  expect(await call("expand_ip_pool", input)).toContain("updated successfully");
  const cmd = execute.mock.calls[2][0];
  expect(cmd).toContain(":local old [/ip pool get $ids ranges]");
  expect(cmd).toContain('($old,[:toarray "192.0.2.1-192.0.2.2,198.51.100.0/28"])');
  expect(cmd).toContain("/ip pool set numbers=$ids ranges=$merged");
  expect(
    await call("expand_ip_pool", { ...input, additional_ranges: "192.0.2.2-192.0.2.1" }),
  ).toContain("ordered ranges");
  expect(execute).toHaveBeenCalledTimes(3);
});
test.each(["create_ip_pool", "create_dhcp_pool"])(
  "%s verifies the returned ID and name",
  async (tool) => {
    execute
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("*FF name=clients");
    expect(await call(tool, { name: "clients", ranges: "192.0.2.1", next_pool: "" })).toContain(
      "unverified",
    );
    expect(execute.mock.calls[1][0]).toContain("next-pool=none");
    expect(execute.mock.calls[2][0]).toContain("where .id=*F and name=clients and !next-pool");
  },
);
test("pool update rejects conflicting resets and ambiguous rows", async () => {
  const input = { name: "clients", unset: ["next_pool", "comment"] };
  expect(await call("update_ip_pool", { ...input, comment: "x" })).toContain("same property");
  expect(execute).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce("*1;*2").mockResolvedValueOnce("*1").mockResolvedValueOnce("0");
  expect(await call("update_ip_pool", input)).toContain("ambiguous");
  expect(await call("update_ip_pool", input)).toContain("unverified");
  expect(execute.mock.calls[3][0]).toBe('/ip pool set numbers=*1 next-pool=none comment=""');
});
test("removal checks linked pools and confirms the same ID is gone", async () => {
  for (const next of ["1", "0"]) {
    execute
      .mockResolvedValueOnce("*B")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce(next);
    if (next === "0") execute.mockResolvedValueOnce("").mockResolvedValueOnce("1");
    expect(await call("remove_ip_pool", { name: "clients" })).toContain(
      next === "1" ? "next-pool" : "unconfirmed",
    );
  }
  expect(execute.mock.calls[3][0]).toBe("/ip pool print count-only where next-pool=*B");
  expect(execute.mock.calls.at(-1)?.[0]).toBe("/ip pool print count-only where .id=*B");
});
test("counts usage by ID without parsing printed names", async () => {
  await call("list_ip_pools", { include_used: true, name_filter: "local" });
  expect(execute).toHaveBeenCalledOnce();
  expect(execute.mock.calls[0][0]).toContain('/ip pool find where name~"local"');
  expect(execute.mock.calls[0][0]).toContain("/ip pool used find where pool=$id");
});
test("allocation filters use owner and info on IPv4 and IPv6", async () => {
  await call("list_ip_pool_used", {
    mac_filter: "aa-bb",
    owner_filter: "DHCP",
    address_filter: "192.0.2.",
    info_filter: "00",
  });
  expect(execute.mock.calls[0][0]).toBe(
    '/ip pool used print where address~"192[.]0[.]2[.]" and owner="DHCP" and info~"AA:BB" and info~"00"',
  );
  expect(await call("list_ip_pool_used", { mac_filter: "aa", owner_filter: "PPP" })).toContain(
    "only applies",
  );
  await call("list_ipv6_pool_used", {
    pool_filter: "pd",
    prefix_filter: "2001:db8",
    owner_filter: "Address",
    info_filter: "ether3",
  });
  expect(execute.mock.calls[1][0]).toBe(
    '/ipv6 pool used print where pool~"pd" and prefix~"2001:db8" and owner="Address" and info~"ether3"',
  );
});

test.each(["create_ip_pool", "create_dhcp_pool"])(
  "%s resolves exact pool links and rejects shadowed clears",
  async (tool) => {
    const base = { name: "clients", ranges: "192.0.2.0/28" };
    execute
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*C")
      .mockResolvedValueOnce("*B")
      .mockResolvedValueOnce("*B name=clients");
    expect(await call(tool, { ...base, next_pool: "Back" })).toContain("complete name");
    expect(await call(tool, { ...base, next_pool: "" })).toContain("pool named none");
    expect(execute.mock.calls.map(([s]) => s)).toEqual([
      ":put [/ip pool find where name=Back]",
      "/ip pool print count-only where name=none",
    ]);
    expect(await call(tool, { ...base, next_pool: "Backup" })).toContain("success");
    expect(execute.mock.calls[3][0]).toContain("next-pool=*C");
    expect(execute.mock.calls[4][0]).toContain("and next-pool=*C");
  },
);
test("a pool cannot point to itself and a stale IPv6 pool read cannot confirm a write", async () => {
  execute.mockResolvedValueOnce("*A").mockResolvedValueOnce("*A");
  expect(await call("update_ip_pool", { name: "p", next_pool: "*a" })).toContain("itself");
  expect(execute).toHaveBeenCalledTimes(2);
  execute.mockResolvedValueOnce("*1").mockResolvedValueOnce("*10 name=child");
  expect(
    await call("create_ipv6_pool", { name: "child", from_pool: "pending", prefix_length: 64 }),
  ).toMatch(/^Error:/);
  expect(execute.mock.lastCall?.[0]).toContain(
    "show-ids where .id=*1 and name=child and prefix-length=64 and from-pool=pending",
  );
});
test.each(["ip", "ipv6"])(
  "%s pool allocation terse uses bounded IDs without unsupported from",
  async (family) => {
    const tool = `list_${family}_pool_used`;
    await call(tool, { print_mode: "terse", pool_name: "Home", exact_info: "Lease" });
    expect(execute.mock.lastCall?.[0]).toContain(
      'find where ([:tostr $"pool"]="Home") and info="Lease"',
    );
    expect(execute.mock.lastCall?.[0]).toContain(
      "print terse without-paging where .id in [:pick $ids 0 100]",
    );
    expect(await call(tool, { exact_info: "x", info_filter: "y" })).toMatch(/^Error:/);
    expect(execute).toHaveBeenCalledOnce();
  },
);
test("stable pool IDs stay native in both allocation menus and pool links", async () => {
  for (const tool of ["list_ip_pool_used", "list_ipv6_pool_used"]) {
    await call(tool, { pool_name: "*C" });
    expect(execute.mock.lastCall?.[0]).toContain('where pool="*C"');
  }
  await call("list_ip_pools", { next_pool: "*A" });
  expect(execute.mock.lastCall?.[0]).toContain('where next-pool="*A"');
});
test("pool layouts keep zero counters, upstream filters and the assigned prefix separate", async () => {
  await call("list_ip_pools", {
    print_mode: "brief",
    show_ids: true,
    used: 0,
    next_pool: "Backup",
    exact_name: "First",
  });
  expect(execute.mock.lastCall?.[0]).toBe(
    '/ip pool print brief show-ids where name="First" ([:tostr $"next-pool"]="Backup") used=0',
  );
  await call("list_ipv6_pools", {
    print_mode: "detail",
    from_pool: "wan",
    actual_prefix: "2001:db8::/56",
    inactive: false,
    dynamic: "no",
  });
  expect(execute.mock.lastCall?.[0]).toBe(
    '/ipv6 pool print detail where actual-prefix="2001:db8::/56" from-pool="wan" dynamic=no !inactive',
  );
  expect(await call("list_ip_pools", { include_used: true, print_mode: "brief" })).toMatch(
    /^Error:/,
  );
  expect(await call("list_ipv6_pools", { name_filter: "lab", exact_name: "lab" })).toMatch(
    /^Error:/,
  );
  expect(await call("list_ipv6_pool_used", { pool_filter: "p", pool_name: "p" })).toMatch(
    /^Error:/,
  );
  expect(execute).toHaveBeenCalledTimes(2);
});

test.each(["ip", "ipv6"])(
  "%s pool readback matches the complete hexadecimal ID regardless of case",
  async (family) => {
    const tool = `update_${family}_pool`;
    const args = { name: "lan", comment: "test" };
    execute
      .mockResolvedValueOnce("*a")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("*A name=lan");
    expect(await call(tool, args)).toContain("success");
    execute
      .mockResolvedValueOnce("*a")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("*A0 name=lan");
    expect(await call(tool, args)).toContain("unverified");
  },
);
test("IPv6 pool copies can inherit the delegation length and verify their replacement prefix", async () => {
  const input = { name: "copy", prefix: "2001:0db8:1::/48" };
  expect(await call("create_ipv6_pool", input)).toContain("prefix_length");
  await expect(
    call("create_ipv6_pool", { ...input, prefix: "2001:db8:1::1/48", prefix_length: 64 }),
  ).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
  execute
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*a")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A name=copy");
  expect(await call("create_ipv6_pool", { ...input, copy_from: "*1" })).toContain("verified");
  expect(execute.mock.calls[1][0]).not.toContain("prefix-length");
  expect(execute.mock.lastCall?.[0]).toContain('prefix="2001:db8:1::/48"');
});
test("IPv6 pools explicitly clear address lists and check the stored empty list", async () => {
  const name = "lab";
  await expect(call("update_ipv6_pool", { name, address_lists: "a,,b" })).rejects.toThrow();
  expect(
    await call("update_ipv6_pool", { name, address_lists: "a", unset: ["address-lists"] }),
  ).toContain("both set and clear");
  expect(execute).not.toHaveBeenCalled();
  execute
    .mockResolvedValueOnce("child address-lists arg")
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*B name=lab");
  expect(await call("update_ipv6_pool", { name, unset: ["address_lists"] })).toContain("success");
  expect(execute.mock.calls[2][0]).toContain('address-lists=""');
  expect(execute.mock.lastCall?.[0]).toContain('[:tostr $"address-lists"]=""');
});
