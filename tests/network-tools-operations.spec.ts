import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test("fetch verifies HTTPS and avoids body output and disk writes", async () => {
  command.mockResolvedValueOnce("status: finished\ndownloaded: 32KiB\ndata: private");
  const result = await run("fetch_from_router", {
    url: "https://example.org/status",
    method: "head",
  });
  expect(result).toContain("finished");
  expect(result).not.toContain("private");
  expect(command.mock.calls[0]?.[0]).toContain(
    "http-method=head http-max-redirect-count=0 duration=10s idle-timeout=5s output=none check-certificate=yes",
  );
});
test.each([
  "ftp://example.org",
  "https://user:pass@example.org",
  "https://example.org?token=secret",
])("rejects unsafe URLs before device I/O", async (url) => {
  expect(await run("fetch_from_router", { url })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
test("fetch never reports a partial transfer as success", async () => {
  command.mockResolvedValueOnce("status: downloading");
  expect(await run("fetch_from_router", { url: "http://example.org" })).toContain("Error:");
});
