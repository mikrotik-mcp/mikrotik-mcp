import { importCertificate } from "./certificate";
import { validDhcpPool } from "./_dhcp-setup";
import { formatIp, parseCidr } from "../sim/ip";
import { addSelectors } from "./_create-rule";
import { rowOperation } from "./_row-operation";
/**
 * Captive Portal Builder — stand up a guest Wi-Fi hotspot with a sign-in portal
 * from one intent: the IP gateway, address pool, DHCP, the `/ip hotspot` server +
 * profile (with a per-guest bandwidth cap and DNS name), and a walled garden
 * (sites reachable before sign-in). Plus a voucher generator for printable
 * guest codes. Previewable before applying.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { byteQuota, wholeSecondTimer } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { DANGEROUS, DESTRUCTIVE, READ, WRITE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, looksLikeError, quoted } from "../core/routeros";
import { parseRecords } from "../core/routeros-parse";
import { voucherSheetCsv, voucherSheetHtml } from "../core/voucher-sheet";

/** Where printable voucher sheets go: `MIKROTIK_VOUCHER_DIR`, or `~/.mikrotik-mcp/vouchers`. */
export function voucherDir(): string {
  return process.env.MIKROTIK_VOUCHER_DIR || join(homedir(), ".mikrotik-mcp", "vouchers");
}

const BATCH_TAG = "voucher-batch: ";
const LOGIN_TAG = "hs-login-limit";
const LOGIN_LIST = "hs-login-flood";
/** The ports of the hotspot login service on the router. */
const LOGIN_PORTS = "64872-64875";

/**
 * The rules that rate-limit the hotspot login for each client address.
 * `pre-hs-input` is the chain RouterOS jumps to before its own hotspot rules.
 */
export function loginLimitRules(perMinute: number, burst: number, blockMinutes: number): string[] {
  const rule = (chain: string): Cmd => new Cmd("/ip firewall filter add").set("chain", chain);
  return [
    rule("pre-hs-input")
      .set("protocol", "tcp")
      .set("dst-port", LOGIN_PORTS)
      .set("src-address-list", LOGIN_LIST)
      .set("action", "drop")
      .set("comment", `${LOGIN_TAG}: blocked clients`)
      .build(),
    rule("pre-hs-input")
      .set("protocol", "tcp")
      .set("dst-port", LOGIN_PORTS)
      .set("connection-state", "new")
      .set("action", "jump")
      .set("jump-target", LOGIN_TAG)
      .set("comment", `${LOGIN_TAG}: count new connections`)
      .build(),
    rule(LOGIN_TAG)
      .set("dst-limit", `${perMinute}/1m,${burst},src-address/1m`)
      .set("action", "return")
      .set("comment", `${LOGIN_TAG}: under the limit`)
      .build(),
    rule(LOGIN_TAG)
      .set("action", "add-src-to-address-list")
      .set("address-list", LOGIN_LIST)
      .set("address-list-timeout", `${blockMinutes}m`)
      .set("comment", `${LOGIN_TAG}: over the limit`)
      .build(),
    rule(LOGIN_TAG).set("action", "drop").set("comment", `${LOGIN_TAG}: drop`).build(),
  ];
}
const userName = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^\p{Cc}]+$/u);
const userPassword = z.string().min(1).max(255).describe("User password, never returned");
export const hotspotOtpSecret = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .regex(/^[A-Z2-7]+={0,6}$/i)
  .toUpperCase()
  .refine((value) => {
    const length = value.indexOf("=");
    return (
      [0, 2, 4, 5, 7].includes((length < 0 ? value.length : length) % 8) &&
      (length < 0 || value.length % 8 === 0)
    );
  }, "Invalid Base32 length or padding")
  // RouterOS accepts only complete eight-character blocks.
  .overwrite((value) => value.padEnd(Math.ceil(value.length / 8) * 8, "="))
  .describe(
    "Base32 key for time-based one-time passwords. Missing padding is added. Never returned.",
  );
const voucherCode = /^[A-Za-z0-9_-]{0,24}[a-f0-9]{6}$/;
const managerPassword = /^[A-Za-z0-9]{16,32}$/;
const BATCH = /^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$/;

export const hotspotBuilderTools: ToolModule = [
  defineTool({
    name: "build_guest_hotspot",
    title: "Build Guest Hotspot (Captive Portal)",
    annotations: DANGEROUS,
    description:
      "Non-interactive /ip hotspot setup. Creates the gateway, pool, DHCP, captive portal, guest user profile and optional first user, WAN masquerade and walled garden. Reuses an exact gateway address. Review the dry run and check for conflicting services before applying. This can interrupt access. Changes are sequential and may be partial. Keep passwords out of the audit reason.",
    inputSchema: {
      interface: z.string().min(1).max(64).describe("Guest interface or bridge"),
      subnet: z.cidrv4().default("10.5.50.0/24").describe("Canonical IPv4 guest network"),
      gateway: z
        .ipv4()
        .optional()
        .describe("Router address in the guest network. Defaults to its first usable address."),
      pool_range: z
        .string()
        .min(1)
        .max(1024)
        .optional()
        .describe(
          "Disjoint address ranges inside the guest subnet. Exclude the gateway. Defaults to .10 through .254 on a /24 with gateway .1.",
        ),
      existing_pool: z
        .string()
        .min(1)
        .max(128)
        .optional()
        .describe("Reuse a pool after verifying its name and exact pool_range."),
      existing_dhcp: z
        .string()
        .min(1)
        .max(128)
        .optional()
        .describe(
          "Reuse an enabled DHCP server on this interface and existing_pool. Keeps current DHCP and network options.",
        ),
      masq: z
        .boolean()
        .default(false)
        .describe("Add a source NAT masquerade rule for guest traffic leaving wan_interface."),
      wan_interface: z.string().min(1).max(128).optional(),
      dns_name: z
        .string()
        .max(253)
        .optional()
        .describe("Captive portal hostname valid for the selected certificate"),
      ssl_cert: z
        .string()
        .min(1)
        .max(128)
        .optional()
        .describe(
          "Installed certificate name for HTTPS, or import-other-certificate with certificate_file. Omit or use none to keep default login methods.",
        ),
      certificate_file: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .regex(/^[^\p{Cc}]+$/u)
        .optional()
        .describe(
          "Staged PKCS#12 file with a private key for import-other-certificate. RouterOS consumes the file. The imported certificate remains even if subsequent setup fails.",
        ),
      passphrase: z
        .string()
        .optional()
        .describe("Passphrase for certificate_file. Never include it in the audit reason."),
      smtp_server: z
        .ipv4()
        .optional()
        .describe("Authorized SMTP relay for this network. 0.0.0.0 disables redirection."),
      use_dnscache: z
        .boolean()
        .optional()
        .describe(
          "Advertise the gateway as DNS. Explicit true requires an existing DNS resolver on the router. False advertises upstream DNS.",
        ),
      dns_server: z
        .array(z.ipv4())
        .min(1)
        .max(16)
        .optional()
        .describe(
          "Replaces router-wide upstream DNS servers on apply. Omit to keep existing settings.",
        ),
      username: z
        .string()
        .min(1)
        .max(128)
        .optional()
        .describe("Optional first local guest. Requires password."),
      password: z.string().min(1).max(255).optional(),
      rate_limit: z
        .string()
        .min(1)
        .default("5M/5M")
        .describe(
          "Per-user limit on the new guest user profile. Select this profile when generating vouchers.",
        ),
      server_rate_limit: z
        .string()
        .min(1)
        .optional()
        .describe("Aggregate limit for everyone on this server profile."),
      walled_garden: z
        .array(z.string().min(1))
        .optional()
        .describe("Domains reachable before login"),
      apply: z
        .boolean()
        .default(false)
        .describe("Review the dry run first. True applies the plan."),
    },
    async handler(a, ctx) {
      const net = parseCidr(a.subnet);
      if (!net || net.prefix > 30 || net.text !== a.subnet)
        return "Error: Use a canonical guest subnet with at least two usable addresses.";
      const gateway: string = a.gateway ?? formatIp(net.network + 1);
      const high = net.network + 2 ** (32 - net.prefix) - 2;
      const start = net.network + (net.prefix <= 28 ? 10 : 2);
      const range: string = a.pool_range ?? `${formatIp(start)}-${formatIp(high)}`;
      if (!validDhcpPool(a.subnet, gateway, range))
        return "Error: Check the gateway and pool_range. Specify disjoint usable addresses inside the guest subnet excluding the gateway.";
      if (Boolean(a.username) !== Boolean(a.password))
        return "Error: Provide both username and password for the first guest.";
      if (Boolean(a.masq) !== Boolean(a.wan_interface) || a.wan_interface === a.interface)
        return "Error: Masquerade requires a separate WAN interface. Omit wan_interface when masq is false.";
      const importing = a.ssl_cert === "import-other-certificate";
      if (importing !== Boolean(a.certificate_file) || (!importing && a.passphrase !== undefined))
        return "Error: Use certificate_file and optional passphrase only with ssl_cert=import-other-certificate.";
      const cert = importing
        ? `hs-${a.interface}-tls`
        : a.ssl_cert === "none"
          ? undefined
          : a.ssl_cert;
      if (cert && !a.dns_name)
        return "Error: Set dns_name to the hostname covered by the certificate.";
      const address = `${gateway}/${net.prefix}`;
      const profile = `hs-${a.interface}`;
      if (a.existing_dhcp && (!a.existing_pool || a.use_dnscache !== undefined))
        return "Error: Reusing DHCP requires existing_pool and preserves the existing DNS advertisement. Omit use_dnscache.";
      const pool = a.existing_pool ?? `${profile}-pool`;
      const users = `${profile}-users`;
      const commands = [
        new Cmd("/ip address add").set("address", address).set("interface", a.interface),
      ];
      if (!a.existing_pool)
        commands.push(new Cmd("/ip pool add").set("name", pool).set("ranges", range));
      if (!a.existing_dhcp)
        commands.push(
          new Cmd("/ip dhcp-server network add")
            .set("address", a.subnet)
            .set("gateway", gateway)
            .opt("dns-server", a.use_dnscache === false ? a.dns_server?.join(",") : gateway),
        );
      commands.push(
        new Cmd("/ip hotspot user profile add").set("name", users).set("rate-limit", a.rate_limit),
        new Cmd("/ip hotspot profile add")
          .set("name", profile)
          .set("hotspot-address", gateway)
          .opt("dns-name", a.dns_name)
          .flag("install-hotspot-queue", Boolean(a.server_rate_limit))
          .opt("rate-limit", a.server_rate_limit)
          .opt("smtp-server", a.smtp_server)
          .opt("ssl-certificate", cert)
          .opt("login-by", cert ? "cookie,https" : undefined),
        new Cmd("/ip hotspot add")
          .set("name", profile)
          .set("interface", a.interface)
          .set("address-pool", pool)
          .set("profile", profile)
          .set("addresses-per-mac", 2)
          .bool("disabled", false),
      );
      if (a.username)
        commands.push(
          new Cmd("/ip hotspot user add")
            .set("server", profile)
            .set("profile", users)
            .set("name", a.username)
            .set("password", a.apply ? a.password : "[redacted]"),
        );
      for (const host of a.walled_garden ?? [])
        commands.push(
          new Cmd("/ip hotspot walled-garden add")
            .set("server", profile)
            .set("dst-host", host)
            .set("comment", `hotspot ${profile}`),
        );
      if (a.masq)
        commands.push(
          new Cmd("/ip firewall nat add")
            .set("chain", "srcnat")
            .set("src-address", a.subnet)
            .set("out-interface", a.wan_interface)
            .set("action", "masquerade"),
        );
      if (a.dns_server)
        commands.push(new Cmd("/ip dns set").set("servers", a.dns_server.join(",")));
      // Start assigning addresses only once the portal and its access rules are in place.
      if (!a.existing_dhcp)
        commands.push(
          new Cmd("/ip dhcp-server add")
            .set("name", profile)
            .set("interface", a.interface)
            .set("address-pool", pool)
            .bool("disabled", false),
        );
      const certificatePreview = importing
        ? `Import certificate as ${cert} with trusted=no and no-key-export=yes. RouterOS consumes the staged file.\n`
        : "";
      if (!a.apply)
        return `DRY RUN — guest hotspot on '${a.interface}'. ${commands.length} command(s). An existing matching address will be reused.\n${certificatePreview}${commands.map((cmd) => cmd.build()).join("\n")}`;
      let done = 0;
      try {
        const count = async (cmd: Cmd) => (await executeMikrotikCommand(cmd.build(), ctx)).trim();
        if (
          a.existing_pool &&
          (await count(
            new Cmd("/ip pool print count-only where")
              .set("name", pool)
              .raw("and")
              .set("ranges", range),
          )) !== "1"
        )
          return "Error: Existing pool name or ranges do not match.";
        if (a.existing_dhcp) {
          const server = new Cmd("/ip dhcp-server print count-only where")
            .set("name", a.existing_dhcp)
            .raw("and")
            .set("interface", a.interface)
            .raw("and")
            .set("address-pool", pool)
            .raw("and !disabled");
          const network = new Cmd("/ip dhcp-server network print count-only where")
            .set("address", a.subnet)
            .raw("and")
            .set("gateway", gateway);
          if ((await count(server)) !== "1" || (await count(network)) !== "1")
            return "Error: Existing DHCP server or network does not match.";
        } else if (
          (await count(
            new Cmd("/ip dhcp-server print count-only where").set("interface", a.interface),
          )) !== "0"
        )
          return "Error: Cannot confirm a free DHCP interface. Check existing_dhcp before setup.";
        if (
          a.use_dnscache === true &&
          (await executeMikrotikCommand(":put [/ip dns get allow-remote-requests]", ctx)).trim() !==
            "true"
        )
          return "Error: Router DNS service unavailable. Review DNS access and firewall rules first.";
        if (
          a.masq &&
          (await count(
            new Cmd("/interface print count-only where").set("name", a.wan_interface),
          )) !== "1"
        )
          return "Error: WAN interface missing.";
        const existing = await count(
          new Cmd("/ip address print count-only where")
            .set("address", address)
            .raw("and")
            .set("interface", a.interface)
            .raw("and !disabled"),
        );
        if (existing === "1") commands.shift();
        else if (existing !== "0") return "Error: Cannot verify the guest gateway.";
        if (a.masq) {
          const matching = new Cmd(
            "/ip firewall nat print count-only where chain=srcnat and action=masquerade and !disabled and",
          )
            .set("src-address", a.subnet)
            .raw("and")
            .set("out-interface", a.wan_interface);
          if ((await count(matching)) !== "0")
            return "Error: Check for existing guest masquerade rules before adding another.";
        }
        if (importing) {
          if (
            (await count(new Cmd("/certificate print count-only where").set("name", cert))) !== "0"
          )
            return "Error: Cannot confirm an unused certificate name. Nothing imported.";
          const message = await importCertificate(
            {
              file_name: a.certificate_file,
              passphrase: a.passphrase,
              name: cert,
              trusted: false,
              no_key_export: true,
            },
            ctx,
          );
          if (!message.startsWith("Certificate import verified:")) return message;
        }
        if (
          cert &&
          (await count(
            new Cmd("/certificate print count-only where")
              .set("name", cert)
              .raw("and private-key=yes and !expired and !revoked"),
          )) !== "1"
        )
          return "Error: Expected one valid installed certificate with a private key.";
        for (const cmd of commands) {
          const result = await executeMikrotikCommand(cmd.build(), ctx);
          if (looksLikeError(result))
            return `Error: Built ${done}/${commands.length} commands, then FAILED. Review the partial hotspot before retrying.`;
          done++;
        }
      } catch {
        return `Error: Hotspot setup unconfirmed after ${done}/${commands.length} commands. Check the router before retrying.`;
      }
      return `Guest hotspot built on '${a.interface}'. Use profile '${users}' in generate_hotspot_vouchers for the ${a.rate_limit} per-guest limit.`;
    },
  }),

  defineTool({
    name: "generate_hotspot_vouchers",
    title: "Generate Hotspot Vouchers",
    annotations: WRITE,
    description:
      "Creates `count` random guest login codes as `/ip hotspot user` entries (the same code serves as " +
      "both username and password), each with an optional uptime limit and hotspot user profile — the printable vouchers you " +
      "hand to guests. DEFAULTS TO A DRY RUN (`apply=false`) that just shows the codes it would create; " +
      "set `apply=true` to add them. Every voucher of one call belongs to a batch (the `batch` name, " +
      "or one made from the date), so `list_voucher_batches` can count how many were used and " +
      "`remove_voucher_batch` can clear the unused ones. With `print=true` the tool also writes a " +
      "print-ready HTML sheet (cards with cut lines, three across) and a CSV file to a folder on the " +
      "MCP host and returns the paths; `title`, `validity`, `price` and `note` are printed on each " +
      "card, and `login_url` adds a QR code that signs the guest in when scanned. Returns the " +
      "generated codes.",
    inputSchema: {
      count: z.number().int().min(1).max(200).default(10),
      batch: z.string().regex(BATCH).optional().describe("Batch name, e.g. 'hotel-2026-11'"),
      print: z.boolean().default(false).describe("Write a printable HTML sheet and a CSV file"),
      title: z.string().max(60).default("Guest Wi-Fi").describe("Printed on each card"),
      validity: z.string().max(40).optional().describe("Printed text, e.g. '1 day'"),
      price: z.string().max(20).optional().describe("Printed text, e.g. '5 EUR'"),
      note: z.string().max(120).optional().describe("Small print, e.g. how to connect"),
      login_url: z
        .string()
        .url()
        .optional()
        .describe("Hotspot login address, e.g. 'http://hotspot.lan/login', for a QR code"),
      uptime_limit: wholeSecondTimer("0s")
        .optional()
        .describe("Per-voucher uptime, e.g. '1h', '1d'"),
      profile: z.string().optional().describe("Hotspot user profile to assign"),
      code_prefix: z.string().default("g").describe("Prefix for the generated codes"),
      apply: z.boolean().default(false).describe("false = preview codes (default); true = create"),
    },
    async handler(a, ctx) {
      const codes = Array.from(
        { length: a.count },
        () => `${a.code_prefix}${randomBytes(3).toString("hex")}`,
      );
      if (!a.apply) {
        return `DRY RUN — ${codes.length} voucher(s) would be created (set apply=true):\n\n${codes.join("\n")}`;
      }
      const batch =
        a.batch ?? `b${new Date().toISOString().slice(0, 10)}-${randomBytes(2).toString("hex")}`;
      const created: string[] = [];
      for (const code of codes) {
        const cmd = new Cmd("/ip hotspot user add")
          .set("name", code)
          .set("password", code)
          .opt("limit-uptime", a.uptime_limit)
          .opt("profile", a.profile)
          .set("comment", `${BATCH_TAG}${batch}`)
          .build();
        const result = await executeMikrotikCommand(cmd, ctx);
        if (looksLikeError(result)) {
          return `Created ${created.length}/${codes.length} vouchers, then FAILED: ${result}\nCodes so far: ${created.join(", ")}`;
        }
        created.push(code);
      }
      const files: string[] = [];
      if (a.print) {
        try {
          const sheet = {
            title: a.title,
            batch,
            codes: created,
            validity: a.validity ?? a.uptime_limit,
            price: a.price,
            note: a.note,
            loginUrl: a.login_url,
          };
          const dir = voucherDir();
          // The codes are passwords: the folder and files are for the owner only.
          mkdirSync(dir, { recursive: true, mode: 0o700 });
          writeFileSync(join(dir, `${batch}.html`), voucherSheetHtml(sheet), { mode: 0o600 });
          writeFileSync(join(dir, `${batch}.csv`), voucherSheetCsv(sheet), { mode: 0o600 });
          files.push(
            `Printable sheet: ${join(dir, `${batch}.html`)} (open it in a browser and print)`,
            `CSV: ${join(dir, `${batch}.csv`)}`,
          );
        } catch (error) {
          files.push(`NOT written: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return [
        `Created ${created.length} hotspot voucher(s)${a.uptime_limit ? ` (${a.uptime_limit} each)` : ""} in batch '${batch}'.`,
        ...files,
        "",
        created.join("\n"),
      ].join("\n");
    },
  }),

  defineTool({
    name: "list_voucher_batches",
    title: "List Hotspot Voucher Batches",
    annotations: READ,
    description:
      "Lists the batches of vouchers made by generate_hotspot_vouchers: for each batch the number " +
      "of vouchers, how many were used (the guest signed in at least once) and how many are still " +
      "unused. Use it to see how a batch sells, or before you clear old unused codes with " +
      "remove_voucher_batch. Hotspot users that were added another way are not listed.",
    inputSchema: {},
    async handler(_a, ctx) {
      const rows = parseRecords(
        await executeMikrotikCommand("/ip hotspot user print detail", ctx),
      ).rows.filter((row) => (row.comment ?? "").startsWith(BATCH_TAG));
      if (rows.length === 0) return "No voucher batch is on this router.";
      const batches = new Map<string, { total: number; used: number }>();
      for (const row of rows) {
        // A voucher sold through the issue route also carries its payment reference.
        const name = row.comment!.slice(BATCH_TAG.length).replace(/ ref=\S+$/, "");
        const entry = batches.get(name) ?? { total: 0, used: 0 };
        entry.total += 1;
        // A voucher that was never used has no uptime.
        if (row.uptime && row.uptime !== "0s" && row.uptime !== "00:00:00") entry.used += 1;
        batches.set(name, entry);
      }
      return Array.from(
        batches,
        ([name, b]) => `${name}  total=${b.total}  used=${b.used}  unused=${b.total - b.used}`,
      ).join("\n");
    },
  }),

  defineTool({
    name: "remove_voucher_batch",
    title: "Remove a Hotspot Voucher Batch",
    annotations: DESTRUCTIVE,
    description:
      "Removes the vouchers of one batch made by generate_hotspot_vouchers. By default only the " +
      "UNUSED vouchers go (codes nobody signed in with), so a guest who is using one keeps access; " +
      "`include_used=true` removes every voucher of the batch. DEFAULTS TO A DRY RUN " +
      "(`apply=false`) that counts what would be removed. Use it to retire codes that were printed " +
      "and not sold. A removed code can never sign in again.",
    inputSchema: {
      batch: z.string().regex(BATCH).describe("The batch name"),
      include_used: z.boolean().default(false).describe("Also remove vouchers that were used"),
      apply: z.boolean().default(false).describe("false = count only; true = remove"),
    },
    async handler(a, ctx) {
      const rows = parseRecords(
        await executeMikrotikCommand(
          `/ip hotspot user print detail where comment~${quoted(`^${BATCH_TAG}${a.batch}( ref=.*)?\$`)}`,
          { ...ctx, risk: "READ" },
        ),
      ).rows;
      if (rows.length === 0) return `No voucher of batch '${a.batch}' is on this router.`;
      const unused = (row: Record<string, string>): boolean =>
        !row.uptime || row.uptime === "0s" || row.uptime === "00:00:00";
      const targets = rows.filter((row) => a.include_used || unused(row)).filter((row) => row.name);
      if (targets.length === 0)
        return `Every voucher of batch '${a.batch}' was used (${rows.length}). Pass include_used=true to remove them.`;
      if (!a.apply)
        return `DRY RUN — would remove ${targets.length} of ${rows.length} voucher(s) of batch '${a.batch}'. Set apply=true to remove.`;
      let removed = 0;
      for (const row of targets) {
        const result = await executeMikrotikCommand(
          `/ip hotspot user remove [find name=${quoted(row.name!)} comment~${quoted(`^${BATCH_TAG}${a.batch}( ref=.*)?\$`)}]`,
          ctx,
        );
        if (looksLikeError(result))
          return `Removed ${removed} of ${targets.length}, then FAILED at '${row.name}': ${result}`;
        removed += 1;
      }
      return `Removed ${removed} voucher(s) of batch '${a.batch}'. ${rows.length - removed} remain.`;
    },
  }),

  defineTool({
    name: "protect_hotspot_login",
    title: "Rate-Limit the Hotspot Login",
    annotations: WRITE,
    description:
      "Limits how fast one client can open connections to the hotspot login service, so guessing " +
      "voucher codes or passwords by trying many of them is slowed and then blocked. It adds " +
      "firewall rules in the `pre-hs-input` chain, which RouterOS runs before its own hotspot " +
      "rules: a client that opens more than `per_minute` new connections to the login ports " +
      "(tcp 64872-64875) is put in the address list `hs-login-flood` and dropped for " +
      "`block_minutes`. DEFAULTS TO A DRY RUN (`apply=false`) that shows the rules. It limits " +
      "connections for each client address, not attempts for each user name, so it cannot tell a " +
      "wrong code from a page reload: keep `per_minute` well above normal use. Undo it with " +
      "`unprotect_hotspot_login`. The router needs a hotspot for the chain to be used.",
    inputSchema: {
      per_minute: z.number().int().min(5).max(600).default(30),
      burst: z.number().int().min(1).max(200).default(15),
      block_minutes: z.number().int().min(1).max(1440).default(10),
      apply: z.boolean().default(false).describe("false = show the rules; true = add them"),
    },
    async handler(a, ctx) {
      const existing = await executeMikrotikCommand(
        `/ip firewall filter print count-only where comment~"^${LOGIN_TAG}"`,
        { ...ctx, risk: "READ" },
      );
      if (Number(existing.trim()) > 0)
        return "The hotspot login is already rate-limited. Run unprotect_hotspot_login first to change the limits.";
      const commands = loginLimitRules(a.per_minute, a.burst, a.block_minutes);
      const preview = commands.map((c) => `  ${c}`).join("\n");
      if (!a.apply)
        return `DRY RUN — ${commands.length} rule(s). Set apply=true to add them.\n\n${preview}`;
      let done = 0;
      for (const command of commands) {
        const result = await executeMikrotikCommand(command, ctx);
        if (looksLikeError(result))
          return `Added ${done} of ${commands.length} rule(s), then FAILED: ${result}\nRemove the partial set with unprotect_hotspot_login.`;
        done += 1;
      }
      return `Hotspot login limited to ${a.per_minute} new connections a minute for each client; a client over the limit is blocked for ${a.block_minutes} minute(s).\n\n${preview}`;
    },
  }),

  defineTool({
    name: "unprotect_hotspot_login",
    title: "Remove the Hotspot Login Rate Limit",
    annotations: DESTRUCTIVE,
    description:
      "Removes the rules `protect_hotspot_login` added and empties its block list. Clients that " +
      "were blocked can sign in again at once. Rules you added yourself are not touched. Returns " +
      "how many rules were removed.",
    inputSchema: {},
    async handler(_a, ctx) {
      const count = await executeMikrotikCommand(
        `/ip firewall filter print count-only where comment~"^${LOGIN_TAG}"`,
        { ...ctx, risk: "READ" },
      );
      if (Number(count.trim()) === 0) return "The hotspot login has no rate limit from this tool.";
      for (const command of [
        `/ip firewall filter remove [find comment~"^${LOGIN_TAG}"]`,
        `/ip firewall address-list remove [find list="${LOGIN_LIST}"]`,
      ]) {
        const result = await executeMikrotikCommand(command, ctx);
        if (looksLikeError(result)) return `Failed: ${result}`;
      }
      return `Removed ${count.trim()} rule(s) and emptied the block list.`;
    },
  }),
  defineTool({
    name: "update_hotspot_user",

    title: "Edit a HotSpot user",
    annotations: DANGEROUS,
    description:
      "Edit a HotSpot account by stable ID. Repeat the current name to rename the account or replace its password or TOTP key. Do not rotate credentials on printed vouchers. A quota of zero removes that byte limit. Only supplied properties change. Clear the comment with unset.",
    inputSchema: {
      mac_address: z.mac().optional(),
      address: z.ipv4().optional(),
      email: z.string().trim().min(1).optional(),
      routes: z.string().trim().min(1).optional(),

      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      confirm: z.boolean(),
      name: userName.optional().describe("New account name"),
      password: userPassword.optional(),
      otp_secret: hotspotOtpSecret.optional(),
      confirm_current_name: userName
        .optional()
        .describe("Repeat the current HotSpot name when changing the name, password or TOTP key."),
      unset: z.array(z.literal("comment")).max(1).optional(),
      profile: z.string().min(1).max(128).optional(),
      server: z.string().min(1).max(128).optional(),
      limit_bytes_in: byteQuota.optional(),
      limit_bytes_out: byteQuota.optional(),
      limit_bytes_total: byteQuota.optional(),
      limit_uptime: wholeSecondTimer("0s").optional(),
      disabled: z.boolean().optional(),
      comment: z.string().max(512).optional(),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Error: Explicit confirmation required.";
      if (a.unset?.length && a.comment !== undefined)
        return "Error: Cannot set and clear the comment together.";

      const identityChange =
        a.name !== undefined || a.password !== undefined || a.otp_secret !== undefined;
      if (identityChange && !a.confirm_current_name)
        return "Error: Repeat the current account name in confirm_current_name.";
      const cmd = new Cmd("/ip hotspot user set").set("numbers", a.id);
      const before = cmd.build();
      cmd
        .opt("name", a.name)
        .opt("password", a.password)
        .opt("otp-secret", a.otp_secret)
        .opt("mac-address", a.mac_address)
        .opt("address", a.address)
        .opt("email", a.email)
        .opt("routes", a.routes);
      if (a.profile !== undefined) cmd.set("profile", a.profile);
      if (a.server !== undefined) cmd.set("server", a.server);
      if (a.limit_bytes_in !== undefined) cmd.set("limit-bytes-in", a.limit_bytes_in);
      if (a.limit_bytes_out !== undefined) cmd.set("limit-bytes-out", a.limit_bytes_out);
      if (a.limit_bytes_total !== undefined) cmd.set("limit-bytes-total", a.limit_bytes_total);
      if (a.limit_uptime !== undefined) cmd.set("limit-uptime", a.limit_uptime);
      if (a.disabled !== undefined) cmd.bool("disabled", a.disabled);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      cmd.unset(a.unset);
      if (cmd.build() === before) return "Error: No changes requested.";
      const check = (name?: string) => {
        const find = new Cmd("/ip hotspot user print count-only where").set(".id", a.id);
        if (name) find.raw("and").set("name", name);
        return executeMikrotikCommand(find.build(), ctx)
          .then((s) => s.trim() === "1")
          .catch(() => false);
      };
      if (!(await check(a.confirm_current_name)))
        return "Error: Account missing, inaccessible or changed.";
      if (a.name && a.name !== a.confirm_current_name) {
        const duplicate = new Cmd("/ip hotspot user print count-only where").set("name", a.name);
        if ((await executeMikrotikCommand(duplicate.build(), ctx).catch(() => "")).trim() !== "0")
          return "Error: New name unavailable or cannot be checked.";
      }
      const result = await executeMikrotikCommand(cmd.build(), ctx).catch(() => undefined);
      if (result === undefined)
        return "Error: HotSpot edit outcome unknown. Inspect the account before retrying.";
      if (looksLikeError(result)) return "Error: RouterOS rejected the edit.";
      if (!(await check(a.name ?? a.confirm_current_name)))
        return "Error: Edit unconfirmed. Refresh the table before retrying.";
      if (identityChange)
        return "Edit accepted. Account ID and name verified. Credentials were not read or tested.";
      return "Edit accepted. Read the row again to confirm effective values.";
    },
  }),
  defineTool({
    name: "redeem_hotspot_voucher",

    title: "Sign in one consenting guest with a known HotSpot voucher",
    annotations: DANGEROUS,
    description:
      "Redeem one known voucher for a consenting guest at the confirmed IPv4 and MAC. Use generate_hotspot_vouchers without a domain. For a domain, use a MAC-bound voucher in User Manager on this router with comment 'voucher-batch: <batch>' and a single local HotSpot RADIUS server. Requires exactly one waiting host. Consumes the voucher's allowance. Never retry a rejected or uncertain login.",
    inputSchema: {
      ip: z.ipv4(),
      mac: z.mac(),
      batch: z.string().regex(BATCH),
      domain: z
        .hostname()
        .max(253)
        .optional()
        .describe(
          "Exact local User Manager RADIUS domain. Requires voucher_user and a split-domain HotSpot profile.",
        ),
      voucher_user: z
        .string()
        .regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/)
        .optional()
        .describe(
          "User Manager voucher name without the domain. Omit for a local HotSpot voucher.",
        ),
      voucher_password: z
        .union([z.string().regex(voucherCode), z.string().regex(managerPassword)])
        .describe(
          "Issued voucher code or the User Manager voucher's 16–32 character alphanumeric password.",
        ),
      confirm_guest: z
        .string()
        .describe(
          "Repeat the consenting guest's IPv4 and MAC separated by a space. For User Manager append a space and the exact domain.",
        ),
    },
    async handler(a, ctx) {
      if (a.confirm_guest !== [a.ip, a.mac, a.domain].filter(Boolean).join(" "))
        return "Error: Confirm the guest IP, MAC and any domain.";
      if (
        a.domain
          ? !a.voucher_user ||
            !managerPassword.test(a.voucher_password) ||
            a.voucher_user === a.voucher_password
          : a.voucher_user !== undefined || !voucherCode.test(a.voucher_password)
      )
        return "Error: Use a local code alone or supply a domain and the issued User Manager voucher name and password.";
      const user = a.voucher_user ?? a.voucher_password;
      const waiting = (cmd: Cmd) =>
        cmd
          .set("address", a.ip)
          .raw("and")
          .set("mac-address", a.mac)
          .raw("and authorized=no and bypassed=no");
      const host = waiting(new Cmd("/ip hotspot host print count-only where"));
      const voucher = new Cmd(
        a.domain
          ? "/user-manager user print count-only where"
          : "/ip hotspot user print count-only where",
      )
        .set("comment", BATCH_TAG + a.batch)
        .raw("and")
        .set("name", user)
        .raw("and disabled=no");
      const checks = [host, voucher];
      if (a.domain) {
        voucher.raw("and").set("caller-id", a.mac.toUpperCase());
        // A domain login selects RADIUS. Reject remote destinations and fallback servers.
        const radius = '/radius print count-only where service~"hotspot" and disabled=no';
        checks.push(
          waiting(
            new Cmd(
              "/ip hotspot profile print count-only where name=[/ip hotspot get [find where name=[/ip hotspot host get [find where",
            ),
          ).raw(
            '] server]] profile] and use-radius=yes and split-user-domain=yes and radius-default-domain="" and radius-mac-format="XX:XX:XX:XX:XX:XX"',
          ),
          new Cmd(radius),
          new Cmd(radius)
            .raw(
              "and address=127.0.0.1 and (src-address=127.0.0.1 or src-address=0.0.0.0) and protocol=udp and accounting-backup=no and authentication-port=[/user-manager get authentication-port] and",
            )
            .set("domain", a.domain),
          new Cmd(
            ":if ([/user-manager get enabled]) do={ /user-manager router print count-only where address=127.0.0.1 and disabled=no and protocol=udp }",
          ),
        );
      }
      const login = new Cmd("/ip hotspot active login")
        .set("ip", a.ip)
        .set("mac-address", a.mac)
        .set("user", user)
        .set("password", a.voucher_password)
        .opt("domain", a.domain);
      const verify = new Cmd("/ip hotspot active print count-only where")
        .set("address", a.ip)
        .raw("and")
        .set("mac-address", a.mac)
        .raw("and")
        .set("user", user);
      if (a.domain) verify.raw("and login-by=admin and radius=yes and").set("domain", a.domain);
      try {
        for (const check of checks)
          if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
            return "Error: Cannot confirm the guest and voucher. Check the batch, waiting host and any local RADIUS settings.";
        const raw = await executeMikrotikCommand(login.build(), ctx);
        if (
          looksLikeError(raw) ||
          (await executeMikrotikCommand(verify.build(), ctx)).trim() !== "1"
        )
          return "Error: Sign-in unconfirmed. Inspect active sessions before taking further action.";
        return "Confirmed the guest's active HotSpot session.";
      } catch {
        return "Error: Unable to confirm the guest session. Check active sessions before taking further action.";
      }
    },
  }),
  rowOperation({
    name: "add_hotspot_user",
    title: "Add hotspot user",
    path: "/ip hotspot user",
    operation: "add",
    description:
      "Create a named HotSpot user disabled by default with a password, optional TOTP key, profile, MAC binding and quotas",
    async validate(a, _, ctx) {
      if (typeof a.copy_from !== "string") return;
      if (!a.disabled) return "Keep HotSpot user copies disabled.";
      if (a.otp_secret === undefined) {
        const get = new Cmd("/ip hotspot user get")
          .set("number", a.copy_from)
          .set("value-name", "otp-secret");
        if (
          (
            await executeMikrotikCommand(`:put ([:len [${get.build()}]] = 0)`, ctx).catch(() => "")
          ).trim() !== "true"
        )
          return "Check the source and supply a new OTP secret when copying an OTP user.";
        a.otp_secret = "";
      }
    },
    fields: {
      copy_from: addSelectors.copy_from.describe(
        "Stable user .id. Supply a new password and replace any OTP secret. Copies stay disabled.",
      ),
      name: userName,
      profile: z.string().trim().min(1).optional(),
      server: z.string().trim().min(1).optional(),
      mac_address: z.mac().optional(),
      address: z.ipv4().optional(),
      email: z.string().trim().min(1).optional(),
      routes: z.string().trim().min(1).optional(),
      limit_uptime: wholeSecondTimer("0s").optional(),
      limit_bytes_total: byteQuota.optional(),
      limit_bytes_in: byteQuota.optional(),
      limit_bytes_out: byteQuota.optional(),
      comment: z.string().optional(),
      password: userPassword,
      otp_secret: hotspotOtpSecret.optional(),
      disabled: z.boolean().default(true),
    },
  }),
];
