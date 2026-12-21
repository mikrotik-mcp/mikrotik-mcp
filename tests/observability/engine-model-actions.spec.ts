import { test, vi, expect, beforeEach, afterEach } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { getConfig, setConfig } from "../../src/core/runtime";
import { engineRoutes } from "../../src/observability/memory-engine";
const mocks = vi.hoisted(() => ({
  model: { installed: false, removing: false, job: { status: "idle", error: "failed" } },
  local: vi.fn(),
  start: vi.fn(),
  tools: vi.fn(),
  provider: vi.fn(),
}));
vi.mock("../../src/embeddings/providers", async (orig) => ({
  ...(await orig<object>()),
  manageProvider: mocks.provider,
}));
vi.mock("../../src/embeddings/runtime", async (orig) => ({
  ...(await orig<object>()),
  catalog: () => ["mini", "rerank"].map((key) => ({ key, ...mocks.model })),
  settings: () => ({ downloads: true, profile: "mini", toolProfile: "mini" }),
  cancelInstall: () => true,
  install: vi.fn(async () => {}),
  removeModel: vi.fn(),
  local: mocks.local,
}));
vi.mock("../../src/embeddings/startup", () => ({ bootId: "fixture", allowToolCalls: vi.fn() }));
vi.mock("../../src/embeddings/versions", () => ({
  checkRevision: vi.fn(),
  revisionCheck: () => "current",
}));
vi.mock("../../src/core/tool-semantic", () => ({
  toolIndexStatus: () => ({ profile: "mini" }),
  resetSemanticIndex: vi.fn(),
  startSemanticIndex: mocks.tools,
}));
vi.mock("../../src/tools/tool-gateway", () => ({ semanticDocs: async () => [] }));
vi.mock("../../src/memory/accessor", () => ({
  getMemoryStore: async () => ({
    index: { start: mocks.start, status: () => ({ ok: true }), deletePrevious: () => true },
    journal: { resolve: () => ({ ok: true }), image: async () => ({ ok: true }) },
  }),
}));
const original = getConfig();
beforeEach(() => {
  setConfig(
    MikrotikConfigSchema.parse({
      mcp: { semanticSearch: false },
      memory: { enabled: true, dbPath: ":memory:" },
    }),
  );
  mocks.model.installed = false;
  mocks.model.removing = false;
  mocks.model.job.status = "idle";
});
afterEach(() => setConfig(original));
const post = (route: string, data: object) =>
  engineRoutes(
    new Request(`http://localhost/${route}`, {
      method: "POST",
      headers: { origin: "http://localhost", "content-type": "application/json" },
      body: JSON.stringify(data),
    }),
    route,
    (r) => r.json(),
    (body, status) => Response.json(body, { status }),
  );
const model = (action: string, key = "mini") => post("models", { action, key });
test("model transfers respect locks, reject duplicate installs and allow cancellation", async () => {
  expect((await model("check")).status).toBe(200);
  expect((await post("models", { action: "check" })).status).toBe(200);
  mocks.model.removing = true;
  expect((await model("install")).status).toBe(409);
  mocks.model.removing = false;
  mocks.model.job.status = "running";
  for (const action of ["remove", "install"]) expect((await model(action)).status).toBe(409);
  expect((await model("cancel")).status).toBe(200);
  mocks.model.job.status = "failed";
  expect((await model("install")).status).toBe(409);
  mocks.model.job.status = "idle";
  expect((await model("import")).status).toBe(202);
  expect(mocks.start).toHaveBeenCalled();
  mocks.model.installed = true;
  expect((await model("install")).status).toBe(409);
  expect((await model("redownload")).status).toBe(202);
  for (const key of ["mini", "rerank"]) expect((await model("remove", key)).status).toBe(200);
});
test("model smoke test checks finite dimensions and reports resource conflicts", async () => {
  for (const key of ["mini", "rerank"]) {
    mocks.local.mockResolvedValueOnce([[1, 2]]);
    expect(await (await model("test", key)).json()).toMatchObject({ dimensions: 2 });
  }
  for (const row of [[], [Number.NaN]]) {
    mocks.local.mockResolvedValueOnce([row]);
    expect((await model("test")).status).toBe(400);
  }
  for (const error of ["Model busy", "Model memory budget exceeded", "stale revision"]) {
    mocks.local.mockRejectedValueOnce(new Error(error));
    expect((await model("test")).status).toBe(409);
  }
});
test("provider failures are sanitized and disabled memory refuses journal actions", async () => {
  for (const e of [new Error("Provider in use"), "private", new Error("private")]) {
    mocks.provider.mockRejectedValueOnce(e);
    const res = await post("providers", {});
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("private");
  }
  expect((await post("indexes", { action: "continue", bootId: "fixture" })).status).toBe(200);
  expect(
    (await post("indexes", { action: "deletePrevious", generationId: 1, confirm: true })).status,
  ).toBe(200);
  for (const path of ["images", "duplicates"]) expect((await post(path, {})).status).toBe(200);
  setConfig(
    MikrotikConfigSchema.parse({ mcp: { semanticSearch: true }, memory: { enabled: false } }),
  );
  expect((await post("indexes", { action: "tools" })).status).toBe(202);
  expect((await post("images", {})).status).toBe(503);
});
