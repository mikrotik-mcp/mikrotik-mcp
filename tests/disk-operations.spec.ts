import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { Readable, Writable } from "node:stream";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import * as runtime from "../src/core/runtime";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
const transfer = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({
  executeMikrotikCommand: command,
  withDeviceSftp: transfer,
}));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
afterEach(() => vi.restoreAllMocks());
beforeEach(() => {
  command.mockReset();
  transfer.mockReset();
});

const idle = {
  ".id": "*A",
  "total-devs": 2,
  "dev-ids": [1, 2],
  devs: ["usb2", "usb3"],
  "missing-devs": false,
};
const idleRows = JSON.stringify([idle]);

test.each([
  ["add-device", { new_slot: "usb1" }, "usb1", "device=usb1"],
  ["remove-device", { member_id: 2 }, "2", "device-id=2"],
  [
    "replace-device",
    { member_id: 2, new_slot: "usb1" },
    "2 usb1",
    "device-to-add=usb1 device-to-remove-id=2",
  ],
  ["balance-start", { data_usage: 25 }, "25", "data-usage=25"],
] as const)(
  "Btrfs %s requires a verified backup and idle filesystem",
  async (action, options, confirmation, expected) => {
    const input = { action, id: "*A", ...options, confirm_target: `${action} *A ${confirmation}` };
    expect(await run("manage_btrfs_filesystem", input)).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("[]").mockResolvedValueOnce(idleRows);
    if ("new_slot" in options) command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
    command.mockResolvedValueOnce("");
    expect(await run("manage_btrfs_filesystem", { ...input, backup_verified: true })).toMatch(
      /^Error/,
    );
    expect(await run("manage_btrfs_filesystem", { ...input, backup_verified: true })).toContain(
      "accepted",
    );
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `/disk btrfs filesystem ${action} numbers=*A ${expected}`,
    );
  },
);

test.each([
  ["remove-device", { member_slot: "usb2" }, "device=usb2"],
  [
    "replace-device",
    { member_slot: "usb2", new_slot: "usb1" },
    "device-to-add=usb1 device-to-remove=usb2",
  ],
  [
    "balance-start",
    {
      data_usage: "0-5",
      metadata_usage: 0,
      system_usage: 1,
      data_profile: "single",
      metadata_profile: "dup",
      system_profile: "dup",
    },
    "data-usage=0-5 metadata-usage=0 system-usage=1 data-profile=single metadata-profile=dup system-profile=dup",
  ],
] as const)("Btrfs %s confirms every named option", async (action, options, fields) => {
  const input = { id: "*A", action, ...options };
  const cmd = `/disk btrfs filesystem ${action} numbers=*A ${fields}`;
  for (let i = 0; i < 2; i++) {
    command.mockResolvedValueOnce(idleRows);
    if (action === "replace-device") command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  }
  expect(await run("manage_btrfs_filesystem", input)).toContain(cmd);
  expect(command.mock.calls[0]?.[0]).toContain("!balancing and !replacing and !scrubbing");
  if (action === "replace-device") expect(command.mock.calls[1]?.[0]).toContain('fs="-"');
  command.mockResolvedValueOnce("");
  expect(
    await run("manage_btrfs_filesystem", { ...input, backup_verified: true, confirm_target: cmd }),
  ).toContain("accepted");
  expect(command.mock.calls.at(-1)?.[0]).toBe(cmd);
});

test("Btrfs compares hexadecimal IDs case-insensitively without accepting a different filesystem", async () => {
  const input = { id: "*a", action: "balance-start", data_usage: 25 };
  command.mockResolvedValueOnce(idleRows).mockResolvedValueOnce(idleRows);
  expect(await run("manage_btrfs_filesystem", input)).toContain("balance-start *a 25");
  expect(await run("manage_btrfs_filesystem", { ...input, id: "*b" })).toMatch(/^Error/);
});

test("Btrfs checks the selectors and the member list before writing", async () => {
  const name = "manage_btrfs_filesystem";
  const input = { id: "*A", action: "remove-device", member_id: 2 };
  for (const extra of [{ member_slot: "usb2" }, { data_usage: 0 }, { system_profile: "dup" }])
    expect(await run(name, { ...input, ...extra })).toMatch(/^Error/);
  const balance = { id: "*A", action: "balance-start" };
  for (const data_usage of [-1, 101, "5-0", "0..5", "1-101"])
    await expect(run(name, { ...balance, data_usage })).rejects.toThrow();
  expect(
    await run(name, {
      ...balance,
      data_usage: 5,
      metadata_profile: "dup",
      backup_verified: true,
      confirm_target: "balance-start *A 5",
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const degraded = JSON.stringify([{ ...idle, "missing-devs": true, devs: ["usb2"] }]);
  command
    .mockResolvedValueOnce(idleRows)
    .mockResolvedValueOnce(degraded)
    .mockResolvedValueOnce(degraded)
    .mockResolvedValueOnce(idleRows)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1");
  expect(await run(name, { ...input, member_id: 4 })).toMatch(/^Error/);
  expect(await run(name, { ...balance, data_usage: 0 })).toMatch(/^Error/);
  expect(await run(name, input)).toContain("Preview");
  expect(await run(name, { id: "*A", action: "add-device", new_slot: "usb1" })).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(6);
});

test.each([
  [0, 0],
  [1, 3],
])(
  "scratch copy from %i to %i checks capacity and preserves surrounding bytes",
  async (src, dst) => {
    const input = {
      request: {
        action: "copy",
        source: "a.scratch",
        destination: "b.scratch",
        bytes: 512,
        ...(src ? { src_offset: src, dst_offset: dst } : {}),
      },
      confirm_target: `copy a.scratch b.scratch 512${src ? ` ${src} ${dst}` : ""}`,
    };
    await expect(
      run("check_router_storage", { ...input, request: { ...input.request, destination: "usb1" } }),
    ).rejects.toThrow();
    for (const n of ["1", "1", "1", "0", "1", "0", "1", "0", "1", "0"])
      command.mockResolvedValueOnce(n);
    expect(await run("check_router_storage", input)).toMatch(/^Error/);
    expect(transfer).not.toHaveBeenCalled();
    vi.spyOn(runtime, "resolveDeviceName").mockReturnValue("test");
    const source = Buffer.alloc(512 + src, 7).fill(1, 0, src),
      dest = Buffer.alloc(520, 8);
    const channel = {
      createReadStream: (file: string, { start, end }: { start: number; end: number }) =>
        Readable.from([(file === "a.scratch" ? source : dest).subarray(start, end + 1)]),
      createWriteStream: (file: string, options: object) => {
        expect(file).toBe("b.scratch");
        expect(options).toEqual({ flags: "r+", start: dst });
        return new Writable({
          write(chunk: Buffer, enc, done) {
            chunk.copy(dest, dst);
            done();
          },
        });
      },
    };
    transfer.mockImplementationOnce((device, mode, work) => work(channel));
    expect(await run("check_router_storage", input)).toContain("verified");
    expect(command.mock.calls[2]?.[0]).toContain(`size>=${512 + src}`);
    expect(command.mock.calls[4]?.[0]).toContain(`size>=${512 + dst}`);
    expect(dest.subarray(dst, dst + 512)).toEqual(source.subarray(src));
    expect(dest.subarray(0, dst)).toEqual(Buffer.alloc(dst, 8));
    expect(dest[512 + dst]).toBe(8);
    transfer.mockImplementationOnce((device, mode, work) =>
      work({ ...channel, createReadStream: () => Readable.from([]) }),
    );
    expect(await run("check_router_storage", input)).toMatch(/^Error/);
  },
);
test("native disk copy binds both offsets and requires a spare destination and full completion", async () => {
  const name = "check_router_storage";
  const request = {
    action: "copy-disk",
    source: "pcie2",
    destination: "pcie3",
    src_offset: 512,
    dst_offset: 1024,
    bytes: 4096,
    backup_verified: true,
  };
  const input = { request, confirm_target: "copy-disk pcie2 pcie3 4096 512 1024" };
  await expect(
    run(name, { ...input, request: { ...request, backup_verified: false } }),
  ).rejects.toThrow();
  expect(await run(name, { ...input, request: { ...request, dst_offset: 0 } })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const status of ["0", "2048 / 4096 (50%)", "4096 / 4096 (100%)"]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce(status === "0" ? "0" : "1");
    if (status !== "0")
      command.mockResolvedValueOnce("0").mockResolvedValueOnce(JSON.stringify({ status }));
    expect(await run(name, input)).toMatch(
      status.startsWith("4096") ? /4096 bytes copied/ : /^Error/,
    );
  }
  expect(command.mock.calls[0]?.[0]).toContain("size>=4608");
  expect(command.mock.calls[2]?.[0]).toContain('(fs="-" or !fs) and size>=5120');
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "/disk copy src=pcie2 dst=pcie3 src-offset=512 dst-offset=1024 size=4096 as-value",
  );
  expect(transfer).not.toHaveBeenCalled();
});
test("NVMe health returns only the response count", async () => {
  const input = {
    request: { action: "nvme", address: "192.0.2.1", host_nqn: "nqn.2025-01.example:lab" },
    confirm_target: "nvme 192.0.2.1",
  };
  command.mockResolvedValueOnce("2").mockResolvedValueOnce("nqn.private");
  expect(await run("check_router_storage", input)).toContain("responses");
  expect(command.mock.calls[0]?.[0]).toContain("port=4420");
  const request = { ...input.request, port: 8009 };
  expect(await run("check_router_storage", { ...input, request })).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValue("0");
  expect(await run("check_router_storage", input)).toMatch(/^Error/);
  expect(
    await run("check_router_storage", { request, confirm_target: "nvme 192.0.2.1 8009" }),
  ).toContain("responses");
  expect(command.mock.calls.at(-1)?.[0]).toContain("port=8009");
});

test("native copy never limits the write without explicit consent and reports partial bytes", async () => {
  const invoke = (options: Record<string, unknown>) =>
    run("check_router_storage", {
      request: {
        action: "copy-disk",
        source: "sata1",
        destination: "sata2",
        backup_verified: true,
        bytes: 4096,
        as_value: true,
        ...options,
      },
      confirm_target: "copy-disk sata1 sata2 4096 0 0",
    });
  for (const options of [
    { once: true },
    { duration: "200ms" },
    { interval: "20ms" },
    { once: true, allow_partial: true, duration: "200ms" },
  ])
    expect(await invoke(options)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const status of [
    "512 / 4096 (12%)",
    "2048 / 2048 (100%)",
    "4096 / 4096 (100%)",
    "token=private",
  ]) {
    command.mockReset();
    for (const answer of ["1", "0", "1", "0", JSON.stringify({ status, token: "private" })])
      command.mockResolvedValueOnce(answer);
    const out = await invoke({
      allow_partial: true,
      duration: "1s",
      interval: "250ms",
      freeze_frame_interval: "50ms",
      without_paging: true,
    });
    if (status.startsWith("4096")) expect(out).toBe(JSON.stringify({ status }));
    else expect(out).toMatch(/^Error/);
    expect(out).not.toContain("private");
    expect(command.mock.calls[0]?.[0]).toContain("!swap and !swap-enabled");
    expect(command.mock.calls[4]?.[0]).toContain(
      "size=4096 duration=1000ms interval=250ms freeze-frame-interval=50ms without-paging as-value",
    );
    expect(command).toHaveBeenCalledTimes(5);
  }
});

test("disk progress redirection alone needs partial consent and checks only new bytes", async () => {
  const target = "copy-disk sata1 sata2 4096 0 0";
  const submit = (options = {}, confirm_target = `${target} copy.txt append`) =>
    run("check_router_storage", {
      request: {
        action: "copy-disk",
        source: "sata1",
        destination: "sata2",
        backup_verified: true,
        bytes: 4096,
        progress_file: "copy.txt",
        append: true,
        as_value: true,
        ...options,
      },
      confirm_target,
    });
  expect(await submit()).toContain("allow_partial");
  expect(await submit({ allow_partial: true }, target)).toMatch(/^Error/);
  expect(await submit({ progress_file: undefined, allow_partial: true }, target)).toMatch(/^Error/);
  await expect(submit({ progress_file: "../disk.txt" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const [receipt, line] of [
    ["guard", ""],
    ["saved:98", "status: 2048 / 4096 (50%)"],
    ["saved:98", "status: 4096 / 4096 (100%)"],
  ] as const) {
    command.mockReset();
    for (const answer of ["1", "0", "1", "0", receipt, line]) command.mockResolvedValueOnce(answer);
    const result = await submit({ allow_partial: true });
    expect(command.mock.calls[4]?.[0]).toContain("size=4096 file=copy.txt append");
    expect(command.mock.calls.filter(([c]) => c.includes("/disk copy"))).toHaveLength(1);
    if (receipt === "guard") {
      expect(result).toContain("No copy started");
      expect(command).toHaveBeenCalledTimes(5);
    } else {
      expect(command.mock.calls[5]?.[0]).toContain(":local start 98;");
      expect(result).toMatch(line.includes("100%") ? /^\{"status":/ : /^Error: Incomplete/);
    }
  }
});

test("whole disk copy uses the remaining size and pins the confirmed range", async () => {
  const input = {
    request: {
      action: "copy-disk",
      source: "pcie1",
      destination: "pcie2",
      backup_verified: true,
      src_offset: 512,
      dst_offset: 1024,
    },
    confirm_target: "copy-disk pcie1 pcie2 4096 512 1024",
  };
  for (const size of ["512", "1048576", "1e4", "9007199254740993", ""]) {
    command.mockReset().mockResolvedValueOnce(size);
    expect(await run("check_router_storage", input)).toMatch(/^Error/);
    expect(command).toHaveBeenCalledOnce();
  }
  command.mockReset();
  for (const answer of ["4608", "1", "0", "1", "0", '{"status":"4096 / 4096 (100%)"}'])
    command.mockResolvedValueOnce(answer);
  expect(await run("check_router_storage", input)).toContain("4096 bytes copied");
  expect(command.mock.calls[0]?.[0]).toBe(":put [/disk get [/disk find where slot=pcie1] size]");
  expect(command.mock.calls[5]?.[0]).toContain("src-offset=512 dst-offset=1024 size=4096 as-value");
  expect(transfer).not.toHaveBeenCalled();
});

test("format requires one exact slot and confirms the filesystem on the new partition", async () => {
  const input = {
    slot: "usb 1",
    file_system: "ext4",
    label: "archive",
    mbr_partition_table: true,
    confirm: true,
    as_value: true,
    freeze_frame_interval: "100ms",
    without_paging: true,
  };
  for (const id of ["", "0", "*1;*2"]) {
    command.mockReset().mockResolvedValueOnce("code").mockResolvedValueOnce(id);
    expect(await run("format_disk", input)).toMatch(/^Error/);
    expect(command.mock.calls[1]?.[0]).toBe(':put [/disk find where slot="usb 1"]');
    expect(command).toHaveBeenCalledTimes(2);
  }
  const rows = [
    { output: "Creating journal: done", passphrase: "hidden" },
    { output: "usb 1-part1: format done" },
  ];
  for (const count of ["0", "2", "1"]) {
    command
      .mockReset()
      .mockResolvedValueOnce("code")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce(JSON.stringify(rows))
      .mockResolvedValueOnce(count);
    const out = await run("format_disk", input);
    if (count === "1") expect(out).toBe(JSON.stringify(rows.map(({ output }) => ({ output }))));
    else expect(out).toMatch(/^Error/);
    expect(command.mock.calls[2]?.[0]).toContain(
      'numbers=[find where .id=*F and slot="usb 1"] file-system=ext4 mbr-partition-table=yes label=archive freeze-frame-interval=100ms without-paging as-value',
    );
    expect(command.mock.calls[3]?.[0]).toContain(
      'parent="usb 1" and !formatting and fs=ext4 and fs-label=archive',
    );
    expect(command).toHaveBeenCalledTimes(4);
  }
});

test("short, rejected and unparseable format outputs never trigger another write", async () => {
  const args = { slot: "usb1", confirm: true, duration: "20ms", as_value: true };
  for (const raw of [
    '[{"output":"progress: 0%"}]',
    '[{"output":"error: busy"},{"output":"format done"}]',
    "[]",
    "failure: busy",
  ]) {
    command
      .mockReset()
      .mockResolvedValueOnce("code")
      .mockResolvedValueOnce("*1")
      .mockResolvedValueOnce(raw);
    expect(await run("format_disk", args)).toMatch(/^Error/);
    expect(command.mock.calls[2]?.[0]).toContain("duration=20ms as-value");
    expect(command).toHaveBeenCalledTimes(3);
  }
  command
    .mockReset()
    .mockResolvedValueOnce("bad command name format")
    .mockResolvedValueOnce("code");
  expect(await run("format_disk", args)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(2);
});

test("older format output can end in accounting information before independent verification", async () => {
  command
    .mockResolvedValueOnce("code")
    .mockResolvedValueOnce("*2")
    .mockResolvedValueOnce(
      '[{"output":"Writing superblocks and filesystem accounting information: done"}]',
    )
    .mockResolvedValueOnce("1");
  expect(
    await run("format_disk", { slot: "sata2", confirm: true, without_paging: true }),
  ).toContain("accounting information: done");
  expect(command.mock.calls[3]?.[0]).toContain(".id=*2 and slot=sata2 and !formatting and fs=ext4");
});

test.each([
  ["fat32", "progress: done", "LABEL457"],
  ["exfat", "File system created successfully.", "Label457"],
])(
  "timed %s format checks the stored label even without a modern final marker",
  async (file_system, output, label) => {
    command
      .mockResolvedValueOnce("code")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce(JSON.stringify([{ output }]))
      .mockResolvedValueOnce("1");
    expect(
      await run("format_disk", {
        slot: "usb1",
        confirm: true,
        duration: "4s",
        file_system,
        label: "Label457",
        as_value: true,
      }),
    ).toBe(JSON.stringify([{ output }]));
    expect(command.mock.calls[3]?.[0]).toContain(`fs-label=${label}`);
  },
);
