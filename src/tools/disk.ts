/**
 * Storage / disk management — `/disk` (RouterOS 7.8+ storage subsystem).
 *
 * Covers every part of the disk surface: physical drives (NVMe/SATA/USB/eMMC),
 * partitions, filesystems and encryption (format), labels and state (set),
 * software RAID, network and RAM virtual disks (add/remove), SMB & NFS sharing
 * (set on the disk entry), and removable-media eject. Disks are identified by
 * their RouterOS `slot` (e.g. `nvme1`, `usb1`, `sata1-part1`). Every tool guards
 * with `commandUnsupported` so a device without disk support degrades to a
 * friendly message instead of a raw error.
 */
import { isRouterOS725OrLater } from "../core/routeros-v6";
import { z } from "zod";
import { portNumber, routerUint32 } from "../core/schema";
import { sizePattern, exactByteCount } from "../core/routeros-parse";
import { addSelectors } from "./_create-rule";
import { prepareSelectorChange } from "./_checked-write";
import { rowId } from "./_row-operation";
import { applyProgress, progressOptions } from "./_update-check";
import { progressFileOptions, progressFileCommand, readFileProgress } from "./_diagnostic-file";
import { hasMonitorOptions } from "./_monitor";
import { cliOptions } from "./_cli-options";
import { executeMikrotikCommand, withDeviceSftp } from "../core/connector";
import { resolveDeviceName } from "../core/runtime";
import { once } from "node:events";
import { buffer } from "node:stream/consumers";
import {
  WRITE_IDEMPOTENT,
  WRITE,
  READ,
  DESTRUCTIVE,
  DANGEROUS,
  defineTool,
} from "../core/registry";
import type { ToolContext } from "../core/context";
import type { ToolModule } from "../core/registry";
import {
  extractCreatedId,
  hasConsoleError,
  whereClause,
  looksLikeError,
  isEmpty,
  commandUnsupported,
  quoteValue,
  Cmd,
  quoted,
} from "../core/routeros";
import { redactSecrets } from "../utils";

const NOT_AVAILABLE = "Disk management is not available on this device (no `/disk` support).";

const btrfsAction = z.enum(["add-device", "remove-device", "replace-device", "balance-start"]);
const diskSlot = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/);
const profile = z.enum(["single", "dup", "raid0", "raid1", "raid1c3", "raid1c4", "raid10"]);
const usage = z.union([
  z.number().int().min(0).max(100),
  z
    .string()
    .regex(/^(?:100|[1-9]?\d)-(?:100|[1-9]?\d)$/)
    .refine((value) => {
      const [low, high] = value.split("-").map(Number);
      return low! <= high!;
    }, "Expected an ascending percentage range, e.g. 0-25."),
]);
const balance = cliOptions({
  "data-usage": usage,
  "metadata-usage": usage,
  "system-usage": usage,
  "data-profile": profile,
  "metadata-profile": profile,
  "system-profile": profile,
});

// RouterOS omits idle flags and may retain completed status text.
const idleFilesystem = z.tuple([
  z.object({
    ".id": z.string(),
    "missing-devs": z.boolean(),
    "dev-ids": z.array(z.number().int().positive()).min(1),
    devs: z.array(z.string()),
    "total-devs": z.number().int().positive(),
  }),
]);

const copyOffsets = {
  src_offset: z.number().int().nonnegative().optional(),
  dst_offset: z.number().int().nonnegative().optional(),
};

async function availableDisk(slot: string, ctx: ToolContext, minimumSize = 0, source = false) {
  const disk = new Cmd("/disk print count-only where")
    .set("slot", slot)
    .raw(
      "and mounted=no and disabled=no and raid-master=none and !swap and !swap-enabled and nvme-tcp-export=no and iscsi-export=no and block-device=yes and !acquired and !formatting and !raid-member and !encrypted and !guid-partition-table and !self-encrypted-and-locked",
    )
    // Older releases omit fs on empty drives. Modern builds report a dash.
    .raw(source ? undefined : 'and (fs="-" or !fs)')
    .raw(`and size>=${minimumSize}`);
  const children = new Cmd("/disk print count-only where").set("parent", slot);
  return (
    (await executeMikrotikCommand(disk.build(), ctx)).trim() === "1" &&
    (await executeMikrotikCommand(children.build(), ctx)).trim() === "0"
  );
}

const diskName = z.string().trim().min(1);
const bytes = z
  .union([
    z.number().int().nonnegative(),
    z
      .string()
      .max(64)
      .regex(sizePattern)
      .refine(
        (value) => exactByteCount(value) !== undefined,
        "Use a whole byte count up to 2^63-1.",
      ),
  ])
  .describe(
    "Bytes or an exact size. 4M or 4MB is 4000000 bytes, 4MiB is 4194304. Use a string above 2^53-1.",
  );
const address = z.union([z.ipv4(), z.ipv6()]);
const raidType = z.enum([
  "0",
  "1",
  "4",
  "5",
  "6",
  "linear",
  "raid0",
  "raid1",
  "raid4",
  "raid5",
  "raid6",
]);
const credential = z
  .string()
  .min(1)
  .describe("Use a trusted MCP connection. Never include the value in a comment or reason.");
const storage = cliOptions({
  "crypted-backend": diskName,
  "encryption-key": credential,
  "nvme-tcp-password": credential,
  "sshfs-password": credential,
  "smb-password": credential,
  "mount-filesystem": z.boolean(),
  "mount-read-only": z.boolean(),
  "mount-point-template": diskName,
  compress: z.boolean().describe("Enable compression on Btrfs"),
  swap: z.boolean(),
  parent: diskName,
  "partition-number": z.int().min(1).max(128),
  "partition-offset": z.union([bytes, z.literal("auto")]),
  "partition-size": bytes,
  "file-path": diskName,
  "file-size": z.union([bytes, z.literal("auto")]),
  "file-offset": bytes,
  "tmpfs-max-size": bytes,
  "ramdisk-size": bytes,
  "raid-type": raidType,
  "raid-chunk-size": z.enum(["64K", "128K", "256K", "512K", "1M", "2M", "4M"]),
  "raid-device-count": routerUint32.min(1),
  "raid-master": diskName,
  "raid-max-component-size": z.union([bytes, z.literal("none")]),
  "raid-role": z
    .union([routerUint32, z.enum(["spare", "unspecified"])])
    .describe(
      "Zero-based position. CHR 7.17.2 uses unspecified and 7.25.3 and 7.26rc4 use spare. Check the array before assigning a role.",
    ),
  "nfs-address": address,
  "nfs-share": diskName,
  "smb-address": address,
  "smb-share": diskName,
  "smb-user": diskName,
  "smb-encryption": z.boolean(),
  "sshfs-address": diskName,
  "sshfs-path": diskName,
  "sshfs-user": diskName,
  "sshfs-port": portNumber(),
  "iscsi-address": address,
  "iscsi-iqn": diskName,
  "iscsi-port": portNumber(),
  "nvme-tcp-address": address,
  "nvme-tcp-host-name": diskName,
  "nvme-tcp-nqn": diskName,
  "nvme-tcp-port": portNumber(),
  disabled: z.boolean(),
  comment: z.string(),
});
type StorageInput = z.infer<z.ZodObject<typeof storage.schema>>;
function diskOptions(input: StorageInput) {
  const result = { ...input, raid_type: input.raid_type?.replace(/^raid/, "") };
  for (const field of [
    "partition_offset",
    "partition_size",
    "file_size",
    "file_offset",
    "tmpfs_max_size",
    "ramdisk_size",
    "raid_max_component_size",
  ] as const) {
    const value = input[field];
    if (value === undefined || value === "auto" || value === "none") continue;
    const count = exactByteCount(value);
    if (count === undefined) throw new Error(`Invalid byte count for ${field}.`);
    result[field] = count;
  }
  return result;
}
type MemorySize = { type: "tmpfs" | "ramdisk"; key: string; bytes: bigint };
function memoryDisk(
  input: Pick<StorageInput, "tmpfs_max_size" | "ramdisk_size">,
  type?: string,
): MemorySize | string | undefined {
  const tmp = input.tmpfs_max_size !== undefined;
  const ram = input.ramdisk_size !== undefined;
  if (!tmp && !ram) return;
  const expected = tmp ? "tmpfs" : "ramdisk";
  if ((tmp && ram) || (type && type !== expected))
    return "Error: Use tmpfs_max_size only for tmpfs and ramdisk_size only for ramdisk.";
  return {
    type: expected,
    key: tmp ? "tmpfs-max-size" : "ramdisk-size",
    bytes: BigInt((input.tmpfs_max_size ?? input.ramdisk_size)!),
  };
}
async function verifyMemorySize(ctx: ToolContext, size: MemorySize, selector: string) {
  const get = new Cmd("/disk get").raw(selector).raw(size.key);
  const output = (
    await executeMikrotikCommand(`:put [${get.build()}]`, ctx).catch(() => "")
  ).trim();
  if (/^\d{1,19}$/.test(output)) {
    const actual = BigInt(output);
    // The manual specifies 16 KiB, x86 CHR 7.26rc4 rounded up to 64 KiB.
    if (
      actual === size.bytes ||
      (size.type === "ramdisk" &&
        [16384n, 65536n].some((step) => actual === ((size.bytes + step - 1n) / step) * step))
    )
      return `${size.key} verified: ${actual} bytes (requested ${size.bytes}).`;
  }
  return "Error: Disk size unverified. Inspect the disk before retrying.";
}
const opalHelp =
  "Use enable_disk_self_encryption on a supported physical drive. RouterOS may store the password on a virtual disk without providing encryption.";
const opalOnly = z.never({ error: opalHelp }).optional().describe(opalHelp);
const sharing = cliOptions({
  "smb-server-password": credential,
  "nvme-tcp-server-password": credential,
  "smb-sharing": z.boolean(),
  "smb-server-encryption": z.boolean(),
  "smb-server-user": diskName,
  "nfs-sharing": z.boolean(),
  "iscsi-export": z.boolean(),
  "iscsi-server-iqn": diskName,
  "iscsi-server-port": portNumber(),
  "media-sharing": z.boolean(),
  "media-interface": diskName,
  "nvme-tcp-export": z.boolean(),
  "nvme-tcp-server-port": portNumber(),
  "nvme-tcp-server-nqn": diskName,
  "nvme-tcp-server-allow-host-name": diskName,
});
// CHR accepts some server options but drops them while exports are off.
function matchSharing(check: Cmd, values: z.infer<z.ZodObject<typeof sharing.schema>>) {
  for (const [field, key] of sharing.names) {
    const value = values[field as keyof typeof sharing.schema];
    if (value === undefined || key.endsWith("-password")) continue;
    check.raw("and");
    if (typeof value === "boolean") check.bool(key, value);
    else check.set(key, value);
  }
  return check;
}
const legacyDiskFields = new Set([
  "rsync-target",
  "rsync-export",
  "rsync-username",
  "rsync-password",
  "nfs-server",
  "nfs-export",
]);
const diskTypes = z.enum([
  "crypted",
  "raid",
  "nvme-tcp",
  "iscsi",
  "nfs",
  "smb",
  "partition",
  "tmpfs",
  "ramdisk",
  "sshfs",
  "file",
  "rsync",
]);
const newDisk = {
  ...storage.schema,
  ...sharing.schema,
  self_encryption_password: opalOnly,
  copy_from: addSelectors.copy_from.describe(
    "Stable .id of an unshared tmpfs or ramdisk of the same type outside RAID and swap with no self-encryption password. Supply a new slot and disabled=true.",
  ),
  type: diskTypes,
  raid_member_failed: z
    .boolean()
    .optional()
    .describe(
      "Initial failure flag for a new RAID member. Requires slot, raid_master and raid_role. Verify the array and backup first.",
    ),
  slot: diskName.optional(),
};
const diskSchema = z.object(newDisk);

export const diskResetInputs = {
  encryption_key: storage.schema.encryption_key.describe(
    "Repeat the current key for a disabled crypted disk. Reset cannot rotate it.",
  ),
  smb_password: storage.schema.smb_password,
  nvme_tcp_password: storage.schema.nvme_tcp_password,
  sshfs_password: storage.schema.sshfs_password,
  smb_server_password: sharing.schema.smb_server_password,
  nvme_tcp_server_password: sharing.schema.nvme_tcp_server_password,
};

type DiskFields = Record<string, string | number | boolean>;
const resetSchema = diskSchema
  .extend({ type: z.enum([...diskTypes.exclude(["rsync"]).options, "hardware"]), slot: diskName })
  .strict();

/** Normalize sizes before constructing both the reset and its readback filter. */
export function normalizeDiskReset(values: DiskFields) {
  const result = resetSchema.safeParse(
    Object.fromEntries(Object.entries(values).map(([k, v]) => [k.replaceAll("-", "_"), v])),
  );
  if (!result.success || !result.data.disabled)
    return "Error: Supply the current disk type, slot, disabled=true and valid disk options.";
  const options = diskOptions(result.data);
  for (const [name, key] of storage.names) {
    const value = options[name as keyof StorageInput];
    if (value !== undefined) values[key] = value;
  }
  if (typeof values["file-path"] === "string" && !values["file-path"].startsWith("/"))
    values["file-path"] = `/${values["file-path"]}`;
}

const diskIdentity: Record<string, string> = {
  hardware: "",
  tmpfs: "tmpfs-max-size",
  ramdisk: "ramdisk-size",
  partition: "parent partition-number partition-offset partition-size",
  file: "file-path file-offset file-size",
  crypted: "crypted-backend",
  raid: "raid-type raid-device-count raid-max-component-size",
  nfs: "nfs-address nfs-share",
  smb: "smb-address smb-share smb-user smb-encryption",
  sshfs: "sshfs-address sshfs-port sshfs-path sshfs-user",
  iscsi: "iscsi-address iscsi-port iscsi-iqn",
  "nvme-tcp": "nvme-tcp-address nvme-tcp-port nvme-tcp-nqn nvme-tcp-host-name",
};

const diskExports: Record<string, string> = {
  "smb-sharing": "smb-server-user smb-server-encryption",
  "iscsi-export": "iscsi-server-iqn iscsi-server-port",
  "nvme-tcp-export": "nvme-tcp-server-nqn nvme-tcp-server-port nvme-tcp-server-allow-host-name",
  "media-sharing": "media-interface",
  "nfs-sharing": "",
  swap: "",
};

/** Keep the same backing store, geometry and export destinations while the disk stays offline. */
export function diskResetTarget(
  id: string,
  v: DiskFields,
  inputs: Record<string, string | undefined>,
  fields: Record<string, string>,
  available: ReadonlySet<string>,
) {
  const type = String(v.type),
    slot = String(v.slot);
  const master = v["raid-master"];
  const member = typeof master === "string" && master !== "none";
  if (
    v["raid-member-failed"] ||
    member !== (v["raid-role"] !== undefined) ||
    (member && (master === slot || v["raid-member-failed"] !== false))
  )
    return "Error: Repeat the current RAID master, role and raid-member-failed=false together. Reset cannot change membership.";
  const find = new Cmd("/disk find where")
    .set(".id", id)
    .raw("and")
    .set("slot", slot)
    .raw("and")
    .set("type", type)
    .raw(
      "and disabled=yes and !mounted and !acquired and !formatting and !encrypted and !raid-member-failed and !self-encrypted-and-locked and !self-encryption-enabled and !swap-enabled",
    );
  if (member) find.raw("and raid-member");
  else {
    find.raw("and !raid-member");
    if (available.has("raid-master")) find.raw("and (raid-master=none or !raid-master)");
  }
  if (type === "hardware") find.raw('and serial~"."');
  if (!v["mount-read-only"]) find.raw("and !mount-read-only");
  const required = [diskIdentity[type]!];
  if (member) required.push("raid-master raid-role");
  if (type === "raid" && !["linear", "1"].includes(String(v["raid-type"])))
    required.push("raid-chunk-size");
  for (const [flag, keys] of Object.entries(diskExports)) {
    if (available.has(flag)) find.raw("and").bool(flag, v[flag] === true);
    if (v[flag]) required.push(keys);
  }
  const allowed = new Set([
    "type",
    "slot",
    "disabled",
    "comment",
    "mount-point-template",
    "mount-filesystem",
    "mount-read-only",
    "compress",
    "raid-master",
    "raid-member-failed",
    "media-interface",
    ...Object.keys(diskExports),
  ]);
  for (const key of required.join(" ").split(" ").filter(Boolean)) {
    const value = v[key];
    if (value === undefined) return `Error: Repeat ${key} for this disk.`;
    allowed.add(key);
    if (!member && (key === "tmpfs-max-size" || key === "ramdisk-size")) continue;
    find.raw("and");
    if (typeof value === "boolean") find.bool(key, value);
    else find.set(key, value);
  }
  for (const key of Object.keys(v))
    if (!allowed.has(key)) return `Error: ${key} does not apply to this disk type or share.`;
  const credentials: Record<string, string> = {};
  for (const [key, name] of Object.entries(fields)) {
    const applies =
      key === "encryption-key"
        ? type === "crypted"
        : key.endsWith("-server-password")
          ? v[key.startsWith("smb") ? "smb-sharing" : "nvme-tcp-export"]
          : key === `${type}-password`;
    if (applies) credentials[key] = name;
    else if (inputs[name] !== undefined) return `Error: ${name} does not apply to this disk.`;
  }
  if (type === "crypted" && !inputs.encryption_key)
    return "Error: Repeat the current encryption key.";
  // Without rose-storage, a filter on either missing property matches every row.
  const dependents = new Cmd("/disk find where").set("parent", slot);
  for (const key of ["raid-master", "crypted-backend"])
    if (available.has(key)) dependents.raw("or").set(key, slot);
  const guards = [`[:len [${dependents.build()}]]=0`];
  if (member) {
    // RouterOS can immediately promote a spare to a vacant numbered role.
    const array = new Cmd(
      "/disk find where type=raid and disabled=yes and !mounted and !acquired and !formatting and !swap-enabled and",
    ).set("slot", master);
    const busy = new Cmd("/disk find where")
      .set("raid-master", master)
      .raw("and (disabled=no or mounted=yes or acquired=yes or raid-member-failed=yes)");
    guards.push(`[:len [${array.build()}]]=1`, `[:len [${busy.build()}]]=0`);
  }
  return { find, guard: guards.join(" and "), credentials };
}

/** RouterOS may round the requested RAM block device size to the next page. */
export async function verifyRamdiskReset(
  ctx: ToolContext,
  id: string,
  value: string | number | boolean,
) {
  return verifyMemorySize(
    ctx,
    { type: "ramdisk", key: "ramdisk-size", bytes: BigInt(String(value)) },
    `${new Cmd("[find where").set(".id", id).build()}]`,
  );
}

// SSH errors and device messages may echo an entire command, including unlabelled secrets.
async function diskWrite(command: string, ctx: ToolContext) {
  if (!/(?:password|encryption-key)=/.test(command)) return executeMikrotikCommand(command, ctx);
  try {
    const result = await executeMikrotikCommand(command, ctx);
    if (
      commandUnsupported(result) ||
      hasConsoleError(result) ||
      looksLikeError(result) ||
      /\[y\/n\]/i.test(result)
    )
      return "failure: RouterOS rejected the disk operation.";
    return (command.startsWith(":put [/disk add ") ||
      command.startsWith(":if ([:len [/disk find ")) &&
      /^\*[0-9a-f]+$/i.test(result.trim())
      ? result.trim()
      : "";
  } catch {
    return "failure: Disk operation interrupted. Check the disk before retrying.";
  }
}

export const diskTools: ToolModule = [
  defineTool({
    name: "list_disks",
    title: "List All Attached Disks",
    annotations: READ,
    description:
      "List all storage devices (`/disk print`) attached to the MikroTik — NVMe, SATA/SSD, USB drives, " +
      "eMMC/internal flash, their partitions, plus any RAID, network and RAM virtual disks. Use this to discover " +
      "storage and obtain each disk's `slot` (the identifier needed by get_disk, format_disk, set_disk, " +
      "share_disk, eject_disk and remove_disk). Returns slot, type, model/serial, interface, size, free " +
      "space, filesystem, label and mount point. Optionally filter by partial `slot_filter`, `type_filter` " +
      "(e.g. raid, partition, tmpfs) or `interface_filter` (e.g. nvme, usb, sata). Set `detail=true` for the " +
      "full per-disk property block. For one disk use get_disk.",
    inputSchema: {
      show_ids: z
        .boolean()
        .optional()
        .describe("Show stable IDs for RAID maintenance or cleanup_migration_resource"),
      slot_filter: z.string().optional().describe("Partial slot match, e.g. 'usb'"),
      type_filter: z.string().optional().describe("Partial type match, e.g. 'raid', 'partition'"),
      interface_filter: z
        .string()
        .optional()
        .describe("Partial interface match, e.g. 'nvme', 'usb'"),
      detail: z.boolean().default(false).describe("Show the full per-disk property block"),
    },
    async handler(a, ctx) {
      ctx.info("Listing disks");
      const filters: string[] = [];
      if (a.slot_filter) filters.push(`slot~${quoted(a.slot_filter)}`);
      if (a.type_filter) filters.push(`type~${quoted(a.type_filter)}`);
      if (a.interface_filter) filters.push(`interface~${quoted(a.interface_filter)}`);
      const result = await executeMikrotikCommand(
        new Cmd("/disk print")
          .raw(a.detail ? "detail" : undefined)
          .raw(a.show_ids ? "show-ids" : undefined)
          .raw(whereClause(filters).trim())
          .build(),
        ctx,
      );
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      return isEmpty(result)
        ? "No disks found matching the criteria."
        : `DISKS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_disk",
    title: "Get Disk Details",
    annotations: READ,
    description:
      "Get full detail for a single disk by slot (`/disk print detail where slot=...`) — its type, filesystem, " +
      "size and free space, label, mount point, partition layout, model/serial/firmware, RAID role, " +
      "SMART status, and any SMB/NFS sharing. Use list_disks to find the slot. To erase/reformat use " +
      "format_disk; to change its label or sharing use set_disk / share_disk.",
    inputSchema: { slot: z.string().describe("Disk slot, e.g. 'nvme1', 'usb1'") },
    async handler(a, ctx) {
      ctx.info(`Getting disk details: slot=${a.slot}`);
      const result = await executeMikrotikCommand(
        `/disk print detail where slot=${quoted(a.slot)}`,
        ctx,
      );
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      return isEmpty(result)
        ? `Disk '${a.slot}' not found.`
        : `DISK DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "format_disk",
    title: "Format Disk (Destructive Erase)",
    annotations: DANGEROUS,
    description:
      "PERMANENTLY ERASE a disk or partition identified by slot. Requires confirm=true. Select a filesystem or explicitly request a wipe or discard operation. Btrfs and XFS require the storage package. Partition size, NTFS and encryption options are legacy inputs and are rejected on 7.25 and later. Omit duration to wait for completion. Never repeat an unconfirmed format automatically.",
    inputSchema: {
      duration: progressOptions.duration,
      freeze_frame_interval: progressOptions.freeze_frame_interval,
      without_paging: progressOptions.without_paging,
      as_value: progressOptions.as_value.describe(
        "Return format output rows. A time limit can end observation before formatting completes.",
      ),
      slot: diskName.regex(/^[^,\r\n]+$/, "Select a single disk slot"),
      file_system: z
        .enum([
          "fat32",
          "ext4",
          "exfat",
          "btrfs",
          "xfs",
          "discard",
          "discard-secure",
          "wipe",
          "wipe-quick",
          "ntfs",
        ])
        .optional()
        .describe("Wipe and discard erase data without creating a filesystem"),
      mbr_partition_table: z.boolean().optional().describe("Create an MBR partition table"),
      label: z.string().optional().describe("Volume label. FAT32 stores labels in uppercase."),
      partition_size: z
        .string()
        .optional()
        .describe("Format only this much as a partition, e.g. '10G' (omit = whole drive)"),
      encryption: z
        .string()
        .optional()
        .describe("Encryption algorithm to enable, e.g. 'aes-cbc' (RouterOS value)"),
      encryption_password: z.string().optional().describe("Passphrase when encryption is set"),
      confirm: z.boolean().describe("Must be true to actually ERASE the disk"),
    },
    async handler(a, ctx) {
      ctx.info(`Format disk requested: slot=${a.slot}, confirm=${a.confirm}`);
      if (!a.confirm) return "Format not confirmed. Pass confirm=true to ERASE the disk.";

      if (
        (a.file_system === "ntfs" ||
          a.partition_size !== undefined ||
          a.encryption !== undefined ||
          a.encryption_password !== undefined) &&
        (await isRouterOS725OrLater(ctx))
      )
        return "Error: Unsupported legacy format option. Nothing was formatted.";
      const erase =
        a.file_system &&
        ["wipe", "wipe-quick", "discard", "discard-secure"].includes(a.file_system);
      if (
        erase &&
        (a.label !== undefined ||
          a.mbr_partition_table !== undefined ||
          a.partition_size !== undefined ||
          a.encryption !== undefined ||
          a.encryption_password !== undefined)
      )
        return "Error: Do not combine a wipe or discard with filesystem options.";
      const progress = hasMonitorOptions(a);
      if (progress && (a.encryption !== undefined || a.encryption_password !== undefined))
        return "Error: Progress is unavailable with legacy encryption options.";
      // Probe syntax without the passphrase. Never retry a destructive command.
      const probe = async (verb: string) =>
        (
          await executeMikrotikCommand(
            `:put [:typeof [:parse ${quoted(`/disk ${verb} ${quoteValue(a.slot)}`)}]]`,
            { ...ctx, risk: "READ" },
          )
        ).trim();
      let verb = "format";
      let support = await probe(verb);
      if (/^bad command name disk\b/i.test(support)) return NOT_AVAILABLE;
      if (/^bad command name format\b/i.test(support)) {
        verb = "format-drive";
        support = await probe(verb);
      }
      if (support !== "code")
        return {
          isError: true,
          text: "Disk format syntax unsupported or unverified. Nothing was formatted.",
        };
      if (
        verb === "format-drive" &&
        (progress ||
          a.mbr_partition_table !== undefined ||
          (a.file_system && !["ext4", "exfat", "fat32", "ntfs"].includes(a.file_system)))
      )
        return "Error: Unsupported legacy format operation. Nothing was formatted.";
      // Resolve an exact slot, never a partial name, CLI ordinal or list.
      const find = new Cmd("/disk find where").set("slot", a.slot);
      const id = rowId.safeParse(
        (await executeMikrotikCommand(`:put [${find.build()}]`, ctx)).trim(),
      );
      if (!id.success) return "Error: Expected one exact disk slot. Nothing was erased.";
      const match = new Cmd("find where").set(".id", id.data).raw("and").set("slot", a.slot);
      const cmd = new Cmd(`/disk ${verb}`)
        .raw(verb === "format-drive" ? id.data : `numbers=[${match.build()}]`)
        .opt("file-system", a.file_system)
        .bool("mbr-partition-table", a.mbr_partition_table)
        .opt("label", a.label)
        .opt("partition-size", a.partition_size)
        .opt("encryption", a.encryption)
        .opt("encryption-password", a.encryption_password);

      if (progress) {
        const invalid = applyProgress(cmd, { ...a, as_value: true }, "wait");
        if (invalid) return invalid;
        const uncertain = "Error: Disk format unconfirmed. Check the disk before retrying.";
        try {
          const raw = await executeMikrotikCommand(cmd.jsonResult(true), ctx, { maxMs: 60000 });
          const rows = z
            .array(z.object({ output: z.string() }))
            .min(1)
            .parse(JSON.parse(raw));
          const lines = rows.map((row) => redactSecrets(row.output));
          if (
            lines.some((line) =>
              /\b(?:error|failed|failure|unable to|not supported|cannot|denied)\b|\[y\/n\]/i.test(
                line,
              ),
            )
          )
            return uncertain;
          const last = lines.at(-1)!.trim();
          // 7.17.2 ends with the formatter's message. Intermediate steps also say "done".
          const done =
            /(?:^|: )format done$/i.test(last) ||
            /^(?:progress: done|Writing superblocks and filesystem accounting information: done|File system created successfully\.)$/i.test(
              last,
            ) ||
            (erase && last.endsWith("(100%)"));
          if (!done) return `${uncertain} Last output: ${last}`;
          const check = new Cmd("/disk print count-only where");
          if (a.mbr_partition_table) check.set("parent", a.slot);
          else check.set(".id", id.data).raw("and").set("slot", a.slot);
          check.raw("and !formatting and");
          if (erase) check.raw('(fs="-" or !fs)');
          else check.set("fs", a.file_system ?? "ext4");
          if (a.label)
            check
              .raw("and")
              .set("fs-label", a.file_system === "fat32" ? a.label.toUpperCase() : a.label);
          if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1") return uncertain;
          return a.as_value
            ? JSON.stringify(lines.map((output) => ({ output })))
            : lines.join("\n");
        } catch {
          return uncertain;
        }
      }
      const result = await diskWrite(cmd.build(), ctx);
      if (hasConsoleError(result) || looksLikeError(result) || /\[y\/n\]/i.test(result))
        return { isError: true, text: `Failed to format disk: ${redactSecrets(result)}` };
      return `Formatting disk '${a.slot}'…\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "enable_disk_self_encryption",
    title: "Enable hardware self-encryption on one disk",
    annotations: DANGEROUS,
    description:
      "Enable TCG Opal on a directly attached, inactive Opal-capable SATA or NVMe drive with rose-storage. Use list_disks with show_ids and detail to check ID, slot, serial and the lowercase o flag. Preview without a password. After power loss the drive locks and RouterOS supplies the password. Losing the password can cause permanent data loss. Requires a verified backup and a separate secure copy of the password. Does not rotate or remove passwords.",
    inputSchema: {
      id: rowId,
      slot: diskSlot,
      serial: z
        .string()
        .regex(/^[^\p{Cc}]+$/u)
        .refine((v) => !!v.trim() && v.trim() !== "-")
        .describe("Exact hardware serial from the same disk."),
      self_encryption_password: credential
        .regex(/^[^\p{Cc}]+$/u)
        .regex(/\S/)
        .optional()
        .describe(
          "New strong password supplied only on confirmation via a trusted connection. Keep a secure copy outside the router.",
        ),
      recovery_verified: z
        .literal(true)
        .optional()
        .describe("Confirm a verified backup and separate secure copy of the password."),
      confirm_target: z.string().optional().describe("Repeat the exact target from preview."),
    },
    async handler(a, ctx) {
      const target = `enable ${a.id} ${a.slot} ${a.serial}`;
      const password = a.self_encryption_password;
      const preview =
        a.confirm_target === undefined &&
        password === undefined &&
        a.recovery_verified === undefined;
      if (!preview && (a.confirm_target !== target || !a.recovery_verified || !password))
        return "Error: Preview without credentials, then provide the exact confirm_target, recovery_verified=true and a new password together.";

      const disk = new Cmd("/disk find where")
        .set(".id", a.id)
        .raw(`and slot=${quoted(a.slot)} and serial=${quoted(a.serial)}`)
        .raw("and type=hardware and block-device=yes and disabled=no")
        // CHR reports PCIe for both VirtIO and NVMe.
        .raw(
          'and (interface~"^SATA" or interface~"^NVMe" or (interface~"^PCIe" and slot-default~"^nvme"))',
        )
        .raw("and !self-encrypted-and-locked")
        .build();
      const eligible = new Cmd(disk)
        .raw("and !acquired and !formatting and raid-master=none and swap=no and !encrypted")
        .raw("and !raid-member and nvme-tcp-export=no and iscsi-export=no")
        .raw("and self-encryption-supported=yes and !self-encryption-enabled")
        .build();
      // Verify before sending a secret, then recheck on-device in the write script.
      const probe = new Cmd(":put").raw(`[:len [${eligible}]]`);
      if ((await executeMikrotikCommand(probe.build(), ctx).catch(() => "")).trim() !== "1")
        return "Error: Cannot verify an eligible drive. Check ID, slot, serial, rose-storage, direct SATA or NVMe attachment, inactive Opal (o), RAID, swap and exports.";
      if (password === undefined)
        return `Preview only. Power loss locks the drive. Verify a backup and save the new password separately before supplying self_encryption_password, recovery_verified=true and confirm_target=${target}`;
      const write = new Cmd(":if")
        .raw(`([:len [${eligible}]]=1) do={ /disk set`)
        .set("numbers", a.id)
        .raw(`self-encryption-password=${quoted(password)}`)
        .raw('; :put "sent" } else={ :put "changed" }');
      const status = (await executeMikrotikCommand(write.build(), ctx).catch(() => "")).trim();
      if (status === "changed") return "Error: Disk identity or state changed. Preview again.";
      if (status === "sent") {
        const check = new Cmd(":put").raw(`[:len [${disk} and self-encryption-enabled=yes]]`);
        if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() === "1")
          return `Hardware self-encryption is active on ${a.slot}. Keep the recovery password outside the router.`;
      }
      return "Error: Activation unconfirmed. Keep the password and inspect the drive before disconnecting power or retrying.";
    },
  }),

  defineTool({
    name: "set_raid_member_failed",
    title: "Set a RAID member failure flag",
    annotations: DANGEROUS,
    description:
      "Set /disk raid-member-failed on one verified member of RAID 1, 4, 5 or 6. Marking a member failed reduces redundancy and can immediately start recovery on a spare. Clear the flag only after checking the disk independently. Use list_disks with show_ids and inspect the array, member and current role first. Omit confirm_target to preview. Verify a current backup and repeat the exact target. Does not detach, erase or replace disks.",
    inputSchema: {
      id: rowId,
      slot: diskSlot.describe("Current member slot, for example nvme3."),
      raid_master: diskSlot.describe("Current RAID array slot."),
      raid_role: z
        .union([z.number().int().min(0).max(4294967294), z.literal("spare")])
        .describe(
          "Current zero-based role. Use spare for role 4294967295. Recheck after a rebuild.",
        ),
      raid_member_failed: z
        .boolean()
        .describe("Mark failed (true) or clear the flag (false). Neither proves hardware health."),
      backup_verified: z.literal(true).optional().describe("Required to proceed after preview."),
      confirm_target: z
        .string()
        .optional()
        .describe(
          "Repeat the preview target including the action, array UUID, member ID, slot and role.",
        ),
    },
    async handler(a, ctx) {
      if (a.slot === a.raid_master) return "Error: Select a member distinct from its array.";
      const fail = a.raid_member_failed;
      const spare = a.raid_role === "spare";
      const missing = !fail && !spare ? 1 : 0;
      const array = new Cmd("/disk find where")
        .set("slot", a.raid_master)
        .raw(
          "and disabled=no and type=raid and (raid-type=1 or raid-type=4 or raid-type=5 or raid-type=6)",
        )
        .raw(
          missing ? 'and state="degraded by 1, clean"' : 'and (state="clean" or state="active")',
        );
      const uuid = (
        await executeMikrotikCommand(
          new Cmd(":put").raw(`[/disk get [${array.build()}] raid-uuid]`).build(),
          ctx,
        ).catch(() => "")
      ).trim();
      if (!/^[a-f\d]{8}(?:-[a-f\d]{8}){3}$/i.test(uuid))
        return "Error: Check the redundant array state and UUID. Wait for any rebuild before proceeding.";
      const target = [fail ? "fail" : "clear", a.raid_master, uuid, a.id, a.slot, a.raid_role].join(
        " ",
      );
      if (a.confirm_target !== undefined && (!a.backup_verified || a.confirm_target !== target))
        return "Error: Verify the backup and repeat the exact RAID member target.";
      array.raw("and").set("raid-uuid", uuid);
      const members = new Cmd("/disk find where raid-member=yes and")
        .set("raid-master", a.raid_master)
        .build();
      const member = new Cmd(members)
        .raw("and")
        .set(".id", a.id)
        .raw("and")
        .set("slot", a.slot)
        .build();
      const current = new Cmd(member)
        .raw("and disabled=no and")
        .bool("raid-member-failed", !fail)
        .raw("and")
        .set("raid-role", a.raid_role);
      if (fail)
        current
          .raw("and")
          .set("raid-member-state", spare ? "none:spare" : `${a.raid_role}:in_sync`);
      const synced = new Cmd(members)
        .raw("and raid-member-failed=no and")
        .raw(`raid-member-state~${quoted("^[0-9]+:in_sync$")}`);
      const preview = a.confirm_target === undefined;
      // A spare can take over the role between preview and execution. Check every
      // predicate on the router again in the same script as the flag change.
      const cmd = new Cmd(":do {")
        .raw(`:local pool [${array.build()}]; :if (`)
        .raw(`([:len $pool]=1) and ([:len [${current.build()}]]=1)`)
        .raw(`and ([:len [${members} and raid-member-failed=yes]]=${fail ? 0 : 1})`)
        .raw(`and (([:len [${synced.build()}]] + ${missing})=[/disk get $pool raid-device-count])`)
        .raw(") do={")
        .raw(
          preview
            ? ':put "ready"'
            : new Cmd("/disk set")
                .set("numbers", a.id)
                .bool("raid-member-failed", fail)
                .raw('; :put "sent"')
                .build(),
        )
        .raw('} else={ :put "changed" } }');
      const status = (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim();
      if (status === "changed")
        return "Error: Member or array state changed. Check active roles, synchronization and redundancy.";
      if (preview)
        return status === "ready"
          ? `Preview only. This can change redundancy or start a rebuild. Confirm backup_verified=true and confirm_target=${target}`
          : "Error: RAID member verification failed.";
      if (status === "sent") {
        // Verify by identity and flag, since the role may already have changed.
        const check = new Cmd(member).raw("and").bool("raid-member-failed", fail);
        const verify = new Cmd(":put").raw(`[:len [${check.build()}]]`);
        if ((await executeMikrotikCommand(verify.build(), ctx).catch(() => "")).trim() === "1")
          return `RAID member ${a.slot} failure flag ${fail ? "set" : "cleared"}. Inspect ${a.raid_master} for degradation or recovery before further maintenance.`;
      }
      return "Error: RAID flag change unconfirmed. Inspect the array and member before retrying.";
    },
  }),

  defineTool({
    name: "set_disk",
    title: "Set Disk Properties",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update storage settings on one disk by slot. Optional type must match the existing device. Use enable_disk_self_encryption for TCG Opal and set_raid_member_failed to prepare a RAID replacement. Verify the device and backups before changing mounts, RAID membership, partition layout or swap. Use share_disk for network exports and format_disk for formatting.",
    inputSchema: {
      ...storage.schema,
      self_encryption_password: opalOnly,
      slot: diskName.describe("Disk slot to modify"),
      type: z
        .enum([...diskTypes.exclude(["rsync"]).options, "hardware"])
        .optional()
        .describe(
          "Require the current disk type. RouterOS does not support converting disk types in place.",
        ),
      new_slot: diskSlot
        .optional()
        .describe(
          "Rename an unmounted disk outside RAID and swap. Send separately. Check parent references, scripts and services first.",
        ),
      label: z.string().optional().describe("Legacy label, unavailable in RouterOS 7.25 and later"),
    },
    async handler(a, ctx) {
      if (a.new_slot !== undefined) {
        if (a.label !== undefined || a.type !== undefined || storage.supplied(a))
          return "Error: Rename the disk separately from other changes.";
        const rename = await prepareSelectorChange("/disk", "slot", a.slot, a.new_slot, ctx);
        if (!rename || typeof rename === "string")
          return rename ?? "Error: Expected a replacement disk slot.";
        return rename.write(new Cmd(rename.base).set("slot", a.new_slot).build());
      }
      if (a.label !== undefined && (await isRouterOS725OrLater(ctx)))
        return "Error: Disk labels cannot be modified with disk set.";
      const options = diskOptions(a);
      const size = memoryDisk(options, a.type);
      if (typeof size === "string") return size;
      const expected = a.type ?? size?.type;
      ctx.info(`Setting disk properties: slot=${a.slot}`);
      const selector = new Cmd(`slot=${quoted(a.slot)}`)
        .raw(expected ? "and" : undefined)
        .opt("type", expected)
        .build();
      const builder = new Cmd(`/disk set [find ${selector}]`)
        .opt("type", a.type)
        .opt("label", a.label);
      const cmd = storage.append(builder, options).build();
      if (cmd === `/disk set [find ${selector}]`) return "No updates specified.";
      const count = await executeMikrotikCommand(`/disk print count-only where ${selector}`, ctx);
      if (commandUnsupported(count)) return NOT_AVAILABLE;
      if (count.trim() !== "1")
        return {
          isError: true,
          text: "Expected one exact disk slot and matching type when supplied. No changes made.",
        };
      const result = await diskWrite(cmd, ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Failed to update disk: ${redactSecrets(result)}`;
      const sensitive =
        a.encryption_key || a.nvme_tcp_password || a.smb_password || a.sshfs_password;
      const detail = sensitive
        ? "Credentials were not read back."
        : await executeMikrotikCommand(`/disk print detail where slot=${quoted(a.slot)}`, ctx);
      if (
        a.type &&
        (
          await executeMikrotikCommand(
            new Cmd("/disk print count-only where").raw(selector).build(),
            ctx,
          ).catch(() => "")
        ).trim() !== "1"
      )
        return "Error: Disk type verification failed. Inspect the disk before retrying.";
      if (a.mount_filesystem !== undefined) {
        const state = await executeMikrotikCommand(
          `:put [/disk get [find ${selector}] mount-filesystem]`,
          ctx,
        );
        if (!(a.mount_filesystem ? /^(yes|true)$/ : /^(no|false)$/).test(state.trim()))
          return {
            isError: true,
            text: "Disk update sent but mount-filesystem verification failed. Inspect get_disk before retrying.",
          };
      }
      const verified = size ? await verifyMemorySize(ctx, size, `[find where ${selector}]`) : "";
      if (verified.startsWith("Error:")) return verified;
      return `Disk '${a.slot}' updated.${verified ? ` ${verified}` : ""}\n\n${redactSecrets(detail)}`;
    },
  }),

  defineTool({
    name: "share_disk",
    title: "Configure Disk Sharing",
    annotations: WRITE,
    description:
      "Configure SMB, NFS, DLNA, iSCSI or NVMe over TCP exports on one exact disk. Enabling sharing can expose files or entire block devices. Verify access controls first. Configure SMB share names and allowed users via /ip/smb/shares on RouterOS 7.25 and later.",
    inputSchema: {
      ...sharing.schema,
      slot: diskName,
      smb_share_name: z.string().optional().describe("SMB share name shown to clients"),
      smb_users: z
        .string()
        .optional()
        .describe("Comma-separated SMB users allowed to access the share"),
    },
    async handler(a, ctx) {
      if (
        (a.smb_share_name !== undefined || a.smb_users !== undefined) &&
        (await isRouterOS725OrLater(ctx))
      )
        return "Error: Use /ip/smb/shares to specify the share name and valid users.";
      ctx.info(`Configuring disk sharing: slot=${a.slot}`);
      if (!sharing.supplied(a) && !a.smb_share_name && !a.smb_users)
        return "No sharing settings specified.";
      const find = new Cmd("/disk find where").set("slot", a.slot);
      const raw = await executeMikrotikCommand(
        new Cmd(":put").raw(`[${find.build()}]`).build(),
        ctx,
      );
      if (commandUnsupported(raw)) return NOT_AVAILABLE;
      const id = rowId.safeParse(raw.trim());
      if (!id.success) return "Error: Expected one exact disk slot. No changes made.";
      const builder = new Cmd("/disk set")
        .set("numbers", id.data)
        .opt("smb-share-name", a.smb_share_name)
        .opt("smb-users", a.smb_users);
      const result = await diskWrite(sharing.append(builder, a).build(), ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result))
        return `Failed to configure disk sharing: ${redactSecrets(result)}`;
      const check = new Cmd("/disk print count-only where")
        .set(".id", id.data)
        .raw("and")
        .set("slot", a.slot);
      if (a.smb_share_name) check.raw("and").set("smb-share-name", a.smb_share_name);
      if (a.smb_users) check.raw("and").set("smb-users", a.smb_users);
      const count = await executeMikrotikCommand(matchSharing(check, a).build(), ctx).catch(
        () => "",
      );
      if (count.trim() !== "1")
        return "Error: Disk sharing settings unconfirmed. Verify the disk and its exports before retrying.";
      return `Sharing for disk '${a.slot}' updated. Public settings verified. Credentials were not read back.`;
    },
  }),

  defineTool({
    name: "add_disk",
    title: "Add a Virtual Disk",
    annotations: WRITE,
    description:
      "Create a RouterOS virtual disk. Use tmpfs_max_size for tmpfs (for example 256M), raid_type and raid_device_count for RAID, or the matching client fields for network storage. Sharing can expose files or entire block devices. Review access controls before enabling exports. Use share_disk for later changes. Partition changes can affect existing data. Verify the parent and available space first.",
    inputSchema: {
      ...newDisk,
      properties: z
        .record(z.string(), z.string())
        .optional()
        .describe(
          "Additional storage options by CLI name. Prefer typed inputs. Duplicate and unknown keys are rejected.",
        ),
    },
    async handler(a, ctx) {
      const input: Record<string, unknown> = { ...a };
      const legacy: Record<string, string> = {};
      const extra: Record<string, string> = a.properties ?? {};
      for (const [key, value] of Object.entries(extra)) {
        if (legacyDiskFields.has(key)) {
          legacy[key] = value;
          continue;
        }
        const field = key.replaceAll("-", "_");
        if (
          /(?:password|encryption-key)$/.test(key) ||
          key === "type" ||
          key === "copy-from" ||
          sharing.names.has(field) ||
          !Object.hasOwn(newDisk, field) ||
          field.replaceAll("_", "-") !== key
        )
          return "Error: Unsupported disk property.";
        if (input[field] !== undefined) return `Error: Duplicate disk property ${key}.`;
        const schema = newDisk[field as keyof typeof newDisk];
        if (schema.safeParse(value).success) input[field] = value;
        else if (value === "yes" || value === "no") input[field] = value === "yes";
        else if (/^\d+$/.test(value)) input[field] = Number(value);
        else return `Error: Invalid disk property ${key}.`;
      }
      const parsed = diskSchema.safeParse(input);
      if (!parsed.success) return "Error: Invalid storage options.";
      const disk = parsed.data;
      const options = diskOptions(disk);
      const size = memoryDisk(options, disk.type);
      if (typeof size === "string") return size;
      if (
        (disk.type === "rsync" || Object.keys(legacy).length) &&
        (await isRouterOS725OrLater(ctx))
      )
        return "Error: Legacy disk properties unavailable. For NFS use nfs_address and nfs_share.";
      if (
        disk.raid_member_failed !== undefined &&
        (!disk.slot ||
          !disk.raid_master ||
          disk.raid_master === "none" ||
          disk.raid_master === disk.slot ||
          disk.raid_role === undefined)
      )
        return "Error: An initial failure flag requires a new member slot, RAID master and explicit role.";
      let copyGuard: string | undefined;
      if (disk.copy_from) {
        if (!disk.slot || !disk.disabled || !["tmpfs", "ramdisk"].includes(disk.type))
          return "Error: Copy only to a new disabled tmpfs or ramdisk slot.";
        const source = new Cmd("/disk find where")
          .set(".id", disk.copy_from)
          .raw("and")
          .set("type", disk.type)
          .raw(
            "and raid-master=none and swap=no and smb-sharing=no and nfs-sharing=no and media-sharing=no and iscsi-export=no and nvme-tcp-export=no",
          );
        // copy-from inherits a stored Opal password even on unsupported virtual disks.
        copyGuard = `[:len [${source.raw("and !self-encryption-enabled").build()}]]`;
        if ((await executeMikrotikCommand(`:put ${copyGuard}`, ctx)).trim() !== "1")
          return "Error: Expected one unshared source of the same type outside swap and RAID without a self-encryption password.";
      }
      const cmd = new Cmd("/disk add")
        .opt("copy-from", disk.copy_from)
        .set("type", disk.type)
        .opt("slot", disk.slot);
      storage.append(cmd, options);
      for (const [key, value] of Object.entries(legacy)) cmd.opt(key, value);
      sharing.append(cmd, disk);
      cmd.bool("raid-member-failed", disk.raid_member_failed);
      const verify =
        size !== undefined ||
        disk.copy_from !== undefined ||
        sharing.supplied(disk) ||
        disk.raid_member_failed !== undefined;
      const add = verify ? `:put [${cmd.build()}]` : cmd.build();
      const write = copyGuard
        ? new Cmd(`:if (${copyGuard} = 1) do={`).raw(add).raw('} else={ :put "changed" }').build()
        : add;
      const result = await diskWrite(write, ctx);
      if (result.trim() === "changed")
        return "Error: Disk copy source changed. Check the original before retrying.";
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Failed to add virtual disk: ${redactSecrets(result)}`;
      if (verify) {
        const id = extractCreatedId(result);
        const unknown =
          "Disk add accepted but settings UNVERIFIED. Check the disk and enabled exports before retrying.";
        if (!id) return unknown;
        const check = new Cmd("/disk print count-only where")
          .set(".id", id)
          .raw("and")
          .set("type", disk.type);
        if (disk.slot) check.raw("and").set("slot", disk.slot);
        if (disk.disabled !== undefined) check.raw("and").bool("disabled", disk.disabled);
        if (disk.raid_member_failed !== undefined)
          check
            .raw("and raid-member=yes and")
            .set("raid-master", disk.raid_master!)
            .raw("and")
            .set("raid-role", disk.raid_role!)
            .raw("and")
            .bool("raid-member-failed", disk.raid_member_failed);
        if (copyGuard) check.raw("and !self-encryption-enabled");
        matchSharing(check, disk);
        const count = await executeMikrotikCommand(check.build(), ctx).catch(() => "");
        if (count.trim() !== "1") return unknown;
        const verified = size ? await verifyMemorySize(ctx, size, id) : "";
        if (verified.startsWith("Error:")) return verified;
        const summary =
          disk.raid_member_failed !== undefined
            ? "RAID membership, role and failure flag verified. Check array status before further changes."
            : sharing.supplied(disk)
              ? "Public sharing options verified. Credentials were not read back."
              : "Disk identity verified.";
        return `Virtual disk added. ${summary}${verified ? ` ${verified}` : ""}`;
      }
      return `Virtual disk (type=${a.type}) added.\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "eject_disk",
    title: "Eject Removable Disk",
    annotations: WRITE,
    description:
      "Safely eject / unmount a removable disk (`/disk eject`) so it can be physically unplugged without data " +
      "loss — flushes caches and unmounts the device. Use for USB drives and other hot-pluggable media before " +
      "removal. Identify by `slot` from list_disks. This does not erase data; to delete a virtual disk entry " +
      "use remove_disk.",
    inputSchema: {
      slot: z.string().min(1).describe("Exact hardware disk slot to eject, e.g. 'usb1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Ejecting disk: slot=${a.slot}`);
      const match = new Cmd("where").set("slot", a.slot).raw("and type=hardware").build();
      const count = await executeMikrotikCommand(
        new Cmd("/disk print count-only").raw(match).raw("and empty=no").build(),
        ctx,
      );
      if (commandUnsupported(count)) return NOT_AVAILABLE;
      if (count.trim() === "0")
        return `Error: Hardware disk '${a.slot}' not found or already ejected.`;
      if (count.trim() !== "1")
        return "Error: Expected one removable hardware disk. Refresh the disk list.";
      const eject = new Cmd("/disk eject").raw(`numbers=[find ${match} and empty=no]`);
      const result = await executeMikrotikCommand(eject.build(), ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Error: Failed to eject disk: ${redactSecrets(result)}`;
      const check = new Cmd("/disk print count-only")
        .raw(match)
        .raw("and empty=yes and mounted=no");
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
        return "Error: Ejection unconfirmed. Verify the slot is empty and unmounted before removing the disk.";
      return `Disk '${a.slot}' ejected — safe to remove.`;
    },
  }),

  defineTool({
    name: "remove_disk",
    title: "Remove a Virtual Disk Entry",
    annotations: DESTRUCTIVE,
    description:
      "Delete a virtual disk entry (`/disk remove [find slot=...]`) — for software RAID arrays, rsync targets, " +
      "RAM disks and other entries created with add_disk. Verifies the disk exists first. This removes the " +
      "logical disk (and, for a RAID, breaks the array); it is NOT for formatting a physical drive — use " +
      "format_disk for that, or eject_disk to safely unplug removable media. Identify by `slot`.",
    inputSchema: { slot: z.string().describe("Virtual disk slot to remove") },
    async handler(a, ctx) {
      ctx.info(`Removing virtual disk: slot=${a.slot}`);
      const count = await executeMikrotikCommand(
        `/disk print count-only where slot=${quoted(a.slot)}`,
        ctx,
      );
      if (commandUnsupported(count)) return NOT_AVAILABLE;
      if (count.trim() === "0") return `Disk '${a.slot}' not found.`;
      const result = await executeMikrotikCommand(
        `/disk remove [find slot=${quoted(a.slot)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove disk: ${redactSecrets(result)}`;
      return `Disk '${a.slot}' removed.`;
    },
  }),
  defineTool({
    name: "manage_btrfs_filesystem",

    title: "Manage a selected Btrfs filesystem",
    annotations: DANGEROUS,
    description:
      "Add a blank disk, remove or replace a member by member_id or member_slot, or balance Btrfs using explicit usage percentages (0..100 or low-high) or profiles. Profile changes can reduce redundancy. Keep system and metadata profiles aligned. Verify the backup, capacity, redundancy and physical slots. Omit confirm_target to preview the exact confirmation. An unrecognized disk may still contain data.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      action: btrfsAction,
      new_slot: diskSlot.optional(),
      member_id: z.number().int().min(1).max(4294967295).optional(),
      member_slot: diskSlot.optional(),
      ...balance.schema,
      confirm_target: z.string().optional(),
      backup_verified: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const action = btrfsAction.parse(a.action);
      const add = action === "add-device" || action === "replace-device";
      const remove = action === "remove-device" || action === "replace-device";
      if (
        add !== (a.new_slot !== undefined) ||
        Number(remove) !==
          Number(a.member_id !== undefined) + Number(a.member_slot !== undefined) ||
        (action === "balance-start") !== balance.supplied(a)
      )
        return "Error: Check new_slot, exactly one member selector for removal or replacement, and balance options for balance-start only.";

      const cmd = new Cmd(`/disk btrfs filesystem ${action}`).set("numbers", a.id);
      if (add) cmd.set(remove ? "device-to-add" : "device", a.new_slot);
      if (remove) {
        const key = add ? "device-to-remove" : "device";
        cmd.opt(key, a.member_slot).opt(`${key}-id`, a.member_id);
      }
      balance.append(cmd, a);
      // Preserve existing confirmations for single data-usage and numeric device IDs.
      const target =
        a.member_slot !== undefined || balance.supplied({ ...a, data_usage: undefined })
          ? cmd.build()
          : [action, a.id, a.member_id, a.new_slot, a.data_usage]
              .filter((v) => v !== undefined)
              .join(" ");
      if (a.confirm_target !== undefined && (a.confirm_target !== target || !a.backup_verified))
        return "Error: Verify backup and repeat the exact target.";

      const check = new Cmd(
        "/disk btrfs filesystem print as-value proplist=missing-devs,total-devs,dev-ids,devs where",
      )
        .set(".id", a.id)
        .raw("and !balancing and !replacing and !scrubbing");
      const result = await executeMikrotikCommand(check.jsonResult(true), ctx);
      let fs: z.infer<typeof idleFilesystem>[0];
      try {
        [fs] = idleFilesystem.parse(JSON.parse(result));
      } catch {
        return "Error: Expected one idle Btrfs filesystem with membership information.";
      }
      if (
        fs[".id"].toUpperCase() !== a.id.toUpperCase() ||
        (fs["missing-devs"] && a.member_id === undefined)
      )
        return "Error: Verify the filesystem ID. For degraded arrays use member_id for removal or replacement.";
      if (
        (a.member_id !== undefined && !fs["dev-ids"].includes(a.member_id)) ||
        (a.member_slot !== undefined && !fs.devs.includes(a.member_slot)) ||
        (action === "remove-device" && fs["total-devs"] <= 1)
      )
        return "Error: Select an existing member and retain at least one device.";
      if (
        a.new_slot !== undefined &&
        (fs.devs.includes(a.new_slot) || !(await availableDisk(a.new_slot, ctx)))
      )
        return "Error: Could not verify an unused slot with no partitions or recognized filesystem.";
      if (!a.confirm_target)
        return `Preview only. Verify the listed member and disk contents independently, then confirm ${target}.`;
      try {
        const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 60000 });
        if (raw.trim())
          return "Error: Unexpected Btrfs response. Check filesystem status before retrying.";
      } catch {
        return "Error: Btrfs operation unconfirmed. Check filesystem status before retrying.";
      }
      return "Request accepted. Check device membership and balance or replace status before any further operation.";
    },
  }),
  defineTool({
    name: "check_router_storage",

    title: "Check an NVMe controller or copy a file or disk range",
    annotations: DANGEROUS,
    description:
      "Count responses from one authorized NVMe discovery controller (default port 4420). Copy a range between preallocated .scratch files via SFTP and verify the bytes, or use copy-disk to overwrite a range on a spare disk via /disk copy. Both slots must be idle and unmounted with no child partitions. Verify the backup and physical destination independently. Unrecognized disks can still contain data. Offsets are bytes from the start, default 0. For copy-disk, once, duration and progress_file can interrupt the write. Omit all three for a complete copy. Use as_value to return byte counts.",
    inputSchema: {
      request: z.discriminatedUnion("action", [
        z.strictObject({
          action: z.literal("nvme"),
          address: z.ipv4(),
          port: portNumber().optional(),
          host_nqn: z.string().regex(/^nqn\.[A-Za-z0-9._:-]{5,200}$/),
        }),
        z.strictObject({
          action: z.literal("copy"),
          source: z.string().regex(/^[A-Za-z0-9_-]{1,60}\.scratch$/),
          destination: z.string().regex(/^[A-Za-z0-9_-]{1,60}\.scratch$/),
          bytes: z.number().int().min(1).max(1048576),
          ...copyOffsets,
        }),
        z.strictObject({
          action: z.literal("copy-disk"),
          ...progressOptions,
          ...progressFileOptions,
          allow_partial: z
            .literal(true)
            .optional()
            .describe(
              "Required with once, duration or progress_file. These can stop a write mid-copy and leave the destination incomplete.",
            ),
          source: diskSlot,
          destination: diskSlot,
          bytes: z
            .number()
            .int()
            .positive()
            .optional()
            .describe(
              "Omit to copy from src_offset to the end of the source disk. Confirm the exact remaining byte count.",
            ),
          ...copyOffsets,
          backup_verified: z.literal(true),
        }),
      ]),
      confirm_target: z
        .string()
        .describe(
          "Space-separated action and address (append custom port), or action, source, destination and byte count. Append both offsets for copy-disk or any nonzero offset. Include any progress_file and append flag last.",
        ),
    },
    async handler(a, ctx) {
      const r = a.request;
      if (r.action === "nvme") {
        const port = r.port ?? 4420;
        if (a.confirm_target !== `nvme ${r.address}${port === 4420 ? "" : ` ${port}`}`)
          return "Error: Confirm the authorized controller.";
        const query = new Cmd("/disk nvme-discover")
          .set("address", r.address)
          .set("port", port)
          .set("host-name", r.host_nqn)
          .set("duration", "3s")
          .raw("as-value");
        const cmd = new Cmd(`:local rows [${query.build()}]; :put [:len $rows]`);
        const raw = (await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 })).trim();
        if (commandUnsupported(raw) || !/^\d{1,8}$/.test(raw))
          return "Error: No verified NVMe metrics.";
        return JSON.stringify({ responses: Number(raw) });
      }
      const src = r.src_offset ?? 0,
        dst = r.dst_offset ?? 0;
      if (r.action === "copy-disk") {
        if (r.append !== undefined && !r.progress_file)
          return "Error: append requires progress_file.";
        if ((r.duration || r.once || r.progress_file) && !r.allow_partial)
          return "Error: once, duration and progress_file can stop a disk copy early. Omit them or explicitly set allow_partial=true.";
      }
      let length = r.bytes;
      if (length === undefined) {
        const disk = new Cmd("/disk find where").set("slot", r.source);
        const size = (
          await executeMikrotikCommand(`:put [/disk get [${disk.build()}] size]`, ctx)
        ).trim();
        if (!/^[1-9]\d*$/.test(size) || !Number.isSafeInteger(Number(size)) || Number(size) <= src)
          return "Error: Could not establish the remaining source size.";
        length = Number(size) - src;
      }
      const target = [r.action, r.source, r.destination, length];
      if (r.action === "copy-disk" || src || dst) target.push(src, dst);
      if (r.action === "copy-disk" && r.progress_file) {
        target.push(r.progress_file);
        if (r.append) target.push("append");
      }
      if (
        r.source === r.destination ||
        a.confirm_target !== target.join(" ") ||
        !Number.isSafeInteger(src + length) ||
        !Number.isSafeInteger(dst + length)
      )
        return "Error: Confirm distinct endpoints and valid byte ranges.";
      if (r.action === "copy-disk") {
        const copy = new Cmd("/disk copy")
          .set("src", r.source)
          .set("dst", r.destination)
          .set("src-offset", src)
          .set("dst-offset", dst)
          // Pin the confirmed range even if a removable source changes size.
          .set("size", length);
        const invalid = applyProgress(copy, { ...r, as_value: !r.progress_file }, "wait");
        if (invalid) return invalid;
        if (
          !(await availableDisk(r.source, ctx, src + length, true)) ||
          !(await availableDisk(r.destination, ctx, dst + length))
        )
          return "Error: Verify idle disk slots, capacity and a destination with no recognized filesystem.";
        try {
          const command = r.progress_file
            ? progressFileCommand(copy, r.progress_file, r.append).build()
            : copy.jsonResult(true);
          const raw = (await executeMikrotikCommand(command, ctx, { maxMs: 60000 })).trim();
          if (r.progress_file && raw === "guard")
            return "Error: Check the progress file directory and mode. No copy started.";
          const status = r.progress_file
            ? (/^status:\s+(.+)$/.exec(await readFileProgress(r.progress_file, raw, ctx))?.[1] ??
              "")
            : z.object({ status: z.string() }).parse(JSON.parse(raw)).status;
          if (status === `${length} / ${length} (100%)`)
            return r.as_value
              ? JSON.stringify({ status })
              : `RouterOS reported ${length} bytes copied. Verify the destination independently.`;
          if (/^\d+ \/ \d+ \(\d{1,3}%\)$/.test(status))
            return `Error: Incomplete or unexpected disk copy (${status}). Inspect the destination before retrying.`;
        } catch {
          // A lost connection can leave a partially overwritten range.
        }
        return "Error: Disk copy unconfirmed. Inspect the destination before retrying.";
      }
      for (const [f, offset] of [
        [r.source, src],
        [r.destination, dst],
      ] as const) {
        const file = new Cmd("/file print count-only where")
          .set("name", f)
          .raw(`and type!=directory and type!=disk and size>=${offset + r.bytes}`);
        const slot = new Cmd("/disk print count-only where").set("slot", f);
        if (
          (await executeMikrotikCommand(file.build(), ctx)).trim() !== "1" ||
          (await executeMikrotikCommand(slot.build(), ctx)).trim() !== "0"
        )
          return "Error: Need two preallocated scratch files without device name conflicts.";
      }
      // RouterOS /disk copy selects block devices. SFTP r+ preserves the
      // destination suffix and cannot create a missing destination.
      try {
        await withDeviceSftp(resolveDeviceName(ctx.device), "write", async (sftp) => {
          const read = (file: string, start: number) =>
            buffer(sftp.createReadStream(file, { start, end: start + r.bytes - 1 }));
          const source = await read(r.source, src);
          if (source.length !== r.bytes || (await read(r.destination, dst)).length !== r.bytes)
            throw new Error("Short scratch file");
          const stream = sftp.createWriteStream(r.destination, { flags: "r+", start: dst });
          const closed = once(stream, "close");
          stream.end(source);
          await closed;
          if (!(await read(r.destination, dst)).equals(source)) throw new Error("Copy mismatch");
        });
        return "Scratch file range copy verified.";
      } catch {
        return "Error: Could not verify the SFTP scratch copy. Inspect the destination before retrying.";
      }
    },
  }),
];
