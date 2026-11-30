import ipaddr from "ipaddr.js";
function valid(ip: string, family: number) {
  return family === 4 ? ipaddr.IPv4.isValidFourPartDecimal(ip) : ipaddr.IPv6.isValid(ip);
}
export function numeric(ip: string) {
  return ipaddr
    .parse(ip)
    .toByteArray()
    .reduce((n, b) => (n << 8n) + BigInt(b), 0n);
}

export function addressInterval(address: string, family: number) {
  const parts = address.split("-");
  if (parts.length === 2 && parts.every((ip) => valid(ip, family))) {
    const low = numeric(parts[0]),
      high = numeric(parts[1]);
    return low <= high ? { low, high } : null;
  }
  const [ip, prefix, extra] = address.split("/");
  if (!valid(ip, family) || extra !== undefined) return null;
  const bits = family === 4 ? 32 : 128;
  if (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > bits)) return null;
  const shift = BigInt(bits - Number(prefix ?? bits));
  const low = (numeric(ip) >> shift) << shift;
  return { low, high: low + (1n << shift) - 1n };
}
