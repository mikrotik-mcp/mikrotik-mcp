import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { pathName, operation, bindings, contract } from "./coverage";
import type { Operation } from "./coverage";
import { getCapabilities } from "../../core/capability-cache";
import { Cmd, looksLikeError } from "../../core/routeros";
import { executeMikrotikCommand } from "../../core/connector";

const input = z.object({
  menus: z.array(pathName).min(1).max(8).optional(),
  operations: z.array(operation).min(1).max(500).optional(),
  bindings: z.array(contract).max(500).default([]),
  reference_version: z.string().max(32).optional().describe("Version label for supplied evidence"),
  snapshot_id: z.string().min(1).max(100).optional(),
  include_arguments: z.boolean().default(true),
  include_enums: z.boolean().default(false),
  include_test_coverage: z.boolean().default(true),
});
export const auditRouterosCoverage = defineTool({
  name: "audit_routeros_coverage",
  title: "Audit RouterOS operation coverage",
  description:
    "Compare supplied command snapshots or bounded live /console inspect results with generic MCP policies, selected dedicated reads and caller bindings. Supply snapshot_id to export a partial inventory for comparison. Provide menus for live discovery or operations for offline analysis. A missing binding is a review candidate. Test references are caller evidence, never assumed device verification. No inspected command is run.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    if (!!a.operations === !!a.menus) return "Error: Choose supplied operations or live menus.";
    const unknown: string[] = [],
      operations: Operation[] = [...(a.operations ?? [])];
    let device;
    if (a.menus) {
      const caps = await getCapabilities(ctx.device).catch(() => null);
      device = {
        name: ctx.device,
        version: caps?.version?.raw,
        board: caps?.board,
        packages: caps ? [...caps.packages] : undefined,
      };
      let budget = 32;
      async function inspect(path: string, kind: string) {
        if (--budget < 0) {
          unknown.push(path);
          return [];
        }
        try {
          const out = await executeMikrotikCommand(
            new Cmd("/console inspect")
              .set("request", "child")
              .set("path", path.slice(1).replaceAll("/", ","))
              .raw("without-paging")
              .build(),
            ctx,
            { maxMs: 4000 },
          );
          if (!looksLikeError(out)) {
            const names = Array.from(out.matchAll(/^\s*child\s+([\w./-]+)\s+(cmd|arg)\b/gm))
              .filter((m) => m[2] === kind)
              .map((m) => m[1]!);
            if (names.length) return names;
            // Console inspect lists self even for commands without arguments.
            if (
              kind === "arg" &&
              out.match(/^\s*self\s+(\S+)\s+cmd\b/m)?.[1] === path.split("/").at(-1) &&
              !/^\s*child\s/m.test(out)
            )
              return [];
          }
        } catch {
          /* An unreachable menu is unknown. */
        }
        unknown.push(path);
        return [];
      }
      for (const menu of new Set(a.menus))
        for (const verb of await inspect(menu, "cmd")) {
          const path = `${menu}/${verb}`;
          if (!pathName.safeParse(path).success) continue;
          operations.push({
            path,
            arguments: a.include_arguments ? await inspect(path, "arg") : [],
          });
        }
    }
    const seen = new Set<string>();
    const report = operations.map((item) => {
      if (seen.has(item.path)) throw new Error("Duplicate operation path");
      seen.add(item.path);
      const links = bindings(item.path, a.bindings);
      return {
        path: item.path,
        tools: links.map((b) => ({
          name: b.tool,
          source: b.source,
          test: a.include_test_coverage ? b.test : undefined,
        })),
        unmapped_arguments:
          a.include_arguments && !unknown.includes(item.path)
            ? item.arguments.filter((k) => !links.some((b) => b.fields.includes(k)))
            : undefined,
        enums: a.include_enums ? item.enums : undefined,
      };
    });
    return JSON.stringify({
      device,
      reference_version: a.reference_version,
      snapshot_id: a.snapshot_id,
      snapshot: a.snapshot_id
        ? {
            id: a.snapshot_id,
            complete: false,
            operations: operations.map((o) => ({
              ...o,
              arguments: a.include_arguments ? o.arguments : [],
              enums: a.include_enums ? o.enums : undefined,
            })),
          }
        : undefined,
      total: report.length,
      mapped: report.filter((v) => v.tools.length).length,
      unknown,
      report,
    });
  },
});
