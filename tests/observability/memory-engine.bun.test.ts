/// <reference types="bun" />
import { recordToolToMemory } from "../../src/memory/auto-record";
import { ready, embed } from "../../src/embeddings/runtime";
import { EngineSchema } from "../../src/embeddings/settings";
import { expect, test } from "bun:test";
import { getConfig, setConfig } from "../../src/core/runtime";
import { MikrotikConfigSchema } from "../../src/config";
import { engineVersion } from "../../src/observability/memory-engine";
import { memoryRoutes, closeMemoryStore } from "../../src/observability/memory-routes";
import { getMemoryStore } from "../../src/memory/accessor";

test("engine versions track memory settings independently of device credentials", () => {
  const before = getConfig();
  const configure = (password: string, enabled = true) => {
    setConfig(
      MikrotikConfigSchema.parse({
        devices: { edge: { host: "edge.test", password } },
        defaultDevice: "edge",
        memory: { enabled, dbPath: ":memory:" },
      }),
    );
    return engineVersion();
  };
  try {
    const version = configure("first-fixture");
    expect(configure("rotated-fixture")).toBe(version);
    expect(configure("rotated-fixture", false)).not.toBe(version);
  } finally {
    setConfig(before);
  }
});

test("dashboard separates model administration, scoped journal and versioned settings", async () => {
  const before = getConfig();
  const cfg = MikrotikConfigSchema.parse({
    devices: { edge: { host: "127.0.0.1", username: "lab", password: "fixture" } },
    defaultDevice: "edge",
    memory: { enabled: true, dbPath: ":memory:", engine: { mode: "lexical", downloads: false } },
  });
  setConfig(cfg);
  closeMemoryStore();
  const call = async (path: string, data?: unknown, origin = "http://localhost") => {
    const url = new URL(`/api/memory/${path}`, "http://localhost");
    const result = await memoryRoutes(
      new Request(
        url,
        data
          ? {
              method: "POST",
              headers: { origin, "Content-Type": "application/json" },
              body: JSON.stringify(data),
            }
          : {},
      ),
      url,
    );
    if (!result) throw new Error("Missing route");
    return result;
  };
  try {
    const state = (await (await call("engine")).json()) as {
      version: string;
      models: unknown[];
      engine: object;
    };
    expect(state.models).toHaveLength(6);
    expect((await call("engine", { engine: state.engine, version: "a".repeat(64) })).status).toBe(
      409,
    );
    expect(
      (await call("engine", { engine: { profile: "openai" }, version: state.version })).status,
    ).toBe(400);
    expect((await call("models", { key: "mini", action: "install" })).status).toBe(403);
    expect((await call("models", { key: "mini", action: "redownload" })).status).toBe(403);
    expect((await call("models", { action: "check" })).status).toBe(403);
    expect((await call("models", { key: "clip", action: "check" })).status).toBe(403);
    expect((await call("models", { action: "check", url: "https://example.com" })).status).toBe(
      400,
    );
    expect((await call("models", { key: "../other", action: "remove" })).status).toBe(400);
    expect((await call("indexes", { action: "pause" }, "https://outside.example")).status).toBe(
      403,
    );
    const deletion = { action: "deletePrevious", generationId: 1 };
    expect((await call("indexes", deletion)).status).toBe(400);
    expect((await call("indexes", { ...deletion, generationId: 0, confirm: true })).status).toBe(
      400,
    );
    expect((await call("indexes", { ...deletion, confirm: true })).status).toBe(409);
    expect((await call("indexes", { action: "pause" })).status).toBe(200);
    recordToolToMemory({
      tool: "get_system_identity",
      deviceScoped: true,
      isError: false,
      durationMs: 3,
    });
    await getMemoryStore();
    expect((await getMemoryStore()).readGraph().entities.map((x) => x.name)).toEqual(["edge"]);
    expect(
      (
        await call("journal", {
          requestId: "seed",
          entityName: "edge",
          items: [{ type: "goal", content: "Review WAN" }],
        })
      ).status,
    ).toBe(200);
    expect(await (await call("journal")).json()).toMatchObject({
      events: [{ entity: "edge", content: "Review WAN" }],
    });
    setConfig({ ...cfg, memory: { ...cfg.memory, enabled: false } });
    expect((await call("journal")).status).toBe(503);
    expect((await call("models")).status).toBe(200);
  } finally {
    closeMemoryStore();
    setConfig(before);
  }
});

test("an inactive generation cannot reuse permission to send memory or tool queries", async () => {
  const original = getConfig(),
    key = process.env.OPENAI_API_KEY;
  try {
    process.env.OPENAI_API_KEY = "test-only";
    const choose = (profile: string) =>
      setConfig({
        ...original,
        memory: {
          ...original.memory,
          engine: EngineSchema.parse({ profile, allowCloudMemory: true, allowCloudTools: true }),
        },
      });
    choose("openai");
    expect(ready("openai", "memory")).toBe(true);
    expect(ready("openai", "tools")).toBe(false);
    await expect(embed("openai", ["password=private"], "memory")).rejects.toThrow(
      "credential vault",
    );
    choose("mini");
    expect(ready("openai", "memory")).toBe(false);
    expect(ready("ollama", "memory")).toBe(false);
  } finally {
    setConfig(original);
    if (key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
  }
});
