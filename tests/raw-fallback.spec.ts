import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MikrotikConfigSchema } from "../src/config";
import { setConfig } from "../src/core/runtime";
import { executeMikrotikCommand } from "../src/core/connector";
import { auditOutput } from "../src/observability/event";
import { schedulerTools } from "../src/tools/scheduler";
import { containerTools } from "../src/tools/container";
import { inventoryTools } from "../src/tools/routeros-inventory";

vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
const exec = vi.mocked(executeMikrotikCommand);
beforeEach(() => {
  exec.mockReset().mockResolvedValue("");
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { home: { host: "192.0.2.1" } },
      defaultDevice: "home",
      verifyWrites: true,
    }),
  );
});

async function run(name: string, input: Record<string, unknown>) {
  const t = [...schedulerTools, ...containerTools, ...inventoryTools].find((t) => t.name === name)!;
  return t.handler(z.object(t.inputSchema ?? {}).parse(input), { info: vi.fn(), error: vi.fn() });
}
test("stored script checks compile without executing or exposing source", async () => {
  exec.mockResolvedValueOnce("code");
  expect(await run("check_stored_script", { name: 'x"; /bad $y' })).toContain("compiled");
  const cmd = exec.mock.calls[0]![0];
  expect(cmd).toContain(":parse [/system script get");
  expect(cmd).toContain('name="x\\"; /bad \\$y"');
  expect(cmd).not.toContain("script run");
  exec.mockResolvedValueOnce("missing");
  expect(await run("check_stored_script", { name: "x" })).toMatchObject({ isError: true });
  exec.mockResolvedValueOnce(":put 42");
  expect(await run("get_script", { name: "x", source_only: true })).toBe(":put 42");
  expect(auditOutput("get_script", {}, ":put 42", false)).not.toContain(":put 42");
});
test("container fields use a unique id and avoid environment values", async () => {
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("running=true");
  expect(await run("get_container", { name: "web", runtime_fields: true })).toBe("running=true");
  const cmd = exec.mock.calls[1]![0];
  expect(cmd).toContain("/container get *A $k");
  expect(cmd).not.toMatch(/"(env|cmd|config-json)"/);
});
test("reference and key counts never infer zero from an error", async () => {
  exec
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("3");
  expect(await run("count_container_file_references", { file: "usb1/web.tar" })).toBe("0");
  expect(await run("count_script_references", { pattern: "web" })).toBe("script: 1\nscheduler: 2");
  const keyCount = { action: "/user/ssh-keys/private/print", count_only: true };
  expect(await run("inspect_routeros_metadata", keyCount)).toBe("3");
  expect(exec.mock.calls.map(([cmd]) => cmd)).toEqual([
    ':put [/container print count-only where (file="usb1/web.tar")]',
    '/system script print count-only where source~"web"',
    '/system scheduler print count-only where on-event~"web"',
    "/user ssh-keys private print count-only",
  ]);
  await expect(run("count_container_file_references", { file: "x" })).rejects.toThrow("Unknown");
  expect(await run("count_script_references", { pattern: "web" })).toMatchObject({ isError: true });
  expect(await run("inspect_routeros_metadata", keyCount)).toMatchObject({ isError: true });
});
