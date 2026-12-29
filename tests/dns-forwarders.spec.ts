import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { dnsTools } from "../src/tools/dns";
import { executeMikrotikCommand } from "../src/core/connector";
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
const exec = vi.mocked(executeMikrotikCommand);
const ctx = { info: vi.fn(), error: vi.fn(), device: "fixture" };
const row = {
  ".id": "*1",
  name: "secure",
  "dns-servers": "1.1.1.1;::1",
  "doh-servers": ["https://user:secret@example.com/token?secret=1"],
  "verify-doh-cert": "yes",
};
async function run(name: string, args: Record<string, unknown> = {}) {
  const tool = dnsTools.find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(args), ctx);
}
beforeEach(() => {
  exec.mockReset();
});
test("list DNS forwarders by exact name and mask DoH paths and credentials", async () => {
  exec.mockResolvedValueOnce(JSON.stringify([row]));
  const result = await run("list_dns_forwarders", { name: "secure" });
  expect(exec.mock.calls[0][0]).toContain("/ip dns forwarders print as-value where name=secure");
  expect(JSON.parse(String(result))).toEqual([
    {
      ...row,
      "dns-servers": ["1.1.1.1", "::1"],
      "doh-servers": ["https://example.com"],
      "verify-doh-cert": true,
    },
  ]);
});
test("empty, unsupported and malformed forwarder tables are distinct", async () => {
  exec
    .mockResolvedValueOnce("[]")
    .mockResolvedValueOnce("bad command name: secret")
    .mockResolvedValueOnce("[{}]");
  expect(await run("list_dns_forwarders")).toContain("No matching");
  for (let i = 0; i < 2; i++)
    expect(await run("list_dns_forwarders")).toMatch(/^Error: Cannot read DNS forwarders/);
});
