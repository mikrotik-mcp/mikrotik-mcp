import { initializeWireguardHistory } from "../observability/portal-wireguard-history";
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
    initializeWireguardHistory(db);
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

function invalidProfile(): never {
  throw new AccountError(
    400,
    "Upload a self-contained client profile with declarative connection settings. Local commands, configuration includes and ambiguous keys are not supported.",
  );
}

const vpnOptions = new Set(
  (
    "client tls-client dev dev-type proto remote remote-random remote-random-hostname resolv-retry " +
    "connect-retry connect-retry-max connect-timeout connect-timeout-max nobind local port rport lport " +
    "persist-key persist-tun persist-local-ip persist-remote-ip keepalive ping ping-restart ping-exit " +
    "auth auth-nocache auth-retry cipher data-ciphers data-ciphers-fallback ncp-ciphers " +
    "tls-version-min tls-version-max tls-cipher tls-ciphersuites key-direction remote-cert-tls " +
    "verify-x509-name peer-fingerprint remote-cert-ku remote-cert-eku auth-user-pass " +
    "pull pull-filter route route-ipv6 route-nopull route-metric route-delay route-gateway " +
    "redirect-gateway redirect-private ifconfig ifconfig-ipv6 topology " +
    "dhcp-option block-outside-dns register-dns tun-mtu tun-mtu-extra mssfix fragment mtu-disc " +
    "sndbuf rcvbuf socket-flags explicit-exit-notify float fast-io push-peer-info " +
    "compress comp-lzo allow-compression verb mute mute-replay-warnings " +
    "reneg-sec reneg-bytes reneg-pkts tls-timeout hand-window tran-window tls-exit " +
    "inactive session-timeout server-poll-timeout auth-token-user echo " +
    "ca cert key tls-auth tls-crypt tls-crypt-v2 pkcs12 extra-certs"
  ).split(/\s+/),
);
const vpnInline = new Set([
  "ca",
  "cert",
  "key",
  "tls-auth",
  "tls-crypt",
  "tls-crypt-v2",
  "pkcs12",
  "extra-certs",
  "auth-user-pass",
  "peer-fingerprint",
]);
function validateOpenVpn(content: string) {
  let block = "",
    connection = false,
    client = false,
    remote = false;
  for (const raw of content.split(/\r\n|[\r\n]/)) {
    const line = raw.trim();
    if (block) {
      if (line === `</${block}>`) block = "";
      else if (line.startsWith("<")) invalidProfile();
      continue;
    }
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (line === "<connection>" && !connection) {
      connection = true;
      continue;
    }
    if (line === "</connection>" && connection) {
      connection = false;
      continue;
    }
    const tag = /^<([a-z0-9-]+)>$/.exec(line)?.[1];
    if (tag && vpnInline.has(tag)) {
      block = tag;
      continue;
    }
    const option = /^(?:--)?([a-z0-9-]+)(?:[ \t]+(.*))?$/.exec(line);
    if (!option || !vpnOptions.has(option[1]!) || line.endsWith("\\")) invalidProfile();
    // Files must travel inside the assigned profile. Bare auth-user-pass prompts the client.
    if (
      vpnInline.has(option[1]!) &&
      option[1] !== "peer-fingerprint" &&
      !(option[1] === "auth-user-pass" && !option[2]) &&
      option[2] !== "[inline]"
    )
      invalidProfile();
    if (option[1] === "client" && !option[2]) client = true;
    if (option[1] === "remote" && option[2]) remote = true;
  }
  if (block || connection || !client || !remote) invalidProfile();
}

function vpnKey(content: string): string {
  let section = "",
    hasInterface = false,
    hasPeer = false,
    encoded = "";
  const ifaceKeys = new Set([
    "privatekey",
    "address",
    "listenport",
    "dns",
    "mtu",
    "table",
    "fwmark",
  ]);
  const peerKeys = new Set([
    "publickey",
    "presharedkey",
    "endpoint",
    "allowedips",
    "persistentkeepalive",
  ]);
  for (const raw of content.split(/\r\n|[\r\n]/)) {
    const line = raw.split("#", 1)[0]!.trim();
    if (!line) continue;
    const tag = /^\[(Interface|Peer)\]$/i.exec(line)?.[1]?.toLowerCase();
    if (tag) {
      if (tag === "interface" && hasInterface) invalidProfile();
      section = tag;
      if (tag === "interface") hasInterface = true;
      else hasPeer = true;
      continue;
    }
    const option = /^([A-Za-z]+)\s*=\s*(.+)$/.exec(line);
    if (!option || !section) invalidProfile();
    const name = option[1]!.toLowerCase();
    if (!(section === "interface" ? ifaceKeys : peerKeys).has(name)) invalidProfile();
    if (name === "privatekey") {
      if (encoded) invalidProfile();
      encoded = option[2]!.trim();
    }
  }
  if (!hasInterface || !hasPeer || !/^[A-Za-z0-9+/]{43}=$/.test(encoded))
    throw new AccountError(
      400,
      "Upload a WireGuard client config with one interface private key and peer.",
    );
  const key = Buffer.from(encoded, "base64");
  if (key.toString("base64") !== encoded) invalidProfile();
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
    else validateOpenVpn(content);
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
  if (protocol === "wireguard") {
    const { assertDownloadablePeer } = await import("./account-wireguard");
    await assertDownloadablePeer(device, username, vpnKey(result.content));
  } else validateOpenVpn(result.content);
  return result.content;
}
