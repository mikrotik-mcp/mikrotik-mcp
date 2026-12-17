/// <reference types="bun" />
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getConfig, setConfig } from "../../src/core/runtime";
import * as host from "../../src/embeddings/capacity";
import { dimensions } from "../../src/embeddings/runtime";
import type { embed } from "../../src/embeddings/runtime";
import { EngineSchema } from "../../src/embeddings/settings";
import { RecallSchema, RememberSchema } from "../../src/memory/knowledge";
import { openMemoryStore } from "../../src/memory/store";
import type { MemoryStore } from "../../src/memory/store";

let previous: ReturnType<typeof getConfig>;
const stores: MemoryStore[] = [];
let dir: string, path: string;
function configure(profile = "mini", batchSize = 32, workerLimit = 2) {
  setConfig({
    ...previous,
    memory: {
      ...previous.memory,
      engine: EngineSchema.parse({
        profile,
        batchSize,
        workerLimit,
        candidates: 7,
        rerank: false,
        downloads: false,
        minimumSimilarity: 0.35,
      }),
    },
  });
}
beforeEach(() => {
  previous = getConfig();
  dir = mkdtempSync(join(tmpdir(), "memory-index-"));
  path = join(dir, "memory.db");
  configure();
});
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  setConfig(previous);
  rmSync(dir, { recursive: true, force: true });
});
const vector = (similarity = 1, dim = 384) => {
  const v = new Float32Array(dim);
  v[0] = similarity;
  v[1] = Math.sqrt(1 - similarity ** 2);
  return v;
};
const encode: typeof embed = async (profile, texts) =>
  texts.map(() => vector(1, dimensions(profile)));
async function open(run: typeof embed = encode) {
  const s = await openMemoryStore(path, run);
  stores.push(s);
  return s;
}
function close(s: MemoryStore) {
  s.close();
  stores.splice(stores.indexOf(s), 1);
}
const query = RecallSchema.parse({
  entityName: "east",
  query: "دما",
  includeRelated: false,
  explain: true,
});
function seed(s: MemoryStore, count = 1) {
  s.createEntities(["east", "west", "group"].map((name) => ({ name, entityType: "device" })));
  return Array.from({ length: count }, (_, i) =>
    s.remember(RememberSchema.parse({ entityName: "east", content: `sensor ${i}` })),
  );
}

test("parallel leases keep vector order and retry only a malformed sibling batch", async () => {
  configure("mini", 2, 2);
  const sampling = spyOn(host, "sampleHost").mockReturnValue({
    cores: 8,
    idle: 7,
    available: 8 * 2 ** 30,
    total: 16 * 2 ** 30,
  });
  const first = Promise.withResolvers<Float32Array[]>();
  const calls: string[][] = [];
  try {
    const s = await open(async (_, texts) => {
      calls.push(texts);
      return calls.length === 1 ? first.promise : [vector()];
    });
    seed(s, 4);
    const pending = s.index.drain();
    expect(calls).toEqual([
      ["sensor 0", "sensor 1"],
      ["sensor 2", "sensor 3"],
    ]);
    first.resolve([vector(0.8), vector(0.7)]);
    await pending;
    const db = new Database(path);
    try {
      expect(db.query("SELECT attempts,lease FROM embedding_jobs ORDER BY id").all()).toEqual([
        { attempts: 1, lease: null },
        { attempts: 1, lease: null },
      ]);
      expect(s.index.status().generations[0]).toMatchObject({
        indexed: 2,
        pending: 2,
        state: "building",
      });
    } finally {
      db.close();
    }
  } finally {
    first.resolve([]);
    sampling.mockRestore();
  }
});

test("global top-k agrees with an independent oracle across two SQLite scan boundaries", async () => {
  // The last page has one row. The three boundary IDs must all survive top-k eviction.
  const scores = Array.from({ length: 513 }, (_, i) =>
    i === 512 ? 1 : i === 256 ? 0.999 : i === 255 ? 0.998 : ((i * 73) % 521) / 550,
  );
  const s = await open(async (_, texts) =>
    texts.map((t) => vector(t === "دما" ? 1 : scores[Number(t.split(" ")[1])])),
  );
  const ids = seed(s, scores.length);
  for (let i = 0; i < Math.ceil(scores.length / 32); i++) await s.index.drain();
  expect(s.index.status().generations[0]).toMatchObject({
    state: "active",
    indexed: 513,
    pending: 0,
  });
  const expected = scores
    .map((similarity, i) => ({ id: ids[i].id, similarity }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 7);
  const found = await s.index.nearest(query.query, ["east"]);
  expect(found?.hits.map((h) => h.id)).toEqual(expected.map((h) => h.id));
  for (const [i, row] of found!.hits.entries()) {
    expect(row.rank).toBe(i + 1);
    expect(row.similarity).toBeCloseTo(expected[i].similarity, 6);
  }
  const result = await s.search(query);
  expect(result.items.map((x) => x.id)).toEqual(expected.map((x) => x.id));
  expect(
    result.items.every(
      (x) => x.ranking?.bm25 === 0 && x.reasons.some((v) => v.startsWith("Vector #")),
    ),
  ).toBe(true);
});

test("scope is rechecked while embedding and before returning shared policy and conflicts", async () => {
  const wait = Promise.withResolvers<void>();
  const s = await open(async (profile, texts, corpus) => {
    if (texts[0] === query.query) await wait.promise;
    return encode(profile, texts, corpus);
  });
  seed(s);
  const group = s.setScope({
    entityName: "group",
    scope: "group",
    members: ["east"],
    confirmSharing: true,
    expectedRevision: 0,
  });
  for (const entityName of ["east", "group"])
    s.remember(
      RememberSchema.parse({
        entityName,
        kind: "constraint",
        key: "change",
        content: `${entityName} policy`,
      }),
    );
  await s.index.drain();
  expect(s.recall(query).conflicts).toHaveLength(1);
  const pending = s.search(query);
  s.setScope({
    entityName: "group",
    scope: "group",
    members: ["west"],
    confirmSharing: true,
    expectedRevision: group.revision,
  });
  wait.resolve();
  const result = await pending;
  expect(result.retrieval?.mode).toBe("hybrid");
  expect(result.conflicts).toEqual([]);
  expect(result.applicableScopes.map((v) => v.entityName)).toEqual(["east"]);
  expect(result.items.map((v) => v.content)).toEqual(["east policy", "sensor 0"]);
  expect(result.context).not.toContain("group policy");
});

test("a reclaimed lease rejects a late writer even for the same observation revision", async () => {
  const gate = Promise.withResolvers<Float32Array[]>();
  const a = await open(() => gate.promise);
  const b = await open();
  seed(a);
  const pending = a.index.drain();
  await b.index.drain();
  expect(b.index.status().generations[0]).toMatchObject({ pending: 1, indexed: 0 });
  const db = new Database(path);
  try {
    db.run("UPDATE embedding_jobs SET due=0 WHERE lease IS NOT NULL");
  } finally {
    db.close();
  }
  await b.index.drain();
  gate.resolve([vector(0)]);
  await pending;
  expect((await b.index.nearest(query.query, ["east"]))?.hits[0].similarity).toBe(1);
  expect(a.index.status().generations).toHaveLength(1);
});

test("a cancelled in-flight build cannot publish into its replacement", async () => {
  const gate = Promise.withResolvers<Float32Array[]>();
  const a = await open(() => gate.promise),
    b = await open();
  seed(a);
  const id = a.index.status().generations[0].id;
  const pending = a.index.drain();
  b.index.control("cancel");
  b.index.control("rebuild");
  gate.resolve([vector(0)]);
  await pending;
  const state = b.index.status();
  expect(state.generations[0].id).not.toBe(id);
  expect(state.generations[0]).toMatchObject({ state: "building", pending: 1, indexed: 0 });
  expect(state.serving).toBeNull();
  await b.index.drain();
  expect((await b.search(query)).items).toHaveLength(1);
});

test("model swap keeps the old generation until complete, invalidates a late query and survives rollback", async () => {
  configure("mini", 2, 1);
  const gate = Promise.withResolvers<void>();
  const s = await open(async (profile, texts, corpus) => {
    if (profile === "mini" && texts[0] === query.query) await gate.promise;
    return encode(profile, texts, corpus);
  });
  const [one] = seed(s, 3);
  await s.index.drain();
  await s.index.drain();
  const pending = s.search(query);
  configure("bge", 2, 1);
  s.index.control("rebuild");
  await s.index.drain();
  expect(s.index.status()).toMatchObject({
    serving: "mini",
    generations: [
      { state: "building", profile: "bge", pending: 1 },
      { state: "active", profile: "mini" },
    ],
  });
  expect(() => s.index.control("rollback")).toThrow("No earlier index");
  await s.index.drain();
  expect(s.index.status().serving).toBe("bge");
  gate.resolve();
  const late = await pending;
  expect(late.retrieval?.model).not.toBe("mini");
  expect((await s.search(query)).retrieval?.model).toBe("bge");
  s.revise({ id: one.id, expectedRevision: 1, content: "replacement" });
  await s.index.drain();
  s.index.control("rollback");
  close(s);
  const reopened = await open();
  expect(reopened.index.status().serving).toBe("mini");
  expect((await reopened.search(query)).items.some((x) => x.content === "sensor 0")).toBe(false);
  await reopened.index.drain();
  expect((await reopened.search(query)).items.map((x) => x.content)).toContain("replacement");
});

test("deleting a previous index checks its identity and cascades only its vectors and jobs", async () => {
  const s = await open();
  seed(s, 2);
  await s.index.drain();
  const mini = s.index.status().generations[0].id;
  configure("bge");
  s.index.control("rebuild");
  const bge = s.index.status().generations[0].id;
  expect(s.index.deletePrevious(bge)).toBe(false);
  await s.index.drain();
  s.index.control("rollback");
  // A stale confirmation for MiniLM must spare both the active and replacement previous index.
  expect(s.index.deletePrevious(mini)).toBe(false);
  s.index.control("rollback");
  s.remember(RememberSchema.parse({ entityName: "east", content: "sensor 2" }));
  expect(s.index.status().generations).toMatchObject([
    { id: bge, state: "active", indexed: 2, pending: 1 },
    { id: mini, state: "previous", indexed: 2, pending: 1 },
  ]);
  expect(s.index.deletePrevious(mini)).toBe(true);
  expect(s.index.deletePrevious(mini)).toBe(false);
  expect(() => s.index.control("rollback")).toThrow("No earlier index");
  const db = new Database(path);
  try {
    expect(db.query("SELECT gen FROM memory_vectors").all()).toEqual([{ gen: bge }, { gen: bge }]);
    expect(db.query("SELECT gen FROM embedding_jobs").all()).toEqual([{ gen: bge }]);
    expect(db.query("SELECT count(*) AS n FROM observations").get()).toEqual({ n: 3 });
  } finally {
    db.close();
  }
  await s.index.drain();
  expect(s.index.status().generations).toMatchObject([{ id: bge, state: "active", indexed: 3 }]);
  expect((await s.search(query)).retrieval?.model).toBe("bge");
});

test("four failed attempts quarantine the entire batch, manual retry recovers after reopen", async () => {
  let fail = true;
  const s = await open(async () => (fail ? [vector(), vector(1, 10)] : [vector(), vector()]));
  seed(s, 2);
  const db = new Database(path);
  try {
    for (let attempt = 1; attempt <= 4; attempt++) {
      await s.index.drain();
      expect(s.index.status().generations[0]).toMatchObject({
        pending: 2,
        indexed: 0,
        state: "building",
        failed: attempt === 4 ? 2 : 0,
      });
      expect(
        db
          .query(
            "SELECT count(*) n FROM embedding_jobs WHERE attempts=? AND lease IS NULL AND due>?",
          )
          .get(attempt, Date.now()),
      ).toEqual({ n: 2 });
      db.run("UPDATE embedding_jobs SET due=0");
    }
    fail = false;
    await s.index.drain();
    expect(s.index.errors(1)).toHaveLength(4);
    expect((await s.search({ ...query, query: "sensor" })).items).toHaveLength(2);
    close(s);
    const reopened = await open();
    reopened.index.control("retry");
    await reopened.index.drain();
    expect(reopened.index.status().generations[0]).toMatchObject({
      state: "active",
      indexed: 2,
      pending: 0,
      failed: 0,
    });
  } finally {
    db.close();
  }
});

for (const fault of ["short", "zero", "nan", "infinite", "extra", "non-unit"]) {
  const malformed = () => {
    const v = vector(1, fault === "short" ? 383 : 384);
    if (fault === "extra") return [v, v];
    v[0] =
      fault === "zero"
        ? 0
        : fault === "nan"
          ? Number.NaN
          : fault === "infinite"
            ? Infinity
            : fault === "non-unit"
              ? 2
              : 1;
    return [v];
  };
  test(`${fault} batch cannot be published`, async () => {
    const s = await open(async () => malformed());
    seed(s);
    await s.index.drain();
    expect(s.index.status().generations[0]).toMatchObject({
      pending: 1,
      indexed: 0,
      state: "building",
    });
    expect(s.index.errors(1)[0].component).toBe("index");
  });
  test(`${fault} query falls back to FTS without a false hybrid success`, async () => {
    const s = await open(async (_, texts) => (texts[0] === "sensor" ? malformed() : [vector()]));
    seed(s);
    await s.index.drain();
    const result = await s.search({ ...query, query: "sensor" });
    expect(result.retrieval?.mode).toBe("lexical");
    expect(result.retrieval?.fallback).toBeTruthy();
    expect(result.items[0].content).toBe("sensor 0");
    expect(s.index.errors(1)[0].component).toBe("search");
  });
}

test("a corrupt stored vector cannot outrank valid memories or inject non-finite scores", async () => {
  const s = await open();
  const [first, second] = seed(s, 2);
  await s.index.drain();
  const db = new Database(path);
  try {
    const invalid = vector();
    invalid[0] = 100;
    db.run("UPDATE memory_vectors SET data=? WHERE id=?", [
      new Uint8Array(invalid.buffer),
      first.id,
    ]);
    const result = await s.search(query);
    expect(result.items.map((x) => x.id)).toEqual([second.id]);
    expect(s.index.errors(1)[0].component).toBe("search");
    db.run("UPDATE memory_vectors SET data=zeroblob(7)");
    const fallback = await s.search({ ...query, query: "sensor" });
    expect(fallback.retrieval?.mode).toBe("lexical");
    expect(fallback.items).toHaveLength(2);
    s.remember(RememberSchema.parse({ entityName: "east", content: "additional measurement" }));
    await s.index.drain();
    expect(s.index.status().generations[0].pending).toBe(0);
    await s.index.rescan();
    expect((await s.search(query)).items).toHaveLength(1);
    s.index.control("rebuild");
    await s.index.drain();
    expect((await s.search(query)).items).toHaveLength(3);
  } finally {
    db.close();
  }
});

test("query timeout is bounded, preserves lexical results, and ignores late completion", async () => {
  configure();
  setConfig({
    ...getConfig(),
    memory: {
      ...getConfig().memory,
      engine: EngineSchema.parse({ ...getConfig().memory.engine, timeoutMs: 100 }),
    },
  });
  const gate = Promise.withResolvers<Float32Array[]>();
  const s = await open(async (_, texts) => (texts[0] === "sensor" ? gate.promise : [vector()]));
  seed(s);
  await s.index.drain();
  const result = await s.search({ ...query, query: "sensor" });
  expect(result.retrieval?.mode).toBe("lexical");
  expect(result.items[0].content).toBe("sensor 0");
  gate.resolve([vector()]);
  expect((await s.search(query)).retrieval?.mode).toBe("hybrid");
  expect(JSON.stringify(s.index.errors(1))).not.toContain("sensor");
}, 3000);
