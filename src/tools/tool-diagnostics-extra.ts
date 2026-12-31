/** Extra Diagnostic Tools — `/tool mac-scan`, `/tool ping-speed`, `/tool dns-update`, `/tool sigwatch`. */
import { isRouterOS6 } from "../core/routeros-v6";
import { throughputOptions, runThroughput } from "./_throughput";
import { routerOSDurationNanos } from "../core/routeros-time";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted } from "../core/routeros";

const pingSize = z.int().min(32).max(64000);
const pingTime = z
  .string()
  .regex(/^\d{1,6}(?:ms|s)$/)
  .refine((value) => {
    const ms = Number.parseInt(value, 10) * (value.endsWith("ms") ? 1 : 1000);
    return ms >= 100 && ms <= 10000;
  }, "Use 100ms to 10s.");

export const diagnosticExtrasTools: ToolModule = [
  defineTool({
    name: "mac_scan",
    title: "Layer-2 MAC Scan",
    annotations: { ...WRITE, openWorldHint: true },
    description:
      "Scans an Ethernet/bridge interface for active Layer-2 MAC addresses (`/tool mac-scan ... duration=`) " +
      "and reports discovered MACs, optional IPv4 addresses, and hostnames.",
    inputSchema: {
      interface: z.string().describe("Interface to scan, e.g. 'bridge' or 'ether2'"),
      duration: z.string().default("5s").describe("Scan duration, e.g. '5s' (max 30s)"),
    },
    async handler(a, ctx) {
      ctx.info(`Running MAC scan on interface=${a.interface} duration=${a.duration}`);
      const cmd = new Cmd("/tool mac-scan")
        .set("interface", a.interface)
        .set("duration", a.duration)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to run MAC scan: ${result}`;
      return isEmpty(result)
        ? "No MAC addresses discovered."
        : `MAC SCAN (${a.interface}):\n\n${result}`;
    },
  }),

  defineTool({
    name: "ping_speed",
    title: "ICMP Ping-Speed Throughput Estimator",
    annotations: { ...WRITE, openWorldHint: true },
    description:
      "Estimate throughput to one authorized IPv4 host with a short ICMP measurement. Generates traffic and requires device-mode support. No VRF selector.",
    inputSchema: {
      ...throughputOptions("ping-speed"),
      address: z.ipv4().describe("Authorized IPv4 target"),
      duration: pingTime.default("5s").describe("Run length in ms or s, 100ms to 10s"),
      size: pingSize.optional().describe("First ICMP packet size in bytes"),
      second_ping_size: pingSize.optional().describe("Second ICMP packet size in bytes"),
      time_between_pings_ms: z
        .int()
        .min(0)
        .max(500000)
        .optional()
        .describe("Time between the two pings in milliseconds"),
      interval: pingTime.optional().describe("Report interval in ms or s, 100ms to 10s"),
      vrf: z.literal("").optional().describe("Unsupported by ping-speed. Omit this legacy field."),
    },
    async handler(a, ctx) {
      ctx.info(`Running ping-speed to ${a.address}`);
      const cmd = new Cmd("/tool ping-speed")
        .set("address", a.address)
        .set("duration", a.duration)
        .opt("first-ping-size", a.size)
        .opt("interval", a.interval)
        .opt("second-ping-size", a.second_ping_size)
        .opt(
          "time-between-pings",
          a.time_between_pings_ms === undefined ? undefined : `${a.time_between_pings_ms}ms`,
        );
      return runThroughput(
        "ping-speed",
        cmd,
        a,
        Number(routerOSDurationNanos(a.duration)) / 1e6,
        ctx,
      );
    },
  }),

  defineTool({
    name: "dns_update",
    title: "Send RFC 2136 Dynamic DNS Update",
    annotations: WRITE,
    description:
      "Sends an RFC 2136 dynamic DNS update (`/tool dns-update`) to a DNS server (useful for ChangeIP, " +
      "BIND nsupdate, or custom DDNS zones).",
    inputSchema: {
      dns_server: z.string().describe("DNS server IP/hostname"),
      zone: z.string().describe("DNS zone name, e.g. 'example.com'"),
      name: z.string().describe("Host record name to update"),
      address: z.string().describe("IPv4 address to register"),
      ttl: z.string().optional().describe("Record TTL, e.g. '300'"),
      key_name: z.string().optional().describe("TSIG key name"),
      key: z.string().optional().describe("TSIG shared secret"),
    },
    async handler(a, ctx) {
      ctx.info(`Sending DNS update for ${a.name}.${a.zone} -> ${a.address}`);
      const cmd = new Cmd("/tool dns-update")
        .set("dns-server", a.dns_server)
        .set("zone", a.zone)
        .set("name", a.name)
        .set("address", a.address)
        .opt("ttl", a.ttl)
        .opt("key-name", a.key_name)
        .opt("key", a.key)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to send DNS update: ${result}`;
      return `DNS update sent for '${a.name}.${a.zone}'.${result.trim() ? `\n\n${result}` : ""}`;
    },
  }),

  defineTool({
    name: "list_sigwatch",
    title: "List Serial Signal Watch Entries",
    annotations: READ,
    description: "Lists serial port signal watch triggers (`/tool sigwatch print detail`).",
    async handler(_a, ctx) {
      ctx.info("Listing /tool sigwatch entries");
      const result = await executeMikrotikCommand("/tool sigwatch print detail", ctx);
      return isEmpty(result) ? "No sigwatch entries configured." : `SIGWATCH ENTRIES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_sigwatch",
    title: "Add Serial Signal Watch Entry",
    annotations: WRITE,
    description:
      "Adds a serial-port signal watch trigger (`/tool sigwatch add`) that runs a script on pin state change.",
    inputSchema: {
      name: z.string(),
      port: z.string().describe("Serial port name, e.g. 'serial0'"),
      signal: z.enum(["dtr", "rts", "cts", "dcd", "ri", "dsr"]).describe("RS-232 signal pin"),
      state: z.enum(["on", "off"]).describe("Trigger state"),
      script: z.string().optional().describe("Script name or body to run on trigger"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding sigwatch entry: name=${a.name}`);
      const legacy = await isRouterOS6(ctx);
      const pins: Record<string, number> = { dcd: 1, dtr: 4, dsr: 6, rts: 7, cts: 8, ri: 9 };
      const cmd = new Cmd("/tool sigwatch add")
        .set("name", a.name)
        .set("port", a.port)
        .set(legacy ? "pin" : "signal", legacy ? pins[a.signal] : a.signal)
        .set(legacy ? "on-condition" : "state", a.state)
        .opt("script", a.script)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add sigwatch entry: ${result}`;
      const details = await executeMikrotikCommand(
        `/tool sigwatch print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `Sigwatch entry added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_sigwatch",
    title: "Remove Serial Signal Watch Entry",
    annotations: DESTRUCTIVE,
    description: "Deletes a sigwatch entry (`/tool sigwatch remove [find name=...]`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing sigwatch entry: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/tool sigwatch print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Sigwatch entry '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/tool sigwatch remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove sigwatch entry: ${result}`;
      return `Sigwatch entry '${a.name}' removed successfully.`;
    },
  }),
];
