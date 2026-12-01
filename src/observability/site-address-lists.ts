import { isIP } from "node:net";
import { addressInterval, numeric } from "../core/address-interval";
import { executeMikrotikCommand } from "../core/connector";
import { createContext } from "../core/context";
import { getDevice } from "../core/runtime";
import { Cmd } from "../core/routeros";

export { addressInterval };

type Row = Record<string, string>;
interface Entry {
  low: bigint;
  high: bigint;
  row: Row;
}
const cache = new Map<
  string,
  { device: ReturnType<typeof getDevice>; until: number; reading: Promise<Entry[]> }
>();
export async function readAddressListRows(device: string, family: number) {
  const scope = family === 4 ? "/ip" : "/ipv6";
  const print = new Cmd(`${scope} firewall address-list print`).raw("as-value").build();
  // Serialize each row separately to avoid RouterOS string limits on large lists.
  const cmd = `:foreach row in=[${print}] do={ :put [:serialize to=json options=json.no-string-conversion value=$row] }; :put "address-list-complete"`;
  const raw = await executeMikrotikCommand(cmd, createContext(undefined, device), { maxMs: 30000 });
  const lines = raw.trim().split(/\r?\n/);
  if (lines.pop() !== "address-list-complete") throw new Error("Incomplete address list");
  const rows: Row[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as Row;
    rows.push(row);
  }
  return rows;
}
export function siteAddressEntries(device: string, family: number) {
  const config = getDevice(device);
  const key = JSON.stringify([device, family]);
  let saved = cache.get(key);
  if (!saved || saved.device !== config || saved.until <= Date.now()) {
    saved = {
      device: config,
      until: Date.now() + 60000,
      reading: readAddressListRows(device, family).then((rows) =>
        rows.flatMap((row) => {
          const interval = addressInterval(row.address, family);
          return interval ? [{ ...interval, row }] : [];
        }),
      ),
    };
    cache.set(key, saved);
  }
  return saved.reading;
}
export async function siteAddressMatches(device: string, ips: string[]) {
  const matches: Record<string, Row[] | null> = {};

  await Promise.all(
    [4, 6].map(async (family) => {
      const addresses = ips.filter((ip) => isIP(ip) === family);
      if (!addresses.length) return;
      try {
        const rows = await siteAddressEntries(device, family);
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

export function invalidateAddressLists(device: string, family: number) {
  cache.delete(JSON.stringify([device, family]));
}
