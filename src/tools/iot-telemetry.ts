/** IoT, LoRa, GPS & UPS — `/iot`, `/lora`, `/system gps`, `/system ups`. */
import { addSelectors, addVerifiedRow } from "./_create-rule";
import {
  upsMenu,
  upsRuntime,
  upsOffline,
  upsCommentError,
  upsPortError,
  verifyIotRow,
} from "./_iot-settings";
import { inspectArguments } from "./_checked-write";
import { gpsMonitorFields, settingsQueryFields } from "../core/routeros-menus";
import {
  DANGEROUS,
  DESTRUCTIVE,
  READ,
  WRITE,
  WRITE_IDEMPOTENT,
  defineTool,
} from "../core/registry";
import {
  isRouterOS6,
  routerOSVersion,
  isRouterOS7172,
  missingIoT7172,
  isRouterOS725OrLater,
} from "../core/routeros-v6";
import { redactSecrets } from "../utils/redact-secrets";
import { parseKeyValues } from "../core/routeros-parse";
import { z } from "zod";
import { mqttKeepAlive, mqttQos, mqttScriptLimit, portNumber } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import { Cmd, commandUnsupported, isEmpty, looksLikeError, quoted } from "../core/routeros";

const modbusSample = z.object({
  values: z.array(z.int().min(0).max(65535)).min(1).max(8),
  address: z.int().optional(),
  function: z.literal(3).optional(),
  status: z.literal("ok").optional(),
  time: z.string().optional(),
  data: z
    .string()
    .regex(/^(?:[0-9a-fA-F]{2}){4,19}$/)
    .optional(),
});

function readModbusReply(raw: string, count: number, unit: number, structured: boolean) {
  const invalid = "Error: No valid holding registers returned.";
  if (!raw.trim() || raw.length > 2048 || looksLikeError(raw)) return invalid;
  // Native output pads each value to the width of the longest field and wraps lists.
  const text = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
  let sample: unknown;
  if (structured) {
    try {
      sample = JSON.parse(raw);
    } catch {
      return invalid;
    }
  } else {
    const joined = text.replace(/\n(?=\d+$)/gm, ",");
    const fields = parseKeyValues(joined);
    if (
      Object.keys(fields).length !== joined.split("\n").length ||
      !fields.values ||
      !/^\d{1,5}(?:,[ \t]*\d{1,5})*$/.test(fields.values)
    )
      return invalid;
    sample = {
      ...fields,
      values: fields.values.split(",").map(Number),
      address: fields.address === undefined ? undefined : Number(fields.address),
      function: fields.function === undefined ? undefined : Number(fields.function),
    };
  }
  const parsed = modbusSample.safeParse(sample);
  if (
    !parsed.success ||
    parsed.data.values.length !== count ||
    (parsed.data.address !== undefined && parsed.data.address !== unit)
  )
    return invalid;
  return structured ? JSON.stringify(parsed.data) : text;
}

const defaultSections = ["bluetooth", "gpio_digital", "gpio_analog", "modbus"] as const;
const iotSection = z.enum([...defaultSections, "mqtt"]);

const gpsChannel = z.number().int().min(0).max(4294967295);
const gpsCommand = z.enum([
  "AT^WPDST=1",
  "AT^WPDGP",
  "AT+QGPS=1",
  "AT+QGPSEND",
  'AT+QGPSCFG="priority",0',
  'AT+QGPSCFG="priority",1',
  'AT+QGPSCFG="gnssconfig",1',
  'AT+QGPSCFG="gnssconfig",2',
  'AT+QGPSCFG="gnssconfig",3',
  'AT+QGPSCFG="gnssconfig",4',
  'AT+QGPSCFG="gnssconfig",5',
]);

export const gpsInit = z
  .union([gpsCommand, z.literal("AT^WPDST=1,AT^WPDGP"), z.literal(""), z.array(gpsCommand)])
  .optional()
  .describe(
    "A documented GPS command or an ordered list. Keep a comma inside a BG77 command. Empty list or empty string clears the list. BG77 gnssconfig takes effect after a modem reboot.",
  );
export function gpsCommands(init: z.infer<typeof gpsInit>) {
  return typeof init === "string" ? init.split(/,(?=AT)/).filter(Boolean) : init;
}

// Project on the device. Plain print can wrap saved modem commands onto unlabelled lines.
const gpsSettings = new Cmd(":local gps [/system gps print as-value];")
  .raw(
    `:foreach k in={${settingsQueryFields["/system/gps"].split(",").map(quoted).join(";")}} do={`,
  )
  .raw(
    ':local v ($gps->$k); :if ([:typeof $v]="bool") do={ :if ($v) do={ :set v "yes" } else={ :set v "no" } };',
  )
  .raw(':if ([:typeof $v]!="nil" && [:typeof $v]!="nothing") do={ :put ($k . ": " . $v) } }')
  .build();

export const iotTelemetryTools: ToolModule = [
  // ── IoT (MQTT, Bluetooth, GPIO, Modbus) — `/iot` ─────────────────────────
  defineTool({
    name: "list_iot_mqtt_brokers",
    title: "List IoT MQTT Brokers",
    annotations: READ,
    description:
      "Lists configured MQTT brokers (`/iot mqtt brokers print detail`). Requires the `iot` extra package.",
    async handler(_a, ctx) {
      ctx.info("Listing /iot mqtt brokers");
      const result = await executeMikrotikCommand(
        (await isRouterOS725OrLater(ctx))
          ? "/iot mqtt brokers print detail show-ids"
          : "/iot mqtt brokers print detail",
        ctx,
      );
      return isEmpty(result)
        ? "No MQTT brokers configured."
        : `IOT MQTT BROKERS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "add_iot_mqtt_broker",
    title: "Add IoT MQTT Broker",
    annotations: WRITE,
    description:
      "Adds an MQTT broker connection (`/iot mqtt brokers add`) for IoT telemetry publishing.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Stable source .id. Supply a new name, address, client_id and auto_connect=false. Copies inherit port and TLS. Omitted username, password and will topic/message are cleared. Review broker certificate and settings before connecting.",
      ),
      certificate: z.string().trim().min(1).optional(),
      will_topic: z.string().trim().min(1).optional(),
      will_retain: z.boolean().optional(),
      will_message: z.string().optional(),
      will_qos: mqttQos.optional(),
      keep_alive: mqttKeepAlive.optional(),
      parallel_scripts_limit: mqttScriptLimit
        .optional()
        .describe("Concurrent on-message script limit, 3 to 1000 or off"),

      name: z.string(),
      address: z.string().describe("Broker hostname or IP"),
      port: portNumber().optional().describe("Default 1883 for new brokers."),
      username: z.string().optional(),
      password: z.string().optional(),
      ssl: z.boolean().optional().describe("Default false for new brokers."),
      auto_connect: z.boolean().default(true),
      client_id: z.string().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      const version = await routerOSVersion(ctx.device);
      const noWill = isRouterOS7172(version);
      if (a.comment !== undefined && (noWill || (await isRouterOS725OrLater(ctx))))
        return "Error: MQTT brokers do not accept comment on this version.";
      if (
        noWill &&
        [a.will_topic, a.will_message, a.will_retain, a.will_qos].some((v) => v !== undefined)
      )
        return "Error: RouterOS 7.17.2 lacks MQTT last-will settings.";
      ctx.info(`Adding MQTT broker: name=${a.name}, address=${a.address}`);
      const builder = new Cmd("/iot mqtt brokers add")
        .set("name", a.name)
        .set("address", a.address)
        .opt("port", a.port ?? (a.copy_from ? undefined : 1883))
        .opt("username", a.username)
        .opt("password", a.password)
        .bool("ssl", a.ssl ?? (a.copy_from ? undefined : false))
        .bool("auto-connect", version?.major === 6 ? undefined : a.auto_connect)
        .opt("client-id", a.client_id)
        .opt("certificate", a.certificate)
        .opt("will-topic", a.will_topic)
        .bool("will-retain", a.will_retain)
        .opt("will-message", a.will_message)
        .opt("will-qos", a.will_qos)
        .opt("keep-alive", a.keep_alive)
        .opt("parallel-scripts-limit", a.parallel_scripts_limit)
        .opt("comment", a.comment);
      let result: string;
      try {
        if (a.copy_from) {
          if (
            a.auto_connect !== false ||
            !a.client_id?.trim() ||
            !a.name.trim() ||
            !a.address.trim()
          )
            return "Error: Supply a new name, address, client_id and auto_connect=false.";
          if (version?.major === 6) return "Error: MQTT copies require RouterOS 7.";
          if (noWill) {
            const args = await inspectArguments("/iot/mqtt/brokers/add", ctx, true);
            if (
              !args?.has("copy-from") ||
              !args.has("password") ||
              !args.has("username") ||
              missingIoT7172["/iot/mqtt/brokers"].some((k) => args.has(k))
            )
              return "Error: Cannot verify 7.17.2 MQTT copy arguments.";
          }
          if (!a.will_topic && a.will_message)
            return "Error: Supply a will topic for the replacement message.";
          const path = "/iot mqtt brokers";
          const check = new Cmd(`${path} print count-only where`).set("client-id", a.client_id);
          if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
            return "Error: MQTT client ID in use or unavailable.";
          if (!a.username) builder.set("username", "");
          if (!a.password) builder.set("password", "");
          if (!noWill && !a.will_topic) builder.set("will-topic", "");
          if (!noWill && !a.will_message) builder.set("will-message", "");
          const findCreated = new Cmd(`${path} find where`).set("name", a.name);
          return await addVerifiedRow(
            path,
            builder,
            ctx,
            { copy_from: a.copy_from, findCreated },
            async (id) => {
              const verify = check
                .raw("and")
                .set(".id", id)
                .raw("and auto-connect=no and")
                .set("address", a.address);
              if ((await executeMikrotikCommand(verify.build(), ctx)).trim() !== "1")
                return "Error: MQTT settings unconfirmed. Verify state before retrying.";
            },
          );
        }
        if (a.password !== undefined || a.will_message !== undefined)
          return await addVerifiedRow("/iot mqtt brokers", builder, ctx, {});
        result = await executeMikrotikCommand(builder.build(), ctx);
      } catch (error) {
        if (!a.copy_from && a.password === undefined && a.will_message === undefined) throw error;
        return "Error: MQTT broker creation unconfirmed. Verify state before retrying.";
      }
      if (looksLikeError(result)) return `Failed to add MQTT broker: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `/iot mqtt brokers print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `MQTT broker added successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "publish_iot_mqtt",
    title: "Publish IoT MQTT Message",
    annotations: WRITE,
    description:
      "Publishes a payload to an MQTT topic via a configured broker (`/iot mqtt publish`).",
    inputSchema: {
      broker: z.string().describe("Configured broker name"),
      topic: z.string().describe("MQTT topic path"),
      message: z.string().describe("Payload string"),
      qos: z.enum(["0", "1", "2"]).default("0"),
      retain: z.boolean().default(false),
      disconnect_after: z.boolean().optional().describe("Disconnect this broker after publishing"),
      force: z.boolean().optional().describe("Connect first if the broker is disconnected"),
    },
    async handler(a, ctx) {
      ctx.info(`Publishing MQTT message: broker=${a.broker}, topic=${a.topic}`);
      const cmd = new Cmd("/iot mqtt publish")
        .set("broker", a.broker)
        .set("topic", a.topic)
        .set("message", a.message)
        .set("qos", a.qos)
        .bool("retain", a.retain)
        .bool("disconnect-after", a.disconnect_after)
        .bool("force", a.force)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to publish MQTT message: ${result}`;
      return `Published message to '${a.topic}' via broker '${a.broker}'.`;
    },
  }),

  defineTool({
    name: "get_iot_status",
    title: "Read IoT subsystem status or MQTT settings",
    annotations: READ,
    description:
      "Read Bluetooth, digital and analog GPIO and Modbus by default. Select one section for an independent read. Use mqtt for /iot mqtt print, which may have no fields. Use list_iot_mqtt_brokers to list brokers.",
    inputSchema: {
      section: iotSection.optional(),
    },
    async handler(a, ctx) {
      const sections = {
        bluetooth: "/iot bluetooth print detail",
        gpio_digital: "/iot gpio digital print proplist=name,direction,input,output",
        gpio_analog: "/iot gpio analog print proplist=name,offset,value",
        modbus: "/iot modbus print",
        mqtt: "/iot mqtt print",
      };
      const selected = a.section ? [iotSection.parse(a.section)] : defaultSections;
      const output: string[] = [];
      for (const section of selected) {
        const result = await executeMikrotikCommand(new Cmd(sections[section]).build(), ctx);
        const label = section.replaceAll("_", " ").toUpperCase();
        if (commandUnsupported(result) || looksLikeError(result)) {
          if (a.section)
            return `Error: ${label} unavailable. Check the IoT package, device and permissions.`;
          output.push(`IOT ${label}: (unavailable)`);
          continue;
        }
        if (section === "mqtt" && isEmpty(result))
          return "No fields returned by /iot mqtt print. Use list_iot_mqtt_brokers for broker settings.";
        output.push(`IOT ${label}:\n\n${isEmpty(result) ? "(none)" : redactSecrets(result)}`);
      }
      return output.join("\n\n");
    },
  }),

  // ── LoRaWAN — `/lora` ────────────────────────────────────────────────────
  defineTool({
    name: "list_lora",
    title: "List LoRaWAN Gateways, Servers & Traffic",
    annotations: READ,
    description:
      "Inspects LoRaWAN gateway interfaces (`/iot lora print detail`), network servers (`/iot lora servers print`), " +
      "and recent LoRa packets (`/iot lora traffic print`). Requires the IoT package. Falls back to the legacy /lora menu on unsupported commands.",
    inputSchema: {
      include_traffic: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing /iot lora gateways and servers");
      let menu = "/iot lora";
      let gateways = await executeMikrotikCommand(`${menu} print detail`, ctx);
      if (commandUnsupported(gateways)) {
        menu = "/lora";
        gateways = await executeMikrotikCommand(`${menu} print detail`, ctx);
      }
      if (commandUnsupported(gateways)) return gateways;
      const ids = menu === "/iot lora" && !(await isRouterOS6(ctx)) ? " show-ids" : "";
      const servers = await executeMikrotikCommand(`${menu} servers print detail${ids}`, ctx);
      const parts = [
        `LORA GATEWAYS:\n\n${isEmpty(gateways) ? "(none)" : gateways}`,
        `LORA SERVERS:\n\n${isEmpty(servers) ? "(none)" : servers}`,
      ];
      if (a.include_traffic) {
        const traffic = await executeMikrotikCommand(`${menu} traffic print`, ctx);
        parts.push(`LORA TRAFFIC:\n\n${isEmpty(traffic) ? "(none)" : traffic}`);
      }
      return redactSecrets(parts.join("\n\n"));
    },
  }),

  // ── GPS — `/system gps` ──────────────────────────────────────────────────
  defineTool({
    name: "get_system_gps",
    title: "Get System GPS Settings & Live Coordinates",
    annotations: READ,
    description:
      "Reads GPS configuration (`/system gps print`) and live fix (`/system gps monitor once`) — " +
      "latitude, longitude, altitude, speed, satellites, and validity. Saved modem initialization commands are omitted.",
    inputSchema: {
      view: z
        .enum(["settings", "monitor"])
        .optional()
        .describe(
          "Select only settings or a single live sample. Omit for both. Monitor options imply monitor only.",
        ),
      proplist: z
        .array(z.enum(gpsMonitorFields))
        .min(1)
        .max(gpsMonitorFields.length)
        .optional()
        .describe(
          "Only these live fields. Use valid and satellites to omit location. Missing measurements are omitted.",
        ),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return the one-shot monitor sample as JSON on RouterOS with :serialize support.",
        ),
    },
    async handler(a, ctx) {
      if (a.view === "settings" && (a.proplist || a.as_value))
        return "Error: Monitor options require a live sample.";
      const monitor = a.view === "monitor" || !!a.proplist || a.as_value;
      const settings = monitor ? "" : await executeMikrotikCommand(gpsSettings, ctx);
      if (a.view === "settings") return settings;
      const sample = new Cmd("/system gps monitor once")
        .raw(a.as_value ? "as-value" : undefined)
        .opt("proplist", a.proplist && [...new Set(a.proplist)].join(","))
        .build();
      if (a.as_value) {
        const raw = await executeMikrotikCommand(
          new Cmd(
            `:put [:serialize to=json options=json.no-string-conversion value=[${sample}]]`,
          ).build(),
          ctx,
        );
        try {
          const values: unknown = JSON.parse(raw);
          if (Array.isArray(values) && !values.length) return "{}";
          const row = z.record(z.string(), z.unknown()).parse(values);
          const fields: readonly string[] = a.proplist ?? gpsMonitorFields;
          return JSON.stringify(
            Object.fromEntries(fields.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]])),
          );
        } catch {
          return "Error: Cannot read GPS monitor JSON. Check GPS package and RouterOS serialization support.";
        }
      }
      const fix = await executeMikrotikCommand(sample, ctx);
      if (monitor) return isEmpty(fix) ? "(no measurements)" : fix;
      return `GPS SETTINGS:\n\n${isEmpty(settings) ? "(none)" : settings}\n\nGPS FIX:\n\n${isEmpty(fix) ? "(no fix)" : fix}`;
    },
  }),

  defineTool({
    name: "update_system_gps",
    title: "Update System GPS Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configure /system gps set, including GPS antenna selection on supported boards and ordered Huawei or BG77 startup commands. These run on GPS initialization. BG77 GNSS priority may interrupt cellular connectivity. Check the modem model before applying.",
    inputSchema: {
      init_channel: gpsChannel
        .optional()
        .describe(
          "GPS command channel. 4294967295 clears the explicit selection on RouterOS 7.26rc4.",
        ),
      init_string: gpsInit,
      gps_antenna_select: z
        .enum(["internal", "external"])
        .optional()
        .describe("Requires a board with switchable GPS antennas (rb-gps)."),

      enabled: z.boolean().optional(),
      port: z.string().optional(),
      channel: gpsChannel.optional(),
      coordinate_format: z.enum(["dd", "dms", "ddmm"]).optional(),
      set_system_time: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Updating /system gps");
      if (a.gps_antenna_select) {
        const supported = await inspectArguments("/system/gps/set", ctx, true).catch(
          () => undefined,
        );
        if (!supported?.has("gps-antenna-select"))
          return "Error: Cannot confirm switchable GPS antenna support. No settings changed.";
      }
      const cmd = new Cmd("/system gps set")
        .bool("enabled", a.enabled)
        .opt("port", a.port)
        .opt("channel", a.channel)
        .opt("init-channel", a.init_channel)
        .opt("coordinate-format", a.coordinate_format)
        .bool("set-system-time", a.set_system_time)
        .opt("gps-antenna-select", a.gps_antenna_select);
      const commands = gpsCommands(a.init_string);
      // RouterOS parses this string a second time as a list, including commas inside AT arguments.
      if (commands) cmd.set("init-string", commands.map(quoted).join(","));
      const write = cmd.build();
      if (write === "/system gps set") return "No updates specified.";
      const result = await executeMikrotikCommand(write, ctx);
      if (looksLikeError(result))
        return commands
          ? "Error: Failed to update GPS settings."
          : `Failed to update GPS settings: ${result}`;
      if (commands) {
        const check = new Cmd(":local seq [/system gps get init-string];")
          .raw(
            `:put (([:typeof $seq]="array") && ([:len $seq]=${commands.length}) && ([:tostr $seq]=${quoted(commands.join(";"))}))`,
          )
          .build();
        if ((await executeMikrotikCommand(check, ctx).catch(() => "")).trim() !== "true")
          return "Error: GPS settings may have changed. Cannot verify the saved initialization sequence.";
      }
      if (
        a.gps_antenna_select &&
        (
          await executeMikrotikCommand("/system gps get gps-antenna-select", ctx).catch(() => "")
        ).trim() !== a.gps_antenna_select
      )
        return "Error: GPS settings may have changed. Cannot verify the selected antenna.";
      const details = await executeMikrotikCommand(gpsSettings, ctx);
      return `GPS settings updated successfully:\n\n${details}`;
    },
  }),

  // ── UPS — `/system ups` ──────────────────────────────────────────────────
  defineTool({
    name: "list_system_ups",
    title: "List & Monitor System UPS Units",
    annotations: READ,
    description:
      "Lists APC/USB/serial UPS units (`/system ups print detail`) and optionally runs `/system ups monitor once`.",
    inputSchema: {
      monitor_name: z
        .string()
        .optional()
        .describe("Optional UPS name to monitor live battery/load metrics"),
    },
    async handler(a, ctx) {
      ctx.info("Listing /system ups");
      const list = await executeMikrotikCommand("/system ups print detail", ctx);
      if (!a.monitor_name) {
        return isEmpty(list) ? "No UPS units configured." : `SYSTEM UPS:\n\n${list}`;
      }
      const mon = await executeMikrotikCommand(
        `/system ups monitor [find name=${quoted(a.monitor_name)}] once`,
        ctx,
      );
      return `SYSTEM UPS:\n\n${isEmpty(list) ? "(none)" : list}\n\nUPS MONITOR (${a.monitor_name}):\n\n${mon}`;
    },
  }),

  defineTool({
    name: "add_system_ups",
    title: "Add System UPS Monitor",
    annotations: WRITE,
    description:
      "Registers a connected UPS unit (`/system ups add`) for battery monitoring and graceful hibernation.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      comment: z.string().optional(),
      check_capabilities: z.boolean().optional(),
      alarm_setting: z.enum(["immediate", "delayed", "low-battery", "none"]).optional(),

      name: z.string().trim().min(1),
      port: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe(
          "Serial/USB port, e.g. 'usbhid1' or 'serial0'. Omit only when staging disabled or copying an existing monitor.",
        ),
      min_runtime: upsRuntime.optional(),
      offline_time: upsOffline.optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.comment !== undefined) {
        const issue = await upsCommentError(ctx);
        if (issue) return issue;
      }
      const error = await upsPortError(ctx, a.port);
      if (error) return error;
      if (!a.port && !a.copy_from && a.disabled !== true)
        return "Error: Supply a UPS port or stage the monitor with disabled=true.";
      const settings = {
        name: a.name,
        port: a.port,
        "check-capabilities": a.check_capabilities,
        "alarm-setting": a.alarm_setting,
        "min-runtime": a.min_runtime,
        "offline-time": a.offline_time,
        comment: a.comment,
        disabled: a.disabled,
      };
      const cmd = new Cmd("/system ups add");
      for (const [key, value] of Object.entries(settings)) {
        if (typeof value === "boolean") cmd.bool(key, value);
        else cmd.opt(key, value);
      }
      return addVerifiedRow("/system ups", cmd, ctx, a, (id) =>
        verifyIotRow(ctx, upsMenu, id, settings),
      );
    },
  }),

  defineTool({
    name: "remove_system_ups",
    title: "Remove System UPS",
    annotations: DESTRUCTIVE,
    description: "Removes a UPS entry (`/system ups remove [find name=...]`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing UPS: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/system ups print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `UPS '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/system ups remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove UPS: ${result}`;
      return `UPS '${a.name}' removed successfully.`;
    },
  }),
  defineTool({
    name: "manage_iot_mqtt_session",

    title: "Manage one configured MQTT broker session",
    annotations: DANGEROUS,
    description:
      "Connect or disconnect one configured broker, or subscribe or unsubscribe a single exact topic. With force=true, subscribe connects a disconnected broker first. Review any existing broker event scripts first. No wildcards, publish or payload inspection.",
    inputSchema: {
      broker: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
      action: z.enum(["connect", "disconnect", "subscribe", "unsubscribe"]),
      topic: z
        .string()
        .min(1)
        .max(200)
        .regex(/^[A-Za-z0-9_./-]+$/)
        .optional(),
      qos: mqttQos.optional(),
      force: z.boolean().optional().describe("Subscribe only. Connect first if disconnected."),
      confirm_target: z
        .string()
        .describe("Repeat action, broker and applicable topic separated by spaces."),
    },
    async handler(a, ctx) {
      const action = z.enum(["connect", "disconnect", "subscribe", "unsubscribe"]).parse(a.action);
      const subscription = action === "subscribe" || action === "unsubscribe";
      if (
        subscription !== (a.topic !== undefined) ||
        (action !== "subscribe" && (a.qos !== undefined || a.force !== undefined))
      )
        return "Error: Only subscription actions require a topic. QoS and force apply only to subscribe.";
      if (a.confirm_target !== [action, a.broker, a.topic].filter(Boolean).join(" "))
        return "Error: Confirm action and broker.";
      const count = new Cmd("/iot mqtt brokers print count-only where").set("name", a.broker);
      if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== "1")
        return "Error: Expected one configured broker.";
      const cmd = new Cmd(`/iot mqtt ${action}`)
        .set("broker", a.broker)
        .opt("topic", a.topic)
        .opt("qos", a.qos)
        .bool("force", a.force);
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 15000 });
      if (looksLikeError(result)) return "Error: MQTT operation rejected.";
      return "Request accepted. Verify connection or subscription status.";
    },
  }),
  defineTool({
    name: "manage_bluetooth_peripheral",

    title: "Manage a configured Bluetooth peripheral",
    annotations: DANGEROUS,
    description:
      "Use only an authorized, preconfigured peripheral by exact name. Connect, disconnect, read one characteristic, subscribe or unsubscribe to notifications or indications, or write up to 20 bytes to a reviewed characteristic. Supply exactly one of data_hex, data_str or data_bytes for writes. Check the device specification first. No discovery, pairing or automated retries. Reads return a bounded value to the client only. Write without response cannot verify delivery.",
    inputSchema: {
      peripheral: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
      action: z.enum([
        "connect",
        "disconnect",
        "read",
        "write",
        "write-no-resp",
        "subscribe",
        "unsubscribe",
      ]),
      uuid: z
        .string()
        .regex(
          /^(?:[A-Fa-f0-9]{4}|[A-Fa-f0-9]{8}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{12})$/,
        )
        .optional(),
      type: z.enum(["indication", "notification"]).optional(),
      data_hex: z
        .string()
        .regex(/^(?:[a-fA-F0-9]{2}){1,20}$/)
        .optional(),
      data_str: z
        .string()
        .min(1)
        .max(20)
        .refine(
          (value) => Buffer.byteLength(value) <= 20 && Buffer.from(value).toString() === value,
          "Use up to 20 bytes of valid UTF-8.",
        )
        .optional()
        .describe("Text encoded as UTF-8, up to 20 bytes."),
      data_bytes: z
        .array(z.number().int().min(0).max(255))
        .min(1)
        .max(20)
        .optional()
        .describe("One to twenty unsigned bytes, in transmission order."),
      confirm_write: z.boolean().optional(),
      confirm_target: z
        .string()
        .describe("Repeat action, peripheral and applicable UUID separated by spaces."),
    },
    async handler(a, ctx) {
      const action = z
        .enum([
          "connect",
          "disconnect",
          "read",
          "write",
          "write-no-resp",
          "subscribe",
          "unsubscribe",
        ])
        .parse(a.action);
      const write = action === "write" || action === "write-no-resp";
      if (
        !action.endsWith("connect") !== (a.uuid !== undefined) ||
        action.endsWith("subscribe") !== (a.type !== undefined) ||
        [a.data_hex, a.data_str, a.data_bytes].filter((v) => v !== undefined).length !==
          (write ? 1 : 0)
      )
        return "Error: Check the fields required by this operation.";
      if (
        a.confirm_target !== [action, a.peripheral, a.uuid].filter(Boolean).join(" ") ||
        (write && !a.confirm_write)
      )
        return "Error: Confirm target and any write.";
      const count = new Cmd("/iot bluetooth peripheral-devices print count-only where").set(
        "name",
        a.peripheral,
      );
      if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== "1")
        return "Error: Expected one configured peripheral.";
      const cmd = new Cmd(`/iot bluetooth connections ${action}`)
        .set("pdev", a.peripheral)
        .opt("uuid", a.uuid)
        .opt("type", a.type)
        .opt("data-hex", a.data_hex)
        .opt("data-str", a.data_str)
        .opt("data-bytes", a.data_bytes?.join(","));
      try {
        const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
        if (looksLikeError(result)) return "Error: Peripheral request rejected.";
        if (action === "read")
          return result.trim()
            ? JSON.stringify({ untrusted_value: result.slice(0, 512) })
            : "Error: No value returned.";
        return "Request accepted. Verify peripheral state independently.";
      } catch {
        return "Error: Peripheral request outcome unknown. Do not retry automatically.";
      }
    },
  }),
  defineTool({
    name: "read_modbus_holding_registers",

    title: "Read holding registers on an authorized Modbus instrument",
    annotations: DANGEROUS,
    description:
      "Read 1 to 8 known holding registers on one authorized instrument. Use the instrument register map. Native TCP (default port 502) or serial RTU with fixed function 3. For RTU, supply register and count or encode that pair as data or values. No broadcast, arbitrary function, discovery or write. Confirm the transport and exact address range before reading.",
    inputSchema: {
      transport: z.enum(["tcp", "rtu"]),
      ip: z.ipv4().optional(),
      port: portNumber("TCP only. Defaults to 502.").optional(),
      timeout_ms: z
        .int()
        .min(0)
        .max(10000)
        .optional()
        .describe(
          "TCP response timeout in milliseconds. Use 10..10000. RouterOS 7.17.2 also accepts 0..9.",
        ),
      rx_switch_offset_us: z
        .int()
        .min(-2147483648)
        .max(2147483647)
        .optional()
        .describe(
          "RTU only. Signed transmit to receive switch offset in microseconds for this request.",
        ),
      unit: z.number().int().min(1).max(247),
      register: z
        .int()
        .min(0)
        .max(65535)
        .optional()
        .describe(
          "First holding register. Required with count unless RTU data or values supply the pair.",
        ),
      count: z.int().min(1).max(8).optional().describe("Read 1 to 8 consecutive registers."),
      function: z
        .literal(3)
        .optional()
        .describe("Only Modbus function 3 (read holding registers)."),
      data: z
        .string()
        .regex(/^[0-9a-fA-F]{8}$/)
        .optional()
        .describe(
          "RTU only. Start register and count as two 16-bit hexadecimal words, e.g. 20000001.",
        ),
      values: z
        .array(z.int().min(0).max(255))
        .length(4)
        .optional()
        .describe(
          "RTU only. Start register and count as four big-endian bytes, e.g. [32,0,0,1]. Use instead of data.",
        ),
      as_value: z
        .boolean()
        .optional()
        .describe("Return the one-shot sample as JSON on RouterOS with :serialize support."),
      confirm_target: z
        .string()
        .describe(
          "Repeat transport, IP if TCP (append :port for a non-default port), unit, start register and count separated by spaces.",
        ),
    },
    async handler(a, ctx) {
      const tcp = a.transport === "tcp";
      if (
        tcp
          ? a.rx_switch_offset_us !== undefined
          : a.port !== undefined || a.timeout_ms !== undefined
      )
        return "Error: port and timeout_ms require TCP. rx_switch_offset_us requires RTU.";
      if ((tcp && (a.values || a.data)) || (a.values && a.data))
        return "Error: Use only one of data or values on RTU, neither on TCP.";
      const bytes = a.values
        ? Buffer.from(a.values)
        : a.data
          ? Buffer.from(a.data, "hex")
          : undefined;
      const register = bytes?.readUInt16BE(0) ?? a.register;
      const count = bytes?.readUInt16BE(2) ?? a.count;
      if (
        tcp !== (a.ip !== undefined) ||
        register === undefined ||
        count === undefined ||
        count < 1 ||
        count > 8 ||
        register + count > 65536 ||
        (a.register !== undefined && a.register !== register) ||
        (a.count !== undefined && a.count !== count)
      )
        return "Error: Verify the transport and register range.";
      const port = a.port ?? 502;
      const endpoint = port === 502 ? a.ip : `${a.ip}:${port}`;
      if (
        a.confirm_target !==
        [a.transport, endpoint, a.unit, register, count].filter((v) => v !== undefined).join(" ")
      )
        return "Error: Confirm the exact instrument and registers.";
      if (a.rx_switch_offset_us !== undefined && isRouterOS7172(await routerOSVersion(ctx.device)))
        return "Error: RouterOS 7.17.2 lacks the RTU rx-switch-offset option.";
      if (
        a.timeout_ms !== undefined &&
        a.timeout_ms < 10 &&
        !isRouterOS7172(await routerOSVersion(ctx.device))
      )
        return "Error: TCP timeout_ms must be at least 10 on this RouterOS version.";
      const word = (n: number) => n.toString(16).padStart(4, "0").toUpperCase();
      const cmd = tcp
        ? new Cmd("/iot modbus read-holding-registers")
            .set("ip", a.ip)
            .set("port", port)
            .opt("timeout", a.timeout_ms)
            .set("slave-id", a.unit)
            .set("reg-addr", register)
            .set("num-regs", count)
            .raw("once")
        : new Cmd("/iot modbus transceive")
            .set("address", a.unit)
            .set("function", 3)
            .set(
              a.values ? "values" : "data",
              a.values ? a.values.join(",") : word(register) + word(count),
            )
            .opt("rx-switch-offset", a.rx_switch_offset_us);
      const query = a.as_value
        ? `:put [:serialize to=json options=json.no-string-conversion value=[${cmd.raw("as-value").build()}]]`
        : cmd.build();
      const raw = await executeMikrotikCommand(query, ctx, {
        maxMs: tcp ? Math.max(8000, (a.timeout_ms ?? 0) + 2000) : 12000,
      });
      return readModbusReply(raw, count, a.unit, !!a.as_value);
    },
  }),
  defineTool({
    name: "decode_bluetooth_sensor_sample",

    title: "Decode metrics from one Bluetooth sensor sample",
    annotations: READ,
    description:
      "Decode one supplied Bluetooth advertisement on the router. Returns only numeric metrics in °C, V, percent, seconds, g, dBm and packet counts. No radio scan or device identifiers.",
    inputSchema: {
      mtik_key: z
        .string()
        .regex(/^[0-9a-fA-F]{32}$/)
        .optional()
        .describe(
          "Your encrypted MikroTik tag's 32 hexadecimal characters. RouterOS cannot confirm that this is the correct key.",
        ),
      data_hex: z
        .string()
        .regex(/^(?:[0-9a-fA-F]{2}){1,255}$/)
        .describe("One advertisement from your sensor, in hexadecimal without separators."),
    },
    async handler(a, ctx) {
      const decode = new Cmd("/iot bluetooth decode-ad")
        .set("data", a.data_hex)
        .opt("key", a.mtik_key)
        .raw("as-value")
        .build();
      const fields = [
        "temperature",
        "battery",
        "battery-voltage",
        "packet-count",
        "acc-x",
        "acc-y",
        "acc-z",
        "uptime",
        "rssi-at-1m",
        "tx-power",
      ];
      const cmd = new Cmd(":local sample")
        .raw(`[${decode}];`)
        .raw(
          ["type", "encrypted", ...fields]
            .map((k) => `:put ("${k}:" . ($sample->"${k}"))`)
            .join("; "),
        )
        .build();
      const raw = await executeMikrotikCommand(cmd, ctx).catch(() => undefined);
      if (!raw || looksLikeError(raw)) return "Error: Sample could not be decoded.";
      const sample = parseKeyValues(raw);
      if (/^(true|yes)$/.test(sample.encrypted ?? "") && !a.mtik_key)
        return "Error: Encrypted sample requires the tag's mtik_key.";
      if (sample.type === "mikrotik" && !/^(true|yes|false|no)$/.test(sample.encrypted ?? ""))
        return "Error: Missing tag encryption status.";
      // RouterOS as-value uses thousandths for physical measurements and tenths of a second for TLM uptime.
      const values = [];
      for (const field of fields) {
        const value = sample[field];
        if (!value || !/^-?\d+$/.test(value)) continue;
        const scale =
          field === "uptime" && sample.type === "eddystone-tlm"
            ? 10
            : ["temperature", "battery-voltage", "acc-x", "acc-y", "acc-z"].includes(field)
              ? 1000
              : 1;
        values.push(`${field}=${Number(value) / scale}`);
      }
      return values.join("\n") || "Error: No supported numeric sensor values found.";
    },
  }),
  defineTool({
    name: "test_lora_lab_transmitter",

    title: "Request one fixed LoRa bench test",
    annotations: DANGEROUS,
    description:
      "Send one fixed test marker on an authorized, shielded bench with one enabled LoRa radio. Use only a device-approved test channel, in the integer format of the RouterOS CLI example. Fixed 0 dBm request, SF7, 125 kHz and MOD_LORA. No payload input, continuous carrier or retry. Confirm the RF setup and device support independently before use.",
    inputSchema: {
      device_id: z.number().int().min(0).max(255),
      frequency_hz: z.number().int().min(100000000).max(1000000000),
      confirm_shielded_bench: z.literal(true),
      confirm_channel: z
        .string()
        .describe("Repeat the approved device ID, a space and test frequency in Hz."),
    },
    async handler(a, ctx) {
      if (a.confirm_channel !== `${a.device_id} ${a.frequency_hz}`)
        return "Error: Confirm device and frequency.";
      const check = new Cmd("/iot lora print count-only where").raw("disabled=no");
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Expected a single enabled lab radio.";
      const cmd = new Cmd("/iot lora send")
        .set("device-id", a.device_id)
        .set("frequency", a.frequency_hz)
        .set("power", 0)
        .set("modulation", "MOD_LORA")
        .set("spread-factor", "SF7")
        .set("bandwidth", "125kHz")
        .set("payload", "4D4350");
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 5000 });
      if (looksLikeError(raw))
        return "Error: LoRa test rejected. Verify hardware support and bench settings.";
      return "One test requested. Verify reception at the bench receiver.";
    },
  }),
];
