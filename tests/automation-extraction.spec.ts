import { it, expect } from "vite-plus/test";
import { extract } from "../src/automation/extract";
it("reuses fleet templates with offline print records", () => {
  expect(
    extract({
      text: "0 R name=ether1 mtu=1500\n1 name=ether2 mtu=1400",
      query: { select: ["name"], where: [{ field: "mtu", op: "gt", value: "1450" }] },
    }).rows,
  ).toEqual([{ name: "ether1" }]);
});
