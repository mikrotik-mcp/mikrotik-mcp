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

test("checks one job and expected script in one count, including after it exits", async () => {
  const input = { job_id: "*F", owner: "admin", script: "daily check", count_only: true };
  command.mockResolvedValueOnce("1\r\n").mockResolvedValueOnce("0").mockResolvedValueOnce("2");
  expect(await run("list_script_jobs", input)).toBe("1");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.lastCall?.[0]).toBe(
    '/system script job print count-only where .id=*F and script="daily check" and owner=admin',
  );
  expect(await run("list_script_jobs", input)).toBe("0");
  expect(await run("list_script_jobs", input)).toContain("Error:");
  await expect(run("list_script_jobs", { job_id: "1" })).rejects.toThrow();
  command.mockResolvedValueOnce("");
  expect(await run("list_script_jobs", { job_id: "*F" })).toContain("No running");
  expect(command.mock.lastCall?.[0]).toContain("where .id=");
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

test.each([
  ["list_scripts", "/system script"],
  ["list_script_environment", "/system script environment"],
])("%s counts exact names without reading any value", async (tool, menu) => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run(tool, { exact_name: "cache.1", count_only: true })).toBe("1");
  expect(command.mock.lastCall?.[0]).toBe(`${menu} print count-only where name="cache.1"`);
  expect(await run(tool, { exact_name: "cache", count_only: true })).toBe("0");
  expect(await run(tool, { exact_name: "cache", name_filter: "cache" })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(2);
});
test("script repository exact reads exclude source and partial matches", async () => {
  command.mockResolvedValueOnce("name=cache");
  expect(await run("list_scripts", { exact_name: "cache" })).toContain("name=cache");
  expect(command.mock.lastCall?.[0]).toContain(
    'proplist=name,owner,policy,last-started,run-count where name="cache"',
  );
  expect(command.mock.lastCall?.[0]).not.toMatch(/source|name~/);
});
test("typed environment reads preserve arrays, strings and nanoseconds and never create missing globals", async () => {
  const read = (exact_name: string) => run("list_script_environment", { exact_name, typed: true });
  for (const [type, value] of [
    ["array", []],
    ["array", { n: 2 }],
    ["str", "0007"],
  ]) {
    const raw = JSON.stringify({ type, value, timestamp_ns: "1798487113767281986" });
    command.mockResolvedValueOnce(raw);
    expect(await read("cache")).toBe(raw);
    expect(command.mock.lastCall?.[0]).toContain(
      'find where name="cache"]]=1) do={ :global "cache"',
    );
    expect(command.mock.lastCall?.[0]).toContain("[:tonsec [:timestamp]]");
  }
  command
    .mockResolvedValueOnce("missing")
    .mockResolvedValueOnce('{"type":"array","value":{"password":"abc"},"timestamp_ns":"1"}');
  expect(await read("cache")).toContain("No script");
  expect(await read("cache")).toContain("Error:");
  for (const bad of ["apiToken", "paypal_signature", "paypal-signature", 'bad"; :put 1', ""]) {
    if (bad) expect(await read(bad)).toContain("Error:");
    else expect(await run("list_script_environment", { typed: true })).toContain("Error:");
  }
  expect(command).toHaveBeenCalledTimes(5);
});

const guardedOwner = { name: "lab job", expected_owner: "admin", owner: "ops team" };
test("guarded script owner changes check the original identity on-device and verify by ID", async () => {
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("applied\r\n")
    .mockResolvedValueOnce("1");
  expect(await run("update_script", guardedOwner)).toContain("verified on *F");
  const write = command.mock.calls[1]![0];
  expect(write).toContain(
    '[:len [/system script find where name="lab job" and .id=*F and owner=admin]]=1',
  );
  expect(write).toContain('do={ /system script set numbers=*F owner="ops team" ;');
  expect(write).not.toMatch(/source|policy|comment|dont-require|script run/);
  expect(command.mock.calls[2]![0]).toBe(
    '/system script print count-only where .id=*F and name="lab job" and owner="ops team"',
  );
});
test("guarded owner updates reject mixed edits, missing or ambiguous targets and a changed owner", async () => {
  for (const option of [
    { owner: undefined },
    { source: "" },
    { comment: "x" },
    { unset: ["policy"] },
    { dont_require_permissions: false },
    { new_name: "changed" },
  ])
    expect(await run("update_script", { ...guardedOwner, ...option })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*1;*2")
    .mockResolvedValueOnce("*1")
    .mockResolvedValueOnce("changed");
  expect(await run("update_script", guardedOwner)).toContain("not found");
  expect(await run("update_script", guardedOwner)).toContain("one matching");
  expect(await run("update_script", guardedOwner)).toContain("No update made");
  expect(command).toHaveBeenCalledTimes(4);
});
test.each(["failure: not enough permissions", "bad command name owner", "applied"])(
  "never retries an uncertain owner change (%s)",
  async (result) => {
    command.mockResolvedValueOnce("*1").mockResolvedValueOnce(result).mockResolvedValueOnce("0");
    expect(await run("update_script", guardedOwner)).toContain("Error:");
    expect(command.mock.calls.filter(([cmd]) => cmd.includes("/system script set"))).toHaveLength(
      1,
    );
  },
);
