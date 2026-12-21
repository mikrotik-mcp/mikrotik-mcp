import { test, expect } from "vite-plus/test";
import { analyzeDevice, actionPastTense } from "../../src/narrative/analyze";
import { renderNarrative } from "../../src/narrative/render";
import { diffNarratives, renderDiff } from "../../src/narrative/diff";

const original = `/interface wireguard
add name=wg disabled=yes
/ip service
set ssh disabled=yes
/ip route
add dst-address=0.0.0.0/0 gateway=wan
/ip firewall filter
add chain=input action=reject`;
const changed = `# 2026-04-04 11:00:00 by RouterOS 7.18.2
/system identity
set name=edge
/interface wifi capsman
set enabled=yes
/interface wifi configuration
add name=ap
/interface bridge port
add interface=ether1
/interface wireguard
add name=wg
add name=new
/interface wireguard peers
add interface=wg
/interface gre
add name=tunnel remote-address=192.0.2.1
/ip service
set ssh address=10.1.0.0/24
/interface vlan
add name=office vlan-id=12
/ip pool
add name=pool
/ip address
add interface=office address=10.1.0.1/24
add interface=guest address=10.2.0.1/24
add interface=test address=broken
/ip dhcp-server
add interface=office address-pool=pool
add interface=guest
/ip dhcp-server lease
add comment=unknown
/ip route
add dst-address=0.0.0.0/0 gateway=wan check-gateway=ping distance=2
add dst-address=0.0.0.0/1 gateway=wan
add dst-address=128.0.0.0/1
/interface pppoe-client
add name=ppp
/interface sstp-client
add name=sstp
/ip firewall nat
add chain=srcnat out-interface=wan action=src-nat to-addresses=192.0.2.2
add chain=srcnat out-interface=ppp action=src-nat
add chain=srcnat out-interface=sstp
add chain=dstnat action=netmap
add chain=dstnat action=dst-nat port=22
add chain=dstnat action=accept
/ip firewall filter
add chain=input action=accept in-interface-list=WAN dst-address-list=public dst-address=1.2.3.4 connection-nat-state=dstnat
add chain=input action=reject
/routing bgp connection
add remote-as=4200000001
add remote.as=0
/experimental feature
add name=future`;

test("a change of router role, peer count, service scope and NAT is visible in both directions", () => {
  const a = analyzeDevice(original),
    b = analyzeDevice(changed);
  expect(b.subnets).toHaveLength(2);
  expect(b.wans.map((w) => w.nat)).toContain("src-nat to 192.0.2.2");
  expect(actionPastTense("reject")).toBe("rejected");
  expect(actionPastTense("unknown")).toContain("default");
  for (const [before, after] of [
    [a, b],
    [b, a],
  ] as const) {
    const diff = renderDiff(diffNarratives(before, after));
    expect(diff).toContain("ssh");
    expect(diff).toContain("wg");
    expect(renderNarrative(after)).not.toContain("undefined");
  }
});
test("partial exports omit incomplete rows without losing the usable configuration", () => {
  const menus = [
    "interface ethernet",
    "interface vlan",
    "interface bridge port",
    "interface list member",
    "ip address",
    "ip dhcp-client",
    "ip pool",
    "ip route",
    "interface l2tp-client",
    "interface wireguard",
    "interface gre",
    "ip ipsec peer",
    "ip service",
    "ip firewall nat",
    "ip firewall filter",
  ];
  const fragment = menus
    .map((menu) => `/${menu}\nset disabled=yes\nadd comment=incomplete`)
    .join("\n");
  const report = analyzeDevice(
    `${
      fragment
    }\n/interface vlan\nadd name=broken vlan-id=x\n/ip address\nadd interface=ether2\n/interface list member\nadd interface=ether2\n/ip dhcp-client\nadd interface=wan\n/ip firewall nat\nadd chain=srcnat out-interface=other`,
  );
  expect(report.subnets).toEqual([]);
  expect(report.wans).toHaveLength(1);
  expect(report.services).toEqual([]);
  expect(report.tunnels.every((t) => t.kind === "ipsec")).toBe(true);
});
