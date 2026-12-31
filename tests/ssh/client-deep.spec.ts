import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MikroTikSSHClient } from "../../src/ssh/client";

const state = vi.hoisted(() => ({
  made: [] as Array<
    EventEmitter & {
      end: ReturnType<typeof vi.fn>;
      destroy: ReturnType<typeof vi.fn>;
      forwardOut: ReturnType<typeof vi.fn>;
    }
  >,
  stallForward: false,
  lateTunnel: undefined as ((err?: Error, stream?: EventEmitter) => void) | undefined,
}));
vi.mock("ssh2", () => ({
  Client: class FakeSSH extends EventEmitter {
    config?: { host: string; sock?: unknown };
    connect = vi.fn((config: { host: string; sock?: unknown }) => {
      this.config = config;
      if (config.host === "stall.invalid") return this;
      if (config.host === "down.invalid") this.emit("error", new Error("connection refused"));
      else if (config.host === "auth.invalid")
        this.emit("error", new Error("authentication failed"));
      else this.emit("ready");
      return this;
    });
    end = vi.fn(() => {
      this.emit("close");
      return this;
    });
    destroy = vi.fn(() => this);
    forwardOut = vi.fn(
      (
        _a: string,
        _b: number,
        host: string,
        _port: number,
        cb: (err?: Error, stream?: EventEmitter) => void,
      ) => {
        if (host === "blocked-tunnel.invalid") state.lateTunnel = cb;
        else if (!state.stallForward) cb(undefined, new EventEmitter());
      },
    );
    constructor() {
      super();
      state.made.push(this);
    }
  },
}));
beforeEach(() => {
  state.made.length = 0;
  state.stallForward = false;
  state.lateTunnel = undefined;
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

test("tries another address only during connection setup and reconnects after close", async () => {
  const attempts = vi.fn();
  const client = new MikroTikSSHClient({
    host: "down.invalid",
    username: "test",
    hosts: () => ["down.invalid", "up.invalid"],
    onAttempt: attempts,
  });
  expect(await client.connect()).toBe(true);
  expect(client.connectedHost).toBe("up.invalid");
  expect(attempts).toHaveBeenNthCalledWith(1, "down.invalid", "connection refused");
  expect(attempts).toHaveBeenNthCalledWith(2, "up.invalid");
  expect(await client.connect()).toBe(true);
  expect(state.made).toHaveLength(2);
  state.made[1]!.emit("close");
  expect(client.isConnected).toBe(false);
  expect(await client.connect()).toBe(true);
  expect(state.made).toHaveLength(4);
  client.disconnect();
});

test("authentication failure does not try a second address", async () => {
  const client = new MikroTikSSHClient({
    host: "auth.invalid",
    username: "test",
    hosts: () => ["auth.invalid", "up.invalid"],
  });
  expect(await client.connect()).toBe(false);
  expect(client.lastError).toMatch(/authentication failed/);
  expect(state.made).toHaveLength(1);
});

test("jump tunnel timeout fails clearly and retires the bastion", async () => {
  vi.useFakeTimers();
  state.stallForward = true;
  const client = new MikroTikSSHClient({
    host: "target.invalid",
    username: "test",
    timeoutMs: 100,
    jump: { host: "jump.invalid", username: "test" },
  });
  const result = client.connect();
  await vi.advanceTimersByTimeAsync(100);
  expect(await result).toBe(false);
  expect(client.lastError).toMatch(/did not open a tunnel/);
  expect(state.made[0]!.end).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test("a stalled SSH handshake yields to an authenticated fallback and is cancelled", async () => {
  vi.useFakeTimers();
  const attempts = vi.fn();
  const client = new MikroTikSSHClient({
    host: "stall.invalid",
    username: "test",
    hosts: () => ["stall.invalid", "up.invalid"],
    onAttempt: attempts,
  });
  const result = client.connect();
  await vi.advanceTimersByTimeAsync(250);
  expect(await result).toBe(true);
  expect(client.connectedHost).toBe("up.invalid");
  expect(state.made[0]!.destroy).toHaveBeenCalledOnce();
  expect(attempts.mock.calls).toEqual([["up.invalid"]]);
  client.disconnect();
});

test("a stalled forwarded channel yields to the next address on the same bastion", async () => {
  vi.useFakeTimers();
  const client = new MikroTikSSHClient({
    host: "blocked-tunnel.invalid",
    hosts: () => ["blocked-tunnel.invalid", "up.invalid"],
    username: "test",
    jump: { host: "jump.invalid", username: "test" },
  });
  const result = client.connect();
  await vi.advanceTimersByTimeAsync(250);
  expect(await result).toBe(true);
  expect(client.connectedHost).toBe("up.invalid");
  expect(state.made[0]!.forwardOut).toHaveBeenCalledTimes(2);
  const late = Object.assign(new EventEmitter(), { destroy: vi.fn() });
  state.lateTunnel!(undefined, late);
  expect(late.destroy).toHaveBeenCalledOnce();
  client.disconnect();
});

test("disconnected clients reject commands, file access and terminal requests", async () => {
  const c = new MikroTikSSHClient({ host: "offline.invalid", username: "test" });
  for (const op of [
    () => c.run("/system resource print"),
    () => c.shell(),
    () => c.sftp(),
    () => c.downloadFile("none"),
  ]) {
    await expect(op()).rejects.toThrow("Not connected");
  }
});
test("interactive transports surface subsystem errors and preserve explicit terminal geometry", async () => {
  const c = new MikroTikSSHClient({
    host: "edge.invalid",
    username: "test",
    privateKey: "fixture",
    keyPassphrase: "test",
  });
  expect(await c.connect()).toBe(true);
  const channel = new EventEmitter();
  const driver = Object.assign(state.made[0], { sftp: vi.fn(), shell: vi.fn() });
  driver.sftp
    .mockImplementationOnce((cb) => cb(new Error("disabled")))
    .mockImplementationOnce((cb) => cb(undefined, channel));
  driver.shell
    .mockImplementationOnce((_opts, cb) => cb(new Error("disabled")))
    .mockImplementationOnce((_opts, cb) => cb(undefined, channel));
  await expect(c.sftp()).rejects.toThrow("disabled");
  expect(await c.sftp()).toBe(channel);
  await expect(c.shell()).rejects.toThrow("disabled");
  expect(await c.shell({ term: "xterm", cols: 100, rows: 30 })).toBe(channel);
  expect(driver.shell.mock.calls[0][0]).toMatchObject({ term: "dumb", cols: 220, rows: 50 });
  expect(driver.shell.mock.calls[1][0]).toMatchObject({ term: "xterm", cols: 100, rows: 30 });
  c.disconnect();
});
test("missing private key aborts before opening a channel", async () => {
  const c = new MikroTikSSHClient({
    host: "edge.invalid",
    username: "test",
    keyFilename: "/nonexistent/key-for-test",
  });
  expect(await c.connect()).toBe(false);
  expect(c.lastError).toContain("key");
});

test.each([true, false])(
  "task view returns only a finished alternate screen (finished=%s)",
  async (complete) => {
    const client = new MikroTikSSHClient({ host: "up.invalid", username: "test" });
    expect(await client.connect()).toBe(true);
    const channel = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      write: vi.fn(),
      close: vi.fn(),
      signal: vi.fn(),
    });
    const exec = vi.fn(
      (_text: string, _opts: unknown, cb: (error: undefined, channel: EventEmitter) => void) =>
        cb(undefined, channel),
    );
    Object.assign(state.made[0]!, { exec });
    const response = client.run("/task add source=test switch-to", {
      taskPty: "view",
      maxMs: 3000,
    });
    expect(exec.mock.calls[0]?.[1]).toMatchObject({ pty: { term: "xterm", rows: 50, cols: 220 } });
    channel.emit(
      "data",
      Buffer.from("login banner\x1B[50;1HB Back Q Close PgUp/PgDown Scroll\x1B[H\x1B[6"),
    );
    channel.emit("data", Buffer.from("n"));
    await vi.waitFor(() => expect(channel.write).toHaveBeenCalledWith("\x1B[1;1R"));
    channel.emit(
      "data",
      Buffer.from(
        "\x1B[?1049h\x1B[Hsample\x1B[50;1HB Back Q Close Ctrl-C Stop PgUp/PgDown Scroll\x1B[6n",
      ),
    );
    await vi.waitFor(() => expect(channel.write).toHaveBeenCalledTimes(2));
    expect(channel.close).not.toHaveBeenCalled();
    if (complete) {
      channel.emit("data", Buffer.from("\x1B[Hfinal \x1B[50;1H\x1B[2KB Back Q Cl"));
      channel.emit("data", Buffer.from("ose PgUp/PgDown Scroll"));
      await expect(response).resolves.toBe("final");
      expect(channel.close).toHaveBeenCalledOnce();
    } else {
      channel.stderr.emit("data", Buffer.from("private diagnostic"));
      channel.emit("close", 0);
      await expect(response).resolves.toBe("");
    }
    expect(channel.signal).not.toHaveBeenCalled();
    client.disconnect();
  },
);

test.each([
  [{ taskPty: "add" as const }, "Executing test in the back", "ground."],
  [{ sshPtyEnd: "finished" }, "echo finished\r\nfinish", "ed\r\n"],
] as const)("PTY %j closes only after a split acknowledgement", async (options, first, last) => {
  const client = new MikroTikSSHClient({ host: "up.invalid", username: "test" });
  expect(await client.connect()).toBe(true);
  const channel = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    signal: vi.fn(),
    close: vi.fn(),
  });
  const exec = vi.fn(
    (_text: string, _opts: unknown, cb: (error: undefined, channel: EventEmitter) => void) =>
      cb(undefined, channel),
  );
  Object.assign(state.made[0]!, { exec });
  const response = client.run("test", { ...options, maxMs: 25000 });
  channel.emit("data", Buffer.from(first));
  expect(channel.close).not.toHaveBeenCalled();
  channel.emit("data", Buffer.from(last));
  await expect(response).resolves.toContain((first + last).trim());
  expect(exec.mock.calls[0]?.[1]).toMatchObject({ pty: { term: "dumb" } });
  expect(channel.close).toHaveBeenCalledOnce();
  expect(channel.signal).not.toHaveBeenCalled();
  client.disconnect();
});

test.each([false, true])(
  "serial writes drain before PTY close and detect an early disconnect (%s)",
  async (early) => {
    const client = new MikroTikSSHClient({ host: "up.invalid", username: "test" });
    expect(await client.connect()).toBe(true);
    vi.useFakeTimers();
    const channel = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      signal: vi.fn(),
      close: vi.fn(),
    });
    const exec = vi.fn(
      (_text: string, _opts: unknown, cb: (error: undefined, channel: EventEmitter) => void) =>
        cb(undefined, channel),
    );
    Object.assign(state.made[0]!, { exec });
    const response = client.run("/system serial-terminal port=*2 write=test", {
      serialDrainMs: 1000,
      maxMs: 26000,
    });
    expect(exec.mock.calls[0]?.[1]).toMatchObject({ pty: { term: "dumb" } });
    channel.emit("data", Buffer.from("[Ctrl-A is the "));
    channel.emit("data", Buffer.from("prefix key]"));
    channel.emit("data", Buffer.from("peripheral reply"));
    await vi.advanceTimersByTimeAsync(999);
    expect(channel.close).not.toHaveBeenCalled();
    if (early) {
      channel.emit("close", 0);
      await expect(response).rejects.toThrow("before transmission finished");
    } else {
      await vi.advanceTimersByTimeAsync(1);
      await expect(response).resolves.toBe("[Ctrl-A is the prefix key]");
    }
    expect(channel.close).toHaveBeenCalledOnce();
    expect(channel.signal).not.toHaveBeenCalled();
    client.disconnect();
  },
);
