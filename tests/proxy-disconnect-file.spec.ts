import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { setConfig } from "../src/core/runtime";
import { MikrotikConfigSchema } from "../src/config";
import { disconnectFileSessions } from "../src/core/proxy-disconnect-file";
const { access, mount, entries, sftp } = vi.hoisted(() => ({
  access: vi.fn(),
  mount: vi.fn(),
  entries: vi.fn(),
  sftp: vi.fn(),
}));
vi.mock("../src/core/connector", () => ({ withDeviceSftp: sftp }));
vi.mock("../src/core/scoped-access", () => ({ assertDeviceAccess: access }));
vi.mock("../src/core/proxy-files", async (original) => ({
  ...(await original<typeof import("../src/core/proxy-files")>()),
  verifyProxyMount: mount,
  verifiedDirectoryEntries: entries,
}));
const boot = "a".repeat(32);
const agent = {
  writeFile: vi.fn(),
  rename: vi.fn(),
  lstat: vi.fn(),
  read: vi.fn(),
  unlink: vi.fn(),
};
beforeEach(() => {
  vi.resetAllMocks();
  setConfig(
    MikrotikConfigSchema.parse({
      defaultDevice: "r",
      devices: {
        r: {
          socks5: {
            containerName: "gate",
            publicHost: "relay.example",
            publicPort: 1080,
            accessDirectory: "/disk/policy",
          },
        },
      },
    }),
  );
  entries.mockResolvedValue([
    {
      filename: "disconnect-v1",
      attrs: { isFile: () => true, size: 32, mtime: Math.floor(Date.now() / 1000) },
    },
  ]);
  sftp.mockImplementation((_device, _mode, cb) => cb({ ...agent, createReadStream: agent.read }));
  agent.read.mockImplementation(() => Readable.from([Buffer.from(boot)]));
  agent.writeFile.mockImplementation((_p, _b, _o, cb) => cb());
  agent.rename.mockImplementation((_a, _b, cb) => cb());
  agent.lstat.mockImplementation((_p, cb) =>
    cb(Object.assign(new Error("not found"), { code: 2 })),
  );
  agent.unlink.mockImplementation((_p, cb) => cb());
});
test("stages one account digest bound to the current process and confirms only an acknowledged command", async () => {
  await disconnectFileSessions("r", "socks5", "Username جای");
  expect(mount).toHaveBeenCalledWith(
    "gate",
    expect.anything(),
    "/run/socks-usage",
    "rw",
    "/disk/policy-usage",
  );
  const [tmp, path] = agent.rename.mock.calls[0];
  const digest = createHash("sha256").update("Username جای").digest("hex");
  expect(tmp).toMatch(/^\/disk\/policy-usage\/\.disconnect-[a-f\d]{32}$/);
  expect(path.endsWith(`-${digest}`)).toBe(true);
  expect(agent.writeFile).toHaveBeenCalledWith(
    tmp,
    boot,
    { flag: "wx", mode: 0o644 },
    expect.any(Function),
  );
  expect(agent.lstat).toHaveBeenCalledWith(path, expect.any(Function));
  // Absence alone is ambiguous if the container was replaced during the request.
  agent.read
    .mockImplementationOnce(() => Readable.from([Buffer.from(boot)]))
    .mockImplementationOnce(() => Readable.from([Buffer.from("b".repeat(32))]));
  await expect(disconnectFileSessions("r", "socks5", "Username جای")).rejects.toThrow("restarted");
});
test("rejects a stale/symlink control heartbeat and scope denial without publishing anything", async () => {
  for (const attrs of [
    { isFile: () => false, mtime: Date.now() / 1000 },
    { isFile: () => true, mtime: Date.now() / 1000 - 95 },
  ]) {
    entries.mockResolvedValueOnce([{ filename: "disconnect-v1", attrs: { ...attrs, size: 32 } }]);
    await expect(disconnectFileSessions("r", "socks5", "u")).rejects.toThrow("advertise");
  }
  access.mockImplementation(() => {
    throw new Error("forbidden");
  });
  await expect(disconnectFileSessions("r", "socks5", "u")).rejects.toThrow("scope");
  expect(agent.writeFile).not.toHaveBeenCalled();
});
