/**
 * SSH connectivity test tools — three of them, from three different vantage
 * points. The descriptions are deliberately explicit about WHO does the
 * connecting so the model picks the right one:
 *
 *   • test_ssh_to_device  — the MCP HOST connects to a CONFIGURED device
 *                           (diagnose why a saved device won't respond).
 *   • test_ssh_to_host    — the MCP HOST connects to an ARBITRARY host:port
 *                           with supplied credentials (pre-flight before adding).
 *   • test_ssh_from_device — a RouterOS DEVICE connects OUT to a remote host
 *                           using its own SSH client (`/system ssh-exec`, `/system ssh` or `/tool romon ssh`).
 *
 * The first two open a real SSH connection from the Bun process running this
 * MCP server (not via the device command channel); the third runs on the device.
 */
import { stripVTControlCharacters } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { isIP } from "node:net";
import { adapterMac, peerAddress, sshFingerprint, unicastMac } from "../core/schema";
import { isRouterOS6 } from "../core/routeros-v6";
import { ordinaryFile, scopedProbe, sshHostChecks } from "./network-tools";
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DANGEROUS, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { getDevice, resolveDeviceName } from "../core/runtime";
import { parseKeyValues } from "../core/routeros-parse";
import { Cmd, looksLikeError } from "../core/routeros";
import { resolveJump, sshOptionsOf } from "../core/transport";
import { MikroTikSSHClient } from "../ssh/client";

/** Open an SSH connection from the MCP host, run one read command, report. */
async function probe(
  opts: ConstructorParameters<typeof MikroTikSSHClient>[0],
  label: string,
  command: string,
): Promise<string> {
  const client = new MikroTikSSHClient(opts);
  const t0 = Date.now();
  try {
    const ok = await client.connect();
    if (!ok) {
      return `❌ SSH FAILED to ${label} — could not connect/authenticate: ${client.lastError ?? "unknown error"}`;
    }
    const connectMs = Date.now() - t0;
    let out: string;
    try {
      out = await client.run(command);
    } catch (e) {
      return `⚠️ Connected & authenticated to ${label} in ${connectMs}ms, but running '${command}' failed: ${e instanceof Error ? e.message : String(e)}`;
    }
    const identity = parseKeyValues(out).name;
    return `✅ SSH OK to ${label} — connected & authenticated in ${connectMs}ms${identity ? ` (identity: ${identity})` : ""}.`;
  } finally {
    client.disconnect();
  }
}

export const sshTestTools: ToolModule = [
  defineTool({
    name: "test_ssh_to_device",
    title: "Test SSH to a Configured Device (from the MCP host)",
    annotations: READ,
    description:
      "Tests the SSH connection FROM THE MACHINE RUNNING THIS MCP SERVER to a CONFIGURED device, " +
      "using that device's stored host/port/credentials. Use this to diagnose why a saved device is " +
      "not responding — it confirms whether the MCP host can reach the device's SSH port AND " +
      "authenticate, and reports the connect latency and identity. Targets the selected/default device " +
      "(the `device` selector). NOTE: this opens a real SSH connection from the MCP host, not through " +
      "the usual command channel, and is SSH-only (a MAC-Telnet device has no SSH). To test an " +
      "UNSAVED host with ad-hoc credentials use test_ssh_to_host; to test SSH OUTBOUND from a router " +
      "use test_ssh_from_device. Returns OK/failed with the reason.",
    async handler(_a, ctx) {
      const name = resolveDeviceName(ctx.device);
      const dc = getDevice(name);
      if (dc.mac) {
        return `'${name}' is a MAC-Telnet device (reached by MAC ${dc.mac}) — it has no SSH connection to test. Use a tool over MAC-Telnet instead.`;
      }
      ctx.info(`Testing SSH from MCP host to configured device '${name}' (${dc.host}:${dc.port})`);
      return probe(
        {
          ...sshOptionsOf(dc),
          jump: resolveJump(dc),
          timeoutMs: Math.min(dc.timeoutMs ?? 10_000, 10_000),
        },
        `'${name}' (${dc.host}:${dc.port})`,
        "/system identity print",
      );
    },
  }),

  defineTool({
    name: "test_ssh_to_host",
    title: "Test SSH to Any Host (from the MCP host)",
    annotations: READ,
    description:
      "Tests an SSH connection FROM THE MACHINE RUNNING THIS MCP SERVER to an ARBITRARY host:port with " +
      "the supplied credentials — a pre-flight check BEFORE adding a device to the config, or to verify " +
      "reachability/credentials for any SSH host. Confirms TCP reachability AND authentication and " +
      "reports the connect latency. Provide a `password` and/or a private-key path (`key_path`). NOTE: " +
      "this opens a real SSH connection from the MCP host. For a device that is ALREADY configured use " +
      "test_ssh_to_device; to test SSH outbound FROM a router use test_ssh_from_device. Returns " +
      "OK/failed with the reason.",
    inputSchema: {
      host: z.string().describe("Target IP or hostname"),
      port: z.number().int().min(1).max(65535).default(22),
      username: z.string(),
      password: z.string().optional().describe("Password auth (omit if using a key)"),
      key_path: z.string().optional().describe("Path (on the MCP host) to a private key file"),
      key_passphrase: z.string().optional(),
      command: z
        .string()
        .default("/system identity print")
        .describe("Command to run once connected (a harmless RouterOS read by default)"),
    },
    async handler(a, ctx) {
      ctx.info(`Testing SSH from MCP host to ${a.host}:${a.port} as ${a.username}`);
      return probe(
        {
          host: a.host,
          port: a.port,
          username: a.username,
          password: a.password,
          keyFilename: a.key_path,
          keyPassphrase: a.key_passphrase,
          timeoutMs: 10_000,
        },
        `${a.host}:${a.port}`,
        a.command,
      );
    },
  }),

  defineTool({
    name: "test_ssh_from_device",
    title: "Test SSH Outbound From a RouterOS Device",
    annotations: { ...DANGEROUS, openWorldHint: true },
    description:
      "Run one authorized non-interactive SSH command FROM the router using /system ssh-exec (default), /system ssh or /tool romon ssh (terminal modes require a key and PTY). " +
      "Use the default identity check to test connectivity. A custom command can change the remote host. " +
      "Prefer a key stored on the router. For password authentication verify and pin the server first with pin_router_ssh_host. " +
      "For connections from the MCP host use test_ssh_to_device or test_ssh_to_host.",
    inputSchema: {
      operation: z
        .enum(["ssh-exec", "ssh", "romon-ssh"])
        .default("ssh-exec")
        .describe(
          "Use ssh for IP or romon-ssh for a RoMON ID. Each runs one terminal command with a preconfigured key. Only ssh-exec reports an exit code.",
        ),
      address: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe(
          "Destination IP or RoMON ID (unicast MAC) for romon-ssh. Append %interface for link-local IPv6. Supply address or host.",
        ),
      host: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Existing alias for address. Also accepts a host name."),
      port: z
        .number()
        .int()
        .min(1)
        .max(65535)
        .optional()
        .describe("SSH port, default 22. Omit for RoMON."),
      user: z.string().trim().min(1).describe("Username on the remote host"),
      command: z
        .string()
        .min(1)
        .default("/system identity print")
        .describe("Remote command. Keep secrets out of the command text."),
      src_address: peerAddress
        .optional()
        .describe("Local source address in the destination IP family."),
      vrf: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Exact VRF name. RouterOS 6 supports only main."),
      password: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Optional remote password. Requires expected_fingerprint and a pinned IP address.",
        ),
      expected_fingerprint: sshFingerprint
        .optional()
        .describe(
          "Independently verified SHA256 server fingerprint in RouterOS known hosts. RoMON checks the shared :: entry.",
        ),
      known_hosts_ignore: z
        .literal(false)
        .optional()
        .describe("Host key checks cannot be disabled."),
      output_to_file: ordinaryFile
        .optional()
        .describe(
          "Save output in a new router file. Check the file before retrying an interrupted operation.",
        ),
      as_value: z
        .boolean()
        .optional()
        .describe("Return exit-code and output as structured fields."),
    },
    async handler(a, ctx) {
      const romon = a.operation === "romon-ssh";
      const terminal = romon || a.operation === "ssh";
      if (romon && (a.port !== undefined || a.src_address || a.vrf))
        return "Error: RoMON SSH does not accept port, src_address or vrf.";
      const port = romon ? undefined : (a.port ?? 22);
      if (
        terminal &&
        (a.password || a.known_hosts_ignore !== undefined || a.as_value !== undefined)
      )
        return "Error: password, known_hosts_ignore and as_value require ssh-exec.";
      const address = a.address ?? a.host;
      if (!address || (a.host && a.host !== address))
        return "Error: Supply one SSH destination in address or host.";
      const [host = "", zone, ...extra] = address.split("%");
      const family = isIP(host);
      if (romon && (!adapterMac.safeParse(address).success || !unicastMac(address)))
        return "Error: Supply the exact nonzero unicast RoMON ID as a MAC address.";
      if (!romon && !family && !z.hostname().safeParse(host).success)
        return "Error: Invalid SSH destination.";
      if (
        extra.length ||
        (zone !== undefined && (!zone || zone.trim() !== zone || family !== 6)) ||
        (family === 6 && /^fe[89ab][0-9a-f]:/i.test(host) && !zone)
      )
        return "Error: Use %interface with IPv6 only. Link-local addresses require an interface.";
      if (family && a.src_address && isIP(a.src_address) !== family)
        return "Error: SSH source and destination IP families must match.";
      if (a.password && !a.expected_fingerprint)
        return "Error: Password authentication requires a verified host fingerprint.";
      if (a.expected_fingerprint && !family && !romon)
        return "Error: Use a pinned IP address with expected_fingerprint.";
      const legacy = a.vrf ? await isRouterOS6(ctx) : false;
      if (legacy && a.vrf !== "main")
        return "Error: RouterOS 6 only supports main for outbound SSH.";
      // RouterOS 7.25 and 7.26 store RoMON host keys under ::, independently of the RoMON ID.
      const checks =
        a.expected_fingerprint || a.known_hosts_ignore === false
          ? sshHostChecks(romon ? "::" : host, a.expected_fingerprint)
          : [];
      if (romon) checks.push("([/tool romon get enabled]=true)");
      const file = a.output_to_file;
      if (file) {
        const slash = file.lastIndexOf("/");
        if (slash >= 0) {
          const parent = new Cmd("/file find where")
            .set("name", file.slice(0, slash))
            .raw("and (type=directory or type=disk)");
          checks.push(`([:len [${parent.build()}]]=1)`);
        }
        const dest = new Cmd("/file find where").set("name", file);
        checks.push(`([:len [${dest.build()}]]=0)`);
      }
      const cmd = new Cmd(romon ? "/tool romon ssh" : terminal ? "/system ssh" : "/system ssh-exec")
        .set("address", address)
        .opt("port", port)
        .set("user", a.user)
        .set("command", a.command)
        .opt("src-address", a.src_address)
        .opt("vrf", legacy ? undefined : a.vrf)
        .bool(
          "known-hosts-ignore",
          terminal ? undefined : a.expected_fingerprint ? false : a.known_hosts_ignore,
        )
        .opt("password", a.password)
        .opt("output-to-file", file)
        .raw(terminal ? undefined : "as-value");
      // A separate first line preserves the shell exit code even without :serialize on RouterOS 6.
      const probe = terminal
        ? cmd
        : new Cmd(`:local reply [${cmd.build()}];`).raw(
            ':put ($reply->"exit-code"); :put ($reply->"output")',
          );
      const request = checks.length
        ? new Cmd(`:if (${checks.join(" and ")}) do={`)
            .raw(probe.build())
            .raw('} else={ :put "guard" }')
            .build()
        : probe.build();
      ctx.info("Testing outbound SSH from this router");
      try {
        const guarded = scopedProbe(request, zone, a.vrf, legacy);
        let result: string;
        if (terminal) {
          // Exclude the login banner and prompt. A timeout may still return partial stdout.
          const marker = `mcp-ssh-${crypto.randomUUID()}`;
          const start = `${marker}-begin`;
          const end = `${marker}-end`;
          const script = new Cmd(`:put "${start}";`).raw(guarded).raw(`; :put "${end}"`);
          const raw = await executeMikrotikCommand(script.build(), ctx, {
            sshPtyEnd: end,
            maxMs: 25000,
          });
          const lines = raw.split(/\r*\n/);
          // RouterOS 6 prefixes the first line with cursor controls.
          const first = lines.findIndex((line) => line.endsWith(start));
          const last = lines.indexOf(end);
          if (romon && first >= 0 && last < 0 && raw.includes("host key not trusted:"))
            return "Error: RoMON host key not trusted. Verify the peer key independently and check the :: entry in known hosts.";
          if (first < 0 || last <= first)
            return "Error: SSH terminal result unconfirmed. Check the remote state before retrying.";
          result = stripVTControlCharacters(
            lines
              .slice(first + 1, last)
              .join("\n")
              .replaceAll("\u001B7", "")
              .replaceAll("\u001B8", ""),
          ).trim();
        } else result = (await executeMikrotikCommand(guarded, ctx)).trim();
        if (romon && result === "guard")
          return "Error: Check RoMON enablement, host key and unused file path. SSH was not run.";
        if (result === "guard")
          return "Error: Check host validation, fingerprint and unused file path. SSH was not run.";
        if (result.startsWith("error: use the exact")) return `Error: ${result.slice(7)}`;
        let code: string | undefined;
        let text: string;
        if (terminal) {
          if (!/(?:^|\n)Welcome back!$/.test(result))
            return "Error: SSH terminal did not return normally. Check the remote state before retrying.";
          text = result.slice(0, -"Welcome back!".length).trim();
          if (!text && !file)
            return "Error: No SSH terminal output or exit code. Check the remote state before retrying.";
        } else {
          const lines = result.split(/\r?\n/);
          code = lines.shift();
          if (!code || !/^-?\d+$/.test(code))
            return "Error: SSH returned no output or an invalid exit code. Check the remote state before retrying.";
          text = lines.join("\n").trim();
        }
        const output = redactSecrets(a.password ? text.replaceAll(a.password, "***") : text);
        if ((code !== undefined && code !== "0") || looksLikeError(text))
          return `Error: Remote SSH command failed${terminal ? "" : ` (exit-code ${code})`}. ${output}`.trim();
        if (file) {
          const check = new Cmd("/file print count-only where")
            .set("name", file)
            .raw("and type!=directory and type!=disk")
            .build();
          // CHR 7.17 can publish the file late. Never retry the remote command.
          let count = (await executeMikrotikCommand(check, ctx)).trim();
          for (let attempt = 0; count === "0" && attempt < 6; attempt++) {
            await delay(250);
            count = (await executeMikrotikCommand(check, ctx)).trim();
          }
          if (count !== "1")
            return "Error: SSH output file is unconfirmed. Inspect the router before retrying.";
        }
        if (a.as_value) return JSON.stringify({ "exit-code": Number(code), output });
        const target = romon ? `RoMON ${address}` : `${address}:${port}`;
        return `${terminal ? "SSH (exit code unavailable)" : "SSH-exec"} FROM this device to ${target} (user ${a.user}):\n\n${file ? `Output saved to ${file}. Check the file for remote errors.` : output || "Exit code 0, no output."}`;
      } catch {
        return "Error: SSH result unconfirmed. Check host trust, authentication, routing and remote state before retrying.";
      }
    },
  }),
];
