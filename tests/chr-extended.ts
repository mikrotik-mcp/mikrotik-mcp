/// <reference types="node" />
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { expect, vi } from "vite-plus/test";
import { checkRemaining } from "./chr-remaining";
import { Cmd } from "../src/core/routeros";
import { getConfig, setConfig } from "../src/core/runtime";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeBackup } from "../src/backups/vault";
import { readFile } from "node:fs/promises";
import { uploadFileToDevice } from "../src/core/connector";
import { MikroTikSSHClient } from "../src/ssh/client";
import { invalidateCapabilities } from "../src/core/capability-cache";
import { isV6 as v6, version, reportDir } from "./chr-version";

type Query = (command: string) => Promise<string>;

// SSH can close before the command acknowledgement. Only the subsequent guest
// state (installed packages or the QEMU process exit) establishes success.
export async function power(client: Client, name: "reboot_system" | "shutdown_system") {
  const response = await client.callTool({
    name,
    arguments: { confirm: true, reason: "Power cycle isolated CHR guest" },
  });
  const text = JSON.stringify(response.content);
  if (response.isError)
    expect(text).toMatch(
      /SSH connection closed before command completion|SSH connection lost|SSH channel closed before command completion/i,
    );
  else
    expect(text).toContain(
      name === "reboot_system" ? "Reboot command sent" : "Shutdown command sent",
    );
}
async function installPackages(q: Query, client: Client) {
  const packages = [
    "calea",
    "gps",
    "iot",
    "lora",
    "tr069-client",
    ...(v6 ? ["multicast", "ntp"] : ["container", "dude", "ups", "user-manager", "wireless"]),
  ];
  for (const pkg of packages) {
    const name = `${pkg}-${version}.npk`;
    const bytes = await readFile(`.cache/chr-test/${name}`);
    // The guest can drop a handshake just after boot. Replacing the same package is idempotent.
    await vi.waitFor(() => uploadFileToDevice("chr", name, bytes), {
      timeout: 45000,
      interval: 1500,
    });
  }
  if (v6) await q("/system package enable ipv6");
  await power(client, "reboot_system");
  await vi.waitFor(
    async () => {
      const installed = await q("/system package print");
      for (const pkg of packages) expect(installed).toContain(pkg);
      expect(await q("/ipv6 address print count-only")).toMatch(/^\d+$/);
    },
    { timeout: 300000, interval: 5000 },
  );
  invalidateCapabilities();
}

export function observeCalls(client: Client, names: Set<string>, local: Set<string>) {
  // Observe the real SSH transport. A local validation result cannot establish coverage.
  const ssh = vi.spyOn(MikroTikSSHClient.prototype, "run");
  async function call(
    name: string,
    args: Record<string, unknown> = {},
    expected?: RegExp,
    offline = false,
  ) {
    ssh.mockClear();
    const response = await client.callTool({
      name,
      arguments: { reason: "Exercise isolated CHR fixture", ...args },
    });
    const output = Array.isArray(response.content) ? response.content[0]?.text : "";
    expect(
      response.isError,
      `${name} ${response.isError ? output?.slice(0, 160) : ""}`,
    ).toBeFalsy();
    if (!offline) expect(ssh.mock.calls.length, name).toBeGreaterThan(0);
    expect(output, name).toBeTruthy();
    expect(output, name).not.toMatch(
      /^(?:Error:|Failed to |No updates specified|Dry run)|bad command name|syntax error \(line|expected end of command|not found; no/i,
    );
    if (expected) expect(output, name).toMatch(expected);
    (offline ? local : names).add(name);
    return String(output);
  }
  return { call, ssh };
}

export async function checkExtended(client: Client, q: Query) {
  await installPackages(q, client);
  const names = new Set<string>(["reboot_system"]);
  const local = new Set<string>();
  const original = getConfig();
  const workspace = mkdtempSync(join(tmpdir(), "chr-tools-"));
  vi.stubEnv("MIKROTIK_BACKUP_DIR", workspace);
  vi.stubEnv("MIKROTIK_TEMPLATE_DIR", join(workspace, "templates"));
  const { call, ssh } = observeCalls(client, names, local);
  async function id(find: string) {
    const value = await q(`:put [${find}]`);
    expect(value, find).toMatch(/^\*[0-9a-f]+$/i);
    return value;
  }
  async function setup(command: string) {
    expect(await q(command), command).toBe("");
  }
  try {
    for (const name of [
      "get_system_gps",
      "get_tr069_client",
      "get_dude_status",
      "get_iot_status",
      "list_lora",
      "list_calea_rules",
      "inspect_router_migration",
      "plan_wireless_to_wifi_migration",
      "scan_for_attacks",
      "audit_fleet",
      "audit_remediate",
      "show_system_dashboard",
      "show_interfaces",
      "show_firewall_filter",
      "export_logs",
      "firmware_status",
    ])
      await call(name);
    await call("get_legacy_wireless_info", { topic: "country-list" }, /countries/);
    if (!v6) {
      for (const name of [
        "list_gmp_entries",
        "list_containers",
        "get_container_config",
        "list_container_mounts",
        "get_media_settings",
        "refresh_home_devices",
        "service_routing_inventory",
        "analyze_ovpn_usage",
      ])
        await call(name);
    }
    await call("update_tr069_client", { enabled: false });
    await call("update_system_gps", { enabled: false });
    await call("add_iot_mqtt_broker", { name: "chr-broker2", address: "192.0.2.10" });

    await call("update_dude_settings", { enabled: false });
    await call("list_iot_mqtt_brokers", {}, /chr-broker2/);
    if (!v6) {
      const name = "chr-veth",
        list = "chr-env",
        key = "LAB";
      await call("create_veth_interface", { name });
      await call("remove_veth_interface", { name });
      await call("set_container_config", { registry_url: "https://registry.example.org" });
      await call("add_container_env", { list, key, value: "lab" });
      await call("update_container_env", { list, key, value: "updated", confirm: true });
      expect(await call("list_container_envs", { list }, /LAB/)).not.toContain("updated");
      await call("remove_container_env", { list, key });
      await call("add_container_mount", { name: "labmount", src: "/lab", dst: "/mnt" });
      const mount = await id("/container mounts find");
      await call("update_container_mount", { id: mount, comment: "edited", confirm_target: mount });
      await call("remove_container_mount", { id: mount });
    }
    if (!v6) {
      const name = "chr-um",
        user = name,
        profile = name,
        limitation = name;
      await call("set_user_manager_settings", { enabled: true, use_profiles: true });
      await call("add_user_manager_user", { name, password: "Lab-4776!" });
      await call("get_user_manager_user", { name }, /chr-um/);
      await call("update_user_manager_user", { name, comment: "edited" });
      await call("add_user_manager_profile", { name });
      await call("add_user_manager_limitation", {
        name,
        rate_limit_rx: "1.5MB",
        download_limit: "9007199254740993B",
        reset_counters_interval: "4294967291s",
        reset_counters_start_time: "2026-03-19 09:05:11",
      });
      const cap = await id("/user-manager limitation find where name=chr-um");
      expect(await q(`:put [/user-manager limitation get ${cap} download-limit]`)).toBe(
        "9007199254740993",
      );
      expect(await q(`:put [/user-manager limitation get ${cap} reset-counters-start-time]`)).toBe(
        "2026-03-19 09:05:11",
      );
      expect(await q(`:put [/user-manager limitation get ${cap} reset-counters-interval]`)).toBe(
        "7101w3d6h28m11s",
      );
      await call("add_user_manager_router", {
        name,
        address: "192.0.2.111",
        shared_secret: "chr-lab-secret",
      });
      for (const section of ["profile", "limitation", "router"]) {
        const target = await id(`/user-manager ${section} find where name=chr-um`);
        await call(`update_user_manager_${section}`, {
          id: target,
          confirm: true,
          comment: "edited",
        });
      }
      await call("monitor_user_manager_router", { name });
      await call("add_user_manager_profile_limitation", { profile, limitation });
      await call("assign_user_manager_profile", { user, profile });
      for (const name of [
        "get_user_manager_settings",
        "list_user_manager_user_groups",
        "list_user_manager_users",
        "list_user_manager_profiles",
        "list_user_manager_user_profiles",
        "list_user_manager_routers",
        "list_user_manager_limitations",
        "list_user_manager_sessions",
        "list_user_manager_profile_limitations",
      ])
        await call(name);
      await call("prepare_user_manager_output", {
        request: { action: "report" },
        confirm_target: "report",
      });
      await call("unassign_user_manager_profile", {
        user,
        profile,
        id: await id("/user-manager user-profile find where user=chr-um"),
      });
      await call("save_user_manager_database", { name: "chrdb2", confirm: true });
      await call("get_aaa_section", { slug: "um-users" });
      await call("manage_radius_user_manager", { section: "um-users" });
      await call("set_aaa_settings", { target: "um-settings", fields: { enabled: "no" } });
      await call("aaa_mutate", {
        slug: "um-users",
        op: "add",
        fields: { name: "labuser3", password: "Lab-user77" },
      });
      for (const section of ["user", "profile", "limitation", "router"])
        await call(`remove_user_manager_${section}`, { name });
    }
    {
      const name = "chr-net",
        mac = "02:00:00:00:01:02",
        ip = "192.0.2.9";
      await setup("/interface bridge add name=chr-net");
      await setup("/ip address add address=192.0.2.1/24 interface=chr-net");
      await setup("/ip dhcp-server add name=chr-net interface=chr-net disabled=no");
      await setup(
        "/ip dhcp-server lease add address=192.0.2.9 mac-address=02:00:00:00:01:02 server=chr-net",
      );
      await call("list_dhcp_leases", {}, /192.0.2.9/);
      await call("update_dhcp_lease", {
        id: await id("/ip dhcp-server lease find where address=192.0.2.9"),
        comment: "updated",
        server: name,
        confirm: true,
      });
      await call("get_connected_device", { mac }, /02:00/);
      await call("make_device_static", { mac });
      await call("set_device_label", { mac, label: "lab" });
      await call("set_device_limits", { ip, download_limit: "2M", upload_limit: "1M" });
      await call("set_device_ip", { mac, ip: "192.0.2.10" });
      await call("block_device", { mac });
      expect(
        await q(
          '/ip firewall filter print count-only where comment="mcp-blocked: 02:00:00:00:01:02"',
        ),
      ).toBe("2");
      await call("allow_device", { mac }, /ALLOWED/);
      await call("remove_device_lease", { mac });
      await call("forward_port", {
        external_port: 8080,
        internal_host: ip,
        internal_port: 80,
        wan_interface: "ether1",
        apply: true,
      });
      await call("set_time_policy", {
        name,
        addresses: [ip],
        block_start: "01:00",
        block_end: "03:00",
        apply: true,
      });
      await call("remove_time_policy", { name });
      await call("add_hotspot_user", { name, password: "Lab-4126!", confirm: true });
      await call("update_hotspot_user", {
        id: await id("/ip hotspot user find where name=chr-net"),
        comment: "edited",
        confirm: true,
      });
      if (v6) await call("check_ip_route", { dst_ip: ip, once: true });
      await call("update_detect_internet", { detect_interface_list: "none" });
      await call("update_queue_interface", {
        interface_id: "ether1",
        queue: "only-hardware-queue",
      });
      await call("add_ovpn_binding", { name: "binding-lab", user: name });
      await call("list_ovpn_bindings", { user: name }, /binding-lab/);
      await call("create_lte_apn_profile", { name, apn: "example" });
      await call("remove_lte_apn_profile", { name });
      await call("create_wireless_security_profile", { name, passphrase: "Test-354564!" });
      await call("get_wireless_security_profile", { name });
      await call("remove_wireless_security_profile", { name });
      await setup(
        "/interface pppoe-client add name=chr-pppoe user=lab interface=chr-net disabled=yes",
      );
      await call("monitor_pppoe_client", { name: "chr-pppoe" });
      await setup(
        "/interface ovpn-client add name=chr-ovpn connect-to=192.0.2.9 user=lab disabled=yes",
      );
      await call("monitor_ovpn_client", { name: "chr-ovpn" });

      await setup("/interface eoip add name=chr-eoip remote-address=192.0.2.3 tunnel-id=201");
      await setup("/interface bonding add name=chr-bond slaves=chr-eoip");
      await call("monitor_bonding_interface", { name: "chr-bond" }, /chr-eoip/);
    }
    await call("get_port", { name: "serial0" });
    await setup("/system console disable [find where port=serial0]");
    await call("set_port", { name: "serial0", baud_rate: "115200" });
    await call("add_igmp_proxy_mfc", {
      group: "239.1.1.1",
      source: "192.0.2.9",
      upstream_interface: "chr-net",
      downstream_interfaces: "ether1",
      disabled: true,
      confirm: true,
    });
    const mfc = await id("/routing igmp-proxy mfc find");
    await call("update_igmp_proxy_mfc", { id: mfc, disabled: true, confirm: true });
    await call("remove_igmp_proxy_mfc", { id: mfc, confirm: true });
    if (!v6) {
      await call("add_media_share", {
        path: "pub",
        interface: "chr-net",
        disabled: true,
        confirm: true,
      });
      const share = await id("/ip media find");
      await call("update_media_share", { id: share, friendly_name: "Lab", confirm: true });
      await call("remove_media_share", { id: share, confirm: true });
      await call("add_gmp_entry", {
        interfaces: "chr-net",
        groups: "239.1.1.2",
        disabled: true,
        confirm: true,
      });
      const gmp = await id("/routing gmp find");
      await call("update_gmp_entry", { id: gmp, disabled: true, confirm: true });
      await call("remove_gmp_entry", { id: gmp, confirm: true });
      await setup("/routing pimsm instance add name=chr-rp");
      await call("add_pimsm_rp", { instance: "chr-rp", address: "192.0.2.1" });
      const rp = await id("/routing pimsm static-rp find");
      await call("update_pimsm_rp", { id: rp, disabled: true, confirm: true });
      await call("remove_pimsm_rp", { rp_id: rp });
    }
    {
      const name = "chr-guest";
      await setup("/interface bridge add name=chr-guest");
      await call("build_guest_hotspot", { interface: name, apply: true });
      await call("generate_hotspot_vouchers", { count: 2, batch: "lab01", apply: true });
      await call("list_voucher_batches", {}, /lab01/);
      await call("remove_voucher_batch", { batch: "lab01", apply: true });
      await call("protect_hotspot_login", { apply: true });
      await call("unprotect_hotspot_login", { apply: true });
      await call("export_user_config", { filename: "lab-user" });
      await call("monitor_logs", { duration: 2 });
      await call("add_special_login", { user: "admin", port: "serial0", disabled: true });
      await call("remove_special_login", { user: "admin" });
      await call("add_system_ups", { name, port: "serial0", disabled: true });
      await call("remove_system_ups", { name });
      if (!v6) {
        await setup("/interface wireguard add name=chr-wg listen-port=51780");
        await setup("/ip address add address=198.51.100.1/24 interface=chr-wg");
        await call("onboard_wireguard_user", {
          user: "labwg",
          interface: "chr-wg",
          address: "198.51.100.2/32",
          endpoint: "192.0.2.1:51780",
        });
        await call("expire_wireguard_users");
        await call("revoke_wireguard_user", { user: "labwg" });
      }
    }
    const bridge = await id("/interface bridge find where name=chr-net");
    await call("monitor_routeros_item", { menu: "/interface/bridge", id: bridge });
    await call("run_routeros_service_action", {
      action: "/certificate/crl/flush",
      confirm_action: "/certificate/crl/flush",
    });
    if (!v6)
      await call("describe_routeros_fields", {
        menu: "/interface/bridge/settings",
        operation: "set",
        live: true,
      });
    await call(
      "read_fleet",
      { targets: ["chr"], tool: "get_system_resources" },
      /SYSTEM RESOURCES/,
    );
    await call("explain_section", { section: "identity" }, /Device/);
    const target = "192.0.2.1",
      dimensions = ["interfaces", "routing", "resources"];
    await call("diagnose_home_internet", { client: "192.0.2.9", target }, /192.0.2.9/);
    await call("diagnose", { target, dimensions }, /ROOT-CAUSE ANALYSIS/);
    await call("suggest_fix", { target, dimensions }, /FIX SUGGESTIONS/);
    await call(
      "trace_path",
      { target, count: 1, max_hops: 2, use_dns: false },
      /End-to-end: REACHABLE/,
    );
    await call(
      "apply_traffic_shaping",
      { classes: [{ name: "labq", target: "198.51.100.35/32", max_limit: "1M/1M" }], apply: true },
      /labq/,
    );
    await call("flush_ipsec_installed_sa", {}, /flushed/);
    await call("get_container_logs", {}, /container/i);
    if (v6) {
      await call(
        "aaa_mutate",
        {
          slug: "radius",
          op: "add",
          fields: { address: "192.0.2.96", secret: "chr-radius-test", service: "ppp" },
        },
        /Created/,
      );
      await call("get_aaa_section", { slug: "radius" }, /radius/);
      await call("manage_radius_user_manager", { section: "radius" }, /radius/);
      await call(
        "set_aaa_settings",
        { target: "radius-incoming", fields: { accept: "no" } },
        /updated/,
      );
    }
    await call("set_leds_settings", { all_leds_off: "never" }, /all-leds-off/);
    await call("set_ip_cloud_advanced", { use_local_address: false });
    await call("set_ip_cloud", { update_time: false }, /update-time: no/);
    await call("wake_on_lan", { mac: "02:00:00:00:00:05", interface: "chr-net" });
    if (!v6)
      await call("quick_sniffer", { interface: "chr-net", seconds: 1, rows: 5, confirm: true });
    await call("start_sniffer", {}, /started/);
    await call("stop_sniffer", {}, /stopped/);
    await call("save_sniffer", { file_name: "fixture.pcap" }, /saved/);
    await setup("/interface bridge add name=chr-client");
    await setup("/ip dhcp-client add interface=chr-client disabled=no");
    await call("renew_dhcp_client", { interface: "chr-client" }, /chr-client/);
    await setup(
      "/ipv6 dhcp-client add interface=chr-client request=prefix pool-name=lab disabled=no",
    );
    const client_id = await id("/ipv6 dhcp-client find where interface=chr-client");
    // Both versions can report a stopped client while the link-local address initializes.
    const ready = () =>
      expect
        .poll(() => q(":put [/ipv6 dhcp-client get [find where interface=chr-client] status]"), {
          timeout: 30000,
          interval: 500,
        })
        .toMatch(/^(searching|bound)/);
    await ready();
    await call("renew_ipv6_dhcp_client", { client_id }, /renew requested/);
    await ready();
    await call("release_ipv6_dhcp_client", { client_id }, /release requested/);
    await call("setup_port_knock", {
      sequence: [13781, 13782, 13783],
      protect_ports: "8091",
      apply: true,
    });
    await call("harden_firewall", {
      preset: "basic",
      apply: true,
      safe_mode: false,
      i_accept_lockout_risk: true,
      trusted_sources: "10.0.2.0/24",
    });
    await call("audit_firewall_hardening");
    await call("remove_firewall_hardening", { apply: true });
    await call("setup_wan_failover", {
      primary_gateway: "192.0.2.2",
      backup_gateways: ["192.0.2.3"],
      apply: true,
    });
    await call("setup_wan_loadbalance", { gateways: ["192.0.2.4", "192.0.2.5"], apply: true });
    expect(await q('/ip route print count-only where comment="wan-ecmp"')).toBe(v6 ? "1" : "2");
    await setup(":global labvar 42");
    await call("remove_script_environment", { name: "labvar" });
    await call("run_routeros_health_check", {
      action: "/system/check-installation",
      maintenance_window: true,
      confirm_target: "/system/check-installation",
    });
    if (v6)
      await call("manage_ldp_neighbor", { action: "add", transport: "192.0.2.5", confirm: true });
    // Safe Mode needs a user without the factory admin's mandatory password prompt.
    const password = crypto.randomUUID();
    await setup(
      new Cmd("/user add")
        .set("name", "chrextra")
        .set("password", password)
        .set("group", "full")
        .build(),
    );
    setConfig({
      ...original,
      devices: { chr: { ...original.devices.chr!, username: "chrextra+ct", password } },
    });
    const offline = (name: string, args: Record<string, unknown>, expected: RegExp) =>
      call(name, args, expected, true);
    const identity = async (value: string) =>
      expect.poll(() => q(":put [/system identity get name]"), { timeout: 20000 }).toBe(value);
    await offline(
      "save_config_template",
      { name: "chr", content: "/system identity set name=chr-template" },
      /Saved template/,
    );
    await offline("list_config_templates", {}, /chr/);
    await call(
      "apply_config_template",
      { name: "chr", devices: ["chr"], apply: true },
      /safe-mode=committed/,
    );
    await identity("chr-template");
    await offline("remove_config_template", { name: "chr" }, /Removed template/);
    const section = "/system identity";
    const before = await call(
      "capture_config_snapshot",
      { section, label: "chr", force: true },
      /Snapshot captured/,
    );
    const snapshot = before.match(/snap_\w+/)![0];
    await offline("list_config_snapshots", {}, new RegExp(`^${snapshot}\\s`, "m"));
    await offline("get_config_snapshot", { id: snapshot }, /chr-template/);
    await call("config_set_baseline", { section, label: "chr" }, /Golden baseline set/);
    const commands = ["/system identity set name=chr-planned"];
    await offline("plan_changes", { commands }, /chr-planned/);
    await call("apply_plan", { commands, confirm: true, use_safe_mode: false }, /APPLY PLAN/);
    await identity("chr-planned");
    await call("diff_config_snapshots", { from: snapshot, to: "live" }, /chr-planned/);
    await call("config_check_drift", { include_logs: false }, /DRIFTED/);
    writeBackup("identity.rsc", await q("/system identity export terse"));
    await call("config_reconcile", { confirm: true }, /Reconciled/);
    await identity("chr-template");
    await call("restore_local_backup", { name: "identity.rsc", confirm: true }, /COMMITTED/);
    await identity("chr-planned");
    await call("config_promote_drift", { label: "promoted" }, /Drift promoted/);
    await offline("remove_config_snapshot", { ids: [snapshot] }, /Removed 1/);
    const backup = await call("create_local_backup", { label: "chr" }, /Saved local backup/);
    const file = backup.match(/'([^']+\.rsc)'/)![1];
    await offline("list_local_backups", {}, /chr/);
    await offline("get_local_backup", { name: file }, /chr-planned/);
    await offline("rename_local_backup", { name: file, new_name: "renamed.rsc" }, /Renamed/);
    await offline("delete_local_backup", { name: "renamed.rsc" }, /Deleted/);
    for (const final of ["commit_transaction", "abort_transaction"]) {
      const txn = await offline("begin_transaction", { devices: ["chr"], label: "lab" }, /opened/);
      const txn_id = txn.match(/txn_\w+/)![0];
      await offline("list_transactions", {}, new RegExp(txn_id));
      await offline(
        "add_transaction_step",
        {
          txn_id,
          target_device: "chr",
          command: `/system identity set name=chr-${final.slice(0, 4)}`,
        },
        /Queued/,
      );
      await offline("get_transaction_status", { txn_id }, /LIVE/);
      await call("verify_transaction", { txn_id }, /PREPARED/);
      await call(final, { txn_id }, final === "commit_transaction" ? /COMMITTED/ : /ABORTED/);
      await identity("chr-comm");
    }
    for (const [tool, finding] of Object.entries({
      harden_kernel_ip_settings: "kernel:rp-filter",
      harden_ssh_service: "ssh:strong-crypto",
      harden_management_plane_exposure: "mgmt:bandwidth-server",
      apply_security_hardening_fixes: "kernel:tcp-syncookies",
      enforce_address_list_blocking: "unenforced_list:port-knock-1",
      bootstrap_ipv6_firewall_baseline: "ipv6_baseline:bootstrap",
      fix_password_policy: "account:min-password-length",
      harden_ip_service_exposure: "service:ftp",
      add_firewall_default_deny: "default_deny:forward",
    })) {
      if (v6 && tool === "fix_password_policy") continue;
      await call(tool, { finding_ids: [finding], confirm: true }, /Applied 1, failed 0/);
    }

    await checkRemaining({ call, offline, q, id, setup });
    await call(
      "schedule_routeros_package",
      { name: "gps", action: "disable", confirm_target: "disable gps" },
      /scheduled for disable/,
    );
    await call(
      "schedule_routeros_package",
      { name: "gps", action: "unschedule", confirm_target: "unschedule gps" },
      /scheduled=""/,
    );
    // /password resolves the literal login. Terminal options (+ct) are not part of the account name.
    const account = { ...getConfig().devices.chr!, username: "chrextra" };
    setConfig({ ...getConfig(), devices: { chr: account } });
    const changed = crypto.randomUUID();
    await call(
      "change_password",
      { old_password: password, new_password: changed },
      /Password changed successfully/,
    );
    setConfig({ ...getConfig(), devices: { chr: { ...account, password: changed } } });
    expect(await q(":put [/system identity get name]")).toBe("chr-roll");
    // Host keys and the binary backup stay inside the disposable disk overlay.
    await call("export_ssh_host_key", { key_file_prefix: "chrhost" }, /private key material/);
    const private_key_file = v6 ? "chrhost_rsa" : "chrhost_rsa.pem";
    await expect
      .poll(
        () => q(new Cmd("/file print count-only where").set("name", private_key_file).build()),
        { timeout: 15000 },
      )
      .toBe("1");
    await call("regenerate_ssh_host_key", {}, /host key regenerated/);
    await identity("chr-roll");
    await call("import_ssh_host_key", { private_key_file }, /host key imported/);
    await identity("chr-roll");
    await call("create_backup", { name: "chrrestore", dont_encrypt: true }, /Backup created/);
    await setup("/system identity set name=before-restore");
    await identity("before-restore");
    await call("restore_backup", { filename: "chrrestore.backup" }, /System will reboot/);
    await vi.waitFor(
      async () => expect(await q(":put [/system identity get name]")).toBe("chr-roll"),
      { timeout: 240000, interval: 4000 },
    );
    mkdirSync(reportDir, { recursive: true });
    writeFileSync(join(reportDir, "workflow-local.json"), JSON.stringify([...local].sort()));
    return names;
  } finally {
    ssh.mockRestore();
    setConfig(original);
    vi.unstubAllEnvs();
    rmSync(workspace, { recursive: true, force: true });
  }
}
