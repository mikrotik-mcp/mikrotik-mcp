import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { auditScope, pathName, operation, bindings, contract } from "./coverage";
import type { Operation } from "./coverage";
import { getCapabilities } from "../../core/capability-cache";
import { Cmd, looksLikeError, shellCommandHint } from "../../core/routeros";
import { executeMikrotikCommand } from "../../core/connector";

const input = z.object({
  menus: z.array(auditScope).min(1).max(8).optional(),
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
    "Compare CLI operations with MCP bindings. For live discovery, supply menus with menu or command paths such as /task, /quit or /ip/address/add. Use / for top-level commands. Up to 32 /console inspect requests run. Narrow the scope to retry unknown paths. Use operations for offline analysis and snapshot_id to export a partial inventory. Each tool's fixed_arguments lists known CLI arguments with tool-controlled values. Interactive Shell guidance is separate from tool coverage. Test references are caller evidence. No inspected command is run.",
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
      async function inspect(path: string) {
        if (--budget < 0) return;
        try {
          const out = await executeMikrotikCommand(
            new Cmd("/console inspect")
              .set("request", "child")
              .opt("path", path === "/" ? undefined : path.slice(1).replaceAll("/", ","))
              .raw("without-paging")
              .build(),
            ctx,
            { maxMs: 4000 },
          );
          if (looksLikeError(out)) return;
          // RouterOS expands abbreviations. Never attribute a different node's fields to the input.
          const self = out.match(/^\s*self\s+(\S+)\s+(cmd|dir|path)\b/m);
          if (!self || self[1] !== (path === "/" ? "root" : path.split("/").at(-1))) return;
          const command = self[2] === "cmd";
          const names = Array.from(out.matchAll(/^\s*child\s+([\w./-]+)\s+(cmd|arg)\b/gm))
            .filter((m) => m[2] === (command ? "arg" : "cmd"))
            .map((m) => m[1]!);
          if (names.length || (command && !/^\s*child\s/m.test(out))) return { command, names };
        } catch {
          /* An unreachable menu is unknown. */
        }
      }
      // Reserve inspect calls for explicit requests before expanding large menus.
      const commands = new Map<string, string[] | undefined>();
      const scopes = new Set(a.menus);
      for (const scope of scopes) {
        const node = await inspect(scope);
        if (!node) unknown.push(scope);
        else if (node.command) commands.set(scope, node.names);
        else
          for (const verb of node.names) {
            const path = (scope === "/" ? "/" : `${scope}/`) + verb;
            if (!commands.has(path) && pathName.safeParse(path).success)
              commands.set(path, undefined);
          }
      }
      for (const [path, fields] of commands) {
        let args = fields;
        if (a.include_arguments && !args && !scopes.has(path)) {
          const node = await inspect(path);
          if (node?.command) args = node.names;
          else unknown.push(path);
        }
        operations.push({
          path,
          arguments: args ?? [],
          arguments_unknown: args ? undefined : true,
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
        interactive_shell: shellCommandHint(item.path),
        tools: links.map((b) => ({
          name: b.tool,
          source: b.source,
          fixed_arguments: a.include_arguments ? b.fixed_arguments : undefined,
          test: a.include_test_coverage ? b.test : undefined,
        })),
        unmapped_arguments:
          a.include_arguments && !item.arguments_unknown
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
              arguments_unknown: a.include_arguments ? o.arguments_unknown : true,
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
