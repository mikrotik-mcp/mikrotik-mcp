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

const connection = {
  name: "edge",
  instance: "lab",
  local_role: "ebgp",
  remote_address: "192.0.2.2",
};
const template = {
  menu: "/routing/bgp/template",
  id: "*A",
  confirm_target: "/routing/bgp/template *A",
};

test.each(["add_bgp_connection", "update_bgp_connection", "add_bgp_template"])(
  "%s accepts AS-Dot and exact timer values",
  async (name) => {
    const params =
      name === "add_bgp_template" ? { name: "edge" } : { ...connection, remote_as: "1.3/64512" };
    command.mockResolvedValue("1");
    await run(name, {
      ...params,
      as: "1.2",
      input_allow_as: 10,
      hold_time: "infinity",
      keepalive_time: "1s20ms",
      address_families: "ip,ipv6,evpn",
      output_redistribute: "static,ospf",
    });
    const write = command.mock.calls.find(([line]) => / (add|set) /.test(line))?.[0];
    for (const field of [
      "as=1.2",
      "input.allow-as=10",
      "hold-time=infinity",
      "keepalive-time=1s20ms",
      "afi=ip,ipv6,evpn",
      "output.redistribute=static,ospf",
    ])
      expect(write).toContain(field);
    if (name !== "add_bgp_template") expect(write).toContain("remote.as=1.3/64512");
    for (const bad of [
      { as: "1.2/64512" },
      { as: "1.65536" },
      { as: "065512" },
      { as: "0.0" },
      { as: "4294967296" },
      { input_allow_as: 11 },
      { hold_time: "4.5s" },
      { hold_time: "65536s" },
      { hold_time: "0" },
      { keepalive_time: "1001ms" },
      { keepalive_time: "1801s" },
      { address_families: "ip,typo" },
      { output_redistribute: "static,ripp" },
      { save_to: "../file.pcap" },
    ])
      await expect(run(name, { ...params, ...bad })).rejects.toThrow();
  },
);
test("field discovery explains BGP output and ASN formats", async () => {
  for (const [menu, field, hint] of [
    ["/routing/bgp/template", "save-to", ".pcap"],
    ["/routing/bgp/connection", "remote.as", "confederation_as/as"],
    ["/routing/bgp/instance", "as", "AS-Dot"],
    ["/routing/bgp/template", "input.allow-as", "10"],
  ]) {
    const response = await run("describe_routeros_fields", { menu, operation: "set", field });
    const result = JSON.parse(z.string().parse(response)).fields[0];
    expect(result.input_hint).toContain(hint);
    if (field === "save-to") expect(result.type).toBe("string");
  }
});

test("BGP enforces confederation syntax and the TCP key byte limit", async () => {
  for (const bad of [
    { remote_as: "1/2/3" },
    { remote_as: "65536.0" },
    { remote_as: "1/0" },
    { tcp_md5_key: "é".repeat(41) },
  ])
    await expect(run("add_bgp_connection", { ...connection, ...bad })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test.each(["add_bgp_template", "add_bgp_connection"])(
  "%s checks for reserved diagnostic files and verifies the returned ID",
  async (name) => {
    const input = {
      ...(name === "add_bgp_connection" ? connection : { name: "lab" }),
      disabled: true,
      save_to: "edge.pcap",
    };
    const isPeer = name === "add_bgp_connection";
    if (isPeer) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("1");
    expect(await run(name, input)).toContain("unused");
    expect(command).toHaveBeenCalledTimes(isPeer ? 2 : 1);
    const check = command.mock.calls.at(-1)![0];
    expect(check).toContain('/file find where name="edge.pcap"');
    for (const menu of ["connection", "template"])
      expect(check).toContain(`/routing bgp ${menu} find where save-to="edge.pcap"`);
    if (isPeer) command.mockResolvedValueOnce("1");
    command
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1");
    expect(await run(name, input)).toContain("verified *F");
    expect(command.mock.calls.at(-3)![0]).toContain("save-to=edge.pcap");
    expect(command.mock.calls.at(-1)![0]).toContain('where .id=*F and save-to="edge.pcap"');
  },
);
test("BGP connection output uses the verified connection ID and checks removal", async () => {
  const input = { name: "edge", save_to: "edge.pcap" };
  expect(await run("update_bgp_connection", { ...input, unset: ["save_to"] })).toContain(
    "separately",
  );
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0");
  expect(await run("update_bgp_connection", input)).toContain("unconfirmed");
  expect(command.mock.calls[2]![0]).toBe(
    "/routing bgp connection set numbers=*F save-to=edge.pcap",
  );
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1");
  expect(await run("update_bgp_connection", { name: "edge", unset: ["save_to"] })).toContain(
    "verified",
  );
  expect(command.mock.calls.at(-1)![0]).toContain("where .id=*F and !save-to");
});
test("BGP template edits check the same input limits and output file", async () => {
  for (const properties of [
    { "input.allow-as": 11 },
    { "hold-time": "3.1s" },
    { "keepalive-time": "1801s" },
    { as: "43/34" },
    { "save-to": "x.rsc" },
    { afi: "inet6" },
    { "output.default-prepend": 256 },
  ])
    expect(await run("edit_routeros_item", { ...template, properties })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(
    await run("edit_routeros_item", { ...template, properties: { "save-to": "template.pcap" } }),
  ).toContain("verified");
  expect(command.mock.calls.at(-1)![0]).toContain('where .id=*A and save-to="template.pcap"');
});
test("BGP instance accepts dotted confederations and rejects out-of-range halves", async () => {
  const menu = "/routing/bgp/instance",
    target = { menu, id: "*A", confirm_target: `${menu} *A` };
  expect(await run("edit_routeros_item", { ...target, properties: { as: "1.2/1.65536" } })).toMatch(
    /^Error:/,
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("edit_routeros_item", { ...target, properties: { as: "1.2/1.3" } })).toContain(
    "accepted",
  );
  expect(command.mock.calls[1]![0]).toContain("as=1.2/1.3");
});

test.each([
  ["clear", "flag", "stopped"],
  ["refresh", "afi", "ip"],
  ["resend", "afi", "ipv6"],
  ["dump-saved-advertisements", "save_to", "rib.pcap"],
] as const)("BGP %s binds the session and argument", async (action, key, value) => {
  const input = { id: "*A", action, [key]: value };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  if (key === "save_to") command.mockResolvedValueOnce("0");
  command.mockResolvedValueOnce("");
  expect(await run("manage_bgp_session", input)).toContain("Preview");
  expect(command).toHaveBeenCalledTimes(1);
  expect(
    await run("manage_bgp_session", { ...input, confirm_target: `${action} *A ${value}` }),
  ).toContain("accepted");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    `/routing bgp session ${action} numbers=*A ${key.replace("_", "-")}=${value}`,
  );
});
test("BGP export refuses conflicting flags and existing files", async () => {
  const input = {
    action: "dump-saved-advertisements",
    id: "*A",
    save_to: "rib.pcap",
    confirm_target: "dump-saved-advertisements *A rib.pcap",
  };
  expect(await run("manage_bgp_session", { ...input, afi: "ip" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run("manage_bgp_session", input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(2);
});

test("BGP references must match exactly before RouterOS can expand a prefix", async () => {
  command.mockResolvedValue("0");
  expect(await run("add_bgp_connection", connection)).toContain("exact existing name for instance");
  expect(await run("update_bgp_connection", { name: "test", templates: "defaul" })).toContain(
    "exact existing name for templates",
  );
  expect(await run("add_bgp_template", { name: "policy", templates: "policy" })).toContain(
    "itself",
  );
  expect(command.mock.calls.map(([text]) => text)).toEqual([
    '/routing bgp instance print count-only where name="lab"',
    '/routing bgp template print count-only where name="defaul"',
  ]);
});

test("session IDs are a bare switch before the establishment filter", async () => {
  command.mockResolvedValue('0 E *A name=peer tcp-md5-key="hidden-test-key"');
  const result = await run("list_bgp_sessions", { show_ids: true, established_only: true });
  expect(command.mock.calls[0]?.[0]).toBe(
    "/routing bgp session print detail show-ids where established=yes",
  );
  expect(result).toContain("*A");
  expect(result).not.toContain("hidden-test-key");
});

test("advertisement peer substrings are literal and empty v6 headers contain no routes", async () => {
  command.mockResolvedValueOnce("PEER      PREFIX       NEXTHOP    AS-PATH     ORIGIN\r\n");
  expect(await run("list_bgp_advertisements", { peer_filter: "p.1" })).toContain(
    "No BGP advertisements",
  );
  expect(command.mock.calls[0]?.[0]).toContain('[:find [:tostr $peer] "p.1"]');
  command.mockResolvedValueOnce("peer=lab as-path=64512");
  expect(await run("list_bgp_advertisements", { detail: true })).toContain("as-path=64512");
  expect(command.mock.calls.at(-1)?.[0]).toBe("/routing bgp advertisements print detail");
});

test("BGP MED changes bind exactly one name and ID and verify explicit false", async () => {
  const med = (extra: Record<string, unknown> = {}) =>
    run("update_bgp_instance_med_comparison", {
      name: "east",
      always_compare_med: false,
      confirm_routing_change: true,
      ...extra,
    });
  command.mockResolvedValueOnce("*A;*B").mockResolvedValueOnce("*B");
  expect(await med()).toContain("ambiguous");
  expect(await med({ row_id: "*A" })).toContain("not found");
  expect(command).toHaveBeenCalledTimes(2);
  expect(command.mock.calls[1]?.[0]).toBe(
    ":put [/routing bgp instance find where name=east and .id=*A]",
  );
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await med({ row_id: "*A" })).toContain("unconfirmed");
  expect(command.mock.calls[3]?.[0]).toBe(
    "/routing bgp instance set numbers=*A always-compare-med=no",
  );
  const proof = command.mock.calls[4]?.[0];
  expect(proof).toContain(".id=*A");
  expect(proof).toContain('value-name="name" as-string]]="east"');
  expect(proof).toContain('value-name="always-compare-med" as-string]]="no"');
});

test("BGP instance checks exact references and canonical AS and path count", async () => {
  const menu = "/routing/bgp/instance";
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, confirm_target: `${menu} *A`, id: "*A", properties });
  expect(await edit({ "cluster-id": "bogus" })).toContain("cluster-id");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit({ "router-id": "rid" })).toContain("exact existing name for router-id");
  expect(command.mock.calls[0]?.[0]).toContain('/routing id print count-only where name="rid"');
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await edit({ as: "1.2/1.3", multipath: "2k" })).toContain("verified");
  expect(command.mock.calls.at(-1)?.[0]).toContain('as-string]]="65538/65539"');
  expect(command.mock.calls.at(-1)?.[0]).toContain('as-string]]="2000"');
});

test("EVPN checks ranges without treating the insertion selector as a stored property", async () => {
  const menu = "/routing/bgp/evpn";
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F\n*A");
  const result = await run("add_routeros_item", {
    menu,
    confirm_menu: menu,
    properties: { instance: "east", vni: "0x100,5-5,10-11", disabled: true, "place-before": "*A" },
  });
  expect(result).toContain("was applied");
  const proof = command.mock.calls[4]?.[0];
  expect(proof).toContain('value-name="vni" as-string]]="256,5,10-11"');
  expect(proof).not.toContain("place-before");
});

test("BGP VPN and VPLS reject ambiguous shortcuts and verify horizon zero as none", async () => {
  const edit = (scope: string, properties: Record<string, string>) => {
    const menu = `/routing/bgp/${scope}`;
    return run("edit_routeros_item", { menu, confirm_target: `${menu} *A`, id: "*A", properties });
  };
  expect(await edit("vpn", { "label-allocation-policy": "per-p" })).toContain("per-prefix");
  expect(await edit("vpls", { "pw-type": "tag" })).toContain("tagged-ethernet");
  expect(await edit("vpls", { "pw-control-word": "dis" })).toContain("disabled");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await edit("vpls", { "bridge-horizon": "0", "bridge-pvid": "010" })).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toContain("bridge-pvid=10");
  expect(command.mock.calls[2]?.[0]).toContain('value-name="bridge-horizon" as-string]]="none"');
});
