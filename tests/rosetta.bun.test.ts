import { afterEach, beforeEach, expect, spyOn, test, mock } from "bun:test";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import { libraryPath, libraryVersions, withLibrary } from "../src/atlas/library";
import { libraryStatus, prepareLibrary } from "../src/atlas/rosetta";
import { configureLibrarySync, knowledgeUpdates } from "../src/atlas/rosetta-sync";
import { readSync, saveSync, snapshot } from "../src/atlas/rosetta-releases";
import { atlasRoutes } from "../src/observability/atlas-routes";

const previous = getConfig();
const env = process.env.MIKROTIK_ROSETTA_DB;
let home: string;
let dir: string;
const target = "ros-help-0.12.1-7.25.3.db";

beforeEach(() => {
  home = mkdtempSync(join(os.tmpdir(), "rosetta-test-"));
  dir = join(home, ".mikrotik-mcp");
  spyOn(os, "homedir").mockReturnValue(home);
  delete process.env.MIKROTIK_ROSETTA_DB;
  setConfig(MikrotikConfigSchema.parse({}));
  expect(libraryPath()).toBe(join(dir, target));
});

afterEach(async () => {
  await configureLibrarySync(false);
  mock.restore();
  if (env === undefined) delete process.env.MIKROTIK_ROSETTA_DB;
  else process.env.MIKROTIK_ROSETTA_DB = env;
  setConfig(previous);
  rmSync(home, { recursive: true, force: true });
});

test("explicit paths and a saved disconnect suppress automatic installation", async () => {
  const request = spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  process.env.MIKROTIK_ROSETTA_DB = join(home, "environment.db");
  expect(libraryPath()).toBe(process.env.MIKROTIK_ROSETTA_DB);
  await prepareLibrary();
  for (const library of [join(home, "selected.db"), null]) {
    setConfig(MikrotikConfigSchema.parse({ atlas: { library } }));
    await prepareLibrary();
    await configureLibrarySync(true);
    expect(knowledgeUpdates()).toEqual({ managed: false });
    expect(libraryPath()).toBe(library);
    expect(libraryStatus()).toEqual({ library: false, installing: false, installFailed: false });
  }
  await expect(withLibrary(libraryVersions)).rejects.toThrow("Connect a local Rosetta");
  expect(request).not.toHaveBeenCalled();
  expect(readdirSync(home)).toEqual([]);
});

test("startup and a first read share one download and never publish a partial file", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValue(new Response("truncated"));
  const startup = prepareLibrary();
  expect(prepareLibrary()).toBe(startup);
  expect(libraryStatus().installing).toBe(true);
  await expect(withLibrary(libraryVersions)).rejects.toThrow("Rosetta setup failed");
  await startup;
  expect(request).toHaveBeenCalledTimes(1);
  expect(libraryStatus()).toEqual({ library: false, installing: false, installFailed: true });
  expect(readdirSync(dir)).toEqual([]);
  request.mockResolvedValue(new Response(null, { status: 503 }));
  await prepareLibrary();
  expect(request).toHaveBeenCalledTimes(2);
  expect(readdirSync(dir)).toEqual([]);
});

test("a persisted library works without network access or configuration changes", async () => {
  const request = spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  mkdirSync(dir);
  const path = join(dir, target);
  const db = new Database(path, { create: true });
  db.exec(`CREATE TABLE ros_versions(version);
    INSERT INTO ros_versions VALUES ('7.25.3');
    CREATE TABLE command_versions(ros_version);
    INSERT INTO command_versions VALUES ('7.25.3');`);
  db.close();
  const before = readFileSync(path);
  await prepareLibrary();
  expect(libraryStatus()).toEqual({ library: true, installing: false, installFailed: false });
  expect(await withLibrary(libraryVersions)).toEqual(["7.25.3"]);
  expect(readFileSync(path)).toEqual(before);
  expect(getConfig().atlas).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

const base = process.env.MIKROTIK_TEST_ROSETTA_DB;
test.skipIf(!base)(
  "the verified standalone release upgrades offline without editing the source",
  async () => {
    const request = spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    mkdirSync(dir);
    const original = join(dir, "ros-help-0.12.1.db");
    copyFileSync(base!, original);
    const before = statSync(original);
    await prepareLibrary();
    expect(await withLibrary(libraryVersions)).toContain("7.25.3");
    expect(await withLibrary(libraryVersions, original)).not.toContain("7.25.3");
    expect(statSync(original).mtimeMs).toBe(before.mtimeMs);
    expect(statSync(join(dir, target)).mode & 0o777).toBe(0o400);
    expect(readdirSync(dir).sort()).toEqual([target, "ros-help-0.12.1.db"]);
    expect(request).not.toHaveBeenCalled();
  },
  30000,
);

function fixture(file: string, updated = false) {
  const db = new Database(file, { create: true });
  try {
    db.exec(`
      CREATE TABLE pages(path TEXT PRIMARY KEY, title TEXT, text TEXT, code TEXT);
      CREATE TABLE ros_versions(version TEXT);
      CREATE TABLE command_versions(command_path TEXT,ros_version TEXT);
      INSERT INTO ros_versions VALUES ('7.25.3');
      INSERT INTO command_versions VALUES ('/queue', '7.25.3');
      INSERT INTO pages VALUES ('one > net','DHCP','Same',NULL);
      INSERT INTO pages VALUES ('two > net','Queues','Text', '/queue');
    `);
    for (const name of [
      "pages_fts",
      "callouts_fts",
      "dude_pages_fts",
      "video_segments_fts",
      "device_overview",
      "cliref_fields",
      "changelogs",
      "schema_nodes",
      "schema_node_presence",
    ])
      db.exec(`CREATE TABLE ${name} (id INTEGER)`);
    if (updated)
      db.exec(`
      UPDATE pages SET code='/queue print' WHERE title='Queues';
      INSERT INTO pages VALUES ('vpn','WireGuard','New',NULL);
    `);
    else db.exec("INSERT INTO pages VALUES ('old','Legacy','Old',NULL)");
  } finally {
    db.close();
  }
}

function release(version: string, bytes = Buffer.from("data")) {
  return {
    tag_name: `v${version}`,
    draft: false,
    prerelease: false,
    published_at: "2026-12-01T10:00:00Z",
    body: `Release ${version}`,
    assets: [
      {
        name: "ros-help.db.gz",
        digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
        size: bytes.length,
      },
    ],
  };
}

test("daily sync verifies one new snapshot, counts stable releases and compares actual manual paths", async () => {
  mkdirSync(dir);
  const old = join(dir, target);
  fixture(old);
  const original = readFileSync(old);
  setConfig(MikrotikConfigSchema.parse({ atlas: { library: old } }));
  const next = join(home, "new.db");
  fixture(next, true);
  const bytes = gzipSync(readFileSync(next));
  const feed = [
    release("0.12.2"),
    release("0.12.1"),
    release("0.12.10", bytes),
    { ...release("0.13.0"), draft: true },
    { ...release("0.12.11"), prerelease: true },
    release("0.12.11-next.1"),
  ];
  const pending = Promise.withResolvers<Response>();
  const downloading = Promise.withResolvers<void>();
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(feed))
    .mockImplementationOnce(
      Object.assign(
        () => {
          downloading.resolve();
          return pending.promise;
        },
        { preconnect: fetch.preconnect },
      ),
    );
  const first = configureLibrarySync(true);
  expect(configureLibrarySync(true)).toBe(first);
  await Promise.race([downloading.promise, first]);
  expect(knowledgeUpdates()).toMatchObject({
    managed: true,
    available: 2,
    syncing: true,
    version: "0.12.1",
  });
  expect(libraryPath()).toBe(old);
  pending.resolve(new Response(bytes));
  await first;
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][0]).toBe(
    "https://github.com/tikoci/rosetta/releases/download/v0.12.10/ros-help.db.gz",
  );
  expect(readFileSync(old)).toEqual(original);
  expect(libraryPath()).toBe(snapshot("0.12.10"));
  expect(statSync(libraryPath()!).mode & 0o777).toBe(0o400);
  expect(await withLibrary(libraryVersions)).toContain("7.25.3");
  const url = new URL("http://localhost/api/atlas/updates");
  expect(await (await atlasRoutes(new Request(url), url))?.json()).toMatchObject({
    managed: true,
    available: 0,
    version: "0.12.10",
    syncing: false,
    installed: {
      count: 2,
      from: "0.12.1",
      added: { count: 1, titles: ["WireGuard"] },
      edited: { count: 1, titles: ["Queues"] },
      removed: { count: 1, titles: ["Legacy"] },
    },
  });
  const state = readSync();
  expect(state.nextCheck - state.checkedAt).toBeGreaterThanOrEqual(86400000);
  await configureLibrarySync(false);
  await configureLibrarySync(true);
  expect(request).toHaveBeenCalledTimes(2);
  saveSync({ ...state, nextCheck: Date.now() - 1 });
  request.mockResolvedValueOnce(Response.json(feed));
  await configureLibrarySync(true);
  expect(request).toHaveBeenCalledTimes(3);
  expect(readSync().installed).toEqual(state.installed);
});

test("daily sync preserves the last snapshot and pending release when validation or GitHub fails", async () => {
  mkdirSync(dir);
  fixture(join(dir, target));
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json([release("0.12.2")]))
    .mockResolvedValueOnce(new Response("fake"));
  await configureLibrarySync(true);
  const failed = readSync();
  expect(failed.version).toBe("0.12.1");
  expect(failed.available).toBe(1);
  expect(failed.error).toContain("verified");
  expect(failed.nextCheck - Date.now()).toBeGreaterThan(3500000);
  expect(readdirSync(join(dir, "rosetta"))).not.toContain(".sync");
  expect(libraryPath()).toBe(join(dir, target));
  expect(await withLibrary(libraryVersions)).toContain("7.25.3");
  saveSync({ ...failed, nextCheck: 0 });
  request.mockRejectedValueOnce(new Error("offline"));
  await configureLibrarySync(true);
  expect(readSync()).toMatchObject({
    available: 1,
    version: failed.version,
    checkedAt: failed.checkedAt,
    releases: failed.releases,
  });
  expect(readSync().error).toContain("GitHub");
});

test("daily sync waits for other MCP instances and recovers abandoned staging", async () => {
  const root = join(dir, "rosetta");
  mkdirSync(join(root, ".sync"), { recursive: true });
  fixture(join(dir, target));
  const db = new Database(join(root, "sync.lock"), { create: true });
  const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json([release("0.12.1")]),
  );
  try {
    db.run("BEGIN IMMEDIATE");
    await configureLibrarySync(true);
    expect(request).not.toHaveBeenCalled();
    expect(readdirSync(root)).toContain(".sync");
  } finally {
    db.close();
  }
  await configureLibrarySync(true);
  expect(request).toHaveBeenCalledTimes(1);
  expect(readdirSync(root)).not.toContain(".sync");
  expect(readSync().available).toBe(0);
});
