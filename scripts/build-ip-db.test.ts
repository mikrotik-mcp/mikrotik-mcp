import { stripANSI } from "bun";
import { expect, test } from "bun:test";
import { Trie } from "./build-ip-db";
import { countryCounts } from "./ip-db-counts";
import { formatIpCounts } from "./ip-db-log";

function city(trie: Trie) {
  return Buffer.from(
    trie.toMMDB("City", "test", (id) => ({
      country: { iso_code: id === 1 ? "DE" : "IR" },
      city: { names: { en: String(id) } },
    })),
  );
}

test("first build counts overlapping ranges once and keeps IPv6 exact", () => {
  const trie = new Trie((_, id) => id);
  const start = Buffer.alloc(16);
  trie.insert(start, Buffer.alloc(16, 255), 0);
  trie.insert(start, start, 1);
  trie.insert(start, start, 1);
  const db = city(trie);
  const counts = countryCounts(db);
  const ipv4 = 2n ** 32n - 1n;
  const ipv6 = 2n ** 128n - 2n ** 32n;
  expect(counts.get("IR")).toEqual({ ipv4, new4: ipv4, ipv6, new6: ipv6 });
  expect(counts.get("DE")).toEqual({ ipv4: 1n, new4: 1n, ipv6: 0n, new6: 0n });
  expect(countryCounts(db, db).get("IR")).toEqual({ ipv4, new4: 0n, ipv6, new6: 0n });
});

test("counts gains even when countries swap addresses and ignores city changes", () => {
  const trie = new Trie((_, id) => id);
  const ip = (n: number) => {
    const bytes = Buffer.alloc(16);
    bytes[15] = n;
    return bytes;
  };
  trie.insert(ip(0), ip(3), 0);
  trie.insert(ip(4), ip(7), 1);
  const before = city(trie);
  trie.insert(ip(1), ip(1), 1);
  trie.insert(ip(4), ip(4), 0);
  trie.insert(ip(3), ip(3), 2);
  const v6 = Buffer.alloc(16, 255);
  trie.insert(v6, v6, 1);
  const after = city(trie);
  const counts = countryCounts(after, before);
  expect(counts.get("IR")).toEqual({ ipv4: 4n, new4: 1n, ipv6: 0n, new6: 0n });
  expect(counts.get("DE")).toEqual({ ipv4: 4n, new4: 1n, ipv6: 1n, new6: 1n });
  expect(countryCounts(before, after).get("DE")).toEqual({
    ipv4: 4n,
    new4: 1n,
    ipv6: 0n,
    new6: 0n,
  });
  expect(stripANSI(formatIpCounts(counts, 32))).toContain(
    "DE · Germany\n  IPv4  1 new  ·  4 total\n  IPv6  1 new  ·  1 total",
  );
});

test("shows gains in either family and includes unchanged countries in database totals", () => {
  const counts = new Map([
    ["IR", { ipv4: 10n, new4: 1n, ipv6: 20n, new6: 0n }],
    ["DE", { ipv4: 30n, new4: 0n, ipv6: 40n, new6: 2n }],
    ["FR", { ipv4: 50n, new4: 0n, ipv6: 60n, new6: 0n }],
  ]);
  const report = stripANSI(formatIpCounts(counts, 120));
  expect(report).toContain("IR · Iran");
  expect(report).toContain("DE · Germany");
  expect(report).not.toContain("FR");
  expect(report).toEndWith(
    "Database totals\n  IPv4  1 new  ·  90 total\n  IPv6  2 new  ·  120 total",
  );
});

test("explains zero gains without a country table and preserves exact totals", () => {
  const counts = new Map([["FR", { ipv4: 50n, new4: 0n, ipv6: 2n ** 96n, new6: 0n }]]);
  const report = stripANSI(formatIpCounts(counts, 60));
  expect(report).toEqual(
    [
      "No country gained any IPv4 or IPv6 addresses since the previous build.",
      "",
      "Database totals",
      "  IPv4  0 new  ·  50 total",
      "  IPv6  0 new",
      "        79,228,162,514,264,337,593,543,950,336 total",
    ].join("\n"),
  );
});
