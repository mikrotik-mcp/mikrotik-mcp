/**
 * Wireless — `/interface wifi` · `/interface wifiwave2` · `/interface wireless` · `/interface wlan`.
 *
 * Covers wireless interfaces, security profiles, (legacy) access lists,
 * scanning, the registration table, and a support check. RouterOS moved wireless
 * around a lot between v6 and v7, so every tool first auto-detects which wireless
 * command path the device speaks before issuing its real command.
 */
import {
  monitorJSON,
  monitorHelp,
  monitorOptions,
  readMonitor,
  hasMonitorOptions,
} from "./_monitor";
import { addSelectors, addVerifiedRow, executeRuleCreate, rulePreview } from "./_create-rule";
import { resolveSingleRowId, rowId } from "./_row-operation";
import { projectedRows } from "./_projected-rows";
import { isRouterOS6, legacyPrint, routerOSVersion } from "../core/routeros-v6";
import {
  DANGEROUS,
  WRITE_IDEMPOTENT,
  WRITE,
  READ,
  DESTRUCTIVE,
  defineTool,
} from "../core/registry";
import { z } from "zod";
import {
  wifiSurveyColumns,
  wifiScanColumns,
  wirelessScanColumns,
  wirelessCounterFields,
} from "../core/routeros-menus";
import { wifiReferenceError } from "./_wifi-profile";
import { runWifiSurvey } from "../core/wifi-survey";
import {
  legacyBand,
  wifiVersionError,
  wifiCountries,
  prepareWifiOverrides,
  wirelessSettings,
  wifiSignalGrace,
  singleWifiClient,
  confirmWifiGroup,
  legacyAnyMac,
  wifiGroupError,
  wirelessRate,
  wifiSignalRange,
  virtualWireless,
  virtualApProtocol,
  virtualApParent,
  nv2Credentials,
  nv2Options,
  applyWirelessSettings,
  profileInputs,
  appendProfile,
  noLegacyKeys,
  managementKey,
  mac,
} from "./_wifi-options";
import { combinedWifiTime, wifiAccessTime, wifiDays } from "../core/wifi-access";
import { cliOptions } from "./_cli-options";
import { interfaceName, routerUint32, unsetProperties } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import {
  hasConsoleError,
  looksLikeError,
  extractCreatedId,
  isEmpty,
  Cmd,
  quoteValue,
  commandUnsupported,
  quoted,
} from "../core/routeros";
import type { ToolContext } from "../core/context";
import { redactSecrets } from "../utils/redact-secrets";
import { parseKeyValues } from "../core/routeros-parse";

const isolatedRadio =
  '([/interface wireless sniffer get only-headers] = true) && ([/interface wireless sniffer get streaming-enabled] = false) && ([/interface wireless sniffer get multiple-channels] = false) && ([/interface wireless sniffer get file-name] = "")';
// Without as-value, RouterOS prints a separate count before the guard result.
const radioPacketCount = "/interface wireless sniffer packet print count-only as-value";

/** Return only selected aggregate counters even if a driver ignores proplist. */
function radioCounters(raw: string, columns: readonly string[], json: boolean) {
  const failure = "Error: No supported counters returned.";
  if (hasConsoleError(raw)) return "Error: Radio sample rejected.";
  let row: Record<string, unknown>;
  try {
    row = json ? z.record(z.string(), z.unknown()).parse(JSON.parse(raw)) : parseKeyValues(raw);
  } catch {
    return failure;
  }
  const counts: Record<string, string | number> = {};
  for (const key of columns) {
    const value = row[key];
    if (value === undefined) continue;
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) counts[key] = value;
    else if (typeof value === "string" && /^\d{1,20}$/.test(value)) counts[key] = value;
    else return failure;
  }
  if (!Object.keys(counts).length) return failure;
  return json
    ? JSON.stringify(counts)
    : Object.entries(counts)
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n");
}

/** Modern Wi-Fi stacks use `security`, rather than legacy `security-profiles`. */
const V7_WIFI = ["/interface wifi", "/interface wifiwave2"];
const driver = z
  .enum(["wifi", "wifiwave2", "wireless", "wlan"])
  .optional()
  .describe("Select a specific installed driver on mixed systems. Omit for automatic detection.");

/**
 * Detects the wireless interface command path supported by the device, trying the
 * v7 paths first and falling back to the legacy ones. Returns null if none work.
 */
async function detectWirelessInterfaceType(
  ctx: ToolContext,
  selected?: z.infer<typeof driver>,
  name?: string,
) {
  ctx.info("Detecting wireless interface type");

  const interfaceTypes = [
    "/interface wifi", // RouterOS v7.x (newest)
    "/interface wifiwave2", // RouterOS v7.x (alternative)
    "/interface wireless", // Legacy drivers on RouterOS v6 or v7
    "/interface wlan", // Older versions
  ] as const;

  let supportedPath: (typeof interfaceTypes)[number] | null = null;
  for (const interfaceType of interfaceTypes) {
    if (selected && interfaceType !== `/interface ${selected}`) continue;
    const count = new Cmd(`${interfaceType} print count-only`);
    if (name) count.raw("where").set("name", name);
    const result = await executeMikrotikCommand(count.build(), ctx);
    if (commandUnsupported(result)) continue;
    if (!/^\d+$/.test(result.trim())) {
      throw new Error(
        `Failed to detect wireless support: ${redactSecrets(result) || "empty response"}`,
      );
    }
    supportedPath ??= interfaceType;
    if (Number(result.trim()) > 0) {
      ctx.info(`Detected wireless interface type: ${interfaceType}`);
      return interfaceType;
    }
  }

  ctx.info("No wireless interface type detected");
  return name ? null : supportedPath;
}

const scanOptions = {
  interface: z.string().trim().min(1),
  duration: z.number().int().min(1).max(30).default(5),
  frequency: z
    .string()
    .max(512)
    .refine(
      (value) =>
        value.split(",").every((part) => {
          const match = /^([1-9]\d{2,4})(?:-([1-9]\d{2,4}):([1-9]\d{0,4}))?$/.exec(part);
          return match && (!match[2] || Number(match[1]) < Number(match[2]));
        }),
      "Expected MHz or start-end:step ranges",
    )
    .optional()
    .describe(
      "Channel frequencies in MHz, e.g. 2412,2432 or 5180-5240:20,5500-5580:20. Defaults to all supported channels.",
    ),
  rounds: z
    .number()
    .int()
    .min(1)
    .max(30)
    .optional()
    .describe("Passes over the channels within the duration limit."),
  freeze_frame_interval_ms: z
    .number()
    .int()
    .min(20)
    .max(30000)
    .optional()
    .describe("Display refresh in milliseconds, at most the survey duration."),
  without_paging: monitorOptions.without_paging,
};

const accessMac = mac
  .or(z.literal("any"))
  .describe(
    "Colon-separated client MAC or any for a rule without a MAC restriction. Legacy wireless treats 00:00:00:00:00:00 as any.",
  );
const wifiAccess = cliOptions({
  "mac-address-mask": mac.describe(
    "Wi-Fi only. A client matches when its MAC AND this mask equals mac. Omit for an exact match.",
  ),
  "client-isolation": z.boolean(),
  "radius-accounting": z.boolean(),
  "ssid-regexp": z.string().min(1),
  "multi-passphrase-group": z.string().min(1),
});
const legacyAccess = cliOptions({
  forwarding: z.boolean(),
  "ap-tx-limit": wirelessRate,
  "client-tx-limit": wirelessRate,
  "vlan-mode": z.enum(["default", "no-tag", "use-tag", "use-service-tag"]),
});
const accessOptions = cliOptions({
  "signal-range": wifiSignalRange,
  "allow-signal-out-of-range": wifiSignalGrace,
  "vlan-id": z.union([z.number().int().min(1).max(4095), z.literal("none")]),
});
export const wirelessTools: ToolModule = [
  defineTool({
    name: "inspect_wifi_radio",
    title: "Inspect effective WiFi settings and passive radio metrics",
    annotations: READ,
    description:
      "RouterOS 7.15+ /interface wifi. Read the effective inherited channel and security settings for one interface, monitor once and report anonymous registration metrics. No scan or changes. For legacy radios use get_wireless_interface_status. Use list_wireless_access_list separately for access policy.",
    inputSchema: { interface: z.string().trim().min(1) },
    async handler(a, ctx) {
      // print detail resolves local overrides and profile inheritance. print config would omit inherited values.
      const settings = await projectedRows(
        new Cmd("/interface wifi print detail"),
        [
          "name",
          "configuration",
          "configuration.mode",
          "configuration.country",
          "channel",
          "channel.band",
          "channel.frequency",
          "channel.width",
          "channel.skip-dfs-channels",
          "security",
          "security.authentication-types",
          "security.encryption",
          "security.management-protection",
        ],
        ctx,
        new Cmd("where").set("name", a.interface),
      );
      if (!settings)
        return "Error: Effective WiFi configuration unavailable. Requires RouterOS 7.15+ with wifi.";
      if (settings.length !== 1 || settings[0].name !== a.interface)
        return "Error: WiFi interface not found or ambiguous.";
      const monitorFields = [
        "state",
        "channel",
        "tx-power",
        "registered-peers",
        "authorized-peers",
      ];
      const readSignal = (fields: string[]) =>
        projectedRows(
          new Cmd("/interface wifi monitor").set("numbers", a.interface).raw("once"),
          fields,
          ctx,
        );
      // Drivers can reject the entire property list when optional telemetry is absent.
      const monitor =
        (await readSignal([...monitorFields, "signal", "noise-floor"])) ??
        (await readSignal(monitorFields));
      const stations = await projectedRows(
        new Cmd("/interface wifi registration-table print"),
        ["signal", "rx-rate", "tx-rate", "uptime", "last-activity", "band", "bytes", "packets"],
        ctx,
        new Cmd("where").set("interface", a.interface),
      );
      return JSON.stringify({
        effective: settings[0],
        radio: monitor?.[0] ?? "unavailable",
        registrations: stations?.map((row, i) => ({ station: i + 1, ...row })) ?? "unavailable",
      });
    },
  }),
  defineTool({
    name: "create_wireless_interface",
    title: "Create Wireless Interface",
    annotations: WRITE,
    description:
      "Create a Wi-Fi or legacy wireless interface on the detected driver. Use master_interface for a virtual AP. Legacy wireless requires a non-Nv2 parent and defaults to ap-bridge. Use update_wireless_interface for Nv2 on physical radios. radio_name is an optional legacy label. For /interface wifi supply exactly one of radio_mac, master_interface or mld_name. On modern Wi-Fi, ap-bridge maps to ap. Use a named security_profile or explicit Wi-Fi credentials. Set disabled=true for copies and explicit credentials. Driver-specific options depend on hardware and RouterOS version.",
    inputSchema: {
      driver,
      copy_from: addSelectors.copy_from.describe(
        "Stable .id on the selected wifi or wireless driver. Review inherited settings and credentials before use.",
      ),
      ...wirelessSettings,
      ...virtualWireless,
      name: interfaceName("Name for the new wireless interface"),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      if (a.copy_from && a.driver !== "wifi" && a.driver !== "wireless")
        return "Error: Select driver wifi or wireless when copying by .id.";
      const credentials = a.wifi_passphrase || a.wifi_eap_password;
      if ((a.copy_from || credentials) && !a.disabled)
        return "Error: Stage copies and credentials with disabled=true.";
      if (credentials && a.driver !== "wifi")
        return "Error: Select driver wifi for inline credentials.";
      const interfaceType = await detectWirelessInterfaceType(ctx, a.driver);
      if (!interfaceType)
        return "Error: Requested wireless driver unavailable or no wireless support detected.";

      const modern = V7_WIFI.includes(interfaceType);
      if (
        interfaceType === "/interface wifi" &&
        [a.radio_mac, a.master_interface, a.mld_name].filter(Boolean).length !== 1
      )
        return "Error: Supply exactly one of radio_mac, master_interface or mld_name for /interface wifi.";
      if (!modern && !a.master_interface)
        return "Error: master_interface is required for a legacy virtual AP (for example wlan1).";
      const cmd = new Cmd(`${interfaceType} add`).set("name", a.name);
      const error = applyWirelessSettings(
        cmd,
        modern,
        modern ? a : { ...a, mode: a.mode ?? "ap-bridge" },
      );
      if (error) return error;
      const unsupported = await wifiVersionError(ctx, a);
      if (unsupported) return unsupported;
      if (V7_WIFI.includes(interfaceType)) {
        const issue = await wifiReferenceError(ctx, interfaceType.replace(" ", "/"), a);
        if (issue) return issue;
      }
      const verify = await prepareWifiOverrides(ctx, interfaceType, "add", a);
      if (typeof verify === "string") return verify;
      if (!modern) {
        const parent = new Cmd(`${interfaceType} print count-only where`)
          .set("name", a.master_interface!)
          .raw(virtualApParent);
        if ((await executeMikrotikCommand(parent.build(), ctx)).trim() !== "1")
          return "Error: Expected a parent supporting virtual APs. Nv2 cannot host a virtual AP.";
        if (a.copy_from) {
          const source = new Cmd(`${interfaceType} print count-only where`)
            .set(".id", a.copy_from)
            .raw('and nv2-preshared-key="" and nv2-sync-secret=""')
            .raw(virtualApProtocol);
          if ((await executeMikrotikCommand(source.build(), ctx)).trim() !== "1")
            return "Error: Choose a non-Nv2 source without stored Nv2 credentials.";
        }
      }
      if (a.copy_from || credentials || verify)
        return addVerifiedRow(interfaceType, cmd, ctx, { copy_from: a.copy_from }, verify).catch(
          () => "Error: Wireless interface creation interrupted. Check the table before retrying.",
        );
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result))
        return `Failed to create wireless interface: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `${interfaceType} print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `Wireless interface created successfully using ${interfaceType}:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "list_wireless_interfaces",
    title: "List Wireless Interfaces",
    annotations: READ,
    description:
      "Lists all wireless interfaces (`/interface wifi`, `/interface wifiwave2`, `/interface wireless`, `/interface wlan`) — probes every supported command path and aggregates results. " +
      "Returns detail including SSID, security/authentication types and configured channel settings, with secrets redacted. " +
      "Filters by name_filter (RouterOS regular expression), disabled_only, or running_only. " +
      "Configured frequencies are NOT proof of the current operating channel; use get_wireless_interface_status. " +
      "For full property detail on a single interface use get_wireless_interface; to see currently connected clients use get_wireless_registration_table. " +
      "Falls back to `/interface print` with debugging info when no wireless interfaces match, to help identify the correct path on the device.",
    inputSchema: {
      name_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
      running_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Listing wireless interfaces with filters: name=${a.name_filter}`);

      // Try multiple interface types to ensure we find all wireless interfaces.
      const interfaceTypesToTry = [
        "/interface wifi",
        "/interface wifiwave2",
        "/interface wireless",
        "/interface wlan",
      ];

      const allResults: string[] = [];
      const workingTypes: string[] = [];

      for (const interfaceType of interfaceTypesToTry) {
        const filters: string[] = [];
        if (a.name_filter) filters.push(`name~${quoteValue(a.name_filter)}`);
        if (a.disabled_only) filters.push("disabled=yes");
        if (a.running_only) filters.push("running=yes");

        const cmd = new Cmd(`${interfaceType} print detail`);
        if (filters.length) cmd.raw(`where ${filters.join(" and ")}`);

        const result = await executeMikrotikCommand(cmd.build(), ctx);
        if (commandUnsupported(result)) continue;
        if (looksLikeError(result))
          return `Failed to list wireless interfaces: ${redactSecrets(result)}`;

        if (!isEmpty(result)) {
          workingTypes.push(interfaceType);
          allResults.push(`=== ${interfaceType.toUpperCase()} ===\n${redactSecrets(result)}`);
        }
      }

      if (allResults.length) {
        return `WIRELESS INTERFACES:\n\n${allResults.join("\n\n")}`;
      }

      // If no results found, show all interfaces to help debug.
      const allInterfaces = await executeMikrotikCommand("/interface print", ctx);
      return `No wireless interfaces found matching the criteria.

DEBUGGING INFO:
Working interface types: ${workingTypes.length ? workingTypes.join(", ") : "None detected"}

ALL INTERFACES ON DEVICE:
${allInterfaces}

NOTE: If you see wireless interfaces above, they might be using a different command structure.`;
    },
  }),

  defineTool({
    name: "get_wireless_interface",
    title: "Get Wireless Interface Details",
    annotations: READ,
    description:
      "Retrieves the full detail of one named wireless interface (`<auto-detected path> print detail where name=...`), " +
      "probing `/interface wifi`, `/interface wifiwave2`, `/interface wireless`, and `/interface wlan` in order. " +
      "Use to inspect SSID, security.authentication-types (allowed WPA2/WPA3 methods), profile references, country and channel settings. " +
      "On modern Wi-Fi since RouterOS 7.15 print detail includes inherited values; on older releases also read actual-configuration. " +
      "Allowed authentication types do not prove which method a client negotiated; missing values do not prove an open network. " +
      "For the ACTUAL operating channel use get_wireless_interface_status, not the configured frequency list. Secrets are redacted.",
    inputSchema: { driver, name: z.string().trim().min(1) },
    async handler(a, ctx) {
      ctx.info(`Getting wireless interface details: name=${a.name}`);

      const interfaceType = await detectWirelessInterfaceType(ctx, a.driver);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";

      const result = await executeMikrotikCommand(
        new Cmd(`${interfaceType} print detail`).raw("where").set("name", a.name).build(),
        ctx,
      );
      if (looksLikeError(result))
        return `Failed to read wireless interface: ${redactSecrets(result)}`;
      if (isEmpty(result)) return `Wireless interface '${a.name}' not found.`;

      let details = redactSecrets(result);
      if (V7_WIFI.includes(interfaceType)) {
        const inherited = await executeMikrotikCommand(
          new Cmd(`${interfaceType} actual-configuration print detail`)
            .raw("where")
            .set("name", a.name)
            .build(),
          ctx,
        );
        if (!commandUnsupported(inherited)) {
          if (looksLikeError(inherited))
            return `Failed to read effective Wi-Fi configuration: ${redactSecrets(inherited)}`;
          if (!isEmpty(inherited))
            details += `\n\nACTUAL CONFIGURATION (older RouterOS):\n${redactSecrets(inherited)}`;
        }
      }
      return `WIRELESS INTERFACE DETAILS:\n\n${details}\n\nConfigured frequencies are allowed choices, not the actual operating channel. Use get_wireless_interface_status for runtime evidence.`;
    },
  }),

  defineTool({
    name: "get_wireless_interface_status",
    title: "Get Actual Wi-Fi Channel and Runtime Status",
    annotations: READ,
    description:
      `Read non-disruptive runtime data (\`<auto-detected Wi-Fi path> monitor <interface> once\`). ` +
      `Supports modern /interface wifi, older wifiwave2 and legacy wireless. Returns actual channel/frequency/width, ` +
      `state and radio statistics when reported by the driver; disabled/inactive radios may not have a current channel. ` +
      `Does NOT scan, disconnect clients or change settings. Pair with get_wireless_interface and get_wireless_security_profile ` +
      `for SSID and configured WPA2/WPA3 security; never invent unavailable runtime fields.${
        monitorHelp
      }`,
    inputSchema: { ...monitorOptions, driver, interface: z.string().trim().min(1) },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx, a.driver);
      if (!path) return "Error: No wireless interface support detected on this device.";
      if (hasMonitorOptions(a)) return readMonitor(path.replaceAll(" ", "/"), a, ctx);
      const result = await executeMikrotikCommand(
        new Cmd(`${path} monitor`).raw(quoteValue(a.interface)).raw("once").build(),
        ctx,
      );
      if (looksLikeError(result) || isEmpty(result))
        return `Failed to read Wi-Fi runtime status: ${redactSecrets(result) || "empty response"}`;
      return `WI-FI RUNTIME STATUS (${path}):\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "remove_wireless_interface",
    title: "Remove Wireless Interface",
    annotations: DESTRUCTIVE,
    description:
      "Permanently remove one wireless interface by name or by driver and stable row ID (numbers). Select the driver on mixed systems. Confirms one match and verifies removal by ID.",
    inputSchema: { driver, name: z.string().trim().min(1).optional(), numbers: rowId.optional() },
    async handler(a, ctx) {
      if ((a.name === undefined) === (a.numbers === undefined))
        return "Error: Supply exactly one interface name or stable row ID.";
      if (a.numbers && !a.driver) return "Error: Select the driver that issued the row ID.";
      const path = await detectWirelessInterfaceType(ctx, a.driver);
      if (!path) return "Error: Wireless driver not available.";
      const id = await resolveSingleRowId(path, "name", a.name, a.numbers, ctx);
      if (!id) return "Error: Wireless interface not found or not uniquely identified.";
      const cmd = new Cmd(`${path} remove`).set("numbers", id);
      if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
        return "Error: RouterOS rejected wireless interface removal.";
      const check = new Cmd(`${path} print count-only where`).set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
        return "Error: Removal unconfirmed. Refresh the interface list before retrying.";
      return `Wireless interface '${a.name ?? id}' removed successfully.`;
    },
  }),

  defineTool({
    name: "enable_wireless_interface",
    title: "Enable Wireless Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables a named wireless interface that is currently disabled (`<auto-detected path> enable [find name=...]`). " +
      "Idempotent — safe to call on an already-enabled interface. " +
      "For the reverse operation use disable_wireless_interface; to change other settings at the same time use update_wireless_interface. " +
      "Obtain the interface name from list_wireless_interfaces.",
    inputSchema: { driver, name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling wireless interface: ${a.name}`);

      const interfaceType = await detectWirelessInterfaceType(ctx, a.driver);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";

      const result = await executeMikrotikCommand(
        `${interfaceType} enable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to enable wireless interface: ${result}`;

      return `Wireless interface '${a.name}' enabled successfully.`;
    },
  }),

  defineTool({
    name: "disable_wireless_interface",
    title: "Disable Wireless Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disables a named wireless interface without removing it (`<auto-detected path> disable [find name=...]`). " +
      "Idempotent — safe to call on an already-disabled interface. " +
      "For the reverse operation use enable_wireless_interface; to delete the interface permanently use remove_wireless_interface. " +
      "Obtain the interface name from list_wireless_interfaces.",
    inputSchema: { driver, name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Disabling wireless interface: ${a.name}`);

      const interfaceType = await detectWirelessInterfaceType(ctx, a.driver);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";

      const result = await executeMikrotikCommand(
        `${interfaceType} disable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to disable wireless interface: ${result}`;

      return `Wireless interface '${a.name}' disabled successfully.`;
    },
  }),

  defineTool({
    name: "scan_wireless_networks",
    title: "Scan for Nearby Wireless Networks",
    annotations: WRITE,
    description:
      "Scans for visible nearby wireless networks/SSIDs/APs in range (`scan number=<id> duration=<n>`). " +
      "DISRUPTIVE: scanning can temporarily disconnect clients. Requires explicit user approval (confirm=true). " +
      "Use to discover external networks — not to list connected clients or read the actual channel without disruption. " +
      "For non-disruptive current-channel evidence use get_wireless_interface_status; for modern RF channel load use scan_wifi_channels. " +
      "For currently associated client stations use get_wireless_registration_table instead. " +
      "`interface` is the local wireless interface name to scan from (e.g. `wlan1`); `duration` is scan time in seconds (default 5). " +
      "Select frequency on modern Wi-Fi or background/passive on legacy wireless. Returns console output or selected JSON columns with as_value. A saved report can contain network identifiers. Do not retry automatically.",
    inputSchema: {
      ...scanOptions,
      driver,
      background: z
        .boolean()
        .optional()
        .describe("Legacy wireless only. Request a background scan where supported."),
      passive: z
        .boolean()
        .optional()
        .describe("Legacy wireless only. Listen without sending probe requests."),
      save_file: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/)
        .optional()
        .describe(
          "Save the native report under a new filename stem in the router root. Requires file access.",
        ),
      as_value: z.boolean().optional().describe("Return selected rows as JSON on RouterOS 7."),
      proplist: z
        .array(z.enum([...new Set([...wifiScanColumns, ...wirelessScanColumns])]))
        .min(1)
        .max(8)
        .refine((v) => new Set(v).size === v.length)
        .optional()
        .describe(
          "Distinct scan columns for the selected driver. See describe_routeros_fields with operation=scan.",
        ),
      confirm: z
        .boolean()
        .default(false)
        .describe("Explicit user approval for a scan that can disconnect Wi-Fi clients."),
    },
    async handler(a, ctx) {
      if (!a.confirm)
        return "Error: Wireless scan can disconnect clients. Obtain explicit user approval and set confirm=true; use get_wireless_interface_status for a non-disruptive read.";
      if ((a.freeze_frame_interval_ms ?? 0) > a.duration * 1000)
        return "Error: Refresh interval exceeds the scan duration.";
      const path = await detectWirelessInterfaceType(ctx, a.driver, a.interface);
      if (!path) return "Error: No matching wireless interface on the selected driver.";
      const modern = V7_WIFI.includes(path);
      if (
        modern ? a.background !== undefined || a.passive !== undefined : a.frequency !== undefined
      )
        return "Error: Use frequency on modern Wi-Fi and background or passive on legacy wireless.";
      const columns: readonly string[] = modern ? wifiScanColumns : wirelessScanColumns;
      if (a.proplist?.some((field: string) => !columns.includes(field)))
        return "Error: Unsupported scan column for this driver.";
      if (a.as_value && !modern && (await isRouterOS6(ctx)))
        return "Error: JSON scans require RouterOS 7.";
      const id = await resolveSingleRowId(path, "name", a.interface, undefined, ctx);
      if (!id) return "Error: Expected one wireless interface.";
      const check = a.save_file
        ? new Cmd("/file print count-only where").raw(`name~${quoted(`^${a.save_file}`)}`).build()
        : undefined;
      if (check && (await executeMikrotikCommand(check, ctx)).trim() !== "0")
        return "Error: File prefix already exists or could not be checked. Choose a new name.";
      const cmd = new Cmd(`${path} scan`)
        .set("number", id)
        .set("duration", `${a.duration}s`)
        .opt("frequency", a.frequency)
        .bool("background", a.background)
        .bool("passive", a.passive)
        .opt("rounds", a.rounds)
        .opt("save-file", a.save_file)
        .opt(
          "freeze-frame-interval",
          a.freeze_frame_interval_ms ? `${a.freeze_frame_interval_ms}ms` : undefined,
        )
        .opt("proplist", a.proplist?.join(","))
        .raw(a.without_paging ? "without-paging" : undefined)
        .raw(a.as_value ? "as-value" : undefined);
      const result = (
        await executeMikrotikCommand(a.as_value ? cmd.jsonResult(true) : cmd.build(), ctx, {
          maxMs: a.duration * 1000 + 10000,
        })
      ).trim();
      if (hasConsoleError(result))
        return "Error: Wireless scan failed. Check the driver and radio before retrying.";
      if (check && (await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Scan file unconfirmed. Check the router before retrying.";
      if (a.as_value) {
        const rows = result === "null" ? "[]" : result.startsWith("{") ? `[${result}]` : result;
        return monitorJSON(
          rows,
          a.proplist ?? [...columns],
          "Error: Invalid wireless scan results.",
          "table",
        );
      }
      if (!result && check) return "Wireless scan file created.";
      return `WIRELESS NETWORK SCAN RESULTS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "scan_wifi_channels",
    title: "Survey Modern Wi-Fi Channel Load (Disruptive)",
    annotations: WRITE,
    description:
      "Runs a bounded /interface wifi (or wifiwave2) frequency-scan to measure channel load, networks, noise floor and signal levels. " +
      "Modern Wi-Fi equivalent of a legacy frequency survey, NOT /interface wireless frequency-monitor. " +
      "DISCONNECTS associated clients/station during the scan; obtain explicit user approval and set confirm=true. " +
      "Runs once as a router-owned background job so temporary SSH loss does not stop the scan; retries only result reads for up to duration + 60 seconds. " +
      "Never use during a strictly read-only/non-disruptive audit; get_wireless_interface_status reads the current channel safely. " +
      "Uses unique report/status files (requires file/test permissions). After recovery, deletes temporary files unless save_file requests a retained report. Returns file paths on timeout. " +
      "Does not auto-tune or modify configuration, and never automatically retries a disruptive scan; frequency-scan availability depends on RouterOS/driver.",
    inputSchema: {
      ...scanOptions,
      save_file: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/)
        .optional()
        .describe(
          "Keep a successful report on the router with this filename prefix and a unique suffix. No paths or overwrites.",
        ),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return native channel rows in JSON. A retained report contains JSON instead of CSV.",
        ),
      proplist: z
        .array(z.enum(wifiSurveyColumns))
        .min(1)
        .max(8)
        .refine((v) => v[0] === "channel" && new Set(v).size === v.length)
        .optional()
        .describe("Unique report columns with channel first."),
      confirm: z
        .boolean()
        .default(false)
        .describe("Explicit user approval to temporarily disconnect Wi-Fi clients."),
    },
    async handler(a, ctx) {
      if (!a.confirm)
        return "Error: Frequency scan disconnects clients. Obtain explicit user approval and set confirm=true.";
      if ((a.freeze_frame_interval_ms ?? 0) > a.duration * 1000)
        return "Error: Refresh interval exceeds the survey duration.";
      const path = await detectWirelessInterfaceType(ctx);
      if (!path || !V7_WIFI.includes(path))
        return "Error: Modern Wi-Fi frequency-scan is unavailable; this tool requires /interface wifi or /interface wifiwave2.";
      return runWifiSurvey(path, a.interface, a.duration, ctx, a);
    },
  }),

  defineTool({
    name: "get_wireless_registration_table",
    title: "Get Wireless Registration Table (Connected Clients)",
    annotations: READ,
    description:
      "Retrieves the wireless registration table — the list of client stations currently associated to this AP (`<auto-detected path> registration-table print detail|stats [where interface=...]`). " +
      "Each row is an actively connected wireless client with its MAC address, signal strength, auth type, band, and when `stats=true` (default false) live TX/RX link rates, packet/byte counters and throughput. " +
      "To discover nearby external APs/SSIDs instead use scan_wireless_networks. " +
      "Optionally filter by interface name; omit to return all clients across all wireless interfaces.",
    inputSchema: {
      driver,
      interface: z.string().optional(),
      stats: z
        .boolean()
        .default(false)
        .describe(
          "When true, prints live per-client TX/RX rates, packet/byte counters, and throughput (`print stats`); when false, prints `print detail`.",
        ),
    },
    async handler(a, ctx) {
      ctx.info(`Getting wireless registration table for interface: ${a.interface}`);

      const interfaceType = await detectWirelessInterfaceType(ctx, a.driver);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";

      const mode = a.stats ? "stats" : "detail";
      const cmd = new Cmd(`${interfaceType} registration-table print ${mode}`);
      if (a.interface) cmd.raw("where").set("interface", a.interface);

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result))
        return `Failed to read wireless clients: ${redactSecrets(result)}`;
      if (isEmpty(result)) return "No wireless clients registered.";

      return `WIRELESS REGISTRATION TABLE:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "list_wifi_radios",
    title: "List Wi-Fi Radios and Hardware Capabilities",
    annotations: READ,
    description:
      "Lists local and CAPsMAN Wi-Fi radios (`/interface wifi radio print detail` or `/interface wifiwave2 radio print detail`), " +
      "showing radio MAC, assigned interface, hardware chipset, TX/RX chains, supported bands/widths, min-antenna-gain, " +
      "current regulatory country, allowed channels, and max regulatory TX power (`current-max-reg-power`). " +
      "Optionally filter by `interface` name. Modern RouterOS v7 Wi-Fi stack only; read-only and non-disruptive.",
    inputSchema: {
      interface: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Optional Wi-Fi interface name to filter radios (e.g. 'wifi 5GHz' or 'wifi1')."),
    },
    async handler(a, ctx) {
      ctx.info(`Listing Wi-Fi radios${a.interface ? ` for interface=${a.interface}` : ""}`);

      const interfaceType = await detectWirelessInterfaceType(ctx);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";
      if (!V7_WIFI.includes(interfaceType)) {
        return `Error: Wi-Fi radio listing requires /interface wifi or /interface wifiwave2 (detected ${interfaceType}).`;
      }

      const cmd = new Cmd(`${interfaceType} radio print detail`);
      if (a.interface) cmd.raw("where").set("interface", a.interface);

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to list Wi-Fi radios: ${redactSecrets(result)}`;
      if (isEmpty(result)) {
        return a.interface
          ? `No Wi-Fi radio found for interface '${a.interface}'.`
          : "No Wi-Fi radios found.";
      }

      return `WI-FI RADIOS (${interfaceType}):\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "check_wireless_support",
    title: "Check Wireless Support and Detected Interface Type",
    annotations: READ,
    description:
      "Diagnoses which wireless subsystem the device supports by running `/system resource print`, `/system package print`, `/interface print`, " +
      "and probing each wireless command path in priority order (`/interface wifi` → `/interface wifiwave2` → `/interface wireless` → `/interface wlan`). " +
      "Returns RouterOS version, installed packages, all interfaces, and the detected wireless command path. " +
      "Use this before other wireless tools when the device's wireless capability is unknown, or when wireless tools are returning unsupported/bad-command errors.",
    async handler(_a, ctx) {
      ctx.info("Checking wireless support");

      const versionResult = await executeMikrotikCommand("/system resource print", ctx);
      const packageResult = await executeMikrotikCommand("/system package print", ctx);
      const interfaceResult = await executeMikrotikCommand("/interface print", ctx);
      const wirelessType = await detectWirelessInterfaceType(ctx);

      return `WIRELESS SUPPORT CHECK:

RouterOS Version:
${versionResult}

Installed Packages:
${packageResult}

Available Interfaces:
${interfaceResult}

Detected Wireless Interface Type: ${wirelessType || "None detected"}

Compatibility Notes:
- RouterOS v7.13+ modern drivers use '/interface wifi'
- Earlier modern drivers use '/interface wifiwave2'
- Legacy drivers use '/interface wireless' on RouterOS v6 OR v7
- Older versions may use '/interface wlan'

USAGE EXAMPLES:
For RouterOS v7.x:
  mikrotik_create_wireless_interface(name="wlan1", ssid="MyNetwork")

For legacy systems:
  mikrotik_create_wireless_interface(name="guest", master_interface="wlan1", ssid="MyNetwork")
`;
    },
  }),

  defineTool({
    name: "create_wireless_security_profile",
    title: "Create a Wi-Fi Security Profile",
    annotations: WRITE,
    description:
      "Create an unassigned Wi-Fi profile. PSK requires passphrase. For enterprise authentication choose WPA2-EAP or modern WPA3-EAP. Configure RADIUS separately for APs. Wi-Fi station EAP options default to server certificate verification. Modern Wi-Fi also supports OWE. Select driver on mixed systems. Supply a new PSK when copying a PSK profile. Wi-Fi copies require disabled=true. Use set_wireless_security_profile to assign it.",
    inputSchema: {
      driver,
      copy_from: addSelectors.copy_from.describe(
        "Stable .id on the selected wifi or wireless driver. Review inherited settings and credentials before use.",
      ),
      ...profileInputs,
      name: z.string().trim().min(1),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      if (a.copy_from && a.driver !== "wifi" && a.driver !== "wireless")
        return "Error: Select driver wifi or wireless when copying by .id.";
      if (a.copy_from && a.driver === "wifi" && !a.disabled)
        return "Error: Stage a Wi-Fi security profile copy with disabled=true.";
      const unsupported = await wifiVersionError(ctx, a, [], "/interface/wifi/security");
      if (unsupported) return unsupported;
      const path = await detectWirelessInterfaceType(ctx, a.driver);
      if (!path)
        return "Error: Requested wireless driver unavailable or no wireless support detected.";
      const modern = V7_WIFI.includes(path);
      const menu = modern ? `${path} security` : `${path} security-profiles`;
      const check = new Cmd(`${menu} print count-only where`).set("name", a.name);
      const cmd = new Cmd(`${menu} add`)
        .set("name", a.name)
        .set("authentication-types", a.authentication)
        .opt("comment", a.comment);
      const unique = check.build();
      check.raw("and").set("authentication-types", a.authentication);
      const error = appendProfile(cmd, check, modern, a);
      if (error) return error;
      if (a.copy_from) {
        const source = new Cmd(`${menu} print count-only where`).set(".id", a.copy_from);
        if (!modern) {
          // RouterOS also copies credentials for authentication methods the new profile won't use.
          source.raw(noLegacyKeys);
          if (!a.passphrase) source.raw('and wpa2-pre-shared-key=""');
          if (!a.management_protection_key) source.raw('and management-protection-key=""');
          if (!a.mschapv2_password) source.raw('and mschapv2-password=""');
        }
        if ((await executeMikrotikCommand(source.build(), ctx)).trim() !== "1")
          return "Error: Security profile source missing or contains credentials without replacements.";
        cmd.set("copy-from", a.copy_from);
      }
      if ((await executeMikrotikCommand(unique, ctx)).trim() !== "0")
        return "Error: Profile name already used or availability could not be verified.";
      try {
        const response = await executeMikrotikCommand(cmd.build(), ctx);
        if (looksLikeError(response)) return "Error: RouterOS rejected Wi-Fi profile creation.";
      } catch {
        return "Error: Wi-Fi profile creation was interrupted. Check the profile before retrying.";
      }
      return (await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() === "1"
        ? "Wi-Fi security profile created."
        : "Error: Wi-Fi profile creation not confirmed. Inspect before retrying.";
    },
  }),

  defineTool({
    name: "list_wireless_security_profiles",
    title: "List Wi-Fi Security Profiles (Modern and Legacy)",
    annotations: READ,
    description:
      "Reads modern /interface wifi security (or wifiwave2 security) and legacy /interface wireless security-profiles, auto-detected. " +
      "Returns authentication-types (allowed WPA2/WPA3 methods), ciphers, management protection, WPS and EAP settings where available. " +
      "Passwords, passphrases and pre-shared keys are redacted. Profiles are presets, not proof of effective interface settings; " +
      "pair with get_wireless_interface to see assigned profiles and overrides. Does not modify the router.",
    inputSchema: { driver },
    async handler(a, ctx) {
      const interfaceType = await detectWirelessInterfaceType(ctx, a.driver);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";
      const menu = V7_WIFI.includes(interfaceType) ? "security" : "security-profiles";
      const result = await executeMikrotikCommand(
        new Cmd(`${interfaceType} ${menu} print detail`).build(),
        ctx,
      );
      if (looksLikeError(result))
        return `Failed to list Wi-Fi security profiles: ${redactSecrets(result)}`;
      if (isEmpty(result))
        return "No Wi-Fi security profiles configured. Security may be set directly on an interface.";
      return `WI-FI SECURITY PROFILES (${interfaceType}):\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_wireless_security_profile",
    title: "Get Wi-Fi Security Profile (Modern and Legacy)",
    annotations: READ,
    description:
      "Reads one named modern wifi/wifiwave2 security profile or legacy wireless security-profiles entry. " +
      "Shows configured WPA2/WPA3 authentication methods, encryption, WPS and management protection where available; secrets are redacted. " +
      "Use the profile name returned by list_wireless_security_profiles or get_wireless_interface. " +
      "An interface override takes precedence over a profile; missing authentication fields do not prove an open network.",
    inputSchema: { driver, name: z.string().trim().min(1) },
    async handler(a, ctx) {
      const interfaceType = await detectWirelessInterfaceType(ctx, a.driver);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";
      const menu = V7_WIFI.includes(interfaceType) ? "security" : "security-profiles";
      const result = await executeMikrotikCommand(
        new Cmd(`${interfaceType} ${menu} print detail`).raw("where").set("name", a.name).build(),
        ctx,
      );
      if (looksLikeError(result))
        return `Failed to read Wi-Fi security profile: ${redactSecrets(result)}`;
      if (isEmpty(result)) return `Wi-Fi security profile '${a.name}' not found.`;
      return `WI-FI SECURITY PROFILE (${interfaceType}):\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "remove_wireless_security_profile",
    title: "Remove a Wi-Fi Security Profile",
    annotations: DESTRUCTIVE,
    description:
      "Remove one named modern or legacy Wi-Fi security profile after checking direct interface assignments. Detach it from interfaces and configuration presets first. RouterOS may reject referenced profiles.",
    inputSchema: { driver, name: z.string().trim().min(1) },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx, a.driver);
      if (!path) return "Error: No wireless interface support detected on this device.";
      const modern = V7_WIFI.includes(path);
      const menu = modern ? `${path} security` : `${path} security-profiles`;
      const check = new Cmd(`${menu} print count-only where`).set("name", a.name).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Could not identify a unique Wi-Fi security profile.";
      const used = new Cmd(`${path} print count-only where`)
        .set(modern ? "security" : "security-profile", a.name)
        .build();
      if ((await executeMikrotikCommand(used, ctx)).trim() !== "0")
        return "Error: Profile assigned to an interface or usage check failed.";
      if (modern) {
        const configs = new Cmd(`${path} configuration print count-only where`)
          .set("security", a.name)
          .build();
        if ((await executeMikrotikCommand(configs, ctx)).trim() !== "0")
          return "Error: Profile referenced by a configuration or usage check failed.";
      }
      const find = new Cmd("find").set("name", a.name).build();
      const result = await executeMikrotikCommand(
        new Cmd(`${menu} remove`).raw(`[${find}]`).build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: RouterOS rejected Wi-Fi profile removal.";
      return (await executeMikrotikCommand(check, ctx)).trim() === "0"
        ? "Wi-Fi security profile removed."
        : "Error: Profile removal not confirmed.";
    },
  }),

  defineTool({
    name: "set_wireless_security_profile",
    title: "Assign a Wi-Fi Security Profile",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Assign an existing named security profile to one Wi-Fi or legacy wireless interface. This can disconnect clients. Check effective settings with get_wireless_interface.",
    inputSchema: {
      driver,
      interface_name: interfaceName(),
      security_profile: z.string().trim().min(1),
    },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx, a.driver);
      if (!path) return "Error: No wireless interface support detected on this device.";
      const modern = V7_WIFI.includes(path);
      const profiles = modern ? "security" : "security-profiles";
      const field = modern ? "security" : "security-profile";
      const count = new Cmd(`${path} ${profiles} print count-only where`).set(
        "name",
        a.security_profile,
      );
      if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== "1")
        return "Error: Could not identify a unique Wi-Fi security profile.";
      const selector = new Cmd("find").set("name", a.interface_name).build();
      const check = new Cmd(`${path} print count-only where`).set("name", a.interface_name);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Could not identify a unique wireless interface.";
      const result = await executeMikrotikCommand(
        new Cmd(`${path} set`).raw(`[${selector}]`).set(field, a.security_profile).build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: Failed to assign the Wi-Fi security profile.";
      const verified = await executeMikrotikCommand(
        check.raw("and").set(field, a.security_profile).build(),
        ctx,
      );
      return verified.trim() === "1"
        ? "Wi-Fi security profile assigned and verified."
        : "Error: Assignment not confirmed. Inspect the interface before retrying.";
    },
  }),

  defineTool({
    name: "create_wireless_access_list",
    title: "Add a Wi-Fi Access Rule",
    annotations: WRITE,
    description:
      "Create an accept, reject or modern query-radius rule on Wi-Fi or legacy wireless. Use mac=any with confirm_group=true to match any MAC. A Wi-Fi mask can also match multiple clients. Preview hides a client passphrase. Copies require disabled=true and an exact client MAC. Earlier matches take priority. Omitting interface applies the rule across interfaces. Check list_wireless_access_list first.",
    inputSchema: {
      driver,
      copy_from: addSelectors.copy_from.describe(
        "Stable .id on the selected wifi or wireless driver. Review inherited settings and credentials before use.",
      ),
      ...wifiAccess.schema,
      ...legacyAccess.schema,
      management_protection_key: managementKey,
      ...accessOptions.schema,
      time: wifiAccessTime.optional(),
      days: wifiDays.optional(),
      place_before: z
        .string()
        .regex(/^(?:\*[0-9a-fA-F]+|\d+)$/)
        .optional()
        .describe("Insert before this stable ID or row position"),
      preview: rulePreview.describe(
        "Resolve position and preview the rule without writing. Client passphrases are hidden.",
      ),
      mac: accessMac,
      confirm_group: confirmWifiGroup,
      passphrase: profileInputs.passphrase.describe(
        "Per-client PSK for an accept rule, 8–63 printable ASCII characters. Cannot be combined with a passphrase group.",
      ),
      action: z.enum(["accept", "reject", "query-radius"]),
      interface: interfaceName().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.copy_from && a.driver !== "wifi" && a.driver !== "wireless")
        return "Error: Select driver wifi or wireless when copying by .id.";
      const address = a.mac === "any" ? undefined : a.mac.toUpperCase();
      const mask: string | undefined = a.mac_address_mask?.toUpperCase();
      if (!address && mask) return "Error: Supply a MAC address when using a mask.";
      if (a.passphrase && !singleWifiClient(address, mask))
        return "Error: A client passphrase requires an exact unicast MAC.";
      if (
        (a.copy_from || a.management_protection_key) &&
        (!a.disabled || !singleWifiClient(address, mask))
      )
        return "Error: Copy or set a management key only for an exact unicast MAC with disabled=true.";
      if (a.passphrase && (a.action !== "accept" || a.multi_passphrase_group))
        return "Error: Use a client passphrase only with accept and without multi_passphrase_group.";
      const path = await detectWirelessInterfaceType(ctx, a.driver);
      if (!path)
        return "Error: Requested wireless driver unavailable or no wireless support detected.";
      const modern = V7_WIFI.includes(path);
      const anyMac = !address || (!modern && address === legacyAnyMac);
      if (anyMac || (mask && mask !== "FF:FF:FF:FF:FF:FF")) {
        const error = wifiGroupError(address, mask, a.confirm_group);
        if (error) return error;
      }
      const cmd = new Cmd(`${path} access-list add`)
        .opt("mac-address", address ?? (modern ? undefined : legacyAnyMac))
        .opt("interface", a.interface)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.management_protection_key && (modern || a.action !== "accept"))
        return "Error: A management key requires a legacy wireless accept rule.";
      if (modern && legacyAccess.supplied(a))
        return "Error: Legacy access options require wireless.";
      if (
        !modern &&
        (wifiAccess.supplied(a) || a.action === "query-radius" || a.vlan_id === "none")
      )
        return "Error: Modern access options require Wi-Fi.";
      if (a.time !== undefined || a.days !== undefined) {
        const [range, ...inline] = a.time?.split(",") ?? [];
        if (inline.length && a.days) return "Error: Supply weekdays only once.";
        const days = a.days ?? (inline.length ? inline.join(",") : undefined);
        const version = modern ? await routerOSVersion(ctx.device) : undefined;
        if (!modern || combinedWifiTime(version)) {
          if (!range || !days)
            return `Error: ${version ? `RouterOS ${version.major}.${version.minor}.${version.patch} WiFi` : "Wireless"} requires both time and weekdays. Use time=8h-18h and days=mon,tue.`;
          cmd.set("time", `${range},${days}`);
        } else if (!version && inline.length) cmd.set("time", a.time!);
        else cmd.opt("time", range).opt("days", days);
      }
      accessOptions.append(cmd, a);
      (modern ? wifiAccess : legacyAccess).append(cmd, a);
      if (a.copy_from) {
        const source = new Cmd(`${path} access-list print count-only where`).set(
          ".id",
          a.copy_from,
        );
        if (!modern) source.raw('and private-key=""');
        if ((await executeMikrotikCommand(source.build(), ctx)).trim() !== "1")
          return "Error: Access rule source missing or has a static private key.";
        cmd.set("copy-from", a.copy_from);
        if (modern && !mask) cmd.set("mac-address-mask", "FF:FF:FF:FF:FF:FF");
      }
      if (modern) cmd.set("action", a.action);
      else cmd.bool("authentication", a.action === "accept");
      if (!modern && (a.management_protection_key || a.copy_from)) {
        cmd.set(
          "management-protection-key",
          a.management_protection_key ? (a.preview ? "***" : a.management_protection_key) : "",
        );
        if (a.copy_from && !a.passphrase) cmd.set("private-pre-shared-key", "");
      }
      if (a.passphrase)
        cmd.set(modern ? "passphrase" : "private-pre-shared-key", a.preview ? "***" : a.passphrase);
      let result: string;
      try {
        result = await executeRuleCreate(
          `${path} access-list`,
          cmd,
          ctx,
          a.place_before,
          a.preview,
        );
      } catch {
        return a.preview
          ? "Error: Access rule preview unavailable."
          : "Error: Access rule creation interrupted. Check the list before retrying.";
      }
      if (a.preview) return result;
      const id = extractCreatedId(result);
      if (looksLikeError(result) || !id)
        return "Error: Access rule creation not confirmed. Inspect list_wireless_access_list before retrying.";
      if (anyMac || mask || a.passphrase || a.copy_from || a.management_protection_key) {
        const check = new Cmd(`${path} access-list print count-only where`)
          .set(".id", id)
          .raw("and");
        if (anyMac && modern) check.raw("!mac-address and !mac-address-mask");
        else check.set("mac-address", address ?? legacyAnyMac);
        if (a.disabled !== undefined) check.raw("and").bool("disabled", a.disabled);
        if (a.management_protection_key) check.raw('and management-protection-key!=""');
        if (!modern && a.copy_from) {
          if (!a.management_protection_key) check.raw('and management-protection-key=""');
          if (!a.passphrase) check.raw('and private-pre-shared-key=""');
        }
        if (mask || (modern && a.copy_from))
          check.raw("and").set("mac-address-mask", mask ?? "FF:FF:FF:FF:FF:FF");
        if (modern) check.raw("and").set("action", a.action);
        else check.raw("and").bool("authentication", a.action === "accept");
        if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
          return `Error: Access rule ${id} unconfirmed. Inspect the rule before retrying.`;
      }
      return `Wi-Fi access rule created: ${id}`;
    },
  }),

  defineTool({
    name: "list_wireless_access_list",
    title: "List Wi-Fi Access Rules",
    annotations: READ,
    description:
      "List ordered /interface wifi access-list or legacy wireless client access rules with stable IDs. Filter by stored MAC, mac=any for rules without a MAC restriction, or interface. This lists configured rules, not connected clients.",
    inputSchema: {
      driver,
      mac: accessMac.optional(),
      interface: z
        .string()
        .regex(/^\S+(?: +\S+)*$/)
        .optional()
        .describe("Exact existing interface name, including embedded spaces"),
    },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx, a.driver);
      if (!path) return "Error: No wireless interface support detected on this device.";
      const modern = V7_WIFI.includes(path);
      const fields = modern
        ? `action,interface,mac-address,disabled,signal-range,comment,mac-address-mask,time${combinedWifiTime(await routerOSVersion(ctx.device)) ? "" : ",days"}`
        : "authentication,forwarding,interface,mac-address,disabled,signal-range,comment,time";
      const cmd = new Cmd(`${path} access-list print as-value`);
      const legacy = await isRouterOS6(ctx);
      if (!legacy) cmd.set("proplist", fields);
      if (a.mac || a.interface) {
        cmd.raw("where");
        if (a.mac === "any" && modern)
          cmd.raw(
            "(!mac-address or (mac-address=00:00:00:00:00:00 and mac-address-mask=00:00:00:00:00:00))",
          );
        else cmd.opt("mac-address", a.mac === "any" ? legacyAnyMac : a.mac?.toUpperCase());
        cmd.raw(a.mac && a.interface ? "and" : undefined).opt("interface", a.interface);
      }
      const result = await executeMikrotikCommand(
        legacy
          ? legacyPrint(cmd.build(), `.id,${fields}`)
          : new Cmd(":put").raw(`[${cmd.build()}]`).build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: Failed to list wireless access rules.";
      return isEmpty(result) ? "No matching wireless access rules." : redactSecrets(result);
    },
  }),

  defineTool({
    name: "remove_wireless_access_list_entry",
    title: "Remove a Wi-Fi Access Rule",
    annotations: DESTRUCTIVE,
    description:
      "Delete one modern or legacy client access rule by its stable .id from list_wireless_access_list. Numeric display positions are not accepted.",
    inputSchema: { driver, entry_id: z.string().regex(/^\*[0-9a-fA-F]+$/) },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx, a.driver);
      if (!path) return "Error: No wireless interface support detected on this device.";
      const check = new Cmd(`${path} access-list print count-only where`)
        .set(".id", a.entry_id)
        .build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Access rule not found or verification failed.";
      const result = await executeMikrotikCommand(
        new Cmd(`${path} access-list remove`).set("numbers", a.entry_id).build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: RouterOS rejected access rule removal.";
      return (await executeMikrotikCommand(check, ctx)).trim() === "0"
        ? "Wi-Fi access rule removed."
        : "Error: Access rule removal not confirmed.";
    },
  }),

  defineTool({
    name: "update_wireless_interface",
    title: "Update Wireless Interface Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates settings on an existing named wireless/Wi-Fi interface (`<auto-detected path> set [find name=...] ...`). " +
      "Supports BOTH modern RouterOS v7 `/interface wifi` (and `wifiwave2`) dotted properties AND legacy `/interface wireless` properties automatically: " +
      "on modern `/interface wifi`, maps `ssid`, `country`, `tx_power`, `hide_ssid`, `multicast_enhance`, `qos_classifier`, `chains` → `configuration.*`; " +
      "`frequency`, `band`, `channel_width`, `skip_dfs_channels` → `channel.*`; " +
      "`authentication_types`, `ft`, `ft_over_ds`, `wps` → `security.*`; " +
      "`rrm`, `wnm`, `steering_profile` → `steering.*`. " +
      "Also supports renaming (`new_name`), toggling `disabled`, updating `comment`/`mtu`/`arp`, and unsetting properties via `unset`. " +
      "Verifies the interface exists before applying; returns 'No updates specified.' if no optional fields are provided. " +
      "To only enable or disable the interface prefer enable_wireless_interface or disable_wireless_interface; " +
      "to create a new interface use create_wireless_interface; to delete one use remove_wireless_interface. " +
      "For inline wifi_passphrase or wifi_eap_password, select driver wifi and a disabled static interface. Supply disabled=true and authentication_types. EAP needs a username, PEAP or TTLS and server certificate verification. For Nv2 use a physical radio with driver wireless. Stage nv2_preshared_key or nv2_sync_secret with disabled=true. Select an Nv2 protocol and enable Nv2 security for a PSK. Sync secrets require a sync-master or sync-slave AP. Credential changes return public state confirmation only. Enable separately.",
    inputSchema: {
      driver,
      unset: unsetProperties,
      name: z.string(),
      new_name: interfaceName().optional().describe("Rename the interface to this (no spaces)."),
      ...wirelessSettings,
      ...nv2Credentials.schema,
    },
    async handler(a, ctx) {
      const nv2Key = nv2Credentials.supplied(a);
      const nv2 = nv2Key || nv2Options.supplied(a) || a.wireless_protocol?.startsWith("nv2");
      const sync = a.nv2_mode?.startsWith("sync-");
      const ap =
        !!a.nv2_sync_secret ||
        [...nv2Options.names.keys()].some(
          (k) => k !== "nv2_security" && a[k as keyof typeof a] !== undefined,
        );
      if (
        nv2Key &&
        (a.driver !== "wireless" ||
          !a.disabled ||
          a.unset?.length ||
          a.wifi_passphrase ||
          a.wifi_eap_password)
      )
        return "Error: Stage Nv2 credentials with driver wireless, disabled=true and no unset or Wi-Fi credentials.";
      // With protocol=any only stations can select an Nv2 network.
      const canUseAny = !ap && (!a.mode || a.mode.startsWith("station"));
      if (
        nv2 &&
        (a.master_interface ||
          (a.wireless_protocol &&
            !a.wireless_protocol.startsWith("nv2") &&
            !(canUseAny && a.wireless_protocol === "any")))
      )
        return "Error: Select an Nv2 protocol on a physical radio.";
      if (a.wireless_protocol === "nv2" && a.security_profile)
        return "Error: Nv2 ignores security_profile. Use nv2_security and nv2_preshared_key.";
      if (ap && a.mode && a.mode !== "ap-bridge" && a.mode !== "bridge")
        return "Error: Configure Nv2 scheduling and synchronization only on an AP.";
      if (a.nv2_sync_secret && a.nv2_mode && !sync)
        return "Error: An Nv2 sync secret requires sync-master or sync-slave.";
      if (a.nv2_mode === "sync-slave" && (a.nv2_downlink_ratio !== undefined || a.tdma_period_size))
        return "Error: A sync-slave inherits the downlink ratio and period from the master.";
      const credentials = a.wifi_passphrase || a.wifi_eap_password;
      if (credentials && (a.driver !== "wifi" || !a.disabled || a.unset?.length))
        return "Error: Select driver wifi, supply disabled=true and omit unset for inline credentials.";
      ctx.info(`Updating wireless interface: name=${a.name}`);

      const interfaceType = await detectWirelessInterfaceType(ctx, a.driver);
      if (!interfaceType)
        return "Error: Requested wireless driver unavailable or no wireless support detected.";

      const verifyOverrides = await prepareWifiOverrides(ctx, interfaceType, "set", a, a.unset);
      if (typeof verifyOverrides === "string") return verifyOverrides;
      let id: string | undefined;
      const check = (id: string, name: string, after = false) => {
        const row = new Cmd(`${interfaceType} print count-only where`)
          .set(".id", id)
          .raw("and")
          .set("name", name);
        if (!nv2) return row.raw("and disabled=yes and !dynamic");
        row.raw('and default-name~"." and (!master-interface or master-interface=none)');
        if (nv2Key) row.raw("and disabled=yes");
        if (a.wireless_protocol === "any" && !a.mode) row.raw('and mode~"^station"');
        if (!a.wireless_protocol) {
          if (!canUseAny) row.raw('and wireless-protocol~"^nv2"');
          else if (a.mode) row.raw('and (wireless-protocol~"^nv2" or wireless-protocol=any)');
          else
            row.raw(
              'and (wireless-protocol~"^nv2" or (wireless-protocol=any and mode~"^station"))',
            );
        }
        if (!a.nv2_mode && (a.nv2_downlink_ratio !== undefined || a.tdma_period_size))
          row.raw("and nv2-mode!=sync-slave");
        if (ap && !a.mode) row.raw("and (mode=ap-bridge or mode=bridge)");
        if (a.nv2_preshared_key && !a.nv2_security) row.raw("and nv2-security=enabled");
        if (a.nv2_sync_secret && !a.nv2_mode)
          row.raw("and (nv2-mode=sync-master or nv2-mode=sync-slave)");
        if ((a.nv2_security || a.nv2_preshared_key) && (after || !a.nv2_preshared_key))
          row.raw('and nv2-preshared-key!=""');
        if ((sync || a.nv2_sync_secret) && (after || !a.nv2_sync_secret))
          row.raw('and nv2-sync-secret!=""');
        if (after) {
          if (a.wireless_protocol) row.raw("and").set("wireless-protocol", a.wireless_protocol);
          if (a.mode) row.raw("and").set("mode", a.mode);
          for (const [key, field] of nv2Options.names) {
            const value = a[key as keyof typeof a];
            if (typeof value === "string" || typeof value === "number")
              row.raw("and").set(field, value);
          }
        }
        return row;
      };
      if (credentials || nv2) {
        if (nv2 && interfaceType !== "/interface wireless")
          return "Error: Nv2 requires legacy wireless.";
        id = await resolveSingleRowId(interfaceType, "name", a.name, undefined, ctx);
        if (!id || (await executeMikrotikCommand(check(id, a.name).build(), ctx)).trim() !== "1")
          return nv2
            ? "Error: Check the physical radio, Nv2 protocol, AP mode and key requirements. Disable before changing credentials."
            : "Error: Expected a disabled static Wi-Fi interface.";
      } else if (verifyOverrides) {
        id = await resolveSingleRowId(interfaceType, "name", a.name, undefined, ctx);
        if (!id) return "Error: Could not verify a unique Wi-Fi interface.";
      } else {
        const count = await executeMikrotikCommand(
          `${interfaceType} print count-only where name=${quoted(a.name)}`,
          ctx,
        );
        if (count.trim() === "0") return `Wireless interface '${a.name}' not found.`;

        if (count.trim() !== "1") return "Error: Could not verify a unique wireless interface.";
      }
      const builder = id
        ? new Cmd(`${interfaceType} set`).set("numbers", id)
        : new Cmd(`${interfaceType} set [find name=${quoted(a.name)}]`);
      const stem = builder.build();
      builder.opt("name", a.new_name);
      const error = applyWirelessSettings(builder, V7_WIFI.includes(interfaceType), a, a.unset);
      if (error) return error;
      const unsupported = await wifiVersionError(ctx, a, a.unset);
      if (unsupported) return unsupported;
      if (V7_WIFI.includes(interfaceType)) {
        const issue = await wifiReferenceError(ctx, interfaceType.replace(" ", "/"), a);
        if (issue) return issue;
      }
      if (nv2Key) nv2Credentials.append(builder, a);
      const cmd = builder.build();
      if (cmd === stem) return "No updates specified.";

      if (id && (credentials || nv2)) {
        const verify = check(id, a.new_name ?? a.name, true);
        if (!nv2) verify.raw("and").set("security.authentication-types", a.authentication_types);
        if (a.wifi_eap_password)
          verify
            .raw("and")
            .set("security.eap-certificate-mode", a.security_eap_certificate_mode)
            .raw("and")
            .set("security.eap-methods", a.security_eap_methods);
        try {
          if (looksLikeError(await executeMikrotikCommand(cmd, ctx)))
            return "Error: RouterOS rejected the Wi-Fi change.";
          const issue = await verifyOverrides?.(id);
          if (issue) return issue;
          if ((await executeMikrotikCommand(verify.build(), ctx)).trim() === "1")
            return nv2
              ? "Verified physical radio and Nv2 settings without reading credentials."
              : "Verified disabled interface and authentication settings without reading credentials.";
        } catch {
          // Transport errors can echo the password. Never replay a credential write.
        }
        return "Error: Wi-Fi update unconfirmed. Verify state before retrying.";
      }
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result))
        return `Failed to update wireless interface: ${redactSecrets(result)}`;
      if (verifyOverrides && id) return (await verifyOverrides(id)) ?? "Wi-Fi overrides verified.";

      const targetName = a.new_name ?? a.name;
      const details = await executeMikrotikCommand(
        `${interfaceType} print detail where name=${quoted(targetName)}`,
        ctx,
      );
      return `Wireless interface updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "list_wifi_countries",
    title: "List Wi-Fi Regulatory Countries",
    annotations: READ,
    description:
      "List available country names and regional variants. Use the exact name for Wi-Fi settings. Uses Wi-Fi console completion on routers without a country table. Check the radio separately for channel and power limits.",
    inputSchema: {
      search: z
        .string()
        .optional()
        .describe("Optional search string to filter countries by name or code."),
    },
    async handler(a, ctx) {
      ctx.info("Listing Wi-Fi regulatory countries");

      // The country list is reference data that may live under a different
      // command tree than the active wifi driver.  On v7 `/interface wifi` the
      // `country` submenu often doesn't exist; it only lives under the legacy
      // `/interface wireless` path — even when the device runs the new driver.
      // Try every known path until one succeeds.
      const countryPaths = [
        "/interface wireless",
        "/interface wifi",
        "/interface wifiwave2",
        "/interface wlan",
      ];

      const filter = a.search ? ` where name~${quoteValue(a.search)}` : "";

      for (const path of countryPaths) {
        const result = await executeMikrotikCommand(`${path} country print${filter}`, ctx).catch(
          () => "",
        );
        if (result && !commandUnsupported(result) && !looksLikeError(result)) {
          if (isEmpty(result)) continue;
          return `WI-FI REGULATORY COUNTRIES:\n\n${result}`;
        }
      }

      if (!(await isRouterOS6(ctx))) {
        const names = await wifiCountries(ctx);
        if (names.size) {
          const search = a.search?.trim().toLowerCase() ?? "";
          const matches = [...names].filter((n) => n.toLowerCase().includes(search));
          return matches.length
            ? `WI-FI REGULATORY COUNTRIES:\n\n${matches.join("\n")}`
            : "No matching regulatory country.";
        }
      }
      return (
        `No countries found${a.search ? ` matching "${a.search}"` : ""} — ` +
        "the device may not expose a country list under any known wireless path."
      );
    },
  }),
  defineTool({
    name: "get_wifi_radio_reg_info",

    title: "Read Wi-Fi radio regulatory ranges",
    annotations: READ,
    description:
      "Read the radio frequency ranges for a country on a specific modern Wi-Fi radio. Use list_wifi_radios first. This does not change the country or transmit settings.",
    inputSchema: {
      radio: z
        .union([z.number().int().min(0), z.string().regex(/^\*[0-9a-fA-F]+$/)])
        .describe("Current radio number or stable ID"),
      country: z.string().trim().min(1).max(100),
      as_value: z.boolean().optional().describe("Return the radio's regulatory ranges as JSON."),
    },
    async handler(a, ctx) {
      const cmd = new Cmd("/interface wifi radio reg-info")
        .set("number", a.radio)
        .set("country", a.country);
      const failure = "Error: Regulatory data unavailable. Check radio, driver and country.";
      const raw = await executeMikrotikCommand(
        a.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
        ctx,
        { maxMs: 10000 },
      ).catch(() => "");
      if (looksLikeError(raw) || isEmpty(raw) || commandUnsupported(raw)) return failure;
      if (!a.as_value) return raw;
      try {
        const range = z.string().min(1);
        const result = z
          .object({ ranges: z.union([range, z.array(range).min(1)]) })
          .parse(JSON.parse(raw));
        return JSON.stringify(result);
      } catch {
        return failure;
      }
    },
  }),
  defineTool({
    name: "get_legacy_wireless_info",

    title: "Read legacy wireless country and channel information",
    annotations: READ,
    description:
      "Read /interface wireless info on legacy drivers. List countries, obtain country limits, hardware capabilities or permitted channel/scan lists. These are configuration lookups and never initiate a live wireless scan. For modern radios use get_wifi_radio_reg_info.",
    inputSchema: {
      topic: z.enum([
        "allowed-channels",
        "country-info",
        "hw-info",
        "country-list",
        "scan-list",
        "default-scan-list",
      ]),
      interface: interfaceName("Legacy wireless interface").optional(),
      country: z.string().trim().min(1).optional(),
      band: legacyBand.optional(),
      channel_width: z
        .enum([
          "10mhz",
          "20/40/80mhz-Ceee",
          "20/40/80mhz-eCee",
          "20/40/80mhz-eeCe",
          "20/40/80mhz-eeeC",
          "20/40mhz-Ce",
          "20/40mhz-eC",
          "20mhz",
          "40mhz-turbo",
          "5mhz",
        ])
        .optional(),
      antenna_gain: routerUint32.optional(),
      dfs_mode: z.enum(["no-radar-detect", "none", "radar-detect"]).optional(),
      frequency_mode: z.enum(["manual-txpower", "regulatory-domain", "superchannel"]).optional(),
      installation: z.enum(["any", "indoor", "outdoor"]).optional(),
    },
    async handler(a, ctx) {
      const channel = ["allowed-channels", "scan-list", "default-scan-list"].includes(a.topic);
      if (
        !channel &&
        [
          a.band,
          a.channel_width,
          a.antenna_gain,
          a.dfs_mode,
          a.frequency_mode,
          a.installation,
        ].some((x) => x !== undefined)
      )
        return "Error: Channel filters are unavailable for this topic.";
      if ((a.topic === "country-info" && !a.country) || (a.topic === "hw-info" && !a.interface))
        return "Error: Specify the required country or interface.";
      if (
        !channel &&
        ((a.country && a.topic !== "country-info") || (a.interface && a.topic !== "hw-info"))
      )
        return "Error: Wrong selector for this topic.";
      const cmd = new Cmd(`/interface wireless info ${a.topic}`)
        .opt("interface", a.interface)
        .opt("country", a.country)
        .opt("band", a.band)
        .opt("channel-width", a.channel_width)
        .opt("antenna-gain", a.antenna_gain)
        .opt("dfs-mode", a.dfs_mode)
        .opt("frequency-mode", a.frequency_mode)
        .opt("installation", a.installation);
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
      if (looksLikeError(raw) || commandUnsupported(raw) || isEmpty(raw))
        return "Error: No legacy wireless information available.";
      return raw;
    },
  }),
  defineTool({
    name: "test_wireless_alignment_audio",

    title: "Test legacy wireless alignment audio",
    annotations: WRITE,
    description:
      "Play one alignment audio test on a legacy wireless device with the wireless-rep package. Sends one numeric test value without changing antenna alignment or starting a scan. Confirm someone onsite expects the sound.",
    inputSchema: {
      test_value: z.number().int().min(1).max(10),
      confirm_audible_test: z.literal(true),
    },
    async handler(a, ctx) {
      const response = await executeMikrotikCommand(
        new Cmd("/interface wireless align test-audio").set("test-value", a.test_value).build(),
        ctx,
        { maxMs: 5000 },
      );
      if (looksLikeError(response))
        return "Error: Alignment audio test rejected. Verify legacy wireless-rep support.";
      return "Alignment test requested. Confirm the sound onsite.";
    },
  }),
  defineTool({
    name: "measure_legacy_radio_counters",

    title: "Measure legacy wireless processing counters",
    annotations: DANGEROUS,
    description:
      "Read one aggregate packet-processing sample on your authorized, isolated test radio. Requires headers-only mode, no file, no streaming, a single channel and an empty buffer. This may interrupt the radio and leave header metadata in router memory. Use describe_routeros_fields with operation=sniff for numeric counters. No packet data or station lists are returned.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      confirm_test_radio: z.string().describe("Repeat the isolated test interface .id."),
      proplist: z
        .array(z.enum(wirelessCounterFields))
        .min(1)
        .max(wirelessCounterFields.length)
        .refine((v) => new Set(v).size === v.length)
        .optional()
        .describe(
          "Distinct counters. Defaults to processed-packets and memory-over-limit-packets.",
        ),
      without_paging: monitorOptions.without_paging,
      as_value: z
        .boolean()
        .optional()
        .describe("Return one JSON object with the selected counters on RouterOS 7."),
    },
    async handler(a, ctx) {
      if (a.confirm_test_radio !== a.id) return "Error: Confirm the test radio.";
      const check = new Cmd("/interface wireless print count-only where")
        .set(".id", a.id)
        .raw("and disabled=no");
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Expected one enabled test radio.";
      if (a.as_value && (await isRouterOS6(ctx))) return "Error: JSON samples require RouterOS 7.";
      const guard = new Cmd(":put").raw(`(${isolatedRadio} && ([${radioPacketCount}] = 0))`);
      if ((await executeMikrotikCommand(guard.build(), ctx)).trim() !== "true")
        return "Error: Verify headers only, single channel, no streaming or file, and empty packet buffer.";
      const columns = a.proplist ?? ["processed-packets", "memory-over-limit-packets"];
      const cmd = new Cmd("/interface wireless sniffer sniff")
        .set("interface", a.id)
        .set("proplist", columns.join(","))
        .raw("once")
        .raw(a.without_paging ? "without-paging" : undefined)
        .raw(a.as_value ? "as-value" : undefined);
      const raw = await executeMikrotikCommand(
        a.as_value ? cmd.jsonResult(true) : cmd.build(),
        ctx,
        { maxMs: 5000 },
      );
      return radioCounters(raw, columns, !!a.as_value);
    },
  }),
  defineTool({
    name: "measure_legacy_channel_load",

    title: "Measure load on the current legacy wireless channel",
    annotations: DANGEROUS,
    description:
      "Take one local bandwidth and airtime sample on an authorized legacy test radio. Requires single-channel mode and an enabled interface. May briefly interrupt connectivity. Returns only aggregate utilization and bandwidth from a recognized channel summary. No station list, files, raw output or changes to the channel plan.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      confirm_test_radio: z
        .string()
        .describe("Repeat the stable .id of your authorized test radio."),
    },
    async handler(a, ctx) {
      if (a.id !== a.confirm_test_radio) return "Error: Confirm the test radio.";
      const check = new Cmd("/interface wireless print count-only where")
        .set(".id", a.id)
        .raw("and disabled=no");
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Expected one enabled test radio.";
      const mode = new Cmd(":put").raw("[/interface wireless snooper get multiple-channels]");
      if ((await executeMikrotikCommand(mode.build(), ctx)).trim() !== "false")
        return "Error: Verify that the wireless snooper is in single-channel mode.";
      const once = new Cmd("/interface wireless snooper snoop").set("interface", a.id).raw("once");
      const raw = await executeMikrotikCommand(once.build(), ctx, { maxMs: 5000 });
      if (looksLikeError(raw)) return "Error: Channel measurement rejected.";
      // Project only the two numeric metrics. Ignore blank lines, fail closed on station views or additional channels.
      const lines = raw
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);
      const header = lines.findIndex((x) =>
        /^(?:#\s+)?BAND\s+FREQ\s+USE\s+BW\s+NET-COUNT\s+STA-COUNT$/i.test(x),
      );
      const row = header >= 0 && lines.length === header + 2 ? lines[header + 1] : undefined;
      const metrics = row?.match(
        /^(?:\d+\s+)?[\w./-]+\s+\d{3,5}(?:MHz)?\s+(\d{1,3}(?:\.\d+)?)%\s+(\d+(?:\.\d+)?[kmgt]?bps)\s+\d+\s+\d+$/i,
      );
      if (!metrics || Number(metrics[1]) > 100)
        return "Error: No single-channel bandwidth summary recognized.";
      return `Channel utilization: ${metrics[1]}%\nBandwidth: ${metrics[2]}`;
    },
  }),
  defineTool({
    name: "save_lab_radio_headers",

    title: "Save one local header sample from an isolated test radio",
    annotations: DANGEROUS,
    description:
      "On a dedicated, isolated bench with exclusive radio access, take one fresh headers-only sample and save it on the router. Requires no streaming, one channel, no file and an empty buffer. Rejects unrelated frames or an existing file. May interrupt the link. Headers contain sensitive metadata. Never downloads data or exports a previous capture.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      basename: z
        .string()
        .regex(/^lab-[a-z][a-z0-9-]{0,30}$/)
        .describe("New local file stem beginning with lab-. No path or extension."),
      exclusive_lab: z.literal(true),
      confirm_target: z.string().describe("Repeat the isolated radio .id, space and file stem."),
    },
    async handler(a, ctx) {
      if (a.confirm_target !== `${a.id} ${a.basename}`)
        return "Error: Confirm the radio and local file stem.";
      const radio = new Cmd("/interface wireless find where")
        .set(".id", a.id)
        .raw("and disabled=no")
        .build();
      const files = new Cmd("/file print count-only as-value where")
        .set("name", a.basename)
        .raw("or")
        .set("name", `${a.basename}.pcap`)
        .raw("or")
        .set("name", `${a.basename}.pcapng`)
        .raw("or")
        .set("name", `${a.basename}.cap`)
        .build();
      const ready = new Cmd(":put").raw(
        `(([:len [${radio}]] = 1) && ([${files}] = 0) && (${isolatedRadio}) && ([${radioPacketCount}] = 0))`,
      );
      if ((await executeMikrotikCommand(ready.build(), ctx)).trim() !== "true")
        return "Error: Verify the radio, new file stem, single channel, header-only settings and empty buffer.";
      const once = new Cmd("/interface wireless sniffer sniff")
        .set("interface", a.id)
        .set("proplist", "processed-packets")
        .raw("once")
        .build();
      const save = new Cmd("/interface wireless sniffer save").set("file-name", a.basename).build();
      // Recheck on-device around the one-shot sample. Do not fetch addresses or frame contents.
      const request = new Cmd(":local labRadio")
        .raw(`[${radio}];`)
        .raw(
          `:if (([:len $labRadio] = 1) && (${isolatedRadio}) && ([${radioPacketCount}] = 0)) do={`,
        )
        .raw(
          ":local labName [/interface wireless get $labRadio name]; :local labMac [/interface wireless get $labRadio mac-address];",
        )
        .raw(`${once}; :local labCount [${radioPacketCount}];`)
        .raw(
          `:if ((${isolatedRadio}) && ($labCount > 0) && ($labCount <= 128) && ([:len [:tostr $labMac]] > 0) && ([${radioPacketCount} where interface=$labName and (src=$labMac or dst=$labMac)] = $labCount) && ([${files}] = 0) && ([${radioPacketCount}] = $labCount)) do={`,
        )
        .raw(`${save}; :put "lab-saved" } }`);
      const raw = await executeMikrotikCommand(request.build(), ctx, { maxMs: 8000 });
      if (looksLikeError(raw) || !raw.split(/\r?\n/).some((line) => line.trim() === "lab-saved"))
        return "Error: Sample not confirmed. Inspect the buffer and local files before retrying.";
      if ((await executeMikrotikCommand(`:put [${files}]`, ctx)).trim() !== "1")
        return "Error: Could not verify the new local file. Inspect storage before retrying.";
      return `Verified a local radio header sample with stem ${a.basename}. Restrict access to the file and remove it when finished.`;
    },
  }),
];
