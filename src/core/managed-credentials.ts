import type { DeviceConfig } from "../config";

// Credentials stay outside serializable config, bound to the verified endpoint.
export function deviceBinding(d: DeviceConfig) {
  return JSON.stringify([
    d.host,
    d.port,
    d.username,
    d.hostKeySha256,
    d.apiPort,
    d.apiInsecureTls,
    d.api,
    d.vaultEntry,
    d.mac,
    d.fallbackHosts,
    d.jumpVia,
    d.jumpHost?.host,
  ]);
}

const vault = new Map<string, { endpoint: string; read: () => string }>();
const rotated = new Map<string, { username: string; password: string; at: number }>();

export function clearVaultBindings() {
  vault.clear();
}

export function bindVault(dc: DeviceConfig, read: () => string) {
  if (!dc.vaultEntry) throw new Error("Missing KeePass entry ID.");
  vault.set(dc.vaultEntry, { endpoint: deviceBinding(dc), read });
}

export function vaultPassword(dc: DeviceConfig) {
  if (!dc.vaultEntry) return undefined;
  const entry = vault.get(dc.vaultEntry);
  if (!entry || entry.endpoint !== deviceBinding(dc))
    throw new Error("KeePass binding changed or unavailable. Check the vault and restart.");
  return entry.read();
}

export function bindRotated(dc: DeviceConfig, username: string, password: string) {
  rotated.set(deviceBinding(dc), { username, password, at: Date.now() });
}

export function rotatedAccount(dc: DeviceConfig) {
  return rotated.get(deviceBinding(dc));
}
