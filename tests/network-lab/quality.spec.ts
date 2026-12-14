import { expect, test } from "vite-plus/test";
import { quality } from "../../src/network-lab/quality";
test("replay tool fixtures and measure failure rates", () => {
  const run = quality.run;
  expect(run(quality.example).rows[0][5]).toBe("Pass");
  expect(run({ fixtures: [{ tool: "other", input: "{}", expectTitle: "ok" }] }).rows[0][5]).toBe(
    "Unsupported",
  );
});
