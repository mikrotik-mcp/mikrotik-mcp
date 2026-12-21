import { test, vi, expect } from "vite-plus/test";
import { publishWhatsAppResource } from "../src/proxy-portal/whatsapp-resource";
const state = vi.hoisted(() => ({
  sftp: vi.fn(),
  rows: vi.fn(),
  entries: vi.fn(),
  status: vi.fn(),
}));
vi.mock("../src/core/runtime", () => {
  const target = { whatsapp: { accessDirectory: "/grants", containerName: "relay" } };
  return { getDevice: (name: string) => (name === "edge" ? target : {}) };
});
vi.mock("../src/core/scoped-access", () => ({ assertDeviceAccess: vi.fn() }));
vi.mock("../src/core/connector", () => ({ withDeviceSftp: state.sftp }));
vi.mock("../src/core/proxy-files", () => ({
  verifyProxyMount: vi.fn(),
  verifiedDirectoryEntries: state.entries,
  readProxyRows: state.rows,
}));
vi.mock("../src/observability/proxy-service", () => ({ readProxyContainer: state.status }));
test("relay publishes grants atomically, enforces ownership and rejects unverified relay markers", async () => {
  const files = new Map([
    ["/disk/relay/run/portal-resource-grants-v1", "1\n"],
    ["/disk/relay/run/whatsapp-chat.pem", "cert"],
    ["/disk/relay/run/whatsapp-portal.ready", "ok"],
    ["/grants/policy-v1", "1"],
  ]);
  type Done = (e?: Error) => void;
  const session = {
    createReadStream: (path: string) => [files.get(path)],
    unlink: (path: string, done: Done) => {
      files.delete(path);
      done();
    },
    writeFile: (path: string, value: string, _options: unknown, done: Done) => {
      files.set(path, value);
      done();
    },
    rename: (path: string, to: string, done: Done) => {
      files.set(to, files.get(path)!);
      files.delete(path);
      done();
    },
  };
  state.rows.mockResolvedValue([{ "root-dir": "disk/relay" }]);
  state.status.mockResolvedValue({ state: "running" });
  state.sftp.mockImplementation(
    async (_device: string, _mode: string, fn: (s: typeof session) => Promise<void>) => fn(session),
  );
  state.entries.mockImplementation(async (_s: unknown, dir: string) =>
    [...files]
      .filter(([key]) => key.startsWith(`${dir}/`))
      .map(([key, v]) => ({
        filename: key.split("/").at(-1),
        attrs: { isFile: () => true, size: v.length, mtime: 10 },
      })),
  );
  const id = crypto.randomUUID(),
    path = `/grants/resource-${id}`;
  const publish = (user = "a", enable = true) => publishWhatsAppResource("edge", user, id, enable);
  await expect(publishWhatsAppResource("edge", "a", "bad", true)).rejects.toMatchObject({
    status: 400,
  });
  await expect(publishWhatsAppResource("other", "a", id, true)).rejects.toMatchObject({
    status: 409,
  });
  await publish();
  expect(files.get(path)).toHaveLength(64);
  await publish();
  await expect(publish("b", false)).rejects.toThrow("owner");
  expect(files.size).toBe(5);
  await publish("a", false);
  expect(files.has(path)).toBe(false);
  await publish("a", false);
  state.rows.mockResolvedValueOnce([{ "root-dir": ".." }]);
  await expect(publish()).rejects.toThrow("Start");
  files.delete("/grants/policy-v1");
  await expect(publish()).rejects.toThrow("volume");
  files.set("/disk/relay/run/portal-resource-grants-v1", "2\n");
  await expect(publish()).rejects.toThrow("Unsupported");
  files.delete("/disk/relay/run/portal-resource-grants-v1");
  await expect(publish()).rejects.toThrow("support");
});
