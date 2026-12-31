/**
 * Firmware Lifecycle Manager — `firmware_check`, `firmware_stage`,
 * `firmware_upgrade`, `firmware_status`.
 *
 * Zero-touch RouterOS upgrade pipeline: discover available releases, compare
 * against running versions, stage packages, capture pre-upgrade health
 * snapshots, execute upgrades (with optional maintenance-window scheduling),
 * and verify post-upgrade health after reconnecting.
 */
import { packageUpdateChannel } from "../core/schema";
import {
  checkUpdates,
  ignoreMissing,
  packageCommand,
  unverifiedUpdateCheck,
  transferOptions,
  applyProgress,
  progressResult,
  rejectedProgress,
} from "./_update-check";
import { packageProgressFields } from "../core/routeros-menus";
import { hasMonitorOptions } from "./_monitor";
import { schedulerDate } from "./scheduler";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { createContext } from "../core/context";
import type { ToolContext } from "../core/context";
import {
  assessUpgradeReadiness,
  renderFleetFirmwareCheck,
  renderFirmwareStatus,
  renderHealthSnapshot,
  renderReadiness,
} from "../core/firmware-lifecycle";
import type {
  FirmwareState,
  HealthSnapshot,
  PackageInfo,
  RouterboardInfo,
  UpdateInfo,
} from "../core/firmware-lifecycle";
import { DANGEROUS, READ, WRITE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { listDevices, resolveDeviceName } from "../core/runtime";
import { invalidateCapabilities } from "../core/capability-cache";
import { Cmd, isEmpty, looksLikeError, quoted } from "../core/routeros";
import { parseKeyValues, parseRecords, parseRouterosDate } from "../core/routeros-parse";
import { safe } from "../utils/safe-exec";
import { isRouterOS6 } from "../core/routeros-v6";
import { inspectArguments } from "./_checked-write";
import { diagnosticPath, canWriteDiagnostic, writeDiagnosticFile } from "./_diagnostic-file";

const packageOptions = {
  ...transferOptions,
  ignore_missing: ignoreMissing,
  file: diagnosticPath
    .optional()
    .describe(
      "Save one immediate progress sample on the router as a private .txt file. Verify the outcome with firmware_status.",
    ),
  append: z
    .boolean()
    .optional()
    .describe("Append to an existing .txt file instead of creating a new file."),
  confirm_file: z
    .string()
    .optional()
    .describe("Repeat file exactly. For append add a space and append."),
};

/** Validate file output before other changes, then defer the single write until update checks pass. */
async function prepareTransfer(
  cmd: Cmd,
  verb: "download" | "install",
  a: z.infer<z.ZodObject<typeof packageOptions>>,
  ctx: ToolContext,
) {
  const { file, append = false } = a;
  if (!file) {
    if (a.append !== undefined || a.confirm_file !== undefined)
      return "Error: append and confirm_file require file.";
    return applyProgress(cmd, a);
  }
  if (a.confirm_file !== file + (append ? " append" : ""))
    return "Error: Confirm the exact progress filename and append mode.";
  if (a.duration || a.interval || a.once === false || a.as_value)
    return "Error: A progress file requires one text sample.";
  const invalid = applyProgress(cmd, { ...a, once: true });
  if (invalid) return invalid;
  const action = `/system/package/update/${verb}`;
  const legacy = await isRouterOS6(ctx);
  const fields = legacy
    ? new Set(["file", "append", "once", "without-paging"])
    : await inspectArguments(action, ctx, true).catch(() => undefined);
  const required = [
    "file",
    "once",
    append && "append",
    a.proplist && "proplist",
    a.freeze_frame_interval && "freeze-frame-interval",
    a.without_paging && "without-paging",
  ];
  if (required.some((key) => key && !fields?.has(key)))
    return "Error: Package progress file options unavailable. No transfer started.";
  if (!(await canWriteDiagnostic(file, append, ctx)))
    return "Error: Check the progress file directory and mode. No transfer started.";
  cmd.set("file", file).raw(append ? "append" : undefined);
  return async () => {
    const result = await writeDiagnosticFile(cmd, ctx, {
      file,
      append,
      action,
      legacy,
      checks: [],
    });
    return `${result} Package completion unconfirmed. Verify firmware_status before retrying.`;
  };
}

/** Parse `/system package print` into PackageInfo[]. */
function parsePackages(raw: string): PackageInfo[] {
  if (!raw) return [];
  const rows = parseRecords(raw).rows;
  return rows.map((r) => ({
    name: r.name ?? "",
    version: r.version ?? "",
    disabled: (r.flags ?? "").includes("X") || r.disabled === "true",
  }));
}

/** Parse `/system routerboard print` into RouterboardInfo. */
function parseRouterboard(raw: string): RouterboardInfo | null {
  if (!raw) return null;
  const kv = parseKeyValues(raw);
  if (!kv["current-firmware"] && !kv.model) return null;
  const cur = kv["current-firmware"] ?? "";
  const upg = kv["upgrade-firmware"] ?? "";
  return {
    model: kv.model ?? "",
    serialNumber: kv["serial-number"] ?? "",
    currentFirmware: cur,
    upgradeFirmware: upg,
    firmwareUpgradeAvailable: !!upg && upg !== cur,
  };
}

/** Parse `/system package update print` into UpdateInfo. */
function parseUpdateInfo(raw: string): UpdateInfo | null {
  if (!raw) return null;
  const kv = parseKeyValues(raw);
  const installed = kv["installed-version"] ?? "";
  const latest = kv["latest-version"] ?? "";
  const status = (kv.status ?? "").toLowerCase();
  // A "once" check can return while the channel is still being queried.
  if (
    !installed ||
    !latest ||
    !kv.channel ||
    rejectedProgress(raw) ||
    !(
      installed === latest
        ? /already up[ -]to[ -]date|already running the latest/i
        : /^(?:new version is available|downloaded)\b/i
    ).test(status)
  )
    return null;
  return {
    channel: kv.channel,
    installedVersion: installed,
    latestVersion: latest,
    updateAvailable: latest !== installed,
  };
}

/** Require a fresh channel result before presenting a version or requesting packages. */
async function freshUpdate(ctx: ToolContext) {
  const check = await checkUpdates(ctx);
  if (looksLikeError(check) || unverifiedUpdateCheck(check) || !/^\s*status:\s*\S/im.test(check))
    return null;
  return parseUpdateInfo(check);
}

/** Fetch full firmware state from a device. */
async function fetchFirmwareState(ctx: ToolContext, checked?: UpdateInfo): Promise<FirmwareState> {
  const [resourceRaw, packagesRaw, routerboardRaw, updateInfo] = await Promise.all([
    safe("/system resource print", ctx),
    safe("/system package print detail", ctx),
    safe("/system routerboard print", ctx),
    checked ?? safe("/system package update print", ctx).then(parseUpdateInfo),
  ]);

  const res = parseKeyValues(resourceRaw);

  return {
    rosVersion: res.version ?? "",
    architecture: res["architecture-name"] ?? res.architecture ?? "",
    boardName: res["board-name"] ?? "",
    uptime: res.uptime ?? "",
    cpuLoad: res["cpu-load"] ?? "",
    freeMemory: res["free-memory"] ?? "",
    totalMemory: res["total-memory"] ?? "",
    packages: parsePackages(packagesRaw),
    routerboard: parseRouterboard(routerboardRaw),
    updateInfo,
  };
}

/** Capture a health snapshot for pre/post upgrade comparison. */
async function captureHealthSnapshot(ctx: ToolContext): Promise<HealthSnapshot> {
  const [resourceRaw, healthRaw, routesRaw, interfacesRaw, pppRaw, dhcpRaw] = await Promise.all([
    safe("/system resource print", ctx),
    safe("/system health print", ctx),
    safe("/ip route print count-only", ctx),
    safe("/interface print detail", ctx),
    safe("/ppp active print count-only", ctx),
    safe("/ip dhcp-server lease print count-only where status=bound", ctx),
  ]);

  const res = parseKeyValues(resourceRaw);

  // Count active interfaces
  const ifRows = interfacesRaw ? parseRecords(interfacesRaw).rows : [];
  const running = ifRows.filter(
    (r) => (r.flags ?? "").includes("R") || r.running === "true",
  ).length;

  return {
    timestamp: new Date().toISOString(),
    version: res.version ?? "",
    uptime: res.uptime ?? "",
    cpuLoad: res["cpu-load"] ?? "",
    freeMemory: res["free-memory"] ?? "",
    totalMemory: res["total-memory"] ?? "",
    routeCount: Number.parseInt(routesRaw.trim(), 10) || 0,
    activeInterfaces: running,
    totalInterfaces: ifRows.length,
    healthSensors: healthRaw || "No sensors available",
    pppSessions: Number.parseInt(pppRaw.trim(), 10) || 0,
    dhcpLeases: Number.parseInt(dhcpRaw.trim(), 10) || 0,
  };
}

// ── Tools ───────────────────────────────────────────────────────────────────

export const firmwareLifecycleTools: ToolModule = [
  // ── firmware_check ────────────────────────────────────────────────────
  defineTool({
    name: "firmware_check",
    title: "Check Firmware Updates",
    annotations: READ,
    description:
      "Discover available RouterOS updates for a single device or the entire fleet. " +
      "Queries the configured update channel, compares installed vs. latest version, " +
      "flags outdated firmware, and assesses upgrade readiness (CPU, memory, version jump). " +
      "It reads only: it does not change the update channel (use configure_routeros_settings on /system/package/update to change it without staging packages). " +
      "Use `firmware_status` for detailed package/routerboard info; " +
      "use `firmware_stage` to download packages after confirming an update is available.",
    inputSchema: {
      fleet: z
        .boolean()
        .default(false)
        .describe("Check all configured devices instead of just one."),
      devices: z
        .array(z.string())
        .optional()
        .describe("Specific device names to check (fleet mode). Omit to check all."),
    },
    async handler(a, ctx) {
      // Single-device mode
      if (!a.fleet) {
        const device = resolveDeviceName(ctx.device);
        ctx.info(`Checking firmware updates on '${device}'`);

        const checked = await freshUpdate(ctx);
        if (!checked)
          return "Error: No verified update result. Check channel connectivity and try again.";

        const state = await fetchFirmwareState(ctx, checked);
        const readiness = assessUpgradeReadiness(state);
        const lines: string[] = [];
        lines.push(renderFirmwareStatus(state, device));
        lines.push("");
        lines.push(renderReadiness(readiness));
        return lines.join("\n");
      }

      // Fleet mode
      const all = listDevices();
      const targets = a.devices?.length ? a.devices : all.names;

      // Validate device names
      const unknown = targets.filter((d: string) => {
        try {
          resolveDeviceName(d);
          return false;
        } catch {
          return true;
        }
      });
      if (unknown.length) return `Unknown device(s): ${unknown.join(", ")}`;

      ctx.info(`Fleet firmware check: ${targets.length} device(s)`);

      const results: {
        name: string;
        state: FirmwareState | null;
        error?: string;
      }[] = [];

      for (const deviceName of targets) {
        const resolved = resolveDeviceName(deviceName);
        const dctx = createContext(undefined, deviceName);
        try {
          const checked = await freshUpdate(dctx);
          if (!checked) {
            results.push({ name: resolved, state: null, error: "No verified update result" });
            continue;
          }
          const state = await fetchFirmwareState(dctx, checked);
          results.push({ name: resolved, state });
        } catch (err) {
          results.push({
            name: resolved,
            state: null,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      return renderFleetFirmwareCheck(results);
    },
  }),

  // ── firmware_stage ────────────────────────────────────────────────────
  defineTool({
    name: "firmware_stage",
    title: "Stage Firmware Packages",
    annotations: WRITE,
    description:
      "Download and pre-stage RouterOS update packages on the device WITHOUT installing " +
      "or rebooting (`/system package update download`). " +
      "Use after `firmware_check` confirms an update is available. " +
      "Once staged, use `firmware_upgrade` to install during a maintenance window. " +
      "The download runs in the background on the device; re-run `firmware_status` to " +
      "verify the download completed. With progress options, return the requested sample instead of claiming packages are staged.",
    inputSchema: {
      ...packageOptions,
      channel: packageUpdateChannel
        .optional()
        .describe(
          "Set the update channel before downloading. Omit to keep the current channel. Development builds are experimental.",
        ),
    },
    async handler(a, ctx) {
      const device = resolveDeviceName(ctx.device);
      ctx.info(`Staging firmware on '${device}'`);
      const download = packageCommand("/system package update download", a.ignore_missing);
      const save = await prepareTransfer(download, "download", a, ctx);
      if (typeof save === "string") return save;

      if (a.channel) {
        const chResult = await executeMikrotikCommand(
          new Cmd("/system package update set").set("channel", a.channel).build(),
          ctx,
        );
        if (looksLikeError(chResult)) return `Failed to set channel: ${chResult}`;
      }

      const updateInfo = await freshUpdate(ctx);
      if (!updateInfo)
        return "Error: Update check failed. No verified update result. No packages requested.";
      // A concurrent channel change must not replace the version we just checked.
      const current = parseUpdateInfo(await safe("/system package update print", ctx));
      if (
        !current ||
        current.channel !== updateInfo.channel ||
        current.latestVersion !== updateInfo.latestVersion ||
        current.installedVersion !== updateInfo.installedVersion
      )
        return "Error: No verified update result. Channel or version changed. No packages requested.";
      if (a.channel && updateInfo.channel !== a.channel)
        return "Error: Requested update channel was not confirmed. No packages requested.";
      if (!updateInfo.updateAvailable) {
        return (
          `No update available on '${device}'.\n` +
          `Installed: ${updateInfo?.installedVersion ?? "unknown"}\n` +
          `Latest:    ${updateInfo?.latestVersion ?? "unknown"}\n` +
          `Channel:   ${updateInfo?.channel ?? "unknown"}\n\n` +
          "The device is already running the latest version on this channel."
        );
      }

      if (save) return save();
      const dlResult = await executeMikrotikCommand(
        a.as_value ? download.jsonResult(true) : download.build(),
        ctx,
      ).catch(() => undefined);
      const failure =
        "Error: Failed to download update packages or verify progress. Inspect firmware_status before retrying.";
      if (dlResult === undefined || looksLikeError(dlResult) || rejectedProgress(dlResult))
        return failure;
      if (hasMonitorOptions(a))
        return progressResult(dlResult, a, "status", failure, packageProgressFields.split(" "));

      // Verify download status
      const postRaw = await safe("/system package update print", ctx);
      const postStatus = parseKeyValues(postRaw);
      if (
        rejectedProgress(postRaw) ||
        !/^downloaded\b/i.test(postStatus.status ?? "") ||
        postStatus.channel !== updateInfo.channel ||
        postStatus["installed-version"] !== updateInfo.installedVersion ||
        postStatus["latest-version"] !== updateInfo.latestVersion
      )
        return "Error: Package download was not confirmed. Inspect firmware_status before installing.";

      const lines: string[] = [];
      lines.push(`FIRMWARE STAGED — ${device}`);
      lines.push("");
      lines.push(`  Channel:     ${updateInfo.channel}`);
      lines.push(`  Current:     ${updateInfo.installedVersion}`);
      lines.push(`  Staged:      ${updateInfo.latestVersion}`);
      lines.push(`  Status:      ${postStatus.status ?? "downloaded"}`);
      lines.push("");
      lines.push("Packages downloaded. Use `firmware_upgrade` to install (device will reboot).");
      lines.push(
        "To schedule the upgrade for a maintenance window, use `firmware_upgrade` with " +
          "`schedule_time`.",
      );

      return lines.join("\n");
    },
  }),

  // ── firmware_upgrade ──────────────────────────────────────────────────
  defineTool({
    name: "firmware_upgrade",
    title: "Upgrade Firmware",
    annotations: DANGEROUS,
    description:
      "Execute the RouterOS upgrade pipeline on a device. Takes a pre-upgrade health " +
      "snapshot, installs staged packages (device reboots automatically), and optionally " +
      "schedules the upgrade for a future maintenance window. " +
      "Prepare backups and independent recovery first. Progress samples are for immediate installs only and do not verify reboot. " +
      "Use `firmware_check` first to verify an update is available, and `firmware_stage` " +
      "to pre-download packages. After the device reboots, use `firmware_status` to " +
      "verify the upgrade and run the post-upgrade health comparison. " +
      "Requires `confirm=true`. Expect downtime. Verify the target version after reconnecting.",
    inputSchema: {
      confirm: z.boolean().describe("Must be true to execute the upgrade. Device will reboot."),
      ...packageOptions,
      schedule_time: z.iso
        .time({ precision: 0 })
        .optional()
        .describe(
          "Schedule the upgrade for a future time instead of immediate execution. " +
            "Format: HH:MM:SS (e.g. '03:00:00' for 3 AM). The device will reboot at this time.",
        ),
      schedule_date: z
        .string()
        .refine(schedulerDate, "Use a valid calendar date from 1970-01-01 through 2106-02-07.")
        .optional()
        .describe(
          "Requires schedule_time. Use YYYY-MM-DD or mmm/DD/YYYY. " +
            "Omit to use today (or the next occurrence of schedule_time).",
        ),
      upgrade_routerboard: z
        .boolean()
        .default(false)
        .describe(
          "Request a RouterBOARD firmware upgrade before starting the RouterOS installation. Verify both versions after reboot.",
        ),
      capture_health: z
        .boolean()
        .default(true)
        .describe("Capture a pre-upgrade health snapshot for later comparison."),
    },
    async handler(a, ctx) {
      if (!a.confirm)
        return "Upgrade not confirmed. Pass confirm=true to proceed. The device WILL reboot.";

      const device = resolveDeviceName(ctx.device);
      ctx.info(`Firmware upgrade on '${device}'`);

      if (a.schedule_date !== undefined && !a.schedule_time)
        return "Error: schedule_date requires schedule_time. No immediate installation requested.";
      if (a.schedule_time && (hasMonitorOptions(a) || a.file))
        return "Error: Scheduled installs cannot return progress. Omit sampling options.";
      const installCommand = packageCommand("/system package update install", a.ignore_missing);
      const save = await prepareTransfer(installCommand, "install", a, ctx);
      if (typeof save === "string") return save;
      // Verify update is available
      const updateRaw = await safe("/system package update print", ctx);
      const updateInfo = parseUpdateInfo(updateRaw);

      if (!updateInfo)
        return "Error: No verified update result. Check the update channel and run firmware_check again.";
      if (!updateInfo.updateAvailable) {
        return (
          `No update available on '${device}'. ` +
          `Run \`firmware_check\` or \`firmware_stage\` first.\n` +
          `Installed: ${updateInfo?.installedVersion ?? "unknown"}\n` +
          `Latest:    ${updateInfo?.latestVersion ?? "unknown"}`
        );
      }

      const lines: string[] = [];

      // Pre-upgrade health snapshot
      let preSnapshot: HealthSnapshot | null = null;
      if (a.capture_health) {
        ctx.info("Capturing pre-upgrade health snapshot");
        preSnapshot = await captureHealthSnapshot(ctx);
        lines.push(renderHealthSnapshot(preSnapshot, "PRE-UPGRADE HEALTH SNAPSHOT"));
        lines.push("");
      }

      // Scheduled upgrade
      if (a.schedule_time) {
        ctx.info(`Scheduling upgrade for ${a.schedule_time}`);
        const schedulerName = "mcp-firmware-upgrade";

        // Build the upgrade script
        let script = installCommand.build();
        if (a.upgrade_routerboard) {
          script = `:delay 3s; /system routerboard upgrade; :delay 2s; ${script}`;
        }

        const schedule = new Cmd("/system scheduler print count-only where").set(
          "name",
          schedulerName,
        );
        if ((await executeMikrotikCommand(schedule.build(), ctx)).trim() !== "0")
          return "Error: Cannot confirm a free upgrade schedule name. Review mcp-firmware-upgrade before scheduling.";

        const clock = await safe(
          ':put ([/system clock get date]." ".[/system clock get time])',
          ctx,
        );
        const now = parseRouterosDate(clock);
        if (now === null) return "Error: Cannot verify the router clock. No upgrade scheduled.";
        const day = a.schedule_date
          ? schedulerDate(a.schedule_date)
          : new Date(now).toISOString().slice(0, 10);
        if (!day) return "Error: Invalid upgrade date.";
        let target = parseRouterosDate(`${day} ${a.schedule_time}`);
        if (target === null || (a.schedule_date && target <= now))
          return "Error: Choose a future maintenance window on the router clock.";
        if (target <= now) target += 86400000;
        const expected = new Date(target).toISOString().slice(0, 19).replace("T", " ");

        // A stored start-date can be correct even when next-run wraps to an earlier year.
        const cmd = new Cmd("/system scheduler add")
          .set("name", schedulerName)
          .set("on-event", ":put 0")
          .set("start-time", a.schedule_time)
          .set("start-date", expected.slice(0, 10))
          .set("interval", "0")
          .set("policy", "ftp,reboot,read,write,policy,test,password,sniff,sensitive,romon")
          .set(
            "comment",
            `MCP firmware upgrade: ${updateInfo.installedVersion} -> ${updateInfo.latestVersion}`,
          )
          .build();

        const nextRun = `[:tostr [/system scheduler get $slot next-run]]=${quoted(expected)}`;
        const attach = new Cmd("/system scheduler set $slot").set("on-event", script);
        const scheduleCommand = new Cmd(`:local slot [${cmd}];`)
          .raw(`:if (${nextRun}) do={ ${attach.build()} };`)
          .raw(
            `:if ((${nextRun}) && ([/system scheduler get $slot on-event]=${quoted(script)})) do={ :put "scheduled" } else={ /system scheduler remove $slot; :put "mismatch" }`,
          );
        const schResult = await safe(scheduleCommand.build(), ctx);
        if (schResult.trim() !== "scheduled")
          return "Error: Failed to schedule the verified window. Inspect mcp-firmware-upgrade before retrying.";
        lines.push(`FIRMWARE UPGRADE SCHEDULED — ${device}`);
        lines.push("");
        lines.push(`  Upgrade:     ${updateInfo.installedVersion} → ${updateInfo.latestVersion}`);
        lines.push(`  Channel:     ${updateInfo.channel}`);
        lines.push(`  Scheduled:   ${expected} (router clock)`);
        lines.push(`  Scheduler:   ${schedulerName}`);
        if (a.upgrade_routerboard) {
          lines.push(`  RouterBOARD: Will also upgrade board firmware`);
        }
        lines.push("");
        lines.push("The upgrade is scheduled. Verify the installed version after reboot.");
        lines.push("To cancel: remove the scheduler entry named 'mcp-firmware-upgrade'.");
        lines.push("After reboot: use `firmware_status` with `post_check=true` to verify health.");

        return lines.join("\n");
      }

      // Immediate upgrade
      lines.push(`FIRMWARE UPGRADE — ${device}`);
      lines.push("");
      lines.push(`  Current:     ${updateInfo.installedVersion}`);
      lines.push(`  Target:      ${updateInfo.latestVersion}`);
      lines.push(`  Channel:     ${updateInfo.channel}`);
      lines.push("");

      if (a.upgrade_routerboard) {
        ctx.info("Upgrading RouterBOARD firmware first");
        const rbResult = await executeMikrotikCommand("/system routerboard upgrade", ctx);
        if (looksLikeError(rbResult)) {
          lines.push(`  RouterBOARD upgrade warning: ${rbResult}`);
        } else {
          lines.push("  RouterBOARD firmware queued for upgrade on next boot.");
        }
        lines.push("");
      }

      // Execute the upgrade — this triggers a reboot
      ctx.info("Installing firmware update (device will reboot)");
      if (save) {
        const result = await save();
        invalidateCapabilities(ctx.device);
        return result;
      }
      const install = await executeMikrotikCommand(
        a.as_value ? installCommand.jsonResult(true) : installCommand.build(),
        ctx,
      ).catch(() => undefined);
      if (install === undefined) {
        invalidateCapabilities(ctx.device);
        return "Error: Installation outcome unknown. Reconnect and verify firmware_status before retrying.";
      }
      if (looksLikeError(install) || rejectedProgress(install))
        return "Error: RouterOS rejected the package installation. Inspect firmware_status before retrying.";

      // The version, and possibly the package set, are about to change — drop
      // the cached capability probe so the next call reprobes rather than gating
      // on facts from the previous firmware.
      invalidateCapabilities(ctx.device);

      if (hasMonitorOptions(a))
        return progressResult(
          install,
          a,
          "status",
          "Error: Installation progress unconfirmed. Reconnect and verify firmware_status before retrying.",
          packageProgressFields.split(" "),
        );
      lines.push("  UPGRADE INITIATED — reboot and installed version are unconfirmed.");
      lines.push("");
      lines.push("  After the device comes back online:");
      lines.push("  1. Run `firmware_status` to verify the new version");
      lines.push("  2. Run `firmware_status` with `post_check=true` to compare health");

      return lines.join("\n");
    },
  }),

  // ── firmware_status ───────────────────────────────────────────────────
  defineTool({
    name: "firmware_status",
    title: "Firmware Status & Health Check",
    annotations: READ,
    description:
      "Show detailed firmware status for a device: RouterOS version, architecture, " +
      "installed packages, RouterBOARD firmware, update channel status, and upgrade " +
      "readiness assessment. " +
      "Set `post_check=true` after an upgrade to capture a post-upgrade health snapshot " +
      "and compare it against the pre-upgrade baseline — verifying routes, interfaces, " +
      "sessions, and system resources came back healthy. " +
      "For fleet-wide status use `firmware_check` with `fleet=true`.",
    inputSchema: {
      post_check: z
        .boolean()
        .default(false)
        .describe(
          "Capture a health snapshot and compare against the pre-upgrade baseline. " +
            "Use after an upgrade to verify the device came back healthy.",
        ),
      pre_snapshot_version: z
        .string()
        .optional()
        .describe(
          "The version that was running before the upgrade (for comparison context). " +
            "If not provided, the post-check captures the snapshot without comparison.",
        ),
    },
    async handler(a, ctx) {
      const device = resolveDeviceName(ctx.device);
      ctx.info(`Firmware status on '${device}'`);

      const state = await fetchFirmwareState(ctx);
      const lines: string[] = [];

      lines.push(renderFirmwareStatus(state, device));
      lines.push("");

      // Readiness assessment
      const readiness = assessUpgradeReadiness(state);
      lines.push(renderReadiness(readiness));

      // Post-upgrade health check
      if (a.post_check) {
        lines.push("");
        ctx.info("Capturing post-upgrade health snapshot");
        const postSnap = await captureHealthSnapshot(ctx);
        lines.push(renderHealthSnapshot(postSnap, "POST-UPGRADE HEALTH SNAPSHOT"));

        // If we know the pre-upgrade version, note the version change
        if (a.pre_snapshot_version && a.pre_snapshot_version !== postSnap.version) {
          lines.push("");
          lines.push(`Version upgraded: ${a.pre_snapshot_version} → ${postSnap.version}`);
        }
      }

      // Check for pending routerboard upgrade
      if (state.routerboard?.firmwareUpgradeAvailable) {
        lines.push("");
        lines.push("NOTE: RouterBOARD firmware upgrade available.");
        lines.push(
          `  Current: ${state.routerboard.currentFirmware}  →  Available: ${state.routerboard.upgradeFirmware}`,
        );
        lines.push("  Use `firmware_upgrade` with `upgrade_routerboard=true` to include it.");
      }

      // Check for pending scheduled upgrade
      const schedRaw = await safe(
        '/system scheduler print detail where name="mcp-firmware-upgrade"',
        ctx,
      );
      if (schedRaw && !isEmpty(schedRaw)) {
        lines.push("");
        lines.push("PENDING SCHEDULED UPGRADE:");
        lines.push(schedRaw);
      }

      return lines.join("\n");
    },
  }),
];
