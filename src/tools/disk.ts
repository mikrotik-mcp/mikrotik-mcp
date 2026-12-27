/**
 * Storage / disk management — `/disk` (RouterOS 7.8+ storage subsystem).
 *
 * Covers every part of the disk surface: physical drives (NVMe/SATA/USB/eMMC),
 * partitions, filesystems and encryption (format), labels and state (set),
 * software RAID / rsync / RAM virtual disks (add/remove), SMB & NFS sharing
 * (set on the disk entry), and removable-media eject. Disks are identified by
 * their RouterOS `slot` (e.g. `nvme1`, `usb1`, `sata1-part1`). Every tool guards
 * with `commandUnsupported` so a device without disk support degrades to a
 * friendly message instead of a raw error.
 */
import { isRouterOS725OrLater } from "../core/routeros-v6";
import { z } from "zod";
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
import type { ToolModule } from "../core/registry";
import {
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

/** Allowed RouterOS attribute keys for a virtual-disk `add` (defence-in-depth). */
const ADD_KEYS = new Set([
  "type",
  "slot",
  "raid-type",
  "raid-master",
  "parent",
  "comment",
  "tmpfs-max-size",
  "rsync-target",
  "rsync-export",
  "rsync-username",
  "rsync-password",
  "nfs-server",
  "nfs-export",
]);

export const diskTools: ToolModule = [
  defineTool({
    name: "list_disks",
    title: "List All Attached Disks",
    annotations: READ,
    description:
      "List all storage devices (`/disk print`) attached to the MikroTik — NVMe, SATA/SSD, USB drives, " +
      "eMMC/internal flash, their partitions, plus any RAID/rsync/RAM virtual disks. Use this to discover " +
      "storage and obtain each disk's `slot` (the identifier needed by get_disk, format_disk, set_disk, " +
      "share_disk, eject_disk and remove_disk). Returns slot, type, model/serial, interface, size, free " +
      "space, filesystem, label and mount point. Optionally filter by partial `slot_filter`, `type_filter` " +
      "(e.g. raid, partition, rsync) or `interface_filter` (e.g. nvme, usb, sata). Set `detail=true` for the " +
      "full per-disk property block. For one disk use get_disk.",
    inputSchema: {
      show_ids: z.boolean().optional().describe("Show stable IDs for cleanup_migration_resource"),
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
      return isEmpty(result) ? "No disks found matching the criteria." : `DISKS:\n\n${result}`;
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
      return isEmpty(result) ? `Disk '${a.slot}' not found.` : `DISK DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "format_disk",
    title: "Format Disk (Destructive Erase)",
    annotations: DANGEROUS,
    description:
      "Erase and (re)format a disk or partition (`/disk format` or legacy `format-drive`) — PERMANENTLY DESTROYS all data on the " +
      "target slot. Use to prepare new storage, change filesystem, repartition, or enable encryption. " +
      "Requires confirm=true. `file_system` picks the filesystem (ext4, exfat, fat32, ntfs). `label` sets the " +
      "volume label. `partition_size` (e.g. '10G') formats only part of the drive (creating a partition) " +
      "instead of the whole device. `encryption` + `encryption_password` create an encrypted volume " +
      "(supply the RouterOS encryption value, e.g. 'aes-cbc'). Identify the disk by `slot` from list_disks. " +
      "For read-only inspection use list_disks / get_disk.",
    inputSchema: {
      slot: z.string().describe("Disk slot to format, e.g. 'usb1'"),
      file_system: z
        .enum(["ext4", "exfat", "fat32", "ntfs"])
        .optional()
        .describe("Filesystem to create (RouterOS can format these)"),
      label: z.string().optional().describe("Volume label"),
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
      const cmd = new Cmd(`/disk ${verb} ${quoteValue(a.slot)}`)
        .opt("file-system", a.file_system)
        .opt("label", a.label)
        .opt("partition-size", a.partition_size)
        .opt("encryption", a.encryption)
        .opt("encryption-password", a.encryption_password)
        .build();

      const result = await executeMikrotikCommand(cmd, ctx);
      if (hasConsoleError(result) || looksLikeError(result) || /\[y\/n\]/i.test(result))
        return { isError: true, text: `Failed to format disk: ${redactSecrets(result)}` };
      return `Formatting disk '${a.slot}'…\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "set_disk",
    title: "Set Disk Properties",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update a disk's non-destructive properties (`/disk set [find slot=...]`) — set its `label` or `comment`, " +
      "enable/disable it, or assign it to a software RAID array via `raid_master` (the slot of the RAID disk " +
      "created with add_disk) or attach it under a `parent`. Does NOT erase data (use format_disk for that) " +
      "and does NOT configure sharing (use share_disk). Identify by `slot` from list_disks.",
    inputSchema: {
      slot: z.string().describe("Disk slot to modify"),
      mount_filesystem: z
        .boolean()
        .optional()
        .describe("Mount or unmount one exact partition without formatting"),
      label: z.string().optional().describe("Volume / disk label"),
      comment: z.string().optional(),
      raid_master: z.string().optional().describe("Slot of the RAID disk to make this a member of"),
      parent: z.string().optional().describe("Parent disk slot to attach under"),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.label !== undefined && (await isRouterOS725OrLater(ctx)))
        return "Error: Disk labels cannot be modified with disk set.";
      ctx.info(`Setting disk properties: slot=${a.slot}`);
      const selector = `slot=${quoted(a.slot)}`;
      if (a.mount_filesystem !== undefined) {
        const count = await executeMikrotikCommand(`/disk print count-only where ${selector}`, ctx);
        if (commandUnsupported(count)) return NOT_AVAILABLE;
        if (count.trim() !== "1")
          return { isError: true, text: "Expected one exact disk slot. No changes made." };
      }
      const cmd = new Cmd(`/disk set [find ${selector}]`)
        .bool("mount-filesystem", a.mount_filesystem)
        .opt("label", a.label)
        .opt("comment", a.comment)
        .opt("raid-master", a.raid_master)
        .opt("parent", a.parent)
        .bool("disabled", a.disabled)
        .build();
      if (cmd.endsWith("]")) return "No updates specified.";

      const result = await executeMikrotikCommand(cmd, ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Failed to update disk: ${result}`;
      const detail = await executeMikrotikCommand(
        `/disk print detail where slot=${quoted(a.slot)}`,
        ctx,
      );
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
      return `Disk '${a.slot}' updated.\n\n${detail}`;
    },
  }),

  defineTool({
    name: "share_disk",
    title: "Share a Disk over SMB / NFS",
    annotations: WRITE,
    description:
      "Expose a disk on the network by setting its sharing properties (`/disk set [find slot=...]`) — toggle " +
      "`smb_sharing` (Windows/macOS file sharing) with a `smb_share_name` and allowed `smb_users`, and/or " +
      "`nfs_sharing` for Unix clients. RouterOS serves the share from the disk's mount point. The SMB/NFS " +
      "server must be enabled on the device. Pass smb_sharing=false / nfs_sharing=false to stop sharing. " +
      "Identify the disk by `slot` from list_disks.",
    inputSchema: {
      slot: z.string().describe("Disk slot to share"),
      smb_sharing: z.boolean().optional().describe("Enable/disable SMB (CIFS) sharing"),
      smb_share_name: z.string().optional().describe("SMB share name shown to clients"),
      smb_users: z
        .string()
        .optional()
        .describe("Comma-separated SMB users allowed to access the share"),
      nfs_sharing: z.boolean().optional().describe("Enable/disable NFS sharing"),
    },
    async handler(a, ctx) {
      if (
        (a.smb_share_name !== undefined || a.smb_users !== undefined) &&
        (await isRouterOS725OrLater(ctx))
      )
        return "Error: Use /ip/smb/shares to specify the share name and valid users.";
      ctx.info(`Configuring disk sharing: slot=${a.slot}`);
      const cmd = new Cmd(`/disk set [find slot=${quoted(a.slot)}]`)
        .bool("smb-sharing", a.smb_sharing)
        .opt("smb-share-name", a.smb_share_name)
        .opt("smb-users", a.smb_users)
        .bool("nfs-sharing", a.nfs_sharing)
        .build();
      if (cmd.endsWith("]")) return "No sharing settings specified.";

      const result = await executeMikrotikCommand(cmd, ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Failed to configure disk sharing: ${result}`;
      const detail = await executeMikrotikCommand(
        `/disk print detail where slot=${quoted(a.slot)}`,
        ctx,
      );
      return `Sharing for disk '${a.slot}' updated.\n\n${detail}`;
    },
  }),

  defineTool({
    name: "add_disk",
    title: "Add a Virtual Disk (RAID / rsync / RAM)",
    annotations: WRITE,
    description:
      "Create a virtual disk (`/disk add`). Use `type` to pick the kind: `raid` (software RAID array — set " +
      "`raid_type` such as raid0/raid1/raid5/raid6/raid10, then add member drives with set_disk raid_master=" +
      "<new slot>), `rsync` (a network rsync backup target), or `tmpfs` (a RAM disk — set `tmpfs_max_size`, " +
      "e.g. '256M'). Optionally name the new disk via `slot`. `properties` passes any additional RouterOS " +
      "attribute=value pairs for the chosen type (e.g. rsync-target, nfs-server). Requires RouterOS 7.x with " +
      "disk/RAID support. To delete a virtual disk use remove_disk.",
    inputSchema: {
      type: z.string().describe("Virtual disk type: 'raid', 'rsync', 'tmpfs', 'encrypted', …"),
      slot: z.string().optional().describe("Name/slot for the new virtual disk"),
      raid_type: z.string().optional().describe("For type=raid, e.g. 'raid1', 'raid5'"),
      tmpfs_max_size: z.string().optional().describe("For type=tmpfs, e.g. '256M'"),
      comment: z.string().optional(),
      properties: z
        .record(z.string(), z.string())
        .optional()
        .describe("Extra RouterOS attribute=value pairs for this disk type"),
    },
    async handler(a, ctx) {
      ctx.info(`Adding virtual disk: type=${a.type}`);
      const cmd = new Cmd("/disk add")
        .set("type", a.type)
        .opt("slot", a.slot)
        .opt("raid-type", a.raid_type)
        .opt("tmpfs-max-size", a.tmpfs_max_size)
        .opt("comment", a.comment);
      // Only whitelisted attribute keys may be passed through.
      const extra: Record<string, string> = a.properties ?? {};
      for (const [k, v] of Object.entries(extra)) {
        if (ADD_KEYS.has(k) && v !== "") cmd.set(k, v);
      }
      const built = cmd.build();
      const result = await executeMikrotikCommand(built, ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Failed to add virtual disk: ${redactSecrets(result)}`;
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
    inputSchema: { slot: z.string().describe("Disk slot to eject, e.g. 'usb1'") },
    async handler(a, ctx) {
      ctx.info(`Ejecting disk: slot=${a.slot}`);
      const count = await executeMikrotikCommand(
        `/disk print count-only where slot=${quoted(a.slot)}`,
        ctx,
      );
      if (commandUnsupported(count)) return NOT_AVAILABLE;
      if (count.trim() === "0") return `Disk '${a.slot}' not found.`;
      const result = await executeMikrotikCommand(`/disk eject [find slot=${quoted(a.slot)}]`, ctx);
      if (commandUnsupported(result)) return NOT_AVAILABLE;
      if (looksLikeError(result)) return `Failed to eject disk: ${result}`;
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
      if (looksLikeError(result)) return `Failed to remove disk: ${result}`;
      return `Disk '${a.slot}' removed.`;
    },
  }),
  defineTool({
    name: "manage_btrfs_filesystem",

    title: "Manage a selected Btrfs filesystem",
    annotations: DANGEROUS,
    description:
      "Add an empty disk, remove a member by Btrfs device ID, replace a member with an empty disk, or start a data balance. Requires a verified external backup. Confirm membership, available space, redundancy and physical slot first. Omit confirm_target to check the targets without modifying them. No formatting, automatic retries or RAID conversion.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      action: z.enum(["add-device", "remove-device", "replace-device", "balance-start"]),
      new_slot: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/)
        .optional(),
      member_id: z.number().int().min(1).max(4294967295).optional(),
      data_usage: z.number().int().min(1).max(100).optional(),
      confirm_target: z.string().optional(),
      backup_verified: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const action = z
        .enum(["add-device", "remove-device", "replace-device", "balance-start"])
        .parse(a.action);
      const add = action === "add-device" || action === "replace-device";
      const remove = action === "remove-device" || action === "replace-device";
      if (
        add !== (a.new_slot !== undefined) ||
        remove !== (a.member_id !== undefined) ||
        (action === "balance-start") !== (a.data_usage !== undefined)
      )
        return "Error: Check new_slot, member_id or data_usage for the requested operation.";
      const target = [action, a.id, a.member_id, a.new_slot, a.data_usage]
        .filter((v) => v !== undefined)
        .join(" ");
      if (a.confirm_target !== undefined && (a.confirm_target !== target || !a.backup_verified))
        return "Error: Verify backup and repeat the exact target.";
      const check = new Cmd("/disk btrfs filesystem print count-only where")
        .set(".id", a.id)
        .raw(
          'and !balancing and !replacing and !scrubbing and missing-devs=no and replace-status="" and scrub-status=""',
        );
      const result = await executeMikrotikCommand(check.build(), ctx);
      if (commandUnsupported(result) || result.trim() !== "1")
        return "Error: Expected one idle Btrfs filesystem.";
      if (add) {
        const disk = new Cmd("/disk print count-only where")
          .set("slot", a.new_slot)
          .raw('and mounted=no and fs=""');
        if ((await executeMikrotikCommand(disk.build(), ctx)).trim() !== "1")
          return "Error: Could not verify an unused slot with no recognized filesystem.";
      }
      if (!a.confirm_target)
        return `Preview only. Verify the listed member and disk contents independently, then confirm ${target}.`;
      const cmd = new Cmd(`/disk btrfs filesystem ${action}`).set("numbers", a.id);
      if (add) cmd.set(remove ? "device-to-add" : "device", a.new_slot);
      if (remove) cmd.set(add ? "device-to-remove-id" : "device-id", a.member_id);
      cmd.opt("data-usage", a.data_usage);
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 60000 });
      if (looksLikeError(raw))
        return "Error: Btrfs request rejected. Check filesystem status before retrying.";
      return "Request accepted. Check device membership and balance or replace status before any further operation.";
    },
  }),
  defineTool({
    name: "check_router_storage",

    title: "Check a known NVMe controller or copy a small test file range",
    annotations: DANGEROUS,
    description:
      "Count responses from one authorized NVMe discovery controller on port 4420, or copy a bounded prefix between two prepared local scratch files over SSH/SFTP, verifying the copied bytes. The copy overwrites only the selected destination range. No raw device writes, IP ranges or subsystem identifiers returned.",
    inputSchema: {
      request: z.discriminatedUnion("action", [
        z.strictObject({
          action: z.literal("nvme"),
          address: z.ipv4(),
          host_nqn: z.string().regex(/^nqn\.[A-Za-z0-9._:-]{5,200}$/),
        }),
        z.strictObject({
          action: z.literal("copy"),
          source: z.string().regex(/^[A-Za-z0-9_-]{1,60}\.scratch$/),
          destination: z.string().regex(/^[A-Za-z0-9_-]{1,60}\.scratch$/),
          bytes: z.number().int().min(1).max(1048576),
        }),
      ]),
      confirm_target: z
        .string()
        .describe(
          "Repeat nvme and address, or copy, source, destination and byte count separated by spaces.",
        ),
    },
    async handler(a, ctx) {
      const r = a.request;
      if (r.action === "nvme") {
        if (a.confirm_target !== `nvme ${r.address}`)
          return "Error: Confirm the authorized controller.";
        const query = new Cmd("/disk nvme-discover")
          .set("address", r.address)
          .set("port", 4420)
          .set("host-name", r.host_nqn)
          .set("duration", "3s")
          .raw("as-value");
        const cmd = new Cmd(`:local rows [${query.build()}]; :put [:len $rows]`);
        const raw = (await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 })).trim();
        if (commandUnsupported(raw) || !/^\d{1,8}$/.test(raw))
          return "Error: No verified NVMe metrics.";
        return JSON.stringify({ responses: Number(raw) });
      }
      if (
        r.source === r.destination ||
        a.confirm_target !== ["copy", r.source, r.destination, r.bytes].join(" ")
      )
        return "Error: Confirm two distinct files and the byte limit.";
      for (const f of [r.source, r.destination]) {
        const file = new Cmd("/file print count-only where")
          .set("name", f)
          .raw(`and type!=directory and type!=disk and size>=${r.bytes}`);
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
          const read = (file: string) =>
            buffer(sftp.createReadStream(file, { start: 0, end: r.bytes - 1 }));
          const source = await read(r.source);
          if (source.length !== r.bytes || (await read(r.destination)).length !== r.bytes)
            throw new Error("Short scratch file");
          const stream = sftp.createWriteStream(r.destination, { flags: "r+", start: 0 });
          const closed = once(stream, "close");
          stream.end(source);
          await closed;
          if (!(await read(r.destination)).equals(source)) throw new Error("Copy mismatch");
        });
        return "Scratch file prefix copy verified.";
      } catch {
        return "Error: Could not verify the SFTP scratch copy. Inspect the destination before retrying.";
      }
    },
  }),
];
