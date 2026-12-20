/**
 * Human approval for changes an AI asks for.
 *
 * When approvals are on, a tool call at or above the configured risk does not
 * run. It becomes a request that waits for a person in the dashboard. After the
 * person approves it, the model calls the same tool again with the same
 * arguments and that one call runs.
 *
 * An approval is for exactly one call: the tool, the router and the arguments
 * are hashed together, so an approved request cannot be spent on other
 * arguments. It is used once, and it expires.
 *
 * Only the dashboard can decide a request. There is no tool for it, so the
 * model cannot approve its own change.
 *
 * Optional SQLite storage serializes decisions and consumption across processes.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { createHmac, randomBytes } from "node:crypto";
import type { RiskLevel } from "./access";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "used" | "expired";

export interface ApprovalRequest {
  id: string;
  tool: string;
  title: string;
  risk: RiskLevel;
  device?: string;
  /** The arguments, with secrets redacted, for the person who decides. */
  args: unknown;
  /** The reason a DANGEROUS tool was given. */
  reason?: string;
  status: ApprovalStatus;
  requestedAt: number;
  expiresAt: number;
  decidedAt?: number;
  requester?: string;
  reviewer?: string;
  fourEyes?: boolean;
  /** What the person wrote when they decided. */
  note?: string;
}

export interface ApprovalPolicy {
  fourEyes?: boolean;
  persist?: boolean;
  enabled?: boolean;
  /** The lowest risk that needs approval. Default DESTRUCTIVE. */
  minRisk?: "WRITE" | "DESTRUCTIVE" | "DANGEROUS";
  /** How long a request, and then its approval, stays valid. Default 30. */
  ttlMinutes?: number;
}

const RANK: Record<RiskLevel, number> = {
  READ: 0,
  WRITE: 1,
  WRITE_IDEMPOTENT: 1,
  DESTRUCTIVE: 2,
  DANGEROUS: 3,
};
const MAX_REQUESTS = 200;

interface Entry extends ApprovalRequest {
  fingerprint: string;
}
const requests = new Map<string, Entry>();
let approvalKey = randomBytes(32);
let store: import("bun:sqlite").Database | undefined;

export async function openApprovals(path: string, key: string) {
  (await prepareStore(path, key)).activate();
}

export async function prepareApprovalQueue(
  localKey: boolean,
  directory = join(homedir(), ".mikrotik-mcp"),
) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, "approvals.db");
  let key = process.env.MIKROTIK_APPROVAL_KEY;
  if (localKey) {
    const file = join(directory, "approvals.key");
    if (!existsSync(file) && !existsSync(path))
      writeFileSync(file, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx" });
    const stat = lstatSync(file);
    if (!stat.isFile() || (process.platform !== "win32" && stat.mode & 0o077))
      throw new Error("The approval key must be a private file.");
    key = readFileSync(file, "utf8").trim();
  }
  return prepareStore(path, key ?? "");
}

async function prepareStore(path: string, key: string) {
  if (key.length < 32)
    throw new Error(
      "Persistent approvals require a private MIKROTIK_APPROVAL_KEY of at least 32 characters.",
    );
  const { Database } = await import("bun:sqlite");
  const db = new Database(path, { create: true });
  try {
    if (path !== ":memory:") chmodSync(path, 0o600);
    db.run("PRAGMA busy_timeout=5000");
    db.run("CREATE TABLE IF NOT EXISTS approval_queue (id TEXT PRIMARY KEY, entry TEXT NOT NULL)");
    return {
      activate() {
        closeApprovals();
        store = db;
        approvalKey = Buffer.from(key);
      },
      discard: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
export function closeApprovals() {
  store?.close();
  store = undefined;
  requests.clear();
  approvalKey = randomBytes(32);
}

function transaction<T>(work: () => T): T {
  const db = store;
  if (!db) return work();
  return db
    .transaction(() => {
      requests.clear();
      const before = new Map<string, string>();
      for (const { id, entry } of db
        .query<{ id: string; entry: string }, []>(
          "SELECT id,entry FROM approval_queue ORDER BY rowid",
        )
        .all()) {
        before.set(id, entry);
        requests.set(id, JSON.parse(entry));
      }
      const result = work();
      for (const id of before.keys())
        if (!requests.has(id)) db.query("DELETE FROM approval_queue WHERE id=?").run(id);
      for (const [id, item] of requests) {
        const entry = JSON.stringify(item);
        if (before.get(id) !== entry)
          db.query(
            "INSERT INTO approval_queue VALUES (?,?) ON CONFLICT(id) DO UPDATE SET entry=excluded.entry",
          ).run(id, entry);
      }
      return result;
    })
    .immediate();
}
let onRequest: ((request: ApprovalRequest) => void) | undefined;

/** Called for each new request (the server sends a notification). */
export function setApprovalNotifier(fn?: (request: ApprovalRequest) => void): void {
  onRequest = fn;
}

/** Forget every request (tests only). */
export function resetApprovals(): void {
  requests.clear();
}

/** JSON with object keys in a fixed order, so equal arguments hash equally. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function fingerprintOf(tool: string, device: string | undefined, args: unknown): string {
  return createHmac("sha256", approvalKey)
    .update("tool-approval\0")
    .update(canonical([tool, device ?? "", args]))
    .digest("hex");
}

export function needsApproval(policy: ApprovalPolicy | undefined, risk: RiskLevel): boolean {
  return policy?.enabled === true && RANK[risk] >= RANK[policy.minRisk ?? "DESTRUCTIVE"];
}

function expire(now: number): void {
  for (const [id, entry] of requests) {
    if (entry.expiresAt > now) continue;
    // A used or decided request stays a while as a record, then goes.
    if (entry.status === "pending" || entry.status === "approved") entry.status = "expired";
    if (now - entry.expiresAt > 24 * 60 * 60 * 1000) requests.delete(id);
  }
  while (requests.size > MAX_REQUESTS) requests.delete(requests.keys().next().value as string);
}

export interface ApprovalCall {
  requester?: string;
  target?: string;
  tool: string;
  title: string;
  risk: RiskLevel;
  device?: string;
  /** The real arguments: hashed, never stored. */
  args: unknown;
  /** The same arguments with secrets redacted: stored and shown. */
  shownArgs: unknown;
  reason?: string;
}

/**
 * Decide whether a call may run now. An approved request for the same call is
 * spent; otherwise the call is refused with what the model must do next.
 */
export function checkApproval(
  policy: ApprovalPolicy,
  call: ApprovalCall,
  now = Date.now(),
): { allowed: true; id: string } | { allowed: false; text: string; pendingId?: string } {
  if (policy.persist && !store)
    return {
      allowed: false,
      text: "Persistent approvals require a configured store. Restart the server.",
    };
  if (policy.fourEyes && (!call.requester || call.requester === "anonymous"))
    return { allowed: false, text: "Four-eyes approval requires an authenticated MCP subject." };
  return transaction(() => {
    expire(now);
    const fingerprint = fingerprintOf(call.tool, call.device, [
      call.requester,
      call.target,
      call.risk,
      !!policy.fourEyes,
      call.args,
    ]);
    const open = Array.from(requests.values())
      .reverse()
      .find(
        (entry) =>
          entry.expiresAt > now &&
          entry.fingerprint === fingerprint &&
          (entry.status === "pending" ||
            entry.status === "approved" ||
            entry.status === "rejected"),
      );
    if (open?.status === "approved") {
      open.status = "used";
      return { allowed: true, id: open.id };
    }
    if (open?.status === "rejected")
      return {
        allowed: false,
        text:
          `Not run: a person rejected this change (request ${open.id})` +
          `${open.note ? `: ${open.note}` : "."} Do not ask for it again. Tell the user it was rejected.`,
      };
    if (open?.status === "pending")
      return {
        pendingId: open.id,
        allowed: false,
        text:
          `Not run: request ${open.id} still waits for a person to approve it in the dashboard ` +
          "(Access page, Approvals). Do not retry in a loop. Tell the user it is waiting.",
      };

    const ttl = (policy.ttlMinutes ?? 30) * 60_000;
    const entry: Entry = {
      id: `apr_${randomBytes(4).toString("hex")}`,
      fingerprint,
      requester: call.requester,
      fourEyes: policy.fourEyes,
      tool: call.tool,
      title: call.title,
      risk: call.risk,
      device: call.device,
      args: call.shownArgs,
      reason: call.reason,
      status: "pending",
      requestedAt: now,
      expiresAt: now + ttl,
    };
    requests.set(entry.id, entry);
    try {
      onRequest?.(publicView(entry));
    } catch {
      // a failed notification must not change the answer
    }
    return {
      allowed: false,
      pendingId: entry.id,
      text:
        `Not run: this ${call.risk} change needs a person to approve it. Request ${entry.id} now ` +
        "waits in the dashboard (Access page, Approvals). Nothing was changed. Tell the user to " +
        `approve it, then call ${call.tool} again with exactly the same arguments. The request ` +
        `expires in ${policy.ttlMinutes ?? 30} minutes.`,
    };
  });
}

function publicView(entry: Entry): ApprovalRequest {
  const { fingerprint: _fingerprint, ...request } = entry;
  return request;
}

/** Every request, newest first, for the dashboard. */
export function listApprovals(now = Date.now()): ApprovalRequest[] {
  return transaction(() => {
    expire(now);
    return Array.from(requests.values()).reverse().map(publicView);
  });
}

/**
 * A person approves or rejects a pending request. An approval is valid for a
 * full time-to-live from the moment it is given.
 */
export function decideApproval(
  id: string,
  approve: boolean,
  note: string | undefined,
  ttlMinutes = 30,
  now = Date.now(),
  reviewer?: string,
): ApprovalRequest | null {
  return transaction(() => {
    expire(now);
    const entry = requests.get(id);
    if (!entry || entry.status !== "pending") return null;
    if (entry.fourEyes && (!reviewer || reviewer === "anonymous" || entry.requester === reviewer))
      return null;
    entry.reviewer = reviewer;
    entry.status = approve ? "approved" : "rejected";
    entry.decidedAt = now;
    entry.expiresAt = now + ttlMinutes * 60_000;
    entry.note = note?.trim().slice(0, 500) || undefined;
    return publicView(entry);
  });
}

export function consumeElicited(id: string) {
  return transaction(() => {
    expire(Date.now());
    const item = requests.get(id);
    if (!item || item.fourEyes || item.status !== "pending") return false;
    item.status = "used";
    item.decidedAt = Date.now();
    return true;
  });
}
