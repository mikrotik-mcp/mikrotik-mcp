import { Reader } from "maxmind";
import type { CityResponse } from "maxmind";

export type CountryCounts = { ipv4: bigint; new4: bigint; ipv6: bigint; new6: bigint };

// Mirror Trie.toMMDB's node layout. Decode each distinct city only once via MaxMind.
function cityTree(bytes: Buffer) {
  const reader = new Reader<CityResponse>(bytes);
  const { nodeCount, nodeByteSize, ipVersion, databaseType } = reader.metadata;
  if (ipVersion !== 6 || !databaseType.endsWith("City"))
    throw new Error("Expected a dual-stack City MMDB");
  const countries = new Map<number, string>();
  function child(node: number, side: number) {
    if (node >= nodeCount) return node;
    const offset = node * nodeByteSize;
    if (nodeByteSize === 8) return bytes.readUInt32BE(offset + side * 4);
    if (nodeByteSize === 6) return bytes.readUIntBE(offset + side * 3, 3);
    const high = side ? bytes[offset + 3] & 15 : bytes[offset + 3] >> 4;
    return high * 0x1000000 + bytes.readUIntBE(offset + side * 4, 3);
  }
  function country(node: number, address: Buffer) {
    if (node === nodeCount) return;
    let code = countries.get(node);
    if (!code) {
      const ip = address.toString("hex").match(/.{4}/g)!.join(":");
      code = reader.get(ip)?.country?.iso_code;
      if (!code) throw new Error(`Missing country for ${ip}`);
      countries.set(node, code);
    }
    return code;
  }
  return { nodeCount, child, country };
}

export function countryCounts(current: Buffer, previous?: Buffer) {
  const now = cityTree(current);
  const old = previous && cityTree(previous);
  const counts = new Map<string, CountryCounts>();
  const address = Buffer.alloc(16);

  // Split until both databases agree on the prefix boundaries, even if only one changed.
  function visit(node: number, prior: number, depth: number, zeroPrefix: boolean) {
    if (node === now.nodeCount) return;
    if (node < now.nodeCount || (old && prior < old.nodeCount)) {
      if (depth >= 128) throw new Error("Invalid MMDB tree depth");
      const byte = depth >> 3;
      const mask = 128 >> (depth % 8);
      visit(now.child(node, 0), old?.child(prior, 0) ?? 0, depth + 1, zeroPrefix);
      address[byte] |= mask;
      visit(now.child(node, 1), old?.child(prior, 1) ?? 0, depth + 1, zeroPrefix && depth >= 96);
      address[byte] &= ~mask;
      return;
    }
    const code = now.country(node, address)!;
    let row = counts.get(code);
    if (!row) {
      row = { ipv4: 0n, new4: 0n, ipv6: 0n, new6: 0n };
      counts.set(code, row);
    }
    // IPv4 occupies ::/96, including when a single leaf spans both families.
    const size = 1n << BigInt(128 - depth);
    const v4 = zeroPrefix ? 1n << BigInt(Math.min(128 - depth, 32)) : 0n;
    row.ipv4 += v4;
    row.ipv6 += size - v4;
    if (code !== old?.country(prior, address)) {
      row.new4 += v4;
      row.new6 += size - v4;
    }
  }
  visit(0, 0, 0, true);
  return counts;
}
