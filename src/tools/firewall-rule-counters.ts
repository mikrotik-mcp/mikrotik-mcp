import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { defineTool, READ } from "../core/registry";
import { Cmd, quoted, isEmpty, whereClause, hasConsoleError } from "../core/routeros";

export const firewallRuleCounters = defineTool({
  name: "get_firewall_rule_counters",
  title: "Get Firewall Rule IDs and Traffic Counters by Comment",
  annotations: READ,
  description:
    "Find stable RouterOS rule IDs (.id), packets, bytes, chain, action and comment in IPv4 or IPv6 " +
    "filter, NAT, mangle or raw. Filter by chain, action, comment (exact), comment_contains " +
    "(literal substring), or rule_id (one stable ID). Returns all matches in rule order, including " +
    "duplicate comments. Use the IDs as place_before anchors or to compare rule stats/counters without resetting them.",
  inputSchema: {
    family: z.enum(["ipv4", "ipv6"]).default("ipv4"),
    table: z.enum(["filter", "nat", "mangle", "raw"]),
    chain: z
      .string()
      .optional()
      .describe("Exact chain filter, e.g. 'forward', 'input', 'prerouting', 'postrouting'"),
    action: z
      .string()
      .optional()
      .describe("Exact action filter, e.g. 'fasttrack-connection', 'mark-routing', 'drop'"),
    rule_id: z
      .string()
      .regex(/^\*[0-9a-fA-F]+$/)
      .optional()
      .describe("Stable internal ID, e.g. *1F"),
    comment: z.string().optional().describe("Exact rule comment"),
    comment_contains: z.string().min(1).optional().describe("Case-sensitive literal substring"),
  },
  async handler(a, ctx) {
    const path = `${a.family === "ipv6" ? "/ipv6" : "/ip"} firewall ${a.table}`;
    const filters: string[] = [];
    if (a.chain) filters.push(`chain=${quoted(a.chain)}`);
    if (a.action) filters.push(`action=${quoted(a.action)}`);
    if (a.rule_id) filters.push(`.id=${quoted(a.rule_id)}`);
    if (a.comment !== undefined) filters.push(`comment=${quoted(a.comment)}`);
    if (a.comment_contains) {
      const literal = a.comment_contains.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filters.push(`comment~${quoted(literal)}`);
    }
    const print = new Cmd(`${path} print stats as-value`).raw(whereClause(filters).trim()).build();
    const command = `:foreach row in=[${print}] do={:put (".id=" . ($row->".id") . " chain=" . ($row->"chain") . " action=" . ($row->"action") . " packets=" . ($row->"packets") . " bytes=" . ($row->"bytes") . " comment=" . ($row->"comment"))}`;
    const result = await executeMikrotikCommand(command, ctx);
    if (hasConsoleError(result)) return { isError: true, text: result };
    return isEmpty(result) ? "No matching firewall rules." : result;
  },
});
