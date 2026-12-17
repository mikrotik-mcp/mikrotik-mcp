import { expect, test } from "vite-plus/test";
import { capacity } from "../src/embeddings/capacity";

const GiB = 1024 ** 3;
const host = { cores: 8, idle: 7.7, available: 12 * GiB, total: 16 * GiB };
const pool = {
  limit: 4,
  busy: 0,
  warm: 0,
  loadingBytes: 0,
  modelBytes: 2 * GiB,
  ramMB: 0,
  rss: GiB,
};

test("index capacity leaves CPU for interactive work and honors the shared ceiling", () => {
  expect(capacity(host, pool)).toBe(4);
  expect(capacity(host, { ...pool, limit: 2, busy: 1 })).toBe(1);
  expect(capacity({ ...host, idle: 3.2 }, pool)).toBe(2);
  expect(capacity({ ...host, cores: 1, idle: 0 }, pool)).toBe(1);
  expect(capacity({ ...host, idle: 0 }, { ...pool, busy: 1 })).toBe(0);
});

test("cold allocations are reserved before RSS rises, while idle copies can be reused", () => {
  expect(capacity(host, { ...pool, ramMB: 5120 })).toBe(2);
  expect(capacity(host, { ...pool, ramMB: 5120, busy: 1, loadingBytes: 2 * GiB })).toBe(1);
  expect(capacity(host, { ...pool, ramMB: 5120, warm: 1 })).toBe(3);
  const low = { ...host, available: GiB };
  expect(capacity(low, pool)).toBe(1);
  expect(capacity(low, { ...pool, busy: 1, warm: 2 })).toBe(0);
  expect(capacity(host, { ...pool, busy: 1, ramMB: 512 })).toBe(0);
});
