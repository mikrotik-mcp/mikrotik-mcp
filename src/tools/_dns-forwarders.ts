import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { defineTool, READ, WRITE } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, extractCreatedId, looksLikeError } from "../core/routeros";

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

const resolver = z.union([
  z.ipv4(),
  z.ipv6(),
  z.hostname().refine((host) => !/^[\d.]+$/.test(host)),
]);
const doh = z.url({ protocol: /^https$/ }).refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password && !/[\s\\,;?#]/.test(value);
}, "Use a public HTTPS resolver URL without credentials, separators, query or fragment");
const settings = {
  name: groupName,
  dns_servers: z.array(resolver).optional().describe("Ordered resolver IPs or DNS names."),
  doh_servers: z
    .array(doh)
    .optional()
    .describe("Public HTTPS resolver URLs only. Do not include tokens."),
  verify_doh_cert: z
    .boolean()
    .optional()
    .describe("Verify DoH certificates. Defaults to true for new groups."),
};
type Settings = z.infer<z.ZodObject<typeof settings>>;

async function writeGroup(ctx: ToolContext, a: Settings, cmd: Cmd, id?: string) {
  const check = a.verify_doh_cert ?? (id ? undefined : true);
  cmd
    .opt("dns-servers", a.dns_servers?.join(","))
    .opt("doh-servers", a.doh_servers?.join(","))
    .bool("verify-doh-cert", check);
  const uncertain =
    "Error: DNS forwarder change unconfirmed. Inspect list_dns_forwarders before retrying.";
  const out = await executeMikrotikCommand(id ? cmd.build() : `:put [${cmd.build()}]`, ctx).catch(
    () => undefined,
  );
  if (out === undefined || looksLikeError(out)) return uncertain;
  const target = id ?? extractCreatedId(out);
  if (!target) return uncertain;
  const rows = await readGroups(ctx, a.name);
  const current = rows?.[0];
  if (
    rows?.length !== 1 ||
    !current ||
    current[".id"] !== target ||
    (check !== undefined && current["verify-doh-cert"] !== check) ||
    (a.dns_servers && current["dns-servers"].join(",") !== a.dns_servers.join(",")) ||
    (a.doh_servers && current["doh-servers"].join(",") !== a.doh_servers.join(","))
  )
    return uncertain;
  return `DNS forwarder ${target} verified.`;
}

export const dnsForwarderTools: ToolModule = [
  defineTool({
    name: "add_dns_forwarder",
    title: "Add DNS Forwarder",
    annotations: WRITE,
    description:
      "Create and verify a new named /ip dns forwarders group. Supply DNS or HTTPS servers. Reference the name in add_dns_static using type FWD and forward_to.",
    inputSchema: settings,
    async handler(a, ctx) {
      if (!a.dns_servers?.length && !a.doh_servers?.length)
        return "Error: Provide at least one DNS or DoH server.";
      const current = await readGroups(ctx, a.name);
      if (!current) return unavailable;
      if (current.length) return "Error: DNS forwarder already exists.";
      return writeGroup(ctx, a, new Cmd("/ip dns forwarders add").set("name", a.name));
    },
  }),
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
