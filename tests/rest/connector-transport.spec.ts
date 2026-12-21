import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { getConfig, setConfig } from "../../src/core/runtime";
import { createContext } from "../../src/core/context";
import { RestHttpError } from "../../src/rest/client";
import {
  executeMikrotikCommand,
  executeMikrotikJson,
  withDeviceSftp,
  uploadFileToDevice,
  downloadFileFromDevice,
} from "../../src/core/connector";
const m = vi.hoisted(() => ({
  connect: vi.fn(),
  dispatch: vi.fn(),
  disconnect: vi.fn(),
  ssh: vi.fn(),
  sftp: vi.fn(),
}));
vi.mock("../../src/core/connection-pool", () => ({ isPoolEnabled: () => true, runPooled: m.ssh }));
vi.mock("../../src/core/transport", async (original) => ({
  ...(await original<object>()),
  createRestClient: () => ({
    connect: m.connect,
    run: m.dispatch,
    runJson: m.dispatch,
    disconnect: m.disconnect,
  }),
}));
vi.mock("../../src/ssh/client", () => ({
  MikroTikSSHClient: class {
    connect = m.connect;
    disconnect = m.disconnect;
    runSftp = m.sftp;
    uploadFile = m.sftp;
    downloadFile = m.sftp;
  },
}));
const original = getConfig();
const command = "/ip address print";
beforeEach(() => {
  vi.resetAllMocks();
  m.connect.mockResolvedValue(true);
  m.ssh.mockResolvedValue("0 address=192.0.2.1");
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { rest: { host: "192.0.2.2", api: true }, mac: { mac: "02:00:00:00:00:01" } },
      defaultDevice: "rest",
    }),
  );
});
afterEach(() => setConfig(original));
test.each([executeMikrotikCommand, executeMikrotikJson])(
  "REST transports avoid replay after dispatch errors ($name)",
  async (execute) => {
    for (const error of [new RestHttpError(403, "denied", command), new Error("lost")]) {
      m.dispatch.mockRejectedValueOnce(error);
      const ctx = createContext();
      await expect(execute(command, ctx)).rejects.toThrow(/denied|lost/);
      expect(ctx.transport).toBe("rest");
    }
    expect(m.ssh).not.toHaveBeenCalled();
    expect(m.disconnect).toHaveBeenCalledTimes(2);
  },
);
test("JSON and text use REST directly when available", async () => {
  const ctx = createContext();
  m.dispatch
    .mockResolvedValueOnce("answer")
    .mockResolvedValueOnce({ enabled: true, count: 5, absent: null })
    .mockResolvedValueOnce(null);
  expect(await executeMikrotikCommand(command, ctx)).toBe("answer");
  expect((await executeMikrotikJson(command, ctx)).rows).toEqual([
    { "#": "0", enabled: "true", count: "5" },
  ]);
  expect((await executeMikrotikJson(command, ctx)).rows).toEqual([]);
  expect(ctx.transport).toBe("rest");
  expect(m.ssh).not.toHaveBeenCalled();
});
test.each(["probe", "menu"])(
  "missing REST %s can fall back to SSH for structured reads",
  async (failure) => {
    const ctx = createContext();
    m.connect.mockResolvedValue(failure !== "probe");
    m.dispatch.mockRejectedValue(new RestHttpError(404, "absent", command));
    expect((await executeMikrotikJson(command, ctx)).rows[0]?.address).toBe("192.0.2.1");
    expect(ctx.transport).toBe("ssh");
    expect(ctx.restFallback).toContain(failure === "probe" ? "probe" : "absent");
    expect(m.ssh).toHaveBeenCalledTimes(1);
  },
);
test("file transfers reject MAC-only devices and stop on failed SSH connections", async () => {
  for (const transfer of [
    (name: string) => downloadFileFromDevice(name, "a"),
    (name: string) => uploadFileToDevice(name, "a", Buffer.from("data")),
    (name: string) => withDeviceSftp(name, "read", async () => 1),
  ]) {
    await expect(transfer("mac")).rejects.toThrow(/MAC-Telnet|SSH/);
    m.connect.mockResolvedValueOnce(false);
    await expect(transfer("rest")).rejects.toThrow(/connect/);
    expect(m.sftp).not.toHaveBeenCalled();
  }
  await expect(
    executeMikrotikCommand("/log print follow", createContext(undefined, "mac"), { follow: true }),
  ).rejects.toThrow("Live logs require SSH");
  await withDeviceSftp("rest", "read", async () => 1);
  expect(m.sftp).toHaveBeenCalledOnce();
  expect(m.disconnect).toHaveBeenCalledOnce();
});
