import { expect, test } from "vite-plus/test";
import { buildModel } from "../../src/sim/model";
import { tracePacket } from "../../src/sim/trace";
import type { SimPacket } from "../../src/sim/firewall";

const packet: SimPacket = {
  srcAddress: "192.0.2.10",
  dstAddress: "203.0.113.10",
  protocol: "tcp",
  srcPort: 50000,
  dstPort: 8080,
  inInterface: "lan",
  connectionState: "new",
};
const config = `/ip address
add address=192.0.2.1/24 interface=lan
add address=198.51.100.1/24 interface=wan
/ip route
add dst-address=0.0.0.0/0 gateway=198.51.100.2
`;
function trace(extra: string, p = packet) {
  return tracePacket({ model: buildModel(config + extra), packet: p });
}

test("redirect translates the destination port before input filtering", () => {
  const result = trace(`/ip firewall nat
add chain=dstnat action=redirect protocol=tcp dst-port=8080 to-ports=3128
/ip firewall filter
add chain=input action=accept protocol=tcp dst-port=3128
add chain=input action=drop
`);
  expect(result.path).toBe("input");
  expect(result.verdict).toBe("accept");
});
test("redirect port ranges cannot be resolved from the export alone", () => {
  expect(
    trace(`/ip firewall nat
add chain=dstnat action=redirect protocol=tcp dst-port=8080 to-ports=3128-3130
`).verdict,
  ).toBe("unknown");
});
