import { it, expect } from "vite-plus/test";
import { compareFilters } from "../src/sim/verify";
it("splits on candidate-only boundaries and fails closed on uncertain paths", () => {
  const config_text = "/ip firewall filter\nadd chain=forward action=drop";
  const a = {
    config_text,
    source: "10.0.0.0/8",
    destination: "0.0.0.0/0",
    candidate: config_text.replace(
      "add",
      "add chain=forward action=accept protocol=tcp dst-port=443\nadd",
    ),
  };
  expect(compareFilters(a)).toMatchObject({
    cells: 3,
    changedCells: 1,
    changes: [{ before: "drop", after: "accept", packet: { dstPort: 443 } }],
  });
  expect(compareFilters({ ...a, candidate: `${a.candidate} time=12` }).status).toBe("unknown");
});
