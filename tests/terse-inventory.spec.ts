import { expect, test, vi } from "vite-plus/test";
import { moduleCatalog } from "../src/tools";
import { z } from "zod";
const cmd = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: cmd }));
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({ arch: "arm64", version: null }),
  peekCapabilities: () => undefined,
}));
function call(name: string, args: Record<string, unknown>) {
  const t = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return t.handler(z.object(t.inputSchema ?? {}).parse(args) as never, {
    info: vi.fn(),
    error: vi.fn(),
  });
}
test.each(["list_routes", "list_interfaces", "list_containers", "get_system_health"])(
  "%s preserves terse layout with bounded redaction",
  async (name) => {
    cmd.mockResolvedValueOnce(
      `0 R name="two words" password="secret"${
        name === "list_containers" ? ' env="TOKEN=secret"' : ""
      }${"x".repeat(20000)}`,
    );
    const out = await call(name, { terse: true });
    expect(out).toContain('0 R name="two words"');
    expect(out).not.toContain("secret");
    expect(out).toContain("# truncated");
    expect(cmd.mock.calls.at(-1)?.[0]).toContain(
      "print terse without-paging from=[:pick $ids 0 100]",
    );
  },
);
test.each(["0", "1", "42"])(
  "count %s shares log predicates without reading bodies",
  async (count) => {
    const opts = {
      topics: "info,error",
      prefix_filter: "test",
      message_filter: "event",
      time_filter: "1h",
      print_as: "detail",
    };
    cmd.mockResolvedValueOnce("rows").mockResolvedValueOnce(count);
    await call("get_logs", opts);
    expect(await call("get_logs", { ...opts, count_only: true })).toBe(count);
    expect(cmd.mock.calls.at(-1)?.[0]).toBe(
      cmd.mock.calls.at(-2)?.[0].replace("print detail", "print count-only"),
    );
  },
);

test("route and membership IDs stay attached to their own rows", async () => {
  const routes =
    "*A As dst-address=192.0.2.0/24 routing-table=main\n*B As dst-address=192.0.2.0/24 routing-table=blue";
  cmd.mockResolvedValueOnce(routes);
  expect(
    await call("list_routes", { terse: true, show_ids: true, dst_filter: "192.0.2.0/24" }),
  ).toBe(routes);
  expect(cmd.mock.lastCall?.[0]).toContain("print terse without-paging show-ids");
  for (const rows of [
    ["*2 D WAN ppp1", "*1 WAN ether1"],
    ["*1 WAN ether1", "*2 D WAN ppp1"],
  ]) {
    cmd.mockResolvedValueOnce(rows.join("\n"));
    expect(
      await call("list_interface_list_members", { show_ids: true, list_filter: "WAN" }),
    ).toContain(rows.join("\n"));
    expect(cmd.mock.lastCall?.[0]).toBe('/interface list member print show-ids where list~"WAN"');
  }
});
test("IPv6 ID matches are directional and exact", async () => {
  cmd.mockResolvedValueOnce("*F chain=forward");
  expect(
    await call("list_ipv6_filter_rules", {
      show_ids: true,
      in_interface: "WAN.1",
      out_interface: "LAN",
    }),
  ).toContain("*F");
  expect(cmd.mock.lastCall?.[0]).toBe(
    '/ipv6 firewall filter print show-ids where in-interface="WAN.1" out-interface="LAN"',
  );
});
test("a single key-free read distinguishes disabled, enabled and missing IDs across menus", async () => {
  const targets = [
    { menu: "/interface", id: "*1" },
    { menu: "/interface wireguard peers", id: "*1" },
    { menu: "/ip route", id: "*B" },
  ];
  cmd.mockResolvedValueOnce("false\r\ntrue\r\nmissing\r\n");
  expect(JSON.parse((await call("get_disabled_flags", { targets })) as string)).toEqual([
    { ...targets[0], disabled: false, status: "found" },
    { ...targets[1], disabled: true, status: "found" },
    { ...targets[2], disabled: null, status: "missing" },
  ]);
  expect(cmd.mock.lastCall?.[0]).toContain("/interface wireguard peers get *1 disabled");
  expect(cmd.mock.lastCall?.[0]).toContain("/interface wireguard peers find where .id=");
  expect(cmd.mock.lastCall?.[0]).not.toMatch(/print|key/);
  cmd.mockResolvedValueOnce("private-key=secret");
  expect(await call("get_disabled_flags", { targets })).toBe(
    "Error: Unable to verify disabled flags.",
  );
  expect(() =>
    call("get_disabled_flags", { targets: [{ menu: "/interface", id: "1" }] }),
  ).toThrow();
  expect(() =>
    call("get_disabled_flags", { targets: Array.from({ length: 17 }, () => targets[0]) }),
  ).toThrow();
});
