import { z } from "zod";
import { parseCidr, formatIp } from "../sim/ip";
const cidr = z
  .string()
  .trim()
  .max(18)
  .regex(/^[0-9.]+(?:\/\d{1,2})?$/)
  .refine((s) => !!parseCidr(s), "Invalid IPv4 range");
export const ipamInput = z.object({
  pool: cidr,
  hosts: z.number().int().min(1).max(65534),
  occupied: z.array(cidr).max(4096),
  netbox: z
    .array(z.object({ address: cidr }))
    .max(4096)
    .default([]),
});
export function planAddresses(input: z.input<typeof ipamInput>) {
  const a = ipamInput.parse(input);
  const range = (s: string) => {
    const { network: start, prefix } = parseCidr(s)!;
    return { start, end: start + 2 ** (32 - prefix), s };
  };
  const pool = range(a.pool);
  const documented = a.netbox.map((r) => r.address.split("/")[0]);
  const actual = new Set(a.occupied.map((s) => s.split("/")[0]));
  const ranges = [...a.occupied, ...documented]
    .map(range)
    .filter((r) => r.end > pool.start && r.start < pool.end)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const conflicts: string[][] = [];
  let last: ReturnType<typeof range> | undefined;
  let used = 0,
    cursor = pool.start;
  const width = a.hosts === 1 ? 1 : 2 ** Math.ceil(Math.log2(a.hosts + 2));
  const candidates: string[] = [];
  const free = (end: number) => {
    let next = Math.ceil(cursor / width) * width;
    if (width === 1 && pool.end - pool.start > 2) {
      next = Math.max(next, pool.start + 1);
      end = Math.min(end, pool.end - 1);
    }
    while (next + width <= end && candidates.length < 8) {
      candidates.push(`${formatIp(next)}/${32 - Math.log2(width)}`);
      next += width;
    }
  };
  for (const r of ranges) {
    free(r.start);
    if (last && last.end > r.start && conflicts.length < 100) conflicts.push([last.s, r.s]);
    if (!last || last.end < r.end) last = r;
    const end = Math.min(pool.end, r.end);
    used += Math.max(0, end - Math.max(cursor, r.start));
    cursor = Math.max(cursor, end);
  }
  free(pool.end);
  const expected = new Set(documented);
  return {
    used,
    total: pool.end - pool.start,
    candidates,
    overlaps: conflicts,
    onlyInNetBox: documented.filter((ip) => !actual.has(ip)),
    onlyInInventory: a.occupied.filter((s) => !expected.has(s.split("/")[0])),
  };
}
