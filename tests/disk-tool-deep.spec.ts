import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { redactSecrets } from "../src/utils";
import { diskTools } from "../src/tools/disk";

const execute = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: execute }));

const ctx = { device: "lab", info: vi.fn() };
async function call(name: string, args: Record<string, unknown>) {
  const tool = diskTools.find((entry) => entry.name === name);
  if (!tool) throw new Error(`${name} missing`);
  return tool.handler(args as never, ctx as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  execute.mockResolvedValue("");
});

test("set_disk treats type as an exact precondition and verifies it after setting", async () => {
  const args = { slot: "temp", type: "tmpfs", tmpfs_max_size: "8M" };
  execute.mockResolvedValueOnce("0");
  expect(await call("set_disk", args)).toMatchObject({ isError: true });
  expect(execute.mock.calls[0][0]).toContain('slot="temp" and type=tmpfs');
  expect(execute).toHaveBeenCalledTimes(1);
  execute
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("temp")
    .mockResolvedValueOnce("0");
  expect(await call("set_disk", args)).toContain("type verification failed");
  expect(execute.mock.calls[2][0]).toBe(
    '/disk set [find slot="temp" and type=tmpfs] type=tmpfs tmpfs-max-size=8000000',
  );
  expect(await call("set_disk", { ...args, new_slot: "new" })).toContain("separately");
});

test.each([true, false])(
  "add_disk verifies the initial RAID flag %s on its own member",
  async (failed) => {
    const args = {
      type: "ramdisk",
      slot: "member",
      raid_master: "array",
      raid_role: 0,
      raid_member_failed: failed,
    };
    for (const bad of [
      { slot: undefined },
      { raid_role: undefined },
      { raid_master: "none" },
      { raid_master: "member" },
    ])
      expect(await call("add_disk", { ...args, ...bad })).toMatch(/^Error/);
    expect(execute).not.toHaveBeenCalled();
    execute.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    expect(await call("add_disk", args)).toContain("failure flag verified");
    const value = failed ? "yes" : "no";
    expect(execute.mock.calls[0][0]).toContain(`raid-member-failed=${value}`);
    expect(execute.mock.calls[1][0]).toContain(
      `.id=*F and type=ramdisk and slot=member and raid-member=yes and raid-master=array and raid-role=0 and raid-member-failed=${value}`,
    );
    execute.mockResolvedValueOnce("*F").mockResolvedValueOnce("0");
    expect(await call("add_disk", args)).toContain("UNVERIFIED");
  },
);

const drive = { id: "*2", slot: "nvme1", serial: "1234567" };
const activate = {
  ...drive,
  confirm_target: "enable *2 nvme1 1234567",
  recovery_verified: true,
  self_encryption_password: 'test-secret"$; /disk print',
};
const opal = (args: Record<string, unknown>) => call("enable_disk_self_encryption", args);

test("Opal requires a matching confirmation, backup and separate password copy", async () => {
  for (const extra of [
    { serial: "new" },
    { id: "*3" },
    { slot: "sata1" },
    { recovery_verified: undefined },
    { self_encryption_password: undefined },
    { confirm_target: undefined },
  ])
    expect(await opal({ ...activate, ...extra })).toMatch(/^Error:/);
  expect(execute).not.toHaveBeenCalled();
  execute
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockRejectedValueOnce(new Error("offline"));
  expect(await opal(drive)).toContain(activate.confirm_target);
  expect(await opal(activate)).toMatch(/^Error:/);
  expect(await opal(activate)).toMatch(/^Error:/);
  expect(execute).toHaveBeenCalledTimes(3);
  for (const [cmd] of execute.mock.calls) {
    expect(cmd).toContain('[:len [/disk find where .id=*2 and slot="nvme1" and serial="1234567"');
    expect(cmd).toContain("self-encryption-supported=yes and !self-encryption-enabled");
    expect(cmd).not.toMatch(/password|test-secret|\/disk set/);
  }
});

test("Opal rechecks the drive inside the write and verifies public active state", async () => {
  execute.mockResolvedValueOnce("1").mockResolvedValueOnce("sent").mockResolvedValueOnce("1");
  expect(await opal(activate)).toContain("active on nvme1");
  const [probe, write, verify] = execute.mock.calls.map(([cmd]) => cmd);
  expect(write).toContain(probe.slice(5));
  expect(write).toContain(
    '/disk set numbers=*2 self-encryption-password="test-secret\\"\\$; /disk print"',
  );
  expect(redactSecrets(write)).not.toContain("test-secret");
  expect(verify).toContain('.id=*2 and slot="nvme1" and serial="1234567"');
  expect(verify).toContain("!self-encrypted-and-locked and self-encryption-enabled=yes");
  expect(verify).not.toMatch(/password|test-secret|\/disk set/);
  expect(execute).toHaveBeenCalledTimes(3);
});

test("Opal never retries or echoes failures on changed identity, lost reply or missing flag", async () => {
  for (const reply of ["changed", "sent", "failure: test-secret", new Error("lost test-secret")]) {
    execute.mockClear().mockResolvedValueOnce("1");
    if (reply instanceof Error) execute.mockRejectedValueOnce(reply);
    else execute.mockResolvedValueOnce(reply);
    if (reply === "sent") execute.mockResolvedValueOnce("0");
    const result = await opal(activate);
    expect(result).toMatch(/^Error:/);
    expect(result).not.toContain("test-secret");
    expect(execute).toHaveBeenCalledTimes(reply === "sent" ? 3 : 2);
  }
});

const raidUUID = "12345678-91234567-abcdefab-01234567";
const raidMember = {
  id: "*A",
  slot: "pcie1",
  raid_master: "array",
  raid_role: 0,
  raid_member_failed: true,
};
const flag = (extra = {}) => call("set_raid_member_failed", { ...raidMember, ...extra });
const confirmed = { confirm_target: `fail array ${raidUUID} *A pcie1 0`, backup_verified: true };

test("a RAID preview never marks a disk and cannot authorize a different member or flag", async () => {
  execute.mockResolvedValueOnce(raidUUID).mockResolvedValueOnce("ready");
  expect(await flag()).toContain(confirmed.confirm_target);
  expect(execute.mock.calls[1][0]).toContain("raid-member-state=0:in_sync");
  expect(execute.mock.calls[1][0]).toContain("raid-device-count");
  execute.mockResolvedValue(raidUUID);
  for (const key of [
    { id: "*B" },
    { raid_role: 1 },
    { slot: "pcie2" },
    { raid_master: "other" },
    { backup_verified: false },
    { raid_member_failed: false },
  ]) {
    expect(await flag({ ...confirmed, ...key })).toMatch(/^Error/);
  }
  expect(execute.mock.calls.every(([cmd]) => !cmd.includes("/disk set"))).toBe(true);
});

test("a RAID change checks redundancy in the write and verifies the flag by ID even after a spare takes over", async () => {
  execute.mockResolvedValueOnce(raidUUID).mockResolvedValueOnce("sent").mockResolvedValueOnce("1");
  expect(await flag(confirmed)).toContain("failure flag set");
  const write = execute.mock.calls[1][0];
  expect(write).toContain(`raid-uuid=${raidUUID}`);
  expect(write).toContain("raid-master=array and .id=*A and slot=pcie1");
  expect(write).toContain("raid-member-failed=yes]]=0");
  expect(write).toContain("/disk set numbers=*A raid-member-failed=yes");
  expect(execute.mock.calls[2][0]).toContain(
    "raid-master=array and .id=*A and slot=pcie1 and raid-member-failed=yes",
  );
  expect(execute.mock.calls[2][0]).not.toContain("raid-role");
});

test.each([0, "spare"])(
  "clearing a RAID flag checks role %s and rejects an unverified result",
  async (raid_role) => {
    execute
      .mockResolvedValueOnce(raidUUID)
      .mockResolvedValueOnce("sent")
      .mockResolvedValueOnce("0");
    expect(
      await flag({
        raid_role,
        raid_member_failed: false,
        confirm_target: `clear array ${raidUUID} *A pcie1 ${raid_role}`,
        backup_verified: true,
      }),
    ).toContain("unconfirmed");
    expect(execute.mock.calls[0][0].includes("degraded by 1, clean")).toBe(raid_role === 0);
    expect(execute.mock.calls[1][0]).toContain(`raid-member-failed=yes and raid-role=${raid_role}`);
    expect(execute.mock.calls[1][0]).toContain("/disk set numbers=*A raid-member-failed=no");
  },
);

test("unexpected RAID state and transport failures fail closed", async () => {
  execute.mockResolvedValueOnce("failure: no such item");
  expect(await flag(confirmed)).toMatch(/^Error/);
  expect(execute).toHaveBeenCalledTimes(1);
  execute.mockResolvedValueOnce(raidUUID).mockResolvedValueOnce("changed");
  expect(await flag(confirmed)).toContain("state changed");
  execute.mockResolvedValueOnce(raidUUID).mockRejectedValueOnce(new Error("lost"));
  expect(await flag(confirmed)).toContain("unconfirmed");
  expect(execute).toHaveBeenCalledTimes(5);
});

test("disk listing distinguishes unsupported menu, empty inventory and filtered detail", async () => {
  execute.mockResolvedValueOnce("bad command name disk");
  expect(await call("list_disks", {})).toContain("not available");
  expect(await call("list_disks", {})).toContain("No disks found");
  execute.mockResolvedValueOnce("slot=usb1 free=2G");
  expect(await call("list_disks", { detail: true, slot_filter: "usb" })).toContain("slot=usb1");
  expect(execute.mock.calls.at(-1)?.[0]).toContain("/disk print detail where");
  await call("list_disks", { show_ids: true, type_filter: "tmpfs" });
  expect(execute.mock.calls.at(-1)?.[0]).toContain("/disk print show-ids where");
});

test("format is blocked without explicit confirmation and redacts returned secrets", async () => {
  expect(await call("format_disk", { slot: "usb1", confirm: false })).toContain("not confirmed");
  expect(execute).not.toHaveBeenCalled();
  execute
    .mockResolvedValueOnce("code")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("format started");
  expect(await call("format_disk", { slot: "usb1", confirm: true, file_system: "ext4" })).toContain(
    "Formatting disk",
  );
  expect(execute.mock.calls[2][0]).toBe(
    "/disk format numbers=[find where .id=*F and slot=usb1] file-system=ext4",
  );
  execute
    .mockResolvedValueOnce("code")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("failure: cannot format");
  expect(await call("format_disk", { slot: "usb1", confirm: true })).toMatchObject({
    isError: true,
  });
  expect(execute).toHaveBeenCalledTimes(6);
});

test("property and share updates skip no-ops and verify successful writes", async () => {
  expect(await call("set_disk", { slot: "usb1" })).toBe("No updates specified.");
  expect(await call("share_disk", { slot: "usb1" })).toBe("No sharing settings specified.");
  expect(execute).not.toHaveBeenCalled();
  execute
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("slot=usb1 label=backup");
  expect(await call("set_disk", { slot: "usb1", label: "backup" })).toContain("updated");
  expect(execute.mock.calls[1][0]).toContain("label=backup");
  execute.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await call("share_disk", { slot: "usb1", smb_sharing: true })).toContain("updated");
  expect(execute.mock.calls[4][0]).toBe("/disk set numbers=*F smb-sharing=yes");
  expect(execute.mock.calls[5][0]).toBe(
    "/disk print count-only where .id=*F and slot=usb1 and smb-sharing=yes",
  );
});

test("eject refuses ambiguous slots and explicitly binds numbers to the requested slot", async () => {
  for (const count of ["2", "failure: inaccessible", ""]) {
    execute.mockResolvedValueOnce(count);
    expect(await call("eject_disk", { slot: "usb1" })).toMatch(/^Error:/);
  }
  expect(execute).toHaveBeenCalledTimes(3);
  execute.mockResolvedValueOnce("1").mockResolvedValueOnce("failure: busy");
  expect(await call("eject_disk", { slot: "usb 1" })).toContain("Failed to eject");
  expect(execute.mock.calls.at(-1)?.[0]).toBe(
    '/disk eject numbers=[find where slot="usb 1" and type=hardware and empty=no]',
  );
});

test("eject and remove verify a slot exists before changing disk state", async () => {
  execute.mockResolvedValueOnce("0");
  expect(await call("eject_disk", { slot: "missing" })).toContain("not found");
  execute.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await call("eject_disk", { slot: "usb1" })).toContain("Ejection unconfirmed");
  execute.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await call("eject_disk", { slot: "usb1" })).toContain("safe to remove");
  expect(execute.mock.calls.at(-1)?.[0]).toBe(
    "/disk print count-only where slot=usb1 and type=hardware and empty=yes and mounted=no",
  );
  execute.mockResolvedValueOnce("0");
  expect(await call("remove_disk", { slot: "missing" })).toContain("not found");
  execute.mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await call("remove_disk", { slot: "usb1" })).toContain("removed");
});

test("probes only, then formats once with the supported spelling", async () => {
  const args = { slot: "usb1", confirm: true };
  execute.mockResolvedValueOnce("bad command name disk");
  expect(await call("format_disk", args)).toContain("not available");
  execute
    .mockResolvedValueOnce("bad command name format")
    .mockResolvedValueOnce("code")
    .mockResolvedValueOnce("*F");
  await call("format_disk", args);
  expect(execute.mock.calls[4][0]).toBe("/disk format-drive *F");
  execute.mockResolvedValueOnce("syntax error");
  expect(await call("format_disk", args)).toMatchObject({ isError: true });
  expect(execute).toHaveBeenCalledTimes(6);
});
test("mount changes require one slot and a matching independent read", async () => {
  const args = { slot: "usb1-part1", mount_filesystem: false };
  execute.mockResolvedValueOnce("2");
  expect(await call("set_disk", args)).toMatchObject({ isError: true });
  for (const state of ["yes", "false"]) {
    execute
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("slot=usb1-part1")
      .mockResolvedValueOnce(state);
    const result = await call("set_disk", args);
    if (state === "yes") expect(result).toMatchObject({ isError: true });
    else expect(result).toContain("updated");
  }
  expect(execute.mock.calls[2][0]).toContain("mount-filesystem=no");
  expect(execute.mock.calls.map(([cmd]) => cmd)).not.toContainEqual(
    expect.stringContaining("/disk format"),
  );
});

test("typed storage options and CLI properties share one validated command", async () => {
  await call("add_disk", {
    type: "raid",
    slot: "pool",
    raid_type: "raid1",
    raid_device_count: 2,
    properties: { "mount-read-only": "no", "raid-chunk-size": "256K" },
  });
  const add = execute.mock.calls[0][0];
  for (const part of [
    "type=raid",
    "slot=pool",
    "raid-type=1",
    "raid-device-count=2",
    "mount-read-only=no",
    "raid-chunk-size=256K",
  ])
    expect(add).toContain(part);
  expect(execute).toHaveBeenCalledTimes(1);
});
test("unsupported, duplicate and invalid disk properties never cause a partial write", async () => {
  for (const properties of [
    { "odd-field": "x" },
    { "file-path": "other" },
    { "file-offset": "-3" },
    { "mount-filesystem": "sometimes" },
    { "sshfs-port": "65536" },
    { type: "raid" },
    { "smb-sharing": "yes" },
  ]) {
    expect(await call("add_disk", { type: "file", file_path: "test", properties })).toContain(
      "Error:",
    );
  }
  expect(execute).not.toHaveBeenCalled();
});
test("RAID role zero and false mount flags are retained on update", async () => {
  execute
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("slot=usb1 smb-password=hidden");
  const result = await call("set_disk", {
    slot: "usb1",
    raid_role: 0,
    raid_master: "pool",
    mount_read_only: false,
  });
  expect(result).not.toContain("hidden");
  for (const part of ["raid-role=0", "raid-master=pool", "mount-read-only=no"])
    expect(execute.mock.calls[1][0]).toContain(part);
});
test("ambiguous disk selection cancels both edits and exports", async () => {
  for (const name of ["set_disk", "share_disk"]) {
    execute.mockResolvedValueOnce("2");
    expect(await call(name, { slot: "pool", iscsi_export: true, comment: "test" })).toBeTruthy();
  }
  expect(execute.mock.calls.map(([cmd]) => cmd)).toEqual([
    '/disk print count-only where slot="pool"',
    ":put [/disk find where slot=pool]",
  ]);
});
test("share settings never use remote client field names", async () => {
  execute.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await call("share_disk", {
      slot: "pool",
      nvme_tcp_export: false,
      nvme_tcp_server_port: 4420,
      smb_server_encryption: true,
    }),
  ).toContain("unconfirmed");
  expect(execute.mock.calls[2][0]).toContain("nvme-tcp-server-port=4420");
  const set = execute.mock.calls[1][0];
  expect(set).toContain("nvme-tcp-export=no");
  expect(set).toContain("nvme-tcp-server-port=4420");
  expect(set).toContain("smb-server-encryption=yes");
  expect(set).not.toContain(" nvme-tcp-port=");
});
test("disk sharing checks public options without reading back credentials", async () => {
  const args = {
    slot: "pool",
    nvme_tcp_server_password: "fixture",
    smb_server_password: "fixture",
    media_interface: "ether2",
  };
  execute.mockResolvedValueOnce("*7").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await call("share_disk", args)).toContain("Credentials were not read back");
  expect(execute.mock.calls[1][0]).toContain("nvme-tcp-server-password=fixture");
  expect(execute.mock.calls[2][0]).toBe(
    "/disk print count-only where .id=*7 and slot=pool and media-interface=ether2",
  );
  execute.mockResolvedValueOnce("*7").mockRejectedValueOnce(new Error("fixture"));
  const failure = await call("share_disk", args);
  expect(failure).not.toContain("fixture");
  expect(failure).toContain("interrupted");
  execute.mockClear().mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await call("set_disk", { slot: "pool", smb_password: "fixture" })).toContain(
    "Credentials were not read back",
  );
  expect(execute).toHaveBeenCalledTimes(2);
});

test("disk renames check slot collisions and verify the original ID", async () => {
  const input = { slot: "old", new_slot: "new" };
  expect(await call("set_disk", { ...input, disabled: true })).toContain("separately");
  expect(execute).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce("*1;*2");
  expect(await call("set_disk", input)).toContain("exactly one");
  execute.mockResolvedValueOnce("*1").mockResolvedValueOnce("1");
  expect(await call("set_disk", input)).toContain("Duplicate");
  for (const count of ["0", "1"]) {
    execute
      .mockClear()
      .mockResolvedValueOnce("*1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(count);
    expect(await call("set_disk", input)).toContain(
      count === "1" ? "Slot verified" : "unconfirmed",
    );
    expect(execute.mock.calls[0][0]).toContain(
      "slot=old and mounted=no and raid-master=none and swap=no",
    );
    expect(execute.mock.calls[2][0]).toBe("/disk set numbers=*1 slot=new");
    expect(execute.mock.calls[3][0]).toBe("/disk print count-only where .id=*1 and slot=new");
  }
});

test("format uses a single supported verb and never falls back after a write", async () => {
  execute
    .mockResolvedValueOnce("code")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("failure: unsupported file system");
  expect(
    await call("format_disk", {
      slot: "usb1",
      confirm: true,
      file_system: "btrfs",
      mbr_partition_table: false,
    }),
  ).toMatchObject({ isError: true });
  expect(execute.mock.calls[2][0]).toBe(
    "/disk format numbers=[find where .id=*F and slot=usb1] file-system=btrfs mbr-partition-table=no",
  );
  expect(execute).toHaveBeenCalledTimes(3);
});
test("discard refuses filesystem options and a non-unique target", async () => {
  const input = { slot: "usb1", confirm: true, file_system: "discard" };
  expect(await call("format_disk", { ...input, label: "volume" })).toContain("Error:");
  expect(execute).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce("code").mockResolvedValueOnce("*1;*2");
  expect(await call("format_disk", input)).toContain("Error:");
  expect(execute).toHaveBeenCalledTimes(2);
});
test("disk output redacts server and client credentials and encryption material", async () => {
  for (const name of ["get_disk", "list_disks"]) {
    execute.mockResolvedValueOnce(
      'slot=usb1 encryption-key="first secret" sshfs-password=second nvme-tcp-password=third smb-server-password=fourth self-encryption-password=fifth\n self-encryption-password: sixth\n encryption-key: seventh',
    );
    expect(await call(name, { slot: "usb1" })).not.toMatch(
      /first|second|third|fourth|fifth|sixth|seventh/,
    );
  }
});
test("protected disk writes never surface raw transport or device responses", async () => {
  const input = { type: "crypted", crypted_backend: "usb1", encryption_key: "hidden value" };
  execute
    .mockResolvedValueOnce("failure: invalid hidden value")
    .mockRejectedValueOnce(new Error("command included hidden value"))
    .mockResolvedValueOnce("hidden value");
  for (const outcome of ["rejected", "interrupted", "added"]) {
    const result = await call("add_disk", input);
    expect(result).toContain(outcome);
    expect(result).not.toContain("hidden");
  }
  expect(execute).toHaveBeenCalledTimes(3);
  expect(execute.mock.calls[0][0]).toContain('encryption-key="hidden value"');
});

test("disk copies require an isolated memory disk and a new disabled slot", async () => {
  const input = { type: "tmpfs", slot: "scratch", copy_from: "*B", disabled: true };
  for (const change of [
    { type: "file" },
    { slot: undefined },
    { disabled: false },
    { copy_from: "*1; bad" },
  ])
    expect(await call("add_disk", { ...input, ...change })).toContain("Error:");
  expect(execute).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce("0");
  expect(await call("add_disk", input)).toContain("unshared");
  expect(execute.mock.calls[0][0]).toContain(
    ".id=*B and type=tmpfs and raid-master=none and swap=no",
  );
  expect(execute).toHaveBeenCalledTimes(1);
  execute.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await call("add_disk", input)).toContain("verified");
  expect(execute.mock.calls[2][0]).toContain("copy-from=*B type=tmpfs slot=scratch disabled=yes");
  expect(execute.mock.calls[0][0]).toContain("and !self-encryption-enabled");
  expect(execute.mock.calls[2][0]).toContain(":if ([:len [/disk find where .id=*B");
  expect(execute.mock.calls[2][0]).toContain("and !self-encryption-enabled]] = 1)");
  expect(execute.mock.calls[3][0]).toContain("and !self-encryption-enabled");
  execute.mockResolvedValueOnce("1").mockResolvedValueOnce("changed");
  expect(await call("add_disk", input)).toContain("source changed");
  expect(execute).toHaveBeenCalledTimes(6);
  expect(execute.mock.calls[3][0]).toContain(
    ".id=*F and type=tmpfs and slot=scratch and disabled=yes",
  );
});

test("disk creation checks public export settings and never queries passwords", async () => {
  execute.mockResolvedValueOnce("*A").mockResolvedValueOnce("0");
  const input = {
    type: "tmpfs",
    disabled: true,
    smb_sharing: true,
    smb_server_user: "lab",
    smb_server_password: "sensitive",
    smb_server_encryption: true,
    media_sharing: false,
    media_interface: "none",
    nfs_sharing: false,
    iscsi_export: false,
    iscsi_server_iqn: "test",
    iscsi_server_port: 3421,
    nvme_tcp_export: false,
    nvme_tcp_server_password: "private",
    nvme_tcp_server_port: 4450,
    nvme_tcp_server_nqn: "lab",
    nvme_tcp_server_allow_host_name: "host",
  };
  const result = await call("add_disk", input);
  expect(result).toContain("UNVERIFIED");
  expect(result).not.toMatch(/sensitive|private/);
  const [[add], [check]] = execute.mock.calls;
  for (const [key, value] of Object.entries(input)) {
    const field = `${key.replaceAll("_", "-")}=${typeof value === "boolean" ? (value ? "yes" : "no") : value}`;
    expect(add).toContain(field);
    if (!key.endsWith("password")) expect(check).toContain(field);
  }
  expect(check).not.toMatch(/password|sensitive|private/);
  execute.mockResolvedValueOnce("failure: sensitive private");
  expect(await call("add_disk", input)).not.toMatch(/sensitive|private/);
});

test("virtual disk options fail before unrelated settings or secrets reach RouterOS", async () => {
  for (const name of ["add_disk", "set_disk"]) {
    const schema = z.object(diskTools.find((t) => t.name === name)!.inputSchema!);
    const input = { slot: "mem", type: "tmpfs", comment: "keep" };
    expect(() => schema.parse({ ...input, self_encryption_password: "fixture" })).toThrow(
      "enable_disk_self_encryption",
    );
    for (const value of [
      "0.1B",
      "1.0000001M",
      "9223372036854775808",
      Number.MAX_SAFE_INTEGER + 1,
      "2iB",
      "1K; bad",
      "1".repeat(80),
    ])
      expect(schema.safeParse({ ...input, tmpfs_max_size: value }).success).toBe(false);
    expect(await call(name, { ...input, ramdisk_size: "4M" })).toMatch(/^Error:/);
    expect(await call(name, { ...input, ramdisk_size: "4M", tmpfs_max_size: "1MiB" })).toMatch(
      /^Error:/,
    );
  }
  expect(
    await call("add_disk", {
      type: "tmpfs",
      properties: { "self-encryption-password": "fixture" },
    }),
  ).toMatch(/^Error:/);
  expect(execute).not.toHaveBeenCalled();
});
test.each([
  ["1.25MB", "1250000", "1250000", true],
  ["1.25MiB", "1310720", "1310720", true],
  ["4Mi", "4194304", "4194304", true],
  ["4M", "4000000", "4063232", false],
  ["0", "0", "0", true],
  ["1.5k", "1500", "", false],
])("check exact tmpfs limit %s after creation", async (value, sent, read, ok) => {
  execute.mockResolvedValueOnce("*F").mockResolvedValueOnce("1").mockResolvedValueOnce(read);
  const output = await call("add_disk", {
    type: "tmpfs",
    slot: "mem",
    properties: { "tmpfs-max-size": value },
  });
  expect(execute.mock.calls[0][0]).toContain(`tmpfs-max-size=${sent}`);
  expect(execute.mock.calls[2][0]).toBe(":put [/disk get *F tmpfs-max-size]");
  expect(output).toContain(ok ? `verified: ${sent} bytes` : "size unverified");
  expect(execute).toHaveBeenCalledTimes(3);
});
test.each(["4014080", "4063232", "4000000", "4128768", "0", "failure: missing"])(
  "ramdisk read-back %s after a 4M request",
  async (read) => {
    execute
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("ram")
      .mockResolvedValueOnce(read);
    const output = await call("set_disk", { slot: "ram", ramdisk_size: "4M" });
    expect(execute.mock.calls[1][0]).toBe(
      '/disk set [find slot="ram" and type=ramdisk] ramdisk-size=4000000',
    );
    expect(execute.mock.calls[3][0]).toContain(
      '[find where slot="ram" and type=ramdisk] ramdisk-size',
    );
    expect(output).toContain(
      ["4014080", "4063232", "4000000"].includes(read)
        ? `verified: ${read} bytes (requested 4000000)`
        : "size unverified",
    );
    expect(execute).toHaveBeenCalledTimes(4);
  },
);
test("file sizes and offsets retain exact integer bytes and RouterOS sentinels", async () => {
  await call("add_disk", { type: "file", file_size: "auto", file_offset: "9007199254740993" });
  expect(execute.mock.calls[0][0]).toContain("file-size=auto file-offset=9007199254740993");
  await call("add_disk", { type: "partition", partition_size: "1.5GiB", partition_offset: "auto" });
  expect(execute.mock.calls[1][0]).toContain("partition-offset=auto partition-size=1610612736");
});
