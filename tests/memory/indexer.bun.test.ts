/// <reference types="bun" />
import { dimensions, settings } from "../../src/embeddings/runtime";
import { test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canAutoRerank } from "../../src/memory/indexer";
import { openMemoryStore } from "../../src/memory/store";
import { RecallSchema, RememberSchema } from "../../src/memory/knowledge";

test("automatic English reranking preserves multilingual matches and literal addresses", () => {
  const fans = ["The cooling fan is broken.", "The spare fan is noisy."];
  expect(canAutoRerank("cooling fan", fans)).toBe(true);
  expect(canAutoRerank("فن خنک کننده خراب است", fans)).toBe(false);
  expect(canAutoRerank("fan یدکی", fans)).toBe(false);
  expect(canAutoRerank("cooling fan", [...fans, "فن خنک‌کننده"])).toBe(false);
  expect(canAutoRerank("10.0.0.1", fans)).toBe(false);
});

const encode = async (_: string, texts: string[]) =>
  texts.map((text) => {
    const v = new Float32Array(dimensions(settings().profile));
    v[/temperature|دما/.test(text) ? 0 : 1] = 1;
    return v;
  });
const entities = ["east", "west"].map((name) => ({ name, entityType: "device" }));
const input = RecallSchema.parse({ entityName: "east", query: "دما", explain: true });
test("semantic candidates obey scope, expiry, mandatory rules and revision tombstones", async () => {
  const s = await openMemoryStore(":memory:", encode);
  try {
    s.createEntities(entities);
    for (const entityName of ["east", "west"])
      s.remember(RememberSchema.parse({ entityName, content: "temperature sensor" }));
    s.remember(
      RememberSchema.parse({
        entityName: "east",
        content: "operator approval",
        kind: "constraint",
      }),
    );
    s.remember(
      RememberSchema.parse({ entityName: "east", content: "old temperature", expiresAt: 1 }),
    );
    await s.index.drain();
    expect(s.index.status().generations[0]).toMatchObject({
      indexed: 4,
      pending: 0,
      state: "active",
    });
    const match = await s.search(input);
    expect(match.items.map((x) => x.content)).toEqual(["operator approval", "temperature sensor"]);
    expect(match.items[1].reasons.join()).toContain("Vector #");
    expect((await s.search({ ...input, mode: "lexical" })).items).toHaveLength(1);
    const item = match.items[1];
    s.revise({ id: item.id, expectedRevision: item.revision, content: "other fact" });
    expect((await s.search(input)).items).toHaveLength(1);
    s.index.control("rebuild");
    s.index.control("pause");
    await s.index.drain();
    expect(s.index.status().paused).toBe(true);
    s.index.control("resume");
    await s.index.drain();
    s.index.control("rollback");
    s.deleteEntities(["east"]);
    expect(
      s.index.status().generations.every((g: unknown) => (g as { indexed: number }).indexed === 1),
    ).toBe(true);
  } finally {
    s.close();
  }
});
test("late inference cannot overwrite a revision, and queued work survives close", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hybrid-")),
    file = join(dir, "test.db");
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const s = await openMemoryStore(file, async (key, texts) => {
    await gate;
    return encode(key, texts);
  });
  try {
    s.createEntities(entities);
    const fact = s.remember(
      RememberSchema.parse({ entityName: "east", content: "temperature sensor" }),
    );
    const pending = s.index.drain();
    s.revise({ id: fact.id, expectedRevision: fact.revision, content: "now stale" });
    resume();
    await pending;
    expect(s.index.status().generations[0]).toMatchObject({ pending: 1, indexed: 0 });
    s.close();
    const reopened = await openMemoryStore(file, encode);
    try {
      await reopened.index.drain();
      expect(reopened.index.status().generations[0]).toMatchObject({ pending: 0, indexed: 1 });
      expect((await reopened.search(input)).items).toHaveLength(0);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("provider failure keeps FTS available and a cancelled generation cannot publish", async () => {
  const s = await openMemoryStore(":memory:", async () => {
    throw new Error("offline");
  });
  try {
    s.createEntities(entities);
    s.remember(RememberSchema.parse({ entityName: "east", content: "temperature sensor" }));
    await s.index.drain();
    const found = await s.search({ ...input, query: "temperature" });
    expect(found.items).toHaveLength(1);
    expect(found.retrieval?.mode).toBe("lexical");
    s.index.control("cancel");
    expect(s.index.status().generations).toHaveLength(0);
  } finally {
    s.close();
  }
});

test("a second SQLite connection respects pause and resume across a restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "paused-memory-")),
    file = join(dir, "test.db");
  const a = await openMemoryStore(file, encode);
  const b = await openMemoryStore(file, encode);
  try {
    a.index.control("pause");
    a.createEntities(entities);
    a.remember(RememberSchema.parse({ entityName: "east", content: "temperature sensor" }));
    await b.index.drain();
    expect(b.index.status().generations[0]).toMatchObject({ pending: 1, indexed: 0 });
    const reopened = await openMemoryStore(file, encode);
    try {
      expect(reopened.index.status().paused).toBe(true);
      reopened.index.control("resume");
      await b.index.drain();
      expect(a.index.status()).toMatchObject({ paused: false, serving: "bge" });
    } finally {
      reopened.close();
    }
  } finally {
    a.close();
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
