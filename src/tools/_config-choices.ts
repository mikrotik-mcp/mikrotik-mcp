import {
  checkGateway,
  packageUpdateChannel,
  serialBaud,
  logProtocol,
  logTarget,
  logFormat,
  syslogTime,
  syslogFacility,
  syslogSeverity,
  bridgePortPriority,
  mvrpApplicantState,
  mvrpRegistrarState,
  nexthopChoice,
  isisLevels,
  originateDefault,
  radiusProtocol,
  tlsVersion,
} from "../core/schema";
import { Arp, DontFragment, SstpPfs } from "./_interface-options";
import { sshChoices } from "./ip-ssh";
import { queueTypeChoices } from "./queue";
import {
  wifiBand,
  wifiMode,
  legacyBand,
  wifiWidth,
  hotspotMacFormats,
  wirelessMacFormats,
} from "./_wifi-options";

// Only closed scalar enums shared by the 7.26 reference and CLI. Named objects
// and lists can have completions too, but those aren't exhaustive.
export const simSlotPairs = [
  ["2", "3"],
  ["up", "down"],
  ["a", "b"],
  ["sim", "esim"],
];
const simSlots = simSlotPairs.flat();
const pairing = ["confirm", "none", "password"];
const wifiProtection = ["cts-to-self", "none", "rts-cts"];
const accessAction = ["accept", "query-radius", "reject"];
const vlanMode = ["no-tag", "use-service-tag", "use-tag"];
const capsExtension = [
  "Ce",
  "Ceee",
  "Ceeeeeee",
  "XX",
  "XXXX",
  "XXXXXXXX",
  "disabled",
  "eC",
  "eCee",
  "eCeeeeee",
  "eeCe",
  "eeCeeeee",
  "eeeC",
  "eeeCeeee",
  "eeeeCeee",
  "eeeeeCee",
  "eeeeeeCe",
  "eeeeeeeC",
];
const capsGroup = ["aes-ccm", "tkip"];
const certificateMode = [
  "dont-verify-certificate",
  "no-certificates",
  "verify-certificate",
  "verify-certificate-with-crl",
];
const installation = ["any", "indoor", "outdoor"];
const keepalive = ["disabled", "enabled"];
const pwControl = ["default", "disabled", "enabled"];
const pwType = ["raw-ethernet", "tagged-ethernet", "vpls"];
const trafficProcessing = ["on-cap", "on-capsman", "on-capsman-secure"];
const nstremeBand = [
  "2ghz-b",
  "2ghz-b/g",
  "2ghz-b/g/n",
  "2ghz-g/n",
  "2ghz-onlyg",
  "2ghz-onlyn",
  "5ghz-a",
  "5ghz-a/n",
  "5ghz-onlyn",
];
const nstremeWidth = ["10mhz", "20mhz", "40mhz", "5mhz"];
const ospfAuth = ["md5", "sha1", "sha256", "sha384", "sha512", "simple"];
const useRadius = ["accounting", "no", "yes"];
const upgradePolicy = ["none", "require-same-version", "suggest-same-version"];
const calledFormat = ["mac", "mac:ssid", "ssid"];
const proxyAction = ["allow", "deny"];
const skipDfs = ["10min-cac", "all", "disabled"];
const wifiGroup = ["ccmp", "ccmp-256", "gcmp", "gcmp-256", "tkip"];
const managementEncryption = ["cmac", "cmac-256", "gmac", "gmac-256"];
const managementProtection = ["allowed", "disabled", "required"];
const saePwe = ["both", "hash-to-element", "hunting-and-pecking"];
const controlWidth = ["10mhz", "20mhz", "40mhz-turbo", "5mhz"];
const capsGuard = ["any", "long"];
const multicastHelper = ["default", "dhcp", "disabled", "full"];
const cookieLength = ["0", "4-bytes", "8-bytes"];
const digestHash = ["md5", "none", "sha1"];
const ipv4Availability = [
  "double-nated",
  "not-available",
  "port-restricted",
  "port-restricted-double-nated",
  "port-restricted-single-nated",
  "public",
  "single-nated",
  "unknown",
];
const ipv6Availability = ["available", "not-available", "unknown"];
const networkType = [
  "emergency-only",
  "personal-device",
  "private",
  "private-with-guest",
  "public-chargeable",
  "public-free",
  "test",
  "wildcard",
];
const wanStatus = ["down", "reserved", "test", "up"];
const ipPacking = ["compress-all", "compress-headers", "none", "simple"];
const autoYesNo = ["auto", "no", "yes"];
export const omccVersions = [
  "v1.0",
  "v1.0-ext",
  "v1.1",
  "v1.1-ext",
  "v1.2",
  "v1.2-ext",
  "v1.3",
  "v1.3-ext",
  "v1.4",
  "v1.4-ext",
  "v1.5",
  "v1.5-ext",
  "v1.6",
] as const;
const flowControl = ["auto", "off", "on"];
const wifiSecurity = {
  "security.beacon-protection": ["disabled", "enabled"],
  "security.eap-certificate-mode": certificateMode,
  "security.group-encryption": wifiGroup,
  "security.management-encryption": managementEncryption,
  "security.management-protection": managementProtection,
  "security.sae-pwe": saePwe,
  "security.wps": ["disable", "push-button"],
};
const wifiChannel = {
  "channel.band": wifiBand.options,
  "channel.skip-dfs-channels": skipDfs,
  "channel.width": wifiWidth.options,
};
const capsRadio = {
  "channel.band": legacyBand.options,
  "channel.control-channel-width": controlWidth,
  "channel.extension-channel": capsExtension,
  "security.group-encryption": capsGroup,
  "security.tls-mode": certificateMode,
};
const capsInterface = {
  arp: Arp.options,
  "configuration.guard-interval": capsGuard,
  "configuration.hw-protection-mode": wifiProtection,
  "configuration.installation": installation,
  "configuration.keepalive-frames": keepalive,
  "configuration.multicast-helper": multicastHelper,
};
const wifiTraffic = {
  mode: wifiMode.options,
  "multicast-enhance": ["disabled", "enabled"],
  "qos-classifier": ["dscp-high-3-bits", "priority"],
};
const interworking = {
  "ipv4-availability": ipv4Availability,
  "ipv6-availability": ipv6Availability,
  "network-type": networkType,
  "wan-status": wanStatus,
};
const wifiInterworking = {
  "interworking.ipv4-availability": ipv4Availability,
  "interworking.ipv6-availability": ipv6Availability,
  "interworking.network-type": networkType,
  "interworking.wan-status": wanStatus,
};

const fan = ["main", "auxiliary"];
export const syncModes = ["download", "upload"] as const;
export const snmpAuth = ["SHA256", "SHA384", "SHA512"] as const;
export const snmpEncryption = ["AES", "AES256"] as const;
export const configChoices: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> =
  {
    "/ip/ssh": { ...sshChoices, "host-key-size": ["2048", "4096", "8192"] },
    "/system/gps": {
      "coordinate-format": ["dd", "dms", "ddmm"],
      "gps-antenna-select": ["internal", "external"],
    },
    "/system/health": { "state-after-reboot": ["enabled", "disabled"] },
    "/system/health/settings": {
      "fan-mode": ["auto", "manual"],
      "fan-switch": ["auto", "on"],
      "use-fan": fan,
      "use-fan2": fan,
    },
    "/system/routerboard/settings": {
      "baud-rate": ["115200", "57600", "38400", "19200", "9600", "4800", "2400", "1200", "off"],
      "boot-os": ["router-os", "swos"],
      "boot-protocol": ["bootp", "dhcp"],
      "etherboot-port": ["ether1", "ether2"],
      "cpu-mode": ["power-save", "regular"],
      "gpio-function": ["serial1", ""],
      "preferred-architecture": ["arm32", "arm64"],
      "protected-routerboot": ["enabled", "disabled"],
      "enter-setup-on": ["any-key", "delete-key"],
    },
    "/file/sync": { mode: syncModes },
    "/caps-man/aaa": {
      "called-format": calledFormat,
      "mac-mode": ["as-username", "as-username-and-password"],
    },
    "/caps-man/access-list": { action: accessAction, "vlan-mode": vlanMode },
    "/caps-man/actual-interface-configuration": { ...capsInterface, ...capsRadio },
    "/caps-man/channel": {
      band: legacyBand.options,
      "control-channel-width": controlWidth,
      "extension-channel": capsExtension,
    },
    "/caps-man/configuration": {
      ...capsRadio,
      "datapath.arp": Arp.options,
      "datapath.vlan-mode": vlanMode,
      "guard-interval": capsGuard,
      "hw-protection-mode": wifiProtection,
      installation,
      "keepalive-frames": keepalive,
      "multicast-helper": multicastHelper,
    },
    "/caps-man/datapath": { arp: Arp.options, "vlan-mode": vlanMode },
    "/caps-man/interface": { ...capsInterface, ...capsRadio },
    "/caps-man/manager": { "upgrade-policy": upgradePolicy },
    "/caps-man/provisioning": {
      action: ["create-disabled", "create-dynamic-enabled", "create-enabled", "none"],
      "name-format": ["cap", "identity", "prefix", "prefix-identity"],
    },
    "/caps-man/security": { "group-encryption": capsGroup, "tls-mode": certificateMode },
    "/certificate": { "digest-algorithm": ["md5", "sha1", "sha256", "sha384", "sha512"] },
    "/certificate/scep-server/ra": { "fingerprint-algorithm": ["md5", "sha1", "sha256"] },
    "/certificate/settings": { "crl-store": ["ram", "system"] },
    "/cmr": { "packages-cache-type": ["directory", "memory"], "pairing-requirement": pairing },
    "/cmr/alert": { severity: ["critical", "high", "low", "medium"] },
    "/cmr/client": { "pairing-requirement": pairing },
    "/cmr/device": { "pairing-requirement": pairing },
    "/cmr/vlan": { role: ["access", "trunk"] },
    "/cmr/wifi": { ...wifiSecurity, ...wifiTraffic, "hw-protection-mode": wifiProtection },
    "/cmr/wifi/radio": { ...wifiChannel, "configuration.installation": ["indoor", "outdoor"] },
    "/disk/btrfs/transfer": { type: ["receive", "send"] },
    "/interface/6to4": { "dont-fragment": DontFragment.options },
    "/interface/bridge": {
      arp: Arp.options,
      "dhcp-snooping-option82-policy": ["drop", "keep", "replace"],
      "ether-type": ["0x8100", "0x88a8", "0x9100"],
      "frame-types": [
        "admit-all",
        "admit-only-untagged-and-priority-tagged",
        "admit-only-vlan-tagged",
      ],
      "igmp-version": ["2", "3"],
      "mld-version": ["1", "2"],
      "multicast-router": ["disabled", "permanent", "temporary-query"],
      "port-cost-mode": ["long", "short"],
      "protocol-mode": ["mstp", "none", "rstp", "stp"],
    },
    "/interface/bonding": {
      arp: Arp.options,
      "lacp-mode": ["active", "passive"],
      "lacp-rate": ["1sec", "30secs"],
      "link-monitoring": ["arp", "mii", "none"],
      mode: [
        "802.3ad",
        "active-backup",
        "balance-alb",
        "balance-rr",
        "balance-tlb",
        "balance-xor",
        "broadcast",
      ],
      "transmit-hash-policy": [
        "encap-2-and-3",
        "encap-3-and-4",
        "layer-2",
        "layer-2-and-3",
        "layer-3-and-4",
      ],
    },
    "/interface/ethernet/switch/rule": { "vlan-header": ["not-present", "present"] },
    "/interface/ethernet/switch/port": {
      "vlan-header": ["add-if-missing", "always-strip", "leave-as-is"],
      "vlan-mode": ["check", "disabled", "fallback", "secure"],
    },
    "/interface/macvlan": {
      arp: Arp.options,
      "loop-protect": ["default", "off", "on"],
      mode: ["bridge", "private"],
    },
    "/interface/vlan": { arp: Arp.options, "loop-protect": ["default", "off", "on"] },
    "/interface/vxlan": {
      arp: Arp.options,
      "loop-protect": ["default", "off", "on"],
      "dont-fragment": ["auto", "disabled", "enabled", "inherit"],
      "rem-csum": ["both", "none", "rx", "tx"],
      "vteps-ip-version": ["ipv4", "ipv6"],
    },
    "/ip/dns/static": { type: ["A", "AAAA", "CNAME", "FWD", "MX", "NS", "NXDOMAIN", "SRV", "TXT"] },
    "/interface/bridge/port": {
      edge: ["auto", "no", "no-discover", "yes", "yes-discover"],
      "frame-types": [
        "admit-all",
        "admit-only-untagged-and-priority-tagged",
        "admit-only-vlan-tagged",
      ],
      learn: autoYesNo,
      "multicast-router": ["disabled", "permanent", "temporary-query"],
      "mvrp-applicant-state": mvrpApplicantState.options,
      "mvrp-registrar-state": mvrpRegistrarState.options,
      "point-to-point": autoYesNo,
      priority: bridgePortPriority.options,
    },
    "/interface/bridge/port/mst-override": { priority: bridgePortPriority.options },
    "/interface/eoipv6": {
      arp: Arp.options,
      "dont-fragment": DontFragment.options,
      "loop-protect": ["default", "off", "on"],
    },
    "/interface/ethernet": {
      "omcc-version": omccVersions,
      arp: Arp.options,
      "cable-settings": ["default", "short", "standard"],
      "combo-mode": ["auto", "copper", "sfp"],
      "fec-mode": ["auto", "fec74", "fec91", "off"],
      "loop-protect": ["default", "off", "on"],
      "rx-flow-control": flowControl,
      "sfp-rate-select": ["high", "low"],
      speed: [
        "100G-baseCR2",
        "100G-baseCR4",
        "100G-baseSR2-LR2",
        "100G-baseSR4-LR4",
        "100M-baseFX-full",
        "100M-baseFX-half",
        "100M-baseT-full",
        "100M-baseT-half",
        "10G-baseCR",
        "10G-baseSR-LR",
        "10G-baseT",
        "10M-baseT-full",
        "10M-baseT-half",
        "1G-baseT-full",
        "1G-baseT-half",
        "1G-baseX",
        "2.5G-baseT",
        "2.5G-baseX",
        "200G-baseCR4",
        "200G-baseSR4-LR4",
        "25G-baseCR",
        "25G-baseSR-LR",
        "400G-baseCR8",
        "400G-baseSR8-LR8",
        "40G-baseCR4",
        "40G-baseSR4-LR4",
        "50G-baseCR",
        "50G-baseCR2",
        "50G-baseSR-LR",
        "50G-baseSR2-LR2",
        "5G-baseT",
      ],
      "tx-flow-control": flowControl,
    },
    "/interface/ethernet/pon": {
      "omcc-version": omccVersions,
    },
    "/interface/gre6": { "dont-fragment": DontFragment.options },
    "/interface/ipipv6": { "dont-fragment": DontFragment.options },
    "/interface/l2tp-client": {
      "l2tp-proto-version": ["l2tpv2", "l2tpv3-ip", "l2tpv3-udp"],
      "l2tpv3-cookie-length": cookieLength,
      "l2tpv3-digest-hash": digestHash,
      "use-peer-dns": ["exclusively", "no", "yes"],
    },
    "/interface/l2tp-ether": {
      "cookie-length": cookieLength,
      "digest-hash": digestHash,
      "l2tp-proto-version": ["l2tpv3-ip", "l2tpv3-udp"],
    },
    "/interface/lte": { "sms-protocol": ["at", "auto", "mbim", "qmi"] },
    "/interface/lte/apn": {
      authentication: ["chap", "none", "pap"],
      "ip-type": ["auto", "ipv4", "ipv6"],
    },
    "/system/routerboard/modem": { "sim-slot": simSlots },
    "/system/routerboard/sim": { "sim-slot": simSlots },
    "/interface/lte/settings": {
      "sim-slot": simSlots,
      "sim-link": ["esim-disconnected", "esim-to-expansion", "esim-to-onboard"],
      "external-antenna": ["auto", "main", "div", "both", "none"],
      "esim-channel": ["at", "auto"],
      mode: ["auto", "mbim", "serial", "user"],
    },
    "/interface/mesh": { arp: Arp.options },
    "/interface/mesh/port": { "port-type": ["WDS", "auto", "ethernet", "wireless"] },
    "/interface/ppp-client": {
      "dial-command": ["ATD", "ATDT", "ATDP"],
      "network-mode": ["auto", "lte-m", "nb-iot"],
    },
    "/interface/pptp-client": { "use-peer-dns": ["exclusively", "no", "yes"] },
    "/interface/sstp-client": { pfs: SstpPfs.options, "tls-version": tlsVersion.options },
    "/interface/vpls": { arp: Arp.options, "pw-control-word": pwControl, "pw-type": pwType },
    "/interface/wifi/access-list": { action: accessAction },
    "/interface/wifi/capsman": { "upgrade-policy": upgradePolicy },
    "/interface/wifi/channel": {
      band: wifiBand.options,
      "skip-dfs-channels": skipDfs,
      width: wifiWidth.options,
    },
    "/interface/wifi/configuration": {
      installation: ["indoor", "outdoor"],
      manager: ["capsman", "capsman-or-local", "easymesh", "local"],
      ...wifiChannel,
      ...wifiInterworking,
      ...wifiSecurity,
      ...wifiTraffic,
      "datapath.traffic-processing": trafficProcessing,
      "hw-protection-mode": wifiProtection,
    },
    "/interface/wifi/datapath": { "traffic-processing": trafficProcessing },
    "/interface/wifi/easymesh": { role: ["agent", "controller", "controller-and-agent"] },
    "/interface/wifi/interworking": { ...interworking },
    "/interface/wifi/network": {
      ...wifiInterworking,
      ...wifiSecurity,
      ...wifiTraffic,
      "datapath.traffic-processing": trafficProcessing,
      "hw-protection-mode": wifiProtection,
    },
    "/interface/wifi/network/radio": {
      ...wifiChannel,
      "configuration.installation": ["indoor", "outdoor"],
    },
    "/interface/wifi/provisioning": {
      action: [
        "create-disabled",
        "create-dynamic-enabled",
        "create-enabled",
        "none",
        "use-network-config",
      ],
      "multi-link-mode": ["all", "auto", "disabled", "master"],
    },
    "/interface/wifi/radio/settings": { "wifi-band": ["2.4GHz", "5GHz"] },
    "/interface/wifi/security": {
      "beacon-protection": ["disabled", "enabled"],
      "eap-certificate-mode": certificateMode,
      "group-encryption": wifiGroup,
      "management-encryption": managementEncryption,
      "management-protection": managementProtection,
      "sae-pwe": saePwe,
      wps: ["disable", "push-button"],
    },
    "/interface/wireless/access-list": {
      "vlan-mode": ["default", "no-tag", "use-service-tag", "use-tag"],
    },
    "/interface/wireless/channels": {
      band: legacyBand.options,
      "extension-channel": ["Ce", "Ceee", "disabled", "eC", "eCee", "eeCe", "eeeC"],
    },
    "/interface/wireless/connect-list": {
      "iw-ipv4-availability": ["any", ...ipv4Availability],
      "iw-ipv6-availability": ["any", ...ipv6Availability],
      "iw-network-type": networkType,
      "wireless-protocol": ["802.11", "any", "nstreme", "tdma"],
    },
    "/interface/wireless/interworking-profiles": { ...interworking },
    "/interface/wireless/nstreme": {
      "framer-policy": ["best-fit", "dynamic-size", "exact-size", "none"],
    },
    "/interface/wireless/nstreme-dual": {
      arp: Arp.options,
      "framer-policy": ["best-fit", "exact-size", "none"],
      "ht-channel-width": ["2040mhz", "20mhz", "40mhz"],
      "ht-guard-interval": ["both", "long", "short"],
      "ht-streams": ["both", "double", "single"],
      "rx-band": nstremeBand,
      "rx-channel-width": nstremeWidth,
      "tx-band": nstremeBand,
      "tx-channel-width": nstremeWidth,
    },
    "/interface/wireless/security-profiles": {
      "radius-mac-format": wirelessMacFormats,
      "management-protection": managementProtection,
      mode: ["dynamic-keys", "none", "static-keys-optional", "static-keys-required"],
      "radius-called-format": calledFormat,
      "radius-mac-mode": ["as-username", "as-username-and-password"],
      "static-transmit-key": ["key-0", "key-1", "key-2", "key-3"],
      "tls-mode": certificateMode,
    },
    "/interface/wireless/wds": { arp: Arp.options },
    "/iot/bluetooth": { antenna: ["external", "internal"] },
    "/iot/bluetooth/advertisers": {
      "own-address-type": [
        "public",
        "random-static",
        "rpa-fallback-to-public",
        "rpa-fallback-to-random",
      ],
      phy: ["1M", "2M", "CODED"],
    },
    "/iot/bluetooth/advertisers/ad-structures": {
      type: ["complete-local-name", "manufacturer-data", "service-data", "short-local-name"],
    },
    "/iot/bluetooth/peripheral-devices": { "address-type": ["public", "random"] },
    "/iot/bluetooth/scanners": {
      "filter-duplicates": ["keep-newest", "keep-oldest", "keep-unique", "off"],
      "filter-policy": ["default", "whitelist"],
      "own-address-type": [
        "public",
        "random-static",
        "rpa-fallback-to-public",
        "rpa-fallback-to-random",
      ],
      phy: ["1M", "2M", "CODED"],
      type: ["active", "passive"],
    },
    "/iot/bluetooth/whitelist": { "address-type": ["any", "public", "random"] },
    "/iot/lora": {
      antenna: ["external-antenna", "internal-antenna"],
      "channel-plan": [
        "2.4-ghz",
        "as-923",
        "au-915-1",
        "au-915-2",
        "custom",
        "eu-868",
        "il-917",
        "in-865",
        "kr-920",
        "ru-864",
        "ru-864-mid",
        "us-915-1",
        "us-915-2",
        "us-915-3",
        "us-915-4",
        "us-915-5",
        "us-915-6",
        "us-915-7",
        "us-915-8",
      ],
      "ftime-mode": ["all-sf", "disabled", "high-capacity"],
      network: ["private", "public"],
    },
    "/iot/lora/channels": {
      bandwidth: [
        "125_kHz",
        "15.6_kHz",
        "1600_kHz",
        "200_kHz",
        "250_kHz",
        "31.2_kHz",
        "400_kHz",
        "500_kHz",
        "62.5_kHz",
        "7.8_kHz",
        "800_kHz",
      ],
      radio: ["radio0", "radio1", "radio2", "radio3"],
      "spread-factor": ["SF10", "SF11", "SF12", "SF5", "SF6", "SF7", "SF8", "SF9"],
    },
    "/iot/lora/joineui": { type: ["blacklist", "whitelist"] },
    "/iot/lora/netid": { type: ["blacklist", "whitelist"] },
    "/iot/lora/servers": { protocol: ["CUPS", "LNS", "UDP"] },
    "/ip/dhcp-client": {
      "add-default-route": ["no", "special-classless", "yes"],
      "use-broadcast": ["always", "both", "never"],
      "check-gateway": checkGateway.options,
    },
    "/ip/dhcp-server": {
      authoritative: ["after-10sec-delay", "after-2sec-delay", "no", "yes"],
      "bootp-support": ["dynamic", "none", "static"],
      "use-radius": useRadius,
    },
    "/ip/dhcp-server/matcher": { "matching-type": ["exact", "substring"] },
    "/ip/hotspot/ip-binding": { type: ["blocked", "bypassed", "regular"] },
    "/ip/tftp": { "reading-window-size": ["none", "pipelining"] },
    "/ip/hotspot/profile": {
      "radius-mac-format": hotspotMacFormats,
      "mac-auth-mode": ["mac-as-username", "mac-as-username-and-password"],
    },
    "/ip/hotspot/user/profile": { "open-status-page": ["always", "http-login"] },
    "/ip/hotspot/walled-garden": { action: proxyAction },
    "/ip/hotspot/walled-garden/ip": { action: ["accept", "drop", "reject"] },
    "/ip/ipsec/mode-config": { "use-responder-dns": ["exclusively", "no", "yes"] },
    "/ip/nat-pmp/interfaces": { type: ["external", "internal"] },
    "/ip/packing": { packing: ipPacking, unpacking: ipPacking },
    "/ip/proxy/access": { action: ["allow", "deny", "redirect", "url-append"] },
    "/ip/proxy/cache": { action: proxyAction },
    "/ip/proxy/direct": { action: proxyAction },
    "/ip/socks": { "auth-method": ["none", "password"], version: ["4", "5"] },
    "/ip/socks/access": { action: proxyAction },
    "/ip/traffic-flow/target": { version: ["1", "5", "9", "ipfix"] },
    "/ip/upnp/interfaces": { type: ["external", "internal"] },
    "/ipv6/address": { "from-pool-policy": ["recommended", "strict", "without-acquire"] },
    "/ip/route": { "check-gateway": checkGateway.options },
    "/ipv6/route": { "check-gateway": checkGateway.options },
    "/ipv6/nd": {
      "advertise-dns": ["no", "yes", "self"],
      "ra-preference": ["low", "medium", "high"],
    },
    "/queue/type": queueTypeChoices,
    "/routing/isis/interface-template": { levels: isisLevels.options },
    "/routing/isis/instance": {
      "l1.originate-default": originateDefault.options,
      "l2.originate-default": originateDefault.options,
      "metric-type": ["old", "wide", "both"],
    },
    "/routing/ospf/instance": {
      "originate-default": originateDefault.options,
      version: ["2", "3"],
    },
    "/routing/rip/instance": { "originate-default": originateDefault.options, afi: ["ip", "ipv6"] },
    "/routing/rule": {
      action: ["lookup", "lookup-only-in-table", "unreachable", "drop", "mangle"],
    },
    "/ipv6/dhcp-client": { "check-gateway": checkGateway.options },
    "/ipv6/dhcp-server": { "use-radius": useRadius },
    "/ipv6/dhcp-server/binding": { "ia-type": ["na", "pd"] },
    "/mpls/ldp": { "preferred-afi": ["ip", "ipv6"] },
    "/mpls/mangle": { "set-exp": ["0", "1", "2", "3", "4", "5", "6", "7"] },
    "/openflow": {
      "verify-peer": ["if-cert-present", "none", "required"],
      version: ["1", "1.3", "default"],
    },
    "/routing/bgp/template": {
      "cisco-vpls-nlri-len-fmt": ["auto-bits", "auto-bytes", "bits", "bytes"],
      "input.attr-error-handling": ["default", "revised"],
      "nexthop-choice": nexthopChoice.options,
      "output.default-originate": originateDefault.options,
    },
    "/routing/bgp/vpls": { "pw-control-word": pwControl, "pw-type": pwType },
    "/routing/bgp/vpn": { "label-allocation-policy": ["per-prefix", "per-vrf"] },
    "/routing/ospf/area": {
      "nssa-translator": ["candidate", "no", "yes"],
      type: ["default", "nssa", "stub"],
    },
    "/routing/ospf/interface": {
      auth: ospfAuth,
      type: [
        "broadcast",
        "nbma",
        "ptmp",
        "ptmp-broadcast",
        "ptp",
        "ptp-unnumbered",
        "virtual-link",
      ],
    },
    "/routing/ospf/interface-template": {
      auth: ospfAuth,
      type: ["broadcast", "nbma", "ptmp", "ptmp-broadcast", "ptp", "ptp-unnumbered"],
    },
    "/routing/pimsm/instance": { afi: ["ip", "ipv6"] },
    "/routing/rip/interface-template": { mode: ["passive", "strict"] },
    "/snmp": { "trap-version": ["1", "2", "3"] },
    "/tool/e-mail": {
      tls: ["yes", "starttls"],
      "certificate-verification": ["yes"],
      "tls-version": tlsVersion.options.filter((v) => v !== "any"),
    },
    "/tool/sms": { "sms-storage": ["modem", "sim"] },
    "/snmp/community": {
      "authentication-protocol": snmpAuth,
      "encryption-protocol": snmpEncryption,
      security: ["private"],
    },
    "/port": {
      "baud-rate": serialBaud.options,
      "data-bits": ["7", "8"],
      "stop-bits": ["1", "2"],
      parity: ["even", "none", "odd"],
      "flow-control": ["hardware", "none", "xon-xoff"],
    },
    "/system/leds/settings": { "all-leds-off": ["after-1h", "after-1min", "immediate", "never"] },
    "/system/ntp/client": { mode: ["broadcast", "manycast", "multicast", "unicast"] },
    "/system/console/screen": {
      "blank-interval": ["10min", "1min", "60min", "never"],
      "line-count": ["25", "40", "50"],
    },
    "/system/keymat-provider": { type: ["hkdf", "qkd"], "hkdf-hash": ["sha256", "sha512"] },
    "/system/logging/action": {
      target: logTarget.options,
      "remote-log-format": logFormat.options,
      "remote-protocol": logProtocol.options,
      "syslog-facility": syslogFacility.options,
      "syslog-severity": syslogSeverity.options,
      "syslog-time-format": syslogTime.options,
    },
    "/system/package/update": {
      channel: packageUpdateChannel.options,
      // Allow hardening the package source without offering a validation downgrade.
      mode: ["https"],
      "check-certificate": ["yes"],
      "ip-version": ["auto", "ipv4", "ipv6"],
    },
    "/system/routerboard/usb": {
      type: ["USB-type-A", "auto", "mini-PCIe"],
      "usb-mode": ["automatic", "force-host"],
    },
    "/system/ups": { "alarm-setting": ["delayed", "immediate", "low-battery", "none"] },
    "/tool/graphing": { "store-every": ["24hours", "5min", "hour"] },
    "/user-manager/attribute": {
      "value-type": ["hex", "ip-address", "ip6-prefix", "macro", "string", "uint32"],
    },
    "/user-manager/payment": { method: ["authorize-net", "paypal"] },
    "/user-manager/profile": { "starts-when": ["assigned", "first-auth"] },
    "/user-manager/router": { protocol: radiusProtocol.options },
  };
