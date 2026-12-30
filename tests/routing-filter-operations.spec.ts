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

test("AS path testing performs one bounded query", async () => {
  const request = { operation: "test", regexp: "^64512", path: [64512, 64513] };
  command.mockResolvedValueOnce("true");
  expect(await run("review_routing_filter", { request })).toBe("true");
  expect(command.mock.calls[0]?.[0]).toContain("as-path=64512,64513");
  expect(command).toHaveBeenCalledTimes(1);
});
test.each([
  ["[[:test:]] 5678$", [1234, 5678], 'regexp="[[:test:]] 5678\\$" as-path=1234,5678'],
  ["^[^[:private-as:]]", [1234], 'regexp="^[^[:private-as:]]" as-path=1234'],
  ["^$", [], 'regexp="^\\$" as-path=""'],
] as const)("tests number lists and empty paths with %s", async (regexp, path, args) => {
  command.mockResolvedValueOnce(" match\r\n");
  expect(
    await run("review_routing_filter", { request: { operation: "test", regexp, path } }),
  ).toContain("match");
  expect(command.mock.calls[0]?.[0]).toBe(`/routing filter test-as-path-regexp ${args}`);
});
test("structured AS path results preserve a negative match and exclude unexpected fields", async () => {
  const runTest = () =>
    run("review_routing_filter", {
      request: { operation: "test", regexp: "64512", path: [64513], as_value: true },
    });
  for (const result of ["match", "no match"]) {
    command.mockResolvedValueOnce(JSON.stringify({ result, private: "ignored" }));
    expect(await runTest()).toBe(JSON.stringify({ result }));
  }
  expect(command.mock.calls[0]![0]).toContain("regexp=64512 as-path=64513 as-value]]");
  for (const bad of ["true", '{"result":"unknown"}', "bad command"]) {
    command.mockResolvedValueOnce(bad);
    expect(await runTest()).toMatch(/^Error:/);
  }
});

test("rejects malformed number lists and unsupported repetition before I/O", async () => {
  for (const regexp of [
    " ",
    "^1234{2}$",
    "[:test:]",
    "[[:bad;name:]]",
    "[[:bad name:]]",
    "[[:test:]",
    "[[:test:]]\n",
  ]) {
    await expect(
      run("review_routing_filter", { request: { operation: "test", regexp, path: [] } }),
    ).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
});
test("wizard refuses existing chains and verifies the new row", async () => {
  const request = {
    operation: "wizard",
    chain: "mcp-review-lab",
    confirm_unused_chain: "mcp-review-lab",
    action: "reject",
    prefix: "2001:db8::/32",
  };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("if (dst == 2001:db8::/32 && afi ipv6) { reject; }");
  expect(await run("review_routing_filter", { request })).toMatch(/^Error/);
  expect(await run("review_routing_filter", { request })).toContain("One rule");
  expect(command.mock.calls[2]?.[0]).toBe(
    "/routing filter filter-wizard chain=mcp-review-lab afi=ipv6 dst=2001:db8::/32 action=reject",
  );
});

const chain = "mcp-review-example";
const wizard = (input: Record<string, unknown>) =>
  run("review_routing_filter", {
    request: { operation: "wizard", chain, confirm_unused_chain: chain, ...input },
  });

test("structured wizard checks the stored rule and never repeats a write after an ambiguous reply", async () => {
  const input = { prefix: "192.0.2.0/24", action: "reject", as_value: true };
  const rule = "if (dst == 192.0.2.0/24 && afi ipv4) { reject; }";
  const result = `Filter rule '${rule}' added`;
  for (const stored of [rule, "accept;"]) {
    command
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce(JSON.stringify({ result, extra: true }))
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(stored);
    const output = await wizard(input);
    if (stored === rule) expect(output).toBe(JSON.stringify({ result, rule }));
    else expect(output).toContain("Inspect the chain");
  }
  for (const bad of ["[]", '{"result":"Error adding rule"}']) {
    command.mockResolvedValueOnce("0").mockResolvedValueOnce(bad);
    expect(await wizard(input)).toContain("Inspect the chain");
  }
  expect(
    command.mock.calls.filter(([cmd]) => cmd.includes("action=reject as-value]]")),
  ).toHaveLength(4);
  expect(command).toHaveBeenCalledTimes(12);
});

test.each([
  [
    { afi: "ip,ipv6", dst: "2001:db8::/32", bgp_as_path: "[[:test:]] 5678$", action: "reject" },
    'afi=ip,ipv6 dst=2001:db8::/32 bgp-as-path="[[:test:]] 5678\\$" action=reject',
  ],
  [
    {
      afi: "ip",
      dst: "!192.0.2.0/24",
      dst_len: "24-32",
      gateway: "192.0.2.1",
      match_chain: "other",
      routing_table: "main",
      protocol: "static,bgp",
      action: "jump",
      jump_target_chain: "next",
    },
    "afi=ip dst=!192.0.2.0/24 dst-len=24-32 gateway=192.0.2.1 match-chain=other routing-table=main protocol=static,bgp action=jump jump-target-chain=next",
  ],
  [
    {
      bgp_atomic_aggregate: false,
      bgp_local_origin: true,
      use_te_nexthop: false,
      blackhole: true,
      ospf_type: "!intra",
      rpki: "valid",
      bgp_origin: "igp,egp",
      bgp_as_path: "^65000$",
      action: "return",
    },
    'bgp-atomic-aggregate=no bgp-local-origin=yes use-te-nexthop=no blackhole=yes ospf-type=!intra rpki=valid bgp-origin=igp,egp bgp-as-path="^65000\\$" action=return',
  ],
  [
    {
      bgp_communities_match: "!any",
      bgp_communities: "65000:1,no-export",
      bgp_ext_communities_match: "equal",
      bgp_ext_communities: "rt:65000:1",
      bgp_large_communities_match: "includes",
      bgp_large_communities: "65000:1:2",
      action: "accept",
    },
    "bgp-communities-match=!any bgp-communities=65000:1,no-export bgp-ext-communities-match=equal bgp-ext-communities=rt:65000:1 bgp-large-communities-match=includes bgp-large-communities=65000:1:2 action=accept",
  ],
  [
    {
      bgp_communities_match: "any-list",
      bgp_communities_list_name: "standard",
      bgp_ext_communities_match: "equal-list",
      bgp_ext_communities_list_name: "extended",
      bgp_large_communities_match: "includes-list",
      bgp_large_communities_list_name: "large",
      set_bgp_communities_list: "target",
      action: "accept",
    },
    "bgp-communities-match=any-list bgp-communities-list-name=standard bgp-ext-communities-match=equal-list bgp-ext-communities-list-name=extended bgp-large-communities-match=includes-list bgp-large-communities-list-name=large set-bgp-communities-list=target action=accept",
  ],
  [
    {
      distance: "20-40",
      scope: 30,
      scope_target: 20,
      bgp_weight: 0,
      bgp_local_pref: "prefs",
      bgp_med: 10,
      bgp_out_med: 5,
      bgp_as_path_length: "!2-4",
      ospf_metric: 50,
      action: "reject",
    },
    "distance=20-40 scope=30 scope-target=20 bgp-weight=0 bgp-local-pref=prefs bgp-med=10 bgp-out-med=5 bgp-as-path-length=!2-4 ospf-metric=50 action=reject",
  ],
  [
    {
      afi: "ip",
      set_distance: "add/3",
      set_scope: 10,
      set_scope_target: 5,
      set_bgp_weight: 0,
      set_bgp_local_pref: "bgp-weight",
      set_bgp_med: "sub/2",
      set_bgp_out_med: 11,
      set_use_te_nexthop: false,
      set_blackhole: false,
      set_gw_check: "arp",
      set_gateway: "192.0.2.1",
      set_comment: "lab test",
      action: "accept",
    },
    'afi=ip set-distance=add/3 set-scope=10 set-scope-target=5 set-bgp-weight=0 set-bgp-local-pref=bgp-weight set-bgp-med=sub/2 set-bgp-out-med=11 set-use-te-nexthop=no set-blackhole=no set-gw-check=arp set-gateway=192.0.2.1 set-comment="lab test" action=accept',
  ],
  [
    {
      afi: "ip,ipv6",
      set_bgp_communities: "65000:1",
      set_bgp_ext_communities: "soo:192.0.2.1:12",
      set_bgp_large_communities: "65536:1:2",
      action: "accept",
    },
    "afi=ip,ipv6 set-bgp-communities=65000:1 set-bgp-ext-communities=soo:192.0.2.1:12 set-bgp-large-communities=65536:1:2 action=accept",
  ],
  [{ protocol: "bgp", rpki_verify: "lab" }, "protocol=bgp rpki-verify=lab"],
] as const)(
  "wizard builds typed arguments for %s and reads the saved expression",
  async (input, suffix) => {
    command
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("added")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("saved expression");
    expect(await wizard(input)).toContain("saved expression");
    expect(command.mock.calls[1]?.[0]).toBe(
      `/routing filter filter-wizard chain=${chain} ${suffix}`,
    );
    expect(command.mock.calls[3]?.[0]).toBe(
      `:put [/routing filter rule get [find where chain=${chain}] rule]`,
    );
  },
);

test("hardware options are only sent after successful parser verification", async () => {
  const input = { suppress_hw_offload: false, set_suppress_hw_offload: true, action: "accept" };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("(evl bad parameter suppress-hw-offload)");
  expect(await wizard(input)).toContain("did not recognize");
  expect(command.mock.calls[1]?.[0]).toContain(":put [:parse");
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce(
      "(evl /routing/filter/filter-wizardset-suppress-hw-offload=true;suppress-hw-offload=false)",
    )
    .mockResolvedValueOnce("added")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("");
  expect(await wizard(input)).toContain("Could not read");
  expect(command.mock.calls[4]?.[0]).toContain(
    "suppress-hw-offload=no set-suppress-hw-offload=yes action=accept",
  );
});

test("wizard refuses combinations that would silently drop a condition or action", async () => {
  for (const bad of [
    { action: "jump" },
    { action: "jump", jump_target_chain: chain },
    { match_chain: chain },
    { action: "reject", rpki_verify: "test" },
    { jump_target_chain: "other" },
    { prefix: "2001:db8::/32" },
    { dst_len: "24-33" },
    { dst: "192.0.2.1", afi: undefined, dst_len: 120 },
    { dst: "192.0.2.0/24", afi: "ipv6" },
    { dst: "2001:db8::1" },
    { dst: "2001:db8::/32", afi: "ip,vpnv4" },
    { afi: "vpnv4", dst_len: 33 },
    { prefix: "192.0.2.0/24", dst: "lab" },
    { bgp_communities: "no-export" },
    { bgp_ext_communities_match: "any" },
    { bgp_large_communities_match: "equal-list", bgp_large_communities: "1:2:3" },
    { set_bgp_communities: "no-export", set_bgp_communities_list: "lab" },
  ]) {
    expect(await wizard({ afi: "ip", action: "accept", ...bad })).toMatch(/^Error/);
  }
  expect(await wizard({ action: "accept" })).toMatch(/^Error/);
  expect(await wizard({ protocol: "bgp" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});
test("invalid ranges, assignments, names and community encodings fail before I/O", async () => {
  for (const bad of [
    { bgp_weight: 65536 },
    { set_distance: 0 },
    { set_distance: "+3" },
    { set_scope: "sub/256" },
    { distance: "9-5" },
    { set_comment: 'bad" text' },
    { bgp_communities: "65536:1" },
    { set_bgp_large_communities: "1:2:4294967296" },
    { bgp_ext_communities: "rt:65536:65536" },
    { dst_len: "!129" },
    { protocol: "static,other" },
    { match_chain: "unsafe;accept" },
  ]) {
    await expect(wizard({ action: "reject", afi: "ip", ...bad })).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
});
test("RouterOS rejection of generated actions never triggers a retry", async () => {
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("Error adding rule");
  expect(await wizard({ protocol: "bgp", set_gw_check: "ping", action: "accept" })).toContain(
    "set-gw-check=ping",
  );
  expect(command).toHaveBeenCalledTimes(2);
});
