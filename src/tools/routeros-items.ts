/** Fixed RouterOS table operations. No arbitrary menus, selectors or CLI fragments. */
import { z } from "zod";
import { Cmd, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, defineTool } from "../core/registry";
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
];
