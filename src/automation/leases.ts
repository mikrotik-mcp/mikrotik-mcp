import { openVpnUptime } from "../core/openvpn-sessions-model";
import { parseIp } from "../sim/ip";
type Row = Record<string, string>;
export function auditLeases(leases: Row[], arp: Row[], days: number) {
  const seen = new Map<string, Set<string>>();
  for (const row of [...leases, ...arp]) {
    const ip = row.address,
      mac = row["mac-address"]?.toUpperCase();
    if (
      !ip ||
      parseIp(ip) === null ||
      !mac ||
      mac === "00:00:00:00:00:00" ||
      row.flags?.includes("X")
    )
      continue;
    const owners = seen.get(ip) ?? new Set<string>();
    owners.add(mac);
    seen.set(ip, owners);
  }
  const stale = leases.flatMap((row) => {
    if (
      row.flags?.includes("D") ||
      row.flags?.includes("X") ||
      ["yes", "true"].includes(row.dynamic) ||
      row.status === "bound"
    )
      return [];
    const seconds = openVpnUptime(row["last-seen"] ?? "");
    if (seconds === null || seconds < days * 86400) return [];
    return [{ address: row.address, mac: row["mac-address"], days: Math.floor(seconds / 86400) }];
  });
  return {
    occupied: [
      ...new Set(
        [...leases, ...arp].map((r) => r.address).filter((ip) => ip && parseIp(ip) !== null),
      ),
    ],
    stale,
    conflicts: [...seen]
      .filter(([, owners]) => owners.size > 1)
      .map(([ip, owners]) => ({ ip, owners: [...owners] })),
  };
}
