import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import ipaddr from "ipaddr.js";
import { Reader } from "maxmind";
import type { CityResponse, AsnResponse } from "maxmind";
import { PROJECT_ROOT } from "../paths";
import { logger } from "../logger";

const files = ["city", "asn"] as const;
type Kind = (typeof files)[number];
const repo = "mikrotik-mcp/mikrotik-mcp";
const folder = "assets/iplocation";
const cacheDir = join(homedir(), ".mikrotik-mcp", "iplocation");
function database(kind: Kind, bytes: Buffer) {
  const reader = new Reader<CityResponse & AsnResponse>(bytes);
  if (!reader.metadata.databaseType.toLowerCase().includes(kind))
    throw new Error(`Unexpected database type in ${kind}.mmdb`);
  const sha = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  return { reader, sha };
}
const loaded = new Map<Kind, ReturnType<typeof database>>();
let opening: Promise<void> | undefined;
let updating: Promise<void> | undefined;
function openLocal() {
  return (opening ??= Promise.all(
    files.map(async (kind) => {
      for (const dir of [cacheDir, join(PROJECT_ROOT, folder)]) {
        try {
          loaded.set(kind, database(kind, await readFile(join(dir, `${kind}.mmdb`))));
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT")
            logger.warn(`Could not open ${kind}.mmdb: ${String(error)}`);
        }
      }
    }),
  ).then(() => {}));
}

const maxRetries = 10;
const downloadTimeoutMs = 20 * 60 * 1000;

class PermanentHttpError extends Error {}

async function withRetry<T>(label: string, operation: () => Promise<T>): Promise<T> {
  for (let retries = 0; ; retries++) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof PermanentHttpError || retries >= maxRetries) throw error;
      const delay = 1000 * 2 ** retries;
      logger.warn(`${label}: retry ${retries + 1}/${maxRetries} in ${delay} ms: ${String(error)}`);
      await sleep(delay);
    }
  }
}

function checkResponse(response: Response, label: string) {
  if (response.ok) return;
  const message = `${label}: HTTP ${response.status}`;
  if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status))
    throw new PermanentHttpError(message);
  throw new Error(message);
}

async function refresh() {
  await openLocal();
  const entries = await withRetry("GitHub database listing", async () => {
    const listing = await fetch(
      `https://api.github.com/repos/${repo}/contents/${folder}?ref=master`,
      {
        signal: AbortSignal.timeout(15000),
      },
    );
    checkResponse(listing, "GitHub database listing");
    return (await listing.json()) as GitFile[];
  });
  await mkdir(cacheDir, { recursive: true });
  await Promise.all(
    files.map(async (kind) => {
      try {
        await refreshFile(kind, entries);
      } catch (error) {
        logger.warn(`Could not update ${kind}.mmdb: ${String(error)}`);
      }
    }),
  );
}
type GitFile = { name: string; sha: string; size: number };
async function refreshFile(kind: Kind, entries: GitFile[]) {
  const name = `${kind}.mmdb`;
  const entry = entries.find((item) => item.name === name);
  if (
    !entry ||
    !/^[a-f\d]{40}$/.test(entry.sha) ||
    !Number.isSafeInteger(entry.size) ||
    entry.size <= 0 ||
    entry.size > 256 * 1024 * 1024
  )
    throw new Error(`Invalid GitHub metadata for ${name}`);
  if (loaded.get(kind)?.sha === entry.sha) return;
  const bytes = await withRetry(name, async () => {
    const res = await fetch(`https://raw.githubusercontent.com/${repo}/master/${folder}/${name}`, {
      signal: AbortSignal.timeout(downloadTimeoutMs),
    });
    checkResponse(res, name);
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length !== entry.size) throw new Error(`Incomplete ${name}`);
    return data;
  });
  const next = database(kind, bytes);
  if (next.sha !== entry.sha) throw new Error(`Content hash mismatch for ${name}`);
  const tmp = join(cacheDir, `${name}.${randomUUID()}.tmp`);
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, join(cacheDir, name));
    loaded.set(kind, next);
  } finally {
    await rm(tmp, { force: true });
  }
}
export function startIpLocationUpdates() {
  const update = () =>
    (updating ??= refresh()
      .catch((error) => {
        logger.warn(`IP database update failed: ${String(error)}`);
      })
      .finally(() => {
        updating = undefined;
      }));
  void update();
  return globalThis.Bun.cron("0 3 * * *", update, { tz: "UTC" });
}

export async function lookupIpLocation(ip: string) {
  await openLocal();
  if (loaded.size < files.length) await updating;
  const cityMatch = loaded.get("city")?.reader.getWithPrefixLength(ip);
  const city = cityMatch?.[0];
  const prefix = cityMatch?.[1];
  const family = ip.includes(":") ? ipaddr.IPv6 : ipaddr.IPv4;
  const network =
    city && prefix !== undefined
      ? `${family.networkAddressFromCIDR(`${ip}/${prefix}`).toString()}/${prefix}`
      : undefined;
  const asn = loaded.get("asn")?.reader.get(ip);
  return {
    city,
    asn,
    network,
    country: city?.country?.names?.en,
    country_code: city?.country?.iso_code,
    cityName: city?.city?.names?.en,
    region: city?.subdivisions?.[0]?.names?.en,
    continent: city?.continent?.names?.en,
    timezone: city?.location?.time_zone,
    latitude: city?.location?.latitude,
    longitude: city?.location?.longitude,
    asnNumber: asn?.autonomous_system_number,
    asn_organization: asn?.autonomous_system_organization,
  };
}
