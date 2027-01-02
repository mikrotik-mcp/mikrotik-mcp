import { expect, test } from "vite-plus/test";
import { routerReport } from "../../ui/observability/pages/overview/device-metrics";
import type { ToolEvent } from "../../ui/observability/types";

function event(index: number, device = "studio-edge"): ToolEvent {
  return {
    id: String(index),
    device,
    ts: 10000 - index,
    risk: "READ",
    title: "Interfaces",
    tool: "list_interfaces",
    durationMs: 10,
    input: "",
    output: "",
    outputBytes: 0,
    hasStructured: false,
    truncated: false,
    isError: index === 6,
  };
}

test("router metrics use one bounded interval, carry pagination and retain only the latest rows", async () => {
  const queries: URLSearchParams[] = [];
  const report = await routerReport("studio-edge", 5000, 10000, async (query) => {
    queries.push(query);
    const start = Number(query.get("offset"));
    return Array.from({ length: start ? 2 : 200 }, (_, i) => event(start + i));
  });
  expect(queries.map((q) => q.get("offset"))).toEqual(["0", "200"]);
  for (const query of queries)
    expect(Object.fromEntries(query)).toMatchObject({
      device: "studio-edge",
      since: "5000",
      until: "10000",
    });
  expect(report.stats).toMatchObject({ total: 202, errors: 1 });
  expect(report.partial).toBe(false);
  expect(report.feed.map((e) => e.id)).toEqual(["0", "1", "2", "3", "4"]);
});

test("incomplete or overlapping pages cannot produce a complete device count", async () => {
  const report = await routerReport("studio-edge", 5000, 10000, async () => [
    event(2),
    event(2),
    event(4, "guest"),
    event(9999),
  ]);
  expect(report.partial).toBe(true);
  expect(report.stats.total).toBe(1);
  const capped = await routerReport("studio-edge", 5000, 10000, async (q) =>
    Array.from({ length: Number(q.get("limit")) }, (_, i) => event(i + Number(q.get("offset")))),
  );
  expect(capped.partial).toBe(true);
  expect(capped.stats.total).toBe(1000);
});

test("a failed request and a verified empty response have different outcomes", async () => {
  await expect(
    routerReport("studio-edge", 5000, 10000, async () => {
      throw new Error("offline");
    }),
  ).rejects.toThrow("offline");
  const empty = await routerReport("studio-edge", 5000, 10000, async () => []);
  expect(empty).toMatchObject({ partial: false, stats: { total: 0 } });
});
