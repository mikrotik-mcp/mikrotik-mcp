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

test("reads only job metadata, quoting both filters", async () => {
  command.mockResolvedValueOnce(".id=*10;script=daily check;owner=admin");
  expect(await run("list_script_jobs", { script: "daily check", owner: "admin" })).toContain("*10");
  expect(command.mock.calls[0]?.[0]).toContain(
    '/system script job print as-value proplist=script,owner,started,policy where script="daily check" and owner=admin',
  );
  expect(command.mock.calls[0]?.[0]).not.toContain("source");
});
test("distinguishes empty job lists from router errors", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("failure: no permission");
  expect(await run("list_script_jobs")).toContain("No running");
  expect(await run("list_script_jobs")).toContain("Error:");
});

test("stops a job by stable ID and verifies it disappeared", async () => {
  await expect(run("stop_script_job", { job_id: "0" })).rejects.toThrow();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("stop_script_job", { job_id: "*F" })).toContain("no longer running");
  expect(command.mock.calls[1]?.[0]).toBe("/system script job remove *F");
});
test("skips a job that has already ended", async () => {
  command.mockResolvedValueOnce("0");
  expect(await run("stop_script_job", { job_id: "*1" })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

test("disable one matching scheduler by name and ID and verify it", async () => {
  const args = { name: "helper", id: "*A" };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("disable_scheduler", args)).toContain("changed");
  expect(command).toHaveBeenCalledOnce();
  expect(await run("disable_scheduler", args)).toContain("verified");
  expect(command.mock.calls[2][0]).toBe(
    "/system scheduler disable [find where .id=*A and name=helper]",
  );
  expect(command.mock.calls[3][0]).toContain("and disabled=yes");
});
