/**
 * Raw RouterOS CLI — fallback for missing or defective dedicated tools.
 *
 * Models should ALWAYS try `find_tools` → `invoke_tool` first: dedicated tools
 * have schema validation, structured output, and correct risk annotations.
 * This raw escape hatch skips all of that and runs an unvalidated CLI string,
 * so a fallback needs a concrete capability gap or a confirmed tool defect.
 */
import { cliToolForQuery } from "../core/tool-search";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { READ, DANGEROUS, auditReason, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { hasConsoleError, shellCommandHint } from "../core/routeros";
import { checkSyntax, describeProblem } from "../core/syntax-check";
import { recordRawFallback } from "../feedback/raw-fallback";
import { isFeedbackEnabled } from "../feedback/accessor";

/**
 * Alternatives for paths without an exact action match in tool search.
 */
const DEDICATED_TOOL_HINTS: Array<{ pattern: RegExp; tools: string[] }> = [
  {
    pattern: /^\/ip(?:\/|\s+)firewall(?:\/|\s+)mangle(?:\/|\s+)print\b/i,
    tools: ["list_mangle_rules", "get_firewall_rule_counters"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)firewall(?:\/|\s+)mangle(?:\/|\s+)(add|set|remove|move)\b/i,
    tools: ["create_mangle_rule", "update_mangle_rule", "remove_mangle_rule", "move_mangle_rule"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)firewall(?:\/|\s+)filter(?:\/|\s+)print\b/i,
    tools: ["list_filter_rules", "get_firewall_rule_counters"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)firewall(?:\/|\s+)filter(?:\/|\s+)(add|set|remove|move)\b/i,
    tools: ["create_filter_rule", "update_filter_rule", "remove_filter_rule", "move_filter_rule"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)firewall(?:\/|\s+)nat(?:\/|\s+)print\b/i,
    tools: ["list_nat_rules", "get_firewall_rule_counters"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)firewall(?:\/|\s+)nat(?:\/|\s+)(add|set|remove|move)\b/i,
    tools: ["create_nat_rule", "update_nat_rule", "remove_nat_rule", "move_nat_rule"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)firewall(?:\/|\s+)address-list(?:\/|\s+)(print|add|remove|set)\b/i,
    tools: ["list_address_lists", "add_address_list_entry", "remove_address_list_entry"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)address(?:\/|\s+)print\b/i,
    tools: ["list_ip_addresses"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)service(?:\/|\s+)print\b/i,
    tools: ["list_ip_services"],
  },
  {
    pattern: /^\/system(?:\/|\s+)script(?:\/|\s+)environment(?:\/|\s+)(print|remove)\b/i,
    tools: ["list_script_environment", "remove_script_environment"],
  },
  {
    pattern: /^\/system(?:\/|\s+)script(?:\/|\s+)(print|add|set|remove|run)\b/i,
    tools: [
      "list_scripts",
      "get_script",
      "add_script",
      "update_script",
      "remove_script",
      "run_script",
    ],
  },
  {
    pattern: /^\/system(?:\/|\s+)scheduler(?:\/|\s+)(print|add|set|remove)\b/i,
    tools: [
      "list_schedulers",
      "get_scheduler",
      "create_scheduler",
      "update_scheduler",
      "remove_scheduler",
    ],
  },
  {
    pattern: /^\/ppp(?:\/|\s+)aaa(?:\/|\s+)(print|set)\b/i,
    tools: ["get_ppp_aaa", "update_ppp_aaa"],
  },
  {
    pattern: /^\/log(?:\/|\s+)print\b/i,
    tools: ["get_logs", "search_logs"],
  },
  {
    pattern: /^\/certificate(?:\/|\s+)print\b/i,
    tools: ["list_certificates"],
  },
  {
    pattern: /^\/file(?:\/|\s+)print\b/i,
    tools: ["list_files"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)firewall(?:\/|\s+)raw(?:\/|\s+)print\b/i,
    tools: ["list_raw_rules", "get_firewall_rule_counters"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)firewall(?:\/|\s+)raw(?:\/|\s+)(add|set|remove|move)\b/i,
    tools: ["create_raw_rule", "update_raw_rule", "remove_raw_rule", "move_raw_rule"],
  },
  {
    pattern:
      /^\/ip(?:\/|\s+)firewall(?:\/|\s+)connection(?:\/|\s+)tracking(?:\/|\s+)(print|set)\b/i,
    tools: ["get_connection_tracking_settings", "update_connection_tracking_settings"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)firewall(?:\/|\s+)connection(?:\/|\s+)print\b/i,
    tools: ["list_firewall_connections"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)settings(?:\/|\s+)(print|set)\b/i,
    tools: ["get_ip_settings", "update_ip_settings"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)route(?:\/|\s+)print\b/i,
    tools: ["list_routes"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)(?:wifi|wifiwave2)(?:\/|\s+)radio(?:\/|\s+)print\b/i,
    tools: ["list_wifi_radios"],
  },
  {
    pattern:
      /^\/interface(?:\/|\s+)(?:wifi|wifiwave2|wireless|wlan)(?:\/|\s+)registration-table(?:\/|\s+)print\b/i,
    tools: ["get_wireless_registration_table"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)(?:wifi|wifiwave2|wireless|wlan)(?:\/|\s+)monitor\b/i,
    tools: ["get_wireless_interface_status"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)(?:wifi|wifiwave2|wireless|wlan)(?:\/|\s+)scan\b/i,
    tools: ["scan_wireless_networks", "scan_wifi_channels"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)(?:wifi|wifiwave2|wireless|wlan)(?:\/|\s+)set\b/i,
    tools: ["update_wireless_interface"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)(?:wifi|wifiwave2|wireless|wlan)(?:\/|\s+)(?:print|export)\b/i,
    tools: ["list_wireless_interfaces", "get_wireless_interface"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)bridge(?:\/|\s+)port(?:\/|\s+)(?:print|add|remove)\b/i,
    tools: ["list_bridge_ports", "add_bridge_port", "remove_bridge_port"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)monitor-traffic\b/i,
    tools: ["monitor_interface_traffic"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)list(?:\/|\s+)member(?:\/|\s+)print\b/i,
    tools: ["list_interface_list_members"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)list(?:\/|\s+)print\b/i,
    tools: ["list_interface_lists"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)ethernet(?:\/|\s+)print\b/i,
    tools: ["get_ethernet_stats", "list_interfaces"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)ethernet(?:\/|\s+)monitor\b/i,
    tools: ["monitor_ethernet_interface"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)print\b/i,
    tools: ["list_interfaces", "get_interface_stats"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)gre(?:\/|\s+)(print|set|add|remove)\b/i,
    tools: ["list_gre_tunnels", "get_gre_tunnel", "update_gre_tunnel", "create_gre_tunnel"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)wireguard(?:\/|\s+)(print|set)\b/i,
    tools: ["list_wireguard_interfaces", "update_wireguard_interface", "list_wireguard_peers"],
  },
  {
    pattern: /^\/interface(?:\/|\s+)ovpn-server\b/i,
    tools: ["list_ovpn_servers", "list_ovpn_sessions", "get_ovpn_server", "update_ovpn_server"],
  },
  {
    pattern: /^\/queue(?:\/|\s+)interface(?:\/|\s+)(print|set)\b/i,
    tools: ["list_queue_interfaces", "get_queue_interface", "update_queue_interface"],
  },
  {
    pattern: /^\/queue(?:\/|\s+)simple(?:\/|\s+)(print|add|set|remove)\b/i,
    tools: [
      "list_simple_queues",
      "create_simple_queue",
      "update_simple_queue",
      "remove_simple_queue",
    ],
  },
  {
    pattern: /^\/queue(?:\/|\s+)tree(?:\/|\s+)(print|add|set|remove)\b/i,
    tools: ["list_queue_trees", "create_queue_tree", "update_queue_tree", "remove_queue_tree"],
  },
  {
    pattern: /^\/tool(?:\/|\s+)profile\b/i,
    tools: ["profile_cpu"],
  },
  {
    pattern: /^\/system(?:\/|\s+)routerboard(?:\/|\s+)print\b/i,
    tools: ["get_routerboard"],
  },
  {
    pattern: /^\/ip(?:\/|\s+)dns(?:\/|\s+)print\b/i,
    tools: ["get_dns_settings"],
  },
  {
    pattern: /^\/ipv6(?:\/|\s+)firewall(?:\/|\s+)mangle(?:\/|\s+)print\b/i,
    tools: ["list_ipv6_mangle_rules", "get_firewall_rule_counters"],
  },
  {
    pattern: /^\/queue(?:\/|\s+)type(?:\/|\s+)(print|add|set|remove)\b/i,
    tools: ["list_queue_types", "create_queue_type", "update_queue_type"],
  },
  {
    pattern: /^\/ppp(?:\/|\s+)profile(?:\/|\s+)(print|set|add)\b/i,
    tools: ["list_ppp_profiles", "update_ppp_profile", "create_ppp_profile"],
  },
  {
    pattern: /^\/ppp(?:\/|\s+)active(?:\/|\s+)print\b/i,
    tools: ["get_ppp_active"],
  },
  {
    pattern: /^\/system(?:\/|\s+)resource(?:\/|\s+)cpu(?:\/|\s+)print\b/i,
    tools: ["get_system_cpu"],
  },
  {
    pattern: /^\/system(?:\/|\s+)resource(?:\/|\s+)print\b/i,
    tools: ["get_system_resources"],
  },
  {
    pattern: /^\/ping\b/i,
    tools: ["ping"],
  },
  {
    pattern: /^\/container(?:\/|\s+)(print|set|add|remove|start|stop)\b/i,
    tools: [
      "list_containers",
      "get_container",
      "add_container",
      "update_container",
      "start_container",
      "stop_container",
      "remove_container",
    ],
  },
];

/** Discover alternatives without executing, translating or echoing any part of the CLI. */
export function dedicatedToolHintForCommand(command: string): string | undefined {
  const tools = new Set<string>();
  // Ignore quoted data, including stored script bodies and separators inside strings.
  const code = command.replace(/"(?:\\.|[^"\\])*"/gs, '""').replace(/#[^\r\n]*/g, "");
  for (const part of code.split(/[;\r\n{}[\]]/)) {
    const path = part.trim();
    if (/^:global\s/i.test(path)) tools.add("list_script_environment");
    if (!path.startsWith("/")) continue;
    const preferred = cliToolForQuery(path);
    if (preferred) tools.add(preferred);
    else {
      const entry = DEDICATED_TOOL_HINTS.find(({ pattern }) => pattern.test(path));
      for (const name of entry?.tools ?? []) tools.add(name);
    }
  }
  if (tools.has("get_script") && /:parse\b/i.test(code)) tools.add("check_stored_script");
  if (!tools.size) return undefined;
  return `Check these dedicated tools via invoke_tool: ${[...tools].join(", ")}. Split independent operations into separate calls.`;
}

const mockQueues = z
  .array(
    z.object({
      name: z.string().min(1),
      disabled: z.boolean(),
      parent: z.string().optional(),
    }),
  )
  .max(100);
export const rawCommandTools: ToolModule = [
  defineTool({
    name: "run_routeros_command",
    title: "Run a RouterOS Command (raw CLI)",
    annotations: { ...DANGEROUS, readOnlyHint: false, openWorldHint: true },
    description:
      "⚠️ LAST RESORT — do NOT call this tool directly. ALWAYS call `find_tools` first to locate the " +
      "dedicated tool for your task, then run it via `invoke_tool`. Dedicated tools provide schema " +
      "validation, structured output, and operation-specific risk annotations. Raw CLI always requires an audit reason. " +
      "Use raw CLI only for an authorized operation after checking that no dedicated tool or " +
      "combination covers it, or identifying a defect in the matching tool. An access denial " +
      "also applies to raw CLI. Describe the missing capability in fallback_reason without secrets. " +
      "The server records a local Feedback issue before execution. If recording fails, the command is refused. Do not file a second report.\n\n" +
      "When you do use it: pass one RouterOS CLI command exactly as typed in the terminal. " +
      "The command is executed as-is with NO validation — it can be destructive, so review carefully. " +
      "By default the command is first parsed on the router WITHOUT running it; a command the router " +
      "does not know (a wrong menu, a misspelled parameter, RouterOS v6 syntax) is refused with the " +
      "place of the problem, and nothing runs. " +
      "Verify changes with dedicated read tools. " +
      "For multi-command scripts use add_script + run_script instead.",
    inputSchema: {
      command: z
        .string()
        .describe("Full RouterOS CLI command exactly as typed, e.g. '/ip address print'"),
      reason: auditReason,
      fallback_reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .optional()
        .describe(
          "Required when dedicated tools match. Explain the missing operation or confirmed defect, without secrets. Never use to bypass an access denial.",
        ),
      check_syntax: z
        .boolean()
        .default(true)
        .describe("Parse the command on the router first and refuse it when it is not valid"),
    },
    preflight({ command, fallback_reason }) {
      const session = typeof command === "string" && shellCommandHint(command);
      if (session) return `Not run. ${session}`;
      if (!isFeedbackEnabled())
        return "Not run. Raw CLI requires Feedback to be enabled to record the missing capability.";
      if (typeof command !== "string" || fallback_reason) return;
      const hint = dedicatedToolHintForCommand(command);
      if (hint)
        return `Not run. ${hint} Only retry raw CLI with fallback_reason for a specific unsupported feature or confirmed defect. Access restrictions still apply.`;
    },
    async handler(a, ctx) {
      const cmd = a.command.trim();
      if (!cmd) return "Provide a RouterOS command to run.";
      if (a.check_syntax) {
        const problem = await checkSyntax(cmd, ctx);
        if (problem)
          return {
            text:
              `Not run: this router does not accept the command. ${describeProblem(problem)}.\n` +
              "Nothing was changed. Correct the command, or call find_tools for the dedicated tool.",
            isError: true,
          };
      }
      let issueId: number;
      try {
        issueId = await recordRawFallback(cmd, a.fallback_reason, ctx);
      } catch {
        return {
          isError: true,
          text: "Not run. Could not record the required Feedback issue. Check that Feedback is enabled and writable and that fallback_reason contains no secrets.",
        };
      }
      ctx.info(`Raw CLI fallback recorded in Feedback #${issueId}`);
      // Hard cap at 30 s — raw commands can hang the SSH channel (e.g. script
      // sub-expressions like `:put [find ...]`) and pin the connection, blocking
      // all subsequent tool calls until the server restarts.
      const result = await executeMikrotikCommand(cmd, ctx, { maxMs: 30_000 });
      if (hasConsoleError(result))
        return { text: `RouterOS command error: ${result}`, isError: true };
      return result.trim() ? result : "(command completed with no output)";
    },
  }),
  defineTool({
    name: "validate_routeros_command",
    title: "Validate a RouterOS Command (no execution)",
    annotations: READ,
    description:
      "Checks RouterOS CLI text on the router WITHOUT running it. The router's own parser compiles " +
      "the text (`:parse`) and reports the first problem with its line and column: an unknown menu, " +
      "a misspelled parameter, a syntax error, or RouterOS v6 syntax on a v7 router. Use it before " +
      "you run or propose a command or a script you wrote yourself, so a wrong command is caught " +
      "before it reaches a change. The answer is exact for that router's RouterOS version and " +
      "packages. It does NOT check values that are only looked up at run time (an interface that " +
      "does not exist, an address already in use). Accepts one command or a multi-line script. " +
      "Returns 'valid' or the problem and where it is.",
    inputSchema: {
      command: z.string().describe("A RouterOS command, or a script of several lines"),
      mock_queues: mockQueues
        .optional()
        .describe(
          "Offline only. Simulate /queue tree or /queue simple print [count-only] where name=... or enable/disable/remove [find name=...]. Use fixtures from one menu.",
        ),
    },
    async handler(a, ctx) {
      const text = a.command.trim();
      if (!text) return "Provide a RouterOS command to check.";
      if (a.mock_queues) {
        const match =
          /^\/queue[ /](tree|simple)[ /](?:(print(?: count-only)?) where (name|parent|disabled)=("[^"\\]*"|[\w.-]+)|(enable|disable|remove) \[find (?:where )?(name|parent|disabled)=("[^"\\]*"|[\w.-]+)\])$/.exec(
            text,
          );
        if (!match)
          return { isError: true, text: "Unsupported offline queue expression. Nothing ran." };
        const key = (match[3] ?? match[6]) as "name" | "parent" | "disabled";
        const value = (match[4] ?? match[7]).replace(/^"|"$/g, "");
        const action = match[2] ?? match[5];
        const queues: z.infer<typeof mockQueues> = a.mock_queues;
        const matches = queues.filter(
          (row) => (key === "disabled" ? (row.disabled ? "yes" : "no") : row[key]) === value,
        );
        const after = queues.flatMap((row) => {
          if (!matches.includes(row) || action.startsWith("print")) return [row];
          return action === "remove" ? [] : [{ ...row, disabled: action === "disable" }];
        });
        return JSON.stringify({
          offline: true,
          action,
          count: matches.length,
          ...(action === "print count-only" ? {} : { matches, after }),
        });
      }
      const problem = await checkSyntax(text, ctx);
      if (problem === undefined)
        return {
          text: "The check could not run on this router, so the command is neither confirmed nor refused.",
          isError: true,
        };
      if (problem === null)
        return "Valid: this router's parser accepts the command. It was not run. Values that are looked up at run time (interface names, existing items) are not checked.";
      // An answer, not a failed call: the registry must not read the parser's words as an error.
      return {
        text: `Not valid on this router: ${describeProblem(problem)}. The command was not run.`,
        isError: false,
      };
    },
  }),
];
