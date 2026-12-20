import type { Database } from "bun:sqlite";
import { setImmediate } from "node:timers/promises";

// One writer transaction publishes nodes, edges, full text and provenance together.
// The attached Rosetta snapshot is read-only. Never index operator facts here.
export async function buildRosettaGraph(db: Database, generation: string) {
  const has = (table: string) =>
    !!db.query("SELECT 1 FROM kb.sqlite_master WHERE type='table' AND name=?").get(table);
  const nodes = (sql: string) => db.run(`INSERT INTO node(ref,kind,title,body,url) ${sql}`);
  const edges = (sql: string) => db.run(`INSERT OR IGNORE INTO edge(src,kind,dst) ${sql}`);
  if (!has("pages") || !db.query("SELECT 1 FROM kb.pages LIMIT 1").get())
    throw new Error("Missing Rosetta manual");

  db.run(`
    DROP TABLE IF EXISTS search;
    DROP TABLE IF EXISTS edge;
    DROP TABLE IF EXISTS node;
    DROP TABLE IF EXISTS metadata;
    CREATE TABLE metadata(generation TEXT, nodes INTEGER, edges INTEGER, pages INTEGER, builtAt INTEGER);
    CREATE TABLE node(id INTEGER PRIMARY KEY, ref TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT, url TEXT);
    CREATE TABLE edge(src TEXT, kind TEXT, dst TEXT, PRIMARY KEY(src,kind,dst)) WITHOUT ROWID;
    CREATE VIRTUAL TABLE search USING fts5(title, body, content='node', content_rowid='id');
  `);
  nodes("SELECT 'page:'||id,'manual',title,text,url FROM kb.pages");
  nodes(
    "SELECT 'code:'||id,'example',title||' · examples',code,url FROM kb.pages WHERE length(trim(code))>0",
  );
  edges("SELECT 'page:'||id,'example','code:'||id FROM kb.pages WHERE length(trim(code))>0");
  edges(`SELECT 'page:'||p.id,'chapter','page:'||c.id FROM kb.pages c JOIN kb.pages p
    ON p.path=substr(c.path,1,length(c.path)-length(c.slug)-3) WHERE p.id<>c.id`);
  if (has("sections")) {
    nodes(`SELECT 'section:'||s.id,'section',p.title||' · '||s.heading,
      coalesce(s.text,'')||char(10)||coalesce(s.code,''),p.url FROM kb.sections s JOIN kb.pages p ON p.id=s.page_id`);
    edges("SELECT 'page:'||page_id,'section','section:'||id FROM kb.sections");
  }
  if (has("callouts")) {
    nodes(`SELECT 'note:'||c.id,'callout',p.title||' · '||c.type,c.content,p.url
      FROM kb.callouts c JOIN kb.pages p ON p.id=c.page_id`);
    edges("SELECT 'page:'||page_id,'callout','note:'||id FROM kb.callouts");
  }
  if (has("properties")) {
    nodes(`SELECT 'property:'||f.id,'property',p.title||' · '||f.name,
      coalesce(f.type,'')||char(10)||coalesce(f.description,''),p.url
      FROM kb.properties f JOIN kb.pages p ON p.id=f.page_id`);
    edges("SELECT 'page:'||page_id,'property','property:'||id FROM kb.properties");
  }
  if (has("page_tables")) {
    nodes(`SELECT 'table:'||t.id,'table',p.title||' · '||t.source_heading,t.raw_markdown,p.url
      FROM kb.page_tables t JOIN kb.pages p ON p.id=t.page_id`);
    edges("SELECT 'page:'||page_id,'table','table:'||id FROM kb.page_tables");
  }
  if (has("glossary"))
    nodes(`SELECT 'term:'||id,'glossary',term,
    concat_ws(char(10),definition,aliases,category,search_hint),NULL FROM kb.glossary`);
  await setImmediate();

  if (has("commands")) {
    nodes(`SELECT 'cmd:'||c.path,'command',c.path,c.description,p.url
      FROM kb.commands c LEFT JOIN kb.pages p ON p.id=c.page_id`);
    edges(
      "SELECT 'page:'||page_id,'documents','cmd:'||path FROM kb.commands WHERE page_id IS NOT NULL",
    );
    await setImmediate();
    edges(`SELECT 'cmd:'||c.parent_path,'child','cmd:'||c.path FROM kb.commands c
      JOIN kb.commands p ON p.path=c.parent_path`);
  }
  if (has("schema_nodes")) {
    db.run(`UPDATE node SET body=concat_ws(char(10),body,s.desc_raw,s.data_type,s.enum_values,
      'Min '||s.range_min,'Max '||s.range_max,'Max length '||s.max_length,
      'Architecture '||s._arch,'Package '||s._package)
      FROM kb.schema_nodes s WHERE node.ref='cmd:'||s.path`);
  }
  if (has("cliref_pages")) {
    // All editions include flags, types and fields. Only the default edition also gets individual field nodes.
    nodes(
      `SELECT 'cli:'||id,'cli',toc_name||' · '||manual_version,source_markdown,url FROM kb.cliref_pages`,
    );
    db.run(`INSERT OR IGNORE INTO node(ref,kind,title,body,url)
      SELECT 'cmd:/'||e.source_path,'command','/'||e.source_path,e.description_markdown,p.url
      FROM kb.cliref_entries e JOIN kb.cliref_pages p ON p.id=e.page_id
      JOIN kb.cliref_trees t ON t.manual_version=p.manual_version ORDER BY t.is_default DESC,e.id`);
    edges("SELECT 'cmd:/'||source_path,'cli','cli:'||page_id FROM kb.cliref_entries");
    if (has("cliref_standard")) {
      nodes(`SELECT 'standard:'||s.id,'standard',s.section||' · '||s.name||' · '||s.manual_version,
        s.description_markdown,t.base_url FROM kb.cliref_standard s JOIN kb.cliref_trees t USING(manual_version)`);
    }
  }
  if (has("cliref_fields")) {
    nodes(`SELECT 'field:'||f.id,'field','/'||e.source_path||' · '||f.name,
      coalesce(f.raw_type,'')||char(10)||coalesce(f.description_markdown,''),p.url
      FROM kb.cliref_fields f JOIN kb.cliref_entries e ON e.id=f.entry_id
      JOIN kb.cliref_pages p ON p.id=e.page_id JOIN kb.cliref_trees t ON t.manual_version=p.manual_version WHERE t.is_default=1`);
    edges(`SELECT 'cmd:/'||e.source_path,'field',n.ref FROM kb.cliref_fields f
      JOIN kb.cliref_entries e ON e.id=f.entry_id JOIN node n ON n.ref='field:'||f.id`);
  }
  if (has("command_versions")) {
    // Use the original indexed membership table for the millions of version edges.
    // Walk distinct paths in short batches, including commands absent from the latest tree.
    let after = "";
    for (;;) {
      const paths = db
        .query<{ path: string }, [string]>(`WITH RECURSIVE paths(path) AS (
        SELECT min(command_path) FROM kb.command_versions WHERE command_path>?
        UNION ALL SELECT (SELECT min(command_path) FROM kb.command_versions WHERE command_path>paths.path)
        FROM paths WHERE path IS NOT NULL LIMIT 1000)
        SELECT path FROM paths WHERE path IS NOT NULL`)
        .all(after);
      const add = db.query(
        "INSERT OR IGNORE INTO node(ref,kind,title) VALUES('cmd:'||?1,'command',?1)",
      );
      for (const { path } of paths) add.run(path);
      if (paths.length < 1000) break;
      after = paths[paths.length - 1].path;
      await setImmediate();
    }
    nodes("SELECT DISTINCT 'version:'||version,'release',version,NULL,NULL FROM kb.ros_versions");
  }
  if (has("changelogs")) {
    db.run(`INSERT OR IGNORE INTO node(ref,kind,title)
      SELECT 'version:'||version,'release',version FROM kb.changelogs WHERE version IS NOT NULL`);
    nodes(
      "SELECT 'change:'||id,'change',version||' · '||category,description,NULL FROM kb.changelogs",
    );
    edges("SELECT 'version:'||version,'change','change:'||id FROM kb.changelogs");
  }
  await setImmediate();
  if (has("hardware_catalog")) {
    nodes(`SELECT 'model:'||h.id,'hardware',coalesce(d.product_name,h.name),
      coalesce(d.product_code,'')||char(10)||coalesce(h.specs_json,'')||char(10)||coalesce(d.block_diagram_url,''),d.product_url
      FROM kb.hardware_catalog h LEFT JOIN kb.devices d ON d.id=h.device_id`);
    if (has("device_aliases"))
      db.run(`UPDATE node SET body=concat_ws(char(10),body,a.names) FROM (
        SELECT h.id,group_concat(d.alias,' ') names FROM kb.hardware_catalog h
        JOIN kb.device_aliases d USING(rosetta_device_id) GROUP BY h.id) a WHERE node.ref='model:'||a.id`);
    nodes(`SELECT 'test:'||r.id,'benchmark',d.product_name||' · '||r.test_type||' · '||r.packet_size||' B',
      json_object('mode',r.mode,'configuration',r.configuration,'Mbps',r.throughput_mbps,'kpps',r.throughput_kpps),d.product_url
      FROM kb.device_test_results r JOIN kb.devices d ON d.id=r.device_id`);
    edges(`SELECT 'model:'||h.id,'benchmark','test:'||r.id FROM kb.hardware_catalog h
      JOIN kb.device_test_results r ON r.device_id=h.device_id`);
  }
  if (has("dude_pages"))
    nodes(
      "SELECT 'dude:'||id,'dude',title,coalesce(text,'')||char(10)||coalesce(code,''),wayback_url FROM kb.dude_pages",
    );
  if (has("dude_images")) {
    nodes(`SELECT 'figure:'||id,'figure',filename,concat_ws(char(10),alt_text,caption),
      coalesce(wayback_url,original_url) FROM kb.dude_images`);
    edges("SELECT 'dude:'||page_id,'figure','figure:'||id FROM kb.dude_images");
  }
  if (has("skills")) {
    nodes(
      `SELECT 'guide:'||id,'guide',name,concat_ws(char(10),description,content),source_url FROM kb.skills`,
    );
    if (has("skill_references")) {
      nodes(`SELECT 'ref:'||r.id,'reference',s.name||' · '||r.filename,r.content,s.source_url
        FROM kb.skill_references r JOIN kb.skills s ON s.id=r.skill_id`);
      edges("SELECT 'guide:'||skill_id,'reference','ref:'||id FROM kb.skill_references");
    }
  }
  if (has("videos")) {
    nodes("SELECT 'video:'||id,'video',title,description,url FROM kb.videos");
    nodes(`SELECT 'clip:'||s.id,'transcript',v.title||' · '||coalesce(s.chapter_title,'')||' @ '||cast(s.start_s AS INTEGER)||'s',
      s.transcript,v.url||'&t='||cast(s.start_s AS INTEGER)||'s' FROM kb.video_segments s JOIN kb.videos v ON v.id=s.video_id`);
    edges("SELECT 'video:'||video_id,'transcript','clip:'||id FROM kb.video_segments");
  }
  await setImmediate();
  db.run(
    "DELETE FROM edge WHERE src NOT IN (SELECT ref FROM node) OR dst NOT IN (SELECT ref FROM node)",
  );
  db.run("CREATE INDEX incoming ON edge(dst,kind,src)");
  // Every collection is reachable from the root, including stand-alone archive articles.
  db.run(`INSERT INTO node(ref,kind,title)
    SELECT DISTINCT 'collection:'||kind,'collection',kind FROM node`);
  edges("SELECT 'collection:'||kind,'contains',ref FROM node WHERE kind<>'collection'");
  nodes("SELECT 'root','library','MikroTik Rosetta','RouterOS reference collections',NULL");
  edges("SELECT 'root','collection',ref FROM node WHERE kind='collection'");
  const { count } = db.query<{ count: number }, []>("SELECT count(*) count FROM node").get()!;
  for (let start = 1; start <= count; start += 1000) {
    db.run(
      "INSERT INTO search(rowid,title,body) SELECT id,title,body FROM node WHERE id>=? AND id<?",
      [start, start + 1000],
    );
    await setImmediate();
  }
  const links = has("command_versions")
    ? db.query<{ n: number }, []>("SELECT count(*) n FROM kb.command_versions").get()!.n
    : 0;
  db.run(
    `INSERT INTO metadata SELECT ?,?,(SELECT count(*) FROM edge)+?,(SELECT count(*) FROM kb.pages),?`,
    [generation, count, links, Date.now()],
  );
}
