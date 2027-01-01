/** Specialty Interfaces & System Menus — w60g, mesh, ppp-client/server, lcd, serial-terminal, special-login, ip packing. */
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { rowId } from "./_row-operation";
import { isRouterOS6, legacyPrint, specialLoginPrint, printWithRowIds } from "../core/routeros-v6";
import { redactSecrets } from "../utils/redact-secrets";
import { executeMikrotikCommand } from "../core/connector";
import {
  DANGEROUS,
  DESTRUCTIVE,
  READ,
  WRITE,
  WRITE_IDEMPOTENT,
  defineTool,
} from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  Cmd,
  commandUnsupported,
  isEmpty,
  looksLikeError,
  quoted,
  emptyActionResult,
} from "../core/routeros";

const panelInput = {
  request: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("/beep"),
      as_value: z
        .boolean()
        .optional()
        .describe("Return [] when accepted. Verify the sound locally."),
      frequency: z.number().int().min(20).max(20000),
      length_ms: z.number().int().min(1).max(5000),
    }),
    z.strictObject({
      action: z.literal("/blink"),
      duration_seconds: z.number().int().min(1).max(60),
    }),
    z.strictObject({ action: z.literal("/lcd/backlight"), state: z.enum(["on", "off"]) }),
    z.strictObject({ action: z.literal("/lcd/recalibrate") }),
    z.strictObject({
      action: z.literal("/lcd/show"),
      screen: z.enum([
        "main-menu",
        "interfaces",
        "stats",
        "stat-slideshow",
        "informative-slideshow",
        "log",
        "stats-all",
        "wireless-info",
      ]),
    }),
    z.strictObject({
      action: z.literal("/lcd/take-screenshot"),
      file_name: z.string().regex(/^[A-Za-z0-9_-]{1,60}\.bmp$/),
    }),
    z.strictObject({
      action: z.enum(["/lcd/interface/default-wireless", "/lcd/interface/display"]),
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
    }),
  ]),
  confirm_action: z
    .string()
    .optional()
    .describe(
      "Repeat the action path after checking the physical device and displayed information.",
    ),
};

const configFile = z.string().regex(/^[A-Za-z0-9_-]{1,60}\.config$/);
const swosInput = {
  request: z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("save-config"), file: configFile }),
    z.strictObject({
      action: z.literal("password"),
      new_password: z
        .string()
        .regex(/^[!-~]{12,15}$/)
        .describe(
          "Use 12 to 15 printable ASCII characters without spaces. Keep the password out of the reason and confirmation.",
        ),
      recovery_verified: z.literal(true),
    }),
    z.strictObject({
      action: z.literal("load-config"),
      file: configFile,
      recovery_verified: z.literal(true),
    }),
    z.strictObject({ action: z.literal("reset-config"), recovery_verified: z.literal(true) }),
    z.strictObject({ action: z.literal("upgrade"), recovery_verified: z.literal(true) }),
  ]),
  confirm_target: z.string().optional().describe("Repeat the preview target exactly to proceed."),
};

const coordinatorInput = {
  id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
  plc_cco_selection_mode: z.enum(["auto", "always", "never"]).optional(),
  network_key: z
    .string()
    .regex(/^[A-Fa-f0-9]{32}$/)
    .optional()
    .describe("Private PWR-LINE key, 32 hexadecimal characters."),
  network_password: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^\r\n\0]+$/)
    .optional()
    .describe("Network password instead of network_key. Keep it out of the reason."),
  confirm_target: z
    .string()
    .describe(
      "Repeat the stable ID, selection mode if supplied, then network-key or network-password if supplied. Separate with spaces. Never include secret values.",
    ),
};

export const specialtyHardwareTools: ToolModule = [
  defineTool({
    name: "maintain_swos",
    title: "Back up or maintain SwOS from RouterOS",
    annotations: DANGEROUS,
    description:
      "On a supported dual-boot switch, save SwOS configuration to an unused .config file, load one trusted local backup, rotate the SwOS password, reset SwOS configuration or install the primary SwOS upgrade over the Internet. Download backups before reboot. Load and reset replace settings. Verify a separate backup and recovery access before changes. Omit confirm_target to preview.",
    inputSchema: swosInput,
    async handler(input, ctx) {
      const { request, confirm_target } = z.object(swosInput).parse(input);
      if (request.action === "password") {
        const target = `${ctx.device ?? "default"} /system/swos/password`;
        if (confirm_target !== target) return `Preview only. Confirm target: ${target}`;
        const cmd = new Cmd("/system swos password")
          .set("new-password", request.new_password)
          .set("confirm-new-password", request.new_password);
        try {
          const result = await executeMikrotikCommand(cmd.build(), ctx);
          if (!looksLikeError(result))
            return "SwOS password change requested. Verify access before disconnecting.";
        } catch {
          // A transport error may include the password-bearing command.
        }
        return "Error: SwOS password change unconfirmed. Verify access before retrying.";
      }
      const target = `/system/swos/${request.action}${"file" in request ? ` ${request.file}` : ""}`;
      if (confirm_target !== target) return `Preview only. Confirm target: ${target}`;
      const cmd = new Cmd(`/system swos ${request.action}`);
      if ("file" in request) {
        const check = new Cmd("/file print count-only where").set("name", request.file).build();
        const save = request.action === "save-config";
        const count = async () => (await executeMikrotikCommand(check, ctx)).trim();
        if ((await count()) !== (save ? "0" : "1"))
          return "Error: Saving requires an unused filename and loading requires one existing backup.";
        cmd.set("file", request.file);
        const result = await executeMikrotikCommand(cmd.build(), ctx);
        if (looksLikeError(result)) return "Error: SwOS file operation rejected.";
        if (save && (await count()) !== "1")
          return "Error: Backup unverified. Check files before retrying.";
        return save
          ? "SwOS file created. Download it before reboot."
          : "Load requested. Verify SwOS settings.";
      }
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 60000 });
      return looksLikeError(result)
        ? "Error: SwOS maintenance rejected. Verify board support and device mode."
        : "SwOS maintenance requested. Verify the switch before retrying.";
    },
  }),
  defineTool({
    name: "configure_powerline_coordinator",
    title: "Configure the PWR-LINE network and coordinator",
    annotations: DANGEROUS,
    description:
      "Configure coordinator selection or network credentials on one PWR-LINE interface by stable ID. Provide at most one network key or password. A change can interrupt the powerline link. Verify an independent management route first.",
    inputSchema: coordinatorInput,
    async handler(input, ctx) {
      const {
        id,
        plc_cco_selection_mode: mode,
        network_key,
        network_password,
        confirm_target,
      } = z.object(coordinatorInput).parse(input);
      if ((!mode && !network_key && !network_password) || (network_key && network_password))
        return "Error: Set a mode or network credential. Choose only one credential form.";
      const target = [
        id,
        mode,
        network_key && "network-key",
        network_password && "network-password",
      ]
        .filter(Boolean)
        .join(" ");
      if (confirm_target !== target)
        return "Error: Confirm the interface, mode and credential type.";
      const check = new Cmd("/interface pwr-line print count-only where").set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Expected one PWR-LINE interface.";
      const cmd = new Cmd("/interface pwr-line configure")
        .raw(id)
        .opt("plc-cco-selection-mode", mode)
        .opt("network-key", network_key)
        .opt("network-password", network_password);
      try {
        const result = await executeMikrotikCommand(cmd.build(), ctx);
        if (looksLikeError(result)) return "Error: PWR-LINE configuration rejected.";
        return "PWR-LINE configuration requested. Verify link status.";
      } catch {
        return "Error: PWR-LINE change unconfirmed. Verify the link before retrying.";
      }
    },
  }),
  defineTool({
    name: "upgrade_powerline_firmware",
    title: "Upgrade firmware on one PWR-LINE adapter",
    annotations: DANGEROUS,
    description:
      "Flash a verified vendor .nvm image and optional .pib file already staged on the router. Verify the exact adapter model, firmware integrity, independent management access and continuous power. An incompatible image or interrupted upgrade can disable the adapter. Omit confirm_target to check the interface, files and command syntax. Never retry automatically.",
    inputSchema: {
      id: coordinatorInput.id,
      firmware_file: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,126}\.[nN][vV][mM]$/),
      pib_file: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,126}\.[pP][iI][bB]$/)
        .optional(),
      firmware_verified: z
        .boolean()
        .optional()
        .describe("Confirm image integrity and compatibility with the physical adapter."),
      confirm_target: z
        .string()
        .optional()
        .describe("Repeat the preview target exactly to flash the adapter."),
    },
    async handler(a, ctx) {
      const id = coordinatorInput.id.parse(a.id);
      const target = [id, a.firmware_file, a.pib_file].filter(Boolean).join(" ");
      if (a.confirm_target !== undefined && (!a.firmware_verified || a.confirm_target !== target))
        return "Error: Verify the firmware and confirm the exact adapter and files.";
      const check = new Cmd("/interface pwr-line print count-only where").set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Expected one PWR-LINE interface.";
      for (const file of [a.firmware_file, a.pib_file]) {
        if (!file) continue;
        const staged = new Cmd("/file print count-only where")
          .set("name", file)
          .raw("and type!=directory and type!=disk and size>0");
        if ((await executeMikrotikCommand(staged.build(), ctx)).trim() !== "1")
          return "Error: Expected a nonempty staged firmware or PIB file.";
      }
      const cmd = new Cmd("/interface pwr-line upgrade-firmware")
        .set("firmware-file", a.firmware_file)
        .opt("pib-file", a.pib_file)
        .raw(id)
        .build();
      const syntax = new Cmd(`:put [:typeof [:parse ${quoted(cmd)}]]`);
      if ((await executeMikrotikCommand(syntax.build(), ctx)).trim() !== "code")
        return "Error: Could not verify upgrade command support on this router.";
      if (!a.confirm_target)
        return `Preview only. Verify firmware compatibility and confirm ${target}.`;
      try {
        const raw = await executeMikrotikCommand(cmd, ctx, { maxMs: 120000 });
        if (looksLikeError(raw) || /failed|interrupted|rejected/i.test(raw))
          return "Error: PWR-LINE upgrade rejected. Check adapter status.";
        return "Upgrade requested. Verify the adapter firmware version and link before further changes.";
      } catch {
        return "Error: Upgrade unconfirmed. Check adapter status before retrying.";
      }
    },
  }),
  defineTool({
    name: "control_routerboard_panel",
    title: "Identify a RouterBOARD or control its LCD",
    annotations: DANGEROUS,
    description:
      "Blink a device LED for up to a minute, beep for up to five seconds, switch the LCD screen or backlight, select an LCD interface by ID, start touchscreen calibration or save a new LCD screenshot. Verify local access and privacy. Omit confirm_action for a preview.",
    inputSchema: panelInput,
    async handler(input, ctx) {
      const { request: r, confirm_action } = z.object(panelInput).parse(input);
      const cmd = new Cmd(`/${r.action.slice(1).replaceAll("/", " ")}`);
      const structured = r.action === "/beep" && r.as_value;
      switch (r.action) {
        case "/beep":
          cmd.set("frequency", r.frequency).set("length", `${r.length_ms}ms`);
          break;
        case "/blink":
          cmd.set("duration", `${r.duration_seconds}s`);
          break;
        case "/lcd/backlight":
          cmd.set("state", r.state);
          break;
        case "/lcd/show":
          cmd.set("screen", r.screen);
          break;
        case "/lcd/take-screenshot":
          cmd.set("file-name", r.file_name);
          break;
        case "/lcd/interface/default-wireless":
        case "/lcd/interface/display":
          cmd.raw(r.id);
          break;
      }
      if (structured) cmd.raw("as-value");
      if (confirm_action === undefined) return `Preview only. ${cmd.build()}`;
      if (confirm_action !== r.action) return "Error: Confirm the requested panel operation.";
      if ("id" in r) {
        const check = new Cmd("/lcd interface print count-only where").set(".id", r.id);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Verify the selected LCD interface.";
      }
      if ("file_name" in r) {
        const check = new Cmd("/file print count-only where").set("name", r.file_name);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
          return "Error: Cannot verify an unused screenshot filename.";
      }
      const result = await executeMikrotikCommand(
        structured ? cmd.jsonResult(true) : cmd.build(),
        ctx,
        { maxMs: 10000 },
      );
      if (looksLikeError(result)) return "Error: Panel action rejected. Verify hardware support.";
      return structured
        ? emptyActionResult(result)
        : "Panel action accepted. Check the physical device or file list.";
    },
  }),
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
      "List HWMP+ mesh interfaces and ports with stable row IDs, plus the forwarding database.",
    async handler(_a, ctx) {
      ctx.info("Listing /interface mesh");
      const mesh = await executeMikrotikCommand(
        await printWithRowIds("/interface mesh print detail show-ids", ctx),
        ctx,
      );
      const ports = await executeMikrotikCommand(
        await printWithRowIds("/interface mesh port print detail show-ids", ctx),
        ctx,
      );
      const fdb = await executeMikrotikCommand("/interface mesh fdb print", ctx);
      if ([mesh, ports, fdb].some((value) => looksLikeError(value)))
        return "Error: Could not read all HWMP+ mesh tables. Check the installed packages and permissions.";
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
      "List serial PPP clients and servers with stable IDs, interface state, ports, channels and public settings. Use a client ID with inspect_lte_modem and interface_type=ppp-client for signal or firmware queries.",
    async handler(_a, ctx) {
      ctx.info("Listing /interface ppp-client and /interface ppp-server");
      const legacy = await isRouterOS6(ctx);
      const read = async (menu: string, fields: string) => {
        const cmd = new Cmd(`${menu} print detail show-ids`);
        const query = legacy
          ? legacyPrint(cmd.build(), `.id,${fields}`)
          : cmd.set("proplist", fields).build();
        const result = await executeMikrotikCommand(query, ctx);
        return isEmpty(result) ? "(none)" : redactSecrets(result);
      };
      const common =
        "name,disabled,running,port,profile,data-channel,max-mru,max-mtu,mrru,null-modem";
      const clients = await read(
        "/interface ppp-client",
        `${common},info-channel,network-mode,apn,remote-address,add-default-route,default-route-distance,use-peer-dns,allow,dial-on-demand,keepalive-timeout`,
      );
      const servers = await read("/interface ppp-server", `${common},authentication,ring-count`);
      return `PPP CLIENTS:\n\n${clients}\n\nPPP SERVERS:\n\n${servers}`;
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
      const result = await executeMikrotikCommand(await specialLoginPrint(ctx), ctx);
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
      "`/system serial-terminal` directly on the target port. Copy an existing binding by stable ID from list_special_logins. Supply the destination user and port explicitly.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      channel: z
        .int()
        .min(0)
        .max(4294967295)
        .optional()
        .describe("Zero-based channel available on this port."),
      user: z.string().min(1).describe("Existing RouterOS username"),
      port: z.string().min(1).describe("Serial port name, e.g. 'serial0' or 'usb1'"),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding special-login: user=${a.user}, port=${a.port}`);
      const cmd = new Cmd("/special-login add")
        .set("user", a.user)
        .opt("channel", a.channel)
        .set("port", a.port)
        .bool("disabled", a.disabled);
      return addVerifiedRow("/special-login", cmd, ctx, a, async (id) => {
        const match = new Cmd("/special-login print count-only where")
          .set(".id", id)
          .raw("and")
          .set("user", a.user)
          .raw("and")
          .set("port", a.port);
        if (a.channel !== undefined) match.raw("and").set("channel", a.channel);
        if (a.disabled !== undefined) match.raw("and").bool("disabled", a.disabled);
        if ((await executeMikrotikCommand(match.build(), ctx).catch(() => "")).trim() !== "1")
          return `Error: Special-login ${id} does not match the requested binding or could not be verified. Inspect list_special_logins before retrying.`;
      });
    },
  }),

  defineTool({
    name: "remove_special_login",
    title: "Remove Special Login Binding",
    annotations: DESTRUCTIVE,
    description:
      "Remove one serial binding for a user. Supply its stable id from list_special_logins when the user has several bindings. Checks the user before removal and verifies the row is gone.",
    inputSchema: { user: z.string().min(1), id: rowId.optional() },
    async handler(a, ctx) {
      ctx.info(`Removing special-login: user=${a.user}`);
      const find = new Cmd("/special-login find where").set("user", a.user);
      if (a.id) find.raw("and").set(".id", a.id);
      const id = (await executeMikrotikCommand(`:put [${find.build()}]`, ctx)).trim();
      if (!id) return `Special-login for user '${a.user}' not found.`;
      if (!rowId.safeParse(id).success || (a.id && a.id.toUpperCase() !== id.toUpperCase()))
        return "Error: Expected one matching binding. Refresh list_special_logins and specify its id.";
      const result = await executeMikrotikCommand(
        new Cmd("/special-login remove").set("numbers", id).build(),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove special-login: ${result}`;
      const check = new Cmd("/special-login print count-only where").set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "0")
        return "Error: Removal unconfirmed. Inspect list_special_logins before retrying.";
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
