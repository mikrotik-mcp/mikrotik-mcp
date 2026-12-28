import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import { createServer } from "../src/server";
import { study, studyInput, submit } from "../src/learning/lab";
import { LearningStore } from "../src/learning/progress";
import { tutor, tutorInput } from "../src/learning/tutor";
import { learningLabRoute } from "../src/observability/learning-lab-routes";

const original = getConfig();
const originalFetch = globalThis.fetch;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "learning-test-"));
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { offline: { host: "127.0.0.1", port: 1 } },
      defaultDevice: "offline",
      disableUpdateCheck: true,
      memory: { enabled: false },
      dashboard: { dbPath: join(dir, "test.db") },
      mcp: { appViews: false, toolSurface: "full", toolPageSize: 0 },
    }),
  );
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  setConfig(original);
  rmSync(dir, { recursive: true, force: true });
});
const start = studyInput.parse({ lesson: "firewall" });
const attempt = { ...start, lesson: "firewall", step: "path", answer: "input" };
const request = (action: string, data: unknown, origin = "http://localhost") =>
  learningLabRoute(
    new Request(`http://localhost/api/learning-lab/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(data),
    }),
    action,
  );

test("progress survives reopening and is scoped to the label, track and lesson", async () => {
  const path = join(dir, "progress.db");
  const db = new LearningStore(path);
  const demo = await study({ ...start, demo: true }, db);
  expect(demo.feedback).toMatchObject({ passed: true, saved: false, demonstration: "input" });
  expect(demo.lesson.attempts).toBe(0);
  expect(demo.nextLesson).toBe("dns");
  expect(existsSync(path)).toBe(false);
  await expect(submit({ ...attempt, step: "change", answer: "baseline" }, db)).rejects.toThrow(
    "Refresh",
  );
  expect((await submit({ ...attempt, answer: "forward" }, db)).lesson).toMatchObject({
    attempts: 1,
    completed: 0,
  });
  const concurrent = await Promise.allSettled([
    submit(attempt, db),
    submit(attempt, new LearningStore(path)),
  ]);
  expect(concurrent.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const other = new LearningStore(path);
  const resumed = await study(studyInput.parse({}), other);
  expect(resumed.step.id).toBe("change");
  expect(resumed.lesson).toMatchObject({ attempts: 2, completed: 1 });
  for (const scope of [
    { learner: "other" },
    { routeros: "6.49" },
    { mcp: "7.19.0" },
    { lesson: "connect" },
  ]) {
    expect((await study(studyInput.parse({ ...start, ...scope }), other)).lesson.attempts).toBe(0);
  }
});

test("MCP and dashboard share the same cursor. Reset requires confirmation and only clears that lesson", async () => {
  const { server } = createServer();
  const client = new Client({ name: "learning-test", version: "1" });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(st);
    await client.connect(ct);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError, JSON.stringify(r.content).slice(0, 350)).not.toBe(true);
      return r.structuredContent;
    };
    expect(await call("learning_lab")).toMatchObject({ lesson: { id: "connect" } });
    expect(
      await call("learning_lab_packet", { packet: { side: "WAN", port: 22, policy: "baseline" } }),
    ).toMatchObject({ verdict: "drop" });
    expect(await call("learning_lab_tutor", { question: "test_dns_query" })).toMatchObject({
      tool: "test_dns_query",
      mode: "reference",
    });
    expect(await call("learning_lab_submit", attempt)).toMatchObject({
      feedback: { passed: true, saved: true },
    });
    expect(await (await request("study", {})).json()).toMatchObject({ step: { id: "change" } });
    expect((await request("reset", { lesson: "firewall" })).status).toBe(400);
    expect(
      (await request("submit", { lesson: "connect", step: "transport", answer: "serve" })).status,
    ).toBe(200);
    expect(await call("learning_lab_reset", { lesson: "firewall", confirm: true })).toMatchObject({
      lesson: { attempts: 0 },
    });
    expect(await call("learning_lab", { lesson: "connect" })).toMatchObject({
      lesson: { completed: 1 },
    });
  } finally {
    await client.close();
    await server.close();
  }
});

test("HTTP boundary rejects malformed, cross-origin and oversized calls and keeps read-only previews available", async () => {
  expect((await request("study", {}, "http://elsewhere.test")).status).toBe(403);
  expect((await request("study", { answer: "x".repeat(4097) })).status).toBe(413);
  expect((await request("study", { lesson: "__proto__" })).status).toBe(400);
  expect((await request("study", { lesson: "wireguard", routeros: "6.49" })).status).toBe(400);
  expect((await request("packet", { packet: { host: "West" } })).status).toBe(400);
  setConfig({ ...getConfig(), readOnly: true });
  expect((await request("submit", attempt)).status).toBe(403);
  expect((await request("reset", { lesson: "firewall", confirm: true })).status).toBe(403);
  await expect(submit(attempt)).rejects.toThrow("Read-only");
  expect(await (await request("study", attempt)).json()).toMatchObject({
    canSave: false,
    feedback: { passed: true, saved: false },
  });
});

test("tutor respects scope and credentials, uses loopback only on request, and falls back on model failure", async () => {
  const input = tutorInput.parse({
    question: "How do I use test_dns_query?",
    lesson: "dns",
    step: "record",
  });
  const requests: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    requests.push(typeof url === "string" ? url : "unexpected destination");
    expect(init?.body).toContain("test_dns_query");
    return Response.json({ response: "Use A for IPv4." });
  }) as unknown as typeof fetch;
  const ref = await tutor(input);
  expect(
    (await tutor({ ...input, attempt: '{"name":"example.com","type":"AAAA"}' })).answer,
  ).toContain("Try again");
  expect(ref.mode).toBe("reference");
  expect(ref.fields).toContainEqual(expect.objectContaining({ name: "name", required: true }));
  expect(ref.sources.length).toBe(2);
  setConfig({ ...getConfig(), tools: { ...getConfig().tools, disabledModules: ["dns"] } });
  expect((await tutor({ ...input, model: "local" })).fields).toEqual([]);
  setConfig({ ...getConfig(), tools: { ...getConfig().tools, disabledModules: [] } });
  await expect(tutor({ ...input, question: "password=example" })).rejects.toThrow("credentials");
  expect(requests).toEqual([]);
  expect((await tutor({ ...input, model: "local" })).mode).toBe("ollama");
  expect(requests).toEqual(["http://127.0.0.1:11434/api/generate"]);
  globalThis.fetch = (async () => new Response(null, { status: 503 })) as unknown as typeof fetch;
  expect(await tutor({ ...input, model: "local" })).toMatchObject({
    mode: "fallback",
    answer: ref.answer,
  });
});

test("every lesson completes in order in an ephemeral workspace without skip or duplicate credit", async () => {
  const store = new LearningStore(":memory:");
  try {
    const input = studyInput.parse({});
    for (let i = 0; i < 25; i++) {
      const demo = await study({ ...input, demo: true }, store);
      expect(demo.step.id).toBe(demo.nextStep);
      const result = await submit(
        {
          ...input,
          lesson: demo.lesson.id,
          step: demo.step.id,
          answer: demo.feedback!.demonstration!,
        },
        store,
      );
      expect(result.feedback.passed).toBe(true);
      expect(result.lesson.completed).toBe(demo.lesson.completed + 1);
    }
    const final = await study(input, store);
    expect(final.nextStep).toBeUndefined();
    expect(final.nextLesson).toBeUndefined();
    expect(final.catalog.every((l) => l.completed === l.total && l.attempts === l.total)).toBe(
      true,
    );
  } finally {
    store.close();
  }
});
