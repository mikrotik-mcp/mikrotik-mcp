import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { moduleCatalog } from "../src/tools";
import { setConfig } from "../src/core/runtime";
import type { ToolContext } from "../src/core/context";
const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ros = vi.hoisted(() => ({ major: 7, minor: 25 }));
vi.mock("../src/core/capability-cache", () => ({
  peekCapabilities: () => ({ version: ros }),
  getCapabilities: async () => ({
    version: { ...ros, raw: `${ros.major}.${ros.minor}.3` },
    board: "CHR",
    packages: new Set(["routeros"]),
  }),
}));
const ctx: ToolContext = { device: "edge", info: vi.fn(), error: vi.fn() };
const tools = new Map(moduleCatalog.flatMap((m) => m.tools).map((tool) => [tool.name, tool]));
const run = async (name: string, data: Record<string, unknown>) => {
  const tool = tools.get(name)!;
  return z.string().parse(await tool.handler(z.object(tool.inputSchema ?? {}).parse(data), ctx));
};
const json = async (name: string, data: Record<string, unknown>) =>
  JSON.parse(await run(name, data));
beforeEach(() => {
  ros.major = 7;
  ros.minor = 25;
  command.mockReset().mockResolvedValue("");
  setConfig({
    devices: { edge: { host: "192.0.2.1", port: 22 }, core: { host: "192.0.2.2", port: 22 } },
    defaultDevice: "edge",
    serviceProbes: { targets: {}, timeoutMs: 1000, scheduled: {} },
  } as unknown as Parameters<typeof setConfig>[0]);
});

test("v6 ping uses the routing mark and refuses unavailable output modes", async () => {
  ros.major = 6;
  const address = "192.0.2.2%ether2@blue";
  for (const options of [{ as_value: true }, { proplist: ["host"] }, { without_paging: true }])
    expect(await run("ping", { address, ...options })).toContain("plain output");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("sent=1 received=1");
  await run("ping", { address, count: 1, arp_ping: true, nd_ping: false });
  const sent = command.mock.calls[0][0];
  expect(sent).toContain('/ip route vrf find where [:tostr $"routing-mark"]="blue"');
  expect(sent).toContain(
    "/ping 192.0.2.2 count=1 routing-table=blue arp-ping=yes interface=ether2",
  );
  expect(sent).not.toContain("nd-ping");
});

test.each(["traceroute", "trace_path"])(
  "%s validates selectors and keeps UDP port zero",
  async (name) => {
    const dest = (address: string) => (name === "trace_path" ? { target: address } : { address });
    for (const [address, options] of [
      ["192.0.2.2%lan", { interface: "wan" }],
      ["::1@blue", { vrf: "other" }],
      ["fe80::1", {}],
      ["::1", { src_address: "192.0.2.1" }],
      ["192.0.2.2", { port: 0, protocol: "icmp" }],
    ] as const)
      expect(await run(name, { ...dest(address), ...options })).toMatch(/^Error:/);
    for (const options of [{ port: -1 }, { port: 65536 }, { timeout: "10.5ms" }])
      await expect(run(name, { ...dest("::1"), ...options })).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValue("1 192.0.2.2");
    await run(name, {
      ...dest("fe80::2%guest LAN@blue"),
      interface: "guest LAN",
      port: 0,
      count: 1,
    });
    const trace = command.mock.calls[0][0];
    expect(trace).toContain('/interface find where name="guest LAN"');
    expect(trace).toContain('/ip vrf find where name="blue"');
    expect(trace).toContain(
      '/tool traceroute fe80::2 count=1 interface="guest LAN" vrf=blue protocol=udp port=0',
    );
    if (name === "trace_path") {
      expect(command.mock.calls[1][0]).toContain(
        '/ping fe80::2 count=5 interface="guest LAN" vrf=blue',
      );
      expect(command.mock.calls[1][0]).not.toContain("port=");
      expect(command.mock.calls[2][0]).toBe(
        "/ipv6 route print where dst-address=::/0 routing-table=blue",
      );
    }
  },
);

test("legacy traces use routing marks and refuse unavailable flags and columns", async () => {
  ros.minor = 17;
  const address = "192.0.2.2%ether2@blue";
  expect(await run("traceroute", { address, proplist: ["error"] })).toContain("error column");
  ros.major = 6;
  for (const options of [
    { proplist: ["address"] },
    { as_value: true },
    { without_paging: true },
    { do_not_fragment: true },
    { size: 1501 },
  ])
    expect(await run("traceroute", { address, ...options })).toMatch(/^Error: RouterOS 6/);
  expect(command).not.toHaveBeenCalled();
  await run("trace_path", {
    target: address,
    port: 65535,
    do_not_fragment: false,
    use_dns: false,
    size: 1500,
  });
  expect(command.mock.calls[0][0]).toContain(
    "/tool traceroute 192.0.2.2 count=3 interface=ether2 routing-table=blue protocol=udp port=65535 size=1500 use-dns=no",
  );
  expect(command.mock.calls[1][0]).toContain(
    "/ping 192.0.2.2 count=5 interface=ether2 routing-table=blue",
  );
  expect(command.mock.calls[2][0]).toContain("routing-mark=blue");
  await run("ping", { address, do_not_fragment: false });
  expect(command.mock.calls[3][0]).not.toContain("do-not-fragment");
});

test("ping avoids unsupported ND syntax and checks intermediate builds before probing", async () => {
  ros.minor = 17;
  const address = "fe80::2%ether2";
  expect(await run("ping", { address, nd_ping: true })).toContain("nd-ping");
  expect(command).not.toHaveBeenCalled();
  await run("ping", { address, nd_ping: false });
  expect(command.mock.calls[0][0]).not.toContain("nd-ping");
  ros.minor = 20;
  command
    .mockClear()
    .mockResolvedValueOnce("child arp-ping arg")
    .mockResolvedValueOnce("child nd-ping arg")
    .mockResolvedValueOnce("sent=1");
  expect(await run("ping", { address, nd_ping: true })).toContain("nd-ping");
  expect(command).toHaveBeenCalledTimes(1);
  await run("ping", { address, nd_ping: true });
  expect(command.mock.calls[2][0]).toContain("nd-ping=yes interface=ether2");
});

test("v6 reads project IDs and length-prefixed fields without JSON or proplist", async () => {
  ros.major = 6;
  const { table } = await import("../src/tools/operations/read");
  command.mockResolvedValueOnce("2:*A,\r\n5:a;b=c,\r\n4:true,\r\n");
  expect(await table(ctx, "/ip route", "comment,active")).toEqual([
    { ".id": "*A", comment: "a;b=c", active: "true" },
  ]);
  const cmd = command.mock.calls[0]![0];
  expect(cmd).toContain("/ip route get $i");
  expect(cmd).not.toMatch(/proplist|:serialize/);
  command.mockResolvedValueOnce("overflow");
  expect(await table(ctx, "/ip route", "active")).toBeNull();
});
test("v7 reads active flags by stable ID and drops unexpected columns", async () => {
  const { table } = await import("../src/tools/operations/read");
  command.mockResolvedValueOnce('[{".id":"*2","active":true,"other":"secret"}]');
  expect(await table(ctx, "/routing route", "active")).toEqual([{ ".id": "*2", active: "true" }]);
  const cmd = command.mock.calls[0]![0];
  expect(cmd).toContain("/routing route get $i");
  expect(cmd).not.toMatch(/proplist|where .id in/);
});
test("v7 Ethernet statistics use vertical key-value output", async () => {
  command.mockImplementation(async (c) =>
    c.includes("monitor") ? "name: ether1\nstatus: link-ok" : "name: ether1\nrx-drop: 1 032",
  );
  const r = await json("diagnose_link_degradation", { local_port: "ether1", sample_seconds: 0.1 });
  expect(r.ends[0].counters["rx-drop"]).toBe(1032);
});
test("audit_routeros_coverage handles scoped evidence", async () => {
  command
    .mockResolvedValueOnce("self channel dir\nchild add cmd")
    .mockResolvedValueOnce("self add cmd\nchild name arg\nchild custom arg");
  const known = await json("audit_routeros_coverage", {
    snapshot_id: "r1",
    operations: [{ path: "/interface/bridge/vlan/print" }],
  });
  expect(known.snapshot).toMatchObject({ id: "r1", complete: false });
  expect(known.report[0].tools).toContainEqual({ name: "list_bridge_vlans", source: "dedicated" });
  const r = await json("audit_routeros_coverage", { menus: ["/interface/wifi/channel"] });
  expect(r.mapped).toBe(1);
  expect(r.report[0].unmapped_arguments).toContain("custom");
  expect(command.mock.calls.every(([c]) => c.startsWith("/console inspect"))).toBe(true);
  expect((await json("audit_routeros_coverage", { menus: ["/ip/service"] })).unknown).toContain(
    "/ip/service",
  );
});

test("direct command inspection shares menu results and distinguishes Shell controls", async () => {
  command
    .mockResolvedValueOnce("self task dir\nchild next cmd\nchild add cmd")
    .mockResolvedValueOnce("self next cmd")
    .mockResolvedValueOnce("self quit cmd")
    .mockResolvedValueOnce("self address dir\nchild print cmd")
    .mockResolvedValueOnce("self add cmd\nchild source arg");
  const live = await json("audit_routeros_coverage", {
    menus: ["/task", "/task/next", "/quit", "/ip/addr", "/task/next"],
    snapshot_id: "shell",
  });
  expect(command).toHaveBeenCalledTimes(5);
  expect(live.unknown).toEqual(["/ip/addr"]);
  expect(live.mapped).toBe(3);
  for (const index of [0, 2])
    expect(live.report[index].tools).toMatchObject([
      { name: "control_routeros_shell", source: "dedicated" },
    ]);
  expect(live.snapshot.operations).toEqual([
    { path: "/task/next", arguments: [] },
    { path: "/task/add", arguments: ["source"] },
    { path: "/quit", arguments: [] },
  ]);
  expect(live.report[0].interactive_shell).toContain("Ctrl+T");
  expect(live.report[2].interactive_shell).toContain("Prepare quit");
  const result = await json("diff_routeros_capabilities", {
    before: { id: "empty", operations: [] },
    after: live.snapshot,
    menus: ["/", "/task/next"],
  });
  expect(result.changes).toMatchObject([
    { path: "/task/next", interactive_shell: live.report[0].interactive_shell },
    { path: "/quit", interactive_shell: live.report[2].interactive_shell },
  ]);
});

test("task coverage accepts either selector and preserves the actual version change", async () => {
  const path = "/task/terminate";
  const inspect = async (selector: string) => {
    command.mockResolvedValueOnce(`self terminate cmd\nchild ${selector} arg`);
    const audit = await json("audit_routeros_coverage", { menus: [path], snapshot_id: selector });
    expect(audit.report[0]).toMatchObject({
      tools: [{ name: "run_routeros_item_action" }],
      unmapped_arguments: [],
    });
    expect(audit.snapshot.operations).toEqual([{ path, arguments: [selector] }]);
    return audit.snapshot;
  };
  const before = await inspect("id");
  const after = await inspect("number");
  const diff = await json("diff_routeros_capabilities", { before, after });
  expect(diff.changes).toMatchObject([{ path, added: ["number"], missing: ["id"] }]);
  const invalid = await json("audit_routeros_coverage", {
    operations: [
      { path, arguments: ["task-id", "numbers"] },
      { path: "/interface/ethernet/blink", arguments: ["numbers", "id"] },
    ],
  });
  expect(invalid.report.map((r: { unmapped_arguments: string[] }) => r.unmapped_arguments)).toEqual(
    [["task-id", "numbers"], ["id"]],
  );
  const probe = "/console inspect request=child path=task,terminate without-paging";
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([probe, probe]);
});

test("client arguments map to the approved shell tool and keep interactive guidance", async () => {
  const operations = [
    { path: "/system/telnet", arguments: ["address", "port", "vrf"] },
    { path: "/tool/mac-telnet", arguments: ["host", "interface"] },
  ];
  const live = await json("audit_routeros_coverage", {
    operations,
    snapshot_id: "clients",
  });
  const result = await json("diff_routeros_capabilities", {
    before: { id: "empty", operations: [] },
    after: live.snapshot,
  });
  expect(live.mapped).toBe(2);
  for (const [i, op] of operations.entries()) {
    const hint = live.report[i].interactive_shell;
    expect(hint).toContain("interactive Shell");
    expect(live.report[i].tools).toMatchObject([
      { name: "control_routeros_shell", source: "dedicated" },
    ]);
    expect(live.report[i].unmapped_arguments).toEqual([]);
    expect(result.changes[i]).toMatchObject({ path: op.path, interactive_shell: hint });
  }
  expect(command).not.toHaveBeenCalled();
});

test("root inspection prioritizes direct requests and preserves unknown arguments in diffs", async () => {
  const verbs = Array.from({ length: 32 }, (_, i) => `verb${i}`);
  command
    .mockResolvedValueOnce(["self root path", ...verbs.map((v) => `child ${v} cmd`)].join("\n"))
    .mockResolvedValueOnce("self add cmd\nchild address arg")
    .mockImplementation(async (c) => `self ${c.match(/path=(verb\d+)/)?.[1]} cmd`);
  const live = await json("audit_routeros_coverage", {
    menus: ["/", "/ip/address/add"],
    snapshot_id: "bounded",
  });
  expect(command.mock.calls[0]?.[0]).toBe("/console inspect request=child without-paging");
  expect(command).toHaveBeenCalledTimes(32);
  expect(live.unknown).toEqual(["/verb30", "/verb31"]);
  expect(live.report[30].unmapped_arguments).toBeUndefined();
  expect(live.snapshot.operations.at(-1)).toEqual({
    path: "/ip/address/add",
    arguments: ["address"],
  });
  const result = await json("diff_routeros_capabilities", {
    before: { id: "previous", operations: [{ path: "/verb30", arguments: ["name"] }] },
    after: live.snapshot,
    menus: ["/verb30"],
  });
  expect(result.unknown_arguments).toEqual(["/verb30"]);
  expect(result.changes).toEqual([]);
});

test("skipped argument collection does not turn a command into a zero-argument command", async () => {
  command.mockResolvedValueOnce("self add cmd\nchild address arg");
  const live = await json("audit_routeros_coverage", {
    menus: ["/ip/address/add"],
    include_arguments: false,
    snapshot_id: "short",
  });
  expect(live.snapshot.operations).toEqual([
    { path: "/ip/address/add", arguments: [], arguments_unknown: true },
  ]);
  expect(live.unknown).toEqual([]);
  expect(command).toHaveBeenCalledTimes(1);
});

test("coverage separates fixed lab limits from configurable inputs without running any sample", async () => {
  const path = "/tool/traffic-generator/quick",
    lab = "test_local_generator_fixture";
  const fixed = [
    "port",
    "tx-template",
    "packet-size",
    "packet-count",
    "pps",
    "duration",
    "proplist",
    "without-paging",
  ];
  const operations = [
    { path, arguments: [...fixed, "as-value", "interface", "stream", "mbps"] },
    ...["packet-template", "raw-packet-template"].map((menu) => ({
      path: `/tool/traffic-generator/${menu}/add`,
      arguments: ["copy-from", "name", "port", "comment", "custom"],
    })),
    {
      path: "/interface/wifi/sniffer",
      arguments: ["filter", "show-frame", "pcap-file", "stream-address"],
    },
    { path: "/system/ssh-exec", arguments: ["address", "known-hosts-ignore"] },
    {
      path: "/tool/romon/ssh",
      arguments: ["address", "user", "command", "output-to-file", "port", "known-hosts-ignore"],
    },
  ];
  const { report, mapped } = await json("audit_routeros_coverage", { operations });
  expect(mapped).toBe(6);
  expect(report[0].tools).toEqual([{ name: lab, source: "dedicated", fixed_arguments: fixed }]);
  expect(report[0].unmapped_arguments).toEqual(["interface", "stream", "mbps"]);
  for (const copy of report.slice(1, 3)) {
    expect(copy.tools).toEqual([
      {
        name: "copy_lab_traffic_template",
        source: "dedicated",
        fixed_arguments: ["port", "comment"],
      },
    ]);
    expect(copy.unmapped_arguments).toEqual(["custom"]);
  }
  expect(report[3].tools[0].fixed_arguments).toEqual(["show-frame"]);
  expect(report[3].unmapped_arguments).toEqual(["pcap-file", "stream-address"]);
  expect(report[4].tools[0].fixed_arguments).toEqual(["known-hosts-ignore"]);
  expect(report[5].tools).toEqual([{ name: "test_ssh_from_device", source: "dedicated" }]);
  expect(report[5].unmapped_arguments).toEqual(["port", "known-hosts-ignore"]);
  const scoped = await json("audit_routeros_coverage", { operations, include_arguments: false });
  expect(scoped.report[0].tools[0]).not.toHaveProperty("fixed_arguments");
  const diff = await json("diff_routeros_capabilities", {
    before: { id: "before", operations: [] },
    after: { id: "after", operations },
    bindings: [{ path, tool: lab, fields: ["custom"] }],
  });
  expect(diff.changes[0].bindings).toEqual([{ tool: lab }, { tool: lab, fixed_arguments: fixed }]);
  expect(command).not.toHaveBeenCalled();
});

test("password coverage separates caller choices from automatic confirmation", async () => {
  const { report } = await json("audit_routeros_coverage", {
    operations: [
      {
        path: "/password",
        arguments: ["old-password", "new-password", "confirm-new-password", "as-value"],
      },
    ],
  });
  expect(report[0].tools).toEqual([
    { name: "change_password", source: "dedicated", fixed_arguments: ["confirm-new-password"] },
  ]);
  expect(report[0].unmapped_arguments ?? []).toEqual([]);
  expect(command).not.toHaveBeenCalled();
});

test("inspection reports the same tool as CLI discovery with only supported selectors", async () => {
  const { cliToolForQuery } = await import("../src/core/tool-search");
  const operations = [
    { path: "/interface/ethernet/monitor", arguments: ["numbers", "once", "file", "append", "do"] },
    { path: "/interface/reset-counters", arguments: ["numbers"] },
    { path: "/ip/firewall/filter/reset-counters", arguments: ["numbers"] },
    { path: "/ipv6/firewall/nat/reset-counters-all", arguments: ["numbers"] },
    { path: "/system/package/unschedule", arguments: ["numbers"] },
    { path: "/container/start", arguments: ["numbers"] },
    { path: "/system/ntp/monitor-peers", arguments: ["as-value", "duration", "proplist"] },
    { path: "/undo", arguments: [] },
  ];
  const { report, mapped } = await json("audit_routeros_coverage", { operations });
  expect(mapped).toBe(operations.length);
  expect(report[0].tools).toEqual([
    { name: cliToolForQuery(report[0].path), source: "dedicated" },
    {
      name: cliToolForQuery("/interface ethernet monitor once file=sample.txt"),
      source: "generic",
      fixed_arguments: ["once"],
    },
  ]);
  for (const row of report.slice(1)) {
    expect(row.tools).toEqual([{ name: cliToolForQuery(row.path), source: "dedicated" }]);
  }
  expect(report.map((r: { unmapped_arguments: string[] }) => r.unmapped_arguments)).toEqual([
    ["do"],
    [],
    [],
    ["numbers"],
    [],
    [],
    [],
    [],
  ]);
  for (const alias of ["wifi", "wireless", "wifiwave2", "wlan"])
    expect(cliToolForQuery(`/interface ${alias} monitor wlan1 once`)).toBe(
      "get_wireless_interface_status",
    );
  expect(cliToolForQuery("/ipv6 firewall raw reset-counters numbers=*A")).toBe(
    "reset_firewall_rule_counters",
  );
  expect(command).not.toHaveBeenCalled();
});

test("coverage distinguishes root and section exports and preserves rates-a/g fields", async () => {
  const args = [
    "compact",
    "file",
    "hide-sensitive",
    "path",
    "show-sensitive",
    "terse",
    "verbose",
    "where",
  ];
  const paths = [
    "/export",
    "/ip/export",
    "/ip/firewall/address-list/export",
    "/system/identity/export",
    "/unknown/export",
  ];
  const { report } = await json("audit_routeros_coverage", {
    operations: paths.map((path) => ({ path, arguments: args })),
  });
  expect(report.map((r: { tools: { name: string }[] }) => r.tools[0]?.name)).toEqual([
    "create_export",
    "export_section",
    "export_section",
    "export_section",
    undefined,
  ]);
  expect(report.map((r: { unmapped_arguments: string[] }) => r.unmapped_arguments)).toEqual([
    [],
    [],
    [],
    ["where"],
    args,
  ]);
  command
    .mockResolvedValueOnce("self wireless dir\nchild set cmd\nchild test cmd")
    .mockResolvedValueOnce("self set cmd\nchild basic-rates-a/g arg\nchild supported-rates-a/g arg")
    .mockResolvedValueOnce("self test cmd");
  const live = await json("audit_routeros_coverage", {
    menus: ["/interface/wireless"],
    snapshot_id: "rate",
  });
  expect(live.unknown).toEqual([]);
  expect(live.snapshot.operations[0].arguments).toEqual(["basic-rates-a/g", "supported-rates-a/g"]);
  expect(live.snapshot.operations[1].arguments).toEqual([]);
});
test("coverage maps filter commands to their CLI arguments, excluding MCP-only guards", async () => {
  const { report } = await json("audit_routeros_coverage", {
    operations: [
      { path: "/routing/filter/test-as-path-regexp", arguments: ["regexp", "as-path", "path"] },
      {
        path: "/routing/filter/filter-wizard",
        arguments: [
          "chain",
          "afi",
          "dst",
          "bgp-as-path",
          "set-distance",
          "action",
          "jump-target-chain",
          "rpki-verify",
          "prefix",
          "confirm_unused_chain",
        ],
      },
    ],
  });
  for (const item of report)
    expect(item.tools).toContainEqual({ name: "review_routing_filter", source: "dedicated" });
  expect(report.map((item: { unmapped_arguments: string[] }) => item.unmapped_arguments)).toEqual([
    ["path"],
    ["prefix", "confirm_unused_chain"],
  ]);
  expect(command).not.toHaveBeenCalled();
});
test("coverage distinguishes CLI names, fixed safety options and operation-specific arguments", async () => {
  const { report } = await json("audit_routeros_coverage", {
    operations: [
      { path: "/file/read", arguments: ["file", "chunk-size", "offset", "numbered"] },
      { path: "/file/head", arguments: ["number", "n", "numbered", "offset"] },
      {
        path: "/tool/profile",
        arguments: ["cpu", "duration", "freeze-frame-interval", "interval"],
      },
      { path: "/iot/mqtt/unsubscribe", arguments: ["broker", "topic", "qos"] },
      {
        path: "/user-manager/database/migrate-legacy-db",
        arguments: ["database-path", "overwrite"],
      },
      { path: "/system/routerboard/usb/power-reset", arguments: ["duration", "bus", "slot"] },
      { path: "/system/resource/hardware/usb-power-reset", arguments: ["duration", "bus", "slot"] },
    ],
  });
  expect(report.map((item: { unmapped_arguments: string[] }) => item.unmapped_arguments)).toEqual([
    ["numbered"],
    ["offset"],
    ["interval"],
    ["qos"],
    [],
    ["slot"],
    [],
  ]);
  expect(command).not.toHaveBeenCalled();
});
test("diff_routeros_capabilities handles scoped evidence", async () => {
  const x = { path: "/ip/dns/set", arguments: ["servers"] };
  const snap = await json("audit_routeros_coverage", {
    snapshot_id: "s1",
    operations: [{ ...x, package: "routeros" }],
  });
  const filtered = await json("diff_routeros_capabilities", {
    before: snap.snapshot,
    after: { id: "s2", operations: [] },
    package_filter: ["wifi"],
  });
  expect(filtered.changes).toEqual([]);
  const r = await json("diff_routeros_capabilities", {
    before: { id: "a", operations: [x, { path: "/ip/dns/print" }] },
    after: { id: "b", operations: [{ ...x, arguments: ["servers", "new"] }] },
  });
  expect(r.changes[0].added).toEqual(["new"]);
  expect(r.changes[1].status).toBe("unobserved");
  expect(command).not.toHaveBeenCalled();
});

test.each([
  [
    "list_bridges",
    "bridge",
    { exact_name: "lab.1", vlan_filtering: false },
    'name="lab.1" vlan-filtering=no',
  ],
  [
    "list_bridge_ports",
    "bridge port",
    { bridge_filter: "lab", pvid_filter: 41 },
    '([:tostr $"bridge"]="lab") pvid=41',
  ],
  [
    "list_bridge_hosts",
    "bridge host",
    { vid_filter: 41, mac_address: "02:00:00:00:00:41" },
    'vid=41 mac-address="02:00:00:00:00:41"',
  ],
  [
    "list_bridge_vlans",
    "bridge vlan",
    { vlan_ids_filter: "51,53-55" },
    '([:tostr $"vlan-ids"]="51;53-55")',
  ],
  [
    "list_vlan_interfaces",
    "vlan",
    { vlan_id_filter: 41, interface_filter: "core" },
    'vlan-id=41 ([:tostr $"interface"]="core")',
  ],
  [
    "list_bridge_mdb",
    "bridge mdb",
    { on_interface_filter: "edge", exact_group: "239.1.2.3" },
    '([:tostr $"on-interface"]="edge") group="239.1.2.3"',
  ],
] as const)(
  "%s retains the complete selection in each layout",
  async (name, menu, filter, where) => {
    const path = `/interface ${menu}`;
    await run(name, {});
    expect(command.mock.lastCall![0]).toBe(
      `${path} print${menu === "bridge mdb" ? " detail" : ""}`,
    );
    for (const print_mode of [
      "brief",
      "detail",
      "value-list",
      ...(menu === "bridge port" ? ["stats", "debug"] : []),
    ]) {
      const show_ids = print_mode !== "value-list";
      await run(name, { ...filter, print_mode, show_ids });
      expect(command.mock.lastCall![0]).toBe(
        `${path} print ${print_mode}${show_ids ? " show-ids" : ""} where ${where}`,
      );
    }
    await run(name, { ...filter, print_mode: "terse", show_ids: true });
    expect(command.mock.lastCall![0]).toContain(`${path} find where ${where}`);
    expect(command.mock.lastCall![0]).toContain(
      "print terse without-paging show-ids from=[:pick $ids 0 100]",
    );
    expect(await run(name, { print_mode: "value-list", show_ids: true })).toMatch(/^Error:/);
  },
);

test("bridge readers reject conflicting names, bad VID ranges and unsupported layouts before I/O", async () => {
  for (const name of ["list_bridges", "list_vlan_interfaces"])
    expect(await run(name, { exact_name: "core", name_filter: "c" })).toMatch(/^Error:/);
  expect(await run("list_bridge_mdb", { exact_group: "239.1.2.3", group_filter: "239" })).toMatch(
    /^Error:/,
  );
  await expect(run("list_bridge_hosts", { vid_filter: 0 })).rejects.toThrow();
  await expect(run("list_bridge_ports", { pvid_filter: 4095 })).rejects.toThrow();
  await expect(run("list_bridge_vlans", { vlan_ids_filter: "53-51" })).rejects.toThrow();
  await expect(run("list_bridge_vlans", { print_mode: "debug" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("audit_vlan_path handles scoped evidence", async () => {
  command
    .mockResolvedValueOnce('[{"vlan-ids":"100-130","untagged":"p"}]')
    .mockResolvedValueOnce('[{"interface":"p","pvid":1}]');
  const r = await json("audit_vlan_path", {
    vlan_id: 120,
    hops: [{ device: "edge", bridge: "br", port: "p", mode: "untagged" }],
  });
  expect(r.hops[0].problems).toEqual(["PVID"]);
  expect(r.first_mismatch).toBe(0);
  await expect(
    run("audit_vlan_path", {
      vlan_id: 1,
      hops: [{ device: "absent", bridge: "br", port: "p", mode: "tagged" }],
    }),
  ).rejects.toThrow();
});

test("preflight_management_access handles scoped evidence", async () => {
  const r = await json("preflight_management_access", {
    plan_id: "p",
    service: "ssh",
    management_source: "192.0.2.1",
    port: 22,
    ingress: "br",
    before: {},
    after: { allowed_prefixes: ["198.51.100.0/24"], port: 2222 },
  });
  expect(r.before.status).toBe("unknown");
  expect(r.new_failures).toEqual(["port", "source"]);
  expect(command).not.toHaveBeenCalled();
});

test("explain_route_selection handles scoped evidence", async () => {
  command
    .mockResolvedValueOnce(
      '[{"active":"yes","dst-address":"0.0.0.0/0","gateway":"wan"},{"active":"yes","dst-address":"203.0.113.0/24","gateway":"vpn"}]',
    )
    .mockResolvedValue("[]");
  const r = await json("explain_route_selection", {
    src: "192.0.2.1",
    dst: "203.0.113.2",
    ingress: "br",
  });
  expect(r.best[0].gateway).toBe("vpn");
  expect(r.status).toBe("active");
});

test("diagnose_client_access handles scoped evidence", async () => {
  command
    .mockResolvedValueOnce(
      '[{"mac-address":"AA:BB:CC:DD:EE:FF","block-access":true,"secret":"omit"}]',
    )
    .mockResolvedValue("[]");
  const r = await json("diagnose_client_access", { client_ip: "192.0.2.1" });
  expect(r.next).toContain("blocked");
  expect(r.lease[0]).not.toHaveProperty("secret");
});

test("diagnose_dual_stack handles scoped evidence", async () => {
  expect(await run("diagnose_dual_stack", { service_alias: "unknown" })).toContain("Error:");
  const { getConfig } = await import("../src/core/runtime");
  getConfig().serviceProbes.targets.demo = {
    host: "demo.test",
    kind: "https",
    port: 443,
    path: "/",
    addresses: ["192.0.2.1", "2001:db8::1"],
  };
  getConfig().serviceProbes.targets.ip = {
    host: "192.0.2.1",
    kind: "https",
    port: 443,
    path: "/",
    addresses: ["192.0.2.1"],
  };
  command.mockResolvedValueOnce('{"status":"finished","code":204}');
  const check = await json("diagnose_dual_stack", {
    service_alias: "ip",
    vantage_points: ["router"],
  });
  expect(check.router.map((x: { status: string }) => x.status)).toEqual([
    "HTTPS passed",
    "no answer",
  ]);
  expect(command.mock.calls[0]?.[0]).toContain("check-certificate=yes");
  const { probeFamilies } = await import("../src/tools/operations/probe");
  const r = await probeFamilies("demo", 500, ["ipv4", "ipv6"], {
    resolve: async () => ["192.0.2.1", "2001:db8::1"],
    connect: async (t, ip) => ({ ok: !(ip.includes(":") && t.kind === "tls"), detail: "" }),
  });
  expect(r[0]?.first_failure).toBeNull();
  expect(r[1]?.first_failure).toBe("tls");
});

test("measure_path_mtu handles scoped evidence", async () => {
  expect(await run("measure_path_mtu", { target_alias: "missing" })).toContain("Error:");
  const { getConfig } = await import("../src/core/runtime");
  getConfig().serviceProbes.targets.demo = {
    host: "192.0.2.1",
    kind: "dns",
    port: 443,
    path: "/",
    addresses: ["192.0.2.1"],
  };
  command.mockResolvedValueOnce("sent=1 received=1").mockResolvedValueOnce("timeout");
  const r = await json("measure_path_mtu", { target_alias: "demo" });
  expect(r.largest_reply).toBe(1280);
  expect(r.smallest_rejection).toBeNull();
  expect(command.mock.calls[0]?.[0]).toContain("do-not-fragment");
});

test("diagnose_link_degradation handles scoped evidence", async () => {
  let n = 0;
  command.mockImplementation(async (c) =>
    c.includes("monitor") ? "rate: 1Gbps" : `0 name=ether1 rx-fcs-error=${++n}`,
  );
  const r = await json("diagnose_link_degradation", { local_port: "ether1", sample_seconds: 0.1 });
  expect(r.ends[0].delta["rx-fcs-error"]).toBe(1);
  expect(await run("diagnose_link_degradation", { local_port: "x", peer_port: "y" })).toContain(
    "Error:",
  );
});

test("detect_l2_instability handles scoped evidence", async () => {
  const x = { device: "edge", bridge: "br", vlan_id: 10, mac: "AA:BB:CC:DD:EE:FF" };
  const r = await json("detect_l2_instability", {
    min_moves: 1,
    events: [
      { ...x, at: 1, port: "p" },
      { ...x, at: 2, port: "q", context: "roaming" },
      { ...x, at: 3, port: "r" },
    ],
  });
  expect(r.review).toHaveLength(1);
  expect(r.review[0].from).toBe("q");
});

test("pool forecasts count every CIDR address once across a chain", async () => {
  command
    .mockResolvedValueOnce('[{"ranges":["192.0.2.0/28","192.0.2.30"],"next-pool":"aux"}]')
    .mockResolvedValueOnce('[{"address":"192.0.2.15"}]')
    .mockResolvedValueOnce('[{"ranges":["192.0.2.14-192.0.2.16"]}]')
    .mockResolvedValueOnce("[]");
  expect(await json("forecast_dhcp_exhaustion", { pool: "lan" })).toMatchObject({
    capacity: 18,
    used: 1,
    free: 17,
    chain: ["lan", "aux"],
  });
});

test("forecast_dhcp_exhaustion handles scoped evidence", async () => {
  command
    .mockResolvedValueOnce('[{"ranges":"192.0.2.1-192.0.2.5,192.0.2.4-192.0.2.7"}]')
    .mockResolvedValueOnce('[{"address":"192.0.2.3"}]');
  const r = await json("forecast_dhcp_exhaustion", {
    pool: "lan",
    reserved_ips: ["192.0.2.3", "192.0.2.1"],
  });
  expect(r.capacity).toBe(7);
  expect(r.free).toBe(5);
  expect(r.hours_to_full).toBeNull();
});

test("audit_hardware_offload handles scoped evidence", async () => {
  command.mockImplementation(async (c) =>
    c.includes("/interface bridge port") ? '[{"interface":"p","hw":true,"hw-offload":false}]' : "",
  );
  const r = await json("audit_hardware_offload", { switch: "s", bridge: "br", ports: ["p", "q"] });
  expect(r.links[0].review).toBe(true);
  expect(r.missing).toEqual(["q"]);
  expect(r.resources).toBeNull();
});

test("explain_bgp_prefix handles scoped evidence", async () => {
  command
    .mockResolvedValueOnce('[{"name":"transit","established":true}]')
    .mockResolvedValueOnce("[]");
  const r = await json("explain_bgp_prefix", {
    peer: "transit",
    prefix: "2001:db8::/32",
    direction: "in",
    pre_filter_received: true,
  });
  expect(r.next).toContain("import");
  expect(command).toHaveBeenCalledTimes(2);
});

test("diagnose_ospf_adjacency handles scoped evidence", async () => {
  command.mockImplementation(async (c, d) =>
    c.includes("ospf interface")
      ? JSON.stringify([
          { "hello-interval": d.device === "edge" ? "1s" : "10s", "auth-key": "secret" },
        ])
      : "[]",
  );
  const r = await json("diagnose_ospf_adjacency", {
    device_a: "edge",
    device_b: "core",
    interface_a: "a",
    interface_b: "b",
  });
  expect(r.mismatches).toEqual(["hello-interval"]);
  expect(JSON.stringify(r)).not.toContain("secret");
});

test("audit_vrrp_pair handles scoped evidence", async () => {
  command.mockResolvedValue('[{"master":true}]');
  const r = await json("audit_vrrp_pair", {
    members: [
      { device: "edge", interface: "lan" },
      { device: "core", interface: "lan" },
    ],
    vrid: 5,
  });
  expect(r.status).toMatch(/multiple/);
});

test("VXLAN audit recognizes both VRF spellings and identifies ignored remote families", async () => {
  command.mockImplementation(async (cmd, c) => {
    if (cmd.includes("/interface vxlan find"))
      return JSON.stringify([
        {
          name: "vx6",
          vni: 120,
          [c.device === "edge" ? "vrf" : "vtep-vrf"]: "blue",
          "vteps-ip-version": "ipv6",
        },
      ]);
    if (cmd.includes("vxlan vteps find"))
      return JSON.stringify([{ "remote-ip": "2001:db8::2" }, { "remote-ip": "192.0.2.3" }]);
    return "[]";
  });
  const r = await json("audit_evpn_vxlan", { devices: ["edge", "core"], vni: 120, vrf: "blue" });
  expect(r.sites).toHaveLength(2);
  for (const site of r.sites)
    expect(site).toMatchObject({ tunnel: { name: "vx6" }, ignored_vteps: ["192.0.2.3"] });
});

test.each([140, 141, 145, 150, 151, 160, 171, 180])(
  "audit_evpn_vxlan checks list and range membership for %i",
  async (id) => {
    command.mockImplementation(async (cmd, c) => {
      if (cmd.includes("/interface vxlan find")) return '[{"name":"vx"}]';
      if (cmd.includes("/routing bgp evpn find")) {
        if (c.device === "core") return "overflow";
        if (cmd.includes("evpn find where vni=")) return "[]";
        return JSON.stringify([
          {
            name: "bundle",
            vni: ["141-150"],
            rd: "192.0.2.1:15",
            "export.route-targets": ["64510:1"],
          },
          { name: "mixed", vni: ["160", "171-180"] },
          { name: "exact", vni: id },
        ]);
      }
      if (cmd.includes("/interface bridge vlan find"))
        return JSON.stringify([
          { "vlan-ids": ["141-150", "160", "171-180"], tagged: ["vx"] },
          { "vlan-ids": ["140-151-160"], untagged: ["vx"] },
        ]);
      return "[]";
    });
    const result = await json("audit_evpn_vxlan", {
      devices: ["edge", "core"],
      vni: id,
      vlan_id: id,
    });
    const [site, core] = result.sites;
    const bundle = id >= 141 && id <= 150;
    const mixed = id === 160 || id >= 171;
    expect(site.evpn.map((r: { name: string }) => r.name)).toEqual([
      ...(bundle ? ["bundle"] : mixed ? ["mixed"] : []),
      "exact",
    ]);
    if (bundle) expect(site.evpn[0].missing).toEqual(["import.route-targets"]);
    expect(site.evpn.at(-1).missing).toEqual([]);
    expect(site.vlan_rows).toHaveLength(bundle || mixed ? 1 : 0);
    expect(core.evpn).toBeNull();
  },
);

test("audit_evpn_vxlan handles scoped evidence", async () => {
  command.mockResolvedValue("[]");
  const r = await json("audit_evpn_vxlan", { devices: ["edge", "core"], vni: 120 });
  expect(r.sites[0].status).toBe("VNI absent");
  expect(r.underlay).toBe("unverified");
});

test("verify_wan_recovery handles scoped evidence", async () => {
  const r = await json("verify_wan_recovery", {
    incident_id: "i",
    expected_primary: "p",
    contracts: ["dns"],
    samples: [
      { at: 0, checks: { dns: "fail" } },
      { at: 5000, path: "b", checks: { dns: "pass" } },
      { at: 6000, path: "p", checks: { dns: "pass" } },
      { at: 36000, path: "p", checks: { dns: "pass" } },
    ],
  });
  expect(r.observed_outage_ms).toBe(5000);
  expect(r.stable_primary_since).toBe(6000);
});

test("diagnose_vpn_peer handles scoped evidence", async () => {
  command.mockResolvedValueOnce(
    '[{"allowed-address":"10.0.0.0/8","rx":99,"private-key":"hidden"}]',
  );
  const r = await json("diagnose_vpn_peer", {
    vpn_type: "wireguard",
    peer_id: "*A",
    local_prefix: "192.168.0.0/16",
    remote_prefix: "10.1.0.0/16",
    previous_rx: 90,
  });
  expect(r.selectors_cover).toBe(true);
  expect(r.rx_delta).toBe(9);
  expect(r.peer).not.toHaveProperty("private-key");
});

test("trace_subscriber_session handles scoped evidence", async () => {
  const x = { session_id: "opaque", access_device: "edge" };
  const r = await json("trace_subscriber_session", {
    ...x,
    from: 0,
    to: 10,
    events: [
      { ...x, stage: "radius", at: 1, outcome: "reject" },
      { ...x, stage: "queue", at: 11, outcome: "pass" },
    ],
  });
  expect(r.first_problem.stage).toBe("radius");
  expect(JSON.stringify(r)).not.toContain("opaque");
});

test("explain_wifi_provisioning handles scoped evidence", async () => {
  command
    .mockResolvedValueOnce('[{"master-configuration":"guest","supported-bands":"5ghz-ax"}]')
    .mockResolvedValueOnce('[{"configuration":"guest","datapath":"local"}]')
    .mockResolvedValueOnce('[{"name":"guest","datapath":"central","passphrase":"secret"}]');
  const r = await json("explain_wifi_provisioning", { radio_mac: "AA:BB:CC:DD:EE:FF" });
  expect(r.applied[0].overrides).toEqual(["datapath"]);
  expect(r.candidates[0].unresolved).toContain("supported-bands");
  expect(JSON.stringify(r)).not.toContain("secret");
});

test("trace_wifi_roaming handles scoped evidence", async () => {
  const x = { mac: "AA:BB:CC:DD:EE:FF", ssid: "g" };
  const r = await json("trace_wifi_roaming", {
    client_mac: x.mac,
    ssid: "g",
    from: 0,
    to: 200,
    samples: [
      { ...x, at: 100, ap: "b", vlan_id: 2 },
      { ...x, at: 10, ap: "a", vlan_id: 1 },
    ],
  });
  expect(r.transitions[0].vlan_changed).toBe(true);
  expect(r.outage_ms).toBeNull();
});

test("verify_ipv6_filter_policy handles scoped evidence", async () => {
  const data = {
    config_text:
      "/ipv6 firewall filter\nadd chain=forward src-address=2001:db8::ff action=accept\nadd chain=forward action=drop",
    source: "2001:db8::/64",
    destination: "::/0",
  };
  const r = await json("verify_ipv6_filter_policy", data);
  expect(r.status).toBe("violated");
  expect(r.witness.srcAddress).toBe("2001:db8::ff");
  expect(
    (await json("verify_ipv6_filter_policy", { ...data, source: "2001:db8:1::/64" })).status,
  ).toBe("proved");
  expect(
    (
      await json("verify_ipv6_filter_policy", {
        ...data,
        config_text:
          "/ipv6 firewall filter\nadd chain=forward protocol=icmpv6 icmp-options=128:0 action=drop",
        protocol: "icmpv6",
        icmpv6_type: 128,
        icmpv6_code: 0,
      })
    ).status,
  ).toBe("proved");
  expect(
    (
      await json("verify_ipv6_filter_policy", {
        ...data,
        config_text: "/ipv6 firewall filter\nadd chain=forward tls-host=example.org action=drop",
      })
    ).status,
  ).toBe("unknown");
});

test("manage_ptp_clock handles scoped evidence", async () => {
  expect((await json("manage_ptp_clock", { action: "add", name: "clock" })).applied).toBe(false);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce('[{".id":"*1","name":"c"}]')
    .mockResolvedValueOnce('[{"interface":"p"}]');
  expect(await run("manage_ptp_clock", { action: "remove", id: "*1", confirm: true })).toContain(
    "detach",
  );
  expect(command).toHaveBeenCalledTimes(2);
});

test("manage_ptp_port handles scoped evidence", async () => {
  command
    .mockResolvedValueOnce('[{"name":"c"}]')
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce('[{".id":"*F","interface":"sfp1"}]')
    .mockResolvedValueOnce('[{"state":"slave"}]');
  const r = await json("manage_ptp_port", {
    action: "add",
    ptp: "c",
    interface: "sfp1",
    sync_interval: 0,
    confirm: true,
  });
  expect(r.status[0].state).toBe("slave");
  expect(command.mock.calls[1]?.[0]).toContain("sync-interval=0");
});

test("manage_switch_qos_map handles scoped evidence", async () => {
  expect(await run("manage_switch_qos_map", { action: "add", kind: "ip", pcp: 2 })).toContain(
    "Error:",
  );
  command
    .mockResolvedValueOnce('[{"name":"voice"}]')
    .mockResolvedValueOnce('[{".id":"*1","dscp":"40-48"}]');
  expect(
    await run("manage_switch_qos_map", {
      action: "add",
      kind: "ip",
      map: "test",
      profile: "voice",
      dscp: 46,
      confirm: true,
    }),
  ).toContain("Conflict");
  expect(command).toHaveBeenCalledTimes(2);
});

test("manage_zerotier_membership handles scoped evidence", async () => {
  command
    .mockResolvedValueOnce("[]")
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce('[{".id":"*C","authorized":false}]');
  const r = await json("manage_zerotier_membership", {
    action: "add",
    network: "office",
    zt_address: "0123456789",
    confirm: true,
  });
  expect(r.verified).toBe("presence");
  expect(command.mock.calls[1]?.[0]).toContain("authorized=no");
});

test("ZeroTier member edits bind the node and controller before changing metadata", async () => {
  const tool = "manage_zerotier_membership";
  const input = {
    action: "set",
    id: "*C",
    network: "office",
    zt_address: "0123456789",
    ip_address: ["192.0.2.1", "2001:db8::1"],
    bridge: false,
    disabled: true,
    comment: "staff",
    confirm: true,
  };
  expect(await run(tool, { ...input, action: "remove" })).toContain("Removal");
  expect(command).not.toHaveBeenCalled();
  const row = [{ ".id": "*C", network: "office", "zt-address": input.zt_address }];
  command.mockResolvedValueOnce(JSON.stringify([{ ...row[0], network: "other" }]));
  expect(await run(tool, input)).toContain("identity changed");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockResolvedValueOnce(JSON.stringify(row))
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(JSON.stringify(row));
  expect((await json(tool, input)).verified).toBe("presence");
  const write = command.mock.calls[2]?.[0];
  expect(write).toContain("/zerotier controller member set numbers=*C");
  expect(write).toContain("192.0.2.1,2001:db8::1");
  expect(write).toContain("bridge=no disabled=yes comment=staff");
  expect(write).not.toMatch(/authorized=|network=|zt-address=/);
});

test("manage_switch_tx_queue handles scoped evidence", async () => {
  const x = { id: "*1", tx_manager: "tx", traffic_class: 2, ecn: false };
  expect((await json("manage_switch_tx_queue", x)).applied).toBe(false);
  command.mockResolvedValueOnce('[{".id":"*1","tx-manager":"other","traffic-class":2}]');
  expect(await run("manage_switch_tx_queue", { ...x, confirm: true })).toContain("changed");
  expect(command).toHaveBeenCalledTimes(1);
});

test("inspect_switch_acl handles scoped evidence", async () => {
  expect(await run("inspect_switch_acl", { table: "acl", fields: ["script"] })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce('[{"name":"p","secret":"hide"}]');
  expect((await json("inspect_switch_acl", { table: "policer", fields: ["name"] })).rows).toEqual([
    { name: "p" },
  ]);
});

test("read_gpio_state handles scoped evidence", async () => {
  command.mockResolvedValueOnce('[{"name":"pin1","input":0,"script":"private"}]');
  const r = await json("read_gpio_state", { channel: "pin1", kind: "digital" });
  expect(r.samples[0].state.input).toBe("0");
  expect(r.samples[0].state).not.toHaveProperty("script");
});

test("get_routerboard_usb_mode handles scoped evidence", async () => {
  command.mockResolvedValueOnce("type: USB\nusb-mode: host\nother: ignored");
  expect((await json("get_routerboard_usb_mode", {})).usb).toEqual({
    type: "USB",
    "usb-mode": "host",
  });
  expect(command.mock.calls[0]?.[0]).toBe("/system routerboard usb print");
});

test("inspect_snmp_configuration handles scoped evidence", async () => {
  command
    .mockResolvedValueOnce("enabled: yes\ntrap-community: private\ntrap-target: 192.0.2.1")
    .mockResolvedValueOnce('[{"name":"secret","addresses":"192.0.2.0/24","write-access":false}]');
  const r = await json("inspect_snmp_configuration", {
    include_access: true,
    manager_ip: "192.0.2.1",
  });
  expect(r.status).toEqual({ enabled: "yes" });
  expect(r.access[0]).not.toHaveProperty("name");
});

test("analyze_lte_handover handles scoped evidence", async () => {
  const r = await json("analyze_lte_handover", {
    interface: "lte1",
    samples: [
      { interface: "lte1", at: 1, cell: "a", rsrp: -80 },
      { interface: "lte1", at: 2, cell: "b", rsrp: -96 },
    ],
  });
  expect(r.transitions[0].delta.rsrp).toBe(-16);
  expect(r.transitions[0].delta.sinr).toBeNull();
});

test("simulate_packet handles scoped evidence", async () => {
  const args = {
    src_address: "192.0.2.1",
    dst_address: "203.0.113.1",
    in_interface: "lan",
    config_text:
      "/ip firewall raw\nadd chain=prerouting action=drop\n/queue simple\nadd name=q target=192.0.2.0/24",
  };
  const result = await run("simulate_packet", args);
  expect(result).toContain("DROP");
  expect(result).toContain('"name":"q"');
  expect(await run("simulate_packet", { ...args, inspect_connection: true })).toContain("Error:");
  const v6 = await json("simulate_packet", {
    ...args,
    src_address: "2001:db8:1::1",
    dst_address: "2001:db8:2::1",
    config_text:
      "/ipv6 address\nadd address=2001:db8:2::2/64 interface=wan\n/ipv6 firewall filter\nadd chain=forward action=drop",
  });
  expect(v6.trace.status).toBe("blocked");
  expect(command).not.toHaveBeenCalled();
});

test("trace_round_trip handles scoped evidence", async () => {
  const { traceRoundTrip, roundTripInput } = await import("../src/paths/round-trip");
  const { contentSha } = await import("../src/snapshots/format");
  const body =
    "/ipv6 address\nadd address=2001:db8:1::1/64 interface=lan\nadd address=2001:db8:2::1/64 interface=wan";
  const id = "snap_1000_12345678",
    device = "edge";
  const input = roundTripInput.parse({
    snapshots: [{ device, id }],
    forward: [{ device, ingress: "lan", egress: "wan" }],
    reverse: [{ device, ingress: "wan", egress: "lan" }],
    packet: {
      srcAddress: "2001:db8:1::2",
      dstAddress: "2001:db8:2::2",
      protocol: "udp",
      srcPort: 3000,
      dstPort: 53,
    },
  });
  const snapshot = {
    id,
    device,
    body,
    ts: 1000,
    bytes: body.length,
    lines: 3,
    sha: contentSha(body),
  };
  expect(traceRoundTrip(input, [snapshot], 1000).status).toBe("modelled");
  const multi = `${body}\n/ipv6 route\nadd dst-address=::/0 gateway=wan\nadd dst-address=::/0 gateway=lan`;
  input.packet.dstAddress = "2001:db8:3::2";
  const r = traceRoundTrip(input, [{ ...snapshot, body: multi, sha: contentSha(multi) }], 1000);
  expect(r.forward.hops[0]?.candidates).toHaveLength(2);
  expect(r.status).toBe("unknown");
});

test("verify_filter_policy handles scoped evidence", async () => {
  const r = await json("verify_filter_policy", {
    config_text: "/ipv6 firewall filter\nadd chain=forward action=drop",
    source: "::/0",
    destination: "2001:db8::1",
  });
  expect(r.status).toBe("proved");
  expect(r.scope).toContain("IPv6");
});

test("inspect_flow_path handles scoped evidence", async () => {
  const { inspectFlowPath } = await import("../src/investigations/flow-path-service");
  const data = {
    client: "2001:0db8::1",
    destination: "2001:db8::2",
    protocol: "tcp",
    source_port: 6543,
    destination_port: 443,
    window_seconds: 90,
  };
  const query = vi.fn(() => []);
  const r = await inspectFlowPath(data, ctx, {
    store: async () => ({ query, stats: () => ({ evicted: 0 }) }),
    read: command,
    stats: () => ({ running: true, exporters: {} }),
    drain: () => {},
  } as unknown as Parameters<typeof inspectFlowPath>[2]);
  expect(r.checkedAt - r.from).toBe(90000);
  expect(r.tuple.client).toBe("2001:db8::1");
  expect(query).toHaveBeenCalledTimes(2);
  await expect(run("inspect_flow_path", { ...data, window_seconds: 90000 })).rejects.toThrow();
});

test("compare_home_paths handles scoped evidence", async () => {
  const { getConfig } = await import("../src/core/runtime");
  getConfig().serviceProbes.targets.demo = {
    host: "192.0.2.1",
    kind: "https",
    port: 443,
    path: "/",
    addresses: ["192.0.2.1"],
  };
  command.mockImplementation(async (c) =>
    c.includes("/ip vrf")
      ? "0 name=main fib=yes"
      : c.includes("fetch")
        ? '{"status":"finished","code":200}'
        : "sent=5 received=5 packet-loss=0%",
  );
  const result = await json("compare_home_paths", {
    tables: ["main"],
    target: "192.0.2.1",
    goal: "calls",
    service_alias: "demo",
  });
  expect(result.service.observations[0].state).toBe("HTTPS passed");
  await run("compare_home_paths", { tables: ["main"], target: "2001:db8::1", goal: "gaming" });
  expect(command.mock.calls.at(-1)?.[0]).toContain("2001:db8::1");
  expect(command.mock.calls.at(-1)?.[0]).toContain("vrf=main");
  ros.major = 6;
  await run("compare_home_paths", { tables: ["main"], target: "192.0.2.1", goal: "calls" });
  expect(command.mock.calls.at(-1)?.[0]).toContain("routing-table=main");
});

test("map_l2_fabric correlates advertised peers across authorized devices and bounds reads", async () => {
  const tool = tools.get("map_l2_fabric")!;
  const invoke = (devices: string[]) =>
    tool.handler({ devices, summary_only: true, include_link_quality: true }, ctx);
  await expect(invoke(["edge", "missing"])).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockImplementation(async (c, d) => {
    if (c.includes("identity print")) return `name: ${d.device}`;
    if (c.includes("bridge host"))
      return " 0 D mac-address=02:00:00:00:00:01 interface=ether1 bridge=br";
    if (c.includes("neighbor"))
      return ` 0 mac-address=02:00:00:00:00:01 interface=ether1 identity=${
        d.device === "edge" ? "core" : "edge"
      }`;
    if (c.includes("monitor")) return "status: link-ok";
    return "";
  });
  expect(await invoke(["edge", "core"])).toMatchObject({
    structuredContent: {
      devices: [
        { links: [{ peer: "core", reciprocal: true }], quality: [{ status: "link-ok" }] },
        { links: [{ peer: "edge" }] },
      ],
    },
  });
});

test("OSPF resolves separate area and instance names and isolates neighbors on a shared link", async () => {
  const input = {
    device_a: "edge",
    device_b: "core",
    interface_a: "ether2",
    interface_b: "ether2",
  };
  command.mockImplementation(async (c, d) => {
    const area = d.device === "edge" ? "core" : "remote",
      instance = d.device === "edge" ? "v2" : "other";
    if (c.includes("/routing ospf area find"))
      return JSON.stringify([
        { name: area, instance, "area-id": "0.0.0.0" },
        { name: "six", instance: "v3", "area-id": "0.0.0.6" },
      ]);
    if (c.includes("/routing ospf interface find"))
      return JSON.stringify([
        { area, "instance-id": 0, "auth-key": "secret" },
        { area: "six", "instance-id": 12 },
      ]);
    if (c.includes("/routing ospf neighbor find"))
      return JSON.stringify([
        { instance, state: "Full" },
        { instance: "v3", state: "Init" },
      ]);
    return "[]";
  });
  const result = await json("diagnose_ospf_adjacency", {
    ...input,
    instance: "v2",
    instance_b: "other",
  });
  expect(result.sides).toMatchObject([
    {
      settings: { instance: "v2", "area-id": "0.0.0.0", "instance-id": "0" },
      neighbors: [{ instance: "v2", state: "Full" }],
    },
    {
      settings: { instance: "other", "area-id": "0.0.0.0", "instance-id": "0" },
      neighbors: [{ instance: "other", state: "Full" }],
    },
  ]);
  expect(JSON.stringify(result)).not.toContain("secret");
  expect(result.unknown).not.toContain("area-id");
  const mismatch = await json("diagnose_ospf_adjacency", {
    ...input,
    instance_a: "v2",
    instance_b: "v3",
  });
  expect(mismatch.mismatches).toEqual(["area-id", "instance-id"]);
  expect((await json("diagnose_ospf_adjacency", input)).sides).toMatchObject([
    { settings: null },
    { settings: null },
  ]);
});

test("OSPF neighbor and LSA filters preserve exact names, router IDs and absent flags", async () => {
  await run("list_ospf_neighbors", {
    instance_filter: "v3",
    area_filter: "core 6",
    interface_filter: "ether2",
    router_id: "192.0.2.2",
    state_filter: "Full",
  });
  expect(command.mock.calls[0][0]).toBe(
    '/routing ospf neighbor print detail where ([:tostr $"instance"]="v3") ([:tostr $"area"]="core 6") ([:tostr $"interface"]="ether2") router-id="192.0.2.2" state="Full"',
  );
  await run("list_ospf_lsa", {
    instance_filter: "v2",
    type_filter: "router",
    originator: "192.0.2.2",
    lsa_id: "192.0.2.2",
    self_originated: false,
  });
  expect(command.mock.calls[1][0]).toBe(
    '/routing ospf lsa print where ([:tostr $"instance"]="v2") type="router" originator="192.0.2.2" id="192.0.2.2" !self-originated',
  );
});
test("IS-IS prints the requested format and IDs before exact filters", async () => {
  const list = (options: Record<string, unknown>) => run("list_isis_instances", options);
  await list({
    view: "neighbor",
    print_mode: "terse",
    show_ids: true,
    instance_filter: "test igp",
    level_filter: "l1",
  });
  await list({ view: "lsp", print_mode: "detail", show_ids: true, level_filter: "l2" });
  await list({ view: "instance", print_mode: "value-list", instance_filter: "Core" });
  expect(await list({ print_mode: "value-list", show_ids: true })).toContain("omits row IDs");
  await expect(list({ print_mode: "terse; /quit" })).rejects.toThrow();
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    '/routing isis neighbor print terse show-ids where ([:tostr $"instance"]="test igp") level-type="l1"',
    '/routing isis lsp print detail show-ids where level="l2"',
    '/routing isis instance print value-list where name="Core"',
  ]);
});
test("IS-IS selects the right level field without reading unrelated tables", async () => {
  for (const view of ["lsp", "neighbor", "interface"]) {
    const level = view === "interface" ? {} : { level_filter: "l2" };
    await run("list_isis_instances", { view, instance_filter: "test igp", ...level });
  }
  expect(command.mock.calls.map(([c]) => c)).toEqual([
    '/routing isis lsp print where ([:tostr $"instance"]="test igp") level="l2"',
    '/routing isis neighbor print detail where ([:tostr $"instance"]="test igp") level-type="l2"',
    '/routing isis interface print detail where ([:tostr $"instance"]="test igp")',
  ]);
  expect(await run("list_isis_instances", { view: "instance", level_filter: "l1" })).toContain(
    "Error:",
  );
  expect(command).toHaveBeenCalledTimes(3);
});

test.each([
  [
    "area_range",
    "area range",
    "range_id",
    { area: "core", prefix: "203.0.113.0/24", cost: 4294967295 },
  ],
  [
    "interface_template",
    "interface-template",
    "template_id",
    {
      area: "core",
      interfaces: "ether2",
      cost: 65535,
      hello_interval: "1000ms",
      dead_interval: "18:12:15",
    },
  ],
] as const)("OSPF %s displays, creates and removes verified IDs", async (name, path, id, args) => {
  await run(`list_ospf_${name}s`, {});
  expect(command.mock.calls[0][0]).toContain("print detail show-ids");
  const template = name === "interface_template";
  command.mockResolvedValueOnce("1");
  if (template) command.mockResolvedValueOnce('{"*2":"ether2"}');
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  if (template)
    command.mockResolvedValueOnce('[{".id":"*F","area":"core","interfaces":["ether2"]}]');
  else command.mockResolvedValueOnce("1");
  expect(await run(`add_ospf_${name}`, args)).toContain("Created and verified *F");
  if (!template)
    expect(command.mock.lastCall![0]).toContain(
      "and area=core and prefix=203.0.113.0/24 and advertise=yes and cost=4294967295",
    );
  expect(command.mock.calls[1][0]).toBe("/routing ospf area print count-only where name=core");
  expect(command.mock.calls[template ? 4 : 3][0]).toBe(
    `/routing ospf ${path} print count-only where .id=*F`,
  );
  const remove = `remove_ospf_${name}`;
  await expect(run(remove, { [id]: "0" })).rejects.toThrow();
  command.mockResolvedValueOnce("0");
  expect(await run(remove, { [id]: "*F" })).toContain("missing");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run(remove, { [id]: "*F" })).toContain("unconfirmed");
  expect(command.mock.calls.at(-2)?.[0]).toBe(`/routing ospf ${path} remove numbers=*F`);
});
test("OSPF validates costs and timer granularity before creation and editing", async () => {
  for (const item of [
    { cost: 0 },
    { cost: 65536 },
    { hello_interval: "1500ms" },
    { dead_interval: "65536s" },
    { transmit_delay: "0s" },
    { retransmit_interval: "1.2s" },
  ]) {
    await expect(run("add_ospf_interface_template", { area: "core", ...item })).rejects.toThrow();
    const properties = Object.fromEntries(
      Object.entries(item).map(([k, v]) => [k.replaceAll("_", "-"), v]),
    );
    for (const menu of ["/routing/ospf/interface-template", "/routing/ospf/interface"]) {
      expect(
        await run("edit_routeros_item", {
          menu,
          id: "*3",
          properties,
          confirm_target: `${menu} *3`,
        }),
      ).toMatch(/^Error:/);
    }
  }
  await expect(
    run("add_ospf_area_range", { area: "core", prefix: "203.0.113.0/24", cost: 4294967296 }),
  ).rejects.toThrow();
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" set ") || cmd.includes(" add "))).toBe(
    false,
  );
});
