import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { optionalReferences } from "../memory/rosetta-graph";
import { logger } from "../logger";
import { withLibrary } from "./library";
import { install, managedLibrary, prepareLibrary } from "./rosetta";
import {
  baseline,
  directory,
  readSync,
  releasesSince,
  saveSync,
  snapshot,
} from "./rosetta-releases";
import type { SyncState } from "./rosetta-releases";

const hour = 3600000;
const day = 24 * hour;
const stage = () => join(directory(), ".sync");
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | undefined;
let enabled = false;

export function knowledgeUpdates() {
  if (!managedLibrary()) return { managed: false as const };
  const current = readSync();
  return { managed: true as const, ...current, syncing: !!running || existsSync(stage()) };
}

export type KnowledgeUpdates = ReturnType<typeof knowledgeUpdates>;

async function pages(file: string) {
  return withLibrary((db) => {
    const rows = db
      .query<{ path: string; title: string; text: string; code: string | null }, []>(
        "SELECT path,title,text,code FROM pages",
      )
      .all();
    const articles = new Map(rows.map((row) => [row.path, row]));
    if (!articles.size || articles.size !== rows.length)
      throw new Error("Missing or duplicate article paths");
    return articles;
  }, file);
}

async function changes(previous: string, candidate: string) {
  const before = await pages(previous);
  const after = await pages(candidate);
  const added: string[] = [],
    edited: string[] = [];
  for (const [path, page] of after) {
    const old = before.get(path);
    if (!old) added.push(page.title);
    else if (old.title !== page.title || old.text !== page.text || old.code !== page.code)
      edited.push(page.title);
    before.delete(path);
  }
  const summary = (titles: string[]) => ({
    count: titles.length,
    titles: titles.sort().slice(0, 30),
  });
  return {
    added: summary(added),
    edited: summary(edited),
    removed: summary([...before.values()].map((row) => row.title)),
  };
}

async function check(current: SyncState) {
  let failure = "Could not check for releases. Check the server’s GitHub connection.";
  try {
    const { available, releases, archive } = await releasesSince(current.version);
    if (!enabled || !managedLibrary()) return;
    current = { ...current, available, releases, checkedAt: Date.now(), error: undefined };
    if (available) {
      // Readers stay on the last verified snapshot until both the archive and article diff are ready.
      saveSync(current);
      failure =
        "The new database could not be verified or installed. The previous version is still active.";
      if (!archive) throw new Error("Missing or invalid Rosetta release asset");
      const file = join(stage(), "candidate.db");
      await install(file, archive);
      const delta = await changes(snapshot(current.version), file);
      if (!enabled || !managedLibrary()) return;
      await rename(file, snapshot(archive.version));
      saveSync({
        ...current,
        nextCheck: Date.now() + day,
        version: archive.version,
        available: 0,
        installed: { from: current.version, at: Date.now(), count: available, ...delta },
      });
      return;
    }
    saveSync({ ...current, nextCheck: Date.now() + day });
  } catch (error) {
    logger.warn(`Rosetta sync failed: ${String(error)}`);
    saveSync({ ...current, error: failure, nextCheck: Date.now() + hour });
  }
}

async function sync() {
  await prepareLibrary();
  if (!enabled || !managedLibrary()) return hour;
  const current = readSync();
  if (!existsSync(snapshot(current.version))) return hour;
  const delay = current.nextCheck - Date.now();
  if (delay > 0 && delay <= day) return delay;
  await mkdir(directory(), { recursive: true, mode: 0o700 });
  // A separate SQLite lock is released by the OS even when a client exits mid-download.
  const { Database } = await import("bun:sqlite");
  const mutex = new Database(join(directory(), "sync.lock"), { create: true });
  try {
    try {
      mutex.run("PRAGMA busy_timeout=0");
      mutex.run("BEGIN IMMEDIATE");
    } catch (error) {
      if ((error as { code?: string }).code === "SQLITE_BUSY") return 60000;
      throw error;
    }
    await rm(stage(), { recursive: true, force: true });
    await mkdir(stage(), { mode: 0o700 });
    const latest = readSync();
    if (latest.nextCheck <= Date.now() || latest.nextCheck > Date.now() + day) await check(latest);
    const saved = readSync();
    const obsolete = current.installed?.from;
    if (
      obsolete &&
      obsolete !== baseline &&
      obsolete !== saved.version &&
      saved.version !== current.version
    )
      await rm(snapshot(obsolete), { force: true });
    return Math.max(1000, saved.nextCheck - Date.now());
  } finally {
    try {
      if (mutex.inTransaction) await rm(stage(), { recursive: true, force: true });
    } finally {
      mutex.close();
    }
  }
}

export function configureLibrarySync(selected: boolean) {
  enabled = selected && managedLibrary();
  clearTimeout(timer);
  if (selected && !enabled) return optionalReferences({ limit: 1 }).then(() => undefined);
  if (!enabled || running) return running;
  running = sync()
    .catch((error: unknown) => {
      logger.warn(`Rosetta sync unavailable: ${String(error)}`);
      return hour;
    })
    .then(async (delay) => {
      if (enabled) await optionalReferences({ limit: 1 });
      running = undefined;
      if (enabled) {
        timer = setTimeout(() => void configureLibrarySync(true), delay);
        timer.unref();
      }
    });
  return running;
}
