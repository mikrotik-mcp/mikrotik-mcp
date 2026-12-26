import { it, expect } from "vite-plus/test";
import { generateLab, compareRuns } from "../src/automation/clab";
it("reserves the management port and never claims absent evidence passed", () => {
  const a = {
    name: "lab",
    image: "local/chr:7.17",
    nodes: ["a", "b", "c"],
    links: [
      { from: "a", to: "b" },
      { from: "a", to: "c" },
    ],
    exit: "b",
  };
  expect(generateLab(a).topology.links).toEqual([
    { endpoints: ["a:ether2", "b:ether2"] },
    { endpoints: ["a:ether3", "c:ether2"] },
  ]);
  expect(() => generateLab({ ...a, image: "bad\nimage" })).toThrow();
  expect(() => generateLab({ ...a, links: [...a.links, { from: "b", to: "a" }] })).toThrow(
    /one link per pair/,
  );
  const r = { commandSha256: "test" };
  expect(compareRuns(r, r).checks[0].after).toBe("unknown");
});
