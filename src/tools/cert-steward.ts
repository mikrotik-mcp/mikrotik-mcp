/**
 * Certificate Steward — lifecycle helpers on top of the base `/certificate`
 * tools: a one-call expiry audit so a tunnel never silently dies on an expired
 * cert, and Let's Encrypt issuance/renewal via RouterOS's built-in ACME client.
 */
import { applyFileProgress, applyProgress, progressOptions, progressResult } from "./_update-check";
import { certificateLog, certificateLogError, certificateLogOptions } from "./_diagnostic-file";
import { inspectArguments } from "./_checked-write";
import { rowId } from "./_row-operation";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, Cmd } from "../core/routeros";
import { parseCertExpiry } from "../core/routeros-parse";

export const directoryUrl = z.url({ protocol: /^https$/ }).refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password && !url.hash && !url.search && !/\s/.test(value);
});
export const eabId = z
  .string()
  .trim()
  .min(1)
  .optional()
  .describe("External account binding identifier. Requires the matching base64url key.");
export const eabKey = z
  .base64url()
  .min(1)
  .optional()
  .describe("Base64url key from the selected ACME provider. Supply only with the matching EAB ID.");

/** Expose only the new local record. Issuance and validation may still be pending. */
export function certificateRecord(raw: string) {
  try {
    const id = rowId.parse(JSON.parse(raw)?.[".id"]);
    return JSON.stringify({ ".id": id });
  } catch {
    return "Error: Certificate record unconfirmed. Inspect the store before retrying.";
  }
}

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
      "Submit an ACME request for one DNS name. Defaults to Let's Encrypt. RouterOS requires inbound HTTP-01 validation on port 80. Modern releases manage renewal in /certificate. Check the issued certificate and service binding separately. Set directory_url only for a trusted alternate CA on RouterOS with add-acme support. Use as_value for the record ID on modern releases or progress on legacy versions. Sampling intervals and once are legacy only.",
    inputSchema: {
      ...progressOptions,
      ...certificateLogOptions,
      type: z
        .enum(["http-01", "cloud-dns"])
        .optional()
        .describe(
          "Legacy ACME challenge type on routers advertising type. Never migrates to add-acme.",
        ),
      dns_name: z.string().describe("DNS name that resolves to this router, e.g. vpn.example.com"),
      eab_kid: eabId,
      eab_hmac_key: eabKey,
      confirm_dns_name: z
        .string()
        .optional()
        .describe("Repeat dns_name when requesting a new private key."),
      reset_private_key: z
        .boolean()
        .optional()
        .describe(
          "Legacy enable-ssl-certificate only. True replaces the private key. No automatic migration when true.",
        ),
      directory_url: directoryUrl
        .optional()
        .describe(
          "Trusted HTTPS ACME directory URL without credentials, query or fragment. Uses add-acme unless a legacy key, type or log option is supplied.",
        ),
    },
    async handler(a, ctx) {
      if (a.reset_private_key && a.confirm_dns_name !== a.dns_name)
        return "Error: Confirm the DNS name before replacing the private key.";
      if ((a.eab_kid === undefined) !== (a.eab_hmac_key === undefined))
        return "Error: Supply both the external account ID and its key.";
      const logError = certificateLogError(a);
      if (logError) return logError;
      const legacy = new Cmd("/certificate enable-ssl-certificate")
        .set("dns-name", a.dns_name)
        .opt("type", a.type)
        .opt("directory-url", a.directory_url)
        .opt("eab-kid", a.eab_kid)
        .opt("eab-hmac-key", a.eab_hmac_key)
        .bool("reset-private-key", a.reset_private_key);
      const path = "/certificate/enable-ssl-certificate";
      const invalid = a.progress_file
        ? await applyFileProgress(legacy, { ...a, as_value: undefined }, path, ctx)
        : applyProgress(legacy, a, "wait");
      if (invalid) return invalid;
      if (a.type && !(await inspectArguments(path, ctx, true).catch(() => undefined))?.has("type"))
        return "Error: Legacy ACME type unavailable. No request submitted.";
      const describeResult = (result: string) => {
        const failed = looksLikeError(result) || /\[error\]/i.test(result);
        if (failed)
          return `Failed to request ${a.directory_url ? "ACME" : "Let's Encrypt"} certificate for ${a.dns_name}: ${a.eab_kid ? "Review external account binding and device status." : result}`;
        const status = a.eab_kid ? "" : `\n\n${result.trim() || "(device returned no output)"}`;
        return `ACME certificate request submitted for '${a.dns_name}'. Verify issuance and service binding before use.${status}`;
      };
      let result: string;
      try {
        if (a.progress_file) {
          const progress = await certificateLog(legacy, ctx, a.progress_file, a.append);
          if (progress.startsWith("Error:")) return progress;
          if (progress === "migration")
            return "Error: add-acme cannot save legacy progress. No replacement request submitted.";
          if (progress === "failed")
            return "Error: RouterOS reported ACME failure. Review the private log before retrying.";
          if (!progress)
            return "Error: ACME outcome unknown. Check the certificate store before retrying.";
          return a.as_value
            ? JSON.stringify({ progress, verified: false })
            : `ACME progress: ${progress}. Verify issuance and service binding separately.`;
        }
        if (!a.directory_url || a.reset_private_key !== undefined || a.type) {
          try {
            result = await executeMikrotikCommand(
              a.as_value ? legacy.jsonResult(true) : legacy.build(),
              ctx,
            );
          } catch (error) {
            if (!isAcmeMigration(String(error))) throw error;
            result = String(error);
          }
          if (!isAcmeMigration(result)) {
            if (a.as_value || a.once || a.duration || a.without_paging || a.freeze_frame_interval)
              return progressResult(
                result,
                a,
                "progress",
                "Error: ACME progress unconfirmed. Inspect local status before retrying.",
                ["progress"],
                [a.eab_kid, a.eab_hmac_key].filter((v): v is string => !!v),
              );
            return describeResult(result);
          }
        }
        if (a.reset_private_key)
          return "Error: This router requires add-acme, which cannot reset the private key. No replacement request submitted.";
        if (a.type)
          return "Error: Cannot migrate the requested challenge type to add-acme. No replacement request submitted.";
        if (a.once || a.duration || a.freeze_frame_interval || a.without_paging)
          return "Error: add-acme does not sample progress. Omit legacy timing and paging options. No replacement request submitted.";
        const cmd = new Cmd("/certificate add-acme")
          .set("directory-url", a.directory_url ?? "https://acme-v02.api.letsencrypt.org/directory")
          .set("domain-names", a.dns_name)
          .opt("eab-kid", a.eab_kid)
          .opt("eab-key-b64", a.eab_hmac_key);
        const raw = await executeMikrotikCommand(
          a.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
          ctx,
        );
        return a.as_value ? certificateRecord(raw) : describeResult(raw);
      } catch (error) {
        if (a.eab_kid || a.as_value || a.once || a.duration || a.progress_file || a.type)
          return "Error: ACME outcome unknown. Check the certificate store before retrying.";
        throw error;
      }
    },
  }),
];
