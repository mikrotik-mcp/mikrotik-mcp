/**
 * The move from the legacy `wireless` package to `wifi`: plan it (read-only),
 * save the plan, and apply the saved plan once the router runs the new driver.
 * The model is in `src/core/wifi-migration.ts`.
 *
 * The plan must be saved BEFORE the package is changed: after the change the
 * legacy menus are gone and there is nothing left to read.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { READ, WRITE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { ToolContext } from "../core/context";
import { Cmd, commandUnsupported, looksLikeError } from "../core/routeros";
import { parseKeyValues, parseRecords } from "../core/routeros-parse";
import { resolveDeviceName } from "../core/runtime";
import { SECRET_REF, resolveSecret } from "../core/secret-ref";
import { checkSyntax, describeProblem } from "../core/syntax-check";
import {
  PLACEHOLDER,
  fillSecrets,
  planCapsmanMigration,
  planWifiMigration,
} from "../core/wifi-migration";
import type { WifiMigrationPlan } from "../core/wifi-migration";
import { legacyProjection, legacyRows, routerOSVersion } from "../core/routeros-v6";
import { combinedWifiTime } from "../core/wifi-access";
import { captureSnapshot } from "../snapshots/capture";
import { applyWritesSafely } from "../utils/safe-mode-apply";

/** Where saved plans go: `MIKROTIK_WIFI_MIGRATION_DIR`, or `~/.mikrotik-mcp/wifi-migrations`. */
export function migrationDir(): string {
  return (
    process.env.MIKROTIK_WIFI_MIGRATION_DIR || join(homedir(), ".mikrotik-mcp", "wifi-migrations")
  );
}
const fileOf = (device: string): string =>
  join(
    migrationDir(),
    `${device.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[.-]+/, "") || "device"}.json`,
  );

interface SavedPlan extends WifiMigrationPlan {
  device: string;
  savedAt: string;
}

// print as-value omits CAPsMAN conditions and even disabled on v6. Keep key material on-device.
async function migrationAccessRows(
  path: "/caps-man access-list" | "/interface wireless access-list",
  ctx: ToolContext,
) {
  const caps = path === "/caps-man access-list";
  const key = caps ? "private-passphrase" : "private-pre-shared-key";
  const fields = [
    ".id",
    "disabled",
    "mac-address",
    "interface",
    "signal-range",
    "allow-signal-out-of-range",
    "time",
    "ap-tx-limit",
    "client-tx-limit",
    "vlan-mode",
    "vlan-id",
    "comment",
    "has-client-key",
    "has-legacy-key",
    ...(caps
      ? [
          "action",
          "mac-address-mask",
          "client-to-client-forwarding",
          "ssid-regexp",
          "radius-accounting",
        ]
      : ["forwarding", "authentication"]),
  ];
  const cmd = new Cmd(
    `:foreach item in=[${path} find] do={ :local row [${path} get $item]; ` +
      `:set ($row->"has-client-key") ([:len [:tostr ($row->"${key}")]]>0); ` +
      ':set ($row->"has-legacy-key") (([:len [:tostr ($row->"private-key")]]>0) || ([:len [:tostr ($row->"management-protection-key")]]>0)); ' +
      `${legacyProjection(fields)} }; :put "done"`,
  );
  try {
    const raw = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
    if (!raw.endsWith("done")) return;
    const rows = legacyRows(raw.slice(0, -4), fields);
    if (
      rows.every(
        (row) =>
          /^\*[\da-f]+$/i.test(row[".id"] ?? "") &&
          ["disabled", "has-client-key", "has-legacy-key"].every((k) =>
            ["true", "false"].includes(row[k] ?? ""),
          ),
      )
    )
      return rows;
  } catch {
    // Never echo raw terminal output or save an incomplete access policy.
  }
}

/** Select the schedule syntax after a possible RouterOS upgrade. A v6 source needs a v7 target. */
async function accessCommands(plan: WifiMigrationPlan, device?: string) {
  const alternate = plan.combinedAccess;
  if (!alternate || !Object.keys(alternate).length) return plan.commands;
  const version = await routerOSVersion(device);
  return version?.major === 7 && combinedWifiTime(version)
    ? plan.commands.map((command) => alternate[command] ?? command)
    : plan.commands;
}

/** Hide a password in a command that is shown to a person or the model. */
const hide = (command: string): string =>
  command.replace(/(passphrase=)(?:"(?:[^"\\]|\\.)*"|\S+)/g, `$1«hidden»`);

export const wifiMigrationTools: ToolModule = [
  defineTool({
    name: "plan_wireless_to_wifi_migration",
    title: "Plan the Move From 'wireless' to 'wifi'",
    annotations: READ,
    description:
      "Plans the migration of a router from the legacy `wireless` package (`/interface wireless`) " +
      "to the new `wifi` driver (`/interface wifi`, formerly wifiwave2). It reads the wireless " +
      "interfaces, their security profiles and the access list, and returns the equivalent " +
      "`/interface wifi` commands with every setting translated to its new name (ssid, mode, " +
      "band, channel width, frequency, country, hidden SSID, client isolation, VLAN, WPS, " +
      "authentication types, virtual APs, access-list entries). It also reads a legacy CAPsMAN " +
      "(`/caps-man`: security, channel, datapath, configuration, access list, provisioning, the manager and " +
      "the CAP setting) and returns the commands for the wifi CAPsMAN. It lists BLOCKERS that the " +
      "new driver cannot do (Nv2 or Nstreme links, WDS, modes with no equivalent, legacy CAPs " +
      "under a wifi manager) and notes for a person. It changes NOTHING on the router and keeps " +
      "access keys on the router. The plan uses CHANGE-ME placeholders for passwords. With " +
      "`save=true` the plan is also stored on the MCP host, which you MUST do before the package " +
      "is changed: afterwards the legacy menus are gone and cannot be read. The move is then: " +
      "install the new package, reboot, `apply_wireless_to_wifi_migration`. Fails with a clear " +
      "message when the router has no `wireless` menu.",
    inputSchema: {
      save: z
        .boolean()
        .default(false)
        .describe("Store the plan on the MCP host for apply_wireless_to_wifi_migration"),
    },
    async handler(a, ctx) {
      const read = async (command: string): Promise<string> =>
        executeMikrotikCommand(command, ctx).catch((error: unknown) => String(error));
      const rows = async (command: string): Promise<Record<string, string>[]> => {
        const out = await read(command);
        return looksLikeError(out) || commandUnsupported(out) ? [] : parseRecords(out).rows;
      };
      const values = async (command: string): Promise<Record<string, string>> => {
        const out = await read(command);
        return looksLikeError(out) || commandUnsupported(out) ? {} : parseKeyValues(out);
      };
      const interfacesOut = await read("/interface wireless print detail");
      if (commandUnsupported(interfacesOut) || looksLikeError(interfacesOut))
        return {
          text: "This router has no legacy `/interface wireless` menu, so there is nothing to migrate. It may already use `wifi`.",
          isError: false,
        };
      const interfaces = parseRecords(interfacesOut).rows;
      const localRules = await migrationAccessRows("/interface wireless access-list", ctx);
      const managedRules = await migrationAccessRows("/caps-man access-list", ctx);
      if (!localRules || !managedRules)
        return {
          text: `Cannot read the complete ${!localRules ? "Wireless" : "CAPsMAN"} access list. No migration plan was saved.`,
          isError: true,
        };
      const radios = planWifiMigration(
        interfaces,
        await rows("/interface wireless security-profiles print detail"),
        localRules,
      );
      const caps = planCapsmanMigration({
        accessList: managedRules,
        manager: await values("/caps-man manager print"),
        cap: await values("/interface wireless cap print"),
        configurations: await rows("/caps-man configuration print detail"),
        securities: await rows("/caps-man security print detail"),
        channels: await rows("/caps-man channel print detail"),
        datapaths: await rows("/caps-man datapath print detail"),
        provisioning: await rows("/caps-man provisioning print detail"),
      });
      // CAPsMAN profiles first: a radio or a provisioning rule may refer to them.
      const plan: WifiMigrationPlan = {
        commands: [...caps.commands, ...radios.commands],
        secretFor: [...caps.secretFor, ...radios.secretFor],
        blockers: [...radios.blockers, ...caps.blockers],
        combinedAccess: { ...caps.combinedAccess, ...radios.combinedAccess },
        notes: Array.from(new Set([...radios.notes, ...caps.notes])),
      };
      if (managedRules.length && localRules.length)
        plan.blockers.push(
          "CAPsMAN rules precede Wireless rules in one first-match WiFi access list. Review interface scope and order before applying.",
        );
      const profiles = new Set(
        plan.secretFor.filter(
          (_, i) => !plan.commands[i]?.startsWith("/interface wifi access-list add "),
        ),
      );
      if (
        plan.secretFor.some(
          (key, i) =>
            key &&
            profiles.has(key) &&
            plan.commands[i]?.startsWith("/interface wifi access-list add "),
        )
      )
        return {
          text: "A security profile name conflicts with a client key reference. Rename the profile before saving.",
          isError: true,
        };
      if (plan.commands.length === 0 && plan.blockers.length === 0)
        return "The `wireless` package is installed, but this router has no wireless interface and no CAPsMAN configuration. Nothing to migrate.";

      const device = resolveDeviceName(ctx.device);
      const saved: string[] = [];
      if (a.save) {
        mkdirSync(migrationDir(), { recursive: true });
        const body: SavedPlan = { ...plan, device, savedAt: new Date().toISOString() };
        writeFileSync(fileOf(device), `${JSON.stringify(body, null, 2)}\n`);
        saved.push(
          "",
          `Plan saved: ${fileOf(device)}`,
          "After the package change and the reboot: apply_wireless_to_wifi_migration.",
        );
      }
      const secrets = Array.from(new Set(plan.secretFor.filter(Boolean)));
      const preview = await accessCommands(plan, ctx.device);
      return [
        `WIRELESS TO WIFI — plan for ${interfaces.length} interface(s)` +
          `${caps.commands.length > 0 ? ` and CAPsMAN (${caps.commands.length} command(s))` : ""}. Nothing was changed.`,
        "",
        plan.blockers.length > 0
          ? `BLOCKERS (${plan.blockers.length}) — resolve these first:\n${plan.blockers.map((b) => `  - ${b}`).join("\n")}`
          : "No blocker found.",
        "",
        "Commands for the new driver:",
        ...preview.map((command) => `  ${command}`),
        "",
        secrets.length > 0
          ? `Passwords needed at apply time, one for each of: ${secrets.join(", ")}`
          : "No password is needed.",
        "",
        "Notes:",
        ...plan.notes.map((note) => `  - ${note}`),
        ...saved,
        ...(a.save ? [] : ["", "Not saved. Pass save=true before you change the package."]),
      ].join("\n");
    },
  }),

  defineTool({
    name: "apply_wireless_to_wifi_migration",
    title: "Apply a Saved 'wireless' to 'wifi' Plan",
    annotations: WRITE,
    description:
      "Applies the plan that `plan_wireless_to_wifi_migration save=true` stored for this router, " +
      "AFTER you installed the new `wifi` package and rebooted. It refuses to run while the " +
      "router still has no `/interface wifi` menu. Wi-Fi passwords do not pass through this " +
      "call: `passwords_from` maps each security profile or client key ID to a secret reference " +
      "(`env:NAME`, `file:/path` or `keyring:service/account`), which the server reads on the " +
      "host. A profile with no reference stops the run. A plan with blockers is refused unless " +
      "`ignore_blockers=true`. DEFAULTS TO A DRY RUN (`apply=false`) that shows the commands with " +
      "passwords hidden. Every command is first parsed on the router; if one is not valid, " +
      "nothing is written. Applying takes a config snapshot and writes in Safe Mode, so a " +
      "setting that cuts your connection is rolled back. Wireless clients reconnect when the " +
      "radios are configured. It does not install a package, does not reboot, and does not " +
      "change bridge ports, DHCP or firewall rules that still name the old interfaces.",
    inputSchema: {
      passwords_from: z
        .record(z.string(), z.string().regex(SECRET_REF))
        .default({})
        .describe(
          "Secret references for each security profile name and acl:source:id shown in the plan",
        ),
      ignore_blockers: z.boolean().default(false),
      apply: z.boolean().default(false).describe("false = show the commands; true = apply"),
    },
    async handler(a, ctx) {
      const device = resolveDeviceName(ctx.device);
      let plan: SavedPlan;
      try {
        plan = JSON.parse(readFileSync(fileOf(device), "utf8")) as SavedPlan;
      } catch {
        return `No saved plan for '${device}'. It is made with plan_wireless_to_wifi_migration save=true, before the package is changed.`;
      }
      const noMenu = await checkSyntax("/interface wifi print", ctx);
      if (noMenu)
        return `Not applied: '${device}' has no /interface wifi menu yet (${describeProblem(noMenu)}). Install the wifi package and reboot first.`;
      if (plan.blockers.length > 0 && !a.ignore_blockers)
        return `Not applied: the plan has ${plan.blockers.length} blocker(s). Resolve them, or pass ignore_blockers=true.\n${plan.blockers.map((b) => `  - ${b}`).join("\n")}`;

      const secrets: Record<string, string> = Object.create(null);
      for (const [profile, reference] of Object.entries(a.passwords_from as Record<string, string>))
        try {
          secrets[profile] = resolveSecret(reference);
        } catch (error) {
          return `Not applied: the password of '${profile}' could not be read: ${error instanceof Error ? error.message : String(error)}`;
        }
      // Resolve the target again after the package change, which can include a firmware upgrade.
      plan.commands = await accessCommands(plan, ctx.device);
      for (const [i, key] of plan.secretFor.entries()) {
        if (
          key &&
          plan.commands[i]?.startsWith("/interface wifi access-list add ") &&
          secrets[key] !== undefined &&
          !/^[ -~]{8,63}$/.test(secrets[key])
        )
          return `Not applied: '${key}' needs a client passphrase of 8 to 63 printable ASCII characters.`;
      }
      const { commands, missing } = fillSecrets(plan, secrets);
      if (missing.length > 0)
        return `Not applied: no password reference for: ${missing.join(", ")}. Add each to passwords_from.`;
      if (commands.some((command) => command.includes(PLACEHOLDER)))
        return `Not applied: a ${PLACEHOLDER} placeholder is left in the plan.`;

      for (const command of commands) {
        const problem = await checkSyntax(command, ctx);
        if (problem)
          return {
            text: `Nothing was written: this router does not accept "${hide(command)}": ${describeProblem(problem)}.`,
            isError: true,
          };
      }
      const preview = commands.map((command) => `  ${hide(command)}`).join("\n");
      if (!a.apply)
        return `DRY RUN — ${commands.length} command(s) from the plan of ${plan.savedAt}. Every command is valid on this router. Set apply=true to apply.\n\n${preview}`;

      const snapshotId = await captureSnapshot(ctx, "pre-wifi-migration");
      const outcome = await applyWritesSafely(ctx, device, commands, {
        allowDirectFallback: false,
      });
      return [
        `WIFI MIGRATION — snapshot=${snapshotId}  safe-mode=${outcome.safeMode}`,
        `Applied ${outcome.applied}/${outcome.total} command(s).`,
        ...(outcome.error ? [`FAILED: ${outcome.error}`] : []),
        "",
        preview,
        "",
        "Next: point bridge ports, the DHCP server and firewall rules at the new interface names.",
      ].join("\n");
    },
  }),
];
