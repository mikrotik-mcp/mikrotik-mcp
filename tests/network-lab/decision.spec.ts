import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { createContext } from "../../src/core/context";
import { decision } from "../../src/network-lab/decision";
import { networkLabTools } from "../../src/tools/network-lab";
import { reviewDraft } from "../../ui/observability/pages/network-lab/input-draft";

const noon = Date.parse("2026-01-01T12:00:00Z");
const action = {
  name: "use_backup",
  kind: "Decision",
  requires: ["return_path"],
  summary: "Switch to the backup VPN",
  state: "supported",
  at: noon,
};
const check = {
  name: "return_path",
  kind: "Check",
  requires: [],
  summary: "Branch can reach HQ",
  state: "supported",
  at: noon - 1000,
};
const delayed = { ...check, availableAt: noon + 1000 };

test("the MCP tool preserves the successful check but flags its late delivery", async () => {
  const tool = networkLabTools.find((t) => t.name === decision.id)!;
  const args = z.object(tool.inputSchema).parse({ reasoning: [action, delayed] });
  const result = await tool.handler(args, createContext());
  if (typeof result !== "string") throw new TypeError("Expected a JSON report.");
  const report = JSON.parse(result);
  expect(report.title).toBe("use_backup · Review");
  expect(report.columns.slice(6)).toEqual([
    "Available",
    "Received after decision",
    "Checked after decision",
  ]);
  expect(report.rows[0].slice(3)).toEqual([
    "Review",
    "return_path",
    "2026-01-01T12:00:00.000Z",
    "2026-01-01T12:00:00.000Z",
    "return_path",
    null,
  ]);
  expect(report.rows[1].slice(3)).toEqual([
    "Supported",
    null,
    "2026-01-01T11:59:59.000Z",
    "2026-01-01T12:00:01.000Z",
    null,
    null,
  ]);
});

test("legacy checks, immediate delivery and delivery exactly at the cutoff qualify", () => {
  for (const evidence of [
    check,
    { ...check, availableAt: check.at },
    { ...check, availableAt: noon },
  ]) {
    const { rows } = decision.run({ reasoning: [action, evidence] });
    expect(rows[0].slice(3, 5)).toEqual(["Supported", null]);
    expect(rows[0].slice(7)).toEqual([null, null]);
  }
});

test("a later check is distinct from a delayed result even when both block a decision", () => {
  const later = { ...check, name: "dns", at: noon + 1, availableAt: noon + 2 };
  const { rows } = decision.run({
    reasoning: [{ ...action, requires: [check.name, later.name] }, delayed, later],
  });
  expect(rows[0].slice(3, 5)).toEqual(["Review", "return_path, dns"]);
  expect(rows[0].slice(7)).toEqual(["return_path", "dns"]);
});

test("each decision uses its own event time, including for indirect evidence and replay", () => {
  const first = { ...action, availableAt: noon + 3000 };
  const next = { ...action, name: "keep_backup", at: noon + 1000 };
  const input = { reasoning: [first, next, delayed] };
  const report = decision.run(input);
  expect(report.rows.map((row) => row[3])).toEqual(["Review", "Supported", "Supported"]);
  expect(decision.run(input)).toEqual(report);
  const example = decision.run(decision.example);
  expect(example.rows[0].slice(3, 5)).toEqual(["Review", "Test 49"]);
  expect(example.rows[0][7]).toBe("Test 49");
});

test("timing does not excuse disputed, unverified, missing or cyclic dependencies", () => {
  for (const state of ["disputed", "unverified"]) {
    const { rows } = decision.run({ reasoning: [action, { ...check, state }] });
    expect(rows[0].slice(3, 5)).toEqual(["Review", "return_path"]);
  }
  expect(decision.run({ reasoning: [action] }).rows[0][3]).toBe("Incomplete");
  const cycle = { ...delayed, requires: [action.name] };
  expect(decision.run({ reasoning: [action, cycle] }).rows[0][3]).toBe("Cycle");
});

test("the dashboard and tool reject invalid or misspelled availability timestamps", () => {
  for (const fields of [
    { availableAt: check.at - 1 },
    { availableAt: noon + 0.5 },
    { availableAt: null },
    { availableAt: 8640000000000001 },
    { available_at: noon + 1000 },
  ]) {
    const input = { reasoning: [action, { ...check, ...fields }] };
    expect(() => decision.run(input)).toThrow();
    expect(reviewDraft(decision, JSON.stringify(input)).status).toBe("schema");
  }
});

const first = {
  ...check,
  subjectId: "branch-a/hq/vpn/return-path",
  at: noon - 60_000,
  availableAt: noon - 59_000,
};
const newer = {
  ...first,
  name: "recheck",
  state: "disputed",
  at: noon - 10_000,
  availableAt: noon - 5_000,
};

test("a known but uncited result is advisory until the decision actually cites it", async () => {
  const tool = networkLabTools.find((t) => t.name === decision.id)!;
  const input = { reasoning: [action, first, newer] };
  const args = z.object(tool.inputSchema).parse(input);
  const result = await tool.handler(args, createContext());
  if (typeof result !== "string") throw new TypeError("Expected a JSON report.");
  const report = JSON.parse(result);
  expect(report.title).toBe("use_backup · Supported");
  expect(report.columns[9]).toBe("Newer unlinked checks");
  expect(report.rows[0].slice(3, 5)).toEqual(["Supported", null]);
  expect(report.rows[0][9]).toBe(
    "recheck (disputed, checked 2026-01-01T11:59:50.000Z, available 2026-01-01T11:59:55.000Z)",
  );
  expect(report.rows[1][9]).toBeNull();
  const linked = { ...action, requires: [first.name, newer.name] };
  const { rows } = decision.run({ reasoning: [linked, first, newer] });
  expect(rows[0].slice(3, 5)).toEqual(["Review", "recheck"]);
  expect(rows[0][9]).toBeNull();
});

test("only newer results available by each decision count, regardless of record order", () => {
  const later = { ...action, name: "next", at: noon + 1000 };
  const late = { ...newer, availableAt: later.at };
  const { rows } = decision.run({ reasoning: [action, late, later, first] });
  expect(rows[0][9]).toBeNull();
  expect(rows[2][9]).toContain("recheck (disputed");
  for (const candidate of [
    { ...newer, at: first.at },
    { ...newer, subjectId: "branch-a/hq/vpn/mtu" },
    { ...newer, subjectId: undefined },
    { ...newer, kind: "Decision" },
    { ...newer, at: noon + 1, availableAt: undefined },
  ]) {
    expect(decision.run({ reasoning: [action, first, candidate] }).rows[0][9]).toBeNull();
  }
  expect(decision.run({ reasoning: [action, check, newer] }).rows[0][9]).toBeNull();
});

test("compare against the latest check per subject across the entire dependency chain", () => {
  const nested = { ...check, name: "path", kind: "Observation", requires: [first.name] };
  const indirect = { ...action, requires: [nested.name] };
  const other = { ...newer, name: "confirmed", state: "supported", availableAt: undefined };
  const report = decision.run({ reasoning: [indirect, nested, first, other] });
  expect(report.rows[0][9]).toContain("confirmed (supported");
  const latest = { ...first, name: "latest", at: noon - 1, availableAt: noon };
  const all = { ...nested, requires: [latest.name, first.name] };
  const { rows } = decision.run({ reasoning: [indirect, all, first, newer, latest] });
  expect(rows[0][9]).toBeNull();
  expect(rows[0][3]).toBe("Supported");
});

test("reject empty, oversized and invalid subject IDs in both input paths", () => {
  for (const subjectId of ["  ", "x".repeat(121), 5, null]) {
    const input = { reasoning: [action, { ...check, subjectId }] };
    expect(() => decision.run(input)).toThrow();
    expect(reviewDraft(decision, JSON.stringify(input)).status).toBe("schema");
  }
});
