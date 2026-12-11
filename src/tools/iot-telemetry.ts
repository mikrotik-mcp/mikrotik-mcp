/** IoT, LoRa, GPS & UPS — `/iot`, `/lora`, `/system gps`, `/system ups`. */
import { z } from "zod";
import { portNumber } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted } from "../core/routeros";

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
      const result = await executeMikrotikCommand("/iot mqtt brokers print detail", ctx);
      return isEmpty(result) ? "No MQTT brokers configured." : `IOT MQTT BROKERS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_iot_mqtt_broker",
    title: "Add IoT MQTT Broker",
    annotations: WRITE,
    description:
      "Adds an MQTT broker connection (`/iot mqtt brokers add`) for IoT telemetry publishing.",
    inputSchema: {
      name: z.string(),
      address: z.string().describe("Broker hostname or IP"),
      port: portNumber().default(1883),
      username: z.string().optional(),
      password: z.string().optional(),
      ssl: z.boolean().default(false),
      auto_connect: z.boolean().default(true),
      client_id: z.string().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding MQTT broker: name=${a.name}, address=${a.address}`);
      const cmd = new Cmd("/iot mqtt brokers add")
        .set("name", a.name)
        .set("address", a.address)
        .set("port", a.port)
        .opt("username", a.username)
        .opt("password", a.password)
        .bool("ssl", a.ssl)
        .bool("auto-connect", a.auto_connect)
        .opt("client-id", a.client_id)
        .opt("comment", a.comment)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add MQTT broker: ${result}`;
      const details = await executeMikrotikCommand(
        `/iot mqtt brokers print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `MQTT broker added successfully:\n\n${details}`;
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
    },
    async handler(a, ctx) {
      ctx.info(`Publishing MQTT message: broker=${a.broker}, topic=${a.topic}`);
      const cmd = new Cmd("/iot mqtt publish")
        .set("broker", a.broker)
        .set("topic", a.topic)
        .set("message", a.message)
        .set("qos", a.qos)
        .bool("retain", a.retain)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to publish MQTT message: ${result}`;
      return `Published message to '${a.topic}' via broker '${a.broker}'.`;
    },
  }),

  defineTool({
    name: "get_iot_status",
    title: "Get IoT Bluetooth, GPIO & Modbus Status",
    annotations: READ,
    description:
      "Inspects `/iot bluetooth print detail`, `/iot gpio digital print`, `/iot gpio analog print`, " +
      "and `/iot modbus print`.",
    async handler(_a, ctx) {
      ctx.info("Getting /iot subsystem status");
      const bt = await executeMikrotikCommand("/iot bluetooth print detail", ctx);
      const gpio = await executeMikrotikCommand("/iot gpio digital print", ctx);
      const modbus = await executeMikrotikCommand("/iot modbus print", ctx);
      return [
        `IOT BLUETOOTH:\n\n${isEmpty(bt) ? "(none)" : bt}`,
        `IOT GPIO DIGITAL:\n\n${isEmpty(gpio) ? "(none)" : gpio}`,
        `IOT MODBUS:\n\n${isEmpty(modbus) ? "(none)" : modbus}`,
      ].join("\n\n");
    },
  }),

  // ── LoRaWAN — `/lora` ────────────────────────────────────────────────────
  defineTool({
    name: "list_lora",
    title: "List LoRaWAN Gateways, Servers & Traffic",
    annotations: READ,
    description:
      "Inspects LoRaWAN gateway interfaces (`/lora print detail`), network servers (`/lora servers print`), " +
      "and recent LoRa packets (`/lora traffic print`). Requires the `lora` extra package.",
    inputSchema: {
      include_traffic: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing /lora gateways and servers");
      const gateways = await executeMikrotikCommand("/lora print detail", ctx);
      const servers = await executeMikrotikCommand("/lora servers print detail", ctx);
      const parts = [
        `LORA GATEWAYS:\n\n${isEmpty(gateways) ? "(none)" : gateways}`,
        `LORA SERVERS:\n\n${isEmpty(servers) ? "(none)" : servers}`,
      ];
      if (a.include_traffic) {
        const traffic = await executeMikrotikCommand("/lora traffic print", ctx);
        parts.push(`LORA TRAFFIC:\n\n${isEmpty(traffic) ? "(none)" : traffic}`);
      }
      return parts.join("\n\n");
    },
  }),

  // ── GPS — `/system gps` ──────────────────────────────────────────────────
  defineTool({
    name: "get_system_gps",
    title: "Get System GPS Settings & Live Coordinates",
    annotations: READ,
    description:
      "Reads GPS configuration (`/system gps print`) and live fix (`/system gps monitor once`) — " +
      "latitude, longitude, altitude, speed, satellites, and validity.",
    async handler(_a, ctx) {
      ctx.info("Getting /system gps settings and live fix");
      const settings = await executeMikrotikCommand("/system gps print", ctx);
      const fix = await executeMikrotikCommand("/system gps monitor once", ctx);
      return `GPS SETTINGS:\n\n${isEmpty(settings) ? "(none)" : settings}\n\nGPS FIX:\n\n${isEmpty(fix) ? "(no fix)" : fix}`;
    },
  }),

  defineTool({
    name: "update_system_gps",
    title: "Update System GPS Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configures `/system gps set` — enable/disable, port, channel, coordinate-format, set-system-time.",
    inputSchema: {
      enabled: z.boolean().optional(),
      port: z.string().optional(),
      channel: z.number().int().min(0).optional(),
      coordinate_format: z.enum(["dd", "dms", "ddm"]).optional(),
      set_system_time: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Updating /system gps");
      const cmd = new Cmd("/system gps set")
        .bool("enabled", a.enabled)
        .opt("port", a.port)
        .opt("channel", a.channel)
        .opt("coordinate-format", a.coordinate_format)
        .bool("set-system-time", a.set_system_time)
        .build();
      if (cmd === "/system gps set") return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update GPS settings: ${result}`;
      const details = await executeMikrotikCommand("/system gps print", ctx);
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
      name: z.string(),
      port: z.string().describe("Serial/USB port, e.g. 'usbhid1' or 'serial0'"),
      min_runtime: z.string().optional().describe("Hibernate threshold runtime, e.g. '5m'"),
      offline_time: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding UPS: name=${a.name}, port=${a.port}`);
      const cmd = new Cmd("/system ups add")
        .set("name", a.name)
        .set("port", a.port)
        .opt("min-runtime", a.min_runtime)
        .opt("offline-time", a.offline_time)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add UPS: ${result}`;
      const details = await executeMikrotikCommand(
        `/system ups print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `UPS added successfully:\n\n${details}`;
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
];
