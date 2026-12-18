import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../src/config";
import { createContext } from "../src/core/context";
import { getConfig, setConfig } from "../src/core/runtime";
import {
  resetSemanticIndex,
  semanticRank,
  startSemanticIndex,
  toolIndexStatus,
} from "../src/core/tool-semantic";
import * as host from "../src/embeddings/capacity";
import { embed, dimensions } from "../src/embeddings/runtime";
import { moduleCatalog } from "../src/tools";
import { semanticDocs, toolGatewayTools } from "../src/tools/tool-gateway";

vi.mock("../src/embeddings/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/embeddings/runtime")>()),
  ready: () => true,
  embed: vi.fn(),
}));

const original = getConfig();
function configure(toolProfile = "mini") {
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { lab: { host: "127.0.0.1", port: 1 } },
      defaultDevice: "lab",
      memory: { engine: { toolProfile, downloads: false } },
    }),
  );
}
let dir: string, cache: string;
const docs = [
  { name: "list_routes", title: "Routes", description: "Inspect routing." },
  { name: "list_interfaces", title: "Interfaces", description: "Inspect links." },
];
const basis = (axis: number, dim = 384) => {
  const v = new Float32Array(dim);
  v[axis] = 1;
  return v;
};
const encode = vi.mocked(embed);
beforeEach(() => {
  configure();
  dir = mkdtempSync(join(tmpdir(), "catalog-integrity-"));
  cache = join(dir, "catalog.bin");
  vi.stubEnv("MIKROTIK_TOOL_VECTORS", cache);
  resetSemanticIndex();
  encode
    .mockReset()
    .mockImplementation(async (profile, texts) =>
      texts.map((text) => basis(text.startsWith("Routes") ? 0 : 1, dimensions(profile))),
    );
});
afterEach(() => {
  resetSemanticIndex();
  setConfig(original);
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

test("out-of-order parallel completions reproduce the serial catalog byte for byte", async () => {
  const sample = vi.spyOn(host, "sampleHost").mockReturnValue({
    cores: 8,
    idle: 7,
    available: 8 * 2 ** 30,
    total: 16 * 2 ** 30,
  });
  const config = getConfig();
  const engine = config.memory.engine!;
  const first = Promise.withResolvers<Float32Array[]>();
  try {
    setConfig({
      ...config,
      memory: { ...config.memory, engine: { ...engine, batchSize: 1, workerLimit: 1 } },
    });
    await startSemanticIndex(docs, undefined, true);
    const serial = readFileSync(cache);
    setConfig({
      ...config,
      memory: { ...config.memory, engine: { ...engine, batchSize: 1, workerLimit: 2 } },
    });
    encode.mockClear().mockReturnValueOnce(first.promise);
    const parallel = startSemanticIndex(docs, undefined, true);
    expect(encode).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    expect(toolIndexStatus()).toMatchObject({ status: "building", done: 1 });
    first.resolve([basis(0)]);
    await parallel;
    expect(toolIndexStatus()).toMatchObject({ status: "ready", done: 2 });
    expect(readFileSync(cache)).toEqual(serial);
    expect((await semanticRank("Routes", 1))?.[0].name).toBe("list_routes");
  } finally {
    first.resolve([]);
    sample.mockRestore();
  }
});

test("disk cache binds ordered names, embedding text and model identity even at the same dimension", async () => {
  await startSemanticIndex(docs);
  resetSemanticIndex();
  await startSemanticIndex(docs);
  expect(encode).toHaveBeenCalledTimes(1);
  await startSemanticIndex([...docs].reverse());
  expect(encode).toHaveBeenCalledTimes(2);
  expect((await semanticRank("Routes", 1))?.[0].name).toBe("list_routes");
  const changed = [{ ...docs[1], title: "Ports" }, docs[0]];
  await startSemanticIndex(changed);
  expect(encode).toHaveBeenCalledTimes(4);
  configure("english");
  await startSemanticIndex(changed);
  expect(encode).toHaveBeenCalledTimes(5);
  expect(toolIndexStatus()).toMatchObject({ status: "ready", profile: "english", dimension: 384 });
  configure("bge");
  await startSemanticIndex(changed);
  expect(toolIndexStatus()).toMatchObject({ profile: "bge", dimension: 1024 });
  await startSemanticIndex(changed, undefined, true);
  expect(encode).toHaveBeenCalledTimes(7);
});

test.each(["truncated", "swapped unit vectors", "bit flip"])(
  "cache corruption is rebuilt before use: %s",
  async (damage) => {
    await startSemanticIndex(docs);
    const raw = readFileSync(cache);
    if (damage === "swapped unit vectors") {
      const stride = 384 * 4;
      const first = Buffer.from(raw.subarray(64, 64 + stride));
      raw.copy(raw, 64, 64 + stride, 64 + 2 * stride);
      first.copy(raw, 64 + stride);
    } else if (damage === "bit flip") raw[80] ^= 1;
    writeFileSync(cache, damage === "truncated" ? raw.subarray(0, -1) : raw);
    resetSemanticIndex();
    await startSemanticIndex(docs);
    expect(encode).toHaveBeenCalledTimes(2);
    expect((await semanticRank("Routes", 1))?.[0]).toMatchObject({ name: "list_routes", sim: 1 });
  },
);

test.each(["missing row", "extra row", "wrong dimension", "nan", "zero", "infinite"])(
  "a bad batch never replaces a healthy snapshot: %s",
  async (fault) => {
    await startSemanticIndex(docs);
    const before = readFileSync(cache);
    const bad = basis(0, fault === "wrong dimension" ? 383 : 384);
    if (fault === "nan") bad[0] = Number.NaN;
    if (fault === "zero") bad[0] = 0;
    if (fault === "infinite") bad[0] = Infinity;
    const rows = [basis(1), bad];
    if (fault === "missing row") rows.pop();
    if (fault === "extra row") rows.push(basis(0));
    encode.mockResolvedValueOnce(rows);
    await startSemanticIndex([...docs].reverse(), undefined, true);
    expect(toolIndexStatus().status).toBe("failed");
    expect(readFileSync(cache)).toEqual(before);
    expect((await semanticRank("Routes", 1))?.[0].name).toBe("list_routes");
  },
);

test("a superseded build or query cannot publish after a new catalog wins", async () => {
  const build = Promise.withResolvers<Float32Array[]>(),
    query = Promise.withResolvers<Float32Array[]>();
  await startSemanticIndex(docs);
  encode.mockReturnValueOnce(build.promise).mockReturnValueOnce(query.promise);
  const stale = startSemanticIndex(docs, undefined, true);
  const answer = semanticRank("Routes", 1);
  await startSemanticIndex([docs[1]]);
  const snapshot = readFileSync(cache);
  build.resolve([basis(0), basis(1)]);
  query.resolve([basis(0)]);
  await stale;
  expect(await answer).toBeNull();
  expect(readFileSync(cache)).toEqual(snapshot);
  expect(toolIndexStatus()).toMatchObject({ status: "ready", total: 1, done: 1 });
  expect(await semanticRank("Routes", 5)).toHaveLength(1);
});

const find = toolGatewayTools.find((t) => t.name === "find_tools")!;
async function lookup(query: string, allowed?: string[]) {
  const ctx = createContext();
  if (allowed)
    ctx.tools = {
      shape: (name) => (allowed.includes(name) ? {} : undefined),
      schema: () => undefined,
      direct: () => false,
      run: () => undefined,
    };
  const response = await find.handler({ query, limit: 5 }, ctx);
  const text = typeof response === "string" ? response : response.text;
  return { text, names: Array.from(text.matchAll(/^\d+\. (\w+)/gm), (m) => m[1]) };
}

test("unusable query vectors fall back and exact identifiers bypass inference", async () => {
  await startSemanticIndex(docs);
  encode.mockClear();
  expect((await lookup("list_routes")).names[0]).toBe("list_routes");
  expect(encode).not.toHaveBeenCalled();
  for (const batch of [
    [],
    [basis(0), basis(1)],
    [new Float32Array(384)],
    [basis(0, 1024)],
    [new Float32Array(384).fill(Number.NaN)],
  ]) {
    encode.mockResolvedValueOnce(batch);
    expect(await semanticRank("Routes", 1)).toBeNull();
  }
  encode.mockRejectedValueOnce(new Error("worker unavailable"));
  expect((await lookup("list wireguard peers")).names[0]).toBe("list_wireguard_peers");
});

test("restricted catalogs cannot starve the one allowed semantic match or suggest a disabled fallback", async () => {
  const catalog = await semanticDocs();
  const target = "list_routes";
  const restricted = [...catalog.filter((d) => d.name !== target).slice(0, 75), docs[0]];
  // Deliberately put the permitted tool beyond both the response and retrieval cutoffs.
  await startSemanticIndex(restricted, () => basis(0));
  expect((await lookup("مسیرهای آموخته‌شده", [target])).names).toEqual([target]);
  expect((await lookup("zznonexistent", [])).text).not.toContain("run_routeros_command");
});

test.each([
  "Please show firewall rules",
  "Can you please list firewall rules?",
  "How can I see my firewall rules?",
  "Are firewall rules enabled?",
  "How many firewall rules are configured?",
  "Where are the firewall rules?",
  "On which interfaces are firewall rules applied?",
  "لطفاً لیست قوانین فایروال",
  "قوانین فایروال رو نشون بده",
  "/ip/firewall/filter/print",
  "/ip/firewall/filter",
])("inspection never promotes a write despite adversarial vector ordering: %s", async (query) => {
  const readOnly = new Set(
    moduleCatalog.flatMap((m) =>
      m.tools.filter((t) => t.annotations.readOnlyHint).map((t) => t.name),
    ),
  );
  const catalog = await semanticDocs();
  const writes = catalog.filter((t) => !readOnly.has(t.name) && t.name.includes("filter_rule"));
  const target = catalog.find((t) => t.name === "list_filter_rules")!;
  await startSemanticIndex([...writes, target], () => basis(0));
  const result = await lookup(query);
  expect(result.names).toContain(target.name);
  expect(result.names.filter((name) => !readOnly.has(name))).toEqual([]);
});

test("every discoverable identifier wins through find_tools without inference", async () => {
  const catalog = await semanticDocs();
  expect(catalog.length).toBeGreaterThan(1000);
  await startSemanticIndex(catalog);
  expect(toolIndexStatus()).toMatchObject({ status: "ready", done: catalog.length });
  expect(encode).toHaveBeenCalled();
  encode.mockClear();
  for (const { name } of catalog) expect((await lookup(name)).names[0], name).toBe(name);
  expect(encode).not.toHaveBeenCalled();
}, 60000);

test("an exact name cannot expose the parameters or run hint of a disabled tool", async () => {
  await startSemanticIndex(docs);
  const result = await lookup("list_routes", ["list_interfaces"]);
  expect(result.names).not.toContain("list_routes");
  expect(result.text).not.toContain("Best match: list_routes");
  expect(result.text).not.toContain("run_routeros_command");
});

test("technical aliases affect only lexical scoring and never imply model agreement", async () => {
  const catalog = await semanticDocs();
  const target = "list_pppoe_clients";
  const conflict = catalog.filter((t) => t.name === "list_routes" || t.name === target);
  await startSemanticIndex(
    conflict.sort((a, b) => Number(a.name === target) - Number(b.name === target)),
  );
  const query = "show all PPP-over-Ethernet clients";
  encode.mockClear();
  encode.mockResolvedValueOnce([basis(0)]);
  const result = await lookup(query);
  expect(encode).toHaveBeenCalledWith("mini", [query], "tools");
  expect(result.names).toContain(target);
  expect(result.text).not.toContain("Best match:");
});

test("resume verifies each completed batch and recomputes only changed or corrupt batches", async () => {
  const config = getConfig();
  setConfig({
    ...config,
    memory: {
      ...config.memory,
      engine: { ...config.memory.engine!, batchSize: 1, workerLimit: 1 },
    },
  });
  encode.mockResolvedValueOnce([basis(0)]).mockRejectedValueOnce(new Error("interrupted"));
  await startSemanticIndex(docs);
  expect(toolIndexStatus()).toMatchObject({ status: "failed", done: 1 });
  resetSemanticIndex();
  encode.mockClear();
  await startSemanticIndex(docs);
  expect(toolIndexStatus()).toMatchObject({ status: "ready", reused: 1 });
  expect(encode).toHaveBeenCalledTimes(1);
  const changed = [docs[0], { ...docs[1], title: "Ports" }];
  encode.mockClear();
  await startSemanticIndex(changed);
  expect(encode).toHaveBeenCalledTimes(1);
  const reference = readFileSync(cache);
  rmSync(cache);
  const parts = `${cache}.parts`;
  writeFileSync(join(parts, readdirSync(parts)[0]), "invalid");
  encode.mockClear();
  await startSemanticIndex(changed);
  expect(encode).toHaveBeenCalledTimes(1);
  expect(readFileSync(cache)).toEqual(reference);
  encode.mockClear();
  await startSemanticIndex(changed, undefined, true);
  expect(encode).toHaveBeenCalledTimes(2);
  expect(readFileSync(cache)).toEqual(reference);
});

test("a free worker continues while a slower batch is still in flight", async () => {
  const capacity = vi.spyOn(host, "sampleHost").mockReturnValue({
    cores: 8,
    idle: 7,
    available: 8 * 2 ** 30,
    total: 16 * 2 ** 30,
  });
  const first = Promise.withResolvers<Float32Array[]>();
  try {
    const config = getConfig();
    setConfig({
      ...config,
      memory: {
        ...config.memory,
        engine: { ...config.memory.engine!, batchSize: 1, workerLimit: 2 },
      },
    });
    const slow = { ...docs[0], title: "Routes with a very long description" };
    const catalog = [docs[1], slow, { ...docs[1], name: "ports", title: "Ports" }];
    encode.mockReturnValueOnce(first.promise);
    const building = startSemanticIndex(catalog);
    await vi.waitFor(() => expect(encode).toHaveBeenCalledTimes(3));
    expect(toolIndexStatus()).toMatchObject({ status: "building", done: 2 });
    first.resolve([basis(0)]);
    await building;
    expect((await semanticRank("Routes", 1))?.[0].name).toBe(slow.name);
  } finally {
    first.resolve([]);
    capacity.mockRestore();
  }
});
