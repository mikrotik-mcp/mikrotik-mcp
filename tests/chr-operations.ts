import { expect, vi } from "vite-plus/test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getConfig, setConfig } from "../src/core/runtime";
import { executeMikrotikCommand } from "../src/core/connector";
import { createContext } from "../src/core/context";
import { Cmd } from "../src/core/routeros";
import { contentSha } from "../src/snapshots/format";
import * as snapshots from "../src/snapshots/store";
import { isV6, version, reportDir } from "./chr-version";
import { mkdirSync, writeFileSync } from "node:fs";

export async function checkOperations(
  mcp: Client,
  query: (cmd: string) => Promise<string>,
  port: number,
) {
  const original = getConfig();
  try {
    const password = crypto.randomUUID();
    const reason = "Exercise isolated CHR operation";
    const user = new Cmd("/user add")
      .set("name", "chrops")
      .set("password", password)
      .set("group", "full")
      .build();
    expect(await query(user)).toBe("");
    const config = {
      ...original,
      flows: { ...original.flows, db: ":memory:" },
      serviceProbes: {
        ...original.serviceProbes,
        targets: {
          guest: {
            kind: "https" as const,
            host: "192.0.2.1",
            addresses: ["192.0.2.1"],
            port: 443,
            path: "/",
          },
        },
      },
      devices: {
        chr: { ...original.devices.chr!, username: "chrops+ct", password },
        peer: { ...original.devices.chr!, port, username: "admin", password: "" },
      },
    };
    setConfig(config);
    const other = async (cmd: string) =>
      (await executeMikrotikCommand(cmd, createContext(undefined, "peer"))).trim();
    await vi.waitFor(
      async () => expect(await other(":put [/system resource get version]")).toContain(version),
      { timeout: 60000, interval: 1000 },
    );
    for (const run of [query, other]) {
      for (const command of [
        "/interface bridge add name=op-lan",
        "/ip address add interface=op-lan address=192.0.2.1/24",
        "/interface vrrp add name=op-vr interface=op-lan vrid=10",
      ]) {
        expect(await run(command)).toBe("");
      }
    }
    for (const command of [
      "/interface bridge add name=op-wan",
      "/ipv6 address add interface=op-lan address=2001:db8:1::1/64 advertise=no",
      "/ipv6 address add interface=op-wan address=2001:db8:2::1/64 advertise=no",
      "/ip pool add name=op-pool ranges=192.0.2.10-192.0.2.20",
      "/ip ipsec policy add action=none src-address=192.0.2.0/24 dst-address=198.51.100.0/24",
      "/ip arp add interface=op-lan address=192.0.2.2 mac-address=AA:BB:CC:DD:EE:FF",
    ]) {
      expect(await query(command)).toBe("");
    }
    const device = "chr",
      mac = "AA:BB:CC:DD:EE:FF",
      ssid = "lab",
      base = { device, bridge: "op-lan", vlan_id: 120, mac },
      session = { session_id: "sample", access_device: device },
      client = "192.0.2.1",
      target = "192.0.2.2";
    const policy = await query(
      ":put [/ip ipsec policy find where src-address=192.0.2.0/24 and dst-address=198.51.100.0/24]",
    );
    expect(policy).toMatch(/^\*[0-9a-f]+$/i);
    const body = await query("/ipv6 address export terse");
    expect(body).toContain("2001:db8:1::1");
    const sha = contentSha(body),
      ts = Date.now(),
      id = `snap_${ts}_${sha.slice(0, 8)}`;
    const store = await snapshots.openSnapshotStore(":memory:");
    store.insert({
      device,
      id,
      ts,
      body,
      sha,
      bytes: Buffer.byteLength(body),
      lines: body.split("\n").length,
    });
    const inputs = {
      audit_routeros_coverage: { menus: ["/ip/address"], snapshot_id: "s1" },
      diff_routeros_capabilities: {
        before: { id: "a", operations: [] },
        after: { id: "b", operations: [{ path: "/ip/address/print" }] },
      },
      audit_vlan_path: {
        vlan_id: 120,
        hops: [{ device, bridge: "op-lan", port: "op-lan", mode: "tagged" }],
      },
      preflight_management_access: {
        plan_id: "p",
        service: "ssh",
        management_source: client,
        port: 22,
        ingress: "op-lan",
        before: {},
        after: { port: 2222 },
      },
      explain_route_selection: { src: client, dst: target, ingress: "op-lan" },
      diagnose_client_access: { client_ip: target },
      diagnose_dual_stack: { service_alias: "guest", vantage_points: ["router"], timeout_ms: 500 },
      measure_path_mtu: {
        target_alias: "guest",
        table: "main",
        min_bytes: 100,
        max_bytes: 120,
        probe_budget: 2,
      },
      diagnose_link_degradation: { local_port: "ether1", sample_seconds: 0.1 },
      detect_l2_instability: {
        min_moves: 1,
        events: [
          { ...base, at: 1, port: "p" },
          { ...base, at: 2, port: "q" },
        ],
      },
      forecast_dhcp_exhaustion: { pool: "op-pool" },
      audit_hardware_offload: { switch: "switch1", bridge: "op-lan" },
      explain_bgp_prefix: { peer: "transit", prefix: "192.0.2.0/24", direction: "in" },
      diagnose_ospf_adjacency: {
        device_a: device,
        device_b: "peer",
        interface_a: "op-lan",
        interface_b: "op-lan",
      },
      audit_vrrp_pair: {
        members: [
          { device, interface: "op-lan" },
          { device: "peer", interface: "op-lan" },
        ],
        vrid: 10,
      },
      audit_evpn_vxlan: { devices: [device, "peer"], vni: 120 },
      verify_wan_recovery: {
        incident_id: "i",
        expected_primary: "p",
        contracts: ["dns"],
        samples: [
          { at: 0, checks: { dns: "fail" } },
          { at: 5000, path: "b", checks: { dns: "pass" } },
        ],
      },
      diagnose_vpn_peer: {
        vpn_type: "ipsec",
        peer_id: policy,
        local_prefix: "192.0.2.0/24",
        remote_prefix: "198.51.100.0/24",
      },
      trace_subscriber_session: {
        ...session,
        from: 0,
        to: 10,
        events: [{ ...session, stage: "radius", at: 1, outcome: "reject" }],
      },
      explain_wifi_provisioning: { radio_mac: mac },
      trace_wifi_roaming: {
        client_mac: mac,
        ssid,
        from: 0,
        to: 200,
        samples: [
          { mac, ssid, at: 100, ap: "b", vlan_id: 2 },
          { mac, ssid, at: 10, ap: "a", vlan_id: 1 },
        ],
      },
      verify_ipv6_filter_policy: {
        config_text: "/ipv6 firewall filter\nadd chain=forward action=drop",
        source: "::/0",
        destination: "2001:db8::1",
      },
      manage_ptp_clock: { action: "remove", id: "*DEAD", confirm: true },
      manage_ptp_port: { action: "remove", id: "*DEAD", confirm: true },
      manage_switch_qos_map: { action: "remove", id: "*DEAD", kind: "ip", confirm: true },
      manage_zerotier_membership: {
        action: "remove",
        id: "*DEAD",
        network: "office",
        zt_address: "0123456789",
        confirm: true,
      },
      manage_switch_tx_queue: {
        id: "*DEAD",
        tx_manager: "tx",
        traffic_class: 2,
        ecn: false,
        confirm: true,
      },
      inspect_switch_acl: { table: "acl" },
      read_gpio_state: { channel: "pin1", kind: "digital" },
      get_routerboard_usb_mode: {},
      inspect_snmp_configuration: { include_access: true },
      analyze_lte_handover: {
        interface: "lte1",
        samples: [
          { interface: "lte1", at: 1, cell: "a", rsrp: -80 },
          { interface: "lte1", at: 2, cell: "b", rsrp: -96 },
        ],
      },
      simulate_packet: {
        src_address: "2001:db8:1::2",
        dst_address: "2001:db8:2::2",
        in_interface: "op-lan",
      },
      trace_round_trip: {
        snapshots: [{ device, id }],
        forward: [{ device, ingress: "op-lan", egress: "op-wan" }],
        reverse: [{ device, ingress: "op-wan", egress: "op-lan" }],
        packet: {
          srcAddress: "2001:db8:1::2",
          dstAddress: "2001:db8:2::2",
          protocol: "udp",
          srcPort: 3000,
          dstPort: 53,
        },
      },
      verify_filter_policy: {
        config_text: "/ipv6 firewall filter\nadd chain=forward action=drop",
        source: "::/0",
        destination: "2001:db8::1",
      },
      inspect_flow_path: {
        client: "2001:db8::1",
        destination: "2001:db8::2",
        protocol: "tcp",
        source_port: 6543,
        destination_port: 443,
        window_seconds: 90,
      },
      compare_home_paths: { tables: ["main"], target: client, goal: "calls" },
      run_failover_drill: {
        target_type: "interface",
        target: "op-wan",
        verify_host: client,
        ping_count: 1,
        confirm: true,
        verify_recovery: true,
      },
      design_network_segment: {
        vlan_id: 120,
        name: "op-test",
        subnet: "198.51.100.0/24",
        gateway: "198.51.100.1",
        internet: false,
        dhcp: false,
        bridge: "op-lan",
        tagged_ports: "op-lan",
        ipv6_gateway: "2001:db8:3::1/64",
        apply: true,
      },
      map_l2_fabric: { devices: [device, "peer"], include_link_quality: true },
    };
    const unavailable = /Target table unavailable|Missing or ambiguous target/;
    const checks: Record<keyof typeof inputs, RegExp> = {
      audit_routeros_coverage: isV6 ? /unknown/ : /ip\/address\/print/,
      diff_routeros_capabilities: /newly observed/,
      audit_vlan_path: /membership observed/,
      preflight_management_access: /blocked/,
      explain_route_selection: /op-lan/,
      diagnose_client_access: /AA:BB:CC:DD:EE:FF/i,
      diagnose_dual_stack: /no answer/,
      measure_path_mtu: /reply/,
      diagnose_link_degradation: /link-ok/,
      detect_l2_instability: /moves/,
      forecast_dhcp_exhaustion: /capacity.{1,8}11/,
      audit_hardware_offload: /resources/,
      explain_bgp_prefix: /op-lan/,
      diagnose_ospf_adjacency: /peer/,
      audit_vrrp_pair: /op-vr/,
      audit_evpn_vxlan: isV6 ? /unknown/ : /VNI absent/,
      verify_wan_recovery: /5000/,
      diagnose_vpn_peer: /selectors_cover.{1,8}true/,
      trace_subscriber_session: /radius/,
      explain_wifi_provisioning: /available/,
      trace_wifi_roaming: /vlan_changed/,
      verify_ipv6_filter_policy: /proved/,
      manage_ptp_clock: unavailable,
      manage_ptp_port: unavailable,
      manage_switch_qos_map: unavailable,
      manage_zerotier_membership: unavailable,
      manage_switch_tx_queue: unavailable,
      inspect_switch_acl: /Unsupported ACL/,
      read_gpio_state: /state/,
      get_routerboard_usb_mode: /USB mode unavailable/,
      inspect_snmp_configuration: /read-access/,
      analyze_lte_handover: /cell_changed/,
      simulate_packet: /live config of chr/,
      trace_round_trip: /op-wan/,
      verify_filter_policy: /proved/,
      inspect_flow_path: /No matching forward export/,
      compare_home_paths: /observed/,
      run_failover_drill: /Connectivity observed after/,
      design_network_segment: /command\(s\) completed/,
      map_l2_fabric: /peer/,
    };
    const outcomes: string[] = [];
    const limited = new Set([
      "inspect_switch_acl",
      "get_routerboard_usb_mode",
      "read_gpio_state",
      "audit_hardware_offload",
      "explain_wifi_provisioning",
      ...(isV6 ? ["audit_routeros_coverage", "audit_evpn_vxlan"] : []),
    ]);
    const offline = new Set([
      "preflight_management_access",
      "diff_routeros_capabilities",
      "detect_l2_instability",
      "verify_wan_recovery",
      "trace_subscriber_session",
      "trace_wifi_roaming",
      "verify_ipv6_filter_policy",
      "analyze_lte_handover",
      "trace_round_trip",
      "verify_filter_policy",
      "inspect_flow_path",
    ]);
    const live = [];
    const order = Object.keys(inputs) as (keyof typeof inputs)[];
    order.unshift(...order.splice(order.indexOf("design_network_segment"), 1));
    const spy = vi.spyOn(snapshots, "openSnapshotStore").mockResolvedValue(store);
    try {
      for (const name of order) {
        const write =
          name.startsWith("manage_") ||
          name === "design_network_segment" ||
          name === "run_failover_drill";
        const reject =
          name.startsWith("manage_") ||
          name === "get_routerboard_usb_mode" ||
          name === "inspect_switch_acl";
        if (name === "inspect_flow_path")
          setConfig({ ...config, devices: { chr: config.devices.chr } });
        const r = await mcp.callTool({
          name,
          arguments: { ...inputs[name], ...(write ? { reason } : {}) },
        });
        if (name === "inspect_flow_path") setConfig(config);
        const text = Array.isArray(r.content) ? String(r.content[0]?.text) : "";
        expect.soft(text, name).toMatch(checks[name]);
        expect.soft(Boolean(r.isError), `${name} ${text.slice(0, 120)}`).toBe(reject);
        if (name === "run_failover_drill")
          await expect
            .poll(() => query(":put [/interface get op-wan disabled]"), { timeout: 20000 })
            .toBe("false");
        if (name === "design_network_segment")
          expect(await query("/ipv6 address print count-only where interface=op-test")).toBe("1");
        const mode =
          reject || limited.has(name) ? "limitation" : offline.has(name) ? "local" : "live";
        outcomes.push(`${name}\t${mode}`);
        if (mode === "live") live.push(name);
      }
      expect(outcomes).toHaveLength(40);
      mkdirSync(reportDir, { recursive: true });
      writeFileSync(`${reportDir}/operations.tsv`, `tool\tmode\n${outcomes.sort().join("\n")}\n`);
      return live;
    } finally {
      spy.mockRestore();
    }
  } finally {
    setConfig(original);
  }
}
