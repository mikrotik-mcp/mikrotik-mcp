import { z } from "zod";
import {
  filterById,
  tableQueryFields,
  menuPrintModes,
  printSelectors,
  settingsQueryFields,
  valueSourceMenus,
  removableMenus,
  moveMenus,
  monitorMenus,
  stateMenus,
  accessStateMenus,
  allCounterMenus,
  counterMenus,
  globalCounterMenus,
  itemActions,
  itemSelector,
  serviceActions,
  dedicatedOperations,
  nestedAddFields,
  snapshotCommands,
} from "../../core/routeros-menus";
import {
  rowAddFields,
  rowSetFields,
  resetFields,
  resetSettingsFields,
  globalSetFields,
  supportsRowEdit,
  editorFields,
  dedicatedAddFields,
  creationCredentials,
  editableCredentials,
  dedicatedEditFields,
} from "../../core/routeros-config-fields";
export const pathName = z
  .string()
  .max(170)
  .regex(/^\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/);
export const operation = z.object({
  path: pathName,
  package: z.string().min(1).max(64).optional(),
  arguments: z.array(z.string().max(100)).max(500).default([]),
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
    "/interface": "list_interfaces",
    "/interface/bridge/port": "list_bridge_ports",
    "/interface/bridge/vlan": "list_bridge_vlans",
    "/ip/address": "list_ip_addresses",
    "/ipv6/address": "list_ipv6_addresses",
    "/ip/service": "list_ip_services",
    "/ip/dns/static": "list_dns_static",
    "/ip/dhcp-server/lease": "list_dhcp_leases",
    "/ip/route": "list_routes",
    "/routing/bgp/session": "list_bgp_sessions",
    "/routing/ospf/neighbor": "list_ospf_neighbors",
  }),
);
// Only mark arguments wired to a handler. Do not infer fields from a matching path.
const wifiFilters = "address bssid event time time-start time-end";
const dedicatedFields: Readonly<Record<string, string>> = {
  "/system/script/set": "numbers comment dont-require-permissions name policy source",
  "/system/scheduler/set":
    "numbers comment days disabled interval name on-event policy start-date start-time",
  "/system/script/environment/set": "numbers value",
  "/certificate/crl/set": "numbers url",
  "/zerotier/controller/member/set": "numbers authorized",
  "/interface/lte/set": "disabled pin",
  "/interface/ovpn-client/set": "disabled password",
  "/interface/ovpn-server/server/set": "disabled",
  "/routing/id/set": "disabled",
  "/routing/table/set": "disabled",
  "/routing/ospf/instance/set": "disabled",
  "/routing/bgp/connection/set": "disabled tcp-md5-key",
  "/tool/traffic-monitor/set": "disabled on-event",
  "/zerotier/set": "disabled",
  "/ip/ssh/known-hosts/add": "host key comment",
  "/tool/netinstall/devices/install": "numbers version extra-packages",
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
  "/disk/copy": "src dst src-offset dst-offset size",
  "/disk/nvme-discover": "address port host-name",
  "/container/kill": "number signal",
  "/container/save": "number file name commit",
  "/container/update": "number",
  "/container/repull": "number file remote-image",
  "/iot/modbus/read-holding-registers": "ip port timeout slave-id reg-addr num-regs",
  "/interface/ethernet/switch/set":
    "numbers name cpu-flow-control switch-all-ports l3-hw-offloading",
  "/interface/ethernet/switch/port/set":
    "numbers vlan-mode vlan-header default-vlan-id ingress-rate egress-rate storm-rate limit-broadcasts limit-unknown-multicasts limit-unknown-unicasts l3-hw-offloading",
  "/interface/ethernet/switch/port-isolation/set": "numbers forwarding-override",
  "/iot/modbus/transceive": "address function data rx-switch-offset",
  "/tool/romon/ping": "id size interval count",
  "/interface/mesh/traceroute": "mesh address hoplimit",
  "/interface/lte/esim/activate": "number",
  "/interface/lte/esim/deactivate": "number",
  "/interface/lte/esim/delete": "number force-delete",
  "/interface/lte/esim/set-nickname": "number nickname",
  "/interface/lte/esim/refresh-profile-list": "interface",
  "/interface/lte/esim/send-notifications": "interface",
  "/interface/lte/esim/provision":
    "interface activation-code activate sm-dp-plus matching-id confirmation-code sm-dp-plus-oid force-confirmation",
  "/system/backup/cloud/upload-file": "action name replace src-file password",
  "/system/backup/cloud/download-file": "number secret-download-key action dst-file password",
  "/system/backup/cloud/remove-file": "number",
  "/system/backup/load": "name password force-v6-to-v7-configuration-upgrade",
  "/system/backup/save": "name password dont-encrypt encryption",
  "/console/inspect": "request path input",
  "/system/resource/hardware/power-cycle": "duration",
  "/interface/w60g/align": "duration",
  "/tool/ping-speed":
    "address first-ping-size second-ping-size time-between-pings duration interval",
  "/interface/lte/firmware-upgrade": "number upgrade firmware-file update-channel",
  "/interface/ppp-client/firmware-upgrade": "number upgrade firmware-file update-channel",
  "/system/ups/self-test": "number hid-test-type",
  "/disk/test": "disk block-size thread-count direction type pattern entries-to-show duration",
  "/disk/repair": "numbers",
  "/disk/check": "numbers",
  "/disk/blink": "slots duration",
  "/system/ups/rtc": "number",
  "/interface/ethernet/cable-test": "numbers once",
  "/caps-man/interface/reselect-channel": "interface",
  "/ip/ssh/import-host-key": "private-key-file passphrase",
  "/app/add": "copy-from environment network network-outgoing-access network-pvid use-https",
  "/app/check-update": "numbers check-certificate",
  "/beep": "frequency length",
  "/blink": "duration",
  "/certificate/add":
    "name common-name key-size days-valid key-usage country state locality organization unit subject-alt-name trusted trust-store digest-algorithm",
  "/certificate/scep-server/requests/grant": "numbers",
  "/certificate/sign": "number name ca ca-crl-host ca-on-smart-card",
  "/certificate/import": "file-name name pem passphrase trusted trust-store no-key-export",
  "/certificate/enable-ssl-certificate":
    "dns-name directory-url eab-kid eab-hmac-key reset-private-key",
  "/certificate/add-acme": "name domain-names directory-url eab-kid eab-key-b64",
  "/certificate/add-scep":
    "name template scep-url ca-identity challenge-password on-smart-card refresh",
  "/certificate/create-certificate-request": "template key-passphrase challenge-passphrase",
  "/certificate/sign-certificate-request": "ca file-name days-valid digest-algorithm",
  "/cmr/alert/show-devices": "number on-only",
  "/cmr/client/pair": "username password duration proplist",
  "/cmr/device/pair": "numbers labels username password duration proplist",
  "/cmr/client/push-button": "interface once",
  "/cmr/device/reboot": "numbers labels",
  "/cmr/device/upgrade": "numbers labels order channel schedule-time strategy fail-policy packages",
  "/cmr/device/wifi-logs": `numbers labels once ${wifiFilters}`,
  "/cmr/layout/add-devices": "numbers devices labels",
  "/cmr/layout/rebuild-links": "numbers devices labels",
  "/cmr/push-button": "interface once",
  "/cmr/upgrade/job/run-next": "number",
  "/cmr/upgrade/job/show-devices": "number",
  "/cmr/upgrade/show-devices": "number only-upgradable",
  "/container/check-update": "number check-certificate",
  "/container/restart": "number",
  "/interface/pwr-line/configure": "plc-cco-selection-mode network-key network-password",
  "/interface/pwr-line/upgrade-firmware": "firmware-file pib-file",
  "/interface/wifi/dashboard/show": "interface once",
  "/interface/wifi/dashboard/show-clients": `interface ${wifiFilters}`,
  "/interface/wifi/dashboard/show-logs": `interface ${wifiFilters}`,
  "/ip/hotspot/setup":
    "interface address masq pool ssl-cert passphrase smtp-server use-dnscache dns-server dns-name username password",
  "/ip/dhcp-server/setup": "interface network gateway relay ippool send-dns dns-servers lease-time",
  "/ip/dhcp-server/lease/remove": "numbers",
  "/ppp/active/remove": "numbers",
  "/tool/romon/set": "enabled id secrets",
  "/tool/romon/port/add": "interface cost forbid disabled comment secrets",
  "/tool/romon/port/remove": "numbers",
  "/lcd/backlight": "state",
  "/lcd/show": "screen",
  "/lcd/take-screenshot": "file-name",
  "/routing/fantasy/add":
    "name dst-address prefix-length gateway scope target-scope instance-id dealer-id seed count offset priv-offs priv-size use-hold comment",
  "/routing/fantasy/set":
    "numbers name dst-address prefix-length gateway scope target-scope instance-id dealer-id seed count offset priv-offs priv-size use-hold comment",
  "/routing/fantasy/enable": "numbers",
  "/routing/fantasy/disable": "numbers",
  "/routing/fantasy/remove": "numbers",
  "/routing/route/set": "numbers disabled comment",
  "/routing/route/enable": "numbers",
  "/routing/route/disable": "numbers",
  "/routing/discourse": "dsts select chain raw",
  "/system/dashboard/show": "once",
  "/system/resource/hardware/power-reset": "bus duration",
  "/system/swos/load-config": "file",
  "/system/swos/password": "new-password confirm-new-password",
  "/system/swos/save-config": "file",
  "/user/ssh-keys/add": "user key info comment",
  "/user/ssh-keys/import": "user public-key-file info",
  "/user/ssh-keys/remove": "numbers",
  "/user/active/remove": "numbers",
  "/user/active/request-logout": "numbers",
  "/ip/cloud/set": "ddns-enabled ddns-update-interval update-time vpn-prefer-relay-code",
  "/ip/cloud/back-to-home-file/add": "path allow-uploads expires comment disabled",
  "/ip/cloud/back-to-home-file/set": "numbers path allow-uploads expires comment disabled",
  "/ip/cloud/back-to-home-file/remove": "numbers",
  "/ip/cloud/back-to-home-file/disable": "numbers",
  "/ip/cloud/back-to-home-file/enable": "numbers",
  "/ip/cloud/back-to-home-user/add":
    "name allow-lan expires disabled comment client-dns client-allowed-address file-access file-access-path private-key public-key",
  "/ip/cloud/back-to-home-user/set":
    "numbers name allow-lan expires disabled comment client-dns client-allowed-address file-access file-access-path private-key public-key",
  "/ip/cloud/back-to-home-user/remove": "numbers",
};

export function bindings(path: string, supplied: z.infer<typeof contract>[]) {
  const pos = path.lastIndexOf("/"),
    menu = path.slice(0, pos),
    op = path.slice(pos + 1);
  const result = supplied.filter((b) => b.path === path).map((b) => ({ ...b, source: "declared" }));
  const add = (tool: string, fields: string[] = []) =>
    result.push({ path, tool, fields, source: "generic" });
  const dedicated = dedicatedOperations.get(path);
  const edit = op === "set" ? dedicatedEditFields[menu] : undefined;
  const create =
    op === "add" ? (dedicatedAddFields[menu]?.values ?? nestedAddFields[menu]?.values) : undefined;
  const fields = (create ?? dedicatedFields[path])?.split(" ") ?? [];
  if (edit?.values) {
    for (const key of [...(edit.selector ? ["numbers"] : []), ...edit.values.split(" ")])
      if (!fields.includes(key)) fields.push(key);
  }
  if (path === "/ip/dns/adlist/set")
    result.push({
      path,
      source: "dedicated",
      tool: "configure_routeros_list_source",
      fields: ["numbers", "file", "url", "comment"],
    });
  if (path === "/ip/cloud/set") add("set_back_to_home_vpn", ["back-to-home-vpn"]);
  if (dedicated)
    result.push({
      path,
      tool: dedicated,
      source: "dedicated",
      fields:
        op === "comment"
          ? ["numbers", "comment"]
          : op === "unset"
            ? ["numbers", "value-name"]
            : dedicated === "write_log_message"
              ? ["message"]
              : fields,
    });
  if (itemActions.some((a) => a === path)) add("run_routeros_item_action", [itemSelector(path)]);
  if (serviceActions.some((a) => a === path)) add("run_routeros_service_action");
  if (Object.hasOwn(snapshotCommands, path))
    add("diagnose_routeros_item", [
      snapshotCommands[path as keyof typeof snapshotCommands][0],
      ...(path === "/interface/lte/cell-monitor" ? ["max-age"] : []),
      ...(path === "/cmr/device/dashboard" || path === "/cmr/device/apptraffic" ? ["labels"] : []),
    ]);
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
    if (op === "get" && Object.hasOwn(settingsQueryFields, menu))
      add("read_routeros_settings", fields);
  }
  if (op === "print") {
    const tool = reads.get(menu);
    if (tool && tool !== dedicated) result.push({ path, tool, source: "dedicated", fields: [] });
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
        ...(menuPrintModes[menu] ?? []),
        ...(printSelectors[menu] ?? []),
      ]);
    if (Object.hasOwn(settingsQueryFields, menu))
      add("read_routeros_settings", ["as-value", ...config]);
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
  if (op === "reset" && resetFields[menu]) {
    const { values, switches, bare } = resetFields[menu]!;
    add(
      "reset_routeros_properties",
      [Object.hasOwn(resetSettingsFields, menu) ? "" : "numbers", values, switches, bare]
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
    ["monitor", monitorMenus, "monitor_routeros_item"],
    ["move", moveMenus, "move_routeros_item"],
    ["disable", stateMenus, "set_routeros_item_enabled"],
    ["disable", accessStateMenus, "set_routeros_access_enabled"],
    ["enable", stateMenus, "set_routeros_item_enabled"],
    ["enable", accessStateMenus, "set_routeros_access_enabled"],
  ] as const) {
    if (op === verb && menus.some((m) => m === menu))
      add(
        tool,
        verb === "move" ? ["numbers", "destination"] : verb === "monitor" ? ["once"] : ["numbers"],
      );
  }
  return result;
}
