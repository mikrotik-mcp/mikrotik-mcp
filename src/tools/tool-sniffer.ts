import { DANGEROUS, WRITE_IDEMPOTENT, WRITE, READ, defineTool } from "../core/registry";
/** Packet sniffer — `/tool sniffer`. */
import { z } from "zod";
import { cliOptions } from "./_cli-options";
import { monitorOptions, monitorTiming } from "./_monitor";
import { summaryFields } from "../core/routeros-menus";
import { trafficIpProtocol, trafficMacProtocol, trafficPortName } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import type { ToolModule } from "../core/registry";
import {
  whereClause,
  hasConsoleError,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
} from "../core/routeros";

const sampleInterface = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((v) => !/[,*\p{Cc}]/u.test(v) && v.toLowerCase() !== "all", "Choose a named interface");
const sampleColumns = summaryFields["/tool/sniffer"]!.values.split(" ");
const defaultColumns = ["interface", "time", "dir", "protocol", "size"];

/** Validate each entry separately so exclusions cannot hide malformed filters. */
function entries(accept: (value: string) => boolean, help: string) {
  return z
    .string()
    .min(1)
    .max(1024)
    .refine(
      (list) =>
        list.split(",").every((item) => accept(item.startsWith("!") ? item.slice(1) : item)),
      "Invalid filter entry",
    )
    .describe(`${help} Separate entries with commas. Prefix an entry with ! to exclude it.`);
}
const ipv4 = z.union([z.ipv4(), z.cidrv4()]);
const ipv6 = z.union([z.ipv6(), z.cidrv6()]);
const ip4Filter = entries((v) => ipv4.safeParse(v).success, "IPv4 address or prefix.");
const ip6Filter = entries((v) => ipv6.safeParse(v).success, "IPv6 address or prefix.");
const macFilter = entries((v) => {
  const parts = v.split("/");
  return parts.length <= 2 && parts.every((p) => z.mac().safeParse(p).success);
}, "MAC address, optionally followed by / and a MAC mask.");

/** Accept CLI numbers and named protocols without allowing a wildcard to widen the sample. */
function numericEntries(max: number, help: string, names?: z.ZodType<string>) {
  return z.union([
    z.number().int().min(0).max(max),
    entries(
      (v) =>
        (/^(?:\d+|0x[\da-fA-F]+)$/.test(v) && Number(v) <= max) ||
        (v !== "any" && names?.safeParse(v).success === true),
      help,
    ),
  ]);
}
const portFilter = numericEntries(65535, "Port number or RouterOS service name.", trafficPortName);
const filterFields = {
  "ip-address": ip4Filter,
  "src-ip-address": ip4Filter,
  "dst-ip-address": ip4Filter,
  "ipv6-address": ip6Filter,
  "src-ipv6-address": ip6Filter,
  "dst-ipv6-address": ip6Filter,
  "mac-address": macFilter,
  "src-mac-address": macFilter,
  "dst-mac-address": macFilter,
  "mac-protocol": numericEntries(65535, "MAC protocol name or EtherType.", trafficMacProtocol),
  "ip-protocol": numericEntries(255, "IP protocol number or name.", trafficIpProtocol),
  port: portFilter,
  "src-port": portFilter,
  "dst-port": portFilter,
  "vlan-id": numericEntries(4095, "VLAN ID."),
  cpu: numericEntries(4294967295, "CPU core number."),
  size: z.union([
    z.number().int().min(0).max(65535),
    entries((v) => {
      const m = /^(\d+|0x[\da-fA-F]+)(?:-(\d+|0x[\da-fA-F]+))?$/.exec(v);
      return (
        !!m &&
        Number(m[1]) <= 65535 &&
        (m[2] === undefined || (Number(m[1]) <= Number(m[2]) && Number(m[2]) <= 65535))
      );
    }, "Frame size in bytes or an ascending range such as 64-256."),
  ]),
  "operator-between-entries": z
    .enum(["or", "and"])
    .describe("How entries of the same filter combine. RouterOS defaults to or."),
};
const sampleFilters = cliOptions(filterFields);
const direction = z.enum(["rx", "tx", "any"]);
const additionalInterfaces = z
  .array(sampleInterface)
  .min(1)
  .max(15)
  .optional()
  .describe("Additional authorized interfaces for this run.");
const savedFilters = Object.entries(filterFields).map(([field, schema]) => {
  const key = field === "vlan-id" ? "filter-vlan" : `filter-${field}`;
  return {
    key,
    input: key.replaceAll("-", "_"),
    schema:
      field === "operator-between-entries"
        ? schema.optional()
        : schema.or(z.literal("")).optional(),
  };
});
const savedInterfaces = z
  .string()
  .max(1295)
  .refine(
    (v) =>
      v === "" ||
      v === "all" ||
      v.split(",").every((name) => sampleInterface.safeParse(name).success && name.trim() === name),
    "Use exact interface names separated by commas, or an empty string to clear.",
  );
const capacity = z.number().int().min(10).max(4294967295);

/** RouterOS versions disagree on M and K suffixes. Always send a whole number of KiB. */
function memoryKiB(value: string | number) {
  if (typeof value === "number") return value;
  const m = /^(\d+)(KiB|[kK]|M|MiB|G|GiB)?$/.exec(value);
  if (!m) return Number.NaN;
  const units: Record<string, number> = {
    KiB: 1,
    k: 1,
    K: 1,
    M: 1000,
    MiB: 1024,
    G: 1000000,
    GiB: 1048576,
  };
  return Number(m[1]) * (units[m[2] ?? "KiB"] ?? Number.NaN);
}

/** Resolve every name exactly before RouterOS can expand a prefix or ignore a missing interface. */
async function checkInterfaces(interfaces: string[], ctx: ToolContext) {
  if (new Set(interfaces).size !== interfaces.length) return "Error: Choose distinct interfaces.";
  const check = new Cmd("/interface print count-only where");
  for (const [index, name] of interfaces.entries())
    check.raw(index ? "or" : undefined).set("name", name);
  if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== String(interfaces.length))
    return "Error: Expected all named interfaces to exist.";
}

/** An older device can accept start while busy. Check the actual state before and after the request. */
async function running(ctx: ToolContext) {
  return (await executeMikrotikCommand(":put [/tool sniffer get running]", ctx)).trim();
}

export const snifferTools: ToolModule = [
  defineTool({
    name: "get_sniffer_settings",
    title: "Get Packet Sniffer Settings",
    annotations: READ,
    description:
      "Reads the current packet sniffer configuration and running state (`/tool sniffer`). " +
      "Use this to inspect saved filter rules (interface, IP/CIDR, port, MAC protocol), " +
      "TZSP streaming target, memory buffer limit, and file output name before starting a capture. " +
      "To change settings use update_sniffer_settings; to start or stop the sniffer use " +
      "start_sniffer / stop_sniffer. Returns the full `/tool sniffer print` output.",
    async handler(_a, ctx) {
      ctx.info("Getting sniffer settings");
      const result = await executeMikrotikCommand("/tool sniffer print", ctx);
      return isEmpty(result)
        ? "Unable to read sniffer settings."
        : `SNIFFER SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_sniffer_settings",
    title: "Update Packet Sniffer Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update saved /tool sniffer settings. For temporary filters use start_sniffer or quick_sniffer. " +
      "Use an empty string to clear a saved address, protocol, port, interface, size, CPU or VLAN filter. " +
      "Use at most 16 entries per filter for portability. To clear continuous file output send file_name as an empty string. " +
      "Review the streaming destination and file before starting. Use get_sniffer_settings to inspect the saved configuration.",
    inputSchema: {
      ...Object.fromEntries(savedFilters.map(({ input, schema }) => [input, schema])),
      filter_interface: savedInterfaces
        .optional()
        .describe(
          "Exact interface names separated by commas. An empty string or all selects all interfaces.",
        ),
      filter_direction: direction.optional(),
      filter_stream: z
        .boolean()
        .optional()
        .describe(
          "Exclude the sniffer's own TZSP stream and ICMP traffic to or from the receiver to avoid feedback.",
        ),
      streaming_enabled: z.boolean().optional(),
      streaming_server: z
        .string()
        .max(80)
        .refine((v) => {
          const [host, port, ...extra] = v.split(":");
          return (
            !extra.length &&
            z.ipv4().safeParse(host).success &&
            (port === undefined ||
              (/^\d+$/.test(port) && Number(port) <= 65535) ||
              (port !== "any" && trafficPortName.safeParse(port).success))
          );
        }, "Use an IPv4 receiver with an optional port or service name.")
        .optional()
        .describe("TZSP receiver IPv4 address with optional port, default 37008."),
      memory_limit: z
        .union([
          capacity,
          z
            .string()
            .refine((v) => capacity.safeParse(memoryKiB(v)).success, "Expected 10..4294967295 KiB"),
        ])
        .optional()
        .describe("Buffer in KiB. Use 100, 100KiB, 10M (10000 KiB) or 10MiB (10240 KiB)."),
      memory_scroll: z
        .boolean()
        .optional()
        .describe("Overwrite oldest packets when the buffer fills."),
      file_name: z
        .string()
        .optional()
        .describe("Continuous capture path overwritten on each start. Empty disables file output."),
      file_limit: capacity.optional().describe("Maximum capture file size in KiB."),
      only_headers: z.boolean().optional().describe("Store packet headers only."),
      max_packet_size: z
        .number()
        .int()
        .min(2048)
        .max(65536)
        .optional()
        .describe("Maximum packet size in bytes where supported."),
      quick_rows: z
        .number()
        .int()
        .min(1)
        .max(4294967295)
        .optional()
        .describe("RouterOS quick display default. quick_sniffer sets its own limit."),
      quick_show_frame: z
        .boolean()
        .optional()
        .describe(
          "Raw frame display default for the RouterOS console. quick_sniffer always disables it.",
        ),
    },
    async handler(a, ctx) {
      ctx.info("Updating sniffer settings");
      const cmd = new Cmd("/tool sniffer set");
      if (a.filter_interface !== undefined) {
        if (a.filter_interface && a.filter_interface !== "all") {
          const error = await checkInterfaces(a.filter_interface.split(","), ctx);
          if (error) return error;
        }
        cmd.set("filter-interface", a.filter_interface);
      }
      for (const { input, key } of savedFilters) {
        const value = a[input];
        if (value !== undefined) cmd.set(key, value);
      }
      cmd
        .opt("filter-direction", a.filter_direction)
        .bool("filter-stream", a.filter_stream)
        .bool("streaming-enabled", a.streaming_enabled)
        .opt("streaming-server", a.streaming_server)
        .opt("memory-limit", a.memory_limit === undefined ? undefined : memoryKiB(a.memory_limit))
        .bool("memory-scroll", a.memory_scroll);
      if (a.file_name !== undefined) cmd.set("file-name", a.file_name);
      cmd
        .opt("file-limit", a.file_limit)
        .bool("only-headers", a.only_headers)
        .opt("max-packet-size", a.max_packet_size)
        .opt("quick-rows", a.quick_rows)
        .bool("quick-show-frame", a.quick_show_frame);

      const built = cmd.build();
      if (built === "/tool sniffer set") return "No updates specified.";

      const result = await executeMikrotikCommand(built, ctx);
      if (hasConsoleError(result) || looksLikeError(result))
        return `Failed to update sniffer settings: ${result}`;
      const details = await executeMikrotikCommand("/tool sniffer print", ctx);
      if (isEmpty(details) || hasConsoleError(details) || looksLikeError(details))
        return "Error: Sniffer settings submitted but read-back failed. Check settings before starting.";
      return `Sniffer settings updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "start_sniffer",
    title: "Start Packet Sniffer",
    annotations: WRITE,
    description:
      "Start an authorized capture. With no arguments use the saved filters. For a temporary scope give interface and confirm=true. " +
      "Temporary filters replace ALL saved filters for this run. Saved file and streaming settings still apply. Starting overwrites any configured capture file, clears the previous buffer and disables IPv4 FastPath and FastTrack while running. " +
      "Inspect get_sniffer_settings before starting and use stop_sniffer when finished.",
    inputSchema: {
      ...sampleFilters.schema,
      interface: sampleInterface
        .optional()
        .describe("Exact authorized interface. Required for temporary filters."),
      additional_interfaces: additionalInterfaces,
      direction: direction.optional(),
      confirm: z
        .boolean()
        .optional()
        .describe("Confirm that the temporary scope replaces all saved filters for this run."),
    },
    async handler(a, ctx) {
      const cmd = new Cmd("/tool sniffer start");
      if (
        a.interface !== undefined ||
        a.additional_interfaces ||
        a.direction ||
        sampleFilters.supplied(a) ||
        a.confirm !== undefined
      ) {
        if (!a.confirm || !a.interface)
          return "Error: Temporary filters replace all saved filters. Choose a named interface and confirm=true.";
        const interfaces = [a.interface, ...(a.additional_interfaces ?? [])];
        const error = await checkInterfaces(interfaces, ctx);
        if (error) return error;
        cmd.set("interface", interfaces.join(",")).opt("direction", a.direction);
        sampleFilters.append(cmd, a);
      }
      const state = await running(ctx);
      if (state !== "false")
        return state === "true"
          ? "Error: Sniffer already running. Existing session left active."
          : "Error: Cannot verify that the sniffer is idle.";
      ctx.info("Starting sniffer");
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (hasConsoleError(result) || looksLikeError(result))
        return `Failed to start sniffer: ${result}`;
      if ((await running(ctx)) !== "true")
        return "Error: Sniffer start not confirmed. Inspect running state before retrying.";
      return "Packet sniffer started.";
    },
  }),

  defineTool({
    name: "stop_sniffer",
    title: "Stop Packet Sniffer",
    annotations: WRITE,
    description:
      "Stops the packet sniffer (`/tool sniffer stop`) — halts an active capture session started " +
      "with start_sniffer. The in-memory buffer remains readable via list_sniffer_packets, " +
      "list_sniffer_hosts, list_sniffer_protocols, and list_sniffer_connections for up to 10 minutes or until the next start. " +
      "Use save_sniffer to save the remaining buffer on the device.",
    async handler(_a, ctx) {
      ctx.info("Stopping sniffer");
      const result = await executeMikrotikCommand("/tool sniffer stop", ctx);
      if (hasConsoleError(result) || looksLikeError(result))
        return `Failed to stop sniffer: ${result}`;
      if ((await running(ctx)) !== "false")
        return "Error: Sniffer stop not confirmed. Check running state immediately.";
      return "Packet sniffer stopped.";
    },
  }),

  defineTool({
    name: "save_sniffer",
    title: "Save Packet Sniffer Capture to File",
    annotations: WRITE,
    description:
      "Saves the current in-memory sniffer buffer to a .pcap file on the device filesystem " +
      "(`/tool sniffer save`) — use after stop_sniffer to persist a capture for later download " +
      "or off-device analysis. The file is stored on the router's local storage. " +
      "To read individual packets from the in-memory buffer without saving use list_sniffer_packets. " +
      "Requires file_name (basename without extension, e.g. 'capture').",
    inputSchema: {
      file_name: z.string().describe("Output file name, e.g. 'capture'"),
    },
    async handler(a, ctx) {
      ctx.info(`Saving sniffer capture to ${a.file_name}`);
      const result = await executeMikrotikCommand(
        `/tool sniffer save file-name=${quoted(a.file_name)}`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to save sniffer capture: ${result}`;
      return `Sniffer capture saved to '${a.file_name}'.`;
    },
  }),

  defineTool({
    name: "list_sniffer_packets",
    title: "List Captured Sniffer Packets",
    annotations: READ,
    description:
      "Lists individual packets from the sniffer's in-memory ring buffer (`/tool sniffer packet print`) " +
      "— use to inspect packet-level detail (src/dst address, protocol, size, timestamp) after " +
      "start_sniffer. Optionally filter by partial src/dst address (address_filter) or protocol name " +
      "(protocol_filter). For per-host byte/packet aggregates use list_sniffer_hosts; for protocol " +
      "distribution use list_sniffer_protocols; for connection-pair (flow) view use " +
      "list_sniffer_connections. Requires an active or recently stopped sniffer session.",
    inputSchema: {
      address_filter: z.string().optional().describe("Partial src/dst address match"),
      protocol_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing sniffer packets");
      const filters: string[] = [];
      if (a.address_filter)
        filters.push(
          `(src-address~${quoted(a.address_filter)} or dst-address~${quoted(a.address_filter)})`,
        );
      if (a.protocol_filter) filters.push(`protocol~${quoted(a.protocol_filter)}`);

      const result = await executeMikrotikCommand(
        `/tool sniffer packet print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No captured packets found matching the criteria."
        : `SNIFFER PACKETS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "list_sniffer_hosts",
    title: "List Sniffer Observed Hosts",
    annotations: READ,
    description:
      "Lists hosts observed by the packet sniffer with per-host byte and packet counts " +
      "(`/tool sniffer host print`) — use to identify the most active talkers in the current capture. " +
      "Optionally filter by partial address string (address_filter). " +
      "For individual packet detail use list_sniffer_packets; for protocol breakdown use " +
      "list_sniffer_protocols; for connection-pair (flow) view use list_sniffer_connections. " +
      "Requires an active or recently stopped sniffer session started with start_sniffer.",
    inputSchema: {
      address_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing sniffer hosts");
      const filters: string[] = [];
      if (a.address_filter) filters.push(`address~${quoted(a.address_filter)}`);

      const result = await executeMikrotikCommand(
        `/tool sniffer host print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No sniffer hosts found matching the criteria."
        : `SNIFFER HOSTS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "list_sniffer_protocols",
    title: "List Sniffer Protocol Distribution",
    annotations: READ,
    description:
      "Lists the protocol breakdown of traffic observed by the packet sniffer " +
      "(`/tool sniffer protocol print`) — returns each protocol with its byte and packet share. " +
      "Use to identify which protocols dominate the captured traffic. " +
      "For per-host statistics use list_sniffer_hosts; for individual packet detail use " +
      "list_sniffer_packets; for connection-pair (flow) view use list_sniffer_connections. " +
      "Requires an active or recently stopped sniffer session started with start_sniffer.",
    async handler(_a, ctx) {
      ctx.info("Listing sniffer protocols");
      const result = await executeMikrotikCommand("/tool sniffer protocol print", ctx);
      return isEmpty(result)
        ? "No sniffer protocol data found."
        : `SNIFFER PROTOCOLS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "list_sniffer_connections",
    title: "List Sniffer Observed Connections",
    annotations: READ,
    description:
      "Lists connection pairs (src/dst address and port tuples) observed by the packet sniffer " +
      "(`/tool sniffer connection print`) — use to identify active or recent flows at a session level. " +
      "For individual packet detail use list_sniffer_packets; for per-host byte/packet aggregates use " +
      "list_sniffer_hosts; for protocol breakdown use list_sniffer_protocols. " +
      "Requires an active or recently stopped sniffer session started with start_sniffer.",
    async handler(_a, ctx) {
      ctx.info("Listing sniffer connections");
      const result = await executeMikrotikCommand("/tool sniffer connection print", ctx);
      return isEmpty(result)
        ? "No sniffer connections found."
        : `SNIFFER CONNECTIONS:\n\n${result}`;
    },
  }),
  defineTool({
    name: "quick_sniffer",

    title: "Read a short interface traffic sample",
    annotations: DANGEROUS,
    description:
      "Sample metadata on explicitly authorized interfaces for one to ten seconds. Filters apply only to this sample. Choose address columns explicitly in proplist. No frame contents, files or streaming. The sniffer must be idle.",
    inputSchema: {
      ...sampleFilters.schema,
      interface: sampleInterface,
      additional_interfaces: additionalInterfaces,
      proplist: z
        .array(z.enum(sampleColumns))
        .min(1)
        .max(sampleColumns.length)
        .optional()
        .describe(
          "Distinct metadata columns. Defaults to interface, time, dir, protocol and size.",
        ),
      freeze_frame_interval: monitorOptions.freeze_frame_interval,
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return an array of metadata rows. Native time is in microseconds on 7.25.3 and 7.26rc4, milliseconds on 7.17.2.",
        ),
      show_frame: z
        .literal(false)
        .optional()
        .describe("Always off for this metadata-only diagnostic."),
      seconds: z.number().int().min(1).max(10).default(3),
      rows: z.number().int().min(1).max(50).default(20),
      direction: direction.default("any"),
      confirm: z.boolean(),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Error: Confirm sampling the selected interfaces.";
      const interfaces = [a.interface, ...(a.additional_interfaces ?? [])];
      const columns: string[] = a.proplist ?? defaultColumns;
      if (new Set(columns).size !== columns.length) return "Error: Choose distinct columns.";
      const timing = monitorTiming(undefined, undefined, a.freeze_frame_interval);
      if (typeof timing === "string") return timing;
      if (timing.refreshMs && timing.refreshMs > a.seconds * 1000)
        return "Error: Refresh interval must fit within the requested sample.";
      const error = await checkInterfaces(interfaces, ctx);
      if (error) return error;
      const cmd = new Cmd("/tool sniffer quick")
        .set("interface", interfaces.join(","))
        .set("duration", `${a.seconds}s`)
        .set("rows", a.rows)
        .bool("show-frame", false)
        .opt("freeze-frame-interval", timing.refreshMs && `${timing.refreshMs}ms`)
        .set("proplist", columns.join(","))
        .raw("without-paging");
      if (a.direction !== "any") cmd.set("direction", a.direction);
      sampleFilters.append(cmd, a);
      const failure =
        "Error: Unable to sample traffic. Check the filters and whether the sniffer is already running.";
      try {
        const raw = await executeMikrotikCommand(
          a.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
          ctx,
          { maxMs: (a.seconds + 5) * 1000 },
        );
        if (hasConsoleError(raw) || looksLikeError(raw)) return failure;
        if (!a.as_value) {
          // SSH may deliver a full screen on each refresh. Keep only the final screen.
          const screen = raw.slice(Math.max(0, raw.lastIndexOf("Columns:"))).trim();
          return isEmpty(screen) ? "No traffic observed in this sample." : screen;
        }
        const value: unknown = JSON.parse(raw);
        if (value === null) return "[]";
        const rows = z
          .array(
            z.record(
              z.string(),
              z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())]),
            ),
          )
          .max(a.rows)
          .parse(Array.isArray(value) ? value : [value]);
        return JSON.stringify(
          rows.map((row) =>
            Object.fromEntries(
              columns.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]]),
            ),
          ),
        );
      } catch {
        return failure;
      }
    },
  }),
];
