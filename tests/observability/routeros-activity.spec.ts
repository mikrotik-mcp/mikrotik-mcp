import { expect, test } from "vite-plus/test";
import { routerosActivity } from "../../ui/observability/pages/routeros/routeros-activity";
import type { ToolEvent } from "../../ui/observability/types";

test("recent operations keep the selected router, eligible tools and newest failures separate", () => {
  const events = Array.from({ length: 10 }, (_, i) => ({
    id: String(i),
    device: i === 0 ? "other" : "lab",
    tool: i === 1 ? "unrelated" : i % 2 ? "edit_routeros_item" : "read_routeros_table",
    risk: i % 2 ? "DANGEROUS" : "READ",
    isError: i % 3 === 0,
  })) as ToolEvent[];
  const stats = routerosActivity(
    events,
    "lab",
    new Set(["edit_routeros_item", "read_routeros_table"]),
  );
  expect(stats).toMatchObject({ reads: 4, changes: 4, errors: 3 });
  expect(stats.latest.map((e) => e.id)).toEqual(["2", "3", "4"]);
  expect(stats.failures.map((e) => e.id)).toEqual(["3", "6", "9"]);
  expect(routerosActivity(events, "lab", new Set()).latest).toEqual([]);
});
