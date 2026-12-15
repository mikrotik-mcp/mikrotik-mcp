/// <reference types="bun" />
import { expect, test } from "bun:test";
import { openMemoryStore } from "../../src/memory/store";
import { assertMemorySafe } from "../../src/memory/knowledge";
import { Batch, Prepare } from "../../src/memory/journal";

test("private key detection stays line-local with repeated PEM prefixes", () => {
  const prefixes = "-----BEGIN".repeat(20000);
  expect(() => assertMemorySafe(prefixes)).not.toThrow();
  expect(() => assertMemorySafe(`${prefixes}\nPRIVATE KEY-----`)).not.toThrow();
  expect(() => assertMemorySafe(`${prefixes} openssh private key-----`)).toThrow(
    "credential vault",
  );
});

test("atomic batches replay without duplicating goals, lesson displays are assessed once", async () => {
  const store = await openMemoryStore(":memory:");
  try {
    const entityName = "edge";
    store.createEntities([{ name: entityName, entityType: "device" }]);
    const items = [
      { type: "lesson", content: "Check uplink counters" },
      { type: "goal", content: "Audit uplink capacity" },
    ];
    const batch = Batch.parse({ entityName, items, requestId: "initial" });
    const j = store.journal;
    const first = j.batch(batch);
    expect(j.batch(batch)).toEqual({ ...first, replayed: true });
    expect(() => j.batch({ ...batch, items: [] })).toThrow();
    expect(() => j.batch({ ...batch, items: batch.items.slice(1) })).toThrow("already exists");
    expect(j.brief({ entityName, limit: 8 }).recent).toHaveLength(2);
    const ctx = await j.prepare(Prepare.parse({ entityName, query: "uplink" }));
    expect(ctx.lessons).toHaveLength(1);
    const id = ctx.lessons[0].surfaceId;
    const outcome = { surfaceId: id, outcome: "followed" as const, note: "Read counters" };
    j.follow(outcome);
    expect(() => j.follow(outcome)).toThrow();
    expect(j.dashboard().lessons[0]).toMatchObject({ shown: 1, followed: 1 });
    const goal = j.goals({ entityName })[0];
    const change = {
      entityName,
      id: goal.id,
      expectedRevision: goal.revision,
      status: "done" as const,
    };
    j.update(change);
    expect(() => j.update(change)).toThrow();
    expect(j.brief({ entityName, limit: 3 }).goals).toEqual([]);
    store.deleteEntities([entityName]);
    expect(j.dashboard().events).toEqual([]);
  } finally {
    store.close();
  }
});
test("rejecting unsafe content rolls the entire journal batch back", async () => {
  const store = await openMemoryStore(":memory:");
  try {
    store.createEntities([{ name: "east", entityType: "device" }]);
    const request = Batch.parse({
      entityName: "east",
      requestId: "unsafe",
      items: [
        { type: "fact", content: "new transit" },
        { type: "decision", content: "password=never-save" },
      ],
    });
    expect(() => store.journal.batch(request)).toThrow("credential vault");
    expect(store.stats().observations).toBe(0);
    store.journal.batch({ ...request, items: request.items.slice(0, 1) });
    expect(() => store.journal.batch(request)).toThrow("credential vault");
  } finally {
    store.close();
  }
});

test("similar timeline entries remain active for explicit review", async () => {
  const store = await openMemoryStore(":memory:");
  try {
    const entityName = "edge";
    store.createEntities([{ name: entityName, entityType: "device" }]);
    store.journal.batch(
      Batch.parse({
        entityName,
        requestId: "sensors",
        items: ["overheating", "very hot"].map((value) => ({
          type: "activity",
          content: `The router temperature sensor is ${value}.`,
        })),
      }),
    );
    expect(store.health()).toMatchObject({ active: 2, archived: 0 });
  } finally {
    store.close();
  }
});
