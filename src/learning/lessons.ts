import { z } from "zod";
import { VERSION } from "../version";
import { bandwidth, practicePacket, replayEvidence } from "./practice";

export const target = {
  routeros: z
    .string()
    .regex(/^(6|7)\.(0|[1-9]\d?)(\.(0|[1-9]\d{0,2}))?$/)
    .default("7.25.3")
    .describe("Practice RouterOS release, e.g. 6.49.18 or 7.25.3. Never probes a router."),
  mcp: z
    .enum(["installed", "7.19.0", "7.10.0"])
    .default("installed")
    .describe("Use the running MCP build or rehearse a historical feature set."),
};
export const profile = {
  ...target,
  learner: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,32}$/)
    .default("local")
    .describe("Shared workspace progress label. Use a nickname, never a secret."),
};
export type Profile = z.output<z.ZodObject<typeof profile>>;
type Outcome = { passed: boolean; explanation: string; evidence?: unknown };
type Option = [value: string, label: string, failure?: string];
export type Step = {
  id: string;
  tool: string;
  prompt: string;
  hint: string;
  options: { value: string; label: string }[];
  placeholder?: string;
  demo: string;
  check: (answer: string) => Outcome;
};
export type Lesson = {
  id: string;
  title: string;
  level: "Basics" | "Operations" | "Advanced";
  context: string;
  guide: string;
  steps: Step[];
  requires?: string;
};

function step(
  id: string,
  tool: string,
  prompt: string,
  hint: string,
  choices: Option[],
  why: string,
  run?: (value: string) => Outcome,
): Step {
  const demo = choices.find(([, , failure]) => !failure)![0];
  return {
    id,
    tool,
    prompt,
    hint,
    options: choices.map(([value, label]) => ({ value, label })),
    demo,
    check(answer) {
      const match = choices.find(([value]) => value === answer);
      if (!match)
        return { passed: false, explanation: `Pick one of this step’s listed values. ${hint}` };
      return run?.(answer) ?? { passed: !match[2], explanation: match[2] ?? why };
    },
  };
}

/** A learner must satisfy both flows on the same simulated router. */
function checkPolicy(policy: string): Outcome {
  const mode = policy === "open-ssh" || policy === "deny-web" ? policy : "baseline";
  const web = practicePacket({ side: "LAN", port: 443, policy: mode });
  const ssh = practicePacket({ side: "WAN", port: 22, policy: mode });
  const passed = web.verdict === "accept" && ssh.verdict === "drop";
  return {
    passed,
    evidence: { web, ssh },
    explanation: passed
      ? "Web traffic crosses the router and SSH targets it. Both expectations hold. UNKNOWN would fail the suite."
      : web.verdict !== "accept"
        ? `${web.summary}. Restore the forward exception for LAN HTTPS.`
        : `${ssh.summary}. Remove the WAN exception before the input drop.`,
  };
}

function checkBudget(value: string): Outcome {
  const evidence = bandwidth(Number(value));
  const result = evidence.rows[1];
  const passed = result[4] === "Admit" && result[5] === 0;
  return {
    passed,
    evidence,
    explanation: passed
      ? "The probe fits exactly. The traffic cap now has zero headroom."
      : result[4] === "Admit"
        ? `The probe fits but leaves ${result[5]} Mbps unused. Subtract the running reservation from the cap.`
        : `The scheduler reports ${result[4]}. Reserve at most the bandwidth left by the backup.`,
  };
}

function checkTime(value: string): Outcome {
  const evidence = replayEvidence(value === "late");
  const passed = evidence.rows[0][3] === "Review";
  return {
    passed,
    evidence,
    explanation: passed
      ? "The return_path check arrived after the decision. Replaying the evidence preserves Review even though the check succeeded."
      : "Using noon implies immediate delivery by the cutoff. Record the actual time the agent first got the result.",
  };
}

/** Generate the practice track without inferring the version of any live router. */
export function lessons({ routeros, mcp }: Pick<Profile, "routeros" | "mcp">): Lesson[] {
  const [major, minor] = routeros.split(".").map(Number);
  const old = mcp === "7.10.0";
  const installed = mcp === "installed";
  return [
    {
      id: "connect",
      title: "Connect an MCP client",
      level: "Basics",
      context:
        "You have a local installation. Connect Claude or Codex over stdio and discover a DNS read without querying a router.",
      guide: "guides/connecting-clients",
      steps: [
        step(
          "transport",
          "find_tools",
          "Which process should your local client start?",
          "A stdio client starts the server and owns its input and output.",
          [
            [
              "version",
              "mikrotik-mcp --version",
              "This prints a version and exits. Start the server instead.",
            ],
            ["serve", "mikrotik-mcp serve"],
            [
              "check",
              "mikrotik-mcp auth-check",
              "A credential check can open SSH. Discovery does not require that.",
            ],
          ],
          'Use command mikrotik-mcp and args ["serve"] in the client’s stdio settings. Keep router credentials in server configuration.',
        ),
        step(
          "discover",
          "find_tools",
          "Find a tool when you only know the task.",
          "Search with a short English phrase.",
          [
            ["query", 'find_tools  ·  query = "dns settings"'],
            [
              "name",
              'describe_tool  ·  name = "dns settings"',
              "describe_tool requires an exact registered name. Search before looking it up.",
            ],
          ],
          "find_tools returns candidate names. Use describe_tool before preparing arguments.",
        ),
        step(
          "inspect",
          "describe_tool",
          "Inspect get_dns_settings without running it.",
          "Tool descriptions expose parameters and risk.",
          [
            [
              "invoke",
              "invoke_tool",
              "Invoking the DNS read would contact a device. Inspect its schema first.",
            ],
            ["describe", 'describe_tool  ·  name = "get_dns_settings"'],
          ],
          "Check the input schema and readOnlyHint before making a call. A restricted server may omit a tool.",
        ),
      ],
    },
    {
      id: "first-read",
      title: "Start with a read-only router",
      level: "Basics",
      context:
        "A new lab router is registered as West. Check access with the least privilege needed.",
      guide: "guides/getting-started",
      steps: [
        step(
          "scope",
          "list_mikrotik_devices",
          "Choose the first session’s access.",
          "Limit both the RouterOS account and the MCP server.",
          [
            [
              "admin",
              "Full admin and unrestricted MCP",
              "This permits unrelated changes. Choose a limited account and server scope.",
            ],
            ["read", "Read-only RouterOS user with SSH and MCP readOnly enabled"],
          ],
          "A read-only server hides writes. Give the router account only the permissions required for the reads.",
        ),
        step(
          "inventory",
          "list_mikrotik_devices",
          "Which check returns registered names without an SSH probe?",
          "Use the server’s inventory.",
          [
            ["inventory", "list_mikrotik_devices"],
            [
              "resources",
              "get_system_resources",
              "A resource read opens a device connection. Inspect the inventory first.",
            ],
          ],
          "The sample inventory returns West. Registration alone does not establish reachability.",
        ),
        step(
          "verify",
          "get_system_resources",
          `The simulated read reports version ${routeros} and CPU 14%. What did this establish?`,
          "Read success has a limited scope.",
          [
            [
              "write",
              "Configuration writes are authorized",
              "A successful read cannot verify write access.",
            ],
            ["read", "The resource read succeeded for West"],
          ],
          "Use the reported version to select a practice track. A single successful read says nothing about write access.",
        ),
      ],
    },
    {
      id: "firewall",
      title: "Test a firewall change",
      level: "Basics",
      context:
        "West must allow web browsing from the LAN and block new SSH sessions from the WAN. Use the packet bench to inspect the sample rules.",
      guide: "guides/simulator",
      steps: [
        step(
          "path",
          "simulate_packet",
          "Which filter chain sees WAN traffic to 198.51.100.1, the router’s own address?",
          "Check the destination before selecting a chain.",
          [
            [
              "forward",
              "forward",
              "Forward handles traffic passing through West. This destination belongs to West.",
            ],
            ["input", "input"],
            ["output", "output", "Output starts on the router. This SYN arrived on ether1."],
          ],
          "The routing stage identifies a local destination and hands it to input.",
          (value) => {
            const evidence = practicePacket({ side: "WAN", port: 22, policy: "baseline" });
            return {
              passed: value === evidence.path,
              evidence,
              explanation: `West owns the destination address, so it processes this packet in input. Forward is for transit and output starts on West. ${evidence.summary}`,
            };
          },
        ),
        step(
          "change",
          "simulate_change",
          "Choose a candidate policy. Check LAN TCP 443 and WAN TCP 22 together.",
          "Compare the first matching input and forward rules before applying a change.",
          [
            ["open-ssh", "Add a WAN SSH accept before the drop", "Exposes SSH."],
            ["baseline", "Keep LAN HTTPS and drop other input and transit"],
            ["deny-web", "Remove the HTTPS exception", "Blocks web browsing."],
          ],
          "Both flows must pass.",
          checkPolicy,
        ),
        step(
          "unknown",
          "simulate_suite",
          "A later test returns UNKNOWN. Can the suite pass?",
          "An unmodelled condition leaves the result unresolved.",
          [
            [
              "pass",
              "Pass because no drop was observed",
              "No observed drop does not prove a packet was accepted.",
            ],
            ["review", "Fail the assertion and inspect the trace"],
          ],
          "UNKNOWN fails a suite assertion. Read the unmodelled conditions before drawing conclusions.",
        ),
      ],
    },
    {
      id: "dns",
      title: "Trace a DNS failure",
      level: "Operations",
      context:
        "The branch can reach an IP address but the hostname fails. Distinguish the resolver from the route.",
      guide: "reference/dns",
      steps: [
        step(
          "resolver",
          "get_dns_settings",
          "Which operation preserves the original state?",
          "Inspect configured servers before changing them.",
          [
            ["read", "Read resolver settings"],
            [
              "flush",
              "Flush the DNS cache",
              "Flushing destroys diagnostic evidence and changes router state.",
            ],
          ],
          "The sample shows one static resolver. A configured address does not prove it responds.",
        ),
        {
          id: "record",
          tool: "test_dns_query",
          prompt:
            "Write the JSON arguments to resolve the IPv4 address of example.com using the configured resolver.",
          hint: 'Use "name" and the optional "type" field. Omit server to test the configured resolver.',
          options: [],
          placeholder: "JSON arguments",
          demo: '{"name":"example.com","type":"A"}',
          check(answer) {
            let data: unknown;
            try {
              data = JSON.parse(answer);
            } catch {
              return {
                passed: false,
                explanation: "Enter one JSON object with double-quoted names and values.",
              };
            }
            const input = z
              .object({ name: z.string(), type: z.string().default("A") })
              .strict()
              .safeParse(data);
            if (!input.success)
              return {
                passed: false,
                explanation:
                  "Provide name and optionally type as strings. A server override would bypass the configured resolver.",
              };
            if (input.data.name.toLowerCase() !== "example.com")
              return {
                passed: false,
                explanation:
                  "Use the exercise hostname example.com so the observations are comparable.",
              };
            if (input.data.type !== "A")
              return {
                passed: false,
                explanation: "AAAA looks up IPv6. Select A for a single IPv4 lookup.",
              };
            return {
              passed: true,
              explanation:
                "A is the default. This would check the router’s own resolver path. LAN clients may use a different DNS server.",
              evidence: input.data,
            };
          },
        },
        step(
          "route",
          "list_routes",
          `The upstream is unreachable. Choose the active default route filter for ${routeros}.`,
          "RouterOS 7 can use named routing tables.",
          [
            [
              "v7",
              "active_only, dst_filter = 0.0.0.0/0 and routing_table_filter = main",
              major === 7
                ? undefined
                : "The named routing table filter is for v7. Use the destination filter on v6.",
            ],
            [
              "v6",
              major === 7
                ? "Include every routing table"
                : "active_only and dst_filter = 0.0.0.0/0",
              major === 7
                ? "A different policy table can hide a missing main path. Scope the lookup to main."
                : undefined,
            ],
          ],
          major === 7
            ? "Inspect 0.0.0.0/0 in main. Check policy rules if the branch uses another table."
            : "Inspect the active default route, then check whether policy routing changes the path.",
        ),
      ],
    },
    {
      id: "fleet",
      title: "Target the right branch",
      level: "Operations",
      context:
        "Two routers share a private address. The configured names are West and East. Only East reports packet loss.",
      guide: "reference/devices",
      steps: [
        step(
          "select",
          "list_mikrotik_devices",
          "Select East for a resource check.",
          "Use the exact device key from the inventory.",
          [
            [
              "default",
              "Omit device",
              "The default could be West. Never assume a target for this incident.",
            ],
            ["East", "device = East"],
            ["ip", "device = 192.0.2.1", "An IP is ambiguous. Use the registered key."],
          ],
          "The registry resolves East before dispatch. Credentials stay in the host configuration.",
        ),
        step(
          "compare",
          "get_system_resources",
          "West has 10% CPU and East has 91%. What is the next comparison?",
          "Match device and sample time.",
          [
            [
              "reboot",
              "Restart East",
              "One sample does not establish causation or justify a reboot.",
            ],
            ["samples", "Compare East CPU and loss over the same time window"],
          ],
          "Pair timestamps and keep each router’s series separate. Check for repeated correlation.",
        ),
      ],
    },
    {
      id: "wireguard",
      title: "Diagnose a WireGuard peer",
      level: "Operations",
      requires:
        major === 7 && minor >= 1
          ? undefined
          : "Select RouterOS 7.1 or later for this WireGuard exercise.",
      context: "The wg-west tunnel has a recent handshake. Branch replies are missing.",
      guide: "reference/wireguard",
      steps: [
        step(
          "peer",
          "list_wireguard_peers",
          "Inspect wg-west without changing a peer.",
          "Choose the interface filter. Keep key material out of reports.",
          [
            ["peer", `interface_filter = wg-west${old ? "" : " · key_free = true"}`],
            [
              "disabled",
              "disabled_only = true",
              "This omits enabled peers, including the peer with a recent handshake.",
            ],
          ],
          old
            ? "This track does not offer key_free. Redact key material before sharing output."
            : "key_free excludes public keys from the projection. Check counters and allowed addresses.",
        ),
        step(
          "return",
          "list_routes",
          "TX increases and RX stays flat. What should you verify?",
          "A handshake only establishes recent peer contact.",
          [
            [
              "done",
              "Declare end-to-end success",
              "Handshake success does not prove that the branch has a return route.",
            ],
            ["route", "Check both routes and allowed addresses for the branch prefix"],
          ],
          "Compare return routing and allowed addresses at both ends before reviewing forward filters.",
        ),
      ],
    },
    {
      id: "safe-mode",
      title: "Rehearse a rollback",
      level: "Operations",
      context:
        "Rehearse an SSH change on a disposable branch. The management check fails after the simulated edit. No session will be opened.",
      guide: "reference/safe-mode",
      steps: [
        step(
          "session",
          "safe_mode_status",
          "Which session can protect the change?",
          "This server’s Safe Mode uses a persistent SSH channel.",
          [
            ["mac", "MAC-Telnet", "The server does not support Safe Mode over MAC-Telnet."],
            ["ssh", "SSH after checking session status and saving a backup"],
          ],
          "Check for an existing session and ownership. Only proceed on a known target with a recovery path.",
        ),
        step(
          "stage",
          "enable_safe_mode",
          "Choose how to stage the edit.",
          "A normal one-shot connection cannot keep the session open.",
          [
            ["stage", "Enable Safe Mode before editing"],
            [
              "after",
              "Enable Safe Mode after editing",
              "Opening a session later cannot cover an earlier change.",
            ],
          ],
          "In the exercise Safe Mode is active. The edit is staged and the independent management check now fails.",
        ),
        step(
          "recover",
          "rollback_safe_mode",
          "Management failed. What should happen to the staged change?",
          "A commit keeps the change.",
          [
            [
              "commit",
              "Commit now",
              "Committing retains the problematic change. Request rollback and verify independently.",
            ],
            ["rollback", "Request rollback and compare against the backup after reconnecting"],
          ],
          "Rollback may be delayed. Confirm actual state before retrying any write.",
        ),
      ],
    },
    {
      id: "capacity",
      title: "Budget a tunnel test",
      level: "Advanced",
      context:
        "West has a 100 Mbps reservation ceiling, two slots and an active 60 Mbps backup. CPU is within budget.",
      guide: "reference/network-lab",
      steps: [
        {
          id: "reserve",
          tool: "plan_resource_budget",
          prompt: "Reserve the largest probe that fits the remaining traffic budget in whole Mbps.",
          hint: "Subtract the active job before admitting another.",
          options: [],
          placeholder: "Mbps",
          demo: "40",
          check: (answer) =>
            /^[1-9]\d{0,3}$/.test(answer)
              ? checkBudget(answer)
              : { passed: false, explanation: "Enter a whole number between 1 and 9999 Mbps." },
        },
        step(
          "measure",
          "plan_resource_budget",
          "Does admission establish real throughput?",
          "Read the difference between planning and measurement.",
          [
            ["no", "No, it is a reservation estimate"],
            [
              "yes",
              "Yes, the link now delivers 100 Mbps",
              "The planner sent no traffic. Estimates cannot establish measured throughput.",
            ],
          ],
          "Admission reserves a modeled budget. A real traffic test requires separate authorization.",
        ),
      ],
    },
    {
      id: "decision",
      title: "Review late evidence",
      level: "Advanced",
      context:
        "A VPN check finished at 11:59:59 UTC. The agent chose the backup at noon and received the result at 12:00:01.",
      guide: "dashboard/network-lab",
      steps: [
        step(
          "clock",
          "explain_memory_decision",
          "Could the original decision rely on this check?",
          "Compare delivery with the decision cutoff.",
          [
            ["yes", "Yes, the check finished first", "The agent could not see the result at noon."],
            ["no", "No, the result arrived later"],
          ],
          "The successful check stays visible. Its timing prevents it from supporting the earlier decision.",
        ),
        installed
          ? step(
              "receipt",
              "explain_memory_decision",
              "Choose availableAt for the check. The simulator will replay the decision.",
              "Use the first instant the agent could read the result.",
              [
                ["now", "12:00:00", "This is the decision time."],
                ["late", "12:00:01"],
              ],
              "Delivery occurred after noon.",
              checkTime,
            )
          : step(
              "legacy",
              "explain_memory_decision",
              "This version has one timestamp. Which time belongs in evidence.at for a decision review?",
              "Keep the original check time in your external log.",
              [
                ["late", "12:00:01"],
                [
                  "early",
                  "11:59:59",
                  "The older schema assumes immediate availability. The earlier time would imply the result was already known.",
                ],
              ],
              "Use delivery time for this review. A single at field cannot preserve both instants in the report.",
            ),
      ],
    },
    {
      id: "workflow",
      title: "Preview an alert workflow",
      level: "Advanced",
      requires: old
        ? "Workflow preview is outside the 7.10.0 practice track. Choose 7.19.0 or installed."
        : undefined,
      context:
        "Alert after three consecutive CPU samples above 80%. Samples are 85, 79, 81, 92 and 83%.",
      guide: "reference/flight-recorder",
      steps: [
        step(
          "threshold",
          "preview_event_workflow",
          "Which sample first satisfies consecutive = 3?",
          "The 79% sample resets the count.",
          [
            ["3", "Sample 3", "Only the last one is above 80% after the reset."],
            ["4", "Sample 4", "Only 81 and 92 qualify so far."],
            ["5", "Sample 5"],
          ],
          "81, 92 and 83 make the first qualifying sequence. Cooldown can suppress repeated notifications.",
        ),
        step(
          "preview",
          "preview_event_workflow",
          "Check the draft without sending a notification.",
          "A preview replays retained samples.",
          [
            [
              "send",
              "Test a real delivery channel",
              "A channel test can contact a recipient. Keep this rehearsal offline.",
            ],
            ["preview", "Review the draft preview and its cooldown"],
          ],
          "Preview starts with no prior cooldown and runs no actions. A match does not prove delivery.",
        ),
      ],
    },
  ];
}

export const installedVersion = VERSION;
