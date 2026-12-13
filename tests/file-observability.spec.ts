import { expect, test } from "vite-plus/test";
import { auditArguments, auditOutput, REDACTED } from "../src/observability/event";
test.each([true, false])("file bytes never enter activity history (broad=%s)", (broad) => {
  const payload = "cHJpdmF0ZSBmaWxl";
  const args = { filename: "example.txt", content_base64: payload };
  const cleaned = { filename: args.filename, content_base64: REDACTED };
  const wrapper = { name: "upload_file", arguments: args };
  expect(auditArguments(wrapper.name, args, broad)).toEqual(cleaned);
  expect(auditArguments("invoke_tool", wrapper, broad)).toEqual({ ...wrapper, arguments: cleaned });
  for (const name of ["upload_file", "download_file"]) {
    for (const failed of [false, true]) {
      for (const output of [`FILE_CONTENT_BASE64:${payload}`, payload]) {
        expect(auditOutput(name, args, output, failed)).not.toContain(payload);
        expect(auditOutput("invoke_tool", { ...wrapper, name }, output, failed)).not.toContain(
          payload,
        );
      }
    }
  }
  expect(auditOutput("list_files", {}, "example.txt", false)).toBe("example.txt");
});
