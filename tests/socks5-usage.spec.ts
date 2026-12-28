import { Readable } from "node:stream";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../src/config";
import { setConfig } from "../src/core/runtime";
import { getSocks5UsageSnapshot } from "../src/socks5/usage";

const { details, mount, directory, sftp, access } = vi.hoisted(() => ({
  details: vi.fn(),
  mount: vi.fn(),
  directory: vi.fn(),
  sftp: vi.fn(),
  access: vi.fn(),
}));
vi.mock("../src/tools/container", () => ({
  containerTools: [{ name: "get_container", handler: details }],
}));
vi.mock("../src/socks5/access", async (original) => ({
  ...(await original<typeof import("../src/socks5/access")>()),
  verifiedDirectoryEntries: directory,
  verifySocksMount: mount,
}));
vi.mock("../src/core/connector", () => ({ withDeviceSftp: sftp }));
vi.mock("../src/core/scoped-access", () => ({ assertDeviceAccess: access }));
const current = {
  version: 1,
  epoch: "a".repeat(32),
  sampledAt: 1700000000000,
  users: [
    { username: "Å", uploadBytes: 42, downloadBytes: 87, connections: 3, activeConnections: 1 },
  ],
};
const stream = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  current.sampledAt = Date.now();
  setConfig(
    MikrotikConfigSchema.parse({
      defaultDevice: "home",
      devices: {
        home: {
          socks5: {
            containerName: "gate",
            publicHost: "proxy.example",
            publicPort: 1080,
            accessDirectory: "/disk/policy",
          },
        },
      },
    }),
  );
  details.mockResolvedValue('CONTAINER *1:\n\nFlags: R - RUNNING\n0 R name="gate"');
  mount.mockResolvedValue(undefined);
  stream.mockImplementation(() => Readable.from([Buffer.from(JSON.stringify(current))]));
  sftp.mockImplementation((_name, _mode, cb) => cb({ createReadStream: stream }));
  directory.mockResolvedValue([
    { filename: "usage-v1.json", attrs: { isFile: () => true, size: 220 } },
  ]);
});
test("reads only the configured accounting mount with exact case-sensitive names and cumulative counters", async () => {
  expect(await getSocks5UsageSnapshot("home")).toEqual({
    epoch: current.epoch,
    sampledAt: current.sampledAt,
    users: current.users,
    historyMaxAgeMs: 20 * 60_000,
  });
  expect(mount).toHaveBeenCalledWith(
    expect.objectContaining({ containerName: "gate" }),
    expect.anything(),
    "/run/socks-usage",
    "rw",
    "/disk/policy-usage",
  );
  expect(stream).toHaveBeenCalledWith("/disk/policy-usage/usage-v1.json", {
    end: 16 * 1024 * 1024,
  });
  expect(access).toHaveBeenCalledWith(["home"], "download_file", "READ");
});
test("reports a stopped counter source and enforces device scope before opening SFTP", async () => {
  details.mockResolvedValue('CONTAINER *1:\n\nFlags: S - STOPPED\n0 S name="gate"');
  await expect(getSocks5UsageSnapshot("home")).rejects.toThrow("not running");
  access.mockImplementation(() => {
    throw new Error("scope denied");
  });
  await expect(getSocks5UsageSnapshot("home")).rejects.toThrow("scope denied");
  expect(sftp).not.toHaveBeenCalled();
});
test("refuses symlinks, duplicate identities and invalid counter values", async () => {
  directory.mockResolvedValueOnce([
    { filename: "usage-v1.json", attrs: { isFile: () => false, size: 0 } },
  ]);
  await expect(getSocks5UsageSnapshot("home")).rejects.toThrow("not available");
  for (const users of [
    [...current.users, ...current.users],
    [{ ...current.users[0], activeConnections: 4 }],
    [{ ...current.users[0], uploadBytes: -1 }],
  ]) {
    stream.mockImplementationOnce(() =>
      Readable.from([Buffer.from(JSON.stringify({ ...current, users }))]),
    );
    await expect(getSocks5UsageSnapshot("home")).rejects.toThrow("malformed");
  }
});

test("an idle heartbeat is current for twenty minutes and a far-future clock is rejected", async () => {
  for (const offset of [-21, 6]) {
    stream.mockImplementationOnce(() =>
      Readable.from([
        Buffer.from(JSON.stringify({ ...current, sampledAt: Date.now() + offset * 60_000 })),
      ]),
    );
    await expect(getSocks5UsageSnapshot("home")).rejects.toThrow("current snapshot");
  }
  for (const offset of [-19, 4]) {
    stream.mockImplementationOnce(() =>
      Readable.from([
        Buffer.from(JSON.stringify({ ...current, sampledAt: Date.now() + offset * 60_000 })),
      ]),
    );
    await expect(getSocks5UsageSnapshot("home")).resolves.toHaveProperty("epoch", current.epoch);
  }
});

test("an installed minute-heartbeat gate rejects frozen usage even if its own control marker is stale", async () => {
  const now = Date.now();
  const marker = (mtime: number) => ({
    filename: "disconnect-v1",
    attrs: { isFile: () => true, size: 32, mtime },
  });
  const file = { filename: "usage-v1.json", attrs: { isFile: () => true, size: 220 } };
  for (const mtime of [now / 1000, (now - 120000) / 1000]) {
    directory.mockResolvedValueOnce([file, marker(mtime)]);
    stream.mockImplementationOnce(() =>
      Readable.from([Buffer.from(JSON.stringify({ ...current, sampledAt: now - 91_000 }))]),
    );
    await expect(getSocks5UsageSnapshot("home")).rejects.toThrow("current snapshot");
  }
  directory.mockResolvedValueOnce([file, marker((now - 120000) / 1000)]);
  expect(await getSocks5UsageSnapshot("home")).toMatchObject({ historyMaxAgeMs: 90_000 });
});

test("a healthchecked accounting container can publish a snapshot", async () => {
  details.mockResolvedValue('CONTAINER *1:\n\nFlags: H - HEALTHY\n0 H name="gate"');
  expect((await getSocks5UsageSnapshot("home")).epoch).toBe(current.epoch);
});
