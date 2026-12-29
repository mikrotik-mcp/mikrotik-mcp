/**
 * IP Cloud — `/ip cloud`. RouterOS's built-in cloud DDNS: it gives the router a
 * stable `<serial>.sn.mynetname.net` DNS name that tracks its public IP, so you
 * can reach a router on a dynamic WAN address. Includes the advanced `use-local-
 * address` toggle and a force-update action.
 */
import { z } from "zod";
import { wholeSecondTimer } from "../core/schema";
import { routerOSDurationNanos } from "../core/routeros-time";
import { projectedRecords } from "./_projected-rows";
import { routerOSVersion } from "../core/routeros-v6";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE, WRITE_IDEMPOTENT, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, Cmd } from "../core/routeros";

export const cloudInterval = wholeSecondTimer("none", 60);

/** Verify the configured interval, including RouterOS normalization of whole seconds. */
export function cloudIntervalMatches(actual: string, expected: string) {
  if (expected === "none") return actual === "none";
  const nanos = routerOSDurationNanos(expected);
  return nanos !== null && routerOSDurationNanos(actual) === nanos;
}

// Cloud also contains WireGuard private keys, a complete client configuration and a QR code.
const cloudFields = [
  "ddns-enabled",
  "ddns-update-interval",
  "update-time",
  "back-to-home-vpn",
  "vpn-prefer-relay-code",
];
async function cloudValues(ctx: ToolContext, settingsOnly = false) {
  const rows = await projectedRecords(
    new Cmd("/ip cloud print as-value"),
    settingsOnly
      ? cloudFields
      : [
          ...cloudFields,
          "dns-name",
          "public-address",
          "public-address-ipv6",
          "status",
          "warning",
          "vpn-status",
          "vpn-interface",
          "vpn-port",
          "vpn-dns-name",
          "vpn-relay-regions",
          "vpn-relay-rtts",
          "vpn-relay-ipv4-status",
          "vpn-relay-ipv6-status",
          "vpn-relay-addresses",
          "vpn-relay-addresses-ipv6",
        ],
    ctx,
    true,
  );
  return rows && rows.length <= 1 ? (rows[0] ?? {}) : undefined;
}

/** Never include live relay metrics, private keys or client configuration in a reset approval. */
export async function cloudResetState(ctx: ToolContext, args: ReadonlySet<string>) {
  if ([...args].some((key) => !cloudFields.includes(key))) return;
  const row = await cloudValues(ctx, true);
  if (
    !row ||
    !["auto", "yes", "no"].includes(row["ddns-enabled"]) ||
    !cloudInterval.safeParse(row["ddns-update-interval"]).success ||
    !["true", "false"].includes(row["update-time"]) ||
    !["ddns-enabled", "ddns-update-interval", "update-time"].every((key) => args.has(key))
  )
    return;
  const mode = row["back-to-home-vpn"];
  if (args.has("back-to-home-vpn") ? !["enabled", "revoked-and-disabled"].includes(mode) : !!mode)
    return;
  if (!args.has("vpn-prefer-relay-code") && row["vpn-prefer-relay-code"]) return;
  row["update-time"] = row["update-time"] === "true" ? "yes" : "no";
  return JSON.stringify(row);
}

function cloudStatusText(row: Record<string, string> | undefined) {
  if (!row) return "Error: Could not read IP Cloud status.";
  return Object.entries(row)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}: ${v === "true" ? "yes" : v === "false" ? "no" : v}`)
    .join("\n");
}

export async function publicCloudStatus(ctx: ToolContext) {
  return cloudStatusText(await cloudValues(ctx));
}

export const ipCloudTools: ToolModule = [
  defineTool({
    name: "get_ip_cloud",
    title: "Get IP Cloud (DDNS) Status",
    annotations: READ,
    description:
      "Reads the RouterOS cloud DDNS status (`/ip cloud print`) — whether `ddns-enabled` is on, the " +
      "assigned `dns-name` (`<serial>.sn.mynetname.net`), the detected public IPv4/IPv6 address, the " +
      "clock synchronization setting (`update-time`), and the service `status`/warnings. Use this to find the router's stable cloud " +
      "hostname or check why DDNS isn't updating. To change it use set_ip_cloud; to push an update now " +
      "use force_cloud_update. Omits client configurations and keys.",
    async handler(_a, ctx) {
      ctx.info("Reading IP cloud status");
      const result = await publicCloudStatus(ctx);
      if (result.startsWith("Error:")) return result;
      return isEmpty(result) ? "No IP cloud information returned." : `IP CLOUD:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_ip_cloud",
    title: "Configure IP Cloud (DDNS)",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configures RouterOS cloud DDNS (`/ip cloud set`). On 7.17+ false means auto, which still registers a name while Back To Home runs. Use set_back_to_home_vpn separately for VPN changes. Set the DDNS mode with " +
      "`ddns_enabled`, optionally also sync the router clock from the cloud with `update_time`. When " +
      "enabled the router registers a `<serial>.sn.mynetname.net` name that follows its public IP. To " +
      "read the resulting name/status use get_ip_cloud; to force an immediate refresh use " +
      "force_cloud_update; for the local-vs-public address behaviour use set_ip_cloud_advanced. Returns " +
      "the updated cloud status.",
    inputSchema: {
      ddns_enabled: z
        .union([z.boolean(), z.enum(["yes", "auto", "no"])])
        .optional()
        .describe("yes enables DDNS, auto follows Back To Home on 7.17+, no is for older releases"),
      vpn_prefer_relay_code: z
        .string()
        .trim()
        .optional()
        .describe("Relay region code from vpn-relay-regions. Empty selects the fastest relay."),
      update_time: z
        .boolean()
        .optional()
        .describe("Allow cloud time synchronization at startup when the NTP client is disabled"),
      ddns_update_interval: cloudInterval.optional().describe(cloudInterval.description!),
    },
    async handler(a, ctx) {
      ctx.info("Configuring IP cloud");
      let mode = a.ddns_enabled;
      if (mode === false || mode === "no" || mode === "auto") {
        const v = await routerOSVersion(ctx.device);
        const modern = v && (v.major > 7 || (v.major === 7 && v.minor >= 17));
        if (modern && mode === "no")
          return "Error: This version accepts auto or yes. Auto keeps DDNS active while Back To Home runs.";
        if (v && !modern && mode === "auto")
          return "Error: Automatic DDNS mode requires RouterOS 7.17 or later.";
        if (mode === false) mode = modern ? "auto" : "no";
      }
      const builder = new Cmd("/ip cloud set")
        .opt("ddns-enabled", mode === true ? "yes" : mode)
        .bool("update-time", a.update_time)
        .opt("ddns-update-interval", a.ddns_update_interval);
      if (a.vpn_prefer_relay_code !== undefined)
        builder.set("vpn-prefer-relay-code", a.vpn_prefer_relay_code);
      const cmd = builder.build();
      if (cmd === "/ip cloud set") return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to configure IP cloud: ${result}`;
      const row = await cloudValues(ctx);
      const status = cloudStatusText(row);
      if (
        !row ||
        !status ||
        (mode !== undefined && row["ddns-enabled"] !== (mode === true ? "yes" : mode)) ||
        (a.update_time !== undefined && row["update-time"] !== String(a.update_time)) ||
        (a.ddns_update_interval !== undefined &&
          !cloudIntervalMatches(row["ddns-update-interval"] ?? "", a.ddns_update_interval)) ||
        (a.vpn_prefer_relay_code !== undefined &&
          (!row["back-to-home-vpn"] || row["vpn-prefer-relay-code"] !== a.vpn_prefer_relay_code))
      )
        return "Error: IP Cloud change unconfirmed. Verify settings before retrying.";
      return `IP cloud updated:\n\n${status}`;
    },
  }),

  defineTool({
    name: "force_cloud_update",
    title: "Force IP Cloud DDNS Update",
    annotations: WRITE,
    description:
      "Forces an immediate cloud DDNS refresh (`/ip cloud force-update`) — pushes the router's current " +
      "public IP to the cloud now instead of waiting for the next scheduled update. Use after a WAN IP " +
      "change or to test connectivity to the cloud service. Requires DDNS to be enabled (see " +
      "set_ip_cloud). Returns the cloud status after the update.",
    async handler(_a, ctx) {
      ctx.info("Forcing IP cloud update");
      const result = await executeMikrotikCommand("/ip cloud force-update", ctx);
      if (looksLikeError(result)) return `Failed to force cloud update: ${result}`;
      const status = await publicCloudStatus(ctx);
      if (!status || status.startsWith("Error:"))
        return "Error: Cloud status unavailable after update request.";
      return `Cloud update requested:\n\n${status}`;
    },
  }),

  defineTool({
    name: "set_ip_cloud_advanced",
    title: "Set IP Cloud Advanced Options",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Sets advanced cloud options (`/ip cloud advanced set`). `use_local_address=true` makes the cloud " +
      "DDNS publish the router's LOCAL address instead of the detected public one (useful behind a " +
      "private WAN / when you reach the router over a VPN). For the main DDNS toggle use set_ip_cloud. " +
      "Returns the updated cloud status.",
    inputSchema: {
      use_local_address: z
        .boolean()
        .describe("Publish the local address (true) instead of the public address (false)"),
    },
    async handler(a, ctx) {
      ctx.info(`Setting IP cloud advanced: use-local-address=${a.use_local_address}`);
      const cmd = new Cmd("/ip cloud advanced set")
        .bool("use-local-address", a.use_local_address)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to set IP cloud advanced: ${result}`;
      const saved = await executeMikrotikCommand(
        ":put [/ip cloud advanced get use-local-address]",
        ctx,
      ).catch(() => "");
      if (saved.trim() !== String(a.use_local_address))
        return "Error: Advanced setting write unconfirmed. Verify before retrying.";
      const status = await publicCloudStatus(ctx);
      if (!status || status.startsWith("Error:"))
        return "Advanced setting verified. IP Cloud status unavailable.";
      return `IP cloud advanced updated:\n\n${status}`;
    },
  }),
];
