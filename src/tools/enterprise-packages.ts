/** Enterprise Packages — `/dude`, `/tr069-client`, `/ip firewall calea`, `/interface bridge calea`. */
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import { portNumber, wholeSecondTimer } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { READ, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError } from "../core/routeros";
import { tableSummaryFields } from "../core/routeros-menus";
import { table } from "./operations/read";

export const enterprisePackagesTools: ToolModule = [
  // ── The Dude — `/dude` ───────────────────────────────────────────────────
  defineTool({
    name: "get_dude_status",
    title: "Get The Dude Server Status",
    annotations: READ,
    description:
      "Reads The Dude network-monitoring server configuration and status (`/dude print`). " +
      "Use section=settings for /dude settings print, which can return no fields. Requires the dude package.",
    inputSchema: { section: z.enum(["server", "settings"]).optional() },
    async handler(a, ctx) {
      const settings = a.section === "settings";
      const cmd = new Cmd(settings ? "/dude settings print" : "/dude print");
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result))
        return "Error: Dude menu unavailable. Check the package and permissions.";
      if (isEmpty(result))
        return settings
          ? "No fields returned by /dude settings print. Use section=server for service status."
          : "The Dude server not configured.";
      return `THE DUDE ${settings ? "SETTINGS" : "SERVER"}:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_dude_settings",
    title: "Update The Dude Server Settings",
    annotations: WRITE_IDEMPOTENT,
    description: "Enables/disables The Dude server or sets its data-directory (`/dude set`).",
    inputSchema: {
      enabled: z.boolean().optional(),
      data_directory: z.string().optional().describe("Storage path for Dude DB, e.g. 'usb1/dude'"),
    },
    async handler(a, ctx) {
      ctx.info("Updating /dude settings");
      const cmd = new Cmd("/dude set")
        .bool("enabled", a.enabled)
        .opt("data-directory", a.data_directory)
        .build();
      if (cmd === "/dude set") return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update Dude settings: ${result}`;
      const details = await executeMikrotikCommand("/dude print", ctx);
      return `The Dude settings updated successfully:\n\n${details}`;
    },
  }),

  // ── TR-069 CWMP Client — `/tr069-client` ─────────────────────────────────
  defineTool({
    name: "get_tr069_client",
    title: "Get TR-069 (CWMP) Client Settings",
    annotations: READ,
    description:
      "Reads TR-069 ACS client configuration (`/tr069-client print`). Requires the `tr069-client` package.",
    async handler(_a, ctx) {
      ctx.info("Getting /tr069-client settings");
      const result = await executeMikrotikCommand("/tr069-client print", ctx);
      return isEmpty(result)
        ? "TR-069 client not configured."
        : `TR-069 CLIENT:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_tr069_client",
    title: "Update TR-069 (CWMP) Client Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configures `/tr069-client set` — ACS URL, credentials, periodic inform interval, and enabled state.",
    inputSchema: {
      client_certificate: z.string().trim().min(1).optional(),
      connection_request_username: z.string().trim().min(1).optional(),
      provisioning_code: z.string().trim().min(1).optional(),
      check_certificate: z.boolean().optional(),
      connection_request_password: z.string().min(1).optional(),

      enabled: z.boolean().optional(),
      vrf: z.string().trim().min(1).optional(),
      acs_url: z.string().optional().describe("ACS server URL"),
      username: z.string().optional(),
      password: z.string().optional(),
      periodic_inform_enabled: z.boolean().optional(),
      periodic_inform_interval: wholeSecondTimer("1s", 1).optional(),
      connection_request_port: portNumber().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Updating /tr069-client settings");
      const cmd = new Cmd("/tr069-client set")
        .bool("enabled", a.enabled)
        .opt("acs-url", a.acs_url)
        .opt("vrf", a.vrf)
        .opt("username", a.username)
        .opt("password", a.password)
        .bool("periodic-inform-enabled", a.periodic_inform_enabled)
        .opt("periodic-inform-interval", a.periodic_inform_interval)
        .opt("client-certificate", a.client_certificate)
        .opt("connection-request-username", a.connection_request_username)
        .opt("provisioning-code", a.provisioning_code)
        .bool("check-certificate", a.check_certificate)
        .opt("connection-request-password", a.connection_request_password)
        .opt("connection-request-port", a.connection_request_port)
        .build();
      if (cmd === "/tr069-client set") return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update TR-069 client: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand("/tr069-client print", ctx);
      return `TR-069 client updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  // ── CALEA Lawful Intercept — `/ip firewall calea` & `/interface bridge calea` ─────
  defineTool({
    name: "list_calea_rules",
    title: "List IP & Bridge CALEA Rules",
    annotations: READ,
    description:
      "Inspect state and counters for up to 128 rules per table on `/ip firewall calea` and `/interface bridge calea`. Requires the `calea` package. Omits match conditions and destinations. Use read_routeros_table with explicit fields for larger tables.",
    async handler(_a, ctx) {
      ctx.info("Listing CALEA rules");
      const results: string[] = [];
      for (const [label, menu] of [
        ["IP", "/ip/firewall/calea"],
        ["BRIDGE", "/interface/bridge/calea"],
      ] as const) {
        const rows = await table(
          ctx,
          `/${menu.slice(1).replaceAll("/", " ")}`,
          tableSummaryFields[menu],
        );
        if (!rows)
          return `Error: Unable to inspect ${label} CALEA rules. Check package support and permissions or page through read_routeros_table with explicit fields.`;
        const lines = rows.map((row) =>
          Object.entries(row)
            .map(([k, v]) => `${k}=${v}`)
            .join(";"),
        );
        results.push(`${label} CALEA RULES:\n\n${lines.join("\n") || "(none)"}`);
      }
      return results.join("\n\n");
    },
  }),
];
