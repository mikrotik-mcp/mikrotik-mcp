/**
 * Runtime configuration: one or more named MikroTik devices + MCP transport.
 *
 * For multi-device setups (e.g. building a tunnel between two routers) define a
 * `devices` map via a JSON config file (`--config` / `MIKROTIK_CONFIG_FILE`) or
 * the `MIKROTIK_DEVICES` env var. Each device gets a name the AI can target
 * per tool call.
 */
import { EngineSchema } from "./embeddings/settings";
import { SECRET_REF } from "./core/secret-ref";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { settings as veyrSettings } from "./veyr/settings";
import { z } from "zod";
import { ServiceProbeConfigSchema } from "./service-contracts/model";

/**
 * Default observability DB location: `~/.mikrotik-mcp/events.db`. `homedir()`
 * resolves the per-user home on Windows, macOS and Linux, so the database lives
 * outside the project tree and survives reinstalls. Overridable via
 * `MIKROTIK_DASHBOARD__DB_PATH` / `--dashboard-db` / the config `dashboard` block.
 */
export const DEFAULT_DASHBOARD_DB = join(homedir(), ".mikrotik-mcp", "events.db");

/**
 * Default configuration-snapshot DB location: `~/.mikrotik-mcp/snapshots.db`.
 * Snapshots persist independently of the observability dashboard, so they get
 * their own database alongside `events.db` in the per-user state directory.
 */
export const DEFAULT_SNAPSHOT_DB = join(homedir(), ".mikrotik-mcp", "snapshots.db");

/** Default SQLite path for collected NetFlow/IPFIX records. */
export const DEFAULT_FLOWS_DB = join(homedir(), ".mikrotik-mcp", "flows.db");

/**
 * Default knowledge-graph memory DB: `~/.mikrotik-mcp/memory.db`. Persists
 * entities, relations and observations across sessions so the AI builds
 * long-term structured knowledge about the managed network.
 */
export const DEFAULT_MEMORY_DB = join(homedir(), ".mikrotik-mcp", "memory.db");

/**
 * Default LLM tool-feedback DB: `~/.mikrotik-mcp/feedback.db`. Stores deduplicated
 * bug reports, missing-tool requests and parameter confusion filed by AI agents
 * so recurring gaps aggregate into a single triageable counter.
 */
export const DEFAULT_FEEDBACK_DB = join(homedir(), ".mikrotik-mcp", "feedback.db");

/**
 * Default local backup vault: `~/.mikrotik-mcp/backups/`. Holds `/export` `.rsc`
 * config backups on the MCP server's own filesystem (NOT on the device, NOT S3),
 * one file per backup. Override with `MIKROTIK_BACKUP_DIR`.
 */
export const DEFAULT_BACKUP_DIR = join(homedir(), ".mikrotik-mcp", "backups");

/**
 * Default config version-history store: `~/.mikrotik-mcp/config-history/`. Holds
 * point-in-time snapshots of the dashboard's own configuration (one JSON file
 * per version) so a change can be reviewed and rolled back from the Config page.
 */
export const DEFAULT_CONFIG_HISTORY_DIR = join(homedir(), ".mikrotik-mcp", "config-history");

/**
 * Where the dashboard's Config Studio writes when config did NOT come from a
 * `--config` file (e.g. it was assembled from env/flags). Sits beside the other
 * per-user state so a hand-started server can still be made file-editable.
 */
export const DEFAULT_CONFIG_FILE = join(homedir(), ".mikrotik-mcp", "config.json");

export const TransportSchema = z.enum(["stdio", "sse", "streamable-http"]);
export type Transport = z.infer<typeof TransportSchema>;

export const McpServerSettingsSchema = z.object({
  transport: TransportSchema.default("stdio"),
  host: z.string().default("0.0.0.0"),
  port: z.coerce.number().int().positive().default(8000),
  /** Comma-separated Host header allowlist for DNS-rebinding protection. "*" disables it. */
  allowedHosts: z.string().default(""),
  /** Comma-separated Origin header allowlist for DNS-rebinding protection. */
  allowedOrigins: z.string().default(""),
  /**
   * Comma-separated CORS allow-list for the `/mcp` endpoint. Empty uses the
   * built-in MCP-host defaults (ChatGPT, Claude); "*" allows any origin.
   * Required for the ChatGPT Apps connector (its preflight needs CORS).
   */
  corsOrigins: z.string().default(""),
  /**
   * Close an HTTP session after this many milliseconds without a request
   * (default 24 hours). The client then gets HTTP 404 and initializes again.
   */
  sessionIdleTimeout: z.coerce.number().int().positive().default(86_400_000),
  /**
   * Page size for `tools/list`. `0` (default) sends every tool in one response —
   * the current behaviour. A positive value delivers the SAME full catalog in
   * cursor-paginated pages (MCP-standard) so clients that struggle with a very
   * large single response can still load EVERY tool. No tool is ever disabled.
   */
  toolPageSize: z.coerce.number().int().min(0).default(0),
  /**
   * Which tools `tools/list` contains.
   *
   * - `auto` (default) — `core` when the catalog has more than 100 tools,
   *   `full` otherwise. A host that receives a thousand tools loads only some of
   *   them; a tool it did not load looks missing to the model, which then stops.
   *   With a short list every tool the model sees is callable.
   * - `full` — every tool.
   * - `core` — only the pinned core set (the tool gateway, Safe Mode control,
   *   access scope, call history) plus `coreTools`. Every other tool still
   *   exists and runs through `invoke_tool` with the same validation, checks
   *   and audit record. Use it for hosts that load only part of a large tool
   *   list, where a tool can be listed by the server and still be unreachable.
   */
  toolSurface: z.enum(["auto", "full", "core"]).default("auto"),
  /**
   * Search the tool catalog by meaning as well as by words (`find_tools`). It
   * uses a small embedding model that runs on this host; nothing is sent out.
   */
  semanticSearch: z.boolean().default(true),
  /** Comma-separated extra tool names to list in `core` surface mode. */
  coreTools: z.string().default(""),
  /**
   * Emit MCP App view metadata (`_meta.ui`) on tools. Default false. Set true
   * to enable interactive table/detail widgets on read tools. When enabled,
   * every `list_*`/`get_*` read tool carries the auto-records view which adds
   * `(renders an MCP App view)` to tool descriptions — this can bloat the LLM
   * context and some MCP hosts hide or deprioritise tools that carry App /
   * `openai/outputTemplate` metadata. Disabled by default to keep the tool
   * surface lean and broadly compatible.
   */
  appViews: z.boolean().default(false),
  /**
   * How to treat tools the target device cannot run (see `src/core/capability.ts`).
   *
   * - `off` — never annotate or filter; the probe still runs for the dashboard.
   * - `annotate` (default) — unsupported tools stay listed but their description
   *   is prefixed with the reason, which is what the model reads when choosing.
   * - `filter` — unsupported tools are omitted from `tools/list` entirely.
   *
   * `filter` is honoured only in single-device mode: with several devices the
   * tool list is global while capabilities are per-device, so a tool unusable on
   * one router may be essential on another. In multi-device mode it degrades to
   * `annotate` with a warning.
   *
   * Independently of this setting, a tool declaring `requires` is always guarded
   * at call time — listing behaviour is UX, the guard is the safety net.
   */
  capabilityGating: z.enum(["off", "annotate", "filter"]).default("annotate"),
  /**
   * Optional HTTP transport authentication (OAuth 2.1 / OIDC Bearer JWT),
   * role-based access control (RBAC), and per-client rate limiting.
   */
  auth: z
    .object({
      enabled: z.boolean().default(false),
      issuer: z.string().optional(),
      audience: z.string().optional(),
      jwksUri: z.string().optional(),
      hs256Secret: z.string().optional(),
      authorizationServer: z.string().optional(),
      resourceUrl: z.string().optional(),
      roleClaim: z.string().default("roles"),
      defaultRole: z
        .enum(["viewer", "vpn-operator", "firewall-admin", "operator", "admin"])
        .default("viewer"),
      rateLimitMax: z.coerce.number().int().min(0).default(0),
      rateLimitWindowMs: z.coerce.number().int().positive().default(60_000),
    })
    .optional(),
});
export type McpServerSettings = z.infer<typeof McpServerSettingsSchema>;

/** Connection details for a single MikroTik device. */
/**
 * Inline SSH jump host (bastion) — the same SSH connection fields a device has.
 * Used by a device's `jumpHost` when the bastion is NOT itself a configured
 * device; prefer a device's `jumpVia` to reuse an existing entry's credentials.
 */
export const JumpHostSchema = z.object({
  host: z.string(),
  port: z.coerce.number().int().positive().default(22),
  username: z.string().default("admin"),
  password: z.string().optional(),
  keyFilename: z.string().optional(),
  privateKey: z.string().optional(),
  keyPassphrase: z.string().optional(),
  timeoutMs: z.coerce.number().int().positive().optional(),
});
export type JumpHostConfig = z.infer<typeof JumpHostSchema>;

export const DeviceConfigSchema = z
  .object({
    host: z.string().default("127.0.0.1"),
    /** Alternate static management IPs, tried after host (Primary), in order.
     * Every address must belong to this same router and uses the same credentials/ports.
     */
    fallbackHosts: z
      .array(z.union([z.ipv4(), z.ipv6()]))
      .max(7)
      .optional(),
    username: z.string().default("admin"),
    password: z.string().default(""),
    /** Dedicated bandwidth-test credentials; never changes SSH authentication. */
    bandwidthAuth: z
      .object({ username: z.string().min(1).max(32), password: z.string().min(1).max(32) })
      .optional(),
    /** Existing RADIUS-backed SOCKS5 container and its public client endpoint. */
    socks5: z
      .object({
        containerName: z.string().min(1),
        accessDirectory: z
          .string()
          .max(512)
          .regex(
            /^\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*$/,
            "Set a dedicated absolute router directory below a storage volume.",
          )
          .optional()
          .describe(
            "Policy directory mounted read-only at /run/socks-access by this SOCKS5 container.",
          ),
        publicHost: z.union([z.hostname(), z.ipv4(), z.ipv6()]),
        publicPort: z.number().int().min(1).max(65535),
      })
      .strict()
      .optional(),
    /** WhatsApp proxies are shared relays. Counters are grouped by chat and media. */
    whatsapp: z
      .strictObject({
        containerName: z.string().min(1),
        publicHost: z.union([z.hostname(), z.ipv4(), z.ipv6()]),
        chatPort: z.number().int().min(1).max(65535).default(443),
        mediaPort: z.number().int().min(1).max(65535).default(587),
        accessDirectory: z
          .string()
          .max(512)
          .regex(/^\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*$/)
          .optional()
          .describe(
            "Dedicated router policy directory mounted read-only at /run/whatsapp-access. Only explicitly allowed User Manager accounts may log into the managed HTTPS portal.",
          ),
        portalPort: z
          .number()
          .int()
          .min(1)
          .max(65535)
          .default(8443)
          .describe(
            "Public HTTPS access portal port when this device uses managed WhatsApp access.",
          ),
        usageDirectory: z
          .string()
          .max(512)
          .regex(/^\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*$/)
          .optional()
          .describe(
            "Dedicated router directory mounted read-write at /run/whatsapp-usage for private HAProxy snapshots.",
          ),
      })
      .refine(
        (value) => value.chatPort !== value.mediaPort,
        "Chat and media require different public ports.",
      )
      .refine(
        (v) => !v.accessDirectory || (v.portalPort !== v.chatPort && v.portalPort !== v.mediaPort),
        "The HTTPS portal needs a separate public port.",
      )
      .refine(
        (v) =>
          !v.accessDirectory ||
          !v.usageDirectory ||
          (v.accessDirectory !== v.usageDirectory &&
            !v.accessDirectory.startsWith(`${v.usageDirectory}/`) &&
            !v.usageDirectory.startsWith(`${v.accessDirectory}/`)),
        "Use separate, non-overlapping access and usage directories.",
      )
      .optional(),
    /** Private Telemt admin origin. tokenFrom holds the value following "Bearer ". */
    mtproxy: z
      .object({
        usageMetrics: z
          .boolean()
          .optional()
          .describe(
            "Collect per-user traffic and connections from the bearer-protected /metrics endpoint on the same private Telemt origin.",
          ),
        maxCredentialHours: z
          .number()
          .int()
          .min(1)
          .max(8760)
          .optional()
          .describe(
            "Maximum hours until expiry when issuing or renewing a personal MTProxy credential (default 24).",
          ),
        apiUrl: z.url().refine((value) => {
          const url = URL.parse(value);
          if (
            !url ||
            url.username ||
            url.password ||
            url.search ||
            url.hash ||
            url.pathname !== "/"
          )
            return false;
          const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
          return url.protocol === "https:" || (url.protocol === "http:" && loopback);
        }, "Use an HTTPS origin or an HTTP loopback origin for a local tunnel."),
        tokenFrom: z
          .string()
          .regex(SECRET_REF)
          .describe(
            "Reference to a token matching the Telemt Authorization header after its Bearer prefix.",
          ),
        caFile: z
          .string()
          .min(1)
          .optional()
          .describe("Trusted PEM CA for the private HTTPS management endpoint."),
      })
      .strict()
      .describe(
        "Enable per-user MTProxy credentials and a dashboard check every 60 seconds that revokes credentials of disabled or deleted User Manager accounts. Issuance and renewal require an enabled account and a lifetime within the configured maximum.",
      )
      .optional(),
    port: z.coerce.number().int().positive().default(22),
    keyFilename: z.string().optional(),
    /** Optional inline private key (PEM). Takes precedence over keyFilename. */
    privateKey: z.string().optional(),
    /** Passphrase for an encrypted private key (keyFilename or privateKey). */
    keyPassphrase: z.string().optional(),
    /**
     * Read the password from outside the configuration: `env:NAME`,
     * `file:/path` or `keyring:service/account` (macOS Keychain, Linux Secret Service). It is read each time a connection opens. Wins over `password`.
     */
    passwordFrom: z
      .string()
      .regex(SECRET_REF, "Use env:NAME, file:/path or keyring:service/account")
      .optional(),
    /** Like `passwordFrom`, for the passphrase of the private key. */
    keyPassphraseFrom: z
      .string()
      .regex(SECRET_REF, "Use env:NAME, file:/path or keyring:service/account")
      .optional(),
    /**
     * Sign in with the SSH agent of the host (`SSH_AUTH_SOCK`). The private key
     * stays in the agent (or on a hardware key behind it) and is never read by
     * this server.
     */
    sshAgent: z.boolean().optional(),
    /**
     * Pin the router's SSH host key: its SHA-256 fingerprint as `ssh-keygen -lf`
     * prints it (`SHA256:…`). A router that shows another key is refused.
     */
    hostKeySha256: z
      .string()
      .regex(/^(?:SHA256:)?[A-Za-z0-9+/]{43}=?$/, "Use the SHA256:… fingerprint")
      .optional(),
    /** SSH connect timeout in milliseconds. */
    timeoutMs: z.coerce.number().int().positive().default(10_000),
    /**
     * SSH jump host: reach this device THROUGH another configured device used as a
     * bastion (SSH ProxyJump). Set to the NAME of another device in this config —
     * the MCP opens an SSH session to that router and tunnels onward to this
     * device's `host:port`, so this device needs no port exposed to the network.
     * The bastion must be an SSH device (not MAC-Telnet) and may itself set
     * `jumpVia` for a multi-hop chain. SSH-only; ignored for a MAC-Telnet device.
     * Requires SSH TCP forwarding on the bastion (`/ip ssh set
     * forwarding-enabled=local`). Use `jumpHost` instead for a non-device bastion.
     */
    jumpVia: z.string().optional(),
    /**
     * Inline SSH jump host (bastion) for when it isn't a configured device — same
     * SSH connection fields as a device. Prefer `jumpVia` to reuse an existing
     * device entry. Ignored when `jumpVia` is also set.
     */
    jumpHost: JumpHostSchema.optional(),
    /**
     * Target MAC address (e.g. `48:A9:8A:C6:42:F7`). When set, this device is
     * reached over **MAC-Telnet** (Layer-2, UDP 20561) instead of SSH — no IP is
     * needed, so it works for a freshly-unboxed or misconfigured router. The
     * `host`/`port`/key fields above are ignored for a MAC device; auth uses
     * `username`/`password` (MTWEI, falling back to MD5 on legacy gear).
     */
    mac: z.string().optional(),
    /**
     * Optional explicit in-packet source MAC for MAC-Telnet. Usually omitted —
     * the resolver uses the real MAC of the egress interface, which is what
     * RouterOS's mac-server requires to answer.
     */
    sourceMac: z.string().optional(),
    /**
     * Optional UDP delivery host for MAC-Telnet (e.g. a subnet broadcast like
     * `10.0.0.255`). Omit to auto-discover the route by spraying every
     * interface's directed broadcast.
     */
    macHost: z.string().optional(),
    /** Optional UDP port the device's mac-server listens on (default 20561). */
    macPort: z.coerce.number().int().positive().optional(),
    /**
     * Use the RouterOS **REST API** (`/rest`, RouterOS 7.9+) where the command
     * maps cleanly, falling back to SSH for everything it cannot express —
     * `/export`, Safe Mode, the interactive `/tool` commands, `[find]` selectors.
     *
     * REST returns structured JSON and real HTTP status codes instead of scraped
     * console text, and skips the per-command SSH channel setup. Opt-in per
     * device: it changes the shape of some tool output (list results render in
     * the `print detail` form), and it requires the `www-ssl` service enabled.
     */
    api: z.boolean().optional(),
    vaultEntry: z.string().min(1).optional(),
    /** HTTPS port for the REST API (`/ip service www-ssl`). Default 443. */
    apiPort: z.coerce.number().int().positive().optional(),
    /**
     * Accept a self-signed TLS certificate for the REST API. RouterOS ships one
     * by default, so most deployments need this — but it disables certificate
     * verification, so it stays a deliberate opt-in rather than the default.
     */
    apiInsecureTls: z.boolean().optional(),
    /** Free-text label shown to the AI (e.g. "HQ edge router"). */
    description: z.string().optional(),
    /**
     * Free-form labels for selecting groups of devices — e.g. `["branch", "eu"]`.
     * Used by staged fleet rollouts (`targets: { tags: ["branch"] }`) so a change
     * can name a class of routers rather than enumerating them, which is both
     * shorter and less likely to silently miss a device someone added later.
     */
    tags: z.array(z.string()).default([]),
    /** When true, this device is excluded from the MCP tool surface — the AI cannot target it. */
    disabled: z.boolean().optional(),
  })
  .superRefine((device, ctx) => {
    if (!device.fallbackHosts?.length) return;
    if (device.mac)
      ctx.addIssue({
        code: "custom",
        path: ["fallbackHosts"],
        message: "IP failover is not available for MAC-Telnet.",
      });
    const canonical = (host: string) =>
      host.includes(":") ? new URL(`http://[${host}]/`).hostname : host.toLowerCase();
    const seen = new Set([
      device.host.includes(":") && !z.ipv6().safeParse(device.host).success
        ? device.host
        : canonical(device.host),
    ]);
    device.fallbackHosts.forEach((host, i) => {
      // Refinements may run even when an individual field failed validation.
      if (!z.union([z.ipv4(), z.ipv6()]).safeParse(host).success) return;
      const key = canonical(host);
      if (seen.has(key))
        ctx.addIssue({
          code: "custom",
          path: ["fallbackHosts", i],
          message: "Each management address must be unique, including Primary.",
        });
      seen.add(key);
    });
  });
export type DeviceConfig = z.infer<typeof DeviceConfigSchema>;

/**
 * Optional S3-compatible object storage for shipping backup/export files off
 * the device. When omitted, the S3 backup tools are inert. Credentials follow
 * Bun's native S3 conventions (`S3_*`, then `AWS_*` env fallbacks) and may be
 * overridden here or via a JSON config `s3` block.
 */
export const S3ConfigSchema = z.object({
  accessKeyId: z.string().optional(),
  secretAccessKey: z.string().optional(),
  sessionToken: z.string().optional(),
  region: z.string().optional(),
  /** Custom endpoint for R2/MinIO/Spaces/etc. Omit for AWS S3. */
  endpoint: z.string().optional(),
  bucket: z.string().optional(),
  /** Key prefix prepended to backup object keys, e.g. "mikrotik/". */
  prefix: z.string().default(""),
  /** Presigned-URL lifetime (seconds) used for device `/tool fetch` transfers. */
  presignExpiresIn: z.coerce.number().int().positive().default(3600),
});
export type S3Config = z.infer<typeof S3ConfigSchema>;

/**
 * Optional real-time observability dashboard. When enabled, every MCP tool call
 * the LLM makes is intercepted at the registry, persisted to a Bun-native SQLite
 * database and streamed to a web dashboard (live feed + analytics) served on its
 * own host/port, independently of the MCP transport. Disabled by default.
 */
/**
 * Alert delivery channels. Every `url` here is a **credential** — for Slack,
 * Discord and ntfy the secret is the path, so anyone holding the URL can post
 * as you. They are masked (`maskUrl`) before any logging, storage or API
 * response. No SSRF validation is performed: these endpoints are configured
 * deliberately by the operator.
 */
/**
 * Audit export. Every finished tool call goes to a syslog collector or SIEM as
 * one RFC 5424 message. It works with the dashboard off.
 */
export const AuditConfigSchema = z.object({
  syslog: z
    .object({
      host: z.string().min(1),
      port: z.coerce.number().int().positive().default(514),
      protocol: z.enum(["udp", "tcp"]).default("udp"),
      /** Syslog facility number. 13 is "log audit". */
      facility: z.coerce.number().int().min(0).max(23).default(13),
      appName: z.string().default("mikrotik-mcp"),
      /** Add the redacted arguments of each call to the message. */
      includeInput: z.boolean().default(false),
      /** Send only calls that can change a router. */
      writesOnly: z.boolean().default(false),
    })
    .optional(),
});

/**
 * Git mirror for configuration snapshots: each snapshot is written as
 * `<device>.rsc` in `dir`, committed, and optionally pushed.
 */
export const GitMirrorConfigSchema = z.object({
  dir: z.string().min(1),
  commit: z.boolean().default(true),
  push: z.boolean().default(false),
  /** Put the menu sections in a fixed order (for reading and diffing only). */
  sortSections: z.boolean().default(false),
  /** `Name <email>` for the commits. */
  author: z.string().optional(),
});

/**
 * Human approval for changes an AI asks for. A tool call at or above `minRisk`
 * waits for a person in the dashboard and runs only after it is approved.
 */
export const ApprovalsConfigSchema = z.object({
  persist: z.boolean().optional(),
  fourEyes: z.boolean().optional(),
  enabled: z.boolean().default(false),
  minRisk: z.enum(["WRITE", "DESTRUCTIVE", "DANGEROUS"]).default("DESTRUCTIVE"),
  /** How long a request, and then its approval, stays valid. */
  ttlMinutes: z.coerce.number().int().min(1).max(1440).default(30),
  /** Alert channels that are told about each new request. */
  notify: z
    .array(z.enum(["slack", "discord", "ntfy", "telegram", "email", "webhook", "mcp"]))
    .default([]),
});

/**
 * Hotspot vouchers sold by a payment or billing system: `POST
 * /api/vouchers/issue` on the dashboard port, with its own token.
 */
export const VouchersConfigSchema = z.object({
  issue: z
    .object({
      /** The token the billing system sends as `Authorization: Bearer …`. */
      token: z.string().min(16).optional(),
      /** Read the token from `env:NAME`, `file:/path` or `keyring:service/account`. */
      tokenFrom: z.string().regex(SECRET_REF).optional(),
      /** The router that holds the hotspot. Default: the default device. */
      device: z.string().optional(),
      profile: z.string().optional(),
      /** Uptime of each voucher, e.g. `1d`. */
      uptimeLimit: z
        .string()
        .regex(/^\d+[wdhms](?:\d+[wdhms])*$/)
        .optional(),
      batch: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$/)
        .default("sold"),
      codePrefix: z
        .string()
        .regex(/^[A-Za-z0-9]{0,6}$/)
        .default("g"),
      maxPerMinute: z.coerce.number().int().min(1).max(600).default(30),
    })
    .refine((v) => Boolean(v.token || v.tokenFrom), "Set token or tokenFrom")
    .optional(),
});

export const AlertChannelsSchema = z.object({
  slack: z.object({ url: z.string().url() }).optional(),
  discord: z.object({ url: z.string().url() }).optional(),
  ntfy: z.object({ url: z.string().url(), token: z.string().optional() }).optional(),
  /** A Telegram bot: the token from @BotFather and the chat to post in. */
  telegram: z.object({ token: z.string().min(1), chatId: z.string().min(1) }).optional(),
  /**
   * Email over SMTP. Port 465 connects with TLS; any other port upgrades with
   * STARTTLS. A password is never sent over a connection that is not encrypted.
   */
  email: z
    .object({
      host: z.string().min(1),
      port: z.coerce.number().int().positive().optional(),
      secure: z.boolean().optional(),
      username: z.string().optional(),
      password: z.string().optional(),
      from: z.string().min(3),
      to: z.string().min(3),
    })
    .optional(),
  webhook: z
    .object({
      url: z.string().url(),
      method: z.string().optional(),
      headers: z.record(z.string(), z.string()).optional(),
    })
    .optional(),
  /** Push `notifications/message` to the connected MCP client. No config needed. */
  mcp: z.object({}).optional(),
});

/**
 * Alerting configuration. Rules are validated by `src/alerts/model.ts`; this
 * schema keeps them loose (`unknown[]`) so a malformed rule surfaces as a clear
 * alerting error at load rather than failing the entire server config.
 */
export const AlertsConfigSchema = z.object({
  enabled: z.boolean().default(true),
  rules: z.array(z.unknown()).default([]),
  channels: AlertChannelsSchema.default(() => ({})),
  /** Alert history retention, in records. */
  maxHistory: z.coerce.number().int().positive().default(5000),
  /** One message a day that sums up the alerts of the last 24 hours. */
  digest: z
    .object({
      enabled: z.boolean().default(false),
      /** Local hour of the day (0-23). */
      hour: z.coerce.number().int().min(0).max(23).default(8),
      channels: z
        .array(z.enum(["slack", "discord", "ntfy", "telegram", "email", "webhook", "mcp"]))
        .default([]),
    })
    .optional(),
});
export type AlertsConfig = z.infer<typeof AlertsConfigSchema>;

/**
 * Traffic Flow collection. Opt-in: nothing binds a UDP port unless `enabled` is
 * set (or `start_flow_collector` is called), and the store is only opened then.
 *
 * Flow volume on a busy link is unbounded, so retention is capped in two tiers —
 * raw records for hours, 1-minute rollups for weeks — plus a hard row cap whose
 * evictions are logged. Silent loss on a monitoring feature reads as "no
 * traffic", which is worse than no feature at all.
 */
export const FlowsConfigSchema = z.object({
  /** Limit the UDP receiver to one local IPv4 address when specified. */
  bindAddress: z.ipv4().optional(),
  /** Start the collector with the server. Off by default. */
  enabled: z.boolean().default(false),
  /** UDP port the device exports to (RouterOS default for NetFlow is 2055). */
  port: z.coerce.number().int().positive().default(2055),
  /** SQLite path (`:memory:` for an ephemeral store). */
  db: z.string().default(DEFAULT_FLOWS_DB),
  /** How long raw flow records are kept. */
  retentionHours: z.coerce.number().int().positive().default(24),
  /** How long 1-minute rollups are kept. */
  rollupDays: z.coerce.number().int().positive().default(30),
  /** Hard cap on raw rows; the oldest are evicted first (and logged). */
  maxRows: z.coerce.number().int().positive().default(2_000_000),
});
export type FlowsConfig = z.infer<typeof FlowsConfigSchema>;

/**
 * Policy-as-code: where to find rule files.
 *
 * Globs are deliberately simple (a directory, or `dir/*.yaml`) — the pattern
 * comes from config and the files it names are untrusted input, so a full glob
 * engine would add both a dependency and a path-traversal surface to a feature
 * whose entire point is being safe to run in CI.
 */
export const PolicyConfigSchema = z.object({
  /** Rule-file locations. A bare directory loads every .yaml/.yml/.json in it. */
  paths: z.array(z.string()).default(["./mikrotik-policies/*.yaml"]),
  /** Also load the bundled starter pack shipped with the server. */
  includeStarterPack: z.boolean().default(true),
});
export type PolicyConfig = z.infer<typeof PolicyConfigSchema>;

/**
 * Attack detection & response.
 *
 * `mode` is the setting that matters and it defaults to `detect`: the feature
 * watches, records and alerts, and changes nothing on a device until someone
 * deliberately turns responses on. An unattended loop that can write to a router
 * is a footgun, and the limits below exist because nobody is watching when they
 * matter — see `docs/tasks/11` §4 for the three failure modes each one prevents.
 */
export const AttacksConfigSchema = z.object({
  /** Master switch. Off means no polling and no detection at all. */
  enabled: z.boolean().default(false),
  /**
   * `detect` records and alerts only. `respond` additionally applies the timed
   * blocks the guards allow. Defaults to `detect`, deliberately.
   */
  mode: z.enum(["detect", "respond"]).default("detect"),
  /** How often the fleet is swept. */
  pollSeconds: z.coerce.number().int().positive().default(120),
  /** How far back each sweep reads. Must exceed pollSeconds so windows overlap. */
  windowMinutes: z.coerce.number().int().positive().default(10),
  /** Devices swept at once. */
  concurrency: z.coerce.number().int().positive().max(32).default(4),
  /** Minimum confidence before an automatic response is considered. */
  minConfidence: z.enum(["medium", "high", "confirmed"]).default("high"),
  /** How long an automatic block lasts. A wrong block must expire on its own. */
  blockTimeout: z.string().default("1h"),
  /** Automatic responses per device per hour, beyond which it refuses loudly. */
  maxBlocksPerHour: z.coerce.number().int().positive().default(6),
  /** Addresses and CIDRs that may never be blocked, whatever the evidence. */
  neverBlock: z.array(z.string()).default([]),
  /** Detectors permitted to trigger an automatic response. */
  autoRespondTo: z.array(z.string()).default(["brute-force", "credential-spray"]),
  /** Days of successful logins before "a new admin source" means anything. */
  learningDays: z.coerce.number().int().positive().default(7),
  /** Also read the on-device port-scan address list each sweep. */
  readScanList: z.boolean().default(true),
  /** How long incidents are kept. */
  retainDays: z.coerce.number().int().positive().default(90),
});
export type AttacksConfig = z.infer<typeof AttacksConfigSchema>;

/**
 * Scheduled audits — recurring READ-only audits run by the MCP host, with each
 * run diffed against the previous one so the operator hears about *changes*, not
 * a nightly restatement of a known posture.
 *
 * The limits here exist because an unattended loop has no operator to notice it
 * misbehaving: `concurrency` stops a fleet sweep from being a thundering herd of
 * SSH sessions, and `timeoutMs` stops one wedged device from holding a job open
 * until the next occurrence collides with it.
 */
export const SchedulesConfigSchema = z.object({
  /** Master switch. Off means no timer is armed and no job ever runs. */
  enabled: z.boolean().default(false),
  /** Job definitions, validated by `src/schedule/model.ts` at load. */
  jobs: z.array(z.unknown()).default([]),
  /** Concurrent device audits within one job. */
  concurrency: z.coerce.number().int().positive().max(64).default(4),
  /** Per-device wall-clock budget before the audit is abandoned. */
  timeoutMs: z.coerce.number().int().positive().default(600_000),
  /** Upper bound on the random start delay used to stagger a fleet sweep. */
  jitterMs: z.coerce.number().int().nonnegative().default(3_000),
  /** How often the scheduler wakes to check what is due. */
  tickSeconds: z.coerce.number().int().positive().default(30),
  /** Default run-history retention for jobs that don't set their own. */
  retainDays: z.coerce.number().int().positive().default(90),
});
export type SchedulesConfig = z.infer<typeof SchedulesConfigSchema>;

export const DashboardConfigSchema = z.object({
  /** Master switch. When false, zero overhead and no SQLite is loaded. */
  enabled: z.boolean().default(false),
  /**
   * Bind host for the dashboard HTTP/WebSocket server. Defaults to `0.0.0.0` so
   * the dashboard is reachable from other devices on the LAN (e.g. a phone or
   * laptop) — set a `token` to require auth, or bind `127.0.0.1` for local-only.
   */
  host: z.string().default("0.0.0.0"),
  /** Bind port for the dashboard server. */
  port: z.coerce.number().int().positive().default(9090),
  /** SQLite database path (`:memory:` for an ephemeral, in-process store). */
  dbPath: z.string().default(DEFAULT_DASHBOARD_DB),
  maxWorkers: z
    .number()
    .int()
    .min(0)
    .max(64)
    .default(0)
    .describe(
      "Maximum concurrent Bun workers for processing and local models. 0 selects a CPU and memory based limit.",
    ),
  /** Retention cap — older events are pruned beyond this many rows. */
  maxEvents: z.coerce.number().int().positive().default(100_000),
  /** Record tool input/output bodies. Off keeps only metadata. */
  captureBody: z.boolean().default(true),
  /** Apply broad field-name masking. Known credential fields are always masked before storage. */
  redactInput: z.boolean().default(false),
  /** Per-body truncation budget in characters. */
  maxBodyBytes: z.coerce.number().int().nonnegative().default(16_384),
  /** Optional bearer token; when set, the dashboard page and API require it. */
  token: z.string().optional(),
  /**
   * How many rows the Live Feed table renders. A display cap only — the in-memory
   * event buffer is separate and larger. Kept here (not in the browser) so it
   * shows in the effective config, is editable in the config editor, and is the
   * same for every viewer.
   */
  feedLimit: z.coerce.number().int().positive().max(10_000).default(200),
  /**
   * Serve the dashboard terminal (raw RouterOS commands from the browser). It
   * needs no token and no loopback bind: on an untrusted network, set `token`
   * or turn this off.
   */
  terminal: z.boolean().default(true),
  /**
   * Serve the dashboard Files page (browse, upload, download and copy router
   * files). It needs no token and no loopback bind: on an untrusted network,
   * set `token` or turn this off.
   */
  files: z.boolean().default(true),
});
export type DashboardConfig = z.infer<typeof DashboardConfigSchema>;

/**
 * Persistent knowledge-graph memory. Entities, relations and observations are
 * stored in a SQLite database so the AI can accumulate structured knowledge
 * across sessions. Enabled by default; the DB is opened lazily on first use.
 */
export const MemoryConfigSchema = z.object({
  engine: EngineSchema.optional(),
  /** Master switch — when false the memory tools are inert (no DB opened). */
  enabled: z.boolean().default(true),
  /** SQLite database path for the knowledge graph (`:memory:` for ephemeral). */
  dbPath: z.string().default(DEFAULT_MEMORY_DB),
});
export type MemoryConfig = z.infer<typeof MemoryConfigSchema>;

/**
 * LLM tool feedback & telemetry loop. Persists deduplicated reports when an AI
 * agent hits a missing capability, a tool bug, or a confusing schema, counting
 * repeat occurrences rather than creating duplicate tickets.
 */
export const FeedbackConfigSchema = z.object({
  /** Master switch — when false the feedback tools are inert (no DB opened). */
  enabled: z.boolean().default(true),
  /** SQLite database path for feedback issues (`:memory:` for ephemeral). */
  dbPath: z.string().default(DEFAULT_FEEDBACK_DB),
});
export type FeedbackConfig = z.infer<typeof FeedbackConfigSchema>;

/**
 * Tool-surface curation. This server exposes several hundred tools across ~110
 * modules; MCP clients discover tools by relevance search and only feed a capped
 * candidate set to the model, so a query can crowd out simple read tools (e.g.
 * `list_wireguard_*` losing to `build_wireguard_mesh`). Narrowing the surface to
 * the scopes a deployment actually uses makes every matching tool surface
 * reliably. Filtering is by module `slug` or `group` (see `moduleCatalog`).
 *
 * Semantics: when any allow-list (`enabledModules`/`enabledGroups`) is non-empty,
 * ONLY modules matching it register; everything else is dropped. The deny-lists
 * (`disabledModules`/`disabledGroups`) are then subtracted and take precedence —
 * a module named in both an allow- and a deny-list is excluded. All matching is
 * case-insensitive. Empty everywhere = the full surface (the default).
 */
/**
 * SSH connection pooling. When enabled (the default), the server keeps one
 * persistent SSH connection per device and opens a fresh exec channel for each
 * command — eliminating the ~200-500 ms handshake overhead per tool call.
 * Especially valuable through jump hosts, where the handshake cost doubles.
 */
export const SSHConfigSchema = z.object({
  /** Reuse SSH connections across tool calls (connection pooling). Default: true. */
  keepAlive: z.boolean().default(true),
  /** Interval (ms) for SSH keepalive packets on persistent connections. Default: 10 000. */
  keepAliveInterval: z.coerce.number().int().nonnegative().default(10_000),
  /** Close idle persistent connections after this duration (ms). Default: 30 000. */
  idleTimeout: z.coerce.number().int().positive().default(30_000),
});
export type SSHConfig = z.infer<typeof SSHConfigSchema>;

export const ToolFilterSchema = z.object({
  /** Module slugs to expose (allow-list). Empty = all modules. */
  enabledModules: z.array(z.string()).default([]),
  /** Module slugs to hide (deny-list, wins over enable). */
  disabledModules: z.array(z.string()).default([]),
  /** Module groups to expose (allow-list). Empty = all groups. */
  enabledGroups: z.array(z.string()).default([]),
  /** Module groups to hide (deny-list, wins over enable). */
  disabledGroups: z.array(z.string()).default([]),
});
export type ToolFilter = z.infer<typeof ToolFilterSchema>;

/**
 * Caller-scoped access control — a risk ceiling, device allow/deny lists and
 * tool globs enforced at the single call choke point in the registry.
 *
 * This is the grant an operator hands to an autonomous session: broader than
 * `readOnly: true` (which withholds every write tool from the whole process),
 * narrower than unrestricted. A running session may narrow it further via
 * `narrow_access_scope`, and can never widen it back — the configuration here
 * is the ceiling for the process lifetime.
 */
export const AccessConfigSchema = z.object({
  /** Master switch. Off by default — every existing deployment is unaffected. */
  enabled: z.boolean().default(false),
  /**
   * Highest risk tier callers may invoke. `READ` is equivalent to `readOnly`
   * but enforced per call (with an audited denial) rather than by hiding tools.
   */
  maxRisk: z.enum(["READ", "WRITE", "WRITE_IDEMPOTENT", "DESTRUCTIVE", "DANGEROUS"]).optional(),
  /** Device keys callers may target. Empty = every configured device. */
  devices: z.array(z.string()).default([]),
  /** Device keys callers may never target (wins over `devices`). */
  denyDevices: z.array(z.string()).default([]),
  /** Tool-name globs callers may invoke, e.g. `["list_*", "get_*"]`. Empty = all. */
  tools: z.array(z.string()).default([]),
  /** Tool-name globs callers may never invoke (wins over `tools`). */
  denyTools: z.array(z.string()).default([]),
  /** Free-text note shown in denial messages and the dashboard audit view. */
  label: z.string().optional(),
});
export type AccessConfig = z.infer<typeof AccessConfigSchema>;

export const RotationPlanSchema = z.record(
  z.string().min(1),
  z.strictObject({
    username: z.string().regex(/^[A-Za-z][\w.-]{0,63}$/),
    host: z.string().min(1),
    hostKeySha256: z.string().min(1),
  }),
);

export const VaultSourceSchema = z.strictObject({
  path: z.string().trim().min(1).max(2048),
  group: z.string().trim().min(1).max(256),
  secretRef: z.string().max(2048).regex(SECRET_REF),
});

// Missing settings inherit the deployment environment. Explicit null disables that source.
export const AtlasConfigSchema = z.strictObject({
  library: z.string().trim().min(1).max(2048).nullable().optional(),
  vault: VaultSourceSchema.nullable().optional(),
  rotation: RotationPlanSchema.nullable().optional(),
  rotationDashboardPort: z.number().int().min(1).max(65535).optional(),
  localApprovalKey: z.boolean().optional(),
});

export const MikrotikConfigSchema = z.object({
  /** Administrator-approved service probe destinations; no probes allowed by default. */
  serviceProbes: ServiceProbeConfigSchema.default(() => ServiceProbeConfigSchema.parse({})),
  /** Named devices the server can reach. Empty during first-time plugin setup. */
  devices: z
    .record(z.string(), DeviceConfigSchema)
    .default(() => ({ default: DeviceConfigSchema.parse({}) })),
  /** Device used when a tool call doesn't specify one. */
  defaultDevice: z.string().default("default"),
  mcp: McpServerSettingsSchema.default(() => McpServerSettingsSchema.parse({})),
  /** Optional S3 storage; absent unless configured (feature is opt-in). */
  s3: S3ConfigSchema.optional(),
  /** Real-time observability dashboard (opt-in; off by default). */
  dashboard: DashboardConfigSchema.default(() => DashboardConfigSchema.parse({})),
  /** Alerting: rules + delivery channels. Absent unless configured (opt-in). */
  alerts: AlertsConfigSchema.optional(),
  audit: AuditConfigSchema.optional(),
  approvals: ApprovalsConfigSchema.optional(),
  atlas: AtlasConfigSchema.optional(),
  vouchers: VouchersConfigSchema.optional(),
  gitMirror: GitMirrorConfigSchema.optional(),
  /** NetFlow/IPFIX collection (opt-in; binds a UDP port only when enabled). */
  veyr: veyrSettings.optional(),
  flows: FlowsConfigSchema.default(() => FlowsConfigSchema.parse({})),
  /** Policy-as-code rule files (read-only linting against config snapshots). */
  policy: PolicyConfigSchema.default(() => PolicyConfigSchema.parse({})),
  /** Recurring READ-only audits with run-over-run diffing (opt-in). */
  schedules: SchedulesConfigSchema.default(() => SchedulesConfigSchema.parse({})),
  /** Attack detection; detect-only unless `mode` says otherwise (opt-in). */
  attacks: AttacksConfigSchema.default(() => AttacksConfigSchema.parse({})),
  /**
   * SSH connection pooling — keeps one persistent connection per device and
   * reuses it across tool calls, saving the handshake cost. Enabled by default.
   */
  ssh: SSHConfigSchema.default(() => SSHConfigSchema.parse({})),
  /**
   * Read-only mode: register only `readOnlyHint` tools (inspection, no changes).
   * Recommended whenever the server is exposed publicly (e.g. a ChatGPT Apps
   * connector) before authentication is in place — it withholds every write /
   * destructive tool from the surface entirely.
   */
  readOnly: z.boolean().default(false),
  /**
   * Read-back for writes: after a tool that can change a router, read the
   * router's own change log (`/system history`) and add the new entries to the
   * result. It costs two short reads for each write.
   */
  verifyWrites: z.boolean().default(true),
  /**
   * Caller-scoped access control (opt-in). Unlike `readOnly`, which removes
   * tools from the surface entirely, this keeps the full catalog discoverable
   * and denies out-of-scope CALLS with an auditable reason the model can act on.
   */
  access: AccessConfigSchema.default(() => AccessConfigSchema.parse({})),
  /**
   * Tool-surface curation — expose only the scopes a deployment needs so the
   * client's tool search reliably surfaces every matching tool (see
   * {@link ToolFilterSchema}). Off by default (the full surface registers).
   */
  tools: ToolFilterSchema.default(() => ToolFilterSchema.parse({})),
  /** Persistent knowledge-graph memory (entities, relations, observations). */
  memory: MemoryConfigSchema.default(() => MemoryConfigSchema.parse({})),
  /** LLM tool feedback & telemetry loop (deduplicated issue reports & occurrences). */
  feedback: FeedbackConfigSchema.default(() => FeedbackConfigSchema.parse({})),
  /**
   * Directory for the local backup vault (`/export` `.rsc` files on the MCP host).
   * Editable from the dashboard's Backups page and persisted here. Falls back to
   * `~/.mikrotik-mcp/backups/` (the `MIKROTIK_BACKUP_DIR` env var overrides both).
   */
  backupDir: z.string().optional(),
  /**
   * Suppress background update checks (startup whisper + cache seeding). The
   * `check_server_pulse` tool still works on-demand. Useful for air-gapped or
   * privacy-conscious deployments. Env: `MIKROTIK_DISABLE_UPDATE_CHECK`.
   */
  disableUpdateCheck: z.boolean().default(false),
  /**
   * What the server writes to its log (stderr). The default keeps the log
   * small: errors only. Env: `MIKROTIK_LOG_LEVEL`; flag: `--log-level`.
   */
  logLevel: z.enum(["error", "warn", "info", "debug"]).default("error"),
});
export type MikrotikConfig = z.infer<typeof MikrotikConfigSchema>;

/** Reads a value from a list of candidate env var names (first non-empty wins). */
function env(...names: string[]): string | undefined {
  for (const n of names) {
    const v = process.env[n];
    if (v !== undefined && v !== "") return v;
  }
  return undefined;
}

/**
 * Parse `--flag value` / `--flag=value` style arguments into a flat map.
 * Booleans without a value default to "true".
 */
export function parseFlags(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq !== -1) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        out[key] = next;
        i++;
      } else {
        out[key] = "true";
      }
    }
  }
  return out;
}

/**
 * Config-file blocks that have no env/flag equivalent and are handed to the
 * schema verbatim.
 *
 * These are the feature blocks whose content is a rule/job list rather than a
 * handful of scalars — there is no sensible `--alert-rules` flag for a nested
 * YAML-shaped array, so the file is the only way to set them. Without this
 * passthrough they parse fine and are then thrown away, which reads as "my
 * alerts config does nothing".
 */
const PASSTHROUGH_BLOCKS = [
  "alerts",
  "approvals",
  "atlas",
  "audit",
  "gitMirror",
  "vouchers",
  "flows",
  "veyr",
  "policy",
  "schedules",
  "attacks",
  "serviceProbes",
] as const;

/** Parse a multi-device source (JSON file or inline JSON) into a devices map. */
function parseDevicesSource(
  raw: string,
  fromFile: boolean,
): {
  devices: Record<string, unknown>;
  defaultDevice?: string;
  s3?: Record<string, unknown>;
  dashboard?: Record<string, unknown>;
  tools?: Record<string, unknown>;
  mcp?: Record<string, unknown>;
  ssh?: Record<string, unknown>;
  memory?: Record<string, unknown>;
  feedback?: Record<string, unknown>;
  readOnly?: boolean;
  verifyWrites?: boolean;
  disableUpdateCheck?: boolean;
  logLevel?: string;
  backupDir?: string;
  /** {@link PASSTHROUGH_BLOCKS} present in the file, handed to zod as-is. */
  blocks: Record<string, unknown>;
} {
  let json: unknown;
  try {
    json = JSON.parse(fromFile ? readFileSync(raw, "utf8") : raw);
  } catch (e) {
    throw new Error(
      `Failed to load MikroTik devices from ${fromFile ? `file ${raw}` : "MIKROTIK_DEVICES"}: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
  const obj = json as Record<string, unknown>;
  // Accept either { devices: {...}, defaultDevice } or a bare { name: {...} } map.
  const structured = obj.devices !== undefined;
  const devices = (obj.devices ?? obj) as Record<string, unknown>;
  const defaultDevice = typeof obj.defaultDevice === "string" ? obj.defaultDevice : undefined;
  // Only read `s3` / `dashboard` blocks from the structured form, so a device
  // literally named "s3"/"dashboard" in a bare map isn't mistaken for config.
  const s3 =
    structured && obj.s3 && typeof obj.s3 === "object"
      ? (obj.s3 as Record<string, unknown>)
      : undefined;
  const dashboard =
    structured && obj.dashboard && typeof obj.dashboard === "object"
      ? (obj.dashboard as Record<string, unknown>)
      : undefined;
  const tools =
    structured && obj.tools && typeof obj.tools === "object"
      ? (obj.tools as Record<string, unknown>)
      : undefined;
  const mcp =
    structured && obj.mcp && typeof obj.mcp === "object"
      ? (obj.mcp as Record<string, unknown>)
      : undefined;
  const ssh =
    structured && obj.ssh && typeof obj.ssh === "object"
      ? (obj.ssh as Record<string, unknown>)
      : undefined;
  const memory =
    structured && obj.memory && typeof obj.memory === "object"
      ? (obj.memory as Record<string, unknown>)
      : undefined;
  const feedback =
    structured && obj.feedback && typeof obj.feedback === "object"
      ? (obj.feedback as Record<string, unknown>)
      : undefined;
  // Top-level scalar toggles (also structured-form only, for the same reason).
  const readOnly = structured && typeof obj.readOnly === "boolean" ? obj.readOnly : undefined;
  const verifyWrites =
    structured && typeof obj.verifyWrites === "boolean" ? obj.verifyWrites : undefined;
  const disableUpdateCheck =
    structured && typeof obj.disableUpdateCheck === "boolean" ? obj.disableUpdateCheck : undefined;
  const logLevel = structured && typeof obj.logLevel === "string" ? obj.logLevel : undefined;
  const backupDir = structured && typeof obj.backupDir === "string" ? obj.backupDir : undefined;
  const blocks: Record<string, unknown> = {};
  if (structured) {
    for (const key of PASSTHROUGH_BLOCKS) {
      if (obj[key] && typeof obj[key] === "object") blocks[key] = obj[key];
    }
  }
  return {
    blocks,
    devices,
    defaultDevice,
    s3,
    dashboard,
    tools,
    mcp,
    ssh,
    memory,
    feedback,
    readOnly,
    verifyWrites,
    disableUpdateCheck,
    logLevel,
    backupDir,
  };
}

/**
 * Build the effective configuration from the environment and CLI flags.
 * `argv` defaults to the process arguments (after `bun run <file>`).
 */
/** Where the active config was loaded from (set by {@link loadConfig}). */
export interface ConfigSource {
  /** Absolute path of the config file (the real source, or the default target). */
  path: string;
  /** True when config actually came from this file; false when env/flag-assembled. */
  fromFile: boolean;
}

let configSource: ConfigSource = { path: DEFAULT_CONFIG_FILE, fromFile: false };

/** The resolved config source — which file the dashboard should read/write. */
export function getConfigSource(): ConfigSource {
  return configSource;
}

export function loadConfig(argv: string[] = process.argv.slice(2)): MikrotikConfig {
  const flags = parseFlags(argv);
  const pick = (flag: string, ...envNames: string[]) => flags[flag] ?? env(...envNames);

  // Precedence for a settings block: schema default → config-file block →
  // explicit env/flag. An explicit CLI flag or env var overrides the matching
  // config-file value; a value left undefined (flag/env not set) NEVER clobbers a
  // file value. This is the conventional "flags win over config file" behaviour —
  // e.g. `--dashboard-port 9091` overrides a `dashboard.port` saved in the file.
  const overlay = (
    file: Record<string, unknown> | undefined,
    over: Record<string, unknown>,
  ): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...file };
    for (const [k, v] of Object.entries(over)) if (v !== undefined) out[k] = v;
    return out;
  };

  // Optional inline SSH jump host for the single-device path. Built only when a
  // jump host is named; the schema fills the rest (port 22, user admin).
  const jumpHostName = pick("jump-host", "MIKROTIK_JUMP_HOST");
  const jumpHost = jumpHostName
    ? overlay(undefined, {
        host: jumpHostName,
        port: pick("jump-port", "MIKROTIK_JUMP_PORT"),
        username: pick("jump-username", "MIKROTIK_JUMP_USERNAME"),
        password: pick("jump-password", "MIKROTIK_JUMP_PASSWORD"),
        keyFilename: pick("jump-key-filename", "MIKROTIK_JUMP_KEY_FILENAME"),
        keyPassphrase: pick("jump-key-passphrase", "MIKROTIK_JUMP_KEY_PASSPHRASE"),
      })
    : undefined;

  // A bare `--api` parses to "true"; anything explicitly falsy turns it off.
  // Returns undefined when unset so the schema/config-file value survives.
  const flagBool = (v: string | undefined): boolean | undefined =>
    v === undefined ? undefined : !/^(0|false|no|off)$/i.test(v);

  // 1) Single-device fields (legacy MIKROTIK_* / flags) → the "default" device.
  const single = overlay(undefined, {
    host: pick("host", "MIKROTIK_HOST"),
    username: pick("username", "MIKROTIK_USERNAME"),
    password: pick("password", "MIKROTIK_PASSWORD"),
    port: pick("port", "MIKROTIK_PORT"),
    keyFilename: pick("key-filename", "MIKROTIK_KEY_FILENAME"),
    privateKey: pick("private-key", "MIKROTIK_PRIVATE_KEY"),
    keyPassphrase: pick("key-passphrase", "MIKROTIK_KEY_PASSPHRASE"),
    timeoutMs: pick("timeout-ms", "MIKROTIK_TIMEOUT_MS"),
    // SSH jump host (bastion / ProxyJump): reach the device through this hop.
    jumpHost,
    // MAC-Telnet (Layer-2, no IP): when `mac` is set the device is reached over
    // UDP 20561 instead of SSH. See DeviceConfigSchema.mac.
    mac: pick("mac", "MIKROTIK_MAC"),
    sourceMac: pick("source-mac", "MIKROTIK_SOURCE_MAC"),
    macHost: pick("mac-host", "MIKROTIK_MAC_HOST"),
    macPort: pick("mac-port", "MIKROTIK_MAC_PORT"),
    // RouterOS REST API (7.9+). Tri-state: absent leaves the field unset so a
    // config-file value survives; an explicit flag/env wins. `z.boolean()` does
    // not coerce strings, so these are parsed here rather than by the schema.
    api: flagBool(pick("api", "MIKROTIK_API")),
    apiPort: pick("api-port", "MIKROTIK_API_PORT"),
    apiInsecureTls: flagBool(pick("api-insecure-tls", "MIKROTIK_API_INSECURE_TLS")),
  });
  const hasSingle = Object.keys(single).length > 0;

  const devices: Record<string, unknown> = {};
  let defaultDevice: string | undefined;
  if (hasSingle) {
    devices.default = single;
    defaultDevice = "default";
  }

  // 2) Multi-device source (file wins over the inline env var).
  const plugin = argv.includes("--plugin");
  const devicesInline = flags.devices ?? env("MIKROTIK_DEVICES");
  const defaultPath = plugin
    ? join(homedir(), ".mikrotik-mcp", "plugin.json")
    : DEFAULT_CONFIG_FILE;
  const configFile =
    pick("config", "MIKROTIK_CONFIG_FILE") ??
    (plugin && existsSync(defaultPath) ? defaultPath : undefined);
  // Remember where this config came from so the dashboard's Config Studio knows
  // which file to write back to (and whether one even existed).
  configSource = configFile
    ? { path: resolve(configFile), fromFile: true }
    : { path: defaultPath, fromFile: false };
  let fileS3: Record<string, unknown> | undefined = {};
  let fileDashboard: Record<string, unknown> | undefined = {};
  let fileTools: Record<string, unknown> | undefined;
  let fileMcp: Record<string, unknown> | undefined;
  let fileSsh: Record<string, unknown> | undefined;
  let fileMemory: Record<string, unknown> | undefined;
  let fileFeedback: Record<string, unknown> | undefined;
  let fileReadOnly: boolean | undefined;
  let fileVerifyWrites: boolean | undefined;
  let fileDisableUpdateCheck: boolean | undefined;
  let fileLogLevel: string | undefined;
  let fileBackupDir: string | undefined;
  let fileBlocks: Record<string, unknown> = {};
  if (configFile || devicesInline) {
    const src = configFile
      ? parseDevicesSource(configFile, true)
      : parseDevicesSource(devicesInline!, false);
    for (const [name, dc] of Object.entries(src.devices)) devices[name] = dc;
    if (src.defaultDevice) defaultDevice = src.defaultDevice;
    else if (!defaultDevice) defaultDevice = Object.keys(src.devices)[0];
    fileS3 = src.s3;
    fileDashboard = src.dashboard;
    fileTools = src.tools;
    fileMcp = src.mcp;
    fileSsh = src.ssh;
    fileMemory = src.memory;
    fileFeedback = src.feedback;
    fileReadOnly = src.readOnly;
    fileVerifyWrites = src.verifyWrites;
    fileDisableUpdateCheck = src.disableUpdateCheck;
    fileLogLevel = src.logLevel;
    fileBackupDir = src.backupDir;
    fileBlocks = src.blocks;
  }

  // 3) Optional S3 storage. Credentials follow Bun's native S3 lookup order
  // (S3_* then AWS_*); the config-file `s3` block is the baseline, and an explicit
  // env/flag overrides it.
  const s3 = overlay(fileS3, {
    accessKeyId: pick("s3-access-key-id", "S3_ACCESS_KEY_ID", "AWS_ACCESS_KEY_ID"),
    secretAccessKey: pick("s3-secret-access-key", "S3_SECRET_ACCESS_KEY", "AWS_SECRET_ACCESS_KEY"),
    sessionToken: pick("s3-session-token", "S3_SESSION_TOKEN", "AWS_SESSION_TOKEN"),
    region: pick("s3-region", "S3_REGION", "AWS_REGION"),
    endpoint: pick("s3-endpoint", "S3_ENDPOINT", "AWS_ENDPOINT"),
    bucket: pick("s3-bucket", "S3_BUCKET", "AWS_BUCKET"),
    prefix: pick("s3-prefix", "MIKROTIK_S3_PREFIX"),
    presignExpiresIn: pick("s3-presign-expires-in", "MIKROTIK_S3_PRESIGN_EXPIRES_IN"),
  });

  // App-view metadata toggle: env/flag is a tri-state — absent leaves the schema
  // default (true), an explicit falsy value disables it. The config-file
  // `mcp.appViews` (merged below) overrides this.
  const appViewsRaw = pick("app-views", "MIKROTIK_MCP__APP_VIEWS");
  const semanticRaw = pick("semantic-search", "MIKROTIK_MCP__SEMANTIC_SEARCH");
  const appViewsEnv =
    appViewsRaw === undefined ? undefined : !/^(0|false|no|off)$/i.test(appViewsRaw);

  const mcp = overlay(fileMcp, {
    transport: plugin ? "stdio" : pick("transport", "MIKROTIK_MCP__TRANSPORT", "MCP_TRANSPORT"),
    host: pick("mcp-host", "MIKROTIK_MCP__HOST"),
    port: pick("mcp-port", "MIKROTIK_MCP__PORT"),
    allowedHosts: pick("mcp-allowed-hosts", "MIKROTIK_MCP__ALLOWED_HOSTS"),
    allowedOrigins: pick("mcp-allowed-origins", "MIKROTIK_MCP__ALLOWED_ORIGINS"),
    corsOrigins: pick("mcp-cors-origins", "MIKROTIK_MCP__CORS_ORIGINS"),
    sessionIdleTimeout: pick("mcp-session-idle-timeout", "MIKROTIK_MCP__SESSION_IDLE_TIMEOUT"),
    toolPageSize: pick("tool-page-size", "MIKROTIK_MCP__TOOL_PAGE_SIZE"),
    toolSurface: pick("tool-surface", "MIKROTIK_MCP__TOOL_SURFACE"),
    semanticSearch:
      semanticRaw === undefined ? undefined : !/^(0|false|no|off)$/i.test(semanticRaw),
    coreTools: pick("core-tools", "MIKROTIK_MCP__CORE_TOOLS"),
    // `--app-views=false` / MIKROTIK_MCP__APP_VIEWS=false disables App-view metadata.
    appViews: appViewsEnv,
    capabilityGating: pick("capability-gating", "MIKROTIK_MCP__CAPABILITY_GATING"),
  });

  // Read-only mode (boolean flag/env). A bare `--read-only` parses to "true".
  const isTruthy = (v?: string): boolean => /^(1|true|yes|on)$/i.test(v ?? "");
  // Tri-state: an explicit flag/env wins; otherwise fall back to the config-file
  // value; otherwise leave undefined so zod applies the schema default. This lets a
  // `readOnly`/`disableUpdateCheck` saved by the dashboard config editor round-trip.
  const boolFileFlag = (
    flagVal: string | undefined,
    fileVal: boolean | undefined,
  ): boolean | undefined => (flagVal !== undefined ? isTruthy(flagVal) : fileVal);
  const readOnly = boolFileFlag(pick("read-only", "MIKROTIK_READ_ONLY"), fileReadOnly);
  const verifyWrites = boolFileFlag(
    pick("verify-writes", "MIKROTIK_VERIFY_WRITES"),
    fileVerifyWrites,
  );
  const disableUpdateCheck = boolFileFlag(
    pick("disable-update-check", "MIKROTIK_DISABLE_UPDATE_CHECK"),
    fileDisableUpdateCheck,
  );
  // Backup vault directory: `--backup-dir`/`MIKROTIK_BACKUP_DIR` wins over the
  // config-file value; both fall back to `DEFAULT_BACKUP_DIR` at read time (vault.ts).
  // Log level: flag/env wins over the config file; zod applies `error` when unset.
  const logLevel = (pick("log-level", "MIKROTIK_LOG_LEVEL") ?? fileLogLevel)?.toLowerCase();
  const backupDir = pick("backup-dir", "MIKROTIK_BACKUP_DIR") ?? fileBackupDir;

  // Tool-surface curation. Env/flags carry comma-separated lists; the config-file
  // `tools` block (arrays) overrides them. A list left undefined stays undefined
  // so an empty file array isn't clobbered by an absent env var.
  const csv = (v?: string): string[] | undefined =>
    v === undefined
      ? undefined
      : v
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
  const tools = overlay(fileTools, {
    enabledModules: csv(pick("tools-enabled-modules", "MIKROTIK_TOOLS__ENABLED_MODULES")),
    disabledModules: csv(pick("tools-disabled-modules", "MIKROTIK_TOOLS__DISABLED_MODULES")),
    enabledGroups: csv(pick("tools-enabled-groups", "MIKROTIK_TOOLS__ENABLED_GROUPS")),
    disabledGroups: csv(pick("tools-disabled-groups", "MIKROTIK_TOOLS__DISABLED_GROUPS")),
  });

  // Coerce a string flag/env to a boolean only when present; undefined lets zod
  // apply its schema default (so e.g. captureBody stays true unless overridden).
  const boolOpt = (v?: string): boolean | undefined => (v === undefined ? undefined : isTruthy(v));

  // 4) Optional observability dashboard. A bare `--dashboard` enables it. The
  // config-file `dashboard` block is the baseline; explicit env/flags (e.g.
  // `--dashboard-port`) override it.
  const workerFlag = pick("dashboard-max-workers", "MIKROTIK_DASHBOARD__MAX_WORKERS");
  const dashboard = overlay(fileDashboard, {
    enabled:
      plugin || boolOpt(pick("dashboard", "MIKROTIK_DASHBOARD__ENABLED", "MIKROTIK_DASHBOARD")),
    host: plugin ? "127.0.0.1" : pick("dashboard-host", "MIKROTIK_DASHBOARD__HOST"),
    port: pick("dashboard-port", "MIKROTIK_DASHBOARD__PORT"),
    dbPath: pick("dashboard-db", "MIKROTIK_DASHBOARD__DB_PATH"),
    maxWorkers: workerFlag === undefined ? undefined : Number(workerFlag),
    maxEvents: pick("dashboard-max-events", "MIKROTIK_DASHBOARD__MAX_EVENTS"),
    captureBody: boolOpt(pick("dashboard-capture-body", "MIKROTIK_DASHBOARD__CAPTURE_BODY")),
    redactInput: boolOpt(pick("dashboard-redact-input", "MIKROTIK_DASHBOARD__REDACT_INPUT")),
    maxBodyBytes: pick("dashboard-max-body-bytes", "MIKROTIK_DASHBOARD__MAX_BODY_BYTES"),
    token: pick("dashboard-token", "MIKROTIK_DASHBOARD__TOKEN"),
    feedLimit: pick("dashboard-feed-limit", "MIKROTIK_DASHBOARD__FEED_LIMIT"),
    terminal: boolOpt(pick("dashboard-terminal", "MIKROTIK_DASHBOARD__TERMINAL")),
    files: boolOpt(pick("dashboard-files", "MIKROTIK_DASHBOARD__FILES")),
  });

  // 5) SSH connection pooling. Config-file block is the baseline; env/flags override.
  const ssh = overlay(fileSsh, {
    keepAlive: boolOpt(pick("ssh-keep-alive", "MIKROTIK_SSH__KEEP_ALIVE")),
    keepAliveInterval: pick("ssh-keepalive-interval", "MIKROTIK_SSH__KEEPALIVE_INTERVAL"),
    idleTimeout: pick("ssh-idle-timeout", "MIKROTIK_SSH__IDLE_TIMEOUT"),
  });

  // 6) Persistent knowledge-graph memory. Config-file block is the baseline; env/flags override.
  const memory = overlay(fileMemory, {
    enabled: boolOpt(pick("memory-enabled", "MIKROTIK_MEMORY__ENABLED")),
    dbPath: pick("memory-db", "MIKROTIK_MEMORY__DB_PATH"),
  });
  // Keep the first device setup usable before optional embedding models are installed.
  if (plugin && memory.engine === undefined) memory.engine = { mode: "lexical" };

  // 6b) LLM tool feedback. Config-file block is the baseline; env/flags override.
  const feedback = overlay(fileFeedback, {
    enabled: boolOpt(pick("feedback-enabled", "MIKROTIK_FEEDBACK__ENABLED")),
    dbPath: pick("feedback-db", "MIKROTIK_FEEDBACK__DB_PATH"),
  });

  // 7) Policy-as-code rule files. `MIKROTIK_POLICY_PATHS` / `--policy-paths`
  // carries a comma-separated list; left unset, the schema default applies.
  const policyPaths = csv(pick("policy-paths", "MIKROTIK_POLICY_PATHS"));
  const policy = overlay(fileBlocks.policy as Record<string, unknown> | undefined, {
    ...(policyPaths ? { paths: policyPaths } : {}),
    includeStarterPack: boolOpt(pick("policy-starter-pack", "MIKROTIK_POLICY__STARTER_PACK")),
  });

  // 8) Scheduled audits. The job list only comes from the config file (or the
  // tools at runtime); env/flags carry the operational limits.
  // 9) Attack detection. The job of the env/flags is the operational limits;
  // `neverBlock` and `autoRespondTo` are lists and come from the config file.
  const attacks = overlay(fileBlocks.attacks as Record<string, unknown> | undefined, {
    enabled: boolOpt(pick("attacks", "MIKROTIK_ATTACKS__ENABLED")),
    mode: pick("attacks-mode", "MIKROTIK_ATTACKS__MODE"),
    pollSeconds: pick("attacks-poll-seconds", "MIKROTIK_ATTACKS__POLL_SECONDS"),
    windowMinutes: pick("attacks-window-minutes", "MIKROTIK_ATTACKS__WINDOW_MINUTES"),
    concurrency: pick("attacks-concurrency", "MIKROTIK_ATTACKS__CONCURRENCY"),
    minConfidence: pick("attacks-min-confidence", "MIKROTIK_ATTACKS__MIN_CONFIDENCE"),
    blockTimeout: pick("attacks-block-timeout", "MIKROTIK_ATTACKS__BLOCK_TIMEOUT"),
    maxBlocksPerHour: pick("attacks-max-blocks-per-hour", "MIKROTIK_ATTACKS__MAX_BLOCKS_PER_HOUR"),
  });

  const schedules = overlay(fileBlocks.schedules as Record<string, unknown> | undefined, {
    enabled: boolOpt(pick("schedules", "MIKROTIK_SCHEDULES__ENABLED")),
    concurrency: pick("schedules-concurrency", "MIKROTIK_SCHEDULES__CONCURRENCY"),
    timeoutMs: pick("schedules-timeout-ms", "MIKROTIK_SCHEDULES__TIMEOUT_MS"),
    tickSeconds: pick("schedules-tick-seconds", "MIKROTIK_SCHEDULES__TICK_SECONDS"),
    retainDays: pick("schedules-retain-days", "MIKROTIK_SCHEDULES__RETAIN_DAYS"),
  });

  // S3 is opt-in: only attach the block when something meaningful is set, so an
  // unconfigured deployment leaves `config.s3` undefined and the tools inert.
  const hasS3 = !!(s3.accessKeyId || s3.bucket || s3.endpoint);

  const raw = {
    // File-only blocks first, so anything assembled from env/flags below wins.
    ...fileBlocks,
    devices:
      plugin ||
      Object.keys(devices).length ||
      env("MIKROTIK_KEEPASS_FILE") ||
      (
        fileBlocks.atlas as
          | {
              vault?: unknown;
            }
          | undefined
      )?.vault
        ? devices
        : { default: {} },
    defaultDevice: defaultDevice ?? "default",
    mcp,
    dashboard,
    readOnly,
    verifyWrites,
    disableUpdateCheck,
    logLevel,
    backupDir,
    tools,
    ssh,
    memory,
    feedback,
    policy,
    schedules,
    attacks,
    ...(hasS3 ? { s3 } : {}),
  };

  // Omit unset flags at their own level. Serializing the whole config here would
  // mix device and jump-host credentials into the same string as public settings.
  const parsed = MikrotikConfigSchema.parse(overlay(undefined, raw));

  // Guarantee the default device actually exists.
  if (!parsed.devices[parsed.defaultDevice]) {
    parsed.defaultDevice = Object.keys(parsed.devices)[0] ?? "default";
  }
  return parsed;
}
