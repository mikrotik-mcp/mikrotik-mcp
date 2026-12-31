import { test, expect, vi } from "vite-plus/test";
import {
  buildBatchGithubIssuePayload,
  buildGithubIssuePayload,
  formatFeedbackMemoryContent,
  emphasizeFeedbackMarkdown,
  syncFeedbackToMemory,
  FEEDBACK_MEMORY_ENTITY,
} from "../src/feedback/memory-sync";
import { normalizeSubmitFeedbackInput, sanitizeFeedbackText } from "../src/feedback/types";
import { openMemoryStore } from "../src/memory/store";
import { openFeedbackStore } from "../src/feedback/store";
import {
  tokenSimilarity,
  trigramSimilarity,
  normalizeOperation,
  tokenizeCanonical,
  scoreFeedbackSimilarity,
} from "../src/feedback/dedup";

vi.mock("bun:sqlite", () => import("./_stubs/sqlite"));
const report = {
  kind: "bug",
  impact: "blocker",
  title: "Parsing queue identifiers fails",
  detail: "Queue names containing spaces are not recognized",
  tags: [],
  force_new: false,
} as const;
test("feedback search, workflow counts and grouped GitHub markdown track distinct issues", async () => {
  const db = await openFeedbackStore(":memory:");
  try {
    const plain = db.submit({ ...report, tags: [] }).issue;
    const repeated = db.submit({ ...report, tags: [] }).issue;
    expect(repeated.id).toBe(plain.id);
    const items = ["read_queue", "edit_queue", "delete_queue", "edit_queue"].map(
      (operation, i) =>
        db.submit({
          ...report,
          title: i === 3 ? "Failed queue rename" : report.title,
          operation,
          tags: [],
          force_new: true,
          impact: i === 3 ? "suggestion" : "blocker",
          device: "edge",
          routeros_version: "7.18",
          agent_model: "agent",
          actual_error: i === 3 ? "missing queue" : "bad argument",
          expected: "accept the queue",
          workaround: "quote the queue",
          suggested_fix: "escape the spaces",
        }).issue,
    );
    const [first, second, third, fourth] = items;
    db.update(first!.id, { status: "in_progress" });
    const done = db.update(second!.id, {
      status: "resolved",
      version: "7.20",
      resolution: "quotes are escaped",
      replacement_tool: "update_queue",
    });
    const declined = db.update(third!.id, { status: "wont_fix" });
    const edit = db.update(
      fourth!.id,
      {
        title: "Rename queues",
        detail: "Renaming queues fails",
        expected: "rename completed",
        workaround: "use CLI",
        suggested_fix: "escape input",
        github_issue_url: "https://github.com/example/example/issues/42",
        tags: ["QoS", "qos"],
      },
      42,
    );
    expect(edit).toMatchObject({ memoryFactId: 42, tags: ["qos"], status: "open" });
    expect(db.summary()).toMatchObject({
      totalIssues: 5,
      totalOccurrences: 6,
      openIssues: 2,
      blockersOpen: 2,
      resolvedIssues: 1,
      inProgressIssues: 1,
      wontFixIssues: 1,
    });
    expect(db.list({ sort: "impact" }).items.at(-1)?.id).toBe(edit.id);
    expect(db.list({ sort: "occurrences" }).items[0]?.id).toBe(plain.id);
    expect(db.list({ sort: "recent", query: "unknown token" }).items).toHaveLength(0);
    expect(db.list({ sort: "recent" }).total).toBe(5);
    expect(db.list({ query: "mcp__mikrotik-mcp__edit_queue" }).total).toBe(2);
    for (const sort of ["occurrences", "recent", "impact", "first_seen"] as const) {
      const all = db.list({ sort });
      expect(db.list({ sort, limit: 2, offset: 2 })).toMatchObject({
        total: 5,
        items: all.items.slice(2, 4),
      });
      expect(db.list({ sort, limit: 2, offset: 20 })).toMatchObject({ total: 5, items: [] });
    }
    expect(db.list({ query: "!!!" }).total).toBe(0);
    expect(formatFeedbackMemoryContent(plain)).toContain("OPEN");
    expect(formatFeedbackMemoryContent(declined)).toContain("WONT_FIX");
    expect(formatFeedbackMemoryContent({ ...done, fixedInVersion: null })).toContain("RESOLVED");
    expect(emphasizeFeedbackMarkdown("")).toBe("");
    expect(emphasizeFeedbackMarkdown("`read_queue`")).toContain("read_queue");
    for (const issue of [
      plain,
      done,
      { ...plain, reopenedCount: 2, replacementTool: "new_tool" },
      { ...plain, fixedInVersion: "7.18" },
    ]) {
      const one = buildGithubIssuePayload(issue, []);
      expect(buildBatchGithubIssuePayload([{ issue }])).toEqual(one);
      expect(one.body).toContain(issue.title);
    }
    for (const group of [
      [plain, plain],
      [done, plain],
      [done, first!, declined, plain],
    ]) {
      const batch = buildBatchGithubIssuePayload(group.map((issue) => ({ issue })));
      for (const issue of group) expect(batch.body).toContain(`#${issue.id}`);
      expect(batch.body).not.toContain("undefined");
    }
    expect(() => db.update(999, { status: "open" })).toThrow();
    for (const [a, b] of [
      [plain.id, plain.id],
      [plain.id, 999],
      [999, plain.id],
    ] as const)
      expect(() => db.merge(a, b)).toThrow();
    expect(db.deleteIssues([])).toBe(0);
  } finally {
    db.close();
  }
});

test("canonical similarity handles short tokens, linker punctuation and unrelated operations", () => {
  expect(normalizeOperation(" ")).toBe("");
  expect(tokenizeCanonical("!!!")).toEqual([]);
  expect(tokenizeCanonical("network-interfaces configurations policies").length).toBeGreaterThan(3);
  expect(tokenSimilarity([], [])).toBe(1);
  expect(tokenSimilarity(["a"], [])).toBe(0);
  expect(tokenSimilarity(["a"], ["b"])).toBe(0);
  for (const [a, b, score] of [
    ["", "", 1],
    ["a", "", 0],
    ["x", "x", 1],
    ["ab", "abc", 0],
    ["abc", "xy", 0],
  ] as const)
    expect(trigramSimilarity(a, b)).toBe(score);
  const entry = { ...report, operation: "read_queue", actualError: "invalid queue identifier" };
  expect(scoreFeedbackSimilarity(entry, entry).matches).toBe(true);
  expect(scoreFeedbackSimilarity(entry, { ...entry, operation: "edit_queue" }).matches).toBe(false);
  for (const operation of [null, entry.operation]) {
    const other = {
      ...entry,
      kind: "missing_tool",
      actualError: "no such DNS server",
      operation,
    } as const;
    expect(scoreFeedbackSimilarity({ ...entry, operation }, other).score).toBeLessThan(1);
    expect(scoreFeedbackSimilarity(report, other).score).toBeLessThan(1);
  }
});
const memory = vi.hoisted(() => vi.fn());
vi.mock("../src/memory/accessor", () => ({ isMemoryEnabled: () => true, getMemoryStore: memory }));
test("feedback aliases require usable details and only actionable notes become shared lessons", async () => {
  const input = { kind: "bug", title: "Missing interface counters" };
  for (const key of ["description", "message"])
    expect(normalizeSubmitFeedbackInput({ ...input, [key]: "Empty response" }).detail).toBe(
      "Empty response",
    );
  expect(() => normalizeSubmitFeedbackInput(input)).toThrow();
  expect(sanitizeFeedbackText("  ")).toBeNull();
  const db = await openFeedbackStore(":memory:");
  const mem = await openMemoryStore(":memory:");
  memory.mockResolvedValue(mem);
  try {
    const plain = db.submit({ ...report, tags: [] }).issue;
    expect(await syncFeedbackToMemory(plain)).toBeNull();
    expect(memory).not.toHaveBeenCalled();
    for (const [i, fields] of [
      { workaround: "Retry once" },
      { replacementTool: "read_interfaces" },
      { fixedInVersion: "7.18" },
      { status: "resolved" as const },
    ].entries()) {
      const issue = { ...plain, id: plain.id + i, ...fields };
      expect(await syncFeedbackToMemory(issue)).toBeGreaterThan(0);
      expect(mem.scope(FEEDBACK_MEMORY_ENTITY).scope).toBe("shared");
    }
    expect(mem.stats().observations).toBe(4);
  } finally {
    db.close();
    mem.close();
  }
});
