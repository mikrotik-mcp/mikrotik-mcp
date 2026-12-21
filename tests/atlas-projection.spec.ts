import { test, expect } from "vite-plus/test";
import { fleetInput, project } from "../src/atlas/fleet";
import { processRows, querySchema } from "../src/atlas/query";

test("fleet projections validate tables before applying filters and aggregations", async () => {
  const request = fleetInput.parse({ tool: "list_interfaces", targets: "all" });
  const filtered = { ...request, query: querySchema.parse({ aggregate: "count" }) };
  expect(
    await project({ content: [], structuredContent: { rows: [{ label: "one" }] } }, request),
  ).toEqual([{ label: "one" }]);
  expect(await project({ content: [], structuredContent: { total: 0 } }, request)).toEqual({
    total: 0,
  });
  await expect(project({ content: [], isError: true }, request)).rejects.toThrow("Read failed");
  for (const payload of [[{}], { rows: [{}] }])
    expect(
      await project({ content: [{ type: "text", text: JSON.stringify(payload) }] }, filtered),
    ).toMatchObject({ rows: [{ count: 1 }] });
  await expect(
    project({ content: [], structuredContent: { rows: [1] } }, filtered),
  ).rejects.toThrow("tabular");
  await expect(
    project(
      { content: [], structuredContent: { rows: Array.from({ length: 50001 }, () => ({})) } },
      filtered,
    ),
  ).rejects.toThrow("Narrow");
  expect(
    await project(
      { content: [], structuredContent: { rows: [{}] } },
      { ...request, jq_filter: "length" },
    ),
  ).toBe(1);
});
test("grouping, empty averages and missing fields have distinct semantics", () => {
  const rows = [
    { name: "eth10", count: 5 },
    { name: "eth2", count: 3 },
  ];
  const run = (q: object) => processRows(rows, querySchema.parse(q)).rows;
  expect(run({ orderBy: "name", direction: "asc" })[0]).toEqual(rows[1]);
  expect(run({ aggregate: "sum", field: "count" })).toEqual([{ sum: 8 }]);
  expect(
    run({ aggregate: "avg", field: "count", where: [{ field: "missing", op: "eq", value: "1" }] }),
  ).toEqual([{ avg: null }]);
  for (const [field, op, value] of [
    ["name", "eq", "eth2"],
    ["name", "contains", "2"],
    ["count", "lt", "4"],
    ["count", "gt", "4"],
  ])
    expect(run({ where: [{ field, op, value }] })).toHaveLength(1);
  expect(() => run({ groupBy: "name" })).toThrow("aggregate");
  expect(() => run({ groupBy: "missing", aggregate: "count" })).toThrow("group field");
  expect(() => run({ aggregate: "sum" })).toThrow();
});
