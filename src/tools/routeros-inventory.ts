/** Fixed read projections verified against the RouterOS 7.25.3 extra command tree.
 * Keep CLI fields and scope local. Do not select secrets, scripts or payloads.
 */
import { z } from "zod";
import { Cmd, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";

export const inventoryFields = {
  "/app": "disabled,interface,ip-address,name,network,running,status",
  "/app/network": "invalid,name,network,status",
  "/caps-man/actual-interface-configuration":
    "disabled,dynamic,mac-address,master-interface,mtu,name,radio-mac,running",
  "/caps-man/interface":
    "channel,disabled,dynamic,mac-address,master-interface,mtu,name,radio-mac,running",
  "/caps-man/manager/interface": "default,disabled,dynamic,interface",
  "/certificate/crl": "dynamic,invalid,last-update",
  "/certificate/scep-server/ra": "disabled,name,status",
  "/container/layers": "containers,layer-dir,name,size,type",
  "/disk/btrfs/subvolume": "default,generation,name,read-only",
  "/disk/btrfs/transfer": "bytes,status,type",
  "/file/sync": "disabled,dynamic,invalid,mode,remote-address,status,user",
  "/interface/bridge/msti": "bridge,disabled,dynamic,priority",
  "/interface/bridge/port/mst-override": "disabled,dynamic,interface,priority",
  "/interface/bridge/vlan/mvrp": "bridge,port,vlan-id",
  "/interface/dot1x/server/active": "interface,session-id,vlan-id",
  "/interface/dot1x/server/state": "interface,status",
  "/interface/ethernet/pon": "name,status",
  "/interface/l2tp-ether":
    "actual-mtu,connect-to,disabled,dynamic,local-address,mac-address,mtu,name,running",
  "/interface/lte/esim": "active,interface,name",
  "/interface/macsec": "disabled,interface,mtu,name,profile,running,status",
  "/interface/macsec/profile": "default,name",
  "/interface/vpls": "bridge,disabled,dynamic,mac-address,mtu,name,peer,running",
  "/interface/vxlan/fdb": "interface,mac-address,remote-ip",
  "/interface/vxlan/vteps": "disabled,dynamic,interface,remote-ip",
  "/interface/wifi/aaa": "disabled,name",
  "/interface/wifi/interworking": "authentication-types,disabled,name",
  "/interface/wifi/network": "disabled,max-clients,mode,ssid",
  "/interface/wifi/steering": "disabled,name",
  "/interface/wireless/channels": "band,disabled,frequency,list,name,width",
  "/interface/wireless/connect-list": "disabled,interface,mac-address,ssid",
  "/interface/wireless/interworking-profiles": "authentication-types,name",
  "/interface/wireless/nstreme-dual":
    "disabled,mac-address,mtu,name,running,rx-frequency,tx-frequency",
  "/interface/wireless/wds": "disabled,dynamic,mac-address,master-interface,mtu,name,running",
  "/interface/xfrm": "disabled,mtu,name,running",
  "/iot/bluetooth/advertisers/ad-structures": "name,type",
  "/iot/bluetooth/connections": "direction,name",
  "/iot/bluetooth/connections/async-data": "time,type",
  "/iot/bluetooth/peripheral-devices": "address,last-seen,name",
  "/iot/bluetooth/scanners": "disabled,interval,type",
  "/iot/bluetooth/scanners/advertisements": "address,time",
  "/iot/bluetooth/whitelist": "address,disabled",
  "/iot/lora/channels": "bandwidth,disabled,name,radio,type",
  "/iot/lora/joineui": "name,type",
  "/iot/lora/netid": "name,type",
  "/iot/lora/radios": "disabled,name,type",
  "/iot/mqtt/subscriptions": "qos,topic",
  "/iot/mqtt/subscriptions/recv": "time,topic",
  "/iot/wiliot/bluetooth-traffic": "address,time",
  "/iot/wiliot/mqtt-traffic": "time,topic",
  "/iot/wiliot/servers": "address,name,port",
  "/ip/dhcp-client/option": "code,default,name",
  "/ip/dhcp-server/alert": "disabled,interface,invalid",
  "/ip/dhcp-server/matcher": "address-pool,code,disabled,name,server",
  "/ip/dhcp-server/option": "code,force,name",
  "/ip/dhcp-server/option/sets": "name,options",
  "/ip/dns/adlist": "disabled,match-count,name-count,ssl-verify",
  "/ip/dns/forwarders": "disabled,dns-servers,name,verify-doh-cert",
  "/ip/hotspot/active":
    "address,blocked,bytes-in,bytes-out,domain,limit-bytes-in,limit-bytes-out,login-by,mac-address,packets-in,packets-out,server,uptime,user",
  "/ip/hotspot/host":
    "address,authorized,bridge-port,bytes-in,bytes-out,dynamic,mac-address,packets-in,packets-out,server,static,uptime,vlan-id",
  "/ip/hotspot/ip-binding": "address,blocked,disabled,mac-address,server,type",
  "/ip/hotspot/service-port": "disabled,name",
  "/ip/hotspot/user/profile": "address-list,address-pool,default,name,queue-type,rate-limit",
  "/ip/hotspot/walled-garden/ip":
    "action,disabled,dst-address,dst-address-list,dst-port,invalid,protocol,server,src-address,src-address-list",
  "/ip/ipsec/mode-config": "address,address-pool,connection-mark,default,name,src-address-list",
  "/ip/ipsec/policy/group": "default,interface,name",
  "/ip/nat-pmp/interfaces": "disabled,dynamic,interface,type",
  "/ip/neighbor/lldp": "address,interface,lldp-chassis-id,lldp-port-id,mac-address",
  "/ip/proxy/cache": "action,disabled,dst-address,dst-port,local-port,method,src-address",
  "/ip/proxy/connections": "dst-address,rx-bytes,server,src-address,state,tx-bytes",
  "/ip/proxy/direct": "action,disabled,dst-address,dst-port,local-port,method,src-address",
  "/ip/socks/access": "action,disabled,dst-address,dst-port,src-address,src-port",
  "/ip/socks/connections": "dst-address,src-address,type,user",
  "/ip/socksify": "disabled,dynamic,name,port",
  "/ip/upnp/interfaces": "disabled,dynamic,interface,type",
  "/ipv6/dhcp-client/option": "code,default,name",
  "/ipv6/dhcp-relay/option": "code,default,name",
  "/ipv6/dhcp-relay/routes": "last-seen,prefix",
  "/ipv6/dhcp-server/option/sets": "name,options",
  "/ipv6/nd/proxy": "address,disabled,interface",
  "/mpls/ldp/accept-filter": "disabled,neighbor,prefix,vrf",
  "/mpls/ldp/advertise-filter": "disabled,neighbor,prefix,vrf",
  "/mpls/mangle": "chain,disabled,packets",
  "/mpls/traffic-eng/flow": "label,vrf",
  "/openflow": "disabled,name,version",
  "/openflow/flow": "bytes,packets,version",
  "/openflow/group": "bytes,packets,type",
  "/openflow/meter": "bytes,packets",
  "/openflow/port": "disabled,dynamic,interface,port-id,rx-bytes,rx-packets,tx-bytes,tx-packets",
  "/port/remote-access": "active,channel,disabled,local-address,port,protocol",
  "/routing/bgp/evpn": "disabled,instance,name,vrf",
  "/routing/bgp/vpls": "bridge,disabled,local-pref,name,vrf",
  "/routing/bgp/vpn": "disabled,instance,name,vrf",
  "/routing/filter/chain": "dynamic,name",
  "/routing/filter/community-ext-list": "disabled,list",
  "/routing/filter/community-large-list": "disabled,list",
  "/routing/filter/community-list": "disabled,list",
  "/routing/isis/interface": "dynamic,instance,interface",
  "/routing/ospf/interface": "address,area,cost,disabled,dynamic,interface,priority,state,type",
  "/routing/ospf/static-neighbor": "address,area,disabled",
  "/routing/pimsm/bsr": "address,dynamic,instance,priority,state",
  "/routing/pimsm/bsr/candidate": "address,disabled,instance,priority,state",
  "/routing/pimsm/bsr/rp-candidate": "address,disabled,group,instance,priority",
  "/routing/pimsm/bsr/rp-set": "group,instance",
  "/routing/pimsm/igmp-interface-template": "disabled,instance",
  "/routing/pimsm/interface": "address,dynamic,instance,interface",
  "/routing/pimsm/uib-g": "group,instance",
  "/routing/pimsm/uib-sg": "group,instance",
  "/routing/rip/interface": "address,instance,interface",
  "/routing/rpki/session": "address,expires,group,port,state,version",
  "/routing/stats/step": "name,running,state",
  "/system/backup/cloud": "date,name,size,status",
  "/system/keymat-provider": "disabled,name,type",
  "/system/package/local-update": "name,status,version",
  "/system/package/local-update/update-package-source": "address,user",
  "/system/resource/hardware": "name,owner,speed,type",
  "/tool/calea": "action,bytes,disabled,packets",
  "/tool/netinstall": "disabled,interface,invalid,mac-address,version",
  "/tool/netinstall/devices": "interface,mac-address,state,version",
  "/tool/traffic-generator/packet-template": "interface,name,port,vlan-id",
  "/tool/traffic-generator/raw-packet-template": "dynamic,name,port",
  "/tool/traffic-generator/stats/port": "port,rx-rate,tx-rate",
  "/tool/traffic-generator/stats/raw": "port,rx-rate,tx-rate",
  "/tool/traffic-generator/stats/stream": "rx-rate,tx-rate",
  "/user-manager/attribute": "default,name,value-type",
} as const;
type Menu = keyof typeof inventoryFields;
const menus = Object.keys(inventoryFields) as [Menu, ...Menu[]];

const inventoryInput = {
  menu: z.enum(menus),
  offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(25),
  count_only: z.boolean().default(false),
};
export const inventoryTools: ToolModule = [
  defineTool({
    name: "read_routeros_table",
    title: "Read a RouterOS Inventory Table",
    annotations: READ,
    description:
      "Read one page of selected, non-secret fields and .id values from a supported RouterOS v7 table. Includes bridge MST, VXLAN VTEPs, DNS adlists and forwarders, HotSpot, DHCP options, routing, Wi-Fi, container layers and optional packages. Use the exact slash-separated menu enum. Results are projections, not full configurations. Missing package or device support returns an error.",
    inputSchema: inventoryInput,
    async handler(input, ctx) {
      const a = z.object(inventoryInput).parse(input);
      const fields = inventoryFields[a.menu];
      const path = a.menu.replaceAll("/", " ").trimStart();
      const base = `/${path}`;
      if (a.count_only) {
        const count = await executeMikrotikCommand(
          new Cmd(`${base} print count-only`).build(),
          ctx,
          { maxMs: 10000 },
        );
        if (!/^\d+$/.test(count.trim()))
          return "Error: Count unavailable. Check menu support and permissions.";
        return count.trim();
      }
      const end = a.offset + a.limit;
      const find = new Cmd(`${base} find`).build();
      // Limit rows on the router. An empty "from" needs a guard because it can select all records.
      const read = new Cmd(`${base} print as-value`)
        .set("proplist", fields)
        .raw("from=$page")
        .build();
      const command = new Cmd(
        `:do { :local ids [${find}]; :local page [:pick $ids ${a.offset} ${end}]; :local rows [:toarray ""]; :if ([:len $page]>0) do={ :set rows [${read}] }; :put [:serialize to=json options=json.no-string-conversion value={"rows"=$rows;"total"=[:len $ids]}] }`,
      ).build();
      const raw = await executeMikrotikCommand(command, ctx, { maxMs: 15000 });
      if (looksLikeError(raw))
        return "Error: Inventory unavailable. Verify RouterOS version, package and access.";
      try {
        const result = z
          .object({
            total: z.coerce.number().int().nonnegative(),
            rows: z.array(z.record(z.string(), z.unknown())).max(a.limit),
          })
          .parse(JSON.parse(raw));
        const allowed = new Set([".id", ...fields.split(",")]);
        const rows = result.rows.map((row) =>
          Object.fromEntries(Object.entries(row).filter(([k]) => allowed.has(k))),
        );
        if (
          rows.some((row) => !Object.keys(row).length) ||
          (!rows.length && result.total > a.offset)
        )
          return "Error: Inventory fields unavailable or table changed. Refresh before continuing.";
        return JSON.stringify({
          menu: a.menu,
          total: result.total,
          offset: a.offset,
          next: a.offset + rows.length < result.total ? a.offset + rows.length : null,
          fields: [...allowed],
          rows,
        });
      } catch {
        return "Error: Unrecognized inventory reply. Check RouterOS JSON support.";
      }
    },
  }),
];
