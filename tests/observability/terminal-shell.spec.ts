/** Shell recordings on disk: listing, reading, deleting, and safe ids. */
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vite-plus/test";

const routerOSVersion = vi.hoisted(() => vi.fn());
vi.mock("../../src/core/routeros-v6", () => ({ routerOSVersion }));
const ssh = vi.hoisted(() => ({ connect: vi.fn(), shell: vi.fn(), disconnect: vi.fn() }));
vi.mock("../../src/ssh/client", () => ({
  MikroTikSSHClient: class {
    connect = ssh.connect;
    shell = ssh.shell;
    disconnect = ssh.disconnect;
  },
}));
vi.mock("../../src/core/runtime", () => ({
  getConfig: () => ({ devices: {}, dashboard: { enabled: true } }),
  getDevice: () => ({}),
  onConfigChanged: vi.fn(),
}));
vi.mock("../../src/core/transport", () => ({
  isMacTelnetDevice: () => false,
  resolveJump: () => undefined,
  sshOptionsOf: () => ({}),
}));
vi.mock("../../src/observability/recorder", () => ({ recordToolCall: () => false }));

const shell = await import("../../src/observability/terminal-shell");

test("recordings are listed newest first and read by a safe id only", () => {
  const dir = mkdtempSync(join(tmpdir(), "term-rec-"));
  shell.setRecordingDir(dir);
  writeFileSync(join(dir, "1000_home-ax3_aaaaaaaa.cast"), '{"version":2}\n[0.1,"o","hi"]\n');
  writeFileSync(join(dir, "2000_lab_router_bbbbbbbb.cast"), '{"version":2}\n');
  writeFileSync(join(dir, "notes.txt"), "not a recording");
  expect(
    shell.listRecordings().map(({ id, device, started }) => ({ id, device, started })),
  ).toEqual([
    { id: "2000_lab_router_bbbbbbbb.cast", device: "lab_router", started: 2000 },
    { id: "1000_home-ax3_aaaaaaaa.cast", device: "home-ax3", started: 1000 },
  ]);
  expect(shell.readRecording("1000_home-ax3_aaaaaaaa.cast")).toContain('"hi"');
  // No path may leave the recordings folder.
  expect(shell.readRecording("../notes.txt")).toBeUndefined();
  expect(shell.readRecording("notes.txt")).toBeUndefined();
  expect(shell.deleteRecording("../../etc/passwd.cast")).toBe(false);
  expect(shell.deleteRecording("1000_home-ax3_aaaaaaaa.cast")).toBe(true);
  expect(shell.listRecordings()).toHaveLength(1);
  shell.setRecordingDir(undefined);
  expect(shell.listRecordings()).toEqual([]);
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  shell.closeAllShells();
  shell.setRecordingDir(undefined);
  vi.useRealTimers();
  vi.resetAllMocks();
});
function channelFixture() {
  const channel = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    close: vi.fn(),
    write: vi.fn(),
    setWindow: vi.fn(),
  });
  ssh.connect.mockResolvedValue(true);
  ssh.shell.mockResolvedValue(channel);
  return channel;
}
test("a client grant binds the complete destination and permits a single dispatch", async () => {
  const channel = channelFixture();
  const abort = new AbortController();
  const res = await shell.openShell("lab", {}, abort.signal);
  const id = res.headers.get("x-shell-id")!;
  channel.emit("data", Buffer.from("> "));
  const grant = (target: unknown) => shell.grantShellAction(id, "/system telnet", 2, target);
  const address = "192.0.2.2";
  expect(await grant({ address, password: "unexpected" })).toBeUndefined();
  expect(await grant({ address, vrf: "main\n/quit" })).toBeUndefined();
  expect(await grant({ address, interface: "ether2" })).toBeUndefined();
  const token = (await grant({ address, port: 2323 }))!.token!;
  const line = "/system telnet address=192.0.2.2 port=2323";
  expect(shell.sendShellAction("lab", `${line} vrf=main`, token)).toBe(false);
  expect(shell.sendShellAction("lab", line.replace("2323", "23"), token)).toBe(false);
  expect(shell.sendShellAction("lab", line, token)).toBe(true);
  expect(shell.sendShellAction("lab", line, token)).toBe(false);
  expect(channel.write.mock.calls).toEqual([[`${line}\r`]]);
  abort.abort();
});
test("MAC Telnet grants preserve the outgoing interface and recheck the prompt after the version probe", async () => {
  const channel = channelFixture();
  const response = await shell.openShell("lab", {}, new AbortController().signal);
  const id = response.headers.get("x-shell-id")!;
  channel.emit("data", Buffer.from("> "));
  const host = "52:54:00:51:40:02";
  const issue = () =>
    shell.grantShellAction(id, "/tool mac-telnet", 2, { host, interface: "ether2" });
  for (const [major, minor] of [
    [6, 49],
    [7, 21],
  ]) {
    routerOSVersion.mockResolvedValueOnce({ major, minor });
    expect(await issue()).toEqual({ error: expect.stringContaining("7.22+") });
  }
  expect(routerOSVersion).toHaveBeenCalledWith("lab");
  routerOSVersion.mockResolvedValue({ major: 7, minor: 22 });
  const granted = await issue();
  const line = `/tool mac-telnet host=${host}`;
  expect(shell.sendShellAction("lab", line, granted!.token!)).toBe(false);
  const pending = issue();
  shell.shellResize(id, 90, 30);
  expect(await pending).toBeUndefined();
  expect(shell.sendShellAction("lab", `${line} interface=ether2`, granted!.token!)).toBe(false);
  expect(channel.write).not.toHaveBeenCalled();
  const next = await issue();
  expect(shell.sendShellAction("lab", `${line} interface=ether2`, next!.token!)).toBe(true);
});

test("only the chosen shell can receive one exact MCP action while its view is unchanged", async () => {
  vi.useFakeTimers();
  const channel = channelFixture();
  const abort = new AbortController();
  const response = await shell.openShell("lab", {}, abort.signal);
  const id = response.headers.get("x-shell-id")!;
  const other = channelFixture();
  await shell.openShell("lab", {}, new AbortController().signal);
  const prompt = Buffer.from("[admin@CHR] > ");
  expect(await shell.grantShellAction(id, "/quit", 0)).toBeUndefined();
  channel.emit("data", prompt);
  const allow = async (command = "/quit") =>
    (await shell.grantShellAction(id, command, prompt.length))?.token;
  expect(await allow("/quit; /system reboot")).toBeUndefined();
  expect(await shell.grantShellAction(id, "/quit", 1)).toBeUndefined();
  const token = (await allow("/task next"))!;
  expect(token).not.toBe(id);
  expect(shell.sendShellAction("lab", "/task next", id)).toBe(false);
  expect(shell.sendShellAction("other", "/task next", token)).toBe(false);
  expect(shell.sendShellAction("lab", "/quit", token)).toBe(false);
  expect(shell.sendShellAction("lab", "/task next", token)).toBe(true);
  expect(shell.sendShellAction("lab", "/task next", token)).toBe(false);
  expect(await allow()).toBeUndefined();
  channel.emit("data", prompt);
  const grant = async () => (await shell.grantShellAction(id, "/quit", prompt.length * 2))!.token!;
  const stale = await grant();
  vi.advanceTimersByTime(60000);
  expect(shell.sendShellAction("lab", "/quit", stale)).toBe(false);
  const old = await grant(),
    fresh = await grant();
  expect(shell.sendShellAction("lab", "/quit", old)).toBe(false);
  expect(shell.sendShellAction("lab", "/quit", fresh)).toBe(true);
  expect(channel.write.mock.calls).toEqual([["\x14"], ["/quit\r"]]);
  expect(other.write).not.toHaveBeenCalled();
  abort.abort();
});
test.each(["input", "resize", "output", "close"])(
  "shell %s revokes outstanding permissions",
  async (change) => {
    const channel = channelFixture();
    const abort = new AbortController();
    const response = await shell.openShell("lab", {}, abort.signal);
    const id = response.headers.get("x-shell-id")!;
    channel.emit("data", Buffer.from("> "));
    const token = (await shell.grantShellAction(id, "/quit", 2))!.token!;
    expect(token).toBeTruthy();
    if (change === "input") shell.shellInput(id, "x");
    if (change === "resize") shell.shellResize(id, 100, 30);
    if (change === "output") channel.stderr.emit("data", Buffer.from("x"));
    if (change === "close") abort.abort();
    expect(shell.sendShellAction("lab", "/quit", token)).toBe(false);
    expect(channel.write).not.toHaveBeenCalledWith("/quit\r");
  },
);
test("streams split UTF-8 output and records the router side only", async () => {
  const channel = channelFixture();
  const dir = mkdtempSync(join(tmpdir(), "term-stream-"));
  shell.setRecordingDir(dir);
  try {
    const abort = new AbortController();
    const res = await shell.openShell("lab", { cols: 999, rows: -1 }, abort.signal);
    const id = res.headers.get("x-shell-id")!;
    expect(ssh.shell).toHaveBeenCalledWith({ term: "xterm-256color", cols: 500, rows: 30 });
    expect(shell.shellResize(id, 80, 40)).toBe(true);
    expect(channel.setWindow).toHaveBeenCalledWith(40, 80, 0, 0);
    expect(shell.shellInput(id, "private")).toBe(true);
    expect(channel.write).toHaveBeenCalledWith("private");
    const msg = Buffer.from("سلام");
    channel.emit("data", msg.subarray(0, 1));
    channel.emit("data", msg.subarray(1));
    channel.stderr.emit("data", Buffer.from("!"));
    abort.abort();
    channel.emit("close");
    expect(await res.text()).toBe("سلام!");
    expect(ssh.disconnect).toHaveBeenCalledOnce();
    expect(shell.shellInput(id, "x")).toBe(false);
    expect(shell.shellResize(id, 1, 1)).toBe(false);
    await vi.waitFor(() => {
      const cast = shell.readRecording(shell.listRecordings()[0]!.id)!;
      expect(cast).toContain("سلام");
      expect(cast).toContain('"o","!"');
      expect(cast).not.toContain("private");
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("input resets the idle timeout and an expired session cannot be closed twice", async () => {
  vi.useFakeTimers();
  const channel = channelFixture();
  const res = await shell.openShell("lab", {}, new AbortController().signal);
  const id = res.headers.get("x-shell-id")!;
  vi.advanceTimersByTime(29 * 60000);
  shell.shellInput(id, "a");
  vi.advanceTimersByTime(60000);
  expect(channel.close).not.toHaveBeenCalled();
  vi.advanceTimersByTime(29 * 60000);
  expect(channel.close).toHaveBeenCalledOnce();
  expect(shell.closeShell(id)).toBe(false);
});
test("reports connection and PTY failures and releases a connected client", async () => {
  const open = () => shell.openShell("lab", {}, new AbortController().signal);
  ssh.connect.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  ssh.shell.mockRejectedValueOnce(new Error("no PTY"));
  expect((await open()).status).toBe(502);
  expect(await (await open()).json()).toMatchObject({ error: expect.stringContaining("no PTY") });
  expect(ssh.disconnect).toHaveBeenCalledOnce();
});
