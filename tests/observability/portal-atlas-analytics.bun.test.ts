/// <reference types="bun" />
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MikrotikConfigSchema } from "../../src/config";
import { getAccessPolicy, installAccessPolicy } from "../../src/core/access";
import { getConfig, setConfig } from "../../src/core/runtime";
import { portalAtlasAnalytics } from "../../src/observability/portal-atlas-analytics";
import { ProxyUsageStore } from "../../src/observability/proxy-usage-history";
import { withAccountDb } from "../../src/proxy-portal/account-storage";

test("Atlas scopes each service independently, preserves recorded idle days, and honors the router and UTC window", async () => {
  const config = getConfig(),
    access = getAccessPolicy();
  const scratch = await mkdtemp(join(tmpdir(), "portal-atlas-analytics-")),
    db = new Database(":memory:");
  const day = 86400000,
    today = 10 * day;
  try {
    setConfig(
      MikrotikConfigSchema.parse({
        devices: { lab: {}, other: {} },
        dashboard: { dbPath: join(scratch, "events.db") },
      }),
    );
    installAccessPolicy({ enabled: true, scope: { denyTools: ["list_ovpn_sessions"] } });
    const usage = new ProxyUsageStore(db);
    const add = db.query("INSERT INTO proxy_hour VALUES(?,?,?,?,?,?,0,0,NULL)");
    add.run("lab", "socks5", today, "", 13, 70);
    add.run("lab", "socks5", today, "alice", 13, 70);
    add.run("lab", "socks5", today - day, "", 0, 0);
    add.run("other", "socks5", today, "bob", 70, 500);
    add.run("lab", "socks5", today - 7 * day, "alice", 1000, 1000);
    await withAccountDb((account) =>
      account.query("INSERT INTO portal_wg_usage VALUES('lab','alice',?,2,3)").run(today),
    );
    const result = await portalAtlasAnalytics("lab", 7, { usage }, today + 100);
    expect(result.from).toBe(today - 6 * day);
    expect(result.protocols.openvpn).toEqual({ status: "restricted", series: [] });
    expect(result.protocols.wireguard).toEqual({
      status: "measured",
      series: [{ ts: today, uploadBytes: 2, downloadBytes: 3 }],
    });
    expect(result.protocols.mtproxy).toEqual({ status: "empty", series: [] });
    expect(result.protocols.socks5.series).toEqual([
      { ts: today - day, downloadBytes: 0, uploadBytes: 0 },
      { ts: today, downloadBytes: 70, uploadBytes: 13 },
    ]);
  } finally {
    db.close();
    setConfig(config);
    installAccessPolicy(access);
    await rm(scratch, { recursive: true, force: true });
  }
});
