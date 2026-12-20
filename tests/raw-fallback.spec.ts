import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MikrotikConfigSchema } from "../src/config";
import { setConfig } from "../src/core/runtime";
import { registerTools, toolAccess } from "../src/core/registry";
import { executeMikrotikCommand } from "../src/core/connector";
import { auditOutput } from "../src/observability/event";
import { rawCommandTools, dedicatedToolHintForCommand } from "../src/tools/raw-command";
import { schedulerTools } from "../src/tools/scheduler";
import { containerTools } from "../src/tools/container";
import { inventoryTools } from "../src/tools/routeros-inventory";
import { toolGatewayTools } from "../src/tools/tool-gateway";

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

function gateway() {
  const server = { registerTool: () => ({ enable() {}, disable() {} }) } as never;
  registerTools(server, [
    rawCommandTools,
    toolGatewayTools,
    schedulerTools,
    containerTools,
    inventoryTools,
  ]);
  return toolAccess(server, "full");
}

test("direct and delegated raw calls stop before syntax and write verification", async () => {
  const api = gateway();
  const args = {
    command: '/container print where name="never-echo"; /file print',
    check_syntax: false,
  };
  for (const [name, argsForCall] of [
    ["run_routeros_command", args],
    ["invoke_tool", { name: "run_routeros_command", arguments: args }],
  ] as const) {
    const response = await api.run(name, argsForCall);
    expect(response?.isError).toBe(true);
    const text = JSON.stringify(response?.content);
    expect(text).toContain("list_containers");
    expect(text).toContain("list_files");
    expect(text).toContain("fallback_reason");
    expect(text).not.toContain("never-echo");
  }
  expect(exec).not.toHaveBeenCalled();
});
test("specific fallback still runs the original command through write verification", async () => {
  const api = gateway();
  const command = "/container print proplist=experimental";
  const args = {
    name: "run_routeros_command",
    arguments: {
      command,
      check_syntax: false,
      fallback_reason: "Missing experimental field on this RouterOS version",
    },
  };
  expect((await api.run("invoke_tool", args))?.isError).not.toBe(true);
  expect(exec.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/system history print",
    command,
    "/system history print",
  ]);
  exec.mockClear();
  args.arguments.fallback_reason = "    ";
  expect((await api.run("invoke_tool", args))?.isError).toBe(true);
  expect(exec).not.toHaveBeenCalled();
});
test("recognizes nested commands and ignores quoted CLI examples", () => {
  expect(
    dedicatedToolHintForCommand(':put "example; /container print"; # /file print'),
  ).toBeUndefined();
  expect(
    dedicatedToolHintForCommand(
      '{ :local f [:parse [/system script get [find name="x"] source]] }',
    ),
  ).toContain("check_stored_script");
  expect(
    dedicatedToolHintForCommand(':put [/container print count-only where file="file.tar"]'),
  ).toContain("count_container_file_references");
  expect(dedicatedToolHintForCommand("/future menu print")).toBeUndefined();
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
