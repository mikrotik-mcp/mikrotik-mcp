import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { defineTool, READ } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd } from "../core/routeros";

const groupName = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^\p{Cc}]+$/u);
const servers = z
  .union([z.array(z.string()), z.string().transform((s) => s.split(/[,;]/).filter(Boolean))])
  .default([]);
const group = z.object({
  ".id": z.string().regex(/^\*[0-9a-f]+$/i),
  name: z.string().min(1),
  "dns-servers": servers,
  "doh-servers": servers,
  "verify-doh-cert": z
    .union([
      z.boolean(),
      z.enum(["true", "false", "yes", "no"]).transform((s) => s === "true" || s === "yes"),
    ])
    .optional(),
});
const unavailable =
  "Error: Cannot read DNS forwarders. Check RouterOS support, permissions and JSON serialization.";
async function readGroups(ctx: ToolContext, name?: string) {
  const cmd = new Cmd("/ip dns forwarders print as-value");
  if (name !== undefined) cmd.raw("where").set("name", name);
  try {
    const rows = z
      .array(group)
      .parse(JSON.parse(await executeMikrotikCommand(cmd.jsonResult(true), ctx)));
    return rows.every((row) => name === undefined || row.name === name) ? rows : undefined;
  } catch {
    return undefined;
  }
}

// DoH paths and query strings can contain credentials.
function originOnly(value: string) {
  try {
    const u = new URL(value);
    if (u.protocol === "https:") return u.origin;
  } catch {}
  return "<redacted>";
}

export const dnsForwarderTools: ToolModule = [
  defineTool({
    name: "list_dns_forwarders",
    title: "List DNS Forwarders",
    annotations: READ,
    description:
      "List named /ip dns forwarders groups referenced by FWD static records. Shows DNS servers, DoH origins only and certificate verification. Optionally select an exact name.",
    inputSchema: { name: groupName.optional() },
    async handler(a, ctx) {
      const rows = await readGroups(ctx, a.name);
      if (!rows) return unavailable;
      return rows.length
        ? JSON.stringify(
            rows.map((row) => ({ ...row, "doh-servers": row["doh-servers"].map(originOnly) })),
          )
        : "No matching DNS forwarders.";
    },
  }),
];
