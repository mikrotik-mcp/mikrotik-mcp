import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { atomicWrite } from "../../src/config-write";
import { getConfig, setConfig } from "../../src/core/runtime";
import { engineRoutes, engineVersion } from "../../src/observability/memory-engine";
import { closeMemoryStore, getMemoryStore } from "../../src/memory/accessor";

vi.mock("bun:sqlite", () => import("../_stubs/sqlite"));
vi.mock("../../src/config-write", () => ({ atomicWrite: vi.fn(), serializeConfig: () => "" }));
const original = getConfig();
beforeEach(() => {
  setConfig(
    MikrotikConfigSchema.parse({
      mcp: { semanticSearch: false },
      memory: { enabled: true, dbPath: ":memory:", engine: { mode: "lexical", downloads: false } },
    }),
  );
});
afterEach(() => {
  closeMemoryStore();
  setConfig(original);
  vi.clearAllMocks();
});
function request(path: string, data?: unknown, origin = "http://localhost") {
  const req = new Request(
    `http://localhost/${path}`,
    data
      ? {
          method: "POST",
          headers: { origin, "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {},
  );
  return engineRoutes(
    req,
    path.split("?")[0],
    (r) => r.json(),
    (body, status) => Response.json(body, { status }),
  );
}
it("rejects cross-origin saves, stale settings and disk failures without changing the engine", async () => {
  const before = getConfig();
  const update = { version: engineVersion(), engine: { ...before.memory.engine, diskMB: 512 } };
  const status = await (await request("health")).json();
  expect(status).toMatchObject({
    version: update.version,
    toolSearch: false,
    engine: { downloads: false },
  });
  expect((await request("engine", update, "https://other.example")).status).toBe(403);
  expect((await request("engine", { ...update, version: "0".repeat(64) })).status).toBe(409);
  expect(atomicWrite).not.toHaveBeenCalled();
  vi.mocked(atomicWrite).mockImplementationOnce(() => {
    throw new Error("disk full");
  });
  expect((await request("engine", update)).status).toBe(500);
  expect(getConfig()).toBe(before);
  expect(await (await request("engine", update)).json()).toMatchObject({ ok: true });
  expect(engineVersion()).not.toBe(update.version);
});
it("validates the offline model catalog and rejects invalid index control requests", async () => {
  expect(await (await request("models")).json()).toContainEqual(
    expect.objectContaining({ key: "mini" }),
  );
  for (const action of ["check", "install", "redownload"])
    expect((await request("models", { key: "mini", action })).status).toBe(403);
  expect((await request("models", { action: "cancel", key: "mini" })).status).toBe(409);
  expect((await request("models", { action: "release", key: "mini" })).status).toBe(200);
  expect((await request("models", { action: "install", key: "unknown" })).status).toBe(400);
  expect((await request("indexes", { action: "tools" })).status).toBe(409);
  expect((await request("indexes", { action: "deletePrevious", generationId: 1 })).status).toBe(
    400,
  );
  expect(
    (await request("indexes", { action: "deletePrevious", generationId: 1, confirm: true })).status,
  ).toBe(409);
});
it("returns the live journal and checks revisions before archiving", async () => {
  const store = await getMemoryStore();
  store.createEntities([{ name: "lab", entityType: "device" }]);
  const result = await request("journal", {
    entityName: "lab",
    requestId: "seed",
    items: [
      { type: "lesson", content: "Check uplink" },
      { type: "goal", content: "Audit capacity" },
    ],
  });
  expect(result.status).toBe(200);
  const journal = await (await request("journal")).json();
  expect(await (await request("lessons")).json()).toEqual(journal.lessons);
  expect(await (await request("duplicates")).json()).toEqual(journal.pairs);
  expect(await (await request("goals?entityName=lab")).text()).toContain("Audit capacity");
  expect(await (await request("archive")).json()).toEqual([]);
  expect((await request("archive", { preview: [{ id: 1, revision: 1 }] })).status).toBe(409);
  expect((await request("archive", { preview: [] })).status).toBe(200);
});
