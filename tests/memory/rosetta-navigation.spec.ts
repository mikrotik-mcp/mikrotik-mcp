import { test, vi, expect } from "vite-plus/test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { Database } from "../_stubs/sqlite";
import { referenceGraph, referenceInput, referenceMap } from "../../src/memory/rosetta-graph";
const directory = mkdtempSync(join(tmpdir(), "reference-navigation-"));
const file = join(directory, "ros #1.db");
vi.mock("bun:sqlite", () => import("../_stubs/sqlite"));
vi.mock("../../src/atlas/rosetta-releases", () => ({ directory: () => directory }));
vi.mock("../../src/atlas/rosetta", () => ({
  libraryPath: () => file,
  managedLibrary: () => false,
}));
vi.mock("../../src/core/runtime", () => ({ getConfig: () => ({ memory: { enabled: true } }) }));
vi.mock("../../src/tools", () => ({
  selectToolModules: () => [[{ name: "search_routeros_library" }, { name: "memory_knowledge" }]],
}));

test("concurrent searches share the same index and version links can be traversed in either direction", async () => {
  const db = new Database(file);
  try {
    db.run(`CREATE TABLE pages(id INTEGER PRIMARY KEY, title,slug,path,text,code,url);
CREATE TABLE commands(path TEXT PRIMARY KEY,description,page_id,parent_path);
CREATE TABLE ros_versions(version);
CREATE TABLE command_versions(command_path TEXT,ros_version TEXT,PRIMARY KEY(command_path,ros_version));
CREATE INDEX by_version ON command_versions(ros_version);
INSERT INTO ros_versions VALUES ('7.24'),('7.25');
INSERT INTO commands VALUES ('/demo','demo command',1,NULL);
INSERT INTO command_versions VALUES('/demo','7.25');
INSERT INTO pages VALUES(1,'Bandwidth','bandwidth','docs > bandwidth',printf('%06010d',1),'/demo print','https://example.test/');`);
  } finally {
    db.close();
  }
  const before = readFileSync(file);
  vi.stubGlobal(
    "process",
    Object.create(process, { versions: { value: { ...process.versions, bun: "1.3.0" } } }),
  );
  try {
    const [a, b] = await Promise.all([
      referenceGraph({ query: "Bandwidth" }),
      referenceGraph({ query: "Bandwidth" }),
    ]);
    expect(a?.info).toEqual(b?.info);
    const node = a!.matches[0]!.id;
    const open = await referenceGraph({ node });
    expect(open?.nextStart).toBe(6000);
    expect((await referenceGraph({ node, start: 6000 }))?.focus?.excerpt).toHaveLength(10);
    const cmd = open!.links.find((link) => link.relation === "documents")!;
    const linked = await referenceGraph({ node: cmd.id });
    const version = linked!.links.find((link) => link.relation === "available_in")!;
    expect(version.title).toBe("7.25");
    expect(
      (await referenceGraph({ node: version.id, offset: 1, limit: 1 }))?.links[0],
    ).toMatchObject({ id: cmd.id, direction: "in" });
    expect((await referenceGraph({ query: "!?*" }))?.matches).toHaveLength(0);
    for (const input of [{}, { node }, { query: "Bandwidth" }]) {
      const map = await referenceMap(referenceInput.parse(input));
      const ids = new Set(map!.nodes.map((n) => n.id));
      expect(map!.edges.length).toBeGreaterThan(0);
      expect(map!.edges.every((e) => ids.has(e.source) && ids.has(e.target))).toBe(true);
      expect(ids.size).toBe(map!.nodes.length);
    }
    expect(readFileSync(file)).toEqual(before);
  } finally {
    vi.unstubAllGlobals();
    rmSync(directory, { recursive: true, force: true });
  }
});
