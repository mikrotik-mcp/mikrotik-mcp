import { z } from "zod";
import ipaddr from "ipaddr.js";
import type { ToolContext } from "../core/context";
import { Cmd, yesno, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { exactRouterOSDurationSeconds } from "../core/routeros-time";
import { inspectArguments } from "./_checked-write";

export const routerBootMenu = "/system/routerboard/settings";
const path = "/system routerboard settings";
const modelChoices = new Set([
  "cpu-frequency",
  "memory-frequency",
  "memory-data-rate",
  "boot-device",
  "baud-rate",
]);
const existing = new Set([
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

export const routerBootHelp =
  "For advanced RouterBOOT settings, set confirm_routerboot=true after reviewing recovery access. Use live field discovery for board-specific choices. Supply both reformat thresholds, pair preboot time with a trusted server IPv4 and change protected-routerboot alone. No reboot or device-mode update.";
export const confirmRouterBoot = z
  .boolean()
  .optional()
  .describe(
    "Confirm physical recovery access, a backup and board compatibility. Boot changes may prevent remote access. Network boot may reinstall the OS. Reformat thresholds control irreversible erasure on a physical reset. Overclocking can damage hardware.",
  );

export function routerBootHint(key: string) {
  if (existing.has(key) && key !== "baud-rate") return;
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

export async function routerBootChoices(key: string, ctx: ToolContext) {
  if (!modelChoices.has(key)) return;
  const read = new Cmd("/console inspect")
    .set("request", "completion")
    .set("input", `${path} set ${key}=`)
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

function validationError(values: Properties) {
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
  if (values["protected-routerboot"] !== undefined && Object.keys(values).length !== 1)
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

export async function writeRouterBoot(
  cmd: Cmd,
  changes: Properties,
  confirmed: boolean | undefined,
  ctx: ToolContext,
) {
  const keys = Object.keys(changes);
  if (keys.every((key) => existing.has(key)) && changes["baud-rate"] !== "off") return;
  if (!confirmed) return "Error: Review physical recovery access and set confirm_routerboot=true.";
  const error = validationError(changes);
  if (error) return error;
  const available = await inspectArguments(`${routerBootMenu}/set`, ctx, true);
  if (!keys.every((key) => available?.has(key)))
    return "Error: Cannot verify these RouterBOOT fields on this board.";
  const mode = await executeMikrotikCommand(
    new Cmd(":put").raw("[/system device-mode get routerboard]").build(),
    ctx,
  );
  if (!["true", "yes"].includes(mode.trim()))
    return "Error: Cannot verify routerboard=yes in device-mode. No settings changed.";
  for (const key of keys) {
    if (key === "baud-rate" && changes[key] !== "off") continue;
    const choices = await routerBootChoices(key, ctx);
    if (choices && !choices.includes(String(changes[key])))
      return `Error: This board did not advertise the requested ${key} value.`;
  }
  const unknown =
    "Error: RouterBOOT settings unconfirmed. Verify the device before retrying or rebooting.";
  const pending =
    "Protected RouterBOOT change unconfirmed. Check the router for a physical confirmation request within 60 seconds, then read protected-routerboot again before retrying.";
  try {
    const reply = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
    if (looksLikeError(reply)) return "Error: RouterOS rejected the RouterBOOT settings.";
    if (reply && !changes["protected-routerboot"]) return unknown;
    const read = new Cmd(`${path} print as-value`).jsonResult(true);
    const saved = JSON.parse(await executeMikrotikCommand(read, ctx));
    if (keys.every((key) => matches(key, changes[key]!, saved?.[key])))
      return "RouterBOOT settings verified. No reboot requested. Boot behavior has not been tested.";
  } catch {
    // Do not retry firmware settings after a disconnect or a physical confirmation prompt.
  }
  return changes["protected-routerboot"] ? `Error: ${pending}` : unknown;
}
