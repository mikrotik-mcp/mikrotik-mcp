/**
 * Wireless — `/interface wifi` · `/interface wifiwave2` · `/interface wireless` · `/interface wlan`.
 *
 * Covers wireless interfaces, security profiles, (legacy) access lists,
 * scanning, the registration table, and a support check. RouterOS moved wireless
 * around a lot between v6 and v7, so every tool first auto-detects which wireless
 * command path the device speaks before issuing its real command.
 */
import { projectedRows } from "./_projected-rows";
import { isRouterOS6, legacyPrint } from "../core/routeros-v6";
import {
  DANGEROUS,
  WRITE_IDEMPOTENT,
  WRITE,
  READ,
  DESTRUCTIVE,
  defineTool,
} from "../core/registry";
import { z } from "zod";
import { runWifiSurvey } from "../core/wifi-survey";
import { interfaceName, mtuBytes, unsetProperties } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import {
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

/** Modern Wi-Fi stacks use `security`, rather than legacy `security-profiles`. */
const V7_WIFI = ["/interface wifi", "/interface wifiwave2"];

/**
 * Detects the wireless interface command path supported by the device, trying the
 * v7 paths first and falling back to the legacy ones. Returns null if none work.
 */
async function detectWirelessInterfaceType(ctx: ToolContext): Promise<string | null> {
  ctx.info("Detecting wireless interface type");

  const interfaceTypes = [
    "/interface wifi", // RouterOS v7.x (newest)
    "/interface wifiwave2", // RouterOS v7.x (alternative)
    "/interface wireless", // Legacy drivers on RouterOS v6 or v7
    "/interface wlan", // Older versions
  ];

  let supportedPath: string | null = null;
  for (const interfaceType of interfaceTypes) {
    const result = await executeMikrotikCommand(`${interfaceType} print count-only`, ctx);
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
  return supportedPath;
}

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
      const readMonitor = (fields: string[]) =>
        projectedRows(
          new Cmd("/interface wifi monitor").set("numbers", a.interface).raw("once"),
          fields,
          ctx,
        );
      // Drivers can reject the entire property list when optional telemetry is absent.
      const monitor =
        (await readMonitor([...monitorFields, "signal", "noise-floor"])) ??
        (await readMonitor(monitorFields));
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
      "Creates a wireless interface (`/interface wifi`, `/interface wifiwave2`, `/interface wireless`, or `/interface wlan` — auto-detected per device). " +
      "Use to add a new AP or station interface to the device. " +
      "Modern Wi-Fi maps configuration, security and channel settings. Provide master_interface for a virtual AP. The legacy driver also requires radio_name (e.g. `wlan1`) and optionally accepts mode (default `ap-bridge`), frequency, band, channel_width, and security_profile. " +
      "To modify an existing interface use update_wireless_interface; to see current interfaces use list_wireless_interfaces. " +
      "Returns the created interface's full detail print including its `.id`.",
    inputSchema: {
      master_interface: interfaceName("Parent radio for a virtual Wi-Fi interface").optional(),

      name: interfaceName("Name for the new wireless interface (no spaces)."),
      ssid: z.string().optional(),
      datapath_batman_adv: z.string().trim().min(1).optional(),
      disabled: z.boolean().default(false),
      comment: z.string().optional(),
      radio_name: z
        .string()
        .optional()
        .describe("Required for legacy wireless systems, e.g. 'wlan1'"),
      mode: z
        .enum([
          "ap",
          "ap-bridge",
          "bridge",
          "station",
          "station-pseudobridge",
          "station-bridge",
          "station-wds",
          "ap-bridge-wds",
          "alignment-only",
        ])
        .optional(),
      frequency: z.string().optional(),
      band: z
        .enum([
          "2ghz-ax",
          "5ghz-ax",
          "6ghz-ax",
          "2ghz-be",
          "5ghz-be",
          "6ghz-be",
          "2ghz-b",
          "2ghz-b/g",
          "2ghz-b/g/n",
          "5ghz-a",
          "5ghz-a/n",
          "5ghz-a/n/ac",
          "2ghz-g",
          "2ghz-n",
          "5ghz-n",
          "5ghz-ac",
        ])
        .optional(),
      channel_width: z
        .enum(["20mhz", "40mhz", "80mhz", "160mhz", "20/40mhz-eC", "20/40mhz-Ce"])
        .optional(),
      security_profile: z.string().optional(),
      mtu: mtuBytes().optional().describe("Interface MTU in bytes"),
      arp: z
        .enum(["disabled", "enabled", "proxy-arp", "reply-only", "local-proxy-arp"])
        .optional()
        .describe("ARP mode for the interface"),
      hide_ssid: z.boolean().optional().describe("do not broadcast the SSID in beacons (AP modes)"),
      wireless_protocol: z
        .string()
        .optional()
        .describe("Legacy: wireless protocol, e.g. '802.11', 'nv2', 'nstreme'"),
      scan_list: z
        .string()
        .optional()
        .describe("Legacy: frequencies/ranges to scan (e.g. 'default' or '5180-5320')"),
      frequency_mode: z
        .enum(["manual-txpower", "regulatory-domain", "superchannel"])
        .optional()
        .describe("Legacy: regulatory frequency mode"),
      country: z.string().optional().describe("regulatory country setting (e.g. 'united states')"),
      antenna_gain: z
        .number()
        .int()
        .min(0)
        .max(50)
        .optional()
        .describe("antenna gain in dBi used for tx-power calculations"),
      wds_mode: z
        .enum(["disabled", "dynamic", "dynamic-mesh", "static", "static-mesh"])
        .optional()
        .describe("Legacy: WDS mode"),
      wds_default_bridge: z
        .string()
        .optional()
        .describe("Legacy: bridge that dynamic WDS interfaces are added to"),
      default_authentication: z
        .boolean()
        .optional()
        .describe("Legacy: allow clients not in the access-list to authenticate"),
      default_forwarding: z
        .boolean()
        .optional()
        .describe("Legacy: allow client-to-client forwarding by default"),
      tx_power: z
        .number()
        .int()
        .min(-30)
        .max(40)
        .optional()
        .describe("manual transmit power in dBm"),
      tx_power_mode: z
        .enum(["default", "card-rates", "all-rates-fixed", "manual-table"])
        .optional()
        .describe("Legacy: how tx-power is determined"),
      distance: z
        .string()
        .optional()
        .describe("link distance ('dynamic', 'indoors', or a km value)"),
      disconnect_timeout: z
        .string()
        .optional()
        .describe("Legacy: time before a non-responding client is disconnected"),
    },
    async handler(a, ctx) {
      ctx.info(`Creating wireless interface: name=${a.name}, ssid=${a.ssid}`);

      const interfaceType = await detectWirelessInterfaceType(ctx);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";

      let cmd: string;
      if (interfaceType === "/interface wifi" || interfaceType === "/interface wifiwave2") {
        if (
          [
            a.radio_name,
            a.wireless_protocol,
            a.scan_list,
            a.frequency_mode,
            a.wds_mode,
            a.wds_default_bridge,
            a.default_authentication,
            a.default_forwarding,
            a.tx_power_mode,
            a.disconnect_timeout,
          ].some((v) => v !== undefined)
        )
          return "Error: Legacy wireless options are unavailable on Wi-Fi.";
        if (
          a.mode &&
          !["ap", "ap-bridge", "station", "station-bridge", "station-pseudobridge"].includes(a.mode)
        )
          return "Error: Unsupported Wi-Fi mode.";
        cmd = new Cmd(`${interfaceType} add`)
          .set("name", a.name)
          .opt("master-interface", a.master_interface)
          .opt("configuration.ssid", a.ssid)
          .opt("datapath.batman-adv", a.datapath_batman_adv)
          .opt("configuration.mode", a.mode === "ap-bridge" ? "ap" : a.mode)
          .opt("configuration.country", a.country)
          .opt("configuration.tx-power", a.tx_power)
          .opt("configuration.antenna-gain", a.antenna_gain)
          .opt("configuration.distance", a.distance)
          .bool("configuration.hide-ssid", a.hide_ssid)
          .opt("channel.band", a.band)
          .opt("channel.width", a.channel_width)
          .opt("channel.frequency", a.frequency)
          .opt("security", a.security_profile)
          .flag("disabled", a.disabled)
          .opt("comment", a.comment)
          .opt("mtu", a.mtu)
          .opt("arp", a.arp)
          .build();
      } else {
        // Legacy wireless syntax (RouterOS v6.x and older).
        if (
          a.datapath_batman_adv ||
          a.master_interface ||
          a.mode === "ap" ||
          a.band?.match(/-(ax|be)$/)
        )
          return "Error: Modern Wi-Fi options require the Wi-Fi driver.";
        if (!a.radio_name) {
          return "Error: radio_name is required for legacy wireless systems. Please specify the radio interface (e.g., 'wlan1').";
        }
        cmd = new Cmd(`${interfaceType} add`)
          .set("name", a.name)
          .set("radio-name", a.radio_name)
          .set("mode", a.mode ?? "ap-bridge")
          .opt("ssid", a.ssid)
          .flag("disabled", a.disabled)
          .opt("comment", a.comment)
          .opt("frequency", a.frequency)
          .opt("band", a.band)
          .opt("channel-width", a.channel_width)
          .opt("security-profile", a.security_profile)
          .opt("mtu", a.mtu)
          .opt("arp", a.arp)
          .bool("hide-ssid", a.hide_ssid)
          .opt("wireless-protocol", a.wireless_protocol)
          .opt("scan-list", a.scan_list)
          .opt("frequency-mode", a.frequency_mode)
          .opt("country", a.country)
          .opt("antenna-gain", a.antenna_gain)
          .opt("wds-mode", a.wds_mode)
          .opt("wds-default-bridge", a.wds_default_bridge)
          .bool("default-authentication", a.default_authentication)
          .bool("default-forwarding", a.default_forwarding)
          .opt("tx-power", a.tx_power)
          .opt("tx-power-mode", a.tx_power_mode)
          .opt("distance", a.distance)
          .opt("disconnect-timeout", a.disconnect_timeout)
          .build();
      }

      ctx.info(`Executing command: ${cmd}`);
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to create wireless interface: ${result}`;

      const details = await executeMikrotikCommand(
        `${interfaceType} print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `Wireless interface created successfully using ${interfaceType}:\n\n${details}`;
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
    inputSchema: { name: z.string().trim().min(1) },
    async handler(a, ctx) {
      ctx.info(`Getting wireless interface details: name=${a.name}`);

      const interfaceType = await detectWirelessInterfaceType(ctx);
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
      "Reads one non-disruptive runtime snapshot (`<auto-detected Wi-Fi path> monitor <interface> once`). " +
      "Supports modern /interface wifi, older wifiwave2 and legacy wireless. Returns actual channel/frequency/width, " +
      "state and radio statistics when reported by the driver; disabled/inactive radios may not have a current channel. " +
      "Does NOT scan, disconnect clients or change settings. Pair with get_wireless_interface and get_wireless_security_profile " +
      "for SSID and configured WPA2/WPA3 security; never invent unavailable runtime fields.",
    inputSchema: { interface: z.string().trim().min(1) },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx);
      if (!path) return "Error: No wireless interface support detected on this device.";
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
      "Permanently deletes a named wireless interface (`<auto-detected path> remove [find name=...]`). " +
      "Verifies the interface exists first (count-only check) and returns an error if not found. " +
      "This action is irreversible — to keep the interface but stop traffic use disable_wireless_interface; " +
      "for property changes only use update_wireless_interface.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing wireless interface: name=${a.name}`);

      const interfaceType = await detectWirelessInterfaceType(ctx);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";

      const count = await executeMikrotikCommand(
        `${interfaceType} print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Wireless interface '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `${interfaceType} remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove wireless interface: ${result}`;

      return `Wireless interface '${a.name}' removed successfully.`;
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
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling wireless interface: ${a.name}`);

      const interfaceType = await detectWirelessInterfaceType(ctx);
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
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Disabling wireless interface: ${a.name}`);

      const interfaceType = await detectWirelessInterfaceType(ctx);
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
      "Scans for visible nearby wireless networks/SSIDs/APs in range (`<auto-detected path> scan <interface> duration=<n>`). " +
      "DISRUPTIVE: scanning can temporarily disconnect clients. Requires explicit user approval (confirm=true). " +
      "Use to discover external networks — not to list connected clients or read the actual channel without disruption. " +
      "For non-disruptive current-channel evidence use get_wireless_interface_status; for modern RF channel load use scan_wifi_channels. " +
      "For currently associated client stations use get_wireless_registration_table instead. " +
      "`interface` is the local wireless interface name to scan from (e.g. `wlan1`); `duration` is scan time in seconds (default 5). " +
      "Returns raw scan output from the device.",
    inputSchema: {
      interface: z.string().trim().min(1),
      duration: z.number().int().min(1).max(30).default(5),
      confirm: z
        .boolean()
        .default(false)
        .describe("Explicit user approval for a scan that can disconnect Wi-Fi clients."),
    },
    async handler(a, ctx) {
      if (!a.confirm)
        return "Error: Wireless scan can disconnect clients. Obtain explicit user approval and set confirm=true; use get_wireless_interface_status for a non-disruptive read.";
      ctx.info(`Scanning wireless networks on interface: ${a.interface}`);

      const interfaceType = await detectWirelessInterfaceType(ctx);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";

      const scanCmd = new Cmd(`${interfaceType} scan`)
        .raw(quoteValue(a.interface))
        .set("duration", `${a.duration}s`)
        .build();

      const result = await executeMikrotikCommand(scanCmd, ctx);
      if (looksLikeError(result)) return `Failed to scan wireless networks: ${result}`;

      return `WIRELESS NETWORK SCAN RESULTS:\n\n${result}`;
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
      "Captures results through unique temporary report/status files (requires file/test permissions), then removes them after recovery; on timeout reports their paths for later retrieval. " +
      "Does not auto-tune or modify configuration, and never automatically retries a disruptive scan; frequency-scan availability depends on RouterOS/driver.",
    inputSchema: {
      interface: z.string().trim().min(1),
      duration: z.number().int().min(1).max(30).default(5),
      confirm: z
        .boolean()
        .default(false)
        .describe("Explicit user approval to temporarily disconnect Wi-Fi clients."),
    },
    async handler(a, ctx) {
      if (!a.confirm)
        return "Error: Frequency scan disconnects clients. Obtain explicit user approval and set confirm=true.";
      const path = await detectWirelessInterfaceType(ctx);
      if (!path || !V7_WIFI.includes(path))
        return "Error: Modern Wi-Fi frequency-scan is unavailable; this tool requires /interface wifi or /interface wifiwave2.";
      return runWifiSurvey(path, a.interface, a.duration, ctx);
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

      const interfaceType = await detectWirelessInterfaceType(ctx);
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
  mikrotik_create_wireless_interface(name="wlan1", radio_name="wlan1", ssid="MyNetwork")
`;
    },
  }),

  defineTool({
    name: "create_wireless_security_profile",
    title: "Create a Wi-Fi Security Profile",
    annotations: WRITE,
    description:
      "Create a named personal Wi-Fi profile without assigning it. Modern Wi-Fi supports WPA2, WPA3 or mixed PSK. Legacy wireless supports WPA2 only. Use set_wireless_security_profile to assign it.",
    inputSchema: {
      name: z.string().trim().min(1),
      passphrase: z
        .string()
        .min(8)
        .max(63)
        .regex(/^[ -~]+$/)
        .describe("8–63 printable ASCII characters"),
      authentication: z.enum(["wpa2-psk", "wpa3-psk", "wpa2-psk,wpa3-psk"]).default("wpa2-psk"),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx);
      if (!path) return "Error: No wireless interface support detected on this device.";
      const modern = V7_WIFI.includes(path);
      if (!modern && a.authentication !== "wpa2-psk")
        return "Error: Legacy wireless only supports WPA2 for this tool.";
      const menu = modern ? `${path} security` : `${path} security-profiles`;
      const check = new Cmd(`${menu} print count-only where`).set("name", a.name).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "0")
        return "Error: Profile name already used or availability could not be verified.";
      const cmd = new Cmd(`${menu} add`)
        .set("name", a.name)
        .set("authentication-types", a.authentication)
        .opt("comment", a.comment);
      if (modern) cmd.set("passphrase", a.passphrase);
      else cmd.set("mode", "dynamic-keys").set("wpa2-pre-shared-key", a.passphrase);
      try {
        const response = await executeMikrotikCommand(cmd.build(), ctx);
        if (looksLikeError(response)) return "Error: RouterOS rejected Wi-Fi profile creation.";
      } catch {
        return "Error: Wi-Fi profile creation was interrupted. Check the profile before retrying.";
      }
      return (await executeMikrotikCommand(check, ctx)).trim() === "1"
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
    async handler(_a, ctx) {
      const interfaceType = await detectWirelessInterfaceType(ctx);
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
    inputSchema: { name: z.string().trim().min(1) },
    async handler(a, ctx) {
      const interfaceType = await detectWirelessInterfaceType(ctx);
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
    inputSchema: { name: z.string().trim().min(1) },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx);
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
      interface_name: interfaceName(),
      security_profile: z.string().trim().min(1),
    },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx);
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
      "Append a MAC-specific accept or reject rule to /interface wifi access-list or legacy wireless. Earlier matches take priority. Omitting interface applies the rule across interfaces. Check list_wireless_access_list first.",
    inputSchema: {
      mac: z.string().regex(/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i),
      action: z.enum(["accept", "reject"]),
      interface: interfaceName().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx);
      if (!path) return "Error: No wireless interface support detected on this device.";
      const cmd = new Cmd(`${path} access-list add`)
        .set("mac-address", a.mac.toUpperCase())
        .opt("interface", a.interface)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (V7_WIFI.includes(path)) cmd.set("action", a.action);
      else cmd.bool("authentication", a.action === "accept");
      const result = await executeMikrotikCommand(
        new Cmd(":put").raw(`[${cmd.build()}]`).build(),
        ctx,
      );
      const id = extractCreatedId(result);
      if (looksLikeError(result) || !id)
        return "Error: Access rule creation not confirmed. Inspect list_wireless_access_list before retrying.";
      return `Wi-Fi access rule created: ${id}`;
    },
  }),

  defineTool({
    name: "list_wireless_access_list",
    title: "List Wi-Fi Access Rules",
    annotations: READ,
    description:
      "List ordered /interface wifi access-list or legacy wireless client access rules with stable IDs. Optional exact MAC and interface filters. This lists configured rules, not connected clients.",
    inputSchema: {
      mac: z
        .string()
        .regex(/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i)
        .optional(),
      interface: z
        .string()
        .regex(/^\S+(?: +\S+)*$/)
        .optional()
        .describe("Exact existing interface name, including embedded spaces"),
    },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx);
      if (!path) return "Error: No wireless interface support detected on this device.";
      const fields = V7_WIFI.includes(path)
        ? "action,interface,mac-address,disabled,signal-range,comment"
        : "authentication,forwarding,interface,mac-address,disabled,signal-range,comment";
      const cmd = new Cmd(`${path} access-list print as-value`);
      const legacy = await isRouterOS6(ctx);
      if (!legacy) cmd.set("proplist", fields);
      if (a.mac || a.interface)
        cmd
          .raw("where")
          .opt("mac-address", a.mac?.toUpperCase())
          .raw(a.mac && a.interface ? "and" : undefined)
          .opt("interface", a.interface);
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
    inputSchema: { entry_id: z.string().regex(/^\*[0-9a-f]+$/i) },
    async handler(a, ctx) {
      const path = await detectWirelessInterfaceType(ctx);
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
      "Returns the updated interface's full detail print (with secrets redacted).",
    inputSchema: {
      unset: unsetProperties,
      name: z.string(),
      new_name: interfaceName().optional().describe("Rename the interface to this (no spaces)."),
      ssid: z.string().optional(),
      datapath_batman_adv: z.string().trim().min(1).optional(),
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
      mtu: mtuBytes().optional().describe("Interface MTU in bytes"),
      arp: z
        .enum(["disabled", "enabled", "proxy-arp", "reply-only", "local-proxy-arp"])
        .optional()
        .describe("ARP mode for the interface"),
      hide_ssid: z
        .boolean()
        .optional()
        .describe(
          "Do not broadcast the SSID in beacons (AP modes; maps to configuration.hide-ssid on v7 wifi)",
        ),
      wireless_protocol: z
        .string()
        .optional()
        .describe("Legacy: wireless protocol, e.g. '802.11', 'nv2', 'nstreme'"),
      scan_list: z
        .string()
        .optional()
        .describe("Legacy: frequencies/ranges to scan (e.g. 'default' or '5180-5320')"),
      frequency: z
        .string()
        .optional()
        .describe(
          "Operating frequency in MHz (e.g. '2437', '5745', or v7 range/list; maps to channel.frequency on v7 wifi)",
        ),
      band: z
        .string()
        .optional()
        .describe(
          "Band, e.g. '2ghz-ax', '5ghz-ax' (v7 wifi) or '2ghz-b/g/n', '5ghz-a/n/ac' (legacy)",
        ),
      channel_width: z
        .enum([
          "20mhz",
          "40mhz",
          "80mhz",
          "160mhz",
          "20/40mhz",
          "20/40mhz-eC",
          "20/40mhz-Ce",
          "20/40/80mhz",
          "20/40/80/160mhz",
        ])
        .optional()
        .describe("Channel width (maps to channel.width on v7 wifi, channel-width on legacy)"),
      skip_dfs_channels: z
        .enum(["disabled", "10min-cac", "all"])
        .optional()
        .describe("Modern v7 wifi: channel.skip-dfs-channels setting"),
      frequency_mode: z
        .enum(["manual-txpower", "regulatory-domain", "superchannel"])
        .optional()
        .describe("Legacy: regulatory frequency mode"),
      country: z
        .string()
        .optional()
        .describe(
          "Regulatory country setting (e.g. 'Taiwan', 'United States'; maps to configuration.country on v7 wifi)",
        ),
      chains: z
        .string()
        .optional()
        .describe("Modern v7 wifi: TX/RX chain list, e.g. '0,1' (maps to configuration.chains)"),
      multicast_enhance: z
        .enum(["disabled", "enabled"])
        .optional()
        .describe(
          "Modern v7 wifi: configuration.multicast-enhance (converts multicast to unicast for clients)",
        ),
      qos_classifier: z
        .enum(["priority", "dscp-high-3-bits", "dscp-low-3-bits"])
        .optional()
        .describe("Modern v7 wifi: configuration.qos-classifier (WMM QoS mapping)"),
      authentication_types: z
        .string()
        .optional()
        .describe(
          "Modern v7 wifi: security.authentication-types, e.g. 'wpa2-psk,wpa3-psk' or 'wpa3-psk'",
        ),
      ft: z
        .boolean()
        .optional()
        .describe("Modern v7 wifi: security.ft (802.11r Fast BSS Transition roaming)"),
      ft_over_ds: z
        .boolean()
        .optional()
        .describe("Modern v7 wifi: security.ft-over-ds (802.11r Fast Transition over DS)"),
      wps: z
        .enum(["disable", "push-button", "push-button-5s", "virtual-push-button-only"])
        .optional()
        .describe("Modern v7 wifi: security.wps mode"),
      rrm: z
        .boolean()
        .optional()
        .describe("Modern v7 wifi: steering.rrm (802.11k Radio Resource Management)"),
      wnm: z
        .boolean()
        .optional()
        .describe("Modern v7 wifi: steering.wnm (802.11v Wireless Network Management)"),
      steering_profile: z
        .string()
        .optional()
        .describe("Modern v7 wifi: named steering profile to assign (`steering=<name>`)"),
      antenna_gain: z
        .number()
        .int()
        .min(0)
        .max(50)
        .optional()
        .describe(
          "Antenna gain in dBi (maps to configuration.antenna-gain on v7 wifi, antenna-gain on legacy)",
        ),
      wds_mode: z
        .enum(["disabled", "dynamic", "dynamic-mesh", "static", "static-mesh"])
        .optional()
        .describe("Legacy: WDS mode"),
      wds_default_bridge: z
        .string()
        .optional()
        .describe("Legacy: bridge that dynamic WDS interfaces are added to"),
      default_authentication: z
        .boolean()
        .optional()
        .describe("Legacy: allow clients not in the access-list to authenticate"),
      default_forwarding: z
        .boolean()
        .optional()
        .describe("Legacy: allow client-to-client forwarding by default"),
      tx_power: z
        .number()
        .int()
        .min(-30)
        .max(40)
        .optional()
        .describe(
          "Manual transmit power in dBm (maps to configuration.tx-power on v7 wifi, tx-power on legacy)",
        ),
      tx_power_mode: z
        .enum(["default", "card-rates", "all-rates-fixed", "manual-table"])
        .optional()
        .describe("Legacy: how tx-power is determined"),
      distance: z
        .string()
        .optional()
        .describe("Legacy: link distance ('dynamic', 'indoors', or a km value)"),
      disconnect_timeout: z
        .string()
        .optional()
        .describe("Legacy: time before a non-responding client is disconnected"),
      security_profile: z
        .string()
        .optional()
        .describe(
          "Security profile name (maps to security=<name> on v7 wifi, security-profile=<name> on legacy)",
        ),
    },
    async handler(a, ctx) {
      ctx.info(`Updating wireless interface: name=${a.name}`);

      const interfaceType = await detectWirelessInterfaceType(ctx);
      if (!interfaceType) return "Error: No wireless interface support detected on this device.";

      const count = await executeMikrotikCommand(
        `${interfaceType} print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Wireless interface '${a.name}' not found.`;

      const isV7Wifi = V7_WIFI.includes(interfaceType);
      const builder = new Cmd(`${interfaceType} set [find name=${quoted(a.name)}]`)
        .opt("name", a.new_name)
        .bool("disabled", a.disabled)
        .opt("comment", a.comment)
        .opt("mtu", a.mtu)
        .opt("arp", a.arp);

      if (isV7Wifi) {
        builder
          .opt("configuration.ssid", a.ssid)
          .opt("datapath.batman-adv", a.datapath_batman_adv)
          .bool("configuration.hide-ssid", a.hide_ssid)
          .opt("configuration.country", a.country)
          .opt("configuration.chains", a.chains)
          .opt("configuration.tx-power", a.tx_power)
          .opt("configuration.antenna-gain", a.antenna_gain)
          .opt("configuration.multicast-enhance", a.multicast_enhance)
          .opt("configuration.qos-classifier", a.qos_classifier)
          .opt("channel.frequency", a.frequency)
          .opt("channel.band", a.band)
          .opt("channel.width", a.channel_width)
          .opt("channel.skip-dfs-channels", a.skip_dfs_channels)
          .opt("security", a.security_profile)
          .opt("security.authentication-types", a.authentication_types)
          .bool("security.ft", a.ft)
          .bool("security.ft-over-ds", a.ft_over_ds)
          .opt("security.wps", a.wps)
          .opt("steering", a.steering_profile)
          .bool("steering.rrm", a.rrm)
          .bool("steering.wnm", a.wnm);
      } else {
        if (a.datapath_batman_adv) return "Error: BATMAN-adv requires the Wi-Fi driver.";
        builder
          .opt("ssid", a.ssid)
          .bool("hide-ssid", a.hide_ssid)
          .opt("wireless-protocol", a.wireless_protocol)
          .opt("scan-list", a.scan_list)
          .opt("frequency", a.frequency)
          .opt("band", a.band)
          .opt("channel-width", a.channel_width)
          .opt("frequency-mode", a.frequency_mode)
          .opt("country", a.country)
          .opt("antenna-gain", a.antenna_gain)
          .opt("wds-mode", a.wds_mode)
          .opt("wds-default-bridge", a.wds_default_bridge)
          .bool("default-authentication", a.default_authentication)
          .bool("default-forwarding", a.default_forwarding)
          .opt("tx-power", a.tx_power)
          .opt("tx-power-mode", a.tx_power_mode)
          .opt("distance", a.distance)
          .opt("disconnect-timeout", a.disconnect_timeout)
          .opt("security-profile", a.security_profile);
      }

      const cmd = builder.unset(a.unset).build();

      // No updates were supplied -> the command would just be the `set [find ...]` stem.
      if (!/[=!]/.test(cmd.slice(cmd.indexOf("]")))) return "No updates specified.";

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result))
        return `Failed to update wireless interface: ${redactSecrets(result)}`;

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
      "Lists all available regulatory country codes for wireless configuration " +
      "(`<auto-detected path> country print`). Each entry shows the country name/code and the " +
      "regulatory constraints it implies (allowed frequencies, max TX power, DFS rules, etc.). " +
      "Use this to discover valid values before setting a country on a wireless interface.",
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
        const result = await executeMikrotikCommand(`${path} country print${filter}`, ctx);
        if (result && !commandUnsupported(result) && !looksLikeError(result)) {
          if (isEmpty(result)) continue;
          return `WI-FI REGULATORY COUNTRIES:\n\n${result}`;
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
        .union([z.number().int().min(0), z.string().regex(/^\*[0-9a-f]+$/i)])
        .describe("Current radio number or stable ID"),
      country: z.string().trim().min(1).max(100),
    },
    async handler(a, ctx) {
      const cmd = new Cmd("/interface wifi radio reg-info")
        .set("number", a.radio)
        .set("country", a.country);
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
      if (looksLikeError(raw) || isEmpty(raw) || commandUnsupported(raw))
        return "Error: Regulatory data unavailable. Check radio, driver and country.";
      return raw;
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
      band: z.string().min(1).optional(),
      channel_width: z.string().min(1).optional(),
      antenna_gain: z.number().int().min(-128).max(127).optional(),
      dfs_mode: z.string().min(1).optional(),
      frequency_mode: z.string().min(1).optional(),
      installation: z.string().min(1).optional(),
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
      "Read one aggregate packet-processing sample on your authorized, isolated test radio. Requires headers-only mode, no file, no streaming, a single channel and an empty buffer. This may interrupt the radio and leave header metadata in router memory. No packet data or station lists are returned.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      confirm_test_radio: z.string().describe("Repeat the isolated test interface .id."),
    },
    async handler(a, ctx) {
      if (a.confirm_test_radio !== a.id) return "Error: Confirm the test radio.";
      const check = new Cmd("/interface wireless print count-only where")
        .set(".id", a.id)
        .raw("and disabled=no");
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Expected one enabled test radio.";
      const guard = new Cmd(":put").raw(
        "([/interface wireless sniffer get only-headers] && ![/interface wireless sniffer get streaming-enabled] && ![/interface wireless sniffer get multiple-channels] && ([:len [/interface wireless sniffer get file-name]] = 0) && ([/interface wireless sniffer packet print count-only] = 0))",
      );
      if ((await executeMikrotikCommand(guard.build(), ctx)).trim() !== "true")
        return "Error: Verify headers only, single channel, no streaming or file, and empty packet buffer.";
      const cmd = new Cmd("/interface wireless sniffer sniff")
        .set("interface", a.id)
        .set("proplist", "processed-packets,memory-over-limit-packets")
        .raw("once");
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 5000 });
      if (looksLikeError(raw)) return "Error: Radio sample rejected.";
      const counts = raw
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter((x) => /^(?:processed-packets|memory-over-limit-packets):\s*\d+$/.test(x));
      return counts.join("\n") || "Error: No supported counters returned.";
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
      const files = new Cmd("/file print count-only where")
        .set("name", a.basename)
        .raw("or")
        .set("name", `${a.basename}.pcap`)
        .raw("or")
        .set("name", `${a.basename}.pcapng`)
        .raw("or")
        .set("name", `${a.basename}.cap`)
        .build();
      const safe =
        "([/interface wireless sniffer get only-headers] = true) && ([/interface wireless sniffer get streaming-enabled] = false) && ([/interface wireless sniffer get multiple-channels] = false) && ([:len [/interface wireless sniffer get file-name]] = 0)";
      const count = "/interface wireless sniffer packet print count-only";
      const ready = new Cmd(":put").raw(
        `(([:len [${radio}]] = 1) && ([${files}] = 0) && (${safe}) && ([${count}] = 0))`,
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
        .raw(`:if (([:len $labRadio] = 1) && (${safe}) && ([${count}] = 0)) do={`)
        .raw(
          ":local labName [/interface wireless get $labRadio name]; :local labMac [/interface wireless get $labRadio mac-address];",
        )
        .raw(`${once}; :local labCount [${count}];`)
        .raw(
          `:if ((${safe}) && ($labCount > 0) && ($labCount <= 128) && ([:len [:tostr $labMac]] > 0) && ([${count} where interface=$labName and (src=$labMac or dst=$labMac)] = $labCount) && ([${files}] = 0) && ([${count}] = $labCount)) do={`,
        )
        .raw(`${save}; :put "lab-saved" } }`);
      const raw = await executeMikrotikCommand(request.build(), ctx, { maxMs: 8000 });
      if (looksLikeError(raw) || !raw.split(/\r?\n/).some((line) => line.trim() === "lab-saved"))
        return "Error: Sample not confirmed. Inspect the buffer and local files before retrying.";
      if ((await executeMikrotikCommand(files, ctx)).trim() !== "1")
        return "Error: Could not verify the new local file. Inspect storage before retrying.";
      return `Verified a local radio header sample with stem ${a.basename}. Restrict access to the file and remove it when finished.`;
    },
  }),
];
