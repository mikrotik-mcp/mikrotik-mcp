import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { defineTool, READ } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, hasConsoleError } from "../core/routeros";

export const firewallRawTools: ToolModule = [
  defineTool({
    name: "list_raw_rules",
    title: "List IPv4 Firewall Raw Rules",
    annotations: READ,
    description:
      "List IPv4 /ip firewall raw rules in evaluation order. Inspect a prerouting drop or notrack " +
      "before connection tracking and NAT. For IPv6 use list_ipv6_raw_rules. " +
      "Use get_firewall_rule_counters for stable IDs and byte/packet counters.",
    inputSchema: {
      chain_filter: z
        .string()
        .optional()
        .describe("Exact chain, e.g. prerouting or a custom chain"),
    },
    async handler(a, ctx) {
      const cmd = new Cmd("/ip firewall raw print terse");
      if (a.chain_filter) cmd.raw("where").set("chain", a.chain_filter);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (hasConsoleError(result)) return { isError: true, text: result };
      return isEmpty(result) ? "No matching IPv4 firewall raw rules." : result;
    },
  }),
];
