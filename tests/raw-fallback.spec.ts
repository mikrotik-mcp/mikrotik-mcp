import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MikrotikConfigSchema } from "../src/config";
import * as routerOS from "../src/core/routeros-v6";
import { getConfig, setConfig } from "../src/core/runtime";
import { registerTools, toolAccess } from "../src/core/registry";
import { executeMikrotikCommand } from "../src/core/connector";
import { auditOutput } from "../src/observability/event";
import { rawCommandTools, dedicatedToolHintForCommand } from "../src/tools/raw-command";
import { pppTools } from "../src/tools/ppp";
import { networkToolTools } from "../src/tools/network-tools";
import { schedulerTools } from "../src/tools/scheduler";
import { containerTools } from "../src/tools/container";
import { inventoryTools } from "../src/tools/routeros-inventory";
import { toolGatewayTools } from "../src/tools/tool-gateway";

vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
const submit = vi.hoisted(() => vi.fn());
vi.mock("../src/feedback/accessor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/feedback/accessor")>()),
  getFeedbackStore: async () => ({ submit }),
}));
const exec = vi.mocked(executeMikrotikCommand);
beforeEach(() => {
  submit.mockReset().mockReturnValue({ issue: { id: 42 } });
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

test.each([
  "/task next",
  "/quit",
  "/system telnet address=192.0.2.1",
  "/tool/mac-telnet interface=none",
])("a fallback reason cannot move %s to a different shell", async (command) => {
  const result = await gateway().run("run_routeros_command", {
    reason: "Review the interactive console",
    command,
    check_syntax: false,
    fallback_reason: "Inspect the current terminal session",
  });
  expect(result?.isError).toBe(true);
  expect(JSON.stringify(result?.content)).toContain("interactive Shell");
  expect(exec).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

test("direct and delegated raw calls stop before syntax and write verification", async () => {
  const api = gateway();
  const args = {
    reason: "Check lab inventory",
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
  expect(submit).not.toHaveBeenCalled();
});
test("unknown commands record a linked issue before dispatch, even on device failure", async () => {
  const api = gateway();
  exec.mockResolvedValueOnce("").mockResolvedValueOnce("failure: no such item");
  const result = await api.run("run_routeros_command", {
    reason: "Inspect an unsupported lab feature",
    command: '/future/feature/print where password="secret-value"',
    check_syntax: false,
  });
  expect(result?.isError).toBe(true);
  expect(submit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      operation: "/future/feature/print",
      device: "home",
      kind: "missing_tool",
      call_id: result?._meta?.["mikrotik/toolCallId"],
    }),
    "llm",
  );
  expect(JSON.stringify(submit.mock.calls)).not.toContain("secret-value");
  expect(submit.mock.invocationCallOrder[0]).toBeLessThan(exec.mock.invocationCallOrder[1]!);
});
test("disabled Feedback rejects raw CLI before any router I/O", async () => {
  const config = getConfig();
  setConfig({ ...config, feedback: { ...config.feedback, enabled: false } });
  const result = await gateway().run("run_routeros_command", {
    reason: "Inspect an unsupported lab feature",
    command: "/future print",
    check_syntax: true,
  });
  expect(result?.isError).toBe(true);
  expect(JSON.stringify(result?.content)).toContain("Feedback");
  expect(submit).not.toHaveBeenCalled();
  expect(exec).not.toHaveBeenCalled();
});
test("failure to save feedback prevents raw execution and omits the underlying error", async () => {
  submit.mockImplementationOnce(() => {
    throw new Error("private db path");
  });
  const result = await gateway().run("invoke_tool", {
    name: "run_routeros_command",
    arguments: { command: "/future print", reason: "Check lab telemetry", check_syntax: false },
  });
  expect(result?.isError).toBe(true);
  expect(JSON.stringify(result?.content)).toContain("required Feedback issue");
  expect(JSON.stringify(result?.content)).not.toContain("private db path");
  expect(exec.mock.calls.map(([cmd]) => cmd)).toEqual(["/system history print"]);
});
test("specific fallback still runs the original command through write verification", async () => {
  const api = gateway();
  const command = "/container print proplist=experimental";
  const args = {
    name: "run_routeros_command",
    arguments: {
      command,
      reason: "Inspect experimental container metadata",
      check_syntax: false,
      fallback_reason: "Missing experimental field on this RouterOS version",
    },
  };
  expect((await api.run("invoke_tool", args))?.isError).not.toBe(true);
  expect(submit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      operation: "/container/print",
      detail: args.arguments.fallback_reason,
    }),
    "llm",
  );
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
  const t = [
    ...pppTools,
    ...networkToolTools,
    ...rawCommandTools,
    ...schedulerTools,
    ...containerTools,
    ...inventoryTools,
  ].find((t) => t.name === name)!;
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
  exec.mockResolvedValueOnce(JSON.stringify({ text: ":put 42" }));
  expect(await run("get_script", { name: "x", source_only: true })).toBe(":put 42");
  expect(auditOutput("get_script", {}, ":put 42", false)).not.toContain(":put 42");
});
test("container fields use a unique id and avoid environment values", async ({
  onTestFinished,
}) => {
  const version = vi.spyOn(routerOS, "routerOSVersion").mockResolvedValue(null);
  onTestFinished(() => {
    version.mockRestore();
  });
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("running=true");
  expect(await run("get_container", { name: "web", runtime_fields: true })).toBe("running=true");
  const cmd = exec.mock.calls[1]![0];
  expect(cmd).toContain("/container get *A $k");
  expect(cmd).not.toMatch(/"(env|cmd|config-json|healthcheck-cmd|healthcheck-status)"/);
  for (const key of [
    "healthy",
    "unhealthy",
    "default-dns",
    "dns",
    "healthcheck-interval",
    "healthcheck-retries",
  ])
    expect(cmd).toContain(`"${key}"`);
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
    '/container print count-only where (file="usb1/web.tar")',
    '/system script print count-only where source~"web"',
    '/system scheduler print count-only where on-event~"web"',
    "/user ssh-keys private print count-only",
  ]);
  await expect(run("count_container_file_references", { file: "x" })).rejects.toThrow("Unknown");
  expect(await run("count_script_references", { pattern: "web" })).toMatchObject({ isError: true });
  expect(await run("inspect_routeros_metadata", keyCount)).toMatchObject({ isError: true });
});

test("exact reads preserve whitespace, literal escapes and actual line breaks", async () => {
  const text = `  :put "Last failure: test";${"x".repeat(900)}\\n\r\n\n`;
  for (const [name, args] of [
    ["get_script", { source_only: true }],
    ["get_ppp_profile", { on_down_only: true }],
  ] as const) {
    exec.mockResolvedValueOnce(JSON.stringify({ text }));
    expect(await run(name, { name: "x", ...args })).toBe(text);
    expect(exec.mock.calls.at(-1)?.[0]).toContain(":serialize");
    expect(auditOutput(name, {}, text, false)).not.toContain("Last failure");
  }
});
test("queue fixtures never fall through to a live parser", async () => {
  const mock_queues = [
    { name: "trial", disabled: false },
    { name: "shared", disabled: false },
  ];
  const preview = await run("validate_routeros_command", {
    command: "/queue tree disable [find name=trial]",
    mock_queues,
  });
  if (typeof preview !== "string") throw new TypeError("Missing offline preview");
  expect(JSON.parse(preview)).toMatchObject({
    count: 1,
    after: [{ disabled: true }, { disabled: false }],
  });
  expect(
    await run("validate_routeros_command", { command: "/system reboot", mock_queues }),
  ).toMatchObject({ isError: true });
  expect(exec).not.toHaveBeenCalled();
});
test("inline ping preview only runs bounded ping", async () => {
  exec.mockResolvedValueOnce("[]");
  await run("ping", { address: "192.0.2.1", count: 2, as_value: true });
  expect(exec.mock.calls[0][0]).toContain("[/ping 192.0.2.1 count=2 as-value]");
  expect(exec).toHaveBeenCalledTimes(1);
});
