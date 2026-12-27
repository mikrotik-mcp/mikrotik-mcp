/**
 * Certificate Steward — lifecycle helpers on top of the base `/certificate`
 * tools: a one-call expiry audit so a tunnel never silently dies on an expired
 * cert, and Let's Encrypt issuance/renewal via RouterOS's built-in ACME client.
 */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, Cmd } from "../core/routeros";
import { parseCertExpiry } from "../core/routeros-parse";

function isAcmeMigration(message: string): boolean {
  return message
    .toLowerCase()
    .split(/[\r\n\u2028\u2029]/)
    .some((line) => {
      const start = line.indexOf("acme certificates have moved");
      return start !== -1 && line.includes("use /certificate/add-acme", start);
    });
}

export const certStewardTools: ToolModule = [
  defineTool({
    name: "audit_certificate_expiry",
    title: "Audit Certificate Expiry",
    annotations: READ,
    description:
      "Scans every certificate in the device store (`/certificate print detail`) and reports how " +
      "long until each one expires — sorted by urgency, with anything ALREADY EXPIRED or expiring " +
      "within `warn_within_days` (default 30) flagged first. Use this to catch a TLS cert (SSTP, " +
      "API-SSL, hotspot, REST/www-ssl) before it lapses and silently breaks a service. For the full " +
      "detail of one certificate use get_certificate; to obtain/renew a Let's Encrypt cert use " +
      "request_letsencrypt_certificate. Returns a grouped report (expired · expiring soon · ok), " +
      "plus any certs with no parseable expiry (e.g. unsigned templates).",
    inputSchema: {
      warn_within_days: z
        .number()
        .int()
        .min(1)
        .default(30)
        .describe("Flag certificates expiring within this many days as 'expiring soon'"),
    },
    async handler(a, ctx) {
      ctx.info("Auditing certificate expiry");
      const text = await executeMikrotikCommand("/certificate print detail", ctx);
      if (looksLikeError(text)) return `Failed to read certificates: ${text}`;
      if (isEmpty(text)) return "No certificates are installed on this device.";

      const warn = a.warn_within_days;
      const certs = parseCertExpiry(text, Date.now()).sort(
        (x, y) => (x.daysLeft ?? Infinity) - (y.daysLeft ?? Infinity),
      );
      if (certs.length === 0) return "No certificates are installed on this device.";

      const expired = certs.filter((c) => c.daysLeft != null && c.daysLeft < 0);
      const soon = certs.filter((c) => c.daysLeft != null && c.daysLeft >= 0 && c.daysLeft <= warn);
      const ok = certs.filter((c) => c.daysLeft != null && c.daysLeft > warn);
      const unknown = certs.filter((c) => c.daysLeft == null);

      const row = (c: (typeof certs)[number]): string => {
        if (c.daysLeft == null) return `  • ${c.name} — no expiry date`;
        if (c.daysLeft < 0)
          return `  • ${c.name} — EXPIRED ${-c.daysLeft}d ago (${c.invalidAfter})`;
        return `  • ${c.name} — ${c.daysLeft}d left (${c.invalidAfter})`;
      };

      const parts: string[] = [
        `CERTIFICATE EXPIRY AUDIT — ${certs.length} certificate(s), warn threshold ${warn}d`,
        "",
      ];
      if (expired.length) parts.push(`⛔ EXPIRED (${expired.length}):`, ...expired.map(row), "");
      if (soon.length) parts.push(`⚠️  EXPIRING SOON (${soon.length}):`, ...soon.map(row), "");
      if (ok.length) parts.push(`✅ OK (${ok.length}):`, ...ok.map(row), "");
      if (unknown.length) parts.push(`❔ NO EXPIRY (${unknown.length}):`, ...unknown.map(row), "");
      if (!expired.length && !soon.length) {
        parts.push("All certificates with an expiry date are valid beyond the warning threshold.");
      }
      return parts.join("\n").trimEnd();
    },
  }),

  defineTool({
    name: "request_letsencrypt_certificate",
    title: "Request/Renew Let's Encrypt Certificate",
    annotations: WRITE,
    description:
      "Submit an ACME request for one DNS name. Defaults to Let's Encrypt. RouterOS requires inbound HTTP-01 validation on port 80. Modern releases manage renewal in /certificate. Check the issued certificate and service binding separately. Set directory_url only for a trusted alternate CA on RouterOS with add-acme support.",
    inputSchema: {
      dns_name: z.string().describe("DNS name that resolves to this router, e.g. vpn.example.com"),
      directory_url: z
        .url({ protocol: /^https$/ })
        .refine((value) => {
          if (!URL.canParse(value)) return false;
          const url = new URL(value);
          return !url.username && !url.password && !url.hash && !url.search && !/\s/.test(value);
        })
        .optional()
        .describe(
          "Trusted HTTPS ACME directory URL without credentials, query or fragment. Uses /certificate add-acme.",
        ),
    },
    async handler(a, ctx) {
      ctx.info(`Requesting ACME certificate for ${a.dns_name}`);
      const modern = () =>
        executeMikrotikCommand(
          new Cmd("/certificate add-acme")
            .set(
              "directory-url",
              a.directory_url ?? "https://acme-v02.api.letsencrypt.org/directory",
            )
            .set("domain-names", a.dns_name)
            .build(),
          ctx,
        );
      let result: string;
      if (a.directory_url) result = await modern();
      else {
        try {
          result = await executeMikrotikCommand(
            new Cmd("/certificate enable-ssl-certificate").set("dns-name", a.dns_name).build(),
            ctx,
          );
        } catch (error) {
          if (!isAcmeMigration(String(error))) throw error;
          result = String(error);
        }
        // Only retry a legacy command explicitly retired by RouterOS.
        if (isAcmeMigration(result)) result = await modern();
      }
      if (looksLikeError(result) || /\[error\]/i.test(result))
        return `Failed to request ${a.directory_url ? "ACME" : "Let's Encrypt"} certificate for ${a.dns_name}: ${result}`;
      return `ACME certificate request submitted for '${a.dns_name}'. Verify issuance and service binding before use.\n\n${result.trim() || "(device returned no output)"}`;
    },
  }),
];
