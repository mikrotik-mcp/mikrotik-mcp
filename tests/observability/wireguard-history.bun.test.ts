/// <reference types="bun" />
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { WireguardHistory } from "../../src/observability/wireguard-history";

test("WireGuard counts consecutive deltas per peer and router, excluding resets and sampling gaps", () => {
  const history = new WireguardHistory(new Database(":memory:"));
  const at = Date.UTC(2026, 11, 20);
  const record = (minute: number, rx: number, tx: number) =>
    history.record("home", at + minute * 60000, [{ id: "a", managed: false, rx, tx }]);
  record(0, 100, 200);
  record(1, 111, 225);
  record(2, 0, 0);
  record(3, 3, 7);
  record(20, 999, 999);
  record(61, 1100, 1100);
  record(62, 1150, 1151);
  const end = at + 62 * 60000;
  expect(history.read("home", "a", 1, false, end).series).toEqual([
    { bucket: at, rx: 14, tx: 32, samples: 2 },
    { bucket: at + 3600000, rx: 50, tx: 51, samples: 1 },
  ]);
  expect(history.read("home", "a", 7, false, end).series).toEqual([
    { bucket: at, rx: 64, tx: 83, samples: 3 },
  ]);
  expect(history.read("other", "a", 7, false, end).series).toEqual([]);
  expect(history.read("home", "b", 7, false, end).series).toEqual([]);
  expect(history.read("home", "a", 7, true, end).series).toEqual([]);
  record(31 * 1440, 1200, 1200);
  expect(history.read("home", "a", 7, false, end).series).toEqual([]);
  history.close();
});
