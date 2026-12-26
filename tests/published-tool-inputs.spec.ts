import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { allToolModules } from "../src/tools";
import { withAuditReason } from "../src/core/registry";

test("published required inputs follow MCP registration, including defaults and audit reasons", () => {
  const { tools } = JSON.parse(readFileSync("schemas/tool-catalog.json", "utf8"));
  const catalog = new Map<string, { required?: string[] }>(
    tools.map((t: { name: string; inputSchema: unknown }) => [t.name, t.inputSchema]),
  );
  expect(catalog.size).toBe(allToolModules.flat().length);
  for (const tool of allToolModules.flat()) {
    const shape = tool.dispatcher
      ? tool.inputSchema
      : withAuditReason(tool.inputSchema, tool.annotations);
    const schema = z.toJSONSchema(z.object(shape ?? {}), { io: "input" });
    expect(catalog.has(tool.name), tool.name).toBe(true);
    expect(catalog.get(tool.name)?.required ?? [], tool.name).toEqual(schema.required ?? []);
  }
});
