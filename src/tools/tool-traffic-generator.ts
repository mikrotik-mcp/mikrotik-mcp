import { DANGEROUS, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
/**
 * Traffic generator — `/tool traffic-generator`.
 *
 * Template copies stay on a dedicated local test bridge. No user-defined frame data.
 */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { isRouterOS6 } from "../core/routeros-v6";
import type { ToolModule } from "../core/registry";
import { whereClause, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

import type { ToolContext } from "../core/context";
const labPort = "mcp-bench";
const labBridge = "mcp-lab";
const labApproval = "approved-offline-fixture";

// Refuse a bridge with forwarding paths or existing streams. No fallback to a physical port.
async function isolatedBench(ctx: ToolContext): Promise<boolean> {
  const checks = [
    [
      new Cmd("/interface bridge print count-only where")
        .set("name", labBridge)
        .raw("and disabled=no and")
        .set("comment", labApproval),
      "1",
    ],
    [
      new Cmd("/interface bridge port print count-only where")
        .set("bridge", labBridge)
        .raw("or")
        .set("interface", labBridge),
      "0",
    ],
    [new Cmd("/ip address print count-only where").set("interface", labBridge), "0"],
    [
      new Cmd("/tool traffic-generator port print count-only where")
        .set("name", labPort)
        .raw("and")
        .set("interface", labBridge)
        .raw("and disabled=no and invalid=no"),
      "1",
    ],
    [new Cmd("/tool traffic-generator stream print count-only"), "0"],
  ] as const;
  for (const [cmd, want] of checks)
    if ((await executeMikrotikCommand(cmd.build(), ctx)).trim() !== want) return false;
  return true;
}
export const trafficGeneratorTools: ToolModule = [
  // ── Ports ───────────────────────────────────────────────────────────────────
  defineTool({
    name: "add_traffic_generator_port",
    title: "Add Traffic Generator Port",
    annotations: WRITE,
    description:
      "Adds a traffic-generator port (`/tool traffic-generator port add`), binding a logical " +
      "name to a physical interface — required before any stream can reference that interface. " +
      "For listing existing ports use list_traffic_generator_ports; for defining what to " +
      "transmit on a port use add_traffic_generator_stream. " +
      "Returns the newly created port's detail.",
    inputSchema: {
      name: z.string(),
      interface: z.string(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding traffic-generator port: name=${a.name}`);
      const cmd = new Cmd("/tool traffic-generator port add")
        .set("name", a.name)
        .set("interface", a.interface)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add traffic-generator port: ${result}`;
      const details = await executeMikrotikCommand(
        `/tool traffic-generator port print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `Traffic-generator port added successfully:\n\n${details}`
        : "Traffic-generator port addition completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_traffic_generator_ports",
    title: "List Traffic Generator Ports",
    annotations: READ,
    description:
      "Lists traffic-generator port entries (`/tool traffic-generator port print`) — returns " +
      "the name-to-interface bindings that streams reference. Optionally filter by name " +
      "substring (name_filter). For stream definitions use list_traffic_generator_streams.",
    inputSchema: {
      name_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing traffic-generator ports");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      const result = await executeMikrotikCommand(
        `/tool traffic-generator port print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No traffic-generator ports found matching the criteria."
        : `TRAFFIC GENERATOR PORTS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "remove_traffic_generator_port",
    title: "Remove Traffic Generator Port",
    annotations: DESTRUCTIVE,
    description:
      "Removes a traffic-generator port (`/tool traffic-generator port remove`) — destroys " +
      "the interface binding, which also invalidates any streams referencing it. Accepts the " +
      "port name or RouterOS `.id` (e.g. `*1`) from list_traffic_generator_ports. Verifies " +
      "existence before attempting removal. For removing streams use remove_traffic_generator_stream.",
    inputSchema: {
      port_id: z.string().describe("Port name or RouterOS '.id'"),
    },
    async handler(a, ctx) {
      ctx.info(`Removing traffic-generator port: port_id=${a.port_id}`);
      const selector = a.port_id.startsWith("*")
        ? `.id=${quoted(a.port_id)}`
        : `name=${quoted(a.port_id)}`;
      const count = await executeMikrotikCommand(
        `/tool traffic-generator port print count-only where ${selector}`,
        ctx,
      );
      if (count.trim() === "0") return `Traffic-generator port '${a.port_id}' not found.`;
      const result = await executeMikrotikCommand(
        `/tool traffic-generator port remove [find ${selector}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove traffic-generator port: ${result}`;
      return `Traffic-generator port '${a.port_id}' removed successfully.`;
    },
  }),

  // ── Streams ─────────────────────────────────────────────────────────────────
  defineTool({
    name: "add_traffic_generator_stream",
    title: "Add Traffic Generator Stream",
    annotations: WRITE,
    description:
      "Adds a traffic-generator stream (`/tool traffic-generator stream add`) — defines what " +
      "to transmit on a named port: packet template (name of an existing packet-template to " +
      "send), packet size or range, and transmit rate in bits/second. The referenced port must " +
      "already exist (use add_traffic_generator_port). For listing streams use " +
      "list_traffic_generator_streams; to begin transmission use start_traffic_generator. " +
      "Returns the created stream's detail.",
    inputSchema: {
      name: z.string(),
      port: z.string().describe("Traffic-generator port name"),
      tx_template: z.string().optional().describe("Packet-template name to transmit"),
      packet_size: z.string().optional().describe("Packet size or range"),
      tx_rate: z.string().optional().describe("Transmit rate in bits/second"),
      num: z.number().int().min(0).max(15).optional().describe("Stream number (0-15)"),
      pps: z.number().int().min(0).optional().describe("Target throughput in packets per second"),
      mbps: z.number().int().min(0).optional().describe("Target throughput in megabits per second"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding traffic-generator stream: name=${a.name}`);
      const cmd = new Cmd("/tool traffic-generator stream add")
        .set("name", a.name)
        .set("port", a.port)
        .opt("tx-template", a.tx_template)
        .opt("packet-size", a.packet_size)
        .opt("tx-rate", a.tx_rate)
        .opt("num", a.num)
        .opt("pps", a.pps)
        .opt("mbps", a.mbps)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add traffic-generator stream: ${result}`;
      const details = await executeMikrotikCommand(
        `/tool traffic-generator stream print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `Traffic-generator stream added successfully:\n\n${details}`
        : "Traffic-generator stream addition completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_traffic_generator_streams",
    title: "List Traffic Generator Streams",
    annotations: READ,
    description:
      "Lists traffic-generator stream definitions (`/tool traffic-generator stream print`) — " +
      "shows name, port binding, packet template, packet size, and transmit rate for each " +
      "configured stream. Optionally filter by name substring (name_filter) or exact port name " +
      "(port_filter). For port bindings use list_traffic_generator_ports.",
    inputSchema: {
      name_filter: z.string().optional(),
      port_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing traffic-generator streams");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.port_filter) filters.push(`port=${quoted(a.port_filter)}`);
      const result = await executeMikrotikCommand(
        `/tool traffic-generator stream print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No traffic-generator streams found matching the criteria."
        : `TRAFFIC GENERATOR STREAMS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "remove_traffic_generator_stream",
    title: "Remove Traffic Generator Stream",
    annotations: DESTRUCTIVE,
    description:
      "Removes a traffic-generator stream (`/tool traffic-generator stream remove`) — deletes " +
      "the transmit definition without affecting the port it referenced. Accepts the stream name " +
      "or RouterOS `.id` (e.g. `*1`) from list_traffic_generator_streams. Verifies existence " +
      "before removal. For removing the port binding use remove_traffic_generator_port.",
    inputSchema: {
      stream_id: z.string().describe("Stream name or RouterOS '.id'"),
    },
    async handler(a, ctx) {
      ctx.info(`Removing traffic-generator stream: stream_id=${a.stream_id}`);
      const selector = a.stream_id.startsWith("*")
        ? `.id=${quoted(a.stream_id)}`
        : `name=${quoted(a.stream_id)}`;
      const count = await executeMikrotikCommand(
        `/tool traffic-generator stream print count-only where ${selector}`,
        ctx,
      );
      if (count.trim() === "0") return `Traffic-generator stream '${a.stream_id}' not found.`;
      const result = await executeMikrotikCommand(
        `/tool traffic-generator stream remove [find ${selector}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove traffic-generator stream: ${result}`;
      return `Traffic-generator stream '${a.stream_id}' removed successfully.`;
    },
  }),

  // ── Run control ─────────────────────────────────────────────────────────────
  defineTool({
    name: "start_traffic_generator",
    title: "Start Traffic Generator",
    annotations: WRITE,
    description:
      "Starts the traffic generator (`/tool traffic-generator start`) — begins transmitting " +
      "packets for all enabled streams on their configured ports. Accepts an optional duration " +
      "in seconds; omit to run until explicitly halted with stop_traffic_generator. Requires " +
      "ports (add_traffic_generator_port) and streams (add_traffic_generator_stream) to be " +
      "configured first.",
    inputSchema: {
      duration: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe("Optional run duration in seconds (else runs until stopped)"),
    },
    async handler(a, ctx) {
      ctx.info("Starting traffic generator");
      const cmd = new Cmd("/tool traffic-generator start")
        .opt("duration", a.duration ? `${a.duration}s` : undefined)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to start traffic generator: ${result}`;
      return "Traffic generator started.";
    },
  }),

  defineTool({
    name: "stop_traffic_generator",
    title: "Stop Traffic Generator",
    annotations: WRITE,
    description:
      "Stops a running traffic generator (`/tool traffic-generator stop`) — halts all active " +
      "stream transmission immediately. Use when a timed run (start_traffic_generator with " +
      "duration) needs to be aborted early, or when the generator was started without a " +
      "duration limit.",
    async handler(_a, ctx) {
      ctx.info("Stopping traffic generator");
      const result = await executeMikrotikCommand("/tool traffic-generator stop", ctx);
      if (looksLikeError(result)) return `Failed to stop traffic generator: ${result}`;
      return "Traffic generator stopped.";
    },
  }),
  defineTool({
    name: "copy_lab_traffic_template",

    title: "Copy an approved traffic template inside a disconnected lab",
    annotations: DANGEROUS,
    description:
      "Add one standard or raw template by copying a pre-approved local fixture on the mcp-bench generator port of the empty mcp-lab bridge. Bridge and source must have comment approved-offline-fixture. Use an exclusive lab with no streams. No custom headers, payloads, destinations or packet transmission. Requires RouterOS copy-from support.",
    inputSchema: {
      kind: z.enum(["standard", "raw"]),
      source_id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      name: z.string().regex(/^lab-[a-z][a-z0-9-]{0,30}$/),
      exclusive_lab: z.literal(true),
      confirm_copy: z
        .string()
        .describe("Repeat kind, source .id and new name separated by spaces."),
    },
    async handler(a, ctx) {
      if (a.confirm_copy !== [a.kind, a.source_id, a.name].join(" "))
        return "Error: Confirm template kind, source and new name.";
      const menu =
        a.kind === "standard"
          ? "/tool traffic-generator packet-template"
          : "/tool traffic-generator raw-packet-template";
      if (!(await isolatedBench(ctx)))
        return "Error: Expected the dedicated, disconnected traffic lab with no streams.";
      const source = new Cmd(`${menu} print count-only where`)
        .set(".id", a.source_id)
        .raw("and")
        .set("port", labPort)
        .raw("and")
        .set("comment", labApproval);
      if ((await executeMikrotikCommand(source.build(), ctx)).trim() !== "1")
        return "Error: Expected one approved local template.";
      const target = new Cmd(`${menu} print count-only where`).set("name", a.name);
      if ((await executeMikrotikCommand(target.build(), ctx)).trim() !== "0")
        return "Error: Verify the new name is unused.";
      const copy = new Cmd(`${menu} add`)
        .set("copy-from", a.source_id)
        .set("name", a.name)
        .set("port", labPort)
        .set("comment", "offline-copy");
      const raw = await executeMikrotikCommand(copy.build(), ctx);
      if (looksLikeError(raw)) return "Error: RouterOS rejected the template copy.";
      target.raw("and").set("port", labPort).raw("and").set("comment", "offline-copy");
      if ((await executeMikrotikCommand(target.build(), ctx)).trim() !== "1")
        return "Error: Could not verify the local copy. Inspect the template list before retrying.";
      return `Verified template ${a.name} on the local bench. No traffic started.`;
    },
  }),
  defineTool({
    name: "test_local_generator_fixture",

    title: "Run a one-frame generator self-test on an empty local bridge",
    annotations: DANGEROUS,
    description:
      "Check the local generator using only the pre-approved standard lab-selftest MAC fixture on mcp-bench. Requires an exclusive offline lab and the empty mcp-lab bridge. One 64-byte frame at one packet per second for at most one second. No streams, raw template, physical port, destination or rate input. Reports local generator counters only. Cannot measure path throughput.",
    inputSchema: {
      exclusive_lab: z.literal(true),
      confirm_fixture: z.literal("mcp-lab mcp-bench lab-selftest"),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return only the two local packet counters as JSON on supported RouterOS 7 devices. All fixture limits stay fixed.",
        ),
    },
    async handler(a, ctx) {
      if (a.as_value && (await isRouterOS6(ctx)))
        return "Error: Structured fixture counters require RouterOS 7. No self-test started.";
      if (!(await isolatedBench(ctx)))
        return "Error: Expected an isolated local bench with no streams.";
      const fixture = "lab-selftest";
      const approved = new Cmd("/tool traffic-generator packet-template find where")
        .set("name", fixture)
        .raw("and")
        .set("port", labPort)
        .raw("and")
        .set("comment", labApproval)
        .raw("and header-stack=mac")
        .build();
      // RouterOS automatically creates a dynamic raw row for the approved MAC template.
      const rawNames = new Cmd("/tool traffic-generator raw-packet-template find where")
        .set("name", fixture)
        .build();
      const mirror = new Cmd(rawNames)
        .raw("and dynamic=yes and header-length=14 and")
        .set("port", labPort)
        .raw("and")
        .set("comment", labApproval)
        .build();
      const binding = new Cmd("/tool traffic-generator port find where")
        .set("name", labPort)
        .raw("and")
        .set("interface", labBridge)
        .raw("and disabled=no and invalid=no")
        .build();
      const ports = new Cmd("/interface bridge port find where")
        .set("bridge", labBridge)
        .raw("or")
        .set("interface", labBridge)
        .build();
      const sample = new Cmd("/tool traffic-generator quick")
        .set("port", labPort)
        .set("tx-template", fixture)
        .set("packet-size", 64)
        .set("packet-count", 1)
        .set("pps", 1)
        .set("duration", "1s")
        .set("proplist", "tx-packet,rx-packet")
        .raw("without-paging")
        .raw(a.as_value ? "as-value" : undefined);
      const read = a.as_value ? sample.jsonResult() : sample.build();
      // Nested print count-only also writes to stdout, corrupting structured results.
      const checks = [approved, rawNames, mirror, binding].map((query) => `([:len [${query}]]=1)`);
      for (const query of [
        ports,
        new Cmd("/ip address find where").set("interface", labBridge).build(),
        "/tool traffic-generator stream find",
      ])
        checks.push(`([:len [${query}]]=0)`);
      const cmd = new Cmd(":if").raw(
        `(${checks.join(" && ")}) do={ ${read} } else={ :error "lab check failed" }`,
      );
      const uncertain =
        "Error: No verified self-test counters. Inspect local status before retrying.";
      const blocked = "Error: RouterOS device mode does not allow this self-test.";
      let result: string;
      try {
        result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 5000 });
        if (/not allowed by device-mode/i.test(result)) return blocked;
        if (looksLikeError(result) || /lab check failed/i.test(result))
          return "Error: Local benchmark rejected. Verify the approved fixture and lab isolation.";
        if (a.as_value) {
          const value: unknown = JSON.parse(result);
          const row = Array.isArray(value) && value.length === 1 ? value[0] : value;
          const counter = z.union([z.literal(0), z.literal(1)]);
          const parsed = z.object({ "tx-packet": counter, "rx-packet": counter }).safeParse(row);
          return parsed.success ? JSON.stringify(parsed.data) : uncertain;
        }
      } catch (error) {
        return error instanceof Error && /not allowed by device-mode/i.test(error.message)
          ? blocked
          : uncertain;
      }
      const rows = result
        .trim()
        .split(/\r?\n/)
        .map((x) => x.trim());
      const index = rows.findLastIndex((x) => /^(?:#\s+)?TX-PACKET\s+RX-PACKET$/i.test(x));
      const pair =
        index < 0
          ? undefined
          : rows
              .slice(index + 1)
              .find((x) => /^(?:\d+\s+)?[01]\s+[01]$/.test(x))
              ?.split(/\s+/)
              .slice(-2);
      if (!pair) return uncertain;
      return `Local fixture counters: TX ${pair[0]}, RX ${pair[1]}. No external connectivity tested.`;
    },
  }),
];
