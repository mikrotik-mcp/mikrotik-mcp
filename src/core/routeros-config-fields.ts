/**
 * Literal per-operation properties from the RouterOS 7.26 CLI reference and 7.25.3 / 7.26rc4 /console/inspect
 * (base and extra packages). Keep selectors and executable hooks out of the
 * property lists. Only arguments whose complete choices are yes/no go in switches.
 */
import { crsChipControls, crsPortControls, wifiDriverFields, wifiDriverOverrides } from "./schema";
import { provisionMenus } from "./routeros-menus";

const wifiDriverProfileNames = Object.keys(wifiDriverFields).join(" ");
const wifiDriverRadioNames = Object.keys(wifiDriverOverrides).join(" ");

export interface FieldList {
  values?: string;
  switches?: string;
  bare?: string;
  /** Writable fields marked unset in the manual or listed by unset value-name completion. */
  unset?: string;
}
export type FieldMap = Readonly<Record<string, FieldList>>;

export const cmrActionFields = {
  "action.script": "script.name",
  "action.script-vars": "script.variables",
  "action.http-url": "webhook.url",
  "action.http-method": "webhook.method",
  "action.http-body": "webhook.body",
  "action.http-headers": "webhook.headers",
};

const lteDefaults = "esim-channel firmware-path info-polling-interval link-recovery-timer mode";
export const lteHardwareFields = [
  "sim-slot",
  "sim-link",
  "external-antenna",
  "log-dir",
  "log-filter-file",
  "log-file-count",
];

export const globalSetFields: FieldMap = {
  "/certificate/settings": {
    values: "crl-store",
    switches: "crl-download crl-use",
  },
  "/interface/ethernet/switch/l3hw-settings": {
    switches: "autorestart fasttrack-hw icmp-reply-on-error ipv6-hw",
  },
  "/interface/ethernet/switch/l3hw-settings/advanced": {
    values:
      "neigh-discovery-burst-delay neigh-discovery-burst-limit neigh-discovery-interval neigh-dump-retries neigh-keepalive-interval partial-offload-chunk route-index-delay-max route-index-delay-min route-queue-limit-high route-queue-limit-low shwp-reset-counter",
  },
  "/interface/ethernet/switch/qos/settings": {
    values:
      "cut-through-pcp lossless-buffers lossless-traffic-class mirror-buffers mirror-profile multicast-buffers shared-buffers wred-threshold",
    switches: "cut-through",
  },
  "/system/swos": {
    values:
      "address-acquisition-mode allow-from allow-from-ports allow-from-vlan identity static-ip-address",
  },
  "/cmr": {
    unset:
      "apptraffic-devices auto-labels controller-addresses fetch-comments local-id packages-cache-limit packages-cache-type packages-directory pairing-requirement track-topology upgrade-check-interval",
    values:
      "apptraffic-devices auto-labels controller-addresses packages-cache-limit packages-cache-type packages-directory pairing-requirement upgrade-check-interval",
    switches: "enabled fetch-comments track-topology",
  },
  "/cmr/client": {
    unset: "controller-addresses local-id pairing-requirement peer-id vrf",
    values: "controller-addresses pairing-requirement peer-id vrf",
    switches: "enabled",
  },
  "/interface/wifi/dashboard/settings": {
    unset: "wifi-log-bytes wifi-log-time",
    values: "wifi-log-bytes wifi-log-time",
  },
  "/interface/wifi/easymesh": {
    unset: "bhaul-configuration bridge dpp-onboarding fhaul-configurations role",
    values: "bhaul-configuration bridge fhaul-configurations role",
    switches: "dpp-onboarding enabled",
  },
  "/system/dashboard/settings": { unset: "uplink-interfaces", values: "uplink-interfaces" },
  "/tool/apptraffic": { switches: "enabled" },
  "/routing/settings": {
    unset: "connected-in-chain dynamic-in-chain",
    values:
      "check-gateway-ping-count check-gateway-ping-interval check-gateway-ping-timeout connected-in-chain dynamic-in-chain policy-rules",
    switches: "single-process",
  },
  "/ip/cloud/back-to-home-file/settings": { values: "prefer-relay-code" },
  "/system/package/update": { values: "channel mode check-certificate ip-version vrf" },
  "/interface/wireless/sniffer": {
    values: "channel-time memory-limit file-limit file-name streaming-server streaming-max-rate",
    switches: "receive-errors only-headers multiple-channels streaming-enabled",
  },
  "/interface/wireless/snooper": {
    values: "channel-time",
    switches: "multiple-channels receive-errors",
  },
  "/tool/netinstall/settings": {
    values: "cache-directory",
  },
  "/app/settings": {
    values: "disk download-path lan-bridge media-path router-ip app-store-urls registry-mirrors",
    unset: "download-path lan-bridge media-path router-ip",
    switches: "auto-update show-in-webfig",
  },
  "/caps-man/aaa": {
    values: "called-format interim-update mac-caching mac-format mac-mode",
  },
  "/caps-man/manager": {
    values: "ca-certificate certificate package-path upgrade-policy",
    switches: "enabled require-peer-certificate",
  },
  "/console/settings": { values: "tab-width", switches: "log-script-errors sanitize-names" },
  "/disk/settings": {
    values: "auto-media-interface auto-smb-user default-mount-point-template",
    switches: "auto-media-sharing auto-smb-sharing",
  },
  "/file/rsync-daemon": {
    switches: "enabled",
  },
  "/interface/bridge/settings": {
    switches: "allow-fast-path use-ip-firewall use-ip-firewall-for-pppoe use-ip-firewall-for-vlan",
  },
  "/interface/lte/settings": { values: [lteDefaults, ...lteHardwareFields].join(" ") },
  "/system/routerboard/modem": { values: "sim-slot" },
  "/system/routerboard/sim": { values: "sim-slot" },
  "/interface/wifi/cap": {
    unset:
      "caps-man-addresses caps-man-certificate-common-names caps-man-names certificate discovery-interfaces lock-to-caps-man mld-datapath mld-static slaves-datapath slaves-static",
    values:
      "caps-man-addresses caps-man-certificate-common-names caps-man-names certificate discovery-interfaces mld-datapath slaves-datapath",
    switches: "enabled lock-to-caps-man mld-static slaves-static",
  },
  "/interface/wifi/capsman": {
    unset:
      "ca-certificate certificate interfaces package-path require-peer-certificate upgrade-policy",
    values: "ca-certificate certificate interfaces package-path upgrade-policy",
    switches: "enabled require-peer-certificate",
  },
  "/interface/wifi/radio/settings": {
    unset: "default-country external-antenna wifi-band",
    values: "default-country wifi-band",
    switches: "external-antenna",
  },
  "/interface/wireless/align": {
    values: "audio-max audio-min audio-monitor filter-mac frame-size frames-per-second",
    switches: "active-mode receive-all ssid-all",
  },
  "/interface/wireless/cap": {
    values:
      "bridge caps-man-addresses caps-man-certificate-common-names caps-man-names certificate discovery-interfaces interfaces",
    switches: "enabled lock-to-caps-man static-virtual",
  },
  "/iot/modbus": {
    values: "hardware-port tcp-port timeout rx-switch-offset interframe-gap",
    switches: "disable-security-rules disabled",
  },
  "/iot/lora/traffic/options": {
    values: "pckt-limit",
    switches: "crc-errors",
  },
  "/iot/wiliot": {
    values: "advertiser features lat long scanner server wi-fi",
    switches: "spoof-gps",
  },
  "/iot/wiliot/options": {
    values: "pckt-limit token-refresh-handicap",
  },
  "/ip/dhcp-server/config": {
    values: "interim-update store-leases-disk",
    switches: "accounting",
  },
  "/ip/ipsec/settings": {
    values: "ddos-cookie-threshold interim-update",
    switches: "accounting xauth-use-radius",
  },
  "/ip/nat-pmp": {
    switches: "enabled",
  },
  "/ip/service/webserver": {
    switches:
      "acme-plain crl-plain graphs-plain graphs-secure index-plain index-secure rest-plain rest-secure scep-plain webfig-plain webfig-secure",
  },
  "/ip/socks": {
    values: "auth-method connection-idle-timeout max-connections port version vrf",
    switches: "enabled",
  },
  "/ip/tftp/settings": {
    values: "max-block-size vrf",
  },
  "/ip/traffic-flow/ipfix": {
    switches:
      "bytes dst-address dst-address-mask dst-mac-address dst-port first-forwarded gateway icmp-code icmp-type igmp-type in-interface ip-header-length ip-total-length ipv6-flow-label is-multicast last-forwarded nat-dst-address nat-dst-address6 nat-dst-port nat-events nat-src-address nat-src-address6 nat-src-port out-interface packets protocol src-address src-address-mask src-mac-address src-port sys-init-time tcp-ack-num tcp-flags tcp-seq-num tcp-window-size tos ttl udp-length",
  },
  "/ip/upnp": {
    switches: "allow-disable-external-interface enabled show-dummy-rule",
  },
  "/ipv6/nd/prefix/default": {
    values: "preferred-lifetime valid-lifetime",
    switches: "autonomous dhcp6-pd-preferred",
  },
  "/ipv6/nd/settings": {
    values: "router-advertisement-ignored-options router-advertisement-route-distance",
  },
  "/snmp": {
    values:
      "contact engine-id-suffix location src-address trap-generators trap-interfaces trap-target trap-version vrf",
    switches: "enabled",
  },
  "/system/clock/manual": {
    values: "dst-delta dst-end dst-start time-zone",
  },
  "/system/console/screen": {
    values: "blank-interval line-count",
  },
  "/system/health": {
    values: "state-after-reboot",
  },
  "/system/health/settings": {
    values:
      "fan-min-speed-percent fan-target-temp fan-full-speed-temp fan-control-interval fan-mode use-fan use-fan2 fan-switch fan-on-threshold cpu-overtemp-threshold cpu-overtemp-startup-delay",
    switches: "cpu-overtemp-check",
  },
  "/system/routerboard/settings": {
    values:
      "baud-rate boot-delay init-delay enter-setup-on boot-device boot-os boot-protocol etherboot-port preboot-etherboot preboot-etherboot-server preferred-architecture gpio-function cpu-mode cpu-frequency memory-frequency memory-data-rate protected-routerboot reformat-hold-button reformat-hold-button-max",
    switches:
      "auto-upgrade silent-boot disable-pci enable-jumper-reset force-backup-booter regulatory-domain-ce",
  },
  "/system/package/local-update/mirror": {
    values: "check-interval primary-server secondary-server user",
    switches: "enabled",
  },
  "/system/resource/hardware/usb-settings": {
    switches: "authorization",
  },
  "/system/routerboard/mode-button": { values: "hold-time on-event", switches: "enabled" },
  "/system/routerboard/reset-button": { values: "hold-time on-event", switches: "enabled" },
  "/system/routerboard/usb": { values: "type usb-mode" },
  "/system/routerboard/wps-button": { values: "hold-time on-event", switches: "enabled" },
  "/tool/graphing": {
    values: "page-refresh store-every",
  },
  "/tool/traffic-generator": {
    values: "latency-distribution-max stats-samples-to-keep test-id",
    switches: "measure-out-of-order",
  },
  "/user-manager/advanced": {
    values: "paypal-currency paypal-user web-private-username",
    switches: "paypal-allow paypal-use-sandbox",
  },
  "/user-manager/database": {
    values: "db-path",
  },
  "/user/settings": {
    values: "minimum-categories minimum-password-length",
  },
};

export const rowSetFields: FieldMap = {
  "/interface/ethernet/switch/qos/port": {
    values:
      "cut-through egress-rate-queue0 egress-rate-queue1 egress-rate-queue2 egress-rate-queue3 egress-rate-queue4 egress-rate-queue5 egress-rate-queue6 egress-rate-queue7 map pfc profile trust-l2 trust-l3 tx-manager",
  },
  "/cmr/alert": {
    unset: `${Object.keys(cmrActionFields).join(" ")} action.log action.log-prefix action.log-topics category connected cpu-above cpu-below disconnected-more-than hdd-above hdd-below health-above health-below health-value interface-change interface-type labels log-regex log-topics mem-above mem-below name rebooted reset-on-disconnect severity unpaired-device-connected upgrade-available upgrade-done upgrade-job-done`,
    values:
      "action.log action.log-prefix action.log-topics category comment cpu-above cpu-below disconnected-more-than hdd-above hdd-below health-above health-below health-value interface-change interface-type labels log-regex log-topics mem-above mem-below name severity upgrade-done upgrade-job-done",
    switches:
      "connected disabled rebooted reset-on-disconnect unpaired-device-connected upgrade-available",
  },
  "/cmr/device": {
    unset: "labels port-labels",
    values: "comment identity ids labels pairing-requirement port-labels",
  },
  "/cmr/layout": { unset: "file scale", values: "comment file name scale" },
  "/cmr/layout/node": {
    unset: "device target-layout x y",
    values: "comment device layout name target-layout x y",
  },
  "/cmr/layout/link": { values: "comment layout node1 node2" },
  "/cmr/upgrade": {
    unset: "fail-policy labels name schedule-time strategy",
    values: "channel comment fail-policy labels name order schedule-time strategy",
    switches: "disabled",
  },
  "/cmr/vlan": {
    unset: "labels port-labels role",
    values: "comment labels port-labels role vlan-ids",
    switches: "disabled",
  },
  "/cmr/wifi": {
    unset:
      "beacon-interval dtim-period hide-ssid hw-protection-mode labels max-clients mlo mode multicast-enhance qos-classifier security.authentication-types security.beacon-protection security.connect-group security.connect-priority security.dh-groups security.disable-pmkid security.eap-accounting security.eap-anonymous-identity security.eap-certificate-mode security.eap-methods security.eap-tls-certificate security.eap-username security.encryption security.ft security.ft-mobility-domain security.ft-nas-identifier security.ft-over-ds security.ft-preserve-vlanid security.ft-r0-key-lifetime security.ft-reassociation-deadline security.group-encryption security.group-key-update security.management-encryption security.management-protection security.multi-passphrase-group security.owe-transition-interface security.sae-anti-clogging-threshold security.sae-max-failure-rate security.sae-pwe security.wps ssid station-roaming vlan-id",
    values:
      "beacon-interval comment dtim-period hw-protection-mode labels max-clients mode multicast-enhance qos-classifier security.authentication-types security.beacon-protection security.connect-group security.connect-priority security.dh-groups security.eap-anonymous-identity security.eap-certificate-mode security.eap-methods security.eap-tls-certificate security.eap-username security.encryption security.ft-mobility-domain security.ft-nas-identifier security.ft-r0-key-lifetime security.ft-reassociation-deadline security.group-encryption security.group-key-update security.management-encryption security.management-protection security.multi-passphrase-group security.owe-transition-interface security.sae-anti-clogging-threshold security.sae-max-failure-rate security.sae-pwe security.wps ssid vlan-id",
    switches:
      "disabled hide-ssid mlo security.disable-pmkid security.eap-accounting security.ft security.ft-over-ds security.ft-preserve-vlanid station-roaming",
  },
  "/cmr/wifi/radio": {
    unset:
      "channel.afc channel.band channel.deprioritize-unii-3-4 channel.frequency channel.preamble-puncturing channel.reselect-interval channel.reselect-time channel.secondary-frequency channel.skip-dfs-channels channel.width configuration.antenna-gain configuration.chains configuration.country configuration.distance configuration.installation configuration.tx-chains configuration.tx-power labels security.authentication-types",
    values:
      "channel.band channel.frequency channel.reselect-interval channel.reselect-time channel.secondary-frequency channel.skip-dfs-channels channel.width comment configuration.antenna-gain configuration.chains configuration.country configuration.distance configuration.installation configuration.tx-chains configuration.tx-power labels security.authentication-types",
    switches: "channel.afc channel.deprioritize-unii-3-4 channel.preamble-puncturing disabled",
  },
  "/routing/gmp": {
    unset: "exclude sources",
    bare: "exclude",
    values: "comment groups interfaces sources",
    switches: "disabled",
  },
  "/routing/igmp-proxy/mfc": {
    values: "downstream-interfaces group source upstream-interface",
    switches: "disabled",
  },
  "/ip/media": {
    values: "allowed-hostname allowed-ip friendly-name interface path",
    switches: "disabled",
  },
  "/interface/6to4": {
    unset: "keepalive",
    values: "comment dont-fragment dscp keepalive local-address mtu name remote-address",
    switches: "clamp-tcp-mss disabled",
  },
  "/interface/gre6": {
    unset: "keepalive",
    values: "comment dont-fragment dscp keepalive local-address mtu name remote-address",
    switches: "clamp-tcp-mss disabled",
  },
  "/interface/eoipv6": {
    unset: "keepalive",
    values:
      "arp arp-timeout comment dont-fragment dscp keepalive local-address loop-protect loop-protect-disable-time loop-protect-send-interval mac-address mtu name remote-address tunnel-id",
    switches: "arp-accept clamp-tcp-mss disabled",
  },
  "/interface/ipipv6": {
    unset: "keepalive",
    values: "comment dont-fragment dscp keepalive local-address mtu name remote-address",
    switches: "clamp-tcp-mss disabled",
  },
  "/routing/pimsm/static-rp": { values: "address comment group instance", switches: "disabled" },
  "/user-manager/limitation": {
    values:
      "comment download-limit name rate-limit-burst-rx rate-limit-burst-threshold-rx rate-limit-burst-threshold-tx rate-limit-burst-time-rx rate-limit-burst-time-tx rate-limit-burst-tx rate-limit-min-rx rate-limit-min-tx rate-limit-priority rate-limit-rx rate-limit-tx reset-counters-interval reset-counters-start-time transfer-limit upload-limit uptime-limit",
  },
  "/user-manager/profile": {
    values: "comment name name-for-users override-shared-users price starts-when validity",
  },
  "/user-manager/router": {
    values: "address coa-port comment name protocol",
    switches: "disabled",
  },
  "/system/resource/irq": { values: "cpu" },
  "/special-login": { values: "channel port user", switches: "disabled" },
  "/zerotier/controller": {
    values: "comment instance ip-range ip6-range mtu multicast-limit name network routes",
    switches: "broadcast disabled ip6-6plane ip6-rfc4193 private",
  },
  "/zerotier/peer/hint": { values: "addresses comment identity instance", switches: "disabled" },
  // Restricted metadata and non-secret settings. No packet data or credential changes.

  "/app": {
    unset: "auto-update",
    values: "network network-pvid",
    switches: "auto-update disabled network-outgoing-access use-https",
  },
  "/file/sync": {
    values: "comment local-path mode remote-address remote-path user",
    switches: "disabled",
  },
  "/port/remote-access": {
    values: "comment port channel local-address remote-addresses ip-port protocol log-file",
    switches: "disabled",
  },
  "/system/keymat-provider": {
    values:
      "name type key-size hkdf-hash qkd-address qkd-certificate qkd-kme-id qkd-peer-sae-id qkd-cache-size",
    switches: "disabled",
  },
  "/tool/traffic-generator/port": {
    values: "name",
  },
  "/tool/traffic-generator/packet-template": {
    values: "name comment",
  },
  "/tool/traffic-generator/raw-packet-template": {
    values: "name comment",
  },
  "/tool/traffic-generator/stream": {
    values: "name",
  },
  "/interface/wifi/security/multi-passphrase": {
    unset: "expires isolation vlan-id",
    values: "comment expires group vlan-id",
    switches: "disabled isolation",
  },
  "/tool/calea": {
    values: "comment",
  },
  "/ip/firewall/calea": {
    values: "comment",
  },
  "/interface/bridge/calea": {
    values: "comment",
  },
  "/ppp/l2tp-secret": {
    values: "address comment",
  },
  "/user-manager/payment": {
    values: "user-message",
  },
  "/iot/modbus/security-rules": {
    values: "allowed-function-codes comment ip-range",
    switches: "disabled",
  },
  "/tool/netinstall": {
    unset: "ip-range mac-address",
    values:
      "auto-reboot comment extra-packages interface ip-range mac-address version script-file mode-file branding-and-custom-packages",
    switches:
      "allow-etherboot allow-flashfig apply-default-configuration install-once keep-old-configuration remove-branding wait disabled",
  },
  "/interface/macsec/profile": {
    values: "name ciphers server-priority",
  },
  "/routing/rip/keys": {
    values: "chain key-id valid-from valid-till",
    switches: "disabled",
  },
  "/ip/smb/users": {
    values: "name comment",
    switches: "read-only disabled",
  },
  "/ip/socks/users": {
    values: "name rate-limit",
    switches: "only-one disabled",
  },
  "/snmp/community": {
    values:
      "comment addresses denied-oids name authentication-protocol encryption-protocol security",
    switches: "disabled read-access write-access",
  },
  "/system/ntp/key": {
    values: "comment key-id",
  },
  "/caps-man/access-list": {
    unset:
      "action allow-signal-out-of-range ap-tx-limit client-to-client-forwarding client-tx-limit interface mac-address mac-address-mask radius-accounting signal-range ssid-regexp time vlan-id vlan-mode",
    values:
      "action allow-signal-out-of-range ap-tx-limit client-tx-limit comment interface mac-address mac-address-mask signal-range ssid-regexp time vlan-id vlan-mode",
    switches: "client-to-client-forwarding disabled radius-accounting",
  },
  "/caps-man/actual-interface-configuration": {
    unset:
      "channel.band channel.control-channel-width channel.extension-channel channel.frequency channel.reselect-interval channel.save-selected channel.secondary-frequency channel.skip-dfs-channels channel.tx-power configuration.country configuration.disconnect-timeout configuration.distance configuration.frame-lifetime configuration.guard-interval configuration.hide-ssid configuration.hw-protection-mode configuration.hw-protection-threshold configuration.hw-retries configuration.installation configuration.keepalive-frames configuration.load-balancing-group configuration.max-sta-count configuration.mode configuration.multicast-helper configuration.rx-chains configuration.ssid configuration.tx-chains datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.client-to-client-forwarding datapath.interface-list datapath.local-forwarding datapath.openflow-switch datapath.vlan-id datapath.vlan-mode security.authentication-types security.disable-pmkid security.eap-methods security.eap-radius-accounting security.encryption security.group-encryption",
    values:
      "arp arp-timeout channel.band channel.control-channel-width channel.extension-channel channel.frequency channel.reselect-interval channel.secondary-frequency channel.tx-power comment configuration.country configuration.disconnect-timeout configuration.distance configuration.frame-lifetime configuration.guard-interval configuration.hw-protection-mode configuration.hw-protection-threshold configuration.hw-retries configuration.installation configuration.keepalive-frames configuration.load-balancing-group configuration.max-sta-count configuration.mode configuration.multicast-helper configuration.rx-chains configuration.ssid configuration.tx-chains datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.interface-list datapath.openflow-switch datapath.vlan-id datapath.vlan-mode l2mtu mac-address master-interface mtu name radio-mac security.authentication-types security.eap-methods security.encryption security.group-encryption security.group-key-update security.tls-certificate security.tls-mode",
    switches:
      "channel.save-selected channel.skip-dfs-channels configuration.hide-ssid datapath.client-to-client-forwarding datapath.local-forwarding disable-running-check disabled security.disable-pmkid security.eap-radius-accounting",
  },
  "/caps-man/channel": {
    unset:
      "band control-channel-width extension-channel frequency reselect-interval save-selected secondary-frequency skip-dfs-channels tx-power",
    values:
      "band comment control-channel-width extension-channel frequency name reselect-interval secondary-frequency tx-power",
    switches: "save-selected skip-dfs-channels",
  },
  "/caps-man/configuration": {
    unset:
      "channel channel.band channel.control-channel-width channel.extension-channel channel.frequency channel.reselect-interval channel.save-selected channel.secondary-frequency channel.skip-dfs-channels channel.tx-power country datapath datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.client-to-client-forwarding datapath.interface-list datapath.local-forwarding datapath.openflow-switch datapath.vlan-id datapath.vlan-mode disconnect-timeout distance frame-lifetime guard-interval hide-ssid hw-protection-mode hw-protection-threshold hw-retries installation keepalive-frames load-balancing-group max-sta-count mode multicast-helper rates rates.basic rates.ht-basic-mcs rates.ht-supported-mcs rates.supported rates.vht-basic-mcs rates.vht-supported-mcs rx-chains security security.authentication-types security.disable-pmkid security.eap-methods security.eap-radius-accounting security.encryption security.group-encryption ssid tx-chains",
    values:
      "channel channel.band channel.control-channel-width channel.extension-channel channel.frequency channel.reselect-interval channel.secondary-frequency channel.tx-power comment country datapath datapath.arp datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.interface-list datapath.l2mtu datapath.mtu datapath.openflow-switch datapath.vlan-id datapath.vlan-mode disconnect-timeout distance frame-lifetime guard-interval hw-protection-mode hw-protection-threshold hw-retries installation keepalive-frames load-balancing-group max-sta-count mode multicast-helper name rates rates.basic rates.ht-basic-mcs rates.ht-supported-mcs rates.supported rates.vht-basic-mcs rates.vht-supported-mcs rx-chains security security.authentication-types security.eap-methods security.encryption security.group-encryption security.group-key-update security.tls-certificate security.tls-mode ssid tx-chains",
    switches:
      "channel.save-selected channel.skip-dfs-channels datapath.client-to-client-forwarding datapath.local-forwarding hide-ssid security.disable-pmkid security.eap-radius-accounting",
  },
  "/caps-man/datapath": {
    unset:
      "bridge bridge-cost bridge-horizon client-to-client-forwarding interface-list local-forwarding openflow-switch vlan-id vlan-mode",
    values:
      "arp bridge bridge-cost bridge-horizon comment interface-list l2mtu mtu name openflow-switch vlan-id vlan-mode",
    switches: "client-to-client-forwarding local-forwarding",
  },
  "/caps-man/interface": {
    unset:
      "channel channel.band channel.control-channel-width channel.extension-channel channel.frequency channel.reselect-interval channel.save-selected channel.secondary-frequency channel.skip-dfs-channels channel.tx-power configuration configuration.country configuration.disconnect-timeout configuration.distance configuration.frame-lifetime configuration.guard-interval configuration.hide-ssid configuration.hw-protection-mode configuration.hw-protection-threshold configuration.hw-retries configuration.installation configuration.keepalive-frames configuration.load-balancing-group configuration.max-sta-count configuration.mode configuration.multicast-helper configuration.rx-chains configuration.ssid configuration.tx-chains datapath datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.client-to-client-forwarding datapath.interface-list datapath.local-forwarding datapath.openflow-switch datapath.vlan-id datapath.vlan-mode rates rates.basic rates.ht-basic-mcs rates.ht-supported-mcs rates.supported rates.vht-basic-mcs rates.vht-supported-mcs security security.authentication-types security.disable-pmkid security.eap-methods security.eap-radius-accounting security.encryption security.group-encryption",
    values:
      "arp arp-timeout channel channel.band channel.control-channel-width channel.extension-channel channel.frequency channel.reselect-interval channel.secondary-frequency channel.tx-power comment configuration configuration.country configuration.disconnect-timeout configuration.distance configuration.frame-lifetime configuration.guard-interval configuration.hw-protection-mode configuration.hw-protection-threshold configuration.hw-retries configuration.installation configuration.keepalive-frames configuration.load-balancing-group configuration.max-sta-count configuration.mode configuration.multicast-helper configuration.rx-chains configuration.ssid configuration.tx-chains datapath datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.interface-list datapath.openflow-switch datapath.vlan-id datapath.vlan-mode l2mtu mac-address master-interface mtu name radio-mac radio-name rates rates.basic rates.ht-basic-mcs rates.ht-supported-mcs rates.supported rates.vht-basic-mcs rates.vht-supported-mcs security security.authentication-types security.eap-methods security.encryption security.group-encryption security.group-key-update security.tls-certificate security.tls-mode",
    switches:
      "channel.save-selected channel.skip-dfs-channels configuration.hide-ssid datapath.client-to-client-forwarding datapath.local-forwarding disable-running-check disabled security.disable-pmkid security.eap-radius-accounting",
  },
  "/caps-man/manager/interface": {
    values: "comment interface",
    switches: "disabled forbid",
  },
  "/caps-man/provisioning": {
    values:
      "action comment common-name-regexp hw-supported-modes identity-regexp ip-address-ranges master-configuration name-format name-prefix radio-mac slave-configurations",
    switches: "disabled",
  },
  "/caps-man/rates": {
    unset: "basic ht-basic-mcs ht-supported-mcs supported vht-basic-mcs vht-supported-mcs",
    values:
      "basic comment ht-basic-mcs ht-supported-mcs name supported vht-basic-mcs vht-supported-mcs",
  },
  "/caps-man/security": {
    unset:
      "authentication-types disable-pmkid eap-methods eap-radius-accounting encryption group-encryption",
    values:
      "authentication-types comment eap-methods encryption group-encryption group-key-update name tls-certificate tls-mode",
    switches: "disable-pmkid eap-radius-accounting",
  },
  "/certificate": {
    values:
      "common-name country days-valid digest-algorithm key-size key-usage locality name organization state subject-alt-name trust-store unit",
    switches: "trusted",
  },
  "/certificate/scep-server": {
    values: "ca-cert days-valid next-ca-cert path request-lifetime",
    switches: "disabled",
  },
  "/certificate/scep-server/ra": {
    values:
      "ca-identity fingerprint-algorithm name ra-path ra-transaction-lifetime server-url template",
    switches: "disabled on-smart-card",
  },
  "/disk/btrfs/filesystem": {
    values: "default-subvolume label",
  },
  "/disk/btrfs/subvolume": {
    values: "fs mountpoint name parent",
    switches: "mount read-only",
  },
  "/dude/agent": {
    values: "comment name",
  },
  "/dude/device": {
    values: "comment name",
  },
  "/dude/device-type": {
    values: "comment name",
  },
  "/dude/notification": {
    values: "comment name",
  },
  "/dude/probe": {
    values: "comment name",
  },
  "/dude/ros/address": {
    values: "address broadcast comment device interface netmask network",
    switches: "disabled",
  },
  "/dude/ros/arp": {
    values: "address comment device interface mac-address",
    switches: "disabled published",
  },
  "/dude/ros/health": {
    values:
      "cpu-overtemp-startup-delay cpu-overtemp-threshold device fan-mode fan-on-threshold fan-switch psu1-state psu2-state use-fan use-fan2",
    switches: "cpu-overtemp-check",
  },
  "/dude/ros/interface": {
    values: "comment device l2mtu mtu name",
    switches: "disabled",
  },
  "/dude/ros/lease": {
    unset: "insert-queue-before",
    values:
      "address address-lists client-id comment device dhcp-option dhcp-option-set insert-queue-before lease-time mac-address rate-limit server",
    switches: "always-broadcast block-access disabled use-src-mac",
  },
  "/dude/ros/neighbor": {
    values: "device",
  },
  "/dude/ros/queue": {
    unset: "dst target time",
    values:
      "bucket-size burst-limit burst-threshold burst-time comment device dst limit-at max-limit name packet-marks parent priority queue target time total-bucket-size total-burst-limit total-burst-threshold total-burst-time total-limit-at total-max-limit total-priority total-queue",
    switches: "disabled",
  },
  "/dude/ros/resource": {
    values: "device",
  },
  "/dude/ros/route": {
    unset:
      "bgp-as-path bgp-atomic-aggregate bgp-communities bgp-local-pref bgp-med bgp-origin bgp-prepend check-gateway distance pref-src route-tag routing-mark",
    values:
      "bgp-as-path bgp-communities bgp-local-pref bgp-med bgp-origin bgp-prepend check-gateway comment device distance dst-address gateway pref-src route-tag routing-mark scope target-scope type vrf-interface",
    switches: "bgp-atomic-aggregate disabled",
  },
  "/dude/ros/routerboard": {
    values: "device",
  },
  "/dude/service": {
    values: "comment name",
  },
  "/interface/bridge/host": {
    unset: "vid",
    values: "bridge comment interface mac-address vid",
    switches: "disabled",
  },
  "/interface/bridge/mdb": {
    unset: "vid",
    values: "bridge comment group interface vid",
    switches: "disabled",
  },
  "/interface/bridge/msti": {
    values: "bridge comment identifier priority vlan-mapping",
    switches: "disabled",
  },
  "/interface/bridge/port": {
    unset: "internal-path-cost path-cost",
    values:
      "bridge comment edge frame-types horizon interface internal-path-cost learn multicast-router mvrp-applicant-state mvrp-registrar-state path-cost point-to-point priority pvid",
    switches:
      "auto-isolate bpdu-guard broadcast-flood disabled fast-leave hw ingress-filtering restricted-role restricted-tcn tag-stacking trusted trusted-arp trusted-dhcpv6 trusted-ipsg trusted-ra unknown-multicast-flood unknown-unicast-flood",
  },
  "/interface/bridge/port/mst-override": {
    unset: "internal-path-cost",
    values: "comment identifier interface internal-path-cost priority",
    switches: "disabled",
  },
  "/interface/bridge/vlan": {
    values: "bridge comment mvrp-forbidden tagged untagged vlan-ids",
    switches: "disabled",
  },
  "/interface/ethernet": {
    unset: "sfp-shutdown-temperature",
    values:
      "advertise arp arp-timeout cable-settings combo-mode comment equipment-id hw-version omcc-version sw-version vendor-id fec-mode l2mtu loop-protect loop-protect-disable-time loop-protect-send-interval mac-address mtu name orig-mac-address passthrough-interface rx-flow-control sfp-rate-select sfp-shutdown-temperature speed tx-flow-control",
    switches:
      "arp-accept auto-negotiation disable-running-check disabled mdix-enable sfp-ignore-rx-los",
  },
  "/interface/ethernet/pon": {
    values: "equipment-id hw-version name omcc-version sw-version vendor-id",
    switches: "disabled",
  },
  "/interface/l2tp-client": {
    values:
      "allow comment connect-to default-route-distance keepalive-timeout l2tp-proto-version l2tpv3-circuit-id l2tpv3-cookie-length l2tpv3-digest-hash max-mru max-mtu mrru name profile src-address use-peer-dns user",
    switches:
      "add-default-route allow-fast-path dial-on-demand disabled random-source-port use-ipsec",
  },
  "/interface/l2tp-ether": {
    unset: "mac-address",
    values:
      "circuit-id comment connect-to cookie-length digest-hash l2tp-proto-version local-address local-session-id local-tunnel-id mac-address mtu name peer-cookie remote-session-id remote-tunnel-id send-cookie",
    switches: "allow-fast-path disabled unmanaged-mode use-ipsec use-l2-specific-sublayer",
  },
  "/interface/l2tp-server": {
    values: "comment name user",
    switches: "disabled",
  },
  "/interface/list": {
    values: "comment exclude include name",
  },
  "/interface/list/member": {
    values: "comment interface list",
    switches: "disabled",
  },
  "/interface/lte/apn": {
    values:
      "apn authentication comment default-route-distance ip-type ipv6-interface name passthrough-interface passthrough-mac passthrough-subnet-size user",
    switches: "add-default-route use-network-apn use-peer-dns",
  },
  "/interface/macsec": {
    values: "cak ckn comment interface mtu name profile",
    switches: "disabled",
  },
  "/interface/mesh": {
    values:
      "admin-mac arp arp-timeout comment hwmp-default-hoplimit hwmp-prep-lifetime hwmp-preq-retries hwmp-preq-waiting-time hwmp-rann-interval hwmp-rann-lifetime hwmp-rann-propagation-delay mtu name",
    switches:
      "auto-mac disabled hwmp-preq-destination-only hwmp-preq-reply-and-forward mesh-portal reoptimize-paths",
  },
  "/interface/mesh/port": {
    values: "comment hello-interval interface mesh path-cost port-type",
    switches: "disabled",
  },
  "/interface/ovpn-server": {
    values: "comment name user",
    switches: "disabled",
  },
  "/interface/ppp-client": {
    unset: "network-mode",
    values:
      "allow apn comment data-channel default-route-distance info-channel keepalive-timeout max-mru max-mtu modem-init mrru name network-mode phone port profile remote-address user dial-command",
    switches: "add-default-route dial-on-demand disabled null-modem use-peer-dns",
  },
  "/interface/ppp-server": {
    values:
      "authentication comment data-channel max-mru max-mtu modem-init mrru name port profile ring-count",
    switches: "disabled null-modem",
  },
  "/interface/pppoe-server": {
    values: "comment name service user",
    switches: "disabled",
  },
  "/interface/pptp-client": {
    values:
      "allow comment connect-to default-route-distance keepalive-timeout max-mru max-mtu mrru name profile use-peer-dns user",
    switches: "add-default-route dial-on-demand disabled",
  },
  "/interface/pptp-server": {
    values: "comment name user",
    switches: "disabled",
  },
  "/interface/sstp-client": {
    values:
      "authentication certificate ciphers comment connect-to default-route-distance http-proxy keepalive-timeout max-mru max-mtu mrru name pfs port profile proxy-port tls-version user",
    switches:
      "add-default-route add-sni dial-on-demand disabled verify-server-address-from-certificate verify-server-certificate",
  },
  "/interface/sstp-server": {
    values: "comment name user",
    switches: "disabled",
  },
  "/interface/veth": {
    values: "address comment container-mac-address gateway gateway6 mac-address name",
    switches: "dhcp disabled",
  },
  "/interface/vpls": {
    unset:
      "bridge bridge-cost bridge-horizon bridge-pvid cisco-static-id pw-control-word pw-l2mtu pw-type vpls-id",
    values:
      "arp arp-timeout bridge bridge-cost bridge-horizon bridge-pvid cisco-static-id comment mac-address mtu name peer pw-control-word pw-l2mtu pw-type vpls-id",
    switches: "disable-running-check disabled",
  },
  "/interface/vxlan/vteps": {
    values: "comment interface port remote-ip",
    switches: "disabled",
  },
  "/interface/wifi/aaa": {
    unset:
      "called-format calling-format interim-update mac-caching nas-identifier password-format username-format",
    values:
      "called-format calling-format comment interim-update mac-caching name nas-identifier password-format username-format",
    switches: "disabled",
  },
  "/interface/wifi/access-list": {
    unset:
      "action allow-signal-out-of-range client-isolation days interface mac-address mac-address-mask multi-passphrase-group radius-accounting signal-range ssid-regexp time vlan-id",
    values:
      "action allow-signal-out-of-range comment days interface mac-address mac-address-mask multi-passphrase-group signal-range ssid-regexp time vlan-id",
    switches: "client-isolation disabled radius-accounting",
  },
  "/interface/wifi/channel": {
    unset:
      "afc band deprioritize-unii-3-4 frequency preamble-puncturing reselect-interval reselect-time secondary-frequency skip-dfs-channels width",
    values:
      "band comment frequency name reselect-interval reselect-time secondary-frequency skip-dfs-channels width",
    switches: "afc deprioritize-unii-3-4 disabled preamble-puncturing",
  },
  "/interface/wifi/configuration": {
    unset: `aaa aaa.called-format aaa.calling-format aaa.interim-update aaa.mac-caching aaa.nas-identifier aaa.password-format aaa.username-format antenna-gain beacon-interval chains channel channel.afc channel.band channel.deprioritize-unii-3-4 channel.frequency channel.preamble-puncturing channel.reselect-interval channel.reselect-time channel.secondary-frequency channel.skip-dfs-channels channel.width country datapath datapath.batman-adv datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.client-isolation datapath.interface-list datapath.openflow-switch datapath.traffic-processing datapath.vlan-id distance dtim-period hide-ssid hw-protection-mode installation interworking interworking.3gpp-info interworking.3gpp-info-raw interworking.authentication-types interworking.connection-capabilities interworking.domain-names interworking.esr interworking.hessid interworking.hotspot20 interworking.hotspot20-dgaf interworking.internet interworking.ipv4-availability interworking.ipv6-availability interworking.network-type interworking.operational-classes interworking.operator-names interworking.realms interworking.realms-raw interworking.roaming-ois interworking.uesa interworking.venue interworking.venue-names interworking.wan-at-capacity interworking.wan-downlink interworking.wan-downlink-load interworking.wan-measurement-duration interworking.wan-status interworking.wan-symmetric interworking.wan-uplink interworking.wan-uplink-load manager max-clients mode multicast-enhance qos-classifier security security.authentication-types security.beacon-protection security.connect-group security.connect-priority security.dh-groups security.disable-pmkid security.eap-accounting security.eap-anonymous-identity security.eap-certificate-mode security.eap-methods security.eap-tls-certificate security.eap-username security.encryption security.ft security.ft-mobility-domain security.ft-nas-identifier security.ft-over-ds security.ft-preserve-vlanid security.ft-r0-key-lifetime security.ft-reassociation-deadline security.group-encryption security.group-key-update security.management-encryption security.management-protection security.multi-passphrase-group security.owe-transition-interface security.sae-anti-clogging-threshold security.sae-max-failure-rate security.sae-pwe security.wps ssid station-roaming steering steering.2g-probe-delay steering.neighbor-group steering.rrm steering.transition-request-count steering.transition-request-period steering.transition-threshold steering.transition-threshold-time steering.transition-time steering.wnm tx-chains tx-power ${wifiDriverProfileNames}`,
    values: `aaa aaa.called-format aaa.calling-format aaa.interim-update aaa.mac-caching aaa.nas-identifier aaa.password-format aaa.username-format antenna-gain beacon-interval chains channel channel.band channel.frequency channel.reselect-interval channel.reselect-time channel.secondary-frequency channel.skip-dfs-channels channel.width comment country datapath datapath.batman-adv datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.interface-list datapath.openflow-switch datapath.traffic-processing datapath.vlan-id distance dtim-period hw-protection-mode installation interworking interworking.3gpp-info interworking.3gpp-info-raw interworking.authentication-types interworking.connection-capabilities interworking.domain-names interworking.hessid interworking.ipv4-availability interworking.ipv6-availability interworking.network-type interworking.operational-classes interworking.operator-names interworking.realms interworking.realms-raw interworking.roaming-ois interworking.venue interworking.venue-names interworking.wan-downlink interworking.wan-downlink-load interworking.wan-measurement-duration interworking.wan-status interworking.wan-uplink interworking.wan-uplink-load manager max-clients mode multicast-enhance name qos-classifier security security.authentication-types security.beacon-protection security.connect-group security.connect-priority security.dh-groups security.eap-anonymous-identity security.eap-certificate-mode security.eap-methods security.eap-tls-certificate security.eap-username security.encryption security.ft-mobility-domain security.ft-nas-identifier security.ft-r0-key-lifetime security.ft-reassociation-deadline security.group-encryption security.group-key-update security.management-encryption security.management-protection security.multi-passphrase-group security.owe-transition-interface security.sae-anti-clogging-threshold security.sae-max-failure-rate security.sae-pwe security.wps ssid steering steering.neighbor-group steering.transition-request-count steering.transition-request-period steering.transition-threshold steering.transition-threshold-time steering.transition-time tx-chains tx-power ${wifiDriverProfileNames}`,
    switches:
      "channel.afc channel.deprioritize-unii-3-4 channel.preamble-puncturing datapath.client-isolation disabled hide-ssid interworking.esr interworking.hotspot20 interworking.hotspot20-dgaf interworking.internet interworking.uesa interworking.wan-at-capacity interworking.wan-symmetric security.disable-pmkid security.eap-accounting security.ft security.ft-over-ds security.ft-preserve-vlanid station-roaming steering.2g-probe-delay steering.rrm steering.wnm",
  },
  "/interface/wifi/datapath": {
    unset:
      "batman-adv bridge bridge-cost bridge-horizon client-isolation interface-list openflow-switch traffic-processing vlan-id",
    values:
      "batman-adv bridge bridge-cost bridge-horizon comment interface-list name openflow-switch traffic-processing vlan-id",
    switches: "client-isolation disabled",
  },
  "/interface/wifi/interworking": {
    unset:
      "3gpp-info 3gpp-info-raw authentication-types connection-capabilities domain-names esr hessid hotspot20 hotspot20-dgaf internet ipv4-availability ipv6-availability network-type operational-classes operator-names realms realms-raw roaming-ois uesa venue venue-names wan-at-capacity wan-downlink wan-downlink-load wan-measurement-duration wan-status wan-symmetric wan-uplink wan-uplink-load",
    values:
      "3gpp-info 3gpp-info-raw authentication-types comment connection-capabilities domain-names hessid ipv4-availability ipv6-availability name network-type operational-classes operator-names realms realms-raw roaming-ois venue venue-names wan-downlink wan-downlink-load wan-measurement-duration wan-status wan-uplink wan-uplink-load",
    switches: "disabled esr hotspot20 hotspot20-dgaf internet uesa wan-at-capacity wan-symmetric",
  },
  "/interface/wifi/network": {
    unset:
      "aaa.called-format aaa.calling-format aaa.interim-update aaa.mac-caching aaa.nas-identifier aaa.password-format aaa.username-format beacon-interval datapath.batman-adv datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.client-isolation datapath.interface-list datapath.openflow-switch datapath.traffic-processing datapath.vlan-id dtim-period hide-ssid hw-protection-mode interworking.3gpp-info interworking.3gpp-info-raw interworking.authentication-types interworking.connection-capabilities interworking.domain-names interworking.esr interworking.hessid interworking.hotspot20 interworking.hotspot20-dgaf interworking.internet interworking.ipv4-availability interworking.ipv6-availability interworking.network-type interworking.operational-classes interworking.operator-names interworking.realms interworking.realms-raw interworking.roaming-ois interworking.uesa interworking.venue interworking.venue-names interworking.wan-at-capacity interworking.wan-downlink interworking.wan-downlink-load interworking.wan-measurement-duration interworking.wan-status interworking.wan-symmetric interworking.wan-uplink interworking.wan-uplink-load labels max-clients mlo mode multicast-enhance qos-classifier security.authentication-types security.beacon-protection security.connect-group security.connect-priority security.dh-groups security.disable-pmkid security.eap-accounting security.eap-anonymous-identity security.eap-certificate-mode security.eap-methods security.eap-tls-certificate security.eap-username security.encryption security.ft security.ft-mobility-domain security.ft-nas-identifier security.ft-over-ds security.ft-preserve-vlanid security.ft-r0-key-lifetime security.ft-reassociation-deadline security.group-encryption security.group-key-update security.management-encryption security.management-protection security.multi-passphrase-group security.owe-transition-interface security.sae-anti-clogging-threshold security.sae-max-failure-rate security.sae-pwe security.wps ssid station-roaming steering.2g-probe-delay steering.neighbor-group steering.rrm steering.transition-request-count steering.transition-request-period steering.transition-threshold steering.transition-threshold-time steering.transition-time steering.wnm",
    values:
      "aaa.called-format aaa.calling-format aaa.interim-update aaa.mac-caching aaa.nas-identifier aaa.password-format aaa.username-format beacon-interval comment datapath.batman-adv datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.interface-list datapath.openflow-switch datapath.traffic-processing datapath.vlan-id dtim-period hw-protection-mode interworking.3gpp-info interworking.3gpp-info-raw interworking.authentication-types interworking.connection-capabilities interworking.domain-names interworking.hessid interworking.ipv4-availability interworking.ipv6-availability interworking.network-type interworking.operational-classes interworking.operator-names interworking.realms interworking.realms-raw interworking.roaming-ois interworking.venue interworking.venue-names interworking.wan-downlink interworking.wan-downlink-load interworking.wan-measurement-duration interworking.wan-status interworking.wan-uplink interworking.wan-uplink-load labels max-clients mode multicast-enhance qos-classifier security.authentication-types security.beacon-protection security.connect-group security.connect-priority security.dh-groups security.eap-anonymous-identity security.eap-certificate-mode security.eap-methods security.eap-tls-certificate security.eap-username security.encryption security.ft-mobility-domain security.ft-nas-identifier security.ft-r0-key-lifetime security.ft-reassociation-deadline security.group-encryption security.group-key-update security.management-encryption security.management-protection security.multi-passphrase-group security.owe-transition-interface security.sae-anti-clogging-threshold security.sae-max-failure-rate security.sae-pwe security.wps ssid steering.neighbor-group steering.transition-request-count steering.transition-request-period steering.transition-threshold steering.transition-threshold-time steering.transition-time",
    switches:
      "datapath.client-isolation disabled hide-ssid interworking.esr interworking.hotspot20 interworking.hotspot20-dgaf interworking.internet interworking.uesa interworking.wan-at-capacity interworking.wan-symmetric mlo security.disable-pmkid security.eap-accounting security.ft security.ft-over-ds security.ft-preserve-vlanid station-roaming steering.2g-probe-delay steering.rrm steering.wnm",
  },
  "/interface/wifi/network/radio": {
    unset:
      "channel.afc channel.band channel.deprioritize-unii-3-4 channel.frequency channel.preamble-puncturing channel.reselect-interval channel.reselect-time channel.secondary-frequency channel.skip-dfs-channels channel.width configuration.antenna-gain configuration.chains configuration.country configuration.distance configuration.installation configuration.tx-chains configuration.tx-power extra-labels labels security.authentication-types",
    values:
      "channel.band channel.frequency channel.reselect-interval channel.reselect-time channel.secondary-frequency channel.skip-dfs-channels channel.width comment configuration.antenna-gain configuration.chains configuration.country configuration.distance configuration.installation configuration.tx-chains configuration.tx-power extra-labels labels security.authentication-types",
    switches: "channel.afc channel.deprioritize-unii-3-4 channel.preamble-puncturing disabled",
  },
  "/interface/wifi/provisioning": {
    unset:
      "address-ranges common-name-regexp identity-regexp master-configuration multi-link-mode radio-mac slave-configurations supported-bands supported-hw-caps",
    values:
      "action address-ranges comment common-name-regexp identity-regexp master-configuration multi-link-mode name-format radio-mac slave-configurations slave-name-format supported-bands supported-hw-caps",
    switches: "disabled",
  },
  "/interface/wifi/security": {
    unset:
      "authentication-types beacon-protection connect-group connect-priority dh-groups disable-pmkid eap-accounting eap-anonymous-identity eap-certificate-mode eap-methods eap-tls-certificate eap-username encryption ft ft-mobility-domain ft-nas-identifier ft-over-ds ft-preserve-vlanid ft-r0-key-lifetime ft-reassociation-deadline group-encryption group-key-update management-encryption management-protection multi-passphrase-group owe-transition-interface sae-anti-clogging-threshold sae-max-failure-rate sae-pwe wps",
    values:
      "authentication-types beacon-protection comment connect-group connect-priority dh-groups eap-anonymous-identity eap-certificate-mode eap-methods eap-tls-certificate eap-username encryption ft-mobility-domain ft-nas-identifier ft-r0-key-lifetime ft-reassociation-deadline group-encryption group-key-update management-encryption management-protection multi-passphrase-group name owe-transition-interface sae-anti-clogging-threshold sae-max-failure-rate sae-pwe wps",
    switches: "disable-pmkid disabled eap-accounting ft ft-over-ds ft-preserve-vlanid",
  },
  "/interface/wifi/steering": {
    unset:
      "2g-probe-delay neighbor-group rrm transition-request-count transition-request-period transition-threshold transition-threshold-time transition-time wnm",
    values:
      "comment name neighbor-group transition-request-count transition-request-period transition-threshold transition-threshold-time transition-time",
    switches: "2g-probe-delay disabled rrm wnm",
  },
  "/interface/wifi/steering/neighbor-group": {
    values: "comment",
  },
  "/interface/wireless/access-list": {
    unset: "time",
    values:
      "allow-signal-out-of-range ap-tx-limit client-tx-limit comment interface mac-address signal-range time vlan-id vlan-mode",
    switches: "authentication disabled forwarding",
  },
  "/interface/wireless/channels": {
    values: "band comment extension-channel frequency list name width",
    switches: "disabled",
  },
  "/interface/wireless/connect-list": {
    values:
      "3gpp allow-signal-out-of-range area-prefix comment interface interworking iw-asra iw-authentication-types iw-connection-capabilities iw-esr iw-hessid iw-hotspot20 iw-hotspot20-dgaf iw-internet iw-ipv4-availability iw-ipv6-availability iw-network-type iw-realms iw-roaming-ois iw-uesa iw-venue mac-address security-profile signal-range ssid wireless-protocol",
    switches: "connect disabled",
  },
  "/interface/wireless/interworking-profiles": {
    values:
      "3gpp-info 3gpp-raw authentication-types comment connection-capabilities domain-names hessid ipv4-availability ipv6-availability name network-type operational-classes operator-names realms realms-raw roaming-ois venue venue-names wan-downlink wan-downlink-load wan-measurement-duration wan-status wan-uplink wan-uplink-load",
    switches: "asra esr hotspot20 hotspot20-dgaf internet uesa wan-at-capacity wan-symmetric",
  },
  "/interface/wireless/manual-tx-power-table": {
    values: "comment manual-tx-powers",
  },
  "/interface/wireless/nstreme": {
    values: "comment framer-limit framer-policy",
    switches: "disable-csma enable-nstreme enable-polling",
  },
  "/interface/wireless/nstreme-dual": {
    values:
      "arp arp-timeout comment framer-limit framer-policy ht-channel-width ht-guard-interval ht-rates ht-streams l2mtu mtu name rates-a/g rates-b remote-mac rx-band rx-channel-width rx-frequency rx-radio tx-band tx-channel-width tx-frequency tx-radio",
    switches: "disable-csma disable-running-check disabled",
  },
  "/interface/wireless/security-profiles": {
    values:
      "authentication-types comment eap-methods group-ciphers group-key-update interim-update management-protection mode mschapv2-username name radius-called-format radius-mac-caching radius-mac-format radius-mac-mode static-algo-0 static-algo-1 static-algo-2 static-algo-3 static-sta-private-algo static-transmit-key supplicant-identity tls-certificate tls-mode unicast-ciphers",
    switches: "disable-pmkid radius-eap-accounting radius-mac-accounting radius-mac-authentication",
  },
  "/interface/wireless/wds": {
    values: "arp arp-timeout comment l2mtu master-interface mtu name wds-address",
    switches: "disable-running-check disabled",
  },
  "/interface/xfrm": {
    values: "comment mtu name",
    switches: "disabled",
  },
  "/iot/bluetooth": { values: "antenna name random-static-address" },
  "/iot/bluetooth/advertisers": {
    values: "ad-structures channel-map max-interval min-interval own-address-type phy",
    switches: "disabled legacy",
  },
  "/iot/bluetooth/advertisers/ad-structures": {
    values: "data name type",
  },
  "/iot/bluetooth/peripheral-devices": {
    values: "address address-type name",
    switches: "persist",
  },
  "/iot/bluetooth/scanners": {
    values: "filter-duplicates filter-policy interval own-address-type phy type window",
    switches: "disabled",
  },
  "/iot/bluetooth/whitelist": {
    values: "address address-type comment device",
    switches: "disabled",
  },
  "/iot/lora": {
    values:
      "alt antenna antenna-gain channel-plan forward ftime-mode gateway-id lat listen-time long name network rssi-threshold servers tx-immediate-delay-us",
    switches: "disabled lbt-enabled spoof-gps",
  },
  "/iot/lora/channels": {
    values: "bandwidth datarate freq-off radio spread-factor",
    switches: "disabled",
  },
  "/iot/lora/joineui": {
    values: "joineuis name type",
    switches: "logging",
  },
  "/iot/lora/netid": {
    values: "name netids type",
    switches: "logging",
  },
  "/iot/lora/radios": {
    values: "center-freq tx-freq-max tx-freq-min",
    switches: "disabled",
  },
  "/iot/lora/servers": {
    values: "address certificate down-port interval joineui name netid port protocol up-port",
    switches: "ssl",
  },
  "/iot/mqtt/brokers": {
    values:
      "address certificate client-id keep-alive name parallel-scripts-limit port username will-message will-qos will-topic",
    switches: "auto-connect ssl will-retain",
  },
  "/iot/mqtt/subscriptions": {
    values: "broker qos topic on-message",
  },
  "/iot/wiliot/servers": {
    values: "address certificate name port",
    switches: "ssl",
  },
  "/ip/arp": {
    values: "address comment interface mac-address",
    switches: "disabled published",
  },
  "/ip/dhcp-client/option": {
    values: "code comment name value",
  },
  "/ip/dhcp-server": {
    values:
      "add-dns-entries-suffix address-lists address-pool authoritative bootp-lease-time bootp-support client-mac-limit comment delay-threshold dhcp-option-set dynamic-lease-identifiers insert-queue-before interface lease-time lease-script name parent-queue relay server-address use-radius",
    switches:
      "add-arp add-dns-entries allow-dual-stack-queue always-broadcast conflict-detection disabled ipv6-only-preferred support-broadband-tr101 use-framed-as-classless use-reconfigure",
  },
  "/ip/dhcp-server/matcher": {
    values: "address-pool code comment matching-type name option-set server value",
    switches: "disabled",
  },
  "/ip/dhcp-server/network": {
    unset: "cmr-server next-server",
    values:
      "address boot-file-name caps-manager cmr-server comment dhcp-option dhcp-option-set dns-server domain gateway netmask next-server ntp-server wins-server",
    switches: "cmr-none dns-none ntp-none",
  },
  "/ip/dhcp-server/option": {
    values: "code comment name value",
    switches: "force",
  },
  "/ip/dhcp-server/option/sets": {
    values: "comment name options",
  },
  "/ip/dns/adlist": {
    values: "comment",
    switches: "disabled ssl-verify",
  },
  "/ip/dns/forwarders": {
    values: "comment dns-servers doh-servers name",
    switches: "disabled verify-doh-cert",
  },
  "/ip/firewall/address-list": {
    values: "address comment list timeout",
    switches: "disabled dynamic",
  },
  "/ip/firewall/layer7-protocol": {
    values: "comment name regexp",
  },
  "/ip/firewall/service-port": {
    values: "ports sip-timeout",
    switches: "disabled sip-direct-media",
  },
  "/ip/hotspot": {
    values:
      "address-pool addresses-per-mac idle-timeout interface keepalive-timeout login-timeout name profile",
    switches: "disabled",
  },
  "/ip/hotspot/ip-binding": {
    values: "address comment mac-address server to-address type",
    switches: "disabled",
  },
  "/ip/hotspot/profile": {
    values:
      "dns-name hotspot-address html-directory html-directory-override http-cookie-lifetime http-proxy login-by mac-auth-mode name nas-port-type radius-default-domain radius-interim-update radius-location-id radius-location-name radius-mac-format rate-limit smtp-server ssl-certificate trial-uptime-limit trial-uptime-reset trial-user-profile",
    switches: "install-hotspot-queue radius-accounting split-user-domain use-radius",
  },
  "/ip/hotspot/service-port": {
    values: "ports",
    switches: "disabled",
  },
  "/ip/hotspot/user/profile": {
    unset:
      "idle-timeout insert-queue-before keepalive-timeout mac-cookie-timeout parent-queue queue-type",
    values:
      "address-list address-pool advertise-interval advertise-timeout advertise-url idle-timeout incoming-filter incoming-packet-mark insert-queue-before keepalive-timeout mac-cookie-timeout name on-login on-logout open-status-page outgoing-filter outgoing-packet-mark parent-queue queue-type rate-limit session-timeout shared-users status-autorefresh",
    switches: "add-mac-cookie advertise transparent-proxy",
  },
  "/ip/hotspot/walled-garden": {
    unset: "dst-host dst-port method path server src-address",
    values: "action comment dst-host dst-port method path server src-address",
    switches: "disabled",
  },
  "/ip/hotspot/walled-garden/ip": {
    unset: "dst-address dst-address-list dst-port protocol server src-address src-address-list",
    values:
      "action comment dst-address dst-address-list dst-host dst-port protocol server src-address src-address-list",
    switches: "disabled",
  },
  "/ip/ipsec/key/rsa": {
    values: "name",
  },
  "/ip/ipsec/mode-config": {
    values:
      "address address-pool address-prefix-length address6 address6-pool connection-mark name split-dns split-include src-address-list static-dns use-responder-dns",
    switches: "responder system-dns",
  },
  "/ip/ipsec/policy/group": {
    unset: "interface",
    values: "comment interface name",
  },
  "/ip/kid-control": {
    values:
      "fri mon name rate-limit sat sun thu tue tur-fri tur-mon tur-sat tur-sun tur-thu tur-tue tur-wed wed",
    switches: "disabled",
  },
  "/ip/kid-control/device": {
    values: "mac-address name user",
    switches: "disabled",
  },
  "/ip/nat-pmp/interfaces": {
    unset: "forced-ip",
    values: "forced-ip interface type",
    switches: "disabled",
  },
  "/ip/packing": {
    values: "aggregated-size interface packing unpacking",
    switches: "disabled",
  },
  "/ip/proxy/access": {
    unset: "dst-address dst-host dst-port local-port method path src-address",
    values:
      "action action-data comment dst-address dst-host dst-port local-port method path src-address",
    switches: "disabled",
  },
  "/ip/proxy/cache": {
    unset: "dst-address dst-host dst-port local-port method path src-address",
    values: "action comment dst-address dst-host dst-port local-port method path src-address",
    switches: "disabled",
  },
  "/ip/proxy/direct": {
    unset: "dst-address dst-host dst-port local-port method path src-address",
    values: "action comment dst-address dst-host dst-port local-port method path src-address",
    switches: "disabled",
  },
  "/ip/reverse-proxy": {
    values: "certificate comment ip-address port sni vrf",
    switches: "disabled",
  },
  "/ip/smb/shares": {
    values: "comment directory invalid-users name valid-users",
    switches: "disabled read-only require-encryption",
  },
  "/ip/socks/access": {
    unset: "dst-address dst-port src-address src-port",
    values: "action comment dst-address dst-port src-address src-port",
    switches: "disabled",
  },
  "/ip/socksify": {
    values: "comment connection-timeout name port socks5-port socks5-server socks5-user",
    switches: "disabled",
  },
  "/ip/tftp": {
    values: "comment ip-addresses reading-window-size real-filename req-filename",
    switches: "allow allow-overwrite allow-rollover disabled read-only",
  },
  "/ip/traffic-flow/target": {
    values: "dst-address port src-address v9-template-refresh v9-template-timeout version",
    switches: "disabled",
  },
  "/ip/upnp/interfaces": {
    unset: "forced-ip",
    values: "forced-ip interface type",
    switches: "disabled",
  },
  "/ipv6/address": {
    values: "address comment from-pool from-pool-policy interface",
    switches: "advertise auto-link-local disabled eui-64 no-dad",
  },
  "/ipv6/dhcp-client": {
    unset: "custom-iana-id custom-iapd-id pool-prefix-length",
    values:
      "check-gateway comment custom-duid custom-iana-id custom-iapd-id default-route-distance default-route-tables dhcp-options interface pool-name pool-prefix-length prefix-address-lists prefix-hint request script",
    switches:
      "accept-prefix-without-address add-default-route allow-reconfigure disabled rapid-commit use-interface-duid use-peer-dns validate-server-duid",
  },
  "/ipv6/dhcp-client/option": {
    values: "code comment name value",
  },
  "/ipv6/dhcp-relay": {
    values: "comment delay-threshold dhcp-options dhcp-server interface link-address name",
    switches: "disabled store-relayed-bindings",
  },
  "/ipv6/dhcp-relay/option": {
    values: "code comment name value",
    switches: "only-if-mac-available",
  },
  "/ipv6/dhcp-server": {
    values:
      "add-dns-entries-suffix address-lists address-pool binding-script comment dhcp-option insert-queue-before interface lease-time name parent-queue preference prefix-pool route-distance use-radius",
    switches:
      "add-dns-entries allow-dual-stack-queue disabled dns-none ignore-ia-na-bindings rapid-commit use-reconfigure",
  },
  "/ipv6/dhcp-server/binding": {
    unset: "allow-dual-stack-queue insert-queue-before parent-queue queue-type",
    values:
      "address address-lists comment dhcp-option duid ia-type iaid insert-queue-before life-time parent-queue prefix-pool queue-type rate-limit server",
    switches: "allow-dual-stack-queue disabled",
  },
  "/ipv6/dhcp-server/option": {
    values: "code comment name value",
  },
  "/ipv6/dhcp-server/option/sets": {
    values: "comment name options",
  },
  "/ipv6/firewall/address-list": {
    values: "address comment list timeout",
    switches: "disabled dynamic",
  },
  "/ipv6/nd/prefix": {
    values: "6to4-interface comment interface preferred-lifetime prefix valid-lifetime",
    switches: "autonomous dhcp6-pd-preferred disabled on-link",
  },
  "/ipv6/nd/proxy": {
    values: "address comment interface",
    switches: "disabled",
  },
  "/ipv6/neighbor": {
    values: "address comment interface mac-address",
    switches: "disabled",
  },
  "/mpls/interface": {
    unset: "input mpls-mtu",
    values: "comment interface mpls-mtu",
    switches: "disabled input",
  },
  "/mpls/ldp": {
    unset:
      "afi distribute-for-default hop-limit loop-detect lsr-id path-vector-limit preferred-afi transport-addresses use-explicit-null vrf",
    values: "afi comment hop-limit lsr-id path-vector-limit preferred-afi transport-addresses vrf",
    switches: "disabled distribute-for-default loop-detect use-explicit-null",
  },
  "/mpls/ldp/accept-filter": {
    unset: "accept neighbor prefix vrf",
    values: "comment neighbor prefix vrf",
    switches: "accept disabled",
  },
  "/mpls/ldp/advertise-filter": {
    unset: "advertise neighbor prefix vrf",
    values: "comment neighbor prefix vrf",
    switches: "advertise disabled",
  },
  "/mpls/ldp/interface": {
    unset: "accept-dynamic-neighbors afi hello-interval hold-time transport-addresses",
    values: "afi comment hello-interval hold-time interface transport-addresses",
    switches: "accept-dynamic-neighbors disabled",
  },
  "/mpls/mangle": {
    unset: "chain exp set-exp set-mark",
    values: "chain comment exp set-exp set-mark",
    switches: "disabled",
  },
  "/mpls/traffic-eng/interface": {
    unset:
      "bandwidth blockade-k-factor down-flood-thresholds igp-flood-period k-factor refresh-time resource-class te-metric up-flood-thresholds use-udp",
    values:
      "bandwidth blockade-k-factor comment down-flood-thresholds igp-flood-period interface k-factor refresh-time resource-class te-metric up-flood-thresholds",
    switches: "disabled use-udp",
  },
  "/mpls/traffic-eng/path": {
    unset:
      "affinity-exclude affinity-include-all affinity-include-any holding-priority hops record-route reoptimize-interval setup-priority use-cspf",
    values:
      "affinity-exclude affinity-include-all affinity-include-any comment holding-priority hops name reoptimize-interval setup-priority",
    switches: "disabled record-route use-cspf",
  },
  "/mpls/traffic-eng/tunnel": {
    unset:
      "affinity-exclude affinity-include-all affinity-include-any auto-bandwidth-avg-interval auto-bandwidth-range auto-bandwidth-reserve auto-bandwidth-update-interval bandwidth bandwidth-limit from-address holding-priority primary-path primary-retry-interval record-route reoptimize-interval secondary-paths secondary-standby setup-priority vrf",
    values:
      "affinity-exclude affinity-include-all affinity-include-any auto-bandwidth-avg-interval auto-bandwidth-range auto-bandwidth-reserve auto-bandwidth-update-interval bandwidth bandwidth-limit comment from-address holding-priority name primary-path primary-retry-interval reoptimize-interval secondary-paths setup-priority to-address vrf",
    switches: "disabled record-route secondary-standby",
  },
  "/openflow": {
    unset: "certificate isolate-controllers verify-peer",
    values: "certificate comment controllers datapath-id name passive-port verify-peer version",
    switches: "disabled isolate-controllers",
  },
  "/openflow/port": {
    values: "comment interface port-id switch",
    switches: "disabled",
  },
  "/routing/bgp/evpn": {
    unset: "export.route-targets import.route-targets name rd vni vrf",
    values: "comment export.route-targets import.route-targets instance name rd vni vrf",
    switches: "disabled",
  },
  "/routing/bgp/instance": {
    unset:
      "always-compare-med as cluster-id ignore-as-path-len multipath router-id routing-table vrf",
    values: "as cluster-id comment multipath name router-id routing-table vrf",
    switches: "always-compare-med disabled ignore-as-path-len",
  },
  "/routing/bgp/template": {
    unset:
      "afi as cisco-vpls-nlri-len-fmt hold-time input.accept-communities input.accept-ext-communities input.accept-large-communities input.accept-nlri input.add-path input.affinity input.allow-as input.filter input.filter-communities input.filter-ext-communities input.filter-large-communities input.filter-nlri input.filter-unknown input.limit-process-routes-ipv4 input.limit-process-routes-ipv6 keepalive-time multihop nexthop-choice output.add-path output.affinity output.as-override output.default-originate output.default-prepend output.filter-chain output.filter-select output.keep-sent-attributes output.network output.network-blackhole output.no-client-to-client-reflection output.no-early-cut output.redistribute output.remove-private-as routing-table save-to templates use-bfd vrf",
    values:
      "afi as cisco-vpls-nlri-len-fmt comment hold-time input.accept-communities input.accept-ext-communities input.accept-large-communities input.accept-nlri input.add-path input.affinity input.allow-as input.attr-error-handling input.filter input.filter-communities input.filter-ext-communities input.filter-large-communities input.filter-nlri input.filter-unknown input.limit-process-routes-ipv4 input.limit-process-routes-ipv6 keepalive-time name nexthop-choice output.add-path output.affinity output.default-originate output.default-prepend output.filter-chain output.filter-select output.network output.redistribute routing-table save-to templates vrf",
    switches:
      "disabled multihop output.as-override output.keep-sent-attributes output.network-blackhole output.no-client-to-client-reflection output.no-early-cut output.remove-private-as use-bfd",
  },
  "/routing/bgp/vpls": {
    unset:
      "bridge bridge-cost bridge-horizon bridge-pvid cisco-id export-route-targets import-route-targets interface-list local-pref name pw-control-word pw-l2mtu pw-type rd site-id vrf",
    values:
      "bridge bridge-cost bridge-horizon bridge-pvid cisco-id comment export-route-targets import-route-targets interface-list local-pref name pw-control-word pw-l2mtu pw-type rd site-id vrf",
    switches: "disabled",
  },
  "/routing/bgp/vpn": {
    unset:
      "export.filter-chain export.filter-select export.redistribute export.route-targets import.filter-chain import.route-targets import.router-id name",
    values:
      "comment export.filter-chain export.filter-select export.redistribute export.route-targets import.filter-chain import.route-targets import.router-id instance label-allocation-policy name route-distinguisher vrf",
    switches: "disabled",
  },
  "/routing/filter/community-ext-list": {
    unset: "communities regexp",
    values: "comment communities list regexp",
    switches: "disabled",
  },
  "/routing/filter/community-large-list": {
    unset: "communities regexp",
    values: "comment communities list regexp",
    switches: "disabled",
  },
  "/routing/filter/community-list": {
    unset: "communities regexp",
    values: "comment communities list regexp",
    switches: "disabled",
  },
  "/routing/filter/num-list": {
    values: "comment list range",
    switches: "disabled",
  },
  "/routing/filter/select-rule": {
    values:
      "chain comment do-group-num do-group-prfx do-jump do-select-num do-select-prfx do-take do-where",
    switches: "disabled",
  },
  "/routing/isis/interface-template": {
    unset:
      "interfaces bcast.l1.csnp-interval bcast.l1.hello-interval bcast.l1.hello-interval-dr bcast.l1.hello-multiplier bcast.l1.metric bcast.l1.priority bcast.l1.psnp-interval bcast.l2.csnp-interval bcast.l2.hello-interval bcast.l2.hello-interval-dr bcast.l2.hello-multiplier bcast.l2.metric bcast.l2.priority bcast.l2.psnp-interval passive ptp ptp.hello-3way ptp.hello-interval ptp.hello-multiplier ptp.l1.csnp-interval ptp.l1.metric ptp.l1.psnp-interval ptp.l2.csnp-interval ptp.l2.metric ptp.l2.psnp-interval",
    bare: "passive ptp ptp.hello-3way",
    values:
      "bcast.l1.csnp-interval bcast.l1.hello-interval bcast.l1.hello-interval-dr bcast.l1.hello-multiplier bcast.l1.metric bcast.l1.priority bcast.l1.psnp-interval bcast.l2.csnp-interval bcast.l2.hello-interval bcast.l2.hello-interval-dr bcast.l2.hello-multiplier bcast.l2.metric bcast.l2.priority bcast.l2.psnp-interval comment instance interfaces levels ptp.hello-interval ptp.hello-multiplier ptp.l1.csnp-interval ptp.l1.metric ptp.l1.psnp-interval ptp.l2.csnp-interval ptp.l2.metric ptp.l2.psnp-interval",
    switches: "disabled",
  },
  "/routing/ospf/area": {
    unset: "default-cost no-summaries nssa-translator",
    bare: "no-summaries",
    values: "area-id comment default-cost instance name nssa-translator type",
    switches: "disabled",
  },
  "/routing/ospf/area/range": {
    unset: "cost",
    values: "area comment cost prefix",
    switches: "advertise disabled",
  },
  "/routing/ospf/interface": {
    unset:
      "address auth auth-id instance-id interface passive use-bfd vlink-neighbor-id vlink-transit-area",
    bare: "passive",
    values:
      "address area auth auth-id comment cost dead-interval hello-interval instance-id interface priority retransmit-interval transmit-delay type vlink-neighbor-id vlink-transit-area",
    switches: "disabled use-bfd",
  },
  "/routing/ospf/interface-template": {
    unset: "auth auth-id interfaces networks passive prefix-list use-bfd",
    bare: "passive",
    values:
      "area auth auth-id comment cost dead-interval hello-interval instance-id interfaces networks prefix-list priority retransmit-interval transmit-delay type",
    switches: "disabled use-bfd",
  },
  "/routing/ospf/static-neighbor": {
    values: "address area comment instance-id poll-interval",
    switches: "disabled",
  },
  "/routing/pimsm/bsr/candidate": {
    unset: "scope4 scope6",
    values: "address hash-mask-length instance priority scope4 scope6",
    switches: "disabled",
  },
  "/routing/pimsm/bsr/rp-candidate": {
    values: "address group holdtime instance priority",
    switches: "disabled",
  },
  "/routing/pimsm/igmp-interface-template": {
    unset: "interfaces",
    values:
      "instance interfaces last-member-query-interval query-interval query-response-interval robustness",
    switches: "disabled",
  },
  "/routing/pimsm/instance": {
    values: "afi name rp-hash-mask-length ssm-range switch-to-spt-bytes switch-to-spt-interval vrf",
    switches: "bsm-forward-back crp-advertise-contained disabled rp-static-override switch-to-spt",
  },
  "/routing/pimsm/interface-template": {
    unset: "interfaces source-addresses",
    values:
      "hello-delay hello-period instance interfaces join-prune-period override-interval priority propagation-delay source-addresses",
    switches: "disabled join-tracking-support",
  },
  "/routing/rip/interface-template": {
    unset: "interfaces key-chain mode source-addresses use-bfd",
    values: "cost instance interfaces key-chain mode source-addresses",
    switches: "disabled poison-reverse split-horizon use-bfd",
  },
  "/routing/rip/static-neighbor": {
    values: "address instance",
    switches: "disabled",
  },
  "/system/console": {
    values: "channel port term",
    switches: "disabled",
  },
  "/system/leds": {
    unset: "color",
    values: "color interface leds modem-signal-threshold type",
    switches: "disabled",
  },
  "/system/logging/action": {
    values:
      "cef-event-delimiter comment disk-file-count disk-file-name disk-lines-per-file email-cc email-to memory-lines name remote remote-log-format remote-port remote-protocol script src-address syslog-facility syslog-severity syslog-time-format target vrf",
    switches:
      "add-topics-string check-certificate disk-stop-on-full email-start-tls memory-stop-on-full remember",
  },
  "/system/ntp/client/servers": {
    values: "address auth-key comment max-poll min-poll",
    switches: "disabled iburst",
  },
  "/system/package/local-update/update-package-source": {
    values: "address user",
  },
  "/system/ups": {
    values: "alarm-setting comment min-runtime name offline-time port",
    switches: "check-capabilities disabled",
  },
  "/tool/graphing/interface": {
    values: "allow-address comment interface",
    switches: "disabled store-on-disk",
  },
  "/tool/graphing/queue": {
    values: "allow-address comment simple-queue",
    switches: "allow-target disabled store-on-disk",
  },
  "/tool/graphing/resource": {
    values: "allow-address comment",
    switches: "disabled store-on-disk",
  },
  "/tool/romon/port": {
    values: "comment cost interface",
    switches: "disabled forbid",
  },
  "/user-manager/attribute": {
    values: "name packet-types type-id value-type vendor-id",
  },
  "/user-manager/profile-limitation": {
    values: "comment from-time limitation profile till-time weekdays",
  },
  "/user-manager/user/group": {
    values:
      "allowed-auth-methods attributes comment inner-auths name offered-eap-methods outer-auths",
  },
};

// Reset also changes omitted properties. Only include reviewed menus with no secret or executable fields.
export const verifiedResetSettings: FieldMap = {
  "/ip/ipsec/settings": globalSetFields["/ip/ipsec/settings"]!,
  "/ip/tftp/settings": globalSetFields["/ip/tftp/settings"]!,
  "/ip/traffic-flow/ipfix": globalSetFields["/ip/traffic-flow/ipfix"]!,
  "/ip/nat-pmp": globalSetFields["/ip/nat-pmp"]!,
  "/ip/upnp": globalSetFields["/ip/upnp"]!,
  "/disk/settings": globalSetFields["/disk/settings"]!,
  "/file/rsync-daemon": globalSetFields["/file/rsync-daemon"]!,
  "/tool/netinstall/settings": globalSetFields["/tool/netinstall/settings"]!,
  "/user/settings": globalSetFields["/user/settings"]!,
  "/ip/service/webserver": globalSetFields["/ip/service/webserver"]!,
};

// These singletons need structured reads for lists, units and access settings.
export const serviceResetFields: FieldMap = {
  "/ip/ssh": {
    values:
      "ciphers forwarding-enabled host-key-size host-key-type known-hosts-trusted-subnets password-authentication publickey-authentication-options",
    switches: "known-hosts-validation strong-crypto",
  },
  "/system/gps": {
    values: "channel coordinate-format init-channel port gps-antenna-select",
    switches: "enabled set-system-time",
  },
  "/tr069-client": {
    values:
      "acs-url client-certificate connection-request-port connection-request-username periodic-inform-interval provisioning-code username vrf",
    switches: "enabled check-certificate periodic-inform-enabled",
  },
  "/interface/sstp-server/server": {
    values:
      "authentication certificate ciphers default-profile keepalive-timeout max-mru max-mtu mrru pfs port tls-version",
    switches: "enabled verify-client-certificate",
  },
  "/interface/l2tp-server/server": {
    values:
      "accept-proto-version accept-pseudowire-type authentication caller-id-type default-profile keepalive-timeout l2tpv3-circuit-id l2tpv3-cookie-length l2tpv3-digest-hash l2tpv3-ether-interface-list max-mru max-mtu max-sessions mrru use-ipsec",
    switches: "allow-fast-path enabled one-session-per-host",
  },
  "/interface/pptp-server/server": {
    values: "authentication default-profile keepalive-timeout max-mru max-mtu mrru",
    switches: "enabled",
  },
  "/tool/e-mail": { values: "certificate-verification from port server tls tls-version user vrf" },
  "/tool/romon": { values: "id", switches: "enabled" },
  "/tool/sms": {
    values: "allowed-number channel port sms-storage",
    switches: "polling receive-enabled remove-sent-sms-after-send",
  },
  "/app/settings": globalSetFields["/app/settings"]!,
  "/container/config": {
    values: "layer-dir memory-high memory-max registry-url swap-max tmpdir username",
  },
  "/ip/dhcp-server/config": globalSetFields["/ip/dhcp-server/config"]!,
  "/system/package/local-update/mirror": globalSetFields["/system/package/local-update/mirror"]!,
  "/user-manager": {
    values:
      "accounting-port authentication-port certificate radsec-certificate require-message-auth",
    switches: "enabled use-profiles",
  },
  "/user-manager/advanced": globalSetFields["/user-manager/advanced"]!,
  "/iot/modbus": globalSetFields["/iot/modbus"]!,
  "/iot/wiliot": globalSetFields["/iot/wiliot"]!,
  "/dude": { values: "data-directory", switches: "enabled" },
  "/cmr": globalSetFields["/cmr"]!,
  "/cmr/client": globalSetFields["/cmr/client"]!,
  "/certificate/settings": {
    values: "builtin-trust-store crl-store",
    switches: "crl-download crl-use",
  },
  "/ip/cloud": {
    values: "ddns-enabled ddns-update-interval back-to-home-vpn vpn-prefer-relay-code",
    switches: "update-time",
  },
  "/ip/cloud/advanced": { switches: "use-local-address" },
  "/snmp": globalSetFields["/snmp"]!,
  "/caps-man/aaa": globalSetFields["/caps-man/aaa"]!,
  "/caps-man/manager": globalSetFields["/caps-man/manager"]!,
  "/interface/wireless/cap": globalSetFields["/interface/wireless/cap"]!,
  "/interface/wifi/easymesh": globalSetFields["/interface/wifi/easymesh"]!,
  "/interface/wifi/dashboard/settings": globalSetFields["/interface/wifi/dashboard/settings"]!,
  "/system/dashboard/settings": globalSetFields["/system/dashboard/settings"]!,
  "/interface/wifi/cap": globalSetFields["/interface/wifi/cap"]!,
  "/interface/wifi/capsman": globalSetFields["/interface/wifi/capsman"]!,
  "/system/resource/hardware/usb-settings":
    globalSetFields["/system/resource/hardware/usb-settings"]!,
  "/system/watchdog": {
    values:
      "ping-start-after-boot ping-timeout send-email-from send-email-to send-smtp-server watch-address",
    switches: "auto-send-supout automatic-supout watchdog-timer",
  },
  "/ip/traffic-flow": {
    values:
      "active-flow-timeout cache-entries inactive-flow-timeout interfaces sampling-interval sampling-space",
    switches: "enabled packet-sampling",
  },
  "/tool/bandwidth-server": {
    values: "allocate-udp-ports-from allowed-addresses4 allowed-addresses6 max-sessions",
    switches: "authenticate enabled",
  },
  "/ip/smb": { values: "comment domain enabled interfaces" },
  "/radius/incoming": { values: "port vrf", switches: "accept" },
  "/ip/socks": globalSetFields["/ip/socks"]!,
  "/ip/proxy": {
    values:
      "cache-administrator cache-hit-dscp cache-path max-cache-object-size max-cache-size max-client-connections max-fresh-time max-server-connections parent-proxy parent-proxy-port port src-address",
    switches: "always-from-cache anonymous cache-on-disk enabled serialize-connections",
  },
  "/user/aaa": {
    values: "default-group exclude-groups interim-update",
    switches: "accounting use-radius",
  },
  "/ppp/aaa": {
    values: "interim-update",
    switches: "accounting enable-ipv6-accounting use-circuit-id-in-nas-port-id use-radius",
  },
  "/tool/mac-server": { values: "allowed-interface-list" },
  "/tool/mac-server/mac-winbox": { values: "allowed-interface-list" },
  "/tool/mac-server/ping": { switches: "enabled" },
};
export const resetSettingsFields: FieldMap = {
  "/user-manager/database": globalSetFields["/user-manager/database"]!,
  "/system/routerboard/mode-button": globalSetFields["/system/routerboard/mode-button"]!,
  "/system/routerboard/reset-button": globalSetFields["/system/routerboard/reset-button"]!,
  "/system/routerboard/wps-button": globalSetFields["/system/routerboard/wps-button"]!,
  "/system/health/settings": globalSetFields["/system/health/settings"]!,
  "/system/routerboard/settings": globalSetFields["/system/routerboard/settings"]!,
  ...serviceResetFields,
  ...verifiedResetSettings,
  "/system/package/update": globalSetFields["/system/package/update"]!,
  "/ip/cloud/back-to-home-file/settings": globalSetFields["/ip/cloud/back-to-home-file/settings"]!,
  "/interface/detect-internet": {
    values:
      "detect-interface-list internet-interface-list lan-interface-list request-interval wan-interface-list",
  },
  "/interface/lte/settings": { values: lteDefaults },
  "/ip/dns": {
    values:
      "address-list-extra-time cache-max-ttl cache-size doh-max-concurrent-queries doh-max-server-connections doh-timeout max-concurrent-queries max-concurrent-tcp-sessions max-udp-packet-size mdns-repeat-ifaces query-server-timeout query-total-timeout servers use-doh-server vrf",
    switches: "allow-remote-requests verify-doh-cert",
  },
  "/ip/media/settings": { values: "thumbnails" },
  "/console/settings": globalSetFields["/console/settings"]!,
  "/interface/wifi/radio/settings": globalSetFields["/interface/wifi/radio/settings"]!,
  "/interface/wireless/align": globalSetFields["/interface/wireless/align"]!,
  "/iot/lora/traffic/options": globalSetFields["/iot/lora/traffic/options"]!,
  "/iot/wiliot/options": globalSetFields["/iot/wiliot/options"]!,
  "/system/clock": { values: "date time time-zone-name", switches: "time-zone-autodetect" },
  "/system/health": globalSetFields["/system/health"]!,
  "/system/leds/settings": { values: "all-leds-off" },
  "/system/ntp/client": { values: "mode servers vrf", switches: "enabled" },
  "/system/ntp/server": {
    values: "auth-key broadcast-addresses local-clock-stratum vrf",
    switches: "broadcast enabled manycast multicast use-local-clock",
  },
  "/tool/apptraffic": globalSetFields["/tool/apptraffic"]!,
  "/system/routerboard/usb": globalSetFields["/system/routerboard/usb"]!,
  "/mpls/settings": { values: "dynamic-label-range", switches: "allow-fast-path propagate-ttl" },
  "/routing/igmp-proxy": {
    values: "last-member-query-interval query-interval query-response-interval robustness",
  },
  "/routing/settings": globalSetFields["/routing/settings"]!,
  "/system/note": { values: "note", switches: "show-at-login show-at-cli-login" },
  "/system/identity": { values: "name" },
  "/system/clock/manual": globalSetFields["/system/clock/manual"]!,
  "/system/console/screen": globalSetFields["/system/console/screen"]!,
  "/tool/graphing": globalSetFields["/tool/graphing"]!,
  "/ipv6/nd/prefix/default": globalSetFields["/ipv6/nd/prefix/default"]!,
  "/ipv6/nd/settings": globalSetFields["/ipv6/nd/settings"]!,
};
const ipv4Tunnel = {
  ...rowSetFields["/interface/ipipv6"]!,
  switches: "allow-fast-path clamp-tcp-mss disabled",
};
export const tunnelResetFields: FieldMap = {
  "/interface/gre": ipv4Tunnel,
  "/interface/ipip": ipv4Tunnel,
  "/interface/eoip": {
    ...rowSetFields["/interface/eoipv6"]!,
    switches: "allow-fast-path arp-accept clamp-tcp-mss disabled",
  },
  // CHR 7.26rc4 accepts GRE6 DSCP but does not store it.
  "/interface/gre6": {
    ...rowSetFields["/interface/gre6"]!,
    values: rowSetFields["/interface/gre6"]!.values!.replace(" dscp ", " "),
  },
  "/interface/ipipv6": rowSetFields["/interface/ipipv6"]!,
  "/interface/eoipv6": rowSetFields["/interface/eoipv6"]!,
  "/interface/6to4": rowSetFields["/interface/6to4"]!,
};
const otherResetFields: FieldMap = {
  "/routing/route": { values: "comment", switches: "disabled" },
  ...tunnelResetFields,
  "/file/sync": rowSetFields["/file/sync"]!,
  "/port/remote-access": rowSetFields["/port/remote-access"]!,
  "/tool/netinstall": rowSetFields["/tool/netinstall"]!,
  "/tool/romon/port": rowSetFields["/tool/romon/port"]!,
  "/system/ntp/key": rowSetFields["/system/ntp/key"]!,
  "/system/package/local-update/update-package-source":
    rowSetFields["/system/package/local-update/update-package-source"]!,
  "/snmp/community": {
    ...rowSetFields["/snmp/community"]!,
    values: rowSetFields["/snmp/community"]!.values!.split(" ")
      .filter((k) => k !== "name")
      .join(" "),
  },
  ...resetSettingsFields,
  "/iot/modbus/security-rules": rowSetFields["/iot/modbus/security-rules"]!,
  "/iot/mqtt/subscriptions": rowSetFields["/iot/mqtt/subscriptions"]!,
  "/iot/mqtt/brokers": {
    ...rowSetFields["/iot/mqtt/brokers"]!,
    values: rowSetFields["/iot/mqtt/brokers"]!.values!.split(" ")
      .filter((k) => k !== "will-message")
      .join(" "),
  },
  "/ip/socks/access": rowSetFields["/ip/socks/access"]!,
  "/ip/socks/users": rowSetFields["/ip/socks/users"]!,
  "/ip/socksify": {
    values: "comment connection-timeout name port socks5-port socks5-server",
    switches: "disabled",
  },
  "/ip/reverse-proxy": rowSetFields["/ip/reverse-proxy"]!,
  "/ip/smb/shares": rowSetFields["/ip/smb/shares"]!,
  "/ip/smb/users": rowSetFields["/ip/smb/users"]!,
  "/ip/media": rowSetFields["/ip/media"]!,
  "/ip/tftp": rowSetFields["/ip/tftp"]!,
  "/ip/kid-control": rowSetFields["/ip/kid-control"]!,
  "/ip/kid-control/device": rowSetFields["/ip/kid-control/device"]!,
  "/ip/proxy/access": rowSetFields["/ip/proxy/access"]!,
  "/ip/proxy/cache": rowSetFields["/ip/proxy/cache"]!,
  "/ip/proxy/direct": rowSetFields["/ip/proxy/direct"]!,
  "/ip/traffic-flow/target": rowSetFields["/ip/traffic-flow/target"]!,
  "/ip/firewall/service-port": rowSetFields["/ip/firewall/service-port"]!,
  "/ip/hotspot": rowSetFields["/ip/hotspot"]!,
  "/ip/hotspot/ip-binding": rowSetFields["/ip/hotspot/ip-binding"]!,
  "/ip/hotspot/walled-garden": rowSetFields["/ip/hotspot/walled-garden"]!,
  "/ip/hotspot/walled-garden/ip": rowSetFields["/ip/hotspot/walled-garden/ip"]!,
  "/ip/hotspot/user/profile": rowSetFields["/ip/hotspot/user/profile"]!,
  "/ip/hotspot/profile": rowSetFields["/ip/hotspot/profile"]!,
  "/ip/hotspot/service-port": rowSetFields["/ip/hotspot/service-port"]!,
  "/ip/firewall/layer7-protocol": rowSetFields["/ip/firewall/layer7-protocol"]!,
  "/ip/nat-pmp/interfaces": rowSetFields["/ip/nat-pmp/interfaces"]!,
  "/ip/upnp/interfaces": rowSetFields["/ip/upnp/interfaces"]!,
  "/ip/dns/adlist": { values: "comment file url", switches: "disabled ssl-verify" },
  "/ip/dhcp-server": rowSetFields["/ip/dhcp-server"]!,
  "/ipv6/dhcp-server": rowSetFields["/ipv6/dhcp-server"]!,
  "/ipv6/dhcp-client": rowSetFields["/ipv6/dhcp-client"]!,
  "/ip/dhcp-client": {
    values:
      "add-default-route check-gateway comment default-route-distance default-route-tables dhcp-options dscp interface name script use-broadcast vlan-priority",
    switches: "allow-reconfigure disabled use-peer-dns use-peer-ntp",
  },
  "/ip/dhcp-server/alert": {
    values: "alert-timeout comment interface on-alert valid-server",
    switches: "disabled",
  },
  "/ip/ipsec/mode-config": rowSetFields["/ip/ipsec/mode-config"]!,
  "/ip/ipsec/policy/group": { values: "interface name" },
  "/openflow": rowSetFields["/openflow"]!,
  "/openflow/port": rowSetFields["/openflow/port"]!,
  "/ip/firewall/address-list": rowSetFields["/ip/firewall/address-list"]!,
  "/ipv6/firewall/address-list": rowSetFields["/ipv6/firewall/address-list"]!,
  "/interface/bonding": {
    values:
      "arp arp-interval arp-ip-targets arp-timeout comment down-delay esi forced-mac-address lacp-mode lacp-rate lacp-system-id lacp-system-priority lacp-user-key link-monitoring mii-interval min-links mlag-id mode mtu name primary slaves transmit-hash-policy up-delay",
    switches: "disabled lacp-strict",
  },
  "/interface/bridge/host": rowSetFields["/interface/bridge/host"]!,
  "/interface/bridge/port": rowSetFields["/interface/bridge/port"]!,
  "/interface/bridge": {
    values:
      "admin-mac ageing-time arp arp-timeout comment dhcp-agent-circuit-id dhcp-agent-remote-id dhcp-snooping-option82-policy dhcp-snooping-vlan-ids dhcpv6-agent-circuit-id dhcpv6-agent-remote-id ether-type forward-delay frame-types igmp-version last-member-interval last-member-query-count last-member-query-interval max-hops max-learned-entries max-message-age membership-interval mlag-heartbeat mlag-init-delay mlag-peer-port mlag-priority mld-version mtu multicast-router name port-cost-mode priority protocol-mode pvid querier-interval query-interval query-response-interval region-name region-revision startup-query-count startup-query-interval transmit-hold-count",
    switches:
      "add-dhcp-option82 arp-inspection auto-mac dhcp-snooping dhcpv6-snooping disabled fast-forward forward-reserved-addresses igmp-snooping ingress-filtering ip-source-guard mlag-lacp-fallback multicast-querier mvrp querier-uses-bridge-address ra-guard vlan-filtering",
  },
  "/interface/bridge/vlan": rowSetFields["/interface/bridge/vlan"]!,
  "/interface/l2tp-server": rowSetFields["/interface/l2tp-server"]!,
  "/interface/macvlan": {
    values:
      "arp arp-timeout comment interface loop-protect loop-protect-disable-time loop-protect-send-interval mac-address mode mtu name",
    switches: "arp-accept disabled",
  },
  "/interface/mesh/port": rowSetFields["/interface/mesh/port"]!,
  "/interface/mesh": rowSetFields["/interface/mesh"]!,
  "/interface/ovpn-server": rowSetFields["/interface/ovpn-server"]!,
  "/interface/pppoe-server": rowSetFields["/interface/pppoe-server"]!,
  "/interface/pptp-server": rowSetFields["/interface/pptp-server"]!,
  "/interface/sstp-server": rowSetFields["/interface/sstp-server"]!,
  "/interface/veth": rowSetFields["/interface/veth"]!,
  "/interface/vlan": {
    values:
      "arp arp-timeout comment forced-mac-address interface loop-protect loop-protect-disable-time loop-protect-send-interval mtu name vlan-id",
    switches: "arp-accept disabled mvrp use-service-tag",
  },
  "/interface/vpls": rowSetFields["/interface/vpls"]!,
  "/interface/vxlan": {
    values:
      "arp arp-timeout bridge bridge-pvid comment dont-fragment group interface local-address loop-protect loop-protect-disable-time loop-protect-send-interval mac-address max-fdb-size mtu name port rem-csum ttl vni vtep-vrf vteps-ip-version",
    switches: "allow-fast-path arp-accept checksum disabled hw learning",
  },
  "/interface/vxlan/vteps": rowSetFields["/interface/vxlan/vteps"]!,
  "/ip/arp": rowSetFields["/ip/arp"]!,
  "/ip/dhcp-relay": {
    values:
      "delay-threshold dhcp-server dhcp-server-vrf interface local-address name relay-info-remote-id",
    switches: "add-relay-info disabled local-address-as-src-ip",
  },
  "/ip/dhcp-server/lease": {
    values:
      "address address-lists agent-circuit-id agent-remote-id client-id comment dhcp-option dhcp-option-set insert-queue-before lease-time mac-address parent-queue queue-type rate-limit routes server",
    switches: "allow-dual-stack-queue always-broadcast block-access disabled use-src-mac",
  },
  "/ip/dhcp-server/matcher": rowSetFields["/ip/dhcp-server/matcher"]!,
  "/ip/dhcp-server/network": rowSetFields["/ip/dhcp-server/network"]!,
  "/ip/dns/forwarders": rowSetFields["/ip/dns/forwarders"]!,
  "/ip/dns/static": {
    values:
      "address address-list cname comment forward-to mx-exchange mx-preference name ns regexp srv-port srv-priority srv-target srv-weight text ttl type",
    switches: "disabled match-subdomain",
  },
  "/ip/packing": rowSetFields["/ip/packing"]!,
  "/ipv6/dhcp-relay": rowSetFields["/ipv6/dhcp-relay"]!,
  "/ipv6/dhcp-server/binding": rowSetFields["/ipv6/dhcp-server/binding"]!,
  "/ipv6/neighbor": rowSetFields["/ipv6/neighbor"]!,
  "/interface/ethernet/switch/port": {
    values: "default-vlan-id egress-rate ingress-rate vlan-header vlan-mode",
  },
  "/interface/ethernet/switch/port-isolation": { values: "forwarding-override" },
  "/interface/ethernet/switch/vlan": {
    values: "comment ports switch vlan-id",
    switches: "disabled independent-learning",
  },
  "/caps-man/datapath": rowSetFields["/caps-man/datapath"]!,
  "/caps-man/manager/interface": rowSetFields["/caps-man/manager/interface"]!,
  "/caps-man/provisioning": rowSetFields["/caps-man/provisioning"]!,
  "/cmr/device": rowSetFields["/cmr/device"]!,
  "/cmr/vlan": rowSetFields["/cmr/vlan"]!,
  "/cmr/wifi/radio": rowSetFields["/cmr/wifi/radio"]!,
  "/interface/wifi/aaa": rowSetFields["/interface/wifi/aaa"]!,
  "/interface/wifi/datapath": rowSetFields["/interface/wifi/datapath"]!,
  "/interface/wifi/interworking": rowSetFields["/interface/wifi/interworking"]!,
  "/interface/wifi/provisioning": rowSetFields["/interface/wifi/provisioning"]!,
  "/interface/wireless/interworking-profiles":
    rowSetFields["/interface/wireless/interworking-profiles"]!,
  "/interface/wireless/manual-tx-power-table":
    rowSetFields["/interface/wireless/manual-tx-power-table"]!,
  "/interface/wireless/nstreme": rowSetFields["/interface/wireless/nstreme"]!,
  "/interface/wireless/nstreme-dual": rowSetFields["/interface/wireless/nstreme-dual"]!,
  "/interface/wireless/wds": rowSetFields["/interface/wireless/wds"]!,
  "/iot/lora/channels": rowSetFields["/iot/lora/channels"]!,
  "/iot/lora/joineui": rowSetFields["/iot/lora/joineui"]!,
  "/iot/lora/netid": rowSetFields["/iot/lora/netid"]!,
  "/iot/lora/radios": rowSetFields["/iot/lora/radios"]!,
  "/port": { values: "baud-rate data-bits flow-control latency-timer name parity stop-bits" },
  "/system/console": rowSetFields["/system/console"]!,
  "/system/logging": { values: "action comment prefix regex topics", switches: "disabled" },
  "/system/logging/action": rowSetFields["/system/logging/action"]!,
  "/system/ntp/client/servers": rowSetFields["/system/ntp/client/servers"]!,
  "/system/ups": rowSetFields["/system/ups"]!,
  "/tool/graphing/interface": rowSetFields["/tool/graphing/interface"]!,
  "/tool/graphing/queue": rowSetFields["/tool/graphing/queue"]!,
  "/tool/graphing/resource": rowSetFields["/tool/graphing/resource"]!,
  "/ip/address": {
    values: "address broadcast comment interface netmask network",
    switches: "disabled",
  },
  "/ip/route": {
    values:
      "check-gateway comment distance dst-address gateway pref-src routing-table scope target-scope vrf-interface",
    switches: "disabled suppress-hw-offload",
    bare: "blackhole",
  },
  "/ip/vrf": { values: "comment interfaces name", switches: "disabled" },
  "/ipv6/address": rowSetFields["/ipv6/address"]!,
  "/ipv6/nd/prefix": rowSetFields["/ipv6/nd/prefix"]!,
  "/ipv6/nd/proxy": rowSetFields["/ipv6/nd/proxy"]!,
  "/ipv6/nd": {
    values:
      "advertise-dns comment dns hop-limit interface mtu pref64 ra-delay ra-interval ra-lifetime ra-preference reachable-time retransmit-interval",
    switches: "advertise-mac-address disabled managed-address-configuration other-configuration",
  },
  "/ipv6/route": {
    values:
      "check-gateway comment distance dst-address gateway pref-src routing-table scope target-scope vrf-interface",
    switches: "disabled suppress-hw-offload",
    bare: "blackhole",
  },
  "/mpls/interface": rowSetFields["/mpls/interface"]!,
  "/mpls/ldp/accept-filter": rowSetFields["/mpls/ldp/accept-filter"]!,
  "/mpls/ldp/advertise-filter": rowSetFields["/mpls/ldp/advertise-filter"]!,
  "/mpls/ldp/interface": rowSetFields["/mpls/ldp/interface"]!,
  "/mpls/ldp/local-mapping": { values: "comment dst-address label vrf", switches: "disabled" },
  "/mpls/ldp/remote-mapping": {
    values: "comment dst-address label nexthop vrf",
    switches: "disabled",
  },
  "/mpls/mangle": rowSetFields["/mpls/mangle"]!,
  "/mpls/traffic-eng/interface": rowSetFields["/mpls/traffic-eng/interface"]!,
  "/mpls/traffic-eng/path": rowSetFields["/mpls/traffic-eng/path"]!,
  "/mpls/traffic-eng/tunnel": rowSetFields["/mpls/traffic-eng/tunnel"]!,
  "/queue/interface": { values: "queue" },
  "/queue/simple": {
    values:
      "bucket-size burst-limit burst-threshold burst-time comment dst limit-at max-limit name packet-marks parent priority queue target time total-bucket-size total-burst-limit total-burst-threshold total-burst-time total-limit-at total-max-limit total-priority total-queue",
    switches: "disabled",
  },
  "/queue/tree": {
    values:
      "bucket-size burst-limit burst-threshold burst-time comment limit-at max-limit name packet-mark parent priority queue",
    switches: "disabled",
  },
  "/queue/type": {
    values:
      "bfifo-limit cake-ack-filter cake-atm cake-bandwidth cake-diffserv cake-flowmode cake-memlimit cake-mpu cake-overhead cake-overhead-scheme cake-rtt cake-rtt-scheme codel-ce-threshold codel-interval codel-limit codel-target fq-codel-ce-threshold fq-codel-flows fq-codel-interval fq-codel-limit fq-codel-memlimit fq-codel-quantum fq-codel-target kind mq-pfifo-limit name pcq-burst-rate pcq-burst-threshold pcq-burst-time pcq-classifier pcq-dst-address-mask pcq-dst-address6-mask pcq-limit pcq-rate pcq-src-address-mask pcq-src-address6-mask pcq-total-limit pfifo-limit red-avg-packet red-burst red-limit red-max-threshold red-min-threshold sfq-allot sfq-perturb",
    switches: "cake-autorate-ingress cake-nat cake-wash codel-ecn fq-codel-ecn",
  },
  "/routing/bfd/configuration": {
    values: "address-list addresses comment interfaces min-rx min-tx multiplier vrf",
    switches: "disabled forbid-bfd",
  },
  "/routing/bgp/evpn": rowSetFields["/routing/bgp/evpn"]!,
  "/routing/bgp/instance": rowSetFields["/routing/bgp/instance"]!,
  "/routing/bgp/vpls": rowSetFields["/routing/bgp/vpls"]!,
  "/routing/bgp/vpn": rowSetFields["/routing/bgp/vpn"]!,
  "/routing/filter/rule": { values: "chain comment rule", switches: "disabled" },
  "/routing/filter/select-rule": rowSetFields["/routing/filter/select-rule"]!,
  "/routing/gmp": rowSetFields["/routing/gmp"]!,
  "/routing/id": {
    values: "comment id name select-dynamic-id select-from-vrf",
    switches: "disabled",
  },
  "/routing/igmp-proxy/interface": {
    values:
      "alternative-subnets comment interface last-member-query-interval query-interval query-response-interval robustness threshold",
    switches: "disabled upstream",
  },
  "/routing/igmp-proxy/mfc": rowSetFields["/routing/igmp-proxy/mfc"]!,
  "/routing/isis/instance": {
    values:
      "afi areas areas-max comment in-filter-chain l1.lsp-max-age l1.lsp-max-size l1.lsp-refresh-interval l1.lsp-update-interval l1.originate-default l1.out-filter-chain l1.out-filter-select l1.redistribute l2.lsp-max-age l2.lsp-max-size l2.lsp-refresh-interval l2.lsp-update-interval l2.originate-default l2.out-filter-chain l2.out-filter-select l2.redistribute metric-type name system-id vrf",
    switches: "disabled",
  },
  "/routing/isis/interface-template": rowSetFields["/routing/isis/interface-template"]!,
  "/routing/ospf/area/range": rowSetFields["/routing/ospf/area/range"]!,
  "/routing/ospf/area": rowSetFields["/routing/ospf/area"]!,
  "/routing/ospf/instance": {
    values:
      "comment domain-id domain-tag in-filter-chain mpls-te-address mpls-te-area name originate-default out-filter-chain out-filter-select redistribute router-id routing-table version vrf",
    switches: "disabled use-dn",
  },
  "/routing/ospf/static-neighbor": rowSetFields["/routing/ospf/static-neighbor"]!,
  "/routing/pimsm/bsr/candidate": rowSetFields["/routing/pimsm/bsr/candidate"]!,
  "/routing/pimsm/bsr/rp-candidate": rowSetFields["/routing/pimsm/bsr/rp-candidate"]!,
  "/routing/pimsm/igmp-interface-template": rowSetFields["/routing/pimsm/igmp-interface-template"]!,
  "/routing/pimsm/instance": rowSetFields["/routing/pimsm/instance"]!,
  "/routing/pimsm/interface-template": rowSetFields["/routing/pimsm/interface-template"]!,
  "/routing/pimsm/static-rp": rowSetFields["/routing/pimsm/static-rp"]!,
  "/routing/rip/instance": {
    values:
      "afi in-filter-chain name originate-default out-filter-chain out-filter-select redistribute route-gc-timeout route-timeout routing-table update-interval vrf",
    switches: "disabled",
  },
  "/routing/rip/static-neighbor": rowSetFields["/routing/rip/static-neighbor"]!,
  "/routing/rpki": {
    values:
      "address comment expire-interval group port preference refresh-interval retry-interval vrf",
    switches: "disabled",
  },
  "/routing/rule": {
    values:
      "action chain comment dst-address interface min-prefix realm routing-mark src-address table",
    switches: "disabled",
    bare: "vrf",
  },
  "/routing/table": { values: "comment name", switches: "disabled", bare: "fib" },
  "/ip/pool": { values: "comment name next-pool ranges" },
  "/ipv6/pool": { values: "address-lists comment from-pool name prefix prefix-length" },
  "/system/leds": rowSetFields["/system/leds"]!,
  "/system/resource/irq": rowSetFields["/system/resource/irq"]!,
  "/interface/list": rowSetFields["/interface/list"]!,
  "/interface/list/member": rowSetFields["/interface/list/member"]!,
  "/interface/bridge/msti": rowSetFields["/interface/bridge/msti"]!,
  "/interface/bridge/port/mst-override": rowSetFields["/interface/bridge/port/mst-override"]!,
  "/interface/bridge/mdb": rowSetFields["/interface/bridge/mdb"]!,
  "/interface/wifi/channel": rowSetFields["/interface/wifi/channel"]!,
  "/interface/wifi/steering": rowSetFields["/interface/wifi/steering"]!,
  "/interface/wifi/steering/neighbor-group":
    rowSetFields["/interface/wifi/steering/neighbor-group"]!,
  "/caps-man/channel": rowSetFields["/caps-man/channel"]!,
  "/caps-man/rates": rowSetFields["/caps-man/rates"]!,
  "/interface/wireless/channels": rowSetFields["/interface/wireless/channels"]!,
  "/cmr/layout": rowSetFields["/cmr/layout"]!,
  "/cmr/layout/node": rowSetFields["/cmr/layout/node"]!,
  "/cmr/layout/link": rowSetFields["/cmr/layout/link"]!,
  "/ip/dhcp-client/option": rowSetFields["/ip/dhcp-client/option"]!,
  "/ip/dhcp-server/option": rowSetFields["/ip/dhcp-server/option"]!,
  "/ip/dhcp-server/option/sets": rowSetFields["/ip/dhcp-server/option/sets"]!,
  "/ipv6/dhcp-client/option": rowSetFields["/ipv6/dhcp-client/option"]!,
  "/ipv6/dhcp-server/option": rowSetFields["/ipv6/dhcp-server/option"]!,
  "/ipv6/dhcp-server/option/sets": rowSetFields["/ipv6/dhcp-server/option/sets"]!,
  "/ipv6/dhcp-relay/option": rowSetFields["/ipv6/dhcp-relay/option"]!,
  "/routing/filter/community-ext-list": rowSetFields["/routing/filter/community-ext-list"]!,
  "/routing/filter/community-large-list": rowSetFields["/routing/filter/community-large-list"]!,
  "/routing/filter/community-list": rowSetFields["/routing/filter/community-list"]!,
  "/routing/filter/num-list": rowSetFields["/routing/filter/num-list"]!,
};

// These tables have dedicated setters or no set verb. Keep their general setters separate.
const nativeCommentMenus = [
  "/container",
  "/container/envs",
  "/container/mounts",
  "/disk",
  "/interface",
  "/interface/bonding",
  "/interface/bridge",
  "/interface/bridge/filter",
  "/interface/bridge/nat",
  "/interface/dot1x/client",
  "/interface/dot1x/server",
  "/interface/eoip",
  "/interface/ethernet/switch/rule",
  "/interface/ethernet/switch/vlan",
  "/interface/gre",
  "/interface/ipip",
  "/interface/lte",
  "/interface/macvlan",
  "/interface/ovpn-client",
  "/interface/ovpn-server/server",
  "/interface/pppoe-client",
  "/interface/pppoe-server/server",
  "/interface/vlan",
  "/interface/vrrp",
  "/interface/vxlan",
  "/interface/wifi",
  "/interface/wireguard",
  "/interface/wireguard/peers",
  "/interface/wireless",
  "/ip/address",
  "/ip/cloud/back-to-home-file",
  "/ip/cloud/back-to-home-user",
  "/ip/dhcp-client",
  "/ip/dhcp-server/alert",
  "/ip/dhcp-server/lease",
  "/ip/dns/static",
  "/ip/firewall/filter",
  "/ip/firewall/mangle",
  "/ip/firewall/nat",
  "/ip/firewall/raw",
  "/ip/hotspot/user",
  "/ip/ipsec/identity",
  "/ip/ipsec/peer",
  "/ip/ipsec/policy",
  "/ip/ipsec/proposal",
  "/ip/pool",
  "/ip/route",
  "/ip/ssh/known-hosts",
  "/ip/vrf",
  "/ipv6/firewall/filter",
  "/ipv6/firewall/mangle",
  "/ipv6/firewall/nat",
  "/ipv6/firewall/raw",
  "/ipv6/nd",
  "/ipv6/pool",
  "/ipv6/route",
  "/ppp/profile",
  "/ppp/secret",
  "/queue/simple",
  "/queue/tree",
  "/radius",
  "/routing/bfd/configuration",
  "/routing/bgp/connection",
  "/routing/fantasy",
  "/routing/filter/rule",
  "/routing/id",
  "/routing/igmp-proxy/interface",
  "/routing/isis/instance",
  "/routing/ospf/instance",
  "/routing/rpki",
  "/routing/rule",
  "/routing/table",
  "/system/logging",
  "/system/scheduler",
  "/system/script",
  "/system/script/environment",
  "/tool/netwatch",
  "/tool/traffic-monitor",
  "/user",
  "/user-manager/user",
  "/user/group",
  "/user/ssh-keys",
  "/user/ssh-keys/private",
  "/zerotier",
  "/zerotier/controller/member",
  "/zerotier/interface",
] as const;

// Require a writable set field and an unset value-name. Exclude runtime flags, secrets and scripts.
const firewallUnset =
  "content dscp dst-address dst-address-list dst-address-type dst-limit dst-port icmp-options in-bridge-port in-bridge-port-list in-interface in-interface-list ingress-priority ipsec-policy limit nth out-bridge-port out-bridge-port-list out-interface out-interface-list packet-mark packet-size per-connection-classifier port priority protocol random src-address src-address-list src-address-type src-mac-address src-port tcp-mss time tos";
const firewallStateUnset =
  "connection-bytes connection-limit connection-mark connection-rate connection-type routing-mark";
const firewallIpUnset = "fragment hotspot ipv4-options psd ttl";
const bridgeUnset =
  "802.3-sap 802.3-type arp-dst-address arp-dst-mac-address arp-gratuitous arp-hardware-type arp-opcode arp-packet-type arp-src-address arp-src-mac-address dst-address dst-address6 dst-mac-address dst-port in-bridge in-bridge-list in-interface in-interface-list ingress-priority ip-protocol limit mac-protocol out-bridge out-bridge-list out-interface out-interface-list packet-mark packet-type src-address src-address6 src-mac-address src-port stp-flags stp-forward-delay stp-hello-time stp-max-age stp-msg-age stp-port stp-root-address stp-root-cost stp-root-priority stp-sender-address stp-sender-priority stp-type tls-host vlan-encap vlan-id vlan-priority";
export const staticRouteUnset = [
  "check-gateway",
  "distance",
  "pref-src",
  "scope",
  "target-scope",
  "vrf-interface",
] as const;
const routeUnset = `blackhole gateway ${staticRouteUnset.join(" ")}`;

export const dedicatedUnset: Readonly<Record<string, string>> = {
  "/container":
    "cmd dns entrypoint healthcheck-cmd healthcheck-interval healthcheck-retries healthcheck-start-interval healthcheck-start-period healthcheck-timeout shell stop-signal user workdir",
  "/disk": "mount-point-template",
  "/interface/bonding": "esi forced-mac-address lacp-system-id",
  "/interface/bridge":
    "dhcp-agent-circuit-id dhcp-agent-remote-id dhcpv6-agent-circuit-id dhcpv6-agent-remote-id",
  "/interface/bridge/filter": bridgeUnset,
  "/interface/bridge/nat": bridgeUnset,
  "/interface/dot1x/server":
    "guest-vlan-id reauth-period reauth-timeout reject-vlan-id server-fail-vlan-id",
  "/interface/eoip": "keepalive",
  "/interface/ethernet/switch": "cpu-flow-control",
  "/interface/ethernet/switch/port": "egress-rate ingress-rate",
  "/interface/ethernet/switch/port-isolation": "forwarding-override",
  "/interface/ethernet/switch/rule":
    "dscp dst-address dst-address6 dst-mac-address dst-port flow-label mac-protocol new-dst-ports new-vlan-id new-vlan-priority ports protocol rate src-address src-address6 src-mac-address src-port traffic-class vlan-header vlan-id vlan-priority",
  "/interface/gre": "keepalive",
  "/interface/ipip": "keepalive",
  "/interface/lte": "network-mode modem-init",
  "/interface/pppoe-client": "host-uniq",
  "/interface/vlan": "forced-mac-address",
  "/interface/vxlan": "bridge group interface local-address",
  "/interface/wifi": `aaa aaa.called-format aaa.calling-format aaa.interim-update aaa.mac-caching aaa.nas-identifier aaa.password-format aaa.username-format arp channel channel.afc channel.band channel.deprioritize-unii-3-4 channel.frequency channel.preamble-puncturing channel.reselect-interval channel.reselect-time channel.secondary-frequency channel.skip-dfs-channels channel.width configuration configuration.antenna-gain configuration.beacon-interval configuration.chains configuration.country configuration.distance configuration.dtim-period configuration.hide-ssid configuration.hw-protection-mode configuration.installation configuration.manager configuration.max-clients configuration.mode configuration.multicast-enhance configuration.qos-classifier configuration.ssid configuration.station-roaming configuration.tx-chains configuration.tx-power datapath datapath.batman-adv datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.client-isolation datapath.interface-list datapath.openflow-switch datapath.traffic-processing datapath.vlan-id disable-running-check interworking interworking.3gpp-info interworking.3gpp-info-raw interworking.authentication-types interworking.connection-capabilities interworking.domain-names interworking.esr interworking.hessid interworking.hotspot20 interworking.hotspot20-dgaf interworking.internet interworking.ipv4-availability interworking.ipv6-availability interworking.network-type interworking.operational-classes interworking.operator-names interworking.realms interworking.realms-raw interworking.roaming-ois interworking.uesa interworking.venue interworking.venue-names interworking.wan-at-capacity interworking.wan-downlink interworking.wan-downlink-load interworking.wan-measurement-duration interworking.wan-status interworking.wan-symmetric interworking.wan-uplink interworking.wan-uplink-load l2mtu master-interface mld-interface mld-name mtu radio-mac security security.authentication-types security.beacon-protection security.connect-group security.connect-priority security.dh-groups security.disable-pmkid security.eap-accounting security.eap-anonymous-identity security.eap-certificate-mode security.eap-methods security.eap-tls-certificate security.eap-username security.encryption security.ft security.ft-mobility-domain security.ft-nas-identifier security.ft-over-ds security.ft-preserve-vlanid security.ft-r0-key-lifetime security.ft-reassociation-deadline security.group-encryption security.group-key-update security.management-encryption security.management-protection security.multi-passphrase-group security.owe-transition-interface security.sae-anti-clogging-threshold security.sae-max-failure-rate security.sae-pwe security.wps steering steering.2g-probe-delay steering.neighbor-group steering.rrm steering.transition-request-count steering.transition-request-period steering.transition-threshold steering.transition-threshold-time steering.transition-time steering.wnm ${wifiDriverRadioNames}`,
  "/interface/wireguard/peers":
    "client-address client-allowed-address client-dns client-listen-port",
  "/ip/dhcp-client": "dhcp-options",
  "/ip/dhcp-relay": "relay-info-remote-id",
  "/ip/dhcp-server/lease": "allow-dual-stack-queue insert-queue-before parent-queue queue-type",
  "/ip/firewall/filter": `${firewallUnset} ${firewallStateUnset} ${firewallIpUnset} connection-nat-state connection-state layer7-protocol p2p realm tcp-flags tls-host`,
  "/ip/firewall/mangle": `${firewallUnset} ${firewallStateUnset} ${firewallIpUnset} connection-nat-state connection-state layer7-protocol p2p realm tcp-flags tls-host`,
  "/ip/firewall/nat": `${firewallUnset} ${firewallStateUnset} ${firewallIpUnset} layer7-protocol realm to-addresses to-ports`,
  "/ip/firewall/raw": `${firewallUnset} ${firewallIpUnset} tcp-flags tls-host`,
  "/ip/route": routeUnset,
  "/ipv6/firewall/filter": `${firewallUnset} ${firewallStateUnset} connection-nat-state connection-state headers hop-limit tcp-flags tls-host`,
  "/ipv6/firewall/mangle": `${firewallUnset} ${firewallStateUnset} connection-nat-state connection-state headers hop-limit tcp-flags tls-host`,
  "/ipv6/firewall/nat": `${firewallUnset} ${firewallStateUnset} connection-state headers hop-limit tcp-flags to-address to-ports`,
  "/ipv6/firewall/raw": `${firewallUnset} headers hop-limit tcp-flags tls-host`,
  "/ipv6/nd": "dns pref64",
  "/ipv6/route": routeUnset,
  "/port": "latency-timer",
  "/port/remote-access": "local-address",
  "/ppp/profile":
    "bridge bridge-horizon bridge-path-cost bridge-port-priority bridge-port-trusted bridge-port-vid dhcpv6-lease-time dhcpv6-use-radius dns-server idle-timeout incoming-filter insert-queue-before interface-list local-address outgoing-filter parent-queue queue-type rate-limit remote-address remote-ipv6-prefix-reuse session-timeout wins-server",
  "/ppp/secret": "local-address remote-address remote-ipv6-prefix",
  "/queue/simple": "dst target time",
  "/routing/bfd/configuration":
    "address-list addresses forbid-bfd interfaces min-rx min-tx multiplier vrf",
  "/routing/bgp/connection":
    "afi as cisco-vpls-nlri-len-fmt hold-time input.accept-communities input.accept-ext-communities input.accept-large-communities input.accept-nlri input.add-path input.affinity input.allow-as input.filter input.filter-communities input.filter-ext-communities input.filter-large-communities input.filter-nlri input.filter-unknown input.limit-process-routes-ipv4 input.limit-process-routes-ipv6 keepalive-time local.address local.port multihop nexthop-choice output.add-path output.affinity output.as-override output.default-originate output.default-prepend output.filter-chain output.filter-select output.keep-sent-attributes output.network output.network-blackhole output.no-client-to-client-reflection output.no-early-cut output.redistribute output.remove-private-as remote.address remote.allowed-as remote.as remote.port routing-table save-to templates use-bfd vrf",
  "/routing/id": "id select-dynamic-id select-from-vrf",
  "/routing/isis/instance":
    "in-filter-chain l1.lsp-max-age l1.lsp-max-size l1.lsp-refresh-interval l1.lsp-update-interval l1.originate-default l1.out-filter-chain l1.out-filter-select l1.redistribute l2.lsp-max-age l2.lsp-max-size l2.lsp-refresh-interval l2.lsp-update-interval l2.originate-default l2.out-filter-chain l2.out-filter-select l2.redistribute metric-type",
  "/routing/ospf/instance":
    "domain-id domain-tag in-filter-chain mpls-te-address mpls-te-area originate-default out-filter-chain out-filter-select redistribute routing-table use-dn",
  "/routing/rip/instance":
    "in-filter-chain originate-default out-filter-chain out-filter-select redistribute routing-table",
  "/routing/rpki": "expire-interval preference refresh-interval retry-interval vrf",
  "/routing/rule": "chain dst-address interface min-prefix realm routing-mark src-address vrf",
  "/routing/table": "fib",
  "/system/scheduler": "days",
  "/system/script": "policy",
  "/tool/netwatch":
    "accept-icmp-time-exceeded certificate check-certificate dns-server early-failure-detection early-success-detection http-codes http-host http-path ignore-initial-down ignore-initial-up interval packet-count packet-interval packet-size port record-type sni src-address start-delay startup-delay thr-avg thr-fail-count thr-http-time thr-jitter thr-loss-count thr-loss-percent thr-max thr-resolve-time thr-stdev thr-tcp-conn-time timeout ttl",
};

const editable: Record<string, FieldList> = { ...rowSetFields };
for (const menu of nativeCommentMenus) editable[menu] = { values: "comment" };
for (const [menu, unset] of Object.entries(dedicatedUnset))
  editable[menu] = { ...editable[menu], unset };
// Keep credentials outside generic properties and readable table fields.
const stationCredentials = {
  "security.passphrase": "wifi_passphrase",
  "security.eap-password": "wifi_eap_password",
};
// These are clear-only names, never ordinary properties or interactive edit values.
const stationKeys = Object.keys(stationCredentials);
export const rowCredentialUnsets = new Map<string, string[]>([
  ...Object.keys(tunnelResetFields).map((menu): [string, string[]] => [menu, ["ipsec-secret"]]),
  ["/mpls/ldp", ["tcp-md5-key"]],
  ["/routing/bgp/connection", ["tcp-md5-key"]],
  ["/routing/ospf/interface", ["auth-key"]],
  ["/routing/ospf/interface-template", ["auth-key"]],
  ["/routing/rip/interface-template", ["password"]],
  ["/interface/wifi", stationKeys],
  ["/interface/wifi/configuration", stationKeys],
  ["/interface/wifi/network", stationKeys],
  ["/cmr/wifi", stationKeys],
  ["/interface/wifi/security", ["passphrase", "eap-password"]],
  ["/interface/wifi/access-list", ["passphrase"]],
  ["/caps-man/security", ["passphrase"]],
  ["/caps-man/access-list", ["private-passphrase"]],
  ["/caps-man/configuration", ["security.passphrase"]],
  ["/caps-man/interface", ["security.passphrase"]],
  ["/caps-man/actual-interface-configuration", ["security.passphrase"]],
]);
for (const [menu, keys] of rowCredentialUnsets) {
  const spec = editable[menu]!;
  editable[menu] = { ...spec, unset: [spec.unset, ...keys].filter(Boolean).join(" ") };
}
export const rowEditFields: FieldMap = editable;

/** Bind approval to the exact local credentials being removed. */
export function credentialClearTarget(menu: string, id: string, unset: string[]) {
  const keys = rowCredentialUnsets.get(menu);
  if (!keys || !unset.some((key) => keys.includes(key))) return undefined;
  if (new Set(unset).size !== unset.length || !unset.every((key) => keys.includes(key)))
    return null;
  return [menu, id, ...unset].join(" ");
}

// Only expose edit completions with a matching dedicated setter input.
// Keep these names out of globalSetFields so the dedicated policy and validation always apply.
export const wifiInputNames = {
  ...stationCredentials,
  "configuration.ssid": "ssid",
  "configuration.mode": "mode",
  "configuration.antenna-gain": "antenna_gain",
  "configuration.chains": "chains",
  "configuration.country": "country",
  "configuration.distance": "distance",
  "configuration.hide-ssid": "hide_ssid",
  "configuration.multicast-enhance": "multicast_enhance",
  "configuration.qos-classifier": "qos_classifier",
  "configuration.tx-power": "tx_power",
  "channel.frequency": "frequency",
  "channel.band": "band",
  "channel.skip-dfs-channels": "skip_dfs_channels",
  "channel.width": "channel_width",
  security: "security_profile",
  steering: "steering_profile",
  "steering.rrm": "rrm",
  "steering.wnm": "wnm",
  "security.authentication-types": "authentication_types",
  "security.ft": "ft",
  "security.ft-over-ds": "ft_over_ds",
  "security.wps": "wps",
} as const;
type EditorSpec = FieldList & {
  setOnly?: string;
  aliases?: Readonly<Record<string, string>>;
  selector?: string;
  fixed?: Readonly<Record<string, string>>;
};
const netwatchUnset = `${dedicatedUnset["/tool/netwatch"]} up-script down-script test-script`;
export const poePortInputs = {
  "poe-out": "mode",
  "poe-priority": "priority",
  "poe-voltage": "voltage",
  "power-cycle-ping-address": "power_cycle_ping_address",
  "power-cycle-ping-timeout": "power_cycle_ping_timeout",
  "power-cycle-ping-enabled": "power_cycle_ping_enabled",
  "power-cycle-interval": "power_cycle_interval",
} as const;
export const dedicatedEditFields: Readonly<Record<string, EditorSpec>> = {
  "/interface/ethernet/poe": {
    selector: "port",
    values: Object.keys(poePortInputs).join(" "),
    aliases: poePortInputs,
  },
  "/interface/ethernet/poe/settings": {
    values:
      "ether1-poe-in-long-cable psu-max-power psu1-max-power psu2-max-power jack-max-power jack1-max-power jack2-max-power 2pin-max-power 2pin1-max-power 2pin2-max-power poe-in-max-power",
  },
  "/tool/sniffer": {
    values:
      "file-limit file-name filter-cpu filter-direction filter-dst-ip-address filter-dst-ipv6-address filter-dst-mac-address filter-dst-port filter-interface filter-ip-address filter-ip-protocol filter-ipv6-address filter-mac-address filter-mac-protocol filter-operator-between-entries filter-port filter-size filter-src-ip-address filter-src-ipv6-address filter-src-mac-address filter-src-port filter-stream filter-vlan max-packet-size memory-limit memory-scroll only-headers quick-rows quick-show-frame streaming-enabled streaming-server",
  },
  "/system/script": {
    selector: "name",
    values: "comment name owner policy",
    setOnly: "dont-require-permissions source",
  },
  "/routing/fantasy": {
    selector: "id",
    fixed: { action: "set" },
    values:
      "comment count dealer-id dst-address gateway instance-id name offset prefix-length priv-offs priv-size scope seed target-scope use-hold",
    setOnly: "disabled",
  },
  "/zerotier/controller/member": {
    selector: "id",
    fixed: { action: "set" },
    values: "bridge comment disabled ip-address name network zt-address",
    aliases: { network: "new_network", "zt-address": "new_zt_address" },
  },
  "/container": {
    setOnly: "cmd devices entrypoint env healthcheck-cmd shell",
    selector: "id",
    aliases: { name: "new_name" },
    values:
      "file remote-image privileged check-certificate comment cpu-list dns domain-name envlists healthcheck-interval healthcheck-retries healthcheck-start-interval healthcheck-start-period healthcheck-timeout hostname hosts ignore-remote-image-change interface labels logging memory-high memory-max mount mountlists name restart-interval restart-max-count restart-policy shm-size start-on-boot stop-on-unhealthy stop-signal stop-time swap-max tmpfs user workdir",
  },
  "/container/envs": {
    setOnly: "disabled value",
    selector: "id",
    aliases: { key: "new_key", list: "new_list" },
    values: "comment key list",
  },
  "/container/mounts": { setOnly: "disabled", selector: "id", values: "comment dst list mode src" },
  "/interface": { setOnly: "disabled", selector: "name", values: "comment l2mtu mtu name" },
  "/interface/ethernet/switch/vlan": {
    setOnly: "disabled flood learn qos-group svl",
    selector: "id",
    fixed: { action: "set" },
    values: "comment independent-learning ports switch vlan-id",
  },
  "/interface/ovpn-client": {
    setOnly: "disabled password",
    selector: "name",
    values:
      "name add-default-route auth certificate cipher comment connect-to disconnect-notify mac-address max-mtu mode port profile protocol route-nopull tls-version use-peer-dns user verify-server-certificate",
  },
  "/ip/cloud/back-to-home-file": {
    setOnly: "disabled",
    selector: "id",
    fixed: { action: "set" },
    values: "allow-uploads comment expires path",
  },
  "/ip/cloud/back-to-home-user": {
    setOnly: "disabled private-key public-key",
    selector: "numbers",
    values: "allow-lan client-allowed-address client-dns comment file-access file-access-path name",
  },
  "/ip/hotspot/user": {
    setOnly: "disabled otp-secret password",
    selector: "id",
    values:
      "address comment email limit-bytes-in limit-bytes-out limit-bytes-total limit-uptime mac-address name profile routes server",
  },
  "/ip/ipsec/identity": {
    setOnly: "disabled key password remote-key secret",
    selector: "id",
    values:
      "auth-method certificate comment eap-methods generate-policy match-by mode-config my-id notrack-chain peer policy-template-group remote-certificate remote-id username",
  },
  "/ip/ipsec/policy": {
    setOnly: "disabled",
    selector: "id",
    values:
      "action comment dst-address dst-port group ipsec-protocols level peer proposal protocol sa-dst-address sa-src-address src-address src-port template tunnel",
  },
  "/ipv6/route": {
    aliases: { blackhole: "type" },
    setOnly: "disabled suppress-hw-offload",
    selector: "id",
    values:
      "blackhole check-gateway comment distance dst-address gateway pref-src routing-table scope target-scope vrf-interface",
  },
  "/zerotier": {
    setOnly: "disabled identity",
    aliases: { identity: "zerotier_identity_secret" },
    selector: "name",
    values: "name backup-priorities comment interfaces port route-distance",
  },
  "/disk": {
    setOnly: "disabled encryption-key nvme-tcp-password smb-password sshfs-password type",
    selector: "slot",
    aliases: { slot: "new_slot" },
    values:
      "slot comment compress crypted-backend file-offset file-path file-size iscsi-address iscsi-iqn iscsi-port mount-filesystem mount-point-template mount-read-only nfs-address nfs-share nvme-tcp-address nvme-tcp-host-name nvme-tcp-nqn nvme-tcp-port parent partition-number partition-offset partition-size raid-chunk-size raid-device-count raid-master raid-max-component-size raid-role raid-type ramdisk-size smb-address smb-encryption smb-share smb-user sshfs-address sshfs-path sshfs-port sshfs-user swap tmpfs-max-size",
  },
  "/interface/bonding": {
    setOnly: "disabled",
    selector: "name",
    values: `${dedicatedUnset["/interface/bonding"]} arp arp-interval arp-ip-targets arp-timeout comment down-delay lacp-mode lacp-rate lacp-strict lacp-system-priority lacp-user-key link-monitoring mii-interval min-links mlag-id mode mtu name primary slaves transmit-hash-policy up-delay`,
  },
  "/interface/bridge": {
    setOnly: "disabled hello-time",
    selector: "name",
    values: `add-dhcp-option82 last-member-interval ${dedicatedUnset["/interface/bridge"]} admin-mac ageing-time arp arp-inspection arp-timeout auto-mac comment dhcp-snooping dhcp-snooping-option82-policy dhcp-snooping-vlan-ids dhcpv6-snooping ether-type fast-forward forward-delay forward-reserved-addresses frame-types igmp-snooping igmp-version ingress-filtering ip-source-guard last-member-query-count last-member-query-interval max-hops max-learned-entries max-message-age membership-interval mlag-heartbeat mlag-init-delay mlag-lacp-fallback mlag-peer-port mlag-priority mld-version mtu multicast-querier multicast-router mvrp name port-cost-mode priority protocol-mode pvid querier-interval querier-uses-bridge-address query-interval query-response-interval ra-guard region-name region-revision startup-query-count startup-query-interval transmit-hold-count vlan-filtering`,
  },
  "/interface/bridge/filter": {
    setOnly: "disabled",
    selector: "rule_id",
    values: `${dedicatedUnset["/interface/bridge/filter"]} action chain comment jump-target log log-prefix new-packet-mark new-priority passthrough`,
  },
  "/interface/bridge/nat": {
    setOnly: "disabled",
    selector: "rule_id",
    values: `${dedicatedUnset["/interface/bridge/nat"]} action chain comment jump-target log log-prefix new-packet-mark new-priority passthrough to-arp-reply-mac-address to-dst-mac-address to-src-mac-address`,
  },
  "/interface/dot1x/client": {
    setOnly: "disabled password",
    selector: "client_id",
    values: "anon-identity certificate check-certificate comment eap-methods identity interface",
    aliases: { "anon-identity": "anonymous_identity" },
  },
  "/interface/dot1x/server": {
    setOnly: "disabled",
    selector: "server_id",
    values: `${dedicatedUnset["/interface/dot1x/server"]} accounting auth-timeout auth-types comment interface interim-update mac-auth-mode radius-mac-format retrans-timeout`,
  },
  "/interface/eoip": {
    setOnly: "disabled ipsec-secret",
    selector: "name",
    values:
      "allow-fast-path arp arp-accept arp-timeout clamp-tcp-mss comment dont-fragment dscp keepalive local-address loop-protect loop-protect-disable-time loop-protect-send-interval mac-address mtu name remote-address tunnel-id",
  },
  "/interface/ethernet/switch/rule": {
    setOnly: "disabled cpu-high-priority keep-qos-fields new-qos-profile new-vrf",
    selector: "rule_id",
    values: `${dedicatedUnset["/interface/ethernet/switch/rule"]} comment copy-to-cpu mirror redirect-to-cpu switch`,
  },
  "/interface/gre": {
    setOnly: "disabled ipsec-secret",
    selector: "name",
    values:
      "allow-fast-path clamp-tcp-mss comment dont-fragment dscp keepalive local-address mtu name remote-address",
  },
  "/interface/ipip": {
    setOnly: "disabled ipsec-secret",
    selector: "name",
    values:
      "allow-fast-path clamp-tcp-mss comment dont-fragment dscp keepalive local-address mtu name remote-address",
  },
  "/interface/lte": {
    setOnly: "disabled pin",
    selector: "name",
    values:
      "allow-roaming apn-profile apn-profiles band comment master modem-init mtu name network-mode nr-band operator sms-protocol sms-read",
  },
  "/interface/macvlan": {
    setOnly: "disabled",
    selector: "name",
    values:
      "arp arp-accept arp-timeout comment interface loop-protect loop-protect-disable-time loop-protect-send-interval mac-address mode mtu name",
  },
  "/interface/ovpn-server/server": {
    setOnly: "disabled",
    selector: "name",
    values:
      "name auth certificate cipher comment default-profile enable-tun-ipv6 ipv6-prefix-len keepalive-timeout mac-address max-mtu mode netmask port protocol push-routes push-routes-ipv6 redirect-gateway reneg-sec require-client-certificate tls-version tun-server-ipv6 user-auth-method vrf",
  },
  "/interface/pppoe-client": {
    setOnly: "disabled password",
    selector: "name",
    values:
      "ac-name add-default-route allow comment default-route-distance dial-on-demand host-uniq interface keepalive-timeout max-mru max-mtu mrru name profile service-name use-peer-dns user",
  },
  "/interface/pppoe-server/server": {
    setOnly: "disabled",
    selector: "service_name",
    values:
      "accept-empty-service accept-untagged authentication comment default-profile interface keepalive-timeout max-mru max-mtu max-sessions mrru one-session-per-host pado-delay pppoe-over-vlan-range service-name",
    aliases: { "service-name": "new_service_name" },
  },
  "/interface/vlan": {
    setOnly: "disabled l3-hw-offloading",
    selector: "name",
    values:
      "arp arp-accept arp-timeout comment forced-mac-address interface loop-protect loop-protect-disable-time loop-protect-send-interval mtu mvrp name use-service-tag vlan-id",
  },
  "/interface/vrrp": {
    setOnly: "disabled password",
    selector: "name",
    values:
      "group-master arp arp-timeout authentication comment connection-tracking-mode connection-tracking-port group-authority interface interval name on-backup on-fail on-master preemption-mode priority remote-address sync-connection-tracking v3-checksum-as-v2 v3-protocol version vrid",
  },
  "/interface/vxlan": {
    setOnly: "disabled",
    selector: "name",
    values: `${dedicatedUnset["/interface/vxlan"]} allow-fast-path arp arp-accept arp-timeout bridge-pvid checksum comment dont-fragment hw learning loop-protect loop-protect-disable-time loop-protect-send-interval mac-address max-fdb-size mtu name port rem-csum ttl vni vtep-vrf vteps-ip-version`,
  },
  "/interface/wifi": {
    setOnly: "disabled security.passphrase security.eap-password",
    selector: "name",
    values: `${dedicatedUnset["/interface/wifi"]} arp-timeout comment mac-address name`,
    fixed: { driver: "wifi" },
    aliases: wifiInputNames,
  },
  "/interface/wireguard": {
    setOnly: "disabled private-key",
    selector: "name",
    values: "comment listen-port mtu name vrf",
  },
  "/interface/wireguard/peers": {
    setOnly: "disabled preshared-key private-key",
    selector: "peer_id",
    values: `${dedicatedUnset["/interface/wireguard/peers"]} allowed-address client-endpoint client-keepalive client-mtu comment endpoint-address endpoint-port interface name persistent-keepalive public-key responder`,
  },
  "/interface/wireless": {
    setOnly: "disabled nv2-preshared-key nv2-sync-secret",
    selector: "name",
    values:
      "adaptive-noise-immunity allow-sharedkey ampdu-priorities amsdu-limit amsdu-threshold antenna-gain antenna-mode area arp arp-timeout band basic-rates-a/g basic-rates-b bridge-mode burst-time channel-width comment compression country default-ap-tx-limit default-authentication default-client-tx-limit default-forwarding disable-running-check disconnect-timeout distance frame-lifetime frequency frequency-mode frequency-offset guard-interval hide-ssid ht-basic-mcs ht-supported-mcs hw-fragmentation-threshold hw-protection-mode hw-protection-threshold hw-retries installation interworking-profile keepalive-frames l2mtu mac-address master-interface max-station-count mode mtu multicast-buffering multicast-helper name noise-floor-threshold nv2-cell-radius nv2-downlink-ratio nv2-mode nv2-noise-floor-offset nv2-qos nv2-queue-count nv2-security on-fail-retry-time preamble-mode prism-cardtype radio-name rate-selection rate-set rx-chains scan-list secondary-frequency security-profile skip-dfs-channels ssid station-bridge-clone-mac station-roaming supported-rates-a/g supported-rates-b tdma-period-size tx-chains tx-power tx-power-mode update-stats-interval vht-basic-mcs vht-supported-mcs vlan-id vlan-mode wds-cost-range wds-default-bridge wds-default-cost wds-ignore-ssid wds-mode wireless-protocol wmm-support wps-mode",
    fixed: { driver: "wireless" },
  },
  "/ip/address": {
    setOnly: "disabled",
    selector: "address_id",
    values: "address broadcast comment interface netmask network",
  },
  "/ip/dhcp-client": {
    aliases: { interface: "new_interface" },
    setOnly: "disabled",
    selector: "interface",
    values:
      "interface add-default-route allow-reconfigure check-gateway comment default-route-distance default-route-tables dhcp-options dscp name script use-broadcast use-peer-dns use-peer-ntp vlan-priority",
  },
  "/ip/dhcp-server/lease": {
    aliases: { server: "new_server" },
    setOnly: "disabled",
    selector: "id",
    values: `server ${dedicatedUnset["/ip/dhcp-server/lease"]} address address-lists agent-circuit-id agent-remote-id always-broadcast block-access client-id comment dhcp-option dhcp-option-set lease-time mac-address rate-limit routes use-src-mac`,
  },
  "/ip/dns/static": {
    setOnly: "disabled",
    selector: "entry_id",
    values:
      "address address-list cname comment forward-to match-subdomain mx-exchange mx-preference name ns regexp srv-port srv-priority srv-target srv-weight text ttl type",
  },
  "/ip/firewall/filter": {
    setOnly: "disabled hw-offload",
    selector: "rule_id",
    values: `${dedicatedUnset["/ip/firewall/filter"]} action address-list address-list-timeout chain comment jump-target log log-prefix reject-with`,
  },
  "/ip/firewall/mangle": {
    setOnly: "disabled",
    selector: "rule_id",
    values: `${dedicatedUnset["/ip/firewall/mangle"]} action address-list address-list-timeout chain comment jump-target log log-prefix new-connection-mark new-dscp new-mss new-packet-mark new-priority new-routing-mark new-ttl passthrough route-dst`,
  },
  "/ip/firewall/nat": {
    setOnly: "disabled",
    selector: "rule_id",
    values: `${dedicatedUnset["/ip/firewall/nat"]} action address-list address-list-timeout chain comment jump-target log log-prefix randomise-ports same-not-by-dst socks5-port socks5-server socksify-service`,
  },
  "/ip/firewall/raw": {
    setOnly: "disabled",
    selector: "rule_id",
    values: `${dedicatedUnset["/ip/firewall/raw"]} action address-list address-list-timeout chain comment jump-target log log-prefix`,
  },
  "/ip/ipsec/peer": {
    setOnly: "disabled ppk-secret",
    selector: "name",
    values:
      "address comment exchange-mode local-address name passive port profile send-initial-contact",
  },
  "/ip/ipsec/proposal": {
    setOnly: "disabled",
    selector: "name",
    values: "auth-algorithms comment enc-algorithms lifetime name pfs-group",
  },
  "/ip/pool": { selector: "name", values: "comment name next-pool ranges" },
  "/ip/route": {
    aliases: { blackhole: "type" },
    setOnly: "disabled suppress-hw-offload",
    selector: "route_id",
    values:
      "blackhole check-gateway comment distance dst-address gateway pref-src routing-table scope target-scope vrf-interface",
  },
  "/ip/vrf": { setOnly: "disabled", selector: "name", values: "comment interfaces name" },
  "/ipv6/firewall/filter": {
    setOnly: "disabled",
    selector: "rule_id",
    values: `${dedicatedUnset["/ipv6/firewall/filter"]} action address-list address-list-timeout chain comment jump-target log log-prefix reject-with`,
  },
  "/ipv6/firewall/mangle": {
    setOnly: "disabled",
    selector: "rule_id",
    values: `${dedicatedUnset["/ipv6/firewall/mangle"]} action address-list address-list-timeout chain comment dst-prefix jump-target log log-prefix new-connection-mark new-dscp new-hop-limit new-mss new-packet-mark new-priority new-routing-mark passthrough src-prefix`,
  },
  "/ipv6/firewall/nat": {
    setOnly: "disabled",
    selector: "rule_id",
    values: `${dedicatedUnset["/ipv6/firewall/nat"]} action address-list address-list-timeout chain comment jump-target log log-prefix`,
  },
  "/ipv6/firewall/raw": {
    setOnly: "disabled",
    selector: "rule_id",
    values: `${dedicatedUnset["/ipv6/firewall/raw"]} action address-list address-list-timeout chain comment jump-target log log-prefix`,
  },
  "/ipv6/nd": {
    setOnly: "disabled",
    selector: "nd_id",
    values:
      "advertise-dns advertise-mac-address comment dns hop-limit interface managed-address-configuration mtu other-configuration pref64 ra-delay ra-interval ra-lifetime ra-preference reachable-time retransmit-interval",
  },
  "/ipv6/pool": {
    selector: "name",
    values: "address-lists comment from-pool name prefix prefix-length",
  },
  "/ppp/profile": {
    selector: "name",
    values: `${dedicatedUnset["/ppp/profile"]} address-list bridge-learning change-tcp-mss comment dhcpv6-pd-pool name only-one on-down on-up remote-ipv6-prefix-pool use-compression use-encryption use-ipv6 use-mpls use-upnp`,
  },
  "/ppp/secret": {
    setOnly: "disabled password",
    selector: "name",
    values: `${dedicatedUnset["/ppp/secret"]} caller-id comment ipv6-routes limit-bytes-in limit-bytes-out name profile routes service`,
  },
  "/queue/simple": {
    setOnly: "disabled",
    selector: "name",
    values: `${dedicatedUnset["/queue/simple"]} bucket-size burst-limit burst-threshold burst-time comment limit-at max-limit name packet-marks parent priority queue total-bucket-size total-burst-limit total-burst-threshold total-burst-time total-limit-at total-max-limit total-priority total-queue`,
  },
  "/queue/tree": {
    setOnly: "disabled",
    selector: "name",
    values:
      "bucket-size burst-limit burst-threshold burst-time comment limit-at max-limit name packet-mark parent priority queue",
  },
  "/radius": {
    setOnly: "disabled secret",
    selector: "radius_id",
    values:
      "accounting-backup accounting-port address authentication-port called-id certificate comment domain protocol radsec-timeout realm require-message-auth service src-address timeout",
  },
  "/routing/bfd/configuration": {
    setOnly: "disabled keyring",
    selector: "config_id",
    values: `${dedicatedUnset["/routing/bfd/configuration"]} comment`,
  },
  "/routing/bgp/connection": {
    setOnly: "disabled tcp-md5-key",
    selector: "name",
    values:
      "name afi as cisco-vpls-nlri-len-fmt comment connect hold-time input.accept-communities input.accept-ext-communities input.accept-large-communities input.accept-nlri input.add-path input.affinity input.allow-as input.attr-error-handling input.filter input.filter-communities input.filter-ext-communities input.filter-large-communities input.filter-nlri input.filter-unknown input.limit-process-routes-ipv4 input.limit-process-routes-ipv6 instance keepalive-time listen local.address local.port local.role local.ttl multihop nexthop-choice output.add-path output.affinity output.as-override output.default-originate output.default-prepend output.filter-chain output.filter-select output.keep-sent-attributes output.network output.network-blackhole output.no-client-to-client-reflection output.no-early-cut output.redistribute output.remove-private-as remote.address remote.allowed-as remote.as remote.port remote.ttl routing-table save-to templates use-bfd vrf",
    aliases: { afi: "address_families", "output.filter-chain": "output_filter" },
  },
  "/routing/filter/rule": {
    setOnly: "disabled",
    selector: "rule_id",
    values: "chain comment rule",
  },
  "/routing/id": {
    setOnly: "disabled",
    selector: "name",
    values: `name ${dedicatedUnset["/routing/id"]} comment`,
  },
  "/routing/igmp-proxy/interface": {
    aliases: { interface: "new_interface" },
    setOnly: "disabled",
    selector: "interface",
    values:
      "interface alternative-subnets comment last-member-query-interval query-interval query-response-interval robustness threshold upstream",
  },
  "/routing/isis/instance": {
    setOnly: "disabled",
    selector: "name",
    values: `${dedicatedUnset["/routing/isis/instance"]} afi areas areas-max comment name system-id vrf`,
    aliases: { afi: "af" },
  },
  "/routing/ospf/instance": {
    setOnly: "disabled",
    selector: "name",
    values: `name ${dedicatedUnset["/routing/ospf/instance"]} comment router-id version vrf`,
  },
  "/routing/rpki": {
    setOnly: "disabled",
    selector: "session_id",
    values: `${dedicatedUnset["/routing/rpki"]} address comment group port`,
  },
  "/routing/rule": {
    setOnly: "disabled",
    selector: "rule_id",
    values: `${dedicatedUnset["/routing/rule"]} action comment table`,
  },
  "/routing/table": { setOnly: "disabled", selector: "name", values: "name comment fib" },
  "/tool/traffic-monitor": {
    setOnly: "disabled on-event",
    selector: "name",
    values: "name comment interface threshold traffic trigger",
  },
  "/user": {
    setOnly: "disabled password",
    selector: "name",
    values: "address comment group inactivity-policy inactivity-timeout name",
  },
  "/user-manager/user": {
    setOnly: "disabled otp-secret password",
    selector: "name",
    values: "attributes caller-id comment group name shared-users",
  },
  "/user/group": { selector: "name", values: "comment name policy skin" },
  "/zerotier/interface": {
    setOnly: "disabled",
    selector: "name",
    values:
      "allow-default allow-global allow-managed arp-timeout comment disable-running-check instance name network",
  },
  "/system/logging": {
    setOnly: "disabled",
    values: "action comment prefix regex topics",
    selector: "id",
  },
  "/tool/netwatch": {
    setOnly: "disabled",
    values: `host name type comment ${netwatchUnset}`,
    selector: "host",
    unset: netwatchUnset,
  },
  "/ip/dhcp-server/alert": {
    setOnly: "disabled",
    values: "alert-timeout comment interface on-alert valid-server",
    selector: "id",
  },
  "/file": { values: "name contents", selector: "source" },
  "/interface/ethernet/switch": {
    setOnly: `l3-hw-offloading ${Object.keys(crsChipControls).join(" ").replaceAll("_", "-")}`,
    values: "cpu-flow-control mirror-source mirror-target name switch-all-ports",
    selector: "switch_id",
  },
  "/interface/ethernet/switch/host": {
    values:
      "copy-to-cpu drop mac-address mirror ports redirect-to-cpu share-vlan-learned switch vlan-id",
    selector: "id",
    fixed: { action: "set" },
  },
  "/interface/ethernet/switch/port": {
    setOnly: `storm-rate limit-broadcasts limit-unknown-multicasts limit-unknown-unicasts l3-hw-offloading ${Object.keys(crsPortControls).join(" ").replaceAll("_", "-")}`,
    values: "default-vlan-id egress-rate ingress-rate vlan-header vlan-mode",
    selector: "port_id",
  },
  "/interface/ethernet/switch/port-isolation": {
    values: "forwarding-override",
    selector: "isolation_id",
  },
  "/ip/dhcp-relay": {
    setOnly: "disabled",
    values:
      "add-relay-info delay-threshold dhcp-server dhcp-server-vrf interface local-address local-address-as-src-ip name relay-info-remote-id",
    selector: "name",
  },
  "/ip/ipsec/profile": {
    values:
      "dh-group dpd-interval dpd-maximum-failures enc-algorithm hash-algorithm lifebytes lifetime name nat-traversal ppk prf-algorithm proposal-check",
    selector: "name",
  },
  "/ip/service": {
    setOnly: "disabled",
    values: "address available-from certificate max-sessions port tls-version vrf",
    selector: "name",
  },
  "/mpls/ldp/local-mapping": {
    setOnly: "disabled",
    unset: "dst-address vrf",
    values: "comment dst-address label vrf",
    selector: "id",
    fixed: { action: "set", direction: "local" },
  },
  "/mpls/ldp/neighbor": {
    setOnly: "disabled tcp-md5-key",
    unset: "send-targeted tcp-md5-key",
    values: "comment send-targeted transport",
    selector: "id",
    fixed: { action: "set" },
  },
  "/mpls/ldp/remote-mapping": {
    setOnly: "disabled",
    unset: "vrf",
    values: "comment dst-address label nexthop vrf",
    selector: "id",
    fixed: { action: "set", direction: "remote" },
  },
  "/port": {
    setOnly: "dtr rts",
    values: "baud-rate data-bits flow-control latency-timer name parity stop-bits",
    selector: "numbers",
  },
  "/queue/interface": { values: "queue", selector: "interface_id" },
  "/queue/type": {
    values:
      "bfifo-limit cake-ack-filter cake-atm cake-autorate-ingress cake-bandwidth cake-diffserv cake-flowmode cake-memlimit cake-mpu cake-nat cake-overhead cake-overhead-scheme cake-rtt cake-rtt-scheme cake-wash codel-ce-threshold codel-ecn codel-interval codel-limit codel-target fq-codel-ce-threshold fq-codel-ecn fq-codel-flows fq-codel-interval fq-codel-limit fq-codel-memlimit fq-codel-quantum fq-codel-target kind mq-pfifo-limit name pcq-burst-rate pcq-burst-threshold pcq-burst-time pcq-classifier pcq-dst-address-mask pcq-dst-address6-mask pcq-limit pcq-rate pcq-src-address-mask pcq-src-address6-mask pcq-total-limit pfifo-limit red-avg-packet red-burst red-limit red-max-threshold red-min-threshold sfq-allot sfq-perturb",
    selector: "name",
  },
  "/routing/rip/instance": {
    setOnly: "disabled",
    values:
      "afi in-filter-chain name originate-default out-filter-chain out-filter-select redistribute route-gc-timeout route-timeout routing-table update-interval vrf",
    selector: "name",
  },
  "/routing/route": {
    setOnly: "disabled",
    values: "comment",
    unset: staticRouteUnset.join(" "),
    selector: "route_id",
    fixed: { action: "set" },
  },
  "/container/config": {
    setOnly: "password",
    values: "layer-dir memory-high memory-max registry-url swap-max tmpdir username",
  },
  "/dude": { values: "data-directory enabled" },
  "/interface/detect-internet": {
    values:
      "detect-interface-list internet-interface-list lan-interface-list request-interval wan-interface-list",
  },
  "/interface/l2tp-server/server": {
    setOnly: "ipsec-secret",
    values:
      "accept-proto-version accept-pseudowire-type allow-fast-path authentication caller-id-type default-profile enabled keepalive-timeout l2tpv3-circuit-id l2tpv3-cookie-length l2tpv3-digest-hash l2tpv3-ether-interface-list max-mru max-mtu max-sessions mrru one-session-per-host use-ipsec",
  },
  "/interface/pptp-server/server": {
    values: "authentication default-profile enabled keepalive-timeout max-mru max-mtu mrru",
  },
  "/interface/sstp-server/server": {
    values:
      "authentication certificate ciphers default-profile enabled keepalive-timeout max-mru max-mtu mrru pfs port tls-version verify-client-certificate",
  },
  "/ip/cloud": { values: "ddns-enabled ddns-update-interval update-time vpn-prefer-relay-code" },
  "/ip/cloud/advanced": { values: "use-local-address" },
  "/ip/dns": {
    values:
      "address-list-extra-time allow-remote-requests cache-max-ttl cache-size doh-max-concurrent-queries doh-max-server-connections doh-timeout max-concurrent-queries max-concurrent-tcp-sessions max-udp-packet-size mdns-repeat-ifaces query-server-timeout query-total-timeout servers use-doh-server verify-doh-cert vrf",
  },
  "/ip/firewall/connection/tracking": {
    values:
      "enabled generic-timeout icmp-timeout liberal-tcp-tracking loose-tcp-tracking tcp-close-timeout tcp-close-wait-timeout tcp-established-timeout tcp-fin-wait-timeout tcp-last-ack-timeout tcp-max-retrans-timeout tcp-syn-received-timeout tcp-syn-sent-timeout tcp-time-wait-timeout tcp-unacked-timeout udp-stream-timeout udp-timeout",
  },
  "/ip/media/settings": { values: "thumbnails" },
  "/ip/neighbor/discovery-settings": {
    setOnly: "lldp-dcbx lldp-poe-in-power lldp-poe-power",
    values:
      "add-dns-entries add-dns-entries-suffix cdp-version discover-interface-list discover-interval dying-gasp lldp-mac-phy-config lldp-max-frame-size lldp-med lldp-med-net-policy-vlan lldp-vlan-info mode protocol",
  },
  "/ip/proxy": {
    values:
      "always-from-cache anonymous cache-administrator cache-hit-dscp cache-on-disk cache-path enabled max-cache-object-size max-cache-size max-client-connections max-fresh-time max-server-connections parent-proxy parent-proxy-port port serialize-connections src-address",
  },
  "/ip/settings": {
    values:
      "accept-redirects accept-source-route allow-fast-path arp-timeout icmp-errors-use-inbound-interface-address icmp-rate-limit icmp-rate-mask ip-forward ipv4-fragment-time ipv4-high-fragment-thresh ipv4-multipath-hash-policy max-neighbor-entries rp-filter secure-redirects send-redirects tcp-syncookies tcp-timestamps",
  },
  "/ip/smb": { values: "comment domain enabled interfaces" },
  "/ip/ssh": {
    values:
      "ciphers forwarding-enabled host-key-size host-key-type known-hosts-trusted-subnets known-hosts-validation password-authentication publickey-authentication-options strong-crypto",
  },
  "/ip/traffic-flow": {
    values:
      "active-flow-timeout cache-entries enabled inactive-flow-timeout interfaces packet-sampling sampling-interval sampling-space",
  },
  "/ipv6/settings": {
    values:
      "accept-redirects accept-router-advertisements accept-router-advertisements-on allow-fast-path disable-ipv6 disable-link-local-address forward max-neighbor-entries min-neighbor-entries multipath-hash-policy soft-max-neighbor-entries stale-neighbor-detect-interval stale-neighbor-timeout",
  },
  "/mpls/settings": { values: "allow-fast-path dynamic-label-range propagate-ttl" },
  "/ppp/aaa": {
    values:
      "accounting enable-ipv6-accounting interim-update use-circuit-id-in-nas-port-id use-radius",
  },
  "/radius/incoming": { values: "accept port vrf" },
  "/routing/igmp-proxy": {
    values: "last-member-query-interval query-interval query-response-interval robustness",
  },
  "/system/clock": { values: "date time time-zone-autodetect time-zone-name" },
  "/system/gps": {
    values: "channel coordinate-format enabled init-channel init-string port set-system-time",
    setOnly: "gps-antenna-select",
  },
  "/system/identity": { values: "name" },
  "/system/leds/settings": { values: "all-leds-off" },
  "/system/note": { values: "note show-at-cli-login show-at-login" },
  "/system/ntp/client": { values: "enabled mode servers vrf" },
  "/system/ntp/server": {
    values:
      "auth-key broadcast broadcast-addresses enabled local-clock-stratum manycast multicast use-local-clock vrf",
  },
  "/system/watchdog": {
    values:
      "auto-send-supout automatic-supout ping-start-after-boot ping-timeout send-email-from send-email-to send-smtp-server watch-address watchdog-timer",
  },
  "/tool/bandwidth-server": {
    values:
      "allocate-udp-ports-from allowed-addresses4 allowed-addresses6 authenticate enabled max-sessions",
  },
  "/tool/e-mail": {
    setOnly: "password",
    values: "certificate-verification from port server tls tls-version user vrf",
  },
  "/tool/mac-server": { values: "allowed-interface-list" },
  "/tool/mac-server/mac-winbox": { values: "allowed-interface-list" },
  "/tool/mac-server/ping": { values: "enabled" },
  "/tool/romon": { setOnly: "secrets", values: "enabled id" },
  "/tool/sms": {
    setOnly: "secret sim-pin",
    values:
      "allowed-number channel polling port receive-enabled remove-sent-sms-after-send sms-storage",
  },
  "/tr069-client": {
    setOnly: "connection-request-password password",
    values:
      "acs-url check-certificate client-certificate connection-request-port connection-request-username enabled periodic-inform-enabled periodic-inform-interval provisioning-code username vrf",
  },
  "/user-manager": {
    values:
      "accounting-port authentication-port certificate enabled radsec-certificate require-message-auth use-profiles",
  },
  "/user/aaa": { values: "accounting default-group exclude-groups interim-update use-radius" },
};

const isolationRuleFields =
  "comment disabled flow-id forwarding-type mac-profile port-profile ports protocol-type registration-status traffic-type type vlan-profile";

// Some CLI setters split access changes from ordinary row edits.
export function alternateEditor(menu: string, operation: string) {
  if (operation !== "set" && operation !== "edit") return;
  if (operation === "set" && menu === "/interface/ethernet")
    return {
      tool: "manage_poe_port",
      selector: "port",
      fields: Object.keys(poePortInputs),
      fixed_arguments: { menu },
    };
  if (operation === "set" && menu === "/interface/ethernet/switch/port-isolation")
    return {
      tool: "manage_switch_port_isolation_rule",
      selector: "id",
      fields: isolationRuleFields.split(" "),
      fixed_arguments: { action: "set" },
    };
  if (operation === "set" && menu === "/certificate/settings")
    return {
      tool: "configure_builtin_trust_store",
      selector: undefined,
      fields: ["builtin-trust-store"],
    };
  if (operation === "set" && menu === "/mpls/ldp")
    return { tool: "set_mpls_ldp_key", selector: "id", fields: ["tcp-md5-key"] };
  if (
    operation === "set" &&
    ["/interface/gre6", "/interface/6to4", "/interface/ipipv6", "/interface/eoipv6"].includes(menu)
  )
    return {
      tool: "update_ipv6_tunnel",
      selector: "name",
      fields: ["ipsec-secret"],
      fixed_arguments: { type: menu.slice("/interface/".length) },
    };
  if (menu === "/zerotier/controller/member")
    return { tool: "manage_zerotier_member", selector: undefined, fields: ["authorized"] };
  if (menu === "/disk")
    return {
      tool: "share_disk",
      selector: "slot",
      fields: [
        "iscsi-export",
        "iscsi-server-iqn",
        "iscsi-server-port",
        "media-interface",
        "media-sharing",
        "nfs-sharing",
        "nvme-tcp-export",
        "nvme-tcp-server-allow-host-name",
        "nvme-tcp-server-nqn",
        "nvme-tcp-server-port",
        "smb-server-encryption",
        "smb-server-user",
        "smb-sharing",
        ...(operation === "set" ? ["nvme-tcp-server-password", "smb-server-password"] : []),
      ],
    };
}

export function alternateEditors(menu: string, operation: string) {
  const editor = alternateEditor(menu, operation);
  const editors = editor ? [editor] : [];
  if (menu === "/disk" && operation === "set")
    editors.push(
      {
        tool: "set_raid_member_failed",
        selector: "slot",
        fields: ["raid-member-failed"],
      },
      {
        tool: "enable_disk_self_encryption",
        selector: "slot",
        fields: ["self-encryption-password"],
      },
    );
  return editors;
}

// Dedicated setters accept some arguments that edit value-name never offers.
export function dedicatedSetFields(menu: string) {
  const spec = dedicatedEditFields[menu];
  return spec?.setOnly ? { ...spec, values: `${spec.values} ${spec.setOnly}` } : spec;
}

export function editorInputName(menu: string, name: string) {
  if (menu === "/interface/ethernet" && Object.hasOwn(poePortInputs, name))
    return poePortInputs[name as keyof typeof poePortInputs];
  if (menu === "/interface/ethernet/poe/settings") return `properties.${name}`;
  if (menu === "/tool/netwatch" && name === "host") return "new_host";
  if (name === "name") {
    const selector = dedicatedEditFields[menu]?.selector;
    if (selector === "source") return "destination";
    if (selector === "name" || selector === "numbers") return "new_name";
  }
  if (menu === "/ip/dns" && name === "use-doh-server") return "doh_server";
  return dedicatedEditFields[menu]?.aliases?.[name] ?? name.replaceAll(/[./-]/g, "_");
}

// 7.26rc4 edit value-name completion differs from set even on writable menus.
const noEditor = new Set([
  "/interface/ethernet/poe",
  "/interface/ethernet/poe/settings",
  "/interface/ethernet/switch/qos/port",
  "/ip/ssh/known-hosts",
  "/user/ssh-keys",
  "/user/ssh-keys/private",
  "/interface/ethernet/switch/l3hw-settings",
  "/interface/ethernet/switch/l3hw-settings/advanced",
  "/interface/ethernet/switch/qos/settings",
  "/system/swos",
]);
export const appDefinitionFields: Readonly<Record<string, string>> = {
  yaml: "app_definition.replacement",
  "container-command-lines": "app_definition.replacement.image",
  environment: "app_definition.replacement.environment",
  "firewall-redirects": "app_definition.replacement.ports",
  "required-mounts": "app_definition.replacement.volumes",
  "required-hw-devices": "app_definition.replacement.required_devices",
  "extra-mounts": "app_definition.replacement.extra_mounts",
  secrets: "app_definition.replacement.secrets",
  devices: "app_definition.replacement.devices",
};
export const editorFields = new Map<string, ReadonlySet<string>>();
for (const [menu, spec] of Object.entries({
  ...globalSetFields,
  ...rowEditFields,
  ...dedicatedEditFields,
})) {
  if (noEditor.has(menu)) continue;
  const names = new Set(
    [spec.values, spec.switches, spec.bare].flatMap((s) => s?.split(" ") ?? []),
  );
  if (
    menu !== "/zerotier/controller" &&
    menu !== "/zerotier/controller/member" &&
    menu !== "/iot/modbus"
  )
    names.delete("disabled");
  if (menu === "/app") for (const key of Object.keys(appDefinitionFields)) names.add(key);
  if (menu === "/interface/ethernet") {
    names.delete("cable-settings");
    names.delete("passthrough-interface");
  }
  if (menu === "/system/health/settings") names.delete("use-fan2");
  if (menu === "/interface/wifi")
    for (const key of Object.keys(wifiDriverOverrides)) names.delete(key);
  if (menu === "/interface/wifi/configuration")
    for (const key of Object.keys(wifiDriverFields)) names.delete(key);
  if (names.size) editorFields.set(menu, names);
}

export function supportsRowEdit(menu: string, operation: "comment" | "unset"): boolean {
  const spec = rowEditFields[menu];
  return operation === "comment" ? !!spec?.values?.split(" ").includes("comment") : !!spec?.unset;
}

const firewallSwitches = new Set([
  "log",
  "fragment",
  "same-not-by-dst",
  "randomise-ports",
  "passthrough",
  "arp-gratuitous",
]);
// These rule tables take the edit matchers plus disabled, without add-only selectors.
export const firewallResetFields: FieldMap = Object.fromEntries(
  Object.entries(dedicatedEditFields)
    .filter(([menu]) =>
      /^\/(?:ip(?:v6)?\/firewall\/(?:filter|raw|nat|mangle)|interface\/bridge\/(?:filter|nat))$/.test(
        menu,
      ),
    )
    .map(([menu, spec]) => {
      const keys = spec.values!.split(" ");
      return [
        menu,
        {
          values: keys.filter((k) => !firewallSwitches.has(k)).join(" "),
          switches: ["disabled", ...keys.filter((k) => firewallSwitches.has(k))].join(" "),
        },
      ];
    }),
);
const template = rowSetFields["/routing/bgp/template"]!;
export const containerResetFields: FieldMap = {
  "/container/envs": { values: "comment key list", switches: "disabled" },
  "/container/mounts": { values: "comment dst list mode src", switches: "disabled" },
  "/container": {
    values:
      "comment cpu-list devices dns domain-name envlists file healthcheck-interval healthcheck-retries healthcheck-start-interval healthcheck-start-period healthcheck-timeout hostname hosts interface labels layer-dir memory-high memory-max mountlists name remote-image restart-interval restart-max-count restart-policy root-dir shm-size stop-signal stop-time swap-max tmpfs user workdir",
    switches:
      "check-certificate ignore-remote-image-change logging privileged start-on-boot stop-on-unhealthy",
  },
};
export const managerResetFields: FieldMap = {
  "/user-manager/profile": rowSetFields["/user-manager/profile"]!,
  "/user-manager/limitation": rowSetFields["/user-manager/limitation"]!,
  "/user-manager/profile-limitation": rowSetFields["/user-manager/profile-limitation"]!,
  "/user-manager/router": rowSetFields["/user-manager/router"]!,
  "/user-manager/user/group": rowSetFields["/user-manager/user/group"]!,
  "/user-manager/attribute": rowSetFields["/user-manager/attribute"]!,
  "/user-manager/user": {
    values: "attributes caller-id comment group name shared-users",
    switches: "disabled",
  },
};
export const routingResetFields: FieldMap = {
  "/routing/ospf/interface": rowSetFields["/routing/ospf/interface"]!,
  "/routing/ospf/interface-template": rowSetFields["/routing/ospf/interface-template"]!,
  "/routing/rip/interface-template": rowSetFields["/routing/rip/interface-template"]!,
  "/routing/rip/keys": rowSetFields["/routing/rip/keys"]!,
  "/mpls/ldp": rowSetFields["/mpls/ldp"]!,
  "/mpls/ldp/neighbor": { values: "comment transport", switches: "disabled send-targeted" },
};
export const bgpResetFields: FieldMap = {
  "/routing/bgp/template": template,
  "/routing/bgp/connection": {
    values: `${template.values} instance local.address local.port local.role local.ttl remote.address remote.allowed-as remote.as remote.port remote.ttl`,
    switches: `${template.switches} connect listen`,
  },
};
// The interface uses configuration.* for radio settings but keeps channel.*, security.* and other groups.
const wifiSwitches = new Set([
  ...rowSetFields["/interface/wifi/configuration"]!.switches!.split(" ").map((k) =>
    k === "hide-ssid" || k === "station-roaming" ? `configuration.${k}` : k,
  ),
  "disable-running-check",
]);
export const wifiListResetFields: FieldMap = {
  "/interface/wifi/access-list": rowSetFields["/interface/wifi/access-list"]!,
  "/caps-man/access-list": rowSetFields["/caps-man/access-list"]!,
  "/interface/wireless/access-list": {
    ...rowSetFields["/interface/wireless/access-list"]!,
    values: `${rowSetFields["/interface/wireless/access-list"]!.values} private-algo`,
  },
  "/interface/wireless/connect-list": rowSetFields["/interface/wireless/connect-list"]!,
  "/interface/wifi/security/multi-passphrase":
    rowSetFields["/interface/wifi/security/multi-passphrase"]!,
};
export const wifiResetFields: FieldMap = {
  "/cmr/wifi": rowSetFields["/cmr/wifi"]!,
  "/interface/wifi": {
    values: dedicatedEditFields["/interface/wifi"]!.values!.split(" ")
      .filter((k) => !wifiSwitches.has(k) && !Object.hasOwn(wifiDriverOverrides, k))
      .join(" "),
    switches: [...wifiSwitches].join(" "),
  },
  "/caps-man/configuration": rowSetFields["/caps-man/configuration"]!,
  "/caps-man/security": rowSetFields["/caps-man/security"]!,
  "/caps-man/interface": rowSetFields["/caps-man/interface"]!,
  "/caps-man/actual-interface-configuration":
    rowSetFields["/caps-man/actual-interface-configuration"]!,
  "/interface/wifi/configuration": {
    ...rowSetFields["/interface/wifi/configuration"]!,
    values: rowSetFields["/interface/wifi/configuration"]!.values!.split(" ")
      .filter((k) => !Object.hasOwn(wifiDriverFields, k))
      .join(" "),
  },
  "/interface/wifi/network": rowSetFields["/interface/wifi/network"]!,
  "/interface/wifi/network/radio": rowSetFields["/interface/wifi/network/radio"]!,
  "/interface/wifi/security": rowSetFields["/interface/wifi/security"]!,
};
const netwatchSwitches = new Set(
  "disabled accept-icmp-time-exceeded check-certificate early-failure-detection early-success-detection ignore-initial-down ignore-initial-up".split(
    " ",
  ),
);
export const pppResetFields: FieldMap = {
  "/interface/pppoe-client": {
    values:
      "ac-name allow comment default-route-distance host-uniq interface keepalive-timeout max-mru max-mtu mrru name profile service-name user",
    switches: "add-default-route dial-on-demand disabled use-peer-dns",
  },
  "/interface/pppoe-server/server": {
    values:
      "authentication comment default-profile interface keepalive-timeout max-mru max-mtu max-sessions mrru pado-delay pppoe-over-vlan-range service-name",
    switches: "accept-empty-service accept-untagged disabled one-session-per-host",
  },
  "/interface/sstp-client": rowSetFields["/interface/sstp-client"]!,
  "/interface/l2tp-client": rowSetFields["/interface/l2tp-client"]!,
  "/interface/pptp-client": rowSetFields["/interface/pptp-client"]!,
  "/interface/ovpn-client": {
    values:
      "auth certificate cipher comment connect-to mac-address max-mtu mode name port profile protocol tls-version use-peer-dns user",
    switches: "add-default-route disabled disconnect-notify route-nopull verify-server-certificate",
  },
  "/ppp/secret": { values: dedicatedEditFields["/ppp/secret"]!.values, switches: "disabled" },
};
export const ipsecResetFields: FieldMap = {
  "/ip/ipsec/profile": {
    values:
      "name dh-group enc-algorithm hash-algorithm prf-algorithm lifetime lifebytes dpd-interval dpd-maximum-failures ppk proposal-check",
    switches: "nat-traversal",
  },
  "/ip/ipsec/proposal": {
    values: dedicatedEditFields["/ip/ipsec/proposal"]!.values,
    switches: "disabled",
  },
  "/ip/ipsec/peer": {
    values: "name address local-address exchange-mode profile port comment",
    switches: "disabled passive send-initial-contact",
  },
  "/ip/ipsec/identity": {
    values: dedicatedEditFields["/ip/ipsec/identity"]!.values,
    switches: "disabled",
  },
  "/ip/ipsec/policy": {
    // RouterOS derives both SA endpoints from the peer even when a write succeeds.
    values:
      "action comment dst-address dst-port group ipsec-protocols level peer proposal protocol src-address src-port",
    switches: "disabled template tunnel",
  },
};
export const accessPolicyResetFields: FieldMap = {
  "/ppp/profile": {
    values:
      "address-list bridge bridge-horizon bridge-learning bridge-path-cost bridge-port-priority bridge-port-vid change-tcp-mss comment dhcpv6-lease-time dhcpv6-pd-pool dns-server idle-timeout incoming-filter insert-queue-before interface-list local-address name on-down on-up only-one outgoing-filter parent-queue queue-type rate-limit remote-address remote-ipv6-prefix-pool session-timeout use-compression use-encryption use-ipv6 use-mpls use-upnp wins-server",
    switches: "bridge-port-trusted dhcpv6-use-radius remote-ipv6-prefix-reuse",
  },
  "/radius": {
    values:
      "accounting-port address authentication-port called-id certificate comment domain protocol radsec-timeout realm require-message-auth service src-address timeout",
    switches: "accounting-backup disabled",
  },
  "/interface/dot1x/client": {
    values: dedicatedEditFields["/interface/dot1x/client"]!.values,
    switches: "disabled",
  },
  "/interface/dot1x/server": {
    values:
      "auth-timeout auth-types comment guest-vlan-id interface interim-update mac-auth-mode radius-mac-format reauth-period reauth-timeout reject-vlan-id retrans-timeout server-fail-vlan-id",
    switches: "accounting disabled",
  },
  "/interface/lte/apn": rowSetFields["/interface/lte/apn"]!,
  "/interface/ppp-client": rowSetFields["/interface/ppp-client"]!,
  "/interface/ppp-server": rowSetFields["/interface/ppp-server"]!,
};
export const linkResetFields: FieldMap = {
  "/interface": { values: "comment l2mtu mtu name", switches: "disabled" },
  "/interface/ethernet": {
    values: rowSetFields["/interface/ethernet"]!.values!.replace(" passthrough-interface ", " "),
    switches: rowSetFields["/interface/ethernet"]!.switches,
  },
  "/interface/ethernet/pon": rowSetFields["/interface/ethernet/pon"]!,
  "/zerotier": { values: dedicatedEditFields["/zerotier"]!.values, switches: "disabled" },
  "/zerotier/controller": rowSetFields["/zerotier/controller"]!,
  "/zerotier/controller/member": {
    values: "comment ip-address name network zt-address",
    switches: "authorized bridge disabled",
  },
  "/zerotier/interface": {
    values: "arp-timeout comment instance name network",
    switches: "allow-default allow-global allow-managed disable-running-check disabled",
  },
  "/zerotier/peer/hint": rowSetFields["/zerotier/peer/hint"]!,
  "/interface/wireguard": {
    values: dedicatedEditFields["/interface/wireguard"]!.values,
    switches: "disabled",
  },
  "/interface/wireguard/peers": {
    values: `${dedicatedUnset["/interface/wireguard/peers"]} allowed-address client-endpoint client-keepalive client-mtu comment endpoint-address endpoint-port interface name persistent-keepalive public-key`,
    switches: "disabled responder",
  },
  "/interface/macsec/profile": rowSetFields["/interface/macsec/profile"]!,
  "/interface/macsec": { values: "comment interface mtu name profile", switches: "disabled" },
  "/interface/vrrp": {
    values:
      "group-master arp arp-timeout authentication comment connection-tracking-mode connection-tracking-port group-authority interface interval name on-backup on-fail on-master priority remote-address v3-protocol version vrid",
    switches: "disabled preemption-mode sync-connection-tracking v3-checksum-as-v2",
  },
};
export const certificateResetFields: FieldMap = {
  "/certificate": rowSetFields["/certificate"]!,
  "/certificate/crl": { values: "url" },
  "/certificate/scep-server": rowSetFields["/certificate/scep-server"]!,
  "/certificate/scep-server/ra": rowSetFields["/certificate/scep-server/ra"]!,
};
export const iotRadioResetFields: FieldMap = {
  "/iot/bluetooth": rowSetFields["/iot/bluetooth"]!,
  "/iot/bluetooth/advertisers": rowSetFields["/iot/bluetooth/advertisers"]!,
  "/iot/bluetooth/scanners": rowSetFields["/iot/bluetooth/scanners"]!,
  "/iot/bluetooth/whitelist": rowSetFields["/iot/bluetooth/whitelist"]!,
  "/iot/bluetooth/peripheral-devices": rowSetFields["/iot/bluetooth/peripheral-devices"]!,
  "/iot/lora": rowSetFields["/iot/lora"]!,
};
export const iotServerResetFields: FieldMap = {
  "/iot/bluetooth/advertisers/ad-structures":
    rowSetFields["/iot/bluetooth/advertisers/ad-structures"]!,
  "/iot/lora/servers": rowSetFields["/iot/lora/servers"]!,
  "/iot/wiliot/servers": rowSetFields["/iot/wiliot/servers"]!,
};
export const managementResetFields: FieldMap = {
  "/user": { values: dedicatedEditFields["/user"]!.values, switches: "disabled" },
  "/user/group": { values: dedicatedEditFields["/user/group"]!.values },
  "/ip/service": { values: dedicatedEditFields["/ip/service"]!.values, switches: "disabled" },
  "/special-login": rowSetFields["/special-login"]!,
};
export const btrfsResetFields: FieldMap = {
  "/disk/btrfs/filesystem": rowSetFields["/disk/btrfs/filesystem"]!,
  "/disk/btrfs/subvolume": rowSetFields["/disk/btrfs/subvolume"]!,
};
// CHR accepts comments on these local Dude objects without storing them.
export const dudeResetFields: FieldMap = {
  "/dude/device": { values: "name" },
  "/dude/device-type": { values: "name" },
  "/dude/notification": { values: "name" },
  "/dude/probe": { values: "name" },
  "/dude/service": { values: "name" },
};
export const chipMenu = "/interface/ethernet/switch";
export const chipHost = "/interface/ethernet/switch/host";
export const chipRule = "/interface/ethernet/switch/rule";
export const switchResetFields: FieldMap = {
  [chipMenu]: {
    values: "mirror-source mirror-target name",
    switches: "cpu-flow-control switch-all-ports",
  },
  [chipHost]: {
    values: "mac-address ports switch vlan-id",
    switches: "copy-to-cpu drop mirror redirect-to-cpu share-vlan-learned",
  },
  [chipRule]: {
    values: `${dedicatedUnset[chipRule]} comment switch`,
    switches: "copy-to-cpu disabled mirror redirect-to-cpu",
  },
};

export const legacySecurity = "/interface/wireless/security-profiles";
const radioSwitches =
  "allow-sharedkey compression default-authentication default-forwarding disable-running-check hide-ssid wds-ignore-ssid disabled".split(
    " ",
  );
export const resetFields: FieldMap = {
  "/system/keymat-provider": rowSetFields["/system/keymat-provider"]!,
  "/disk": {
    values:
      "comment crypted-backend file-offset file-path file-size iscsi-address iscsi-iqn iscsi-port iscsi-server-iqn iscsi-server-port media-interface mount-point-template nfs-address nfs-share nvme-tcp-address nvme-tcp-host-name nvme-tcp-nqn nvme-tcp-port nvme-tcp-server-allow-host-name nvme-tcp-server-nqn nvme-tcp-server-port parent partition-number partition-offset partition-size raid-chunk-size raid-device-count raid-master raid-max-component-size raid-role raid-type ramdisk-size slot smb-address smb-server-user smb-share smb-user sshfs-address sshfs-path sshfs-port sshfs-user tmpfs-max-size type",
    switches:
      "compress disabled iscsi-export media-sharing mount-filesystem mount-read-only nfs-sharing nvme-tcp-export raid-member-failed smb-encryption smb-server-encryption smb-sharing swap",
  },
  ...switchResetFields,
  "/system/script": { values: "name owner policy comment", switches: "dont-require-permissions" },
  [legacySecurity]: rowSetFields[legacySecurity]!,
  "/interface/lte": {
    values:
      "apn-profile apn-profiles band comment master mtu name network-mode nr-band operator sms-protocol",
    switches: "allow-roaming disabled sms-read",
  },
  "/interface/wireless": {
    values: dedicatedEditFields["/interface/wireless"]!.values!.split(" ")
      .filter((k) => !radioSwitches.includes(k))
      .join(" "),
    switches: radioSwitches.join(" "),
  },
  ...dudeResetFields,
  ...btrfsResetFields,
  ...managementResetFields,
  ...iotServerResetFields,
  ...iotRadioResetFields,
  ...certificateResetFields,
  ...linkResetFields,
  ...accessPolicyResetFields,
  "/ppp/l2tp-secret": rowSetFields["/ppp/l2tp-secret"]!,
  "/interface/ovpn-server/server": {
    values:
      "auth certificate cipher comment default-profile ipv6-prefix-len keepalive-timeout mac-address max-mtu mode name netmask port protocol push-routes push-routes-ipv6 redirect-gateway reneg-sec tls-version tun-server-ipv6 user-auth-method vrf",
    switches: "disabled enable-tun-ipv6 require-client-certificate",
  },
  "/interface/l2tp-ether": {
    values:
      "circuit-id comment connect-to cookie-length digest-hash l2tp-proto-version local-address local-session-id local-tunnel-id mac-address mtu name remote-session-id remote-tunnel-id",
    switches: "allow-fast-path disabled unmanaged-mode use-ipsec use-l2-specific-sublayer",
  },
  ...ipsecResetFields,
  ...pppResetFields,
  "/interface/xfrm": rowSetFields["/interface/xfrm"]!,
  ...otherResetFields,
  "/system/scheduler": {
    values: "name comment days interval on-event policy start-date start-time",
    switches: "disabled",
  },
  "/tool/traffic-monitor": {
    values: `${dedicatedEditFields["/tool/traffic-monitor"]!.values} on-event`,
    switches: "disabled",
  },
  "/tool/netwatch": {
    values: dedicatedEditFields["/tool/netwatch"]!.values!.split(" ")
      .filter((k) => !netwatchSwitches.has(k))
      .join(" "),
    switches: [...netwatchSwitches].join(" "),
  },
  "/ip/hotspot/user": {
    values: dedicatedEditFields["/ip/hotspot/user"]!.values,
    switches: "disabled",
  },
  ...firewallResetFields,
  ...wifiListResetFields,
  ...wifiResetFields,
  ...bgpResetFields,
  ...containerResetFields,
  ...managerResetFields,
  ...routingResetFields,
};

function firewallAddFields(menu: string) {
  const { values, setOnly } = dedicatedEditFields[menu]!;
  return { values: `${values} copy-from ${setOnly} place-before` };
}

export const requiredBackToHomeFileInputs = ["path", "expires"];
type DedicatedCreationToolInputs = Pick<EditorSpec, "aliases" | "fixed"> & {
  requiredInputs?: string[];
};

// CLI fields accepted by dedicated creation tools. Never grant generic write access here.
export const dedicatedAddFields: Readonly<Record<string, FieldList & DedicatedCreationToolInputs>> =
  {
    "/certificate": {
      values:
        "name common-name key-size days-valid key-usage country state locality organization unit subject-alt-name trusted trust-store digest-algorithm copy-from pem",
    },
    "/container": {
      values: `${dedicatedEditFields["/container"]!.values} ${dedicatedEditFields["/container"]!.setOnly} layer-dir root-dir copy-from`,
    },
    "/file": { values: "contents name type" },
    "/ip/cloud/back-to-home-user": {
      values: `${dedicatedEditFields["/ip/cloud/back-to-home-user"]!.values} ${dedicatedEditFields["/ip/cloud/back-to-home-user"]!.setOnly} copy-from expires`,
    },
    "/ip/cloud/back-to-home-file": {
      values: "path allow-uploads expires comment disabled copy-from",
      fixed: { action: "add" },
      requiredInputs: requiredBackToHomeFileInputs,
    },
    "/special-login": { values: "channel copy-from disabled port user" },
    "/user": { values: `${dedicatedEditFields["/user"]!.values} disabled password copy-from` },
    "/user/group": { values: `${dedicatedEditFields["/user/group"]!.values} copy-from` },
    "/user/ssh-keys": { values: "user key info comment copy-from", aliases: { user: "username" } },
    "/task": {
      values:
        "append copy-from file-name max-lines max-size no-header-paging save-interval save-timestamp source switch-to",
    },
    "/system/scheduler": {
      values: "comment copy-from days disabled interval name on-event policy start-date start-time",
    },
    "/system/script": {
      values: "comment copy-from dont-require-permissions name owner policy source",
    },
    "/tool/netwatch": {
      values: `${dedicatedEditFields["/tool/netwatch"]!.values} disabled copy-from`,
    },
    "/tool/traffic-monitor": {
      values: `${dedicatedEditFields["/tool/traffic-monitor"]!.values} disabled copy-from on-event`,
    },
    "/interface/wifi/access-list": {
      values:
        "action allow-signal-out-of-range client-isolation comment copy-from days disabled interface mac-address mac-address-mask multi-passphrase-group passphrase place-before radius-accounting signal-range ssid-regexp time vlan-id",
      aliases: { "mac-address": "mac" },
    },
    "/interface/wifi": {
      values: `aaa aaa.called-format aaa.calling-format aaa.interim-update aaa.mac-caching aaa.nas-identifier aaa.password-format aaa.username-format arp arp-timeout channel channel.afc channel.band channel.deprioritize-unii-3-4 channel.frequency channel.preamble-puncturing channel.reselect-interval channel.reselect-time channel.secondary-frequency channel.skip-dfs-channels channel.width comment configuration configuration.antenna-gain configuration.beacon-interval configuration.chains configuration.country configuration.distance configuration.dtim-period configuration.hide-ssid configuration.hw-protection-mode configuration.installation configuration.manager configuration.max-clients configuration.mode configuration.multicast-enhance configuration.qos-classifier configuration.ssid configuration.station-roaming configuration.tx-chains configuration.tx-power copy-from datapath datapath.batman-adv datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.client-isolation datapath.interface-list datapath.openflow-switch datapath.traffic-processing datapath.vlan-id disable-running-check disabled interworking interworking.3gpp-info interworking.3gpp-info-raw interworking.authentication-types interworking.connection-capabilities interworking.domain-names interworking.esr interworking.hessid interworking.hotspot20 interworking.hotspot20-dgaf interworking.internet interworking.ipv4-availability interworking.ipv6-availability interworking.network-type interworking.operational-classes interworking.operator-names interworking.realms interworking.realms-raw interworking.roaming-ois interworking.uesa interworking.venue interworking.venue-names interworking.wan-at-capacity interworking.wan-downlink interworking.wan-downlink-load interworking.wan-measurement-duration interworking.wan-status interworking.wan-symmetric interworking.wan-uplink interworking.wan-uplink-load l2mtu mac-address master-interface mld-interface mld-name mtu name radio-mac security security.authentication-types security.beacon-protection security.connect-group security.connect-priority security.dh-groups security.disable-pmkid security.eap-accounting security.eap-anonymous-identity security.eap-certificate-mode security.eap-methods security.eap-password security.eap-tls-certificate security.eap-username security.encryption security.ft security.ft-mobility-domain security.ft-nas-identifier security.ft-over-ds security.ft-preserve-vlanid security.ft-r0-key-lifetime security.ft-reassociation-deadline security.group-encryption security.group-key-update security.management-encryption security.management-protection security.multi-passphrase-group security.owe-transition-interface security.passphrase security.sae-anti-clogging-threshold security.sae-max-failure-rate security.sae-pwe security.wps steering steering.2g-probe-delay steering.neighbor-group steering.rrm steering.transition-request-count steering.transition-request-period steering.transition-threshold steering.transition-threshold-time steering.transition-time steering.wnm ${wifiDriverRadioNames}`,
      aliases: wifiInputNames,
    },
    "/interface/wifi/security": {
      values:
        "authentication-types beacon-protection comment connect-group connect-priority copy-from dh-groups disable-pmkid disabled eap-accounting eap-anonymous-identity eap-certificate-mode eap-methods eap-password eap-tls-certificate eap-username encryption ft ft-mobility-domain ft-nas-identifier ft-over-ds ft-preserve-vlanid ft-r0-key-lifetime ft-reassociation-deadline group-encryption group-key-update management-encryption management-protection multi-passphrase-group name owe-transition-interface passphrase sae-anti-clogging-threshold sae-max-failure-rate sae-pwe wps",
      aliases: { "authentication-types": "authentication" },
    },
    "/interface/wireless/access-list": {
      values:
        "allow-signal-out-of-range ap-tx-limit authentication client-tx-limit comment copy-from disabled forwarding interface mac-address management-protection-key place-before private-pre-shared-key signal-range time vlan-id vlan-mode",
      aliases: {
        authentication: "action",
        "mac-address": "mac",
        "private-pre-shared-key": "passphrase",
      },
    },
    "/interface/wireless": {
      values:
        "adaptive-noise-immunity allow-sharedkey ampdu-priorities amsdu-limit amsdu-threshold antenna-gain antenna-mode area arp arp-timeout band basic-rates-a/g basic-rates-b bridge-mode burst-time channel-width comment compression copy-from country default-ap-tx-limit default-authentication default-client-tx-limit default-forwarding disable-running-check disabled disconnect-timeout distance frame-lifetime frequency frequency-mode frequency-offset guard-interval hide-ssid ht-basic-mcs ht-supported-mcs hw-fragmentation-threshold hw-protection-mode hw-protection-threshold hw-retries installation interworking-profile keepalive-frames l2mtu mac-address master-interface max-station-count mode mtu multicast-buffering multicast-helper name noise-floor-threshold on-fail-retry-time preamble-mode prism-cardtype radio-name rate-selection rate-set rx-chains scan-list secondary-frequency security-profile skip-dfs-channels ssid station-bridge-clone-mac station-roaming supported-rates-a/g supported-rates-b tx-chains tx-power tx-power-mode update-stats-interval vht-basic-mcs vht-supported-mcs vlan-id vlan-mode wds-cost-range wds-default-bridge wds-default-cost wds-ignore-ssid wds-mode wireless-protocol wmm-support wps-mode",
    },
    "/interface/wireless/security-profiles": {
      values:
        "authentication-types comment copy-from disable-pmkid eap-methods group-ciphers group-key-update interim-update management-protection management-protection-key mschapv2-password mschapv2-username name radius-called-format radius-eap-accounting radius-mac-accounting radius-mac-authentication radius-mac-caching radius-mac-format radius-mac-mode supplicant-identity tls-certificate tls-mode unicast-ciphers wpa2-pre-shared-key",
      aliases: { "authentication-types": "authentication", "wpa2-pre-shared-key": "passphrase" },
    },
    "/ip/dhcp-server/network": {
      values:
        "address boot-file-name caps-manager cmr-none cmr-server comment copy-from dhcp-option dhcp-option-set dns-none dns-server domain gateway netmask next-server ntp-none ntp-server wins-server",
      aliases: {
        address: "network",
        "dns-server": "dns_servers",
        "ntp-server": "ntp_servers",
        "wins-server": "wins_servers",
      },
    },
    "/interface/bridge/filter": firewallAddFields("/interface/bridge/filter"),
    "/interface/bridge/nat": firewallAddFields("/interface/bridge/nat"),
    "/ip/firewall/filter": firewallAddFields("/ip/firewall/filter"),
    "/ip/firewall/mangle": firewallAddFields("/ip/firewall/mangle"),
    "/ip/firewall/nat": firewallAddFields("/ip/firewall/nat"),
    "/ip/firewall/raw": firewallAddFields("/ip/firewall/raw"),
    "/ipv6/firewall/filter": firewallAddFields("/ipv6/firewall/filter"),
    "/ipv6/firewall/mangle": firewallAddFields("/ipv6/firewall/mangle"),
    "/ipv6/firewall/nat": firewallAddFields("/ipv6/firewall/nat"),
    "/ipv6/firewall/raw": firewallAddFields("/ipv6/firewall/raw"),
    "/ip/firewall/address-list": {
      values: "address comment copy-from disabled dynamic list timeout",
    },
    "/ipv6/firewall/address-list": {
      values: "address comment copy-from disabled dynamic list timeout",
    },
    "/ip/dhcp-relay": {
      values:
        "add-relay-info copy-from delay-threshold dhcp-server dhcp-server-vrf disabled interface local-address local-address-as-src-ip name relay-info-remote-id",
    },
    "/ipv6/dhcp-relay": {
      values:
        "comment copy-from delay-threshold dhcp-options dhcp-server disabled interface link-address name store-relayed-bindings",
    },
    "/ipv6/dhcp-server/option": { values: "code comment copy-from name value" },
    "/ipv6/dhcp-server/binding": {
      values:
        "address address-lists allow-dual-stack-queue comment copy-from dhcp-option disabled duid ia-type iaid insert-queue-before life-time parent-queue prefix-pool queue-type rate-limit server",
    },
    "/ip/address": {
      values: "address broadcast comment copy-from disabled interface netmask network",
    },
    "/ipv6/address": {
      values:
        "address advertise auto-link-local comment copy-from disabled eui-64 from-pool from-pool-policy interface no-dad",
    },
    "/mpls/ldp": {
      values:
        "afi comment copy-from disabled distribute-for-default hop-limit loop-detect lsr-id path-vector-limit preferred-afi tcp-md5-key transport-addresses use-explicit-null vrf",
      aliases: { afi: "af" },
    },
    "/mpls/ldp/interface": {
      values:
        "accept-dynamic-neighbors afi comment copy-from disabled hello-interval hold-time interface transport-addresses",
    },
    "/routing/igmp-proxy/interface": {
      values:
        "alternative-subnets comment copy-from disabled interface last-member-query-interval query-interval query-response-interval robustness threshold upstream",
    },
    "/routing/isis/instance": {
      values:
        "afi areas areas-max comment copy-from disabled in-filter-chain l1.lsp-max-age l1.lsp-max-size l1.lsp-refresh-interval l1.lsp-update-interval l1.originate-default l1.out-filter-chain l1.out-filter-select l1.redistribute l2.lsp-max-age l2.lsp-max-size l2.lsp-refresh-interval l2.lsp-update-interval l2.originate-default l2.out-filter-chain l2.out-filter-select l2.redistribute metric-type name system-id vrf",
      aliases: { afi: "af" },
    },
    "/routing/ospf/area": {
      values:
        "area-id comment copy-from default-cost disabled instance name no-summaries nssa-translator type",
    },
    "/routing/ospf/area/range": { values: "advertise area comment copy-from cost disabled prefix" },
    "/routing/ospf/instance": {
      values:
        "comment copy-from disabled domain-id domain-tag in-filter-chain mpls-te-address mpls-te-area name originate-default out-filter-chain out-filter-select redistribute router-id routing-table use-dn version vrf",
    },
    "/routing/pimsm/instance": {
      values:
        "afi bsm-forward-back copy-from crp-advertise-contained disabled name rp-hash-mask-length rp-static-override ssm-range switch-to-spt switch-to-spt-bytes switch-to-spt-interval vrf",
    },
    "/routing/pimsm/static-rp": { values: "address comment copy-from disabled group instance" },
    "/routing/rip/instance": {
      values:
        "afi copy-from disabled in-filter-chain name originate-default out-filter-chain out-filter-select redistribute route-gc-timeout route-timeout routing-table update-interval vrf",
    },
    "/routing/rip/interface-template": {
      values:
        "copy-from cost disabled instance interfaces key-chain mode password poison-reverse source-addresses split-horizon use-bfd",
    },
    "/routing/rip/static-neighbor": { values: "address copy-from disabled instance" },
    "/routing/rpki": {
      values:
        "address comment copy-from disabled expire-interval group port preference refresh-interval retry-interval vrf",
    },
    "/interface/bonding": {
      values:
        "arp arp-interval arp-ip-targets arp-timeout comment copy-from disabled down-delay esi forced-mac-address lacp-mode lacp-rate lacp-strict lacp-system-id lacp-system-priority lacp-user-key link-monitoring mii-interval min-links mlag-id mode mtu name primary slaves transmit-hash-policy up-delay",
    },
    "/interface/bridge": {
      values:
        "add-dhcp-option82 admin-mac ageing-time arp arp-inspection arp-timeout auto-mac comment copy-from dhcp-agent-circuit-id dhcp-agent-remote-id dhcp-snooping dhcp-snooping-option82-policy dhcp-snooping-vlan-ids dhcpv6-agent-circuit-id dhcpv6-agent-remote-id dhcpv6-snooping disabled ether-type fast-forward forward-delay forward-reserved-addresses frame-types hello-time igmp-snooping igmp-version ingress-filtering ip-source-guard last-member-interval last-member-query-count last-member-query-interval max-hops max-learned-entries max-message-age membership-interval mlag-heartbeat mlag-init-delay mlag-lacp-fallback mlag-peer-port mlag-priority mld-version mtu multicast-querier multicast-router mvrp name port-cost-mode priority protocol-mode pvid querier-interval querier-uses-bridge-address query-interval query-response-interval ra-guard region-name region-revision startup-query-count startup-query-interval transmit-hold-count vlan-filtering",
    },
    "/interface/bridge/vlan": {
      values: "bridge comment copy-from disabled mvrp-forbidden tagged untagged vlan-ids",
    },
    "/interface/lte/apn": {
      values:
        "add-default-route apn authentication comment copy-from default-route-distance ip-type ipv6-interface name passthrough-interface passthrough-mac passthrough-subnet-size password use-network-apn use-peer-dns user",
    },
    "/interface/macvlan": {
      values:
        "arp arp-accept arp-timeout comment copy-from disabled interface loop-protect loop-protect-disable-time loop-protect-send-interval mac-address mode mtu name",
    },
    "/interface/veth": {
      values:
        "address comment container-mac-address copy-from dhcp disabled gateway gateway6 mac-address name",
    },
    "/interface/vlan": {
      values:
        "arp arp-accept arp-timeout comment copy-from disabled forced-mac-address interface l3-hw-offloading loop-protect loop-protect-disable-time loop-protect-send-interval mtu mvrp name use-service-tag vlan-id",
    },
    "/interface/vrrp": {
      values:
        "arp arp-timeout authentication comment connection-tracking-mode connection-tracking-port copy-from disabled group-authority group-master interface interval name on-backup on-fail on-master password preemption-mode priority remote-address sync-connection-tracking v3-checksum-as-v2 v3-protocol version vrid",
    },
    "/interface/vxlan": {
      values:
        "allow-fast-path arp arp-accept arp-timeout bridge bridge-pvid checksum comment copy-from disabled dont-fragment group hw interface learning local-address loop-protect loop-protect-disable-time loop-protect-send-interval mac-address max-fdb-size mtu name port rem-csum ttl vni vtep-vrf vteps-ip-version",
    },
    "/queue/simple": {
      values:
        "bucket-size burst-limit burst-threshold burst-time comment copy-from disabled dst limit-at max-limit name packet-marks parent place-before priority queue target time total-bucket-size total-burst-limit total-burst-threshold total-burst-time total-limit-at total-max-limit total-priority total-queue",
    },
    "/queue/tree": {
      values:
        "bucket-size burst-limit burst-threshold burst-time comment copy-from disabled limit-at max-limit name packet-mark parent priority queue",
    },
    "/queue/type": {
      values:
        "bfifo-limit cake-ack-filter cake-atm cake-autorate-ingress cake-bandwidth cake-diffserv cake-flowmode cake-memlimit cake-mpu cake-nat cake-overhead cake-overhead-scheme cake-rtt cake-rtt-scheme cake-wash codel-ce-threshold codel-ecn codel-interval codel-limit codel-target copy-from fq-codel-ce-threshold fq-codel-ecn fq-codel-flows fq-codel-interval fq-codel-limit fq-codel-memlimit fq-codel-quantum fq-codel-target kind mq-pfifo-limit name pcq-burst-rate pcq-burst-threshold pcq-burst-time pcq-classifier pcq-dst-address-mask pcq-dst-address6-mask pcq-limit pcq-rate pcq-src-address-mask pcq-src-address6-mask pcq-total-limit pfifo-limit red-avg-packet red-burst red-limit red-max-threshold red-min-threshold sfq-allot sfq-perturb",
    },
    "/tool/graphing/interface": {
      values: "allow-address comment copy-from disabled interface store-on-disk",
    },
    "/tool/graphing/queue": {
      values: "allow-address allow-target comment copy-from disabled simple-queue store-on-disk",
    },
    "/tool/graphing/resource": { values: "allow-address comment copy-from disabled store-on-disk" },
    "/interface/6to4": {
      values:
        "clamp-tcp-mss comment copy-from disabled dont-fragment dscp ipsec-secret keepalive local-address mtu name remote-address",
    },
    "/interface/eoip": {
      values:
        "allow-fast-path arp arp-accept arp-timeout clamp-tcp-mss comment copy-from disabled dont-fragment dscp ipsec-secret keepalive local-address loop-protect loop-protect-disable-time loop-protect-send-interval mac-address mtu name remote-address tunnel-id",
    },
    "/interface/eoipv6": {
      values:
        "arp arp-accept arp-timeout clamp-tcp-mss comment copy-from disabled dont-fragment dscp ipsec-secret keepalive local-address loop-protect loop-protect-disable-time loop-protect-send-interval mac-address mtu name remote-address tunnel-id",
    },
    "/interface/gre": {
      values:
        "allow-fast-path clamp-tcp-mss comment copy-from disabled dont-fragment dscp ipsec-secret keepalive local-address mtu name remote-address",
    },
    "/interface/gre6": {
      values:
        "clamp-tcp-mss comment copy-from disabled dont-fragment dscp ipsec-secret keepalive local-address mtu name remote-address",
    },
    "/interface/ipip": {
      values:
        "allow-fast-path clamp-tcp-mss comment copy-from disabled dont-fragment dscp ipsec-secret keepalive local-address mtu name remote-address",
    },
    "/interface/ipipv6": {
      values:
        "clamp-tcp-mss comment copy-from disabled dont-fragment dscp ipsec-secret keepalive local-address mtu name remote-address",
    },
    "/mpls/ldp/local-mapping": { values: "comment copy-from disabled dst-address label vrf" },
    "/mpls/ldp/remote-mapping": {
      values: "comment copy-from disabled dst-address label nexthop vrf",
    },
    "/mpls/ldp/neighbor": {
      values: "comment copy-from disabled send-targeted tcp-md5-key transport",
    },
    "/interface/ethernet/switch/vlan": {
      values:
        "comment copy-from disabled flood independent-learning learn ports qos-group svl switch vlan-id",
      fixed: { action: "add" },
      requiredInputs: ["ports", "vlan_id"],
    },
    "/interface/ethernet/switch/port-isolation": {
      values: isolationRuleFields,
      fixed: { action: "add" },
      requiredInputs: ["ports", "type"],
    },
    "/ip/dhcp-server": {
      values:
        "add-arp add-dns-entries add-dns-entries-suffix address-lists address-pool allow-dual-stack-queue always-broadcast authoritative bootp-lease-time bootp-support client-mac-limit comment conflict-detection copy-from delay-threshold dhcp-option-set disabled dynamic-lease-identifiers insert-queue-before interface ipv6-only-preferred lease-script lease-time name parent-queue relay server-address support-broadband-tr101 use-framed-as-classless use-radius use-reconfigure",
    },
    "/ip/dhcp-client": {
      values:
        "add-default-route allow-reconfigure check-gateway comment copy-from default-route-distance default-route-tables dhcp-options disabled dscp interface name script use-broadcast use-peer-dns use-peer-ntp vlan-priority",
    },
    "/ipv6/dhcp-server": {
      values:
        "add-dns-entries add-dns-entries-suffix address-lists address-pool allow-dual-stack-queue binding-script comment copy-from dhcp-option disabled dns-none ignore-ia-na-bindings insert-queue-before interface lease-time name parent-queue preference prefix-pool rapid-commit route-distance use-radius use-reconfigure",
    },
    "/ipv6/dhcp-client": {
      values:
        "accept-prefix-without-address add-default-route allow-reconfigure check-gateway comment copy-from custom-duid custom-iana-id custom-iapd-id default-route-distance default-route-tables dhcp-options disabled interface pool-name pool-prefix-length prefix-address-lists prefix-hint rapid-commit request script use-interface-duid use-peer-dns validate-server-duid",
    },
    "/ipv6/nd": {
      values:
        "advertise-dns advertise-mac-address comment copy-from disabled dns hop-limit interface managed-address-configuration mtu other-configuration pref64 ra-delay ra-interval ra-lifetime ra-preference reachable-time retransmit-interval",
    },
    "/ip/dhcp-server/alert": {
      values: "alert-timeout comment copy-from disabled interface on-alert valid-server",
    },
    "/routing/filter/rule": { values: "chain comment copy-from disabled place-before rule" },
    "/routing/rule": {
      values:
        "action chain comment copy-from disabled dst-address interface min-prefix place-before realm routing-mark src-address table vrf",
    },
    "/routing/ospf/interface-template": {
      values:
        "area auth auth-id auth-key comment copy-from cost dead-interval disabled hello-interval instance-id interfaces networks passive place-before prefix-list priority retransmit-interval transmit-delay type use-bfd",
    },
    "/routing/isis/interface-template": {
      values:
        "bcast.l1.csnp-interval bcast.l1.hello-interval bcast.l1.hello-interval-dr bcast.l1.hello-multiplier bcast.l1.metric bcast.l1.priority bcast.l1.psnp-interval bcast.l2.csnp-interval bcast.l2.hello-interval bcast.l2.hello-interval-dr bcast.l2.hello-multiplier bcast.l2.metric bcast.l2.priority bcast.l2.psnp-interval comment copy-from disabled instance interfaces levels passive place-before ptp ptp.hello-3way ptp.hello-interval ptp.hello-multiplier ptp.l1.csnp-interval ptp.l1.metric ptp.l1.psnp-interval ptp.l2.csnp-interval ptp.l2.metric ptp.l2.psnp-interval",
      aliases: { "ptp.hello-interval": "hello_interval" },
    },
    "/routing/bgp/connection": {
      values:
        "afi as cisco-vpls-nlri-len-fmt comment connect copy-from disabled hold-time input.accept-communities input.accept-ext-communities input.accept-large-communities input.accept-nlri input.add-path input.affinity input.allow-as input.attr-error-handling input.filter input.filter-communities input.filter-ext-communities input.filter-large-communities input.filter-nlri input.filter-unknown input.limit-process-routes-ipv4 input.limit-process-routes-ipv6 instance keepalive-time listen local.address local.port local.role local.ttl multihop name nexthop-choice output.add-path output.affinity output.as-override output.default-originate output.default-prepend output.filter-chain output.filter-select output.keep-sent-attributes output.network output.network-blackhole output.no-client-to-client-reflection output.no-early-cut output.redistribute output.remove-private-as remote.address remote.allowed-as remote.as remote.port remote.ttl routing-table save-to tcp-md5-key templates use-bfd vrf",
      aliases: { afi: "address_families", "output.filter-chain": "output_filter" },
    },
    "/routing/bgp/template": {
      values:
        "afi as cisco-vpls-nlri-len-fmt comment copy-from disabled hold-time input.accept-communities input.accept-ext-communities input.accept-large-communities input.accept-nlri input.add-path input.affinity input.allow-as input.attr-error-handling input.filter input.filter-communities input.filter-ext-communities input.filter-large-communities input.filter-nlri input.filter-unknown input.limit-process-routes-ipv4 input.limit-process-routes-ipv6 keepalive-time multihop name nexthop-choice output.add-path output.affinity output.as-override output.default-originate output.default-prepend output.filter-chain output.filter-select output.keep-sent-attributes output.network output.network-blackhole output.no-client-to-client-reflection output.no-early-cut output.redistribute output.remove-private-as routing-table save-to templates use-bfd vrf",
      aliases: { afi: "address_families", "output.filter-chain": "output_filter" },
    },
    "/routing/fantasy": {
      values: `${dedicatedEditFields["/routing/fantasy"]!.values} copy-from disabled`,
      fixed: { action: "add" },
      requiredInputs: ["name", "dst_address", "gateway", "count"],
    },
    "/user-manager/profile": {
      values:
        "comment copy-from name name-for-users override-shared-users price starts-when validity",
    },
    "/user-manager/limitation": {
      values:
        "comment copy-from download-limit name rate-limit-burst-rx rate-limit-burst-threshold-rx rate-limit-burst-threshold-tx rate-limit-burst-time-rx rate-limit-burst-time-tx rate-limit-burst-tx rate-limit-min-rx rate-limit-min-tx rate-limit-priority rate-limit-rx rate-limit-tx reset-counters-interval reset-counters-start-time transfer-limit upload-limit uptime-limit",
    },
    "/user-manager/profile-limitation": {
      values: "comment copy-from from-time limitation profile till-time weekdays",
    },
    "/user-manager/router": {
      values: "address coa-port comment copy-from disabled name protocol shared-secret",
    },
    "/user-manager/user": {
      values:
        "attributes caller-id comment copy-from disabled group name otp-secret password shared-users",
    },
    "/user-manager/session": {
      values: "copy-from",
      requiredInputs: [
        "copy_from",
        "expected_user",
        "expected_acct_session_id",
        "confirm_duplicate_accounting",
      ],
    },
    "/user-manager/user-profile": { values: "copy-from profile user" },
    "/system/logging": { values: "action comment copy-from disabled prefix regex topics" },
    "/system/logging/action": {
      values:
        "add-topics-string cef-event-delimiter check-certificate comment copy-from disk-file-count disk-file-name disk-lines-per-file disk-stop-on-full email-cc email-start-tls email-to memory-lines memory-stop-on-full name remember remote remote-log-format remote-port remote-protocol script src-address syslog-facility syslog-severity syslog-time-format target vrf",
    },
    "/ip/pool": { values: "comment copy-from name next-pool ranges" },
    "/ipv6/pool": { values: "address-lists comment copy-from from-pool name prefix prefix-length" },
    "/ipv6/nd/prefix": {
      values:
        "6to4-interface autonomous comment copy-from dhcp6-pd-preferred disabled interface on-link preferred-lifetime prefix valid-lifetime",
      aliases: { "6to4-interface": "six_to_four_interface" },
    },
    "/routing/table": { values: "comment copy-from disabled fib name" },
    "/routing/id": {
      values: "comment copy-from disabled id name select-dynamic-id select-from-vrf",
    },
    "/container/envs": { values: "comment copy-from disabled key list value" },
    "/container/mounts": { values: "comment copy-from disabled dst list mode src" },
    "/disk": {
      values:
        "comment compress copy-from crypted-backend disabled encryption-key file-offset file-path file-size iscsi-address iscsi-export iscsi-iqn iscsi-port iscsi-server-iqn iscsi-server-port media-interface media-sharing mount-filesystem mount-point-template mount-read-only nfs-address nfs-share nfs-sharing nvme-tcp-address nvme-tcp-export nvme-tcp-host-name nvme-tcp-nqn nvme-tcp-password nvme-tcp-port nvme-tcp-server-allow-host-name nvme-tcp-server-nqn nvme-tcp-server-password nvme-tcp-server-port parent partition-number partition-offset partition-size raid-chunk-size raid-device-count raid-master raid-max-component-size raid-member-failed raid-role raid-type ramdisk-size slot smb-address smb-encryption smb-password smb-server-encryption smb-server-password smb-server-user smb-share smb-sharing smb-user sshfs-address sshfs-password sshfs-path sshfs-port sshfs-user swap tmpfs-max-size type",
    },
    "/interface/bridge/port": {
      values:
        "auto-isolate bpdu-guard bridge broadcast-flood comment copy-from disabled edge fast-leave frame-types horizon hw ingress-filtering interface internal-path-cost learn multicast-router mvrp-applicant-state mvrp-registrar-state path-cost place-before point-to-point priority pvid restricted-role restricted-tcn tag-stacking trusted trusted-arp trusted-dhcpv6 trusted-ipsg trusted-ra unknown-multicast-flood unknown-unicast-flood",
    },
    "/ppp/profile": {
      values:
        "address-list bridge bridge-horizon bridge-learning bridge-path-cost bridge-port-priority bridge-port-trusted bridge-port-vid change-tcp-mss comment copy-from dhcpv6-lease-time dhcpv6-pd-pool dhcpv6-use-radius dns-server idle-timeout incoming-filter insert-queue-before interface-list local-address name on-down on-up only-one outgoing-filter parent-queue queue-type rate-limit remote-address remote-ipv6-prefix-pool remote-ipv6-prefix-reuse session-timeout use-compression use-encryption use-ipv6 use-mpls use-upnp wins-server",
    },
    "/ppp/secret": {
      values:
        "caller-id comment copy-from disabled ipv6-routes limit-bytes-in limit-bytes-out local-address name password profile remote-address remote-ipv6-prefix routes service",
    },
    "/interface/pppoe-client": {
      values:
        "ac-name add-default-route allow comment copy-from default-route-distance dial-on-demand disabled host-uniq interface keepalive-timeout max-mru max-mtu mrru name password profile service-name use-peer-dns user",
    },
    "/interface/pppoe-server/server": {
      values:
        "accept-empty-service accept-untagged authentication comment copy-from default-profile disabled interface keepalive-timeout max-mru max-mtu max-sessions mrru one-session-per-host pado-delay pppoe-over-vlan-range service-name",
    },
    "/ip/hotspot/user": {
      values:
        "address comment copy-from disabled email limit-bytes-in limit-bytes-out limit-bytes-total limit-uptime mac-address name otp-secret password profile routes server",
    },
    "/ip/ipsec/profile": {
      values:
        "copy-from dh-group dpd-interval dpd-maximum-failures enc-algorithm hash-algorithm lifebytes lifetime name nat-traversal ppk prf-algorithm proposal-check",
    },
    "/ip/ipsec/proposal": {
      values: "auth-algorithms comment copy-from disabled enc-algorithms lifetime name pfs-group",
    },
    "/ip/ipsec/peer": {
      values:
        "address comment copy-from disabled exchange-mode local-address name passive port ppk-secret profile send-initial-contact",
    },
    "/ip/ipsec/identity": {
      values:
        "auth-method certificate comment copy-from disabled eap-methods generate-policy key match-by mode-config my-id notrack-chain password peer policy-template-group remote-certificate remote-id remote-key secret username",
    },
    "/ip/ipsec/policy": {
      values:
        "action comment copy-from disabled dst-address dst-port group ipsec-protocols level peer place-before proposal protocol sa-dst-address sa-src-address src-address src-port template tunnel",
    },
    "/interface/wireguard": {
      values: "comment copy-from disabled listen-port mtu name private-key vrf",
    },
    "/interface/wireguard/peers": {
      values:
        "allowed-address client-address client-allowed-address client-dns client-endpoint client-keepalive client-listen-port client-mtu comment copy-from disabled endpoint-address endpoint-port interface name persistent-keepalive place-before preshared-key private-key public-key responder",
    },
    "/iot/mqtt/brokers": {
      values:
        "address auto-connect certificate client-id copy-from keep-alive name parallel-scripts-limit password port ssl username will-message will-qos will-retain will-topic",
    },
    "/interface/ovpn-client": {
      values:
        "add-default-route auth certificate cipher comment connect-to copy-from disabled disconnect-notify mac-address max-mtu mode name password port profile protocol route-nopull tls-version use-peer-dns user verify-server-certificate",
    },
    "/interface/ovpn-server/server": {
      values:
        "auth certificate cipher comment copy-from default-profile disabled enable-tun-ipv6 ipv6-prefix-len keepalive-timeout mac-address max-mtu mode name netmask port protocol push-routes push-routes-ipv6 redirect-gateway reneg-sec require-client-certificate tls-version tun-server-ipv6 user-auth-method vrf",
    },
    "/interface/pptp-client": {
      values:
        "add-default-route allow comment connect-to copy-from default-route-distance dial-on-demand disabled keepalive-timeout max-mru max-mtu mrru name password profile use-peer-dns user",
    },
    "/interface/sstp-client": {
      values:
        "add-default-route add-sni authentication certificate ciphers comment connect-to copy-from default-route-distance dial-on-demand disabled http-proxy keepalive-timeout max-mru max-mtu mrru name password pfs port profile proxy-port tls-version user verify-server-address-from-certificate verify-server-certificate",
    },
    "/interface/l2tp-client": {
      values:
        "add-default-route allow allow-fast-path comment connect-to copy-from default-route-distance dial-on-demand disabled ipsec-secret keepalive-timeout l2tp-proto-version l2tpv3-circuit-id l2tpv3-cookie-length l2tpv3-digest-hash max-mru max-mtu mrru name password profile random-source-port src-address use-ipsec use-peer-dns user",
    },
    "/interface/dot1x/client": {
      values:
        "anon-identity certificate check-certificate comment copy-from disabled eap-methods identity interface password",
      aliases: { "anon-identity": "anonymous_identity" },
    },
    "/interface/dot1x/server": {
      values:
        "accounting auth-timeout auth-types comment copy-from disabled guest-vlan-id interface interim-update mac-auth-mode radius-mac-format reauth-period reauth-timeout reject-vlan-id retrans-timeout server-fail-vlan-id",
    },
    "/interface/ethernet/switch/host": {
      values:
        "copy-from copy-to-cpu drop mac-address mirror ports redirect-to-cpu share-vlan-learned switch vlan-id",
    },
    "/interface/ethernet/switch/rule": {
      values:
        "comment copy-from copy-to-cpu cpu-high-priority disabled dscp dst-address dst-address6 dst-mac-address dst-port flow-label keep-qos-fields mac-protocol mirror new-dst-ports new-qos-profile new-vlan-id new-vlan-priority new-vrf place-before ports protocol rate redirect-to-cpu src-address src-address6 src-mac-address src-port switch traffic-class vlan-header vlan-id vlan-priority",
    },
    "/ip/dns/static": {
      values:
        "address address-list cname comment copy-from disabled forward-to match-subdomain mx-exchange mx-preference name ns place-before regexp srv-port srv-priority srv-target srv-weight text ttl type",
    },
    "/ip/route": {
      values:
        "blackhole check-gateway comment copy-from disabled distance dst-address gateway pref-src routing-table scope suppress-hw-offload target-scope vrf-interface",
    },
    "/zerotier/controller": {
      values:
        "broadcast comment copy-from disabled instance ip-range ip6-6plane ip6-range ip6-rfc4193 mtu multicast-limit name network private routes",
    },
    "/zerotier/controller/member": {
      values: "bridge comment copy-from disabled ip-address name network zt-address",
    },
    "/zerotier/interface": {
      values:
        "allow-default allow-global allow-managed arp-timeout comment copy-from disable-running-check disabled instance name network",
    },
    "/zerotier/peer/hint": { values: "addresses comment copy-from disabled identity instance" },
    "/certificate/crl": { values: "copy-from url" },
    "/ip/dns/adlist": { values: "comment copy-from file url" },
    "/ip/smb/shares": {
      values:
        "comment copy-from directory disabled invalid-users name read-only require-encryption valid-users",
    },
    "/ip/tftp": {
      values:
        "allow allow-overwrite allow-rollover comment copy-from disabled ip-addresses place-before read-only reading-window-size real-filename req-filename",
    },
    "/ip/traffic-flow/target": {
      values:
        "copy-from disabled dst-address port src-address v9-template-refresh v9-template-timeout version",
    },
    "/ip/vrf": {
      values: "comment copy-from disabled interfaces name place-before",
    },
    "/ipv6/route": {
      values:
        "blackhole check-gateway comment copy-from disabled distance dst-address gateway pref-src routing-table scope suppress-hw-offload target-scope vrf-interface",
    },
    "/mpls/interface": {
      values: "comment copy-from disabled input interface mpls-mtu place-before",
    },
    "/tool/romon/port": { values: "comment copy-from cost disabled forbid interface secrets" },
    "/ip/ssh/known-hosts": { values: "comment copy-from host key", aliases: { key: "public_key" } },
    "/radius": {
      values:
        "accounting-backup accounting-port address authentication-port called-id certificate comment copy-from disabled domain place-before protocol radsec-timeout realm require-message-auth secret service src-address timeout",
    },
    "/routing/bfd/configuration": {
      values:
        "address-list addresses comment copy-from disabled forbid-bfd interfaces keyring min-rx min-tx multiplier place-before vrf",
    },
    "/routing/filter/num-list": {
      values: "comment copy-from disabled list place-before range",
    },
    "/routing/pimsm/interface-template": {
      values:
        "copy-from disabled hello-delay hello-period instance interfaces join-prune-period join-tracking-support override-interval place-before priority propagation-delay source-addresses",
    },
    "/system/ups": {
      values:
        "alarm-setting check-capabilities comment copy-from disabled min-runtime name offline-time port",
    },
  };

// Copy selectors must never leak into edit or reset fields shared with add.
function copyable(fields: FieldList): FieldList {
  return { ...fields, values: `${fields.values} copy-from` };
}

const sharedCredentials = {
  "/system/keymat-provider": { "hkdf-secret": "hkdf_secret" },
  "/ip/socksify": { "socks5-password": "socks5_password" },
  "/routing/ospf/interface": { "auth-key": "ospf_auth_key" },
  "/interface/ppp-client": { password: "ppp_password", pin: "sim_pin" },
  "/interface/l2tp-ether": { "ipsec-secret": "ipsec_secret" },
  "/caps-man/access-list": { "private-passphrase": "wifi_passphrase" },
  "/caps-man/interface": { "security.passphrase": "wifi_passphrase" },
  "/cmr/wifi": stationCredentials,
  "/interface/wifi/configuration": stationCredentials,
  "/interface/wifi/network": stationCredentials,
  "/certificate/scep-server/ra": { "challenge-password": "scep_challenge_password" },
  "/iot/lora/servers": { key: "lora_auth_key" },
};
// Keep secrets outside properties and edit. Profiles without a disabled flag
// need an explicit eligibility check instead of the default disabled=yes.
export const stagedCredentials = new Map<
  string,
  {
    field: string;
    kind?: keyof typeof provisionMenus;
    input?: "wifi_passphrase";
    guard?: string;
    profile?: { check: string; requirement: string };
  }
>([
  ...(["smb", "socks", "rip", "wifi"] as const).map((kind) => {
    const [menu, field] = provisionMenus[kind];
    return [
      String(menu),
      { kind, field, guard: kind === "smb" ? "and !default" : undefined },
    ] as const;
  }),
  [
    "/interface/wireless/security-profiles",
    {
      field: "wpa2-pre-shared-key",
      input: "wifi_passphrase",
      kind: "wifi",
      profile: {
        check: "and authentication-types=wpa2-psk and mode=dynamic-keys and !default",
        requirement: "a non-default dynamic-keys WPA2-PSK wireless security profile",
      },
    },
  ],
  [
    "/caps-man/security",
    {
      field: "passphrase",
      input: "wifi_passphrase",
      kind: "wifi",
      profile: {
        check: "and authentication-types=wpa2-psk",
        requirement: "a WPA2-PSK CAPsMAN security profile",
      },
    },
  ],
  [
    "/caps-man/configuration",
    {
      field: "security.passphrase",
      input: "wifi_passphrase",
      kind: "wifi",
      profile: {
        check: "and security.authentication-types=wpa2-psk",
        requirement: "a CAPsMAN configuration with explicit WPA2-PSK",
      },
    },
  ],
  [
    "/iot/mqtt/brokers",
    {
      field: "password",
      profile: {
        check: 'and connected=no and auto-connect=no and ssl=yes and username~"."',
        requirement: "a disconnected TLS broker with a username and auto-connect=no",
      },
    },
  ],
  [
    "/interface/lte/apn",
    {
      field: "password",
      profile: {
        check: 'and !default and (authentication=chap or authentication=pap) and user~"."',
        requirement: "a non-default APN with a username and PAP or CHAP authentication",
      },
    },
  ],
  [
    "/ip/hotspot/profile",
    {
      field: "mac-auth-password",
      profile: {
        check:
          'and !default and mac-auth-mode=mac-as-username and login-by~"(^|[,;])mac([,;]|\\$)"',
        requirement:
          "a non-default HotSpot profile with login-by including mac and mac-auth-mode=mac-as-username",
      },
    },
  ],
  [
    "/system/ntp/key",
    {
      field: "key-val",
      profile: {
        check: "and key-id>=1 and key-id<=65535",
        requirement: "an NTP key with ID 1 to 65535",
      },
    },
  ],
  [
    "/ppp/l2tp-secret",
    {
      field: "secret",
      profile: { check: 'and address~"."', requirement: "an L2TP secret with an address" },
    },
  ],
  [
    "/system/package/local-update/update-package-source",
    {
      field: "password",
      profile: {
        check: 'and address~"." and user~"."',
        requirement: "a package source with an address and username",
      },
    },
  ],
  ["/user-manager/router", { field: "shared-secret" }],
  ["/tool/romon/port", { field: "secrets", guard: "and !default and !dynamic" }],
  ["/routing/rip/interface-template", { field: "password", guard: "and !key-chain" }],
]);
export const ponCredentials = {
  loid: "pon_loid",
  "loid-password": "pon_loid_password",
  "ploam-password": "pon_ploam_password",
  "registration-id": "pon_registration_id",
  "serial-number": "pon_serial_number",
} as const;
const editableResetCredentials: Readonly<Record<string, Record<string, string>>> = {
  "/ip/dhcp-server/config": { "radius-password": "secret" },
  "/user-manager/advanced": {
    "web-private-password": "web_private_password",
    "paypal-password": "paypal_password",
    "paypal-signature": "paypal_signature",
  },
  "/system/package/local-update/mirror": { password: "secret" },
  "/cmr": { "local-id": "cmr_identity_secret" },
  "/cmr/client": { "local-id": "cmr_identity_secret" },
  "/snmp": { "trap-community": "trap_community_id" },
  "/interface/wifi/configuration": stationCredentials,
  "/interface/wifi/network": stationCredentials,
  "/interface/wifi/security": {
    passphrase: "wifi_passphrase",
    "eap-password": "wifi_eap_password",
  },
};
export const resetCredentials: Readonly<Record<string, Record<string, string>>> = {
  "/system/keymat-provider": sharedCredentials["/system/keymat-provider"],
  "/disk": {
    "encryption-key": "encryption_key",
    "smb-password": "smb_password",
    "nvme-tcp-password": "nvme_tcp_password",
    "sshfs-password": "sshfs_password",
    "smb-server-password": "smb_server_password",
    "nvme-tcp-server-password": "nvme_tcp_server_password",
  },
  "/system/gps": { "init-string": "init_string" },
  "/tr069-client": {
    password: "secret",
    "connection-request-password": "connection_request_password",
  },
  "/system/script": { source: "script_source" },
  "/iot/bluetooth/peripheral-devices": { "mtik-key": "mtik_key" },
  "/interface/lte": { pin: "sim_pin", "modem-init": "modem_init" },
  "/interface/ethernet": ponCredentials,
  "/interface/ethernet/pon": ponCredentials,
  "/interface/wireless": {
    "nv2-preshared-key": "nv2_preshared_key",
    "nv2-sync-secret": "nv2_sync_secret",
  },
  [legacySecurity]: {
    "wpa2-pre-shared-key": "wifi_passphrase",
    "mschapv2-password": "mschapv2_password",
    "management-protection-key": "management_protection_key",
  },
  "/user": { password: "secret" },
  "/iot/lora/servers": { key: "lora_auth_key" },
  "/certificate/scep-server/ra": { "challenge-password": "scep_challenge_password" },
  "/zerotier": { identity: "zerotier_identity_secret" },
  "/interface/wireguard": { "private-key": "wireguard_private_key" },
  "/interface/wireguard/peers": {
    "private-key": "wireguard_private_key",
    "preshared-key": "wireguard_preshared_key",
  },
  "/interface/macsec": { cak: "cak", ckn: "ckn" },
  "/interface/vrrp": { password: "secret" },
  "/radius": { secret: "secret" },
  "/interface/dot1x/client": { password: "secret" },
  "/interface/lte/apn": { password: "secret" },
  "/interface/ppp-client": { password: "ppp_password", pin: "sim_pin" },
  "/ppp/l2tp-secret": { secret: "secret" },
  "/interface/l2tp-ether": {
    "ipsec-secret": "ipsec_secret",
    "peer-cookie": "peer_cookie",
    "send-cookie": "send_cookie",
  },
  "/interface/l2tp-server/server": { "ipsec-secret": "ipsec_secret" },
  "/ppp/secret": { password: "ppp_password" },
  "/interface/pppoe-client": { password: "ppp_password" },
  "/interface/ovpn-client": { password: "ppp_password" },
  "/interface/sstp-client": { password: "ppp_password" },
  "/interface/pptp-client": { password: "ppp_password" },
  "/interface/l2tp-client": { password: "ppp_password", "ipsec-secret": "ipsec_secret" },
  "/ip/ipsec/peer": { "ppk-secret": "ppk_secret" },
  "/ip/ipsec/identity": { secret: "ipsec_secret", password: "ipsec_password" },
  "/interface/gre": { "ipsec-secret": "ipsec_secret" },
  "/interface/ipip": { "ipsec-secret": "ipsec_secret" },
  "/interface/eoip": { "ipsec-secret": "ipsec_secret" },

  "/file/sync": { password: "sync_password" },
  "/tool/e-mail": { password: "secret" },
  "/tool/romon": { secrets: "secret" },
  "/tool/romon/port": { secrets: "secret" },
  "/tool/sms": { secret: "secret", "sim-pin": "sim_pin" },
  "/system/ntp/key": { "key-val": "secret" },
  "/system/package/local-update/update-package-source": { password: "secret" },
  "/snmp/community": {
    name: "secret",
    "authentication-password": "authentication_password",
    "encryption-password": "encryption_password",
  },
  "/iot/mqtt/brokers": { password: "secret", "will-message": "will_message" },
  "/ip/socks/users": { password: "secret" },
  "/ip/socksify": { "socks5-user": "socks5_user", "socks5-password": "socks5_password" },
  "/ip/smb/users": { password: "secret" },
  "/ip/hotspot/profile": { "mac-auth-password": "secret" },
  "/ip/hotspot/user": { password: "secret", "otp-secret": "hotspot_otp_secret" },
  "/container/envs": { value: "env_secret" },
  "/container": {
    env: "env_secret",
    cmd: "cmd_secret",
    entrypoint: "entrypoint_secret",
    shell: "shell_secret",
    "healthcheck-cmd": "healthcheck_secret",
    mount: "mount_secret",
  },
  "/user-manager/router": { "shared-secret": "secret" },
  "/user-manager/user": { password: "secret", "otp-secret": "otp_secret" },
  "/container/config": { password: "secret" },
  "/cmr/wifi": stationCredentials,
  ...editableResetCredentials,
  "/interface/wifi/access-list": { passphrase: "wifi_passphrase" },
  "/interface/wifi/security/multi-passphrase": { passphrase: "wifi_passphrase" },
  "/caps-man/access-list": sharedCredentials["/caps-man/access-list"]!,
  "/interface/wireless/access-list": {
    "private-pre-shared-key": "wifi_passphrase",
    "management-protection-key": "management_protection_key",
    "private-key": "wireless_private_key",
  },
  "/interface/wifi": stationCredentials,
  "/caps-man/configuration": { "security.passphrase": "wifi_passphrase" },
  "/caps-man/security": { passphrase: "wifi_passphrase" },
  "/caps-man/interface": { "security.passphrase": "wifi_passphrase" },
  "/caps-man/actual-interface-configuration": { "security.passphrase": "wifi_passphrase" },
  "/routing/bgp/connection": { "tcp-md5-key": "tcp_md5_key" },
  "/mpls/ldp": { "tcp-md5-key": "tcp_md5_key" },
  "/mpls/ldp/neighbor": { "tcp-md5-key": "tcp_md5_key" },
  "/routing/rip/interface-template": { password: "secret" },
  "/routing/rip/keys": { key: "secret" },
  "/routing/ospf/interface": sharedCredentials["/routing/ospf/interface"],
  "/routing/ospf/interface-template": { "auth-key": "ospf_auth_key" },
};
export const editableCredentials: Readonly<Record<string, Record<string, string>>> = {
  ...sharedCredentials,
  "/iot/bluetooth/peripheral-devices": { "mtik-key": "mtik_key" },
  "/interface/ethernet": ponCredentials,
  "/interface/ethernet/pon": ponCredentials,
  "/snmp/community": {
    "authentication-password": "authentication_password",
    "encryption-password": "encryption_password",
  },
  ...editableResetCredentials,
  "/interface/wireless/access-list": {
    "private-pre-shared-key": "wifi_passphrase",
    "management-protection-key": "management_protection_key",
  },
  "/interface/l2tp-client": { password: "ppp_password", "ipsec-secret": "ipsec_secret" },
  "/interface/sstp-client": { password: "ppp_password" },
  "/interface/pptp-client": { password: "ppp_password" },
  "/caps-man/actual-interface-configuration": { "security.passphrase": "wifi_passphrase" },
  "/routing/ospf/interface-template": { "auth-key": "ospf_auth_key" },

  "/file/sync": { password: "sync_password" },
  "/interface/wifi/access-list": { passphrase: "wifi_passphrase" },
  ...Object.fromEntries(
    Array.from(stagedCredentials, ([menu, { field, input }]) => [
      menu,
      {
        [field]: input ?? "secret",
        ...(menu === "/interface/wireless/security-profiles"
          ? {
              "management-protection-key": "management_protection_key",
              "mschapv2-password": "mschapv2_password",
            }
          : {}),
      },
    ]),
  ),
};
export const creationCredentials: Readonly<Record<string, Record<string, string>>> = {
  "/caps-man/security": { passphrase: "wifi_passphrase" },
  "/caps-man/configuration": { "security.passphrase": "wifi_passphrase" },
  "/zerotier": { identity: "zerotier_identity_secret" },
  "/ip/hotspot/profile": { "mac-auth-password": "mac_auth_password" },
  "/interface/lte": { pin: "sim_pin" },
  ...sharedCredentials,
};

export const rowAddFields: FieldMap = {
  "/zerotier": {
    values: "backup-priorities comment copy-from interfaces name port route-distance",
    switches: "disabled",
  },
  "/interface/ethernet/switch/acl/policer": {
    values:
      "meter-len meter-unit name new-dei-for-red new-dei-for-yellow new-dscp-for-red new-dscp-for-yellow new-pcp-for-red new-pcp-for-yellow red-action red-burst red-rate yellow-action yellow-burst yellow-rate",
    switches: "bucket-coupling color-awareness",
  },
  "/interface/ethernet/switch/egress-vlan-tag": { values: "tagged-ports vlan-id" },
  "/interface/ethernet/switch/ingress-port-policer": {
    values:
      "burst meter-len meter-unit new-dei-for-yellow new-dscp-for-yellow new-pcp-for-yellow packet-types port rate yellow-action",
  },
  "/interface/ethernet/switch/ingress-vlan-translation": {
    values:
      "customer-dei customer-pcp customer-vid customer-vlan-format new-customer-vid new-service-vid ports protocol service-dei service-pcp service-vid service-vlan-format swap-vids",
    switches: "pcp-propagation sa-learning",
  },
  "/interface/ethernet/switch/mac-based-vlan": {
    values: "new-customer-vid new-service-vid src-mac-address",
  },
  "/interface/ethernet/switch/protocol-based-vlan": {
    values:
      "frame-type new-customer-vid new-service-vid ports protocol qos-group set-customer-vid-for set-qos-for set-service-vid-for",
  },
  "/interface/ethernet/switch/qos-group": { values: "dei drop-precedence dscp name pcp priority" },
  "/interface/ethernet/switch/qos/priority-flow-control": {
    values: "name pause-threshold resume-threshold traffic-class",
    switches: "rx tx",
  },
  "/interface/ethernet/switch/qos/profile": {
    values: "dscp name pcp traffic-class",
    switches: "automap",
  },
  "/interface/ethernet/switch/shaper": { values: "burst meter-unit port rate target" },
  "/interface/ethernet/switch/trunk": { values: "member-ports name" },
  "/interface/ethernet/switch/unicast-fdb": {
    values: "action isolation-profile mac-address port qos-group vlan-id",
    switches: "mirror svl",
  },
  "/cmr/alert": copyable(rowSetFields["/cmr/alert"]!),
  "/cmr/device": copyable(rowSetFields["/cmr/device"]!),
  "/cmr/layout": copyable(rowSetFields["/cmr/layout"]!),
  "/cmr/layout/node": copyable(rowSetFields["/cmr/layout/node"]!),
  "/cmr/layout/link": copyable(rowSetFields["/cmr/layout/link"]!),
  "/cmr/upgrade": {
    ...rowSetFields["/cmr/upgrade"]!,
    values: `${rowSetFields["/cmr/upgrade"]!.values} copy-from place-before`,
  },
  "/cmr/vlan": copyable(rowSetFields["/cmr/vlan"]!),
  "/cmr/wifi": copyable(rowSetFields["/cmr/wifi"]!),
  "/cmr/wifi/radio": copyable(rowSetFields["/cmr/wifi/radio"]!),
  "/routing/gmp": copyable(rowSetFields["/routing/gmp"]!),
  "/routing/igmp-proxy/mfc": {
    values: "downstream-interfaces group source upstream-interface copy-from",
    switches: "disabled",
  },
  "/ip/hotspot": copyable(rowSetFields["/ip/hotspot"]!),
  "/ip/hotspot/profile": copyable(rowSetFields["/ip/hotspot/profile"]!),
  "/ip/hotspot/walled-garden": {
    ...rowSetFields["/ip/hotspot/walled-garden"]!,
    values: `${rowSetFields["/ip/hotspot/walled-garden"]!.values} place-before copy-from`,
  },
  "/ip/media": copyable(rowSetFields["/ip/media"]!),
  "/interface/lte": {
    values:
      "apn-profile apn-profiles band comment copy-from master modem-init mtu name network-mode nr-band operator sms-protocol",
    switches: "allow-roaming disabled sms-read",
  },
  "/ip/proxy/access": {
    values:
      "action action-data comment dst-address dst-host dst-port local-port method path src-address copy-from place-before",
    switches: "disabled",
  },
  "/interface/macsec/profile": copyable(rowSetFields["/interface/macsec/profile"]!),
  "/system/keymat-provider": copyable(rowSetFields["/system/keymat-provider"]!),
  "/user-manager/payment": {
    values: "currency method price profile user user-message",
  },
  "/iot/modbus/security-rules": copyable(rowSetFields["/iot/modbus/security-rules"]!),
  "/caps-man/access-list": {
    values:
      "action allow-signal-out-of-range ap-tx-limit client-tx-limit comment interface mac-address mac-address-mask signal-range ssid-regexp time vlan-id vlan-mode place-before copy-from",
    switches: "client-to-client-forwarding disabled radius-accounting",
  },
  "/caps-man/channel": {
    values:
      "band comment control-channel-width extension-channel frequency name reselect-interval secondary-frequency tx-power copy-from",
    switches: "save-selected skip-dfs-channels",
  },
  "/caps-man/configuration": {
    values:
      "channel channel.band channel.control-channel-width channel.extension-channel channel.frequency channel.reselect-interval channel.secondary-frequency channel.tx-power comment country datapath datapath.arp datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.interface-list datapath.l2mtu datapath.mtu datapath.openflow-switch datapath.vlan-id datapath.vlan-mode disconnect-timeout distance frame-lifetime guard-interval hw-protection-mode hw-protection-threshold hw-retries installation keepalive-frames load-balancing-group max-sta-count mode multicast-helper name rates rates.basic rates.ht-basic-mcs rates.ht-supported-mcs rates.supported rates.vht-basic-mcs rates.vht-supported-mcs rx-chains security security.authentication-types security.eap-methods security.encryption security.group-encryption security.group-key-update security.tls-certificate security.tls-mode ssid tx-chains copy-from",
    switches:
      "channel.save-selected channel.skip-dfs-channels datapath.client-to-client-forwarding datapath.local-forwarding hide-ssid security.disable-pmkid security.eap-radius-accounting",
  },
  "/caps-man/datapath": {
    values:
      "arp bridge bridge-cost bridge-horizon comment interface-list l2mtu mtu name openflow-switch vlan-id vlan-mode copy-from",
    switches: "client-to-client-forwarding local-forwarding",
  },
  "/caps-man/interface": {
    values:
      "arp arp-timeout channel channel.band channel.control-channel-width channel.extension-channel channel.frequency channel.reselect-interval channel.secondary-frequency channel.tx-power comment configuration configuration.country configuration.disconnect-timeout configuration.distance configuration.frame-lifetime configuration.guard-interval configuration.hw-protection-mode configuration.hw-protection-threshold configuration.hw-retries configuration.installation configuration.keepalive-frames configuration.load-balancing-group configuration.max-sta-count configuration.mode configuration.multicast-helper configuration.rx-chains configuration.ssid configuration.tx-chains datapath datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.interface-list datapath.openflow-switch datapath.vlan-id datapath.vlan-mode l2mtu mac-address master-interface mtu name radio-mac radio-name rates rates.basic rates.ht-basic-mcs rates.ht-supported-mcs rates.supported rates.vht-basic-mcs rates.vht-supported-mcs security security.authentication-types security.eap-methods security.encryption security.group-encryption security.group-key-update security.tls-certificate security.tls-mode copy-from",
    switches:
      "channel.save-selected channel.skip-dfs-channels configuration.hide-ssid datapath.client-to-client-forwarding datapath.local-forwarding disable-running-check disabled security.disable-pmkid security.eap-radius-accounting",
  },
  "/caps-man/manager/interface": {
    values: "comment interface copy-from",
    switches: "disabled forbid",
  },
  "/caps-man/provisioning": {
    values:
      "action comment common-name-regexp hw-supported-modes identity-regexp ip-address-ranges master-configuration name-format name-prefix radio-mac slave-configurations place-before copy-from",
    switches: "disabled",
  },
  "/caps-man/rates": {
    values:
      "basic comment ht-basic-mcs ht-supported-mcs name supported vht-basic-mcs vht-supported-mcs copy-from",
  },
  "/caps-man/security": {
    values:
      "authentication-types comment eap-methods encryption group-encryption group-key-update name tls-certificate tls-mode copy-from",
    switches: "disable-pmkid eap-radius-accounting",
  },
  "/certificate/scep-server": copyable(rowSetFields["/certificate/scep-server"]!),
  "/certificate/scep-server/ra": copyable(rowSetFields["/certificate/scep-server/ra"]!),
  "/disk/btrfs/subvolume": copyable(rowSetFields["/disk/btrfs/subvolume"]!),
  "/disk/btrfs/transfer": {
    values:
      "copy-from file fs send-parent send-subvolumes ssh-address ssh-port ssh-receive-mount ssh-user type",
  },
  "/dude/agent": copyable(rowSetFields["/dude/agent"]!),
  "/dude/device": copyable(rowSetFields["/dude/device"]!),
  "/dude/device-type": copyable(rowSetFields["/dude/device-type"]!),
  "/dude/notification": copyable(rowSetFields["/dude/notification"]!),
  "/dude/probe": copyable(rowSetFields["/dude/probe"]!),
  "/dude/ros/address": copyable(rowSetFields["/dude/ros/address"]!),
  "/dude/ros/arp": copyable(rowSetFields["/dude/ros/arp"]!),
  "/dude/ros/lease": {
    values:
      "address address-lists client-id comment copy-from device dhcp-option dhcp-option-set insert-queue-before lease-time mac-address rate-limit server",
    switches: "always-broadcast block-access disabled use-src-mac",
  },
  "/dude/ros/queue": {
    values:
      "bucket-size burst-limit burst-threshold burst-time comment copy-from device dst limit-at max-limit name packet-marks parent priority queue target time total-bucket-size total-burst-limit total-burst-threshold total-burst-time total-limit-at total-max-limit total-priority total-queue",
    switches: "disabled",
  },
  "/dude/ros/route": {
    values:
      "bgp-as-path bgp-communities bgp-local-pref bgp-med bgp-origin bgp-prepend check-gateway comment copy-from device distance dst-address gateway pref-src route-tag routing-mark scope target-scope type vrf-interface",
    switches: "bgp-atomic-aggregate disabled",
  },
  "/dude/service": copyable(rowSetFields["/dude/service"]!),
  "/interface/bridge/host": {
    values: "bridge comment interface mac-address vid copy-from",
    switches: "disabled",
  },
  "/interface/bridge/mdb": {
    values: "bridge comment group interface vid copy-from",
    switches: "disabled",
  },
  "/interface/bridge/msti": {
    values: "bridge comment identifier priority vlan-mapping copy-from",
    switches: "disabled",
  },
  "/interface/bridge/port/mst-override": {
    values: "comment identifier interface internal-path-cost priority copy-from",
    switches: "disabled",
  },
  "/interface/l2tp-ether": {
    values:
      "circuit-id comment connect-to cookie-length digest-hash l2tp-proto-version local-address local-session-id local-tunnel-id mac-address mtu name peer-cookie remote-session-id remote-tunnel-id send-cookie copy-from",
    switches: "allow-fast-path disabled unmanaged-mode use-ipsec use-l2-specific-sublayer",
  },
  "/interface/l2tp-server": {
    values: "comment name user copy-from",
    switches: "disabled",
  },
  "/interface/list": {
    values: "comment exclude include name copy-from",
  },
  "/interface/list/member": {
    values: "comment interface list copy-from",
    switches: "disabled",
  },
  "/interface/macsec": copyable(rowSetFields["/interface/macsec"]!),
  "/interface/mesh": {
    values:
      "admin-mac arp arp-timeout comment hwmp-default-hoplimit hwmp-prep-lifetime hwmp-preq-retries hwmp-preq-waiting-time hwmp-rann-interval hwmp-rann-lifetime hwmp-rann-propagation-delay mtu name copy-from",
    switches:
      "auto-mac disabled hwmp-preq-destination-only hwmp-preq-reply-and-forward mesh-portal reoptimize-paths",
  },
  "/interface/mesh/port": {
    values: "comment hello-interval interface mesh path-cost port-type copy-from",
    switches: "disabled",
  },
  "/interface/ovpn-server": {
    values: "comment name user copy-from",
    switches: "disabled",
  },
  "/interface/ppp-client": {
    values:
      "allow apn comment data-channel default-route-distance info-channel keepalive-timeout max-mru max-mtu modem-init mrru name network-mode phone port profile remote-address user dial-command copy-from",
    switches: "add-default-route dial-on-demand disabled null-modem use-peer-dns",
  },
  "/interface/ppp-server": {
    values:
      "authentication comment data-channel max-mru max-mtu modem-init mrru name port profile ring-count copy-from",
    switches: "disabled null-modem",
  },
  "/interface/pppoe-server": {
    values: "comment name service user copy-from",
    switches: "disabled",
  },
  "/interface/pptp-server": {
    values: "comment name user copy-from",
    switches: "disabled",
  },
  "/interface/sstp-server": {
    values: "comment name user copy-from",
    switches: "disabled",
  },
  "/interface/vpls": {
    values:
      "arp arp-timeout bridge bridge-cost bridge-horizon bridge-pvid cisco-static-id comment mac-address mtu name peer pw-control-word pw-l2mtu pw-type vpls-id copy-from",
    switches: "disable-running-check disabled",
  },
  "/interface/vxlan/vteps": {
    values: "comment interface port remote-ip copy-from",
    switches: "disabled",
  },
  "/interface/wifi/aaa": {
    values:
      "called-format calling-format comment interim-update mac-caching name nas-identifier password-format username-format copy-from",
    switches: "disabled",
  },
  "/interface/wifi/channel": {
    values:
      "band comment frequency name reselect-interval reselect-time secondary-frequency skip-dfs-channels width copy-from",
    switches: "afc deprioritize-unii-3-4 disabled preamble-puncturing",
  },
  "/interface/wifi/configuration": {
    values: `aaa aaa.called-format aaa.calling-format aaa.interim-update aaa.mac-caching aaa.nas-identifier aaa.password-format aaa.username-format antenna-gain beacon-interval chains channel channel.band channel.frequency channel.reselect-interval channel.reselect-time channel.secondary-frequency channel.skip-dfs-channels channel.width comment country datapath datapath.batman-adv datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.interface-list datapath.openflow-switch datapath.traffic-processing datapath.vlan-id distance dtim-period hw-protection-mode installation interworking interworking.3gpp-info interworking.3gpp-info-raw interworking.authentication-types interworking.connection-capabilities interworking.domain-names interworking.hessid interworking.ipv4-availability interworking.ipv6-availability interworking.network-type interworking.operational-classes interworking.operator-names interworking.realms interworking.realms-raw interworking.roaming-ois interworking.venue interworking.venue-names interworking.wan-downlink interworking.wan-downlink-load interworking.wan-measurement-duration interworking.wan-status interworking.wan-uplink interworking.wan-uplink-load manager max-clients mode multicast-enhance name qos-classifier security security.authentication-types security.beacon-protection security.connect-group security.connect-priority security.dh-groups security.eap-anonymous-identity security.eap-certificate-mode security.eap-methods security.eap-tls-certificate security.eap-username security.encryption security.ft-mobility-domain security.ft-nas-identifier security.ft-r0-key-lifetime security.ft-reassociation-deadline security.group-encryption security.group-key-update security.management-encryption security.management-protection security.multi-passphrase-group security.owe-transition-interface security.sae-anti-clogging-threshold security.sae-max-failure-rate security.sae-pwe security.wps ssid steering steering.neighbor-group steering.transition-request-count steering.transition-request-period steering.transition-threshold steering.transition-threshold-time steering.transition-time tx-chains tx-power copy-from ${wifiDriverProfileNames}`,
    switches:
      "channel.afc channel.deprioritize-unii-3-4 channel.preamble-puncturing datapath.client-isolation disabled hide-ssid interworking.esr interworking.hotspot20 interworking.hotspot20-dgaf interworking.internet interworking.uesa interworking.wan-at-capacity interworking.wan-symmetric security.disable-pmkid security.eap-accounting security.ft security.ft-over-ds security.ft-preserve-vlanid station-roaming steering.2g-probe-delay steering.rrm steering.wnm",
  },
  "/interface/wifi/datapath": {
    values:
      "batman-adv bridge bridge-cost bridge-horizon comment interface-list name openflow-switch traffic-processing vlan-id copy-from",
    switches: "client-isolation disabled",
  },
  "/interface/wifi/interworking": {
    values:
      "3gpp-info 3gpp-info-raw authentication-types comment connection-capabilities domain-names hessid ipv4-availability ipv6-availability name network-type operational-classes operator-names realms realms-raw roaming-ois venue venue-names wan-downlink wan-downlink-load wan-measurement-duration wan-status wan-uplink wan-uplink-load copy-from",
    switches: "disabled esr hotspot20 hotspot20-dgaf internet uesa wan-at-capacity wan-symmetric",
  },
  "/interface/wifi/network": {
    values:
      "aaa.called-format aaa.calling-format aaa.interim-update aaa.mac-caching aaa.nas-identifier aaa.password-format aaa.username-format beacon-interval comment datapath.batman-adv datapath.bridge datapath.bridge-cost datapath.bridge-horizon datapath.interface-list datapath.openflow-switch datapath.traffic-processing datapath.vlan-id dtim-period hw-protection-mode interworking.3gpp-info interworking.3gpp-info-raw interworking.authentication-types interworking.connection-capabilities interworking.domain-names interworking.hessid interworking.ipv4-availability interworking.ipv6-availability interworking.network-type interworking.operational-classes interworking.operator-names interworking.realms interworking.realms-raw interworking.roaming-ois interworking.venue interworking.venue-names interworking.wan-downlink interworking.wan-downlink-load interworking.wan-measurement-duration interworking.wan-status interworking.wan-uplink interworking.wan-uplink-load labels max-clients mode multicast-enhance qos-classifier security.authentication-types security.beacon-protection security.connect-group security.connect-priority security.dh-groups security.eap-anonymous-identity security.eap-certificate-mode security.eap-methods security.eap-tls-certificate security.eap-username security.encryption security.ft-mobility-domain security.ft-nas-identifier security.ft-r0-key-lifetime security.ft-reassociation-deadline security.group-encryption security.group-key-update security.management-encryption security.management-protection security.multi-passphrase-group security.owe-transition-interface security.sae-anti-clogging-threshold security.sae-max-failure-rate security.sae-pwe security.wps ssid steering.neighbor-group steering.transition-request-count steering.transition-request-period steering.transition-threshold steering.transition-threshold-time steering.transition-time copy-from",
    switches:
      "datapath.client-isolation disabled hide-ssid interworking.esr interworking.hotspot20 interworking.hotspot20-dgaf interworking.internet interworking.uesa interworking.wan-at-capacity interworking.wan-symmetric mlo security.disable-pmkid security.eap-accounting security.ft security.ft-over-ds security.ft-preserve-vlanid station-roaming steering.2g-probe-delay steering.rrm steering.wnm",
  },
  "/interface/wifi/network/radio": {
    values:
      "channel.band channel.frequency channel.reselect-interval channel.reselect-time channel.secondary-frequency channel.skip-dfs-channels channel.width comment configuration.antenna-gain configuration.chains configuration.country configuration.distance configuration.installation configuration.tx-chains configuration.tx-power extra-labels labels security.authentication-types copy-from",
    switches: "channel.afc channel.deprioritize-unii-3-4 channel.preamble-puncturing disabled",
  },
  "/interface/wifi/provisioning": {
    values:
      "action address-ranges comment common-name-regexp identity-regexp master-configuration multi-link-mode name-format radio-mac slave-configurations slave-name-format supported-bands supported-hw-caps place-before copy-from",
    switches: "disabled",
  },
  "/interface/wifi/steering": {
    values:
      "comment name neighbor-group transition-request-count transition-request-period transition-threshold transition-threshold-time transition-time copy-from",
    switches: "2g-probe-delay disabled rrm wnm",
  },
  "/interface/wireless/channels": {
    values: "band comment extension-channel frequency list name width copy-from place-before",
    switches: "disabled",
  },
  "/interface/wireless/connect-list": {
    values:
      "3gpp allow-signal-out-of-range area-prefix comment interface interworking iw-asra iw-authentication-types iw-connection-capabilities iw-esr iw-hessid iw-hotspot20 iw-hotspot20-dgaf iw-internet iw-ipv4-availability iw-ipv6-availability iw-network-type iw-realms iw-roaming-ois iw-uesa iw-venue mac-address security-profile signal-range ssid wireless-protocol place-before copy-from",
    switches: "connect disabled",
  },
  "/interface/wireless/interworking-profiles": {
    values:
      "3gpp-info 3gpp-raw authentication-types comment connection-capabilities domain-names hessid ipv4-availability ipv6-availability name network-type operational-classes operator-names realms realms-raw roaming-ois venue venue-names wan-downlink wan-downlink-load wan-measurement-duration wan-status wan-uplink wan-uplink-load copy-from",
    switches: "asra esr hotspot20 hotspot20-dgaf internet uesa wan-at-capacity wan-symmetric",
  },
  "/interface/wireless/nstreme-dual": copyable(rowSetFields["/interface/wireless/nstreme-dual"]!),
  "/interface/wireless/wds": copyable(rowSetFields["/interface/wireless/wds"]!),
  "/interface/xfrm": {
    values: "comment mtu name copy-from",
    switches: "disabled",
  },
  "/iot/bluetooth/advertisers/ad-structures": copyable(
    rowSetFields["/iot/bluetooth/advertisers/ad-structures"]!,
  ),
  "/iot/bluetooth/whitelist": copyable(rowSetFields["/iot/bluetooth/whitelist"]!),
  "/iot/lora/joineui": copyable(rowSetFields["/iot/lora/joineui"]!),
  "/iot/lora/netid": copyable(rowSetFields["/iot/lora/netid"]!),
  "/iot/lora/servers": copyable(rowSetFields["/iot/lora/servers"]!),
  "/iot/mqtt/subscriptions": {
    values: "broker copy-from qos topic on-message",
  },
  "/ip/arp": {
    values: "address comment interface mac-address copy-from",
    switches: "disabled published",
  },
  "/ip/dhcp-client/option": {
    values: "code comment name value copy-from",
  },
  "/ip/dhcp-server/lease": {
    values:
      "address address-lists agent-circuit-id agent-remote-id client-id comment dhcp-option dhcp-option-set insert-queue-before lease-time mac-address parent-queue queue-type rate-limit routes server copy-from",
    switches: "allow-dual-stack-queue always-broadcast block-access disabled use-src-mac",
  },
  "/ip/dhcp-server/matcher": {
    values: "address-pool code comment matching-type name option-set server value copy-from",
    switches: "disabled",
  },
  "/ip/dhcp-server/option": {
    values: "code comment name value copy-from",
    switches: "force",
  },
  "/ip/dhcp-server/option/sets": {
    values: "comment name options copy-from",
  },
  "/ip/dns/forwarders": {
    values: "comment dns-servers doh-servers name copy-from",
    switches: "disabled verify-doh-cert",
  },
  "/ip/firewall/layer7-protocol": {
    values: "comment name regexp copy-from",
  },
  "/ip/hotspot/ip-binding": {
    values: "address comment mac-address server to-address type place-before copy-from",
    switches: "disabled",
  },
  "/ip/hotspot/user/profile": {
    values:
      "address-list address-pool copy-from advertise-interval advertise-timeout advertise-url idle-timeout incoming-filter incoming-packet-mark insert-queue-before keepalive-timeout mac-cookie-timeout name on-login on-logout open-status-page outgoing-filter outgoing-packet-mark parent-queue queue-type rate-limit session-timeout shared-users status-autorefresh",
    switches: "add-mac-cookie advertise transparent-proxy",
  },
  "/ip/hotspot/walled-garden/ip": {
    values:
      "action comment dst-address dst-address-list dst-host dst-port protocol server src-address src-address-list place-before copy-from",
    switches: "disabled",
  },
  "/ip/ipsec/mode-config": {
    values:
      "address address-pool address-prefix-length address6 address6-pool connection-mark name split-dns split-include src-address-list static-dns use-responder-dns copy-from",
    switches: "responder system-dns",
  },
  "/ip/ipsec/policy/group": {
    values: "comment interface name copy-from",
  },
  "/ip/kid-control": {
    values:
      "fri mon name rate-limit sat sun thu tue tur-fri tur-mon tur-sat tur-sun tur-thu tur-tue tur-wed wed copy-from",
    switches: "disabled",
  },
  "/ip/kid-control/device": {
    values: "mac-address name user copy-from",
    switches: "disabled",
  },
  "/ip/nat-pmp/interfaces": {
    values: "forced-ip interface type copy-from",
    switches: "disabled",
  },
  "/ip/packing": {
    values: "aggregated-size interface packing unpacking copy-from",
    switches: "disabled",
  },
  "/ip/proxy/cache": {
    values:
      "action comment dst-address dst-host dst-port local-port method path src-address place-before copy-from",
    switches: "disabled",
  },
  "/ip/proxy/direct": {
    values:
      "action comment dst-address dst-host dst-port local-port method path src-address place-before copy-from",
    switches: "disabled",
  },
  "/ip/reverse-proxy": copyable(rowSetFields["/ip/reverse-proxy"]!),
  "/ip/socks/access": {
    values: "action comment dst-address dst-port src-address src-port copy-from place-before",
    switches: "disabled",
  },
  "/ip/socksify": copyable(rowSetFields["/ip/socksify"]!),
  "/ip/upnp/interfaces": {
    values: "forced-ip interface type copy-from",
    switches: "disabled",
  },
  "/ipv6/dhcp-client/option": {
    values: "code comment name value copy-from",
  },
  "/ipv6/dhcp-relay/option": {
    values: "code comment name value copy-from",
    switches: "only-if-mac-available",
  },
  "/ipv6/dhcp-server/option/sets": {
    values: "comment name options copy-from",
  },
  "/ipv6/nd/proxy": {
    values: "address comment interface copy-from",
    switches: "disabled",
  },
  "/ipv6/neighbor": {
    values: "address comment interface mac-address copy-from",
    switches: "disabled",
  },
  "/mpls/ldp/accept-filter": {
    values: "comment neighbor prefix vrf place-before copy-from",
    switches: "accept disabled",
  },
  "/mpls/ldp/advertise-filter": {
    values: "comment neighbor prefix vrf place-before copy-from",
    switches: "advertise disabled",
  },
  "/mpls/mangle": {
    values: "chain comment exp set-exp set-mark copy-from",
    switches: "disabled",
  },
  "/mpls/traffic-eng/interface": {
    values:
      "bandwidth blockade-k-factor comment down-flood-thresholds igp-flood-period interface k-factor refresh-time resource-class te-metric up-flood-thresholds copy-from",
    switches: "disabled use-udp",
  },
  "/mpls/traffic-eng/path": {
    values:
      "affinity-exclude affinity-include-all affinity-include-any comment holding-priority hops name reoptimize-interval setup-priority copy-from",
    switches: "disabled record-route use-cspf",
  },
  "/mpls/traffic-eng/tunnel": {
    values:
      "affinity-exclude affinity-include-all affinity-include-any auto-bandwidth-avg-interval auto-bandwidth-range auto-bandwidth-reserve auto-bandwidth-update-interval bandwidth bandwidth-limit comment from-address holding-priority name primary-path primary-retry-interval reoptimize-interval secondary-paths setup-priority to-address vrf copy-from",
    switches: "disabled record-route secondary-standby",
  },
  "/openflow": {
    values:
      "certificate comment controllers datapath-id name passive-port verify-peer version copy-from",
    switches: "disabled isolate-controllers",
  },
  "/openflow/port": {
    values: "comment interface port-id switch copy-from",
    switches: "disabled",
  },
  "/routing/bgp/evpn": {
    values:
      "comment export.route-targets import.route-targets instance name rd vni vrf copy-from place-before",
    switches: "disabled",
  },
  "/routing/bgp/instance": {
    values: "as cluster-id comment multipath name router-id routing-table vrf copy-from",
    switches: "always-compare-med disabled ignore-as-path-len",
  },
  "/routing/bgp/vpls": {
    values:
      "bridge bridge-cost bridge-horizon bridge-pvid cisco-id comment export-route-targets import-route-targets interface-list local-pref name pw-control-word pw-l2mtu pw-type rd site-id vrf copy-from",
    switches: "disabled",
  },
  "/routing/bgp/vpn": {
    values:
      "comment export.filter-chain export.filter-select export.redistribute export.route-targets import.filter-chain import.route-targets import.router-id instance label-allocation-policy name route-distinguisher vrf copy-from",
    switches: "disabled",
  },
  "/routing/filter/community-ext-list": {
    values: "comment communities list regexp copy-from place-before",
    switches: "disabled",
  },
  "/routing/filter/community-large-list": {
    values: "comment communities list regexp copy-from place-before",
    switches: "disabled",
  },
  "/routing/filter/community-list": {
    values: "comment communities list regexp copy-from place-before",
    switches: "disabled",
  },
  "/routing/filter/select-rule": {
    values:
      "chain comment do-group-num do-group-prfx do-jump do-select-num do-select-prfx do-take do-where copy-from place-before",
    switches: "disabled",
  },
  "/routing/ospf/interface": {
    bare: "passive",
    values:
      "address area auth auth-id comment copy-from cost dead-interval hello-interval instance-id interface priority retransmit-interval transmit-delay type vlink-neighbor-id vlink-transit-area",
    switches: "disabled use-bfd",
  },
  "/routing/ospf/static-neighbor": {
    values: "address area comment instance-id poll-interval copy-from",
    switches: "disabled",
  },
  "/routing/pimsm/bsr/candidate": {
    values: "address hash-mask-length instance priority scope4 scope6 copy-from",
    switches: "disabled",
  },
  "/routing/pimsm/bsr/rp-candidate": {
    values: "address group holdtime instance priority copy-from",
    switches: "disabled",
  },
  "/routing/pimsm/igmp-interface-template": {
    values:
      "instance interfaces last-member-query-interval query-interval query-response-interval robustness place-before copy-from",
    switches: "disabled",
  },
  "/system/console": copyable(rowSetFields["/system/console"]!),
  "/system/leds": {
    values: "color interface leds modem-signal-threshold type copy-from",
    switches: "disabled",
  },
  "/system/ntp/client/servers": {
    values: "address auth-key comment max-poll min-poll copy-from",
    switches: "disabled iburst",
  },
  "/user-manager/attribute": {
    values: "name packet-types type-id value-type vendor-id copy-from",
  },
  "/user-manager/user/group": {
    values:
      "allowed-auth-methods attributes comment inner-auths name offered-eap-methods outer-auths copy-from",
  },
};

// Creation requirements from the 7.26 reference. Other releases and chip families can differ.
export const requiredOnCreate: Readonly<Record<string, string>> = {
  "/caps-man/channel": "name",
  "/caps-man/configuration": "name",
  "/caps-man/datapath": "name",
  "/caps-man/manager/interface": "interface",
  "/caps-man/rates": "name",
  "/caps-man/security": "name",
  "/certificate/scep-server": "ca-cert path",
  "/certificate/scep-server/ra": "name server-url template",
  "/cmr/layout/link": "layout node1 node2",
  "/cmr/layout/node": "layout",
  "/cmr/upgrade": "channel",
  "/cmr/vlan": "port-labels vlan-ids",
  "/disk/btrfs/subvolume": "fs",
  "/disk/btrfs/transfer": "type",
  "/dude/agent": "name",
  "/dude/device": "name",
  "/dude/device-type": "name",
  "/dude/notification": "name",
  "/dude/probe": "name",
  "/dude/ros/address": "device address interface",
  "/dude/ros/arp": "device interface",
  "/dude/ros/lease": "device",
  "/dude/ros/queue": "device target",
  "/dude/ros/route": "device",
  "/dude/service": "name",
  "/interface/bridge/host": "mac-address interface bridge",
  "/interface/bridge/mdb": "group interface bridge",
  "/interface/bridge/msti": "identifier bridge vlan-mapping",
  "/interface/bridge/port/mst-override": "interface identifier",
  "/interface/ethernet/switch/acl/policer": "yellow-rate",
  "/interface/ethernet/switch/egress-vlan-tag": "vlan-id",
  "/interface/ethernet/switch/ingress-port-policer": "port rate",
  "/interface/ethernet/switch/ingress-vlan-translation": "ports",
  "/interface/ethernet/switch/mac-based-vlan": "src-mac-address",
  "/interface/ethernet/switch/protocol-based-vlan": "ports",
  "/interface/ethernet/switch/qos/priority-flow-control": "name traffic-class",
  "/interface/ethernet/switch/qos/profile": "name",
  "/interface/ethernet/switch/shaper": "port",
  "/interface/ethernet/switch/trunk": "member-ports",
  "/interface/ethernet/switch/unicast-fdb": "mac-address port",
  "/interface/l2tp-server": "user",
  "/interface/list": "name",
  "/interface/list/member": "list interface",
  "/interface/lte": "master apn-profile",
  "/interface/macsec": "interface",
  "/interface/macsec/profile": "name ciphers",
  "/interface/mesh/port": "interface mesh",
  "/interface/ovpn-server": "user",
  "/interface/pppoe-server": "user service",
  "/interface/pptp-server": "user",
  "/interface/sstp-server": "user",
  "/interface/vpls": "peer",
  "/interface/vxlan/vteps": "interface remote-ip",
  "/interface/wifi/aaa": "name",
  "/interface/wifi/channel": "name",
  "/interface/wifi/configuration": "name",
  "/interface/wifi/datapath": "name",
  "/interface/wifi/interworking": "name",
  "/interface/wifi/provisioning": "action",
  "/interface/wifi/steering": "name",
  "/interface/wireless/channels": "list frequency width band",
  "/interface/wireless/connect-list": "interface",
  "/interface/wireless/interworking-profiles": "name",
  "/iot/bluetooth/advertisers/ad-structures": "name type data",
  "/iot/bluetooth/whitelist": "device address-type address",
  "/iot/lora/joineui": "name",
  "/iot/lora/netid": "name",
  "/iot/lora/servers": "name address protocol",
  "/iot/modbus/security-rules": "ip-range allowed-function-codes",
  "/ip/arp": "interface",
  "/ip/dhcp-client/option": "name code",
  "/ip/dhcp-server/matcher": "name server code value matching-type",
  "/ip/dhcp-server/option": "name code",
  "/ip/dhcp-server/option/sets": "name options",
  "/ip/hotspot": "interface",
  "/ip/ipsec/mode-config": "name",
  "/ip/ipsec/policy/group": "name",
  "/ip/kid-control/device": "mac-address user",
  "/ip/media": "interface",
  "/ip/nat-pmp/interfaces": "interface type",
  "/ip/packing": "interface",
  "/ip/reverse-proxy": "sni ip-address port",
  "/ip/socksify": "name",
  "/ip/upnp/interfaces": "interface type",
  "/ipv6/dhcp-client/option": "name code",
  "/ipv6/dhcp-relay/option": "name code",
  "/ipv6/dhcp-server/option/sets": "name options",
  "/mpls/traffic-eng/interface": "interface",
  "/mpls/traffic-eng/path": "name",
  "/mpls/traffic-eng/tunnel": "name to-address",
  "/openflow": "name",
  "/openflow/port": "interface switch",
  "/routing/bgp/evpn": "instance",
  "/routing/bgp/vpn": "instance route-distinguisher vrf label-allocation-policy",
  "/routing/filter/community-ext-list": "list",
  "/routing/filter/community-large-list": "list",
  "/routing/filter/community-list": "list",
  "/routing/filter/select-rule": "chain",
  "/routing/igmp-proxy/mfc": "group source upstream-interface",
  "/routing/ospf/static-neighbor": "area address",
  "/routing/pimsm/igmp-interface-template": "instance",
  "/system/leds": "type leds",
  "/system/ntp/client/servers": "address",
  "/user-manager/attribute": "name type-id value-type",
  "/user-manager/user/group": "name",
};
