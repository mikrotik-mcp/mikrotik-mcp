import ipaddr from "ipaddr.js";
export function contains(cidr: string, address: string) {
  try {
    const target = ipaddr.parse(address);
    if (!cidr.includes("/"))
      return ipaddr.parse(cidr).toNormalizedString() === target.toNormalizedString();
    const [network, bits] = ipaddr.parseCIDR(cidr);
    return target.kind() === network.kind() && target.match(network, bits);
  } catch {
    return false;
  }
}
