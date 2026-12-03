import { z } from "zod";
import { withDeviceSftp } from "../core/connector";
import { createContext } from "../core/context";
import { parseFlagLegend, parseRecords } from "../core/routeros-parse";
import { containerTools } from "../tools/container";
import { getDevice } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { SocksAccessError, verifiedDirectoryEntries, verifySocksMount } from "./access";

const counter = z.number().int().nonnegative();
const snapshot = z
  .object({
    version: z.literal(1),
    epoch: z.string().regex(/^[0-9a-f]{32}$/),
    sampledAt: z.number().int().positive(),
    users: z.array(
      z
        .object({
          username: z
            .string()
            .min(1)
            .refine((s) => s.isWellFormed() && Buffer.byteLength(s) <= 253 && !/\p{Cc}/u.test(s)),
          uploadBytes: counter,
          downloadBytes: counter,
          connections: counter,
          activeConnections: counter,
        })
        .refine((u) => u.activeConnections <= u.connections),
    ),
  })
  .refine((s) => new Set(s.users.map((u) => u.username)).size === s.users.length);

const containerDetails = containerTools.find((tool) => tool.name === "get_container")!;
const maxBytes = 16 * 1024 * 1024;
const filename = "usage-v1.json";
const maxAgeMs = 20 * 60_000;
const clockSkewMs = 5 * 60_000;

export const socks5UsageReadTools = [
  "list_socks5_user_access",
  "list_user_manager_users",
  "get_container",
  "list_container_mounts",
  "download_file",
] as const;

export async function getSocks5UsageSnapshot(device: string) {
  const config = getDevice(device).socks5;
  function guard() {
    for (const tool of socks5UsageReadTools) assertDeviceAccess([device], tool, "READ");
    if (getDevice(device).socks5 !== config)
      throw new SocksAccessError(409, "SOCKS accounting configuration changed during collection.");
  }
  guard();
  if (!config?.accessDirectory)
    throw new SocksAccessError(409, "SOCKS accounting is not configured.");
  const source = `${config.accessDirectory}-usage`;
  const target = { ...config, accessDirectory: config.accessDirectory };
  const ctx = createContext(undefined, device);
  ctx.risk = "READ";
  const [detail] = await Promise.all([
    containerDetails.handler({ name: target.containerName }, ctx),
    verifySocksMount(target, ctx, "/run/socks-usage", "rw", source),
  ]);
  if (typeof detail !== "string")
    throw new SocksAccessError(502, "Cannot verify SOCKS container state.");
  const row = parseRecords(detail).rows.find((r) => r.name === target.containerName);
  const flags = parseFlagLegend(detail);
  if (
    !row ||
    (row.status !== "running" &&
      !Array.from(row.flags ?? "").some((f) => flags[f]?.toLowerCase() === "running"))
  )
    throw new SocksAccessError(409, "The SOCKS accounting container is not running.");
  const result = await withDeviceSftp(device, "read", async (sftp) => {
    guard();
    const entries = await verifiedDirectoryEntries(sftp, source);
    const matches = entries.filter((entry) => entry.filename === filename);
    if (matches.length !== 1 || !matches[0].attrs.isFile() || matches[0].attrs.size > maxBytes)
      throw new SocksAccessError(409, "A valid SOCKS accounting snapshot is not available.");
    // The writer uses atomic rename. Limit the opened stream independently of
    // the directory entry because a publication can race the listing.
    const stream = sftp.createReadStream(`${source}/${filename}`, { end: maxBytes });
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > maxBytes)
        throw new SocksAccessError(502, "SOCKS accounting snapshot is too large.");
      chunks.push(Buffer.from(chunk));
    }
    const value = snapshot.safeParse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (!value.success)
      throw new SocksAccessError(502, "The SOCKS accounting snapshot is malformed.");
    const ageMs = Date.now() - value.data.sampledAt;
    if (ageMs > maxAgeMs || ageMs < -clockSkewMs)
      throw new SocksAccessError(
        503,
        "SOCKS accounting has not published a current snapshot. Check the gate and router clock.",
      );
    return { epoch: value.data.epoch, sampledAt: value.data.sampledAt, users: value.data.users };
  });
  guard();
  return result;
}
