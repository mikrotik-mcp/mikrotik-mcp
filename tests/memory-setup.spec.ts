import { expect, test } from "vite-plus/test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { defineTool, READ } from "../src/core/registry";
import { defaults, EngineSchema } from "../src/embeddings/settings";
import {
  memoryWaitResult,
  requiredModels,
  setupStatus,
  setMemoryWait,
} from "../src/embeddings/setup";
import { transferStats } from "../src/embeddings/transfer";
import type { Transfer } from "../src/embeddings/transfer";

test("quality defaults apply per field and preserve explicit offline and lightweight choices", () => {
  expect(defaults).toMatchObject({
    profile: "bge",
    toolProfile: "bge",
    mode: "hybrid",
    candidates: 100,
    rerank: true,
    rerankLimit: 16,
    timeoutMs: 30000,
    allowCloudMemory: false,
    allowCloudTools: false,
  });
  const overrides = { profile: "mini", rerank: false, downloads: false, timeoutMs: 4000 };
  expect(EngineSchema.parse(overrides)).toEqual({ ...defaults, ...overrides });
});

test("local requirements respect profile sharing, external providers and opt-ins", () => {
  expect(requiredModels(defaults, true, true)).toEqual([
    { key: "bge", uses: ["Memory", "Tools"] },
    { key: "rerank", uses: ["Reranking"] },
  ]);
  expect(requiredModels(defaults, false, true)).toEqual([]);
  expect(requiredModels({ ...defaults, mode: "lexical" }, true, true)).toEqual([]);
  expect(
    requiredModels({ ...defaults, profile: "ollama", rerank: true, images: true }, true, false).map(
      (x) => x.key,
    ),
  ).toEqual(["rerank", "clip"]);
  expect(
    requiredModels({ ...defaults, profile: "mini", rerank: false }, true, true).map((x) => x.key),
  ).toEqual(["mini", "bge"]);
});

const job: Transfer = {
  id: "test",
  source: "download",
  startedAt: 1000,
  done: 200,
  total: 1000,
  status: "running",
};
test("transfer estimates use measured bytes and stop the clock at completion or cancellation", () => {
  expect(transferStats(job, 1100).etaSeconds).toBeNull();
  expect(transferStats(job, 3000)).toEqual({ elapsedMs: 2000, bytesPerSecond: 100, etaSeconds: 8 });
  expect(transferStats({ ...job, finishedAt: 4000, status: "cancelled" }, 9000)).toMatchObject({
    elapsedMs: 3000,
    etaSeconds: null,
  });
});
test("verification, queued vectors and tool catalog each hold startup independently", () => {
  const gen = {
    state: "building",
    id: 1,
    profile: "mini" as const,
    model: "mini",
    failed: 0,
    oldest: null,
    indexed: 1,
    pending: 4,
  };
  const index = {
    generations: [gen],
    serving: null,
    sampledAt: 0,
    busy: false,
    lastBatchPerSecond: 2,
    paused: false,
    ready: true,
    p50: 5,
    p95: 10,
  };
  const tools = {
    reused: 0,
    status: "building",
    startedAt: 1,
    done: 3,
    total: 8,
    profile: undefined,
    dimension: undefined,
    etaSeconds: 5,
  };
  const model = {
    key: "mini" as const,
    installed: false,
    present: false,
    removing: false,
    warm: false,
    dim: 384,
    revision: "1",
    repo: "test",
    bytes: 1000,
    job: { ...job, ...transferStats(job, 3000) },
  };
  const engine = EngineSchema.parse({ profile: "mini", toolProfile: "mini", rerank: false });
  const stage = () => setupStatus(engine, index, [model], tools, true);
  expect(stage()).toMatchObject({ phase: "downloading", etaSeconds: 8 });
  model.job.done = 1000;
  expect(stage().phase).toBe("verifying");
  model.installed = true;
  expect(stage()).toMatchObject({ phase: "embedding", etaSeconds: 2 });
  index.paused = true;
  expect(stage().phase).toBe("paused");
  index.paused = false;
  gen.failed = 1;
  expect(stage().phase).toBe("failed");
  gen.failed = 0;
  gen.pending = 0;
  gen.state = "active";
  expect(stage().phase).toBe("indexing");
  tools.status = "ready";
  expect(stage().phase).toBe("ready");
});
test("an MCP call receives a retry timestamp without dispatch until startup finishes", async () => {
  let ran = 0;
  let call!: (args: object) => Promise<CallToolResult>;
  defineTool({
    name: "setup_test_probe",
    title: "Test",
    noDevice: true,
    description: "Test setup",
    inputSchema: {},
    annotations: READ,
    handler: () => {
      ran++;
      return "OK";
    },
  }).register({
    registerTool: (_name: string, _cfg: unknown, fn: typeof call) => {
      call = fn;
    },
  } as never);
  try {
    setMemoryWait({ phase: "embedding", message: "Embedding", etaSeconds: 15 });
    expect(memoryWaitResult(0)?._meta["mikrotik/memorySetup"].retryAt).toBe(
      "1970-01-01T00:00:15.000Z",
    );
    const result = await call({});
    expect(result.isError).toBe(true);
    expect(result._meta?.["mikrotik/memorySetup"]).toMatchObject({
      retryAfterSeconds: 15,
      phase: "embedding",
    });
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining("Retry no earlier") });
    expect(ran).toBe(0);
    setMemoryWait({ phase: "ready", message: "Complete" });
    await call({});
    expect(ran).toBe(1);
  } finally {
    setMemoryWait();
  }
});
