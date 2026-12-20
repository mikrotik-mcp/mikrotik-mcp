/// <reference types="bun" />
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, mkdirSync, rmSync, readFileSync, renameSync } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { MikrotikConfigSchema } from "../../src/config";
import { getConfig, setConfig } from "../../src/core/runtime";
import { memoryTools } from "../../src/tools/memory";
import { getMemoryStore, closeMemoryStore } from "../../src/memory/accessor";
import { referenceGraph, optionalReferences } from "../../src/memory/rosetta-graph";
import type { ReferenceMapData } from "../../src/memory/rosetta-graph";
import { baseline, directory, snapshot, saveSync } from "../../src/atlas/rosetta-releases";
import { configureLibrarySync } from "../../src/atlas/rosetta-sync";
import { memoryRoutes } from "../../src/observability/memory-routes";

let home: string;
const previous = getConfig();
const env = process.env.MIKROTIK_ROSETTA_DB;
const cache = () => join(directory(), "memory-graph.db");
const configure = (overrides: Record<string, unknown> = {}) =>
  setConfig(
    MikrotikConfigSchema.parse({
      memory: { enabled: true, dbPath: join(home, "operator.db") },
      ...overrides,
    }),
  );
const install = (version: string) =>
  saveSync({
    version,
    checkedAt: Date.now(),
    nextCheck: Date.now() + 86400000,
    available: 0,
    releases: [],
  });
function fixture(file: string, title = "WireGuard") {
  const db = new Database(file, { create: true });
  try {
    db.run(`CREATE TABLE pages(id INTEGER PRIMARY KEY, title,slug,path,text,code,url);
    CREATE TABLE callouts(id INTEGER PRIMARY KEY,page_id,type,content);
    CREATE TABLE commands(path TEXT PRIMARY KEY,description,page_id,parent_path);
    CREATE TABLE ros_versions(version);
    CREATE TABLE command_versions(command_path TEXT,ros_version TEXT,PRIMARY KEY(command_path,ros_version));
    CREATE INDEX by_version ON command_versions(ros_version);
    INSERT INTO ros_versions VALUES ('7.24'),('7.25.3');
    INSERT INTO commands VALUES ('/demo','demo command',1,NULL);
    INSERT INTO command_versions VALUES('/demo','7.25.3'),('/old','7.24');
    INSERT INTO callouts VALUES(22,1,'warning','READ ONLY lab example');
    INSERT INTO pages VALUES(2,'Peer','peer','docs > vpn > peer','peer body',NULL,'https://example.test/peer');`);
    db.run(
      "INSERT INTO pages VALUES(1,?,'vpn','docs > vpn',?,'/demo print','https://example.test/vpn')",
      [title, `${"example ".repeat(1100)}final paragraph`],
    );
  } finally {
    db.close();
  }
}
beforeEach(() => {
  home = mkdtempSync(join(os.tmpdir(), "memory-rosetta-"));
  spyOn(os, "homedir").mockReturnValue(home);
  delete process.env.MIKROTIK_ROSETTA_DB;
  closeMemoryStore();
  configure();
  mkdirSync(directory(), { recursive: true });
  fixture(snapshot(baseline));
  install(baseline);
});
afterEach(async () => {
  await configureLibrarySync(false);
  closeMemoryStore();
  mock.restore();
  if (env === undefined) delete process.env.MIKROTIK_ROSETTA_DB;
  else process.env.MIKROTIK_ROSETTA_DB = env;
  setConfig(previous);
  rmSync(home, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>) {
  const tool = memoryTools.find((t) => t.name === name)!;
  const result = await tool.handler(args as never, {} as never);
  if (typeof result !== "string") throw new TypeError("Expected memory JSON");
  return JSON.parse(result);
}
test("builds and reopens the index with a URI-escaped Rosetta path", async () => {
  const library = join(home, "RouterOS #1%.db");
  fixture(library, "Custom library");
  configure({ atlas: { library } });
  const source = readFileSync(library);
  const graph = await referenceGraph({ query: "Custom" });
  const page = graph?.matches.find((hit) => hit.title === "Custom library");
  expect(page).toBeDefined();
  expect((await referenceGraph({ node: page!.id }))?.focus?.title).toBe("Custom library");
  expect(readFileSync(library)).toEqual(source);
});

test("every page is reachable, linked in both directions and readable beyond an excerpt", async () => {
  const before = readFileSync(snapshot(baseline));
  const results = await Promise.all(
    Array.from({ length: 6 }, () => referenceGraph({ query: "WireGuard" })),
  );
  const graph = results[0]!;
  expect(new Set(results.map((r) => r!.info.builtAt)).size).toBe(1);
  expect(graph.info.pages).toBe(2);
  const node = graph.matches[0].id;
  const open = (await referenceGraph({ node }))!;
  expect(open.focus?.excerpt.length).toBe(6000);
  expect(open.focus?.url).toBe("https://example.test/vpn");
  expect(open.links.map((l) => l.relation)).toEqual(
    expect.arrayContaining(["callout", "example", "chapter", "documents"]),
  );
  const last = await referenceGraph({ node, start: open.nextStart });
  expect(last?.focus?.excerpt.endsWith("final paragraph")).toBe(true);
  expect(last?.nextStart).toBeUndefined();
  const cmd = open.links.find((l) => l.relation === "documents")!;
  const linked = (await referenceGraph({ node: cmd.id }))!.links;
  expect(linked).toContainEqual(expect.objectContaining({ direction: "in", id: node }));
  const version = linked.find((l) => l.relation === "available_in")!;
  expect(version.title).toBe("7.25.3");
  const inverse = await referenceGraph({ node: version.id, limit: 1, offset: 1 });
  expect(inverse?.links[0]).toMatchObject({ id: cmd.id, direction: "in" });
  expect((await referenceGraph({ query: "/old" }))?.matches[0].kind).toBe("command");
  expect(readFileSync(snapshot(baseline))).toEqual(before);
  expect((await referenceGraph({ query: '" OR * - ( )' }))?.matches).toHaveLength(0);
});

async function mapPage(params: Record<string, string>) {
  const url = new URL("http://localhost/api/memory/dashboard/knowledge-map");
  url.search = new URLSearchParams(params).toString();
  const response = await memoryRoutes(new Request(url), url);
  expect(response?.status).toBe(200);
  return (await response!.json()) as ReferenceMapData;
}

test("the dashboard map has real, bounded edges, a navigable generation and no private data", async () => {
  (await getMemoryStore()).createEntities([
    { name: "private lab", entityType: "device", observations: ["WireGuard"] },
  ]);
  const overview = await mapPage({ limit: "24" });
  const ids = new Set(overview.nodes.map((n) => n.id));
  expect(ids.size).toBe(overview.nodes.length);
  expect(overview.edges.length).toBeGreaterThan(overview.seeds.length);
  expect(overview.edges.every((e) => ids.has(e.source) && ids.has(e.target))).toBe(true);
  expect(JSON.stringify(overview)).not.toContain("private lab");
  for (const n of overview.nodes)
    expect(n.mentions).toBe(
      overview.edges.filter((e) => e.source === n.id || e.target === n.id).length,
    );
  const first = await mapPage({ query: "WireGuard", limit: "1" });
  expect(first.nodes.length).toBeLessThanOrEqual(4);
  const id = first.seeds[0];
  const node = `rosetta:${first.info.generation}:${id}`;
  const detail = await mapPage({ node, limit: "1" });
  expect(detail.focus).toBe(id);
  expect(detail.more).toBe(true);
  const next = await mapPage({ node, offset: "1", limit: "1" });
  expect(next.seeds).not.toEqual(detail.seeds);
  const command = detail.nodes.find((n) => n.name === "/demo")!;
  expect(detail.edges).toContainEqual(
    expect.objectContaining({ source: id, target: command.id, relation: "documents" }),
  );
  const version = await mapPage({ node: `rosetta:${first.info.generation}:${command.id}` });
  expect(version.edges).toContainEqual(
    expect.objectContaining({ source: command.id, relation: "available_in" }),
  );
  expect((await mapPage({ query: "nonexistent" })).nodes).toHaveLength(0);
  configure({ atlas: { library: null } });
  expect(await mapPage({})).toHaveProperty("unavailable", true);
});

const installed = process.env.MIKROTIK_TEST_ROSETTA_7253_DB;
test.skipIf(!installed)(
  "the complete 7.25.3 snapshot indexes all materials and preserves paths to every collection",
  async () => {
    process.env.MIKROTIK_ROSETTA_DB = installed;
    const root = (await referenceGraph({ limit: 30 }))!;
    const overview = await mapPage({ limit: "24" });
    expect(overview.nodes.length).toBeLessThanOrEqual(97);
    expect(overview.seeds.length).toBe(root.links.length);
    expect(overview.info.generation).toBe(root.info.generation);
    const kinds = root.links.map((link) => link.title);
    expect(kinds).toEqual(
      expect.arrayContaining([
        "manual",
        "table",
        "cli",
        "guide",
        "reference",
        "standard",
        "hardware",
        "dude",
        "transcript",
      ]),
    );
    const { matches } = (await referenceGraph({ query: "/interface/wireguard" }))!;
    expect(matches[0].kind).toBe("command");
    const { links } = (await referenceGraph({ node: matches[0].id, limit: 30 }))!;
    const editions = links.filter((l) => l.kind === "cli");
    expect(editions.map((e) => e.title)).toContain("/interface/wireguard · 7.25");
    expect((await referenceGraph({ node: editions[0].id }))?.focus?.excerpt).toContain("WireGuard");
    expect((await referenceGraph({ query: "RB5009" }))?.matches[0].kind).toBe("hardware");
    const source = new Database(installed!, { readonly: true });
    try {
      expect(source.query("SELECT count(*) pages FROM pages").get()).toEqual({
        pages: root.info.pages,
      });
    } finally {
      source.close();
    }
  },
  30000,
);

test("sync publishes edits and deletions atomically, rejects stale IDs, and leaves personal facts alone", async () => {
  const store = await getMemoryStore();
  store.createEntities([{ name: "WireGuard", entityType: "device", observations: ["local note"] }]);
  const personal = store.readGraph();
  await configureLibrarySync(true);
  const old = await referenceGraph({ query: "WireGuard" });
  const next = "1.0.0";
  fixture(snapshot(next), "CAPsMAN");
  const db = new Database(snapshot(next));
  db.run("DELETE FROM pages WHERE id=2");
  db.close();
  install(next);
  await configureLibrarySync(true);
  const updated = new Database(cache(), { readonly: true });
  expect(updated.query("SELECT pages FROM metadata").get()).toEqual({ pages: 1 });
  updated.close();
  expect((await referenceGraph({ query: "WireGuard" }))?.matches).toHaveLength(0);
  expect((await referenceGraph({ query: "Peer" }))?.matches).toHaveLength(0);
  expect((await referenceGraph({ query: "CAPsMAN" }))?.matches[0].title).toBe("CAPsMAN");
  await expect(referenceGraph({ node: old!.matches[0].id })).rejects.toThrow("changed");
  expect(store.readGraph()).toEqual(personal);
  expect((await getMemoryStore()).stats().entities).toBe(1);
});

test("failed refresh rolls back, supports same-path replacement and respects disconnect and tool filters", async () => {
  const original = await referenceGraph();
  const invalid = snapshot("1.0.1");
  const broken = new Database(invalid, { create: true });
  broken.run("CREATE TABLE pages(id);INSERT INTO pages VALUES(1)");
  broken.close();
  install("1.0.1");
  expect(await optionalReferences({ query: "invalid" })).toBeUndefined();
  install(baseline);
  expect((await referenceGraph())?.info).toEqual(original?.info);
  const temp = join(home, "new.db");
  fixture(temp, "Replacement");
  renameSync(temp, snapshot(baseline));
  expect((await referenceGraph({ query: "Replacement" }))?.matches[0].title).toBe("Replacement");
  for (const settings of [
    { atlas: { library: null } },
    { memory: { enabled: false } },
    { tools: { disabledModules: ["atlas"] } },
    { tools: { disabledGroups: ["Memory"] } },
  ]) {
    configure(settings);
    expect(await referenceGraph()).toBeUndefined();
  }
});

test("MCP, memory preparation, scoped recall and the dashboard share read-only references", async () => {
  const store = await getMemoryStore();
  store.createEntities([
    { name: "lab", entityType: "device", observations: ["Keep local access"] },
  ]);
  const personal = store.readGraph();
  const { matches } = await call("memory_knowledge", { query: "WireGuard" });
  const node = matches[0].id;
  const query = { entityName: "lab", query: "WireGuard", maxChars: 800, mode: "lexical" };
  const recall = await call("memory_recall", query);
  expect(recall.context.length).toBeLessThanOrEqual(800);
  expect(recall.references.matches[0].id).toBe(node);
  expect(recall.items.every((r: { entityName: string }) => r.entityName === "lab")).toBe(true);
  expect((await call("memory_prepare", query)).recall.references.matches[0].id).toBe(node);
  expect((await call("memory_search_nodes", { query: "WireGuard" })).rosetta.matches[0].id).toBe(
    node,
  );
  expect((await call("memory_open_nodes", { names: [node] })).rosetta[0].focus.id).toBe(node);
  expect((await call("memory_read_graph", {})).rosetta.info.pages).toBe(2);
  expect(store.readGraph()).toEqual(personal);
  const url = new URL(`http://localhost/api/memory/dashboard/knowledge?node=${node}`);
  const response = await memoryRoutes(new Request(url), url);
  expect(response?.status).toBe(200);
  expect((await response!.json()).focus.id).toBe(node);
  url.searchParams.set("limit", "999");
  expect((await memoryRoutes(new Request(url), url))?.status).toBe(400);
  await expect(call("memory_recall", { ...query, entityName: "absent" })).rejects.toThrow();
});
