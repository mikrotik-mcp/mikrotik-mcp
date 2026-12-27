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

test("storage copy is restricted to two preallocated files with no matching slot", async () => {
  const input = {
    request: { action: "copy", source: "a.scratch", destination: "b.scratch", bytes: 512 },
    confirm_target: "copy a.scratch b.scratch 512",
  };
  await expect(
    run("check_router_storage", { ...input, request: { ...input.request, destination: "usb1" } }),
  ).rejects.toThrow();
  for (const n of ["1", "1", "1", "0", "1", "0", "1", "0", "1", "0"])
    command.mockResolvedValueOnce(n);
  expect(await run("check_router_storage", input)).toMatch(/^Error/);
  expect(transfer).not.toHaveBeenCalled();
  vi.spyOn(runtime, "resolveDeviceName").mockReturnValue("test");
  const source = Buffer.alloc(512, 7),
    dest = Buffer.alloc(520, 8);
  const channel = {
    createReadStream: (file: string, { end }: { end: number }) =>
      Readable.from([(file === "a.scratch" ? source : dest).subarray(0, end + 1)]),
    createWriteStream: (file: string, options: object) => {
      expect(file).toBe("b.scratch");
      expect(options).toEqual({ flags: "r+", start: 0 });
      return new Writable({
        write(chunk: Buffer, enc, done) {
          chunk.copy(dest);
          done();
        },
      });
    },
  };
  transfer.mockImplementationOnce((device, mode, work) => work(channel));
  expect(await run("check_router_storage", input)).toContain("verified");
  expect(dest.subarray(0, 512)).toEqual(source);
  expect(dest[512]).toBe(8);
  transfer.mockImplementationOnce((device, mode, work) =>
    work({ ...channel, createReadStream: () => Readable.from([]) }),
  );
  expect(await run("check_router_storage", input)).toMatch(/^Error/);
});
test("NVMe health returns only the response count", async () => {
  const input = {
    request: { action: "nvme", address: "192.0.2.1", host_nqn: "nqn.2025-01.example:lab" },
    confirm_target: "nvme 192.0.2.1",
  };
  command.mockResolvedValueOnce("2").mockResolvedValueOnce("nqn.private");
  expect(await run("check_router_storage", input)).toContain("responses");
  expect(await run("check_router_storage", input)).toMatch(/^Error/);
});
