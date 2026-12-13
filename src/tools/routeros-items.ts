import { redactSecrets } from "../utils";
import { listItemIds } from "./_resolve-rule-id";
/** Fixed RouterOS table operations. No arbitrary menus, selectors or CLI fragments. */
import { z } from "zod";
import { Cmd, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { ToolContext } from "../core/context";

const stableId = z
  .string()
  .regex(/^\*[0-9A-Fa-f]+$/)
  .describe("Stable .id from a fresh device listing, never a row number");
function cliMenu(menu: string) {
  return `/${menu.slice(1).replaceAll("/", " ")}`;
}
async function countById(path: string, id: string, ctx: ToolContext, disabled?: boolean) {
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  if (disabled !== undefined) check.raw("and").bool("disabled", disabled);
  const result = (await executeMikrotikCommand(check.build(), ctx)).trim();
  return result === "1" ? 1 : result === "0" ? 0 : null;
}

const stateInput = {
  menu: z.enum([
    "/caps-man/interface",
    "/caps-man/manager/interface",
    "/interface/bridge/msti",
    "/interface/bridge/port/mst-override",
    "/interface/l2tp-ether",
    "/interface/list/member",
    "/interface/macsec",
    "/interface/vpls",
    "/interface/vxlan/vteps",
    "/interface/wifi/aaa",
    "/interface/wifi/access-list",
    "/interface/wifi/interworking",
    "/interface/wifi/network",
    "/interface/wifi/network/radio",
    "/interface/wifi/security",
    "/interface/wifi/steering",
    "/interface/wireless/access-list",
    "/interface/wireless/channels",
    "/interface/wireless/connect-list",
    "/interface/wireless/nstreme-dual",
    "/interface/wireless/wds",
    "/interface/xfrm",
    "/iot/bluetooth/advertisers",
    "/iot/bluetooth/scanners",
    "/iot/bluetooth/whitelist",
    "/iot/lora/channels",
    "/iot/lora/radios",
    "/ip/arp",
    "/ip/dhcp-server",
    "/ip/dhcp-server/alert",
    "/ip/dhcp-server/matcher",
    "/ip/dns/adlist",
    "/ip/dns/forwarders",
    "/ip/firewall/service-port",
    "/ip/hotspot/ip-binding",
    "/ip/hotspot/service-port",
    "/ip/hotspot/walled-garden/ip",
    "/ip/nat-pmp/interfaces",
    "/ip/proxy/cache",
    "/ip/proxy/direct",
    "/ip/reverse-proxy",
    "/ip/socks/access",
    "/ip/socksify",
    "/ip/traffic-flow/target",
    "/ip/upnp/interfaces",
    "/ipv6/nd/proxy",
    "/mpls/ldp/accept-filter",
    "/mpls/ldp/advertise-filter",
    "/mpls/mangle",
    "/openflow",
    "/openflow/port",
    "/routing/bgp/evpn",
    "/routing/bgp/vpls",
    "/routing/bgp/vpn",
    "/routing/filter/community-ext-list",
    "/routing/filter/community-large-list",
    "/routing/filter/community-list",
    "/routing/ospf/interface",
    "/routing/ospf/static-neighbor",
    "/routing/pimsm/bsr/candidate",
    "/routing/pimsm/bsr/rp-candidate",
    "/routing/pimsm/igmp-interface-template",
    "/routing/rip/keys",
    "/system/logging",
  ]),
  id: stableId,
  enabled: z.boolean(),
  confirm: z.boolean(),
};
const moveInput = {
  menu: z.enum([
    "/caps-man/access-list",
    "/caps-man/provisioning",
    "/interface/bridge/filter",
    "/interface/bridge/nat",
    "/interface/bridge/port",
    "/interface/wifi/access-list",
    "/interface/wifi/provisioning",
    "/interface/wireguard/peers",
    "/interface/wireless/access-list",
    "/interface/wireless/channels",
    "/interface/wireless/connect-list",
    "/ip/dns/static",
    "/ip/hotspot/ip-binding",
    "/ip/hotspot/walled-garden",
    "/ip/hotspot/walled-garden/ip",
    "/ip/ipsec/policy",
    "/ip/proxy/cache",
    "/ip/proxy/direct",
    "/ip/socks/access",
    "/ip/tftp",
    "/ip/vrf",
    "/mpls/interface",
    "/mpls/ldp/accept-filter",
    "/mpls/ldp/advertise-filter",
    "/queue/simple",
    "/radius",
    "/routing/bfd/configuration",
    "/routing/bgp/evpn",
    "/routing/filter/community-ext-list",
    "/routing/filter/community-large-list",
    "/routing/filter/community-list",
    "/routing/filter/num-list",
    "/routing/filter/rule",
    "/routing/filter/select-rule",
    "/routing/isis/interface-template",
    "/routing/ospf/interface-template",
    "/routing/pimsm/igmp-interface-template",
    "/routing/pimsm/interface-template",
    "/routing/rule",
  ]),
  id: stableId,
  before_id: stableId,
  confirm: z.boolean(),
};
const monitorInput = {
  menu: z.enum([
    "/interface/bridge",
    "/interface/bridge/msti",
    "/interface/bridge/port",
    "/interface/bridge/port/mst-override",
    "/interface/l2tp-client",
    "/interface/l2tp-ether",
    "/interface/l2tp-server",
    "/interface/macsec",
    "/interface/ovpn-server",
    "/interface/ppp-client",
    "/interface/ppp-server",
    "/interface/pppoe-server",
    "/interface/pptp-client",
    "/interface/pptp-server",
    "/interface/sstp-client",
    "/interface/sstp-server",
    "/interface/vpls",
    "/interface/wireless/nstreme-dual",
    "/interface/wireless/wds",
    "/ip/dhcp-relay",
    "/ip/traffic-flow",
    "/ipv6/dhcp-relay",
    "/queue",
    "/radius",
    "/radius/incoming",
    "/system/resource",
    "/user-manager",
    "/user-manager/user",
  ]),
  id: stableId.optional(),
};
const singletonMenus = new Set<string>([
  "/ip/traffic-flow",
  "/queue",
  "/radius/incoming",
  "/system/resource",
  "/user-manager",
]);
export const itemTools: ToolModule = [
  defineTool({
    name: "set_routeros_item_enabled",

    title: "Enable or Disable a RouterOS Table Entry",
    annotations: DESTRUCTIVE,
    description:
      "Toggle one entry in a supported menu, including interface lists, Wi-Fi access rules, DNS adlists, DHCP servers, routing and IP services. Confirm the ID, device and menu first. Changes can interrupt connectivity. Checks disabled state before and after the operation.",
    inputSchema: stateInput,
    async handler(input, ctx) {
      const a = z.object(stateInput).parse(input);
      if (!a.confirm) return "Error: Explicit confirmation required.";
      const path = cliMenu(a.menu);
      if ((await countById(path, a.id, ctx)) !== 1) return "Error: Target missing or inaccessible.";
      const previous = await countById(path, a.id, ctx, !a.enabled);
      if (previous === null) return "Error: Could not determine current state.";
      if (previous === 1) return "Entry already in requested state.";
      const write = new Cmd(path + (a.enabled ? " enable" : " disable")).set("numbers", a.id);
      if (looksLikeError(await executeMikrotikCommand(write.build(), ctx)))
        return "Error: RouterOS rejected the state change.";
      return (await countById(path, a.id, ctx, !a.enabled)) === 1
        ? "Entry state verified."
        : "Error: State change unconfirmed. Refresh before retrying.";
    },
  }),
  defineTool({
    name: "move_routeros_item",

    title: "Move a RouterOS Entry Before Another",
    annotations: DESTRUCTIVE,
    description:
      "Reorder one item using two stable IDs from the same supported ordered table. Covers simple queues, DNS static, bridge ports, VRFs, routing rules and filters, IPsec policies, Wi-Fi access lists and more. Can change policy precedence. Verifies adjacency after moving.",
    inputSchema: moveInput,
    async handler(input, ctx) {
      const a = z.object(moveInput).parse(input);
      if (!a.confirm || a.id.toUpperCase() === a.before_id.toUpperCase())
        return "Error: Confirm two distinct IDs.";
      const path = cliMenu(a.menu);
      const position = async () => {
        const ids = (await listItemIds(path, ctx)).map((s) => s.toUpperCase());
        const from = ids.indexOf(a.id.toUpperCase()),
          to = ids.indexOf(a.before_id.toUpperCase());
        if (from < 0 || to < 0) return "missing";
        return from + 1 === to ? "adjacent" : "different";
      };
      const initial = await position();
      if (initial === "missing") return "Error: An ID is missing. Refresh the table.";
      if (initial === "adjacent") return "Order already correct.";
      const cmd = new Cmd(`${path} move`).set("numbers", a.id).set("destination", a.before_id);
      if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
        return "Error: RouterOS rejected the move.";
      return (await position()) === "adjacent"
        ? "New order verified."
        : "Error: Order not confirmed. Inspect before retrying.";
    },
  }),
  defineTool({
    name: "monitor_routeros_item",

    title: "Read one RouterOS monitor snapshot",
    annotations: READ,
    description:
      "Read one bounded monitor once sample. Omit id for /ip/traffic-flow, /queue, /radius/incoming, /system/resource, /user-manager. For all other supported menus provide exactly one .id. For an OpenVPN client use monitor_ovpn_client.",
    inputSchema: monitorInput,
    async handler({ menu, id }, ctx) {
      const path = cliMenu(menu);
      const cmd = new Cmd(`${path} monitor`);
      if (singletonMenus.has(menu)) {
        if (id !== undefined) return "Error: This menu takes no item ID.";
      } else {
        if (!id || (await countById(path, id, ctx)) !== 1)
          return "Error: A unique item ID is required.";
        cmd.set("numbers", id);
      }
      const result = await executeMikrotikCommand(cmd.raw("once").build(), ctx, { maxMs: 10000 });
      return looksLikeError(result) || !result.trim()
        ? "Error: RouterOS returned no usable monitor sample."
        : redactSecrets(result);
    },
  }),
];
