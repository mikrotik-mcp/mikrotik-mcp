import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Database } from "bun:sqlite";
import type { Profile } from "./lessons";

export type Score = { completed: number; attempts: number; updated: number };
export type Scores = Record<string, Score>;
export class LabError extends Error {}

/** Keep only counters. Labels distinguish learners in the same trusted workspace. */
export class LearningStore {
  private memory?: Database;
  constructor(private readonly file: string) {}

  private async open(write: boolean) {
    if (this.memory) return this.memory;
    if (!write && !existsSync(this.file)) return;
    if (write && this.file !== ":memory:")
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const { Database } = await import("bun:sqlite");
    if (this.memory) return this.memory;
    const db = new Database(this.file, { create: write, readonly: !write });
    try {
      db.run("PRAGMA busy_timeout = 3000");
      if (write)
        db.run(`CREATE TABLE IF NOT EXISTS lessons (
        track TEXT NOT NULL, lesson TEXT NOT NULL, completed INTEGER NOT NULL,
        attempts INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(track,lesson))`);
      if (this.file === ":memory:") this.memory = db;
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /** A transaction checks the cursor again after taking the SQLite writer lock. */
  async progress(
    p: Profile,
    edit?: { lesson: string; expected: number; pass: boolean } | { lesson: string; reset: true },
  ): Promise<Scores> {
    const track = JSON.stringify([p.learner, p.routeros, p.mcp]);
    const db = await this.open(!!edit);
    if (!db) return {};
    try {
      const read = () =>
        Object.fromEntries(
          (
            db
              .query("SELECT lesson,completed,attempts,updated FROM lessons WHERE track=?")
              .all(track) as (Score & { lesson: string })[]
          ).map(({ lesson, ...score }) => [lesson, score]),
        );
      if (!edit) return read();
      return db
        .transaction(() => {
          if ("reset" in edit) {
            db.query("DELETE FROM lessons WHERE track=? AND lesson=?").run(track, edit.lesson);
          } else {
            const previous = read()[edit.lesson];
            if ((previous?.completed ?? 0) !== edit.expected)
              throw new LabError("This step has changed. Refresh the lesson before answering.");
            if (
              !previous &&
              (db.query("SELECT count(*) AS n FROM lessons").get() as { n: number }).n >= 10000
            )
              throw new LabError(
                "Progress storage is full. Reset an unused lesson or use preview.",
              );
            db.query("INSERT OR REPLACE INTO lessons VALUES (?,?,?,?,?)").run(
              track,
              edit.lesson,
              edit.expected + Number(edit.pass),
              (previous?.attempts ?? 0) + 1,
              Date.now(),
            );
          }
          return read();
        })
        .immediate();
    } finally {
      if (db !== this.memory) db.close();
    }
  }
  close() {
    this.memory?.close();
    this.memory = undefined;
  }
}

const stores = new WeakMap<object, LearningStore>();
export function workspaceStore(dashboard: { dbPath: string }) {
  let store = stores.get(dashboard);
  if (!store) {
    store = new LearningStore(
      dashboard.dbPath === ":memory:" ? ":memory:" : `${dashboard.dbPath}.learning.db`,
    );
    stores.set(dashboard, store);
  }
  return store;
}
