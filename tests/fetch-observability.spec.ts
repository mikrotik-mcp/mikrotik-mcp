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
    const split = {
      address: "192.0.2.1@main",
      host: "example.org",
      src_path: "/secret",
      port: 443,
    };
    const safe = { address: REDACTED, host: REDACTED, src_path: REDACTED, port: 443 };
    expect(auditArguments(wrapper.name, split, broad)).toEqual(safe);
    expect(auditArguments("invoke_tool", { ...wrapper, arguments: split }, broad)).toEqual({
      ...wrapper,
      arguments: safe,
    });
    expect(split.src_path).toBe("/secret");
  },
);
