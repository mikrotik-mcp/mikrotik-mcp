import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { DeviceConfigSchema } from "../config";
import type { MikrotikConfig } from "../config";
import { resolveSecret } from "../core/secret-ref";
import { bindRotated, bindVault, rotatedAccount } from "../core/managed-credentials";
import { executeMikrotikCommand } from "../core/connector";
import { createContext } from "../core/context";
import { Cmd, looksLikeError } from "../core/routeros";

export async function keepass() {
  const { default: kdbx } = await import("kdbxweb");
  const { argon2d, argon2id } = await import("hash-wasm");
  kdbx.CryptoEngine.setArgon2Impl(
    async (password, salt, memorySize, iterations, hashLength, parallelism, type, version) => {
      if (version !== 0x13 || memorySize > 524288 || iterations > 100 || parallelism > 64)
        throw new Error("Unsupported KeePass KDF parameters.");
      const derive = type === kdbx.CryptoEngine.Argon2TypeArgon2id ? argon2id : argon2d;
      const bytes = await derive({
        password: new Uint8Array(password),
        salt: new Uint8Array(salt),
        memorySize,
        iterations,
        hashLength,
        parallelism,
        outputType: "binary",
      });
      return bytes.slice().buffer;
    },
  );
  return kdbx;
}

export async function loadInventory(cfg: MikrotikConfig, env = process.env) {
  const path = env.MIKROTIK_KEEPASS_FILE;
  if (!path) return cfg;
  const kdbx = await keepass();
  const master = resolveSecret(
    env.MIKROTIK_KEEPASS_PASSWORD_FROM ?? "env:MIKROTIK_KEEPASS_PASSWORD",
  );
  const credentials = new kdbx.Credentials(kdbx.ProtectedValue.fromString(master));
  const file = await readFile(path);
  const db = await kdbx.Kdbx.load(Uint8Array.from(file).buffer, credentials);
  let group = db.getDefaultGroup();
  for (const name of (env.MIKROTIK_KEEPASS_GROUP ?? "MikroTik").split("/")) {
    const matches = group.groups.filter(
      (g) => g.name === name && g.uuid.id !== db.meta.recycleBinUuid?.id,
    );
    if (matches.length !== 1) throw new Error("Expected one matching KeePass group.");
    group = matches[0]!;
  }
  if (!group.entries.length) throw new Error("The selected KeePass group is empty.");
  const devices = { ...cfg.devices };
  for (const entry of group.entries) {
    const value = (key: string) => {
      const field = entry.fields.get(key);
      return typeof field === "string" ? field : (field?.getText() ?? "");
    };
    const name = value("Title").trim(),
      username = value("UserName").trim(),
      password = entry.fields.get("Password");
    if (
      !/^[a-zA-Z0-9][\w.-]{0,80}$/.test(name) ||
      !username ||
      !password ||
      !value("Password") ||
      (entry.times.expires && entry.times.expiryTime && entry.times.expiryTime <= new Date())
    )
      throw new Error("Invalid or expired KeePass device entry.");
    const rawUrl = value("URL");
    if (!URL.canParse(rawUrl)) throw new Error("Invalid KeePass device URL.");
    const url = new URL(rawUrl);
    if (
      url.protocol !== "ssh:" ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !["", "/"].includes(url.pathname)
    )
      throw new Error("Use ssh://host:port as the KeePass URL.");
    const vaultEntry = entry.uuid.id;
    if (name in devices && devices[name]?.vaultEntry !== vaultEntry)
      throw new Error("Duplicate KeePass device name.");
    const dc = DeviceConfigSchema.parse({
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: Number(url.port || 22),
      username,
      hostKeySha256: value("HostKeySha256") || undefined,
      vaultEntry,
      tags: ["keepass"],
      disabled: devices[name]?.disabled,
    });
    bindVault(dc, () => (typeof password === "string" ? password : password.getText()));
    devices[name] = dc;
  }
  return {
    ...cfg,
    devices,
    defaultDevice: Object.hasOwn(devices, cfg.defaultDevice)
      ? cfg.defaultDevice
      : Object.keys(devices)[0]!,
  };
}

const rotation = z.record(
  z.string().min(1),
  z.strictObject({
    username: z.string().regex(/^[A-Za-z][\w.-]{0,63}$/),
    host: z.string().min(1),
    hostKeySha256: z.string().min(1),
  }),
);

export async function rotateApiPasswords(
  cfg: MikrotikConfig,
  raw = process.env.MIKROTIK_ROTATE_API,
) {
  if (!raw) return;
  const { assertDeviceAccess } = await import("../core/scoped-access");
  const plans = rotation.parse(JSON.parse(raw));
  const accounts = new Set<string>();
  const targets = Object.entries(plans).map(([name, plan]) => {
    const d = cfg.devices[name];
    assertDeviceAccess([name], "update_user", "DANGEROUS");
    if (
      cfg.readOnly ||
      cfg.approvals?.enabled ||
      !d ||
      d.disabled ||
      !d.api ||
      d.mac ||
      d.vaultEntry ||
      d.apiInsecureTls ||
      d.fallbackHosts?.length ||
      !(d.privateKey || d.keyFilename || d.sshAgent) ||
      d.password ||
      d.passwordFrom ||
      d.username.toLowerCase() === plan.username.toLowerCase() ||
      plan.username.toLowerCase() === "admin" ||
      d.host !== plan.host ||
      d.hostKeySha256 !== plan.hostKeySha256
    )
      throw new Error(
        "Unsafe API rotation configuration. Check dedicated accounts, SSH key, host pin, TLS and write policy.",
      );
    const account = JSON.stringify([plan.hostKeySha256, plan.username]);
    if (accounts.has(account)) throw new Error("Duplicate API rotation account.");
    accounts.add(account);
    return { name, d, username: plan.username };
  });
  for (const { name, d, username } of targets) {
    const ctx = { ...createContext(undefined, name), sshOnly: true };
    const password = randomBytes(32).toString("base64url");
    const command = new Cmd("/user set").set("numbers", username).set("password", password).build();
    try {
      const answer = await executeMikrotikCommand(command, ctx);
      if (looksLikeError(answer) || answer.trim()) throw new Error("Unexpected reply");
      bindRotated(d, username, password);
      const verify = createContext(undefined, name);
      const resources = await executeMikrotikCommand("/system resource print", verify);
      if (verify.transport !== "rest" || !resources.trim() || looksLikeError(resources))
        throw new Error("REST account verification failed");
    } catch {
      throw new Error(
        "API password rotation failed or was not confirmed. Check the dedicated account via SSH before restarting.",
      );
    }
  }
}

export function credentialStatus(cfg: MikrotikConfig) {
  return Object.entries(cfg.devices).map(([name, d]) => ({
    name,
    disabled: !!d.disabled,
    vault: !!d.vaultEntry,
    pinned: !!d.hostKeySha256,
    api: !!d.api,
    rotatedAt: rotatedAccount(d)?.at,
  }));
}
