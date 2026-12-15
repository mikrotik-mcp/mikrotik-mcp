import { test, expect } from "vite-plus/test";
import { labs } from "../../src/network-lab";
import { networkLabTools } from "../../src/tools/network-lab";
test("every lab has a bounded, renderable reference case and a corresponding tool", () => {
  expect(new Set(labs.map((l) => l.id)).size).toBe(labs.length);
  expect(networkLabTools.map((tool) => tool.name)).toEqual([
    ...labs.map((l) => l.id),
    "read_network_lab_evidence",
  ]);
  for (const lab of labs) {
    const r = lab.run(lab.example);
    expect(r.rows.length, lab.id).toBeGreaterThan(0);
    expect(
      r.rows.every((row) => row.length === r.columns.length),
      lab.id,
    ).toBe(true);
    expect(
      r.chart?.series.every((s) => s.values.length === r.chart!.labels.length),
      lab.id,
    ).toBe(true);
    expect(() => lab.run({ ...lab.example, unexpected: true })).toThrow();
  }
});
