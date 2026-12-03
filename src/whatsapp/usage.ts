import { z } from "zod";
import { accountSnapshot, trafficCounters, uniqueAccounts } from "../core/proxy-account-counters";
import { hasDisconnectHeartbeat } from "../core/proxy-disconnect-file";
import { withDeviceSftp } from "../core/connector";
import { createContext } from "../core/context";
import { getDevice } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import {
  ProxyFileError,
  readUsageFile,
  verifiedDirectoryEntries,
  verifyProxyMount,
} from "../core/proxy-files";
import { readProxyContainer } from "../observability/proxy-service";
import type { UsageReading } from "../observability/proxy-usage-history";

const counter = z.number().int().nonnegative();
const channel = z
  .strictObject({
    uploadBytes: counter,
    downloadBytes: counter,
    connections: counter,
    activeConnections: counter,
    backendUp: z.boolean().nullable(),
  })
  .refine((value) => value.activeConnections <= value.connections);
const schema = z.strictObject({
  version: z.literal(1),
  sampledAt: z.number().int().positive(),
  epoch: z.string().regex(/^[0-9a-f]{32}$/),
  managedAccess: z.boolean().optional(),
  leaseSeconds: z.number().int().positive().nullable().optional(),
  chat: channel,
  media: channel,
});

export function assertWhatsAppUsageAccess(device: string) {
  for (const name of [
    "get_whatsapp_proxy_usage",
    "get_container",
    "list_container_mounts",
    "download_file",
  ])
    assertDeviceAccess([device], name, "READ");
}

/** These two identities are fixed HAProxy traffic channels, never client identifiers. */
export function parseWhatsAppSnapshot(raw: unknown, source: string, now = Date.now()) {
  const snapshot = schema.parse(raw);
  if (now - snapshot.sampledAt > 90_000 || snapshot.sampledAt > now + 30_000)
    throw new ProxyFileError(503, "WhatsApp usage snapshot is stale or the device clock is ahead.");
  return {
    epoch: source,
    generation: snapshot.epoch,
    portalLeaseSeconds: snapshot.managedAccess === true ? (snapshot.leaseSeconds ?? null) : null,
    live: {
      sampledAt: snapshot.sampledAt,
      chat: {
        activeConnections: snapshot.chat.activeConnections,
        backendUp: snapshot.chat.backendUp,
      },
      media: {
        activeConnections: snapshot.media.activeConnections,
        backendUp: snapshot.media.backendUp,
      },
    },
    users: (["chat", "media"] as const).map((username) => {
      const { uploadBytes, downloadBytes, connections, activeConnections } = snapshot[username];
      return { username, uploadBytes, downloadBytes, connections, activeConnections };
    }),
  } satisfies UsageReading;
}

const accountsSchema = accountSnapshot
  .extend({
    shared: trafficCounters.refine((row) => row.activeConnections <= row.connections),
  })
  .refine(uniqueAccounts);

export function parseWhatsAppAccounts(raw: unknown, now = Date.now()) {
  const snapshot = accountsSchema.parse(raw);
  if (now - snapshot.sampledAt > 90_000 || snapshot.sampledAt > now + 30_000)
    throw new ProxyFileError(503, "WhatsApp account telemetry is stale.");
  return snapshot;
}

export async function readWhatsAppUsage(
  device: string,
  observedContainer?: Awaited<ReturnType<typeof readProxyContainer>>,
  includeAccounts = false,
) {
  const config = getDevice(device).whatsapp;
  function guard() {
    assertWhatsAppUsageAccess(device);
    if (getDevice(device).whatsapp !== config)
      throw new ProxyFileError(409, "WhatsApp accounting configuration changed.");
  }
  guard();
  if (!config?.usageDirectory)
    throw new ProxyFileError(409, "WhatsApp accounting is unconfigured.");
  const { containerName, usageDirectory } = config;
  const ctx = createContext(undefined, device);
  ctx.risk = "READ";
  const [container] = await Promise.all([
    observedContainer?.name === containerName
      ? observedContainer
      : readProxyContainer(device, containerName),
    verifyProxyMount(containerName, ctx, "/run/whatsapp-usage", "rw", usageDirectory),
  ]);
  if (!container.state.split(", ").includes("running"))
    throw new ProxyFileError(409, "WhatsApp container is not running.");
  const canReadAccounts = () => {
    if (!includeAccounts) return false;
    try {
      assertDeviceAccess([device], "list_whatsapp_user_access", "READ");
      return true;
    } catch {
      return false;
    }
  };
  const raw = await withDeviceSftp(device, "read", async (sftp) => {
    guard();
    const entries = await verifiedDirectoryEntries(sftp, usageDirectory);
    const channels = parseWhatsAppSnapshot(
      await readUsageFile(sftp, usageDirectory, entries, 8192),
      JSON.stringify([containerName, usageDirectory]),
    );
    // Older and unmanaged images publish channel counters only. A missing or unrelated
    // account snapshot must not interrupt that independent history.
    let accounts: ReturnType<typeof parseWhatsAppAccounts> | null = null;
    if (
      channels.portalLeaseSeconds !== null &&
      canReadAccounts() &&
      entries.some((entry) => entry.filename === "accounts.json")
    ) {
      try {
        accounts = parseWhatsAppAccounts(
          await readUsageFile(sftp, usageDirectory, entries, 16 * 1024 * 1024, "accounts.json"),
        );
      } catch {
        accounts = null;
      }
    }
    return { channels, accounts, disconnectSupported: hasDisconnectHeartbeat(entries) };
  });
  guard();
  return {
    ...raw.channels,
    accounts: canReadAccounts() ? raw.accounts : null,
    disconnectSupported: raw.disconnectSupported,
  };
}
