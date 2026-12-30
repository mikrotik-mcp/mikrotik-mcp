import { z } from "zod";
import ipaddr from "ipaddr.js";
import type { ToolContext } from "../core/context";
import { Cmd, yesno, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { exactRouterOSDurationSeconds } from "../core/routeros-time";
import { inspectArguments } from "./_checked-write";
import { routerOSVersion } from "../core/routeros-v6";

export const routerBootMenu = "/system/routerboard/settings";
const path = "/system routerboard settings";
const modelChoices = new Set([
  "cpu-frequency",
  "memory-frequency",
  "memory-data-rate",
  "boot-device",
  "baud-rate",
]);
const basicSettings = new Set([
  "auto-upgrade",
  "silent-boot",
  "baud-rate",
  "boot-delay",
  "init-delay",
  "enter-setup-on",
]);
const times = new Set([
  "boot-delay",
  "init-delay",
  "preboot-etherboot",
  "reformat-hold-button",
  "reformat-hold-button-max",
]);

export const routerBootResetHelp =
  "Review a backup and physical recovery access, then supply confirm_routerboot=true. Repeat all current settings. Keep protected-routerboot disabled and retain both reformat thresholds. Review boot media, network boot, frequencies and serial access. No reboot or device-mode update.";
export const routerBootHelp =
  "For advanced RouterBOOT settings, set confirm_routerboot=true after reviewing recovery access. Use live field discovery for board-specific choices. Supply both reformat thresholds, pair preboot time with a trusted server IPv4 and change protected-routerboot alone. No reboot or device-mode update.";
export const confirmRouterBoot = z
  .boolean()
  .optional()
  .describe(
    "Confirm physical recovery access, a backup and board compatibility. Boot changes may prevent remote access. Network boot may reinstall the OS. Reformat thresholds control irreversible erasure on a physical reset. Overclocking can damage hardware.",
  );

export function routerBootHint(key: string, reset = false) {
  if (reset) {
    if (key === "protected-routerboot")
      return "Reset only an unprotected board. Repeat disabled. Use configure_routeros_settings to change protection separately.";
    if (key.startsWith("reformat-hold-button"))
      return "Repeat both current reformat thresholds. Change them separately after reviewing physical recovery.";
    return "Supply confirm_routerboot=true and repeat all current settings. Use live=true to check this board's reset fields.";
  }
  if (basicSettings.has(key) && key !== "baud-rate") return;
  const hints: Record<string, string> = {
    "protected-routerboot":
      "Change alone. Physical confirmation within 60 seconds is required. Protection disables reset and Etherboot recovery.",
    "preboot-etherboot":
      "Use disabled or 1s through 30s with an explicit trusted preboot-etherboot-server. Persists after reinstallation.",
    "preboot-etherboot-server":
      "Use a trusted IPv4 address. Reset to any only with preboot-etherboot=disabled.",
    "gpio-function":
      "Use serial1 for the second serial port or an empty string to release the pins for GPIO.",
    "baud-rate": "Only off requires confirm_routerboot. It disables the serial console.",
  };
  if (key.startsWith("reformat-hold-button"))
    return "Set both thresholds with confirm_routerboot=true. Minimum 5s..5m and maximum 15s..10m. Holding reset strictly between them at power-on can erase the device.";
  return (
    (key === "baud-rate" ? "" : "Requires confirm_routerboot=true. ") +
    (hints[key] ??
      (modelChoices.has(key)
        ? "Request live=true for this field and use a value offered by this board."
        : "Check hardware support and recovery access first."))
  );
}

export async function routerBootChoices(
  key: string,
  ctx: ToolContext,
  operation: "set" | "reset" = "set",
) {
  if (!modelChoices.has(key)) return;
  const read = new Cmd("/console inspect")
    .set("request", "completion")
    .set("input", `${path} ${operation} ${key}=`)
    .raw("as-value")
    .jsonResult(true);
  try {
    const raw = JSON.parse(await executeMikrotikCommand(read, ctx, { maxMs: 10000 }));
    return (Array.isArray(raw) ? raw : [raw]).flatMap((r): string[] =>
      r?.type === "completion" &&
      typeof r.completion === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9.-]{0,48}$/.test(r.completion)
        ? [r.completion]
        : [],
    );
  } catch {
    return [];
  }
}

type Properties = Record<string, string | number | boolean>;
function seconds(value: unknown) {
  return typeof value === "string" ? exactRouterOSDurationSeconds(value) : null;
}

function validationError(values: Properties, reset = false) {
  const min = values["reformat-hold-button"],
    max = values["reformat-hold-button-max"];
  if (min !== undefined || max !== undefined) {
    const low = seconds(min),
      high = seconds(max);
    if (
      low === null ||
      high === null ||
      !Number.isInteger(low) ||
      !Number.isInteger(high) ||
      low < 5 ||
      low > 300 ||
      high < 15 ||
      high > 600 ||
      low >= high
    )
      return "Error: Supply both reformat thresholds in whole seconds, 5s..5m and 15s..10m with the first strictly lower.";
  }
  if (!reset && values["protected-routerboot"] !== undefined && Object.keys(values).length !== 1)
    return "Error: Change protected-routerboot separately.";
  const timeout = values["preboot-etherboot"],
    server = values["preboot-etherboot-server"];
  if (timeout !== undefined && timeout !== "disabled") {
    const value = seconds(timeout);
    if (value === null || !Number.isInteger(value) || value < 1 || value > 30 || !server)
      return "Error: Supply preboot-etherboot=1s..30s with a trusted server IPv4 address.";
  }
  if (server !== undefined && !(server === "any" && timeout === "disabled")) {
    if (
      typeof server !== "string" ||
      !z.ipv4().safeParse(server).success ||
      ["unspecified", "broadcast", "multicast", "loopback"].includes(ipaddr.parse(server).range())
    )
      return "Error: Use a trusted unicast IPv4 address. Use any only while disabling preboot-etherboot.";
  }
}

function matches(key: string, value: Properties[string], saved: unknown) {
  if (typeof value === "boolean") return saved === value || saved === yesno(value);
  if (times.has(key) && value !== "disabled")
    return seconds(saved) !== null && seconds(saved) === seconds(value);
  if (key === "gpio-function" && Array.isArray(saved)) return saved.join(",") === value;
  return (
    (typeof saved === "string" || typeof saved === "number") && String(saved) === String(value)
  );
}

/** Check the requested operation on the board without changing device mode. */
async function boardError(ctx: ToolContext, changes: Properties, operation: "set" | "reset") {
  const keys = Object.keys(changes);
  if (operation === "reset" || keys.some((k) => k !== "auto-upgrade")) {
    const mode = await executeMikrotikCommand(
      new Cmd(":put").raw("[/system device-mode get routerboard]").build(),
      ctx,
    ).catch(() => "");
    if (!["true", "yes"].includes(mode.trim()))
      return "Error: Cannot verify routerboard=yes in device-mode. No settings changed.";
  }
  for (const key of keys) {
    const choices = await routerBootChoices(key, ctx, operation);
    if (choices && !choices.includes(String(changes[key])))
      return `Error: This board did not advertise the requested ${key} value.`;
  }
}

async function boardSettings(ctx: ToolContext) {
  const read = new Cmd(`${path} print as-value`).jsonResult(true);
  const raw: unknown = JSON.parse(await executeMikrotikCommand(read, ctx));
  const row = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
  if (row && typeof row === "object" && !Array.isArray(row) && Object.keys(row).length)
    return row as Record<string, unknown>;
}

export function routerBootResetError(changes: Properties, confirmed?: boolean) {
  if (!confirmed || !Object.keys(changes).length) return `Error: ${routerBootResetHelp}`;
  if (
    changes["protected-routerboot"] !== undefined &&
    changes["protected-routerboot"] !== "disabled"
  )
    return "Error: Change protected-routerboot separately.";
  return validationError(changes, true);
}

/** A reset can silently replace omitted settings, including physical recovery controls. */
export async function routerBootResetState(
  ctx: ToolContext,
  changes: Properties,
  available: Set<string>,
) {
  const issue = await boardError(ctx, changes, "reset");
  if (issue) return issue;
  const current = await boardSettings(ctx).catch(() => undefined);
  if (!current || Object.keys(current).some((key) => !Object.hasOwn(changes, key)))
    return "Error: Cannot verify a complete RouterBOOT reset. Repeat all current settings or use configure_routeros_settings.";
  if (available.has("protected-routerboot") && current["protected-routerboot"] !== "disabled")
    return "Error: Cannot verify an unprotected board. Check protected-routerboot.";
  for (const key of ["reformat-hold-button", "reformat-hold-button-max"])
    if (
      available.has(key) &&
      (!Object.hasOwn(changes, key) || !matches(key, changes[key]!, current[key]))
    )
      return "Error: Repeat both current reformat thresholds. Change them separately.";
  return { state: JSON.stringify([current, [...available].sort()]) };
}

export async function writeRouterBoot(
  cmd: Cmd,
  changes: Properties,
  confirmed: boolean | undefined,
  ctx: ToolContext,
) {
  const keys = Object.keys(changes);
  const basic = keys.every((key) => basicSettings.has(key)) && changes["baud-rate"] !== "off";
  if (!basic && !confirmed)
    return "Error: Review physical recovery access and set confirm_routerboot=true.";
  const error = validationError(changes);
  if (error) return error;
  // Preserve the original basic set path on releases predating the routerboard device-mode flag.
  if (basic) {
    const version = await routerOSVersion(ctx.device);
    if (version && (version.major < 7 || (version.major === 7 && version.minor < 17))) return;
  }
  const available = await inspectArguments(`${routerBootMenu}/set`, ctx, true);
  if (!keys.every((key) => available?.has(key)))
    return "Error: Cannot verify these RouterBOOT fields on this board.";
  const issue = await boardError(ctx, changes, "set");
  return issue ?? applyRouterBoot(cmd.build(), changes, ctx);
}

/** Verify stored firmware settings without rebooting or retrying an ambiguous write. */
export async function applyRouterBoot(command: string, changes: Properties, ctx: ToolContext) {
  const keys = Object.keys(changes);
  const unknown =
    "Error: RouterBOOT settings unconfirmed. Verify the device before retrying or rebooting.";
  const pending =
    "Protected RouterBOOT change unconfirmed. Check the router for a physical confirmation request within 60 seconds, then read protected-routerboot again before retrying.";
  try {
    const reply = (await executeMikrotikCommand(command, ctx)).trim();
    if (looksLikeError(reply)) return "Error: RouterOS rejected the RouterBOOT settings.";
    if (reply && !(changes["protected-routerboot"] && keys.length === 1)) return unknown;
    const saved = await boardSettings(ctx);
    if (keys.every((key) => matches(key, changes[key]!, saved?.[key])))
      return "RouterBOOT settings accepted and verified. No reboot requested. Boot behavior has not been tested.";
  } catch {
    // Do not retry firmware settings after a disconnect or a physical confirmation prompt.
  }
  return changes["protected-routerboot"] && keys.length === 1 ? `Error: ${pending}` : unknown;
}
