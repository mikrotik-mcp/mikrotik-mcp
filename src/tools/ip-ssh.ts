/**
 * SSH server settings — `/ip ssh`.
 *
 * RouterOS's SSH **server** configuration submenu (distinct from `/ip service
 * ssh`, which only controls the listening port/ACL). This is where TCP
 * forwarding, crypto strength, password-vs-key policy and the host key live —
 * notably `forwarding-enabled`, which a bastion needs set to `local`/`both` for
 * SSH ProxyJump (`jumpVia`) to work. Cipher selection is limited to AES
 * and the device's strong automatic policy.
 */
import { isRouterOS725OrLater } from "../core/routeros-v6";
import { z } from "zod";
import { parseSshSettings } from "../core/routeros-parse";
import { isYes } from "../utils/yes";
import { executeMikrotikCommand } from "../core/connector";
import { DANGEROUS, READ, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, yesno } from "../core/routeros";

export const sshChoices = {
  "forwarding-enabled": ["no", "local", "remote", "both"],
  ciphers: ["aes-gcm", "aes-ctr", "aes-gcm,aes-ctr", "aes-ctr,aes-gcm", "auto"],
  "password-authentication": ["yes", "no", "yes-if-no-key"],
  "publickey-authentication-options": ["none", "touch-required", "verify-required"],
  "host-key-type": ["rsa", "ed25519", "secp256r1", "secp384r1", "secp521r1"],
} as const;

export const ipSshTools: ToolModule = [
  defineTool({
    name: "get_ssh_settings",
    title: "Get SSH Server Settings",
    annotations: READ,
    description:
      "Show the RouterOS SSH **server** configuration (`/ip ssh print`) — TCP forwarding policy " +
      "(`forwarding-enabled`), cipher list (`ciphers`), `strong-crypto`, password policy " +
      "(`password-authentication`) and the host key (`host-key-type`, `host-key-size`). " +
      "This is the SSH SERVER's behaviour, separate from `/ip service ssh` (which only sets the SSH " +
      "port and source-address ACL — see get_ip_service). Use this to check, for example, whether a " +
      "router can act as an SSH jump host (`forwarding-enabled` must be `local` or `both`).",
    async handler(_a, ctx) {
      ctx.info("Reading /ip ssh settings");
      const result = await executeMikrotikCommand("/ip ssh print", ctx);
      return isEmpty(result)
        ? "No SSH server settings returned."
        : `SSH SERVER SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_ssh_settings",
    title: "Configure SSH Server Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update the RouterOS SSH **server** settings (`/ip ssh set`). Configure the `/ip ssh` " +
      "submenu — pass only what you want to change:\n" +
      "• `forwarding_enabled` — TCP forwarding policy: `no` | `local` | `remote` | `both`. **Set to " +
      "`local` (or `both`) to let this router act as an SSH jump host / bastion** for ProxyJump " +
      "(`jumpVia`); `remote` allows reverse forwarding.\n" +
      "• `strong_crypto` — use stronger crypto: prefer 256-bit+ ciphers, bigger DH primes, stronger HMACs, " +
      "and disable weak/legacy algorithms (recommended for hardening).\n" +
      "• `ciphers` — ordered AES list or auto with strong crypto enabled. Verify your client's support and keep a backup management session open.\n" +
      "• `always_allow_password_login` — allow password auth even when the user has an SSH public key set.\n" +
      "• `password_authentication` — yes, no or yes-if-no-key. Verify key access first.\n" +
      "• `host_key_type` — RSA, Ed25519 or an available ECDSA curve. Changing it regenerates the host key, so " +
      "existing clients will see a changed key and must re-trust it.\n" +
      "• `host_key_size` — RSA host-key size in bits (e.g. 2048 or 4096); applies to `rsa` host keys.\n" +
      "Note: this is NOT the SSH port/ACL — for that use set_ip_service on the `ssh` service.",
    inputSchema: {
      forwarding_enabled: z
        .enum(sshChoices["forwarding-enabled"])
        .optional()
        .describe(
          "TCP forwarding policy. `local`/`both` are required for this router to be a jump host.",
        ),
      ciphers: z
        .enum(sshChoices.ciphers)
        .optional()
        .describe(
          "Ordered cipher list. For auto, enable strong_crypto first or in the same request.",
        ),
      strong_crypto: z
        .boolean()
        .optional()
        .describe("Prefer strong ciphers/MACs/DH and disable weak ones (hardening)."),
      password_authentication: z
        .enum(sshChoices["password-authentication"])
        .optional()
        .describe("Verify key access before disabling password logins."),
      publickey_authentication_options: z
        .enum(sshChoices["publickey-authentication-options"])
        .optional(),
      known_hosts_validation: z.boolean().optional(),
      known_hosts_trusted_subnets: z
        .union([z.literal(""), z.string().trim().min(1)])
        .optional()
        .describe(
          "Existing host key validation exceptions. An empty string clears all exceptions.",
        ),
      always_allow_password_login: z
        .boolean()
        .optional()
        .describe("Allow password login even when the user has an SSH public key configured."),
      allow_none_crypto: z
        .boolean()
        .optional()
        .describe("Legacy setting, rejected on RouterOS 7.25+. Keep encryption enabled."),
      host_key_type: z
        .enum(sshChoices["host-key-type"])
        .optional()
        .describe(
          "Host key algorithm. Changing it regenerates the host key (clients must re-trust).",
        ),
      host_key_size: z
        .preprocess(
          (value) => (typeof value === "string" ? Number(value) : value),
          z.literal([2048, 4096, 8192]),
        )
        .optional()
        .describe("RSA only. This tool accepts 2048, 4096 or 8192 bits."),
    },
    async handler(a, ctx) {
      const provided = [
        a.forwarding_enabled,
        a.strong_crypto,
        a.ciphers,
        a.password_authentication,
        a.publickey_authentication_options,
        a.known_hosts_validation,
        a.known_hosts_trusted_subnets,
        a.always_allow_password_login,
        a.allow_none_crypto,
        a.host_key_type,
        a.host_key_size,
      ].some((v) => v !== undefined);
      if (!provided) {
        return (
          "No settings specified. Provide at least one of: forwarding_enabled, strong_crypto, ciphers, " +
          "password_authentication, publickey_authentication_options, known_hosts_validation, " +
          "known_hosts_trusted_subnets, always_allow_password_login, allow_none_crypto, host_key_type, host_key_size."
        );
      }

      if (
        a.host_key_size !== undefined &&
        a.host_key_type !== undefined &&
        a.host_key_type !== "rsa"
      )
        return "Error: host_key_size only applies to RSA host keys.";
      if (a.always_allow_password_login !== undefined && a.password_authentication !== undefined)
        return "Error: Supply one password login policy.";
      const modern =
        (a.allow_none_crypto !== undefined || a.always_allow_password_login !== undefined) &&
        (await isRouterOS725OrLater(ctx));
      if (modern && a.allow_none_crypto !== undefined)
        return "Error: allow-none-crypto is unavailable on this version.";
      if (a.host_key_size !== undefined && a.host_key_type === undefined) {
        const before = parseSshSettings(await executeMikrotikCommand("/ip ssh print", ctx));
        if (before["host-key-type"] !== "rsa")
          return "Error: host_key_size requires a verified RSA host key.";
      }
      if (a.ciphers) {
        if (a.allow_none_crypto !== undefined || a.strong_crypto === false)
          return "Error: Do not combine ciphers with legacy or weakened encryption settings.";
        const before = parseSshSettings(await executeMikrotikCommand("/ip ssh print", ctx));
        if (!before.ciphers)
          return "Error: Cannot verify support for SSH ciphers. No changes made.";
        if (a.ciphers === "auto" && !a.strong_crypto && !isYes(before["strong-crypto"]))
          return "Error: Enable strong_crypto before selecting auto.";
      }
      ctx.info("Updating /ip ssh settings");
      const requested: Record<string, string | number | boolean | undefined> = {
        "forwarding-enabled": a.forwarding_enabled,
        "strong-crypto": a.strong_crypto,
        ciphers: a.ciphers,
        "password-authentication": modern
          ? a.always_allow_password_login
            ? "yes"
            : "yes-if-no-key"
          : a.password_authentication,
        "publickey-authentication-options": a.publickey_authentication_options,
        "known-hosts-validation": a.known_hosts_validation,
        "always-allow-password-login": modern ? undefined : a.always_allow_password_login,
        "allow-none-crypto": a.allow_none_crypto,
        "host-key-type": a.host_key_type,
        "host-key-size": a.host_key_size,
      };
      const cmd = new Cmd("/ip ssh set");
      for (const [key, value] of Object.entries(requested)) {
        if (typeof value === "boolean") cmd.bool(key, value);
        else cmd.opt(key, value);
      }
      if (a.known_hosts_trusted_subnets !== undefined)
        cmd.set("known-hosts-trusted-subnets", a.known_hosts_trusted_subnets);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to update SSH server settings: ${result}`;

      const after = await executeMikrotikCommand("/ip ssh print", ctx).catch(() => "");
      if (isEmpty(after) || looksLikeError(after))
        return "Error: SSH settings unconfirmed. Verify access before retrying.";
      const saved = parseSshSettings(after);
      for (const [field, value] of Object.entries(requested)) {
        if (
          value !== undefined &&
          saved[field] !== (typeof value === "boolean" ? yesno(value) : String(value))
        )
          return `Error: Saved SSH setting ${field} does not match the request. Verify access before retrying.`;
      }
      if (a.ciphers === "auto" && !isYes(saved["strong-crypto"]))
        return "Error: Saved SSH cipher policy does not match the request. Verify access before retrying.";
      if (
        a.known_hosts_trusted_subnets === "" &&
        (
          await executeMikrotikCommand(
            ":put [:len [/ip ssh get known-hosts-trusted-subnets]]",
            ctx,
          ).catch(() => "")
        ).trim() !== "0"
      )
        return "Error: Could not verify that host key validation exceptions were cleared.";
      return `SSH server settings updated:\n\n${after}`;
    },
  }),

  defineTool({
    name: "regenerate_ssh_host_key",
    title: "Regenerate SSH Host Key",
    annotations: DANGEROUS,
    description:
      "Regenerate the router's SSH host key (`/ip ssh regenerate-host-key`), using the current " +
      "`host-key-type`/`host-key-size`. WARNING: this changes the server's identity — EVERY existing " +
      "SSH client will get a host-key-mismatch warning and must re-trust the router (remove its old " +
      "entry from `~/.ssh/known_hosts`). Do this only when rotating keys or after changing " +
      "`host_key_type`. It does not drop the current session.",
    async handler(_a, ctx) {
      ctx.info("Regenerating /ip ssh host key");
      const result = await executeMikrotikCommand("/ip ssh regenerate-host-key", ctx);
      if (looksLikeError(result)) return `Failed to regenerate SSH host key: ${result}`;
      return (
        "SSH host key regenerated. Existing clients will see a changed host key and must re-trust the " +
        `router (clear its old entry from known_hosts).${result.trim() ? `\n\n${result.trim()}` : ""}`
      );
    },
  }),

  defineTool({
    name: "export_ssh_host_key",
    title: "Export SSH Host Keys",
    annotations: DANGEROUS,
    description:
      "Back up the router's SSH host keys locally. RouterOS requires sensitive permission and creates BOTH private and public files. Supply passphrase for an encrypted PKCS#8 private file. Never distribute the private file. Use a new root prefix and protect the files until removal.",
    inputSchema: {
      key_file_prefix: z
        .string()
        .min(1)
        .max(220)
        .regex(/^[A-Za-z0-9_-](?:[A-Za-z0-9._ -]*[A-Za-z0-9_-])?$/)
        .describe("New root filename prefix, for example myrouter."),
      passphrase: z
        .string()
        .min(1)
        .max(512)
        .optional()
        .describe(
          "Encrypt the private host key. Omitting this can leave a plaintext private key on the router.",
        ),
    },
    async handler(a, ctx) {
      const prefix = a.key_file_prefix;
      const inspect = new Cmd(":local prefix")
        .raw(quoted(prefix))
        .raw(
          '; :foreach kind in={"rsa";"ed25519";"ecdsa"} do={ :local stem ($prefix . "_" . $kind);',
        )
        .raw(':foreach suffix in={".pem";"_pub.pem";"";".pub";"_pub"} do={')
        .raw(
          ":if ([:len [/file find where name=($stem . $suffix)]] > 0) do={ :put ($kind . $suffix) } } }",
        )
        .build();
      const uncertain =
        "Error: SSH host key export unconfirmed. Check and protect any private key files before retrying.";
      try {
        if ((await executeMikrotikCommand(inspect, ctx)).trim())
          return "Error: Could not verify an unused SSH host key prefix.";
        const cmd = new Cmd("/ip ssh export-host-key")
          .set("key-file-prefix", prefix)
          .opt("passphrase", a.passphrase);
        const result = await executeMikrotikCommand(cmd.build(), ctx);
        if (looksLikeError(result))
          return "Error: SSH host key export rejected. Check for partial files.";
        const files = (await executeMikrotikCommand(inspect, ctx)).trim().split(/\s+/);
        if (files.length !== 2) return uncertain;
        for (const kind of ["rsa", "ed25519", "ecdsa"]) {
          const pem = files.includes(`${kind}.pem`) && files.includes(`${kind}_pub.pem`);
          const legacy =
            files.includes(kind) &&
            (files.includes(`${kind}.pub`) || files.includes(`${kind}_pub`));
          if (!pem && !legacy) continue;
          if (a.passphrase !== undefined) {
            const file = quoted(`${prefix}_${kind}.pem`);
            const probe = new Cmd(":put ([:pick [/file get")
              .raw(file)
              .raw('contents] 0 37] = "-----BEGIN ENCRYPTED PRIVATE KEY-----")');
            if (!pem || (await executeMikrotikCommand(probe.build(), ctx)).trim() !== "true")
              return uncertain;
          }
          return `SSH host key pair exported. Files include ${a.passphrase ? "encrypted " : ""}private key material. Protect and remove the exports when finished.`;
        }
        return uncertain;
      } catch {
        return uncertain;
      }
    },
  }),

  defineTool({
    name: "import_ssh_host_key",
    title: "Import SSH Host Key",
    annotations: DANGEROUS,
    description:
      "Replace the router's SSH host identity from a staged private key in PEM or PKCS#8 format. Verify the new fingerprint independently before trusting future connections. Keep the passphrase out of the audit reason.",
    inputSchema: {
      private_key_file: z
        .string()
        .min(1)
        .max(255)
        .regex(/^[^\p{Cc}]+$/u)
        .describe("Private-key filename on the router."),
      passphrase: z.string().optional().describe("Passphrase for an encrypted private key."),
      public_key_file: z
        .string()
        .optional()
        .describe("Unsupported for host keys. Omit this legacy field."),
    },
    async handler(a, ctx) {
      if (a.public_key_file !== undefined)
        return "Error: Host key import accepts only private_key_file and an optional passphrase. Use public keys for user authentication.";
      const cmd = new Cmd("/ip ssh import-host-key")
        .set("private-key-file", a.private_key_file)
        .opt("passphrase", a.passphrase);
      try {
        const result = await executeMikrotikCommand(cmd.build(), ctx);
        if (looksLikeError(result))
          return "Error: SSH host key import rejected. Verify the file and passphrase.";
        return "SSH host key imported. Verify the new fingerprint independently before reconnecting.";
      } catch {
        return "Error: SSH host key import unconfirmed. Verify the router identity before retrying.";
      }
    },
  }),
];
