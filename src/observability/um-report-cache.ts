import { createHmac, randomBytes, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { getConfig } from "../core/runtime";
import { logger } from "../logger";
import type { DeviceConfig } from "../config";
import type { UmSnapshot } from "./um-reports";

const MAX_BYTES = 32 * 1024 * 1024;
let activeKey: { directory: string; key: Buffer } | undefined;

// Older releases used an unkeyed digest of the target config as the filename.
// Recognize only their private report files, and never follow a link or load a
// whole historical report just to check the envelope.
function removeLegacyReports(directory: string): void {
  const prefix = Buffer.from('{"version":1,"snapshot":{');
  const header = Buffer.alloc(prefix.length);
  try {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !/^[0-9a-f]{64}\.json$/.test(entry.name)) continue;
      const path = join(directory, entry.name);
      let fd: number;
      try {
        fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      try {
        if (
          fstatSync(fd).isFile() &&
          readSync(fd, header) === prefix.length &&
          header.equals(prefix)
        )
          rmSync(path, { force: true });
      } finally {
        closeSync(fd);
      }
    }
  } catch {
    logger.warn(
      "Could not remove a legacy User Manager report cache. Verify cache directory permissions.",
    );
  }
}

/** Publish a complete key atomically when dashboard processes share the report directory. */
function cacheKey(directory: string): Buffer {
  if (activeKey?.directory === directory) return activeKey.key;
  const keyFile = join(directory, ".namespace-key");
  const openKey = () =>
    openSync(keyFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let fd: number;
  try {
    fd = openKey();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = join(directory, `.namespace-${randomUUID()}.tmp`);
    writeFileSync(temporary, randomBytes(32), { flag: "wx", mode: 0o600 });
    try {
      linkSync(temporary, keyFile);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    } finally {
      unlinkSync(temporary);
    }
    fd = openKey();
  }
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.size !== 32 || (process.platform !== "win32" && file.mode & 0o077))
      throw new Error("Invalid or non-private report namespace key");
    const key = readFileSync(fd);
    if (key.length !== 32) throw new Error("Incomplete report namespace key");
    removeLegacyReports(directory);
    activeKey = { directory, key };
    return key;
  } finally {
    closeSync(fd);
  }
}
const MAX_AGE = 24 * 60 * 60_000;
const sourceSchema = z.object({
  available: z.boolean(),
  rows: z.array(z.record(z.string(), z.string())).max(100_000),
  collectionMs: z.number().nonnegative().optional(),
});
const snapshotSchema = z.object({
  device: z.string(),
  collectedAt: z.number().positive(),
  collectionMs: z.number().nonnegative(),
  clock: z.object({ zone: z.string(), offsetMs: z.number().nullable() }),
  sources: z.record(z.string(), sourceSchema),
});

/** Namespace by the actual target and jump chain, not just a reusable device name. */
export function umReportCachePath(device: string): string | undefined {
  const config = getConfig();
  if (!config.dashboard.enabled || config.dashboard.dbPath === ":memory:") return;
  const chain = [];
  const seen = new Set<string>();
  let name: string | undefined = device;
  while (name && !seen.has(name)) {
    seen.add(name);
    const target: DeviceConfig | undefined = config.devices[name];
    chain.push([name, target]);
    name = target?.jumpVia;
  }
  // Keep credentials part of cache invalidation without making filenames reusable
  // password verifiers. A legacy unkeyed cache cannot establish the new binding.
  const directory = `${config.dashboard.dbPath}.um-reports`;
  try {
    const id = createHmac("sha256", cacheKey(directory))
      .update("um-report-target\0")
      .update(JSON.stringify(chain))
      .digest("hex");
    return join(directory, `v2-${id}.json`);
  } catch {
    // Missing, unreadable or damaged key: collect normally without a disk cache.
  }
}

/** Corrupt, expired, mismatched or partial files are cache misses, never reports. */
export async function loadUmReportCache(
  path: string | undefined,
  device: string,
  fields: Record<string, readonly string[]>,
): Promise<UmSnapshot | undefined> {
  if (!path) return;
  try {
    if ((await stat(path)).size > MAX_BYTES) return;
    const raw = JSON.parse(await readFile(path, "utf8"));
    if (raw.version !== 1) return;
    const snapshot = snapshotSchema.parse(raw.snapshot);
    const age = Date.now() - snapshot.collectedAt;
    if (snapshot.device !== device || age < 0 || age > MAX_AGE) return;
    const sources: Record<string, z.infer<typeof sourceSchema>> = {};
    for (const [key, keys] of Object.entries(fields)) {
      const source = snapshot.sources[key];
      if (!source) return;
      sources[key] = {
        ...source,
        rows: source.rows.map((row) =>
          Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]])),
        ),
      };
    }
    return { ...snapshot, sources } as UmSnapshot;
  } catch {
    // Unreadable/corrupt cache: collect a fresh report instead.
  }
}

/** Atomic private file: no browser storage, credentials or extra SQLite writer. */
export async function saveUmReportCache(
  path: string | undefined,
  snapshot: UmSnapshot,
): Promise<boolean> {
  if (!path || Object.values(snapshot.sources).some((source) => source.error)) return false;
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const text = JSON.stringify({ version: 1, snapshot });
    if (Buffer.byteLength(text) > MAX_BYTES) return false;
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(temp, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(temp, path);
    return true;
  } catch {
    // A read-only disk must not discard a successfully collected in-memory report.
    return false;
  } finally {
    await unlink(temp).catch(() => {});
  }
}
