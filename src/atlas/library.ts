import type { Database } from "bun:sqlite";
import { z } from "zod";
import { libraryPath, libraryStatus, prepareLibrary } from "./rosetta";
import { normalizeSection, parseExport } from "../policy/parse";
import { compareVersions, parseVersion } from "../core/firmware-lifecycle";
import type { Snapshot } from "../snapshots/store";

export const libraryInput = z.strictObject({
  section: z.enum([
    "manual",
    "page",
    "examples",
    "warnings",
    "properties",
    "dude",
    "videos",
    "changes",
    "versions",
    "history",
    "diff",
    "hardware",
    "benchmarks",
    "recommend",
  ]),
  query: z
    .string()
    .trim()
    .max(180)
    .default("")
    .describe(
      "Search words, page ID, exact command path, or comma-separated model names or codes.",
    ),
  from: z.string().trim().max(36).optional(),
  to: z.string().trim().max(36).optional(),
  test: z.enum(["ethernet", "ipsec"]).default("ethernet"),
  packetSize: z.number().int().min(1).max(10000).default(512),
  minMbps: z.number().nonnegative().finite().default(0),
  limit: z.number().int().min(1).max(100).default(12),
  offset: z.number().int().min(0).max(2000000).default(0),
});
type Search = z.infer<typeof libraryInput>;
type Row = Record<string, string | number | null>;

export { libraryPath };

export async function withLibrary<T>(read: (db: Database) => T, path?: string | null): Promise<T> {
  if (path === undefined) {
    await prepareLibrary();
    if (libraryStatus().installFailed)
      throw new Error("Rosetta setup failed. Check the server log or connect a local file.");
    path = libraryPath();
  }
  if (!path)
    throw new Error(
      "Connect a local Rosetta SQLite file in RouterOS Atlas or set MIKROTIK_ROSETTA_DB.",
    );
  const { Database } = await import("bun:sqlite");
  const db = new Database(path, { readonly: true });
  try {
    db.run("PRAGMA query_only=ON");
    db.run("PRAGMA trusted_schema=OFF");
    return read(db);
  } finally {
    db.close();
  }
}

export function libraryVersions(db: Database) {
  return db
    .query<
      {
        version: string;
      },
      []
    >(
      "SELECT DISTINCT version FROM ros_versions v WHERE EXISTS (SELECT 1 FROM command_versions c WHERE c.ros_version=v.version)",
    )
    .all()
    .map((row) => row.version)
    .sort((a, b) => {
      const x = parseVersion(a),
        y = parseVersion(b);
      return x && y ? compareVersions(y, x) : b.localeCompare(a);
    });
}

function requireVersion(db: Database, version?: string) {
  if (
    !version ||
    !db.query("SELECT 1 FROM command_versions WHERE ros_version=? LIMIT 1").get(version)
  )
    throw new Error("Choose a version with command data from the versions list.");
  return version;
}

// Literal FTS phrases keep search punctuation out of the FTS5 grammar.
function match(query: string) {
  const words = query.match(/[\p{L}\p{N}]+/gu);
  if (!words) throw new Error("Enter search words.");
  return words.map((word) => `"${word}"`).join(" AND ");
}

const specs = `coalesce(d.product_name,o.name) model,
  coalesce(d.product_code,json_extract(o.specs_json,'$."Product code"')) code,
  o.discontinued,o.category,
  coalesce(d.architecture,json_extract(o.specs_json,'$.Architecture')) architecture,
  coalesce(d.cpu,json_extract(o.specs_json,'$.CPU')) cpu,d.cpu_cores,d.ram_mb,
  json_extract(o.specs_json,'$."Size of RAM"') ram,d.eth_gigabit,d.eth_2500,
  d.sfp_plus_ports,d.max_power_w,d.msrp_usd,d.product_url url,d.block_diagram_url diagram`;
const hardware = "device_overview o LEFT JOIN devices d ON d.id=o.device_id";

export function searchLibrary(db: Database, a: Search) {
  const q = a.query;

  function rows(sql: string, ...values: (string | number)[]) {
    const data = db
      .query<Row, (string | number)[]>(`${sql} LIMIT ? OFFSET ?`)
      .all(...values, a.limit + 1, a.offset);
    return {
      section: a.section,
      rows: data.slice(0, a.limit),
      more: data.length > a.limit,
      offset: a.offset,
    };
  }

  switch (a.section) {
    case "versions":
      return {
        section: a.section,
        rows: libraryVersions(db).map((version) => ({ version })),
        more: false,
        offset: 0,
      };
    case "manual":
    case "examples":
      return rows(
        `SELECT p.id, p.title, p.url, ${a.section === "examples" ? "substr(p.code,1,4096)" : "snippet(pages_fts,2,'','',' … ',44)"} excerpt
                   FROM pages_fts
                            JOIN pages p ON p.id = pages_fts.rowid
                   WHERE pages_fts MATCH ? ${a.section === "examples" ? "AND length(p.code)>0" : ""}
                   ORDER BY rank, p.id`,
        match(q),
      );
    case "page": {
      const page = db
        .query<Row, [number, string, string]>(
          "SELECT id,title,url,substr(text,?,12000) excerpt,length(text) characters FROM pages WHERE id=? OR title=? COLLATE NOCASE",
        )
        .get(a.offset + 1, q, q);
      return {
        section: a.section,
        rows: page ? [page] : [],
        more: Number(page?.characters) > a.offset + 12000,
        offset: a.offset,
      };
    }
    case "warnings":
      return rows(
        "SELECT p.title,p.url,c.type,substr(c.content,1,2400) excerpt FROM callouts_fts JOIN callouts c ON c.id=callouts_fts.rowid JOIN pages p ON p.id=c.page_id WHERE callouts_fts MATCH ? ORDER BY rank,c.id",
        match(q),
      );
    case "properties":
      return rows(
        `SELECT DISTINCT e.source_path menu,
                                   f.name,
                                   f.raw_type type,
                                   substr(f.description_markdown, 1, 1600) excerpt,
                                   p.url
                   FROM cliref_fields f
                            JOIN cliref_entries e ON e.id = f.entry_id
                            JOIN cliref_pages p ON p.id = e.page_id
                            JOIN cliref_trees t ON t.manual_version = p.manual_version AND t.is_default = 1
                   WHERE instr(lower(f.name), lower(?)) > 0
                   UNION
                   SELECT p.title, f.name, f.type, substr(f.description, 1, 1600), p.url
                   FROM properties f
                            JOIN pages p ON p.id = f.page_id
                   WHERE instr(lower(f.name), lower(?)) > 0
                   ORDER BY 2, 1`,
        q,
        q,
      );
    case "dude":
      return rows(
        "SELECT p.title,p.wayback_url url,snippet(dude_pages_fts,-1,'','',' … ',48) excerpt FROM dude_pages_fts JOIN dude_pages p ON p.id=dude_pages_fts.rowid WHERE dude_pages_fts MATCH ? ORDER BY rank,p.id",
        match(q),
      );
    case "videos":
      return rows(
        "SELECT v.title,s.chapter_title chapter,s.start_s seconds,v.url||'&t='||cast(s.start_s as integer)||'s' url,snippet(video_segments_fts,1,'','',' … ',52) excerpt FROM video_segments_fts JOIN video_segments s ON s.id=video_segments_fts.rowid JOIN videos v ON v.id=s.video_id WHERE video_segments_fts MATCH ? ORDER BY rank,s.id",
        match(q),
      );
    case "changes":
      return rows(
        "SELECT version,released,category,is_breaking,description excerpt FROM changelogs WHERE (?='' OR instr(lower(description||' '||category),lower(?))>0) AND (?='' OR version=?) ORDER BY released DESC,id",
        q,
        q,
        a.to ?? "",
        a.to ?? "",
      );
    case "history": {
      if (!q) throw new Error("Enter a command path.");
      const path = normalizeSection(q);
      const found = new Set(
        db
          .query<
            {
              ros_version: string;
            },
            [string]
          >("SELECT ros_version FROM command_versions WHERE command_path=?")
          .all(path)
          .map((r) => r.ros_version),
      );
      return {
        section: a.section,
        rows: libraryVersions(db).map((version) => ({
          version,
          path,
          present: found.has(version),
        })),
        more: false,
        offset: 0,
      };
    }
    case "diff": {
      const from = requireVersion(db, a.from),
        to = requireVersion(db, a.to);
      if (from === to) throw new Error("Choose two different versions.");
      const prefix = q ? normalizeSection(q) : "";
      return rows(
        `SELECT command_path path, CASE WHEN min(ros_version) = ? THEN 'added' ELSE 'removed' END change
                   FROM command_versions
                   WHERE ros_version IN (?, ?)
                     AND (command_path = ? OR instr(command_path, ?) = 1)
                   GROUP BY command_path
                   HAVING count(distinct ros_version) = 1
                   ORDER BY path`,
        to,
        from,
        to,
        prefix,
        `${prefix}/`,
      );
    }
    case "hardware":
    case "benchmarks":
    case "recommend": {
      const names = q
        .split(",")
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
      if (names.length > 6) throw new Error("Compare up to six models.");
      const lookup = `(instr(lower(coalesce(d.product_name,'')||' '||o.name||' '||coalesce(d.product_code,json_extract(o.specs_json,'$."Product code"'),'')),?)>0
      OR EXISTS (SELECT 1 FROM device_aliases a WHERE a.rosetta_device_id=o.rosetta_device_id AND a.alias=?))`;
      const where = names.length ? `(${names.map(() => lookup).join(" OR ")})` : "1";
      const args = names.flatMap((n) => [n, n]);
      if (a.section === "hardware")
        return rows(`SELECT ${specs} FROM ${hardware} WHERE ${where} ORDER BY model`, ...args);
      const recommend = a.section === "recommend";
      return rows(
        `SELECT ${specs}, t.test_type,t.mode,t.configuration,t.packet_size,t.throughput_mbps,t.throughput_kpps
         FROM ${hardware} JOIN device_test_results t ON t.device_id=d.id
         WHERE ${where} AND t.test_type=? AND t.packet_size=? AND t.throughput_mbps>=?
         ${recommend ? "AND t.mode=? AND t.configuration=? AND coalesce(o.discontinued,0)=0 ORDER BY d.msrp_usd IS NULL,d.msrp_usd,t.throughput_mbps DESC" : "ORDER BY model,t.mode,t.configuration"},d.id`,
        ...args,
        a.test,
        a.packetSize,
        a.minMbps,
        ...(recommend
          ? a.test === "ipsec"
            ? ["256 tunnels", "AES-256-CBC + SHA256"]
            : ["Routing", "25 ip filter rules"]
          : []),
      );
    }
  }
}

export function inspectUpgrade(
  db: Database,
  snapshot: Pick<Snapshot, "id" | "body" | "rosVersion">,
  target: string,
  source?: string,
) {
  const from = requireVersion(db, source ?? snapshot.rosVersion?.split(" ")[0]),
    to = requireVersion(db, target);
  const model = parseExport(snapshot.body);
  const lines = new Map<string, number>();
  let unparsed = model.unparsed.length;
  for (const section of model.sections) {
    if (!/^\/[\w.-]+(?:\/[\w.-]+)*$/.test(section.path)) {
      unparsed += section.records.length;
      continue;
    }
    for (const record of section.records) {
      const command = `${section.path}/${record.op}`;
      if (!lines.has(command)) lines.set(command, record.line);
      for (const key of record.assignedKeys) {
        if (!/^[\w.-]+$/.test(key)) continue;
        const path = `${command}/${key}`;
        if (!lines.has(path)) lines.set(path, record.line);
      }
    }
  }
  const lookup = db.query("SELECT 1 FROM command_versions WHERE ros_version=? AND command_path=?");
  const issues = [];
  for (const [path, line] of lines) {
    if (!lookup.get(to, path))
      issues.push({ line, path, change: lookup.get(from, path) ? "removed" : "unknown" });
  }
  return {
    snapshot: snapshot.id,
    from,
    to,
    checked: lines.size,
    unparsed,
    issues: issues.length,
    rows: issues.slice(0, 100),
    note: "Path presence only. Unknown paths, package and hardware support, syntax and values need manual review.",
  };
}
