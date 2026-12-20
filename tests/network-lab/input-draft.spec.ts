import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { labs } from "../../src/network-lab";
import { tunnel } from "../../src/network-lab/tunnel";
import {
  keyPositions,
  pretty,
  reviewDraft,
} from "../../ui/observability/pages/network-lab/input-draft";

test("the input editor can validate and generate JSON hints for every Network Lab analysis", () => {
  for (const lab of labs) {
    expect(reviewDraft(lab, pretty(lab.example)).status, lab.id).toBe("valid");
    expect(
      z.toJSONSchema(lab.schema, { io: "input", unrepresentable: "any" }).properties,
      lab.id,
    ).toBeDefined();
  }
});

test("incomplete JSON cannot reuse a previous valid value and schema issues identify the field", () => {
  expect(reviewDraft(tunnel, '{"paths":')).toMatchObject({ status: "syntax" });
  expect(reviewDraft(tunnel, '{"paths":[]}')).toMatchObject({
    status: "schema",
    message: expect.stringContaining("paths"),
  });
  const draft = { ...tunnel.example, extra: true };
  expect(reviewDraft(tunnel, pretty(draft))).toMatchObject({ status: "schema", value: draft });
});

test("preserves the draft without inserting defaults into the downloaded object", () => {
  const value = { paths: tunnel.example.paths };
  const result = reviewDraft(tunnel, pretty(value));
  expect(result.status).toBe("valid");
  expect(result.value).toEqual(value);
});

test("navigation finds real keys through escaped names and minified arrays, including duplicate path names", () => {
  const input = {
    paths: [{ name: 'a "name": ]', nested: { name: "skip" } }, { name: 'a "name": ]' }],
    direction: "Upload",
  };
  for (const text of [JSON.stringify(input), pretty(input)]) {
    expect([...keyPositions(text, true).values()]).toEqual([
      text.indexOf('"name":'),
      text.lastIndexOf('"name":'),
    ]);
    expect([...keyPositions(text, false).keys()]).toEqual(["paths", "direction"]);
  }
});
