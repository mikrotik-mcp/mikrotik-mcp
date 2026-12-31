/// <reference types="node" />
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { utils } from "ssh2";
import { uploadFileToDevice } from "../src/core/connector";
import { expect } from "vite-plus/test";
import { Cmd } from "../src/core/routeros";
import { getConfig, setConfig } from "../src/core/runtime";
import { isV6 as v6 } from "./chr-version";

interface Lab {
  call: (name: string, args?: Record<string, unknown>, expected?: RegExp) => Promise<string>;
  offline: (name: string, args: Record<string, unknown>, expected: RegExp) => Promise<string>;
  id: (find: string) => Promise<string>;
  q: (command: string) => Promise<string>;
  setup: (command: string) => Promise<void>;
}

export async function checkRemaining({ call, offline, id, q, setup }: Lab) {
  await setup(
    "/ip firewall filter add chain=input action=accept src-address=10.0.2.2 protocol=tcp dst-port=22",
  );
  await setup("/interface bridge add name=gaplan");
  await setup("/ip address add address=203.0.113.1/24 interface=gaplan");
  await setup("/ip kid-control add name=gapkid");
  const kid = await id("/ip kid-control find where name=gapkid");
  await call(
    "pause_routeros_policy",
    {
      id: kid,
      action: "/ip/kid-control/pause",
      minutes: 3,
      confirm_target: `/ip/kid-control/pause ${kid} 3`,
    },
    /Pause accepted/,
  );
  await call(
    "run_routeros_item_action",
    { id: kid, action: "/ip/kid-control/resume", confirm_target: `/ip/kid-control/resume ${kid}` },
    /Request accepted/,
  );
  await setup(":global gapcounter 123");
  const env = await id("/system script environment find where name=gapcounter");
  await call(
    "apply_routeros_row_operation",
    {
      id: env,
      request: { action: "variable", name: "gapcounter", value: "234" },
      confirm_target: `variable ${env} gapcounter 234`,
    },
    /Request accepted/,
  );
  await call(
    "provision_routeros_credential",
    {
      target: { kind: "smb", name: "gapuser" },
      secret: crypto.randomUUID(),
      confirm_menu: "/ip/smb/users",
    },
    /Verified credential/,
  );
  expect((await q(":put [/snmp get enabled]")).trim()).toBe("false");
  expect((await q(":put [:tostr [/snmp get trap-target]]")).trim()).toBe("");
  await setup("/snmp set enabled=yes trap-target=127.0.0.1");
  try {
    await call(
      "check_snmp_health",
      { request: { metric: "test-trap", confirm_configured_receivers: true } },
      /notification submitted/,
    );
    await call(
      "check_snmp_health",
      {
        request: {
          metric: "send-trap",
          confirm_receivers: ["127.0.0.1"],
          oid: "1.3.6.1.2.1.1.5.0",
          type: "integer",
          value: -1,
        },
      },
      /notification submitted/,
    );
  } finally {
    await setup('/snmp set enabled=no trap-target=""');
  }

  expect(await q(":put [/system script environment get [find where name=gapcounter] value]")).toBe(
    "234",
  );
  await setup("/ip dns static add name=first.test address=203.0.113.5");
  await setup("/ip dns static add name=second.test address=203.0.113.5");
  await setup(
    new Cmd("/user add")
      .set("name", "guesty")
      .set("group", "read")
      .set("password", crypto.randomUUID())
      .build(),
  );
  await call(
    "move_routeros_item",
    {
      menu: "/ip/dns/static",
      id: await id("/ip dns static find where name=second.test"),
      before_id: await id("/ip dns static find where name=first.test"),
      confirm: true,
    },
    /order verified/,
  );
  const uid = await id("/user find where name=guesty");
  await call(
    "maintain_router_user",
    {
      action: "expire-password",
      id: uid,
      user: "guesty",
      confirm_target: `expire-password ${uid} guesty`,
    },
    /Request accepted/,
  );
  await call(
    "diagnose_routeros_item",
    {
      action: "/interface/bonding/monitor-slaves",
      id: await id("/interface bonding find where name=chr-bond"),
    },
    /chr-eoip/,
  );
  await call(
    "follow_ipv6_prefix",
    {
      interface: "chr-client",
      list: "gap-prefix",
      hosts: [{ name: "printer", suffix: "::45" }],
      apply: true,
    },
    /Installed/,
  );
  await call("unfollow_ipv6_prefix", { interface: "chr-client", list: "gap-prefix" }, /Cleared/);
  await call(
    "start_packet_capture",
    { interface: "gaplan", receiver_host: "203.0.113.10", port: 33111 },
    /Capture started/,
  );
  await call(
    "mirror_traffic_to_capture",
    {
      receiver_host: "203.0.113.10",
      port: 33111,
      src_address: "203.0.113.99/32",
      chain: "forward",
    },
    /Mirror added/,
  );
  await call("stop_packet_capture", {}, /Capture stopped/);

  // Use a disabled stream. Copy templates only on a separate port with no forwarding path.
  await setup(
    "/tool traffic-generator packet-template add name=gap-template header-stack=mac,ip,udp",
  );
  await call(
    "add_traffic_generator_port",
    { name: "fixture-port", interface: "gaplan", disabled: true },
    /added successfully/,
  );
  await call(
    "add_traffic_generator_stream",
    {
      name: "stream-lab",
      port: "fixture-port",
      tx_template: "gap-template",
      disabled: true,
      packet_size: "128",
      pps: 1,
    },
    /added successfully/,
  );
  await call(
    "remove_traffic_generator_stream",
    { stream_id: await id("/tool traffic-generator stream find where name=stream-lab") },
    /removed successfully/,
  );
  await call(
    "remove_traffic_generator_port",
    { port_id: await id("/tool traffic-generator port find where name=fixture-port") },
    /removed successfully/,
  );
  await setup("/interface bridge add name=mcp-lab comment=approved-offline-fixture");
  await setup("/tool traffic-generator port add name=mcp-bench interface=mcp-lab disabled=no");
  await setup(
    "/tool traffic-generator packet-template add name=lab-selftest port=mcp-bench comment=approved-offline-fixture header-stack=mac",
  );
  const tid = await id("/tool traffic-generator packet-template find where name=lab-selftest");
  await call(
    "copy_lab_traffic_template",
    {
      kind: "standard",
      source_id: tid,
      name: "lab-copy",
      exclusive_lab: true,
      confirm_copy: `standard ${tid} lab-copy`,
    },
    /Verified template/,
  );

  if (v6) {
    await call(
      "add_sigwatch",
      { name: "gap-signals", port: "serial0", signal: "cts", state: "on", disabled: true },
      /pin=8/,
    );
    await call("remove_sigwatch", { name: "gap-signals" }, /removed successfully/);
  } else {
    await call(
      "manage_ldp_mapping",
      {
        direction: "local",
        action: "add",
        dst_address: "203.0.113.0/24",
        label: 101,
        confirm: true,
      },
      /presence verified/,
    );
    await call(
      "manage_ldp_neighbor",
      { action: "add", transport: "203.0.113.11", confirm: true },
      /presence verified/,
    );
    await call("update_media_settings", { thumbnails: "gapmedia" }, /gapmedia/);
    await call("count_container_file_references", { file: "lab.tar" }, /^0/);
    await setup("/file add type=directory name=gap-store");
    await setup("/file add type=directory name=gap-store/private");
    const nas = { name: "gap-nas", address: "203.0.113.66", secret_directory: "gap-store/private" };
    await call("provision_user_manager_router_secret", nas, /Created and verified/);
    await call("provision_user_manager_router_secret", nas, /Verified the existing/);
    await setup("/tool romon set enabled=yes");
    await call(
      "check_local_link_health",
      { request: { action: "romon-count" }, authorized_network: true },
      /observations:/,
    );
    await call(
      "review_routing_filter",
      { request: { operation: "test", regexp: "^65001$", path: [65001] } },
      /result: match/,
    );
    await call("service_routing_address_page", { family: "ipv4", offset: 0 }, /family: ipv4/);
    await call(
      "configure_routeros_list_source",
      {
        action: "/ip/dns/adlist/add",
        url: "https://dns.example.test/gap",
        confirm_target: "/ip/dns/adlist/add dns.example.test",
      },
      /List URL verified/,
    );
    await call("add_disk", { type: "tmpfs", slot: "ramgap", tmpfs_max_size: "4M" }, /added/);
    await call("get_disk", { slot: "ramgap" }, /ramgap/);
    await call("set_disk", { slot: "ramgap", comment: "lab" }, /updated/);
    await call("share_disk", { slot: "ramgap", smb_sharing: false }, /Sharing .*updated/);
    const wg = await id("/interface wireguard find where name=chr-wg");
    await call(
      "transfer_local_vpn_profile",
      {
        request: { action: "wg-export", id: wg, file: "gap.conf" },
        confirm_target: `wg-export ${wg} gap.conf`,
        sensitive_file_approved: true,
      },
      /Export file present/,
    );
    await call("remove_disk", { slot: "ramgap" }, /removed/);
  }
  await call(
    "stage_routeros_service",
    {
      request: {
        menu: "/port/remote-access",
        port: "serial0",
        local_address: v6 ? "unbound" : "203.0.113.1",
        tcp_port: 13337,
        client: "203.0.113.2",
      },
      confirm_menu: "/port/remote-access",
    },
    /Disabled service entry verified/,
  );

  expect(
    await q("/port remote-access print count-only where disabled=yes and tcp-port=13337"),
  ).toBe("1");
  expect(
    await q(":put [/port remote-access get [find where tcp-port=13337] allowed-addresses]"),
  ).toBe("203.0.113.2");
  await maintenance({ call, offline, setup, id, q });
  await operations({ call, offline, id, q, setup });
  await workflows({ call, offline, setup, id, q });
  if (!v6) await serviceRoute({ call, offline, id, q, setup });
  await setup("/interface bridge add name=gapwan");
  await call(
    "design_zone_firewall",
    {
      zones: [
        { name: "lab-a", interfaces: ["gaplan"] },
        { name: "lab-b", interfaces: ["gapwan"] },
      ],
      policies: [{ from: "lab-a", to: "lab-b", action: "accept" }],
      apply: true,
      protect_router: false,
    },
    /safe-mode=committed/,
  );
  await call("remove_zone_firewall", { apply: true }, /Zone firewall removed/);
  await setup("/ip firewall address-list add list=trusted-lab address=10.0.2.2");
  await call(
    "add_port_scan_detection_rules",
    {
      rule_types: ["psd_generic"],
      trusted_list_name: "trusted-lab",
      address_list_name: "gap-det",
      confirm: true,
      confirmed_trusted_list_includes_my_ip: true,
    },
    /safe-mode=committed/,
  );
  await call("create_basic_firewall_setup", {}, /Rule 5 .*Created/);
}
export function uuid(output: string) {
  const match = output.match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i);
  expect(match).toBeTruthy();
  return match![0];
}

async function workflows({ call, offline, setup, id }: Lab) {
  const mac = "02:00:00:11:44:55",
    ip = "203.0.113.44";
  await setup("/ip dhcp-server add interface=gaplan name=gapguest disabled=no");
  await setup(
    "/ip dhcp-server lease add address=203.0.113.44 mac-address=02:00:00:11:44:55 server=gapguest",
  );
  await setup(
    "/interface bridge host add bridge=gaplan interface=gaplan mac-address=02:00:00:11:44:55",
  );
  await call("locate_host_port", { query: mac }, /LOCATED 1/);
  await call("refresh_home_devices", {}, /203.0.113.44/);
  await offline("name_home_device", { mac, name: "lab-printer" }, /lab-printer/);
  await offline("get_home_internet", {}, /lab-printer/);
  const create = {
    name: "gap-set",
    source: "fixture",
    left: ["203.0.113.0/28", "203.0.113.16/28"],
    operation: "union",
  };
  await offline("compose_address_set", create, /203.0.113.0\/27/);
  const addr = uuid(await offline("create_address_set", create, /gap-set/));
  await offline("list_address_sets", {}, /gap-set/);
  if (!v6) {
    await setup("/ip firewall address-list add list=oldgap address=203.0.113.21");
    await setup(
      "/ip firewall filter add chain=input src-address-list=oldgap disabled=yes action=accept comment=gapset",
    );
    const p = await call(
      "preview_address_set",
      {
        id: addr,
        references: [
          {
            table: "filter",
            id: await id("/ip firewall filter find where comment=gapset"),
            field: "src-address-list",
            expected: "oldgap",
          },
        ],
      },
      /plan:/,
    );
    const planId = uuid(p.split("plan:")[1] ?? "");
    await call("apply_address_set", { id: addr, planId, confirm: true }, /state: published/);
  }
  const config = getConfig();
  setConfig({
    ...config,
    serviceProbes: {
      ...config.serviceProbes,
      targets: {
        guest: {
          kind: "tcp",
          host: "127.0.0.1",
          addresses: ["127.0.0.1"],
          port: config.devices.chr!.port,
          path: "/",
        },
      },
    },
  });
  await offline("list_service_probe_targets", {}, /guest/);
  const contract = uuid(
    await offline(
      "create_service_contract",
      { name: "guest", checks: [{ target: "guest" }] },
      /guest/,
    ),
  );
  await offline("list_service_contracts", {}, /guest/);
  setConfig({
    ...getConfig(),
    serviceProbes: { ...getConfig().serviceProbes, scheduled: { chr: [contract] } },
  });

  // This probe opens a TCP socket to CHR from the host, without a RouterOS command.
  await offline("run_service_contract", { id: contract }, /TCP connection established/);
  await offline("audit_service_contracts", {}, /findings/);
  await offline("service_contract_history", { id: contract }, /status: pass/);
  await offline("list_client_flow_candidates", { client: ip }, /candidates/);
  const investigation = uuid(
    await call(
      "create_investigation",
      { client: ip, target: "203.0.113.1", service: "https" },
      /203.0.113.44/,
    ),
  );
  await offline("list_investigations", {}, /203.0.113.44/);
  await offline("get_investigation", { id: investigation }, /203.0.113.44/);
  const test = uuid(
    await offline("create_client_check", { label: "test-guest", minutes: 5 }, /status: open/),
  );
  await offline("list_client_checks", {}, /test-guest/);
  await offline("close_client_check", { id: test }, /status: closed/);
  const since = Date.now() - 60000,
    until = Date.now();
  const bundle = uuid(
    await offline("create_support_bundle", { since, until, includeSnapshots: true }, /id:/),
  );
  await offline("list_support_bundles", {}, /id:/);
  await offline("export_support_bundle", { id: bundle, format: "json" }, /mikrotik-support/);
  await offline("delete_support_bundle", { id: bundle, confirm: true }, /deleted: true/);
  await offline("list_compliance_checks", {}, /COMPLIANCE CHECKS/);
  await offline("list_port_scan_detection_signatures", {}, /psd_generic/);
}

async function maintenance({ call, setup, id, q, offline }: Lab) {
  const key = utils.generateKeyPairSync("rsa", { bits: 2048 }).public;
  await uploadFileToDevice("chr", "key.pub", Buffer.from(key));
  const exists = (name: string) =>
    expect
      .poll(() => q(new Cmd("/file print count-only where").set("name", name).build()), {
        timeout: 15000,
      })
      .toBe("1");
  await exists("key.pub");
  if (!v6) {
    // An empty tar ends with two zero blocks. Check the router's digest independently.
    const emptyTar = Buffer.alloc(1024);
    await uploadFileToDevice("chr", "lab.tar", emptyTar);
    await exists("lab.tar");
    const digest = createHash("sha512").update(emptyTar).digest("hex");
    await call(
      "checksum_container_archive",
      { file: "lab.tar", bytes: 1024 },
      new RegExp(`bytes=1024 sha512=${digest}`),
    );
  }
  await call(
    "set_user_ssh_keys",
    { username: "guesty", key_file: "key.pub", reason: "Verify public key import on isolated CHR" },
    /imported successfully/,
  );
  await call(
    "remove_user_ssh_key",
    { key_id: await id("/user ssh-keys find where user=guesty") },
    /removed successfully/,
  );
  await uploadFileToDevice(
    "chr",
    "guest.rsc",
    Buffer.from("/system identity set name=chr-imported\r\n"),
  );
  await exists("guest.rsc");
  await call("import_configuration", { filename: "guest.rsc" }, /imported successfully/);
  expect(await q(":put [/system identity get name]")).toBe("chr-imported");

  await setup('/system script add name=gapjob source=":delay 1m"');
  await setup(":execute {/system script run gapjob}");
  await call(
    "stop_script_job",
    { job_id: await id("/system script job find where script=gapjob") },
    /no longer running/,
  );
  await setup("/certificate add name=chr-request common-name=lab.example.test");
  await call(
    "request_certificate_operation",
    {
      request: { action: "create", template: "chr-request", key_passphrase: crypto.randomUUID() },
      confirm_target: "create chr-request",
    },
    /Request submitted/,
  );
  await exists("certificate-request.pem");
  await setup(
    "/interface ovpn-client add name=gap-ovpn connect-to=203.0.113.99 user=guest verify-server-certificate=yes disabled=yes",
  );
  await setup("/certificate settings set crl-use=no crl-download=no");
  await call(
    "fix_certificate_crl_policy",
    { finding_ids: ["cert:crl-policy"], confirm: true },
    /Applied 1, failed 0/,
  );
  await setup("/ip dns set allow-remote-requests=yes");
  await call(
    "harden_dns_resolver_exposure",
    { finding_ids: ["dns:remote-requests"], confirm: true },
    /Applied 1, failed 0/,
  );

  // Select only the lab echo request, never a management connection.
  await q("/ping address=203.0.113.99 count=1");
  const connection_id = await id(
    '/ip firewall connection find where protocol=icmp and dst-address~"203.0.113.99"',
  );
  await call(
    "remove_firewall_connections",
    { family: "ipv4", connection_id, confirm: true },
    /selected connection is absent/,
  );
  await setup("/ipv6 address add address=2001:db8:1::1/64 interface=gaplan");
  await expect
    .poll(
      async () => {
        await q("/ping address=2001:db8:1::99 count=1");
        return q("/ipv6 neighbor print count-only where interface=gaplan");
      },
      { timeout: 20000 },
    )
    .toBe("1");
  const neighbor_id = await id("/ipv6 neighbor find where interface=gaplan");
  await call("get_ipv6_neighbor", { neighbor_id }, /2001:db8:1::99/);

  await offline("list_mikrotik_devices", {}, /chr/);
  await offline("get_access_scope", {}, /ACCESS SCOPE/);
  await offline("list_security_advisories", {}, /CVE-/);
  await call("audit_known_vulnerabilities", {}, /on CHR/);

  await offline("plan_vpn_resilience", {}, /test_peer/);
  await offline("get_vlan_segmentation_guide", {}, /VLAN segmentation/);
  await offline("get_routeros_container_guide", {}, /RouterOS container guide/);
  await offline("get_mcp_settings_schema", {}, /json-schema/);
}

async function operations({ call, offline, q, setup }: Lab) {
  const guest = getConfig().devices.chr!;
  expect(guest.host).toBe("127.0.0.1");
  await call(
    "test_ssh_to_host",
    {
      host: guest.host,
      port: guest.port,
      username: guest.username,
      password: guest.password,
      command: "/system resource print",
    },
    /SSH OK/,
  );
  await offline("find_tools", { query: "get_system_resources" }, /get_system_resources/);
  await offline("describe_tool", { name: "get_system_resources" }, /Get System Resources/);
  await call("invoke_tool", { name: "get_system_resources", arguments: {} }, /CHR/);
  await offline("get_mcp_settings", {}, /revision:/);
  await offline("list_router_migrations", {}, /\[\]/);
  await offline("get_recovery_lab", {}, /configured: false/);
  await offline("recovery_lab_inventory", {}, /snapshots/);
  await offline("get_flight_recorder", {}, /recorder:/);
  await offline("correlate_network_events", {}, /groups:/);
  await call("find_orphan_reservations", {}, /occupied/);

  await offline("list_service_routing", {}, /policies:/);
  await offline(
    "parse_routeros_output",
    {
      text: await q("/ip address print detail without-paging"),
      query: { select: ["address", "interface"] },
    },
    /gaplan/,
  );
  await offline(
    "plan_ip_allocation",
    { pool: "203.0.113.0/24", hosts: 20, occupied: ["203.0.113.0/27"] },
    /203\.0\.113\.32\/27/,
  );
  const topology = {
    nodes: ["guest", "exit"],
    links: [{ from: "guest", to: "exit" }],
    exit: "exit",
  };
  await offline("analyze_failure_impact", topology, /state: reached/);
  await offline(
    "generate_lab_topology",
    { ...topology, name: "chrpair", image: v6 ? "routeros:6" : "routeros:7" },
    /mikrotik_ros/,
  );
  const path = join(process.env.MIKROTIK_BACKUP_DIR!, "ssh.json");
  writeFileSync(
    path,
    JSON.stringify({
      version: 1,
      policies: [
        {
          id: "ssh-strong",
          severity: "high",
          description: "Strong SSH encryption",
          match: { section: "/ip/ssh", settings: true },
          assert: { field: "strong-crypto", equals: "yes" },
        },
      ],
    }),
  );
  setConfig({
    ...getConfig(),
    policy: { ...getConfig().policy, paths: [path], includeStarterPack: false },
  });
  await offline("validate_policy_file", { path }, /^VALID/);
  await offline("list_policies", {}, /ssh-strong/);
  await call("run_policy_check", {}, /POLICY CHECK/);
  await offline("explain_policy_finding", { rule_id: "ssh-strong" }, /occurrence/);
  await offline("export_policy_report", { format: "json" }, /summary:/);

  await setup(
    "/ip firewall filter add chain=input action=accept in-interface=gaplan src-address=203.0.113.44 place-before=[:pick [/ip firewall filter find] 0] comment=gap-sim",
  );
  const packet = {
    src_address: "203.0.113.44",
    dst_address: "203.0.113.1",
    protocol: "tcp",
    dst_port: 22,
    in_interface: "gaplan",
  };
  await call(
    "simulate_suite",
    { packets: [{ ...packet, name: "ssh", expect: "accept" }] },
    /1\/1 passed/,
  );
  await call(
    "simulate_change",
    {
      ...packet,
      changes: ["/ip firewall filter add chain=input action=drop protocol=tcp dst-port=22"],
    },
    /no change \(ACCEPT\)/,
  );
  const schedule = { id: "chr-audit" };
  await offline(
    "add_schedule",
    { ...schedule, cron: "0 3 * * *", tool: "firewall_audit", devices: ["chr"] },
    /Scheduled/,
  );
  await offline("list_schedules", {}, /chr-audit/);
  await call("run_schedule_now", schedule, /1 device/);
  await offline("get_audit_timeline", { job_id: schedule.id }, /chr .*ok:/);
  await offline("remove_schedule", schedule, /Removed/);
  const plan = {
    commands: ["/system identity set name=chr-roll"],
    targets: ["chr"],
    strategy: { soakSeconds: 1 },
  };
  await offline("plan_rollout", plan, /1 device/);
  await call("start_rollout", { ...plan, confirm: true }, /COMPLETED/);
  expect(await q(":put [/system identity get name]")).toBe("chr-roll");
  await offline("rollout_status", {}, /No rollouts are in flight/);
  const title = "Lab feedback on version inspection";
  const report = await offline(
    "submit_feedback",
    {
      kind: "docs_gap",
      title,
      detail: "Include guest build in CHR reports.",
      tool_name: "get_system_resources",
    },
    /action: created/,
  );
  const issue = Number(report.match(/\bid: (\d+)/)?.[1]);
  expect(issue).toBeGreaterThan(0);
  await offline("find_feedback", { query: title }, /Lab feedback/);
  await offline(
    "update_feedback",
    {
      id: issue,
      status: "resolved",
      resolution_note: "Covered by isolated guest tests.",
      sync_to_memory: false,
    },
    /status: resolved/,
  );
}

async function serviceRoute({ call, offline, setup }: Lab) {
  await setup("/routing table add name=labexit fib");
  await setup("/ip route add dst-address=0.0.0.0/0 gateway=gaplan routing-table=labexit");
  await setup("/ip dns set allow-remote-requests=yes");
  const id = uuid(
    await offline(
      "create_service_routing",
      {
        name: "labpolicy",
        domain: "*.example.test",
        family: "ipv4",
        dnsLearningConfirmed: true,
        precedence: "before-existing",
        sources: ["203.0.113.0/24"],
        tables: ["labexit"],
        primary: "labexit",
      },
      /labpolicy/,
    ),
  );
  const preview = await call("preview_service_routing", { id, table: "labexit" }, /plan:/);
  const planId = uuid(preview.split("plan:")[1] ?? "");
  await call("apply_service_routing", { id, planId, confirm: true }, /state: active/);
  await call("service_routing_traffic", { id }, /state: ready/);
}
