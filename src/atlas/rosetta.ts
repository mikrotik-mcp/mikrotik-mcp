import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, statSync } from "node:fs";
import { chmod, copyFile, link, mkdir, mkdtemp, rm } from "node:fs/promises";
import { baseline, readSync, snapshot } from "./rosetta-releases";
import type { Archive } from "./rosetta-releases";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { getConfig } from "../core/runtime";
import { logger } from "../logger";
import { changes, releases } from "./ros-7.25.3.json";

const sha256 = "175afec27ec5eae03a6846b5454c5146419eed4f854a1baea494e88733fc3c1d";
const standalone = "bad363f8426ad3c5727cb81c39d805696f1e4a060c2d0e2ff75c8db2ca6f0f12";

function configuredLibrary() {
  const { library = process.env.MIKROTIK_ROSETTA_DB } = getConfig().atlas ?? {};
  return library;
}

export function managedLibrary() {
  const path = configuredLibrary();
  // Older dashboard versions saved the automatic seed as an explicit path.
  return path === undefined || path === snapshot(baseline);
}

export function libraryPath() {
  return managedLibrary() ? snapshot(readSync().version) : configuredLibrary();
}

async function download(stage: string, file: string, asset: Archive) {
  const archive = `https://github.com/tikoci/rosetta/releases/download/v${asset.version}/ros-help.db.gz`;
  const response = await fetch(archive, { signal: AbortSignal.timeout(300000) });
  if (!response.ok || !response.body) throw new Error(`Rosetta download HTTP ${response.status}`);
  const hash = createHash("sha256");
  async function* checked() {
    let size = 0;
    for await (const chunk of response.body!) {
      size += chunk.length;
      if (size > asset.size) throw new Error("Oversized Rosetta archive");
      hash.update(chunk);
      yield chunk;
    }
    if (size !== asset.size || hash.digest("hex") !== asset.sha256)
      throw new Error("Rosetta archive checksum mismatch");
  }
  const gzip = join(stage, "ros-help.db.gz");
  await pipeline(checked(), createWriteStream(gzip, { mode: 0o600 }));
  async function* bounded(stream: AsyncIterable<Buffer>) {
    let written = 0;
    for await (const chunk of stream) {
      written += chunk.length;
      if (written > 1024 * 1024 * 1024) throw new Error("Oversized Rosetta database");
      yield chunk;
    }
  }
  await pipeline(
    createReadStream(gzip),
    createGunzip(),
    bounded,
    createWriteStream(file, { mode: 0o600 }),
  );
}

// The two trees imported by scripts/import-rosetta-7.25.3.ts match schema_nodes exactly.
// Only materialize the release if the full sorted path digest matches that independent import.
async function extend(file: string) {
  const { Database } = await import("bun:sqlite");
  const db = new Database(file, { strict: true });
  try {
    db.run("PRAGMA trusted_schema=OFF");
    db.run("PRAGMA journal_mode=DELETE");
    if (db.query("PRAGMA quick_check").values()[0]?.[0] !== "ok")
      throw new Error("Rosetta database integrity check failed");
    for (const table of [
      "pages_fts",
      "callouts_fts",
      "dude_pages_fts",
      "video_segments_fts",
      "device_overview",
      "cliref_fields",
      "changelogs",
      "schema_nodes",
      "schema_node_presence",
    ]) {
      db.query(`SELECT * FROM ${table} LIMIT 0`).all();
    }
    const native = db
      .query(
        "SELECT 1 FROM command_versions c JOIN ros_versions v ON c.ros_version=v.version WHERE v.version='7.25.3' LIMIT 1",
      )
      .get();
    if (native) return;
    const paths = db.query("SELECT path FROM schema_nodes ORDER BY path").values().flat();
    if (
      createHash("sha256").update(paths.join("\n")).digest("hex") !==
      "de90112115a9f63119eab417dd446fddbc03e0760fd7e934bae55d3b9f136b57"
    )
      throw new Error("Rosetta command paths do not match RouterOS 7.25.3");
    db.transaction(() => {
      const insert = db.prepare(`INSERT INTO ros_versions VALUES
        ($version,$arch,$channel,$extra_packages,$extracted_at,$generated_at,$crash_paths_tested,
         $crash_paths_crashed,$completion_stats,$source_url,$_attrs,$api_transport,
         $enrichment_duration_ms,$crash_paths_safe)`);
      for (const row of releases) insert.run(row);
      db.run("INSERT INTO command_versions SELECT path,'7.25.3' FROM schema_nodes");
      db.run("INSERT INTO schema_node_presence SELECT id,'7.25.3' FROM schema_nodes");
      const log = db.prepare(`INSERT INTO changelogs
        (version,released,category,description,sort_order) VALUES ('7.25.3','2026-12-07',?,?,?)`);
      changes.forEach(([category, description], i) => log.run(category, description, i));
      db.run(
        "UPDATE db_meta SET value=(SELECT count(DISTINCT ros_version) FROM command_versions) WHERE key='command_versions_expected'",
      );
    })();
    if (db.query("PRAGMA quick_check").values()[0]?.[0] !== "ok")
      throw new Error("Rosetta database integrity check failed");
  } finally {
    db.close();
  }
}

export async function install(
  target: string,
  asset: Archive = { version: baseline, size: 104422908, sha256 },
) {
  const dir = dirname(target);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(join(dir, ".rosetta-"));
  const file = join(stage, "library.db");
  try {
    const base = join(dir, "ros-help-0.12.1.db");
    let verified = false;
    if (
      asset.version === baseline &&
      statSync(base, { throwIfNoEntry: false })?.size === 464932864
    ) {
      await copyFile(base, file);
      await chmod(file, 0o600);
      const hash = createHash("sha256");
      await pipeline(createReadStream(file), hash);
      verified = hash.digest("hex") === standalone;
    }
    if (!verified) await download(stage, file, asset);
    await extend(file);
    await chmod(file, 0o400);
    // An interrupted install never exposes a partial database or overwrites another writer.
    try {
      await link(file, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

let pending: Promise<void> | undefined;
let failed = false;

export function prepareLibrary() {
  if (!managedLibrary()) return;
  const path = snapshot(readSync().version);
  if (existsSync(path)) return;
  if (!pending) {
    failed = false;
    pending = install(path)
      .catch((error: unknown) => {
        failed = true;
        logger.warn(
          `Rosetta setup failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        pending = undefined;
      });
  }
  return pending;
}

export function libraryStatus() {
  const path = libraryPath();
  const library = !!path && existsSync(path);
  const automatic = !library && managedLibrary();
  return { library, installing: automatic && !!pending, installFailed: automatic && failed };
}
