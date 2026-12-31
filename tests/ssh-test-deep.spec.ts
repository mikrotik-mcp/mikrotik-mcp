import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { sshTestTools } from "../src/tools/ssh-test";

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  run: vi.fn(),
  disconnect: vi.fn(),
  options: [] as unknown[],
  getDevice: vi.fn(),
  resolveName: vi.fn(),
  resolveJump: vi.fn(),
  sshOptions: vi.fn(),
  command: vi.fn(),
}));
vi.mock("../src/ssh/client", () => ({
  MikroTikSSHClient: class {
    lastError = "refused";
    constructor(options: unknown) {
      mocks.options.push(options);
    }
    connect = mocks.connect;
    run = mocks.run;
    disconnect = mocks.disconnect;
  },
}));
vi.mock("../src/core/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/runtime")>()),
  getDevice: mocks.getDevice,
  resolveDeviceName: mocks.resolveName,
}));
vi.mock("../src/core/transport", () => ({
  resolveJump: mocks.resolveJump,
  sshOptionsOf: mocks.sshOptions,
}));
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({ version: { major: 7, minor: 26 } }),
}));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: mocks.command }));
const ctx = { device: "lab", info: vi.fn() };
function call(name: string, args: Record<string, unknown> = {}) {
  const tool = sshTestTools.find((item) => item.name === name);
  if (!tool) throw new Error(name);
  return tool.handler(args as never, ctx as never);
}
beforeEach(() => {
  for (const mock of Object.values(mocks)) if (typeof mock === "function") mock.mockReset();
  mocks.options.length = 0;
  mocks.resolveName.mockReturnValue("lab");
  mocks.getDevice.mockReturnValue({ host: "192.0.2.1", port: 2222, timeoutMs: 30_000 });
  mocks.sshOptions.mockReturnValue({ host: "192.0.2.1", port: 2222 });
  mocks.resolveJump.mockReturnValue(undefined);
});

test("configured MAC-Telnet device never opens SSH", async () => {
  mocks.getDevice.mockReturnValue({ mac: "00:11:22:33:44:55" });
  expect(await call("test_ssh_to_device")).toContain("MAC-Telnet device");
  expect(mocks.connect).not.toHaveBeenCalled();
});

test("configured SSH probe caps timeout, reports identity, and disconnects", async () => {
  mocks.connect.mockResolvedValue(true);
  mocks.run.mockResolvedValue("name: lab-router");
  expect(await call("test_ssh_to_device")).toContain("identity: lab-router");
  expect(mocks.options[0]).toMatchObject({ host: "192.0.2.1", timeoutMs: 10_000 });
  expect(mocks.run).toHaveBeenCalledWith("/system identity print");
  expect(mocks.disconnect).toHaveBeenCalledOnce();
});

test("ad-hoc probe reports auth failure and command failure while always disconnecting", async () => {
  mocks.connect.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  mocks.run.mockRejectedValueOnce(new Error("exec denied"));
  const args = {
    host: "192.0.2.8",
    port: 2200,
    username: "operator",
    key_path: "/fixture/key",
    command: "/system identity print",
  };
  expect(await call("test_ssh_to_host", args)).toContain("could not connect/authenticate: refused");
  expect(await call("test_ssh_to_host", args)).toContain("exec denied");
  expect(mocks.options[0]).toMatchObject({
    host: "192.0.2.8",
    port: 2200,
    username: "operator",
    keyFilename: "/fixture/key",
  });
  expect(mocks.disconnect).toHaveBeenCalledTimes(2);
});

test("router-originated probe builds ssh-exec and distinguishes empty output", async () => {
  mocks.command.mockResolvedValueOnce("  ").mockResolvedValueOnce("0\r\nname=remote\n");
  const args = { host: "192.0.2.9", port: 22, user: "operator", command: "/system identity print" };
  expect(await call("test_ssh_from_device", args)).toContain("no output");
  expect(await call("test_ssh_from_device", args)).toContain("name=remote");
  expect(mocks.command.mock.calls[0][0]).toContain(
    '/system ssh-exec address=192.0.2.9 port=22 user=operator command="/system identity print"',
  );
  expect(mocks.connect).not.toHaveBeenCalled();
});

const outbound = sshTestTools.find((t) => t.name === "test_ssh_from_device")!;
const check = async (input: Record<string, unknown>) =>
  call(outbound.name, z.object(outbound.inputSchema!).parse({ user: "operator", ...input }));
const address = "192.0.2.2";
const fp = `SHA256:${"A".repeat(43)}`;
const terminalReply = (body: string, complete = true) =>
  mocks.command.mockImplementationOnce(async (_cmd, _ctx, { sshPtyEnd: end }) => {
    const start = end.replace(/-end$/, "-begin");
    const tail = complete ? `${end}\r\nprivate prompt` : "";
    return `private banner\r\n\u001B[9999B${start}\r\n\u001B7\u001B8${body}\r\r\n${tail}`;
  });
test("RoMON SSH uses the exact ID, shared host pin and no IP-only switches", async () => {
  const request = {
    address: "02:00:AA:bb:00:01",
    operation: "romon-ssh",
    expected_fingerprint: fp,
  };
  for (const arg of [
    { address },
    { address: "00:00:00:00:00:00" },
    { address: "01:00:00:00:00:01" },
    { address: "02:00:00:00:00:01%lan" },
    { port: 22 },
    { src_address: address },
    { vrf: "main" },
    { known_hosts_ignore: false },
    { as_value: true },
    { password: "secret" },
  ])
    expect(await check({ ...request, ...arg })).toMatch(/^Error:/);
  expect(mocks.command).not.toHaveBeenCalled();
  terminalReply("name: labpeer\r\nWelcome back!");
  expect(await check(request)).toContain("RoMON 02:00:AA:bb:00:01 (user operator)");
  const raw = mocks.command.mock.calls[0][0];
  expect(raw).toContain("/tool romon get enabled");
  expect(raw).toContain("host=:: and fingerprint=");
  expect(raw).toContain(
    '/tool romon ssh address=02:00:AA:bb:00:01 user=operator command="/system identity print"',
  );
  expect(raw).not.toMatch(/ port=|known-hosts-ignore|as-value|\/system ssh/);
  terminalReply("host key not trusted: private", false);
  expect(await check(request)).toMatch(/^Error: RoMON host key not trusted/);
  terminalReply("guard");
  expect(await check(request)).toContain("SSH was not run");
});
test("ssh accepts only a complete terminal response and checks errors after return", async () => {
  const request = { address, operation: "ssh", expected_fingerprint: fp };
  for (const arg of [{ password: "secret" }, { known_hosts_ignore: false }, { as_value: false }])
    expect(await check({ ...request, ...arg })).toContain("require ssh-exec");
  expect(mocks.command).not.toHaveBeenCalled();
  terminalReply("name: labpeer\r\r\nWelcome back!");
  const out = await check(request);
  expect(out).toContain("exit code unavailable");
  expect(out).toMatch(/name: labpeer$/);
  expect(out).not.toContain("private");
  const raw = mocks.command.mock.calls[0][0];
  expect(raw).toContain(
    '/system ssh address=192.0.2.2 port=22 user=operator command="/system identity print"',
  );
  expect(raw).toContain(`fingerprint=${fp}`);
  expect(raw).not.toMatch(/known-hosts-ignore|as-value/);
  terminalReply("input does not match any value of value-name\r\nWelcome back!");
  expect(await check(request)).toMatch(/^Error: Remote SSH/);
  for (const body of ["guard", "Welcome back!", "no return"]) {
    terminalReply(body);
    expect(await check(request)).toMatch(/^Error:/);
  }
  terminalReply("name: labpeer\r\nWelcome back!", false);
  expect(await check(request)).toContain("unconfirmed");
});
test("ssh-exec checks the actual route, pin and destination file before sending", async () => {
  mocks.command
    .mockResolvedValueOnce("0\r\n")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1");
  expect(
    await check({
      address,
      vrf: "blue",
      src_address: "192.0.2.1",
      password: "secret",
      expected_fingerprint: `${fp}=`,
      output_to_file: "usb/test.txt",
      as_value: true,
    }),
  ).toBe('{"exit-code":0,"output":""}');
  const raw = mocks.command.mock.calls[0][0];
  for (const part of [
    '/ip vrf find where name="blue"',
    "known-hosts-validation]=true",
    "known-hosts-trusted-subnets]]=0",
    `host=192.0.2.2 and fingerprint=${fp}`,
    "name=usb and (type=directory or type=disk)",
    "name=usb/test.txt]]=0",
    "src-address=192.0.2.1 vrf=blue known-hosts-ignore=no password=secret output-to-file=usb/test.txt as-value",
  ])
    expect(raw).toContain(part);
  expect(raw).not.toContain(`${fp}=`);
  const lookup =
    "/file print count-only where name=usb/test.txt and type!=directory and type!=disk";
  expect(mocks.command.mock.calls.slice(1).map(([cmd]) => cmd)).toEqual([lookup, lookup]);
});
test("ssh-exec distinguishes router output errors from the shell exit code", async () => {
  mocks.command
    .mockResolvedValueOnce("0\r\ninput does not match any value of value-name")
    .mockResolvedValueOnce("1\nother")
    .mockResolvedValueOnce("0\r\nname: labpeer\r\n")
    .mockRejectedValueOnce(new Error("private diagnostic"));
  for (const code of [0, 1])
    expect(await check({ address })).toContain(`failed (exit-code ${code})`);
  expect(await check({ address: "fe80::2%guest LAN", as_value: true })).toBe(
    '{"exit-code":0,"output":"name: labpeer"}',
  );
  expect(mocks.command.mock.calls[2][0]).toContain('/interface find where name="guest LAN"');
  expect(await check({ address })).toMatch(/^Error: SSH result unconfirmed/);
});
test("ssh-exec refuses ambiguous or unverified inputs without connecting", async () => {
  for (const bad of [
    {},
    { address, host: "192.0.2.3" },
    { address, src_address: "::1" },
    { address: "fe80::2" },
    { address: "192.0.2.2%lan" },
    { address: "::1%lan%wan" },
    { address, password: "secret" },
    { host: "router.test", expected_fingerprint: fp },
  ])
    expect(await check(bad)).toMatch(/^Error:/);
  for (const bad of [
    { known_hosts_ignore: true },
    { output_to_file: "../test" },
    { output_to_file: "payload.auto.rsc" },
    { src_address: "invalid" },
    { port: 65536 },
  ])
    await expect(check({ address, ...bad })).rejects.toThrow();
  expect(mocks.command).not.toHaveBeenCalled();
});
