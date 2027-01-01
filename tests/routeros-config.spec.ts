import { redactSecrets } from "../src/utils";
import {
  resetFields,
  resetSettingsFields,
  resetCredentials,
  firewallResetFields,
  wifiResetFields,
  wifiListResetFields,
  bgpResetFields,
  verifiedResetSettings,
  rowAddFields,
  rowSetFields,
  rowEditFields,
  dedicatedUnset,
  rowCredentialUnsets,
  editableCredentials,
  editorFields,
  dedicatedEditFields,
  globalSetFields,
  requiredOnCreate,
} from "../src/core/routeros-config-fields";
import { createHash } from "node:crypto";
import { bindings } from "../src/tools/operations/coverage";
import { configChoices } from "../src/tools/_config-choices";
import type { FieldList } from "../src/core/routeros-config-fields";
import { cliToolForQuery } from "../src/core/tool-search";
import { closeApprovals } from "../src/core/approvals";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({ board: "test", version: null }),
  peekCapabilities: () => undefined,
}));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}, context = ctx) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, context);
};
beforeEach(() => {
  command.mockReset();
});

const ipsecRows = ["/ip/ipsec/mode-config", "/ip/ipsec/policy/group"];
const mplsRules = [
  "/mpls/interface",
  "/mpls/ldp/interface",
  "/mpls/mangle",
  "/mpls/ldp/accept-filter",
  "/mpls/ldp/advertise-filter",
];
const mappingRows = ["/ip/nat-pmp/interfaces", "/ip/upnp/interfaces"];
const vtepMenu = "/interface/vxlan/vteps";
const vtepParent =
  ":local ids [/interface vxlan find where name=vx57]; :if ([:len $ids]=1) do={ :put [/interface vxlan get [:pick $ids 0] vteps-ip-version] }";
const wirelessReadback = [
  "/interface/wireless/interworking-profiles",
  "/interface/wireless/wds",
  "/interface/wireless/nstreme-dual",
  "/interface/wireless/channels",
];
const loraChannel = "/iot/lora/channels";
const loraRadio = "/iot/lora/radios";
const iotReadback = ["/system/ups", "/iot/lora/joineui", "/iot/lora/netid"];
const bgpRows = [
  "/interface/vpls",
  "/routing/bgp/evpn",
  "/routing/bgp/instance",
  "/routing/bgp/vpn",
  "/routing/bgp/vpls",
];
const checkedIpRows = [
  "/ip/packing",
  "/tool/graphing/interface",
  "/tool/graphing/queue",
  "/tool/graphing/resource",
  "/routing/gmp",
  "/routing/igmp-proxy/mfc",
  "/interface/list",
  "/interface/list/member",
  "/ipv6/nd/prefix",
  "/ipv6/nd/proxy",
  vtepMenu,
  "/iot/modbus/security-rules",
  "/ip/socks/access",
  "/ip/socks/users",
  "/ip/reverse-proxy",
  "/ip/media",
  "/ip/tftp",
  "/ip/smb/shares",
  "/ip/hotspot",
  "/ip/hotspot/ip-binding",
  "/ip/hotspot/walled-garden",
  "/ip/hotspot/walled-garden/ip",
  "/ip/kid-control",
  "/ip/kid-control/device",
  "/ip/proxy/access",
  "/ip/proxy/cache",
  "/ip/proxy/direct",
  "/ip/traffic-flow/target",
  "/system/logging/action",
  ...mappingRows,
  "/ip/firewall/layer7-protocol",
  "/ip/firewall/service-port",
  "/ip/hotspot/service-port",
];
const provider = "/system/keymat-provider";
const qkd = {
  name: "lab",
  type: "qkd",
  disabled: true,
  "qkd-address": "192.0.2.1:8020",
  "qkd-certificate": "lab-cert",
  "qkd-kme-id": "kme",
  "qkd-peer-sae-id": "peer",
};
const dudeCases: typeof hotspotCases = [
  ["/dude/device", { name: "inventory" }, {}],
  ["/dude/device-type", { name: "branch" }, {}],
  ["/dude/probe", { name: "availability" }, {}],
  ["/dude/notification", { name: "notice" }, {}],
  ["/dude/service", { name: "service" }, {}],
];
const dashboardMenu = "/system/dashboard/settings";
const wifiHistoryMenu = "/interface/wifi/dashboard/settings";
function sample(menu: string, spec: FieldList) {
  if (menu === "/interface/wireless/wds")
    return { properties: { disabled: false }, expected: "disabled=no" };
  if (spec === rowAddFields[menu]) {
    if (menu === "/routing/gmp")
      return {
        properties: { groups: "239.1.1.1", interfaces: "ether1" },
        expected: "groups=239.1.1.1 interfaces=ether1",
      };
    if (menu === "/routing/igmp-proxy/mfc")
      return {
        properties: { group: "239.1.1.1", source: "192.0.2.1", "upstream-interface": "ether1" },
        expected: "group=239.1.1.1 source=192.0.2.1 upstream-interface=ether1",
      };
    if (menu === "/mpls/traffic-eng/interface")
      return { properties: { interface: "ether2" }, expected: "interface=*2" };
    if (menu === "/mpls/traffic-eng/path")
      return { properties: { name: "stage" }, expected: "name=stage" };
    if (menu === "/mpls/traffic-eng/tunnel")
      return {
        properties: { name: "east", "to-address": "192.0.2.1" },
        expected: "name=east to-address=192.0.2.1",
      };
  }
  if (menu === "/interface/mesh/port" && spec === rowAddFields[menu])
    return {
      properties: { interface: "ether2", mesh: "stage", disabled: true },
      expected: "interface=*2 mesh=*5 disabled=yes",
    };
  if (menu === "/ipv6/nd/settings")
    return {
      properties: { "router-advertisement-ignored-options": "dns" },
      expected: "router-advertisement-ignored-options=dns",
    };
  if (
    spec === rowAddFields[menu] &&
    (menu === "/ip/dhcp-server/option/sets" || menu === "/ipv6/dhcp-server/option/sets")
  )
    return { properties: { name: "lab", options: "" }, expected: 'name=lab options=""' };
  if (spec === rowAddFields[menu] && /^\/ip(?:v6)?\/dhcp-(client|server|relay)\/option$/.test(menu))
    return { properties: { name: "lab", code: 23 }, expected: "name=lab code=23" };
  if (spec === rowAddFields[menu] && menu === "/ip/dhcp-server/matcher")
    return {
      properties: { name: "lab", server: "all", code: 60, value: "test", "matching-type": "exact" },
      expected: "name=lab server=all code=60 value=test matching-type=exact",
    };
  if (menu === "/routing/bgp/vpn" && spec === rowAddFields[menu])
    return {
      properties: {
        instance: "lab",
        vrf: "blue",
        "route-distinguisher": "65011:20",
        "label-allocation-policy": "per-vrf",
      },
      expected:
        "instance=lab vrf=blue route-distinguisher=65011:20 label-allocation-policy=per-vrf",
    };
  if (menu === "/routing/bgp/vpls")
    return { properties: { disabled: true }, expected: "disabled=yes" };
  if (menu === "/routing/bgp/evpn" && spec === rowSetFields[menu])
    return { properties: { disabled: true }, expected: "disabled=yes" };
  if (menu === "/routing/bgp/evpn" && spec === rowAddFields[menu])
    return { properties: { instance: "lab" }, expected: "instance=lab" };
  if (menu === vtepMenu)
    return {
      properties: { interface: "vx57", "remote-ip": "192.0.2.3" },
      expected: "interface=vx57 remote-ip=192.0.2.3",
    };
  if (menu.startsWith("/routing/pimsm/bsr/"))
    return {
      properties: { instance: "lab", address: "192.0.2.1%ether2" },
      expected: 'instance=lab address="192.0.2.1%ether2"',
    };
  if (menu === "/routing/pimsm/igmp-interface-template")
    return { properties: { instance: "lab" }, expected: "instance=lab" };
  if (menu === "/interface/vpls" && spec === rowAddFields[menu])
    return {
      properties: { peer: "192.0.2.1", "cisco-static-id": 0 },
      expected: "peer=192.0.2.1 cisco-static-id=0",
    };
  if (menu === "/cmr/layout/node")
    return {
      properties: { layout: "Office", name: "N", "target-layout": "Other" },
      expected: "layout=Office name=N target-layout=Other",
    };
  if (menu === "/cmr/layout/link")
    return {
      properties: { layout: "Office", node1: "Desk", node2: "Door" },
      expected: "layout=Office node1=Desk node2=Door",
    };
  if (menu === "/cmr/device") {
    const ids = `${"ab".repeat(32)}/${"bc".repeat(32)}`;
    return { properties: { ids }, expected: `ids=${ids}` };
  }
  if (menu === "/cmr/vlan")
    return {
      properties: { "port-labels": "ether1", "vlan-ids": "12", disabled: true },
      expected: "port-labels=ether1 vlan-ids=12 disabled=yes",
    };
  if (menu === "/caps-man/rates")
    return { properties: { basic: "1Mbps" }, expected: "basic=1Mbps" };
  if (menu === dashboardMenu)
    return { properties: { "uplink-interfaces": "" }, expected: 'uplink-interfaces=""' };
  if (menu === wifiHistoryMenu)
    return { properties: { "wifi-log-bytes": 10000 }, expected: "wifi-log-bytes=10000" };
  if (dudeCases.some(([path]) => path === menu))
    return { properties: { name: "lab" }, expected: "name=lab" };
  if (menu === "/user-manager/user/group")
    return {
      properties: { "allowed-auth-methods": "eap-tls" },
      expected: "allowed-auth-methods=eap-tls",
    };
  if (menu === "/user-manager/attribute")
    return {
      properties: { "packet-types": "access-accept" },
      expected: "packet-types=access-accept",
    };
  if (menu === "/ip/media" && spec.values?.includes("copy-from"))
    return {
      properties: { interface: "ether2", path: "lab" },
      expected: "interface=ether2 path=lab",
    };
  if (menu === "/ip/hotspot/ip-binding" && spec.values?.includes("copy-from"))
    return { properties: { address: "192.0.2.3" }, expected: "address=192.0.2.3" };
  if (menu === "/ip/kid-control/device" && spec.values?.includes("copy-from"))
    return {
      properties: { "mac-address": "02:00:00:00:00:AB", user: "lab" },
      expected: "mac-address=02:00:00:00:00:AB user=lab",
    };
  if (mappingRows.includes(menu) && spec.values?.includes("copy-from"))
    return {
      properties: { interface: "ether2", type: "internal" },
      expected: "interface=ether2 type=internal",
    };
  if (menu.startsWith("/interface/wifi/") && spec.values?.includes("copy-from")) {
    if (menu === "/interface/wifi/provisioning")
      return { properties: { action: "create-disabled" }, expected: "action=create-disabled" };
    if (spec.values.split(" ").includes("name"))
      return { properties: { name: "lab" }, expected: "name=lab" };
  }
  if (menu.startsWith("/routing/filter/community") && spec.values?.includes("copy-from"))
    return { properties: { list: "lab", regexp: "abc" }, expected: "list=lab regexp=abc" };
  if (menu === "/routing/filter/select-rule")
    return { properties: { chain: "test", "do-take": 1 }, expected: "chain=test do-take=1" };
  if (menu === provider && spec.values?.includes("copy-from"))
    return {
      properties: qkd,
      expected:
        "name=lab type=qkd disabled=yes qkd-address=192.0.2.1:8020 qkd-certificate=lab-cert qkd-kme-id=kme qkd-peer-sae-id=peer",
    };
  if (ipsecRows.includes(menu)) return { properties: { name: "lab" }, expected: "name=lab" };
  if (menu === "/ip/reverse-proxy" && spec.values?.includes("copy-from"))
    return {
      properties: { sni: "lab.invalid", "ip-address": "192.0.2.1", port: 8080 },
      expected: "sni=lab.invalid ip-address=192.0.2.1 port=8080",
    };
  if (menu === "/ip/socksify" && spec.values?.includes("copy-from"))
    return { properties: { name: "lab" }, expected: "name=lab" };
  if (menu === "/interface/macsec/profile")
    return spec.values?.includes("copy-from")
      ? {
          properties: { name: "lab", ciphers: "aes-gcm-128" },
          expected: "name=lab ciphers=aes-gcm-128",
        }
      : { properties: { name: "lab" }, expected: "name=lab" };
  if (menu === "/interface/macsec" && spec.values?.includes("copy-from"))
    return {
      properties: { interface: "ether3", disabled: true },
      expected: "interface=ether3 disabled=yes",
    };
  if (menu === "/ip/tftp/settings")
    return { properties: { "max-block-size": 1024 }, expected: "max-block-size=1024" };
  if (menu === "/system/health/settings")
    return { properties: { "fan-mode": "auto" }, expected: "fan-mode=auto" };
  if (menu === "/interface/lte")
    return {
      properties: { master: "lte1", "apn-profile": "lab" },
      expected: "master=lte1 apn-profile=lab",
    };
  if (menu === "/iot/lora/servers")
    return {
      properties: { name: "lab", address: "server.test", protocol: "UDP" },
      expected: "name=lab address=server.test protocol=UDP",
    };
  if (menu === "/system/logging/action")
    return { properties: { comment: "audit" }, expected: "comment=audit" };
  if (menu === "/iot/modbus/security-rules")
    return {
      properties: { "ip-range": "192.0.2.0/24", "allowed-function-codes": "3,4", disabled: true },
      expected: "ip-range=192.0.2.0/24 allowed-function-codes=3,4 disabled=yes",
    };
  if (menu === "/iot/mqtt/subscriptions") return { properties: { qos: 1 }, expected: "qos=1" };
  const flag = spec.switches?.split(" ")[0];
  if (flag) return { properties: { [flag]: false }, expected: `${flag}=no` };
  const key = spec.values!.split(" ")[0]!;
  const value = configChoices[menu]?.[key]?.[0] ?? 1;
  return { properties: { [key]: value }, expected: `${key}=${value}` };
}

const capDefaults = {
  enabled: false,
  interfaces: [],
  "discovery-interfaces": [],
  "caps-man-names": [],
  "caps-man-addresses": [],
  "caps-man-certificate-common-names": [],
  bridge: "none",
  certificate: "none",
  "lock-to-caps-man": false,
  "static-virtual": false,
};
const bootMenu = "/system/routerboard/settings";
const managerDefaults = {
  enabled: false,
  certificate: "none",
  "ca-certificate": "none",
  "require-peer-certificate": false,
  "package-path": "",
  "upgrade-policy": "none",
};

test("each singleton previews its exact field set and emits only the confirmed property", async () => {
  for (const [menu, spec] of Object.entries(globalSetFields)) {
    if (menu.endsWith("-button")) continue; // Hardware probes and readback are covered below.
    command.mockClear();
    const preview = await run("configure_routeros_settings", { menu });
    expect(JSON.parse(preview as string).menu).toBe(menu);
    expect(command).not.toHaveBeenCalled();
    const { properties, expected } =
      menu === "/iot/wiliot/options"
        ? { properties: { "pckt-limit": 128 }, expected: "pckt-limit=128" }
        : sample(menu, spec);
    expect(cliToolForQuery(`${menu}/set`)).toBe("configure_routeros_settings");
    if (menu === "/system/routerboard/sim" || menu === "/system/routerboard/modem") {
      expect(JSON.parse(preview as string)).toMatchObject({
        values: ["sim-slot"],
        warning: expect.stringContaining("disconnect LTE"),
      });
      continue; // Each version-specific write is exercised in routeros-726.spec.ts.
    }
    if (menu === "/user-manager/database") {
      expect(JSON.parse(preview as string).warning).toContain(".umb");
      continue; // Database changes wrap the write in a service guard and verify the selected path below.
    }
    if (menu === "/system/health/settings")
      command.mockResolvedValueOnce("self set cmd\nchild fan-mode arg");
    if (menu === "/interface/wifi/radio/settings") command.mockResolvedValueOnce("LtAP ax");
    if (menu === bootMenu) command.mockResolvedValueOnce("self set cmd\nchild auto-upgrade arg");
    if (menu === "/interface/lte/settings")
      command.mockResolvedValueOnce("self set cmd\nchild esim-channel arg");
    command.mockResolvedValueOnce("");
    if (menu === "/interface/lte/settings")
      command.mockResolvedValueOnce(expected.replace("=", ": "));
    if (menu === "/iot/lora/traffic/options" || menu === "/iot/wiliot/options")
      command.mockResolvedValueOnce(`found\nv=${Object.values(properties)[0]}`);
    if (menu === "/interface/wireless/align" || menu === "/interface/wifi/radio/settings")
      command.mockResolvedValueOnce("found\nv=false");
    if (menu === "/tool/graphing") command.mockResolvedValueOnce("page-refresh: 1");
    if (menu === "/system/clock/manual") command.mockResolvedValueOnce("found\nv=3600");
    if (["/system/package/update", "/console/settings", "/system/console/screen"].includes(menu))
      command.mockResolvedValueOnce("true");
    if (menu === "/system/health") command.mockResolvedValueOnce("enabled");
    if (menu === "/system/health/settings" || menu === bootMenu || menu === wifiHistoryMenu)
      command.mockResolvedValueOnce(JSON.stringify(properties));
    if (menu === "/caps-man/aaa")
      command.mockResolvedValueOnce(
        JSON.stringify({
          "mac-format": "XX",
          "mac-mode": "as-username",
          "interim-update": "disabled",
          "mac-caching": "disabled",
          ...properties,
        }),
      );
    if (menu === dashboardMenu) command.mockResolvedValueOnce('{"uplink-interfaces":[]}');
    if (menu === "/interface/wireless/sniffer" || menu === "/interface/wireless/snooper")
      command.mockResolvedValueOnce("receive-errors: no\nmultiple-channels: no");
    if (menu === "/app/settings") command.mockResolvedValueOnce("4:none,5:false,");
    if (menu === "/ip/ipsec/settings") command.mockResolvedValueOnce("accounting: no");
    if (
      menu === "/routing/settings" ||
      menu === "/iot/wiliot" ||
      menu === "/ipv6/nd/settings" ||
      menu === "/ipv6/nd/prefix/default"
    )
      command.mockResolvedValueOnce("true");
    if (
      menu === "/cmr" ||
      menu === "/cmr/client" ||
      menu === "/interface/wifi/cap" ||
      menu === "/interface/wifi/capsman"
    )
      command.mockResolvedValueOnce('{"enabled":"no"}');
    if (menu === "/interface/wifi/easymesh")
      command.mockResolvedValueOnce('{"enabled":"no","dpp-onboarding":false}');
    if (menu === "/interface/wireless/cap")
      command.mockResolvedValueOnce(JSON.stringify(capDefaults));
    if (menu === "/caps-man/manager")
      command.mockResolvedValueOnce(JSON.stringify(managerDefaults));
    expect(
      await run("configure_routeros_settings", { menu, confirm_menu: menu, properties }),
    ).toContain("accepted");
    expect(
      command.mock.calls[
        menu === "/system/health/settings" ||
        menu === bootMenu ||
        menu === "/interface/wifi/radio/settings" ||
        menu === "/interface/lte/settings"
          ? 1
          : 0
      ]?.[0],
    ).toBe(`/${menu.slice(1).replaceAll("/", " ")} set ${expected}`);
  }
});
test("Wiliot never enables hidden old coordinates or silently rounds a new position", async () => {
  const menu = "/iot/wiliot";
  const update = (properties: Record<string, unknown>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  expect(await update({ "spoof-gps": true, lat: 0 })).toContain("both lat and long");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  expect(await update({ lat: 3 })).toContain("hidden");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("false");
  expect(await update({ "spoof-gps": true, lat: 0, long: -0.000001 })).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain("get long]=-1");
});

test("rejects foreign menus, mixed fields, empty changes, secrets and wrong confirmations before I/O", async () => {
  const menu = "/ip/nat-pmp";
  await expect(run("configure_routeros_settings", { menu: "/system/script" })).rejects.toThrow();
  for (const properties of [
    {},
    { enabled: "true" },
    { enabled: true, password: "x" },
    { enabled: true, numbers: "*1" },
  ]) {
    expect(
      await run("configure_routeros_settings", { menu, confirm_menu: menu, properties }),
    ).toMatch(/^Error/);
  }
  expect(
    await run("configure_routeros_settings", {
      menu,
      confirm_menu: "/other",
      properties: { enabled: true },
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});
test("settings preserve explicit false values and fail closed on device rejection", async () => {
  command.mockResolvedValueOnce("failure: no permissions");
  const menu = "/ip/nat-pmp";
  expect(
    await run("configure_routeros_settings", {
      menu,
      properties: { enabled: false },
      confirm_menu: menu,
    }),
  ).toMatch(/^Error/);
  expect(command.mock.calls[0]?.[0]).toBe("/ip nat-pmp set enabled=no");
});

test("every supported table edit binds exactly one present row and one selected field", async () => {
  for (const [menu, spec] of Object.entries(rowSetFields)) {
    command.mockClear();
    const preview = await run("edit_routeros_item", { menu });
    expect(JSON.parse(preview as string).menu).toBe(menu);
    expect(command).not.toHaveBeenCalled();
    const { properties, expected } = sample(menu, spec);
    expect(cliToolForQuery(`${menu}/set`)).toBe("edit_routeros_item");
    if (spec.values?.split(" ").includes("comment"))
      expect(cliToolForQuery(`${menu}/comment`)).toBe("edit_routeros_item");
    if (spec.unset) expect(cliToolForQuery(`${menu}/unset`)).toBe("edit_routeros_item");
    if (menu === loraChannel || menu === loraRadio) {
      const row = {
        ".id": "*A",
        type: menu === loraChannel ? "FSK" : "SX1257",
        name: "gateway",
        disabled: true,
      };
      command
        .mockResolvedValueOnce(JSON.stringify(row))
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce(JSON.stringify({ ...row, ...properties }));
      expect(
        await run("edit_routeros_item", {
          menu,
          id: "*A",
          confirm_target: `${menu} *A`,
          properties,
        }),
      ).toContain("verified");
      expect(command.mock.calls[1]?.[0]).toContain(
        `${menu.replace("/lora/", " lora ")} set numbers=*A ${expected}`,
      );
      continue;
    }
    if (menu === "/user-manager/payment") {
      command.mockResolvedValueOnce("true");
      expect(
        await run("edit_routeros_item", {
          menu,
          confirm_target: `${menu} *A`,
          id: "*A",
          properties: { "user-message": "lab" },
        }),
      ).toBe("Payment message verified.");
      expect(command.mock.calls.map(([text]) => text)).toEqual([
        ':if ([:len [/user-manager payment find where .id=*A]] = 1) do={ /user-manager payment set numbers=*A user-message=lab; :put ([:tostr [/user-manager payment get number=*A value-name=user-message]] = "lab") }',
      ]);
      continue;
    }
    if (menu === vtepMenu) command.mockResolvedValueOnce("ipv4");
    const irq = menu === "/system/resource/irq";
    if (irq) command.mockResolvedValueOnce("2");
    const port = menu === "/interface/bridge/port";
    const template = menu === "/routing/isis/interface-template";
    const snapshot = template ? '[{".id":"*A","levels":["l1"]}]' : "1";
    command
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(
        irq
          ? "found\nv=1"
          : menu === "/system/console" ||
              iotReadback.includes(menu) ||
              wirelessReadback.includes(menu) ||
              port ||
              menu.startsWith("/mpls/traffic-eng/") ||
              mplsRules.includes(menu) ||
              menu.startsWith("/interface/mesh") ||
              menu === "/system/ntp/client/servers" ||
              menu === "/ip/dns/forwarders"
            ? "found\nv=false"
            : snapshot,
      );
    expect(
      await run("edit_routeros_item", { menu, confirm_target: `${menu} *A`, id: "*A", properties }),
    ).toContain("accepted");
    const path = `/${menu.slice(1).replaceAll("/", " ")}`;
    const staged = menu === "/tool/netinstall";
    const check = template
      ? `:put [:serialize to=json options=json.no-string-conversion value=[${path} print as-value where .id=*A]]`
      : `${path} print count-only where .id=*A${staged ? " and disabled=yes" : ""}`;
    expect(command.mock.calls.map(([text]) => text)).toEqual([
      ...(menu === vtepMenu ? [vtepParent] : []),
      ...(irq ? [":put [/system resource get cpu-count]"] : []),
      irq
        ? `${check} and !read-only`
        : menu === "/interface/list"
          ? `${check} and !builtin and !dynamic`
          : port ||
              menu === "/interface/mesh/port" ||
              menu === "/interface/list/member" ||
              mappingRows.includes(menu) ||
              menu === "/ip/kid-control/device" ||
              menu === "/ip/hotspot/walled-garden" ||
              menu === "/ip/media" ||
              menu === "/ip/smb/shares" ||
              menu === "/routing/igmp-proxy/mfc" ||
              menu === "/ip/reverse-proxy"
            ? `${check} and !dynamic`
            : menu === "/cmr/device"
              ? `${check} and (!ids or ${expected} )`
              : check,
      menu === "/zerotier/peer/hint"
        ? `:local hints [${path} get number=*A value-name=addresses]; :if ([:len $hints]>0) do={ ${path} set numbers=*A ${expected} addresses=$hints } else={ ${path} set numbers=*A ${expected} }; :if ($hints!=[${path} get number=*A value-name=addresses]) do={ :put "failure: ZeroTier addresses changed" }`
        : `${path} set numbers=*A ${expected}`,
      bgpRows.includes(menu)
        ? expect.stringContaining('get number=$".id" value-name=')
        : menu === "/routing/rip/static-neighbor" ||
            menu.startsWith("/routing/filter/community") ||
            menu === "/routing/filter/num-list"
          ? `${check} and !disabled`
          : menu.startsWith("/interface/mesh") || menu === "/system/ntp/client/servers"
            ? expect.stringContaining(`${path} find where .id=*A and !dynamic`)
            : irq ||
                menu === "/system/console" ||
                iotReadback.includes(menu) ||
                wirelessReadback.includes(menu) ||
                menu === "/ip/dns/forwarders" ||
                menu.startsWith("/mpls/traffic-eng/") ||
                mplsRules.includes(menu)
              ? expect.stringContaining(`${path} find where .id=*A`)
              : port
                ? expect.stringMatching(
                    /^:local ids \[\/interface bridge port find where \.id=\*A and !dynamic\].*"auto-isolate"/,
                  )
                : menu === "/routing/igmp-proxy/mfc" || menu === "/ip/socksify"
                  ? `${check} and !dynamic and ${expected}`
                  : staged ||
                      [
                        "/routing/ospf/area",
                        "/routing/ospf/area/range",
                        "/routing/ospf/static-neighbor",
                      ].includes(menu) ||
                      dudeCases.some(([path]) => path === menu) ||
                      checkedIpRows.includes(menu) ||
                      ipsecRows.includes(menu) ||
                      menu.startsWith("/openflow") ||
                      menu === "/zerotier/peer/hint" ||
                      menu.startsWith("/interface/macsec")
                    ? `${check} and ${menu.startsWith("/ipv6/nd/") ? expected.replace(/^(.*)=no$/, "!$1") : expected.replaceAll(" ", " and ")}`
                    : check,
    ]);
  }
});
test("The Dude warns that verified standalone services may disappear on reload", async () => {
  const menu = "/dude/service",
    properties = { name: "local" };
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toContain(
    "database reload",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("edit_routeros_item", { menu, id: "*F", confirm_target: `${menu} *F`, properties }),
  ).toContain("database reload");
});
test("native comment menus preserve dedicated setters and reject arbitrary edits", async () => {
  for (const menu of Object.keys(rowEditFields).filter(
    (key) => !Object.hasOwn(rowSetFields, key) && rowEditFields[key]?.values === "comment",
  )) {
    expect(cliToolForQuery(`${menu}/comment`), menu).toBe("edit_routeros_item");
    expect(cliToolForQuery(`${menu}/set`), menu).not.toBe("edit_routeros_item");
    expect(JSON.parse((await run("edit_routeros_item", { menu })) as string)).toMatchObject({
      values: ["comment"],
      unset: rowEditFields[menu]?.unset?.split(" ") ?? [],
      switches: [],
    });
    const details = await run("describe_routeros_fields", { menu, operation: "comment" });
    expect(JSON.parse(details as string)).toMatchObject({
      path: `${menu}/comment`,
      fields: [{ name: "comment", type: "string", can_unset: false }],
    });
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*2",
        confirm_target: `${menu} *2`,
        properties: { comment: "a", disabled: true },
      }),
    ).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
});

test("dedicated tables expose only the approved unset keys and keep the original set operation", async () => {
  for (const [menu, list] of Object.entries(dedicatedUnset)) {
    command.mockClear();
    const unset = list.split(" ");
    expect(unset.length).toBe(new Set(unset).size);
    const probe = menu === "/tool/netwatch";
    expect(cliToolForQuery(`${menu}/unset`), menu).toBe(
      probe ? "update_netwatch" : "edit_routeros_item",
    );
    if (!Object.hasOwn(rowSetFields, menu))
      expect(cliToolForQuery(`${menu}/set`), menu).not.toBe("edit_routeros_item");
    const all = [...unset, ...(rowCredentialUnsets.get(menu) ?? [])];
    expect(JSON.parse((await run("edit_routeros_item", { menu })) as string).unset).toEqual(all);
    const desc = JSON.parse(
      (await run("describe_routeros_fields", { menu, operation: "unset" })) as string,
    );
    expect(desc.path).toBe(`${menu}/unset`);
    expect(desc.fields.map((f: { name: string }) => f.name)).toEqual(
      probe ? [...all, "up-script", "down-script", "test-script"] : all,
    );
    expect(desc.fields.every((f: { can_unset: boolean }) => f.can_unset)).toBe(true);
    expect(command).not.toHaveBeenCalled();
    const args = { menu, id: "*A", confirm_target: `${menu} *A` };
    if (menu === "/system/script") {
      command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
      expect(await run("edit_routeros_item", { ...args, unset })).toContain("verified empty");
      expect(command.mock.calls[0]?.[0]).toContain('set numbers=*A policy=""');
      expect(command.mock.calls[0]?.[0]).toContain('find where .id=*A and policy=""');
      expect(await run("edit_routeros_item", { ...args, unset })).toContain("unconfirmed");
      continue;
    }
    command.mockResolvedValueOnce("accepted\r\n");
    const verifyPolicy = [
      "/routing/rpki",
      "/routing/id",
      "/routing/table",
      "/routing/rule",
      "/routing/rip/instance",
      "/routing/ospf/instance",
    ].includes(menu);
    if (verifyPolicy) command.mockResolvedValueOnce("1");
    expect(await run("edit_routeros_item", { ...args, unset: [unset[0]] })).toContain(
      "Unset accepted",
    );
    expect(command.mock.calls[0]?.[0]).toContain(
      menu === "/ppp/secret"
        ? `set numbers=*A !${unset[0]} limit-bytes-in=$quotaIn limit-bytes-out=$quotaOut`
        : `unset numbers=*A value-name=${unset[0]}`,
    );
    if (unset.length > 1) {
      const radio = menu === "/interface/wifi";
      if (radio)
        command.mockResolvedValueOnce(
          ["self set cmd", ...unset.map((k) => `child ${k} arg`)].join("\n"),
        );
      command.mockResolvedValueOnce("accepted");
      if (radio) command.mockResolvedValueOnce('{"checked":true}');
      if (verifyPolicy) command.mockResolvedValueOnce("1");
      expect(await run("edit_routeros_item", { ...args, unset })).toContain("Unset accepted");
      const expected = unset.map((key) =>
        menu === "/container" && key === "dns" ? 'dns=""' : `!${key}`,
      );
      expect(command.mock.calls[radio || verifyPolicy ? 2 : 1]?.[0]).toContain(
        `set numbers=*A ${expected.join(" ")}`,
      );
    }
  }
});

test("rejects unapproved, conflicting, stale and incomplete unset requests", async () => {
  const menu = "/ip/firewall/filter";
  const args = { menu, id: "*A", confirm_target: `${menu} *A`, unset: ["dscp"] };
  for (const patch of [
    { confirm_target: `${menu} *B` },
    { properties: { comment: "mixed" } },
    { unset: ["dscp", "dscp"] },
    { unset: ["dscp", "disabled"] },
    { unset: ["all"] },
    { unset: ["dynamic"] },
  ]) {
    expect(await run("edit_routeros_item", { ...args, ...patch })).toMatch(/^Error:/);
  }
  for (const [path, key] of [
    ["/container", "env"],
    ["/interface/wifi", "security.passphrase"],
    ["/tool/netwatch", "down-script"],
    ["/port", "comment"],
  ]) {
    expect(
      await run("edit_routeros_item", {
        ...args,
        menu: path,
        confirm_target: `${path} *A`,
        unset: [key],
      }),
    ).toMatch(/^Error:/);
  }
  expect(
    await run("edit_routeros_item", {
      ...args,
      menu: "/port",
      confirm_target: "/port *A",
      unset: undefined,
      properties: { comment: "abc" },
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("failure: no such item")
    .mockRejectedValueOnce(new Error("lost reply"));
  for (let i = 0; i < 3; i++) expect(await run("edit_routeros_item", args)).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(3);
  expect(command.mock.calls[0]?.[0].match(/find where \.id=\*A/g)).toHaveLength(2);
});

test("editor discovery only offers permitted properties and a confirmed noninteractive writer", async () => {
  for (const [menu, fields] of editorFields) {
    const dedicated = Object.hasOwn(dedicatedEditFields, menu);
    const tool = dedicated
      ? cliToolForQuery(`${menu}/set`)
      : rowEditFields[menu]
        ? "edit_routeros_item"
        : "configure_routeros_settings";
    expect(cliToolForQuery(`${menu}/edit`), menu).toBe(tool);
    const info = JSON.parse(
      (await run("describe_routeros_fields", { menu, operation: "edit" })) as string,
    );
    expect(info.edit).toMatchObject({ menu, tool });
    if (dedicated) {
      const shape = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === tool)?.inputSchema;
      expect(shape, menu).toBeDefined();
      if (info.edit.selector_key)
        expect(Object.hasOwn(shape!, info.edit.selector_key), menu).toBe(true);
      for (const [key, value] of Object.entries(info.edit.fixed_arguments ?? {}))
        expect(z.safeParse(shape![key]!, value).success, `${menu} ${key}`).toBe(true);
      for (const field of info.fields) {
        expect(cliToolForQuery(`${menu}/edit value-name=${field.name}`), menu).toBe(tool);
        expect(field.input_key, menu).not.toBe(info.edit.selector_key);
        expect(Object.hasOwn(shape!, field.input_key), `${menu} ${field.name}`).toBe(true);
      }
    }
    expect(new Set(info.fields.map((f: { name: string }) => f.name)), menu).toEqual(fields);
  }
  for (const [menu, field] of [
    ["/file", "type"],
    ["/mpls/ldp/neighbor", "tcp-md5-key"],
    ["/tool/e-mail", "password"],
    ["/tool/romon", "secrets"],
    ["/tool/sms", "sim-pin"],
    ["/ip/cloud", "back-to-home-vpn"],
    ["/interface/gre6", "disabled"],
    ["/interface/ethernet", "cable-settings"],
    ["/ip/firewall/filter", "disabled"],
    ["/routing/bgp/connection", "tcp-md5-key"],
    ["/interface/wifi", "security.passphrase"],
    ["/interface/dot1x/client", "password"],
    ["/disk", "encryption-key"],
    ["/ip/dhcp-client", "reconfigure-key"],
    ["/container", "env"],
    ["/container/envs", "value"],
    ["/ip/hotspot/user", "otp-secret"],
    ["/ip/ipsec/identity", "secret"],
    ["/interface/ovpn-client", "password"],
    ["/system/health/settings", "use-fan2"],
    ["/user/ssh-keys", "comment"],
    ["/system/script", "source"],
  ] as const) {
    expect(cliToolForQuery(`${menu}/edit value-name=${field}`)).toBeUndefined();
    expect(
      await run("describe_routeros_fields", { menu, field, operation: "edit", live: true }),
    ).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
});
test.each([
  ["/interface/pppoe-server/server", "service-name", "service_name", "new_service_name", undefined],
  ["/interface/bridge", "name", "name", "new_name", undefined],
  ["/ip/dhcp-client", "interface", "interface", "new_interface", undefined],
  ["/routing/igmp-proxy/interface", "interface", "interface", "new_interface", undefined],
  ["/ip/dhcp-server/lease", "server", "id", "new_server", undefined],
  ["/ip/route", "blackhole", "route_id", "type", undefined],
  ["/ipv6/route", "blackhole", "id", "type", undefined],
  ["/container", "name", "id", "new_name", undefined],
  ["/container/envs", "key", "id", "new_key", undefined],
  ["/container/envs", "list", "id", "new_list", undefined],
  ["/interface/ethernet/switch/vlan", "vlan-id", "id", "vlan_id", { action: "set" }],
  ["/ip/cloud/back-to-home-user", "name", "numbers", "new_name", undefined],
  ["/ip/hotspot/user", "name", "id", "name", undefined],
  ["/interface/bridge/filter", "802.3-sap", "rule_id", "802_3_sap", undefined],
  ["/ip/firewall/filter", "action", "rule_id", "action", undefined],
  ["/interface/wifi", "configuration.ssid", "name", "ssid", { driver: "wifi" }],
  ["/interface/wireless", "basic-rates-a/g", "name", "basic_rates_a_g", { driver: "wireless" }],
  ["/interface/wireless", "allow-sharedkey", "name", "allow_sharedkey", { driver: "wireless" }],
  ["/interface/dot1x/client", "anon-identity", "client_id", "anonymous_identity", undefined],
  ["/routing/isis/instance", "afi", "name", "af", undefined],
  ["/routing/bgp/connection", "output.filter-chain", "name", "output_filter", undefined],
  ["/tool/netwatch", "host", "host", "new_host", undefined],
  ["/tool/netwatch", "test-script", "host", "test_script", undefined],
  ["/ip/dhcp-server/alert", "on-alert", "id", "on_alert", undefined],
  ["/ip/dhcp-server/alert", "valid-server", "id", "valid_server", undefined],
  ["/file", "name", "source", "destination", { action: "rename" }],
  ["/file", "contents", "source", "contents", { action: "write" }],
  ["/interface/ethernet/switch", "name", "switch_id", "name", undefined],
  [
    "/interface/ethernet/switch/port-isolation",
    "forwarding-override",
    "isolation_id",
    "forwarding_override",
    undefined,
  ],
  ["/routing/rip/instance", "name", "name", "new_name", undefined],
  ["/queue/type", "kind", "name", "kind", undefined],
  ["/port", "name", "numbers", "new_name", undefined],
  [
    "/mpls/ldp/local-mapping",
    "dst-address",
    "id",
    "dst_address",
    { action: "set", direction: "local" },
  ],
  ["/mpls/ldp/remote-mapping", "nexthop", "id", "nexthop", { action: "set", direction: "remote" }],
  ["/routing/route", "comment", "route_id", "comment", { action: "set" }],
] as const)(
  "dedicated edit distinguishes current selection and replacement for %s",
  async (menu, field, selector, key, fixed) => {
    const result = JSON.parse(
      (await run("describe_routeros_fields", { menu, operation: "edit", field })) as string,
    );
    expect(result.edit.selector_key).toBe(selector);
    expect(result.edit.fixed_arguments).toEqual(fixed);
    expect(result.fields).toEqual([expect.objectContaining({ name: field, input_key: key })]);
    expect(command).not.toHaveBeenCalled();
  },
);
test("combined route unset describes the guarded static route inputs", async () => {
  const request = { menu: "/routing/route", operation: "unset" };
  const result = JSON.parse(z.string().parse(await run("describe_routeros_fields", request)));
  expect(result.edit).toMatchObject({
    tool: "change_static_route",
    selector_key: "route_id",
    fixed_arguments: { action: "set" },
    input: expect.stringContaining("dst_address"),
  });
  expect(result.fields.map((field: { name: string }) => field.name)).toEqual([
    "check-gateway",
    "distance",
    "pref-src",
    "scope",
    "target-scope",
    "vrf-interface",
  ]);
  expect(result.fields.every((field: { input_key: string }) => field.input_key === "unset")).toBe(
    true,
  );
  expect(await run("describe_routeros_fields", { ...request, field: "rpki" })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test.each(["update_pppoe_server", "remove_pppoe_server"])(
  "%s never writes to ambiguous service names",
  async (name) => {
    command.mockResolvedValueOnce("*2;*3");
    expect(await run(name, { service_name: "shared", comment: "new" })).toContain("ambiguous");
    expect(command).toHaveBeenCalledOnce();
    expect(command.mock.calls[0]?.[0]).toContain("find where service-name=shared");
  },
);
test.each([
  ["create_pppoe_server", { service_name: "isp", interface: "ether1" }],
  ["update_pppoe_server", { service_name: "isp" }],
  ["create_ipsec_proposal", { name: "site" }],
  ["update_ipsec_proposal", { name: "site" }],
] as const)("%s passes comments to RouterOS", async (name, args) => {
  if (name.startsWith("update_")) command.mockResolvedValueOnce("*A");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("comment=lab");
  const comment = name.startsWith("create") ? "site one" : "";
  await run(name, { ...args, comment });
  const write = command.mock.calls.find(([cmd]) => / (add|set) /.test(cmd))?.[0];
  expect(write).toContain(`comment="${comment}"`);
  if (name === "update_pppoe_server") expect(write).toContain("numbers=*A");
});

test("route field choices follow the tool input behind the CLI alias", async () => {
  const route = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === "update_route")!;
  const tools = {
    schema: (name: string) =>
      name === route.name ? z.toJSONSchema(z.object(route.inputSchema!)) : undefined,
  } as ToolContext["tools"];
  const data = await run(
    "describe_routeros_fields",
    { menu: "/ip/route", operation: "edit", field: "blackhole" },
    { ...ctx, tools },
  );
  expect(JSON.parse(data as string).fields).toMatchObject([
    { input_key: "type", enum: ["unicast", "blackhole"] },
  ]);
  expect(command).not.toHaveBeenCalled();
});

test("dedicated edit explains aliases and server requirements without widening generic write access", async () => {
  const tool = moduleCatalog
    .flatMap((m) => m.tools)
    .find((t) => t.name === "describe_routeros_fields")!;
  const input = { menu: "/ip/dns", operation: "edit", field: "use-doh-server" };
  const fields = { doh_server: { type: "string", minLength: 1 } };
  const tools = {
    schema: (name: string) =>
      name === "set_dns_servers" ? { properties: fields, required: ["device"] } : undefined,
  } as ToolContext["tools"];
  const data = JSON.parse(
    (await tool.handler(z.object(tool.inputSchema!).parse(input) as never, {
      ...ctx,
      tools,
    })) as string,
  );
  expect(data.edit).toMatchObject({
    tool: "set_dns_servers",
    available: true,
    required: ["device"],
  });
  expect(data.fields).toEqual([
    expect.objectContaining({
      input_key: "doh_server",
      input_schema: fields.doh_server,
      type: "string",
    }),
  ]);
  const set = JSON.parse(
    (await run("describe_routeros_fields", { ...input, operation: "set" })) as string,
  );
  expect(set.edit.tool).toBe("set_dns_servers");
  expect(set.fields).toMatchObject([{ input_key: "doh_server" }]);
  await expect(
    run("configure_routeros_settings", {
      menu: input.menu,
      confirm_menu: input.menu,
      properties: { "use-doh-server": "example" },
    }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("edit completion checks a single value-name without invoking a terminal editor", async () => {
  const input = { menu: "/ip/socks", operation: "edit", live: true, field: "enabled" };
  command
    .mockResolvedValueOnce(JSON.stringify({ type: "completion", completion: "port" }))
    .mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: "enabled" }]))
    .mockResolvedValueOnce("[]");
  for (const advertised of [false, true]) {
    const info = JSON.parse((await run("describe_routeros_fields", input)) as string);
    expect(info.fields).toEqual([
      expect.objectContaining({ name: "enabled", type: "boolean", advertised }),
    ]);
  }
  expect(command.mock.calls[0]?.[0]).toContain('input="/ip socks edit value-name="');
  expect(await run("describe_routeros_fields", input)).toMatch(/^Error:/);
});
test("wireless discovery separates the WEP switch from Nv2 credentials", async () => {
  const menu = "/interface/wireless";
  for (const operation of ["add", "edit", "set", "reset"]) {
    const info = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation })),
    );
    expect(
      info.fields.find((field: { name: string }) => field.name === "allow-sharedkey"),
    ).toMatchObject({
      input_hint: expect.stringContaining("Only false"),
      ...(operation === "reset" ? { type: "boolean" } : { input_key: "allow_sharedkey" }),
    });
    if (operation === "reset") {
      expect(info.fields).toHaveLength(94);
      for (const field of ["nv2-preshared-key", "nv2-sync-secret"])
        expect(info.fields).toContainEqual(
          expect.objectContaining({
            name: field,
            sensitive: true,
            input_key: field.replaceAll("-", "_"),
          }),
        );
    }
  }
});
test("wireless completion recognizes the two rate names containing a slash", async () => {
  const input = { menu: "/interface/wireless", operation: "edit", live: true };
  const names = ["basic-rates-a/g", "supported-rates-a/g"];
  command.mockResolvedValueOnce(
    JSON.stringify(names.map((completion) => ({ type: "completion", completion }))),
  );
  const info = JSON.parse((await run("describe_routeros_fields", input)) as string);
  expect(
    info.fields
      .filter((f: { advertised: boolean }) => f.advertised)
      .map((f: { name: string }) => f.name),
  ).toEqual(names);
  expect(
    await run("describe_routeros_fields", { ...input, field: "basic-rates-a/g/other" }),
  ).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledOnce();
});
test("live unset discovery uses field completions, not the argument names", async () => {
  const input = { menu: "/ip/firewall/filter", operation: "unset", live: true };
  command
    .mockResolvedValueOnce(
      JSON.stringify([
        { type: "completion", completion: "dscp" },
        { type: "completion", completion: "all" },
      ]),
    )
    .mockResolvedValueOnce("bad reply");
  const info = JSON.parse((await run("describe_routeros_fields", input)) as string);
  expect(info.fields).toContainEqual(expect.objectContaining({ name: "dscp", advertised: true }));
  expect(info.fields).toContainEqual(
    expect.objectContaining({ name: "src-address", advertised: false }),
  );
  expect(info.fields).not.toContainEqual(expect.objectContaining({ name: "all" }));
  expect(command.mock.calls[0]?.[0]).toContain('input="/ip firewall filter unset value-name="');
  expect(await run("describe_routeros_fields", input)).toMatch(/^Error:/);
});

test("comments require one exact target, escape text, and verify on the same row", async () => {
  const tool = "edit_routeros_item",
    menu = "/ip/firewall/filter";
  const args = {
    menu,
    id: "*A",
    confirm_target: `${menu} *A`,
    properties: { comment: '"; $test\n[:put 1]' },
  };
  for (const patch of [
    { confirm_target: `${menu} *B` },
    { unset: ["comment"] },
    { properties: { comment: false } },
    { properties: {} },
  ]) {
    expect(await run(tool, { ...args, ...patch })).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("true\r\n").mockResolvedValueOnce("true");
  expect(await run(tool, args)).toContain("verified");
  const script = command.mock.calls[0]![0];
  expect(script).toContain("comment numbers=*A comment=$newLabel");
  expect(script.match(/find where \.id=\*A/g)).toHaveLength(2);
  expect(script).toContain("get number=*A value-name=comment");
  expect(script).not.toContain("\n");
  expect(script).toContain(String.raw`\$test`);
  expect(await run(tool, { ...args, properties: { comment: "" } })).toContain("verified");
  expect(command.mock.calls[1]![0]).toContain(':local newLabel ""');
  for (const raw of ["", "false", "failure: row changed", "true\nfalse"]) {
    command.mockResolvedValueOnce(raw);
    expect(await run(tool, args)).toMatch(/^Error:/);
  }
  command.mockRejectedValueOnce(new Error("lost response"));
  expect(await run(tool, args)).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(7);
});

test("row edits reject stale IDs, selectors, credentials and script hooks", async () => {
  const base = { menu: "/ip/dhcp-server", id: "*A", confirm_target: "/ip/dhcp-server *A" };
  for (const properties of [
    { numbers: "*B" },
    { password: "x" },
    { "lease-script": "x" },
    { "copy-from": "*A" },
    { name: "test", bogus: true },
  ])
    expect(await run("edit_routeros_item", { ...base, properties })).toMatch(/^Error/);
  const properties = { comment: "lab" };
  expect(await run("edit_routeros_item", { ...base, id: "*B", properties })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("edit_routeros_item", { ...base, properties })).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
});
test("property values are quoted and a failed post-check is explicit", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  const result = await run("edit_routeros_item", {
    menu: "/ip/arp",
    id: "*3",
    confirm_target: "/ip/arp *3",
    properties: { comment: "example; $var" },
  });
  expect(result).toContain("Refresh");
  expect(command.mock.calls[1]?.[0]).toContain('comment="example; \\$var"');
});

test("7.26 creation requirements refer to accepted fields and never constrain partial edits", async () => {
  for (const [menu, required] of Object.entries(requiredOnCreate)) {
    const preview = JSON.parse((await run("add_routeros_item", { menu })) as string);
    expect(preview.required_on_create_7_26, menu).toEqual(required.split(" "));
    expect([...preview.values, ...preview.switches], menu).toEqual(
      expect.arrayContaining(required.split(" ")),
    );
  }
  const menu = "/cmr/layout/link";
  expect(JSON.parse((await run("edit_routeros_item", { menu })) as string)).not.toHaveProperty(
    "required_on_create_7_26",
  );
  const info = await run("describe_routeros_fields", { operation: "add", menu, field: "node1" });
  expect(JSON.parse(info as string).fields[0].required_on_create_7_26).toBe(true);
  expect(command).not.toHaveBeenCalled();
});

test("hardware switch menus separate settings, row changes and creation", async () => {
  const qos = "/interface/ethernet/switch/qos";
  const menu = `${qos}/profile`;
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { name: "voice", dscp: 46, pcp: 5, "traffic-class": 5, automap: false },
    }),
  ).toContain("verified");
  expect(command.mock.calls[0]?.[0]).toBe(
    ":put [/interface ethernet switch qos profile add name=voice dscp=46 pcp=5 traffic-class=5 automap=no]",
  );
  command.mockClear();
  for (const field of ["hw-id", "profile", "trust-l2"]) {
    expect(
      await run("add_routeros_item", { menu, confirm_menu: menu, properties: { [field]: 1 } }),
    ).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
});

test("EVPN validates exact instances and list syntax before creating bundles", async () => {
  const menu = "/routing/bgp/evpn";
  const add = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  expect(await add({ vni: 1010 })).toContain("instance");
  for (const rd of [
    "1:2:3",
    "1.2:65536",
    "1L:65536",
    "65536:65536",
    "192.0.2.1:65536",
    "1:4294967296",
    "4294967296:1",
    "1:2,2:3",
  ]) {
    expect(await add({ instance: "lab", rd })).toContain("Error: rd");
  }
  expect(await add({ instance: "lab", "export.route-targets": "65011:2,1.3:65536" })).toContain(
    "Error: export.route-targets",
  );
  for (const vni of ["0012", "1,", "1--2", "0x100000000", "11-10", "-1", 4294967296, "12,13.4"]) {
    expect(await add({ instance: "lab", vni, disabled: true })).toContain("Error: vni");
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await add({ instance: "la", vni: 10 })).toContain("exact");
  for (const vni of ["1010-1020", "1,2", "0x11-0x13,4294967295"]) {
    command.mockResolvedValueOnce("1");
    expect(await add({ instance: "lab", vni })).toContain(
      "rd, import.route-targets, export.route-targets",
    );
  }
  expect(command).toHaveBeenCalledTimes(4);
  for (const properties of [
    { vni: 1010 },
    { vni: "1010-1010" },
    {
      vni: "0x11-0x12",
      rd: "65535:4294967295",
      "import.route-targets": "65535L:321,1.2:10,0xFFFFFFFF:1",
      "export.route-targets": "0x5:0x5",
    },
    { vni: "1010-1020", disabled: true },
    {
      vni: "1010-1020",
      rd: "192.0.2.1:1",
      "import.route-targets": "65011:1,65011:2",
      "export.route-targets": "65011:3",
    },
  ]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1");
    expect(await add({ instance: "lab", ...properties })).toContain("verified *F");
  }
});

test("EVPN partial changes account for inherited targets, explicit unsets and the selected ID", async () => {
  const menu = "/routing/bgp/evpn";
  const args = { menu, id: "*A", confirm_target: `${menu} *A` };
  const row = {
    ".id": "*A",
    vni: ["1010-1020"],
    rd: "65011:1",
    "import.route-targets": ["65011:2"],
    "export.route-targets": ["65011:3"],
  };
  command.mockResolvedValueOnce(JSON.stringify([row]));
  expect(await run("edit_routeros_item", { ...args, unset: ["rd"] })).toContain("Supply rd");
  command.mockResolvedValueOnce(JSON.stringify([{ ...row, ".id": "*B" }]));
  expect(await run("edit_routeros_item", { ...args, properties: { disabled: false } })).toContain(
    "Could not verify",
  );
  command.mockResolvedValueOnce(JSON.stringify([{ ...row, rd: undefined, disabled: true }]));
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { "copy-from": "*A", name: "copy", disabled: false },
    }),
  ).toContain("Supply rd");
  expect(command).toHaveBeenCalledTimes(3);
  command
    .mockResolvedValueOnce(JSON.stringify([row]))
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(
    await run("edit_routeros_item", { ...args, properties: { vni: 1010 }, unset: ["rd"] }),
  ).toContain("accepted");
});

test("add selectors never become editable or resettable fields", () => {
  for (const fields of [rowEditFields, rowSetFields, resetFields])
    for (const spec of Object.values(fields))
      expect(Object.values(spec).join(" ")).not.toMatch(/\b(copy-from|place-before)\b/);
});
test("all creation menus discover their own fields and check the returned stable ID", async () => {
  for (const [menu, spec] of Object.entries(rowAddFields)) {
    command.mockClear();
    const preview = await run("add_routeros_item", { menu });
    expect(JSON.parse(preview as string).menu).toBe(menu);
    expect(command).not.toHaveBeenCalled();
    const subvolume = menu === "/disk/btrfs/subvolume";
    const transfer = menu === "/disk/btrfs/transfer";
    const { properties, expected } = transfer
      ? {
          properties: {
            type: "send",
            fs: "data",
            "send-subvolumes": "sub",
            file: "disk1/out.send",
          },
          expected: "type=send fs=data send-subvolumes=sub file=disk1/out.send",
        }
      : subvolume
        ? { properties: { fs: "data", name: "sub" }, expected: "fs=data name=sub" }
        : menu === "/ip/hotspot"
          ? { properties: { interface: "bridge1" }, expected: "interface=bridge1" }
          : menu === "/system/ntp/client/servers"
            ? { properties: { address: "192.0.2.1" }, expected: "address=192.0.2.1" }
            : menu === "/ip/hotspot/walled-garden"
              ? { properties: { "dst-host": "portal.test" }, expected: "dst-host=portal.test" }
              : sample(menu, spec);
    expect(cliToolForQuery(`${menu}/add`)).toBe("add_routeros_item");
    const find = "/disk btrfs subvolume find where fs=data and fullname=sub";
    if (menu === "/ip/dhcp-server/matcher") command.mockResolvedValueOnce("0");
    if (menu === "/routing/bgp/evpn") command.mockResolvedValueOnce("1");
    if (menu === "/routing/bgp/vpn") command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
    if (subvolume) command.mockResolvedValueOnce("0").mockResolvedValueOnce("*E");
    if (menu === vtepMenu) command.mockResolvedValueOnce("ipv4");
    if (transfer || mappingRows.includes(menu)) command.mockResolvedValueOnce("0");
    if (menu === provider || menu === "/ip/kid-control/device") command.mockResolvedValueOnce("1");
    if (menu === "/interface/macsec") command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
    if (menu === "/mpls/traffic-eng/interface") command.mockResolvedValueOnce("*2");
    if (menu === "/interface/mesh/port")
      command.mockResolvedValueOnce("*2").mockResolvedValueOnce("*5");
    if (menu === "/routing/gmp") command.mockResolvedValueOnce('{"*1":"ether1"}');
    if (menu === "/routing/igmp-proxy/mfc") command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    if (
      bgpRows.includes(menu) ||
      menu === provider ||
      menu === "/routing/ospf/static-neighbor" ||
      menu.startsWith("/routing/filter/community") ||
      dudeCases.some(([path]) => path === menu) ||
      checkedIpRows.includes(menu) ||
      ipsecRows.includes(menu) ||
      menu.startsWith("/openflow") ||
      menu === "/ip/socksify" ||
      menu.startsWith("/interface/macsec")
    )
      command.mockResolvedValueOnce("1");
    if (
      menu === "/system/console" ||
      menu === "/ip/dns/forwarders" ||
      menu === "/interface/mesh" ||
      mplsRules.includes(menu)
    )
      command.mockResolvedValueOnce("found\nv=false");
    if (menu === "/system/ntp/client/servers") command.mockResolvedValueOnce("found\nv=192.0.2.1");
    if (menu === "/interface/mesh/port") command.mockResolvedValueOnce("found\nv=true");
    if (menu === "/mpls/traffic-eng/interface") command.mockResolvedValueOnce("found\nv=ether2");
    if (menu === "/mpls/traffic-eng/path") command.mockResolvedValueOnce("found\nv=stage");
    if (menu === "/mpls/traffic-eng/tunnel")
      command.mockResolvedValueOnce("found\nv=east\nv=192.0.2.1");
    if (iotReadback.includes(menu) || wirelessReadback.includes(menu))
      command.mockResolvedValueOnce(`found\nv=${Object.values(properties).join("\nv=")}`);
    if (transfer) command.mockResolvedValueOnce("done");
    expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toContain(
      "verified *F",
    );
    const path = `/${menu.slice(1).replaceAll("/", " ")}`;
    expect(command.mock.calls.map(([text]) => text)).toEqual([
      ...(menu === "/routing/gmp"
        ? [expect.stringContaining(":local wanted")]
        : menu === "/routing/igmp-proxy/mfc"
          ? ["/interface print count-only where name=ether1"]
          : []),
      ...(menu === "/ip/dhcp-server/matcher"
        ? ["/ip dhcp-server print count-only where name=all"]
        : []),
      ...(menu === vtepMenu ? [vtepParent] : []),
      ...(menu === "/routing/bgp/vpn"
        ? [
            '/routing bgp instance print count-only where name="lab"',
            '/ip vrf print count-only where name="blue"',
          ]
        : []),
      ...(menu === "/routing/bgp/evpn"
        ? ['/routing bgp instance print count-only where name="lab"']
        : []),
      ...(transfer ? ["/file print count-only where name=disk1/out.send"] : []),
      ...(menu === provider
        ? ["/certificate print count-only where name=lab-cert and private-key=yes"]
        : []),
      ...(menu === "/interface/macsec"
        ? [
            '/interface ethernet print count-only where name="ether3" and !slave',
            '/interface macsec print count-only where interface="ether3"',
          ]
        : []),
      ...(menu === "/ip/kid-control/device"
        ? ["/ip kid-control print count-only where name=lab"]
        : []),
      ...(mappingRows.includes(menu) ? [`${path} print count-only where interface=ether2`] : []),
      ...(menu === "/mpls/traffic-eng/interface"
        ? [":put [/interface find where name=ether2]"]
        : []),
      ...(menu === "/interface/mesh/port"
        ? [
            ":put [/interface find where name=ether2]",
            ":put [/interface mesh find where name=stage]",
          ]
        : []),
      ...(subvolume ? [`:put [:len [${find}]]`] : []),
      `:put [${path} add ${expected}]`,
      ...(subvolume ? [`:put [${find}]`] : []),
      `${path} print count-only where .id=*F`,
      ...(bgpRows.includes(menu) ? [expect.stringContaining('get number=$".id" value-name=')] : []),
      ...(menu === "/ip/socksify"
        ? [`${path} print count-only where .id=*F and !dynamic and disabled=yes and name=lab`]
        : []),
      ...(menu.startsWith("/routing/filter/community")
        ? [
            `${path} print count-only where .id=*F and ([:tostr $"list"]="lab") and ([:tostr $"communities"]="") and ([:tostr $"regexp"]="abc")`,
          ]
        : []),
      ...(menu === provider ||
      menu === "/routing/ospf/static-neighbor" ||
      dudeCases.some(([path]) => path === menu) ||
      checkedIpRows.includes(menu) ||
      ipsecRows.includes(menu) ||
      menu.startsWith("/openflow")
        ? [
            menu === "/routing/gmp"
              ? expect.stringContaining(':tostr $"groups"')
              : menu === "/routing/igmp-proxy/mfc"
                ? expect.stringContaining("and !dynamic and group=239.1.1.1")
                : `${path} print count-only where .id=*F and ${menu === "/ipv6/nd/proxy" ? "!disabled" : expected.replaceAll(" ", " and ")}`,
          ]
        : []),
      ...(menu.startsWith("/interface/macsec")
        ? [`${path} print count-only where .id=*F and ${expected.replace(" ", " and ")}`]
        : []),
      ...(menu.startsWith("/interface/mesh") || menu === "/system/ntp/client/servers"
        ? [expect.stringContaining(`${path} find where .id=*F and !dynamic`)]
        : []),
      ...(menu === "/system/console" ||
      iotReadback.includes(menu) ||
      wirelessReadback.includes(menu) ||
      menu === "/ip/dns/forwarders" ||
      menu.startsWith("/mpls/traffic-eng/") ||
      mplsRules.includes(menu)
        ? [expect.stringContaining(`${path} find where .id=*F`)]
        : []),
      ...(transfer ? [":put [/disk btrfs transfer get number=*F value-name=status]"] : []),
    ]);
  }
});
test.each(["wireless-802.11", 0, "0x11", 2147483647])(
  "HotSpot edits send NAS port type %s unchanged",
  async (value) => {
    const menu = "/ip/hotspot/profile";
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { "nas-port-type": value },
      }),
    ).toContain("accepted");
    expect(command.mock.calls[1][0]).toBe(
      `/ip hotspot profile set numbers=*A nas-port-type=${value}`,
    );
  },
);

test.each([
  [
    "/ip/hotspot/profile",
    "nas-port-type",
    "add",
    "add_routeros_item",
    "2147483647",
    [-1, "other", 2147483648, "0xffffffff", 1.5],
  ],
  [
    "/ip/hotspot/profile",
    "nas-port-type",
    "set",
    "edit_routeros_item",
    "2147483647",
    [-1, "other", 2147483648],
  ],
  [
    "/ip/tftp/settings",
    "max-block-size",
    "set",
    "configure_routeros_settings",
    "65536",
    [511, "65537", "0x10001", "abc", 1000.5],
  ],
] as const)(
  "numeric presets on %s for %s %s are not exhaustive",
  async (menu, field, operation, tool, maximum, invalid) => {
    const info = await run("describe_routeros_fields", { menu, field, operation });
    const [detail] = JSON.parse(info as string).fields;
    expect(detail.enum).toBeUndefined();
    expect(detail.input_hint).toContain(maximum);
    const target =
      tool === "edit_routeros_item"
        ? { id: "*A", confirm_target: `${menu} *A` }
        : { confirm_menu: menu };
    for (const value of invalid) {
      expect(await run(tool, { menu, ...target, properties: { [field]: value } })).toContain(
        detail.input_hint,
      );
    }
    expect(command).not.toHaveBeenCalled();
  },
);
test.each([512, "1024", "0x400", 65536])("accepts TFTP block size %s", async (value) => {
  const menu = "/ip/tftp/settings";
  command.mockResolvedValueOnce("");
  expect(
    await run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { "max-block-size": value },
    }),
  ).toContain("accepted");
  expect(command.mock.calls[0][0]).toBe(`/ip tftp settings set max-block-size=${value}`);
});
test("server rate limits require an enabled hotspot queue on create or edit", async () => {
  const menu = "/ip/hotspot/profile",
    properties = { "rate-limit": "5M/5M" };
  const edit = { menu, id: "*A", confirm_target: `${menu} *A`, properties };
  expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toContain(
    "install-hotspot-queue=true",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run("edit_routeros_item", edit)).toContain("install-hotspot-queue=true");
  expect(command.mock.calls[1][0]).toBe(
    "/ip hotspot profile print count-only where .id=*A and install-hotspot-queue=yes",
  );
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("edit_routeros_item", edit)).toContain("accepted");
  expect(command.mock.calls[4][0]).toBe("/ip hotspot profile set numbers=*A rate-limit=5M/5M");
});

test("HotSpot creation rejects missing matches, blank interfaces and MAC authentication secrets", async () => {
  const menu = "/ip/hotspot";
  const preview = JSON.parse((await run("add_routeros_item", { menu })) as string);
  expect(preview.required_on_create_7_26).toEqual(["interface"]);
  const add = (path: string, properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu: path, confirm_menu: path, properties });
  expect(await add(menu, { interface: " " })).toContain("interface");
  expect(await add("/ip/hotspot/profile", { "mac-auth-password": "secret" })).toContain(
    "unavailable",
  );
  expect(await add("/ip/hotspot/walled-garden", { action: "allow", comment: "test" })).toContain(
    "match condition",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await add("/ip/hotspot/walled-garden", { disabled: true })).toContain("verified");
});

test("RouterBOARD buttons expose saved script bindings and certificate settings exclude trust overrides", async () => {
  for (const button of ["mode", "reset", "wps"]) {
    const menu = `/system/routerboard/${button}-button`;
    const preview = JSON.parse((await run("configure_routeros_settings", { menu })) as string);
    expect(preview.values).toEqual(["hold-time", "on-event"]);
    for (const operation of ["set", "edit"]) {
      const field = JSON.parse(
        (await run("describe_routeros_fields", { menu, operation, field: "on-event" })) as string,
      ).fields[0];
      expect(field.input_hint).toContain("confirm_scripts");
      expect(field.type).toBe("string");
    }
    expect(preview.switches).toEqual(["enabled"]);
  }
  const menu = "/certificate/settings";
  const preview = JSON.parse((await run("configure_routeros_settings", { menu })) as string);
  expect(preview.values).toEqual(["crl-store"]);
  expect(preview.switches).toEqual(["crl-download", "crl-use"]);
  expect(command).not.toHaveBeenCalled();
});
const boot = (properties: Record<string, unknown>, confirm_routerboot = true) =>
  run("configure_routeros_settings", {
    menu: bootMenu,
    confirm_menu: bootMenu,
    confirm_routerboot,
    properties,
  });
function bootProbe(keys: string[], allowed = "true") {
  command
    .mockResolvedValueOnce(["self set cmd", ...keys.map((k) => `child ${k} arg`)].join("\n"))
    .mockResolvedValueOnce(allowed);
}
const completionOf = (value: string) => JSON.stringify([{ type: "completion", completion: value }]);
test.each([
  [
    {
      "boot-device": "nand-only",
      "boot-protocol": "bootp",
      "boot-os": "router-os",
      "etherboot-port": "ether2",
    },
    "boot-device=nand-only boot-protocol=bootp boot-os=router-os etherboot-port=ether2",
    ["nand-only"],
  ],
  [
    { "preboot-etherboot": "9s", "preboot-etherboot-server": "192.168.99.100" },
    "preboot-etherboot=9s preboot-etherboot-server=192.168.99.100",
    [],
  ],
  [
    { "preboot-etherboot": "disabled", "preboot-etherboot-server": "any" },
    "preboot-etherboot=disabled preboot-etherboot-server=any",
    [],
  ],
  [
    { "reformat-hold-button": "1m", "reformat-hold-button-max": "65s" },
    "reformat-hold-button=1m reformat-hold-button-max=65s",
    [],
  ],
  [
    { "preferred-architecture": "arm64", "gpio-function": "", "cpu-mode": "power-save" },
    'preferred-architecture=arm64 gpio-function="" cpu-mode=power-save',
    [],
  ],
  [
    { "cpu-frequency": "auto", "memory-frequency": "1066DDR", "memory-data-rate": "800MHz" },
    "cpu-frequency=auto memory-frequency=1066DDR memory-data-rate=800MHz",
    ["auto", "1066DDR", "800MHz"],
  ],
  [
    {
      "disable-pci": false,
      "force-backup-booter": true,
      "enable-jumper-reset": false,
      "regulatory-domain-ce": true,
    },
    "disable-pci=no force-backup-booter=yes enable-jumper-reset=no regulatory-domain-ce=yes",
    [],
  ],
  [{ "protected-routerboot": "enabled" }, "protected-routerboot=enabled", []],
  [{ "baud-rate": "off" }, "baud-rate=off", ["off"]],
] as const)(
  "checks device support and RouterBOOT readback for %j",
  async (properties, expected, choices) => {
    bootProbe(Object.keys(properties));
    for (const value of choices) command.mockResolvedValueOnce(completionOf(value));
    const saved = Object.fromEntries(
      Object.entries(properties).map(([k, v]) => [
        k,
        v === "1m" ? "00:01:00" : v === false ? "no" : v,
      ]),
    );
    command.mockResolvedValueOnce("").mockResolvedValueOnce(JSON.stringify(saved));
    expect(await boot(properties)).toContain("verified");
    expect(command.mock.calls[0]![0]).toContain("system,routerboard,settings,set");
    expect(command.mock.calls[1]![0]).toContain("device-mode get routerboard");
    expect(command.mock.calls.at(-2)![0]).toBe(`/system routerboard settings set ${expected}`);
    expect(command.mock.calls.at(-1)![0]).toContain("/system routerboard settings print as-value");
    expect(command).toHaveBeenCalledTimes(4 + choices.length);
  },
);
test("only auto-upgrade can skip RouterBOARD device mode and its stored value must match", async () => {
  command
    .mockResolvedValueOnce("self set cmd\nchild auto-upgrade arg")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('[{"auto-upgrade":false}]');
  expect(await boot({ "auto-upgrade": true }, false)).toContain("unconfirmed");
  expect(command.mock.calls[1]?.[0]).toBe("/system routerboard settings set auto-upgrade=yes");
  bootProbe(["auto-upgrade", "silent-boot"], "false");
  expect(await boot({ "auto-upgrade": true, "silent-boot": true }, false)).toContain("device-mode");
  expect(command).toHaveBeenCalledTimes(5);
});

test("RouterBOOT reset repeats firmware controls, verifies the same board choices and never reboots", async () => {
  const properties = {
    "auto-upgrade": false,
    "baud-rate": 115200,
    "boot-delay": "2s",
    "boot-device": "nand-only",
    "boot-os": "router-os",
    "boot-protocol": "bootp",
    "cpu-frequency": "auto",
    "disable-pci": false,
    "enable-jumper-reset": true,
    "enter-setup-on": "any-key",
    "etherboot-port": "ether1",
    "force-backup-booter": false,
    "gpio-function": "serial1",
    "init-delay": "0s",
    "preboot-etherboot": "disabled",
    "preboot-etherboot-server": "any",
    "preferred-architecture": "arm64",
    "protected-routerboot": "disabled",
    "reformat-hold-button": "20s",
    "reformat-hold-button-max": "10m",
    "silent-boot": true,
    "cpu-mode": "power-save",
    "memory-frequency": "1066DDR",
    "memory-data-rate": "800MHz",
    "regulatory-domain-ce": true,
  };
  const request = { menu: bootMenu, confirm_routerboot: true, properties };
  const reset = (patch = {}) => run("reset_routeros_properties", { ...request, ...patch });
  const change = (patch: Record<string, unknown>) =>
    reset({ properties: { ...properties, ...patch } });
  expect(await reset({ confirm_routerboot: false })).toContain("confirm_routerboot");
  expect(await reset({ properties: {} })).toContain("Repeat all");
  expect(await change({ "protected-routerboot": "enabled" })).toContain("separately");
  expect(await change({ "preboot-etherboot": "1s" })).toContain("unicast");
  expect(await change({ "reformat-hold-button": "11m" })).toContain("both reformat");
  expect(command).not.toHaveBeenCalled();
  const saved: Record<string, unknown> = {
    ...properties,
    "silent-boot": false,
    "gpio-function": ["serial1"],
    "reformat-hold-button": "00:00:20",
  };
  const fields = Object.keys(properties);
  let mode = "yes",
    writes = 0,
    mismatch = false;
  command.mockImplementation(async (text) => {
    if (text.includes("request=child")) {
      expect(text).toContain("system,routerboard,settings,reset");
      return ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
    }
    if (text.includes("device-mode get routerboard")) return mode;
    if (text.includes("request=completion")) {
      const key = text.match(/settings reset ([a-z-]+)=/)?.[1];
      if (!key) throw new Error("Expected reset completion");
      return completionOf(String(saved[key]));
    }
    if (text.includes("/system routerboard settings print as-value"))
      return JSON.stringify([saved]);
    if (text.startsWith("/system routerboard settings reset ")) {
      writes++;
      if (writes === 2) {
        saved["silent-boot"] = true;
        return "physical confirmation pending";
      }
      if (!mismatch) saved["silent-boot"] = true;
      return "";
    }
    throw new Error("Unexpected command");
  });
  const info = JSON.parse(
    z.string().parse(
      await run("describe_routeros_fields", {
        menu: bootMenu,
        operation: "reset",
        field: "boot-device",
        live: true,
      }),
    ),
  );
  expect(info.fields[0]).toMatchObject({ advertised: true, enum: ["nand-only"] });
  expect(info.fields[0].input_hint).toContain("confirm_routerboot");
  mode = "no";
  expect(await reset()).toContain("device-mode");
  mode = "yes";
  expect(await change({ "cpu-frequency": "2000MHz" })).toContain("did not advertise");
  expect(await change({ "reformat-hold-button": "25s" })).toContain("current reformat");
  saved["protected-routerboot"] = "enabled";
  expect(await reset()).toContain("unprotected");
  saved["protected-routerboot"] = "disabled";
  fields.push("future-setting");
  expect(await reset()).toContain("additional settings");
  fields.pop();
  expect(await reset({ properties: { "silent-boot": true } })).toContain("Repeat all");
  const plan = JSON.parse(z.string().parse(await reset()));
  expect(plan.warning).toContain("physical recovery");
  expect(plan.command).not.toContain("numbers=");
  for (const [key, value] of Object.entries(properties))
    expect(plan.command.split(" ")).toContain(
      `${key}=${typeof value === "boolean" ? (value ? "yes" : "no") : value}`,
    );
  const apply = { confirm_target: plan.confirm_target };
  saved["boot-delay"] = "3s";
  expect(await reset(apply)).toContain("changed");
  saved["boot-delay"] = "2s";
  expect(writes).toBe(0);
  mismatch = true;
  expect(await reset(apply)).toContain("unconfirmed");
  expect(writes).toBe(1);
  mismatch = false;
  expect(await reset(apply)).toContain("unconfirmed");
  expect(writes).toBe(2);
  saved["silent-boot"] = false;
  expect(await reset(apply)).toContain("verified");
  expect(writes).toBe(3);
  expect(
    command.mock.calls.some(
      ([s]) => s.includes("/system reboot") || s.includes("device-mode update"),
    ),
  ).toBe(false);
});

test("RouterBOOT rejects unconfirmed changes, open preboot and invalid reformat windows before device I/O", async () => {
  expect(await boot({ "baud-rate": "off" }, false)).toContain("confirm_routerboot");
  expect(await boot({ "boot-os": "swos" }, false)).toContain("confirm_routerboot");
  for (const properties of [
    { "preboot-etherboot": "9s" },
    { "preboot-etherboot-server": "any" },
    { "preboot-etherboot": "9s", "preboot-etherboot-server": "any" },
    { "preboot-etherboot": "31s", "preboot-etherboot-server": "192.0.2.1" },
    { "preboot-etherboot": "0.5s", "preboot-etherboot-server": "192.0.2.1" },
    { "preboot-etherboot-server": "224.0.0.1" },
    { "preboot-etherboot-server": "0.0.0.0" },
    { "reformat-hold-button": "5s" },
    { "reformat-hold-button": "4s", "reformat-hold-button-max": "20s" },
    { "reformat-hold-button": "20s", "reformat-hold-button-max": "20s" },
    { "reformat-hold-button": "5s", "reformat-hold-button-max": "11m" },
    { "protected-routerboot": "enabled", "boot-device": "nand-only" },
  ])
    expect(await boot(properties)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("RouterBOOT discovery and writes use model-specific completions and reject missing capabilities", async () => {
  const field = "cpu-frequency";
  command
    .mockResolvedValueOnce("self set cmd\nchild cpu-frequency arg")
    .mockResolvedValueOnce(completionOf("auto"));
  const info = JSON.parse(
    (await run("describe_routeros_fields", {
      menu: bootMenu,
      operation: "set",
      field,
      live: true,
    })) as string,
  );
  expect(info.fields[0]).toMatchObject({ advertised: true, enum: ["auto"] });
  expect(info.fields[0].input_hint).toContain("confirm_routerboot");
  expect(command.mock.calls[1]![0]).toContain("/system routerboard settings set cpu-frequency=");
  command.mockResolvedValueOnce("self set cmd\nchild boot-protocol arg");
  expect(await boot({ [field]: "auto" })).toContain("fields");
  bootProbe([field], "false");
  expect(await boot({ [field]: "auto" })).toContain("device-mode");
  bootProbe([field]);
  command.mockResolvedValueOnce(completionOf("auto"));
  expect(await boot({ [field]: "3000MHz" })).toContain("did not advertise");
  expect(command).toHaveBeenCalledTimes(8);
});
test("RouterBOOT reports physical confirmation and silent or ambiguous writes without retry", async () => {
  bootProbe(["protected-routerboot"]);
  command
    .mockResolvedValueOnce("press button within 60 seconds")
    .mockResolvedValueOnce('{"protected-routerboot":"disabled"}');
  expect(await boot({ "protected-routerboot": "enabled" })).toContain("60 seconds");
  bootProbe(["boot-os"]);
  command.mockResolvedValueOnce("").mockResolvedValueOnce('{"boot-os":"router-os"}');
  expect(await boot({ "boot-os": "swos" })).toContain("unconfirmed");
  bootProbe(["etherboot-port"]);
  command.mockRejectedValueOnce(new Error("disconnected"));
  expect(await boot({ "etherboot-port": "ether2" })).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(11);
});
const buttonArgs = "self set cmd\nchild enabled arg\nchild hold-time arg\nchild on-event arg";
test.each(["mode", "reset", "wps"])(
  "RouterBOARD %s button verifies a saved binding and the effective interval",
  async (button) => {
    const menu = `/system/routerboard/${button}-button`;
    const path = `/system routerboard ${button}-button`;
    const apply = (properties: Record<string, unknown>) =>
      run("configure_routeros_settings", {
        menu,
        confirm_menu: menu,
        properties,
        confirm_scripts: true,
      });
    command
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("ftp;reboot;read;write;test;romon")
      .mockResolvedValueOnce(buttonArgs)
      .mockResolvedValueOnce("true")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("true")
      .mockResolvedValueOnce("3s..5s");
    expect(await apply({ "on-event": "dark-mode", "hold-time": "3..5", enabled: true })).toContain(
      "verified",
    );
    expect(command.mock.calls[0]![0]).toContain("name=dark-mode and dont-require-permissions=no");
    expect(command.mock.calls[1]![0]).toContain("get number=*F value-name=policy");
    expect(command.mock.calls[2]![0]).toContain(`system,routerboard,${button}-button,set`);
    expect(command.mock.calls[3]![0]).toContain(`${path} print as-value`);
    expect(command.mock.calls[4]![0]).toBe(
      `${path} set on-event=dark-mode hold-time=3..5 enabled=yes`,
    );
    expect(command.mock.calls[5]![0]).toContain(`[${path} get value-name=on-event]]="dark-mode"`);
    expect(command.mock.calls[5]![0]).toContain(`[${path} get enabled]=true`);
    command
      .mockResolvedValueOnce(buttonArgs)
      .mockResolvedValueOnce("true")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("true")
      .mockResolvedValueOnce("00:00:00..00:01:00");
    expect(await apply({ "on-event": "", "hold-time": "0s..1m", enabled: false })).toContain(
      "verified",
    );
    expect(command.mock.calls[9]![0]).toBe(`${path} set on-event="" hold-time=0s..1m enabled=no`);
  },
);
test("buttons reject invalid ranges, inline scripts, excess privileges and absent hardware before writing", async () => {
  const menu = "/system/routerboard/reset-button";
  const apply = (properties: Record<string, unknown>, confirm_scripts = false) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties, confirm_scripts });
  for (const hold of ["5..3", "0s..61s", "1..2..3", "0s..", "-1..1", "1s", false])
    expect(await apply({ "hold-time": hold })).toContain("hold-time");
  expect(await apply({ "on-event": ":log info test" }, true)).toContain("on-event");
  expect(await apply({ "on-event": "dark-mode" })).toContain("confirm_scripts");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("read,policy");
  expect(await apply({ "on-event": "dark-mode" }, true)).toContain("policy");
  command.mockResolvedValueOnce("self set cmd\nchild enabled arg");
  expect(await apply({ "on-event": "" })).toContain("support");
  command.mockResolvedValueOnce(buttonArgs).mockResolvedValueOnce("false");
  expect(await apply({ enabled: true })).toContain("support");
  expect(command).toHaveBeenCalledTimes(5);
  command
    .mockResolvedValueOnce(buttonArgs)
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("false");
  expect(await apply({ "on-event": "" })).toContain("unconfirmed");
  command
    .mockResolvedValueOnce(buttonArgs)
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1s..4s");
  expect(await apply({ "hold-time": "1..3" })).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(13);
});
test("no creation on missing confirmation or foreign selectors, no retry after unexpected output", async () => {
  const menu = "/ip/dns/forwarders";
  const base = {
    menu,
    confirm_menu: menu,
    properties: { name: "lab", "dns-servers": "192.0.2.1" },
  };
  for (const properties of [
    {},
    { "copy-from": "*C" },
    { numbers: "*F" },
    { name: "x", script: "abc" },
  ]) {
    expect(await run("add_routeros_item", { ...base, properties })).toMatch(/^Error/);
  }
  expect(await run("add_routeros_item", { ...base, confirm_menu: "/other" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const reply of ["", "failure: exists", "*A;", "*A *B"]) {
    command.mockResolvedValueOnce(reply);
    expect(await run("add_routeros_item", base)).toMatch(/^Error/);
  }
  expect(command).toHaveBeenCalledTimes(4);
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("0");
  expect(await run("add_routeros_item", base)).toContain("unconfirmed");
});

test.each([
  ["/file/sync", "password"],
  ["/app", "yaml"],
  ["/ip/smb/users", "password"],
  ["/snmp/community", "write-access"],
  ["/interface/wifi/security/multi-passphrase", "passphrase"],
  ["/tool/traffic-generator/raw-packet-template", "data"],
  ["/tool/calea", "intercept-ip"],
  ["/ip/firewall/calea", "disabled"],
  ["/interface/bridge/calea", "action"],
])("restricted edit %s excludes %s", async (menu, key) => {
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { [key]: "blocked" },
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["/user-manager/payment", "trans-status"],
  ["/system/keymat-provider", "hkdf-secret"],
  ["/iot/modbus/security-rules", "copy-from"],
])("creation in %s excludes %s", async (menu, key) => {
  expect(
    await run("add_routeros_item", { menu, confirm_menu: menu, properties: { [key]: "blocked" } }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

test("wireless diagnostic settings cannot enable streaming or payload collection", async () => {
  const menu = "/interface/wireless/sniffer";
  const set = (properties: Record<string, unknown>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  for (const properties of [
    { "streaming-enabled": true },
    { "streaming-enabled": "no" },
    { "streaming-server": "192.0.2.1", "streaming-enabled": false },
    { "streaming-server": "0.0.0.0" },
    { "only-headers": false },
    { "file-name": "capture" },
    { "file-name": false },
    { "multiple-channels": true },
    { "streaming-max-rate": 100 },
    { "streaming-enabled": false, "streaming-max-rate": 4294967296 },
    { "file-limit": 50 },
    { "file-limit": 9, "file-name": "" },
    { "memory-limit": 9 },
    { "memory-limit": "10k" },
  ])
    expect(await set(properties)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const safe = {
    "only-headers": true,
    "file-name": "",
    "streaming-enabled": false,
    "multiple-channels": false,
    "file-limit": 10,
    "memory-limit": "14",
    "streaming-max-rate": 7,
    "streaming-server": "0.0.0.0",
  };
  const snapshot =
    "only-headers: yes\r\nfile-name:   \r\nstreaming-enabled: no\r\nmultiple-channels: no\r\nfile-limit: 10\r\nmemory-limit: 14\r\nstreaming-max-rate: 7\r\nstreaming-server: 0.0.0.0";
  for (const saved of [
    snapshot.replace("file-name:", "omitted:"),
    snapshot.replace("only-headers: yes", "only-headers: no"),
    snapshot.replace("file-limit: 10", "file-limit: 11"),
  ]) {
    command.mockResolvedValueOnce("").mockResolvedValueOnce(saved);
    expect(await set(safe)).toContain("unconfirmed");
  }
  command.mockResolvedValueOnce("").mockResolvedValueOnce(snapshot);
  expect(await set(safe)).toContain("verified");
  expect(command.mock.calls.at(-2)?.[0]).toContain(
    'only-headers=yes file-name="" streaming-enabled=no multiple-channels=no',
  );
});

test.each(["/interface/wireless/sniffer", "/interface/wireless/snooper"])(
  "%s verifies exact 10ms dwell times via text",
  async (menu) => {
    const set = (value: string | number) =>
      run("configure_routeros_settings", {
        menu,
        confirm_menu: menu,
        properties: { "channel-time": value },
      });
    for (const value of ["241ms", "9ms", "0.001s", "42949672.96s", "abc", -1])
      expect(await set(value)).toContain("10ms");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("").mockResolvedValueOnce("channel-time: 240ms");
    expect(await set("250ms")).toContain("unconfirmed");
    command.mockResolvedValueOnce("").mockResolvedValueOnce("channel-time: 250ms");
    expect(await set("0.25s")).toContain("verified");
    expect(command.mock.calls.at(-1)?.[0]).toBe(`/${menu.slice(1).replaceAll("/", " ")} print`);
  },
);

test("wireless field exceptions are scoped to their menu and exact CLI spelling", async () => {
  const menu = "/interface/wireless/nstreme-dual";
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("found\nv=6Mbps");
  await run("add_routeros_item", {
    menu,
    confirm_menu: menu,
    properties: { "rates-a/g": "6Mbps" },
  });
  expect(command.mock.calls[0]?.[0]).toContain("rates-a/g=6Mbps");
  await expect(
    run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { "rates-a/g/other": "6Mbps" },
    }),
  ).rejects.toThrow();
  expect(command).toHaveBeenCalledTimes(3);
  for (const path of ["/interface/wifi/configuration", "/interface/wifi/network"]) {
    const spec = JSON.parse((await run("add_routeros_item", { menu: path })) as string);
    expect(spec.values).toContain("security.multi-passphrase-group");
    expect(spec.values).toContain("aaa.password-format");
    expect(spec.values).not.toContain("security.passphrase");
  }
  expect(cliToolForQuery("/interface/wireless/add")).toBe("create_wireless_interface");
  expect(cliToolForQuery("/interface/wireless/set")).toBe("update_wireless_interface");
});

test.each([
  [
    "/iot/modbus",
    {
      "tcp-port": 502,
      timeout: 10,
      "rx-switch-offset": -100,
      "interframe-gap": 1000,
      "hardware-port": "modbus",
      "disable-security-rules": false,
      disabled: false,
    },
    "tcp-port=502 timeout=10 rx-switch-offset=-100 interframe-gap=1000 hardware-port=modbus disable-security-rules=no disabled=no",
  ],
  [
    "/system/routerboard/settings",
    {
      "auto-upgrade": false,
      "baud-rate": 115200,
      "boot-delay": "1s",
      "init-delay": "0s",
      "enter-setup-on": "delete-key",
      "silent-boot": true,
    },
    "auto-upgrade=no baud-rate=115200 boot-delay=1s init-delay=0s enter-setup-on=delete-key silent-boot=yes",
  ],
  [
    "/system/health/settings",
    {
      "fan-target-temp": 58,
      "fan-full-speed-temp": 65,
      "fan-control-interval": "30s",
      "fan-min-speed-percent": 12,
      "fan-mode": "manual",
      "use-fan": "main",
      "use-fan2": "auxiliary",
      "fan-switch": "auto",
    },
    "fan-target-temp=58 fan-full-speed-temp=65 fan-control-interval=30s fan-min-speed-percent=12 fan-mode=manual use-fan=main use-fan2=auxiliary fan-switch=auto",
  ],
] as const)("validates hardware and service settings in %s", async (menu, properties, expected) => {
  if (menu === "/system/health/settings")
    command.mockResolvedValueOnce(
      ["self set cmd", ...Object.keys(properties).map((k) => `child ${k} arg`)].join("\n"),
    );
  if (menu === bootMenu) {
    bootProbe(Object.keys(properties));
    command.mockResolvedValueOnce(completionOf("115200"));
  }
  command.mockResolvedValueOnce("");
  if (menu === "/system/health/settings" || menu === bootMenu)
    command.mockResolvedValueOnce(JSON.stringify(properties));
  expect(
    await run("configure_routeros_settings", { menu, confirm_menu: menu, properties }),
  ).toContain("accepted");
  expect(
    command.mock.calls[menu === bootMenu ? 3 : menu === "/system/health/settings" ? 1 : 0]?.[0],
  ).toBe(`/${menu.slice(1).replaceAll("/", " ")} set ${expected}`);
});
test.each([
  [
    "/iot/modbus",
    [
      { timeout: 9 },
      { timeout: 10001 },
      { "tcp-port": 65536 },
      { "rx-switch-offset": -101 },
      { "rx-switch-offset": 101 },
      { "interframe-gap": 1001 },
      { "interframe-gap": 0.5 },
      { disabled: false },
      { "disable-security-rules": true },
    ],
  ],
  [
    "/system/routerboard/settings",
    [
      { "boot-delay": "0s" },
      { "init-delay": "10s" },
      { "baud-rate": 12345 },
      { "enter-setup-on": "yes" },
      { "protected-routerboot": "disabled" },
    ],
  ],
  [
    "/system/health/settings",
    [
      { "fan-control-interval": "4s" },
      { "fan-control-interval": "31s" },
      { "fan-min-speed-percent": 101 },
      { "fan-full-speed-temp": 66 },
      { "use-fan": "off" },
      { "fan-switch": "off" },
      { "cpu-overtemp-check": false },
      { "cpu-overtemp-check": "yes" },
      { "cpu-overtemp-threshold": -1 },
      { "cpu-overtemp-threshold": 106 },
      { "cpu-overtemp-threshold": 90.5 },
      { "cpu-overtemp-startup-delay": "29s" },
      { "cpu-overtemp-startup-delay": "5m0.1s" },
      { "cpu-overtemp-startup-delay": "invalid" },
      { "fan-on-threshold": "auto" },
    ],
  ],
] as const)("rejects invalid values and unsafe overrides before I/O on %s", async (menu, cases) => {
  for (const properties of cases)
    expect(
      await run("configure_routeros_settings", { menu, confirm_menu: menu, properties }),
    ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});

test("only documented writable properties can be cleared, including dotted and numeric keys", async () => {
  let menus = 0,
    fields = 0;
  for (const [menu, spec] of Object.entries({ ...globalSetFields, ...rowSetFields })) {
    if (!spec.unset) continue;
    const row = menu in rowSetFields;
    const tool = row ? "edit_routeros_item" : "configure_routeros_settings";
    const unset = spec.unset.split(" ");
    const preview = JSON.parse((await run(tool, { menu })) as string);
    const all = [...unset, ...(rowCredentialUnsets.get(menu) ?? [])];
    expect(preview.unset).toEqual(all);
    const writable = new Set([...preview.values, ...preview.switches]);
    if (preview.credential_inputs?.includes("cmr_identity_secret")) writable.add("local-id");
    const actions = Object.keys(preview.cmr_actions ?? {});
    for (const field of actions) writable.add(field);
    expect(unset.every((key) => writable.has(key))).toBe(true);
    const info = JSON.parse(
      (await run("describe_routeros_fields", { menu, operation: "set" })) as string,
    );
    expect(
      new Set(
        info.fields
          .filter((field: { can_unset: boolean }) => field.can_unset)
          .map((field: { name: string }) => field.name),
      ),
    ).toEqual(
      new Set([
        ...unset,
        ...(rowCredentialUnsets.get(menu) ?? []).filter((k) =>
          Object.hasOwn(editableCredentials[menu] ?? {}, k),
        ),
      ]),
    );
    command.mockClear().mockResolvedValue("1");
    const confirm = row ? { id: "*A", confirm_target: `${menu} *A` } : { confirm_menu: menu };
    if (menu === "/routing/isis/interface-template") {
      const row = '[{".id":"*A","levels":["l1"]}]';
      command.mockResolvedValueOnce(row).mockResolvedValueOnce("").mockResolvedValueOnce(row);
    }
    if (actions.length) {
      command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("true");
      expect(await run(tool, { menu, ...confirm, unset: actions })).toContain("verified");
      expect(command.mock.calls[1]?.[0]).toBe(
        `/cmr alert set [/cmr alert find where .id=*A and disabled] !${actions.join(" !")}`,
      );
      command.mockClear();
    }
    if (menu === "/tool/netinstall" || menu === "/interface/wifi/access-list") {
      const scope =
        menu === "/tool/netinstall"
          ? { confirm_target: `${menu} *A 02:00:00:00:00:01` }
          : { confirm_target: `${menu} *A`, confirm_group: true };
      command.mockResolvedValueOnce("edited").mockResolvedValueOnce("1");
      expect(await run(tool, { menu, id: "*A", ...scope, unset })).toContain("verified");
      expect(command.mock.calls[0]?.[0]).toContain(`set numbers=$hits !${unset.join(" !")}`);
      menus++;
      fields += unset.length;
      continue;
    }
    if (menu === "/interface/vpls" || menu === "/routing/bgp/vpls") {
      const bgp = menu === "/routing/bgp/vpls";
      const keys = bgp ? unset : unset.filter((k) => k !== "vpls-id" && k !== "cisco-static-id");
      command
        .mockResolvedValueOnce('[{".id":"*A","disabled":true,"vpls-id":"65011:1"}]')
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("1");
      expect(await run(tool, { menu, ...confirm, unset: keys })).toContain("accepted");
      expect(command.mock.calls[2]?.[0]).toContain(`numbers=*A !${keys.join(" !")}`);
      menus++;
      fields += keys.length;
      continue;
    }
    if (menu === "/routing/pimsm/bsr/candidate") {
      // RouterOS accepts only one scope per command, even when clearing both.
      for (const key of unset) {
        command.mockClear();
        await run(tool, { menu, ...confirm, unset: [key] });
        expect(command.mock.calls[1]?.[0]).toBe(
          `/routing pimsm bsr candidate set numbers=*A !${key}`,
        );
      }
      menus++;
      fields += unset.length;
      continue;
    }
    const ordinary = unset.filter(
      (key) =>
        !actions.includes(key) && !(menu === "/routing/bgp/vpn" && key === "import.router-id"),
    );
    const profile = menu === "/interface/wifi/configuration";
    if (profile)
      command
        .mockResolvedValueOnce(
          ["self set cmd", ...ordinary.map((k) => `child ${k} arg`)].join("\n"),
        )
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce('{"checked":true}');
    await run(tool, { menu, ...confirm, unset: ordinary });
    const base = `/${menu.slice(1).replaceAll("/", " ")} set${row ? " numbers=*A" : ""}`;
    const expected =
      menu === "/routing/settings"
        ? `${base} connected-in-chain="" dynamic-in-chain=""`
        : menu.startsWith("/routing/filter/community")
          ? `${base} communities=""`
          : menu === "/routing/isis/interface-template"
            ? `${base} interfaces="" !${unset.slice(1).join(" !")}`
            : `${base} !${ordinary.join(" !")}`;
    if (menu === "/cmr" || menu === "/cmr/client")
      expect(command.mock.calls[0]?.[0]).toContain(`get enabled]="no") do={ ${expected} }`);
    else expect(command.mock.calls[profile ? 2 : row ? 1 : 0]?.[0]).toBe(expected);
    menus++;
    fields += unset.length;
  }
  expect(menus).toBeGreaterThanOrEqual(97);
  expect(rowSetFields["/routing/filter/select-rule"]?.unset).toBeUndefined();
  expect(fields).toBeGreaterThanOrEqual(1003);
});

test.each([...rowCredentialUnsets])(
  "verify local credential removal on %s without reading secrets",
  async (menu, unset) => {
    const tool = "edit_routeros_item";
    const target = { menu, id: "*A", unset, confirm_target: [menu, "*A", ...unset].join(" ") };
    const preview = JSON.parse((await run(tool, { menu })) as string);
    expect(preview.warning).toContain("confirm_target");
    for (const field of unset) {
      expect(preview.unset).toContain(field);
      expect(preview.values).not.toContain(field);
      const meta = JSON.parse(
        (await run("describe_routeros_fields", { menu, operation: "unset", field })) as string,
      );
      expect(meta.fields).toMatchObject([
        { name: field, sensitive: true, can_unset: true, input_key: "unset" },
      ]);
      expect(meta.fields[0].input_hint).toContain("confirm_target");
    }
    for (const extra of [
      { confirm_target: `${menu} *A` },
      { properties: { disabled: true } },
      { wifi_passphrase: "private-test-key" },
      ...[unset[0], "comment"].map((k) => ({
        unset: [...unset, k],
        confirm_target: `${target.confirm_target} ${k}`,
      })),
    ])
      expect(await run(tool, { ...target, ...extra })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    if (menu === "/mpls/ldp") {
      expect(await run(tool, target)).toContain("verified RouterOS 7.26");
      expect(command).not.toHaveBeenCalled();
      return;
    }
    command
      .mockResolvedValueOnce("true")
      .mockResolvedValueOnce("skipped")
      .mockResolvedValueOnce("false")
      .mockRejectedValueOnce(new Error("private-test-key"));
    expect(await run(tool, target)).toContain("Unset verified");
    const script = command.mock.calls[0]![0];
    const path = `/${menu.slice(1).replaceAll("/", " ")}`;
    expect(script).toContain(`${path} set numbers=*A !${unset.join(" !")}; :put`);
    expect(script).toContain(` and !${unset.join(" and !")}]]=1`);
    if (menu === "/caps-man/security" || menu === "/caps-man/configuration") {
      expect(script).toContain("/caps-man interface find where");
      expect(script).toContain(
        menu.endsWith("security")
          ? "/caps-man configuration find where"
          : "in slave-configurations",
      );
    } else expect(script).toContain("find where .id=*A and disabled=yes");
    if (menu.includes("actual-interface"))
      expect(script).toContain(
        "/caps-man interface find where .id=*A and disabled=yes and !dynamic and !running and !security.passphrase",
      );
    if (menu.endsWith("/network")) expect(script).toContain("and managed=no");
    if (unset.includes("ipsec-secret"))
      expect(script).toContain("and disabled=yes and !dynamic and !running and !ipsec-secret");
    if (menu.startsWith("/routing/")) expect(script).toContain("disabled=yes and !dynamic");
    expect(await run(tool, target)).toContain("Check the row ID");
    for (let i = 0; i < 2; i++)
      expect(await run(tool, target)).toMatch(
        /^Error: Could not verify local credential removal\. Check the row before retrying\.$/,
      );
  },
);

test("clearing configuration requires an exact menu, no conflicting values, and the original confirmation", async () => {
  const menu = "/interface/wifi/configuration";
  const target = { menu, id: "*1", confirm_target: `${menu} *1` };
  const tool = "edit_routeros_item";
  for (const options of [
    { unset: ["security.passphrase"] },
    { unset: ["not-supported"] },
    { unset: ["channel.frequency", "channel.frequency"] },
    { unset: ["hide-ssid"], properties: { "hide-ssid": false } },
    { unset: ["channel.frequency"], confirm_target: undefined },
  ])
    expect(await run(tool, { ...target, ...options })).toContain("Error:");
  for (const key of ["!hide-ssid", "channel.frequency;", "a b", "a/b", "a\n"])
    await expect(run(tool, { ...target, unset: [key] })).rejects.toThrow();
  expect(
    await run("configure_routeros_settings", {
      menu: "/interface/wifi/cap",
      unset: ["caps-man-names"],
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("1");
  await run(tool, { ...target, unset: ["channel.frequency"], properties: { "hide-ssid": false } });
  expect(command.mock.calls[1]?.[0]).toBe(
    "/interface wifi configuration set numbers=*1 !channel.frequency hide-ssid=no",
  );
  const creation = JSON.parse((await run("add_routeros_item", { menu })) as string);
  expect(creation.unset).toEqual([]);
});

test("shared add and edit menus expose unset only when editing", async () => {
  const menu = "/ip/hotspot/walled-garden";
  for (const operation of ["add", "set"]) {
    const data = JSON.parse(
      (await run("describe_routeros_fields", { menu, operation, field: "dst-host" })) as string,
    );
    expect(data.fields[0].can_unset).toBe(operation === "set");
  }
  expect(JSON.parse((await run("add_routeros_item", { menu })) as string).unset).toEqual([]);
  expect(command).not.toHaveBeenCalled();
});

test("package update settings select a channel without staging or downgrading transport", async () => {
  const menu = "/system/package/update";
  const set = (properties: Record<string, unknown>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  for (const properties of [
    { mode: "http" },
    { "check-certificate": "no" },
    { "check-certificate": "yes-without-crl" },
    { channel: "nightly" },
  ] as const)
    expect(await set(properties)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(
    await set({
      channel: "development",
      mode: "https",
      "check-certificate": "yes",
      "ip-version": "auto",
    }),
  ).toContain("accepted");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/system package update set channel=development mode=https check-certificate=yes ip-version=auto",
    expect.stringContaining("/system package update get"),
  ]);
});
test("generic add, edit and singleton writes enforce the choices shown by discovery", async () => {
  for (const [menu, fields] of Object.entries(configChoices)) {
    for (const [key, choices] of Object.entries(fields)) {
      const row = rowSetFields[menu];
      const set = row ?? globalSetFields[menu];
      const operations = [
        ["add", rowAddFields[menu], "add_routeros_item"],
        ["reset", resetFields[menu], "reset_routeros_properties"],
        ["set", set, row ? "edit_routeros_item" : "configure_routeros_settings"],
      ] as const;
      const matching = operations.filter(([, spec]) => spec?.values?.split(" ").includes(key));
      expect(matching.length, `${menu} ${key}`).toBeGreaterThan(0);
      for (const [operation, , tool] of matching) {
        const info = await run("describe_routeros_fields", { menu, operation, field: key });
        expect(JSON.parse(info as string).fields[0].enum).toEqual(choices);
        const confirm =
          tool === "reset_routeros_properties"
            ? resetSettingsFields[menu]
              ? {}
              : { id: "*A" }
            : tool === "edit_routeros_item"
              ? { id: "*A", confirm_target: `${menu} *A` }
              : { confirm_menu: menu };
        expect(
          await run(tool, {
            menu,
            ...confirm,
            properties: {
              [key]: "invalid-choice",
              ...(operation === "reset" && menu === "/ipv6/nd"
                ? { interface: "all", disabled: true }
                : {}),
              ...(operation === "reset" && menu === "/ip/dhcp-server/matcher"
                ? { name: "lab", server: "all", code: 60, value: "test", disabled: true }
                : {}),
            },
          }),
        ).toContain(`Expected ${choices.join(" or ")}`);
      }
    }
  }
  expect(command).not.toHaveBeenCalled();
});
test("numeric versions work as strings or numbers and dotted names use the right driver", async () => {
  const menu = "/ip/socks";
  for (const version of [5, "4"]) {
    command.mockResolvedValueOnce("");
    expect(
      await run("configure_routeros_settings", {
        menu,
        confirm_menu: menu,
        properties: { version },
      }),
    ).toContain("accepted");
    expect(command.mock.calls.at(-1)?.[0]).toBe(`/ip socks set version=${version}`);
  }
  const add = (menu: string) =>
    run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { "channel.band": "6ghz-be", name: "lab" },
    });
  expect(await add("/caps-man/configuration")).toContain("2ghz-b");
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await add("/interface/wifi/configuration")).toContain("verified *F");
  expect(command.mock.calls.at(-2)?.[0]).toContain("channel.band=6ghz-be");
});
const resetTool = "reset_routeros_properties";

test.each([
  [
    loraChannel,
    "LoRa",
    {
      radio: "radio0",
      bandwidth: "125_kHz",
      "spread-factor": "SF7",
      "freq-off": -400000,
      disabled: true,
    },
  ],
  [loraChannel, "FSK", { datarate: "50k", disabled: false }],
  [
    loraRadio,
    "SX1257",
    { "center-freq": "868M", "tx-freq-min": "863M", "tx-freq-max": "870M", disabled: true },
  ],
] as const)(
  "LoRa reset checks %s by ID and verifies %s values on the same gateway",
  async (menu, type, properties) => {
    const request = { menu, id: "*A", properties };
    const row = { ".id": "*A", name: "gateway", type, disabled: true };
    let saved: Record<string, unknown> = row;
    let updated: Record<string, unknown> = {
      ...row,
      ...properties,
      ...(type === "FSK"
        ? { datarate: 50000 }
        : type === "SX1257"
          ? { "center-freq": 868000000, "tx-freq-min": 863000000, "tx-freq-max": 870000000 }
          : {}),
    };
    command.mockImplementation(async (text) => {
      if (text.includes("/console inspect"))
        return [
          "self reset cmd",
          "child numbers arg",
          ...Object.keys(properties).map((k) => `child ${k} arg`),
        ].join("\n");
      if (text.includes(" reset numbers=")) {
        saved = updated;
        return "";
      }
      if (text.includes(" get number=*A")) return JSON.stringify(saved);
      throw new Error("Unexpected command");
    });
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    expect(plan.command).toContain(`${menu.replace("/lora/", " lora ")} reset numbers=*A`);
    expect(plan.command.includes("channel-plan=custom")).toBe(menu === loraChannel);
    for (const [k, v] of Object.entries(properties))
      expect(plan.command).toContain(`${k}=${v === true ? "yes" : v === false ? "no" : String(v)}`);
    const apply = { ...request, confirm_target: plan.confirm_target };
    saved = { ...row, name: "changed" };
    expect(await run(resetTool, apply)).toContain("Preview again");
    expect(command.mock.calls.some(([s]) => s.includes(" reset numbers="))).toBe(false);
    saved = row;
    expect(await run(resetTool, apply)).toContain("reset verified");
    saved = row;
    updated = { ...updated, [Object.keys(properties)[0]!]: undefined };
    expect(await run(resetTool, apply)).toContain("unconfirmed");
  },
);

test("LoRa edits require the correct modulation and compare the other radio limit on partial changes", async () => {
  const edit = (menu: string, properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  const row = { ".id": "*A", name: "gateway", type: "MSF" };
  command.mockResolvedValueOnce("");
  expect(await edit(loraChannel, { radio: "radio1" })).toContain("channel-plan=custom");
  command.mockResolvedValueOnce(JSON.stringify(row));
  expect(await edit(loraChannel, { "spread-factor": "SF7" })).toContain("LoRa channel");
  command.mockResolvedValueOnce(JSON.stringify({ ...row, type: "LoRa" }));
  expect(await edit(loraChannel, { datarate: 50000 })).toContain("FSK");
  const radio = { ...row, type: "SX1257", "tx-freq-max": 870000000 };
  command.mockResolvedValueOnce(JSON.stringify(radio));
  expect(await edit(loraRadio, { "tx-freq-min": "871M" })).toContain("must not exceed");
  expect(command.mock.calls.every(([s]) => !s.includes(" set numbers="))).toBe(true);
  command.mockResolvedValueOnce(JSON.stringify(radio)).mockResolvedValueOnce("skipped");
  expect(await edit(loraRadio, { "tx-freq-min": "863M" })).toContain("unconfirmed");
  command
    .mockResolvedValueOnce(JSON.stringify(radio))
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(JSON.stringify({ ...radio, "tx-freq-min": 863000000 }));
  expect(await edit(loraRadio, { "tx-freq-min": "863M" })).toContain("verified");
});

const proxyRule = {
  "src-address": "192.0.2.0/24",
  "dst-address": "198.51.100.10",
  "dst-port": "80,8000-8100",
  "local-port": 8080,
  "dst-host": "*.example.invalid",
  path: "/test/*",
  method: "GET",
  action: "deny",
  disabled: true,
  comment: "reviewed",
};
const policies: [string, Record<string, unknown>][] = [
  [
    "/ip/kid-control",
    {
      name: "Study",
      disabled: true,
      "rate-limit": "5M/2M",
      sun: "",
      "tur-sun": "",
      mon: "07:30-09:00,15h-18h",
      "tur-mon": "2h-2h30m",
      tue: "0s-1d",
      "tur-tue": "2h-2h30m",
      wed: "1.5h-3.5h",
      "tur-wed": "2h-2h30m",
      thu: "8h-18h",
      "tur-thu": "2h-2h30m",
      fri: "8h-18h",
      "tur-fri": "2h-2h30m",
      sat: "0-24h",
      "tur-sat": "2h-2h30m",
    },
  ],
  [
    "/ip/kid-control/device",
    { name: "Tablet", disabled: true, "mac-address": "02:00:00:00:03:47", user: "Study" },
  ],
  [
    "/ip/proxy/access",
    { ...proxyRule, action: "redirect", "action-data": "https://lab.invalid/blocked" },
  ],
  [
    "/ip/proxy/cache",
    {
      ...proxyRule,
      method: "!POST",
      "local-port": "!8080",
      "dst-port": "!443,8000-8100",
      "src-address": "!192.0.2.0/24",
    },
  ],
  ["/ip/proxy/direct", proxyRule],
];
test.each(policies)(
  "reset %s binds disabled state and checks each requested setting",
  async (menu, properties) => {
    const spec = resetFields[menu]!;
    const fields = `${spec.values} ${spec.switches}`.split(" ");
    expect(Object.keys(properties).sort()).toEqual([...fields].sort());
    const request = { menu, properties, id: "*A" };
    let saved = "a".repeat(128),
      result = "1";
    command.mockImplementation(async (text) => {
      if (text.includes("/console inspect"))
        return ["self reset cmd", "child numbers arg", ...fields.map((k) => `child ${k} arg`)].join(
          "\n",
        );
      if (text.includes("print count-only where name=")) return "1";
      if (text.includes("print as-value")) return saved;
      if (text.includes(" reset numbers=")) return "";
      if (text.includes("print count-only")) return result;
      throw new Error("Unexpected policy command");
    });
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    expect(plan.command).toContain("find where .id=*A and disabled=yes");
    if (menu.startsWith("/ip/kid-control"))
      expect(plan.command).toContain(`and name=${String(properties.name)}`);
    if (menu.endsWith("/device"))
      expect(plan.command).toContain(
        "and !dynamic and mac-address=02:00:00:00:03:47 and user=Study",
      );
    const write = plan.command.split(" reset numbers=*A ")[1]!.replaceAll('"', "");
    for (const [k, v] of Object.entries(properties))
      expect(write).toContain(`${k}=${v === true ? "yes" : String(v)}`);
    const apply = { ...request, confirm_target: plan.confirm_target };
    saved = "";
    expect(await run(resetTool, apply)).toContain("disabled rule");
    saved = "b".repeat(128);
    expect(await run(resetTool, apply)).toContain("changed");
    expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
    saved = "a".repeat(128);
    expect(await run(resetTool, apply)).toContain("verified");
    expect(command.mock.calls.at(-3)?.[0]).toBe(plan.command);
    for (const field of fields) expect(command.mock.calls.at(-1)?.[0]).toContain(`and ${field}=`);
    result = "0";
    expect(await run(resetTool, apply)).toContain("unconfirmed");
  },
);
test("reject ambiguous policy resets and rounded schedules before mutation", async () => {
  for (const [menu, properties] of policies) {
    expect(
      await run(resetTool, { menu, id: "*A", properties: { ...properties, disabled: false } }),
    ).toContain("disabled");
    expect(await run(resetTool, { menu, id: "*A", properties: { disabled: true } })).toMatch(
      /^Error:/,
    );
  }
  const add = (menu: string, properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  for (const mon of [
    "1h-1h",
    "23h-5h",
    "00:00-24:01",
    "7:60-10:00",
    "0.1s-1h",
    "1s-2h",
    "7h-8h,",
    "0-1h-2h",
  ]) {
    for (const key of ["mon", "tur-wed"])
      expect(await add("/ip/kid-control", { [key]: mon })).toContain("whole minutes");
  }
  for (const rate of ["3G", "1.5M", "1M/2M/3M", "3M 4M 2M 5s", "3M 4M 2M 5 9"])
    expect(await add("/ip/kid-control", { "rate-limit": rate })).toContain("whole rates");
  const device = "/ip/kid-control/device";
  for (const properties of [
    { user: "Study" },
    { "mac-address": "02:00:00:00:00:AB" },
    { "mac-address": "00:00:00:00:00:00", user: "Study" },
  ])
    expect(await add(device, properties)).toMatch(/^Error:/);
  for (const properties of [
    { "dst-port": 0 },
    { "dst-port": "!0,443" },
    { "dst-port": "81-80" },
    { "local-port": "!65536" },
    { method: "wrong" },
    { action: "redirect" },
    { action: "url-append" },
  ])
    expect(await add("/ip/proxy/access", properties)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await add(device, policies[1]![1])).toContain("exact name");
  expect(command).toHaveBeenCalledTimes(1);
});
test("proxy unset checks that the original row no longer has the selected matches", async () => {
  const menu = "/ip/proxy/cache";
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await run("edit_routeros_item", {
      menu,
      confirm_target: `${menu} *A`,
      id: "*A",
      unset: ["method", "dst-port"],
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/ip proxy cache print count-only where .id=*A and !method and !dst-port",
  );
});

const hotspotCases: [string, Record<string, unknown>, Record<string, unknown>][] = [
  [
    "/ip/hotspot",
    {
      name: "lab348",
      interface: "lab348",
      profile: "server348",
      "address-pool": "p348",
      "addresses-per-mac": 8,
      "idle-timeout": "8m",
      "keepalive-timeout": "120s",
      "login-timeout": "45s",
      disabled: true,
    },
    {},
  ],
  [
    "/ip/hotspot/ip-binding",
    {
      server: "lab348",
      address: "192.0.2.12",
      "mac-address": "02:00:00:00:03:48",
      "to-address": "192.0.2.22",
      type: "blocked",
      disabled: true,
      comment: "checked",
    },
    {},
  ],
  [
    "/ip/hotspot/walled-garden",
    {
      server: "lab348",
      action: "deny",
      "src-address": "192.0.2.0/24",
      "dst-host": "lab.invalid",
      "dst-port": "80,8000-8100",
      method: "!HEAD",
      path: "/lab/*",
      disabled: true,
      comment: "checked",
    },
    {},
  ],
  [
    "/ip/hotspot/walled-garden/ip",
    {
      server: "lab348",
      action: "drop",
      "src-address": "192.0.2.0/24",
      "dst-address": "198.51.100.1",
      "src-address-list": "sources348",
      "dst-address-list": "targets348",
      "dst-port": "80-90",
      protocol: "tcp",
      disabled: true,
      comment: "checked",
    },
    {},
  ],
  [
    "/ip/hotspot/user/profile",
    {
      name: "spare348",
      "address-pool": "p348",
      "session-timeout": "2h",
      "idle-timeout": "5m",
      "keepalive-timeout": "2m",
      "status-autorefresh": "1m",
      "shared-users": 3,
      "add-mac-cookie": true,
      "mac-cookie-timeout": "1d",
      "rate-limit": "5M/2M",
      "insert-queue-before": "bottom",
      "parent-queue": "none",
      "queue-type": "default-small",
      "address-list": "lab348",
      "incoming-filter": "in348",
      "outgoing-filter": "out348",
      "incoming-packet-mark": "in348",
      "outgoing-packet-mark": "out348",
      "on-login": "event348",
      "on-logout": "end348",
      "transparent-proxy": true,
      "open-status-page": "always",
      advertise: true,
      "advertise-url": "https://lab.invalid/",
      "advertise-interval": "10s,20s",
      "advertise-timeout": "3s",
    },
    { confirm_scripts: true },
  ],
  [
    "/ip/hotspot/profile",
    {
      name: "private348",
      "dns-name": "lab.invalid",
      "hotspot-address": "192.0.2.1",
      "html-directory": "hotspot",
      "html-directory-override": "",
      "http-cookie-lifetime": "2d",
      "http-proxy": "192.0.2.1:8080",
      "install-hotspot-queue": true,
      "login-by": "mac,cookie,http-chap,https,trial",
      "mac-auth-mode": "mac-as-username",
      "nas-port-type": "ethernet",
      "radius-accounting": true,
      "radius-default-domain": "lab.invalid",
      "radius-interim-update": "1m",
      "radius-location-id": "room348",
      "radius-location-name": "lab348",
      "radius-mac-format": "XX:XX:XX:XX:XX:XX",
      "rate-limit": "10M/5M",
      "smtp-server": "192.0.2.5",
      "split-user-domain": false,
      "ssl-certificate": "none",
      "trial-uptime-limit": "20m",
      "trial-uptime-reset": "1d",
      "trial-user-profile": "plan348",
      "use-radius": true,
    },
    { secret: "fixture-abc" },
  ],
  [
    "/ip/hotspot/user",
    {
      name: "guest348",
      disabled: true,
      server: "lab348",
      profile: "plan348",
      address: "192.0.2.11",
      "mac-address": "02:00:00:00:03:49",
      email: "lab@example.org",
      routes: "198.51.100.0/24 192.0.2.1 1",
      "limit-uptime": "1h30m",
      "limit-bytes-in": "4294967396",
      "limit-bytes-out": "4294967397",
      "limit-bytes-total": "9223372036854775807",
      comment: "checked",
    },
    { secret: "fixture-abc", hotspot_otp_secret: "JBSWY3DPEHPK3PXP" },
  ],
];
const fileCases: typeof hotspotCases = [
  [
    "/ip/smb/shares",
    {
      name: "docs349",
      directory: "lab349",
      "valid-users": "test349,guest",
      "invalid-users": "deny349",
      "require-encryption": true,
      "read-only": true,
      disabled: true,
      comment: "checked",
    },
    {},
  ],
  [
    "/ip/smb/users",
    { name: "test349", "read-only": true, disabled: true, comment: "checked" },
    { secret: "fixture-smb" },
  ],
  [
    "/ip/media",
    {
      path: "lab349",
      interface: "ether2",
      "allowed-ip": "192.0.2.1",
      "friendly-name": "media349",
      disabled: true,
    },
    {},
  ],
  [
    "/ip/tftp",
    {
      "req-filename": "boot",
      "real-filename": "lab349/boot",
      allow: false,
      "allow-overwrite": false,
      "allow-rollover": true,
      "read-only": true,
      "ip-addresses": "192.0.2.0/24,198.51.100.2-198.51.100.6,2001:db8::/64",
      "reading-window-size": "pipelining",
      disabled: true,
      comment: "checked",
    },
    {},
  ],
];
const scriptCases: typeof hotspotCases = [
  [
    "/system/script",
    {
      name: "audit371",
      owner: "operator",
      policy: "read,test",
      comment: "reviewed",
      "dont-require-permissions": false,
    },
    { script_source: ":nothing", confirm_scripts: true },
  ],
];
const wirelessSecurityCases: typeof hotspotCases = [
  [
    "/interface/wireless",
    {
      name: "wlan1",
      disabled: true,
      ssid: "test network",
      mode: "ap-bridge",
      "mac-address": "02:00:00:00:00:02",
      "allow-sharedkey": false,
      "wps-mode": "disabled",
      "wireless-protocol": "nv2",
      "nv2-cell-radius": 30,
      "nv2-downlink-ratio": 60,
      "nv2-mode": "sync-master",
      "nv2-noise-floor-offset": "default",
      "nv2-qos": "frame-priority",
      "nv2-queue-count": 4,
      "nv2-security": "enabled",
      "tdma-period-size": "auto",
      "adaptive-noise-immunity": "none",
      "ampdu-priorities": "0,1",
      "amsdu-limit": 8192,
      "amsdu-threshold": 8192,
      "antenna-gain": 4,
      "antenna-mode": "ant-a",
      area: "00:00:00:00:00:01",
      arp: "enabled",
      "arp-timeout": "auto",
      band: "5ghz-a/n/ac",
      "basic-rates-a/g": "6Mbps,12Mbps",
      "basic-rates-b": "1Mbps",
      "bridge-mode": "enabled",
      "burst-time": "0s",
      "channel-width": "20mhz",
      comment: "lab",
      compression: false,
      country: "germany",
      "default-ap-tx-limit": 0,
      "default-authentication": false,
      "default-client-tx-limit": 0,
      "default-forwarding": false,
      "disable-running-check": false,
      "disconnect-timeout": "3s",
      distance: "dynamic",
      "frame-lifetime": 0,
      frequency: "auto",
      "frequency-mode": "regulatory-domain",
      "frequency-offset": 0,
      "guard-interval": "any",
      "hide-ssid": false,
      "ht-basic-mcs": "mcs-0",
      "ht-supported-mcs": "mcs-0,mcs-1",
      "hw-fragmentation-threshold": "disabled",
      "hw-protection-mode": "none",
      "hw-protection-threshold": 0,
      "hw-retries": 7,
      installation: "indoor",
      "interworking-profile": "disabled",
      "keepalive-frames": "enabled",
      l2mtu: 1600,
      "max-station-count": 50,
      mtu: 1500,
      "multicast-buffering": "enabled",
      "multicast-helper": "default",
      "noise-floor-threshold": "default",
      "on-fail-retry-time": "100ms",
      "preamble-mode": "both",
      "prism-cardtype": "30mW",
      "radio-name": "lab",
      "rate-selection": "advanced",
      "rate-set": "configured",
      "rx-chains": "0,1",
      "scan-list": "default",
      "secondary-frequency": "auto",
      "skip-dfs-channels": "disabled",
      "station-bridge-clone-mac": "00:00:00:00:00:00",
      "station-roaming": "disabled",
      "supported-rates-a/g": "6Mbps,12Mbps",
      "supported-rates-b": "1Mbps,2Mbps",
      "tx-chains": "0,1",
      "tx-power": 10,
      "tx-power-mode": "default",
      "update-stats-interval": "disabled",
      "vht-basic-mcs": "mcs0-7",
      "vht-supported-mcs": "mcs0-9",
      "vlan-id": 12,
      "vlan-mode": "use-tag",
      "wds-cost-range": "50-150",
      "wds-default-bridge": "none",
      "wds-default-cost": 100,
      "wds-ignore-ssid": false,
      "wds-mode": "disabled",
      "wmm-support": "enabled",
    },
    { nv2_preshared_key: "fixture-radio-key", nv2_sync_secret: "fixture-radio-sync" },
  ],
  [
    "/interface/wireless/security-profiles",
    {
      name: "Test370",
      mode: "dynamic-keys",
      "authentication-types": "wpa2-eap",
      "unicast-ciphers": "aes-ccm",
      "group-ciphers": "aes-ccm",
      "eap-methods": "peap",
      "mschapv2-username": "lab370",
      "supplicant-identity": "test370",
      "tls-mode": "verify-certificate",
      "management-protection": "required",
      "static-algo-0": "none",
      "static-algo-1": "none",
      "static-algo-2": "none",
      "static-algo-3": "none",
      "static-sta-private-algo": "none",
      "static-transmit-key": "key-1",
      "radius-mac-authentication": true,
      "radius-mac-accounting": true,
      "radius-eap-accounting": true,
      "radius-mac-caching": "2m",
      "radius-mac-format": "xx:xx:xx:xx:xx:xx",
      "radius-mac-mode": "as-username-and-password",
      "radius-called-format": "mac",
      "group-key-update": "5m30s",
      "interim-update": "1m",
      "disable-pmkid": true,
      comment: "reviewed370",
      "tls-certificate": "none",
    },
    { mschapv2_password: "station-fixture-pass", management_protection_key: "mgmt-fixture-key" },
  ],
];
const btrfsCases: typeof hotspotCases = [
  ["/disk/btrfs/filesystem", { label: "pool", "default-subvolume": "<FS_ROOT>" }, {}],
  [
    "/disk/btrfs/subvolume",
    {
      fs: "pool",
      name: "snap",
      parent: "data",
      "read-only": true,
      mount: false,
      mountpoint: "archive",
    },
    {},
  ],
];
const managementCases: typeof hotspotCases = [
  [
    "/user",
    {
      name: "user366",
      group: "idle366",
      address: "192.0.2.0/25,2001:db8::/64",
      disabled: true,
      comment: "Lab",
      "inactivity-policy": "logout",
      "inactivity-timeout": "60001ms",
    },
    { secret: "fixture-user-366" },
  ],
  ["/user/group", { name: "review366", skin: "default", comment: "Lab2", policy: "read,test" }, {}],
  ["/special-login", { user: "user366", port: "serial0", channel: 0, disabled: true }, {}],
  [
    "/ip/service",
    {
      port: 9730,
      "available-from": "203.0.113.0/25",
      disabled: true,
      certificate: "test366",
      "tls-version": "min-1.3",
      vrf: "main",
      "max-sessions": 31,
    },
    {},
  ],
  [
    "/ip/service",
    {
      port: 9443,
      address: "192.0.2.0/25,2001:db8::/64",
      disabled: true,
      certificate: "none",
      "tls-version": "min-1.2",
      vrf: "main",
      "max-sessions": 15,
    },
    {},
  ],
  [
    "/ip/service",
    {
      port: 8729,
      "available-from": "198.51.100.0/25",
      disabled: true,
      vrf: "main",
      "max-sessions": 10,
    },
    {},
  ],
  ["/user/group", { name: "none366", policy: "", comment: "", skin: "default" }, {}],
  [
    "/user",
    {
      name: "spare366",
      group: "idle366",
      disabled: true,
      address: "",
      comment: "",
      "inactivity-timeout": "10m",
      "inactivity-policy": "none",
    },
    { secret: "fixture-user-366" },
  ],
];
const radioCases: typeof hotspotCases = [
  [
    "/iot/bluetooth",
    { name: "bt1", antenna: "external", "random-static-address": "C2:00:00:00:00:01" },
    {},
  ],
  [
    "/iot/bluetooth/advertisers",
    {
      disabled: true,
      "ad-structures": "local",
      "channel-map": "37,39",
      legacy: true,
      "max-interval": 10240,
      "min-interval": 20,
      "own-address-type": "random-static",
      phy: "1M",
    },
    {},
  ],
  [
    "/iot/bluetooth/scanners",
    {
      disabled: true,
      type: "passive",
      "own-address-type": "random-static",
      "filter-policy": "whitelist",
      "filter-duplicates": "keep-newest",
      interval: 100,
      window: 50,
      phy: "1M",
    },
    {},
  ],
  [
    "/iot/bluetooth/whitelist",
    {
      device: "bt1",
      address: "AA:BB:CC:*:*:*",
      "address-type": "public",
      disabled: true,
      comment: "lab",
    },
    {},
  ],
  [
    "/iot/bluetooth/peripheral-devices",
    { persist: true, name: "tag1", address: "DC:00:00:00:00:01", "address-type": "random" },
    { mtik_key: "abababababababababababababababab" },
  ],
  [
    "/iot/lora",
    {
      name: "lora1",
      disabled: true,
      "gateway-id": "020000FFFE000001",
      network: "private",
      servers: "lab",
      "channel-plan": "eu-868",
      antenna: "external-antenna",
      "antenna-gain": 3,
      "lbt-enabled": true,
      "listen-time": "5000us",
      "rssi-threshold": -65,
      "spoof-gps": true,
      lat: "45.1234",
      long: "10.1234",
      alt: 330,
      "ftime-mode": "disabled",
      "tx-immediate-delay-us": 2000,
      forward: "crc-validation,dev-addr-validation",
    },
    {},
  ],
];
const iotCases: typeof hotspotCases = [
  [
    "/iot/bluetooth/advertisers/ad-structures",
    { name: "man365", type: "manufacturer-data", data: "FFFFABCD" },
    {},
  ],
  [
    "/iot/lora/servers",
    {
      name: "udp365",
      address: "udp.example.test",
      protocol: "UDP",
      "up-port": 1751,
      "down-port": 1752,
      netid: "net365",
      joineui: "join365",
    },
    {},
  ],
  [
    "/iot/lora/servers",
    {
      name: "lns365",
      address: "lns.example.test",
      protocol: "LNS",
      ssl: true,
      port: 8901,
      certificate: "none",
    },
    {},
  ],
  [
    "/iot/lora/servers",
    {
      name: "cups365",
      address: "cups.example.test",
      protocol: "CUPS",
      ssl: true,
      port: 8902,
      certificate: "none",
      interval: 601,
    },
    { lora_auth_key: "fixture-station-365" },
  ],
  [
    "/iot/wiliot/servers",
    {
      name: "Wiliot US East",
      address: "mqtt.us-east-2.prod.wiliot.cloud",
      port: 8883,
      ssl: true,
      certificate: "none",
    },
    {},
  ],

  [
    "/iot/mqtt/brokers",
    {
      name: "lab352",
      address: "broker.invalid",
      port: 8883,
      ssl: true,
      "auto-connect": false,
      "client-id": "lab352",
      username: "lab",
      certificate: "none",
      "keep-alive": 300,
      "parallel-scripts-limit": "off",
      "will-topic": "lab/status",
      "will-retain": true,
      "will-qos": 2,
    },
    { secret: "fixture-password-mqtt", will_message: "fixture-payload-mqtt" },
  ],
  [
    "/iot/mqtt/subscriptions",
    { broker: "lab352", topic: "lab/+/data", qos: 1, "on-message": "audit352" },
    { confirm_scripts: true },
  ],
  [
    "/iot/modbus/security-rules",
    { "allowed-function-codes": "4,3,4", "ip-range": "192.0.2.0/24", disabled: true, comment: "" },
    {},
  ],
];
const proxyCases: typeof hotspotCases = [
  [
    "/ip/socks/access",
    {
      "src-address": "!192.0.2.0/24",
      "dst-address": "lab.invalid",
      "src-port": "!80-88",
      "dst-port": 0,
      action: "deny",
      comment: "checked",
      disabled: true,
    },
    {},
  ],
  [
    "/ip/socks/users",
    { name: "test350", "rate-limit": "64000", "only-one": true, disabled: true },
    { secret: "fixture-socks" },
  ],
  [
    "/ip/socksify",
    {
      name: "lab350",
      port: 10520,
      "socks5-server": "192.0.2.1",
      "socks5-port": 1080,
      "connection-timeout": 3000,
      disabled: true,
      comment: "checked",
    },
    { socks5_user: "private-username", socks5_password: "private-password" },
  ],
  [
    "/ip/reverse-proxy",
    {
      sni: "lab.invalid",
      "ip-address": "2001:db8::1",
      port: 8080,
      vrf: "main",
      certificate: "none",
      comment: "checked",
      disabled: true,
    },
    {},
  ],
];
const eventCases: typeof hotspotCases = [
  [
    "/system/scheduler",
    {
      name: "lab353",
      disabled: true,
      policy: "read,test",
      "on-event": "audit353",
      "start-date": "2028-02-29",
      "start-time": "12:45:00",
      interval: "3h",
      days: "mon,wed,fri",
      comment: "reviewed",
    },
    { confirm_scripts: true },
  ],
  [
    "/tool/traffic-monitor",
    {
      name: "m353",
      disabled: true,
      interface: "ether2",
      traffic: "transmitted",
      trigger: "below",
      threshold: "4.294967295G",
      "on-event": "audit353",
      comment: "reviewed",
    },
    { confirm_scripts: true },
  ],
];
const disabledPpp = { disabled: true, comment: "review359" };
const pppClient = {
  ...disabledPpp,
  name: "lab359",
  user: "test359",
  profile: "default-encryption",
  "max-mtu": 1400,
  "add-default-route": true,
};
const dialClient = {
  ...pppClient,
  "max-mru": 1400,
  mrru: 1600,
  "keepalive-timeout": 45,
  "dial-on-demand": false,
  "default-route-distance": 7,
};
const remoteClient = { ...dialClient, "connect-to": "192.0.2.2" };
const pppPassword = { ppp_password: "password-fixture" };
test("L2TPv3 cookies stay out of RouterOS logs", () => {
  expect(redactSecrets('send-cookie=12345678 peer-cookie="1234567890abcdef"')).toBe(
    'send-cookie="***" peer-cookie="***"',
  );
});
const linkCases: typeof hotspotCases = [
  [
    "/interface/ethernet/switch",
    {
      name: "switch1",
      "cpu-flow-control": true,
      "switch-all-ports": false,
      "mirror-source": "none",
      "mirror-target": "none",
    },
    {},
  ],
  [
    "/interface/ethernet/switch/host",
    {
      switch: "switch1",
      ports: "ether3",
      "mac-address": "02:00:00:00:00:03",
      "vlan-id": 4095,
      "share-vlan-learned": false,
      drop: true,
      "copy-to-cpu": false,
      "redirect-to-cpu": false,
      mirror: false,
    },
    {},
  ],
  [
    "/interface/ethernet/switch/rule",
    {
      switch: "switch1",
      ports: "ether2,ether3",
      disabled: true,
      comment: "staged",
      "src-address": "192.0.2.0/24",
      "dst-address": "198.51.100.0/24",
      "src-port": "1000-1100",
      "dst-port": "443",
      protocol: "tcp",
      "mac-protocol": "ip",
      "src-mac-address": "02:00:00:00:00:01",
      "dst-mac-address": "02:00:00:00:00:02",
      "vlan-id": 0,
      "vlan-priority": 7,
      "vlan-header": "present",
      dscp: 63,
      rate: 4294967295,
      "new-dst-ports": "all",
      "new-vlan-id": 4095,
      "new-vlan-priority": 0,
      "copy-to-cpu": false,
      "redirect-to-cpu": false,
      mirror: false,
    },
    {},
  ],
  [
    "/interface",
    { name: "ether2", disabled: true, mtu: 1450, l2mtu: 1592, comment: "reviewed" },
    {},
  ],
  [
    "/interface/ethernet",
    {
      name: "ether2",
      disabled: true,
      mtu: 1450,
      l2mtu: 1592,
      comment: "reviewed",
      "mac-address": "52:54:00:12:34:02",
      "orig-mac-address": "52:54:00:12:34:02",
      advertise: "100M-baseT-full,1G-baseT-full",
      arp: "reply-only",
      "arp-accept": true,
      "arp-timeout": "30s",
      "auto-negotiation": true,
      "disable-running-check": false,
      "cable-settings": "default",
      "combo-mode": "auto",
      "fec-mode": "auto",
      "loop-protect": "on",
      "loop-protect-disable-time": "3m",
      "loop-protect-send-interval": "7s",
      "rx-flow-control": "auto",
      "tx-flow-control": "off",
      "mdix-enable": true,
      "sfp-ignore-rx-los": false,
      "sfp-rate-select": "high",
      "sfp-shutdown-temperature": 90,
      speed: "1G-baseT-full",
    },
    {},
  ],
  [
    "/certificate/scep-server",
    {
      "ca-cert": "ca364",
      "next-ca-cert": "next364",
      path: "/scep/lab364",
      "days-valid": 365,
      "request-lifetime": "30m",
      disabled: true,
    },
    {},
  ],
  [
    "/certificate/scep-server/ra",
    {
      name: "ra364",
      "server-url": "https://ca.example.test/scep/issuer",
      template: "ra-template364",
      "ca-identity": "lab364",
      "fingerprint-algorithm": "sha256",
      "ra-path": "/scep/ra364",
      "ra-transaction-lifetime": "1h",
      "on-smart-card": false,
      disabled: true,
    },
    { scep_challenge_password: "fixture-challenge-364" },
  ],
  [
    "/certificate",
    {
      name: "template364",
      "common-name": "lab364.example.test",
      country: "NL",
      "days-valid": 365,
      "digest-algorithm": "sha256",
      "key-size": 2048,
      "key-usage": "digital-signature,key-encipherment,tls-client",
      locality: "Delft",
      organization: "Example",
      state: "ZH",
      "subject-alt-name": "DNS:lab364.example.test,IP:192.0.2.17",
      "trust-store": "ipsec,ovpn",
      unit: "Lab",
      trusted: false,
    },
    {},
  ],
  ["/certificate/crl", { url: "http://ca.example.test/lab364.crl" }, {}],

  [
    "/zerotier",
    {
      name: "zt363",
      port: 10363,
      disabled: true,
      interfaces: "none",
      "route-distance": 17,
      "backup-priorities": "ether1:1",
      comment: "audit363",
    },
    { zerotier_identity_secret: `1234abc363:0:${"a".repeat(128)}:${"b".repeat(128)}` },
  ],
  [
    "/zerotier/controller",
    {
      disabled: true,
      name: "net363",
      instance: "zt363",
      private: true,
      broadcast: false,
      "ip-range": "192.0.2.20-192.0.2.30",
      "ip6-range": "fd00:363::10-fd00:363::20",
      "ip6-6plane": true,
      "ip6-rfc4193": true,
      routes: "192.0.2.0/24,198.51.100.0/24@192.0.2.1,fd00:363::/64",
      mtu: 1400,
      "multicast-limit": 41,
      comment: "audit363",
      network: "0123456789012363",
    },
    {},
  ],
  [
    "/zerotier/controller/member",
    {
      disabled: true,
      name: "member363",
      network: "net363",
      "zt-address": "aa36300001",
      authorized: false,
      bridge: false,
      "ip-address": "192.0.2.6,fd00:363::6",
      comment: "audit363",
    },
    {},
  ],
  [
    "/zerotier/interface",
    {
      disabled: true,
      name: "if363",
      instance: "zt363",
      "allow-default": false,
      "allow-managed": true,
      "allow-global": false,
      "disable-running-check": true,
      "arp-timeout": "1m",
      comment: "audit363",
      network: "0123456789012363",
    },
    {},
  ],
  [
    "/zerotier/peer/hint",
    {
      disabled: true,
      instance: "zt363",
      addresses: "192.0.2.4/10364,2001:db8::4/10364",
      comment: "audit363",
      identity:
        "abcdef3630:0:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
    },
    {},
  ],

  [
    "/interface/wireguard",
    {
      disabled: true,
      comment: "audit362",
      name: "wg362",
      "listen-port": 52362,
      mtu: 1400,
      vrf: "lab362",
    },
    { wireguard_private_key: `${"F".repeat(42)}U=` },
  ],
  [
    "/interface/wireguard/peers",
    {
      disabled: true,
      comment: "audit362",
      name: "peer362",
      interface: "wg362",
      "allowed-address": "192.0.2.3/32,2001:db8:3::/64",
      "client-address": "192.0.2.3/32,2001:db8:3::1/128",
      "client-allowed-address": "192.0.2.0/24,2001:db8:3::/64",
      "client-dns": "192.0.2.2,2001:db8:3::2",
      "client-endpoint": "192.0.2.1:52362",
      "client-keepalive": "25s",
      "client-listen-port": 51820,
      "client-mtu": 1410,
      "endpoint-address": "198.51.100.1",
      "endpoint-port": 52363,
      "persistent-keepalive": "30s",
      responder: true,
      "public-key": "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCQ=",
    },
    { wireguard_private_key: `${"E".repeat(43)}=`, wireguard_preshared_key: `${"I".repeat(43)}=` },
  ],
  [
    "/interface/macsec/profile",
    { name: "macprof362", ciphers: "aes-gcm-128,aes-gcm-256", "server-priority": 22 },
    {},
  ],
  [
    "/interface/macsec",
    {
      disabled: true,
      comment: "audit362",
      name: "mac362",
      interface: "ether2",
      profile: "macprof362",
      mtu: 1400,
    },
    { cak: "12".repeat(32), ckn: "34".repeat(16) },
  ],
  [
    "/interface/vrrp",
    {
      disabled: true,
      comment: "audit362",
      name: "vrrp362",
      interface: "ether3",
      arp: "enabled",
      "arp-timeout": "1m",
      authentication: "ah",
      "connection-tracking-mode": "passive-active",
      "connection-tracking-port": 8235,
      "group-authority": "self",
      interval: "1s",
      "on-backup": "checked362",
      "on-fail": "",
      "on-master": "",
      "preemption-mode": true,
      priority: 120,
      "remote-address": "192.0.2.4",
      "sync-connection-tracking": true,
      "v3-checksum-as-v2": false,
      "v3-protocol": "ipv4",
      version: 3,
      vrid: 62,
    },
    { secret: "replacement-362", confirm_scripts: true },
  ],
];
const accessCases: typeof hotspotCases = [
  [
    "/ppp/profile",
    {
      name: "profile361",
      comment: "audit361",
      "only-one": "yes",
      "use-encryption": "required",
      "use-upnp": "no",
      "use-mpls": "no",
      "use-compression": "no",
      "change-tcp-mss": "yes",
      "use-ipv6": "yes",
      "bridge-learning": "no",
      "address-list": "audit361",
      "local-address": "192.0.2.1",
      "remote-address": "192.0.2.2",
      "dns-server": "192.0.2.3",
      "wins-server": "192.0.2.4",
      "idle-timeout": "1m",
      "session-timeout": "1h",
      "rate-limit": "5M/5M",
      "queue-type": "default/default",
      "parent-queue": "none",
      "insert-queue-before": "first",
      "interface-list": "list361",
      bridge: "br361",
      "bridge-horizon": 2,
      "bridge-port-trusted": false,
      "bridge-port-vid": 161,
      "bridge-port-priority": 64,
      "bridge-path-cost": 12,
      "incoming-filter": "forward",
      "outgoing-filter": "forward",
      "dhcpv6-lease-time": "1h",
      "dhcpv6-pd-pool": "pd361",
      "dhcpv6-use-radius": false,
      "remote-ipv6-prefix-pool": "v6361",
      "remote-ipv6-prefix-reuse": false,
      "on-up": "note361",
      "on-down": "",
    },
    { confirm_scripts: true },
  ],
  [
    "/radius",
    {
      disabled: true,
      comment: "audit361",
      "accounting-backup": false,
      "accounting-port": 1813,
      address: "192.0.2.10",
      "authentication-port": 1812,
      "called-id": "lab361",
      certificate: "none",
      domain: "lab.invalid",
      protocol: "udp",
      "radsec-timeout": "3300ms",
      realm: "lab.invalid",
      "require-message-auth": "yes-for-request-resp",
      service: "ppp,dot1x",
      "src-address": "192.0.2.1",
      timeout: "1100ms",
    },
    { secret: "fixture-secret-361" },
  ],
  [
    "/interface/dot1x/client",
    {
      disabled: true,
      comment: "audit361",
      "anon-identity": "anon361",
      certificate: "none",
      "check-certificate": "yes",
      "eap-methods": "eap-peap,eap-mschapv2",
      identity: "id361",
      interface: "ether2",
    },
    { secret: "fixture-secret-361" },
  ],
  [
    "/interface/dot1x/server",
    {
      disabled: true,
      comment: "audit361",
      accounting: true,
      "auth-timeout": "60s",
      "auth-types": "dot1x",
      "guest-vlan-id": 111,
      interface: "ether3",
      "interim-update": "5m",
      "reauth-period": "1h",
      "reject-vlan-id": 112,
      "retrans-timeout": "1s",
      "server-fail-vlan-id": 113,
    },
    {},
  ],
  [
    "/interface/lte/apn",
    {
      name: "apn361",
      comment: "audit361",
      "add-default-route": true,
      apn: "apn361",
      authentication: "chap",
      "default-route-distance": 10,
      "ip-type": "auto",
      "ipv6-interface": "ether3",
      "use-network-apn": false,
      "use-peer-dns": false,
      user: "user361",
    },
    { secret: "fixture-secret-361" },
  ],
  [
    "/interface/ppp-client",
    {
      disabled: true,
      comment: "audit361",
      "data-channel": 0,
      "max-mtu": 1400,
      "max-mru": 1400,
      "modem-init": "",
      mrru: 1600,
      "null-modem": false,
      port: "serial0",
      profile: "default-encryption",
      name: "serial361",
      allow: "mschap2",
      "add-default-route": true,
      apn: "lab361",
      "dial-command": "ATDT",
      "dial-on-demand": false,
      "info-channel": 0,
      "keepalive-timeout": 20,
      "network-mode": "auto",
      phone: "*99#",
      "remote-address": "192.0.2.7",
      "use-peer-dns": false,
      user: "user361",
      "default-route-distance": 43,
    },
    { ppp_password: "fixture-ppp_password-361", sim_pin: "4361" },
  ],
  [
    "/interface/ppp-server",
    {
      disabled: true,
      comment: "audit361",
      "data-channel": 0,
      "max-mtu": 1400,
      "max-mru": 1400,
      "modem-init": "",
      mrru: 1600,
      "null-modem": false,
      port: "serial0",
      profile: "default-encryption",
      name: "server361",
      authentication: "mschap2",
      "ring-count": 2,
    },
    {},
  ],
  [
    "/radius",
    {
      disabled: true,
      comment: "audit361",
      "accounting-backup": false,
      "accounting-port": 1813,
      address: "2001:db8:5::1",
      "authentication-port": 1812,
      "called-id": "lab361",
      certificate: "lab361",
      domain: "lab.invalid",
      protocol: "radsec",
      "radsec-timeout": "3300ms",
      realm: "lab.invalid",
      "require-message-auth": "yes-for-request-resp",
      service: "dot1x",
      "src-address": "2001:db8:5::2",
      timeout: "1100ms",
    },
    {},
  ],
  [
    "/interface/dot1x/client",
    {
      disabled: true,
      comment: "audit361",
      "anon-identity": "anon361",
      certificate: "lab361",
      "check-certificate": "yes",
      "eap-methods": "eap-tls",
      identity: "id361",
      interface: "ether3",
    },
    {},
  ],
  [
    "/interface/dot1x/server",
    {
      disabled: true,
      comment: "audit361",
      accounting: true,
      "auth-timeout": "60s",
      "auth-types": "dot1x,mac-auth",
      interface: "ether2",
      "interim-update": "5m",
      "mac-auth-mode": "mac-as-username",
      "radius-mac-format": "XX:XX:XX:XX:XX:XX",
      "reject-vlan-id": 112,
      "retrans-timeout": "1s",
      "server-fail-vlan-id": 113,
      "reauth-timeout": "1h",
    },
    {},
  ],
  [
    "/interface/lte/apn",
    {
      name: "pt361",
      comment: "audit361",
      "add-default-route": true,
      apn: "apn361",
      authentication: "chap",
      "default-route-distance": 10,
      "ip-type": "auto",
      "passthrough-interface": "ether2",
      "passthrough-mac": "02:00:00:00:03:61",
      "passthrough-subnet-size": 32,
      "use-network-apn": false,
      "use-peer-dns": false,
      user: "user361",
    },
    { secret: "fixture-secret-361" },
  ],
  [
    provider,
    { name: "lab", type: "hkdf", disabled: true, "key-size": 256, "hkdf-hash": "sha512" },
    { hkdf_secret: "ab".repeat(32) },
  ],
  [provider, { ...qkd, "key-size": 512, "qkd-cache-size": 0 }, {}],
];
test("require exact access settings, compatible transport and lossless timing", async () => {
  for (const [index, patch, extra] of [
    [0, { "session-timeout": "1500ms", "on-up": "" }, {}],
    [0, { "on-up": ":nothing" }, {}],
    [0, {}, { confirm_scripts: false }],
    [1, { timeout: "9ms" }, {}],
    [1, { address: "192.0.2.4/32" }, {}],
    [1, { "src-address": "2001:db8::1@main" }, {}],
    [1, { service: "all" }, {}],
    [1, { protocol: "tcp" }, {}],
    [1, { "radsec-timeout": "60001ms" }, {}],
    [1, { "require-message-auth": "no" }, {}],
    [2, { "check-certificate": "no" }, {}],
    [3, { "reauth-timeout": "3h" }, {}],
    [3, { "retrans-timeout": "101ms" }, {}],
    [3, { "interim-update": "1.5s" }, {}],
    [4, { "passthrough-interface": "ether2" }, {}],
    [5, { "max-mru": 1601 }, {}],
    [5, { "keepalive-timeout": "disabled" }, {}],
    [6, { "ring-count": 101 }, {}],
    [7, {}, { secret: "unused" }],
    [8, { certificate: "none" }, {}],
    [9, { "guest-vlan-id": 40 }, {}],
  ] as const) {
    const [menu, base, credentials] = accessCases[index]!;
    expect(
      await run(resetTool, {
        menu,
        id: "*A",
        properties: { ...base, ...patch },
        ...credentials,
        ...extra,
      }),
    ).toContain("Error:");
  }
  expect(command.mock.calls.some(([s]) => s.includes(" reset numbers="))).toBe(false);
});
test("RADIUS returns the new ID when multiple entries share an address", async () => {
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  const reply = await run("add_radius_server", {
    address: "2001:db8::1@blue",
    secret: "fixture-secret",
    disabled: true,
  });
  expect(reply).toContain("verified *F");
  expect(command.mock.calls[0]?.[0]).toContain(":put [/radius add address=2001:db8::1@blue");
  expect(command.mock.calls[0]?.[0]).not.toContain("service=");
  expect(command.mock.calls[1]?.[0]).toContain(".id=");
});

test("RADIUS copies check the stored address and override the source transport", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  const reply = await run("add_radius_server", {
    address: "192.0.2.1@main",
    service: "login, ppp",
    secret: "fixture-secret",
    disabled: true,
    copy_from: "*A",
  });
  expect(reply).toContain("verified *F");
  expect(command.mock.calls[1]?.[0]).toBe(":put [:len [/radius find where address=192.0.2.1]]");
  expect(command.mock.calls[2]?.[0]).toContain("protocol=udp certificate=none");
  expect(command.mock.calls[3]?.[0]).toBe(":put [/radius find where address=192.0.2.1]");
});

test("RADIUS validates server and source addresses, service names and stable IDs", async () => {
  for (const patch of [
    { address: "router.invalid" },
    { address: "192.0.2.1/32" },
    { address: "192.0.2.1@" },
    { address: "192.0.2.1@a@b" },
    { address: "fe80::1%ether2" },
    { src_address: "192.0.2.1@main" },
    { service: "login,all" },
    { service: "login,,ppp" },
    { radius_id: "0" },
    { unset: ["protocol"] },
  ]) {
    await expect(run("update_radius_server", { radius_id: "*A", ...patch })).rejects.toThrow();
  }
  expect(
    await run("add_radius_server", {
      address: "2001:db8::1",
      protocol: "radsec",
      certificate: "none",
    }),
  ).toContain("certificate");
  expect(
    await run("update_radius_server", { radius_id: "*A", called_id: "test", unset: ["called-id"] }),
  ).toContain("only once");
  expect(command).not.toHaveBeenCalled();
});

test("RADIUS clears optional properties using the values accepted by its menu", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("0 address=192.0.2.1 disabled=yes");
  await run("update_radius_server", {
    radius_id: "*1",
    unset: ["service", "src_address", "called-id", "domain", "realm", "certificate", "comment"],
  });
  expect(command.mock.calls[0]?.[0]).toBe(
    '/radius set *1 service="" src-address=0.0.0.0 called-id="" domain="" realm="" certificate=none comment=""',
  );
});

test("RADIUS sends explicit empty filters and leaves omitted values alone", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("0 address=192.0.2.1 disabled=yes");
  await run("update_radius_server", { radius_id: "*1", service: "", domain: "", called_id: "" });
  expect(command.mock.calls[0]?.[0]).toBe('/radius set *1 service="" called-id="" domain=""');
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  await run("add_radius_server", {
    address: "192.0.2.1",
    service: "login",
    secret: "fixture-secret",
    realm: "",
    copy_from: "*1",
    disabled: true,
  });
  expect(command.mock.calls[4]?.[0]).toContain('service=login realm=""');
});

test("RadSec accepts a certificate without a UDP secret and UDP still requires a secret", async () => {
  const entry = { address: "192.0.2.4", service: "ppp", disabled: true };
  expect(await run("add_radius_server", entry)).toContain("secret");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("0 address=192.0.2.4 disabled=yes");
  await run("add_radius_server", {
    ...entry,
    protocol: "radsec",
    certificate: "test",
    timeout: "11ms",
    radsec_timeout: "60s",
  });
  expect(command.mock.calls[0]![0]).toContain('secret=""');
  expect(command.mock.calls[0]![0]).toContain("protocol=radsec");
  command.mockResolvedValueOnce("failure: secret=do-not-log");
  expect(
    await run("update_radius_server", { radius_id: "*1", secret: "do-not-log" }),
  ).not.toContain("do-not-log");
});
test("dedicated PPP profile and RADIUS tools respect RouterOS precision and ranges", () => {
  const catalog = moduleCatalog.flatMap((m) => m.tools);
  for (const name of ["create_ppp_profile", "update_ppp_profile"]) {
    const shape = catalog.find((t) => t.name === name)!.inputSchema!;
    for (const [key, max] of [
      ["bridge_port_priority", 255],
      ["bridge_path_cost", 200000000],
      ["bridge_horizon", 4294967295],
    ] as const) {
      expect(z.safeParse(shape[key]!, max).success).toBe(true);
      expect(z.safeParse(shape[key]!, max + 1).success).toBe(false);
    }
    for (const key of ["idle_timeout", "session_timeout", "dhcpv6_lease_time"])
      expect(z.safeParse(shape[key]!, "1500ms").success).toBe(false);
  }
  for (const name of ["add_radius_server", "update_radius_server"]) {
    const shape = catalog.find((t) => t.name === name)!.inputSchema!;
    for (const field of ["timeout", "radsec_timeout"]) {
      for (const val of ["60s", "10ms", "11ms"])
        expect(z.safeParse(shape[field]!, val).success).toBe(true);
      for (const val of ["9ms", "61s", "11.1ms"])
        expect(z.safeParse(shape[field]!, val).success).toBe(false);
    }
  }
});
const vpnCases: typeof hotspotCases = [
  [
    "/interface/l2tp-ether",
    {
      name: "ether-alt360",
      disabled: true,
      comment: "lab360",
      "allow-fast-path": false,
      "circuit-id": "alt360",
      "connect-to": "192.0.2.2",
      "cookie-length": "0",
      "digest-hash": "sha1",
      "l2tp-proto-version": "l2tpv3-udp",
      "mac-address": "02:00:00:00:03:62",
      mtu: 1400,
      "use-ipsec": false,
      "use-l2-specific-sublayer": false,
      "unmanaged-mode": true,
      "local-address": "192.0.2.1",
      "local-session-id": 11,
      "local-tunnel-id": 13,
      "remote-session-id": 12,
      "remote-tunnel-id": 14,
    },
    { peer_cookie: "aabbccdd", send_cookie: "1234567890abcdef" },
  ],
  [
    "/interface/ovpn-server/server",
    {
      name: "ovpn360",
      disabled: true,
      auth: "sha256",
      cipher: "aes256-gcm",
      certificate: "lab360",
      comment: "lab360",
      "default-profile": "default-encryption",
      "enable-tun-ipv6": true,
      "ipv6-prefix-len": 64,
      "keepalive-timeout": 60,
      "mac-address": "02:00:00:00:03:60",
      "max-mtu": 1400,
      mode: "ip",
      netmask: 24,
      port: 1194,
      protocol: "udp",
      "push-routes": "192.0.2.1",
      "push-routes-ipv6": "2001:db8:2::/64",
      "redirect-gateway": "disabled",
      "reneg-sec": 3600,
      "require-client-certificate": true,
      "tls-version": "min-1.2",
      "tun-server-ipv6": "2001:db8:1::1",
      "user-auth-method": "mschap2",
      vrf: "main",
    },
    {},
  ],
  [
    "/ppp/l2tp-secret",
    { address: "192.0.2.5/32", comment: "lab360" },
    { secret: "fixture-vpn-360-secret" },
  ],
  [
    "/interface/l2tp-ether",
    {
      name: "ether360",
      disabled: true,
      comment: "lab360",
      "allow-fast-path": false,
      "circuit-id": "test360",
      "connect-to": "192.0.2.2",
      "cookie-length": "8-bytes",
      "digest-hash": "sha1",
      "l2tp-proto-version": "l2tpv3-udp",
      "mac-address": "02:00:00:00:03:61",
      mtu: 1400,
      "use-ipsec": true,
      "use-l2-specific-sublayer": true,
      "unmanaged-mode": false,
    },
    { ipsec_secret: "fixture-vpn-360-ipsec_secret" },
  ],
];
test("VPN resets reject changes in tunnel mode and missing client verification", async () => {
  for (const [menu, base, credentials] of vpnCases) {
    const properties = { ...base };
    if (menu === "/interface/l2tp-ether")
      properties["unmanaged-mode"] = !properties["unmanaged-mode"];
    else if (menu === "/interface/ovpn-server/server")
      properties["require-client-certificate"] = false;
    else properties.address = "192.0.2.5";
    expect(await run(resetTool, { menu, id: "*A", properties, ...credentials })).toContain(
      "Error:",
    );
  }
  expect(command).not.toHaveBeenCalled();
});
const pppCases: typeof hotspotCases = [
  [
    "/interface/pppoe-client",
    {
      ...dialClient,
      profile: "default",
      "service-name": "service359",
      "ac-name": "provider359",
      "host-uniq": "1234abcd",
      interface: "ether2",
      allow: "chap,mschap2",
      "use-peer-dns": false,
    },
    pppPassword,
  ],
  [
    "/interface/pppoe-server/server",
    {
      ...disabledPpp,
      "accept-empty-service": false,
      "accept-untagged": false,
      authentication: "mschap2",
      "default-profile": "default",
      interface: "ether2",
      "keepalive-timeout": 30,
      "max-mru": 1450,
      "max-mtu": 1450,
      "max-sessions": 3,
      mrru: 1600,
      "one-session-per-host": true,
      "pado-delay": 350,
      "pppoe-over-vlan-range": "311-313",
      "service-name": "lab359",
    },
    {},
  ],
  [
    "/interface/sstp-client",
    {
      ...remoteClient,
      "add-sni": true,
      authentication: "mschap2",
      certificate: "none",
      ciphers: "aes256-gcm-sha384",
      "http-proxy": "192.0.2.5",
      "proxy-port": 3128,
      pfs: "required",
      port: 8443,
      "tls-version": "min-1.2",
      "verify-server-address-from-certificate": true,
      "verify-server-certificate": true,
    },
    pppPassword,
  ],
  [
    "/interface/l2tp-client",
    {
      ...remoteClient,
      allow: "mschap2",
      "use-peer-dns": "no",
      "use-ipsec": true,
      "allow-fast-path": false,
      "src-address": "192.0.2.1",
      "random-source-port": true,
      "l2tp-proto-version": "l2tpv3-udp",
      "l2tpv3-circuit-id": "test359",
      "l2tpv3-cookie-length": "8-bytes",
      "l2tpv3-digest-hash": "sha1",
    },
    { ...pppPassword, ipsec_secret: "ipsec-fixture" },
  ],
  [
    "/interface/ovpn-client",
    {
      ...pppClient,
      "connect-to": "192.0.2.2",
      auth: "sha256",
      cipher: "aes256-gcm",
      certificate: "none",
      "disconnect-notify": true,
      "mac-address": "02:00:00:00:03:59",
      mode: "ip",
      port: 1194,
      protocol: "udp",
      "route-nopull": true,
      "tls-version": "min-1.2",
      "use-peer-dns": "no",
      "verify-server-certificate": true,
    },
    pppPassword,
  ],
  [
    "/interface/pptp-client",
    { ...remoteClient, allow: "mschap2", "use-peer-dns": "no" },
    pppPassword,
  ],
  [
    "/ppp/secret",
    {
      ...disabledPpp,
      name: "acct359",
      "caller-id": "02:00:00:00:03:58",
      "ipv6-routes": "2001:db8:20::/64",
      "limit-bytes-in": "9007199254740993",
      "limit-bytes-out": "4294967297",
      "local-address": "192.0.2.1",
      "remote-address": "192.0.2.2",
      "remote-ipv6-prefix": "2001:db8:10::/64",
      profile: "default",
      service: "pppoe",
      routes: "198.51.100.0/28",
    },
    pppPassword,
  ],
];
test("PPP resets reject incomplete access rules, ignored fields and unsafe numeric limits", async () => {
  for (const [i, patch, extra] of [
    [0, { disabled: false }],
    [0, { allow: "" }],
    [0, { "add-default-route": false }],
    [0, { "host-uniq": "abc" }],
    [0, { password: "inline" }],
    [1, { "pppoe-over-vlan-range": "4095" }],
    [1, { "pado-delay": 10001 }],
    [1, { "accept-untagged": undefined }],
    [2, { "verify-server-address-from-certificate": false }],
    [2, { "proxy-port": undefined }],
    [2, { "tls-version": "any" }],
    [3, { "use-ipsec": false }],
    [3, { "allow-fast-path": true }],
    [3, { "l2tp-proto-version": "l2tpv2" }],
    [3, {}, { ipsec_secret: undefined }],
    [4, { protocol: "tcp" }],
    [4, { "verify-server-certificate": false }],
    [4, { "max-mtu": 63 }],
    [5, { "max-mtu": 1501 }],
    [5, {}, { ppp_password: undefined }],
    [6, { service: "any" }],
    [6, { "caller-id": undefined }],
    [6, { "limit-bytes-in": 9007199254740992 }],
    [6, { "limit-bytes-out": undefined }],
  ] as const) {
    const [menu, base, credentials] = pppCases[i]!;
    const properties = Object.fromEntries(
      Object.entries({ ...base, ...patch }).filter(([, v]) => v !== undefined),
    );
    expect(
      await run(resetTool, { menu, id: "*A", properties, ...credentials, ...extra }),
    ).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
});
test("Dedicated PPP tools enforce the same router size limits and disabled keywords", () => {
  const catalog = moduleCatalog.flatMap((m) => m.tools);
  for (const [name, min, max] of [
    ["create_pppoe_client", 512, 16384],
    ["update_pppoe_client", 512, 16384],
    ["create_pppoe_server", 512, 16384],
    ["update_pppoe_server", 512, 16384],
    ["create_l2tp_client", 512, 65535],
    ["create_sstp_client", 512, 65535],
    ["create_pptp_client", 512, 1500],
    ["create_ovpn_client", 64, 65535],
    ["update_ovpn_client", 64, 65535],
    ["set_sstp_server", 512, 18432],
    ["set_pptp_server", 512, 1500],
    ["set_l2tp_server", 512, 65535],
    ["set_ovpn_server", 64, 65535],
    ["add_ovpn_server", 64, 65535],
    ["update_ovpn_server", 64, 65535],
  ] as const) {
    const spec = catalog.find((t) => t.name === name)!.inputSchema!;
    for (const key of name.includes("ovpn") ? ["max_mtu"] : ["max_mtu", "max_mru"]) {
      for (const value of [min, max]) expect(z.safeParse(spec[key]!, value).success).toBe(true);
      for (const value of [min - 1, max + 1])
        expect(z.safeParse(spec[key]!, value).success).toBe(false);
      if (name.includes("pppoe")) expect(z.safeParse(spec[key]!, "auto").success).toBe(true);
    }
    if (name === "set_l2tp_server") {
      expect(z.safeParse(spec.max_sessions!, "unlimited").success).toBe(true);
      expect(z.safeParse(spec.max_sessions!, 4294967296).success).toBe(false);
    }
    if (name.endsWith("ovpn_server")) {
      expect(z.safeParse(spec.ipv6_prefix_len!, 0).success).toBe(false);
      expect(z.safeParse(spec.ipv6_prefix_len!, 128).success).toBe(true);
      expect(z.safeParse(spec.reneg_sec!, 4294967296).success).toBe(false);
      expect(z.safeParse(spec.keepalive_timeout!, 2147483648).success).toBe(false);
    }
    if (name.includes("ovpn")) continue;
    for (const value of ["disabled", 1500, "16384"])
      expect(z.safeParse(spec.mrru!, value).success).toBe(true);
    for (const value of [1499, "16385"]) expect(z.safeParse(spec.mrru!, value).success).toBe(false);
    expect(z.safeParse(spec.keepalive_timeout!, "disabled").success).toBe(true);
    expect(z.safeParse(spec.keepalive_timeout!, "2147483648").success).toBe(false);
    if (name.endsWith("pppoe_server")) {
      expect(z.safeParse(spec.pado_delay!, 10001).success).toBe(false);
      expect(z.safeParse(spec.max_sessions!, "unlimited").success).toBe(true);
    }
  }
});
const disabledIpsec = { disabled: true, comment: "review358" };
const peerReset = {
  ...disabledIpsec,
  name: "peer358",
  address: "192.0.2.2/32",
  "local-address": "192.0.2.1",
  "exchange-mode": "ike2",
  profile: "phase358",
  port: 500,
  passive: false,
  "send-initial-contact": true,
};
const templateReset = {
  ...disabledIpsec,
  template: true,
  "src-address": "192.0.2.0/28",
  "dst-address": "198.51.100.0/28",
  protocol: "all",
  proposal: "esp358",
};
const identityReset = {
  ...disabledIpsec,
  peer: "peer358",
  "my-id": "fqdn:lab.invalid",
  "remote-id": "fqdn:other.invalid",
  "generate-policy": "no",
  "match-by": "remote-id",
  "mode-config": "none",
  "policy-template-group": "default",
};
const ipsecCases: typeof hotspotCases = [
  ["/ip/ipsec/peer", peerReset, { ppk_secret: "ppk-fixture" }],
  [
    "/ip/ipsec/policy",
    {
      ...templateReset,
      template: false,
      peer: "peer358",
      protocol: "tcp",
      "src-port": 443,
      "dst-port": 8443,
      action: "encrypt",
      level: "require",
      tunnel: true,
      "ipsec-protocols": "esp",
    },
    {},
  ],
  [
    "/ip/ipsec/profile",
    {
      name: "phase358",
      "dh-group": "ecp256,ecp384",
      "enc-algorithm": "aes-256",
      "hash-algorithm": "sha256",
      "prf-algorithm": "sha256",
      lifetime: "6h",
      "nat-traversal": true,
      ppk: "psk",
      "proposal-check": "strict",
      lifebytes: 1048576,
      "dpd-interval": "45s",
      "dpd-maximum-failures": 5,
    },
    {},
  ],
  [
    "/ip/ipsec/proposal",
    {
      ...disabledIpsec,
      name: "esp358",
      "auth-algorithms": "",
      "enc-algorithms": "aes-256-gcm",
      "pfs-group": "ecp256",
      lifetime: "30m",
    },
    {},
  ],
  [
    "/ip/ipsec/identity",
    { ...identityReset, "auth-method": "pre-shared-key", "notrack-chain": "chain358" },
    { ipsec_secret: "psk-fixture" },
  ],
  ["/interface/xfrm", { ...disabledIpsec, name: "xfrm358", mtu: 1400 }, {}],
  ["/ip/ipsec/policy", { ...templateReset, group: "default" }, {}],
  [
    "/ip/ipsec/identity",
    {
      ...identityReset,
      "auth-method": "eap",
      "eap-methods": "eap-peap",
      username: "lab",
      "remote-certificate": "remote",
    },
    { ipsec_password: "eap-fixture" },
  ],
  [
    "/ip/ipsec/identity",
    {
      ...identityReset,
      "auth-method": "digital-signature",
      "match-by": "certificate",
      certificate: "local",
      "remote-certificate": "remote",
    },
    {},
  ],
];
test.each(ipsecCases)(
  "IPsec and XFRM verify disabled or unused %s on the same row",
  async (menu, properties, credentials) => {
    const request = { menu, properties, id: "*A", ...credentials };
    let state = "a".repeat(128),
      verified = true,
      writes = 0;
    const fields = [
      "numbers",
      ...Object.keys(properties),
      ...Object.keys(resetCredentials[menu] ?? {}),
    ];
    command.mockImplementation(async (text) => {
      if (text.includes("/console inspect"))
        return ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
      if (text.includes(" reset numbers=")) {
        writes++;
        return "";
      }
      if (text.includes(":local state [")) return `${state}\r\ntrue`;
      if (text.startsWith(":put (") || text.startsWith(":do {")) return String(verified);
      if (text.includes("print count-only")) return verified ? "1" : "0";
      throw new Error("Unexpected IPsec command");
    });
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    const [guard, write] = plan.command.split(" reset numbers=*A ");
    expect(guard).toContain(".id=*A");
    for (const k of Object.keys(properties)) expect(write).toContain(`${k}=`);
    if (menu.endsWith("/profile") || menu.endsWith("/proposal")) {
      expect(guard).toContain("!default");
      expect(guard).toContain("disabled!=yes");
      if (menu.endsWith("/profile")) expect(guard).toContain("and ppk=psk");
    } else expect(guard).toContain("disabled=yes");
    if (menu.endsWith("/peer")) {
      expect(write).toContain(
        "; /ip ipsec peer set numbers=*A address=192.0.2.2/32 passive=no port=500",
      );
      const plain = await run(resetTool, { menu, id: "*A", properties });
      expect(JSON.parse(z.string().parse(plain)).command).toContain('ppk-secret=""');
    }
    if (menu.endsWith("/policy")) {
      expect(guard).toContain("!default and !active");
      expect(write).toContain(
        "; /ip ipsec policy set numbers=*A src-address=192.0.2.0/28 dst-address=198.51.100.0/28",
      );
    }
    if (menu.endsWith("/identity")) expect(guard).toContain("!key and !remote-key");
    const apply = { ...request, confirm_target: plan.confirm_target };
    for (const [key, value] of Object.entries(credentials)) {
      expect(write).toContain(`"<${key}>"`);
      expect(JSON.stringify([plan, command.mock.calls])).not.toContain(value);
      expect(await run(resetTool, { ...apply, [key]: "other-fixture" })).toContain("changed");
    }
    state = "b".repeat(128);
    expect(await run(resetTool, apply)).toContain("changed");
    expect(writes).toBe(0);
    state = "a".repeat(128);
    expect(await run(resetTool, apply)).toContain("verified");
    verified = false;
    expect(await run(resetTool, apply)).toContain("unconfirmed");
  },
);
test("IPsec resets reject incompatible credentials, algorithms and missing selector fields", async () => {
  for (const [i, patch, extra] of [
    [0, { passive: true }],
    [0, { address: "" }],
    [0, { disabled: false }],
    [0, { "ppk-secret": "inline" }],
    [1, { "dst-address": "invalid" }],
    [1, { "sa-dst-address": "192.0.2.1" }],
    [1, { level: "" }],
    [2, { name: "default" }],
    [2, { "dpd-interval": "disable-dpd" }],
    [2, { "nat-traversal": undefined }],
    [3, { "auth-algorithms": "sha256" }],
    [3, { name: "default" }],
    [4, { certificate: "unexpected" }],
    [4, {}, { ipsec_secret: undefined }],
    [4, {}, { ipsec_password: "wrong" }],
    [5, { mtu: 12 }],
    [6, { peer: "p" }],
    [7, { "remote-certificate": "none" }],
    [8, { "remote-id": "ignore" }],
  ] as const) {
    const [menu, base, credentials] = ipsecCases[i]!;
    const properties = Object.fromEntries(
      Object.entries({ ...base, ...patch }).filter(([, v]) => v !== undefined),
    );
    expect(
      await run(resetTool, { menu, id: "*A", properties, ...credentials, ...extra }),
    ).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
});
const tunnelBase = {
  name: "lab357",
  disabled: true,
  "clamp-tcp-mss": true,
  comment: "reviewed",
  "dont-fragment": "inherit",
  keepalive: "12s,5",
  mtu: 1400,
  "local-address": "192.0.2.1",
  "remote-address": "192.0.2.2",
};
const ipv4Tunnel = { ...tunnelBase, dscp: 22, "allow-fast-path": false };
const ipv6Tunnel = {
  ...tunnelBase,
  "local-address": "2001:db8::1",
  "remote-address": "2001:db8::2",
};
const eoipFields = {
  "tunnel-id": 357,
  "mac-address": "02:00:00:00:03:57",
  arp: "enabled",
  "arp-accept": false,
  "arp-timeout": "2m",
  "loop-protect": "on",
  "loop-protect-disable-time": "2m",
  "loop-protect-send-interval": "7s",
};
const tunnelKey = { ipsec_secret: "tunnel-fixture" };
const tunnelCases: typeof hotspotCases = [
  ["/interface/gre", ipv4Tunnel, tunnelKey],
  ["/interface/ipip", ipv4Tunnel, tunnelKey],
  ["/interface/eoip", { ...ipv4Tunnel, ...eoipFields }, tunnelKey],
  ["/interface/gre6", ipv6Tunnel, {}],
  ["/interface/ipipv6", { ...ipv6Tunnel, dscp: "inherit" }, {}],
  ["/interface/eoipv6", { ...ipv6Tunnel, ...eoipFields, dscp: 0 }, {}],
  ["/interface/6to4", { ...tunnelBase, dscp: 63 }, {}],
];
test("Tunnel resets require disabled peers, verifiable fields and a compatible key", async () => {
  for (const [index, patch, extra] of [
    [0, { disabled: false }],
    [0, { "allow-fast-path": true }],
    [0, { "local-address": "::1" }],
    [0, { "remote-address": "0.0.0.0" }],
    [0, { mtu: 1 }],
    [0, { keepalive: "5s,0" }],
    [1, { keepalive: "5s,2147484" }],
    [2, { "arp-timeout": "500ms" }],
    [5, { "loop-protect-disable-time": "500ms" }],
    [0, { dscp: 64 }],
    [0, { "ipsec-secret": "inline" }],
    [2, { "tunnel-id": 65536 }],
    [2, { "mac-address": "01:00:00:00:00:01" }],
    [3, { dscp: 1 }],
    [3, {}, tunnelKey],
    [4, { "remote-address": "192.0.2.2" }],
    [5, { "loop-protect": "invalid" }],
    [6, {}, tunnelKey],
  ] as const) {
    const [menu, base, credentials] = tunnelCases[index]!;
    expect(
      await run(resetTool, {
        menu,
        id: "*A",
        properties: { ...base, ...patch },
        ...credentials,
        ...extra,
      }),
    ).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
});
const transferCases: typeof hotspotCases = [
  [
    "/file/sync",
    {
      "local-path": "lab356/",
      "remote-path": "remote356/",
      "remote-address": "192.0.2.1,2001:db8::1",
      mode: "download",
      user: "lab356",
      disabled: true,
      comment: "reviewed",
    },
    { sync_password: "fixture-sync356" },
  ],
  [
    "/port/remote-access",
    {
      port: "serial0",
      channel: 0,
      protocol: "tcp-client",
      "ip-port": 13561,
      "local-address": "2001:db8::20",
      "remote-addresses": "2001:db8::30@2200",
      "log-file": "",
      disabled: true,
      comment: "reviewed",
    },
    {},
  ],
  [
    "/tool/netinstall",
    {
      interface: "ether2",
      "mac-address": "02:00:00:00:03:56",
      "ip-range": "192.0.2.40-192.0.2.50",
      version: "7.26rc4",
      "allow-etherboot": false,
      "allow-flashfig": false,
      wait: true,
      "install-once": true,
      "keep-old-configuration": false,
      "apply-default-configuration": false,
      "remove-branding": false,
      "auto-reboot": "none",
      "extra-packages": "container,rose-storage",
      "script-file": "lab356/script.rsc",
      "mode-file": "lab356/mode.rsc",
      "branding-and-custom-packages": "lab356/branding.dpk",
      disabled: true,
      comment: "reviewed",
    },
    { confirm_files: true },
  ],
];
test("Service resets reject incomplete endpoints, log capture and unreviewed Netinstall files", async () => {
  for (const [index, patch, extra] of [
    [0, { "local-path": "../unsafe" }, {}],
    [0, { mode: "invalid" }, {}],
    [0, { "remote-address": "192.0.2.1,192.0.2.1" }, {}],
    [0, {}, { sync_password: undefined }],
    [0, {}, { confirm_files: true }],
    [1, { "log-file": "traffic.txt" }, {}],
    [1, { "remote-addresses": "2001:db8::30" }, {}],
    [1, { "ip-port": 0 }, {}],
    [1, { "local-address": "192.0.2.4" }, {}],
    [1, { disabled: false }, {}],
    [2, { "mac-address": "00:00:00:00:00:00" }, {}],
    [2, { "keep-old-configuration": true }, {}],
    [2, { "apply-default-configuration": true }, {}],
    [2, {}, { confirm_files: undefined }],
  ] as const) {
    const [menu, base, credentials] = transferCases[index]!;
    expect(
      await run(resetTool, {
        menu,
        id: "*A",
        properties: { ...base, ...patch },
        ...credentials,
        ...extra,
      }),
    ).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
});
const credentialCases: typeof hotspotCases = [
  ["/system/ntp/key", { "key-id": 355, comment: "" }, { secret: "fixture-ntp354" }],
  [
    "/system/package/local-update/update-package-source",
    { address: "192.0.2.1", user: "lab354" },
    { secret: "fixture-pack354" },
  ],
  [
    "/snmp/community",
    {
      addresses: "192.0.2.1/32",
      "denied-oids": "1.3.6.1.2.1.1.5",
      "authentication-protocol": "SHA256",
      "encryption-protocol": "AES",
      security: "private",
      disabled: true,
      "read-access": true,
      "write-access": false,
      comment: "reviewed",
    },
    {
      secret: "fixture-name354",
      authentication_password: "fixture-auth354",
      encryption_password: "fixture-priv354",
    },
  ],
];
test("RoMON port reset requires a disabled port, unsigned cost and complete secret list", async () => {
  for (const [changes, secret] of [
    [{ cost: 4294967296 }, "ok"],
    [{ interface: "all" }, "ok"],
    [{ disabled: false }, "ok"],
    [{}, "a,,b"],
  ] as const) {
    const properties = {
      interface: "ether2",
      cost: 355,
      forbid: true,
      disabled: true,
      comment: "reviewed",
      ...changes,
    };
    expect(
      await run(resetTool, { menu: "/tool/romon/port", id: "*A", properties, secret }),
    ).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
});
test("Credential resets reject unsafe targets, incomplete replacements and ignored key comments", async () => {
  for (const [i, patch, extra] of [
    [0, { "key-id": 0 }, {}],
    [0, { comment: "ignored" }, {}],
    [0, {}, { secret: undefined }],
    [1, { address: "0.0.0.0" }, {}],
    [1, { user: "" }, {}],
    [1, {}, { secret: undefined }],
    [2, { disabled: false }, {}],
    [2, { "write-access": true }, {}],
    [2, { addresses: "0.0.0.0/0" }, {}],
    [2, { "denied-oids": undefined }, {}],
    [2, { security: "none" }, {}],
    [2, { "authentication-protocol": "MD5" }, {}],
    [2, {}, { encryption_password: undefined }],
    [2, {}, { authentication_password: "fixture-priv354" }],
  ] as const) {
    const [menu, base, credentials] = credentialCases[i]!;
    expect(
      await run(resetTool, {
        menu,
        id: "*A",
        properties: Object.fromEntries(
          Object.entries({ ...base, ...patch }).filter(([, v]) => v !== undefined),
        ),
        ...credentials,
        ...extra,
      }),
    ).toContain("Error:");
  }
  expect(command.mock.calls.some(([s]) => s.includes(" reset numbers="))).toBe(false);
});
test.each([
  ...hotspotCases,
  ...fileCases,
  ...proxyCases,
  ...dudeCases,
  ...scriptCases,
  ...wirelessSecurityCases,
  ...btrfsCases,
  ...managementCases,
  ...iotCases,
  ...radioCases,
  ...eventCases,
  ...credentialCases,
  ...transferCases,
  ...tunnelCases,
  ...pppCases,
  ...vpnCases,
  ...accessCases,
  [
    "/radius",
    { ...accessCases[1]![1], address: "192.0.2.10@main", "src-address": "0.0.0.0" },
    accessCases[1]![2],
  ] as (typeof accessCases)[number],
  [
    "/radius",
    { ...accessCases[1]![1], address: "2001:db8:5::1@blue", "src-address": "::" },
    accessCases[1]![2],
  ] as (typeof accessCases)[number],
  ...linkCases,
  [
    "/tool/romon/port",
    { interface: "ether2", cost: 355, forbid: true, disabled: true, comment: "reviewed" },
    { secret: "fixture-c,fixture-d" },
  ] as (typeof credentialCases)[number],
])(
  "Access reset verifies %s and keeps credentials off the preview",
  async (menu, properties, credentials) => {
    const spec = resetFields[menu]!;
    const publicFields = [spec.values, spec.switches].filter(Boolean).join(" ").split(" ");
    const fields = ["numbers", ...publicFields, ...Object.keys(resetCredentials[menu] ?? {})];
    expect(
      [
        ...Object.keys(properties),
        ...(menu === provider
          ? properties.type === "hkdf"
            ? Object.keys(qkd)
                .filter((k) => k.startsWith("qkd-"))
                .concat("qkd-cache-size")
            : ["hkdf-hash"]
          : []),
        ...(menu === "/interface/ethernet"
          ? ["equipment-id", "hw-version", "omcc-version", "sw-version", "vendor-id"]
          : []),
        ...(menu === "/interface/vrrp" ? ["group-master"] : []),
        ...(menu === "/interface/ethernet/switch/rule"
          ? ["src-address6", "dst-address6", "traffic-class", "flow-label"]
          : []),
        ...(menu === "/interface/wireless" ? ["master-interface", "security-profile"] : []),
        ...(menu === "/ip/service"
          ? [
              properties.address ? "available-from" : "address",
              ...(properties.certificate ? [] : ["certificate", "tls-version"]),
            ]
          : []),
        ...(menu === "/iot/lora/servers"
          ? properties.protocol === "UDP"
            ? ["port", "certificate", "interval", "ssl"]
            : [
                "netid",
                "joineui",
                "up-port",
                "down-port",
                ...(properties.protocol === "LNS" ? ["interval"] : []),
              ]
          : []),
        ...(menu === "/interface/dot1x/server"
          ? properties["guest-vlan-id"]
            ? ["mac-auth-mode", "radius-mac-format", "reauth-timeout"]
            : ["guest-vlan-id", "reauth-period"]
          : []),
        ...(menu === "/interface/lte/apn"
          ? properties["ipv6-interface"]
            ? ["passthrough-interface", "passthrough-mac", "passthrough-subnet-size"]
            : ["ipv6-interface"]
          : []),
        ...(menu === "/interface/l2tp-ether" && properties["unmanaged-mode"] === false
          ? [
              "local-address",
              "local-tunnel-id",
              "local-session-id",
              "remote-tunnel-id",
              "remote-session-id",
            ]
          : []),
        ...(menu.endsWith("/walled-garden/ip") ? ["dst-host"] : []),
        ...(menu === "/ip/media" ? ["allowed-hostname"] : []),
      ].sort(),
    ).toEqual([...publicFields].sort());
    const request = { menu, properties, id: "*A", ...credentials };
    let saved = "a".repeat(128),
      result = "1",
      proof = true,
      wrote = false;
    command.mockImplementation(async (text) => {
      if (text.includes("/console inspect"))
        return ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
      if (text.startsWith(":put [/system script find")) return "*5";
      if (text.startsWith("/iot mqtt brokers print count-only where name=")) return "1";
      if (text === "/interface print count-only where name=ether2") return "1";
      if (text === '/interface print count-only where name="ether3"') return "1";
      if (text.startsWith(":put [/port get") || text.startsWith("/file print count-only where"))
        return "1";
      if (text.startsWith(":put [/system script get")) return "read;test";
      if (text.includes(" reset numbers=")) {
        wrote = true;
        return "";
      }
      if (text.startsWith(":local rows")) return saved;
      if (text.includes(":local state [") && text.includes(" get number="))
        return `${saved}\r\n${String(!wrote || proof)}`;
      if (text.startsWith(":put ((")) return "true";
      if (text.startsWith("/radius print count-only") && String(properties.address).includes("@")) {
        expect(text).toContain("and !src-address");
        expect(text).not.toContain("@main");
      }
      if (text.includes("print count-only")) return result;
      throw new Error(`Unexpected access reset command ${text.slice(0, 68)}`);
    });
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    const write = plan.command.split(" reset numbers=*A ")[1]!;
    if (menu === "/radius" && String(properties.address).includes("@")) {
      const match = plan.command.split(" reset numbers=*A ")[0]!;
      expect(match).toContain(`and address=${String(properties.address).replace("@main", "")} and`);
      expect(match).toContain("and !src-address");
      expect(write).toContain(`address=${String(properties.address)}`);
    }
    if (menu === provider) {
      expect(plan.command).toContain(
        `.id=*A and disabled=yes and name=lab and type=${String(properties.type)}`,
      );
      if (properties.type === "qkd") {
        expect(plan.command).toContain('and hkdf-secret=""');
        expect(plan.command).toContain("/certificate find where name=lab-cert and private-key=yes");
        expect(write).toContain("qkd-cache-size=0");
      } else {
        expect(plan.command).toContain("qkd-certificate=none");
        const read = command.mock.calls.find(([text]) => text.includes(":local state ["))![0];
        const salt = read.match(/:convert \("([a-f0-9]+)"/)![1]!;
        expect(read).toContain(
          createHash("sha512").update(salt).update("AB".repeat(32)).digest("hex"),
        );
      }
    }
    if (menu.startsWith("/interface/ethernet/switch")) {
      const chip = menu.endsWith("/switch");
      expect(plan.command).toContain(
        chip ? "!invalid and name=switch1" : "!dynamic and switch=switch1 and ports=",
      );
      const invalid = chip
        ? [{ "mirror-target": "ether2" }, { name: " " }]
        : menu.endsWith("/host")
          ? [
              { drop: undefined },
              { "vlan-id": 4096 },
              { "share-vlan-learned": undefined },
              { mirror: true },
            ]
          : [
              { disabled: false },
              { ports: "ether2," },
              { "new-dst-ports": "" },
              { "new-dst-ports": " " },
              { "traffic-class": 3 },
              { "flow-label": 1048576 },
              { dscp: 64 },
            ];
      for (const patch of invalid) {
        const changes = Object.fromEntries(
          Object.entries({ ...properties, ...patch }).filter(([, v]) => v !== undefined),
        );
        expect(await run(resetTool, { ...request, properties: changes })).toContain("Error:");
      }
      expect(await run(resetTool, { ...request, confirm_drop: true })).toContain("Error:");
      if (chip) {
        expect(plan.command).toContain("and switch-all-ports=no");
        expect(plan.command).toContain('->"cpu-flow-control")]!="nothing"');
      } else if (menu.endsWith("/host"))
        expect(plan.command).toContain("and vlan-id=4095 and share-vlan-learned=no and drop=yes");
      else expect(plan.command).toContain("and disabled=yes");
      fields.push("future-action");
      expect(await run(resetTool, request)).toContain("additional settings");
      fields.pop();
    }
    if (menu.startsWith("/dude/")) {
      if (menu === "/dude/service") expect(plan.warning).toContain("database reload");
      expect(plan.command).toContain('[/dude get status]="running"');
      expect(plan.command).toContain('and .id!="*A"');
      expect(await run(resetTool, { ...request, properties: { name: "  " } })).toContain("Error:");
      expect(
        await run(resetTool, { ...request, properties: { ...properties, comment: "ignored" } }),
      ).toContain("Error:");
    }
    if (menu === "/system/script") {
      expect(plan.command).toContain("/system script find where .id=*A and name=audit371");
      expect(plan.command).toContain("/system script job find where script=*A");
      for (const extra of [
        { name: "" },
        { policy: "read,read" },
        { policy: "winbox" },
        { "dont-require-permissions": true },
        { source: ":nothing" },
      ])
        expect(
          await run(resetTool, { ...request, properties: { ...properties, ...extra } }),
        ).toContain("Error:");
      for (const extra of [
        { confirm_scripts: false },
        { script_source: undefined },
        { script_source: "  " },
      ])
        expect(await run(resetTool, { ...request, ...extra })).toContain("Error:");
      const cleared = await run(resetTool, {
        ...request,
        properties: { ...properties, policy: "", owner: "", comment: "" },
      });
      expect(JSON.parse(z.string().parse(cleared)).command).toContain('policy=""');
      expect(
        await run(resetTool, {
          ...request,
          properties: { name: "audit371", "dont-require-permissions": false },
        }),
      ).toContain("Error:");
    }
    if (menu === "/interface/wireless") {
      expect(plan.command).toContain("default-name~");
      expect(plan.command).toContain("[/interface wireless cap get enabled]=false");
      expect(plan.command).toContain("wireless find where master-interface=wlan1");
      expect(write).toContain("basic-rates-a/g=6Mbps,12Mbps");
      expect(write).toContain("supported-rates-a/g=6Mbps,12Mbps");
      for (const patch of [
        { disabled: false },
        { "allow-sharedkey": true },
        { "wps-mode": "push-button" },
        { "master-interface": "wlan2" },
        { "security-profile": "guest" },
        { "frequency-mode": "superchannel" },
        { band: "5ghz-ax" },
        { mode: "station" },
        { "nv2-mode": "sync-slave" },
        { "nv2-downlink-ratio": 81 },
        { "wireless-protocol": "802.11" },
        { "nv2-sync-secret": "unsafe" },
      ])
        expect(
          await run(resetTool, { ...request, properties: { ...properties, ...patch } }),
        ).toContain("Error:");
      expect(await run(resetTool, { ...request, nv2_preshared_key: undefined })).toContain(
        "Error:",
      );
      expect(await run(resetTool, { ...request, nv2_sync_secret: undefined })).toContain("Error:");
      const guest = {
        name: "guest",
        disabled: true,
        mode: "ap-bridge",
        ssid: "Guest",
        "mac-address": "02:00:00:00:00:04",
        "master-interface": "wlan1",
        "security-profile": "secure",
        "wireless-protocol": "802.11",
        "wps-mode": "disabled",
        "allow-sharedkey": false,
      };
      const guestInput = { menu, id: "*A", properties: guest };
      expect(await run(resetTool, { ...request, properties: guest })).toContain("Error:");
      const vap = JSON.parse(z.string().parse(await run(resetTool, guestInput)));
      expect(vap.command).toContain(
        "security-profiles find where name=secure and mode=dynamic-keys",
      );
      expect(vap.command).toContain("wireless find where name=wlan1 and (wireless-protocol=802.11");
      expect(vap.command).toContain('and nv2-preshared-key="" and nv2-sync-secret=""');
      const body = vap.command.split(" reset numbers=*A ")[1];
      expect(body).toContain("master-interface=wlan1");
      expect(body).toContain("security-profile=secure");
      expect(body).toContain("allow-sharedkey=no");
    }
    if (menu === "/interface/wireless/security-profiles") {
      expect(plan.command).toContain("!default and mode=dynamic-keys");
      expect(plan.command).toContain("/interface wireless find where security-profile=Test370");
      expect(plan.command).toContain(
        "/interface wireless connect-list find where security-profile=Test370",
      );
      expect(plan.command).toContain('static-sta-private-key=""');
      expect(plan.command).toContain('wpa2-pre-shared-key=""');
      for (const extra of [
        { name: "default" },
        { mode: "none" },
        { "authentication-types": "wpa-psk" },
        { "group-ciphers": "tkip" },
        { "static-algo-1": "40bit-wep" },
        { "eap-methods": "unknown" },
        { "eap-methods": "eap-tls" },
        { "mschapv2-username": "" },
        { "tls-mode": "dont-verify-certificate" },
        { "group-key-update": "29s" },
        { "group-key-update": "86401s" },
        { "group-key-update": "30s500ms" },
        { "radius-mac-caching": "0.5s" },
        { "interim-update": "4294967296s" },
      ])
        expect(
          await run(resetTool, { ...request, properties: { ...properties, ...extra } }),
        ).toContain("Error:");
      for (const key of ["mschapv2_password", "management_protection_key"])
        expect(await run(resetTool, { ...request, [key]: undefined })).toContain("Error:");
      const personal = {
        menu,
        id: "*A",
        properties: {
          name: "Lab370",
          mode: "dynamic-keys",
          "authentication-types": "wpa2-psk",
          "unicast-ciphers": "aes-ccm",
          "group-ciphers": "aes-ccm",
          "management-protection": "required",
          "disable-pmkid": true,
          "static-algo-0": "none",
          "static-algo-1": "none",
          "static-algo-2": "none",
          "static-algo-3": "none",
          "static-sta-private-algo": "none",
          "static-transmit-key": "key-1",
          "radius-mac-authentication": true,
          "radius-mac-accounting": true,
          "radius-eap-accounting": true,
          "radius-mac-caching": "2m",
          "radius-mac-format": "xx:xx:xx:xx:xx:xx",
          "radius-mac-mode": "as-username-and-password",
          "radius-called-format": "mac",
          "group-key-update": "5m30s",
          "interim-update": "1m",
          comment: "reviewed370",
        },
        management_protection_key: "mgmt-fixture-key",
      };
      for (const wifi_passphrase of [undefined, "short"])
        expect(await run(resetTool, { ...personal, wifi_passphrase })).toContain("Error:");
      const psk = await run(resetTool, { ...personal, wifi_passphrase: "personal-test-fixture" });
      expect(psk).toContain("<wifi_passphrase>");
      expect(psk).not.toContain("personal-test-fixture");
    }
    if (menu.startsWith("/disk/btrfs/")) {
      const wrong = (extra: Record<string, unknown>) =>
        run(resetTool, { ...request, properties: { ...properties, ...extra } });
      expect(plan.command).toContain("!scrubbing and !balancing and !replacing and !missing-devs");
      if (menu.endsWith("/filesystem")) {
        expect(plan.command).toContain(
          "/disk btrfs subvolume find where fs=pool and !dead and name=",
        );
        expect(await wrong({ "default-subvolume": "" })).toContain("Error:");
      } else {
        expect(plan.command).toContain("!default and !dead and !mounted and !mount");
        expect(plan.command).toContain("snapshot=yes and parent=data");
        for (const extra of [
          { mount: true },
          { name: "<FS_ROOT>" },
          { mountpoint: "../bad" },
          { parent: "" },
        ])
          expect(await wrong(extra)).toContain("Error:");
      }
    }
    if (menu === "/user" || menu === "/special-login" || menu === "/ip/service") {
      const wrong = (extra: Record<string, unknown>) =>
        run(resetTool, { ...request, properties: { ...properties, ...extra } });
      expect(await wrong({ disabled: false })).toContain("Error:");
      if (menu === "/user") {
        expect(plan.command).toContain("/user active find where name=");
        expect(plan.command).toContain('([:tostr $"group"]=');
        expect(await run(resetTool, { menu, id: "*A", properties })).toContain("Error:");
        expect(await wrong({ name: "admin" })).toContain("Error:");
        expect(await wrong({ "inactivity-timeout": "60.0001s" })).toContain("Error:");
        expect(write).toContain('password="<secret>"');
      } else if (menu === "/ip/service") {
        expect(plan.command).toContain("!dynamic and proto=tcp");
        expect(await wrong({ "max-sessions": 1001 })).toContain("Error:");
        expect(
          await wrong({ address: "192.0.2.0/24", "available-from": "192.0.2.0/24" }),
        ).toContain("Error:");
        expect(await wrong({ certificate: "none", "tls-version": "only-1.3" })).toContain("Error:");
      } else {
        expect(plan.command).toContain("/port find where name=serial0");
        expect(await wrong({ channel: -1 })).toContain("Error:");
      }
    }
    if (menu === "/user/group") {
      expect(plan.command).toContain('/user find where ([:tostr $"group"]=');
      expect(plan.command).toContain('/user active find where ([:tostr $"group"]=');
      expect(plan.command).toContain("/user aaa get default-group");
      expect(write).toContain("!write");
      expect(write.includes("!read")).toBe(!properties.policy);
      for (const patch of [{ name: "full" }, { policy: "read,!read" }, { policy: "unknown" }])
        expect(
          await run(resetTool, { ...request, properties: { ...properties, ...patch } }),
        ).toContain("Error:");
    }
    if (menu === "/iot/lora/servers") {
      expect(plan.command).toContain("/iot lora find where disabled=no");
      if (properties.protocol === "UDP") {
        expect(write).not.toContain("key=");
        expect(await run(resetTool, { ...request, lora_auth_key: "unused" })).toContain("Error:");
        const { netid, ...unfiltered } = properties;
        expect(netid).toBeTruthy();
        expect(await run(resetTool, { ...request, properties: unfiltered })).toContain("Error:");
      } else if (properties.protocol === "LNS") {
        expect(write).not.toContain("key=");
        expect(plan.command).toContain('[:len ($original->"key")]=0');
        expect(plan.command).toContain('key=($original->"key")');
        expect(plan.command).toContain('($stored->"key")');
      } else
        expect(
          await run(resetTool, { ...request, properties: { ...properties, ssl: false } }),
        ).toContain("Error:");
    }
    if (menu === "/iot/wiliot/servers") {
      expect(plan.command).toContain("/iot wiliot get status");
      expect(
        await run(resetTool, { ...request, properties: { ...properties, port: 0 } }),
      ).toContain("Error:");
    }
    if (menu === "/iot/bluetooth") {
      expect(plan.command).toContain('scanners find where device="bt1" and disabled=no');
      expect(plan.command).toContain('advertisers find where device="bt1" and disabled=no');
    }
    if (menu === "/iot/bluetooth/whitelist")
      expect(plan.command).toContain('scanners find where device="bt1" and disabled=no');
    if (menu === "/iot/bluetooth/peripheral-devices") {
      expect(plan.command).toContain("scanners find where disabled=no");
      expect(plan.command).toContain(
        "address=DC:00:00:00:00:01 and address-type=random and persist=yes",
      );
      expect(await run(resetTool, { ...request, mtik_key: undefined })).toContain("mtik-key=");
      await expect(run(resetTool, { ...request, mtik_key: "0" })).rejects.toThrow("32 hexadecimal");
    }
    if (menu === "/iot/lora") {
      expect(plan.command).toContain("gateway-id=020000FFFE000001");
      expect(plan.command).toContain("channel-plan=eu-868");
      expect(write).toContain("listen-time=5000us");
    }
    if (menu === "/iot/bluetooth/advertisers/ad-structures") {
      expect(plan.command).toContain("/iot bluetooth advertisers find where disabled=no");
      for (const data of ["FF", "00112", "AB:AB", "000Q"])
        expect(await run(resetTool, { ...request, properties: { ...properties, data } })).toContain(
          "Error:",
        );
    }
    if (menu.startsWith("/certificate")) {
      const wrong = (changes: Record<string, unknown>) =>
        run(resetTool, { ...request, properties: { ...properties, ...changes } });
      if (menu === "/certificate") {
        expect(plan.command).toContain("!private-key");
        expect(plan.command).toContain("/certificate scep-server ra find where template=*A");
        expect(await wrong({ pem: "ignored" })).toContain("ignores pem");
        expect(await wrong({ trusted: true })).toContain("Error:");
        expect(await wrong({ "key-usage": "" })).toContain("Error:");
        expect(await wrong({ "days-valid": 4294967296 })).toContain("Error:");
      } else if (menu === "/certificate/crl") {
        expect(plan.command).toContain("settings get crl-download");
        for (const url of [
          "https://user@example.test/a",
          "https://example.test/a?token=key",
          "bad",
        ])
          expect(await wrong({ url })).toContain("Error:");
      } else {
        const server = menu.endsWith("/scep-server");
        const key = server ? "request-lifetime" : "ra-transaction-lifetime";
        for (const invalid of ["299s", "301500ms"])
          expect(await wrong({ [key]: invalid })).toContain("Error:");
        expect(await wrong({ disabled: false })).toContain("Error:");
        if (server) {
          expect(plan.command).toContain("/certificate scep-server otp find");
          expect(plan.command).toContain("authority=yes and private-key=yes");
        } else {
          expect(plan.command).toContain("status=idle");
          expect(await wrong({ "fingerprint-algorithm": "md5" })).toContain("Error:");
          const kept = JSON.parse(
            z.string().parse(await run(resetTool, { menu, id: "*A", properties })),
          );
          expect(kept.command).toContain('challenge-password=($original->"challenge-password")');
        }
      }
    }
    if (menu.startsWith("/zerotier")) {
      const wrong = (changes: Record<string, unknown>) =>
        run(resetTool, { ...request, properties: { ...properties, ...changes } });
      expect(await wrong({ disabled: false })).toContain("Error:");
      if (menu === "/zerotier") {
        expect(plan.command).toContain("/zerotier controller find where instance=zt363");
        expect(plan.command).toContain("/zerotier interface find where instance=zt363");
        expect(plan.command).toContain("identity.public~");
        expect(await wrong({ port: 0 })).toContain("Error:");
        const kept = JSON.parse(
          z.string().parse(await run(resetTool, { menu, id: "*A", properties })),
        );
        expect(kept.command).toContain('identity=($original->"identity")');
        expect(kept.command).toContain('[:len ($original->"identity")]=270');
      } else if (menu === "/zerotier/controller/member") {
        expect(plan.command).toContain("name=net363 and disabled=yes and private=yes");
        expect(await wrong({ authorized: true })).toContain("Error:");
      } else {
        expect(plan.command).toContain("name=zt363 and disabled=yes and state=disabled");
        if (menu === "/zerotier/controller") {
          expect(await wrong({ private: false })).toContain("Error:");
          expect(await wrong({ routes: "192.0.2.0/24@2001:db8::1" })).toContain("Error:");
          const minimal = { ...properties };
          delete minimal.routes;
          delete minimal["ip-range"];
          const preview = JSON.parse(
            z.string().parse(await run(resetTool, { ...request, properties: minimal })),
          );
          expect(preview.command).toContain("and !routes");
          expect(preview.command).toContain("and !ip-range");
        } else if (menu === "/zerotier/interface") {
          expect(plan.command).toContain("!dynamic and !running");
          expect(await wrong({ "arp-timeout": "1500ms" })).toContain("Error:");
        } else expect(await wrong({ identity: "abcd:private" })).toContain("Error:");
      }
    }
    if (menu === "/interface/wireguard") {
      expect(plan.command).toContain("/interface wireguard peers find where interface=wg362");
      const kept = JSON.parse(
        z
          .string()
          .parse(
            await run(resetTool, { menu, id: "*A", properties: { ...properties, vrf: "main" } }),
          ),
      );
      expect(kept.command).toContain("and !vrf");
      expect(kept.command).toContain('private-key=($original->"private-key")');
    }
    if (menu === "/interface/wireguard/peers") {
      expect(plan.command).toContain("disabled=yes and !dynamic");
      expect(plan.command).toContain("/interface wireguard find where disabled=yes and name=wg362");
      const minimal = JSON.parse(
        z.string().parse(
          await run(resetTool, {
            menu,
            id: "*A",
            properties: { ...properties, responder: false, "client-mtu": 0 },
          }),
        ),
      );
      expect(minimal.command).toContain("and !responder");
      expect(minimal.command).toContain("and !client-mtu");
      expect(minimal.command).toContain('preshared-key=($original->"preshared-key")');
    }
    if (menu === "/interface/macsec/profile")
      expect(plan.command).toContain("/interface macsec find where profile=macprof362");
    if (menu === "/interface/macsec")
      expect(await run(resetTool, { ...request, cak: undefined })).toContain("Error:");
    if (menu === "/interface" || menu === "/interface/ethernet") {
      expect(plan.warning).toContain("ARP");
      expect(plan.command).toContain("disabled=yes and !running and !slave and name=ether2");
      expect(plan.command).toContain("[:len [/interface ethernet pon find where name=ether2]]=0");
      expect(plan.command).not.toMatch(/loid|registration-id|serial-number|ploam-password/);
      expect(plan.command).toContain('->"l2mtu")]!="nothing"');
      expect(plan.command).toContain("value-name=orig-mac-address]");
      if (menu === "/interface") {
        expect(plan.command).toContain("and type=ether");
        expect(command.mock.calls.at(-1)?.[0]).toContain(
          ":local state [/interface ethernet get number=*A]",
        );
      } else expect(plan.command).toContain("and mac-address=52:54:00:12:34:02");
      for (const extra of [
        { disabled: false },
        { name: " " },
        { mtu: 0 },
        { l2mtu: 1400 },
        { "equipment-id": "a".repeat(21) },
        { advertise: "bogus" },
        { advertise: "1G-baseT-full,1G-baseT-full" },
        { "auto-negotiation": false, advertise: "1G-baseT-full" },
      ])
        expect(
          await run(resetTool, { ...request, properties: { ...properties, ...extra } }),
        ).toContain("Error:");
    }
    if (menu === "/interface/vrrp") {
      const legacy: Record<string, unknown> = { ...properties, "group-master": "self" };
      expect(await run(resetTool, { ...request, properties: legacy })).toContain("Error:");
      const { "group-authority": authority, ...alias } = legacy;
      expect(authority).toBe("self");
      const mapped = JSON.parse(
        z.string().parse(await run(resetTool, { ...request, properties: alias })),
      );
      expect(mapped.command).toContain("group-authority=self");
      expect(mapped.command).not.toContain("group-master=");
      expect(
        await run(resetTool, { ...request, properties: { ...properties, interval: "123ms" } }),
      ).toContain("Error:");
      expect(await run(resetTool, { ...request, secret: "X".repeat(17) })).toContain("Error:");
    }
    if (menu === "/ppp/profile") {
      expect(plan.command).toContain("/ppp secret find where profile=");
      expect(plan.command).toContain("/interface sstp-server server get default-profile");
      expect(plan.command).toContain("/ppp active find");
    }
    if (menu === "/interface/lte/apn")
      expect(plan.command).toContain("/interface lte find where !apn-profile");
    if (menu === "/interface/ovpn-server/server")
      expect(plan.command).toContain("/certificate find where private-key=yes");
    if (menu === "/interface/l2tp-ether")
      expect(plan.command).toContain(
        properties["unmanaged-mode"] ? "!running and unmanaged=yes" : "!running and unmanaged=no",
      );
    if (menu === "/ppp/l2tp-secret")
      expect(plan.command).toContain("/ppp active find where service=l2tp");
    for (const field of Object.keys(properties)) expect(write).toContain(`${field}=`);
    if (menu === "/ip/smb/shares")
      expect(plan.command).toContain(
        "!default and !dynamic and name=docs349 and directory=/lab349",
      );
    if (menu === "/ip/media")
      expect(plan.command).toContain("!dynamic and interface=ether2 and path=lab349");
    if (menu === "/ip/smb/users")
      expect(plan.command).toContain("!default and name=test349 and !dynamic and disabled=yes");
    if (menu === "/ip/tftp")
      expect(plan.command).toContain("req-filename=boot and real-filename=lab349/boot");
    if (menu === "/ip/socks/users")
      expect(plan.command).toContain("/ip socks connections find where user=");
    if (menu === "/ip/socksify")
      expect(plan.command).toContain(
        "!dynamic and disabled=yes and port=10520 and socks5-server=192.0.2.1 and socks5-port=1080",
      );
    if (menu === "/ip/reverse-proxy")
      expect(plan.command).toContain(
        "!dynamic and sni=lab.invalid and ip-address=2001:db8::1 and port=8080 and vrf=main",
      );
    if (menu === "/iot/mqtt/brokers")
      expect(plan.command).toContain(
        "connected=no and auto-connect=no and address=broker.invalid and port=8883 and client-id=lab352",
      );
    if (menu === "/iot/mqtt/subscriptions")
      expect(plan.command).toContain("connected=no and auto-connect=no and ssl=yes");
    if (menu === "/iot/modbus/security-rules")
      expect(write).toContain("allowed-function-codes=3,4 ");
    if (menu === "/ppp/secret") {
      expect(plan.command).toContain("/ppp active find where name=acct359");
      expect(write).toContain("limit-bytes-in=9007199254740993");
      const plain = { ...properties };
      for (const field of ["local-address", "remote-address", "remote-ipv6-prefix"])
        delete plain[field];
      const preview = JSON.parse(
        z.string().parse(await run(resetTool, { ...request, properties: plain })),
      );
      expect(preview.command).toContain(
        "and !local-address and !remote-address and !remote-ipv6-prefix",
      );
    }
    if (menu === "/interface/pppoe-server/server")
      expect(plan.command).toContain("and pppoe-over-vlan-range=311-313");
    if (menu.endsWith("-client") && credentials.ppp_password)
      expect(plan.command).toContain("disabled=yes and !running");
    if (properties.name === "lab357") {
      expect(plan.command).toContain("disabled=yes and name=lab357 and local-address=");
      if (menu.startsWith("/interface/eoip"))
        expect(plan.command).toContain("and tunnel-id=357 and mac-address=02:00:00:00:03:57");
      const plain = { menu, id: "*A", properties: { ...properties, keepalive: "12s" } };
      const preview = JSON.parse(z.string().parse(await run(resetTool, plain)));
      expect(preview.command).toContain("and !ipsec-secret");
      expect(preview.command).toContain("keepalive=12s,10");
    }
    if (menu === "/file/sync") {
      expect(plan.command).toContain("!dynamic");
      expect(plan.command).toContain("192.0.2.1;2001:db8::1");
      expect(plan.command).toContain("local-path=lab356/");
    }
    if (menu === "/port/remote-access") {
      expect(plan.command).toContain("!active");
      expect(write).toContain("; /port remote-access set numbers=*A local-address=2001:db8::20");
    }
    if (menu === "/tool/netinstall") {
      expect(plan.command).toContain("mac-address=02:00:00:00:03:56 and interface=ether2");
      const linkLocal = { ...properties };
      delete linkLocal["ip-range"];
      expect(
        JSON.parse(z.string().parse(await run(resetTool, { ...request, properties: linkLocal })))
          .command,
      ).toContain("and !ip-range");
      delete linkLocal["mac-address"];
      expect(await run(resetTool, { ...request, properties: linkLocal })).toContain("Error:");
    }
    if (menu === "/tool/romon/port") {
      expect(plan.command).toContain("!default and !dynamic and disabled=yes and interface=ether2");
      expect(plan.command).toContain("/tool romon get enabled");
    }
    if (menu === "/system/ntp/key") {
      expect(plan.command).toContain("/system ntp client servers find where auth-key=355");
      expect(plan.command).toContain("/system ntp server get auth-key");
    }
    if (menu.endsWith("/update-package-source"))
      expect(plan.command).toContain("address=192.0.2.1 and user=lab354");
    if (menu === "/snmp/community") {
      expect(plan.command).toContain(
        "!default and disabled=yes and read-access=yes and write-access=no and security=private",
      );
      expect(plan.command).toContain("/snmp get enabled");
    }
    if (properties["on-event"]) {
      expect(write).toContain("on-event=audit353");
      expect(plan.command).toContain(
        menu === "/system/scheduler"
          ? "disabled=yes and name=lab353"
          : "disabled=yes and name=m353 and interface=ether2",
      );
    } else if (credentials.confirm_scripts) expect(write).toContain("dont-require-permissions=no");
    if (properties.disabled) expect(plan.command).toContain("disabled=yes");
    const inputs = Object.values(resetCredentials[menu] ?? {}).filter(
      (k) => credentials[k] !== undefined,
    );
    for (const input of inputs) {
      expect(write).toContain(`<${input}>`);
      expect(JSON.stringify([plan, command.mock.calls])).not.toContain(credentials[input]);
    }
    const apply = { ...request, confirm_target: plan.confirm_target };
    for (const input of inputs)
      expect(
        await run(resetTool, {
          ...apply,
          [input]:
            input === "sim_pin"
              ? "3456"
              : input.endsWith("_cookie")
                ? "fe12fe12"
                : input === "hotspot_otp_secret"
                  ? "MY======"
                  : input === "zerotier_identity_secret"
                    ? `1234abc364:0:${"a".repeat(128)}:${"d".repeat(128)}`
                    : input.startsWith("wireguard_")
                      ? `${"M".repeat(43)}=`
                      : ["cak", "ckn", "mtik_key", "hkdf_secret"].includes(input)
                        ? "fa".repeat(16)
                        : "other-fixture",
        }),
      ).toContain("changed");
    saved = "b".repeat(128);
    expect(await run(resetTool, apply)).toContain("changed");
    expect(wrote).toBe(false);
    saved = "a".repeat(128);
    expect(await run(resetTool, apply)).toContain("verified");
    expect(wrote).toBe(true);
    if (menu === "/system/script") {
      const actual = command.mock.calls.find(([text]) => text.includes(" reset numbers="))![0];
      expect(actual).toContain('source=":nothing"');
      expect(redactSecrets(actual)).not.toContain(":nothing");
    }
    if (menu === "/ip/smb/shares")
      expect(command.mock.calls.at(-1)?.[0]).toContain("directory=/lab349");
    if (menu === "/ip/tftp")
      expect(command.mock.calls.at(-1)?.[0]).toContain(
        "2001:db8::/64,192.0.2.0/24,198.51.100.2-198.51.100.6",
      );
    result = "0";
    expect(await run(resetTool, apply)).toContain("unconfirmed");
    if (inputs.length) {
      wrote = false;
      proof = false;
      result = "1";
      expect(await run(resetTool, apply)).toContain("unconfirmed");
    }
  },
);
test("Event resets reject incompatible timing, unsafe scripts and incomplete triggers", async () => {
  for (const [index, patch] of [
    [0, { disabled: false }],
    [0, { "start-time": "startup" }],
    [0, { "start-date": "2027-02-29" }],
    [0, { interval: "1d" }],
    [0, { interval: "100ms" }],
    [0, { "on-event": ":delay 1s" }],
    [0, { policy: "" }],
    [1, { interface: "" }],
    [1, { trigger: "sometimes" }],
    [1, { threshold: "4.294967296G" }],
    [1, { traffic: "sent" }],
  ] as const) {
    const [menu, base] = eventCases[index]!;
    expect(
      await run(resetTool, { menu, id: "*A", properties: { ...base, "on-event": "", ...patch } }),
    ).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
  for (const [menu, properties] of eventCases) {
    const input = { menu, id: "*A", properties };
    expect(await run(resetTool, input)).toContain("confirm_scripts");
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("read;policy");
    expect(await run(resetTool, { ...input, confirm_scripts: true })).toContain("permissions");
  }
  expect(command.mock.calls.every(([c]) => c.startsWith(":put [/system script"))).toBe(true);
});

test("Startup reset clears an omitted hook and verifies continuous scheduling without a stale date", async () => {
  const menu = "/system/scheduler",
    id = "*A",
    properties = {
      name: "boot",
      disabled: true,
      policy: "read",
      "start-time": "startup",
      interval: "1d",
    };
  const spec = resetFields[menu]!;
  let matched = "false";
  command.mockImplementation(async (text) => {
    if (text.includes("/console inspect"))
      return [
        "self reset cmd",
        ...["numbers", ...spec.values!.split(" "), "disabled"].map((k) => `child ${k} arg`),
      ].join("\n");
    if (text.startsWith(":local rows")) return "f".repeat(128);
    if (text.includes(" reset numbers=")) return "";
    if (text.startsWith(":put ((")) return matched;
    if (text.includes("print count-only")) return "1";
    throw new Error("Unexpected command");
  });
  const plan = JSON.parse(z.string().parse(await run(resetTool, { menu, id, properties })));
  expect(plan.command).toContain('on-event=""');
  const input = { menu, id, properties, confirm_target: plan.confirm_target };
  expect(await run(resetTool, input)).toContain("unconfirmed");
  matched = "true";
  expect(await run(resetTool, input)).toContain("verified");
  expect(command.mock.lastCall?.[0]).toContain("and !days and !start-date");
});

test("IoT radio validation rejects malformed identities, channel maps and timing before device I/O", async () => {
  for (const [menu, base, credentials] of radioCases) {
    const required =
      menu === "/iot/bluetooth"
        ? "name"
        : menu.endsWith("/peripheral-devices")
          ? "persist"
          : "disabled";
    const properties = { ...base };
    delete properties[required];
    expect(await run(resetTool, { menu, id: "*A", properties, ...credentials })).toContain(
      "Error:",
    );
  }
  type Invalid = [string, Record<string, unknown>];
  const invalid: Invalid[] = [
    ...["80:00:00:00:00:01", "C0:00:00:00:00:00", "FF:FF:FF:FF:FF:FF"].map<Invalid>((address) => [
      "/iot/bluetooth",
      { "random-static-address": address },
    ]),
    ...["AA:*:*:BB:*:*", "AA:BB:CC:*", "11:22:33:44:55:ZZ"].map<Invalid>((address) => [
      "/iot/bluetooth/whitelist",
      { address },
    ]),
    ...["37,37", 36, "38,"].map<Invalid>((channels) => [
      "/iot/bluetooth/advertisers",
      { "channel-map": channels },
    ]),
    ["/iot/lora", { "rssi-threshold": -32769 }],
    ["/iot/lora", { "rssi-threshold": 32768 }],
    ["/iot/lora", { "listen-time": "4294967296us" }],
    ["/iot/lora", { "listen-time": "5ms" }],
    ["/iot/lora", { "lbt-enabled": false, "listen-time": 100 }],
    ["/iot/lora", { "spoof-gps": false, alt: 123 }],
    ["/iot/lora", { forward: "crc-validation,unknown" }],
  ];
  for (const [menu, properties] of invalid) {
    const args = { menu, properties, id: "*A" };
    expect(await run(resetTool, args)).toMatch(/^Error:/);
    expect(await run("edit_routeros_item", { ...args, confirm_target: `${menu} *A` })).toMatch(
      /^Error:/,
    );
    if (menu === "/iot/bluetooth/whitelist")
      expect(
        await run("add_routeros_item", {
          menu,
          confirm_menu: menu,
          properties: { device: "bt1", "address-type": "public", ...properties },
        }),
      ).toContain("octets");
  }
  expect(command).not.toHaveBeenCalled();
});
function iotProperties(menu: string) {
  return iotCases.find(([path]) => path === menu)![1];
}
test("IoT resets reject incomplete or incompatible settings before writing", async () => {
  for (const [menu, properties] of [
    ["/iot/mqtt/brokers", { ...iotProperties("/iot/mqtt/brokers"), ssl: false }],
    ["/iot/mqtt/brokers", { ...iotProperties("/iot/mqtt/brokers"), "auto-connect": true }],
    ["/iot/mqtt/brokers", { ...iotProperties("/iot/mqtt/brokers"), password: "unsafe" }],
    ["/iot/mqtt/brokers", iotProperties("/iot/mqtt/brokers")],
    ["/iot/mqtt/subscriptions", { broker: "lab", topic: "test" }],
    [
      "/iot/mqtt/subscriptions",
      { broker: "lab", topic: "test", qos: 1, "on-message": ":delay 1s" },
    ],
    ["/iot/mqtt/subscriptions", iotProperties("/iot/mqtt/subscriptions")],
    [
      "/iot/modbus/security-rules",
      { ...iotProperties("/iot/modbus/security-rules"), disabled: false },
    ],
    ["/iot/modbus/security-rules", { disabled: true, "ip-range": "192.0.2.3" }],
  ])
    expect(await run(resetTool, { menu, id: "*A", properties })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("Modbus never widens a host CIDR or drops an invalid function code", async () => {
  const menu = "/iot/modbus/security-rules";
  for (const changes of [
    { "ip-range": "192.0.2.3/24" },
    ...["0", "128", "1,0", "3-6", "3,"].map((v) => ({ "allowed-function-codes": v })),
  ]) {
    const properties = { ...iotProperties("/iot/modbus/security-rules"), ...changes };
    expect(await run(resetTool, { menu, id: "*A", properties })).toMatch(/^Error:/);
    expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toMatch(
      /^Error:/,
    );
    expect(
      await run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties }),
    ).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
});

test("reject unsafe HotSpot resets before writing", async () => {
  const server = {
    name: "test",
    "install-hotspot-queue": false,
    "use-radius": false,
    "login-by": "http-chap",
  };
  const invalid: [number, Record<string, unknown>][] = [
    [0, { name: "lab", disabled: true }],
    [0, { ...hotspotCases[0]![1], "login-timeout": "1500ms" }],
    [1, { server: "all", type: "regular", disabled: true }],
    [1, { ...hotspotCases[1]![1], disabled: false }],
    [2, { disabled: true }],
    [2, { action: "allow", disabled: true, "dst-port": 0 }],
    [3, { action: "drop", disabled: true, "dst-port": "80" }],
    [3, { ...hotspotCases[3]![1], "dst-host": "lab.invalid" }],
    [4, { name: "test", "on-login": "event" }],
    [4, { name: "test", "mac-cookie-timeout": "1d", "add-mac-cookie": false }],
    [4, { name: "test", advertise: true }],
    [4, { name: "test", "transparent-proxy": true, "advertise-url": "https://lab.invalid" }],
    [5, { name: "test" }],
    [5, { ...server, "login-by": "mac" }],
    [5, { ...server, "login-by": "mac", "mac-auth-mode": "mac-as-username" }],
    [5, { ...server, "login-by": "fake" }],
    [5, { ...server, "rate-limit": "5M" }],
    [5, { ...server, "mac-auth-mode": "mac-as-username" }],
    [5, { ...server, "trial-uptime-limit": "1h" }],
    [5, { ...server, "http-cookie-lifetime": "5m" }],
    [5, { ...server, "ssl-certificate": "none" }],
    [5, { ...server, "radius-accounting": true }],
    [
      5,
      { ...server, "use-radius": true, "radius-accounting": false, "radius-interim-update": "1m" },
    ],
    [6, hotspotCases[6]![1]],
    [6, { ...hotspotCases[6]![1], "limit-bytes-in": "9223372036854775808" }],
  ];
  for (const [index, properties] of invalid)
    expect(
      await run(resetTool, { menu: hotspotCases[index]![0], id: "*A", properties }),
      JSON.stringify(properties),
    ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("HotSpot IP garden rejects inherited protocol and destination conflicts", async () => {
  const menu = "/ip/hotspot/walled-garden/ip";
  for (const fields of [
    { "dst-address": "192.0.2.1" },
    { "dst-host": "lab.invalid" },
    { "dst-port": "80" },
    { protocol: "icmp" },
    { protocol: "!tcp" },
  ]) {
    command.mockResolvedValueOnce("0");
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { ...fields, "copy-from": "*1", disabled: true },
      }),
    ).toContain("inherited");
  }
  expect(command.mock.calls.map(([text]) => text.split("and ")[1])).toEqual([
    "!dst-host",
    "!dst-address",
    expect.stringContaining("protocol=tcp"),
    "!dst-port",
    "!dst-port",
  ]);
});

test("HotSpot IP garden keeps the inherited destination port unless explicitly cleared", async () => {
  const menu = "/ip/hotspot/walled-garden/ip";
  const edit = (properties?: Record<string, unknown>, unset?: string[]) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties, unset });
  expect(await edit({ "dst-port": 0 }, ["protocol"])).toContain("Cannot unset protocol");
  expect(command).not.toHaveBeenCalled();
  for (const [properties, unset] of [
    [undefined, ["protocol"]],
    [{ protocol: "icmp" }, undefined],
  ] as const) {
    command.mockResolvedValueOnce("0");
    expect(await edit(properties, unset ? [...unset] : undefined)).toContain("inherited dst-port");
  }
  const check = "/ip hotspot walled-garden ip print count-only where .id=*A and !dst-port";
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([check, check]);
  command.mockClear();
  command.mockImplementation(async (cmd) => (cmd.includes(" print count-only ") ? "1" : ""));
  expect(await edit({ protocol: "icmp" }, ["dst-port"])).toContain("verified");
  expect(await edit(undefined, ["dst-port", "protocol"])).toContain("verified");
  expect(await edit({ protocol: "006", "dst-port": 0 })).toContain("verified");
  expect(await edit({ protocol: "icmp" })).toContain("verified");
  const calls = command.mock.calls.map(([cmd]) => cmd);
  expect(calls.filter((cmd) => cmd.includes(" set numbers="))).toEqual([
    "/ip hotspot walled-garden ip set numbers=*A !dst-port protocol=icmp",
    "/ip hotspot walled-garden ip set numbers=*A !dst-port !protocol",
    "/ip hotspot walled-garden ip set numbers=*A protocol=006 dst-port=0",
    "/ip hotspot walled-garden ip set numbers=*A protocol=icmp",
  ]);
  expect(calls.filter((cmd) => cmd === check)).toHaveLength(1);
});

test("file service resets require explicit access decisions and disabled rows", async () => {
  for (const [menu, values, credentials] of fileCases) {
    const request = { menu, id: "*A", ...credentials };
    for (const key of Object.keys(values)) {
      if (["comment", "friendly-name", "reading-window-size"].includes(key)) continue;
      const properties = { ...values };
      delete properties[key];
      expect(await run(resetTool, { ...request, properties }), `${menu} missing ${key}`).toMatch(
        /^Error:/,
      );
    }
    expect(
      await run(resetTool, { ...request, properties: { ...values, disabled: false } }),
    ).toContain("disabled");
  }
  expect(
    await run(resetTool, { menu: "/ip/smb/users", id: "*A", properties: fileCases[1]![1] }),
  ).toContain("password");
  expect(command).not.toHaveBeenCalled();
});
test("TFTP accepts dual-stack lists but rejects invalid ranges before a write", async () => {
  const menu = "/ip/tftp";
  for (const value of [
    "192.0.2.9-192.0.2.1",
    "192.0.2.1,",
    "2001:db8::1-2001:db8::2",
    "192.0.2.1/33",
    "::/129",
    "fe80::1%ether1",
  ]) {
    const properties = { "ip-addresses": value };
    expect(
      await run("edit_routeros_item", { menu, confirm_target: `${menu} *1`, id: "*1", properties }),
    ).toContain("ip-addresses");
    await expect(
      run("add_tftp_rule", {
        req_filename: "boot",
        real_filename: "disk/boot",
        ip_addresses: value,
      }),
    ).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
});
test("DLNA copies stay disabled and conflicting inherited client filters block writes", async () => {
  const menu = "/ip/media";
  const add = { confirm: true, copy_from: "*A", path: "disk/music", interface: "bridge" };
  expect(await run("add_media_share", { ...add, disabled: false })).toContain("disabled");
  expect(
    await run("add_media_share", { ...add, allowed_ip: "192.0.2.3", allowed_hostname: "TV" }),
  ).toContain("Choose");
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: {
        interface: "bridge",
        path: "disk/music",
        "allowed-ip": "192.0.2.1",
        "allowed-hostname": "TV",
      },
    }),
  ).toContain("Choose");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("add_media_share", { ...add, allowed_hostname: "TV" })).toContain("inherited");
  expect(command.mock.calls[0]?.[0]).toContain("!dynamic and allowed-ip=0.0.0.0");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await run("add_media_share", add)).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toContain("disabled=yes");
});
test("DLNA clear uses explicit fields and supports both CLI and tool names", async () => {
  const edit = "update_media_share",
    args = { confirm: true, id: "*1" };
  for (const unset of [["allowed_ip", "allowed-ip"], ["allowed_hostname"]])
    expect(await run(edit, { ...args, allowed_hostname: "TV", unset })).toContain(
      "same media field",
    );
  await expect(run(edit, { ...args, unset: ["path"] })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run(edit, {
      ...args,
      allowed_ip: "192.0.2.9",
      unset: ["allowed-hostname", "friendly_name"],
    }),
  ).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toContain(
    'friendly-name="" allowed-ip=192.0.2.9 allowed-hostname=""',
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run(edit, { ...args, allowed_hostname: "TV", unset: ["allowed_ip"] })).toContain(
    "verified",
  );
  expect(command.mock.calls[4]?.[0]).toContain("allowed-ip=0.0.0.0 allowed-hostname=TV");
});

test("SOCKS and reverse proxy resets require explicit policy, bindings and credentials", async () => {
  for (const [menu, values, credentials] of proxyCases) {
    const request = { menu, id: "*A", ...credentials };
    for (const key of Object.keys(values)) {
      if (
        [
          "comment",
          "connection-timeout",
          "src-address",
          "dst-address",
          "src-port",
          "dst-port",
        ].includes(key)
      )
        continue;
      const properties = { ...values };
      delete properties[key];
      expect(await run(resetTool, { ...request, properties }), `${menu} missing ${key}`).toMatch(
        /^Error:/,
      );
    }
    expect(
      await run(resetTool, { ...request, properties: { ...values, disabled: false } }),
    ).toContain("disabled");
  }
  expect(
    await run(resetTool, { menu: "/ip/socks/users", id: "*A", properties: proxyCases[1]![1] }),
  ).toContain("password");
  const request = { menu: "/ip/socksify", properties: proxyCases[2]![1], id: "*A" };
  expect(await run(resetTool, { ...request, socks5_user: "user" })).toContain("both");
  expect(await run(resetTool, { ...request, socks5_password: "test" })).toContain("both");
  expect(
    await run(resetTool, {
      ...request,
      properties: { ...request.properties, "socks5-user": "private" },
    }),
  ).toMatch(/^Error:/);
  await expect(run(resetTool, { ...request, socks5_user: "é".repeat(128) })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("SOCKSify reset without replacements requires both saved credentials empty", async () => {
  const menu = "/ip/socksify";
  const spec = resetFields[menu]!;
  const fields = [spec.values, spec.switches, "socks5-user socks5-password numbers"]
    .join(" ")
    .split(" ");
  command
    .mockResolvedValueOnce(["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n"))
    .mockResolvedValueOnce("skipped");
  expect(await run(resetTool, { menu, id: "*A", properties: proxyCases[2]![1] })).toContain(
    "configured credentials",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain('and socks5-user="" and socks5-password=""');
});
test("SOCKS rate validation rejects truncation and wraparound in every write path", async () => {
  const menu = "/ip/socks/users";
  for (const value of ["536420", "1M/7", "1G", "1.5M", "4294968k", "4294967296", "/", "1M/2M/3M"]) {
    await expect(
      run("provision_routeros_credential", {
        confirm_menu: menu,
        target: { kind: "socks", name: "user", rate_limit: value },
        secret: "test",
      }),
    ).rejects.toThrow();
    expect(
      await run("edit_routeros_item", {
        menu,
        confirm_target: `${menu} *A`,
        id: "*A",
        properties: { "rate-limit": value },
      }),
    ).toContain("rate-limit");
    expect(
      await run(resetTool, {
        menu,
        id: "*A",
        properties: { ...proxyCases[1]![1], "rate-limit": value },
        secret: "test",
      }),
    ).toContain("rate-limit");
  }
  expect(command).not.toHaveBeenCalled();
  for (const [value, expected] of [
    ["0", "!rate-limit"],
    ["/2M", "rate-limit=0/2M"],
    ["1M/8000", "rate-limit=1M/8k"],
    ["4294967288", "rate-limit=4294967288/4294967288"],
  ]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
    expect(
      await run("edit_routeros_item", {
        menu,
        confirm_target: `${menu} *A`,
        id: "*A",
        properties: { "rate-limit": value },
      }),
    ).toContain("verified");
    expect(command.mock.calls.at(-1)?.[0]).toContain(`and ${expected}`);
  }
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(
    await run("provision_routeros_credential", {
      confirm_menu: menu,
      target: { kind: "socks", name: "user", rate_limit: "64000" },
      secret: "test",
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain("rate-limit=64k/64k");
});
test("SOCKS access checks inverted ranges, address families and removal of filters", async () => {
  const menu = "/ip/socks/access";
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, confirm_target: `${menu} *A`, id: "*A", properties });
  for (const props of [
    { "src-port": "65536" },
    { "dst-port": "88-81" },
    { "src-address": "test.invalid" },
    { "src-address": "2001:db8::/129" },
    { "dst-address": "192.0.2.3/33" },
  ])
    expect(await edit(props)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await edit({
      "src-port": "!80-81",
      "dst-port": 0,
      "src-address": "2001:db8::1",
      "dst-address": "!lab.invalid",
    }),
  ).toContain("verified");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await run("edit_routeros_item", {
      menu,
      confirm_target: `${menu} *A`,
      id: "*A",
      unset: ["src-port", "dst-address"],
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain("and !src-port and !dst-address");
});
test("Netwatch resets bind a disabled probe and verify thresholds and all three event hooks", async () => {
  const menu = "/tool/netwatch";
  const spec = resetFields[menu]!;
  const fields = [spec.values, spec.switches].join(" ").split(" ");
  expect(fields).toHaveLength(41);
  const properties = {
    host: "example.org@main",
    type: "dns",
    name: "resolver",
    disabled: true,
    "thr-resolve-time": "1us",
    "thr-fail-count": 4294967295,
    "test-script": "observe",
  };
  const input = { menu, id: "*A", properties, confirm_scripts: true };
  let saved = "a".repeat(128),
    policy = "read;test",
    hooks = "true",
    matched = "1";
  command.mockImplementation(async (text) => {
    if (text.includes("/console inspect"))
      return ["self reset cmd", "child numbers arg", ...fields.map((k) => `child ${k} arg`)].join(
        "\n",
      );
    if (text.startsWith(":put [/system script find")) return "*3";
    if (text.startsWith(":put [/system script get")) return policy;
    if (text.startsWith(":local rows")) return saved;
    if (text.includes(" reset numbers=")) return "";
    if (text.startsWith(":put ((")) return hooks;
    if (text.includes("print count-only")) return matched;
    throw new Error("Unexpected Netwatch command");
  });
  const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
  expect(plan.command).toContain(
    "find where .id=*A and disabled=yes and host=example.org@main and type=dns and name=resolver",
  );
  expect(plan.command).toContain('up-script=""');
  expect(plan.command).toContain('down-script=""');
  expect(plan.command).toContain("test-script=observe");
  const apply = { ...input, confirm_target: plan.confirm_target };
  policy = "read;policy";
  expect(await run(resetTool, apply)).toContain("limited");
  policy = "read";
  saved = "b".repeat(128);
  expect(await run(resetTool, apply)).toContain("changed");
  saved = "";
  expect(await run(resetTool, apply)).toContain("disabled probe");
  expect(command.mock.calls.some(([text]) => text.includes(" reset numbers="))).toBe(false);
  saved = "a".repeat(128);
  expect(await run(resetTool, apply)).toContain("verified");
  expect(command.mock.calls.at(-1)![0]).toContain("thr-resolve-time=1us");
  matched = "0";
  expect(await run(resetTool, apply)).toContain("settings unconfirmed");
  hooks = "false";
  expect(await run(resetTool, apply)).toContain("bindings unconfirmed");
});

test("Netwatch reset rejects incompatible or unsafe inputs before accessing the router", async () => {
  for (const changes of [
    { disabled: false },
    { type: "https-get", "check-certificate": false, certificate: "none" },
    { "up-script": ":delay 1s" },
    { "down-script": "observe" },
    { "thr-fail-count": 0 },
    { "thr-resolve-time": "100ns" },
    { "packet-size": 100 },
    { interval: "1s", timeout: "2s" },
  ])
    expect(
      await run(resetTool, {
        menu: "/tool/netwatch",
        id: "*A",
        properties: { host: "example.org", type: "dns", disabled: true, ...changes },
      }),
    ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

const poolReset = { menu: "/ip/pool", id: "*A", properties: { ranges: "192.0.2.5-192.0.2.10" } };
const inspectReset = "self reset cmd\nchild numbers arg\nchild ranges arg\nchild comment arg";
function readPool(state = "*A name=old") {
  return command
    .mockResolvedValueOnce(inspectReset)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(state);
}
test("switch ACL reset checks a confirmed empty destination separately from an absent destination", async () => {
  const menu = "/interface/ethernet/switch/rule";
  const request = {
    menu,
    id: "*A",
    confirm_drop: true,
    properties: {
      switch: "switch1",
      ports: "ether3",
      disabled: true,
      "mac-protocol": "ipv6",
      "src-address6": "2001:db8:1::/64",
      "dst-address6": "2001:db8:2::/64",
      "traffic-class": 255,
      "flow-label": 1048575,
      "new-dst-ports": "",
    },
  };
  let dropped = false;
  command.mockImplementation(async (text) => {
    if (text.includes("/console inspect"))
      return [
        "self reset cmd",
        ...["numbers", ...Object.keys(request.properties)].map((k) => `child ${k} arg`),
      ].join("\n");
    if (text.includes(":local state [")) return `${"a".repeat(128)}\ntrue`;
    if (text.includes(" reset numbers=")) return "";
    if (text.includes(":local dest [")) return String(dropped);
    if (text.includes("print count-only")) return "1";
    throw new Error("Unexpected request");
  });
  const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
  for (const arg of [
    'new-dst-ports=""',
    "src-address6=2001:db8:1::/64",
    "dst-address6=2001:db8:2::/64",
    "traffic-class=255",
    "flow-label=1048575",
  ])
    expect(plan.command).toContain(arg);
  const apply = { ...request, confirm_target: plan.confirm_target };
  expect(await run(resetTool, apply)).toContain("drop unconfirmed");
  dropped = true;
  expect(await run(resetTool, apply)).toContain("verified");
  expect(command.mock.calls.at(-1)?.[0]).not.toContain("new-dst-ports");
});

test("LTE reset binds the disabled modem, APN list and protected values to confirmation", async () => {
  const menu = "/interface/lte";
  const base = { name: "lte1", disabled: true, "allow-roaming": false, "sms-read": false };
  const request = { menu, id: "*A", properties: { ...base, "apn-profiles": "work" } };
  const credentials = { sim_pin: "0876", modem_init: 'AT^SYSCFGEX="03",3FFFFFFF,2,4,40,,' };
  let modern = true,
    mismatch = false,
    write = "";
  command.mockImplementation(async (text) => {
    if (text.includes("/console inspect"))
      return [
        "self reset cmd",
        ...[
          "numbers",
          ...Object.keys(base),
          "apn-profiles",
          "pin",
          "modem-init",
          ...(modern ? ["master", "apn-profile"] : []),
        ].map((k) => `child ${k} arg`),
      ].join("\n");
    if (text.includes(":local state [")) return `${"a".repeat(128)}\n${!(mismatch && write)}`;
    if (text.includes(" reset numbers=")) {
      write = text;
      return "";
    }
    if (text.includes("print count-only")) return "1";
    throw new Error("Unexpected request");
  });
  for (const patch of [
    { disabled: false },
    { "sms-read": true },
    { "allow-roaming": true },
    { "apn-profile": "other" },
    { "apn-profiles": "work,lab" },
    { master: "lte1" },
    { master: "none" },
    { pin: "0876" },
    { "modem-init": credentials.modem_init },
  ])
    expect(
      await run(resetTool, { ...request, properties: { ...request.properties, ...patch } }),
    ).toContain("Error:");
  const child = { ...request, properties: { ...request.properties, master: "lte2" } };
  expect(await run(resetTool, { ...child, ...credentials })).toContain("Error:");
  const preview = async (args: Record<string, unknown>) =>
    JSON.parse(z.string().parse(await run(resetTool, args)));
  const slave = await preview(child);
  expect(slave.command).toContain("master=lte2");
  expect(slave.command).toContain('name="lte2" and disabled=yes and !running and !master');
  expect(slave.command).toContain('pin="" and modem-init=""');
  const plan = await preview({ ...request, ...credentials });
  for (const field of [
    "!dynamic",
    "!running",
    "apn-profile=work",
    "!master",
    'master="lte1"',
    "<sim_pin>",
    "<modem_init>",
  ])
    expect(plan.command).toContain(field);
  expect(JSON.stringify([plan, command.mock.calls])).not.toMatch(/0876|SYSCFGEX/);
  const apply = { ...request, ...credentials, confirm_target: plan.confirm_target };
  expect(await run(resetTool, { ...apply, sim_pin: "9876" })).toContain("changed");
  expect(
    await run(resetTool, { ...apply, properties: { ...base, "apn-profile": "other" } }),
  ).toContain("changed");
  expect(write).toBe("");
  expect(await run(resetTool, apply)).toContain("verified");
  expect(write).toContain('pin="0876"');
  write = "";
  mismatch = true;
  expect(await run(resetTool, apply)).toContain("unconfirmed");
  modern = false;
  expect(await run(resetTool, child)).toContain("requires RouterOS 7.26");
  for (const [field, apn] of [
    ["apn-profile", "work"],
    ["apn-profiles", "work,lab"],
  ] as const) {
    const legacy = await preview({ ...request, properties: { ...base, [field]: apn } });
    expect(legacy.command).toContain(`apn-profiles=${apn}`);
    expect(legacy.command).not.toContain("master");
  }
});

test("reset discovery lists only reviewed menus and never allows unset", async () => {
  for (const [menu, spec] of Object.entries(resetFields)) {
    const path = `${menu}/reset`;
    expect(cliToolForQuery(path)).toBe(resetTool);
    const info = JSON.parse((await run(resetTool, { menu })) as string);
    const fields = JSON.parse(
      (await run("describe_routeros_fields", { menu, operation: "reset" })) as string,
    );
    expect(fields.reset).toMatchObject({ tool: resetTool, id_required: info.id_required });
    expect(fields.fields.every((f: { can_unset: boolean }) => !f.can_unset)).toBe(true);
    expect(info.unset).toEqual([]);
    const names = [spec.values, spec.switches, spec.bare].filter(Boolean).join(" ").split(" ");
    expect([...info.values, ...info.switches]).toEqual(names);
    if (resetCredentials[menu]) {
      expect(info.credential_inputs).toEqual(Object.values(resetCredentials[menu]!));
      names.push(...Object.keys(resetCredentials[menu]!));
    }
    expect(bindings(path, [])).toContainEqual(
      expect.objectContaining({
        tool: resetTool,
        fields: info.id_required ? ["numbers", ...names] : names,
      }),
    );
  }
  expect(cliToolForQuery("/system reset-configuration")).not.toBe(resetTool);
  expect(cliToolForQuery("/interface reset-counters")).not.toBe(resetTool);
  expect(command).not.toHaveBeenCalled();
});

function profileRead(
  menu: string,
  row: Record<string, unknown>,
  saved = row,
  secret?: string,
  otp?: string,
) {
  const spec = resetFields[menu]!;
  const fields = [
    "numbers",
    ...`${spec.values} ${spec.switches} ${spec.bare ?? ""}`.split(" "),
    ...Object.keys(resetCredentials[menu] ?? {}),
  ];
  let wrote = false;
  command.mockReset().mockImplementation(async (cmd) => {
    if (cmd.includes("request=completion") && cmd.includes("configuration add country="))
      return JSON.stringify([{ type: "completion", completion: "Germany" }]);
    if (cmd.includes("/console inspect"))
      return ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
    if (cmd.includes(" get number=")) {
      if (!wrote || !secret) return JSON.stringify(wrote ? saved : row);
      const field = Object.keys(resetCredentials[menu]!)[0]!;
      const digest = (value: string) =>
        createHash("sha512")
          .update(cmd.match(/:convert \("([a-f0-9]+)"/)![1]!)
          .update(value)
          .digest("hex");
      return JSON.stringify({
        ...saved,
        [field]: digest(secret),
        "otp-secret": otp ? digest(otp) : undefined,
      });
    }
    if (cmd.includes("/interface list find where")) return "0";
    if (cmd.startsWith(":put [:len [/routing rip keys find where chain=")) return "1";
    if (cmd.includes(" reset numbers=")) {
      wrote = true;
      return "";
    }
    if (cmd.includes("/file find where")) return "0";
    if (cmd.includes("find where name=") || cmd.includes("print count-only where name="))
      return "1";
    return "";
  });
}

test.each(["set", "reset"])(
  "User Manager database %s requires a verified backup and checks the chosen path",
  async (operation) => {
    const menu = "/user-manager/database",
      properties = { "db-path": "disk1/Branch Office" };
    const tool = operation === "reset" ? resetTool : "configure_routeros_settings";
    const req = { menu, properties, ...(operation === "set" ? { confirm_menu: menu } : {}) };
    const current = { enabled: false, payments: false, path: "/user-manager5" };
    let before = current,
      after = { ...current, path: properties["db-path"] },
      written = false;
    command.mockImplementation(async (cmd) => {
      if (cmd.includes("/console inspect")) return "self reset cmd\nchild db-path arg";
      if (cmd.includes(" do={ /user-manager database ")) {
        written = true;
        return "";
      }
      if (cmd.startsWith(":put [:serialize")) return JSON.stringify(written ? after : before);
      throw new Error("Unexpected command");
    });
    for (const path of ["", "/", "/disk/../test", "disk//test", "file;quit", 1]) {
      expect(
        await run(tool, { ...req, properties: { "db-path": path }, backup_verified: true }),
      ).toContain("Error:");
    }
    expect(command).not.toHaveBeenCalled();
    let confirm_target;
    if (operation === "reset") {
      const plan = JSON.parse(z.string().parse(await run(tool, req)));
      expect(plan.command).toContain('/user-manager database reset db-path="disk1/Branch Office"');
      expect(plan.warning).toContain("backup_verified");
      confirm_target = plan.confirm_target;
      expect(confirm_target).toBeTruthy();
    }
    const apply = { ...req, confirm_target, backup_verified: true };
    expect(await run(tool, { ...req, confirm_target })).toContain("backup_verified");
    for (const change of [{ enabled: true }, { payments: true }]) {
      before = { ...current, ...change };
      expect(await run(tool, apply)).toContain("inactive");
    }
    if (operation === "reset") {
      before = { ...current, path: "other" };
      expect(await run(tool, apply)).toContain("changed");
    }
    expect(written).toBe(false);
    before = current;
    expect(await run(tool, apply)).toContain("verified");
    const cmd = command.mock.calls.find(([c]) => c.includes(" do={ /user-manager database "))?.[0];
    expect(cmd).toContain('[/user-manager database get db-path]="/user-manager5"');
    expect(cmd).toContain("[/user-manager get enabled]=false");
    expect(cmd).toContain("[/user-manager advanced get paypal-allow]=false");
    expect(cmd).toContain(`/user-manager database ${operation} db-path="disk1/Branch Office"`);
    for (const change of [{ path: "wrong" }, { enabled: true }, { payments: true }]) {
      written = false;
      after = { ...current, path: properties["db-path"], ...change };
      expect(await run(tool, apply)).toContain("unconfirmed");
      expect(written).toBe(true);
    }
  },
);
test("an extra unknown reset argument blocks a User Manager database switch", async () => {
  command.mockResolvedValueOnce("self reset cmd\nchild db-path arg\nchild extra arg");
  expect(
    await run(resetTool, {
      menu: "/user-manager/database",
      properties: { "db-path": "/user-manager5" },
    }),
  ).toContain("Unexpected database");
  expect(command).toHaveBeenCalledTimes(1);
});
test("CMR resets keep disabled rules bound to the reviewed device and port labels", async () => {
  const menu = "/cmr/vlan",
    id = "*A";
  const properties = {
    labels: "branch",
    "port-labels": "uplink",
    disabled: true,
    role: "trunk",
    "vlan-ids": "20,30-33",
  };
  const row = {
    ".id": id,
    labels: ["branch"],
    "port-labels": ["uplink"],
    disabled: true,
    role: "trunk",
    "vlan-ids": ["10"],
  };
  const request = { menu, id, properties };
  profileRead(menu, row, { ...row, "vlan-ids": ["20", "30-33"] });
  const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
  const apply = { ...request, confirm_target: plan.confirm_target };
  expect(await run(resetTool, apply)).toContain("verified");
  expect(command.mock.calls.find(([c]) => c.includes(" reset numbers="))?.[0]).toContain(
    'disabled=yes and role="trunk" and labels="branch" and port-labels="uplink"',
  );
  for (const change of [
    { disabled: false },
    { labels: ["other"] },
    { "port-labels": ["other"] },
    { role: "access" },
  ]) {
    profileRead(menu, { ...row, ...change });
    expect(await run(resetTool, apply)).toContain("current selection");
    expect(command.mock.calls.some(([c]) => c.includes(" reset numbers="))).toBe(false);
  }
});
test("CMR preserves an unset VLAN role without assigning a new one", async () => {
  const menu = "/cmr/vlan",
    id = "*4";
  const properties = { disabled: true, "port-labels": "ether2", "vlan-ids": "16" };
  const row = { ".id": id, disabled: true, "port-labels": ["ether2"], "vlan-ids": ["16"] };
  profileRead(menu, row);
  const plan = JSON.parse(z.string().parse(await run(resetTool, { menu, id, properties })));
  expect(plan.command).toContain("and !role and !labels");
  expect(
    await run(resetTool, { menu, id, properties, confirm_target: plan.confirm_target }),
  ).toContain("verified");
});
test("CMR single-ID creation checks controller identity presence without returning it", async () => {
  const menu = "/cmr/device",
    ids = "ab".repeat(32);
  const add = (copy = false) =>
    run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: copy ? { ids, "copy-from": "*A" } : { ids },
    });
  command.mockResolvedValueOnce("false").mockRejectedValueOnce(new Error("unavailable"));
  expect(await add()).toContain("remote/local");
  expect(await add(true)).toContain("remote/local");
  const probe = ":put ([:len [:tostr [/cmr get local-id]]] = 128)";
  expect(command.mock.calls.map(([text]) => text)).toEqual([probe, probe]);
  command.mockResolvedValueOnce("true").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await add()).toContain("verified *F");
  expect(command.mock.calls.at(-2)?.[0]).toContain(`/cmr device add ids=${ids}`);
});

test("CMR rejects a replacement identity before applying other edits", async () => {
  const menu = "/cmr/device",
    ids = `${"ab".repeat(32)}/${"de".repeat(32)}`;
  command.mockResolvedValueOnce("0");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { ids, comment: "change" },
    }),
  ).toContain("exact identity pair");
  expect(command.mock.calls.map(([text]) => text)).toEqual([
    `/cmr device print count-only where .id=*A and (!ids or ids=${ids} )`,
  ]);
});

test("CMR rejects pending devices, conflicting node references and incomplete new links", async () => {
  const menu = "/cmr/device",
    id = "*A",
    ids = "ab".repeat(32);
  profileRead(menu, {
    ".id": id,
    ids: ids.toUpperCase(),
    pending: true,
    inactive: true,
    connected: false,
  });
  expect(await run(resetTool, { menu, id, properties: { ids } })).toContain("current selection");
  expect(
    await run(resetTool, {
      menu: "/cmr/layout/node",
      id,
      properties: { device: "office", "target-layout": "Lab" },
    }),
  ).toContain("either device");
  const link = "/cmr/layout/link";
  expect(
    await run("add_routeros_item", {
      menu: link,
      confirm_menu: link,
      properties: { layout: "Lab", node1: "A" },
    }),
  ).toContain("node2");
});
test.each(["/interface/wifi", "/interface/wifi/configuration"])(
  "%s reset distinguishes reordered and empty radio chain masks from missing overrides",
  async (menu) => {
    const prefix = menu.endsWith("/wifi") ? "configuration." : "";
    const id = "*A",
      base = { name: "lab", disabled: true };
    const row = { ...base, ".id": id, managed: false, running: false };
    const saved = { ...row, [`${prefix}chains`]: ["0", "7"], [`${prefix}tx-chains`]: [] };
    const request = {
      menu,
      id,
      properties: { ...base, [`${prefix}chains`]: "7,0", [`${prefix}tx-chains`]: "" },
    };
    profileRead(menu, row, saved);
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    const apply = { ...request, confirm_target: plan.confirm_target };
    expect(await run(resetTool, apply)).toContain("verified");
    profileRead(menu, row, { ...saved, [`${prefix}tx-chains`]: undefined });
    expect(await run(resetTool, apply)).toContain("unconfirmed");
  },
);
test.each(["/cmr/wifi/radio", "/interface/wifi/network/radio"])(
  "%s verifies normalized radio units and masks, and detects an unexpected distance",
  async (menu) => {
    const id = "*A";
    const properties = {
      disabled: true,
      labels: "branch",
      "configuration.distance": 2.125,
      "configuration.chains": "1,0",
      "channel.frequency": "5180-5200:20.0",
      "channel.reselect-time": "02:00..03:00",
      "channel.preamble-puncturing": true,
    };
    const row = { ".id": id, disabled: true, labels: ["branch"], managed: false };
    const saved = {
      ...row,
      "configuration.distance": 2125,
      "configuration.chains": ["0", "1"],
      "channel.frequency": ["5180-5200:20"],
      "channel.reselect-time": "02:00:00..03:00:00",
      "channel.preamble-puncturing": "yes",
    };
    profileRead(menu, row, saved);
    const request = { menu, id, properties };
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    const apply = { ...request, confirm_target: plan.confirm_target };
    expect(await run(resetTool, apply)).toContain("verified");
    profileRead(menu, row, { ...saved, "configuration.distance": 2 });
    expect(await run(resetTool, apply)).toContain("unconfirmed");
  },
);
test.each([
  ["layout", "scale", 9],
  ["layout/node", "x", 1.25],
  ["device", "ids", "abcd"],
  ["wifi/radio", "configuration.distance", 2.1254],
  ["wifi/radio", "channel.frequency", "5180-5200:0"],
  ["wifi/radio", "channel.reselect-time", "25:30"],
  ["wifi/radio", "channel.secondary-frequency", "5500.5"],
  ["wifi/radio", "configuration.tx-chains", "2,8"],
] as const)("CMR %s rejects invalid %s before writing", async (path, field, value) => {
  const menu = `/cmr/${path}`;
  const properties =
    path === "layout/node" ? { layout: "Lab", device: "A", [field]: value } : { [field]: value };
  expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toContain(
    "Error:",
  );
  expect(command).not.toHaveBeenCalled();
});
function containerRead(menu: string, after = "ok", state = "a") {
  const spec = resetFields[menu]!;
  const fields = [
    "numbers",
    ...`${spec.values} ${spec.switches}`.split(" "),
    ...Object.keys(resetCredentials[menu] ?? {}),
  ];
  let wrote = false;
  command.mockReset().mockImplementation(async (cmd) => {
    if (cmd.includes("/console inspect"))
      return ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
    if (cmd.includes(" reset numbers=")) {
      wrote = true;
      return "";
    }
    if (cmd.includes(" get number="))
      return [
        (wrote ? "b" : state).repeat(128),
        (wrote && after === "different layers" ? "c" : "d").repeat(128),
        String(wrote && after !== "mismatch"),
      ].join("\r\n");
    throw new Error("Unexpected container operation");
  });
}
const stoppedContainer = {
  name: "cC",
  interface: "testC",
  "root-dir": "rootC",
  "layer-dir": "",
  file: "alpineTest.tar",
  privileged: false,
  "start-on-boot": false,
  "restart-policy": "no",
  "check-certificate": true,
  comment: "checked",
};
const containerRows: [string, Record<string, unknown>, Record<string, unknown>][] = [
  [
    "/container/envs",
    { list: "labTest", key: "CHECKTest", disabled: true, comment: "checked" },
    { env_secret: "fixture-value" },
  ],
  [
    "/container/envs",
    { list: "labTest", key: "CHECKTest", disabled: true, comment: "checked" },
    { env_secret: "" },
  ],
  [
    "/container/mounts",
    {
      list: "labTest",
      src: "labTest/data/",
      dst: "/srv/storage",
      mode: "ro,noexec",
      disabled: true,
      comment: "checked",
    },
    {},
  ],
  [
    "/container",
    {
      name: "cB",
      interface: "testB",
      "root-dir": "/rootB",
      "layer-dir": "/layerTest",
      file: "alpineTest.tar",
      privileged: false,
      "start-on-boot": false,
      "check-certificate": true,
      "restart-policy": "no",
      comment: "okTest",
      hostname: "labTest",
      "domain-name": "lab.example",
      "cpu-list": "cpu0",
      logging: false,
      "healthcheck-interval": "2.5s",
      "healthcheck-timeout": "1100ms",
      "healthcheck-start-interval": "2s",
      "healthcheck-start-period": "0.5s",
      "healthcheck-retries": 70000,
      "stop-on-unhealthy": false,
      "restart-interval": "0s",
      "restart-max-count": 4,
      "stop-time": "11s",
      "memory-max": "32M",
      "memory-high": "16M",
      "swap-max": "2M",
      "shm-size": "4M",
      user: "1000",
      workdir: "/srv",
      dns: "192.0.2.53",
      hosts: "example.test:192.0.2.1",
      tmpfs: "/tmp:4M:01777",
      "ignore-remote-image-change": true,
      "stop-signal": "15-SIGTERM",
      labels: "name=lab",
      envlists: "envTest",
      mountlists: "dataTest",
      devices: "",
    },
    {
      confirm_image_metadata_loss: true,
      ...Object.fromEntries(
        Object.values(resetCredentials["/container"]!).map((k) => [k, "fixture-value"]),
      ),
    },
  ],
  [
    "/container",
    {
      ...stoppedContainer,
      file: undefined,
      "remote-image": "registry.example.invalid/lab:1",
      "ignore-remote-image-change": true,
    },
    { confirm_image_metadata_loss: true },
  ],
];
test.each(containerRows)(
  "reset %s binds the stopped or disabled row and verifies read-back",
  async (menu, fields, extras) => {
    const properties = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined),
    );
    const request = { menu, id: "*A", properties, ...extras };
    containerRead(menu);
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    expect(plan.command).toContain(
      menu === "/container"
        ? "stopped=yes and dynamic=no and privileged=no and !devices"
        : "disabled=yes and list=labTest",
    );
    const reset = plan.command.split(" reset numbers=*A ")[1]!.replaceAll('"', "");
    for (const key of Object.keys(properties)) expect(reset).toContain(`${key}=`);
    for (const [key, input] of Object.entries(resetCredentials[menu] ?? {}))
      if (input in extras) expect(reset).toContain(`${key}=<${input}>`);
    expect(JSON.stringify(plan)).not.toContain("fixture-value");
    const apply = { ...request, confirm_target: plan.confirm_target };
    if ("env_secret" in extras)
      expect(await run(resetTool, { ...apply, env_secret: "other" })).toContain("changed");
    containerRead(menu, "ok", "e");
    expect(await run(resetTool, apply)).toContain("changed");
    expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
    containerRead(menu);
    expect(await run(resetTool, apply)).toContain("verified");
    const writes = command.mock.calls.filter(([cmd]) => cmd.includes(" reset numbers="));
    expect(writes).toHaveLength(1);
    if (menu === "/container" && "env_secret" in extras)
      expect(writes[0]![0]).toContain("transform=sha512");
    if (extras.env_secret === "") expect(writes[0]![0]).toContain('value=""');
    for (const [cmd] of command.mock.calls)
      if (!cmd.includes(" reset numbers=")) expect(cmd).not.toContain("fixture-value");
    for (const bad of ["mismatch", "different layers"]) {
      containerRead(menu, bad);
      expect(await run(resetTool, apply)).toContain("unconfirmed");
    }
  },
);
test("container reset requires explicit consent, stable storage and safe runtime settings", async () => {
  const base = { menu: "/container", id: "*A", properties: stoppedContainer };
  expect(await run(resetTool, base)).toContain("confirm_image_metadata_loss");
  for (const changes of [
    { privileged: true },
    { "start-on-boot": true },
    { "restart-interval": "1s" },
    { "restart-policy": "always" },
    { devices: "usb1" },
    { "check-certificate": false },
    { "layer-dir": "../lab" },
    { "root-dir": "/" },
    { "remote-image": "registry.example.invalid/lab:1" },
    { file: "" },
    { "memory-max": "512K" },
    { cmd: "fixture-value" },
  ]) {
    expect(
      await run(resetTool, {
        ...base,
        confirm_image_metadata_loss: true,
        properties: { ...stoppedContainer, ...changes },
      }),
    ).toMatch(/^Error:/);
  }
  const mount = { menu: "/container/mounts", id: "*A" };
  expect(
    await run(resetTool, {
      ...mount,
      properties: { list: "lab", src: "/lab", dst: "/srv", disabled: true },
    }),
  ).toContain("mode");
  for (const changes of [{ mode: "" }, { src: "/" }, { dst: "/a/../b" }, { disabled: false }])
    expect(
      await run(resetTool, { ...mount, properties: { ...containerRows[2]![1], ...changes } }),
    ).toMatch(/^Error:/);
  const env = { menu: "/container/envs", id: "*A", properties: containerRows[0]![1] };
  expect(await run(resetTool, env)).toContain("env_secret");
  expect(await run(resetTool, { ...env, env_secret: "bad\0value" })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test.each(["layer-dir", "root-dir"])(
  "container %s belongs to creation and reset only",
  async (field) => {
    const menu = "/container";
    for (const operation of ["add", "reset"]) {
      const info = await run("describe_routeros_fields", { menu, operation, field });
      expect(JSON.parse(z.string().parse(info)).fields).toMatchObject([{ name: field }]);
    }
    for (const operation of ["edit", "set", "unset"])
      expect(await run("describe_routeros_fields", { menu, operation, field })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
  },
);
test("container overrides are cleared only on a stopped row and verified without echoing commands", async () => {
  const menu = "/container";
  const unset = ["cmd", "entrypoint", "shell", "healthcheck-cmd", "user"];
  const target = { menu, id: "*A", confirm_target: "/container *A", unset };
  const preview = JSON.parse(z.string().parse(await run("edit_routeros_item", { menu })));
  expect(preview.warning).toContain("image");
  const fields = JSON.parse(
    z.string().parse(await run("describe_routeros_fields", { menu, operation: "set" })),
  ).fields;
  for (const name of unset)
    expect(fields).toContainEqual(
      expect.objectContaining({ name, can_unset: true, sensitive: name !== "user" }),
    );
  for (const patch of [
    { confirm_target: "/container *B" },
    { unset: ["cmd", "cmd"] },
    { unset: ["cmd", "env"] },
    { unset: ["cmd", "layer-dir"] },
    { properties: { comment: "test" } },
  ])
    expect(await run("edit_routeros_item", { ...target, ...patch })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();

  command
    .mockResolvedValueOnce("accepted")
    .mockResolvedValueOnce("")
    .mockRejectedValueOnce(new Error("healthcheck-cmd=private-output"));
  expect(await run("edit_routeros_item", target)).toContain("Unset accepted");
  const write = command.mock.calls[0]![0];
  expect(write).toContain("/container find where .id=*A and stopped=yes");
  expect(write).toContain(
    '!cmd !entrypoint !shell !healthcheck-cmd !user restart-policy=($row->"restart-policy")',
  );
  expect(write).toContain(
    '([/container get number=*A]->"restart-policy")=($row->"restart-policy")',
  );
  expect(write).toContain("and !cmd and !entrypoint and !shell and !healthcheck-cmd and !user");
  for (let i = 0; i < 2; i++) {
    const failure = await run("edit_routeros_item", target);
    expect(failure).toMatch(/^Error:/);
    expect(failure).not.toContain("private-output");
  }
  expect(command).toHaveBeenCalledTimes(3);
});

test("container DNS stays empty after later edits by writing and checking an empty list", async () => {
  command.mockResolvedValueOnce("accepted");
  await run("edit_routeros_item", {
    menu: "/container",
    id: "*A",
    confirm_target: "/container *A",
    unset: ["dns"],
  });
  const cmd = command.mock.calls[0]![0];
  expect(cmd).toContain('set numbers=*A dns="" restart-policy=($row->"restart-policy")');
  expect(cmd).toContain('and stopped=yes and dns=""');
  expect(cmd).not.toMatch(/!dns|value-name=dns/);
});
test("container comment and unset restore the live restart policy in the same write", async () => {
  const base = { menu: "/container", id: "*A", confirm_target: "/container *A" };
  command.mockResolvedValueOnce("true").mockResolvedValueOnce("accepted");
  expect(await run("edit_routeros_item", { ...base, properties: { comment: "label" } })).toContain(
    "verified",
  );
  expect(await run("edit_routeros_item", { ...base, unset: ["healthcheck-timeout"] })).toContain(
    "accepted",
  );
  for (const [cmd] of command.mock.calls)
    expect(cmd).toContain('restart-policy=($row->"restart-policy")');
});
const managerRows: [string, Record<string, unknown>][] = [
  [
    "/user-manager/profile",
    {
      name: "p345",
      "name-for-users": "Plan345",
      price: "12.30",
      validity: "3d",
      "starts-when": "first-auth",
      "override-shared-users": 3,
      comment: "check345",
    },
  ],
  [
    "/user-manager/limitation",
    {
      name: "cap345",
      "rate-limit-rx": "10M",
      "rate-limit-tx": "5M",
      "rate-limit-min-rx": "1.024MB",
      "rate-limit-min-tx": "500k",
      "rate-limit-burst-rx": "15M",
      "rate-limit-burst-tx": "7M",
      "rate-limit-burst-threshold-rx": "6M",
      "rate-limit-burst-threshold-tx": "4M",
      "rate-limit-burst-time-rx": "7s",
      "rate-limit-burst-time-tx": "9s",
      "rate-limit-priority": 4,
      "download-limit": "9223372036854775807",
      "upload-limit": "2G",
      "transfer-limit": "10G",
      "uptime-limit": "1d",
      "reset-counters-interval": "monthly",
      "reset-counters-start-time": "jan/01/2026 09:00",
      comment: "check345",
    },
  ],
  [
    "/user-manager/profile-limitation",
    {
      profile: "p345",
      limitation: "cap345",
      "from-time": "09:00:00",
      "till-time": "21:00:00",
      weekdays: "friday,sunday,monday",
      comment: "check345",
    },
  ],
  [
    "/user-manager/router",
    {
      name: "r345",
      address: "192.0.2.89",
      disabled: true,
      protocol: "udp",
      "coa-port": 3798,
      comment: "check345",
    },
  ],
  [
    "/user-manager/user/group",
    {
      name: "g345",
      "offered-eap-methods": "tls",
      attributes: "Mikrotik-Group:lab",
      comment: "check345",
      "allowed-auth-methods": "eap-tls",
    },
  ],
  [
    "/user-manager/attribute",
    {
      name: "attr345",
      "type-id": 238,
      "vendor-id": 0,
      "value-type": "string",
      "packet-types": "access-accept",
    },
  ],
  [
    "/user-manager/user",
    {
      name: "u345",
      disabled: true,
      group: "g345",
      "shared-users": 3,
      comment: "check345",
      "caller-id": "bind",
      attributes: "Mikrotik-Group:lab",
    },
  ],
];
test.each(managerRows)(
  "reset %s binds the offline row and checks stored values",
  async (menu, properties) => {
    const user = menu === "/user-manager/user",
      router = menu === "/user-manager/router";
    const secret = user || router ? "fixture-value" : undefined;
    const otp = user ? "JBSWY3DPEHPK3PXP" : undefined;
    const request = { menu, id: "*A", properties, secret, otp_secret: otp };
    const row: Record<string, unknown> = { ".id": "*A", ...properties };
    const saved = { ...row };
    if (row.price) saved.price = 1230;
    if (row.weekdays) saved.weekdays = ["sunday", "monday", "friday"];
    if (row["type-id"])
      Object.assign(saved, { "vendor-id": "standard", "packet-types": ["access-accept"] });
    if (row["allowed-auth-methods"])
      Object.assign(saved, { "allowed-auth-methods": ["eap-tls"], "offered-eap-methods": ["tls"] });
    if (row.attributes) saved.attributes = ["Mikrotik-Group:lab"];
    if (row["rate-limit-rx"]) {
      for (const [k, v] of Object.entries(row)) {
        if (typeof v === "string" && /^\d+[kMG]$/.test(v))
          saved[k] = String(Number(v.slice(0, -1)) * 10 ** (3 * ("kMG".indexOf(v.slice(-1)) + 1)));
      }
      Object.assign(saved, {
        "rate-limit-min-rx": "1024000",
        "reset-counters-start-time": "2026-01-01 09:00:00",
        "rate-limit-burst-time-rx": "00:00:07",
        "uptime-limit": "1d00:00:00",
      });
    }
    profileRead(menu, row, saved, secret, otp);
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    expect(plan.command).toContain("[/user-manager get enabled]=false");
    if (user) expect(plan.command).toContain('([:tostr $"group"]="g345")');
    const reset = plan.command.split(" reset numbers=*A ")[1]!.replaceAll('"', "");
    for (const [k, v] of Object.entries(properties))
      expect(reset).toContain(`${k}=${v === true ? "yes" : String(v)}`);
    for (const [field, input] of Object.entries(resetCredentials[menu] ?? {})) {
      expect(reset).toContain(`${field}=<${input}>`);
      expect(JSON.stringify(plan)).not.toContain(input === "otp_secret" ? otp! : secret!);
    }
    const apply = { ...request, confirm_target: plan.confirm_target };
    if (user) {
      expect(await run(resetTool, { ...apply, otp_secret: otp! + otp! })).toContain("changed");
      expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
    }
    expect(await run(resetTool, apply)).toContain("verified");
    const bad = { ...saved, [Object.keys(properties).at(-1)!]: "wrong" };
    if (row.price) bad.price = 12.3;
    if (row["download-limit"]) bad["download-limit"] = "9223372036854775806";
    profileRead(menu, row, bad, secret, user ? "wrong" : otp);
    expect(await run(resetTool, apply)).toContain("unconfirmed");
  },
);
test("old group methods become modern flags and never override an explicit policy", async () => {
  const menu = "/user-manager/user/group",
    properties = { name: "g", "outer-auths": "eap-peap,eap-tls", "inner-auths": "peap-mschap2" };
  const input = { menu, id: "*A", properties };
  const row = { ".id": "*A", name: "g", default: false };
  profileRead(menu, row, {
    ...row,
    "allowed-auth-methods": ["eap-tls", "eap-peap-mschap2"],
    "offered-eap-methods": ["tls", "peap"],
  });
  const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
  expect(plan.command).toContain("allowed-auth-methods=eap-tls,eap-peap-mschap2");
  expect(plan.command).toContain("offered-eap-methods=peap,tls");
  expect(plan.command).toContain("and default=no");
  expect(plan.command).not.toContain("outer-auths");
  expect(await run(resetTool, { ...input, confirm_target: plan.confirm_target })).toContain(
    "verified",
  );
  profileRead(menu, { ...row, default: true });
  expect(await run(resetTool, input)).toContain("Error:");
  expect(
    await run(resetTool, {
      ...input,
      properties: { ...properties, "allowed-auth-methods": "pap" },
    }),
  ).toContain("Error:");
});
test("User Manager rejects truncated timers, oversized rates, missing identity and misplaced credentials", async () => {
  const menu = "/user-manager/limitation";
  for (const fields of [
    { "rate-limit-tx": "4294967296" },
    { "transfer-limit": "9223372036854775808" },
    { "rate-limit-burst-time-rx": "1500ms" },
    { "uptime-limit": "500ms" },
    { "reset-counters-interval": "0.5s" },
    { "reset-counters-interval": "4294967292s" },
    { "reset-counters-interval": "7101w3d06:28:15" },
    { "rate-limit-priority": 9 },
    { "download-limit": "0.0001k" },
  ]) {
    const properties = { name: "cap", ...fields };
    expect(await run(resetTool, { menu, id: "*A", properties })).toContain("Error:");
    const args = Object.fromEntries(
      Object.entries(fields).map(([k, v]) => [k.replaceAll("-", "_"), v]),
    );
    await expect(run("add_user_manager_limitation", { name: "cap", ...args })).rejects.toThrow();
    await expect(
      run("update_user_manager_limitation", { id: "*A", confirm: true, ...args }),
    ).rejects.toThrow();
  }
  expect(
    await run(resetTool, { menu, id: "*A", properties: { name: "cap" }, otp_secret: "ABCDEFGH" }),
  ).toContain("Error:");
  expect(
    await run(resetTool, {
      menu: "/user-manager/router",
      id: "*A",
      properties: { name: "nas", disabled: true },
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
const ospfLink = {
  area: "area",
  type: "ptp",
  comment: "link",
  cost: 12,
  "instance-id": 7,
  priority: 99,
  passive: true,
  "use-bfd": false,
  "dead-interval": "80s",
  "hello-interval": "15s",
  "retransmit-interval": "7s",
  "transmit-delay": "2s",
  auth: "sha256",
  "auth-id": 9,
};
test.each([
  ["/routing/rip/interface-template", { instance: "rip" }, "source-addresses", "192.0.2.2"],
  ["/routing/ospf/interface-template", { area: "core" }, "networks", "192.0.2.0/24"],
] as const)(
  "%s reset confirms empty arrays only when another selector remains",
  async (menu, parent, key, value) => {
    const row = { ".id": "*A", disabled: true, ...parent, interfaces: ["eth"], [key]: [value] };
    for (const clear of ["interfaces", key]) {
      const properties = {
        disabled: true,
        ...parent,
        interfaces: "eth",
        [key]: value,
        [clear]: "",
      };
      const input = { menu, id: "*A", properties };
      const saved = { ...row, [clear]: [] };
      profileRead(menu, row, saved);
      const preview = JSON.parse(z.string().parse(await run(resetTool, input)));
      expect(preview.command).toContain(`${clear}=""`);
      const apply = { ...input, confirm_target: preview.confirm_target };
      profileRead(menu, row, row);
      expect(await run(resetTool, apply)).toContain("unconfirmed");
      profileRead(menu, row, saved);
      expect(await run(resetTool, apply)).toContain("verified");
    }
    profileRead(menu, row, row);
    expect(
      await run(resetTool, {
        menu,
        id: "*A",
        properties: { disabled: true, ...parent, interfaces: "", [key]: "" },
      }),
    ).toContain("selectors");
  },
);
const routingResets: [string, Record<string, unknown>, string?][] = [
  [
    "/routing/ospf/interface-template",
    {
      ...ospfLink,
      interfaces: "eth",
      networks: "192.0.2.0/24",
      "prefix-list": "pl",
    },
    "ospf_auth_key",
  ],
  [
    "/routing/ospf/interface",
    {
      area: "area",
      type: "virtual-link",
      "vlink-neighbor-id": "192.0.2.77",
      "vlink-transit-area": "backbone",
      passive: false,
    },
  ],
  [
    "/routing/rip/interface-template",
    {
      instance: "rip",
      interfaces: "eth",
      cost: 4294967295,
      "source-addresses": "192.0.2.1,198.51.100.1",
      "use-bfd": false,
      "split-horizon": true,
      "poison-reverse": false,
      mode: "passive",
    },
    "secret",
  ],
  ["/routing/rip/interface-template", { instance: "rip", interfaces: "eth", "key-chain": "chain" }],
  [
    "/routing/rip/keys",
    { chain: "chain", "key-id": 22, "valid-from": "2028-01-01 09:00:00" },
    "secret",
  ],
  [
    "/mpls/ldp",
    {
      "lsr-id": "192.0.2.1",
      "transport-addresses": "192.0.2.1,2001:0db8::1",
      afi: "ipv6,ip",
      "hop-limit": 255,
      "path-vector-limit": 0,
      vrf: "main",
      comment: "core",
      "loop-detect": true,
      "preferred-afi": "ip",
      "distribute-for-default": false,
      "use-explicit-null": true,
    },
    "tcp_md5_key",
  ],
  [
    "/mpls/ldp/neighbor",
    { comment: "peer", transport: "2001:0db8::1", "send-targeted": false },
    "tcp_md5_key",
  ],
  [
    "/routing/ospf/interface",
    { ...ospfLink, interface: "eth", address: "192.0.2.1" },
    "ospf_auth_key",
  ],
  [
    "/routing/rip/keys",
    { chain: "chain", "key-id": 22, "valid-till": "2030-01-03 02:35:10" },
    "secret",
  ],
];
test.each(routingResets)(
  "reset %s binds disabled routing identity and checks the saved key",
  async (menu, fields, key) => {
    const properties = { ...fields, disabled: true };
    const row: Record<string, unknown> = { ".id": "*A", ...properties };
    if (row.passive === false) delete row.passive;
    if (row.afi)
      Object.assign(row, {
        afi: ["ip", "ipv6"],
        "transport-addresses": ["192.0.2.1", "2001:db8::1"],
      });
    if (row.transport) row.transport = "2001:db8::1";
    const secret = "routing-test";
    const input = { menu, id: "*A", properties, ...(key ? { [key]: secret } : {}) };
    profileRead(menu, row, row, key ? secret : undefined);
    const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
    expect(plan.command).toMatch(/disabled=yes .*and !dynamic/);
    if (menu.startsWith("/routing/ospf/")) expect(plan.command).toContain('[:tostr $"area"]');
    if (menu === "/routing/rip/interface-template")
      expect(plan.command).toContain('[:tostr $"instance"]');
    if (row["vlink-transit-area"]) expect(plan.command).toContain('[:tostr $"vlink-transit-area"]');
    const reset = plan.command.split(" reset numbers=*A ")[1]!.split(" } else=")[0]!;
    for (const [name, value] of Object.entries(properties)) {
      const rendered = typeof value === "boolean" ? (value ? "yes" : "no") : String(value);
      expect(reset.replaceAll('"', "")).toContain(
        name === "passive" ? (value ? "passive" : "!passive") : `${name}=${rendered}`,
      );
    }
    if (key)
      expect(reset.replaceAll('"', "")).toContain(
        `${Object.keys(resetCredentials[menu]!)[0]!}=<${key}>`,
      );
    if (row.chain) {
      expect(plan.command).toContain(row["valid-from"] ? "and !valid-till" : "and !valid-from");
      expect(plan.command).toContain(
        "[:len [/routing rip keys find where chain=chain and key-id=22]]=1",
      );
    }
    if (fields.passive === false) expect(plan.command).toContain("!passive");
    expect(JSON.stringify(plan)).not.toContain(secret);
    const apply = { ...input, confirm_target: plan.confirm_target };
    if (key) {
      profileRead(menu, { ...row, [Object.keys(resetCredentials[menu]!)[0]!]: "a".repeat(128) });
      expect(await run(resetTool, apply)).toContain("changed");
      expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
      profileRead(menu, row, row, "wrong-key");
      expect(await run(resetTool, apply)).toContain("unconfirmed");
      profileRead(menu, row, row, secret);
    }
    expect(await run(resetTool, apply)).toContain("verified");
  },
);

test("routing resets reject incomplete selectors, conflicting authentication and out-of-range values", async () => {
  for (const [index, patch, extra] of [
    [0, { "auth-id": 256 }, {}],
    [0, { auth: "sha256" }, {}],
    [1, { interface: "eth" }, {}],
    [2, { cost: 4294967296 }, {}],
    [2, { interfaces: "", "source-addresses": "" }, {}],
    [3, {}, { secret: "password" }],
    [4, { "valid-till": "2027-01-01 00:00:00" }, { secret: "password" }],
    [4, {}, { secret: "é".repeat(9) }],
    [5, { "hop-limit": 256 }, {}],
    [5, { "path-vector-limit": -1 }, {}],
    [6, { disabled: false }, {}],
  ] as const) {
    const [menu, fields] = routingResets[index]!;
    expect(
      await run(resetTool, {
        menu,
        id: "*A",
        properties: { ...fields, disabled: true, ...patch },
        ...extra,
      }),
    ).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
  const rip = { instance: "rip", interfaces: "eth" };
  await expect(run("add_rip_interface_template", { ...rip, cost: -1 })).rejects.toThrow();
  await expect(run("add_rip_interface_template", { ...rip, cost: 4294967296 })).rejects.toThrow();
  for (const range of [{ hop_limit: 256 }, { path_vector_limit: -1 }])
    await expect(
      run("create_mpls_ldp_instance", {
        lsr_id: "192.0.2.1",
        transport_addresses: "192.0.2.1",
        ...range,
      }),
    ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

const peer = {
  name: "edge",
  disabled: true,
  instance: "lab",
  "local.role": "ebgp",
  "remote.address": "192.0.2.1",
};
test.each(Object.keys(bgpResetFields))(
  "%s reset previews every local field and guards the disabled row",
  async (menu) => {
    const conn = menu.endsWith("/connection");
    const spec = bgpResetFields[menu]!;
    const base = conn ? peer : { name: "edge", disabled: true };
    const row = { ".id": "*A", ...base };
    const examples: Record<string, string | number> = {
      afi: "ip,ipv6",
      as: "1.2",
      "cisco-vpls-nlri-len-fmt": "bits",
      "hold-time": "3m",
      "keepalive-time": "1.25s",
      "input.add-path": "ip",
      "output.add-path": "ipv6",
      "input.attr-error-handling": "revised",
      "nexthop-choice": "force-self",
      "output.default-originate": "never",
      "output.redistribute": "connected",
      "save-to": "lab.pcap",
      "remote.as": "1.2/1.3",
      "local.address": "ether1",
      "local.port": 1179,
      "remote.port": 179,
      "local.ttl": 2,
      "remote.ttl": 251,
      "input.allow-as": 4,
      "input.limit-process-routes-ipv4": 55,
      "input.limit-process-routes-ipv6": 56,
      "output.default-prepend": 1,
      "input.affinity": 17,
      "output.affinity": "input",
    };
    const keys = `${spec.values} ${spec.switches}`.split(" ");
    expect(keys.length).toBe(conn ? 57 : 45);
    for (const k of keys) {
      const value =
        (base as Record<string, string | boolean>)[k] ??
        (spec.switches!.split(" ").includes(k) ? false : (examples[k] ?? "Lab"));
      profileRead(menu, row);
      const result = await run(resetTool, { menu, id: "*A", properties: { ...base, [k]: value } });
      expect(result, `${menu} ${k}`).not.toContain("Error:");
      const plan = JSON.parse(z.string().parse(result));
      expect(plan.command).toContain("find where .id=*A and disabled=yes");
      expect(plan.command).toContain(conn ? "and !tcp-md5-key" : "and !default");
      expect(plan.command.replaceAll('"', "")).toContain(
        ` ${k}=${value === true ? "yes" : value === false ? "no" : String(value)} `,
      );
      expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
    }
  },
);

test("add_bgp_connection supports an exact unnumbered interface without inheriting a remote address", async () => {
  const args = {
    name: "edge",
    instance: "lab",
    local_role: "ebgp",
    local_address: "ether1",
    disabled: true,
  };
  command
    .mockReset()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1");
  expect(await run("add_bgp_connection", args)).toContain("verified *F");
  expect(command.mock.calls[2]?.[0]).toContain("local.address=ether1");
  expect(command.mock.calls[2]?.[0]).not.toContain("remote.address=");
  expect(command.mock.calls[4]?.[0]).toContain('and !remote.address and local.address="ether1"');
  command
    .mockReset()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0");
  expect(await run("add_bgp_connection", { ...args, copy_from: "*A" })).toContain(
    "without a remote address",
  );
  expect(command).toHaveBeenCalledTimes(3);
  command.mockReset();
  expect(await run("add_bgp_connection", { ...args, local_address: undefined })).toContain(
    "remote_address",
  );
  expect(command).not.toHaveBeenCalled();
});

test("unnumbered BGP checks the exact interface and verifies removal of the remote endpoint", async () => {
  const menu = "/routing/bgp/connection";
  const row = { ".id": "*A", ...peer };
  const properties = {
    name: "edge",
    disabled: true,
    instance: "lab",
    "local.role": "ebgp",
    "local.address": "ether1",
  };
  const input = { menu, id: "*A", properties };
  profileRead(menu, row, { ".id": "*A", ...properties });
  const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
  expect(plan.command).not.toContain("remote.address=");
  expect(command.mock.calls[0]?.[0]).toBe('/interface print count-only where name="ether1"');
  const apply = { ...input, confirm_target: plan.confirm_target };
  expect(await run(resetTool, apply)).toContain("verified");
  profileRead(menu, row, { ...row, ...properties });
  expect(await run(resetTool, apply)).toContain("unconfirmed");
  command.mockReset().mockResolvedValueOnce("0");
  expect(
    await run(resetTool, { ...input, properties: { ...properties, "local.address": "eth" } }),
  ).toContain("exact local interface");
});

test("BGP approval protects the peer key, validates session options and rejects stale state", async () => {
  const menu = "/routing/bgp/connection";
  const row = { ".id": "*A", ...peer };
  const input = { menu, id: "*A", properties: peer };
  for (const invalid of [
    { disabled: false },
    { instance: "" },
    { "remote.address": "" },
    { "local.role": "bad" },
    { "input.allow-as": 11 },
    { "remote.as": "01.2" },
    { as: "1.2/1.3" },
    { "local.ttl": 256 },
    { "remote.port": "0179" },
    { "keepalive-time": "1.001s" },
    { "hold-time": "4.5s" },
    { "tcp-md5-key": "inline" },
  ]) {
    command.mockReset();
    expect(await run(resetTool, { ...input, properties: { ...peer, ...invalid } })).toContain(
      "Error:",
    );
    expect(command).not.toHaveBeenCalled();
  }
  profileRead(menu, { ...row, "tcp-md5-key": "a".repeat(128) });
  expect(await run(resetTool, input)).toContain("replacement");
  const withKey = { ...input, tcp_md5_key: "private-test-key" };
  const plan = JSON.parse(z.string().parse(await run(resetTool, withKey)));
  expect(plan.command.replaceAll('"', "")).toContain("tcp-md5-key=<tcp_md5_key>");
  expect(JSON.stringify(plan)).not.toContain(withKey.tcp_md5_key);
  expect(command.mock.calls.some(([cmd]) => cmd.includes(withKey.tcp_md5_key))).toBe(false);
  const apply = { ...withKey, confirm_target: plan.confirm_target };
  expect(await run(resetTool, { ...apply, tcp_md5_key: "another-key" })).toContain("changed");
  profileRead(menu, { ...row, "tcp-md5-key": "b".repeat(128) });
  expect(await run(resetTool, apply)).toContain("changed");
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
  profileRead(menu, { ...row, "tcp-md5-key": "a".repeat(128) }, row);
  expect(await run(resetTool, apply)).toContain("unconfirmed");
  expect(command.mock.calls.some(([cmd]) => cmd.includes("tcp-md5-key=private-test-key"))).toBe(
    true,
  );
});

test("BGP verifies confederations and fractional times, retaining template order and prefix length", async () => {
  const menu = "/routing/bgp/connection";
  const properties = {
    ...peer,
    "remote.as": "1.2/1.3",
    "remote.address": "2001:0db8::/64",
    "keepalive-time": "1.25s",
    afi: "ipv6,ip",
    templates: "one,two",
  };
  const input = { menu, id: "*A", properties };
  const row = { ".id": "*A", ...peer };
  const saved = {
    ...row,
    ...properties,
    "remote.as": "65538/65539",
    "remote.address": "2001:db8::/64",
    "keepalive-time": "00:00:01.250",
    afi: ["ip", "ipv6"],
    templates: ["one", "two"],
  };
  profileRead(menu, row, saved);
  const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
  const apply = { ...input, confirm_target: plan.confirm_target };
  expect(await run(resetTool, apply)).toContain("verified");
  for (const bad of [
    { "remote.as": "65538/65540" },
    { "remote.address": "2001:db8::/65" },
    { "keepalive-time": "00:00:01.240" },
    { templates: ["two", "one"] },
  ]) {
    profileRead(menu, row, { ...saved, ...bad });
    expect(await run(resetTool, apply)).toContain("unconfirmed");
  }
  profileRead("/routing/bgp/template", { ...row, default: true });
  expect(
    await run(resetTool, {
      menu: "/routing/bgp/template",
      id: "*A",
      properties: { name: "edge", disabled: true },
    }),
  ).toContain("non-default");
});

test("Wi-Fi reset verifies normalized channel windows, puncturing and HESSID", async () => {
  const menu = "/interface/wifi/configuration";
  const row = { ".id": "*A", name: "Lab", disabled: true };
  const properties = {
    name: "Lab",
    disabled: true,
    "channel.preamble-puncturing": false,
    "channel.reselect-time": "22h..2h",
    "channel.reselect-interval": "60m..120m",
    "interworking.hessid": "02:00:00:00:ab:cd",
  };
  const input = { menu, id: "*A", properties };
  for (const puncturing of ["no", "yes"]) {
    profileRead(menu, row, {
      ...row,
      "channel.preamble-puncturing": puncturing,
      "channel.reselect-time": "22:00:00..02:00:00",
      "channel.reselect-interval": "1h..2h",
      "interworking.hessid": "02:00:00:00:AB:CD",
    });
    const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
    expect(await run(resetTool, { ...input, confirm_target: plan.confirm_target })).toContain(
      puncturing === "no" ? "verified" : "unconfirmed",
    );
  }
});

test("WiFi interface reset validates radio settings and rechecks the disabled static interface", async () => {
  const menu = "/interface/wifi";
  const properties = {
    name: "Lab",
    disabled: true,
    "configuration.beacon-interval": "125ms",
    "datapath.bridge-horizon": "none",
    "datapath.vlan-id": "none",
    "steering.transition-request-count": "unlimited",
    "configuration.hide-ssid": false,
    "radio-mac": "02:00:00:00:AA:01",
  };
  const input = { menu, id: "*A", properties };
  for (const entry of [
    { mtu: 1500, l2mtu: 1499 },
    { "configuration.mode": "ap-bridge" },
    { "configuration.beacon-interval": "125.1ms" },
    { "radio-mac": "invalid" },
    { "configuration.tx-power": 41 },
    { "security.passphrase": "inline" },
  ]) {
    command.mockReset();
    expect(await run(resetTool, { ...input, properties: { ...properties, ...entry } })).toContain(
      "Error:",
    );
    expect(command).not.toHaveBeenCalled();
  }
  const row = {
    ".id": "*A",
    name: "Lab",
    disabled: true,
    running: false,
    "radio-mac": "02:00:00:00:AA:01",
  };
  for (const flag of [{ dynamic: true }, { running: true }, { disabled: false }]) {
    profileRead(menu, { ...row, ...flag });
    expect(await run(resetTool, input)).toContain("Verify the disabled");
  }
  profileRead(menu, row, {
    ...row,
    ...properties,
    "configuration.beacon-interval": "00:00:00.125",
    "datapath.bridge-horizon": 0,
    "datapath.vlan-id": 0,
    "steering.transition-request-count": 4294967295,
  });
  const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
  expect(plan.command).toContain('and !dynamic and !running and radio-mac="02:00:00:00:AA:01"');
  expect(await run(resetTool, { ...input, confirm_target: plan.confirm_target })).toContain(
    "verified",
  );
});

test("CAPsMAN reset checks all references and binds actual changes to the source profile", async () => {
  for (const [part, reference] of [
    ["configuration", '"Lab" in slave-configurations'],
    ["security", '/caps-man configuration find where security="Lab"'],
  ] as const) {
    const menu = `/caps-man/${part}`;
    const input = { menu, id: "*A", properties: { name: "Lab", comment: "" } };
    profileRead(menu, { ".id": "*A", name: "Lab" });
    const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
    expect(plan.command).toContain(reference);
    expect(plan.command).toContain("/caps-man interface find where");
    expect(command.mock.calls.at(-1)?.[0]).toContain(reference);
    command
      .mockResolvedValueOnce(
        [
          "self reset cmd",
          "child numbers arg",
          "child name arg",
          "child comment arg",
          ...Object.keys(resetCredentials[menu]!).map((k) => `child ${k} arg`),
        ].join("\n"),
      )
      .mockResolvedValueOnce("skipped");
    expect(await run(resetTool, { ...input, confirm_target: plan.confirm_target })).toContain(
      "Remove references",
    );
    expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
  }
  const menu = "/caps-man/actual-interface-configuration";
  const input = {
    menu,
    id: "*A",
    properties: { name: "Lab", disabled: true, "configuration.ssid": "Wireless" },
  };
  const row = {
    ".id": "*A",
    name: "Lab",
    disabled: true,
    running: false,
    configuration: "original",
  };
  profileRead(menu, row);
  const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
  expect(command.mock.calls.at(-1)?.[0]).toContain("/caps-man interface get number=*A");
  expect(plan.command).toContain("/caps-man actual-interface-configuration reset");
  profileRead(menu, { ...row, configuration: "changed" });
  expect(await run(resetTool, { ...input, confirm_target: plan.confirm_target })).toContain(
    "changed",
  );
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
});

const clientMac = "02:00:00:00:03:40";
test.each(Object.keys(wifiListResetFields))(
  "%s reset previews every list override and protects the keys",
  async (menu) => {
    const legacy = menu === "/interface/wireless/access-list";
    const group = menu.endsWith("/multi-passphrase");
    const connect = menu.endsWith("/connect-list");
    const base = {
      disabled: true,
      ...(group
        ? { group: "Lab group" }
        : connect
          ? { interface: "wlan1", connect: false }
          : {
              "mac-address": clientMac,
              ...(legacy ? { authentication: true } : { action: "accept" }),
            }),
    };
    const spec = wifiListResetFields[menu]!;
    const row = { ".id": "*A", ...base };
    const args = { menu, id: "*A", ...(group ? { wifi_passphrase: "private-test-key" } : {}) };
    const examples: Record<string, string | number> = {
      "mac-address": clientMac,
      "mac-address-mask": "FF:FF:FF:FF:FF:FF",
      "signal-range": "-90..-35",
      "allow-signal-out-of-range": "60s",
      time: menu === "/interface/wifi/access-list" ? "8h-18h" : "8h-18h,mon,tue",
      days: "mon,tue",
      "vlan-id": 21,
      "client-tx-limit": 12344,
      "ap-tx-limit": 12344,
      "private-algo": "none",
      interface: "wlan1",
      group: "Lab group",
      expires: "2030-01-02 12:00:00",
      "iw-hessid": clientMac,
    };
    for (const key of `${spec.values} ${spec.switches}`.split(" ")) {
      const value = spec.switches!.split(" ").includes(key)
        ? key === "disabled"
        : (examples[key] ?? configChoices[menu]?.[key]?.[0] ?? "1");
      profileRead(menu, row);
      const result = await run(resetTool, { ...args, properties: { ...base, [key]: value } });
      expect(result, `${menu} ${key}`).not.toContain("Error:");
      const plan = JSON.parse(z.string().parse(result));
      expect(plan.command.replaceAll('"', "")).toContain(
        ` ${key}=${value === true ? "yes" : value === false ? "no" : String(value)} `,
      );
      expect(plan.command).toContain("find where .id=*A and disabled=yes");
      expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
    }
    for (const [key, input] of Object.entries(resetCredentials[menu] ?? {})) {
      const aes = key === "private-key";
      const secret = aes ? "ab".repeat(16) : "private-test-key";
      profileRead(menu, row);
      const request = {
        ...args,
        properties: { ...base, ...(aes ? { "private-algo": "aes-ccm" } : {}) },
        [input]: secret,
      };
      const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
      expect(plan.command.replaceAll('"', "")).toContain(` ${key}=<${input}>`);
      expect(JSON.stringify(plan)).not.toContain(secret);
      expect(
        await run(resetTool, {
          ...request,
          [input]: aes ? "cd".repeat(16) : "different-key",
          confirm_target: plan.confirm_target,
        }),
      ).toContain("changed");
      expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
      expect(await run(resetTool, { ...request, confirm_target: plan.confirm_target })).toContain(
        "unconfirmed",
      );
      expect(command.mock.calls.some(([cmd]) => cmd.includes(`${key}=${secret}`))).toBe(true);
    }
  },
);
test.each(["wifi", "wireless"])(
  "guards the disabled %s row when expanding client scope",
  async (driver) => {
    const menu = `/interface/${driver}/access-list`;
    const legacy = driver === "wireless";
    const request = legacy
      ? { properties: { "mac-address": "00:00:00:00:00:00" } }
      : { unset: ["mac-address"] };
    const edit = (extra = {}) =>
      run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        ...request,
        ...extra,
      });
    expect(await edit()).toContain("confirm_group");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("");
    expect(await edit({ confirm_group: true })).toContain("unconfirmed");
    const guarded = command.mock.calls[0]![0];
    expect(guarded).toContain("find where .id=*A and disabled=yes");
    expect(guarded).toContain(
      legacy
        ? 'private-pre-shared-key="" and private-key="" and management-protection-key=""'
        : "!passphrase",
    );
    expect(guarded).toContain("set numbers=$hits");
    expect(command).toHaveBeenCalledTimes(1);
    command.mockResolvedValueOnce("edited").mockResolvedValueOnce("0");
    expect(await edit({ confirm_group: true })).toContain("unconfirmed");
    command.mockResolvedValueOnce("edited").mockResolvedValueOnce("1");
    expect(await edit({ confirm_group: true })).toContain("scope verified");
    expect(command.mock.calls.at(-1)![0]).toContain(
      legacy ? "mac-address=00:00:00:00:00:00" : "!mac-address",
    );
  },
);
test("rejects a masked client edit with missing or inconsistent MAC before writing", async () => {
  const menu = "/interface/wifi/access-list";
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      confirm_group: true,
      properties: { "mac-address-mask": "FF:FF:FF:00:00:00", ...properties },
    });
  expect(await edit({})).toContain("Supply a MAC");
  expect(await edit({ "mac-address": "02:00:00:00:00:01" })).toContain("outside the mask");
  expect(await edit({ "mac-address": "02:00:00:00:00:00", disabled: false })).toContain("disabled");
  expect(command).not.toHaveBeenCalled();
});
test.each(["/interface/wireless/access-list", "/caps-man/access-list"])(
  "%s checks the whole schedule on edits and reset previews",
  async (menu) => {
    const id = "*A";
    for (const time of [
      "8h-18h",
      "8h,mon",
      "08:70-18:00,mon",
      "1.5s-1d,mon",
      "8h-25h,mon",
      "8h-12h,m",
    ]) {
      const properties = {
        time,
        disabled: true,
        "mac-address": clientMac,
        ...(menu.startsWith("/caps") ? { action: "reject" } : { authentication: false }),
      };
      expect(
        await run("edit_routeros_item", { menu, id, properties, confirm_target: `${menu} ${id}` }),
      ).toMatch(/^Error:.*time/);
      expect(await run(resetTool, { menu, id, properties })).toMatch(/^Error:.*time/);
      if (menu.startsWith("/caps"))
        expect(await run("add_routeros_item", { menu, properties, confirm_menu: menu })).toMatch(
          /^Error:.*time/,
        );
    }
    expect(command).not.toHaveBeenCalled();
  },
);
test("client reset rejects broad keys, wrong decisions and rounded legacy limits", async () => {
  const base = { disabled: true, "mac-address": clientMac };
  const wifi = "/interface/wifi/access-list",
    legacy = "/interface/wireless/access-list";
  for (const [menu, properties, credentials] of [
    [
      wifi,
      { ...base, action: "accept", "mac-address-mask": "FF:FF:FF:00:00:00" },
      { wifi_passphrase: "private-test-key" },
    ],
    [wifi, { disabled: true, action: "accept" }, { wifi_passphrase: "private-test-key" }],
    [wifi, { ...base, action: "reject" }, { wifi_passphrase: "private-test-key" }],
    [
      wifi,
      { ...base, action: "accept", "multi-passphrase-group": "lab" },
      { wifi_passphrase: "private-test-key" },
    ],
    [wifi, { ...base, action: "accept" }, { management_protection_key: "secret" }],
    [legacy, { ...base, authentication: true, "private-key": "unsafe" }, {}],
    [legacy, { ...base, authentication: true, "private-algo": "aes-ccm" }, {}],
    [legacy, { ...base, authentication: true, "ap-tx-limit": 17 }, {}],
    [legacy, { ...base, authentication: false }, { management_protection_key: "private-test-key" }],
    ["/interface/wireless/connect-list", { disabled: true, interface: "wlan1" }, {}],
    ["/interface/wifi/security/multi-passphrase", { disabled: true, group: "clients" }, {}],
  ] as const)
    expect(await run(resetTool, { menu, id: "*A", properties, ...credentials })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("WiFi list readback compares normalized clocks, ordered day flags and the none VLAN sentinel", async () => {
  const menu = "/interface/wifi/access-list",
    id = "*A";
  const base = { disabled: true, "mac-address": clientMac, action: "reject" };
  const row = { ".id": id, ...base };
  profileRead(menu, row, {
    ...row,
    days: ["mon", "tue"],
    "vlan-id": 0,
    time: "8h-18h",
    "allow-signal-out-of-range": "1m",
  });
  const req = {
    menu,
    id,
    properties: {
      ...base,
      days: "tue,mon",
      "vlan-id": "none",
      time: "08:00:00-18:00:00",
      "allow-signal-out-of-range": "60s",
    },
  };
  const plan = JSON.parse(z.string().parse(await run(resetTool, req)));
  expect(await run(resetTool, { ...req, confirm_target: plan.confirm_target })).toContain(
    "verified",
  );
});

test("CMR checks the two distinct disabled SAE values and the ordered label expression", async () => {
  const menu = "/cmr/wifi",
    id = "*A";
  const base = { ssid: "Office", disabled: true };
  const row = { ".id": id, ...base, labels: ["edge", "-lab"] };
  const req = {
    menu,
    id,
    properties: {
      ...base,
      labels: "edge,-lab",
      "security.sae-anti-clogging-threshold": "disabled",
      "security.sae-max-failure-rate": "disabled",
    },
  };
  const saved = {
    ...row,
    "security.sae-anti-clogging-threshold": 4294967295,
    "security.sae-max-failure-rate": 0,
  };
  profileRead(menu, row, saved);
  const plan = JSON.parse(z.string().parse(await run(resetTool, req)));
  expect(plan.command).toContain('and labels="edge,-lab"');
  const confirmed = { ...req, confirm_target: plan.confirm_target };
  expect(await run(resetTool, confirmed)).toContain("verified");
  profileRead(menu, row, { ...saved, "security.sae-max-failure-rate": 4294967295 });
  expect(await run(resetTool, confirmed)).toContain("unconfirmed");
});

test.each([
  [
    "channel",
    {
      frequency: "5180.125,5220",
      "secondary-frequency": "0,5500",
      "reselect-interval": "60m..120m",
    },
    {
      frequency: [5180125, 5220000],
      "secondary-frequency": ["disabled", "5500"],
      "reselect-interval": "1h..2h",
    },
  ],
  [
    "datapath",
    { "bridge-horizon": "none", "vlan-id": 4095 },
    { "bridge-horizon": 0, "vlan-id": 4095 },
  ],
  [
    "rates",
    { basic: "6Mbps,1Mbps", "ht-basic-mcs": "mcs-23,mcs-0", "vht-supported-mcs": "mcs0-9,none" },
    {
      basic: ["1Mbps", "6Mbps"],
      "ht-basic-mcs": ["mcs-0", "mcs-23"],
      "vht-supported-mcs": ["mcs0-9", "none"],
    },
  ],
] as const)(
  "CAPsMAN %s rechecks both profile consumers and compares the stored values",
  async (key, changes, saved) => {
    const menu = `/caps-man/${key}`,
      id = "*A",
      name = 'Lab "test"';
    const row = { ".id": id, name };
    const request = { menu, id, properties: { name, ...changes } };
    profileRead(menu, row, { ...row, ...saved });
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    for (const path of ["configuration", "interface"])
      expect(plan.command).toContain(`/caps-man ${path} find where ${key}="Lab \\"test\\""`);
    expect(await run(resetTool, { ...request, confirm_target: plan.confirm_target })).toContain(
      "verified",
    );
    profileRead(menu, row);
    expect(await run(resetTool, { ...request, confirm_target: plan.confirm_target })).toContain(
      "unconfirmed",
    );
    profileRead(menu, { ...row, name: "other" });
    expect(await run(resetTool, request)).toContain("Remove references");
    expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
  },
);

test.each([
  ["manager/interface", { interface: "ether1", forbid: true }, { dynamic: false }],
  ["provisioning", { "radio-mac": "02:00:00:11:22:33", action: "none" }, {}],
] as const)(
  "CAPsMAN %s checks identity and disabled state before reset",
  async (key, fields, flags) => {
    const menu = `/caps-man/${key}`,
      id = "*A",
      properties = { ...fields, disabled: true };
    const req = { menu, id, properties };
    const row = { ".id": id, ...flags, ...properties };
    profileRead(menu, row);
    const plan = JSON.parse(z.string().parse(await run(resetTool, req)));
    expect(plan.command).toContain("and disabled=yes");
    if (key === "manager/interface") expect(plan.command).toContain("and !default and !dynamic");
    expect(await run(resetTool, { ...req, confirm_target: plan.confirm_target })).toContain(
      "verified",
    );
    profileRead(menu, { ...row, disabled: false });
    expect(await run(resetTool, req)).toMatch(/^Error:/);
    expect(await run(resetTool, { ...req, properties: fields })).toContain("disabled=true");
    expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
  },
);

test.each([
  ["aaa", "interim-update", "500ms"],
  ["aaa", "mac-caching", "1.5s"],
  ["channel", "frequency", "5180.1234"],
  ["channel", "secondary-frequency", "disabled,4294967.296"],
  ["channel", "reselect-interval", "1m..301d"],
  ["channel", "reselect-interval", "1500ms"],
  ["configuration", "channel.tx-power", 41],
  ["configuration", "datapath.mtu", 31],
  ["interface", "rates.basic", "3Mbps"],
  ["actual-interface-configuration", "channel.frequency", "-1"],
  ["datapath", "bridge-cost", 200000001],
  ["datapath", "vlan-id", 0],
  ["rates", "ht-supported-mcs", "mcs-24"],
  ["rates", "vht-basic-mcs", "mcs0-10"],
  ["provisioning", "hw-supported-modes", "ax"],
] as const)("CAPsMAN rejects %s %s=%s before device I/O", async (key, field, value) => {
  const menu = `/caps-man/${key}`,
    properties = { [field]: value };
  const args = key === "aaa" ? { menu, properties } : { menu, properties, id: "*A" };
  expect(await run(resetTool, args)).toContain(`Error: ${field}`);
  expect(
    await (key === "aaa"
      ? run("configure_routeros_settings", { ...args, confirm_menu: menu })
      : run("edit_routeros_item", { ...args, confirm_target: `${menu} *A` })),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});

test("CAPsMAN AAA compares both timers after reset including disabled", async () => {
  const menu = "/caps-man/aaa";
  const properties = {
    "interim-update": "disabled",
    "mac-caching": "2w",
    "called-format": "mac:ssid",
    "mac-format": "XX:XX:XX:XX:XX:XX",
    "mac-mode": "as-username",
  };
  const inspect = ["self reset cmd", ...Object.keys(properties).map((k) => `child ${k} arg`)].join(
    "\n",
  );
  const read = () =>
    command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(JSON.stringify(properties));
  read();
  const plan = JSON.parse(z.string().parse(await run(resetTool, { menu, properties })));
  for (const [timer, result] of [
    ["14d", "verified"],
    ["disabled", "unconfirmed"],
  ]) {
    read()
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify({ ...properties, "mac-caching": timer }));
    expect(
      await run(resetTool, { menu, properties, confirm_target: plan.confirm_target }),
    ).toContain(result);
  }
});

test.each(Object.keys(wifiResetFields))(
  "%s reset previews each WiFi override without writing",
  async (menu) => {
    const spec = wifiResetFields[menu]!;
    const key = menu.endsWith("/radio")
      ? "labels"
      : menu.endsWith("/network") || menu === "/cmr/wifi"
        ? "ssid"
        : "name";
    const shared = menu === "/caps-man/configuration" || menu === "/caps-man/security";
    const base = { [key]: "Lab", ...(shared ? {} : { disabled: true }) };
    const row = { ".id": "*A", ...base, managed: false, running: false };
    const examples: Record<string, string | number> = {
      "radio-mac": "02:00:00:00:AA:01",
      "mac-address": "02:00:00:00:AA:02",
      "interworking.hessid": "02:00:00:00:AA:03",
      "interworking.authentication-types": "terms-and-conditions:https://example.org",
      "configuration.country": "Germany",
      country: "Germany",
      "channel.frequency": "5180",
      "configuration.beacon-interval": "125ms",
      "rates.basic": "1Mbps",
      "rates.supported": "1Mbps",
      "rates.ht-basic-mcs": "mcs-1",
      "rates.ht-supported-mcs": "mcs-1",
      "rates.vht-basic-mcs": "mcs0-7",
      "rates.vht-supported-mcs": "mcs0-7",
      "datapath.mtu": 1400,
      "datapath.l2mtu": 1600,
      "channel.band": "5ghz-ax",
      "channel.width": "20mhz",
      "configuration.mode": "ap",
      "security.authentication-types": "wpa2-psk",
      "security.encryption": "ccmp",
      "security.dh-groups": "19",
      "security.eap-methods": "peap",
      "steering.transition-threshold": -60,
      mtu: 1400,
      l2mtu: 1500,
      "aaa.mac-caching": "1m",
      "aaa.interim-update": "1m",
      "beacon-interval": "125ms",
    };
    if (menu === "/interface/wifi") {
      const create = moduleCatalog
        .flatMap((m) => m.tools)
        .find((t) => t.name === "create_wireless_interface")!;
      const fields = z.toJSONSchema(z.object(create.inputSchema!)).properties!;
      const aliases = dedicatedEditFields[menu]!.aliases;
      for (const k of spec.values!.split(" ")) {
        const schema = fields[aliases?.[k] ?? k.replaceAll(/[.-]/g, "_")] as {
          type?: string;
          enum?: string[];
          anyOf?: { type?: string }[];
        };
        if (schema?.enum) examples[k] ??= schema.enum[0]!;
        if (schema?.type === "integer" || schema?.anyOf?.some((v) => v.type === "integer"))
          examples[k] ??= 1;
      }
    }
    for (const k of `${spec.values} ${spec.switches}`.split(" ")) {
      const value =
        k === key
          ? "Lab"
          : k === "disabled"
            ? true
            : spec.switches!.split(" ").includes(k)
              ? false
              : (configChoices[menu]?.[k]?.[0] ?? examples[k] ?? "1");
      profileRead(
        menu,
        menu === "/cmr/wifi" && k === "labels" ? { ...row, labels: [String(value)] } : row,
      );
      const result = await run(resetTool, { menu, id: "*A", properties: { ...base, [k]: value } });
      expect(result, `${menu} ${k}`).not.toContain("Error:");
      const plan = JSON.parse(z.string().parse(result));
      expect(plan.command).toContain(
        shared ? "find where .id=*A and name=" : "find where .id=*A and disabled=yes",
      );
      if (key !== "name" && menu !== "/cmr/wifi") expect(plan.command).toContain("and managed=no");
      expect(plan.command.replaceAll('"', "")).toContain(
        ` ${k}=${value === true ? "yes" : value === false ? "no" : String(value)} `,
      );
      expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
    }
    for (const field of Object.keys(resetCredentials[menu] ?? {})) {
      const input = resetCredentials[menu]![field]!;
      const prefix = menu.endsWith("/security") ? "" : "security.";
      const properties =
        input === "wifi_passphrase"
          ? { ...base, [`${prefix}authentication-types`]: "wpa2-psk" }
          : {
              ...base,
              [`${prefix}authentication-types`]: "wpa2-eap",
              [`${prefix}eap-username`]: "lab",
              [`${prefix}eap-methods`]: "peap",
              [`${prefix}eap-certificate-mode`]: "verify-certificate",
            };
      const args = { menu, id: "*A", properties, [input]: "private-test-key" };
      profileRead(menu, row);
      const plan = JSON.parse(z.string().parse(await run(resetTool, args)));
      expect(plan.command.replaceAll('"', "")).toContain(` ${field}=<${input}>`);
      expect(JSON.stringify(plan)).not.toContain("private-test-key");
      expect(command.mock.calls.some(([cmd]) => cmd.includes("private-test-key"))).toBe(false);
      expect(
        await run(resetTool, {
          ...args,
          [input]: "another-test-key",
          confirm_target: plan.confirm_target,
        }),
      ).toContain("changed");
      expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
      expect(await run(resetTool, { ...args, confirm_target: plan.confirm_target })).toContain(
        "unconfirmed",
      );
      expect(command.mock.calls.some(([cmd]) => cmd.includes(`${field}=private-test-key`))).toBe(
        true,
      );
    }
  },
);

test("a WiFi reset preview cannot authorize a write after approval key rotation", async () => {
  const menu = "/interface/wifi/security";
  const input = {
    menu,
    id: "*A",
    wifi_passphrase: "private-test-key",
    properties: { name: "Lab", disabled: true, "authentication-types": "wpa2-psk" },
  };
  profileRead(menu, { ".id": "*A", name: "Lab", disabled: true });
  const preview = async () =>
    JSON.parse(z.string().parse(await run(resetTool, input))).confirm_target;
  const token = await preview();
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  expect(await preview()).toBe(token);
  closeApprovals();
  expect(await run(resetTool, { ...input, confirm_target: token })).toContain("changed");
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
  expect(await preview()).not.toBe(token);
});

test("WiFi network reset guards identity, saved secrets and precise beacon interval", async () => {
  const menu = "/interface/wifi/network";
  const properties = {
    ssid: "Lab",
    disabled: true,
    "beacon-interval": "125ms",
    "hide-ssid": false,
    "security.authentication-types": "wpa3-psk,wpa2-psk",
  };
  const input = { menu, id: "*A", properties };
  const row = { ".id": "*A", ssid: "Lab", disabled: true, managed: false };
  for (const bad of [
    { disabled: false },
    { managed: true },
    { ssid: "Lab2" },
    { ".id": "*B" },
    { "security.passphrase": "a".repeat(128) },
  ]) {
    profileRead(menu, { ...row, ...bad });
    expect(await run(resetTool, input)).toContain("Verify the disabled");
  }
  for (const extra of [
    { disabled: false },
    { ssid: "" },
    { "security.passphrase": "private-test-key" },
    { "beacon-interval": "125.1ms" },
  ]) {
    command.mockReset();
    expect(await run(resetTool, { ...input, properties: { ...properties, ...extra } })).toContain(
      "Error:",
    );
    expect(command).not.toHaveBeenCalled();
  }
  const saved = {
    ...row,
    ...properties,
    "security.authentication-types": ["wpa2-psk", "wpa3-psk"],
    "beacon-interval": "00:00:00.125",
  };
  profileRead(menu, row, saved);
  const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
  expect(plan.command).toContain("and !security.passphrase and !security.eap-password");
  const apply = { ...input, confirm_target: plan.confirm_target };
  expect(await run(resetTool, apply)).toContain("verified");
  profileRead(menu, row, { ...saved, "beacon-interval": "00:00:00.126" });
  expect(await run(resetTool, apply)).toContain("unconfirmed");
  profileRead(menu, { ...row, comment: "edited" });
  expect(await run(resetTool, apply)).toContain("changed");
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
});

const firewallRow = {
  ".id": "*A",
  chain: "lab",
  action: "log",
  disabled: true,
  dynamic: false,
  invalid: false,
};
function firewallRead(menu: string, row: object = firewallRow) {
  const spec = firewallResetFields[menu]!;
  const fields = `numbers ${spec.values} ${spec.switches}`.split(" ");
  const inspect = ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
  command.mockReset().mockImplementation(async (cmd) => {
    if (cmd.includes("/console inspect")) return inspect;
    if (cmd.startsWith(":put [:len [/interface")) return "1";
    if (cmd.startsWith(":if")) return "";
    return JSON.stringify([row]);
  });
}

test.each(Object.keys(firewallResetFields))(
  "%s reset previews every rule field and keeps both static and disabled guards",
  async (menu) => {
    const spec = firewallResetFields[menu]!;
    const keys = `${spec.values} ${spec.switches}`.split(" ");
    expect(new Set(keys)).toEqual(
      new Set([...dedicatedEditFields[menu]!.values!.split(" "), "disabled"]),
    );
    const actions: Record<string, string> = {
      "jump-target": "jump",
      "same-not-by-dst": "same",
      "randomise-ports": "endpoint-independent-nat",
      "reject-with": "reject",
    };
    const examples: Record<string, string | number> = {
      dscp: 12,
      "ingress-priority": 5,
      "new-priority": 1,
      "new-dscp": 8,
      "packet-type": "host",
      "vlan-id": 12,
      "vlan-priority": 1,
      "socks5-port": 1080,
      "src-prefix": "2001:db8::/64",
      "dst-prefix": "2001:db8:1::/64",
      "reject-with": "icmp-admin-prohibited",
    };
    for (const key of keys) {
      const value =
        key === "disabled"
          ? true
          : key === "action"
            ? "log"
            : spec.switches!.split(" ").includes(key)
              ? false
              : (examples[key] ?? "1");
      const properties = {
        chain: "lab",
        action: actions[key] ?? "log",
        ...(key === "randomise-ports" ? { protocol: "udp" } : {}),
        disabled: true,
        [key]: value,
      };
      firewallRead(menu);
      const result = await run(resetTool, { menu, id: "*A", properties });
      expect(result, `${menu} ${key}`).not.toContain("Error:");
      const plan = JSON.parse(z.string().parse(result));
      expect(plan.command).toContain("find where .id=*A and disabled=yes and !dynamic");
      expect(plan.command).toContain(" reset numbers=*A ");
      expect(plan.command.replaceAll('"', "")).toContain(
        ` ${key}=${value === true ? "yes" : value === false ? "no" : String(value)} `,
      );
      expect(command.mock.calls.some(([cmd]) => cmd.startsWith(":if"))).toBe(false);
    }
  },
);

test("firewall reset rejects unsupported selectors, actions and unsafe targets before writing", async () => {
  const menu = "/ip/firewall/filter";
  const request = { menu, id: "*A", properties: { chain: "lab", action: "log", disabled: true } };
  for (const override of [
    { disabled: false },
    { action: "jump" },
    { action: "unknown" },
    { chain: " " },
    { "address-list-timeout": "1.5s" },
    { dscp: 64 },
    { "copy-from": "*1" },
    { "place-before": "*1" },
    { "jump-target": "x" },
  ])
    expect(
      await run(resetTool, { ...request, properties: { ...request.properties, ...override } }),
    ).toMatch(/^Error:/);
  expect(
    await run(resetTool, {
      ...request,
      menu: "/ipv6/firewall/mangle",
      properties: { ...request.properties, action: "sniff-tzsp" },
    }),
  ).toMatch(/^Error:/);
  expect(
    await run(resetTool, {
      ...request,
      menu: "/interface/bridge/filter",
      properties: { ...request.properties, "dst-port": "80,443" },
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(
    await run(resetTool, {
      ...request,
      properties: { ...request.properties, "in-interface": "!eth" },
    }),
  ).toContain("exact");
  expect(command.mock.calls[0][0]).toContain('name="eth"');
  for (const override of [{ disabled: false }, { dynamic: true }, { ".id": "*B" }]) {
    firewallRead(menu, { ...firewallRow, ...override });
    expect(await run(resetTool, request)).toContain("disabled static");
    expect(command).toHaveBeenCalledTimes(2);
  }
});

test("firewall approval binds omitted matchers and verifies saved fields on the same row", async () => {
  const menu = "/ip/firewall/filter";
  const request = {
    menu,
    id: "*A",
    properties: {
      chain: "lab",
      action: "log",
      disabled: true,
      "src-address": "192.0.2.1/32",
      "connection-state": "new,established",
      fragment: false,
      comment: "",
    },
  };
  firewallRead(menu);
  const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
  const approved = { ...request, confirm_target: plan.confirm_target };
  firewallRead(menu, { ...firewallRow, protocol: "tcp" });
  expect(await run(resetTool, approved)).toContain("state changed");
  expect(command).toHaveBeenCalledTimes(2);
  const before = JSON.stringify([firewallRow]);
  for (const [override, expected] of [
    [{}, "verified"],
    [{ disabled: false }, "unconfirmed"],
    [{ invalid: true }, "unconfirmed"],
    [{ "src-address": "192.0.2.2" }, "unconfirmed"],
    [{ "connection-state": "new" }, "unconfirmed"],
    [{ comment: "kept" }, "unconfirmed"],
  ] as const) {
    firewallRead(menu);
    const read = command.getMockImplementation()!;
    command
      .mockImplementationOnce(read)
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(
        JSON.stringify([
          {
            ...firewallRow,
            fragment: "no",
            "src-address": "192.0.2.1",
            "connection-state": "established,new",
            ...override,
          },
        ]),
      );
    expect(await run(resetTool, approved)).toContain(expected);
    expect(command.mock.calls[2][0]).toBe(plan.command);
  }
  firewallRead(menu);
  command
    .mockImplementationOnce(command.getMockImplementation()!)
    .mockResolvedValueOnce(before)
    .mockResolvedValueOnce("skipped");
  expect(await run(resetTool, approved)).toContain("skipped");
  expect(command).toHaveBeenCalledTimes(3);
});
test("singleton resets verify every supported override and detect silent rejection", async () => {
  const values: Record<string, string> = {
    vrf: "main",
    "max-block-size": "0x400",
    "auto-media-interface": "none",
    "auto-smb-user": "guest",
    "default-mount-point-template": "[slot]",
    "cache-directory": "flash/cache",
    "minimum-categories": "3",
    "minimum-password-length": "12",
    "interim-update": "0s",
    "ddos-cookie-threshold": "20",
    thumbnails: "cover.jpg",
    "store-every": "hour",
    "page-refresh": "60",
  };
  for (const [menu, spec] of Object.entries(verifiedResetSettings)) {
    const switches = spec.switches?.split(" ") ?? [];
    const keys = [...switches, ...(spec.values?.split(" ") ?? [])];
    const properties = Object.fromEntries(
      keys.map((k) => [k, switches.includes(k) ? false : values[k]]),
    );
    const inspect = ["self reset cmd", ...keys.map((k) => `child ${k} arg`)].join("\n");
    const expected = keys.map((k) => [
      k,
      switches.includes(k) ? "no" : k === "max-block-size" ? "1024" : values[k],
    ]);
    const state = expected.map(([k, v]) => `${k}: ${v}`).join("\r\n");
    const request = { menu, properties };
    command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(state);
    const plan = JSON.parse((await run(resetTool, request)) as string);
    for (const k of keys)
      expect(plan.command).toContain(
        ` ${k}=${switches.includes(k) ? "no" : k === "default-mount-point-template" ? '"[slot]"' : values[k]}`,
      );
    for (const [response, outcome] of [
      [state, "verified"],
      [state.replace(/: [^\r\n]+/, ": changed"), "unconfirmed"],
    ] as const) {
      command
        .mockClear()
        .mockResolvedValueOnce(inspect)
        .mockResolvedValueOnce(state)
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce(response);
      expect(await run(resetTool, { ...request, confirm_target: plan.confirm_target })).toContain(
        outcome,
      );
      expect(command.mock.calls[2][0]).toBe(plan.command);
    }
  }
});
test.each([
  ["/ip/service/webserver", { "rest-plain": "no" }, {}, "Specify rest-plain"],
  ["/ip/service/webserver", { "rest-plain": "unavailable" }, {}, "Cannot verify"],
  ["/ip/traffic-flow/ipfix", { bytes: "no" }, {}, "Specify bytes"],
  ["/ip/tftp/settings", { vrf: "isolated" }, {}, "TFTP vrf"],
  ["/disk/settings", { "auto-smb-sharing": "no" }, { "auto-smb-sharing": true }, "auto-smb-user"],
  [
    "/disk/settings",
    { "auto-media-sharing": "no" },
    { "auto-media-sharing": true },
    "auto-media-interface",
  ],
  [
    "/user/settings",
    { "minimum-categories": "3", "minimum-password-length": "12" },
    { "minimum-password-length": 12 },
    "thresholds",
  ],
  [
    "/user/settings",
    { "minimum-categories": "3", "minimum-password-length": "12" },
    { "minimum-password-length": 8, "minimum-categories": 3 },
    "thresholds",
  ],
] as const)(
  "refuses implicit or unsafe changes for %s",
  async (menu, current, properties, message) => {
    const inspect = ["self reset cmd", ...Object.keys(current).map((k) => `child ${k} arg`)].join(
      "\n",
    );
    command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(
      Object.entries(current)
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n"),
    );
    expect(await run(resetTool, { menu, properties })).toContain(message);
    expect(command).toHaveBeenCalledTimes(2);
  },
);
test("rejects incomplete inspection results and unexpected service activation", async () => {
  const request = { menu: "/file/rsync-daemon", properties: {} };
  const inspect = "self reset cmd\nchild enabled arg";
  command.mockResolvedValueOnce(inspect).mockResolvedValueOnce("enabled: no\nunknown: no");
  expect(await run(resetTool, request)).toContain("do not cover");
  command.mockResolvedValueOnce(inspect).mockResolvedValueOnce("enabled: no");
  const plan = JSON.parse((await run(resetTool, request)) as string);
  command
    .mockResolvedValueOnce(inspect)
    .mockResolvedValueOnce("enabled: no")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("enabled: yes");
  expect(await run(resetTool, { ...request, confirm_target: plan.confirm_target })).toContain(
    "unconfirmed",
  );
});
test("reset refuses arbitrary selectors, unsafe menus and invalid overrides", async () => {
  for (const a of [{ menu: "/system" }, { menu: "/ip/firewall" }, { id: "*A,*B" }, { id: "1" }])
    await expect(run(resetTool, { ...poolReset, ...a })).rejects.toThrow();
  for (const a of [
    { id: undefined },
    { menu: "/system/note" },
    { menu: "/ip/firewall/filter" },
    { properties: {} },
    { properties: { numbers: "*B" } },
    { menu: "/ipv6/pool", properties: { "prefix-length": 129 } },
    { menu: "/system/note", id: undefined, properties: { "show-at-login": "yes" } },
  ])
    expect(await run(resetTool, { ...poolReset, ...a })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("reset needs an exact live command, matching arguments and a unique readable row", async () => {
  for (const listing of [
    "",
    inspectReset.replace("self reset", "self reset-configuration"),
    inspectReset.replace("numbers", "number"),
    inspectReset.replace("ranges", "unknown"),
  ]) {
    command.mockResolvedValueOnce(listing);
    expect(await run(resetTool, poolReset)).toMatch(/^Error:/);
  }
  command.mockResolvedValueOnce(inspectReset).mockResolvedValueOnce("0");
  expect(await run(resetTool, poolReset)).toMatch(/^Error:/);
  readPool("failure: no such item");
  expect(await run(resetTool, poolReset)).toMatch(/^Error:/);
  expect(command.mock.calls.some(([s]) => s.startsWith("/ip pool reset"))).toBe(false);
});
test("Address resets refuse missing identities, conflicting masks and empty mappings before writing", async () => {
  const base = { interface: "lab", disabled: true };
  for (const [menu, properties, part] of [
    ["/ip/address", { ...base, address: "192.0.2.9/24", netmask: "255.255.255.128" }, "CIDR"],
    ["/ip/address", { ...base, address: "192.0.2.9/24", network: "198.51.100.0" }, "calculated"],
    ["/ip/address", { ...base, address: "192.0.2.9", netmask: "255.0.255.0" }, "contiguous"],
    [
      "/ipv6/address",
      { ...base, address: "2001:db8::1/64", "auto-link-local": false },
      "link-local",
    ],
    ["/ipv6/address", { ...base, address: "2001:db8::1/96", advertise: true }, "/64"],
    ["/ip/arp", { ...base, address: "192.0.2.15" }, "mac-address"],
    ["/ipv6/neighbor", { ...base, address: "192.0.2.7" }, "family"],
    ["/ip/vrf", { name: "main", interfaces: "all", disabled: true }, "custom VRF"],
    ["/ip/pool", { ranges: "192.0.2.33-192.0.2.11" }, "ascending"],
  ] as const) {
    expect(await run(resetTool, { menu, id: "*A", properties })).toContain(part);
  }
  expect(command).not.toHaveBeenCalled();
});
test("IPv4 reset verifies the saved host prefix even when broadcast isn't readable", async () => {
  const properties = {
    address: "192.0.2.17",
    netmask: "255.255.255.128",
    broadcast: "192.0.2.127",
    interface: "lan",
    disabled: true,
  };
  const input = { menu: "/ip/address", id: "*A", properties };
  let saved = "192.0.2.17/24";
  command.mockImplementation(async (text) => {
    if (text.includes("/console inspect"))
      return [
        "self reset cmd",
        ...["numbers", ...Object.keys(properties)].map((k) => `child ${k} arg`),
      ].join("\n");
    if (text.startsWith(":local ids")) return `found\nv=${saved}\nv=true`;
    if (text.includes("reset numbers")) return "";
    if (text.includes("print detail")) return "*A address=192.0.2.17/24";
    return "1";
  });
  const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
  const apply = { ...input, confirm_target: plan.confirm_target };
  expect(await run(resetTool, apply)).toContain("unconfirmed (address)");
  saved = "192.0.2.17/25";
  expect(await run(resetTool, apply)).toContain("does not expose broadcast");
});
test("IPv6 reset checks the configured suffix independently of a delegated prefix", async () => {
  const properties = {
    interface: "lan",
    address: "::5/64",
    "from-pool": "prefixes",
    "from-pool-policy": "recommended",
    disabled: false,
  };
  const input = { menu: "/ipv6/address", id: "*A", properties };
  let host = "6";
  command.mockImplementation(async (text) => {
    if (text.includes("/console inspect"))
      return [
        "self reset cmd",
        ...["numbers", ...Object.keys(properties)].map((k) => `child ${k} arg`),
      ].join("\n");
    if (text.startsWith(":local ids"))
      return `found\nv=2001:db8:1::${host}/64\nv=prefixes\nv=\nv=false`;
    if (text.includes("reset numbers")) return "";
    if (text.includes("print detail")) return "*A address=::5/64";
    return "1";
  });
  const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
  const apply = { ...input, confirm_target: plan.confirm_target };
  expect(await run(resetTool, apply)).toContain("unconfirmed (address)");
  host = "5";
  expect(await run(resetTool, apply)).toContain("prefix allocation");
});
test("VRF resets pin interface IDs and exclude the built-in VRF", async () => {
  const input = {
    menu: "/ip/vrf",
    id: "*A",
    properties: { name: "lab", interfaces: "ether2,ether1", disabled: true },
  };
  const inspect =
    "self reset cmd\nchild numbers arg\nchild name arg\nchild interfaces arg\nchild disabled arg";
  const members = '{"*1":"ether1","*2":"ether2"}';
  command.mockResolvedValueOnce(members).mockResolvedValueOnce(inspect).mockResolvedValueOnce("0");
  expect(await run(resetTool, input)).toContain("Cannot verify");
  expect(command.mock.lastCall?.[0]).toContain("where .id=*A and !builtin");
  command
    .mockResolvedValueOnce(members)
    .mockResolvedValueOnce(inspect)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A name=lab");
  const plan = JSON.parse(z.string().parse(await run(resetTool, input)));
  expect(plan.command).toContain("interfaces=*2,*1");
});
test("VRF and ARP writes reject abbreviated interface names", async () => {
  const menu = "/ip/arp",
    properties = { interface: "ethe", address: "192.0.2.4", published: true };
  for (const [tool, request] of [
    ["create_ip_vrf", { name: "lab", interfaces: "ethe" }],
    ["update_ip_vrf", { name: "lab", interfaces: "ethe" }],
    ["add_routeros_item", { menu, confirm_menu: menu, properties }],
    ["edit_routeros_item", { menu, id: "*A", confirm_target: "/ip/arp *A", properties }],
  ] as const) {
    command.mockImplementation(async (text) =>
      text.includes("/interface list print as-value") ? '{"*1":"ether1"}' : "0",
    );
    expect(await run(tool, request)).toMatch(/exact|existing/);
  }
  expect(command.mock.calls.some(([s]) => /\b(add|set)\b/.test(s.replaceAll(":set", "")))).toBe(
    false,
  );
});
test("pool reset pins the exact overflow target in the reviewed command", async () => {
  const args = { ...poolReset, properties: { ...poolReset.properties, "next-pool": "Backup" } };
  command.mockResolvedValueOnce("");
  expect(await run(resetTool, args)).toContain("complete name");
  expect(command.mock.calls[0][0]).toBe(":put [/ip pool find where name=Backup]");
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce(`${inspectReset}\nchild next-pool arg`)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A name=old");
  const preview = JSON.parse((await run(resetTool, args)) as string);
  expect(preview.command).toContain("next-pool=*B");
  expect(command.mock.calls.some(([s]) => s.startsWith("/ip pool reset"))).toBe(false);
});
test("reset binds reviewed state, command and device before one write and readback", async () => {
  readPool();
  const plan = JSON.parse((await run(resetTool, poolReset)) as string);
  const args = { ...poolReset, confirm_target: plan.confirm_target };
  expect(plan.command).toBe("/ip pool reset numbers=*A ranges=192.0.2.5-192.0.2.10");
  readPool("*A name=changed");
  expect(await run(resetTool, args)).toMatch(/^Error:/);
  readPool();
  expect(
    await run(resetTool, { ...args, properties: { ...args.properties, comment: "changed" } }),
  ).toMatch(/^Error:/);
  readPool();
  expect(await run(resetTool, args, { ...ctx, device: "other" })).toMatch(/^Error:/);
  readPool()
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A name=pool0")
    .mockResolvedValueOnce("found\nv=192.0.2.5-192.0.2.10");
  expect(await run(resetTool, args)).toContain("Reset accepted");
  expect(command.mock.lastCall?.[0]).toContain("and !next-pool");
  expect(
    command.mock.calls.filter(([s]) => s.startsWith("/ip pool reset")).map(([s]) => s),
  ).toEqual([plan.command]);
});
test("serial port and console resets cannot silently discard their names or attachments", async () => {
  const preview = (menu: string, properties: Record<string, unknown>) =>
    run(resetTool, { menu, id: "*A", properties });
  expect(await preview("/port", {})).toContain("name");
  expect(await preview("/port", { name: "" })).toContain("name");
  expect(await preview("/port", { name: "serial1", "baud-rate": "fast" })).toContain("115200");
  expect(await preview("/system/console", { port: "serial1", channel: 0 })).toContain("disabled");
  expect(await preview("/system/logging", { disabled: true })).toContain("topics");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1");
  expect(
    await preview("/system/console", { port: "serial1", channel: 1, disabled: true }),
  ).toContain("unavailable");
  expect(command).toHaveBeenCalledOnce();
});
test("console partial edits validate the effective channel and exclude the same legacy ID", async () => {
  const menu = "/system/console",
    id = "*a",
    input = { menu, id, confirm_target: "/system/console *a", properties: { port: "serial1" } };
  command.mockResolvedValueOnce("found\nv=serial2\nv=1").mockResolvedValueOnce("1");
  expect(await run("edit_routeros_item", input)).toContain("unavailable");
  command
    .mockResolvedValueOnce("found\nv=serial2\nv=0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=serial1");
  expect(await run("edit_routeros_item", input)).toContain("verified");
  expect(command.mock.calls[4]?.[0]).toContain('port=serial1 and channel=0 and .id!="*A"');
});
test("IRQ reset binds the interrupt and driver, ignores counters and verifies the auto sentinel", async () => {
  const menu = "/system/resource/irq",
    input = { menu, id: "*1", properties: {} };
  const read = (driver: string) =>
    command
      .mockResolvedValueOnce("self reset cmd\nchild numbers arg\nchild cpu arg")
      .mockResolvedValueOnce(`found\nv=1\nv=${driver}\nv=1`);
  read("i8042");
  const plan = JSON.parse((await run(resetTool, input)) as string);
  expect(plan.command).toContain("and !read-only");
  expect(command.mock.calls[1]?.[0]).not.toContain("active-cpu");
  const confirmed = { ...input, confirm_target: plan.confirm_target };
  read("other");
  expect(await run(resetTool, confirmed)).toContain("Preview again");
  for (const [cpu, result] of [
    ["1", "unconfirmed"],
    ["4294967295", "verified"],
  ]) {
    read("i8042").mockResolvedValueOnce("").mockResolvedValueOnce(`found\nv=1\nv=i8042\nv=${cpu}`);
    expect(await run(resetTool, confirmed)).toContain(result);
  }
});
test("IRQ edits refuse missing and out-of-range CPU indexes and reject read-only rows", async () => {
  const edit = (cpu: number) =>
    run("edit_routeros_item", {
      menu: "/system/resource/irq",
      id: "*1",
      confirm_target: "/system/resource/irq *1",
      properties: { cpu },
    });
  command
    .mockResolvedValueOnce("2")
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("0");
  expect(await edit(2)).toContain("zero-based");
  expect(await edit(0)).toContain("zero-based");
  expect(await edit(1)).toContain("accessible");
  expect(command.mock.calls.at(-1)?.[0]).toContain("and !read-only");
  expect(command.mock.calls.every(([c]) => !c.includes(" set "))).toBe(true);
});
test("logging reset checks both topic filters and comment on the same custom rule", async () => {
  const input = {
    menu: "/system/logging",
    id: "*2",
    properties: { topics: "script,info,!debug", disabled: true, regex: "ok", comment: "lab" },
  };
  const read = () =>
    command
      .mockResolvedValueOnce(
        "self reset cmd\nchild numbers arg\nchild regex arg\nchild topics arg\nchild disabled arg\nchild comment arg",
      )
      .mockResolvedValueOnce("found\nv=info\nv=memory\nv=\nv=\nv=\nv=true");
  read();
  const plan = JSON.parse((await run(resetTool, input)) as string);
  expect(plan.command).toContain("and !default");
  for (const [comment, result] of [
    ["", "unconfirmed"],
    ["lab", "verified"],
  ]) {
    read()
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(
        `found\nv=script;info;!debug\nv=memory\nv=\nv=ok\nv=${comment}\nv=true`,
      );
    expect(await run(resetTool, { ...input, confirm_target: plan.confirm_target })).toContain(
      result,
    );
  }
});
test("note approval binds the complete banner and reset checks both visibility defaults", async () => {
  const menu = "/system/note",
    input = { menu, properties: {} };
  const read = (hash: string) =>
    command
      .mockResolvedValueOnce("self reset cmd\nchild note arg")
      .mockResolvedValueOnce(hash.repeat(128));
  read("a");
  const plan = JSON.parse((await run(resetTool, input)) as string);
  expect(plan.warning).toContain("before authentication");
  expect(command.mock.calls[1]?.[0]).toContain("transform=sha512");
  const request = { ...input, confirm_target: plan.confirm_target };
  read("b");
  expect(await run(resetTool, request)).toContain("Preview again");
  read("a")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("c".repeat(128))
    .mockResolvedValueOnce("false");
  expect(await run(resetTool, request)).toContain("unconfirmed");
  const check = command.mock.calls.at(-1)?.[0];
  expect(check).toContain('($saved->"note")]=""');
  expect(check).toContain('($saved->"show-at-cli-login")]="false"');
  expect(check).toContain('($saved->"show-at-login")]="true"');
});
test("reset can restore singleton defaults, quotes overrides and never retries uncertain writes", async () => {
  const menu = "/system/note",
    state = "a".repeat(128);
  const read = () =>
    command.mockResolvedValueOnce("self reset cmd\nchild note arg").mockResolvedValueOnce(state);
  read();
  const input = { menu, properties: {} };
  const plan = JSON.parse((await run(resetTool, input)) as string);
  expect(plan.command).toBe("/system note reset");
  read();
  const escaped = JSON.parse(
    (await run(resetTool, { menu, properties: { note: "line\n/system reboot" } })) as string,
  );
  expect(escaped.command).not.toContain("\n");
  expect(escaped.command).toContain('note="');
  read().mockResolvedValueOnce("").mockResolvedValueOnce("");
  expect(await run(resetTool, { ...input, confirm_target: plan.confirm_target })).toContain(
    "unconfirmed",
  );
  expect(command.mock.calls.filter(([s]) => s === plan.command)).toHaveLength(1);
});

const resetRoute = {
  ".id": "*A",
  static: true,
  disabled: true,
  "routing-table": "lab",
  "dst-address": "2001:db8::1/128",
  gateway: "2001:db8::2",
  distance: 44,
  "vrf-interface": "ether1",
};
test.each(["/routing/route", "/ipv6/route"])(
  "reset binds the table and prefix, then verifies forwarding via %s",
  async (menu) => {
    const combined = menu === "/routing/route";
    const path = menu.replace("/route", " route");
    const properties = combined
      ? { disabled: true, comment: "" }
      : {
          disabled: true,
          comment: "",
          gateway: "2001:db8::3",
          "check-gateway": "ping",
          "suppress-hw-offload": false,
          distance: 52,
        };
    const req = { menu, id: "*A", properties };
    const fields = ["numbers", ...Object.keys(properties)];
    let state: Record<string, unknown> = { ...resetRoute };
    let reply = "",
      result = "1",
      writes = 0;
    command.mockImplementation(async (text) => {
      if (text.includes("/console inspect"))
        return ["self reset cmd", ...fields.map((k) => `child ${k} arg`)].join("\n");
      if (text.includes("print count-only")) return "1";
      if (text.includes(" get number=*A")) return JSON.stringify(state);
      if (text.includes(" reset numbers=")) {
        writes++;
        return reply;
      }
      if (text.startsWith(":put [:len [")) return result;
      throw new Error("Unexpected route command");
    });
    const plan = JSON.parse(z.string().parse(await run(resetTool, req)));
    expect(plan.command).toContain(
      `${path} find where .id=*A and static=yes and dst-address=2001:db8::1/128 and routing-table=lab and disabled=yes`,
    );
    expect(plan.command).toContain(`${path} reset numbers=*A`);
    const apply = { ...req, confirm_target: plan.confirm_target };
    for (const patch of [
      { static: false },
      { ".id": "*B" },
      { dynamic: true },
      { "dst-address": "" },
    ]) {
      state = { ...resetRoute, ...patch };
      expect(await run(resetTool, apply)).toContain("static reset target");
    }
    state = { ...resetRoute, "vrf-interface": "ether2" };
    expect(await run(resetTool, apply)).toContain("changed");
    expect(writes).toBe(0);
    state = resetRoute;
    reply = "skipped";
    expect(await run(resetTool, apply)).toContain("skipped");
    reply = "";
    expect(await run(resetTool, apply)).toContain("reset verified");
    const read = command.mock.calls.at(-1)![0];
    expect(read).toContain("and !comment");
    expect(read).toContain(combined ? "gateway=2001:db8::2" : "gateway=2001:db8::3");
    if (!combined) {
      expect(read).toContain("check-gateway=ping");
      expect(read).toContain("suppress-hw-offload=no");
    }
    result = "0";
    expect(await run(resetTool, apply)).toContain("unconfirmed");
    if (!combined) {
      state = { ...resetRoute, disabled: false, "dst-address": "2001:db8::1" };
      expect(await run(resetTool, { ...req, properties: { comment: "new" } })).toContain("gateway");
      expect(
        await run(resetTool, { ...req, properties: { ...properties, blackhole: true } }),
      ).toContain("discards");
    }
  },
);

test.each([
  ["/routing/route", "and static=yes"],
  ["/ip/route", "and static=yes"],
  ["/ipv6/route", "and static=yes"],
  ["/routing/table", "and !dynamic"],
  ["/queue/simple", "and !dynamic"],
  ["/ipv6/pool", "and !dynamic"],
])("reset rejects dynamic records before reading %s", async (menu, guard) => {
  command
    .mockResolvedValueOnce(
      "self reset cmd\nchild numbers arg\nchild name arg\nchild target arg\nchild disabled arg",
    )
    .mockResolvedValueOnce("0");
  expect(
    await run(resetTool, {
      menu,
      id: "*0",
      properties:
        menu === "/ipv6/pool"
          ? { name: "pool" }
          : menu === "/queue/simple"
            ? { name: "lab", target: "192.0.2.1", disabled: true }
            : {},
    }),
  ).toContain("static reset target");
  expect(command.mock.calls.map(([c]) => c).slice(1)).toEqual([
    `${`/${menu.slice(1).replaceAll("/", " ")}`} print count-only where .id=*0 ${guard}`,
  ]);
});

test.each([
  ["/ip/route", { distance: 256 }],
  ["/ip/route", { gateway: "  " }],
  ["/ip/route", { gateway: "ether1", blackhole: "yes" }],
  ["/ipv6/route", { "check-gateway": "invalid" }],
  ["/ipv6/route", { "target-scope": -1 }],
  ["/routing/bfd/configuration", { multiplier: 0 }],
  ["/routing/rpki", { port: 65536 }],
  ["/routing/rpki", { address: "cache.example" }],
  ["/routing/rpki", { "refresh-interval": "86401s" }],
  ["/routing/rpki", { "expire-interval": 599 }],
  ["/routing/rpki", { "retry-interval": "500ms" }],
  ["/mpls/ldp/interface", { "hello-interval": "500ms" }],
  ["/mpls/ldp/interface", { "hold-time": "4294967296s" }],
  ["/queue/type", { "cake-mpu": 257 }],
  ["/routing/ospf/instance", { "use-dn": "yes" }],
  ["/routing/isis/interface-template", { ptp: "auto" }],
] as const)("reset validates %s overrides before device access", async (menu, properties) => {
  expect(await run(resetTool, { menu, id: "*2", properties })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});

test.each([
  [
    "/ip/route",
    { blackhole: true, disabled: true, distance: 17 },
    "blackhole disabled=yes distance=17",
  ],
  ["/routing/table", { fib: false, disabled: false }, "!fib disabled=no"],
  ["/routing/ospf/area", { "no-summaries": true, disabled: true }, "no-summaries disabled=yes"],
  [
    "/routing/isis/interface-template",
    { interfaces: "lo", "ptp.hello-3way": false, ptp: true },
    "!ptp.hello-3way ptp interfaces=*1",
  ],
  [
    "/queue/type",
    { kind: "cake", "cake-autorate-ingress": true, name: "lab" },
    "kind=cake cake-autorate-ingress=yes name=lab",
  ],
  [
    "/ipv6/nd",
    { interface: "all", disabled: true, "advertise-dns": "self", "advertise-mac-address": false },
    "interface=all disabled=yes advertise-dns=self advertise-mac-address=no",
  ],
] as const)(
  "reset encodes native flags and boolean values for %s",
  async (menu, properties, expected) => {
    if (menu === "/routing/isis/interface-template") command.mockResolvedValueOnce('{"*1":"lo"}');
    const fields = ["numbers", ...Object.keys(properties)].map((k) => `child ${k} arg`).join("\n");
    command
      .mockResolvedValueOnce(`self reset cmd\n${fields}`)
      .mockResolvedValueOnce(
        menu === "/routing/isis/interface-template"
          ? '[{".id":"*F","instance":"lab","levels":["l1"]}]'
          : "1",
      )
      .mockResolvedValueOnce(
        menu === "/ip/route" ? JSON.stringify({ ...resetRoute, ".id": "*F" }) : "*F name=lab",
      );
    const plan = JSON.parse((await run(resetTool, { menu, id: "*F", properties })) as string);
    expect(plan.command).toContain(`reset numbers=*F ${expected}`);
    expect(command).toHaveBeenCalledTimes(3);
  },
);

test.each([
  ["/interface/bridge", { "dhcp-snooping-vlan-ids": "22-20" }],
  ["/interface/bridge/vlan", { "vlan-ids": "30,40-4095" }],
  ["/cmr/vlan", { "vlan-ids": "30-29" }],
  ["/interface/bridge", { "last-member-interval": "1s", "last-member-query-interval": "2s" }],
  ["/interface/bridge", { pvid: 4095 }],
  ["/interface/bridge/host", { vid: 0 }],
  ["/interface/bridge/mdb", { vid: "4095" }],
  ["/interface/bridge/port", { pvid: 4095 }],
  ["/interface/vlan", { "vlan-id": 0 }],
  ["/interface/vxlan", { vni: 16777216 }],
  ["/interface/vxlan", { "max-fdb-size": "65536" }],
  ["/interface/vxlan", { "loop-protect-send-interval": "0s" }],
  ["/interface/macvlan", { "loop-protect-disable-time": "500ms" }],
  ["/interface/vlan", { "arp-timeout": "1.5s" }],
  ["/interface/bridge", { "max-hops": "5" }],
  ["/interface/bridge", { "mlag-priority": 129 }],
  ["/interface/bridge", { "query-interval": "1001ms" }],
  ["/interface/bridge", { "region-name": "é".repeat(17) }],
  ["/interface/bridge", { "ageing-time": "9s" }],
  ["/interface/bonding", { "lacp-user-key": 1024 }],
  ["/interface/bonding", { "lacp-system-priority": 0 }],
  ["/interface/bonding", { "link-monitoring": "arp", "arp-interval": "0s" }],
  ["/interface/bonding", { "mii-interval": "0s" }],
  ["/interface/bonding", { "up-delay": "500us" }],
  ["/interface/bonding", { "arp-ip-targets": "192.0.2.1,::1" }],
  ["/interface/vrrp", { version: 3, interval: "41s" }],
  ["/interface/vpls", { "arp-timeout": "1500ms" }],
  ["/interface/vpls", { "vpls-id": "65000:1:2" }],
  ["/interface/vpls", { "bridge-cost": "200000001" }],
  ["/interface/vpls", { mtu: 1501, "pw-l2mtu": "1500" }],
  ["/interface/vpls", { "cisco-static-id": 4294967296 }],
  ["/routing/bgp/vpls", { "site-id": "65536" }],
  ["/routing/bfd/configuration", { "min-rx": "1.5us" }],
  ["/routing/bfd/configuration", { "min-tx": "4294967296us" }],
  ["/routing/bfd/configuration", { addresses: "2001:db8::1/64" }],
  ["/routing/igmp-proxy", { "query-interval": "1.9s" }],
  ["/routing/igmp-proxy", { robustness: "8" }],
  ["/routing/igmp-proxy/interface", { "query-response-interval": "1h1s" }],
  ["/routing/igmp-proxy/interface", { "last-member-query-interval": "999ms" }],
  ["/routing/igmp-proxy/interface", { "alternative-subnets": "192.0.2.1/24" }],
  ["/routing/igmp-proxy/interface", { threshold: "256" }],
  ["/routing/bgp/vpls", { "bridge-horizon": -1 }],
  ["/routing/bgp/vpls", { "bridge-pvid": 4095 }],
  ["/routing/bgp/vpls", { "pw-l2mtu": 31 }],
  ["/routing/bgp/vpls", { "local-pref": "4294967296" }],
  ["/ip/dns", { "max-udp-packet-size": 63 }],
  ["/ip/dns", { "max-udp-packet-size": "65508" }],
  ["/ip/dns", { "cache-size": 63 }],
  ["/ip/dns", { "doh-max-concurrent-queries": "0" }],
  ["/ip/dns", { "doh-max-server-connections": 0 }],
  ["/ip/dns", { "max-concurrent-tcp-sessions": 4294967296 }],
  ["/routing/rule", { realm: "4294967296" }],
  ["/routing/rule", { "min-prefix": -1 }],
  ["/routing/ospf/instance", { "domain-tag": 4294967296 }],
  ["/port", { "latency-timer": 256 }],
] as const)("reset validates %s before inspecting live properties", async (menu, properties) => {
  const args = resetSettingsFields[menu] ? { menu } : { menu, id: "*2" };
  expect(await run(resetTool, { ...args, properties })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("PIM-SM rejects incompatible scopes and malformed candidate addresses before connecting", async () => {
  const menu = "/routing/pimsm/bsr/candidate";
  const add = (properties: Record<string, unknown>) =>
    run("add_routeros_item", { menu, confirm_menu: menu, properties });
  const entry = { instance: "pim", address: "192.0.2.1%ether2" };
  for (const patch of [
    { address: "192.0.2.1" },
    { address: "bad%ether2" },
    { address: "192.0.2.1%" },
    { priority: 256 },
    { "hash-mask-length": 32 },
    { scope6: 15 },
    { scope4: "239.0.0.0/8", scope6: 4 },
  ])
    expect(await add({ ...entry, ...patch })).toMatch(/^Error:/);
  expect(await add({ instance: "pim" })).toMatch(/^Error:/);
  for (const [properties, unset] of [
    [{ scope4: "239.0.0.0/8" }, ["scope6"]],
    [{}, ["scope4", "scope6"]],
  ] as const)
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*5",
        confirm_target: `${menu} *5`,
        properties,
        unset,
      }),
    ).toContain("separate commands");
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["/routing/pimsm/instance", { "switch-to-spt-interval": "500ms" }],
  ["/routing/pimsm/instance", { afi: "ip", "rp-hash-mask-length": 33 }],
  ["/routing/pimsm/interface-template", { "hello-period": "1.5s" }],
  ["/routing/pimsm/interface-template", { "propagation-delay": "99us" }],
  ["/routing/pimsm/igmp-interface-template", { "query-response-interval": "3601s" }],
  ["/routing/pimsm/igmp-interface-template", { robustness: 8 }],
  ["/routing/pimsm/bsr/rp-candidate", { holdtime: 149 }],
  ["/routing/pimsm/bsr/candidate", { scope4: "239.0.0.0/8", scope6: 5 }],
  ["/routing/pimsm/bsr/candidate", { priority: 256 }],
  ["/routing/pimsm/static-rp", { group: "192.0.2.0/24" }],
] as const)("PIM-SM checks %s fields before reset", async (menu, properties) => {
  expect(await run(resetTool, { menu, id: "*A", properties })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});

test("LDP rejects truncated seconds on creation and edit", async () => {
  const menu = "/mpls/ldp/interface";
  for (const field of ["hello-interval", "hold-time"]) {
    await expect(
      run("add_mpls_ldp_interface", { interface: "ether2", [field.replace("-", "_")]: "1500ms" }),
    ).rejects.toThrow("whole seconds");
    const properties = { [field]: "1500ms" };
    expect(
      await run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties }),
    ).toContain("whole seconds");
  }
  expect(command).not.toHaveBeenCalled();
});
test("VPLS creation needs one tunnel ID and compatible default MTUs", async () => {
  const menu = "/interface/vpls";
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { "vpls-id": "65000:1" },
    }),
  ).toContain("peer");
  for (const patch of [
    {},
    { "vpls-id": "65000:1", "cisco-static-id": 0 },
    { "vpls-id": "65000:1", mtu: 1501 },
    { "cisco-static-id": 0, "pw-l2mtu": "1499" },
  ]) {
    const properties = { peer: "192.0.2.1", ...patch };
    expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toMatch(
      /^Error: .*(vpls-id|pw-l2mtu)/,
    );
  }
  expect(command).not.toHaveBeenCalled();
});
test("VPLS edits compare both supplied sizes and expose the pseudowire limit", async () => {
  for (const menu of ["/interface/vpls", "/routing/bgp/vpls"]) {
    const field = "pw-l2mtu";
    const hint = await run("describe_routeros_fields", { menu, field, operation: "set" });
    expect(hint).toContain("32..65535");
    const properties =
      menu === "/interface/vpls" ? { mtu: "1500", [field]: 1499 } : { [field]: 65536 };
    expect(
      await run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties }),
    ).toContain("pw-l2mtu");
  }
  expect(command).not.toHaveBeenCalled();
});
test.each(["host", "mdb", "port"])("bridge %s rejects reserved VLAN IDs on edit", async (kind) => {
  const menu = `/interface/bridge/${kind}`;
  const field = kind === "port" ? "pvid" : "vid";
  for (const value of [0, "4095", 1.5]) {
    const result = await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { [field]: value },
    });
    expect(result).toContain("1 to 4094");
  }
  expect(command).not.toHaveBeenCalled();
});

test("bridge and virtual interface resets cannot erase attachments or silently enable a row", async () => {
  for (const name of ["bridge/host", "bridge/mdb", "bridge/vlan", "vlan", "macvlan", "veth"]) {
    expect(
      await run(resetTool, { menu: `/interface/${name}`, id: "*A", properties: {} }),
    ).toContain("disabled");
  }
  expect(command).not.toHaveBeenCalled();
});

test("reset checks the interface's current name but permits independent list renames", async () => {
  const listing = "self reset cmd\nchild numbers arg\nchild name arg\nchild disabled arg";
  const props = { id: "*A", properties: { name: "new name" } };
  for (const menu of [
    "/interface/bridge",
    "/interface/vlan",
    "/interface/macvlan",
    "/interface/vxlan",
  ]) {
    command.mockResolvedValueOnce(listing).mockResolvedValueOnce("0");
    expect(
      await run(resetTool, { ...props, menu, properties: { ...props.properties, disabled: true } }),
    ).toContain("Rename the interface separately");
    expect(command.mock.calls.at(-1)?.[0]).toContain('and name="new name"');
  }
  command
    .mockResolvedValueOnce(listing)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A name=old");
  expect(await run(resetTool, { ...props, menu: "/interface/list" })).toContain("confirm_target");
  expect(command.mock.calls.at(-2)?.[0]).not.toContain("and name=");
});
test("reset skips writes for unsupported version-specific bridge fields", async () => {
  command.mockResolvedValueOnce("self reset cmd\nchild numbers arg\nchild dhcp-snooping arg");
  expect(
    await run(resetTool, {
      menu: "/interface/bridge",
      id: "*A",
      properties: { "dhcp-snooping-vlan-ids": "40-44" },
    }),
  ).toContain("Cannot verify reset");
  expect(command).toHaveBeenCalledOnce();
});
test.each([
  ["/ip/dns", "cache-size: 2048KiB", "cache-used: 34KiB", "cache-used: 42KiB"],
  [
    "/mpls/settings",
    "propagate-ttl: yes\ndynamic-label-range: 16-1048575\nallow-fast-path: yes",
    "mpls-fast-path-packets: 42",
    "mpls-fast-path-packets: 50",
  ],
])("changing runtime counters alone does not invalidate a %s reset", async (menu, config, a, b) => {
  const listing = `self reset cmd\nchild ${config.split(":")[0]} arg`;
  const read = (state: string) =>
    command.mockResolvedValueOnce(listing).mockResolvedValueOnce(state);
  const input = { menu, properties: {} };
  read(`${config}\r\n  ${a}`);
  const plan = JSON.parse((await run(resetTool, input)) as string);
  const confirmed = { ...input, confirm_target: plan.confirm_target };
  read(`${config}changed\r\n  ${b}`);
  expect(await run(resetTool, confirmed)).toContain("Preview again");
  read(`${config}\r\n  ${b}`).mockResolvedValueOnce("").mockResolvedValueOnce(config);
  expect(await run(resetTool, confirmed)).toContain("Reset accepted");
});

test("manual DST rejects silent calendar rollover and compares signed offsets in seconds", async () => {
  const menu = "/system/clock/manual";
  const write = (properties: Record<string, unknown>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  for (const props of [
    { "dst-start": "2028-02-31 13:00:00" },
    { "dst-end": "24:00:00" },
    { "time-zone": "+01:90" },
    { "dst-delta": "10800" },
  ] as const)
    expect(await write(props)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=12600\nv=-3600\nv=1970-01-01 05:00:00");
  expect(
    await write({ "time-zone": "+03:30", "dst-delta": "-01:00", "dst-start": "05:00:00" }),
  ).toContain("verified");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("found\nv=3600");
  expect(await write({ "dst-delta": "-01:00" })).toContain("unconfirmed");
});
test("NTP snapshots bind the retained server list and check actual reset defaults", async () => {
  const menu = "/system/ntp/client";
  const input = { menu, properties: {} };
  const read = (host: string) =>
    command
      .mockResolvedValueOnce("self reset cmd\nchild servers arg")
      .mockResolvedValueOnce(`found\nv=false\nv=broadcast\nv=blue\nv=${host}`);
  read("time.example");
  const plan = JSON.parse((await run(resetTool, input)) as string);
  expect(plan.warning).toContain("retains");
  const confirm = { ...input, confirm_target: plan.confirm_target };
  read("other.example");
  expect(await run(resetTool, confirm)).toContain("Preview again");
  for (const [actual, expected] of [
    ["", "unconfirmed"],
    ["time.example", "verified"],
  ]) {
    read("time.example")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`found\nv=false\nv=unicast\nv=main\nv=${actual}`);
    expect(await run(resetTool, confirm)).toContain(expected);
  }
});
test("NTP reset refuses malformed lists, multiple addresses on one source and incomplete VRF names", async () => {
  for (const [menu, properties] of [
    ["/system/ntp/client", { servers: "192.0.2.1,,test.invalid" }],
    ["/system/ntp/client", { servers: "2001:0db8::1 2001:db8::1" }],
    ["/system/ntp/server", { "broadcast-addresses": "192.0.2.255,example.org" }],
    ["/system/ntp/client/servers", { address: "one.invalid two.invalid" }],
  ] as const)
    expect(
      await run(resetTool, { menu, properties, id: menu.endsWith("/servers") ? "*2" : undefined }),
    ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(
    await run(resetTool, { menu: "/system/ntp/server", properties: { vrf: "blu" } }),
  ).toContain("exact VRF");
  expect(command.mock.calls.map(([c]) => c)).toEqual(["/ip vrf print count-only where name=blu"]);
});
test("NTP reset validates the combination of explicit polling intervals and router defaults", async () => {
  for (const properties of [
    { "min-poll": 11 },
    { "max-poll": 5 },
    { "auth-key": "bad" },
    { address: "" },
  ])
    expect(
      await run(resetTool, { menu: "/system/ntp/client/servers", id: "*A", properties }),
    ).toMatch(/^Error:/);
  for (const properties of [{ "auth-key": 0 }, { "local-clock-stratum": 17 }])
    expect(await run(resetTool, { menu: "/system/ntp/server", properties })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("clock reset ignores natural ticks but rejects stale settings and a silently shifted result", async () => {
  const listing = "self reset cmd\nchild time arg";
  const config = "date: 2026-12-29\r\ntime-zone-name: manual";
  const input = { menu: "/system/clock", properties: { time: "11:39:42" } };
  const read = (state: string) =>
    command.mockResolvedValueOnce(listing).mockResolvedValueOnce(state);
  read(`time: 12:00:00\r\n${config}`);
  const plan = JSON.parse((await run(resetTool, input)) as string);
  const confirmed = { ...input, confirm_target: plan.confirm_target };
  read(`time: 12:00:01\r\n${config.replace("manual", "Europe/Riga")}`);
  expect(await run(resetTool, confirmed)).toContain("Preview again");
  read(`time: 12:00:02\r\n${config}`)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(`time: 13:39:42\r\n${config}`);
  expect(await run(resetTool, confirmed)).toContain("did not match");
  expect(command.mock.calls.filter(([s]) => s === plan.command)).toHaveLength(1);
});
test("clock reset validates the calendar date and installed build before the command", async () => {
  for (const properties of [{ date: "2027-02-29" }, { time: "24:00:00" }])
    expect(await run(resetTool, { menu: "/system/clock", properties })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("2026-12-07 12:09:26");
  expect(
    await run(resetTool, { menu: "/system/clock", properties: { date: "2026-01-02" } }),
  ).toContain("precedes");
  expect(command).toHaveBeenCalledOnce();
});

const stationSettings = {
  disabled: true,
  "security.authentication-types": "wpa2-eap",
  "security.eap-username": "fixture",
  "security.eap-methods": "peap",
  "security.eap-certificate-mode": "verify-certificate",
};

test.each([
  [
    "/caps-man/access-list",
    { disabled: true, "mac-address": "02:00:00:00:00:01", action: "accept" },
    "private-passphrase",
  ],
  ["/caps-man/security", { name: "lab", "authentication-types": "wpa2-psk" }, "passphrase"],
  [
    "/caps-man/configuration",
    { name: "lab", "security.authentication-types": "wpa2-psk" },
    "security.passphrase",
  ],
  [
    "/caps-man/interface",
    {
      name: "lab",
      disabled: true,
      "radio-mac": "02:00:00:00:00:01",
      "security.authentication-types": "wpa2-psk",
    },
    "security.passphrase",
  ],
  [
    "/interface/wifi/network",
    { disabled: true, ssid: "lab", "security.authentication-types": "wpa3-psk" },
    "security.passphrase",
  ],
  ["/cmr/wifi", { ...stationSettings, ssid: "lab" }, "security.eap-password"],
  ["/interface/wifi/configuration", { ...stationSettings, name: "lab" }, "security.eap-password"],
] as const)("copy %s with an explicit Wi-Fi credential", async (menu, properties, field) => {
  const input = field === "security.eap-password" ? "wifi_eap_password" : "wifi_passphrase";
  const preview = JSON.parse(z.string().parse(await run("add_routeros_item", { menu })));
  expect(preview.credential_inputs).toContain(input);
  expect(preview.values).not.toContain(field);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  const reply = await run("add_routeros_item", {
    menu,
    confirm_menu: menu,
    properties: { ...properties, "copy-from": "*A" },
    [input]: "test$phrase",
  });
  expect(reply).toContain("verified *F");
  expect(reply).not.toContain("phrase");
  const cmd = command.mock.calls[1]?.[0];
  expect(cmd).toContain(` ${field}="test\\$phrase"`);
  expect(cmd).toContain("copy-from=*A");
  if (menu === "/caps-man/access-list") expect(cmd).toContain("mac-address-mask=FF:FF:FF:FF:FF:FF");
});

test.each([
  [
    "/caps-man/access-list",
    { disabled: true, "mac-address": "02:00:00:00:00:01", action: "reject" },
  ],
  [
    "/caps-man/access-list",
    {
      disabled: true,
      "mac-address": "02:00:00:00:00:01",
      "mac-address-mask": "00:00:00:00:00:00",
      action: "accept",
    },
  ],
  ["/caps-man/security", { name: "lab", "authentication-types": "wpa-psk" }],
  [
    "/interface/wifi/network",
    { disabled: false, ssid: "lab", "security.authentication-types": "wpa3-psk" },
  ],
  ["/interface/wifi/configuration", { ...stationSettings, name: "lab" }],
  ["/disk/btrfs/subvolume", { fs: "x", name: "lab" }],
] as const)("refuse unsafe or unrelated PSK on %s", async (menu, properties) => {
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties,
      wifi_passphrase: "testphrase",
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["security-profiles", "management-protection-key", "management-protection=required"],
  ["security-profiles", "mschapv2-password", "mschapv2-username"],
  [
    "access-list",
    "management-protection-key",
    "authentication=yes and mac-address=02:00:00:00:00:01",
  ],
])("guards legacy %s edits for %s", async (scope, field, guard) => {
  const menu = `/interface/wireless/${scope}`;
  const key = field.replaceAll("-", "_");
  const access = scope === "access-list";
  const properties = access
    ? { disabled: true, authentication: true, "mac-address": "02:00:00:00:00:01" }
    : undefined;
  const edit = (patch = {}) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties,
      [key]: "private fixture",
      ...patch,
    });
  for (const operation of ["add", "set"]) {
    const meta = JSON.parse(
      (await run("describe_routeros_fields", { menu, operation, field })) as string,
    );
    expect(meta.fields).toMatchObject([{ sensitive: true, input_key: key }]);
    expect(bindings(`${menu}/${operation}`, [])[0]?.fields).toContain(field);
  }
  expect(await edit({ properties: { disabled: false } })).toMatch(/^Error:/);
  expect(
    await edit(access ? { mschapv2_password: "wrong" } : { wifi_passphrase: "another-secret" }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit()).toMatch(/^Error:/);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await edit()).toContain("accepted");
  expect(command.mock.calls.at(-3)?.[0]).toContain(guard);
  expect(command.mock.calls.at(-2)?.[0]).toContain(`${field}="private fixture"`);
  const check = command.mock.calls.at(-1)![0];
  expect(check).toContain(`${field}!=""`);
  expect(check).not.toContain("private fixture");
});
test.each([
  ["/interface/wireless/security-profiles", ""],
  ["/caps-man/security", ""],
  ["/caps-man/configuration", "security."],
])("rotate only a WPA2 PSK on %s without rewriting profile settings", async (menu, prefix) => {
  const field =
      menu === "/interface/wireless/security-profiles"
        ? "wpa2-pre-shared-key"
        : `${prefix}passphrase`,
    auth = `${prefix}authentication-types`;
  const input = { menu, id: "*A", confirm_target: `${menu} *A`, wifi_passphrase: "fixture-pass" };
  const edit = (patch = {}) => run("edit_routeros_item", { ...input, ...patch });
  const meta = JSON.parse(
    (await run("describe_routeros_fields", { menu, operation: "set", field })) as string,
  );
  expect(meta.fields).toMatchObject([{ sensitive: true, input_key: "wifi_passphrase" }]);
  for (const bad of [
    { properties: { [auth]: "wpa2-psk" } },
    { properties: { [field]: "secret" } },
    { wifi_passphrase: "short" },
    { secret: "another-value" },
    { wifi_eap_password: "another-value" },
    { unset: [auth] },
  ])
    expect(await edit(bad)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit()).toContain("WPA2-PSK");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockRejectedValueOnce(new Error(input.wifi_passphrase));
  expect(await edit()).toBe("Error: Credential change unconfirmed. Verify state before retrying.");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await edit()).toContain("without reading");
  const [before, write, after] = command.mock.calls.map(([cmd]) => cmd);
  expect(before).toContain(`where .id=*A and ${auth}=wpa2-psk`);
  if (menu === "/interface/wireless/security-profiles")
    expect(before).toContain("mode=dynamic-keys and !default");
  expect(write).toContain(`set numbers=*A ${field}=fixture-pass`);
  expect(write).not.toContain(auth);
  expect(after).toBe(before);
  expect(after).not.toContain(input.wifi_passphrase);
});

test.each([
  ["/interface/wifi/security", "passphrase"],
  ["/interface/wifi/network", "security.passphrase"],
  ["/interface/wifi/configuration", "security.passphrase"],
  ["/cmr/wifi", "security.passphrase"],
  ["/caps-man/actual-interface-configuration", "security.passphrase"],
  ["/caps-man/interface", "security.passphrase"],
  ["/caps-man/access-list", "private-passphrase"],
  ["/interface/wifi/access-list", "passphrase"],
  ["/interface/wireless/access-list", "private-pre-shared-key"],
])("rotate %s credentials only on disabled rows", async (menu, field) => {
  const access = menu.endsWith("/access-list");
  const legacy = menu === "/interface/wireless/access-list";
  const props = access
    ? {
        ...(legacy ? { authentication: true } : { action: "accept" }),
        "mac-address": "02:00:00:00:00:01",
      }
    : {
        [menu.endsWith("/security") ? "authentication-types" : "security.authentication-types"]:
          "wpa2-psk",
      };
  const edit = (patch = {}) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      wifi_passphrase: "testphrase",
      properties: { disabled: true, ...props, ...patch },
    });
  const meta = JSON.parse(
    (await run("describe_routeros_fields", { menu, operation: "set", field })) as string,
  );
  expect(meta.fields).toMatchObject([{ sensitive: true, input_key: "wifi_passphrase" }]);
  expect(bindings(`${menu}/set`, [])[0]?.fields).toContain(field);
  expect(await edit({ disabled: false })).toMatch(/^Error:/);
  expect(await edit({ [field]: "secret" })).toMatch(/^Error:/);
  if (access) {
    expect(await edit({ "mac-address-mask": "FF:FF:FF:FF:00:00" })).toMatch(/^Error:/);
    expect(await edit({ action: "reject" })).toMatch(/^Error:/);
    if (legacy) {
      expect(await edit({ authentication: false })).toMatch(/^Error:/);
      expect(await edit({ "mac-address": "FF:FF:FF:FF:FF:FF" })).toMatch(/^Error:/);
    }
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit()).toContain("Expected a disabled");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await edit()).toContain("without reading");
  const [before, write, after] = command.mock.calls.map(([text]) => text);
  expect(before).toContain(".id=*A and disabled=yes");
  if (legacy) {
    expect(before).toContain("authentication=yes and mac-address=02:00:00:00:00:01");
    expect([before, write, after].join(" ")).not.toMatch(/mac-address-mask|action=/);
  } else if (access) expect(before).toContain("action=accept and mac-address=02:00:00:00:00:01");
  if (menu === "/interface/wifi/access-list") expect(before).toContain("!multi-passphrase-group");
  if (menu === "/caps-man/interface" || menu === "/caps-man/actual-interface-configuration")
    expect(before).toContain("!dynamic");
  expect(write).toContain(`${field}=testphrase`);
  expect(after).toContain(before);
  expect(after).not.toContain("testphrase");
});
test.each([
  "/interface/wifi/security",
  "/interface/wifi/configuration",
  "/interface/wifi/network",
  "/cmr/wifi",
])("use the correct station EAP field names on %s", async (menu) => {
  const plain = menu.endsWith("/security");
  const prefix = plain ? "" : "security.";
  const props = Object.fromEntries(
    Object.entries(stationSettings).map(([k, v]) => [plain ? k.replace("security.", "") : k, v]),
  );
  const edit = (patch = {}) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      wifi_eap_password: "testphrase",
      properties: { ...props, ...patch },
    });
  expect(await edit({ [`${prefix}eap-methods`]: "peap,bogus" })).toMatch(/^Error:/);
  expect(await edit({ [`${prefix}eap-certificate-mode`]: "dont-verify-certificate" })).toMatch(
    /^Error:/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await edit()).toContain("without reading");
  expect(command.mock.calls[1]?.[0]).toContain(` ${prefix}eap-password=testphrase`);
  expect(command.mock.calls[2]?.[0]).not.toContain("testphrase");
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("testphrase"));
  expect(await edit()).toContain("Credential change unconfirmed");
});

test("reject unverified EAP and suppress transport errors containing secrets", async () => {
  const menu = "/interface/wifi/network";
  const input = { menu, confirm_menu: menu, wifi_eap_password: "testphrase" };
  expect(
    await run("add_routeros_item", {
      ...input,
      properties: {
        ...stationSettings,
        "security.eap-certificate-mode": "dont-verify-certificate",
      },
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockRejectedValueOnce(new Error("testphrase"));
  const error = await run("add_routeros_item", {
    ...input,
    properties: { ...stationSettings, ssid: "lab" },
  });
  expect(error).toMatch(/^Error:/);
  expect(error).not.toContain("testphrase");
});

test("Wi-Fi multi-passphrase copies require an existing source and a replacement secret", async () => {
  const input = {
    confirm_menu: "/interface/wifi/security/multi-passphrase",
    target: { kind: "wifi", group: "lab", copy_from: "*A" },
    secret: "testphrase",
  };
  command.mockResolvedValueOnce("0");
  expect(await run("provision_routeros_credential", input)).toContain("source missing");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await run("provision_routeros_credential", input)).toContain("record *F");
  const cmd = command.mock.calls[2]?.[0];
  for (const part of ["copy-from=*A", "disabled=yes", "passphrase=testphrase", "group=lab"])
    expect(cmd).toContain(part);
});

test.each(["mode", "reset", "wps"])(
  "RouterBOARD %s reset checks physical settings and rechecks the script policy",
  async (button) => {
    const menu = `/system/routerboard/${button}-button`,
      path = `/system routerboard ${button}-button`;
    const inspect = buttonArgs.replace("self set", "self reset"),
      state = "enabled: no\r\nhold-time: 0s..1m\r\non-event: ";
    const properties = { enabled: true, "hold-time": "3..5", "on-event": "dark-mode" };
    const request = { menu, properties, confirm_scripts: true };
    for (const extra of [
      { "hold-time": "3..61" },
      { "hold-time": "5..1" },
      { "on-event": ":put 1" },
      { "on-event": "" },
    ])
      expect(
        await run(resetTool, { ...request, properties: { ...properties, ...extra } }),
      ).toContain("Error:");
    expect(await run(resetTool, { ...request, confirm_scripts: false })).toContain(
      "confirm_scripts",
    );
    expect(command).not.toHaveBeenCalled();
    const allow = () =>
      command
        .mockResolvedValueOnce("*F")
        .mockResolvedValueOnce("read;test")
        .mockResolvedValueOnce(inspect);
    allow().mockResolvedValueOnce("");
    expect(await run(resetTool, request)).toContain("hardware");
    allow().mockResolvedValueOnce(state);
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    expect(plan.command).toBe(`${path} reset enabled=yes hold-time=3..5 on-event=dark-mode`);
    const apply = { ...request, confirm_target: plan.confirm_target };
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("read,policy");
    expect(await run(resetTool, apply)).toContain("policy");
    allow().mockResolvedValueOnce(state.replace("enabled: no", "enabled: yes"));
    expect(await run(resetTool, apply)).toContain("changed");
    expect(command.mock.calls.every(([c]) => !c.startsWith(`${path} reset`))).toBe(true);
    for (const [hold, outcome] of [
      ["3s..5s", "verified"],
      ["3s..6s", "unconfirmed"],
    ] as const) {
      allow()
        .mockResolvedValueOnce(state)
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("true")
        .mockResolvedValueOnce(hold);
      expect(await run(resetTool, apply)).toContain(outcome);
      expect(command.mock.calls.at(-3)?.[0]).toBe(plan.command);
    }
    command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(state);
    const clear = JSON.parse(
      z.string().parse(await run(resetTool, { menu, properties: { enabled: false } })),
    );
    expect(clear.command).toBe(`${path} reset enabled=no on-event="" hold-time=0s..1m`);
  },
);
test("thermal reset binds every current control and verifies saved fan settings and protection", async () => {
  const menu = "/system/health/settings";
  const properties = {
    "fan-min-speed-percent": 12,
    "fan-target-temp": 58,
    "fan-full-speed-temp": 65,
    "fan-control-interval": "00:00:30",
    "fan-mode": "manual",
    "use-fan": "main",
    "use-fan2": "auxiliary",
    "fan-switch": "auto",
    "fan-on-threshold": 45,
    "cpu-overtemp-check": true,
    "cpu-overtemp-threshold": 100,
    "cpu-overtemp-startup-delay": "1m",
  };
  const request = { menu, properties };
  for (const extra of [
    { "cpu-overtemp-check": false },
    { "fan-switch": "off" },
    { "fan-target-temp": 66 },
    { "fan-full-speed-temp": 57 },
    { "fan-min-speed-percent": 101 },
    { "fan-control-interval": "30.1s" },
  ])
    expect(await run(resetTool, { menu, properties: { ...properties, ...extra } })).toContain(
      "Error:",
    );
  expect(command).not.toHaveBeenCalled();
  const inspect = ["self reset cmd", ...Object.keys(properties).map((k) => `child ${k} arg`)].join(
    "\n",
  );
  const state = Object.entries(properties)
    .map(([k, v]) => `${k}: ${v === true ? "yes" : v}`)
    .join("\r\n");
  command.mockResolvedValueOnce(inspect.replace("child use-fan2 arg", ""));
  expect(await run(resetTool, request)).toContain("arguments");
  command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(state);
  expect(await run(resetTool, { menu, properties: { "fan-mode": "auto" } })).toContain(
    "Repeat every",
  );
  command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(`${state}\r\nactive-fan: main`);
  const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
  expect(plan.command).toBe(
    "/system health settings reset fan-min-speed-percent=12 fan-target-temp=58 fan-full-speed-temp=65 fan-control-interval=00:00:30 fan-mode=manual use-fan=main use-fan2=auxiliary fan-switch=auto fan-on-threshold=45 cpu-overtemp-check=yes cpu-overtemp-threshold=100 cpu-overtemp-startup-delay=1m",
  );
  const apply = { ...request, confirm_target: plan.confirm_target };
  command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(state.replace("58", "57"));
  expect(await run(resetTool, apply)).toContain("changed");
  for (const [secondary, outcome] of [
    ["auxiliary", "verified"],
    ["main", "unconfirmed"],
  ] as const) {
    const saved = {
      ...properties,
      "use-fan2": secondary,
      "cpu-overtemp-startup-delay": "00:01:00",
      "fan-control-interval": "30s",
    };
    command
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce(`${state}\r\nactive-fan: auxiliary`)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify(saved));
    expect(await run(resetTool, apply)).toContain(outcome);
    expect(command.mock.calls.at(-2)?.[0]).toBe(plan.command);
  }
});
test("fan-only changes reject absent options and unverified settings", async () => {
  const menu = "/system/health/settings";
  const apply = () =>
    run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { "fan-mode": "manual", "use-fan2": "auxiliary" },
    });
  command.mockResolvedValueOnce("self set cmd\nchild fan-mode arg");
  expect(await apply()).toContain("Cannot verify support for use-fan2");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockResolvedValueOnce("self set cmd\nchild fan-mode arg\nchild use-fan2 arg")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('{"fan-mode":"manual","use-fan2":"main"}');
  expect(await apply()).toContain("unconfirmed");
});
test("thermal controls require the exact set menu and all requested hardware fields", async () => {
  const menu = "/system/health/settings";
  const properties = { "cpu-overtemp-check": true, "fan-on-threshold": 45 };
  for (const fixture of [
    "",
    "self settings dir\nchild cpu-overtemp-check arg\nchild fan-on-threshold arg",
    "self set cmd\nchild cpu-overtemp-check arg",
  ]) {
    command.mockClear().mockResolvedValueOnce(fixture);
    expect(
      await run("configure_routeros_settings", { menu, confirm_menu: menu, properties }),
    ).toContain("No settings changed");
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]?.[0]).toContain("path=system,health,settings,set");
  }
  const info = JSON.parse(
    (await run("describe_routeros_fields", {
      menu,
      operation: "edit",
      field: "cpu-overtemp-check",
    })) as string,
  );
  expect(info.fields[0]).toMatchObject({
    type: "boolean",
    input_hint: expect.stringContaining("true"),
  });
});

test("thermal writes verify normalized durations, temperatures and enabled protection", async () => {
  const menu = "/system/health/settings";
  const properties = {
    "cpu-overtemp-check": true,
    "cpu-overtemp-threshold": 100,
    "cpu-overtemp-startup-delay": "1m",
    "fan-on-threshold": 45,
    "fan-control-interval": "10s",
  };
  const available = ["self set cmd", ...Object.keys(properties).map((k) => `child ${k} arg`)].join(
    "\n",
  );
  const apply = () => run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  const saved = {
    ...properties,
    "cpu-overtemp-startup-delay": "00:01:00",
    "fan-control-interval": "00:00:10",
    "cpu-overtemp-threshold": "100",
  };
  command
    .mockResolvedValueOnce(available)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(JSON.stringify(saved));
  expect(await apply()).toContain("settings verified");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/system health settings set cpu-overtemp-check=yes cpu-overtemp-threshold=100 cpu-overtemp-startup-delay=1m fan-on-threshold=45 fan-control-interval=10s",
  );
  expect(command.mock.calls[2]?.[0]).toContain("/system health settings print as-value");
  for (const mismatch of [
    { "cpu-overtemp-check": false },
    { "fan-on-threshold": 46 },
    { "cpu-overtemp-startup-delay": "59s" },
    { "cpu-overtemp-threshold": undefined },
  ]) {
    command
      .mockResolvedValueOnce(available)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify({ ...saved, ...mismatch }));
    expect(await apply()).toContain("unconfirmed");
  }
  command.mockResolvedValueOnce(available).mockResolvedValueOnce("failure: invalid threshold");
  expect(await apply()).toContain("rejected");
  command
    .mockResolvedValueOnce(available)
    .mockResolvedValueOnce("")
    .mockRejectedValueOnce(new Error("lost reply"));
  expect(await apply()).toContain("unconfirmed");
});

test("Provider resets require complete settings for one disabled provider type", async () => {
  const request = { menu: provider, id: "*A", hkdf_secret: "ab".repeat(32) };
  const hkdf = {
    name: "lab",
    disabled: true,
    type: "hkdf",
    "key-size": 256,
    "hkdf-hash": "sha256",
  };
  const quantum = { ...qkd, "key-size": 256, "qkd-cache-size": 2 };
  for (const patch of [
    { disabled: false },
    { name: " " },
    { "key-size": 257 },
    { "qkd-kme-id": "mixed" },
    { "hkdf-secret": "hidden" },
  ])
    expect(await run(resetTool, { ...request, properties: { ...hkdf, ...patch } })).toContain(
      "Error:",
    );
  for (const properties of [hkdf, quantum])
    for (const key of Object.keys(properties))
      expect(
        await run(resetTool, {
          ...request,
          hkdf_secret: properties.type === "hkdf" ? request.hkdf_secret : undefined,
          properties: Object.fromEntries(Object.entries(properties).filter(([k]) => k !== key)),
        }),
      ).toContain("Error:");
  expect(await run(resetTool, { ...request, properties: quantum })).toContain("Error:");
  expect(
    await run(resetTool, { ...request, menu: "/user", properties: { disabled: true } }),
  ).toContain("matching reset");
  await expect(
    run(resetTool, { ...request, hkdf_secret: "abc", properties: hkdf }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("key material uses a separate sensitive input and requires an explicit secret for HKDF copies", async () => {
  const menu = provider;
  const properties = { name: "duplicate", type: "hkdf", disabled: true, "copy-from": "*A" };
  const input = { menu, confirm_menu: menu, properties };
  for (const operation of ["add", "set", "reset"]) {
    const info = JSON.parse(
      z
        .string()
        .parse(await run("describe_routeros_fields", { menu, operation, field: "hkdf-secret" })),
    );
    expect(info.fields[0]).toMatchObject({ sensitive: true, input_key: "hkdf_secret" });
  }
  expect(await run("add_routeros_item", input)).toContain("hkdf_secret");
  const hkdf_secret = "ab".repeat(32);
  for (const patch of [
    { "hkdf-hash": "sha1" },
    { "key-size": 257 },
    { "qkd-cache-size": 0 },
    { disabled: false },
  ])
    expect(
      await run("add_routeros_item", {
        ...input,
        hkdf_secret,
        properties: { ...properties, ...patch },
      }),
    ).toMatch(/^Error:/);
  expect(
    await run("add_routeros_item", {
      menu: "/ip/socksify",
      properties: { name: "lab" },
      confirm_menu: "/ip/socksify",
      hkdf_secret,
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  for (const v of ["1", "1", "*F", "1", "0"]) command.mockResolvedValueOnce(v);
  expect(await run("add_routeros_item", { ...input, hkdf_secret })).toMatch(
    /^Error: Provider settings unconfirmed/,
  );
  expect(command.mock.calls[2]![0]).toContain(`hkdf-secret=${hkdf_secret} copy-from=*A`);
  expect(command.mock.calls[4]![0]).toContain(
    "hkdf-secret!=[/system keymat-provider get number=*A value-name=hkdf-secret]",
  );
  expect(command.mock.calls[4]![0]).not.toContain(hkdf_secret);
});
test("provider conversion requires a disabled row and clears the previous configuration", async () => {
  const edit = { menu: provider, id: "*A", confirm_target: `${provider} *A` };
  const input = { ...edit, properties: qkd };
  command.mockResolvedValueOnce("0");
  expect(await run("edit_routeros_item", input)).toContain("Disable");
  for (const v of ["1", "hkdf", "0"]) command.mockResolvedValueOnce(v);
  expect(await run("edit_routeros_item", input)).toContain("certificate");
  expect(command.mock.calls.some(([s]) => s.includes(" set "))).toBe(false);
  for (const v of ["1", "hkdf", "1", "", "1"]) command.mockResolvedValueOnce(v);
  expect(await run("edit_routeros_item", input)).toContain("verified");
  expect(command.mock.calls.at(-2)![0]).toContain('hkdf-secret=""');
  expect(command.mock.calls.at(-1)![0]).toContain('and hkdf-secret=""');
  for (const v of ["1", "qkd", "", "1"]) command.mockResolvedValueOnce(v);
  expect(
    await run("edit_routeros_item", {
      ...edit,
      properties: { type: "hkdf" },
      hkdf_secret: "af".repeat(32),
    }),
  ).toContain("verified");
  expect(command.mock.calls.at(-2)![0]).toContain(
    'qkd-address="" qkd-kme-id="" qkd-peer-sae-id="" qkd-certificate=none',
  );
});
test("provider rotation never returns device diagnostics with key material", async () => {
  const hkdf_secret = "ab".repeat(32);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("hkdf")
    .mockRejectedValueOnce(new Error(hkdf_secret));
  const result = await run("edit_routeros_item", {
    menu: provider,
    id: "*A",
    confirm_target: `${provider} *A`,
    hkdf_secret,
  });
  expect(result).toMatch(/^Error: Provider change unconfirmed/);
  expect(result).not.toContain(hkdf_secret);
  expect(command).toHaveBeenCalledTimes(3);
});

test("bind a managed tag key to its current peripheral ID, address and type", async () => {
  const menu = "/iot/bluetooth/peripheral-devices";
  const properties = { address: "02:00:00:00:00:ab", "address-type": "public" };
  const mtik_key = "aB".repeat(16);
  const input = { menu, id: "*A", confirm_target: `${menu} *A`, properties, mtik_key };
  const edit = (changes = {}) => run("edit_routeros_item", { ...input, ...changes });
  const info = JSON.parse(
    z
      .string()
      .parse(await run("describe_routeros_fields", { menu, operation: "set", field: "mtik-key" })),
  );
  expect(info.fields[0]).toMatchObject({ sensitive: true, input_key: "mtik_key" });
  for (const bad of [mtik_key.slice(1), `00${mtik_key}`, "z".repeat(32)])
    await expect(edit({ mtik_key: bad })).rejects.toThrow("32 hexadecimal");
  for (const change of [
    { properties: {} },
    { properties: { ...properties, address: "wrong" } },
    { properties: { ...properties, "address-type": "unknown" } },
    { properties: { ...properties, persist: true } },
    { menu: "/system/keymat-provider" },
    { confirm_target: `${menu} *B` },
    { mtik_key: undefined, properties: { "mtik-key": mtik_key } },
  ])
    expect(await edit(change)).toMatch(/^Error:/);
  expect(await run("read_routeros_table", { menu, fields: ["mtik-key"] })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("missing")
    .mockRejectedValueOnce(new Error(mtik_key))
    .mockResolvedValueOnce("true");
  expect(await edit()).toContain("Tag missing");
  expect(await edit()).toBe("Error: Tag key unconfirmed. Verify the peripheral before retrying.");
  expect(await edit()).toContain("presence verified");
  expect(command).toHaveBeenCalledTimes(3);
  const cmd = command.mock.calls[0]![0];
  expect(cmd).toContain("find where .id=*A and address=02:00:00:00:00:AB and address-type=public");
  expect(cmd).toContain(`set numbers=*A mtik-key=${mtik_key}`);
  expect(cmd).not.toContain(" get ");
});

test("IPsec settings verify whole-second RADIUS intervals and threshold bounds", async () => {
  const menu = "/ip/ipsec/settings";
  const set = (properties: Record<string, unknown>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  for (const properties of [
    { "interim-update": "1500ms" },
    { "interim-update": "4294967296s" },
    { "ddos-cookie-threshold": 4294967296 },
    { "ddos-cookie-threshold": -1 },
  ] as const)
    expect(await set(properties)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("interim-update: 1m\r\nddos-cookie-threshold: 4294967295");
  expect(await set({ "interim-update": "60000ms", "ddos-cookie-threshold": 4294967295 })).toContain(
    "verified",
  );
  command.mockResolvedValueOnce("").mockResolvedValueOnce("interim-update: 0s");
  expect(await set({ "interim-update": "1s" })).toContain("unconfirmed");
});
test("reset does not silently turn on IPsec accounting", async () => {
  command
    .mockResolvedValueOnce("self reset cmd\nchild accounting arg")
    .mockResolvedValueOnce("accounting: no");
  expect(await run(resetTool, { menu: "/ip/ipsec/settings", properties: {} })).toContain(
    "Specify accounting",
  );
  expect(command).toHaveBeenCalledTimes(2);
});
test("IPsec mode-config rejects ignored assignments and requires the reset identity and DNS mode", async () => {
  const menu = "/ip/ipsec/mode-config",
    id = "*A";
  for (const properties of [
    { responder: true, "system-dns": false },
    { name: "new" },
    { name: "new", responder: false },
  ])
    expect(await run(resetTool, { menu, id, properties })).toMatch(/^Error:/);
  for (const patch of [
    { responder: true, "static-dns": "192.0.2.1" },
    { responder: false, address: "192.0.2.4" },
    { responder: true, "system-dns": true, "static-dns": "192.0.2.1" },
    { responder: true, "use-responder-dns": "exclusively" },
    { "address-prefix-length": 33 },
    { address6: "not-a-prefix" },
    { "connection-mark": "site", "system-dns": false },
  ])
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { name: "lab", ...patch },
      }),
    ).toMatch(/^Error:/);
  expect(await run(resetTool, { menu: "/ip/ipsec/policy/group", id, properties: {} })).toContain(
    "Specify a name",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(
    await run("edit_routeros_item", {
      menu,
      id,
      confirm_target: `${menu} ${id}`,
      properties: { "static-dns": "192.0.2.1" },
    }),
  ).toMatch(/^Error:/);
  expect(command.mock.calls[0][0]).toContain("where .id=*A and responder=yes and system-dns=no");
  expect(command).toHaveBeenCalledOnce();
});
test("IPsec mode resets reject default rows, bind the preview and verify effective clear operations", async () => {
  const menu = "/ip/ipsec/mode-config",
    id = "*C";
  const properties = {
    name: "branch",
    responder: true,
    "system-dns": false,
    "static-dns": "",
    "split-include": "",
    address6: "::/0",
    "address-pool": "none",
  };
  const args = { menu, id, properties };
  const inspect = [
    "self reset cmd",
    ...["numbers", ...Object.keys(properties)].map((k) => `child ${k} arg`),
  ].join("\n");
  const state = "*C name=old responder=no";
  const read = (snapshot: string) =>
    command
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(snapshot);
  command.mockResolvedValueOnce(inspect).mockResolvedValueOnce("0");
  expect(await run(resetTool, args)).toMatch(/^Error:/);
  expect(command.mock.calls[1][0]).toContain(".id=*C and !default");
  read(state);
  const plan = JSON.parse((await run(resetTool, args)) as string);
  expect(plan.warning).toContain("persist");
  expect(plan.command).toContain('static-dns="" split-include=""');
  const confirm = () => run(resetTool, { ...args, confirm_target: plan.confirm_target });
  read("changed");
  expect(await confirm()).toContain("Preview again");
  for (const [count, msg] of [
    ["0", "unconfirmed"],
    ["1", "verified"],
  ]) {
    read(state)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*C name=branch")
      .mockResolvedValueOnce(count);
    expect(await confirm()).toContain(msg);
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      "and !static-dns and !split-include and !address6 and !address-pool",
    );
  }
});
test("IPsec group reset checks the saved interface by ID", async () => {
  const menu = "/ip/ipsec/policy/group",
    id = "*B",
    properties = { name: "vpn", interface: "tunnel" };
  const state = "*B name=old";
  const read = () =>
    command
      .mockResolvedValueOnce(
        "self reset cmd\nchild numbers arg\nchild name arg\nchild interface arg",
      )
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(state);
  read();
  const { confirm_target } = JSON.parse((await run(resetTool, { menu, id, properties })) as string);
  read()
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*B name=vpn")
    .mockResolvedValueOnce("0");
  expect(await run(resetTool, { menu, id, properties, confirm_target })).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "where .id=*B and name=vpn and interface=tunnel",
  );
});

const serviceCases: [string, Record<string, boolean | number | string>, string[]][] = [
  [
    "/ip/traffic-flow",
    {
      enabled: false,
      interfaces: "ether2,ether3",
      "cache-entries": "16k",
      "active-flow-timeout": "120s",
      "inactive-flow-timeout": "10s",
      "packet-sampling": true,
      "sampling-interval": 4,
      "sampling-space": 6,
    },
    ["1", "0", "1", "0"],
  ],
  [
    "/tool/bandwidth-server",
    {
      enabled: false,
      authenticate: true,
      "allocate-udp-ports-from": 4123,
      "max-sessions": 3,
      "allowed-addresses4": "192.0.2.0/24,198.51.100.1",
      "allowed-addresses6": "2001:db8::/64,2001:db8:1::1",
    },
    [],
  ],
  [
    "/ip/smb",
    { enabled: "no", domain: "LAB", comment: "isolated", interfaces: "ether2,ether3" },
    ["1", "1"],
  ],
  ["/radius/incoming", { accept: false, port: 3800, vrf: "main" }, ["1"]],
  [
    "/ip/socks",
    {
      enabled: false,
      port: 1090,
      version: "5",
      "auth-method": "password",
      vrf: "main",
      "max-connections": 20,
      "connection-idle-timeout": "120s",
    },
    ["1"],
  ],
  [
    "/ip/proxy",
    {
      enabled: false,
      "src-address": "192.0.2.1",
      port: "8081,8082",
      anonymous: false,
      "parent-proxy": "192.0.2.2",
      "parent-proxy-port": 3128,
      "cache-administrator": "admin@example.invalid",
      "max-cache-size": 65536,
      "max-cache-object-size": 512,
      "cache-on-disk": false,
      "max-client-connections": 50,
      "max-server-connections": 70,
      "max-fresh-time": "24h",
      "serialize-connections": false,
      "always-from-cache": false,
      "cache-hit-dscp": 8,
      "cache-path": "web-proxy",
    },
    [],
  ],
  [
    "/user/aaa",
    {
      "use-radius": false,
      accounting: true,
      "interim-update": "180s",
      "default-group": "read",
      "exclude-groups": "full,write",
    },
    ["1", "1", "1"],
  ],
  [
    "/ppp/aaa",
    {
      "use-radius": false,
      accounting: true,
      "interim-update": "120s",
      "enable-ipv6-accounting": false,
      "use-circuit-id-in-nas-port-id": false,
    },
    [],
  ],
  ["/tool/mac-server", { "allowed-interface-list": "none" }, ["1"]],
  ["/tool/mac-server/mac-winbox", { "allowed-interface-list": "none" }, ["1"]],
  ["/tool/mac-server/ping", { enabled: false }, []],
  [
    "/system/watchdog",
    {
      "auto-send-supout": false,
      "automatic-supout": true,
      "watchdog-timer": true,
      "watch-address": "none",
      "send-email-to": "admin@example.invalid",
      "send-email-from": "watch@example.invalid",
      "send-smtp-server": "mail.example.invalid",
      "ping-start-after-boot": "1510ms",
      "ping-timeout": "11s",
    },
    [],
  ],
  ["/system/resource/hardware/usb-settings", { authorization: false }, []],
  [
    "/interface/wireless/cap",
    {
      enabled: false,
      interfaces: "",
      "discovery-interfaces": "ether1,ether2",
      "caps-man-names": "Main Lab,Backup Lab",
      "caps-man-certificate-common-names": "First CA,Second CA",
      "caps-man-addresses": "192.0.2.1,2001:0db8::1",
      "static-virtual": true,
      "lock-to-caps-man": true,
      certificate: "request",
      bridge: "br341",
    },
    ["1", "1", "1"],
  ],
  [
    "/caps-man/manager",
    {
      enabled: false,
      "ca-certificate": "auto",
      certificate: "auto",
      "require-peer-certificate": true,
      "package-path": "lab341",
      "upgrade-policy": "suggest-same-version",
    },
    [],
  ],
  [
    "/interface/wifi/easymesh",
    {
      enabled: false,
      role: "controller",
      bridge: "br341",
      "bhaul-configuration": "Back 341",
      "fhaul-configurations": "Front 341,Second 341",
      "dpp-onboarding": false,
    },
    ["1", "1", "1", "1"],
  ],
  [
    "/interface/wifi/cap",
    {
      enabled: false,
      "caps-man-addresses": "192.0.2.1,2001:0db8::1,fe80::a%ether1,Router.TEST",
      "caps-man-names": "Lab1,Lab2",
      "caps-man-certificate-common-names": "Team A,Team B",
      certificate: "none",
      "discovery-interfaces": "ether1,LabLAN",
      "mld-datapath": "LabData",
      "slaves-datapath": "LabData",
      "lock-to-caps-man": false,
      "mld-static": true,
      "slaves-static": false,
    },
    ["1", "0", "0", "1", "1", "1"],
  ],
  [
    "/interface/wifi/capsman",
    {
      enabled: false,
      "ca-certificate": "none",
      certificate: "auto",
      interfaces: "ether1,LabLAN",
      "require-peer-certificate": true,
      "package-path": "lab333",
      "upgrade-policy": "suggest-same-version",
    },
    ["1", "0", "0", "1"],
  ],
];

test.each(["/cmr", "/cmr/client"])(
  "%s preserves hidden pairing state and binds approval to identity changes",
  async (menu) => {
    const properties = { enabled: false, "pairing-requirement": "confirm" };
    const request = { menu, properties };
    const inspect =
      "self reset cmd\nchild enabled arg\nchild pairing-requirement arg\nchild local-id arg";
    const state = (key = "a", enabled = "no") =>
      JSON.stringify({ ...properties, enabled, "local-id": key.repeat(128) });
    const read = (key = "a", enabled = "no") =>
      command.mockReset().mockResolvedValueOnce(inspect).mockResolvedValueOnce(state(key, enabled));
    read();
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    expect(plan.command).toContain(`local-id=[${menu.replace("/client", " client")} get local-id]`);
    expect(command.mock.calls[1][0]).toContain("transform=sha512");
    expect(JSON.stringify(plan)).not.toContain("a".repeat(128));
    const confirmed = { ...request, confirm_target: plan.confirm_target };
    read("b");
    expect(await run(resetTool, confirmed)).toContain("changed");
    expect(command).toHaveBeenCalledTimes(2);
    for (const [digest, result] of [
      ["a", "verified"],
      ["b", "unconfirmed"],
    ]) {
      read().mockResolvedValueOnce("").mockResolvedValueOnce(state(digest));
      expect(await run(resetTool, confirmed)).toContain(result);
    }
    const override = { ...request, cmr_identity_secret: "c".repeat(128) };
    read("a", "yes");
    expect(await run(resetTool, override)).toContain("Disable CMR");
    read();
    const restore = JSON.parse(z.string().parse(await run(resetTool, override)));
    expect(restore.command).toContain("<cmr_identity_secret>");
    expect(JSON.stringify(restore)).not.toContain(override.cmr_identity_secret);
    read();
    expect(
      await run(resetTool, {
        ...override,
        cmr_identity_secret: "d".repeat(128),
        confirm_target: restore.confirm_target,
      }),
    ).toContain("changed");
    expect(command).toHaveBeenCalledTimes(2);
    command.mockReset();
    expect(
      await run("configure_routeros_settings", {
        menu,
        confirm_menu: menu,
        properties: { "local-id": override.cmr_identity_secret },
      }),
    ).toContain("Error:");
    expect(command).not.toHaveBeenCalled();
    command.mockRejectedValueOnce(new Error(override.cmr_identity_secret));
    const outcome = await run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      cmr_identity_secret: override.cmr_identity_secret,
    });
    expect(outcome).toContain("unconfirmed");
    expect(outcome).not.toContain(override.cmr_identity_secret);
    expect(command.mock.calls[0][0]).toContain('get enabled]="no"');
  },
);

test("CMR validates timer precision, storage, peer bytes and network labels before reset", async () => {
  for (const [menu, properties] of [
    ["/cmr", { "upgrade-check-interval": "60.9s" }],
    ["/cmr", { "packages-directory": "cache" }],
    ["/cmr", { "packages-cache-limit": 4294967296 }],
    ["/cmr/client", { "peer-id": "ABC" }],
  ] as const)
    expect(
      await run("configure_routeros_settings", { menu, confirm_menu: menu, properties }),
    ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  const menu = "/cmr/wifi",
    properties = { ssid: "Office", disabled: true };
  profileRead(menu, { ".id": "*A", ...properties, labels: ["edge"] });
  expect(await run(resetTool, { menu, id: "*A", properties })).toContain("Error:");
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" reset numbers="))).toBe(false);
});

const packageCases: [string, Record<string, string | number | boolean>, Record<string, string>][] =
  [
    [
      "/app/settings",
      {
        disk: "none",
        "router-ip": "192.0.2.2",
        "lan-bridge": "br343",
        "download-path": "lab343/downloads",
        "media-path": "lab343/media",
        "auto-update": false,
        "show-in-webfig": false,
        "app-store-urls": "https://store.example.com,https://two.example.org/apps",
        "registry-mirrors": "docker.io:mirror.example.com,*:mirror.example.org:443",
      },
      {},
    ],
    [
      "/container/config",
      {
        "memory-high": "1.5M",
        "memory-max": "64M",
        "swap-max": "512KiB",
        tmpdir: "lab343/tmp",
        "layer-dir": "lab343/layers",
        "registry-url": "https://registry.example.org",
        username: "lab343",
      },
      { secret: "fixture-secret" },
    ],
    [
      "/ip/dhcp-server/config",
      { "store-leases-disk": "3m", accounting: false, "interim-update": "1m" },
      { secret: "fixture-secret" },
    ],
    [
      "/system/package/local-update/mirror",
      {
        enabled: false,
        "primary-server": "192.0.2.1",
        "secondary-server": "2001:0db8::1",
        user: "lab343",
        "check-interval": "3h",
      },
      { secret: "fixture-secret" },
    ],
    [
      "/user-manager",
      {
        enabled: false,
        "accounting-port": 1913,
        "authentication-port": 1912,
        "use-profiles": true,
        "require-message-auth": "yes-access-request",
        certificate: "none",
        "radsec-certificate": "none",
      },
      {},
    ],
    [
      "/user-manager/advanced",
      {
        "paypal-allow": false,
        "paypal-currency": "EUR",
        "paypal-use-sandbox": true,
        "paypal-user": "lab343",
        "web-private-username": "private343",
      },
      {
        web_private_password: "fixture-web",
        paypal_password: "fixture-pp",
        paypal_signature: "fixture-signature",
      },
    ],
    [
      "/iot/modbus",
      {
        disabled: true,
        "disable-security-rules": false,
        "hardware-port": "serial0",
        "tcp-port": 1502,
        timeout: 2000,
        "rx-switch-offset": 8,
        "interframe-gap": 4,
      },
      {},
    ],
    ["/dude", { "data-directory": "lab343/dude", enabled: false }, {}],
    [
      "/iot/wiliot",
      {
        server: "Wiliot US East",
        scanner: "none",
        advertiser: "none",
        "wi-fi": "ether1",
        features: "gateway",
        "spoof-gps": true,
        lat: -15.123456,
        long: 30.654321,
      },
      {},
    ],
    [
      "/tool/e-mail",
      {
        server: "mail.example.invalid",
        port: 587,
        tls: "starttls",
        "certificate-verification": "yes",
        "tls-version": "min-1.2",
        vrf: "main",
        from: "lab@example.invalid",
        user: "lab355",
      },
      { secret: "fixture-email" },
    ],
    [
      "/tool/sms",
      {
        port: "serial0",
        channel: 1,
        "allowed-number": "+12025550123",
        "receive-enabled": false,
        "sms-storage": "modem",
        polling: true,
        "remove-sent-sms-after-send": true,
      },
      { secret: "fixture-sms", sim_pin: "089521" },
    ],
    [
      "/interface/sstp-server/server",
      {
        authentication: "mschap2",
        "default-profile": "default-encryption",
        enabled: false,
        "keepalive-timeout": 60,
        "max-mru": 1400,
        "max-mtu": 1400,
        mrru: 1600,
        certificate: "lab360",
        ciphers: "aes256-gcm-sha384",
        pfs: "required",
        port: 8443,
        "tls-version": "min-1.2",
        "verify-client-certificate": true,
      },
      {},
    ],
    [
      "/interface/l2tp-server/server",
      {
        authentication: "mschap2",
        "default-profile": "default-encryption",
        enabled: false,
        "keepalive-timeout": 60,
        "max-mru": 1400,
        "max-mtu": 1400,
        mrru: 1600,
        "accept-proto-version": "all",
        "accept-pseudowire-type": "all",
        "allow-fast-path": false,
        "caller-id-type": "ip-address",
        "l2tpv3-circuit-id": "test360",
        "l2tpv3-cookie-length": "8-bytes",
        "l2tpv3-digest-hash": "sha1",
        "l2tpv3-ether-interface-list": "none",
        "max-sessions": 15,
        "one-session-per-host": true,
        "use-ipsec": "required",
      },
      { ipsec_secret: "fixture-vpn-360-ipsec_secret" },
    ],
    [
      "/interface/pptp-server/server",
      {
        authentication: "mschap2",
        "default-profile": "default-encryption",
        enabled: false,
        "keepalive-timeout": 60,
        "max-mru": 1400,
        "max-mtu": 1400,
        mrru: 1600,
      },
      {},
    ],
    ["/tool/romon", { enabled: false, id: "02:00:00:00:03:55" }, { secret: "fixture-a,fixture-b" }],
    [
      "/ip/ssh",
      {
        ciphers: "aes-gcm,aes-ctr",
        "forwarding-enabled": "no",
        "host-key-size": 4096,
        "host-key-type": "rsa",
        "known-hosts-trusted-subnets": "",
        "password-authentication": "yes-if-no-key",
        "publickey-authentication-options": "none",
        "known-hosts-validation": true,
        "strong-crypto": true,
      },
      {},
    ],
    [
      "/system/gps",
      {
        enabled: false,
        port: "serial0",
        channel: 2,
        "init-channel": 3,
        "coordinate-format": "dd",
        "set-system-time": false,
        "gps-antenna-select": "internal",
      },
      { init_string: 'AT+QGPSCFG="priority",0' },
    ],
    [
      "/tr069-client",
      {
        enabled: false,
        "check-certificate": true,
        "acs-url": "https://acs.example.invalid:7547/cwmp",
        vrf: "main",
        username: "lab373",
        "periodic-inform-enabled": true,
        "periodic-inform-interval": "7m30s",
        "connection-request-username": "device373",
        "connection-request-port": 27547,
        "provisioning-code": "Provision 373",
        "client-certificate": "none",
      },
      { secret: "fixture-acs", connection_request_password: "fixture-digest" },
    ],
  ];
test.each(packageCases)(
  "%s reset verifies all configured fields including protected replacements",
  async (menu, properties, credentials) => {
    const request = { menu, properties, ...credentials };
    const fields = resetFields[menu]!;
    const account = resetCredentials[menu] ?? {};
    const names = [
      ...fields.values!.split(" "),
      ...(fields.switches?.split(" ") ?? []),
      ...Object.keys(account),
    ];
    expect(new Set(names)).toEqual(new Set([...Object.keys(properties), ...Object.keys(account)]));
    expect(cliToolForQuery(`${menu}/reset`)).toBe(resetTool);
    const inspect = ["self reset cmd", ...names.map((k) => `child ${k} arg`)].join("\n");
    let wrote = false,
      mismatch = false;
    command.mockReset().mockImplementation(async (c) => {
      if (c.includes("/console inspect")) return inspect;
      if (c.includes("/interface lte find where")) return "0";
      if (c.includes("find where")) return "1";
      if (c.includes(" reset ")) {
        wrote = true;
        return "";
      }
      const value: Record<string, unknown> = { ...properties };
      const digest = (item: string) =>
        createHash("sha512")
          .update(c.match(/:convert \("([a-f0-9]+)"/)![1]!)
          .update(item)
          .digest("hex");
      for (const [key, input] of Object.entries(account))
        value[key] = digest(
          wrote
            ? key === "init-string"
              ? JSON.stringify([credentials[input]])
              : key === "secrets"
                ? JSON.stringify(credentials[input]!.split(","))
                : credentials[input]!
            : "old",
        );
      if (menu === "/container/config")
        Object.assign(value, {
          "memory-high": 1572864,
          "memory-max": 67108864,
          "swap-max": 524288,
          "layer-dir": "/lab343/layers",
          tmpdir: "/lab343/tmp",
          "memory-current": 2048,
          "swap-current": 0,
        });
      if (menu === "/app/settings")
        for (const key of ["app-store-urls", "registry-mirrors"])
          value[key] = String(properties[key]).split(",").map(digest);
      if (menu === "/dude") value.status = "stopped";
      if (menu === "/ip/ssh") {
        value["host-key-fingerprint"] = `SHA256:${(wrote && mismatch ? "B" : "A").repeat(43)}=`;
        value.ciphers = ["aes-gcm", "aes-ctr"];
        value["known-hosts-trusted-subnets"] = [];
      }
      if (menu === "/tr069-client")
        Object.assign(value, {
          enabled: "no",
          "check-certificate": "yes",
          status: "disabled",
          "last-session-error": "",
          "retry-count": 0,
          "periodic-inform-interval": "00:07:30",
        });
      if (menu === "/iot/wiliot")
        Object.assign(value, {
          owner: "",
          status: "inactive",
          "gateway-id": "",
          type: "mikrotik-knot",
          lat: -15123456,
          long: 30654321,
          features: ["gateway"],
        });
      if (menu === "/system/package/local-update/mirror") value["secondary-server"] = "2001:db8::1";
      if (wrote && mismatch && menu !== "/ip/ssh") {
        const secret = Object.keys(account)[0];
        if (secret) value[secret] = digest("different");
        else value[Object.keys(properties)[0]!] = "different";
      }
      return JSON.stringify(value);
    });
    const plan = JSON.parse(z.string().parse(await run(resetTool, request)));
    expect(wrote).toBe(false);
    expect(JSON.stringify(plan)).not.toContain("fixture-");
    for (const [k, v] of Object.entries(properties)) {
      const s =
        v === true
          ? "yes"
          : v === false
            ? "no"
            : v === "1.5M"
              ? "1572864"
              : v === "512KiB"
                ? "524288"
                : String(v);
      expect(plan.command.replaceAll('"', "")).toContain(` ${k}=${s}`);
    }
    if (menu === "/tool/e-mail")
      expect(plan.command).toContain("; /tool e-mail set server=mail.example.invalid");
    if (menu === "/tool/sms") {
      expect(plan.command).toContain("/tool sms get receive-enabled");
      expect(plan.command.replaceAll('"', "")).toContain(
        "; /tool sms set port=serial0 allowed-number=+12025550123",
      );
      expect(plan.command).not.toContain("089521");
    }
    if (menu.endsWith("-server/server")) {
      expect(plan.command).toContain("get enabled]=false");
      for (const field of ["enabled", "authentication", "default-profile"]) {
        const partial = { ...properties };
        delete partial[field];
        expect(await run(resetTool, { ...request, properties: partial })).toContain("Error:");
      }
    }
    if (menu === "/tool/romon") expect(plan.command).toContain("/tool romon get enabled");
    if (menu === "/ip/ssh") {
      expect(plan.command).toContain("/ip ssh get host-key-fingerprint");
      for (const key of Object.keys(properties)) {
        const partial = { ...properties };
        delete partial[key];
        expect(await run(resetTool, { menu, properties: partial }), key).toContain("Error:");
      }
      for (const patch of [
        { "host-key-size": 2048 },
        { "host-key-type": "ed25519" },
        { "forwarding-enabled": "both" },
        { "known-hosts-trusted-subnets": "192.0.2.0/24" },
        { "password-authentication": "yes" },
        { "publickey-authentication-options": "touch-required" },
        { "strong-crypto": false },
        { "known-hosts-validation": false },
        { ciphers: "auto" },
      ])
        expect(await run(resetTool, { menu, properties: { ...properties, ...patch } })).toContain(
          "Error:",
        );
    }
    if (menu === "/system/gps" || menu === "/tr069-client") {
      const gps = menu === "/system/gps";
      expect(plan.command).toContain(
        gps ? "[/system gps get enabled]=false" : '[/tr069-client get enabled]="no"',
      );
      expect(plan.command).not.toContain("QGPS");
      const partial = { ...properties };
      delete partial[gps ? "set-system-time" : "periodic-inform-interval"];
      for (const props of [
        partial,
        { ...properties, enabled: true },
        ...(gps ? [] : [{ ...properties, "check-certificate": false }]),
      ])
        expect(await run(resetTool, { ...request, properties: props })).toContain("Error:");
    }
    if (menu === "/iot/wiliot") {
      expect(plan.command).toContain("/iot wiliot get owner");
      for (const patch of [
        { lat: 91 },
        { long: -181 },
        { lat: 0.0000001 },
        { "spoof-gps": false },
        { features: "invalid" },
      ])
        expect(
          await run(resetTool, { ...request, properties: { ...properties, ...patch } }),
        ).toContain("Error:");
    }
    if (menu === "/system/package/local-update/mirror")
      expect(plan.command).toContain(
        "; /system package local-update mirror set primary-server=192.0.2.1 secondary-server=",
      );
    const confirmed = { ...request, confirm_target: plan.confirm_target };
    for (const [field, input] of Object.entries(account)) {
      expect(plan.command.replaceAll('"', "")).toContain(` ${field}=<${input}>`);
      expect(
        await run(resetTool, {
          ...confirmed,
          [input]:
            input === "init_string" ? "AT+QGPSEND" : input === "sim_pin" ? "4321" : "changed",
        }),
      ).toContain("changed");
      expect(await run(resetTool, { ...confirmed, [input]: undefined })).toContain("Error:");
      expect(
        await run(resetTool, { ...confirmed, properties: { ...properties, [field]: "unsafe" } }),
      ).toContain("Error:");
    }
    expect(wrote).toBe(false);
    expect(await run(resetTool, confirmed)).toContain("verified");
    expect(wrote).toBe(true);
    wrote = false;
    mismatch = true;
    expect(await run(resetTool, confirmed)).toContain("unconfirmed");
  },
);
test("SSH binds the preview to the actual host key and omits the RSA size on Ed25519", async () => {
  const menu = "/ip/ssh";
  const properties: Record<string, unknown> = {
    ...packageCases.find(([path]) => path === menu)![1],
    "host-key-type": "ed25519",
  };
  delete properties["host-key-size"];
  const args = [...Object.keys(properties), "host-key-size"];
  const inspect = ["self reset cmd", ...args.map((k) => `child ${k} arg`)].join("\n");
  let fingerprint = `SHA256:${"A".repeat(43)}`;
  command.mockImplementation(async (c) =>
    c.includes("inspect")
      ? inspect
      : JSON.stringify({ ...properties, "host-key-fingerprint": fingerprint }),
  );
  const plan = JSON.parse(z.string().parse(await run(resetTool, { menu, properties })));
  expect(plan.command).not.toContain("host-key-size");
  expect(
    await run(resetTool, { menu, properties: { ...properties, "host-key-size": 4096 } }),
  ).toContain("Error:");
  fingerprint = `SHA256:${"B".repeat(43)}`;
  expect(await run(resetTool, { menu, properties, confirm_target: plan.confirm_target })).toContain(
    "changed",
  );
  fingerprint = "";
  expect(await run(resetTool, { menu, properties })).toContain("Error:");
  expect(command.mock.calls.some(([c]) => c.includes("/ip ssh reset "))).toBe(false);
});
test("TR-069 update rejects fractional and out-of-range inform periods before writing", async () => {
  for (const periodic_inform_interval of ["0s", "1.5s", "4294967296s"])
    await expect(run("update_tr069_client", { periodic_inform_interval })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("rejects lossy time and memory values and misplaced reset credentials before I/O", async () => {
  for (const [menu, properties] of [
    ["/ip/dhcp-server/config", { "store-leases-disk": "1.5s" }],
    ["/tr069-client", { "acs-url": "http://acs.example.invalid" }],
    ["/tr069-client", { "acs-url": "https://user:pass@acs.example.invalid/" }],
    ["/tr069-client", { "acs-url": "https://%" }],
    ["/tr069-client", { "connection-request-port": 0 }],
    ["/tr069-client", { "periodic-inform-interval": "1500ms" }],
    ["/system/gps", { "init-channel": 4294967296 }],
    ["/system/gps", { channel: -1 }],
    ["/ip/dhcp-server/config", { "interim-update": "60.1s" }],
    ["/system/package/local-update/mirror", { "check-interval": "299s" }],
    ["/container/config", { "memory-high": "0.5MiB" }],
    ["/container/config", { "registry-url": "https://name:password\x40registry.test" }],
    ["/iot/modbus", { "disable-security-rules": true }],
    ["/user-manager", { "accounting-port": 65536 }],
    ["/tool/e-mail", { tls: "no" }],
    ["/tool/e-mail", { "certificate-verification": "no" }],
    ["/tool/e-mail", { server: "0.0.0.0" }],
    ["/tool/e-mail", { port: 65536 }],
    ["/interface/sstp-server/server", { "max-mtu": 18433 }],
    ["/interface/l2tp-server/server", { "max-sessions": 4294967296 }],
    ["/interface/pptp-server/server", { "max-mru": 1501 }],
    ["/tool/sms", { channel: 4294967296 }],
    ["/tool/sms", { "allowed-number": "" }],
    ["/tool/romon", { id: "ff:ff:ff:ff:ff:ff" }],
  ] as const)
    expect(await run(resetTool, { menu, properties })).toContain("Error:");
  for (const secret of ["unexpected", "hidden\0value"])
    expect(
      await run(resetTool, { menu: "/dude", properties: { enabled: false }, secret }),
    ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
test.each([
  [dashboardMenu, "uplink-interfaces", "set", "string"],
  [dashboardMenu, "uplink-interfaces", "edit", "string"],
  [dashboardMenu, "uplink-interfaces", "reset", "string"],
  ["/ip/firewall/layer7-protocol", "name", "add", "string"],
  [wifiHistoryMenu, "wifi-log-time", "set", "string | number"],
])("describe %s %s on %s follows the property validator", async (menu, field, operation, type) => {
  const info = await run("describe_routeros_fields", { menu, field, operation });
  expect(JSON.parse(info as string).fields).toMatchObject([{ name: field, type }]);
  expect(command).not.toHaveBeenCalled();
});

test("dashboard distinguishes default uplinks from an explicit empty list on read and unset", async () => {
  const menu = dashboardMenu,
    key = "uplink-interfaces";
  for (const [state, expected, result] of [
    ["[]", {}, "verified"],
    ['{"uplink-interfaces":[]}', { [key]: [] }, "unconfirmed"],
  ] as const) {
    command.mockResolvedValueOnce(state);
    expect(JSON.parse((await run("read_routeros_settings", { menu })) as string)).toEqual({
      menu,
      values: expected,
    });
    command.mockResolvedValueOnce("").mockResolvedValueOnce(state);
    expect(
      await run("configure_routeros_settings", { menu, confirm_menu: menu, unset: [key] }),
    ).toContain(result);
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      "/system dashboard settings set !uplink-interfaces",
    );
  }
});

test("dashboard accepts exact interface and list references and verifies ordered names", async () => {
  const menu = dashboardMenu;
  const update = (value: string | number) =>
    run("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { "uplink-interfaces": value },
    });
  for (const value of [3, "ether1,", "ether1, ,all"])
    expect(await update(value)).toMatch(/^Error: uplink-interfaces/);
  expect(command).not.toHaveBeenCalled();
  for (const invalid of ["[]", '{"*2":"ether1","*A":"ether1"}', '{"*2;bad":"ether1"}']) {
    command.mockResolvedValueOnce(invalid);
    expect(await update("ether1")).toContain("exact existing");
  }
  expect(command).toHaveBeenCalledTimes(3);
  for (const [names, result] of [
    [["ether1", "WAN Test"], "verified"],
    [["WAN Test", "ether1"], "unconfirmed"],
    ["ether1,WAN Test", "unconfirmed"],
  ] as const) {
    command
      .mockResolvedValueOnce('{"*2":"ether1","*A":"WAN Test"}')
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify({ "uplink-interfaces": names }));
    expect(await update("*2,WAN Test")).toContain(result);
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      "/system dashboard settings set uplink-interfaces=*2,*A",
    );
  }
});

test("dashboard reset binds resolved uplinks and verifies removal of the last override", async () => {
  const menu = dashboardMenu;
  const inspect = "self reset cmd\nchild uplink-interfaces arg";
  const request = { menu, properties: { "uplink-interfaces": "*2" } };
  const read = (name: string) =>
    command
      .mockResolvedValueOnce(JSON.stringify({ "*2": name }))
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce("[]");
  read("ether1");
  const plan = JSON.parse((await run(resetTool, request)) as string);
  expect(plan.command).toBe("/system dashboard settings reset uplink-interfaces=*2");
  read("other");
  expect(await run(resetTool, { ...request, confirm_target: plan.confirm_target })).toContain(
    "Preview again",
  );
  const clear = { menu, properties: {} };
  const before = () =>
    command
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce('{"uplink-interfaces":["ether1"]}');
  before();
  const next = JSON.parse((await run(resetTool, clear)) as string);
  expect(next.warning).toContain("uplink-interfaces");
  for (const [state, result] of [
    ["[]", "verified"],
    ['{"uplink-interfaces":[]}', "unconfirmed"],
  ] as const) {
    before().mockResolvedValueOnce("").mockResolvedValueOnce(state);
    expect(await run(resetTool, { ...clear, confirm_target: next.confirm_target })).toContain(
      result,
    );
  }
});

test("Wi-Fi history limits are optional and reset must remove omitted overrides", async () => {
  const menu = wifiHistoryMenu;
  const request = { menu, properties: { "wifi-log-time": "1h" } };
  const inspect = "self reset cmd\nchild wifi-log-bytes arg\nchild wifi-log-time arg";
  const read = (state = "[]") =>
    command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(state);
  read();
  const plan = JSON.parse((await run(resetTool, request)) as string);
  expect(plan.warning).toContain("history limits");
  expect(plan.warning).not.toContain("Specify enabled");
  const confirm = { ...request, confirm_target: plan.confirm_target };
  const saved = { "wifi-log-time": "01:00:00" };
  read('{"wifi-log-bytes":10000}');
  expect(await run(resetTool, confirm)).toMatch(/^Error/);
  for (const [state, result] of [
    [saved, "verified"],
    [{ ...saved, "wifi-log-bytes": 10000 }, "unconfirmed"],
    [[], "unconfirmed"],
  ] as const) {
    read().mockResolvedValueOnce("").mockResolvedValueOnce(JSON.stringify(state));
    expect(await run(resetTool, confirm)).toContain(result);
  }
  command.mockResolvedValueOnce("[]");
  expect(JSON.parse((await run("read_routeros_settings", { menu })) as string)).toEqual({
    menu,
    values: {},
  });
  expect(command.mock.calls.at(-1)?.[0]).toContain(':foreach duration in={"wifi-log-time"}');
});
test("Wi-Fi history rejects truncated values and verifies unset by omission", async () => {
  const menu = wifiHistoryMenu,
    name = "configure_routeros_settings";
  for (const properties of [
    { "wifi-log-bytes": 9999 },
    { "wifi-log-bytes": 4294967296 },
    { "wifi-log-time": "3599s" },
    { "wifi-log-time": "1h1.5s" },
    { "wifi-log-time": "4294967296s" },
  ]) {
    expect(await run(name, { menu, properties, confirm_menu: menu })).toMatch(/^Error: wifi-log/);
    expect(await run(resetTool, { menu, properties })).toMatch(/^Error: wifi-log/);
  }
  expect(command).not.toHaveBeenCalled();
  for (const [state, result] of [
    ["[]", "verified"],
    ['{"wifi-log-time":"01:00:00"}', "unconfirmed"],
  ]) {
    command.mockResolvedValueOnce("").mockResolvedValueOnce(state);
    expect(await run(name, { menu, confirm_menu: menu, unset: ["wifi-log-time"] })).toContain(
      result,
    );
  }
});
test.each(serviceCases)(
  "%s reset verifies every advertised service field",
  async (menu, properties, names) => {
    const keys = Object.keys(properties);
    const inspect = ["self reset cmd", ...keys.map((k) => `child ${k} arg`)].join("\n");
    const state: Record<string, unknown> = { ...properties };
    if (menu === "/interface/wifi/easymesh") {
      state.enabled = "no";
      state["fhaul-configurations"] = ["Front 341", "Second 341"];
    } else if (
      menu === "/interface/wifi/cap" ||
      menu === "/interface/wifi/capsman" ||
      menu === "/interface/wireless/cap"
    ) {
      if (menu !== "/interface/wireless/cap") state.enabled = "no";
      for (const key of [
        "interfaces",
        "discovery-interfaces",
        "caps-man-certificate-common-names",
        "caps-man-names",
        "caps-man-addresses",
      ])
        if (key in state) state[key] = String(state[key]).replace("0db8", "db8").split(",");
      if (menu === "/interface/wireless/cap") {
        state.interfaces = [];
        state["caps-man-addresses"] = ["::ffff:192.0.2.1", "2001:db8::1"];
      }
    } else if ("interfaces" in state) state.interfaces = ["ether2", "ether3"];
    if ("allowed-addresses4" in state) {
      state["allowed-addresses4"] = ["192.0.2.0/24", "198.51.100.1/32"];
      state["allowed-addresses6"] = ["2001:db8::/64", "2001:db8:1::1/128"];
    }
    if (menu === "/ip/proxy")
      Object.assign(state, {
        "max-cache-size": "65536KiB",
        "max-fresh-time": "1d",
        port: [8081, 8082],
      });
    if (menu === "/ip/smb") state.status = "stopped";
    if (menu === "/ip/traffic-flow") state["active-flow-timeout"] = "2m";
    const read = () => {
      command
        .mockReset()
        .mockResolvedValueOnce(inspect)
        .mockResolvedValueOnce(JSON.stringify(state));
      for (const count of names) command.mockResolvedValueOnce(count);
    };
    const request = { menu, properties };
    read();
    expect(cliToolForQuery(`${menu}/reset`)).toBe(resetTool);
    const plan = JSON.parse((await run(resetTool, request)) as string);
    for (const [key, value] of Object.entries(properties)) {
      const expected =
        key === "allowed-interface-list"
          ? "[:pick $ids 0]"
          : value === false
            ? "no"
            : value === true
              ? "yes"
              : String(value);
      expect(plan.command.replaceAll('"', "")).toContain(` ${key}=${expected}`);
    }
    const changed = {
      ...state,
      [keys[0]]: typeof state[keys[0]] === "boolean" ? !state[keys[0]] : "other",
    };
    for (const [response, outcome] of [
      [state, "verified"],
      [changed, "unconfirmed"],
    ] as const) {
      read();
      command.mockResolvedValueOnce("").mockResolvedValueOnce(JSON.stringify(response));
      expect(await run(resetTool, { ...request, confirm_target: plan.confirm_target })).toContain(
        outcome,
      );
      expect(command.mock.calls[names.length + 2][0]).toBe(plan.command);
    }
  },
);

test("certificate reset verifies unordered trust services, explicit CRL checks and read-only defaults", async () => {
  const menu = "/certificate/settings",
    properties = {
      "builtin-trust-store": "logging,dns,reverse-proxy",
      "crl-download": true,
      "crl-use": true,
      "crl-store": "system",
    };
  const inspect = [
    "self reset cmd",
    ...[...Object.keys(properties), "current-defaults"].map((k) => `child ${k} arg`),
  ].join("\n");
  const read = (scope = "default") =>
    command
      .mockReset()
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce(
        JSON.stringify({
          ...properties,
          "builtin-trust-store": scope,
          "current-defaults": scope === "default" ? ["dns", "www"] : undefined,
        }),
      );
  const request = { menu, properties };
  for (const [k, v] of [
    ["current-defaults", "dns"],
    ["builtin-trust-store", "dns,dns"],
    ["builtin-trust-store", "all,logging"],
  ] as const)
    expect(await run(resetTool, { menu, properties: { ...properties, [k]: v } })).toMatch(
      /^Error:/,
    );
  expect(command).not.toHaveBeenCalled();
  for (const name of ["builtin-trust-store", "crl-download", "crl-use"]) {
    read();
    expect(
      await run(resetTool, {
        menu,
        properties: Object.fromEntries(Object.entries(properties).filter(([k]) => k !== name)),
      }),
    ).toContain(name);
  }
  read();
  const plan = JSON.parse((await run(resetTool, request)) as string);
  expect(plan.command.replaceAll('"', "")).toBe(
    "/certificate settings reset builtin-trust-store=logging,dns,reverse-proxy crl-download=yes crl-use=yes crl-store=system",
  );
  const approved = { ...request, confirm_target: plan.confirm_target };
  read("untrusted");
  expect(await run(resetTool, approved)).toContain("state changed");
  for (const [overrides, check] of [
    [{ "builtin-trust-store": "dns,reverse-proxy,logging" }, "verified"],
    [{ "builtin-trust-store": "dns,logging" }, "unconfirmed"],
    [{ "crl-use": false }, "unconfirmed"],
    [{ "crl-store": "ram" }, "unconfirmed"],
  ] as const) {
    read()
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify({ ...properties, ...overrides }));
    expect(await run(resetTool, approved)).toContain(check);
  }
});
test("cloud reset excludes VPN secrets, rejects active sessions and verifies all selected fields", async () => {
  const menu = "/ip/cloud",
    properties = {
      "ddns-enabled": "auto",
      "ddns-update-interval": "120s",
      "update-time": false,
      "back-to-home-vpn": "revoked-and-disabled",
      "vpn-prefer-relay-code": "EUR1",
    };
  const inspect = ["self reset cmd", ...Object.keys(properties).map((k) => `child ${k} arg`)].join(
    "\n",
  );
  const state = (mode: string, interval = "2m", relay = "EUR1") =>
    ["auto", interval, "false", mode, relay].map((v) => `${v.length}:${v},`).join("\n");
  const read = (mode = "revoked-and-disabled") =>
    command.mockReset().mockResolvedValueOnce(inspect).mockResolvedValueOnce(state(mode));
  const request = { menu, properties };
  read("enabled");
  expect(await run(resetTool, request)).toContain("Back To Home is active");
  expect(command).toHaveBeenCalledTimes(2);
  read();
  expect(
    await run(resetTool, {
      menu,
      properties: { "ddns-enabled": "auto", "ddns-update-interval": "120s", "update-time": false },
    }),
  ).toContain("back-to-home-vpn");
  read();
  const plan = JSON.parse((await run(resetTool, request)) as string);
  expect(plan.command).toContain('[/ip cloud get back-to-home-vpn]="revoked-and-disabled"');
  expect(plan.command.replaceAll('"', "")).toContain(
    "/ip cloud reset ddns-enabled=auto ddns-update-interval=120s update-time=no back-to-home-vpn=revoked-and-disabled vpn-prefer-relay-code=EUR1",
  );
  expect(command.mock.calls[1][0]).not.toMatch(/private-key|client-config|relay-rtts/);
  const approved = { ...request, confirm_target: plan.confirm_target };
  read("enabled");
  expect(await run(resetTool, approved)).toContain("active");
  expect(command).toHaveBeenCalledTimes(2);
  for (const [saved, result] of [
    [state("revoked-and-disabled"), "verified"],
    [state("enabled"), "unconfirmed"],
    [state("revoked-and-disabled", "none"), "unconfirmed"],
    [state("revoked-and-disabled", "2m", ""), "unconfirmed"],
  ] as const) {
    read().mockResolvedValueOnce("").mockResolvedValueOnce(saved);
    expect(await run(resetTool, approved)).toContain(result);
  }
});
test("advanced cloud reset verifies the published address policy", async () => {
  const menu = "/ip/cloud/advanced",
    properties = { "use-local-address": false };
  const read = () =>
    command
      .mockReset()
      .mockResolvedValueOnce("self reset cmd\nchild use-local-address arg")
      .mockResolvedValueOnce('{"use-local-address":true}');
  read();
  const plan = JSON.parse((await run(resetTool, { menu, properties })) as string);
  expect(plan.command).toBe("/ip cloud advanced reset use-local-address=no");
  for (const stored of [false, true]) {
    read()
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(JSON.stringify({ "use-local-address": stored }));
    expect(
      await run(resetTool, { menu, properties, confirm_target: plan.confirm_target }),
    ).toContain(stored ? "unconfirmed" : "verified");
  }
});
test.each([
  ["/interface/wireless/cap", capDefaults, { "caps-man-names": ["old"] }],
  ["/caps-man/manager", managerDefaults, { "upgrade-policy": "suggest-same-version" }],
  ["/interface/wifi/easymesh", { enabled: "no" }, { "fhaul-configurations": [] }],
] as const)(
  "%s rejects stale approvals and distinguishes defaults from leftover settings",
  async (menu, defaults, old) => {
    const request = { menu, properties: { enabled: false } };
    const spec = resetFields[menu]!;
    const inspect = [
      "self reset cmd",
      ...`${spec.values} ${spec.switches}`.split(" ").map((k) => `child ${k} arg`),
    ].join("\n");
    const read = (state: object) =>
      command
        .mockReset()
        .mockResolvedValueOnce(inspect)
        .mockResolvedValueOnce(JSON.stringify(state));
    const initial = { ...defaults, ...old };
    read(initial);
    const plan = JSON.parse((await run(resetTool, request)) as string);
    if (menu === "/interface/wifi/easymesh") {
      const projection = command.mock.calls[1]![0];
      expect(projection).toContain(":local source $state; :set state [:toarray");
      expect(projection).toContain('"fhaul-configurations"');
      expect(projection).not.toMatch(/dpp-priv|passphrase/);
    }
    const confirmed = { ...request, confirm_target: plan.confirm_target };
    read(defaults);
    expect(await run(resetTool, confirmed)).toContain("changed");
    expect(command).toHaveBeenCalledTimes(2);
    for (const [saved, result] of [
      [defaults, "verified"],
      [initial, "unconfirmed"],
    ] as const) {
      read(initial).mockResolvedValueOnce("").mockResolvedValueOnce(JSON.stringify(saved));
      expect(await run(resetTool, confirmed)).toContain(result);
    }
  },
);

test.each([
  [
    "/interface/wireless/cap",
    { "lock-to-caps-man": true, certificate: "none" },
    "requires certificate",
  ],
  ["/interface/wireless/cap", { enabled: true, interfaces: "" }, "wireless interfaces"],
  ["/caps-man/manager", { certificate: "auto" }, "ca-certificate"],
  ["/caps-man/manager", { "require-peer-certificate": true }, "CAPsMAN certificate"],
  ["/caps-man/manager", { enabled: true, "require-peer-certificate": false }, "upgrade-policy"],
  [
    "/interface/wifi/easymesh",
    { enabled: true, role: "agent", bridge: "bridge1" },
    "dpp-onboarding",
  ],
  [
    "/interface/wifi/easymesh",
    {
      enabled: true,
      role: "agent",
      bridge: "bridge1",
      "dpp-onboarding": false,
      "fhaul-configurations": "Lab",
    },
    "only on a controller",
  ],
] as const)("%s checks management dependencies before resetting", async (menu, fields, message) => {
  const spec = resetFields[menu]!;
  const inspect = [
    "self reset cmd",
    ...`${spec.values} ${spec.switches}`.split(" ").map((k) => `child ${k} arg`),
  ].join("\n");
  const current =
    menu === "/interface/wireless/cap"
      ? capDefaults
      : menu === "/caps-man/manager"
        ? managerDefaults
        : { enabled: "no" };
  command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(JSON.stringify(current));
  expect(await run(resetTool, { menu, properties: { enabled: false, ...fields } })).toContain(
    message,
  );
  expect(command).toHaveBeenCalledTimes(2);
});

test("wireless set checks contradictory certificate pairs without treating omitted keys as resets", async () => {
  const set = (menu: string, properties: Record<string, string | boolean>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  const manager = "/caps-man/manager";
  expect(await set(manager, { certificate: "auto", "ca-certificate": "none" })).toContain(
    "ca-certificate",
  );
  expect(await set(manager, { certificate: "none", "require-peer-certificate": true })).toContain(
    "needs a CAPsMAN certificate",
  );
  expect(
    await set("/interface/wireless/cap", { certificate: "none", "lock-to-caps-man": true }),
  ).toContain("requires certificate");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce(
    JSON.stringify({
      ...managerDefaults,
      certificate: "auto",
      "ca-certificate": "auto",
      "generated-certificate": "generated",
    }),
  );
  expect(await set(manager, { certificate: "auto" })).toContain("verified");
  expect(command.mock.calls[0]![0]).toBe("/caps-man manager set certificate=auto");
});

test("EasyMesh and legacy CAP validate complete names and reject addresses unsupported by wireless", async () => {
  const set = (menu: string, properties: Record<string, string>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  const cap = "/interface/wireless/cap",
    mesh = "/interface/wifi/easymesh";
  for (const addr of ["router.test", "fe80::a%ether1", "192.0.2.1,"])
    expect(await set(cap, { "caps-man-addresses": addr })).toContain("Error:");
  expect(await set(mesh, { bridge: "" })).toContain("exact");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await set(cap, { interfaces: "ether1" })).toContain("exact");
  expect(command.mock.calls[0]![0]).toContain('/interface wireless find where name="ether1"');
  expect(await set(mesh, { "fhaul-configurations": "Front 341,Sec" })).toContain("exact");
  expect(command.mock.calls[2]![0]).toContain(
    '/interface wifi configuration find where name="Sec"',
  );
  expect(command.mock.calls.some(([cmd]) => cmd.includes(" set "))).toBe(false);
});

test("WiFi reset verifies sparse overrides and binds the preview to the full manager list", async () => {
  const menu = "/interface/wifi/cap";
  const request = { menu, properties: { enabled: false } };
  const inspect =
    "self reset cmd\nchild enabled arg\nchild caps-man-names arg\nchild mld-static arg";
  const state = { enabled: "no", "caps-man-names": ["primary", "backup"], "mld-static": false };
  const read = (current: object) =>
    command
      .mockReset()
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce(JSON.stringify(current));
  read(state);
  const { confirm_target } = JSON.parse((await run(resetTool, request)) as string);
  read({ ...state, "caps-man-names": ["primary", "new"] });
  expect(await run(resetTool, { ...request, confirm_target })).toContain("state changed");
  expect(command).toHaveBeenCalledTimes(2);
  for (const [result, message] of [
    [{ enabled: "no", "current-caps-man-identity": "runtime" }, "verified"],
    [{ enabled: "no", "mld-static": false }, "unconfirmed"],
    [{ enabled: "no", "caps-man-names": [] }, "unconfirmed"],
    [{ enabled: "yes" }, "unconfirmed"],
    [{ enabled: "no", extra: "unknown" }, "unconfirmed"],
  ] as const) {
    read(state).mockResolvedValueOnce("").mockResolvedValueOnce(JSON.stringify(result));
    expect(await run(resetTool, { ...request, confirm_target })).toContain(message);
  }
});

test("WiFi management checks exact references before set and verifies removal of explicit overrides", async () => {
  const menu = "/interface/wifi/capsman";
  const input = { menu, confirm_menu: menu };
  const set = "configure_routeros_settings";
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run(set, { ...input, properties: { interfaces: "shared" } })).toContain("exact");
  expect(command).toHaveBeenCalledTimes(2);
  command.mockResolvedValueOnce("0");
  expect(await run(set, { ...input, properties: { certificate: "aut" } })).toContain("exact");
  for (const [saved, message] of [
    [{ enabled: "no", interfaces: [] }, "verified"],
    [{ enabled: "no" }, "unconfirmed"],
    [{ enabled: "no", interfaces: [], "require-peer-certificate": false }, "unconfirmed"],
  ] as const) {
    command.mockResolvedValueOnce("").mockResolvedValueOnce(JSON.stringify(saved));
    expect(
      await run(set, {
        ...input,
        properties: { interfaces: "" },
        unset: ["require-peer-certificate"],
      }),
    ).toContain(message);
  }
});

test.each([
  [
    "/interface/wifi/cap",
    { "discovery-interfaces": "none", "lock-to-caps-man": true },
    "requires certificate",
  ],
  [
    "/interface/wifi/cap",
    { "discovery-interfaces": "none", "lock-to-caps-man": false },
    "Specify certificate",
  ],
  ["/interface/wifi/capsman", { interfaces: "none" }, "require-peer-certificate"],
  ["/interface/wifi/capsman", { "require-peer-certificate": true }, "interfaces"],
] as const)(
  "WiFi reset protects management scope and trust for %s",
  async (menu, fields, issue) => {
    const properties = { enabled: true, ...fields };
    command
      .mockResolvedValueOnce(
        [
          "self reset cmd",
          ...[...Object.keys(properties), "certificate"].map((k) => `child ${k} arg`),
        ].join("\n"),
      )
      .mockResolvedValueOnce(JSON.stringify({ enabled: "no", certificate: "trusted" }));
    expect(await run(resetTool, { menu, properties })).toContain(issue);
    expect(command).toHaveBeenCalledTimes(2);
  },
);

test("changing a second allowed host invalidates bandwidth server approval", async () => {
  const [menu, properties] = serviceCases[1];
  const inspect = ["self reset cmd", ...Object.keys(properties).map((k) => `child ${k} arg`)].join(
    "\n",
  );
  const request = { menu, properties };
  for (const host of ["198.51.100.1/32", "198.51.100.2/32"])
    command
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce(
        JSON.stringify({ ...properties, "allowed-addresses4": ["192.0.2.0/24", host] }),
      );
  const plan = JSON.parse((await run(resetTool, request)) as string);
  expect(await run(resetTool, { ...request, confirm_target: plan.confirm_target })).toContain(
    "target state changed",
  );
  expect(command).toHaveBeenCalledTimes(4);
});

test.each([
  [0, { enabled: true }, "Supply interfaces"],
  [1, { enabled: false, authenticate: true }, "Specify allowed-addresses4"],
  [1, { enabled: false, authenticate: false }, "authenticate=true"],
  [2, { enabled: "auto" }, "Supply interfaces"],
  [3, { accept: true }, "Specify accept"],
  [4, { enabled: false }, "Specify auth-method"],
  [5, { enabled: true }, "enabled=false"],
  [6, { "use-radius": false, accounting: true }, "Supply default-group"],
  [7, { "use-radius": false }, "Specify use-radius"],
  [8, {}, "allowed-interface-list"],
  [9, {}, "allowed-interface-list"],
  [10, {}, "Specify enabled"],
] as const)("service reset %i rejects unsafe omissions", async (i, properties, message) => {
  const [menu, state] = serviceCases[i];
  const inspect = ["self reset cmd", ...Object.keys(state).map((k) => `child ${k} arg`)].join("\n");
  command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(JSON.stringify(state));
  expect(await run(resetTool, { menu, properties })).toContain(message);
  expect(command).toHaveBeenCalledTimes(2);
});

test.each([
  ["update_user_aaa", { default_group: "rea" }],
  ["update_smb_settings", { interfaces: "ethe" }],
  ["set_radius_incoming", { vrf: "mai" }],
  ["set_traffic_flow_settings", { interfaces: "Audit33" }],
  [
    "configure_routeros_settings",
    { menu: "/ip/socks", confirm_menu: "/ip/socks", properties: { vrf: "mai" } },
  ],
] as const)("%s rejects abbreviated service names before writing", async (name, args) => {
  command.mockResolvedValue("0");
  expect(await run(name, args)).toContain("exact existing");
  for (const [cmd] of command.mock.calls) expect(cmd).toContain("find where");
});

test.each([
  ["set_traffic_flow_settings", { active_flow_timeout: "0s" }],
  ["set_traffic_flow_settings", { inactive_flow_timeout: "1500ms" }],
  ["update_ppp_aaa", { interim_update: "4294967296s" }],
  ["update_user_aaa", { interim_update: "1500ms" }],
  ["update_bandwidth_server", { allowed_addresses6: ["2001:db8::1/64"] }],
  ["update_bandwidth_server", { allowed_addresses4: ["192.0.2.1/24"] }],
  ["update_bandwidth_server", { max_sessions: 1001 }],
  ["update_bandwidth_server", { allocate_udp_ports_from: 999 }],
  ["update_smb_settings", { comment: "" }],
] as const)("%s rejects values that cannot be stored exactly", async (name, args) => {
  await expect(run(name, args)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("zero sampling intervals and explicit empty exclusions survive direct writes", async () => {
  command.mockResolvedValue("");
  await run("update_user_aaa", { exclude_groups: "" });
  await run("set_traffic_flow_settings", { sampling_interval: 0 });
  expect(command.mock.calls[0][0]).toContain('exclude-groups=""');
  expect(command.mock.calls[2][0]).toContain("sampling-interval=0");
});

test.each([
  ["/ip/socks", { "connection-idle-timeout": "42949673s" }],
  ["/ip/proxy", { "max-fresh-time": "1500ms" }],
  ["/ip/proxy", { "max-cache-size": "1.0001M" }],
  ["/tool/bandwidth-server", { "allowed-addresses6": "2001:db8::1/64" }],
  ["/ip/traffic-flow", { "sampling-space": 4294967296 }],
] as const)(
  "%s rejects out-of-range or lossy service overrides before inspection",
  async (menu, properties) => {
    expect(await run(resetTool, { menu, properties })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
  },
);
test("reject a preview when the router returns incomplete or extra service settings", async () => {
  const menu = "/tool/mac-server/ping";
  for (const value of ["{}", '{"enabled":false,"new-control":true}', "failure: interrupted"]) {
    command.mockResolvedValueOnce("self reset cmd\nchild enabled arg").mockResolvedValueOnce(value);
    expect(await run(resetTool, { menu, properties: { enabled: false } })).toContain(
      "Cannot verify",
    );
  }
});

test("Watchdog advertises one scoped IPv6 address in its schema", () => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === "set_watchdog")!;
  const schema = z.toJSONSchema(tool.inputSchema!.watch_address!, { io: "input" });
  expect(JSON.stringify(schema)).toContain("fe80::1%ether3");
  expect(JSON.stringify(schema)).not.toContain("DHCPv6");
});
test("Watchdog keeps explicit mail clears, distinct timer resolutions and the legacy alias", async () => {
  command.mockResolvedValue("");
  await run("set_watchdog", {
    send_email_from: "",
    send_email_to: "",
    send_smtp_server: "",
    watch_address: "none",
    ping_timeout: "10s",
    no_ping_delay: "1510ms",
  });
  const cmd = command.mock.calls[0][0];
  expect(cmd).toContain('send-email-from="" send-email-to="" send-smtp-server=""');
  expect(cmd).toContain("ping-timeout=10s ping-start-after-boot=1510ms");
  await run("set_watchdog", {
    ping_start_after_boot: "42949672950ms",
    ping_timeout: "10m",
    watch_address: "fe80::1%ether3",
  });
  expect(command.mock.calls[2][0]).toContain("ping-start-after-boot=42949672950ms");
  expect(await run("set_watchdog", { no_ping_delay: "0s", ping_start_after_boot: "0s" })).toContain(
    "Choose one",
  );
});
test.each([
  ["set_watchdog", { ping_timeout: "9s" }],
  ["set_watchdog", { ping_timeout: "10.5s" }],
  ["set_watchdog", { ping_timeout: "601s" }],
  ["set_watchdog", { ping_start_after_boot: "1501ms" }],
  ["set_watchdog", { no_ping_delay: "42949672960ms" }],
  ["set_watchdog", { watch_address: "2001:db8::1,2001:db8::2" }],
  ["set_watchdog", { watch_address: "bad-address" }],
  ["add_traffic_flow_target", { dst_address: "collector.example.invalid" }],
  ["add_traffic_flow_target", { dst_address: "192.0.2.1", v9_template_timeout: "1500ms" }],
  ["add_traffic_flow_target", { dst_address: "192.0.2.1", v9_template_refresh: 4294967296 }],
] as const)("%s rejects unusable targets or lossy timers before writing", async (name, args) => {
  await expect(run(name, args)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("Watchdog recognizes omitted mail fields and requires explicit reboot and delivery controls", async () => {
  const [menu, properties] = serviceCases[11];
  const inspect = ["self reset cmd", ...Object.keys(properties).map((k) => `child ${k} arg`)].join(
    "\n",
  );
  const state = JSON.stringify({
    "watchdog-timer": true,
    "watch-address": "none",
    "automatic-supout": true,
    "auto-send-supout": false,
    "ping-timeout": "00:01:00",
    "ping-start-after-boot": "00:05:00",
  });
  const read = () => command.mockResolvedValueOnce(inspect).mockResolvedValueOnce(state);
  read();
  expect(await run(resetTool, { menu, properties: {} })).toContain("watchdog-timer");
  read();
  expect(
    await run(resetTool, {
      menu,
      properties: { ...properties, "auto-send-supout": true, "send-email-to": "" },
    }),
  ).toContain("trusted send-email-to");
  read();
  const plan = JSON.parse((await run(resetTool, { menu, properties })) as string);
  expect(plan.confirm_target).toBeTruthy();
  command
    .mockResolvedValueOnce("self reset cmd\nchild authorization arg")
    .mockResolvedValueOnce('{"authorization":true}');
  expect(await run(resetTool, { menu: serviceCases[12][0], properties: {} })).toContain(
    "Specify authorization",
  );
});
test("Flow reset binds the source family and verifies all fields against the same target", async () => {
  const menu = "/ip/traffic-flow/target",
    id = "*4",
    properties = {
      disabled: true,
      "dst-address": "192.0.2.31",
      "src-address": "0.0.0.0",
      port: 2155,
      version: "ipfix",
      "v9-template-refresh": 200,
      "v9-template-timeout": "120s",
    };
  const inspect = [
    "self reset cmd",
    "child numbers arg",
    ...Object.keys(properties).map((k) => `child ${k} arg`),
  ].join("\n");
  const read = () =>
    command
      .mockReset()
      .mockResolvedValueOnce("2001:db8::1")
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*4 X src-address=2001:db8::1 dst-address=192.0.2.3");
  expect(await run(resetTool, { menu, id, properties: { disabled: true } })).toContain(
    "Supply dst-address",
  );
  expect(command).not.toHaveBeenCalled();
  read();
  const plan = JSON.parse((await run(resetTool, { menu, id, properties })) as string);
  expect(plan.command).toContain("reset numbers=*4");
  expect(plan.command).toContain("src-address=::");
  for (const [count, result] of [
    ["1", "verified"],
    ["0", "unconfirmed"],
  ]) {
    read()
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*4 X")
      .mockResolvedValueOnce(count);
    expect(
      await run(resetTool, { menu, id, properties, confirm_target: plan.confirm_target }),
    ).toContain(result);
    const check = command.mock.calls.at(-1)![0];
    expect(check).toContain("count-only where .id=*4");
    for (const [key, value] of Object.entries(properties))
      expect(check).toContain(`and ${key}=${value === true ? "yes" : String(value)}`);
  }
});
test("Flow edits reject invalid fields or an unreadable source family", async () => {
  const menu = "/ip/traffic-flow/target",
    id = "*4";
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id, confirm_target: `${menu} ${id}`, properties });
  for (const props of [
    { "v9-template-timeout": "0s" },
    { "v9-template-refresh": 4294967296 },
    { "dst-address": "wrong" },
    { port: 0 },
  ] as const)
    expect(await edit(props)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("failure: no such item");
  expect(await edit({ "src-address": "0.0.0.0" })).toContain("Cannot verify");
  expect(command).toHaveBeenCalledTimes(1);
});

test("interface list resets cannot silently drop a name or re-enable a member", async () => {
  for (const [menu, properties, missing] of [
    ["/interface/list", {}, "name"],
    ["/interface/list/member", { interface: "ether1", list: "WAN" }, "disabled"],
  ] as const) {
    const fields = JSON.parse(
      (await run("describe_routeros_fields", { menu, operation: "reset" })) as string,
    );
    expect(fields.reset.required).toContain(missing);
    expect(await run(resetTool, { menu, id: "*A", properties })).toContain(missing);
  }
  expect(command).not.toHaveBeenCalled();
});
test("membership changes reject partial names and check both stored references", async () => {
  const menu = "/interface/list/member",
    input = { menu, id: "*A", confirm_target: `${menu} *A` };
  command.mockResolvedValueOnce("");
  expect(await run("edit_routeros_item", { ...input, properties: { list: "WA" } })).toContain(
    "exact",
  );
  expect(command.mock.calls).toHaveLength(1);
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(
    await run("edit_routeros_item", {
      ...input,
      properties: { list: "WAN", interface: "ether1", disabled: false },
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.at(-2)?.[0]).toContain("list=*F interface=*B disabled=no");
  expect(command.mock.lastCall?.[0]).toContain(
    '([:tostr $"list"]="WAN") and ([:tostr $"interface"]="ether1")',
  );
});
test("Detect Internet verifies the saved duration and rejects unsupported timers before setting", async () => {
  for (const request_interval of ["59s", "60500ms", "1d1s"])
    await expect(run("update_detect_internet", { request_interval })).rejects.toThrow();
  command.mockResolvedValueOnce("detect-interface-list: none");
  expect(await run("update_detect_internet", { request_interval: "60s" })).toContain("support");
  expect(command.mock.calls).toHaveLength(1);
  for (const value of ["1m", "2m"]) {
    command
      .mockResolvedValueOnce("request-interval: 2m")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`request-interval: ${value}`);
    expect(await run("update_detect_internet", { request_interval: "60s" })).toContain(
      value === "1m" ? "success" : "unconfirmed",
    );
  }
});
test("interface list layouts preserve exact references and native flags", async () => {
  command.mockResolvedValueOnce("*2 WAN ether1");
  await run("list_interface_list_members", {
    exact_list: "WAN",
    exact_interface: "ether1",
    dynamic: false,
    disabled: "no",
    print_mode: "detail",
    show_ids: true,
  });
  expect(command.mock.lastCall?.[0]).toBe(
    '/interface list member print detail show-ids where ([:tostr $"list"]="WAN") ([:tostr $"interface"]="ether1") !dynamic disabled=no',
  );
  expect(await run("list_interface_lists", { print_mode: "value-list", show_ids: true })).toContain(
    "omits IDs",
  );
});
