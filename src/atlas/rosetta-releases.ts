import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { atomicWrite } from "../config-write";
import { compareVersions } from "../core/update-check";

export const baseline = "0.12.1";
export const directory = () => join(homedir(), ".mikrotik-mcp", "rosetta");
export const snapshot = (version: string) =>
  version === baseline
    ? join(homedir(), ".mikrotik-mcp", "ros-help-0.12.1-7.25.3.db")
    : join(directory(), `ros-help-${version}.db`);

const version = z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/);
const note = z.object({
  version,
  publishedAt: z.iso.datetime(),
  notes: z.string(),
});
const pages = z.object({ count: z.number(), titles: z.array(z.string()) });
const state = z.object({
  version,
  checkedAt: z.number(),
  nextCheck: z.number(),
  available: z.number(),
  releases: z.array(note),
  error: z.string().optional(),
  installed: z
    .object({
      at: z.number(),
      from: version,
      count: z.number(),
      added: pages,
      edited: pages,
      removed: pages,
    })
    .optional(),
});
export type SyncState = z.infer<typeof state>;
const manifest = () => join(directory(), "sync.json");

export function readSync(): SyncState {
  const path = manifest();
  if (existsSync(path)) {
    try {
      const current = state.parse(JSON.parse(readFileSync(path, "utf8")));
      if (existsSync(snapshot(current.version))) return current;
    } catch {
      // A damaged index cannot redirect readers away from the verified seed.
    }
  }
  return { version: baseline, checkedAt: 0, nextCheck: 0, available: 0, releases: [] };
}

export function saveSync(current: SyncState) {
  atomicWrite(manifest(), JSON.stringify(current));
}

const release = z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  published_at: z.iso.datetime().nullable(),
  body: z.string().nullable(),
  assets: z.array(
    z.object({
      name: z.string(),
      digest: z.string().nullish(),
      size: z.number().int(),
    }),
  ),
});
export type Archive = { version: string; sha256: string; size: number };

export async function releasesSince(installed: string) {
  const all = new Map<string, z.infer<typeof release>>();
  // Pre-releases can fill an entire page between two stable database snapshots.
  const signal = AbortSignal.timeout(30000);
  for (let page = 1; page <= 10; page++) {
    const url = `https://api.github.com/repos/tikoci/rosetta/releases?per_page=100&page=${page}`;
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("Cannot check Rosetta releases");
    const list = z.array(release).parse(await response.json());
    for (const entry of list) {
      const tag = entry.tag_name.replace(/^v/, "");
      if (
        !entry.draft &&
        !entry.prerelease &&
        entry.published_at &&
        version.safeParse(tag).success &&
        entry.tag_name === `v${tag}`
      )
        all.set(tag, entry);
    }
    if (all.has(installed) || list.length < 100) break;
    if (page === 10) throw new Error("Incomplete Rosetta release history");
  }
  const versions = [...all.keys()].sort((a, b) => compareVersions(b, a));
  const latest = versions[0];
  if (!latest || compareVersions(latest, installed) < 0)
    throw new Error("Stale Rosetta release feed");
  const available = versions.filter((v) => compareVersions(v, installed) > 0).length;
  const releases = versions.slice(0, 12).map((v) => {
    const item = all.get(v)!;
    return {
      version: v,
      publishedAt: item.published_at!,
      notes: (item.body ?? "").slice(0, 12000),
    };
  });
  const asset = all.get(latest)!.assets.find((a) => a.name === "ros-help.db.gz");
  const archive =
    asset &&
    asset.size > 0 &&
    asset.size <= 256 * 1024 * 1024 &&
    asset.digest?.match(/^sha256:[0-9a-f]{64}$/)
      ? { version: latest, size: asset.size, sha256: asset.digest.slice(7) }
      : undefined;
  return { available, releases, archive };
}
