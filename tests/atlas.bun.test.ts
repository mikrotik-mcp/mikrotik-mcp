import { afterAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectUpgrade, libraryInput, searchLibrary } from "../src/atlas/library";
import { filterJq } from "../src/atlas/fleet";
import {
  closeApprovals,
  openApprovals,
  checkApproval,
  decideApproval,
  listApprovals,
} from "../src/core/approvals";
import { keepass, loadInventory } from "../src/atlas/credentials";
import { MikrotikConfigSchema } from "../src/config";
import { vaultPassword } from "../src/core/managed-credentials";
import { atlasRoutes } from "../src/observability/atlas-routes";
import { getConfig, setConfig } from "../src/core/runtime";

const dir = mkdtempSync(join(tmpdir(), "atlas-"));
afterAll(() => {
  closeApprovals();
  rmSync(dir, { recursive: true, force: true });
});

test("persistent decisions survive a restart and are spent only once", async () => {
  const path = join(dir, "review.db"),
    key = "a".repeat(32);
  const policy = { enabled: true, persist: true, fourEyes: true };
  const call = {
    title: "Drop",
    tool: "remove_rule",
    requester: "alice",
    risk: "DESTRUCTIVE" as const,
    device: "east",
    args: { password: "never-write-this" },
    shownArgs: { password: "redacted" },
  };
  await openApprovals(path, key);
  try {
    expect(checkApproval(policy, call).allowed).toBe(false);
    const id = listApprovals()[0]!.id;
    closeApprovals();
    await openApprovals(path, key);
    expect(decideApproval(id, true, "reviewed", 5, Date.now(), "bob")?.status).toBe("approved");
    closeApprovals();
    await openApprovals(path, key);
    expect(checkApproval(policy, call).allowed).toBe(true);
    closeApprovals();
    await openApprovals(path, key);
    expect(checkApproval(policy, call).allowed).toBe(false);
    expect(listApprovals().find((r) => r.id === id)?.status).toBe("used");
    expect(readFileSync(path).includes("never-write-this")).toBe(false);
  } finally {
    closeApprovals();
  }
});

test("local FTS, version evidence, snapshot privacy, and browser validation share the same records", async () => {
  const path = join(dir, "library.db");
  const db = new Database(path, { create: true });
  const old = process.env.MIKROTIK_ROSETTA_DB,
    config = getConfig();
  try {
    db.exec(`CREATE TABLE pages(id INTEGER PRIMARY KEY,title TEXT,url TEXT,text TEXT,code TEXT);
  CREATE VIRTUAL TABLE pages_fts USING fts5(title,path,text,code);
  INSERT INTO pages VALUES(1,'VPN','https://example.org','WireGuard notes','sample');
  INSERT INTO pages_fts VALUES('VPN','','WireGuard notes','sample');
  CREATE TABLE ros_versions(version TEXT);
  INSERT INTO ros_versions VALUES ('7.9'),('7.10'),('7.10rc1');
  CREATE TABLE command_versions(command_path TEXT,ros_version TEXT);
  INSERT INTO command_versions VALUES('/ip/test/add','7.9'),('/ip/test/add','7.10'),('/ip/test/add/old','7.9'),('/ip/test/add/new','7.10');`);
    const query = (args: object) => searchLibrary(db, libraryInput.parse(args));
    expect(query({ section: "manual", query: "WireGuard" }).rows[0]).toMatchObject({
      title: "VPN",
    });
    expect(query({ section: "versions" }).rows.map((r) => r.version)).toEqual(["7.10", "7.9"]);
    expect(query({ section: "diff", from: "7.9", to: "7.10", query: "/ip test" }).rows).toEqual([
      { path: "/ip/test/add/new", change: "added" },
      { path: "/ip/test/add/old", change: "removed" },
    ]);
    expect(() => query({ section: "diff", from: "7.9", to: "bad" })).toThrow("version");
    const report = inspectUpgrade(
      db,
      { body: "/ip test\nadd old=secretvalue", id: "snap", rosVersion: "7.9" },
      "7.10",
    );
    expect(report.rows).toEqual([{ path: "/ip/test/add/old", change: "removed", line: 2 }]);
    expect(JSON.stringify(report)).not.toContain("secretvalue");
    const selectors = inspectUpgrade(
      db,
      {
        body: "/user set confidentialName password=secretvalue\n/ip bad=secretvalue\nadd old=1",
        id: "s",
        rosVersion: "7.9",
      },
      "7.10",
    );
    expect(selectors.unparsed).toBe(1);
    expect(JSON.stringify(selectors)).not.toMatch(/secretvalue|confidentialName/);
    process.env.MIKROTIK_ROSETTA_DB = path;
    setConfig(
      MikrotikConfigSchema.parse({
        readOnly: true,
        disableUpdateCheck: true,
        memory: { enabled: false },
      }),
    );
    const url = new URL("http://localhost/api/atlas/library");
    const request = (origin: string) =>
      atlasRoutes(
        new Request(url, {
          method: "POST",
          headers: { origin },
          body: JSON.stringify({ section: "manual", query: "WireGuard" }),
        }),
        url,
      );
    expect((await request("https://elsewhere.test"))?.status).toBe(403);
    expect(await (await request(url.origin))?.json()).toMatchObject({ rows: [{ title: "VPN" }] });
  } finally {
    db.close();
    setConfig(config);
    if (old === undefined) delete process.env.MIKROTIK_ROSETTA_DB;
    else process.env.MIKROTIK_ROSETTA_DB = old;
  }
});

test("encrypted KDBX group loads without serializing secrets or permitting retargeting", async () => {
  const k = await keepass();
  const key = "test master";
  const vault = k.Kdbx.create(new k.Credentials(k.ProtectedValue.fromString(key)), "Synthetic");
  const group = vault.createGroup(vault.getDefaultGroup(), "MikroTik");
  const entry = vault.createEntry(group);
  entry.fields.set("Title", "west");
  entry.fields.set("URL", "ssh://router.test:2222");
  entry.fields.set("UserName", "operator");
  entry.fields.set("Password", k.ProtectedValue.fromString("test-password"));
  const file = join(dir, "test.kdbx");
  writeFileSync(file, new Uint8Array(await vault.save()));
  const secret = join(dir, "secret");
  writeFileSync(secret, key);
  const env = { MIKROTIK_KEEPASS_FILE: file, MIKROTIK_KEEPASS_PASSWORD_FROM: `file:${secret}` };
  const cfg = await loadInventory(MikrotikConfigSchema.parse({}), env);
  const dc = cfg.devices.west!;
  expect(dc).toMatchObject({ username: "operator", host: "router.test", port: 2222 });
  expect(JSON.stringify(cfg)).not.toContain("test-password");
  expect(vaultPassword(dc)).toBe("test-password");
  expect(() => vaultPassword({ ...dc, host: "other" })).toThrow("binding");
  await expect(
    loadInventory(MikrotikConfigSchema.parse({ devices: { west: {} } }), env),
  ).rejects.toThrow("Duplicate");
});

test("bounded jq uses real WebAssembly for numeric sorting", async () => {
  expect(
    await filterJq([{ n: "2" }, { n: "10" }], "sort_by(.n | tonumber) | reverse | .[:1] | map(.n)"),
  ).toEqual(["10"]);
});

test("upgrade checks ignore all 7 + 6 selector and flag warnings but keep real changes", () => {
  const db = new Database(":memory:");
  try {
    db.run("CREATE TABLE command_versions(command_path TEXT,ros_version TEXT)");
    const add = db.prepare("INSERT INTO command_versions VALUES (?,?)");
    const common = [
      "/interface wireless security-profiles set [ find default=yes ] mode=dynamic-keys",
      "/ip ipsec profile set [ find default=yes ] hash-algorithm=sha256",
      "/ip service set telnet disabled=yes",
      "/interface ethernet set [find default-name=ether1] mtu=1500",
      "/ipv6 nd set [ find default=yes ] managed-address-configuration=no",
      "/system logging set 0 topics=info",
    ];
    const withRoute = [...common, "/ip route add blackhole dst-address=192.0.2.0/24"];
    for (const [command, key] of [
      ["/interface/wireless/security-profiles/set", "mode"],
      ["/ip/ipsec/profile/set", "hash-algorithm"],
      ["/ip/service/set", "disabled"],
      ["/interface/ethernet/set", "mtu"],
      ["/ipv6/nd/set", "managed-address-configuration"],
      ["/system/logging/set", "topics"],
      ["/ip/route/add", "dst-address"],
      ["/interface/wifi/set", "configuration.mode"],
    ]) {
      add.run(command, "7.25.3");
      add.run(`${command}/${key}`, "7.25.3");
    }
    add.run("/interface/ethernet/set/name", "7.25.1");
    add.run("/ip/service/set", "7.25.2");
    const inspect = (lines: string[], rosVersion: string) =>
      inspectUpgrade(db, { id: "sample", body: lines.join("\n"), rosVersion }, "7.25.3");
    expect(inspect(withRoute, "7.25.1")).toMatchObject({ checked: 14, unparsed: 0, issues: 0 });
    expect(inspect(common, "7.25.2")).toMatchObject({ checked: 12, unparsed: 0, issues: 0 });
    const report = inspect(
      [
        "/interface ethernet set [find default-name=ether1] name=private default-name=private",
        "/interface wifi set wifi1 configuration.mode=ap .typo=private",
      ],
      "7.25.1",
    );
    expect(report.rows).toEqual([
      { line: 1, path: "/interface/ethernet/set/name", change: "removed" },
      { line: 1, path: "/interface/ethernet/set/default-name", change: "unknown" },
      { line: 2, path: "/interface/wifi/set/configuration.typo", change: "unknown" },
    ]);
    expect(JSON.stringify(report)).not.toContain("private");
  } finally {
    db.close();
  }
});

const extended = process.env.MIKROTIK_TEST_ROSETTA_7253_DB;
test.skipIf(!extended)(
  "7.25.3 includes both command trees and its own changelog",
  () => {
    const db = new Database(extended!, { readonly: true });
    try {
      db.run("PRAGMA trusted_schema=OFF");
      const to = "7.25.3";
      const query = (section: string, extra = {}) =>
        searchLibrary(db, libraryInput.parse({ section, to, limit: 100, ...extra })).rows;
      expect(query("versions")).toContainEqual({ version: to });
      expect(query("changes")).toHaveLength(17);
      expect(query("diff", { from: "7.25.2" })).toEqual([]);
      const path = "/ip/firewall/filter/add/action";
      expect(query("history", { query: path })).toContainEqual({
        version: to,
        path,
        present: true,
      });
      const sources = db
        .query("SELECT arch, source_url FROM ros_versions WHERE version=? ORDER BY arch")
        .values(to);
      expect(sources).toEqual(
        ["arm64", "x86"].map((arch) => [
          arch,
          expect.stringContaining(`/7.25.3/extra/deep-inspect.${arch}.json`),
        ]),
      );
      const paths = db
        .query(
          "SELECT command_path FROM command_versions WHERE ros_version=? ORDER BY command_path",
        )
        .values(to);
      expect(paths).toHaveLength(43189);
      expect(createHash("sha256").update(paths.flat().join("\n")).digest("hex")).toBe(
        "de90112115a9f63119eab417dd446fddbc03e0760fd7e934bae55d3b9f136b57",
      );
      expect(
        db.query("SELECT count(*) FROM schema_node_presence WHERE version=?").values(to),
      ).toEqual([[paths.length]]);
      const check = inspectUpgrade(
        db,
        {
          id: "wifi",
          rosVersion: "7.25.3 (stable)",
          body: "/interface wifi set [find default-name=wifi1] configuration.mode=ap .ssid=test",
        },
        to,
      );
      expect(check).toMatchObject({ from: to, to, checked: 3, issues: 0, unparsed: 0 });
    } finally {
      db.close();
    }
  },
  30000,
);

const reference = process.env.MIKROTIK_TEST_ROSETTA_DB;
test.skipIf(!reference)(
  "Rosetta 0.12.1 serves every library section and both benchmark profiles",
  () => {
    const db = new Database(reference!, { readonly: true });
    try {
      db.run("PRAGMA trusted_schema=OFF");
      const samples: Record<string, string> = {
        hardware: "CubeSA",
        benchmarks: "hAP ax3",
        recommend: "",
        page: "1",
        diff: "/ip",
        history: "/ip/firewall/filter/add/action",
        properties: "mtu",
      };
      for (const section of libraryInput.shape.section.options) {
        const args = libraryInput.parse({
          section,
          query: samples[section] ?? "ip",
          from: "7.16",
          to: "7.20",
        });
        const { rows } = searchLibrary(db, args);
        expect(rows.length, section).toBeGreaterThan(0);
        if (section === "history")
          expect(rows.some((r) => "present" in r && r.present === true)).toBe(true);
      }
      const { rows } = searchLibrary(
        db,
        libraryInput.parse({ section: "recommend", test: "ipsec" }),
      );
      expect(rows[0]).toMatchObject({ mode: "256 tunnels", configuration: "AES-256-CBC + SHA256" });
    } finally {
      db.close();
    }
  },
  30000,
);
