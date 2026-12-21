import { test, vi, expect } from "vite-plus/test";
import { openMemoryStore } from "../../src/memory/store";
import { Batch, Prepare } from "../../src/memory/journal";
import { BrowseSchema, RememberSchema } from "../../src/memory/knowledge";
import { dimensions, settings } from "../../src/embeddings/runtime";
vi.mock("bun:sqlite", () => import("../_stubs/sqlite"));

const entityName = "edge";
const nodes = [entityName, "core", "lan"].map((name) => ({ name, entityType: "device" }));
test("graph edits count only actual mutations and omit unrelated edges", async () => {
  const db = await openMemoryStore(":memory:");
  try {
    db.createEntities(nodes);
    expect(db.createEntities(nodes)).toEqual([]);
    const links = [
      { from: "edge", to: "core", relationType: "uses" },
      { from: "core", to: "lan", relationType: "routes" },
    ];
    expect(db.createRelations(links)).toHaveLength(2);
    expect(db.createRelations(links)).toEqual([]);
    expect(db.openNodes([])).toEqual({ entities: [], relations: [] });
    expect(db.openNodes(["edge", "unknown"]).relations).toHaveLength(1);
    const observations = ["one", "two"];
    expect(db.addObservations([{ entityName, contents: observations }])).toMatchObject([
      { added: observations },
    ]);
    expect(db.addObservations([{ entityName, contents: observations }])).toEqual([]);
    for (const count of [2, 0]) {
      expect(db.deleteObservations([{ entityName, observations }])).toBe(count);
      expect(db.deleteRelations(links)).toBe(count);
      expect(db.deleteEntities(["edge", "core"])).toBe(count);
    }
    expect(db.deleteEntities([])).toBe(0);
  } finally {
    db.close();
  }
});
test("expired facts and unindexed observations stay separate, invalid journal batches roll back", async () => {
  const db = await openMemoryStore(":memory:");
  try {
    db.createEntities(nodes);
    const saved = db.remember(
      RememberSchema.parse({ entityName, content: "link counters are local" }),
    );
    expect(
      db.revise({ id: saved.id, expectedRevision: saved.revision, content: saved.content })
        .revision,
    ).toBe(saved.revision);
    expect(() =>
      db.remember(
        RememberSchema.parse({ entityName, content: saved.content, supersedes: [saved.id] }),
      ),
    ).toThrow("itself");
    db.remember(RememberSchema.parse({ entityName, content: "retired card", expiresAt: 1 }));
    const browse = (state: string, query = "") =>
      db.facts(BrowseSchema.parse({ entityName, kind: "fact", state, query })).items;
    expect(browse("expired")).toMatchObject([{ content: "retired card" }]);
    expect(browse("unindexed")).toMatchObject([{ content: saved.content }]);
    expect(browse("active", "!!!")).toEqual([]);
    const j = db.journal;
    for (const item of [
      { type: "keyed_fact" },
      { type: "fact", key: "test" },
      { type: "lesson", status: "blocked" },
      { type: "goal", parent: crypto.randomUUID() },
    ]) {
      const batch = Batch.parse({
        entityName,
        requestId: "invalid",
        items: [
          { type: "fact", content: "must roll back" },
          { ...item, content: "invalid" },
        ],
      });
      expect(() => j.batch(batch)).toThrow();
    }
    expect(j.brief({ entityName, limit: 10 }).recent).toHaveLength(0);
    expect(await j.prepare(Prepare.parse({ entityName, query: "uplink" }), true)).toMatchObject({
      lessons: [],
    });
    await expect(j.image({})).rejects.toThrow("CLIP");
  } finally {
    db.close();
  }
});
test.each(["dismiss", "keepLeft", "keepRight"] as const)(
  "duplicate review %s rejects stale revisions and does not resurrect reviewed pairs",
  async (action) => {
    const db = await openMemoryStore(":memory:", async (_profile, texts) =>
      texts.map(() => {
        const v = new Float32Array(dimensions(settings().profile));
        v[0] = 1;
        return v;
      }),
    );
    try {
      db.createEntities(nodes);
      for (const content of ["check link status", "inspect port connectivity"])
        db.remember(RememberSchema.parse({ entityName, content }));
      await db.index.drain();
      await db.index.rescan();
      const { a, b, leftRevision, rightRevision } = db.journal.dashboard().pairs[0]!;
      const pair = { a, b, leftRevision, rightRevision, action };
      expect(() => db.journal.resolve({ ...pair, leftRevision: 100 })).toThrow("changed");
      expect(db.journal.resolve(pair)).toMatchObject(
        action === "dismiss" ? { dismissed: true } : { archived: action === "keepLeft" ? b : a },
      );
      await db.index.rescan();
      expect(db.journal.dashboard().pairs).toEqual([]);
    } finally {
      db.close();
    }
  },
);
