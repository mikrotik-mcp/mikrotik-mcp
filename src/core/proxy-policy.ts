import { createHash, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import type { SFTPWrapper } from "ssh2";
import { z } from "zod";

import { createContext } from "./context";
import type { ToolContext } from "./context";
import { withDeviceSftp } from "./connector";
import { getDevice, resolveDeviceName } from "./runtime";
import { assertDeviceAccess } from "./scoped-access";

import {
  ProxyFileError,
  readProxyRows,
  verifiedDirectoryEntries,
  verifyProxyMount,
} from "./proxy-files";
export const setInput = z.strictObject({
  username: z
    .string()
    .min(1)
    .max(255)
    .refine(
      (s) => s.isWellFormed() && Buffer.byteLength(s) <= 255 && !/\p{Cc}/u.test(s),
      "Use the exact username (up to 255 UTF-8 bytes).",
    ),
  enabled: z.boolean(),
});
export async function listProxyRadiusAccounts(ctx: ToolContext, name?: string, includeId = false) {
  const found = await readProxyRows({ kind: "accounts", name, includeId }, ctx);
  const names = new Set<string>();
  const result = found.map((row) => {
    if (
      typeof row.name !== "string" ||
      names.has(row.name) ||
      (name !== undefined && row.name !== name)
    )
      throw new ProxyFileError(502, "User Manager returned an ambiguous account identity.");
    const flag = String(row.disabled);
    if (!["true", "yes", "false", "no"].includes(flag))
      throw new ProxyFileError(502, "User Manager returned an unknown global account status.");
    names.add(row.name);
    const id = row[".id"];
    if (includeId && (typeof id !== "string" || !/^\*[0-9a-f]+$/i.test(id)))
      throw new ProxyFileError(502, "User Manager did not return the account row ID.");
    return {
      username: row.name,
      globalDisabled: flag === "true" || flag === "yes",
      ...(includeId ? { id: String(id) } : {}),
    };
  });
  if (name !== undefined && !result.length)
    throw new ProxyFileError(404, "The exact User Manager account does not exist.");
  return result;
}

interface PolicyTarget {
  containerName: string;
  accessDirectory: string;
}
type Protocol = "socks5" | "whatsapp";
const protocols = {
  socks5: { label: "SOCKS", mount: "/run/socks-access", prefix: "deny", presentEnables: false },
  whatsapp: {
    label: "WhatsApp",
    mount: "/run/whatsapp-access",
    prefix: "allow",
    presentEnables: true,
  },
} as const;

export function accountPolicy(protocol: Protocol) {
  const { label, mount, prefix, presentEnables } = protocols[protocol];
  const marker = (name: string) =>
    `${prefix}-${createHash("sha256").update(name, "utf8").digest("hex")}`;
  function allowed(device: string, write: boolean) {
    try {
      assertDeviceAccess(
        [device],
        write ? `set_${protocol}_user_access` : `list_${protocol}_user_access`,
        write ? "WRITE_IDEMPOTENT" : "READ",
      );
      assertDeviceAccess(
        [device],
        write ? "get_user_manager_user" : "list_user_manager_users",
        "READ",
      );
      for (const tool of ["get_container", "list_container_mounts"])
        assertDeviceAccess([device], tool, "READ");
      return true;
    } catch {
      return false;
    }
  }
  function guard(device: string, write: boolean, target?: PolicyTarget) {
    if (!allowed(device, write) || (target && getDevice(device)[protocol] !== target))
      throw new ProxyFileError(
        403,
        `${label} access management is outside the current device scope or its configuration changed.`,
      );
  }
  async function markers(sftp: SFTPWrapper, dir: string) {
    const entries = await verifiedDirectoryEntries(sftp, dir);
    const sentinels = entries.filter((e) => e.filename === "policy-v1");
    if (sentinels.length !== 1 || !sentinels[0].attrs.isFile())
      throw new ProxyFileError(
        409,
        `The ${label} policy-v1 sentinel is absent or not a regular file.`,
      );
    const marked = new Set<string>();
    for (const entry of entries) {
      if (
        !entry.filename.startsWith(`${prefix}-`) ||
        !/^[a-f0-9]{64}$/.test(entry.filename.slice(prefix.length + 1))
      )
        continue;
      if (!entry.attrs.isFile() || marked.has(entry.filename))
        throw new ProxyFileError(
          409,
          `An invalid ${label} ${prefix} marker was found. Inspect the policy directory.`,
        );
      marked.add(entry.filename);
    }
    return marked;
  }

  async function changeMarker(sftp: SFTPWrapper, path: string, remove: boolean, guard: () => void) {
    const unlink = promisify(sftp.unlink.bind(sftp));
    if (remove) {
      await unlink(path);
    } else if (protocol === "whatsapp") {
      // Re-granting access creates a new generation so an old browser session cannot resume.
      // Publish only the finished marker. Standard SFTP rename fails if the destination exists.
      const generation = randomBytes(16).toString("hex");
      const staging = `${path}.pending-${generation}`;
      try {
        await new Promise<void>((resolve, reject) =>
          sftp.writeFile(staging, generation, { flag: "wx", mode: 0o600 }, (err) =>
            err ? reject(err) : resolve(),
          ),
        );
        guard();
        await promisify(sftp.rename.bind(sftp))(staging, path);
      } catch (error) {
        await unlink(staging).catch(() => {});
        throw error;
      }
    } else {
      // SOCKS denies access by the presence of an empty file.
      const handle = await new Promise<Buffer>((resolve, reject) =>
        sftp.open(path, "wx", 0o600, (e, h) => (e ? reject(e) : resolve(h))),
      );
      await new Promise<void>((resolve, reject) =>
        sftp.close(handle, (e) => (e ? reject(e) : resolve())),
      );
    }
  }

  function configured(device: string): PolicyTarget | undefined {
    const target = getDevice(device)[protocol];
    return target?.accessDirectory ? (target as PolicyTarget) : undefined;
  }
  async function list(ctx: ToolContext) {
    const device = resolveDeviceName(ctx.device);
    guard(device, false);
    const target = configured(device);
    if (!target) return { configured: false, canEdit: false, users: [] };
    const scoped = { ...ctx, device };
    await verifyProxyMount(target.containerName, scoped, mount, "ro", target.accessDirectory);
    const [users, marked] = await Promise.all([
      listProxyRadiusAccounts(scoped),
      withDeviceSftp(device, "read", async (sftp) => {
        guard(device, false, target);
        return markers(sftp, target.accessDirectory);
      }).catch((error) => {
        if (error instanceof ProxyFileError) throw error;
        throw new ProxyFileError(
          502,
          `Could not verify the ${label} policy directory, its policy-v1 sentinel and ${prefix} markers via SFTP.`,
        );
      }),
    ]);
    guard(device, false, target);
    return {
      configured: true,
      canEdit: allowed(device, true),
      users: users.map((user) => ({
        ...user,
        enabled: marked.has(marker(user.username)) === presentEnables,
      })),
    };
  }

  async function set(ctx: ToolContext, raw: unknown) {
    const input = setInput.parse(raw);
    const device = resolveDeviceName(ctx.device);
    guard(device, true);
    const target = configured(device);
    if (!target)
      throw new ProxyFileError(
        409,
        `Configure a dedicated ${label} policy directory for this device.`,
      );
    const scoped = { ...ctx, device };
    const file = marker(input.username);
    const success = { ok: true, ...input };
    await verifyProxyMount(target.containerName, scoped, mount, "ro", target.accessDirectory);
    // A deleted WhatsApp account can still have an eligibility marker to revoke.
    if (protocol !== "whatsapp" || input.enabled) {
      const [account] = await listProxyRadiusAccounts(scoped, input.username);
      if (protocol === "whatsapp" && account.globalDisabled)
        throw new ProxyFileError(
          409,
          "Enable the User Manager account before granting WhatsApp access.",
        );
    }
    let dispatched = false;
    try {
      await withDeviceSftp(device, "write", async (sftp) => {
        guard(device, true, target);
        const before = await markers(sftp, target.accessDirectory);
        const wantPresent = input.enabled === presentEnables;
        if (before.has(file) === wantPresent) return;
        guard(device, true, target);
        dispatched = true;
        await changeMarker(sftp, `${target.accessDirectory}/${file}`, !wantPresent, () =>
          guard(device, true, target),
        );
      });
    } catch (error) {
      if (!dispatched && error instanceof ProxyFileError) throw error;
      if (!dispatched)
        throw new ProxyFileError(
          502,
          `Could not verify the ${label} policy directory and sentinel before changing access.`,
        );
      // The device may have committed the atomic change just before losing the response.
    }
    guard(device, true, target);
    try {
      await verifyProxyMount(target.containerName, scoped, mount, "ro", target.accessDirectory);
      const after = await withDeviceSftp(device, "read", async (sftp) => {
        guard(device, true, target);
        return markers(sftp, target.accessDirectory);
      });
      guard(device, true, target);
      if (after.has(file) === (input.enabled === presentEnables)) return success;
    } catch (error) {
      if (error instanceof ProxyFileError && error.status === 403) throw error;
    }
    throw new ProxyFileError(
      409,
      `The requested ${label} policy state was not confirmed. Refresh access before retrying.`,
    );
  }
  async function verify(device: string) {
    const target = configured(device);
    if (!target)
      throw new ProxyFileError(409, `Configure the dedicated ${label} access directory first.`);
    const scope = () => {
      for (const tool of ["get_container", "list_container_mounts", "download_file"])
        assertDeviceAccess([device], tool, "READ");
      if (getDevice(device)[protocol] !== target)
        throw new ProxyFileError(409, "Device configuration changed.");
    };
    scope();
    const ctx = createContext(undefined, device);
    ctx.risk = "READ";
    await verifyProxyMount(target.containerName, ctx, mount, "ro", target.accessDirectory);
    await withDeviceSftp(device, "read", async (sftp) => {
      scope();
      await markers(sftp, target.accessDirectory);
    });
    scope();
  }
  return { list, set, verify };
}
