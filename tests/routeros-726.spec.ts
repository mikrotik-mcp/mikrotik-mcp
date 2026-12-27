import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { dedicatedOperations, snapshotCommands } from "../src/core/routeros-menus";
import { cliToolForQuery } from "../src/core/tool-search";
import { moduleCatalog } from "../src/tools";
import { bindings } from "../src/tools/operations/coverage";

const command = vi.hoisted(() => vi.fn<(text: string) => Promise<string>>());
const version = vi.hoisted(() => ({ major: 7, minor: 26 }));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/capability-cache", () => ({ getCapabilities: async () => ({ version }) }));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };
const tools = new Map(moduleCatalog.flatMap((m) => m.tools).map((t) => [t.name, t]));
async function run(name: string, input: Record<string, unknown>) {
  const tool = tools.get(name)!;
  return tool.handler(z.object(tool.inputSchema!).parse(input) as never, ctx);
}
beforeEach(() => {
  version.minor = 26;
  command.mockReset().mockResolvedValue("1");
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
  expect(bindings("/cmr/vlan/set", [])[0]?.fields).toEqual(
    expect.arrayContaining(["numbers", "vlan-ids", "disabled"]),
  );
  expect(bindings("/interface/macsec/reset-counters", [])[0]?.fields).toEqual(["numbers"]);
  expect(bindings("/cmr/device/unknown", [])).toEqual([]);
  expect(bindings("/cmr/device/upgrade", [])[0]?.fields).toContain("schedule-time");
  expect(bindings("/cmr/device/upgrade", [])[0]?.fields).not.toContain("labels");
  expect(bindings("/task/terminate", [])[0]?.fields).toEqual(["number"]);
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
    "esi=00:00:00:00:00:00:03:33:33:33 lacp-strict=no",
  ],
  [
    "add_dot1x_client",
    { interface: "ether1", eap_methods: "eap-tls", check_certificate: "yes-without-crl" },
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
      thr_fail_count: 0,
    },
    "http-host=example.com http-path=/ready sni=example.com thr-fail-count=0",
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
  await run(tool, input);
  expect(command.mock.calls.map(([line]) => line).join("\n")).toContain(expected);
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
  [
    "/interface/wifi/dashboard/show-logs",
    { authorized_network: true, event: "connected" },
    "interface=*A event=connected proplist=time,event,reason,signal,rx-bytes,tx-bytes without-paging",
  ],
  [
    "/interface/wifi/dashboard/show-clients",
    { authorized_network: true },
    "interface=*A proplist=conn,disconn,fail without-paging",
  ],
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

test("CMR rejects mismatched options, arbitrary hooks and credentials", async () => {
  await expect(
    run("read_routeros_dashboard", { request: { action: "/system/dashboard/show", id: "*A" } }),
  ).rejects.toThrow();
  for (const [menu, key] of [
    ["/cmr/alert", "action.script"],
    ["/cmr/alert", "action.http-headers"],
    ["/cmr/wifi", "security.passphrase"],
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
    { interface: "ether1", eap_methods: "eap-peap", anonymous_identity: "anon" },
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
    { duid: "0x11", prefix: "2001:db8:1::/64" },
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
    { instance: "core", interfaces: "ether1", ptp: true, hello_interval: "3s" },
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
  await run(name, args);
  expect(command.mock.calls[0]?.[0]).toContain(expected);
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
    "afi=ipv6 update-interval=30s",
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
