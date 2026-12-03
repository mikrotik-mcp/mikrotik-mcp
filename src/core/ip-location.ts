import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { z } from "zod";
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
class IpDatabaseUpdateError extends Error {}
class PermanentHttpError extends IpDatabaseUpdateError {}

function updateFailureMessage(error: unknown): string {
  return error instanceof IpDatabaseUpdateError
    ? error.message
    : "Could not update the IP database.";
}

function database(kind: Kind, bytes: Buffer) {
  const reader = new Reader<CityResponse & AsnResponse>(bytes);
  if (!reader.metadata.databaseType.toLowerCase().includes(kind))
    throw new IpDatabaseUpdateError(`Unexpected database type in ${kind}.mmdb`);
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

const settingsSchema = z
  .object({
    startup: z.boolean(),
    scheduled: z.boolean(),
    timeZone: z
      .string()
      .min(1)
      .max(100)
      .refine((zone) => {
        try {
          return Boolean(Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone);
        } catch {
          return false;
        }
      }, "Invalid time zone")
      .default("UTC"),
    dailyTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    retries: z.number().int().min(0).max(10),
    timeoutMinutes: z.number().int().min(1).max(60),
  })
  .strict();
export const ipUpdateSettingsPatch = settingsSchema
  .partial()
  .extend({
    timeZone: settingsSchema.shape.timeZone.removeDefault().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one setting");
const defaults = {
  startup: true,
  scheduled: true,
  dailyTime: "03:00",
  timeZone: "UTC",
  retries: 10,
  timeoutMinutes: 20,
};
let settings = { ...defaults };
const settingsPath = join(cacheDir, "updates.json");
let job: Bun.CronJob | undefined;
type FileProgress = {
  phase:
    | "Idle"
    | "Checking"
    | "Downloading"
    | "Retrying"
    | "Verifying"
    | "Updated"
    | "Current"
    | "Failed";
  received: number;
  total: number;
  detail: string;
};
const idle = (): FileProgress => ({ phase: "Idle", received: 0, total: 0, detail: "" });
const progress = { city: idle(), asn: idle() };
let lastFinished: string | null = null;
const attemptStarted = { city: 0, asn: 0 };
function transferStatus(kind: Kind) {
  const state = progress[kind];
  const elapsed = (performance.now() - attemptStarted[kind]) / 1000;
  const bytesPerSecond =
    state.phase === "Downloading" && elapsed > 0 ? state.received / elapsed : 0;
  const remaining = state.total - state.received;
  const finishesAt =
    bytesPerSecond > 0 && remaining > 0 ? Date.now() + (remaining / bytesPerSecond) * 1000 : null;
  return { ...state, bytesPerSecond, finishesAt };
}
export function ipUpdateStatus() {
  return {
    settings,
    nextDailyAt: globalThis.Bun.cron
      .parse(dailyExpression(), Date.now(), { tz: settings.timeZone })
      ?.toISOString(),
    running: Boolean(updating),
    files: { city: transferStatus("city"), asn: transferStatus("asn") },
    lastFinished,
  };
}
export function saveIpUpdateSettings(input: unknown) {
  const next = settingsSchema.parse(input);
  mkdirSync(cacheDir, { recursive: true });
  const tmp = `${settingsPath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(next));
    renameSync(tmp, settingsPath);
  } finally {
    rmSync(tmp, { force: true });
  }
  settings = next;
  schedule();
}

async function withRetry<T>(
  label: string,
  operation: () => Promise<T>,
  retrying?: (detail: string) => void,
): Promise<T> {
  const maxRetries = settings.retries;
  for (let retries = 0; ; retries++) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof PermanentHttpError || retries >= maxRetries) throw error;
      const delay = 1000 * 2 ** retries;
      retrying?.(`Retry ${retries + 1}/${maxRetries} in ${delay / 1000}s`);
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
  throw new IpDatabaseUpdateError(message);
}

async function refresh(selected: readonly Kind[]) {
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
    selected.map(async (kind) => {
      try {
        await refreshFile(kind, entries);
      } catch (error) {
        Object.assign(progress[kind], { phase: "Failed", detail: updateFailureMessage(error) });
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
    throw new IpDatabaseUpdateError(`Invalid GitHub metadata for ${name}`);
  const state = progress[kind];
  state.total = entry.size;
  if (loaded.get(kind)?.sha === entry.sha) {
    state.phase = "Current";
    return;
  }
  const bytes = await withRetry(
    name,
    async () => {
      attemptStarted[kind] = performance.now();
      Object.assign(state, { phase: "Downloading", received: 0, detail: "" });
      const res = await fetch(
        `https://raw.githubusercontent.com/${repo}/master/${folder}/${name}`,
        {
          signal: AbortSignal.timeout(settings.timeoutMinutes * 60000),
        },
      );
      checkResponse(res, name);
      if (!res.body) throw new IpDatabaseUpdateError(`Empty response for ${name}`);
      const data = Buffer.allocUnsafe(entry.size);
      for await (const chunk of res.body) {
        if (state.received + chunk.length > data.length)
          throw new IpDatabaseUpdateError(`Oversized ${name}`);
        data.set(chunk, state.received);
        state.received += chunk.length;
      }
      if (state.received !== entry.size) throw new IpDatabaseUpdateError(`Incomplete ${name}`);
      return data;
    },
    (detail) => Object.assign(state, { phase: "Retrying", detail }),
  );
  state.phase = "Verifying";
  const next = database(kind, bytes);
  if (next.sha !== entry.sha) throw new IpDatabaseUpdateError(`Content hash mismatch for ${name}`);
  const tmp = join(cacheDir, `${name}.${randomUUID()}.tmp`);
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, join(cacheDir, name));
    loaded.set(kind, next);
    state.phase = "Updated";
  } finally {
    await rm(tmp, { force: true });
  }
}
export function updateIpDatabases(target: Kind | "both" = "both") {
  if (updating) return updating;
  const selected = target === "both" ? files : [target];
  for (const kind of selected) progress[kind] = { ...idle(), phase: "Checking" };
  updating = refresh(selected)
    .catch((error) => {
      for (const kind of selected)
        Object.assign(progress[kind], { phase: "Failed", detail: updateFailureMessage(error) });
      logger.warn(`IP database update failed: ${String(error)}`);
    })
    .finally(() => {
      updating = undefined;
      lastFinished = new Date().toISOString();
    });
  return updating;
}
function dailyExpression() {
  const [hour, minute] = settings.dailyTime.split(":").map(Number);
  return `${minute} ${hour} * * *`;
}
function schedule() {
  job?.stop();
  job = settings.scheduled
    ? globalThis.Bun.cron(dailyExpression(), () => updateIpDatabases(), { tz: settings.timeZone })
    : undefined;
}
export function startIpLocationUpdates() {
  try {
    settings = settingsSchema.parse(JSON.parse(readFileSync(settingsPath, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      logger.warn(`Invalid IP database settings: ${String(error)}`);
  }
  schedule();
  if (settings.startup) void updateIpDatabases();
  return {
    stop() {
      job?.stop();
    },
  };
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
