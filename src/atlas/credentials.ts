import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DeviceConfigSchema, RotationPlanSchema } from "../config";
import type { MikrotikConfig } from "../config";
import { resolveSecret } from "../core/secret-ref";
import {
  bindRotated,
  bindVault,
  clearVaultBindings,
  rotatedAccount,
} from "../core/managed-credentials";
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

export function vaultSource(cfg: MikrotikConfig, env = process.env) {
  if (cfg.atlas?.vault !== undefined) return cfg.atlas.vault;
  return env.MIKROTIK_KEEPASS_FILE
    ? {
        path: env.MIKROTIK_KEEPASS_FILE,
        group: env.MIKROTIK_KEEPASS_GROUP ?? "MikroTik",
        secretRef: env.MIKROTIK_KEEPASS_PASSWORD_FROM ?? "env:MIKROTIK_KEEPASS_PASSWORD",
      }
    : null;
}

export async function loadInventory(cfg: MikrotikConfig, env = process.env) {
  if (!vaultSource(cfg, env) && cfg.atlas?.vault !== null) return cfg;
  const inventory = await prepareInventory(cfg, env);
  inventory.bind();
  return inventory.config;
}

// Validation must not change active bindings when a later row fails or a draft is abandoned.
export async function prepareInventory(cfg: MikrotikConfig, env = process.env) {
  const source = vaultSource(cfg, env);
  const bindings: (() => void)[] = [];
  const bind = () => {
    clearVaultBindings();
    bindings.forEach((attach) => attach());
  };
  const devices = Object.fromEntries(Object.entries(cfg.devices).filter(([, d]) => !d.vaultEntry));
  const result = () => {
    const defaultDevice = Object.hasOwn(devices, cfg.defaultDevice)
      ? cfg.defaultDevice
      : Object.keys(devices)[0];
    if (!defaultDevice) throw new Error("Keep at least one configured device.");
    return { config: { ...cfg, devices, defaultDevice }, bind };
  };
  if (!source) return result();
  const { path, group: groupPath, secretRef } = source;
  const kdbx = await keepass();
  const master = resolveSecret(secretRef);
  const credentials = new kdbx.Credentials(kdbx.ProtectedValue.fromString(master));
  const file = await readFile(path);
  const db = await kdbx.Kdbx.load(Uint8Array.from(file).buffer, credentials);
  let group = db.getDefaultGroup();
  for (const name of groupPath.split("/")) {
    const matches = group.groups.filter(
      (g) => g.name === name && g.uuid.id !== db.meta.recycleBinUuid?.id,
    );
    if (matches.length !== 1) throw new Error("Expected one matching KeePass group.");
    group = matches[0]!;
  }
  if (!group.entries.length) throw new Error("The selected KeePass group is empty.");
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
    const previous = cfg.devices[name];
    if (name in devices || (previous && previous.vaultEntry !== vaultEntry))
      throw new Error("Duplicate KeePass device name.");
    const dc = DeviceConfigSchema.parse({
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: Number(url.port || 22),
      username,
      hostKeySha256: value("HostKeySha256") || undefined,
      vaultEntry,
      tags: ["keepass"],
      disabled: previous?.disabled,
    });
    bindings.push(() =>
      bindVault(dc, () => (typeof password === "string" ? password : password.getText())),
    );
    devices[name] = dc;
  }
  return result();
}

export function rotationPlans(cfg: MikrotikConfig, raw = process.env.MIKROTIK_ROTATE_API) {
  if (cfg.atlas?.rotationDashboardPort && cfg.atlas.rotationDashboardPort !== cfg.dashboard.port)
    return {};
  if (cfg.atlas?.rotation !== undefined) return cfg.atlas.rotation ?? {};
  return raw ? RotationPlanSchema.parse(JSON.parse(raw)) : {};
}

function rotationRequirements(d: MikrotikConfig["devices"][string]) {
  const missing: string[] = [];
  if (d.disabled) missing.push("Enabled device");
  if (!d.api || d.apiInsecureTls) missing.push("REST with verified TLS");
  if (d.mac || d.vaultEntry || d.fallbackHosts?.length)
    missing.push("Single SSH host outside KeePass");
  if (!d.hostKeySha256) missing.push("Pinned SSH host key");
  if (!(d.privateKey || d.keyFilename || d.sshAgent) || d.password || d.passwordFrom)
    missing.push("Key-only SSH login");
  return missing;
}

export async function validateRotation(cfg: MikrotikConfig, plans = rotationPlans(cfg)) {
  const { assertDeviceAccess } = await import("../core/scoped-access");
  const accounts = new Set<string>();
  return Object.entries(plans).map(([name, plan]) => {
    const d = cfg.devices[name];
    assertDeviceAccess([name], "update_user", "DANGEROUS");
    if (
      cfg.readOnly ||
      cfg.approvals?.enabled ||
      !d ||
      rotationRequirements(d).length ||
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
}

export async function rotateApiPasswords(
  cfg: MikrotikConfig,
  raw = process.env.MIKROTIK_ROTATE_API,
) {
  const plans = rotationPlans(cfg, raw);
  if (!Object.keys(plans).length) return;
  const targets = await validateRotation(cfg, plans);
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
    requirements: rotationRequirements(d),
  }));
}
