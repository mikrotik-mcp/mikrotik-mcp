import { utils } from "ssh2";
import { inspectPublicKey } from "../src/ssh/public-key";
import { missingBgp7172 } from "../src/core/routeros-v6";
import { primeCapabilities } from "../src/core/capability-cache";
import { unknownCapabilities } from "../src/core/capability";
import { parseVersion } from "../src/core/firmware-lifecycle";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MikrotikConfigSchema } from "../src/config";
import type { ToolContext } from "../src/core/context";
import { getConfig, setConfig } from "../src/core/runtime";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(command: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));

const menus = new Map<string, string>([
  ["bridge", "/interface bridge"],
  ["ip-address", "/ip address"],
  ["ip-pool", "/ip pool"],
  ["dhcp", "/ip dhcp-server"],
  ["dns", "/ip dns"],
  ["ipv6-firewall-filter", "/ipv6 firewall filter"],
  ["ipv6-firewall-nat", "/ipv6 firewall nat"],
  ["ipv6-firewall-mangle", "/ipv6 firewall mangle"],
  ["ipv6-firewall-raw", "/ipv6 firewall raw"],
  ["firewall-filter", "/ip firewall filter"],
  ["firewall-nat", "/ip firewall nat"],
  ["firewall-mangle", "/ip firewall mangle"],
  ["wireguard", "/interface wireguard"],
  ["queue", "/queue"],
  ["users", "/user"],
  ["ipv6-address", "/ipv6 address"],
  ["ipv6-dhcp-client", "/ipv6 dhcp-client"],
  ["ipv6-dhcp-relay", "/ipv6 dhcp-relay"],
  ["ipv6-dhcp-server", "/ipv6 dhcp-server"],
  ["ipv6-firewall-address-list", "/ipv6 firewall address-list"],
  ["ipv6-nd", "/ipv6 nd"],
  ["ipv6-pool", "/ipv6 pool"],
  ["ipv6-route", "/ipv6 route"],
  ["routing-id", "/routing id"],
  ["routing-table", "/routing table"],
  ["routing-rule", "/routing rule"],
  ["routing-filter", "/routing filter"],
  ["routing-bfd", "/routing bfd"],
  ["routing-bgp", "/routing bgp"],
  ["routing-ospf", "/routing ospf"],
  ["routing-rip", "/routing rip"],
  ["routing-pimsm", "/routing pimsm"],
  ["routing-igmp-proxy", "/routing igmp-proxy"],
  ["address-list", "/ip firewall address-list"],
  ["ip-dhcp-client", "/ip dhcp-client"],
  ["ipsec", "/ip ipsec"],
  ["radius", "/radius"],
  ["l2tp", "/interface l2tp"],
  ["pptp", "/interface pptp"],
  ["sstp", "/interface sstp"],
  ["openvpn", "/interface ovpn"],
  ["traffic-flow", "/ip traffic-flow"],
  ["queue-interface", "/queue interface"],
  ["switch-port", "/interface ethernet switch port"],
  ["switch-rule", "/interface ethernet switch rule"],
  ["dot1x-server", "/interface dot1x server"],
  ["dot1x-client", "/interface dot1x client"],
  ["disk", "/disk"],
  ["scheduler", "/system scheduler"],
  ["logging", "/system logging"],
  ["system", "/system"],
  ["system-config", "/system"],
  ["ip-service", "/ip service"],
  ["ip-ssh", "/ip ssh"],
  ["ip-cloud", "/ip cloud"],
  ["certificate", "/certificate"],
  ["ppp", "/ppp"],
  ["user-manager", "/user-manager"],
  ["tool-graphing", "/tool graphing"],
  ["tool-mac-server", "/tool mac-server"],
  ["tool-romon", "/tool romon"],
  ["tool-sms", "/tool sms"],
  ["tool-traffic-generator", "/tool traffic-generator"],
  ["tool-traffic-monitor", "/tool traffic-monitor"],
  ["tool-sniffer", "/tool sniffer"],
  ["queue-interface", "/queue interface"],
]);

/** Supply parseable, non-sensitive arguments only; no router connection exists in this suite. */
const sshKey = utils.generateKeyPairSync("ed25519").public;
function argsFor(shape: z.ZodRawShape): Record<string, unknown> | null {
  const schema = z.toJSONSchema(z.object(shape)) as {
    required?: string[];
    properties?: Record<string, { type?: string; enum?: unknown[]; default?: unknown }>;
  };
  const input: Record<string, unknown> = {};
  for (const key of schema.required ?? []) {
    const property = schema.properties?.[key];
    if (!property) return null;
    if (property.default !== undefined) continue;
    if (property.enum?.length) input[key] = property.enum[0];
    else if (property.type === "boolean") input[key] = key === "confirm";
    else if (property.type === "integer" || property.type === "number") input[key] = 1;
    else if (property.type === "string") {
      input[key] = /(?:^id$|_id$|^rule_id$|^entry_id$)/.test(key)
        ? "*A"
        : /(?:network|prefix|subnet)/.test(key)
          ? "192.0.2.0/24"
          : /(?:^address$|_address$|^ip$|^server$)/.test(key)
            ? "192.0.2.1"
            : /^(?:interface|in_interface|out_interface)$/.test(key)
              ? "ether1"
              : key === "password"
                ? "fixture-password"
                : "fixture";
    } else return null;
  }
  if ("key" in shape && "username" in shape && "confirm_target" in shape) {
    input.key = sshKey;
    input.confirm_target = JSON.stringify([
      "fixture",
      input.username,
      inspectPublicKey(sshKey)!.fingerprint,
    ]);
  }
  if ("source" in shape && "dont_require_permissions" in shape && !("new_name" in shape))
    input.source = ":nothing";
  if ("common_name" in shape && "pem" in shape) input.common_name = "fixture.test";
  if ("radsec_timeout" in shape && "address" in input)
    Object.assign(input, { address: "192.0.2.1", service: "login", secret: "fixture-secret" });
  if ("code" in shape && "value" in shape && "copy_from" in shape) input.code = 23;
  if ("duid" in input && "iaid" in shape)
    Object.assign(input, { duid: "0x00030001020000000001", iaid: 0 });
  if ("ra_interval" in shape) input.mtu = 1400;
  else if ("comment" in shape) input.comment = "coverage-contract";
  if ("eap_methods" in input && "anonymous_identity" in shape) input.eap_methods = "eap-peap";
  if ("connect_to" in shape && "password" in shape && "user" in shape)
    input.password = "fixture-password";
  if ("new_name" in shape && Object.keys(input).length === 1) input.new_name = "fixture-renamed";
  if ("action" in shape && "chain" in input && input.chain === "srcnat")
    input.action = "masquerade";
  if (input.action === "add-src-to-address-list" || input.action === "add-dst-to-address-list")
    input.address_list = "test";
  const parsed = z.object(shape).safeParse(input);
  return parsed.success ? parsed.data : null;
}

/** Exercise optional RouterOS settings as a second, device-free configuration path. */
function argsWithOptionalSettings(shape: z.ZodRawShape): Record<string, unknown> | null {
  const required = argsFor(shape);
  if (!required) return null;
  const schema = z.toJSONSchema(z.object(shape)) as {
    properties?: Record<string, { type?: string; enum?: unknown[] }>;
  };
  const result = { ...required };
  let added = 0;
  for (const [key, property] of Object.entries(schema.properties ?? {})) {
    if (key in result || key === "device" || key === "preview") continue;
    const candidate = property.enum?.length
      ? property.enum[0]
      : property.type === "boolean"
        ? true
        : property.type === "integer" || property.type === "number"
          ? 1
          : property.type === "string"
            ? /(?:network|prefix|subnet|allowed_address)/.test(key)
              ? "192.0.2.0/24"
              : key === "place_before"
                ? "0"
                : /(?:^address$|_address$|^ip$|_ip$|^server$|_server$)/.test(key)
                  ? "192.0.2.1"
                  : /(?:interface|port_name)/.test(key)
                    ? "ether1"
                    : /(?:timeout|interval|delay|duration)/.test(key)
                      ? "1m"
                      : "fixture"
            : undefined;
    if (candidate === undefined) continue;
    const parsed = z.object(shape).safeParse({ ...result, [key]: candidate });
    if (parsed.success) {
      Object.assign(result, parsed.data);
      added++;
    }
  }
  return added > 0 ? result : null;
}

const opalActivation = {
  id: "*2",
  slot: "nvme1",
  serial: "TEST",
  recovery_verified: true,
  self_encryption_password: "fixture-password",
  confirm_target: "enable *2 nvme1 TEST",
};

const cases = moduleCatalog.flatMap((module) => {
  const menu = menus.get(module.slug);
  if (!menu) return [];
  return module.tools.flatMap((tool) => {
    if (!/^(create|add|set|update|enable|disable|remove)_/.test(tool.name)) return [];
    if (
      [
        "create_basic_firewall_setup",
        "update_switch_port",
        "set_dhcp_client",
        "set_dns_servers",
        "update_igmp_proxy_settings",
        "set_l2tp_server",
        "set_pptp_server",
        "set_sstp_server",
        "set_ovpn_server",
        "set_radius_incoming",
        "set_traffic_flow_settings",
        "set_ip_service",
        "set_ssh_settings",
        "set_ip_cloud",
        "set_user_manager_settings",
        "set_system_clock",
        "set_leds_settings",
        "set_note",
        "set_ntp_server",
        "set_port",
        "set_watchdog",
        "update_sniffer_settings",
        "update_romon",
        "update_sms_settings",
        "update_ppp_aaa",
        "update_user_aaa",
      ].includes(tool.name)
    )
      return [];
    if (!tool.inputSchema) return [];
    const args = argsFor(tool.inputSchema);
    if (!args) return [];
    if (tool.name === "enable_disk_self_encryption") Object.assign(args, opalActivation);
    if (tool.name.includes("_rip_")) {
      delete args.comment;
      if (tool.name === "update_rip_instance") args.update_interval = 30;
    }
    if (tool.name === "add_routing_filter_num_list") args.range = "10-20";
    if (tool.name === "remove_traffic_flow_target") args.numbers = "*A";
    if (tool.name === "set_ntp_client")
      Object.assign(args, { servers: "time.example", vrf: "main" });
    if (tool.name === "add_ipv6_address") args.address = "2001:db8:1::1/64";
    if (tool.name === "add_ipv6_address_list_entry") args.address = "2001:db8::1";
    if (tool.name === "add_ipv6_route")
      Object.assign(args, { dst_address: "2001:db8:2::/64", gateway: "2001:db8:1::1" });
    if (tool.name === "add_igmp_proxy_mfc")
      Object.assign(args, {
        group: "239.1.1.1",
        source: "192.0.2.1",
        upstream_interface: "ether1",
        disabled: true,
      });
    if (tool.name === "update_igmp_proxy_mfc") args.disabled = true;
    if (tool.name === "add_bfd_configuration") args.interfaces = "ether1";
    if (tool.name === "add_pimsm_interface_template") args.instance = "lab";
    if (tool.name === "add_pimsm_rp")
      Object.assign(args, { instance: "lab", address: "192.0.2.1" });
    if (tool.name === "add_bgp_connection") args.remote_address = "192.0.2.2";
    if (tool.name === "add_ipv6_nd") args.interface = "ether1";
    if (tool.name === "add_ipv6_nd_prefix")
      Object.assign(args, { interface: "ether1", prefix: "2001:db8::/64" });
    if (tool.name.startsWith("add_graphing_")) delete args.comment;
    if (tool.name === "add_ipv6_dhcp_client") args.pool_name = "isp-pd";
    if (tool.name === "create_ipv6_pool")
      Object.assign(args, { prefix: "2001:db8::/48", prefix_length: 64 });
    if (tool.name === "update_sstp_client") Object.assign(args, { name: "fixture", port: 8443 });
    if (tool.name === "update_dns_forwarder")
      Object.assign(args, { name: "secondary", dns_servers: ["192.0.2.2"] });
    if (tool.name === "add_dns_forwarder")
      Object.assign(args, { name: "primary", dns_servers: ["192.0.2.1"] });
    if (tool.name === "add_dns_static")
      Object.assign(args, { name: "router.test", address: "192.0.2.1" });
    return [
      {
        name: tool.name,
        menu:
          tool.name === "create_dhcp_pool"
            ? "/ip pool"
            : tool.name.endsWith("_script") || tool.name === "remove_script_environment"
              ? "/system script"
              : menu,
        tool,
        args,
      },
    ];
  });
});

const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };
const initial = getConfig();
beforeEach(() => {
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { fixture: { host: "192.0.2.1", port: 22 } },
      defaultDevice: "fixture",
    }),
  );
  primeCapabilities(ctx.device, { ...unknownCapabilities(), version: parseVersion("7.17.2") });
  command.mockReset();
  command.mockImplementation(async (text) => {
    if (text.includes("/interface sstp-client print as-value proplist=name,port,ciphers")) {
      const write = command.mock.calls.find(([cmd]) =>
        cmd.startsWith("/interface sstp-client set"),
      )?.[0];
      return JSON.stringify([
        {
          ".id": "*A",
          name: "fixture",
          port: write?.includes("port=8443") ? 8443 : 443,
          ciphers: write?.includes("ciphers=") ? "aes256-gcm-sha384" : "aes256-sha",
        },
      ]);
    }
    if (text.includes("/ip dns forwarders print as-value where name=secondary"))
      return '[{".id":"*B","name":"secondary","dns-servers":"192.0.2.2","verify-doh-cert":true}]';
    if (text.includes("/ip dns forwarders print as-value"))
      return command.mock.calls.some(([cmd]) => cmd.includes("/ip dns forwarders add "))
        ? '[{".id":"*A","name":"primary","dns-servers":"192.0.2.1","verify-doh-cert":true}]'
        : "[]";
    if (text.includes("/ip dns forwarders add ")) return "*A";
    if (text.startsWith("/console inspect ") && text.includes("interface,ethernet,switch,rule,"))
      return ["new-vrf", "new-qos-profile", "keep-qos-fields", "cpu-high-priority"]
        .map((name) => `child ${name} arg`)
        .join("\n");
    if (text.startsWith("/console inspect ") && text.includes("ipv6,route,"))
      return `self ${text.includes("ipv6,route,add") ? "add" : "set"} cmd\nchild suppress-hw-offload arg`;
    if (text.startsWith("/console inspect ") && text.includes("ipv6,pool,"))
      return "child address-lists arg";
    if (text.startsWith(":local wanted ") && text.includes("/interface list print as-value"))
      return '{"*A":"ether1"}';
    if (text.startsWith(":put [/routing igmp-proxy interface find where interface=")) return "*A";
    if (text.startsWith(":put ([:len [/interface find where ")) return "1";
    if (text.startsWith(":put [/interface bridge port find where ")) return "*A";
    if (text.includes("bridge port remove numbers=")) return "removed";
    if (text.startsWith(":put [/system script find where")) return "*C";
    if (text === ":put [/user group find where name=read]") return "*1";
    if (text.startsWith(":put [/") && text.endsWith(" find where name=fixture]")) return "*A";
    if (text.includes("value-name=on-alert")) return "true";
    if (text.startsWith(":put [/interface ethernet switch find where")) return "*A";
    if (text.startsWith(":put [/interface ethernet switch get number=")) return "false";
    if (text === "/interface print count-only where name=ether1") return "1";
    if (text.startsWith("/interface print count-only where name=")) return "0";
    if (text.startsWith("/interface ovpn-server print count-only where !dynamic and"))
      return command.mock.calls.some(([cmd]) => cmd.startsWith("/interface ovpn-server add "))
        ? "1"
        : "0";
    if (text.startsWith(":local lhs [/user-manager ")) return "*A";
    if (text === ":put [/ip pool find where name=backup]") return "*B";
    if (text.startsWith(":put [:len [/routing rip keys find where chain=")) return "2";
    if (text.startsWith(":put [:len [/disk find where ")) return "1";
    if (text.includes("/disk set numbers=*2 self-encryption-password=")) return "sent";
    if (text.includes("count-only")) {
      if (
        (text.includes("/ip traffic-flow target print count-only where .id=") &&
          command.mock.calls.some(([cmd]) => cmd.startsWith("/ip traffic-flow target remove "))) ||
        text.includes("/ip pool used ") ||
        text.includes('/ip pool print count-only where ([:tostr $"next-pool"]=[/ip pool get ') ||
        text.includes("/ip pool print count-only where .id=") ||
        text.includes(
          '/ip dhcp-server print count-only where ([:tostr $"address-pool"]=[/ip pool get ',
        ) ||
        text.includes("/user ssh-keys print count-only where fingerprint=") ||
        text.includes('/user print count-only where ([:tostr $"group"]=')
      )
        return "0";
      return "1";
    }
    if (text.endsWith(" mount-filesystem]")) return "true";
    if (text.includes("/user ssh-keys print as-value where user=fixture"))
      return command.mock.calls.some(([cmd]) => cmd.startsWith("/user ssh-keys import "))
        ? "2:*A,7:fixture,0:,"
        : "";
    if (text.startsWith(":foreach")) return "*A\n*B";
    if (
      text.startsWith(":put [/interface dot1x server find where ") ||
      text.startsWith(":put [/interface dot1x client find where ") ||
      text.startsWith(":put [/ip traffic-flow target find where ") ||
      text.startsWith(":put [/ip address find where ") ||
      text.startsWith(":put [/ipv6 address find where ") ||
      text.startsWith(":put [/ipv6 nd find where ") ||
      text.startsWith(":put [/ipv6 nd prefix find where ") ||
      text.startsWith(":put [/ipv6 dhcp-server binding find where ") ||
      text.startsWith(":put [/ip pool find where ") ||
      text.startsWith(":put [/ipv6 pool find where ") ||
      /^:put \[\/ip(?:v6)? dhcp-(?:server|relay) find where name=/.test(text) ||
      text.startsWith(":put [/ip dhcp-client find where ") ||
      text.startsWith(":put [/ipv6 dhcp-client find where ") ||
      /^:put \[\/ip ipsec (peer|profile|proposal) find where name=/.test(text) ||
      text.startsWith(":put [/queue type find where name=") ||
      text.startsWith(":put [/queue interface find where ") ||
      text.startsWith(":put [/queue simple find where ") ||
      text.startsWith(":put [/queue tree find where ") ||
      text.startsWith(":put ([/queue tree find where ") ||
      text.startsWith(":put [/routing id find where name=") ||
      text.startsWith(":put [/routing table find where name=") ||
      text.startsWith(":put [/routing ospf instance find where name=") ||
      text.startsWith(":put [/routing rip instance find where name=")
    )
      return "*A";
    if (text.startsWith(":put [") && text.includes(" add ")) return "*A";
    if (text.includes(" print")) return "0 name=fixture disabled=no";
    return "";
  });
});
afterEach(() => setConfig(initial));

test("router mutation contract spans independent RouterOS menus", () => {
  expect(cases.length).toBeGreaterThan(70);
  expect(new Set(cases.map((entry) => entry.menu)).size).toBeGreaterThan(10);
});

const dhcpAdds = new Set([
  "add_dhcp_client",
  "add_ipv6_dhcp_client",
  "add_dhcp_alert",
  "create_dhcp_server",
  "create_ipv6_dhcp_server",
  "add_ipv6_dhcp_relay",
]);
test.each(cases)(
  "$name issues a scoped RouterOS write with a confirmation path",
  async ({ tool, args, menu }) => {
    if (args.on_alert) command.mockResolvedValueOnce("*C");
    if (dhcpAdds.has(tool.name) || (tool.name === "update_dhcp_alert" && args.interface))
      command.mockResolvedValueOnce("1");
    const result = await tool.handler(args as never, ctx);
    expect(result).toBeTypeOf("string");
    expect(command).toHaveBeenCalled();
    const issued = command.mock.calls.map(([text]) => text);
    expect(issued.some((text) => text.includes(menu))).toBe(true);
    expect(
      issued.some((text) => /\b(?:add|set|remove|enable|disable|reset|import)\b/.test(text)),
    ).toBe(true);
    expect(command.mock.calls.every(([, target]) => target === ctx)).toBe(true);
  },
);

const optionalCases = cases.flatMap(({ tool, menu }) => {
  if (tool.name === "update_sstp_client")
    return [
      { tool, menu, name: tool.name, args: { name: "fixture", ciphers: "aes256-gcm-sha384" } },
    ];
  if (tool.name === "update_dns_forwarder")
    return [{ tool, menu, name: tool.name, args: { name: "secondary", verify_doh_cert: true } }];
  if (tool.name === "add_dns_forwarder")
    return [
      {
        tool,
        menu,
        name: tool.name,
        args: { name: "primary", dns_servers: ["192.0.2.1"], verify_doh_cert: true },
      },
    ];
  const args =
    tool.name === "add_dns_static" || tool.name === "update_dns_static"
      ? (z.object(tool.inputSchema!).parse({
          entry_id: "*A",
          name: "router.test",
          type: "MX",
          mx_exchange: "mail.test",
          mx_preference: 0,
          ttl: "1h",
          disabled: true,
        }) as Record<string, unknown>)
      : tool.inputSchema && argsWithOptionalSettings(tool.inputSchema);
  if (tool.name === "create_ipsec_identity" || tool.name === "update_ipsec_identity")
    return [
      {
        name: tool.name,
        tool,
        menu,
        args: z.object(tool.inputSchema!).parse({
          id: "*B",
          confirm: true,
          peer: "branch",
          auth_method: "eap",
          eap_methods: "eap-peap,eap-ttls",
          username: "lab",
          password: "fixture",
          disabled: true,
        }) as Record<string, unknown>,
      },
    ];
  if (args && (tool.name === "add_dot1x_server" || tool.name === "update_dot1x_server"))
    delete args.reauth_timeout; // RouterOS accepts either legacy timeout or the 7.25 period, not both.
  if (args) {
    if (tool.name === "create_ipsec_peer" || tool.name === "update_ipsec_peer")
      args.passive = false;
    if (tool.name === "create_ipsec_policy" || tool.name === "update_ipsec_policy")
      args.template = false;
    if (tool.name === "create_queue_type" || tool.name === "update_queue_type")
      return [
        {
          name: tool.name,
          tool,
          menu,
          args: z.object(tool.inputSchema!).parse({
            name: "q",
            kind: "pcq",
            pcq_limit: "64KiB",
            pcq_classifier: "src-address",
          }) as Record<string, unknown>,
        },
      ];
    if (tool.name === "add_script") delete args.owner; // Use the ordinary create path without a preflight lookup.
    if (tool.name === "update_script") delete args.expected_owner; // Guarded owner changes exclude other edits.
    if (tool.name === "create_bridge" || tool.name === "update_bridge") {
      delete args.last_member_interval;
      // The fixture uses 7.17.2, before custom Option 82 templates.
      delete args.dhcp_agent_circuit_id;
      delete args.dhcp_agent_remote_id;
    }
    if (tool.name === "create_vrrp_interface" || tool.name === "update_vrrp_interface")
      delete args.group_master;
    if (tool.name === "add_switch_rule" || tool.name === "update_switch_rule")
      args.confirm_drop = false; // Nonempty redirect destination.
    if (tool.name === "create_filter_rule" || tool.name === "update_filter_rule")
      delete args.hw_offload; // The default accept fixture is not a FastTrack rule.
    if (tool.name === "enable_disk_self_encryption") Object.assign(args, opalActivation);
    if (tool.name === "add_igmp_proxy_mfc" || tool.name === "update_igmp_proxy_mfc") {
      Object.assign(args, {
        group: "239.1.1.1",
        source: "192.0.2.1",
        upstream_interface: "ether1",
        disabled: true,
      });
      delete args.downstream_interfaces;
    }
    if (tool.name === "set_disk") delete args.new_slot; // Slot changes are submitted separately.
    if (tool.name === "add_disk")
      Object.assign(args, {
        type: "ramdisk",
        slot: "member",
        raid_master: "array",
        raid_role: "spare",
      });
    if (tool.name === "create_l2tp_client") args.allow_fast_path = false;
    if (tool.name === "add_bfd_configuration") delete args.match_all; // The fixture supplies selectors.
    if (
      [
        "update_routing_table",
        "update_routing_id",
        "add_routing_rule",
        "update_routing_rule",
      ].includes(tool.name)
    ) {
      delete args.new_name;
      delete args.unset;
      if (tool.name.endsWith("_routing_rule"))
        Object.assign(args, {
          action: "lookup",
          src_address: "192.0.2.0/24",
          dst_address: "198.51.100.0/24",
          interface: "ether1",
          table: "main",
          routing_mark: "main",
        });
      if (tool.name === "update_routing_id")
        Object.assign(args, {
          id: "192.0.2.1",
          select_dynamic_id: "only-vrf,lowest",
          select_from_vrf: "main",
        });
    }
    if (tool.name === "add_ospf_area") args.type = "nssa";
    if (tool.name === "add_ospf_instance" || tool.name === "update_ospf_instance") {
      for (const key of Object.keys(args))
        if (
          key.startsWith("redistribute_") ||
          key === "distribute_default" ||
          key === "mpls_te_router_id" ||
          key === "new_name" ||
          key === "unset"
        )
          delete args[key];
      Object.assign(args, {
        router_id: "192.0.2.1",
        domain_id: "65011:10",
        mpls_te_area: "0.0.0.0",
        mpls_te_address: "192.0.2.1",
        redistribute: "static,connected",
        version: 2,
      });
    }
    if (tool.name.includes("_rip_")) {
      delete args.comment;
      delete args.router_id;
    }
    if (tool.name === "add_rip_interface_template") {
      args.interfaces = "ether1";
      delete args.passive;
    }
    if (tool.name === "add_logging_rule" || tool.name === "update_logging_rule")
      args.regex_negated = false; // 7.17.2 has no inverse message filter.
    if (tool.name === "add_logging_action") {
      for (const key of Object.keys(args)) delete args[key];
      Object.assign(args, {
        name: "fixture",
        target: "memory",
        memory_lines: 888,
        memory_stop_on_full: true,
      });
    }
    if (tool.name === "update_ip_pool") args.next_pool = "backup";
    if (tool.name === "add_ipv6_nd" || tool.name === "update_ipv6_nd")
      Object.assign(args, {
        comment: undefined,
        interface: "ether1",
        mtu: 1400,
        dns: "2001:db8::1",
        advertise_dns: true,
        unset: undefined,
      });
    if (tool.name === "add_ipv6_nd_prefix")
      Object.assign(args, {
        interface: "ether1",
        prefix: "2001:db8::/64",
        six_to_four_interface: "none",
        valid_lifetime: "1h",
        preferred_lifetime: "30m",
      });
    if (tool.name === "create_ipv6_pool" || tool.name === "update_ipv6_pool")
      Object.assign(args, { prefix: "2001:db8::/48", prefix_length: 64, unset: undefined });
    if (tool.name.startsWith("add_graphing_")) {
      delete args.comment;
      if ("interface" in args) args.interface = "all";
      if ("simple_queue" in args) args.simple_queue = "all";
      args.allow_address = "192.0.2.0/24";
    }
    if (tool.name === "add_ipv6_dhcp_client") args.pool_name = "isp-pd";
    if (tool.name === "add_address_list_entry" || tool.name === "add_ipv6_address_list_entry") {
      delete args.copy_from; // This fixture has no source row.
      Object.assign(args, { dynamic: true, disabled: false, timeout: "10m" });
      if (tool.name === "add_ipv6_address_list_entry") args.address = "2001:db8::1";
    }
    if (tool.name === "add_ipv6_dhcp_binding") {
      delete args.prefix;
      Object.assign(args, {
        duid: "0x00030001020000000001",
        iaid: 0,
        address: "2001:db8::1",
        life_time: "1h",
      });
    }
    if (tool.name === "add_dhcp_client") {
      delete args.host_name;
      delete args.client_id;
    }
    if (tool.name === "add_ipv6_dhcp_relay") delete args.delay_time;
    if (tool.name === "add_bridge_port") {
      delete args.trusted_ipsg;
      delete args.trusted_arp;
      delete args.trusted_dhcpv6;
      delete args.trusted_ra;
    }
    if (tool.name.endsWith("_bgp_connection") || tool.name === "add_bgp_template") {
      for (const key of missingBgp7172["/routing/bgp/connection"])
        delete args[key.replaceAll(/[.-]/g, "_")];
      args.templates = "default";
    }
    if (tool.name.endsWith("_ipv6_raw_rule")) {
      args.action = "jump";
      args.jump_target = "guest";
    }
    if ("address_list_timeout" in args) args.address_list_timeout = "1h";
    if (tool.name === "create_nat_rule" || tool.name === "update_nat_rule") {
      args.action = "same";
      delete args.randomise_ports;
    }
  }
  return args ? [{ name: tool.name, tool, menu, args }] : [];
});

test.each(optionalCases)(
  "$name applies valid optional settings within its RouterOS scope",
  async ({ tool, args, menu }) => {
    if (
      tool.name.endsWith("_routing_rule") ||
      tool.name.includes("_dot1x_") ||
      tool.name.endsWith("_ipv6_pool") ||
      tool.name === "add_ipv6_address" ||
      tool.name === "create_dhcp_network" ||
      dhcpAdds.has(tool.name) ||
      tool.name === "add_ipv6_nd_prefix"
    )
      primeCapabilities(ctx.device, { ...unknownCapabilities(), version: parseVersion("7.26") });
    const minimalArgs = argsFor(tool.inputSchema!);
    if (tool.name.startsWith("add_graphing_")) {
      if (minimalArgs) delete minimalArgs.comment;
    }
    if (!minimalArgs) throw new Error(`No minimal fixture for ${tool.name}`);
    if (dhcpAdds.has(tool.name)) command.mockResolvedValueOnce("1");
    await tool.handler(minimalArgs as never, ctx);
    const minimalIssued = command.mock.calls.map(([text]) => text);
    command.mockClear();
    if (args.on_alert) command.mockResolvedValueOnce("*C");
    if (dhcpAdds.has(tool.name) || (tool.name === "update_dhcp_alert" && args.interface))
      command.mockResolvedValueOnce("1");
    const result = await tool.handler(args as never, ctx);
    expect(result).toBeTypeOf("string");
    const issued = command.mock.calls.map(([text]) => text);
    expect(issued.some((text) => text.includes(menu))).toBe(true);
    expect(
      issued.some((text) => /\b(?:add|set|remove|enable|disable|reset|import)\b/.test(text)),
    ).toBe(true);
    expect(command.mock.calls.every(([, target]) => target === ctx)).toBe(true);
    expect(issued).not.toEqual(minimalIssued);
  },
);
