import { createHash } from "node:crypto";
import type { FileEntryWithStats, SFTPWrapper } from "ssh2";
import { z } from "zod";
import type { DeviceConfig } from "../config";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand, withDeviceSftp } from "../core/connector";
import { Cmd } from "../core/routeros";
import { getDevice, resolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";

export class SocksAccessError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export const setInput = z.strictObject({
  username: z
    .string()
    .min(1)
    .max(255)
    .refine(
      (s) => s.isWellFormed() && Buffer.byteLength(s) <= 255 && !/\p{Cc}/u.test(s),
      "Use the exact SOCKS username (up to 255 UTF-8 bytes).",
    ),
  enabled: z.boolean(),
});
type Target = NonNullable<DeviceConfig["socks5"]> & { accessDirectory: string };
const marker = (name: string) => `deny-${createHash("sha256").update(name, "utf8").digest("hex")}`;

function allowed(device: string, write: boolean) {
  try {
    assertDeviceAccess(
      [device],
      write ? "set_socks5_user_access" : "list_socks5_user_access",
      write ? "WRITE_IDEMPOTENT" : "READ",
    );
    assertDeviceAccess(
      [device],
      write ? "get_user_manager_user" : "list_user_manager_users",
      "READ",
    );
    assertDeviceAccess([device], "get_container", "READ");
    assertDeviceAccess([device], "list_container_mounts", "READ");
    return true;
  } catch {
    return false;
  }
}
function guard(device: string, write: boolean, target?: Target) {
  if (!allowed(device, write) || (target && getDevice(device).socks5 !== target))
    throw new SocksAccessError(
      403,
      "SOCKS access management is outside the current device scope or its configuration changed.",
    );
}

const rows = z.array(z.record(z.string(), z.unknown()));
async function readRows(cmd: Cmd, ctx: ToolContext) {
  try {
    const raw = await executeMikrotikCommand(
      `:put [:serialize to=json options=json.no-string-conversion value=[${cmd.build()}]]`,
      { ...ctx, risk: "READ" },
    );
    return rows.parse(JSON.parse(raw.trim()));
  } catch {
    throw new SocksAccessError(502, "The router did not return verifiable SOCKS access metadata.");
  }
}
export async function verifySocksMount(
  target: Target,
  ctx: ToolContext,
  mountPoint = "/run/socks-access",
  mode: "ro" | "rw" = "ro",
  source = target.accessDirectory,
) {
  const [containers, mounts] = await Promise.all([
    readRows(
      new Cmd("/container print as-value proplist=name,mountlists where").set(
        "name",
        target.containerName,
      ),
      ctx,
    ),
    readRows(new Cmd("/container mounts print as-value proplist=list,src,dst,mode"), ctx),
  ]);
  if (containers.length !== 1 || containers[0].name !== target.containerName)
    throw new SocksAccessError(409, "The configured SOCKS container was not found uniquely.");
  const refs = containers[0].mountlists;
  const lists = typeof refs === "string" ? refs.split(",") : Array.isArray(refs) ? refs : [];
  const relevant = mounts.filter(
    (m) =>
      lists.includes(m.list) &&
      typeof m.dst === "string" &&
      (m.dst === mountPoint ||
        m.dst.startsWith(`${mountPoint}/`) ||
        mountPoint.startsWith(`${m.dst}/`) ||
        m.dst === "/"),
  );
  const mount = relevant[0];
  if (
    relevant.length !== 1 ||
    mount.dst !== mountPoint ||
    mount.mode !== mode ||
    typeof mount.src !== "string" ||
    `/${mount.src.replace(/^\//, "")}` !== source
  )
    throw new SocksAccessError(
      409,
      `The SOCKS container must mount its configured directory at ${mountPoint} in ${mode} mode.`,
    );
}

async function accounts(ctx: ToolContext, name?: string) {
  const cmd = new Cmd("/user-manager user print as-value proplist=name,disabled");
  if (name !== undefined) cmd.raw("where").set("name", name);
  const found = await readRows(cmd, ctx);
  const names = new Set<string>();
  const result = found.map((row) => {
    if (
      typeof row.name !== "string" ||
      names.has(row.name) ||
      (name !== undefined && row.name !== name)
    )
      throw new SocksAccessError(502, "User Manager returned an ambiguous account identity.");
    const flag = String(row.disabled);
    if (!["true", "yes", "false", "no"].includes(flag))
      throw new SocksAccessError(502, "User Manager returned an unknown global account status.");
    names.add(row.name);
    return { username: row.name, globalDisabled: flag === "true" || flag === "yes" };
  });
  if (name !== undefined && !result.length)
    throw new SocksAccessError(404, "The exact User Manager account does not exist.");
  return result;
}

const directoryEntries = (sftp: SFTPWrapper, path: string) =>
  new Promise<FileEntryWithStats[]>((resolve, reject) => {
    sftp.readdir(path, (err, items) => (err ? reject(err) : resolve(items)));
  });

export async function verifiedDirectoryEntries(sftp: SFTPWrapper, dir: string) {
  // Check each path component in its parent's listing so an unexpected symlink
  // cannot redirect policy writes into an unrelated directory.
  let parent = "/";
  for (const component of dir.slice(1).split("/")) {
    const entries = await directoryEntries(sftp, parent);
    const matches = entries.filter((item) => item.filename === component);
    if (matches.length !== 1 || !matches[0].attrs.isDirectory())
      throw new SocksAccessError(
        409,
        "The configured SOCKS directory is missing or is not a real directory.",
      );
    parent = parent === "/" ? `/${component}` : `${parent}/${component}`;
  }
  return directoryEntries(sftp, dir);
}

async function markers(sftp: SFTPWrapper, dir: string) {
  const entries = await verifiedDirectoryEntries(sftp, dir);
  const sentinels = entries.filter((e) => e.filename === "policy-v1");
  if (sentinels.length !== 1 || !sentinels[0].attrs.isFile())
    throw new SocksAccessError(
      409,
      "The SOCKS policy-v1 sentinel is absent or not a regular file.",
    );
  const denied = new Set<string>();
  for (const entry of entries) {
    if (!/^deny-[a-f0-9]{64}$/.test(entry.filename)) continue;
    if (!entry.attrs.isFile() || denied.has(entry.filename))
      throw new SocksAccessError(
        409,
        "An invalid SOCKS deny marker was found. Inspect the policy directory.",
      );
    denied.add(entry.filename);
  }
  return denied;
}

async function changeMarker(sftp: SFTPWrapper, path: string, enabled: boolean) {
  if (enabled) {
    await new Promise<void>((resolve, reject) =>
      sftp.unlink(path, (e) => (e ? reject(e) : resolve())),
    );
  } else {
    // Creating the empty file is the entire policy write. O_EXCL never
    // truncates an existing file, including one created by another service.
    const handle = await new Promise<Buffer>((resolve, reject) =>
      sftp.open(path, "wx", 0o600, (e, h) => (e ? reject(e) : resolve(h))),
    );
    await new Promise<void>((resolve, reject) =>
      sftp.close(handle, (e) => (e ? reject(e) : resolve())),
    );
  }
}

function configured(device: string): Target | undefined {
  const target = getDevice(device).socks5;
  return target?.accessDirectory ? (target as Target) : undefined;
}
export async function listSocksAccess(ctx: ToolContext) {
  const device = resolveDeviceName(ctx.device);
  guard(device, false);
  const target = configured(device);
  if (!target) return { configured: false, canEdit: false, users: [] };
  const scoped = { ...ctx, device };
  await verifySocksMount(target, scoped);
  const [users, denied] = await Promise.all([
    accounts(scoped),
    withDeviceSftp(device, "read", async (sftp) => {
      guard(device, false, target);
      return markers(sftp, target.accessDirectory);
    }).catch((error) => {
      if (error instanceof SocksAccessError) throw error;
      throw new SocksAccessError(
        502,
        "Could not verify the SOCKS policy directory, its policy-v1 sentinel and deny markers via SFTP.",
      );
    }),
  ]);
  guard(device, false, target);
  return {
    configured: true,
    canEdit: allowed(device, true),
    users: users.map((user) => ({ ...user, enabled: !denied.has(marker(user.username)) })),
  };
}

export async function setSocksAccess(ctx: ToolContext, raw: unknown) {
  const input = setInput.parse(raw);
  const device = resolveDeviceName(ctx.device);
  guard(device, true);
  const target = configured(device);
  if (!target)
    throw new SocksAccessError(
      409,
      "Configure a dedicated SOCKS policy directory for this device.",
    );
  const scoped = { ...ctx, device };
  const file = marker(input.username);
  const success = { ok: true, ...input };
  await verifySocksMount(target, scoped);
  await accounts(scoped, input.username);
  let dispatched = false;
  try {
    await withDeviceSftp(device, "write", async (sftp) => {
      guard(device, true, target);
      const before = await markers(sftp, target.accessDirectory);
      if (before.has(file) === !input.enabled) return;
      guard(device, true, target);
      dispatched = true;
      await changeMarker(sftp, `${target.accessDirectory}/${file}`, input.enabled);
    });
  } catch (error) {
    if (!dispatched && error instanceof SocksAccessError) throw error;
    if (!dispatched)
      throw new SocksAccessError(
        502,
        "Could not verify the SOCKS policy directory and sentinel before changing access.",
      );
    // The device may have committed the atomic change just before losing the response.
  }
  guard(device, true, target);
  try {
    await verifySocksMount(target, scoped);
    const after = await withDeviceSftp(device, "read", async (sftp) => {
      guard(device, true, target);
      return markers(sftp, target.accessDirectory);
    });
    guard(device, true, target);
    if (after.has(file) === !input.enabled) return success;
  } catch (error) {
    if (error instanceof SocksAccessError && error.status === 403) throw error;
  }
  throw new SocksAccessError(
    409,
    "The requested SOCKS policy state was not confirmed. Refresh access before retrying.",
  );
}
