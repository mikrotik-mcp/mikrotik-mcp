import { test, expect } from "vite-plus/test";
import { exportGraph } from "../../src/network-lab/export-graph";
import { impact } from "../../src/network-lab/impact";
test("redacted export traces a table through to an interface without copying unrelated fields", () => {
  const { nodes, skipped } = exportGraph(`/interface wireguard
add name="exit A" private-key=secret
/routing table add name=west fib
/ip route
add gateway="exit A" routing-table=west
/ip firewall mangle
add action=mark-routing new-routing-mark=west comment="secret"
add disabled=yes new-routing-mark=west
/system script add name=secret source=secret`);
  expect(skipped).toBe(2);
  expect(JSON.stringify(nodes)).not.toContain("secret");
  const report = impact.run({ nodes, changes: ["Interface · exit A"], checks: [] });
  expect(report.rows).toHaveLength(4);
  expect(report.rows.find((r) => r[0] === "Rule · L7")?.[2]).toBe("Downstream");
});
test("typed list references distinguish address families and interface groups", () => {
  const { nodes } =
    exportGraph(`/ipv6 firewall filter add dst-address-list=!regional in-interface-list=lan
/ip firewall address-list add list=regional address=192.0.2.1
/interface list member add interface=ether1 list=lan
/ipv6 route add gateway=fe80::a%ether1`);
  expect(nodes[0].requires).toEqual(["Group · lan", "IPv6 list · regional"]);
  expect(nodes[3].requires).toEqual(["Interface · ether1"]);
  expect(() => exportGraph("/system script add name=example")).toThrow("No supported");
});
