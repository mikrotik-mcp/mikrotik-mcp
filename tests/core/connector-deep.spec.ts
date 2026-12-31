import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { Cmd, consoleCommand } from "../../src/core/routeros";
import { createContext } from "../../src/core/context";
import { executeMikrotikCommand, executeMikrotikJson, toRecords } from "../../src/core/connector";
import { getConfig, setConfig } from "../../src/core/runtime";

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  run: vi.fn(),
  disconnect: vi.fn(),
  createDeviceClient: vi.fn(),
  isPoolEnabled: vi.fn(),
  runPooled: vi.fn(),
  safe: { isActive: false, requiresRecovery: false, execute: vi.fn() },
}));
vi.mock("../../src/core/transport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/core/transport")>()),
  createDeviceClient: mocks.createDeviceClient,
}));
vi.mock("../../src/core/connection-pool", () => ({
  isPoolEnabled: mocks.isPoolEnabled,
  runPooled: mocks.runPooled,
}));
vi.mock("../../src/ssh/safe-mode", () => ({ getSafeModeManager: () => mocks.safe }));

let original: ReturnType<typeof getConfig>;
beforeEach(() => {
  original = getConfig();
  vi.clearAllMocks();
  mocks.safe.isActive = false;
  mocks.safe.requiresRecovery = false;
  mocks.createDeviceClient.mockImplementation(() => mocks);
  mocks.connect.mockResolvedValue(true);
  mocks.run.mockResolvedValue("# ADDRESS\n0 192.0.2.1");
  mocks.isPoolEnabled.mockReturnValue(false);
  setConfig(
    MikrotikConfigSchema.parse({
      devices: {
        default: { host: "router.invalid", username: "test" },
        layer2: { mac: "48:A9:8A:C6:42:F7", username: "test" },
      },
      defaultDevice: "default",
    }),
  );
});
afterEach(() => setConfig(original));

describe("connector transport lifecycle", () => {
  test.each([false, true])(
    "password rotation hides all three wire fields from recorded commands and logs (structured=%s)",
    async (structured) => {
      const ctx = createContext();
      const info = vi.fn(),
        recordCommand = vi.fn();
      const next = 'value-new "quoted" $\\\nnext-line';
      const change = new Cmd("/password")
        .set("old-password", "value-old")
        .set("new-password", next)
        .set("confirm-new-password", next);
      const line = structured ? change.receiptShape() : change.build();
      await executeMikrotikCommand(line, { ...ctx, info, recordCommand });
      expect(mocks.run.mock.calls.at(-1)?.[0]).toBe(line);
      for (const mock of [recordCommand, info]) {
        expect(mock).toHaveBeenCalledOnce();
        const logged = mock.mock.calls[0]?.at(-1);
        expect(logged).toContain(
          'old-password="***" new-password="***" confirm-new-password="***"',
        );
        expect(logged).not.toMatch(/value-old|value-new|quoted|next-line/);
      }
    },
  );

  test("one-shot command forwards timeout and disconnects after success", async () => {
    const ctx = createContext();
    expect(await executeMikrotikCommand("/ip address print", ctx, { maxMs: 123 })).toContain(
      "192.0.2.1",
    );
    expect(mocks.run).toHaveBeenCalledWith("/ip address print", { maxMs: 123 });
    expect(ctx.transport).toBe("ssh");
    expect(mocks.disconnect).toHaveBeenCalledOnce();
  });

  test("failed connect is an error and still disconnects", async () => {
    mocks.connect.mockResolvedValue(false);
    mocks.createDeviceClient.mockImplementation(() => ({
      ...mocks,
      lastError: "handshake refused",
    }));
    const error = await executeMikrotikCommand("/ip address print", createContext()).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error)) throw new TypeError("expected connection error");
    expect(error.message).toContain("handshake refused");
    expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.disconnect).toHaveBeenCalledOnce();
  });

  test("run rejection propagates and closes the one-shot client", async () => {
    mocks.run.mockRejectedValue(new Error("outcome unknown"));
    const error = await executeMikrotikCommand("/ip address set", createContext()).catch(
      (e: unknown) => e,
    );
    if (!(error instanceof Error)) throw new TypeError("expected command error");
    expect(error.message).toBe("outcome unknown");
    expect(mocks.disconnect).toHaveBeenCalledOnce();
  });

  test("pool serves SSH, while MAC-Telnet stays one-shot", async () => {
    mocks.isPoolEnabled.mockReturnValue(true);
    mocks.runPooled.mockResolvedValue("pooled");
    expect(await executeMikrotikCommand("/print", createContext(), { maxMs: 50 })).toBe("pooled");
    expect(mocks.runPooled).toHaveBeenCalledWith("/print", "default", { maxMs: 50 });
    expect(mocks.createDeviceClient).not.toHaveBeenCalled();
    const ctx = createContext(undefined, "layer2");
    await executeMikrotikCommand("/print", ctx);
    expect(ctx.transport).toBe("mac-telnet");
    expect(mocks.createDeviceClient).toHaveBeenCalledOnce();
  });

  test.each(["isActive", "requiresRecovery"] as const)(
    "%s routes through the persistent safe session",
    async (flag) => {
      mocks.safe[flag] = true;
      mocks.safe.execute.mockResolvedValue("safe result");
      const ctx = createContext();
      expect(await executeMikrotikCommand("/system identity set name=r1", ctx)).toBe("safe result");
      expect(ctx.transport).toBe("ssh");
      expect(mocks.safe.execute).toHaveBeenCalledWith("/system identity set name=r1");
      expect(mocks.createDeviceClient).not.toHaveBeenCalled();
    },
  );

  test.each([
    ["a READ tool, whatever the command", "/system identity set name=r1", "READ"],
    [
      "an internal caller (no risk) running a plain print",
      "/queue simple print stats detail",
      undefined,
    ],
    ["an internal caller (no risk) running an export", "/export terse", undefined],
  ] as const)(
    "while Safe Mode is open, %s uses a separate connection",
    async (_label, cmd, risk) => {
      mocks.safe.isActive = true;
      mocks.safe.requiresRecovery = true;
      const ctx = createContext();
      ctx.risk = risk;
      expect(await executeMikrotikCommand(cmd, ctx)).toBe("# ADDRESS\n0 192.0.2.1");
      expect(mocks.safe.execute).not.toHaveBeenCalled();
      expect(mocks.createDeviceClient).toHaveBeenCalledOnce();
    },
  );

  test.each([
    ["a write tool, even for a print (its own session view)", "/ip address print", "WRITE"],
    ["an internal caller running a write", "/ip address remove 0", undefined],
    [
      "an internal caller running script syntax",
      "/ip address remove [find comment=x]; :put print",
      undefined,
    ],
  ] as const)(
    "while Safe Mode is open, %s stays in the Safe Mode shell",
    async (_label, cmd, risk) => {
      mocks.safe.isActive = true;
      mocks.safe.execute.mockResolvedValue("safe result");
      const ctx = createContext();
      ctx.risk = risk;
      expect(await executeMikrotikCommand(cmd, ctx)).toBe("safe result");
      expect(mocks.createDeviceClient).not.toHaveBeenCalled();
    },
  );

  test("UTF-8 literals reach every console path as bytes while previews remain readable", async () => {
    const command = new Cmd("/system identity set").set("name", 'a"\\$س🚀').build();
    expect(command).toContain("س🚀");
    const wire = String.raw`/system identity set name="a\"\\\$\D8\B3\F0\9F\9A\80"`;
    const ctx = createContext();
    await executeMikrotikCommand(command, ctx);
    expect(mocks.run.mock.calls.at(-1)?.[0]).toBe(wire);
    await executeMikrotikCommand(command, { ...ctx, device: "layer2" });
    expect(mocks.run.mock.calls.at(-1)?.[0]).toBe(wire);
    mocks.isPoolEnabled.mockReturnValue(true);
    mocks.runPooled.mockResolvedValue("");
    await executeMikrotikCommand(command, ctx);
    expect(mocks.runPooled.mock.calls.at(-1)?.[0]).toBe(wire);
    mocks.safe.isActive = true;
    mocks.safe.execute.mockResolvedValue("");
    await executeMikrotikCommand(command, ctx);
    expect(mocks.safe.execute).toHaveBeenCalledWith(wire);
    expect(consoleCommand(wire)).toBe(wire);
    expect(() => consoleCommand("/system identity set name=س")).toThrow("quoted");
  });

  test("structured output preserves the text transport and empty REST conversion", async () => {
    const ctx = createContext();
    const parsed = await executeMikrotikJson("/ip address print", ctx);
    expect(parsed.rows.length).toBeGreaterThan(0);
    expect(ctx.transport).toBe("ssh");
    expect(toRecords([])).toEqual({ format: "empty", columns: [], rows: [] });
    expect(toRecords([{ name: "wan", disabled: false, mtu: 1500, comment: null }]).rows[0]).toEqual(
      {
        "#": "0",
        name: "wan",
        disabled: "false",
        mtu: "1500",
      },
    );
  });
});

test("an invalid shell grant never falls back to one-shot execution", async () => {
  const ctx = createContext(undefined, "default");
  const command = "/quit";
  expect(await executeMikrotikCommand(command, ctx, { shellToken: crypto.randomUUID() })).toMatch(
    /^Error:/,
  );
  expect(mocks.run).not.toHaveBeenCalled();
  expect(mocks.safe.execute).not.toHaveBeenCalled();
});
test.each([
  { shellToken: crypto.randomUUID() },
  { taskPty: "add" as const },
  { serialDrainMs: 500 },
  { sshPtyEnd: "finished" },
])("PTY %j requires SSH and cannot replace a Safe Mode shell", async (options) => {
  const submit = (device = "default") =>
    executeMikrotikCommand(
      "taskPty" in options
        ? "/task add source=test"
        : "sshPtyEnd" in options
          ? "/system ssh address=192.0.2.2"
          : "/system serial-terminal port=serial1 write=test",
      createContext(undefined, device),
      options,
    );
  await expect(submit("layer2")).rejects.toThrow("SSH");
  mocks.safe.isActive = true;
  await expect(submit()).rejects.toThrow("Safe Mode");
  mocks.safe.isActive = false;
  mocks.safe.requiresRecovery = true;
  await expect(submit()).rejects.toThrow("Safe Mode");
  expect(mocks.run).not.toHaveBeenCalled();
  expect(mocks.safe.execute).not.toHaveBeenCalled();
});
