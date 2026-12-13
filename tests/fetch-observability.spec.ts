import { expect, test } from "vite-plus/test";
import { auditArguments, auditOutput, REDACTED } from "../src/observability/event";

test.each([true, false])(
  "omits fetch URLs from direct and wrapped events with broad=%s",
  (broad) => {
    const input = { url: "https://example.com/signed-path?invalid=private", method: "head" };
    const expected = { url: REDACTED, method: "head" };
    const wrapper = { name: "fetch_from_router", arguments: input };
    expect(auditArguments(wrapper.name, input, broad)).toEqual(expected);
    expect(auditArguments("invoke_tool", wrapper, broad)).toEqual({
      ...wrapper,
      arguments: expected,
    });
    expect(auditOutput("invoke_tool", wrapper, input.url, true)).not.toContain("signed-path");
    expect(auditOutput(wrapper.name, input, "status: finished", false)).toBe("status: finished");
    expect(input.url).toContain("signed-path");
  },
);
