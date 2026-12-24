import { expect, test } from "bun:test";
import { Trie } from "./build-ip-db";

test("counts unique addresses after overlapping ranges and keeps IPv6 exact", () => {
  const trie = new Trie((_, id) => id);
  const start = Buffer.alloc(16);
  const end = Buffer.alloc(16, 255);
  trie.insert(start, end, 0);
  trie.insert(start, start, 1);
  trie.insert(start, start, 1);
  expect(trie.addressCounts()).toEqual({ ipv4: 2n ** 32n, ipv6: 2n ** 128n - 2n ** 32n });
});
