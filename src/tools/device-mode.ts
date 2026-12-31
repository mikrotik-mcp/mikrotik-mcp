/** RouterOS device-mode capabilities; updates require physical confirmation. */
import { z } from "zod";
import { wholeSecondTimer } from "../core/schema";
import { hasMonitorOptions } from "./_monitor";
import { progressOptions, applyProgress, applyFileProgress, progressResult } from "./_update-check";
import {
  confirmedLogOptions,
  progressLogError,
  progressFileCommand,
  readFileProgress,
} from "./_diagnostic-file";
import { executeMikrotikCommand } from "../core/connector";
import { DANGEROUS, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError } from "../core/routeros";

/** A job can stay active for a counter reset even when no feature change is possible. */
function guardAttempts(cmd: Cmd) {
  return new Cmd(':if ([/system device-mode get attempt-count]>=3) do={ :put "limit" } else={')
    .raw(cmd.build())
    .raw("}")
    .build();
}

const limit =
  "Error: Device-mode attempt limit reached. Inspect get_device_mode before further action.";

export const deviceModeTools: ToolModule = [
  defineTool({
    name: "get_device_mode",
    title: "Get RouterOS Device Mode",
    annotations: READ,
    description:
      "Read `/system device-mode print` to see which restricted RouterOS features are available and whether physical confirmation is pending.",
    async handler(_a, ctx) {
      const result = await executeMikrotikCommand("/system device-mode print", ctx);
      return isEmpty(result) ? "Device mode unavailable on this RouterOS version." : result;
    },
  }),
  defineTool({
    name: "update_device_mode_features",
    title: "Request Device Mode Feature Update",
    annotations: DANGEROUS,
    description:
      "Request a device-mode feature or mode setting. Changing mode replaces per-feature overrides. Inspect get_device_mode first. Clearing flagged requires a security audit. Updates consume limited attempts and can cancel a previous request. Omit progress options for a pending job. Sampling or logging can end the request early. Never power cycle based on a sample alone. Read back after physical confirmation.",
    inputSchema: {
      ...progressOptions,
      once: progressOptions.once.describe("One sample can end the request and consume an attempt."),
      ...confirmedLogOptions,
      progress_file: confirmedLogOptions.progress_file.describe(
        "Private .txt sample. Can end the request immediately even with duration. Confirm with confirm_file.",
      ),
      mode: z
        .enum(["home", "basic", "advanced", "rose"])
        .optional()
        .describe(
          "Changes the entire mode and resets prior per-feature overrides; include any overrides to keep in this request.",
        ),
      scheduler: z.boolean().optional(),
      socks: z.boolean().optional(),
      fetch: z.boolean().optional(),
      pptp: z.boolean().optional(),
      l2tp: z.boolean().optional(),
      bandwidth_test: z.boolean().optional(),
      traffic_gen: z.boolean().optional(),
      sniffer: z.boolean().optional(),
      ipsec: z.boolean().optional(),
      romon: z.boolean().optional(),
      proxy: z.boolean().optional(),
      hotspot: z.boolean().optional(),
      smb: z.boolean().optional(),
      email: z.boolean().optional(),
      zerotier: z.boolean().optional(),
      container: z.boolean().optional(),
      install_any_version: z.boolean().optional(),
      partitions: z.boolean().optional(),
      routerboard: z.boolean().optional(),
      activation_timeout: wholeSecondTimer("5m", 10, 86400)
        .optional()
        .describe(
          "Physical confirmation window, 10 seconds to 1 day (RouterOS duration, e.g. 5m or 00:05:00).",
        ),
      flagging_enabled: z.boolean().optional(),
      flagged: z
        .boolean()
        .optional()
        .describe("Set false only after a security audit of the router configuration."),
      confirm_mode_resets_overrides: z
        .literal(true)
        .optional()
        .describe(
          "Required with mode: existing per-feature overrides will be reset unless included in this request.",
        ),
      confirm_flagged_audit_complete: z
        .literal(true)
        .optional()
        .describe(
          "Required to clear flagged after auditing configuration, passwords, and RouterOS version.",
        ),
      physical_confirmation_available: z
        .literal(true)
        .describe("Operator is physically present and has authorized the device-mode change."),
    },
    async handler(a, ctx) {
      const logError = progressLogError(a);
      if (logError) return logError;
      if (a.mode && !a.confirm_mode_resets_overrides)
        return "Refusing mode change: confirm_mode_resets_overrides=true is required because mode resets prior per-feature overrides.";
      if (a.flagged === false && !a.confirm_flagged_audit_complete)
        return "Refusing to clear flagged: confirm_flagged_audit_complete=true is required after a security audit.";
      const cmd = new Cmd("/system device-mode update")
        .opt("mode", a.mode)
        .bool("scheduler", a.scheduler)
        .bool("socks", a.socks)
        .bool("fetch", a.fetch)
        .bool("pptp", a.pptp)
        .bool("l2tp", a.l2tp)
        .bool("bandwidth-test", a.bandwidth_test)
        .bool("traffic-gen", a.traffic_gen)
        .bool("sniffer", a.sniffer)
        .bool("ipsec", a.ipsec)
        .bool("romon", a.romon)
        .bool("proxy", a.proxy)
        .bool("hotspot", a.hotspot)
        .bool("smb", a.smb)
        .bool("email", a.email)
        .bool("zerotier", a.zerotier)
        .bool("container", a.container)
        .bool("install-any-version", a.install_any_version)
        .bool("partitions", a.partitions)
        .bool("routerboard", a.routerboard);
      if (
        cmd.build() === "/system device-mode update" &&
        a.flagging_enabled === undefined &&
        a.flagged === undefined
      )
        return "No feature changes specified.";
      cmd
        .opt("activation-timeout", a.activation_timeout)
        .bool("flagging-enabled", a.flagging_enabled)
        .bool("flagged", a.flagged);
      if (a.progress_file) {
        const invalid = await applyFileProgress(
          cmd,
          { ...a, as_value: undefined },
          "/system/device-mode/update",
          ctx,
        );
        if (invalid) return invalid;
        const request = progressFileCommand(cmd, a.progress_file, a.append);
        const failure =
          "Error: Device-mode sample unverified. Inspect get_device_mode before retrying.";
        try {
          const receipt = (
            await executeMikrotikCommand(guardAttempts(request), ctx, { maxMs: 12000 })
          ).trim();
          if (receipt === "guard")
            return "Error: Check the log directory and append mode. No update requested.";
          if (receipt === "limit") return limit;
          const line = await readFileProgress(a.progress_file, receipt, ctx, "device-mode");
          if (line === "limit") return limit;
          const update = /^update: (turn off power in [0-9wdhms:]+ to activate changes)$/.exec(
            line,
          )?.[1];
          if (!update) return failure;
          return a.as_value
            ? JSON.stringify({ update, pending_verified: false })
            : `Sample only. Pending state unverified. Do not power cycle based on this sample.\n${line}`;
        } catch {
          return failure;
        }
      }
      if (hasMonitorOptions(a)) {
        const invalid = applyProgress(cmd, a);
        if (invalid) return invalid;
        const failure =
          "Error: Could not verify pending device-mode progress. Inspect get_device_mode before retrying.";
        const raw = await executeMikrotikCommand(
          guardAttempts(a.as_value ? new Cmd(cmd.jsonResult(true)) : cmd),
          ctx,
          { maxMs: 12000 },
        ).catch(() => "");
        if (raw.trim() === "limit" || /too many unsuccessful attempts/i.test(raw)) return limit;
        return progressResult(raw, a, "update", failure);
      }
      // The update holds SSH open until physical confirmation or expiry. Only
      // report a pending request when this exact job survived validation.
      const request = new Cmd(":local job [:execute {")
        .raw(cmd.build())
        .raw("}]; :delay 1s; /system script job print count-only where .id=$job");
      const result = await executeMikrotikCommand(guardAttempts(request), ctx);
      if (result.trim() === "limit") return limit;
      if (looksLikeError(result) || result.trim() !== "1")
        return "Error: Could not verify a pending device-mode request. Check the router before retrying.";
      return "Device-mode update pending. Local physical confirmation is required. Verify device-mode after reboot.";
    },
  }),
];
