/// <reference lib="es2024" />
// @vitest-environment happy-dom
import { act, createElement as h, useState, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { defaults } from "../../src/embeddings/settings";
import { lastPage } from "../../ui/observability/routing/memory-pages";
import { MemoryEngine, MemoryStartup } from "../../ui/observability/pages/memory/memory-engine";
import { MemoryView } from "../../ui/observability/pages/memory/memory";
import { api, postJson } from "../../ui/observability/services/api";
import { toast } from "../../ui/observability/lib/toast-action";
vi.mock("../../ui/observability/services/api", () => ({
  api: vi.fn(),
  withToken: (path: string) => path,
  postJson: vi.fn(),
  deleteJson: vi.fn(),
}));
vi.mock("../../ui/observability/lib/toast-action", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.hoisted(() => Reflect.deleteProperty(Element.prototype, "animate"));
let root: Root;
let host: HTMLDivElement;
let enabled: boolean;
let factCount: number;
const fact = {
  id: 1,
  entityName: "edge",
  scope: "device",
  content: "Keep management reachable",
  key: "management",
  kind: "constraint",
  source: "operator",
  confidence: 0.8,
  pinned: true,
  expiresAt: null,
  verifiedAt: null,
  createdAt: 1,
  updatedAt: 1,
  revision: 3,
  status: "active",
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  enabled = true;
  factCount = 1;
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/api/memory/config")
      return { enabled, dbPath: "/tmp/demo-memory.db", stats: null };
    if (path === "/api/memory/engine")
      return {
        engine: { ...defaults, profile: "mini", toolProfile: "mini" },
        version: "demo",
        models: [],
        index: { generations: [], ready: false },
        tools: { status: "idle", done: 0, total: 0 },
        toolSearch: true,
        rss: 1000000,
        resources: { cores: 8, idle: 5.2, available: 6400000000, limit: 3, tools: 1, memory: 1 },
      };
    if (path === "/api/memory/journal") return { events: [], pairs: [], archive: [], lessons: [] };
    if (path === "/api/memory/summary")
      return { stats: { entities: 1 }, health: { active: 1, review: 1, pinned: 1, archived: 0 } };
    if (path.startsWith("/api/memory/entities"))
      return { items: [{ name: "edge", entityType: "router" }], total: 1 };
    if (path.startsWith("/api/memory/entity/")) return { relations: [] };
    if (path.startsWith("/api/memory/scope"))
      return { entityName: "edge", scope: "device", members: [], revision: 0 };
    if (path.includes("history") || path.includes("activity")) return [];
    if (path.startsWith("/api/memory/facts"))
      return { items: [fact], total: factCount, offset: 0, limit: 24 };
    throw new Error(`Unexpected request ${path}`);
  });
  vi.mocked(postJson).mockResolvedValue({ ...fact, revision: 4 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
let currentTab: string;
let navigate: (tab: string) => void;
function Workspace({ onFailedCalls }: { onFailedCalls?: (tool: string) => void }) {
  const [tab, setTab] = useState("library");
  useLayoutEffect(() => {
    currentTab = tab;
    navigate = setTab;
  }, [tab]);
  return h(MemoryView, { tab, setTab, onFailedCalls });
}
const openSection = (tab: string) => act(async () => navigate(tab));
const render = () => act(async () => root.render(h(Workspace, {})));
const click = (element: HTMLElement) => act(async () => element.click());
const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (el) => el.textContent?.trim() === text,
  )!;
const fill = async (element: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
test("uses paginated memory reads, scoped entities, and revision-safe actions", async () => {
  await render();
  expect(host.textContent).toContain("Keep management reachable");
  expect(vi.mocked(api).mock.calls.some(([path]) => path === "/api/memory/graph")).toBe(false);
  await click(host.querySelector<HTMLElement>('[aria-label="Unpin memory"]')!);
  expect(postJson).toHaveBeenCalledWith("/api/memory/facts/revise", {
    id: 1,
    expectedRevision: 3,
    pinned: false,
  });
  const subject = [...host.querySelectorAll<HTMLElement>(".memory-subject")].find((el) =>
    el.querySelector("small")?.textContent?.startsWith("router ·"),
  )!;
  await click(subject);
  expect(subject.getAttribute("aria-pressed")).toBe("true");
  expect(vi.mocked(api).mock.calls.some(([path]) => path.includes("entityName=edge"))).toBe(true);
  await click(host.querySelector<HTMLElement>('[data-state="pinned"]')!);
  expect(vi.mocked(api).mock.calls.some(([path]) => path.includes("state=pinned"))).toBe(true);
});
test("refresh does not clear the search or replace filtered results with the full graph", async () => {
  vi.useFakeTimers();
  await render();
  await fill(host.querySelector<HTMLInputElement>('[aria-label="Search knowledge"]')!, "WireGuard");
  await act(async () => vi.advanceTimersByTime(260));
  await act(async () => vi.advanceTimersByTime(30000));
  const requests = vi
    .mocked(api)
    .mock.calls.map(([path]) => path)
    .filter((path) => path.startsWith("/api/memory/facts?"));
  expect(requests.at(-1)).toContain("query=WireGuard");
  expect(host.querySelector<HTMLInputElement>('[aria-label="Search knowledge"]')!.value).toBe(
    "WireGuard",
  );
});
test("disabled memory remains configurable and never renders fabricated zero metrics", async () => {
  enabled = false;
  await render();
  expect(host.textContent).toContain("Knowledge memory is disabled");
  expect(host.querySelector(".memory-health")!.textContent).toContain("—");
  await openSection("settings");
  await click(button("Manage storage"));
  expect(document.querySelector('[aria-label="Enable knowledge memory"]')).not.toBeNull();
  expect(api).toHaveBeenCalledTimes(1);
  await click(document.querySelector<HTMLElement>('[aria-label="Enable knowledge memory"]')!);
  await click(button("Save settings"));
  expect(postJson).toHaveBeenCalledWith("/api/memory/config", {
    enabled: true,
    dbPath: "/tmp/demo-memory.db",
  });
});
test("both legacy settings routes reopen the unified page", () => {
  const key = "memory-section";
  const old = sessionStorage.getItem(key);
  try {
    for (const value of ["settings", "preferences", "view:preferences", "view:settings"]) {
      sessionStorage.setItem(key, value);
      expect(lastPage()).toBe("settings");
    }
  } finally {
    if (old === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, old);
  }
});
test("settings expose each engine field once, find advanced keys and stage resets", async () => {
  await render();
  await openSection("settings");
  expect(button("Storage & engine")).toBeUndefined();
  expect(host.querySelectorAll(".mset-row")).toHaveLength(6);
  const filter = host.querySelector<HTMLInputElement>('[aria-label="Filter preferences"]')!;
  await fill(filter, "memory.diskMB");
  expect(host.querySelectorAll(".mset-row")).toHaveLength(1);
  expect(host.textContent).toContain("Model quota");
  await fill(filter, "");
  await click(host.querySelector<HTMLElement>('[aria-label="Show advanced"]')!);
  const names = Array.from(host.querySelectorAll(".mset-label code"), (el) => el.textContent);
  await click(button("Workers"));
  names.push(...Array.from(host.querySelectorAll(".mset-label code"), (el) => el.textContent));
  await click(button("General"));
  expect(names.sort()).toEqual(
    Object.keys(defaults)
      .map((k) => `memory.${k}`)
      .sort(),
  );
  await click(host.querySelector<HTMLElement>('[aria-label="Reset Memory profile to bge"]')!);
  expect(host.textContent).toContain("1 unsaved change");
  await click(button("Discard changes"));
  expect(button("Review changes")).toBeUndefined();
  expect(postJson).not.toHaveBeenCalled();
});
test("engine changes survive filters and require review before a single versioned save", async () => {
  await render();
  await openSection("settings");
  await click(host.querySelector<HTMLElement>('[aria-label="Rerank results"]')!);
  await fill(
    host.querySelector<HTMLInputElement>('[aria-label="Filter preferences"]')!,
    "memory.allowCloudMemory",
  );
  await click(host.querySelector<HTMLElement>('[aria-label="External providers for memory"]')!);
  await click(button("Review changes"));
  expect(document.body.textContent).toContain("Enable cloud access");
  expect(document.body.textContent).toContain("Rerank results");
  await click(button("Cancel"));
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Review changes"));
  await click(button("Save engine settings"));
  expect(postJson).toHaveBeenCalledTimes(1);
  expect(postJson).toHaveBeenCalledWith("/api/memory/engine", {
    version: "demo",
    engine: {
      ...defaults,
      profile: "mini",
      toolProfile: "mini",
      rerank: false,
      allowCloudMemory: true,
    },
  });
});
test("engine review validates numeric fields and preserves drafts on version conflicts", async () => {
  await render();
  await openSection("settings");
  await click(host.querySelector<HTMLElement>('[aria-label="Show advanced"]')!);
  await click(button("Workers"));
  const workers = host.querySelector<HTMLInputElement>('[aria-label="Model workers"]')!;
  await fill(workers, "2.5");
  expect(button("Review changes").disabled).toBe(true);
  await fill(workers, "3");
  await click(button("General"));
  await click(host.querySelector<HTMLElement>('[aria-label="Increase Minimum match"]')!);
  await click(button("Review changes"));
  expect(document.body.textContent).toContain("35% → 36%");
  vi.mocked(postJson).mockResolvedValueOnce({ error: "Settings changed. Reload before saving." });
  await click(button("Save engine settings"));
  expect(postJson).toHaveBeenCalledWith(
    "/api/memory/engine",
    expect.objectContaining({
      version: "demo",
      engine: expect.objectContaining({ workerLimit: 3, minimumSimilarity: 0.36 }),
    }),
  );
  expect(document.body.textContent).toContain("Settings changed. Reload before saving.");
  await click(button("Cancel"));
  await click(button("Workers"));
  expect(host.querySelector<HTMLInputElement>('[aria-label="Model workers"]')!.value).toBe("3");
});
test("refresh cancels a stale engine request without rebasing unsaved changes", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  let version = "first";
  let signal: AbortSignal | undefined;
  vi.mocked(api).mockImplementation(async (path, requestSignal) => {
    if (path !== "/api/memory/engine") return original(path, requestSignal);
    signal = requestSignal;
    return { engine: defaults, version };
  });
  await render();
  await openSection("settings");
  const first = signal;
  await click(host.querySelector<HTMLElement>('[aria-label="Rerank results"]')!);
  version = "second";
  await click(host.querySelector<HTMLElement>('[aria-label="Refresh"]')!);
  expect(first?.aborted).toBe(true);
  expect(signal?.aborted).toBe(false);
  expect(button("Review changes").disabled).toBe(true);
  expect(host.textContent).toContain("Settings changed elsewhere");
  await click(button("Discard changes"));
  await openSection("library");
  expect(signal?.aborted).toBe(true);
  expect(postJson).not.toHaveBeenCalled();
});
test("failed memory creation keeps the form and explains the error", async () => {
  await render();
  await click(button("Add memory"));
  vi.mocked(postJson).mockResolvedValue({ error: "Entity not found; create it first" });
  const dialog = document.querySelector('[role="dialog"]')!;
  const kind = dialog.querySelector<HTMLElement>('[aria-label="Knowledge kind"]')!;
  const lesson = Array.from(kind.querySelectorAll<HTMLElement>('[role="radio"]')).find(
    (el) => el.textContent === "lesson",
  )!;
  await click(lesson);
  expect(lesson.getAttribute("aria-checked")).toBe("true");
  await fill(dialog.querySelector<HTMLInputElement>("input")!, "edge");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 180));
  });
  await act(async () =>
    dialog
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(document.querySelector('[role="alert"]')!.textContent).toContain("Entity not found");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
});
test("shared scope shows its impact and requires explicit confirmation before applying", async () => {
  await render();
  await click(host.querySelector<HTMLElement>('.memory-subject[aria-pressed="false"]')!);
  await openSection("sharing");
  expect(host.textContent).toContain("One lesson. The right routers.");
  const options = [...host.querySelectorAll<HTMLButtonElement>(".memory-scope-options button")];
  expect(options).toHaveLength(3);
  await click(options[2]);
  expect(host.textContent).toContain("Included in every device’s recall");
  expect(button("Save sharing scope").disabled).toBe(true);
  expect(postJson).not.toHaveBeenCalled();
  factCount = 2;
  await click(button("Refresh"));
  expect(host.textContent).toContain("2 existing memories");
  expect(options[2].getAttribute("aria-checked")).toBe("true");
  expect(button("Save sharing scope").disabled).toBe(true);
  await click(
    host.querySelector<HTMLElement>('[aria-label="Confirm sharing all entity memories"]')!,
  );
  vi.mocked(postJson).mockResolvedValue({
    entityName: "edge",
    scope: "shared",
    revision: 1,
    members: [],
  });
  await click(button("Save sharing scope"));
  expect(postJson).toHaveBeenCalledWith("/api/memory/scope", {
    entityName: "edge",
    scope: "shared",
    members: [],
    expectedRevision: 0,
    confirmSharing: true,
  });
  expect(host.textContent).toContain("Sharing scope saved");
  expect(host.textContent).toContain("not permissions or tenant isolation");
});

function reviewRecords(count: number, expired = false) {
  const records = Array.from({ length: count }, (_, i) => ({
    ...fact,
    id: i + 1,
    content: `Review memory ${i + 1}`,
    expiresAt: expired ? 1 : null,
    verifiedAt: null as number | null,
  }));
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (!path.startsWith("/api/memory/facts?")) return original(path, signal);
    const params = new URL(path, "http://localhost").searchParams;
    const items = records.filter(
      (row) =>
        params.get("state") !== "review" || row.verifiedAt === null || row.expiresAt !== null,
    );
    const offset = Number(params.get("offset"));
    const limit = Number(params.get("limit"));
    return { items: items.slice(offset, offset + limit), total: items.length, offset, limit };
  });
  vi.mocked(postJson).mockImplementation(async (_path, body) => {
    const { id, expectedRevision } = body as { id: number; expectedRevision: number };
    const index = records.findIndex((row) => row.id === id);
    expect(expectedRevision).toBe(records[index].revision);
    records[index] = { ...records[index], verifiedAt: Date.now(), revision: expectedRevision + 1 };
    return records[index];
  });
}

test("verification advances in the same dialog, wraps, and never repeats expired records in a round", async () => {
  reviewRecords(3, true);
  await render();
  await click(host.querySelector<HTMLElement>('[data-state="review"]')!);
  await click(host.querySelectorAll<HTMLElement>(".memory-fact-content")[1]);
  const dialog = document.querySelector('[role="dialog"]')!;
  const content = () => dialog.querySelector(".memory-detail-content")!.textContent;
  expect(content()).toBe("Review memory 2");
  expect(document.activeElement).toBe(dialog.querySelector(".memory-detail-content"));
  await click(button("Verify & next"));
  expect(document.querySelector('[role="dialog"]')).toBe(dialog);
  expect(content()).toBe("Review memory 3");
  expect(document.activeElement).toBe(dialog.querySelector(".memory-detail-content"));
  expect(dialog.textContent).toContain("1 verified this round");
  expect(postJson).toHaveBeenCalledTimes(1);
  expect(postJson).toHaveBeenLastCalledWith("/api/memory/facts/revise", {
    id: 2,
    expectedRevision: 3,
    verified: true,
  });
  await click(button("Verify & next"));
  expect(content()).toBe("Review memory 1");
  await click(button("Verify & next"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(postJson).toHaveBeenCalledTimes(3);
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Review round complete: 3"));
  expect(host.textContent).toContain("Needs review · expired");
});

test("review crosses shrinking page boundaries without skipping records or losing filters", async () => {
  reviewRecords(26);
  vi.useFakeTimers();
  await render();
  await click(host.querySelector<HTMLElement>('.memory-subject[aria-pressed="false"]')!);
  await fill(host.querySelector<HTMLInputElement>('[aria-label="Search knowledge"]')!, "Review");
  await act(async () => vi.advanceTimersByTime(260));
  await click(host.querySelector<HTMLElement>('[data-state="review"]')!);
  await click(button("Next"));
  await click(host.querySelector<HTMLElement>(".memory-fact-content")!);
  const content = () => document.querySelector(".memory-detail-content")!.textContent;
  expect(content()).toBe("Review memory 25");
  await click(button("Verify & next"));
  expect(content()).toBe("Review memory 26");
  await click(button("Verify & next"));
  expect(content()).toBe("Review memory 1");
  const read = vi.mocked(api).mock.calls.find(([path]) => path.includes("limit=100"))![0];
  const params = new URL(read, "http://localhost").searchParams;
  expect(Object.fromEntries(params)).toMatchObject({
    query: "Review",
    state: "review",
    entityName: "edge",
    offset: "0",
  });
  expect(host.querySelector<HTMLInputElement>('[aria-label="Search knowledge"]')!.value).toBe(
    "Review",
  );
});

test("failed verification stays on the current record; retrying next only retries the read", async () => {
  reviewRecords(1);
  await render();
  await click(host.querySelector<HTMLElement>('[data-state="review"]')!);
  await click(host.querySelector<HTMLElement>(".memory-fact-content")!);
  vi.mocked(postJson).mockRejectedValueOnce(new Error("Revision conflict"));
  await click(button("Verify & next"));
  expect(document.querySelector(".memory-detail-content")!.textContent).toBe("Review memory 1");
  expect(toast.error).toHaveBeenCalledWith("Revision conflict");
  expect(vi.mocked(api).mock.calls.some(([path]) => path.includes("limit=100"))).toBe(false);
  const original = vi.mocked(api).getMockImplementation()!;
  let failNext = true;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.includes("limit=100") && failNext) throw new Error("Temporarily unavailable");
    return original(path, signal);
  });
  await click(button("Verify & next"));
  expect(document.querySelector('[role="alert"]')!.textContent).toContain("Verification saved");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(postJson).toHaveBeenCalledTimes(2);
  failNext = false;
  await click(button("Retry next memory"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(postJson).toHaveBeenCalledTimes(2);
});

test("verification outside Needs review does not advance to a different record", async () => {
  reviewRecords(2);
  await render();
  await click(host.querySelector<HTMLElement>(".memory-fact-content")!);
  await click(button("I verified this"));
  expect(document.querySelector(".memory-detail-content")!.textContent).toBe("Review memory 1");
  expect(postJson).toHaveBeenCalledTimes(1);
  expect(button("Verify & next")).toBeUndefined();
});

test("catalog settings stay accessible without memory and identify provider work outside the pool", async () => {
  enabled = false;
  vi.stubGlobal("WebSocket", undefined);
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) =>
    path === "/api/memory/engine"
      ? {
          engine: { ...defaults, toolProfile: "openai", allowCloudTools: true },
          models: [],
          index: null,
          toolSearch: true,
          tools: { status: "building", done: 51, total: 100 },
          rss: 1,
        }
      : original(path, signal),
  );
  await render();
  await openSection("models");
  expect(host.querySelector('[aria-label="Tool index: 51 of 100"] strong')?.textContent).toBe(
    "51%",
  );
  expect(host.querySelector('[aria-label="Memory index: no total"] strong')?.textContent).toBe("—");
  await click(button("Worker settings"));
  expect(
    Array.from(host.querySelectorAll(".mset-worker-layout dd"), (el) => el.textContent),
  ).toEqual(["Off", "Provider"]);
  await click(button("Embedding sources"));
  expect(button("Add provider")).toBeTruthy();
  expect(postJson).not.toHaveBeenCalled();
});

test("worker shortcut opens editable limits and keeps source changes separate from pending edits", async () => {
  vi.stubGlobal("WebSocket", undefined);
  await render();
  await openSection("models");
  await click(button("Worker settings"));
  expect(host.querySelectorAll(".mset-row")).toHaveLength(4);
  expect(host.textContent).toContain("Auto · 2/3 workers");
  await fill(host.querySelector<HTMLInputElement>('[aria-label="Model workers"]')!, "1");
  await fill(host.querySelector<HTMLInputElement>('[aria-label="Batch size"]')!, "12");
  await click(button("Embedding sources"));
  expect(host.textContent).toContain("Save or discard");
  expect(button("Add provider")).toBeUndefined();
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Review changes"));
  await click(button("Save engine settings"));
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/memory/engine", {
    version: "demo",
    engine: { ...defaults, profile: "mini", toolProfile: "mini", workerLimit: 1, batchSize: 12 },
  });
  expect(button("Add provider")).toBeTruthy();
});

test("memory administration distinguishes unavailable vectors from an empty journal", async () => {
  await render();
  vi.stubGlobal("WebSocket", undefined);
  await openSection("settings");
  await openSection("models");
  expect(host.textContent).toContain("Keyword search remains available");
  expect(host.textContent).toContain("Rebuild catalog");
  expect(host.textContent).toContain("Auto · 2/3 workers");
  expect(host.textContent).toContain("Idle CPU 5.2/8 cores");
  expect(host.textContent).toContain("Available RAM ≈ 6.40 GB");
  expect(host.querySelectorAll(".ms-worker-slots i")).toHaveLength(3);
  await openSection("library");
  await openSection("journal");
  expect(host.textContent).toContain("No matching events");
  expect(postJson).not.toHaveBeenCalled();
});

test("RouterOS knowledge shares the network canvas, preserves layout and opens only read-only references", async () => {
  vi.useFakeTimers();
  const original = vi.mocked(api).getMockImplementation()!;
  const info = {
    generation: "0000000000000001",
    nodes: 2,
    edges: 1,
    pages: 1,
    builtAt: Date.now(),
  };
  const manual = {
    id: `rosetta:${info.generation}:2`,
    title: "WireGuard",
    kind: "manual",
    excerpt: "RouterOS manual passage",
    url: "https://example.test/guide",
  };
  const field = {
    id: `rosetta:${info.generation}:3`,
    title: "/interface/wireguard · mtu",
    kind: "field",
    excerpt: "Field description",
  };
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("/dashboard/stats"))
      return { workspace: { events: { total: 0 } }, graph: { n_entities: 0, n_edges: 0 } };
    if (path.includes("/dashboard/graph?")) return { nodes: [], edges: [] };
    const params = new URL(path, "http://localhost").searchParams;
    if (path.includes("/dashboard/knowledge-map?")) {
      const empty = params.get("query") === "missing";
      return {
        source: "Rosetta · local file",
        info,
        focus: params.has("node") ? 3 : undefined,
        more: false,
        seeds: empty ? [] : [2],
        nodes: empty
          ? []
          : [manual, field].map((n, i) => ({
              id: i + 2,
              name: n.title,
              kind: n.kind,
              mentions: 1,
              last_seen: 0,
            })),
        edges: empty ? [] : [{ source: 2, target: 3, weight: 3, relation: "field" }],
      };
    }
    if (path.includes("/dashboard/knowledge?")) {
      const opened = params.get("node") === field.id;
      return {
        source: "Rosetta · local file",
        info,
        focus: opened ? field : manual,
        links: [
          { ...(opened ? manual : field), relation: "field", direction: opened ? "in" : "out" },
        ],
        more: false,
      };
    }
    return original(path, signal);
  });
  await render();
  await openSection("explorer");
  const controls = () => [...host.querySelectorAll(".mx-toolbar button")].map((b) => b.textContent);
  const network = controls();
  await click(button("RouterOS knowledge"));
  expect(controls()).toEqual(network.map((t) => (t === "Within project" ? "Within cluster" : t)));
  const layer = () => host.querySelector<HTMLElement>('[aria-label="RouterOS knowledge graph"]')!;
  expect(layer().textContent).toContain("Read only");
  expect(layer().querySelectorAll(".mx-graph [data-node]")).toHaveLength(2);
  expect(layer().querySelectorAll(".mx-graph line")).toHaveLength(1);
  expect(layer().querySelector('[data-node="3"] text')?.textContent).toBe("mtu");
  await click(button("Radial"));
  await click(button("By cluster"));
  const search = host.querySelector<HTMLInputElement>('[aria-label="Search memory"]')!;
  await fill(search, "WireGuard");
  await act(async () => vi.advanceTimersByTimeAsync(300));
  expect(button("Radial").getAttribute("aria-checked")).toBe("true");
  expect(button("By cluster").getAttribute("aria-checked")).toBe("true");
  expect(layer().querySelectorAll(".mx-node")).toHaveLength(2);
  await act(async () => {
    layer()
      .querySelector('[data-node="2"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(layer().textContent).toContain("RouterOS manual passage");
  expect(layer().querySelector("a")?.getAttribute("href")).toBe(manual.url);
  await click(button("Open in library"));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "RouterOS manual passage",
  );
  await click(document.querySelector<HTMLElement>('[role="dialog"] [aria-label="Close"]')!);
  await click(button("Links"));
  await click(
    layer().querySelector<HTMLElement>('.mx-links button[title="/interface/wireguard · mtu"]')!,
  );
  expect(layer().textContent).toContain("Field description");
  await click(button("Back"));
  expect(layer().textContent).not.toContain("Field description");
  await fill(search, "missing");
  await act(async () => vi.advanceTimersByTimeAsync(300));
  expect(layer().textContent).toContain("No matching references");
  await click(button("Clear filters"));
  expect(search.value).toBe("");
  expect(layer().querySelectorAll(".mx-node")).toHaveLength(2);
  await click(button("Network memory"));
  expect(layer()).toBeNull();
  expect(vi.mocked(api).mock.calls.some(([path]) => path.includes("/entity_events?"))).toBe(false);
  expect(postJson).not.toHaveBeenCalled();
});
test("the native map opens related records in Knowledge and stops refreshing after leaving", async () => {
  vi.useFakeTimers();
  const original = vi.mocked(api).getMockImplementation()!;
  let revision = 1;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("/dashboard/stats"))
      return { workspace: { events: { total: revision } }, graph: { n_entities: 1, n_edges: 0 } };
    if (path.includes("/dashboard/graph?"))
      return {
        nodes: revision === 1 ? [{ id: 2, name: "edge", kind: "device", mentions: 1 }] : [],
        edges: [],
      };
    if (path.includes("/dashboard/entity_events?")) return { events: [] };
    return original(path, signal);
  });
  await render();
  await openSection("explorer");
  expect(host.querySelector("iframe")).toBeNull();
  const node = host.querySelector<SVGGElement>("[data-node]")!;
  expect(node.getAttribute("aria-label")).toContain("edge");
  await act(async () => {
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await click(button("Open in library"));
  expect(host.querySelector(".memory-library")).not.toBeNull();
  expect(vi.mocked(api).mock.calls.some(([path]) => path.includes("entityName=edge"))).toBe(true);
  const reads = () =>
    vi.mocked(api).mock.calls.filter(([path]) => path.endsWith("/dashboard/stats")).length;
  const count = reads();
  await act(async () => vi.advanceTimersByTimeAsync(5100));
  expect(reads()).toBe(count);
  await openSection("explorer");
  await act(async () => {
    host
      .querySelector("[data-node]")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(host.textContent).toContain("Open in library");
  revision++;
  await act(async () => vi.advanceTimersByTimeAsync(5100));
  expect(host.querySelector("[data-node]")).toBeNull();
  expect(host.textContent).not.toContain("Open in library");
});
test("map selection groups local days, preserves reading mode and follows the strongest link", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  const nodes = ["east", "west", "core"].map((name, id) => ({
    id: id + 1,
    name,
    kind: "device",
    mentions: id === 0 ? 2 : 0,
    last_seen: 1797500000,
  }));
  const events = [0, 1].map((i) => ({
    ulid: `${2 - i}-1`,
    event_type: "lesson",
    timestamp: 1797500000 - i * 86400,
    content: `Thermal check ${i}`,
    metadata: { pinned: !i, source: "journal" },
    top_entities: [{ name: "east", kind: "device" }],
  }));
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("/dashboard/stats"))
      return { workspace: { events: { total: 2 } }, graph: { n_entities: 3, n_edges: 2 } };
    if (path.includes("/dashboard/graph?"))
      return {
        nodes,
        edges: [
          { source: 1, target: 2, weight: 1 },
          { source: 3, target: 1, weight: 4 },
        ],
      };
    if (path.includes("/dashboard/entity_events?"))
      return { events: path.endsWith("entity_id=1&limit=20") ? events : [] };
    return original(path, signal);
  });
  await render();
  await openSection("explorer");
  await act(async () => {
    host
      .querySelector('[data-node="1"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  const panel = host.querySelector(".mx-index")!;
  expect(panel.querySelectorAll(".mx-history section")).toHaveLength(2);
  expect(panel.querySelector('[aria-label="Pinned"]')).not.toBeNull();
  expect(panel.querySelector(".mx-index-scroll")!.contains(button("Open in library"))).toBe(false);
  await click(panel.querySelector<HTMLElement>('[aria-label="Show full event text"]')!);
  await click(button("Links2"));
  expect(panel.querySelector(".mx-links button")?.textContent).toContain("core");
  await click(button("Recent events2"));
  expect(panel.querySelector(".mx-history")?.getAttribute("data-full")).toBe("true");
  await click(button("Links2"));
  await click(panel.querySelector<HTMLElement>(".mx-links button")!);
  expect(panel.querySelector("h3")?.textContent).toBe("core");
  expect(panel.textContent).toContain("No active events");
  expect(panel.textContent).not.toContain("Thermal check");
  await click(panel.querySelector<HTMLElement>('[aria-label="Clear selection"]')!);
  expect(panel.textContent).toContain("Clusters");
  expect(postJson).not.toHaveBeenCalled();
});

test("lesson filters preserve the period rate and open the original record", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  const report = {
    total_surfaces: 5,
    followed: 1,
    ignored: 2,
    not_applicable: 1,
    unknown: 1,
    follow_rate: 1 / 3,
    per_lesson: [
      {
        lesson_ulid: "4-2",
        content:
          "[**`check`**] **Feedback #3** (**RESOLVED**): **Keep the route**. Resolution: abc",
        surfaces: 3,
        followed: 1,
        ignored: 2,
        not_applicable: 0,
        unknown: 0,
      },
      {
        lesson_ulid: "5-1",
        content: "Check timeouts",
        surfaces: 2,
        followed: 0,
        ignored: 0,
        not_applicable: 1,
        unknown: 1,
      },
    ],
  };
  vi.mocked(api).mockImplementation(async (path, signal) =>
    path.includes("/dashboard/lessons") ? report : original(path, signal),
  );
  await render();
  await openSection("lessons");
  const rows = () => [...host.querySelectorAll<HTMLButtonElement>(".ls-row")];
  expect(host.querySelectorAll(".ls-map use")).toHaveLength(5);
  expect(rows()[0].textContent).toContain("Keep the route");
  expect(rows()[0].textContent).not.toContain("**");
  expect(rows()[0].textContent).toContain("Needs review");
  expect(rows()[1].textContent).toContain("—");
  await click(host.querySelector<HTMLElement>('[aria-label="Unrelated (1)"]')!);
  expect(rows()).toHaveLength(1);
  expect(rows()[0].textContent).toContain("Check timeouts");
  expect(host.querySelector(".ls-value")?.textContent).toBe("33%");
  await fill(host.querySelector<HTMLInputElement>(".ls-tools input")!, "abc");
  expect(host.textContent).toContain("No matching lessons");
  await click(button("Clear filters"));
  expect(rows()).toHaveLength(2);
  await click(button("30 days"));
  expect(vi.mocked(api).mock.calls.some(([path]) => path.endsWith("lessons?days=30"))).toBe(true);
  await click(rows()[0]);
  expect(vi.mocked(api).mock.calls.some(([path]) => path.endsWith("event/4-2"))).toBe(true);
  expect(postJson).not.toHaveBeenCalled();
});

test("lessons bound large reports and leave an unconfirmed rate blank", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  const counts = { followed: 0, ignored: 0, not_applicable: 0, unknown: 10000 };
  vi.mocked(api).mockImplementation(async (path, signal) =>
    path.includes("/dashboard/lessons")
      ? {
          ...counts,
          total_surfaces: 10000,
          follow_rate: 0,
          per_lesson: [{ ...counts, content: "Try later", lesson_ulid: "1-1", surfaces: 10000 }],
        }
      : original(path, signal),
  );
  await render();
  await openSection("lessons");
  expect(host.querySelectorAll(".ls-map use").length).toBeLessThanOrEqual(90);
  expect(host.querySelector(".ls-value")?.textContent).toBe("—");
  expect(host.textContent).toContain("No confirmed outcomes yet");
});

const duplicatePair = {
  id: "83-84-2-3",
  candidate_ulid: "83-2",
  new_ulid: "84-3",
  similarity: 0.8519,
  event_type: "lesson",
  candidate_content: "**Keep** primary route",
  new_content: "**Keep** backup route",
};

async function showDuplicates(pairs = [duplicatePair]) {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) =>
    path.endsWith("dedup_candidates?limit=200") ? pairs : original(path, signal),
  );
  await render();
  await openSection("dedup");
}

test("duplicate review highlights changed words, preserves source and follows the selected pair", async () => {
  const next = {
    ...duplicatePair,
    id: "15-16-2-2",
    candidate_ulid: "15-2",
    new_ulid: "16-2",
    new_content:
      "[**`check`**] **Feedback #3** (**RESOLVED** in **`1.0`**): **Route changed**. **Resolution:** <script>unsafe</script>",
  };
  await showDuplicates([duplicatePair, next]);
  expect(host.querySelector(".du-dial strong")?.textContent).toBe("85%");
  expect(host.querySelector(".du-doc strong")?.textContent).toBe("Keep");
  await click(button("Differences"));
  expect(Array.from(host.querySelectorAll("mark"), (m) => m.textContent)).toEqual([
    "primary",
    "backup",
  ]);
  await click(button("Source"));
  expect(host.querySelector(".du-source")?.textContent).toBe(duplicatePair.candidate_content);
  await click(button("Preview"));
  await click(host.querySelector<HTMLElement>(".du-doc")!);
  expect(button("Archive newer").disabled).toBe(false);
  await click(host.querySelector<HTMLElement>('[aria-label="Next pair"]')!);
  expect(host.querySelector(".du-doc :checked")).toBeNull();
  expect(button("Archive other").disabled).toBe(true);
  expect(host.querySelector(".du-feedback code")?.textContent).toBe("check");
  expect(host.querySelector(".du-doc script")).toBeNull();
  expect(host.textContent).toContain("<script>unsafe</script>");
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Keep both"));
  expect(postJson).toHaveBeenCalledWith("/api/memory/dashboard/dedup_keep_both", {
    pending_id: next.id,
  });
});

test("archiving requires confirmation and submits the reviewed revisions", async () => {
  await showDuplicates();
  expect(button("Archive other").disabled).toBe(true);
  await click(host.querySelector<HTMLElement>(".du-doc strong")!);
  await click(button("Archive newer"));
  await click(button("Cancel"));
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Archive newer"));
  const confirm = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[role="dialog"] button, [role="alertdialog"] button',
    ),
  ].find((el) => el.textContent === "Archive newer");
  await click(confirm!);
  expect(postJson).toHaveBeenCalledWith("/api/memory/dashboard/dedup_merge", {
    pending_id: duplicatePair.id,
    new_ulid: duplicatePair.new_ulid,
    canonical_ulid: duplicatePair.candidate_ulid,
  });
});

test("either card can be kept and switching views preserves the decision until confirmation", async () => {
  await showDuplicates();
  const [original, newer] = host.querySelectorAll<HTMLInputElement>('.du-doc input[type="radio"]');
  await click(original!);
  await click(button("Differences"));
  await click(host.querySelector<HTMLElement>(".du-doc:last-child mark")!);
  expect(original!.checked).toBe(false);
  expect(newer!.checked).toBe(true);
  await click(button("Source"));
  expect(newer!.checked).toBe(true);
  await click(button("Archive original"));
  const dialog = document.querySelector('[role="alertdialog"],[role="dialog"]')!;
  expect(dialog.textContent).toContain("Keep newer #84 and archive original #83");
  expect(dialog.textContent).toContain(duplicatePair.candidate_content);
  await click(button("Cancel"));
  expect(postJson).not.toHaveBeenCalled();
  await click(host.querySelector<HTMLElement>(".du-source")!);
  expect(original!.checked).toBe(true);
  await click(newer!);
  await click(button("Archive original"));
  await click(
    [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[role="alertdialog"] button,[role="dialog"] button',
      ),
    ].find((el) => el.textContent === "Archive original")!,
  );
  expect(postJson).toHaveBeenCalledTimes(1);
  expect(postJson).toHaveBeenCalledWith("/api/memory/duplicates", {
    a: 83,
    b: 84,
    leftRevision: 2,
    rightRevision: 3,
    action: "keepRight",
  });
});

test("a fresh scan is available when the review queue is empty", async () => {
  await showDuplicates([]);
  expect(host.textContent).toContain("No duplicate pairs awaiting review");
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Recompute"));
  expect(postJson).toHaveBeenCalledWith("/api/memory/dashboard/run", { cmd: "dedupe" });
});

test("lessons render their empty state when opened directly", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) =>
    path.includes("/dashboard/lessons") ? { per_lesson: [] } : original(path, signal),
  );
  await render();
  await openSection("lessons");
  expect(host.textContent).toContain("No lessons surfaced");
});

test("Journal keeps its density totals, lane links and day anchors when runs expand or filters change", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  const events = Array.from({ length: 8 }, (_, i) => ({
    ulid: `${8 - i}-1`,
    timestamp: new Date(2026, 11, i < 7 ? 10 : 9, 15, 50 - i).getTime() / 1000,
    top_entities: [{ name: i < 4 ? "gateway" : "branch" }],
    content: `Recorded maintenance item ${i}`,
    event_type: i === 1 ? "lesson" : "fact",
  }));
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("events?limit=1000")) return events;
    return original(path, signal);
  });
  await render();
  await openSection("explorer");
  await openSection("timeline");
  const all = (selector: string) => Array.from(host.querySelectorAll<HTMLElement>(selector));
  expect(all(".jt-flow h3")).toHaveLength(2);
  expect(all(".jt-days b").map((n) => n.textContent)).toEqual(["7", "1"]);
  expect(all(".jt-date")[0].querySelectorAll(".jt-distribution i")).toHaveLength(2);
  expect(all(".jt-row[data-group=true]")).toHaveLength(1);
  await click(all(".jt-row[data-group=true]")[0]);
  expect(all(".jt-row[data-group=false]")).toHaveLength(8);
  await click(button("Shared entity"));
  expect(host.querySelector(".jt-tracks path")).not.toBeNull();
  await click(all('[aria-label="Timeline view"] [role=radio]')[2]);
  expect(host.querySelector(".jt-tracks path")).toBeNull();
  await click(all('[aria-label="Type"] .jt-chip').find((n) => n.textContent?.includes("lesson"))!);
  expect(all(".jt-row[data-dim=false]")).toHaveLength(1);
  expect(all(".jt-row[data-group=true]")).toHaveLength(0);
  await click(
    all('[aria-label="Project"] .jt-chip').find((n) => n.textContent?.includes("Branch"))!,
  );
  expect(host.textContent).toContain("0 of 8");
  await click(all(".jt-date")[1]);
  expect(document.activeElement).toBe(all(".jt-flow h3")[1]);
  expect(postJson).not.toHaveBeenCalled();
});

test("the memory toolbar searches the map from other sections", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("/dashboard/stats"))
      return { workspace: { events: { total: 2 } }, graph: { n_entities: 2, n_edges: 0 } };
    if (path.includes("/dashboard/graph?"))
      return {
        nodes: ["north", "south"].map((name, id) => ({
          name,
          id: id + 1,
          kind: "device",
          mentions: 1,
        })),
        edges: [],
      };
    return original(path, signal);
  });
  await render();
  expect(host.querySelector(".mx-nav")).toBeNull();
  const input = host.querySelector<HTMLInputElement>('[aria-label="Search memory"]')!;
  await fill(input, "NORTH");
  expect(currentTab).toBe("explorer");
  expect(host.querySelectorAll("[data-node]")).toHaveLength(1);
  expect(host.querySelector("[data-node]")?.getAttribute("aria-label")).toContain("north");
  await click(host.querySelector<HTMLElement>('[aria-label="Reset map"]')!);
  expect(input.value).toBe("");
  expect(host.querySelectorAll("[data-node]")).toHaveLength(2);
});

function mockOverview(empty = false) {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("/dashboard/stats"))
      return {
        workspace: {
          events: empty
            ? { total: 0, active: 0, archived: 0, pinned: 0, mean_importance: null }
            : { total: 8, active: 5, archived: 2, pinned: 3, mean_importance: 0.812 },
        },
        graph: empty
          ? { n_entities: 0, n_edges: 0, by_kind: {} }
          : { n_entities: 4, n_edges: 2, by_kind: { site: 1, device: 3 } },
      };
    if (path.includes("/dashboard/activity?")) {
      const days = Number(path.split("days=")[1]);
      return {
        total: empty ? 0 : 5,
        peak: empty ? 0 : 4,
        series: Array.from({ length: days }, (_, i) => ({
          day: new Date(Date.UTC(2026, 11, 14 - days + 1 + i)).toISOString().slice(0, 10),
          n: empty ? 0 : i === 0 ? 1 : i === 2 ? 4 : 0,
        })),
      };
    }
    if (path.endsWith("/dashboard/events?limit=4") || path.includes("/dashboard/entities?"))
      return [];
    return original(path, signal);
  });
}

test("workspace activity links daily counts to the running total and resets the cursor on period change", async () => {
  mockOverview();
  await render();
  await openSection("overview");
  const cursor = () =>
    host.querySelector<HTMLInputElement>('[aria-label="Inspect activity by day"]')!;
  expect(host.querySelector(".ov-importance strong")?.textContent).toBe("0.81");
  expect(cursor().max).toBe("89");
  expect(cursor().getAttribute("aria-valuetext")).toBe("2026-12-14 UTC, 0 added, 5 so far");
  await click(host.querySelector<HTMLButtonElement>(".ov-stats button")!);
  expect(cursor().value).toBe("2");
  await fill(cursor(), "1");
  expect(cursor().getAttribute("aria-valuetext")).toContain("0 added, 1 so far");
  await click(button("7 days"));
  expect(cursor().max).toBe("6");
  expect(cursor().value).toBe("6");
  expect(host.querySelector(".ov-columns")?.children).toHaveLength(7);
});

test("workspace opens the matching entity kind and library status", async () => {
  mockOverview();
  await render();
  await openSection("overview");
  expect(host.querySelector(".ov-count")?.textContent).toContain("8");
  expect(host.querySelector("[data-state=expired] b")?.textContent).toBe("1");
  await click(host.querySelector<HTMLButtonElement>(".ov-type")!);
  expect(button("device").getAttribute("aria-checked")).toBe("true");
  expect(
    vi.mocked(api).mock.calls.some(([path]) => path.endsWith("entities?limit=500&kind=device")),
  ).toBe(true);
  await openSection("overview");
  await click(host.querySelector<HTMLButtonElement>('.ov-states [data-state="pinned"]')!);
  expect(
    vi
      .mocked(api)
      .mock.calls.some(
        ([path]) => path.startsWith("/api/memory/facts?") && path.includes("state=pinned"),
      ),
  ).toBe(true);
  expect(postJson).not.toHaveBeenCalled();
});

test("empty workspace keeps activity ranges and library navigation available", async () => {
  mockOverview(true);
  await render();
  await openSection("overview");
  expect(host.querySelector(".ov-importance strong")?.textContent).toBe("—");
  expect(host.textContent).toContain("No active memories");
  expect(host.textContent).toContain("No entities yet");
  await click(button("30 days"));
  expect(host.textContent).toContain("No memories added in this period");
  expect(host.querySelector(".ov-scrub")).toBeNull();
  await click(host.querySelector<HTMLButtonElement>(".ov-head button:last-child")!);
  expect(vi.mocked(api).mock.calls.some(([path]) => path.includes("state=all"))).toBe(true);
});

test("adherence changes all six metrics and the daily breakdown together", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (!path.includes("/dashboard/adherence?")) return original(path, signal);
    const populated = path.endsWith("days=7");
    return {
      read_calls: populated ? 27 : 0,
      write_calls: populated ? 20 : 0,
      read_write_ratio: populated ? 1.35 : 0,
      lesson_surfaces: populated ? 12 : 0,
      lesson_followed: populated ? 3 : 0,
      lesson_missed: populated ? 1 : 0,
      lesson_followthrough: populated ? 0.75 : 0,
      prepare_rate: populated ? 0.5 : 0,
      prepare_calls: populated ? 1 : 0,
      series: populated
        ? [
            { day: "2026-12-10", read: 12, write: 4, prepare: 1 },
            { day: "2026-12-11", read: 15, write: 16, prepare: 0 },
          ]
        : [],
    };
  });
  await render();
  await openSection("adherence");
  const cards = () =>
    Array.from(host.querySelectorAll(".adh-rates strong, .adh-totals dd"), (n) => n.textContent);
  expect(cards()).toEqual(["50%", "75%", "27", "20", "1", "1.35"]);
  expect(host.textContent).toContain("1 of 2 write days");
  expect(host.textContent).toContain("3 of 4 confirmed");
  expect(host.textContent).toContain("12 appearances");
  expect(host.querySelectorAll("[data-prepared=true]")).toHaveLength(1);
  expect(Array.from(host.querySelectorAll(".adh-columns b"), (n) => n.textContent)).toEqual([
    "16",
    "31",
  ]);
  expect(host.querySelector(".adh-day")?.textContent).toContain("No preparation");
  await click(host.querySelector<HTMLButtonElement>(".adh-columns button")!);
  expect(host.querySelector(".adh-day")?.textContent).toContain("Prepared");
  await click(button("View 1 day without prep"));
  expect(host.querySelectorAll(".adh-columns button")).toHaveLength(1);
  expect(cards()).toEqual(["50%", "75%", "15", "16", "0", "0.94"]);
  await click(button("Show all days"));
  expect(host.querySelectorAll(".adh-columns button")).toHaveLength(2);
  await click(button("View 1 day without prep"));
  await click(button("30 days"));
  expect(button("30 days").getAttribute("aria-checked")).toBe("true");
  expect(cards()).toEqual(["—", "—", "0", "0", "0", "—"]);
  expect(host.querySelector(".adh-columns")).toBeNull();
  expect(host.textContent).toContain("No memory calls in this period");
  await click(button("7 days"));
  expect(host.querySelectorAll(".adh-columns button")).toHaveLength(2);
});

test("adherence distinguishes missing outcomes from misses and shares the Lessons period", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.includes("/dashboard/lessons?")) return { per_lesson: [] };
    if (!path.includes("/dashboard/adherence?")) return original(path, signal);
    return {
      read_calls: 2,
      write_calls: 0,
      prepare_calls: 1,
      prepare_rate: 0,
      lesson_surfaces: 8,
      lesson_followed: 0,
      lesson_missed: path.endsWith("days=1") ? 1 : 0,
      lesson_followthrough: 0,
      series: [{ day: "2026-12-10", read: 2, write: 0, prepare: 1 }],
    };
  });
  await render();
  await openSection("adherence");
  expect(host.textContent).toContain("No confirmed outcomes");
  expect(host.querySelector(".adh-follow strong")?.textContent).toBe("—");
  expect(host.querySelector(".adh-prepare strong")?.textContent).toBe("—");
  expect(host.querySelector(".adh-prepare button")).toBeNull();
  await click(button("1 day"));
  expect(host.querySelector(".adh-follow strong")?.textContent).toBe("0%");
  await click(button("Review lessons"));
  expect(currentTab).toBe("lessons");
  expect(button("1 day").getAttribute("aria-checked")).toBe("true");
  expect(vi.mocked(api).mock.calls.some(([path]) => path.endsWith("lessons?days=1"))).toBe(true);
});

test("entity filters keep the shared table in a single scroll viewport", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("/dashboard/stats")) return { graph: { by_kind: { device: 1, project: 1 } } };
    if (path.includes("/dashboard/entities?"))
      return [
        { id: 1, name: "branch", mentions: 8, last_seen: 1000, kind: "device" },
        { id: 2, name: "backup", mentions: 3, last_seen: 2000, kind: "project" },
      ].filter((row) => !path.includes("&kind=") || path.endsWith(`&kind=${row.kind}`));
    return original(path, signal);
  });
  await render();
  await openSection("entities");
  const table = () => host.querySelector<HTMLTableElement>('[data-slot="table"]')!;
  expect(table().querySelectorAll("tbody tr")).toHaveLength(2);
  const viewport = table().closest('[data-slot="scroll-area-viewport"]')!;
  expect(viewport).not.toBeNull();
  expect(viewport.parentElement?.closest('[data-slot="scroll-area-viewport"]')).toBeNull();
  const options = host.querySelectorAll<HTMLElement>('[aria-label="Entity kind"] [role=radio]');
  await click(options[1]);
  expect(options[1].getAttribute("aria-checked")).toBe("true");
  expect(table().querySelectorAll("tbody tr")).toHaveLength(1);
  expect(table().textContent).toContain("branch");
  expect(table().textContent).not.toContain("backup");
});

function mockEntityDirectory() {
  const original = vi.mocked(api).getMockImplementation()!;
  const rows = Array.from({ length: 6 }, (_, i) => ({
    id: i + 1,
    name: `branch-${i + 1}`,
    kind: "device",
    mentions: 5 - i,
    last_seen: 1700000000 + i,
  }));
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("/dashboard/stats"))
      return { graph: { n_entities: 6, by_kind: { device: 6 } } };
    if (path.includes("/dashboard/entities?")) return rows;
    if (path.includes("/dashboard/entity_events?")) return { events: [] };
    return original(path, signal);
  });
}

test("entity search and the empty-mentions filter update the towers and list together", async () => {
  mockEntityDirectory();
  await render();
  await openSection("entities");
  const towers = () => host.querySelectorAll(".en-building");
  const rows = () => host.querySelectorAll(".en-table tbody tr");
  expect(towers()).toHaveLength(5);
  expect(rows()).toHaveLength(6);
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Next entities"]')!);
  expect(towers()).toHaveLength(1);
  expect(towers()[0].textContent).toContain("branch-6");
  await click(button("No mentions"));
  expect(rows()).toHaveLength(1);
  expect(rows()[0].textContent).toContain("branch-6");
  await fill(host.querySelector<HTMLInputElement>(".en-head input")!, "BRANCH-2");
  expect(host.textContent).toContain("No matching entities");
  await click(button("No mentions"));
  expect(towers()[0].textContent).toContain("branch-2");
  expect(rows()).toHaveLength(1);
  await click(button("branch-2"));
  expect(vi.mocked(api).mock.calls.some(([path]) => path.includes("entityName=branch-2"))).toBe(
    true,
  );
});

test("entity inspector follows the selected row across tower pages without changing memory", async () => {
  mockEntityDirectory();
  await render();
  await openSection("entities");
  await click(host.querySelectorAll<HTMLButtonElement>(".en-building")[4]);
  const current = () => document.querySelector(".kit-drawer-title")?.textContent;
  expect(current()).toBe("branch-5");
  await click(document.querySelector<HTMLButtonElement>('[aria-label="Next row"]')!);
  expect(current()).toBe("branch-6");
  expect(host.querySelector(".en-building[aria-pressed=true]")?.textContent).toContain("branch-6");
  expect(
    vi.mocked(api).mock.calls.some(([path]) => path.endsWith("entity_events?entity_id=6&limit=20")),
  ).toBe(true);
  expect(document.querySelector(".en-history")?.textContent).toContain("No active events");
  expect(postJson).not.toHaveBeenCalled();
});

test("event details scroll independently of revision-safe actions and padded confirmations", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  const entry = {
    ulid: "9-1",
    timestamp: 1797500000,
    event_type: "fact",
    top_entities: [{ name: "branch-west", kind: "device" }],
    content: `Export saved\n/backups/${"a".repeat(300)}.rsc`,
    tier: "working",
    access_count: 0,
    importance: 0.5,
    metadata: { source: "legacy", pinned: false, goal_status: null },
    edges_in: [],
    edges_out: [],
  };
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("events?limit=1000")) return [entry];
    if (path.endsWith("event/9-1")) return entry;
    if (path.endsWith("event/9-2"))
      return { ...entry, ulid: "9-2", metadata: { ...entry.metadata, pinned: true } };
    return original(path, signal);
  });
  vi.mocked(postJson).mockResolvedValue({ ulid: "9-2" });
  await render();
  await openSection("timeline");
  await click(host.querySelector<HTMLElement>(".jt-row[data-group=false]")!);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const viewport = dialog.querySelector('[data-slot="scroll-area-viewport"]')!;
  const body = viewport.querySelector(".monitor-dialog-body")!;
  expect(body.textContent).toContain(entry.content);
  expect(body.textContent).toContain("50%");
  expect(body.textContent).toContain("legacy");
  expect(dialog.querySelector(".monitor-dialog-foot")?.contains(button("Pin"))).toBe(true);
  expect(viewport.contains(button("Open in library"))).toBe(false);
  await click(button("Delete"));
  expect(
    document.querySelector('[role="alertdialog"] .monitor-dialog-body')?.textContent,
  ).toContain("Permanently remove");
  await click(button("Cancel"));
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Pin"));
  expect(postJson).toHaveBeenCalledWith("/api/memory/dashboard/pin/9-1", {});
  expect(button("Unpin")).toBeDefined();
  await click(button("Open in library"));
  expect(host.querySelector(".memory-library")).not.toBeNull();
  expect(vi.mocked(api).mock.calls.some(([path]) => path.includes("entityName=branch-west"))).toBe(
    true,
  );
});

test("performance separates window metrics from sampled calls, filters and sorts tool details", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (!path.includes("/dashboard/perf?")) return original(path, signal);
    if (path.endsWith("hours=1")) return { total_calls: 0 };
    const tool = (name: string, count: number, ms: number, errors: number) => ({
      name,
      count,
      avg: ms,
      p50: ms,
      p95: ms,
      p99: ms,
      max: ms,
      errors,
    });
    return {
      total_calls: 200,
      window_hours: 24,
      error_count: 1,
      by_tool: [tool("lookup", 150, 10, 0), tool("save", 50, 90, 1)],
      recent: [
        {
          tool: "save",
          ts: 120,
          ms: 90,
          success: false,
          stages: { stages: ["checks 90ms"], stopped: "checks" },
        },
        { tool: "lookup", ts: 60, ms: 10, success: true },
      ],
      turns: [
        {
          first_ts: 120,
          tools: ["save"],
          total_ms: 90,
          n_errors: 1,
          context: { event_type: "lesson", content: "Retry later" },
        },
      ],
      timeline_buckets: [
        { hours_ago: 0, count: 150, avg_ms: 10 },
        { hours_ago: 1, count: 50, avg_ms: 90 },
      ],
    };
  });
  await render();
  await openSection("perf");
  expect(
    Array.from(host.querySelectorAll(".mp-metrics .monitor-metric-value"), (n) => n.textContent),
  ).toEqual(["200", "30 ms", "90 ms", "99.5%"]);
  expect(host.querySelector(".mp-plot svg")?.getAttribute("aria-label")).toBe("Latest 2 calls");
  await click(button("Volume"));
  expect(host.querySelector(".mp-plot svg")?.getAttribute("aria-label")).toBe("Calls per hour");
  const names = () => Array.from(host.querySelectorAll(".mp-table tbody th"), (n) => n.textContent);
  expect(names()).toEqual(["lookup", "save"]);
  await click(button("p95"));
  expect(names()).toEqual(["save", "lookup"]);
  const search = host.querySelector<HTMLInputElement>('[aria-label="Filter by tool"]')!;
  await fill(search, "LOOK");
  expect(names()).toEqual(["lookup"]);
  await click(button("Failures only"));
  expect(host.textContent).toContain("No matching failures");
  await fill(search, "");
  expect(names()).toEqual(["save"]);
  await click(button("Recent calls1"));
  expect(host.textContent).toContain("Stopped at checks");
  await click(button("Turns1"));
  expect(host.textContent).toContain("Retry later");
  await click(button("1h"));
  expect(host.textContent).toContain("No calls in this window");
  expect(host.querySelector(".mp-plot")).toBeNull();
});

test("startup prompts only for the current host boot and never downloads on its own", async () => {
  vi.stubGlobal("WebSocket", undefined);
  const onModels = vi.fn();
  const renderSetup = async (bootId: string, downloads: boolean, running = false) => {
    vi.mocked(api).mockResolvedValue({
      setup: {
        bootId,
        phase: running ? "downloading" : "missing",
        manual: !running,
        waiting: true,
        missing: ["mini"],
        required: [{ key: "mini", uses: ["Memory", "Tools"] }],
      },
      engine: { mode: "hybrid", downloads },
      models: [
        {
          key: "mini",
          bytes: 10000000,
          installed: false,
          repo: "test/model",
          revision: "abc",
          job: running
            ? {
                status: "running",
                source: "download",
                startedAt: Date.now() - 2000,
                elapsedMs: 2000,
                total: 10000000,
                done: 5000000,
              }
            : undefined,
        },
      ],
      index: { generations: [] },
      tools: { status: "unavailable", done: 0, total: 10 },
      toolSearch: true,
    });
    await act(async () =>
      root.render(h(MemoryStartup, { key: `${bootId}-${downloads}`, onModels })),
    );
  };
  try {
    await renderSetup("boot-a", false);
    expect(document.body.textContent).toContain("Downloads are disabled");
    expect(button("Download")).toBeUndefined();
    expect(button("Import")).toBeDefined();
    await click(button("Models & indexes"));
    expect(onModels).toHaveBeenCalledOnce();
    await renderSetup("boot-a", true);
    expect(document.body.textContent).not.toContain("Set up memory");
    await renderSetup("boot-b", true);
    expect(button("Download")).toBeDefined();
    await renderSetup("boot-c", true, true);
    expect(document.body.textContent).toContain("Estimated finish");
    expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe(
      "50",
    );
    expect(button("Cancel transfer")).toBeDefined();
    expect(postJson).not.toHaveBeenCalled();
  } finally {
    sessionStorage.removeItem("memory-setup-dismissed");
  }
});

test("model downloads run independently and selection confirms installed replacements", async () => {
  vi.stubGlobal("WebSocket", undefined);
  const model = {
    installed: false,
    present: false,
    revision: "a".repeat(40),
    repo: "test/model",
    dim: 384,
    bytes: 12000000,
  };
  vi.mocked(api).mockResolvedValue({
    engine: { ...defaults, diskMB: 512 },
    models: [
      { ...model, key: "mini", installed: true, present: true },
      { ...model, key: "english" },
      { ...model, key: "mpnet", job: { status: "running", total: model.bytes, done: 10 } },
    ],
    tools: { status: "ready", done: 1, total: 1 },
    index: null,
    toolSearch: true,
    rss: 1,
  });
  await act(async () => root.render(h(MemoryEngine, {})));
  expect(button("Install").disabled).toBe(false);
  expect(button("Re-download").disabled).toBe(false);
  await click(button("Download models"));
  expect(document.body.textContent).toContain("1 of 2 selected");
  await click(button("Select all"));
  expect(postJson).not.toHaveBeenCalled();
  const gate = Promise.withResolvers<unknown>();
  vi.mocked(postJson).mockReturnValueOnce(gate.promise);
  await click(button("Download selected · 24.0 MB"));
  expect(postJson).toHaveBeenCalledWith("/api/memory/models", {
    key: "mini",
    action: "redownload",
  });
  expect(postJson).toHaveBeenCalledWith("/api/memory/models", {
    key: "english",
    action: "install",
  });
  expect(postJson).toHaveBeenCalledTimes(2);
  expect(button("Cancel").disabled).toBe(false);
  await click(button("Cancel"));
  expect(postJson).toHaveBeenLastCalledWith("/api/memory/models", {
    key: "mpnet",
    action: "cancel",
  });
  await act(async () => gate.resolve({}));
});

test("only the previous memory index can be deleted after explicit confirmation", async () => {
  vi.stubGlobal("WebSocket", undefined);
  const active = { id: 3, profile: "bge", state: "active", indexed: 104, pending: 0, failed: 0 };
  const previous = {
    id: 1,
    profile: "mini",
    state: "previous",
    indexed: 94,
    pending: 10,
    failed: 0,
  };
  let generations = [active, previous];
  vi.mocked(api).mockImplementation(async () => ({
    engine: { mode: "hybrid", diskMB: 512, profile: "bge", toolProfile: "bge" },
    models: [],
    tools: { status: "building", done: 272, total: 1348 },
    index: { generations, ready: true, serving: "bge" },
    toolSearch: true,
    rss: 1,
  }));
  vi.mocked(postJson).mockImplementationOnce(async () => {
    generations = [active];
    return { ok: true };
  });
  await act(async () => root.render(h(MemoryEngine, {})));
  expect(button("Rollback")).toBeTruthy();
  await click(button("Delete index"));
  expect(document.body.textContent).toContain("Delete index #1 · mini?");
  expect(document.body.textContent).toContain("MiniLM · Multilingual");
  await click(button("Keep index"));
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Delete index"));
  await click(button("Delete permanently"));
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/memory/indexes", {
    action: "deletePrevious",
    generationId: 1,
    confirm: true,
  });
  expect(host.textContent).toContain("#3 · bge · active");
  expect(host.textContent).not.toContain("#1 · mini");
  expect(button("Rollback")).toBeUndefined();
  expect(button("Delete index")).toBeUndefined();
});

test("model cards compare revisions explicitly and confirm before replacing or deleting files", async () => {
  vi.stubGlobal("WebSocket", undefined);
  const original = vi.mocked(api).getMockImplementation()!;
  const model = {
    key: "mini",
    installed: true,
    present: true,
    revision: "a".repeat(40),
    repo: "test/model",
    dim: 384,
    bytes: 12000000,
    check: { status: "changed", revision: "b".repeat(40), checkedAt: 1 },
  };
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path === "/api/memory/engine")
      return {
        engine: {
          mode: "hybrid",
          downloads: true,
          diskMB: 512,
          profile: "mini",
          toolProfile: "mini",
        },
        models: [model],
        tools: { status: "ready", done: 1, total: 1 },
        index: null,
        toolSearch: true,
        rss: 1,
      };
    return original(path, signal);
  });
  await act(async () => root.render(h(MemoryEngine, {})));
  expect(host.textContent).toContain("New revision");
  expect(host.textContent).toContain("aaaaaaaa");
  expect(host.textContent).toContain("bbbbbbbb");
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Check for updates"));
  expect(postJson).toHaveBeenLastCalledWith("/api/memory/models", { action: "check", key: "mini" });
  await click(button("Check all for updates"));
  expect(postJson).toHaveBeenLastCalledWith("/api/memory/models", { action: "check" });
  await click(button("Re-download"));
  expect(postJson).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).toContain("same pinned revision");
  await click(button("Download 12.0 MB"));
  expect(postJson).toHaveBeenLastCalledWith("/api/memory/models", {
    key: "mini",
    action: "redownload",
  });
  await click(button("Remove"));
  await click(button("Keep model"));
  expect(postJson).toHaveBeenCalledTimes(3);
  await click(button("Remove"));
  await click(button("Remove files"));
  expect(postJson).toHaveBeenLastCalledWith("/api/memory/models", {
    key: "mini",
    action: "remove",
  });
});

test("arcs preview stays read-only and selects model and local groups with the same id independently", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  const arc = {
    id: 1,
    entity: "edge",
    title: "edge",
    started: 1000,
    ended: 4000,
    n_events: 2,
    summary: "Watch link health",
  };
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("arcs?preview=1"))
      return [
        { ...arc, source: "preview" },
        { ...arc, source: "ollama", title: "Maintenance" },
      ];
    if (path.includes("/arc_events?"))
      return [1, 2].map((n) => ({
        ulid: `${n}-1`,
        timestamp: n,
        content: path.includes("source=preview") ? "Preview fact" : "Model fact",
        event_type: "fact",
        top_entities: [{ name: "edge" }],
      }));
    return original(path, signal);
  });
  await render();
  await openSection("arcs");
  expect(host.querySelectorAll(".ma-points button")).toHaveLength(2);
  expect(host.querySelector(".ma-events")?.textContent).toContain("Preview fact");
  await click(host.querySelectorAll<HTMLElement>(".ma-option")[1]);
  expect(host.querySelector(".ma-events")?.textContent).toContain("Model fact");
  expect(host.querySelector(".ma-summary")?.textContent).toContain("Watch link health");
  await fill(host.querySelector<HTMLInputElement>(".ma-index input")!, "unknown");
  expect(host.textContent).toContain("No matching arcs");
  await click(button("Clear filters"));
  expect(host.querySelector(".ma-summary")?.textContent).toContain("Watch link health");
  await click(button("Cluster arcs"));
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Cancel"));
  expect(postJson).not.toHaveBeenCalled();
});

test("arc filters keep event numbers and paging reaches a single trailing event", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("arcs?preview=1"))
      return [
        {
          id: 8,
          source: "local",
          entity: "edge",
          title: "edge",
          summary: "",
          started: 1000,
          ended: 25000,
          n_events: 25,
        },
      ];
    if (path.includes("/arc_events?")) {
      const last = path.endsWith("offset=24");
      return Array.from({ length: last ? 1 : 24 }, (_, i) => ({
        ulid: `edge-${last ? 25 : i + 1}`,
        timestamp: last ? 25 : i + 1,
        content: last ? "Final check" : `Change ${i + 1}`,
        event_type: i === 1 ? "lesson" : "fact",
        top_entities: [{ name: "edge" }],
      }));
    }
    return original(path, signal);
  });
  await render();
  await openSection("arcs");
  expect(host.querySelectorAll(".ma-ribbon")).toHaveLength(23);
  const lesson = [...host.querySelectorAll<HTMLButtonElement>(".ma-types button")].find((b) =>
    b.textContent?.includes("lesson"),
  )!;
  await click(lesson);
  expect(host.querySelectorAll(".ma-event")).toHaveLength(1);
  expect(host.querySelector(".ma-order")?.textContent).toBe("02");
  expect(host.querySelectorAll('.ma-stop [data-muted="true"]')).toHaveLength(23);
  await click(host.querySelector<HTMLElement>('[aria-label="Show full event text"]')!);
  expect(host.querySelector(".ma-copy")?.getAttribute("data-full")).toBe("true");
  await click(button("Next"));
  expect(host.querySelectorAll(".ma-ribbon")).toHaveLength(0);
  expect(host.querySelector(".ma-points")?.textContent).toBe("25");
  expect(host.querySelector(".ma-copy")?.textContent).toBe("Final check");
  expect(button("Next").disabled).toBe(true);
  await click(button("Previous"));
  expect(host.querySelectorAll(".ma-event")).toHaveLength(24);
  expect(postJson).not.toHaveBeenCalled();
});

const recallItem = (id: number) => ({
  ...fact,
  id,
  revision: 2,
  content: `Memory ${id}`,
  reasons: ["Pinned"],
  applicability: "applicable",
  ranking: { score: 41, bm25: 0.1, vector: 0.97 },
});
const recallResult = {
  items: [recallItem(2), recallItem(1), recallItem(4)],
  context: "Exact preview\nwith scope footer",
  warnings: ["Stale source"],
  truncated: true,
  constraintsOmitted: 1,
  applicableScopes: [{ entityName: "edge", scope: "device" }],
  conflicts: [{ key: "uplink", memories: [fact] }],
  retrieval: { mode: "hybrid", elapsedMs: 32, model: "bge" },
};
test("legacy Recall lab and debugger reopen a single Recall view", async () => {
  const key = "memory-section";
  const old = sessionStorage.getItem(key);
  try {
    for (const saved of ["recall", "view:recall", "ranking", "view:ranking"]) {
      sessionStorage.setItem(key, saved);
      expect(lastPage()).toBe("ranking");
    }
    await render();
    expect(button("Recall lab")).toBeUndefined();
    await openSection("ranking");
    await click(host.querySelector<HTMLElement>(".rc-examples button")!);
    expect(host.querySelector<HTMLInputElement>('[aria-label="Query"]')!.value).toContain(
      "RouterOS",
    );
    expect(postJson).not.toHaveBeenCalled();
  } finally {
    if (old === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, old);
  }
});
test("scoped recall compares matching revisions and keeps the model context and policy warnings", async () => {
  await render();
  await openSection("ranking");
  await fill(host.querySelector<HTMLInputElement>('[aria-label="Recall scope"]')!, "edge");
  await fill(host.querySelector<HTMLInputElement>('[aria-label="Query"]')!, "فن یدکی صدا می‌دهد");
  await click(host.querySelector<HTMLElement>('[aria-label="Include related entities"]')!);
  vi.mocked(postJson)
    .mockResolvedValueOnce({
      ...recallResult,
      items: [recallItem(1), recallItem(2), { ...recallItem(4), revision: 1 }],
      retrieval: { mode: "lexical", elapsedMs: 6 },
    })
    .mockResolvedValueOnce(recallResult);
  await click(button("Run recall"));
  expect(postJson).toHaveBeenCalledTimes(2);
  for (const mode of ["lexical", "hybrid"]) {
    expect(postJson).toHaveBeenCalledWith("/api/memory/recall", {
      query: "فن یدکی صدا می‌دهد",
      entityName: "edge",
      includeRelated: false,
      limit: 10,
      maxChars: 6000,
      explain: true,
      mode,
    });
  }
  expect(host.querySelector(".rc-entry")?.textContent).toContain("0.970");
  expect(host.textContent).toContain("Stale source");
  expect(host.textContent).toContain("Omitted constraints");
  expect(host.querySelector('[aria-label="Conflicting memories"]')?.textContent).toContain(
    "uplink",
  );
  await click(button("Compare"));
  expect(host.querySelectorAll(".rc-ranks > svg path")).toHaveLength(2);
  expect(host.querySelector(".rc-ranks")?.textContent).toContain("New");
  await click(button("Context"));
  expect(host.querySelector(".rc-context pre")?.textContent).toBe(recallResult.context);
  expect(postJson).toHaveBeenCalledTimes(2);
  await click(button("Lexical only"));
  expect(host.querySelector(".rc-output")).toBeNull();
  vi.mocked(postJson).mockResolvedValueOnce({
    ...recallResult,
    items: [],
    retrieval: { mode: "lexical", elapsedMs: 2 },
  });
  await click(button("Run recall"));
  expect(postJson).toHaveBeenCalledTimes(3);
  expect(host.textContent).toContain("No matching memories");
  expect(button("Compare")).toBeUndefined();
});
test("debugger keeps its explicit global rerank override, failure recovery and record inspector", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (path.endsWith("/dashboard/event/2-2"))
      return {
        ulid: "2-2",
        event_type: "lesson",
        content: "Example memory",
        tier: "hot",
        access_count: 1,
        timestamp: 100,
        importance: 0.9,
        top_entities: [],
        metadata: {},
        edges_in: [],
        edges_out: [],
      };
    return original(path, signal);
  });
  await render();
  await openSection("ranking");
  await click(button("Debugger"));
  expect(button("Run recall").disabled).toBe(true);
  await fill(host.querySelector<HTMLInputElement>('[aria-label="Query"]')!, "fan");
  await click(host.querySelector<HTMLElement>('[aria-label="Rerank"]')!);
  vi.mocked(postJson)
    .mockResolvedValueOnce({ error: "Index unavailable" })
    .mockResolvedValueOnce({
      results: [
        { ulid: "2-2", tier: "hot", event_type: "lesson", content: "Example memory", rerank: 0.67 },
      ],
      n_total_in_workspace: 22,
      confidence: 0.81,
      elapsed_ms: 36,
      fallback: "Using keywords",
      mode: "lexical",
    });
  await click(button("Run recall"));
  expect(host.textContent).toContain("Index unavailable");
  await click(button("Run recall"));
  expect(postJson).toHaveBeenLastCalledWith("/api/memory/dashboard/recall", {
    query: "fan",
    top_k: 10,
    rerank: true,
  });
  expect(host.textContent).toContain("Using keywords");
  expect(host.textContent).toContain("0.670");
  await click(host.querySelector<HTMLElement>(".rc-entry")!);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Example memory");
});

function mockErrorHistory(load: (hours: number) => unknown) {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) => {
    if (!path.includes("/dashboard/errors?")) return original(path, signal);
    const hours = Number(path.split("hours=")[1]);
    return load(hours);
  });
}

test("memory errors filter the timeline and log locally and open the relevant destination", async () => {
  const now = Date.now() / 1000;
  const onFailedCalls = vi.fn();
  const load = vi.fn((hours: number) => ({
    hours,
    counts: { index: 1, memory_recall: 1 },
    errors: [
      {
        component: "index",
        message: "Local retrieval stage failed",
        note: "Check the serving profile",
        ts: now - 80,
      },
      {
        component: "memory_recall",
        message: "MCP call failed",
        note: "See Live Feed",
        ts: now - 90000,
      },
    ],
  }));
  mockErrorHistory(load);
  await act(async () => root.render(h(Workspace, { onFailedCalls })));
  await openSection("errors");
  expect(load).toHaveBeenCalledWith(168);
  expect(host.querySelectorAll(".err-buckets i")).toHaveLength(168);
  expect(host.querySelectorAll('.err-buckets [data-hit="true"]')).toHaveLength(2);
  expect(host.querySelectorAll(".err-entry")).toHaveLength(2);
  await click(host.querySelector<HTMLElement>(".err-buckets button:last-child")!);
  expect(host.querySelectorAll(".err-entry")).toHaveLength(1);
  expect(host.querySelector(".err-entry")?.textContent).toContain("index");
  await click(button("Clear filters"));
  await click(host.querySelector<HTMLElement>(".err-sources button")!);
  expect(host.querySelectorAll(".err-entry")).toHaveLength(1);
  await click(button("Open Live Feed"));
  expect(onFailedCalls).toHaveBeenCalledWith("memory_recall");
  await click(button("Clear filters"));
  await fill(host.querySelector<HTMLInputElement>('[aria-label="Search errors"]')!, "PROFILE");
  expect(host.querySelectorAll(".err-entry")).toHaveLength(1);
  const trigger = host.querySelector<HTMLElement>(".err-trigger")!;
  await click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await click(trigger);
  expect(load).toHaveBeenCalledTimes(1);
  vi.stubGlobal("WebSocket", undefined);
  await click(host.querySelector<HTMLElement>(".err-detail .monitor-btn")!);
  expect(host.textContent).toContain("Rebuild catalog");
  expect(postJson).not.toHaveBeenCalled();
});

test("errors preserve period totals when details are capped and flag missing history", async () => {
  const now = Date.now() / 1000;
  mockErrorHistory((hours) => ({
    hours,
    counts: { index: 132 },
    errors: Array.from({ length: 100 }, (_, i) => ({
      component: "index",
      message: "Failed",
      note: "Review",
      ts: now - 60 * (i + 1),
    })),
  }));
  await render();
  await openSection("errors");
  expect(host.querySelector(".err-number strong")?.textContent).toBe("132");
  expect(host.textContent).toContain("latest 100 of 132");
  expect(host.querySelector('.err-buckets [data-partial="true"]')).not.toBeNull();
  expect(host.querySelectorAll(".err-entry")).toHaveLength(10);
  await click(button("Show more"));
  expect(host.querySelectorAll(".err-entry")).toHaveLength(20);
  await click(host.querySelector<HTMLElement>(".err-buckets button")!);
  expect(host.textContent).toContain("No matching errors");
  await click(button("Clear filters"));
  expect(host.querySelectorAll(".err-entry")).toHaveLength(10);
});

test("empty error windows are distinct from request failures and can be refreshed", async () => {
  let failed = true;
  mockErrorHistory((hours) => {
    if (hours === 24 && failed) throw new Error("History unavailable");
    return { hours, counts: {}, errors: [] };
  });
  await render();
  await openSection("errors");
  await click(button("1 hour"));
  expect(host.querySelectorAll(".err-buckets i")).toHaveLength(60);
  expect(host.textContent).toContain("No memory errors recorded");
  await click(button("24 hours"));
  expect(host.textContent).toContain("History unavailable");
  expect(host.querySelector(".err-number")).toBeNull();
  failed = false;
  await click(host.querySelector<HTMLElement>('[aria-label="Refresh errors"]')!);
  expect(host.querySelectorAll(".err-buckets i")).toHaveLength(72);
  expect(host.querySelector(".err-overview")?.getAttribute("data-clear")).toBe("true");
  expect(postJson).not.toHaveBeenCalled();
});

test("verified external models require explicit consent before routing both indexes", async () => {
  vi.stubGlobal("WebSocket", undefined);
  const profile = `custom:${"f".repeat(64)}`;
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, signal) =>
    path !== "/api/memory/engine"
      ? original(path, signal)
      : {
          engine: { ...defaults, profile: "bge", toolProfile: "bge" },
          version: "fixture",
          models: [],
          providers: [
            {
              id: "fixture",
              name: "Lab",
              url: "https://example.test/v1",
              models: ["chat", "embed-large"],
              verified: [{ model: "embed-large", dim: 3072, profile }],
            },
          ],
          tools: { status: "ready", done: 1, total: 1 },
          index: null,
          toolSearch: true,
          rss: 1,
        },
  );
  await render();
  await openSection("models");
  expect(button("Add provider")).toBeUndefined();
  await click(button("Embedding sources"));
  expect(button("Add provider")).toBeTruthy();
  expect(host.textContent).toContain("1 OF 2 MODELS");
  await click(button("Show all"));
  expect(host.textContent).toContain("2 OF 2 MODELS");
  await click(button("Use for both"));
  expect(document.body.textContent).toContain("memories, tool descriptions");
  await click(button("Cancel"));
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Use for both"));
  await act(async () => document.querySelector<HTMLFormElement>("#mp-form")!.requestSubmit());
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/memory/engine", {
    version: "fixture",
    engine: {
      ...defaults,
      profile,
      toolProfile: profile,
      allowCloudMemory: true,
      allowCloudTools: true,
    },
  });
});

test("embedding assignments preview the enabled collection and leave the other profile intact", async () => {
  vi.stubGlobal("WebSocket", undefined);
  const original = vi.mocked(api).getMockImplementation()!;
  const profile = `custom:${"a".repeat(64)}`;
  const engine = { ...defaults, profile: "mini", toolProfile: profile, allowCloudTools: true };
  vi.mocked(api).mockImplementation(async (path, signal) =>
    path !== "/api/memory/engine"
      ? original(path, signal)
      : {
          version: "current",
          engine,
          models: [{ key: "mini", installed: true, dim: 384 }],
          index: null,
          toolSearch: true,
          tools: { status: "ready", profile, done: 1, total: 1 },
          providers: [
            { id: "unused", name: "Unused", url: "https://unused.test", models: [], verified: [] },
            {
              id: "active",
              name: "Lab",
              url: "https://example.test",
              models: ["embed-large", "custom-vectors"],
              verified: [{ model: "custom-vectors", dim: 3072, profile }],
            },
          ],
        },
  );
  await render();
  await openSection("settings");
  await click(button("Embedding sources"));
  expect(host.querySelector(".em-map")?.textContent).toContain("3,072 dimensions");
  expect(host.querySelector(".mp-source")?.textContent).toContain("Lab");
  expect(host.querySelector(".em-preview")).toBeNull();
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Local model"]')!);
  const rows = host.querySelectorAll(".em-preview > div");
  expect(rows[0].textContent).toContain("Unchanged");
  expect(rows[1].textContent).toContain("custom-vectors");
  expect(rows[1].querySelector("strong")?.textContent).toContain("MiniLM");
  await click(button("Switch model"));
  expect(document.body.textContent).toContain("Tool catalog only");
  await click(button("Cancel"));
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Switch model"));
  await click(button("Confirm switch"));
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/memory/engine", {
    version: "current",
    engine: { ...engine, toolProfile: "mini", allowCloudTools: false },
  });
});

test("dependency timeline opens past edges, protects retirement with the version and leaves live reads opt-in", async () => {
  vi.useFakeTimers();
  await render();
  await click(
    [...host.querySelectorAll<HTMLElement>(".memory-subject")].find((el) =>
      el.querySelector("small")?.textContent?.startsWith("router ·"),
    )!,
  );
  const relation = {
    id: 8,
    from: "edge",
    to: "uplink",
    relationType: "uses_gateway",
    validFrom: 100,
    createdAt: 200,
    validTo: null,
    closedAt: null,
  };
  vi.mocked(postJson).mockResolvedValue({ relations: [relation], nextOffset: null });
  await click(button("Dependency history"));
  await act(async () => vi.advanceTimersByTime(180));
  expect(document.body.textContent).toContain("edge → uses_gateway → uplink");
  await click(button("At start"));
  await act(async () => vi.advanceTimersByTime(180));
  expect(postJson).toHaveBeenCalledWith(
    "/api/memory/dependencies/snapshot",
    expect.objectContaining({ at: 100, entityName: "edge" }),
  );
  expect(document.querySelector('[aria-label="Dependency timeline"]')).toBeTruthy();
  await click(button("Versions"));
  await act(async () => vi.advanceTimersByTime(180));
  await click(button("Retire"));
  await click(button("Retire relation"));
  expect(postJson).toHaveBeenCalledWith(
    "/api/memory/dependencies/retire",
    expect.objectContaining({ expectedId: 8, from: "edge", to: "uplink" }),
  );
  await click(button("Drift"));
  expect(vi.mocked(postJson).mock.calls.filter(([p]) => p.includes("reconcile"))).toHaveLength(0);
  await click(button("Build timings"));
  expect(document.body.textContent).toContain("Enter measured CI durations");
});
