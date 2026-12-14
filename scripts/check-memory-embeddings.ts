/// <reference types="bun" />
/** Exercise the installed tokenizer, ONNX worker, SQLite generations and bilingual recall offline. */
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaults } from "../src/embeddings/settings";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import { installed, release, dimensions } from "../src/embeddings/runtime";
import { RecallSchema, RememberSchema } from "../src/memory/knowledge";
import { openMemoryStore } from "../src/memory/store";

const cases = [
  [
    "The temperature sensor reports an overheating processor.",
    "حسگر دما داغ شدن پردازنده را گزارش می‌دهد",
  ],
  [
    "The router saves an encrypted backup every night.",
    "روتر هر شب یک نسخه پشتیبان رمزگذاری شده ذخیره می‌کند",
  ],
  ["The office wireless network uses a hidden network name.", "شبکه بی‌سیم دفتر نام مخفی دارد"],
  [
    "The battery provides power during an electricity outage.",
    "باتری هنگام قطع برق انرژی تأمین می‌کند",
  ],
  ["The fiber optic cable connects two buildings.", "کابل فیبر نوری دو ساختمان را به هم وصل می‌کند"],
  ["The server clock synchronizes with a satellite.", "ساعت سرور با ماهواره همگام می‌شود"],
  ["The cooling fan is broken and needs replacement.", "فن خنک‌کننده خراب است و باید تعویض شود"],
  [
    "The security certificate expires at the end of the month.",
    "گواهی امنیتی در پایان ماه منقضی می‌شود",
  ],
] as const;
const profile = process.argv[2] ?? defaults.profile;
if (profile !== "mini" && profile !== "mpnet" && profile !== "bge")
  throw new Error("Choose mini, mpnet or bge");
assert(installed(profile), `Install ${profile} before this offline check`);
const dir = mkdtempSync(join(tmpdir(), "recall-benchmark-"));
const path = join(dir, "facts.db");
const original = getConfig();
setConfig(
  MikrotikConfigSchema.parse({
    devices: { lab: { host: "127.0.0.1", port: 1 } },
    defaultDevice: "lab",
    memory: {
      enabled: true,
      dbPath: path,
      engine: { profile, downloads: false, timeoutMs: 30000, batchSize: 32 },
    },
  }),
);
let store: Awaited<ReturnType<typeof openMemoryStore>> | undefined;
try {
  store = await openMemoryStore(path);
  store.createEntities(["lab", "other"].map((name) => ({ name, entityType: "device" })));
  for (const [text, translation] of cases) {
    store.remember(RememberSchema.parse({ entityName: "lab", content: text }));
    // Perfect matches in another scope must never displace a permitted semantic hit.
    store.remember(RememberSchema.parse({ entityName: "other", content: translation }));
  }
  await store.index.drain();
  const gen = store.index.status().generations[0];
  assert.equal(gen.state, "active");
  assert.equal(gen.indexed, 2 * cases.length);
  assert.equal(gen.pending, 0);
  store.close();
  store = undefined;
  store = await openMemoryStore(path);
  assert.equal(store.index.status().serving, profile);
  const misses: string[] = [];
  let first = 0;
  for (const [text, translation] of cases) {
    const query = RecallSchema.parse({
      entityName: "lab",
      query: translation,
      limit: 3,
      explain: true,
    });
    const words = await store.search({ ...query, mode: "lexical" });
    assert.equal(words.items.length, 0, "The fixture must require vectors");
    const result = await store.search(query);
    assert.equal(result.retrieval?.mode, "hybrid");
    assert.equal(result.retrieval?.model, profile);
    assert(result.items.every((x) => x.entityName === "lab" && Number.isFinite(x.ranking?.vector)));
    if (result.items[0]?.content === text) first++;
    if (!result.items.some((x) => x.content === text)) misses.push(text);
  }
  const exact = RecallSchema.parse({ entityName: "lab", query: cases[0][0], explain: true });
  const match = await store.search(exact);
  assert.equal(match.items[0].content, cases[0][0]);
  assert(match.items[0].ranking!.vector > 0.95);
  const target = match.items[0];
  store.revise({ id: target.id, expectedRevision: target.revision, status: "archived" });
  assert(!(await store.search(exact)).items.some((row) => row.id === target.id));
  const rerank = installed("rerank");
  if (rerank) {
    // Give the reranker two plausible matches without changing the similarity threshold.
    const otherFan = store.remember(
      RememberSchema.parse({
        entityName: "lab",
        content: "The spare cooling fan is noisy at high speed.",
      }),
    );
    assert.deepEqual(otherFan.retired, []);
    await store.index.drain();
    const fan = RecallSchema.parse({
      query: "The cooling fan is broken",
      entityName: "lab",
      explain: true,
    });
    const candidates = await store.search(fan, false);
    assert(
      candidates.items.filter((item) => item.ranking!.vector > 0).length >= 2,
      "Need at least two eligible candidates for reranking",
    );
    if (profile === "bge") {
      // The English reranker previously promoted unrelated clock and battery facts for these ties.
      for (const [query, expected] of [
        ["فن خنک کننده خراب است", cases[6][0]],
        ["فن یدکی صدا می‌دهد", "The spare cooling fan is noisy at high speed."],
      ] as const) {
        const result = await store.search({ ...fan, query });
        assert.equal(result.items[0]?.content, expected);
        assert(result.items.every((item) => item.ranking?.rerank === undefined));
      }
      const close = await store.search({ ...fan, query: "cooling fan" });
      assert(close.items.some((item) => Number.isFinite(item.ranking?.rerank)));
    }
    const reranked = await store.search(fan, true);
    assert(
      reranked.items.some((item) => Number.isFinite(item.ranking?.rerank)),
      "No reranker output",
    );
    assert.equal(reranked.items[0].content, cases[6][0]);
  }
  assert.deepEqual(store.index.errors(1), []);
  process.stdout.write(
    `${JSON.stringify({
      profile,
      dimension: dimensions(profile),
      indexed: gen.indexed,
      queries: cases.length,
      first,
      top3: cases.length - misses.length,
      misses,
      rerank,
    })}\n`,
  );
  assert.equal(misses.length, 0, "Cross-language recall missed an expected memory");
  assert.equal(first, cases.length, "Cross-language top result regressed");
} finally {
  store?.close();
  release(profile);
  release("rerank");
  setConfig(original);
  rmSync(dir, { recursive: true, force: true });
}
