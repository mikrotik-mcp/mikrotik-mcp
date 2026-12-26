import { it, expect } from "vite-plus/test";
import { analyzeFailure } from "../src/automation/topology";
it("recomputes local backups and identifies cycles", () => {
  const nodes = ["home", "primary", "backup", "exit"];
  const links = [
    { from: "home", to: "primary" },
    { from: "home", to: "backup" },
    { from: "primary", to: "exit" },
    { from: "backup", to: "exit" },
  ];
  const a = { nodes, links, exit: "exit", failed: ["primary"] };
  expect(analyzeFailure(a)[0].after.path).toEqual(["home", "backup", "exit"]);
  expect(
    analyzeFailure({
      ...a,
      links: [
        ...links.slice(0, 2),
        { from: "primary", to: "backup" },
        { from: "backup", to: "home" },
      ].filter((l) => l.to !== "backup" || l.from !== "home"),
      failed: [],
    })[0].after.state,
  ).toBe("loop");
  expect(() => analyzeFailure({ ...a, exit: "typo" })).toThrow();
});

it("traces a two-hop loop when a failed uplink leaves reciprocal next hops", () => {
  const [office] = analyzeFailure({
    nodes: ["office", "edge", "isp", "backup", "exit"],
    links: [
      { from: "office", to: "edge" },
      { from: "edge", to: "isp" },
      { from: "edge", to: "backup" },
      { from: "isp", to: "exit" },
      { from: "backup", to: "edge" },
      { from: "backup", to: "exit" },
    ],
    exit: "exit",
    failed: ["isp"],
  });
  expect(office).toMatchObject({
    before: { path: ["office", "edge", "isp", "exit"], state: "reached" },
    after: { path: ["office", "edge", "backup", "edge"], state: "loop" },
    changed: true,
  });
});

it("rejects a repeated next hop in the same direction", () => {
  const link = { from: "a", to: "b" };
  expect(() => analyzeFailure({ nodes: ["a", "b"], links: [link, link], exit: "b" })).toThrow(
    /unique pair/,
  );
});

it.each(["a", "missing"])("rejects an invalid hop from a to %s", (to) => {
  expect(() =>
    analyzeFailure({ nodes: ["a", "b"], links: [{ from: "a", to }], exit: "b" }),
  ).toThrow(/distinct known endpoints/);
});
