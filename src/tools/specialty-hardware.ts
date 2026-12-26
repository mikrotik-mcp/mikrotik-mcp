/** Specialty Interfaces & System Menus — w60g, mesh, ppp-client/server, lcd, serial-terminal, special-login, ip packing. */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, commandUnsupported, isEmpty, looksLikeError, quoted } from "../core/routeros";

export const specialtyHardwareTools: ToolModule = [
  // ── 60 GHz Wireless — `/interface w60g` ──────────────────────────────────
  defineTool({
    name: "list_w60g_interfaces",
    title: "List 60 GHz (w60g) Wireless Interfaces & Stations",
    annotations: READ,
    description:
      "Lists 60 GHz wireless interfaces (`/interface w60g print detail`), stations, and optional " +
      "live alignment/signal monitor (`/interface w60g monitor ... once`).",
    inputSchema: {
      monitor_name: z
        .string()
        .optional()
        .describe("Optional w60g interface name to read live RSSI/MCS/distance"),
    },
    async handler(a, ctx) {
      ctx.info("Listing /interface w60g");
      const ifaces = await executeMikrotikCommand("/interface w60g print detail", ctx);
      const stations = await executeMikrotikCommand("/interface w60g station print detail", ctx);
      const parts = [
        `W60G INTERFACES:\n\n${isEmpty(ifaces) ? "(none)" : ifaces}`,
        `W60G STATIONS:\n\n${isEmpty(stations) ? "(none)" : stations}`,
      ];
      if (a.monitor_name) {
        const mon = await executeMikrotikCommand(
          `/interface w60g monitor [find name=${quoted(a.monitor_name)}] once`,
          ctx,
        );
        parts.push(`W60G MONITOR (${a.monitor_name}):\n\n${mon}`);
      }
      return parts.join("\n\n");
    },
  }),

  // ── HWMP+ Mesh — `/interface mesh` ───────────────────────────────────────
  defineTool({
    name: "list_mesh_interfaces",
    title: "List HWMP+ Mesh Interfaces, Ports & FDB",
    annotations: READ,
    description:
      "Lists HWMP+ mesh interfaces (`/interface mesh print detail`), mesh ports, and forwarding database.",
    async handler(_a, ctx) {
      ctx.info("Listing /interface mesh");
      const mesh = await executeMikrotikCommand("/interface mesh print detail", ctx);
      const ports = await executeMikrotikCommand("/interface mesh port print detail", ctx);
      const fdb = await executeMikrotikCommand("/interface mesh fdb print", ctx);
      return [
        `MESH INTERFACES:\n\n${isEmpty(mesh) ? "(none)" : mesh}`,
        `MESH PORTS:\n\n${isEmpty(ports) ? "(none)" : ports}`,
        `MESH FDB:\n\n${isEmpty(fdb) ? "(empty)" : fdb}`,
      ].join("\n\n");
    },
  }),

  // ── Serial/Modem PPP Client & Server — `/interface ppp-client|ppp-server` ─
  defineTool({
    name: "list_serial_ppp",
    title: "List Serial/Modem PPP Clients & Servers",
    annotations: READ,
    description:
      "Lists dial-up / USB-modem PPP client and server interfaces (`/interface ppp-client print detail`, " +
      "`/interface ppp-server print detail`).",
    async handler(_a, ctx) {
      ctx.info("Listing /interface ppp-client and /interface ppp-server");
      const clients = await executeMikrotikCommand("/interface ppp-client print detail", ctx);
      const servers = await executeMikrotikCommand("/interface ppp-server print detail", ctx);
      return [
        `PPP CLIENTS:\n\n${isEmpty(clients) ? "(none)" : clients}`,
        `PPP SERVERS:\n\n${isEmpty(servers) ? "(none)" : servers}`,
      ].join("\n\n");
    },
  }),

  // ── RouterBOARD LCD — `/lcd` ──────────────────────────────────────
  defineTool({
    name: "get_system_lcd",
    title: "Get RouterBOARD LCD Settings & Pages",
    annotations: READ,
    description:
      "Reads front-panel touchscreen LCD settings and pages (`/lcd print`, `/lcd interface pages print`, legacy /system lcd fallback).",
    async handler(_a, ctx) {
      ctx.info("Getting /system lcd");
      let lcd = await executeMikrotikCommand("/lcd print", ctx);
      const legacy = commandUnsupported(lcd);
      if (legacy) lcd = await executeMikrotikCommand("/system lcd print", ctx);
      if (commandUnsupported(lcd)) return lcd;
      const pages = await executeMikrotikCommand(
        legacy ? "/system lcd page print" : "/lcd interface pages print",
        ctx,
      );
      return `LCD SETTINGS:\n\n${isEmpty(lcd) ? "(not supported)" : lcd}\n\nLCD PAGES:\n\n${isEmpty(pages) ? "(none)" : pages}`;
    },
  }),

  defineTool({
    name: "update_system_lcd",
    title: "Update RouterBOARD LCD Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configures front-panel LCD settings (`/lcd set` or legacy `/system lcd set`). Send the PIN separately. To hide it on the device, include hide_pin_number=true.",
    inputSchema: {
      enabled: z.boolean().optional(),
      read_only_mode: z.boolean().optional(),
      backlight_timeout: z.string().optional().describe("e.g. '30m' or 'never'"),
      pin: z.string().min(1).optional().describe("LCD PIN for /lcd pin set"),
      hide_pin_number: z.boolean().optional().describe("Hide the PIN on modern LCDs"),
    },
    async handler(a, ctx) {
      const settings =
        a.enabled !== undefined ||
        a.read_only_mode !== undefined ||
        a.backlight_timeout !== undefined;
      const pinChange = a.pin !== undefined || a.hide_pin_number !== undefined;
      if (pinChange && settings) return "Error: Set the LCD PIN separately.";
      if (!settings && !pinChange) return "No updates specified.";
      const probe = await executeMikrotikCommand("/lcd print", ctx);
      const legacy = commandUnsupported(probe);
      if (!legacy && looksLikeError(probe)) return "Error: Cannot inspect the LCD.";
      const menu = legacy ? "/system lcd" : "/lcd";
      if (pinChange) {
        if (legacy && a.hide_pin_number !== undefined)
          return "Error: PIN visibility requires /lcd pin support.";
        const cmd = legacy
          ? new Cmd("/system lcd set").opt("pin", a.pin)
          : new Cmd("/lcd pin set")
              .opt("pin-number", a.pin)
              .bool("hide-pin-number", a.hide_pin_number);
        const result = await executeMikrotikCommand(cmd.build(), ctx);
        return looksLikeError(result)
          ? "Error: LCD PIN update failed."
          : "LCD PIN update accepted.";
      }
      const cmd = new Cmd(`${menu} set`)
        .bool("enabled", a.enabled)
        .bool("read-only-mode", a.read_only_mode)
        .opt("backlight-timeout", a.backlight_timeout);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: LCD settings update failed.";
      const details = await executeMikrotikCommand(`${menu} print`, ctx);
      if (looksLikeError(details)) return "Error: Cannot verify LCD settings.";
      return `LCD settings updated successfully:\n\n${details}`;
    },
  }),

  // ── Special Login & Serial Terminal — `/special-login` & `/system serial-terminal` ─
  defineTool({
    name: "list_special_logins",
    title: "List Special Login (Serial Console) Bindings",
    annotations: READ,
    description:
      "Lists `/special-login print detail` mappings that attach specific users directly to serial ports " +
      "(for out-of-band console servers via `/system serial-terminal`).",
    async handler(_a, ctx) {
      ctx.info("Listing /special-login");
      const result = await executeMikrotikCommand("/special-login print detail", ctx);
      return isEmpty(result)
        ? "No special-login entries configured."
        : `SPECIAL LOGINS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_special_login",
    title: "Add Special Login Serial Console Binding",
    annotations: WRITE,
    description:
      "Binds a RouterOS user to a serial port (`/special-login add`) so logging in as that user opens " +
      "`/system serial-terminal` directly on the target port.",
    inputSchema: {
      user: z.string().describe("Existing RouterOS username"),
      port: z.string().describe("Serial port name, e.g. 'serial0' or 'usb1'"),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding special-login: user=${a.user}, port=${a.port}`);
      const cmd = new Cmd("/special-login add")
        .set("user", a.user)
        .set("port", a.port)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add special-login: ${result}`;
      const details = await executeMikrotikCommand("/special-login print detail", ctx);
      return `Special-login added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_special_login",
    title: "Remove Special Login Binding",
    annotations: DESTRUCTIVE,
    description:
      "Removes a special-login entry by username (`/special-login remove [find user=...]`).",
    inputSchema: { user: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing special-login: user=${a.user}`);
      const count = await executeMikrotikCommand(
        `/special-login print count-only where user=${quoted(a.user)}`,
        ctx,
      );
      if (count.trim() === "0") return `Special-login for user '${a.user}' not found.`;
      const result = await executeMikrotikCommand(
        `/special-login remove [find user=${quoted(a.user)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove special-login: ${result}`;
      return `Special-login for user '${a.user}' removed successfully.`;
    },
  }),

  // ── IP Packing — `/ip packing` ───────────────────────────────────────────
  defineTool({
    name: "list_ip_packing",
    title: "List IP Packet Packing Rules",
    annotations: READ,
    description:
      "Lists MikroTik IP packet aggregation/packing settings (`/ip packing print detail`) used on wireless links.",
    async handler(_a, ctx) {
      ctx.info("Listing /ip packing");
      const result = await executeMikrotikCommand("/ip packing print detail", ctx);
      return isEmpty(result) ? "No IP packing rules configured." : `IP PACKING:\n\n${result}`;
    },
  }),
];
