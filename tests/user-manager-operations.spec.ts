import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test("filters profile limitation links by both exact names", async () => {
  command.mockResolvedValueOnce("profile=basic limitation=cap");
  expect(
    await run("list_user_manager_profile_limitations", {
      profile: "basic",
      limitation: "daily cap",
    }),
  ).toContain("profile=basic");
  expect(command.mock.calls[0]?.[0]).toBe(
    '/user-manager profile-limitation print detail show-ids where profile=basic and limitation="daily cap"',
  );
});
test("reports missing User Manager separately from empty links", async () => {
  command.mockResolvedValueOnce("bad command name user-manager").mockResolvedValueOnce("");
  expect(await run("list_user_manager_profile_limitations")).toContain("not available");
  expect(await run("list_user_manager_profile_limitations")).toContain("No matching");
});

test("links exactly one profile limitation and rejects duplicates", async () => {
  const input = { profile: "weekly plan", limitation: "cap" };
  command.mockResolvedValueOnce("1");
  expect(await run("add_user_manager_profile_limitation", input)).toContain("already linked");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("add_user_manager_profile_limitation", input)).toContain("linked");
  expect(command.mock.calls[2]?.[0]).toBe(
    '/user-manager profile-limitation add profile="weekly plan" limitation=cap',
  );
});

test("User Manager backups check a unique .umb file and default to no overwrite", async () => {
  const input = { name: "lab-backup", confirm: true };
  await expect(
    run("save_user_manager_database", { ...input, name: "../test.umb" }),
  ).rejects.toThrow();
  expect(await run("save_user_manager_database", { ...input, confirm: false })).toMatch(/^Error/);
  command.mockResolvedValueOnce("1");
  expect(await run("save_user_manager_database", input)).toContain("exists");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("save_user_manager_database", input)).toContain("lab-backup.umb");
  expect(command.mock.calls[2]?.[0]).toBe("/user-manager database save name=lab-backup");
  expect(command.mock.calls[3]?.[0]).toBe("/file print count-only where name=lab-backup.umb");
});

test.each([
  [{ action: "report" }, "report", "generate-report columns=uptime,download,upload"],
  [
    { action: "voucher", id: "*A", user: "alice", private_storage: true },
    "voucher *A alice",
    "generate-voucher numbers=*A",
  ],
  [{ action: "batch", prefix: "staff", count: 2 }, "batch staff 2", "disabled=yes"],
] as const)("User Manager %j suppresses raw results", async (request, confirm_target, expected) => {
  expect(await run("prepare_user_manager_output", { request, confirm_target: "other" })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  if (request.action === "voucher") command.mockResolvedValueOnce("1");
  command.mockResolvedValueOnce("private-value");
  const result = await run("prepare_user_manager_output", { request, confirm_target });
  expect(result).toContain("submitted");
  expect(result).not.toContain("private-value");
  expect(command.mock.calls.at(-1)?.[0]).toContain(expected);
});

test("replacing one backup requires its exact filename and cannot verify an old file as new", async () => {
  const input = { name: "lab", confirm: true, overwrite: true, confirm_overwrite: "lab.umb" };
  expect(
    await run("save_user_manager_database", { ...input, confirm_overwrite: "other.umb" }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await run("save_user_manager_database", input)).toMatch(/^Error/);
  expect(await run("save_user_manager_database", input)).toContain("Replacement requested");
  expect(command.mock.calls[2]?.[0]).toBe("/user-manager database save name=lab overwrite=yes");
  expect(command).toHaveBeenCalledTimes(3);
});
