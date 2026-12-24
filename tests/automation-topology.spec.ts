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
