import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { executeMikrotikCommand } from "../core/connector";
import { createContext } from "../core/context";
import { getDevice } from "../core/runtime";
import { Cmd } from "../core/routeros";

type Row = Record<string, string>;
interface Entry {
  low: bigint;
  high: bigint;
  row: Row;
}
function numeric(ip: string) {
  return ipaddr
    .parse(ip)
    .toByteArray()
    .reduce((n, b) => (n << 8n) + BigInt(b), 0n);
}

export function addressInterval(address: string, family: number) {
  const parts = address.split("-");
  if (parts.length === 2 && parts.every((ip) => isIP(ip) === family)) {
    const low = numeric(parts[0]),
      high = numeric(parts[1]);
    return low <= high ? { low, high } : null;
  }
  const [ip, prefix, extra] = address.split("/");
  if (isIP(ip) !== family || extra !== undefined) return null;
  const bits = family === 4 ? 32 : 128;
  if (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > bits)) return null;
  const shift = BigInt(bits - Number(prefix ?? bits));
  const low = (numeric(ip) >> shift) << shift;
  return { low, high: low + (1n << shift) - 1n };
}

const cache = new Map<
  string,
  { device: ReturnType<typeof getDevice>; until: number; reading: Promise<Entry[]> }
>();
async function read(device: string, family: number) {
  const scope = family === 4 ? "/ip" : "/ipv6";
  const print = new Cmd(`${scope} firewall address-list print`).raw("as-value").build();
  // Serialize each row separately to avoid RouterOS string limits on large lists.
  const cmd = `:foreach row in=[${print}] do={ :put [:serialize to=json options=json.no-string-conversion value=$row] }; :put "address-list-complete"`;
  const raw = await executeMikrotikCommand(cmd, createContext(undefined, device), { maxMs: 30000 });
  const lines = raw.trim().split(/\r?\n/);
  if (lines.pop() !== "address-list-complete") throw new Error("Incomplete address list");
  const entries: Entry[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as Row;
    const interval = addressInterval(row.address, family);
    if (interval) entries.push({ ...interval, row });
  }
  return entries;
}
export async function siteAddressMatches(device: string, ips: string[]) {
  const matches: Record<string, Row[] | null> = {};
  const config = getDevice(device);
  await Promise.all(
    [4, 6].map(async (family) => {
      const addresses = ips.filter((ip) => isIP(ip) === family);
      if (!addresses.length) return;
      const key = JSON.stringify([device, family]);
      let saved = cache.get(key);
      if (!saved || saved.device !== config || saved.until <= Date.now()) {
        saved = { device: config, until: Date.now() + 60000, reading: read(device, family) };
        cache.set(key, saved);
      }
      try {
        const rows = await saved.reading;
        for (const ip of addresses) {
          const n = numeric(ip);
          matches[ip] = rows.filter((r) => r.low <= n && n <= r.high).map((r) => r.row);
        }
      } catch {
        for (const ip of addresses) matches[ip] = null;
      }
    }),
  );
  return matches;
}
