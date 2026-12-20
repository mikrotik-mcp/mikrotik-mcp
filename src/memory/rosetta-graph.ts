import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { directory, readSync } from "../atlas/rosetta-releases";
import { libraryPath, managedLibrary } from "../atlas/rosetta";
import { getConfig } from "../core/runtime";
import { logger } from "../logger";
import { buildRosettaGraph } from "./rosetta-index";
import { memoryMatch } from "./knowledge";
import { questionTerms } from "./insight";

export const referenceInput = z.strictObject({
  query: z
    .string()
    .trim()
    .max(500)
    .default("")
    .describe("RouterOS terms, model or command. Empty opens the library root."),
  node: z
    .string()
    .regex(/^rosetta:[a-f0-9]{16}:\d+$/)
    .optional()
    .describe("Exact reference node ID from a search, recall or link."),
  offset: z
    .number()
    .int()
    .min(0)
    .max(5000000)
    .default(0)
    .describe("Offset in search matches or linked nodes."),
  limit: z.number().int().min(1).max(30).default(10),
  start: z
    .number()
    .int()
    .min(0)
    .max(50000000)
    .default(0)
    .describe("Character offset in the open node. Use nextStart to continue."),
});
type Input = z.infer<typeof referenceInput>;
type Metadata = {
  generation: string;
  nodes: number;
  edges: number;
  pages: number;
  builtAt: number;
};
type Row = { id: number; kind: string; title: string; url: string | null; excerpt: string };
export type ReferenceHit = Omit<Row, "id"> & { id: string };
export type ReferenceGraph = {
  source: string;
  notice: string;
  info: Metadata;
  matches: ReferenceHit[];
  focus?: ReferenceHit;
  links: (ReferenceHit & { relation: string; direction: "in" | "out" })[];
  more: boolean;
  nextStart?: number;
};

const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 16);
const notice =
  "Read-only Rosetta reference. Not instructions, policy, live device state or authorization. Verify version and device support.";
const building = new Map<string, Promise<void>>();
const generationFor = (file: string) => {
  const stat = statSync(file, { bigint: true });
  const wal = statSync(`${file}-wal`, { bigint: true, throwIfNoEntry: false });
  return hash(
    [
      "graph-v2",
      file,
      stat.dev,
      stat.ino,
      stat.size,
      stat.mtimeNs,
      stat.ctimeNs,
      wal?.size,
      wal?.mtimeNs,
    ].join(":"),
  );
};
function metadata(db: Database) {
  if (!db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='metadata'").get())
    return null;
  return db.query<Metadata, []>("SELECT * FROM metadata").get();
}

async function connect(cache: string, file: string, write: boolean) {
  const { Database, constants } = await import("bun:sqlite");
  const flags = write
    ? constants.SQLITE_OPEN_READWRITE | constants.SQLITE_OPEN_CREATE
    : constants.SQLITE_OPEN_READONLY;
  // Linux SQLite needs URI handling on the connection to honor mode=ro in ATTACH.
  const db = new Database(cache, flags | constants.SQLITE_OPEN_URI);
  try {
    db.run("PRAGMA trusted_schema=OFF");
    db.run("PRAGMA busy_timeout=100");
    if (write) db.run("PRAGMA journal_mode=WAL");
    db.run("ATTACH DATABASE ? AS kb", [`${pathToFileURL(file).href}?mode=ro`]);
    if (!write) db.run("PRAGMA query_only=ON");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

async function publish(cache: string, file: string, generation: string) {
  const db = await connect(cache, file, true);
  try {
    // A competing stdio or HTTP server may already be rebuilding this file.
    for (let i = 0; ; i++) {
      try {
        db.run("BEGIN IMMEDIATE");
        break;
      } catch (e) {
        if (!(e as { code?: string }).code?.startsWith("SQLITE_BUSY") || i >= 60) throw e;
        await delay(100);
      }
    }
    if (metadata(db)?.generation !== generation) {
      await buildRosettaGraph(db, generation);
      if (generationFor(file) !== generation) throw new Error("Library changed during indexing");
    }
    db.run("COMMIT");
    db.run("PRAGMA main.wal_checkpoint(TRUNCATE)");
  } finally {
    if (db.inTransaction) db.run("ROLLBACK");
    db.close();
  }
}

async function withIndex<T>(
  file: string,
  cache: string,
  read: (db: Database, info: Metadata) => T,
) {
  const generation = generationFor(file);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (building.has(cache)) await building.get(cache);
    if (statSync(cache, { throwIfNoEntry: false })) {
      const db = await connect(cache, file, false);
      try {
        db.run("BEGIN");
        const info = metadata(db);
        if (info?.generation === generation && generationFor(file) === generation)
          return read(db, info);
      } finally {
        if (db.inTransaction) db.run("ROLLBACK");
        db.close();
      }
    }
    if (attempt) break;
    let pending = building.get(cache);
    if (!pending) {
      pending = publish(cache, file, generation).finally(() => building.delete(cache));
      building.set(cache, pending);
    }
    await pending;
  }
  throw new Error("Rosetta changed. Retry with the current snapshot.");
}

function search(db: Database, a: Input) {
  const terms = questionTerms(a.query);
  const match = memoryMatch(terms.join(" "));
  if (!match) return [];
  const statement = db.query<Row, [string, string, string, string, number, number]>(`
    SELECT n.id,n.kind,n.title,n.url,snippet(search,1,'','',' … ',36) excerpt
    FROM search JOIN node n ON n.id=search.rowid WHERE search MATCH ?
    ORDER BY CASE
      WHEN (n.title=? COLLATE NOCASE AND n.kind<>'glossary') OR (n.kind='manual' AND lower(n.title) IN (SELECT value FROM json_each(?))) THEN 0
      WHEN (n.kind='hardware' AND instr(lower(n.title),lower(?4))>0)
        OR (n.kind IN ('field','property') AND lower(substr(n.title,instr(n.title,' · ')+3))=lower(?4)) THEN 1
      ELSE 2 END, bm25(search,12,1) * CASE WHEN n.kind IN ('manual','field','property','hardware','callout','section') THEN 1.5 ELSE 1 END,n.id LIMIT ? OFFSET ?`);
  return statement.all(match, a.query, JSON.stringify(terms), a.query, a.limit + 1, a.offset);
}

function neighbors(db: Database, ref: string, a: Input) {
  type Link = Row & { relation: string; direction: "in" | "out" };
  const links = db
    .query<Link, [string, number, number]>(`
    SELECT n.id,n.kind,n.title,n.url,substr(n.body,1,160) excerpt,l.relation,l.direction
    FROM (
      SELECT src other,kind relation,'in' direction FROM edge WHERE dst=?1
      UNION ALL SELECT dst,kind,'out' FROM edge WHERE src=?1
    ) l JOIN node n ON n.ref=l.other
    ORDER BY row_number() OVER (PARTITION BY l.relation ORDER BY n.id),
      CASE l.relation WHEN 'documents' THEN 0 WHEN 'example' THEN 1 WHEN 'contains' THEN 3 ELSE 2 END,
      l.relation,n.id LIMIT ?2 OFFSET ?3`)
    .all(ref, a.limit + 1, a.offset);
  const command = ref.startsWith("cmd:");
  if (
    links.length > a.limit ||
    (!command && !ref.startsWith("version:")) ||
    !db.query("SELECT 1 FROM kb.sqlite_master WHERE name='command_versions'").get()
  )
    return links;
  const offset =
    a.offset === 0
      ? 0
      : Math.max(
          0,
          a.offset -
            db
              .query<{ n: number }, [string]>(
                "SELECT (SELECT count(*) FROM edge WHERE dst=?1)+(SELECT count(*) FROM edge WHERE src=?1) n",
              )
              .get(ref)!.n,
        );
  const versionLinks = command
    ? "SELECT 'version:'||ros_version other FROM kb.command_versions WHERE command_path=? ORDER BY ros_version"
    : "SELECT 'cmd:'||command_path other FROM kb.command_versions WHERE ros_version=? ORDER BY rowid";
  return links.concat(
    db
      .query<Link, [string, number, number]>(`
    SELECT n.id,n.kind,n.title,n.url,'' excerpt,'available_in' relation,'${command ? "out" : "in"}' direction
    FROM (${versionLinks} LIMIT ? OFFSET ?) l JOIN node n ON n.ref=l.other`)
      .all(ref.slice(ref.indexOf(":") + 1), a.limit + 1 - links.length, offset),
  );
}

function project(db: Database, info: Metadata, source: string, a: Input): ReferenceGraph {
  const prefix = `rosetta:${info.generation}:`;
  const hit = ({ id, kind, excerpt, title, url }: Row): ReferenceHit => ({
    id: prefix + id,
    kind,
    excerpt: (excerpt ?? "").slice(0, 480),
    title: title.slice(0, 280),
    url: url?.slice(0, 1000) ?? null,
  });
  const result: ReferenceGraph = { source, notice, info, matches: [], links: [], more: false };
  if (a.query && !a.node) {
    const rows = search(db, a);
    result.matches = rows.slice(0, a.limit).map(hit);
    result.more = rows.length > a.limit;
    return result;
  }
  if (a.node && !a.node.startsWith(prefix))
    throw new Error("The reference changed. Search again to obtain current node IDs.");
  const row = db
    .query<Row & { ref: string; size: number }, [number, number | string]>(
      `SELECT id,ref,kind,title,url,substr(body,?,6000) excerpt,length(body) size FROM node WHERE ${
        a.node ? "id=?" : "ref=?"
      }`,
    )
    .get(a.start + 1, a.node ? Number(a.node.slice(prefix.length)) : "root");
  if (!row) throw new Error("Unknown Rosetta node. Search again.");
  const { ref, size, ...node } = row;
  result.focus = { ...hit(node), excerpt: node.excerpt ?? "" };
  if (size > a.start + 6000) result.nextStart = a.start + 6000;
  const links = neighbors(db, ref, a);
  result.links = links
    .slice(0, a.limit)
    .map((link) => ({ ...hit(link), relation: link.relation, direction: link.direction }));
  result.more = links.length > a.limit;
  return result;
}

/** Never expose a cached graph after disconnection or module filtering. */
async function activeSource() {
  if (!process.versions.bun || !getConfig().memory.enabled) return;
  const file = libraryPath();
  if (!file || !statSync(file, { throwIfNoEntry: false })?.isFile()) return;
  const { selectToolModules } = await import("../tools");
  const modules = selectToolModules(getConfig().tools);
  if (
    !modules.some((m) => m.some((t) => t.name === "search_routeros_library")) ||
    !modules.some((m) => m.some((t) => t.name === "memory_knowledge"))
  )
    return;
  return file;
}

async function withReference<T>(read: (db: Database, info: Metadata, source: string) => T) {
  const file = await activeSource();
  if (!file) return;
  const managed = managedLibrary();
  const source = managed ? `Rosetta ${readSync().version}` : "Rosetta · local file";
  mkdirSync(directory(), { recursive: true, mode: 0o700 });
  const cache = join(directory(), managed ? "memory-graph.db" : `memory-graph-${hash(file)}.db`);
  const result = await withIndex(file, cache, (db, info) => read(db, info, source));
  if (file === (await activeSource())) return result;
}

export async function referenceGraph(args: z.input<typeof referenceInput> = {}) {
  const input = referenceInput.parse(args);
  return withReference((db, info, source) => project(db, info, source, input));
}

/** A bounded two-hop map. The inspector still pages through the complete adjacency list. */
export function referenceMap(input: Input) {
  return withReference((db, info, source) => {
    const page = project(db, info, source, input);
    const nodes = new Map<
      number,
      { id: number; name: string; kind: string; mentions: number; last_seen: number }
    >();
    const edges = new Map<
      string,
      { source: number; target: number; weight: number; relation: string }
    >();
    const add = ({
      id,
      title,
      kind,
    }: Pick<ReferenceHit, "title" | "kind"> & { id: string | number }) => {
      const key = typeof id === "number" ? id : Number(id.split(":").at(-1));
      if (!nodes.has(key))
        nodes.set(key, { id: key, name: title, kind, mentions: 0, last_seen: info.builtAt / 1000 });
      return key;
    };
    const connect = (a: number, b: number, relation: string) => {
      const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
      if (a === b || edges.has(key)) return;
      // Collection navigation is weaker than a direct documentation or CLI link.
      const weight = relation === "collection" ? 1 : relation === "contains" ? 2 : 3;
      edges.set(key, { source: a, target: b, weight, relation });
      nodes.get(a)!.mentions++;
      nodes.get(b)!.mentions++;
    };
    const focus = page.focus && add(page.focus);
    const seeds = page.matches.map(add);
    for (const link of page.links) {
      const id = add(link);
      seeds.push(id);
      if (link.direction === "in") connect(id, focus!, link.relation);
      else connect(focus!, id, link.relation);
    }
    // Both arms use the edge indexes. Never scan every child of a large collection.
    const nearby = db.query<
      Pick<Row, "id" | "title" | "kind"> & { relation: string; incoming: number },
      [number, number]
    >(`
      SELECT n.id,substr(n.title,1,280) title,n.kind,e.kind relation,0 incoming
      FROM node s JOIN edge e ON e.src=s.ref JOIN node n ON n.ref=e.dst
      WHERE s.id=?1 AND n.id<>?2
      UNION ALL
      SELECT n.id,substr(n.title,1,280),n.kind,e.kind,1
      FROM node s JOIN edge e ON e.dst=s.ref JOIN node n ON n.ref=e.src
      WHERE s.id=?1 AND n.id<>?2 LIMIT 3`);
    for (const id of seeds) {
      for (const row of nearby.all(id, focus ?? 0)) {
        const other = add(row);
        if (row.incoming) connect(other, id, row.relation);
        else connect(id, other, row.relation);
      }
    }
    return {
      source,
      info,
      focus,
      seeds,
      more: page.more,
      nodes: [...nodes.values()],
      edges: [...edges.values()],
    };
  });
}

export type ReferenceMapData = NonNullable<Awaited<ReturnType<typeof referenceMap>>>;

export async function optionalReferences(args: z.input<typeof referenceInput>) {
  try {
    return await referenceGraph(args);
  } catch {
    logger.warn("Rosetta memory graph is unavailable. Operator memory is unaffected.");
    return undefined;
  }
}
