import { expect, test } from "vite-plus/test";
import { legacyPrint, legacyRows } from "../src/core/routeros-v6";

test("v6 projected rows preserve byte lengths, delimiters and empty values", () => {
  const name = "سلام;\n:7,";
  expect(
    legacyRows(`${Buffer.byteLength(name)}:${name},\r\n0:,\r\n1:x,\n1:y,`, ["name", "value"]),
  ).toEqual([
    { name, value: "" },
    { name: "x", value: "y" },
  ]);
});

test("v6 projections reject malformed and partial device output", () => {
  for (const raw of ["bad command name", "2:x,", "1:x,", "0:,\n1:y,unexpected"]) {
    expect(() => legacyRows(raw, ["name", "id"])).toThrow();
  }
});

test("v6 replaces only the print modifier and preserves literal filter values", () => {
  const filter = ' where comment=" print detail show-ids"';
  expect(legacyPrint(`/interface bridge filter print detail show-ids${filter}`)).toContain(
    `print as-value${filter}`,
  );
  expect(legacyPrint(`/file print as-value${filter}`, "name,type")).toContain(filter);
});
