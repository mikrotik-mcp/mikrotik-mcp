import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { dnsTools } from "../src/tools/dns";
import { executeMikrotikCommand } from "../src/core/connector";
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
const exec = vi.mocked(executeMikrotikCommand);
const ctx = { info: vi.fn(), error: vi.fn(), device: "fixture" };
async function run(name: string, args: Record<string, unknown> = {}) {
  const tool = dnsTools.find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(args), ctx);
}
beforeEach(() => {
  exec.mockReset();
});
test("list static forwarding targets by exact group without resolving them", async () => {
  exec.mockResolvedValueOnce("2:*1,6:ex.org,0:,3:FWD,6:secure,5:false,4:true,");
  const result = await run("list_dns_static", { forward_to: "secure", type_filter: "FWD" });
  expect(JSON.parse(String(result))).toEqual([
    {
      ".id": "*1",
      name: "ex.org",
      regexp: "",
      type: "FWD",
      "forward-to": "secure",
      "match-subdomain": "false",
      disabled: "true",
    },
  ]);
  expect(exec.mock.calls[0][0]).toContain('forward-to="secure"');
  expect(exec.mock.calls[0][0]).toContain('"forward-to";"match-subdomain"');
  expect(exec).toHaveBeenCalledTimes(1);
  exec.mockResolvedValueOnce("failure: unsupported");
  expect(await run("list_dns_static", { forwarding_fields: true })).toMatch(/^Error:/);
});
