import { createHash } from "node:crypto";
import { telegramResourceName } from "../src/proxy-portal/telegram-accounting";
import { expect, it } from "vite-plus/test";
import { parseMtproxyUsage } from "../src/mtproxy/service";

const device = "test-router";
const name = "حصه";
const id = `um-${createHash("sha256").update(device).digest("hex").slice(0, 12)}-${Buffer.from(
  name,
).toString("base64url")}`;
const prefix =
  'telemt_uptime_seconds 100.5\ntelemt_telemetry_user_enabled 1\ntelemt_telemetry_user_series_users{family="stats",status="suppressed"} 0\n';
const fixture = `${prefix}telemt_telemetry_user_series_users{family="stats",status="emitted"} 2\n${[
  `telemt_user_connections_total{user="${id}"} 9`,
  `telemt_user_connections_current{user="${id}"} 2`,
  `telemt_user_octets_from_client_total{user="${id}"} 214`,
  `telemt_user_octets_to_client_total{user="${id}"} 623`,
  'telemt_user_connections_total{user="other"} 41',
].join("\n")}`;
it("takes actual per-account Telemt counters only for this router", () => {
  expect(parseMtproxyUsage(device, fixture)).toEqual({
    uptimeMs: 100500,
    users: [
      {
        username: name,
        connections: 9,
        activeConnections: 2,
        uploadBytes: 214,
        downloadBytes: 623,
      },
    ],
  });
  expect(parseMtproxyUsage("other", fixture).users).toEqual([]);
  expect(
    parseMtproxyUsage(
      device,
      `${prefix}telemt_telemetry_user_series_users{family="stats",status="emitted"} 0`,
    ).users,
  ).toEqual([]);
});
it("distinguishes a truncated or disabled exporter from an idle source", () => {
  for (const sample of [
    fixture.replace('suppressed"} 0', 'suppressed"} 12'),
    "not found",
    fixture.replace("_user_enabled 1", "_user_enabled 0"),
    fixture.replace(" 214", " ???"),
    fixture.replaceAll(`user="${id}"`, `account="${id}"`),
  ])
    expect(() => parseMtproxyUsage(device, sample)).toThrow();
});

it("portal resource names preserve the public device namespace across upgrades", () => {
  const id = "124c9fc1-eeef-419e-8eb9-deadbeef0001";
  expect(telegramResourceName("home", id)).toBe(`pa-4ea140588150-${id}`);
  expect(telegramResourceName("other", id)).not.toBe(telegramResourceName("home", id));
  expect(() => telegramResourceName("", id)).toThrow("Missing device key");
});
