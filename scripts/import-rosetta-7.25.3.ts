/** Build a separate Atlas database with the matching Rosetta checkout's own importers. */
import { file as bunFile } from "bun";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, linkSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const version = "7.25.3";
const root =
  "https://raw.githubusercontent.com/tikoci/restraml/4eb085f14851ee41236af122a0d7458fafaf5bcb/docs/7.25.3/extra";
const logUrl = `https://download.mikrotik.com/routeros/${version}/CHANGELOG`;

async function download(url: string, digest: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const bytes = await res.bytes();
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw new Error(`Unexpected SHA-256 for ${url}`);
  return new TextDecoder().decode(bytes);
}

const [checkout, source, output] = process.argv.slice(2);
if (!checkout || !source || !output)
  throw new Error(
    "Usage: bun scripts/import-rosetta-7.25.3.ts <trusted Rosetta checkout> <base.db> <new.db>",
  );
if (existsSync(output)) throw new Error("Choose a new output file.");
if (existsSync(`${source}-wal`) || existsSync(`${source}-journal`))
  throw new Error("Use a standalone, offline Rosetta database.");
const pkg = await bunFile(join(checkout, "package.json")).json();
if (pkg.name !== "@tikoci/rosetta" || pkg.version !== "0.12.1")
  throw new Error("Use a trusted Rosetta v0.12.1 checkout.");

// Importing the upstream changelog parser opens its default database at module load.
process.env.DB_PATH = ":memory:";
const load = (file: string) => import(pathToFileURL(resolve(checkout, "src", file)).href);
const { walk, mergeArchNodes, importSchemaNodes } = await load("extract-schema.ts");
const { parseChangelog } = await load("extract-changelogs.ts");

async function tree(arch: string, digest: string) {
  const url = `${root}/deep-inspect.${arch}.json`;
  const data = JSON.parse(await download(url, digest));
  const meta = data._meta;
  if (meta?.version !== version || meta.architecture !== arch || meta.crawlStats?.pathsFailed !== 0)
    throw new Error(`Incomplete or mismatched ${arch} command tree.`);
  const nodes: unknown[] = [];
  walk(data, "", nodes);
  return { meta, nodes, url };
}

const [x86, arm64, log] = await Promise.all([
  tree("x86", "2f47ab8b3bbfbe45eb46c3db1b769c1c75fc66fd599f3422380728b9e7782ae7"),
  tree("arm64", "f3a7b65897ca12a816311517c606a6498858cc7314d93423c1e922bb8bf200d8"),
  download(logUrl, "7c998e80f1c5f675d8b6837879c9db0fc8867e3cb7adcabc5cb79d57f76c9f2b"),
]);
const changes = parseChangelog(log, version);
if (changes.length !== 17) throw new Error("Incomplete RouterOS changelog.");

function extend(db: Database) {
  if (!db.query("SELECT 1 FROM db_meta WHERE key='release_tag' AND value='v0.12.1'").get())
    throw new Error("Expected a Rosetta v0.12.1 database.");
  if (
    db.query("SELECT 1 FROM ros_versions WHERE version=?").get(version) ||
    db.query("SELECT 1 FROM command_versions WHERE ros_version=?").get(version)
  )
    throw new Error(`Database already has ${version} data.`);
  importSchemaNodes(db, mergeArchNodes(x86.nodes, arm64.nodes), version, {
    accumulate: true,
    extraPackages: true,
    channel: "stable",
    x86Source: x86.url,
    arm64Source: arm64.url,
    x86Meta: x86.meta,
    arm64Meta: arm64.meta,
  });
  const insert = db.prepare(
    "INSERT INTO changelogs (version,released,category,is_breaking,description,sort_order) VALUES (?,?,?,?,?,?)",
  );
  for (const row of changes)
    insert.run(
      version,
      row.released,
      row.category,
      row.is_breaking,
      row.description,
      row.sort_order,
    );
  db.run(
    "UPDATE db_meta SET value=(SELECT count(DISTINCT ros_version) FROM command_versions) WHERE key='command_versions_expected'",
  );
  const count = db
    .query("SELECT count(*) FROM command_versions WHERE ros_version=?")
    .values(version)[0]?.[0];
  if (count !== 43189) throw new Error("Incomplete RouterOS command history.");
}

const stage = mkdtempSync(join(dirname(output), ".ros-import-"));
try {
  const file = join(stage, "library.db");
  copyFileSync(source, file);
  chmodSync(file, 0o600);
  const db = new Database(file, { readwrite: true });
  try {
    db.run("PRAGMA journal_mode=DELETE");
    db.run("PRAGMA foreign_keys=ON");
    db.transaction(extend)(db);
    if (db.query("PRAGMA quick_check").values()[0]?.[0] !== "ok")
      throw new Error("Rosetta database failed quick_check.");
  } finally {
    db.close();
  }
  chmodSync(file, 0o400);
  linkSync(file, output);
  process.stdout.write(
    `Created ${output} with ${changes.length} release notes for RouterOS ${version}.\n`,
  );
} finally {
  rmSync(stage, { recursive: true, force: true });
}
