import { readUsageFile } from "../core/proxy-files";
import { accountSnapshot, uniqueAccounts } from "../core/proxy-account-counters";
import { hasDisconnectHeartbeat } from "../core/proxy-disconnect-file";
import { withDeviceSftp } from "../core/connector";
import { createContext } from "../core/context";
import { parseFlagLegend, parseRecords } from "../core/routeros-parse";
import { containerTools } from "../tools/container";
import { getDevice } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { SocksAccessError, verifiedDirectoryEntries, verifySocksMount } from "./access";

const snapshot = accountSnapshot
  .refine(uniqueAccounts)
  .refine((s) => s.users.every((u) => Buffer.byteLength(u.username) <= 253));
const containerDetails = containerTools.find((tool) => tool.name === "get_container")!;
const maxBytes = 16 * 1024 * 1024;
const legacyMaxAgeMs = 20 * 60_000;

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
    const value = snapshot.safeParse(await readUsageFile(sftp, source, entries, maxBytes));
    if (!value.success)
      throw new SocksAccessError(502, "The SOCKS accounting snapshot is malformed.");
    const now = Date.now();
    // Even an expired control heartbeat identifies the newer one-minute publisher.
    // Only the older gate is allowed ten-minute idle heartbeats.
    const managed = entries.some((entry) => entry.filename === "disconnect-v1");
    const maxAgeMs = managed ? 90_000 : legacyMaxAgeMs;
    const ageMs = now - value.data.sampledAt;
    if (ageMs > maxAgeMs || ageMs < -(managed ? 30_000 : 5 * 60_000))
      throw new SocksAccessError(
        503,
        "SOCKS accounting has not published a current snapshot. Check the gate and router clock.",
      );
    return {
      epoch: value.data.epoch,
      sampledAt: value.data.sampledAt,
      users: value.data.users,
      historyMaxAgeMs: maxAgeMs,
      ...(hasDisconnectHeartbeat(entries) ? { disconnectSupported: true } : {}),
    };
  });
  guard();
  return result;
}
