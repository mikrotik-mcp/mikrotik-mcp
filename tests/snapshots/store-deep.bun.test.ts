/// <reference types="bun" />
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newSnapshotId } from "../../src/snapshots/format";
import { openSnapshotStore } from "../../src/snapshots/store";
import type { Snapshot } from "../../src/snapshots/store";

/** Configuration bodies and baseline pointers must persist across process restarts. */
test("snapshot CRUD, metadata listing, baselines, and persistence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-store-"));
  const path = join(dir, "nested", "snapshots.db");
  let store = await openSnapshotStore(path);
  const snapshot = (id: string, ts: number, device = "a"): Snapshot => ({
    id,
    device,
    ts,
    body: "/ip address print",
    bytes: 17,
    lines: 1,
    sha: `sha-${id}`,
    label: "before",
    rosVersion: "7.1",
  });
  try {
    expect(store.get("missing")).toBeNull();
    expect(store.latest("a")).toBeNull();
    store.insert(snapshot("s1", 10));
    store.insert(snapshot("s2", 20));
    store.insert(snapshot("s3", 30, "b"));
    expect(store.count("a")).toBe(2);
    expect(store.latest("a")?.id).toBe("s2");
    expect(store.list("a").map((s) => [s.id, s.body])).toEqual([
      ["s2", ""],
      ["s1", ""],
    ]);
    expect(store.list("a", 1, true)).toEqual([snapshot("s2", 20)]);
    expect(store.get("s1")).toEqual(snapshot("s1", 10));
    expect(store.getBaseline("a")).toBeNull();
    store.setBaseline("a", "s1", "operator", "gold", "approved");
    expect(store.getBaseline("a")).toMatchObject({
      snapshotId: "s1",
      setBy: "operator",
      label: "gold",
      notes: "approved",
    });
    store.setBaseline("a", "s2");
    expect(store.listBaselines()).toHaveLength(1);
    store.close();
    store = await openSnapshotStore(path);
    expect(store.getBaseline("a")?.snapshotId).toBe("s2");
    expect(store.get("s3")?.device).toBe("b");
    expect(store.delete([])).toBe(0);
    expect(store.delete(["s1", "absent"])).toBe(1);
    expect(store.removeBaseline("a")).toBe(true);
    expect(store.removeBaseline("a")).toBe(false);
    expect(store.count("a")).toBe(1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** SQLite open failures should propagate to callers. */
test("open rejects a directory path", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-store-error-"));
  try {
    await rejects(openSnapshotStore(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("duplicate IDs cannot replace another device's baseline snapshot", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-collision-"));
  const store = await openSnapshotStore(join(dir, "snapshot.db"));
  const a: Snapshot = {
    id: "same",
    device: "a",
    ts: 1,
    body: "same",
    bytes: 4,
    lines: 1,
    sha: "abcd",
  };
  try {
    store.insert(a);
    store.setBaseline("a", a.id);
    expect(() => store.insert({ ...a, device: "b" })).toThrow();
    expect(store.get(store.getBaseline("a")!.snapshotId)?.device).toBe("a");
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("new and legacy snapshot IDs survive token extraction and SQLite lookup", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-ids-"));
  const store = await openSnapshotStore(join(dir, "snapshot.db"));
  const ts = 123;
  const sha = "abcd1234";
  try {
    for (const id of [`snap_${ts}_${sha}`, newSnapshotId(ts, sha)]) {
      const row: Snapshot = {
        id,
        ts,
        sha,
        device: "a",
        body: "/system identity",
        bytes: 16,
        lines: 1,
      };
      store.insert(row);
      const extracted = `Snapshot captured:\n${id}  metadata`.match(/snap_\w+/)![0];
      expect(extracted).toBe(id);
      expect(store.get(extracted)).toEqual(row);
    }
    expect(store.count("a")).toBe(2);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
