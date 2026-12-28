import { beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig, getConfig } from "../../src/core/runtime";
import { memoryRoutes } from "../../src/observability/memory-routes";
import { getMemoryStore, installMemoryStore } from "../../src/memory/accessor";
import { openMemoryStore } from "../../src/memory/store";
import { executeMikrotikCommand } from "../../src/core/connector";
import { atomicWrite } from "../../src/config-write";

vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
vi.mock("../../src/memory/accessor", () => ({
  getMemoryStore: vi.fn(),
  installMemoryStore: vi.fn(),
  closeMemoryStore: vi.fn(),
}));
vi.mock("../../src/memory/store", () => ({ openMemoryStore: vi.fn() }));
vi.mock("../../src/config-write", () => ({ atomicWrite: vi.fn(), serializeConfig: () => "{}" }));
const store = {
  dependencies: { targets: vi.fn(() => ["192.0.2.1"]) },
  facts: vi.fn(() => ({ items: [], total: 0 })),
  remember: vi.fn(() => ({ id: 1 })),
  revise: vi.fn(() => ({ id: 1 })),
  stats: vi.fn(() => ({})),
  scope: vi.fn(() => ({ entityName: "policy", scope: "device", revision: 0, members: [] })),
  setScope: vi.fn(() => ({ entityName: "policy", scope: "shared", revision: 1, members: [] })),
  close: vi.fn(),
};
beforeEach(() => {
  vi.clearAllMocks();
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { test: { host: "127.0.0.1" } },
      defaultDevice: "test",
      memory: { enabled: true, dbPath: ":memory:" },
    }),
  );
  vi.mocked(getMemoryStore).mockResolvedValue(store as never);
  vi.mocked(openMemoryStore).mockResolvedValue(store as never);
  vi.mocked(atomicWrite).mockImplementation(() => {});
});
test("scope routes validate and preserve explicit sharing intent and conflicts", async () => {
  expect((await request("scope?entityName=policy")).status).toBe(200);
  expect(store.scope).toHaveBeenCalledWith("policy");
  expect((await request("scope", { entityName: "policy", scope: "shared" })).status).toBe(400);
  expect(store.setScope).not.toHaveBeenCalled();
  expect(
    (
      await request("scope", {
        entityName: "policy",
        scope: "shared",
        expectedRevision: 0,
        confirmSharing: true,
      })
    ).status,
  ).toBe(200);
  expect(store.setScope).toHaveBeenCalledWith({
    entityName: "policy",
    scope: "shared",
    expectedRevision: 0,
    confirmSharing: true,
    members: [],
  });
  store.setScope.mockImplementationOnce(() => {
    throw new Error("Scope changed since you opened it");
  });
  expect(
    (await request("scope", { entityName: "policy", scope: "device", expectedRevision: 0 })).status,
  ).toBe(409);
  store.setScope.mockImplementationOnce(() => {
    throw new Error("Invalid scope: only groups can have members");
  });
  expect(
    (
      await request("scope", {
        entityName: "policy",
        scope: "shared",
        members: ["home"],
        expectedRevision: 1,
      })
    ).status,
  ).toBe(400);
});
async function request(path: string, data?: unknown, raw?: string) {
  const url = new URL(`http://localhost/api/memory/${path}`);
  return (await memoryRoutes(
    new Request(
      url,
      data === undefined && raw === undefined
        ? {}
        : {
            method: "POST",
            body: raw ?? JSON.stringify(data),
            headers: { "content-type": "application/json" },
          },
    ),
    url,
  ))!;
}
test("memory REST validates untrusted inputs, pagination and malformed JSON before mutation", async () => {
  expect(
    (await request("facts", { entityName: "router", content: "x", confidence: 12 })).status,
  ).toBe(400);
  expect((await request("facts", undefined, "{")).status).toBe(400);
  expect((await request("facts?limit=-1")).status).toBe(400);
  expect(store.remember).not.toHaveBeenCalled();
  expect((await request("facts?limit=12&state=review&entityName=test")).status).toBe(200);
  expect(store.facts).toHaveBeenCalledWith(
    expect.objectContaining({ limit: 12, state: "review", entityName: "test" }),
  );
  expect(
    (await request("facts", { entityName: "test", content: "Valid note", kind: "lesson" })).status,
  ).toBe(200);
  expect(store.remember).toHaveBeenCalledWith(
    expect.objectContaining({ source: "unspecified", confidence: 0.5 }),
  );
});
test("configuration is readable and re-enableable while memory is disabled", async () => {
  setConfig({ ...getConfig(), memory: { enabled: false, dbPath: ":memory:" } });
  expect((await (await request("config")).json()).enabled).toBe(false);
  expect(getMemoryStore).not.toHaveBeenCalled();
  expect((await request("facts")).status).toBe(503);
  expect((await request("config", { enabled: true })).status).toBe(200);
  expect(atomicWrite).toHaveBeenCalledOnce();
  expect(installMemoryStore).toHaveBeenCalledWith(store);
  expect(getConfig().memory.enabled).toBe(true);
});
test("failed persistence never publishes a new store or reports saved configuration", async () => {
  vi.mocked(atomicWrite).mockImplementation(() => {
    throw new Error("disk full");
  });
  expect((await request("config", { dbPath: "/tmp/isolated-memory-test.db" })).status).toBe(500);
  expect(getConfig().memory.dbPath).toBe(":memory:");
  expect(installMemoryStore).not.toHaveBeenCalled();
  expect(store.close).toHaveBeenCalledOnce();
});
test("revision conflict is surfaced as a conflict, not a successful write", async () => {
  store.revise.mockImplementationOnce(() => {
    throw new Error("Memory changed since you opened it. Refresh before editing.");
  });
  const response = await request("facts/revise", { id: 1, expectedRevision: 1, verified: true });
  expect(response.status).toBe(409);
  expect((await response.json()).error).toContain("Refresh");
});
test("broken storage does not hide settings and unchanged settings never replace the store", async () => {
  vi.mocked(getMemoryStore).mockRejectedValueOnce(new Error("cannot open database"));
  const config = await request("config");
  expect(config.status).toBe(200);
  expect(await config.json()).toMatchObject({ enabled: true, stats: null });
  expect((await request("config", { enabled: true, dbPath: ":memory:" })).status).toBe(200);
  expect(openMemoryStore).not.toHaveBeenCalled();
  expect(installMemoryStore).not.toHaveBeenCalled();
  expect(atomicWrite).not.toHaveBeenCalled();
});

test("live dependency checks bind to the exact device, project fixed read fields and fail closed", async () => {
  const path = "dependencies/reconcile";
  const check = { source: "routeros", from: "test", relationType: "uses_gateway" };
  for (const data of [
    { ...check, from: "unknown" },
    { ...check, targets: [] },
    { ...check, relationType: "constructor" },
    { ...check, relationType: "uses_gateway; /system reboot" },
  ]) {
    expect((await request(path, data)).status).toBe(400);
  }
  expect(executeMikrotikCommand).not.toHaveBeenCalled();
  vi.mocked(executeMikrotikCommand).mockResolvedValueOnce(
    "0 As dst-address=0.0.0.0/0 gateway=192.0.2.1 routing-table=main",
  );
  expect(await (await request(path, check)).json()).toMatchObject({
    status: "match",
    expected: ["192.0.2.1"],
  });
  expect(executeMikrotikCommand).toHaveBeenCalledWith(
    expect.stringMatching(/^\/ip route print .*active=yes routing-table=main$/),
    expect.objectContaining({ device: "test" }),
    expect.anything(),
  );
  vi.mocked(executeMikrotikCommand).mockResolvedValueOnce("failure: no permission");
  expect(
    await (await request(path, { ...check, relationType: "wireguard_peer" })).json(),
  ).toMatchObject({ status: "unknown" });
  expect(vi.mocked(executeMikrotikCommand).mock.calls.at(-1)?.[0]).toContain(
    "proplist=interface,public-key",
  );
  expect(store.dependencies.targets).toHaveBeenCalledTimes(1);
});
