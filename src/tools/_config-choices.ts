import {
  checkGateway,
  logProtocol,
  logFormat,
  syslogTime,
  syslogFacility,
  syslogSeverity,
  bridgePortPriority,
  mvrpApplicantState,
  mvrpRegistrarState,
  nexthopChoice,
  originateDefault,
  radiusProtocol,
  tlsVersion,
} from "../core/schema";
import { Arp, DontFragment, SstpPfs } from "./_interface-options";
import { wifiBand, legacyBand, wifiWidth } from "./_wifi-options";

// Only closed scalar enums shared by the 7.26 reference and CLI. Named objects
// and lists can have completions too, but those aren't exhaustive.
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
  "channel.extension-channel": capsExtension,
  "security.group-encryption": capsGroup,
  "security.tls-mode": certificateMode,
};
const capsInterface = {
  "configuration.installation": installation,
  "configuration.keepalive-frames": keepalive,
};

export const configChoices: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> =
  {
    "/caps-man/aaa": { "called-format": calledFormat },
    "/caps-man/access-list": { action: accessAction, "vlan-mode": vlanMode },
    "/caps-man/actual-interface-configuration": { ...capsInterface, ...capsRadio },
    "/caps-man/channel": { band: legacyBand.options, "extension-channel": capsExtension },
    "/caps-man/configuration": {
      ...capsRadio,
      "datapath.vlan-mode": vlanMode,
      installation,
      "keepalive-frames": keepalive,
    },
    "/caps-man/datapath": { "vlan-mode": vlanMode },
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
    "/cmr/wifi": { ...wifiSecurity, "hw-protection-mode": wifiProtection },
    "/cmr/wifi/radio": { ...wifiChannel, "configuration.installation": ["indoor", "outdoor"] },
    "/disk/btrfs/transfer": { type: ["receive", "send"] },
    "/interface/6to4": { "dont-fragment": DontFragment.options },
    "/interface/bridge/port": {
      "mvrp-applicant-state": mvrpApplicantState.options,
      "mvrp-registrar-state": mvrpRegistrarState.options,
      priority: bridgePortPriority.options,
    },
    "/interface/eoipv6": { "dont-fragment": DontFragment.options },
    "/interface/ethernet": {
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
    },
    "/interface/ethernet/pon": {
      "omcc-version": [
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
      ],
    },
    "/interface/gre6": { "dont-fragment": DontFragment.options },
    "/interface/ipipv6": { "dont-fragment": DontFragment.options },
    "/interface/lte": { "sms-protocol": ["at", "auto", "mbim", "qmi"] },
    "/interface/lte/apn": {
      authentication: ["chap", "none", "pap"],
      "ip-type": ["auto", "ipv4", "ipv6"],
    },
    "/interface/lte/settings": {
      "esim-channel": ["at", "auto"],
      mode: ["auto", "mbim", "serial", "user"],
    },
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
      ...wifiChannel,
      ...wifiSecurity,
      "datapath.traffic-processing": trafficProcessing,
    },
    "/interface/wifi/datapath": { "traffic-processing": trafficProcessing },
    "/interface/wifi/easymesh": { role: ["agent", "controller", "controller-and-agent"] },
    "/interface/wifi/network": {
      ...wifiSecurity,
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
      "iw-network-type": [
        "emergency-only",
        "personal-device",
        "private",
        "private-with-guest",
        "public-chargeable",
        "public-free",
        "test",
        "wildcard",
      ],
    },
    "/interface/wireless/nstreme-dual": {
      "rx-band": nstremeBand,
      "rx-channel-width": nstremeWidth,
      "tx-band": nstremeBand,
      "tx-channel-width": nstremeWidth,
    },
    "/interface/wireless/security-profiles": { "radius-called-format": calledFormat },
    "/iot/bluetooth/advertisers": {
      "own-address-type": [
        "public",
        "random-static",
        "rpa-fallback-to-public",
        "rpa-fallback-to-random",
      ],
    },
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
      "spread-factor": ["SF10", "SF11", "SF12", "SF5", "SF6", "SF7", "SF8", "SF9"],
    },
    "/iot/lora/servers": { protocol: ["CUPS", "LNS", "UDP"] },
    "/ip/dhcp-server": {
      authoritative: ["after-10sec-delay", "after-2sec-delay", "no", "yes"],
      "bootp-support": ["dynamic", "none", "static"],
      "use-radius": useRadius,
    },
    "/ip/dhcp-server/matcher": { "matching-type": ["exact", "substring"] },
    "/ip/hotspot/user/profile": { "open-status-page": ["always", "http-login"] },
    "/ip/hotspot/walled-garden": { action: proxyAction },
    "/ip/ipsec/mode-config": { "use-responder-dns": ["exclusively", "no", "yes"] },
    "/ip/nat-pmp/interfaces": { type: ["external", "internal"] },
    "/ip/proxy/access": { action: ["allow", "deny", "redirect", "url-append"] },
    "/ip/proxy/cache": { action: proxyAction },
    "/ip/proxy/direct": { action: proxyAction },
    "/ip/socks": { "auth-method": ["none", "password"], version: ["4", "5"] },
    "/ipv6/address": { "from-pool-policy": ["recommended", "strict", "without-acquire"] },
    "/ipv6/dhcp-client": { "check-gateway": checkGateway.options },
    "/ipv6/dhcp-server": { "use-radius": useRadius },
    "/ipv6/dhcp-server/binding": { "ia-type": ["na", "pd"] },
    "/mpls/ldp": { "preferred-afi": ["ip", "ipv6"] },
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
    "/system/keymat-provider": { type: ["hkdf", "qkd"] },
    "/system/logging/action": {
      "remote-log-format": logFormat.options,
      "remote-protocol": logProtocol.options,
      "syslog-facility": syslogFacility.options,
      "syslog-severity": syslogSeverity.options,
      "syslog-time-format": syslogTime.options,
    },
    "/system/package/update": { "ip-version": ["auto", "ipv4", "ipv6"] },
    "/system/routerboard/usb": { type: ["USB-type-A", "auto", "mini-PCIe"] },
    "/user-manager/attribute": {
      "value-type": ["hex", "ip-address", "ip6-prefix", "macro", "string", "uint32"],
    },
    "/user-manager/payment": { method: ["authorize-net", "paypal"] },
    "/user-manager/profile": { "starts-when": ["assigned", "first-auth"] },
    "/user-manager/router": { protocol: radiusProtocol.options },
  };
