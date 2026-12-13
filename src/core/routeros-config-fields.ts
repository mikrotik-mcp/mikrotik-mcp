/**
 * Literal per-operation properties from RouterOS 7.25.3 /console/inspect
 * (base and extra packages). Keep selectors and executable hooks out of the
 * property lists. Only arguments whose complete choices are yes/no go in switches.
 */
export interface FieldList {
  values?: string;
  switches?: string;
}
export type FieldMap = Readonly<Record<string, FieldList>>;

export const globalSetFields: FieldMap = {
  "/app/settings": {
    values: "disk download-path lan-bridge media-path router-ip",
    switches: "auto-update show-in-webfig",
  },
  "/caps-man/aaa": {
    values: "called-format interim-update mac-caching mac-format mac-mode",
  },
  "/caps-man/manager": {
    values: "ca-certificate certificate package-path upgrade-policy",
    switches: "enabled require-peer-certificate",
  },
  "/console/settings": {
    values: "tab-width",
    switches: "sanitize-names",
  },
  "/disk/settings": {
    values: "auto-media-interface auto-smb-user",
    switches: "auto-media-sharing auto-smb-sharing",
  },
  "/file/rsync-daemon": {
    switches: "enabled",
  },
  "/interface/bridge/settings": {
    switches: "allow-fast-path use-ip-firewall use-ip-firewall-for-pppoe use-ip-firewall-for-vlan",
  },
  "/interface/lte/settings": {
    values: "esim-channel firmware-path info-polling-interval link-recovery-timer mode",
  },
  "/interface/wifi/cap": {
    values:
      "caps-man-addresses caps-man-certificate-common-names caps-man-names certificate discovery-interfaces mld-datapath slaves-datapath",
    switches: "enabled lock-to-caps-man mld-static slaves-static",
  },
  "/interface/wifi/capsman": {
    values: "ca-certificate certificate interfaces package-path upgrade-policy",
    switches: "enabled require-peer-certificate",
  },
  "/interface/wifi/radio/settings": {
    values: "wifi-band",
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
  "/iot/lora/traffic/options": {
    values: "pckt-limit",
    switches: "crc-errors",
  },
  "/iot/wiliot": {
    values: "advertiser features lat long scanner server wi-fi",
  },
  "/iot/wiliot/options": {
    values: "pckt-limit",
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
      "bytes dst-address dst-address-mask dst-mac-address dst-port first-forwarded gateway icmp-code icmp-type igmp-type in-interface ip-header-length ip-total-length ipv6-flow-label is-multicast last-forwarded nat-dst-address nat-dst-port nat-events nat-src-address nat-src-port out-interface packets protocol src-address src-address-mask src-mac-address src-port sys-init-time tcp-ack-num tcp-flags tcp-seq-num tcp-window-size tos ttl udp-length",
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
  "/system/package/local-update/mirror": {
    values: "check-interval primary-server secondary-server user",
    switches: "enabled",
  },
  "/system/resource/hardware/usb-settings": {
    switches: "authorization",
  },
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
