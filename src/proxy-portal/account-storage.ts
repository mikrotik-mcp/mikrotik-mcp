import { createPrivateKey, createPublicKey } from "node:crypto";
import { lstat, mkdir, open } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { getConfig } from "../core/runtime";

export type VpnProtocol = "openvpn" | "wireguard";
export class AccountError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function assertAccount(username: string) {
  if (
    !username ||
    !username.isWellFormed() ||
    Buffer.byteLength(username) > 255 ||
    /\p{Cc}/u.test(username)
  )
    throw new AccountError(400, "Invalid account identity.");
}

async function privateDbPath(base: string) {
  if (base === ":memory:") return base;
  const dir = `${base}.portal`;
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (
    !stat.isDirectory() ||
    (stat.mode & 0o077) !== 0 ||
    (process.getuid && stat.uid !== process.getuid())
  )
    throw new AccountError(503, "The portal profile directory must be private.");
  const path = join(dir, "accounts.sqlite");
  const handle = await open(
    path,
    constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    const file = await handle.stat();
    if (!file.isFile() || file.nlink !== 1 || (process.getuid && file.uid !== process.getuid()))
      throw new AccountError(503, "Invalid portal profile storage.");
    if (file.mode & 0o077) await handle.chmod(0o600);
  } finally {
    await handle.close();
  }
  return path;
}

let accountStore: { base: string; database: Promise<Database> } | undefined;

async function openAccountDb(base: string) {
  const { Database } = await import("bun:sqlite");
  const path = await privateDbPath(base);
  const db = new Database(path);
  try {
    db.exec(`PRAGMA busy_timeout=1000;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS portal_vpn_profile (
        device TEXT NOT NULL, username TEXT NOT NULL, protocol TEXT NOT NULL,
        content TEXT NOT NULL, peer TEXT,
        PRIMARY KEY(device,username,protocol), UNIQUE(device,peer)
      );
      CREATE TABLE IF NOT EXISTS portal_wg_presence (
        device TEXT NOT NULL, username TEXT NOT NULL, peer TEXT NOT NULL,
        seen INTEGER NOT NULL, active INTEGER NOT NULL, ip TEXT, up INTEGER NOT NULL, down INTEGER NOT NULL,
        PRIMARY KEY(device,username)
      );
      CREATE TABLE IF NOT EXISTS portal_wg_usage (
        device TEXT NOT NULL, username TEXT NOT NULL, day INTEGER NOT NULL, up INTEGER NOT NULL, down INTEGER NOT NULL,
        PRIMARY KEY(device,username,day)
      );`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Reuse the private database across polls and close it when the dashboard store changes. */
export async function withAccountDb<T>(run: (db: Database) => T): Promise<T> {
  const base = getConfig().dashboard.dbPath;
  if (accountStore?.base !== base) {
    const previous = accountStore;
    const database = openAccountDb(base);
    accountStore = { base, database };
    if (previous)
      void previous.database.then(
        (db) => db.close(),
        () => {},
      );
    void database.catch(() => {
      if (accountStore?.database === database) accountStore = undefined;
    });
  }
  return run(await accountStore.database);
}

function vpnKey(content: string): string {
  const sections = content.split(/^\s*\[([^\]\r\n]+)\]\s*$/m);
  const interfaceText = sections[sections.indexOf("Interface") + 1] ?? "";
  const matches = [...interfaceText.matchAll(/^\s*PrivateKey\s*=\s*([A-Za-z0-9+/]{43}=)\s*$/gm)];
  if (matches.length !== 1 || !sections.includes("Interface") || !sections.includes("Peer"))
    throw new AccountError(
      400,
      "Upload a WireGuard client config with an interface private key and peer.",
    );
  const key = Buffer.from(matches[0]![1]!, "base64");
  const privateKey = createPrivateKey({
    format: "der",
    type: "pkcs8",
    key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), key]),
  });
  const publicKey = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  return publicKey.subarray(-32).toString("base64");
}

export async function setAccountVpnProfile(
  device: string,
  username: string,
  protocol: VpnProtocol,
  content: string | null,
  enabled = false,
) {
  assertAccount(username);
  if (protocol !== "wireguard" && protocol !== "openvpn")
    throw new AccountError(400, "Unknown VPN profile format.");
  let peer: string | null = null;
  if (content !== null) {
    if (
      typeof content !== "string" ||
      Buffer.byteLength(content) > 128 * 1024 ||
      content.includes("\0")
    )
      throw new AccountError(400, "The client profile exceeds the accepted format or size.");
    if (protocol === "wireguard") peer = vpnKey(content);
    else if (!/^\s*client\s*$/m.test(content) || !/^\s*remote\s+\S+/m.test(content))
      throw new AccountError(400, "Upload an OpenVPN client profile with a remote endpoint.");
  }
  const persist = () =>
    withAccountDb((db) =>
      db
        .transaction(() => {
          if (protocol === "wireguard") {
            const owner = db
              .query<{ username: string }, [string, string | null]>(
                "SELECT username FROM portal_vpn_profile WHERE device=? AND peer=?",
              )
              .get(device, peer);
            if (owner && owner.username !== username)
              throw new AccountError(409, "This client key already belongs to another account.");
            db.query(
              "DELETE FROM portal_wg_presence WHERE device=? AND username=? AND peer IS NOT ?",
            ).run(device, username, peer);
          }
          if (content === null) {
            db.query(
              "DELETE FROM portal_vpn_profile WHERE device=? AND username=? AND protocol=?",
            ).run(device, username, protocol);
          } else {
            db.query(`INSERT INTO portal_vpn_profile VALUES(?,?,?,?,?)
        ON CONFLICT(device,username,protocol) DO UPDATE SET content=excluded.content,peer=excluded.peer`).run(
              device,
              username,
              protocol,
              content,
              peer,
            );
          }
        })
        .immediate(),
    );
  if (protocol !== "wireguard") return persist();
  const { syncVerifiedPeer, withPeerChange } = await import("./account-wireguard");
  await withPeerChange(device, async () => {
    const old = await withAccountDb((db) =>
      db
        .query<{ peer: string }, [string, string]>(
          "SELECT peer FROM portal_vpn_profile WHERE device=? AND username=? AND protocol='wireguard'",
        )
        .get(device, username),
    );
    if (peer && peer !== old?.peer) await syncVerifiedPeer(device, username, peer, false);
    if (old && old.peer !== peer) await syncVerifiedPeer(device, username, old.peer, false, true);
    if (peer && !enabled && peer === old?.peer)
      await syncVerifiedPeer(device, username, peer, false);
    await persist();
    if (peer && enabled) await syncVerifiedPeer(device, username, peer, true);
  });
}

export async function listAccountVpnProfiles(device: string) {
  return withAccountDb((db) =>
    db
      .query<{ username: string; protocol: VpnProtocol }, [string]>(
        "SELECT username,protocol FROM portal_vpn_profile WHERE device=? ORDER BY username,protocol",
      )
      .all(device),
  );
}

export async function hasAccountVpnProfile(
  device: string,
  username: string,
  protocol: VpnProtocol,
) {
  assertAccount(username);
  return withAccountDb(
    (db) =>
      !!db
        .query("SELECT 1 FROM portal_vpn_profile WHERE device=? AND username=? AND protocol=?")
        .get(device, username, protocol),
  );
}

export async function readAccountVpnProfile(
  device: string,
  username: string,
  protocol: VpnProtocol,
) {
  assertAccount(username);
  const result = await withAccountDb((db) =>
    db
      .query<{ content: string }, [string, string, string]>(
        "SELECT content FROM portal_vpn_profile WHERE device=? AND username=? AND protocol=?",
      )
      .get(device, username, protocol),
  );
  if (!result)
    throw new AccountError(404, "Your administrator has not assigned a client profile yet.");
  return result.content;
}
