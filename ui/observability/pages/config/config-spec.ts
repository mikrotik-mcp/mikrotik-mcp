/**
 * Declarative spec that drives the interactive Config form. Each SECTION becomes
 * a card; its `fields` render as labelled controls in the section's edit sheet.
 * Hand-authored (not derived from the JSON schema) so labels, help text, grouping
 * and "advanced" collapsing read well for non-technical users — cross-checked
 * against `schemas/config.schema.json` (the Field Guide still documents the raw
 * schema). Mirrors `raycast/src/config-spec.ts`; keep the two in sync
 * (`tests/observability/config-spec.spec.ts` fails if they drift).
 */

export interface CfgField {
  /** Key on the section object. Dotted (`channels.slack.url`) for nested blocks. */
  key: string;
  label: string;
  /** `list` edits a `string[]` as a comma-separated text field. */
  type: "text" | "number" | "password" | "bool" | "select" | "list";
  options?: string[];
  placeholder?: string;
  help?: string;
  /** For a switch: its state when the config has no value (the server default). */
  defaultOn?: boolean;
  /** Hidden under an "Advanced" disclosure by default. */
  advanced?: boolean;
  /** Secret: prefilled with the «redacted» sentinel; blank = keep existing. */
  secret?: boolean;
}

export interface CfgSection {
  id: string;
  title: string;
  icon: string;
  kind: "object" | "deviceMap" | "modules";
  /** Top-level config key holding this section's object; omit for root-level fields. */
  path?: string;
  /** Active/deactivate control for the whole section. */
  enable?: {
    /** Boolean field toggled on the section object (e.g. `enabled`, `keepAlive`). */
    key?: string;
    /** True when the section is active by mere presence of the block (e.g. `s3`). */
    presence?: boolean;
    label?: string;
  };
  fields: CfgField[];
  /** One-line description shown under the card title. */
  blurb?: string;
}

export const DEVICE_FIELDS: CfgField[] = [
  {
    key: "host",
    label: "Host / IP",
    type: "text",
    placeholder: "192.168.88.1",
    help: "SSH host. Ignored when a MAC address is set (MAC-Telnet).",
  },
  { key: "port", label: "SSH port", type: "number", placeholder: "22" },
  { key: "username", label: "Username", type: "text", placeholder: "admin" },
  { key: "password", label: "Password", type: "password", secret: true },
  { key: "timeoutMs", label: "Timeout (ms)", type: "number", placeholder: "10000" },
  {
    key: "description",
    label: "Description",
    type: "text",
    placeholder: "Core router",
    help: "Free-text label.",
  },
  {
    key: "tags",
    label: "Tags",
    type: "list",
    placeholder: "branch, eu",
    help: "Labels for selecting groups of devices in staged fleet rollouts.",
  },
  {
    key: "keyFilename",
    label: "SSH key file",
    type: "text",
    advanced: true,
    help: "Path to a private-key file.",
  },
  { key: "privateKey", label: "Private key (PEM)", type: "password", secret: true, advanced: true },
  { key: "keyPassphrase", label: "Key passphrase", type: "password", secret: true, advanced: true },
  {
    key: "passwordFrom",
    label: "Password from",
    type: "text",
    advanced: true,
    placeholder: "env:NAME, file:/path or keyring:service/account",
    help: "Read the password from an environment variable, a file or the keyring of the operating system each time a connection opens. Wins over Password.",
  },
  {
    key: "keyPassphraseFrom",
    label: "Key passphrase from",
    type: "text",
    advanced: true,
    placeholder: "env:NAME, file:/path or keyring:service/account",
  },
  {
    key: "sshAgent",
    label: "SSH agent",
    type: "bool",
    advanced: true,
    help: "Sign in with the SSH agent of the host (SSH_AUTH_SOCK). The private key stays in the agent or on a hardware key.",
  },
  {
    key: "hostKeySha256",
    label: "Host key fingerprint",
    type: "text",
    advanced: true,
    placeholder: "SHA256:…",
    help: "Pin the router's SSH host key. A router that shows another key is refused.",
  },
  {
    key: "jumpVia",
    label: "Jump via device",
    type: "text",
    advanced: true,
    help: "Name of another device to use as an SSH bastion.",
  },
  {
    key: "jumpHost.host",
    label: "Jump host (bastion)",
    type: "text",
    advanced: true,
    help: "Inline bastion for hosts that are not themselves configured devices. Prefer “Jump via device” when it is one.",
  },
  {
    key: "jumpHost.port",
    label: "Jump host port",
    type: "number",
    advanced: true,
    placeholder: "22",
  },
  {
    key: "jumpHost.username",
    label: "Jump host user",
    type: "text",
    advanced: true,
    placeholder: "admin",
  },
  {
    key: "jumpHost.password",
    label: "Jump host password",
    type: "password",
    secret: true,
    advanced: true,
  },
  { key: "jumpHost.keyFilename", label: "Jump host key file", type: "text", advanced: true },
  {
    key: "mac",
    label: "MAC address",
    type: "text",
    advanced: true,
    help: "Set to reach the device over Layer-2 MAC-Telnet (no IP).",
  },
  { key: "sourceMac", label: "Source MAC", type: "text", advanced: true },
  { key: "macHost", label: "MAC-Telnet host iface", type: "text", advanced: true },
  {
    key: "macPort",
    label: "MAC-Telnet port",
    type: "number",
    advanced: true,
    placeholder: "20561",
  },
  {
    key: "api",
    label: "Use REST API",
    type: "bool",
    advanced: true,
    help: "RouterOS 7.9+. Runs mappable commands over HTTPS for structured JSON, falling back to SSH for /export, Safe Mode and interactive tools. Needs the www-ssl service enabled.",
  },
  {
    key: "apiPort",
    label: "REST port",
    type: "number",
    advanced: true,
    placeholder: "443",
  },
  {
    key: "apiInsecureTls",
    label: "Accept self-signed TLS",
    type: "bool",
    advanced: true,
    help: "RouterOS ships a self-signed certificate, so most devices need this — it disables certificate verification, so enable it deliberately.",
  },
];

export const CONFIG_SECTIONS: CfgSection[] = [
  {
    id: "devices",
    title: "Devices",
    icon: "🖧",
    kind: "deviceMap",
    blurb: "MikroTik routers this server manages. Toggle a device off to hide it from the tools.",
    fields: DEVICE_FIELDS,
  },
  {
    id: "mcp",
    title: "MCP Server",
    icon: "⚙️",
    kind: "object",
    path: "mcp",
    blurb: "How the MCP server is exposed to the AI client.",
    fields: [
      {
        key: "transport",
        label: "Transport",
        type: "select",
        options: ["stdio", "sse", "streamable-http"],
      },
      { key: "host", label: "Bind host", type: "text", placeholder: "0.0.0.0" },
      { key: "port", label: "Bind port", type: "number", placeholder: "8000" },
      {
        key: "auth.enabled",
        label: "Require JWT authentication",
        type: "bool",
        help: "For HTTP transports. Configure trusted keys and reconnect clients after a restart.",
      },
      { key: "auth.issuer", label: "Trusted JWT issuer", type: "text" },
      { key: "auth.audience", label: "JWT audience", type: "text" },
      { key: "auth.jwksUri", label: "Trusted JWKS URL", type: "text" },
      { key: "auth.roleClaim", label: "Role claim", type: "text", placeholder: "roles" },
      {
        key: "appViews",
        label: "MCP App Views",
        type: "bool",
        help: "Expose rich App-view metadata to compatible clients.",
      },
      {
        key: "toolSurface",
        label: "Tool list",
        type: "select",
        options: ["auto", "full", "core"],
        help: "auto lists only the core tools when the catalog is large; every other tool runs through invoke_tool. full lists every tool. A host that gets a thousand tools loads only some, and the model then calls the rest missing.",
      },
      {
        key: "semanticSearch",
        label: "Search tools by meaning",
        type: "bool",
        defaultOn: true,
        help: "find_tools also matches the meaning of a request, with a small model that runs on this host. Nothing is sent out.",
      },
      {
        key: "capabilityGating",
        label: "Capability gating",
        type: "select",
        options: ["off", "annotate", "filter"],
        help: "How tools a device cannot run are surfaced: annotate marks them, filter hides them (single-device only). The call-time guard applies either way.",
      },
      {
        key: "toolPageSize",
        label: "Tool page size",
        type: "number",
        advanced: true,
        help: "0 = no paging.",
      },
      {
        key: "allowedHosts",
        label: "Allowed hosts",
        type: "text",
        advanced: true,
        help: "Comma-separated.",
      },
      { key: "allowedOrigins", label: "Allowed origins", type: "text", advanced: true },
      { key: "corsOrigins", label: "CORS origins", type: "text", advanced: true },
    ],
  },
  {
    id: "dashboard",
    title: "Observability Dashboard",
    icon: "📊",
    kind: "object",
    path: "dashboard",
    enable: { key: "enabled", label: "Dashboard" },
    blurb: "This web dashboard — records every tool call and serves the live UI.",
    fields: [
      { key: "host", label: "Bind host", type: "text", placeholder: "0.0.0.0" },
      { key: "port", label: "Bind port", type: "number", placeholder: "9090" },
      {
        key: "token",
        label: "Access token",
        type: "password",
        secret: true,
        help: "Require this bearer token to view the dashboard.",
      },
      {
        key: "maxWorkers",
        label: "Maximum Bun workers",
        type: "number",
        placeholder: "0",
        help: "0 chooses a limit from CPU and RAM. Set 1–64 to share a fixed limit across flow processing, dashboard analytics and local models. Workers start on demand.",
      },
      { key: "captureBody", label: "Capture tool input/output", type: "bool" },
      { key: "redactInput", label: "Redact input bodies", type: "bool" },
      {
        key: "terminal",
        label: "Terminal page",
        type: "bool",
        defaultOn: true,
        help: "Run RouterOS commands from the browser. It needs no token: anyone who can open this dashboard can run any command on your routers. Set an access token, or turn this off, on a network you do not trust.",
      },
      {
        key: "files",
        label: "Files page",
        type: "bool",
        defaultOn: true,
        help: "Browse, upload, download and copy router files. It needs no token: anyone who can open this dashboard can read and change router files, backups included. Set an access token, or turn this off, on a network you do not trust.",
      },
      { key: "dbPath", label: "Database path", type: "text", advanced: true },
      { key: "maxEvents", label: "Max events kept", type: "number", advanced: true },
      { key: "maxBodyBytes", label: "Max body bytes", type: "number", advanced: true },
    ],
  },
  {
    id: "ssh",
    title: "SSH Connection Pool",
    icon: "🔌",
    kind: "object",
    path: "ssh",
    enable: { key: "keepAlive", label: "Keep-alive pooling" },
    blurb: "Reuse SSH connections across tool calls for lower latency.",
    fields: [
      {
        key: "keepAliveInterval",
        label: "Keep-alive interval (ms)",
        type: "number",
        placeholder: "10000",
      },
      { key: "idleTimeout", label: "Idle timeout (ms)", type: "number", placeholder: "30000" },
    ],
  },
  {
    id: "s3",
    title: "S3 Backups",
    icon: "☁️",
    kind: "object",
    path: "s3",
    enable: { presence: true, label: "S3 backups" },
    blurb: "Ship config backups to an S3-compatible bucket.",
    fields: [
      { key: "bucket", label: "Bucket", type: "text" },
      { key: "region", label: "Region", type: "text" },
      { key: "endpoint", label: "Endpoint", type: "text", placeholder: "https://s3.example.com" },
      { key: "accessKeyId", label: "Access key ID", type: "password", secret: true },
      { key: "secretAccessKey", label: "Secret access key", type: "password", secret: true },
      { key: "prefix", label: "Key prefix", type: "text" },
      {
        key: "sessionToken",
        label: "Session token",
        type: "password",
        secret: true,
        advanced: true,
      },
      {
        key: "presignExpiresIn",
        label: "Presign expiry (s)",
        type: "number",
        advanced: true,
        placeholder: "3600",
      },
    ],
  },
  {
    id: "memory",
    title: "Knowledge Memory",
    icon: "🧠",
    kind: "object",
    path: "memory",
    enable: { key: "enabled", label: "Memory" },
    blurb: "Persistent knowledge graph the AI can read and write.",
    fields: [{ key: "dbPath", label: "Database path", type: "text" }],
  },
  {
    id: "feedback",
    title: "Tool Feedback",
    icon: "💬",
    kind: "object",
    path: "feedback",
    enable: { key: "enabled", label: "Feedback" },
    blurb:
      "Deduplicated LLM tool bug reports, missing-capability telemetry and operator workarounds.",
    fields: [{ key: "dbPath", label: "Database path", type: "text" }],
  },
  {
    id: "vouchers",
    title: "Voucher sales",
    icon: "🎟️",
    kind: "object",
    path: "vouchers",
    enable: { presence: true, label: "Voucher sales" },
    blurb:
      "Let a payment or billing system get a hotspot voucher: POST /api/vouchers/issue on the dashboard port, with its own token.",
    fields: [
      {
        key: "issue.token",
        label: "Voucher token",
        type: "password",
        secret: true,
        help: "At least 16 characters. The billing system sends it as a Bearer token. It can only issue vouchers.",
      },
      {
        key: "issue.tokenFrom",
        label: "Voucher token from",
        type: "text",
        placeholder: "env:NAME, file:/path or keyring:service/account",
      },
      { key: "issue.device", label: "Hotspot router", type: "text" },
      { key: "issue.profile", label: "Hotspot user profile", type: "text" },
      { key: "issue.uptimeLimit", label: "Uptime of a voucher", type: "text", placeholder: "1d" },
      { key: "issue.batch", label: "Batch name", type: "text", placeholder: "sold" },
      { key: "issue.maxPerMinute", label: "Most vouchers in one minute", type: "number" },
    ],
  },
  {
    id: "atlas",
    title: "RouterOS Atlas",
    icon: "🗺️",
    kind: "object",
    path: "atlas",
    blurb: "Use Atlas Connections to verify a Rosetta database and manage the local library.",
    fields: [
      {
        key: "library",
        label: "Rosetta SQLite file",
        type: "text",
        placeholder: "/data/ros-help.db",
      },
    ],
  },
  {
    id: "approvals",
    title: "Approvals",
    icon: "✋",
    kind: "object",
    path: "approvals",
    enable: { key: "enabled", label: "Approvals" },
    blurb:
      "Make a person approve changes before they run. A request waits on the Access page; the model runs the change again after it is approved.",
    fields: [
      {
        key: "minRisk",
        label: "Lowest risk that needs approval",
        type: "select",
        options: ["WRITE", "DESTRUCTIVE", "DANGEROUS"],
        help: "WRITE asks for every change. DESTRUCTIVE asks for removals and resets.",
      },
      {
        key: "ttlMinutes",
        label: "Valid for (minutes)",
        type: "number",
        help: "How long a request, and then its approval, stays valid. Default 30.",
      },
      {
        key: "notify",
        label: "Notify channels",
        type: "list",
        help: "Alert channels told about each new request, for example telegram.",
      },
    ],
  },
  {
    id: "gitMirror",
    title: "Git mirror",
    icon: "🌿",
    kind: "object",
    path: "gitMirror",
    enable: { presence: true, label: "Git mirror" },
    blurb:
      "Write every configuration snapshot to a Git working directory, one file for each router, and commit it. The repository holds router configuration: keep it private.",
    fields: [
      {
        key: "dir",
        label: "Directory",
        type: "text",
        help: "Created when missing. 'git init' is run when it is not a repository.",
      },
      { key: "commit", label: "Commit", type: "bool", help: "Off writes the files only." },
      {
        key: "push",
        label: "Push",
        type: "bool",
        help: "Run 'git push' after each commit. The repository needs a remote and credentials.",
      },
      {
        key: "sortSections",
        label: "Sort sections",
        type: "bool",
        help: "A fixed section order stops false diffs. A sorted file is not for import.",
      },
      { key: "author", label: "Commit author", type: "text", placeholder: "Name <email>" },
    ],
  },
  {
    id: "audit",
    title: "Audit export",
    icon: "🧾",
    kind: "object",
    path: "audit",
    enable: { presence: true, label: "Audit export" },
    blurb:
      "Send every finished tool call to a syslog collector or SIEM. Secrets are redacted first. It works with the dashboard off.",
    fields: [
      { key: "syslog.host", label: "Syslog host", type: "text" },
      { key: "syslog.port", label: "Syslog port", type: "number", help: "Default 514." },
      {
        key: "syslog.protocol",
        label: "Protocol",
        type: "select",
        options: ["udp", "tcp"],
        help: "TCP frames each message with its length (RFC 6587).",
      },
      {
        key: "syslog.includeInput",
        label: "Include arguments",
        type: "bool",
        help: "Add the redacted arguments of each call to the message.",
      },
      {
        key: "syslog.writesOnly",
        label: "Only changes",
        type: "bool",
        help: "Skip read-only calls.",
      },
    ],
  },
  {
    id: "alerts",
    title: "Alerts",
    icon: "🔔",
    kind: "object",
    path: "alerts",
    enable: { presence: true, label: "Alerting" },
    blurb: "Where alerts are delivered. Rules themselves are managed in the Alerts view.",
    fields: [
      {
        key: "enabled",
        label: "Deliver alerts",
        type: "bool",
        help: "Off keeps the rules but sends nothing.",
      },
      { key: "channels.slack.url", label: "Slack webhook URL", type: "text" },
      { key: "channels.discord.url", label: "Discord webhook URL", type: "text" },
      { key: "channels.ntfy.url", label: "ntfy topic URL", type: "text" },
      { key: "channels.ntfy.token", label: "ntfy token", type: "password", secret: true },
      {
        key: "channels.telegram.token",
        label: "Telegram bot token",
        type: "password",
        secret: true,
      },
      {
        key: "channels.telegram.chatId",
        label: "Telegram chat ID",
        type: "text",
        help: "The user, group or channel the bot posts in.",
      },
      { key: "channels.email.host", label: "SMTP server", type: "text" },
      {
        key: "channels.email.port",
        label: "SMTP port",
        type: "number",
        help: "465 connects with TLS. Any other port upgrades with STARTTLS. Default 587.",
      },
      { key: "channels.email.username", label: "SMTP user", type: "text" },
      { key: "channels.email.password", label: "SMTP password", type: "password", secret: true },
      { key: "channels.email.from", label: "Email sender", type: "text" },
      {
        key: "channels.email.to",
        label: "Email recipients",
        type: "text",
        help: "One address, or several separated by commas.",
      },
      {
        key: "digest.enabled",
        label: "Daily digest",
        type: "bool",
        help: "One message a day that sums up the alerts of the last 24 hours.",
      },
      { key: "digest.hour", label: "Digest hour (0-23)", type: "number" },
      {
        key: "digest.channels",
        label: "Digest channels",
        type: "list",
        help: "Channel names, for example telegram or email.",
      },
      { key: "channels.webhook.url", label: "Generic webhook URL", type: "text" },
      {
        key: "channels.webhook.method",
        label: "Webhook method",
        type: "text",
        advanced: true,
        placeholder: "POST",
      },
      {
        key: "maxHistory",
        label: "History kept (records)",
        type: "number",
        advanced: true,
        placeholder: "5000",
      },
    ],
  },
  {
    id: "attacks",
    title: "Attack Detection",
    icon: "🛡️",
    kind: "object",
    path: "attacks",
    enable: { key: "enabled", label: "Attack detection" },
    blurb: "Sweep the fleet for attacks. Detect-only until you switch the mode.",
    fields: [
      {
        key: "mode",
        label: "Mode",
        type: "select",
        options: ["detect", "respond"],
        help: "detect records and alerts only; respond also applies timed blocks.",
      },
      {
        key: "minConfidence",
        label: "Min confidence to respond",
        type: "select",
        options: ["medium", "high", "confirmed"],
      },
      { key: "pollSeconds", label: "Sweep interval (s)", type: "number", placeholder: "120" },
      {
        key: "windowMinutes",
        label: "Look-back window (min)",
        type: "number",
        placeholder: "10",
        help: "Must exceed the sweep interval so consecutive windows overlap.",
      },
      {
        key: "blockTimeout",
        label: "Block duration",
        type: "text",
        placeholder: "1h",
        help: "A wrong block must expire on its own.",
      },
      { key: "maxBlocksPerHour", label: "Max blocks / hour", type: "number", placeholder: "6" },
      {
        key: "neverBlock",
        label: "Never block",
        type: "list",
        placeholder: "10.0.0.0/8, 192.168.88.10",
        help: "Addresses and CIDRs that may never be blocked, whatever the evidence.",
      },
      {
        key: "autoRespondTo",
        label: "Auto-respond to",
        type: "list",
        placeholder: "brute-force, credential-spray",
        help: "Detectors permitted to trigger an automatic response.",
      },
      { key: "concurrency", label: "Devices swept at once", type: "number", advanced: true },
      {
        key: "learningDays",
        label: "Baseline learning (days)",
        type: "number",
        advanced: true,
        help: "Days of successful logins before “a new admin source” means anything.",
      },
      {
        key: "readScanList",
        label: "Read on-device scan list",
        type: "bool",
        advanced: true,
      },
      { key: "retainDays", label: "Incident retention (days)", type: "number", advanced: true },
    ],
  },
  {
    id: "schedules",
    title: "Scheduled Audits",
    icon: "⏱️",
    kind: "object",
    path: "schedules",
    enable: { key: "enabled", label: "Scheduled audits" },
    blurb:
      "Recurring read-only audits, diffed run over run. Jobs are managed in the Schedules view.",
    fields: [
      { key: "concurrency", label: "Jobs at once", type: "number", placeholder: "4" },
      {
        key: "timeoutMs",
        label: "Job timeout (ms)",
        type: "number",
        placeholder: "600000",
        help: "Stops one wedged device from holding a job open into the next occurrence.",
      },
      { key: "tickSeconds", label: "Scheduler tick (s)", type: "number", advanced: true },
      {
        key: "jitterMs",
        label: "Start jitter (ms)",
        type: "number",
        advanced: true,
        help: "Spreads jobs that share an occurrence.",
      },
      { key: "retainDays", label: "Run history (days)", type: "number", advanced: true },
    ],
  },
  {
    id: "veyr",
    title: "Veyr",
    icon: "📡",
    kind: "object",
    path: "veyr",
    enable: { key: "enabled", label: "Protocol observations" },
    blurb: "Configure sensor and exporter mappings in the configuration file.",
    fields: [
      { key: "queueSize", label: "Queue entries per device", type: "number" },
      { key: "historySize", label: "History records per sensor", type: "number" },
      { key: "watermarkMs", label: "Allowed lateness (ms)", type: "number" },
      { key: "evidenceTtlMs", label: "Evidence retention (ms)", type: "number" },
      { key: "streamClients", label: "Maximum streams", type: "number" },
    ],
  },
  {
    id: "flows",
    title: "Traffic Flows",
    icon: "🌊",
    kind: "object",
    path: "flows",
    enable: { key: "enabled", label: "Flow collector" },
    blurb: "NetFlow/IPFIX collector. Binds a UDP port only while enabled.",
    fields: [
      {
        key: "port",
        label: "Collector UDP port",
        type: "number",
        placeholder: "2055",
        help: "The port devices export to (RouterOS defaults to 2055).",
      },
      {
        key: "db",
        label: "Database path",
        type: "text",
        help: "`:memory:` for an ephemeral store.",
      },
      { key: "retentionHours", label: "Raw retention (hours)", type: "number", placeholder: "24" },
      {
        key: "rollupDays",
        label: "Rollup retention (days)",
        type: "number",
        advanced: true,
        placeholder: "30",
      },
      {
        key: "maxRows",
        label: "Max raw rows",
        type: "number",
        advanced: true,
        help: "Hard cap; the oldest rows are evicted first (and logged).",
      },
    ],
  },
  {
    id: "policy",
    title: "Policy as Code",
    icon: "📜",
    kind: "object",
    path: "policy",
    blurb: "Where compliance rule files are loaded from.",
    fields: [
      {
        key: "paths",
        label: "Rule file paths",
        type: "list",
        placeholder: "./mikrotik-policies/*.yaml",
        help: "A bare directory loads every .yaml/.yml/.json in it.",
      },
      { key: "includeStarterPack", label: "Include starter pack", type: "bool" },
    ],
  },
  {
    id: "serviceProbes",
    title: "Service Probes",
    icon: "🩺",
    kind: "object",
    path: "serviceProbes",
    blurb:
      "Approve service checks and host/IP ranges in the dashboard Service Probes editor or JSON. Scheduled contract IDs are managed in JSON; no destinations are allowed by default.",
    fields: [
      {
        key: "timeoutMs",
        label: "Probe deadline (ms)",
        type: "number",
        placeholder: "5000",
        help: "100–10000 ms per DNS plus connection check. Targets and enrollment are administrator-owned.",
      },
    ],
  },
  {
    id: "access",
    title: "Access Scope",
    icon: "🔐",
    kind: "object",
    path: "access",
    blurb:
      "Bound what a caller may do: a risk ceiling, device allow/deny lists and tool globs, " +
      "enforced per call with an audited denial. Unlike read-only mode, the full tool catalog " +
      "stays discoverable — out-of-scope calls are refused with a reason the model can act on.",
    fields: [
      { key: "enabled", label: "Enforce access scope", type: "bool" },
      {
        key: "maxRisk",
        label: "Maximum risk",
        type: "select",
        options: ["READ", "WRITE", "WRITE_IDEMPOTENT", "DESTRUCTIVE", "DANGEROUS"],
        help: "Highest tier a caller may invoke. READ is equivalent to read-only mode.",
      },
      {
        key: "devices",
        label: "Allowed devices",
        type: "list",
        placeholder: "lab, branch-1",
        help: "Config keys a caller may target. Empty = every configured device.",
      },
      {
        key: "denyDevices",
        label: "Denied devices",
        type: "list",
        placeholder: "edge-prod",
        help: "Never targetable. Wins over the allow-list.",
      },
      {
        key: "tools",
        label: "Allowed tools",
        type: "list",
        placeholder: "list_*, get_*, diagnose",
        advanced: true,
        help: "Tool-name globs (`*` wildcard). Empty = all tools.",
      },
      {
        key: "denyTools",
        label: "Denied tools",
        type: "list",
        placeholder: "reset_*, restore_*",
        advanced: true,
        help: "Never callable. Wins over the allow-list.",
      },
      {
        key: "label",
        label: "Scope label",
        type: "text",
        placeholder: "unattended-loop",
        advanced: true,
        help: "Shown in denial messages and the Access Scope dashboard view.",
      },
    ],
  },
  {
    id: "modules",
    title: "Tool Modules",
    icon: "🧩",
    kind: "modules",
    blurb: "Curate which tool modules are exposed to the AI client.",
    fields: [],
  },
  {
    id: "general",
    title: "General",
    icon: "🎛️",
    kind: "object",
    // Root-level fields (no `path`).
    blurb: "Server-wide options.",
    fields: [
      {
        key: "readOnly",
        label: "Read-only mode",
        type: "bool",
        help: "Block all write/destructive tools.",
      },
      {
        key: "verifyWrites",
        label: "Confirm changes from the router's log",
        type: "bool",
        defaultOn: true,
        help: "After a tool that can change a router, read the router's own change log and add the new entries to the result. It costs two short reads for each change.",
      },
      { key: "disableUpdateCheck", label: "Disable update check", type: "bool" },
      {
        key: "logLevel",
        label: "Log level",
        type: "select",
        options: ["error", "warn", "info", "debug"],
        help: "What the server writes to its log (stderr). The default, error, keeps the log small. A change applies at once.",
      },
      { key: "backupDir", label: "Backup directory", type: "text", advanced: true },
    ],
  },
];
