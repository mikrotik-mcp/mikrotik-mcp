/**
 * System configuration menus — `/system` (console, leds, license, note,
 * ntp server, special-login, watchdog), `/port`, `/password`, the wireless
 * regulatory/country domain, and the factory `reset-configuration` guard.
 *
 * Companion to system.ts: this module covers the lower-traffic `/system`
 * sub-menus plus serial ports and password/reset lifecycle tools. Several
 * menus are hardware/version dependent, so reads fall back to a friendly
 * message when `commandUnsupported(result)`.
 */
import { systemSettingsMatch } from "./_system-settings";
import { setNtp } from "./_time-settings";
import { z } from "zod";
import { fingerprintOf } from "../core/approvals";
import { resolveSingleRowId, rowId } from "./_row-operation";
import { isRouterOS6, legacyPrint, specialLoginPrint } from "../core/routeros-v6";
import {
  routerUint32,
  serialLatency,
  ntpKeyReference,
  watchdogAddress,
  watchdogTimeout,
  watchdogDelay,
} from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, defineTool, DANGEROUS } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  SERIAL_READY,
  parseItemId,
  readBackUnavailable,
  whereClause,
  looksLikeError,
  isEmpty,
  commandUnsupported,
  Cmd,
  quoted,
  quoteValue,
} from "../core/routeros";

// Raw non-ASCII text is lost during PTY negotiation. RouterOS accepts \XX byte escapes.
function serialLiteral(bytes: Buffer): string {
  const escaped = bytes.toString("hex").toUpperCase().replace(/../g, "\\$&");
  return `"${escaped}"`;
}

export const systemConfigTools: ToolModule = [
  // ── Console `/system console` ───────────────────────────────────────────
  defineTool({
    name: "list_system_console",
    title: "List System Console Sessions",
    annotations: READ,
    description:
      "Lists console sessions and virtual terminal entries (`/system console`). " +
      "Use to see which physical or virtual consoles are registered on the device. " +
      "For auto-login rules tied to a console port use `list_special_login`; " +
      "for physical serial port line settings use `list_ports`. " +
      "Returns all console entries or a message when none are configured.",
    async handler(_a, ctx) {
      ctx.info("Listing system console");
      const result = await executeMikrotikCommand("/system console print", ctx);
      return isEmpty(result) ? "No system console entries found." : `SYSTEM CONSOLE:\n\n${result}`;
    },
  }),

  // ── LEDs `/system leds` ─────────────────────────────────────────────────
  defineTool({
    name: "list_leds",
    title: "List LED Triggers",
    annotations: READ,
    description:
      "Lists all hardware LED entries and their configured trigger types (`/system leds`). " +
      "Use to see per-LED assignments (interface-activity, wireless-signal, etc.). " +
      "For the global all-LEDs-off (dark-mode) schedule use `get_leds_settings`. " +
      "Returns each LED's name, type, and trigger settings.",
    async handler(_a, ctx) {
      ctx.info("Listing LEDs");
      const result = await executeMikrotikCommand("/system leds print", ctx);
      return isEmpty(result) ? "No LEDs found on this device." : `LEDS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_leds_settings",
    title: "Get Global LED Settings",
    annotations: READ,
    description:
      "Reads the global LED behaviour settings (`/system leds settings`). " +
      "Use to check the dark-mode schedule (all-leds-off). " +
      "For per-LED trigger assignments use `list_leds`; to change this setting use `set_leds_settings`. " +
      "Returns the current all-leds-off value.",
    async handler(_a, ctx) {
      ctx.info("Getting LED settings");
      const result = await executeMikrotikCommand("/system leds settings print", ctx);
      return isEmpty(result) ? "No LED settings found." : `LED SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_leds_settings",
    title: "Set Global LED Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Writes the global LED behaviour settings (`/system leds settings set`). " +
      "Use to enable dark mode by scheduling all LEDs off. " +
      "For per-LED trigger assignments use `list_leds`; to read current settings use `get_leds_settings`. " +
      "Accepts `all_leds_off`: `never` | `immediate` | `after-1h` | `after-1min`. " +
      "Returns the updated settings on success.",
    inputSchema: {
      all_leds_off: z
        .enum(["never", "immediate", "after-1h", "after-1min"])
        .optional()
        .describe("When to turn all LEDs off (dark mode)"),
    },
    async handler(a, ctx) {
      ctx.info("Setting LED settings");
      if (a.all_leds_off === undefined) return "No updates specified.";

      const cmd = new Cmd("/system leds settings set").opt("all-leds-off", a.all_leds_off).build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to set LED settings: ${result}`;

      const details = await executeMikrotikCommand("/system leds settings print", ctx);
      return `LED settings updated successfully:\n\n${details}`;
    },
  }),

  // ── License `/system license` ───────────────────────────────────────────
  defineTool({
    name: "get_license",
    title: "Get RouterOS License",
    annotations: READ,
    description:
      "Reads the RouterOS software license details (`/system license`). " +
      "Use to check the license level and expiry — on CHR shows the level (free/P1/P10/etc.) and deadline; " +
      "on RouterBOARD hardware the menu may be absent. " +
      "For general system identity or resource info use the system identity/resource tools. " +
      "Returns license info, or a friendly unavailable message on unsupported hardware.",
    async handler(_a, ctx) {
      ctx.info("Getting system license");
      const result = await executeMikrotikCommand("/system license print", ctx);
      if (commandUnsupported(result)) return "License info not available on this device.";
      return isEmpty(result) ? "No license information found." : `LICENSE:\n\n${result}`;
    },
  }),

  // ── Note `/system note` ─────────────────────────────────────────────────
  defineTool({
    name: "get_note",
    title: "Get System Login Note",
    annotations: READ,
    description:
      "Reads the system-wide login banner text (`/system note`). " +
      "Use to retrieve the message shown to all users at login. " +
      "To change the note use `set_note`. " +
      "Returns the note text and the show-at-login flag.",
    async handler(_a, ctx) {
      ctx.info("Getting system note");
      const result = await executeMikrotikCommand("/system note print", ctx);
      return isEmpty(result) ? "No system note found." : `SYSTEM NOTE:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_note",
    title: "Set System Login Note",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Writes the system-wide login banner text (`/system note set`). " +
      "Use to set or clear the message displayed to users at login. " +
      "To read the current note use `get_note`. " +
      "Accepts optional `note` (text string) and `show_at_login` (boolean). " +
      "Verifies the requested text and visibility without returning the note.",
    inputSchema: {
      show_at_cli_login: z
        .boolean()
        .optional()
        .describe(
          "Expose the note to unauthenticated clients before the Telnet login prompt. Never include secrets.",
        ),

      note: z
        .string()
        .optional()
        .describe(
          "Text to display. Use an empty string to clear the note or omit it to keep the current text.",
        ),
      show_at_login: z.boolean().optional().describe("Show the note on login"),
    },
    async handler(a, ctx) {
      ctx.info("Setting system note");
      const base = "/system note set";
      if (a.show_at_cli_login !== undefined && (await isRouterOS6(ctx)))
        return "Error: RouterOS 6 lacks show-at-cli-login.";
      const write = new Cmd(base);
      if (a.note !== undefined) write.set("note", a.note);
      const cmd = write
        .bool("show-at-cli-login", a.show_at_cli_login)
        .bool("show-at-login", a.show_at_login)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to set system note: ${result}`;

      return (await systemSettingsMatch(ctx, "/system/note", {
        note: a.note,
        "show-at-cli-login": a.show_at_cli_login,
        "show-at-login": a.show_at_login,
      }))
        ? "System note updated successfully. Requested settings verified."
        : "Error: System note unconfirmed. Check the note and its visibility before retrying.";
    },
  }),

  // ── NTP server `/system ntp server` (RouterOS 7) ────────────────────────
  defineTool({
    name: "get_ntp_server",
    title: "Get Built-In NTP Server Configuration",
    annotations: READ,
    description:
      "Reads the device's built-in NTP *server* configuration (`/system ntp server`, RouterOS 7+). " +
      "Use to check whether the router is advertising time to LAN clients via broadcast/multicast/manycast. " +
      "This tool reads the local NTP *server* role; for the NTP *client* (upstream time sources) " +
      "use the NTP client tools in the system module. " +
      "Falls back with a friendly message on RouterOS 6 where this menu is absent. " +
      "Returns server enabled state and mode flags.",
    async handler(_a, ctx) {
      ctx.info("Getting NTP server configuration");
      const result = await executeMikrotikCommand("/system ntp server print", ctx);
      if (commandUnsupported(result))
        return "NTP server is not available on this RouterOS version.";
      return isEmpty(result) ? "No NTP server information found." : `NTP SERVER:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_ntp_server",
    title: "Configure Built-In NTP Server",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Writes the device's built-in NTP *server* settings (`/system ntp server set`, RouterOS 7+). " +
      "Use to enable the router as a time server for LAN clients via broadcast, multicast, or manycast. " +
      "This tool configures the local NTP *server* role; to set upstream NTP *client* sources " +
      "use the NTP client tools in the system module. " +
      "Accepts `enabled`, `broadcast`, `multicast`, `manycast` (booleans) and `broadcast_address` (string). " +
      "Returns the updated server configuration on success.",
    inputSchema: {
      auth_key: ntpKeyReference.optional(),
      vrf: z.string().trim().min(1).optional(),

      enabled: z.boolean().optional().describe("Enable or disable the NTP server"),
      broadcast: z.boolean().optional(),
      multicast: z.boolean().optional(),
      manycast: z.boolean().optional(),
      broadcast_addresses: z.array(z.ipv4()).min(1).optional(),
      broadcast_address: z
        .string()
        .min(1)
        .optional()
        .describe(
          "IPv4 broadcast address or comma-separated list. Omit when using broadcast_addresses.",
        ),
      use_local_clock: z
        .boolean()
        .optional()
        .describe("Serve time from the device's local clock as reference"),
      local_clock_stratum: z
        .number()
        .int()
        .min(1)
        .max(16)
        .optional()
        .describe("Stratum advertised when using the local clock (1-16)"),
    },
    async handler(a, ctx) {
      if (a.broadcast_address !== undefined && a.broadcast_addresses)
        return "Error: Choose one broadcast address input.";
      ctx.info("Setting NTP server configuration");
      const { broadcast_address, broadcast_addresses, ...other } = a;
      return setNtp(ctx, "/system/ntp/server", {
        ...other,
        broadcast_addresses: broadcast_addresses?.join(",") ?? broadcast_address,
      });
    },
  }),

  // ── Passwords `/password` ───────────────────────────────────────────────
  defineTool({
    name: "change_password",
    title: "Change Current User Password",
    annotations: WRITE,
    description:
      "Changes the password of the currently authenticated user (`/password`). " +
      "Supply old_password and new_password. RouterOS confirmation repeats new_password automatically. " +
      "The response omits both credentials. Update any stored connection password separately before reconnecting. " +
      "If the result is uncertain, verify account access before another change.",
    inputSchema: {
      old_password: z.string().describe("The current password"),
      new_password: z.string().describe("The new password to set"),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return the native empty receipt [] after RouterOS accepts the change. Does not verify a new login.",
        ),
    },
    async handler(a, ctx) {
      ctx.info("Changing device password"); // never log the secrets
      const cmd = new Cmd("/password")
        .set("old-password", a.old_password)
        .set("new-password", a.new_password)
        .set("confirm-new-password", a.new_password);
      const rejected =
        "Failed to change password: the device rejected the request (check the old password and password policy).";
      const uncertain =
        "Error: Password change unconfirmed. Verify account access before retrying.";
      try {
        const result = (
          await executeMikrotikCommand(a.as_value ? cmd.receiptShape() : cmd.build(), ctx)
        ).trim();
        if (looksLikeError(result)) return rejected;
        if (result !== (a.as_value ? "array:0" : "")) return uncertain;
        return a.as_value ? "[]" : "Password changed successfully.";
      } catch (error) {
        // An SSH error can include the command and both credentials.
        return error instanceof Error && error.message.includes("failure:") ? rejected : uncertain;
      }
    },
  }),

  // ── Serial ports `/port` ────────────────────────────────────────────────
  defineTool({
    name: "list_ports",
    title: "List Serial Ports",
    annotations: READ,
    description:
      "Lists the physical serial ports registered on the device (`/port print`). " +
      "Use to discover available serial ports and their current line settings before reconfiguring. " +
      "For auto-login rules tied to a serial port use `list_special_login`; " +
      "for console session entries use `list_system_console`. " +
      "Use name_filter for a partial name match and show_ids for stable port IDs. " +
      "Returns port entries or an empty message when none match.",
    inputSchema: {
      show_ids: z.boolean().optional(),
      name_filter: z.string().optional().describe("Partial port name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing serial ports");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const query = `/port print${a.show_ids ? " detail show-ids" : ""}${whereClause(filters)}`;
      const result = await executeMikrotikCommand(
        a.show_ids && (await isRouterOS6(ctx)) ? legacyPrint(query) : query,
        ctx,
      );
      return isEmpty(result)
        ? "No serial ports found matching the criteria."
        : `SERIAL PORTS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "use_serial_terminal",
    title: "Prepare a Serial Session or Write to a Serial Port",
    annotations: DANGEROUS,
    description:
      "Check /system serial-terminal port and channel availability. Omit write to get the interactive command for this router's Shell. " +
      "With write, preview one exact text transmission to an attached peripheral. Confirm only after verifying the physical target and text. " +
      "No newline is added. Never send secrets. Requires SSH outside Safe Mode. Serial output cannot be rolled back. Do not retry an uncertain result.",
    inputSchema: {
      port: z
        .string()
        .min(1)
        .max(128)
        .refine(
          (value) => !/[\p{Cc}]/u.test(value),
          "Port names cannot contain control characters.",
        )
        .describe("Exact port name from list_ports."),
      channel: routerUint32.default(0).describe("Zero-based serial channel."),
      write: z
        .string()
        .min(1)
        .max(1024)
        .refine(
          (v) => Buffer.byteLength(v) <= 1024 && Buffer.from(v).toString() === v,
          "Use up to 1024 bytes of valid UTF-8.",
        )
        .optional()
        .describe(
          "Exact non-secret UTF-8 text up to 1024 bytes, including any required line ending.",
        ),
      confirm_target: z
        .string()
        .optional()
        .describe(
          "Repeat the confirmation from the write preview for this router, port, channel and text.",
        ),
    },
    async handler(a, ctx) {
      if (a.confirm_target !== undefined && a.write === undefined)
        return "Error: A confirmation requires write.";
      const bytes = Buffer.from(a.write ?? "");
      const channel = a.channel;
      const find = new Cmd("/port find where")
        .raw(`name=${serialLiteral(Buffer.from(a.port))}`)
        .raw(`and inactive=no and used-by="" and channels>${quoteValue(channel)}`)
        .raw(bytes.some((b) => b > 127) ? "and data-bits=8" : undefined);
      const resolved = await executeMikrotikCommand(
        `:foreach p in=[${find.build()}] do={:put ([:tostr $p] . "," . [/port get $p baud-rate])}`,
        ctx,
      );
      const match = /^(\*[0-9a-fA-F]+),(auto|[1-9]\d*)$/.exec(resolved.trim());
      const id = match && parseItemId(match[1]);
      const rate = match?.[2] === "auto" ? "auto" : Number(match?.[2]);
      if (!id || (rate !== "auto" && !Number.isSafeInteger(rate)))
        return "Error: Expected one active, unused port with this channel. Non-ASCII requires 8 data bits. Check list_ports.";
      const baud = String(rate);
      const terminal = new Cmd("/system serial-terminal").set("port", id).set("channel", channel);
      if (a.write === undefined)
        return `In this router's interactive Shell, run ${terminal.build()}. To disconnect press Ctrl+A, then Q.`;
      const token = fingerprintOf("use_serial_terminal", ctx.device, [
        id,
        a.port,
        baud,
        channel,
        a.write,
      ]);
      if (a.confirm_target === undefined)
        return JSON.stringify({
          device: ctx.device,
          port: a.port,
          id,
          baud,
          channel,
          bytes: bytes.length,
          confirm_target: token,
        });
      if (a.confirm_target !== token)
        return "Error: Serial target or text changed. Review a new preview.";
      // Allow 12 bits per byte (start, 8 data, parity, 2 stop) at the slowest rate for auto.
      const serialDrainMs = 500 + Math.ceil((bytes.length * 12000) / (rate === "auto" ? 50 : rate));
      const cmd = terminal.raw(`write=${serialLiteral(bytes)}`).build();
      find.raw("and").set(".id", id).raw("and").set("baud-rate", baud);
      const guard = `:if ([:len [${find.build()}]]=1) do={${cmd}} else={:put "mcp-port-unavailable"}`;
      try {
        const out = await executeMikrotikCommand(guard, ctx, {
          serialDrainMs,
          maxMs: 25000 + serialDrainMs,
        });
        if (!out.includes(SERIAL_READY) && out.includes("mcp-port-unavailable"))
          return "Error: Serial port changed or in use. No write sent.";
        if (out.includes(SERIAL_READY) && !looksLikeError(out))
          return "RouterOS opened the serial port for the write. Verify receipt at the peripheral before sending again.";
      } catch {
        // A transport error may contain a command echo or data received from the peripheral.
      }
      return "Error: Serial write unconfirmed. Verify the device and SSH availability outside Safe Mode. Do not retry blindly.";
    },
  }),

  defineTool({
    name: "get_port",
    title: "Get Serial Port Details",
    annotations: READ,
    description:
      "Read one serial port by name or stable number from list_ports with show_ids. Omit value_name for full detail. For /port get select one value_name and optionally request as_string or as_string_value.",
    inputSchema: {
      name: z.string().min(1).optional().describe("Serial port name, e.g. serial0"),
      number: rowId.optional(),
      value_name: z
        .enum([
          "about",
          "baud-rate",
          "channels",
          "data-bits",
          "device",
          "flow-control",
          "inactive",
          "latency-timer",
          "line-state",
          "name",
          "parity",
          "stop-bits",
          "used-by",
        ])
        .optional(),
      as_string: z.boolean().optional(),
      as_string_value: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if ((a.name === undefined) === (a.number === undefined))
        return "Error: Supply one serial port name or number.";
      const selector = a.number ?? a.name!;
      if (a.value_name) {
        const get = new Cmd("/port get")
          .set("number", selector)
          .set("value-name", a.value_name)
          .raw(a.as_string ? "as-string" : undefined)
          .raw(a.as_string_value ? "as-string-value" : undefined);
        const value = await executeMikrotikCommand(`:put [${get.build()}]`, ctx);
        if (looksLikeError(value)) return "Error: Port value unavailable.";
        return `${a.value_name}=${value.trimEnd()}`;
      }
      if (a.as_string || a.as_string_value) return "Error: String options require value_name.";
      const query = new Cmd("/port print detail where");
      if (a.number) query.set(".id", a.number);
      else query.raw(`name=${quoted(selector)}`);
      const result = await executeMikrotikCommand(query.build(), ctx);
      return isEmpty(result)
        ? `Serial port '${selector}' not found.`
        : `SERIAL PORT DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_port",
    title: "Configure Serial Port Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Set one serial port by current name or stable numbers ID from list_ports with show_ids. Use new_name to rename. Choose hardware-supported line settings. A speed change may interrupt serial console access. Only FTDI adapters support latency_timer.",
    inputSchema: {
      name: z.string().min(1).optional(),
      numbers: rowId.optional(),
      new_name: z.string().trim().min(1).optional(),
      latency_timer: serialLatency.optional(),
      unset: z
        .array(z.enum(["latency-timer", "latency_timer"]))
        .max(1)
        .optional(),
      rts: z.enum(["off", "on"]).optional(),
      dtr: z.enum(["off", "on"]).optional(),
      baud_rate: z
        .enum([
          "auto",
          "50",
          "75",
          "110",
          "134",
          "150",
          "200",
          "300",
          "600",
          "1200",
          "1800",
          "2400",
          "4800",
          "9600",
          "19200",
          "38400",
          "57600",
          "115200",
          "230400",
          "460800",
          "500000",
          "576000",
          "921600",
          "1000000",
          "1152000",
          "1500000",
          "2000000",
          "2500000",
          "3000000",
          "3500000",
          "4000000",
        ])
        .optional(),
      data_bits: z.number().int().min(7).max(8).optional(),
      parity: z.enum(["none", "odd", "even"]).optional(),
      stop_bits: z.number().int().min(1).max(2).optional(),
      flow_control: z.enum(["none", "hardware", "xon-xoff"]).optional(),
    },
    async handler(a, ctx) {
      if ((a.name === undefined) === (a.numbers === undefined))
        return "Error: Supply one serial port name or numbers ID.";
      if (a.unset?.length && a.latency_timer !== undefined)
        return "Error: Cannot set and clear latency_timer together.";
      const { name, numbers, unset, ...changes } = a;
      if (!unset?.length && !Object.values(changes).some((v) => v !== undefined))
        return "No updates specified.";
      const id = await resolveSingleRowId("/port", "name", name, numbers, ctx);
      if (!id) return "Error: Expected one serial port. Refresh list_ports before editing.";
      const cmd = new Cmd("/port set")
        .set("numbers", id)
        .opt("name", a.new_name)
        .unset(unset)
        .opt("baud-rate", a.baud_rate)
        .opt("data-bits", a.data_bits)
        .opt("parity", a.parity)
        .opt("stop-bits", a.stop_bits)
        .opt("latency-timer", a.latency_timer)
        .opt("rts", a.rts)
        .opt("dtr", a.dtr)
        .opt("flow-control", a.flow_control)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to set serial port: ${result}`;

      const verify = new Cmd("/port print detail where").set(".id", id);
      if (a.new_name) verify.raw("and").set("name", a.new_name);
      const details = await executeMikrotikCommand(verify.build(), ctx).catch(() => "");
      if (readBackUnavailable(details))
        return `Error: Update unconfirmed for serial port ${id}. Check list_ports before retrying.`;
      return `Serial port updated successfully:\n\n${details}`;
    },
  }),

  // ── Regulatory / country (wireless) ─────────────────────────────────────
  defineTool({
    name: "get_regulatory",
    title: "Get Wireless Regulatory / Country Settings",
    annotations: READ,
    description:
      "Reads wireless radio country and regulatory domain settings (`/interface wifi radio print`). " +
      "Use to check which country code and regulatory profile the Wi-Fi radios are operating under " +
      "(requires the wifiwave2 package — RouterOS 7). " +
      "RouterOS has no `/system regulatory` menu; the country/regulatory data lives on the radio interface. " +
      "Returns regulatory/country info per radio, or a not-available message when no wifiwave2 " +
      "interface is present or a legacy wireless package is installed.",
    async handler(_a, ctx) {
      ctx.info("Getting wireless regulatory / country information");
      const result = await executeMikrotikCommand("/interface wifi radio print", ctx);
      if (commandUnsupported(result)) {
        return "No wireless regulatory/country information is available on this device (no Wi-Fi interface, or a different wireless package).";
      }
      return isEmpty(result)
        ? "No wireless regulatory/country information is available on this device (no Wi-Fi interface, or a different wireless package)."
        : `WIRELESS REGULATORY / COUNTRY:\n\n${result}`;
    },
  }),

  // ── Reset configuration `/system reset-configuration` ───────────────────
  defineTool({
    name: "reset_configuration",
    title: "Factory Reset Device Configuration",
    annotations: DANGEROUS,
    description:
      "Sends a factory-reset command to the device (`/system reset-configuration`). " +
      "Use ONLY to wipe the configuration and reboot or power off — " +
      "the SSH connection will drop immediately after and all config will be lost. " +
      "Requires `confirm=true`; without it the command is blocked. " +
      "Optional: `keep_users` (preserve user accounts), `no_defaults` (skip loading default config), " +
      "`skip_backup` (skip automatic pre-reset backup), `caps_mode` (reset into CAPsMAN-managed CAP mode), " +
      "`run_after_reset` (script to execute post-reboot). " +
      "This operation is irreversible — there is no undo.",
    inputSchema: {
      confirm: z.boolean().describe("Must be true to actually ERASE the configuration"),
      keep_users: z.boolean().optional().describe("Keep existing user accounts after reset"),
      keep_apps: z.boolean().optional(),
      wps_sync_mode: z.boolean().optional().describe("Only on devices supporting WPS sync"),
      force_v6_to_v7_configuration_upgrade: z.boolean().optional(),
      shutdown: z
        .boolean()
        .optional()
        .describe("Power off after reset. Requires an external power-on."),
      no_defaults: z.boolean().optional().describe("Do not load the default configuration"),
      skip_backup: z.boolean().optional().describe("Skip the automatic backup before reset"),
      caps_mode: z
        .boolean()
        .optional()
        .describe("Reset into CAPsMAN-managed CAP mode instead of standalone"),
      run_after_reset: z.string().optional().describe("Script file to run after reset"),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Reset not confirmed. Pass confirm=true to ERASE the configuration.";
      ctx.info("Resetting device configuration");
      const cmd = new Cmd("/system reset-configuration")
        .bool("keep-users", a.keep_users)
        .bool("keep-apps", a.keep_apps)
        .bool("no-defaults", a.no_defaults)
        .bool("skip-backup", a.skip_backup)
        .bool("caps-mode", a.caps_mode)
        .bool("wps-sync-mode", a.wps_sync_mode)
        .bool("force-v6-to-v7-configuration-upgrade", a.force_v6_to_v7_configuration_upgrade)
        .bool("shutdown", a.shutdown)
        .opt("run-after-reset", a.run_after_reset)
        .build();
      if (looksLikeError(await executeMikrotikCommand(cmd, ctx)))
        return "Error: RouterOS rejected the reset.";
      return a.shutdown
        ? "Reset command sent. Power-off requested after reset."
        : "Reset command sent. Verify configuration after the router reboots.";
    },
  }),

  // ── Special login `/special-login` ───────────────────────────────
  defineTool({
    name: "list_special_login",
    title: "List Special Login Entries",
    annotations: READ,
    description:
      "Compatibility alias of list_special_logins. Lists special-login entries (`/special-login`). " +
      "Shows stable IDs for bindings that open a serial terminal after the user logs in. " +
      "For general console session entries use `list_system_console`; " +
      "for serial port line settings use `list_ports`. " +
      "Returns entries or a not-available message on hardware that lacks this feature.",
    async handler(_a, ctx) {
      ctx.info("Listing special login");
      const result = await executeMikrotikCommand(await specialLoginPrint(ctx), ctx);
      if (commandUnsupported(result)) return "Special login is not available on this device.";
      return isEmpty(result) ? "No special-login entries found." : `SPECIAL LOGIN:\n\n${result}`;
    },
  }),

  // ── Watchdog `/system watchdog` ─────────────────────────────────────────
  defineTool({
    name: "get_watchdog",
    title: "Get Watchdog Configuration",
    annotations: READ,
    description:
      "Reads the hardware/software watchdog timer settings (`/system watchdog`). " +
      "Use to check whether the watchdog is enabled, which address it pings to detect hangs, " +
      "and how the supout diagnostic report is configured. " +
      "To change watchdog settings use `set_watchdog`. " +
      "Returns the current watchdog configuration.",
    async handler(_a, ctx) {
      ctx.info("Getting watchdog configuration");
      const result = await executeMikrotikCommand("/system watchdog print", ctx);
      return isEmpty(result) ? "No watchdog information found." : `WATCHDOG:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_watchdog",
    title: "Configure Watchdog Timer",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Writes the hardware/software watchdog timer settings (`/system watchdog set`). " +
      "The software timer handles an unresponsive system. Six failed pings can trigger repeated reboots independently. Use watch_address=none to stop ping monitoring. " +
      "Read get_watchdog first. Use ping_start_after_boot or its legacy alias no_ping_delay. " +
      "Other options include " +
      "`automatic_supout` (generate diagnostic file on crash), " +
      "`auto_send_supout` (email the diagnostic). " +
      "Returns the updated watchdog configuration on success.",
    inputSchema: {
      send_email_from: z.string().trim().optional().describe("Empty clears the sender override."),
      send_email_to: z
        .string()
        .trim()
        .optional()
        .describe("Trusted recipient for support files. Empty clears the address."),
      send_smtp_server: z.string().trim().optional().describe("Empty clears the server override."),
      watchdog_timer: z.boolean().optional().describe("Enable the timer for system hangs"),
      watch_address: watchdogAddress.optional(),
      ping_timeout: watchdogTimeout.optional(),
      ping_start_after_boot: watchdogDelay.optional(),
      no_ping_delay: watchdogDelay
        .optional()
        .describe("Legacy alias for ping_start_after_boot. Use 10ms increments."),
      automatic_supout: z
        .boolean()
        .optional()
        .describe("Generate a supout.rif on software failure"),
      auto_send_supout: z.boolean().optional().describe("Email the generated supout.rif"),
    },
    async handler(a, ctx) {
      if (a.no_ping_delay !== undefined && a.ping_start_after_boot !== undefined)
        return "Error: Choose one watchdog start delay.";
      ctx.info("Setting watchdog configuration");
      const base = "/system watchdog set";
      const cmd = new Cmd(base)
        .bool("watchdog-timer", a.watchdog_timer)
        .opt("watch-address", a.watch_address)
        .opt("ping-timeout", a.ping_timeout)
        .opt("ping-start-after-boot", a.ping_start_after_boot ?? a.no_ping_delay)
        .bool("automatic-supout", a.automatic_supout)
        .bool("auto-send-supout", a.auto_send_supout);
      if (a.send_email_from !== undefined) cmd.set("send-email-from", a.send_email_from);
      if (a.send_email_to !== undefined) cmd.set("send-email-to", a.send_email_to);
      if (a.send_smtp_server !== undefined) cmd.set("send-smtp-server", a.send_smtp_server);
      if (cmd.build() === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to set watchdog: ${result}`;

      const details = await executeMikrotikCommand("/system watchdog print", ctx);
      return `Watchdog updated successfully:\n\n${details}`;
    },
  }),
];
