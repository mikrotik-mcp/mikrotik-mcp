import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { getConfig, setConfig } from "../src/core/runtime";
import { dimensions, embed, unit } from "../src/embeddings/runtime";
import { EngineSchema } from "../src/embeddings/settings";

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
