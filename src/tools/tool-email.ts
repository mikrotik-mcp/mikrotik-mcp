/** E-mail SMTP client — `/tool e-mail`. */
import { z } from "zod";
import { portNumber, tlsVersion } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError } from "../core/routeros";

export const emailTools: ToolModule = [
  defineTool({
    name: "get_email_settings",
    title: "Get E-mail (SMTP) Settings",
    annotations: READ,
    description:
      "Reads global SMTP settings configured under `/tool e-mail print` (server, port, TLS mode, " +
      "from address, username, VRF).",
    async handler(_a, ctx) {
      ctx.info("Getting /tool e-mail settings");
      const result = await executeMikrotikCommand("/tool e-mail print", ctx);
      return isEmpty(result) ? "Unable to read e-mail settings." : `E-MAIL SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_email_settings",
    title: "Update E-mail (SMTP) Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configures global SMTP settings (`/tool e-mail set`) for router alerts, backups, and script notifications.",
    inputSchema: {
      certificate_verification: z.enum(["no", "yes", "yes-without-crl"]).optional(),

      server: z.string().optional().describe("SMTP server hostname or IP"),
      port: z.number().int().min(1).max(65535).optional().describe("SMTP port (e.g. 587, 465, 25)"),
      tls_version: tlsVersion.optional(),
      tls: z.enum(["no", "yes", "starttls"]).optional().describe("TLS mode: no, yes, starttls"),
      from: z.string().optional().describe("Default sender address"),
      user: z.string().optional().describe("SMTP username"),
      password: z.string().optional().describe("SMTP password"),
      vrf: z.string().optional().describe("Routing VRF name"),
    },
    async handler(a, ctx) {
      ctx.info("Updating /tool e-mail settings");
      const cmd = new Cmd("/tool e-mail set")
        .opt("server", a.server)
        .opt("port", a.port)
        .opt("tls", a.tls)
        .opt("certificate-verification", a.certificate_verification)
        .opt("tls-version", a.tls_version)
        .opt("from", a.from)
        .opt("user", a.user)
        .opt("password", a.password)
        .opt("vrf", a.vrf)
        .build();
      if (cmd === "/tool e-mail set") return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update e-mail settings: ${result}`;
      const details = await executeMikrotikCommand("/tool e-mail print", ctx);
      return `E-mail settings updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "send_router_email",
    title: "Send E-mail from Router",
    annotations: WRITE,
    description:
      "Sends an e-mail directly from the MikroTik router (`/tool e-mail send`) using configured " +
      "or overridden SMTP settings, optionally attaching a file from the router flash (e.g. backup/export).",
    inputSchema: {
      to: z.string().describe("Recipient e-mail address"),
      subject: z.string().describe("E-mail subject"),
      body: z.string().optional().describe("Message body"),
      cc: z.string().optional(),
      file: z.string().optional().describe("Comma-separated router filenames to attach"),
      from: z.string().optional(),
      server: z.string().optional(),
      port: portNumber().optional(),
      tls_version: tlsVersion.optional(),
      tls: z.enum(["no", "yes", "starttls"]).optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Sending router e-mail to=${a.to}`);
      const cmd = new Cmd("/tool e-mail send")
        .set("to", a.to)
        .set("subject", a.subject)
        .opt("body", a.body)
        .opt("cc", a.cc)
        .opt("file", a.file)
        .opt("from", a.from)
        .opt("server", a.server)
        .opt("port", a.port)
        .opt("tls", a.tls)
        .opt("tls-version", a.tls_version)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to send e-mail: ${result}`;
      return `E-mail queued/sent to '${a.to}'.${result.trim() ? `\n\n${result}` : ""}`;
    },
  }),
];
