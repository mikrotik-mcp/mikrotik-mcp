/// <reference types="node" />
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { manageProvider, providerList } from "../src/embeddings/providers";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { getConfig, setConfig } from "../src/core/runtime";
import { dimensions, embed, unit } from "../src/embeddings/runtime";
import { EngineSchema, validateProviders } from "../src/embeddings/settings";

const request = vi.fn();
let previous: ReturnType<typeof getConfig>;
beforeEach(() => {
  previous = getConfig();
  setConfig({
    ...previous,
    memory: {
      ...previous.memory,
      engine: EngineSchema.parse({
        profile: "openai",
        allowCloudMemory: true,
        toolProfile: "ollama",
      }),
    },
  });
  vi.stubEnv("OPENAI_API_KEY", "test-only");
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  request.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setConfig(previous);
});

function response(indices: unknown[]) {
  const data = indices.map((index) => ({
    index,
    embedding: Array.from({ length: dimensions("openai") }, (_, i) =>
      index === i ? 3 : 4 * (i === 2 ? 1 : 0),
    ),
  }));
  request.mockResolvedValueOnce(Response.json({ data }));
}

test("out of order provider rows keep their source text and normalize to unit length", async () => {
  response([1, 0]);
  const rows = await embed("openai", ["alpha", "beta"], "memory");
  expect(rows).toHaveLength(2);
  for (const [i, row] of rows.entries()) {
    expect(row[i]).toBeCloseTo(0.6);
    expect(row[1 - i]).toBe(0);
    expect(row[2]).toBeCloseTo(0.8);
  }
});

test.each([
  [0, 0],
  [1, 1],
  [-1, 0],
  [0, 2],
  [0, 1.5],
  [0, "1"],
  [undefined, 1],
])("reject untrustworthy batch indices %s and %s", async (a, b) => {
  response([a, b]);
  await expect(embed("openai", ["alpha", "beta"], "memory")).rejects.toThrow();
});
test("reject truncated batches from either provider", async () => {
  response([0]);
  await expect(embed("openai", ["alpha", "beta"], "memory")).rejects.toThrow();
  request.mockResolvedValueOnce(Response.json({ embeddings: [] }));
  await expect(embed("ollama", ["alpha"], "tools")).rejects.toThrow();
});
test("invalid dimensions, nonfinite components, zero and overflowing norms cannot enter the index", () => {
  for (const a of [
    [0, 0],
    [1],
    [Number.NaN, 1],
    [Infinity, 0],
    [Number.MAX_VALUE, Number.MAX_VALUE],
  ]) {
    expect(() => unit(a, 2)).toThrow();
  }
});
test("permission, credentials and content checks precede any outbound request", async () => {
  await expect(embed("openai", ["alpha"], "tools")).rejects.toThrow();
  await expect(embed("ollama", ["alpha"], "memory")).rejects.toThrow();
  await expect(embed("openai", ["alpha", "password=private"], "memory")).rejects.toThrow();
  vi.stubEnv("OPENAI_API_KEY", "");
  await expect(embed("openai", ["alpha"], "memory")).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

test("custom providers discover models, verify dimensions and keep authorization scoped", async () => {
  const dir = mkdtempSync(join(tmpdir(), "embedding-provider-"));
  const path = join(dir, "credentials.json");
  vi.stubEnv("MIKROTIK_EMBEDDING_PROVIDERS", path);
  try {
    const add = {
      action: "add",
      name: "Test",
      url: "https://example.test/v1/",
      key: "private-test-key",
    };
    for (const url of [
      "http://example.test/v1",
      "https://user:pass@example.test",
      "https://example.test/?key=x",
    ])
      await expect(manageProvider({ ...add, url }, () => [])).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(Response.json({ data: [{ id: "sample" }] }));
    const preview = await manageProvider(
      { action: "discover", url: add.url, key: add.key },
      () => [],
    );
    expect(preview).toMatchObject({ models: ["sample"] });
    expect(JSON.stringify(preview)).not.toContain(add.key);
    expect(providerList()).toEqual([]);
    request.mockResolvedValueOnce(
      Response.json({ data: [{ id: "sample" }, { id: "sample" }, { id: "chat" }] }),
    );
    const result = await manageProvider(add, () => []);
    expect(result.providers[0].models).toEqual(["chat", "sample"]);
    expect(JSON.stringify(result)).not.toContain(add.key);
    expect(request).toHaveBeenCalledWith(
      "https://example.test/v1/models",
      expect.objectContaining({
        redirect: "error",
        headers: expect.objectContaining({ authorization: "Bearer private-test-key" }),
      }),
    );
    const verify = { action: "verify", id: result.id, model: "sample" };
    request.mockResolvedValueOnce(Response.json({ data: [{ index: 0, embedding: [0, 0] }] }));
    await expect(manageProvider(verify, () => [])).rejects.toThrow();
    request.mockResolvedValueOnce(Response.json({ data: [{ index: 0, embedding: [0, 1] }] }));
    const { profile } = await manageProvider(verify, () => []);
    expect(profile).toMatch(/^custom:/);
    if (!profile) throw new Error("Missing profile");
    expect(dimensions(profile)).toBe(2);
    expect(JSON.stringify(providerList())).not.toContain(add.key);
    const engine = EngineSchema.parse({ profile, toolProfile: profile, allowCloudMemory: true });
    expect(() => validateProviders(engine)).toThrow();
    setConfig({ ...previous, memory: { ...previous.memory, engine } });
    request.mockClear();
    await expect(embed(profile, ["alpha"], "tools")).rejects.toThrow();
    await expect(embed(profile, ["password=private"], "memory")).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(
      Response.json({
        data: [
          { index: 1, embedding: [0, 2] },
          { index: 0, embedding: [1, 0] },
        ],
      }),
    );
    const vectors = await embed(profile, ["a", "b"], "memory");
    expect(vectors.map((v) => Array.from(v))).toEqual([
      [1, 0],
      [0, 1],
    ]);
    const remove = { action: "remove", id: result.id };
    await expect(manageProvider(remove, () => [profile])).rejects.toThrow();
    await manageProvider(remove, () => []);
    await expect(embed(profile, ["a"], "memory")).rejects.toThrow();
    expect(providerList()).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("refreshing providers rejects duplicate endpoints, removed providers and unavailable services", async () => {
  const dir = mkdtempSync(join(tmpdir(), "provider-refresh-"));
  vi.stubEnv("MIKROTIK_EMBEDDING_PROVIDERS", join(dir, "test.json"));
  try {
    const manage = (args: object) => manageProvider(args, () => []);
    const add = { action: "add", name: "Acme", url: "https://example.test/v1", key: "test" };
    expect(providerList()).toEqual([]);
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(manage(add)).rejects.toThrow("unavailable");
    const discover = () =>
      request.mockResolvedValueOnce(Response.json({ data: [{ id: "sample" }] }));
    discover();
    const { id } = await manage(add);
    discover();
    await expect(manage(add)).rejects.toThrow("Duplicate");
    await expect(manage({ action: "verify", id, model: "wrong" })).rejects.toThrow("Unknown model");
    discover();
    expect((await manage({ action: "refresh", id })).providers).toHaveLength(1);
    for (let i = 0; i < 2; i++) {
      request.mockResolvedValueOnce(Response.json({ data: [{ index: 0, embedding: [1, 0] }] }));
      expect(
        (await manage({ action: "verify", id, model: "sample" })).providers[0]?.verified,
      ).toHaveLength(1);
    }
    await manage({ action: "remove", id });
    await expect(manage({ action: "refresh", id })).rejects.toThrow("Missing provider");
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(embed("openai", ["test"], "memory")).rejects.toThrow("service unavailable");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
