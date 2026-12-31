import { tlsVersionError } from "../core/routeros-v6";
/** E-mail SMTP client — `/tool e-mail`. */
import { z } from "zod";
import { redactSecrets } from "../utils/redact-secrets";
import { portNumber, tlsVersion } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError } from "../core/routeros";

const smtpOptions = {
  certificate_verification: z.enum(["no", "yes", "yes-without-crl"]).optional(),
  tls_version: tlsVersion.optional(),
  tls: z.enum(["no", "yes", "starttls"]).optional(),
  user: z.string().optional().describe("SMTP username"),
  password: z.string().optional().describe("SMTP password"),
};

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
      return isEmpty(result)
        ? "Unable to read e-mail settings."
        : `E-MAIL SETTINGS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_email_settings",
    title: "Update E-mail (SMTP) Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configures global SMTP settings (`/tool e-mail set`) for router alerts, backups, and script notifications.",
    inputSchema: {
      ...smtpOptions,
      server: z.string().optional().describe("SMTP server hostname or IP"),
      port: z.number().int().min(1).max(65535).optional().describe("SMTP port (e.g. 587, 465, 25)"),
      from: z.string().optional().describe("Default sender address"),
      vrf: z.string().optional().describe("Routing VRF name"),
    },
    async handler(a, ctx) {
      const tlsError = await tlsVersionError(ctx, a.tls_version, "email");
      if (tlsError) return tlsError;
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
      const result = await executeMikrotikCommand(cmd, ctx).catch((err: unknown) => {
        if (a.password !== undefined)
          throw new Error("SMTP settings update unconfirmed. Verify settings before retrying.");
        throw err;
      });
      if (a.password !== undefined && looksLikeError(result))
        return "Failed to update e-mail settings. Verify SMTP configuration.";
      if (looksLikeError(result))
        return `Failed to update e-mail settings: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand("/tool e-mail print", ctx);
      return `E-mail settings updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "send_router_email",
    title: "Send E-mail from Router",
    annotations: WRITE,
    description:
      "Sends an e-mail directly from the MikroTik router (`/tool e-mail send`) using configured " +
      "or overridden SMTP settings. Attach only reviewed files. Per-message credentials require both user and password with explicit TLS and certificate verification (defaults to yes for credentials).",
    inputSchema: {
      to: z.string().describe("Recipient e-mail address or comma-separated addresses"),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return [] after the native empty receipt and router-wide SMTP success. This cannot confirm inbox delivery.",
        ),
      subject: z.string().describe("E-mail subject"),
      body: z.string().optional().describe("Message body"),
      cc: z.string().optional(),
      file: z.string().optional().describe("Comma-separated router filenames to attach"),
      from: z.string().optional(),
      server: z.string().optional(),
      port: portNumber().optional(),
      ...smtpOptions,
    },
    async handler(a, ctx) {
      const auth = a.user !== undefined || a.password !== undefined;
      if (
        auth &&
        (!a.user?.trim() ||
          !a.password ||
          !a.tls ||
          a.tls === "no" ||
          a.certificate_verification === "no")
      )
        return "Error: Provide SMTP user and password together with verified TLS (yes or starttls).";
      const tlsError = await tlsVersionError(ctx, a.tls_version, "email");
      if (tlsError) return tlsError;
      ctx.info("Sending router e-mail");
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
        .opt("certificate-verification", a.certificate_verification ?? (auth ? "yes" : undefined))
        .opt("user", a.user)
        .opt("password", a.password);
      // Older RouterOS can return [] before SMTP rejects the recipient. Poll only the shared status.
      const send = new Cmd(
        ':if ([/tool e-mail get last-status]="in-progress") do={ :put "busy" } else={',
      )
        .raw(a.as_value ? cmd.receiptShape() : cmd.build())
        .raw("; :local outcome [/tool e-mail get last-status];")
        .raw(
          ':for i from=1 to=10 do={ :if ($outcome="in-progress") do={ :delay 200ms; :set outcome [/tool e-mail get last-status] } };',
        )
        .raw(":put $outcome }");
      const uncertain = "Error: E-mail delivery unconfirmed. Check router logs before retrying.";
      const failed = "Failed to send e-mail. Check SMTP settings and router logs.";
      try {
        const result = (await executeMikrotikCommand(send.build(), ctx))
          .trim()
          .replaceAll("\r\n", "\n");
        if (result === "busy") return "Error: Another e-mail is in progress. No message submitted.";
        if (looksLikeError(result) || result.split("\n").at(-1) === "failed") return failed;
        if (result !== (a.as_value ? "array:0\nsucceeded" : "succeeded")) return uncertain;
        return a.as_value
          ? "[]"
          : `E-mail queued for '${a.to}'. Router reports SMTP success. Inbox delivery unverified.`;
      } catch (error) {
        return error instanceof Error && error.message.includes("failure:") ? failed : uncertain;
      }
    },
  }),
];
