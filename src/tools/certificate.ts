/** Certificates — `/certificate`. */
import { readParseAnswer } from "../core/syntax-check";
import { projectedRows } from "./_projected-rows";
import type { ToolContext } from "../core/context";
import { DANGEROUS, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import { looksLikeError, Cmd, quoted, quoteValue } from "../core/routeros";

const certLabel = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/);
const enrollmentInput = {
  request: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("acme"),
      name: certLabel,
      domain: z
        .string()
        .max(253)
        .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i),
    }),
    z.strictObject({
      action: z.literal("scep"),
      name: certLabel,
      template: certLabel,
      url: z.string().url().max(512),
      challenge_password: z.string().min(1).max(256),
    }),
    z.strictObject({
      action: z.literal("create"),
      template: certLabel,
      key_passphrase: z.string().min(12).max(256),
    }),
    z.strictObject({
      action: z.literal("sign"),
      file: z.string().regex(/^[A-Za-z0-9_-]{1,60}\.(?:csr|pem)$/),
      ca: certLabel,
      days: z.number().int().min(1).max(397),
      subject_verified: z.literal(true),
    }),
    z.strictObject({
      action: z.literal("grant"),
      id: z.string().regex(/^\*[0-9a-f]+$/i),
      fingerprint: z.string().regex(/^(?:[A-Fa-f0-9]{2}:?){19,63}[A-Fa-f0-9]{2}$/),
    }),
  ]),
  confirm_target: z
    .string()
    .describe(
      "Repeat action and target separated by spaces. Targets: ACME name and domain, SCEP name and host, create template, sign CA and file, grant ID and fingerprint.",
    ),
};
const publicFields = [".id", "common-name", "issuer", "invalid-before", "invalid-after"];
async function installedCertificates(ctx: ToolContext, where?: Cmd) {
  const rows = await projectedRows(
    new Cmd("/certificate print"),
    [
      ...publicFields,
      "name",
      "serial-number",
      "fingerprint",
      "trusted",
      "key-usage",
      "subject-alt-name",
    ],
    ctx,
    where,
  );
  if (!rows || rows.some((row) => !/^\*[0-9a-f]+$/i.test(row[".id"] ?? "")))
    return "Error: Cannot read public certificate metadata with stable IDs on this device.";
  return rows.length ? JSON.stringify(rows) : "No certificates found matching the criteria.";
}

export const certificateTools: ToolModule = [
  defineTool({
    name: "list_certificates",
    title: "List Certificates",
    annotations: READ,
    description:
      "Lists certificates from the device certificate store (`/certificate`). " +
      "Use to browse all installed certificates — CA, TLS server, client, and self-signed — " +
      "along with their validity, fingerprint, and key-usage flags. " +
      "Returns all entries or those matching an optional partial `name_filter` on the certificate name. " +
      "Includes stable .id values. For public details on a single certificate use `get_certificate`.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      return installedCertificates(
        ctx,
        a.name_filter ? new Cmd("where").raw(`name~${quoted(a.name_filter)}`) : undefined,
      );
    },
  }),
  defineTool({
    name: "get_certificate_settings",
    title: "Get Certificate Trust Settings",
    annotations: READ,
    description:
      "Read global built-in trust store defaults and CRL settings (/certificate settings print).",
    inputSchema: {},
    async handler(_a, ctx) {
      const unavailable =
        "Error: Certificate settings are unsupported or unavailable on this device.";
      try {
        const settings = JSON.parse(
          await executeMikrotikCommand(
            new Cmd("/certificate settings print as-value").jsonResult(true),
            ctx,
          ),
        );
        const result = JSON.stringify(settings, [
          "builtin-trust-store",
          "current-defaults",
          "crl-download",
          "crl-store",
          "crl-use",
        ]);
        return settings &&
          typeof settings === "object" &&
          !Array.isArray(settings) &&
          result !== "{}"
          ? result
          : unavailable;
      } catch {
        return unavailable;
      }
    },
  }),
  defineTool({
    name: "list_builtin_certificates",
    title: "List Built-in CA Certificates",
    annotations: READ,
    description:
      "Read public built-in trust anchors (/certificate builtin print), optionally filtered by common name. Use list_certificates for installed IDs.",
    inputSchema: { name_filter: z.string().optional().describe("Partial common name match") },
    async handler(a, ctx) {
      const rows = await projectedRows(
        new Cmd("/certificate builtin print"),
        [...publicFields, "organization", "skid"],
        ctx,
        a.name_filter ? new Cmd("where").raw(`common-name~${quoted(a.name_filter)}`) : undefined,
      );
      if (!rows)
        return "Error: Built-in certificate menu unsupported or unavailable on this device.";
      return rows.length ? JSON.stringify(rows) : "No matching built-in certificates.";
    },
  }),

  defineTool({
    name: "get_certificate",
    title: "Get Certificate Details",
    annotations: READ,
    description:
      "Retrieves public metadata and the stable .id for a single named certificate. " +
      "Use to inspect a certificate's subject, issuer, expiry date, fingerprint, key-usage flags, and trust status. " +
      "Takes the certificate `name` as a string — use `list_certificates` to find available names. " +
      "For bulk browsing of all certificates use `list_certificates`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      return installedCertificates(ctx, new Cmd("where").raw(`name=${quoted(a.name)}`));
    },
  }),

  defineTool({
    name: "create_certificate",
    title: "Create Certificate Template",
    annotations: WRITE,
    description:
      "Creates an unsigned certificate template in the device store (`/certificate add`). " +
      "Use as the first step in generating a local PKI certificate — sets subject fields " +
      "(common-name, country, organization), RSA key size, validity period in days, and key-usage flags " +
      "(e.g. 'tls-server', 'key-cert-sign'). " +
      "The resulting certificate is NOT yet signed; call `sign_certificate` next to self-sign it " +
      "or sign it with a named CA certificate. " +
      "To register an externally generated cert/key file already on the device filesystem use `import_certificate`. " +
      "Returns the created certificate's full detail including its name.",
    inputSchema: {
      name: z.string().describe("Name for the certificate"),
      common_name: z.string().describe("Common name (CN), e.g. a hostname or domain"),
      key_size: z.number().int().min(1024).max(8192).default(2048).describe("RSA key size in bits"),
      days_valid: z.number().int().min(1).default(365).describe("Validity period in days"),
      key_usage: z.string().optional().describe("Comma-separated key usages, e.g. 'tls-server'"),
      country: z.string().optional().describe("Country code (C), e.g. 'US'"),
      state: z.string().optional().describe("State or province (ST)"),
      locality: z.string().optional().describe("Locality / city (L)"),
      organization: z.string().optional().describe("Organization (O)"),
      unit: z.string().optional().describe("Organizational unit (OU)"),
      subject_alt_name: z
        .string()
        .optional()
        .describe("Subject Alternative Name(s), e.g. 'DNS:example.com,IP:1.2.3.4'"),
      trusted: z
        .boolean()
        .optional()
        .describe("Whether the certificate is trusted for chain verification"),
    },
    async handler(a, ctx) {
      ctx.info(`Creating certificate: name=${a.name}`);
      const cmd = new Cmd("/certificate add")
        .set("name", a.name)
        .set("common-name", a.common_name)
        .opt("key-size", a.key_size)
        .opt("days-valid", a.days_valid)
        .opt("key-usage", a.key_usage)
        .opt("country", a.country)
        .opt("state", a.state)
        .opt("locality", a.locality)
        .opt("organization", a.organization)
        .opt("unit", a.unit)
        .opt("subject-alt-name", a.subject_alt_name)
        .bool("trusted", a.trusted)
        .build();

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to create certificate: ${result}`;

      const details = await executeMikrotikCommand(
        `/certificate print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `Certificate created successfully:\n\n${details}`
        : "Certificate creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "sign_certificate",
    title: "Sign Certificate",
    annotations: WRITE,
    description:
      "Signs an existing certificate template (`/certificate sign`) to produce a valid certificate. " +
      "Omit `ca` to produce a self-signed certificate; supply the name of an existing CA certificate in `ca` " +
      "to issue it under that CA. RouterOS self-signs ONLY a template whose key-usage has key-cert-sign (a CA); " +
      "for a server or client certificate without it (for example digital-signature,key-encipherment,tls-server), " +
      "omitting `ca` fails with 'CA not found': make a CA first and pass it in `ca`. " +
      "IMPORTANT: certificate stores are PER-DEVICE — the template (and the `ca`, if given) must live on the " +
      "SAME router this runs on. A 'CA not found' error with `ca` given usually means the CA was created on a " +
      "different device; verify with list_certificates on this device first (and check the targeting). " +
      "Set the common name (CN) when you create the template (create_certificate), not here — `/certificate sign` " +
      "has no CN option. " +
      "May run for several seconds while the device generates key material. " +
      "Returns the signing operation output from the device.",
    inputSchema: {
      name: z.string().describe("Name of the certificate template to sign"),
      ca: z
        .string()
        .optional()
        .describe(
          "Name of the CA certificate to sign with (must exist on THIS device; omit to self-sign)",
        ),
    },
    async handler(a, ctx) {
      ctx.info(`Signing certificate: name=${a.name}${a.ca ? ` ca=${a.ca}` : " (self-signed)"}`);

      // Pre-flight: the template must exist ON THIS DEVICE. The most common
      // failure — and the real cause of a confusing "CA not found" even when
      // self-signing — is the template/CA having been created on a DIFFERENT
      // router (each device has its own certificate store). Diagnose that
      // clearly instead of letting RouterOS emit a cryptic error.
      const templateCount = await executeMikrotikCommand(
        `/certificate print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (templateCount.trim() === "0") {
        return (
          `Certificate template '${a.name}' was not found on this device. Certificate stores are per-device — ` +
          `create the template here first (create_certificate), and make sure you are targeting the router that holds it ` +
          `(use list_certificates / list_mikrotik_devices to confirm).`
        );
      }
      if (a.ca) {
        const caCount = await executeMikrotikCommand(
          `/certificate print count-only where name=${quoted(a.ca)}`,
          ctx,
        );
        if (caCount.trim() === "0") {
          return (
            `CA certificate '${a.ca}' was not found on this device. The signing CA must exist on the SAME router as ` +
            `the template (certificate stores are per-device). Omit 'ca' to self-sign, or create/import the CA on this device first.`
          );
        }
      }

      const cmd = new Cmd("/certificate sign").raw(quoteValue(a.name)).opt("ca", a.ca).build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) {
        // RouterOS says "CA not found" for a self-sign of a template that may not sign.
        if (!a.ca && /CA not found/i.test(result)) {
          const detail = await executeMikrotikCommand(
            `/certificate print detail where name=${quoted(a.name)}`,
            ctx,
          );
          const usage = detail.match(/key-usage=(\S+)/)?.[1] ?? "";
          if (usage && !usage.split(",").includes("key-cert-sign"))
            return (
              `Not signed: RouterOS cannot self-sign '${a.name}'. Its key-usage is ${usage}, without key-cert-sign, ` +
              `and RouterOS self-signs only a template that has key-cert-sign. Two ways: ` +
              `(1) create a CA template (create_certificate with key_usage "key-cert-sign,crl-sign"), sign it with ` +
              `sign_certificate and no ca, then sign '${a.name}' with ca set to that CA; or ` +
              `(2) remove '${a.name}' and create it again with key-cert-sign added to its key_usage. ` +
              `Device message: ${result.trim()}`
            );
        }
        return `Failed to sign certificate: ${result}`;
      }
      return `Signing certificate '${a.name}'${a.ca ? ` with CA '${a.ca}'` : " (self-signed)"}…\n\n${result}`;
    },
  }),

  defineTool({
    name: "remove_certificate",
    title: "Remove Certificate",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a named certificate from the device store (`/certificate remove [find name=...]`). " +
      "Performs an existence check first and returns an error if the certificate is not found. " +
      "Removing a CA certificate will invalidate any leaf certificates it signed. " +
      "Use `list_certificates` to browse certificate names before removal.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing certificate: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/certificate print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Certificate '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/certificate remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove certificate: ${result}`;
      return `Certificate '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "import_certificate",
    title: "Import Certificate from File",
    annotations: WRITE,
    description:
      "Imports a certificate or private key from a file already present on the device filesystem (`/certificate import`). " +
      "Use when you have uploaded a PEM, DER, or PKCS12 file to the device via FTP/SCP/Winbox and need to " +
      "register it in the certificate store. " +
      "Supply `passphrase` if the key is encrypted, and `name` to label the imported entry in the store. " +
      "To generate a certificate locally on the device instead use `create_certificate` followed by `sign_certificate`.",
    inputSchema: {
      trusted: z
        .boolean()
        .optional()
        .describe(
          "Set trust during import and verify new certificate IDs. Omit for RouterOS defaults. Unsupported devices refuse before import.",
        ),
      file_name: z.string().describe("Name of the certificate/key file to import"),
      passphrase: z.string().optional().describe("Passphrase protecting the imported key, if any"),
      name: z.string().optional().describe("Name to assign to the imported certificate"),
    },
    async handler(a, ctx) {
      ctx.info("Importing certificate");
      const cmd = new Cmd("/certificate import")
        .set("file-name", a.file_name)
        .set("passphrase", a.passphrase ?? "")
        .opt("name", a.name)
        .bool("trusted", a.trusted)
        .build();
      const inventory = () =>
        projectedRows(new Cmd("/certificate print"), [".id", "name", "trusted"], ctx);
      let before: Set<string> | undefined;
      if (a.trusted !== undefined) {
        const unsupported =
          "Error: Cannot confirm support for trusted at import time on this RouterOS version. Nothing imported.";
        const probe = new Cmd("/certificate import")
          .set("file-name", "probe.crt")
          .bool("trusted", a.trusted)
          .build();
        try {
          const parsed = await executeMikrotikCommand(`:put [:parse ${quoted(probe)}]`, {
            ...ctx,
            risk: "READ",
          });
          if (readParseAnswer(parsed, probe) || !parsed.includes(`trusted=${a.trusted}`))
            return unsupported;
        } catch {
          return unsupported;
        }
        const rows = await inventory();
        if (!rows || rows.some((row) => !row[".id"]))
          return "Error: Cannot read stable certificate IDs. Nothing imported.";
        before = new Set(rows.map((row) => row[".id"]!));
      }
      let result: string;
      try {
        result = await executeMikrotikCommand(cmd, ctx);
      } catch {
        return "Failed to confirm import. Check the certificate store before retrying.";
      }
      const counts = result.match(/^\s*certificates-imported:\s*(\d+)\s*$/m);
      if (looksLikeError(result) || /^\s*decryption-failures:\s*[1-9]/m.test(result))
        return "Failed to import certificate. Check the file, passphrase and certificate store.";
      if (!before)
        return `Certificate import completed.${counts ? ` Certificates imported: ${counts[1]}.` : ""}`;
      const added = (await inventory())?.filter((row) => !before.has(row[".id"]!));
      if (
        !added?.length ||
        added.length !== Number(counts?.[1]) ||
        added.some(
          (row) => !/^\*[a-f0-9]+$/i.test(row[".id"] ?? "") || row.trusted !== String(a.trusted),
        )
      )
        return "Error: Import ran but could not verify the requested trust on all new certificate IDs. Inspect list_certificates before retrying.";
      return `Certificate import verified: trusted=${a.trusted ? "yes" : "no"} for ${added.map((row) => row[".id"]).join(", ")}.`;
    },
  }),
  defineTool({
    name: "export_certificate",
    title: "Export a Public Certificate",
    annotations: WRITE,
    description:
      "Export a named public certificate as a .crt file on the router (/certificate export-certificate type=pem). Never exports a private key. Use a new filename stem, then download_file to retrieve it.",
    inputSchema: {
      name: z.string().trim().min(1),
      file_name: z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,80}$/)
        .describe("New filename without extension or directory"),
    },
    async handler(a, ctx) {
      const find = new Cmd("find").set("name", a.name).build();
      const count = new Cmd("/certificate print count-only where").set("name", a.name).build();
      if ((await executeMikrotikCommand(count, ctx)).trim() !== "1")
        return "Error: Certificate missing or ambiguous.";
      const file = `${a.file_name}.crt`;
      const check = new Cmd("/file print count-only where").set("name", file).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "0")
        return "Error: File already exists or could not be checked.";
      const cmd = new Cmd("/certificate export-certificate")
        .raw(`[${find}]`)
        .set("type", "pem")
        .set("file-name", a.file_name);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected certificate export.";
      // CHR can acknowledge export before the file appears. Never repeat the write.
      for (const delay of [0, 250, 500, 1000, 2000]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        const count = (await executeMikrotikCommand(check, ctx)).trim();
        if (count === "1") return `Public certificate exported to ${file}`;
        if (count !== "0") break;
      }
      return "Error: Export not yet confirmed. Check list_files before retrying.";
    },
  }),
  defineTool({
    name: "request_certificate_operation",

    title: "Enroll or approve a certificate request",
    annotations: DANGEROUS,
    description:
      "Request ACME via the default authority for one owned domain, use a trusted HTTPS SCEP endpoint, create an encrypted CSR, sign a reviewed CSR with SHA-256, or grant a fingerprint-verified SCEP request. Validate subject, SANs, key usage and authority independently before issuance. Results omit key and challenge data. Do not retry an uncertain request.",
    inputSchema: enrollmentInput,
    async handler(input, ctx) {
      const { request: r, confirm_target } = z.object(enrollmentInput).parse(input);
      const { action } = r;
      const target =
        r.action === "acme"
          ? [r.name, r.domain]
          : r.action === "scep"
            ? [r.name, new URL(r.url).hostname]
            : r.action === "create"
              ? [r.template]
              : r.action === "sign"
                ? [r.ca, r.file]
                : [r.id, r.fingerprint];
      if (confirm_target !== [action, ...target].join(" "))
        return "Error: Confirm the exact certificate operation.";
      const count = async (cmd: Cmd, n = "1") =>
        (await executeMikrotikCommand(cmd.build(), ctx)).trim() === n;
      const cert = (name: string) =>
        new Cmd("/certificate print count-only where").set("name", name);
      if ((r.action === "acme" || r.action === "scep") && !(await count(cert(r.name), "0")))
        return "Error: Certificate name in use or inaccessible.";
      if ((r.action === "create" || r.action === "scep") && !(await count(cert(r.template))))
        return "Error: Expected a unique certificate template.";
      try {
        let cmd: Cmd;
        switch (r.action) {
          case "acme":
            cmd = new Cmd("/certificate add-acme")
              .set("name", r.name)
              .set("domain-names", r.domain);
            break;
          case "scep": {
            const endpoint = new URL(r.url);
            if (
              endpoint.protocol !== "https:" ||
              endpoint.username ||
              endpoint.password ||
              endpoint.search ||
              endpoint.hash
            )
              return "Error: Require HTTPS without embedded credentials or parameters.";
            cmd = new Cmd("/certificate add-scep")
              .set("name", r.name)
              .set("template", r.template)
              .set("scep-url", endpoint.href)
              .set("challenge-password", r.challenge_password);
            break;
          }
          case "create":
            for (const file of ["certificate-request.pem", "certificate-request_key.pem"]) {
              if (!(await count(new Cmd("/file print count-only where").set("name", file), "0")))
                return "Error: Check existing CSR files before continuing.";
            }
            cmd = new Cmd("/certificate create-certificate-request")
              .set("template", r.template)
              .set("key-passphrase", r.key_passphrase);
            break;
          case "sign":
            if (
              !(await count(cert(r.ca).raw("and authority=yes"))) ||
              !(await count(new Cmd("/file print count-only where").set("name", r.file)))
            )
              return "Error: Expected a local CA and request file.";
            cmd = new Cmd("/certificate sign-certificate-request")
              .set("ca", r.ca)
              .set("file-name", r.file)
              .set("days-valid", r.days)
              .set("digest-algorithm", "sha256");
            break;
          case "grant":
            if (
              !(await count(
                new Cmd("/certificate scep-server requests print count-only where")
                  .set(".id", r.id)
                  .raw("and")
                  .set("req-fingerprint", r.fingerprint),
              ))
            )
              return "Error: Request fingerprint mismatch.";
            cmd = new Cmd("/certificate scep-server requests grant").set("numbers", r.id);
            break;
        }
        const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 60000 });
        if (looksLikeError(result)) return "Error: Certificate operation rejected. Inspect status.";
        return "Request submitted. Verify certificate or file status independently.";
      } catch {
        return "Error: Certificate operation outcome unknown. Check status before retrying.";
      }
    },
  }),
  defineTool({
    name: "manage_local_certificate_access",

    title: "Check an attached certificate card or issue a local SCEP challenge",
    annotations: DANGEROUS,
    description:
      "Verify a known PIN once on an owned attached smart card, request card reinstall after recovery review, or create one SCEP challenge for 1 to 10 minutes. A wrong PIN can lock the card. Do not retry. The SCEP password stays on the router for secure local distribution. Use a trusted client and omit secrets from the reason.",
    inputSchema: {
      request: z.discriminatedUnion("action", [
        z.strictObject({
          action: z.literal("card-verify"),
          pin_secret: z.string().regex(/^[0-9]{4,16}$/),
        }),
        z.strictObject({
          action: z.literal("card-reinstall"),
          pin_secret: z.string().regex(/^[0-9]{4,16}$/),
          recovery_verified: z.literal(true),
        }),
        z.strictObject({ action: z.literal("scep-otp"), minutes: z.number().int().min(1).max(10) }),
      ]),
      confirm_action: z.string(),
    },
    async handler(a, ctx) {
      const r = a.request;
      if (a.confirm_action !== r.action) return "Error: Confirm the exact certificate action.";
      try {
        const otp = r.action === "scep-otp";
        const cmd = otp
          ? new Cmd("/certificate scep-server otp generate").set("minutes-valid", r.minutes)
          : new Cmd(
              r.action === "card-verify"
                ? "/certificate card-verify"
                : "/certificate card-reinstall",
            ).set("pin", r.pin_secret);
        const check = otp
          ? // The generator prints the OTP and returns nil. Capture stdout on
            // the router and only return an issuance acknowledgement over SSH.
            new Cmd(":local before [:len [/certificate scep-server otp find]];")
              .raw(":local issued [:execute {")
              .raw(cmd.build())
              .raw("} as-string];")
              .raw(
                ':put (($issued~"password: +[a-zA-Z0-9]+") && ([:len [/certificate scep-server otp find]]=($before+1)))',
              )
          : cmd;
        const result = await executeMikrotikCommand(check.build(), ctx, { maxMs: 15000 });
        if (looksLikeError(result)) return "Error: Certificate operation declined. Do not retry.";
        if (otp)
          return result.trim() === "true"
            ? "Challenge generated. Use the local SCEP OTP table for secure distribution."
            : "Error: Challenge generation unconfirmed. Verify locally before retrying.";
        return "Card request accepted. Verify local card state.";
      } catch {
        return "Error: Certificate action unconfirmed. Do not retry.";
      }
    },
  }),
];
