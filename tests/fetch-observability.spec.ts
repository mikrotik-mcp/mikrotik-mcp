import { expect, test } from "vite-plus/test";
import { redactSecrets } from "../src/utils/redact-secrets";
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

test.each([true, false])("omits server and file details even when broad=%s", (broad) => {
  const name = "transfer_router_file";
  const args = {
    mode: "sftp",
    address: "192.0.2.1",
    src_path: "private",
    dst_path: "private.txt",
    confirm_request: "private",
    user: "alice",
    password: "private",
    expected_fingerprint: "private",
  };
  const expected = Object.fromEntries(
    Object.keys(args).map((k) => [k, k === "mode" ? "sftp" : REDACTED]),
  );
  expect(auditArguments(name, args, broad)).toEqual(expected);
  expect(auditArguments("invoke_tool", { name, arguments: args }, broad)).toEqual({
    name,
    arguments: expected,
  });
  expect(auditOutput(name, args, "private", true)).not.toContain("private");
  expect(
    redactSecrets(
      ':if (true) do={ :put [/tool fetch url="sftp://192.0.2.1/private" user=alice password=private] }',
    ),
  ).toBe("/tool fetch [request omitted]");
});
test.each([true, false])("omits confirmed HTTPS request data even when broad=%s", (broad) => {
  const name = "send_routeros_https_request";
  const args = {
    method: "post",
    url: "https://example.org/private",
    address: "192.0.2.1",
    dst_path: "reports/private.txt",
    confirm_request: "POST https://example.org/private 192.0.2.1 file reports/private.txt",
    user: "alice",
    password: "private",
    certificate: "client",
    http_data: "private",
    http_header_field: [{ name: "If-Match", value: "private" }],
  };
  const wrapper = { name, arguments: args };
  const expected = Object.fromEntries(
    Object.keys(args).map((k) => [k, k === "method" ? "post" : REDACTED]),
  );
  expect(auditArguments(name, args, broad)).toEqual(expected);
  expect(auditArguments("invoke_tool", wrapper, broad)).toEqual({ name, arguments: expected });
  expect(auditOutput("invoke_tool", wrapper, "private", true)).not.toContain("private");
  expect(
    redactSecrets(
      ":do { :local incoming [/file find where name=reports/private.part]; /file set numbers=$incoming name=reports/private.txt }",
    ),
  ).not.toContain("private");
  expect(redactSecrets('/tool fetch url=https://example.org/private http-data="private"')).toBe(
    "/tool fetch [request omitted]",
  );
});

test.each([true, false])(
  "omits SSH inputs and replies from direct and gateway history with broad=%s",
  (broad) => {
    const name = "test_ssh_from_device";
    const input = { password: "private", command: "private", output_to_file: "private" };
    const args = { name, arguments: input };
    expect(auditArguments(name, input, broad)).toBe(REDACTED);
    expect(auditArguments("invoke_tool", args, broad)).toEqual({ name, arguments: REDACTED });
    for (const error of [true, false]) {
      expect(auditOutput(name, input, "private", error)).not.toContain("private");
      expect(auditOutput("invoke_tool", args, "private", error)).not.toContain("private");
    }
    expect(
      redactSecrets(':put "begin"; /system ssh user=operator command="private"'),
    ).not.toContain("private");
    expect(
      redactSecrets(':put "begin"; /tool romon ssh user=operator command="private"'),
    ).not.toContain("private");
    expect(redactSecrets('/system ssh-exec address=192.0.2.2 command="private"')).not.toContain(
      "private",
    );
  },
);
