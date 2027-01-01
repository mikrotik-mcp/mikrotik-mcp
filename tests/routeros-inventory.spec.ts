import { expect, test, vi, beforeEach } from "vite-plus/test";
import { z } from "zod";
import { tableQueryFields, statusOnlyFlags } from "../src/core/routeros-menus";
import { cliToolForQuery, lookupSelection } from "../src/core/tool-search";
import { inventoryFields, inventoryTools } from "../src/tools/routeros-inventory";
import type { ToolContext } from "../src/core/context";
const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const tool = inventoryTools[0]!;
const schema = z.object(tool.inputSchema!);
const ctx: ToolContext = { device: "inventory", info: vi.fn(), error: vi.fn() };
const run = async (input: unknown) => tool.handler(schema.parse(input) as never, ctx);
beforeEach(() => command.mockReset());
test("get_all preserves the public projection for every table and strips unexpected data", async () => {
  for (const [menu, projection] of Object.entries(tableQueryFields)) {
    const id = menu === "/file" ? "**AbCD" : "*A";
    const args = { menu, id, get_all: true };
    expect(lookupSelection(`${menu}/get number=${id}`), menu).toEqual({
      tool: "read_routeros_table",
      args,
    });
    if (menu === "/routing/bgp/advertisements") {
      const calls = command.mock.calls.length;
      expect(await run(args)).toContain("no selectable row IDs");
      expect(command).toHaveBeenCalledTimes(calls);
      continue;
    }
    const key = projection.split(",")[0]!;
    command.mockResolvedValueOnce(
      JSON.stringify({
        total: 1,
        rows: [
          {
            ".id": id,
            [key]: false,
            password: "private",
            "private-key": "hidden",
            "tls-auth": "hidden",
            unexpected: "hidden",
          },
        ],
      }),
    );
    const result = JSON.parse((await run(args)) as string);
    expect(result.id, menu).toBe(id);
    expect(Object.keys(result.values), menu).toEqual([key]);
    const query = command.mock.calls.at(-1)![0] as string;
    expect(query).toContain(`find where .id=${id}`);
    expect(query).toContain(":if ([:len $ids]=1) do={ :set page $ids }");
    expect(query).toContain('[:tostr ($row->".id")]!=[:tostr $ref]');
    expect(query).toContain(":set ($rows->$idx) $selected");
    for (const hidden of statusOnlyFlags[menu] ?? [])
      expect(query).not.toContain(JSON.stringify(hidden));
  }
});
test("get_all resolves a unique name or find condition before reading the matching ID", async () => {
  for (const [selector, condition] of [
    [{ item_name: 'Lab "A"' }, String.raw`name="Lab \"A\""`],
    [{ where: "disabled or name=Lab" }, '(disabled or name="Lab")'],
    [{ filters: [{ field: "disabled", value: false }] }, "!disabled"],
  ] as const) {
    const args = { menu: "/interface", get_all: true, ...selector };
    command.mockResolvedValueOnce(
      JSON.stringify({
        total: 1,
        rows: [{ ".id": "*2", name: 'Lab "A"', mtu: 1500, comment: "private" }],
      }),
    );
    expect(JSON.parse((await run(args)) as string)).toEqual({
      menu: args.menu,
      id: "*2",
      values: { name: 'Lab "A"', mtu: 1500 },
    });
    const query = command.mock.calls.at(-1)![0] as string;
    expect(query).toContain(`/interface find where ${condition}`);
    expect(query).toContain("/interface get number=$ref]");
    expect(query).not.toContain("[:pick $ids");
  }
  expect(command).toHaveBeenCalledTimes(3);
});
test("get_all refuses missing, ambiguous or mismatched rows and case-changed file IDs", async () => {
  const args = { menu: "/interface", id: "*a", get_all: true };
  const item = { ".id": "*A", name: "Lab" };
  for (const [selector, total, rows] of [
    [{}, 0, []],
    [{}, 2, [item]],
    [{}, 1, []],
    [{}, 1, [item, item]],
    [{}, 1, [{ name: "Lab" }]],
    [{}, 1, [{ ".id": "*A", password: "secret" }]],
    [{}, 1, [{ ...item, ".id": "*B" }]],
    [{ id: undefined, item_name: "Other" }, 1, [item]],
    [{ menu: "/file", id: "**ab" }, 1, [{ ...item, ".id": "**AB" }]],
  ] as const) {
    command.mockResolvedValueOnce(JSON.stringify({ total, rows }));
    expect(await run({ ...args, ...selector })).toMatch(/^Error:/);
  }
  command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [item] }));
  expect(JSON.parse((await run(args)) as string).id).toBe("*A");
});
test("get_all rejects missing selectors, format flags, named properties and print modifiers", async () => {
  const args = { menu: "/interface", id: "*A", get_all: true };
  for (const other of [
    { id: undefined },
    { item_name: "Lab" },
    { where: "running" },
    { filters: [{ field: "running", value: true }] },
    { id: undefined, menu: "/ip/address", item_name: "Lab" },
    { id: undefined, where: "password=private" },
    { value_name: "name" },
    { fields: ["name"] },
    { as_string: true },
    { as_string_value: false },
    { values: "all" },
    { ids_only: true },
    { count_only: true },
    { offset: 1 },
    { limit: 1 },
    { order_by: "name" },
    { print_mode: "stats" },
    { from: ["*A"] },
    { menu: "/interface/wifi", config: true },
    { menu: "/file", path: "disk" },
    { menu: "/ip/firewall/filter", chain: "forward" },
    { menu: "/certificate", entry_type: "active" },
  ]) {
    expect(await run({ ...args, ...other }), JSON.stringify(other)).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
});
test("get_all scopes values to get and reduces container health before serialization", async () => {
  command.mockResolvedValueOnce('{"total":1,"rows":[{".id":"*2","name":"Lab"}]}');
  await run({
    menu: "/interface/wifi/configuration",
    item_name: "Lab",
    get_all: true,
    values: "config",
  });
  expect(command.mock.calls[0][0]).toContain("get number=$ref values=config");
  expect(command.mock.calls[0][0]).not.toContain("find values=");
  command.mockResolvedValueOnce(
    '{"total":1,"rows":[{".id":"*A","healthcheck-status":"failed private","env":"secret"}]}',
  );
  const out = await run({ menu: "/container", id: "*A", get_all: true });
  expect(JSON.parse(out as string).values).toEqual({ "healthcheck-status": "unknown" });
  expect(command.mock.calls[1][0]).toContain(':set ($selected->"healthcheck-status") $brief');
});
test("latency bucket get uses the same ID for displayed counters", async () => {
  const menu = "/tool/traffic-generator/stats/latency-distribution";
  command
    .mockResolvedValueOnce("value=0")
    .mockResolvedValueOnce(
      '{"total":1,"rows":[{".id":"*0","count":0,"latency":"0-1.00ns","share":0}]}',
    );
  await run({ menu, id: "*0", value_name: "count" });
  expect(command.mock.calls[0][0]).toContain("print as-value proplist=count where .id=*0");
  const out = await run({ menu, id: "*0", get_all: true });
  expect(JSON.parse(out as string).values).toEqual({ count: 0, latency: "0-1.00ns", share: 0 });
  expect(command.mock.calls[1][0]).toContain(
    "print as-value proplist=count,latency,share where .id=$ref",
  );
});

test.each(["/container", "/disk/btrfs/transfer"])(
  "keeps file inside the %s predicate",
  async (menu) => {
    expect(
      await run({ menu, count_only: true, filters: [{ field: "file", value: true }] }),
    ).toContain("exact file path");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1");
    expect(
      await run({ menu, count_only: true, filters: [{ field: "file", value: "disk/data.tar" }] }),
    ).toBe("1");
    expect(command.mock.calls[0][0]).toContain('print count-only where (file="disk/data.tar")');
  },
);

test.each([
  ["/tool/sniffer/connection", ["active", "bytes", "resends", "mss"], "src-address"],
  ["/tool/sniffer/host", ["rate", "peak-rate", "total"], "address"],
  ["/tool/sniffer/packet", ["num", "direction", "size", "ip-protocol"], "data"],
  [
    "/tool/sniffer/protocol",
    ["protocol", "ip-protocol", "port", "packets", "bytes", "share"],
    "data",
  ],
  [
    "/tool/traffic-generator/port",
    ["name", "interface", "first-header", "disabled", "dynamic", "invalid"],
    "data",
  ],
  [
    "/tool/traffic-generator/stream",
    ["name", "id", "port", "default-port", "disabled", "invalid"],
    "tx-template",
  ],
  [
    "/tool/netinstall",
    ["extra-packages", "auto-reboot", "install-once", "keep-old-configuration"],
    "script-file",
  ],
  [
    "/tool/netinstall/devices",
    ["model", "arch", "last-state", "last-state-update"],
    "branding-and-custom-packages",
  ],
] as const)("reads selected public inventory fields for %s", async (menu, fields, hidden) => {
  for (const action of ["print", "get", "find"])
    expect(cliToolForQuery(`${menu}/${action}`)).toBe("read_routeros_table");
  expect(await run({ menu, fields: [hidden] })).toContain("public");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(
    JSON.stringify({ total: 1, rows: [{ ".id": "*1", [fields[0]]: "lab", [hidden]: "redact" }] }),
  );
  const result = await run({ menu, fields });
  expect(result).toContain("lab");
  expect(result).not.toContain("redact");
  expect(command.mock.calls[0][0]).toContain(`proplist=${fields.join(",")}`);
});
test("VPLS preserves the tunnel ID as a scalar instead of a duration", async () => {
  const menu = "/interface/vpls";
  const id = "*A";
  const field = "vpls-id";
  command.mockResolvedValueOnce("value=65000:1");
  expect(await run({ menu, id, value_name: field })).toContain("65000:1");
  expect(command.mock.calls.at(-1)?.[0]).toContain("value-name=vpls-id as-string]");
  command.mockResolvedValueOnce("value=386w6d08:01:00");
  await run({ menu, id, value_name: field, as_string: false });
  expect(command.mock.calls.at(-1)?.[0]).toContain("value-name=vpls-id]");
  for (const options of [{ fields: [field] }, { id, get_all: true }]) {
    const row = { ".id": id, [field]: "65000:1" };
    command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [row] }));
    const result = JSON.parse(z.string().parse(await run({ menu, ...options })));
    if (options.get_all) expect(result.values).toEqual({ [field]: "65000:1" });
    else expect(result.rows).toEqual([row]);
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      ':set ($selected->"vpls-id") [/interface vpls get number=($item->".id") value-name=vpls-id as-string]',
    );
  }
});
test.each([
  ["/routing/bgp/evpn", "rd", "export.route-targets", "import.route-targets"],
  ["/routing/bgp/vpls", "rd", "export-route-targets", "import-route-targets"],
  ["/routing/bgp/vpn", "route-distinguisher", "export.route-targets", "import.route-targets"],
])(
  "%s preserves BGP identifiers and lists without converting them to time",
  async (menu, rd, outbound, inbound) => {
    const path = menu.replaceAll("/", " ").trim().replace(/^/, "/");
    for (const field of [rd, outbound, inbound]) {
      command.mockResolvedValueOnce("value=64512:148");
      expect(await run({ menu, id: "*A", value_name: field })).toContain("64512:148");
      const cmd = command.mock.calls.at(-1)?.[0];
      expect(cmd).toContain(`[${path} find where .id=*A]`);
      expect(cmd).toContain(
        `value-name=${field}${field === "rd" || field !== rd ? " as-string" : ""}]`,
      );
    }
    command.mockResolvedValueOnce("value=64512:148");
    await run({ menu, id: "*A", value_name: outbound, as_string_value: true });
    expect(command.mock.calls.at(-1)?.[0]).toContain(`value-name=${outbound} as-string-value]`);
    const row = { ".id": "*A", [rd]: "64512:148", [outbound]: ["64512:148", "65000:1"] };
    command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [row] }));
    const result = JSON.parse(z.string().parse(await run({ menu, fields: [rd, outbound] })));
    expect(result.rows).toEqual([row]);
    const cmd = command.mock.calls.at(-1)?.[0];
    expect(cmd).toContain(
      `[:toarray [${path} get number=($item->".id") value-name=${outbound} as-string]]`,
    );
    if (rd === "rd")
      expect(cmd).toContain(
        `:set ($selected->"rd") [${path} get number=($item->".id") value-name=rd as-string]`,
      );
    expect(cmd).not.toContain(inbound);
    command.mockResolvedValueOnce('{"total":0,"rows":[]}');
    await run({ menu, fields: ["name"] });
    expect(command.mock.calls.at(-1)?.[0]).not.toContain(" get number=");
  },
);

test("explicit Wi-Fi client stats and detail take priority over generic table reads", () => {
  expect(cliToolForQuery("/interface/wifi/registration-table/print")).toBe("read_routeros_table");
  for (const driver of ["wifi", "wifiwave2", "wireless", "wlan"]) {
    for (const mode of ["stats", "detail"])
      expect(cliToolForQuery(`/interface ${driver} registration-table print ${mode}`)).toBe(
        "get_wireless_registration_table",
      );
  }
});

test("all inventory projections use literal menu and field names, without secrets or payloads", async () => {
  for (const [menu, fields] of Object.entries(inventoryFields)) {
    expect(menu).toMatch(/^\/[a-z0-9/-]+$/);
    expect(fields).toMatch(/^[a-z0-9,.-]+$/);
    expect(fields.split(",")).not.toContain(".id");
    expect(fields).not.toMatch(
      /password|passphrase|secret|script|payload|cookie|private-key|token|command/,
    );
    command.mockResolvedValueOnce("12");
    expect(await run({ menu, count_only: true })).toBe("12");
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `${menu.replaceAll("/", " ").trim().replace(/^/, "/")} print count-only`,
    );
  }
});
test("rejects arbitrary paths, command fragments and excessive pages without I/O", async () => {
  for (const menu of [
    "/system/script/unknown",
    "/ip/dns/adlist; /system reboot",
    "__proto__",
    "/user/ssh-keys/private/export",
  ])
    await expect(run({ menu })).rejects.toThrow();
  for (const limit of [0, 101])
    await expect(run({ menu: "/ip/dns/adlist", limit })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test.each([
  ["/tool/sniffer/packet", "data"],
  ["/tool/sniffer/packet", "src-address"],
  ["/tool/sniffer/packet", "dst-address"],
  ["/tool/sniffer/packet", "src-mac"],
  ["/tool/sniffer/packet", "dst-mac"],
  ["/tool/sniffer/host", "address"],
  ["/tool/sniffer/connection", "src-address"],
  ["/tool/sniffer/connection", "dst-address"],
  ["/interface/bridge/calea", "sniff-target"],
  ["/ip/firewall/calea", "src-address"],
  ["/system/script", "source"],
  ["/system/script", "comment"],
  ["/user/ssh-keys/private", "key"],
  ["/user/ssh-keys/private", "info"],
  ["/user/ssh-keys/private", "comment"],
  ["/ip/ipsec/installed-sa", "enc-key"],
  ["/ip/ipsec/installed-sa", "auth-key"],
  ["/snmp/community", "name"],
  ["/caps-man/security", "passphrase"],
  ["/ip/hotspot/user", "password"],
])("cannot use a private %s field as a filter or column", async (menu, field) => {
  expect(await run({ menu, fields: [field] })).toMatch(/^Error:/);
  expect(await run({ menu, filters: [{ field, value: "test" }] })).toMatch(/^Error:/);
  expect(await run({ menu, id: "*1", value_name: field })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("IP CALEA counts and pages only matching IDs without unsupported print flags", async () => {
  const menu = "/ip/firewall/calea";
  const filters = [{ field: "disabled", value: true }];
  command.mockResolvedValueOnce("2").mockResolvedValueOnce("2\r\n2:*B,\r\n1:0,\r\n2:14,");
  expect(await run({ menu, filters, count_only: true })).toBe("2");
  expect(command.mock.calls[0][0]).toBe(":put [:len [/ip firewall calea find where disabled]]");
  const result = await run({ menu, filters, offset: 1, limit: 1, fields: ["bytes", "packets"] });
  expect(JSON.parse(z.string().parse(result)).rows).toEqual([
    { ".id": "*B", bytes: "0", packets: "14" },
  ]);
  const cmd = command.mock.calls[1][0];
  expect(cmd).toContain("[/ip firewall calea find where disabled]");
  expect(cmd).toContain("[:pick $ids 1 2]");
  expect(cmd).toContain("[/ip firewall calea get $ref]");
  expect(cmd).toContain('".id";"bytes";"packets"');
  expect(cmd).not.toContain(" print");
  expect(await run({ menu, group_by: "disabled", count_only: true })).toMatch(/^Error:/);
  expect(await run({ menu, order_by: "bytes", order_scope: "table" })).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(2);
});
test("pages on-device and drops unexpected response fields", async () => {
  command.mockResolvedValueOnce(
    JSON.stringify({ total: "9", rows: [{ ".id": "*2", name: "via-wan", password: "secret" }] }),
  );
  const result = await run({ menu: "/ip/dns/forwarders", offset: 2, limit: 1 });
  expect(command.mock.calls[0]?.[0]).toContain("[:pick $ids 2 3]");
  expect(command.mock.calls[0]?.[0]).not.toContain(",.id");
  expect(command.mock.calls[0]?.[0]).toContain("from=$page");
  expect(result).toContain('"next":3');
  expect(result).toContain("via-wan");
  expect(result).not.toContain("secret");
});
test("preserves empty pages and fails closed on malformed data or denied commands", async () => {
  const input = { menu: "/interface/vxlan/fdb" };
  command
    .mockResolvedValueOnce('{"rows":[],"total":0}')
    .mockResolvedValueOnce("failure: no permission")
    .mockResolvedValueOnce("not JSON");
  expect(await run(input)).toContain('"next":null');
  expect(await run(input)).toContain("Error:");
  expect(await run(input)).toContain("Error:");
});

test.each([
  ["/user-manager/payment", "price", "user-message"],
  ["/ip/ipsec/key/psk", "peer", "key"],
  ["/ip/ipsec/installed-sa", "state", "auth-key"],
  ["/ip/ipsec/installed-sa", "enc-algorithm", "enc-key"],
  ["/caps-man/security", "name", "passphrase"],
  ["/interface/wifi", "name", "security.passphrase"],
  ["/interface/wireless", "name", "nv2-sync-secret"],
  ["/ip/hotspot/user", "profile", "otp-secret"],
  ["/snmp/community", "security", "name"],
  ["/system/ntp/key", "key-id", "key-val"],
  ["/certificate/scep-server/otp", "expires", "password"],
  ["/routing/stats/pcap", "protocol", "data"],
  ["/interface/wifi/security/multi-passphrase", "group", "passphrase"],
])(
  "returns only the selected %s metadata even if a router returns more",
  async (menu, visible, hidden) => {
    command.mockResolvedValueOnce(
      JSON.stringify({
        total: 1,
        rows: [{ ".id": "*A", [visible]: "visible", [hidden]: "private-value" }],
      }),
    );
    const result = await run({ menu });
    expect(result).toContain("visible");
    expect(result).not.toContain("private-value");
    expect(command.mock.calls[0]?.[0]).toContain(
      `proplist=${inventoryFields[menu as keyof typeof inventoryFields]} ${menu === "/routing/stats/pcap" ? "where .id in $page" : "from=$page"}`,
    );
  },
);

test.each([
  ["/routing/bfd/authentication", "key-id"],
  ["/ip/cloud/back-to-home-file", "expires"],
  ["/interface/ethernet/switch/qos/profile", "pcp"],
])("optional %s never forwards unrelated secrets", async (menu, field) => {
  command.mockResolvedValueOnce(
    JSON.stringify({
      total: 1,
      rows: [{ [field]: 3, key: "secret", url: "private", "direct-url": "private" }],
    }),
  );
  const result = await run({ menu });
  expect(JSON.parse(result as string).rows).toEqual([{ [field]: 3 }]);
  expect(command.mock.calls[0]?.[0]).not.toMatch(/[,=](?:url|key|direct-url)[, ]/);
});

test.each([
  ["/ppp/active", ["name", "caller-id", "session-id"], "address"],
  ["/ip/pool/used", ["info"], "owner"],
  ["/ipv6/pool/used", ["info"], "owner"],
] as const)(
  "returns allocation and session identifiers only on request in %s",
  async (menu, fields, visible) => {
    const extra = Object.fromEntries(fields.map((key) => [key, "client"]));
    const reply = JSON.stringify({
      total: 1,
      rows: [{ ".id": "*1", [visible]: "summary", ...extra }],
    });
    command.mockResolvedValueOnce(reply).mockResolvedValueOnce(reply);
    const result = await run({ menu, filters: [{ field: visible, value: "summary" }] });
    expect(result).not.toContain("client");
    expect(result).toContain("summary");
    const selected = await run({ menu, fields });
    expect(JSON.parse(selected as string).rows).toEqual([{ ".id": "*1", ...extra }]);
    expect(command.mock.calls.at(-1)?.[0]).toContain(`proplist=${fields.join(",")}`);
  },
);

test("stored scripts expose selected metadata without source or comments", async () => {
  const menu = "/system/script";
  for (const value_name of ["source", "comment"])
    expect(await run({ menu, id: "*A", value_name })).toContain("Error:");
  expect(await run({ menu })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(
    JSON.stringify({
      total: 1,
      rows: [{ ".id": "*A", owner: "operator", comment: "hidden", source: "hidden" }],
    }),
  );
  const page = await run({ menu, fields: ["owner"] });
  expect(JSON.parse(page as string).rows).toEqual([{ ".id": "*A", owner: "operator" }]);
  expect(command.mock.calls[0]?.[0]).toContain(
    "/system script print as-value proplist=owner from=$page",
  );
  expect(command.mock.calls[0]?.[0]).not.toMatch(/source|comment/);
  command.mockResolvedValueOnce("value=0");
  expect(
    JSON.parse((await run({ menu, id: "*A", value_name: "run-count" })) as string).values,
  ).toEqual({ "run-count": "0" });
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "/system script get number=*A value-name=run-count",
  );
});

test("a populated Dot1X session retains its implicit ID and leading zeros without exposing identity", async () => {
  const menu = "/interface/dot1x/server/active";
  // CHR 7.25.3 returns a session ID as a string even when it looks numeric.
  const session = { ".id": "*1", interface: "ether2", "session-id": "06000086" };
  command.mockResolvedValueOnce(
    JSON.stringify({
      total: 1,
      rows: [{ ...session, username: "private", "client-mac": "hidden" }],
    }),
  );
  const output = await run({ menu });
  expect(command.mock.calls[0]?.[0]).toContain(
    "/interface dot1x server active print as-value proplist=interface,session-id,vlan-id from=$page",
  );
  expect(command.mock.calls[0]?.[0]).toContain("options=json.no-string-conversion");
  expect(JSON.parse(typeof output === "string" ? output : output.text)).toEqual({
    menu,
    total: 1,
    offset: 0,
    next: null,
    fields: [".id", "interface", "session-id", "vlan-id"],
    rows: [session],
  });
});

test("proxy cache pages select the requested IDs and omit cached URIs", async () => {
  const menu = "/ip/proxy/cache-contents";
  const source = [
    {
      ".id": "*27B28DBF",
      "file-size": 10,
      "last-accessed-time": "18:05:43",
      "last-modified-time": "18:05:43",
    },
    {
      ".id": "*97D048D7",
      "file-size": 10,
      "last-accessed-time": "18:08:08",
      "last-modified-time": "18:08:07",
    },
  ];
  for (const offset of [0, 1, 2]) {
    const rows = source.slice(offset, offset + 1);
    command.mockResolvedValueOnce(
      JSON.stringify({ total: 2, rows: rows.map((row) => ({ ...row, uri: "private" })) }),
    );
    const output = await run({ menu, offset, limit: 1 });
    const query = command.mock.calls.at(-1)?.[0];
    expect(query).toContain(`[:pick $ids ${offset} ${offset + 1}]`);
    expect(query).toContain("[:len $page]>0");
    expect(query).toContain(
      "/ip proxy cache-contents print as-value proplist=file-size,last-accessed-time,last-modified-time where .id in $page",
    );
    expect(query).not.toContain("from=$page");
    expect(JSON.parse(typeof output === "string" ? output : output.text)).toEqual({
      menu,
      offset,
      rows,
      total: 2,
      next: offset === 0 ? 1 : null,
      fields: [".id", "file-size", "last-accessed-time", "last-modified-time"],
    });
  }
});

test.each([
  ["/routing/route", "dst-address", "192.0.2.0/24"],
  ["/routing/stats/memory", "name", "Forwarding path"],
  ["/routing/stats/pcap", "protocol", "tcp"],
  ["/tool/traffic-generator/stats/latency-distribution", "latency", "16.0ns-32.0ns"],
])("pages %s by ID because CHR rejects or interrupts from=", async (menu, field, value) => {
  const row = { ".id": "*1", [field]: value };
  for (const offset of [1, 2]) {
    command.mockResolvedValueOnce(JSON.stringify({ total: 2, rows: offset === 1 ? [row] : [] }));
    const result = await run({ menu, offset, limit: 1 });
    const query = command.mock.calls.at(-1)?.[0];
    expect(query).toContain(`[:pick $ids ${offset} ${offset + 1}]`);
    expect(query).toContain("where .id in $page");
    if (menu === "/routing/route") {
      expect(query).toContain(
        ":if ([:len $rows]=0) do={ :foreach i,ref in=$page do={ :local row [/routing route get number=$ref]",
      );
      expect(query).toContain("Row ID changed");
    }
    expect(query).not.toContain("from=$page");
    expect(JSON.parse(result as string)).toMatchObject({
      rows: offset === 1 ? [row] : [],
      offset,
      next: null,
    });
  }
});

test.each(["/ip/route", "/ipv6/route", "/routing/route"])(
  "%s compares the full routing table name",
  async (menu) => {
    for (const operator of ["=", "!="]) {
      command.mockResolvedValueOnce('{"total":0,"rows":[]}');
      await run({ menu, filters: [{ field: "routing-table", operator, value: "lab" }] });
      expect(command.mock.lastCall?.[0]).toContain(`([:tostr $"routing-table"]${operator}"lab")`);
    }
  },
);

test("distinguishes an interrupted CHR listing from malformed JSON without assuming a license", async () => {
  command.mockResolvedValueOnce("interrupted\r\n").mockResolvedValueOnce("interrupted\n");
  expect(await run({ menu: "/system/backup/cloud" })).toMatch(
    /^Error: RouterOS interrupted.*license/,
  );
  expect(await run({ menu: "/routing/route" })).toMatch(
    /^Error: RouterOS interrupted.*menu support/,
  );
});

test("container health is reduced on the router and checked again before returning rows and scalars", async () => {
  const menu = "/container",
    key = "healthcheck-status";
  for (const [raw, expected] of [
    ["good", "good"],
    ["failed", "failed"],
    ["good, output: private", "unknown"],
  ]) {
    command
      .mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [{ ".id": "*1", [key]: raw }] }))
      .mockResolvedValueOnce(`value=${raw}\n`);
    const result = JSON.parse(z.string().parse(await run({ menu, fields: [key] })));
    expect(result.rows[0][key]).toBe(expected);
    const detail = JSON.parse(z.string().parse(await run({ menu, id: "*1", value_name: key })));
    expect(detail.values[key]).toBe(expected);
    expect(command.mock.calls.at(-2)?.[0]).toContain(
      ':set ($selected->"healthcheck-status") $brief',
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain(':put ("value=" . $brief)');
  }
});
test("raw health output cannot be filtered, grouped or ordered on the router", async () => {
  const field = "healthcheck-status";
  for (const input of [
    { group_by: field, count_only: true },
    { filters: [{ field, value: "private" }] },
    { order_by: `-${field}`, order_scope: "table" },
  ])
    expect(await run({ menu: "/container", ...input })).toContain("healthy or unhealthy");
  expect(command).not.toHaveBeenCalled();
});

test("User Manager selects each received status without losing accounting ID zeros", async () => {
  const menu = "/user-manager/session";
  command.mockResolvedValueOnce('{"total":1,"ids":["*1"]}');
  await run({
    menu,
    ids_only: true,
    filters: [
      { field: "status", value: "stop" },
      { field: "acct-session-id", value: "00000086" },
    ],
  });
  expect(command.mock.calls[0]?.[0]).toContain(
    'where ("stop" in status) and acct-session-id="00000086"',
  );
  expect(
    await run({ menu, ids_only: true, filters: [{ field: "status", value: "bogus" }] }),
  ).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

test("cache get uses one projected print field because RouterOS returns null on native get", async () => {
  const menu = "/ip/proxy/cache-contents",
    id = "*85C851F4";
  for (const [field, value] of [
    ["last-accessed", "2026-12-28"],
    ["last-modified", "2026-12-28"],
    ["file-size", "0"],
  ]) {
    command.mockResolvedValueOnce(`value=${value}\r\n`);
    const result = await run({ menu, id, value_name: field });
    expect(JSON.parse(typeof result === "string" ? result : result.text)).toEqual({
      menu,
      id,
      values: { [field]: value },
    });
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      `/ip proxy cache-contents print as-value proplist=${field} where .id=${id}`,
    );
  }
  expect(await run({ menu, id, value_name: "uri" })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(3);
  command.mockResolvedValueOnce("");
  expect(await run({ menu, id, value_name: "file-size" })).toContain("Error:");
});

test("BGP advertisement pages preserve the projected print without relying on row IDs", async () => {
  const menu = "/routing/bgp/advertisements";
  command.mockResolvedValueOnce(
    JSON.stringify({ total: 2, rows: [{ peer: "lab-1", dst: "192.0.2.1", unexpected: "hidden" }] }),
  );
  const result = JSON.parse(
    (await run({
      menu,
      fields: ["peer", "dst"],
      filters: [{ field: "peer", value: "lab-1" }],
      limit: 1,
    })) as string,
  );
  expect(result).toMatchObject({
    total: 2,
    next: 1,
    fields: ["peer", "dst"],
    rows: [{ peer: "lab-1", dst: "192.0.2.1" }],
  });
  expect(result.rows[0]).not.toHaveProperty("unexpected");
  const query = command.mock.calls[0]![0];
  expect(query).toContain("/routing bgp advertisements print as-value proplist=peer,dst where");
  expect(query).toContain(":pick $ids 0 1");
  expect(query).not.toContain("from=$page");
  expect(await run({ menu, from: ["*1"] })).toContain("distinct supported IDs");
  expect(command).toHaveBeenCalledOnce();
});

test("an absent optional BGP attribute returns a projected empty record without leaking peer", async () => {
  const menu = "/routing/bgp/advertisements";
  command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [{ peer: "lab-1" }] }));
  const data = JSON.parse((await run({ menu, fields: ["med"] })) as string);
  expect(data.rows).toEqual([{}]);
  expect(data.fields).toEqual(["med"]);
  expect(command.mock.calls[0]?.[0]).toContain("proplist=med,peer");
});

test("User Manager compares scaled quantities and timers before paging", async () => {
  command.mockResolvedValue('{"total":0,"rows":[]}');
  const menu = "/user-manager/limitation";
  await run({
    menu,
    fields: ["name"],
    filters: [
      { field: "rate-limit-min-rx", operator: ">=", value: "1.5MB" },
      { field: "transfer-limit", value: "9007199254740993B" },
      { field: "download-limit", value: "0xAB" },
      { field: "reset-counters-interval", value: "4294967291s" },
      { field: "uptime-limit", operator: "!=", value: "1d" },
    ],
  });
  const read = command.mock.calls[0]?.[0];
  for (const condition of [
    'rate-limit-min-rx>="1500000"',
    'transfer-limit="9007199254740993"',
    'download-limit="171"',
    '([:totime $"reset-counters-interval"]=[:totime "4294967291s"])',
    '([:totime $"uptime-limit"]=[:totime "1d"])',
    '!([:len [:tostr $"uptime-limit"]]>0',
  ])
    expect(read).toContain(condition);
  await run({
    menu,
    fields: ["name"],
    filters: [
      { field: "reset-counters-interval", value: "0s" },
      { field: "rate-limit-tx", operator: "~", value: "^15" },
    ],
  });
  expect(command.mock.calls[1]?.[0]).toContain('reset-counters-interval="disabled"');
  expect(command.mock.calls[1]?.[0]).toContain('rate-limit-tx~"^15"');
  for (const [field, value] of [
    ["reset-counters-interval", "4294967294s"],
    ["upload-limit", "0.1B"],
  ])
    expect(await run({ menu, fields: ["name"], filters: [{ field, value }] })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(2);
});

test("duration filters compare elapsed time before paging and ignore missing or named timers", async () => {
  command.mockResolvedValue('{"total":0,"rows":[]}');
  for (const [menu, field, value] of [
    ["/ip/dns/static", "ttl", "24h"],
    ["/ip/dhcp-server/lease", "lease-time", "86400s"],
    ["/system/scheduler", "start-time", "09:15"],
    ["/tool/netwatch", "timeout", "1.5s"],
    ["/ppp/profile", "session-timeout", "0s"],
  ] as const) {
    await run({ menu, fields: [field], where: `${field}<=${value}` });
    const read = command.mock.lastCall?.[0];
    expect(read).toContain(`[:len [:tostr $"${field}"]]>0`);
    expect(read).toContain(`[:typeof [:totime $"${field}"]]="time"`);
    expect(read).toContain(`[:totime $"${field}"]<=[:totime "${value}"]`);
  }
});

test("simple queue burst filters match both upload and download durations", async () => {
  command.mockResolvedValue('{"total":0,"rows":[]}');
  const menu = "/queue/simple";
  await run({ menu, where: "burst-time!=60s/120s" });
  const read = command.mock.lastCall?.[0];
  expect(read).toContain(
    '!(([:totime [:pick $"burst-time" 0 [:find $"burst-time" "/"]]]=[:totime "60s"]) &&',
  );
  expect(read).toContain(
    '[:pick $"burst-time" ([:find $"burst-time" "/"]+1) [:len $"burst-time"]]]=[:totime "120s"]',
  );
});

test("time conversion leaves schedule keywords, dates, pattern matches and non-time TTL alone", async () => {
  command.mockResolvedValue('{"total":0,"rows":[]}');
  for (const [menu, field, value, operator] of [
    ["/interface/vxlan", "ttl", "64", "="],
    ["/system/scheduler", "start-time", "startup", "="],
    ["/system/scheduler", "start-date", "2026-03-19", "="],
    ["/system/scheduler", "interval", "1d", "~"],
    ["/system/scheduler", "interval", "1d", "contains"],
    ["/queue/simple", "burst-time", "60s/120s", "~"],
    ["/queue/simple", "burst-time", "1m/none", "="],
    ["/ip/dns/static", "ttl", "123456789012345678901234567890s", "="],
  ] as const) {
    await run({ menu, fields: [field], filters: [{ field, value, operator }] });
    const read = command.mock.lastCall?.[0];
    expect(read).toContain(`"${value}"`);
    expect(read).not.toContain("[:totime ");
  }
});
