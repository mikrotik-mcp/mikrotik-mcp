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

test("exports a public PEM only and checks the destination", async () => {
  for (const value of ["1", "0", "certificates-exported: 1", "1"])
    command.mockResolvedValueOnce(value);
  expect(await run("export_certificate", { name: "site CA", file_name: "site" })).toContain(
    "site.crt",
  );
  expect(command.mock.calls[2]?.[0]).toBe(
    '/certificate export-certificate [find name="site CA"] type=pem file-name=site',
  );
  expect(command.mock.calls[3]?.[0]).toBe("/file print count-only where name=site.crt");
});
test("refuses path traversal and existing files", async () => {
  await expect(run("export_certificate", { name: "site", file_name: "../x" })).rejects.toThrow();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run("export_certificate", { name: "site", file_name: "site" })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(2);
});
