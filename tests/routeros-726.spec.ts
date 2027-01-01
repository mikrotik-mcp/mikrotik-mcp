import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";
import { auditArguments, redact, redactAuditText } from "../src/observability/event";
import type { ToolContext } from "../src/core/context";
import {
  dedicatedOperations,
  nestedAddFields,
  snapshotCommands,
  inventoryFields,
  settingsFields,
  tableQueryFields,
  lookupColumns,
  statusOnlyFlags,
  menuPrintModes,
  settingsQueryFields,
} from "../src/core/routeros-menus";
import { cliToolForQuery, printSelection, lookupSelection } from "../src/core/tool-search";
import { firewallMatches, firewallSnapshot } from "../src/tools/_firewall-reset";
import { moduleCatalog } from "../src/tools";
import { bindings } from "../src/tools/operations/coverage";
import {
  rowAddFields,
  dedicatedAddFields,
  dedicatedEditFields,
} from "../src/core/routeros-config-fields";

const command = vi.hoisted(() => vi.fn<(text: string) => Promise<string>>());
const version = vi.hoisted(() => ({ major: 7, minor: 26, patch: 0, arch: "" }));
const peek = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({ version, arch: version.arch }),
  peekCapabilities: peek,
}));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };
const tools = new Map(moduleCatalog.flatMap((m) => m.tools).map((t) => [t.name, t]));
async function run(name: string, input: Record<string, unknown>) {
  const tool = tools.get(name)!;
  return tool.handler(z.object(tool.inputSchema!).parse(input) as never, ctx);
}
beforeEach(() => {
  peek.mockReset().mockReturnValue({ version });
  version.arch = "";
  version.minor = 26;
  version.patch = 0;
  command.mockReset().mockResolvedValue("1");
});

test("Multicast rows reject invalid endpoints and incomplete MFC resets before writing", async () => {
  const menu = "/routing/igmp-proxy/mfc";
  const add = (properties: Record<string, string>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  const input = { group: "239.1.1.1", source: "192.0.2.1", "upstream-interface": "ether1" };
  expect(await add({ ...input, group: input.source })).toContain("multicast");
  expect(await add({ ...input, source: input.group })).toContain("unicast");
  expect(await add({ ...input, "downstream-interfaces": "ether1" })).toContain("distinct");
  expect(await run("reset_routeros_properties", { menu, id: "*A", properties: input })).toContain(
    "disabled",
  );
  for (const invalid of [
    { groups: "ff02::1,2001:db8::1" },
    { sources: "239.1.1.1" },
    { sources: "invalid" },
  ])
    await expect(
      run("add_gmp_entry", {
        confirm: true,
        groups: input.group,
        interfaces: "ether1",
        ...invalid,
      }),
    ).rejects.toThrow();
  expect(
    command.mock.calls.filter(([cmd]) => cmd.includes(" reset ") || cmd.includes(" add ")),
  ).toEqual([]);
});

test("MFC unset clears only the downstream list and checks the empty value", async () => {
  const update = (extra: Record<string, unknown>) =>
    run("update_igmp_proxy_mfc", {
      id: "*A",
      confirm: true,
      unset: ["downstream_interfaces"],
      ...extra,
    });
  await expect(update({ unset: ["upstream-interface"] })).rejects.toThrow();
  expect(await update({ downstream_interfaces: "ether3" })).toContain("Cannot set and unset");
  expect(command).not.toHaveBeenCalled();
  expect(await update({})).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toBe(
    '/routing igmp-proxy mfc set numbers=*A downstream-interfaces=""',
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain('([:tostr $"downstream-interfaces"]="")');
});

test("Copies require a static MFC source and verify the resulting rule", async () => {
  const menu = "/routing/igmp-proxy/mfc";
  const copy = () =>
    run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { "copy-from": "*A", disabled: true },
    });
  command.mockResolvedValueOnce("0");
  expect(await copy()).toContain("missing");
  expect(command.mock.calls[0]?.[0]).toContain(".id=*A and !dynamic");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0");
  expect(await copy()).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain(".id=*F and !dynamic and disabled=yes");
});

test("GMP filters search the entire interface list and edits respect older CHR versions", async () => {
  await run("list_gmp_group_memberships", { interface_filter: "ether2", group_filter: "239" });
  expect(command.mock.calls[0]?.[0]).toContain('[:find $interfaces "ether2"]');
  command.mockClear();
  version.minor = 17;
  version.patch = 2;
  expect(await run("update_gmp_entry", { id: "*A", confirm: true, comment: "join" })).toContain(
    "7.17.2",
  );
  expect(await run("update_routing_settings", { check_gateway_ping_count: 2 })).toContain("7.17.2");
  expect(command).not.toHaveBeenCalled();
});

test("Basic RouterBOOT edits preserve older RouterOS support and respect device mode from 7.17", async () => {
  const menu = "/system/routerboard/settings";
  const update = () =>
    run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { "silent-boot": true },
    });
  version.minor = 16;
  command.mockResolvedValueOnce("");
  expect(await update()).toContain("accepted");
  expect(command.mock.calls[0]?.[0]).toBe("/system routerboard settings set silent-boot=yes");
  version.minor = 17;
  command
    .mockResolvedValueOnce("self set cmd\nchild silent-boot arg")
    .mockResolvedValueOnce("false");
  expect(await update()).toContain("device-mode");
  expect(command).toHaveBeenCalledTimes(3);
});

test("Peer edits preserve configured client ports unless explicitly changed or cleared", async () => {
  const peer_id = "*A";
  for (const tool of ["enable_wireguard_peer", "disable_wireguard_peer", "update_wireguard_peer"]) {
    command.mockClear();
    await run(tool, { peer_id, comment: "keep" });
    const write = command.mock.calls[1]![0];
    expect(write).toContain("get number=*A value-name=client-listen-port");
    expect(write).toContain('[:typeof $clientPort]="num"');
    expect(write).toContain("client-listen-port=$clientPort");
  }
  for (const fields of [{ client_listen_port: 0 }, { unset: ["client_listen_port"] }]) {
    command.mockClear();
    await run("update_wireguard_peer", { peer_id, ...fields });
    expect(command.mock.calls[1]![0]).not.toContain("$clientPort");
  }
  version.minor = 24;
  command.mockClear();
  await run("enable_wireguard_peer", { peer_id });
  expect(command.mock.calls[1]![0]).toBe("/interface wireguard peers enable *A");
});

test.each(["create_bonding_interface", "update_bonding_interface"])(
  "%s enforces versioned bond limits and exact timers",
  async (tool) => {
    const base = { name: "bond", slaves: "ether2", link_monitoring: "mii", mii_interval: "1ms" };
    for (const patch of [
      { mii_interval: "1500us" },
      { arp_interval: "4294967296ms" },
      { up_delay: "0.1ms" },
      { down_delay: "-1s" },
      { arp_timeout: "500ms" },
      { lacp_system_priority: 0 },
      { min_links: 4294967296 },
      { mtu: 65537 },
      { arp_ip_targets: "::1" },
      {
        arp_ip_targets: Array.from({ length: 17 }, (_, index) => `192.0.2.${index + 1}`).join(","),
      },
    ]) {
      await expect(run(tool, { ...base, ...patch })).rejects.toThrow();
    }
    expect(await run(tool, { ...base, mlag_id: 1024 })).toContain("0..1023");
    expect(await run(tool, { ...base, mii_interval: "0s" })).toContain("at least 1ms");
    expect(await run(tool, { ...base, link_monitoring: "arp", arp_interval: "0s" })).toContain(
      "at least 1ms",
    );
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValue("*A");
    await run(tool, {
      ...base,
      mlag_id: 1023,
      lacp_system_priority: 1,
      min_links: 4294967295,
      arp_interval: "0s",
      up_delay: "4294967295ms",
      down_delay: "0s",
      mtu: 65536,
    });
    for (const setting of [
      "mlag-id=1023",
      "min-links=4294967295",
      "up-delay=4294967295ms",
      "down-delay=0s",
      "arp-interval=0s",
      "lacp-system-priority=1",
      "mtu=65536",
    ])
      expect(command.mock.calls[tool.startsWith("create") ? 1 : 2]?.[0]).toContain(setting);
    version.minor = 25;
    command.mockClear();
    await run(tool, { ...base, mlag_id: 4294967295 });
    expect(command.mock.calls[tool.startsWith("create") ? 1 : 2]?.[0]).toContain(
      "mlag-id=4294967295",
    );
  },
);
test.each([17, 18, 19, 26])(
  "7.%i maps configured and learned MDB lists through every read path",
  async (minor) => {
    version.minor = minor;
    const menu = "/interface/bridge/mdb",
      member = minor < 19 ? "ports" : "interface",
      pair = "lan1,lan2";
    await run("list_bridge_mdb", { interface_filter: pair, on_interface_filter: pair });
    expect(command.mock.calls[0]?.[0]).toContain(
      `([:tostr $"${member}"]="lan1;lan2") ([:tostr $"on-${member}"]="lan1;lan2")`,
    );
    command.mockResolvedValueOnce(
      JSON.stringify({ total: 1, rows: [{ ".id": "*1", [member]: ["lan1", "lan2"] }] }),
    );
    const r = await run("read_routeros_table", {
      menu,
      fields: ["interface"],
      filters: [{ field: "on-interface", operator: "!=", value: pair }],
    });
    expect(command.mock.calls[1]?.[0]).toContain(`([:tostr $"on-${member}"]!="lan1;lan2")`);
    expect(JSON.parse(z.string().parse(r)).rows[0].interface).toEqual(["lan1", "lan2"]);
    command.mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: member }]));
    const d = await run("describe_routeros_fields", {
      menu,
      operation: "print",
      field: "interface",
      live: true,
      reference: false,
    });
    expect(JSON.parse(z.string().parse(d)).fields[0]).toMatchObject({
      name: "interface",
      advertised: true,
    });
  },
);
test("7.17.2 MDB writes use ports and reject incomplete member names", async () => {
  version.minor = 17;
  version.patch = 2;
  const menu = "/interface/bridge/mdb",
    args = { menu, id: "*A", confirm_target: `${menu} *A` };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(
    await run("edit_routeros_item", { ...args, properties: { interface: "ether1,eth" } }),
  ).toContain("exact");
  expect(command).toHaveBeenCalledTimes(2);
  expect(
    await run("edit_routeros_item", { ...args, properties: { interface: "ether1,ether2" } }),
  ).toContain("accepted");
  expect(
    command.mock.calls.find(([cmd]) => cmd.startsWith("/interface bridge mdb set "))?.[0],
  ).toContain("ports=ether1,ether2");
});
test("MDB reset validates the native ports argument before preview on 7.17.2", async () => {
  version.minor = 17;
  version.patch = 2;
  const menu = "/interface/bridge/mdb";
  const input = {
    menu,
    id: "*A",
    properties: { bridge: "br", group: "239.1.1.1", interface: "ether1", disabled: true },
  };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(
      "self reset cmd\nchild numbers arg\nchild bridge arg\nchild group arg\nchild ports arg\nchild disabled arg",
    )
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0 X ports=ether1 disabled=yes");
  const plan = await run("reset_routeros_properties", input);
  expect(plan).toContain("ports=ether1");
  expect(plan).toContain("confirm_target");
});
test("Static MDB groups exclude unicast and permanently flooded addresses", async () => {
  const menu = "/interface/bridge/mdb";
  for (const group of [
    "bad",
    "02:00:00:00:00:01",
    "192.0.2.1",
    "224.0.0.1",
    "ff02:0:0:0:0:0:0:1",
  ]) {
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { group },
      }),
    ).toContain("multicast");
  }
  expect(command).not.toHaveBeenCalled();
});
test("VLAN copies explicitly clear inherited members and verify the new ID", async () => {
  const base = { bridge: "br", vlan_ids: "120,122-125" };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run("add_bridge_vlan", { ...base, mvrp_forbidden: "trun" })).toContain("exact");
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect(
    await run("add_bridge_vlan", {
      ...base,
      copy_from: "*A",
      tagged: "",
      untagged: "",
      mvrp_forbidden: "",
    }),
  ).toContain("verified *F");
  expect(command.mock.calls[4]?.[0]).toContain(
    'tagged="" mvrp-forbidden="" untagged="" copy-from=*A',
  );
  await run("read_routeros_table", {
    menu: "/interface/bridge/vlan",
    fields: ["bridge"],
    filters: [{ field: "tagged", value: "lan1,lan2" }],
  });
  expect(command.mock.calls.at(-1)?.[0]).toContain('([:tostr $"tagged"]="lan1;lan2")');
});
test("Early bridge tables exclude unavailable properties before querying", async () => {
  version.minor = 17;
  version.patch = 2;
  expect(
    await run("read_routeros_table", { menu: "/interface/bridge/host", fields: ["dhcpv4-status"] }),
  ).toContain("lacks dhcpv4-status");
  expect(
    await run("read_routeros_table", { menu: "/interface/bridge/vlan", fields: ["managed"] }),
  ).toContain("lacks managed");
  version.major = 6;
  try {
    expect(
      await run("add_bridge_vlan", { bridge: "br", vlan_ids: "3", mvrp_forbidden: "eth2" }),
    ).toContain("lacks mvrp-forbidden");
    const menu = "/interface/bridge/mdb";
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { bridge: "br", interface: "lan1", group: "239.1.2.3" },
      }),
    ).toContain("7.7");
    expect(command).not.toHaveBeenCalled();
  } finally {
    version.major = 7;
  }
});
test("Bridge reads include live status and compare the full bridge name", async () => {
  const menu = "/interface/bridge/port";
  await run("read_routeros_table", {
    menu,
    fields: ["interface", "forwarding", "role"],
    filters: [{ field: "bridge", value: "br545" }],
  });
  expect(command.mock.calls[0]?.[0]).toContain("print as-value stats");
  expect(command.mock.calls[0]?.[0]).toContain('([:tostr $"bridge"]="br545")');
});
test("Older bridge legends do not count as matches", async () => {
  const header = "Flags: X - disabled, I - inactive\r\n  # INTERFACE BRIDGE";
  command.mockResolvedValueOnce(header).mockResolvedValueOnce(`${header}\r\n  0 ether2 br1`);
  expect(await run("list_bridge_ports", {})).toContain("No bridge ports");
  expect(await run("list_bridge_ports", {})).toContain("ether2");
});
test("Bridge ports verify the bridge and member before add and edit", async () => {
  const menu = "/interface/bridge/port",
    args = { bridge: "br", interface: "ether" };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("0");
  expect(await run("add_bridge_port", args)).toContain("exact existing name or ID for bridge");
  expect(await run("add_bridge_port", args)).toContain("exact existing name or ID for interface");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { bridge: "br" },
    }),
  ).toContain("exact");
  expect(command).toHaveBeenCalledTimes(4);
  expect(
    command.mock.calls.every(
      ([cmd]) => cmd.includes("count-only") || cmd.includes("interface list find"),
    ),
  ).toBe(true);
});
test("Bridge port removal pins one static member and rechecks its identity", async () => {
  const args = { interface: "ether2" };
  command
    .mockResolvedValueOnce("*A;*B")
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("skipped")
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("removed");
  expect(await run("remove_bridge_port", args)).toContain("ambiguous");
  expect(command).toHaveBeenCalledOnce();
  expect(await run("remove_bridge_port", args)).toContain("unconfirmed");
  expect(command.mock.calls[2]?.[0]).toContain(
    '.id=*A and !dynamic and ([:tostr $"interface"]="ether2")',
  );
  expect(await run("remove_bridge_port", args)).toContain("removed successfully");
  expect(command.mock.calls[4]?.[0]).toContain("remove numbers=*B");
});
test("Bonding resolves every member, rejects aliases and checks primary membership before writing", async () => {
  const name = "lab",
    tool = "create_bonding_interface";
  expect(await run(tool, { name, slaves: "ether1,ether1" })).toContain("only once");
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("").mockResolvedValueOnce("");
  expect(await run(tool, { name, slaves: "ether1,eth" })).toContain("exact");
  expect(await run("update_bonding_interface", { name, primary: "eth" })).toContain("exact");
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("*1").mockResolvedValueOnce("ether1");
  expect(await run(tool, { name, slaves: "ether1,*1" })).toContain("only once");
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("*2");
  expect(
    await run(tool, { name, mode: "active-backup", slaves: "ether1", primary: "ether2" }),
  ).toContain("one of");
  expect(command.mock.calls.every(([cmd]) => cmd.startsWith(":put [/interface "))).toBe(true);
});

test("Mesh reset checks the original name on 7.17.2 and verifies native delay and TTL units", async () => {
  version.minor = 17;
  version.patch = 2;
  const tool = "reset_routeros_properties",
    menu = "/interface/mesh",
    id = "*A";
  const input = {
    menu,
    id,
    properties: {
      name: "stage",
      disabled: true,
      "hwmp-rann-propagation-delay": ".17",
      "hwmp-prep-lifetime": "98s",
    },
  };
  expect(await run(tool, { menu, id, properties: {} })).toContain("Specify disabled");
  expect(
    await run(tool, { menu, id, properties: { disabled: true, "hwmp-rann-interval": "23s" } }),
  ).toContain("cannot exceed");
  let delay = 17;
  command.mockImplementation(async (cmd) => {
    if (cmd.includes("inspect"))
      return "self reset cmd\nchild numbers arg\nchild name arg\nchild disabled arg\nchild hwmp-rann-propagation-delay arg\nchild hwmp-prep-lifetime arg";
    if (cmd.includes("count-only")) return "1";
    if (cmd.includes("print detail")) return "*A name=stage";
    if (cmd.startsWith(":local ids")) return `found\nv=stage\nv=true\nv=${delay}\nv=00:01:38`;
    return "";
  });
  const plan = JSON.parse(z.string().parse(await run(tool, input)));
  expect(plan.command).toContain("/interface mesh reset numbers=*A disabled=yes");
  expect(plan.command).not.toContain("name=");
  expect(command.mock.calls.some(([line]) => line.includes("and name=stage"))).toBe(true);
  const approved = { ...input, confirm_target: plan.confirm_target };
  expect(await run(tool, approved)).toContain("Mesh reset verified");
  delay = 50;
  expect(await run(tool, approved)).toContain("unconfirmed (hwmp-rann-propagation-delay)");
});

test("Mesh ports require both exact attachments and an explicit enabled state during reset", async () => {
  const menu = "/interface/mesh/port",
    id = "*A",
    tool = "reset_routeros_properties";
  command.mockImplementation(async (cmd) => {
    if (cmd.startsWith(":put [/interface mesh find where name=stage")) return "*5";
    if (cmd.startsWith(":put [/interface find where name=ether2")) return "*2";
    if (cmd.startsWith(":local ids")) return "found\nv=true";
    if (cmd.includes("count-only")) return "1";
    return "";
  });
  const properties = { mesh: "stage", interface: "ether2", disabled: true };
  const create = (fields: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties: fields });
  expect(await create({ disabled: true })).toContain("Supply interface");
  expect(await create({ "copy-from": "*A", disabled: true })).toContain("different interface");
  for (const missing of Object.keys(properties)) {
    expect(
      await run(tool, {
        menu,
        id,
        properties: Object.fromEntries(Object.entries(properties).filter(([k]) => k !== missing)),
      }),
    ).toContain("Supply mesh");
  }
  expect(
    await run("edit_routeros_item", {
      menu,
      id,
      confirm_target: `${menu} ${id}`,
      properties: { mesh: "sta" },
    }),
  ).toContain("exact");
  expect(command.mock.calls.every(([line]) => !line.includes(" set "))).toBe(true);
  expect(
    await run("edit_routeros_item", { menu, id, confirm_target: `${menu} ${id}`, properties }),
  ).toContain("verified");
  expect(
    command.mock.calls.some(([line]) => line.includes("mesh=*5 interface=*2 disabled=yes")),
  ).toBe(true);
});

test("Mesh inventory includes stable IDs and flags a failed table read", async () => {
  command
    .mockResolvedValueOnce("*5 stage")
    .mockResolvedValueOnce("*A ether2")
    .mockResolvedValueOnce("");
  expect(await run("list_mesh_interfaces", {})).toContain("*A ether2");
  expect(command.mock.calls[0]?.[0]).toBe("/interface mesh print detail show-ids");
  expect(command.mock.calls[1]?.[0]).toBe("/interface mesh port print detail show-ids");
  command.mockResolvedValueOnce("bad command name mesh");
  expect(await run("list_mesh_interfaces", {})).toContain("Error:");
});

test("Bond reset binds member order and the original name even on 7.17.2", async () => {
  version.minor = 17;
  version.patch = 2;
  const tool = "reset_routeros_properties",
    menu = "/interface/bonding",
    id = "*A";
  expect(await run(tool, { menu, id, properties: {} })).toContain("Specify disabled");
  const input = { menu, id, properties: { name: "bond", slaves: "e3,e2", disabled: true } };
  command.mockImplementation(async (cmd) => {
    if (cmd.includes("inspect"))
      return "self reset cmd\nchild numbers arg\nchild slaves arg\nchild name arg\nchild disabled arg";
    if (cmd.startsWith(":put [/interface find")) return cmd.includes("e3") ? "*3" : "*2";
    if (cmd.includes("count-only")) return "1";
    if (cmd.includes("print detail")) return "*A name=bond";
    if (cmd.startsWith(":local ids")) return "found\nv=e2;e3\nv=true";
    return "";
  });
  const plan = JSON.parse(z.string().parse(await run(tool, input)));
  expect(plan.command).toBe("/interface bonding reset numbers=*A slaves=*3,*2 disabled=yes");
  expect(command.mock.calls.some(([cmd]) => cmd.includes("and name=bond"))).toBe(true);
  expect(await run(tool, { ...input, confirm_target: plan.confirm_target })).toContain(
    "unconfirmed (slaves)",
  );
});

test.each(["1m", "59s"])(
  "7.17.2 verifies VXLAN ARP timeout %s by reading its duration",
  async (saved) => {
    version.minor = 17;
    version.patch = 2;
    const tool = "reset_routeros_properties",
      input = {
        menu: "/interface/vxlan",
        id: "*A",
        properties: { "arp-timeout": "60s", disabled: true },
      };
    command.mockImplementation(async (cmd) => {
      if (cmd.includes("inspect"))
        return "self reset cmd\nchild numbers arg\nchild arp-timeout arg\nchild disabled arg";
      if (cmd.startsWith(":local ids")) return `found\nv=${saved}`;
      if (cmd.includes("count-only")) return "1";
      if (cmd.includes("print detail")) return "*A name=vx";
      return "";
    });
    const plan = JSON.parse(z.string().parse(await run(tool, input)));
    expect(await run(tool, { ...input, confirm_target: plan.confirm_target })).toContain(
      saved === "1m" ? "VXLAN reset verified" : "arp-timeout unconfirmed",
    );
  },
);
test("RouterOS 7.17.2 rejects later link fields before reading or writing", async () => {
  version.minor = 17;
  version.patch = 2;
  for (const [menu, key] of [
    ["/interface/bridge/port", "rx-bpdu"],
    ["/interface/bonding", "lacp-system-id"],
  ]) {
    expect(await run("read_routeros_table", { menu, fields: [key] })).toContain(`lacks ${key}`);
  }
  expect(
    await run("add_bridge_port", { bridge: "br", interface: "ether2", trusted_arp: true }),
  ).toContain("lacks trusted-arp");
  expect(
    await run("update_bonding_interface", { name: "bond", lacp_system_priority: 10 }),
  ).toContain("lacks lacp-system-priority");
  expect(command).not.toHaveBeenCalled();
});
test("Bond edits and copies preserve the active monitor and clear inactive ARP targets explicitly", async () => {
  const tool = "update_bonding_interface",
    name = "bond";
  expect(
    await run("create_bonding_interface", { name, slaves: "ether2", link_monitoring: "arp" }),
  ).toContain("IPv4 target");
  expect(
    await run("reset_routeros_properties", {
      menu: "/interface/bonding",
      id: "*A",
      properties: { "mlag-id": 1024 },
    }),
  ).toContain("0..1023");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("arp");
  expect(await run(tool, { name, unset: ["arp_ip_targets"] })).toContain("IPv4 target");
  expect(command.mock.calls[0]?.[0]).toContain("value-name=link-monitoring");
  command.mockResolvedValueOnce("00:00:00");
  expect(
    await run("create_bonding_interface", {
      name,
      slaves: "ether2",
      copy_from: "*B",
      link_monitoring: "mii",
    }),
  ).toContain("1ms");
  expect(command.mock.calls[1]?.[0]).toContain("number=*B value-name=mii-interval");
  command.mockResolvedValueOnce("mii").mockResolvedValue("*A");
  await run(tool, { name, arp_ip_targets: "" });
  expect(command.mock.calls[4]?.[0]).toContain('arp-ip-targets=""');
  await run(tool, { name, link_monitoring: "none", unset: ["arp-ip-targets"] });
  expect(command.mock.calls[7]?.[0]).toContain('arp-ip-targets=""');
});
test("Bond copies require a free MLAG ID or explicit zero when the source has one", async () => {
  const tool = "create_bonding_interface",
    base = { name: "copy", copy_from: "*B", slaves: "ether3" };
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("1");
  expect(await run(tool, base)).toContain("unused mlag_id");
  expect(command.mock.calls[0]?.[0]).toContain(".id=*B and !mlag-id");
  expect(await run(tool, { ...base, mlag_id: 10 })).toContain("unused mlag_id");
  expect(command.mock.calls[1]?.[0]).toContain("where mlag-id=10");
  command
    .mockResolvedValueOnce("*3")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("found\nv=\nv=ether3");
  expect(await run(tool, { ...base, mlag_id: 0 })).toContain("verified *F");
  expect(command.mock.calls[4]?.[0]).toContain("mlag-id=0");
});
test.each(["vrrp", "vlan"])(
  "Exact %s parents are required when reading and changing membership",
  async (kind) => {
    const menu = `/interface/${kind}`;
    const args = { name: "lab", interface: "upl", ...(kind === "vlan" ? { vlan_id: 123 } : {}) };
    command.mockResolvedValue("0");
    for (const op of ["create", "update"]) {
      expect(await run(`${op}_${kind}_interface`, args)).toContain("exact existing");
    }
    const check = '/interface print count-only where name="upl"';
    expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([check, check]);
    await run(`list_${kind}_interfaces`, { interface_filter: "upl" });
    expect(command.mock.calls.at(-1)?.[0]).toContain('([:tostr $"interface"]="upl")');
    await run("read_routeros_table", {
      menu,
      fields: ["name"],
      filters: [{ field: "interface", value: "upl", operator: "!=" }],
    });
    expect(command.mock.calls.at(-1)?.[0]).toContain('([:tostr $"interface"]!="upl")');
  },
);
test("Link filters compare the name behind a pinned parent or VRRP group ID", async () => {
  const name = "[/interface get number=*A value-name=name]";
  for (const kind of ["vlan", "vrrp"]) {
    await run(`list_${kind}_interfaces`, { interface_filter: "*A" });
    expect(command.mock.calls.at(-1)?.[0]).toContain(`([:tostr $"interface"]=${name})`);
    await run("read_routeros_table", {
      menu: `/interface/${kind}`,
      fields: ["name"],
      filters: [
        { field: kind === "vlan" ? "interface" : "group-master", value: "*A", operator: "!=" },
      ],
    });
    const field = kind === "vlan" ? "interface" : "group-authority";
    expect(command.mock.calls.at(-1)?.[0]).toContain(`([:tostr $"${field}"]!=${name})`);
  }
});
test("VRRP checks the exact group leader and preserves the none sentinel", async () => {
  const menu = "/interface/vrrp";
  command.mockResolvedValueOnce("0");
  expect(await run("update_vrrp_interface", { name: "member", group_master: "auth" })).toContain(
    "exact",
  );
  expect(command.mock.calls[0]?.[0]).toBe('/interface vrrp print count-only where name="auth"');
  await run("read_routeros_table", {
    menu,
    fields: ["name"],
    filters: [{ field: "group-master", value: "none" }],
  });
  expect(command.mock.calls[1]?.[0]).toContain('([:tostr $"group-authority"]="")');
});
test("VRRP priority 255 is accepted only on verified RouterOS 6", async () => {
  const tool = "update_vrrp_interface",
    args = { name: "lab", priority: 255 };
  expect(await run(tool, args)).toContain("1..254");
  await expect(run(tool, { ...args, priority: 256 })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  version.major = 6;
  try {
    await run(tool, args);
    expect(command.mock.calls[0]?.[0]).toContain("priority=255");
    await run("read_routeros_table", {
      menu: "/interface/vrrp",
      fields: ["master", "backup", "running"],
    });
    expect(command.mock.calls.at(-1)?.[0]).toContain("/interface vrrp get");
  } finally {
    version.major = 7;
  }
});
test("VLAN forced MAC must be a nonzero unicast address and available on the target", async () => {
  const tool = "update_vlan_interface",
    name = "guest";
  for (const forced_mac_address of ["bad", "00:00:00:00:00:00", "01:00:5E:01:02:03"])
    await expect(run(tool, { name, forced_mac_address })).rejects.toThrow();
  version.minor = 24;
  expect(await run(tool, { name, forced_mac_address: "02:00:00:00:05:47" })).toContain(
    "lacks forced-mac-address",
  );
  version.minor = 17;
  version.patch = 2;
  expect(await run("update_vrrp_interface", { name, connection_tracking_port: 8125 })).toContain(
    "lacks connection-tracking-port",
  );
  expect(
    await run("read_routeros_table", { menu: "/interface/vrrp", fields: ["v3-checksum-as-v2"] }),
  ).toContain("lacks v3-checksum-as-v2");
  expect(command).not.toHaveBeenCalled();
});
test("VRRP interval checks use the new, current or copied protocol version", async () => {
  const name = "branch",
    create = "create_vrrp_interface",
    edit = "update_vrrp_interface";
  const input = { name, interface: "ether2", disabled: true };
  expect(await run(create, { ...input, interval: "40970ms" })).toContain("40.96s");
  expect(await run(edit, { name, version: "3", interval: "41s" })).toContain("40.96s");
  expect(command).not.toHaveBeenCalled();
  await run(create, { ...input, interval: "40960ms" });
  expect(command.mock.calls[1]?.[0]).toContain("interval=40960ms");
  command.mockClear();
  command.mockResolvedValueOnce("3").mockResolvedValueOnce("00:04:15").mockResolvedValueOnce("3");
  expect(await run(edit, { name, interval: "41s" })).toContain("40.96s");
  expect(await run(edit, { name, version: "3" })).toContain("40.96s");
  expect(await run(create, { ...input, copy_from: "*B", interval: "255s" })).toContain("40.96s");
  expect(command.mock.calls[2]?.[0]).toContain("number=*B value-name=version");
  expect(command).toHaveBeenCalledTimes(3);
  command.mockResolvedValueOnce("2");
  await run(edit, { name, interval: "255s" });
  expect(command.mock.calls[4]?.[0]).toContain("interval=255s");
  command.mockRejectedValueOnce(new Error("offline"));
  expect(await run(edit, { name, interval: "45s" })).toContain("Cannot verify");
});

test("VRRP rejects lossy intervals and redacts passwords from readbacks and failures", async () => {
  const name = "update_vrrp_interface";
  await expect(run(name, { name: "lab", interval: "123ms" })).rejects.toThrow();
  await expect(run(name, { name: "lab", password: "x".repeat(17) })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce('0 name=lab password="private362"');
  expect(await run(name, { name: "lab", interval: "120ms", vrid: 0 })).not.toContain("private362");
  command.mockRejectedValueOnce(new Error("private362"));
  expect(await run(name, { name: "lab", password: "private362" })).toContain("unconfirmed");
});

test("PPP profiles need both directions of queue-type on 7.26", async () => {
  for (const name of ["create_ppp_profile", "update_ppp_profile"]) {
    for (const queue_type of ["default", "default/", "/default"])
      expect(await run(name, { name: "lab", queue_type })).toContain("upload/download");
  }
  expect(command).not.toHaveBeenCalled();
  await run("create_ppp_profile", { name: "lab", queue_type: "default/default" });
  expect(command.mock.calls[0]![0]).toContain("queue-type=default/default");
  version.minor = 25;
  command.mockClear();
  await run("create_ppp_profile", { name: "lab", queue_type: "default" });
  expect(command.mock.calls[0]![0]).toContain("queue-type=default");
});
test("PPP account edits preserve omitted 64-bit limits on the same row", async () => {
  const name = "update_ppp_secret";
  expect(await run(name, { name: "lab", unset: ["limit_bytes_in"] })).toContain("zero");
  expect(command).not.toHaveBeenCalled();
  expect(await run(name, { name: "lab", comment: "test" })).toContain("exactly one");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("0").mockResolvedValueOnce("");
  expect(await run(name, { name: "lab", new_name: "two", limit_bytes_in: 0 })).toContain(
    "verified",
  );
  const write = command.mock.calls[3]![0];
  expect(write).toContain(":local quotaIn 0;");
  expect(write).toContain(":local quotaOut [/ppp secret get number=*F value-name=limit-bytes-out]");
  expect(write).toContain(
    "/ppp secret set numbers=*F name=two limit-bytes-in=$quotaIn limit-bytes-out=$quotaOut",
  );
  expect(write).toContain(
    "/ppp secret find where .id=*F and limit-bytes-in=$quotaIn and limit-bytes-out=$quotaOut",
  );
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("failure: PPP quota check failed");
  expect(await run(name, { name: "two", limit_bytes_out: "9223372036854775807" })).toMatch(
    /^Error/,
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain(":local quotaOut 9223372036854775807;");
});

test("PPP comments and address clears carry both quotas through set", async () => {
  const menu = "/ppp/secret",
    id = "*A";
  for (const edit of [{ properties: { comment: "kept" } }, { unset: ["remote-address"] }]) {
    await run("edit_routeros_item", { menu, id, confirm_target: `${menu} ${id}`, ...edit });
    const write = command.mock.calls.at(-1)?.[0];
    expect(write).toContain("/ppp secret set numbers=*A");
    expect(write).toContain("limit-bytes-in=$quotaIn limit-bytes-out=$quotaOut");
  }
});

test("HotSpot and PPP reject inexact, negative and out-of-range byte limits before writing", async () => {
  for (const [name, args] of [
    ["create_ppp_secret", { name: "lab", password: "test" }],
    ["update_ppp_secret", { name: "lab" }],
    ["add_hotspot_user", { name: "lab", password: "test", confirm: true }],
    ["update_hotspot_user", { id: "*A", confirm: true }],
  ] as const) {
    const schema = z.object(tools.get(name)!.inputSchema!);
    expect(schema.safeParse({ ...args, limit_bytes_in: "9223372036854775807" }).success, name).toBe(
      true,
    );
    for (const limit_bytes_in of [
      "9223372036854775808",
      Number.MAX_SAFE_INTEGER + 1,
      "1e2",
      "-1",
      -1,
      0.5,
    ])
      await expect(run(name, { ...args, limit_bytes_in })).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
});

test("HotSpot profile shared-users rejects values RouterOS clamps or wraps", async () => {
  for (const value of [-1, 2147483648, "2147483648"]) {
    const menu = "/ip/hotspot/user/profile";
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*1",
        properties: { "shared-users": value },
        confirm_target: `${menu} *1`,
      }),
    ).toContain("2147483647");
  }
  expect(command).not.toHaveBeenCalled();
});

test("inventory preserves full byte counts and separates durations from timestamps", async () => {
  const read = "read_routeros_table";
  command.mockResolvedValueOnce(
    '{"total":1,"rows":[{".id":"*1","limit-bytes-in":9007199254740993,"limit-bytes-out":42,"last-logged-out":"2026-01-02 00:00:00"}]}',
  );
  const data = await run(read, {
    menu: "/ppp/secret",
    fields: ["limit-bytes-in", "limit-bytes-out", "last-logged-out"],
  });
  expect(JSON.parse(z.string().parse(data)).rows[0]).toEqual({
    ".id": "*1",
    "limit-bytes-in": "9007199254740993",
    "limit-bytes-out": 42,
    "last-logged-out": "2026-01-02 00:00:00",
  });
  expect(command.mock.calls[0]?.[0]).not.toContain("foreach duration");
  await run(read, {
    menu: "/ip/hotspot/user/profile",
    fields: ["session-timeout", "mac-cookie-timeout", "add-mac-cookie", "shared-users"],
  });
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    ':foreach duration in={"session-timeout";"mac-cookie-timeout"}',
  );
});

test.each([
  ["/openflow/flow", ["switch", "match", "actions", "info", "table-id", "duration"]],
  ["/openflow/meter", ["id"]],
  ["/openflow/group", ["id"]],
] as const)(
  "OpenFlow public columns preserve CLI id and stable row ID on %s",
  async (menu, fields) => {
    const row = {
      ".id": "*C",
      ...Object.fromEntries(fields.map((k) => [k, k === "id" ? 52 : "test"])),
    };
    command.mockResolvedValueOnce(
      JSON.stringify({ total: 1, rows: [{ ...row, comment: "hidden" }] }),
    );
    const data = JSON.parse(z.string().parse(await run("read_routeros_table", { menu, fields })));
    expect(data.rows).toEqual([row]);
    expect(command.mock.calls[0]?.[0]).toContain(`proplist=${fields.join(",")}`);
  },
);
test.each([
  ["/openflow", "passive-port", 0, "disabled"],
  ["/system/resource/irq", "cpu", 4294967295, "auto"],
] as const)(
  "display the CLI sentinel for %s while keeping raw get available",
  async (menu, value_name, code, display) => {
    const row = { ".id": "*1", [value_name]: code },
      read = "read_routeros_table";
    command.mockResolvedValueOnce(
      JSON.stringify({ total: 2, rows: [row, { ".id": "*2", [value_name]: 2 }] }),
    );
    expect(
      JSON.parse(z.string().parse(await run(read, { menu, fields: [value_name] }))).rows.map(
        (r: Record<string, unknown>) => r[value_name],
      ),
    ).toEqual([display, 2]);
    const args = { menu, id: "*1", value_name };
    await run(read, args);
    await run(read, { ...args, as_string: false });
    expect(command.mock.calls[1]?.[0]).toContain("as-string");
    expect(command.mock.calls[2]?.[0]).not.toContain("as-string");
  },
);
test("OpenFlow validates complete controller entries, datapath and port numbers before writing", async () => {
  const menu = "/openflow",
    id = "*1";
  for (const fields of [
    { "datapath-id": "65536/02:00:00:00:00:01" },
    { "datapath-id": "22" },
    { "passive-port": 0 },
    { "passive-port": "1.5" },
    { controllers: "tls/192.0.2.1/6653,tcp/2001:db8::1/65536" },
    { controllers: "tls/[2001:db8::1]/6653" },
    { controllers: "tcp/192.0.2.1" },
  ]) {
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { name: "lab", ...fields },
      }),
    ).toMatch(/^Error:/);
  }
  for (const v of [0, "1.5", 4294967041])
    expect(
      await run("reset_routeros_properties", {
        menu: "/openflow/port",
        id,
        properties: { "port-id": v },
      }),
    ).toContain("4294967040");
  expect(command).not.toHaveBeenCalled();
  const args = { menu, id, confirm_target: `${menu} ${id}` };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("edit_routeros_item", {
      ...args,
      properties: {
        "datapath-id": "0x20/02:00:00:00:00:01",
        "passive-port": "disabled",
        controllers: "tls/2001:db8::1/6653,tls/192.0.2.1/1.5k",
      },
    }),
  ).toContain("verified");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "and controllers=tls/2001:db8::1/6653,tls/192.0.2.1/1.5k",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("edit_routeros_item", { ...args, unset: ["verify-peer"] })).toContain(
    "unconfirmed",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain("and verify-peer=if-cert-present");
});
test("OpenFlow port copies check global interface ownership and switch-specific IDs", async () => {
  const menu = "/openflow/port";
  const copy = (properties: Record<string, unknown>) =>
    run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { "copy-from": "*A", ...properties },
    });
  expect(await copy({ switch: "other" })).toContain("unused interface");
  expect(await copy({ interface: "ether2", switch: "other" })).toContain("occupied");
  expect(await copy({ interface: "ether3", "port-id": 42 })).toContain("occupied");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/openflow port print count-only where interface=ether2 or ( switch=other and port-id=[/openflow port get number=*A value-name=port-id] )",
    "/openflow port print count-only where interface=ether3 or ( switch=[/openflow port get number=*A value-name=switch] and port-id=42 )",
  ]);
});
test("OpenFlow resets bind the confirmation to port-id even when detail omits it", async () => {
  const reset = "reset_routeros_properties",
    id = "*2",
    menu = "/openflow/port";
  for (const m of [menu, "/openflow"])
    expect(await run(reset, { menu: m, id, properties: { disabled: true } })).toContain(
      "OpenFlow reset requires",
    );
  expect(command).not.toHaveBeenCalled();
  const properties = { switch: "lab", interface: "ether2", "port-id": "1.5k", disabled: true };
  const args = { menu, id, properties };
  for (const n of [10, 11])
    command
      .mockResolvedValueOnce(
        [
          "self reset cmd",
          ...["numbers", ...Object.keys(properties)].map((k) => `child ${k} arg`),
        ].join("\n"),
      )
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(JSON.stringify([{ ".id": id, "port-id": n }]));
  const plan = JSON.parse(z.string().parse(await run(reset, args)));
  expect(plan.command).toContain("port-id=1.5k disabled=yes");
  expect(command.mock.calls[1]?.[0]).toContain("and !dynamic");
  expect(command.mock.calls[2]?.[0]).toContain(
    "proplist=comment,interface,port-id,switch,disabled",
  );
  expect(await run(reset, { ...args, confirm_target: plan.confirm_target })).toContain(
    "state changed",
  );
  expect(command).toHaveBeenCalledTimes(6);
});
test("OID pages verify all requested IDs and keep only numeric identifiers", async () => {
  const menu = "/interface",
    input = { menu, print_mode: "oid" };
  const name = ".1.3.6.1.2.1.2.2.1.2.2",
    bytes = ".1.3.6.1.2.1.2.2.1.10.2";
  const raw = `2\r\n*2;*1\r\nFlags: R - RUNNING\r\n*2 R name=${name} comment=fixture\r\n bytes-in=${bytes} __proto__=${bytes} load=37\r\n*1 X\r\nend-oid`;
  command.mockResolvedValueOnce(raw);
  expect(JSON.parse((await run("read_routeros_table", input)) as string).rows).toEqual([
    { ".id": "*2", name, "bytes-in": bytes },
    { ".id": "*1" },
  ]);
  command.mockResolvedValueOnce(raw);
  expect(
    JSON.parse((await run("read_routeros_table", { ...input, fields: ["bytes-in"] })) as string)
      .rows[0],
  ).toEqual({ ".id": "*2", "bytes-in": bytes });
  expect(command.mock.calls.at(-1)?.[0]).not.toContain("proplist");
  for (const bad of [
    raw.replace("end-oid", ""),
    raw.replace("*2;*1", "*1;*2"),
    raw.replace("*1 X", ""),
    raw.replace("*2;*1", "*2;*2"),
  ]) {
    command.mockResolvedValueOnce(bad);
    expect(await run("read_routeros_table", input)).toContain("Error:");
  }
  expect(printSelection("/interface print oid show-ids where name=ether1")).toEqual({
    tool: "read_routeros_table",
    args: { ...input, filters: [{ field: "name", value: "ether1" }] },
  });
  expect(printSelection("/interface print oid stats")).toBeUndefined();
  expect(printSelection("/interface print oid count-only")).toBeUndefined();
  expect(await run("read_routeros_table", { ...input, order_by: "name" })).toContain("Error:");
  expect(await run("read_routeros_table", { ...input, menu: "/user" })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(6);
});
test("singleton OIDs exclude ordinary values, get inputs and unsupported menus", async () => {
  const input = { menu: "/system/resource", print_mode: "oid" };
  const tool = "read_routeros_settings";
  expect(printSelection("/system resource print oid")).toEqual({ tool, args: input });
  expect(bindings("/system/resource/print", []).find((b) => b.tool === tool)?.fields).toContain(
    "oid",
  );
  const oid = ".1.3.6.1.2.1.25.2.2.0";
  command.mockResolvedValueOnce(
    `used-memory: ${oid}\r\n cpu-load: 37\r\n  note: fixture\r\n  uptime: ${oid}\r\nend-oid`,
  );
  expect(
    JSON.parse(
      (await run(tool, { ...input, fields: ["used-memory", "cpu-load", "note"] })) as string,
    ).values,
  ).toEqual({ "used-memory": oid });
  expect(command.mock.calls[0]?.[0]).toContain("/system resource print oid");
  for (const extra of [
    { value_name: "cpu-load" },
    { menu: "/system/clock" },
    { config: true },
    { as_string: false },
  ]) {
    expect(await run(tool, { ...input, ...extra })).toContain("Error:");
  }
  expect(command).toHaveBeenCalledTimes(1);
});
test("certificate scopes select rows before pagination, counting and grouping", async () => {
  const tool = "read_routeros_table",
    menu = "/certificate";
  for (const entry_type of ["active", "inactive"]) {
    const args = { menu, entry_type };
    expect(printSelection(`/certificate print ${entry_type} count-only`)).toEqual({
      tool,
      args: { ...args, count_only: true },
    });
    command.mockResolvedValueOnce('{"total":1,"rows":[]}');
    await run(tool, { ...args, offset: 1 });
    const query = command.mock.calls.at(-1)?.[0];
    expect(query).toContain(`/certificate print as-value ${entry_type} proplist=name`);
    expect(query).toContain(":local ids $scopedIds; :local page [:pick $ids 1 ");
    expect(query).not.toContain("/certificate find");
    expect(await run(tool, { ...args, count_only: true })).toBe("1");
    expect(command.mock.calls.at(-1)?.[0]).toBe(`/certificate print count-only ${entry_type}`);
    command.mockResolvedValueOnce('{"total":0,"groups":[]}');
    await run(tool, { ...args, group_by: "trusted", ids_only: true });
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      `print as-value show-ids ${entry_type} group-by=trusted`,
    );
  }
  expect(printSelection("/certificate print active inactive")).toBeUndefined();
  expect(await run(tool, { menu, entry_type: "dynamic" })).toContain("Error:");
});
test("active DHCP columns preserve waiting rows", async () => {
  for (const menu of ["/ip/dhcp-server/lease", "/ipv6/dhcp-server/binding", "/dude/ros/lease"]) {
    const args = { menu, print_mode: "active" };
    expect(printSelection(`${menu}/print active`)).toEqual({ tool: "read_routeros_table", args });
    command.mockResolvedValueOnce('{"total":1,"rows":[{".id":"*2","status":"waiting"}]}');
    expect(JSON.parse((await run("read_routeros_table", args)) as string).rows[0].status).toBe(
      "waiting",
    );
    expect(command.mock.calls.at(-1)?.[0]).not.toContain("where status");
  }
});
test("queue quantities reject truncation and convert binary memory before sending", async () => {
  for (const bad of [
    { pcq_limit: "1.5KiB" },
    { pcq_rate: "5G" },
    { pcq_burst_time: "0s" },
    { cake_overhead_scheme: "ether" },
    { pcq_classifier: "src" },
    { cake_rtt: "1ns" },
    { fq_codel_target: "4294967296us" },
    { codel_ce_threshold: "4294967295us" },
    { cake_memlimit: "4GiB" },
    { cake_bandwidth: "9223372036854775808" },
  ]) {
    await expect(run("create_queue_type", { name: "q", ...bad })).rejects.toThrow();
  }
  for (const bad of [
    { bucket_size: "0.1/0.0001" },
    { total_bucket_size: "11" },
    { max_limit: "0/0.1" },
    { burst_time: "1s/1.5s" },
  ]) {
    await expect(run("update_simple_queue", { name: "q", ...bad })).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
  await run("create_queue_type", {
    name: "q",
    kind: "fq-codel",
    fq_codel_memlimit: "1.5MiB",
    fq_codel_target: "1.5ms",
  });
  expect(command.mock.calls[0]?.[0]).toContain("fq-codel-memlimit=1572864");
  expect(command.mock.calls[0]?.[0]).toContain("fq-codel-target=1.5ms");
});
test("queue algorithm and inherited CAKE schemes cannot silently override manual settings", async () => {
  expect(await run("create_queue_type", { name: "x", kind: "pcq", cake_nat: true })).toContain(
    "not a pcq",
  );
  expect(
    await run("create_queue_type", { name: "x", cake_rtt_scheme: "lan", cake_rtt: "5ms" }),
  ).toContain("Clear cake_rtt_scheme");
  command
    .mockResolvedValueOnce("value=pcq")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("value=cake")
    .mockResolvedValueOnce("value=ethernet");
  expect(await run("create_queue_type", { name: "x", copy_from: "*F", cake_nat: true })).toContain(
    "not a pcq",
  );
  expect(await run("update_queue_type", { name: "x", cake_overhead: 0 })).toContain(
    "Clear cake_overhead_scheme",
  );
  expect(command.mock.calls).toHaveLength(4);
  expect(command.mock.calls[3]?.[0]).toContain("get number=*F value-name=cake-overhead-scheme");
});
test("queue type changes preserve explicit clears", async () => {
  command.mockResolvedValueOnce("*F");
  await run("update_queue_type", {
    name: "q",
    kind: "cake",
    cake_overhead_scheme: "",
    cake_overhead: 32,
  });
  expect(command.mock.calls[1]?.[0]).toContain('cake-overhead-scheme=""');
  command.mockClear();
  await run("create_queue_type", { name: "new", kind: "pcq", pcq_classifier: "" });
  expect(command.mock.calls[0]?.[0]).toContain('pcq-classifier=""');
});
test("queue clears use per-field values and reject conflicting assignments", async () => {
  expect(await run("update_queue_tree", { name: "q", unset: ["parent"] })).toContain(
    "Cannot unset",
  );
  expect(
    await run("update_queue_type", { name: "q", cake_memlimit: "1MiB", unset: ["cake-memlimit"] }),
  ).toContain("Cannot set and clear");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("value=cake");
  await run("update_queue_type", { name: "q", cake_rtt: "15ms", unset: ["cake_rtt_scheme"] });
  expect(command.mock.calls[2]?.[0]).toContain("cake-rtt=15ms cake-rtt-scheme=none");
  command.mockClear();
  command.mockResolvedValueOnce("*A");
  await run("update_queue_tree", { name: "q", unset: ["burst-limit", "packet_mark"] });
  expect(command.mock.calls[1]?.[0]).toContain('burst-limit=0 packet-mark=""');
});
test.each(["update_queue_tree", "update_simple_queue"])(
  "%s verifies a renamed queue by its original ID",
  async (name) => {
    command
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(
        name === "update_queue_tree" ? "found\nv=235" : "found\nv=0.235/0.235",
      );
    expect(await run(name, { name: "missing", new_name: "other" })).toContain(
      "Expected exactly one",
    );
    expect(await run(name, { name: "q", new_name: "other", bucket_size: "0.235" })).toContain(
      "verified on *A",
    );
    expect(command.mock.calls[3]?.[0]).toContain("set name=other bucket-size=");
    expect(command.mock.calls[4]?.[0]).toContain("where .id=*A and name=other");
  },
);
test("queue resets require an explicit identity and placement, and use the same quantity parsers", async () => {
  const reset = (menu: string, properties: Record<string, unknown>) =>
    run("reset_routeros_properties", { menu, id: "*A", properties });
  expect(await reset("/queue/simple", {})).toContain("Specify a name");
  expect(await reset("/queue/tree", { name: "q" })).toContain("parent and disabled");
  expect(await reset("/queue/type", { name: "q", kind: "pcq", "cake-mpu": 1 })).toContain(
    "not a pcq",
  );
  expect(await reset("/queue/tree", { name: "q", "burst-time": "0.5s" })).toContain("burst-time");
  expect(command).not.toHaveBeenCalled();
});
test.each([
  ["/interface/mesh", "hwmp-rann-propagation-delay", "0.13", "0.139"],
  ["/interface/mesh", "hwmp-default-hoplimit", "255", "0"],
  ["/interface/mesh", "arp-timeout", "0s", "1257ms"],
  ["/interface/mesh", "hwmp-prep-lifetime", "1h", "3601s"],
  ["/interface/mesh", "hwmp-preq-waiting-time", "30s", "0s"],
  ["/interface/mesh", "hwmp-rann-interval", "1800s", "1801s"],
  ["/interface/mesh", "hwmp-rann-lifetime", "1h", "1257ms"],
  ["/interface/mesh/port", "hello-interval", "60s", "61s"],
  ["/interface/mesh", "hwmp-preq-retries", "10", "11"],
  ["/interface/mesh", "mtu", "1500", "1501"],
  ["/interface/mesh/port", "path-cost", "1.5k", "4294967296"],
  ["/interface/xfrm", "mtu", "1280", "1279"],
  ["/interface/sstp-client", "proxy-port", "65535", "65536"],
  ["/interface/ethernet", "sfp-shutdown-temperature", "90C", "-1"],
  ["/interface/wireless/channels", "frequency", "2412.125", "2412.1254"],
  ["/interface/wireless/channels", "width", "20", "4294967.296"],
  ["/interface/wireless/nstreme", "framer-limit", "100", "99"],
  ["/interface/wireless/nstreme-dual", "framer-limit", "64", "4001"],
  ["/caps-man/access-list", "ap-tx-limit", "2.5M", "1.00001k"],
  ["/caps-man/configuration", "hw-retries", "15", "16"],
  ["/caps-man/interface", "configuration.max-sta-count", "1k", "2008"],
  ["/interface/wifi/steering", "transition-threshold", "-125", "2147483648"],
  ["/ip/dhcp-server/network", "address", "192.0.2.0/255.255.255.0", "192.0.2.1/24"],
  ["/ip/dhcp-server/network", "gateway", "192.0.2.1,192.0.2.2", "192.0.2.1,host"],
  ["/ip/dhcp-server/network", "netmask", "255.255.128.0", "255.0.255.0"],
  ["/ipv6/dhcp-client", "custom-iana-id", "0xFFFFFFFF", "0x100000000"],
  ["/ipv6/dhcp-server", "preference", "255", "256"],
  ["/ipv6/dhcp-client/option", "code", "170", "0"],
  ["/ipv6/dhcp-server/binding", "iaid", "0x11", "-1"],
  ["/ipv6/dhcp-server", "route-distance", "1", "0"],
  ["/mpls/traffic-eng/path", "setup-priority", "7", "8"],
  ["/mpls/traffic-eng/path", "affinity-exclude", "0xffffffff", "0x100000000"],
  ["/mpls/traffic-eng/interface", "te-metric", "1.5k", "4294967296"],
  ["/mpls/traffic-eng/interface", "bandwidth", "9223372036854775807", "9223372036854775808"],
  ["/mpls/traffic-eng/tunnel", "bandwidth", "2.5Mbps", "0x8000000000000000"],
  ["/mpls/traffic-eng/tunnel", "bandwidth-limit", "55%", "50.5%"],
  ["/routing/bgp/instance", "multipath", "0", "yes"],
  ["/system/resource/irq", "cpu", "auto", "-1"],
])(
  "%s accepts exact %s operands and rejects truncation and overflow",
  async (menu, key, valid, invalid) => {
    const edit = (value: string) =>
      run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { [key]: value },
      });
    expect(await edit(invalid)).toContain(`Error: ${key}`);
    expect(command).not.toHaveBeenCalled();
    if (menu === "/system/resource/irq")
      command
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("found\nv=4294967295");
    if (
      menu.startsWith("/interface/mesh") ||
      menu.startsWith("/interface/wireless/") ||
      menu.startsWith("/mpls/traffic-eng/")
    ) {
      const saved: Record<string, string> = {
        frequency: "2412125",
        width: "20000",
        "hwmp-rann-propagation-delay": "13",
        "path-cost": "1500",
        "affinity-exclude": "4294967295",
        "te-metric": "1500",
        "bandwidth-limit": "55",
        bandwidth: valid === "2.5Mbps" ? "2500000" : valid,
        "arp-timeout": "auto",
        "hwmp-preq-waiting-time": "00:00:30",
        "hwmp-prep-lifetime": "01:00:00",
        "hwmp-rann-lifetime": "01:00:00",
        "hwmp-rann-interval": "00:30:00",
        "hello-interval": "00:01:00",
      };
      command.mockImplementation(async (line) =>
        line.startsWith(":local ids") ? `found\nv=${saved[key] ?? valid}` : "1",
      );
    }
    expect(await edit(valid)).toContain("Edit accepted");
    expect(
      command.mock.calls.some(([line]) => line.includes(`${key}=`) && line.includes(valid)),
    ).toBe(true);
  },
);

test.each([
  ["/console/settings", "tab-width", 8, 9],
  ["/interface/lte/settings", "link-recovery-timer", 120, 119],
  ["/interface/wireless/align", "frames-per-second", 1, 101],
  ["/interface/wireless/align", "frame-size", 200, 199],
  ["/iot/lora/traffic/options", "pckt-limit", 1024, 1025],
  ["/ipv6/nd/settings", "router-advertisement-route-distance", 255, 0],
] as const)(
  "%s validates %s before changing global settings",
  async (menu, key, valid, invalid) => {
    const set = (v: number) =>
      run("configure_routeros_settings", { menu, confirm_menu: menu, properties: { [key]: v } });
    expect(await set(invalid)).toContain(key);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValue("");
    if (menu === "/interface/wireless/align")
      command.mockResolvedValueOnce("").mockResolvedValueOnce(`found\nv=${valid}`);
    if (menu === "/ipv6/nd/settings" || menu === "/console/settings")
      command.mockResolvedValueOnce("").mockResolvedValueOnce("true");
    if (menu === "/interface/lte/settings")
      command
        .mockResolvedValueOnce(`self set cmd\nchild ${key} arg`)
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce(`${key}: ${valid}`);
    if (menu === "/iot/lora/traffic/options")
      command.mockResolvedValueOnce("").mockResolvedValueOnce(`found\nv=${valid}`);
    expect(await set(valid)).toContain("accepted");
    expect(command.mock.calls[menu === "/interface/lte/settings" ? 1 : 0]?.[0]).toContain(
      `${key}=${valid}`,
    );
  },
);

test("TE rejects invalid hops, rate ranges and truncated timer values before writing", async () => {
  for (const [table, properties] of [
    ["interface", { "up-flood-thresholds": "0,101" }],
    ["interface", { "down-flood-thresholds": "15,,30" }],
    ["interface", { "resource-class": "4294967296" }],
    ["interface", { "refresh-time": "1257ms" }],
    ["path", { hops: "192.0.2.1/strict,2001:db8::1/loose" }],
    ["path", { hops: "192.0.2.1" }],
    ["path", { "reoptimize-interval": "1.5s" }],
    ["tunnel", { "auto-bandwidth-range": "10M-1M" }],
    ["tunnel", { "auto-bandwidth-range": "1-9223372036854775808" }],
    ["tunnel", { "auto-bandwidth-avg-interval": "990ms" }],
    ["tunnel", { "auto-bandwidth-update-interval": "59s" }],
    ["tunnel", { "to-address": "2001:db8::2", "from-address": "192.0.2.1" }],
  ] as const) {
    const menu = `/mpls/traffic-eng/${table}`;
    expect(
      await run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties }),
    ).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
});

test("TE tunnel edits bind ordered path IDs and check both the rate range and the selected paths", async () => {
  const menu = "/mpls/traffic-eng/tunnel",
    id = "*A";
  const edit = (properties: Record<string, string>) =>
    run("edit_routeros_item", { menu, id, confirm_target: `${menu} *A`, properties });
  let stored = "east;west";
  command.mockImplementation(async (line) => {
    if (line.startsWith(":put [/mpls traffic-eng path find where"))
      return line.endsWith("name=east]") ? "*1" : line.endsWith("name=west]") ? "*2" : "";
    if (line.includes("count-only")) return "1";
    if (line.startsWith(":local ids")) return `found\nv=${stored}\nv=2500kbps-10Mbps`;
    return "";
  });
  expect(await edit({ "primary-path": "ea" })).toContain("exact");
  expect(command.mock.calls.every(([cmd]) => !cmd.includes(" set "))).toBe(true);
  const settings = { "secondary-paths": "east,west", "auto-bandwidth-range": "2.5Mbps-10Mbps" };
  expect(await edit(settings)).toContain("verified");
  expect(command.mock.calls.some(([cmd]) => cmd.includes("secondary-paths=*1,*2"))).toBe(true);
  stored = "west;east";
  expect(await edit(settings)).toContain("unconfirmed (secondary-paths)");
});

test("RouterOS 6 TE uses legacy menus, strict hop syntax and millisecond refresh timers", async () => {
  version.major = 6;
  try {
    const menu = "/mpls/traffic-eng/path";
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("found\nv=192.0.2.1:strict;192.0.2.2:loose");
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { hops: "192.0.2.1/strict,192.0.2.2/loose" },
      }),
    ).toContain("verified");
    expect(command.mock.calls[1]?.[0]).toContain(
      "/mpls traffic-eng tunnel-path set numbers=*A hops=192.0.2.1:strict,192.0.2.2:loose",
    );
    command.mockResolvedValueOnce("value=west");
    await run("read_routeros_table", {
      menu: "/mpls/traffic-eng/tunnel",
      id: "*A",
      value_name: "name",
    });
    expect(command.mock.lastCall?.[0]).toContain("/interface traffic-eng get");
    const link = "/mpls/traffic-eng/interface";
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("found\nv=00:00:01.257");
    expect(
      await run("edit_routeros_item", {
        menu: link,
        id: "*B",
        confirm_target: `${link} *B`,
        properties: { "refresh-time": "1257ms" },
      }),
    ).toContain("verified");
  } finally {
    version.major = 7;
  }
});

test("MPLS interface removal pins one non-built-in row and checks its absence", async () => {
  const tool = "remove_mpls_interface";
  for (const args of [{}, { id: "*A", interface: "ether2" }])
    expect(await run(tool, args)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F;*A");
  expect(await run(tool, { interface: "ether2" })).toContain("ambiguous");
  expect(command.mock.calls).toHaveLength(1);
  expect(command.mock.calls[0]?.[0]).toContain('!builtin and ([:tostr $"interface"]="ether2")');
  command
    .mockClear()
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run(tool, { id: "*A" })).toContain("unconfirmed");
  expect(command.mock.calls.map(([line]) => line)).toEqual([
    ":put [/mpls interface find where !builtin and .id=*A]",
    "/mpls interface remove numbers=*A",
    "/mpls interface print count-only where .id=*A",
  ]);
});

test("global MPLS settings validate the dynamic pool and verify saved flags", async () => {
  const tool = "update_mpls_settings";
  for (const dynamic_label_range of ["15-2000", "16-1048576", "16-1038", "16-1M", "16-9999;quit"])
    await expect(run(tool, { dynamic_label_range })).rejects.toThrow();
  for (const [minor, patch, minimum] of [
    [17, 2, 1049],
    [25, 3, 1025],
  ] as const) {
    version.minor = minor;
    version.patch = patch;
    const properties = { "dynamic-label-range": "16-1039" };
    expect(await run(tool, { dynamic_label_range: "16-1039" })).toContain(String(minimum));
    expect(
      await run("reset_routeros_properties", { menu: "/mpls/settings", properties }),
    ).toContain(minor === 17 ? "update_mpls_settings" : String(minimum));
  }
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  version.patch = 0;
  const args = { dynamic_label_range: "0x10-0x40f", allow_fast_path: false };
  for (const saved of ["yes", "no"]) {
    command
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`dynamic-label-range: 16-1039\nallow-fast-path: ${saved}`);
    expect(await run(tool, args)).toContain(saved === "no" ? "settings verified" : "unconfirmed");
  }
  expect(command.mock.calls[0]?.[0]).toBe(
    "/mpls settings set dynamic-label-range=16-1039 allow-fast-path=no",
  );
});

test("RouterOS 6 translates the single LDP transport and refuses unsupported fields", async () => {
  version.major = 6;
  try {
    const menu = "/mpls/ldp/interface",
      tool = "add_mpls_ldp_interface";
    for (const changes of [
      { afi: "ip" },
      { hold_time: "0s" },
      { transport_addresses: "2001:db8::1" },
      { transport_addresses: "192.0.2.1,192.0.2.2" },
    ])
      expect(await run(tool, { interface: "ether2", ...changes })).toContain("RouterOS 6");
    expect(await run("add_mpls_interface", { interface: "ether2", place_before: "*F" })).toContain(
      "No row created",
    );
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("found\nv=192.0.2.1");
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { "transport-addresses": "192.0.2.1" },
      }),
    ).toContain("settings verified");
    expect(command.mock.calls[1]?.[0]).toBe(
      "/mpls ldp interface set numbers=*A transport-address=192.0.2.1",
    );
    expect(command.mock.calls[2]?.[0]).toContain('{"transport-address"}');
    command.mockClear().mockResolvedValueOnce("value=192.0.2.1");
    expect(
      await run("read_routeros_table", { menu, id: "*A", value_name: "transport-addresses" }),
    ).toContain("192.0.2.1");
    expect(command.mock.calls[0]?.[0]).toContain("value-name=transport-address]");
    command.mockClear().mockResolvedValueOnce("value=16-1048575");
    expect(
      await run("read_routeros_settings", {
        menu: "/mpls/settings",
        value_name: "dynamic-label-range",
      }),
    ).toContain("16-1048575");
    expect(command.mock.calls[0]?.[0]).toContain("/mpls get value-name=dynamic-label-range");
  } finally {
    version.major = 7;
  }
});

test("MPLS interface reset verifies omitted input and normalized MTU", async () => {
  const tool = "reset_routeros_properties",
    menu = "/mpls/interface";
  const args = { menu, id: "*A", properties: { "mpls-mtu": "1.5k" } };
  let saved = "";
  command.mockImplementation(async (line) => {
    if (line.includes("inspect"))
      return "self reset cmd\nchild numbers arg\nchild mpls-mtu arg\nchild input arg";
    if (line.includes("count-only")) return "1";
    if (line.includes("print detail")) return "*A interface=ether2";
    if (line.startsWith(":local ids")) return `found\nv=1500\nv=${saved}`;
    return "";
  });
  const plan = JSON.parse(z.string().parse(await run(tool, args)));
  const approved = { ...args, confirm_target: plan.confirm_target };
  expect(await run(tool, approved)).toContain("reset verified");
  saved = "true";
  expect(await run(tool, approved)).toContain("unconfirmed");
});

test("LDP mappings preserve named and scaled labels and reject a different saved value", async () => {
  const update = (label: unknown) =>
    run("manage_ldp_mapping", {
      action: "set",
      direction: "local",
      confirm: true,
      id: "*A",
      label,
    });
  for (const invalid of [0, 15, 1048577, "1.1", "unknown"])
    await expect(update(invalid)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const label of ["expl-null", "alert", "expl-null6", "impl-null", 16, 1048576, "1.5k"]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(`found\nv=${label === "1.5k" ? "1500" : label}`);
    expect(await update(label)).toContain("presence verified");
    expect(command.mock.calls[1]?.[0]).toBe(
      `/mpls ldp local-mapping set numbers=*A label=${label}`,
    );
    expect(command.mock.calls[3]?.[0]).toContain("find where .id=*A and !dynamic");
  }
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("found\nv=16");
  expect(await update("impl-null")).toContain("unverified");
});

test("RouterOS 6 copies static remote bindings and reads IPv4 hosts as /32", async () => {
  version.major = 6;
  try {
    const tool = "manage_ldp_mapping";
    const copy = { action: "add", direction: "remote", confirm: true, copy_from: "*A" };
    for (const changes of [
      { vrf: "main" },
      { dst_address: "2001:db8::/32" },
      { nexthop: "ether2" },
    ])
      expect(await run(tool, { ...copy, ...changes })).toContain("RouterOS 6");
    expect(
      await run("read_routeros_table", { menu: "/mpls/ldp/local-mapping", fields: ["vrf"] }),
    ).toContain("lacks vrf");
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("found\nv=192.0.2.1/32");
    expect(await run(tool, { ...copy, dst_address: "192.0.2.1" })).toContain("presence verified");
    expect(command.mock.calls[1]?.[0]).toBe(
      ":put [/mpls remote-bindings add copy-from=*A dst-address=192.0.2.1]",
    );
    expect(command.mock.calls[3]?.[0]).toContain("/mpls remote-bindings get");
  } finally {
    version.major = 7;
  }
});

test("LDP reset verifies a cleared local prefix and a retained label", async () => {
  const tool = "reset_routeros_properties",
    menu = "/mpls/ldp/local-mapping";
  const args = { menu, id: "*A", properties: { label: "impl-null" } };
  let prefix = "";
  command.mockImplementation(async (line) => {
    if (line.includes("inspect")) return "self reset cmd\nchild numbers arg\nchild label arg";
    if (line.includes("count-only")) return "1";
    if (line.includes("print detail")) return "*A label=impl-null";
    if (line.startsWith(":local ids")) return `found\nv=impl-null\nv=${prefix}\nv=`;
    return "";
  });
  const plan = JSON.parse(z.string().parse(await run(tool, args)));
  const approved = { ...args, confirm_target: plan.confirm_target };
  expect(await run(tool, approved)).toContain("reset verified");
  prefix = "192.0.2.0/24";
  expect(await run(tool, approved)).toContain("unconfirmed");
});

test("MPLS rules compare bit sets and reject partial VRF references", async () => {
  const edit = (menu: string, properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, confirm_target: `${menu} *A`, id: "*A", properties });
  const m = "/mpls/mangle";
  for (const fields of [{ chain: "input" }, { exp: "1,8" }, { "set-exp": "3,5" }] as const)
    expect(await edit(m, fields)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  expect(await edit("/mpls/ldp/accept-filter", { vrf: "ma" })).toContain("exact");
  expect(command).toHaveBeenCalledOnce();
  const values = { chain: "output,forward", exp: "6,4,0,6" };
  for (const [saved, result] of [
    ["0;4;6", "settings verified"],
    ["0;4", "unconfirmed"],
  ] as const) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`found\nv=forward;output\nv=${saved}`);
    expect(await edit(m, values)).toContain(result);
  }
});

test("TE reset verifies explicit hops and catches ignored changes", async () => {
  const tool = "reset_routeros_properties",
    menu = "/mpls/traffic-eng/path";
  const args = { menu, id: "*A", properties: { hops: "192.0.2.1/strict", disabled: true } };
  let hops = "192.0.2.1/strict";
  command.mockImplementation(async (line) => {
    if (line.includes("inspect"))
      return "self reset cmd\nchild numbers arg\nchild hops arg\nchild disabled arg";
    if (line.includes("count-only")) return "1";
    if (line.includes("print detail")) return "*A name=west";
    if (line.startsWith(":local ids")) return `found\nv=${hops}\nv=true${"\nv=".repeat(8)}`;
    return "";
  });
  const plan = JSON.parse(z.string().parse(await run(tool, args)));
  const approved = { ...args, confirm_target: plan.confirm_target };
  expect(await run(tool, approved)).toContain("reset verified");
  hops = "192.0.2.1/loose";
  expect(await run(tool, approved)).toContain("unconfirmed (hops)");
});

test("MPLS tunnel edits cannot silently lose path settings on affected builds", async () => {
  const menu = "/mpls/traffic-eng/tunnel";
  version.minor = 25;
  version.patch = 3;
  const properties = {
    "setup-priority": 1,
    disabled: true,
    name: "stage",
    "to-address": "192.0.2.10",
  };
  expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toContain(
    "/mpls/traffic-eng/path",
  );
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { "affinity-include-all": 0 },
    }),
  ).toContain("primary-path");
  for (const properties of [{ "record-route": true }, { "reoptimize-interval": "1m" }]) {
    expect(await run("reset_routeros_properties", { menu, id: "*A", properties })).toContain(
      "primary-path",
    );
  }
  expect(command).not.toHaveBeenCalled();
});
test.each([
  ["/ipv6/dhcp-client", "custom-iana-id", "0"],
  ["/ipv6/dhcp-client", "custom-iapd-id", "1k"],
  ["/ipv6/dhcp-server/binding", "iaid", "0xFFFFFFFF"],
])("%s reads %s without allowing IAID wraparound", async (menu, field, value) => {
  const tool = "read_routeros_table";
  const args = { menu, count_only: true };
  for (const invalid of ["-1", "4294967296", "0x100000000", "1.5"]) {
    expect(await run(tool, { ...args, filters: [{ field, value: invalid }] })).toContain("Error:");
    expect(printSelection(`${menu}/print count-only where ${field}=${invalid}`)).toBeUndefined();
  }
  for (const name of ["duid", "custom-duid", "reconfigure-key"])
    expect(await run(tool, { menu, fields: [name] })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  expect(await run(tool, { ...args, where: `${field}=${value}` })).toBe("1");
  expect(command.mock.lastCall?.[0]).toContain(
    `${field}="${field === "iaid" ? "4294967295" : value}"`,
  );
  command.mockResolvedValueOnce("value=0");
  expect(await run(tool, { menu, id: "*1", value_name: field })).toContain(`"${field}":"0"`);
  expect(command.mock.lastCall?.[0]).toContain(`value-name=${field}`);
});

test.each([6, 7])(
  "older RouterOS %i rejects unsupported DHCPv6 fields before I/O",
  async (major) => {
    version.major = major;
    version.minor = 17;
    version.patch = 2;
    const menu = "/ipv6/dhcp-client";
    try {
      for (const field of [
        "custom-iana-id",
        "custom-iapd-id",
        "check-gateway",
        "validate-server-duid",
      ]) {
        expect(
          await run("read_routeros_table", { menu, where: `!${field}`, count_only: true }),
        ).toContain(field);
        expect(await run("read_routeros_table", { menu, fields: [field] })).toContain(field);
      }
      expect(
        await run("add_ipv6_dhcp_client", {
          interface: "wan",
          request: "address",
          validate_server_duid: false,
        }),
      ).toContain("validate-server-duid");
      expect(
        await run("edit_routeros_item", {
          menu,
          id: "*A",
          confirm_target: `${menu} *A`,
          unset: ["custom-iapd-id"],
        }),
      ).toContain("custom-iapd-id");
      if (major === 6) {
        expect(
          await run("add_ipv6_dhcp_binding", {
            duid: "0x00030001020000000001",
            iaid: 0,
            queue_type: "default",
          }),
        ).toContain("queue-type");
      }
      expect(command).not.toHaveBeenCalled();
      const binding = "/ipv6/dhcp-server/binding";
      expect(
        await run("read_routeros_table", {
          menu: binding,
          where: "iaid=0xffffffff",
          count_only: true,
        }),
      ).toBe("1");
      expect(command.mock.lastCall?.[0]).toContain('iaid="4294967295"');
      if (major === 6) {
        command.mockResolvedValueOnce("1\n2:*A,\n10:4294967295,");
        const page = await run("read_routeros_table", { menu: binding, fields: ["iaid"] });
        expect(JSON.parse(z.string().parse(page)).rows[0].iaid).toBe("4294967295");
        expect(command.mock.lastCall?.[0]).toContain("[/ipv6 dhcp-server binding get number=$ref]");
      }
    } finally {
      version.major = 7;
    }
  },
);

test.each([
  ["create_ipv6_dhcp_server", "/ipv6/dhcp-server", "ignore-ia-na-bindings", false],
  ["add_ipv6_dhcp_relay", "/ipv6/dhcp-relay", "store-relayed-bindings", false],
  ["create_dhcp_server", "/ip/dhcp-server", "add-dns-entries", true],
  ["add_dhcp_client", "/ip/dhcp-client", "dscp", 0],
] as const)(
  "%s rejects unavailable %s options before add, edit and filter on 7.17.2",
  async (tool, menu, field, value) => {
    version.minor = 17;
    version.patch = 2;
    const input = { interface: "lan", [field.replaceAll("-", "_")]: value };
    expect(
      await run(tool, {
        ...input,
        name: menu === "/ip/dhcp-client" ? undefined : "srv",
        dhcp_server: "2001:db8::1",
      }),
    ).toContain(field);
    const edit =
      menu === "/ip/dhcp-client"
        ? await run("set_dhcp_client", input)
        : await run("edit_routeros_item", {
            menu,
            id: "*1",
            confirm_target: `${menu} *1`,
            properties: { [field]: value },
          });
    expect(edit).toContain(field);
    for (const selector of [
      { fields: [field] },
      { count_only: true, where: `!${field}` },
      { id: "*1", value_name: field },
    ])
      expect(await run("read_routeros_table", { menu, ...selector })).toContain(field);
    expect(command).not.toHaveBeenCalled();
  },
);

test("DHCPv6 server dns-none is unavailable on 7.25.3 even with explicit false", async () => {
  version.minor = 25;
  version.patch = 3;
  expect(
    await run("create_ipv6_dhcp_server", { name: "d", interface: "lan", dns_none: false }),
  ).toContain("dns-none");
  expect(
    await run("reset_routeros_properties", {
      menu: "/ipv6/dhcp-server",
      id: "*1",
      properties: { name: "d", interface: "lan", disabled: true, "dns-none": false },
    }),
  ).toContain("dns-none");
  expect(command).not.toHaveBeenCalled();
});

test.each([6, 7])(
  "RouterOS %i legacy DHCP clients copy without a name and reject deprecated identifiers",
  async (major) => {
    version.major = major;
    version.minor = 17;
    version.patch = 2;
    try {
      expect(await run("list_dhcp_clients", { exact_name: "wan" })).toContain("exact_interface");
      expect(await run("add_dhcp_client", { interface: "wan", host_name: "old" })).toContain(
        "dhcp_options",
      );
      expect(await run("set_dhcp_client", { interface: "wan", client_id: "old" })).toContain(
        "dhcp_options",
      );
      expect(command).not.toHaveBeenCalled();
      command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("*F");
      expect(
        await run("add_dhcp_client", { interface: "lan", copy_from: "*A", disabled: true }),
      ).toContain("verified *F");
      expect(command.mock.calls[2]?.[0]).toContain("interface=lan disabled=yes copy-from=*A");
      command.mockClear();
      const reset = {
        menu: "/ip/dhcp-client",
        id: "*A",
        properties: { interface: "wan", disabled: true },
      };
      if (major === 6) {
        expect(await run("reset_routeros_properties", reset)).toContain("set_dhcp_client");
        expect(command).not.toHaveBeenCalled();
      } else {
        command
          .mockResolvedValueOnce("1")
          .mockResolvedValueOnce(
            "self reset cmd\nchild numbers arg\nchild interface arg\nchild disabled arg\nchild script arg",
          )
          .mockResolvedValueOnce("1")
          .mockResolvedValueOnce("a".repeat(128));
        const plan = JSON.parse(z.string().parse(await run("reset_routeros_properties", reset)));
        expect(plan.command).toContain("interface=wan disabled=yes");
        expect(plan.command).not.toContain("name=");
      }
    } finally {
      version.major = 7;
    }
  },
);

test("RouterOS 6 reads mesh port settings and formats RANN delay without as-string", async () => {
  version.major = 6;
  try {
    const menu = "/interface/mesh",
      tool = "read_routeros_table",
      value_name = "hwmp-rann-propagation-delay";
    for (const as_string of [undefined, true, false]) {
      command.mockResolvedValueOnce("value=17");
      const reply = await run(tool, { menu, id: "*A", value_name, as_string });
      expect(JSON.parse(z.string().parse(reply)).values[value_name]).toBe(
        as_string === false ? "17" : "0.17",
      );
      expect(command.mock.lastCall?.[0]).not.toContain("as-string");
    }
    command.mockResolvedValueOnce("1\n2:*A,\n2:17,");
    const page = await run(tool, { menu, fields: [value_name] });
    expect(JSON.parse(z.string().parse(page)).rows[0][value_name]).toBe("0.17");
    command.mockResolvedValueOnce("1\n2:*B,\n4:1500,");
    const ports = await run(tool, { menu: "/interface/mesh/port", fields: ["path-cost"] });
    expect(JSON.parse(z.string().parse(ports)).rows[0]["path-cost"]).toBe("1500");
    expect(command.mock.lastCall?.[0]).toContain("[/interface mesh port get number=$ref]");
  } finally {
    version.major = 7;
  }
});

test("RouterOS 6 reads DHCP flags by stable ID and uses one server pool for delegated prefixes", async () => {
  version.major = 6;
  try {
    const args = { name: "srv", interface: "lan", disabled: true };
    expect(
      await run("create_ipv6_dhcp_server", { ...args, address_pool: "v6", prefix_pool: "pd" }),
    ).toContain("single prefix pool");
    for (const tool of ["add_ip_dhcp_relay", "update_ip_dhcp_relay"])
      expect(
        await run(tool, { ...args, dhcp_server: "192.0.2.1", local_address_as_src_ip: false }),
      ).toContain("local-address-as-src-ip");
    expect(command).not.toHaveBeenCalled();
    for (const prefix_pool of [undefined, "pd"]) {
      command
        .mockClear()
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("*F")
        .mockResolvedValueOnce("*F name=srv");
      await run("create_ipv6_dhcp_server", { ...args, prefix_pool });
      const add = command.mock.calls[1]?.[0];
      expect(add).toContain(`address-pool=${prefix_pool ?? "static-only"}`);
      expect(add).not.toContain("prefix-pool=");
    }
    for (const menu of [
      "/ip/dhcp-server",
      "/ipv6/dhcp-server",
      "/ip/dhcp-client",
      "/ip/dhcp-relay",
      "/ipv6/dhcp-relay",
    ]) {
      command.mockResolvedValueOnce("1\n2:*A,\n5:false,");
      const page = await run("read_routeros_table", { menu, fields: ["disabled"] });
      expect(JSON.parse(z.string().parse(page)).rows[0].disabled).toBe("false");
      expect(command.mock.lastCall?.[0]).toContain(
        `[${menu.replace("/dhcp-", " dhcp-")} get number=$ref]`,
      );
    }
  } finally {
    version.major = 7;
  }
});

test("DHCP masks and custom identifiers are checked at creation, including zero", async () => {
  const network = "192.0.2.0/24";
  const client = { interface: "ether1", request: "address", disabled: true };
  for (const netmask of [33, "0x21", "255.0.255.0"])
    await expect(run("create_dhcp_network", { network, netmask })).rejects.toThrow();
  for (const custom_iana_id of [4294967296, "0x100000000", "1.2"])
    await expect(run("add_ipv6_dhcp_client", { ...client, custom_iana_id })).rejects.toThrow();
  version.minor = 17;
  version.patch = 2;
  expect(await run("add_ipv6_dhcp_client", { ...client, custom_iapd_id: 0 })).toContain("7.17.2");
  const menu = "/console/settings";
  expect(
    await run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { "tab-width": 4 },
    }),
  ).toContain("7.17.2");
  expect(command).not.toHaveBeenCalled();
  await run("create_dhcp_network", { network, netmask: 0 });
  expect(command.mock.calls[0]?.[0]).toContain("netmask=0");
});
test.each([
  ["/interface/mesh", "hwmp-rann-propagation-delay"],
  ["/interface/wireless/channels", "frequency"],
  ["/interface/wireless/channels", "width"],
  ["/routing/ospf/instance", "domain-id"],
])("%s projects %s in writable units with explicit raw get", async (menu, value_name) => {
  const id = "*A";
  await run("read_routeros_table", { menu, fields: [value_name] });
  await run("read_routeros_table", { menu, id, value_name });
  await run("read_routeros_table", { menu, id, value_name, as_string: false });
  expect(command.mock.calls[0]?.[0]).toContain(
    `:set ($selected->"${value_name}") [/${menu.slice(1).replaceAll("/", " ")} get number=($item->".id") value-name=${value_name} as-string]`,
  );
  expect(command.mock.calls[1]?.[0]).toContain("as-string");
  expect(command.mock.calls[2]?.[0]).not.toContain("as-string");
});

test("queue tables preserve fractional times and format bucket thousandths", async () => {
  await run("read_routeros_table", {
    menu: "/queue/type",
    fields: ["fq-codel-target", "codel-ce-threshold", "cake-rtt"],
  });
  expect(command.mock.calls[0]?.[0]).toContain(
    'duration in={"fq-codel-target";"codel-ce-threshold";"cake-rtt"}',
  );
  const menu = "/queue/tree",
    value_name = "bucket-size",
    id = "*A";
  await run("read_routeros_table", { menu, fields: [value_name] });
  expect(command.mock.calls[1]?.[0]).toContain(
    'get number=($item->".id") value-name=bucket-size as-string',
  );
  await run("read_routeros_table", { menu, id, value_name });
  await run("read_routeros_table", { menu, id, value_name, as_string: false });
  expect(command.mock.calls[2]?.[0]).toContain("as-string");
  expect(command.mock.calls[3]?.[0]).not.toContain("as-string");
});
test.each(["channel", "configuration", "interface", "actual-interface-configuration"])(
  "CAPsMAN %s returns MHz for primary channels and keeps native reads explicit",
  async (path) => {
    const menu = `/caps-man/${path}`,
      id = "*1",
      prefix = path === "channel" ? "" : "channel.";
    const value_name = `${prefix}frequency`,
      secondary = `${prefix}secondary-frequency`;
    const row = { ".id": id, [value_name]: [5180125, 5220000], [secondary]: ["disabled", "5500"] };
    command
      .mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [row] }))
      .mockResolvedValueOnce("value=5180125;5220000")
      .mockResolvedValueOnce("value=5180125;5220000");
    const table = JSON.parse(
      (await run("read_routeros_table", { menu, fields: [value_name, secondary] })) as string,
    );
    expect(table.rows).toEqual([{ ...row, [value_name]: [5180.125, 5220] }]);
    expect(await run("read_routeros_table", { menu, id, value_name })).toContain("5180.125,5220");
    expect(await run("read_routeros_table", { menu, id, value_name, as_string: false })).toContain(
      "5180125;5220000",
    );
  },
);

test.each([
  "/interface/wifi",
  "/interface/wifi/configuration",
  "/interface/wifi/network/radio",
  "/cmr/wifi/radio",
])("%s reads distance in kilometers unless native output is explicit", async (menu) => {
  const id = "*1",
    value_name = menu.endsWith("/configuration") ? "distance" : "configuration.distance";
  command
    .mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [{ ".id": id, [value_name]: 2125 }] }))
    .mockResolvedValueOnce("value=2125")
    .mockResolvedValueOnce("value=2125");
  const table = JSON.parse(
    (await run("read_routeros_table", { menu, fields: [value_name] })) as string,
  );
  expect(table.rows[0][value_name]).toBe(2.125);
  expect(await run("read_routeros_table", { menu, id, value_name })).toContain("2.125");
  expect(await run("read_routeros_table", { menu, id, value_name, as_string: false })).toContain(
    "2125",
  );
});

test("CAPsMAN interface lookups resolve manual datapath names only within the selected operation", async () => {
  const keys = [
    "bridge",
    "bridge-cost",
    "bridge-horizon",
    "client-to-client-forwarding",
    "interface-list",
    "local-forwarding",
    "openflow-switch",
    "vlan-id",
    "vlan-mode",
  ];
  for (const menu of ["/caps-man/interface", "/caps-man/actual-interface-configuration"]) {
    const operations = [
      "print",
      "get",
      "set",
      "reset",
      "edit",
      "unset",
      ...(menu === "/caps-man/interface" ? ["add"] : []),
    ];
    for (const field of keys) {
      const name = `datapath.${field}`;
      for (const operation of operations) {
        const lookup = async (key: string) =>
          JSON.parse(
            z
              .string()
              .parse(await run("describe_routeros_fields", { menu, operation, field: key })),
          ).fields;
        const matches = await lookup(field);
        expect(matches).toEqual([expect.objectContaining({ name })]);
        expect(matches).toEqual(await lookup(name));
      }
    }
    command.mockResolvedValueOnce("value=1530");
    const value_name = "datapath.bridge-cost";
    expect(await run("read_routeros_table", { menu, id: "*6", value_name })).toContain("1530");
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      menu === "/caps-man/interface"
        ? "get number=*6 value-name=datapath.bridge-cost"
        : "print as-value proplist=datapath.bridge-cost where .id=*6",
    );
    expect(
      await run("read_routeros_table", { menu, id: "*6", value_name: "bridge-cost" }),
    ).toContain("public");
    command.mockResolvedValueOnce("self set cmd\nchild bridge-cost arg");
    const result = await run("describe_routeros_fields", {
      menu,
      operation: "set",
      field: "bridge-cost",
      live: true,
    });
    expect(JSON.parse(z.string().parse(result)).fields).toMatchObject([
      { name: "datapath.bridge-cost", advertised: false },
    ]);
  }
  for (const menu of ["/interface/wifi", "/caps-man/configuration"]) {
    expect(
      await run("describe_routeros_fields", { menu, operation: "set", field: "bridge-cost" }),
    ).toContain("outside");
  }
});

test("the actual CAPsMAN table reads inherited values and allows explicit native get", async () => {
  const menu = "/caps-man/actual-interface-configuration",
    id = "*6",
    value_name = "configuration.ssid";
  const read = (extra = {}) => run("read_routeros_table", { menu, id, value_name, ...extra });
  command
    .mockResolvedValueOnce("value=lab")
    .mockResolvedValueOnce("value=")
    .mockResolvedValueOnce("");
  expect(await read()).toContain("lab");
  expect(command.mock.calls[0]?.[0]).toContain(
    "print as-value proplist=configuration.ssid where .id=*6",
  );
  expect(await read({ as_string: false })).toContain('"configuration.ssid":""');
  expect(command.mock.calls[1]?.[0]).toContain("get number=*6 value-name=configuration.ssid");
  expect(await read()).toContain("unavailable");
  expect(await read({ value_name: "security.passphrase" })).toContain("public");
  expect(command).toHaveBeenCalledTimes(3);
  for (const path of ["configuration", "interface", "actual-interface-configuration"]) {
    const menu = `/caps-man/${path}`;
    expect(
      await run("edit_routeros_item", {
        menu,
        id,
        confirm_target: `${menu} ${id}`,
        properties: { [path === "configuration" ? "ssid" : value_name]: "گ".repeat(17) },
      }),
    ).toContain("32 UTF-8 bytes");
  }
  expect(command).toHaveBeenCalledTimes(3);
});

test("projecting time preserves milliseconds for Wi-Fi beacons and singleton timers before JSON", async () => {
  for (const [tool, menu, field] of [
    ["read_routeros_table", "/interface/wifi", "configuration.beacon-interval"],
    ["read_routeros_table", "/interface/wifi/configuration", "beacon-interval"],
    ["read_routeros_table", "/interface/wifi/network", "beacon-interval"],
    ["read_routeros_settings", "/routing/settings", "check-gateway-ping-timeout"],
  ] as const) {
    const row = { [field]: "00:00:00.125" };
    command.mockResolvedValueOnce(
      JSON.stringify(
        tool === "read_routeros_table" ? { total: 1, rows: [{ ".id": "*1", ...row }] } : row,
      ),
    );
    expect(await run(tool, { menu, fields: [field] })).toContain("00:00:00.125");
    const cmd = command.mock.calls.at(-1)![0];
    expect(cmd).toContain(`:foreach duration in={"${field}"}`);
    expect(cmd).toContain('[:typeof ($selected->$duration)]="time"');
    expect(cmd).toContain("[:tostr ($selected->$duration)]");
    expect(cmd.indexOf("[:tostr ($selected->$duration)]")).toBeLessThan(cmd.indexOf(":serialize"));
  }
});

test("DNS expiry and BFD timers survive inventory result formatting", async () => {
  command
    .mockResolvedValueOnce('{"cache-max-ttl":"1w00:00:00"}')
    .mockResolvedValueOnce(
      '{"total":1,"rows":[{".id":"*1","min-rx":"00:00:00.135","min-tx":"00:00:00.241"}]}',
    );
  expect(
    await run("read_routeros_settings", { menu: "/ip/dns", fields: ["cache-max-ttl"] }),
  ).toContain("1w00:00:00");
  const reply = await run("read_routeros_table", {
    menu: "/routing/bfd/configuration",
    fields: ["min-rx", "min-tx"],
  });
  expect(reply).toContain("00:00:00.135");
  expect(reply).toContain("00:00:00.241");
});

test.each([
  ["/ip/dns", ["cache-max-ttl", "address-list-extra-time"]],
  ["/ip/proxy", ["max-fresh-time"]],
  ["/system/watchdog", ["ping-start-after-boot"]],
  ["/ip/dns/static", ["ttl"]],
  ["/ip/dhcp-server/lease", ["lease-time", "last-seen"]],
  ["/interface/bridge", ["ageing-time", "hello-time", "max-message-age"]],
  ["/routing/bfd/configuration", ["min-rx", "min-tx"]],
  ["/routing/bgp/session", ["remote.hold-time", "keepalive-timer"]],
  ["/routing/rip/neighbor", ["last-update"]],
  ["/routing/rpki/session", ["expires"]],
  ["/interface/wireguard/peers", ["last-handshake"]],
  ["/tool/netwatch", ["thr-avg", "thr-jitter", "rtt-max"]],
  ["/disk", ["read-time", "power-on-time"]],
] as const)(
  "preserves long and subsecond intervals from %s before serialization",
  async (menu, fields) => {
    const settings = Object.hasOwn(settingsQueryFields, menu);
    await run(settings ? "read_routeros_settings" : "read_routeros_table", { menu, fields });
    const cmd = command.mock.calls[0]![0];
    expect(cmd).toContain(
      `:foreach duration in={${fields.map((k) => JSON.stringify(k)).join(";")}}`,
    );
    expect(cmd).toContain('[:typeof ($selected->$duration)]="time"');
    expect(cmd).toContain("[:tostr ($selected->$duration)]");
  },
);

test.each([
  ["/ip/cloud/back-to-home-file", "expires"],
  ["/interface/wifi/security/multi-passphrase", "expires"],
  ["/certificate/crl", "last-update"],
  ["/iot/bluetooth/peripheral-devices", "last-seen"],
  ["/tool/netwatch", "ttl"],
  ["/tool/sms/inbox", "timestamp"],
  ["/interface", "last-link-up-time"],
  ["/ip/firewall/address-list", "creation-time"],
])("keeps calendar and non-duration fields intact on %s", async (menu, key) => {
  await run("read_routeros_table", { menu, fields: [key] });
  const cmd = command.mock.calls[0]![0];
  expect(cmd).toContain(`proplist=${key}`);
  expect(cmd).not.toContain("foreach duration");
});

test("Wi-Fi profile and radio inputs reject lossy timers and long UTF-8 SSIDs before SSH", async () => {
  const edit = (path: string, properties: Record<string, unknown>) => {
    const menu = `/interface/wifi/${path}`;
    return run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  };
  const long = "گ".repeat(17);
  for (const tool of ["create_wireless_interface", "update_wireless_interface"])
    for (const patch of [
      { ssid: long },
      { configuration_beacon_interval: "100.5ms" },
      { aaa_mac_caching: "1.5s" },
      { aaa_interim_update: "0s" },
    ])
      await expect(run(tool, { name: "lab", driver: "wifi", ...patch })).rejects.toThrow();
  for (const path of ["configuration", "network"]) {
    for (const bad of [
      { ssid: long },
      { "beacon-interval": "99ms" },
      { "beacon-interval": "1001ms" },
      { "beacon-interval": "100500us" },
      { "aaa.mac-caching": "500ms" },
      { "aaa.interim-update": "0s" },
      { mode: "unknown" },
    ]) {
      expect(await edit(path, bad)).toMatch(/^Error:/);
      const menu = `/interface/wifi/${path}`;
      expect(
        await run("add_routeros_item", {
          menu,
          confirm_menu: menu,
          properties: { ...(path === "configuration" ? { name: "lab" } : {}), ...bad },
        }),
      ).toMatch(/^Error:/);
    }
  }
  for (const bad of [{ "mac-caching": "4294967296s" }, { "interim-update": "1.5s" }])
    expect(await edit("aaa", bad)).toMatch(/^Error:/);
  for (const bad of [
    { "signal-range": "-10..-80" },
    { "signal-range": "-121..0" },
    { "allow-signal-out-of-range": "500ms" },
    { days: "mon,day" },
    { days: "" },
  ])
    expect(await edit("access-list", bad)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  await edit("network", {
    ssid: "گ".repeat(16),
    "beacon-interval": "0.125s",
    "aaa.interim-update": "0.5m",
    "aaa.mac-caching": "disabled",
    mode: "meshpoint",
  });
  await edit("aaa", { "mac-caching": "4294967295s", "interim-update": 1 });
  await edit("access-list", {
    "signal-range": "-80",
    "allow-signal-out-of-range": "always",
    days: "mon,tue",
  });
  const writes = command.mock.calls.map(([cmd]) => cmd).join("\n");
  for (const part of [
    "beacon-interval=0.125s",
    "aaa.interim-update=0.5m",
    "mac-caching=4294967295s",
    "signal-range=-80",
  ])
    expect(writes).toContain(part);
});

test("Wi-Fi profile resets require disabled rules and an explicit provisioning action", async () => {
  const menu = "/interface/wifi/provisioning";
  const reset = (properties: Record<string, unknown>) =>
    run("reset_routeros_properties", { menu, id: "*A", properties });
  expect(await reset({ disabled: true })).toContain("action");
  expect(await reset({ disabled: false, action: "none" })).toContain("disabled=true");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await reset({ disabled: true, action: "none", "master-configuration": "offi" })).toContain(
    "exact",
  );
  expect(command.mock.lastCall?.[0]).toBe(
    "/interface wifi configuration print count-only where name=offi",
  );
});

test("Wi-Fi channel and steering timers cannot truncate to a different policy", async () => {
  const add = (group: string, fields: Record<string, string>) => {
    const menu = `/interface/wifi/${group}`;
    return run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { name: "lab", disabled: true, ...fields },
    });
  };
  for (const time of ["24h", "25:00", "0..1.5s", "1h..2h..3h"]) {
    expect(await add("channel", { "reselect-time": time })).toContain("reselect-time");
    expect(await add("configuration", { "channel.reselect-time": time })).toContain(
      "reselect-time",
    );
    await expect(
      run("update_wireless_interface", { name: "wifi1", channel_reselect_time: time }),
    ).rejects.toThrow();
  }
  for (const interval of ["1s..1.5s", "10ms", "2h..1h", "301d"])
    expect(await add("channel", { "reselect-interval": interval })).toContain("reselect-interval");
  for (const key of ["transition-time", "transition-request-period", "transition-threshold-time"])
    expect(await add("steering", { [key]: "25ms" })).toContain(key);
  expect(await add("steering", { "transition-time": "4294967295s" })).toContain("transition-time");
  await expect(
    run("update_wireless_interface", {
      driver: "wifi",
      name: "lab",
      steering_transition_time: "25ms",
    }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  await add("steering", {
    "transition-time": "unlimited",
    "transition-request-period": "4294967295s",
  });
  expect(command.mock.calls[0]?.[0]).toContain("transition-time=unlimited");
});

test("Wi-Fi interworking quotes each URL separately, including empty URLs", async () => {
  const menu = "/interface/wifi/interworking";
  const add = (types: string) =>
    run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { name: "venue", disabled: true, "authentication-types": types },
    });
  expect(await add('bad:"";/quit')).toContain("authentication-types");
  expect(command).not.toHaveBeenCalled();
  await add('online-enrollment,dns-redirection:"",terms-and-conditions:https://example.org');
  expect(command.mock.calls[0]?.[0]).toContain(
    'authentication-types=online-enrollment:"",dns-redirection:"",terms-and-conditions:"https://example.org"',
  );
});

test("Wi-Fi profile reset verifies saved timers and keeps the disabled guard at write time", async () => {
  const menu = "/interface/wifi/steering",
    tool = "reset_routeros_properties";
  const input = {
    menu,
    id: "*A",
    properties: {
      disabled: true,
      "transition-time": "immediate",
      "transition-request-period": "1m",
    },
  };
  let period = "00:01:00";
  command.mockImplementation(async (cmd) => {
    if (cmd.includes("inspect"))
      return "self reset cmd\nchild numbers arg\nchild disabled arg\nchild transition-time arg\nchild transition-request-period arg";
    if (cmd.includes("sha512")) return "a".repeat(128);
    if (cmd.startsWith(":local ids")) return `found\nv=true\nv=immediate\nv=${period}`;
    return "";
  });
  const plan = JSON.parse(z.string().parse(await run(tool, input)));
  expect(plan.command).toContain("find where .id=*A and disabled=yes");
  const confirm = { ...input, confirm_target: plan.confirm_target };
  expect(await run(tool, confirm)).toContain("verified");
  period = "00:00:01";
  expect(await run(tool, confirm)).toContain("unconfirmed");
});

test("country completion handles 7.17.2 open quotes and rejects partial names", async () => {
  const names = ['"United States', '"United Kingdom"', "Germany", "<value>", "("];
  command.mockImplementation(async (c) =>
    c.includes("request=completion")
      ? JSON.stringify(names.map((completion) => ({ type: "completion", completion })))
      : "bad command name",
  );
  const list = await run("list_wifi_countries", { search: "uNiTEd" });
  expect(list).toContain("United States\nUnited Kingdom");
  expect(list).not.toContain("Germany");
  const menu = "/interface/wifi/radio/settings";
  expect(
    await run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { "default-country": "Germa" },
    }),
  ).toContain("exact country");
  expect(
    command.mock.calls.every(([c]) => !c.startsWith("/interface wifi radio settings set")),
  ).toBe(true);
});

test("provisioning checks action and CAP match lists, preserving inherited actions on copy", async () => {
  const menu = "/interface/wifi/provisioning";
  const add = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  expect(await add({ disabled: true })).toContain("action");
  for (const path of ["aaa", "channel", "configuration", "datapath", "interworking", "steering"]) {
    const menu = `/interface/wifi/${path}`;
    expect(
      await run("add_routeros_item", { menu, confirm_menu: menu, properties: { disabled: true } }),
    ).toContain("name");
  }
  for (const bad of [
    { "address-ranges": "192.0.2.0/24" },
    { "address-ranges": "192.0.2.3-192.0.2.1" },
    { "address-ranges": "192.0.2.1-2001:db8::1" },
    { "supported-bands": "5ghz-ax," },
    { "supported-hw-caps": "wifi" },
  ])
    expect(await add({ action: "none", ...bad })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  await add({
    action: "create-disabled",
    "address-ranges": "192.0.2.1-192.0.2.7,2001:db8::1-2001:db8::2",
    "supported-bands": "5ghz-ax,2ghz-ax",
    "supported-hw-caps": "meshpoint,mlo",
  });
  expect(command.mock.calls[0]?.[0]).toContain("supported-bands=5ghz-ax,2ghz-ax");
  await add({ "copy-from": "*6", disabled: true });
  expect(command.mock.calls.some(([cmd]) => cmd.includes("copy-from="))).toBe(true);
});

test("selection rule listing quotes an exact chain and keeps the unfiltered query", async () => {
  await run("list_routing_filter_select_rules", {});
  await run("list_routing_filter_select_rules", { chain_filter: 'lab";next' });
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/routing filter select-rule print detail",
    '/routing filter select-rule print detail where chain="lab\\";next"',
  ]);
});

test("selection rules take exactly one action and use RouterOS property>argument syntax", async () => {
  const menu = "/routing/filter/select-rule",
    id = "*4";
  const add = (properties: Record<string, unknown>) =>
    run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { chain: "test", ...properties },
    });
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id, confirm_target: `${menu} ${id}`, properties });
  expect(await add({ disabled: true })).toContain("one do-*");
  for (const properties of [{}, { chain: "test" }, { "do-take": 1 }]) {
    expect(await run("reset_routeros_properties", { menu, id, properties })).toMatch(
      /^Error: .*do-\*|^Error: Supply a chain/,
    );
  }
  expect(
    await run("edit_routeros_item", {
      menu,
      id,
      confirm_target: `${menu} ${id}`,
      unset: ["do-take"],
    }),
  ).toContain("cannot be unset");
  for (const properties of [
    { "do-select-num": "distance:smallest-none-best" },
    { "do-select-prfx": "distance>largest-none-best" },
    { "do-select-num": "distance>bad" },
    { "do-group-num": "dst>target" },
    { "do-group-prfx": "dst" },
    { "do-take": 2147483648 },
    { "do-take": "-2147483649" },
    { "do-jump": "other", "do-where": "test" },
  ])
    for (const write of [add, edit]) expect(await write(properties)).toMatch(/^Error: .*do-/);
  const info = JSON.parse(
    z
      .string()
      .parse(
        await run("describe_routeros_fields", { menu, operation: "set", field: "do-select-num" }),
      ),
  );
  expect(info.fields[0]).toMatchObject({
    can_unset: false,
    type: "string",
    input_hint: expect.stringContaining("distance>smallest-none-best"),
  });
  expect(command).not.toHaveBeenCalled();
  for (const properties of [
    { "do-select-num": "distance>smallest-none-best" },
    { "do-group-prfx": "dst>one>two" },
    { "do-group-num": "scope>" },
    { "do-select-prfx": "gw>largest-none-worst" },
    { "do-take": "-2147483648" },
    { comment: "retains action" },
  ]) {
    await edit(properties);
    const [field, value] = Object.entries(properties)[0]!;
    expect(
      command.mock.calls.some(
        ([cmd]) =>
          cmd.startsWith("/routing filter select-rule set ") &&
          cmd.includes(`${field}=`) &&
          cmd.includes(value),
      ),
    ).toBe(true);
  }
  await add({ "copy-from": "*6" });
  expect(command.mock.calls.some(([cmd]) => cmd.includes("copy-from="))).toBe(true);
});

test("bridge relay IDs respect the device byte limit and preserve placeholders", async () => {
  for (const tool of ["create_bridge", "update_bridge"]) {
    const name = "lab";
    for (const key of [
      "dhcp_agent_circuit_id",
      "dhcp_agent_remote_id",
      "dhcpv6_agent_circuit_id",
      "dhcpv6_agent_remote_id",
    ]) {
      for (const value of ["a".repeat(256), "\u06AF".repeat(128), "$(VID"])
        await expect(run(tool, { name, [key]: value })).rejects.toThrow();
    }
    expect(command).not.toHaveBeenCalled();
    await run(tool, {
      name,
      dhcp_agent_remote_id: "$(BRIDGEMAC)",
      dhcpv6_agent_circuit_id: `${"\u06AF".repeat(127)}A`,
    });
    expect(command.mock.calls[0]?.[0]).toContain('dhcp-agent-remote-id="\\$(BRIDGEMAC)"');
    command.mockClear();
  }
});

test("graph rules never expand a narrow prefix to all clients or accept ambiguous targets", async () => {
  for (const allow_address of [
    "0.0.0.0",
    "0.0.0.0/32",
    "0.0.0.0/8",
    "::/0",
    "2001:db8::9/64",
    "192.0.2.1/24",
  ])
    await expect(run("add_graphing_resource", { allow_address })).rejects.toThrow();
  expect(await run("add_graphing_resource", { comment: "lost" })).toContain("discards");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  expect(await run("add_graphing_interface", { interface: "eth" })).toContain("complete");
  expect(await run("add_graphing_queue", { simple_queue: "que" })).toContain("complete");
  expect(command.mock.calls.map(([c]) => c)).toEqual([
    "/interface print count-only where name=eth",
    "/queue simple print count-only where name=que",
  ]);
});

test("IPv6 graph resets stage loopback access on a disabled row and verify the actual prefix", async () => {
  const tool = "reset_routeros_properties",
    menu = "/tool/graphing/queue",
    id = "*A";
  const properties = {
    "simple-queue": "users",
    "allow-target": false,
    "store-on-disk": false,
    disabled: true,
    "allow-address": "2001:db8::/64",
  };
  const input = { menu, id, properties };
  expect(await run(tool, { ...input, properties: { ...properties, disabled: false } })).toContain(
    "disabled=true",
  );
  expect(command).not.toHaveBeenCalled();
  let current = "other",
    matched = false;
  command.mockImplementation(async (c) => {
    if (c.startsWith(":put [/tool graphing queue get")) return current;
    if (c.includes("inspect"))
      return "self reset cmd\nchild numbers arg\nchild simple-queue arg\nchild allow-target arg\nchild store-on-disk arg\nchild disabled arg\nchild allow-address arg";
    if (c.includes("count-only"))
      return c.includes("value-name=allow-address") && !matched ? "0" : "1";
    if (c.includes("print detail")) return "*A simple-queue=users";
    return "";
  });
  expect(await run(tool, input)).toContain("current simple-queue");
  current = "users";
  expect(
    await run(tool, { menu, id, properties: { "simple-queue": "users", disabled: true } }),
  ).toContain("allow-target");
  const plan = JSON.parse(z.string().parse(await run(tool, input)));
  expect(plan.command).toContain("disabled=yes allow-address=127.0.0.1/32");
  expect(plan.command).toContain("/tool graphing queue set numbers=*A allow-address=2001:db8::/64");
  const approved = { ...input, confirm_target: plan.confirm_target };
  expect(await run(tool, approved)).toContain("unconfirmed");
  matched = true;
  expect(await run(tool, approved)).toContain("verified");
  expect(command.mock.lastCall?.[0]).toContain("2001:db8::/64");
});

test("graph refresh accepts never and up to one day in seconds", async () => {
  const menu = "/tool/graphing";
  const set = (seconds: number | string) =>
    run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { "page-refresh": seconds },
    });
  for (const n of [86401, -1, 1.5, "5m"]) expect(await set(n)).toContain("page-refresh");
  expect(command).not.toHaveBeenCalled();
  for (const n of ["never", 0, 86400]) {
    command.mockResolvedValueOnce("").mockResolvedValueOnce(`page-refresh: ${n || "never"}`);
    expect(await set(n)).toContain("verified");
  }
});

test("graphing lists disclose stable IDs and removal requires one exact match", async () => {
  command.mockResolvedValueOnce("*A disabled=yes").mockResolvedValueOnce("2");
  await run("list_graphing", { kind: "resource" });
  expect(command.mock.calls[0]?.[0]).toContain("show-ids");
  expect(await run("remove_graphing", { kind: "resource", entry_id: "*a" })).toContain(
    "Cannot confirm",
  );
  expect(command.mock.lastCall?.[0]).toContain("where .id=*A");
  expect(command).toHaveBeenCalledTimes(2);
});

test("media settings only change thumbnail names and check the saved list", async () => {
  await expect(run("update_media_settings", { enabled: true })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("thumbnails: old.jpg");
  expect(await run("update_media_settings", { thumbnails: "Cover.jpg,Front.jpg" })).toContain(
    "unconfirmed",
  );
});

test("DHCP relays reject conflicting Option 82 changes and abbreviated destinations", async () => {
  const p = { name: "relay", interface: "lan", dhcp_server: "192.0.2.1" };
  const conflict = { ...p, add_relay_info: false, relay_info_remote_id: "id" };
  for (const tool of ["add_ip_dhcp_relay", "update_ip_dhcp_relay"]) {
    expect(await run(tool, conflict)).toContain("Option 82");
    await expect(run(tool, { ...p, relay_info_remote_id: "" })).rejects.toThrow();
  }
  expect(
    await run("update_ip_dhcp_relay", {
      name: "relay",
      add_relay_info: true,
      unset: ["relay_info_remote_id"],
    }),
  ).toContain("Option 82");
  expect(
    await run("reset_routeros_properties", {
      menu: "/ip/dhcp-relay",
      id: "*A",
      properties: { "add-relay-info": false, "relay-info-remote-id": "id" },
    }),
  ).toContain("Option 82");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  expect(await run("add_ip_dhcp_relay", { ...p, dhcp_server_vrf: "cust" })).toContain("exact VRF");
  expect(
    await run("add_ipv6_dhcp_relay", { ...p, dhcp_server: "2001:db8::1,fe80::2%eth" }),
  ).toContain("complete name");
  expect(command.mock.calls.map(([c]) => c)).toEqual([
    "/ip vrf print count-only where name=cust",
    "/interface print count-only where name=eth",
  ]);
});

test("relay resets require a destination and compare the whole saved server list", async () => {
  const tool = "reset_routeros_properties",
    menu = "/ip/dhcp-relay",
    id = "*A";
  const properties = {
    name: "test",
    interface: "lan",
    "dhcp-server": "192.0.2.1,192.0.2.2",
    "delay-threshold": "60s",
    disabled: true,
    "relay-info-remote-id": "id",
  };
  expect(await run(tool, { menu, id, properties: { disabled: true } })).toContain("dhcp-server");
  let saved = "true";
  command.mockImplementation(async (c) => {
    if (c.includes("inspect"))
      return "self reset cmd\nchild numbers arg\nchild name arg\nchild interface arg\nchild dhcp-server arg\nchild delay-threshold arg\nchild disabled arg\nchild relay-info-remote-id arg\nchild add-relay-info arg";
    if (c.includes("count-only")) return "1";
    if (c.includes("print detail")) return "*A name=test";
    if (c.startsWith(":local ids"))
      return `found\nv=test\nv=lan\nv=192.0.2.1;192.0.2.2\nv=1m\nv=true\nv=id\nv=${saved}`;
    return "";
  });
  const input = { menu, id, properties };
  const plan = JSON.parse(z.string().parse(await run(tool, input)));
  const confirm = { ...input, confirm_target: plan.confirm_target };
  expect(await run(tool, confirm)).toContain("relay reset verified");
  saved = "false";
  expect(await run(tool, confirm)).toContain("unconfirmed");
});

test("7.17.2 validates DHCPv6 link addresses before resetting a disabled relay", async () => {
  version.minor = 17;
  version.patch = 2;
  const properties = {
    name: "lab",
    disabled: true,
    interface: "lan",
    "dhcp-server": "2001:db8::1",
    "link-address": "2001:db8::2",
  };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(
    await run("reset_routeros_properties", { menu: "/ipv6/dhcp-relay", id: "*A", properties }),
  ).toContain("active link-address");
  expect(command.mock.lastCall?.[0]).toContain("interface=lan and !invalid and !disabled");
});

test("7.17.2 holds the static PPP binding name in the guard and verifies the user", async () => {
  version.minor = 17;
  version.patch = 2;
  const tool = "reset_routeros_properties",
    menu = "/interface/pppoe-server",
    id = "*A";
  const properties = { name: "lab", user: "alice", disabled: true };
  expect(await run(tool, { menu, id, properties: { user: "alice" } })).toContain(
    "Specify disabled",
  );
  command.mockImplementation(async (c) => {
    if (c.includes("inspect"))
      return "self reset cmd\nchild numbers arg\nchild name arg\nchild user arg\nchild disabled arg";
    if (c.includes("count-only")) return "1";
    if (c.includes("print detail")) return "*A name=lab";
    return "";
  });
  const plan = JSON.parse(z.string().parse(await run(tool, { menu, id, properties })));
  expect(plan.command).toContain("reset numbers=*A user=alice disabled=yes");
  expect(
    command.mock.calls.some(([c]) => c.includes("and !dynamic") && c.includes("and name=lab")),
  ).toBe(true);
  expect(await run(tool, { menu, id, properties, confirm_target: plan.confirm_target })).toContain(
    "binding reset verified",
  );
  expect(command.mock.lastCall?.[0]).toContain("user=alice");
});

test("DHCP relay delays never truncate to a shorter time or disable forwarding thresholds", async () => {
  const menu = "/ipv6/dhcp-relay";
  const v4 = { name: "relay", interface: "lan", dhcp_server: "192.0.2.1,192.0.2.2" };
  const v6 = { ...v4, dhcp_server: "fe80::1%ether3,2001:db8::2" };
  for (const delay_threshold of ["1.5s", "500ms", "4294967296s", "-1s", ""]) {
    for (const tool of ["add_ip_dhcp_relay", "update_ip_dhcp_relay"])
      await expect(run(tool, { ...v4, delay_threshold })).rejects.toThrow();
    await expect(
      run("add_ipv6_dhcp_relay", { ...v6, delay_time: delay_threshold }),
    ).rejects.toThrow();
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { "delay-threshold": delay_threshold },
      }),
    ).toContain("delay-threshold");
  }
  for (const dhcp_server of ["0.0.0.0", "255.255.255.255", "192.0.2.1,", "::1", "192.0.2.1@main"])
    await expect(run("add_ip_dhcp_relay", { ...v4, dhcp_server })).rejects.toThrow();
  for (const dhcp_server of ["fe80::1%", "fe80::1%ether1%ether2", "::1@main", "192.0.2.1"])
    await expect(run("add_ipv6_dhcp_relay", { ...v6, dhcp_server })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  await run("add_ipv6_dhcp_relay", { ...v6, delay_threshold: "4294967295s" });
  expect(command.mock.calls[0]?.[0]).toContain("name=ether3");
  expect(command.mock.calls[2]?.[0]).toContain("delay-threshold=4294967295s");
  expect(command.mock.calls[2]?.[0]).toContain(v6.dhcp_server);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F");
  await run("update_ip_dhcp_relay", { ...v4, delay_threshold: "none", local_address: "0.0.0.0" });
  expect(command.mock.calls.at(-2)?.[0]).toContain("delay-threshold=none");
});

test.each([
  [
    "/interface/bridge",
    [
      "dhcp-agent-circuit-id",
      "dhcp-agent-remote-id",
      "dhcpv6-agent-circuit-id",
      "dhcpv6-agent-remote-id",
    ],
  ],
  ["/ip/dhcp-relay", ["relay-info-remote-id"]],
  [
    "/interface/wifi",
    [
      "aaa",
      "aaa.nas-identifier",
      "configuration.manager",
      "interworking",
      "security.ft-nas-identifier",
      "steering",
    ],
  ],
  [
    "/interface/wifi/configuration",
    [
      "aaa",
      "aaa.nas-identifier",
      "manager",
      "interworking",
      "security.ft-nas-identifier",
      "steering",
    ],
  ],
  ["/interface/wifi/network", ["aaa.nas-identifier", "labels", "security.ft-nas-identifier"]],
  ["/interface/wifi/network/radio", ["labels", "extra-labels"]],
  ["/interface/wifi/aaa", ["nas-identifier"]],
  ["/interface/wifi/security", ["ft-nas-identifier"]],
  ["/interface/wifi/access-list", ["ssid-regexp"]],
  ["/interface/wifi/provisioning", ["common-name-regexp", "identity-regexp"]],
  ["/routing/filter/rule", ["rule"]],
  ["/routing/filter/select-rule", ["do-where"]],
  ["/routing/filter/community-list", ["regexp"]],
  ["/routing/filter/community-ext-list", ["regexp"]],
  ["/routing/filter/community-large-list", ["regexp"]],
  ["/routing/stats/step", ["context", "targets"]],
  ["/ip/dns/cache/all", ["minimum", "refresh", "retry", "serial"]],
  ["/ip/dns/static", ["regexp"]],
  ["/ip/neighbor", ["address4", "address6", "discovered-by", "system-caps-enabled"]],
  ["/ip/neighbor/lldp", ["lldp-system-description", "lldp-port-description", "lldp-ttl"]],
] as const)("projects only the selected network fields on %s", async (menu, fields) => {
  const raw = { ".id": "*1", [fields[0]]: "fixture318", "auth-key": "sentinel318" };
  command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [raw] }));
  const result = await run("read_routeros_table", { menu, fields });
  expect(result).toContain("fixture318");
  expect(result).not.toContain("sentinel318");
  expect(command.mock.calls[0]?.[0]).toContain(`proplist=${fields.join(",")}`);
  command.mockResolvedValueOnce("value=fixture318");
  expect(await run("read_routeros_table", { menu, id: "*1", value_name: fields[0] })).toContain(
    "fixture318",
  );
});

test("Disk reset binds the unmounted slot, share settings and separate credentials to approval", async () => {
  const menu = "/disk",
    reset = "reset_routeros_properties",
    id = "*A";
  const inspect = async () => JSON.parse(z.string().parse(await run(reset, { menu })));
  const doc = await inspect();
  const secrets = [
    "encryption-key",
    "smb-password",
    "nvme-tcp-password",
    "sshfs-password",
    "smb-server-password",
    "nvme-tcp-server-password",
  ];
  const fields = ["numbers", ...doc.values, ...doc.switches, ...secrets];
  expect(new Set(fields).size).toBe(63);
  expect(fields).not.toContain("self-encryption-password");
  expect(fields).toContain("raid-role");
  const info = JSON.parse(
    z.string().parse(await run("describe_routeros_fields", { menu, operation: "reset" })),
  );
  for (const name of secrets)
    expect(info.fields).toContainEqual(
      expect.objectContaining({ name, input_key: name.replaceAll("-", "_"), sensitive: true }),
    );
  const properties = {
    type: "smb",
    slot: "share",
    disabled: true,
    "smb-address": "192.0.2.1",
    "smb-share": "data",
    "smb-user": "operator",
    "smb-encryption": true,
  };
  command.mockResolvedValue(["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n"));
  const request = { menu, id, properties, smb_password: "lab-pass-$123" };
  const call = (patch = {}) => run(reset, { ...request, ...patch });
  for (const change of [
    { disabled: false },
    { type: "unknown" },
    { slot: "" },
    { "smb-address": "bad" },
    { "smb-password": "unsafe" },
    { "raid-master": "array" },
    { "raid-member-failed": true },
    { "raid-role": "spare" },
    { "self-encryption-password": "unsafe" },
    { "sshfs-port": 22 },
    { "iscsi-export": true },
    { "smb-server-user": "guest" },
  ]) {
    expect(await call({ properties: { ...properties, ...change } })).toContain("Error:");
  }
  expect(await call({ sshfs_password: "unused" })).toContain("Error:");
  expect(await call({ menu: "/interface/ethernet" })).toContain("Error:");
  expect(JSON.stringify(auditArguments(reset, request, false))).not.toContain(request.smb_password);
  expect(command.mock.calls.every(([cmd]) => cmd.startsWith("/console inspect"))).toBe(true);
  let eligible = false,
    verified = true,
    count = "1",
    written = "";
  command.mockImplementation(async (text) => {
    if (text.includes("/console inspect"))
      return ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
    if (text.includes(":local state ["))
      return eligible ? `${"a".repeat(128)}\n${!written || verified}` : "skipped";
    if (text.includes(" reset numbers=")) {
      written = text;
      return "";
    }
    if (text.includes("print count-only")) return count;
    throw new Error("unexpected command");
  });
  expect(await call()).toContain("Check the target");
  eligible = true;
  const plan = JSON.parse(z.string().parse(await call()));
  expect(plan.command).toContain("disabled=yes and !mounted and !acquired");
  expect(plan.command).toContain("!self-encryption-enabled");
  expect(plan.command).toContain("parent=share or raid-master=share or crypted-backend=share");
  expect(plan.command).toContain('smb-password="<smb_password>"');
  expect(JSON.stringify(plan)).not.toContain(request.smb_password);
  const apply = { confirm_target: plan.confirm_target };
  expect(await call({ ...apply, smb_password: "different" })).toContain("changed");
  expect(written).toBe("");
  expect(await call(apply)).toContain("Disabled disk settings verified");
  expect(written).toContain('smb-password="lab-pass-\\$123"');
  written = "";
  verified = false;
  expect(await call(apply)).toContain("unconfirmed");
  verified = true;
  count = "0";
  expect(await call(apply)).toContain("unconfirmed");
});

test("Disk reset checks geometry, sizes, type and RAID-specific arguments", async () => {
  const menu = "/disk",
    id = "*A",
    reset = "reset_routeros_properties";
  const preview = (options: { [key: string]: unknown }, extra = {}) =>
    run(reset, { menu, id, properties: { slot: "vol", disabled: true, ...options }, ...extra });
  const doc = JSON.parse(z.string().parse(await run(reset, { menu })));
  const fields = ["numbers", ...doc.values, ...doc.switches, "encryption-key"];
  command.mockResolvedValue(["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n"));
  const raid = {
    type: "raid",
    "raid-type": "raid1",
    "raid-device-count": 2,
    "raid-max-component-size": "4MiB",
  };
  for (const options of [
    { type: "crypted", "crypted-backend": "data" },
    { type: "ramdisk", "tmpfs-max-size": "1M" },
    { type: "tmpfs", "tmpfs-max-size": "0.5B" },
    { type: "partition", parent: "usb1", "partition-number": 1 },
    { ...raid, "raid-chunk-size": "128K" },
    { ...raid, "raid-type": "raid0" },
  ])
    expect(await preview(options)).toContain("Error:");
  expect(command.mock.calls.every(([cmd]) => cmd.startsWith("/console inspect"))).toBe(true);
  let size = "4063232";
  command.mockImplementation(async (text) => {
    if (text.includes("/console inspect"))
      return ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
    if (text.includes(":local state [")) return `${"b".repeat(128)}\ntrue`;
    if (text.includes(" reset numbers=")) return "";
    if (text.includes("print count-only")) return "1";
    if (text.includes("ramdisk-size")) return size;
    throw new Error("unexpected command");
  });
  const plan = async (props: Record<string, unknown>, extra = {}) =>
    JSON.parse(z.string().parse(await preview(props, extra)));
  command.mockResolvedValueOnce(
    [
      "self reset cmd",
      ...["numbers", "parent", "slot", "disabled", "tmpfs-max-size", "type"].map(
        (k) => `child ${k} arg`,
      ),
    ].join("\n"),
  );
  const bare = await plan({ type: "tmpfs", "tmpfs-max-size": "4MiB" });
  expect(bare.command).toContain("[/disk find where parent=vol]");
  expect(bare.command).not.toContain("raid-master");
  expect(bare.command).not.toContain("crypted-backend");
  const stripe = await plan({ ...raid, "raid-type": "raid0", "raid-chunk-size": "128K" });
  expect(stripe.command).toContain("raid-type=0");
  expect(stripe.command).toContain("raid-max-component-size=4194304");
  const encrypted = await plan(
    { type: "crypted", "crypted-backend": "data" },
    { encryption_key: "test-key" },
  );
  expect(JSON.stringify(encrypted)).not.toContain("test-key");
  expect(command.mock.calls.at(-1)?.[0]).toContain("value-name=encryption-key");
  const member = await plan({
    type: "ramdisk",
    "ramdisk-size": "4MiB",
    "raid-master": "array",
    "raid-role": 0,
    "raid-member-failed": false,
  });
  expect(member.command).toContain("raid-master=array and raid-role=0");
  expect(member.command).toContain("type=raid and disabled=yes");
  expect(member.command).toContain(
    "raid-master=array and (disabled=no or mounted=yes or acquired=yes or raid-member-failed=yes)",
  );
  const ram = { type: "ramdisk", "ramdisk-size": "4M" };
  const approval = await plan(ram);
  expect(approval.command).toContain("ramdisk-size=4000000");
  const apply = { confirm_target: approval.confirm_target };
  expect(await preview(ram, apply)).toContain("verified");
  size = "4096";
  expect(await preview(ram, apply)).toContain("size unverified");
});

const ponProfile = {
  "equipment-id": "test equipment",
  "vendor-id": "TEST",
  "hw-version": "v1.1",
  "sw-version": "1",
  "omcc-version": "v1.5-ext",
};
const registration = {
  pon_loid: "demo-name",
  pon_loid_password: 'demo"$;ab',
  pon_ploam_password: "demo-key01",
  pon_registration_id: "demo-id",
  pon_serial_number: "demo0012",
};
const ponFields = Object.keys(registration).map((k) => k.slice(4).replaceAll("_", "-"));
const ponSupport = [
  "self set cmd",
  ...["disabled", ...ponFields, ...Object.keys(ponProfile)].map((name) => `child ${name} arg`),
].join("\n");
test("PCIe passthrough is a hardware-specific Ethernet setter and public column", async () => {
  const menu = "/interface/ethernet";
  const key = "passthrough-interface";
  const fields = (op: string) => bindings(`${menu}/${op}`, []).flatMap((b) => b.fields);
  expect(fields("set")).toContain(key);
  expect(fields("reset")).not.toContain(key);
  expect(tableQueryFields[menu]).toContain(key);
  const info = JSON.parse(
    z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field: key })),
  );
  expect(info.fields).toContainEqual(expect.objectContaining({ name: key, type: "string" }));
  expect(command).not.toHaveBeenCalled();
});

test("PCIe mappings require an unambiguous disabled pair and verified readback", async () => {
  const menu = "/interface/ethernet";
  const key = "passthrough-interface";
  const change = (peer: unknown, props = {}, other = {}) =>
    run("edit_routeros_item", {
      menu,
      id: "*3",
      confirm_target: `${menu} *3`,
      properties: { [key]: peer, ...props },
      ...other,
    });
  for (const bad of [false, 0, "0", "*4", "", " port", "a\nb"])
    expect(await change(bad)).toMatch(/^Error:/);
  expect(await change("ether4", { disabled: true })).toMatch(/^Error:/);
  expect(await change("ether4", {}, { unset: ["sfp-shutdown-temperature"] })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  const supported = "self set cmd\nchild passthrough-interface arg";
  command.mockResolvedValueOnce("self set cmd\nchild mtu arg");
  expect(await change("ether4")).toContain("support");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockReset().mockResolvedValueOnce(supported).mockResolvedValueOnce("ether4");
  expect(await change("ether4")).toContain("No change.");
  expect(command).toHaveBeenCalledTimes(2);
  for (const [current, id] of [
    ["none", "*3"],
    ["none", "*5;*6"],
    ["sfp2", ""],
    ["", ""],
  ] as const) {
    command
      .mockReset()
      .mockResolvedValueOnce(supported)
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce(id);
    expect(await change("ether4")).toMatch(/^Error:/);
    expect(command.mock.calls.some(([s]) => s.includes(" set numbers="))).toBe(false);
  }
  for (const [prior, peer, reply, after] of [
    ["none", "port 4", "accepted", "port 4"],
    ["port 4", "none", "accepted", "none"],
    ["none", "port 4", "", "port 4"],
    ["none", "port 4", "accepted", "none"],
  ] as const) {
    command
      .mockReset()
      .mockResolvedValueOnce(supported)
      .mockResolvedValueOnce(prior)
      .mockResolvedValueOnce("*4")
      .mockResolvedValueOnce(reply)
      .mockResolvedValueOnce(after);
    const result = await change(peer);
    expect(result).toContain(reply && peer === after ? "mapping verified" : "unconfirmed");
    expect(command.mock.calls[2]?.[0]).toBe(':put [/interface ethernet find where name="port 4"]');
    const write = command.mock.calls[3]?.[0];
    expect(write).toContain(
      ".id=*3 and disabled=yes and !running and !slave and passthrough-interface=",
    );
    expect(write).toContain('.id=*4 and disabled=yes and !running and !slave and name="port 4"');
    expect(write).toContain('/interface find where name="none"');
    expect(write).toContain(
      `set numbers=*3 passthrough-interface=${peer === "none" ? "none" : '"port 4"'}`,
    );
    if (peer !== "none") expect(write).toContain('find where passthrough-interface="port 4"');
    expect(command.mock.calls.filter(([s]) => s.includes(" set numbers="))).toHaveLength(1);
    expect(command).toHaveBeenCalledTimes(reply ? 5 : 4);
  }
});

test.each(["/interface/ethernet", "/interface/ethernet/pon"])(
  "discovers guarded PON fields on %s and keeps credentials out of reads",
  async (menu) => {
    const preview = JSON.parse(z.string().parse(await run("edit_routeros_item", { menu })));
    const info = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "set" })),
    );
    const binding = bindings(`${menu}/set`, []).find((b) => b.tool === "edit_routeros_item");
    for (const name of [...ponFields, ...Object.keys(ponProfile)]) {
      expect(binding?.fields).toContain(name);
      if (ponFields.includes(name)) {
        const input_key = `pon_${name.replaceAll("-", "_")}`;
        expect(preview.credential_inputs).toContain(input_key);
        expect(preview.values).not.toContain(name);
        expect(info.fields).toContainEqual(
          expect.objectContaining({ name, input_key, sensitive: true }),
        );
        expect(await run("read_routeros_table", { menu, id: "*1", value_name: name })).toMatch(
          /^Error:/,
        );
      } else {
        expect(info.fields).toContainEqual(expect.objectContaining({ name, type: "string" }));
        expect(preview.values).toContain(name);
      }
    }
    expect(command).not.toHaveBeenCalled();
  },
);
test.each(["/interface/ethernet", "/interface/ethernet/pon"])(
  "PON validates %s and checks disabled hardware before transmitting credentials",
  async (menu) => {
    const path = menu.replaceAll("/", " ").trimStart();
    const args = {
      menu,
      id: "*3",
      confirm_target: `${menu} *3`,
      properties: ponProfile,
      ...registration,
    };
    for (const issue of ["no capability", "no hardware", "write rejected", "silent no-op", "ok"]) {
      command
        .mockReset()
        .mockResolvedValueOnce(
          issue === "no capability" ? "self set cmd\nchild disabled arg" : ponSupport,
        )
        .mockResolvedValueOnce(issue === "no hardware" ? "" : "ready")
        .mockResolvedValueOnce(issue === "write rejected" ? "failure: demo-name" : "sent")
        .mockResolvedValueOnce(issue === "silent no-op" ? "0" : "1");
      const result = await run("edit_routeros_item", args);
      expect(result).not.toContain("demo");
      expect(result).toContain(issue === "ok" ? "Credentials were not read back" : "Error:");
      const calls = command.mock.calls.map(([c]) => c);
      expect(calls).toHaveLength(
        issue === "no capability"
          ? 1
          : issue === "no hardware"
            ? 2
            : issue === "write rejected"
              ? 3
              : 4,
      );
      expect(calls[0]).toContain(`path=${path.replaceAll(" ", ",")},set`);
      for (const c of calls.filter((_, i) => i !== 2))
        expect(c).not.toMatch(/demo|loid=|registration-id=|serial-number=|password=/);
      if (calls.length < 3) continue;
      for (const c of calls.slice(1, 3)) {
        expect(c).toContain(`/${path} find where .id=*3 and disabled=yes`);
        expect(c).toContain(
          `/interface ethernet pon find where disabled=yes and name=[/${path} get $ports name]`,
        );
      }
      const write = calls[2]!;
      expect(write).toContain(`/${path} set numbers=*3`);
      expect(write).toContain('loid-password="demo\\"\\$;ab"');
      for (const field of ponFields) expect(write).toContain(`${field}="`);
      for (const [k, v] of Object.entries(ponProfile)) {
        expect(write).toContain(`${k}="${v}"`);
        if (calls[3]) expect(calls[3]).toContain(`${k}="${v}"`);
      }
      expect(redactAuditText(write)).not.toContain("demo");
    }
    for (const broad of [true, false]) {
      expect(JSON.stringify(auditArguments("edit_routeros_item", args, broad))).not.toContain(
        "demo",
      );
      expect(
        JSON.stringify(
          auditArguments("invoke_tool", { name: "edit_routeros_item", arguments: args }, broad),
        ),
      ).not.toContain("demo");
    }
  },
);
test.each(["/interface/ethernet", "/interface/ethernet/pon"])(
  "PON reset verifies the disabled port and binds registration values to confirmation on %s",
  async (menu) => {
    const reset = "reset_routeros_properties";
    const properties = { name: "sfp1", disabled: true, ...ponProfile };
    const request = { menu, id: "*A", properties, ...registration };
    const apply = (patch = {}) => run(reset, { ...request, ...patch });
    const info = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "reset" })),
    );
    for (const field of ponFields)
      expect(info.fields).toContainEqual(
        expect.objectContaining({
          name: field,
          input_key: `pon_${field.replaceAll("-", "_")}`,
          sensitive: true,
        }),
      );
    for (const patch of [
      { disabled: false },
      { name: "" },
      { "vendor-id": "TESTX" },
      { "sw-version": 42 },
      { "hw-version": "é".repeat(8) },
      ...ponFields.map((field) => ({ [field]: "unsafe" })),
    ]) {
      expect(await apply({ properties: { ...properties, ...patch } })).toContain("Error:");
    }
    await expect(apply({ pon_serial_number: "short" })).rejects.toThrow();
    expect(await apply({ menu: "/interface" })).toContain("Error:");
    expect(command).not.toHaveBeenCalled();
    const fields = ["numbers", ...Object.keys(properties), ...ponFields];
    let present = false,
      writes = 0,
      proof = true,
      readback = "1",
      write = "";
    command.mockImplementation(async (text) => {
      if (text.includes("/console inspect"))
        return ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
      if (text.includes(":local state ["))
        return present ? `${"a".repeat(128)}\n${!writes || proof}` : "skipped";
      if (text.includes(" reset numbers=")) {
        writes++;
        write = text;
        return "";
      }
      if (text.includes("print count-only")) return readback;
      throw new Error("Unexpected request");
    });
    expect(await apply()).toContain("Check the target");
    present = true;
    fields.pop();
    expect(await apply()).toContain("Cannot verify reset");
    fields.push("serial-number");
    const noKey = JSON.parse(z.string().parse(await apply({ pon_loid_password: undefined })));
    expect(noKey.command).toContain('loid-password=""');
    const plan = JSON.parse(z.string().parse(await apply()));
    expect(plan.command).toContain("disabled=yes");
    expect(plan.command).toContain("!running and !slave");
    expect(plan.command).toContain(
      menu.endsWith("/pon")
        ? "/interface ethernet find where disabled=yes"
        : "/interface ethernet pon find where name=sfp1 and disabled=yes",
    );
    for (const k of Object.keys(registration)) expect(plan.command).toContain(`<${k}>`);
    const confirmed = { confirm_target: plan.confirm_target };
    expect(await apply({ ...confirmed, pon_loid: "changed" })).toContain("changed");
    expect(writes).toBe(0);
    expect(
      JSON.stringify([command.mock.calls, plan, auditArguments(reset, request, false)]),
    ).not.toContain("demo");
    expect(await apply(confirmed)).toContain("verified");
    expect(writes).toBe(1);
    expect(write).toContain('loid-password="demo\\"\\$;ab"');
    for (const [k, v] of Object.entries(ponProfile)) expect(write).toContain(`${k}="${v}"`);
    expect(redactAuditText(write)).not.toContain("demo");
    proof = false;
    writes = 0;
    expect(await apply(confirmed)).toContain("unconfirmed");
    proof = true;
    readback = "0";
    expect(await apply(confirmed)).toContain("unconfirmed");
  },
);

test("PON registration rejects mixed edits, byte overflows and credential fields in properties", async () => {
  const menu = "/interface/ethernet";
  const args = { menu, id: "*3", confirm_target: `${menu} *3` };
  for (const invalid of [
    { pon_serial_number: "too-short" },
    { pon_ploam_password: "123456789" },
    { pon_loid_password: "12345678901é" },
    { pon_loid: "a\nb" },
    { pon_registration_id: "A".repeat(37) },
  ])
    await expect(run("edit_routeros_item", { ...args, ...invalid })).rejects.toThrow();
  for (const properties of [
    { ...ponProfile, disabled: false },
    { "equipment-id": "a".repeat(21) },
    { "vendor-id": "ABC" },
    { "hw-version": "a".repeat(15) },
    { "sw-version": 42 },
    { "omcc-version": "v1.6-ext" },
    ...ponFields.map((field) => ({ [field]: "demo" })),
  ]) {
    expect(await run("edit_routeros_item", { ...args, properties })).toMatch(/^Error:/);
  }
  expect(
    await run("edit_routeros_item", { ...args, ...registration, properties: { name: "ether2" } }),
  ).toMatch(/^Error:/);
  expect(
    await run("edit_routeros_item", {
      ...args,
      ...registration,
      menu: "/interface/bridge",
      confirm_target: "/interface/bridge *3",
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("PON credentials never appear in interface details or monitor output", async () => {
  command.mockResolvedValue(
    ponFields.map((k) => `${k}="demo secret"\n ${k}: demo value`).join("\n"),
  );
  for (const name of ["list_interfaces", "get_interface", "monitor_ethernet_interface"]) {
    const text = await run(name, { name: "ether2", detail: true });
    expect(text).toContain("***");
    expect(text).not.toContain("demo");
  }
});

test.each([
  ["add_routing_filter_rule", "/routing filter rule", { chain: "lab", rule: "accept" }],
  ["add_routing_rule", "/routing rule", { src_address: "192.0.2.0/24" }],
  [
    "add_ospf_interface_template",
    "/routing ospf interface-template",
    { area: "lab", passive: false },
  ],
  ["add_bridge_port", "/interface bridge port", { bridge: "bridge1", interface: "ether2" }],
  ["add_bfd_configuration", "/routing bfd configuration", { interfaces: "bridge1" }],
  ["add_mpls_interface", "/mpls interface", { interface: "ether2" }],
  ["create_ip_vrf", "/ip vrf", { name: "mgmt", interfaces: "ether2" }],
  [
    "add_pimsm_interface_template",
    "/routing pimsm interface-template",
    { instance: "lab", interfaces: "ether2" },
  ],
  ["add_routing_filter_num_list", "/routing filter num-list", { list: "lab", range: "10-20" }],
] as const)("%s resolves both selectors and checks the new row order", async (name, path, args) => {
  const input = { ...args, copy_from: "*A", place_before: "*B", disabled: false };
  await expect(run(name, { ...input, copy_from: "0" })).rejects.toThrow();
  await expect(run(name, { ...input, place_before: "*B;quit" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  const members = name === "create_ip_vrf" || name === "add_mpls_interface";
  const parent =
    name === "add_ospf_interface_template"
      ? ["/routing ospf area print count-only where name=lab"]
      : name === "add_bridge_port"
        ? [
            '/interface bridge print count-only where name="bridge1"',
            ':put ([:len [/interface find where name="ether2"]] + [:len [/interface list find where name="ether2"]])',
          ]
        : [];
  if (members) command.mockResolvedValueOnce('{"*2":"ether2"}');
  parent.forEach(() => {
    command.mockResolvedValueOnce("1");
  });
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run(name, input)).toContain("missing");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    ...(members ? [expect.stringContaining("/interface list print as-value")] : []),
    ...parent,
    `${path} print count-only where .id=*A`,
    `${path} print count-only where .id=*B`,
  ]);
  command.mockReset();
  if (members) command.mockResolvedValueOnce('{"*2":"ether2"}');
  parent.forEach(() => {
    command.mockResolvedValueOnce("1");
  });
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  if (name === "add_mpls_interface") command.mockResolvedValueOnce("found\nv=ether2\nv=false");
  if (
    name === "add_routing_rule" ||
    name === "add_routing_filter_rule" ||
    name === "add_routing_filter_num_list"
  )
    command.mockResolvedValueOnce("1");
  if (name === "add_bridge_port")
    command.mockResolvedValueOnce("found\nv=bridge1\nv=ether2\nv=false");
  command.mockResolvedValueOnce("*A\n*F\n*B");
  expect(await run(name, input)).toContain("was applied");
  const write = command.mock.calls[2 + parent.length + Number(members)]?.[0];
  expect(write).toContain(`:put [${path} add `);
  expect(write).toContain("disabled=no");
  expect(write).toContain("copy-from=*A place-before=*B]");
  expect(write).not.toContain("mpls-mtu=1508");
  if (name === "add_routing_rule") expect(write).not.toContain("action=");
  if (name === "add_ospf_interface_template") expect(write).toContain("!passive");
});

test.each([
  [
    "add_bgp_connection",
    { name: "peer2", instance: "test", remote_address: "192.0.2.1", local_role: "ebgp" },
  ],
  ["add_bgp_template", { name: "test2" }],
] as const)(
  "%s refuses to inherit save-to and verifies a copy without exposing secrets",
  async (name, fields) => {
    const args = { ...fields, copy_from: "*A" };
    const connection = name === "add_bgp_connection";
    if (connection) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("false");
    expect(await run(name, args)).toContain("save-to");
    expect(command).toHaveBeenCalledTimes(connection ? 2 : 1);
    if (connection) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("true").mockResolvedValueOnce("1").mockResolvedValueOnce("*F");
    expect(await run(name, args)).toContain("verified *F");
    const write = command.mock.calls.find(([line]) => line.includes("copy-from="))?.[0];
    expect(write).toContain("copy-from=*A]");
    expect(write).not.toContain("disabled=");
    if (connection) command.mockResolvedValueOnce("1");
    command
      .mockResolvedValueOnce("true")
      .mockResolvedValueOnce("1")
      .mockRejectedValueOnce(new Error("tcp-md5-key=private"));
    expect(await run(name, args)).not.toContain("private");
  },
);

test("IS-IS keeps the copied switches unless explicitly cleared and blocks ignored placement on 7.25.3", async () => {
  const args = { instance: "lab", interfaces: "lo", levels: "l1", copy_from: "*4" };
  for (const flags of [{}, { passive: false, ptp: false }]) {
    command
      .mockReset()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce('{"*1":"lo"}')
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*7")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce('[{".id":"*7","instance":"lab","interfaces":["lo"]}]');
    expect(await run("add_isis_interface_template", { ...args, ...flags })).toContain(
      "verified *7",
    );
    expect(command.mock.calls[3]?.[0]).toContain(
      `levels=l1${"ptp" in flags ? " !passive !ptp" : ""} copy-from=*4]`,
    );
  }
  Object.assign(version, { minor: 25, patch: 3 });
  command
    .mockReset()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"*1":"lo"}');
  try {
    expect(await run("add_isis_interface_template", { ...args, place_before: "*4" })).toContain(
      "ignores place-before",
    );
    expect(command).toHaveBeenCalledTimes(3);
  } finally {
    Reflect.deleteProperty(version, "patch");
  }
});

const fantasyTool = "manage_fantasy_routes";
const fantasyKeys =
  "comment count dealer-id disabled dst-address gateway instance-id name offset prefix-length priv-offs priv-size scope seed target-scope use-hold".split(
    " ",
  );
const fantasyInspect = [
  "self reset cmd",
  "child numbers arg",
  ...fantasyKeys.map((key) => `child ${key} arg`),
].join("\n");
test("Fantasy reset discovery binds CLI fields to the disabled lab action", async () => {
  const menu = "/routing/fantasy",
    path = `${menu}/reset`;
  expect(cliToolForQuery(path)).toBe(fantasyTool);
  const contract = bindings(path, []).find((b) => b.tool === fantasyTool);
  expect(contract?.fields?.slice().sort()).toEqual(["numbers", ...fantasyKeys].sort());
  command.mockResolvedValueOnce(fantasyInspect);
  const info = JSON.parse(
    z
      .string()
      .parse(await run("describe_routeros_fields", { menu, operation: "reset", live: true })),
  );
  expect(info.reset).toMatchObject({
    tool: fantasyTool,
    selector_key: "id",
    id_required: true,
    fixed_arguments: { action: "reset" },
  });
  expect(info.fields).toHaveLength(fantasyKeys.length);
  for (const name of fantasyKeys)
    expect(info.fields).toContainEqual(
      expect.objectContaining({
        name,
        input_key: name.replaceAll("-", "_"),
        advertised: true,
        fixed_arguments: { action: "reset" },
      }),
    );
});

test("Fantasy reset binds the exact command, inspects the target and checks every change", async () => {
  const args = {
    action: "reset",
    id: "*A",
    name: "lab",
    dst_address: "192.0.2.0/24",
    prefix_length: "28-30",
    gateway: "ether1",
    scope: "40-50",
    target_scope: 30,
    instance_id: 0,
    dealer_id: 0,
    seed: "",
    count: 0,
    priv_offs: 0,
    priv_size: 0,
    use_hold: false,
    comment: "",
  };
  const preview = z.string().parse(await run(fantasyTool, args));
  const confirm_target = preview.split("confirm_target: ")[1];
  expect(await run(fantasyTool, { ...args, disabled: true })).toBe(preview);
  for (const change of [
    { disabled: false },
    { id: undefined },
    { copy_from: "*2" },
    { prefix_length: 33 },
    { id: "*B" },
    { count: 1 },
    { expected_count: 1 },
    { action: "set" },
  ])
    expect(await run(fantasyTool, { ...args, ...change, confirm_target })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  const reset = () => run(fantasyTool, { ...args, confirm_target });
  for (const reply of [
    fantasyInspect.replace("self reset", "self set"),
    fantasyInspect.replace("child disabled arg", ""),
    fantasyInspect.replace("child seed arg", ""),
  ]) {
    command.mockResolvedValueOnce(reply);
    expect(await reset()).toContain("No changes made");
  }
  expect(command.mock.calls.map(([text]) => text).join("\n")).not.toContain("numbers=*A");
  command.mockResolvedValueOnce(fantasyInspect).mockResolvedValueOnce("skipped");
  expect(await reset()).toContain("Skipped");
  command
    .mockResolvedValueOnce(fantasyInspect)
    .mockResolvedValueOnce("changed")
    .mockResolvedValueOnce("1");
  expect(await reset()).toContain("is disabled");
  expect(command.mock.calls.at(-3)?.[0]).toContain("path=routing,fantasy,reset");
  const write = command.mock.calls.at(-2)![0];
  expect(write).toContain("find where .id=*A and disabled=yes");
  expect(write).toContain("/routing fantasy reset numbers=*A disabled=yes name=lab");
  const check = command.mock.calls.at(-1)![0];
  expect(check).toContain("find where .id=*A and disabled=yes and count=0");
  expect(check).toContain("and !comment");
  for (const pair of [
    "dst-address=192.0.2.0/24",
    "prefix-length=28-30",
    "gateway=ether1",
    "scope=40-50",
    "target-scope=30",
    "instance-id=0",
    "dealer-id=0",
    "count=0",
    "priv-offs=0",
    "priv-size=0",
    "use-hold=no",
    'seed=""',
    "name=lab",
  ]) {
    expect(write).toContain(pair);
    expect(check).toContain(`and ${pair}`);
  }
  expect(write).toContain('comment=""');
});

test.each(["add", "set", "reset"])(
  "Fantasy %s does not report success for a missing offset",
  async (action) => {
    const args = {
      action,
      offset: 7,
      ...(action === "add"
        ? { name: "lab", dst_address: "192.0.2.0/24", gateway: "ether1", count: 1 }
        : { id: "*A" }),
    };
    const confirm_target = z
      .string()
      .parse(await run(fantasyTool, args))
      .split("confirm_target: ")[1];
    if (action === "reset") command.mockResolvedValueOnce(fantasyInspect);
    command.mockResolvedValueOnce(action === "add" ? "*A" : "changed").mockResolvedValueOnce("0");
    expect(await run(fantasyTool, { ...args, confirm_target })).toMatch(
      /unconfirmed for \*A.*offset/,
    );
    expect(command.mock.calls.at(-2)?.[0]).toContain("offset=7");
    expect(command.mock.calls.at(-1)?.[0]).toContain("and offset=7");
  },
);

test("Fantasy partial edits and activation reject incompatible retained prefixes before writing", async () => {
  for (const [input, saved] of [
    [{ action: "set", prefix_length: 40 }, "192.0.2.0/24|"],
    [{ action: "reset", dst_address: "192.0.2.0/24" }, "2001:db8::/64|80-96"],
    [{ action: "enable", expected_count: 0 }, "192.0.2.0/24|22-44"],
    [{ action: "set", prefix_length: 16 }, "192.0.2.0/24|32"],
    [{ action: "set", disabled: false, expected_count: 1 }, "not a row"],
  ] as const) {
    command.mockReset();
    const args = { id: "*A", ...input };
    const confirm_target = z
      .string()
      .parse(await run(fantasyTool, args))
      .split("confirm_target: ")[1];
    if (input.action === "reset") command.mockResolvedValueOnce(fantasyInspect);
    command.mockResolvedValueOnce(saved);
    expect(await run(fantasyTool, { ...args, confirm_target })).toMatch(/^Error:/);
    expect(command.mock.calls.at(-1)?.[0]).toContain("get number=*A");
  }
});

test("Fantasy guards partial edits against changes to the retained value", async () => {
  for (const [update, saved, guard] of [
    [{ dst_address: "192.0.2.0/24" }, "198.51.100.0/24|", "and !prefix-length"],
    [{ prefix_length: 80 }, "2001:db8::/64|64", "and dst-address=2001:db8::/64"],
  ] as const) {
    command
      .mockReset()
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce("changed")
      .mockResolvedValueOnce("1");
    const args = { action: "set", id: "*A", ...update };
    const confirm_target = z
      .string()
      .parse(await run(fantasyTool, args))
      .split("confirm_target: ")[1];
    expect(await run(fantasyTool, { ...args, confirm_target })).toContain("is disabled");
    for (const [text] of command.mock.calls.slice(1)) expect(text).toContain(guard);
  }
});

test("Fantasy copies bind the source to the preview and always start disabled", async () => {
  const args = {
    action: "add",
    name: "lab",
    dst_address: "192.0.2.0/24",
    count: 2,
    gateway: "lo",
    copy_from: "*1",
  };
  const preview = z.string().parse(await run("manage_fantasy_routes", args));
  expect(preview).toContain("disabled=yes copy-from=*1");
  const confirm_target = preview.split("confirm_target: ")[1];
  expect(await run("manage_fantasy_routes", { ...args, copy_from: "*2", confirm_target })).toMatch(
    /^Error/,
  );
  expect(
    await run("manage_fantasy_routes", { action: "remove", id: "*2", copy_from: "*1" }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("manage_fantasy_routes", { ...args, confirm_target })).toContain(
    "Source missing",
  );
  expect(command).toHaveBeenCalledOnce();
});

test("7.25.3 does not treat a moved bridge port *0 as row zero or append an ordered number range", async () => {
  Object.assign(version, { minor: 25, patch: 3 });
  try {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("*2\n*0");
    expect(
      await run("add_bridge_port", { bridge: "b", interface: "ether3", place_before: "*0" }),
    ).toContain("No row added");
    expect(
      await run("add_routing_filter_num_list", { list: "lab", range: "14", place_before: "*A" }),
    ).toContain("ignores place-before");
    expect(command).toHaveBeenCalledTimes(3);
    expect(command.mock.calls[2]?.[0]).toContain("find");
  } finally {
    Reflect.deleteProperty(version, "patch");
  }
});

test.each([
  [{ protocol_mode: "mstp", vlan_filtering: false }, "vlan-filtering=yes"],
  [{ protocol_mode: "rstp", forward_reserved_addresses: true }, "protocol-mode=none"],
] as const)("bridge add, update and reset reject incompatible modes %j", async (fields, reason) => {
  for (const tool of ["create_bridge", "update_bridge"])
    expect(await run(tool, { name: "lab", ...fields })).toContain(reason);
  const properties = Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k.replaceAll("_", "-"), v]),
  );
  expect(
    await run("reset_routeros_properties", { menu: "/interface/bridge", id: "*A", properties }),
  ).toContain(reason);
  expect(command).not.toHaveBeenCalled();
});
test("bridge reset preserves identity and uses the legacy interval spelling on 7.17.2", async () => {
  Object.assign(version, { minor: 17, patch: 2 });
  const input = {
    menu: "/interface/bridge",
    id: "*A",
    properties: { name: "lab", "last-member-query-interval": "1.75s" },
  };
  command
    .mockResolvedValueOnce(
      "self reset cmd\nchild numbers arg\nchild name arg\nchild last-member-interval arg",
    )
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A name=lab");
  const plan = JSON.parse(z.string().parse(await run("reset_routeros_properties", input)));
  expect(plan.command).toBe("/interface bridge reset numbers=*A last-member-interval=1.75s");
  expect(command.mock.calls[1]?.[0]).toContain("and name=lab");
});

test("bridge port reset requires explicit attachments and state before a write", async () => {
  const input = { menu: "/interface/bridge/port", id: "*A" };
  for (const properties of [
    {},
    { disabled: true },
    { bridge: "br", interface: "ether2" },
    { interface: "ether2", disabled: true },
    { bridge: "br", disabled: false },
  ]) {
    command.mockResolvedValue("1");
    expect(await run("reset_routeros_properties", { ...input, properties })).toContain(
      "bridge, interface and disabled",
    );
  }
  expect(command.mock.calls.some(([cmd]) => cmd.startsWith("/interface bridge port reset"))).toBe(
    false,
  );
});

test("bridge peers use exact IDs and matching saved settings", async () => {
  for (const tool of ["create_bridge", "update_bridge"]) {
    command.mockClear().mockResolvedValueOnce("");
    expect(await run(tool, { name: "lab", mlag_peer_port: "labpeer" })).toContain("exact MLAG");
    expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
      ":put [/interface find where name=labpeer]",
    ]);
  }
  command
    .mockClear()
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=wrong\nv=0");
  expect(
    await run("update_bridge", { name: "lab", mlag_peer_port: "labpeer576", mtu: "auto" }),
  ).toContain("unconfirmed (mlag-peer-port)");
  expect(command.mock.calls[1]?.[0]).toContain("mlag-peer-port=*B");
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=0\nv=32768")
    .mockResolvedValueOnce("name=lab");
  expect(await run("update_bridge", { name: "lab", mtu: "auto", priority: "0x8000" })).toContain(
    "successfully",
  );
});

test("bridge reset validates unicast MACs and relay templates before sending commands", async () => {
  for (const [key, value] of [
    ["admin-mac", "FF:FF:FF:FF:FF:FF"],
    ["admin-mac", "00:00:00:00:00:00"],
    ["dhcp-agent-circuit-id", "$(A$(VID)"],
    ["dhcpv6-agent-remote-id", "é".repeat(128)],
  ] as const) {
    const properties = { [key]: value };
    expect(
      await run("reset_routeros_properties", { menu: "/interface/bridge", id: "*A", properties }),
    ).toContain(key);
    await expect(
      run("create_bridge", { name: "lab", [key.replaceAll("-", "_")]: value }),
    ).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
});

test("bridge Option 82 changes dialect at 7.23 without rewriting relay templates", async () => {
  const menu = "/interface/bridge",
    key = "add-dhcp-option82";
  for (const minor of [23, 26]) {
    version.minor = minor;
    for (const tool of ["create_bridge", "update_bridge"])
      expect(await run(tool, { name: "lab", add_dhcp_option82: false })).toContain("before 7.23");
    expect(
      await run("reset_routeros_properties", { menu, id: "*A", properties: { [key]: true } }),
    ).toContain("before 7.23");
    expect(await run("read_routeros_table", { menu, id: "*A", value_name: key })).toContain(
      "Error:",
    );
  }
  expect(command).not.toHaveBeenCalled();
  version.minor = 22;
  expect(await run("update_bridge", { name: "lab", dhcp_agent_remote_id: "office" })).toContain(
    "Before RouterOS 7.23",
  );
  expect(await run("update_bridge", { name: "lab", unset: ["dhcp-agent-circuit-id"] })).toContain(
    "Before RouterOS 7.23",
  );
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=false\nv=true")
    .mockResolvedValueOnce("name=lab");
  expect(
    await run("update_bridge", { name: "lab", dhcp_snooping: true, add_dhcp_option82: false }),
  ).toContain("successfully");
  expect(command.mock.calls[0]?.[0]).toContain("add-dhcp-option82=no");
  command.mockResolvedValueOnce("value=true");
  const row = JSON.parse(
    z.string().parse(await run("read_routeros_table", { menu, id: "*A", value_name: key })),
  );
  expect(row.values).toHaveProperty(key);
  expect(command.mock.lastCall?.[0]).toContain("value-name=add-dhcp-option82");
});

test.each([
  ["/interface/bridge", "add-dhcp-option82=yes", "add-dhcp-option82=yes"],
  ["/interface/bridge", "dhcp-snooping=false", "dhcp-snooping=no"],
  ["/interface/bridge/port", "bpdu-guard!=true", "bpdu-guard!=yes"],
])("bridge filter %s %s uses native booleans", async (menu, where, expected) => {
  Object.assign(version, { minor: 17, patch: 2 });
  await run("read_routeros_table", { menu, where, count_only: true });
  expect(command.mock.lastCall?.[0]).toContain(`where ${expected}`);
});

test("bridge defaults apply only on creation and reset", async () => {
  for (const fields of [{ protocol_mode: "mstp" }, { forward_reserved_addresses: true }]) {
    expect(await run("create_bridge", { name: "lab", ...fields })).toContain("requires");
    const properties = Object.fromEntries(
      Object.entries(fields).map(([k, v]) => [k.replaceAll("_", "-"), v]),
    );
    expect(
      await run("reset_routeros_properties", { menu: "/interface/bridge", id: "*A", properties }),
    ).toContain("requires");
  }
  expect(command).not.toHaveBeenCalled();
  await run("update_bridge", { name: "lab", protocol_mode: "mstp" });
  expect(command.mock.calls[0]?.[0]).toContain("protocol-mode=mstp");
  expect(command.mock.calls[0]?.[0]).not.toContain("vlan-filtering=");
  command.mockClear();
  await run("create_bridge", { name: "lab", protocol_mode: "mstp", vlan_filtering: true });
  expect(command.mock.calls[0]?.[0]).toContain("vlan-filtering=yes protocol-mode=mstp");
});
test.each([
  ["/interface/vpls", "mac-address"],
  ["/openflow", "datapath-id"],
  ["/openflow/port", "port-id"],
] as const)("copying %s requires a distinct %s", async (menu, key) => {
  const properties = {
    "copy-from": "*A",
    ...(menu.endsWith("/port") ? { interface: "ether2" } : { name: "copy" }),
  };
  expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toContain(key);
  expect(command).not.toHaveBeenCalled();
});
test.each([
  ["add_user_manager_profile", { name: "newplan" }, "name-for-users=newplan", "validity="],
  ["add_user_manager_limitation", { name: "cap" }, "name=cap", "uptime-limit="],
  [
    "add_user_manager_router",
    { name: "branch", address: "192.0.2.1", shared_secret: "new" },
    "shared-secret=new",
    "disabled=",
  ],
  ["add_system_ups", { name: "backup", port: "serial0" }, "port=serial0", "disabled="],
  ["add_traffic_flow_target", { dst_address: "192.0.2.1" }, "dst-address=192.0.2.1", "port="],
] as const)(
  "%s copies without overwriting omitted settings",
  async (name, fields, expected, absent) => {
    if (name === "add_system_ups")
      command.mockResolvedValueOnce('[{"type":"completion","completion":"serial0"}]');
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F");
    if (name === "add_system_ups")
      command.mockResolvedValueOnce("1").mockResolvedValueOnce("found\nv=backup\nv=serial0");
    expect(await run(name, { ...fields, copy_from: "*A" })).toContain("verified *F");
    const write = command.mock.calls[name === "add_system_ups" ? 2 : 1]?.[0];
    expect(write).toContain(expected);
    expect(write).toContain("copy-from=*A]");
    expect(write).not.toContain(absent);
    expect(write).not.toContain("version=");
  },
);

test("profile limitation copies keep the duplicate check and confirm the new pair", async () => {
  const args = { profile: "weekly", limitation: "daily", copy_from: "*A" };
  command.mockResolvedValueOnce("skipped").mockResolvedValueOnce("*C").mockResolvedValueOnce("1");
  expect(await run("add_user_manager_profile_limitation", args)).toContain("already linked");
  expect(await run("add_user_manager_profile_limitation", args)).toContain("verified *C");
  const wire = command.mock.calls[1][0];
  expect(wire).toContain("find where .id=*A");
  expect(wire).toContain("profile=[:pick $lhs 0] limitation=[:pick $rhs 0] copy-from=*A]");
  expect(wire).toContain(
    'find where ([:tostr $"profile"]="weekly") and ([:tostr $"limitation"]="daily")',
  );
  expect(command.mock.calls[2][0]).toContain('where .id=*C and ([:tostr $"profile"]="weekly")');
});

test("User Manager copies require separate credentials and suppress secret-bearing errors", async () => {
  const args = { name: "newuser", password: "newpass", copy_from: "*A" };
  for (const other of [{ password: "" }, { otp_secret: "" }])
    expect(await run("add_user_manager_user", { ...args, ...other })).toContain("cannot be empty");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("false");
  expect(await run("add_user_manager_user", args)).toContain("new OTP");
  expect(command).toHaveBeenCalledOnce();
  command
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("1")
    .mockRejectedValueOnce(new Error("password=newpass"));
  expect(await run("add_user_manager_user", args)).not.toContain("newpass");
  expect(command.mock.calls.at(-1)?.[0]).toContain('otp-secret=""');
});

test.each([
  ["add_logging_rule", { topics: "warning" }],
  ["add_logging_action", { name: "lab", target: "memory" }],
] as const)(
  "%s checks a stable source before writing and keeps its normal verification",
  async (name, fields) => {
    const args = { ...fields, copy_from: "*A" };
    command.mockResolvedValueOnce("0");
    expect(await run(name, args)).toContain("source missing");
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(name === "add_logging_action" ? "" : "*C");
    if (name === "add_logging_action") command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("verified169");
    expect(await run(name, args)).toContain("verified169");
    expect(command.mock.calls[2]?.[0]).toContain("copy-from=*A");
    expect(command.mock.calls[2]?.[0]).not.toContain("disabled=");
  },
);

test("UPS timers must survive whole-second storage without colliding with never", async () => {
  const menu = "/system/ups";
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  for (const [field, value] of [
    ["offline-time", "1.5s"],
    ["min-runtime", "4294967295s"],
    ["min-runtime", "1001ms"],
  ] as const) {
    expect(await edit({ [field]: value })).toContain(field);
    await expect(
      run("add_system_ups", { name: "monitor", disabled: true, [field.replace("-", "_")]: value }),
    ).rejects.toThrow();
  }
  expect(
    await run("reset_routeros_properties", {
      menu,
      id: "*A",
      properties: { name: "backup", disabled: true },
    }),
  ).toContain("port");
  expect(await run("add_system_ups", { name: "backup" })).toContain("port");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=never\nv=00:01:00\nv=");
  expect(
    await edit({ "min-runtime": "never", "offline-time": "60s", "check-capabilities": true }),
  ).toContain("verified");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("found\nv=");
  expect(await edit({ "check-capabilities": false })).toContain("unconfirmed");
});

test("UPS stages an unbound monitor disabled and refuses ambiguous serial port names", async () => {
  command.mockResolvedValueOnce('[{"type":"completion","completion":"serial1"}]');
  expect(await run("add_system_ups", { name: "backup", port: "serial" })).toContain(
    "exact UPS port",
  );
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockResolvedValueOnce("*D")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("found\nv=backup\nv=true");
  expect(await run("add_system_ups", { name: "backup", disabled: true })).toContain("verified *D");
  expect(command.mock.calls[1]?.[0]).toContain("add name=backup disabled=yes");
});

test("7.25.3 discards UPS comments on add, copy and edit", async () => {
  Object.assign(version, { minor: 25, patch: 3 });
  const menu = "/system/ups";
  const properties = { comment: "lab" };
  for (const copy_from of [undefined, "*1"])
    expect(
      await run("add_system_ups", { ...properties, name: "lab", port: "serial0", copy_from }),
    ).toContain("ignores UPS");
  expect(
    await run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties }),
  ).toContain("ignores UPS");
  expect(command).not.toHaveBeenCalled();
});
test("script environment IDs survive value masking and 7.25.3 rejects discarded comments", async () => {
  const menu = "/system/script/environment";
  Object.assign(version, { minor: 25, patch: 3 });
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { comment: "example" },
    }),
  ).toContain("ignores");
  const tool = "list_script_environment";
  expect(await run(tool, { format: "environment", show_ids: true })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce('*A name="apiKey" value="sensitive"')
    .mockResolvedValueOnce("*A name=apiKey");
  const result = await run(tool, { show_ids: true });
  expect(result).toContain("*A name=apiKey");
  expect(result).not.toContain("sensitive");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/system script environment print detail show-ids",
    "/system script environment print terse show-ids proplist=name",
  ]);
  version.major = 6;
  try {
    command.mockResolvedValueOnce(".id=*B;name=flag;value=on");
    expect(await run(tool, { show_ids: true })).toContain(".id=*B");
    expect(command.mock.calls.at(-1)?.[0]).toContain("/system script environment print as-value");
    expect(command.mock.calls.at(-1)?.[0]).not.toContain("show-ids");
  } finally {
    version.major = 7;
  }
});

test("7.26rc4 also ignores IPsec policy group comments", async () => {
  const menu = "/ip/ipsec/policy/group";
  Object.assign(version, { raw: "7.26rc4" });
  try {
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { name: "lab", comment: "ignored" },
      }),
    ).toContain("ignores IPsec");
    expect(command).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(version, "raw");
  }
});

test("7.25.3 ignores IPsec policy group comments on create and edit", async () => {
  Object.assign(version, { minor: 25, patch: 3 });
  const menu = "/ip/ipsec/policy/group";
  const properties = { comment: "lab" };
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { ...properties, name: "lab" },
    }),
  ).toContain("ignores IPsec");
  expect(
    await run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties }),
  ).toContain("ignores IPsec");
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { ...properties, name: "lab" },
    }),
  ).toContain("verified");
});
const isolationRule = "manage_switch_port_isolation_rule";
const vlanAdd = { action: "add", confirm: true, ports: "ether1,ether2", vlan_id: 22 };
const crsVlan = "ports vlan-id svl learn flood qos-group copy-from";
const oldVlan = "ports vlan-id switch independent-learning copy-from";
const crsIsolation =
  "ports type registration-status traffic-type protocol-type forwarding-type port-profile";
function switchArgs(op: string, fields: string) {
  return [`self ${op} cmd`, ...fields.split(" ").map((k) => `child ${k} arg`)].join("\n");
}

test("CRS VLAN creation verifies source, stable id, unordered membership and false settings", async () => {
  const args = {
    ...vlanAdd,
    copy_from: "*A",
    svl: false,
    learn: true,
    flood: false,
    qos_group: "none",
  };
  command.mockResolvedValueOnce(switchArgs("add", crsVlan)).mockResolvedValueOnce("0");
  expect(await run("manage_switch_vlan", args)).toContain("static");
  expect(command.mock.calls[1]?.[0]).toContain("where .id=*A and dynamic=no");
  command.mockClear();
  for (const out of [
    switchArgs("add", crsVlan),
    "1",
    "1",
    "*F",
    "1",
    "value=ether2;ether1",
    "22",
    "false",
    "true",
    "false",
    "none",
  ])
    command.mockResolvedValueOnce(out);
  expect(await run("manage_switch_vlan", args)).toContain("verified");
  expect(command.mock.calls[0]?.[0]).toContain("path=interface,ethernet,switch,vlan,add");
  expect(command.mock.calls[3]?.[0]).toContain(
    "add copy-from=*A ports=ether1,ether2 vlan-id=22 svl=no learn=yes flood=no qos-group=none",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain("get number=*F value-name=qos-group");
  for (const action of ["set", "remove"]) {
    command.mockClear();
    expect(await run("manage_switch_vlan", { ...args, action, id: "*B" })).toContain(
      "only valid for add",
    );
    expect(command).not.toHaveBeenCalled();
  }
});
test.each([0, 4095])("only the switch-specific VLAN table accepts %i", async (vlan_id) => {
  const a = { ...vlanAdd, vlan_id };
  for (const [fields, input] of [
    [crsVlan, a],
    [oldVlan, a],
    [`${oldVlan} svl`, a],
    [oldVlan, { ...vlanAdd, switch: "sw", svl: false }],
    [crsVlan, { ...vlanAdd, switch: "sw" }],
  ] as const) {
    command.mockClear().mockResolvedValueOnce(switchArgs("add", fields));
    expect(await run("manage_switch_vlan", input)).toMatch(/^Error:/);
    expect(command).toHaveBeenCalledOnce();
  }
  command.mockClear();
  for (const out of [
    switchArgs("add", oldVlan),
    "*F",
    "1",
    "sw",
    "value=ether1;ether2",
    String(vlan_id),
    "false",
  ])
    command.mockResolvedValueOnce(out);
  expect(
    await run("manage_switch_vlan", { ...a, switch: "sw", independent_learning: false }),
  ).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toContain(`vlan-id=${vlan_id} independent-learning=no`);
});
test("isolation rules preserve the explicit empty masks in the CRS DHCP example", async () => {
  const a = {
    action: "add",
    confirm: true,
    type: "dst",
    ports: "ether1",
    protocol_type: "dhcpv4",
    forwarding_type: "bridged",
    port_profile: 2,
    registration_status: "",
    traffic_type: "",
  };
  for (const mask of ["value=", "", "value=unicast"]) {
    command.mockReset();
    for (const out of [
      switchArgs("add", crsIsolation),
      "*A",
      "1",
      "value=ether1",
      "dst",
      "value=bridged",
      mask,
      "value=",
      "value=dhcpv4",
      "2",
    ])
      command.mockResolvedValueOnce(out);
    expect(await run(isolationRule, a)).toContain(
      mask === "value=" ? "presence verified" : "unverified",
    );
    expect(command.mock.calls[1]?.[0]).toContain(
      'traffic-type="" registration-status="" protocol-type=dhcpv4 port-profile=2',
    );
  }
});
test("isolation rule edits and removal refuse fixed ports, dynamic rows and incomplete inspection", async () => {
  const a = { confirm: true, id: "*A" };
  for (const action of ["set", "remove"]) {
    const args = action === "set" ? { ...a, action, port_profile: 1 } : { ...a, action };
    for (const result of [
      switchArgs("set", "forwarding-override"),
      switchArgs("add", crsIsolation),
      switchArgs("set", crsIsolation),
    ]) {
      command.mockReset().mockResolvedValueOnce(result).mockResolvedValueOnce("0");
      expect(await run(isolationRule, args)).toMatch(/^Error:/);
      expect(command.mock.calls.some(([c]) => c.includes("numbers="))).toBe(false);
    }
    command.mockReset();
    for (const out of [
      switchArgs("set", crsIsolation),
      "1",
      "1",
      "",
      action === "set" ? "1" : "0",
      "1",
    ])
      command.mockResolvedValueOnce(out);
    expect(await run(isolationRule, args)).toContain("verified");
    expect(command.mock.calls[3]?.[0]).toContain(`${action} numbers=*A`);
  }
});
test("CRS validation rejects duplicate members and unsupported flags before I/O", async () => {
  for (const field of [
    { ports: "ether1,ether1" },
    { ports: "ether1," },
    { protocol_type: "nd,nd" },
    { traffic_type: "any" },
    { port_profile: -1 },
    { mac_profile: "community3" },
  ])
    await expect(
      run(isolationRule, { confirm: true, action: "add", type: "src", ports: "ether2", ...field }),
    ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("switch field discovery routes fixed port overrides and CRS rules separately", async () => {
  const menu = "/interface/ethernet/switch/port-isolation";
  expect(cliToolForQuery(`${menu}/set forwarding-override=ether2`)).toBe(
    "update_switch_port_isolation",
  );
  expect(cliToolForQuery(`${menu}/set port-profile=2`)).toBe(isolationRule);
  for (const operation of ["add", "set"]) {
    const result = JSON.parse(
      z
        .string()
        .parse(await run("describe_routeros_fields", { menu, operation, field: "protocol-type" })),
    );
    expect(result[operation === "add" ? "add" : "edit"]).toMatchObject({
      tool: isolationRule,
      fixed_arguments: { action: operation },
    });
    expect(
      z.string().parse(
        await run("describe_routeros_fields", {
          menu: "/interface/ethernet/switch/vlan",
          operation,
          field: "qos-group",
        }),
      ),
    ).toContain("qos_group");
  }
});

test.each([
  [
    "manage_ldp_mapping",
    { action: "add", direction: "local", dst_address: "192.0.2.0/24", label: 101 },
    " and !dynamic",
  ],
  [
    "manage_ldp_mapping",
    {
      action: "add",
      direction: "remote",
      dst_address: "192.0.2.0/24",
      label: 102,
      nexthop: "192.0.2.1",
    },
    " and !dynamic",
  ],
  ["manage_ldp_neighbor", { action: "add", transport: "192.0.2.2" }, " and !dynamic"],
  ["add_gmp_entry", { groups: "239.1.1.1", interfaces: "ether1" }, ""],
  [
    "add_igmp_proxy_mfc",
    { group: "239.1.1.2", source: "192.0.2.1", upstream_interface: "ether1" },
    " and dynamic=no",
  ],
  ["add_media_share", { path: "lab", interface: "ether1" }, " and dynamic=no"],
] as const)(
  "%s checks a copy source with the same scope as the new row",
  async (tool, fields, filter) => {
    const args = { ...fields, confirm: true, copy_from: "*A" };
    const iface =
      tool === "add_gmp_entry"
        ? '{"*1":"ether1"}'
        : tool === "add_igmp_proxy_mfc"
          ? "1"
          : undefined;
    const offset = iface ? 1 : 0;
    if (iface) command.mockResolvedValueOnce(iface);
    command.mockResolvedValueOnce("0");
    expect(await run(tool, args)).toContain("missing");
    expect(command).toHaveBeenCalledTimes(offset + 1);
    expect(command.mock.calls[offset + 0]?.[0]).toContain(`count-only where .id=*A${filter}`);
    command.mockClear();
    if (iface) command.mockResolvedValueOnce(iface);
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    if (iface) command.mockResolvedValueOnce("1");
    if (tool === "manage_ldp_mapping")
      command.mockResolvedValueOnce(
        fields.direction === "local"
          ? "found\nv=192.0.2.0/24\nv=101"
          : "found\nv=192.0.2.0/24\nv=102\nv=192.0.2.1",
      );
    expect(await run(tool, args)).toContain("presence verified");
    expect(command.mock.calls[offset + 1]?.[0]).toContain("copy-from=*A");
    expect(command.mock.calls[offset + 2]?.[0]).toContain(`count-only where .id=*F${filter}`);
    if ("action" in fields) {
      command.mockClear();
      for (const action of ["set", "remove"])
        expect(await run(tool, { ...args, action, id: "*B" })).toContain("only valid for add");
      expect(command).not.toHaveBeenCalled();
    }
  },
);
test("generic add validates selectors and verifies the inserted position in each supported menu", async () => {
  const examples: Record<string, Record<string, string | number | boolean>> = {
    "/interface/mesh/port": { disabled: true, "copy-from": "*A", interface: "ether3" },
    "/routing/bgp/evpn": { name: "ev2", instance: "lab", disabled: true },
    "/interface/vxlan/vteps": { interface: "vx57", "remote-ip": "192.0.2.7" },
    "/disk/btrfs/transfer": { type: "send", file: "disk1/new.send" },
    "/routing/pimsm/igmp-interface-template": { instance: "lab", disabled: true },
    "/routing/filter/select-rule": { chain: "test", "do-take": 1 },
    "/routing/filter/community-list": { list: "lab", communities: "65000:1" },
    "/routing/filter/community-ext-list": { list: "lab", communities: "rt:65000:1" },
    "/routing/filter/community-large-list": { list: "lab", communities: "65000:1:2" },
    "/interface/lte": { master: "lte1", name: "lte-2", "apn-profile": "work", disabled: true },
    "/iot/mqtt/subscriptions": { broker: "lab", topic: "telemetry" },
    "/ip/reverse-proxy": { sni: "copy.example" },
    "/certificate/scep-server": { path: "/scep/copy" },
    "/certificate/scep-server/ra": {
      name: "ra2",
      "server-url": "https://ca.example.test",
      template: "client",
      "ra-path": "/scep/new",
      disabled: true,
    },
    "/iot/lora/servers": { name: "new", address: "server.test", protocol: "UDP" },
    "/system/console": { channel: 2, disabled: true },
    "/openflow": { name: "new-entry", "datapath-id": "2/02:00:00:00:00:02" },
    "/openflow/port": { "port-id": 2, interface: "ether2" },
    "/ip/nat-pmp/interfaces": { interface: "ether3", type: "internal", disabled: true },
    "/ip/upnp/interfaces": { interface: "ether3", type: "internal", disabled: true },
    "/interface/vpls": { name: "new-entry", peer: "192.0.2.7", "mac-address": "02:00:00:00:00:01" },
    "/routing/bgp/vpls": { name: "new-entry", disabled: true },
    "/interface/l2tp-ether": {
      name: "lab",
      "mac-address": "02:00:00:00:00:01",
      "connect-to": "192.0.2.1",
      "use-ipsec": true,
      disabled: true,
    },
    "/interface/ppp-client": { name: "lab", port: "serial0", disabled: true },
    "/interface/ppp-server": { name: "lab", port: "serial0", disabled: true },
    "/ip/media": { interface: "ether2", path: "lab", disabled: true },
    "/ip/hotspot": { interface: "br", name: "new-entry", disabled: true },
    "/ip/hotspot/ip-binding": { address: "192.0.2.10", disabled: true },
    "/cmr/layout/link": { comment: "new link" },
    "/cmr/device": { ids: `${"ab".repeat(32)}/${"bc".repeat(32)}` },
    "/cmr/alert": { name: "new-entry", disabled: true },
    "/routing/ospf/interface": { interface: "lo", disabled: true },
    "/cmr/wifi": { ssid: "lab", disabled: true },
    "/interface/wifi/network": { ssid: "lab", disabled: true },
    "/interface/wifi/configuration": { name: "new-entry", disabled: true },
    "/interface/wifi/provisioning": { action: "create-disabled", disabled: true },
    "/caps-man/interface": { name: "new-entry", "radio-mac": "02:00:00:00:00:01", disabled: true },
    "/caps-man/access-list": { "mac-address": "02:00:00:00:00:01", disabled: true },
    "/dude/ros/address": { device: "lab" },
    "/dude/ros/arp": { device: "lab" },
    "/dude/ros/lease": { device: "lab" },
    "/dude/ros/queue": { device: "lab", name: "new-entry" },
    "/dude/ros/route": { device: "lab" },
    "/system/ntp/client/servers": { address: "192.0.2.156" },
    "/interface/macsec": { name: "new-entry", interface: "ether3", disabled: true },
    "/ip/socksify": { name: "new-entry", port: 1052, disabled: true },
    "/system/keymat-provider": { name: "new-entry", type: "qkd", disabled: true },
    "/zerotier": { name: "new-entry", disabled: true },
  };
  for (const [field, total] of [
    ["copy-from", 139],
    ["place-before", 21],
  ] as const) {
    const menus = Object.entries(rowAddFields).filter(([, spec]) =>
      spec.values?.split(" ").includes(field),
    );
    expect(menus).toHaveLength(total);
    for (const [menu, spec] of menus) {
      command.mockReset();
      const names = spec.values!.split(" ");
      const patch =
        examples[menu] ??
        (field === "copy-from" && names.includes("name")
          ? { name: "new-entry" }
          : { disabled: true });
      const create = (id: string | number) =>
        run("add_routeros_item", {
          menu,
          confirm_menu: menu,
          properties: { ...patch, [field]: id },
          ipsec_secret: menu === "/interface/l2tp-ether" ? "fixture" : undefined,
          scep_challenge_password: menu === "/certificate/scep-server/ra" ? "fixture" : undefined,
        });
      const info = JSON.parse(
        z.string().parse(await run("describe_routeros_fields", { menu, operation: "add", field })),
      );
      expect(info.fields[0]).toMatchObject({ name: field, type: "string" });
      for (const value of ["3", 3, "*A;quit"]) expect(await create(value)).toMatch(/^Error:/);
      expect(command).not.toHaveBeenCalled();
      const uniqueCheck = [
        "/zerotier",
        "/cmr/alert",
        "/interface/vpls",
        "/interface/lte",
        "/ip/reverse-proxy",
        "/certificate/scep-server",
        "/certificate/scep-server/ra",
        "/system/console",
        "/openflow/port",
        "/ip/nat-pmp/interfaces",
        "/ip/upnp/interfaces",
        "/ip/firewall/layer7-protocol",
      ].includes(menu);
      const checks =
        menu === "/system/console"
          ? ["0", "found\nv=serial1\nv=0", "3"]
          : menu === "/interface/mesh/port"
            ? ["*3"]
            : menu === "/interface/vxlan/vteps"
              ? ["ipv4"]
              : menu === "/system/keymat-provider" || menu === "/routing/bgp/evpn"
                ? ["1"]
                : menu === "/iot/lora/servers" || menu === "/interface/macsec"
                  ? ["1", "0"]
                  : menu === "/interface/l2tp-ether"
                    ? ["0", "0"]
                    : uniqueCheck
                      ? ["0"]
                      : menu === "/ip/hotspot/profile"
                        ? ["true"]
                        : [];
      for (const check of checks) command.mockResolvedValueOnce(check);
      command.mockResolvedValueOnce("0");
      expect(await create("*A")).toContain("missing");
      expect(command).toHaveBeenCalledTimes(checks.length + 1);
      command.mockClear();
      const lookup = menu === "/disk/btrfs/subvolume" || menu === "/iot/mqtt/subscriptions";
      for (const check of checks) command.mockResolvedValueOnce(check);
      if (menu === "/disk/btrfs/transfer")
        command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
      command.mockResolvedValueOnce("1");
      if (menu === "/routing/igmp-proxy/mfc") command.mockResolvedValueOnce("1");
      if (lookup) command.mockResolvedValueOnce("0").mockResolvedValueOnce("*E");
      command
        .mockResolvedValueOnce("*F")
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(
          (menu === "/interface/wireless/channels" && field === "place-before") ||
            menu === "/interface/mesh/port" ||
            menu === "/mpls/traffic-eng/interface" ||
            menu === "/mpls/mangle" ||
            (menu.endsWith("-filter") && menu.startsWith("/mpls/"))
            ? "found\nv=true"
            : menu === "/system/console"
              ? "found\nv=2\nv=true"
              : menu === "/system/ntp/client/servers"
                ? "found\nv=192.0.2.156"
                : menu === "/ip/dns/forwarders" ||
                    menu === "/interface/mesh" ||
                    [
                      "/interface/wireless/channels",
                      "/interface/wireless/wds",
                      "/interface/wireless/nstreme-dual",
                      "/interface/wireless/interworking-profiles",
                    ].includes(menu) ||
                    menu === "/iot/lora/joineui" ||
                    menu === "/iot/lora/netid" ||
                    menu.startsWith("/mpls/traffic-eng/")
                  ? "found\nv=new-entry"
                  : ["/cmr/alert", "/ip/hotspot/user/profile", "/iot/mqtt/subscriptions"].includes(
                        menu,
                      )
                    ? "true"
                    : menu === "/disk/btrfs/transfer"
                      ? "done"
                      : menu === "/interface/lte" ||
                          menu === "/interface/vxlan/vteps" ||
                          menu === "/interface/vpls" ||
                          menu === "/interface/list" ||
                          menu === "/interface/list/member" ||
                          menu === "/ipv6/nd/proxy" ||
                          [
                            "/routing/bgp/instance",
                            "/routing/bgp/vpn",
                            "/routing/bgp/evpn",
                            "/routing/bgp/vpls",
                          ].includes(menu) ||
                          menu === "/routing/gmp" ||
                          menu === "/routing/igmp-proxy/mfc" ||
                          menu === "/routing/ospf/static-neighbor" ||
                          menu.startsWith("/routing/filter/community") ||
                          menu.startsWith("/interface/macsec") ||
                          menu === "/ip/socks/access" ||
                          menu === "/ip/reverse-proxy" ||
                          menu === "/ip/socksify" ||
                          menu === "/system/keymat-provider" ||
                          menu.startsWith("/openflow") ||
                          /^\/dude\/(device|device-type|probe|notification|service)$/.test(menu) ||
                          menu === "/ip/nat-pmp/interfaces" ||
                          menu === "/ip/upnp/interfaces" ||
                          menu.startsWith("/ip/kid-control") ||
                          menu === "/ip/packing" ||
                          menu === "/ip/media" ||
                          menu === "/ip/hotspot" ||
                          menu === "/ip/hotspot/ip-binding" ||
                          menu.startsWith("/ip/hotspot/walled-garden") ||
                          menu.startsWith("/ip/proxy/") ||
                          menu === "/ip/firewall/layer7-protocol" ||
                          menu === "/ip/ipsec/mode-config" ||
                          menu === "/ip/ipsec/policy/group" ||
                          menu === "/zerotier" ||
                          menu === "/iot/lora/servers" ||
                          menu === "/iot/modbus/security-rules" ||
                          menu === "/certificate/scep-server/ra"
                        ? "1"
                        : "*F\n*A",
        );
      if (
        (menu === "/routing/bgp/evpn" ||
          menu.startsWith("/ip/proxy/") ||
          menu.startsWith("/routing/filter/community") ||
          menu === "/interface/wireless/channels" ||
          menu.startsWith("/mpls/ldp/") ||
          menu === "/ip/socks/access" ||
          menu === "/ip/hotspot/ip-binding" ||
          menu.startsWith("/ip/hotspot/walled-garden")) &&
        field === "place-before"
      )
        command.mockResolvedValueOnce("*F\n*A");
      const result = await create("*A");
      expect(
        command.mock.calls.find(([cmd]) => cmd.startsWith(":put [") && cmd.includes(" add "))?.[0],
      ).toContain(` ${field}=*A`);
      expect(result).toContain(field === "copy-from" ? "verified *F" : "was applied");
    }
  }
});

test.each([
  ["/ip/reverse-proxy", { sni: "lab.invalid" }, "sni=lab.invalid"],
  ["/certificate/scep-server", { path: "/scep/lab" }, "path=/scep/lab"],
  [
    "/system/console",
    { channel: 2 },
    "port=[/system console get number=*A value-name=port] and channel=2",
  ],
  [
    "/system/console",
    { port: "serial1" },
    "port=serial1 and channel=[/system console get number=*A value-name=channel]",
  ],
] as const)(
  "copying %s refuses occupied or unconfirmed destinations",
  async (menu, fields, expected) => {
    const create = (props: Record<string, unknown>) =>
      run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { "copy-from": "*A", ...props },
      });
    expect(await create({})).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    for (const count of ["1", "2", ""]) {
      command.mockReset().mockResolvedValueOnce(count);
      expect(await create(fields)).toMatch(/^Error/);
      expect(command).toHaveBeenCalledOnce();
      expect(command.mock.calls[0]?.[0]).toContain(expected);
    }
  },
);

test("7.26rc4 only creates read-only snapshots with a supplied or inherited parent", async () => {
  Object.assign(version, { raw: "7.26rc4" });
  try {
    const menu = "/disk/btrfs/subvolume";
    const create = (properties: Record<string, unknown>) =>
      run("add_routeros_item", { menu, confirm_menu: menu, properties });
    for (const properties of [{ name: "new" }, { parent: "old" }, { "read-only": true }])
      expect(
        await run("edit_routeros_item", {
          menu,
          id: "*6",
          confirm_target: `${menu} *6`,
          properties,
        }),
      ).toContain("cannot change");
    expect(await create({ fs: "data", name: "sub", "read-only": true })).toContain("parent");
    expect(command).not.toHaveBeenCalled();
    const snapshot = { "copy-from": "*6", name: "new", "read-only": true };
    command.mockResolvedValueOnce("0");
    expect(await create(snapshot)).toContain("parent");
    expect(command.mock.calls[0]?.[0]).toBe(
      "/disk btrfs subvolume print count-only where .id=*6 and snapshot=yes",
    );
    for (const result of ["1", "1", "0", "*B", "*C", "1"]) command.mockResolvedValueOnce(result);
    expect(await create(snapshot)).toContain("verified *C");
  } finally {
    Reflect.deleteProperty(version, "raw");
  }
});

test("Btrfs verifies a unique path in the source filesystem when the temporary ID changes", async () => {
  const menu = "/disk/btrfs/subvolume";
  const create = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  const props = { "copy-from": "*6", name: "snapshots/child" };
  const find =
    "/disk btrfs subvolume find where fs=[/disk btrfs subvolume get number=*6 value-name=fs] and fullname=snapshots/child";
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce("*D")
    .mockResolvedValueOnce("1");
  expect(await create(props)).toContain("verified *D");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/disk btrfs subvolume print count-only where .id=*6",
    `:put [:len [${find}]]`,
    ":put [/disk btrfs subvolume add name=snapshots/child copy-from=*6]",
    `:put [${find}]`,
    "/disk btrfs subvolume print count-only where .id=*D",
  ]);
  command.mockReset().mockResolvedValue("1");
  expect(await create(props)).toContain("No row added");
  expect(command).toHaveBeenCalledTimes(2);
  for (const lookup of ["", "*D;*E", "invalid"]) {
    command
      .mockReset()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*C")
      .mockResolvedValueOnce(lookup);
    expect(await create(props)).toContain("unconfirmed");
    expect(command).toHaveBeenCalledTimes(4);
  }
});

test("The Dude field descriptions distinguish advertised and effective settings", async () => {
  const hint = async (menu: string, field: string) =>
    JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, field, operation: "add" })),
    ).fields[0].input_hint;
  expect(await hint("/dude/device", "comment")).toContain("ignore comments");
  expect(await hint("/dude/agent", "name")).toContain("agent creation");
  expect(
    await run("add_routeros_item", {
      menu: "/dude/probe",
      confirm_menu: "/dude/probe",
      properties: { name: " " },
    }),
  ).toContain("nonempty name");
  expect(command).not.toHaveBeenCalled();
});
test("7.26rc4 also rejects unimplemented Dude agents and discarded comments", async () => {
  Object.assign(version, { raw: "7.26rc4" });
  try {
    const create = (menu: string, properties: Record<string, string>) =>
      run("add_routeros_item", { menu, confirm_menu: menu, properties });
    expect(await create("/dude/agent", { name: "lab" })).toContain("does not implement");
    for (const key of ["device", "device-type", "probe", "notification", "service"]) {
      const menu = `/dude/${key}`,
        properties = { name: "lab", comment: "ignored" };
      expect(await create(menu, properties)).toContain("ignores comments");
      expect(
        await run("edit_routeros_item", {
          menu,
          id: "*6",
          confirm_target: `${menu} *6`,
          properties,
        }),
      ).toContain("ignores comments");
    }
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1").mockResolvedValueOnce("0");
    expect(await create("/dude/device", { name: "lab" })).toContain("unconfirmed");
  } finally {
    Reflect.deleteProperty(version, "raw");
  }
});

test("7.25.3 guards failed or silently discarded Btrfs and Dude operations before writing", async () => {
  Object.assign(version, { minor: 25, patch: 3 });
  const menu = "/disk/btrfs/subvolume";
  const create = (m: string, properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu: m, confirm_menu: m, properties });
  const edit = (m: string, properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu: m, id: "*6", confirm_target: `${m} *6`, properties });
  expect(await create(menu, { fs: "data" })).toContain("name");
  expect(await create(menu, { name: "sub" })).toContain("fs");
  expect(await create(menu, { name: "sub", fs: "data", "read-only": true })).toContain("parent");
  for (const props of [{ name: "new" }, { parent: "old" }, { "read-only": true }])
    expect(await edit(menu, props)).toContain("cannot change");
  expect(await create("/dude/agent", { name: "lab" })).toContain("does not implement");
  for (const key of ["device", "device-type", "notification", "probe", "service"]) {
    expect(await create(`/dude/${key}`, { name: "lab", comment: "text" })).toContain(
      "ignores comments",
    );
    expect(await edit(`/dude/${key}`, { comment: "text" })).toContain("ignores comments");
  }
  expect(await create("/dude/ros/address", { "copy-from": "*1" })).toContain("managed device");
  expect(await create("/cmr/device", { "copy-from": "*1" })).toContain("identities");
  expect(command).not.toHaveBeenCalled();
});
test("SCEP checks the path prefix for both add and edit", async () => {
  const menu = "/certificate/scep-server";
  const properties = { path: "/scep" };
  expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toContain(
    "path",
  );
  expect(
    await run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties }),
  ).toContain("path");
  expect(command).not.toHaveBeenCalled();
});

test("proxy action data is only applied to redirects and URL appends, including inherited actions", async () => {
  const menu = "/ip/proxy/access";
  const data = { "action-data": "https://lab.invalid/blocked" };
  const create = (props: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties: { ...data, ...props } });
  for (const props of [{ action: "allow" }, { action: "deny" }, {}])
    expect(await create(props)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  expect(await create({ "copy-from": "*A" })).toContain("existing redirect");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: data,
    }),
  ).toContain("existing redirect");
  const check =
    "/ip proxy access print count-only where .id=*A and (action=redirect or action=url-append)";
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([check, check]);
  command
    .mockReset()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1");
  expect(await create({ "copy-from": "*A" })).toContain("verified *F");
  expect(command.mock.calls[2]?.[0]).toContain(
    "action-data=https://lab.invalid/blocked copy-from=*A",
  );
});

test("7.17.2 rejects ignored routing filter placement before adding a row", async () => {
  Object.assign(version, { minor: 17, patch: 2 });
  try {
    expect(
      await run("add_routing_filter_num_list", { list: "lab", range: "0", place_before: "*F" }),
    ).toContain("ignores place-before");
    for (const type of ["community", "community-ext", "community-large"]) {
      const menu = `/routing/filter/${type}-list`;
      expect(
        await run("add_routeros_item", {
          menu,
          confirm_menu: menu,
          properties: { list: "lab", regexp: "abc", "place-before": "*F" },
        }),
      ).toContain("ignores place-before");
    }
    expect(command).not.toHaveBeenCalled();
  } finally {
    Object.assign(version, { minor: 26, patch: 0 });
  }
});

test("number lists verify one stable ID and preserve the full unsigned range", async () => {
  for (const range of ["0010", "-1", "20-10", "1,2", "18446744073709551616"]) {
    await expect(run("add_routing_filter_num_list", { list: "lab", range })).rejects.toThrow();
  }
  await expect(run("remove_routing_filter_num_list", { entry_id: "*A,*B" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(
    await run("add_routing_filter_num_list", {
      list: "lab",
      range: "0-0xffffffffffffffff",
      disabled: true,
    }),
  ).toContain("verified *F");
  expect(command.mock.calls[0]?.[0]).toContain(
    "add list=lab range=0-18446744073709551615 disabled=yes",
  );
  expect(command.mock.lastCall?.[0]).toContain('[:tostr $"range"]="0-18446744073709551615"');
  command.mockResolvedValueOnce("*A\n*F").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("remove_routing_filter_num_list", { entry_id: "1" })).toContain("unconfirmed");
  expect(command.mock.calls.at(-2)?.[0]).toBe("/routing filter num-list remove numbers=*F");
  expect(command.mock.lastCall?.[0]).toContain("count-only where .id=*F");
});

test.each([
  [
    "community-list",
    "no-export,local-as,1:02",
    "no-export,no-export-subconfed,1:2",
    "no-export;no-export-subconfed;1:2",
  ],
  ["community-large-list", "4294967295:42:0", "4294967295:42:0", "4294967295:42:0"],
  [
    "community-ext-list",
    "rt:65000:3,soo:192.0.2.1:12,18446744073709551615,0x8000000000000000",
    "rt:65000:3,soo:192.0.2.1:12,-1,-9223372036854775808",
    "rt:65000:3;soo:192.0.2.1:12;18446744073709551615;9223372036854775808",
  ],
])(
  "%s checks the stored values and rejects an unconfirmed replacement",
  async (type, communities, wire, stored) => {
    const menu = `/routing/filter/${type}`;
    command.mockResolvedValueOnce("*B").mockResolvedValueOnce("1").mockResolvedValueOnce("0");
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { list: "lab", communities, disabled: true },
      }),
    ).toContain("unconfirmed");
    expect(command.mock.calls[0]?.[0]).toContain(`communities=${wire}`);
    expect(command.mock.lastCall?.[0]).toContain(`[:tostr $"communities"]="${stored}"`);
    expect(command.mock.lastCall?.[0]).toContain('[:tostr $"regexp"]=""');
  },
);

test.each([
  ["community-list", { list: "lab" }],
  ["community-list", { list: "lab", communities: "65536:1" }],
  ["community-list", { list: "lab", communities: "no-export", regexp: "abc" }],
  ["community-large-list", { list: "lab", communities: "1:2:4294967296" }],
  ["community-ext-list", { list: "lab", communities: "rt:192.0.2.1:65536" }],
  ["community-ext-list", { list: "lab", communities: "18446744073709551616" }],
  ["community-ext-list", { list: "lab", communities: 9007199254740992 }],
])("rejects ambiguous or lossy %s writes before creation", async (type, properties) => {
  const menu = `/routing/filter/${type}`;
  expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toMatch(
    /^Error:/,
  );
  expect(command).not.toHaveBeenCalled();
});

test("clearing a community matcher protects the other mode and checks both after writing", async () => {
  const menu = "/routing/filter/community-list",
    id = "*A";
  const clear = () =>
    run("edit_routeros_item", { menu, id, confirm_target: `${menu} ${id}`, unset: ["regexp"] });
  command.mockResolvedValueOnce("0");
  expect(await clear()).toContain("other matcher");
  expect(command.mock.lastCall?.[0]).toContain('[:tostr $"communities"]=""');
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await clear()).toContain("verified");
  expect(command.mock.calls.at(-2)?.[0]).toContain('set numbers=*A communities=""');
  expect(command.mock.lastCall?.[0]).toContain('[:tostr $"regexp"]=""');
});

test("insert warns on ignored order and never repeats a write after unverifiable placement", async () => {
  const menu = "/routing/filter/community-list";
  const add = () =>
    run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { "copy-from": "*A", "place-before": "*A" },
    });
  Object.assign(version, { minor: 25, patch: 3 });
  expect(await add()).toContain("ignores place-before");
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  for (const [order, message] of [
    ["*A\n*B", "NOT applied"],
    ["bad id", "Order unconfirmed"],
  ] as const) {
    command
      .mockReset()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*B")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(order);
    expect(await add()).toContain(message);
    expect(command.mock.calls.filter(([cmd]) => cmd.includes(" add "))).toHaveLength(1);
  }
  Reflect.deleteProperty(version, "patch");
});
test.each([
  ["/system/package/update", "channel", "stable"],
  ["/system/package/update", "mode", "https"],
  ["/system/package/update", "check-certificate", "yes"],
  ["/system/package/update", "ip-version", "ipv6"],
  ["/system/package/update", "vrf", "mgmt"],
  ["/ip/cloud/back-to-home-file/settings", "prefer-relay-code", "EUR1"],
])("previews and verifies %s reset %s", async (menu, field, value) => {
  const tool = "reset_routeros_properties";
  const request = { menu, properties: { [field]: value } };
  const relay = field === "prefer-relay-code";
  const fields = relay ? [field] : ["channel", "mode", "check-certificate", "ip-version", "vrf"];
  const inspect = ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
  const before = relay
    ? "prefer-relay-code: EUR2\r\nrelay-rtts: 50ms"
    : "mode: https\r\ncheck-certificate: yes\r\nchannel: long-term";
  if (field === "vrf") command.mockResolvedValueOnce("1");
  command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(before);
  const preview = JSON.parse(z.string().parse(await run(tool, request)));
  expect(preview.command).toContain(`${field}=${value}`);
  if (!relay) {
    expect(preview.command).toContain("mode=https");
    expect(preview.command).toContain("check-certificate=yes");
  }
  const confirm = () => run(tool, { ...request, confirm_target: preview.confirm_target });
  for (const ok of [false, true]) {
    const after = relay
      ? "prefer-relay-code: EUR1"
      : "mode: https \r\ncheck-certificate: yes\r\nchannel: stable\r\nip-version: ipv6\r\nvrf: mgmt";
    command.mockClear();
    if (field === "vrf") command.mockResolvedValueOnce("1");
    command
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce(before.replace("50ms", "15ms"))
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(ok ? after : "status: unknown");
    expect(await confirm()).toContain(ok ? "verified" : "unconfirmed");
    expect(command.mock.calls[field === "vrf" ? 3 : 2]?.[0]).toBe(preview.command);
  }
});
test("identity uses the same byte limit for set and reset and preserves spaces", async () => {
  const menu = "/system/identity";
  for (const name of ["", "x".repeat(65), "آ".repeat(33)]) {
    await expect(run("set_system_identity", { name })).rejects.toThrow(z.ZodError);
    expect(await run("reset_routeros_properties", { menu, properties: { name } })).toMatch(
      /^Error:/,
    );
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(await run("set_system_identity", { name: "آ".repeat(32) })).toContain("Verified");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("false");
  expect(await run("set_system_identity", { name: " Lab name " })).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain('" Lab name "');
});
test("notes distinguish explicit clearing, visibility-only updates and multiline text", async () => {
  const note = 'hello\n"$banner"';
  for (const [args, text] of [
    [{ note: "" }, 'note=""'],
    [{ show_at_login: false }, "show-at-login=no"],
    [{ note }, 'note="hello\\n\\"\\$banner\\""'],
  ] as const) {
    command.mockResolvedValueOnce("").mockResolvedValueOnce("true");
    const result = await run("set_note", args);
    expect(result).toContain("verified");
    expect(result).not.toContain("hello");
    const write = command.mock.calls.at(-2)?.[0];
    expect(write).toBe(`/system note set ${text}`);
    expect(command.mock.calls.at(-1)?.[0]).not.toContain("\n");
  }
  command.mockResolvedValueOnce("").mockRejectedValueOnce(new Error("lost"));
  expect(await run("set_note", { note: "" })).toContain("unconfirmed");
});
test("old clients reject unsupported console settings before changing supported fields", async () => {
  const set = (menu: string, properties: Record<string, unknown>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  version.minor = 17;
  version.patch = 2;
  expect(
    await set("/console/settings", { "log-script-errors": false, "sanitize-names": true }),
  ).toContain("7.17.2");
  expect(
    await set("/system/package/update", { channel: "stable", "ip-version": "auto" }),
  ).toContain("7.17.2");
  version.major = 6;
  try {
    expect(await run("set_note", { note: "example", show_at_cli_login: true })).toContain(
      "RouterOS 6",
    );
    expect(await set("/console/settings", { "sanitize-names": false })).toContain("RouterOS 6");
    expect(command).not.toHaveBeenCalled();
  } finally {
    version.major = 7;
  }
});
test("package resets pin HTTPS and certificate checks even when the caller omits them", async () => {
  const menu = "/system/package/update";
  const reset = (properties = {}) => run("reset_routeros_properties", { menu, properties });
  version.minor = 25;
  for (const invalid of [{ mode: "http" }, { "check-certificate": "no" }, { vrf: "other" }])
    expect(await reset(invalid)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  const inspect = "self reset cmd\nchild mode arg";
  command.mockResolvedValueOnce(inspect);
  expect(await reset()).toContain("Cannot verify");
  command
    .mockResolvedValueOnce(`${inspect}\nchild check-certificate arg`)
    .mockResolvedValueOnce("mode: https");
  expect(JSON.parse(z.string().parse(await reset())).command).toBe(
    "/system package update reset mode=https check-certificate=yes",
  );
});

test("package update VRF is gated before any channel changes", async () => {
  const menu = "/system/package/update";
  const set = () =>
    run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { channel: "stable", vrf: "mgmt" },
    });
  version.minor = 25;
  expect(await set()).toContain("7.26");
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  command.mockResolvedValueOnce("0");
  expect(await set()).toContain("exact VRF");
  expect(command.mock.calls[0]?.[0]).toBe("/ip vrf print count-only where name=mgmt");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(await set()).toContain("accepted");
  expect(command.mock.calls[2]?.[0]).toBe("/system package update set channel=stable vrf=mgmt");
});

test.each([
  ["/ip dns static add name=example.org type=NS", "add_dns_static"],
  ["/ip/firewall/filter/add chain=forward", "create_filter_rule"],
  ["/ip cloud print", "get_ip_cloud"],
  ["/ipv6/firewall/filter/set numbers=*A", "update_ipv6_filter_rule"],
  ["/routing ospf instance add name=lab", "add_ospf_instance"],
  ["/interface wireless add master-interface=wlan1", "create_wireless_interface"],
  ["/disk set usb1 mount-read-only=yes", "set_disk"],
])("routes %s to the dedicated operation", (query, name) => {
  expect(cliToolForQuery(query)).toBe(name);
});
test("source edits use the confirmed adlist handler and keep normal field edits separate", () => {
  expect(cliToolForQuery("/ip/dns/adlist/set numbers=*A file=lists/test.txt")).toBe(
    "configure_routeros_list_source",
  );
  expect(cliToolForQuery("/ip dns adlist set numbers=*A url=https://example.org/list")).toBe(
    "configure_routeros_list_source",
  );
  expect(cliToolForQuery("/ip/dns/adlist/set comment=abc")).toBe("edit_routeros_item");
  expect(bindings("/ip/dns/adlist/set", [])).toContainEqual(
    expect.objectContaining({
      tool: "configure_routeros_list_source",
      fields: ["numbers", "file", "url", "comment"],
    }),
  );
});
test.each([
  ["/interface/bridge", 26, "last-member-interval", "last-member-query-interval", "5s"],
  ["/interface/bridge", 24, "last-member-query-interval", "last-member-interval", "5s"],
  ["/interface/vrrp", 26, "group-master", "group-authority", "self"],
  ["/interface/vrrp", 10, "group-master", "group-authority", "self"],
  ["/interface/vrrp", 9, "group-authority", "group-master", "self"],
] as const)(
  "%s on 7.%s reads the stored column for %s and preserves public keys",
  async (menu, minor, alias, stored, value) => {
    version.minor = minor;
    command.mockResolvedValueOnce(`value=${value}`);
    const read = async (args: Record<string, unknown>) =>
      JSON.parse(z.string().parse(await run("read_routeros_table", { menu, ...args })));
    expect((await read({ id: "*A", value_name: alias })).values).toEqual({ [alias]: value });
    expect(command.mock.calls[0]?.[0]).toContain(`value-name=${stored}`);
    const page = JSON.stringify({
      total: 1,
      rows: [{ ".id": "*A", [stored]: value, comment: "private" }],
    });
    command.mockResolvedValueOnce(page).mockResolvedValueOnce(page);
    const one = await read({
      fields: [alias],
      filters: [{ field: alias, value }],
      ...(minor >= 24 ? { order_by: `name,-${alias}`, order_scope: "table" } : {}),
    });
    expect(one.rows).toEqual([{ ".id": "*A", [alias]: value }]);
    const query = command.mock.calls[1]![0];
    if (minor >= 24) expect(query).toContain(`order-by=name,-${stored}`);
    expect(query).toContain(
      menu === "/interface/vrrp"
        ? `where ([:tostr $"${stored}"]="${value}")`
        : `([:totime $"${stored}"]=[:totime "${value}"])`,
    );
    expect(query).not.toContain(alias);
    expect((await read({ fields: [stored, alias] })).rows).toEqual([
      { ".id": "*A", [alias]: value, [stored]: value },
    ]);
    if (minor < 17) return;
    command.mockResolvedValueOnce(JSON.stringify({ total: 1, groups: [{ value, count: 1 }] }));
    expect((await read({ group_by: alias, count_only: true })).group_by).toBe(alias);
    expect(command.mock.calls.at(-1)?.[0]).toContain(`group-by=${stored}`);
  },
);
test.each(["create_bridge", "update_bridge", "create_vrrp_interface", "update_vrrp_interface"])(
  "%s accepts one spelling per option",
  async (name) => {
    const bridge = name.endsWith("bridge");
    const base = { name: "lab", interface: "ether1" };
    const alias = bridge ? { last_member_interval: "5s" } : { group_master: "self" };
    const current = bridge ? { last_member_query_interval: "5s" } : { group_authority: "self" };
    expect(await run(name, { ...base, ...alias, ...current })).toContain("legacy alias");
    expect(command).not.toHaveBeenCalled();
    await run(name, { ...base, ...alias });
    expect(command.mock.calls[bridge ? 0 : 1]?.[0]).toContain(
      bridge ? "last-member-interval=5s" : "group-master=self",
    );
    if (bridge) {
      version.minor = 24;
      command.mockClear();
      await run(name, { ...base, ...current });
      expect(command.mock.calls[0]?.[0]).toContain("last-member-interval=5s");
    }
  },
);

test.each([
  [
    "create_dhcp_network",
    { network: "192.0.2.0/24", gateway: ["192.0.2.1", "192.0.2.2"] },
    "/ip dhcp-server network add address=192.0.2.0/24 gateway=192.0.2.1,192.0.2.2",
  ],
  [
    "create_dhcp_pool",
    { name: "p", ranges: "192.0.2.10-192.0.2.20" },
    "/ip pool add name=p ranges=192.0.2.10-192.0.2.20",
  ],
  [
    "create_ip_pool",
    { name: "p", ranges: "192.0.2.10-192.0.2.20" },
    "/ip pool add name=p ranges=192.0.2.10-192.0.2.20",
  ],
  [
    "create_ipv6_pool",
    { name: "p", prefix: "2001:db8::/48", prefix_length: 64 },
    "/ipv6 pool add name=p prefix=2001:db8::/48 prefix-length=64",
  ],
  ["add_ipv6_nd_prefix", { prefix: "2001:db8::/64" }, "/ipv6 nd prefix add prefix=2001:db8::/64"],
  ["add_routing_table", { name: "lab" }, "/routing table add name=lab"],
  [
    "add_routing_table",
    { name: "lab", fib: false, disabled: false },
    "/routing table add name=lab !fib disabled=no",
  ],
  ["add_routing_id", { name: "lab" }, "/routing id add name=lab"],
] as const)(
  "%s verifies copy source IDs and preserves omitted settings %j",
  async (name, args, commandText) => {
    await expect(run(name, { ...args, copy_from: "1" })).rejects.toThrow();
    command.mockResolvedValueOnce("0");
    expect(await run(name, { ...args, copy_from: "*A" })).toContain("missing");
    expect(command).toHaveBeenCalledOnce();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    if (["add_ipv6_nd_prefix", "add_routing_table", "add_routing_id"].includes(name))
      command.mockResolvedValueOnce("1");
    if (name === "create_ipv6_pool") command.mockResolvedValueOnce("*F name=p");
    expect(await run(name, { ...args, copy_from: "*A" })).toContain("verified *F");
    expect(command.mock.calls[2]?.[0]).toBe(`:put [${commandText} copy-from=*A]`);
  },
);
test("DHCP subnet creation requires an aligned prefix and reads back the new ID", async () => {
  const network = "192.0.2.0/255.255.255.0";
  for (const args of [
    { network: "192.0.2.1/24" },
    { network: "192.0.2.0" },
    { network: "192.0.2.0/255.0.255.0" },
    { network, dns_servers: ["host"] },
    { network, next_server: "::1" },
  ]) {
    await expect(run("create_dhcp_network", args)).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("");
  expect(await run("create_dhcp_network", { network })).toContain("read-back unverified");
  expect(command.mock.calls[1]?.[0]).toBe(
    '/ip dhcp-server network print detail where .id=*F and address="192.0.2.0/24"',
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*C").mockResolvedValueOnce("1");
  expect(
    await run("create_dhcp_network", {
      network,
      copy_from: "*A",
      gateway: [],
      dns_servers: [],
      ntp_servers: [],
      dhcp_option: [],
      dns_none: false,
    }),
  ).toContain("verified");
  expect(command.mock.calls[3]?.[0]).toBe(
    ':put [/ip dhcp-server network add address=192.0.2.0/24 gateway="" dns-server="" ntp-server="" dhcp-option="" dns-none=no copy-from=*A]',
  );
  await run("list_dhcp_networks", { network, gateway: "192.0.2.1" });
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    'where address="192.0.2.0/24" and gateway=192.0.2.1',
  );
  expect(
    printSelection(`/ip dhcp-server network print detail where address=${network}`)?.tool,
  ).toBe("list_dhcp_networks");
});

test.each([
  ["/ip/dhcp-client/option", "hostname", 12],
  ["/ip/dhcp-client/option", "client-id", 61],
  ["/ip/dhcp-client/option", "vendor-class-id", 60],
  ["/ip/dhcp-server/option", "vendor-specific", 43],
  ["/ip/dhcp-server/matcher", "vendor-specific", 43],
  ["/ipv6/dhcp-client/option", "0xAA", 170],
  ["/ipv6/dhcp-server/option", "0XFFFF", 65535],
  ["/ipv6/dhcp-relay/option", "1.5k", 1500],
] as const)("%s normalizes %s for writes, filters and discovery", async (menu, value, code) => {
  const field = JSON.parse(
    z
      .string()
      .parse(await run("describe_routeros_fields", { menu, operation: "set", field: "code" })),
  ).fields[0];
  expect(JSON.stringify(field)).toContain(menu.startsWith("/ipv6") ? "65535" : "254");
  const edit = (v: string | number) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { code: v },
    });
  for (const invalid of ["host", "23.7", 0, menu.startsWith("/ipv6") ? 65536 : 255]) {
    expect(await edit(invalid)).toContain("Error: code");
    expect(await run("read_routeros_table", { menu, where: `code=${invalid}` })).toContain(
      "Error:",
    );
  }
  expect(command).not.toHaveBeenCalled();
  expect(await edit(value)).toContain("Edit accepted");
  expect(command.mock.calls.some(([s]) => s.includes(`code=${code}`))).toBe(true);
  command.mockClear();
  await run("read_routeros_table", { menu, where: `code=${value}`, count_only: true });
  expect(command.mock.calls[0]?.[0]).toContain(`code="${code}"`);
});

test.each([
  ["/ip/dhcp-server/option", "name code"],
  ["/ip/dhcp-client/option", "name code"],
  ["/ipv6/dhcp-server/option", "name code"],
  ["/ipv6/dhcp-client/option", "name code"],
  ["/ipv6/dhcp-relay/option", "name code"],
  ["/ip/dhcp-server/option/sets", "name options"],
  ["/ipv6/dhcp-server/option/sets", "name options"],
  ["/ip/dhcp-server/matcher", "name server code value matching-type disabled"],
])("DHCP reset discovery and preview enforce the same fields for %s", async (menu, keys) => {
  const tool = "reset_routeros_properties",
    required = keys.split(" ");
  const info = JSON.parse(z.string().parse(await run(tool, { menu })));
  const fields = JSON.parse(
    z.string().parse(await run("describe_routeros_fields", { menu, operation: "reset" })),
  );
  expect(info.required).toEqual(required);
  expect(fields.reset).toMatchObject({ required, warning: info.warning });
  for (const missing of required) {
    const properties = Object.fromEntries(
      required.filter((k) => k !== missing).map((k) => [k, k === "disabled" ? true : "sample"]),
    );
    expect(await run(tool, { menu, id: "*A", properties })).toContain(`Supply ${missing}`);
  }
  expect(command).not.toHaveBeenCalled();
});

test.each(["1", "0"])(
  "DHCP reset verifies the normalized code, original value and omitted false flag (%s)",
  async (count) => {
    const tool = "reset_routeros_properties";
    const input = {
      menu: "/ip/dhcp-server/option",
      id: "*A",
      properties: { name: "lab", code: "vendor-specific", value: "0x0F", force: false },
    };
    const inspect = [
      "self reset cmd",
      ...["numbers", "code", "name", "value", "force"].map((k) => `child ${k} arg`),
    ].join("\n");
    const state = "0 name=lab code=10";
    for (let i = 0; i < 2; i++)
      command
        .mockResolvedValueOnce(inspect)
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(state);
    const plan = JSON.parse(z.string().parse(await run(tool, input)));
    expect(plan.command).toContain("code=43");
    command
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(state)
      .mockResolvedValueOnce(count);
    const result = await run(tool, { ...input, confirm_target: plan.confirm_target });
    expect(result).toContain(count === "1" ? "DHCP fields verified" : "DHCP reset unconfirmed");
    const check = command.mock.calls.at(-1)?.[0];
    expect(check).toContain("where .id=*A");
    expect(check).toContain("code=43");
    expect(check).toContain('[:tostr $"value"]="0x0F"');
    expect(check).toContain("and !force");
  },
);

test("older DHCP definitions reject missing comment and reset commands before writing", async () => {
  const menu = "/ip/dhcp-server/option/sets",
    id = "*A";
  version.minor = 17;
  version.patch = 2;
  expect(
    await run("edit_routeros_item", {
      menu,
      id,
      confirm_target: `${menu} ${id}`,
      properties: { comment: "bad" },
    }),
  ).toContain("lacks comment");
  expect(await run("read_routeros_table", { menu, fields: ["comment"] })).toContain("comment");
  expect(
    await run("reset_routeros_properties", {
      menu,
      id,
      properties: { name: "x", options: "", comment: "bad" },
    }),
  ).toContain("lacks comment");
  version.major = 6;
  try {
    expect(
      await run("reset_routeros_properties", { menu, id, properties: { name: "x", options: "" } }),
    ).toContain("has no reset");
    expect(await run("add_ipv6_dhcp_option", { name: "x", code: 23, comment: "bad" })).toContain(
      "no DHCPv6 option comment",
    );
    expect(
      await run("read_routeros_table", {
        menu: "/ip/dhcp-client/option",
        filters: [{ field: "comment", value: "bad" }],
      }),
    ).toContain("comment");
  } finally {
    version.major = 7;
  }
  expect(command).not.toHaveBeenCalled();
});
test("matcher writes reject empty or malformed hex, abbreviations and shadowed keywords", async () => {
  const menu = "/ip/dhcp-server/matcher";
  const edit = (properties: Record<string, string>) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  for (const value of ["", "0x", "0x1", "0x0g", "0x0001'text'"])
    expect(await edit({ value })).toContain("whole hexadecimal bytes");
  expect(await edit({ code: "vendor-class-id" })).toContain("Error: code");
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { name: "lab", code: 60 },
    }),
  ).toContain("Supply server");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  expect(await edit({ server: "br" })).toContain("unambiguous");
  expect(command.mock.calls[0]?.[0]).toBe(":put [/ip dhcp-server find where name=br]");
  expect(await edit({ "option-set": "none" })).toContain("unambiguous");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/ip dhcp-server option sets print count-only where name=none",
  );
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("*A").mockResolvedValueOnce("*B");
  expect(
    await edit({
      server: "branch",
      "option-set": "*A",
      "address-pool": "staff",
      value: "0x4c4142",
    }),
  ).toContain("Edit accepted");
  expect(
    command.mock.calls.some(([s]) =>
      s.includes("server=*F option-set=*A address-pool=*B value=0x4c4142"),
    ),
  ).toBe(true);
});

test("matcher default references and absent relay option menus use the target dialect", async () => {
  const menu = "/ip/dhcp-server/matcher";
  version.minor = 17;
  version.patch = 2;
  const relay = "/ipv6/dhcp-relay/option";
  expect(
    await run("add_routeros_item", {
      menu: relay,
      confirm_menu: relay,
      properties: { name: "test", code: 79 },
    }),
  ).toContain("no DHCPv6 relay option");
  expect(await run("read_routeros_table", { menu: relay, fields: ["name"] })).toContain(
    "no DHCPv6 relay option",
  );
  expect(await run("read_routeros_table", { menu, where: "matching-type=sub" })).toContain(
    "Error:",
  );
  expect(command).not.toHaveBeenCalled();
  await run("read_routeros_table", {
    menu,
    where: "server=all and option-set!=none and address-pool=static-only",
    count_only: true,
  });
  const request = command.mock.calls[0]?.[0];
  expect(request).toContain('[:tostr $"server"]=""');
  expect(request).toContain('[:tostr $"option-set"]!=""');
  expect(request).toContain('[:tostr $"address-pool"]="static-only"');
});

test("DHCPv6 options distinguish inherited and cleared values and verify the returned ID on v6", async () => {
  const tool = "add_ipv6_dhcp_option",
    name = "test";
  expect(await run(tool, { name })).toContain("code or copy_from");
  await expect(run(tool, { name, code: "1.2" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await run(tool, { name, copy_from: "*A", value: "" })).toContain("verified *F");
  expect(command.mock.calls[1]?.[0]).toContain('name=test value="" copy-from=*A');
  command.mockClear();
  try {
    version.major = 6;
    command.mockResolvedValueOnce("*D").mockResolvedValueOnce("*D name=test code=65535");
    expect(await run(tool, { name, code: "0xffff" })).toContain("success");
    expect(command.mock.calls[0]?.[0]).toBe(
      ":put [/ipv6 dhcp-server option add name=test code=65535]",
    );
    expect(command.mock.calls[1]?.[0]).toContain(
      'as-value where .id=*D and name="test" and code=65535',
    );
  } finally {
    version.major = 7;
  }
});

test("DHCPv6 option listing treats punctuation literally and deletion pins one ID", async () => {
  await run("list_ipv6_dhcp_options", { name_filter: "lab." });
  expect(command.mock.calls[0]?.[0]).toContain('[:find $"name" "lab."]');
  command.mockClear();
  const remove = () => run("remove_ipv6_dhcp_option", { name: "lab" });
  command.mockResolvedValueOnce("*A;*B");
  expect(await remove()).toContain("not uniquely identified");
  expect(command).toHaveBeenCalledOnce();
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await remove()).toContain("unconfirmed");
  expect(command.mock.calls[2]?.[0]).toBe("/ipv6 dhcp-server option remove numbers=*A");
  expect(command.mock.calls[3]?.[0]).toBe("/ipv6 dhcp-server option print count-only where .id=*A");
});
test.each(["/ip/dhcp-server/option/sets", "/ipv6/dhcp-server/option/sets"])(
  "resolve ordered options for %s",
  async (menu) => {
    const add = (properties: Record<string, string>) =>
      run("add_routeros_item", { menu, confirm_menu: menu, properties });
    expect(await add({ name: "lab" })).toContain("Supply options");
    expect(await add({ name: "lab", options: "red,,blue" })).toContain("Cannot resolve");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("*F|red\nend\n*F|red\nend");
    expect(await add({ name: "lab", options: "red,*F" })).toContain("Cannot resolve");
    command
      .mockResolvedValueOnce("*F|red\nend\n*2|blue\nend")
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("1");
    await add({ name: "lab", options: "*f,blue" });
    expect(command.mock.calls[2]?.[0]).toContain("name=lab options=*F,*2");
  },
);

test("reject ambiguous DHCPv6 options and preserve the option set when clearing a shadowed none", async () => {
  const create = (dhcp_option: string[]) =>
    run("create_ipv6_dhcp_server", {
      name: "lab",
      interface: "bridge",
      prefix_pool: "static-only",
      dhcp_option,
    });
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*1|shared\n*2|shared\nend");
  expect(await create(["shared"])).toContain("Cannot resolve");
  expect(command.mock.calls[1]?.[0]).toContain("/ipv6 dhcp-server option sets find");
  command.mockResolvedValueOnce("*1|none\nend");
  expect(
    await run("update_dhcp_lease", {
      id: "*A",
      server: "all",
      confirm: true,
      unset: ["dhcp_option_set"],
    }),
  ).toContain("Cannot resolve");
  expect(command).toHaveBeenCalledTimes(3);
});

test("lease option clears use the explicit empty list and the unshadowed sentinel", async () => {
  command.mockResolvedValueOnce("end");
  await run("update_dhcp_lease", {
    id: "*A",
    server: "all",
    confirm: true,
    unset: ["dhcp_option", "dhcp_option_set"],
  });
  const set = command.mock.calls.find(([cmd]) => cmd.startsWith("/ip dhcp-server lease set"))?.[0];
  expect(set).toContain('dhcp-option=""');
  expect(set).toContain("dhcp-option-set=none");
});

test("DHCP option filters preserve order and compare complete names", async () => {
  await run("read_routeros_table", {
    menu: "/ip/dhcp-server/network",
    count_only: true,
    filters: [
      { field: "dhcp-option", value: "red,blue" },
      { field: "dhcp-option", operator: "contains", value: "blue" },
      { field: "dhcp-option-set", value: "none" },
    ],
  });
  const filter = command.mock.calls[0]?.[0];
  expect(filter).toContain('[:tostr [:toarray $"dhcp-option"]]="red;blue"');
  expect(filter).toContain('[:find [:toarray $"dhcp-option"] "blue"]');
  expect(filter).toContain('[:tostr $"dhcp-option-set"]=""');
});

test("DHCP network filters preserve order and compare complete IP addresses", async () => {
  const menu = "/ip/dhcp-server/network";
  await run("read_routeros_table", {
    menu,
    count_only: true,
    filters: [
      { field: "gateway", value: "192.0.2.1,192.0.2.2" },
      { field: "dns-server", operator: "contains", value: "192.0.2.2" },
      { field: "address", value: "192.0.2.0/255.255.255.0" },
    ],
  });
  const filter = command.mock.calls[0]?.[0];
  expect(filter).toContain('[:tostr [:toarray $"gateway"]]="192.0.2.1;192.0.2.2"');
  expect(filter).toContain('[:find (";" . [:tostr [:toarray $"dns-server"]] . ";") ";192.0.2.2;"]');
  expect(filter).toContain('address="192.0.2.0/24"');
  expect(
    await run("read_routeros_table", {
      menu,
      filters: [{ field: "gateway", operator: "contains", value: "192.0.2.1;192.0.2.2" }],
    }),
  ).toContain("Error:");
  expect(command).toHaveBeenCalledOnce();
});

test("old DHCP network, matcher, lease and option menus reject unavailable fields before writing", async () => {
  const menu = "/ip/dhcp-server/network",
    network = "192.0.2.0/24";
  version.minor = 25;
  expect(await run("create_dhcp_network", { network, cmr_none: false })).toContain("cmr-none");
  version.minor = 17;
  version.patch = 2;
  expect(await run("create_dhcp_network", { network, ntp_none: false })).toContain("ntp-none");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { "ntp-none": true },
    }),
  ).toContain("ntp-none");
  expect(
    await run("read_routeros_table", {
      menu: "/ip/dhcp-server/lease",
      fields: ["reconfigure-status"],
    }),
  ).toContain("reconfigure-status");
  try {
    version.major = 6;
    expect(
      await run("read_routeros_table", { menu: "/ip/dhcp-server/matcher", fields: ["name"] }),
    ).toContain("RouterOS 6");
    expect(
      await run("read_routeros_table", { menu: "/ip/dhcp-server/option", fields: ["force"] }),
    ).toContain("force");
    expect(
      await run("update_dhcp_lease", {
        id: "*A",
        confirm: true,
        server: "all",
        unset: ["parent_queue"],
      }),
    ).toContain("parent-queue");
    expect(command).not.toHaveBeenCalled();
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      unset: ["next-server"],
    });
    expect(command.mock.calls.some(([s]) => s.includes("next-server=0.0.0.0"))).toBe(true);
  } finally {
    version.major = 7;
  }
});
test("ND requires an interface for a fresh prefix, DHCP allows no gateway and FIB defaults to enabled", async () => {
  expect(await run("add_ipv6_nd_prefix", { prefix: "2001:db8::/64" })).toContain("interface");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1");
  expect(await run("add_ipv6_nd_prefix", { interface: "lab", disabled: true })).toContain(
    "verified",
  );
  expect(command.mock.calls[1]?.[0]).toBe(":put [/ipv6 nd prefix add interface=lab disabled=yes]");
  command.mockClear();
  await run("create_dhcp_network", { network: "192.0.2.0/24" });
  expect(command.mock.calls[0]?.[0]).toBe(
    ":put [/ip dhcp-server network add address=192.0.2.0/24]",
  );
  command.mockClear();
  await run("add_routing_table", { name: "lab" });
  expect(command.mock.calls[0]?.[0]).toBe(":put [/routing table add name=lab fib]");
});
test.each([
  ["ip", "add_address_list_entry", "192.0.2.1"],
  ["ipv6", "add_ipv6_address_list_entry", "2001:db8::1"],
])(
  "%s address lists preserve dynamic copies, disabled overrides and read back the new ID",
  async (family, tool, address) => {
    const path = `/${family} firewall address-list`;
    const args = { list: "lab", address, copy_from: "*A", disabled: false };
    command
      .mockResolvedValueOnce("true")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce(`Flags: D - DYNAMIC\r\n*F D list=lab address=${address}`);
    expect(await run(tool, args)).toContain("added successfully");
    expect(command.mock.calls.map(([c]) => c)).toEqual([
      `:put [${path} get number=*A value-name=dynamic]`,
      `:put [${path} add list=lab address=${address} dynamic=yes disabled=no copy-from=*A]`,
      `${path} print detail show-ids where .id=*F`,
    ]);
    command.mockResolvedValueOnce("");
    expect(await run(tool, args)).toContain("Source unavailable");
    expect(command).toHaveBeenCalledTimes(4);
    command.mockResolvedValueOnce("*1").mockResolvedValueOnce(`*11 list=lab address=${address}`);
    expect(await run(tool, { address, list: "lab", dynamic: true })).toContain("unconfirmed");
  },
);

test.each([
  ["ip", "add_address_list_entry", "192.0.2.1"],
  ["ipv6", "add_ipv6_address_list_entry", "2001:db8::1"],
])(
  "%s address lists require explicit timer removal before persistence",
  async (family, tool, address) => {
    const menu = `/${family}/firewall/address-list`;
    const args = { list: "lab", address };
    expect(await run(tool, { ...args, dynamic: true, disabled: true })).toMatch(/^Error:/);
    expect(await run(tool, { ...args, dynamic: false, timeout: "10m" })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("true");
    expect(await run(tool, { ...args, copy_from: "*A", dynamic: false })).toContain("timeout=0s");
    const target = { menu, id: "*A", confirm_target: `${menu} *A` };
    expect(
      await run("edit_routeros_item", { ...target, properties: { dynamic: false } }),
    ).toContain("timeout=0s");
    expect(command.mock.calls.some(([cmd]) => / add | set /.test(cmd))).toBe(false);
    await run("edit_routeros_item", { ...target, properties: { dynamic: false, timeout: "0s" } });
    expect(
      command.mock.calls.some(([cmd]) => cmd.endsWith(" set numbers=*A dynamic=no timeout=0s")),
    ).toBe(true);
  },
);

test.each([
  ["ip", "add_address_list_entry", "192.0.2.10-192.0.2.60", "2001:db8::1"],
  ["ipv6", "add_ipv6_address_list_entry", "2001:db8::1/64", "192.0.2.2"],
])(
  "%s rejects malformed addresses and accidental permanent entries before writing",
  async (family, tool, address, other) => {
    const menu = `/${family}/firewall/address-list`;
    const list = "lab";
    for (const fields of [
      { address: other },
      { address: "192.0.2.10-254" },
      { address: "192.0.2.10-192.0.2.1" },
      { address: "2001:db8::1-2001:db8::2" },
      { address: "192.0.2.1/33" },
      { timeout: "999ms" },
      { timeout: "0.5s" },
      { timeout: "35w3d13h13m57s" },
    ]) {
      const properties = { address, list, disabled: false, ...fields };
      expect(await run(tool, properties)).toMatch(/^Error:/);
      expect(
        await run("edit_routeros_item", {
          menu,
          id: "*A",
          confirm_target: `${menu} *A`,
          properties,
        }),
      ).toMatch(/^Error:/);
      expect(await run("reset_routeros_properties", { menu, id: "*A", properties })).toMatch(
        /^Error:/,
      );
    }
    expect(command).not.toHaveBeenCalled();
    for (const duration of ["", "0", "500000000", "3810000000000"]) {
      command.mockReset().mockResolvedValueOnce(duration);
      if (duration === "3810000000000")
        command.mockResolvedValueOnce("*F").mockResolvedValueOnce("*F list=lab");
      const result = await run(tool, { address, list, timeout: "1:3.5" });
      expect(command.mock.calls[0]?.[0]).toBe(':put [:tonsec [:totime "1:3.5" ]]');
      if (duration === "3810000000000") expect(result).toContain("added successfully");
      else {
        expect(result).toContain("timeout=0s");
        expect(command).toHaveBeenCalledTimes(1);
      }
    }
    for (const timeout of ["1", "1:00", "1:3:4", "1d00:01:00", "35w3d13h13m56s", "1000ms", "0m"]) {
      command.mockClear().mockResolvedValueOnce("*F").mockResolvedValueOnce("*F list=lab");
      expect(
        await run(tool, { address: timeout === "1" ? address : "host.example", list, timeout }),
      ).toContain("added successfully");
      expect(command.mock.calls[0]?.[0]).toContain(`timeout=${timeout}`);
    }
  },
);
test.each([
  ["ip", "192.0.2.44"],
  ["ipv6", "2001:db8::24"],
])(
  "%s address-list resets bind one static target and verify resulting lifetime mode",
  async (family, address) => {
    const menu = `/${family}/firewall/address-list`,
      tool = "reset_routeros_properties";
    const request = { menu, id: "*A" };
    const inspect = `self reset cmd\n${["numbers", "address", "comment", "list", "disabled", "dynamic", "timeout"].map((k) => `child ${k} arg`).join("\n")}`;
    for (const properties of [
      { list: "lab", disabled: true },
      { address, disabled: true },
      { address, list: "lab" },
      { address, list: "lab", disabled: true, timeout: "1m" },
    ])
      expect(await run(tool, { ...request, properties })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    const base = { address, list: "lab", comment: "lab", disabled: true };
    command.mockResolvedValueOnce(inspect).mockResolvedValueOnce("0");
    expect(await run(tool, { ...request, properties: base })).toContain("static");
    for (const fields of [
      { dynamic: false, timeout: "0s" },
      { dynamic: true, disabled: false },
      { timeout: "10m", disabled: false },
    ]) {
      const input = { ...request, properties: { ...base, ...fields } };
      const before = () =>
        command
          .mockClear()
          .mockResolvedValueOnce(inspect)
          .mockResolvedValueOnce("1")
          .mockResolvedValueOnce("*A X list=old");
      before();
      const plan = JSON.parse(z.string().parse(await run(tool, input)));
      expect(command.mock.calls[1]?.[0]).toContain("where .id=*A and !dynamic");
      for (const [k, v] of Object.entries(input.properties))
        expect(plan.command).toContain(`${k}=${v === true ? "yes" : v === false ? "no" : v}`);
      for (const ok of [true, false]) {
        before()
          .mockResolvedValueOnce("")
          .mockResolvedValueOnce(ok ? "1" : "0");
        expect(await run(tool, { ...input, confirm_target: plan.confirm_target })).toContain(
          ok ? "verified" : "unconfirmed",
        );
        expect(command.mock.calls[3]?.[0]).toBe(plan.command);
        const check = command.mock.calls[4]?.[0];
        expect(check).toContain(`where .id=*A and list=lab and address=${address}`);
        expect(check).toContain(
          fields.timeout === "10m"
            ? "dynamic=yes and timeout>0s"
            : fields.dynamic
              ? "dynamic=yes and !timeout"
              : "dynamic=no and !timeout",
        );
      }
    }
  },
);
test("DHCPv6 bindings require a 32-bit IAID or an existing source and distinguish addresses from delegated prefixes", async () => {
  const duid = "0x00030001020000000001";
  const add = (args: Record<string, unknown>) => run("add_ipv6_dhcp_binding", { duid, ...args });
  expect(await add({})).toContain("IAID");
  for (const iaid of [-1, 0x100000000, "4294967296", "0x100000000", "1.2", ""])
    await expect(add({ iaid })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const iaid of [0, 4294967295, "0x1", "4294967295"]) {
    command
      .mockClear()
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("*F X address=2001:db8::1/128");
    expect(await add({ iaid, address: "2001:db8::1" })).toContain("*F X");
    expect(command.mock.calls[0]?.[0]).toContain(`ia-type=na duid=${duid} iaid=${iaid}`);
    expect(command.mock.calls[1]?.[0]).toBe(
      "/ipv6 dhcp-server binding print detail show-ids where .id=*F",
    );
  }
  command
    .mockClear()
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("*D")
    .mockResolvedValueOnce("*D X address=2001:db8::/64");
  await add({ copy_from: "*B", prefix: "2001:db8::/64", disabled: false });
  expect(command.mock.calls[1]?.[0]).toContain(`ia-type=pd duid=${duid} disabled=no copy-from=*B`);
});

test("DHCPv6 binding removal resolves one row and never repeats a DUID lookup inside the write", async () => {
  const remove = (binding_id: string) => run("remove_ipv6_dhcp_binding", { binding_id });
  const duid = "0x00030001020000000001";
  command.mockResolvedValueOnce("*B;*C").mockResolvedValueOnce("*C").mockResolvedValueOnce("");
  expect(await remove(duid)).toContain("exactly one");
  expect(command).toHaveBeenCalledTimes(1);
  expect(await remove("*C")).toContain("removed successfully");
  expect(command.mock.calls[2]?.[0]).toBe("/ipv6 dhcp-server binding remove numbers=*C");
  await run("list_ipv6_dhcp_bindings", {});
  expect(command.mock.calls[3]?.[0]).toContain("print detail show-ids");
});

test.each([
  [
    "add_ip_dhcp_relay",
    { dhcp_server: "192.0.2.1", interface: "lan" },
    "/ip dhcp-relay add interface=lan",
  ],
  [
    "add_ipv6_dhcp_relay",
    { name: "relay", dhcp_server: "2001:db8::1", interface: "lan" },
    "/ipv6 dhcp-relay add name=relay",
  ],
  [
    "add_ipv6_dhcp_option",
    { name: "test", code: 65535 },
    "/ipv6 dhcp-server option add name=test code=65535",
  ],
] as const)(
  "%s can copy with a stable ID and omitted optional values",
  async (tool, args, expected) => {
    const relay = tool !== "add_ipv6_dhcp_option";
    if (relay) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    if (relay) command.mockResolvedValueOnce("1");
    expect(await run(tool, { ...args, copy_from: "*A" })).toContain("verified *F");
    expect(command.mock.calls[relay ? 2 : 1]?.[0]).toContain(expected);
    expect(command.mock.calls[relay ? 2 : 1]?.[0]).toContain(" copy-from=*A]");
    expect(command.mock.calls[relay ? 2 : 1]?.[0]).not.toMatch(/disabled=|value=/);
  },
);

test("IPv4 add and update reject ignored network overrides and check a /32 peer", async () => {
  const data = { address: "192.0.2.9/24", network: "198.51.100.1" };
  expect(await run("add_ip_address", { ...data, interface: "lab" })).toContain("calculated");
  expect(await run("update_ip_address", { ...data, address_id: "*A" })).toContain("calculated");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*A address=192.0.2.9/32 network=198.51.100.1");
  expect(
    await run("update_ip_address", { ...data, address: "192.0.2.9/32", address_id: "*A" }),
  ).toContain("successfully");
  expect(command.mock.lastCall?.[0]).toContain("and network=198.51.100.1");
});

test("New non-/64 IPv6 assignments disable advertisements by default", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*1")
    .mockResolvedValueOnce("*1 address=2001:db8::10/96");
  expect(
    await run("add_ipv6_address", {
      interface: "lab",
      address: "2001:db8::10/96",
      allow_overlap: true,
    }),
  ).toContain("2001:db8::10/96");
  expect(command.mock.calls[1]?.[0]).toContain("advertise=no");
});

test("IPv6 checks the native /64 default, validates explicit settings and accepts pool-only assignments", async () => {
  const add = (opts: Record<string, unknown>) =>
    run("add_ipv6_address", { interface: "lab", ...opts });
  expect(await add({})).toContain("pool");
  expect(await add({ address: "2001:db8::1/72", advertise: true })).toContain("/64");
  expect(await add({ address: "2001:db8::1/80", eui_64: true })).toContain("EUI-64");
  expect(await add({ address: "2001:db8::1/64", auto_link_local: false })).toContain("link-local");
  await expect(
    run("add_dot1x_client", { interface: "lab", eap_methods: "eap-tls" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0 address=2001:db8::2/128 interface=test");
  expect(await add({ address: "2001:db8::1" })).toContain("overlap");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("Flags: X - DISABLED\n*A XG address=::/64 from-pool=p");
  expect(await add({ from_pool: "p", disabled: true })).toContain("*A XG");
  expect(command.mock.calls[2]?.[0]).toBe(
    ":put [/ipv6 address add interface=lab from-pool=p disabled=yes]",
  );
});

test.each([
  ["ip", "192.0.2.1/24"],
  ["ipv6", "2001:db8::1/64"],
])(
  "%s address copies retain overlap checks and ambiguous selectors cannot remove multiple rows",
  async (family, address) => {
    const args = { address, interface: "lab", copy_from: "*A", disabled: false };
    command.mockResolvedValueOnce(`0 address=${address} interface=x`);
    expect(await run(`add_${family}_address`, args)).toContain("overlap");
    command
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1");
    expect(await run(`add_${family}_address`, args)).toContain("verified *F");
    expect(command.mock.calls[4]?.[0]).toContain("disabled=no copy-from=*A]");
    command.mockClear().mockResolvedValueOnce("*1;*2");
    expect(await run(`remove_${family}_address`, { address_id: address })).toContain("ambiguous");
    expect(command).toHaveBeenCalledTimes(1);
  },
);

test.each([
  ["create_mpls_ldp_instance", { lsr_id: "192.0.2.1", transport_addresses: "192.0.2.1" }, "afi"],
  ["add_mpls_ldp_interface", { interface: "lan" }, "accept-dynamic-neighbors"],
  ["add_igmp_proxy_interface", { interface: "lan" }, "upstream"],
  ["add_ospf_instance", { name: "ospf" }, "version"],
  ["add_ospf_area_range", { area: "lab", prefix: "10.0.0.0/8" }, "advertise"],
  ["add_pimsm_instance", { name: "pim" }, "afi"],
  ["add_rpki_session", { address: "192.0.2.1", group: "lab" }, "port"],
] as const)(
  "%s preserves inherited defaults and sends explicit disabled=no",
  async (tool, args, key) => {
    if (tool === "add_ospf_area_range") command.mockResolvedValueOnce("1");
    if (tool === "add_mpls_ldp_interface") command.mockResolvedValueOnce('{"*4":"lan"}');
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    if (tool === "add_mpls_ldp_interface") command.mockResolvedValueOnce("found\nv=lan\nv=false");
    expect(await run(tool, { ...args, copy_from: "*A", disabled: false })).toContain("verified *F");
    const write = command.mock.calls.find(([cmd]) => cmd.includes(" add "))?.[0];
    expect(write).not.toContain(` ${key}=`);
    expect(write).toContain("disabled=no copy-from=*A]");
  },
);

test.each([
  ["create_vxlan_tunnel", { name: "vx", vni: 42 }, "port"],
  ["create_macvlan_interface", { name: "mac", interface: "ether1" }, "mode"],
  ["create_bonding_interface", { name: "bond", slaves: "ether1" }, "mode"],
  ["create_lte_apn_profile", { name: "apn", apn: "example.test" }, "use-peer-dns"],
  ["add_bridge_vlan", { bridge: "br", vlan_ids: "200,202-204" }, "tagged"],
] as const)("%s copies without default overrides", async (tool, input, key) => {
  if (tool === "add_bridge_vlan" || tool === "create_macvlan_interface")
    command.mockResolvedValueOnce("1");
  if (tool === "create_bonding_interface")
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*1"); // Free MLAG ID and exact slave.
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  if (tool === "create_bonding_interface") command.mockResolvedValueOnce("found\nv=ether1");
  expect(await run(tool, { ...input, copy_from: "*A" })).toContain("verified *F");
  const write = command.mock.calls.find(([cmd]) => cmd.includes(" add "))?.[0];
  expect(write).toContain("copy-from=*A]");
  for (const field of [key, "disabled", "add-default-route"])
    expect(write).not.toContain(` ${field}=`);
});
test("VXLAN checks the multicast pair and underlay family before creating a tunnel", async () => {
  const name = "vx1",
    group = "239.10.1.1";
  for (const options of [
    { group },
    { interface: "ether1" },
    { group, interface: "ether1", vtep_vrf: "blue" },
    { local_address: "2001:db8::1", vteps_ip_version: "ipv4" },
  ])
    expect(await run("create_vxlan_tunnel", { name, vni: 101, ...options })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  await expect(
    run("create_vxlan_tunnel", { name, vni: 101, group: "192.0.2.1", interface: "ether1" }),
  ).rejects.toThrow();
  for (const ttl of [0, "auto", 255]) {
    await run("update_vxlan_tunnel", { name, vtep_vrf: "main", ttl });
    expect(command.mock.calls.at(-2)?.[0]).toContain(`vtep-vrf=main ttl=${ttl}`);
  }
  version.minor = 17;
  version.patch = 2;
  expect(await run("update_vxlan_tunnel", { name, ttl: 1 })).toContain("7.18");
  await run("create_vxlan_tunnel", { name, vni: 101, vtep_vrf: "main" });
  expect(command.mock.calls.at(-2)?.[0]).toContain(" vrf=main");
});

test("VXLAN reset infers IPv6, keeping the name only as a guard on 7.17.2", async () => {
  version.minor = 17;
  version.patch = 2;
  command
    .mockResolvedValueOnce(
      "self  reset  cmd\nchild  numbers  arg\nchild  name  arg\nchild  local-address  arg\nchild  vteps-ip-version  arg\nchild  vrf  arg\nchild  disabled  arg",
    )
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A name=vx1");
  const menu = "/interface/vxlan";
  const plan = JSON.parse(
    z.string().parse(
      await run("reset_routeros_properties", {
        menu,
        id: "*A",
        properties: {
          name: "vx1",
          "local-address": "2001:db8::1",
          "vtep-vrf": "main",
          disabled: true,
        },
      }),
    ),
  );
  expect(plan.command).toContain("vteps-ip-version=ipv6");
  expect(plan.command).toContain(" vrf=main");
  expect(plan.command).not.toContain(" name=");
  expect(command.mock.calls[1]?.[0]).toContain("and name=vx1");
  command.mockResolvedValueOnce("value=main");
  expect(await run("read_routeros_table", { menu, id: "*A", value_name: "vtep-vrf" })).toContain(
    "main",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain("value-name=vrf");
});

test.each(["/ip/route", "/ipv6/route", "/routing/route"])(
  "%s keeps route flag values distinct from text and missing flags",
  async (menu) => {
    version.minor = 17;
    version.patch = 2;
    for (const [field, operator, value, expected] of [
      ["disabled", "=", "yes", "disabled=yes"],
      ["static", "!=", "false", "static!=no"],
      ["active", "=", "no", "active=no"],
      ["connect", "=", "true", "connect=yes"],
      ["comment", "=", "yes", 'comment="yes"'],
      ["disabled", "~", "yes", 'disabled~"yes"'],
    ] as const) {
      await run("read_routeros_table", {
        menu,
        count_only: true,
        filters: [{ field, operator, value }],
      });
      expect(command.mock.lastCall?.[0]).toContain(`print count-only where ${expected}`);
    }
    await run("read_routeros_table", { menu, count_only: true, where: "!active and disabled=yes" });
    expect(command.mock.lastCall?.[0]).toContain("!active and disabled=yes");
  },
);

test("IPv6 prefixes keep their width in projected inventory and exact filters", async () => {
  version.minor = 17;
  version.patch = 2;
  const full = "2001:0DB8:0000:0000:0000:0000:0000:0027/128";
  command.mockResolvedValue('{"total":0,"rows":[]}');
  for (const [menu, field] of [
    ["/ipv6/route", "dst-address"],
    ["/routing/route", "dst-address"],
    ["/ipv6/pool", "prefix"],
    ["/ipv6/pool/used", "prefix"],
    ["/ipv6/nd/prefix", "prefix"],
  ] as const) {
    await run("read_routeros_table", {
      menu,
      fields: [field],
      filters: [{ field, value: full, operator: "!=" }],
    });
    const query = command.mock.calls.at(-1)?.[0];
    expect(query).toContain(`${field}!="2001:db8::27/128"`);
    expect(query).toContain('[:typeof ($selected->$field)]="ip6-prefix"');
    expect(query).toContain(":set ($selected->$field) [:tostr ($selected->$field)]");
    if (menu === "/ipv6/pool/used") {
      expect(query).toContain("/ipv6 pool used get number=$ref");
      expect(query).toContain("Row ID changed");
    }
  }
  for (const name of ["list_ipv6_pools", "list_ipv6_pool_used", "list_ipv6_nd_prefixes"]) {
    await run(name, { exact_prefix: full });
    expect(command.mock.lastCall?.[0]).toContain('prefix="2001:db8::27/128"');
  }
  await run("list_ipv6_routes", { dst_filter: "0DB8:0000" });
  expect(command.mock.lastCall?.[0]).toContain('dst-address~"0DB8:0000"');
});

test.each([6, 7])(
  "RouterOS %i matches the stored host form and keeps explicit route comments",
  async (major) => {
    version.major = major;
    try {
      for (const [menu, tool, host, canonical, width] of [
        ["/ip/route", "list_routes", "192.0.2.27", "192.0.2.27", 32],
        ["/ipv6/route", "list_ipv6_routes", "2001:0DB8:0000::27", "2001:db8::27", 128],
      ] as const) {
        const expected = `dst-address="${canonical}${major === 6 ? `/${width}` : ""}"`;
        await run(tool, { exact_dst: host });
        expect(command.mock.lastCall?.[0]).toContain(expected);
        if (width === 128) {
          await run("get_ipv6_route", { route_id: host });
          expect(command.mock.lastCall?.[0]).toContain(expected);
        }
        await run("read_routeros_table", {
          menu,
          fields: ["comment", "dst-address"],
          filters: [{ field: "dst-address", value: host }],
        });
        expect(command.mock.lastCall?.[0]).toContain(expected);
        expect(command.mock.lastCall?.[0]).toContain('"comment"');
      }
      if (major === 6) {
        await run("read_routeros_table", { menu: "/ipv6/pool/used", fields: ["pool", "prefix"] });
        expect(command.mock.lastCall?.[0]).toContain("/ipv6 pool used get number=$ref");
      }
    } finally {
      version.major = 7;
    }
  },
);

test("static IPv6 route confirmation binds the original text and compares the canonical prefix", async () => {
  const tool = "change_static_route",
    args = { action: "set", route_id: "*A", dst_address: "2001:0DB8:0000::27/128", comment: "lab" };
  const confirm_target = z
    .string()
    .parse(await run(tool, args))
    .split("confirm_target: ")[1];
  expect(confirm_target).toContain(args.dst_address);
  command.mockResolvedValueOnce("changed").mockResolvedValueOnce("1");
  expect(await run(tool, { ...args, confirm_target })).toContain("verified");
  for (const [text] of command.mock.calls)
    expect(text).toContain(".id=*A and static=yes and dst-address=2001:db8::27/128");
});

test("VPLS receipts distinguish row verification from the advertised local preference", async () => {
  const menu = "/routing/bgp/vpls";
  const properties = { "site-id": 1, "local-pref": 0 };
  const id = "*A";
  command.mockResolvedValueOnce(id).mockResolvedValueOnce("1");
  const added = await run("add_routeros_item", { menu, properties, confirm_menu: menu });
  expect(added).toContain("verified *A");
  expect(added).toContain("local-pref is unverified");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("edit_routeros_item", {
      menu,
      id,
      properties: { "local-pref": 225 },
      confirm_target: `${menu} ${id}`,
    }),
  ).toContain("advertised 100");
  expect(command.mock.calls.at(-2)?.[0]).toContain("local-pref=225");
  command
    .mockResolvedValueOnce('[{".id":"*A","site-id":1}]')
    .mockResolvedValueOnce(
      "self reset cmd\nchild numbers arg\nchild site-id arg\nchild local-pref arg",
    )
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0 name=lab site-id=1");
  expect(await run("reset_routeros_properties", { menu, id, properties })).toContain(
    "local-pref is unverified",
  );
});

test("VPLS peers and numeric route destinations use display text on the selected page", async () => {
  command.mockResolvedValue('{"total":0,"rows":[]}');
  for (const [menu, field, value] of [
    ["/routing/route", "dst-address", "65011:561"],
    ["/routing/bgp/vpls", "current-peers", "pref=100"],
  ]) {
    await run("read_routeros_table", {
      menu,
      fields: [field],
      filters: [{ field, value, operator: field === "current-peers" ? "~" : "=" }],
    });
    const query = command.mock.calls.at(-1)?.[0];
    expect(query).toContain(`number=$".id" value-name=${field} as-string]`);
    expect(query).toContain(`number=($item->".id") value-name=${field} as-string]`);
    if (field === "dst-address")
      expect(query).toContain('[:typeof ($selected->"dst-address")]="time"');
  }
});

test("routing table filters accept legacy and modern AFI names without rewriting regexes", async () => {
  const menu = "/routing/route";
  command.mockResolvedValue('{"total":0,"rows":[]}');
  for (const [minor, input, spelling] of [
    [26, "ip4", "ip"],
    [25, "ip6", "ipv6"],
    [17, "ip", "ip4"],
    [17, "ipv6", "ip6"],
  ] as const) {
    version.minor = minor;
    version.patch = 2;
    await run("read_routeros_table", { menu, fields: ["afi"], where: `afi=${input}` });
    expect(command.mock.calls.at(-1)?.[0]).toContain(`afi="${spelling}"`);
  }
  await run("read_routeros_table", { menu, fields: ["afi"], where: 'afi~"ip"' });
  expect(command.mock.calls.at(-1)?.[0]).toContain('afi~"ip"');
  expect(await run("read_routeros_table", { menu, fields: ["bgp.session"] })).toContain("lacks");
});

test("BGP advertisements keep the peer and preference when dst loses the original AS pair", async () => {
  const menu = "/routing/bgp/advertisements";
  for (const where of ['dst="65011:561"', 'dst!="65011:561"'])
    expect(await run("read_routeros_table", { menu, where })).toContain("list_bgp_advertisements");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(
    JSON.stringify({
      total: 1,
      rows: [{ peer: "lab", dst: "1977-06-02 04:21:00", "local-pref": 100 }],
    }),
  );
  const result = JSON.parse(
    (await run("read_routeros_table", { menu, fields: ["peer", "dst", "local-pref"] })) as string,
  );
  expect(result.rows).toEqual([{ peer: "lab", dst: null, "local-pref": 100 }]);
  expect(result.warning).toContain("list_bgp_advertisements");
});

test("BGP VPLS validates both signaling formats, AS widths and exact names", async () => {
  const menu = "/routing/bgp/vpls";
  const add = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  for (const properties of [
    { name: "empty" },
    { "site-id": 0, "cisco-id": "192.0.2.1&65000:1" },
    { "cisco-id": "192.0.2.1" },
    { "cisco-id": "192.0.2.1&1L:65536" },
    { "site-id": 12, rd: "65536:65536" },
    { "site-id": 18, "import-route-targets": "65011:1,1.2:65536" },
    { "site-id": 22, "export-route-targets": "bad" },
  ])
    expect(await add(properties)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  for (const key of ["vrf", "bridge", "interface-list"]) {
    command.mockResolvedValueOnce("0");
    expect(await add({ "site-id": 20, [key]: "short" })).toContain(
      `exact existing name for ${key}`,
    );
  }
  for (const properties of [
    { "site-id": 0 },
    { "cisco-id": "192.0.2.11&65000L:22" },
    { "site-id": 12, "cisco-id": "192.0.2.12&65001:3", disabled: true },
  ]) {
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    expect(await add(properties)).toContain("verified *F");
  }
});

test("VPLS edits preserve inherited MTU limits and switch signaling with one atomic edit", async () => {
  const id = "*A";
  for (const [menu, prior, change] of [
    ["/interface/vpls", "vpls-id", "cisco-static-id"],
    ["/routing/bgp/vpls", "site-id", "cisco-id"],
  ] as const) {
    const row = JSON.stringify([
      { ".id": id, [prior]: prior === "site-id" ? 0 : "65000:1", mtu: 1600, "pw-l2mtu": 1650 },
    ]);
    const edit = (properties: Record<string, unknown>, unset: string[] = []) =>
      run("edit_routeros_item", {
        menu,
        id,
        properties,
        ...(unset.length ? { unset } : {}),
        confirm_target: `${menu} ${id}`,
      });
    const props = { [change]: change === "cisco-id" ? "192.0.2.1&1.2:10" : 0 };
    command.mockResolvedValueOnce(row);
    expect(await edit(props)).toContain("exactly one");
    command.mockResolvedValueOnce('[{".id":"*B"}]');
    expect(await edit(props, [prior])).toContain("Could not verify");
    command
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await edit(props, [prior])).toContain("accepted");
    expect(command.mock.calls.at(-2)?.[0]).toContain(`!${prior} ${change}=`);
    if (menu === "/interface/vpls") {
      for (const patch of [{ mtu: 1700 }, { "pw-l2mtu": 1500 }]) {
        command.mockResolvedValueOnce(row);
        expect(await edit(patch)).toContain("mtu cannot exceed");
      }
    }
  }
});

test("7.17.2 VPLS excludes interface-list and compares the rendered identifier before paging", async () => {
  version.minor = 17;
  version.patch = 2;
  const menu = "/routing/bgp/vpls";
  expect(await run("read_routeros_table", { menu, fields: ["interface-list"] })).toContain("lacks");
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { "site-id": 1, "interface-list": "list" },
    }),
  ).toContain("lacks");
  expect(command).not.toHaveBeenCalled();
  for (const [path, field] of [
    [menu, "rd"],
    ["/interface/vpls", "vpls-id"],
    [menu, "import-route-targets"],
  ] as const) {
    command.mockResolvedValueOnce('{"total":0,"rows":[]}');
    await run("read_routeros_table", {
      menu: path,
      fields: [field],
      filters: [{ field, value: "65011:20" }],
    });
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      `number=$".id" value-name=${field} as-string]="65011:20"`,
    );
  }
});

test("BGP VPLS filters use complete target members and preserve regex matching", async () => {
  for (const [operator, value] of [
    ["contains", "65011:3"],
    ["~", "^65011:"],
  ] as const) {
    command.mockResolvedValueOnce('{"total":0,"rows":[]}');
    await run("read_routeros_table", {
      menu: "/routing/bgp/vpls",
      fields: ["name"],
      filters: [{ field: "import-route-targets", operator, value }],
    });
    const cmd = command.mock.calls.at(-1)?.[0];
    expect(cmd).toContain('get number=$".id" value-name=import-route-targets as-string');
    expect(cmd).toContain(operator === "contains" ? '",65011:3,"' : '~"^65011:"');
  }
});

test("VPLS verifies the rendered peer and MAC and rejects invalid station addresses", async () => {
  const menu = "/interface/vpls";
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  for (const mac of ["00:00:00:00:00:00", "01:00:00:00:00:01"])
    expect(await edit({ "mac-address": mac })).toContain("mac-address");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await edit({ peer: "2001:0db8::10", "mac-address": "02:00:00:00:00:ab", "arp-timeout": "60s" }),
  ).toContain("unconfirmed");
  const check = command.mock.calls.at(-1)?.[0];
  expect(check).toContain('value-name="peer" as-string]]="2001:db8::10"');
  expect(check).toContain("02:00:00:00:00:AB");
  expect(check).toContain("[:totime");
});

test("VPLS reset retains interface MTU and guards the old interface name", async () => {
  version.minor = 17;
  version.patch = 2;
  const menu = "/interface/vpls",
    id = "*A";
  const reset = (overrides: Record<string, unknown>) =>
    run("reset_routeros_properties", {
      menu,
      id,
      properties: { name: "wire", disabled: true, "vpls-id": "65011:7", ...overrides },
    });
  const existing = '[{".id":"*A","mtu":1600,"pw-l2mtu":1690,"cisco-static-id":22}]';
  command.mockResolvedValueOnce(existing);
  expect(await reset({})).toContain("mtu cannot exceed");
  command
    .mockResolvedValueOnce(existing)
    .mockResolvedValueOnce(
      "self  reset  cmd\nchild  numbers  arg\nchild  name  arg\nchild  disabled  arg\nchild  pw-l2mtu  arg\nchild  vpls-id  arg",
    )
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0 name=wire disabled=yes");
  const plan = JSON.parse(z.string().parse(await reset({ "pw-l2mtu": 1650 })));
  expect(plan.command).toContain("vpls-id=65011:7");
  expect(plan.command).not.toContain("name=wire");
  expect(
    command.mock.calls.some(([cmd]) => cmd.includes("name=wire") || cmd.includes('name="wire"')),
  ).toBe(true);
});

test("BGP VPN creation validates the mandatory fields, AS widths, export sources and exact references", async () => {
  const menu = "/routing/bgp/vpn";
  const add = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  const base: Record<string, unknown> = {
    instance: "fabric",
    vrf: "blue",
    "route-distinguisher": "65535:4294967295",
    "label-allocation-policy": "per-vrf",
  };
  for (const key of Object.keys(base)) {
    const row = { ...base };
    delete row[key];
    expect(await add(row)).toContain(key);
  }
  for (const [key, value] of [
    ["route-distinguisher", "bogus"],
    ["route-distinguisher", "65536:65536"],
    ["import.route-targets", "65011:1,1.2:65536"],
    ["export.route-targets", "192.0.2.3:65536"],
    ["export.redistribute", "static,bgp-mpls-vpn"],
    ["import.router-id", "rid"],
  ] as const) {
    expect(await add({ ...base, [key]: value })).toContain(key);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await add({ ...base, instance: "fab" })).toContain("exact existing name for instance");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await add({ ...base, vrf: "bl" })).toContain("exact existing name for vrf");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect(
    await add({
      ...base,
      "export.redistribute": "connected,static,rip,ospf,isis,bgp,vpn,dhcp,fantasy,modem,slaac",
      "import.route-targets": "65011:1,65011L:11,192.0.2.3:12",
    }),
  ).toContain("verified *F");
});

test("BGP instance reads preserve RouterOS 6 flags and check versioned columns", async () => {
  const menu = "/routing/bgp/instance";
  const read = (field: string) => run("read_routeros_table", { menu, fields: [field] });
  version.minor = 17;
  version.patch = 2;
  expect(await read("name")).toContain("lacks");
  expect(await run("reset_routeros_properties", { menu, id: "*A", properties: {} })).toContain(
    "unavailable",
  );
  version.minor = 24;
  expect(await read("always-compare-med")).toContain("7.25");
  version.major = 6;
  try {
    expect(await read("vrf")).toContain("lacks vrf");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1\n2:*A,\n4:true,");
    expect(await read("disabled")).toContain("true");
    expect(command.mock.calls[0]?.[0]).toContain("/routing bgp instance get number=$ref");
  } finally {
    version.major = 7;
  }
});

test("BGP VPN supports import.router-id on older v7 for add, edit and unset", async () => {
  const menu = "/routing/bgp/vpn",
    rid = "import.router-id";
  const add = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  const edit = (patch: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, ...patch });
  const base = {
    vrf: "blue",
    "route-distinguisher": "192.0.2.15:20",
    "label-allocation-policy": "per-prefix",
  };
  version.minor = 20;
  expect(await edit({ unset: [rid] })).toContain("7.20");
  version.minor = 17;
  version.patch = 2;
  expect(await add({ ...base, instance: "fabric" })).toContain("omit instance");
  expect(await add({ ...base, "export.redistribute": "static,slaac" })).toContain("slaac");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit({ properties: { [rid]: "ri" } })).toContain("exact existing name");
  expect(command.mock.calls[0]?.[0]).toBe('/routing id print count-only where name="ri"');
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect(await add({ ...base, [rid]: "rid" })).toContain("verified *F");
  expect(command.mock.calls[3]?.[0]).toContain("import.router-id=rid");
  for (const patch of [{ properties: { [rid]: "192.0.2.3" } }, { unset: [rid] }]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await edit(patch)).toContain("accepted");
    expect(command.mock.calls[1]?.[0]).toContain(
      patch.unset ? "!import.router-id" : "import.router-id=192.0.2.3",
    );
  }
});

test.each([17, 19, 20, 26])(
  "BGP VPN inventory selects only the native identifier on 7.%i",
  async (minor) => {
    const menu = "/routing/bgp/vpn";
    version.minor = minor;
    const [present, absent] =
      minor < 20 ? ["import.router-id", "instance"] : ["instance", "import.router-id"];
    for (const options of [
      { fields: [absent] },
      { id: "*A", value_name: absent },
      { filters: [{ field: absent, value: "fabric" }] },
    ])
      expect(await run("read_routeros_table", { menu, ...options })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce('{"total":0,"rows":[]}');
    await run("read_routeros_table", { menu, filters: [{ field: present, value: "fabric" }] });
    expect(command.mock.calls[0]?.[0]).toContain(`where ${present}="fabric"`);
    expect(command.mock.calls[0]?.[0]).not.toContain(absent);
  },
);

test("MACVLAN refuses shortened parent names on create, update and reset", async () => {
  command.mockResolvedValue("0");
  const input = { name: "mv", interface: "ethe" };
  for (const tool of ["create_macvlan_interface", "update_macvlan_interface"])
    expect(await run(tool, input)).toContain("exact");
  expect(
    await run("reset_routeros_properties", {
      menu: "/interface/macvlan",
      id: "*A",
      properties: { ...input, disabled: true },
    }),
  ).toContain("exact");
  expect(
    command.mock.calls.every(([cmd]) => cmd.startsWith("/interface print count-only where")),
  ).toBe(true);
});

test("VETH resets validate address families and MACs before writing", async () => {
  for (const [key, value] of [
    ["gateway", "2001:db8::1"],
    ["gateway6", "192.0.2.1"],
    ["address", "192.0.2.1/24,bad"],
    ["container-mac-address", "bad"],
  ] as const) {
    expect(
      await run("reset_routeros_properties", {
        menu: "/interface/veth",
        id: "*A",
        properties: { disabled: true, [key]: value },
      }),
    ).toContain(key);
  }
  expect(command).not.toHaveBeenCalled();
});

test.each(["vlan", "macvlan", "veth"])(
  "7.17.2 guards the %s name but omits it from reset",
  async (kind) => {
    version.minor = 17;
    version.patch = 2;
    const input = {
      menu: `/interface/${kind}`,
      id: "*A",
      properties: { name: "lab", disabled: true },
    };
    command
      .mockResolvedValueOnce(
        "self reset cmd\nchild numbers arg\nchild name arg\nchild disabled arg",
      )
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*A name=lab");
    const plan = JSON.parse(z.string().parse(await run("reset_routeros_properties", input)));
    expect(plan.command).toBe(`/interface ${kind} reset numbers=*A disabled=yes`);
    expect(command.mock.calls.at(-2)?.[0]).toContain("and name=lab");
  },
);

test("VTEP reset requires disabled only where supported and retains legacy port and comment", async () => {
  const input = {
    menu: "/interface/vxlan/vteps",
    id: "*A",
    properties: { interface: "vx1", "remote-ip": "192.0.2.31", comment: "keep" },
  };
  const listing =
    "self reset cmd\nchild numbers arg\nchild interface arg\nchild remote-ip arg\nchild comment arg\n";
  command.mockResolvedValueOnce("ipv4").mockResolvedValueOnce(`${listing}child disabled arg`);
  expect(await run("reset_routeros_properties", input)).toContain("Repeat disabled");
  version.minor = 17;
  version.patch = 2;
  command
    .mockResolvedValueOnce("ipv4")
    .mockResolvedValueOnce(`${listing}child port arg`)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A interface=vx1");
  const plan = JSON.parse(
    z.string().parse(
      await run("reset_routeros_properties", {
        ...input,
        properties: { ...input.properties, port: 8500 },
      }),
    ),
  );
  expect(plan.command).toContain(
    "port=8500 ; /interface vxlan vteps set numbers=*A remote-ip=192.0.2.31 comment=keep",
  );
});

test.each(["192.0.2.31", "2001:db8::31"])(
  "VTEP reset restores %s and checks the stored destination",
  async (remote) => {
    const menu = "/interface/vxlan/vteps",
      tool = "reset_routeros_properties";
    const ipv4 = !remote.includes(":");
    const input = {
      menu,
      id: "*A",
      properties: { interface: "vx1", "remote-ip": remote, disabled: true, comment: "test row" },
    };
    let saved = false;
    command.mockImplementation(async (cmd) => {
      if (cmd.includes("vteps-ip-version")) return ipv4 ? "ipv4" : "ipv6";
      if (cmd.includes("/console inspect"))
        return "self reset cmd\nchild numbers arg\nchild interface arg\nchild remote-ip arg\nchild comment arg\nchild disabled arg";
      if (cmd.includes("print detail")) return "*A interface=vx1";
      if (cmd.includes("print count-only")) return cmd.includes("remote-ip=") && !saved ? "0" : "1";
      return "";
    });
    const plan = JSON.parse(z.string().parse(await run(tool, input)));
    if (ipv4)
      expect(plan.command).toContain(
        '; /interface vxlan vteps set numbers=*A remote-ip=192.0.2.31 comment="test row"',
      );
    else expect(plan.command).not.toContain("vteps set");
    const approved = { ...input, confirm_target: plan.confirm_target };
    expect(await run(tool, approved)).toContain("unconfirmed");
    saved = true;
    expect(await run(tool, approved)).toContain("verified");
    expect(command.mock.calls.at(-1)?.[0]).toContain(`remote-ip=${remote}`);
  },
);

test("remote VTEP checks include inherited family, edits and activation", async () => {
  const menu = "/interface/vxlan/vteps",
    id = "*A";
  const saved = JSON.stringify([
    { ".id": id, interface: "vx1", "remote-ip": "2001:db8::3", dynamic: false },
  ]);
  for (const [tool, args] of [
    [
      "edit_routeros_item",
      { id, confirm_target: `${menu} ${id}`, properties: { interface: "vx4" } },
    ],
    [
      "add_routeros_item",
      { confirm_menu: menu, properties: { "copy-from": id, interface: "vx4" } },
    ],
    ["set_routeros_item_enabled", { id, confirm: true, enabled: true }],
  ] as const) {
    if (tool === "set_routeros_item_enabled") command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce(saved).mockResolvedValueOnce("ipv4");
    expect(await run(tool, { menu, ...args })).toContain("remote-ip must match");
  }
  expect(
    command.mock.calls.some(
      ([s]) => s.includes("vteps set") || s.includes("vteps add") || s.includes("vteps enable"),
    ),
  ).toBe(false);
});

test("remote VTEP port is independent on 7.17.2 and disabled is unavailable", async () => {
  const menu = "/interface/vxlan/vteps";
  const properties = { interface: "vx1", "remote-ip": "192.0.2.7", port: 6057 };
  const add = (p: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties: p });
  expect(await add(properties)).toContain("VXLAN interface");
  version.minor = 17;
  version.patch = 2;
  expect(await add({ ...properties, disabled: true })).toContain("cannot disable");
  expect(await add({ ...properties, port: 65536 })).toContain("65535");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("ipv4")
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1");
  expect(await add(properties)).toContain("verified *A");
  expect(command.mock.calls[1]?.[0]).toContain("remote-ip=192.0.2.7 port=6057");
  expect(command.mock.calls[3]?.[0]).toContain("and port=6057");
});

test("VXLAN lets RouterOS pick the port and preserves explicit legacy ports", async () => {
  const args = { name: "vx", vni: 42 };
  await run("create_vxlan_tunnel", args);
  expect(command.mock.calls[0]?.[0]).not.toContain(" port=");
  command.mockClear();
  await run("create_vxlan_tunnel", { ...args, port: 8472 });
  expect(command.mock.calls[0]?.[0]).toContain("port=8472");
});
test("copy checks inherited MSTP, routing, scripts and VETH source before creation", async () => {
  const args = { name: "copy", copy_from: "*A", interface: "ether1" };
  command.mockResolvedValueOnce("mstp").mockResolvedValueOnce("0");
  expect(await run("create_bridge", { ...args, vlan_filtering: false })).toContain("MSTP");
  expect(await run("create_vlan_interface", { ...args, vlan_id: 300 })).toContain(
    "confirm_l3_offloading",
  );
  command.mockResolvedValueOnce("0");
  expect(await run("create_vrrp_interface", args)).toContain("disabled=true");
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  await expect(run("create_veth_interface", args)).rejects.toThrow("Source VETH");
  expect(command.mock.calls.some(([s]) => s.includes(" add "))).toBe(false);
});
test("VLAN copies preserve the tag and ARP mode unless explicitly changed", async () => {
  const args = { name: "copy", copy_from: "*A", interface: "ether1", vlan_id: 300 };
  for (const options of [{}, { arp: "enabled", use_service_tag: false }]) {
    command
      .mockClear()
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1");
    await run("create_vlan_interface", { ...args, ...options });
    const write = command.mock.calls[3]?.[0];
    expect(write).toContain("copy-from=*A]");
    if (options.arp) expect(write).toContain("use-service-tag=no arp=enabled");
    else expect(write).not.toMatch(/use-service-tag=| arp=/);
  }
});
test("bridge membership validates individual VLAN IDs and both range ends", async () => {
  for (const vlan_ids of ["0", "4095", "10,12-11", "2-4095", "1,,3"])
    await expect(run("add_bridge_vlan", { bridge: "br", vlan_ids })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("OSPF repeated names require a matching stable ID before set or removal", async () => {
  const name = "branch",
    instance_id = "*B";
  command
    .mockResolvedValueOnce("*A;*B")
    .mockResolvedValueOnce("*A;*B")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("0");
  expect(await run("update_ospf_instance", { name, disabled: true })).toContain("exactly one");
  expect(await run("remove_ospf_instance", { name })).toContain("exactly one");
  expect(await run("update_ospf_instance", { name, instance_id, disabled: true })).toContain(
    "must match",
  );
  expect(await run("remove_ospf_instance", { name, instance_id })).toContain("missing");
  expect(
    command.mock.calls.every(([cmd]) => !cmd.includes(" set ") && !cmd.includes(" remove ")),
  ).toBe(true);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("remove_ospf_instance", { name, instance_id })).toContain("removed");
  expect(command.mock.calls.slice(-3).map(([cmd]) => cmd)).toEqual([
    "/routing ospf instance print count-only where .id=*B and name=branch",
    "/routing ospf instance remove numbers=*B",
    "/routing ospf instance print count-only where .id=*B",
  ]);
});

test("OSPF checks the domain ID, source list, DN flag and cleared policy on the selected row", async () => {
  const update = (p: Record<string, unknown>) =>
    run("update_ospf_instance", { name: "branch", ...p });
  for (const p of [
    { unset: ["disabled"] },
    { unset: ["router-id"] },
    { unset: ["routing-table", "routing_table"] },
    { domain_tag: 1, unset: ["domain-tag"] },
  ])
    expect(await update(p)).toContain("distinct overrides");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await update({
      domain_id: "65011:10",
      redistribute: "static, connected",
      use_dn: false,
      unset: ["routing_table"],
    }),
  ).toContain("unconfirmed");
  const check = command.mock.lastCall![0];
  expect(check).toContain("where .id=*A and ");
  expect(check).toContain("and name=branch");
  expect(check).toContain('value-name=domain-id as-string]="65011:10"');
  expect(check).toContain('[:tostr $"redistribute"]="connected;static"');
  expect(check).toContain('[:tostr $"use-dn"]="false"');
  expect(check).toContain('[:tostr $"routing-table"]=""');
});

test("OSPF rejects invalid IDs and unverified references before add or reset", async () => {
  const menu = "/routing/ospf/instance";
  const add = (p: Record<string, unknown>) => run("add_ospf_instance", { name: "lab", ...p });
  for (const p of [
    { redistribute: "static,unknown" },
    { domain_id: "65536:65536" },
    { mpls_te_address: "192.0.2.1/24" },
  ])
    await expect(add(p)).rejects.toThrow();
  for (const properties of [
    { "domain-id": "192.0.2.1" },
    { "mpls-te-area": "backbone" },
    { redistribute: "stat" },
  ])
    expect(await run("reset_routeros_properties", { menu, id: "*A", properties })).toContain(
      "Error:",
    );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("0");
  for (const key of ["vrf", "routing_table", "router_id"])
    expect(await add({ [key]: "ma" })).toContain("exact");
  expect(command.mock.calls.every(([cmd]) => cmd.includes("print count-only where name="))).toBe(
    true,
  );
});

test("7.17.2 rejects unsupported OSPF policies and silent router ID replacement", async () => {
  version.minor = 17;
  version.patch = 2;
  const add = (p: Record<string, unknown>) => run("add_ospf_instance", { name: "edge", ...p });
  for (const p of [
    { redistribute: "slaac" },
    { router_id: "0.0.0.0" },
    { version: 3, mpls_te_address: "192.0.2.1" },
  ])
    expect(await add(p)).toContain("7.17.2");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("192.0.2.1");
  expect(
    await run("reset_routeros_properties", {
      menu: "/routing/ospf/instance",
      id: "*A",
      properties: { "router-id": "main", disabled: true },
    }),
  ).toContain("existing named");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/routing id print count-only where name=main",
    ":put [/routing ospf instance get number=*A value-name=router-id]",
  ]);
});

test("RouterOS 6 OSPF writes native route types and filter names", async () => {
  version.major = 6;
  try {
    const add = (p: Record<string, unknown>) => run("add_ospf_instance", { name: "lab", ...p });
    expect(await add({ redistribute: "static" })).toContain("RouterOS 6");
    expect(await add({ version: 3 })).toContain("OSPFv3");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("*C").mockResolvedValueOnce("*C name=lab");
    expect(
      await add({
        redistribute_static: "as-type-1",
        distribute_default: "never",
        in_filter_chain: "branch",
        domain_id: "192.0.2.1",
      }),
    ).toContain("successfully");
    for (const [cmd] of command.mock.calls) {
      expect(cmd).toContain("in-filter=branch");
      expect(cmd).toContain("redistribute-static=as-type-1");
      expect(cmd).not.toContain("version=");
    }
  } finally {
    version.major = 7;
  }
});

test("OSPF area removal binds one stable ID to its current name", async () => {
  const name = "branch",
    row_id = "*B";
  command.mockResolvedValueOnce("*A;*B").mockResolvedValueOnce("0");
  expect(await run("remove_ospf_area", { name })).toContain("row_id");
  expect(await run("remove_ospf_area", { name, row_id })).toContain("missing");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    ":put [/routing ospf area find where name=branch]",
    "/routing ospf area print count-only where .id=*B and name=branch",
  ]);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("remove_ospf_area", { name, row_id })).toContain("*B removed");
  expect(command.mock.calls.at(-2)?.[0]).toBe("/routing ospf area remove numbers=*B");
});

test("OSPF checks addresses, range alignment and poll precision before sending changes", async () => {
  await expect(
    run("add_ospf_area", { name: "lab", instance: "test", area_id: "0.1" }),
  ).rejects.toThrow();
  await expect(
    run("add_ospf_area_range", { area: "test", prefix: "2001:db8::1/64" }),
  ).rejects.toThrow();
  const menu = "/routing/ospf/static-neighbor",
    id = "*A";
  for (const properties of [
    { address: "192.0.2" },
    { "poll-interval": "1500ms" },
    { "poll-interval": 4294967296 },
  ]) {
    expect(await run("reset_routeros_properties", { menu, id, properties })).toContain("Error:");
    expect(
      await run("edit_routeros_item", { menu, id, properties, confirm_target: `${menu} *A` }),
    ).toContain("Error:");
  }
  version.minor = 17;
  version.patch = 2;
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { area: "test", address: "192.0.2.1" },
    }),
  ).toContain("address%interface");
  expect(command).not.toHaveBeenCalled();
});

test("OSPF static neighbor edits compare whole seconds on the same row", async () => {
  const menu = "/routing/ospf/static-neighbor";
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { "poll-interval": "90000ms" },
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.map(([cmd]) => cmd).slice(-2)).toEqual([
    "/routing ospf static-neighbor set numbers=*A poll-interval=90",
    "/routing ospf static-neighbor print count-only where .id=*A and poll-interval=90",
  ]);
});

test("OSPF instance reset checks omitted version, VRF and named or literal router ID", async () => {
  const input = { menu: "/routing/ospf/instance", id: "*A", properties: {} };
  for (const [minor, router, expected] of [
    [17, "edge", "version=2 and vrf=main and router-id=main"],
    [17, "192.0.2.1", "version=2 and vrf=main and router-id=192.0.2.1"],
    [25, "edge", "version=3 and vrf=lab and router-id=edge"],
  ] as const) {
    version.minor = minor;
    version.patch = minor === 17 ? 2 : 3;
    command.mockImplementation(async (line) => {
      if (line.includes("inspect")) return "self reset cmd\nchild numbers arg";
      if (line.includes("print detail"))
        return `*A X name=test version=3 vrf=lab router-id=${router}`;
      if (line.includes(" reset numbers=")) return "";
      return "1";
    });
    const plan = JSON.parse(z.string().parse(await run("reset_routeros_properties", input)));
    expect(JSON.stringify(plan)).toContain("named router ID reverts to main");
    expect(
      await run("reset_routeros_properties", { ...input, confirm_target: plan.confirm_target }),
    ).toContain("verified");
    expect(command.mock.calls.at(-1)?.[0]).toContain(expected);
  }
});

test("OSPF previews disclose defaults that can change routing policy", async () => {
  command.mockImplementation(async (line) =>
    line.includes("inspect")
      ? "self reset cmd\nchild numbers arg"
      : line.includes("print detail")
        ? "*A X disabled=yes"
        : "1",
  );
  for (const [menu, warning] of [
    ["/routing/ospf/area", "0.0.0.0"],
    ["/routing/ospf/area/range", "advertise flag"],
    ["/routing/ospf/static-neighbor", "2m"],
  ]) {
    expect(await run("reset_routeros_properties", { menu, id: "*A", properties: {} })).toContain(
      warning,
    );
  }
});

test("RouterOS 6 OSPF translates NSSA and summary flags for both write and readback", async () => {
  version.major = 6;
  try {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*C")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1");
    expect(
      await run("add_ospf_area", {
        name: "lab",
        type: "nssa",
        area_id: "0.0.0.1",
        instance: "default",
        no_summaries: true,
        nssa_translator: "yes",
      }),
    ).toContain("verified *C");
    for (const i of [1, 3]) {
      expect(command.mock.calls[i][0]).toContain("translator-role=translate-always");
      expect(command.mock.calls[i][0]).toContain("inject-summary-lsas=no");
    }
    expect(
      await run("add_ospf_area_range", { area: "lab", prefix: "192.0.2.0/24", cost: 16777215 }),
    ).toContain("16777214");
    expect(
      await run("reset_routeros_properties", {
        menu: "/routing/ospf/area",
        id: "*A",
        properties: {},
      }),
    ).toContain("no reset");
  } finally {
    version.major = 7;
  }
});

test("RIP removal requires one matching instance and confirms its disappearance", async () => {
  const name = "lab",
    instance_id = "*B";
  command.mockResolvedValueOnce("*A;*B").mockResolvedValueOnce("0");
  expect(await run("remove_rip_instance", { name })).toContain("instance_id");
  expect(await run("remove_rip_instance", { name, instance_id })).toContain("instance_id");
  for (const [tool, key] of [
    ["remove_rip_static_neighbor", "neighbor_id"],
    ["remove_rip_interface_template", "template_id"],
  ] as const)
    await expect(run(tool, { [key]: "*A,*B" })).rejects.toThrow();
  expect(command).toHaveBeenCalledTimes(2);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("remove_rip_instance", { name, instance_id })).toContain("successfully");
  expect(command.mock.calls.slice(2).map(([cmd]) => cmd)).toEqual([
    "/routing rip instance print count-only where .id=*B and name=lab",
    "/routing rip instance remove numbers=*B",
    "/routing rip instance print count-only where .id=*B",
  ]);
});

test("RIP validates overrides and checks the stored policy on the selected row", async () => {
  const target = { name: "lab", instance_id: "*B" };
  for (const args of [
    { unset: ["routing_table", "routing-table"] },
    { unset: ["routing-table"], routing_table: "main" },
    { unset: ["disabled"] },
  ])
    expect(await run("update_rip_instance", { ...target, ...args })).toContain("Error:");
  version.minor = 17;
  version.patch = 2;
  for (const args of [{ router_id: "main" }, { comment: "test" }])
    expect(await run("update_rip_instance", { ...target, ...args })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("");
  expect(
    await run("update_rip_instance", {
      ...target,
      redistribute: "static,connected",
      unset: ["routing_table"],
    }),
  ).toContain("unconfirmed");
  const check = command.mock.lastCall![0];
  expect(check).toContain(".id=*B");
  expect(check).toContain('[:tostr $"redistribute"]="connected;static"');
  expect(check).toContain('[:tostr $"routing-table"]=""');
});

test("RIP reset respects the same timer limits and exact references as instance writes", async () => {
  const target = { menu: "/routing/rip/instance", id: "*A" };
  expect(
    await run("reset_routeros_properties", { ...target, properties: { "route-timeout": 4 } }),
  ).toContain("Error:");
  command.mockResolvedValue("0");
  for (const key of ["vrf", "routing_table"])
    expect(await run("update_rip_instance", { name: "lab", [key]: "ma" })).toContain("Error:");
  expect(command.mock.calls.every(([cmd]) => !cmd.includes(" instance set"))).toBe(true);
});

test("RouterOS 6 RIP interface lists project IDs and status without authentication keys", async () => {
  version.major = 6;
  try {
    await run("list_rip_interface_templates", {});
    const read = command.mock.lastCall![0];
    expect(read).toContain("/routing rip interface get $ref");
    expect(read).toContain('$row->".id"');
    expect(read).toContain('$row->"disabled"');
    expect(read).not.toContain('$row->"authentication-key"');
  } finally {
    version.major = 7;
  }
});

test("RIP timers are bounded whole seconds on create and update", async () => {
  const name = "lab";
  for (const settings of [
    { route_timeout: 4 },
    { route_gc_timeout: "4s" },
    { update_interval: "1.5s" },
    { update_interval: 0 },
    { update_interval: "1801" },
    { route_timeout: "30m1s" },
  ])
    for (const tool of ["add_rip_instance", "update_rip_instance"])
      await expect(run(tool, { name, ...settings })).rejects.toThrow();
  expect(
    await run("add_rip_static_neighbor", { address: "192.0.2.3", comment: "invalid" }),
  ).toContain("do not support comments");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("");
  expect(
    await run("add_rip_instance", {
      name,
      update_interval: "35s",
      route_timeout: "3m",
      route_gc_timeout: "00:01:20",
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls[0]?.[0]).toBe(
    ":put [/routing rip instance add name=lab route-timeout=180 route-gc-timeout=80 update-interval=35]",
  );
  command.mockResolvedValueOnce("*B").mockResolvedValueOnce("").mockResolvedValueOnce("name=lab");
  await run("update_rip_instance", {
    name,
    update_interval: 1,
    route_timeout: "1800",
    route_gc_timeout: "5s",
  });
  expect(command.mock.calls[3]?.[0]).toContain(
    "route-timeout=1800 route-gc-timeout=5 update-interval=1 numbers=*B",
  );
});

test.each(["ospf", "rip"])(
  "%s templates check exact selectors and verify the saved order",
  async (protocol) => {
    const parent = protocol === "ospf" ? { area: "core" } : { instance: "core" };
    const add = (interfaces: string) =>
      run(`add_${protocol}_interface_template`, { ...parent, interfaces });
    await expect(add("ether1,,group")).rejects.toThrow();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce('{"*1":"ether1"}');
    expect(await add("ether")).toContain("exact");
    expect(command).toHaveBeenCalledTimes(2);
    for (const [interfaces, result] of [
      [["ether1", "group"], "verified *a"],
      [["group", "ether1"], "unconfirmed"],
    ] as const) {
      command
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce('{"*2":"group","*1":"ether1"}')
        .mockResolvedValueOnce("*a")
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(JSON.stringify([{ ".id": "*A", ...parent, interfaces }]));
      expect(await add("ether1, *2")).toContain(result);
      expect(command.mock.calls.at(-3)?.[0].replaceAll('"', "")).toContain("interfaces=*1,*2");
    }
    const menu = `/routing/${protocol}/interface-template`;
    command.mockResolvedValueOnce('{"*1":"ether1"}');
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { interfaces: "eth" },
      }),
    ).toContain("exact");
    command.mockResolvedValueOnce("");
    await run("read_routeros_table", {
      menu,
      ids_only: true,
      filters: [{ field: "interfaces", operator: "!=", value: "ether1, group" }],
    });
    expect(command.mock.calls.at(-1)?.[0]).toContain('([:tostr $"interfaces"]!="ether1;group")');
  },
);

test("RIP accepts source selectors alone and distinguishes inherited from cleared interfaces", async () => {
  const add = (args: Record<string, unknown>) =>
    run("add_rip_interface_template", { instance: "lab", ...args });
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F");
  expect(await add({ source_addresses: "192.0.2.1" })).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toContain("source-addresses=192.0.2.1");
  expect(command.mock.calls[1]?.[0]).not.toContain("interfaces=");
  for (const clear of [false, true]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*B")
      .mockResolvedValueOnce("1");
    if (clear) command.mockResolvedValueOnce('[{".id":"*B","instance":"lab","interfaces":[]}]');
    const start = command.mock.calls.length;
    expect(await add({ copy_from: "*1", interfaces: clear ? "" : undefined })).toContain(
      "verified",
    );
    expect(command.mock.calls[start + 2]?.[0].includes('interfaces=""')).toBe(clear);
  }
});

test("RIP rejects abbreviated instance names on template and static neighbor writes", async () => {
  command.mockResolvedValue("0");
  expect(await run("add_rip_interface_template", { instance: "la" })).toContain(
    "exact RIP instance",
  );
  expect(await run("add_rip_static_neighbor", { instance: "la", address: "192.0.2.3" })).toContain(
    "exact RIP instance",
  );
  for (const menu of ["/routing/rip/interface-template", "/routing/rip/static-neighbor"]) {
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*1",
        confirm_target: `${menu} *1`,
        properties: { instance: "la" },
      }),
    ).toContain("exact RIP instance");
  }
  expect(command.mock.calls.some(([cmd]) => / (add|set) /.test(cmd))).toBe(false);
});

test("RIP uses ipv4 for writes and filters on 7.17.2", async () => {
  version.minor = 17;
  version.patch = 2;
  await run("add_rip_instance", { name: "lab", afi: "ip" });
  expect(command.mock.calls[0]?.[0]).toContain("afi=ipv4");
  await run("read_routeros_table", {
    menu: "/routing/rip/instance",
    ids_only: true,
    filters: [{ field: "afi", value: "ip" }],
  });
  expect(command.mock.calls.at(-1)?.[0]).toContain("ipv4");
});

test("RouterOS 6 RIP requires one exact interface or all", async () => {
  version.major = 6;
  try {
    const add = (interfaces?: string) =>
      run("add_rip_interface_template", { instance: "default", interfaces });
    expect(await add()).toContain("requires one");
    expect(await add("ether1,ether2")).toContain("requires one");
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("*F");
    expect(await add("eth")).toContain("exact");
    expect(await add("all")).toContain("verified");
    expect(command.mock.calls[1]?.[0]).toContain("/routing rip interface add interface=all");
  } finally {
    version.major = 7;
  }
});

test("OSPF network copies support empty lists and reject silently expanded prefixes", async () => {
  const add = (networks: string) =>
    run("add_ospf_interface_template", { area: "core", copy_from: "*A", networks });
  for (const value of ["192.0.2", "192.0.2/24", "2001:db8::1/64", "192.0.2.0/24,", " "])
    await expect(add(value)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const networks of ["192.0.2.5/24, 2001:db8::/64", "2001:db8::1", ""]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("*F");
    expect(await add(networks)).toContain("verified");
    const cmd = command.mock.calls.at(-2)?.[0];
    expect(cmd).toContain(networks ? networks.replaceAll(" ", "") : 'networks=""');
    expect(cmd).toContain("copy-from=*A");
  }
});

test("RIP creation accepts both credentials only with an exact enabled chain on v7", async () => {
  const menu = "/routing/rip/interface-template";
  const args = { instance: "core", key_chain: "lab", password: "fixture", disabled: true };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run("add_rip_interface_template", args)).toContain("exact key-chain");
  expect(command.mock.calls[1]?.[0]).toBe(
    ":put [:len [/routing rip keys find where chain=lab and !disabled]]",
  );
  expect(command).toHaveBeenCalledTimes(2);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("2").mockResolvedValueOnce("*F");
  const reply = await run("add_rip_interface_template", args);
  expect(reply).toContain("verified *F");
  expect(reply).not.toContain("fixture");
  expect(command.mock.calls[4]?.[0]).toContain("password=fixture key-chain=lab");
  command.mockResolvedValueOnce("0");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { "key-chain": "la" },
    }),
  ).toContain("exact key-chain");
  expect(command.mock.calls.at(-1)?.[0]).toContain("chain=la and !disabled");
  command.mockResolvedValueOnce("");
  await run("read_routeros_table", {
    menu,
    ids_only: true,
    filters: [{ field: "key-chain", value: "la" }],
  });
  expect(command.mock.calls.at(-1)?.[0]).toContain('([:tostr $"key-chain"]="la")');
});

test("RIP copies can explicitly clear sources and redistribution", async () => {
  for (const [tool, params, field] of [
    ["add_rip_interface_template", { instance: "core", source_addresses: "" }, "source-addresses"],
    ["add_rip_instance", { name: "copy", redistribute: "" }, "redistribute"],
  ] as const) {
    if (tool === "add_rip_interface_template") command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*B");
    expect(await run(tool, { ...params, copy_from: "*A" })).toContain("verified");
    expect(command.mock.calls.at(tool === "add_rip_instance" ? -3 : -2)?.[0]).toContain(
      `${field}="" copy-from=*A`,
    );
  }
  command.mockResolvedValueOnce("*F");
  await run("update_rip_instance", { name: "lab", redistribute: "" });
  expect(command.mock.calls.at(-2)?.[0]).toContain('redistribute="" numbers=*F');
});

test("RIP accepts complete IP addresses and reserves interface scopes for static neighbors", async () => {
  const add = (source_addresses: string) =>
    run("add_rip_interface_template", { instance: "lab", source_addresses });
  for (const ip of ["192.0.2", "192.0.2.1/32", "fe80::a%ether2", "192.0.2.1,", " "])
    await expect(add(ip)).rejects.toThrow();
  for (const address of ["192.0.2", "fe80::1%", "fe80::2%ether1%ether2"])
    await expect(run("add_rip_static_neighbor", { address })).rejects.toThrow();
  for (const [menu, properties] of [
    ["/routing/rip/interface-template", { "source-addresses": "192.0.2" }],
    ["/routing/rip/static-neighbor", { address: "192.0.2" }],
  ] as const)
    expect(
      await run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties }),
    ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  await add("192.0.2.1, 2001:db8::1");
  expect(command.mock.calls[1]?.[0]).toContain("192.0.2.1,2001:db8::1");
  for (const address of ["fe80::a%ether1", "192.0.2.1%ether1"]) {
    await run("add_rip_static_neighbor", { address });
    expect(command.mock.calls.at(-1)?.[0]).toContain(address);
  }
  version.major = 6;
  try {
    expect(await run("add_rip_static_neighbor", { address: "fe80::a%ether1" })).toContain(
      "unscoped IPv4",
    );
  } finally {
    version.major = 7;
  }
});

test("RIP validates route sources before add, update and reset on 7.17.2", async () => {
  version.minor = 17;
  version.patch = 2;
  for (const tool of ["add_rip_instance", "update_rip_instance"]) {
    await expect(run(tool, { name: "lab", redistribute: "con" })).rejects.toThrow();
    expect(await run(tool, { name: "lab", redistribute: "connected, slaac" })).toContain("7.17.2");
  }
  expect(
    await run("reset_routeros_properties", {
      menu: "/routing/rip/instance",
      id: "*A",
      properties: { name: "lab", disabled: true, redistribute: "slaac" },
    }),
  ).toContain("7.17.2");
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  version.patch = 0;
  await run("add_rip_instance", { name: "lab", redistribute: "static, connected, slaac" });
  expect(command.mock.calls[0]?.[0]).toContain("static,connected,slaac");
});

test("RIP template passwords are limited in bytes and never echoed", async () => {
  const menu = "/routing/rip/interface-template";
  const edit = { menu, id: "*A", confirm_target: `${menu} *A`, secret: "fixture" };
  expect(
    await run("edit_routeros_item", { ...edit, properties: { "key-chain": "other" } }),
  ).toMatch(/^Error:/);
  const add = (password: string) =>
    run("add_rip_interface_template", {
      password,
      instance: "lab",
      interfaces: "ether1",
      disabled: true,
    });
  await expect(add("ب".repeat(9))).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"*1":"ether1"}')
    .mockRejectedValueOnce(new Error("ب".repeat(8)));
  expect(await add("ب".repeat(8))).toContain("unconfirmed");
  expect(command.mock.calls[2]?.[0]).toContain("password=");
});
test("RoMON port rotation disallows empty entries", async () => {
  const menu = "/tool/romon/port";
  for (const secret of ["a,", "a, ,b", ",a"])
    expect(
      await run("edit_routeros_item", { menu, secret, id: "*2", confirm_target: `${menu} *2` }),
    ).toContain("nonempty");
  expect(command).not.toHaveBeenCalled();
});

test("7.26rc4 cannot replace an IPv6 reverse proxy backend with IPv4 on edit or copy", async () => {
  const menu = "/ip/reverse-proxy",
    properties = { "ip-address": "192.0.2.4" };
  const edit = () =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  Object.assign(version, { raw: "7.26rc4" });
  try {
    command.mockResolvedValueOnce("2001:db8::1").mockResolvedValueOnce("2001:db8::1");
    expect(await edit()).toContain("IPv6 backend");
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { ...properties, sni: "new.invalid", "copy-from": "*A" },
      }),
    ).toContain("IPv6 backend");
    const lookup = ":put [/ip reverse-proxy get number=*A value-name=ip-address]";
    expect(command.mock.calls.map(([text]) => text)).toEqual([lookup, lookup]);
    command
      .mockResolvedValueOnce("192.0.2.1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("0");
    expect(await edit()).toContain("unconfirmed");
    expect(command.mock.calls.at(-1)?.[0]).toContain("and ip-address=192.0.2.4");
  } finally {
    Reflect.deleteProperty(version, "raw");
  }
});
test("SOCKSify reset protects the upstream login in audit logs", () => {
  for (const broad of [true, false]) {
    const args = {
      menu: "/ip/socksify",
      socks5_user: "private-user",
      socks5_password: "private-password",
    };
    expect(JSON.stringify(auditArguments("reset_routeros_properties", args, broad))).not.toContain(
      "private-",
    );
  }
});
test("SOCKSify requires a disabled record and upstream username, keeping credentials out of reads", async () => {
  const menu = "/ip/socksify",
    socks5_password = "sensitive-fixture";
  const add = (properties: Record<string, unknown>, target = menu) =>
    run("add_routeros_item", { menu: target, confirm_menu: target, properties, socks5_password });
  const props = { name: "svc", "socks5-user": "lab", disabled: true };
  expect(await add({ ...props, disabled: false })).toMatch(/^Error:/);
  expect(await add({ ...props, "socks5-user": "" })).toMatch(/^Error:/);
  expect(await add(props, "/zerotier")).toMatch(/^Error:/);
  expect(await add({ ...props, "socks5-password": "test" })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await add(props)).toContain("Created and verified");
  expect(command.mock.calls[0]?.[0]).toContain(`socks5-password=${socks5_password}`);
  expect(command.mock.calls[1]?.[0]).not.toContain(socks5_password);
  expect(
    JSON.stringify(auditArguments("add_routeros_item", { properties: props }, false)),
  ).not.toContain("lab");
  expect(
    JSON.stringify(auditArguments("add_routeros_item", { socks5_password }, false)),
  ).not.toContain(socks5_password);
  command.mockRejectedValueOnce(new Error(socks5_password));
  expect(await add(props)).toContain("unconfirmed");
});
test("SOCKSify copies verify the new ID, upstream settings and omitted credentials on the router", async () => {
  const menu = "/ip/socksify";
  const copy = { name: "new", port: 2001, "copy-from": "*A", disabled: true };
  const add = (properties: Record<string, unknown>, socks5_password?: string) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties, socks5_password });
  for (const props of [
    { port: 2001 },
    { ...copy, disabled: false },
    { name: "new", "copy-from": "*A", disabled: true },
    { ...copy, "socks5-server": "2001:db8::1" },
    { ...copy, "socks5-port": 0 },
    { ...copy, "socks5-user": "ب".repeat(128) },
  ])
    expect(await add(props)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  const create = () =>
    command
      .mockReset()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1");
  create().mockResolvedValueOnce("1");
  expect(await add(copy)).toContain("verified *F");
  expect(command.mock.calls[1]?.[0]).toContain('socks5-user="" socks5-password="" copy-from=*A');
  const check = command.mock.calls[3]![0];
  expect(check).toContain("where .id=*F and !dynamic and name=new and port=2001 and disabled=yes");
  expect(check).toContain('socks5-user="" and socks5-password=""');
  for (const key of ["socks5-server", "socks5-port", "connection-timeout"])
    expect(check).toContain(`and ${key}=[/ip socksify get number=*A value-name=${key}]`);
  create().mockResolvedValueOnce("0");
  const next = { ...copy, "socks5-server": "192.0.2.1", "socks5-user": "private-user" };
  expect(await add(next, "fixture-password")).toContain("unconfirmed");
  expect(command.mock.calls[3]?.[0]).toContain(
    "socks5-server=192.0.2.1 and socks5-user=private-user and socks5-password=fixture-password",
  );
  for (const [cmd] of command.mock.calls)
    expect(redactAuditText(cmd)).not.toMatch(/private-user|fixture-password/);
  create().mockResolvedValueOnce("1");
  expect(await add(next)).toContain("verified *F");
  expect(command.mock.calls[1]?.[0]).toContain('socks5-user=private-user socks5-password=""');
});

test("SOCKSify validates both ports and reports saved edits without exposing the upstream user", async () => {
  const menu = "/ip/socksify";
  const { assertMemorySafe } = await import("../src/memory/knowledge");
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  for (const properties of [
    { port: 65536 },
    { "socks5-port": "65536" },
    { "socks5-server": "example.test" },
    { "socks5-user": "x\0y" },
    { name: " " },
  ])
    expect(await edit(properties)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  for (const operation of ["add", "set"]) {
    const info = JSON.parse(
      z
        .string()
        .parse(await run("describe_routeros_fields", { menu, operation, field: "socks5-user" })),
    );
    expect(info.fields[0]).toMatchObject({
      type: "string",
      sensitive: true,
      input_hint: expect.stringContaining("255"),
    });
  }
  expect(() => assertMemorySafe('{"socks5-user":"private-user"}')).toThrow("credential vault");
  expect(redactAuditText('partial {"socks5-user":"private-user"')).not.toContain("private-user");
  expect(await edit({ port: 1, "socks5-port": "65535", "socks5-server": "192.0.2.1" })).toContain(
    "disable and re-enable",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "where .id=*A and !dynamic and port=1 and socks5-port=65535 and socks5-server=192.0.2.1",
  );
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("private-user"));
  expect(await edit({ "socks5-user": "private-user" })).toMatch(
    /^Error: SOCKSify edit unconfirmed/,
  );
});

test("LDP instance TCP authentication uses the version-aware dedicated setter", async () => {
  const menu = "/mpls/ldp",
    field = "tcp-md5-key";
  const info = JSON.parse(
    z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field })),
  );
  expect(info.edit).toMatchObject({ tool: "set_mpls_ldp_key", selector_key: "id" });
  expect(info.fields[0].can_unset).toBe(false);
  expect(info.fields[0].input_hint).toContain("edit_routeros_item");
  expect(info.fields).toMatchObject([{ name: field, input_key: "tcp_md5_key", sensitive: true }]);
  expect(cliToolForQuery("/mpls ldp set *A tcp-md5-key=fixture")).toBe("set_mpls_ldp_key");
  expect(await run("describe_routeros_fields", { menu, operation: "edit", field })).toMatch(
    /^Error:/,
  );
});

test.each([
  ["/user", "add_user"],
  ["/user/group", "add_user_group"],
])("only creation exposes the copy source for %s", async (menu, tool) => {
  const field = "copy-from";
  const path = `${menu}/add`;
  const matching = bindings(path, []).filter((b) => b.tool === tool);
  expect(matching).toHaveLength(1);
  expect(matching[0]?.fields).toContain(field);
  for (const advertised of [true, false]) {
    command.mockResolvedValueOnce(
      advertised ? "self add cmd\nchild copy-from arg" : "self add cmd\nchild copy-from-status arg",
    );
    const reply = await run("describe_routeros_fields", {
      menu,
      operation: "add",
      field,
      live: true,
    });
    const result = JSON.parse(z.string().parse(reply));
    expect(result.add.tool).toBe(tool);
    expect(result.fields).toMatchObject([
      { name: field, input_key: "copy_from", type: "string", advertised, can_unset: false },
    ]);
  }
  for (const operation of ["set", "edit", "unset", "reset"]) {
    expect(bindings(`${menu}/${operation}`, []).flatMap((b) => b.fields)).not.toContain(field);
    expect(await run("describe_routeros_fields", { menu, operation, field })).toMatch(/^Error:/);
  }
  expect(command).toHaveBeenCalledTimes(2);
});

test("RIP copies can explicitly clear a passive template mode", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"*1":"ether1"}')
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('[{".id":"*F","instance":"lab","interfaces":["ether1"]}]');
  await run("add_rip_interface_template", {
    instance: "lab",
    interfaces: "ether1",
    copy_from: "*1",
    passive: false,
  });
  expect(command.mock.calls[3]?.[0]).toContain("!mode copy-from=*1]");
});

const registry = {
  schema: (name: string) =>
    toJsonSchemaCompat(z.object(tools.get(name)!.inputSchema!) as never, {
      strictUnions: true,
      pipeStrategy: "input",
    }),
} as ToolContext["tools"];
test("nested add descriptions resolve against the selected SDK schema branch", async () => {
  const tool = tools.get("describe_routeros_fields")!;
  for (const [menu, spec] of Object.entries(nestedAddFields)) {
    const info = JSON.parse(
      z
        .string()
        .parse(
          await tool.handler(
            z.object(tool.inputSchema!).parse({ menu, operation: "add" }) as never,
            { ...ctx, tools: registry },
          ),
        ),
    );
    const section = spec.kind ? "target" : "request";
    if (menu === "/app") {
      expect(info.add.tool).toBe("prepare_routeros_app");
      expect(info.add.fixed_arguments).toEqual({ request: { action: "add" } });
      expect(info.add.confirmation.description).toContain("preview target");
      expect(info.add.required_inputs).toEqual(["request.name", "request.image"]);
    } else if (menu === "/tool/netinstall/cache") {
      expect(info.add.fixed_arguments).toEqual({ request: { action: "cache" } });
      expect(info.add.confirmation.description).toContain("copy-from=");
    } else
      expect(info.add.fixed_arguments).toEqual({
        confirm_menu: menu,
        [section]: spec.kind ? { kind: spec.kind } : { menu },
      });
    expect(info.add.required_inputs, menu).toBeDefined();
    expect(info.add.available).toBe(true);
    expect(rowAddFields[menu]).toBeUndefined();
    expect(bindings(`${menu}/add`, [])[0]?.fields).toEqual(
      info.fields.map((field: { name: string }) => field.name),
    );
    for (const field of info.fields) {
      expect(field.input_schema, `${menu} ${field.name}`).toBeDefined();
      if (field.name === spec.secret)
        expect(field).toMatchObject({ input_key: "secret", sensitive: true });
      else if (spec.action && field.name === "version") expect(field.input_key).toBe("version");
      else expect(field.input_key.startsWith(`${section}.`)).toBe(true);
      if (field.name === "remote-addresses")
        expect(field.input_hint).toContain("request.remote_port");
    }
  }
  expect(command).not.toHaveBeenCalled();
});
test("RouterOS 6 active session detail filters first and gets only matching IDs on the device", async () => {
  version.major = 6;
  try {
    const args = {
      detail: true,
      via: "ssh",
      group: "ops",
      radius: false,
      user_id: "*6",
      by_romon: false,
    };
    command.mockResolvedValueOnce(".id=*6 name=lab group=ops radius=false");
    expect(await run("get_active_users", args)).toContain("radius=false");
    expect(command).toHaveBeenCalledTimes(1);
    const c = command.mock.calls[0]?.[0];
    expect(c).toContain(
      'print as-value where ([:tostr $"group"]="ops") and ([:tostr $"via"]="ssh") and radius=no and .id=*6 and !by-romon]',
    );
    expect(c).toContain('/user active get number=($session->".id")');
    expect(c).not.toContain("proplist");
    command.mockRejectedValueOnce(new Error("session ended"));
    expect(await run("get_active_users", args)).toMatch(/^Error:/);
    await run("get_active_users", { via: "ssh" });
    expect(command.mock.calls.at(-1)?.[0]).not.toContain("/user active get");
  } finally {
    version.major = 7;
  }
});

test.each([
  ["/user", "group"],
  ["/user/active", "group"],
  ["/user/active", "via"],
  ["/ip/proxy/connections", "state"],
  ["/ip/socks/connections", "type"],
  ["/routing/ospf/neighbor", "instance"],
  ["/routing/ospf/lsa", "area"],
  ["/routing/ospf/area", "type"],
  ["/routing/isis/lsp", "level"],
  ["/routing/isis/neighbor", "level-type"],
  ["/routing/isis/neighbor", "state"],
])("exact %s filters compare the entire %s", async (menu, field) => {
  command.mockResolvedValueOnce("");
  await run("read_routeros_table", {
    menu,
    ids_only: true,
    filters: [{ field, value: "fu", operator: "!=" }],
  });
  expect(command.mock.lastCall?.[0]).toContain(`([:tostr $"${field}"]!="fu")`);
});

test.each([
  { menu: "/caps-man/access-list", fields: ["disabled", "ssid-regexp", "time", "vlan-id"] },
  { menu: "/interface/wireless/access-list", fields: ["disabled", "authentication", "time"] },
  { menu: "/user/active", fields: ["name", "group", "radius"] },
  { menu: "/ip/proxy/connections", fields: ["client", "server"] },
  { menu: "/ip/socks/connections", fields: ["type"] },
  { menu: "/routing/ospf/area", fields: ["instance"] },
  { menu: "/routing/ospf/interface", fields: ["area", "state"] },
])("v6 $menu listing reads omitted fields on the same ID", async ({ menu, fields }) => {
  version.major = 6;
  try {
    command.mockResolvedValueOnce("0");
    await run("read_routeros_table", { menu, fields });
    const cmd = command.mock.lastCall?.[0];
    expect(cmd).toContain(`/${menu.slice(1).replaceAll("/", " ")} get number=$ref`);
    expect(cmd).toContain("Row ID changed");
  } finally {
    version.major = 7;
  }
});

test("v6 LSA reads project the matched detail row and never return the body", async () => {
  version.major = 6;
  try {
    const menu = "/routing/ospf/lsa";
    expect(await run("list_ospf_lsa", { self_originated: false })).toContain("originator");
    expect(await run("list_ospf_neighbors", { area_filter: "core" })).toContain("interface");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1\n2:*A,\n6:router,\n3:123,");
    const result = await run("read_routeros_table", { menu, fields: ["type", "sequence"] });
    expect(JSON.parse(z.string().parse(result)).rows).toEqual([
      { ".id": "*A", type: "router", sequence: "123" },
    ]);
    expect(command.mock.lastCall?.[0]).toContain("print as-value detail where .id=$ref");
    expect(command.mock.lastCall?.[0]).not.toContain("body");
    command.mockResolvedValueOnce("value=123");
    await run("read_routeros_table", { menu, id: "*A", value_name: "sequence" });
    expect(command.mock.lastCall?.[0]).toContain("print as-value detail where .id=*A");
    expect(command.mock.lastCall?.[0]).toContain('->"sequence-number"');
  } finally {
    version.major = 7;
  }
});

test("7.17.2 uses network-type for OSPF and rejects missing interface selectors", async () => {
  version.minor = 17;
  version.patch = 2;
  expect(await run("list_ospf_neighbors", { interface_filter: "ether2" })).toContain("7.17.2");
  expect(
    await run("read_routeros_table", { menu: "/routing/ospf/neighbor", fields: ["interface"] }),
  ).toContain("lacks interface");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce('{"total":1,"rows":[{".id":"*A","network-type":"ptp"}]}');
  const result = await run("read_routeros_table", {
    menu: "/routing/ospf/interface",
    fields: ["type"],
    where: "type=ptp",
  });
  expect(JSON.parse(z.string().parse(result)).rows).toEqual([{ ".id": "*A", type: "ptp" }]);
  expect(command.mock.lastCall?.[0]).toContain('[:tostr $"network-type"]');
});

test("legacy group copies require the complete v6 permission set and deny unlisted grants", async () => {
  const src =
    "read;!local;!telnet;!ssh;!ftp;!reboot;!write;!policy;!test;!winbox;!password;!web;!sniff;!sensitive;!api;!romon;!dude;!tikapp";
  const row = (id: string, name: string, rights: string) =>
    [id, name, rights].map((v) => `${v.length}:${v},`).join("\n");
  const input = { name: "ops", policy: [], copy_from: "*2" };
  command.mockResolvedValueOnce(row("*2", "base", src));
  expect(await run("add_user_group", input)).toContain("No group added");
  version.major = 6;
  try {
    for (const rights of [
      src.replace(";!tikapp", ""),
      src.replace(";!dude", ""),
      src.replace("!romon", "!other"),
      `${src};!rest-api`,
    ]) {
      command.mockResolvedValueOnce(row("*2", "base", rights));
      expect(await run("add_user_group", input)).toContain("No group added");
    }
    expect(command.mock.calls.every(([c]) => c.includes("group print as-value"))).toBe(true);
    command.mockClear();
    command
      .mockResolvedValueOnce(row("*2", "base", src))
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*3")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(row("*3", "ops", `!${src}`));
    expect(await run("add_user_group", input)).toContain("verified *3");
    expect(command.mock.calls[2]?.[0]).toContain(
      `policy=!${src.replaceAll(";", ",")} copy-from=*2`,
    );
  } finally {
    version.major = 7;
  }
});
test("local group permissions and ID lists respect RouterOS 6 and 7.17", async () => {
  version.minor = 17;
  for (const name of ["add_user_group", "update_user_group"])
    expect(await run(name, { name: "lab", policy: ["!tikapp"] })).toContain("Unsupported legacy");
  version.major = 6;
  try {
    for (const name of ["add_user_group", "update_user_group"])
      for (const policy of ["rest-api", "!rest-api"])
        expect(await run(name, { name: "lab", policy: [policy] })).toContain("RouterOS 6");
    expect(
      await run("reset_routeros_properties", {
        menu: "/user/group",
        id: "*A",
        properties: { name: "lab", skin: "default", comment: "", policy: "read" },
      }),
    ).toContain("lacks user group reset");
    expect(command).not.toHaveBeenCalled();
    for (const tool of ["list_users", "list_user_groups"]) {
      command.mockResolvedValueOnce(".id=*2;name=lab");
      expect(await run(tool, { show_ids: true, name_filter: "lab" })).toContain("*2");
      const q = command.mock.calls.at(-1)?.[0];
      expect(q).toContain('print as-value where name~"lab"');
      expect(q).toContain('".id="');
      expect(q).not.toMatch(/show-ids|password|secret/);
    }
  } finally {
    version.major = 7;
  }
});

test("group grants and revocations are separate entries, and absent grants default to none", async () => {
  const group = { name: "lab" };
  command.mockResolvedValue("");
  await run("add_user_group", group);
  expect(command.mock.calls[0]![0]).toBe('/user group add name=lab policy=""');
  await run("add_user_group", {
    ...group,
    policy: ["read", "!write"],
    skin: "default",
    comment: "lab",
  });
  expect(command.mock.calls[2]![0]).toBe(
    "/user group add name=lab policy=read,!write skin=default comment=lab",
  );
  await run("update_user_group", { ...group, policy: ["!read"] });
  expect(command.mock.calls[4]![0]).toContain("/user group set numbers=$uid policy=!read");
});
test.each(["add_user_group", "update_user_group"])(
  "%s rejects conflicting and unsupported group policies before sending a write",
  async (name) => {
    for (const policy of [["write", "!write"], ["!read", "read"], ["dude"], ["!tikapp"]]) {
      expect(await run(name, { name: "lab", policy })).toMatch(/^Error:/);
    }
    for (const policy of [["!"], ["read,write"], ["unknown"], ["!!read"]]) {
      await expect(run(name, { name: "lab", policy })).rejects.toThrow();
    }
    expect(command).not.toHaveBeenCalled();
  },
);
test("disabled account creation emits all fields and handles password errors without echoing arguments", async () => {
  const input = {
    name: "lab",
    password: "sample-only",
    group: "read",
    address: "192.0.2.1/32",
    inactivity_policy: "logout",
    inactivity_timeout: "60001ms",
    comment: "lab",
    disabled: true,
  };
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("failure: password=sample-only");
  expect(await run("add_user", input)).not.toContain(input.password);
  expect(command.mock.calls[1]![0]).toBe(
    ":put [/user add name=lab password=sample-only group=*F address=192.0.2.1/32 inactivity-policy=logout inactivity-timeout=60001ms comment=lab disabled=yes]",
  );
  for (const name of ["add_user", "update_user"]) {
    command.mockResolvedValueOnce("*F").mockRejectedValueOnce(new Error(input.password));
    const result = await run(name, input);
    expect(result).toContain("unconfirmed");
    expect(result).not.toContain(input.password);
    for (const inactivity_timeout of ["60", "0:01", "60.5s", "23:59:59.999", "1d"]) {
      command.mockResolvedValueOnce("*F").mockResolvedValueOnce("");
      await run(name, { ...input, inactivity_timeout });
      expect(command.mock.calls.at(-1)![0]).toContain(`inactivity-timeout=${inactivity_timeout}`);
    }
    for (const inactivity_timeout of ["59.999s", "1d1ms", "1d0.5s", "60s1us", "60.0001s"])
      await expect(run(name, { ...input, inactivity_timeout })).rejects.toThrow();
  }
});
test("special-login copies verify user, port, channel and explicit disabled state", async () => {
  const input = {
    user: "serial user",
    port: "serial1",
    channel: 0,
    disabled: true,
    copy_from: "*2",
  };
  const add = () => run("add_special_login", input);
  command.mockResolvedValueOnce("0");
  expect(await add()).toContain("Source");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockClear();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1");
  expect(await add()).toContain("verified *F");
  expect(command.mock.calls.map(([c]) => c)).toEqual([
    "/special-login print count-only where .id=*2",
    ':put [/special-login add user="serial user" channel=0 port=serial1 disabled=yes copy-from=*2]',
    "/special-login print count-only where .id=*F",
    '/special-login print count-only where .id=*F and user="serial user" and port=serial1 and channel=0 and disabled=yes',
  ]);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0");
  expect(await add()).toContain("does not match");
  await expect(run("add_special_login", { ...input, channel: 4294967296 })).rejects.toThrow();
});
test("special-login removal refuses ambiguity and targets only the resolved binding", async () => {
  const user = "serial user";
  const remove = (id?: string) => run("remove_special_login", { user, id });
  command.mockResolvedValueOnce("*2;*4").mockResolvedValueOnce("").mockResolvedValueOnce("*3");
  expect(await remove()).toContain("one matching binding");
  expect(await remove("*4")).toContain("not found");
  expect(await remove("*4")).toContain("one matching binding");
  expect(command.mock.calls.every(([c]) => c.startsWith(":put [/special-login find where"))).toBe(
    true,
  );
  command.mockClear();
  command.mockResolvedValueOnce("*4").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await remove("*4")).toContain("unconfirmed");
  expect(command.mock.calls.map(([c]) => c)).toEqual([
    ':put [/special-login find where user="serial user" and .id=*4]',
    "/special-login remove numbers=*4",
    "/special-login print count-only where .id=*4",
  ]);
});
test("special-login list aliases retain IDs on RouterOS 6", async () => {
  version.major = 6;
  try {
    for (const name of ["list_special_login", "list_special_logins"]) {
      await run(name, {});
      const line = command.mock.calls.at(-1)![0];
      expect(line).toContain("/special-login print as-value");
      expect(line).toContain('".id="');
      expect(line).not.toContain("show-ids");
    }
  } finally {
    version.major = 7;
  }
});
test("script copies require review, preserve caller checks and compare the stored code on-device", async () => {
  const input = { name: "lab", copy_from: "*B", confirm_scripts: true };
  for (const args of [
    { name: "lab" },
    { ...input, confirm_scripts: false },
    { ...input, dont_require_permissions: true },
  ])
    expect(await run("add_script", args)).toContain("Error:");
  await expect(run("add_script", { ...input, copy_from: "*1;:put" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const ok of [true, false]) {
    command.mockClear();
    for (const reply of ["1", "0", "*C", "*C", "1", "1", String(ok)])
      command.mockResolvedValueOnce(reply);
    expect(await run("add_script", input)).toContain(ok ? "Created and verified" : "unconfirmed");
    expect(command.mock.calls[2]![0]).toBe(
      ":put [/system script add name=lab policy=read dont-require-permissions=no copy-from=*B]",
    );
    expect(command.mock.calls[5]![0]).toContain(
      "where .id=*C and name=lab and policy=read and dont-require-permissions=no",
    );
    expect(command.mock.calls[6]![0]).toContain(
      "get $src source]=[/system script get $dst source]) && ([/system script get $src owner]=[/system script get $dst owner]",
    );
    expect(command.mock.calls.some(([line]) => /script run|print detail/.test(line))).toBe(false);
  }
});
test("script edits bind the original ID, accept explicit empties and omit source from activity history", async () => {
  const { auditOutput } = await import("../src/observability/event");
  const input = {
    name: "lab",
    new_name: "next",
    owner: "ops team",
    source: ':put "private-lab"',
    unset: ["policy", "comment"],
  };
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await run("update_script", input)).toContain("verified on *F");
  expect(command.mock.calls[1]![0]).toContain(
    '/system script set numbers=*F name=next source=":put \\"private-lab\\"" owner="ops team" policy=""',
  );
  expect(command.mock.calls[2]![0]).toContain(
    'where .id=*F and name=next and owner="ops team" and !comment and policy=""',
  );
  for (const [text] of command.mock.calls)
    expect(redactAuditText(text)).not.toContain("private-lab");
  for (const name of ["add_script", "update_script"]) {
    expect(JSON.stringify(auditArguments(name, input, false))).not.toContain("private-lab");
    expect(auditOutput(name, input, input.source, false)).not.toContain("private-lab");
  }
  command.mockResolvedValueOnce("*A;*B");
  expect(await run("update_script", input)).toContain("one matching");
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("update_script", { name: "lab", owner: "", source: "" })).toContain(
    "unconfirmed",
  );
  expect(command.mock.calls.at(-2)![0]).toContain('source="" owner=""');
});
test("RouterOS 6 projects scheduler IDs and metadata on-device", async () => {
  version.major = 6;
  try {
    command.mockResolvedValueOnce(".id=*1;name=job");
    expect(await run("list_schedulers", { show_ids: true, exact_name: "job" })).toContain("*1");
    const read = command.mock.lastCall![0];
    expect(read).toContain('/system scheduler print as-value where name="job"');
    expect(read).toContain('".id="');
    expect(read).not.toMatch(/on-event|proplist|show-ids/);
  } finally {
    version.major = 7;
  }
});
test("script IDs can be listed without reading source", async () => {
  command.mockResolvedValueOnce('*1 name="lab" owner="ops"');
  expect(await run("list_scripts", { show_ids: true, name_filter: "lab" })).toContain("*1");
  const read = command.mock.calls[0]![0];
  expect(read).toContain("show-ids proplist=name,owner,policy");
  expect(read).not.toContain("source");
  command.mockResolvedValueOnce("*F name=lab");
  expect(await run("list_scripts", { show_ids: true, exact_name: "lab" })).toContain("*F");
  expect(command.mock.lastCall?.[0]).toContain('where name="lab"');
});
test("dedicated script creation records explicit fields without executing the script", async () => {
  await run("add_script", {
    name: "audit",
    source: ":nothing",
    comment: "lab",
    policy: "read",
    dont_require_permissions: true,
  });
  expect(command.mock.calls[0]![0]).toBe(
    '/system script add name=audit source=":nothing" policy=read comment=lab dont-require-permissions=yes',
  );
  expect(command.mock.calls.some(([line]) => line.includes("script run"))).toBe(false);
});
test("dedicated add descriptions and audit bindings use the registered creation inputs", async () => {
  const describeAdd = async (menu: string) =>
    JSON.parse(z.string().parse(await run("describe_routeros_fields", { menu, operation: "add" })));
  for (const menu of Object.keys(dedicatedAddFields)) {
    const path = `${menu}/add`;
    const name = dedicatedOperations.get(path)!;
    const schema = tools.get(name)!.inputSchema!;
    const info = await describeAdd(menu);
    expect(info.add.tool, menu).toBe(name);
    expect(info.edit).toBeUndefined();
    expect(rowAddFields[menu]).toBeUndefined();
    for (const field of info.fields)
      expect(Object.hasOwn(schema, field.input_key), `${menu} ${field.name}`).toBe(true);
    expect(bindings(path, [])[0]?.fields).toEqual(
      info.fields.map((field: { name: string }) => field.name),
    );
  }
  expect((await describeAdd("/ip/cloud/back-to-home-file")).add).toMatchObject({
    fixed_arguments: { action: "add" },
    required_inputs: ["path", "expires"],
  });
  for (const [menu, name] of [
    ["/container", "cmd"],
    ["/file", "contents"],
    ["/ip/cloud/back-to-home-user", "private-key"],
  ] as const)
    expect((await describeAdd(menu)).fields).toContainEqual(
      expect.objectContaining({ name, sensitive: true }),
    );
  const netinstall = bindings("/tool/netinstall/add", [])[0]!;
  expect(netinstall.tool).toBe("stage_routeros_service");
  expect(netinstall.fields).toContain("place-before");
  expect(netinstall.fields).not.toContain("disabled");
  expect(command).not.toHaveBeenCalled();
});
test("PIM-SM v7.25+ rejects unsupported template comments before copying", async () => {
  const input = {
    instance: "default",
    interfaces: "ether2",
    comment: "unsupported",
    copy_from: "*A",
  };
  expect(await run("add_pimsm_interface_template", input)).toContain("do not accept comment");
  expect(command).not.toHaveBeenCalled();
  version.minor = 24;
  await run("add_pimsm_interface_template", { ...input, copy_from: undefined });
  expect(command.mock.calls[0]?.[0]).toContain(" comment=unsupported");
});

test.each([
  [
    "/system/script/set",
    "update_script",
    "numbers comment name owner policy dont-require-permissions source",
  ],
  [
    "/system/scheduler/set",
    "update_scheduler",
    "numbers comment days disabled interval name on-event policy start-date start-time",
  ],
  ["/system/script/environment/set", "apply_routeros_row_operation", "numbers value"],
  ["/certificate/crl/set", "configure_routeros_list_source", "numbers url"],
  [
    "/zerotier/controller/member/set",
    "manage_zerotier_membership",
    "numbers bridge comment disabled ip-address name network zt-address",
  ],
])("%s exposes its supported set arguments in the audit", (path, tool, fields) => {
  expect(cliToolForQuery(path)).toBe(tool);
  expect(bindings(path, []).find((b) => b.tool === tool)?.fields).toEqual(fields.split(" "));
});

test("ZeroTier membership discovery separates replacement fields and authorization", async () => {
  const menu = "/zerotier/controller/member";
  for (const operation of ["set", "edit"]) {
    const info = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation })),
    );
    expect(info.edit).toMatchObject({
      tool: "manage_zerotier_membership",
      selector_key: "id",
      fixed_arguments: { action: "set" },
      authorization_tool: "manage_zerotier_member",
    });
    expect(info.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "network", input_key: "new_network" }),
        expect.objectContaining({ name: "zt-address", input_key: "new_zt_address" }),
      ]),
    );
    const auth = JSON.parse(
      z
        .string()
        .parse(await run("describe_routeros_fields", { menu, operation, field: "authorized" })),
    );
    expect(auth.edit.tool).toBe("manage_zerotier_member");
    expect(auth.edit.selector_key).toBeUndefined();
    expect(auth.fields).toMatchObject([{ name: "authorized", input_key: "authorized" }]);
  }
  for (const command of ["/set *A authorized=no", "/edit *A value-name=authorized"])
    expect(cliToolForQuery(menu + command)).toBe("manage_zerotier_member");
  expect(
    bindings(`${menu}/set`, []).find((b) => b.tool === "manage_zerotier_member")?.fields,
  ).toEqual(["numbers", "authorized"]);
});

test.each(["gre6", "6to4", "eoipv6", "ipipv6"])(
  "IPsec for %s uses the dedicated tunnel setter",
  async (type) => {
    const menu = `/interface/${type}`;
    const tool = "update_ipv6_tunnel",
      field = "ipsec-secret";
    const lookup = async (field?: string) =>
      JSON.parse(
        z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field })),
      );
    expect((await lookup()).edit).toMatchObject({
      tool: "edit_routeros_item",
      alternative: { fields: [field], tool, selector: "name", fixed_arguments: { type } },
    });
    const details = await lookup(field);
    expect(details.edit).toMatchObject({ tool, selector_key: "name", fixed_arguments: { type } });
    expect(details.fields).toMatchObject([
      { name: field, input_key: "ipsec_secret", sensitive: true, can_unset: true },
    ]);
    expect(bindings(`${menu}/set`, []).find((b) => b.tool === tool)?.fields).toEqual([
      "numbers",
      field,
    ]);
    expect(cliToolForQuery(`${menu} set lab ipsec-secret=fixture`)).toBe(tool);
    expect(await run("describe_routeros_fields", { menu, operation: "edit", field })).toMatch(
      /^Error:/,
    );
    const input = {
      ...details.edit.fixed_arguments,
      name: "lab",
      new_name: "next",
      disabled: true,
      ipsec_secret: "fixture-value",
    };
    expect(JSON.stringify(auditArguments(tool, input, false))).not.toContain(input.ipsec_secret);
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
    expect(await run(tool, input)).toContain("without reading");
    expect(command.mock.calls[1]?.[0]).toBe(
      `/interface ${type} set [find name="lab"] name=next ipsec-secret=fixture-value disabled=yes`,
    );
    expect(command.mock.calls[2]?.[0]).toBe(
      `/interface ${type} print count-only where name=next and disabled=yes and ipsec-secret~"."`,
    );
  },
);
test.each(["gre", "ipip", "eoip", "gre6", "ipipv6", "eoipv6", "6to4"])(
  "pin %s key removal to a single stopped tunnel",
  async (type) => {
    const ipv4 = ["gre", "ipip", "eoip"].includes(type);
    const tool = ipv4 ? `update_${type}_tunnel` : "update_ipv6_tunnel";
    const args = { name: "lab tunnel", ...(ipv4 ? {} : { type }), unset: ["ipsec_secret"] };
    for (const key of ["ipsec", "ipsec-s", "ipsec_secre"])
      await expect(run(tool, { ...args, unset: [key] })).rejects.toThrow();
    for (const extra of [
      { disabled: false },
      { ipsec_secret: "private" },
      { unset: ["ipsec-secret", "keepalive"] },
      { unset: ["keepalive"], keepalive: "2s,3" },
    ])
      expect(await run(tool, { ...args, ...extra })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("*1;*2")
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("skipped")
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("true");
    expect(await run(tool, args)).toMatch(/^Error:/);
    expect(await run(tool, args)).toContain("stopped");
    expect(await run(tool, { ...args, unset: ["ipsec-secret"] })).toContain("remains disabled");
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      `/interface ${type} set numbers=*A !ipsec-secret;`,
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      'find where .id=*A and name="lab tunnel" and disabled=yes and !dynamic and !running and !ipsec-secret',
    );
  },
);
test("tunnel writes never relay a secret from a device or transport failure", async () => {
  const input = { type: "gre6", name: "lab", ipsec_secret: "private-fixture", disabled: true };
  await expect(run("update_ipv6_tunnel", { ...input, ipsec_secret: "" })).rejects.toThrow();
  expect(await run("update_ipv6_tunnel", { ...input, unset: ["ipsec_secret"] })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("update_ipv6_tunnel", input)).toContain("Expected one");
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error(input.ipsec_secret));
  const changed = await run("update_ipv6_tunnel", input);
  expect(changed).toContain("unconfirmed");
  expect(changed).not.toContain(input.ipsec_secret);
  command.mockResolvedValueOnce(`failure: ${input.ipsec_secret}`);
  const created = await run("create_ipv6_tunnel", { ...input, remote_address: "2001:db8::1" });
  expect(created).toContain("rejected");
  expect(created).not.toContain(input.ipsec_secret);
  expect(command).toHaveBeenCalledTimes(4);
});

test("Opal password is a sensitive field only for the dedicated activation tool", async () => {
  const name = "enable_disk_self_encryption";
  const field = "self-encryption-password";
  const menu = "/disk";
  expect(tools.get(name)?.annotations).toEqual((await import("../src/core/registry")).DANGEROUS);
  expect(cliToolForQuery("/disk set sata1 self-encryption-password=example")).toBe(name);
  expect(bindings("/disk/set", [])).toContainEqual(
    expect.objectContaining({ tool: name, fields: ["numbers", field] }),
  );
  const result = await run("describe_routeros_fields", { menu, operation: "set", field });
  expect(JSON.parse(z.string().parse(result))).toMatchObject({
    edit: { tool: name, selector_key: "slot" },
    fields: [{ input_key: "self_encryption_password", sensitive: true }],
  });
  for (const operation of ["add", "edit", "unset"])
    expect(await run("describe_routeros_fields", { menu, operation, field })).toMatch(/^Error:/);
  const schema = z.object(tools.get(name)!.inputSchema!);
  const input = { id: "*2", slot: "nvme1", serial: "ABC", self_encryption_password: "private-lab" };
  expect(schema.parse(input)).toMatchObject(input);
  for (const invalid of [
    { id: "1" },
    { serial: "-" },
    { serial: " " },
    { slot: "a;b" },
    { self_encryption_password: " " },
    { self_encryption_password: "a\nb" },
  ])
    expect(schema.safeParse({ ...input, ...invalid }).success).toBe(false);
  for (const broad of [true, false]) {
    expect(JSON.stringify(auditArguments(name, input, broad))).not.toContain("private-lab");
    expect(
      JSON.stringify(auditArguments("invoke_tool", { name, arguments: input }, broad)),
    ).not.toContain("private-lab");
  }
  expect(command).not.toHaveBeenCalled();
});

test("failure flags use dedicated RAID maintenance, leaving sharing and disk type separate", async () => {
  const name = "set_raid_member_failed";
  const menu = "/disk";
  const describe = async (field?: string) =>
    JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field })),
    );
  expect(tools.get(name)?.annotations).toEqual((await import("../src/core/registry")).DANGEROUS);
  expect(cliToolForQuery("/disk set nvme1 raid-member-failed=yes")).toBe(name);
  expect(cliToolForQuery("/disk/set numbers=*1 raid-member-failed=no")).toBe(name);
  expect(cliToolForQuery("/disk/set numbers=*1 type=hardware")).toBe("set_disk");
  expect(bindings("/disk/set", [])).toContainEqual(
    expect.objectContaining({ tool: name, fields: ["numbers", "raid-member-failed"] }),
  );
  expect((await describe()).edit.additional_alternatives).toContainEqual({
    tool: name,
    selector: "slot",
    fields: ["raid-member-failed"],
  });
  expect(await describe("raid-member-failed")).toMatchObject({
    edit: { tool: name, selector_key: "slot" },
    fields: [{ input_key: "raid_member_failed" }],
  });
  expect(await describe("type")).toMatchObject({
    edit: { tool: "set_disk" },
    fields: [{ input_key: "type" }],
  });
  expect(command).not.toHaveBeenCalled();
});

test("disk sharing uses its own tool, while disk secrets are set-only", async () => {
  const menu = "/disk";
  const lookup = async (operation: string, field?: string) =>
    run("describe_routeros_fields", { menu, operation, field });
  const info = JSON.parse(z.string().parse(await lookup("set")));
  const alternate = info.edit.alternative;
  expect(alternate).toMatchObject({ tool: "share_disk", selector: "slot" });
  const schema = tools.get("share_disk")!.inputSchema!;
  const keys = Object.keys(schema).filter(
    (k) => !["slot", "smb_users", "smb_share_name"].includes(k),
  );
  expect(new Set(alternate.fields)).toEqual(new Set(keys.map((k) => k.replaceAll("_", "-"))));
  expect(bindings("/disk/set", []).find((b) => b.tool === "share_disk")?.fields).toEqual([
    "numbers",
    ...alternate.fields,
  ]);
  for (const key of keys) {
    const field = key.replaceAll("_", "-");
    expect(cliToolForQuery(`/disk set usb1 ${field}=value`)).toBe("share_disk");
    const details = JSON.parse(z.string().parse(await lookup("set", field)));
    expect(details.edit).toMatchObject({ tool: "share_disk", selector_key: "slot" });
    expect(details.fields).toMatchObject([
      { name: field, input_key: key, sensitive: key.endsWith("password") },
    ]);
    if (key.endsWith("password")) expect(await lookup("edit", field)).toMatch(/^Error:/);
    else expect(cliToolForQuery(`/disk/edit value-name=${field}`)).toBe("share_disk");
  }
  for (const field of ["smb-password", "nvme-tcp-password", "encryption-key", "sshfs-password"]) {
    expect(info.fields).toContainEqual(expect.objectContaining({ name: field, sensitive: true }));
    expect(await lookup("edit", field)).toMatch(/^Error:/);
  }
  expect(info.fields).toContainEqual(
    expect.objectContaining({ name: "slot", input_key: "new_slot" }),
  );
});

test.each([
  ["/container/config", "password"],
  ["/container/envs", "value"],
  ["/interface/dot1x/client", "password"],
  ["/interface/eoip", "ipsec-secret"],
  ["/interface/gre", "ipsec-secret"],
  ["/interface/ipip", "ipsec-secret"],
  ["/interface/l2tp-server/server", "ipsec-secret"],
  ["/interface/pppoe-client", "password"],
  ["/interface/vrrp", "password"],
  ["/interface/wireguard/peers", "preshared-key private-key"],
  ["/interface/wireguard", "private-key"],
  ["/ip/hotspot/user", "otp-secret password"],
  ["/ip/ipsec/identity", "key password remote-key secret"],
  ["/ip/ipsec/peer", "ppk-secret"],
  ["/mpls/ldp/neighbor", "tcp-md5-key"],
  ["/ppp/secret", "password"],
  ["/radius", "secret"],
  ["/tool/e-mail", "password"],
  ["/tool/sms", "secret sim-pin"],
  ["/tr069-client", "connection-request-password password"],
  ["/user-manager/user", "otp-secret password"],
  ["/user", "password"],
])(
  "%s routes set-only inputs to the dedicated writer without exposing secrets",
  async (menu, fields) => {
    const spec = dedicatedEditFields[menu]!;
    const selector = spec.selector;
    const tool = dedicatedOperations.get(`${menu}/set`)!;
    for (const field of fields.split(" ")) {
      const info = JSON.parse(
        z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field })),
      );
      const sensitive = !["key", "remote-key"].includes(field);
      expect(info.fields).toMatchObject([{ name: field, sensitive }]);
      expect(await run("describe_routeros_fields", { menu, operation: "edit", field })).toMatch(
        /^Error:/,
      );
      const key = info.fields[0].input_key;
      const value =
        field === "otp-secret"
          ? "JBSWY3DPEHPK3PXP"
          : field === "sim-pin"
            ? "0197"
            : field === "preshared-key" || field === "private-key"
              ? "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="
              : "fixture-value";
      const args = {
        ...spec.fixed,
        ...(selector ? { [selector]: selector === "name" ? "lab" : "*A" } : {}),
        confirm: true,
        reason: "test fixture",
        ...(menu === "/ip/hotspot/user" ? { confirm_current_name: "lab" } : {}),
        [key]: value,
      };
      command.mockClear().mockImplementation(async (cmd) => {
        if (cmd.startsWith(":local ids [/container envs")) return "1\n*A";
        if (cmd.includes("count-only")) return "1";
        if (cmd.startsWith(":put [")) return "*A";
        if (cmd.includes(" print")) return "*A name=lab disabled=yes";
        return "";
      });
      const result = await run(tool, args);
      expect(
        command.mock.calls.some(
          ([cmd]) =>
            cmd.includes(" set ") &&
            (cmd.includes(` ${field}=${value}`) || cmd.includes(` ${field}="${value}"`)),
        ),
        field,
      ).toBe(true);
      if (sensitive) {
        expect(JSON.stringify(result)).not.toContain(value);
        expect(JSON.stringify(auditArguments(tool, args, false))).not.toContain(value);
      }
    }
  },
);

test.each(["cmd", "devices", "entrypoint", "env", "healthcheck-cmd", "shell"])(
  "container %s discovery matches the stopped-container setter",
  async (field) => {
    const key = field.replaceAll("-", "_");
    expect(
      await run("describe_routeros_fields", { menu: "/container", operation: "edit", field }),
    ).toMatch(/^Error:/);
    const info = JSON.parse(
      z
        .string()
        .parse(
          await run("describe_routeros_fields", { menu: "/container", operation: "set", field }),
        ),
    );
    expect(info.edit).toMatchObject({ tool: "update_container", selector_key: "id" });
    expect(info.fields).toMatchObject([
      { name: field, input_key: key, sensitive: field !== "devices" },
    ]);
    expect(command).not.toHaveBeenCalled();
    const input = { id: "*A", [key]: "fixture" };
    const { auditArguments } = await import("../src/observability/event");
    if (field !== "devices")
      expect(JSON.stringify(auditArguments("update_container", input, false))).not.toContain(
        "fixture",
      );
    command
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("");
    await run("update_container", input);
    expect(command.mock.calls[2]?.[0]).toBe(`/container set numbers=*A ${field}=fixture`);
  },
);

test("certificate trust uses a separate singleton tool and current-defaults stays read-only", async () => {
  const menu = "/certificate/settings",
    tool = "configure_builtin_trust_store";
  const describe = (field?: string) =>
    run("describe_routeros_fields", { menu, operation: "set", field });
  expect(cliToolForQuery("/certificate settings set builtin-trust-store=dns")).toBe(tool);
  expect(cliToolForQuery("/certificate settings set crl-store=ram")).toBe(
    "configure_routeros_settings",
  );
  expect(bindings(`${menu}/set`, []).find((b) => b.tool === tool)?.fields).toEqual([
    "builtin-trust-store",
  ]);
  expect(JSON.parse(z.string().parse(await describe())).alternative.tool).toBe(tool);
  const detail = JSON.parse(z.string().parse(await describe("builtin-trust-store")));
  expect(detail.edit.tool).toBe(tool);
  expect(detail.fields[0].input_key).toBe("builtin_trust_store");
  expect(await describe("current-defaults")).toMatch(/^Error:/);
  expect(
    await run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { "builtin-trust-store": "all" },
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test.each([
  ["/interface/bridge", "hello-time", "string"],
  ["/interface/vlan", "l3-hw-offloading", "boolean"],
  ["/ip/firewall/filter", "hw-offload", "boolean"],
  ["/ip/route", "suppress-hw-offload", "boolean"],
  ["/ipv6/route", "suppress-hw-offload", "boolean"],
  ["/routing/bfd/configuration", "keyring", "string"],
  ["/interface/ethernet/switch/rule", "new-qos-profile", "string"],
  ["/interface/ethernet/switch/rule", "new-vrf", "string"],
  ["/interface/ethernet/switch/rule", "cpu-high-priority", "boolean"],
  ["/interface/ethernet/switch/rule", "keep-qos-fields", "boolean"],
] as const)("discovers %s %s on add and set only when offered", async (menu, field, type) => {
  const describe = tools.get("describe_routeros_fields")!;
  for (const operation of ["add", "set"]) {
    const path = `${menu}/${operation}`;
    const tool = dedicatedOperations.get(path);
    expect(bindings(path, []).find((b) => b.tool === tool)?.fields).toContain(field);
    for (const advertised of [true, false]) {
      command.mockResolvedValueOnce(
        `self ${operation} cmd\nchild ${field}${advertised ? "" : "-status"} arg`,
      );
      const input = z.object(describe.inputSchema!).parse({ menu, operation, field, live: true });
      const result = await describe.handler(input as never, { ...ctx, tools: registry });
      const info = JSON.parse(z.string().parse(result));
      expect((info.add ?? info.edit).tool).toBe(tool);
      expect(info.fields).toMatchObject([
        {
          name: field,
          input_key: field.replaceAll("-", "_"),
          type,
          advertised,
          input_schema: { type },
        },
      ]);
    }
  }
  expect(command.mock.calls.every(([cmd]) => cmd.startsWith("/console inspect "))).toBe(true);
  expect(await run("describe_routeros_fields", { menu, operation: "edit", field })).toMatch(
    /^Error:/,
  );
});

test("dedicated set discovery agrees with audited selectors and tool schemas", async () => {
  for (const [menu, spec] of Object.entries(dedicatedEditFields)) {
    const path = `${menu}/set`;
    const tool = dedicatedOperations.get(path);
    const binding = bindings(path, []).find((b) => b.tool === tool);
    if (!spec.values) throw new Error(`Missing writable fields for ${menu}`);
    const info = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "set" })),
    );
    expect(info.edit, path).toMatchObject({ menu, tool });
    const schema = tools.get(tool!)!.inputSchema!;
    const expected = [...spec.values.split(" "), ...(spec.setOnly?.split(" ") ?? [])];
    expect(
      info.fields.map((f: { name: string }) => f.name),
      path,
    ).toEqual(expected);
    expect(binding?.fields, path).toEqual([...(spec.selector ? ["numbers"] : []), ...expected]);
    expect(expected.includes("disabled"), path).toBe(Object.hasOwn(schema, "disabled"));
    for (const field of info.fields) {
      if (tool === "configure_poe_settings") {
        expect(field.input_key).toBe(`properties.${field.name}`);
        expect(Object.hasOwn((schema.properties as z.ZodObject).shape, field.name)).toBe(true);
      } else expect(Object.hasOwn(schema, field.input_key), `${path} ${field.name}`).toBe(true);
    }
  }
});

test.each([
  ["configuration.chains", "chains", "0,7"],
  ["configuration.tx-chains", "configuration_tx_chains", "4,6"],
  ["aaa.password-format", "aaa_password_format", "MAC"],
  ["configuration.manager", "configuration_manager", "capsman-or-local"],
  ["security.multi-passphrase-group", "security_multi_passphrase_group", "staff"],
])("Wi-Fi override %s can be set by name and cleared by stable ID", async (field, input, value) => {
  const menu = "/interface/wifi";
  for (const operation of ["set", "edit", "unset"]) {
    const info = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation, field })),
    );
    expect(info.fields).toMatchObject([{ name: field, can_unset: true }]);
    if (operation !== "unset") {
      expect(info.edit.tool).toBe("update_wireless_interface");
      expect(info.fields[0].input_key).toBe(input);
    }
    if (field === "aaa.password-format") expect(info.fields[0].sensitive).toBe(false);
  }
  command.mockResolvedValue("1");
  await run("update_wireless_interface", { driver: "wifi", name: "lab", [input]: value });
  expect(command.mock.calls.some(([cmd]) => cmd.includes(` ${field}=${value}`))).toBe(true);
  command.mockResolvedValueOnce("accepted");
  const target = { menu, id: "*A", confirm_target: `${menu} *A` };
  expect(await run("edit_routeros_item", { ...target, unset: [field] })).toContain(
    "Unset accepted",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    `/interface wifi unset numbers=*A value-name=${field}`,
  );
});

test.each([
  [17, 2],
  [25, 3],
  [26, 0],
])(
  "Wi-Fi reset on 7.%i.%i retains name checks without resending the name on 7.17.2",
  async (minor, patch) => {
    version.minor = minor;
    version.patch = patch;
    const menu = "/interface/wifi";
    const id = "*A",
      properties = { name: "lab", disabled: true, "configuration.chains": "0,7" };
    const row = {
      ...properties,
      ".id": id,
      running: false,
      dynamic: false,
      "configuration.chains": ["0", "7"],
    };
    command.mockImplementation(async (c) => {
      if (c.includes("/console inspect"))
        return "self reset cmd\nchild numbers arg\nchild name arg\nchild disabled arg\nchild configuration.chains arg\nchild security.passphrase arg\nchild security.eap-password arg";
      if (c.includes(" get number=")) return JSON.stringify(row);
      if (c.includes(" reset numbers=")) return "";
      throw new Error(c);
    });
    const req = { menu, id, properties };
    const plan = JSON.parse(z.string().parse(await run("reset_routeros_properties", req)));
    expect(plan.command).toContain('and name="lab"');
    const result = await run("reset_routeros_properties", {
      ...req,
      confirm_target: plan.confirm_target,
    });
    expect(result).toContain("verified");
    const write = command.mock.calls.find(([c]) => c.includes(" reset numbers="))![0];
    expect(write).toContain('and name="lab"');
    expect(write.split(" reset numbers=")[1]!.includes(" name=lab")).toBe(minor !== 17);
  },
);

const wifiOptions = {
  "rx-chains": "2,0",
  "max-sta-count": 20,
  "frame-lifetime": "125ms",
  "disconnect-timeout": "1500ms",
  "hw-retries": 0,
  "hw-protection-threshold": 1234,
  "multicast-helper": "dhcp",
  "guard-interval": "long",
  "keepalive-frames": "disabled",
  "load-balancing-group": "west",
};
const wifiSaved = {
  ...wifiOptions,
  "rx-chains": ["0", "2"],
  "frame-lifetime": "00:00:00.125",
  "disconnect-timeout": "00:00:01.5",
};
const wifiProfile = "/interface/wifi/configuration";
const wifiTarget = { menu: wifiProfile, id: "*A", confirm_target: `${wifiProfile} *A` };
const wifiArgs = (prefix: string, op = "set") =>
  [`self ${op} cmd`, ...Object.keys(wifiOptions).map((k) => `child ${prefix}${k} arg`)].join("\n");

test("Wi-Fi profiles expose driver types for add and set without enabling reset or editor writes", async () => {
  for (const operation of ["add", "set"]) {
    const describe = async (field: string) =>
      JSON.parse(
        (await run("describe_routeros_fields", { menu: wifiProfile, operation, field })) as string,
      ).fields[0];
    expect(await describe("max-sta-count")).toMatchObject({
      type: "integer",
      input_schema: { minimum: 1 },
    });
    expect(await describe("guard-interval")).toMatchObject({
      type: "string",
      enum: ["any", "long"],
    });
    for (const [menu, prefix] of [
      [wifiProfile, ""],
      ["/interface/wifi", "configuration."],
    ] as const) {
      const keys = Object.keys(wifiOptions).map((key) => prefix + key);
      expect(bindings(`${menu}/${operation}`, []).flatMap((b) => b.fields)).toEqual(
        expect.arrayContaining(keys),
      );
      for (const action of ["edit", "reset"])
        expect(
          bindings(`${menu}/${action}`, [])
            .flatMap((b) => b.fields)
            .filter((k) => keys.includes(k)),
        ).toEqual([]);
    }
  }
});

test("Wi-Fi creation checks the stored driver override on the returned row", async () => {
  for (const profile of [true, false]) {
    const prefix = profile ? "" : "configuration.";
    if (!profile) command.mockResolvedValueOnce("1");
    command
      .mockResolvedValueOnce(wifiArgs(prefix, "add"))
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(JSON.stringify({ checked: true, [`${prefix}hw-retries`]: 0 }));
    const response = profile
      ? await run("add_routeros_item", {
          menu: wifiProfile,
          confirm_menu: wifiProfile,
          properties: { name: "lab", "hw-retries": 0 },
        })
      : await run("create_wireless_interface", {
          driver: "wifi",
          name: "lab",
          disabled: true,
          radio_mac: "02:00:00:00:05:29",
          configuration_hw_retries: 0,
        });
    expect(response).toContain("Created and verified *A");
    expect(command.mock.calls.at(-1)?.[0]).toContain("get number=*A values=config");
  }
});

test("Wi-Fi driver settings require exact operation and property matches before any write", async () => {
  for (const inspect of [
    "self add cmd\nchild configuration.rx-chains arg",
    "self set cmd\nchild configuration.rx-chains-status arg",
    "",
  ]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(inspect);
    expect(
      await run("update_wireless_interface", {
        driver: "wifi",
        name: "lab",
        ssid: "never",
        configuration_rx_chains: "0",
      }),
    ).toContain("No change sent");
  }
  command.mockResolvedValueOnce("self set cmd\nchild hw-retries arg");
  expect(
    await run("add_routeros_item", {
      menu: wifiProfile,
      confirm_menu: wifiProfile,
      properties: { name: "lab", "hw-retries": 0 },
    }),
  ).toContain("No change sent");
  for (const properties of [
    { "rx-chains": "4" },
    { "frame-lifetime": "1tick" },
    { "guard-interval": "short" },
    { "max-sta-count": 0 },
    { "hw-retries": -1 },
  ]) {
    expect(await run("edit_routeros_item", { ...wifiTarget, properties })).toMatch(/^Error:/);
  }
  expect(command.mock.calls.some(([c]) => / (add|set) /.test(c))).toBe(false);
});

test("Wi-Fi driver overrides use the radio ID and normalize native arrays and subsecond durations", async () => {
  const options = Object.fromEntries(
    Object.entries(wifiOptions).map(([k, v]) => [`configuration_${k.replaceAll("-", "_")}`, v]),
  );
  const saved = Object.fromEntries(
    Object.entries(wifiSaved).map(([k, v]) => [`configuration.${k}`, v]),
  );
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(wifiArgs("configuration."))
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(JSON.stringify({ checked: true, ...saved }));
  expect(
    await run("update_wireless_interface", { driver: "wifi", name: "lab", ...options }),
  ).toContain("overrides verified");
  expect(command.mock.calls[1]?.[0]).toContain("path=interface,wifi,set ");
  const written = command.mock.calls[3]?.[0];
  expect(written).toContain("/interface wifi set numbers=*A");
  for (const key of Object.keys(wifiOptions)) expect(written).toContain(`configuration.${key}=`);
  expect(command.mock.calls[4]?.[0]).toContain("/interface wifi get number=*A values=config");
});

test("Wi-Fi profiles confirm bare driver fields and flag omitted or rounded values", async () => {
  for (const [saved, ok] of [
    [wifiSaved, true],
    [{ ...wifiSaved, "rx-chains": [] }, false],
    [{ ...wifiSaved, "frame-lifetime": "00:00:00" }, false],
    [{}, false],
  ] as const) {
    command
      .mockResolvedValueOnce(wifiArgs(""))
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify({ checked: true, ...saved }));
    const result = await run("edit_routeros_item", { ...wifiTarget, properties: wifiOptions });
    expect(result).toContain(ok ? "Edit accepted" : "unconfirmed");
    expect(command.mock.calls[2]?.[0]).toContain("hw-retries=0");
    command.mockClear();
  }
});

test("Removing a radio override requires absence even if an empty mask was saved", async () => {
  for (const saved of ['{"checked":true,"configuration.rx-chains":[]}', "{}", '{"checked":true}']) {
    command
      .mockResolvedValueOnce(wifiArgs("configuration."))
      .mockResolvedValueOnce("accepted")
      .mockResolvedValueOnce(saved);
    const result = await run("edit_routeros_item", {
      menu: "/interface/wifi",
      id: "*A",
      confirm_target: "/interface/wifi *A",
      unset: ["configuration.rx-chains"],
    });
    expect(result).toContain(saved === '{"checked":true}' ? "removal verified" : "unconfirmed");
    expect(command.mock.calls[1]?.[0]).toContain("set numbers=*A !configuration.rx-chains");
    command.mockClear();
  }
});

test("Wi-Fi chain lists preserve explicit empty arrays separately from inherited masks", async () => {
  const iface = { driver: "wifi", name: "lab" };
  const empty = { chains: "", configuration_tx_chains: "" };
  await run("create_wireless_interface", {
    ...iface,
    ...empty,
    disabled: true,
    master_interface: "wifi1",
  });
  await run("update_wireless_interface", { ...iface, ...empty });
  await run("update_wireless_interface", { ...iface, unset: Object.keys(empty) });
  const writes = command.mock.calls
    .map(([c]) => c)
    .filter((c) => c.includes(" add ") || c.includes(" set "));
  expect(writes).toHaveLength(3);
  for (const cmd of writes.slice(0, 2))
    expect(cmd).toContain('configuration.chains="" configuration.tx-chains=""');
  expect(writes[2]).toContain("!configuration.chains !configuration.tx-chains");
});
test("Wi-Fi profiles validate array indices and installation before writing", async () => {
  const menu = "/interface/wifi/configuration";
  for (const properties of [{ chains: "0,8" }, { "tx-chains": "0,,1" }, { installation: "any" }]) {
    expect(
      await run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties }),
    ).toMatch(/^Error:/);
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { name: "lab", ...properties },
      }),
    ).toMatch(/^Error:/);
  }
  expect(command.mock.calls.some(([c]) => / (add|set) /.test(c))).toBe(false);
});
test.each([17, 20, 21, 26])("WiFi access schedules use the 7.%s weekday syntax", async (minor) => {
  version.minor = minor;
  command.mockResolvedValue("1");
  const input = { driver: "wifi", mac: "02:00:00:00:11:22", action: "reject", preview: true };
  const expected = minor < 21 ? "time=08:30-1d,mon,tue" : "time=08:30-1d days=mon,tue";
  for (const fields of [{ time: "08:30-1d", days: "mon,tue" }, { time: "08:30-1d,mon,tue" }]) {
    expect(await run("create_wireless_access_list", { ...input, ...fields })).toContain(expected);
  }
  const menu = "/interface/wifi/access-list";
  const request = { menu, id: "*A", confirm_target: `${menu} *A` };
  const bad = minor < 21 ? "08:30-1d" : "08:30-1d,mon,tue";
  expect(await run("edit_routeros_item", { ...request, properties: { time: bad } })).toContain(
    "Error:",
  );
  if (minor < 21) {
    expect(await run("edit_routeros_item", { ...request, unset: ["days"] })).toContain("Error:");
    expect(await run("edit_routeros_item", { ...request, properties: { days: "mon" } })).toContain(
      "Error:",
    );
  }
  expect(command.mock.calls.every(([c]) => !c.includes(" set "))).toBe(true);
});
test("7.17.2 guards Wi-Fi profile, interface and access overrides before sending any changes", async () => {
  version.minor = 17;
  version.patch = 2;
  const iface = { driver: "wifi", name: "lab" };
  const menu = "/interface/wifi";
  for (const [name, args] of [
    ["create_wireless_interface", { ...iface, mld_name: "mld1" }],
    ["update_wireless_interface", { ...iface, channel_afc: false }],
    ["update_wireless_interface", { ...iface, configuration_max_clients: 12 }],
    ["update_wireless_interface", { ...iface, unset: ["steering-transition-time"] }],
    [
      "create_wireless_access_list",
      { driver: "wifi", mac: "02:00:00:00:11:22", action: "reject", days: "sun" },
    ],
    [
      "create_wireless_security_profile",
      { driver: "wifi", name: "test", authentication: "owe", beacon_protection: "enabled" },
    ],
    [
      "edit_routeros_item",
      { menu, id: "*A", confirm_target: `${menu} *A`, unset: ["security.beacon-protection"] },
    ],
  ] as const)
    expect(await run(name, args)).toContain("7.17.2");
  for (const [section, field, val] of [
    ["channel", "reselect-time", "01:00"],
    ["configuration", "hw-protection-mode", "none"],
    ["configuration", "steering.transition-time", "5s"],
    ["configuration", "channel.preamble-puncturing", false],
    ["steering", "2g-probe-delay", false],
    ["interworking", "realms-raw", "test"],
    ["datapath", "traffic-processing", "on-cap"],
    ["security", "beacon-protection", "disabled"],
  ] as const) {
    const path = `${menu}/${section}`;
    const result = await run("edit_routeros_item", {
      menu: path,
      id: "*A",
      confirm_target: `${path} *A`,
      properties: { [field]: val },
    });
    expect(result, field).toContain("7.17.2");
  }
  expect(command.mock.calls.some(([c]) => / (add|set|unset) /.test(c))).toBe(false);
  await run("update_wireless_interface", {
    driver: "wireless",
    name: "wlan1",
    hw_protection_mode: "none",
  });
  expect(command.mock.calls.some(([c]) => c.includes(" hw-protection-mode=none"))).toBe(true);
});

test.each([
  ["security.passphrase", "wifi_passphrase"],
  ["security.eap-password", "wifi_eap_password"],
])("Wi-Fi %s maps to a protected setter input", async (field, input) => {
  const menu = "/interface/wifi";
  const info = JSON.parse(
    z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field })),
  );
  expect(info.edit).toMatchObject({
    tool: "update_wireless_interface",
    selector_key: "name",
    fixed_arguments: { driver: "wifi" },
  });
  expect(info.fields).toMatchObject([
    { name: field, sensitive: true, input_key: input, can_unset: false },
  ]);
  expect(await run("describe_routeros_fields", { menu, operation: "edit", field })).toMatch(
    /^Error:/,
  );
  expect(
    JSON.stringify(auditArguments(info.edit.tool, { [input]: "private-test" }, false)),
  ).not.toContain("private-test");
});

test("dedicated set discovery keeps additional inputs out of edit and generic writes", async () => {
  for (const [menu, field] of [
    ["/interface/lte", "pin"],
    ["/interface/wireless", "nv2-preshared-key"],
    ["/interface/wireless", "nv2-sync-secret"],
    ["/zerotier", "identity"],
    ["/routing/bgp/connection", "tcp-md5-key"],
    ["/interface/ovpn-client", "password"],
    ["/tool/traffic-monitor", "on-event"],
  ] as const) {
    const set = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field })),
    );
    expect(set.fields).toMatchObject([{ name: field, sensitive: true }]);
    expect(await run("describe_routeros_fields", { menu, operation: "edit", field })).toMatch(
      /^Error:/,
    );
  }
  const file = JSON.parse(
    z
      .string()
      .parse(
        await run("describe_routeros_fields", { menu: "/file", operation: "set", field: "name" }),
      ),
  );
  expect(file.edit).toMatchObject({
    selector_key: "source",
    fixed_arguments: { action: "rename" },
  });
  expect(file.fields).toMatchObject([{ input_key: "destination" }]);
  expect(
    await run("describe_routeros_fields", {
      menu: "/ip/address",
      operation: "edit",
      field: "disabled",
    }),
  ).toMatch(/^Error:/);
  expect(
    await run("edit_routeros_item", {
      menu: "/ip/address",
      id: "*A",
      confirm_target: "/ip/address *A",
      properties: { disabled: true },
    }),
  ).toMatch(/only an operation from the menu preview/);
  expect(command).not.toHaveBeenCalled();
});

test("exact CLI routes and audit bindings resolve to registered tools", () => {
  for (const [path, tool] of dedicatedOperations) {
    expect(tools.has(tool), path).toBe(true);
    expect(cliToolForQuery(path), path).toBe(tool);
    expect(
      bindings(path, []).map((b) => b.tool),
      path,
    ).toContain(tool);
  }
  for (const path of Object.keys(snapshotCommands))
    expect(cliToolForQuery(path)).toBe("diagnose_routeros_item");
  expect(bindings("/interface/wireless/setup-repeater", [])[0]?.fields).toEqual([
    "number",
    "address",
    "ssid",
    "passphrase",
    "country",
    "duration",
    "interval",
    "proplist",
  ]);
  expect(bindings("/interface/ovpn-client/import-ovpn-configuration", [])[0]?.fields).toContain(
    "skip-cert-import",
  );
  expect(bindings("/tool/speed-test", [])[0]?.fields).toContain("test-duration");
  for (const [path, fields] of Object.entries({
    "/iot/bluetooth/decode-ad": ["data", "key", "as-value"],
    "/ip/hotspot/active/login": ["ip", "mac-address", "user", "password", "domain"],
    "/system/keymat-provider/qkd-get-status": ["numbers", "sae-id"],
    "/system/keymat-provider/qkd-get-key": ["numbers", "number", "additional-sae-ids"],
    "/system/keymat-provider/qkd-get-key-with-ids": ["numbers", "key-ids"],
    "/ip/dhcp-client/renew": ["numbers"],
    "/ip/dhcp-server/lease/make-static": ["numbers"],
    "/ipv6/dhcp-client/renew": ["numbers"],
    "/ipv6/dhcp-client/release": ["numbers"],
    "/tool/sniffer/quick": [
      "interface",
      "direction",
      "duration",
      "rows",
      "proplist",
      "without-paging",
      "as-value",
      "freeze-frame-interval",
      "show-frame",
      "mac-address",
      "src-mac-address",
      "dst-mac-address",
      "mac-protocol",
      "ip-protocol",
      "ip-address",
      "src-ip-address",
      "dst-ip-address",
      "ipv6-address",
      "src-ipv6-address",
      "dst-ipv6-address",
      "port",
      "src-port",
      "dst-port",
      "vlan-id",
      "operator-between-entries",
      "cpu",
      "size",
    ],
    "/tool/sniffer/save": ["file-name"],
  }))
    expect(bindings(path, [])[0]).toMatchObject({ tool: cliToolForQuery(path), fields });
  expect(bindings("/disk/test", [])[0]?.fields).toEqual(
    expect.arrayContaining(["disk", "block-size", "thread-count", "pattern", "entries-to-show"]),
  );
  expect(bindings("/interface/lte/cell-monitor", [])[0]?.fields).toContain("max-age");
  expect(bindings("/tool/ping-speed", [])[0]?.fields).toContain("time-between-pings");
  for (const path of ["/tool/ping", "/tool/traceroute"]) {
    expect(bindings(path, [])[0]?.fields).toEqual(
      expect.arrayContaining([
        "proplist",
        "as-value",
        "without-paging",
        ...(path === "/tool/traceroute" ? ["duration", "freeze-frame-interval"] : []),
      ]),
    );
  }
  expect(bindings("/cmr/vlan/set", [])[0]?.fields).toEqual(
    expect.arrayContaining(["numbers", "vlan-ids", "disabled"]),
  );
  expect(bindings("/interface/macsec/reset-counters", [])[0]?.fields).toEqual(["numbers"]);
  expect(bindings("/cmr/device/unknown", [])).toEqual([]);
  expect(bindings("/cmr/device/upgrade", [])[0]?.fields).toContain("schedule-time");
  expect(bindings("/cmr/device/upgrade", [])[0]?.fields).toEqual(
    expect.arrayContaining(["labels", "order"]),
  );
  expect(bindings("/task/terminate", [])[0]?.fields).toEqual(["number", "id"]);
  expect(bindings("/container/restart", [])[0]?.fields).toEqual(["number"]);
});

test.each([
  [
    "create_bridge",
    { name: "br", dhcp_snooping_vlan_ids: "10,15-27", dhcp_snooping_option82_policy: "keep" },
    "dhcp-snooping-option82-policy=keep dhcp-snooping-vlan-ids=10,15-27",
  ],
  [
    "add_bridge_port",
    { bridge: "br", interface: "ether1", trusted_ipsg: false },
    "trusted-ipsg=no",
  ],
  [
    "create_bonding_interface",
    {
      name: "bond",
      slaves: "ether1,ether2",
      lacp_strict: false,
      esi: "00:00:00:00:00:00:03:33:33:33",
    },
    "esi=00:00:00:00:00:00:03:33:33:33",
  ],
  [
    "add_dot1x_client",
    {
      interface: "ether1",
      identity: "lab",
      eap_methods: "eap-tls",
      check_certificate: "yes-without-crl",
    },
    "check-certificate=yes-without-crl",
  ],
  [
    "create_dhcp_network",
    { network: "192.0.2.0/24", gateway: "192.0.2.1", cmr_server: "192.0.2.2", cmr_none: false },
    "cmr-none=no cmr-server=192.0.2.2",
  ],
  [
    "create_ipv6_dhcp_server",
    { name: "dhcp", interface: "ether1", address_pool: "p", dns_none: true },
    "dns-none=yes",
  ],
  ["update_ipv6_pool", { name: "p", address_lists: "leases" }, "address-lists=leases"],
  [
    "update_lte_interface",
    { name: "lte2", master: "lte1", apn_profile: "work" },
    "master=lte1 apn-profile=work",
  ],
  [
    "update_switch_port",
    { port_id: "ether1", ingress_rate: "10M", egress_rate: "20M" },
    "ingress-rate=10M egress-rate=20M",
  ],
  ["update_tr069_client", { vrf: "mgmt" }, "vrf=mgmt"],
  ["update_email_settings", { tls_version: "min-1.2" }, "tls-version=min-1.2"],
  [
    "send_router_email",
    { to: "test@example.com", subject: "test", tls_version: "only-1.3" },
    "tls-version=only-1.3",
  ],
  ["set_neighbor_discovery_settings", { cdp_version: "2" }, "cdp-version=2"],
  [
    "create_wireless_interface",
    { name: "guest", master_interface: "wifi1", datapath_batman_adv: "bat0" },
    "datapath.batman-adv=bat0",
  ],
  [
    "add_netwatch",
    {
      host: "192.0.2.1",
      type: "https-get",
      http_host: "example.com",
      http_path: "/ready",
      sni: "example.com",
      thr_fail_count: 1,
    },
    "http-host=example.com http-path=/ready sni=example.com thr-fail-count=1",
  ],
  [
    "update_netwatch",
    { host: "example.com", type: "dns", thr_resolve_time: "200ms" },
    "thr-resolve-time=200ms",
  ],
  [
    "fetch_from_router",
    { url: "https://example.com", tls_version: "min-1.3" },
    "check-certificate=yes tls-version=min-1.3",
  ],
] as const)("%s emits RouterOS 7.26 arguments", async (tool, input, expected) => {
  if (tool === "update_ipv6_pool")
    command.mockResolvedValueOnce("child address-lists arg").mockResolvedValueOnce("*F");
  if (tool === "update_switch_port" || tool === "update_netwatch")
    command.mockResolvedValueOnce("*F");
  if (tool === "create_bonding_interface")
    command.mockResolvedValueOnce("*1").mockResolvedValueOnce("*2");
  await run(tool, input);
  const sent = command.mock.calls.map(([line]) => line).join("\n");
  expect(sent).toContain(expected);
  if (tool === "create_bonding_interface") expect(sent).toContain("slaves=*1,*2 lacp-strict=no");
});

test("Prestera storm controls preserve zero and explicit false and verify settings on the same row", async () => {
  const input = {
    port_id: "ether5",
    storm_rate: 0,
    limit_broadcasts: false,
    limit_unknown_unicasts: true,
    limit_unknown_multicasts: false,
  };
  for (const value of [
    "*A",
    "100",
    "true",
    "false",
    "true",
    "",
    "0",
    "false",
    "true",
    "false",
    "name=ether5",
  ])
    command.mockResolvedValueOnce(value);
  expect(await run("update_switch_port", input)).toContain("updated successfully");
  const calls = command.mock.calls.map(([cmd]) => cmd);
  expect(calls[0]).toBe(":put [/interface ethernet switch port find where name=ether5]");
  expect(calls[5]).toBe(
    "/interface ethernet switch port set storm-rate=0 limit-broadcasts=no limit-unknown-unicasts=yes limit-unknown-multicasts=no numbers=*A",
  );
  expect(calls.slice(1, 5)).toEqual(calls.slice(6, 10));
  expect(calls[10]).toContain("where .id=*A");
});
test.each([
  ["update_switch", { switch_id: "*A" }],
  ["update_switch_port", { port_id: "*A" }],
] as const)(
  "%s requires review for L3 enable and detects failed readback",
  async (name, target) => {
    const input = { ...target, l3_hw_offloading: true };
    expect(await run(name, input)).toContain("confirm_l3_offloading");
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("false")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("false");
    expect(await run(name, { ...input, confirm_l3_offloading: true })).toContain("readback");
    expect(command.mock.calls[2]![0]).toContain("set l3-hw-offloading=yes numbers=*A");
    expect(command).toHaveBeenCalledTimes(4);
  },
);
test.each([
  ["get_switch", "switch_id", "/interface ethernet switch"],
  ["get_switch_port", "port_id", "/interface ethernet switch port"],
] as const)(
  "%s resolves an exact name or stable ID before reading details",
  async (name, key, path) => {
    const inspect = (selector: string) => run(name, { [key]: selector });
    expect(await inspect("*invalid")).toContain("Error:");
    expect(await inspect(" ")).toContain("Error:");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("name=fixture");
    expect(await inspect("access port")).toContain("name=fixture");
    expect(command.mock.calls.map(([c]) => c)).toEqual([
      `:put [${path} find where name="access port"]`,
      `${path} print detail where .id=*F`,
    ]);
    command.mockResolvedValueOnce("*1;*2");
    expect(await inspect("ambiguous")).toContain("Error:");
    command.mockResolvedValueOnce("*B");
    expect(await inspect("*C")).toContain("Error:");
    expect(command.mock.calls[3]?.[0]).toBe(`:put [${path} find where .id=*C]`);
    expect(command).toHaveBeenCalledTimes(4);
    command.mockResolvedValueOnce("*C").mockResolvedValueOnce("");
    expect(await inspect("*C")).toContain("Refresh");
  },
);

test("older switch VLAN fields require support and verified results for the same port", async () => {
  const args = {
    port_id: "ether3",
    default_vlan_id: "auto",
    vlan_mode: "secure",
    vlan_header: "always-strip",
    force_vlan_id: false,
  };
  for (const result of ["*A", "10", "disabled", "leave-as-is", "bad command name"])
    command.mockResolvedValueOnce(result);
  expect(await run("update_switch_port", args)).toContain("No change sent");
  expect(command).toHaveBeenCalledTimes(5);
  command.mockClear();
  for (const result of [
    "*A",
    "10",
    "disabled",
    "leave-as-is",
    "true",
    "",
    "auto",
    "secure",
    "always-strip",
    "false",
    "name=ether3",
  ])
    command.mockResolvedValueOnce(result);
  expect(await run("update_switch_port", args)).toContain("updated successfully");
  const calls = command.mock.calls.map(([c]) => c);
  expect(calls[5]).toBe(
    "/interface ethernet switch port set default-vlan-id=auto vlan-mode=secure vlan-header=always-strip force-vlan-id=no numbers=*A",
  );
  expect(calls.slice(1, 5)).toEqual(calls.slice(6, 10));
  for (const result of ["*A", "false", "", "false"]) command.mockResolvedValueOnce(result);
  expect(await run("update_switch_port", { port_id: "ether3", force_vlan_id: true })).toContain(
    "readback differs",
  );
});

test("rejects legacy chip direction and unconfirmed monitor changes before device I/O", async () => {
  const update = (fields: Record<string, unknown>) =>
    run("update_switch", { switch_id: "*A", ...fields });
  expect(await update({ mirror_egress: "ether6", name: "test" })).toContain("update_switch_port");
  expect(await update({ mirror_target: "ether6" })).toContain("confirm_mirroring");
  expect(
    await update({ mirror_source: "ether6", mirror_target: "ether6", confirm_mirroring: true }),
  ).toContain("distinct");
  expect(await run("update_switch_port", { port_id: "ether1", mirror_ingress: true })).toContain(
    "confirm_mirroring",
  );
  for (const bad of ["", "ether2,ether4", "*A", "prefix\nport", "cpu"]) {
    await expect(update({ mirror_egress_target: bad })).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["mirror-ingress", true, "true", "yes"],
  ["mirror-egress", false, "false", "no"],
  ["mirror-ingress-target", "local port", "local port", '"local port"'],
  ["mirror-egress-target", "local port", "local port", '"local port"'],
  ["mirror-source", "none", "none", "none"],
  ["mirror-target", "cpu", "cpu", "cpu"],
] as const)(
  "switch monitoring routes %s and verifies its exact value",
  async (field, value, saved, encoded) => {
    const port = ["mirror-ingress", "mirror-egress", "mirror-ingress-target"].includes(field);
    const menu = port ? "/interface/ethernet/switch/port" : "/interface/ethernet/switch";
    const path = menu.replaceAll("/", " ").trimStart();
    const key = field.replaceAll("-", "_");
    const tool = port ? "update_switch_port" : "update_switch";
    const selector = port ? { port_id: "*A" } : { switch_id: "*A" };
    const input = {
      ...selector,
      [key]: value,
      confirm_mirroring: value !== false && value !== "none",
    };
    const describe = tools.get("describe_routeros_fields")!;
    const info = JSON.parse(
      z
        .string()
        .parse(
          await describe.handler(
            z.object(describe.inputSchema!).parse({ menu, operation: "set", field }) as never,
            { ...ctx, tools: registry },
          ),
        ),
    );
    expect(info.fields[0]).toMatchObject({ name: field, input_key: key, type: typeof value });
    expect(tableQueryFields[menu]).toContain(field);
    expect(bindings(`${menu}/set`, []).find((b) => b.tool === tool)?.fields).toContain(field);
    const before = typeof value === "boolean" ? String(!value) : "none";
    const guarded = value === "local port";
    command
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce(guarded ? "accepted" : "")
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce("name=fixture");
    expect(await run(tool, input)).toContain("updated successfully");
    const calls = command.mock.calls.map(([c]) => c);
    expect(calls[1]).toBe(`:put [/${path} get number=*A value-name=${field}]`);
    expect(calls[2]).toContain(`/${path} set ${field}=${encoded} numbers=*A`);
    if (guarded)
      expect(calls[2]).toContain(
        `port find where name="local port" and switch=[/${path} get number=*A value-name=${port ? "switch" : "name"}]`,
      );
    expect(calls[3]).toBe(calls[1]);
    command
      .mockClear()
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("failure: no such property");
    expect(await run(tool, input)).toContain("No change sent");
    expect(command).toHaveBeenCalledTimes(2);
    command
      .mockClear()
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("different");
    expect(await run(tool, input)).toContain(guarded ? "unconfirmed" : "readback");
    expect(command).toHaveBeenCalledTimes(guarded ? 3 : 4);
  },
);

test("CRS chip and port fields are discoverable and target one verified row", async () => {
  for (const [name, menu, target, settings] of [
    [
      "update_switch",
      "/interface/ethernet/switch",
      { switch_id: "switch1" },
      {
        bridge_type: "service-vid-used-as-lookup-vid",
        unknown_vlan_lookup_mode: "ivl",
        forward_unknown_vlan: false,
        use_svid_in_one2one_vlan_lookup: true,
        use_cvid_in_one2one_vlan_lookup: false,
        mac_level_isolation: true,
        multicast_lookup_mode: "dst-ip-and-vid-for-ipv4",
        override_existing_when_ufdb_full: false,
      },
    ],
    [
      "update_switch_port",
      "/interface/ethernet/switch/port",
      { port_id: "ether6" },
      {
        ingress_customer_tpid_override: "0x8100",
        egress_customer_tpid_override: 33024,
        ingress_service_tpid_override: "0x88A8",
        egress_service_tpid_override: 34984,
        learn_limit: 1,
        drop_secure_static_mac_move: true,
        drop_dynamic_mac_move: false,
        drop_when_ufdb_entry_src_drop: true,
        isolation_leakage_profile_override: 0,
        vlan_type: "network-port",
        allow_fdb_based_vlan_translate: false,
        allow_mac_based_service_vlan_assignment_for: "all",
        allow_mac_based_customer_vlan_assignment_for: "none",
        filter_untagged_frame: false,
        filter_priority_tagged_frame: true,
        filter_tagged_frame: false,
        egress_vlan_tag_table_lookup_key: "according-to-bridge-type",
        egress_vlan_mode: "unmodified",
        default_customer_pcp: 7,
        default_service_pcp: 0,
        pcp_propagation_for_initial_pcp: true,
        egress_pcp_propagation: false,
        dscp_based_qos_dscp_to_dscp_mapping: true,
        pcp_or_dscp_based_qos_change_dei: false,
        pcp_or_dscp_based_qos_change_pcp: true,
        pcp_or_dscp_based_qos_change_dscp: false,
      },
    ],
  ] as const) {
    for (const [key, value] of Object.entries(settings)) {
      command.mockClear();
      const field = key.replaceAll("_", "-");
      const info = await run("describe_routeros_fields", { menu, operation: "set", field });
      expect(JSON.parse(z.string().parse(info)).fields[0].name).toBe(field);
      const read =
        typeof value === "string" && value.startsWith("0x") ? String(Number(value)) : String(value);
      const arg = typeof value === "boolean" ? (value ? "yes" : "no") : String(value);
      command
        .mockResolvedValueOnce("*B")
        .mockResolvedValueOnce(read)
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce(read)
        .mockResolvedValueOnce("name=fixture");
      expect(await run(name, { ...target, [key]: value })).toContain("updated successfully");
      const calls = command.mock.calls.map(([cmd]) => cmd);
      expect(calls[1]).toContain(`number=*B value-name=${field}`);
      expect(calls[2]).toBe(
        `/${menu.slice(1).replaceAll("/", " ")} set ${field}=${arg} numbers=*B`,
      );
      expect(calls[3]).toBe(calls[1]);
    }
  }
});

const crsSchedule = [
  "strict-priority:0",
  "wrr-group0:1",
  "wrr-group1:255",
  ...Array.from({ length: 5 }, () => "strict-priority:0"),
].join(",");
test.each([
  ["qos_scheme_precedence", "pcp-based,da-based", "pcp-based;da-based"],
  ["pcp_based_qos_drop_precedence_mapping", "0-7:yellow,8-15:red", "8-15:red;0-7:yellow"],
  [
    "pcp_based_qos_drop_precedence_mapping",
    Array.from({ length: 16 }, (_, i) => `${i}:yellow`).join(","),
    "0-15:yellow",
  ],
  ["pcp_based_qos_dscp_mapping", "0-7:25,8-15:63", "0-7:25;8-15:63"],
  ["pcp_based_qos_dei_mapping", "0-7:0,8-15:1", "0-7:0;8-15:1"],
  ["pcp_based_qos_pcp_mapping", "0-7:3,8-15:7", "0-7:3;8-15:7"],
  ["pcp_based_qos_priority_mapping", "0-7:5,8-15:15", "0-7:5;8-15:15"],
  ["priority_to_queue", "0-1:0,15:7", "0:0;1:0;15:7"],
  ["per_queue_scheduling", crsSchedule, crsSchedule.replaceAll(",", ";")],
  [
    "custom_drop_counter_includes",
    "static-station-move,device-loopback",
    "device-loopback;static-station-move",
  ],
  ["queue_custom_drop_counter0_includes", "green,queue0", "queue0;green"],
  ["queue_custom_drop_counter1_includes", "yellow,red,queue7", "queue7;red;yellow"],
  ["policy_drop_counter_includes", "egress-policing,ingress-acl", "ingress-acl;egress-policing"],
  ["drop_if_no_vlan_assignment_on_ports", "ether2,ether1", "ether1;ether2"],
  ["drop_if_invalid_or_src_port_not_member_of_vlan_on_ports", "ether3,ether5", "ether5;ether3"],
])(
  "CRS %s supports a typed empty list and verifies the row after writing",
  async (key, input, reply) => {
    const chip = key.startsWith("drop_if_");
    const path = chip ? "/interface ethernet switch" : "/interface ethernet switch port";
    const field = key.replaceAll("_", "-");
    const target = chip ? { switch_id: "switch1" } : { port_id: "ether6" };
    command
      .mockResolvedValueOnce("*B")
      .mockResolvedValueOnce("value=")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`value=${reply}`)
      .mockResolvedValueOnce("name=fixture");
    expect(
      await run(chip ? "update_switch" : "update_switch_port", { ...target, [key]: input }),
    ).toContain("updated successfully");
    const calls = command.mock.calls.map(([cmd]) => cmd);
    expect(calls[1]).toContain(`[${path} get number=*B value-name=${field}]`);
    expect(calls[2]).toBe(`${path} set ${field}=${input} numbers=*B`);
    expect(calls[3]).toBe(calls[1]);
  },
);

test("CRS verifies the FDB timeout in clock form and retains explicit false for loopback", async () => {
  for (const result of ["*A", "00:01:00", "", "00:05:00", "name=switch1"])
    command.mockResolvedValueOnce(result);
  expect(await run("update_switch", { switch_id: "switch1", unicast_fdb_timeout: "5m" })).toContain(
    "updated successfully",
  );
  for (const result of [
    "*B",
    "true",
    "true",
    "forward",
    "",
    "false",
    "false",
    "drop",
    "name=ether6",
  ])
    command.mockResolvedValueOnce(result);
  expect(
    await run("update_switch_port", {
      port_id: "ether6",
      allow_unicast_loopback: false,
      allow_multicast_loopback: false,
      action_on_static_station_move: "drop",
    }),
  ).toContain("updated successfully");
  expect(command.mock.calls[9]?.[0]).toContain(
    "allow-unicast-loopback=no allow-multicast-loopback=no action-on-static-station-move=drop",
  );
});
test("CRS blocks ambiguous mappings, malformed schedules and unsupported counter flags before I/O", async () => {
  for (const [key, value] of [
    ["priority_to_queue", "1:3,1-2:4"],
    ["priority_to_queue", "3-2:0"],
    ["priority_to_queue", "16:1"],
    ["priority_to_queue", "0:8"],
    ["pcp_based_qos_drop_precedence_mapping", "0-5:1"],
    ["pcp_based_qos_dscp_mapping", "0:64"],
    ["pcp_based_qos_dei_mapping", "1:2"],
    ["pcp_based_qos_pcp_mapping", "1:8"],
    ["pcp_based_qos_priority_mapping", "0:16"],
    ["pcp_based_qos_priority_mapping", "0:red"],
    ["qos_scheme_precedence", "da-based,da-based"],
    ["per_queue_scheduling", "wrr-group1:256"],
    ["per_queue_scheduling", "wrr-group2:1"],
    ["per_queue_scheduling", `${crsSchedule},strict-priority:0`],
    ["queue_custom_drop_counter0_includes", "queue8"],
    ["policy_drop_counter_includes", "ingress-acl;print"],
    ["custom_drop_counter_includes", "unknown-host,"],
  ] as const)
    await expect(run("update_switch_port", { port_id: "ether6", [key]: value })).rejects.toThrow();
  for (const ports of ["ether2,,ether3", "ether2,ether2", "ether3;print", ""])
    await expect(
      run("update_switch", { switch_id: "switch1", drop_if_no_vlan_assignment_on_ports: ports }),
    ).rejects.toThrow();
  await expect(
    run("update_switch", { switch_id: "switch1", unicast_fdb_timeout: "oops" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("CRS refuses missing fields and detects a changed queue, range, flag or precedence order", async () => {
  const change = (patch: Record<string, string>) =>
    run("update_switch_port", { port_id: "ether6", ...patch });
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("");
  expect(await change({ priority_to_queue: "0:1", ingress_rate: "5M" })).toContain(
    "No change sent",
  );
  expect(command).toHaveBeenCalledTimes(2);
  for (const [key, input, saved] of [
    ["qos_scheme_precedence", "da-based,pcp-based", "pcp-based;da-based"],
    ["priority_to_queue", "0-5:2", "0-4:2"],
    ["per_queue_scheduling", "strict-priority:0,wrr-group0:5", "wrr-group0:5;strict-priority:0"],
    ["queue_custom_drop_counter1_includes", "queue0,green", "green;red"],
  ] as const) {
    command
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("value=")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`value=${saved}`);
    expect(await change({ [key]: input })).toContain("readback differs");
  }
});

test("CRS rejects invalid tag values, unavailable chip features and failed readback", async () => {
  const update = (patch: Record<string, unknown>) =>
    run("update_switch_port", { port_id: "ether6", ...patch });
  for (const patch of [
    { learn_limit: -1 },
    { isolation_leakage_profile_override: 32 },
    { default_customer_pcp: 8 },
    { ingress_service_tpid_override: "0x10000" },
    { egress_service_tpid_override: "0x8100;print" },
    { vlan_type: "edge" },
    { egress_vlan_mode: "secure" },
  ])
    await expect(update(patch)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("bad command name");
  expect(await update({ default_vlan_id: 10, learn_limit: 2, vlan_type: "edge-port" })).toContain(
    "No change sent",
  );
  expect(command).toHaveBeenCalledTimes(3);
  command
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("0x8100")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("33024");
  expect(await update({ ingress_service_tpid_override: "0x88a8" })).toContain("readback differs");
});

test("switch controls reject unsupported chips and conflicting requests before writes", async () => {
  const update = (args: Record<string, unknown>) =>
    run("update_switch_port", { port_id: "ether4", ...args });
  for (const storm_rate of [-1, 101, 0.5]) await expect(update({ storm_rate })).rejects.toThrow();
  await expect(update({ unset: ["l3-hw-offloading"] })).rejects.toThrow();
  expect(await update({ ingress_rate: "20M", unset: ["ingress-rate"] })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("bad command name");
  expect(await update({ storm_rate: 100, default_vlan_id: 30 })).toContain("No change sent");
  expect(command).toHaveBeenCalledTimes(2);
  command.mockResolvedValueOnce("*A;*B");
  expect(await update({ storm_rate: 50 })).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(3);
});
test("a rejected table projection names only requested columns absent from live completion", async () => {
  const menu = "/interface/wifi/steering";
  const fields = ["name", "transition-threshold", "transition-time"];
  const read = () => run("read_routeros_table", { menu, fields });
  const rejection = "input does not match any value of proplist";
  const names = JSON.stringify(
    ["name", "unrequested"].map((completion) => ({ type: "completion", completion })),
  );
  command
    .mockRejectedValueOnce(
      new Error(
        "MikroTik command failed (exit code 1): input does not match any value of value-name",
      ),
    )
    .mockResolvedValueOnce(names)
    .mockResolvedValueOnce(rejection)
    .mockResolvedValueOnce(names);
  for (let i = 0; i < 2; i++) {
    const error = await read();
    expect(error).toContain(
      "/interface/wifi/steering print completion: transition-threshold, transition-time",
    );
    expect(error).not.toContain("unrequested");
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      '/console inspect request=completion input="/interface wifi steering print proplist="',
    );
  }
  expect(command).toHaveBeenCalledTimes(4);
  command.mockResolvedValueOnce(rejection).mockRejectedValueOnce(new Error("private diagnostic"));
  expect(await read()).toBe(
    "Error: RouterOS rejected the field list. Check the selected columns and print mode.",
  );
  command.mockRejectedValueOnce(new Error("offline"));
  await expect(read()).rejects.toThrow("offline");
  expect(command).toHaveBeenCalledTimes(7);
});

test("default print retries once with supported columns and preserves the page and where clause", async () => {
  const menu = "/ip/arp";
  const args = { menu, where: "interface=ether1", limit: 3, offset: 1 };
  const error = "input does not match any value of value-name";
  const names = JSON.stringify(
    ["address", "interface", "secret"].map((completion) => ({ type: "completion", completion })),
  );
  command
    .mockRejectedValueOnce(new Error(error))
    .mockResolvedValueOnce(names)
    .mockResolvedValueOnce(
      JSON.stringify({
        total: 2,
        rows: [{ ".id": "*2", address: "192.0.2.1", interface: "ether1", secret: "hidden" }],
      }),
    );
  const result = JSON.parse((await run("read_routeros_table", args)) as string);
  expect(result.fields).toEqual([".id", "address", "interface"]);
  expect(result.rows).toEqual([{ ".id": "*2", address: "192.0.2.1", interface: "ether1" }]);
  expect(command.mock.calls[0]?.[0]).toContain("vrf");
  expect(command.mock.calls[2]?.[0]).toContain("proplist=address,interface");
  expect(command.mock.calls[2]?.[0]).not.toMatch(/secret|vrf/);
  for (const i of [0, 2]) {
    expect(command.mock.calls[i]?.[0]).toContain("ether1");
    expect(command.mock.calls[i]?.[0]).toContain("[:pick $ids 1 4]");
  }
  command
    .mockResolvedValueOnce(error)
    .mockResolvedValueOnce(names)
    .mockResolvedValueOnce(error)
    .mockResolvedValueOnce(names);
  expect(await run("read_routeros_table", args)).toContain("rejected the field list");
  expect(command).toHaveBeenCalledTimes(7);
});

test("7.17.2 uses one memory snapshot and only treats IGMP templates as empty after an exact count", async () => {
  version.minor = 17;
  version.patch = 2;
  const memory = "/routing/stats/memory";
  command.mockResolvedValueOnce(
    JSON.stringify({ total: 20, rows: [{ ".id": "*1", name: "rib", used: 13 }] }),
  );
  expect(await run("read_routeros_table", { menu: memory, limit: 1 })).toContain('"next":1');
  expect(command.mock.calls[0]?.[0]).toContain(
    "/routing stats memory print as-value proplist=name,object-size",
  );
  expect(command.mock.calls[0]?.[0]).toContain("[:pick $ids 0 1]");
  expect(command.mock.calls[0]?.[0]).not.toMatch(/order-by|memory get|memory find/);
  expect(command.mock.calls[0]?.[0]).not.toContain(".id in $page");
  const menu = "/routing/pimsm/igmp-interface-template";
  for (const ids_only of [false, true]) {
    command.mockResolvedValueOnce("0");
    const result = JSON.parse((await run("read_routeros_table", { menu, ids_only })) as string);
    expect(result[ids_only ? "ids" : "rows"]).toEqual([]);
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      "/routing pimsm igmp-interface-template print count-only",
    );
  }
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("interrupted");
  expect(await run("read_routeros_table", { menu })).toContain("interrupted");
  expect(command).toHaveBeenCalledTimes(5);
});

test("a field containing a parser error is ordinary row data", async () => {
  const name = "input does not match any value of value-name";
  command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [{ ".id": "*1", name }] }));
  const result = await run("read_routeros_table", {
    menu: "/interface/wifi/steering",
    fields: ["name"],
  });
  expect(JSON.parse(result as string).rows).toEqual([{ ".id": "*1", name }]);
  expect(command).toHaveBeenCalledTimes(1);
});

test("7.17.2 Netwatch validates ICMP changes and can read back a newly created probe", async () => {
  version.minor = 17;
  version.patch = 2;
  const host = "192.0.2.1";
  const probe = { host, type: "icmp", disabled: true };
  for (const name of ["add_netwatch", "update_netwatch"]) {
    for (const packet_size of [53, 1401])
      expect(await run(name, { ...probe, packet_size })).toContain("54..1400");
    expect(await run(name, { ...probe, early_success_detection: false })).toContain("early");
  }
  const menu = "/tool/netwatch",
    id = "*A";
  const unset = ["early-failure-detection"];
  expect(await run("update_netwatch", { host, unset })).toContain("early");
  expect(
    await run("edit_routeros_item", { menu, id, unset, confirm_target: `${menu} ${id}` }),
  ).toContain("early");
  expect(await run("read_routeros_table", { menu, id, value_name: unset[0] })).toContain("early");
  expect(
    await run("reset_routeros_properties", {
      menu,
      id,
      properties: { ...probe, "packet-size": 1401 },
    }),
  ).toContain("54..1400");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(id).mockResolvedValueOnce("packet-size=54");
  expect(await run("add_netwatch", { ...probe, packet_size: 54 })).toContain("added successfully");
  expect(command.mock.calls[1]?.[0]).toContain("packet-size");
  expect(command.mock.calls[1]?.[0]).not.toMatch(/early-|script/);
  version.minor = 25;
  await run("get_netwatch", { host, id });
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "early-failure-detection,early-success-detection",
  );
});

test.each(["candidate", "rp-candidate"])(
  "only 7.17.2 accepts legacy PIM %s limits",
  async (kind) => {
    const menu = `/routing/pimsm/bsr/${kind}`;
    const edit = (properties: Record<string, string | number>) =>
      run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
    const fields = { priority: "4294967295", ...(kind === "rp-candidate" ? { holdtime: 0 } : {}) };
    expect(await edit(fields)).toContain("priority");
    version.minor = 17;
    version.patch = 2;
    expect(await edit({ priority: 4294967296 })).toContain("priority");
    expect(await edit({ priority: "-1" })).toContain("priority");
    expect(command).not.toHaveBeenCalled();
    expect(await edit(fields)).toContain("Edit accepted");
    expect(command.mock.calls[1]?.[0]).toContain("priority=4294967295");
    if (kind === "rp-candidate") expect(command.mock.calls[1]?.[0]).toContain("holdtime=0");
  },
);

test("7.17.2 distinguishes Modbus polling limits, TCP request timing and unavailable serial fields", async () => {
  const menu = "/iot/modbus";
  const set = (properties: Record<string, number>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  const tcp = {
    transport: "tcp",
    ip: "192.0.2.1",
    unit: 1,
    register: 1,
    count: 1,
    confirm_target: "tcp 192.0.2.1 1 1 1",
    timeout_ms: 9,
  };
  const read = "read_modbus_holding_registers";
  expect(await run(read, tcp)).toContain("at least 10");
  version.minor = 17;
  version.patch = 2;
  expect(await set({ timeout: 1001 })).toContain("0..1000");
  for (const field of ["rx-switch-offset", "interframe-gap"]) {
    expect(await set({ [field]: 0 })).toContain(field);
    expect(await run("read_routeros_settings", { menu, value_name: field })).toContain(field);
  }
  expect(
    await run(read, {
      transport: "rtu",
      unit: 1,
      register: 1,
      count: 1,
      confirm_target: "rtu 1 1 1",
      rx_switch_offset_us: 0,
    }),
  ).toContain("rx-switch-offset");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("");
  for (const timeout of [0, 1000]) expect(await set({ timeout })).toContain("accepted");
  command.mockResolvedValueOnce("values: 23");
  expect(await run(read, tcp)).toContain("23");
  expect(command.mock.calls.at(-1)?.[0]).toContain("timeout=9 ");
});

test("Netwatch add emits the documented options for each probe type", async () => {
  const cases = [
    {
      type: "icmp",
      name: "health",
      interval: "71w2h27m52s950ms",
      timeout: "4w",
      src_address: "192.0.2.2",
      packet_interval: "20ms",
      packet_size: 50,
      packet_count: 1,
      thr_avg: "1us",
      thr_max: "4294s967295us",
      thr_jitter: "1.5ms",
      thr_stdev: "0.001",
      ttl: 1,
      accept_icmp_time_exceeded: true,
      early_failure_detection: false,
      early_success_detection: true,
      thr_loss_count: 4294967295,
      thr_loss_percent: 99.9,
      ignore_initial_up: false,
      ignore_initial_down: true,
      start_delay: "10ms",
      startup_delay: "1:00",
      comment: "lab",
      thr_fail_count: 1,
    },
    {
      type: "https-get",
      port: 443,
      certificate: "none",
      check_certificate: true,
      sni: "example.com",
      http_host: "example.com",
      http_path: "/ready",
      http_codes: "200,202-204,304",
      thr_http_time: "4294s967295us",
    },
    { type: "tcp-conn", thr_tcp_conn_time: "30s" },
    {
      type: "dns",
      record_type: "AAAA",
      dns_server: "192.0.2.3",
      thr_resolve_time: "200ms",
      test_script: "notify",
      up_script: "notify",
      down_script: "notify",
    },
  ];
  for (const options of cases) {
    const input = {
      host: options.type === "dns" ? "example.test@main" : "192.0.2.1",
      disabled: true,
      ...options,
    };
    if (options.test_script) command.mockResolvedValueOnce("*F").mockResolvedValueOnce("read;test");
    command.mockResolvedValueOnce("*B");
    if (options.http_path) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("*B status=unknown").mockResolvedValueOnce("true");
    expect(await run("add_netwatch", { ...input, confirm_scripts: true })).toContain(
      "added successfully",
    );
    const add = command.mock.calls.find(([line]) =>
      line.startsWith(":put [/tool netwatch add "),
    )![0];
    const args = add.slice(0, -1).split(" ");
    for (const [k, v] of Object.entries(input)) {
      expect(args).toContain(
        `${k.replaceAll("_", "-")}=${typeof v === "boolean" ? (v ? "yes" : "no") : v}`,
      );
    }
    command.mockReset();
  }
});

test.each(["add_netwatch", "update_netwatch"])(
  "%s rejects invalid ranges and silent timing truncation before I/O",
  async (name) => {
    const host = "192.0.2.1";
    for (const args of [
      { interval: "999ms" },
      { interval: "71w2h27m52s960ms" },
      { interval: "1s1ns" },
      { timeout: "15us" },
      { timeout: "4294967296ms" },
      { packet_interval: "10ms" },
      { packet_interval: "25ms" },
      { start_delay: "1h10ms" },
      { startup_delay: "0.99s" },
      { start_delay: "1ms" },
      { thr_tcp_conn_time: "30s1us" },
      { thr_http_time: "4294s967296us" },
      { thr_avg: "1ns" },
      { thr_jitter: "bad" },
      { packet_size: 49 },
      { thr_loss_percent: 15.01 },
      { thr_loss_count: 4294967296 },
      { thr_fail_count: 0 },
      { thr_fail_count: 4294967296 },
      { thr_resolve_time: "100ns" },
      { thr_resolve_time: "4294s967296us" },
      ...[
        "099",
        "600",
        "0200",
        "200,",
        "200-300,401-400",
        "200..299",
        "2xx",
        "200;204",
        "200 - 299",
      ].map((http_codes) => ({ http_codes })),
    ])
      await expect(run(name, { host, ...args })).rejects.toThrow();
    for (const type of [undefined, "dns", "icmp", "simple"])
      expect(await run(name, { host, type, port: 443 })).toContain("port requires");
    for (const timeout of ["15ms", "4w1s", "0s"])
      expect(await run(name, { host, timeout })).toContain("Error: Netwatch timeout");
    expect(await run(name, { host, timeout: "1.01s", interval: "1s" })).toContain("interval");
    expect(command).not.toHaveBeenCalled();
  },
);
test("Netwatch v6 uses IP-only, whole seconds and millisecond timeouts without sending type", async () => {
  version.major = 6;
  const host = "127.0.0.1",
    id = "*A";
  try {
    for (const args of [
      { interval: "1s500ms" },
      { host: "example.test" },
      { type: "icmp" },
      { port: 443 },
      { src_address: host },
      { test_script: "notify" },
      { name: "probe" },
      { startup_delay: "1s" },
    ]) {
      for (const name of ["add_netwatch", "update_netwatch"])
        expect(await run(name, { host, ...args })).toContain("Error:");
    }
    expect(await run("update_netwatch", { host, unset: ["timeout"] })).toContain("Error:");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce(id).mockResolvedValueOnce(".id=*A;host=127.0.0.1;disabled=true");
    expect(
      await run("add_netwatch", {
        host,
        type: "simple",
        disabled: true,
        interval: "4294967295s",
        timeout: "4294967295ms",
      }),
    ).toContain("disabled=true");
    expect(command.mock.calls[0]?.[0]).toContain(
      "host=127.0.0.1 interval=4294967295s timeout=4294967295ms disabled=yes",
    );
    const read = command.mock.calls[1]![0];
    expect(read).toContain("netwatch find where .id=*A");
    expect(read).toContain("netwatch get $ref");
    expect(read).not.toMatch(/script|type=|name=|packet-/);
    command
      .mockResolvedValueOnce(id)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("true");
    expect(
      await run("update_netwatch", {
        id,
        host,
        type: "simple",
        timeout: "15ms",
        unset: ["up-script", "down_script"],
      }),
    ).toContain("accepted");
    expect(command.mock.calls[3]![0]).toContain(
      'timeout=15ms up-script="" down-script="" numbers=*A',
    );
    const menu = "/tool/netwatch";
    command.mockResolvedValueOnce("0");
    await run("read_routeros_table", { menu, fields: ["host", "disabled"] });
    expect(command.mock.lastCall![0]).toContain("netwatch get number=$ref");
    expect(await run("read_routeros_table", { menu, fields: ["packet-size"] })).toContain("Error:");
    expect(await run("read_routeros_table", { menu, print_mode: "stats" })).toContain("Error:");
  } finally {
    version.major = 7;
  }
});
test("Netwatch HTTP settings are verified without returning request paths", async () => {
  const menu = "/tool/netwatch",
    host = "127.0.0.1",
    id = "*A";
  const fields = ["http-host", "sni"];
  const input = {
    host,
    type: "https-get",
    disabled: true,
    http_path: "/ready?token=private",
    sni: "probe.example.test",
    http_host: "example.test",
  };
  command.mockResolvedValueOnce(id).mockResolvedValueOnce("0");
  expect(await run("add_netwatch", input)).toContain("HTTP settings unconfirmed");
  expect(command.mock.calls[1]![0]).toContain("count-only where .id=*A and http-path=");
  command.mockResolvedValueOnce(id).mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("update_netwatch", { ...input, id })).toContain("accepted");
  expect(command.mock.lastCall![0]).toContain(
    "and http-host=example.test and sni=probe.example.test",
  );
  await run("get_netwatch", { host, id });
  const cmd = command.mock.lastCall![0];
  expect(cmd).toContain("http-host,sni");
  expect(cmd).not.toContain("http-path");
  command.mockResolvedValueOnce('{"total":0,"rows":[]}');
  await run("read_routeros_table", { menu, fields });
  expect(command.mock.lastCall![0]).toContain("http-host,sni");
  version.minor = 25;
  expect(await run("read_routeros_table", { menu, fields })).toContain("7.26");
  await run("get_netwatch", { host, id });
  expect(command.mock.lastCall![0]).not.toMatch(/http-host|http-path|sni/);
});
test("Netwatch clears comments by assigning an empty string and checking absence", async () => {
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("update_netwatch", { host: "192.0.2.1", unset: ["comment", "port"] })).toContain(
    "accepted",
  );
  expect(command.mock.calls[1]![0]).toContain('comment="" !port');
  expect(command.mock.calls[2]![0]).toContain("and !comment");
});

test("Netwatch DNS validates the destination, allowing a move from a literal address to a DNS name", async () => {
  for (const host of ["127.0.0.1", "127.0.0.1@main", "::1", "example.com:43", "192.0.2.1/32"]) {
    expect(await run("add_netwatch", { type: "dns", host })).toContain("DNS name");
    expect(
      await run("update_netwatch", { type: "dns", host: "example.test", new_host: host }),
    ).toContain("DNS name");
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("update_netwatch", { type: "dns", host: "192.0.2.1", new_host: "example.test@main" }),
  ).toContain("accepted");
  expect(command.mock.calls[1]![0]).toContain("type=dns host=example.test@main");
});
test("Netwatch set keeps decimal loss thresholds and the full timer precision", async () => {
  const host = "192.0.2.1";
  for (const options of [
    {
      type: "icmp",
      thr_loss_percent: 1.5,
      thr_loss_count: 1001,
      packet_size: 50,
      thr_avg: "1s2ms3us",
    },
    { type: "http-get", http_codes: "100 , 200-299,599", timeout: "10ms", interval: "1s" },
    { type: "tcp-conn", thr_tcp_conn_time: "1us" },
  ]) {
    command.mockResolvedValueOnce("*B").mockResolvedValueOnce("").mockResolvedValueOnce("1");
    expect(await run("update_netwatch", { host, ...options })).toContain("accepted");
  }
  expect(command.mock.calls[1]![0]).toContain(
    "packet-size=50 thr-loss-percent=1.5 thr-loss-count=1001 thr-avg=1s2ms3us",
  );
  expect(command.mock.calls[4]![0]).toContain(
    "http-codes=100,200-299,599 interval=1s timeout=10ms",
  );
  expect(command.mock.calls[7]![0]).toContain("thr-tcp-conn-time=1us");
});

test("reject malformed VLAN ranges, ESI, TLS and incompatible probe settings before I/O", async () => {
  for (const value of ["0", "4095", "25-10", "1;2"])
    await expect(
      run("update_bridge", { name: "br", dhcp_snooping_vlan_ids: value }),
    ).rejects.toThrow();
  await expect(
    run("update_bonding_interface", { name: "bond", esi: "00:00:00" }),
  ).rejects.toThrow();
  await expect(run("update_email_settings", { tls_version: "1.0" })).rejects.toThrow();
  expect(
    await run("fetch_from_router", { url: "http://example.com", tls_version: "only-1.3" }),
  ).toMatch(/^Error/);
  for (const probe of [
    { type: "icmp", http_path: "/health" },
    { type: "http-get", sni: "example.com" },
    { type: "simple", thr_resolve_time: "1s" },
  ])
    expect(await run("add_netwatch", { host: "example.com", ...probe })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

test.each([
  [
    "/cmr/upgrade/show-devices",
    { only_upgradable: false },
    "number=*A only-upgradable=no without-paging",
  ],
  ["/cmr/alert/show-devices", { on_only: true }, "number=*A on-only=yes without-paging"],
  [
    "/cmr/device/wifi-logs",
    { authorized_network: true, event: "failed" },
    "numbers=*A event=failed once",
  ],
  ["/interface/wifi/dashboard/show", {}, "interface=*A once"],
] as const)("bounds %s and checks the actual parent", async (action, filters, expected) => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("ok password=hidden");
  const result = await run("read_routeros_dashboard", {
    request: { action, id: "*A", ...filters },
  });
  expect(command.mock.calls[0]?.[0]).toBe(
    `${
      action.startsWith("/interface")
        ? "/interface wifi"
        : action.slice(0, action.lastIndexOf("/")).replaceAll("/", " ").trim().replace(/^/, "/")
    } print count-only where .id=*A`,
  );
  expect(command.mock.calls[1]?.[0]).toBe(`/${action.slice(1).replaceAll("/", " ")} ${expected}`);
  expect(result).not.toContain("hidden");
});

test.each([
  ["show-clients", "conn,disconn,fail", { conn: 3, fail: 1 }],
  ["show-logs", "time,event,reason,signal,rx-bytes,tx-bytes", { event: "failed", signal: -60 }],
] as const)(
  "Wi-Fi %s reads the selected fields and distinguishes an empty history from failure",
  async (suffix, fields, row) => {
    const action = `/interface/wifi/dashboard/${suffix}`;
    const name = "read_routeros_dashboard";
    const filters = {
      action,
      authorized_network: true,
      address: "02:11:22:33:44:55",
      bssid: "02:11:22:33:44:66",
      event: "failed",
      time: "6h",
      time_start: "2026-03-01T10:00:00",
      time_end: "2026-03-02",
    };
    const request = { ...filters, id: ["*A", "*B"] };
    command
      .mockResolvedValueOnce("2")
      .mockResolvedValueOnce(
        JSON.stringify([{ ...row, address: "hidden", "dhcp-hostname": "private" }]),
      );
    const response = await run(name, { request });
    expect(typeof response === "string" && JSON.parse(response)).toEqual(
      Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)])),
    );
    expect(command.mock.calls[0]?.[0]).toBe(
      "/interface wifi print count-only where .id=*A or .id=*B",
    );
    expect(command.mock.calls[1]?.[0]).toBe(
      `:put [:serialize to=json options=json.no-string-conversion value=[/interface wifi dashboard ${suffix} interface=*A,*B address=02:11:22:33:44:55 bssid=02:11:22:33:44:66 event=failed time=6h time-start="2026-03-01 10:00:00" time-end=2026-03-02 duration=1s as-value proplist=${fields}]]`,
    );
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("null");
    expect(await run(name, { request: { ...request, id: "*A" } })).toContain("No matching");
    expect(command.mock.calls.at(-1)?.[0]).toContain("interface=*A ");
    command.mockResolvedValueOnce(JSON.stringify(Array.from({ length: 500 }, () => row)));
    const full = await run(name, { request: { ...request, id: "all" } });
    if (typeof full !== "string") throw new TypeError("Missing dashboard output");
    expect(full.length).toBeLessThanOrEqual(8192);
    expect(full).toMatch(/\n\[truncated\]$/);
    expect(() =>
      full
        .split("\n")
        .slice(0, -1)
        .forEach((line) => JSON.parse(line)),
    ).not.toThrow();
    for (const raw of ["", "failure: no permissions", "invalid json", '[{"address":"private"}]']) {
      command.mockResolvedValueOnce(raw);
      expect(await run(name, { request: { ...request, id: "all" } })).toMatch(/^Error/);
      expect(command.mock.calls.at(-1)?.[0]).not.toContain("interface=");
    }
    for (const change of [
      { id: [] },
      { id: ["*3;quit"] },
      { id: "*A,*B" },
      { authorized_network: false },
      { time: "-1h" },
      { time: "4294967296s" },
      { time_start: "2026-02-29" },
      { time_end: "2026-03-01 25:00:00" },
    ])
      await expect(run(name, { request: { ...request, ...change } })).rejects.toThrow();
    command.mockClear();
    expect(
      await run(name, { request: { ...request, time_start: "2026-03-02 00:00:00.001" } }),
    ).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
  },
);
test.each([
  ["show-clients", "conn", "signal", 0],
  ["show-logs", "signal", "conn", -59],
] as const)(
  "Wi-Fi %s samples only requested fields, with separate lookback and frame controls",
  async (suffix, field, other, value) => {
    const request = {
      action: `/interface/wifi/dashboard/${suffix}`,
      id: "*A",
      authorized_network: true,
      time: "6h",
      duration: "0.8s",
      freeze_frame_interval: "200ms",
      without_paging: true,
      as_value: true,
      proplist: [field, "address"],
    };
    const read = (overrides: Record<string, unknown> = {}) =>
      run("read_routeros_dashboard", { request: { ...request, ...overrides } });
    for (const change of [
      { proplist: [other] },
      { proplist: [field, field] },
      { duration: "20123us" },
      { freeze_frame_interval: "1s" },
    ])
      expect(await read(change)).toMatch(/^Error:/);
    for (const change of [
      { authorized_network: false },
      { proplist: [] },
      { duration: "6s" },
      { freeze_frame_interval: "10ms" },
      { once: true },
    ])
      await expect(read(change)).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
    const data = { [field]: value, address: "02:11:22:33:44:55" };
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(JSON.stringify([{ ...data, private: "hidden" }]));
    expect(await read()).toBe(JSON.stringify([data]));
    expect(command.mock.calls[1]?.[0]).toContain(
      `interface=*A time=6h duration=800ms freeze-frame-interval=200ms without-paging as-value proplist=${field},address`,
    );
    command.mockResolvedValueOnce("null");
    expect(await read({ id: "all" })).toBe("[]");
    command.mockResolvedValueOnce(JSON.stringify(data));
    expect(await read({ id: "all", as_value: false, proplist: [field] })).toBe(
      JSON.stringify({ [field]: String(value) }),
    );
    for (const raw of [
      "",
      "failure: denied",
      '{"private":"hidden"}',
      JSON.stringify(Array.from({ length: 500 }, () => data)),
    ]) {
      command.mockResolvedValueOnce(raw);
      expect(await read({ id: "all" })).toMatch(/^Error:/);
    }
  },
);

test("Wi-Fi interface selection checks every target and only all omits the filter", async () => {
  const show = (id: unknown) =>
    run("read_routeros_dashboard", { request: { action: "/interface/wifi/dashboard/show", id } });
  await expect(show(undefined)).rejects.toThrow();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("ifaces: 2")
    .mockResolvedValueOnce("ifaces: 3");
  expect(await show(["*1", "*01"])).toMatch(/^Error/);
  expect(await show(["*1", "*2"])).toBe("ifaces: 2");
  expect(await show("all")).toBe("ifaces: 3");
  expect(command.mock.calls.slice(-2).map(([c]) => c)).toEqual([
    "/interface wifi dashboard show interface=*1,*2 once",
    "/interface wifi dashboard show once",
  ]);
});

test("Wi-Fi log and client queries require explicit network authorization", async () => {
  for (const action of [
    "/cmr/device/wifi-logs",
    "/interface/wifi/dashboard/show-logs",
    "/interface/wifi/dashboard/show-clients",
  ]) {
    await expect(
      run("read_routeros_dashboard", { request: { action, id: "*A" } }),
    ).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
});

test("CMR accepts EAP identities and group names independently of credentials", async () => {
  const menu = "/cmr/wifi";
  const properties = {
    "security.eap-username": "branch 1",
    "security.eap-anonymous-identity": "anonymous",
  };
  command.mockResolvedValueOnce("*F");
  await run("add_routeros_item", { menu, confirm_menu: menu, properties });
  expect(command.mock.calls[0]?.[0]).toContain(
    'security.eap-username="branch 1" security.eap-anonymous-identity=anonymous',
  );
  const target = { menu, id: "*F", confirm_target: `${menu} *F` };
  await run("edit_routeros_item", {
    ...target,
    unset: Object.keys(properties),
    properties: { "security.multi-passphrase-group": "staff" },
  });
  expect(command.mock.calls[3]?.[0]).toBe(
    "/cmr wifi set numbers=*F !security.eap-username !security.eap-anonymous-identity security.multi-passphrase-group=staff",
  );
});

test.each([
  [
    "/interface/lte",
    "pin",
    "sim_pin",
    "0835",
    { master: "lte1", "apn-profile": "lab", disabled: true },
  ],
  [
    "/certificate/scep-server/ra",
    "challenge-password",
    "scep_challenge_password",
    "challenge193",
    { name: "ra", template: "client", "server-url": "https://ca.example.test", disabled: true },
  ],
  [
    "/iot/lora/servers",
    "key",
    "lora_auth_key",
    "lora193",
    { name: "lns", protocol: "LNS", address: "lns.example.test", ssl: true },
  ],
  [
    "/iot/lora/servers",
    "key",
    "lora_auth_key",
    "cups193",
    { name: "cups", protocol: "CUPS", address: "cups.example.test", ssl: true },
  ],
] as const)(
  "stage protected credentials for %s separately from properties",
  async (menu, field, input, value, properties) => {
    const args = { menu, confirm_menu: menu, properties, [input]: value };
    expect(JSON.stringify(redact(args))).not.toContain(value);
    expect(redactAuditText(JSON.stringify({ [input]: value }).slice(0, -1))).not.toContain(value);
    const preview = JSON.parse(z.string().parse(await run("add_routeros_item", { menu })));
    expect(preview.credential_inputs).toContain(input);
    expect(preview.values).not.toContain(field);
    const info = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "add", field })),
    );
    expect(info.fields).toMatchObject([
      { name: field, input_key: input, sensitive: true, type: "string" },
    ]);
    expect(bindings(`${menu}/add`, [])[0]?.fields).toContain(field);
    expect(
      await run("add_routeros_item", { ...args, properties: { ...properties, [field]: value } }),
    ).toMatch(/^Error:/);
    expect(
      await run("add_routeros_item", {
        ...args,
        properties: {
          ...properties,
          ...("ssl" in properties ? { ssl: false } : { disabled: false }),
        },
      }),
    ).toMatch(/^Error:/);
    expect(await run("add_routeros_item", { ...args, properties: {} })).toMatch(/^Error:/);
    if ("ssl" in properties)
      expect(
        await run("add_routeros_item", { ...args, properties: { ...properties, protocol: "UDP" } }),
      ).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    expect(await run("add_routeros_item", args)).toContain("Created and verified");
    expect(command.mock.calls[0]?.[0]).toContain(`${field}=${value}`);
    expect(command.mock.calls[1]?.[0]).not.toContain(value);
    command.mockRejectedValueOnce(new Error(value));
    expect(await run("add_routeros_item", args)).not.toContain(value);
  },
);
test.each([
  ["/routing/rip/interface-template", "secret", "password", "disabled=yes and !key-chain"],
  ["/tool/romon/port", "secret", "secrets", "disabled=yes and !default and !dynamic"],
  ["/user-manager/router", "secret", "shared-secret", "disabled=yes"],
  [
    "/ip/socksify",
    "socks5_password",
    "socks5-password",
    'disabled=yes and !dynamic and socks5-user!=""',
  ],
  ["/ip/smb/users", "secret", "password", "disabled=yes and !default"],
  ["/ip/socks/users", "secret", "password", "disabled=yes"],
  ["/routing/rip/keys", "secret", "key", "disabled=yes"],
  ["/interface/wifi/security/multi-passphrase", "secret", "passphrase", "disabled=yes"],
  ["/certificate/scep-server/ra", "scep_challenge_password", "challenge-password", "disabled=yes"],
  ["/iot/lora/servers", "lora_auth_key", "key", "ssl=yes and (protocol=LNS or protocol=CUPS)"],
])("rotate %s secrets without reading them back", async (menu, input, field, guard) => {
  const edit = (extra = {}) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      [input]: "private-test",
      ...extra,
    });
  expect(
    JSON.parse(z.string().parse(await run("edit_routeros_item", { menu }))).credential_inputs,
  ).toContain(input);
  expect(bindings(`${menu}/set`, [])[0]?.fields).toContain(field);
  expect(
    JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field })),
    ).fields[0],
  ).toMatchObject({ name: field, input_key: input, sensitive: true });
  expect(await edit({ properties: { [field]: "secret" } })).toMatch(/^Error:/);
  expect(
    await edit({ properties: input === "lora_auth_key" ? { ssl: false } : { disabled: false } }),
  ).toMatch(/^Error:/);
  expect(await edit({ menu: "/ip/pool", confirm_target: "/ip/pool *A" })).toMatch(/^Error:/);
  expect(await edit({ unset: ["comment"] })).toMatch(/^Error:/);
  expect(await edit({ confirm_target: `${menu} *B` })).toMatch(/^Error:/);
  expect(JSON.stringify(redact({ [input]: "private-test" }))).not.toContain("private-test");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit()).toContain("Expected a disabled");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await edit()).toContain("without reading");
  expect(command.mock.calls[0]?.[0]).toContain(`where .id=*A and ${guard}`);
  expect(command.mock.calls[1]?.[0]).toContain(`set numbers=*A ${field}=private-test`);
  expect(command.mock.calls[2]?.[0]).toEqual(command.mock.calls[0]?.[0]);
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("private-test"));
  expect(await edit()).toContain("Credential change unconfirmed");
});
test.each([
  ["/ip/socks/users", "ب".repeat(128)],
  ["/routing/rip/keys", "ب".repeat(9)],
  ["/routing/rip/interface-template", "ب".repeat(9)],
  ["/interface/wifi/security/multi-passphrase", "short"],
  ["/interface/wifi/security/multi-passphrase", "ب".repeat(32)],
])(
  "%s rejects out-of-range replacement credentials by byte count before I/O",
  async (menu, secret) => {
    const result = await run("edit_routeros_item", {
      menu,
      id: "*1",
      confirm_target: `${menu} *1`,
      secret,
    });
    expect(result).toContain("bytes");
    expect(result).not.toContain(secret);
    expect(command).not.toHaveBeenCalled();
  },
);
test("credential rotation leaves account activation separate and checks the disabled state again", async () => {
  const menu = "/ip/smb/users";
  const input = {
    menu,
    id: "*A",
    confirm_target: `${menu} *A`,
    secret: "fixture-rotation",
    properties: { "read-only": true },
  };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("edit_routeros_item", input)).toContain("unconfirmed");
  expect(command.mock.calls[2]?.[0]).toBe(
    "/ip smb users print count-only where .id=*A and disabled=yes and !default and read-only=yes",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("failure: password=fixture-rotation");
  expect(await run("edit_routeros_item", input)).toBe("Error: RouterOS rejected the edit.");
});
test("LTE APN syntax follows the target version and rejects incompatible updates", async () => {
  const update = (patch = {}) => run("update_lte_interface", { name: "lte1", ...patch });
  const menu = "/interface/lte";
  const create = (properties = {}) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  version.minor = 25;
  expect(await create({ master: "lte1", "apn-profile": "lab" })).toContain(
    "requires RouterOS 7.26",
  );
  expect(await update({ master: "lte2" })).toContain("requires RouterOS 7.26");
  expect(await update({ apn_profile: "work", apn_profiles: "lab" })).toContain("only one");
  expect(command).not.toHaveBeenCalled();
  await update({ apn_profile: "lab", mtu: "auto" });
  expect(command.mock.calls[0]?.[0]).toContain("apn-profiles=lab mtu=auto");
  await update({ apn_profiles: "work,lab" });
  expect(command.mock.calls[2]?.[0]).toContain("apn-profiles=work,lab");
  command.mockClear();
  version.minor = 26;
  expect(await update({ apn_profiles: "work,lab" })).toContain("one APN");
  for (const apn_profiles of ["work,,lab", "work,lab,work", "work, lab"])
    await expect(update({ apn_profiles })).rejects.toThrow();
  await update({ apn_profiles: "work" });
  expect(command.mock.calls[0]?.[0]).toContain("apn-profile=work");
  command.mockClear();
  expect(await update({ modem_init: "", unset: ["modem-init"] })).toContain("either");
  for (const bad of [
    {},
    { "apn-profile": "lab" },
    { master: "lte1" },
    { "apn-profiles": "lab,work" },
    { "apn-profile": "lab", "apn-profiles": "test" },
  ])
    expect(await create(bad)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F");
  await create({ master: "lte1", "apn-profiles": "work", operator: "00101", mtu: "auto" });
  expect(command.mock.calls[0]?.[0]).toContain(
    "master=lte1 operator=00101 mtu=auto apn-profile=work",
  );
});
test("LTE APN copies clear inherited SIM and startup settings, then check the disabled row", async () => {
  const menu = "/interface/lte",
    properties = {
      name: "lte-lab",
      master: "lte1",
      "apn-profile": "work",
      disabled: true,
      "copy-from": "*C",
    };
  const create = (extra = {}) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties: { ...properties, ...extra } });
  for (const patch of [
    { disabled: false },
    { operator: "123" },
    { mtu: 67 },
    { "network-mode": "other" },
    { band: "3,foo" },
    { "modem-init": "AT;other" },
  ])
    expect(await create(patch)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  expect(await create()).toContain("Duplicate");
  command
    .mockClear()
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F");
  expect(await create()).toContain("verified *F");
  expect(command.mock.calls[2]?.[0]).toContain('pin="" modem-init="" copy-from=*C');
  expect(command.mock.calls[4]?.[0]).toContain(
    ".id=*F and name=lte-lab and master=lte1 and apn-profile=work and disabled=yes",
  );
  expect(command.mock.calls[4]?.[0]).not.toMatch(/pin|modem-init/);
});
test("LTE settings allow documented modem forms and keep SIM errors private", async () => {
  const update = (patch = {}) => run("update_lte_interface", { name: "lte1", ...patch });
  for (const patch of [
    { pin: "abcd" },
    { pin: "123" },
    { modem_init: 'AT%CLCMD=1,1,1,2,"24701"\nAT' },
    { unset: ["pin"] },
    { apn_profile: "a,b" },
  ])
    await expect(update(patch)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  await update({
    modem_init: 'AT%CLCMD=1,1,6300,384,"24701",6300,385,"24701"',
    network_mode: "lte,5g",
    band: "3,7",
  });
  expect(command.mock.calls[0]?.[0]).toContain(
    'modem-init="AT%CLCMD=1,1,6300,384,\\"24701\\",6300,385,\\"24701\\""',
  );
  await update({ modem_init: 'AT^SYSCFGEX="03",3FFFFFFF,2,4,40,,' });
  expect(command.mock.calls[2]?.[0]).toContain("AT^SYSCFGEX");
  await update({ band: "", nr_band: "", operator: "", modem_init: "", pin: "" });
  expect(command.mock.calls[4]?.[0]).toContain(
    'nr-band="" operator="" band="" modem-init="" pin=""',
  );
  command.mockRejectedValueOnce(new Error("test 0123"));
  expect(await update({ pin: "0123" })).not.toContain("0123");
});
test.each([
  "/routing/id",
  "/routing/table",
  "/routing/bgp/connection",
  "/routing/ospf/instance",
  "/tool/traffic-monitor",
  "/interface/ovpn-client",
  "/interface/ovpn-server/server",
  "/zerotier",
])("rename %s atomically with other fields and verify the original ID", async (menu) => {
  const tool = dedicatedOperations.get(`${menu}/set`)!;
  const rename = () =>
    run(tool, {
      name: "before",
      new_name: "after",
      comment: "reviewed",
      confirm: true,
      ...(menu === "/interface/ovpn-client" ? { disabled: true } : {}),
    });
  expect(bindings(`${menu}/set`, [])[0]?.fields).toEqual(
    expect.arrayContaining(["numbers", "disabled", "name"]),
  );
  const fields = JSON.parse(
    z
      .string()
      .parse(await run("describe_routeros_fields", { menu, operation: "edit", field: "name" })),
  );
  expect(fields.fields[0].input_key).toBe("new_name");
  command.mockResolvedValueOnce("*A;*B");
  expect(await rename()).toContain("exactly one");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockClear().mockResolvedValueOnce("*A").mockResolvedValueOnce("1");
  expect(await rename()).toContain("Duplicate");
  expect(command).toHaveBeenCalledTimes(2);
  for (const count of ["0", "1"]) {
    command
      .mockClear()
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(count);
    expect(await rename()).toContain(count === "1" ? "verified on *A" : "unconfirmed");
    const calls = command.mock.calls.map(([text]) => text);
    expect(calls[0]).toContain("find where name=before");
    expect(calls[1]).toContain("print count-only where name=after");
    expect(calls[2]).toContain("set numbers=*A name=after");
    if (menu === "/interface/ovpn-client") {
      expect(calls[1]).toContain("/interface print");
      expect(calls[2]).toContain("disabled=yes");
    }
    expect(calls[2]).toContain("comment=reviewed");
    expect(calls[3]).toContain("where .id=*A and name=after");
  }
});
test.each([
  ["set_dhcp_client", "/ip dhcp-client"],
  ["update_igmp_proxy_interface", "/routing igmp-proxy interface"],
])("%s moves only one static row and verifies its original ID", async (tool, path) => {
  const move = () => run(tool, { interface: "ether2", new_interface: "ether3", disabled: true });
  command.mockResolvedValueOnce("*A;*B");
  expect(await move()).toContain("exactly one");
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("0");
  expect(await move()).toContain("destination interface");
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await move()).toContain("Duplicate");
  expect(command.mock.calls.some(([text]) => text.includes(" set "))).toBe(false);
  for (const count of ["0", "1"]) {
    command
      .mockClear()
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(count);
    expect(await move()).toContain(count === "1" ? "verified on *A" : "unconfirmed");
    const match = (name: string) =>
      tool === "set_dhcp_client" ? `([:tostr $"interface"]="${name}")` : `interface=${name}`;
    expect(command.mock.calls.map(([text]) => text)).toEqual([
      `:put [${path} find where ${match("ether2")} and !dynamic]`,
      "/interface print count-only where name=ether3",
      `${path} print count-only where ${match("ether3")}`,
      `${path} set numbers=*A interface=ether3 disabled=yes`,
      `${path} print count-only where .id=*A and ${match("ether3")}`,
    ]);
  }
});
test("moving an IGMP entry to all cannot unset the same selector", async () => {
  const args = { interface: "ether2", new_interface: "all" };
  expect(await run("update_igmp_proxy_interface", { ...args, unset: ["interface"] })).toMatch(
    /^Error:/,
  );
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("update_igmp_proxy_interface", args)).toContain("verified on *A");
  expect(command.mock.calls[2]?.[0]).toContain("set numbers=*A interface=all");
});
test("static lease moves verify both servers and accept omitted server on shared leases", async () => {
  const move = (server: string, new_server: string) =>
    run("update_dhcp_lease", { id: "*A", server, new_server, confirm: true });
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await move("all", "lab")).toContain("destination DHCP server");
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await move("all", "lab")).toContain("unverified");
  const shared = "(!server or server=all)";
  const check = "/ip dhcp-server lease print count-only where .id=*A and dynamic=no and ";
  expect(command.mock.calls.map(([text]) => text)).toEqual([
    check + shared,
    "/ip dhcp-server print count-only where name=lab",
    "/ip dhcp-server lease set numbers=*A server=lab",
    `${check}server=lab`,
  ]);
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await move("lab", "all")).toContain("verified on *A");
  expect(command.mock.calls[2]?.[0]).toBe(check + shared);
  await run("list_dhcp_leases", { server: "all", dynamic: false });
  expect(command.mock.calls[3]?.[0]).toContain(`where ${shared} dynamic=no`);
});
test("IPv4 route type cannot be set and unset in the same write", async () => {
  for (const key of ["type", "blackhole"])
    expect(await run("update_route", { route_id: "*A", type: "blackhole", unset: [key] })).toMatch(
      /^Error:/,
    );
  expect(command).not.toHaveBeenCalled();
});

test("Router ID election uses flags, verifies canonical order and rejects abbreviated VRFs", async () => {
  const name = "edge";
  for (const fields of [
    { id: "not-an-ip" },
    { select_dynamic_id: "ether1" },
    { select_dynamic_id: "lowest,,only-active" },
  ])
    await expect(run("add_routing_id", { name, ...fields })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("add_routing_id", { name, select_from_vrf: "ma" })).toContain("exact");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F name=edge");
  expect(
    await run("add_routing_id", {
      name,
      select_from_vrf: "main",
      select_dynamic_id: "lowest, only-vrf",
    }),
  ).toContain("success");
  expect(command.mock.calls[1][0]).toContain("select-dynamic-id=lowest,only-vrf");
  expect(command.mock.calls[2][0]).toContain('[:tostr $"select-dynamic-id"]="only-vrf;lowest"');
});

test.each(["id", "table"])("routing %s changes only the matching static row", async (kind) => {
  const name = "edge";
  command.mockResolvedValue("*A;*B");
  for (const tool of [`remove_routing_${kind}`, `set_routing_${kind}_enabled`])
    expect(await run(tool, { name, enabled: false })).toContain("exactly one");
  expect(
    command.mock.calls.every(([line]) => line.includes("find where name=edge and !dynamic")),
  ).toBe(true);
  command.mockClear().mockResolvedValueOnce("0");
  const input = { name, row_id: "*B" };
  expect(await run(`remove_routing_${kind}`, input)).toContain("editable");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0][0]).toContain(".id=*B and name=edge and !dynamic");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await run(`remove_routing_${kind}`, input)).toContain("success");
  expect(command.mock.calls[1][0]).toBe(`/routing ${kind} remove numbers=*B`);
});

test("routing rules reject discarded lookup fields even when inheriting the action", async () => {
  for (const action of ["mangle", "drop", "unreachable"]) {
    for (const field of [{ table: "main" }, { realm: 0 }])
      expect(await run("add_routing_rule", { action, ...field })).toContain("Only lookup");
  }
  expect(await run("update_routing_rule", { rule_id: "*A", table: "" })).toContain("cannot clear");
  expect(
    await run("update_routing_rule", { rule_id: "*A", interface: "ether1", unset: ["interface"] }),
  ).toContain("unset");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("drop");
  expect(await run("update_routing_rule", { rule_id: "*A", realm: 5 })).toContain("Only lookup");
  expect(await run("add_routing_rule", { copy_from: "*A", table: "main" })).toContain(
    "Only lookup",
  );
  expect(
    await run("reset_routeros_properties", {
      menu: "/routing/rule",
      id: "*A",
      properties: { table: "main" },
    }),
  ).toContain("Only lookup");
  expect(
    command.mock.calls.every(([line]) => line.includes("get number=*A value-name=action")),
  ).toBe(true);
});

test("rule resets emit the VRF switch and check cleared match conditions before success", async () => {
  const input = { menu: "/routing/rule", id: "*A", properties: { action: "lookup", vrf: true } };
  command.mockImplementation(async (line) => {
    if (line.includes("inspect"))
      return "self reset cmd\nchild numbers arg\nchild action arg\nchild vrf arg";
    if (line.includes("print detail")) return "*A X action=lookup";
    if (line.includes(" reset numbers=")) return "";
    if (line.includes('[:tostr $"src-address"]')) return "0";
    return "1";
  });
  const plan = JSON.parse(z.string().parse(await run("reset_routeros_properties", input)));
  expect(plan.command).toContain("action=lookup vrf");
  expect(JSON.stringify(plan)).toContain("removing all match conditions");
  expect(
    await run("reset_routeros_properties", { ...input, confirm_target: plan.confirm_target }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain("and vrf");
});

test("7.17.2 rules lack chains, realm, VRF and mangle", async () => {
  version.minor = 17;
  version.patch = 2;
  for (const fields of [{ chain: "user" }, { realm: 0 }, { vrf: false }, { action: "mangle" }])
    expect(await run("add_routing_rule", fields)).toContain("7.17.2");
  expect(await run("update_routing_rule", { rule_id: "*A", unset: ["realm"] })).toContain("7.17.2");
  expect(await run("read_routeros_table", { menu: "/routing/rule", fields: ["vrf"] })).toContain(
    "vrf",
  );
  expect(command).not.toHaveBeenCalled();
});

test("RouterOS 6 uses the IPv4 rule menu and stores host matches as /32", async () => {
  version.major = 6;
  try {
    expect(await run("add_routing_rule", { min_prefix: 0 })).toContain("requires RouterOS 7");
    expect(await run("add_routing_rule", { src_address: "2001:db8::1" })).toContain("IPv4");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("*A").mockResolvedValueOnce("1").mockResolvedValueOnce("1");
    expect(await run("add_routing_rule", { src_address: "192.0.2.1" })).toContain("verified");
    expect(command.mock.calls[0][0]).toContain("/ip route rule add");
    expect(command.mock.calls[2][0]).toContain("src-address=192.0.2.1/32");
  } finally {
    version.major = 7;
  }
});

test("routing table renames protect main and reject name conflicts before I/O", async () => {
  for (const patch of [
    { name: "main" },
    { new_name: "main" },
    { unset: ["name"] },
    { unset: ["numbers"] },
  ])
    expect(
      await run("update_routing_table", { name: "before", new_name: "after", ...patch }),
    ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("LTE rename checks the source, new interface name and readback selector", async () => {
  const args = { name: "lte1", new_name: "uplink" };
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await run("update_lte_interface", args)).toContain("Duplicate");
  command
    .mockClear()
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("update_lte_interface", args)).toContain("verified on *F");
  expect(command.mock.calls[2]?.[0]).toContain("numbers=*F name=uplink");
  expect(command.mock.calls[3]?.[0]).toContain(".id=*F and name=uplink");
  const info = JSON.parse(
    z.string().parse(
      await run("describe_routeros_fields", {
        menu: "/interface/lte",
        operation: "edit",
        field: "name",
      }),
    ),
  );
  expect(info.fields[0].input_key).toBe("new_name");
  expect(bindings("/interface/lte/set", [])[0]?.fields).toContain("modem-init");
});
test("LoRa settings depend on the effective server protocol", async () => {
  const menu = "/iot/lora/servers";
  const add = (extra = {}) =>
    run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { name: "lab", address: "server.test", protocol: "UDP", ...extra },
    });
  for (const fields of [
    { interval: 600 },
    { protocol: "CUPS", interval: 599 },
    { protocol: "CUPS", interval: 4294967296 },
    { protocol: "LNS", port: 0 },
    { port: 8800 },
    { ssl: false },
    { certificate: "none" },
    { "up-port": 65536 },
    { protocol: "LNS", interval: 600 },
    { protocol: "CUPS", netid: "n" },
    { protocol: "LNS", joineui: "test" },
    { protocol: "CUPS", "down-port": 1700 },
  ]) {
    expect(await add(fields)).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F");
  expect(await add({ "up-port": 1700, "down-port": "1701", netid: "n", joineui: "j" })).toContain(
    "verified",
  );
  const change = () =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { interval: 600 },
    });
  command.mockClear().mockResolvedValueOnce("LNS");
  expect(await change()).toContain("requires CUPS");
  expect(command.mock.calls[0]?.[0]).toContain("get number=*A value-name=protocol");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockResolvedValueOnce("CUPS")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await change()).toContain("accepted");
  expect(command.mock.calls[3]?.[0]).toContain("set numbers=*A interval=600");
  command.mockResolvedValueOnce("*F");
  expect(await add({ protocol: "CUPS", interval: "4294967295", port: 65535 })).toContain(
    "verified",
  );
});
test("LoRa copies require a matching source protocol and replace server credentials", async () => {
  const menu = "/iot/lora/servers",
    properties = {
      name: "new",
      address: "server.test",
      protocol: "LNS",
      ssl: true,
      "copy-from": "*C",
    };
  const add = (extra = {}) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties, ...extra });
  expect(await add()).toContain("replacement LoRa key");
  expect(command).not.toHaveBeenCalled();
  const auth = { lora_auth_key: "new-secret" };
  command.mockResolvedValueOnce("0");
  expect(await add(auth)).toContain("same protocol");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F");
  expect(await add(auth)).toContain("verified *F");
  expect(command.mock.calls[0]?.[0]).toContain(".id=*C and protocol=LNS");
  expect(command.mock.calls[3]?.[0]).toContain("key=new-secret");
  expect(command.mock.calls[3]?.[0]).toContain("certificate=none copy-from=*C");
  expect(command.mock.calls[5]?.[0]).toContain(".id=*F and name=new");
  expect(command.mock.calls[5]?.[0]).toContain("(!certificate or certificate=none)");
  expect(command.mock.calls[5]?.[0]).not.toContain("new-secret");
});
test("SCEP registration authority copies reserve a new path and stage a fresh challenge", async () => {
  const menu = "/certificate/scep-server/ra",
    properties = {
      name: "ra2",
      "server-url": "https://ca.example.test",
      template: "client",
      "ra-path": "/scep/new",
      "copy-from": "*C",
      disabled: true,
    };
  const add = (extra = {}) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties, ...extra });
  expect(await add()).toContain("fresh challenge");
  const auth = { scep_challenge_password: "new-secret" };
  expect(await add({ ...auth, properties: { ...properties, "ra-path": "" } })).toContain(
    "distinct ra-path",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1");
  expect(await add(auth)).toContain("already exists");
  expect(command.mock.calls[0]?.[0]).toContain("name=ra2 or ra-path=/scep/new");
  command
    .mockClear()
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0");
  expect(await add(auth)).toContain("Copied settings unconfirmed");
  expect(command.mock.calls[2]?.[0]).toContain("challenge-password=new-secret");
  expect(command.mock.calls[2]?.[0]).toContain("on-smart-card=no copy-from=*C");
  expect(command.mock.calls[4]?.[0]).not.toContain("new-secret");
});
test("SCEP registration authorities accept an explicit smart card switch", async () => {
  const menu = "/certificate/scep-server/ra";
  const properties = {
    name: "lab",
    "server-url": "https://ca.example.test",
    template: "client",
    "on-smart-card": true,
  };
  command.mockResolvedValueOnce("*F");
  await run("add_routeros_item", { menu, confirm_menu: menu, properties });
  expect(command.mock.calls[0]?.[0]).toContain("on-smart-card=yes");
  const target = { menu, id: "*F", confirm_target: `${menu} *F` };
  await run("edit_routeros_item", { ...target, properties: { "on-smart-card": false } });
  expect(command.mock.calls[3]?.[0]).toBe(
    "/certificate scep-server ra set numbers=*F on-smart-card=no",
  );
  expect(
    await run("edit_routeros_item", { ...target, properties: { "on-smart-card": "yes" } }),
  ).toMatch(/Expected a boolean/);
});

const alertMenu = "/cmr/alert";
const alertEdit = { menu: alertMenu, id: "*A", confirm_target: "/cmr/alert *A" };
const alertActions = {
  script: { name: "reviewed", reviewed: true, variables: ["device", "version"] },
  webhook: {
    url: "https://example.org/private-hook",
    method: "post",
    body: "notify [device]",
    headers: ["Content-Type: text/plain", "X-Example: private-header"],
  },
};
test("disabled CMR alerts use reviewed named scripts and exact webhook lists without exposing actions", async () => {
  const input = {
    menu: alertMenu,
    confirm_menu: alertMenu,
    properties: { name: "cpu", disabled: true, "cpu-above": 80 },
    cmr_actions: alertActions,
  };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await run("add_routeros_item", input)).toContain("verified *F");
  expect(command.mock.calls[0]?.[0]).toContain("script print count-only where name=reviewed");
  const write = command.mock.calls[2]![0];
  expect(write).toContain("action.script=reviewed action.script-vars=device,version");
  expect(write).toContain("action.http-method=post");
  expect(write).toContain("Content-Type: text/plain,X-Example: private-header");
  const check = command.mock.calls[4]![0];
  expect(check).toContain("find where .id=*F and disabled");
  expect(check).toContain("device;version");
  expect(check).toContain("Content-Type: text/plain;X-Example: private-header");
  for (const body of [write, check])
    expect(redactAuditText(body)).not.toMatch(/private-hook|private-header|notify/);
  for (const broad of [true, false]) {
    expect(JSON.stringify(auditArguments("add_routeros_item", input, broad))).not.toContain(
      "private-",
    );
    expect(
      JSON.stringify(
        auditArguments("invoke_tool", { name: "add_routeros_item", arguments: input }, broad),
      ),
    ).not.toContain("private-");
    expect(
      JSON.stringify(
        auditArguments(
          "edit_routeros_item",
          { properties: { "action.http-body": "hidden" } },
          broad,
        ),
      ),
    ).not.toContain("hidden");
  }
  expect(input.cmr_actions.webhook.body).toContain("notify");
});
test.each(["add", "set"])(
  "CMR %s advertises separate action inputs, not arbitrary properties",
  async (operation) => {
    const describe = async (field: string) =>
      JSON.parse(
        z
          .string()
          .parse(await run("describe_routeros_fields", { menu: alertMenu, operation, field })),
      ).fields[0];
    expect(await describe("action.http-headers")).toMatchObject({
      input_key: "cmr_actions.webhook.headers",
      type: "array",
      sensitive: true,
    });
    expect(await describe("action.script")).toMatchObject({
      input_key: "cmr_actions.script.name",
      type: "string",
    });
    expect((await describe("action.http-method")).enum).toContain("patch");
    expect(command).not.toHaveBeenCalled();
  },
);
test("CMR copies clear inherited actions and check every field on the new disabled row", async () => {
  const fields = [
    "action.script",
    "action.script-vars",
    "action.http-url",
    "action.http-method",
    "action.http-body",
    "action.http-headers",
  ];
  const properties = { name: "clone", "copy-from": "*C", disabled: true };
  const input = { menu: alertMenu, confirm_menu: alertMenu, properties };
  for (const op of ["add", "set"])
    expect(bindings(`${alertMenu}/${op}`, [])[0]?.fields).toEqual(expect.arrayContaining(fields));
  const preview = await run("add_routeros_item", { menu: alertMenu });
  expect(preview).toContain("webhook.headers");
  expect(
    await run("add_routeros_item", { ...input, properties: { ...properties, disabled: false } }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*D")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("false");
  expect(await run("add_routeros_item", input)).toContain("unconfirmed");
  const write = command.mock.calls[2]![0];
  expect(write).toContain("copy-from=*C");
  for (const field of fields) {
    expect(write).toContain(`!${field}`);
    expect(command.mock.calls[4]?.[0]).toContain(`get number=*D value-name=${field}`);
  }
});
test("CMR action unset targets only the requested fields of a disabled alert", async () => {
  const unset = ["action.script-vars", "action.http-body"];
  const input = { ...alertEdit, unset };
  for (const operation of ["set", "unset"]) {
    const reply = await run("describe_routeros_fields", { menu: alertMenu, operation });
    const fields = JSON.parse(z.string().parse(reply)).fields;
    for (const name of [
      ...unset,
      "action.http-url",
      "action.http-method",
      "action.http-headers",
      "action.script",
    ]) {
      expect(fields).toContainEqual(
        expect.objectContaining({ name, sensitive: true, can_unset: true }),
      );
    }
  }
  for (const extra of [
    { properties: { disabled: false } },
    { cmr_actions: alertActions },
    { unset: [...unset, "name"] },
    { unset: [...unset, "action.http-unknown"] },
    { unset: [...unset, ...unset] },
  ])
    expect(await run("edit_routeros_item", { ...input, ...extra })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("edit_routeros_item", input)).toContain("disabled");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(await run("edit_routeros_item", input)).toContain("verified");
  expect(command.mock.calls[2]![0]).toBe(
    "/cmr alert set [/cmr alert find where .id=*A and disabled] !action.script-vars !action.http-body",
  );
  const verify = command.mock.calls[3]![0];
  for (const key of unset) expect(verify).toContain(`get number=*A value-name=${key}`);
  expect(verify).not.toContain("action.http-url");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("false");
  expect(await run("edit_routeros_item", input)).toContain("unconfirmed");
});

test("CMR alert conditions distinguish zero and false from absent and group related event filters", async () => {
  const add = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu: alertMenu, confirm_menu: alertMenu, properties });
  for (const properties of [
    { name: "empty", disabled: true },
    { rebooted: false },
    { "unpaired-device-connected": false },
    { "health-value": "cpu-temperature" },
    { "health-above": 0 },
    { "health-value": "temp", "health-above": 2, "health-below": 1 },
    { "health-value": "temp", "health-above": 4294967296 },
    { "health-value": "temp", "health-below": 1.5 },
    { "disconnected-more-than": "500ms" },
    { "disconnected-more-than": "4294967296s" },
    { "upgrade-done": "yes", "upgrade-job-done": "fail" },
    { rebooted: true, "log-topics": "info" },
    { "interface-change": "running", "unpaired-device-connected": true },
  ])
    expect(await add(properties)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const properties of [
    { connected: false },
    { "upgrade-available": false },
    { "mem-below": 0 },
    { "health-value": "temp", "health-below": 0 },
    { "disconnected-more-than": "1m2s", rebooted: true },
    { "log-topics": "info", "log-regex": "event", "cpu-above": 77 },
    { "interface-change": "running", "interface-type": "ethernet" },
  ]) {
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    expect(await add(properties)).toContain("verified *F");
  }
  expect(
    await run("edit_routeros_item", { ...alertEdit, properties: { "health-below": "4294967295" } }),
  ).toContain("Edit accepted");
});
test("CMR action edits check the target at execution and clear only supplied groups", async () => {
  const input = { ...alertEdit, cmr_actions: { webhook: null } };
  command.mockResolvedValueOnce("0");
  expect(await run("edit_routeros_item", input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(await run("edit_routeros_item", input)).toContain("verified");
  const cmd = command.mock.calls[2]![0];
  expect(cmd).toContain("/cmr alert set [/cmr alert find where .id=*A and disabled]");
  expect(cmd).toContain("!action.http-url");
  expect(cmd).not.toContain("action.script");
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("private-hook"));
  const reply = await run("edit_routeros_item", {
    ...alertEdit,
    cmr_actions: { webhook: alertActions.webhook },
  });
  expect(reply).toContain("unconfirmed");
  expect(reply).not.toContain("private-hook");
});
test("CMR rejects invalid webhook and script settings before any mutation", async () => {
  const edit = (cmr_actions: unknown) => run("edit_routeros_item", { ...alertEdit, cmr_actions });
  for (const change of [
    { url: "http://example.org" },
    { url: "https://user:pass@example.org" },
    { url: "invalid" },
    { headers: ["X-Test: ok\r\nOther: x"] },
    { headers: ["Host: example.org"] },
    { headers: ["X-Test: first,second"] },
  ]) {
    await expect(edit({ webhook: { ...alertActions.webhook, ...change } })).rejects.toThrow();
  }
  for (const change of [{ name: "one;two" }, { reviewed: false }, { variables: ["a,b"] }]) {
    await expect(edit({ script: { ...alertActions.script, ...change } })).rejects.toThrow();
  }
  expect(
    await run("edit_routeros_item", {
      ...alertEdit,
      cmr_actions: alertActions,
      properties: { disabled: false },
    }),
  ).toMatch(/^Error/);
  expect(
    await run("add_routeros_item", {
      menu: "/cmr/layout",
      properties: { name: "a" },
      confirm_menu: "/cmr/layout",
      cmr_actions: alertActions,
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit(alertActions)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
});

test("CMR rejects mismatched options, arbitrary hooks and credentials", async () => {
  await expect(
    run("read_routeros_dashboard", { request: { action: "/system/dashboard/show", id: "*A" } }),
  ).rejects.toThrow();
  for (const [menu, key] of [
    ["/cmr/alert", "action.script"],
    ["/cmr/alert", "action.http-headers"],
    ["/cmr/wifi", "security.passphrase"],
    ["/cmr/wifi", "security.eap-password"],
    ["/interface/ethernet/pon", "status"],
  ] as const) {
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { [key]: "blocked" },
      }),
    ).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
});

test("7.25 and 7.26 select compatible metadata", async () => {
  for (const minor of [25, 26]) {
    version.minor = minor;
    await run("read_routeros_table", { menu: "/system/resource/hardware" });
    expect(command.mock.calls.at(-1)?.[0].includes("overcurrent")).toBe(minor === 26);
    await run("read_routeros_table", { menu: "/interface/ethernet/pon" });
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      minor === 25 ? "name,status" : "name,disabled,equipment-id",
    );
    await run("read_routeros_table", { menu: "/routing/stats/memory" });
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      minor === 25 ? "object-size" : "fragmentation",
    );
  }
});

test("routing memory get uses the public counters for the connected RouterOS release", async () => {
  const menu = "/routing/stats/memory";
  for (const minor of [25, 26]) {
    version.minor = minor;
    const values = {
      name: "routing",
      free: 100,
      "unused-objects": 1,
      "page-cell-count": 12,
      "page-slack": 2,
    };
    command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [{ ".id": "*2", ...values }] }));
    const out = await run("read_routeros_table", { menu, id: "*2", get_all: true });
    const result = JSON.parse(out as string).values;
    expect(result.free).toBe(minor === 26 ? 100 : undefined);
    for (const key of ["unused-objects", "page-cell-count", "page-slack"]) {
      expect(Object.hasOwn(result, key)).toBe(minor === 25);
      expect(printSelection(`${menu}/print proplist=${key}`)?.args.fields).toEqual([key]);
      if (minor === 25) command.mockResolvedValueOnce("value=12");
      const one = await run("read_routeros_table", { menu, id: "*2", value_name: key });
      if (minor === 26) expect(one).toMatch(/^Error:/);
      else expect(JSON.parse(z.string().parse(one)).values).toEqual({ [key]: "12" });
    }
  }
});

test("image checks and restart bind the right identifier and require an existing target", async () => {
  for (const menu of ["/app", "/container"]) {
    await run("check_routeros_image_update", { menu, id: "*F" });
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `${menu} check-update ${menu === "/app" ? "numbers" : "number"}=*F check-certificate=yes`,
    );
  }
  command
    .mockResolvedValueOnce("1\n*F")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("status=starting");
  await run("restart_container", { id: "*F" });
  expect(command.mock.calls.at(-2)?.[0]).toBe("/container restart number=*F");
});

test.each([
  [
    "add_dot1x_client",
    { interface: "ether1", identity: "lab", eap_methods: "eap-peap", anonymous_identity: "anon" },
    "anon-identity=anon",
  ],
  ["set_ntp_server", { broadcast_address: "192.0.2.255" }, "broadcast-addresses=192.0.2.255"],
  ["set_watchdog", { no_ping_delay: "3m" }, "ping-start-after-boot=3m"],
  [
    "add_ipv6_dhcp_relay",
    { name: "relay", interface: "lan", dhcp_server: "2001:db8::1", delay_time: "5s" },
    "delay-threshold=5s",
  ],
  [
    "add_ipv6_dhcp_binding",
    { duid: "0x11", iaid: 0, prefix: "2001:db8:1::/64" },
    "address=2001:db8:1::/64 ia-type=pd",
  ],
  [
    "create_mpls_ldp_instance",
    { lsr_id: "192.0.2.1", transport_addresses: "192.0.2.1", af: "ip,ipv6", preferred_afi: "ipv6" },
    "afi=ip,ipv6 preferred-afi=ipv6",
  ],
  [
    "create_isis_instance",
    { name: "core", system_id: "0001.0001.0001", areas: "49.0001", af: "ip" },
    "afi=ip",
  ],
  [
    "add_isis_interface_template",
    { instance: "core", interfaces: "ether1", levels: "l1", ptp: true, hello_interval: "3s" },
    "ptp ptp.hello-interval=3",
  ],
  [
    "add_isis_interface_template",
    { instance: "core", interfaces: "ether1", levels: "l2", hello_interval: 5 },
    "bcast.l2.hello-interval=5",
  ],
  [
    "update_connection_tracking_settings",
    { liberal_tcp_tracking: false, tcp_unacked_timeout: "2m" },
    "liberal-tcp-tracking=no tcp-unacked-timeout=2m",
  ],
] as const)("%s uses documented CLI spelling", async (name, args, expected) => {
  if (name === "add_isis_interface_template")
    command.mockResolvedValueOnce("1").mockResolvedValueOnce('{"*2":"ether1"}');
  if (name === "add_ipv6_dhcp_relay") command.mockResolvedValueOnce("1");
  await run(name, args);
  expect(
    command.mock.calls[
      name === "add_isis_interface_template" ? 2 : name === "add_ipv6_dhcp_relay" ? 1 : 0
    ]?.[0],
  ).toContain(expected);
});
test("unsupported or conflicting options never cause partial writes", async () => {
  expect(
    await run("update_ip_settings", { loose_tcp_tracking: true, allow_fast_path: false }),
  ).toMatch(/^Error/);
  expect(
    await run("update_connection_tracking_settings", { enabled: "no", max_entries: 5 }),
  ).toMatch(/^Error/);
  expect(
    await run("add_ipv6_dhcp_binding", {
      duid: "0x11",
      prefix: "2001:db8::/64",
      address: "2001:db8::1",
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});
test("copy-to verifies both partitions and never sends an unsupported from argument", async () => {
  const args = { name: "part1", copy_from: "part0" };
  expect(await run("activate_partition", args)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("activate_partition", { ...args, confirm_overwrite: "part1" })).toMatch(
    /^Error/,
  );
  expect(command).toHaveBeenCalledTimes(1);
  command.mockClear();
  await run("activate_partition", { ...args, confirm_overwrite: "part1" });
  expect(command.mock.calls.slice(0, 4).map(([v]) => v)).toEqual([
    "/partitions print count-only where name=part0 and running=yes",
    "/partitions print count-only where name=part1 and running=no",
    "/partitions copy-to [find where name=part1 and running=no]",
    "/partitions activate [find where name=part1 and running=no]",
  ]);
});
test("CMR layout and upgrade actions remain bound to the reviewed IDs", async () => {
  const request = { action: "/cmr/layout/add-devices", id: "*A", device_id: "*B" };
  expect(
    await run("manage_cmr_operation", { request, confirm_target: "/cmr/layout/add-devices *A *C" }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  await run("manage_cmr_operation", { request, confirm_target: "/cmr/layout/add-devices *A *B" });
  expect(command.mock.calls.at(-1)?.[0]).toBe("/cmr layout add-devices numbers=*A devices=*B");
  await run("manage_cmr_operation", {
    request: { action: "/cmr/upgrade/job/run-next", id: "*D" },
    confirm_target: "/cmr/upgrade/job/run-next *D",
  });
  expect(command.mock.calls.at(-1)?.[0]).toBe("/cmr upgrade job run-next number=*D");
  await run("manage_cmr_operation", {
    request: { action: "/cmr/device/upgrade", id: "*1", channel: "stable", fail_policy: "stop" },
    confirm_target: "/cmr/device/upgrade *1",
  });
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/cmr device upgrade numbers=*1 channel=stable fail-policy=stop",
  );
});
test("panel previews are local and screenshots never overwrite an existing file", async () => {
  const request = { action: "/lcd/take-screenshot", file_name: "stat.bmp" };
  expect(await run("control_routerboard_panel", { request })).toContain("Preview");
  expect(command).not.toHaveBeenCalled();
  expect(
    await run("control_routerboard_panel", { request, confirm_action: request.action }),
  ).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
  await run("control_routerboard_panel", {
    request: { action: "/beep", frequency: 600, length_ms: 200 },
    confirm_action: "/beep",
  });
  expect(command.mock.calls.at(-1)?.[0]).toBe("/beep frequency=600 length=200ms");
});

test.each([
  [
    "set_ssh_settings",
    { always_allow_password_login: false },
    "password-authentication=yes-if-no-key",
  ],
  [
    "set_ssh_settings",
    { password_authentication: "no", known_hosts_validation: true },
    "password-authentication=no known-hosts-validation=yes",
  ],
  [
    "add_logging_action",
    { name: "audit", target: "remote", bsd_syslog: true },
    "remote-log-format=syslog",
  ],
  [
    "add_rip_instance",
    { name: "edge", afi: "ipv6", update_interval: "30s" },
    "afi=ipv6 update-interval=30",
  ],
  [
    "manage_bgp_session",
    { id: "*A", action: "refresh", afi: "ipv6", confirm_target: "refresh *A ipv6" },
    "/routing bgp session refresh numbers=*A afi=ipv6",
  ],
  [
    "add_smb_share",
    { name: "audit", directory: "usb1/audit", require_encryption: true },
    "require-encryption=yes",
  ],
  ["set_sstp_server", { ciphers: ["aes256-gcm-sha384"] }, "ciphers=aes256-gcm-sha384"],
] as const)("%s accepts current properties", async (name, args, expected) => {
  await run(name, args);
  expect(command.mock.calls.map(([line]) => line).join("\n")).toContain(expected);
});
test.each([
  ["set_ssh_settings", { allow_none_crypto: true }],
  ["add_logging_action", { name: "audit", target: "remote", disabled: true }],
  ["add_rip_instance", { name: "edge", router_id: "main" }],
  ["add_pimsm_instance", { name: "edge", rp_set: "unsupported" }],
  ["create_ipsec_policy", { priority: 10 }],
  ["create_nat_rule", { chain: "srcnat", action: "masquerade", connection_state: "new" }],
  ["create_mangle_rule", { chain: "prerouting", action: "accept", routing_table: "main" }],
  ["add_dhcp_client", { interface: "wan", host_name: "test" }],
  ["add_ospf_interface_template", { area: "edge", type: "virtual-link" }],
  ["add_smb_share", { name: "audit", directory: "usb1/audit", max_sessions: 1 }],
  ["set_sstp_server", { force_aes: true }],
  ["add_ipv6_route", { dst_address: "2001:db8::/64", route_tag: 42 }],
  ["set_disk", { slot: "usb1", label: "test" }],
  ["share_disk", { slot: "usb1", smb_users: "test" }],
  ["add_iot_mqtt_broker", { name: "mqtt", address: "192.0.2.1", comment: "test" }],
] as const)("%s rejects unavailable fields on 7.26 before writing", async (name, args) => {
  expect(await run(name, args)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["save-config", { file: "backup.config" }, " file=backup.config"],
  ["load-config", { file: "backup.config", recovery_verified: true }, " file=backup.config"],
  ["reset-config", { recovery_verified: true }, ""],
  ["upgrade", { recovery_verified: true }, ""],
] as const)("SwOS %s requires the exact preview target", async (action, options, suffix) => {
  const request = { action, ...options };
  const confirm_target = `/system/swos/${action}${"file" in options ? ` ${options.file}` : ""}`;
  expect(await run("maintain_swos", { request })).toContain(confirm_target);
  expect(command).not.toHaveBeenCalled();
  if (action === "save-config") command.mockResolvedValueOnce("0");
  expect(await run("maintain_swos", { request, confirm_target })).not.toMatch(/^Error/);
  expect(command.mock.calls.map(([cmd]) => cmd)).toContain(`/system swos ${action}${suffix}`);
});

test("SwOS password rotation binds the device, quotes both values and suppresses secret output", async () => {
  const name = "maintain_swos",
    confirm_target = "fixture /system/swos/password";
  const request = { action: "password", new_password: "Example;12345", recovery_verified: true };
  for (const bad of [
    { new_password: "" },
    { new_password: "a".repeat(16) },
    { new_password: "Example;1234é" },
    { recovery_verified: false },
  ])
    await expect(run(name, { request: { ...request, ...bad }, confirm_target })).rejects.toThrow();
  expect(await run(name, { request, confirm_target: "other /system/swos/password" })).toBe(
    `Preview only. Confirm target: ${confirm_target}`,
  );
  expect(command).not.toHaveBeenCalled();
  const { auditArguments } = await import("../src/observability/event");
  expect(JSON.stringify(auditArguments(name, { request }, false))).not.toContain(
    request.new_password,
  );
  command
    .mockResolvedValueOnce(request.new_password)
    .mockResolvedValueOnce(`failure: ${request.new_password}`)
    .mockRejectedValueOnce(new Error(request.new_password));
  const result = await run(name, { request, confirm_target });
  expect(result).toContain("change requested");
  expect(result).not.toContain(request.new_password);
  expect(command.mock.calls[0]?.[0]).toBe(
    '/system swos password new-password="Example;12345" confirm-new-password="Example;12345"',
  );
  for (let i = 0; i < 2; i++) {
    const error = await run(name, { request, confirm_target });
    expect(error).toMatch(/^Error/);
    expect(error).not.toContain(request.new_password);
  }
  expect(command).toHaveBeenCalledTimes(3);
});

test("SwOS rejects overwrites, missing backups, unsafe filenames and unverified saves", async () => {
  const file = "backup.config";
  const request = { action: "save-config", file };
  const save = () =>
    run("maintain_swos", { request, confirm_target: `/system/swos/save-config ${file}` });
  await expect(
    run("maintain_swos", { request: { ...request, file: "../bad.config" } }),
  ).rejects.toThrow();
  await expect(run("maintain_swos", { request: { action: "reset-config" } })).rejects.toThrow();
  expect(await save()).toMatch(/^Error/);
  command.mockResolvedValueOnce("0");
  expect(
    await run("maintain_swos", {
      request: { action: "load-config", file, recovery_verified: true },
      confirm_target: `/system/swos/load-config ${file}`,
    }),
  ).toMatch(/^Error/);
  const check = "/file print count-only where name=backup.config";
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([check, check]);
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await save()).toMatch(/unverified/);
});

test("PWR-LINE coordinator change binds one valid interface and mode", async () => {
  const input = { id: "*A", plc_cco_selection_mode: "never", confirm_target: "*A never" };
  expect(await run("configure_powerline_coordinator", { ...input, id: "*B" })).toMatch(/^Error/);
  await expect(
    run("configure_powerline_coordinator", { ...input, id: "*A;quit" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("configure_powerline_coordinator", input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
  await run("configure_powerline_coordinator", input);
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/interface pwr-line configure *A plc-cco-selection-mode=never",
  );
});

test("routing discourse accepts mixed destinations and bounds redacted JSON without cutting the frame", async () => {
  const tool = "get_routing_discourse";
  for (const dsts of [
    [],
    Array.from({ length: 65 }, () => "192.0.2.1"),
    ["::/0", "192.0.2.1;quit"],
  ])
    await expect(run(tool, { dsts })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  const input = { dsts: ["192.0.2.0/24", "::/0"], raw: true, as_value: true };
  command
    .mockResolvedValueOnce(
      JSON.stringify({ text: `password=secret\n${"x".repeat(9000)}`, extra: 1 }),
    )
    .mockResolvedValueOnce('{"text":""}')
    .mockResolvedValueOnce('{"text":2}');
  const out = JSON.parse(z.string().parse(await run(tool, input)));
  expect(out.text).toHaveLength(8192);
  expect(out.text).not.toContain("secret");
  expect(out).toEqual({ text: expect.any(String), truncated: true });
  expect(command.mock.calls[0]![0]).toContain(
    "/routing discourse dsts=192.0.2.0/24,::/0 raw as-value]]",
  );
  expect(await run(tool, input)).toBe('{"text":""}');
  expect(await run(tool, input)).toMatch(/^Error:/);
});

test("panel beep accepts only an empty structured reply and keeps preview local", async () => {
  const request = { action: "/beep", frequency: 1000, length_ms: 50, as_value: true };
  const tool = "control_routerboard_panel";
  expect(await run(tool, { request })).toContain("length=50ms as-value");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("[]").mockResolvedValueOnce("unexpected");
  const args = { request, confirm_action: request.action };
  expect(await run(tool, args)).toBe("[]");
  expect(command.mock.calls[0]![0]).toContain("/beep frequency=1000 length=50ms as-value]]");
  expect(await run(tool, args)).toMatch(/^Error:/);
});

test("routing discourse validates one destination and bounds the response", async () => {
  await expect(run("get_routing_discourse", { dsts: "198.51.100.1;quit" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("x".repeat(9000));
  expect(
    await run("get_routing_discourse", { dsts: "2001:db8::/32", chain: "edge filter", raw: true }),
  ).toHaveLength(8192);
  expect(command.mock.calls[0]?.[0]).toBe(
    '/routing discourse dsts=2001:db8::/32 chain="edge filter" raw',
  );
  command.mockResolvedValueOnce("failure: no such chain");
  expect(await run("get_routing_discourse", { dsts: "192.0.2.1" })).toMatch(/^Error/);
});

test.each(["filter", "nat"])(
  "bridge %s shares matchers across preview and update",
  async (kind) => {
    const match = {
      in_bridge_list: "trusted",
      src_address6: "2001:db8::/32",
      arp_gratuitous: false,
      vlan_priority: 0,
      stp_root_cost: "20-40",
      passthrough: false,
      tls_host: 'test"; $value',
      "802_3_sap": 17,
    };
    const expected = [
      "in-bridge-list=trusted",
      "src-address6=2001:db8::/32",
      "arp-gratuitous=no",
      "vlan-priority=0",
      "stp-root-cost=20-40",
      "passthrough=no",
      "802.3-sap=17",
      'tls-host="test\\"; \\$value"',
    ];
    const preview = await run(`create_bridge_${kind}_rule`, {
      chain: kind === "nat" ? "srcnat" : "forward",
      action: "accept",
      ...match,
      preview: true,
    });
    expect(command).not.toHaveBeenCalled();
    await run(`update_bridge_${kind}_rule`, { rule_id: "*A", ...match });
    for (const fragment of expected) {
      expect(preview).toContain(fragment);
      expect(command.mock.calls[1]?.[0]).toContain(fragment);
    }
    await expect(
      run(`update_bridge_${kind}_rule`, { rule_id: "*A", stp_root_cost: "40-20" }),
    ).rejects.toThrow();
  },
);

test("bridge NAT does not claim success or retry an unverified add", async () => {
  command.mockResolvedValueOnce("");
  const out = await run("create_bridge_nat_rule", { chain: "srcnat", action: "accept" });
  expect(out).toContain("Failed to verify");
  expect(command).toHaveBeenCalledTimes(1);
});

test.each([
  [
    "create_bridge",
    {
      name: "bridge1",
      querier_uses_bridge_address: false,
      last_member_query_interval: "5s",
      max_hops: 20,
    },
    "querier-uses-bridge-address=no last-member-query-interval=5s",
  ],
  [
    "update_bridge",
    { name: "bridge1", dhcpv6_agent_circuit_id: "uplink", query_interval: "3s" },
    "dhcpv6-agent-circuit-id=uplink query-interval=3s",
  ],
  [
    "create_vxlan_tunnel",
    { name: "vx1", vni: 222, ttl: "auto", learning: false, bridge: "bridge1", bridge_pvid: 75 },
    "ttl=auto learning=no bridge=bridge1 bridge-pvid=75",
  ],
  [
    "update_vxlan_tunnel",
    { name: "vx1", checksum: false, rem_csum: "rx", hw: true },
    "checksum=no rem-csum=rx hw=yes",
  ],
  [
    "create_vrrp_interface",
    { name: "v1", interface: "bridge1", v3_checksum_as_v2: false, remote_address: "192.0.2.3" },
    "v3-checksum-as-v2=no remote-address=192.0.2.3",
  ],
  [
    "update_vrrp_interface",
    { name: "v1", connection_tracking_mode: "active-active", connection_tracking_port: 1123 },
    "connection-tracking-mode=active-active connection-tracking-port=1123",
  ],
  [
    "add_bgp_connection",
    {
      name: "edge",
      instance: "test",
      local_role: "ebgp",
      remote_address: "192.0.2.1",
      remote_allowed_as: "peers",
      local_ttl: 3,
    },
    "local.ttl=3 remote.allowed-as=peers",
  ],
  [
    "update_bgp_connection",
    {
      name: "edge",
      input_filter_nlri: "nlri",
      output_default_prepend: 0,
      output_no_early_cut: false,
    },
    "input.filter-nlri=nlri output.default-prepend=0 output.no-early-cut=no",
  ],
  [
    "add_bgp_template",
    {
      name: "lab",
      input_affinity: "vrf",
      output_add_path: "ip,ipv6",
      input_limit_process_routes_ipv6: 1000,
    },
    "input.affinity=vrf output.add-path=ip,ipv6 input.limit-process-routes-ipv6=1000",
  ],
  [
    "update_bgp_connection",
    {
      name: "edge",
      unset: ["input_filter_nlri", "output_filter", "remote_ttl", "address_families"],
    },
    "!input.filter-nlri !output.filter-chain !remote.ttl !afi",
  ],
  [
    "add_routing_rule",
    { action: "lookup", chain: "mangle", realm: 0, vrf: true },
    "action=lookup chain=mangle realm=0 vrf",
  ],
  ["update_routing_rule", { rule_id: "*A", vrf: false }, "!vrf"],
  [
    "add_ospf_area",
    { name: "stub", area_id: "0.0.0.2", instance: "ospf", type: "stub", no_summaries: true },
    " no-summaries",
  ],
  [
    "add_ospf_interface_template",
    { area: "backbone", interfaces: "ether1", passive: true },
    " passive",
  ],
  [
    "add_gmp_entry",
    { groups: "239.1.1.1", interfaces: "ether1", exclude: true, confirm: true },
    " exclude",
  ],
  ["update_gmp_entry", { id: "*A", exclude: false, confirm: true }, " !exclude"],
  [
    "create_isis_instance",
    {
      name: "r1",
      areas: "49.0001",
      system_id: "0000.0000.0001",
      metric_type: "wide",
      l1_originate_default: "never",
      l2_lsp_max_size: 1450,
    },
    "metric-type=wide l1.originate-default=never l2.lsp-max-size=1450",
  ],
  [
    "update_isis_instance",
    { name: "r1", vrf: "blue", l2_out_filter_chain: "from-core", unset: ["l1_out_filter_chain"] },
    "vrf=blue l2.out-filter-chain=from-core !l1.out-filter-chain",
  ],
  [
    "add_isis_interface_template",
    {
      instance: "lab",
      interfaces: "ether1",
      levels: "l1",
      ptp: true,
      passive: false,
      ptp_hello_3way: true,
      ptp_l1_metric: 5,
    },
    "!passive ptp ptp.hello-3way ptp.l1.metric=5",
  ],
  [
    "add_isis_interface_template",
    {
      instance: "lab",
      interfaces: "ether1",
      levels: "l1,l2",
      hello_interval: 5,
      bcast_l2_hello_interval: 10,
      bcast_l2_priority: 0,
    },
    "bcast.l1.hello-interval=5 bcast.l2.hello-interval=10 bcast.l2.priority=0",
  ],
] as const)(
  "%s emits RouterOS properties with the documented spelling",
  async (name, input, expected) => {
    if (name === "add_gmp_entry") command.mockResolvedValueOnce('{"*1":"ether1"}');
    if (name === "add_isis_interface_template" || name === "add_ospf_interface_template")
      command.mockResolvedValueOnce("1").mockResolvedValueOnce('{"*2":"ether1"}');
    await run(name, input);
    const sent = command.mock.calls.map(([cmd]) => cmd).join("\n");
    expect(sent).toContain(expected);
    expect(sent).not.toMatch(/ (?:passive|ptp|ptp\.hello-3way|exclude|no-summaries)=/);
  },
);

test("IS-IS insertion checks the instance and rejects incompatible timers before sending changes", async () => {
  const endpoint = { instance: "core", interfaces: "ether2" };
  await expect(run("add_isis_interface_template", endpoint)).rejects.toThrow();
  const base = { ...endpoint, levels: "l1,l2" };
  for (const other of [
    { ptp: true, bcast_l1_metric: 2 },
    { passive: true, ptp: true, ptp_l1_metric: 5 },
    { passive: true, bcast_l2_hello_interval: 5 },
    { copy_from: "*1", hello_interval: 5 },
    { ptp_hello_3way: true },
    { levels: "l2", bcast_l1_priority: 1 },
  ]) {
    expect(await run("add_isis_interface_template", { ...base, ...other })).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("add_isis_interface_template", { ...base, place_before: "*B" })).toMatch(
    /^Error/,
  );
  expect(command.mock.calls).toHaveLength(1);
  expect(command.mock.calls[0]?.[0]).toBe(
    "/routing isis interface-template print count-only where .id=*B and instance=core",
  );
});

test("CHR 7.26rc4 ignores IS-IS placement, so no template is added", async () => {
  Object.assign(version, { raw: "7.26rc4" });
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"*1":"lo"}');
  try {
    expect(
      await run("add_isis_interface_template", {
        instance: "lab",
        interfaces: "lo",
        levels: "l1",
        place_before: "*2",
      }),
    ).toContain("ignores place-before");
    expect(command).toHaveBeenCalledTimes(3);
  } finally {
    Reflect.deleteProperty(version, "raw");
  }
});

test("IS-IS accepts unsigned CLI numbers and rejects invalid timers before I/O", async () => {
  const menu = "/routing/isis/interface-template",
    id = "*A";
  const add = { instance: "lab", interfaces: "lo", levels: "l2,l1" };
  for (const hello_interval of [-1, 0.1, "4294967296s"])
    await expect(run("add_isis_interface_template", { ...add, hello_interval })).rejects.toThrow();
  for (const properties of [
    { "ptp.hello-interval": -1 },
    { "bcast.l1.metric": "4294967296" },
    { "bcast.l2.priority": false },
    { levels: "l3" },
  ])
    expect(
      await run("edit_routeros_item", { menu, id, properties, confirm_target: `${menu} ${id}` }),
    ).toMatch(/^Error:/);
  for (const properties of [
    {},
    { passive: true, interfaces: "lo", "bcast.l1.priority": 0 },
    { interfaces: "lo", "ptp.hello-interval": "7s" },
  ])
    expect(await run("reset_routeros_properties", { menu, id, properties })).toMatch(/^Error:/);
  expect(
    await run("reset_routeros_properties", {
      menu: "/routing/isis/instance",
      id,
      properties: { "l1.lsp-max-size": 4294967296 },
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce('{"*1":"lo"}');
  await run("add_isis_interface_template", {
    ...add,
    hello_interval: "0s",
    bcast_l1_priority: 129,
    bcast_l2_metric: 4294967295,
    disabled: true,
    ptp_hello_3way: false,
  });
  expect(command.mock.calls[2]?.[0]).toContain(
    "!ptp.hello-3way bcast.l1.hello-interval=0 bcast.l2.hello-interval=0 disabled=yes bcast.l1.priority=129 bcast.l2.metric=4294967295",
  );
});

test("IS-IS checks retained parameters including zero and verifies the resulting stable row", async () => {
  const menu = "/routing/isis/interface-template",
    id = "*A";
  const edit = (properties: Record<string, unknown>, unset?: string[]) =>
    run("edit_routeros_item", { menu, id, properties, unset, confirm_target: `${menu} ${id}` });
  const snapshot = '[{".id":"*A","levels":["l1"],"bcast.l1.metric":0}]';
  for (const properties of [{ ptp: true }, { passive: true }, { levels: "l2" }]) {
    command.mockReset().mockResolvedValueOnce(snapshot);
    expect(await edit(properties)).toContain("bcast.l1.metric");
    expect(command).toHaveBeenCalledOnce();
  }
  const changes = { ptp: true, levels: "l2,l1", "ptp.l2.metric": "42" };
  for (const [after, expected] of [
    [snapshot, "unconfirmed"],
    ['[{".id":"*A","levels":["l1","l2"],"ptp":true,"ptp.l2.metric":42}]', "verified"],
  ] as const) {
    command
      .mockReset()
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(after);
    expect(await edit(changes, ["bcast.l1.metric"])).toContain(expected);
    expect(command.mock.calls[1]?.[0]).toContain(
      "!bcast.l1.metric ptp levels=l2,l1 ptp.l2.metric=42",
    );
  }
  command.mockReset().mockResolvedValueOnce('[{".id":"*B","levels":["l2"]}]');
  expect(await edit({ passive: true })).toContain("No changes");
  expect(command).toHaveBeenCalledOnce();
});

test("IS-IS distinguishes clearing a list from omitting or unsetting it", async () => {
  const input = { name: "core", af: "", l1_redistribute: "", l2_redistribute: "" };
  for (const name of ["create_isis_instance", "update_isis_instance"]) {
    command.mockClear();
    const args =
      name === "create_isis_instance"
        ? { ...input, system_id: "0000.0000.0391", areas: "49.0391" }
        : input;
    for (const invalid of [
      { af: "v4" },
      { l1_redistribute: "isis" },
      { l2_redistribute: "static," },
    ])
      await expect(run(name, { ...args, ...invalid })).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
    await run(name, args);
    expect(command.mock.calls[0]?.[0]).toContain('afi="" l1.redistribute="" l2.redistribute=""');
  }
  command.mockClear();
  for (const key of ["af", "afi", "areas_max"])
    expect(await run("update_isis_instance", { name: "core", unset: [key] })).toContain("empty af");
  expect(command).not.toHaveBeenCalled();
});

test("IS-IS resolves ordered interfaces and lists and checks the created row", async () => {
  const add = (interfaces: string) =>
    run("add_isis_interface_template", { instance: "lab", levels: "l1", interfaces });
  for (const invalid of ["lo,", " ,lo", "lo,,all"]) await expect(add(invalid)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const [actual, result] of [
    [["lo", "Lab WAN"], "verified *7"],
    [["Lab WAN", "lo"], "unconfirmed"],
    [[], "unconfirmed"],
  ] as const) {
    command
      .mockReset()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce('{"*1":"lo","*A":"Lab WAN"}')
      .mockResolvedValueOnce("*7")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(
        JSON.stringify([{ ".id": "*7", instance: "lab", interfaces: actual }]),
      );
    expect(await add("lo, *a")).toContain(result);
    expect(command.mock.calls[2]?.[0]).toContain("interfaces=*1,*A");
    expect(command.mock.calls[4]?.[0]).toContain("proplist=instance,interfaces where .id=*7");
  }
});

test("IS-IS rejects shortened interface names on add, edit and reset before writing", async () => {
  const menu = "/routing/isis/interface-template";
  command.mockResolvedValueOnce("1").mockResolvedValue('{"*2":"ether1"}');
  const properties = { interfaces: "eth" };
  expect(
    await run("add_isis_interface_template", { instance: "lab", levels: "l1", ...properties }),
  ).toContain("exact IS-IS interface");
  for (const name of ["edit_routeros_item", "reset_routeros_properties"])
    expect(
      await run(name, {
        menu,
        id: "*2",
        properties,
        ...(name === "edit_routeros_item" ? { confirm_target: `${menu} *2` } : {}),
      }),
    ).toContain("exact IS-IS interface");
  expect(command.mock.calls).toHaveLength(4);
  expect(command.mock.calls.map(([cmd]) => cmd).join("\n")).not.toContain(
    "/routing isis interface-template",
  );
});

test("IS-IS clearing keeps the mandatory property and requires a stored empty list", async () => {
  const menu = "/routing/isis/interface-template";
  for (const operation of ["set", "reset"]) {
    const info = await run("describe_routeros_fields", { menu, operation, field: "interfaces" });
    expect(JSON.parse(z.string().parse(info)).fields[0]).toMatchObject({
      type: "string",
      input_hint: expect.stringContaining("empty string"),
    });
  }
  const edit = (properties?: Record<string, string>) =>
    run("edit_routeros_item", {
      menu,
      id: "*2",
      confirm_target: `${menu} *2`,
      properties,
      unset: ["interfaces"],
    });
  expect(await edit({ interfaces: "lo" })).toContain("Cannot set and unset");
  expect(command).not.toHaveBeenCalled();
  const row = { ".id": "*2", levels: ["l1"] };
  for (const interfaces of [undefined, "", ["lo"], []]) {
    command
      .mockReset()
      .mockResolvedValueOnce(JSON.stringify([{ ...row, interfaces: ["lo"] }]))
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify([{ ...row, interfaces }]));
    expect(await edit()).toContain(
      Array.isArray(interfaces) && !interfaces.length ? "verified" : "unconfirmed",
    );
    expect(command.mock.calls[1]?.[0]).toBe(
      '/routing isis interface-template set numbers=*2 interfaces=""',
    );
  }
});

test("IS-IS add, edit and reset reject an abbreviated instance name before changing templates", async () => {
  const menu = "/routing/isis/interface-template";
  const properties = { instance: "lab", interfaces: "lo", levels: "l1" };
  command.mockResolvedValue("0");
  expect(await run("add_isis_interface_template", properties)).toContain("exact IS-IS");
  for (const name of ["edit_routeros_item", "reset_routeros_properties"])
    expect(
      await run(name, {
        menu,
        id: "*2",
        properties,
        ...(name === "edit_routeros_item" ? { confirm_target: `${menu} *2` } : {}),
      }),
    ).toContain("exact IS-IS");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual(
    Array.from({ length: 3 }, () => "/routing isis instance print count-only where name=lab"),
  );
});

test.each(["instance", "interface-template"])(
  "IS-IS %s reset checks retained selectors, removed overrides and normalized fields",
  async (table) => {
    const menu = `/routing/isis/${table}`;
    const template = table === "interface-template";
    const properties = template
      ? { interfaces: "lo", disabled: true, ptp: true, "ptp.l1.metric": "0" }
      : {
          disabled: true,
          afi: "ipv6,ip",
          "l1.redistribute": "static,connected",
          "l2.redistribute": "",
        };
    const request = { menu, id: "*2", properties };
    const identity = template
      ? { instance: "core", interfaces: ["lo"], levels: ["l1"] }
      : { name: "core", "system-id": "0000.0000.0391", areas: ["49.0391"] };
    const old = template ? "bcast.l1.metric" : "l1.lsp-max-size";
    const before = { ".id": "*2", ...identity, disabled: true, [old]: 32 };
    const after = {
      ...before,
      ...(template
        ? { ptp: true, "ptp.l1.metric": 0 }
        : {
            afi: ["ip", "ipv6"],
            "l1.redistribute": ["connected", "static"],
            "l2.redistribute": [],
          }),
    } as Record<string, unknown>;
    delete after[old];
    let wrote = false,
      stale = false;
    const fields = ["numbers", ...Object.keys(properties), "bcast.l2.metric"];
    let target = "lo";
    command.mockImplementation(async (text) => {
      if (text.includes("/interface list print as-value")) return JSON.stringify({ "*1": target });
      if (text.includes("/console inspect"))
        return ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
      if (text.includes("print as-value"))
        return JSON.stringify([wrote ? after : stale ? { ...before, [old]: 33 } : before]);
      if (text.includes(" reset numbers=")) {
        wrote = true;
        return "";
      }
      throw new Error("Unexpected command");
    });
    const reset = "reset_routeros_properties";
    if (template)
      expect(
        await run(reset, { ...request, properties: { interfaces: "lo", "bcast.l2.metric": 12 } }),
      ).toContain("requires level l2");
    else
      expect(await run(reset, { ...request, properties: { "l1.redistribute": "isis" } })).toContain(
        "IS-IS route sources",
      );
    const plan = JSON.parse(z.string().parse(await run(reset, request)));
    expect(plan.command).toContain(
      template
        ? ".id=*2 and instance=core and disabled=yes"
        : ".id=*2 and name=core and disabled=yes",
    );
    const apply = { ...request, confirm_target: plan.confirm_target };
    if (template) {
      expect(plan.command).toContain("interfaces=*1");
      target = "renamed";
      expect(
        await run(reset, { ...apply, properties: { ...properties, interfaces: "*1" } }),
      ).toContain("changed");
      expect(wrote).toBe(false);
      target = "lo";
    }
    stale = true;
    expect(await run(reset, apply)).toContain("changed");
    expect(wrote).toBe(false);
    stale = false;
    expect(await run(reset, apply)).toContain("IS-IS reset verified");
    wrote = false;
    after[old] = 32;
    expect(await run(reset, apply)).toContain("unconfirmed");
    wrote = false;
    delete after[old];
    delete after[template ? "ptp.l1.metric" : "l2.redistribute"];
    expect(await run(reset, apply)).toContain("unconfirmed");
  },
);

test("IS-IS status and LSP bodies can be requested explicitly", async () => {
  for (const [table, value_name] of [
    ["lsp", "body"],
    ["lsp", "inactive"],
    ["instance", "inactive"],
    ["interface-template", "inactive"],
  ] as const) {
    command.mockClear();
    await run("read_routeros_table", { menu: `/routing/isis/${table}`, id: "*A", value_name });
    expect(command.mock.calls.at(-1)?.[0]).toContain(`value-name=${value_name}`);
  }
});

test("generic row operations distinguish switches from booleans and exclude runtime-only tables", async () => {
  const menu = "/routing/isis/interface-template";
  command
    .mockResolvedValueOnce('[{".id":"*A","levels":["l1"],"passive":true}]')
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('[{".id":"*A","levels":["l1"],"ptp":true}]');
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { ptp: true, passive: false, "ptp.hello-3way": "no", disabled: false },
    }),
  ).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/routing isis interface-template set numbers=*A ptp !passive !ptp.hello-3way disabled=no",
  );
  for (const path of ["/ip/socks/connections", "/routing/isis/interface"])
    await expect(run("edit_routeros_item", { menu: path })).rejects.toThrow();
});

test("BGP preserves numeric affinities and non-preset route limits", async () => {
  for (const name of ["add_bgp_template", "update_bgp_connection"]) {
    command.mockClear();
    await run(name, {
      name: "lab",
      input_affinity: 0,
      output_affinity: 3,
      input_limit_process_routes_ipv4: 11,
      input_limit_process_routes_ipv6: 2100,
    });
    const write = command.mock.calls.find(([cmd]) => cmd.includes("input.affinity="))?.[0];
    for (const field of [
      "input.affinity=0",
      "output.affinity=3",
      "input.limit-process-routes-ipv4=11",
      "input.limit-process-routes-ipv6=2100",
    ])
      expect(write, name).toContain(field);
  }
  const menu = "/routing/bgp/template",
    target = { menu, id: "*A", confirm_target: `${menu} *A` };
  command.mockClear();
  for (const properties of [
    { "input.affinity": "input" },
    { "output.affinity": -1 },
    { "input.limit-process-routes-ipv4": "2147483648" },
  ])
    expect(await run("edit_routeros_item", { ...target, properties })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  expect(
    await run("edit_routeros_item", {
      ...target,
      properties: {
        "input.affinity": "0",
        "output.affinity": "input",
        "input.limit-process-routes-ipv4": 777,
      },
    }),
  ).toContain("Edit accepted");
  expect(command.mock.calls[1]?.[0]).toContain(
    "input.affinity=0 output.affinity=input input.limit-process-routes-ipv4=777",
  );
});

test("invalid roles, BGP limits, VLAN IDs and IP addresses never reach RouterOS", async () => {
  for (const [name, input] of [
    ["update_bgp_connection", { local_role: "typo" }],
    ["update_bgp_connection", { input_limit_process_routes_ipv4: -1 }],
    ["update_bgp_connection", { input_limit_process_routes_ipv6: 2147483648 }],
    ["update_bgp_connection", { input_affinity: -1 }],
    ["update_bgp_connection", { output_affinity: 2147483648 }],
    ["update_vxlan_tunnel", { bridge_pvid: 4095 }],
    ["update_vrrp_interface", { remote_address: "router" }],
  ] as const)
    await expect(run(name, { name: "lab", ...input })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("CMR client pairing checks the active address and never previews or returns credentials", async () => {
  const action = "/cmr/client/pair";
  const request = {
    action,
    controller_address: "192.0.2.1",
    username: "lab",
    password: "sample password",
  };
  const confirm_target = "/cmr/client/pair 192.0.2.1 authenticated";
  expect(cliToolForQuery(action)).toBe("manage_cmr_operation");
  expect(bindings(action, [])[0]?.fields).toContain("username");
  command.mockResolvedValueOnce("192.0.2.8");
  expect(await run("manage_cmr_operation", { request, confirm_target })).toMatch(/^Error/);
  command.mockResolvedValueOnce("192.0.2.1").mockResolvedValueOnce("192.0.2.1;192.0.2.3");
  expect(await run("manage_cmr_operation", { request, confirm_target })).toMatch(/^Error/);
  command.mockResolvedValueOnce("192.0.2.1").mockResolvedValueOnce("192.0.2.1");
  const preview = await run("manage_cmr_operation", { request });
  expect(preview).toContain(confirm_target);
  expect(preview).not.toContain("sample password");
  expect(command.mock.calls.every(([c]) => c.startsWith(":put "))).toBe(true);
  command
    .mockResolvedValueOnce("192.0.2.1")
    .mockResolvedValueOnce("192.0.2.1")
    .mockRejectedValueOnce(new Error("sample password"));
  const result = await run("manage_cmr_operation", { request, confirm_target });
  expect(result).toContain("unconfirmed");
  expect(result).not.toContain("sample password");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    ':put [:serialize to=json options=json.no-string-conversion value=[/cmr client pair username=lab password="sample password" duration=5s proplist=status as-value]]',
  );
  expect(command).toHaveBeenCalledTimes(8);
});

test("CMR device pairing binds an ID or labels and never distributes credentials to a group", async () => {
  const action = "/cmr/device/pair";
  const id = "*A";
  const labels = "office,+ap,-core";
  const credentials = { username: "lab", password: "sample" };
  const pair = (input: Record<string, unknown>, confirm_target?: string) =>
    run("manage_cmr_operation", { request: { action, ...input }, confirm_target });
  for (const invalid of [{}, { id, labels }, { id, username: "lab" }, { labels, ...credentials }]) {
    expect(await pair(invalid)).toMatch(/^Error/);
  }
  expect(await pair({ id, ...credentials }, "/cmr/device/pair *A local")).toMatch(/^Error/);
  expect(await pair({ labels }, "/cmr/device/pair labels=all local")).toMatch(/^Error/);
  await expect(pair({ labels: "lab,,other" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce('{".id":"*A","status":"confirmed, waiting for device"}');
  expect(await pair({ labels }, "/cmr/device/pair labels=office,+ap,-core local")).toContain(
    "requested",
  );
  expect(command.mock.calls[0]?.[0]).toBe(
    ':put [:serialize to=json options=json.no-string-conversion value=[/cmr device pair numbers="" labels="office,+ap,-core" duration=5s proplist=status as-value]]',
  );
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{".id":"*A","status":"failed password=sample"}');
  const result = await pair({ id, ...credentials }, "/cmr/device/pair *A authenticated");
  expect(result).toMatch(/^Error/);
  expect(result).not.toContain("sample");
  expect(command.mock.calls[1]?.[0]).toBe("/cmr device print count-only where .id=*A");
  expect(command.mock.calls[2]?.[0]).toBe(
    ":put [:serialize to=json options=json.no-string-conversion value=[/cmr device pair numbers=*A username=lab password=sample duration=5s proplist=status as-value]]",
  );
  expect(bindings(action, [])[0]?.fields).toContain("labels");
});

test.each(["/cmr/device/apptraffic", "/cmr/device/dashboard"])(
  "CMR labels replace numbers for %s only",
  async (action) => {
    const labels = "office,lab,-core";
    expect(await run("diagnose_routeros_item", { action, id: "*A", labels })).toMatch(/^Error/);
    expect(
      await run("diagnose_routeros_item", { action: "/disk/monitor-traffic", labels }),
    ).toMatch(/^Error/);
    expect(await run("diagnose_routeros_item", { action })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("result");
    expect(await run("diagnose_routeros_item", { action, labels })).toBe("result");
    expect(command.mock.calls[0]?.[0]).toBe(
      `/${action.slice(1).replaceAll("/", " ")} labels=office,lab,-core once`,
    );
    expect(bindings(action, [])[0]?.fields).toContain("labels");
  },
);

test("CMR client pairing checks the single pending controller when the active address is empty", async () => {
  const request = { action: "/cmr/client/pair", controller_address: "192.0.2.1" };
  const confirm_target = "/cmr/client/pair 192.0.2.1 local";
  const pending = {
    "controller-addresses": ["192.0.2.1"],
    "pairing-status": ["192.0.2.1: cmr:ok, device:waiting confirmation"],
    status: "waiting-for-pairing,connected",
  };
  const approve = () => run("manage_cmr_operation", { request, confirm_target });
  for (const change of [
    { "controller-addresses": ["192.0.2.2"] },
    { "controller-addresses": ["192.0.2.1", "192.0.2.2"] },
    { "pairing-status": ["192.0.2.10: cmr:ok"] },
    { "pairing-status": [...pending["pairing-status"], "192.0.2.2: cmr:ok"] },
    { status: "searching" },
  ]) {
    command
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify({ ...pending, ...change }));
    expect(await approve()).toMatch(/^Error:/);
  }
  expect(command.mock.calls.every(([c]) => c.startsWith(":put "))).toBe(true);
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(JSON.stringify(pending))
    .mockResolvedValueOnce('{".id":"*1","status":"paired"}');
  expect(await approve()).toContain("pairing requested");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "/cmr client pair duration=5s proplist=status as-value]]",
  );
});
test("CMR pairing keeps status for verification and projects only the selected peer fields", async () => {
  const action = "/cmr/device/pair";
  const request = {
    action,
    labels: "bench",
    proplist: ["device"],
    as_value: true,
    duration: "2s",
    freeze_frame_interval: "200ms",
    without_paging: true,
  };
  const pair = (extra = {}) =>
    run("manage_cmr_operation", {
      request: { ...request, ...extra },
      confirm_target: `${action} labels=bench local`,
    });
  for (const extra of [
    { proplist: ["address"] },
    { interval: "1s" },
    { once: true },
    { duration: "6s" },
  ])
    await expect(pair(extra)).rejects.toThrow();
  expect(await pair({ proplist: ["status", "status"] })).toMatch(/^Error/);
  expect(await pair({ freeze_frame_interval: "3s" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const row = {
    ".id": "*2",
    device: "LabClient@192.0.2.2",
    status: "confirmed, waiting for device",
    password: "secret",
  };
  for (const raw of [
    "",
    "null",
    "[]",
    "{}",
    JSON.stringify({ ...row, status: "" }),
    JSON.stringify([row, { ...row, status: "denied" }]),
  ]) {
    command.mockResolvedValueOnce(raw);
    expect(await pair()).toMatch(/^Error/);
  }
  command.mockResolvedValueOnce(JSON.stringify([row, { ...row, ".id": "*3", device: "edge" }]));
  expect(await pair()).toBe(JSON.stringify([{ device: row.device }, { device: "edge" }]));
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    '/cmr device pair numbers="" labels=bench duration=2000ms freeze-frame-interval=200ms without-paging proplist=device,status as-value]]',
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(JSON.stringify(row));
  expect(
    await run("manage_cmr_operation", {
      request: { action, id: "*3", as_value: true },
      confirm_target: `${action} *3 local`,
    }),
  ).toMatch(/^Error/);
});
test("CMR client pairing validates the reported address and keeps credential echoes private", async () => {
  const action = "/cmr/client/pair";
  const controller_address = "192.0.2.1";
  const pair = (extra = {}, mode = "local") =>
    run("manage_cmr_operation", {
      request: { action, controller_address, proplist: ["address", "status"], ...extra },
      confirm_target: [action, controller_address, mode].join(" "),
    });
  await expect(pair({ proplist: ["device"] })).rejects.toThrow();
  const row = { ".id": "*1", address: controller_address, status: "paired" };
  for (const sample of [{ ...row, address: "192.0.2.10" }, [row, row], row]) {
    command.mockResolvedValueOnce(controller_address).mockResolvedValueOnce(JSON.stringify(sample));
    const result = await pair();
    if (sample === row) expect(result).toBe("address: 192.0.2.1\nstatus: paired");
    else expect(result).toMatch(/^Error/);
  }
  for (const password of ["secret", 'secret"\\example']) {
    command
      .mockResolvedValueOnce(controller_address)
      .mockResolvedValueOnce(controller_address)
      .mockResolvedValueOnce(JSON.stringify({ ...row, status: `echo ${password}` }));
    const result = await pair({ as_value: true, username: "lab", password }, "authenticated");
    expect(result).toMatch(/^Error/);
    expect(result).not.toContain("secret");
  }
});
const cmrAction = "/cmr/device/run-script";
const cmrRead = { action: cmrAction, script: "/system identity print" };
const cmrRow = { ".id": "*1", device: "edge", status: "success", output: "name: edge" };
test("CMR label runs confirm all parameters and keep results structured", async () => {
  expect(cliToolForQuery(cmrAction)).toBe("manage_cmr_operation");
  expect(bindings(cmrAction, [])[0]?.fields).toEqual(
    expect.arrayContaining([
      "script",
      "numbers",
      "labels",
      "order",
      "strategy",
      "fail-policy",
      "timeout",
    ]),
  );
  const request = {
    ...cmrRead,
    labels: "office,+edge,-lab",
    order: "edge,core",
    strategy: "sequential",
    fail_policy: "continue-order",
    timeout: "1500ms",
  };
  const confirm_target =
    '/cmr device run-script numbers="" labels="office,+edge,-lab" script="/system identity print" order=edge,core strategy=sequential fail-policy=continue-order timeout=1500ms duration=25s proplist=device,status,output as-value';
  expect(await run("manage_cmr_operation", { request })).toContain(confirm_target);
  for (const change of [
    { script: "/system clock print" },
    { labels: "all" },
    { order: "core,edge" },
    { strategy: "parallel" },
    { fail_policy: "continue" },
    { timeout: "1s" },
  ])
    expect(
      await run("manage_cmr_operation", { request: { ...request, ...change }, confirm_target }),
    ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(JSON.stringify(cmrRow));
  expect(await run("manage_cmr_operation", { request, confirm_target })).toEqual({
    isError: false,
    text: JSON.stringify({ untrusted_results: [cmrRow], missing: [] }),
  });
  expect(command.mock.calls[0]?.[0]).toBe(
    `:put [:serialize to=json options=json.no-string-conversion value=[${confirm_target}]]`,
  );
});
test("CMR status requires a fixed script, selector, bounded timeout and fresh paired IDs", async () => {
  const invoke = (changes: Record<string, unknown>) =>
    run("manage_cmr_operation", { request: { ...cmrRead, ...changes } });
  for (const change of [
    { script: "/system identity print; /quit" },
    { script: "/export" },
    { timeout: "21s" },
    { numbers: ["2"] },
    { labels: "edge,;bad" },
    { script: "/system/clock/print\n" },
  ])
    await expect(invoke({ labels: "lab", ...change })).rejects.toThrow();
  for (const change of [
    {},
    { numbers: ["*A", "*a"] },
    { labels: "lab", fail_policy: "continue-order" },
  ])
    expect(await invoke(change)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await invoke({ numbers: ["*A"] })).toMatch(/^Error:/);
  expect(command.mock.calls[0][0]).toContain(
    "where .id=*A and (controller or (connected and !pending and !remote-pending))",
  );
});
test("CMR status reports partial or failed rows and rejects unexpected IDs", async () => {
  const request = { ...cmrRead, script: "/system/identity/print", numbers: ["*1", "*2"] };
  const preview = await run("manage_cmr_operation", { request });
  if (typeof preview !== "string") throw new TypeError("Expected the CMR preview");
  const confirm_target = preview.split("Confirm ")[1];
  expect(confirm_target).toContain('numbers=*1,*2 script="/system/identity/print"');
  const execute = async (value: unknown) => {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(JSON.stringify(value));
    return run("manage_cmr_operation", { request, confirm_target });
  };
  const other = { ...cmrRow, ".id": "*2", device: "router" };
  expect(await execute([cmrRow, other])).toMatchObject({ isError: false });
  expect(await execute(cmrRow)).toMatchObject({
    isError: true,
    text: expect.stringContaining('"missing":["*2"]'),
  });
  expect(await execute([cmrRow, { ...other, status: "running" }])).toMatchObject({ isError: true });
  for (const rows of [
    [],
    [cmrRow, cmrRow],
    { ...cmrRow, ".id": "*3" },
    { ...cmrRow, output: "x".repeat(8192) },
    null,
  ])
    expect(await execute(rows)).toMatch(/^Error:/);
});

test("CMR group upgrade confirms the entire ordered job before submission", async () => {
  const request = {
    action: "/cmr/device/upgrade",
    labels: "office,lab",
    order: "edge,core",
    strategy: "sequential",
    channel: "7.24.4",
    fail_policy: "continue-order",
  };
  const confirm_target =
    "/cmr device upgrade labels=office,lab order=edge,core channel=7.24.4 strategy=sequential fail-policy=continue-order";
  expect(await run("manage_cmr_operation", { request })).toContain(confirm_target);
  for (const change of [
    { order: undefined },
    { order: "core,edge" },
    { labels: "all" },
    { channel: "stable" },
    { id: "*A" },
  ]) {
    expect(
      await run("manage_cmr_operation", { request: { ...request, ...change }, confirm_target }),
    ).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
  await run("manage_cmr_operation", { request, confirm_target });
  expect(command.mock.calls.map(([c]) => c)).toEqual([confirm_target]);
});
test.each([
  [{ action: "/cmr/device/reboot", labels: "lab,-core" }, "/cmr device reboot labels=lab,-core", 0],
  [
    { action: "/cmr/layout/add-devices", id: "*A", labels: "lab" },
    "/cmr layout add-devices numbers=*A labels=lab",
    1,
  ],
  [
    { action: "/cmr/layout/rebuild-links", id: "*A", devices: ["*B", "*C"] },
    "/cmr layout rebuild-links numbers=*A devices=*B,*C",
    3,
  ],
] as const)(
  "CMR operation %j binds group selectors to the preview",
  async (request, confirm_target, checks) => {
    expect(await run("manage_cmr_operation", { request, confirm_target: "other" })).toMatch(
      /^Error/,
    );
    expect(command).not.toHaveBeenCalled();
    expect(await run("manage_cmr_operation", { request, confirm_target })).toContain("accepted");
    expect(command).toHaveBeenCalledTimes(checks + 1);
    expect(command.mock.calls.at(-1)?.[0]).toBe(confirm_target);
  },
);
test("CMR refuses missing or ambiguous group selectors before any changes", async () => {
  const layout = { action: "/cmr/layout/add-devices", id: "*A" };
  const reboot = { action: "/cmr/device/reboot" };
  for (const request of [
    layout,
    { ...layout, device_id: "*B", labels: "lab" },
    { ...layout, devices: ["*B", "*b"] },
    reboot,
    { ...reboot, id: "*A", labels: "lab" },
  ]) {
    expect(await run("manage_cmr_operation", { request })).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(
    await run("manage_cmr_operation", {
      request: { ...layout, devices: ["*B", "*C"] },
      confirm_target: "/cmr layout add-devices numbers=*A devices=*B,*C",
    }),
  ).toMatch(/^Error/);
  expect(command.mock.calls.every(([c]) => c.includes("print count-only"))).toBe(true);
});
test("CMR Wi-Fi logs preserve authorization and the once flag with labels", async () => {
  const request = { action: "/cmr/device/wifi-logs", labels: "lab", event: "connected" };
  await expect(run("read_routeros_dashboard", { request })).rejects.toThrow();
  expect(
    await run("read_routeros_dashboard", {
      request: { ...request, authorized_network: true, id: "*1" },
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  await run("read_routeros_dashboard", { request: { ...request, authorized_network: true } });
  expect(command.mock.calls[0]?.[0]).toBe("/cmr device wifi-logs labels=lab event=connected once");
});

test("PWR-LINE credentials are exclusive, confirmed by type, and redacted in commands and monitor output", async () => {
  const name = "configure_powerline_coordinator",
    network_key = "a1".repeat(16);
  const input = { id: "*A", network_key, confirm_target: "*A network-key" };
  expect(await run(name, { ...input, network_password: "private" })).toMatch(/^Error/);
  expect(await run(name, { ...input, confirm_target: "*A auto" })).toMatch(/^Error/);
  expect(await run(name, { id: "*A", confirm_target: "*A" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  await run(name, input);
  const cmd = command.mock.calls.at(-1)![0];
  expect(cmd).toBe(`/interface pwr-line configure *A network-key=${network_key}`);
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  const { auditArguments } = await import("../src/observability/event");
  expect(redactSecrets(cmd)).not.toContain(network_key);
  expect(JSON.stringify(auditArguments(name, input, false))).not.toContain(network_key);
  await run(name, {
    id: "*A",
    plc_cco_selection_mode: "auto",
    network_password: "private phrase",
    confirm_target: "*A auto network-password",
  });
  expect(redactSecrets(command.mock.calls.at(-1)![0])).toContain(
    'plc-cco-selection-mode=auto network-password="***"',
  );
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(`plc-actual-network-key: ${network_key}\nplc-role: station`);
  const out = await run("monitor_routeros_item", { menu: "/interface/pwr-line", id: "*A" });
  expect(out).toContain("plc-role: station");
  expect(out).not.toContain(network_key);
});

test("PWR-LINE firmware verifies the adapter, staged files, parser and exact confirmation", async () => {
  const name = "upgrade_powerline_firmware";
  expect(cliToolForQuery("/interface/pwr-line/upgrade-firmware")).toBe(name);
  const preview = { id: "*A", firmware_file: "vendor-1.nvm", pib_file: "device.pib" };
  const input = {
    ...preview,
    firmware_verified: true,
    confirm_target: "*A vendor-1.nvm device.pib",
  };
  await expect(run(name, { ...input, firmware_file: "../fw.nvm" })).rejects.toThrow();
  for (const extra of [{ firmware_verified: false }, { id: "*B" }, { pib_file: "other.pib" }])
    expect(await run(name, { ...input, ...extra })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run(name, input)).toMatch(/^Error/);
  expect(command.mock.calls.at(-1)?.[0]).toContain("name=device.pib");
  expect(await run(name, input)).toMatch(/support/);
  const cmd =
    "/interface pwr-line upgrade-firmware firmware-file=vendor-1.nvm pib-file=device.pib *A";
  for (const args of [preview, input]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("code");
    if ("confirm_target" in args) command.mockResolvedValueOnce("");
    expect(await run(name, args)).toContain(
      "confirm_target" in args ? "requested" : input.confirm_target,
    );
  }
  expect(command.mock.calls.filter(([text]) => text === cmd)).toHaveLength(1);
  expect(command.mock.calls.at(-1)?.[0]).toBe(cmd);
});

test.each([
  [
    "/system/resource/hardware",
    "device-id,device-path,io,irq,manufacturer-reported-max-power,memory,vendor-id",
  ],
  ["/system/resource/irq", "users"],
  [
    "/interface/ethernet/poe",
    "name,poe-out,poe-priority,poe-voltage,port-type,power-cycle-interval,power-cycle-ping-address,power-cycle-ping-enabled,power-cycle-ping-timeout",
  ],
  ["/user/group", "skin"],
  ["/certificate", "acme-status,akid,skid"],
])("projects optional %s columns and keeps the existing summary tool", async (menu, columns) => {
  version.minor = 25;
  const fields = columns.split(",");
  command.mockResolvedValueOnce(
    JSON.stringify({
      total: 1,
      rows: [{ ".id": "*2", [fields[0]!]: "test", comment: "not requested" }],
    }),
  );
  const result = JSON.parse(z.string().parse(await run("read_routeros_table", { menu, fields })));
  expect(result.rows).toEqual([{ ".id": "*2", [fields[0]!]: "test" }]);
  expect(command.mock.calls[0]?.[0]).toContain(`print as-value proplist=${columns} from=$page`);
  expect(cliToolForQuery(`${menu}/print proplist=${columns}`)).toBe("read_routeros_table");
  if (menu === "/interface/ethernet/poe") expect(cliToolForQuery(`${menu}/print`)).toBe("list_poe");
});

test("USB hub metadata degrades only the default projection on hardware without overcurrent", async () => {
  const menu = "/system/resource/hardware";
  command.mockResolvedValueOnce(
    JSON.stringify({
      total: 1,
      reduced: true,
      rows: [{ ".id": "*A", type: "usb", "device-name": "hub", comment: "not selected" }],
    }),
  );
  const page = JSON.parse((await run("read_routeros_table", { menu })) as string);
  expect(page.fields).not.toContain("overcurrent");
  expect(page.rows[0]).toEqual({ ".id": "*A", type: "usb", "device-name": "hub" });
  expect(command.mock.calls[0]?.[0]).toContain("on-error=");
  await run("read_routeros_table", { menu, fields: ["overcurrent"] });
  expect(command.mock.calls.at(-1)?.[0]).not.toContain("on-error=");
});

test.each([
  ["/interface/w60g/align", "interface"],
  ["/system/resource/hardware/power-cycle", "numbers"],
  ["/system/resource/hardware/reset-overcurrent", "number"],
  ["/interface/lte/run-modem-update", "interface"],
])(
  "hardware-specific action %s verifies command metadata, target and syntax",
  async (action, selector) => {
    const name = "run_routeros_hardware_task";
    expect(cliToolForQuery(action)).toBe(name);
    const power = action.endsWith("/power-cycle"),
      align = action.endsWith("/align"),
      modem = action.includes("/lte/");
    const input = {
      action,
      id: "*A",
      ...(power ? { duration_seconds: 3, disks_safe: true } : {}),
      backup_verified: true,
    };
    const confirm_target = `${action} *A${power ? " 3" : align ? " interrupt-link" : ""}`;
    if (align) {
      expect(await run(name, { ...input, confirm_target: `${action} *A` })).toMatch(/^Error/);
      expect(command).not.toHaveBeenCalled();
    }
    const node = { type: "self", name: action.split("/").at(-1), "node-type": "cmd" };
    const arg = (name: string) => ({ type: "child", name, "node-type": "arg" });
    const args = JSON.stringify([
      node,
      arg(selector),
      ...(power || align ? [arg("duration")] : []),
    ]);
    for (const reply of [
      "null",
      JSON.stringify(align ? [node, arg("interface")] : [node]),
      JSON.stringify([node, arg("number"), arg("numbers"), arg("duration")]),
      JSON.stringify([node, arg(selector), arg(selector), arg("duration")]),
      JSON.stringify([node, arg(`${selector}=*A`), arg("duration")]),
    ]) {
      command.mockResolvedValueOnce(reply);
      expect(await run(name, input)).toContain("selector");
    }
    if (power || modem)
      expect(
        await run(name, {
          ...input,
          confirm_target,
          backup_verified: false,
          ...(power ? { disks_safe: false } : {}),
        }),
      ).toMatch(/^Error/);
    expect(command).toHaveBeenCalledTimes(5);
    command
      .mockResolvedValueOnce(args)
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("bad command");
    expect(await run(name, input)).toMatch(/^Error/);
    for (const confirmed of [false, true]) {
      command.mockResolvedValueOnce(args).mockResolvedValueOnce("1").mockResolvedValueOnce("code");
      if (confirmed) command.mockResolvedValueOnce(align ? "rssi=-57" : "");
      expect(
        await run(name, { ...input, confirm_target: confirmed ? confirm_target : undefined }),
      ).toContain(confirmed ? (align ? "rssi=-57" : "accepted") : confirm_target);
    }
    const path = `/${action.slice(1).replaceAll("/", " ")}`;
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `${path} ${selector}=*A${power ? " duration=3s" : align ? " duration=10s" : ""}`,
    );
    expect(command.mock.calls.at(-3)?.[0]).toContain(
      modem
        ? "/interface lte print count-only where .id=*A"
        : align
          ? "/interface w60g print count-only where .id=*A"
          : "and type=usb",
    );
  },
);

test.each([
  ["set_ip_service", { name: "www-ssl", tls_version: "only-1.3" }, "tls-version=only-1.3"],
  ["set_ip_service", { name: "api-ssl", tls_version: "min-1.2" }, "tls-version=min-1.2"],
  ["set_ip_service", { name: "api-ssl", tls_version: "min-1.3" }, "tls-version=min-1.3"],
  ["update_ip_settings", { tcp_timestamps: "enabled" }, "tcp-timestamps=enabled"],
  [
    "set_dns_servers",
    { max_udp_packet_size: 64, max_concurrent_queries: 0, max_concurrent_tcp_sessions: 0 },
    "max-udp-packet-size=64 max-concurrent-queries=0 max-concurrent-tcp-sessions=0",
  ],
  [
    "set_dns_servers",
    { max_udp_packet_size: 65507, cache_size: 64 },
    "max-udp-packet-size=65507 cache-size=64",
  ],
  [
    "update_ip_settings",
    { ipv4_high_fragment_thresh: 262145, max_neighbor_entries: 1024 },
    "ipv4-high-fragment-thresh=262145 max-neighbor-entries=1024",
  ],
  [
    "update_ipv6_settings",
    {
      min_neighbor_entries: 0,
      soft_max_neighbor_entries: 0,
      max_neighbor_entries: 128,
      stale_neighbor_timeout: "0",
    },
    "max-neighbor-entries=128 min-neighbor-entries=0 soft-max-neighbor-entries=0 stale-neighbor-timeout=0",
  ],
  ["add_routing_rule", { min_prefix: 129, realm: 4294967295 }, "min-prefix=129 realm=4294967295"],
  ["update_ospf_instance", { name: "test", domain_tag: 4294967295 }, "domain-tag=4294967295"],
  ["set_sstp_server", { pfs: "required" }, "pfs=required"],
  ["set_sstp_server", { pfs: false }, "pfs=no"],
  [
    "create_sstp_client",
    { name: "lab", connect_to: "vpn.example.org", user: "test", password: "test", pfs: "required" },
    "pfs=required",
  ],
  [
    "create_ipv6_dhcp_server",
    { name: "pool", interface: "lan", address_pool: "lan6", use_radius: "accounting" },
    "use-radius=accounting",
  ],
  [
    "create_ipv6_dhcp_server",
    { name: "pool", interface: "lan", address_pool: "lan6", use_radius: true },
    "use-radius=yes",
  ],
  [
    "update_switch_port",
    { port_id: "ether3", vlan_mode: "check", default_vlan_id: 0 },
    "default-vlan-id=0 vlan-mode=check",
  ],
  [
    "update_switch_port",
    { port_id: "ether3", vlan_mode: "fallback", default_vlan_id: "4095" },
    "default-vlan-id=4095 vlan-mode=fallback",
  ],
  ["update_switch_port", { port_id: "ether3", default_vlan_id: "auto" }, "default-vlan-id=auto"],
  ["update_system_gps", { coordinate_format: "ddmm" }, "coordinate-format=ddmm"],
  ["create_ppp_secret", { name: "lab", password: "test", service: "async" }, "service=async"],
  ["update_ppp_secret", { name: "lab", service: "async" }, "service=async"],
] as const)("%s sends the documented value %s", async (name, args, expected) => {
  if (
    name === "update_switch_port" ||
    name === "update_ppp_secret" ||
    name === "update_ospf_instance"
  )
    command.mockResolvedValueOnce("*F");
  if (name === "update_switch_port") {
    command.mockResolvedValueOnce("1");
    if ("vlan_mode" in args) command.mockResolvedValueOnce("disabled");
    command.mockResolvedValueOnce("").mockResolvedValueOnce(String(args.default_vlan_id));
    if ("vlan_mode" in args) command.mockResolvedValueOnce(args.vlan_mode);
    command.mockResolvedValueOnce("name=ether3");
    expect(await run(name, args)).toContain("updated successfully");
  } else await run(name, args);
  expect(command.mock.calls.some(([line]) => line.includes(expected))).toBe(true);
});

test.each([
  ["update_switch_port", "vlan_mode", "optional"],
  ["update_switch_port", "vlan_mode", "enabled"],
  ["update_switch_port", "default_vlan_id", "none"],
  ["update_switch_port", "default_vlan_id", "4096"],
  ["update_switch_port", "default_vlan_id", -1],
  ["add_switch_rule", "vlan_header", "any"],
  ["update_switch_rule", "vlan_header", "any"],
  ["create_macvlan_interface", "mode", "vepa"],
  ["create_queue_type", "kind", "pfifo-bpf"],
  ["create_queue_type", "cake_rtt_scheme", "datacenter"],
  ["update_queue_type", "cake_diffserv", "diffserv5"],
  ["update_queue_type", "cake_flowmode", "host-only"],
  ["update_queue_type", "cake_ack_filter", "yes"],
  ["update_queue_type", "cake_atm", "auto"],
  ["create_ppp_profile", "dhcpv6_use_radius", "accounting"],
  ["update_ppp_profile", "bridge_learning", "auto"],
  ["add_bridge_port", "priority", "32"],
  ["add_bridge_port", "horizon", 4294967296],
  ["add_bridge_port", "path_cost", -1],
  ["add_bridge_port", "internal_path_cost", 4294967296],
  ["add_default_route", "check_gateway", "icmp"],
  ["add_ipv6_default_route", "check_gateway", "ndp"],
  ["update_bgp_connection", "nexthop_choice", "self"],
  ["add_bgp_template", "output_default_originate", "on"],
  ["add_ospf_instance", "originate_default", "if-needed"],
  ["update_rip_instance", "originate_default", "on"],
  ["add_user_manager_router", "protocol", "radius"],
  ["update_system_gps", "coordinate_format", "ddm"],
  ["update_ip_settings", "tcp_timestamps", "raw-ts"],
  ["set_dns_servers", "max_udp_packet_size", 63],
  ["set_dns_servers", "max_udp_packet_size", 65508],
  ["set_dns_servers", "cache_size", 4294967296],
  ["set_dns_servers", "doh_max_concurrent_queries", 0],
  ["set_dns_servers", "doh_max_server_connections", 0],
  ["set_dns_servers", "max_concurrent_queries", 4294967296],
  ["update_ip_settings", "max_neighbor_entries", 1023],
  ["update_ip_settings", "ipv4_high_fragment_thresh", 262144],
  ["update_ip_settings", "icmp_rate_limit", 4294967296],
  ["update_ipv6_settings", "max_neighbor_entries", 127],
  ["update_ipv6_settings", "stale_neighbor_timeout", "4294967296"],
  ["update_ipv6_settings", "stale_neighbor_detect_interval", 4294967296],
  ["add_ospf_instance", "domain_tag", 4294967296],
  ["update_ospf_instance", "domain_tag", -1],
  ["update_routing_rule", "realm", 4294967296],
  ["add_routing_rule", "min_prefix", 4294967296],
  ["create_dhcp_server", "client_mac_limit", 2147483648],
  ["add_disk", "partition_number", 129],
  ["set_disk", "partition_number", 0],
  ["add_disk", "raid_device_count", 4294967296],
  ["set_disk", "raid_role", 4294967296],
  ["use_serial_terminal", "channel", 4294967296],
  ["send_sms", "channel", 4294967296],
  ["read_modbus_holding_registers", "rx_switch_offset_us", -2147483649],
  ["read_modbus_holding_registers", "rx_switch_offset_us", 2147483648],
  ["create_ipv6_tunnel", "tunnel_id", 4096],
  ["update_ipv6_tunnel", "tunnel_id", 65535],
  ["add_ipv6_dhcp_client", "pool_prefix_length", 31],
  ["add_mpls_interface", "mpls_mtu", 511],
  ["create_wireless_interface", "mtu", 31],
  ["update_wireless_interface", "l2mtu", 2291],
  ["get_legacy_wireless_info", "antenna_gain", -1],
  ["set_port", "latency_timer", 256],
  ["import_configuration", "from_line", 4294967296],
] as const)("%s rejects unsupported %s=%s", (tool, field, value) => {
  expect(z.safeParse(tools.get(tool)!.inputSchema![field]!, value).success).toBe(false);
});

test("disk options keep legacy RAID roles and check string properties before writes", async () => {
  for (const role of ["unspecified", "spare", 0])
    expect(z.safeParse(tools.get("set_disk")!.inputSchema!.raid_role!, role).success).toBe(true);
  expect(
    await run("add_disk", {
      type: "partition",
      parent: "usb",
      properties: { "partition-number": "129" },
    }),
  ).toContain("Invalid storage options");
  expect(command).not.toHaveBeenCalled();
});

test("neighbor thresholds reject impossible combinations before a write", async () => {
  for (const patch of [
    { min_neighbor_entries: 2, soft_max_neighbor_entries: 1 },
    { soft_max_neighbor_entries: 128, max_neighbor_entries: 128 },
    { min_neighbor_entries: 128, max_neighbor_entries: 128 },
    { soft_max_neighbor_entries: 2147483647 },
  ])
    expect(await run("update_ipv6_settings", patch)).toContain("Error:");
  for (const name of ["update_ip_settings", "update_ipv6_settings"])
    expect(await run(name, { max_neighbor_entries: 2147483648 })).toContain("2147483647");
  expect(command).not.toHaveBeenCalled();
  version.minor = 17;
  await run("update_ip_settings", { max_neighbor_entries: 2147483648 });
  expect(command.mock.calls[0]?.[0]).toContain("max-neighbor-entries=2147483648");
});

const neighborState = (min = 256, soft = 1024, max = 4096) =>
  `  max-neighbor-entries: ${max}\r\n  min-neighbor-entries: ${min}\r\n  soft-max-neighbor-entries: ${soft}\r\n`;

test("partial IPv6 edits respect the current limits and leave untouched values out of the set", async () => {
  for (const patch of [
    { min_neighbor_entries: 1025 },
    { soft_max_neighbor_entries: 255 },
    { soft_max_neighbor_entries: 4096 },
    { max_neighbor_entries: 1024 },
    { min_neighbor_entries: 128, max_neighbor_entries: 512 },
  ]) {
    command.mockResolvedValueOnce(neighborState());
    expect(await run("update_ipv6_settings", { ...patch, forward: false })).toContain(
      "Require min_neighbor_entries",
    );
  }
  command.mockResolvedValueOnce("max-neighbor-entries: 4096");
  expect(await run("update_ipv6_settings", { min_neighbor_entries: 0 })).toContain("Cannot verify");
  expect(command.mock.calls.every(([cmd]) => cmd === "/ipv6 settings print")).toBe(true);
  command.mockClear();
  command
    .mockResolvedValueOnce(neighborState())
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(neighborState(1024));
  expect(await run("update_ipv6_settings", { min_neighbor_entries: 1024 })).toContain(
    "updated successfully",
  );
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/ipv6 settings print",
    "/ipv6 settings set min-neighbor-entries=1024",
    "/ipv6 settings print",
  ]);
});

const lteMenu = "/interface/lte/settings";
const lteChange = (properties: Record<string, unknown>, menu = lteMenu) =>
  run("configure_routeros_settings", { menu, properties, confirm_menu: menu });
const lteArgs = (...keys: string[]) =>
  ["self set cmd", ...keys.map((k) => `child ${k} arg`)].join("\n");

test("LTE polling requires the installed setting and a nonzero whole number of seconds", async () => {
  const key = "info-polling-interval";
  for (const v of [0, 1.1, 4294967296]) expect(await lteChange({ [key]: v })).toContain(key);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(lteArgs("mode"));
  expect(await lteChange({ [key]: 90 })).toContain("Cannot verify support");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockResolvedValueOnce(lteArgs(key))
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(`${key}: 89`);
  expect(await lteChange({ [key]: 90 })).toContain("unconfirmed");
});

test("LTE setting discovery separates switchable SIM and eSIM wiring from reset and read-only antenna status", async () => {
  const view = JSON.parse(
    z.string().parse(await run("configure_routeros_settings", { menu: lteMenu })),
  );
  expect(view.warning).toContain("disconnect LTE");
  for (const field of [
    "sim-slot",
    "sim-link",
    "external-antenna",
    "log-dir",
    "log-file-count",
    "log-filter-file",
  ]) {
    expect(view.values).toContain(field);
    const info = await run("describe_routeros_fields", { menu: lteMenu, operation: "set", field });
    expect(JSON.parse(z.string().parse(info)).fields[0].name).toBe(field);
    expect(
      await run("describe_routeros_fields", { menu: lteMenu, operation: "reset", field }),
    ).toContain("Error:");
  }
  expect(view.values).not.toContain("external-antenna-selected");
  expect(command).not.toHaveBeenCalled();
});

test.each(["up", "down", "a", "b", 2, 3, "sim", "esim"])(
  "LTE checks slot %s against the board before writing",
  async (slot) => {
    command
      .mockResolvedValueOnce(lteArgs("sim-slot"))
      .mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: String(slot) }]))
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`sim-slot: ${slot}`);
    expect(await lteChange({ "sim-slot": slot })).toContain("LTE settings verified");
    const calls = command.mock.calls.map(([cmd]) => cmd);
    expect(calls[0]).toContain("path=interface,lte,settings,set");
    expect(calls[1]).toContain("/interface/lte/settings/set sim-slot=");
    expect(calls.slice(2)).toEqual([
      `/interface lte settings set sim-slot=${slot}`,
      "/interface lte settings print",
    ]);
  },
);

test("LTE rejects unavailable controls and invalid combinations without a partial write", async () => {
  for (const changes of [
    { "sim-slot": 1 },
    { "sim-link": "onboard" },
    { "external-antenna": "primary" },
    { "external-antenna-selected": "both" },
    { "log-dir": "../logs" },
    { "log-filter-file": "flash/update.npk" },
    { "log-file-count": -1 },
    { "sim-slot": "up", "sim-link": "esim-to-expansion" },
  ])
    expect(await lteChange(changes)).toContain("Error:");
  version.minor = 15;
  expect(await lteChange({ mode: "user" })).toContain("7.16");
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  command.mockResolvedValueOnce(lteArgs("mode"));
  expect(await lteChange({ mode: "auto", "sim-link": "esim-disconnected" })).toContain(
    "No LTE settings changed",
  );
  command
    .mockResolvedValueOnce(lteArgs("sim-slot"))
    .mockResolvedValueOnce('[{"type":"completion","completion":"down"}]');
  expect(await lteChange({ "sim-slot": "b" })).toContain("not advertised");
  expect(command.mock.calls.every(([c]) => c.includes("/console inspect"))).toBe(true);
});

test("LTE confirms supported modem settings and reports a lost connection without retrying", async () => {
  const changes = {
    "sim-link": "esim-to-expansion",
    "external-antenna": "auto",
    "log-dir": "disk1/logs",
    "log-filter-file": "flash/modem.txt",
    "log-file-count": 4,
  };
  const fields = lteArgs(...Object.keys(changes));
  const saved = Object.entries(changes)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\r\n");
  command.mockResolvedValueOnce(fields).mockResolvedValueOnce("").mockResolvedValueOnce(saved);
  expect(await lteChange(changes)).toContain("LTE settings verified");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/interface lte settings set sim-link=esim-to-expansion external-antenna=auto log-dir=disk1/logs log-filter-file=flash/modem.txt log-file-count=4",
  );
  command
    .mockResolvedValueOnce(fields)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(saved.replace("expansion", "onboard"));
  expect(await lteChange(changes)).toContain("unconfirmed");
  command.mockResolvedValueOnce(fields).mockRejectedValueOnce(new Error("LTE disconnected"));
  expect(await lteChange({ "sim-link": "esim-to-onboard" })).toContain("unconfirmed");
  expect(
    command.mock.calls.filter(([c]) => c.startsWith("/interface lte settings set ")),
  ).toHaveLength(3);
});

test("legacy SIM writes use only the confirmed RouterOS 6 menu", async () => {
  const changes = { "sim-slot": "down" };
  const modem = "/system/routerboard/modem",
    sim = "/system/routerboard/sim";
  expect(await lteChange(changes, modem)).toContain("RouterOS 6");
  version.major = 6;
  try {
    version.minor = 49;
    expect(await lteChange(changes, sim)).toContain("Error:");
    expect(await lteChange(changes)).toContain("RouterOS 6");
    expect(command).not.toHaveBeenCalled();
    for (const [menu, minor] of [
      [modem, 49],
      [sim, 44],
    ] as const) {
      version.minor = minor;
      command
        .mockResolvedValueOnce("sim-slot: up")
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("sim-slot: down");
      expect(await lteChange(changes, menu)).toContain("LTE settings verified");
      expect(command.mock.calls.at(-2)?.[0]).toBe(
        `/system routerboard ${menu.split("/").at(-1)} set sim-slot=down`,
      );
    }
    command.mockResolvedValueOnce("sim-slot: a");
    expect(await lteChange(changes, sim)).toContain("slot pair");
    expect(command.mock.calls.at(-1)?.[0]).toBe("/system routerboard sim print");
    version.minor = 45;
    version.patch = 1;
    command.mockResolvedValueOnce("bad command name modem");
    expect(await lteChange(changes, modem)).toContain("Cannot verify");
    expect(command.mock.calls.at(-1)?.[0]).toBe("/system routerboard modem print");
  } finally {
    version.major = 7;
  }
});

test("hardware LLDP advertisements preserve false and verify all requested flags", async () => {
  const name = "set_neighbor_discovery_settings";
  const print = "/ip neighbor discovery-settings print";
  const before = "lldp-dcbx: no\r\nlldp-poe-in-power: yes\r\nlldp-poe-power: no";
  const after = "lldp-dcbx: yes\r\nlldp-poe-in-power: no\r\nlldp-poe-power: yes";
  command.mockResolvedValueOnce(before).mockResolvedValueOnce("").mockResolvedValueOnce(after);
  expect(
    await run(name, { lldp_dcbx: true, lldp_poe_in_power: false, lldp_poe_power: true }),
  ).toContain("settings updated");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    print,
    "/ip neighbor discovery-settings set lldp-dcbx=yes lldp-poe-in-power=no lldp-poe-power=yes",
    print,
  ]);
  command.mockResolvedValueOnce(before).mockResolvedValueOnce("").mockResolvedValueOnce(before);
  expect(await run(name, { lldp_poe_power: true })).toContain("lldp-poe-power unconfirmed");
});

test("missing or unreadable hardware LLDP options prevent the whole discovery update", async () => {
  for (const output of ["lldp-dcbx: yes", "lldp-poe-in-power: unknown", "failure: denied"]) {
    command.mockResolvedValueOnce(output);
    expect(
      await run("set_neighbor_discovery_settings", {
        mode: "rx-only",
        lldp_dcbx: false,
        lldp_poe_in_power: true,
      }),
    ).toContain("No discovery settings changed");
  }
  expect(command).toHaveBeenCalledTimes(3);
  for (const [cmd] of command.mock.calls) expect(cmd).toBe("/ip neighbor discovery-settings print");
});

test("neighbor updates distinguish accepted writes from verified limits", async () => {
  const values = {
    min_neighbor_entries: 0,
    soft_max_neighbor_entries: 0,
    max_neighbor_entries: 128,
  };
  command.mockResolvedValueOnce("").mockResolvedValueOnce(neighborState(0, 0, 128));
  expect(await run("update_ipv6_settings", values)).toContain("updated successfully");
  expect(command.mock.calls[0]?.[0]).toContain("settings set");
  command.mockResolvedValueOnce("").mockResolvedValueOnce(neighborState(0, 0, 512));
  expect(await run("update_ipv6_settings", values)).toContain("unconfirmed");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("ip-forward: yes");
  expect(await run("update_ip_settings", { max_neighbor_entries: 1024 })).toContain("unconfirmed");
  expect(command.mock.calls.filter(([cmd]) => cmd.includes(" settings set "))).toHaveLength(3);
});

test("older IP settings reject absent fields without applying the other options", async () => {
  version.minor = 17;
  version.patch = 2;
  for (const [name, input] of [
    ["update_ip_settings", { ipv4_fragment_time: 0, ip_forward: false }],
    ["update_ip_settings", { ipv4_high_fragment_thresh: 262145 }],
    ["update_ipv6_settings", { allow_fast_path: false, forward: false }],
    ["update_ipv6_settings", { disable_link_local_address: false }],
    ["update_ipv6_settings", { accept_router_advertisements_on: "all" }],
  ] as const)
    expect(await run(name, input)).toContain("7.17.2 lacks");
  version.major = 6;
  try {
    expect(await run("update_ipv6_settings", { min_neighbor_entries: 0 })).toContain("6 lacks");
    expect(await run("update_ipv6_settings", { disable_ipv6: false })).toContain("6 lacks");
    expect(await run("update_ip_settings", { tcp_timestamps: "enabled" })).toContain("6 lacks");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("").mockResolvedValueOnce("max-neighbor-entries: 128");
    expect(await run("update_ipv6_settings", { max_neighbor_entries: 128 })).toContain(
      "updated successfully",
    );
    expect(command.mock.calls[0]?.[0]).toBe("/ipv6 settings set max-neighbor-entries=128");
  } finally {
    version.major = 7;
  }
});

test("bridge costs keep the RouterOS 6 range only on ordinary ports", async () => {
  const menu = "/interface/bridge/port";
  const override = `${menu}/mst-override`;
  const add = { bridge: "br", interface: "vlan1", horizon: "none" };
  const row = { menu, id: "*A", confirm_target: `${menu} *A` };
  const properties = { "path-cost": "0", "internal-path-cost": 4294967295 };
  expect(await run("add_bridge_port", { ...add, path_cost: 0 })).toContain("Error:");
  expect(await run("add_bridge_port", { ...add, internal_path_cost: 200000001 })).toContain(
    "Error:",
  );
  expect(await run("edit_routeros_item", { ...row, properties })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  version.major = 6;
  try {
    for (const [path, key] of [
      [menu, "path-cost"],
      [override, "internal-path-cost"],
    ] as const) {
      expect(
        await run("edit_routeros_item", {
          menu: path,
          id: "*A",
          confirm_target: `${path} *A`,
          unset: [key],
        }),
      ).toContain("cannot unset");
    }
    expect(
      await run("add_routeros_item", {
        menu: override,
        properties: {
          interface: "vlan1",
          identifier: 1,
          "internal-path-cost": 0,
        },
        confirm_menu: override,
      }),
    ).toContain("Error:");
    expect(command).not.toHaveBeenCalled();
    await run("add_bridge_port", { ...add, path_cost: 0, internal_path_cost: 4294967295 });
    expect(command.mock.calls[2]?.[0]).toContain(
      "path-cost=0 internal-path-cost=4294967295 horizon=none",
    );
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("found\nv=4294967295\nv=0");
    expect(await run("edit_routeros_item", { ...row, properties })).toContain("Edit accepted");
    expect(command.mock.calls[1]?.[0]).toContain("path-cost=0 internal-path-cost=4294967295");
  } finally {
    version.major = 7;
  }
});

test.each(["input", "output", "guest-v6"])("IPv6 NAT accepts chain %s", async (chain) => {
  await run("create_ipv6_nat_rule", { chain, action: "accept", disabled: true });
  expect(command.mock.calls.some(([line]) => line.includes(`chain=${chain} action=accept`))).toBe(
    true,
  );
});

test.each(["snpt", "dnpt"])(
  "IPv6 mangle accepts %s with CIDR prefixes for creation and updates",
  async (action) => {
    const args = { action, src_prefix: "fd00::/48", dst_prefix: "2001:db8::/48" };
    for (const op of ["create", "update"]) {
      command.mockClear();
      await run(`${op}_ipv6_mangle_rule`, {
        ...args,
        ...(op === "create" ? { chain: "prerouting" } : { rule_id: "*A" }),
      });
      const sent = command.mock.calls.map(([line]) => line).join("\n");
      expect(sent).toContain(`action=${action}`);
      expect(sent).toContain("src-prefix=fd00::/48");
      expect(sent).toContain("dst-prefix=2001:db8::/48");
    }
  },
);

test.each(["create", "update"])(
  "IPv6 %s rejects invalid table actions and non-IPv6 prefixes before I/O",
  async (op) => {
    const selector = op === "create" ? { chain: "input" } : { rule_id: "*A" };
    for (const [table, action] of [
      ["nat", "drop"],
      ["filter", "tarpit"],
      ["raw", "reject"],
      ["mangle", "masquerade"],
    ]) {
      await expect(run(`${op}_ipv6_${table}_rule`, { ...selector, action })).rejects.toThrow(
        z.ZodError,
      );
    }
    await expect(
      run(`${op}_ipv6_mangle_rule`, { ...selector, action: "dnpt", dst_prefix: "192.0.2.0/24" }),
    ).rejects.toThrow(z.ZodError);
    expect(command).not.toHaveBeenCalled();
  },
);

test.each([
  ["set_ip_service", { name: "www-ssl" }, "only-1.3"],
  ["add_ovpn_server", { name: "ovpn" }, "min-1.2"],
  ["set_ovpn_server", {}, "min-1.3"],
  ["update_ovpn_server", { name: "ovpn" }, "min-1.3"],
  ["create_ovpn_client", { name: "wan", connect_to: "vpn.example", user: "test" }, "min-1.3"],
  ["update_ovpn_client", { name: "wan", confirm: true }, "min-1.3"],
  ["set_sstp_server", {}, "only-1.3"],
  [
    "create_sstp_client",
    { name: "lab", connect_to: "vpn.example.org", user: "test", password: "test" },
    "min-1.2",
  ],
  ["update_email_settings", {}, "only-1.2"],
  ["send_router_email", { to: "test@example.com", subject: "test" }, "any"],
  ["fetch_from_router", { url: "https://example.com" }, "only-1.2"],
] as const)(
  "%s rejects unavailable TLS policies before issuing commands on 7.25",
  async (name, args, tls_version) => {
    version.minor = 25;
    expect(await run(name, { ...args, tls_version })).toContain("requires RouterOS 7.26");
    expect(command).not.toHaveBeenCalled();
  },
);
test.each([
  ["create_ovpn_client", { user: "test", connect_to: "vpn.example" }],
  ["update_ovpn_client", { confirm: true }],
] as const)("%s keeps the requested TLS minimum on 7.26", async (name, args) => {
  await run(name, { ...args, name: "wan", tls_version: "min-1.3" });
  expect(command.mock.calls.some(([line]) => line.includes("tls-version=min-1.3"))).toBe(true);
});

test.each(["gre6", "eoipv6", "ipipv6", "6to4"])(
  "generic edits use the tunnel DF enum for %s",
  async (type) => {
    const menu = `/interface/${type}`;
    const target = { menu, id: "*A", confirm_target: `${menu} *A` };
    const info = await run("describe_routeros_fields", {
      menu,
      operation: "set",
      field: "dont-fragment",
    });
    expect(JSON.parse(info as string).fields[0]).toMatchObject({
      type: "string",
      enum: ["inherit", "no"],
    });
    const change = (value: boolean | string) =>
      run("edit_routeros_item", { ...target, properties: { "dont-fragment": value } });
    expect(await change(true)).toMatch(/^Error:/);
    expect(await change("yes")).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    for (const [input, expected] of [
      ["inherit", "inherit"],
      ["no", "no"],
      [false, "no"],
    ] as const) {
      command.mockClear();
      command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
      expect(await change(input)).toContain("Edit accepted");
      expect(command.mock.calls[1]?.[0]).toBe(
        `/interface ${type} set numbers=*A dont-fragment=${expected}`,
      );
    }
  },
);

test("generic SSTP edits check TLS and PFS before accessing the row", async () => {
  const menu = "/interface/sstp-client";
  const edit = (properties: Record<string, string>) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  expect(await edit({ pfs: "on" })).toContain("required");
  expect(await edit({ "tls-version": "only-1.1" })).toContain("only-1.2");
  version.minor = 25;
  expect(await edit({ "tls-version": "min-1.3" })).toContain("requires RouterOS 7.26");
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await edit({ "tls-version": "min-1.3", pfs: "required" })).toContain("Edit accepted");
  expect(command.mock.calls[1]?.[0]).toContain("tls-version=min-1.3 pfs=required");
});

test.each([true, false, undefined])(
  "ping and traceroute encode the DF switch for %s",
  async (do_not_fragment) => {
    for (const tool of ["ping", "traceroute"]) {
      command.mockClear();
      await run(tool, { address: "127.0.0.1", count: 1, do_not_fragment });
      const flags = command.mock.calls[0]![0].split(" ").filter((t) =>
        t.includes("do-not-fragment"),
      );
      expect(flags).toEqual(
        do_not_fragment === undefined
          ? []
          : [do_not_fragment ? "do-not-fragment" : "!do-not-fragment"],
      );
    }
  },
);

test("NTP supports both list formats, preserves scope and checks the full saved set", async () => {
  const write = (servers: string) => run("set_ntp_client", { servers });
  for (const servers of [
    "time.invalid,",
    ",192.0.2.1",
    "192.0.2.1,192.0.2.1",
    "bad/name",
    "fe80::1%",
    "   ",
  ])
    expect(await write(servers)).toMatch(/^Error:/);
  expect(await run("set_ntp_client", {})).toContain("No updates");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=time.invalid;2001:db8::1;192.0.2.1");
  expect(await write("192.0.2.1 2001:0db8::1, time.invalid")).toContain("verified");
  expect(command.mock.calls[0]?.[0]).toContain("192.0.2.1,2001:0db8::1,time.invalid");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("found\nv=fe80::1%ether2;192.0.2.1@blue");
  expect(await write("fe80::1%ether1 192.0.2.1@blue")).toContain("unconfirmed");
});
test("RouterOS 6 replaces both IP slots and the DNS list without truncating extra servers", async () => {
  version.major = 6;
  try {
    const write = (servers: string) => run("set_ntp_client", { servers });
    expect(await write("192.0.2.1 192.0.2.2 192.0.2.3")).toContain("at most two");
    expect(await run("set_ntp_client", { mode: "unicast" })).toContain("omit");
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("found\nv=192.0.2.5\nv=0.0.0.0\nv=test.invalid");
    expect(await write("192.0.2.5 test.invalid")).toContain("verified");
    expect(command.mock.calls[0]?.[0]).toContain(
      "primary-ntp=192.0.2.5 secondary-ntp=0.0.0.0 server-dns-names=test.invalid",
    );
  } finally {
    version.major = 7;
  }
});
test("NTP rejects a silently changed authentication reference and an unreadable saved source", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("found\nv=none");
  expect(await run("set_ntp_server", { auth_key: 593 })).toContain("unconfirmed");
  const menu = "/system/ntp/client/servers";
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("found");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { comment: "kept" },
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain("find where .id=*A and !dynamic");
});
test("NTP sources reference numeric key IDs on creation, read and partial edits", async () => {
  const menu = "/system/ntp/client/servers";
  const properties = {
    address: "192.0.2.1",
    "auth-key": 17,
    "min-poll": "3",
    "max-poll": 17,
    disabled: true,
  };
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("found\nv=192.0.2.1\nv=17\nv=3\nv=17\nv=true");
  expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toContain(
    "verified *F",
  );
  expect(command.mock.calls[0]?.[0]).toContain("auth-key=17 min-poll=3 max-poll=17 disabled=yes");
  const edit = { menu, id: "*F", confirm_target: `${menu} *F` };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=none");
  expect(
    await run("edit_routeros_item", { ...edit, properties: { "auth-key": "none" } }),
  ).toContain("verified");
  expect(command.mock.calls[4]?.[0]).toBe(
    "/system ntp client servers set numbers=*F auth-key=none",
  );
  await run("read_routeros_table", { menu, fields: ["auth-key"] });
  expect(command.mock.calls[6]?.[0]).toContain("proplist=auth-key");
  expect(await run("read_routeros_table", { menu, fields: ["key-val"] })).toMatch(/^Error:/);
  await run("set_ntp_server", { auth_key: "65535", local_clock_stratum: 16 });
  expect(command.mock.calls[7]?.[0]).toContain("auth-key=65535 local-clock-stratum=16");
});

test("partial NTP copies and edits use the other interval stored on the same row", async () => {
  const menu = "/system/ntp/client/servers";
  const create = (props: Record<string, unknown>) =>
    run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { address: "192.0.2.156", "copy-from": "*A", ...props },
    });
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  expect(await create({ "copy-from": "0", "min-poll": 7 })).toContain("stable");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("12")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("found\nv=192.0.2.156\nv=11");
  expect(await create({ "min-poll": 11 })).toContain("verified");
  expect(command.mock.calls[0]?.[0]).toBe(
    ":put [/system ntp client servers get number=*A value-name=max-poll]",
  );
  expect(command.mock.calls[2]?.[0]).toContain("min-poll=11 copy-from=*A");
  command
    .mockReset()
    .mockResolvedValueOnce("9")
    .mockResolvedValueOnce("9")
    .mockRejectedValueOnce(new Error("gone"));
  expect(await create({ "max-poll": 8 })).toContain("smaller");
  expect(await edit({ "max-poll": 8 })).toContain("smaller");
  expect(await edit({ "max-poll": 10 })).toContain("Cannot verify");
  expect(command).toHaveBeenCalledTimes(3);
  for (const [cmd] of command.mock.calls)
    expect(cmd).toBe(":put [/system ntp client servers get number=*A value-name=min-poll]");
});

test("NTP sources reject invalid addresses, key references and polling intervals before I/O", async () => {
  const menu = "/system/ntp/client/servers";
  const create = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  expect(await create({ disabled: true })).toContain("address");
  for (const bad of [0, 65536, "secret", "1.5", "", false]) {
    expect(await create({ address: "192.0.2.1", "auth-key": bad })).toContain("key ID");
    await expect(run("set_ntp_server", { auth_key: bad })).rejects.toThrow(z.ZodError);
  }
  for (const fields of [
    { "min-poll": 2 },
    { "max-poll": 18 },
    { "min-poll": "3.5" },
    { "min-poll": 11 },
    { "max-poll": 5 },
    { "min-poll": 7, "max-poll": "7" },
  ]) {
    expect(await create({ address: "192.0.2.1", ...fields })).toMatch(/^Error:/);
  }
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*F",
      confirm_target: `${menu} *F`,
      properties: { "min-poll": 8, "max-poll": 7 },
    }),
  ).toContain("smaller");
  expect(command).not.toHaveBeenCalled();
  version.minor = 25;
  command
    .mockResolvedValueOnce("*2")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("found\nv=192.0.2.1\nv=7\nv=7");
  expect(await create({ address: "192.0.2.1", "min-poll": 7, "max-poll": "7" })).toContain(
    "verified *2",
  );
});

test.each([
  ["/system/ntp/key", "key-val", "and key-id>=1 and key-id<=65535"],
  ["/ppp/l2tp-secret", "secret", 'and address~"."'],
  [
    "/system/package/local-update/update-package-source",
    "password",
    'and address~"." and user~"."',
  ],
  [
    "/interface/l2tp-client",
    "ipsec-secret",
    'and disabled=yes and user~"." and use-ipsec=yes and allow-fast-path=no',
    "ipsec_secret",
  ],
  [
    "/interface/l2tp-client",
    "password",
    'and disabled=yes and user~"." and use-ipsec=yes and allow-fast-path=no',
    "ppp_password",
  ],
  ["/interface/pptp-client", "password", 'and disabled=yes and user~"."', "ppp_password"],
  [
    "/interface/sstp-client",
    "password",
    'and disabled=yes and user~"." and verify-server-certificate=yes and verify-server-address-from-certificate=yes',
    "ppp_password",
  ],
  [
    "/interface/lte/apn",
    "password",
    'and !default and (authentication=chap or authentication=pap) and user~"."',
  ],
  [
    "/iot/mqtt/brokers",
    "password",
    'and connected=no and auto-connect=no and ssl=yes and username~"."',
  ],
  [
    "/ip/hotspot/profile",
    "mac-auth-password",
    'and !default and mac-auth-mode=mac-as-username and login-by~"(^|[,;])mac([,;]|\\$)"',
  ],
])(
  "password-only edits verify %s eligibility before and after the write",
  async (menu, field, guard, input = "secret") => {
    const edit = (extra = {}) =>
      run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        [input]: "fixture-secret",
        ...extra,
      });
    const lookup = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field })),
    );
    expect(lookup.fields).toMatchObject([{ name: field, input_key: input, sensitive: true }]);
    for (const bad of [
      { properties: { [field]: "secret" } },
      { properties: { name: "other" } },
      { [input]: "x\0y" },
      { unset: ["comment"] },
    ])
      expect(await edit(bad)).toMatch(/^Error:/);
    if (menu === "/ip/hotspot/profile")
      expect(await edit({ secret: "a".repeat(256) })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("0");
    expect(await edit()).toContain("Error: Expected");
    expect(command).toHaveBeenCalledTimes(1);
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockRejectedValueOnce(new Error("fixture-secret"));
    expect(await edit()).toBe(
      "Error: Credential change unconfirmed. Verify state before retrying.",
    );
    expect(command).toHaveBeenCalledTimes(2);
    for (const count of ["0", "1"]) {
      command
        .mockClear()
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce(count);
      expect(await edit()).toContain(count === "1" ? "without reading" : "unconfirmed");
      const calls = command.mock.calls.map(([cmd]) => cmd);
      expect(calls[0]).toContain(`where .id=*A ${guard}`);
      expect(calls[1]).toContain(`set numbers=*A ${field}=fixture-secret`);
      expect(calls[2]).toBe(calls[0]);
      expect(calls[0]).not.toContain("fixture-secret");
    }
  },
);
test.each([
  [
    "create_lte_apn_profile",
    { name: "fixture", apn: "example", user: "lab", authentication: "chap" },
  ],
  [
    "add_iot_mqtt_broker",
    { name: "fixture", address: "192.0.2.1", username: "lab", ssl: true, auto_connect: false },
  ],
] as const)("password-bearing %s verifies only the created ID", async (tool, input) => {
  const create = () => run(tool, { ...input, password: "fixture-secret" });
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await create()).toContain("Created and verified *F");
  expect(command.mock.calls[0]?.[0]).toContain("password=fixture-secret");
  expect(command.mock.calls[1]?.[0]).not.toMatch(/password|fixture-secret|print detail/);
  command.mockRejectedValueOnce(new Error("fixture-secret"));
  expect(await create()).toContain("unconfirmed");
});
test("MQTT edits support explicit last will clearing, zero QoS, and the off limit", async () => {
  const menu = "/iot/mqtt/brokers";
  const args = { menu, id: "*A", confirm_target: `${menu} *A` };
  const properties = {
    "will-message": "",
    "will-qos": 0,
    "parallel-scripts-limit": "off",
    "keep-alive": "30",
  };
  const description = await run("describe_routeros_fields", {
    menu,
    operation: "set",
    field: "will-message",
  });
  expect(JSON.parse(description as string).fields[0].sensitive).toBe(true);
  await run("edit_routeros_item", { ...args, properties });
  expect(command.mock.calls[1]?.[0]).toContain(
    'will-message="" will-qos=0 parallel-scripts-limit=off keep-alive=30',
  );
  await run("add_iot_mqtt_broker", {
    name: "fixture",
    address: "192.0.2.1",
    parallel_scripts_limit: "off",
  });
  expect(command.mock.calls[3]?.[0]).toContain("parallel-scripts-limit=off");
});

test("MQTT last will text does not escape through transport errors", async () => {
  const menu = "/iot/mqtt/brokers";
  const message = "do not expose this payload";
  command
    .mockResolvedValueOnce("1")
    .mockRejectedValueOnce(new Error(message))
    .mockRejectedValueOnce(new Error(message));
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*1",
      confirm_target: `${menu} *1`,
      properties: { "will-message": message },
    }),
  ).toMatch(/^Error: MQTT broker edit unconfirmed\./);
  expect(
    await run("add_iot_mqtt_broker", {
      name: "fixture",
      address: "192.0.2.1",
      will_message: message,
    }),
  ).toMatch(/^Error: MQTT broker creation unconfirmed\./);
});

test("7.26rc4 ignores Modbus comments even on a successful write", async () => {
  Object.assign(version, { raw: "7.26rc4" });
  try {
    const menu = "/iot/modbus/security-rules",
      id = "*1";
    const properties = {
      "ip-range": "192.0.2.0/24",
      "allowed-function-codes": "3,4",
      disabled: true,
      comment: "ignored",
    };
    expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toContain(
      "ignores",
    );
    expect(
      await run("edit_routeros_item", { menu, id, confirm_target: `${menu} ${id}`, properties }),
    ).toContain("ignores");
    expect(await run("reset_routeros_properties", { menu, id, properties })).toContain("ignores");
    expect(command).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(version, "raw");
  }
});

test("MQTT and Wiliot reject values that RouterOS truncates or rejects", async () => {
  const menu = "/iot/mqtt/brokers";
  for (const properties of [
    { port: 65536 },
    { "keep-alive": "29" },
    { "parallel-scripts-limit": 2 },
    { "parallel-scripts-limit": 1001 },
    { "will-qos": "3" },
    { "will-message": false },
  ]) {
    expect(
      await run("edit_routeros_item", { menu, id: "*1", confirm_target: `${menu} *1`, properties }),
    ).toMatch(/^Error:/);
  }
  const wiliot = "/iot/wiliot/options";
  const set = (properties: Record<string, unknown>) =>
    run("configure_routeros_settings", { menu: wiliot, confirm_menu: wiliot, properties });
  for (const props of [
    { "pckt-limit": 9 },
    { "pckt-limit": 1025 },
    { "token-refresh-handicap": -1 },
    { "token-refresh-handicap": 4294967296 },
  ] as const)
    expect(await set(props)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  await set({ "pckt-limit": 10, "token-refresh-handicap": 0 });
  expect(command.mock.calls[0]?.[0]).toBe(
    "/iot wiliot options set pckt-limit=10 token-refresh-handicap=0",
  );
});

test.each([
  ["filter", "reject", "notrack"],
  ["mangle", "mark-packet", "reject"],
  ["nat", "masquerade", "drop"],
  ["raw", "notrack", "masquerade"],
  ["bridge_filter", "set-priority", "reject"],
  ["bridge_nat", "drop", "masquerade"],
] as const)("%s uses the same table actions for adds and edits", (table, valid, invalid) => {
  for (const verb of ["create", "update"]) {
    const action = tools.get(`${verb}_${table}_rule`)!.inputSchema!.action!;
    expect(z.safeParse(action, valid).success).toBe(true);
    expect(z.safeParse(action, invalid).success).toBe(false);
  }
});
test.each([
  ["filter", "icmp-network-unreachable", "icmp-no-route"],
  ["ipv6_filter", "icmp-no-route", "icmp-network-unreachable"],
])(
  "%s rejects wrong address-family responses and impossible unsets",
  async (table, valid, invalid) => {
    const update = `update_${table}_rule`;
    const args = { rule_id: "*A", action: "reject" };
    for (const reject_with of [invalid, "icmp-net-unreachable", ""]) {
      await expect(run(update, { ...args, reject_with })).rejects.toThrow(z.ZodError);
    }
    for (const property of ["reject_with", "reject-with"]) {
      expect(await run(update, { ...args, unset: [property] })).toContain(
        "cannot unset reject-with",
      );
    }
    expect(command).not.toHaveBeenCalled();
    await run(update, { ...args, reject_with: valid });
    expect(command.mock.calls.some(([line]) => line.includes(`reject-with=${valid}`))).toBe(true);
  },
);

test.each([
  ["create_ppp_profile", false, "no"],
  ["update_ppp_profile", true, "yes"],
  ["update_ppp_profile", "no", "no"],
] as const)("%s sends dhcpv6-use-radius for %s", async (tool, value, expected) => {
  await run(tool, { name: "lab", bridge_learning: "default", dhcpv6_use_radius: value });
  expect(
    command.mock.calls.some(
      ([cmd]) =>
        cmd.includes(`dhcpv6-use-radius=${expected}`) && cmd.includes("bridge-learning=default"),
    ),
  ).toBe(true);
});

test.each([
  ["/interface/bridge/port", "priority", "0xa0", "0x31"],
  ["/interface/bridge/port", "mvrp-applicant-state", "non-participant", "normal"],
  ["/interface/bridge/port", "mvrp-registrar-state", "fixed", "enabled"],
  ["/routing/bgp/template", "output.default-originate", "if-installed", "enabled"],
  ["/routing/bgp/template", "nexthop-choice", "force-self", "self"],
  ["/user-manager/router", "protocol", "radsec", "radius"],
])("%s checks %s before editing", async (menu, key, valid, invalid) => {
  const edit = (value: string) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { [key]: value },
    });
  expect(await edit(invalid)).toContain("Error: Expected");
  expect(command).not.toHaveBeenCalled();
  await edit(valid);
  expect(command.mock.calls.some(([cmd]) => cmd.includes(`${key}=${valid}`))).toBe(true);
});

test("User Manager router errors do not echo the shared secret", async () => {
  const input = {
    name: "lab",
    address: "192.0.2.1",
    protocol: "udp",
    shared_secret: "test-private-value",
  };
  command
    .mockRejectedValueOnce(new Error(input.shared_secret))
    .mockResolvedValueOnce(`failure: ${input.shared_secret}`);
  for (let i = 0; i < 2; i++) {
    const result = await run("add_user_manager_router", input);
    expect(result).toContain("Failed to add");
    expect(result).not.toContain(input.shared_secret);
  }
});

test.each([
  ["syslog-facility", "local7", "local8"],
  ["syslog-severity", "warning", "fatal"],
  ["syslog-time-format", "iso8601", "rfc3339"],
  ["remote-protocol", "tls", "https"],
  ["remote-log-format", "cef", "json"],
  ["remote-port", 0, 65536],
  ["memory-lines", 65535, 65536],
  ["disk-file-count", 65535, 0],
  ["disk-lines-per-file", 1, 65536],
] as const)("logging creation and editing agree on %s", async (key, valid, invalid) => {
  const schema = tools.get("add_logging_action")!.inputSchema![key.replaceAll("-", "_")]!;
  expect(z.safeParse(schema, valid).success).toBe(true);
  expect(z.safeParse(schema, invalid).success).toBe(false);
  const menu = "/system/logging/action";
  const edit = (value: string | number) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { [key]: value },
    });
  expect(await edit(String(invalid))).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  await edit(valid);
  expect(command.mock.calls.some(([cmd]) => cmd.includes(`${key}=${valid}`))).toBe(true);
});

test("logging preserves zero, severity abbreviations and CEF delimiter whitespace", async () => {
  await run("add_logging_action", {
    name: "lab",
    target: "remote",
    remote_port: 0,
    remote_log_format: "syslog",
    syslog_severity: "warn",
    syslog_time_format: "bsd",
  });
  expect(command.mock.calls[0]?.[0]).toContain(
    "remote-port=0 syslog-severity=warn syslog-time-format=bsd-syslog",
  );
  await run("add_logging_action", {
    name: "lab2",
    target: "remote",
    remote_log_format: "cef",
    cef_event_delimiter: " ",
  });
  expect(command.mock.calls.some(([cmd]) => cmd.includes('cef-event-delimiter=" "'))).toBe(true);
});

test.each(["filter", "raw", "mangle", "nat"])(
  "%s matchers accept zero and negation and only clear on update",
  (table) => {
    for (const prefix of ["", "ipv6_"]) {
      for (const op of ["create", "update"]) {
        const fields = tools.get(`${op}_${prefix}${table}_rule`)!.inputSchema!;
        for (const key of ["dscp", "ingress_priority"]) {
          const valid = (v: unknown) => z.safeParse(fields[key]!, v).success;
          for (const value of [0, "!0", "46", 63, "!63", "0x2e", "!0x2e"])
            expect(valid(value)).toBe(true);
          for (const value of [-1, 64, "64", "!64", "0x40", "1-2", "2,3"])
            expect(valid(value)).toBe(false);
          expect(valid("")).toBe(op === "update");
        }
      }
    }
  },
);

test.each(["", "ipv6_"])("%smangle distinguishes action values, zero and unset", async (prefix) => {
  for (const op of ["create", "update"]) {
    const fields = tools.get(`${op}_${prefix}mangle_rule`)!.inputSchema!;
    for (const value of ["from-priority", "from-priority-to-high-3-bits"])
      expect(z.safeParse(fields.new_dscp!, value).success).toBe(prefix === "");
    for (const value of ["!4", 64, "0x40", "", 255])
      expect(z.safeParse(fields.new_dscp!, value).success).toBe(false);
    for (const value of [0, 7, "4", "from-ingress", "from-dscp", "from-dscp-high-3-bits"])
      expect(z.safeParse(fields.new_priority!, value).success).toBe(true);
    for (const value of [8, "8", "!0", ""])
      expect(z.safeParse(fields.new_priority!, value).success).toBe(false);
  }
  const tool = `update_${prefix}mangle_rule`;
  for (const field of ["new_dscp", "new-priority"])
    expect(await run(tool, { rule_id: "*A", unset: [field] })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  await run(tool, { rule_id: "*A", dscp: "!46", new_dscp: 0, ingress_priority: 0 });
  expect(
    command.mock.calls.some(
      ([cmd]) =>
        cmd.includes("new-dscp=0") && cmd.includes("ingress-priority=0") && cmd.includes("!46"),
    ),
  ).toBe(true);
  await run(tool, { rule_id: "*A", dscp: "", ingress_priority: "", new_priority: 0 });
  expect(
    command.mock.calls.some(
      ([cmd]) =>
        cmd.includes("new-priority=0") &&
        cmd.includes("!ingress-priority") &&
        cmd.includes("!dscp"),
    ),
  ).toBe(true);
});

test("serial terminal checks the channel and prepares an interactive Shell without opening it", async () => {
  for (const q of ["/system serial-terminal port=serial1", "/system/serial-terminal"])
    expect(cliToolForQuery(q)).toBe("use_serial_terminal");
  const name = "use_serial_terminal";
  command.mockResolvedValueOnce("*2,9600\r\n");
  expect(await run(name, { port: "serial1" })).toContain(
    "/system serial-terminal port=*2 channel=0",
  );
  expect(command.mock.calls[0]?.[0]).toContain('inactive=no and used-by="" and channels>0');
  expect(command).toHaveBeenCalledOnce();
  for (const row of [
    "",
    "*2,9600\n*3,9600",
    "*2,no",
    "unknown",
    "*2,*3,9600",
    "*2,9600]",
    "*2,9007199254740993",
  ]) {
    command.mockResolvedValueOnce(row);
    expect(await run(name, { port: "serial1", write: "OK" })).toContain("unused port");
  }
  command.mockResolvedValueOnce("*0a,auto");
  const preview = await run(name, { port: "serial1", write: "OK" });
  if (typeof preview !== "string") throw new TypeError("Missing serial preview");
  expect(JSON.parse(preview)).toMatchObject({ id: "*0a", baud: "auto" });
  for (const args of [
    { channel: -1 },
    { channel: 0.1 },
    { port: "x\n" },
    { write: "" },
    { write: "آ".repeat(513) },
    { write: "\uD800" },
  ])
    await expect(run(name, { port: "serial1", ...args })).rejects.toThrow();
});

test("serial writes bind UTF-8 bytes and line speed to one device and check again in the PTY", async () => {
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  const { auditArguments } = await import("../src/observability/event");
  const name = "use_serial_terminal",
    input = { port: "serial1", channel: 2, write: 'آ"$\r\n' };
  command.mockResolvedValue("*A,9600");
  const result = await run(name, input);
  if (typeof result !== "string") throw new TypeError("Missing serial preview");
  const preview = JSON.parse(result);
  expect(preview).toMatchObject({
    device: "fixture",
    port: "serial1",
    id: "*A",
    channel: 2,
    bytes: 6,
    baud: "9600",
  });
  expect(preview.write).toBeUndefined();
  const args = { ...input, confirm_target: preview.confirm_target };
  for (const change of [{ port: "serial2" }, { channel: 1 }, { write: "other" }])
    expect(await run(name, { ...args, ...change })).toContain("changed");
  for (const row of ["*A,115200", "*B,9600"]) {
    command.mockResolvedValueOnce(row);
    expect(await run(name, args)).toContain("changed");
  }
  expect(command.mock.calls.every(([c]) => c.startsWith(":foreach "))).toBe(true);
  command.mockResolvedValueOnce("*A,9600").mockResolvedValueOnce("[Ctrl-A is the prefix key]");
  expect(await run(name, args)).toContain("Verify receipt");
  const last = command.mock.calls.at(-1)!;
  const cmd = last[0];
  expect(cmd).toContain("channels>2 and data-bits=8 and .id=*A and baud-rate=9600");
  expect(cmd).toContain(
    '/system serial-terminal port=*A channel=2 write="\\D8\\A2\\22\\24\\0D\\0A"',
  );
  expect(last).toHaveLength(3);
  expect(last).toContainEqual({ serialDrainMs: 508, maxMs: 25508 });
  expect(redactSecrets(cmd)).not.toContain("\\D8");
  expect(JSON.stringify(auditArguments(name, input, false))).not.toContain("آ");
  expect(
    JSON.stringify(auditArguments("invoke_tool", { name, arguments: input }, true)),
  ).not.toContain("آ");
});

test("serial failures do not expose a peripheral response or retry the write", async () => {
  const name = "use_serial_terminal",
    input = { port: "serial1", write: "status" };
  command.mockResolvedValue("*2,9600");
  const preview = await run(name, input);
  if (typeof preview !== "string") throw new TypeError("Missing serial preview");
  const { confirm_target } = JSON.parse(preview);
  for (const result of [
    "mcp-port-unavailable",
    "unexpected response",
    "failure: console failure",
    new Error("serial data"),
  ]) {
    command.mockClear().mockResolvedValueOnce("*2,9600");
    if (result instanceof Error) command.mockRejectedValueOnce(result);
    else command.mockResolvedValueOnce(result);
    const out = await run(name, { ...input, confirm_target });
    expect(out).toMatch(/^Error:/);
    expect(out).not.toContain(String(result));
    expect(command).toHaveBeenCalledTimes(2);
  }
  const { hasConsoleError, looksLikeError } = await import("../src/core/routeros");
  const error =
    "action cancelled, serial-terminal cannot be scripted in interactive mode (/system/serial-terminal; line 1)";
  expect(looksLikeError(error)).toBe(true);
  expect(hasConsoleError(error)).toBe(true);
});

test("serial port reads support named fields, stable IDs and bare formatting options", async () => {
  expect(cliToolForQuery("/port get serial0 baud-rate")).toBe("get_port");
  await run("list_ports", { show_ids: true });
  expect(command.mock.calls[0]?.[0]).toBe("/port print detail show-ids");
  await run("get_port", {
    number: "*B",
    value_name: "baud-rate",
    as_string: true,
    as_string_value: false,
  });
  expect(command.mock.calls[1]?.[0]).toBe(
    ":put [/port get number=*B value-name=baud-rate as-string]",
  );
  await run("get_port", { name: "serial0", value_name: "used-by", as_string_value: true });
  expect(command.mock.calls[2]?.[0]).toBe(
    ":put [/port get number=serial0 value-name=used-by as-string-value]",
  );
  expect(await run("get_port", { number: "*B", as_string: true })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(3);
});

test("port renames resolve one ID, clear latency and read back the same row", async () => {
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("name=lab");
  expect(
    await run("set_port", {
      name: "serial0",
      new_name: "lab",
      baud_rate: "115200",
      data_bits: 7,
      unset: ["latency_timer"],
    }),
  ).toContain("updated");
  expect(command.mock.calls.map(([text]) => text)).toEqual([
    ":put [/port find where name=serial0]",
    "/port set numbers=*A name=lab !latency-timer baud-rate=115200 data-bits=7",
    "/port print detail where .id=*A and name=lab and !latency-timer and baud-rate=115200 and data-bits=7",
  ]);
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("");
  expect(await run("set_port", { numbers: "*a", data_bits: 8 })).toContain("unconfirmed");
});
test("port writes reject unsupported line settings and ambiguous targets", async () => {
  for (const args of [
    { baud_rate: "11000" },
    { data_bits: 6 },
    { numbers: "*1,*2" },
    { unset: ["baud-rate"] },
  ])
    await expect(run("set_port", { name: "serial0", ...args })).rejects.toThrow();
  for (const args of [{ numbers: "*1" }, { latency_timer: 0, unset: ["latency-timer"] }])
    expect(await run("set_port", { name: "serial0", ...args })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*A;*B");
  expect(await run("set_port", { name: "serial0", data_bits: 8 })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

test.each([
  ["add_container", "stop_signal", "6-SIGABTR", "6-SIGABRT"],
  ["update_container", "stop_signal", "15-SIGTERM", "32-SIGTERM"],
  ["set_traffic_flow_settings", "cache_entries", "4k", "3k"],
] as const)("%s validates %s against RouterOS choices", (name, key, valid, invalid) => {
  const schema = tools.get(name)!.inputSchema![key]!;
  expect(z.safeParse(schema, valid).success).toBe(true);
  expect(z.safeParse(schema, invalid).success).toBe(false);
});

test.each([
  ["/mpls/ldp/local-mapping/comment", "manage_ldp_mapping", "comment"],
  ["/mpls/ldp/remote-mapping/unset", "manage_ldp_mapping", "value-name"],
  ["/mpls/ldp/neighbor/unset", "manage_ldp_neighbor", "numbers"],
  ["/routing/route/comment", "change_static_route", "comment"],
  ["/routing/route/unset", "change_static_route", "value-name"],
  ["/queue/type/edit", "update_queue_type", "number"],
  ["/file/edit", "manage_router_file", "number"],
  ["/interface/ethernet/switch/port-isolation/edit", "update_switch_port_isolation", "value-name"],
  ["/ip/dns/adlist/add", "configure_routeros_list_source", "file"],
  ["/ip/dns/edit", "set_dns_servers", "value-name"],
  ["/system/note/edit", "set_note", "value-name"],
  ["/interface/gre6/edit", "edit_routeros_item", "number"],
  ["/ip/socks/edit", "configure_routeros_settings", "value-name"],
  ["/interface/gre6/unset", "edit_routeros_item", "value-name"],
  ["/interface/gre6/comment", "edit_routeros_item", "comment"],
  ["/interface/wifi/get", "read_routeros_table", "number"],
  ["/interface/wifi/find", "read_routeros_table", "where"],
  ["/interface/wifi/cap/get", "read_routeros_settings", "value-name"],
  ["/interface/wifi/dashboard/settings/get", "read_routeros_settings", "values"],
] as const)("public CLI discovery and coverage agree for %s", (path, tool, field) => {
  expect(cliToolForQuery(path)).toBe(tool);
  expect(bindings(path, []).find((b) => b.tool === tool)?.fields).toContain(field);
});

test("get selects exactly one allowed column, preserving empty values and rejecting missing targets", async () => {
  const menu = "/interface/wifi",
    args = { menu, id: "*A", value_name: "configuration.ssid", values: "config", as_string: true };
  command
    .mockResolvedValueOnce("value=  Guest  \r\n")
    .mockResolvedValueOnce("value=\n")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("value=no\n");
  const get = async () => run("read_routeros_table", args);
  expect(JSON.parse((await get()) as string)).toEqual({
    menu,
    id: "*A",
    values: { "configuration.ssid": "  Guest  " },
  });
  expect(command.mock.calls[0]?.[0]).toContain("[:len [/interface wifi find where .id=*A]] = 1");
  expect(command.mock.calls[0]?.[0]).toContain(
    "get number=*A value-name=configuration.ssid values=config as-string]",
  );
  expect(JSON.parse((await get()) as string).values["configuration.ssid"]).toBe("");
  expect(await get()).toContain("Error:");
  const result = await run("read_routeros_settings", {
    menu: "/interface/wifi/cap",
    value_name: "enabled",
    as_string_value: true,
  });
  expect(JSON.parse(result as string).values).toEqual({ enabled: "no" });
  expect(command.mock.calls[3]?.[0]).toContain(
    "/interface wifi cap get value-name=enabled as-string-value]",
  );
});

test("find reads only one page of stable IDs with quoted filters and no contents", async () => {
  const menu = "/interface/wifi";
  command.mockResolvedValueOnce("5\r\n*B\r\n*c\r\n").mockResolvedValueOnce("0\n");
  const page = await run("read_routeros_table", {
    menu,
    ids_only: true,
    values: "all",
    offset: 1,
    limit: 2,
    filters: [{ field: "name", value: "Guest $name" }],
  });
  expect(JSON.parse(page as string)).toEqual({
    menu,
    total: 5,
    ids: ["*B", "*c"],
    offset: 1,
    next: 3,
  });
  const query = command.mock.calls[0]?.[0];
  expect(query).toContain('find values=all where name="Guest \\$name"');
  expect(query).toContain("[:pick $ids 1 3]");
  expect(query).not.toContain("print");
  expect(
    JSON.parse((await run("read_routeros_table", { menu, ids_only: true })) as string).ids,
  ).toEqual([]);
  for (const raw of ["", "2\n*2", "1\n0", "1\nprivate", "1\n*1\n*2"]) {
    command.mockResolvedValueOnce(raw);
    expect(await run("read_routeros_table", { menu, ids_only: true })).toContain("Error:");
  }
});

test("get and find fail closed on secret fields and conflicting options", async () => {
  const menu = "/ip/smb/users";
  for (const options of [
    { value_name: "name" },
    { id: "*A", value_name: "password" },
    { id: "*A", as_string: true },
    { id: "*A", value_name: "name", values: "config" },
    { id: "*A", value_name: "name", fields: ["name"] },
    { id: "*A", value_name: "name", ids_only: true },
    { ids_only: true, fields: ["name"] },
    { ids_only: true, filters: [{ field: "password", value: "private" }] },
    { ids_only: true, count_only: true },
    { ids_only: true, order_by: "name" },
    { ids_only: true, values: "all" },
  ])
    expect(await run("read_routeros_table", { menu, ...options })).toContain("Error:");
  expect(
    await run("read_routeros_settings", { menu: "/interface/wifi/cap", value_name: "password" }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("x86 health reads settings and distinguishes a missing sensor from a zero reading", async () => {
  const menu = "/system/health";
  const read = (args: Record<string, unknown>) => run("read_routeros_settings", { menu, ...args });
  version.arch = "x86_64";
  expect(await run("read_routeros_table", { menu, fields: ["value"] })).toContain("no sensor rows");
  expect(await run("get_system_health", { terse: true })).toContain("Omit terse");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("value=0")
    .mockResolvedValueOnce("value=")
    .mockResolvedValueOnce('[{"type":"completion","completion":"state"}]');
  expect(JSON.parse(z.string().parse(await read({ value_name: "3.3v" }))).values).toEqual({
    "3.3v": "0",
  });
  expect(await read({ value_name: "cpu-temp" })).toContain("No reading");
  const info = JSON.parse(
    z
      .string()
      .parse(await run("describe_routeros_fields", { menu, operation: "print", live: true })),
  );
  expect(info.read.tool).toBe("read_routeros_settings");
  expect(info.fields).toHaveLength(25);
  expect(command.mock.calls.at(-1)?.[0]).toContain("health get value-name=");
  version.arch = "arm64";
  expect(await read({ value_name: "state" })).toContain("sensor table");
  expect(command).toHaveBeenCalledTimes(3);
});

test("health after reboot validates the enum and verifies only the saved setting", async () => {
  const menu = "/system/health";
  const save = (value: string) =>
    run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { "state-after-reboot": value },
    });
  version.arch = "x86";
  expect(await save("yes")).toContain("enabled or disabled");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("enabled")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("disabled");
  expect(await save("enabled")).toContain("Verified state-after-reboot=enabled");
  expect(await save("enabled")).toContain("unconfirmed");
  const write = "/system health set state-after-reboot=enabled";
  const read = ":put [/system health get value-name=state-after-reboot]";
  expect(command.mock.calls.map(([s]) => s)).toEqual([write, read, write, read]);
});

test.each(["/ip/route", "/ipv6/route"])(
  "checks support before comparing or changing %s offload policy",
  async (menu) => {
    const key = "suppress-hw-offload";
    const args = { menu, where: `${key}!=yes`, count_only: true };
    const add = menu === "/ip/route" ? "add_route" : "add_ipv6_route";
    const input = {
      dst_address: menu === "/ip/route" ? "192.0.2.0/24" : "2001:db8::/64",
      gateway: "ether1",
      disabled: true,
      suppress_hw_offload: false,
    };
    command.mockResolvedValueOnce("[]").mockResolvedValueOnce("self add cmd\nchild disabled arg");
    expect(await run("read_routeros_table", args)).toContain("Cannot verify");
    expect(await run(add, input)).toContain("No change sent");
    expect(command.mock.calls.every(([cmd]) => cmd.includes("/console inspect"))).toBe(true);
    command
      .mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: key }]))
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(`self add cmd\nchild ${key} arg`)
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("");
    expect(await run("read_routeros_table", args)).toBe("1");
    expect(command.mock.calls.at(-1)?.[0]).toContain("where suppress-hw-offload!=yes");
    expect(await run(add, input)).toContain("readback failed");
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      "where .id=*F and static=yes and suppress-hw-offload=no",
    );
    version.major = 6;
    try {
      command.mockClear();
      expect(await run("read_routeros_table", { menu, id: "*A", value_name: key })).toContain(
        "RouterOS 6",
      );
      expect(await run(add, input)).toContain("RouterOS 6");
      expect(command).not.toHaveBeenCalled();
    } finally {
      version.major = 7;
    }
  },
);

test("IPv4 edits verify the explicit offload setting on the resolved row", async () => {
  command
    .mockResolvedValueOnce("self set cmd\nchild suppress-hw-offload arg")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("dst-address=192.0.2.0/24");
  expect(await run("update_route", { route_id: "*A", suppress_hw_offload: false })).toContain(
    "updated successfully",
  );
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/ip route print detail where .id=*A and suppress-hw-offload=no",
  );
});

test("Ethernet power filters require an advertised field and preserve explicit no", async () => {
  const menu = "/interface/ethernet";
  const args = { menu, where: "power-cycle-ping-enabled=no", count_only: true };
  command
    .mockResolvedValueOnce("[]")
    .mockResolvedValueOnce('[{"type":"completion","completion":"power-cycle-ping-enabled"}]')
    .mockResolvedValueOnce("0");
  expect(await run("read_routeros_table", args)).toContain("Cannot verify");
  expect(await run("read_routeros_table", args)).toBe("0");
  expect(command.mock.calls.at(-1)?.[0]).toContain("where power-cycle-ping-enabled=no");
  version.major = 6;
  try {
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("1\n2:*A,\n7:default,");
    expect(await run("read_routeros_table", { menu, fields: ["poe-out"] })).toContain(
      "Cannot verify",
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain("value-name=poe-out");
    const page = await run("read_routeros_table", { menu, fields: ["cable-settings"] });
    expect(JSON.parse(z.string().parse(page)).rows[0]["cable-settings"]).toBe("default");
    expect(command.mock.calls.at(-1)?.[0]).toContain("[/interface ethernet get number=$ref]");
  } finally {
    version.major = 7;
  }
});

test.each([
  ["/cmr/alert", ["name", "devices", "devices-on", "action-failures"]],
  ["/cmr/device", ["peer", "auto-labels"]],
  ["/cmr/layout/link", ["links"]],
] as const)("projects %s state without action or credential fields", async (menu, fields) => {
  command.mockResolvedValueOnce('{"total":0,"rows":[]}');
  const page = await run("read_routeros_table", { menu, fields });
  expect(JSON.parse(z.string().parse(page)).total).toBe(0);
  expect(command.mock.calls[0]?.[0]).toContain(`proplist=${fields.join(",")}`);
  expect(await run("read_routeros_table", { menu, fields: ["action.http-headers"] })).toContain(
    "Error:",
  );
  expect(command).toHaveBeenCalledTimes(1);
});

test("distinguishes CRS settings from switch rows even when both advertise name", async () => {
  const menu = "/interface/ethernet/switch";
  const describe = async (args: Record<string, unknown>) =>
    JSON.parse(
      z
        .string()
        .parse(await run("describe_routeros_fields", { menu, operation: "print", ...args })),
    );
  expect((await describe({ field: "bridge-type" })).read.tool).toBe("read_routeros_settings");
  expect((await describe({ field: "rspan" })).read.tool).toBe("read_routeros_table");
  expect(command).not.toHaveBeenCalled();
  const suggestions = (...names: string[]) =>
    JSON.stringify(names.map((completion) => ({ type: "completion", completion })));
  command
    .mockResolvedValueOnce(suggestions("name", "bridge-type", "password"))
    .mockResolvedValueOnce(suggestions("name", "type"))
    .mockResolvedValueOnce(suggestions("name", "type", "rspan"));
  const crs = await describe({ live: true, field: "name" });
  expect(crs.read.tool).toBe("read_routeros_settings");
  expect(crs.completion).toBe("get value-name");
  expect(crs.fields).toEqual([{ name: "name", input_key: "fields", advertised: true }]);
  const chip = await describe({ live: true });
  expect(chip.read.tool).toBe("read_routeros_table");
  expect(chip.completion).toBe("print proplist");
  expect(command).toHaveBeenCalledTimes(3);
  expect(lookupSelection(`${menu}/get name as-string`)?.tool).toBe("read_routeros_settings");
  expect(lookupSelection(`${menu}/get switch1 name`)?.tool).toBe("read_routeros_table");
});

test.each([
  ["vlan", "ingress-mirror"],
  ["rule", "mirror-ports"],
])("reads the optional switch %s property %s by ID", async (scope, value_name) => {
  const menu = `/interface/ethernet/switch/${scope}`;
  command.mockResolvedValueOnce("value=no");
  const result = await run("read_routeros_table", { menu, id: "*A", value_name });
  expect(JSON.parse(z.string().parse(result)).values).toEqual({ [value_name]: "no" });
  expect(command.mock.calls[0]?.[0]).toContain(
    `switch ${scope} get number=*A value-name=${value_name}`,
  );
});

test("projects effective CRS port values alongside their overrides", async () => {
  const menu = "/interface/ethernet/switch/port";
  const fields = [
    "ingress-customer-tpid",
    "ingress-customer-tpid-override",
    "learn",
    "priority-to-queue",
  ];
  const row = {
    ".id": "*2",
    "ingress-customer-tpid": 33024,
    "ingress-customer-tpid-override": false,
    learn: true,
  };
  command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [row] }));
  const result = await run("read_routeros_table", { menu, fields });
  expect(JSON.parse(z.string().parse(result)).rows[0]).toMatchObject(row);
  expect(command.mock.calls[0]?.[0]).toContain(`proplist=${fields.join(",")}`);
  const edit = bindings(`${menu}/set`, []).find((b) => b.tool === "update_switch_port");
  expect(edit?.fields).toContain("ingress-customer-tpid-override");
  expect(edit?.fields).not.toContain("ingress-customer-tpid");
});

test("public read discovery covers every table and singleton without connecting", async () => {
  for (const [menus, tool] of [
    [tableQueryFields, "read_routeros_table"],
    [settingsQueryFields, "read_routeros_settings"],
  ] as const) {
    for (const [menu, projection] of Object.entries(menus)) {
      for (const operation of ["print", "get"]) {
        const result = JSON.parse(
          z.string().parse(await run("describe_routeros_fields", { menu, operation })),
        );
        if (menu === "/interface/ethernet/switch" && tool === "read_routeros_settings") {
          expect(result.read.crs).toEqual({ tool, fields: projection.split(",") });
          continue;
        }
        if (menu === "/system/health" && tool === "read_routeros_settings") {
          expect(result.read.x86).toEqual({ tool, fields: projection.split(",") });
          continue;
        }
        expect(result.read.tool).toBe(tool);
        expect(result.read.fixed_arguments).toEqual({ menu });
        const expected = lookupColumns(menu, projection);
        if (operation === "get") expected.push(...(statusOnlyFlags[menu] ?? []));
        expect(result.fields.map((f: { name: string }) => f.name)).toEqual(expected);
      }
    }
  }
  expect(command).not.toHaveBeenCalled();
});

test("read field discovery preserves CLI spelling and never exposes other device suggestions", async () => {
  const menu = "/iot/mqtt/brokers",
    field = "Will message enabled";
  const describe = (args: Record<string, unknown>) =>
    run("describe_routeros_fields", { menu, operation: "print", live: true, ...args });
  expect(await describe({ field: "password" })).toContain("outside");
  expect(await describe({ menu: "/certificate", field: "private-key" })).toContain("outside");
  expect(await describe({ menu: "/dude/settings", operation: "get" })).toContain("get_all");
  expect(command).not.toHaveBeenCalled();
  const suggestions = (...values: string[]) =>
    JSON.stringify(values.map((completion) => ({ type: "completion", completion })));
  command.mockResolvedValueOnce(suggestions(`"${field}"`, '"password"', "unrelated"));
  const print = JSON.parse(z.string().parse(await describe({ field })));
  expect(print.fields).toEqual([{ name: field, input_key: "fields", advertised: true }]);
  expect(command.mock.calls[0]?.[0]).toContain(
    '/console inspect request=completion input="/iot mqtt brokers print proplist="',
  );
  command.mockResolvedValueOnce(suggestions("time", "time-zone-name"));
  const clock = JSON.parse(
    z.string().parse(await describe({ menu: "/system/clock", field: "date" })),
  );
  expect(clock.fields[0].advertised).toBe(false);
  expect(clock.completion).toBe("get value-name");
  expect(command.mock.calls[1]?.[0]).toContain('input="/system clock get value-name="');
  command.mockResolvedValueOnce(suggestions("name", "private-key", "passphrase"));
  const flag = JSON.parse(
    z
      .string()
      .parse(await describe({ menu: "/certificate", operation: "get", field: "private-key" })),
  );
  expect(flag.fields).toEqual([
    {
      name: "private-key",
      input_key: "value_name",
      status_only: true,
      advertised: true,
      type: "boolean",
    },
  ]);
  command.mockResolvedValueOnce(suggestions("password"));
  expect(await describe({})).toContain("No public");
  command.mockRejectedValueOnce(new Error("untrusted response"));
  expect(await describe({})).toContain("live=false");
  expect(command).toHaveBeenCalledTimes(5);
  for (const [cmd] of command.mock.calls)
    expect(cmd).toContain("/console inspect request=completion");
});

test("IoT queries select measurements, configuration and counters without packet data or keys", async () => {
  const name = "read_routeros_table";
  const menu = "/iot/bluetooth/peripheral-devices";
  const sample = { ".id": "*1", rssi: -38, "mtik-battery": 0, "mtik-encrypted": false };
  command.mockResolvedValueOnce(
    JSON.stringify({
      total: 1,
      rows: [{ ...sample, "last-data": "private", "mtik-key": "secret" }],
    }),
  );
  const reply = await run(name, {
    menu,
    fields: ["rssi", "mtik-battery", "mtik-encrypted"],
    where: "rssi > -40",
  });
  expect(JSON.parse(z.string().parse(reply)).rows).toEqual([sample]);
  expect(command.mock.calls[0]?.[0]).toContain('rssi>"-40"');
  expect(command.mock.calls[0]?.[0]).not.toMatch(/last-data|mtik-key/);
  for (const [path, field, hidden] of [
    [menu, "mtik-temperature", "mtik-key"],
    [menu, "eddy-battery-voltage", "last-data"],
    ["/iot/bluetooth/scanners/advertisements", "phy-secondary", "data"],
    ["/iot/bluetooth/connections/async-data", "uuid", "data-hex"],
    ["/iot/lora/servers", "joineui", "key"],
    ["/iot/lora/traffic", "snrmin", "data"],
    ["/iot/mqtt/brokers", "parallel-scripts-limit", "will-message"],
    ["/iot/wiliot/bluetooth-traffic", "rssi", "payload"],
  ] as const) {
    expect(lookupSelection(`${path}/get number=*1 value-name=${field}`)).toEqual({
      tool: name,
      args: { menu: path, id: "*1", value_name: field },
    });
    expect(await run(name, { menu: path, id: "*1", value_name: hidden })).toMatch(/^Error:/);
    expect(await run(name, { menu: path, fields: [hidden] })).toMatch(/^Error:/);
  }
  expect(command).toHaveBeenCalledTimes(1);
});

test("7.17.2 keeps supported IoT columns and rejects unavailable reads and edits", async () => {
  version.minor = 17;
  version.patch = 2;
  const name = "read_routeros_table";
  for (const [menu, field] of [
    ["/iot/bluetooth/scanners", "phy"],
    ["/iot/bluetooth/advertisers", "legacy"],
    ["/iot/lora/joineui", "type"],
    ["/iot/lora/netid", "type"],
    ["/iot/mqtt/brokers", "will-qos"],
  ] as const) {
    expect(await run(name, { menu, fields: [field] })).toContain("7.17.2");
    expect(await run(name, { menu, id: "*1", value_name: field })).toContain("7.17.2");
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*1",
        confirm_target: `${menu} *1`,
        properties: { [field]: "1" },
      }),
    ).toContain("7.17.2");
  }
  const menu = "/iot/lora/netid";
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { name: "test", netids: "000013-000015", type: "whitelist" },
    }),
  ).toContain("7.17.2");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce('{"total":1,"rows":[{".id":"*1","name":"lab"}]}');
  expect(await run(name, { menu })).toContain("lab");
  expect(command.mock.calls[0]?.[0]).not.toContain("name,type");
  command.mockResolvedValueOnce('{"total":1,"rows":[{".id":"*1","netids":["000013-000015"]}]}');
  expect(await run(name, { menu, id: "*1", get_all: true })).toContain("000013-000015");
  expect(command.mock.calls[1]?.[0]).not.toContain('"type"');
});

test("LoRa ranges reject reversed 64-bit endpoints, invalid widths and missing filter state", async () => {
  const menu = "/iot/lora/joineui";
  const edit = (joineuis: string) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { joineuis },
    });
  for (const ranges of [
    "0-1",
    "ffffffffffffffff-fffffffffffffffe",
    "1234567890abcdef-g123456789abcdef",
  ])
    expect(await edit(ranges)).toContain("hexadecimal");
  expect(
    await run("reset_routeros_properties", { menu, id: "*A", properties: { name: "lab" } }),
  ).toContain("joineuis");
  expect(command).not.toHaveBeenCalled();
  const ranges = "fffffffffffffffe-ffffffffffffffff,0000000000000001-0000000000000002";
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(`found\nv=${ranges.replace(",", ";")}`);
  expect(await edit(ranges)).toContain("verified");
  command.mockResolvedValueOnce(
    "self reset cmd\nchild numbers arg\nchild type arg\nchild joineuis arg\nchild name arg",
  );
  expect(
    await run("reset_routeros_properties", {
      menu,
      id: "*A",
      properties: { name: "lab", joineuis: ranges },
    }),
  ).toContain("Specify type");
});

test("LEDs check hardware names, color limits and version support before writes", async () => {
  const menu = "/system/leds";
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  expect(await edit({ color: "0x1000000" })).toContain("color");
  expect(await edit({ leds: "led1,led1" })).toContain("distinct");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce('[{"type":"completion","completion":"led10"}]');
  expect(await edit({ leds: "led1" })).toContain("advertised");
  expect(command).toHaveBeenCalledTimes(1);
  Object.assign(version, { raw: "7.26rc4" });
  try {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
    expect(await edit({ color: "none" })).toContain("accepted");
    expect(command.mock.calls[2]?.[0]).toContain("color=0");
  } finally {
    Reflect.deleteProperty(version, "raw");
  }
  version.minor = 17;
  version.patch = 2;
  expect(await edit({ color: "red" })).toContain("7.17.2");
});

test("7.17.2 MQTT copies and resets verify the old argument list and retain password guards", async () => {
  version.minor = 17;
  version.patch = 2;
  const base = { name: "lab", address: "127.0.0.1" };
  const copy = { ...base, auto_connect: false, copy_from: "*1", client_id: "new" };
  const add = "add_iot_mqtt_broker";
  for (const extra of [
    { will_retain: false },
    { will_qos: 0 },
    { will_message: "" },
    { will_topic: "state" },
  ])
    expect(await run(add, { ...copy, ...extra })).toContain("7.17.2");
  expect(command).not.toHaveBeenCalled();
  const inspect = "self add cmd\nchild copy-from arg\nchild password arg\nchild username arg";
  command.mockResolvedValueOnce(`${inspect}\nchild will-topic arg`);
  expect(await run(add, copy)).toContain("Cannot verify");
  command.mockClear().mockResolvedValueOnce(inspect);
  for (const value of ["0", "1", "0", "*F", "*F", "1", "1"]) command.mockResolvedValueOnce(value);
  expect(await run(add, copy)).toContain("verified *F");
  const write = command.mock.calls[4]?.[0];
  expect(write).toContain('username="" password="" copy-from=*1');
  expect(write).not.toContain("will-");
  const properties = { ...base, port: 1883, "auto-connect": false, ssl: true, certificate: "none" };
  const reset = () =>
    run("reset_routeros_properties", { menu: "/iot/mqtt/brokers", id: "*1", properties });
  const reply = [
    "self reset cmd",
    ...["numbers", "password", ...Object.keys(properties)].map((key) => `child ${key} arg`),
  ].join("\n");
  command.mockClear().mockResolvedValueOnce(`${reply}\nchild will-message arg`);
  expect(await reset()).toContain("Cannot verify");
  command.mockResolvedValueOnce(reply).mockResolvedValueOnce(`${"a".repeat(128)}\ntrue`);
  const plan = JSON.parse(z.string().parse(await reset()));
  expect(plan.command).toContain("!password");
  expect(plan.command).not.toContain("will-");
});

test("public queries preserve dedicated prints and expose only approved fields", async () => {
  for (const [queries, print, tool] of [
    [tableQueryFields, inventoryFields, "read_routeros_table"],
    [settingsQueryFields, settingsFields, "read_routeros_settings"],
  ] as const) {
    for (const [menu, projection] of Object.entries(queries)) {
      const defaults = (print as Readonly<Record<string, string>>)[menu]?.split(",") ?? [];
      const fields = projection.split(",");
      for (const field of fields)
        expect(field, menu).toMatch(
          /^(?:[a-z0-9.-]+|AH|ESP|HTTPS|DHCP|downloading\/extracting|download\/extract failed|Will message enabled|(?:(?:basic|supported)-)?rates-a\/g)$/,
        );
      expect(new Set(fields).size, menu).toBe(fields.length);
      expect(fields, menu).toEqual(expect.arrayContaining(defaults));
      const metadata = [
        "tcp-syncookies",
        "parallel-scripts-limit",
        "lldp-port-description",
        "lldp-system-description",
        "l2tpv3-cookie-length",
        "password-authentication",
        "minimum-password-length",
        "http-cookie-lifetime",
        "add-mac-cookie",
        "mac-cookie-timeout",
        "cookie-length",
      ];
      expect(
        fields
          .filter(
            (k) =>
              !defaults.includes(k) &&
              !metadata.includes(k) &&
              // A running job references its saved script by name. Inline jobs omit this column.
              !(menu === "/system/script/job" && k === "script") &&
              !(menu === "/routing/pimsm/uib-sg" && k === "source"),
          )
          .join(","),
        menu,
      ).not.toMatch(
        /password|passphrase|secret|script|payload|cookie|private-key|token|command|(?:^|,)(?:key|identity|message|source|note|data)(?:,|$)/,
      );
      if (Object.hasOwn(print, menu)) continue;
      expect(cliToolForQuery(`${menu}/print`)).not.toBe(tool);
      const selector =
        menu === "/interface/ethernet/switch" && tool === "read_routeros_table"
          ? " number=*AB"
          : "";
      expect(cliToolForQuery(`${menu}/get${selector} value-name=${projection.split(",")[0]}`)).toBe(
        tool,
      );
      expect(bindings(`${menu}/get`, []).some((b) => b.tool === tool)).toBe(true);
      const table = tool === "read_routeros_table";
      if (table) expect(cliToolForQuery(`${menu}/find where`)).toBe(tool);
      command.mockClear();
      expect(await run(tool, { menu })).toContain("Error:");
      expect(command).not.toHaveBeenCalled();
      const id = table ? "*AB" : undefined;
      if (menu === "/routing/bgp/advertisements") {
        expect(await run(tool, { menu, id, value_name: "dst" })).toContain("no selectable row IDs");
        expect(command).not.toHaveBeenCalled();
        continue;
      }
      const key = projection.split(",")[0]!;
      command.mockResolvedValueOnce("value=0\r\n");
      expect(JSON.parse((await run(tool, { menu, id, value_name: key })) as string)).toEqual({
        menu,
        id,
        values: { [key]: "0" },
      });
      expect(command.mock.calls[0]?.[0]).toContain(
        `/${menu.slice(1).replaceAll("/", " ")} get ${table ? "number=*AB " : ""}value-name=${key}${menu === "/system/resource/irq" ? " as-string" : ""}]`,
      );
    }
  }
});

test("app resource projections omit YAML, environment and credentials", async () => {
  const menu = "/app";
  const values = { ".id": "*1", custom: true, "from-app-store": false, "memory-current": 0 };
  const row = { ...values, yaml: "private", secrets: "private", environment: "private" };
  command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [row] }));
  const reply = await run("read_routeros_table", {
    menu,
    fields: ["custom", "from-app-store", "memory-current", "cpu-usage", "swap-current"],
  });
  expect(JSON.parse(z.string().parse(reply)).rows).toEqual([values]);
  expect(command.mock.calls[0]?.[0]).not.toMatch(/yaml|credentials|environment|secrets/);
  version.minor = 25;
  expect(await run("read_routeros_table", { menu, fields: ["check-update-result"] })).toContain(
    "7.26",
  );
  expect(command).toHaveBeenCalledTimes(1);
});

test("the first container read awaits the device version even with an empty capability cache", async () => {
  peek.mockReturnValue(undefined);
  version.minor = 17;
  version.patch = 2;
  command.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("status=extracting");
  expect(await run("get_container", { id: "*A", runtime_fields: true })).toContain(
    "status=extracting",
  );
  const read = command.mock.calls[1]?.[0];
  expect(read).toContain('"status"');
  expect(read).not.toMatch(/"running"|"image-id"|"env"|"cmd"/);
});

test("7.17.2 reads container status and group names without commands or environment contents", async () => {
  version.minor = 17;
  version.patch = 2;
  for (const [menu, field, value, hidden] of [
    ["/container", "status", "extracting", "cmd"],
    ["/container/envs", "name", "fixture", "value"],
    ["/container/mounts", "name", "fixture", "comment"],
  ] as const) {
    const row = { ".id": "*1", [field]: value, [hidden]: "private" };
    command.mockResolvedValue(JSON.stringify({ total: 1, rows: [row] }));
    const result = await run("read_routeros_table", { menu, id: "*1", get_all: true });
    expect(JSON.parse(z.string().parse(result)).values).toEqual({ [field]: value });
    expect(command.mock.calls.at(-1)?.[0]).not.toContain(`"${hidden}"`);
    expect(lookupSelection(`${menu}/get number=*1 value-name=${field}`)).toEqual({
      tool: "read_routeros_table",
      args: { menu, id: "*1", value_name: field },
    });
    expect(await run("read_routeros_table", { menu, fields: [field] })).toContain(value);
    expect(await run("read_routeros_table", { menu, fields: ["disabled"] })).toMatch(/^Error:/);
  }
  command.mockClear();
  await run("list_containers", { flag_filter: "running" });
  expect(command.mock.calls[0]?.[0]).toBe("/container print where status=running");
  await run("list_containers", {
    name_filter: "lab",
    tag_filter: "alpine",
    status_filter: "extracting",
  });
  expect(command.mock.calls[1]?.[0]).toContain(
    'name~"lab" and tag~"alpine" and status~"extracting"',
  );
  expect(await run("list_containers", { flag_filter: "deleting" })).toContain("7.17.2");
  version.minor = 25;
  await run("list_containers", { flag_filter: "download/extract failed" });
  expect(command.mock.calls[2]?.[0]).toContain('where $"download/extract failed"');
  await run("list_containers", { flag_filter: "deleting" });
  expect(command.mock.calls[3]?.[0]).toContain("where deleting=yes");
});

test("7.17.2 reads and verifies the router-wide ram-high limit in bytes", async () => {
  version.minor = 17;
  version.patch = 2;
  const tool = "set_container_config";
  const menu = "/container/config";
  expect(await run(tool, { memory_max: "8M" })).toContain("7.17.2");
  expect(await run(tool, { swap_max: "0" })).toContain("7.17.2");
  expect(command).not.toHaveBeenCalled();
  for (const [input, wire, bytes] of [
    [{ ram_high: "unlimited" }, "0", "0"],
    [{ memory_high: "16M" }, "16M", "16777216"],
    [{ ram_high: "1.5MiB" }, "1572864", "1572864"],
  ] as const) {
    command
      .mockClear()
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("true")
      .mockResolvedValueOnce("");
    expect(await run(tool, input)).toContain("accepted");
    expect(command.mock.calls[0]?.[0]).toBe(`/container config set ram-high=${wire}`);
    expect(command.mock.calls[1]?.[0]).toContain(`[/container config get ram-high]=${bytes}`);
  }
  command.mockResolvedValueOnce('{"ram-high":0,"password":"private"}');
  const result = await run("read_routeros_settings", { menu, get_all: true });
  expect(JSON.parse(z.string().parse(result)).values).toEqual({ "ram-high": 0 });
  command.mockResolvedValueOnce("value=0");
  expect(await run("read_routeros_settings", { menu, value_name: "ram-high" })).toContain(
    "ram-high",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain("get value-name=ram-high");
  expect(
    await run("reset_routeros_properties", { menu, properties: { "memory-high": "16M" } }),
  ).toContain("7.17.2");
});

test("select storage and container metadata without reading credentials or environment values", async () => {
  const cases = [
    [
      "/container",
      [
        "tag",
        "envlists",
        "mountlists",
        "layer-dir",
        "root-dir",
        "hosts",
        "tmpfs",
        "mount",
        "layers",
      ],
      "env-current",
    ],
    ["/container/mounts", ["src", "dst"], "value"],
    [
      "/disk",
      ["mount-point-template", "fs-uuid", "file-path", "nfs-share", "nvme-tcp-nqn"],
      "encryption-key",
    ],
    ["/disk/btrfs/subvolume", ["fullname", "path", "uuid", "received-uuid"], "contents"],
    ["/disk/btrfs/transfer", ["file", "ssh-receive-mount"], "password"],
    ["/ip/smb/shares", ["directory"], "password"],
    ["/file/sync", ["local-path", "remote-path"], "password"],
    ["/container/config", ["layer-dir", "tmpdir"], "password"],
  ] as const;
  for (const [menu, fields, hidden] of cases) {
    const settings = menu === "/container/config";
    const name = settings ? "read_routeros_settings" : "read_routeros_table";
    command.mockClear();
    expect(await run(name, { menu, fields: [hidden] })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    const data = { [fields[0]]: "fixture317", [hidden]: "sentinel317" };
    command.mockResolvedValueOnce(
      JSON.stringify(settings ? data : { total: 1, rows: [{ ".id": "*1", ...data }] }),
    );
    const reply = await run(name, { menu, fields });
    expect(reply).toContain("fixture317");
    expect(reply).not.toContain("sentinel317");
    for (const field of fields) expect(command.mock.calls[0]?.[0]).toContain(`"${field}"`);
    expect(command.mock.calls[0]?.[0]).not.toContain(`"${hidden}"`);
  }
});

test("dedicated unset fields honor the target version before mutation", async () => {
  version.minor = 25;
  const menu = "/interface/wifi";
  const input = { menu, id: "*A", confirm_target: `${menu} *A`, unset: ["datapath.batman-adv"] };
  expect(await run("edit_routeros_item", input)).toContain("7.26");
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  command.mockResolvedValueOnce("accepted");
  expect(await run("edit_routeros_item", input)).toContain("accepted");
  expect(bindings(`${menu}/unset`, [])).toContainEqual(
    expect.objectContaining({ tool: "edit_routeros_item", fields: ["numbers", "value-name"] }),
  );
});

test("private SSH inventory keeps its dedicated print and permits only three metadata fields", async () => {
  const menu = "/user/ssh-keys/private";
  expect(tableQueryFields[menu]).toBe("user,key-type,bits");
  expect(cliToolForQuery(`${menu}/print`)).toBe("inspect_routeros_metadata");
  expect(await run("read_routeros_table", { menu })).toMatch(/^Error:/);
  for (const key of ["info", "key", "private-key", "comment", "passphrase"]) {
    expect(await run("read_routeros_table", { menu, id: "*2", value_name: key })).toMatch(
      /^Error:/,
    );
    expect(
      await run("read_routeros_table", {
        menu,
        ids_only: true,
        filters: [{ field: key, value: "x" }],
      }),
    ).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
});

test("get and find never accept private keys, free text bodies or credential fields", async () => {
  for (const [menu, field] of [
    ["/interface/wireguard", "private-key"],
    ["/interface/wireguard/peers", "preshared-key"],
    ["/container/envs", "value"],
    ["/log", "message"],
    ["/file", "contents"],
    ["/disk", "encryption-key"],
    ["/disk", "nvme-tcp-server-secret"],
    ["/interface/ethernet", "loid-password"],
    ["/interface/ethernet/pon", "registration-id"],
    ["/routing/ospf/interface-template", "auth-key"],
    ["/routing/bgp/connection", "tcp-md5-key"],
    ["/routing/route", "debug.input.raw"],
    ["/routing/ospf/lsa", "body"],
    ["/ip/firewall/filter", "content"],
    ["/interface/wifi", "security.eap-password"],
    ["/caps-man/interface", "security.passphrase"],
    ["/interface/wireless/security-profiles", "static-key-0"],
    ["/interface/macsec", "cak"],
    ["/interface/macsec", "ckn"],
    ["/interface/lte", "pin"],
    ["/interface/vrrp", "on-master"],
    ["/interface/l2tp-ether", "send-cookie"],
    ["/certificate", "pem"],
    ["/ip/dhcp-client", "reconfigure-key"],
    ["/ipv6/dhcp-server/option", "raw-value"],
    ["/container", "env-current"],
    ["/ip/ipsec/installed-sa", "enc-key"],
    ["/system/logging/action", "script"],
    ["/tool/netwatch", "up-script"],
    ["/iot/lora/servers", "key"],
    ["/tool/netwatch", "up-script"],
    ["/zerotier", "identity"],
  ] as const) {
    expect(await run("read_routeros_table", { menu, id: "*A", value_name: field })).toContain(
      "Error:",
    );
    expect(
      await run("read_routeros_table", { menu, ids_only: true, filters: [{ field, value: "x" }] }),
    ).toContain("Error:");
  }
  expect(
    await run("read_routeros_settings", { menu: "/tool/e-mail", value_name: "password" }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
test("device mode and IGMP interfaces accept the documented values selector", async () => {
  command.mockResolvedValueOnce("value=advanced\n").mockResolvedValueOnce("0\n");
  await run("read_routeros_settings", {
    menu: "/system/device-mode",
    value_name: "mode",
    values: "config",
  });
  expect(command.mock.calls[0]?.[0]).toContain("get value-name=mode values=config");
  await run("read_routeros_table", {
    menu: "/routing/igmp-proxy/interface",
    ids_only: true,
    values: "all",
  });
  expect(command.mock.calls[1]?.[0]).toContain("find values=all");
});

test("selected identity, community and service columns omit credentials and history commands", async () => {
  for (const [menu, fields, hidden] of [
    [
      "/ip/ipsec/identity",
      "eap-methods,generate-policy,match-by,mode-config,my-id,notrack-chain,policy-template-group,remote-certificate,remote-id",
      "secret",
    ],
    ["/snmp/community", "denied-oids", "name"],
    ["/radius", "called-id,realm", "secret"],
    ["/caps-man/interface", "configuration,datapath,security", "security.passphrase"],
    ["/system/history", "by,policy", "undo"],
    ["/system/scheduler", "owner,policy", "on-event"],
    ["/system/script/job", "script,policy", "trace"],
    [
      "/dude/ros/neighbor",
      "address4,address6,age,interface-name,ipv6,unpack,uptime,version",
      "software-id",
    ],
    ["/dude/ros/queue", "dst", "password"],
    ["/dude/ros/registration-table", "radio-name", "password"],
    ["/dude/ros/route", "bgp-as-path", "password"],
  ] as const) {
    const selected = fields.split(",");
    expect(printSelection(`${menu}/print proplist=${fields}`)?.args.fields).toEqual(selected);
    const row = Object.fromEntries(selected.map((k) => [k, "entry"]));
    command.mockResolvedValueOnce(
      JSON.stringify({ total: 1, rows: [{ ...row, [hidden]: "private" }] }),
    );
    const input = { menu, fields: selected };
    const raw = await run("read_routeros_table", input);
    expect(JSON.parse(raw as string).rows).toEqual([row]);
    expect(command.mock.calls.at(-1)?.[0]).toContain(`proplist=${fields}`);
    expect(await run("read_routeros_table", { menu, fields: [hidden] })).toContain("Error:");
  }
});
test("job filters compare names exactly but keep saved IDs and native patterns", async () => {
  const menu = "/system/script/job";
  for (const [where, expected] of [
    ['script="Daily Job"', '([:tostr $"script"]="Daily Job")'],
    ['script!="Daily Job"', '([:tostr $"script"]!="Daily Job")'],
    ["script=*A", 'script="*A"'],
    ['script~"^Daily"', 'script~"^Daily"'],
    ['script=""', 'script=""'],
    ["script", "script"],
    [
      "(script=A or script=B) and owner=admin",
      '((([:tostr $"script"]="A") or ([:tostr $"script"]="B")) and owner="admin")',
    ],
  ] as const) {
    command.mockResolvedValueOnce("0");
    expect(await run("read_routeros_table", { menu, where, count_only: true })).toBe("0");
    expect(command.mock.lastCall?.[0]).toBe(
      `/system script job print count-only where ${expected}`,
    );
  }
});
test("activity metadata does not expose event code, command history or execution traces", async () => {
  for (const [menu, field] of [
    ["/system/script/job", "trace"],
    ["/system/script/job", "source"],
    ["/system/scheduler", "on-event"],
    ["/system/history", "trace"],
    ["/system/history", "undo"],
    ["/system/history", "redo"],
  ] as const) {
    for (const options of [
      { id: "*A", value_name: field },
      { where: `${field}=x` },
      { group_by: field, count_only: true },
    ])
      expect(await run("read_routeros_table", { menu, ...options })).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
});
test("basic and advanced wireless prints stay on the legacy menu", async () => {
  for (const print_mode of ["basic", "advanced"]) {
    const args = { menu: "/interface/wireless", print_mode };
    expect(printSelection(`/interface wireless print ${print_mode}`)?.args).toEqual(args);
    command.mockResolvedValueOnce('{"total":0,"rows":[]}');
    expect(await run("read_routeros_table", args)).not.toContain("Error:");
    const query = command.mock.calls.at(-1)?.[0];
    expect(query).toContain(
      `/interface wireless print as-value ${print_mode} proplist=name,disabled,running,mode,ssid`,
    );
    expect(query).not.toMatch(/preshared-key|passphrase/);
    expect(query?.includes("guard-interval")).toBe(print_mode === "advanced");
    expect(await run("read_routeros_table", { ...args, menu: "/interface/wifi" })).toContain(
      "Error:",
    );
  }
});
test("file print keeps the directory and switches for page, order, count and group queries", async () => {
  const menu = "/file",
    tool = "read_routeros_table",
    path = "lab 323/تست";
  const options = `path="${path}" !recursive relative show-hidden`;
  const args = { menu, path, recursive: false, relative: true, show_hidden: true };
  expect(printSelection(`/file print ${options} where name="a.txt"`)).toEqual({
    tool,
    args: { ...args, filters: [{ field: "name", value: "a.txt" }] },
  });
  expect(cliToolForQuery("/file/print path=flash/logs recursive")).toBe(tool);
  expect(printSelection(`/file print show-ids ${options}`)).toEqual({ tool, args });
  for (const name of ["list_files", tool])
    expect(bindings("/file/print", []).find((b) => b.tool === name)?.fields).toEqual(
      expect.arrayContaining(["path", "recursive", "relative", "show-hidden"]),
    );
  for (const extra of [
    { from: ["**Ref", "**Outside"] },
    { order_by: "-name", order_scope: "table" },
  ]) {
    command.mockResolvedValueOnce(
      '{"total":1,"rows":[{".id":"**Ref","name":"a.txt","contents":"private"}]}',
    );
    const result = await run(tool, { ...args, ...extra, fields: ["name"] });
    expect(JSON.parse(result as string).rows).toEqual([{ ".id": "**Ref", name: "a.txt" }]);
    const query = command.mock.calls.at(-1)![0];
    expect(query.split(`/file print as-value ${options}`)).toHaveLength(3);
    expect(query).toContain("proplist=name where .id in $page");
    expect(query).not.toMatch(/from=\$page|\/file find|contents|detail/);
  }
  expect(await run(tool, { ...args, count_only: true })).toBe("1");
  expect(command.mock.calls.at(-1)?.[0]).toBe(`/file print count-only ${options}`);
  command.mockResolvedValueOnce('{"total":0,"groups":[]}');
  await run(tool, { ...args, group_by: "type", count_only: true });
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    `/file print as-value show-ids ${options} group-by=type`,
  );
  command.mockResolvedValueOnce("1\n**Ref");
  expect(JSON.parse((await run(tool, { ...args, ids_only: true })) as string).ids).toEqual([
    "**Ref",
  ]);
  expect(command.mock.calls.at(-1)?.[0]).toContain(`/file print as-value ${options} proplist=name`);
});
test("file listing quotes paths, preserves explicit root and never applies switches to get or unrelated tables", async () => {
  const menu = "/file",
    tool = "read_routeros_table";
  for (const args of [
    { menu: "/interface", relative: false },
    { menu, path: "flash", id: "**Ref", value_name: "name" },
    { menu, show_hidden: true, fields: ["contents"] },
  ]) {
    expect(await run(tool, args)).toContain("Error:");
  }
  for (const q of [
    "/file print relative !relative",
    "/file print !recursive recursive",
    "/file print path=x path=y",
    "/file print recursive=no",
    "/file print path=$var",
    "/interface print path=flash",
  ])
    expect(printSelection(q)).toBeUndefined();
  await expect(run("list_files", { path: "x\n/file print" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  await run("list_files", { path: "", show_hidden: false, recursive: true });
  expect(command.mock.calls[0]?.[0]).toBe('/file print path="" recursive proplist=name,type,size');
  await run("list_files", { path: 'x";:put $x', relative: true, name_filter: "txt" });
  expect(command.mock.calls[1]?.[0]).toBe(
    '/file print path="x\\";:put \\$x" relative proplist=name,type,size where name~"txt"',
  );
  await run(tool, { menu, path: "flash/logs", count_only: true });
  expect(command.mock.calls[2]?.[0]).toBe("/file print count-only path=flash/logs");
});
test("negative file display options never cancel recursive traversal", async () => {
  for (const extra of [
    { relative: false },
    { show_hidden: false },
    { show_hidden: false, relative: false, recursive: true },
  ]) {
    await run("list_files", extra);
    expect(command.mock.calls.at(-1)?.[0]).toBe("/file print recursive proplist=name,type,size");
    await run("read_routeros_table", {
      menu: "/file",
      ...extra,
      path: "disk",
      recursive: true,
      count_only: true,
    });
    expect(command.mock.calls.at(-1)?.[0]).toBe("/file print count-only path=disk recursive");
  }
});
test("relative package columns and filters use full paths only on the router", async () => {
  const tool = "read_routeros_table";
  const args = { menu: "/file", path: "disk/my packages/", relative: true };
  const filters = [
    { field: "name", value: "gps.npk" },
    { field: "package-name", value: "gps" },
  ];
  command.mockResolvedValueOnce(
    '{"total":1,"rows":[{".id":"**Ref","name":"disk/my packages/gps.npk","package-name":"gps"}]}',
  );
  const result = await run(tool, { ...args, filters, fields: ["name", "package-name"] });
  expect(JSON.parse(result as string).rows).toEqual([
    { ".id": "**Ref", name: "gps.npk", "package-name": "gps" },
  ]);
  expect(command.mock.calls[0]?.[0]).toContain(
    'path="disk/my packages/" proplist=name where name="disk/my packages/gps.npk" and package-name="gps"',
  );
  command.mockResolvedValueOnce(
    '{"total":1,"groups":[{"value":"disk/my packages/gps.npk","count":1}]}',
  );
  const grouped = await run(tool, { ...args, filters, group_by: "name", count_only: true });
  expect(JSON.parse(grouped as string).groups[0].value).toBe("gps.npk");
  command.mockResolvedValueOnce('{"total":1,"rows":[{"name":"elsewhere/gps.npk"}]}');
  expect(await run(tool, { ...args, fields: ["name", "package-name"] })).toContain("Error:");
  expect(printSelection("/file print show-ids")?.args.fields).toContain("name");
});
test("legacy file listings reject unsupported options before requesting metadata", async () => {
  version.major = 6;
  try {
    expect(await run("list_files", { show_hidden: false })).toMatchObject({ isError: true });
    expect(
      await run("read_routeros_table", { menu: "/file", path: "/", count_only: true }),
    ).toContain("Error:");
    expect(command).not.toHaveBeenCalled();
  } finally {
    version.major = 7;
  }
});
test("opaque file IDs round-trip through find and get only for /file", async () => {
  const menu = "/file",
    id = "**20guhw5HYh9WJjAljGCQhTI",
    tool = "read_routeros_table";
  command.mockResolvedValueOnce(`1\r\n${id}\r\n`).mockResolvedValueOnce("value=lab.txt\r\n");
  expect(JSON.parse((await run(tool, { menu, ids_only: true })) as string).ids).toEqual([id]);
  expect(JSON.parse((await run(tool, { menu, id, value_name: "name" })) as string).values).toEqual({
    name: "lab.txt",
  });
  expect(command.mock.calls[1]?.[0]).toContain(`/file get number=${id} value-name=name`);
  command.mockClear();
  expect(await run(tool, { menu: "/interface", id, value_name: "name" })).toContain("Error:");
  for (const bad of ["**", "**X;", "**A$B", "**file\n", `**${"x".repeat(513)}`])
    await expect(run(tool, { menu, id: bad, value_name: "name" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(`1\n${id}\n`);
  expect(await run(tool, { menu: "/interface", ids_only: true })).toContain("Error:");
});

test("preserves summaries and resolves explicit field and filter requests", () => {
  expect(cliToolForQuery("/system/resource/get")).toBe("get_system_resources");
  expect(cliToolForQuery("/system/resource/get value-name=cpu-load")).toBe(
    "read_routeros_settings",
  );
  expect(cliToolForQuery("/file find where type=file")).toBe("read_routeros_table");
  expect(cliToolForQuery("/disk/get")).toBe("get_disk");
  for (const menu of ["/disk", "/system/scheduler", "/system/script/environment"]) {
    expect(cliToolForQuery(`${menu}/find`)).toBe("read_routeros_table");
  }
});
test("handles pre-7.26 and CHR-specific get limitations", async () => {
  version.minor = 25;
  for (const [menu, value_name] of [
    ["/tool/e-mail", "tls-version"],
    ["/tr069-client", "vrf"],
  ]) {
    expect(await run("read_routeros_settings", { menu, value_name })).toContain(
      "requires RouterOS 7.26",
    );
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  expect(
    await run("read_routeros_table", {
      menu: "/interface/ethernet",
      id: "*1",
      value_name: "switch",
    }),
  ).toContain("switch hardware");
});

test("grouped where preserves native precedence and scopes the whole expression before pagination", async () => {
  const menu = "/interface/bridge",
    name = "read_routeros_table";
  await run(name, {
    menu,
    where: '(mtu>1450 || disabled) && (name~"^Lab(A|B)")=false',
    count_only: true,
    from: ["*3", "*5"],
  });
  expect(command.mock.calls[0]?.[0]).toBe(
    '/interface bridge print count-only where ((mtu>"1450" or disabled) and (name~"^Lab(A|B)")=false) and .id in {"*3";"*5"}',
  );
  command.mockResolvedValueOnce("1\n*4");
  await run(name, {
    menu,
    where: "!((name=LabA or name=LabB) and !disabled) or .id=*4",
    ids_only: true,
  });
  expect(command.mock.calls[1]?.[0]).toContain(
    'find where (!((name="LabA" or name="LabB") and !disabled) or .id=*4)',
  );
  await run(name, {
    menu,
    where: "name=LabA or name=LabB and disabled",
    count_only: true,
    id: "*4",
  });
  expect(command.mock.calls[2]?.[0]).toContain(
    'where (name="LabA" or name="LabB" and disabled) and .id=*4',
  );
});
test("where uses the same special columns and scoped values as ordinary filters", async () => {
  const count = (menu: string, where: string) =>
    run("read_routeros_table", { menu, where, count_only: true });
  await count("/ip/dhcp-server/lease", "(server=all or server=Lab4) and status=waiting");
  expect(command.mock.calls[0]?.[0]).toContain(
    'where (((!server or server=all) or server="Lab4") and status="waiting")',
  );
  await count("/ip/route", "!(192.0.2.5 in dst-address) and distance<=10");
  expect(command.mock.calls[1]?.[0]).toContain(
    'where (!(("192.0.2.5" in dst-address)) and distance<="10")',
  );
  await count("/interface/bridge", "mtu>1000 and !disabled");
  expect(command.mock.calls[2]?.[0]).toContain('where mtu>"1000" and !disabled');
  await count("/interface/bridge", "(.id=*A or .id=*B)");
  expect(command.mock.calls[3]?.[0]).toContain("where ((.id=*A or .id=*B))");
});
test("malformed or unsupported where expressions never reach the device", async () => {
  const name = "read_routeros_table",
    menu = "/interface/bridge";
  for (const where of [
    "(name=x",
    "name=x)",
    "()",
    "name=x (disabled)",
    "name=x or ()",
    "name=x ||",
    "!(name=x) and",
    "(name=x)=bad",
    "name=x or (comment=secret)",
    "(name=x) or [find]",
    "!(name=$secret)",
    '(name="x";:put 1)',
    "!(name=x)\r\n:put 1",
    "(.id=*A or .id=bad)",
    `${"(".repeat(9)}disabled${")".repeat(9)}`,
    Array.from({ length: 9 }, () => "running").join(" or "),
  ]) {
    expect(await run(name, { menu, where, count_only: true }), where).toMatch(/^Error:/);
  }
  for (const opts of [
    { filters: [{ field: "name", value: "test" }] },
    { filter_logic: "or" },
    { id: "*A", value_name: "name" },
  ]) {
    expect(await run(name, { menu, where: "(running)", ...opts })).toMatch(/^Error:/);
  }
  expect(await run(name, { menu: "/system/script", where: "(name=Test or source~test)" })).toMatch(
    /^Error:/,
  );
  expect(await run(name, { menu: "/ip/ipsec/installed-sa", where: "!(ESP)" })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("inventory applies comparisons before sorting and keeps row selectors outside OR", async () => {
  const menu = "/interface/bridge";
  const args = {
    menu,
    filters: [
      { field: "mtu", operator: "<", value: "950" },
      { field: "mtu", operator: ">", value: "1450" },
    ],
    filter_logic: "or",
  };
  command.mockResolvedValueOnce('{"total":0,"rows":[]}');
  await run("read_routeros_table", {
    ...args,
    order_by: "-mtu",
    order_scope: "table",
    id: "*A",
    limit: 1,
  });
  expect(command.mock.calls[0]?.[0]).toContain(
    'order-by=-mtu where (mtu<"950" or mtu>"1450") and .id=*A',
  );
  await run("read_routeros_table", { ...args, count_only: true, from: ["*A", "*B"] });
  expect(command.mock.calls[1]?.[0]).toBe(
    '/interface bridge print count-only where (mtu<"950" or mtu>"1450") and .id in {"*A";"*B"}',
  );
});
test("inventory compares quoted literals and keeps reserved names inside predicates", async () => {
  const count = (menu: string, field: string, operator: string, value: string) =>
    run("read_routeros_table", { menu, filters: [{ field, operator, value }], count_only: true });
  await count("/container", "file", "!=", "usb1/app.tar");
  expect(command.mock.calls[0]?.[0]).toBe(
    '/container print count-only where (file!="usb1/app.tar")',
  );
  await count("/ip/dhcp-server/lease", "server", "!=", "all");
  expect(command.mock.calls[1]?.[0]).toContain("where !(!server or server=all)");
  await count("/interface/bridge", "name", "~", 'x"; :put $name\n');
  expect(command.mock.calls[2]?.[0]).toBe(
    '/interface bridge print count-only where name~"x\\"; :put \\$name\\n"',
  );
});
test("invalid table predicates fail before a device read", async () => {
  const name = "read_routeros_table",
    menu = "/interface/bridge";
  const bad = (field: string, operator: string, value: string | boolean) =>
    run(name, { menu, filters: [{ field, operator, value }] });
  await expect(bad("name", "=x;:put", "guest")).rejects.toThrow();
  expect(await bad("mtu", ">", false)).toMatch(/^Error:/);
  expect(await bad("name;:put", "~", "x")).toMatch(/^Error:/);
  expect(await run(name, { menu, filter_logic: "or" })).toMatch(/^Error:/);
  expect(
    await run(name, {
      menu: "/ip/ipsec/installed-sa",
      filter_logic: "or",
      filters: [
        { field: "AH", value: true },
        { field: "ESP", value: true },
      ],
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test.each([
  ["/ip/pool", "next-pool"],
  ["/ip/pool/used", "pool"],
  ["/ipv6/pool/used", "pool"],
])("%s compares pool names literally for both equality operators", async (menu, field) => {
  for (const op of ["=", "!="]) {
    command.mockResolvedValueOnce("0");
    await run("read_routeros_table", { menu, count_only: true, where: `${field}${op}Back` });
    expect(command.mock.lastCall?.[0]).toContain(`([:tostr $"${field}"]${op}"Back")`);
  }
});
test("Address read-back quotes host CIDRs and verifies the exact saved ID", async () => {
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*E address=192.0.2.9/24");
  expect(
    await run("update_ip_address", { address_id: "*F", address: "192.0.2.9/24", disabled: false }),
  ).toContain("unconfirmed");
  expect(command.mock.lastCall?.[0]).toContain(
    'where .id=*F and address="192.0.2.9/24" and !disabled',
  );
  command.mockResolvedValueOnce("*a").mockResolvedValueOnce("*A address=2001:db8::1/64");
  const cidr = "2001:0DB8:0:0:0:0:0:1/64";
  expect(await run("get_ipv6_address", { address_id: cidr })).toContain("*A");
  expect(command.mock.calls.at(-2)?.[0]).toBe(
    ':put [/ipv6 address find where address="2001:db8::1/64"]',
  );
  await run("list_ipv6_addresses", { exact_address: cidr });
  expect(command.mock.lastCall?.[0]).toContain('where address="2001:db8::1/64"');
  await run("read_routeros_table", {
    menu: "/ipv6/address",
    where: `address=${cidr}`,
    count_only: true,
  });
  expect(command.mock.lastCall?.[0]).toContain('address="2001:db8::1/64"');
});

test("RouterOS 6 reads address and ND flags by the selected IDs, including limited terse views", async () => {
  version.major = 6;
  try {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*a")
      .mockResolvedValueOnce("*A .id=*A;disabled=true");
    expect(
      await run("add_ip_address", {
        interface: "lab",
        address: "192.0.2.1/24",
        disabled: true,
        allow_overlap: true,
      }),
    ).toContain("success");
    expect(command.mock.lastCall?.[0]).toContain(
      'print detail as-value where .id=*a and ([:tostr $"interface"]="lab") and address="192.0.2.1/24" and disabled',
    );
    for (const [name, menu] of [
      ["list_ip_addresses", "/ip address"],
      ["list_ipv6_addresses", "/ipv6 address"],
      ["list_ipv6_nd", "/ipv6 nd"],
      ["list_ipv6_nd_prefixes", "/ipv6 nd prefix"],
      ["list_ipv6_neighbors", "/ipv6 neighbor"],
    ] as const) {
      await run(name, { show_ids: true, print_mode: "terse", interface_filter: "lab" });
      const read = command.mock.lastCall![0];
      expect(read).toContain(`${menu} find where ([:tostr $"interface"]="lab")`);
      expect(read).toContain("as-value from=[:pick $ids 0 100]");
      expect(read).toContain(`[${menu} get $item]`);
      expect(read).not.toContain("show-ids");
    }
    await run("list_ip_addresses", { print_mode: "value-list" });
    expect(command.mock.lastCall?.[0]).toBe("/ip address print value-list");
    expect(await run("list_ipv6_addresses", { deprecated: false })).toContain("deprecated");
    expect(await run("add_ipv6_nd", { interface: "lab", ra_preference: "low" })).toContain(
      "ra-preference",
    );
  } finally {
    version.major = 7;
  }
});

test.each([6, 7])(
  "RouterOS %i legacy address operations stop before unsupported filters or partial writes",
  async (major) => {
    version.major = major;
    version.minor = 17;
    version.patch = 2;
    try {
      for (const name of ["list_ip_addresses", "list_ipv6_addresses"])
        expect(await run(name, { vrf: "main" })).toContain("vrf");
      for (const args of [{ vrf: "main" }, { dynamic: false }, { disabled: true }])
        expect(await run("list_ipv6_neighbors", args)).toContain("lacks");
      expect(
        await run("read_routeros_table", {
          menu: "/ipv6/neighbor",
          where: "!dynamic",
          count_only: true,
        }),
      ).toMatch(/^Error:/);
      expect(await run("read_routeros_table", { menu: "/ip/address", fields: ["vrf"] })).toContain(
        "lacks",
      );
      expect(
        await run("add_ipv6_address", {
          address: "2001:db8::1/64",
          interface: "lab",
          auto_link_local: false,
        }),
      ).toContain("lacks");
      expect(await run("add_ipv6_nd", { interface: "lab", comment: "ignored" })).toContain(
        "ignores",
      );
      expect(await run("list_ipv6_nd", { advertise_dns: "self" })).toContain("yes or no");
      expect(await run("list_ipv6_nd_prefixes", { dhcp6_pd_preferred: false })).toContain("lacks");
      expect(
        await run("add_ipv6_nd_prefix", {
          interface: "lab",
          prefix: "2001:db8::/64",
          dhcp6_pd_preferred: true,
        }),
      ).toContain("lacks");
      expect(command).not.toHaveBeenCalled();
    } finally {
      version.major = 7;
    }
  },
);

test.each([6, 7])(
  "RouterOS %i legacy DHCPv6 fixed prefixes use static-only and preserve explicit pools",
  async (major) => {
    version.major = major;
    version.minor = 17;
    version.patch = 2;
    const input = { duid: "0x00030001020000000535", iaid: 535, prefix: "2001:db8:535::/64" };
    try {
      for (const prefix_pool of [undefined, "pd"]) {
        command.mockResolvedValueOnce("*a").mockResolvedValueOnce("*A address=2001:db8:535::/64");
        expect(await run("add_ipv6_dhcp_binding", { ...input, prefix_pool })).toContain("success");
        const add = command.mock.calls.at(-2)![0];
        expect(add).toContain(`prefix-pool=${prefix_pool ?? "static-only"}`);
        expect(add.includes("ia-type=pd")).toBe(major === 7);
      }
      if (major === 6) {
        command.mockClear();
        expect(
          await run("add_ipv6_dhcp_binding", { duid: input.duid, iaid: 1, address: "2001:db8::1" }),
        ).toContain("prefix delegation only");
        expect(await run("list_ipv6_dhcp_bindings", { ia_type: "na" })).toContain(
          "prefix delegation only",
        );
        expect(command).not.toHaveBeenCalled();
        await run("list_ipv6_dhcp_bindings", { ia_type: "pd", print_mode: "active" });
        expect(command.mock.lastCall?.[0]).toContain("print active as-value");
        expect(command.mock.lastCall?.[0]).not.toContain("ia-type");
      }
    } finally {
      version.major = 7;
    }
  },
);
test("ND reset requires an explicit interface and state and reports retained lists", async () => {
  const menu = "/ipv6/nd";
  const plan = JSON.parse(
    z.string().parse(await run("describe_routeros_fields", { menu, operation: "reset" })),
  );
  expect(plan.reset.required).toEqual(["interface", "disabled"]);
  expect(JSON.stringify(plan.reset)).toContain("retains omitted lists");
  for (const properties of [{ interface: "all" }, { disabled: true }])
    expect(await run("reset_routeros_properties", { menu, id: "*A", properties })).toContain(
      "Repeat interface",
    );
  expect(command).not.toHaveBeenCalled();
});
test.each([
  ["/ipv6/nd/prefix", "prefix", "2001:db8:5::/64"],
  ["/ipv6/nd/proxy", "address", "2001:db8::1"],
])(
  "%s reset requires an explicit destination and disabled state before preview",
  async (menu, key, value) => {
    const plan = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "reset" })),
    );
    expect(plan.reset.required).toEqual(["interface", key, "disabled"]);
    for (const properties of [
      { interface: "lan", [key]: value },
      { interface: "lan", disabled: false },
      { disabled: true, [key]: value },
    ]) {
      expect(await run("reset_routeros_properties", { menu, id: "*A", properties })).toContain(
        "Repeat interface",
      );
    }
    expect(command).not.toHaveBeenCalled();
  },
);
test("ND settings check the full ignored option set and refuse invalid flags before writing", async () => {
  const menu = "/ipv6/nd/settings",
    key = "router-advertisement-ignored-options";
  const apply = (value: string) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties: { [key]: value } });
  for (const value of ["d", "dns,,mtu", "dns,mt"]) expect(await apply(value)).toContain(key);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("false");
  expect(await apply("mtu, dns")).toContain("unconfirmed");
  expect(command.mock.lastCall?.[0]).toContain('="dns;mtu"');
  command.mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(await apply("")).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toContain(`${key}=""`);
});
test("7.17.2 cannot select an option-only prefix or reset the dynamic ND defaults", async () => {
  version.minor = 17;
  version.patch = 2;
  expect(await run("list_ipv6_nd_prefixes", { exact_prefix: "none" })).toContain("lacks");
  expect(await run("add_ipv6_nd_prefix", { interface: "lan", prefix: "none" })).toContain("lacks");
  expect(
    await run("reset_routeros_properties", { menu: "/ipv6/nd/prefix/default", properties: {} }),
  ).toContain("lacks");
  expect(command).not.toHaveBeenCalled();
});

test("IPv6 pool reset on 7.17.2 requires both allocation fields before preview", async () => {
  version.minor = 17;
  version.patch = 2;
  const menu = "/ipv6/pool";
  const info = JSON.parse(
    z.string().parse(await run("describe_routeros_fields", { menu, operation: "reset" })),
  );
  expect(info.reset.required).toEqual(["name", "prefix", "prefix-length"]);
  for (const properties of [
    { name: "lab" },
    { name: "lab", prefix: "2001:db8::/48" },
    { name: "lab", "prefix-length": 64 },
    { name: "lab", prefix: "::/0", "prefix-length": 56 },
  ]) {
    expect(await run("reset_routeros_properties", { menu, id: "*1", properties })).toMatch(
      /^Error:/,
    );
  }
  expect(command).not.toHaveBeenCalled();
});
test("IPv6 pool inventory compares automatic parent allocation and ordered address lists", async () => {
  version.minor = 26;
  command.mockResolvedValue("0");
  for (const [field, value, expected] of [
    ["prefix", "::/0", '[:tostr $"prefix"]=""'],
    ["address-lists", "blue, red", '[:tostr $"address-lists"]="blue;red"'],
  ] as const) {
    await run("read_routeros_table", {
      menu: "/ipv6/pool",
      count_only: true,
      filters: [{ field, operator: "=", value }],
    });
    expect(command.mock.lastCall?.[0]).toContain(expected);
  }
});

test("RouterOS 6 verifies the actual pool ID and keeps terse and expansion reads bounded", async () => {
  version.major = 6;
  try {
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("*F .id=*F;name=lab");
    expect(await run("create_ip_pool", { name: "lab", ranges: "192.0.2.1" })).toContain("success");
    expect(command.mock.lastCall?.[0]).toContain(
      "/ip pool print detail as-value where .id=*F and name=lab",
    );
    command.mockResolvedValueOnce("*B").mockResolvedValueOnce("*C .id=*C;name=lab");
    expect(await run("update_ipv6_pool", { name: "lab", prefix_length: 64 })).toContain(
      "unverified",
    );
    expect(command.mock.lastCall?.[0]).toContain(
      "/ipv6 pool print detail as-value where .id=*B and name=lab and prefix-length=64",
    );
    for (const print_mode of ["brief", "detail", "terse"]) {
      await run("list_ipv6_pools", { print_mode, show_ids: true, exact_name: "show-ids" });
      const read = command.mock.lastCall![0];
      expect(read).toContain('name="show-ids"');
      expect(read).toContain('($row->".id")');
      if (print_mode === "terse") expect(read).toContain("as-value from=[:pick $ids 0 100]");
    }
    await run("list_ipv6_pools", {});
    expect(command.mock.lastCall?.[0]).toBe("/ipv6 pool print detail");
    await run("list_ip_pools", { include_used: true });
    expect(command.mock.lastCall?.[0]).toContain("print detail as-value from=$id]");
    expect(command.mock.lastCall?.[0]).toContain('[:tostr $"pool"]=[/ip pool get $id name]');
    command.mockResolvedValueOnce("expanded\r\n*F .id=*F;name=lab");
    expect(await run("expand_ip_pool", { name: "lab", additional_ranges: "192.0.2.2" })).toContain(
      "success",
    );
    expect(command.mock.lastCall?.[0]).toContain("print detail as-value from=$ids]");
  } finally {
    version.major = 7;
  }
});

test("7.17.2 checks pool references by the current name of the pinned ID before removal", async () => {
  version.minor = 17;
  version.patch = 2;
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1");
  expect(await run("remove_ip_pool", { name: "lab" })).toContain("other pool");
  for (const [i, key] of ["pool", "address-pool", "next-pool"].entries()) {
    expect(command.mock.calls[i + 1]?.[0]).toContain(
      `([:tostr $"${key}"]=[/ip pool get number=*B value-name=name])`,
    );
  }
  expect(command).toHaveBeenCalledTimes(4);
  await run("read_routeros_table", {
    menu: "/ipv6/pool/used",
    where: "pool!=*B",
    count_only: true,
  });
  expect(command.mock.lastCall?.[0]).toContain(
    '([:tostr $"pool"]!=[/ipv6 pool get number=*B value-name=name])',
  );
});

test.each([6, 7])(
  "RouterOS %i legacy pool queries reject unavailable fields before sending a misleading filter",
  async (major) => {
    version.major = major;
    version.minor = 17;
    version.patch = 2;
    try {
      for (const input of [{ used: 0 }, { available: 0 }, { total: 1 }])
        expect(await run("list_ip_pools", input)).toContain("lacks");
      expect(await run("update_ipv6_pool", { name: "lab", prefix: "::/0" })).toContain("lacks");
      for (const input of [
        { inactive: false },
        { from_pool: "wan" },
        { actual_prefix: "2001:db8::/48" },
      ])
        expect(await run("list_ipv6_pools", input)).toContain("lacks");
      expect(
        await run("update_ipv6_pool", { name: "lab", from_pool: "wan", comment: "x" }),
      ).toContain("lacks");
      expect(
        await run("create_ipv6_pool", { name: "lab", from_pool: "wan", prefix_length: 64 }),
      ).toContain("lacks");
      expect(await run("read_routeros_table", { menu: "/ip/pool", fields: ["used"] })).toContain(
        "lacks",
      );
      expect(
        await run("read_routeros_table", {
          menu: "/ipv6/pool",
          where: "from-pool=wan",
          count_only: true,
        }),
      ).toMatch(/^Error:/);
      expect(command).not.toHaveBeenCalled();
    } finally {
      version.major = 7;
    }
  },
);
test("get resolves a unique match before reading the property by stable ID", async () => {
  const menu = "/ip/address";
  command.mockResolvedValueOnce("1\r\n*2\r\n").mockResolvedValueOnce("value=192.0.2.10/24\r\n");
  const out = await run("read_routeros_table", {
    menu,
    where: 'interface="ether1"',
    value_name: "address",
  });
  expect(JSON.parse(z.string().parse(out))).toEqual({
    menu,
    id: "*2",
    values: { address: "192.0.2.10/24" },
  });
  expect(command.mock.calls[0]?.[0]).toContain(
    '[/ip address find where ([:tostr $"interface"]="ether1")]',
  );
  expect(command.mock.calls[0]?.[0]).toContain("[:pick $ids 0 1]");
  expect(command.mock.calls[1]?.[0]).toContain("[/ip address get number=*2 value-name=address]");
});
test("get preserves grouped conditions and formatting and keeps values on get only", async () => {
  command.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("value=Lab");
  const out = await run("read_routeros_table", {
    menu: "/interface/wifi",
    where: '(.id=*A or name="Lab and B") and !disabled',
    value_name: "name",
    values: "config",
    as_string: true,
  });
  expect(JSON.parse(z.string().parse(out)).values.name).toBe("Lab");
  expect(command.mock.calls[0]?.[0]).toContain(
    'find where ((.id=*A or name="Lab and B") and !disabled)',
  );
  expect(command.mock.calls[1]?.[0]).toContain(
    "get number=*A value-name=name values=config as-string",
  );
});
test("get refuses empty, ambiguous and malformed find replies without reading any property", async () => {
  const args = {
    menu: "/ip/address",
    filters: [{ field: "interface", value: "ether1" }],
    value_name: "address",
  };
  for (const reply of ["0", "2\n*A", "1", "1\n0", "1\n*A\n*B", "1\n*A;:put", ""]) {
    command.mockResolvedValueOnce(reply);
    expect(await run("read_routeros_table", args), reply).toMatch(/^Error:/);
  }
  expect(command).toHaveBeenCalledTimes(7);
  expect(
    command.mock.calls.every(
      ([c]) =>
        c.includes('/ip address find where ([:tostr $"interface"]="ether1")') &&
        !c.includes(" get "),
    ),
  ).toBe(true);
});
test("filtered get rejects conflicting inputs and hidden fields before looking up an ID", async () => {
  const args = { menu: "/system/script", where: "name=Lab", value_name: "owner" };
  for (const extra of [
    { id: "*A" },
    { item_name: "Lab" },
    { fields: ["owner"] },
    { from: ["*A"] },
    { ids_only: true },
    { count_only: true },
    { limit: 1 },
    { offset: 1 },
    { order_by: "name" },
    { where: "source=x" },
    { value_name: "source" },
    { where: undefined, filters: [{ field: "source", value: "x" }] },
    { where: undefined, id: "*A", filters: [{ field: "name", value: "Lab" }] },
  ])
    expect(await run("read_routeros_table", { ...args, ...extra }), JSON.stringify(extra)).toMatch(
      /^Error:/,
    );
  expect(command).not.toHaveBeenCalled();
});
test("named get resolves only the requested public item and returns its stable ID", async () => {
  const menu = "/interface/bridge";
  command.mockResolvedValueOnce("id=*a\r\n").mockResolvedValueOnce("value=1500\r\n");
  const out = await run("read_routeros_table", { menu, item_name: "Lab and C", value_name: "mtu" });
  expect(JSON.parse(z.string().parse(out))).toEqual({ menu, id: "*A", values: { mtu: "1500" } });
  expect(command.mock.calls[0]?.[0]).toContain(':foreach selName in={"Lab and C"}');
  expect(command.mock.calls[0]?.[0]).toContain("[/interface bridge find where name=$selName]");
  expect(command.mock.calls[1]?.[0]).toContain("/interface bridge get number=*A value-name=mtu");
});
test("mixed from resolves names in one read before applying the filter and page", async () => {
  const menu = "/interface/bridge";
  command
    .mockResolvedValueOnce("id=*b\nid=*C\n")
    .mockResolvedValueOnce('{"total":2,"rows":[{".id":"*C","name":"case"}]}');
  await run("read_routeros_table", {
    menu,
    from: ["Case", "*A", "case"],
    fields: ["name"],
    where: "!disabled",
    offset: 1,
    limit: 1,
  });
  expect(command.mock.calls[0]?.[0]).toContain(':foreach selName in={"Case";"case"}');
  expect(command.mock.calls[1]?.[0]).toContain('find where !disabled and .id in {"*B";"*A";"*C"}');
  expect(command.mock.calls[1]?.[0]).toContain(':foreach ref in={"*B";"*A";"*C"}');
  expect(command.mock.calls[1]?.[0]).toContain("[:pick $ids 1 2]");
});
test.each([
  [6, 49, 18],
  [7, 17, 2],
])("RouterOS %i.%i.%i matches from IDs by equality before paging", async (major, minor, patch) => {
  Object.assign(version, { major, minor, patch });
  try {
    command
      .mockResolvedValueOnce("id=*b")
      .mockResolvedValueOnce('{"total":2,"rows":[{".id":"*A","name":"lab"}]}');
    await run("read_routeros_table", {
      menu: "/interface/bridge",
      from: ["Lab", "*a"],
      fields: ["name"],
      where: "!disabled",
      offset: 1,
      limit: 1,
    });
    const cmd = command.mock.calls[1]?.[0];
    expect(cmd).toContain('find where !disabled and (.id="*B" or .id="*A")');
    expect(cmd).toContain(':foreach ref in={"*B";"*A"}');
    expect(cmd).toContain("[:pick $ids 1 2]");
  } finally {
    version.major = 7;
  }
});
test("file names retain case-sensitive handles and member names are escaped", async () => {
  command.mockResolvedValueOnce("id=**AbCd").mockResolvedValueOnce("1");
  await run("read_routeros_table", { menu: "/file", from: ['Dir/A"; :put $x'], count_only: true });
  expect(command.mock.calls[0]?.[0]).toContain('in={"Dir/A\\"; :put \\$x"}');
  expect(command.mock.calls[1]?.[0]).toBe('/file print count-only where .id in {"**AbCd"}');
});
test("missing, ambiguous, aliased or invalid lookup results cannot broaden a selected read", async () => {
  const menu = "/interface/bridge",
    tool = "read_routeros_table";
  for (const answer of [
    "id=",
    "id=*A;*B",
    "id=*1\nid=*2",
    "id=*A",
    "id=**AbCd",
    "id=*C; :put 2",
    "failure: denied",
  ]) {
    command.mockResolvedValueOnce(answer);
    expect(await run(tool, { menu, from: ["LabA", "*a"], count_only: true })).toContain("Error:");
  }
  expect(command).toHaveBeenCalledTimes(7);
  expect(command.mock.calls.every(([cmd]) => cmd.includes("find where name="))).toBe(true);
  command.mockResolvedValueOnce("id=*1;*2");
  expect(
    await run(tool, { menu: "/ip/dns/static", item_name: "multi.invalid", value_name: "name" }),
  ).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(8);
});
test("item names cannot replace private fields, numeric row positions or mixed get selectors", async () => {
  const args = { menu: "/user", item_name: "admin", value_name: "name" };
  for (const extra of [
    { id: "*A" },
    { from: ["admin"] },
    { value_name: "password" },
    { fields: ["name"] },
    { value_name: undefined },
    { menu: "/ip/address", value_name: "address" },
    { where: "!disabled" },
  ])
    expect(await run("read_routeros_table", { ...args, ...extra })).toContain("Error:");
  for (const item_name of ["*A", "1", "1-3", " bad", "x\n", "x\0"])
    await expect(run("read_routeros_table", { ...args, item_name })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("from intersects exact filters before paging and strips extra columns on the device", async () => {
  const menu = "/interface/bridge";
  const args = {
    menu,
    fields: ["name", "disabled"],
    from: ["*b", "*A"],
    filters: [{ field: "disabled", value: "yes" }],
    limit: 1,
  };
  command.mockResolvedValueOnce(
    JSON.stringify({
      total: 2,
      rows: [{ ".id": "*B", name: "zzz", disabled: true, comment: "private" }],
    }),
  );
  const page = JSON.parse((await run("read_routeros_table", args)) as string);
  expect(page.rows).toEqual([{ ".id": "*B", name: "zzz", disabled: true }]);
  expect(page.next).toBe(1);
  const cmd = command.mock.calls[0]![0];
  expect(cmd).toContain('find where disabled=yes and .id in {"*B";"*A"}');
  expect(cmd).toContain(':foreach ref in={"*B";"*A"}');
  expect(cmd).toContain(":if ([:tostr ($matched->$ref)]=$ref)");
  expect(cmd).toContain("[:pick $ids 0 1]");
  expect(cmd).toContain("print as-value proplist=name,disabled from=$page");
  expect(cmd).toContain(':foreach field in={".id";"name";"disabled"}');
  expect(cmd).toContain(":set ($rows->$idx) $selected");
  expect(cmd).not.toContain("comment");
  expect(
    bindings(`${menu}/print`, []).find((x) => x.tool === "read_routeros_table")?.fields,
  ).toContain("from");
});
test("rejects ambiguous from selections and attempts to project private properties", async () => {
  const tool = "read_routeros_table";
  for (const options of [
    { from: ["*A", "*a"] },
    { from: ["*B"], id: "*A" },
    { from: ["*A"], ids_only: true },
    { from: ["*A"], menu: "/log" },
    { from: ["**opaque"] },
    { from: ["*A"], value_name: "name" },
    { fields: ["comment"] },
    { fields: ["name"], config: true },
    { menu: "/interface/wifi", ids_only: true, config: true },
  ])
    expect(await run(tool, { menu: "/interface/bridge", ...options })).toContain("Error:");
  for (const from of [[], ["*A;"], Array.from({ length: 101 }, () => "*1")])
    await expect(run(tool, { menu: "/file", from })).rejects.toThrow();
  expect(
    await run("read_routeros_settings", { menu: "/tool/e-mail", fields: ["password"] }),
  ).toContain("Error:");
  expect(
    await run("read_routeros_settings", {
      menu: "/system/device-mode",
      value_name: "mode",
      config: true,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
test("print config uses a matching find source and typed projections", async () => {
  command
    .mockResolvedValueOnce('{"total":0,"rows":[]}')
    .mockResolvedValueOnce('{"mode":"advanced","unknown":true}');
  const menu = "/interface/wifi";
  await run("read_routeros_table", { menu, config: true, fields: ["name"] });
  const cmd = command.mock.calls[0]![0];
  expect(cmd).toContain("find values=config");
  expect(cmd).toContain("print as-value config proplist=name");
  const settings = await run("read_routeros_settings", {
    menu: "/system/device-mode",
    config: true,
    fields: ["mode"],
  });
  expect(command.mock.calls[1]![0]).toContain("print as-value config");
  expect(JSON.parse(settings as string).values).toEqual({ mode: "advanced" });
});
test.each([
  ["/interface/ethernet", "rx-fcs-error"],
  ["/interface/ethernet/switch", "tx-queue7-packet"],
  ["/interface/ethernet/switch/port", "tx-drop-queue0-byte"],
  ["/disk", "unrecovered-integrity-errors"],
])("requests %s counter %s only when selected", async (menu, key) => {
  const name = "read_routeros_table";
  const args = { menu, print_mode: "stats-detail" };
  command.mockResolvedValue(JSON.stringify({ total: 1, rows: [{ ".id": "*2", [key]: 0 }] }));
  const summary = JSON.parse((await run(name, args)) as string);
  expect(summary.fields).not.toContain(key);
  expect(command.mock.calls[0]?.[0]).not.toContain(key);
  const projected = JSON.parse((await run(name, { ...args, fields: [key] })) as string);
  expect(projected.rows).toEqual([{ ".id": "*2", [key]: 0 }]);
  expect(command.mock.calls[1]?.[0]).toContain(`stats-detail proplist=${key} from=$page`);
  expect(cliToolForQuery(`${menu}/print stats-detail proplist=${key}`)).toBe(name);
});

test.each([
  ["/system/resource/hardware", "overcurrent"],
  ["/interface/bridge/port", "host-moves"],
  ["/ip/dhcp-client", "cmr-address"],
  ["/ipv6/dhcp-server", "dns-none"],
  ["/tool/netwatch", "thr-resolve-time"],
  ["/routing/route", "rpki-aspa"],
  ["/interface/ethernet", "equipment-id"],
  ["/interface/ethernet", "omcc-version"],
  ["/interface/ethernet/switch/port", "egress-rate"],
  ["/interface/ethernet/switch/port-isolation", "current-forwarding-override"],
])("gates %s %s by device version", async (menu, key) => {
  const args = { menu, id: "*2", value_name: key };
  version.minor = 25;
  expect(await run("read_routeros_table", args)).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  command.mockResolvedValueOnce("value=1\r\n");
  expect(JSON.parse((await run("read_routeros_table", args)) as string).values).toEqual({
    [key]: "1",
  });
});

test.each([
  ["/interface/bridge/filter", "802.3-sap"],
  ["/ip/dns/static", "mx-preference"],
  ["/ip/dhcp-server/network", "netmask"],
  ["/ipv6/nd", "ra-interval"],
  ["/ip/ipsec/installed-sa", "enc-key-size"],
  ["/certificate", "invalid-after"],
  ["/container", "healthcheck-interval"],
  ["/system/logging/action", "remote-protocol"],
  ["/user-manager/limitation", "rate-limit-burst-rx"],
  ["/interface/wifi", "security.ft-mobility-domain"],
  ["/caps-man/configuration", "channel.secondary-frequency"],
  ["/interface/macsec", "rx-sc-invalid"],
  ["/interface/pppoe-server/server", "pppoe-over-vlan-range"],
  ["/ip/firewall/filter", "ingress-priority"],
  ["/ipv6/firewall/mangle", "new-hop-limit"],
  ["/routing/bgp/template", "input.limit-process-routes-ipv6"],
  ["/routing/route", "bgp.local-pref"],
  ["/routing/ospf/interface-template", "auth-id"],
  ["/mpls/ldp", "hop-limit"],
  ["/queue/type", "cake-autorate-ingress"],
])("reads %s %s through get and print", async (menu, field) => {
  command
    .mockResolvedValueOnce("value=0\r\n")
    .mockResolvedValueOnce(
      JSON.stringify({ total: 1, rows: [{ ".id": "*2", [field]: 0, "auth-key": "hidden" }] }),
    );
  const name = "read_routeros_table";
  const single = await run(name, { menu, id: "*2", value_name: field });
  expect(JSON.parse(single as string).values).toEqual({ [field]: "0" });
  const page = await run(name, { menu, fields: [field] });
  expect(JSON.parse(page as string).rows).toEqual([{ ".id": "*2", [field]: 0 }]);
  expect(command.mock.calls[1]?.[0]).toContain(`proplist=${field} `);
  expect(cliToolForQuery(`${menu}/print proplist=${field}`)).toBe(name);
});

test.each([
  ["/interface/wifi", "datapath.batman-adv", "name"],
  ["/interface/wifi/configuration", "datapath.batman-adv", "name"],
  ["/interface/wifi/datapath", "batman-adv", "bridge"],
  ["/interface/wifi/network", "datapath.batman-adv", "ssid"],
  ["/interface/lte", "apn-profile", "apn-profiles"],
  ["/ip/ipsec/mode-config", "address6-pool", "address-pool"],
])("omits unsupported default columns on RouterOS 7.25 for %s", async (menu, key, supported) => {
  version.minor = 25;
  const name = "read_routeros_table";
  for (const selector of [{ fields: [key] }, { id: "*2", value_name: key }]) {
    expect(await run(name, { menu, ...selector })).toContain("requires RouterOS 7.26");
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(
    JSON.stringify({ total: 1, rows: [{ ".id": "*2", [supported]: "ok" }] }),
  );
  const result = JSON.parse((await run(name, { menu, order_by: supported })) as string);
  expect(result.fields).toContain(supported);
  expect(result.fields).not.toContain(key);
  expect(command.mock.calls[0]?.[0]).not.toContain(`"${key}"`);
});

test("from on Ethernet only degrades implicit switch fields, never an explicit request", async () => {
  const menu = "/interface/ethernet",
    from = ["*2"];
  command
    .mockResolvedValueOnce('{"total":1,"reduced":true,"rows":[{".id":"*2","name":"ether1"}]}')
    .mockResolvedValueOnce("failure: no switch");
  const result = await run("read_routeros_table", { menu, from });
  expect(JSON.parse(result as string).fields).not.toContain("switch");
  expect(command.mock.calls[0]![0]).toContain("on-error=");
  expect(await run("read_routeros_table", { menu, from, fields: ["switch"] })).toContain("Error:");
  expect(command.mock.calls[1]![0]).not.toContain("on-error=");
});

test("native order-by sorts matching IDs before slicing without overriding from", async () => {
  const menu = "/interface/bridge";
  const args = {
    menu,
    fields: ["name"],
    order_by: "-mtu",
    order_scope: "table",
    limit: 2,
    offset: 1,
  };
  command.mockResolvedValueOnce('{"total":4,"rows":[{"name":"zzz"},{"name":"aaa"}]}');
  const result = JSON.parse((await run("read_routeros_table", args)) as string);
  expect(result.rows.map((r: { name: string }) => r.name)).toEqual(["zzz", "aaa"]);
  expect(result.next).toBe(3);
  const query = command.mock.calls[0]![0];
  expect(query).toContain("print as-value proplist=mtu order-by=-mtu");
  expect(query).toContain("[:pick $ids 1 3]");
  expect(query).toContain("print as-value proplist=name from=$page");
  expect(query).not.toContain("order-by=-mtu from=$page");
  command.mockResolvedValueOnce('{"total":2,"rows":[{"name":"aaa"},{"name":"zzz"}]}');
  const local = JSON.parse(
    (await run("read_routeros_table", { menu, fields: ["name"], order_by: "-name" })) as string,
  );
  expect(local.rows[0].name).toBe("zzz");
});

test("three-key ordering uses every direction and keeps native sort columns out of the result", async () => {
  const menu = "/interface/bridge";
  const args = { menu, order_by: "mtu,-pvid,name" };
  const page = JSON.stringify({
    total: 4,
    rows: [
      { name: "br1", mtu: 1500, pvid: 14 },
      { name: "br3", mtu: 1400, pvid: 11 },
      { name: "br10", mtu: 1400, pvid: 12 },
      { name: "br2", mtu: 1400, pvid: 12 },
    ],
  });
  command.mockResolvedValueOnce(page).mockResolvedValueOnce(page);
  const local = JSON.parse(
    (await run("read_routeros_table", { ...args, fields: ["name", "mtu", "pvid"] })) as string,
  );
  expect(local.rows.map((r: { name: string }) => r.name)).toEqual(["br2", "br10", "br3", "br1"]);
  expect(command.mock.calls[0][0]).not.toContain("order-by=");
  const native = JSON.parse(
    (await run("read_routeros_table", {
      ...args,
      order_scope: "table",
      fields: ["name"],
    })) as string,
  );
  expect(native.rows).toEqual([
    { name: "br1" },
    { name: "br3" },
    { name: "br10" },
    { name: "br2" },
  ]);
  const cmd = command.mock.calls[1][0];
  expect(cmd).toContain("proplist=mtu,pvid,name order-by=mtu,-pvid,name");
  expect(cmd.match(/order-by=/g)).toHaveLength(1);
  expect(cmd).toContain("proplist=name from=$page");
});

test("validates every sort term before reading a table", async () => {
  const menu = "/interface/bridge";
  for (const order_by of [
    "name,mtu,pvid,disabled",
    "name,",
    "name,,mtu",
    "name,-",
    "name,--mtu",
    "name,private-key",
    "name,-comment",
    "mtu,name,comment",
    "name,-mtu;:put",
  ]) {
    expect(printSelection(`${menu}/print order-by=${order_by}`)).toBeUndefined();
    expect(await run("read_routeros_table", { menu, order_scope: "table", order_by })).toContain(
      "Error:",
    );
  }
  expect(
    await run("read_routeros_table", { menu, fields: ["name"], order_by: "name,mtu" }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
test("group-by counts include a group named total without colliding with the total", async () => {
  const args = { menu: "/interface/bridge", group_by: "name", count_only: true };
  command.mockResolvedValueOnce(
    '{"total":2,"groups":[{"value":"aaa","count":2},{"value":"total","count":1}]}',
  );
  const result = JSON.parse((await run("read_routeros_table", args)) as string);
  expect(result).toMatchObject({
    total: 2,
    unit: "groups",
    groups: [
      { value: "aaa", count: 2 },
      { value: "total", count: 1 },
    ],
  });
  const cmd = command.mock.calls[0]![0];
  expect(cmd).toContain("print as-value show-ids group-by=name");
  expect(cmd).not.toContain('"ids"=');
});
test("grouped ID pages validate identifiers and page size", async () => {
  const args = {
    menu: "/interface/bridge",
    group_by: "disabled",
    ids_only: true,
    offset: 1,
    limit: 2,
  };
  const page = (ids: string[]) =>
    JSON.stringify({ total: 4, groups: [{ value: "true", count: 4, ids }] });
  command
    .mockResolvedValueOnce(page(["*A", "*B"]))
    .mockResolvedValueOnce(page(["*B"]))
    .mockResolvedValueOnce(page(["*A", "bad"]));
  const read = async () => run("read_routeros_table", args);
  const result = JSON.parse((await read()) as string);
  expect(result).toMatchObject({
    total: 4,
    next: 3,
    unit: "ids",
    groups: [{ count: 4, ids: ["*A", "*B"] }],
  });
  expect(command.mock.calls[0]![0]).toContain("[:pick $bucket $skip (3 - $cursor)]");
  expect(await read()).toContain("Error:");
  expect(await read()).toContain("Error:");
});
test("status-only flags test membership by ID without reading the underlying field", async () => {
  for (const [menu, flags] of Object.entries(statusOnlyFlags)) {
    for (const value_name of flags) {
      const input = { menu, id: "*A", value_name };
      command.mockClear();
      for (const extra of [
        { as_string: true },
        { as_string_value: true },
        { fields: ["name"] },
        { id: undefined },
      ])
        expect(await run("read_routeros_table", { ...input, ...extra })).toContain("Error:");
      for (const args of [
        { fields: [value_name] },
        { filters: [{ field: value_name, value: true }] },
      ])
        expect(await run("read_routeros_table", { menu, ...args })).toContain("Error:");
      expect(command).not.toHaveBeenCalled();
      for (const value of ["true", "false"]) {
        command.mockResolvedValueOnce(`${value}\r\n`);
        expect(JSON.parse((await run("read_routeros_table", input)) as string)).toEqual({
          menu,
          id: "*A",
          values: { [value_name]: value },
        });
        const query = command.mock.calls.at(-1)![0];
        expect(query).toContain("find where .id=*A]");
        expect(query).toContain(`find where .id=*A and ${value_name}]`);
        expect(query).not.toMatch(/\b(get|print)\b/);
      }
      for (const reply of ["", "unexpected payload"]) {
        command.mockResolvedValueOnce(reply);
        expect(await run("read_routeros_table", input)).toBe("Error: Cannot verify row status.");
      }
    }
  }
});

test.each([
  ["/ip/hotspot", "HTTPS"],
  ["/ip/ipsec/installed-sa", "AH"],
  ["/ip/ipsec/installed-sa", "ESP"],
  ["/ip/hotspot/host", "DHCP"],
  ["/container", "downloading/extracting"],
])("preserves the literal %s flag %s in projections and filters", async (menu, field) => {
  const selection = printSelection(`${menu}/print proplist=${field} where !${field}`)!;
  expect(selection.args).toEqual({ menu, fields: [field], filters: [{ field, value: false }] });
  command.mockResolvedValueOnce('{"total":0,"rows":[]}');
  expect(await run(selection.tool, selection.args)).not.toContain("Error:");
  if (menu === "/ip/ipsec/installed-sa") {
    expect(command.mock.calls[0]![0]).toContain(`(($item->"${field}")!=true)`);
    expect(command.mock.calls[0]![0]).toContain("where .id in $saIds");
  } else if (field === "DHCP" || field === "HTTPS") {
    expect(command.mock.calls[0]![0]).toContain(`where !$"${field}"`);
  } else expect(command.mock.calls[0]![0]).toContain(`where !${field}`);
  command.mockResolvedValueOnce("value=\r\n");
  const result = await run(selection.tool, { menu, id: "*A", value_name: field });
  expect(JSON.parse(result as string).values).toEqual({ [field]: "" });
});

test.each([
  ["/container", "download/extract failed"],
  ["/iot/mqtt/brokers", "Will message enabled"],
])("quoted %s flags use property references in filters", async (menu, field) => {
  const name = "read_routeros_table";
  const head = `${menu}/print proplist="name,${field}"`;
  for (const prefix of ["", "!"]) {
    const where = `${prefix}$"${field}"`;
    const selection = printSelection(`${head} where ${where}`)!;
    expect(selection.args).toEqual({
      menu,
      fields: ["name", field],
      filters: [{ field, value: !prefix }],
    });
    command.mockResolvedValueOnce('{"total":0,"rows":[]}');
    expect(await run(selection.tool, selection.args)).not.toContain("Error:");
    const cmd = command.mock.calls.at(-1)![0];
    expect(cmd).toContain(`where ${where}`);
    expect(cmd).toContain(`proplist="name,${field}"`);
  }
  expect(printSelection(`${head} where "${field}"`)).toBeUndefined();
  expect(printSelection(`${menu}/print proplist="name,${field}`)).toBeUndefined();
  expect(await run(name, { menu, filters: [{ field, value: "false" }] })).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(2);
  command.mockResolvedValueOnce("value=true\r\n");
  const reply = await run(name, { menu, id: "*2", value_name: field });
  expect(JSON.parse(z.string().parse(reply)).values).toEqual({ [field]: "true" });
  expect(command.mock.calls.at(-1)![0]).toContain(`get number=*2 value-name="${field}"`);
});

test.each([
  ["/ip/hotspot/host", "DHCP"],
  ["/ip/hotspot", "HTTPS"],
])("filters %s with a property reference before counting", async (menu, field) => {
  for (const [value, prefix] of [
    [true, ""],
    ["yes", ""],
    ["true", ""],
    ["no", "!"],
    ["false", "!"],
  ] as const) {
    command.mockResolvedValueOnce("1");
    expect(
      await run("read_routeros_table", { menu, count_only: true, filters: [{ field, value }] }),
    ).toBe("1");
    expect(command.mock.calls.at(-1)?.[0]).toContain(`where ${prefix}$"${field}"`);
  }
  expect(
    await run("read_routeros_table", {
      menu,
      count_only: true,
      filters: [{ field, value: "other" }],
    }),
  ).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(5);
});

test("IPsec protocol filters precede slicing in native sort order", async () => {
  const menu = "/ip/ipsec/installed-sa";
  const args = {
    menu,
    fields: ["spi"],
    order_by: "spi",
    order_scope: "table",
    filters: [
      { field: "ESP", value: true },
      { field: "AH", value: "no" },
    ],
  };
  command.mockResolvedValueOnce('{"total":0,"rows":[]}');
  await run("read_routeros_table", args);
  const cmd = command.mock.calls[0]![0];
  expect(cmd).toContain("proplist=spi,AH,ESP order-by=spi]");
  expect(cmd).toContain('(($item->"ESP")=true) && (($item->"AH")!=true)');
  expect(cmd).toContain(":local ids $saIds; :local page [:pick $ids");
  expect(
    await run("read_routeros_table", { ...args, filters: [{ field: "ESP", value: "maybe" }] }),
  ).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});
test("active peer counters select stats even with no explicit mode", async () => {
  command.mockResolvedValueOnce('{"total":0,"rows":[]}');
  await run("read_routeros_table", {
    menu: "/ip/ipsec/active-peers",
    fields: ["id", "spii", "spir", "rx-bytes"],
  });
  expect(command.mock.calls[0]![0]).toContain(
    "print as-value stats proplist=id,spii,spir,rx-bytes",
  );
});

test("rejects newer status fields on older RouterOS", async () => {
  version.minor = 25;
  for (const [menu, value_name] of [
    ["/container", "dynamic"],
    ["/interface/vrrp", "hw-offloaded"],
    ["/cmr/device", "inactive"],
    ["/routing/bgp/evpn/esi", "inactive"],
  ])
    expect(await run("read_routeros_table", { menu, id: "*1", value_name })).toContain("7.26");
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["/interface", "running=true", "running=yes"],
  ["/ip/dhcp-server", "invalid!=false", "invalid!=no"],
  ["/ip/dhcp-server/lease", "dynamic=no", "dynamic=no"],
  ["/ppp/profile", "default=yes", "default=yes"],
  ["/ip/neighbor", "running=no", 'running="no"'],
  ["/interface", "name=yes", 'name="yes"'],
  ["/interface", "disabled~no", 'disabled~"no"'],
])("keeps the RouterOS field type for %s where %s", async (menu, where, expected) => {
  command.mockResolvedValueOnce("1");
  expect(await run("read_routeros_table", { menu, where, count_only: true })).toBe("1");
  expect(command.mock.calls[0]![0]).toContain(`where ${expected}`);
});

test("preserves bare and negated filters without replacing them with equality checks", async () => {
  const menu = "/interface";
  const filters = [
    { field: "running", value: true },
    { field: "dynamic", value: false },
    { field: "disabled", value: "no" },
  ];
  command
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("1\n*A")
    .mockResolvedValueOnce('{"total":0,"rows":[]}');
  for (const options of [{ count_only: true }, { ids_only: true }, { fields: ["name"] }]) {
    const value = await run("read_routeros_table", { menu, filters, ...options });
    expect(value).not.toContain("Error:");
    expect(command.mock.calls.at(-1)![0]).toContain("where running and !dynamic and disabled=no");
  }
  expect(
    await run("read_routeros_table", { menu, filters: [{ field: "running;:put", value: true }] }),
  ).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(3);
});
test("sorting and grouping reject private columns and conflicts before SSH", async () => {
  for (const args of [
    { group_by: "name" },
    { group_by: "private-key", count_only: true },
    { group_by: "name", count_only: true, fields: ["name"] },
    { group_by: "name", count_only: true, ids_only: true },
    { order_by: "-private-key", order_scope: "table" },
    { order_scope: "table" },
    { order_by: "name", count_only: true },
    { order_by: "name;:put", order_scope: "table" },
  ])
    expect(await run("read_routeros_table", { menu: "/interface/wireguard", ...args })).toContain(
      "Error:",
    );
  expect(command).not.toHaveBeenCalled();
});

test("native sorting never repeats order-by on the page fetch", async () => {
  for (const [menu, order_by] of [
    ["/log", "time"],
    ["/system/script/job", "type"],
  ] as const) {
    command.mockResolvedValueOnce('{"total":0,"rows":[]}');
    await run("read_routeros_table", { menu, order_by, order_scope: "table", fields: [order_by] });
    const cmd = command.mock.calls.at(-1)![0];
    expect(cmd.match(/order-by=/g)).toHaveLength(1);
    if (menu === "/log") {
      expect(cmd).toContain("where .id in $page");
      expect(cmd).toContain("($indexed->[:tostr $ref])");
    } else {
      expect(cmd.match(/script job print/g)).toHaveLength(1);
      expect(cmd).toContain(":set rows $page");
    }
  }
});

test.each([
  ["stats", "tx-drop-packet", "tx-drop-queue7-byte"],
  ["usage", "packet-use", "queue3-shared-byte-cap"],
  ["pfc", "pfc-rx", "pfc3-pause-threshold"],
])(
  "QoS %s uses its own defaults and respects explicit queue fields",
  async (print_mode, counter, field) => {
    const menu = "/interface/ethernet/switch/qos/port";
    const path = "/interface ethernet switch qos port print";
    const query = printSelection(`${path} ${print_mode} proplist=name,${field}`)!;
    expect(query).toEqual({
      tool: "read_routeros_table",
      args: { menu, print_mode, fields: ["name", field] },
    });
    const row = { ".id": "*2", name: "ether2", [counter]: 0, [field]: 37 };
    for (const explicit of [false, true]) {
      command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [row] }));
      const args = explicit
        ? query.args
        : { menu, print_mode, filters: [{ field: "name", value: "ether2" }] };
      const result = JSON.parse((await run(query.tool, args)) as string);
      expect(result.rows).toEqual([
        { ".id": "*2", name: "ether2", [explicit ? field : counter]: explicit ? 37 : 0 },
      ]);
      const cmd = command.mock.calls.at(-1)![0];
      expect(cmd).toContain(`${path} as-value ${print_mode} proplist=name,`);
      if (explicit) expect(cmd).toContain(`proplist=name,${field} from=$page`);
      else expect(cmd).toContain('where name="ether2"');
    }
  },
);
test.each([
  ["/openflow", "fast-path", "name,openflow-fast-path-packets,openflow-fast-path-bytes"],
  ["/system/resource/irq", "per-cpu-count", "irq,users,count,per-cpu-count"],
  ["/ip/kid-control/device", "activity", "name,rate-down,rate-up"],
  ["/ip/kid-control/device", "stats", "name,idle-time,rate-down,rate-up,bytes-down,bytes-up"],
  ["/interface/ethernet/switch/rule", "stats", "switch,ports,packets,bytes"],
])(
  "%s print %s preserves zero counters and omits unavailable columns",
  async (menu, print_mode, columns) => {
    const path = menu.replaceAll("/", " ").trim();
    const result = printSelection(`/${path} print ${print_mode}`)!;
    expect(result).toEqual({ tool: "read_routeros_table", args: { menu, print_mode } });
    const values = Object.fromEntries(
      columns
        .split(",")
        .filter((k) => k !== "idle-time")
        .map((k) => [k, 0]),
    );
    command.mockResolvedValueOnce(
      JSON.stringify({ total: 1, rows: [{ ".id": "*1", ...values, comment: "private" }] }),
    );
    const data = JSON.parse((await run(result.tool, result.args)) as string);
    expect(data.rows).toEqual([{ ".id": "*1", ...values }]);
    expect(command.mock.calls.at(-1)![0]).toContain(
      `/${path} print as-value ${print_mode} proplist=${columns} from=$page`,
    );
  },
);
test("Kid Control activity honors explicit fields and stays scoped to devices", async () => {
  const query = "/ip kid-control device print activity static proplist=name,inactive,blocked";
  const result = printSelection(query)!;
  expect(result.args).toEqual({
    menu: "/ip/kid-control/device",
    entry_type: "static",
    print_mode: "activity",
    fields: ["name", "inactive", "blocked"],
  });
  command.mockResolvedValueOnce(
    '{"total":1,"rows":[{".id":"*1","name":"lab","inactive":true,"blocked":false,"rate-down":0}]}',
  );
  expect(JSON.parse((await run(result.tool, result.args)) as string).rows).toEqual([
    { ".id": "*1", name: "lab", inactive: true, blocked: false },
  ]);
  expect(printSelection("/interface print activity")).toBeUndefined();
  expect(await run(result.tool, { menu: "/interface", print_mode: "activity" })).toContain(
    "Error:",
  );
  expect(command).toHaveBeenCalledTimes(1);
});
test.each([
  ["/interface/w60g", "rx-mpdu-crc-ok", "password"],
  ["/dude/ros/interface", "fast-path", "password"],
  ["/ip/ipsec/key/rsa", "key-size", "private-key"],
])("%s exposes metadata only when selected", async (menu, field, secret) => {
  command.mockResolvedValueOnce(
    JSON.stringify({ total: 1, rows: [{ ".id": "*1", [field]: 1, [secret]: "private" }] }),
  );
  const data = JSON.parse((await run("read_routeros_table", { menu, fields: [field] })) as string);
  expect(data.rows).toEqual([{ ".id": "*1", [field]: 1 }]);
  expect(await run("read_routeros_table", { menu, fields: [secret] })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});
test("hardware status filters keep false flags and project only the requested fields", async () => {
  const menu = "/interface/ethernet/switch/qos/profile";
  const fields = ["name", "traffic-class", "hw-offloaded"];
  const filters = [
    { field: "inactive", value: false },
    { field: "hw-offloaded", value: true },
  ];
  expect(
    printSelection(
      "/interface ethernet switch qos profile print proplist=name,traffic-class,hw-offloaded where !inactive and hw-offloaded",
    ),
  ).toEqual({
    tool: "read_routeros_table",
    args: { menu, fields, filters },
  });
  const row = { ".id": "*1", name: "voice", "traffic-class": 3, "hw-offloaded": true };
  command.mockResolvedValueOnce(JSON.stringify({ total: 1, rows: [{ ...row, disabled: false }] }));
  const result = await run("read_routeros_table", { menu, fields, filters });
  expect(JSON.parse(z.string().parse(result)).rows).toEqual([row]);
  const query = command.mock.calls[0][0];
  expect(query).toContain("where !inactive and hw-offloaded");
  expect(query).toContain("proplist=name,traffic-class,hw-offloaded");
  expect(inventoryFields[menu]).not.toContain("hw-offloaded");
  expect(await run("read_routeros_table", { menu, fields: ["running"] })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

test.each([
  ["/interface/ethernet/switch/acl", "new-customer-pcp", "4"],
  ["/interface/ethernet/switch/qos/port", "running", "true"],
  ["/interface/pwr-line", "slave", "false"],
  ["/interface/w60g/station", "disabled", "false"],
  ["/iot/gpio/digital", "disabled", "false"],
  ["/lcd/interface", "default", "true"],
  ["/routing/bfd/authentication", "transmit", "false"],
  ["/system/ptp/port", "inactive", "true"],
] as const)("%s reads the optional %s property by ID", async (menu, value_name, value) => {
  command.mockResolvedValueOnce(`value=${value}\r\n`);
  const result = await run("read_routeros_table", { menu, id: "*2", value_name });
  expect(JSON.parse(z.string().parse(result)).values).toEqual({ [value_name]: value });
  expect(command.mock.calls[0][0]).toContain(
    `/${menu.slice(1).replaceAll("/", " ")} get number=*2 value-name=${value_name}`,
  );
});
test("switch QoS and PWR-LINE expose documented counters and status flags", async () => {
  const menu = "/interface/ethernet/switch/qos/port",
    power = "/interface/pwr-line";
  expect(tableQueryFields[menu].split(",")).toHaveLength(152);
  expect(tableQueryFields[power].split(",")).toHaveLength(143);
  for (const args of [
    { menu, fields: ["queue8-byte-use"] },
    { menu: power, print_mode: "usage" },
    { menu: power, print_mode: "pfc" },
  ])
    expect(await run("read_routeros_table", args)).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("value=42\r\n");
  expect(
    await run("read_routeros_table", { menu: power, id: "*2", value_name: "tx-queue7-byte" }),
  ).toContain("42");
  expect(command.mock.calls[0][0]).toContain(
    "/interface pwr-line get number=*2 value-name=tx-queue7-byte",
  );
});
test("supported print modes reach the matching command and coverage for every menu", async () => {
  let total = 0;
  for (const [menu, modes] of Object.entries(menuPrintModes)) {
    const fields = bindings(`${menu}/print`, []).find(
      (b) => b.tool === "read_routeros_table",
    )?.fields;
    for (const print_mode of modes) {
      total++;
      expect(fields).toContain(print_mode);
      command.mockResolvedValueOnce(print_mode === "oid" ? "0\nend-oid" : '{"total":0,"rows":[]}');
      expect(await run("read_routeros_table", { menu, print_mode })).not.toContain("Error:");
      expect(command.mock.calls.at(-1)?.[0]).toContain(
        print_mode === "oid"
          ? `/${menu.slice(1).replaceAll("/", " ")} print oid show-ids without-paging !comments from=$page`
          : `/${menu.slice(1).replaceAll("/", " ")} print as-value ${print_mode} proplist=`,
      );
    }
  }
  expect(total).toBeGreaterThanOrEqual(96);
});
test("RouterOS 7.17.2 requires a direct read of a disabled static firewall rule by id", async () => {
  version.minor = 17;
  version.patch = 2;
  const read = () => firewallSnapshot(ctx, "/ip firewall filter", "*A");
  const rule = {
    ".id": "*A",
    chain: "lab",
    action: "accept",
    dynamic: false,
    disabled: true,
    invalid: false,
  };
  command.mockResolvedValueOnce(JSON.stringify(rule));
  expect(await read()).toBe(JSON.stringify(rule));
  expect(command.mock.calls[0]?.[0]).toContain("get number=*A");
  for (const override of [
    { dynamic: true },
    { disabled: false },
    { disabled: undefined },
    { ".id": "*B" },
  ]) {
    command.mockResolvedValueOnce(JSON.stringify({ ...rule, ...override }));
    expect(await read()).toBeUndefined();
  }
});

test("firewall reset verifies normalized fields without losing masks, signs or timer precision", () => {
  const saved = {
    invalid: false,
    time: "01:00:00-02:00:00,mon,wed",
    "connection-rate": "!1k-2k",
    "address-list-timeout": "none-dynamic",
    "src-mac-address": "02:AA:00:00:00:01/FF:FF:FF:FF:FF:FF",
    "802.3-sap": "0x42",
    "to-address": "2001:db8::1/128",
    hotspot: ["auth", "local-dst"],
  };
  expect(
    firewallMatches(saved, {
      time: "1h-2h,wed,mon",
      "connection-rate": "!1000-2000",
      "address-list-timeout": "0s",
      "src-mac-address": "02:aa:00:00:00:01/ff:ff:ff:ff:ff:ff",
      "802.3-sap": 66,
      "to-address": "2001:db8::1",
      hotspot: "auth,local-dst",
    }),
  ).toBe(true);
  const mismatches: Record<string, string | number>[] = [
    { time: "1h-2h,wed" },
    { time: "1h-3h,wed,mon" },
    { "connection-rate": "1000-2000" },
    { "connection-rate": "!1000-2001" },
    { "address-list-timeout": "1ms" },
    { "src-mac-address": "02:aa:00:00:00:01/ff:ff:ff:ff:ff:00" },
    { "802.3-sap": 67 },
    { "to-address": "2001:db8::1/64" },
    { hotspot: "auth" },
  ];
  for (const fields of mismatches) expect(firewallMatches(saved, fields)).toBe(false);
});

test("IPv4 and IPv6 firewall expiry accepts native limits and rejects silent truncation", () => {
  for (const prefix of ["create", "update"])
    for (const family of ["", "ipv6_"])
      for (const table of ["filter", "mangle", "nat", "raw"]) {
        const field = tools.get(`${prefix}_${family}${table}_rule`)!.inputSchema!
          .address_list_timeout as z.ZodType;
        for (const value of ["none-static", "none-dynamic", "0s", "1h", "21474836s"])
          expect(field.safeParse(value).success).toBe(true);
        for (const value of ["none", "1ms", "1.5s", "21474837s"])
          expect(field.safeParse(value).success).toBe(false);
      }
});

test("IPv4 NAT validates action-specific options and inherits UDP from the exact source", async () => {
  const input = {
    chain: "srcnat",
    action: "endpoint-independent-nat",
    preview: true,
    randomise_ports: true,
  };
  const create = (args: Record<string, unknown>) => run("create_nat_rule", { ...input, ...args });
  expect(await create({ protocol: "tcp" })).toContain("requires protocol=udp");
  expect(await create({ action: "masquerade", randomise_ports: false })).toContain(
    "randomise-ports requires",
  );
  expect(
    await create({ action: "src-nat", randomise_ports: undefined, same_not_by_dst: true }),
  ).toContain("requires action=same");
  for (const chain of ["srcnat", "dstnat"])
    expect(await create({ chain, protocol: "udp" })).toContain("randomise-ports=yes");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("udp");
  expect(await create({ copy_from: "*A" })).toContain("copy-from=*A");
  expect(command.mock.calls[0]?.[0]).toContain("get number=*A value-name=protocol");
});

test("IPv4 NAT checks the current rule before a partial endpoint-independent edit", async () => {
  const update = (args: Record<string, unknown>) =>
    run("update_nat_rule", { rule_id: "*A", ...args });
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("endpoint-independent-nat");
  expect(await update({ protocol: "tcp" })).toContain("requires protocol=udp");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("masquerade");
  expect(await update({ randomise_ports: true })).toContain("randomise-ports requires");
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" nat set "))).toBe(false);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("endpoint-independent-nat")
    .mockResolvedValueOnce("udp");
  expect(await update({ randomise_ports: false })).toContain("updated successfully");
  expect(command.mock.calls.at(-2)?.[0]).toContain("nat set *A randomise-ports=no");
});

test("firewall stats preserve zero counters, projected columns and exact scope", async () => {
  const menu = "/ip/firewall/filter";
  command.mockResolvedValueOnce(
    JSON.stringify({ total: 1, rows: [{ ".id": "*1", packets: 0, bytes: 0, comment: "private" }] }),
  );
  const result = await run("read_routeros_table", {
    menu,
    print_mode: "stats",
    fields: ["bytes", "packets"],
    filters: [{ field: "chain", value: "forward" }],
  });
  expect(JSON.parse(result as string).rows).toEqual([{ ".id": "*1", packets: 0, bytes: 0 }]);
  expect(command.mock.calls[0]![0]).toContain('find where chain="forward"');
  expect(command.mock.calls[0]![0]).toContain(
    "print as-value stats proplist=bytes,packets from=$page",
  );
  expect(cliToolForQuery("/ip/firewall/filter/print stats")).toBe("get_firewall_rule_counters");
  expect(cliToolForQuery("/interface/print stats")).toBe("get_interface_stats");
  expect(cliToolForQuery("/ip/firewall/filter/print stats proplist=bytes,packets")).toBe(
    "read_routeros_table",
  );
});
test("unsupported or conflicting statistics views fail before I/O", async () => {
  for (const args of [
    { menu: "/file" },
    { print_mode: "status" },
    { ids_only: true },
    { count_only: true },
    { value_name: "name", id: "*A" },
    { config: true },
    { fields: ["password"] },
  ]) {
    expect(
      await run("read_routeros_table", { menu: "/interface", print_mode: "stats", ...args }),
    ).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
});

test("static and dynamic filters apply before counts, order and pagination", async () => {
  const menu = "/ip/firewall/filter",
    name = "read_routeros_table";
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"total":0,"rows":[]}')
    .mockResolvedValueOnce("0");
  expect(await run(name, { menu, entry_type: "static", chain: "forward", count_only: true })).toBe(
    "1",
  );
  expect(command.mock.calls[0]![0]).toBe(
    '/ip firewall filter print count-only where dynamic=no and chain="forward"',
  );
  await run(name, {
    menu,
    entry_type: "dynamic",
    order_by: "-bytes",
    order_scope: "table",
    print_mode: "stats",
    chain: 'e";$x',
  });
  const cmd = command.mock.calls[1]![0];
  expect(cmd).toContain(
    String.raw`print as-value stats proplist=bytes order-by=-bytes where dynamic=yes and chain="e\";\$x"`,
  );
  await run(name, { menu: "/ipv6/firewall/nat", entry_type: "dynamic", count_only: true });
  expect(command.mock.calls[2]![0]).toContain("print count-only where dynamic=yes");
  expect(
    bindings("/ipv6/firewall/filter/print", []).find((b) => b.tool === name)?.fields,
  ).not.toContain("dynamic");
});
test("rejects unsupported print selectors and conflicting selection methods", async () => {
  for (const args of [
    { menu: "/ipv6/firewall/filter", entry_type: "static" },
    { menu: "/ipv6/firewall/nat", entry_type: "all" },
    { menu: "/ipv6/firewall/nat", chain: "dstnat" },
    { menu: "/ip/kid-control/device", chain: "forward" },
    { menu: "/file", entry_type: "all" },
    { entry_type: "static", filters: [{ field: "dynamic", value: "no" }] },
    { chain: "x", filters: [{ field: "chain", value: "x" }] },
    { chain: "x", id: "*A", value_name: "action" },
    { entry_type: "all", ids_only: true },
  ])
    expect(await run("read_routeros_table", { menu: "/ip/firewall/filter", ...args })).toContain(
      "Error:",
    );
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["/cmr/alert", "cpu-above", "100", "101"],
  ["/cmr/alert", "mem-below", "0", "-1"],
  ["/cmr/wifi", "vlan-id", "none", "4096"],
  ["/cmr/wifi/radio", "configuration.tx-power", "40", "41"],
  ["/interface/bridge/msti", "identifier", "31", "32"],
  ["/interface/bridge/port", "horizon", "none", "4294967296"],
  ["/interface/bridge/port", "path-cost", "1", "0"],
  ["/interface/bridge/port", "internal-path-cost", "200000000", "200000001"],
  ["/interface/bridge/port/mst-override", "identifier", "31", "32"],
  ["/interface/bridge/port/mst-override", "internal-path-cost", "1", "0"],
  ["/interface/macsec/profile", "server-priority", "255", "256"],
  ["/interface/wifi/access-list", "vlan-id", "4095", "0"],
  ["/interface/wifi/configuration", "antenna-gain", "0", "31"],
  ["/interface/wifi/configuration", "interworking.wan-downlink-load", "255", "256"],
  ["/interface/wifi/network", "dtim-period", "1", "0"],
  ["/interface/wifi/network", "max-clients", "1000", "1001"],
  ["/interface/wifi/network/radio", "configuration.antenna-gain", "30", "-1"],
  ["/interface/wifi/security", "ft-mobility-domain", "0xAA11", "aa11"],
  ["/interface/wifi/security/multi-passphrase", "vlan-id", "4095", "4096"],
  ["/interface/wifi/interworking", "wan-measurement-duration", "65535", "65536"],
  ["/ip/dhcp-server", "client-mac-limit", "0", "2147483648"],
  ["/ip/dhcp-server", "client-mac-limit", "unlimited", "-1"],
  ["/interface/wifi/interworking", "wan-uplink", "4294967295", "4294967296"],
  ["/interface/wifi/configuration", "datapath.bridge-cost", "200000000", "0"],
  ["/interface/wifi/network", "datapath.bridge-horizon", "none", "4294967296"],
  ["/interface/wifi/datapath", "bridge-cost", "1", "200000001"],
  ["/interface/wifi/datapath", "vlan-id", "none", "4096"],
  ["/interface/wifi/security", "sae-max-failure-rate", "disabled", "65536"],
  ["/interface/wifi/steering", "transition-request-count", "unlimited", "4294967296"],
  ["/interface/wireless/interworking-profiles", "wan-downlink", "4294967295", "-1"],
  ["/interface/wireless/interworking-profiles", "wan-uplink-load", "0", "256"],
  ["/iot/bluetooth/advertisers", "min-interval", "20ms", "19ms"],
  ["/iot/bluetooth/scanners", "window", "3", "10241"],
  ["/iot/lora", "antenna-gain", "0", "-1"],
  ["/ipv6/dhcp-client", "pool-prefix-length", "32", "31"],
  ["/mpls/interface", "mpls-mtu", "512", "511"],
  ["/interface/eoipv6", "tunnel-id", "4095", "4096"],
  ["/interface/wireless/wds", "mtu", "32", "2291"],
  ["/interface/wireless/nstreme-dual", "l2mtu", "2290", "31"],
  ["/iot/lora/channels", "freq-off", "-400000", "400001"],
  ["/ip/packing", "aggregated-size", "16384", "19"],
  ["/ip/socksify", "connection-timeout", "0", "3001"],
  ["/routing/pimsm/bsr/rp-candidate", "holdtime", "150", "149"],
  ["/system/leds", "modem-signal-threshold", "-51", "-114"],
])(
  "%s preserves valid %s values and refuses out-of-range edits",
  async (menu, key, valid, invalid) => {
    const edit = (v: string) =>
      run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { [key]: v },
      });
    expect(await edit(invalid)).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    const radioLink =
      menu === "/interface/wireless/wds" || menu === "/interface/wireless/nstreme-dual";
    if (menu === "/iot/lora/channels") {
      const row = { ".id": "*A", name: "gateway", type: "MSF" };
      command
        .mockResolvedValueOnce(JSON.stringify(row))
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce(JSON.stringify({ ...row, [key]: Number(valid) }));
    }
    if (radioLink) command.mockResolvedValueOnce("found\nv=1500\nv=1500");
    if (
      menu === "/interface/bridge/port" ||
      menu === "/mpls/interface" ||
      menu.startsWith("/interface/wireless/")
    )
      command
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce(`found\nv=${valid === "none" ? "0" : valid}`);
    expect(await edit(valid)).toContain("Edit accepted");
    expect(command.mock.calls[radioLink ? 2 : 1]?.[0]).toContain(`${key}=${valid}`);
  },
);

test("global limits and Bluetooth timing checks run before device access", async () => {
  for (const [menu, properties] of [
    ["/user/settings", { "minimum-categories": 5 }],
    ["/user/settings", { "minimum-password-length": "4294967296" }],
    ["/routing/settings", { "check-gateway-ping-count": -1 }],
  ] as const)
    expect(
      await run("configure_routeros_settings", { menu, confirm_menu: menu, properties }),
    ).toMatch(/^Error:/);
  for (const [menu, properties] of [
    ["/iot/bluetooth/advertisers", { "min-interval": "40ms", "max-interval": 30 }],
    ["/iot/bluetooth/scanners", { window: 200, interval: "100ms" }],
  ] as const)
    expect(
      await run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties }),
    ).toContain("cannot exceed");
  const menu = "/cmr/alert";
  expect(
    await run("add_routeros_item", { menu, confirm_menu: menu, properties: { "hdd-above": 1.5 } }),
  ).toContain("hdd-above");
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["list_dhcp_clients", "/ip dhcp-client", "custom-source-mac-address"],
  ["list_dhcp_servers", "/ip dhcp-server", "add-dns-entries"],
  ["list_ipv6_dhcp_clients", "/ipv6 dhcp-client", "validate-server-duid"],
  ["list_ipv6_dhcp_servers", "/ipv6 dhcp-server", "ignore-ia-na-bindings"],
  ["list_ipv6_dhcp_relays", "/ipv6 dhcp-relay", "store-relayed-bindings"],
])("%s intersects old RouterOS completions with public fields", async (tool, menu, missing) => {
  version.minor = 17;
  const fields = ["interface", "disabled", "script", "reconfigure-key"].map((completion) => ({
    type: "completion",
    completion,
  }));
  command.mockResolvedValueOnce(JSON.stringify(fields)).mockResolvedValueOnce("*2 X interface=lab");
  expect(await run(tool, {})).toContain("interface=lab");
  expect(command.mock.calls[0]?.[0]).toContain(`input="${menu} print proplist="`);
  const read = command.mock.calls[1]?.[0];
  expect(read).toContain("proplist=disabled,interface");
  expect(read).not.toContain(missing);
  expect(read).not.toMatch(/script|reconfigure-key/);
});

test("LoRa retains the signed antenna gain on 7.17", async () => {
  version.minor = 17;
  const menu = "/iot/lora";
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { "antenna-gain": -128 },
    }),
  ).toContain("Edit accepted");
  expect(command.mock.calls[1]?.[0]).toContain("antenna-gain=-128");
});

test("WDS accepts extended bridge costs only on RouterOS 6", async () => {
  const update = () =>
    run("update_wireless_interface", { name: "wlan1", driver: "wireless", wds_default_cost: 0 });
  expect(await update()).toContain("Error:");
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" set "))).toBe(false);
  version.major = 6;
  try {
    await update();
    expect(command.mock.calls.some(([cmd]) => cmd.includes("wds-default-cost=0"))).toBe(true);
  } finally {
    version.major = 7;
  }
});

test("Legacy radio links reject unreliable flags and invalid peers before writing", async () => {
  const wds = "/interface/wireless/wds";
  const dual = "/interface/wireless/nstreme-dual";
  const add = (menu: string, properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, properties, confirm_menu: menu });
  for (const properties of [
    { "rates-a/g": "11Mbps" },
    { "rates-b": "54Mbps" },
    { "ht-rates": "1,9" },
    { "remote-mac": "01:00:00:00:00:01" },
    { "arp-timeout": "1.5s" },
    { "rx-radio": "a", "tx-radio": "a" },
  ])
    expect(await add(dual, properties)).toMatch(/^Error:/);
  expect(await add(wds, { "wds-address": "bad" })).toMatch(/^Error:/);
  const saved = { ...version };
  try {
    Object.assign(version, { raw: "7.25.3" });
    expect(await add(wds, { "disable-running-check": false })).toContain("Cannot verify");
  } finally {
    Reflect.deleteProperty(version, "raw");
    Object.assign(version, saved);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await add(wds, { "master-interface": "wlan" })).toContain("exact");
  expect(command.mock.calls.map(([line]) => line)).toEqual([
    "/interface wireless print count-only where name=wlan",
  ]);
});

test("A partial wireless size change checks the inherited MTU before writing", async () => {
  const menu = "/interface/wireless/wds";
  command.mockResolvedValueOnce("found\nv=1500\nv=1600");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { l2mtu: 1400 },
    }),
  ).toContain("cannot exceed");
  expect(command.mock.calls.map(([text]) => text)).toEqual([
    expect.stringContaining("find where .id=*A"),
  ]);
});

test("Wireless resets require the channel definition or link identity", async () => {
  for (const [menu, field] of [
    ["/interface/wireless/channels", "frequency"],
    ["/interface/wireless/wds", "wds-address"],
    ["/interface/wireless/nstreme-dual", "remote-mac"],
  ] as const) {
    expect(
      await run("reset_routeros_properties", {
        menu,
        id: "*A",
        properties: { name: "lab", disabled: true },
      }),
    ).toContain(field);
  }
  expect(command.mock.calls.some(([line]) => line.includes(" reset "))).toBe(false);
});

test("Dual radio readback checks actual rates, peer MAC and ARP timeout", async () => {
  const menu = "/interface/wireless/nstreme-dual";
  for (const saved of ["6Mbps;54Mbps", "6Mbps"]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`found\nv=${saved}\nv=02:00:AA:00:00:01\nv=00:00:07`);
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: {
          "rates-a/g": "54Mbps,6Mbps,6Mbps",
          "remote-mac": "02:00:aa:00:00:01",
          "arp-timeout": "7s",
        },
      }),
    ).toContain(saved.includes(";") ? "verified" : "unconfirmed");
  }
});

test("Legacy Interworking prevents WAN status changes and unnamed resets", async () => {
  const menu = "/interface/wireless/interworking-profiles";
  const reset = (properties: Record<string, unknown>) =>
    run("reset_routeros_properties", { menu, id: "*A", properties });
  expect(await reset({})).toContain("name");
  expect(await reset({ name: " " })).toContain("nonempty");
  const saved = { ...version };
  try {
    for (const raw of ["6.49.18", "7.17.2", "7.25.3", "7.26rc4"]) {
      Object.assign(version, { raw });
      for (const field of ["wan-at-capacity", "wan-symmetric"]) {
        const properties = { name: "lab", [field]: true };
        expect(await run("add_routeros_item", { menu, properties, confirm_menu: menu })).toContain(
          "wan-status",
        );
        expect(await reset(properties)).toContain("wan-status");
      }
    }
  } finally {
    Reflect.deleteProperty(version, "raw");
    Object.assign(version, saved);
  }
  expect(command.mock.calls.some(([c]) => / (add|reset|set) /.test(c))).toBe(false);
});

test("Legacy Interworking quotes empty URLs and confirms lists by row ID", async () => {
  const menu = "/interface/wireless/interworking-profiles";
  const edit = () =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: {
        "authentication-types": "online-enrollment",
        "domain-names": "a.example,b.example",
      },
    });
  for (const domains of ["a.example;b.example", "a.example"]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`found\nv=online-enrollment\nv=${domains}`);
    expect(await edit()).toContain(domains.includes(";") ? "verified" : "unconfirmed");
  }
  expect(command.mock.calls[1]?.[0]).toContain('authentication-types=online-enrollment:""');
  expect(command.mock.calls[2]?.[0]).toContain("find where .id=*A");
});

test("Alignment validates reset thresholds against defaults and checks saved MACs", async () => {
  const menu = "/interface/wireless/align";
  expect(
    await run("reset_routeros_properties", { menu, properties: { "audio-min": -10 } }),
  ).toContain("audio-max");
  const configure = (properties: Record<string, unknown>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  expect(await configure({ "audio-min": -10, "audio-max": -11 })).toContain("audio-max");
  expect(await configure({ "audio-monitor": "bad" })).toContain("audio-monitor");
  expect(command.mock.calls.some(([c]) => c.includes(" set "))).toBe(false);
  command.mockResolvedValueOnce("").mockResolvedValueOnce("found\nv=02:00:00:00:00:AA");
  expect(await configure({ "filter-mac": "02:00:00:00:00:aa" })).toContain("verified");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("found\nv=true");
  expect(await configure({ "active-mode": false })).toContain("unconfirmed");
});

test("Interworking checks use the device version for both Wi-Fi entry points", async () => {
  const menu = "/interface/wifi/interworking";
  const edit = () =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { "wan-downlink-load": "256", "wan-measurement-duration": 65536 },
    });
  const update = () =>
    run("update_wireless_interface", {
      name: "wifi1",
      driver: "wifi",
      interworking_wan_uplink_load: 256,
    });
  expect(await edit()).toContain("7.26");
  expect(await update()).toContain("7.26");
  expect(
    await run("reset_routeros_properties", {
      menu: "/interface/wifi",
      id: "*A",
      properties: { name: "lab", disabled: true, "interworking.wan-uplink-load": 256 },
    }),
  ).toContain("7.26");
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" set "))).toBe(false);
  version.minor = 25;
  expect(await edit()).toContain("Edit accepted");
  await update();
  expect(command.mock.calls.some(([cmd]) => cmd.includes("interworking.wan-uplink-load=256"))).toBe(
    true,
  );
});

test("WPA3-PSK-GD needs 7.26 in security profiles, interfaces and generic edits", async () => {
  const menu = "/interface/wifi/security";
  const create = () =>
    run("create_wireless_security_profile", {
      driver: "wifi",
      name: "lab",
      authentication: "wpa3-psk-gd",
      passphrase: "test only",
    });
  version.minor = 25;
  expect(await create()).toContain("7.26");
  expect(
    await run("update_wireless_interface", {
      name: "wifi1",
      driver: "wifi",
      authentication_types: "wpa3-psk,wpa3-psk-gd",
    }),
  ).toContain("7.26");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { "authentication-types": "wpa3-psk-gd" },
    }),
  ).toContain("7.26");
  expect(command.mock.calls.some(([cmd]) => / (?:add|set) /.test(cmd))).toBe(false);
  version.minor = 26;
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await create()).toContain("created");
  expect(command.mock.calls.at(-2)?.[0]).toContain("authentication-types=wpa3-psk-gd");
});

test("CHR rejects hardware radio settings before writing, including explicit false", async () => {
  const menu = "/interface/wifi/radio/settings";
  command.mockResolvedValue("CHR QEMU");
  for (const properties of [{ "external-antenna": false }, { "wifi-band": "5GHz" }])
    expect(
      await run("configure_routeros_settings", { menu, confirm_menu: menu, properties }),
    ).toContain("CHR");
  expect(command).toHaveBeenCalledTimes(2);
  for (const [line] of command.mock.calls)
    expect(line).toBe(":put [/system resource get board-name]");
});

test("Radio overrides are confirmed only against saved values", async () => {
  const menu = "/interface/wifi/radio/settings";
  for (const value of ["5GHz", "2.4GHz"]) {
    command
      .mockResolvedValueOnce("LtAP ax")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`found\nv=${value}`);
    expect(
      await run("configure_routeros_settings", {
        menu,
        confirm_menu: menu,
        properties: { "wifi-band": "5GHz" },
      }),
    ).toContain(value === "5GHz" ? "verified" : "unconfirmed");
  }
});

test("Wi-Fi and CAPsMAN require the complete OpenFlow switch name before editing", async () => {
  for (const menu of [
    "/interface/wifi/datapath",
    "/interface/wifi/network",
    "/interface/wifi/configuration",
    "/caps-man/datapath",
    "/caps-man/configuration",
    "/caps-man/interface",
    "/caps-man/actual-interface-configuration",
  ]) {
    const key = menu.endsWith("datapath") ? "openflow-switch" : "datapath.openflow-switch";
    command.mockResolvedValueOnce("0");
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { [key]: "sw60" },
      }),
      menu,
    ).toContain("exact existing name for openflow-switch");
  }
  expect(
    command.mock.calls.every(([c]) => c === "/openflow print count-only where name=sw60"),
  ).toBe(true);
});

test("An OpenFlow unset on CAPsMAN reads the saved field without console inspect or JSON", async () => {
  const menu = "/caps-man/datapath";
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=sw604");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      unset: ["openflow-switch"],
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain("/caps-man datapath find where .id=*A");
});

test("OpenFlow readback checks the switch on the same datapath without echoing unexpected data", async () => {
  const menu = "/interface/wifi/datapath";
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=different");
  const result = await run("edit_routeros_item", {
    menu,
    id: "*A",
    confirm_target: `${menu} *A`,
    properties: { "openflow-switch": "sw604" },
  });
  expect(result).toContain("unconfirmed");
  expect(result).not.toContain("different");
  expect(command.mock.calls.at(-1)?.[0]).toContain("/interface wifi datapath find where .id=*A]");
});

test("7.25 rejects new Wi-Fi properties before writing through either entry point", async () => {
  version.minor = 25;
  const channel = "/interface/wifi/channel",
    config = "/interface/wifi/configuration",
    radio = "/interface/wifi/radio/settings";
  const iface = { name: "guest", driver: "wifi" };
  for (const [tool, args] of [
    [
      "create_wireless_interface",
      { ...iface, master_interface: "wifi1", channel_width: "1080mhz" },
    ],
    ["update_wireless_interface", { ...iface, datapath_batman_adv: "bat0" }],
    ["update_wireless_interface", { ...iface, unset: ["datapath-batman-adv"] }],
    [
      "add_routeros_item",
      { menu: channel, confirm_menu: channel, properties: { name: "wide", width: "1080mhz" } },
    ],
    [
      "edit_routeros_item",
      {
        menu: config,
        confirm_target: `${config} *A`,
        id: "*A",
        properties: { "channel.width": "1080mhz" },
      },
    ],
    [
      "edit_routeros_item",
      { menu: config, confirm_target: `${config} *A`, id: "*A", unset: ["datapath.batman-adv"] },
    ],
    [
      "configure_routeros_settings",
      { menu: radio, confirm_menu: radio, properties: { "default-country": "latvia" } },
    ],
  ] as const) {
    expect(await run(tool, args), tool).toContain("requires RouterOS 7.26");
  }
  for (const [cmd] of command.mock.calls) expect(cmd).toContain("print count-only");
});

test.each([
  [25, "2160mhz"],
  [26, "1080mhz"],
] as const)("Wi-Fi accepts supported width on 7.%s", async (minor, width) => {
  version.minor = minor;
  const menu = "/interface/wifi/channel";
  command.mockResolvedValueOnce("*F");
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { name: "wide", width },
    }),
  ).toContain("verified");
  expect(command.mock.calls[0]?.[0]).toContain(`width=${width}`);
  await run("update_wireless_interface", { name: "wifi1", driver: "wifi", channel_width: width });
  expect(command.mock.calls.some(([cmd]) => cmd.includes(`channel.width=${width}`))).toBe(true);
});

test("LDP authentication keys are only present in the actual command", async () => {
  const secret = "fixture-sensitive";
  const output = 'tcp-md5-key="fixture-sensitive"';
  command.mockResolvedValueOnce("").mockResolvedValueOnce(output);
  const result = await run("create_mpls_ldp_instance", {
    lsr_id: "192.0.2.1",
    transport_addresses: "192.0.2.1",
    tcp_md5_key: secret,
    loop_detect: false,
    use_explicit_null: true,
  });
  expect(command.mock.calls.map(([text]) => text).join("\n")).toContain(`tcp-md5-key=${secret}`);
  expect(command.mock.calls.map(([text]) => text).join("\n")).toContain("loop-detect=no");
  expect(result).not.toContain(secret);
  expect(redactAuditText(output)).not.toContain(secret);
  expect(JSON.stringify(redact({ tcp_md5_key: secret }))).not.toContain(secret);
});

test.each([
  [
    "create_mpls_ldp_instance",
    { lsr_id: "192.0.2.1", transport_addresses: "192.0.2.1" },
    "/mpls ldp add",
  ],
  ["set_mpls_ldp_key", { id: "*A", confirm: true }, "/mpls ldp set numbers=*A"],
  [
    "manage_ldp_neighbor",
    { action: "add", confirm: true, transport: "192.0.2.2" },
    "/mpls ldp neighbor add",
  ],
  [
    "manage_ldp_neighbor",
    { action: "set", confirm: true, id: "*A" },
    "/mpls ldp neighbor set numbers=*A",
  ],
] as const)("%s guards LDP credentials on %s", async (name, input, prefix) => {
  const args = { ...input, tcp_md5_key: " spaced " };
  version.minor = 25;
  expect(await run(name, args)).toContain("7.26");
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  for (const tcp_md5_key of ["", "a".repeat(81), "م".repeat(41), "x\0y"]) {
    await expect(run(name, { ...input, tcp_md5_key })).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
  command.mockImplementation(async (text) =>
    text.startsWith(":put") ? "*F" : text.includes("count-only") ? "1" : "",
  );
  const result = await run(name, args);
  const write = command.mock.calls.find(([text]) => text.includes(prefix))![0];
  expect(write).toContain('tcp-md5-key=" spaced "');
  expect(result).not.toContain("spaced");
  expect(result).not.toContain("Error:");
  command.mockImplementation(async (text) => {
    if (text.includes(prefix)) throw new Error(text);
    return "1";
  });
  const failure = await run(name, args);
  expect(failure).toMatch(/^Error:/);
  expect(failure).not.toContain("spaced");
});
test.each(["/mpls/ldp", "/mpls/ldp/neighbor"])(
  "clear only disabled static TCP key overrides on %s",
  async (menu) => {
    const neighbor = menu.endsWith("/neighbor");
    const tool = neighbor ? "manage_ldp_neighbor" : "edit_routeros_item";
    const args = neighbor
      ? { id: "*A", action: "set", confirm: true, unset: ["tcp_md5_key"] }
      : { menu, id: "*A", confirm_target: `${menu} *A tcp-md5-key`, unset: ["tcp-md5-key"] };
    version.minor = 25;
    expect(await run(tool, args)).toContain("7.26");
    version.minor = 26;
    if (neighbor) {
      for (const patch of [
        { confirm: false },
        { action: "remove" },
        { tcp_md5_key: "private" },
        { disabled: true },
        { unset: ["send-targeted", "tcp-md5-key"] },
      ])
        expect(await run(tool, { ...args, ...patch })).toMatch(/^Error:/);
    }
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("skipped")
      .mockResolvedValueOnce("false")
      .mockResolvedValueOnce("true");
    expect(await run(tool, args)).toMatch(/^Error:/);
    expect(await run(tool, args)).toContain("Could not verify");
    expect(await run(tool, args)).toContain("Unset verified");
    const script = command.mock.calls[2]![0];
    expect(script).toContain("find where .id=*A and disabled=yes and !dynamic and !tcp-md5-key");
    expect(script).toContain("set numbers=*A !tcp-md5-key;");
  },
);

test("BGP key removal pins a unique disabled connection and checks the name again", async () => {
  const tool = "update_bgp_connection";
  const args = { name: "lab peer", unset: ["tcp_md5_key"] };
  for (const key of ["tcp", "tcp-md5", "tcp_md5_k"])
    expect(await run(tool, { ...args, unset: [key] })).toContain("complete tcp-md5-key");
  for (const patch of [
    { tcp_md5_key: "private" },
    { disabled: true },
    { unset: ["tcp-md5-key", "remote_as"] },
  ])
    expect(await run(tool, { ...args, ...patch })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*1;*2").mockResolvedValueOnce("*A").mockResolvedValueOnce("true");
  expect(await run(tool, args)).toMatch(/^Error:/);
  expect(await run(tool, { ...args, unset: ["tcp-md5-key"] })).toContain("Unset verified");
  expect(command.mock.calls[2]![0]).toContain(
    'find where .id=*A and name="lab peer" and disabled=yes and !dynamic and !tcp-md5-key',
  );
});

test("LDP instance key update requires a stable ID, confirmation and nonempty key", async () => {
  for (const input of [
    { id: "0", confirm: true, tcp_md5_key: "test" },
    { id: "*1", confirm: true, unset: ["tcp-md5-key"] },
  ]) {
    await expect(run("set_mpls_ldp_key", input)).rejects.toThrow();
  }
  expect(
    await run("set_mpls_ldp_key", { id: "*1", confirm: false, tcp_md5_key: "test" }),
  ).toContain("Confirm");
  expect(command).not.toHaveBeenCalled();
});

test("7.26 translates Wi-Fi VLAN zero to none and checks NTP labels without reading key material", async () => {
  command.mockResolvedValueOnce("*F");
  await run("provision_routeros_credential", {
    target: { kind: "wifi", group: "lab", vlan_id: 0 },
    confirm_menu: "/interface/wifi/security/multi-passphrase",
    secret: "test-secret",
  });
  expect(command.mock.calls[0]?.[0]).toContain("vlan-id=none");
  const wifi = "/interface/wifi/security/multi-passphrase";
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
  await run("edit_routeros_item", {
    menu: wifi,
    id: "*A",
    confirm_target: `${wifi} *A`,
    properties: { "vlan-id": "0" },
  });
  expect(command.mock.calls.some(([cmd]) => cmd.includes("set numbers=*A vlan-id=none"))).toBe(
    true,
  );
  const menu = "/system/ntp/key";
  for (const checked of ["true", "false"]) {
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1").mockResolvedValueOnce(checked);
    const out = await run("provision_routeros_credential", {
      target: { kind: "ntp", key_id: 5, comment: "lab" },
      confirm_menu: menu,
      secret: "test-secret",
    });
    expect(out).toContain(checked === "true" ? "Verified" : "Do not repeat");
    expect(command.mock.calls.at(-1)?.[0]).toContain("get number=*F value-name=comment");
    expect(command.mock.calls.at(-1)?.[0]).not.toContain("key-val");
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(checked);
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*F",
        confirm_target: `${menu} *F`,
        properties: { comment: "label" },
      }),
    ).toContain(checked === "true" ? "Edit accepted" : "unconfirmed");
  }
});

test("7.26 logging gates new topics and inverse regex but only CMR can create CMR actions", async () => {
  const menu = "/system/logging/action";
  version.minor = 25;
  for (const topics of ["cmr", "info,!cmrclnt", "usb", "synce"]) {
    expect(await run("add_logging_rule", { topics })).toContain("7.26");
    expect(await run("update_logging_rule", { topics, id: "*1", confirm: true })).toContain("7.26");
  }
  await expect(run("add_logging_action", { target: "cmr", name: "audit" })).rejects.toThrow();
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { target: "cmr" },
    }),
  ).toContain("Error:");
  expect(
    await run("add_logging_rule", { topics: "info", regex: "private", regex_negated: true }),
  ).toContain("7.26");
  expect(command).not.toHaveBeenCalled();
  version.minor = 26;
  await expect(run("add_logging_action", { name: "audit", target: "cmr" })).rejects.toThrow();
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { target: "cmr" },
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
test("explicit logging regex polarity rejects a second negation and detects lost negation", async () => {
  const input = { id: "*5", confirm: true, regex_negated: true };
  expect(await run("update_logging_rule", { ...input, regex: "!ambiguous" })).toContain(
    "leading !",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("update_logging_rule", { ...input, regex: "device warning" })).toContain(
    "unconfirmed",
  );
  expect(command.mock.calls[2][0]).toContain('and regex="!device warning"');
});
test("negation stays inside the quoted regex for escaped values on RouterOS 7.26", async () => {
  const regex = '^message "test" [0-9]+$';
  expect(await run("add_logging_rule", { topics: "cmr", regex_negated: true })).toContain(
    "nonempty",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*2").mockResolvedValueOnce("*2 topics=cmr");
  await run("add_logging_rule", { topics: "cmr", regex, regex_negated: true });
  await run("update_logging_rule", {
    id: "*2",
    confirm: true,
    topics: "info,!usb",
    regex,
    regex_negated: true,
  });
  for (const i of [0, 1, 3, 4])
    expect(command.mock.calls[i]?.[0]).toContain('regex="!^message \\"test\\" [0-9]+\\$"');
});

test.each([
  [
    "add_dot1x_client",
    { interface: "ether3", identity: "lab", eap_methods: "eap-peap", password: "fixture" },
  ],
  ["add_dot1x_server", { interface: "ether5", auth_types: "dot1x" }],
] as const)("stage %s copies only on unused interfaces", async (name, args) => {
  const input = { ...args, copy_from: "*A", disabled: true };
  expect(await run(name, { ...input, disabled: false })).toContain("disabled=true");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F");
  const result = await run(name, input);
  expect(result).toContain("verified *F");
  expect(result).not.toContain("fixture");
  expect(command.mock.calls[1]?.[0]).toContain(`find where interface=${args.interface}`);
  expect(command.mock.calls[2]?.[0]).toContain("disabled=yes copy-from=*A");
  command.mockClear();
  expect(await run(name, input)).toContain("Destination already exists");
  expect(command).toHaveBeenCalledTimes(2);
});

test("802.1X copies require explicit credentials and never return transport secrets", async () => {
  const input = { interface: "ether3", identity: "lab", eap_methods: "eap-peap", disabled: true };
  expect(await run("add_dot1x_client", { ...input, copy_from: "*A" })).toContain("password");
  expect(
    await run("add_dot1x_client", { ...input, copy_from: "*A", eap_methods: "eap-tls" }),
  ).toContain("certificate");
  expect(command).not.toHaveBeenCalled();
  command.mockRejectedValueOnce(new Error("fixture"));
  const result = await run("add_dot1x_client", { ...input, password: "fixture" });
  expect(result).toMatch(/^Error:/);
  expect(result).not.toContain("fixture");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F");
  await run("add_dot1x_client", {
    ...input,
    copy_from: "*A",
    eap_methods: "eap-tls",
    certificate: "client",
  });
  expect(command.mock.calls[3]?.[0]).toContain('password="" copy-from=*A');
});

test("802.1X client rejects check-certificate on 7.25 before a write", async () => {
  version.minor = 25;
  expect(
    await run("add_dot1x_client", {
      interface: "ether2",
      identity: "lab",
      eap_methods: "eap-peap",
      check_certificate: "yes",
    }),
  ).toContain("7.26");
  expect(await run("update_dot1x_client", { client_id: "*A", check_certificate: "yes" })).toContain(
    "7.26",
  );
  expect(command).not.toHaveBeenCalled();
  await run("list_dot1x_servers", { disabled_only: true });
  expect(command.mock.calls[0]?.[0]).toContain("print show-ids where disabled=yes");
});

test.each([
  ["create_ppp_secret", { name: "lab", password: "testphrase", disabled: true }, "name=lab"],
  ["create_ppp_profile", { name: "lab" }, "name=lab"],
  [
    "create_pppoe_client",
    { name: "lab", interface: "ether2", user: "fixture", password: "testphrase", disabled: true },
    "name=lab",
  ],
  [
    "create_pppoe_server",
    { service_name: "lab", interface: "ether2", disabled: true },
    "service-name=lab and interface=ether2",
  ],
] as const)(
  "copy %s by stable ID without overriding inherited defaults",
  async (name, args, selector) => {
    const input = { ...args, copy_from: "*A" };
    await expect(run(name, { ...input, copy_from: "2" })).rejects.toThrow();
    if (name !== "create_ppp_profile")
      expect(await run(name, { ...input, disabled: false })).toContain("disabled=true");
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("*F");
    const result = await run(name, input);
    expect(result).toContain("verified *F");
    expect(result).not.toContain("testphrase");
    expect(command.mock.calls[1]?.[0]).toContain(`find where ${selector}`);
    const write = command.mock.calls[2]?.[0];
    expect(write).toContain("copy-from=*A");
    expect(write).not.toMatch(/ service=|use-peer-dns=|add-default-route=/);
    if (name === "create_ppp_profile") expect(write).toContain('on-up="" on-down=""');
    else expect(write).toContain("disabled=yes");
    command.mockClear();
    expect(await run(name, input)).toContain("Destination already exists");
    expect(command).toHaveBeenCalledTimes(2);
  },
);

test("PPPoE server readback includes the interface even when the service name is shared", async () => {
  await run("create_pppoe_server", { interface: "ether2", service_name: "isp" });
  expect(command.mock.calls[1]?.[0]).toContain('service-name="isp" and interface="ether2"');
});

test("HotSpot profile copies clear login hooks and need a replacement for protected MAC logins", async () => {
  const menu = "/ip/hotspot/profile";
  const user = "/ip/hotspot/user/profile";
  const properties = { name: "lab", "copy-from": "*1" };
  const input = { menu, confirm_menu: menu, properties };
  expect(await run("add_routeros_item", input)).toContain("protected");
  expect(command.mock.calls[0]?.[0]).toContain(":len [");
  expect(await run("add_routeros_item", { ...input, mac_auth_password: "testphrase" })).toContain(
    "mac-as-username",
  );
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  const result = await run("add_routeros_item", {
    ...input,
    properties: { ...properties, "login-by": "mac,https", "mac-auth-mode": "mac-as-username" },
    mac_auth_password: "testphrase",
  });
  expect(result).toContain("verified *F");
  expect(result).not.toContain("testphrase");
  expect(command.mock.calls[1]?.[0]).toContain("mac-auth-password=testphrase");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await run("add_routeros_item", { menu: user, confirm_menu: user, properties })).toContain(
    "verified *F",
  );
  expect(command.mock.calls[1]?.[0]).toContain('on-login="" on-logout=""');
});

test("L2TP copies reject duplicate ranges and send an explicit replacement secret", async () => {
  const input = {
    confirm_menu: "/ppp/l2tp-secret",
    target: { kind: "l2tp", address: "192.0.2.1/32", copy_from: "*1" },
    secret: "testphrase",
  };
  expect(await run("provision_routeros_credential", input)).toContain("address is in use");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*2")
    .mockResolvedValueOnce("1");
  expect(await run("provision_routeros_credential", input)).toContain("record *2");
  expect(command.mock.calls[2]?.[0]).toContain(
    "address=192.0.2.1/32 copy-from=*1 secret=testphrase",
  );
});

test("SNMP trap community uses a stable ID and compares names only on the router", async () => {
  const menu = "/snmp";
  const name = "configure_routeros_settings";
  version.minor = 24; // Earlier versions compare the community name directly on the router.
  const input = { menu, confirm_menu: menu, trap_community_id: "*A" };
  const edit = (extra = {}) => run(name, { ...input, ...extra });
  expect(JSON.parse(z.string().parse(await run(name, { menu })))).toMatchObject({
    credential_inputs: ["trap_community_id"],
  });
  expect(
    JSON.parse(
      z.string().parse(
        await run("describe_routeros_fields", {
          menu,
          operation: "set",
          field: "trap-community",
        }),
      ),
    ),
  ).toMatchObject({ fields: [{ sensitive: true, input_key: "trap_community_id" }] });
  expect(bindings("/snmp/set", [])[0]?.fields).toContain("trap-community");
  for (const bad of [
    { confirm_menu: "wrong" },
    { menu: "/user/settings", confirm_menu: "/user/settings" },
    { properties: { "trap-community": "raw" } },
    { secret: "fixture-secret" },
    { unset: ["trap-community"] },
  ])
    expect(await edit(bad)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit()).toContain("existing stable ID");
  expect(command).toHaveBeenCalledTimes(1);
  for (const failure of ["exception", "echo", "mismatch", "ok"]) {
    command.mockClear().mockResolvedValueOnce("1");
    if (failure === "exception") command.mockRejectedValueOnce(new Error("sensitive-name"));
    else if (failure === "echo") command.mockResolvedValueOnce("sensitive-name");
    else
      command.mockResolvedValueOnce("").mockResolvedValueOnce(failure === "ok" ? "true" : "false");
    const result = await edit({ properties: { "trap-version": "3" } });
    expect(result).not.toContain("sensitive-name");
    expect(result).toContain(failure === "ok" ? "verified" : "unconfirmed");
    const [before, write, after] = command.mock.calls.map(([cmd]) => cmd);
    expect(before).toBe("/snmp community print count-only where .id=*A");
    expect(write).toBe("/snmp set trap-version=3 trap-community=*A");
    if (failure === "ok")
      expect(after).toBe(
        ":put ([/snmp get trap-community]=[/snmp community get number=*A value-name=name])",
      );
  }
});

const snmp = {
  menu: "/snmp",
  trap_community_id: "*A",
  properties: {
    enabled: false,
    contact: "Lab Contact",
    location: "Room 334",
    "engine-id-suffix": "Lab334",
    "src-address": "2001:0db8::11",
    "trap-generators": "start-trap,interfaces,temp-exception",
    "trap-interfaces": "ether2,ether1",
    "trap-target": "192.0.2.1,2001:0db8::1",
    "trap-version": 3,
    vrf: "main",
  },
};
const snmpState = {
  ...snmp.properties,
  "trap-community": "*A",
  "trap-version": "3",
  "trap-interfaces": ["ether1", "ether2"],
  "trap-generators": ["start-trap", "interfaces", "temp-exception"],
  "trap-target": ["192.0.2.1", "2001:db8::1"],
  "src-address": "2001:db8::11",
};
function snmpBefore(state: object = snmpState) {
  const inspect = ["self reset cmd", ...Object.keys(snmpState).map((k) => `child ${k} arg`)].join(
    "\n",
  );
  return command
    .mockReset()
    .mockResolvedValue("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(inspect)
    .mockResolvedValueOnce(JSON.stringify(state));
}

test("SNMP reset projects the community ID, preserves target order and reapplies an IPv6 source", async () => {
  const tool = "reset_routeros_properties";
  const description = JSON.parse(
    z.string().parse(
      await run("describe_routeros_fields", {
        menu: "/snmp",
        operation: "reset",
        field: "trap-community",
      }),
    ),
  );
  expect(description.fields).toMatchObject([{ sensitive: true, input_key: "trap_community_id" }]);
  snmpBefore();
  const plan = JSON.parse(z.string().parse(await run(tool, snmp)));
  const projection = command.mock.calls[2]![0];
  expect(projection).toContain('/snmp community find where name=($state->"trap-community")');
  const redact = projection.indexOf(':set ($state->"trap-community") [:tostr $ids]');
  expect(redact).toBeGreaterThan(0);
  expect(projection.indexOf(":serialize")).toBeGreaterThan(redact);
  for (const [k, v] of Object.entries(snmp.properties))
    expect(plan.command.replaceAll('"', "")).toContain(` ${k}=${v === false ? "no" : String(v)}`);
  expect(plan.command).toContain("trap-community=*A");
  expect(plan.command).toContain("; /snmp set src-address=2001:0db8::11");
  const approved = { ...snmp, confirm_target: plan.confirm_target };
  snmpBefore({ ...snmpState, "trap-target": ["192.0.2.1", "2001:db8::2"] });
  expect(await run(tool, approved)).toContain("target state changed");
  expect(command).toHaveBeenCalledTimes(6);
  for (const [result, expected] of [
    [snmpState, "verified"],
    [{ ...snmpState, "src-address": "0.0.0.0" }, "unconfirmed"],
    [{ ...snmpState, "trap-target": ["2001:db8::1", "192.0.2.1"] }, "unconfirmed"],
    [{ ...snmpState, "trap-community": "*B" }, "unconfirmed"],
    [{ ...snmpState, "trap-interfaces": ["ether1"] }, "unconfirmed"],
    [{ ...snmpState, enabled: true }, "unconfirmed"],
  ] as const) {
    snmpBefore()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify(result));
    expect(await run(tool, approved)).toContain(expected);
    expect(command.mock.calls[6]![0]).toBe(plan.command);
  }
});

test.each([
  [{ enabled: true }, "enabled=false"],
  [{ "trap-version": undefined }, "trap-version"],
  [{ "engine-id-suffix": undefined }, "engine-id-suffix"],
  [{ "trap-interfaces": undefined }, "trap-interfaces"],
  [{ vrf: undefined }, "vrf"],
] as const)("SNMP reset rejects unsafe changes %j", async (changes, expected) => {
  snmpBefore({ ...snmpState, vrf: "management" });
  const properties = JSON.parse(JSON.stringify({ ...snmp.properties, ...changes }));
  expect(await run("reset_routeros_properties", { ...snmp, properties })).toContain(expected);
  expect(command).toHaveBeenCalledTimes(3);
});

test("SNMP rejects raw community names, unknown IDs, invalid target lists and partial interface names before writing", async () => {
  const tool = "reset_routeros_properties";
  for (const properties of [
    { "trap-community": "secret" },
    { "trap-target": "192.0.2.10,host" },
    { "trap-interfaces": "ether1,ether1" },
    { "trap-generators": "start-trap,start-trap" },
    { "trap-generators": "start" },
    { "src-address": "192.0.2.0/24" },
  ])
    expect(await run(tool, { ...snmp, properties })).toMatch(/^Error:/);
  expect(await run(tool, { ...snmp, trap_community_id: undefined })).toContain("trap_community_id");
  expect(await run(tool, { ...snmp, menu: "/ip/dns" })).toContain("trap_community_id");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run(tool, snmp)).toContain("existing");
  snmpBefore().mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(
    await run(tool, { ...snmp, properties: { ...snmp.properties, "trap-interfaces": "eth" } }),
  ).toContain("exact");
  expect(command.mock.calls.at(-1)?.[0]).toContain('/interface find where name="eth"');
});

test("SNMP setters check saved fields even when a community is supplied and keep router errors private", async () => {
  const input = {
    menu: "/snmp",
    confirm_menu: "/snmp",
    trap_community_id: "*A",
    properties: { "trap-version": 3, "trap-interfaces": "" },
  };
  for (const [result, expected] of [
    [{ ...snmpState, "trap-interfaces": undefined }, "verified"],
    [{ ...snmpState, "trap-interfaces": undefined, "trap-version": "1" }, "unconfirmed"],
    [{ ...snmpState, "trap-community": "sensitive-name" }, "unconfirmed"],
    [snmpState, "unconfirmed"],
    [null, "unconfirmed"],
  ] as const) {
    command.mockReset().mockResolvedValueOnce("1");
    if (result) command.mockResolvedValueOnce("").mockResolvedValueOnce(JSON.stringify(result));
    else command.mockRejectedValueOnce(new Error("sensitive-name"));
    const response = await run("configure_routeros_settings", input);
    expect(response).toContain(expected);
    expect(response).not.toContain("sensitive-name");
  }
});

test("User Manager credentials use their own inputs, confirmation and redaction", async () => {
  const menu = "/user-manager/advanced";
  const name = "configure_routeros_settings";
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  const { assertMemorySafe } = await import("../src/memory/knowledge");
  const fields = ["web-private-password", "paypal-password", "paypal-signature"];
  const keys = fields.map((field) => field.replaceAll("-", "_"));
  expect(JSON.parse(z.string().parse(await run(name, { menu })))).toMatchObject({
    credential_inputs: keys,
  });
  expect(bindings(`${menu}/set`, [])).toContainEqual(
    expect.objectContaining({ tool: name, fields: expect.arrayContaining(fields) }),
  );
  for (const [i, field] of fields.entries()) {
    const key = keys[i]!;
    expect(() => assertMemorySafe(JSON.stringify({ [key]: "fixture" }))).toThrow(
      "credential vault",
    );
    expect(
      JSON.parse(
        z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field })),
      ),
    ).toMatchObject({ fields: [{ name: field, sensitive: true, input_key: key }] });
    expect(
      await run(name, { menu, confirm_menu: menu, properties: { [field]: "fixture" } }),
    ).toMatch(/^Error/);
    const input = { menu, confirm_menu: menu, [key]: 'fixture "quoted" $; end' };
    for (const bad of [
      { confirm_menu: "wrong" },
      { properties: { "paypal-allow": true } },
      { unset: ["paypal-user"] },
      { secret: "fixture" },
      { trap_community_id: "*1" },
      { menu: "/snmp", confirm_menu: "/snmp" },
      { [key]: "x\0y" },
    ])
      expect(await run(name, { ...input, ...bad })).toMatch(/^Error/);
    await expect(run(name, { ...input, [key]: "" })).rejects.toThrow();
    for (const broad of [true, false]) {
      expect(JSON.stringify(auditArguments(name, input, broad))).not.toContain("fixture");
      expect(
        JSON.stringify(
          auditArguments(
            "invoke_tool",
            { name, arguments: { properties: { [field]: "fixture" } } },
            broad,
          ),
        ),
      ).not.toContain("fixture");
    }
    expect(redactAuditText(JSON.stringify(input))).not.toContain("fixture");
    expect(redactSecrets(`${field}: fixture with spaces`)).not.toContain("fixture");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("updated\r\n");
    expect(await run(name, input)).toContain("without reading back");
    const cmd = command.mock.calls[0]![0];
    expect(cmd).toContain(`${field}="fixture`);
    expect(cmd.includes("get paypal-allow")).toBe(i !== 0);
    expect(cmd).not.toContain(`get ${field}`);
    expect(redactSecrets(cmd)).not.toMatch(/fixture|quoted|end/);
    command.mockClear();
  }
  expect(
    redactSecrets('/ip dhcp-server config set radius-password="fixture with spaces"'),
  ).not.toContain("fixture");
  expect(() => assertMemorySafe("paypal-signature=fixture")).toThrow("credential vault");
  expect(() => assertMemorySafe("paypal_signature: fixture")).toThrow("credential vault");
});

test("PayPal changes share one guarded write and never echo failures", async () => {
  const menu = "/user-manager/advanced";
  const edit = (extra = {}) =>
    run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      paypal_signature: "fixtureSig",
      paypal_password: "fixturePass",
      ...extra,
    });
  expect(await edit({ web_private_password: "fixtureWeb" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("payments-active")
    .mockRejectedValueOnce(new Error("fixturePass"))
    .mockResolvedValueOnce("fixtureSig")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("updated");
  expect(await edit()).toContain("require paypal-allow=no");
  for (let n = 0; n < 3; n++)
    expect(await edit()).toMatch(
      /^Error: User Manager credential change unconfirmed\. Verify state before retrying\.$/,
    );
  expect(await edit()).toContain("accepted");
  expect(command).toHaveBeenCalledTimes(5);
  for (const [cmd] of command.mock.calls) {
    expect(cmd).toContain("get paypal-allow] != false");
    expect(cmd).toContain(
      "else={ /user-manager advanced set paypal-password=fixturePass paypal-signature=fixtureSig",
    );
    expect(cmd).not.toContain("paypal-allow=");
  }
});

test.each([
  ["/ip/dhcp-server/config", "radius-password"],
  ["/system/package/local-update/mirror", "password"],
])("configure_routeros_settings isolates the %s credential", async (menu, field) => {
  const name = "configure_routeros_settings";
  const input = { menu, confirm_menu: menu, secret: "fixture-secret" };
  const edit = (extra = {}) => run(name, { ...input, ...extra });
  const { auditArguments } = await import("../src/observability/event");
  expect(JSON.stringify(auditArguments(name, input, false))).not.toContain(input.secret);
  expect(JSON.parse(z.string().parse(await run(name, { menu })))).toMatchObject({
    credential_inputs: ["secret"],
  });
  expect(
    JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "set", field })),
    ),
  ).toMatchObject({ fields: [{ name: field, sensitive: true, input_key: "secret" }] });
  for (const bad of [
    { confirm_menu: "wrong" },
    { properties: { [field]: "secret" } },
    { unset: ["user"] },
    { secret: "a\0b" },
    { menu: "/user/settings", confirm_menu: "/user/settings" },
  ])
    expect(await edit(bad)).toMatch(/^Error:/);
  const mirror = field === "password";
  if (!mirror)
    for (const secret of ["empty", "same-as-user"])
      expect(await edit({ secret })).toContain("fixed RADIUS");
  expect(command).not.toHaveBeenCalled();
  if (mirror) {
    command.mockResolvedValueOnce("false");
    expect(await edit()).toContain("disabled local update mirror");
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]?.[0]).toContain("get primary-server");
  }
  for (const failure of ["exception", "echo", "post", "ok"]) {
    command.mockClear();
    if (mirror) command.mockResolvedValueOnce("true");
    if (failure === "exception") command.mockRejectedValueOnce(new Error(input.secret));
    else if (failure === "echo") command.mockResolvedValueOnce(input.secret);
    else {
      command.mockResolvedValueOnce("");
      if (mirror) command.mockResolvedValueOnce(failure === "post" ? "false" : "true");
    }
    const result = await edit();
    expect(result).not.toContain(input.secret);
    expect(result).toContain(
      failure === "ok" || (!mirror && failure === "post") ? "without reading" : "unconfirmed",
    );
    const commands = command.mock.calls.map(([cmd]) => cmd);
    expect(commands.filter((cmd) => cmd.includes(" set "))).toEqual([
      `/${menu.slice(1).replaceAll("/", " ")} set ${field}=fixture-secret`,
    ]);
    if (mirror && failure === "ok") expect(commands[2]).toBe(commands[0]);
  }
});

const vpnInput = {
  name: "lab",
  user: "lab",
  password: "testphrase",
  connect_to: "192.0.2.1",
  disabled: true,
  copy_from: "*A",
};
test.each([
  ["create_sstp_client", {}, "verify-server-address-from-certificate=yes"],
  ["create_pptp_client", {}, "user=lab"],
  ["create_ovpn_client", { mac_address: "02:00:00:00:00:01" }, "verify-server-certificate=yes"],
  ["add_ovpn_server", { mac_address: "02:00:00:00:00:02", port: 2194 }, "port=2194"],
  ["create_l2tp_client", { use_ipsec: "yes", ipsec_secret: "testipsec" }, "allow-fast-path=no"],
] as const)("stage %s copies and verify by name", async (name, fields, expected) => {
  const args = { ...vpnInput, ...fields };
  expect(await run(name, { ...args, disabled: false })).toContain("disabled=true");
  expect(command).not.toHaveBeenCalled();
  if ("mac_address" in fields) command.mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F");
  const result = await run(name, args);
  expect(result).toContain("verified *F");
  expect(result).not.toContain("testphrase");
  const write = command.mock.calls.find(([value]) => value.includes(" add "))?.[0];
  for (const part of ["disabled=yes", expected, "copy-from=*A"]) expect(write).toContain(part);
  expect(write).not.toMatch(/port=1194|profile=default-encryption/);
});

test.each(["create_sstp_client", "create_l2tp_client", "create_pptp_client"])(
  "%s accepts omitted credentials only for new disabled rows",
  async (name) => {
    const args = { ...vpnInput, password: undefined, copy_from: undefined };
    expect(await run(name, { ...args, disabled: false })).toContain("disabled=true");
    expect(await run(name, { ...args, copy_from: "*A" })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    expect(await run(name, args)).toContain("verified *F");
    expect(command.mock.calls[0]?.[0]).toContain("disabled=yes");
    expect(command.mock.calls.flat().join(" ")).not.toMatch(/password=|print detail/);
    command.mockRejectedValueOnce(new Error("testphrase"));
    expect(await run(name, { ...args, password: "testphrase" })).toBe(
      "Error: VPN client creation unconfirmed. Verify state before retrying.",
    );
  },
);

test("NTP key IDs must fit the RouterOS range", async () => {
  const menu = "/system/ntp/key";
  for (const id of [0, 65536])
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { "key-id": id },
      }),
    ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});

test("VPN copies stop on duplicate MACs, missing credentials or unverified TLS", async () => {
  const input = { ...vpnInput, mac_address: "02:00:00:00:00:01" };
  expect(await run("create_ovpn_client", { ...input, verify_server_certificate: false })).toContain(
    "certificate",
  );
  expect(
    await run("create_sstp_client", { ...input, verify_server_address_from_certificate: false }),
  ).toContain("certificate");
  expect(await run("create_l2tp_client", input)).toContain("ipsec_secret");
  expect(
    await run("add_ovpn_server", { ...input, port: 2194, mac_address: "FF:FF:FF:FF:FF:FF" }),
  ).toContain("distinct");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("1");
  expect(await run("create_ovpn_client", input)).toContain("server MAC in use");
  expect(command.mock.calls[1]?.[0]).toContain("ovpn-server server print count-only");
});

test.each([
  [
    "/interface/ppp-client",
    { user: "lab", "dial-command": "ATDT" },
    { ppp_password: "fixture", sim_pin: "0102" },
    "password=fixture pin=0102",
  ],
  [
    "/interface/l2tp-ether",
    { "use-ipsec": true, "circuit-id": "test" },
    { ipsec_secret: "fixture" },
    "allow-fast-path=no ipsec-secret=fixture",
  ],
  [
    "/routing/ospf/interface-template",
    { auth: "sha512", "auth-id": 255 },
    { ospf_auth_key: "fixture" },
    "auth-key=fixture",
  ],
  [
    "/routing/ospf/interface",
    { auth: "sha256", "auth-id": 20 },
    { ospf_auth_key: "fixture" },
    "auth-key=fixture",
  ],
] as const)(
  "rotates credentials only on disabled %s rows",
  async (menu, settings, credentials, fragment) => {
    const args = { menu, id: "*A", confirm_target: `${menu} *A`, ...credentials };
    const input = { ...args, properties: { ...settings, disabled: true } };
    const edit = () => run("edit_routeros_item", input);
    expect(await run("edit_routeros_item", { ...args, properties: settings })).toContain(
      "disabled=true",
    );
    expect(await run("edit_routeros_item", { ...input, unset: ["comment"] })).toMatch(/^Error:/);
    expect(await run("edit_routeros_item", { ...input, wifi_passphrase: "wrong-secret" })).toMatch(
      /^Error:/,
    );
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("0");
    expect(await edit()).toContain("disabled");
    expect(command).toHaveBeenCalledTimes(1);
    command.mockClear().mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("fixture"));
    expect(await edit()).toContain("unconfirmed");
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await edit()).toContain("verified without reading");
    const [before, write, after] = command.mock.calls.map(([cmd]) => cmd);
    expect(before).toContain(".id=*A and disabled=yes");
    expect(write).toContain("set numbers=*A");
    expect(write).toContain(fragment);
    expect(after).toContain(".id=*A and disabled=yes");
    expect(after).not.toMatch(/fixture|0102|password=|auth-key=|ipsec-secret=/);
  },
);

test("rejects incomplete or mixed link settings and explains an empty L2TPv3 circuit ID", async () => {
  const edit = (
    menu: string,
    properties: Record<string, unknown>,
    credentials: Record<string, string> = {},
  ) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties,
      ...credentials,
    });
  const ppp = "/interface/ppp-client",
    l2tp = "/interface/l2tp-ether",
    ospf = "/routing/ospf/interface";
  expect(await edit(ppp, { "dial-command": "ATD" })).toContain("disabled=true");
  expect(await edit(ppp, { disabled: true }, { ppp_password: "fixture" })).toContain("username");
  await expect(edit(ppp, { disabled: true }, { sim_pin: "0A02" })).rejects.toThrow();
  for (const settings of [
    { auth: "sha256", "auth-id": 256 },
    { auth: "simple", "auth-id": 1 },
  ])
    expect(await edit(ospf, { disabled: true, ...settings }, { ospf_auth_key: "fixture" })).toMatch(
      /^Error:/,
    );
  const credentials = { ipsec_secret: "fixture" },
    properties = { disabled: true, "use-ipsec": true };
  expect(await edit(l2tp, { ...properties, "allow-fast-path": true }, credentials)).toContain(
    "FastPath",
  );
  expect(command).not.toHaveBeenCalled();
  for (const value of [
    "failure: circuit ID cannot be an empty value",
    new Error("circuit ID cannot be an empty value"),
  ]) {
    command.mockClear().mockResolvedValueOnce("1");
    if (typeof value === "string") command.mockResolvedValueOnce(value);
    else command.mockRejectedValueOnce(value);
    expect(await edit(l2tp, properties, credentials)).toContain("circuit-id");
  }
});

test("serial PPP copies clear omitted credentials, preserve explicit PIN zeros and validate dialing", async () => {
  const menu = "/interface/ppp-client";
  const properties = {
    name: "lab",
    user: "test",
    port: "serial0",
    disabled: true,
    "copy-from": "*A",
  };
  const input = { menu, confirm_menu: menu, properties };
  expect(
    await run("add_routeros_item", {
      ...input,
      properties: { ...properties, "dial-command": "ATDT;other" },
    }),
  ).toMatch(/^Error:/);
  await expect(run("add_routeros_item", { ...input, sim_pin: "abc" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  await run("add_routeros_item", input);
  expect(command.mock.calls[1]?.[0]).toContain('password="" pin=""');
  command.mockClear().mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("testphrase"));
  const result = await run("add_routeros_item", {
    ...input,
    ppp_password: "testphrase",
    sim_pin: "0102",
    properties: { ...properties, "dial-command": "ATDT" },
  });
  expect(result).not.toContain("testphrase");
  expect(result).toMatch(/^Error:/);
  expect(command.mock.calls[1]?.[0]).toContain("password=testphrase pin=0102");
});

test("Btrfs local transfers protect destinations and distinguish row creation from a completed stream", async () => {
  const menu = "/disk/btrfs/transfer";
  const create = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  const send = { type: "send", fs: "pool", "send-subvolumes": "snap", file: "disk1/new.send" };
  const stream = { type: "send", fs: "pool", "send-subvolumes": "snap" };
  expect(await create(stream)).toContain("file or ssh-address");
  for (const port of [0, 65536, "2.5"])
    expect(await create({ ...stream, "ssh-address": "192.0.2.1", "ssh-port": port })).toMatch(
      /^Error/,
    );

  for (const extra of [
    { file: "../bad" },
    { file: "setup.npk" },
    { file: "run.auto.rsc" },
    { "ssh-address": "192.0.2.1" },
    { type: "receive" },
  ]) {
    expect(await create({ ...send, ...extra })).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1");
  expect(await create(send)).toContain("exists");
  expect(command).toHaveBeenCalledTimes(1);
  const receive = { type: "receive", fs: "pool", file: "disk1/backup.send" };
  for (const [status, label] of [
    ["done", "Transfer completed"],
    ["ERROR: File exists", "Error: Transfer *B failed"],
    ["running", "Completion unconfirmed"],
  ]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*B")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(status);
    expect(await create(receive)).toContain(label);
    expect(command.mock.calls[1]?.[0]).toBe(
      ":put [/disk btrfs transfer add type=receive fs=pool file=disk1/backup.send]",
    );
    expect(command.mock.calls[3]?.[0]).toBe(
      ":put [/disk btrfs transfer get number=*B value-name=status]",
    );
  }
});

test.each([
  [20, "mounts"],
  [21, "mountlists,envlists"],
  [25, "default-dns"],
] as const)("container details on 7.%i select supported mount fields", async (minor, field) => {
  version.minor = minor;
  await run("list_containers", { detail: true });
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0][0]).toContain(`,${field}`);
  expect(command.mock.calls[0][0]).not.toMatch(/healthcheck-(cmd|status)/);
});

test("MACsec copies use an unused exact parent and regenerate omitted secrets on the router", async () => {
  const menu = "/interface/macsec";
  const create = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  const copy = { "copy-from": "*A", name: "secure", interface: "ether3", disabled: true };
  for (const invalid of [
    {},
    { ...copy, disabled: false },
    { ...copy, name: " " },
    { ...copy, mtu: 63 },
    { ...copy, mtu: 65537 },
    { ...copy, cak: "AB".repeat(15) },
    { ...copy, cak: "Z".repeat(32) },
    { ...copy, ckn: "abc" },
    { ...copy, ckn: "ff".repeat(33) },
  ]) {
    expect(await create(invalid)).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await create(copy)).toContain("Ethernet");
  expect(await create(copy)).toContain("already in use");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  expect(await create({ ...copy, profile: "la" })).toContain("exact name");
  expect(command.mock.calls.some(([s]) => s.includes(" add "))).toBe(false);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0");
  expect(await create(copy)).toContain("unconfirmed");
  expect(command.mock.calls.at(-3)?.[0]).toContain('cak="" ckn="" copy-from=*A');
  for (const field of ["cak", "ckn"])
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      `and ${field}!=[/interface macsec get number=*A value-name=${field}]`,
    );
});

test("MACsec verifies ordered profile ciphers without accepting abbreviations", async () => {
  const menu = "/interface/macsec/profile";
  const edit = (ciphers: string) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { ciphers },
    });
  for (const ciphers of ["", "aes-gcm", "aes-gcm-128,", "aes-gcm-128,none"])
    expect(await edit(ciphers)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  const ordered = "aes-gcm-xpn-256,aes-gcm-128";
  expect(await edit(ordered)).toContain("verified");
  expect(command.mock.calls.at(-1)?.[0]).toContain(`where .id=*A and ciphers=${ordered}`);
});

test("MACsec verification, failure, history and audit keep both key fields private", async () => {
  const menu = "/interface/macsec";
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  const { assertMemorySafe } = await import("../src/memory/knowledge");
  const properties = { cak: "AB".repeat(32), ckn: "fd".repeat(32) };
  const args = { menu, confirm_target: `${menu} *A`, id: "*A", properties };
  const edit = () => run("edit_routeros_item", args);
  const reply = await edit();
  expect(reply).toContain("verified");
  const check = command.mock.calls.at(-1)![0];
  const lines = `cak: ${properties.cak}\nckn: ${properties.ckn}`;
  command.mockRejectedValueOnce(new Error(check));
  const failure = await edit();
  expect(failure).toContain("unconfirmed");
  for (const [field, value] of Object.entries(properties)) {
    for (const operation of ["add", "set"]) {
      const info = JSON.parse(
        z.string().parse(await run("describe_routeros_fields", { menu, operation, field })),
      );
      expect(info.fields[0]).toMatchObject({
        name: field,
        type: "string",
        sensitive: true,
        input_hint: expect.stringContaining("hex"),
      });
    }
    expect(check).toContain(`and ${field}=${value}`);
    expect(() => assertMemorySafe(JSON.stringify({ [field]: value }))).toThrow("credential vault");
    for (const output of [
      reply,
      failure,
      redactSecrets(lines),
      redactSecrets(check),
      redactAuditText(check),
      redact(args),
      auditArguments("edit_routeros_item", args, false),
    ])
      expect(JSON.stringify(output)).not.toContain(value);
  }
  expect(redactSecrets("cake=lab")).toBe("cake=lab");
});

test("routing filters resolve row positions once and verify the saved expression on that ID", async () => {
  const menu = "/routing filter rule";
  await run("list_routing_filter_rules", {});
  expect(command.mock.calls[0][0]).toContain("print detail show-ids");
  command
    .mockClear()
    .mockResolvedValueOnce("*F\n*A")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('*A X chain=lab rule=""');
  const args = { rule_id: "1", unset: ["rule", "comment"] };
  expect(await run("update_routing_filter_rule", args)).toContain("*A");
  expect(command.mock.calls[1][0]).toBe(`${menu} set numbers=*A rule="" comment=""`);
  expect(command.mock.calls[2][0]).toBe(
    `${menu} print count-only where .id=*A and rule="" and !comment`,
  );
  expect(command.mock.calls[3][0]).toContain("show-ids where .id=*A");
  command.mockClear();
  expect(await run("update_routing_filter_rule", { ...args, rule: "reject" })).toContain(
    "Only rule",
  );
  expect(await run("update_routing_filter_rule", { ...args, unset: ["chain"] })).toContain(
    "Only rule",
  );
  for (const name of [
    "update_routing_filter_rule",
    "remove_routing_filter_rule",
    "set_routing_filter_rule_enabled",
  ])
    await expect(run(name, { rule_id: "*1,*2", enabled: false })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("filter add returns a verified ID and failed readbacks do not report success", async () => {
  const args = { chain: "lab", rule: "if (dst-len > 24) { reject }", disabled: true };
  command.mockResolvedValueOnce("*F");
  expect(await run("add_routing_filter_rule", args)).toContain("verified *F");
  expect(command.mock.calls[0][0]).toContain(":put [/routing filter rule add");
  expect(command.mock.calls[2][0]).toContain(
    'where .id=*F and chain=lab and rule="if (dst-len > 24) { reject }" and disabled=yes',
  );
  for (const [name, value] of [
    ["update_routing_filter_rule", "0"],
    ["set_routing_filter_rule_enabled", "0"],
    ["remove_routing_filter_rule", "1"],
  ] as const) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce(value);
    expect(await run(name, { rule_id: "*F", enabled: true, comment: "test" })).toContain(
      "unconfirmed",
    );
  }
  command.mockResolvedValueOnce("0");
  expect(await run("remove_routing_filter_rule", { rule_id: "*F" })).toContain("not found");
});
test.each([
  [
    "/routing/filter/rule",
    { chain: "lab", rule: "reject", comment: "edge", disabled: true },
    "chain comment rule disabled",
  ],
  [
    "/ip/dns/adlist",
    { url: "https://example.org/list", comment: "edge", disabled: true },
    "url file ssl-verify comment disabled",
  ],
  [
    "/ip/dns/adlist",
    { file: "list.txt", comment: "", disabled: true },
    "url file ssl-verify comment disabled",
  ],
] as const)(
  "reset on %s verifies saved fields, rejects missing rows and stale previews",
  async (menu, properties, fields) => {
    const tool = "reset_routeros_properties";
    const request = { menu, properties, id: "*A" };
    expect(cliToolForQuery(`${menu}/reset`)).toBe(tool);
    const inspect = [
      "self reset cmd",
      ...`numbers ${fields}`.split(" ").map((k) => `child ${k} arg`),
    ].join("\n");
    const list = menu === "/ip/dns/adlist";
    const preview = (state = "a") => {
      if ("file" in properties) command.mockResolvedValueOnce("1");
      if (list) command.mockResolvedValueOnce("0");
      return command
        .mockResolvedValueOnce(inspect)
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(list ? state.repeat(128) : state);
    };
    preview();
    const plan = JSON.parse((await run(tool, request)) as string);
    expect(plan.command).toContain("reset numbers=*A");
    if (list) expect(plan.command).toContain("find where .id=*A and disabled=yes");
    if ("url" in properties) expect(plan.command).toContain("ssl-verify=yes");
    const apply = () => run(tool, { ...request, confirm_target: plan.confirm_target });
    preview("b");
    expect(await apply()).toContain("Preview again");
    for (const [count, result] of [
      ["0", "unconfirmed"],
      ["1", "verified"],
    ] as const) {
      preview()
        .mockResolvedValueOnce(list ? "changed" : "")
        .mockResolvedValueOnce(count);
      expect(await apply()).toContain(result);
      const check = command.mock.calls.at(-1)?.[0];
      expect(check).toContain("print count-only where .id=*A");
      expect(check).toContain("disabled=yes");
      expect(check).toContain("file" in properties ? "!comment" : "comment=edge");
    }
  },
);
test("filter resets require a chain and adlist resets cannot enable a list or bypass HTTPS", async () => {
  const reset = (menu: string, properties: Record<string, unknown>) =>
    run("reset_routeros_properties", { menu, id: "*1", properties });
  expect(await reset("/routing/filter/rule", { rule: "reject", disabled: true })).toContain(
    "chain",
  );
  const ad = "/ip/dns/adlist",
    url = "https://example.org/list";
  for (const values of [
    {},
    { url, disabled: false },
    { url, file: "list.txt" },
    { file: "../list.txt" },
    { file: "list.txt", "ssl-verify": true },
    { url: "http://example.org" },
    { url, "ssl-verify": false },
  ]) {
    expect(await reset(ad, { disabled: true, ...values })).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
  expect(await reset(ad, { url, disabled: true })).toContain("Duplicate");
  expect(command.mock.calls[0][0]).toContain('and .id!="*1"');
});

test("container creation without a name verifies the assigned ID, interface, storage and DNS", async () => {
  const args = { interface: "veth1", root_dir: "disk/one", file: "a.tar", dns: "192.0.2.53" };
  for (const minor of [17, 25]) {
    version.minor = minor;
    version.patch = minor === 17 ? 2 : 3;
    command
      .mockReset()
      .mockResolvedValueOnce("*F\r\n")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("name=assigned");
    const result = await run("add_container", args);
    expect(result).toContain("id=*F");
    expect(result).toContain("name=assigned");
    const [create, check, read] = command.mock.calls.map(([text]) => text);
    expect(create).toMatch(/^:put \[\/container add .*\]$/);
    expect(create).not.toContain("name=");
    expect(check).toContain(".id=*F and interface=veth1");
    expect(check).toContain("root-dir=disk/one or root-dir=/disk/one");
    expect(check).toContain("and dns=192.0.2.53");
    expect(read).toContain("where .id=*F");
    expect(command).toHaveBeenCalledTimes(3);
  }
});

test("an ambiguous or mismatched auto-name receipt never triggers another add or a guessed lookup", async () => {
  const args = { interface: "veth1", root_dir: "disk/one", remote_image: "example:1" };
  for (const receipt of ["", "2", "*A\n*B", "*B; private", "*C"]) {
    command.mockReset().mockResolvedValueOnce(receipt).mockResolvedValueOnce("0");
    const result = await run("add_container", args);
    expect(result).toContain("Do not repeat add");
    expect(result).not.toContain("private");
    expect(command).toHaveBeenCalledTimes(receipt === "*C" ? 2 : 1);
    expect(command.mock.calls.filter(([text]) => text.includes("/container add"))).toHaveLength(1);
  }
  command.mockReset().mockRejectedValueOnce(new Error("cmd=private"));
  await expect(run("add_container", args)).rejects.toThrow(/outcome UNKNOWN/);
  expect(command).toHaveBeenCalledTimes(1);
});

test("7.17.2 uses the generated container name and cannot silently ignore requested settings", async () => {
  const args = { interface: "veth1", root_dir: "disk/one", file: "a.tar" };
  expect(await run("add_container", { ...args, copy_from: "*A" })).toContain("unique name");
  version.minor = 17;
  version.patch = 2;
  for (const fields of [
    { name: "custom" },
    { envlists: "env" },
    { mountlists: "data" },
    { privileged: false },
    { restart_policy: "always" },
  ])
    expect(await run("add_container", { ...args, ...fields })).toContain("Error:");
  for (const fields of [
    { new_name: "changed" },
    { restart_interval: "5s" },
    { file: "new.tar", confirm_image_source: true },
  ])
    expect(await run("update_container", { id: "*A", ...fields })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("7.17.2 edits a stopped container without reading or injecting a missing restart policy", async () => {
  version.minor = 17;
  version.patch = 2;
  command
    .mockResolvedValueOnce("1\n*A")
    .mockResolvedValueOnce("confirmed-stopped")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("status=stopped");
  const args = { id: "*A", hostname: "next", envlist: "env", mounts: "data" };
  expect(await run("update_container", args)).toContain("update accepted");
  const calls = command.mock.calls.map(([text]) => text);
  expect(calls[1]).toContain("confirmed-stopped");
  expect(calls[2]).toBe("/container set numbers=*A envlist=env mounts=data hostname=next");
  expect(calls.join(" ")).not.toContain("restart-policy");
  expect(calls[3]).toContain("where .id=*A");
  command.mockReset().mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("not-confirmed-stopped");
  await expect(run("update_container", args)).rejects.toThrow("not confirmed fully stopped");
  expect(command).toHaveBeenCalledTimes(2);
});

test("7.17.2 uses address-families consistently and rejects newer BGP columns before I/O", async () => {
  version.minor = 17;
  version.patch = 2;
  const peer = { name: "peer", address_families: "ip,ipv6" };
  const connection = "/routing/bgp/connection";
  for (const [menu, field] of [
    [connection, "instance"],
    ["/routing/bgp/template", "output.add-path"],
    ["/routing/bgp/session", "remote.role"],
  ]) {
    expect(await run("read_routeros_table", { menu, fields: [field] })).toContain("lacks");
  }
  expect(await run("update_bgp_connection", { name: "peer", input_filter_nlri: "list" })).toContain(
    "lacks",
  );
  expect(
    await run("add_bgp_connection", { ...peer, remote_address: "192.0.2.1", instance: "test" }),
  ).toContain("lacks");
  expect(command).not.toHaveBeenCalled();
  await run("add_bgp_connection", { ...peer, remote_address: "192.0.2.1", local_role: "ebgp" });
  await run("add_bgp_template", peer);
  await run("update_bgp_connection", peer);
  await run("update_bgp_connection", { name: "peer", unset: ["address_families"] });
  await run("read_routeros_table", { menu: connection, id: "*1", value_name: "afi" });
  const issued = command.mock.calls.map(([text]) => text);
  expect(issued.filter((text) => text.includes("address-families=ip,ipv6"))).toHaveLength(3);
  expect(issued.join("\n")).toContain("!address-families");
  expect(issued.join("\n")).toContain("value-name=address-families");
});

test.each(["refresh", "resend"])(
  "7.17.2 uses singular address-family for BGP %s",
  async (action) => {
    version.minor = 17;
    version.patch = 2;
    await run("manage_bgp_session", {
      id: "*A",
      action,
      afi: "ip",
      confirm_target: `${action} *A ip`,
    });
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `/routing bgp session ${action} numbers=*A address-family=ip`,
    );
  },
);

test("7.17.2 verifies the native BGP connection reset argument and readback without an instance", async () => {
  version.minor = 17;
  version.patch = 2;
  const properties = {
    name: "peer",
    disabled: true,
    "local.role": "ebgp",
    "remote.address": "192.0.2.2",
    afi: "ip",
  };
  const input = { menu: "/routing/bgp/connection", id: "*A", properties };
  let written = false;
  command.mockImplementation(async (text) => {
    if (text.includes("/console inspect"))
      return [
        "self reset cmd",
        ...[
          "numbers",
          "name",
          "disabled",
          "address-families",
          "local.role",
          "remote.address",
          "tcp-md5-key",
        ].map((k) => `child ${k} arg`),
      ].join("\n");
    if (text.includes(" get number="))
      return JSON.stringify({
        ".id": "*A",
        ...properties,
        afi: undefined,
        "address-families": [written ? "ip" : "ipv6"],
      });
    if (text.includes(" reset numbers=")) written = true;
    return "";
  });
  const plan = JSON.parse(z.string().parse(await run("reset_routeros_properties", input)));
  expect(plan.command).toContain("address-families=ip");
  expect(written).toBe(false);
  expect(
    await run("reset_routeros_properties", { ...input, confirm_target: plan.confirm_target }),
  ).toContain("verified");
  expect(written).toBe(true);
});

test("7.17.2 rejects later advertisement columns and native ordering", async () => {
  version.minor = 17;
  version.patch = 2;
  const menu = "/routing/bgp/advertisements";
  for (const field of ["igp-metric", "otc"])
    expect(await run("read_routeros_table", { menu, fields: [field] })).toContain("lacks");
  expect(
    await run("read_routeros_table", {
      menu,
      fields: ["peer"],
      order_by: "peer",
      order_scope: "table",
    }),
  ).toContain("page sorting");
  expect(command).not.toHaveBeenCalled();
});

test("table ordering requires 7.24 and grouping requires 7.17 even for ordinary DNS records", async () => {
  const menu = "/ip/dns/static";
  const sorted = { menu, fields: ["name"], order_by: "name", order_scope: "table" };
  const grouped = { menu, count_only: true, group_by: "name" };
  version.minor = 16;
  expect(await run("read_routeros_table", grouped)).toContain("7.17+");
  version.minor = 23;
  expect(await run("read_routeros_table", sorted)).toContain("7.24+");
  expect(command).not.toHaveBeenCalled();
  version.minor = 17;
  command.mockResolvedValueOnce('{"total":0,"groups":[]}');
  expect(await run("read_routeros_table", grouped)).toContain('"groups":[]');
  expect(command.mock.lastCall?.[0]).toContain("show-ids group-by=name");
  command.mockResolvedValue('{"total":0,"rows":[]}');
  await run("read_routeros_table", { ...sorted, order_scope: "page" });
  expect(command.mock.lastCall?.[0]).not.toContain("order-by");
  version.minor = 24;
  await run("read_routeros_table", sorted);
  expect(command.mock.lastCall?.[0]).toContain("order-by=name");
});

test("RouterOS 6 MAC session lists suppress empty headers and retain IDs with public columns", async () => {
  version.major = 6;
  try {
    const name = "list_mac_server_sessions";
    command
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(".id=*8;interface=ether2;src-address=52:54:00:51:40:02;uptime=5s");
    expect(await run(name, {})).toContain("No active MAC-server sessions.");
    expect(command.mock.calls[0]?.[0]).toBe("/tool mac-server sessions print detail");
    expect(
      await run(name, { show_ids: true, interface_filter: "ether2", min_uptime_seconds: 0 }),
    ).toContain(".id=*8");
    const query = command.mock.calls[1]?.[0];
    expect(query).toContain('print as-value where interface="ether2" and uptime>="0s"');
    for (const field of [".id", "interface", "src-address", "uptime"])
      expect(query).toContain(`($row->"${field}")`);
    expect(query).not.toContain("show-ids");
  } finally {
    version.major = 7;
  }
});
