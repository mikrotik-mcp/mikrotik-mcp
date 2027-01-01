/** Certificates — `/certificate`. */
import { applyFileProgress, applyProgress, progressOptions, progressResult } from "./_update-check";
import { certificateLog, progressLogError, confirmedLogOptions } from "./_diagnostic-file";
import { hasMonitorOptions } from "./_monitor";
import { certificateRecord, directoryUrl, eabId, eabKey } from "./cert-steward";
import { readParseAnswer } from "../core/syntax-check";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { rowId } from "./_row-operation";
import { resolveSecret } from "../core/secret-ref";
import { getDevice } from "../core/runtime";
import { isMacTelnetDevice } from "../core/transport";
import { projectedRecords, projectedRows, projectedRowsResult } from "./_projected-rows";
import type { ToolContext } from "../core/context";
import { DANGEROUS, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import {
  commandRejection,
  commandUnsupported,
  extractCreatedId,
  looksLikeError,
  Cmd,
  quoted,
  quoteValue,
} from "../core/routeros";

const certLabel = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/);
const digest = z.enum(["sha256", "sha384", "sha512"]);
const trustService = z.enum([
  "ipsec",
  "wpa-eap",
  "capsman",
  "fetch",
  "sstp",
  "ovpn",
  "mqtt",
  "email",
  "netwatch",
  "radius",
  "container",
  "userman",
  "lora",
  "wiliot",
  "openflow",
  "tr069",
  "dot1x",
  "dns",
  "www",
  "api",
  "reverse-proxy",
  "logging",
]);
const trustStore = z
  .union([
    z.literal("all"),
    trustService,
    z
      .array(trustService)
      .nonempty()
      .refine((v) => new Set(v).size === v.length, "Duplicate trust service."),
  ])
  .optional()
  .describe("One service, a list of services, or all. RouterOS defaults to all.");
function storeList(value: z.infer<typeof trustStore>) {
  return Array.isArray(value) ? value.join(",") : value;
}
const builtinTrust = z.union([z.enum(["default", "untrusted"]), trustStore.unwrap()]);
const readSettings = (ctx: ToolContext) =>
  executeMikrotikCommand(new Cmd("/certificate settings print as-value").jsonResult(true), ctx);
/** Compare complete trust scopes independently of the order RouterOS uses for services. */
export function trustScope(value: unknown) {
  const parsed = builtinTrust.safeParse(
    typeof value === "string" && value.includes(",") ? value.split(",") : value,
  );
  if (!parsed.success) return;
  return Array.isArray(parsed.data) ? parsed.data.sort().join(",") : parsed.data;
}
const acmeDomain = z
  .string()
  .max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i);
const csrFiles = ["certificate-request.pem", "certificate-request_key.pem"];

/** Wait for the router to flush certificate files. Only a boolean leaves the device. */
async function certificateFilesReady(files: string[], ctx: ToolContext) {
  const present = files
    .map((file) => {
      const find = new Cmd("/file find where").set("name", file).raw("and size>0");
      return `([:len [${find.build()}]]=1)`;
    })
    .join(" and ");
  const key = files[1];
  const csr =
    files[0] === csrFiles[0]
      ? ' and ([:pick [/file get "certificate-request.pem" contents] 0 35]="-----BEGIN CERTIFICATE REQUEST-----")'
      : "";
  const check = key
    ? `:if (${present}) do={ :put (([:pick [/file get ${quoted(key)} contents] 0 37]="-----BEGIN ENCRYPTED PRIVATE KEY-----")${csr}) } else={ :put false }`
    : `:put (${present})`;
  return certificateOutputReady(check, ctx, !!csr);
}

/** Signing may outlive its progress window. Poll the outcome without repeating the request. */
async function certificateOutputReady(check: string, ctx: ToolContext, generating = true) {
  // A new key pair can take longer than flushing an existing certificate export.
  const delays = [0, 250, 500, 1000, 2000];
  if (generating) delays.push(2000, 3000, 3000, 4000);
  for (const delay of delays) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const result = (await executeMikrotikCommand(check, ctx).catch(() => "")).trim();
    if (result !== "false") return result === "true";
  }
  return false;
}

const recordOutput = z
  .boolean()
  .optional()
  .describe("Return the local certificate .id in JSON. Verify issuance separately.");
const backgroundWork = /process is uninterruptible, it will finish in background/i;
/** RouterOS keeps working even when a short observation window ends with a failure. */
function pendingCertificate(asValue?: boolean) {
  const progress =
    "Certificate work continues in the background. Check the certificate store or CSR files before retrying.";
  return asValue ? JSON.stringify({ progress }) : progress;
}
const unknownCertificate =
  "Error: Certificate outcome unknown. Check the certificate store or CSR files before retrying.";

/** A spinner can be the only frame in a successful log. Require the actual local output. */
async function loggedCertificateResult(
  progress: string,
  asValue: boolean | undefined,
  verify: () => Promise<boolean>,
) {
  if (progress.startsWith("Error:")) return progress;
  if ((progress !== "done" && progress !== "pending") || !(await verify()))
    return unknownCertificate;
  return asValue ? JSON.stringify({ progress: "done", verified: true }) : "progress: done";
}

const enrollmentInput = {
  request: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("acme"),
      as_value: recordOutput,
      name: certLabel,
      domain: z
        .string()
        .max(4096)
        .refine(
          (v) => v.split(",").every((d) => acmeDomain.safeParse(d.replace(/^\*\./, "")).success),
          "Expected one domain, a wildcard domain or a comma-separated domain list.",
        ),
      directory_url: directoryUrl.optional(),
      eab_kid: eabId,
      eab_key_b64: eabKey,
    }),
    z.strictObject({
      action: z.literal("scep"),
      as_value: recordOutput,
      allow_http: z
        .boolean()
        .optional()
        .describe(
          "For an isolated trusted SCEP network only. Requires confirmation of the entire HTTP URL and manual approval without a challenge password.",
        ),
      name: certLabel,
      template: certLabel,
      url: z.string().url().max(512),
      challenge_password: z
        .string()
        .min(1)
        .max(256)
        .optional()
        .describe("If omitted, the authority must approve the request."),
      ca_identity: z.string().trim().min(1).optional(),
      on_smart_card: z.boolean().optional(),
      refresh: z.boolean().optional(),
    }),
    z.strictObject({
      action: z.literal("create"),
      ...progressOptions,
      ...confirmedLogOptions,
      template: certLabel,
      key_passphrase: z.string().min(12).max(256),
      challenge_passphrase: z
        .string()
        .min(1)
        .optional()
        .describe(
          "The CSR contains this challenge in readable text. Never reuse the key passphrase.",
        ),
    }),
    z.strictObject({
      action: z.literal("sign"),
      as_value: recordOutput,
      file: z.string().regex(/^[A-Za-z0-9_-]{1,60}\.(?:csr|pem)$/),
      ca: certLabel,
      days: z.number().int().min(1).max(397),
      digest_algorithm: digest.default("sha256"),
      subject_verified: z.literal(true),
    }),
    z.strictObject({
      action: z.literal("grant"),
      id: z.string().regex(/^\*[0-9a-fA-F]+$/),
      fingerprint: z.string().regex(/^(?:[A-Fa-f0-9]{2}:?){19,63}[A-Fa-f0-9]{2}$/),
    }),
  ]),
  confirm_target: z
    .string()
    .describe(
      "Repeat action and target separated by spaces. Targets include ACME name, domain list and directory URL if provided, SCEP name and host (full URL for HTTP), create template, sign CA and file, grant ID and fingerprint.",
    ),
};
const publicFields = [".id", "common-name", "issuer", "invalid-before", "invalid-after"];
async function installedCertificates(ctx: ToolContext, where?: Cmd) {
  const fields = [
    ...publicFields,
    "name",
    "serial-number",
    "fingerprint",
    "trusted",
    "key-usage",
    "subject-alt-name",
    "private-key",
  ];
  const read = (extra: string[]) =>
    projectedRowsResult(new Cmd("/certificate print"), [...fields, ...extra], ctx, where);
  // Older releases reject the entire proplist when even one property is unknown.
  let rows = await read(["trust-store", "acme-status"]);
  if (rows === "unsupported-field") rows = await read(["trust-store"]);
  if (rows === "unsupported-field") rows = await read([]);
  if (rows === "transport")
    return "Error: Certificate read failed during transport. Check connectivity and SSH timeouts.";
  if (rows === "malformed") return "Error: Malformed certificate metadata response.";
  if (typeof rows === "string") return "Error: RouterOS rejected the certificate metadata command.";
  for (const row of rows) {
    if (!/^\*[0-9a-f]+$/i.test(row[".id"] ?? ""))
      return "Error: Certificate metadata is missing a valid stable ID.";
    if (!["true", "false", "yes", "no"].includes(row["private-key"])) delete row["private-key"];
  }
  return rows.length ? JSON.stringify(rows) : "No certificates found matching the criteria.";
}

const splitPem = (text: string) => text.split(/\r?\n(?=-----BEGIN )/).map((block) => block.trim());
function validPemBlock(v: string) {
  const lines = v.split(/\r?\n/);
  const label = /^-----BEGIN (CERTIFICATE|(?:ENCRYPTED |RSA |EC )?PRIVATE KEY)-----$/.exec(
    lines[0]!,
  )?.[1];
  return (
    !!label &&
    lines.length > 2 &&
    lines.at(-1) === `-----END ${label}-----` &&
    lines.slice(1, -1).every((line) => /^[A-Za-z0-9+/]+={0,2}$/.test(line))
  );
}

const importCounter = z.number().int().nonnegative();
const importCounters = z.object({
  "certificates-imported": importCounter,
  "private-keys-imported": importCounter,
  "files-imported": importCounter,
  "decryption-failures": importCounter,
  "keys-with-no-certificate": importCounter,
});

const certificateImportInput = {
  trusted: z.boolean().optional().describe("Set trust on import and verify new certificate IDs."),
  trust_store: trustStore,
  no_key_export: z
    .boolean()
    .optional()
    .describe("Prevent key export on the router. Parser support is checked before import."),
  file_name: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Certificate or key file on the router. Consumed on import."),
  as_value: z
    .boolean()
    .optional()
    .describe("Return verified RouterOS import counters as JSON instead of a text summary."),
  pem: z
    .string()
    .trim()
    .max(65536)
    .refine((text) => {
      const blocks = splitPem(text);
      return (
        blocks.every(validPemBlock) &&
        (blocks.length === 1 ||
          (blocks.length === 2 &&
            blocks[0]!.startsWith("-----BEGIN CERTIFICATE-----") &&
            blocks[1]!.endsWith("PRIVATE KEY-----")))
      );
    }, "Expected a certificate, a key or a certificate followed by its matching private key.")
    .optional()
    .describe(
      "Inline PEM. For certificate and key pairs, trust defaults to off and key export is blocked by default. Do not combine with file_name.",
    ),
  passphrase: z.string().optional().describe("Passphrase protecting the imported key, if any"),
  name: z.string().optional().describe("Name to assign to the imported certificate"),
};
const importSchema = z.object(certificateImportInput);
export async function importCertificate(a: z.infer<typeof importSchema>, ctx: ToolContext) {
  if ((a.file_name === undefined) === (a.pem === undefined))
    return "Error: Specify exactly one of file_name and pem.";
  const [certificate, key] = a.pem ? splitPem(a.pem) : [];
  let fingerprint: string | undefined;
  if (certificate && key) {
    try {
      const cert = new X509Certificate(certificate);
      if (!cert.checkPrivateKey(createPrivateKey({ key, passphrase: a.passphrase ?? "" })))
        return "Error: Private key does not match the certificate. Nothing imported.";
      fingerprint = cert.fingerprint256.replaceAll(":", "").toLowerCase();
    } catch {
      return "Error: Check the certificate, private key and passphrase. Nothing imported.";
    }
    a = { ...a, trusted: a.trusted ?? false, no_key_export: a.no_key_export ?? true };
  }
  const store = storeList(a.trust_store);
  const build = (probe: boolean) => {
    const cmd = new Cmd("/certificate import");
    if (a.pem !== undefined) cmd.set("pem", probe ? "probe" : a.pem);
    else cmd.set("file-name", probe ? "probe.crt" : a.file_name!);
    if (!probe) cmd.set("passphrase", a.passphrase ?? "").opt("name", a.name);
    cmd
      .bool("trusted", a.trusted)
      .opt("trust-store", store)
      .bool("no-key-export", a.no_key_export)
      .raw(a.as_value ? "as-value" : undefined);
    return a.as_value && !probe ? cmd.jsonResult(true) : cmd.build();
  };
  if (
    a.trusted !== undefined ||
    store !== undefined ||
    a.no_key_export !== undefined ||
    a.as_value ||
    a.pem !== undefined
  ) {
    const unsupported =
      "Error: Cannot confirm support for requested import options on this RouterOS version. Nothing imported.";
    const probe = build(true);
    try {
      const parsed = await executeMikrotikCommand(`:put [:parse ${quoted(probe)}]`, {
        ...ctx,
        risk: "READ",
      });
      if (
        readParseAnswer(parsed, probe) ||
        !parsed.includes("/certificate/import") ||
        (a.as_value && !parsed.includes("as-value=true")) ||
        (a.trusted !== undefined && !parsed.includes(`trusted=${String(a.trusted)}`)) ||
        (store !== undefined && !parsed.includes("trust-store=")) ||
        (a.no_key_export !== undefined &&
          !parsed.includes(`no-key-export=${String(a.no_key_export)}`)) ||
        (a.pem !== undefined && !parsed.includes("pem=probe"))
      )
        return unsupported;
    } catch {
      return unsupported;
    }
  }
  const inventory = () =>
    projectedRows(
      new Cmd("/certificate print"),
      [
        ".id",
        "name",
        "trusted",
        ...(store === undefined ? [] : ["trust-store"]),
        ...(fingerprint ? ["fingerprint", "private-key"] : []),
      ],
      ctx,
    );
  let before: Set<string> | undefined;
  if (a.trusted !== undefined || store !== undefined) {
    const rows = await inventory();
    if (!rows || rows.some((row) => !row[".id"]))
      return "Error: Cannot read stable certificate IDs. Nothing imported.";
    if (fingerprint && rows.some((row) => row.fingerprint?.toLowerCase() === fingerprint))
      return "Error: Certificate already installed. Use a separate key import if needed.";
    before = new Set(rows.map((row) => row[".id"]!));
  }
  const cmd = build(false);
  let result: string;
  try {
    result = await executeMikrotikCommand(cmd, ctx);
  } catch {
    return "Failed to confirm import. Check the certificate store before retrying.";
  }
  let counters: z.infer<typeof importCounters> | undefined;
  if (a.as_value) {
    try {
      counters = importCounters.parse(JSON.parse(result));
    } catch {
      return "Error: Import unconfirmed. Verify the store before retrying.";
    }
  }
  const count = (field: keyof z.infer<typeof importCounters>) => {
    if (counters) return counters[field];
    const value = result.match(new RegExp(`^\\s*${field}:\\s*(\\d+)\\s*$`, "m"))?.[1];
    return value === undefined ? undefined : Number(value);
  };
  const certs = count("certificates-imported");
  const keys = count("private-keys-imported") ?? 0;
  if (looksLikeError(result) || count("decryption-failures") || count("keys-with-no-certificate"))
    return "Failed to import certificate. Check the file, passphrase and certificate store.";
  if (certs === undefined && !keys)
    return "Error: Import unconfirmed. Verify the store before retrying.";
  if (!certs && !keys) return "Error: RouterOS did not import any certificates or keys.";
  if (fingerprint && (certs !== 1 || keys !== 1))
    return "Error: Certificate and key import incomplete. Inspect the store before retrying.";
  if (!before)
    return counters
      ? JSON.stringify(counters)
      : `Certificate import completed.${certs !== undefined ? ` Certificates imported: ${certs}.` : ""}`;
  const added = (await inventory())?.filter((row) => !before.has(row[".id"]!));
  if (
    !added?.length ||
    added.length !== certs ||
    added.some(
      (row) =>
        !/^\*[a-f0-9]+$/i.test(row[".id"] ?? "") ||
        (fingerprint &&
          (row.fingerprint?.toLowerCase() !== fingerprint || row["private-key"] !== "true")) ||
        (a.trusted !== undefined && row.trusted !== String(a.trusted)) ||
        (store !== undefined &&
          row["trust-store"]?.split(",").sort().join(",") !== store.split(",").sort().join(",")),
    )
  )
    return "Error: Import ran but could not verify the requested trust or identity on all new certificate IDs. Inspect list_certificates before retrying.";
  if (counters) return JSON.stringify(counters);
  const verified = [
    ...(fingerprint ? ["matching certificate and key"] : []),
    a.trusted !== undefined && (a.trusted ? "trusted=yes" : "trusted=no"),
    store && `trust-store=${store}`,
  ]
    .filter(Boolean)
    .join(" ");
  return `Certificate import verified: ${verified} for ${added.map((row) => row[".id"]).join(", ")}.`;
}

// Only public metadata, including a flag indicating whether a key exists.
const templateFields = [
  ".id",
  "name",
  "common-name",
  "organization",
  "unit",
  "locality",
  "state",
  "country",
  "key-size",
  "days-valid",
  "key-usage",
  "digest-algorithm",
  "subject-alt-name",
  "trust-store",
  "trusted",
  "private-key",
  "serial-number",
  "fingerprint",
];
async function certificateRow(id: string, ctx: ToolContext) {
  const cmd = new Cmd("/certificate print as-value")
    .set("proplist", templateFields.slice(1).join(","))
    .raw("where")
    .set(".id", id);
  const rows = await projectedRecords(cmd, templateFields, ctx);
  if (rows?.length === 1 && rows[0]?.[".id"]?.toUpperCase() === id.toUpperCase()) return rows[0];
}

const exportStem = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,80}$/)
  .describe("New filename without extension or directory");
const certificateBackup = {
  id: rowId,
  file_name: exportStem,
  type: z.enum(["pem", "pkcs12"]),
  export_passphrase_ref: z
    .string()
    .regex(/^env:MIKROTIK_CERT_EXPORT_PASSPHRASE(?:_[A-Z0-9_]+)?$/)
    .describe(
      "Dedicated server environment secret, e.g. env:MIKROTIK_CERT_EXPORT_PASSPHRASE. At least 12 characters.",
    ),
  confirm_target: z
    .string()
    .optional()
    .describe(
      "Omit to preview. Confirm the exact device, ID, fingerprint, format, destination and secret reference.",
    ),
};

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
      "Includes stable .id values, private-key presence, trust-store and acme-status when available. Omitted fields are unavailable. For public details on a single certificate use `get_certificate`.",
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
      const raw = await readSettings(ctx).catch(commandRejection);
      if (raw === undefined)
        return "Error: Certificate settings read failed during transport. Check connectivity and SSH timeouts.";
      if (commandUnsupported(raw))
        return "Error: Certificate settings are unsupported on this device.";
      if (looksLikeError(raw)) return "Error: RouterOS rejected the certificate settings command.";
      const unavailable = "Error: Malformed certificate settings response.";
      try {
        const settings = JSON.parse(raw);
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
    name: "configure_builtin_trust_store",
    title: "Configure Built-in Certificate Authorities",
    annotations: DANGEROUS,
    description:
      "Select which RouterOS services trust the built-in authorities (/certificate settings set builtin-trust-store). This replaces the whole list and can interrupt TLS connections. Review the current scope, current-defaults (shown in default mode) and proposed scope before repeating with confirm_target. Use get_certificate_settings for read-only defaults. Use configure_routeros_settings for CRL settings.",
    inputSchema: {
      builtin_trust_store: builtinTrust.describe(
        "One service or a nonempty array of unique services. Use default for RouterOS defaults, all for every service, or untrusted to require separately imported authorities.",
      ),
      confirm_target: z
        .string()
        .optional()
        .describe(
          "Repeat the exact confirmation from the preview after reviewing the trust change.",
        ),
    },
    async handler(a, ctx) {
      const proposed = trustScope(a.builtin_trust_store);
      if (!proposed) return "Error: Invalid service selection.";
      const settings = await readSettings(ctx)
        .then((raw) => JSON.parse(raw))
        .catch(() => undefined);
      const current = trustScope(settings?.["builtin-trust-store"]);
      const defaults = trustScope(settings?.["current-defaults"]);
      // RouterOS omits current-defaults for explicit scopes on 7.25.3.
      if (
        !current ||
        (!defaults && (current === "default" || settings["current-defaults"] !== undefined))
      )
        return "Error: Cannot verify built-in trust settings on this router.";
      const confirm_target = JSON.stringify([ctx.device ?? "default", current, defaults, proposed]);
      if (a.confirm_target === undefined)
        return JSON.stringify({ current, defaults, proposed, confirm_target });
      if (a.confirm_target !== confirm_target)
        return "Error: Device or trust settings changed. Preview again.";
      if (current === proposed) return "Built-in trust scope already matches.";
      const unknown =
        "Error: Trust change unconfirmed. Read get_certificate_settings before retrying.";
      try {
        const cmd = new Cmd("/certificate settings set").set("builtin-trust-store", proposed);
        if ((await executeMikrotikCommand(cmd.build(), ctx)).trim()) return unknown;
        const after = JSON.parse(await readSettings(ctx));
        if (trustScope(after["builtin-trust-store"]) !== proposed) return unknown;
        if (proposed === "default") {
          const active = trustScope(after["current-defaults"]);
          if (!active || (defaults && active !== defaults)) return unknown;
        }
        return `Built-in trust scope verified: ${proposed}`;
      } catch {
        return unknown;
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
    title: "Create a Certificate Template or Add a Public Certificate",
    annotations: WRITE,
    description:
      "Create an unsigned certificate template with common_name, copy public template settings from copy_from, or add one public PEM certificate on supported RouterOS versions. Copies can inherit SANs and key usage. Check them before using sign_certificate. Signing can change trust. For key or file imports use import_certificate. Returns public metadata verified by the new .id.",
    inputSchema: {
      name: z.string().min(1).describe("New name in the certificate store"),
      common_name: z
        .string()
        .min(1)
        .optional()
        .describe("Required for new templates. Inherited on copy unless overridden."),
      copy_from: rowId
        .optional()
        .describe(
          "Source certificate or template .id from list_certificates. Creates an unsigned template without a private key.",
        ),
      pem: certificateImportInput.pem
        .unwrap()
        .refine(
          (v) => v.startsWith("-----BEGIN CERTIFICATE-----") && splitPem(v).length === 1,
          "Use import_certificate for keys.",
        )
        .optional()
        .describe(
          "One public PEM certificate, without a private key or template fields. Defaults to untrusted.",
        ),
      key_size: z
        .union([
          z.literal([1024, 1536, 2048, 4096, 8192]),
          z.enum(["prime256v1", "secp256r1", "secp384r1", "secp521r1"]),
        ])
        .optional()
        .describe(
          "RSA size or EC curve. Defaults to 2048 for a new template. secp256r1 uses the compatible prime256v1 spelling.",
        ),
      digest_algorithm: digest.optional(),
      trust_store: trustStore,
      days_valid: z
        .number()
        .int()
        .min(0)
        .max(4294967295)
        .optional()
        .describe(
          "Template validity in days. Defaults to 365. RouterOS stores 0..4294967295. Choose a positive lifetime appropriate for issuance.",
        ),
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
        .describe(
          "Trust the imported PEM. On unsigned templates RouterOS may ignore this setting. Check trust after signing.",
        ),
    },
    async handler(a, ctx) {
      const store = storeList(a.trust_store);
      const cmd = new Cmd("/certificate add").set("name", a.name);
      let fingerprint: string | undefined;
      let source: Record<string, string> | undefined;
      const keySize =
        a.key_size === "secp256r1"
          ? "prime256v1"
          : (a.key_size ?? (a.copy_from ? undefined : 2048));
      const days = a.days_valid ?? (a.copy_from ? undefined : 365);
      if (a.pem) {
        if (
          Object.entries(a).some(
            ([k, v]) => v !== undefined && !["name", "pem", "trusted", "trust_store"].includes(k),
          )
        )
          return "Error: Do not combine pem with template or copy options.";
        try {
          fingerprint = new X509Certificate(a.pem).fingerprint256.replaceAll(":", "").toLowerCase();
        } catch {
          return "Error: Invalid public certificate.";
        }
        // Probe with a placeholder so unsupported versions never receive the PEM.
        const probe = new Cmd("/certificate add")
          .set("pem", "probe")
          .bool("trusted", a.trusted ?? false)
          .opt("trust-store", store)
          .build();
        const parsed = await executeMikrotikCommand(`:put [:parse ${quoted(probe)}]`, {
          ...ctx,
          risk: "READ",
        }).catch(() => "");
        if (
          readParseAnswer(parsed, probe) ||
          !parsed.includes("/certificate/add") ||
          !parsed.includes("pem=probe") ||
          !parsed.includes(`trusted=${String(a.trusted ?? false)}`) ||
          (store !== undefined && !parsed.includes("trust-store="))
        )
          return "Error: Cannot verify inline certificate support. No certificate added.";
        const existing = new Cmd("/certificate print count-only where").set(
          "fingerprint",
          fingerprint,
        );
        if ((await executeMikrotikCommand(existing.build(), ctx)).trim() !== "0")
          return "Error: Expected a new certificate fingerprint.";
        cmd
          .set("pem", a.pem)
          .bool("trusted", a.trusted ?? false)
          .opt("trust-store", store);
      } else {
        if (a.copy_from) {
          source = await certificateRow(a.copy_from, ctx);
          if (!source?.name || source.name === a.name)
            return "Error: Expected an existing certificate ID and a distinct new name.";
        } else if (!a.common_name) return "Error: A new template requires common_name.";
        cmd
          .opt("copy-from", a.copy_from)
          .opt("common-name", a.common_name)
          .opt("key-size", keySize)
          .opt("digest-algorithm", a.digest_algorithm)
          .opt("trust-store", store)
          .opt("days-valid", days)
          .opt("key-usage", a.key_usage)
          .opt("country", a.country)
          .opt("state", a.state)
          .opt("locality", a.locality)
          .opt("organization", a.organization)
          .opt("unit", a.unit)
          .opt("subject-alt-name", a.subject_alt_name)
          .bool("trusted", a.trusted);
      }
      const reconcile =
        "Check get_certificate with the exact name before retrying. Do not repeat the addition automatically.";
      const result = await executeMikrotikCommand(`:put [${cmd.build()}]`, ctx).catch(
        commandRejection,
      );
      if (result === undefined)
        return `Error: Certificate addition unconfirmed after transport failure. ${reconcile}`;
      if (looksLikeError(result)) {
        const reason = result
          .trim()
          .match(
            /^(?:failure:\s*)?(name exists|not enough permissions|permission denied|invalid value|input does not match|bad parameter|syntax error|expected end of command|denied|invalid common name|invalid key size|invalid days-valid)\b/i,
          )?.[1];
        return reason
          ? `Error: RouterOS rejected the certificate addition (${reason}).`
          : "Error: RouterOS rejected the certificate addition.";
      }
      const id = extractCreatedId(result);
      if (!id || id === source?.[".id"])
        return `Error: Certificate addition unconfirmed. No new ID verified. ${reconcile}`;
      const unverified = `Error: Certificate addition unconfirmed. Readback failed for ${id}. ${reconcile}`;
      const row = await certificateRow(id, ctx);
      const scope = store ?? source?.["trust-store"];
      if (
        !row ||
        row.name !== a.name ||
        row["private-key"] !== "false" ||
        (scope && (!trustScope(scope) || trustScope(row["trust-store"]) !== trustScope(scope)))
      )
        return unverified;
      if (fingerprint) {
        if (
          row.fingerprint?.toLowerCase() !== fingerprint ||
          row.trusted !== String(a.trusted ?? false)
        )
          return unverified;
      } else {
        const comparable = (value: string) => value.split(/[,;]/).sort().join(",");
        for (const [key, value] of [
          ["subject-alt-name", a.subject_alt_name],
          ["key-usage", a.key_usage],
          ["digest-algorithm", a.digest_algorithm],
        ] as const) {
          const expected = value ?? source?.[key];
          if (expected && comparable(row[key] ?? "") !== comparable(expected)) return unverified;
        }
        if (
          row.fingerprint ||
          row["serial-number"] ||
          row["common-name"] !== (a.common_name ?? source?.["common-name"]) ||
          row["days-valid"] !== String(days ?? source?.["days-valid"]) ||
          row["key-size"] !== String(keySize ?? source?.["key-size"])
        )
          return unverified;
      }
      const notice =
        !a.pem && a.trusted !== undefined && row.trusted !== String(a.trusted)
          ? " Template trust was not verified. Check and set trust after signing."
          : "";
      return `Certificate created successfully.${notice}\n\n${JSON.stringify(row)}`;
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
      "Waits for the signing result unless once or duration limits observation. Signing may continue in the background.",
    inputSchema: {
      ...progressOptions,
      ...confirmedLogOptions,
      name: z.string().min(1).describe("Name of the certificate template to sign"),
      signed_name: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("New name of the signed certificate. Omit to keep the template name."),
      ca_crl_host: z
        .array(
          z
            .string()
            .trim()
            .min(1)
            .regex(/^[A-Za-z0-9.:-]+$/),
        )
        .min(1)
        .optional()
        .describe("Hosts for certificate revocation list URLs."),
      ca_on_smart_card: z
        .boolean()
        .optional()
        .describe("Store the CA private key on a supported smart card."),
      ca: z
        .string()
        .optional()
        .describe(
          "Name of the CA certificate to sign with (must exist on THIS device; omit to self-sign)",
        ),
    },
    async handler(a, ctx) {
      const cmd = new Cmd("/certificate sign")
        .raw(quoteValue(a.name))
        .opt("ca", a.ca)
        .opt("name", a.signed_name)
        .opt("ca-crl-host", a.ca_crl_host?.join(","))
        .bool("ca-on-smart-card", a.ca_on_smart_card);
      const invalid =
        progressLogError(a) ??
        (a.progress_file
          ? await applyFileProgress(cmd, { ...a, as_value: undefined }, "/certificate/sign", ctx)
          : applyProgress(cmd, a, "wait"));
      if (invalid) return invalid;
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
      if (templateCount.trim() !== "1") return "Error: Expected a unique template on this device.";
      if (a.ca) {
        const caCount = await executeMikrotikCommand(
          `/certificate print count-only where name=${quoted(a.ca)}`,
          ctx,
        );
        if (!["0", "1"].includes(caCount.trim())) return "Error: Expected one signing CA.";
        if (caCount.trim() === "0") {
          return (
            `CA certificate '${a.ca}' was not found on this device. The signing CA must exist on the SAME router as ` +
            `the template (certificate stores are per-device). Omit 'ca' to self-sign, or create/import the CA on this device first.`
          );
        }
      }

      let result: string;
      try {
        if (a.progress_file) {
          const template = new Cmd("/certificate find where")
            .set("name", a.name)
            .raw("and !fingerprint")
            .build();
          const id = (await executeMikrotikCommand(`:put [${template}]`, ctx)).trim();
          if (!rowId.safeParse(id).success) return "Error: Expected one unsigned template.";
          const checks = [`([:tostr [${template}]]=${quoted(id)})`];
          const target = new Cmd("/certificate find where").set("name", a.signed_name ?? a.name);
          if (a.signed_name && a.signed_name !== a.name)
            checks.push(`([:len [${target.build()}]]=0)`);
          const progress = await certificateLog(cmd, ctx, a.progress_file, a.append, checks);
          target.raw('and fingerprint~"^[0-9A-Fa-f]+"');
          return loggedCertificateResult(progress, a.as_value, () =>
            certificateOutputReady(`:put ([:tostr [${target.build()}]]=${quoted(id)})`, ctx),
          );
        }
        result = await executeMikrotikCommand(
          a.as_value ? cmd.jsonResult(true) : cmd.build(),
          ctx,
          { maxMs: 60000 },
        );
      } catch (error) {
        if (backgroundWork.test(String(error))) return pendingCertificate(a.as_value);
        if (!/failure: CA not found/i.test(String(error))) return unknownCertificate;
        result = "failure: CA not found";
      }
      if (backgroundWork.test(result)) return pendingCertificate(a.as_value);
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
      if (hasMonitorOptions(a)) return progressResult(result, a, "progress", unknownCertificate);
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
    title: "Import Certificate from a File or PEM",
    annotations: WRITE,
    description:
      "Import a TLS certificate, private key or matching pair using exactly one of file_name or pem. Inline pairs require the certificate first. Check validity and trust independently. Use a trusted connection and keep credentials out of audit reasons. RouterOS deletes the input file after import. A certificate may be trusted by all services by default. Use trusted and trust_store to restrict trust. Set no_key_export to prevent export of an imported private key. Use a staged file for devices without inline PEM support.",
    inputSchema: certificateImportInput,
    handler: importCertificate,
  }),
  defineTool({
    name: "export_certificate",
    title: "Export a Public Certificate",
    annotations: WRITE,
    description:
      "Export a public certificate on the router as PEM (.crt, default) or PKCS#12 (.p12, only for a certificate without a private key). No key or passphrase export. For a local encrypted key backup use backup_certificate. Use a new filename stem, then download_file to retrieve it. Verify the SHA-256 fingerprint independently, especially for PKCS#12 without an integrity MAC.",
    inputSchema: {
      name: z.string().trim().min(1),
      type: z
        .enum(["pem", "pkcs12"])
        .optional()
        .describe(
          "Default pem. Use pkcs12 only for a public certificate without an associated key.",
        ),
      file_name: exportStem,
    },
    async handler(a, ctx) {
      const type = a.type ?? "pem";
      const file = a.file_name + (type === "pkcs12" ? ".p12" : ".crt");
      const check = new Cmd("/file print count-only where").set("name", file).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "0")
        return "Error: File already exists or could not be checked.";
      // RouterOS can include a private key in PKCS#12. Only select a public-only row.
      const source = new Cmd("/certificate find where")
        .raw(`name=${quoted(a.name)}`)
        .raw(`and fingerprint~${quoted("^[a-fA-F0-9]+$")}`)
        .raw(type === "pkcs12" ? "and !private-key" : undefined);
      const cmd = new Cmd(":do {")
        .raw(`:local cert [${source.build()}]; :if (([:len $cert]=1) and ([:len [/file find where`)
        .set("name", file)
        .raw("]]=0)) do={ /certificate export-certificate numbers=$cert")
        .set("type", type)
        .set("file-name", a.file_name)
        .raw('; :put "sent" } else={ :put "blocked" } }');
      const status = (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim();
      if (status === "blocked")
        return "Error: Check the certificate name, issued certificate, unused filename and PKCS#12 key restriction.";
      if (status !== "sent") return "Error: Export unconfirmed. Check list_files before retrying.";
      // CHR can acknowledge export before the file appears. Never repeat the write.
      for (const delay of [0, 250, 500, 1000, 2000]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        const count = (await executeMikrotikCommand(check, ctx)).trim();
        if (count === "1")
          return `Public certificate exported to ${file}${type === "pkcs12" ? ". The archive may lack an integrity MAC. Verify the certificate fingerprint independently." : ""}`;
        if (count !== "0") break;
      }
      return "Error: Export not yet confirmed. Check list_files before retrying.";
    },
  }),
  defineTool({
    name: "backup_certificate",
    title: "Back up a certificate and encrypted private key on the router",
    annotations: DANGEROUS,
    description:
      "Create a device-local encrypted certificate backup using /certificate export-certificate with export-passphrase. Select one issued certificate with a private key from list_certificates. Review the SHA-256 fingerprint and protect all output files. No download or key contents. Use export_certificate for public certificates.",
    inputSchema: certificateBackup,
    async handler(input, ctx) {
      const a = z.object(certificateBackup).parse(input);
      const rows = await projectedRows(
        new Cmd("/certificate print"),
        [".id", "name", "fingerprint"],
        ctx,
        new Cmd("where").set(".id", a.id).raw("and private-key"),
      );
      const row = rows?.length === 1 ? rows[0] : undefined;
      const fingerprint = row?.fingerprint;
      if (
        !fingerprint ||
        !/^[0-9a-f]{64}$/i.test(fingerprint) ||
        row?.[".id"]?.toUpperCase() !== a.id.toUpperCase()
      )
        return "Error: Expected one issued certificate with a private key and SHA-256 fingerprint.";
      const files = (a.type === "pem" ? [".crt", ".key"] : [".p12"]).map(
        (suffix) => a.file_name + suffix,
      );
      const target = JSON.stringify([
        ctx.device ?? "default",
        a.id,
        fingerprint,
        a.type,
        a.file_name,
        a.export_passphrase_ref,
      ]);
      if (a.confirm_target !== undefined && a.confirm_target !== target)
        return "Error: Certificate backup target changed. Preview again.";
      const unused = files.map((file) => new Cmd("/file find where").set("name", file).build());
      const guard = unused.map((find) => `([:len [${find}]]=0)`).join(" and ");
      if ((await executeMikrotikCommand(`:put (${guard})`, ctx).catch(() => "")).trim() !== "true")
        return "Error: Use new filenames. Could not confirm all destinations are unused.";
      if (a.confirm_target === undefined)
        return JSON.stringify({ name: row.name, fingerprint, files, confirm_target: target });
      let secret: string;
      try {
        if (isMacTelnetDevice(getDevice(ctx.device)))
          return "Error: Use SSH for a private certificate backup.";
        secret = resolveSecret(a.export_passphrase_ref);
      } catch {
        return "Error: Check the target device and dedicated certificate export secret.";
      }
      if (secret.trim().length < 12 || Buffer.byteLength(secret) > 256 || /[\r\n\0]/.test(secret))
        return "Error: Use a dedicated passphrase of at least 12 characters and at most 256 bytes without line breaks or NUL.";
      const source = new Cmd("/certificate find where")
        .set(".id", a.id)
        .raw("and private-key and")
        .set("fingerprint", fingerprint);
      const cmd = new Cmd(
        `:do { :local cert [${source.build()}]; :if (([:len $cert]=1) and ${guard}) do={ /certificate export-certificate numbers=$cert`,
      )
        .set("type", a.type)
        .set("file-name", a.file_name)
        .set("export-passphrase", secret)
        .raw('; :put "sent" } else={ :put "blocked" } }');
      const status = (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim();
      if (status === "blocked")
        return "Error: Certificate or destination changed. No backup written.";
      const uncertain =
        "Error: Backup unconfirmed. Protect and inspect any partial files before retrying.";
      if (status !== "sent") return uncertain;
      if (await certificateFilesReady(files, ctx))
        return `Backup on router: ${files.join(", ")}. ${a.type === "pem" ? "Encrypted key header verified." : "PKCS#12 file present. Encryption and contents were not independently checked."} Protect the files and verify restoration separately.`;
      return uncertain;
    },
  }),
  defineTool({
    name: "request_certificate_operation",

    title: "Enroll or approve a certificate request",
    annotations: DANGEROUS,
    description:
      "Request ACME for owned domains using the default or a trusted HTTPS directory, use a trusted SCEP endpoint (HTTP requires explicit confirmation and no password), create an encrypted CSR, sign a reviewed CSR with SHA-256, SHA-384 or SHA-512, or grant a fingerprint-verified SCEP request. Validate subject, SANs, key usage and authority independently before issuance. Results omit key and challenge data. Do not retry an uncertain request.",
    inputSchema: enrollmentInput,
    async handler(input, ctx) {
      const { request: r, confirm_target } = z.object(enrollmentInput).parse(input);
      const { action } = r;
      const endpoint = r.action === "scep" ? new URL(r.url) : undefined;
      const target =
        r.action === "acme"
          ? [r.name, r.domain, ...(r.directory_url ? [r.directory_url] : [])]
          : r.action === "scep"
            ? [r.name, endpoint?.protocol === "http:" ? r.url : endpoint?.hostname]
            : r.action === "create"
              ? [r.template]
              : r.action === "sign"
                ? [r.ca, r.file]
                : [r.id, r.fingerprint];
      if (r.action === "scep" && endpoint) {
        if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
          return "Error: Omit SCEP credentials, query and fragment from the URL.";
        if (
          endpoint.protocol !== "https:" &&
          !(endpoint.protocol === "http:" && r.allow_http && r.challenge_password === undefined)
        )
          return "Error: Require HTTPS or explicitly confirm HTTP without a challenge password on an isolated network.";
      }
      if (r.action === "create" && r.challenge_passphrase === r.key_passphrase)
        return "Error: The CSR contains the challenge in clear text. Use a separate value.";
      if (r.action === "create") {
        const invalid = progressLogError(r);
        if (invalid) return invalid;
      }
      if (r.action === "acme" && (r.eab_kid === undefined) !== (r.eab_key_b64 === undefined))
        return "Error: Supply both external account fields.";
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
              .set("domain-names", r.domain)
              .opt("directory-url", r.directory_url)
              .opt("eab-kid", r.eab_kid)
              .opt("eab-key-b64", r.eab_key_b64);
            break;
          case "scep": {
            cmd = new Cmd("/certificate add-scep")
              .set("name", r.name)
              .set("template", r.template)
              .set("scep-url", endpoint!.href)
              .opt("challenge-password", r.challenge_password)
              .opt("ca-identity", r.ca_identity)
              .bool("on-smart-card", r.on_smart_card)
              .bool("refresh", r.refresh);
            break;
          }
          case "create": {
            for (const file of csrFiles) {
              if (!(await count(new Cmd("/file print count-only where").set("name", file), "0")))
                return "Error: Check existing CSR files before continuing.";
            }
            cmd = new Cmd("/certificate create-certificate-request")
              .set("template", r.template)
              .set("key-passphrase", r.key_passphrase)
              .opt("challenge-passphrase", r.challenge_passphrase);
            const invalid = r.progress_file
              ? await applyFileProgress(
                  cmd,
                  { ...r, as_value: undefined },
                  "/certificate/create-certificate-request",
                  ctx,
                )
              : applyProgress(cmd, r, "wait");
            if (invalid) return invalid;
            if (r.progress_file) {
              const checks = csrFiles.map(
                (file) => `([:len [${new Cmd("/file find where").set("name", file).build()}]]=0)`,
              );
              const progress = await certificateLog(cmd, ctx, r.progress_file, r.append, checks);
              return loggedCertificateResult(progress, r.as_value, () =>
                certificateFilesReady(csrFiles, ctx),
              );
            }
            break;
          }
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
              .set("digest-algorithm", r.digest_algorithm);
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
        const structured = r.action !== "grant" && r.as_value;
        if (structured && r.action !== "create") cmd.raw("as-value");
        const result = await executeMikrotikCommand(
          structured ? cmd.jsonResult(true) : cmd.build(),
          ctx,
          { maxMs: 60000 },
        );
        if (backgroundWork.test(result))
          return pendingCertificate(r.action === "create" && r.as_value);
        if (looksLikeError(result)) return "Error: Certificate operation rejected. Inspect status.";
        if (r.action === "create" && (hasMonitorOptions(r) || /progress:/i.test(result))) {
          // A CSR can contain a readable challenge. Never forward arbitrary device messages.
          const progress = progressResult(result, r, "progress", unknownCertificate);
          const done = r.as_value
            ? progress === '{"progress":"done"}'
            : /^progress:\s*done$/.test(progress.split(/\r?\n/).at(-1)?.trim() ?? "");
          if (!done || !(await certificateFilesReady(csrFiles, ctx))) return unknownCertificate;
          if (hasMonitorOptions(r)) return r.as_value ? progress : "progress: done";
        }
        if (structured) {
          if (r.action === "scep" && result.trim() === "[]") {
            const id = await executeMikrotikCommand(
              new Cmd(":put [/certificate find where").set("name", r.name).raw("]").build(),
              ctx,
            );
            return certificateRecord(JSON.stringify({ ".id": id.trim() }));
          }
          return certificateRecord(result);
        }
        return "Request submitted. Verify certificate or file status independently.";
      } catch (error) {
        if (backgroundWork.test(String(error)))
          return pendingCertificate(r.action === "create" && r.as_value);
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
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Use native as-value locally. Return a JSON acknowledgement without disclosing the PIN or OTP. Card state must be verified locally.",
        ),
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
        if (a.as_value) cmd.raw("as-value");
        const check = otp
          ? a.as_value
            ? new Cmd(":local before [:len [/certificate scep-server otp find]];")
                .raw(`:local issued [${cmd.build()}];`)
                .raw(
                  ':put (([:len ($issued->"password")]>0) && ([:len [/certificate scep-server otp find]]=($before+1)))',
                )
            : // The generator prints the OTP and returns nil. Capture stdout on
              // the router and only return an issuance acknowledgement over SSH.
              new Cmd(":local before [:len [/certificate scep-server otp find]];")
                .raw(":local issued [:execute {")
                .raw(cmd.build())
                .raw("} as-string];")
                .raw(
                  ':put (($issued~"password: +[a-zA-Z0-9]+") && ([:len [/certificate scep-server otp find]]=($before+1)))',
                )
          : cmd;
        const result = await executeMikrotikCommand(
          !otp && a.as_value ? check.jsonResult(true) : check.build(),
          ctx,
          { maxMs: 15000 },
        );
        if (looksLikeError(result)) return "Error: Certificate operation declined. Do not retry.";
        if (otp)
          return result.trim() === "true"
            ? a.as_value
              ? JSON.stringify({ generated: true })
              : "Challenge generated. Use the local SCEP OTP table for secure distribution."
            : "Error: Challenge generation unconfirmed. Verify locally before retrying.";
        if (a.as_value)
          return result.trim() === "[]"
            ? JSON.stringify({ submitted: true, verified: false })
            : "Error: Card result unknown. Verify locally. Do not retry.";
        return "Card request accepted. Verify local card state.";
      } catch {
        return "Error: Certificate action unconfirmed. Do not retry.";
      }
    },
  }),
];
