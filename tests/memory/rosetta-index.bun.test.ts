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
