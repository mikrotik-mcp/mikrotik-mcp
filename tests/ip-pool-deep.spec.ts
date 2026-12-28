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
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*F name=clients");
  expect(
    await call("update_ip_pool", { name: "clients", next_pool: "", comment: "managed" }),
  ).toContain("updated successfully");
  expect(execute.mock.calls[1][0]).toBe("/ip pool set numbers=*F next-pool=none comment=managed");
  expect(execute.mock.calls[2][0]).toContain("where .id=*F and name=clients");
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
    execute.mockResolvedValueOnce("*F").mockResolvedValueOnce("*FF name=clients");
    expect(await call(tool, { name: "clients", ranges: "192.0.2.1", next_pool: "" })).toContain(
      "unverified",
    );
    expect(execute.mock.calls[0][0]).toContain("next-pool=none");
    expect(execute.mock.calls[1][0]).toContain("where .id=*F and name=clients");
  },
);
test("pool update rejects conflicting resets and ambiguous rows", async () => {
  const input = { name: "clients", unset: ["next_pool", "comment"] };
  expect(await call("update_ip_pool", { ...input, comment: "x" })).toContain("same property");
  expect(execute).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce("*1;*2").mockResolvedValueOnce("*1");
  expect(await call("update_ip_pool", input)).toContain("ambiguous");
  expect(await call("update_ip_pool", input)).toContain("unverified");
  expect(execute.mock.calls[2][0]).toBe('/ip pool set numbers=*1 next-pool=none comment=""');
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
