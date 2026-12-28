import { DANGEROUS, READ, defineTool, withRequires } from "../core/registry";
/** Power over Ethernet — `/interface ethernet poe`. */
import { z } from "zod";
import { exactRouterOSDurationSeconds } from "../core/routeros-time";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import {
  Cmd,
  looksLikeError,
  isEmpty,
  commandUnsupported,
  quoted,
  quoteValue,
} from "../core/routeros";

/**
 * Devices without PoE-out hardware have no `/interface ethernet poe` menu, so
 * RouterOS answers with `bad command name poe`. Treat that as "no PoE hardware"
 * rather than wrapping the parser error in a success message.
 *
 * The message disambiguates PoE-OUT from PoE-IN: a device that is *powered* over
 * Ethernet (PoE-IN) but cannot *supply* power to others still has no
 * `/interface ethernet poe` menu — that is expected, not a fault — and its
 * PoE-IN status lives under `/system health`, surfaced by `get_system_health`.
 */
const NO_POE =
  "This device has no PoE-OUT hardware, so the `/interface ethernet poe` menu " +
  "(used to SUPPLY power to other devices) is not available — this is normal, not an error. " +
  "Note: PoE-OUT (this router powering other devices) is different from PoE-IN (this router being " +
  "powered over Ethernet). If your device is PoE-powered, read its PoE-IN voltage/state with " +
  "get_system_health (`/system health`), not the PoE tools.";

const poeTime = (max?: number) =>
  z
    .string()
    .max(32)
    .refine(
      (value) => {
        const seconds = /^\d+ms$/.test(value)
          ? Number(value.slice(0, -2)) / 1000
          : exactRouterOSDurationSeconds(value);
        return (
          seconds !== null &&
          (max === undefined ? seconds > 0 && seconds <= Number.MAX_SAFE_INTEGER : seconds <= max)
        );
      },
      max === undefined
        ? "Use a positive RouterOS interval."
        : `Use a RouterOS time from 0s through ${max}s.`,
    );

const poeToolsDefs: ToolModule = [
  defineTool({
    name: "get_poe_monitor",
    title: "Read PoE Interface Live Metrics",
    annotations: READ,
    description:
      "Read live Power-over-Ethernet monitor data (`/interface ethernet poe monitor <interfaces> once`) — returns a real-time snapshot of PoE-out status, voltage (V), current (mA), and power (W) for one or more interfaces. Use this to diagnose active power delivery on PoE ports or confirm a powered device is drawing current. For static PoE-out configuration (mode, priority, thresholds) use `get_poe_settings`; for a summary list of all PoE-capable interfaces use `list_poe`. The `interfaces` argument takes a comma-separated list of ethernet interface names, e.g. 'ether1' or 'ether9,ether10'.",
    inputSchema: {
      interfaces: z
        .string()
        .describe("Comma-separated ethernet interface name(s), e.g. 'ether1' or 'ether9,ether10'"),
    },
    async handler(a, ctx) {
      ctx.info(`Reading PoE monitor for: ${a.interfaces}`);
      // `once` is required — without it the monitor streams forever and hangs the session.
      const result = await executeMikrotikCommand(
        `/interface ethernet poe monitor ${quoteValue(a.interfaces)} once`,
        ctx,
      );
      if (commandUnsupported(result)) return NO_POE;
      if (looksLikeError(result)) return `Failed to read PoE monitor: ${result}`;
      if (isEmpty(result)) {
        return `No PoE monitor data returned for: ${a.interfaces}. The interface(s) may not exist or may not support PoE-out.`;
      }
      return `POE MONITOR:\n\n${result}`;
    },
  }),

  defineTool({
    name: "list_poe",
    title: "List PoE Interface Configuration",
    annotations: READ,
    description:
      "List the Power-over-Ethernet configuration of all PoE-capable ethernet interfaces (`/interface ethernet poe print`) — returns PoE-out mode and priority for each port. Use this to see at a glance which ports have PoE-out enabled across the whole device. For detailed settings of one specific interface (voltage thresholds, etc.) use `get_poe_settings`; for real-time voltage/current/power readings use `get_poe_monitor`. Optionally narrow results by partial interface name via `interface_filter`, e.g. 'ether'.",
    inputSchema: {
      interface_filter: z.string().optional().describe("Partial name match, e.g. 'ether'"),
    },
    async handler(a, ctx) {
      ctx.info("Listing PoE configuration");
      let cmd = "/interface ethernet poe print";
      if (a.interface_filter) cmd += ` where name~${quoted(a.interface_filter)}`;
      const result = await executeMikrotikCommand(cmd, ctx);
      if (commandUnsupported(result)) return NO_POE;
      if (looksLikeError(result)) return `Failed to list PoE configuration: ${result}`;
      if (isEmpty(result)) return "No PoE-capable ethernet interfaces found on this device.";
      return `POE CONFIGURATION:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_poe_settings",
    title: "Get PoE Interface Settings",
    annotations: READ,
    description:
      "Get detailed Power-over-Ethernet settings for a single ethernet interface (`/interface ethernet poe print detail where name=<name>`) — returns PoE-out mode, priority, voltage, and power thresholds for that port. Use this to inspect the full PoE-out configuration of one specific port. For a summary list across all PoE-capable interfaces use `list_poe`; for real-time voltage/current/power measurements use `get_poe_monitor`. The `name` argument takes the exact interface name, e.g. 'ether1'.",
    inputSchema: {
      name: z.string().describe("Exact ethernet interface name, e.g. 'ether1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting PoE settings for: ${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface ethernet poe print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (commandUnsupported(result)) return NO_POE;
      if (looksLikeError(result)) return `Failed to get PoE settings: ${result}`;
      if (isEmpty(result)) return `No PoE settings found for interface '${a.name}'.`;
      return `POE SETTINGS:\n\n${result}`;
    },
  }),
  defineTool({
    name: "manage_poe_port",

    title: "Configure or power-cycle a single PoE output",
    annotations: DANGEROUS,
    description:
      "Configure one PoE output or run a single power cycle for 0s through 1m. Never forces passive power. Check get_poe_settings and the connected device first. Voltage changes can damage incompatible hardware. Ping failures and periodic cycles interrupt downstream power. Repeat the exact port name in confirm_port.",
    inputSchema: {
      port: z
        .string()
        .min(1)
        .max(63)
        .refine((v) => v.trim().length > 0 && !/[\p{Cc},]/u.test(v), "Use one exact port name."),
      mode: z.enum(["auto-on", "off"]).optional(),
      priority: z.number().int().min(0).max(99).optional(),
      voltage: z
        .enum(["auto", "low", "high"])
        .optional()
        .describe(
          "poe-voltage on a switchable output. Check the power source and the attached device.",
        ),
      confirm_voltage: z
        .enum(["auto", "low", "high"])
        .optional()
        .describe("Repeat voltage after verifying the connected hardware supports that setting."),
      power_cycle_ping_enabled: z
        .boolean()
        .optional()
        .describe("Cycle power on loss of the monitored host. Supply its address when enabling."),
      power_cycle_ping_address: z
        .union([z.ipv4(), z.ipv6(), z.mac()])
        .optional()
        .describe("IPv4, IPv6 or MAC address of the powered device."),
      power_cycle_ping_timeout: poeTime(3600)
        .optional()
        .describe("Time without a reply before cycling the port, 0s through 1h."),
      power_cycle_interval: z
        .union([z.literal("none"), poeTime()])
        .optional()
        .describe(
          "Periodic power cycle interval such as 1d. Use none to turn off periodic cycling.",
        ),
      cycle_seconds: z
        .int()
        .min(0)
        .max(60)
        .optional()
        .describe("One power cycle in seconds. Omit duration when using this form."),
      duration: poeTime(60)
        .optional()
        .describe("One power cycle, 0s through 1m. Use separately from settings."),
      confirm_port: z.string(),
    },
    async handler(a, ctx) {
      if (a.confirm_port !== a.port) return "Error: Confirm the exact PoE port.";
      if (a.voltage !== a.confirm_voltage)
        return "Error: Verify the power source and attached device, then repeat voltage in confirm_voltage.";
      if (a.power_cycle_ping_enabled && a.power_cycle_ping_address === undefined)
        return "Error: Specify the powered device address when enabling the ping watchdog.";
      if (a.cycle_seconds !== undefined && a.duration !== undefined)
        return "Error: Supply either duration or cycle_seconds.";
      const duration = a.cycle_seconds === undefined ? a.duration : `${String(a.cycle_seconds)}s`;
      const cycle = duration !== undefined;
      const settings = [
        a.mode,
        a.priority,
        a.voltage,
        a.power_cycle_ping_enabled,
        a.power_cycle_ping_address,
        a.power_cycle_ping_timeout,
        a.power_cycle_interval,
      ];
      if (cycle === settings.some((v) => v !== undefined))
        return "Error: Choose either settings or a power cycle.";
      const check = new Cmd("/interface ethernet poe print count-only where").set("name", a.port);
      const result = await executeMikrotikCommand(check.build(), ctx);
      if (commandUnsupported(result)) return `Error: ${NO_POE}`;
      if (result.trim() !== "1") return "Error: Expected one PoE output.";
      const cmd = new Cmd(
        cycle ? "/interface ethernet poe power-cycle" : "/interface ethernet poe set",
      ).raw(`[find ${new Cmd("where").set("name", a.port).build()}]`);
      if (cycle) cmd.set("duration", duration);
      else
        cmd
          .opt("poe-out", a.mode)
          .opt("poe-priority", a.priority)
          .opt("poe-voltage", a.voltage)
          .opt("power-cycle-ping-address", a.power_cycle_ping_address)
          .opt("power-cycle-ping-timeout", a.power_cycle_ping_timeout)
          .bool("power-cycle-ping-enabled", a.power_cycle_ping_enabled)
          .opt("power-cycle-interval", a.power_cycle_interval);
      const response = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(response))
        return "Error: Port operation rejected. Verify hardware support.";
      return "Request accepted. Verify power and connectivity with get_poe_monitor.";
    },
  }),
];

// PoE-out is a board feature, not an OS one — CHR and x86 have no PoE hardware.
export const poeTools: ToolModule = withRequires({ routerBoard: true }, poeToolsDefs);
