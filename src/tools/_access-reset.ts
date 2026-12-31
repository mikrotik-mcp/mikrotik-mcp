import { createHash, randomBytes } from "node:crypto";
import type { ToolContext } from "../core/context";
import { routerOSDurationNanos } from "../core/routeros-time";
import { legacyMethods, noLegacyKeys, virtualApParent } from "./_wifi-options";
import { vrrpPassword } from "./vrrp";
import { Cmd, quoted } from "../core/routeros";
import { referenceCondition } from "./_row-operation";
import { executeMikrotikCommand } from "../core/connector";
import { ipsecResetTarget } from "./ipsec";
import { diskResetTarget } from "./disk";
import { isPonChange, ponResetEquipment } from "./_pon";
import { instanceAddressFilter, nodeAddress } from "./operations/manage-zerotier-membership";
import { z } from "zod";
import { configChoices } from "./_config-choices";
import { mtuBytes, byteQuota, tlsVersion, dataPath, storedRadiusAddress } from "../core/schema";
import { AllowedMethods, HostUniq, VlanRanges } from "./pppoe";
import {
  ipsecResetFields,
  pppResetFields,
  accessPolicyResetFields,
  linkResetFields,
  ponCredentials,
  chipMenu,
  chipRule,
  chipHost,
  switchResetFields,
  certificateResetFields,
  iotServerResetFields,
  iotRadioResetFields,
  managementResetFields,
  btrfsResetFields,
  legacySecurity,
  dudeResetFields,
  resetFields,
  resetCredentials,
  tunnelResetFields,
} from "../core/routeros-config-fields";

export const syncRule = "/file/sync";
export const serialRule = "/port/remote-access";
export const netinstallRule = "/tool/netinstall";
export const romonPort = "/tool/romon/port";
export const ntpKey = "/system/ntp/key";
export const packageSource = "/system/package/local-update/update-package-source";
export const community = "/snmp/community";
export const mqttBroker = "/iot/mqtt/brokers";
export const mqttSubscription = "/iot/mqtt/subscriptions";
export const modbusRule = "/iot/modbus/security-rules";
export const socksUser = "/ip/socks/users";
export const socksAccess = "/ip/socks/access";
export const socksify = "/ip/socksify";
export const reverseProxy = "/ip/reverse-proxy";
export const smbUser = "/ip/smb/users";
export const smbShare = "/ip/smb/shares";
export const media = "/ip/media";
export const tftp = "/ip/tftp";
export const hotspot = "/ip/hotspot";
export const binding = "/ip/hotspot/ip-binding";
export const garden = "/ip/hotspot/walled-garden";
export const gardenIp = "/ip/hotspot/walled-garden/ip";
export const serverProfile = "/ip/hotspot/profile";
export const userProfile = "/ip/hotspot/user/profile";
export const hotspotUser = "/ip/hotspot/user";
const salt = randomBytes(32).toString("hex");
type Values = Record<string, string | number | boolean>;

const gardenNote =
  "Reset a disabled rule only. Repeat server if set, disabled=true, action and all conditions to retain. Omitted conditions can broaden access. Review before enabling.";
const pppClientNote =
  "Repeat the disabled client's name, user, profile, endpoint, authentication, routing, DNS and dialing choices with disabled=true. Supply ppp_password separately. Include default-route-distance only when adding a route. ";
/** A name-only service can be verified now but disappear when The Dude reloads its database. */
export function dudeServiceNote(menu: string) {
  return menu === "/dude/service"
    ? " On CHR 7.26rc4, standalone service rows disappeared on database reload. Verify the device association in The Dude."
    : "";
}
const scriptGrants = new Set([
  "ftp",
  "password",
  "policy",
  "read",
  "reboot",
  "romon",
  "sensitive",
  "sniff",
  "test",
  "write",
]);
export const accessWarnings: Readonly<Record<string, string>> = {
  "/system/keymat-provider":
    "Repeat the disabled provider's name and type with disabled=true and key-size. For HKDF supply hkdf-hash and a separate replacement hkdf_secret. For QKD supply all five qkd-* settings and use the exact client certificate name. Use edit_routeros_item to change type.",
  "/disk":
    "Back up first. Repeat slot, type, disabled=true, backing store, geometry and current shares on a disabled, unmounted disk without dependents, active swap or Opal. For a RAID member keep the master, role and healthy status with the entire array disabled. Supply configured credentials separately. Omitted mount settings can revert to defaults. Use set_disk for one change.",
  [chipMenu]:
    "This can interrupt every port immediately. Keep independent management access. Repeat the chip name and switch-all-ports when present. Specify cpu-flow-control when supported. Only none is allowed for mirror-source and mirror-target. Use a targeted update on chips with additional settings.",
  [chipHost]:
    "A static host is active immediately. Repeat switch, ports, mac-address, vlan-id, share-vlan-learned and drop exactly. Set mirror, copy-to-cpu and redirect-to-cpu to false. Dynamic entries cannot be reset.",
  [chipRule]:
    "Repeat switch, ports and disabled=true on a disabled static ACL. Re-enter every match and action to retain. Omitted filters can broaden access. Empty new-dst-ports requires confirm_drop=true and drops packets. Mirroring and CPU redirection can only be disabled.",
  "/system/script":
    "Repeat the current name and specify policy (empty to clear), dont-require-permissions=false, script_source and confirm_scripts=true. Stop active jobs and review all automatic callers. Omitted owner and comment can persist. Use empty strings to clear them.",
  "/interface/lte":
    "Use a disabled, idle static LTE interface. Repeat name, disabled=true, the current APN profile (full apn-profiles list before 7.26) and any master. Set allow-roaming and sms-read to false. Disable the parent first. Physical modems must have no children. Replace any PIN and startup configuration separately using sim_pin and modem_init. Review omitted network and band settings before enabling.",
  "/interface/wireless":
    "Repeat name, mac-address, mode, ssid and wireless-protocol on a disabled radio outside CAP control. Supply disabled=true, allow-sharedkey=false and wps-mode=disabled. Repeat the parent for a virtual AP, or country and frequency-mode=regulatory-domain on a physical radio without virtual interfaces. Repeat a WPA2/AES profile unless using pure Nv2. Supply replacement Nv2 keys separately. Omitted settings can change VLANs, client isolation, channels and transmit power. Review before enabling.",
  [legacySecurity]:
    "Reset only an unused, non-default dynamic-keys profile with no WPA1 or static keys. Repeat name, WPA2 authentication, AES-CCM ciphers, disable-pmkid and management protection. Supply replacement wifi_passphrase for PSK, mschapv2_password for PEAP or EAP-TTLS-MSCHAPv2 and management_protection_key for allowed or required protection. Omitted settings revert to defaults.",
  ...Object.fromEntries(
    Object.keys(dudeResetFields).map((menu) => [
      menu,
      `The Dude must be running. Back up the database, select the local object by ID and supply a nonempty name unused by other rows. Check dependencies before renaming. CHR ignores comments.${dudeServiceNote(menu)}`,
    ]),
  ),
  "/disk/btrfs/filesystem":
    "Select an idle, complete filesystem. Repeat its unique label and supply one live default-subvolume name, including <FS_ROOT> for the root. A new default changes what future mounts expose.",
  "/disk/btrfs/subvolume":
    "Select an unmounted, non-default subvolume with mount=false. Repeat fs, name, read-only and the snapshot parent if present. Set a relative mountpoint. Omit parent for an ordinary subvolume.",
  "/user":
    "Repeat the inactive disabled account's name, group, address list, comment, inactivity policy and timeout. Use empty strings only for already empty lists or comments. Supply a new nonempty password in secret. Reset can clear password expiry. RouterOS does not return the password for verification.",
  "/user/group":
    "Use an unused custom group. Repeat name, skin, comment and the exact list of granted policies. Use an empty policy for zero grants. The preview spells out every denial.",
  "/special-login":
    "Select a disabled binding by stable ID. Repeat user, port, channel and disabled=true.",
  "/ip/service":
    "Use a disabled static service. Repeat disabled=true, port, vrf, max-sessions and its complete available-from list (or address alias). Repeat certificate and tls-version together for TLS services.",
  "/iot/bluetooth":
    "Disable the chip's scanner and advertiser. Repeat the device name, antenna and random-static-address to preserve its identity.",
  "/iot/bluetooth/advertisers":
    "Use a disabled advertiser and repeat disabled=true, legacy, own-address-type and ad-structures. Check payload and interval settings before enabling.",
  "/iot/bluetooth/scanners":
    "Use a disabled scanner and repeat disabled=true, type, own-address-type and filter-policy. Verify the whitelist and timing before enabling.",
  "/iot/bluetooth/whitelist":
    "Disable the entry and its scanner. Repeat disabled=true, device, address and address-type. Only trailing octets may be wildcards.",
  "/iot/bluetooth/peripheral-devices":
    "Stop scanners and repeat a managed tag's name, address, address-type and persist=true. Supply a replacement mtik_key if a key is stored.",
  "/iot/lora":
    "Use a disabled gateway. Repeat disabled=true, name, gateway-id, network, servers, channel-plan, antenna, antenna-gain and lbt-enabled. Specify spoof-gps. Review regional settings, channel configuration and forwarding before enabling.",
  "/iot/bluetooth/advertisers/ad-structures":
    "Disable advertisers and repeat the existing AD name, type and data. Service and manufacturer data require hexadecimal bytes.",
  "/iot/lora/servers":
    "Disable LoRa gateways. Repeat name, address and current protocol. UDP requires up-port, down-port, netid and joineui (empty strings for no filters). For LNS or CUPS repeat ssl, certificate (none if absent), port and CUPS interval. Omit lora_auth_key to preserve the key. Only replace keys over TLS.",
  "/iot/wiliot/servers":
    "Keep Wiliot inactive. Repeat the server name, address, port, ssl and client certificate (none if absent).",
  "/certificate":
    "Only unsigned templates without keys, issued certificates or SCEP registration authority references qualify. Repeat name, subject, validity, key size, key usages, digest, trust store and trusted=false. A reset can drop omitted key usages. Never send PEM here.",
  "/certificate/crl":
    "Repeat the exact URL of a static CRL without a downloaded signature. Both CRL use and download must already be off. No credentials, query or fragment.",
  "/certificate/scep-server":
    "Repeat disabled=true, path, ca-cert, next-ca-cert (none if absent), days-valid and request-lifetime. Require signing authorities with private keys and no pending requests or outstanding challenges.",
  "/certificate/scep-server/ra":
    "Repeat the idle disabled registration authority's name, server-url, template, ca-identity, sha256 fingerprint algorithm, smart card setting, ra-path and ra-transaction-lifetime. Omit scep_challenge_password to preserve it. Review transport before enabling.",
  "/zerotier":
    "Repeat disabled=true, name, actual port, interfaces, route-distance and any backup-priorities. Omit zerotier_identity_secret to preserve the identity. Only replace on an unused instance with the original node offline.",
  "/zerotier/controller":
    "Repeat disabled=true, private=true, name, disabled instance, network (empty if unassigned), MTU, multicast limit, broadcast, IPv6 modes and all assigned address ranges and routes. Omitted ranges and routes may persist.",
  "/zerotier/controller/member":
    "Repeat disabled=true, authorized=false, name (empty if unnamed), bridge flag, disabled private controller name in network, zt-address and any IP assignments. Authorize separately.",
  "/zerotier/interface":
    "Repeat disabled=true, name, disabled instance, network ID, ARP timeout, running check and all three address and route permissions.",
  "/zerotier/peer/hint":
    "Repeat disabled=true, disabled instance, public peer identity and all address/port pairs.",
  "/interface/wireguard":
    "Repeat disabled=true, name, listen-port and VRF (main for default). Omit wireguard_private_key to keep the current key. Replacing it changes the public identity and requires an interface without peers.",
  "/interface/wireguard/peers":
    "Repeat disabled=true, name, disabled parent interface, public-key, allowed-address, responder and all configured client and endpoint settings. Use empty strings for absent endpoints. Keys stay on the router unless replacing wireguard_preshared_key or repeating a managed peer's wireguard_private_key.",
  "/interface/macsec":
    "Repeat disabled=true, name, parent and profile. Leave both cak and ckn out to retain them. Replace them together only after coordinating with the other end.",
  "/interface/macsec/profile":
    "Repeat name, server-priority and ciphers of an unused non-default MACsec profile.",
  "/interface":
    "Repeat name and disabled=true on a disabled standalone Ethernet port with its factory MAC and no PON. This also resets Ethernet settings including ARP and loop protection. Check the port before enabling.",
  "/interface/ethernet":
    "Repeat name and disabled=true on a disabled standalone Ethernet port with its factory MAC. Only include PON settings on an existing PON port. Use separate pon_* inputs for all configured registration values. Omitted settings can change ARP, loop protection and link negotiation. Verify before enabling.",
  "/interface/ethernet/pon":
    "Repeat name and disabled=true for a disabled PON entry on a disabled standalone Ethernet port. Supply operator-assigned equipment settings and separate pon_* replacements for any configured registration values. Omitted public fields can return to defaults. Verify registration separately before returning the link to service.",
  "/interface/vrrp":
    "Repeat the disabled interface's settings including group-authority (or group-master), version, election, sync and authentication settings. Repeat each event as a reviewed saved script name with confirm_scripts=true or an empty string to clear it. Omit secret to retain the password.",
  "/ppp/profile":
    "Repeat a non-default profile name and all existing policy fields. Only available without active PPP sessions, local references or PPP RADIUS. Specify both on-up and on-down as reviewed saved script names with confirm_scripts=true or empty strings to clear.",
  "/radius":
    "Repeat the disabled server's address, service, ports, timeouts, source, certificate, realm, domain, called ID and accounting settings. Require message authentication. Send secret separately for UDP. For RadSec use a certificate with a private key and omit secret.",
  "/interface/dot1x/client":
    "Repeat disabled=true, interface, identity, anonymous identity, EAP methods, certificate and check-certificate=yes. Supply secret separately for password methods. For EAP-TLS use a private certificate.",
  "/interface/dot1x/server":
    "Repeat disabled=true, interface, authentication, accounting, timers, configured VLANs and any MAC settings. Specify at most one reauthentication period alias. Guest VLAN excludes MAC authentication.",
  "/interface/lte/apn":
    "Select an unused non-default APN. Repeat APN name, network, authentication, user, routing, DNS, IPv6 or passthrough settings. Send secret separately for CHAP or PAP.",
  "/interface/ppp-client":
    "Repeat the disabled serial client's port, channels, dialing, modem, PPP, authentication and route settings with disabled=true. Supply ppp_password and any existing sim_pin separately. A wrong PIN can lock the SIM.",
  "/interface/ppp-server":
    "Repeat the disabled serial server's name, profile, port, channel, ring count, modem and authentication settings with disabled=true.",
  "/interface/ovpn-server/server":
    "Repeat disabled=true and every listener, authentication and route setting, including the MAC and VRF. Use an existing server certificate with a private key, require-client-certificate=true and an explicit TLS version other than any. Omit tun-server-ipv6 only if absent.",
  "/ppp/l2tp-secret":
    "Disable the L2TP server and disconnect L2TP sessions. Repeat the exact address prefix and supply a replacement secret separately.",
  "/interface/l2tp-ether":
    "Repeat name, MAC, peer, protocol, circuit, cookie length, digest, sublayer and current unmanaged-mode. Set disabled=true and allow-fast-path=false. Managed tunnels require use-ipsec=true and ipsec_secret. For existing unmanaged tunnels repeat local-address and both tunnel and session ID pairs with use-ipsec=false. Supply peer_cookie and send_cookie separately. Cookies provide no encryption.",
  "/ppp/secret":
    "Repeat disabled=true, name, specific service, profile, caller-id, routes, ipv6-routes, both byte limits and any assigned addresses or IPv6 prefix. Use empty strings for absent caller ID and routes. Supply ppp_password separately on an inactive account.",
  "/interface/pppoe-client": `${pppClientNote}Repeat interface, service-name, ac-name and any host-uniq. Use empty strings for unspecified names.`,
  "/interface/pppoe-server/server":
    "Repeat interface, service-name, default-profile, authentication, max-sessions, one-session-per-host, accept-empty-service, accept-untagged and any VLAN ranges with disabled=true.",
  "/interface/pptp-client": `${pppClientNote}Legacy PPTP is insecure. Keep it disabled.`,
  "/interface/l2tp-client": `${pppClientNote}Repeat protocol, any source address, random-source-port and v3 circuit settings. Require use-ipsec=true, allow-fast-path=false and a replacement ipsec_secret.`,
  "/interface/sstp-client": `${pppClientNote}Repeat port, certificate, ciphers, PFS, SNI, TLS version and any proxy pair. Keep both server checks on. Select a TLS version other than any.`,
  "/interface/ovpn-client": `${pppClientNote}Repeat mode, MAC, protocol, port, cipher, certificate and TLS version. Require server verification and a TLS version other than any. Include disconnect-notify for UDP and omit it for TCP.`,
  [syncRule]:
    "Repeat disabled=true, both paths, mode, user and the complete ordered remote-address list on a disabled static rule. Supply a replacement sync_password. Review the transfer direction before enabling.",
  [serialRule]:
    "Repeat port, channel, protocol, ip-port, local-address and the single remote-addresses peer of a disabled service. Use host@port for tcp-client. Supply disabled=true and an empty log-file to stop logging or an unused .log or .txt path with confirm_serial_logging=true. IPv6 local-address is reapplied with set.",
  [netinstallRule]:
    "Repeat interface and mac-address on a disabled rule with disabled=true. Specify every switch, auto-reboot, version, extra-packages and all three file fields. Empty strings clear files or packages and select the update channel for version. Omit ip-range only for an existing link-local rule. Confirm reviewed files with confirm_files=true. Review installation and configuration loss risks before enabling.",
  [romonPort]:
    "Disable RoMON first. Repeat the current interface of a disabled static custom port with disabled=true. Supply cost, forbid and a nonempty comma-separated list in secret. Check the wildcard rule before enabling.",
  [ntpKey]:
    "Repeat key-id for a key unused by the local NTP client and server. Replace key-val via secret. Coordinate external peers. CHR 7.26rc4 ignores nonempty comments.",
  [packageSource]:
    "Repeat the current unicast address and user. Replace password via secret. Check the trusted package source before any update. No connection is tested.",
  [community]:
    "Turn off SNMP first. Repeat the disabled custom private read-only SNMPv3 row's name via secret, both protocols, one manager address (/32 or /128), denied-oids (empty string if none), security=private, disabled=true, read-access=true and write-access=false. Supply distinct authentication_password and encryption_password.",
  [mqttBroker]:
    "Repeat name, address, port and any client-id on a disconnected broker with auto-connect=false. Specify ssl=true and certificate. Replace existing credentials via username and secret, and the last will via will-topic and will_message. Repeat keep-alive and parallel-scripts-limit to retain them.",
  [mqttSubscription]:
    "Repeat the broker and topic with explicit qos. Disconnect the broker and turn off auto-connect first. Omitted on-message is cleared. For a reviewed saved script use TLS and confirm_scripts=true.",
  [modbusRule]:
    "Repeat the disabled rule's ip-range and disabled=true. Supply allowed-function-codes (1..127). CHR 7.26rc4 ignores nonempty comments.",
  [socksUser]:
    "Repeat the disabled account name. Specify disabled=true, only-one, rate-limit and a replacement password in secret. Check active sessions. An omitted rate can survive reset. Zero removes the limit.",
  [socksAccess]:
    "Select a disabled rule. Specify disabled=true, action and all conditions to retain. Omitted conditions disappear. Review rule order and the final deny rule before enabling.",
  [socksify]:
    "Repeat the disabled static service name, port, socks5-server and socks5-port with disabled=true. Replace both credentials via socks5_user and socks5_password on authenticated services. RouterOS detail output may expose credentials. Review the saved settings before enabling.",
  [reverseProxy]:
    "Repeat sni, ip-address, port and vrf on a disabled static rule. Supply disabled=true and certificate explicitly. The backend receives plain HTTP even on port 443. Check the effective TLS certificate before enabling.",
  [smbUser]:
    "Repeat the existing name on a disabled static non-default account. Specify disabled=true, read-only and a replacement password in secret. Reset can otherwise clear the password and grant write access.",
  [smbShare]:
    "Repeat the name and directory of a disabled static non-default share. Supply disabled=true, read-only, require-encryption, valid-users and invalid-users. An empty allow list permits all SMB users except those denied.",
  [media]:
    "Repeat the interface and path of a disabled static share. Specify disabled=true and allowed-hostname or allowed-ip. An empty host or 0.0.0.0 allows every client on the interface.",
  [tftp]:
    "Repeat req-filename and real-filename on the disabled rule. Specify disabled=true, ip-addresses, allow, read-only, allow-overwrite and allow-rollover. Empty client or request filters match all. Review file access and rule order before enabling.",
  [garden]: gardenNote,
  [gardenIp]: gardenNote,
  [hotspot]:
    "Repeat name, interface and profile on the disabled server with disabled=true. Omission can invalidate the interface or replace the profile. Check the pool and timeouts before enabling.",
  [binding]:
    "Repeat the server, address and/or MAC of a disabled binding. Specify type and disabled=true. Review the translation and access decision before enabling.",
  [hotspotUser]:
    "Repeat name, server, profile and disabled=true for a disabled static user without sessions. Supply a replacement password in secret and replace any OTP via hotspot_otp_secret. Omitted limits and bindings can be cleared.",
  [userProfile]:
    "Use an unused custom user profile. Repeat its name. Omitted limits and login hooks can be cleared. Use reviewed saved script names and confirm_scripts=true for event hooks. Check external RADIUS assignments separately.",
  [serverProfile]:
    "Use an unused custom server profile. Repeat its name and specify login-by, use-radius and install-hotspot-queue. Supply secret separately for MAC login with mac-as-username. Omitted settings can clear a stored MAC password. Check TLS, trial and RADIUS policy before assignment.",
};

/** Keep the disabled server, device or rule scoped to its original target across preview and execution. */
export function bindHotspotRow(match: Cmd, menu: string, values: Values) {
  if (menu === garden) match.raw("and !dynamic");
  const keys =
    menu === hotspot
      ? ["name", "interface", "profile"]
      : menu === binding
        ? ["server", "address", "mac-address"]
        : ["server"];
  for (const k of keys) {
    const value = values[k];
    if (value === undefined) match.raw(`and !${k}`);
    else match.raw("and").set(k, value);
  }
}

// Reset clears omitted passwords and quotas. Match the complete access policy on every read and write.
function pppResetTarget(
  menu: string,
  path: string,
  id: string,
  v: Values,
  inputs: Record<string, string | undefined>,
) {
  const error = `Error: ${accessWarnings[menu]}`;
  const account = menu === "/ppp/secret",
    server = menu === "/interface/pppoe-server/server";
  const client = !account && !server;
  if (v.disabled !== true || (!server && !inputs.ppp_password)) return error;
  const spec = pppResetFields[menu]!;
  const find = new Cmd(`${path} find where`).set(".id", id).raw("and disabled=yes");
  const absent = new Set<string>();
  let guard = "";
  if (account) {
    if (
      v.service === "any" ||
      !byteQuota.safeParse(v["limit-bytes-in"]).success ||
      !byteQuota.safeParse(v["limit-bytes-out"]).success
    )
      return error;
    for (const k of ["local-address", "remote-address", "remote-ipv6-prefix"]) {
      if (v[k] === undefined) absent.add(k);
      else if (!(k === "remote-ipv6-prefix" ? z.cidrv6() : z.ipv4()).safeParse(v[k]).success)
        return error;
    }
    const active = new Cmd("/ppp active find where").set("name", v.name ?? "");
    guard = `[:len [${active.build()}]]=0`;
  }
  if (client) {
    find.raw("and !running");
    if (
      menu !== "/interface/ovpn-client" &&
      v["add-default-route"] !== (v["default-route-distance"] !== undefined)
    )
      return "Error: Include default-route-distance when add-default-route=true. Omit it otherwise.";
  }
  if (menu === "/interface/pppoe-client") {
    if (v["host-uniq"] === undefined) absent.add("host-uniq");
    else if (!HostUniq.safeParse(v["host-uniq"]).success) return error;
  }
  if (server) {
    if (v["pppoe-over-vlan-range"] === undefined) absent.add("pppoe-over-vlan-range");
    else if (!VlanRanges.safeParse(v["pppoe-over-vlan-range"]).success) return error;
  }
  if (menu === "/interface/l2tp-client") {
    if (v["use-ipsec"] !== true || v["allow-fast-path"] !== false || !inputs.ipsec_secret)
      return error;
    if (v["src-address"] === undefined) absent.add("src-address");
    if (v["l2tp-proto-version"] === "l2tpv2" && Object.keys(v).some((k) => k.startsWith("l2tpv3-")))
      return error;
  }
  if (menu === "/interface/sstp-client" || menu === "/interface/ovpn-client") {
    if (
      v["verify-server-certificate"] !== true ||
      !tlsVersion.safeParse(v["tls-version"]).success ||
      v["tls-version"] === "any"
    )
      return error;
    if (menu === "/interface/sstp-client") {
      if (v["verify-server-address-from-certificate"] !== true) return error;
      if (v["http-proxy"] === undefined) {
        if (v["proxy-port"] !== undefined) return error;
        find.raw("and http-proxy=::");
      }
    } else if ((v.protocol === "udp") !== (v["disconnect-notify"] !== undefined)) return error;
  }
  for (const field of absent) find.raw(`and !${field}`);
  for (const key of [spec.values, spec.switches].join(" ").split(" ")) {
    if (
      [
        "comment",
        "disabled",
        "keepalive-timeout",
        "max-mru",
        "max-mtu",
        "mrru",
        "pado-delay",
      ].includes(key) ||
      absent.has(key)
    )
      continue;
    if (key === "default-route-distance" && !v["add-default-route"]) continue;
    if (key.startsWith("l2tpv3-") && v["l2tp-proto-version"] === "l2tpv2") continue;
    if ((key === "http-proxy" || key === "proxy-port") && v["http-proxy"] === undefined) continue;
    if (key === "disconnect-notify" && v.protocol === "tcp") continue;
    const value = v[key];
    if (
      value === undefined ||
      (typeof value === "string" &&
        !value.trim() &&
        !["ac-name", "service-name", "caller-id", "routes", "ipv6-routes"].includes(key))
    )
      return error;
    if ((key === "allow" || key === "authentication") && !AllowedMethods.safeParse(value).success)
      return error;
    find.raw("and");
    if (typeof value === "boolean") find.bool(key, value);
    else find.set(key, value);
  }
  return { find, guard };
}

// A PPP profile has no disabled flag. Check all local consumers again in the write command.
function unusedPppProfile(name: string) {
  const checks = ["[:len [/ppp active find]]=0", "[/ppp aaa get use-radius]=false"];
  for (const path of [
    "/ppp secret",
    "/interface ppp-client",
    "/interface ppp-server",
    "/interface pppoe-client",
    "/interface pptp-client",
    "/interface l2tp-client",
    "/interface sstp-client",
    "/interface ovpn-client",
    "/interface pppoe-server server",
    "/interface ovpn-server server",
  ]) {
    const find = new Cmd(`${path} find where`).set(
      path.endsWith(" server") ? "default-profile" : "profile",
      name,
    );
    checks.push(`[:len [${find.build()}]]=0`);
  }
  for (const kind of ["l2tp", "pptp", "sstp"])
    checks.push(`[/interface ${kind}-server server get default-profile]!=${quoted(name)}`);
  return checks.join(" and ");
}

/** Match RouterOS address storage both before and after a RADIUS reset. */
export function matchRadiusAddress(find: Cmd, key: string, value: Values[string] | undefined) {
  if (typeof value !== "string") return false;
  if (key === "address") find.raw("and").set(key, storedRadiusAddress(value));
  else if (key === "src-address" && (value === "0.0.0.0" || /^[0:]+$/.test(value)))
    find.raw("and !src-address");
  else return false;
  return true;
}

/** Bind the original access policy to both reads and the reset so omission cannot widen a rule. */
function accessPolicyTarget(
  menu: string,
  path: string,
  id: string,
  v: Values,
  inputs: Record<string, string | undefined>,
) {
  const error = `Error: ${accessWarnings[menu]}`;
  const find = new Cmd(`${path} find where`).set(".id", id);
  const spec = accessPolicyResetFields[menu]!;
  const skip = new Set(["comment", "disabled", "max-mtu", "max-mru", "mrru", "keepalive-timeout"]);
  const optional = new Set<string>();
  let guard = "";
  if (menu === "/ppp/profile" || menu === "/interface/lte/apn") {
    if (typeof v.name !== "string" || !v.name.trim()) return error;
    find.raw("and !default");
  } else {
    if (v.disabled !== true) return error;
    find.raw("and disabled=yes");
  }
  if (menu === "/ppp/profile") {
    if (v["on-up"] === undefined || v["on-down"] === undefined) return error;
    skip.add("on-up").add("on-down");
    guard = unusedPppProfile(String(v.name));
  } else if (menu === "/interface/lte/apn") {
    const pass = v["passthrough-interface"] !== undefined;
    if (
      (pass && (v["ipv6-interface"] !== undefined || v["passthrough-interface"] === "none")) ||
      pass !== (v["passthrough-mac"] !== undefined) ||
      pass !== (v["passthrough-subnet-size"] !== undefined) ||
      (v.authentication === "none"
        ? inputs.secret !== undefined || v.user
        : !inputs.secret || !v.user)
    )
      return error;
    for (const k of [
      "passthrough-interface",
      "passthrough-subnet-size",
      "passthrough-mac",
      "ipv6-interface",
      "default-route-distance",
      "user",
    ])
      optional.add(k);
    // Legacy multi-profile LTE rows lack apn-profile. Block those rows instead of comparing only the first entry.
    guard = `[:len [/interface lte find where !apn-profile or apn-profile=${quoted(String(v.name))}]]=0`;
  } else if (menu === "/radius" || menu === "/interface/dot1x/client") {
    const radius = menu === "/radius";
    if (radius) optional.add("src-address");
    const tls = radius
      ? v.protocol === "radsec"
      : String(v["eap-methods"]).split(",").includes("eap-tls");
    if (
      radius
        ? v["require-message-auth"] !== "yes-for-request-resp"
        : v["check-certificate"] !== "yes"
    )
      return error;
    if (tls) {
      if (!v.certificate || v.certificate === "none") return error;
      const cert = new Cmd("/certificate find where private-key=yes and").set(
        "name",
        v.certificate,
      );
      guard = `[:len [${cert.build()}]]=1`;
    }
    const password = radius ? !tls : v["eap-methods"] !== "eap-tls";
    if (password ? !inputs.secret : inputs.secret !== undefined) return error;
  } else if (menu === "/interface/dot1x/server") {
    const mac = String(v["auth-types"]).split(",").includes("mac-auth");
    if (
      (mac && v["guest-vlan-id"] !== undefined) ||
      mac !== (v["mac-auth-mode"] !== undefined) ||
      mac !== (v["radius-mac-format"] !== undefined) ||
      (v["reauth-period"] !== undefined && v["reauth-timeout"] !== undefined)
    )
      return error;
    if (v["reauth-period"] !== undefined) skip.add("reauth-timeout");
    else skip.add("reauth-period");
    for (const k of [
      "guest-vlan-id",
      "reject-vlan-id",
      "server-fail-vlan-id",
      "mac-auth-mode",
      "radius-mac-format",
      "reauth-timeout",
    ])
      optional.add(k);
  } else {
    find.raw("and !running");
    const client = menu === "/interface/ppp-client";
    if (!AllowedMethods.safeParse(client ? v.allow : v.authentication).success) return error;
    if (client) {
      if (
        !inputs.ppp_password ||
        !v.user ||
        v["add-default-route"] !== (v["default-route-distance"] !== undefined)
      )
        return error;
      for (const k of ["default-route-distance", "network-mode", "remote-address"]) optional.add(k);
    }
  }
  for (const key of [spec.values, spec.switches].join(" ").split(" ")) {
    if (skip.has(key)) continue;
    const value = v[key];
    if (menu === "/radius" && matchRadiusAddress(find, key, value)) continue;
    if (value === undefined) {
      if (menu !== "/ppp/profile" && !optional.has(key)) return error;
      find.raw(`and !${key}`);
    } else {
      find.raw("and");
      if (typeof value === "boolean") find.bool(key, value);
      else find.set(key, value);
    }
  }
  return { find, guard };
}

/** RouterOS omits the default VRF, false responder flag and cleared peer options. */
export function absentWireguardValue(path: string, key: string, value: Values[string]) {
  if (path === "/interface wireguard") return key === "vrf" && value === "main";
  if (path !== "/interface wireguard peers") return false;
  if (key === "responder") return value === false;
  if (key === "persistent-keepalive" || key === "client-keepalive")
    return routerOSDurationNanos(String(value)) === 0n;
  return ["client-listen-port", "endpoint-port", "client-mtu"].includes(key) && Number(value) === 0;
}

/** A name can resolve to multiple instances. Check the named parent again at write time. */
function zerotierGuard(menu: string, id: string, v: Values, identity: string | undefined) {
  const instance = menu === "/zerotier";
  const member = menu === "/zerotier/controller/member";
  const parent = instance ? v.name : member ? v.network : v.instance;
  if (typeof parent !== "string" || !parent.trim()) return;
  const match = new Cmd(member ? "/zerotier controller find where" : "/zerotier find where")
    .set("name", parent)
    .build();
  const state = member ? "private=yes" : "state=disabled";
  let guard = `[:len [${match}]]=1 and [:len [${match} and disabled=yes and ${state}]]=1`;
  if (instance && identity) {
    const other = new Cmd("/zerotier find where")
      .raw(`.id!=${quoted(id)} and`)
      .raw(instanceAddressFilter(identity));
    guard += ` and [:len [${other.build()}]]=0`;
    for (const path of ["/zerotier controller", "/zerotier interface", "/zerotier peer hint"]) {
      const refs = new Cmd(`${path} find where`).set("instance", parent);
      guard += ` and [:len [${refs.build()}]]=0`;
    }
  }
  return guard;
}

/** Keep a hardware reset on the same chip, static MAC mapping or disabled ACL. */
function switchTarget(menu: string, path: string, id: string, v: Values) {
  const find = new Cmd(`${path} find where`).set(".id", id);
  if (menu === chipMenu) {
    if (typeof v.name !== "string" || !v.name.trim()) return;
    find.raw("and !invalid and").set("name", v.name);
    const get = new Cmd(`${path} get`).set("number", id).build();
    const guards: string[] = [];
    for (const k of [
      "switch-all-ports",
      "cpu-flow-control",
      "mirror-source",
      "mirror-target",
      "mirror-egress-target",
      "l3-hw-offloading",
      "qos-hw-offloading",
      "rspan",
      "rspan-ingress-vlan-id",
      "rspan-egress-vlan-id",
    ]) {
      if (k.startsWith("mirror-") && v[k] !== undefined && v[k] !== "none") return;
      // Refuse to reset a present hardware setting by omission or apply an absent one.
      const op = v[k] === undefined ? "=" : "!=";
      guards.push(`([:typeof ([${get}]->${quoted(k)})]${op}"nothing")`);
    }
    if (typeof v["switch-all-ports"] === "boolean")
      find.raw("and").bool("switch-all-ports", v["switch-all-ports"]);
    return { find, guard: guards.join(" and ") };
  }
  const validPorts = (s: unknown) =>
    typeof s === "string" && s.split(",").every((p) => p.trim().length > 0);
  if (typeof v.switch !== "string" || !v.switch.trim() || !validPorts(v.ports)) return;
  find.raw("and !dynamic and").set("switch", v.switch).raw("and").set("ports", v.ports!);
  for (const k of ["copy-to-cpu", "redirect-to-cpu", "mirror"])
    if (v[k] === true || (menu === chipHost && v[k] !== false)) return;
  if (menu === chipHost) {
    find.raw("and !invalid");
    for (const key of ["mac-address", "vlan-id", "share-vlan-learned", "drop"]) {
      const value = v[key];
      if (value === undefined) return;
      if (typeof value === "boolean") find.raw("and").bool(key, value);
      else find.raw("and").set(key, value);
    }
  } else {
    if (v.disabled !== true) return;
    const dest = v["new-dst-ports"];
    if (dest !== undefined && dest !== "" && !validPorts(dest)) return;
    if (
      (v["src-address"] || v["dst-address"] || v.dscp !== undefined) &&
      (v["src-address6"] ||
        v["dst-address6"] ||
        v["flow-label"] !== undefined ||
        v["traffic-class"] !== undefined)
    )
      return;
    find.raw("and disabled=yes");
  }
  return { find, guard: "" };
}

/** Keep a disabled radio on its existing network and distinguish virtual APs from physical radios. */
function legacyRadioTarget(id: string, v: Values, inputs: Record<string, string | undefined>) {
  const parent = v["master-interface"];
  const protocol = String(v["wireless-protocol"]);
  const mode = String(v.mode);
  const ap = mode === "ap-bridge" || mode === "bridge";
  const nv2 = protocol.startsWith("nv2") || (protocol === "any" && mode.startsWith("station"));
  const sync = String(v["nv2-mode"]).startsWith("sync-");
  if (
    nv2 !== !!inputs.nv2_preshared_key ||
    nv2 !== (v["nv2-security"] === "enabled") ||
    sync !== !!inputs.nv2_sync_secret
  )
    return;
  if (
    Object.keys(v).some(
      (k) => k === "tdma-period-size" || (k.startsWith("nv2-") && k !== "nv2-security"),
    ) &&
    !(nv2 && ap)
  )
    return;
  if (
    v["nv2-mode"] === "sync-slave" &&
    (v["nv2-downlink-ratio"] !== undefined || v["tdma-period-size"] !== undefined)
  )
    return;
  const find = new Cmd("/interface wireless find where")
    .set(".id", id)
    .raw("and disabled=yes and !running");
  for (const key of ["name", "mac-address", "mode", "ssid", "wireless-protocol"])
    find.raw("and").set(key, v[key]!);
  const guards = ["([/interface wireless cap get enabled]=false)"];
  if (parent) {
    if (!ap || parent === "none" || !["802.11", "any", "unspecified"].includes(protocol)) return;
    find.raw("and").set("master-interface", parent);
    const master = new Cmd("/interface wireless find where")
      .set("name", parent)
      .raw(virtualApParent);
    guards.push(`[:len [${master.build()}]]=1`);
  } else {
    if (!v.country || !v["frequency-mode"]) return;
    find
      .raw('and default-name~"." and (!master-interface or master-interface=none) and')
      .set("country", v.country);
    const children = new Cmd("/interface wireless find where").set("master-interface", v.name!);
    guards.push(`[:len [${children.build()}]]=0`);
  }
  const profile = v["security-profile"];
  if (protocol === "nv2") {
    if (profile !== undefined) return;
  } else {
    if (!profile) return;
    find.raw("and").set("security-profile", profile);
    const secure = new Cmd("/interface wireless security-profiles find where")
      .set("name", profile)
      .raw(
        "and mode=dynamic-keys and (authentication-types=wpa2-psk or authentication-types=wpa2-eap)",
      )
      .raw("and group-ciphers=aes-ccm and unicast-ciphers=aes-ccm");
    guards.push(`[:len [${secure.build()}]]=1`);
  }
  return { find, guard: guards.join(" and ") };
}

/** Bind a reset to the same disabled link, peer trust settings or unused profile. */
function linkTarget(
  menu: string,
  path: string,
  id: string,
  v: Values,
  inputs: Record<string, string | undefined>,
) {
  const error = `Error: ${accessWarnings[menu]}`;
  if (
    menu !== "/zerotier/peer/hint" &&
    menu !== "/zerotier/controller/member" &&
    (typeof v.name !== "string" || !v.name.trim())
  )
    return error;
  const find = new Cmd(`${path} find where`).set(".id", id);
  if (
    menu === "/interface" ||
    menu === "/interface/ethernet" ||
    menu === "/interface/ethernet/pon"
  ) {
    const optical =
      menu === "/interface/ethernet/pon" ||
      isPonChange(
        menu,
        v,
        Object.values(ponCredentials).some((key) => inputs[key] !== undefined),
      );
    if (optical && !ponResetEquipment.safeParse(v).success)
      return "Error: Supply operator-assigned PON values. Vendor ID takes 4 bytes, equipment ID up to 20 and hardware or software version up to 14.";
    if (menu === "/interface/ethernet/pon") {
      if (v.disabled !== true) return error;
      find.raw("and disabled=yes and").set("name", v.name!);
      const parent = new Cmd(
        "/interface ethernet find where disabled=yes and !running and !slave and",
      ).set("name", v.name!);
      return { find, guard: `[:len [${parent.build()}]]=1`, credentials: ponCredentials };
    }
    if (v.disabled !== true) return error;
    for (const key of ["mtu", "l2mtu"]) {
      if (v[key] !== undefined && !mtuBytes().safeParse(Number(v[key])).success)
        return `Error: Invalid ${key}.`;
    }
    if (Number(v.l2mtu) < Number(v.mtu)) return "Error: l2mtu cannot be less than mtu.";
    if (v.advertise !== undefined) {
      const modes = String(v.advertise).split(",");
      const speeds = configChoices[menu]?.speed;
      if (
        v["auto-negotiation"] === false ||
        modes.some((mode) => !speeds?.includes(mode)) ||
        new Set(modes).size !== modes.length
      )
        return "Error: Supply distinct advertised link modes with auto-negotiation enabled.";
    }
    find.raw("and disabled=yes and !running and !slave and").set("name", v.name!);
    if (menu === "/interface") find.raw("and type=ether");
    for (const key of ["mac-address", "orig-mac-address"]) {
      if (v[key] === undefined) continue;
      if (!z.mac().safeParse(v[key]).success) return error;
      find.raw("and").set(key, v[key]!);
    }
    const pon = new Cmd("/interface ethernet pon find where").set("name", v.name!);
    const port = new Cmd("/interface ethernet get").set("number", id).build();
    const guards = [
      optical ? `[:len [${pon.build()} and disabled=yes]]=1` : `[:len [${pon.build()}]]=0`,
      `([${port} value-name=mac-address]=[${port} value-name=orig-mac-address])`,
    ];
    // CHR accepts unsupported hardware options such as l2mtu without storing them.
    for (const key of Object.keys(v)) {
      if (key !== "comment") guards.push(`([:typeof ([${port}]->${quoted(key)})]!="nothing")`);
    }
    return { find, guard: guards.join(" and "), credentials: optical ? ponCredentials : {} };
  }
  const spec = linkResetFields[menu]!;
  const skip = new Set(["comment", "disabled", "group-master"]);
  if (menu !== "/zerotier/controller") skip.add("mtu");
  const optional = new Set<string>();
  let guard = "";
  if (menu.startsWith("/zerotier")) {
    const parent = zerotierGuard(menu, id, v, inputs.zerotier_identity_secret);
    if (v.disabled !== true || !parent) return error;
    guard = parent;
    find.raw("and disabled=yes");
    if (menu === "/zerotier") {
      if (!Number(v.port) || !v.interfaces) return error;
      find.raw("and state=disabled");
      optional.add("backup-priorities");
    } else if (menu === "/zerotier/controller") {
      if (v.private !== true) return error;
      optional.add("ip-range").add("ip6-range").add("routes");
    } else if (menu === "/zerotier/controller/member") {
      if (v.authorized !== false || !nodeAddress.safeParse(v["zt-address"]).success) return error;
      optional.add("ip-address");
    } else if (menu === "/zerotier/interface") find.raw("and !dynamic and !running");
  } else if (menu === "/interface/macsec/profile") {
    find.raw("and !default");
    guard = `[:len [${new Cmd("/interface macsec find where").set("profile", v.name).build()}]]=0`;
  } else {
    if (v.disabled !== true) return error;
    find
      .raw("and disabled=yes")
      .raw(menu === "/interface/wireguard/peers" ? "and !dynamic" : "and !running");
  }
  if (menu === "/interface/wireguard" && inputs.wireguard_private_key)
    guard = `[:len [${new Cmd("/interface wireguard peers find where").set("interface", v.name).build()}]]=0`;
  if (menu === "/interface/wireguard/peers") {
    if (!v.interface || !v["allowed-address"] || !v["public-key"]) return error;
    guard = `[:len [${new Cmd("/interface wireguard find where disabled=yes and").set("name", v.interface).build()}]]=1`;
    for (const key of [
      "client-address",
      "client-allowed-address",
      "client-dns",
      "client-listen-port",
      "client-keepalive",
      "client-mtu",
      "persistent-keepalive",
      "endpoint-port",
    ])
      optional.add(key);
  }
  if (menu === "/interface/macsec" && !!inputs.cak !== !!inputs.ckn) return error;
  if (menu === "/interface/vrrp") {
    for (const key of ["on-backup", "on-fail", "on-master"]) {
      if (v[key] === undefined) return error;
      skip.add(key);
    }
    for (const key of ["connection-tracking-port", "remote-address"]) {
      if (v["sync-connection-tracking"] !== (v[key] !== undefined)) return error;
      optional.add(key);
    }
    if (
      inputs.secret !== undefined &&
      (!inputs.secret ||
        v.authentication === "none" ||
        !vrrpPassword.safeParse(inputs.secret).success)
    )
      return error;
  }
  for (const key of [spec.values, spec.switches].filter(Boolean).join(" ").split(" ")) {
    if (skip.has(key)) continue;
    const value = v[key];
    if (value === undefined && !optional.has(key)) return error;
    if (value === undefined || absentWireguardValue(path, key, value)) find.raw(`and !${key}`);
    else if (typeof value === "boolean") find.raw("and").bool(key, value);
    else find.raw("and").set(key, value);
  }
  return { find, guard };
}

const unsignedTemplate =
  "!dynamic and !private-key and !authority and !issued and !smart-card-key and !revoked and !expired and !acme-managed and !fingerprint and !serial-number and !scep-url and !req-fingerprint and !status and !trusted";
const certificateEndpoint = z.url({ protocol: /^https?$/ }).refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash && !/[\\\s?#]/.test(value);
});

/** Recheck issuer, template and revocation state before touching certificate configuration. */
function certificateTarget(menu: string, path: string, id: string, v: Values) {
  const error = `Error: ${accessWarnings[menu]}`;
  const find = new Cmd(`${path} find where`).set(".id", id);
  const spec = certificateResetFields[menu]!;
  const optional = new Set<string>();
  const guards: string[] = [];
  if (menu === "/certificate") {
    if (!v.name || v.trusted !== false || !v["trust-store"] || !v["key-size"] || !v["key-usage"])
      return error;
    if (
      v["digest-algorithm"] &&
      !["sha256", "sha384", "sha512"].includes(String(v["digest-algorithm"]))
    )
      return error;
    find.raw("and").raw(unsignedTemplate);
    const refs = new Cmd("/certificate scep-server ra find where").set("template", id);
    guards.push(`[:len [${refs.build()}]]=0`);
    for (const k of [
      "common-name",
      "country",
      "state",
      "locality",
      "organization",
      "unit",
      "subject-alt-name",
      "digest-algorithm",
    ])
      optional.add(k);
  } else if (menu === "/certificate/crl") {
    if (!certificateEndpoint.safeParse(v.url).success) return error;
    find.raw('and !dynamic and invalid=yes and cert=none and signature="" and fingerprint=""');
    guards.push(
      "([/certificate settings get crl-use]=false)",
      "([/certificate settings get crl-download]=false)",
    );
  } else if (menu === "/certificate/scep-server") {
    if (v.disabled !== true || !v["ca-cert"] || !v["next-ca-cert"]) return error;
    for (const key of ["ca-cert", "next-ca-cert"]) {
      const name = v[key]!;
      if (key === "next-ca-cert" && name === "none") continue;
      const cert = new Cmd(
        "/certificate find where authority=yes and private-key=yes and !revoked and !expired and",
      ).set("name", name);
      guards.push(`[:len [${cert.build()}]]=1`);
    }
    guards.push(
      "[:len [/certificate scep-server requests find]]=0",
      "[:len [/certificate scep-server otp find]]=0",
    );
  } else {
    if (
      v.disabled !== true ||
      !v.name ||
      !v.template ||
      v["fingerprint-algorithm"] !== "sha256" ||
      !certificateEndpoint.safeParse(v["server-url"]).success
    )
      return error;
    find.raw('and status=idle and req-fingerprint="" and ca-fingerprint=""');
    const template = new Cmd("/certificate find where")
      .set("name", v.template)
      .raw("and")
      .raw(unsignedTemplate);
    guards.push(`[:len [${template.build()}]]=1`);
  }
  for (const key of [spec.values, spec.switches].filter(Boolean).join(" ").split(" ")) {
    if (key === "trusted") continue;
    const value = v[key];
    if (value === undefined) {
      if (!optional.has(key)) return error;
      find.raw(`and !${key}`);
    } else if (typeof value === "boolean") find.raw("and").bool(key, value);
    else find.raw("and").set(key, value);
  }
  return { find, guard: guards.join(" and ") };
}

/** Keep a reset from widening management access or modifying an active principal. */
function managementTarget(menu: string, path: string, id: string, v: Values, secret?: string) {
  const error = `Error: ${accessWarnings[menu]}`;
  const find = new Cmd(`${path} find where`).set(".id", id);
  let guard = "";
  let fields: string;
  if (menu !== "/user/group" && v.disabled !== true) return error;
  if (menu === "/user") {
    if (!secret?.trim() || typeof v.name !== "string" || v.name.toLowerCase() === "admin")
      return error;
    fields = "name group address comment disabled inactivity-policy inactivity-timeout";
    find.raw("and !dynamic and !default");
    const active = new Cmd("/user active find where").set("name", v.name);
    guard = `[:len [${active.build()}]]=0`;
  } else if (menu === "/user/group") {
    if (typeof v.name !== "string" || ["full", "read", "write"].includes(v.name.toLowerCase()))
      return error;
    fields = "name policy skin comment";
    find.raw("and !default");
    // On 7.17.2 a user in this group can be invisible to a group ID predicate.
    const member = referenceCondition("group", v.name);
    const users = new Cmd("/user find where").raw(member);
    const sessions = new Cmd("/user active find where").raw(member);
    guard = `[:len [${users.build()}]]=0 and [:len [${sessions.build()}]]=0 and ([/user aaa get default-group]!=${quoted(v.name)})`;
  } else if (menu === "/special-login") {
    fields = "user port channel disabled";
    if (typeof v.port !== "string" || !/^\d+$/.test(String(v.channel))) return error;
    const port = new Cmd("/port find where").set("name", v.port);
    guard = `[/port get [${port.build()}] channels]>${Number(v.channel)}`;
  } else {
    if ((v.address === undefined) === (v["available-from"] === undefined)) return error;
    fields = `disabled port vrf max-sessions ${v.address === undefined ? "available-from" : "address"}`;
    find.raw("and !dynamic and proto=tcp");
    if (v.certificate !== undefined || v["tls-version"] !== undefined) {
      fields += " certificate tls-version";
      if (v.certificate === "none" && String(v["tls-version"]).endsWith("1.3")) return error;
    } else find.raw("and !certificate and !tls-version");
  }
  for (const key of fields.split(" ")) {
    const value = v[key];
    if (value === undefined) return error;
    if (menu === "/user" && key === "group")
      find.raw("and").raw(referenceCondition("group", String(value)));
    else if (key === "comment" && value === "") find.raw("and !comment");
    else if (typeof value === "boolean") find.raw("and").bool(key, value);
    else find.raw("and").set(key, value);
  }
  return { find, guard };
}

/** Bind resets to idle hardware and existing identities before changing radio settings. */
function radioTarget(menu: string, path: string, id: string, v: Values) {
  const find = new Cmd(`${path} find where`).set(".id", id);
  let required: string,
    guard = "";
  const idle = (scope: string, device: string) =>
    `[:len [/iot bluetooth ${scope} find where device=${quoted(device)} and disabled=no]]=0`;
  if (menu === "/iot/bluetooth") {
    if (typeof v.name !== "string") return;
    required = "name antenna random-static-address";
    guard = `${idle("scanners", v.name)} and ${idle("advertisers", v.name)}`;
  } else if (menu === "/iot/bluetooth/peripheral-devices") {
    if (v.persist !== true) return;
    required = "name address address-type persist";
    guard = "[:len [/iot bluetooth scanners find where disabled=no]]=0";
  } else {
    if (v.disabled !== true) return;
    find.raw("and disabled=yes");
    if (menu === "/iot/bluetooth/whitelist") {
      if (typeof v.device !== "string") return;
      required = "device address address-type";
      guard = idle("scanners", v.device);
    } else if (menu === "/iot/bluetooth/scanners") required = "type own-address-type filter-policy";
    else if (menu === "/iot/bluetooth/advertisers")
      required = "own-address-type legacy ad-structures";
    else {
      if (typeof v["spoof-gps"] !== "boolean") return;
      required = "name gateway-id network servers channel-plan antenna antenna-gain lbt-enabled";
    }
  }
  for (const key of required.split(" ")) {
    const value = v[key];
    if (
      value === undefined ||
      (!String(value).trim() && !(value === "" && (key === "servers" || key === "ad-structures")))
    )
      return;
    if (typeof value === "boolean") find.raw("and").bool(key, value);
    else find.raw("and").set(key, value);
  }
  return { find, guard };
}

/** Compare credentials on the device. Never return an existing password, OTP key or event body. */
export function accessReset(
  ctx: ToolContext,
  menu: string,
  path: string,
  id: string,
  cmd: Cmd,
  values: Values,
  inputs: Record<string, string | undefined>,
  resetArgs?: ReadonlySet<string>,
) {
  if (menu === "/system/keymat-provider") {
    const find = new Cmd(`${path} find where`)
      .set(".id", id)
      .raw("and disabled=yes and")
      .set("name", values.name!)
      .raw("and")
      .set("type", values.type!);
    // Type changes can leave material from the previous provider on the row.
    if (values.type === "hkdf") {
      find.raw(
        'and qkd-address="" and qkd-kme-id="" and qkd-peer-sae-id="" and qkd-certificate=none',
      );
      return protectedReset(ctx, menu, path, id, cmd, inputs, find);
    }
    const cert = new Cmd("/certificate find where")
      .set("name", values["qkd-certificate"]!)
      .raw("and private-key=yes");
    return protectedReset(ctx, menu, path, id, cmd, inputs, find, `[:len [${cert.build()}]]=1`);
  }
  if (menu === "/disk") {
    if (!resetArgs) return "Error: Cannot verify disk reset dependencies.";
    const target = diskResetTarget(id, values, inputs, resetCredentials[menu]!, resetArgs);
    if (typeof target === "string") return target;
    return protectedReset(
      ctx,
      menu,
      path,
      id,
      cmd,
      inputs,
      target.find,
      target.guard,
      undefined,
      target.credentials,
    );
  }
  if (Object.hasOwn(dudeResetFields, menu)) {
    if (values.name === undefined) return `Error: ${accessWarnings[menu]}`;
    const find = new Cmd(`${path} find where`).set(".id", id);
    const conflict = new Cmd(`${path} find where`)
      .set("name", values.name)
      .raw(`and .id!=${quoted(id)}`);
    return protectedReset(ctx, menu, path, id, cmd, inputs, find, `[:len [${conflict.build()}]]=0`);
  }
  if (menu === "/system/script") {
    const { name, policy } = values;
    const grants = policy === "" ? [] : String(policy).split(",");
    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof policy !== "string" ||
      grants.some((g) => !scriptGrants.has(g)) ||
      new Set(grants).size !== grants.length ||
      values["dont-require-permissions"] !== false ||
      !inputs.script_source?.trim()
    )
      return `Error: ${accessWarnings[menu]}`;
    const find = new Cmd(`${path} find where`).set(".id", id).raw("and").set("name", name);
    const jobs = new Cmd("/system script job find where").set("script", id);
    return protectedReset(ctx, menu, path, id, cmd, inputs, find, `[:len [${jobs.build()}]]=0`);
  }
  if (Object.hasOwn(switchResetFields, menu)) {
    const target = switchTarget(menu, path, id, values);
    if (!target) return `Error: ${accessWarnings[menu]}`;
    return protectedReset(ctx, menu, path, id, cmd, inputs, target.find, target.guard);
  }
  if (menu === "/interface/lte") {
    const { name, master } = values;
    const modern = values["apn-profile"] !== undefined;
    const key = modern ? "apn-profile" : "apn-profiles";
    const apn = values[key];
    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof apn !== "string" ||
      values.disabled !== true ||
      values["allow-roaming"] !== false ||
      values["sms-read"] !== false ||
      (master !== undefined &&
        (typeof master !== "string" ||
          !master.trim() ||
          master === name ||
          master === "none" ||
          inputs.sim_pin ||
          inputs.modem_init))
    )
      return `Error: ${accessWarnings[menu]}`;
    const find = new Cmd(`${path} find where`)
      .set(".id", id)
      .raw("and disabled=yes and !running and")
      .set("name", name)
      .raw("and")
      .set(key, apn);
    let guard = `[:len [/interface find where !dynamic and disabled=yes and name=${quoted(name)}]]=1`;
    if (master !== undefined) {
      find.raw("and").set("master", master);
      guard += ` and [:len [${path} find where name=${quoted(master)} and disabled=yes and !running and !master]]=1`;
    } else if (modern) {
      find.raw("and !master");
      guard += ` and [:len [${path} find where master=${quoted(name)}]]=0`;
    }
    return protectedReset(ctx, menu, path, id, cmd, inputs, find, guard);
  }
  if (menu === "/interface/wireless") {
    const target = legacyRadioTarget(id, values, inputs);
    if (!target) return `Error: ${accessWarnings[menu]}`;
    return protectedReset(ctx, menu, path, id, cmd, inputs, target.find, target.guard);
  }
  if (menu === legacySecurity) {
    const error = `Error: ${accessWarnings[menu]}`;
    const {
      name,
      mode,
      "authentication-types": auth,
      "management-protection": protection,
      "eap-methods": methods,
    } = values;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name === "default" ||
      mode !== "dynamic-keys" ||
      (auth !== "wpa2-psk" && auth !== "wpa2-eap") ||
      values["group-ciphers"] !== "aes-ccm" ||
      values["unicast-ciphers"] !== "aes-ccm" ||
      Object.entries(values).some(
        ([k, v]) => k.startsWith("static-") && k !== "static-transmit-key" && v !== "none",
      ) ||
      typeof values["disable-pmkid"] !== "boolean" ||
      (protection !== "disabled" && protection !== "allowed" && protection !== "required") ||
      (protection !== "disabled") !== !!inputs.management_protection_key
    )
      return error;
    if (auth === "wpa2-psk") {
      if (
        (inputs.wifi_passphrase?.length ?? 0) < 8 ||
        methods !== undefined ||
        values["tls-mode"] !== undefined ||
        values["tls-certificate"] !== undefined ||
        values["supplicant-identity"] !== undefined
      )
        return error;
    } else if (inputs.wifi_passphrase || !legacyMethods.safeParse(methods).success) return error;
    const eap = String(methods ?? "").split(",");
    const station = eap.includes("peap") || eap.includes("eap-ttls-mschapv2");
    if (
      station !== !!inputs.mschapv2_password ||
      station !== !!String(values["mschapv2-username"] ?? "").trim()
    )
      return error;
    if (
      values["tls-mode"] !== undefined &&
      !["verify-certificate", "verify-certificate-with-crl"].includes(String(values["tls-mode"]))
    )
      return error;
    if (
      eap.includes("eap-tls") &&
      (!values["tls-mode"] || !values["tls-certificate"] || values["tls-certificate"] === "none")
    )
      return error;
    const find = new Cmd(`${path} find where`)
      .set(".id", id)
      .raw("and !default and mode=dynamic-keys and")
      .set("name", name)
      .raw("and")
      .set("authentication-types", auth)
      .raw("and")
      .set("management-protection", protection)
      .raw(noLegacyKeys);
    if (!values["disable-pmkid"]) find.raw("and disable-pmkid=no");
    if (!values["radius-mac-authentication"]) find.raw("and radius-mac-authentication=no");
    if (!values["tls-certificate"] || values["tls-certificate"] === "none")
      find.raw("and tls-certificate=none");
    const unused = ["/interface wireless", "/interface wireless connect-list"]
      .map((menu) => {
        const refs = new Cmd(`${menu} find where`).set("security-profile", name);
        return `[:len [${refs.build()}]]=0`;
      })
      .join(" and ");
    return protectedReset(ctx, menu, path, id, cmd, inputs, find, unused);
  }
  if (Object.hasOwn(btrfsResetFields, menu)) {
    const error = `Error: ${accessWarnings[menu]}`;
    const find = new Cmd(`${path} find where`).set(".id", id);
    const filesystem = menu === "/disk/btrfs/filesystem";
    const label = filesystem ? values.label : values.fs;
    if (typeof label !== "string" || !label.trim()) return error;
    const pool = new Cmd("/disk btrfs filesystem find where").set("label", label).build();
    const idle = "and !scrubbing and !balancing and !replacing and !missing-devs";
    let guard = `[:len [${pool}]]=1 and [:len [${pool} ${idle}]]=1`;
    if (filesystem) {
      const target = values["default-subvolume"];
      if (typeof target !== "string" || !target.trim()) return error;
      find.raw("and").set("label", label);
      const volume = new Cmd("/disk btrfs subvolume find where")
        .set("fs", label)
        .raw("and !dead and")
        .set("name", target);
      guard += ` and [:len [${volume.build()}]]=1`;
    } else {
      // RouterOS rejects reset if any immutable snapshot setting is omitted or changed.
      const { name, parent, "read-only": readonly } = values;
      if (
        typeof name !== "string" ||
        !name.trim() ||
        name === "<FS_ROOT>" ||
        typeof readonly !== "boolean" ||
        values.mount !== false ||
        !dataPath.safeParse(values.mountpoint).success
      )
        return error;
      find
        .raw("and !default and !dead and !mounted and !mount and")
        .set("fs", label)
        .raw("and")
        .set("name", name)
        .raw("and")
        .bool("read-only", readonly);
      if (parent === undefined) find.raw("and !parent and !snapshot");
      else if (typeof parent === "string" && parent.trim())
        find.raw("and snapshot=yes and").set("parent", parent);
      else return error;
    }
    return protectedReset(ctx, menu, path, id, cmd, inputs, find, guard);
  }
  if (Object.hasOwn(managementResetFields, menu)) {
    const target = managementTarget(menu, path, id, values, inputs.secret);
    if (typeof target === "string") return target;
    return protectedReset(ctx, menu, path, id, cmd, inputs, target.find, target.guard);
  }
  if (Object.hasOwn(iotRadioResetFields, menu)) {
    const target = radioTarget(menu, path, id, values);
    if (!target) return `Error: ${accessWarnings[menu]}`;
    return protectedReset(ctx, menu, path, id, cmd, inputs, target.find, target.guard);
  }
  if (Object.hasOwn(iotServerResetFields, menu)) {
    const error = `Error: ${accessWarnings[menu]}`;
    const find = new Cmd(`${path} find where`).set(".id", id);
    let required: string, guard: string;
    if (menu === "/iot/bluetooth/advertisers/ad-structures") {
      required = "name type data";
      guard = "[:len [/iot bluetooth advertisers find where disabled=no]]=0";
    } else {
      required = "name address port ssl certificate";
      if (menu === "/iot/wiliot/servers") guard = '([/iot wiliot get status]="inactive")';
      else {
        guard = "[:len [/iot lora find where disabled=no]]=0";
        if (values.protocol === "UDP") {
          if (inputs.lora_auth_key) return error;
          required = "name address protocol up-port down-port netid joineui";
          find.raw("and !key and !port and !ssl and !certificate");
        } else {
          required += values.protocol === "CUPS" ? " protocol interval" : " protocol";
          if (inputs.lora_auth_key && values.ssl !== true) return error;
          if (values.ssl === false) find.raw('and key=""');
          find.raw("and !netid and !joineui");
        }
      }
    }
    for (const key of required.split(" ")) {
      const value = values[key];
      if (value === undefined || (!String(value).trim() && key !== "netid" && key !== "joineui"))
        return error;
      if (key === "certificate" && value === "none")
        find.raw("and (!certificate or certificate=none)");
      else if (typeof value === "boolean") find.raw("and").bool(key, value);
      else find.raw("and").set(key, value);
    }
    // UDP hides any old station key. Send no station credential on that protocol.
    return protectedReset(
      ctx,
      menu,
      path,
      id,
      cmd,
      inputs,
      find,
      guard,
      undefined,
      values.protocol === "UDP" ? {} : undefined,
    );
  }
  if (Object.hasOwn(certificateResetFields, menu)) {
    const target = certificateTarget(menu, path, id, values);
    if (typeof target === "string") return target;
    return protectedReset(ctx, menu, path, id, cmd, inputs, target.find, target.guard);
  }
  if (Object.hasOwn(accessPolicyResetFields, menu) || Object.hasOwn(linkResetFields, menu)) {
    const target: string | { find: Cmd; guard?: string; credentials?: Record<string, string> } = (
      Object.hasOwn(linkResetFields, menu) ? linkTarget : accessPolicyTarget
    )(menu, path, id, values, inputs);
    if (typeof target === "string") return target;
    return protectedReset(
      ctx,
      menu,
      path,
      id,
      cmd,
      inputs,
      target.find,
      target.guard,
      undefined,
      target.credentials,
    );
  }
  if (menu === "/ppp/l2tp-secret") {
    if (!inputs.secret || !z.cidrv4().safeParse(values.address).success)
      return `Error: ${accessWarnings[menu]}`;
    const find = new Cmd(`${path} find where`)
      .set(".id", id)
      .raw("and")
      .set("address", values.address!);
    return protectedReset(
      ctx,
      menu,
      path,
      id,
      cmd,
      inputs,
      find,
      "[/interface l2tp-server server get enabled]=false and [:len [/ppp active find where service=l2tp]]=0",
    );
  }
  if (menu === "/interface/ovpn-server/server" || menu === "/interface/l2tp-ether") {
    const error = `Error: ${accessWarnings[menu]}`;
    if (values.disabled !== true) return error;
    const find = new Cmd(`${path} find where`).set(".id", id).raw("and disabled=yes");
    let guard = "";
    if (menu === "/interface/l2tp-ether") {
      const unmanaged = values["unmanaged-mode"];
      if (
        typeof unmanaged !== "boolean" ||
        values["allow-fast-path"] !== false ||
        values["use-ipsec"] !== !unmanaged
      )
        return error;
      if (
        unmanaged
          ? inputs.ipsec_secret || !inputs.send_cookie || !inputs.peer_cookie
          : !inputs.ipsec_secret || inputs.send_cookie || inputs.peer_cookie
      )
        return error;
      find.raw("and !running and").bool("unmanaged", unmanaged);
    } else {
      if (
        !values.certificate ||
        values["require-client-certificate"] !== true ||
        !tlsVersion.safeParse(values["tls-version"]).success ||
        values["tls-version"] === "any"
      )
        return error;
      const cert = new Cmd("/certificate find where private-key=yes and").set(
        "name",
        values.certificate,
      );
      guard = `[:len [${cert.build()}]]=1`;
      if (values["tun-server-ipv6"] === undefined) {
        if (values["enable-tun-ipv6"] !== false) return error;
        find.raw("and !tun-server-ipv6");
      }
    }
    const spec = resetFields[menu]!;
    for (const key of [spec.values, spec.switches].join(" ").split(" ")) {
      if (
        ["comment", "disabled", "unmanaged-mode", "mtu", "max-mtu", "keepalive-timeout"].includes(
          key,
        )
      )
        continue;
      const value = values[key];
      if (key === "tun-server-ipv6" && value === undefined) continue;
      if (
        menu === "/interface/l2tp-ether" &&
        values["unmanaged-mode"] === false &&
        (key === "local-address" || key.endsWith("-session-id") || key.endsWith("-tunnel-id"))
      ) {
        if (value !== undefined) return error;
        continue;
      }
      if (value === undefined || (!String(value).trim() && !key.startsWith("push-routes")))
        return error;
      find.raw("and");
      if (typeof value === "boolean") find.bool(key, value);
      else find.set(key, value);
    }
    return protectedReset(ctx, menu, path, id, cmd, inputs, find, guard);
  }
  if (Object.hasOwn(pppResetFields, menu)) {
    const target = pppResetTarget(menu, path, id, values, inputs);
    if (typeof target === "string") return target;
    return protectedReset(ctx, menu, path, id, cmd, inputs, target.find, target.guard);
  }
  if (Object.hasOwn(ipsecResetFields, menu)) {
    const target = ipsecResetTarget(menu, path, id, values, inputs);
    if (typeof target === "string") return target;
    return protectedReset(
      ctx,
      menu,
      path,
      id,
      cmd,
      inputs,
      target.find,
      target.guard,
      target.reapply,
    );
  }
  if (Object.hasOwn(tunnelResetFields, menu) || menu === "/interface/xfrm") {
    const find = new Cmd(`${path} find where`).set(".id", id).raw("and disabled=yes");
    for (const key of ["name", "local-address", "remote-address", "tunnel-id", "mac-address"]) {
      if (values[key] !== undefined) find.raw("and").set(key, values[key]);
    }
    // IPv6 and 6to4 reset reject keys on CHR 7.26rc4. Never clear a key as a workaround.
    if (menu !== "/interface/xfrm" && !resetCredentials[menu]) find.raw("and !ipsec-secret");
    return protectedReset(ctx, menu, path, id, cmd, inputs, find);
  }
  if (menu === syncRule || menu === serialRule || menu === netinstallRule) {
    const find = new Cmd(`${path} find where`).set(".id", id).raw("and disabled=yes");
    const keys =
      menu === syncRule
        ? ["local-path", "remote-path", "mode", "user"]
        : menu === serialRule
          ? ["ip-port", "port", "channel", "protocol", "local-address"]
          : ["mac-address", "interface"];
    for (const key of keys) find.raw("and").set(key, values[key]!);
    const unique =
      menu === syncRule ? "local-path" : menu === serialRule ? "ip-port" : "mac-address";
    const matches = new Cmd(`${path} find where`).set(unique, values[unique]!);
    let guard = `[:len [${matches.build()}]]=1`;
    if (menu === netinstallRule) {
      if (values["ip-range"] === undefined) find.raw("and !ip-range");
    } else {
      const field = menu === syncRule ? "remote-address" : "remote-addresses";
      const read = new Cmd(`${path} get`).set("number", id).set("value-name", field);
      guard += ` and [:tostr [${read.build()}]]=${quoted(String(values[field]).replaceAll(",", ";"))}`;
      if (menu === syncRule) find.raw("and !dynamic");
      else {
        find.raw("and !active and !logging-active");
        // CHR 7.26rc4 accepts an IPv6 local address on reset but drops the binding.
        const local = String(values["local-address"]);
        if (local.includes(":"))
          cmd.raw(`; ${path} set`).set("numbers", id).set("local-address", local);
      }
    }
    return protectedReset(ctx, menu, path, id, cmd, inputs, find, guard);
  }
  if (menu === romonPort) {
    if (
      values.disabled !== true ||
      typeof values.forbid !== "boolean" ||
      values.cost === undefined ||
      !values.interface ||
      values.interface === "all" ||
      !inputs.secret ||
      inputs.secret.split(",").some((s) => !s.trim())
    )
      return `Error: ${accessWarnings[romonPort]}`;
    const find = new Cmd(`${path} find where`)
      .set(".id", id)
      .raw("and !default and !dynamic and disabled=yes and")
      .set("interface", values.interface);
    return protectedReset(
      ctx,
      menu,
      path,
      id,
      cmd,
      inputs,
      find,
      "[/tool romon get enabled]=false",
    );
  }
  if (menu === ntpKey || menu === packageSource || menu === community) {
    if (!inputs.secret) return "Error: Supply secret separately for this reset.";
    const find = new Cmd(`${path} find where`).set(".id", id);
    if (menu === ntpKey) {
      const key = values["key-id"];
      if (!key || values.comment)
        return "Error: Repeat key-id and omit the comment or leave it empty. RouterOS can ignore key comments.";
      find.raw("and").set("key-id", key);
      const references = new Cmd("/system ntp client servers find where").set("auth-key", key);
      return protectedReset(
        ctx,
        menu,
        path,
        id,
        cmd,
        inputs,
        find,
        `[:len [${references.build()}]]=0 and [/system ntp server get auth-key]!=${Number(key)}`,
      );
    }
    if (menu === packageSource) {
      find.raw("and").set("address", values.address!).raw("and").set("user", values.user!);
      return protectedReset(ctx, menu, path, id, cmd, inputs, find);
    }
    find.raw(
      "and !default and disabled=yes and read-access=yes and write-access=no and security=private",
    );
    for (const k of ["authentication-protocol", "encryption-protocol"])
      find.raw("and").set(k, values[k]!);
    // Compare the entire list. A where filter can match just one member.
    const expected = ["addresses", "denied-oids"].map((k) => {
      const read = new Cmd(`${path} get`).set("number", id).set("value-name", k);
      return `[:tostr [${read.build()}]]=${quoted(String(values[k]).replaceAll(",", ";"))}`;
    });
    return protectedReset(
      ctx,
      menu,
      path,
      id,
      cmd,
      inputs,
      find,
      `[/snmp get enabled]=false and ${expected.join(" and ")}`,
    );
  }
  const user = menu === hotspotUser;
  if (typeof values.name !== "string" || !values.name.trim())
    return "Error: Repeat the existing name.";
  const name = quoted(values.name);
  const find = new Cmd(`${path} find where`)
    .set(".id", id)
    .raw(
      menu === socksUser || menu === socksify || menu === mqttBroker ? "and" : "and !default and",
    )
    .set("name", values.name);
  let unused = "";
  if (menu === mqttBroker) {
    if (
      values["auto-connect"] !== false ||
      values.ssl !== true ||
      !values.address ||
      !values.port ||
      !values.certificate
    )
      return "Error: Repeat address and port with auto-connect=false, ssl=true and certificate (or none).";
    if (inputs.secret && !values.username)
      return "Error: Supply username with the broker password in secret.";
    if (Boolean(inputs.will_message) !== Boolean(values["will-topic"]))
      return "Error: Supply will-topic and will_message together.";
    find
      .raw("and connected=no and auto-connect=no and")
      .set("address", values.address)
      .raw("and")
      .set("port", values.port);
    if (values["client-id"]) find.raw("and").set("client-id", values["client-id"]);
    else find.raw("and !client-id");
    if (!values.username) find.raw("and !username");
    // Only the verified 7.17.2 reset path supplies resetArgs here. No last-will fields exist.
    if (resetArgs) {
      if (inputs.will_message !== undefined) return "Error: RouterOS 7.17.2 lacks will-message.";
      return protectedReset(ctx, menu, path, id, cmd, inputs, find, "", undefined, {
        password: "secret",
      });
    }
    if (!inputs.will_message) find.raw('and will-topic=""');
  } else if (menu === socksUser) {
    if (
      values.disabled !== true ||
      typeof values["only-one"] !== "boolean" ||
      !("rate-limit" in values) ||
      !inputs.secret
    )
      return "Error: Specify disabled=true, only-one, rate-limit and a replacement SOCKS password in secret.";
    if (new TextEncoder().encode(inputs.secret).length > 255)
      return "Error: SOCKS passwords must fit in 255 bytes.";
    find.raw("and disabled=yes");
    unused = `[:len [/ip socks connections find where user=${name}]]=0`;
  } else if (menu === socksify) {
    if (
      values.disabled !== true ||
      !values.port ||
      !values["socks5-server"] ||
      !values["socks5-port"]
    )
      return "Error: Repeat the local port, socks5-server, socks5-port and disabled=true.";
    if (Boolean(inputs.socks5_user) !== Boolean(inputs.socks5_password))
      return "Error: Supply both socks5_user and socks5_password together.";
    find.raw("and !dynamic and disabled=yes");
    for (const key of ["port", "socks5-server", "socks5-port"])
      find.raw("and").set(key, values[key]!);
  } else if (menu === smbUser) {
    if (values.disabled !== true || typeof values["read-only"] !== "boolean" || !inputs.secret)
      return "Error: Specify disabled=true, read-only and a replacement SMB password in secret.";
    find.raw("and !dynamic and disabled=yes");
  } else if (user) {
    if (values.disabled !== true || !values.server || !values.profile || !inputs.secret)
      return "Error: Repeat server, profile and disabled=true. Supply a replacement password in secret.";
    find
      .raw("and !dynamic and disabled=yes and")
      .set("server", values.server)
      .raw("and")
      .set("profile", values.profile);
    unused = `[:len [/ip hotspot active find where user=${name}]]=0`;
  } else if (menu === userProfile) {
    if ("mac-cookie-timeout" in values && values["add-mac-cookie"] !== true)
      return "Error: Set add-mac-cookie=true explicitly. Setting the timeout enables MAC cookies.";
    if (
      [
        "advertise",
        "open-status-page",
        "advertise-url",
        "advertise-timeout",
        "advertise-interval",
      ].some((key) => key in values) &&
      values["transparent-proxy"] !== true
    )
      return "Error: Set transparent-proxy=true for advertisement or status page settings.";
    if (
      ["advertise-url", "advertise-timeout", "advertise-interval"].some((key) => key in values) &&
      values.advertise !== true
    )
      return "Error: Set advertise=true for advertisement options.";
    unused = `[:len [/ip hotspot user find where profile=${name}]]=0 and [:len [/ip hotspot profile find where trial-user-profile=${name}]]=0`;
  } else {
    if (
      !values["login-by"] ||
      typeof values["use-radius"] !== "boolean" ||
      typeof values["install-hotspot-queue"] !== "boolean"
    )
      return "Error: Specify login-by, use-radius and install-hotspot-queue.";
    if (values["rate-limit"] && !values["install-hotspot-queue"])
      return "Error: Set install-hotspot-queue=true to apply a server rate limit.";
    const login = String(values["login-by"]).split(",");
    if (
      !values["use-radius"] &&
      Object.keys(values).some((k) => k.startsWith("radius-") || k === "nas-port-type")
    )
      return "Error: Set use-radius=true for RADIUS settings.";
    if ("radius-interim-update" in values && values["radius-accounting"] === false)
      return "Error: Interim updates require RADIUS accounting.";
    if (!login.includes("trial") && Object.keys(values).some((k) => k.startsWith("trial-")))
      return "Error: Include trial in login-by for trial options.";
    if (!login.includes("cookie") && "http-cookie-lifetime" in values)
      return "Error: Include cookie in login-by for http-cookie-lifetime.";
    if (!login.includes("https") && "ssl-certificate" in values)
      return "Error: Include https in login-by for ssl-certificate.";
    const mac = login.includes("mac");
    if (!mac && values["mac-auth-mode"]) return "Error: Include mac in login-by for mac-auth-mode.";
    if (mac && !values["mac-auth-mode"]) return "Error: Specify mac-auth-mode for MAC login.";
    if (Boolean(inputs.secret) !== (mac && values["mac-auth-mode"] === "mac-as-username"))
      return "Error: Supply secret only for login-by=mac and mac-auth-mode=mac-as-username.";
    unused = `[:len [/ip hotspot find where profile=${name}]]=0`;
  }
  if (menu !== smbUser && menu !== mqttBroker && inputs.secret && inputs.secret.length > 255)
    return "Error: HotSpot passwords cannot exceed 255 characters.";
  return protectedReset(ctx, menu, path, id, cmd, inputs, find, unused);
}

/** Match the selected row on every read and write, returning only a digest and credential checks. */
function protectedReset(
  ctx: ToolContext,
  menu: string,
  path: string,
  id: string,
  cmd: Cmd,
  inputs: Record<string, string | undefined>,
  find: Cmd,
  unused = "",
  reapply?: Cmd,
  credentials = resetCredentials[menu] ?? {},
) {
  const preview = new Cmd(cmd.build());
  const proofs: string[] = [];
  const keep: string[] = [];
  let writeOnlyDigest: string | undefined;
  let identity = "";
  // Generic interface reset changes Ethernet settings absent from /interface get.
  const get = new Cmd(`${menu === "/interface" ? "/interface ethernet" : path} get`).set(
    "number",
    id,
  );
  for (const [field, input] of Object.entries(credentials)) {
    const value = inputs[input];
    if (
      value === undefined &&
      ((Object.hasOwn(linkResetFields, menu) && credentials !== ponCredentials) ||
        menu === "/certificate/scep-server/ra" ||
        menu === "/iot/lora/servers")
    ) {
      keep.push(field);
      // A blank station key is valid in get, but reset rejects an explicit empty key.
      if (menu === "/iot/lora/servers") continue;
      const ref = `${field}=($original->"${field}")`;
      cmd.raw(ref);
      preview.raw(ref);
      continue;
    }
    if (!value) {
      if (
        credentials === ponCredentials ||
        menu === legacySecurity ||
        menu === "/iot/bluetooth/peripheral-devices" ||
        menu === "/interface/lte" ||
        menu === "/interface/wireless" ||
        menu === socksify ||
        menu === "/radius" ||
        menu === "/interface/dot1x/client" ||
        (menu === "/interface/l2tp-ether" && field === "ipsec-secret") ||
        field === "hkdf-secret" ||
        field === "will-message" ||
        field === "ppk-secret"
      )
        find.raw("and").set(field, "");
      else find.raw(`and !${field}`);
      continue;
    }
    if (
      credentials === ponCredentials ||
      menu === "/disk" ||
      field === "source" ||
      (menu === "/interface/lte" && field === "pin")
    )
      cmd.raw(`${field}=${quoted(value)}`);
    else cmd.set(field, value);
    preview.set(field, `<${input}>`);
    let expected = menu === romonPort ? JSON.stringify(value.split(",")) : value;
    if (menu === "/interface/macsec" || field === "hkdf-secret") expected = value.toUpperCase();
    if (input === "wireguard_private_key") {
      // RouterOS stores the X25519 scalar in RFC 7748 section 5 form.
      const bytes = Buffer.from(value, "base64");
      bytes[0] = bytes[0]! & 248;
      bytes[31] = (bytes[31]! & 127) | 64;
      expected = bytes.toString("base64");
    }
    const hash = createHash("sha512").update(salt).update(expected).digest("hex");
    if (menu === "/user") {
      // Local passwords are write-only. Bind the input to confirmation and verify only public state.
      writeOnlyDigest = hash;
      proofs.push('(($state->"expired")=false)');
      continue;
    }
    const matches = (expression: string) =>
      `([:convert ("${salt}" . ${expression}) from=raw to=hex transform=sha512]="${hash}")`;
    const saved = `($state->"${field}")`;
    if (menu === "/zerotier")
      proofs.push(
        `(($state->"identity.public")=${quoted(value.slice(0, value.lastIndexOf(":")))})`,
      );
    proofs.push(
      matches(
        menu === romonPort
          ? `[:serialize to=json options=json.no-string-conversion value=${saved}]`
          : saved,
      ),
    );
    if (
      (menu === "/disk" && field === "encryption-key") ||
      field === "name" ||
      (field === "private-key" && menu === "/interface/wireguard/peers")
    )
      identity = ` and ${matches(`[${get.build()} value-name=${field}]`)}`;
  }
  const guard = (body: string, redact = false) => {
    const target = new Cmd(find.build());
    if (menu === community && redact) target.raw("and").set("name", "<secret>");
    const checked = `:if ([:len [${target.build()}]]=1${unused ? ` and ${unused}` : ""}${redact ? "" : identity}) do={ ${body} } else={ :put "skipped" }`;
    // A stopped Dude server can stall find. Test its status before querying the table.
    return Object.hasOwn(dudeResetFields, menu)
      ? `:if ([/dude get status]="running") do={ ${checked} } else={ :put "skipped" }`
      : checked;
  };
  // Exclude live counters and tag reception times from the approval fingerprint.
  const radioState =
    menu === "/iot/bluetooth/peripheral-devices"
      ? '{($state->"address");($state->"address-type");($state->"name");($state->"persist");($state->"mtik-key")}'
      : menu === "/iot/bluetooth"
        ? '{($state->"name");($state->"public-address");($state->"random-static-address");($state->"antenna")}'
        : "$state";
  const snapshot =
    menu === chipMenu
      ? ':set state {($state->"type");($state->"name");($state->"cpu-flow-control");($state->"mirror-source");($state->"mirror-target");($state->"switch-all-ports")}; '
      : "";
  const read = guard(
    `:local state [${get.build()}]; ${snapshot}:put [:convert ("${salt}" . [:serialize to=json options=json.no-string-conversion value=${radioState}]) from=raw to=hex transform=sha512]; :put (${proofs.join(" and ") || "true"})`,
  );
  if (reapply) {
    const suffix = `; ${reapply.build()}`;
    cmd.raw(suffix);
    preview.raw(suffix);
  }
  const write = (command: string) => {
    if (!keep.length) return command;
    let readable = keep.map((k) => `([:typeof ($original->"${k}")]="str")`).join(" and ");
    // Never replay an empty, masked or truncated secret over an existing public identity.
    if (menu === "/zerotier")
      readable +=
        ' and (([:len ($original->"identity")]=270) or (([:len ($original->"identity")]=0) and ([:len ($original->"identity.public")]=0)))';
    if (menu === "/iot/lora/servers")
      command = `:if ([:len ($original->"key")]=0) do={ ${command} } else={ ${command} key=($original->"key") }`;
    const changed = keep.map((k) => `(($original->"${k}")!=($stored->"${k}"))`).join(" or ");
    return `:local original [${get.build()}]; :if (${readable}) do={ ${command}; :local stored [${get.build()}]; :if (${changed}) do={ :put "mismatch" } } else={ :put "skipped" }`;
  };
  const redacted = guard(write(preview.build()), true);
  return {
    credentialFields: Object.keys(credentials),
    command: guard(write(cmd.build())),
    preview: redacted,
    approval: writeOnlyDigest ? [redacted, proofs, writeOnlyDigest] : [redacted, proofs],
    async snapshot() {
      const state = (await executeMikrotikCommand(read, ctx).catch(() => "")).trim();
      return /^[a-f0-9]{128}\r?\n(true|false)$/.test(state) ? state : undefined;
    },
    verified(after: string) {
      return after.endsWith("\ntrue");
    },
  };
}
