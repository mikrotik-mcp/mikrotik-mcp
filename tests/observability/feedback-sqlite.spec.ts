import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { getConfig, setConfig } from "../../src/core/runtime";
import { closeFeedbackStore, feedbackRoutes } from "../../src/observability/feedback-routes";
vi.mock("bun:sqlite", () => import("../_stubs/sqlite"));
const original = getConfig();
beforeEach(() => {
  setConfig(
    MikrotikConfigSchema.parse({
      feedback: { enabled: true, dbPath: ":memory:" },
      memory: { enabled: false },
    }),
  );
});
afterEach(() => {
  closeFeedbackStore();
  setConfig(original);
});
async function call(path: string, data?: unknown, method = data ? "POST" : "GET", status = 200) {
  const url = new URL(`http://localhost/api/feedback${path}`);
  const response = await feedbackRoutes(
    new Request(url, { method, body: JSON.stringify(data) }),
    url,
  );
  const body = await response!.json();
  expect(response!.status, JSON.stringify(body)).toBe(status);
  return body;
}
async function seed() {
  const report = {
    kind: "bug",
    impact: "friction",
    operation: "get_system_clock",
    title: "Unexpected clock format",
    detail: "The timezone is missing in the response.",
  };
  const first = await call("", report);
  await call("", report);
  const second = await call("", {
    ...report,
    impact: "blocker",
    title: "Unable to connect to the lab",
    operation: "list_interfaces",
    detail: "Reading the interface list timed out.",
    force_new: true,
  });
  return [first.issue.id, second.issue.id];
}
it("filters and paginates issues without counting a duplicate as a second issue", async () => {
  const [first, second] = await seed();
  expect(await call("?limit=1")).toMatchObject({
    total: 2,
    items: [{ id: first, occurrences: 2 }],
  });
  expect(await call("?sort=impact&limit=1")).toMatchObject({ items: [{ id: second }] });
  expect(await call("?sort=impact&offset=1")).toMatchObject({ items: [{ id: first }] });
  expect(
    await call("?kind=bug&status=open&operation=get_system_clock&impact=friction&query=timezone"),
  ).toMatchObject({ total: 1, items: [{ id: first }] });
  expect(await call("?query=format+timezone+clock")).toMatchObject({
    total: 1,
    items: [{ id: first }],
  });
  for (const sort of ["first_seen", "recent"])
    expect((await call(`?sort=${sort}`)).items).toHaveLength(2);
  expect(await call("/summary")).toMatchObject({ totalIssues: 2, totalOccurrences: 3 });
});
it("deduplicates batch IDs, rejects missing targets and clears the last issue", async () => {
  const [first, second] = await seed();
  await call("/batch", { action: "merge", ids: [first, first] }, "POST", 400);
  await call("/batch", { action: "merge", ids: [first, second], target_id: 999 }, "POST", 404);
  expect(await call("/batch", { action: "delete", ids: [first, first] })).toMatchObject({
    removed: 1,
  });
  expect(await call(`/${first}`, undefined, "DELETE")).toMatchObject({ removed: 0 });
  expect(await call("", { all: true }, "DELETE")).toMatchObject({
    removed: 1,
    summary: { totalIssues: 0 },
  });
});
