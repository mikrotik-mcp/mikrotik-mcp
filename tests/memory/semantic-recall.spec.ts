import { test, vi, expect } from "vite-plus/test";
import { openMemoryStore } from "../../src/memory/store";
import { RememberSchema, RecallSchema } from "../../src/memory/knowledge";
import { settings, dimensions } from "../../src/embeddings/runtime";

const state = vi.hoisted(() => ({ local: vi.fn(), references: vi.fn() }));
vi.mock("bun:sqlite", () => import("../_stubs/sqlite"));
vi.mock("../../src/memory/rosetta-graph", () => ({ optionalReferences: state.references }));
vi.mock("../../src/embeddings/runtime", async (original) => {
  const actual = await original<typeof import("../../src/embeddings/runtime")>();
  return {
    ...actual,
    settings: () => ({ ...actual.settings(), graphDepth: 2, rerank: true }),
    installed: (key: string) => key === "rerank",
    local: state.local,
  };
});

test("semantic candidates obey two-hop scope, rerank only suitable queries and keep references out of facts", async () => {
  const db = await openMemoryStore(":memory:", async (_key, texts) =>
    texts.map(() => {
      const vector = new Float32Array(dimensions(settings().profile));
      vector[0] = 1;
      return vector;
    }),
  );
  try {
    const entityName = "edge";
    db.createEntities(
      ["edge", "core", "wan", "isolated"].map((name) => ({ name, entityType: "device" })),
    );
    db.createRelations([
      { from: "core", to: "edge", relationType: "peer" },
      { from: "core", to: "wan", relationType: "peer" },
    ]);
    for (const [entityName, content] of [
      ["edge", "cooling fan installed"],
      ["wan", "cooling fan unplugged"],
      ["isolated", "cooling fan hidden"],
    ] as const) {
      db.remember(RememberSchema.parse({ entityName, content }));
    }
    await db.index.drain();
    db.index.start();
    state.local.mockResolvedValue([new Float32Array([0.3]), new Float32Array([0.9])]);
    const nearest = await db.index.nearest("cooling fan", ["edge", "wan"]);
    expect(nearest?.hits[0]?.rerank).toBeCloseTo(0.9);
    expect(nearest?.hits).toHaveLength(2);
    state.references.mockResolvedValue({
      source: "Manual",
      notice: "read only",
      matches: [
        { id: "one", title: "fans", excerpt: "maintenance" },
        { id: "two", title: "huge", excerpt: "x".repeat(2000) },
      ],
    });
    const request = RecallSchema.parse({
      entityName,
      query: "cooling fan",
      explain: true,
      maxChars: 750,
    });
    const recalled = await db.search(request, true);
    expect(recalled.context).toContain("maintenance");
    expect(recalled.context).not.toContain("huge");
    expect(recalled.items.some((item) => item.reasons.some((r) => r.startsWith("Rerank")))).toBe(
      true,
    );
    expect(JSON.stringify(recalled.items)).not.toContain("hidden");
    expect(db.stats().observations).toBe(3);
    state.local.mockClear();
    await db.search({ ...request, query: "10.0.0.1" });
    expect(state.local).not.toHaveBeenCalled();
    state.local.mockRejectedValue(new Error("worker unavailable"));
    expect((await db.index.nearest("cooling fan", undefined, true))?.hits).toHaveLength(3);
    expect((await db.search({ ...request, query: "" })).references).toBeUndefined();
    db.index.control("rebuild");
    await db.index.drain();
    db.index.control("rebuild");
    expect(() => db.index.control("rollback")).toThrow();
  } finally {
    db.close();
  }
});
