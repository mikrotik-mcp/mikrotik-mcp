import { isIP } from "node:net";
import { z } from "zod";
import type { ProxyProtocol } from "../observability/proxy-usage-history";

const counter = z.number().int().nonnegative();
const timestamp = z.number().int().positive();
const token = z.string().regex(/^[a-f0-9]{32}$/);
const session = z.object({
  id: token,
  username: z
    .string()
    .min(1)
    .max(255)
    .refine(
      (value) => value.isWellFormed() && Buffer.byteLength(value) <= 255 && !/\p{Cc}/u.test(value),
    )
    .nullable(),
  sourceIp: z
    .string()
    .max(45)
    .refine((value) => !value.includes("%") && isIP(value) !== 0),
  startedAt: timestamp,
  lastSeenAt: timestamp,
  endedAt: timestamp.nullable(),
  state: z.enum(["active", "closed", "interrupted"]),
  uploadBytes: counter,
  downloadBytes: counter,
});
const snapshot = z.object({
  version: z.literal(1),
  generation: token,
  sampledAt: timestamp,
  sessions: z.array(session).max(8192),
});
export type ProxySession = z.infer<typeof session>;
export type ProxySessionSnapshot = z.infer<typeof snapshot>;
export const auditFreshMs = 90_000;

export function parseProxySessionSnapshot(raw: unknown, protocol: ProxyProtocol, now = Date.now()) {
  const data = snapshot.parse(raw);
  // Idle file-backed relays write at one-minute intervals. RouterOS can take
  // another interval to expose an atomic USB-file replacement through SFTP.
  const idleFile = protocol !== "mtproxy" && data.sessions.every((row) => row.state !== "active");
  const maxAge = idleFile ? auditFreshMs + 60_000 : auditFreshMs;
  if (now - data.sampledAt > maxAge || data.sampledAt > now + 30_000)
    throw new Error("The proxy session snapshot is stale or its clock is ahead.");
  const ids = new Set<string>();
  for (const row of data.sessions) {
    if (
      ids.has(row.id) ||
      (row.username === null && protocol !== "whatsapp") ||
      row.startedAt > row.lastSeenAt ||
      row.lastSeenAt > data.sampledAt ||
      (row.state === "closed") !== (row.endedAt !== null) ||
      (row.endedAt !== null && (row.endedAt < row.lastSeenAt || row.endedAt > data.sampledAt))
    )
      throw new Error("The proxy reported an inconsistent session.");
    ids.add(row.id);
  }
  return data;
}
