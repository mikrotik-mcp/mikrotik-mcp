import { z } from "zod";
import {
  defaultScripts,
  filterById,
  tableQueryFields,
  menuPrintModes,
  nativePrintModes,
  tablePrintViews,
  isisPrintModes,
  settingsOidMenus,
  printSelectors,
  settingsGetFields,
  settingsQueryFields,
  valueSourceMenus,
  removableMenus,
  moveMenus,
  monitorFields,
  diagnosticFileActions,
  trafficMonitorFields,
  stateMenus,
  accessStateMenus,
  allCounterMenus,
  counterMenus,
  globalCounterMenus,
  itemActions,
  itemSelectors,
  serviceActions,
  structuredServiceActions,
  dedicatedOperations,
  nestedAddFields,
  snapshotCommands,
  diagnosticFields,
  spectralFields,
  spectralCommonFields,
  cellularScanFields,
  wifiDevelFields,
} from "../../core/routeros-menus";
import {
  rowAddFields,
  rowSetFields,
  appDefinitionFields,
  cmrActionFields,
  resetFields,
  resetSettingsFields,
  resetCredentials,
  globalSetFields,
  supportsRowEdit,
  editorFields,
  dedicatedAddFields,
  creationCredentials,
  editableCredentials,
  dedicatedEditFields,
  dedicatedSetFields,
  alternateEditors,
} from "../../core/routeros-config-fields";
import { wizardFields } from "../_filter-wizard";
export const pathName = z
  .string()
  .max(170)
  .regex(/^\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/);
export const auditScope = z
  .union([z.literal("/"), pathName])
  .describe("Exact CLI command or menu path. Use / for top-level commands.");
export const operation = z.object({
  path: pathName,
  package: z.string().min(1).max(64).optional(),
  arguments: z.array(z.string().max(100)).max(500).default([]),
  arguments_unknown: z
    .literal(true)
    .optional()
    .describe("Argument discovery was skipped or failed."),
  enums: z.record(z.string(), z.array(z.string().max(100)).max(128)).optional(),
});
export const contract = z.object({
  tool: z.string().regex(/^[a-z0-9_]+$/),
  path: pathName,
  fields: z.array(z.string().max(100)).max(500),
  test: z.string().max(160).optional(),
});
export type Operation = z.infer<typeof operation>;
// Exact read operations only. A matching menu does not imply support for arbitrary arguments.
const reads = new Map(
  Object.entries({
    "/ip/service": "list_ip_services",
    "/ip/dns/static": "list_dns_static",
    "/ip/dhcp-server/lease": "list_dhcp_leases",
    "/routing/bgp/session": "list_bgp_sessions",
    "/routing/ospf/neighbor": "list_ospf_neighbors",
  }),
);
// Only mark arguments wired to a handler. Do not infer fields from a matching path.
const legacyChannelFields =
  "interface frequency-mode country band channel-width antenna-gain dfs-mode installation";
const wifiFilters = "address bssid event time time-start time-end";
const snifferFilters =
  "mac-address src-mac-address dst-mac-address mac-protocol ip-protocol ip-address src-ip-address dst-ip-address ipv6-address src-ipv6-address dst-ipv6-address port src-port dst-port vlan-id operator-between-entries cpu size";
// These arguments are sent by the tool but cannot be chosen by its caller.
const fixedLabSample =
  "port tx-template packet-size packet-count pps duration proplist without-paging";
const fixedLabCopy = "port comment";
const fixedByTool: Readonly<Record<string, string>> = {
  change_password: "confirm-new-password",
  save_routeros_diagnostic: "once",
  test_local_generator_fixture: fixedLabSample,
  copy_lab_traffic_template: fixedLabCopy,
  quick_sniffer: "show-frame without-paging",
  test_ssh_from_device: "known-hosts-ignore",
  transfer_router_file: "sftp-known-hosts-ignore",
  fetch_from_router: "check-certificate http-max-redirect-count",
  send_routeros_https_request: "check-certificate http-max-redirect-count",
};
const dedicatedFields: Readonly<Record<string, string>> = {
  "/tool/traffic-generator/quick": `${fixedLabSample} as-value`,
  "/tool/traffic-generator/packet-template/add": `copy-from name ${fixedLabCopy}`,
  "/tool/traffic-generator/raw-packet-template/add": `copy-from name ${fixedLabCopy}`,
  "/container/start": "numbers",
  "/container/stop": "numbers",
  "/interface/reset-counters": "numbers",
  "/interface/wifi/wps-push-button": "numbers",
  "/interface/wireless/wps-push-button": "numbers",
  "/iot/mqtt/subscriptions/monitor-data": "as-value proplist once",
  "/ip/cloud/back-to-home-user/show-client-config": "number as-value",
  "/system/ntp/monitor-peers": "as-value proplist duration freeze-frame-interval without-paging",
  "/system/package/disable": "numbers",
  "/system/package/enable": "numbers",
  "/system/package/uninstall": "numbers",
  "/system/package/unschedule": "numbers",
  "/iot/bluetooth/decode-ad": "data key as-value",
  "/tool/sniffer/quick": `interface direction duration rows proplist without-paging as-value freeze-frame-interval show-frame ${snifferFilters}`,
  "/tool/sniffer/start": `interface direction ${snifferFilters}`,
  "/tool/sniffer/save": "file-name",
  "/interface/wifi/roam": "number addr as-value",
  "/interface/wireless/setup-repeater":
    "number address ssid passphrase country duration interval proplist",
  "/interface/wifi/wps-client":
    "number mac-address ssid create-profile dpp-uri duration interval proplist as-value freeze-frame-interval without-paging",
  "/interface/wireless/wps-client":
    "number mac-address ssid create-profile duration interval proplist",
  "/interface/ovpn-client/import-ovpn-configuration":
    "file-name skip-cert-import key-passphrase ovpn-user ovpn-password once duration interval freeze-frame-interval as-value without-paging file append",
  "/interface/ovpn-server/server/export-client-configuration":
    "server server-address ca-certificate client-certificate client-cert-key once duration interval freeze-frame-interval as-value without-paging file append",
  "/tool/bandwidth-test":
    "address protocol local-udp-tx-size remote-udp-tx-size direction connection-count local-tx-speed remote-tx-speed user password duration random-data interval once freeze-frame-interval as-value without-paging proplist file append",
  "/tool/speed-test":
    "address test-duration connection-count user password duration interval once freeze-frame-interval as-value without-paging proplist file append",
  "/tool/fetch":
    "url http-method tls-version src-address ip-type http-version address port mode host src-path idle-timeout http-percent-encoding duration check-certificate http-max-redirect-count proplist as-value once without-paging",
  "/tool/ping":
    "address interval size ttl dscp do-not-fragment src-address arp-ping count nd-ping interface vrf proplist as-value without-paging",
  "/tool/torch":
    "interface src-address dst-address src-address6 dst-address6 mac-protocol ip-protocol port vlan-id dscp cpu duration freeze-frame-interval proplist as-value without-paging",
  "/tool/romon/ssh": "address command output-to-file user",
  "/system/telnet": "address port vrf",
  "/tool/mac-telnet": "host interface",
  "/system/ssh": "address command output-to-file port src-address user vrf",
  "/system/ssh-exec":
    "address command user password port known-hosts-ignore src-address vrf output-to-file as-value",
  "/tool/traceroute":
    "address port size dscp do-not-fragment use-dns count max-hops protocol src-address timeout vrf interface duration freeze-frame-interval proplist as-value without-paging",
  "/password": "old-password new-password confirm-new-password as-value",
  "/certificate/export-certificate": "numbers file-name type",
  "/ip/ipsec/active-peers/remove": "numbers",
  "/ip/ipsec/key/psk/generate": "peer count size as-value",
  "/ip/ipsec/key/rsa/export-pub-key": "key file-name as-value",
  "/ip/ipsec/key/rsa/generate-key": "name key-size",
  "/ip/ipsec/key/rsa/import": "name file-name passphrase as-value",
  "/import": "file-name from-line verbose dry-run",
  "/system/reset-configuration":
    "keep-users keep-apps no-defaults caps-mode wps-sync-mode skip-backup force-v6-to-v7-configuration-upgrade shutdown run-after-reset",
  "/interface/lte/esim/esim-id": "interface as-value",
  "/interface/lte/at-chat": "number input wait as-value",
  "/interface/ppp-client/at-chat": "number input as-value",
  "/caps-man/remote-cap/set-identity": "numbers identity",
  "/interface/wifi/capsman/remote-cap/set-identity": "numbers name",
  "/interface/wifi/radio/reg-info": "number country as-value",
  "/interface/wireless/align/test-audio": "test-value",
  "/interface/wireless/info/allowed-channels": legacyChannelFields,
  "/interface/wireless/info/country-info": "country",
  "/interface/wireless/info/default-scan-list": legacyChannelFields,
  "/interface/wireless/info/hw-info": "interface",
  "/interface/wireless/info/scan-list": legacyChannelFields,
  "/iot/bluetooth/connections/connect": "pdev",
  "/iot/bluetooth/connections/disconnect": "pdev",
  "/iot/bluetooth/connections/read": "uuid pdev",
  "/iot/bluetooth/connections/subscribe": "uuid type pdev",
  "/iot/bluetooth/connections/unsubscribe": "uuid type pdev",
  "/iot/bluetooth/connections/write": "uuid data-hex data-str data-bytes pdev",
  "/iot/bluetooth/connections/write-no-resp": "uuid data-hex data-str data-bytes pdev",
  "/certificate/card-reinstall": "pin as-value",
  "/certificate/card-verify": "pin as-value",
  "/certificate/scep-server/otp/generate": "minutes-valid as-value",
  "/disk/format":
    "file-system label mbr-partition-table numbers duration freeze-frame-interval as-value without-paging",
  "/dude/export-db": "backup-file",
  "/dude/import-db": "backup-file",
  "/file/copy": "number name",
  "/file/reset": "numbers name contents",
  "/file/head": "number n numbered as-value",
  "/file/read": "file chunk-size offset as-value",
  "/file/tail": "number n numbered as-value",
  "/interface/ethernet/poe/power-cycle": "duration numbers",
  "/iot/mqtt/connect": "broker",
  "/iot/mqtt/disconnect": "broker",
  "/iot/mqtt/publish": "broker topic message qos retain disconnect-after force",
  "/iot/mqtt/subscribe": "broker topic qos force",
  "/iot/mqtt/unsubscribe": "broker topic",
  "/ip/dns/adlist/pause": "duration as-value",
  "/ip/hotspot/host/make-binding": "numbers comment type",
  "/ip/kid-control/pause": "numbers duration till",
  "/ip/route/check":
    "src-ip dst-ip duration once interval freeze-frame-interval as-value without-paging proplist",
  "/partitions/repartition": "partitions",
  "/routing/bgp/session/clear": "numbers flag",
  "/routing/bgp/session/dump-saved-advertisements": "numbers save-to",
  "/routing/bgp/session/refresh": "numbers afi",
  "/routing/bgp/session/resend": "numbers afi",
  "/routing/rpki/rpki-check": "prefix group origin-as as-value",
  "/routing/rpki/rpki-query": "group prefix exact as-value",
  "/system/device-mode/update":
    "mode flagged flagging-enabled scheduler socks fetch pptp l2tp bandwidth-test traffic-gen sniffer ipsec romon proxy hotspot smb email zerotier container install-any-version partitions routerboard activation-timeout once duration interval freeze-frame-interval as-value without-paging file append",
  "/system/license/renew":
    "account password level once duration interval freeze-frame-interval as-value without-paging file append",
  "/system/logging/action/clear": "action as-value",
  "/system/package/apply-changes": "ignore-missing",
  "/system/check-installation":
    "once duration interval freeze-frame-interval as-value without-paging",
  "/system/package/update/check-for-updates":
    "fetch-changelog once duration interval freeze-frame-interval as-value without-paging proplist",
  "/system/package/update/download":
    "ignore-missing once duration interval freeze-frame-interval as-value without-paging proplist file append",
  "/system/package/update/install":
    "ignore-missing once duration interval freeze-frame-interval as-value without-paging proplist file append",
  "/system/resource/hardware/authorize": "numbers allow",
  "/system/resource/hardware/usb-power-reset": "duration bus slot",
  "/system/routerboard/usb/power-reset": "duration bus",
  "/system/serial-terminal": "port channel write",
  "/system/sup-output":
    "name output-width once duration interval freeze-frame-interval as-value without-paging append",
  "/tool/dns-update": "dns-server zone name address key-name key ttl",
  "/tool/e-mail/send":
    "server port to cc from subject body file user password tls certificate-verification tls-version as-value",
  "/tool/profile": "cpu duration freeze-frame-interval as-value without-paging",
  "/tool/sms/send": "port channel phone-number smsc message type status-report-request as-value",
  "/tool/wol": "as-value interface mac",
  "/user-manager/database/load": "name",
  "/user-manager/database/migrate-legacy-db": "database-path overwrite",
  "/routing/nexthop/dump-dot": "as-value",
  "/routing/filter/test-as-path-regexp": "regexp as-path as-value",
  "/routing/filter/filter-wizard": wizardFields,
  "/special-login/remove": "numbers",
  "/system/gps/monitor": "once proplist as-value",
  "/system/scheduler/set":
    "numbers comment days disabled interval name on-event policy start-date start-time",
  "/system/script/environment/set": "numbers value",
  "/system/script/environment/reset": "numbers value",
  "/certificate/crl/set": "numbers url",
  "/ip/ssh/known-hosts/add": "host key comment",
  "/tool/netinstall/devices/install": "numbers version extra-packages auto-reboot",
  "/user-manager/user/add-batch-users":
    "username-prefix number-of-users username-length username-characters password-length password-characters profile group caller-id shared-users comment disabled",
  "/user-manager/user/generate-voucher": "numbers voucher-template",
  "/user-manager/generate-report": "columns report-template",
  "/user-manager/database/save": "name overwrite",
  "/disk/btrfs/filesystem/add-device": "numbers device",
  "/disk/btrfs/filesystem/remove-device": "numbers device device-id",
  "/disk/btrfs/filesystem/replace-device":
    "numbers device-to-add device-to-remove device-to-remove-id",
  "/disk/btrfs/filesystem/balance-start":
    "numbers data-profile data-usage metadata-profile metadata-usage system-profile system-usage",
  "/disk/copy":
    "src dst src-offset dst-offset size once duration interval freeze-frame-interval as-value without-paging file append",
  "/disk/nvme-discover": "address port host-name",
  "/container/kill": "number signal",
  "/container/save": "number file name commit",
  "/container/update": "number",
  "/container/repull": "number file remote-image",
  "/iot/modbus/read-holding-registers": "ip port timeout slave-id reg-addr num-regs once as-value",
  "/iot/modbus/transceive": "address function data values rx-switch-offset as-value",
  "/interface/pppoe-client/scan":
    "interface duration freeze-frame-interval as-value proplist without-paging",
  "/interface/w60g/scan": "duration freeze-frame-interval as-value proplist without-paging",
  "/tool/romon/discover": "duration freeze-frame-interval as-value proplist without-paging",
  "/tool/romon/ping": "id size interval count as-value proplist without-paging",
  "/interface/mesh/traceroute":
    "mesh address hoplimit duration freeze-frame-interval proplist without-paging as-value",
  "/interface/wireless/sniffer/save": "file-name",
  "/interface/wireless/sniffer/sniff": "interface once proplist as-value without-paging",
  "/interface/wireless/snooper/snoop": "interface once",
  "/interface/wireless/snooper/flat-snoop":
    "interface duration freeze-frame-interval proplist as-value without-paging",
  "/interface/wifi/flat-snoop":
    "number duration filter-type freeze-frame-interval proplist as-value without-paging",
  "/interface/wifi/sniffer":
    "number duration filter show-frame freeze-frame-interval proplist as-value without-paging",
  "/caps-man/interface/scan":
    "interface duration rounds save-file freeze-frame-interval proplist as-value without-paging",
  "/interface/wifi/scan":
    "number duration frequency rounds save-file freeze-frame-interval proplist as-value without-paging",
  "/interface/wireless/scan":
    "number duration background passive rounds save-file freeze-frame-interval proplist as-value without-paging",
  "/interface/wifi/frequency-scan":
    "number duration frequency rounds save-file freeze-frame-interval proplist as-value without-paging",
  "/interface/wireless/frequency-monitor": "number duration freeze-frame-interval proplist",
  "/interface/lte/esim/activate": "number",
  "/interface/lte/esim/deactivate": "number",
  "/interface/lte/esim/delete": "number force-delete",
  "/interface/lte/esim/set-nickname": "number nickname",
  "/interface/lte/esim/refresh-profile-list": "interface",
  "/interface/lte/esim/send-notifications": "interface",
  "/interface/lte/esim/provision":
    "interface activation-code activate sm-dp-plus matching-id confirmation-code sm-dp-plus-oid force-confirmation once interval freeze-frame-interval as-value without-paging proplist file append",
  "/system/backup/cloud/upload-file":
    "action name replace src-file password once duration interval freeze-frame-interval as-value without-paging file append",
  "/system/backup/cloud/download-file":
    "number secret-download-key action dst-file password once duration interval freeze-frame-interval as-value without-paging file append",
  "/system/backup/cloud/remove-file":
    "number once duration interval freeze-frame-interval as-value without-paging file append",
  "/system/backup/load": "name password force-v6-to-v7-configuration-upgrade",
  "/system/backup/save": "name password dont-encrypt encryption",
  "/console/inspect": "request path input as-value proplist without-paging",
  "/system/resource/hardware/power-cycle": "duration",
  "/interface/w60g/align":
    "duration once interval freeze-frame-interval proplist without-paging as-value",
  "/tool/ping-speed":
    "address first-ping-size second-ping-size time-between-pings duration interval once freeze-frame-interval as-value without-paging proplist file append",
  "/interface/lte/firmware-upgrade":
    "number upgrade firmware-file update-channel duration once interval freeze-frame-interval proplist without-paging as-value file append",
  "/interface/ppp-client/firmware-upgrade":
    "number upgrade firmware-file update-channel duration once interval freeze-frame-interval proplist without-paging as-value file append",
  "/system/ups/self-test": "number hid-test-type as-value",
  "/disk/test":
    "disk block-size thread-count direction type pattern entries-to-show duration freeze-frame-interval without-paging proplist as-value",
  "/disk/scan": "as-value",
  "/disk/eject": "numbers",
  "/system/ups/beep": "number as-value",
  "/disk/repair": "numbers",
  "/disk/check": "numbers",
  "/disk/blink":
    "slots duration once interval freeze-frame-interval without-paging as-value file append",
  "/system/ups/rtc": "number as-value",
  "/interface/ethernet/cable-test":
    "numbers once duration interval freeze-frame-interval proplist without-paging as-value file append",
  "/caps-man/interface/reselect-channel": "interface",
  "/ip/ssh/export-host-key": "key-file-prefix passphrase",
  "/interface/wireguard/wg-import": "config-file config-string file as-value",
  "/interface/wireguard/wg-export": "number file as-value",
  "/interface/wireguard/peers/show-client-config": "number file as-value show-sensitive",
  "/ip/ssh/import-host-key": "private-key-file passphrase",
  "/app/check-update": "numbers check-certificate",
  "/beep": "frequency length as-value",
  "/blink": "duration",
  "/certificate/scep-server/requests/grant": "numbers",
  "/certificate/sign":
    "number name ca ca-crl-host ca-on-smart-card once duration interval freeze-frame-interval as-value without-paging file append",
  "/certificate/import": "file-name name pem passphrase trusted trust-store no-key-export as-value",
  "/certificate/enable-ssl-certificate":
    "dns-name directory-url eab-kid eab-hmac-key reset-private-key type once duration interval freeze-frame-interval as-value without-paging file append",
  "/certificate/add-acme": "name domain-names directory-url eab-kid eab-key-b64 as-value",
  "/certificate/add-scep":
    "name template scep-url ca-identity challenge-password on-smart-card refresh as-value",
  "/certificate/create-certificate-request":
    "template key-passphrase challenge-passphrase once duration interval freeze-frame-interval as-value without-paging file append",
  "/certificate/sign-certificate-request": "ca file-name days-valid digest-algorithm as-value",
  "/cmr/alert/show-devices": "number on-only",
  "/cmr/client/pair":
    "username password duration proplist as-value freeze-frame-interval without-paging",
  "/cmr/device/pair":
    "numbers labels username password duration proplist as-value freeze-frame-interval without-paging",
  "/cmr/client/push-button":
    "interface once duration interval freeze-frame-interval proplist without-paging as-value file append",
  "/cmr/device/reboot": "numbers labels",
  "/cmr/device/run-script":
    "numbers script labels order strategy fail-policy timeout duration proplist as-value",
  "/cmr/device/upgrade": "numbers labels order channel schedule-time strategy fail-policy packages",
  "/cmr/device/wifi-logs": `numbers labels once ${wifiFilters}`,
  "/cmr/layout/add-devices": "numbers devices labels",
  "/cmr/layout/rebuild-links": "numbers devices labels",
  "/cmr/push-button":
    "interface once duration interval freeze-frame-interval proplist without-paging as-value file append",
  "/cmr/upgrade/job/run-next": "number",
  "/cmr/upgrade/job/show-devices": "number",
  "/cmr/upgrade/show-devices": "number only-upgradable",
  "/container/check-update": "number check-certificate",
  "/container/restart": "number",
  "/interface/pwr-line/configure": "plc-cco-selection-mode network-key network-password",
  "/interface/pwr-line/upgrade-firmware": "firmware-file pib-file",
  "/interface/wifi/dashboard/show":
    "interface once duration interval freeze-frame-interval without-paging proplist as-value",
  "/interface/wifi/dashboard/show-clients": `interface ${wifiFilters} duration freeze-frame-interval without-paging as-value proplist`,
  "/interface/wifi/dashboard/show-logs": `interface ${wifiFilters} duration freeze-frame-interval without-paging as-value proplist`,
  "/ip/hotspot/setup":
    "interface address masq pool ssl-cert passphrase smtp-server use-dnscache dns-server dns-name username password",
  "/ip/dhcp-server/setup": "interface network gateway relay ippool send-dns dns-servers lease-time",
  "/ip/dhcp-client/renew": "numbers",
  "/ipv6/dhcp-client/renew": "numbers",
  "/ipv6/dhcp-client/release": "numbers",
  "/ip/dhcp-server/lease/make-static": "numbers",
  "/ip/dhcp-server/lease/remove": "numbers",
  "/ppp/active/remove": "numbers",
  "/tool/romon/port/add": "interface cost forbid disabled comment secrets",
  "/tool/romon/port/remove": "numbers",
  "/lcd/backlight": "state",
  "/lcd/show": "screen",
  "/lcd/take-screenshot": "file-name",
  "/routing/fantasy/enable": "numbers",
  "/routing/fantasy/disable": "numbers",
  "/routing/fantasy/remove": "numbers",
  "/routing/route/enable": "numbers",
  "/routing/route/disable": "numbers",
  "/routing/discourse": "dsts select chain raw as-value",
  "/system/dashboard/show":
    "once duration interval freeze-frame-interval without-paging proplist as-value",
  "/system/resource/hardware/power-reset": "bus duration",
  "/system/swos/load-config": "file",
  "/system/swos/password": "new-password confirm-new-password",
  "/system/swos/save-config": "file",
  "/user/expire-password": "numbers",
  "/user/ssh-keys/private/import": "private-key-file user passphrase info",
  "/user/ssh-keys/import": "user public-key-file info",
  "/user/ssh-keys/remove": "numbers",
  "/user/active/remove": "numbers",
  "/user/active/request-logout": "numbers",
  "/ip/cloud/back-to-home-file/remove": "numbers",
  "/ip/cloud/back-to-home-file/disable": "numbers",
  "/ip/cloud/back-to-home-file/enable": "numbers",
  "/ip/cloud/back-to-home-user/remove": "numbers",
};

// Only a table (or a parent with a selected table path) can scope a where filter.
const exportTables = Object.keys(tableQueryFields);
const exportMenus = new Set([
  ...Object.keys(settingsGetFields),
  ...Object.keys(resetFields),
  "/interface/bridge/calea",
  "/ip/firewall/calea",
  "/tool/sniffer",
  ...defaultScripts.map((name) => `/system/default-configuration/${name}`),
]);
const exportOptions = [
  "compact",
  "file",
  "hide-sensitive",
  "path",
  "show-sensitive",
  "terse",
  "verbose",
];
export function bindings(path: string, supplied: z.infer<typeof contract>[]) {
  const pos = path.lastIndexOf("/"),
    menu = path.slice(0, pos),
    op = path.slice(pos + 1);
  const result = supplied.filter((b) => b.path === path).map((b) => ({ ...b, source: "declared" }));
  const add = (tool: string, fields: string[] = []) =>
    result.push({ path, tool, fields, source: "generic" });
  if (op === "export" && menu) {
    const prefix = `${menu}/`;
    const table = exportTables.some((path) => path === menu || path.startsWith(prefix));
    if (table || exportMenus.has(menu) || [...exportMenus].some((path) => path.startsWith(prefix)))
      add("export_section", table ? [...exportOptions, "where"] : [...exportOptions]);
  }
  const dedicated = dedicatedOperations.get(path);
  const setter =
    op === "set" || path === "/routing/fantasy/reset" ? dedicatedSetFields(menu) : undefined;
  const create =
    op === "add" ? (dedicatedAddFields[menu]?.values ?? nestedAddFields[menu]?.values) : undefined;
  const monitor =
    op === "monitor"
      ? monitorFields[menu]
      : op === "monitor-traffic"
        ? trafficMonitorFields[menu]
        : undefined;
  const fields = monitor
    ? [
        ...(monitor.singleton ? [] : [monitor.selector === "interfaces" ? "interface" : "numbers"]),
        "once",
        "duration",
        "interval",
        "freeze-frame-interval",
        "proplist",
        "as-value",
        "without-paging",
      ]
    : path === "/export"
      ? [...exportOptions, "where"]
      : setter?.values
        ? [...(setter.selector ? ["numbers"] : []), ...setter.values.split(" ")]
        : ((create ?? dedicatedFields[path])?.split(" ") ?? []);
  for (const alternate of alternateEditors(menu, op))
    result.push({
      path,
      source: "dedicated",
      tool: alternate.tool,
      fields:
        op === "set"
          ? Object.hasOwn(globalSetFields, menu)
            ? alternate.fields
            : ["numbers", ...alternate.fields]
          : ["number", "value-name"],
    });
  if (path === "/certificate/export-certificate")
    result.push({
      path,
      source: "dedicated",
      tool: "backup_certificate",
      fields: ["numbers", "file-name", "type", "export-passphrase"],
    });
  if (path === "/ip/dns/adlist/set")
    result.push({
      path,
      source: "dedicated",
      tool: "configure_routeros_list_source",
      fields: ["numbers", "file", "url", "comment"],
    });
  if (path === "/ip/hotspot/active/login")
    add("redeem_hotspot_voucher", ["ip", "mac-address", "user", "password", "domain"]);
  if (path === "/system/keymat-provider/qkd-get-status")
    add("check_qkd_provider", ["numbers", "sae-id"]);
  if (path === "/system/keymat-provider/qkd-get-key")
    add("check_qkd_provider", ["numbers", "number", "additional-sae-ids"]);
  if (path === "/system/keymat-provider/qkd-get-key-with-ids")
    add("check_qkd_provider", ["numbers", "key-ids"]);
  if (path === "/ip/cloud/set") add("set_back_to_home_vpn", ["back-to-home-vpn"]);
  if (path === "/snmp/send-trap") add("check_snmp_health", ["oid", "type", "value"]);
  if (path === "/tool/fetch") {
    add("transfer_router_file", [
      "mode",
      "address",
      "port",
      "src-path",
      "dst-path",
      "user",
      "password",
      "upload",
      "ascii",
      "sftp-known-hosts-ignore",
      "proplist",
      "without-paging",
      "duration",
      "idle-timeout",
      "output",
      "as-value",
    ]);
    add("send_routeros_https_request", [
      "check-certificate",
      "http-max-redirect-count",
      "proplist",
      "without-paging",
      "output",
      "dst-path",
      "keep-result",
      "as-value",
      "url",
      "address",
      "src-address",
      "ip-type",
      "http-version",
      "duration",
      "idle-timeout",
      "tls-version",
      "http-method",
      "http-header-field",
      "http-data",
      "http-content-encoding",
      "http-auth-scheme",
      "user",
      "password",
      "certificate",
    ]);
  }
  if (path === "/tool/snmp-get" || path === "/tool/snmp-walk")
    add("check_snmp_health", [
      "address",
      "oid",
      "version",
      "security",
      "without-paging",
      "port",
      "tries",
      "try-timeout",
      "community",
      "authentication-password",
      "authentication-protocol",
      "encryption-password",
      "encryption-protocol",
      "as-value",
      ...(path === "/tool/snmp-get" ? ["next"] : []),
    ]);
  const layouts = op === "print" && tablePrintViews.get(menu)?.modes;
  if (dedicated)
    result.push({
      path,
      tool: dedicated,
      source: "dedicated",
      fields: layouts
        ? [...layouts, "show-ids", "where"]
        : dedicated === "reset_firewall_rule_counters" && op === "reset-counters"
          ? ["numbers"]
          : op === "comment"
            ? ["numbers", "comment"]
            : op === "unset"
              ? ["numbers", "value-name"]
              : dedicated === "list_isis_instances"
                ? [...isisPrintModes, "show-ids", "where"]
                : dedicated === "write_log_message"
                  ? ["message"]
                  : fields,
    });
  if (itemActions.some((a) => a === path))
    add("run_routeros_item_action", [...itemSelectors(path)]);
  if (serviceActions.some((a) => a === path))
    add(
      "run_routeros_service_action",
      path === "/system/package/local-update/download-all"
        ? ["download-beta", "reboot-after-download", "as-value"]
        : structuredServiceActions.has(path)
          ? ["as-value"]
          : [],
    );
  if (Object.hasOwn(cellularScanFields, path))
    add("sample_routeros_radio", ["number", ...spectralCommonFields, "as-value", "without-paging"]);
  if (path === "/interface/wifi/devel")
    add("sample_routeros_radio", ["number", ...wifiDevelFields]);
  if (Object.hasOwn(spectralFields, path))
    add("sample_routeros_radio", [
      "number",
      ...spectralCommonFields,
      ...spectralFields[path]!.split(" "),
    ]);
  if (Object.hasOwn(snapshotCommands, path))
    add(
      "diagnose_routeros_item",
      monitor
        ? fields
        : [
            snapshotCommands[path as keyof typeof snapshotCommands][0],
            ...(path === "/interface/ppp-client/info" ? ["user-command", "interval", "once"] : []),
            ...(diagnosticFields[path] ? ["as-value"] : []),
            ...(diagnosticFields[path]?.durationMs
              ? ["duration", "freeze-frame-interval", "proplist", "without-paging"]
              : []),
            ...(path === "/interface/lte/cell-monitor" ? ["max-age"] : []),
            ...(path === "/interface/bonding/monitor-slaves" ? ["once"] : []),
            ...(path === "/cmr/device/dashboard" || path === "/cmr/device/apptraffic"
              ? ["labels"]
              : []),
          ],
    );
  if (op === "reset-counters" && counterMenus.some((m) => m === menu))
    add("reset_routeros_counters", ["numbers"]);
  if (
    (op === "reset-counters" && globalCounterMenus.some((m) => m === menu)) ||
    (op === "reset-counters-all" && allCounterMenus.some((m) => m === menu))
  )
    add("reset_routeros_counters");
  if (op === "get" || op === "find") {
    const variants = valueSourceMenus.has(menu) ? ["values"] : [];
    const fields = ["value-name", "as-string", "as-string-value", ...variants];
    if (Object.hasOwn(tableQueryFields, menu))
      add("read_routeros_table", op === "get" ? ["number", ...fields] : ["where", ...variants]);
    if (op === "get" && Object.hasOwn(settingsGetFields, menu))
      add("read_routeros_settings", Object.hasOwn(settingsQueryFields, menu) ? fields : []);
  }
  if (op === "print") {
    const tool = reads.get(menu);
    if (menu === "/interface") {
      result.push(
        {
          path,
          tool: "list_interfaces",
          source: "dedicated",
          fields: [...nativePrintModes, "show-ids", "where"],
        },
        {
          path,
          tool: "get_interface_stats",
          source: "dedicated",
          fields: ["stats", "stats-detail", "show-ids", "where"],
        },
      );
    } else if (tool && tool !== dedicated)
      result.push({ path, tool, source: "dedicated", fields: [] });
    const file = menu === "/file" ? ["path", "recursive", "relative", "show-hidden"] : [];
    if (file.length) add("list_files", [...file, "where"]);
    const config = valueSourceMenus.has(menu) ? ["config"] : [];
    if (Object.hasOwn(tableQueryFields, menu))
      add("read_routeros_table", [
        "as-value",
        "count-only",
        "proplist",
        "group-by",
        "show-ids",
        "order-by",
        "where",
        ...(filterById.has(menu) ? [] : ["from"]),
        ...config,
        ...file,
        ...(menuPrintModes[menu] ?? []),
        ...(printSelectors[menu] ?? []),
      ]);
    if (Object.hasOwn(settingsQueryFields, menu))
      add("read_routeros_settings", [
        "as-value",
        ...config,
        ...(settingsOidMenus.has(menu) ? ["oid"] : []),
      ]);
  }
  if (op === "edit" && editorFields.has(menu)) {
    if (Object.hasOwn(dedicatedEditFields, menu)) {
      const tool = dedicatedOperations.get(`${menu}/set`);
      if (tool)
        result.push({
          path,
          tool,
          source: "dedicated",
          fields: dedicatedEditFields[menu]?.selector ? ["number", "value-name"] : ["value-name"],
        });
    } else if (Object.hasOwn(globalSetFields, menu))
      add("configure_routeros_settings", ["value-name"]);
    else add("edit_routeros_item", ["number", "value-name"]);
  }
  if ((op === "comment" || op === "unset") && supportsRowEdit(menu, op))
    add("edit_routeros_item", ["numbers", op === "comment" ? "comment" : "value-name"]);
  if (op === "monitor" && monitor && !dedicated) add("monitor_routeros_item", fields);
  if (op === "reset" && resetFields[menu]) {
    const { values, switches, bare } = resetFields[menu]!;
    add(
      "reset_routeros_properties",
      [
        Object.hasOwn(resetSettingsFields, menu) ? "" : "numbers",
        values,
        switches,
        bare,
        ...Object.keys(resetCredentials[menu] ?? {}),
      ]
        .filter(Boolean)
        .join(" ")
        .split(" ")
        .filter(Boolean),
    );
  }
  const spec =
    op === "add"
      ? rowAddFields[menu]
      : op === "set"
        ? (rowSetFields[menu] ?? globalSetFields[menu])
        : undefined;
  if (spec)
    add(
      op === "add"
        ? "add_routeros_item"
        : rowSetFields[menu]
          ? "edit_routeros_item"
          : "configure_routeros_settings",
      [
        op === "set" && rowSetFields[menu] ? "numbers" : "",
        spec.values,
        spec.switches,
        spec.bare,
        menu === "/cmr/alert" ? Object.keys(cmrActionFields).join(" ") : "",
        menu === "/app" && op === "set" ? Object.keys(appDefinitionFields).join(" ") : "",
        Object.keys((op === "add" ? creationCredentials : editableCredentials)[menu] ?? {}).join(
          " ",
        ),
      ]
        .filter(Boolean)
        .join(" ")
        .split(" ")
        .filter(Boolean),
    );
  for (const [verb, menus, tool] of [
    ["remove", removableMenus, "remove_routeros_item"],
    ["move", moveMenus, "move_routeros_item"],
    ["disable", stateMenus, "set_routeros_item_enabled"],
    ["disable", accessStateMenus, "set_routeros_access_enabled"],
    ["enable", stateMenus, "set_routeros_item_enabled"],
    ["enable", accessStateMenus, "set_routeros_access_enabled"],
  ] as const) {
    if (op === verb && menus.some((m) => m === menu))
      add(tool, verb === "move" ? ["numbers", "destination"] : ["numbers"]);
  }
  const snapshot = diagnosticFileActions.get(path);
  if (snapshot)
    add("save_routeros_diagnostic", [
      ...(path === "/ip/route/check" ? ["dst-ip", "src-ip"] : []),
      ...(snapshot.singleton
        ? []
        : [
            path === "/interface/ppp-client/info"
              ? "number"
              : snapshot.selector === "interfaces"
                ? "interface"
                : "numbers",
          ]),
      "file",
      "append",
      "once",
      ...(snapshot.values ? ["proplist"] : []),
    ]);
  return result.map((binding) => {
    const fixed =
      binding.source === "declared"
        ? undefined
        : path === "/interface/wifi/sniffer" && binding.tool === "sample_routeros_radio"
          ? "show-frame"
          : fixedByTool[binding.tool];
    const args = fixed?.split(" ").filter((field) => binding.fields.includes(field));
    return { ...binding, fixed_arguments: args?.length ? args : undefined };
  });
}
