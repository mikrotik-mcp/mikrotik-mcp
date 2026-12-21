import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { buildRosettaGraph } from "../../src/memory/rosetta-index";

test("indexes removed commands across batch boundaries and drops dangling manual links", async () => {
  const db = new Database(":memory:");
  try {
    db.run("ATTACH ':memory:' AS kb");
    await expect(buildRosettaGraph(db, "empty")).rejects.toThrow("Missing Rosetta manual");
    db.run(`
 CREATE TABLE kb.pages(id INTEGER PRIMARY KEY,title,slug,path,text,code,url);
 INSERT INTO kb.pages VALUES(1,'VPN','vpn','docs > vpn','Setup','/demo print','https://example.test');
 CREATE TABLE kb.sections(id,page_id,heading,text,code);
 INSERT INTO kb.sections VALUES(2,1,'Tunnel','wireguard',NULL),(3,99,'Missing','lost',NULL);
 CREATE TABLE kb.callouts(id,page_id,type,content);
 INSERT INTO kb.callouts VALUES(4,1,'warning','check settings');
 CREATE TABLE kb.properties(id,page_id,name,type,description);
 INSERT INTO kb.properties VALUES(5,1,'port','number','UDP');
 CREATE TABLE kb.commands(path TEXT PRIMARY KEY,description,page_id,parent_path);
 INSERT INTO kb.commands VALUES('/demo','current',1,NULL),('/demo child','child',1,'/demo');
 CREATE TABLE kb.ros_versions(version);
 INSERT INTO kb.ros_versions VALUES('7.1');
 CREATE TABLE kb.command_versions(command_path TEXT PRIMARY KEY,ros_version);
 WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<1001)
 INSERT INTO kb.command_versions SELECT printf('/retired%04d',i),'7.1' FROM seq;
 CREATE TABLE kb.changelogs(id,version,category,description);
 INSERT INTO kb.changelogs VALUES(1,'7.1','vpn','changed defaults');
 CREATE TABLE kb.videos(id,title,description,url);
 INSERT INTO kb.videos VALUES(1,'VPN training','video','https://example.test?v=1');
 CREATE TABLE kb.video_segments(id,video_id,chapter_title,start_s,transcript);
 INSERT INTO kb.video_segments VALUES(6,1,'Tunnel',10.7,'wireguard');
 `);
    await buildRosettaGraph(db, "first");
    expect(
      db
        .query("SELECT generation,pages,nodes=(SELECT count(*) FROM node) AS valid FROM metadata")
        .get(),
    ).toEqual({ generation: "first", pages: 1, valid: 1 });
    expect(db.query("SELECT ref FROM node WHERE title='/retired1001'").get()).toEqual({
      ref: "cmd:/retired1001",
    });
    expect(db.query("SELECT dst FROM edge WHERE dst='section:3'").get()).toBeNull();
    expect(db.query("SELECT dst FROM edge WHERE src='cmd:/demo' AND kind='child'").get()).toEqual({
      dst: "cmd:/demo child",
    });
    expect(
      db
        .query(
          "SELECT ref FROM node JOIN search ON node.id=search.rowid WHERE search MATCH 'wireguard' ORDER BY ref",
        )
        .all(),
    ).toEqual([{ ref: "clip:6" }, { ref: "section:2" }]);
    db.run("DELETE FROM kb.command_versions");
    await buildRosettaGraph(db, "second");
    expect(db.query("SELECT generation FROM metadata").all()).toEqual([{ generation: "second" }]);
    expect(db.query("SELECT ref FROM node WHERE title='/retired1001'").get()).toBeNull();
  } finally {
    db.close();
  }
});
test("optional reference collections link CLI fields, benchmarks, figures, and guide attachments", async () => {
  const db = new Database(":memory:");
  try {
    db.run(`ATTACH ':memory:' AS kb;
CREATE TABLE kb.pages(id INTEGER PRIMARY KEY,title,slug,path,text,code,url);
INSERT INTO kb.pages VALUES(1,'VPN','vpn','docs > vpn','Setup',NULL,'https://example.test');
CREATE TABLE kb.page_tables(id,page_id,source_heading,raw_markdown);
INSERT INTO kb.page_tables VALUES(1,1,'Flags','|flag|');
CREATE TABLE kb.glossary(id,term,definition,aliases,category,search_hint);
INSERT INTO kb.glossary VALUES(1,'Roaming','definition',NULL,NULL,NULL);
CREATE TABLE kb.schema_nodes(path,desc_raw,data_type,enum_values,range_min,range_max,max_length,_arch,_package);
CREATE TABLE kb.cliref_pages(id,toc_name,manual_version,source_markdown,url);
INSERT INTO kb.cliref_pages VALUES(1,'VPN','7.17','Configuration','url');
CREATE TABLE kb.cliref_entries(id,page_id,source_path,description_markdown);
INSERT INTO kb.cliref_entries VALUES(1,1,'vpn','VPN');
CREATE TABLE kb.cliref_trees(manual_version,is_default,base_url);
INSERT INTO kb.cliref_trees VALUES('7.17',1,'url');
CREATE TABLE kb.cliref_standard(id,section,name,manual_version,description_markdown);
INSERT INTO kb.cliref_standard VALUES(1,'VPN','Config','7.17','Help');
CREATE TABLE kb.cliref_fields(id,entry_id,name,raw_type,description_markdown);
INSERT INTO kb.cliref_fields VALUES(1,1,'mode','string','VPN mode');
CREATE TABLE kb.hardware_catalog(id,device_id,rosetta_device_id,name,specs_json);
INSERT INTO kb.hardware_catalog VALUES(1,1,1,'Router','{}');
CREATE TABLE kb.devices(id,product_name,product_code,block_diagram_url,product_url);
INSERT INTO kb.devices VALUES(1,'Router','R1','diagram','url');
CREATE TABLE kb.device_aliases(rosetta_device_id,alias);
INSERT INTO kb.device_aliases VALUES(1,'exampleAlias');
CREATE TABLE kb.device_test_results(id,device_id,test_type,packet_size,mode,configuration,throughput_mbps,throughput_kpps);
INSERT INTO kb.device_test_results VALUES(1,1,'ethernet',512,'routing','rules',500,2);
CREATE TABLE kb.dude_pages(id,title,text,code,wayback_url);
INSERT INTO kb.dude_pages VALUES(1,'Guide','body',NULL,'url');
CREATE TABLE kb.dude_images(id,page_id,filename,alt_text,caption,wayback_url,original_url);
INSERT INTO kb.dude_images VALUES(1,1,'fig.png','diagram','image',NULL,'url');
CREATE TABLE kb.skills(id,name,description,content,source_url);
INSERT INTO kb.skills VALUES(1,'Routing','description','basics','url');
CREATE TABLE kb.skill_references(id,skill_id,filename,content);
INSERT INTO kb.skill_references VALUES(1,1,'ref.md','reference');`);
    await buildRosettaGraph(db, "optional");
    const edges = db.query("SELECT src,kind,dst FROM edge").all();
    for (const [src, kind, dst] of [
      ["page:1", "table", "table:1"],
      ["cmd:/vpn", "field", "field:1"],
      ["model:1", "benchmark", "test:1"],
      ["dude:1", "figure", "figure:1"],
      ["guide:1", "reference", "ref:1"],
    ]) {
      expect(edges).toContainEqual({ src, kind, dst });
    }
    expect(
      db.query("SELECT title FROM search WHERE search MATCH 'exampleAlias'").get(),
    ).toMatchObject({ title: "Router" });
    expect(db.query("SELECT title FROM search WHERE search MATCH 'Roaming'").get()).toMatchObject({
      title: "Roaming",
    });
  } finally {
    db.close();
  }
});
