import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { moduleCatalog } from "../src/tools";
import type { ToolContext } from "../src/core/context";

const command = vi.hoisted(() => vi.fn<(text: string) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({ version: { major: 7, minor: 25, patch: 3 } }),
}));
const ctx: ToolContext = { device: "offline", info: vi.fn(), error: vi.fn() };
const tools = new Map(moduleCatalog.flatMap((m) => m.tools).map((tool) => [tool.name, tool]));
const parse = (name: string, data: Record<string, unknown>) =>
  z.object(tools.get(name)!.inputSchema ?? {}).parse(data);
const run = (name: string, data: Record<string, unknown>) =>
  tools.get(name)!.handler(parse(name, data), ctx);
const issued = () => command.mock.calls.map(([text]) => text).join("\n");
beforeEach(() => {
  command.mockReset().mockResolvedValue("1");
});

test.each(["create_bridge", "update_bridge"])(
  "%s preserves STP and snooping timer precision",
  async (tool) => {
    const name = "lab";
    for (const patch of [
      { mtu: 65536 },
      { priority: "0x10000" },
      { region_name: "é".repeat(17) },
      { max_hops: 5 },
      { max_hops: 41 },
      { max_learned_entries: "4294967296" },
      { mlag_priority: 129 },
      { mlag_heartbeat: "1500ms" },
      { mlag_init_delay: "59s" },
      { ageing_time: "10.5s" },
      { forward_delay: "3s" },
      { max_message_age: "41s" },
      { arp_timeout: "500ms" },
      { startup_query_count: 4294967296 },
      { last_member_query_count: -1 },
      { query_interval: "1.001s" },
      { last_member_interval: "42949672.96s" },
      { last_member_query_interval: "990ms" },
    ])
      expect(() => parse(tool, { name, ...patch })).toThrow();
    expect(command).not.toHaveBeenCalled();
    await run(tool, {
      name,
      mtu: "auto",
      priority: 0,
      region_name: "",
      max_learned_entries: 16384,
      max_hops: 6,
      mlag_priority: 128,
      mlag_heartbeat: "none",
      mlag_init_delay: "1h",
      ageing_time: "10s",
      forward_delay: "4s",
      max_message_age: "40s",
      arp_timeout: "auto",
      startup_query_count: 0,
      last_member_query_count: 4294967295,
      membership_interval: "42949672.95s",
      query_interval: "1010ms",
      last_member_query_interval: "1.5s",
    });
    for (const part of [
      "mtu=auto",
      "priority=0",
      'region-name=""',
      "max-learned-entries=16384",
      "max-hops=6",
      "mlag-priority=128",
      "mlag-heartbeat=none",
      "mlag-init-delay=1h",
      "ageing-time=10s",
      "forward-delay=4s",
      "max-message-age=40s",
      "arp-timeout=auto",
      "startup-query-count=0",
      "last-member-query-count=4294967295",
      "membership-interval=42949672.95s",
      "query-interval=1010ms",
      "last-member-query-interval=1.5s",
    ])
      expect(issued()).toContain(part);
  },
);
test("MST region clear uses an explicit empty name", async () => {
  await run("update_bridge", { name: "lab", unset: ["region_name"] });
  expect(issued()).toContain('region-name=""');
  expect(issued()).not.toContain("!region-name");
});
test.each([
  ["vlan_interface", { interface: "lab", vlan_id: 43 }],
  ["macvlan_interface", { interface: "lab" }],
  ["vxlan_tunnel", { vni: 43, max_fdb_size: 65535 }],
] as const)("%s validates loop and ARP timers on creation and updates", async (kind, options) => {
  const base = { name: "guest", ...options };
  for (const tool of [`create_${kind}`, `update_${kind}`]) {
    for (const patch of [
      { arp_timeout: "1.5s" },
      { loop_protect_send_interval: "0s" },
      { loop_protect_disable_time: "0.5s" },
      ...(kind === "vxlan_tunnel" ? [{ max_fdb_size: 65536 }] : []),
    ])
      expect(() => parse(tool, { ...base, ...patch })).toThrow();
    command.mockClear();
    await run(tool, {
      ...base,
      arp_timeout: "auto",
      loop_protect_send_interval: "1s",
      loop_protect_disable_time: "0s",
    });
    for (const k of [
      "arp-timeout=auto",
      "loop-protect-send-interval=1s",
      "loop-protect-disable-time=0s",
    ])
      expect(issued()).toContain(k);
    if (kind === "vxlan_tunnel") expect(issued()).toContain("max-fdb-size=65535");
  }
});

test.each([
  ["create_pppoe_client", { name: "uplink", interface: "wan", user: "lab" }],
  ["create_pppoe_server", { interface: "wan", service_name: "lab" }],
  ["add_ip_dhcp_relay", { name: "relay", interface: "lan", dhcp_server: "192.0.2.1" }],
] as const)(
  "%s preserves the native default and both explicit disabled states",
  async (name, args) => {
    for (const state of [undefined, false, true]) {
      command.mockClear();
      await run(name, { ...args, disabled: state });
      const write = command.mock.calls[name === "add_ip_dhcp_relay" ? 1 : 0]?.[0];
      if (state === undefined) expect(write).not.toContain("disabled=");
      else expect(write).toContain(state ? "disabled=yes" : "disabled=no");
    }
  },
);

test.each(["prefix", "address,prefix", "prefix,address", undefined])(
  "DHCPv6 rejects %s without a delegation pool before writing",
  async (request) => {
    expect(
      await run("add_ipv6_dhcp_client", { interface: "wan", request, pool_name: " " }),
    ).toMatch(/^Error: pool_name/);
    expect(command).not.toHaveBeenCalled();
  },
);
test("DHCPv6 creation uses the returned ID and projects public fields only", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F\n")
    .mockResolvedValueOnce("*F interface=wan");
  expect(await run("add_ipv6_dhcp_client", { interface: "wan", pool_name: "isp-pd" })).toContain(
    ".id=*F",
  );
  expect(command.mock.calls[1]?.[0]).toContain("request=prefix pool-name=isp-pd");
  expect(command.mock.calls[2]?.[0]).toContain("show-ids proplist=");
  expect(command.mock.calls[2]?.[0]).toContain('where .id=*F and ([:tostr $"interface"]="wan")');
  expect(command.mock.calls[2]?.[0]).not.toMatch(/script|reconfigure-key/);
  command.mockClear();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await run("add_ipv6_dhcp_client", { interface: "wan", request: "address" })).toContain(
    "unverified",
  );
  expect(command).toHaveBeenCalledTimes(2);
});
test.each(["renew", "release", "remove"])(
  "DHCPv6 %s only acts on a single, verified ID",
  async (op) => {
    const name = `${op}_ipv6_dhcp_client`;
    command.mockResolvedValueOnce("*A;*B").mockResolvedValueOnce("*B");
    expect(await run(name, { client_id: "uplink" })).toMatch(/^Error/);
    expect(await run(name, { client_id: "*A" })).toMatch(/^Error/);
    expect(command.mock.calls.map((c) => c[0])).toEqual([
      ':put [/ipv6 dhcp-client find where ([:tostr $"interface"]="uplink")]',
      ":put [/ipv6 dhcp-client find where .id=*A]",
    ]);
    command.mockResolvedValueOnce("*A").mockResolvedValueOnce("");
    if (op === "remove") command.mockResolvedValueOnce("0");
    expect(await run(name, { client_id: "uplink" })).toContain("*A");
    expect(command.mock.calls[3]?.[0]).toBe(`/ipv6 dhcp-client ${op} numbers=*A`);
  },
);
test("DHCPv6 does not claim successful removal when verification fails", async () => {
  command
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("")
    .mockRejectedValueOnce(new Error("offline"));
  expect(await run("remove_ipv6_dhcp_client", { client_id: "*A" })).toContain("unverified");
  expect(command).toHaveBeenCalledTimes(3);
});

test.each(["add_dhcp_client", "add_ipv6_dhcp_client"])(
  "%s rejects missing or abbreviated destinations before add or copy",
  async (name) => {
    for (const copy_from of [undefined, "*A"]) {
      command.mockResolvedValueOnce("0");
      expect(
        await run(name, {
          interface: "wan",
          name: "new",
          request: "address",
          copy_from,
          disabled: true,
        }),
      ).toContain("destination interface");
    }
    const lookup = "/interface print count-only where name=wan";
    expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([lookup, lookup]);
  },
);

test.each(["get_dhcp_client", "get_ipv6_dhcp_client"])(
  "%s reads the exact interface without disclosing lease hooks",
  async (name) => {
    command.mockResolvedValueOnce("*A interface=wan");
    await run(name, { interface: "wan", client_id: "wan" });
    expect(issued()).toContain("show-ids proplist=comment,");
    expect(issued()).toContain('where ([:tostr $"interface"]="wan")');
    expect(issued()).not.toMatch(/script|reconfigure-key|cmr-address/);
  },
);

test.each(["renew", "release"])(
  "IPv4 %s can target a stable client ID without an interface",
  async (op) => {
    const name = "renew_dhcp_client";
    const args = { numbers: "*A", release: op === "release" };
    expect(await run(name, {})).toMatch(/^Error/);
    expect(await run(name, { ...args, interface: "wan" })).toMatch(/^Error/);
    expect(() => parse(name, { numbers: "*A;*B" })).toThrow();
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("*C");
    expect(await run(name, args)).toMatch(/^Error/);
    expect(command).toHaveBeenCalledTimes(1);
    command
      .mockClear()
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("*A interface=wan");
    expect(await run(name, args)).toContain(`${op} requested`);
    expect(command.mock.calls[0]?.[0]).toBe(":put [/ip dhcp-client find where .id=*A]");
    expect(command.mock.calls[1]?.[0]).toBe(`/ip dhcp-client ${op} numbers=*A`);
    expect(command.mock.calls[2]?.[0]).toMatch(/where \.id=\*A$/);
  },
);

test.each(["renew", "release", "remove"])(
  "IPv4 %s resolves a single ID and checks its receipt",
  async (op) => {
    const tool = op === "remove" ? "remove_dhcp_client" : "renew_dhcp_client";
    const args = { interface: "wan", release: op === "release" };
    for (const id of ["", "0", "*A;*B", "failure: lookup"]) {
      command.mockResolvedValueOnce(id);
      expect(await run(tool, args)).toMatch(/^Error:/);
    }
    expect(
      command.mock.calls.every(
        ([cmd]) => cmd === ':put [/ip dhcp-client find where ([:tostr $"interface"]="wan")]',
      ),
    ).toBe(true);
    command
      .mockClear()
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(op === "remove" ? "0" : "*A interface=wan");
    expect(await run(tool, args)).toContain(
      op === "remove" ? "removed successfully" : `${op} requested`,
    );
    expect(command.mock.calls[1]?.[0]).toBe(`/ip dhcp-client ${op} numbers=*A`);
    expect(command.mock.calls[2]?.[0]).toContain("where .id=*A");
    expect(issued()).not.toMatch(/script|reconfigure-key/);
    command
      .mockClear()
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("")
      .mockRejectedValueOnce(new Error("offline"));
    expect(await run(tool, args)).toContain("before retrying");
    expect(command).toHaveBeenCalledTimes(3);
  },
);

test("DHCP clients distinguish IPv4 classless routes from DHCPv6 information requests", async () => {
  command.mockResolvedValueOnce("*A");
  await run("set_dhcp_client", {
    interface: "ether1",
    name: "wan",
    add_default_route: "special-classless",
  });
  expect(issued()).toContain("name=wan add-default-route=special-classless");
  command.mockResolvedValueOnce("*A");
  await run("set_dhcp_client", { interface: "ether1", add_default_route: false });
  expect(issued()).toContain("add-default-route=no");
  expect(() =>
    parse("add_ipv6_dhcp_client", { interface: "ether1", add_default_route: "special-classless" }),
  ).toThrow();
  await run("add_ipv6_dhcp_client", {
    interface: "ether1",
    request: "info",
    accept_prefix_without_address: false,
  });
  expect(issued()).toContain("request=info");
  expect(issued()).toContain("accept-prefix-without-address=no");
});

test("ND reads back a moved interface and validates all advertised NAT64 prefixes", async () => {
  const options = {
    nd_id: "ether1",
    interface: "bridge",
    advertise_dns: "self",
    pref64: "64:ff9b::/96,2001:db8::/32",
  };
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*F interface=bridge");
  expect(await run("update_ipv6_nd", options)).toContain("successfully");
  expect(issued()).toContain('find where ([:tostr $"interface"]="ether1")');
  expect(issued()).toContain("set interface=bridge");
  expect(issued()).toContain("numbers=*F");
  expect(issued()).toContain("advertise-dns=self");
  expect(issued()).toContain("pref64=64:ff9b::/96,2001:db8::/32");
  expect(issued()).toContain(
    'print detail show-ids where .id=*F and ([:tostr $"interface"]="bridge")',
  );
  expect(issued()).toContain('([:tostr $"pref64"]="64:ff9b::/96;2001:db8::/32")');
  expect(issued()).toContain('([:tostr $"advertise-dns"]="self")');
  for (const pref64 of ["64:ff9b::/96,::/80", "2001:db8::1/96", "2001:db8::"])
    expect(() => parse("update_ipv6_nd", { ...options, pref64 })).toThrow();
  await run("add_ipv6_nd_prefix", {
    prefix: "0:0:0:42::/64",
    interface: "bridge1",
    six_to_four_interface: "wan",
    on_link: false,
    dhcp6_pd_preferred: true,
  });
  expect(issued()).toContain("6to4-interface=wan on-link=no dhcp6-pd-preferred=yes");
});

test("IPv6 pool requires a static prefix or upstream pool", async () => {
  const pool = { name: "lan", prefix_length: 64 };
  await run("create_ipv6_pool", pool);
  expect(command).not.toHaveBeenCalled();
  await run("create_ipv6_pool", { ...pool, from_pool: "isp" });
  expect(issued()).toContain("name=lan from-pool=isp prefix-length=64");
  expect(issued()).not.toContain(" prefix=");
});

test("IPv6 tunnel checks type-specific inputs before writing and masks secrets", async () => {
  const base = { name: "t1", type: "eoipv6", remote_address: "2001:db8::1" };
  await run("create_ipv6_tunnel", base);
  await run("create_ipv6_tunnel", { name: "g1", type: "gre6" });
  await run("update_ipv6_tunnel", { name: "g1", type: "gre6", arp_accept: false });
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('name=t1 ipsec-secret="secret value"')
    .mockResolvedValueOnce("0");
  const result = await run("create_ipv6_tunnel", {
    ...base,
    tunnel_id: 0,
    arp_accept: false,
    loop_protect: "on",
    dscp: 0,
    dont_fragment: "inherit",
  });
  for (const part of [
    "tunnel-id=0",
    "arp-accept=no",
    "loop-protect=on",
    "dscp=0",
    "dont-fragment=inherit",
  ])
    expect(issued()).toContain(part);
  expect(result).toContain('ipsec-secret="***"');
  expect(result).not.toContain("secret value");
  expect(() => parse("create_ipv6_tunnel", { ...base, dscp: 64 })).toThrow();
});

test.each(["gre", "ipip", "eoip", "gre6", "ipipv6", "eoipv6", "6to4"])(
  "%s keeps exact tunnel timers and accepts automatic MTU",
  async (type) => {
    const kind = ["gre", "ipip", "eoip"].includes(type) ? type : "ipv6";
    const eoip = type.startsWith("eoip");
    const input = {
      name: "t1",
      type,
      remote_address: type.endsWith("6") ? "2001:db8::1" : "192.0.2.1",
      ...(eoip
        ? {
            tunnel_id: 9,
            arp_timeout: "auto",
            loop_protect_send_interval: "1s",
            loop_protect_disable_time: "0s",
          }
        : {}),
    };
    for (const verb of ["create", "update"]) {
      const tool = `${verb}_${kind}_tunnel`;
      for (const patch of [
        { mtu: 65537 },
        { mtu: 67 },
        { keepalive: "0s" },
        { keepalive: "1500ms,3" },
        { keepalive: "4294967296s" },
        { keepalive: "1s,0" },
        { keepalive: "1s,2147484" },
        { keepalive: "10s,2,1" },
        ...(eoip
          ? [
              { arp_timeout: "1.5s" },
              { loop_protect_send_interval: "0s" },
              { loop_protect_disable_time: "500ms" },
            ]
          : []),
      ]) {
        expect(() => parse(tool, { ...input, ...patch })).toThrow();
      }
      expect(parse(tool, { ...input, mtu: 65536, keepalive: "4294967295s,2147483" })).toMatchObject(
        { mtu: 65536 },
      );
      command.mockClear();
      await run(tool, { ...input, mtu: "auto", keepalive: "1m,7" });
      expect(issued()).toContain("mtu=auto");
      expect(issued()).toContain("keepalive=1m,7");
      if (eoip)
        for (const item of [
          "arp-timeout=auto",
          "loop-protect-send-interval=1s",
          "loop-protect-disable-time=0s",
        ])
          expect(issued()).toContain(item);
    }
  },
);
test.each(["gre", "ipip", "eoip", "gre6", "ipipv6", "eoipv6", "6to4"])(
  "copy %s by ID preserves disabled and verifies DSCP",
  async (type) => {
    const v6 = ["gre6", "ipipv6", "eoipv6", "6to4"].includes(type);
    const tool = v6 ? "create_ipv6_tunnel" : `create_${type}_tunnel`;
    const input = {
      name: "t1",
      type,
      remote_address: v6 && type !== "6to4" ? "2001:db8::1" : "192.0.2.1",
      copy_from: "*B",
      dscp: "inherit",
      ...(type.startsWith("eoip") ? { tunnel_id: 9, mac_address: "02:00:00:00:00:01" } : {}),
      ...(type === "6to4" ? { remote_address: undefined } : {}),
    };
    if (type.startsWith("eoip")) command.mockResolvedValueOnce("0");
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(type === "gre6" ? "" : "256");
    const result = await run(tool, input);
    expect(result).toContain(type === "gre6" ? "DSCP was not confirmed" : "verified *F");
    expect(issued()).toContain(`/interface ${type} add name=t1`);
    expect(issued()).toContain("copy-from=*B]");
    expect(issued()).not.toContain("disabled=");
    expect(command.mock.calls.filter(([s]) => s.includes(" add "))).toHaveLength(1);
  },
);
test("EoIP copy requires a distinct MAC address", async () => {
  const args = { name: "eo", remote_address: "192.0.2.1", tunnel_id: 9, copy_from: "*B" };
  expect(await run("create_eoip_tunnel", args)).toContain("mac_address");
  command.mockResolvedValueOnce("1");
  expect(await run("create_eoip_tunnel", { ...args, mac_address: "02:00:00:00:00:02" })).toContain(
    "in use",
  );
  expect(command).toHaveBeenCalledTimes(1);
});
test.each(["disabled", "enabled", "unconfirmed"])(
  "6to4 copied destination is checked before activation (%s)",
  async (state) => {
    command
      .mockResolvedValueOnce(state === "disabled" ? "true" : "false")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(state === "unconfirmed" ? "0" : "1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    const result = await run("create_ipv6_tunnel", {
      type: "6to4",
      name: "six",
      copy_from: "*A",
      remote_address: "192.0.2.3",
    });
    expect(issued()).toContain("add name=six disabled=yes copy-from=*A]");
    expect(issued()).toContain("/interface 6to4 set numbers=*F remote-address=192.0.2.3");
    expect(issued()).toContain("where .id=*F and remote-address=192.0.2.3 and disabled=yes");
    expect(issued().includes("/interface 6to4 enable numbers=*F")).toBe(state === "enabled");
    expect(result).toContain(state === "unconfirmed" ? "Destination unconfirmed" : "verified *F");
  },
);
test("copy failure does not echo the tunnel secret", async () => {
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("ipsec-secret=private-value"));
  const result = await run("create_gre_tunnel", {
    name: "t1",
    remote_address: "192.0.2.1",
    copy_from: "*B",
    ipsec_secret: "private-value",
    disabled: false,
  });
  expect(result).toContain("unconfirmed");
  expect(result).not.toContain("private-value");
  expect(issued()).toContain("disabled=no copy-from=*B");
});
test("GRE6 empty DSCP readback after creation never reports success or retries", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("name=t1").mockResolvedValueOnce("\r\n");
  const result = await run("create_ipv6_tunnel", {
    name: "t1",
    type: "gre6",
    remote_address: "2001:db8::1",
    dscp: 21,
  });
  expect(result).toMatch(/^Error: Tunnel DSCP/);
  expect(command).toHaveBeenCalledTimes(3);
  expect(command.mock.calls[2]?.[0]).toBe(
    ":put [/interface gre6 get number=[find where name=t1] value-name=dscp]",
  );
});
test.each([
  ["256", true],
  ["inherit", true],
  ["0", false],
  ["", false],
] as const)("DSCP readback %s after rename uses the new name", async (actual, ok) => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("name=t2").mockResolvedValueOnce(actual);
  const result = await run("update_ipv6_tunnel", {
    name: "t1",
    type: "ipipv6",
    new_name: "t2",
    dscp: "inherit",
  });
  expect(result).toContain(ok ? "updated successfully" : "Error: Tunnel DSCP");
  expect(command.mock.calls[2]?.[0]).toContain("number=[find where name=t2]");
});
test.each(["gre6", "eoipv6", "ipipv6", "6to4"])(
  "generic %s edits validate timers, MTU and DSCP before writing",
  async (type) => {
    const menu = `/interface/${type}`;
    for (const properties of [
      { mtu: "65537" },
      { keepalive: "1s,2147484" },
      { keepalive: "1500ms" },
      ...(type === "eoipv6"
        ? [{ "arp-timeout": "1500ms" }, { "loop-protect-send-interval": "0s" }]
        : []),
    ])
      expect(await run("edit_routeros_item", { menu, id: "*A", properties })).toMatch(/^Error:/);
    const change = (dscp: number | string | boolean) =>
      run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: {
          dscp,
          mtu: "auto",
          keepalive: 10,
          ...(type === "eoipv6"
            ? { "arp-timeout": 60, "loop-protect-send-interval": 2, "loop-protect-disable-time": 0 }
            : {}),
        },
      });
    for (const bad of [false, -1, 64, 256, "256", "auto", 1.5])
      expect(await change(bad)).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("63");
    expect(await change("63")).toContain("Edit accepted");
    expect(command.mock.calls[3]?.[0]).toContain("number=[find where .id=*A]");
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockRejectedValueOnce(new Error("lost reply"));
    expect(await change(0)).toMatch(/^Error: Tunnel DSCP/);
    expect(command).toHaveBeenCalledTimes(8);
  },
);
test("proxy accepts multiple listener ports and a disabled parent port while retaining the enable guard", async () => {
  for (const port of ["0,80", "3128,", "80,65536", "1e3"])
    expect(() => parse("update_web_proxy", { port })).toThrow();
  await run("update_web_proxy", { port: "3128,8080", enabled: true });
  expect(command).not.toHaveBeenCalled();
  await run("update_web_proxy", {
    port: "3128,8080",
    parent_proxy_port: 0,
    cache_hit_dscp: 0,
    cache_on_disk: false,
  });
  for (const part of [
    "port=3128,8080",
    "parent-proxy-port=0",
    "cache-hit-dscp=0",
    "cache-on-disk=no",
  ])
    expect(issued()).toContain(part);
});

test("static DNS supports a regexp without a name and placement by stable ID", async () => {
  await run("add_dns_static", {
    regexp: "example",
    address: "192.0.2.1",
    place_before: "*B",
    copy_from: "*A",
  });
  expect(issued()).toContain("copy-from=*A place-before=*B");
  expect(issued()).toContain("regexp=example");
  expect(issued()).not.toContain(" name=");
});

test.each([
  [{ type: "MX", mx_exchange: "mail.test" }, "type=MX mx-exchange=mail.test"],
  [{ type: "SRV", srv_target: "sip.test", srv_port: 0 }, "type=SRV srv-port=0 srv-target=sip.test"],
  [{ type: "SRV", srv_target: "sip.test" }, "type=SRV srv-target=sip.test"],
  [{ type: "TXT", text: "" }, 'type=TXT text=""'],
  [{ type: "NXDOMAIN" }, "type=NXDOMAIN"],
  [{ copy_from: "*B", mx_preference: 0 }, "mx-preference=0"],
] as const)("static DNS preserves supplied fields %j", async (fields, expected) => {
  command.mockResolvedValueOnce("*F");
  const result = await run("add_dns_static", { name: "example.test", ...fields });
  expect(command.mock.calls[0]?.[0]).toContain(expected);
  expect(command.mock.calls[1]?.[0]).toContain("where .id=*F");
  expect(result).toContain("*F");
});

test("static DNS validates types, payloads, selectors and stable IDs before writing", async () => {
  for (const fields of [
    {},
    { type: "MX" },
    { type: "SRV", srv_port: 0 },
    { type: "A", address: "2001:db8::1" },
    { type: "NXDOMAIN", text: "other" },
    { regexp: "test", address: "192.0.2.1" },
  ])
    expect(await run("add_dns_static", { name: "example.test", ...fields })).toContain("Error:");
  for (const fields of [{ type: "a" }, { srv_port: 65536 }, { address: "" }, { unset: ["ttl"] }])
    expect(() => parse("update_dns_static", { entry_id: "*B", ...fields })).toThrow();
  for (const op of ["get", "remove", "enable", "disable", "update"])
    expect(() => parse(`${op}_dns_static`, { entry_id: "0,1" })).toThrow();
  for (const fields of [{ name: "" }, { regexp: "" }, { unset: ["text"], text: "new" }])
    expect(await run("update_dns_static", { entry_id: "*B", ...fields })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("static DNS updates use RouterOS reset values and preserve zero", async () => {
  await run("update_dns_static", {
    entry_id: "*B",
    unset: ["address-list", "forward-to"],
    disabled: false,
  });
  expect(issued()).toContain('numbers=*B forward-to=0.0.0.0 address-list="" disabled=no');
  await run("update_dns_static", { entry_id: "*A", name: "", regexp: "example", srv_port: 0 });
  expect(issued()).toContain('numbers=*A name="" regexp=example match-subdomain=no srv-port=0');
});

test("static DNS listing requests stable IDs and matches only nonempty patterns", async () => {
  await run("list_dns_static", { regexp_only: true, disabled_only: true });
  expect(issued()).toContain(
    '/ip dns static print detail show-ids where disabled=yes and regexp~"."',
  );
});

test("static DNS never reads an ordinal and retains the created ID if verification fails", async () => {
  const args = { name: "example.test", type: "NXDOMAIN" };
  command.mockResolvedValueOnce("1");
  expect(await run("add_dns_static", args)).toContain("no stable ID");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("*F\nwarning").mockRejectedValueOnce(new Error("offline"));
  expect(await run("add_dns_static", args)).toContain("ID *F. Details unavailable.");
  expect(command.mock.calls[2]?.[0]).toContain("where .id=*F");
});

test("static DNS declines an unverified delete and flags a missing update read-back", async () => {
  command.mockResolvedValueOnce("failure: no response");
  expect(await run("remove_dns_static", { entry_id: "*E" })).toContain("Nothing removed");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("").mockResolvedValueOnce("no such item");
  expect(await run("update_dns_static", { entry_id: "*E", comment: "x" })).toContain(
    "Read-back unavailable",
  );
});

test("IPv6 pools reject invalid lengths, unsupported lists and conflicting clears before writing", async () => {
  const pool = { name: "lan", prefix: "2001:db8::/64", prefix_length: 56 };
  for (const name of ["create_ipv6_pool", "update_ipv6_pool"])
    expect(await run(name, pool)).toContain("prefix_length");
  expect(
    await run("update_ipv6_pool", { name: "lan", from_pool: "isp", unset: ["from-pool"] }),
  ).toContain("both set and clear");
  expect(
    await run("update_ipv6_pool", { name: "lan", unset: ["from_pool", "from-pool"] }),
  ).toContain("repeat");
  expect(command).not.toHaveBeenCalled();
  for (const name of ["create_ipv6_pool", "update_ipv6_pool"])
    expect(await run(name, { ...pool, prefix_length: 64, address_lists: "lab" })).toContain(
      "Cannot verify",
    );
  expect(command.mock.calls.every(([c]) => c.startsWith("/console inspect"))).toBe(true);
});

test("IPv6 pool writes follow one stable id and clear preferred prefix, parent and comment with native values", async () => {
  const name = "lan";
  command
    .mockResolvedValueOnce("child address-lists arg")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F name=lan");
  expect(
    await run("create_ipv6_pool", {
      name,
      prefix: "2001:db8::/64",
      prefix_length: 64,
      address_lists: "leases",
    }),
  ).toContain(".id=*F");
  expect(issued()).toContain("address-lists=leases");
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*F name=lan");
  await run("update_ipv6_pool", { name, unset: ["prefix", "comment"] });
  expect(issued()).toContain('/ipv6 pool set prefix=::/0 comment="" numbers=*F');
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("");
  expect(
    await run("update_ipv6_pool", {
      name,
      new_name: "new",
      prefix: "2001:db8:1::/48",
      unset: ["from_pool"],
    }),
  ).toContain("unverified");
  expect(issued()).toContain('from-pool="" numbers=*F');
  expect(issued()).toContain("where .id=*F and name=new");
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("remove_ipv6_pool", { name: "new" })).toContain("removed successfully");
  expect(issued()).toContain("/ipv6 pool remove numbers=*F");
});

test("IPv6 pool writes stop for a missing or ambiguous target and report uncertain outcomes", async () => {
  const pool = { name: "lan" };
  for (const result of ["", "*A;*B"]) {
    command.mockResolvedValueOnce(result).mockResolvedValueOnce(result);
    expect(await run("update_ipv6_pool", { ...pool, comment: "x" })).toContain("not found");
    expect(await run("remove_ipv6_pool", pool)).toContain("not found");
  }
  expect(issued()).not.toMatch(/pool (set|remove)/);
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("remove_ipv6_pool", pool)).toContain("unverified");
  command.mockResolvedValueOnce("");
  expect(await run("create_ipv6_pool", { ...pool, from_pool: "isp", prefix_length: 64 })).toContain(
    "unverified",
  );
});

test.each([
  ["remove_ipv6_nd", { nd_id: "ether1" }],
  ["update_ipv6_nd", { nd_id: "ether1", mtu: 1400 }],
  ["remove_ipv6_nd_prefix", { prefix_id: "2001:db8::/64" }],
  ["remove_ipv6_neighbor", { neighbor_id: "fe80::1" }],
  ["get_ipv6_neighbor", { neighbor_id: "fe80::1" }],
  ["get_ipv6_nd", { nd_id: "ether1" }],
] as const)("%s refuses ambiguous matches without acting on a list", async (name, args) => {
  command.mockResolvedValueOnce("*F;*D");
  expect(await run(name, args)).toContain("ambiguous");
  expect(command).toHaveBeenCalledOnce();
  expect(issued()).toMatch(/^:put \[\/ipv6 (?:nd(?: prefix)?|neighbor) find where /);
});
test.each([
  ["remove_ipv6_nd_prefix", "prefix_id", "2001:db8::/64", "nd prefix"],
  ["remove_ipv6_neighbor", "neighbor_id", "fe80::1", "neighbor"],
])("%s pins removal to the ID found on one link", async (tool, key, selector, path) => {
  command.mockResolvedValueOnce("*B").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run(tool, { [key]: selector, interface: "lan" })).toContain("unverified");
  expect(command.mock.calls[0]?.[0]).toContain('and ([:tostr $"interface"]="lan")');
  expect(command.mock.calls[1]?.[0]).toBe(`/ipv6 ${path} remove numbers=*B`);
  expect(command.mock.calls[2]?.[0]).toBe(`/ipv6 ${path} print count-only where .id=*B`);
  expect(command).toHaveBeenCalledTimes(3);
});
test("advertisement inputs preserve special values and reject truncated timers or invalid combinations", async () => {
  const input = {
    nd_id: "all",
    mtu: "unspecified",
    hop_limit: 255,
    ra_interval: "3s-4s",
    ra_lifetime: "none",
    reachable_time: "unspecified",
  };
  command
    .mockResolvedValueOnce("*1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*10 interface=all");
  expect(await run("update_ipv6_nd", input)).toContain("unverified");
  expect(issued()).toContain("hop-limit=255 mtu=unspecified");
  expect(issued()).toContain('find where ([:tostr $"interface"]="all")');
  for (const args of [
    { mtu: 1279 },
    { mtu: 4294967296 },
    { hop_limit: "256" },
    { ra_interval: "76s-100s" },
    { ra_interval: "3500ms-5s" },
    { ra_delay: "750ms" },
    { ra_lifetime: "9001s" },
    { retransmit_interval: "1.5s" },
    { reachable_time: "3601s" },
    { unset: ["mtu"] },
  ])
    expect(() => parse("update_ipv6_nd", { ...input, ...args })).toThrow();
  expect(() =>
    parse("update_ipv6_nd", {
      ...input,
      mtu: 4294967295,
      hop_limit: "unspecified",
      ra_interval: "1250s-1800s",
    }),
  ).not.toThrow();
  command.mockClear();
  expect(
    await run("add_ipv6_nd", {
      interface: "ether1",
      ra_interval: "0:00:03-0:00:05",
      ra_lifetime: "4s",
    }),
  ).toMatch(/^Error:/);
  expect(
    await run("add_ipv6_nd", { interface: "ether1", advertise_dns: "self", dns: "2001:db8::1" }),
  ).toMatch(/^Error:/);
  expect(await run("update_ipv6_nd", { nd_id: "all", unset: ["dns"], dns: "2001:db8::1" })).toMatch(
    /^Error:/,
  );
  expect(command).not.toHaveBeenCalled();
});
test("ND verifies the saved interval, timer units, zero options and DHCPv6 flags on creation", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("");
  expect(
    await run("add_ipv6_nd", {
      interface: "lan",
      ra_interval: "40s-80s",
      ra_delay: "0",
      ra_lifetime: "5m",
      mtu: 0,
      hop_limit: "000",
      reachable_time: "0s",
      retransmit_interval: "1m",
      ra_preference: "low",
      advertise_dns: true,
      advertise_mac_address: false,
      managed_address_configuration: true,
      other_configuration: false,
      dns: "2001:0db8::1,2001:db8::2",
    }),
  ).toContain("unconfirmed");
  const check = command.mock.lastCall![0];
  for (const field of [
    ".id=*F",
    '[:tostr $"ra-interval"]="40s-1m20s"',
    '[:totime $"ra-delay"]=[:totime "0s"]',
    '[:totime $"ra-lifetime"]=[:totime "300s"]',
    '[:totime $"retransmit-interval"]=[:totime "60s"]',
    '[:tostr $"ra-preference"]="low"',
    '[:tostr $"dns"]="2001:db8::1;2001:db8::2"',
    '[:tostr $"advertise-dns"]="yes" or [:tostr $"advertise-dns"]="true"',
    "and !advertise-mac-address",
    "and managed-address-configuration",
    "and !other-configuration",
  ])
    expect(check).toContain(field);
  for (const field of ["mtu", "hop-limit", "reachable-time"])
    expect(check).toContain(`[:tostr $"${field}"]="unspecified"`);
});

test("ND uses explicit empty lists so 7.17.2 can clear both options and verifies each", async () => {
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*F interface=all");
  expect(await run("update_ipv6_nd", { nd_id: "all", unset: ["dns", "pref64"] })).toContain(
    "successfully",
  );
  expect(issued()).toContain('set pref64="" dns="" numbers=*F');
  for (const key of ["dns", "pref64"])
    expect(command.mock.lastCall![0]).toContain(`[:tostr $"${key}"]=""`);
});
test("6to4 source and prefix lifetimes are checked before adding an advertisement", async () => {
  const base = { interface: "lan", prefix: "2001:db8::/64" };
  for (const extra of [
    { six_to_four_interface: "wan" },
    { valid_lifetime: "1h", preferred_lifetime: "infinity" },
    { valid_lifetime: "1h", preferred_lifetime: "2h" },
  ])
    expect(await run("add_ipv6_nd_prefix", { ...base, ...extra })).toMatch(/^Error:/);
  expect(() => parse("add_ipv6_nd_prefix", { ...base, valid_lifetime: "1200ms" })).toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(
    await run("add_ipv6_nd_prefix", { ...base, prefix: "::/64", six_to_four_interface: "wan" }),
  ).toContain("complete name");
  expect(issued()).toBe("/interface print count-only where name=wan");
});
test("ND prefix reads verify equivalent durations, infinite lifetime and the full prefix", async () => {
  const base = {
    interface: "lan",
    prefix: "2001:0db8:20::/64",
    valid_lifetime: "4294967295s",
    preferred_lifetime: "7200s",
  };
  expect(() => parse("add_ipv6_nd_prefix", { ...base, prefix: "2001:db8:20::1/64" })).toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("");
  expect(await run("add_ipv6_nd_prefix", base)).toContain("unconfirmed");
  const check = command.mock.lastCall?.[0];
  expect(check).toContain('prefix="2001:db8:20::/64"');
  expect(check).toContain("valid-lifetime=infinity");
  expect(check).toContain('[:totime $"preferred-lifetime"]=[:totime "7200s"]');
});

test("the neighbor and ND lists preserve exact and negated filters", async () => {
  await run("list_ipv6_neighbors", {
    print_mode: "brief",
    show_ids: true,
    interface_filter: "lan",
    vrf: "main",
    exact_address: "fe80::1",
    router: false,
    dynamic: "no",
  });
  expect(issued()).toContain(
    'brief show-ids where ([:tostr $"interface"]="lan") ([:tostr $"vrf"]="main") address="fe80::1" !router dynamic=no',
  );
  await run("list_ipv6_nd_prefixes", {
    exact_prefix: "none",
    six_to_four_interface: "none",
    dynamic: false,
  });
  expect(issued()).toContain('where ([:tostr $"6to4-interface"]="none") prefix="none" !dynamic');
  expect(await run("list_ipv6_nd", { disabled_only: true, disabled: false })).toMatch(/^Error:/);
  expect(await run("list_ipv6_neighbors", { router_only: true, router: "no" })).toMatch(/^Error:/);
  expect(await run("list_ipv6_nd_prefixes", { dynamic_only: true, dynamic: false })).toMatch(
    /^Error:/,
  );
  expect(command).toHaveBeenCalledTimes(2);
});

test("DNS seconds and milliseconds reject silent truncation for edits and resets", async () => {
  for (const patch of [
    { cache_max_ttl: "1.5s" },
    { address_list_extra_time: "10ms" },
    { query_server_timeout: "0s" },
    { query_total_timeout: "500us" },
    { doh_timeout: "4294967296ms" },
  ]) {
    expect(() => parse("set_dns_servers", patch)).toThrow();
    const properties = Object.fromEntries(
      Object.entries(patch).map(([k, v]) => [k.replaceAll("_", "-"), v]),
    );
    expect(await run("reset_routeros_properties", { menu: "/ip/dns", properties })).toContain(
      "Error:",
    );
  }
  for (const tool of ["add_dns_static", "update_dns_static", "add_dns_regexp"])
    expect(() =>
      parse(tool, {
        name: "lab",
        entry_id: "*1",
        regexp: "example",
        ttl: "250ms",
        address: "192.0.2.1",
      }),
    ).toThrow();
  expect(() => parse("add_dns_regexp", { regexp: "example", address: "invalid" })).toThrow();
  expect(() =>
    parse("set_dns_servers", {
      servers: ["192.0.2.1@blue", "2001:db8::1"],
      doh_timeout: "0s",
      query_server_timeout: "1ms",
      query_total_timeout: "4294967295ms",
      cache_max_ttl: "4294967295s",
    }),
  ).not.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("DNS resets refuse ambiguous payloads and accidental enablement before preview", async () => {
  const reset = (menu: string, properties: Record<string, unknown>) =>
    run("reset_routeros_properties", { menu, id: "*A", properties });
  for (const p of [
    { name: "lab" },
    { disabled: true, type: "A", text: "data" },
    { disabled: false, "mx-preference": 65536 },
    { disabled: true, name: "lab", regexp: "other" },
    { disabled: true, ttl: "1250ms" },
  ])
    expect(await reset("/ip/dns/static", p)).toContain("Error:");
  for (const p of [
    { name: "lab", disabled: true },
    { name: "lab", "dns-servers": "192.0.2.1" },
    { name: "lab", disabled: true, "doh-servers": "https://lab.test/dns-query" },
  ])
    expect(await reset("/ip/dns/forwarders", p)).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
test("DNS readback checks the payload even if the entry ID exists", async () => {
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("name=lab.test")
    .mockResolvedValueOnce("found\nv=lab.test\nv=192.0.2.2");
  expect(await run("add_dns_static", { name: "lab.test", address: "192.0.2.1" })).toContain(
    "unconfirmed for ID *F (address)",
  );
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("name=lab.test")
    .mockResolvedValueOnce("found\nv=\nv=00:01:00");
  expect(await run("update_dns_static", { entry_id: "*F", forward_to: "", ttl: "60s" })).toContain(
    "updated successfully",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("remove_dns_static", { entry_id: "*F" })).toContain("removal unconfirmed");
});

test("regexp replacement clears only the incompatible subdomain flag and checks the result", async () => {
  const patch = { regexp: "^r[.]test$", address: "192.0.2.1", match_subdomain: true };
  expect(await run("add_dns_static", patch)).toContain("literal name");
  expect(await run("update_dns_static", { entry_id: "*A", ...patch })).toContain("literal name");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("regexp=lab")
    .mockResolvedValueOnce("found\nv=");
  expect(await run("update_dns_static", { entry_id: "*A", name: "", regexp: "lab" })).toContain(
    "updated successfully",
  );
  expect(command.mock.calls[0]?.[0]).toContain("match-subdomain=no");
  expect(command.mock.calls[2]?.[0]).toContain("!match-subdomain");
});
