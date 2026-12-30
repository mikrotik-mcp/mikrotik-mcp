import { beforeEach, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import { ipSettingsTools } from "../src/tools/ip-settings";
import { tunnelTools } from "../src/tools/tunnels";
import { interfaceTools } from "../src/tools/interfaces";
import { systemTools } from "../src/tools/system";
import { networkToolTools } from "../src/tools/network-tools";
import { firewallRuleCounters } from "../src/tools/firewall-rule-counters";
import { firewallMangleTools } from "../src/tools/firewall-mangle";
import { firewallFilterTools } from "../src/tools/firewall-filter";
import { firewallNatTools } from "../src/tools/firewall-nat";
import { firewallRawTools } from "../src/tools/firewall-raw";
import { addressListTools } from "../src/tools/address-list";
import { ipAddressTools } from "../src/tools/ip-address";
import { pppTools } from "../src/tools/ppp";
import { schedulerTools } from "../src/tools/scheduler";
import { dedicatedToolHintForCommand } from "../src/tools/raw-command";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };

beforeEach(() => {
  command.mockReset();
  command.mockResolvedValue("");
});

test("get_ip_settings and update_ip_settings", async () => {
  const getTool = ipSettingsTools.find((t) => t.name === "get_ip_settings")!;
  const updTool = ipSettingsTools.find((t) => t.name === "update_ip_settings")!;
  command.mockResolvedValueOnce("ipv4-fasttrack-active: yes");
  expect(await getTool.handler({} as never, ctx)).toContain("ipv4-fasttrack-active: yes");
  expect(command).toHaveBeenCalledWith("/ip settings print", ctx);

  expect(await updTool.handler({} as never, ctx)).toBe("No updates specified.");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("allow-fast-path: yes");
  const out = await updTool.handler(
    { allow_fast_path: true, rp_filter: "loose", tcp_syncookies: true } as never,
    ctx,
  );
  expect(out).toContain("allow-fast-path: yes");
  expect(command).toHaveBeenCalledWith(
    "/ip settings set rp-filter=loose tcp-syncookies=yes allow-fast-path=yes",
    ctx,
  );
});

test("get_connection_tracking_settings", async () => {
  const tool = ipSettingsTools.find((t) => t.name === "get_connection_tracking_settings")!;
  command.mockResolvedValueOnce("enabled: auto\nmax-entries: 262144");
  const out = await tool.handler({} as never, ctx);
  expect(out).toContain("max-entries: 262144");
  expect(command).toHaveBeenCalledWith("/ip firewall connection tracking print", ctx);
});

test("update_gre_tunnel modifies MTU and allow-fast-path", async () => {
  const tool = tunnelTools.find((t) => t.name === "update_gre_tunnel")!;
  expect(await tool.handler({ name: "gre-nl2" } as never, ctx)).toBe("No updates specified.");
  command.mockResolvedValueOnce("").mockResolvedValueOnce('name="gre-nl2" mtu=1476');
  const out = await tool.handler(
    { name: "gre-nl2", mtu: 1476, allow_fast_path: true } as never,
    ctx,
  );
  expect(out).toContain("mtu=1476");
  expect(command.mock.calls.map(([c]) => c)).toEqual([
    '/interface gre set [find name="gre-nl2"] allow-fast-path=yes mtu=1476',
    '/interface gre print detail where name="gre-nl2"',
  ]);
});

test("get_interface_stats and monitor_ethernet_interface", async () => {
  const stats = interfaceTools.find((t) => t.name === "get_interface_stats")!;
  const mon = interfaceTools.find((t) => t.name === "monitor_ethernet_interface")!;

  command.mockResolvedValueOnce("name=ether3 tx-queue-drop=0");
  expect(
    await stats.handler({ name: "ether3", detail: true, running_only: false } as never, ctx),
  ).toContain("tx-queue-drop=0");
  expect(command).toHaveBeenCalledWith('/interface print stats-detail where name="ether3"', ctx);

  command.mockResolvedValueOnce("rate: 1Gbps\nfull-duplex: yes");
  expect(await mon.handler({ name: "ether3" } as never, ctx)).toContain("1Gbps");
  expect(command).toHaveBeenCalledWith('/interface ethernet monitor "ether3" once', ctx);
});

test("get_system_cpu", async () => {
  const tool = systemTools.find((t) => t.name === "get_system_cpu")!;
  command.mockResolvedValueOnce("0 cpu0 12% 3% 0%");
  expect(await tool.handler({} as never, ctx)).toContain("cpu0");
  expect(command).toHaveBeenCalledWith("/system resource cpu print", ctx);
});

test("ping supports do_not_fragment flag", async () => {
  const tool = networkToolTools.find((t) => t.name === "ping")!;
  command.mockResolvedValueOnce("sent=4 received=4");
  await tool.handler(
    { address: "38.244.160.98", count: 4, size: 1472, do_not_fragment: true } as never,
    ctx,
  );
  expect(command).toHaveBeenCalledWith(
    "/ping 38.244.160.98 count=4 size=1472 do-not-fragment",
    ctx,
    expect.objectContaining({ maxMs: expect.any(Number) }),
  );
});

test("get_firewall_rule_counters supports chain and action filters", async () => {
  command.mockResolvedValueOnce(".id=*1 chain=forward action=fasttrack-connection packets=100");
  const out = await firewallRuleCounters.handler(
    { family: "ipv4", table: "filter", chain: "forward", action: "fasttrack-connection" } as never,
    ctx,
  );
  expect(out).toContain("fasttrack-connection");
  expect(command.mock.calls[0]?.[0]).toContain(
    '/ip firewall filter print stats as-value where chain="forward" action="fasttrack-connection"',
  );
});

test("list_mangle_rules and list_filter_rules support show_ids and comment_filter", async () => {
  const mangle = firewallMangleTools.find((t) => t.name === "list_mangle_rules")!;
  const filter = firewallFilterTools.find((t) => t.name === "list_filter_rules")!;

  command.mockResolvedValueOnce("*1 chain=prerouting");
  await mangle.handler(
    {
      chain_filter: "prerouting",
      comment_filter: "fast-mangle",
      show_ids: true,
      disabled_only: false,
      invalid_only: false,
      dynamic_only: false,
    } as never,
    ctx,
  );
  expect(command).toHaveBeenCalledWith(
    '/ip firewall mangle print show-ids where chain=prerouting comment~"fast-mangle"',
    ctx,
  );

  command.mockResolvedValueOnce("*2 chain=forward");
  await filter.handler(
    {
      chain_filter: "forward",
      comment_filter: "fasttrack",
      show_ids: true,
      disabled_only: false,
      invalid_only: false,
      dynamic_only: false,
    } as never,
    ctx,
  );
  expect(command).toHaveBeenCalledWith(
    '/ip firewall filter print detail show-ids where chain=forward comment~"fasttrack"',
    ctx,
  );
});

test("dedicatedToolHintForCommand suggests dedicated tools for raw CLI paths", () => {
  expect(dedicatedToolHintForCommand("/ip/firewall/mangle/print terse")).toContain(
    "list_mangle_rules",
  );
  expect(dedicatedToolHintForCommand("/ip/settings/print")).toContain("get_ip_settings");
  expect(dedicatedToolHintForCommand("/interface/gre/set gre-nl2 mtu=1476")).toContain(
    "update_gre_tunnel",
  );
  expect(dedicatedToolHintForCommand("/ping 1.1.1.1 count=4 do-not-fragment")).toContain("ping");
  expect(dedicatedToolHintForCommand("/ppp/aaa/print detail")).toContain("get_ppp_aaa");
  expect(dedicatedToolHintForCommand("/system/script/environment/print detail")).toContain(
    "list_script_environment",
  );
  expect(dedicatedToolHintForCommand('/log/print where message~"oom"')).toContain("get_logs");
  expect(dedicatedToolHintForCommand(":put [/system clock get time]")).toContain(
    "read_routeros_settings",
  );
});

test("get_ppp_aaa, update_ppp_aaa, and get_ppp_active service_filter/detail", async () => {
  const getAaa = pppTools.find((t) => t.name === "get_ppp_aaa")!;
  const updAaa = pppTools.find((t) => t.name === "update_ppp_aaa")!;
  const active = pppTools.find((t) => t.name === "get_ppp_active")!;

  command.mockResolvedValueOnce("use-radius: yes\naccounting: yes");
  expect(await getAaa.handler({} as never, ctx)).toContain("use-radius: yes");
  expect(command).toHaveBeenCalledWith("/ppp aaa print", ctx);

  expect(await updAaa.handler({} as never, ctx)).toBe("No updates specified.");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("use-radius: yes\ninterim-update: 5m");
  expect(await updAaa.handler({ use_radius: true, interim_update: "5m" } as never, ctx)).toContain(
    "interim-update: 5m",
  );
  expect(command).toHaveBeenCalledWith("/ppp aaa set use-radius=yes interim-update=5m", ctx);

  command.mockResolvedValueOnce("name=ali service=ovpn");
  await active.handler({ service_filter: "ovpn", detail: true } as never, ctx);
  expect(command).toHaveBeenCalledWith('/ppp active print detail where service="ovpn"', ctx);
});

test.each(["list_ppp_profiles", "list_ppp_secrets", "get_ppp_active"])(
  "%s treats name punctuation literally and handles rejected reads",
  async (name) => {
    const tool = pppTools.find((t) => t.name === name)!;
    const service = name !== "list_ppp_profiles";
    const args = { name_filter: "lab.user+1[2]", ...(service ? { service_filter: "pppoe" } : {}) };
    command.mockResolvedValueOnce("").mockResolvedValueOnce("failure: denied");
    await tool.handler(args as never, ctx);
    const expected = String.raw`where name~"lab\\.user\\+1\\[2\\]"`;
    expect(command.mock.calls[0]?.[0]).toContain(
      expected + (service ? ' and service="pppoe"' : ""),
    );
    expect(await tool.handler(args as never, ctx)).toMatch(/^Error:/);
  },
);

test("list_script_environment and remove_script_environment", async () => {
  const listEnv = schedulerTools.find((t) => t.name === "list_script_environment")!;
  const rmEnv = schedulerTools.find((t) => t.name === "remove_script_environment")!;

  command.mockResolvedValueOnce('name="aliLock" value="false"');
  expect(await listEnv.handler({ name_filter: "ali" } as never, ctx)).toContain("aliLock");
  expect(command).toHaveBeenCalledWith(
    '/system script environment print detail where name~"ali"',
    ctx,
  );

  for (const found of ["*A;*B", "*C", "failure"]) {
    command.mockResolvedValueOnce(found);
    expect(await rmEnv.handler({ name: "aliLock", id: "*A" } as never, ctx)).toMatch(/^Error:/);
  }
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" remove "))).toBe(false);
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await rmEnv.handler({ name: "aliLock" } as never, ctx)).toContain("removed successfully");
  expect(command).toHaveBeenCalledWith(
    ":put [/system script environment find where name=aliLock]",
    ctx,
  );
  expect(command).toHaveBeenCalledWith("/system script environment remove numbers=*A", ctx);
  expect(command).toHaveBeenCalledWith(
    "/system script environment print count-only where .id=*A",
    ctx,
  );
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await rmEnv.handler({ name: "aliLock", id: "*a" } as never, ctx)).toContain("unconfirmed");
});

test("list_address_lists detail/comment_filter and list_nat_rules show_ids/comment_filter", async () => {
  const listAddr = addressListTools.find((t) => t.name === "list_address_lists")!;
  const listNat = firewallNatTools.find((t) => t.name === "list_nat_rules")!;

  command.mockResolvedValueOnce("list=OVPN address=1.2.3.4");
  await listAddr.handler(
    { list_filter: "OVPN", comment_filter: "home", detail: true, dynamic_only: false } as never,
    ctx,
  );
  expect(command).toHaveBeenCalledWith(
    '/ip firewall address-list print detail where list~"OVPN" comment~"home"',
    ctx,
  );

  command.mockResolvedValueOnce("*A chain=dstnat");
  await listNat.handler(
    {
      chain_filter: "dstnat",
      comment_filter: "relay",
      show_ids: true,
      disabled_only: false,
      invalid_only: false,
    } as never,
    ctx,
  );
  expect(command).toHaveBeenCalledWith(
    '/ip firewall nat print show-ids where chain=dstnat comment~"relay"',
    ctx,
  );
});

test("IPv4 firewall raw full CRUD and tunnel update tools", async () => {
  const listRaw = firewallRawTools.find((t) => t.name === "list_raw_rules")!;
  command.mockResolvedValueOnce("0 *1 chain=prerouting action=drop");
  await listRaw.handler(
    {
      chain_filter: "prerouting",
      comment_filter: "ddos",
      show_ids: true,
      disabled_only: false,
    } as never,
    ctx,
  );
  expect(command).toHaveBeenCalledWith(
    '/ip firewall raw print terse show-ids where chain=prerouting comment~"ddos"',
    ctx,
  );

  for (const name of [
    "create_raw_rule",
    "get_raw_rule",
    "update_raw_rule",
    "remove_raw_rule",
    "move_raw_rule",
    "enable_raw_rule",
    "disable_raw_rule",
  ]) {
    expect(firewallRawTools.some((t) => t.name === name)).toBe(true);
  }

  const updIpip = tunnelTools.find((t) => t.name === "update_ipip_tunnel")!;
  const updEoip = tunnelTools.find((t) => t.name === "update_eoip_tunnel")!;
  const updVxlan = tunnelTools.find((t) => t.name === "update_vxlan_tunnel")!;
  expect(await updIpip.handler({ name: "ipip1" } as never, ctx)).toBe("No updates specified.");
  expect(await updEoip.handler({ name: "eoip1" } as never, ctx)).toBe("No updates specified.");
  expect(await updVxlan.handler({ name: "vxlan1" } as never, ctx)).toBe("No updates specified.");
});

test("update_connection_tracking_settings, list_firewall_connections, and update_ip_address", async () => {
  const updCt = ipSettingsTools.find((t) => t.name === "update_connection_tracking_settings")!;
  const listConn = ipSettingsTools.find((t) => t.name === "list_firewall_connections")!;
  const updIp = ipAddressTools.find((t) => t.name === "update_ip_address")!;

  expect(await updCt.handler({} as never, ctx)).toBe("No updates specified.");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("enabled: auto");
  await updCt.handler({ enabled: "auto", loose_tcp_tracking: false } as never, ctx);
  expect(command).toHaveBeenCalledWith(
    "/ip firewall connection tracking set enabled=auto loose-tcp-tracking=no",
    ctx,
  );

  command.mockResolvedValueOnce("42");
  expect(
    await listConn.handler(
      { protocol_filter: "tcp", fasttrack_only: true, count_only: true, limit: 50 } as never,
      ctx,
    ),
  ).toBe("FIREWALL CONNECTIONS COUNT: 42");
  expect(command).toHaveBeenCalledWith(
    '/ip firewall connection print count-only where protocol="tcp" fasttrack=yes',
    ctx,
  );

  command
    .mockResolvedValueOnce("*1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("comment=lan");
  await updIp.handler({ address_id: "*1", comment: "lan" } as never, ctx);
  expect(command).toHaveBeenCalledWith("/ip address set numbers=*1 comment=lan", ctx);
});
