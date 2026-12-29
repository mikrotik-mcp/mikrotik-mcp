#!/usr/bin/env bun
import { startIpLocationUpdates } from "./core/ip-location";
import { startBandwidthScheduler, stopBandwidthScheduler } from "./bandwidth/service";
/**
 * Command-line entry point for the MikroTik MCP server.
 *
 *   mikrotik-mcp                 start the server (stdio by default)
 *   mikrotik-mcp serve           same, explicit
 *   mikrotik-mcp auth-check      verify SSH connectivity to every configured device
 *   mikrotik-mcp devices         list the configured devices
 *   mikrotik-mcp tools           list every registered tool (name + risk)
 *   mikrotik-mcp --version       print version
 *   mikrotik-mcp --help          usage
 *
 * Connection details come from MIKROTIK_* env vars or --flags (see config.ts).
 * Multiple named devices come from --config / MIKROTIK_DEVICES.
 */
import { existsSync } from "node:fs";
import { loadInventory, rotateApiPasswords } from "./atlas/credentials";
import { loadConfig, parseFlags } from "./config";
import { closeAll as closeConnectionPool } from "./core/connection-pool";
import { allowToolCalls, beginMemorySetup } from "./embeddings/startup";
import { schedule as resizeWorkers } from "./processing/pool";
import { getFlowCollector } from "./flows/collector";
import { closeMemoryStore } from "./memory/accessor";
import { getConfig, onConfigChanged, setConfig, setPluginDashboardUrl } from "./core/runtime";
import { startRoutingMonitor, stopRoutingMonitor } from "./service-routing/service";
import { startFlightRecorder, stopFlightRecorder } from "./flight-recorder/service";
import { createDeviceClient, describeTransport } from "./core/transport";
import { logger } from "./logger";
import { allToolModules, selectToolModules } from "./tools";
import { atlasTools } from "./tools/atlas";
import { configureLibrarySync } from "./atlas/rosetta-sync";
import { prepareApprovalQueue, setApprovalNotifier } from "./core/approvals";
import { createSyslogSink } from "./observability/audit-syslog";
import { runDashboard } from "./observability/dashboard";
import { setAuditSink } from "./observability/recorder";
import { configureGitMirror } from "./snapshots/git-mirror";
import { runHttp } from "./transport/http";
import { runStdio } from "./transport/stdio";
import { SERVER_NAME, VERSION } from "./version";
import { printBanner } from "./cli-logo";
import { printStartSummary } from "./cli-summary";
import { getDeviceStatus, probeAll } from "./observability/health";
import { AlertEngine, getAlertEngine, setAlertEngine } from "./alerts/engine";
import { startAlertSampler, stopAlertSampler } from "./alerts/sampler";
import { startScheduler, stopScheduler } from "./schedule/session";
import { startAttackDetection, stopAttackDetection } from "./attack/session";
import { parseRules } from "./alerts/model";

const HELP = `${SERVER_NAME} v${VERSION} — MikroTik RouterOS MCP server

USAGE
  mikrotik-mcp [command] [options]

COMMANDS
  serve         Start the MCP server (default)
  dashboard     Open the dashboard of a server that runs somewhere else
                  --server <url>     that server's dashboard URL (http://host:9090)
                  --server-token     its --dashboard-token   (MIKROTIK_DASHBOARD_SERVER_TOKEN)
                  --host / --port    where to serve it here  (default 127.0.0.1:9090)
  auth-check    Connect over SSH to every configured device and probe it
  devices       List the configured devices (name · host · auth)
  memory export --format atif --device <name> [--task <id>] [--since <ISO date>]
                Print one anonymized JSON trajectory per task, one per line
  wan-report <current.json> [previous.json]
                Extract bounded VPN evidence locally and optionally compare reports
  wireguard-relay <input.json> <bundle> <new-directory>
                Convert a trusted single-user proxy bundle to private WireGuard relay files
  tools         Print the full tool catalog (name · risk · title)
  version       Print the version

CONNECTION OPTIONS  (env var in parentheses) — defines the "default" device
  --host           RouterOS host             (MIKROTIK_HOST, default 127.0.0.1)
  --username       SSH username              (MIKROTIK_USERNAME, default admin)
  --port           SSH port                  (MIKROTIK_PORT, default 22)

AUTHENTICATION — use a password OR an SSH key (key takes precedence)
  --password       SSH password              (MIKROTIK_PASSWORD)
  --key-filename   Path to a private key     (MIKROTIK_KEY_FILENAME)
  --private-key    Inline private key (PEM)  (MIKROTIK_PRIVATE_KEY)
  --key-passphrase Passphrase for an encrypted key (MIKROTIK_KEY_PASSPHRASE)

MULTIPLE DEVICES — give each router a name to target per tool call
  --config <path>  JSON file of named devices (MIKROTIK_CONFIG_FILE)
                   { "defaultDevice": "site-a",
                     "devices": { "site-a": { "host": "...", ... },
                                  "site-b": { "host": "...", ... } } }
  MIKROTIK_DEVICES Inline JSON alternative to --config
  --plugin         Start stdio and a local dashboard using ~/.mikrotik-mcp/plugin.json

TRANSPORT OPTIONS
  --transport          stdio | sse | streamable-http   (MIKROTIK_MCP__TRANSPORT)
  --mcp-host           HTTP bind host                   (MIKROTIK_MCP__HOST)
  --mcp-port           HTTP bind port                   (MIKROTIK_MCP__PORT)
  --tool-surface       full | core tool list            (MIKROTIK_MCP__TOOL_SURFACE)
  --core-tools         Extra tools listed in core mode  (MIKROTIK_MCP__CORE_TOOLS)
  --mcp-allowed-hosts  Host heaxder allow-list (DNS-rebinding protection)
  --mcp-session-idle-timeout  Close an HTTP session idle this long, ms (default 24h)
                              (MIKROTIK_MCP__SESSION_IDLE_TIMEOUT)

SSH CONNECTION POOLING  (persistent connections, on by default)
  --ssh-keep-alive          Enable/disable pooling   (MIKROTIK_SSH__KEEP_ALIVE, default true)
  --ssh-keepalive-interval  Keepalive packet interval (ms) (MIKROTIK_SSH__KEEPALIVE_INTERVAL)
  --ssh-idle-timeout        Close idle connections after (ms) (MIKROTIK_SSH__IDLE_TIMEOUT)

OBSERVABILITY DASHBOARD  (optional; real-time feed + analytics of every tool call)
  --dashboard               Enable the dashboard     (MIKROTIK_DASHBOARD__ENABLED)
  --dashboard-host          Bind host (default 0.0.0.0=LAN) (MIKROTIK_DASHBOARD__HOST)
  --dashboard-port          Bind port (default 9090)       (MIKROTIK_DASHBOARD__PORT)
  --dashboard-db            SQLite path (bun:sqlite; ":memory:" for ephemeral)
                                                           (MIKROTIK_DASHBOARD__DB_PATH)
  --dashboard-max-workers   Bun worker cap (0 auto, 1–64) (MIKROTIK_DASHBOARD__MAX_WORKERS)
  --dashboard-max-events    Retention cap (default 100000) (MIKROTIK_DASHBOARD__MAX_EVENTS)
  --dashboard-capture-body  Record redacted in/out bodies  (MIKROTIK_DASHBOARD__CAPTURE_BODY)
  --dashboard-token         Bearer token to protect the dashboard
                                                           (MIKROTIK_DASHBOARD__TOKEN)
  --dashboard-terminal      Serve the Terminal page (default true). It needs no
                            token: set one, or turn this off, on an untrusted
                            network                (MIKROTIK_DASHBOARD__TERMINAL)
  --dashboard-files         Serve the Files page (default true). It needs no token:
                            set one, or turn this off, on an untrusted network
                                                           (MIKROTIK_DASHBOARD__FILES)
  --log-level               error | warn | info | debug (default error)
                                                           (MIKROTIK_LOG_LEVEL)
`;

function warnIfPlaintextPasswordInContainer(anyPassword: boolean): void {
  const inContainer = existsSync("/.dockerenv") || process.env.container === "docker";
  if (inContainer && anyPassword) {
    logger.warn(
      "Security notice: running inside a container with a plaintext password in the environment. " +
        "Environment variables are visible via 'docker inspect'. Prefer Docker secrets / a key file. See SECURITY.md.",
    );
  }
}

function listTools(): void {
  const risk = (a: { readOnlyHint?: boolean; destructiveHint?: boolean }) =>
    a.readOnlyHint ? "READ" : a.destructiveHint ? "DESTRUCTIVE" : "WRITE";
  let total = 0;
  for (const mod of allToolModules) {
    for (const t of mod) {
      total++;
      process.stdout.write(`${risk(t.annotations).padEnd(12)} ${t.name.padEnd(34)} ${t.title}\n`);
    }
  }
  process.stdout.write(`\n${total} tools across ${allToolModules.length} modules\n`);
}

async function listDevicesCli(): Promise<void> {
  const cfg = await loadInventory(loadConfig());
  for (const [name, d] of Object.entries(cfg.devices)) {
    const tag = name === cfg.defaultDevice ? " (default)" : "";
    const auth = d.mac
      ? "mac-telnet"
      : d.keyFilename || d.privateKey
        ? "key"
        : d.vaultEntry
          ? "KeePass"
          : d.password
            ? "password"
            : "none";
    const desc = d.description ? ` — ${d.description}` : "";
    process.stdout.write(
      `${name}${tag}\t${d.username}@${describeTransport(d)} [auth: ${auth}]${desc}\n`,
    );
  }
  process.stdout.write(`\n${Object.keys(cfg.devices).length} device(s)\n`);
}

/** Probe one device; returns true on success. */
async function probeDevice(name: string, d: import("./config").DeviceConfig): Promise<boolean> {
  const authMode = d.mac ? "mac-telnet" : d.keyFilename || d.privateKey ? "SSH key" : "password";
  logger.info(
    `[${name}] Connecting to ${d.username}@${describeTransport(d)} (auth: ${authMode}) …`,
  );
  // The transport (SSH or MAC-Telnet) is selected from the config, not assumed.
  const client = createDeviceClient(d);
  if (!(await client.connect())) {
    logger.error(
      `[${name}] Connection FAILED. ${client.lastError ?? "Check credentials/reachability."}`,
    );
    return false;
  }
  try {
    const identity = (await client.run("/system identity print")).trim();
    process.stdout.write(`\n[${name}] Connection OK.\n${identity}\n`);
    return true;
  } finally {
    client.disconnect();
  }
}

async function authCheck(): Promise<number> {
  // Verify every enabled configured device (a no-op extra device costs one SSH probe).
  const cfg = await loadInventory(loadConfig());
  const entries = Object.entries(cfg.devices).filter(([, d]) => !d.disabled);
  let ok = true;
  for (const [name, d] of entries) {
    ok = (await probeDevice(name, d)) && ok;
  }
  process.stdout.write(`\n${entries.length} device(s) checked.\n`);
  return ok ? 0 : 1;
}

async function main(): Promise<void> {
  process.title = `MikroTik-MCP (${VERSION})`;
  const argv = process.argv.slice(2);
  const command = argv.find((a) => !a.startsWith("--")) ?? "serve";

  if (argv.includes("--help") || argv.includes("-h") || command === "help") {
    process.stdout.write(HELP);
    return;
  }
  if (argv.includes("--version") || argv.includes("-v") || command === "version") {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (argv[0] === "wireguard-relay") {
    if (argv.length !== 4)
      throw new Error("Usage: mikrotik-mcp wireguard-relay <input.json> <bundle> <new-directory>");
    const { exportWireGuardRelay } = await import("./core/wireguard-relay");
    try {
      const engine = exportWireGuardRelay(argv[1], argv[2], argv[3]);
      process.stdout.write(
        `Created private ${engine} client.json and server.json. Verify TLS, access controls and UDP delivery before use.\n`,
      );
    } catch {
      throw new Error(
        "Relay export failed. Check VPN input, single-user single-protocol bundle, file permissions and a new output directory. Discard any partial output.",
      );
    }
    return;
  }
  if (command === "wan-report") {
    if (argv.length < 2 || argv.length > 3 || argv[0] !== command)
      throw new Error("Usage: mikrotik-mcp wan-report <current.json> [previous.json]");
    const { compareEvidence, extractWanEvidence, readVpnJson } = await import("./core/wan-report");
    function readReport(path: string) {
      try {
        return extractWanEvidence(readVpnJson(path));
      } catch {
        throw new Error("Cannot read WAN diagnostic report or probe JSON");
      }
    }
    const evidence = readReport(argv[1]);
    const changes = argv[2] ? compareEvidence(readReport(argv[2]), evidence) : undefined;
    process.stdout.write(`${JSON.stringify({ evidence, changes }, null, 2)}\n`);
    return;
  }
  if (command === "tools") {
    listTools();
    return;
  }
  if (command === "devices") {
    await listDevicesCli();
    return;
  }
  if (command === "memory") {
    const flags = parseFlags(argv);
    if (
      argv[1] !== "export" ||
      flags.format !== "atif" ||
      !flags.device ||
      flags.device === "true" ||
      flags.task === "true"
    )
      throw new Error(
        "Usage: mikrotik-mcp memory export --format atif --device <name> [--task <id>] [--since <ISO date>]",
      );
    const since = flags.since === undefined ? 0 : Date.parse(flags.since);
    if (!Number.isFinite(since)) throw new TypeError("Invalid --since timestamp");
    const cfg = loadConfig(argv);
    if (!cfg.memory.enabled) throw new Error("Memory disabled.");
    setConfig(cfg);
    const { evaluateAccess, getAccessPolicy } = await import("./core/access");
    const access = evaluateAccess(getAccessPolicy(), {
      tool: "memory_export_trajectory",
      device: flags.device,
      risk: "READ",
      now: Date.now(),
    });
    if (!access.allowed) throw new Error(access.reason);
    const { exportRecordedTasks } = await import("./observability/store");
    let found = false;
    for await (const trajectory of exportRecordedTasks(
      cfg.dashboard.dbPath,
      flags.device,
      flags.task,
      since,
    )) {
      process.stdout.write(`${JSON.stringify(trajectory)}\n`);
      found = true;
    }
    if (!found) throw new Error("No matching recorded task operations.");
    return;
  }
  if (command === "dashboard") {
    const flags = parseFlags(argv);
    const server = flags.server ?? process.env.MIKROTIK_DASHBOARD_SERVER;
    if (!server) {
      process.stderr.write(
        "Usage: mikrotik-mcp dashboard --server http://<server-ip>:9090 [--server-token <token>] [--port 9090]\n",
      );
      process.exit(2);
    }
    const { runRemoteDashboard } = await import("./observability/remote");
    try {
      runRemoteDashboard({
        server,
        token: flags["server-token"] ?? process.env.MIKROTIK_DASHBOARD_SERVER_TOKEN,
        host: flags.host ?? "127.0.0.1",
        port: Number(flags.port ?? 9090),
      });
    } catch (e) {
      process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
      process.exit(2);
    }
    return;
  }
  if (command === "auth-check") {
    process.exit(await authCheck());
  }

  // serve
  const plugin = argv.includes("--plugin");
  // When re-exec'd by a hard restart (dashboard "restart process"), wait for the
  // old process to release its ports before this fresh one binds them.
  const restartDelayMs = Number.parseInt(process.env.MIKROTIK_RESTART_DELAY_MS ?? "", 10);
  if (Number.isFinite(restartDelayMs) && restartDelayMs > 0) {
    logger.info(
      `Restart: waiting ${restartDelayMs}ms for the previous process to release its ports…`,
    );
    await new Promise((resolve) => setTimeout(resolve, restartDelayMs));
  }
  const cfg = await loadInventory(loadConfig());
  if (cfg.approvals?.enabled && cfg.approvals.persist) {
    (await prepareApprovalQueue(!!cfg.atlas?.localApprovalKey)).activate();
  }
  onConfigChanged(() => {
    resizeWorkers();
    void configureLibrarySync(selectToolModules(getConfig().tools).includes(atlasTools));
  });
  setConfig(cfg);
  await rotateApiPasswords(cfg);
  const ipUpdates = startIpLocationUpdates();
  startRoutingMonitor();
  startFlightRecorder();
  await printBanner();
  warnIfPlaintextPasswordInContainer(Object.values(cfg.devices).some((d) => !!d.password));
  const deviceNames = Object.keys(cfg.devices);
  logger.info(
    `Starting ${SERVER_NAME} v${VERSION} (transport=${cfg.mcp.transport}, ` +
      `devices=${deviceNames.length === 1 ? deviceNames[0] : deviceNames.join("/")}, ` +
      `ssh-pool=${cfg.ssh.keepAlive ? "on" : "off"})`,
  );

  // Alerting: opt-in via the `alerts` config block. Installed before any tool
  // registers so a rule can fire on the very first call. A malformed rule
  // disables alerting with a clear log line rather than refusing to boot — the
  // server's job is managing routers, and it should still do that.
  if (cfg.alerts?.enabled !== false && cfg.alerts) {
    try {
      const rules = parseRules(cfg.alerts.rules);
      setAlertEngine(
        new AlertEngine({
          rules,
          channels: cfg.alerts.channels,
          historyDb: cfg.dashboard.dbPath,
          maxHistory: cfg.alerts.maxHistory,
        }),
      );
      // Metric rules need a tick; event rules are pushed from the tool path.
      startAlertSampler();
      logger.info(`Alerting enabled: ${rules.length} rule(s)`);
    } catch (e) {
      logger.error(
        `Alerting disabled — invalid rules: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  // Audit export: every finished tool call to a syslog collector. It does not
  // need the dashboard.
  if (cfg.audit?.syslog) {
    setAuditSink(createSyslogSink(cfg.audit.syslog).send);
    logger.info(
      `Audit export: syslog ${cfg.audit.syslog.protocol}://${cfg.audit.syslog.host}:${cfg.audit.syslog.port}`,
    );
  }

  if (cfg.memory?.enabled) beginMemorySetup();
  // Warm the tool catalog independently of the memory embedding queue.
  if (cfg.mcp.semanticSearch)
    // Loaded here, not at the top: the catalog is large and only `serve` needs it.
    void Promise.all([import("./tools/tool-gateway"), import("./core/tool-semantic")])
      .then(async ([gateway, semantic]) =>
        semantic.startSemanticIndex(await gateway.semanticDocs()),
      )
      .catch(() => {});

  // Approvals: tell the chosen alert channels about each change that waits.
  setApprovalNotifier((request) => {
    const notify = getConfig().approvals?.notify ?? [];
    if (notify.length === 0) return;
    getAlertEngine()?.broadcast(notify, {
      ruleId: "approval-request",
      severity: request.risk === "DANGEROUS" ? "critical" : "high",
      kind: "fire",
      title: `Approval needed: ${request.title}`,
      body: `${request.tool}${request.device ? ` on ${request.device}` : ""} (${request.risk}). Open the dashboard, Access page, to approve or reject request ${request.id}.`,
      device: request.device,
      at: request.requestedAt,
    });
  });
  if (cfg.approvals?.enabled) {
    logger.info(`Approvals on: ${cfg.approvals.minRisk} changes and above wait for a person`);
    if (!cfg.dashboard.enabled)
      logger.error(
        "Approvals are on but the dashboard is off: no one can approve a change. Start with --dashboard.",
      );
  }

  // Git mirror: every stored snapshot also goes to a Git working directory.
  configureGitMirror(cfg.gitMirror);
  if (cfg.gitMirror) logger.info(`Git mirror for snapshots: ${cfg.gitMirror.dir}`);

  // Scheduled audits: opt-in via the `schedules` config block. The first tick
  // only arms each job, so starting the server never fires a nightly audit at
  // boot — a restart loop must not become an audit loop against the fleet.
  void startBandwidthScheduler().catch(() =>
    logger.error("Bandwidth scheduler unavailable; check local storage."),
  );
  void startScheduler().catch((e: unknown) => {
    logger.error(`Scheduled audits disabled: ${e instanceof Error ? e.message : String(e)}`);
  });

  // Attack detection: opt-in via the `attacks` config block, and detect-only
  // unless `mode` says otherwise — nothing is changed on a device by default.
  try {
    startAttackDetection();
  } catch (e) {
    logger.error(`Attack detection disabled: ${e instanceof Error ? e.message : String(e)}`);
  }

  // Close pooled SSH connections on shutdown so the device sees a clean
  // disconnect (vs. a TCP RST that RouterOS logs as a broken session).
  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Received ${signal}, shutting down…`);
    const flows = getFlowCollector();
    if (flows.running || flows.stats().queued) await flows.stop();
    await stopBandwidthScheduler();
    closeConnectionPool();
    closeMemoryStore();
    stopAlertSampler();
    stopScheduler();
    stopAttackDetection();
    ipUpdates.stop();
    void configureLibrarySync(false);
    stopRoutingMonitor();
    stopFlightRecorder();
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("exit", closeConnectionPool);

  // Optional real-time observability dashboard — runs alongside whichever MCP
  // transport is active, on its own host/port. It opens local stores and kicks
  // off an immediate SSH health probe of every device, which can take seconds
  // on an unreachable/slow router; never let that delay the protocol handshake.
  const startDashboard = async (): Promise<void> => {
    if (!cfg.dashboard.enabled) return;
    try {
      if (plugin) {
        const { server } = await runDashboard(cfg.dashboard, cfg.mcp.transport, true);
        setPluginDashboardUrl(`http://127.0.0.1:${server.port}`);
        return;
      }
      await runDashboard(cfg.dashboard, cfg.mcp.transport);
      if (!cfg.readOnly) {
        const { codexHooks } = await import("./observability/codex-hooks");
        void codexHooks(
          {
            host: cfg.dashboard.host,
            dbPath: cfg.dashboard.dbPath,
            port: cfg.mcp.port,
            stdio: cfg.mcp.transport === "stdio",
          },
          "auto",
        ).then(({ state }) => {
          if (state === "pending")
            logger.info("Codex session hook installed. Review it in /hooks before use.");
          if (state === "error")
            logger.warn(
              "Cannot configure the Codex session hook. Check Sessions in the dashboard.",
            );
        });
      }
    } catch (e) {
      allowToolCalls();
      logger.error(
        `Failed to start observability dashboard: ${e instanceof Error ? e.message : String(e)}. ` +
          "Continuing without it.",
      );
    }
  };

  // On an interactive terminal: where the server answers, and the state of each
  // router. The dashboard checks the routers itself; without it, check them once.
  const summary = (): Promise<void> =>
    printStartSummary(cfg, getDeviceStatus, cfg.dashboard.enabled ? undefined : probeAll).catch(
      () => {},
    );

  if (cfg.mcp.transport === "stdio") {
    if (plugin) process.stdin.once("end", () => void shutdown("stdin closed"));
    // Connect the stdio transport FIRST so `initialize` is answered immediately
    // (Claude Desktop times out the handshake after ~60s). runStdio() resolves
    // right after `server.connect()` and the process stays alive on the stdin
    // handle, so the dashboard starts afterward without blocking the handshake.
    // The recorder installs a beat later — tool calls never arrive that early.
    await runStdio();
    await startDashboard();
    void summary();
  } else {
    // HTTP serves until exit, so start the dashboard before it.
    await startDashboard();
    void summary();
    await runHttp(cfg.mcp);
  }
}

main().catch((e) => {
  logger.error(`Fatal: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  process.exit(1);
});
