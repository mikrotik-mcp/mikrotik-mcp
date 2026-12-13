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
