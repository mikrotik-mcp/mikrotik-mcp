import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd } from "../core/routeros";
import { routerOSVersion } from "../core/routeros-v6";
import { routerOSDurationNanos } from "../core/routeros-time";
import { wholeSecondTimer } from "../core/schema";
import { inspectFieldNames } from "./_checked-write";
import { readRowValues } from "./_row-operation";

export const upsRuntime = wholeSecondTimer("never", 0, 4294967294);
export const upsOffline = wholeSecondTimer("0s");
export const upsMenu = "/system/ups";
export const netIdMenu = "/iot/lora/netid";
export const joinEuiMenu = "/iot/lora/joineui";
const paths = {
  [upsMenu]: "/system ups",
  [netIdMenu]: "/iot lora netid",
  [joinEuiMenu]: "/iot lora joineui",
} as const;

export function iotRow(menu: string): menu is keyof typeof paths {
  return Object.hasOwn(paths, menu);
}

/** These builds advertise comment but omit it from get, print and export. */
export async function upsCommentError(ctx: ToolContext) {
  const v = await routerOSVersion(ctx.device);
  if (
    v &&
    (["6.49.18", "7.17.2", "7.26rc4"].includes(v.raw) ||
      (v.major === 7 && v.minor === 25 && v.patch === 3))
  )
    return "Error: This RouterOS build ignores UPS comments. Omit comment.";
}

/** RouterOS expands abbreviated port names. Include HID ports that are absent from /port. */
export async function upsPortError(ctx: ToolContext, port: unknown) {
  if (port === undefined) return;
  const error = "Error: Supply the exact UPS port advertised by the device.";
  if (typeof port !== "string" || !port.trim()) return error;
  if ((await routerOSVersion(ctx.device))?.major === 6) {
    if (/^usbhid[0-9]+$/.test(port)) return;
    const count = new Cmd("/port print count-only where").set("name", port);
    if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== "1") return error;
  } else {
    const ports = await inspectFieldNames("/system/ups/add port=", ctx, new Set([port])).catch(
      () => undefined,
    );
    if (!ports?.has(port)) return error;
  }
}

/** Fixed-width hex compares in numeric order without losing the low bits of a 64-bit EUI. */
export function validLoraRanges(text: unknown, width: 6 | 16, single: boolean) {
  if (typeof text !== "string") return false;
  return (
    text === "" ||
    text
      .toUpperCase()
      .split(",")
      .every((range) => {
        const [low, high = single ? low : undefined, extra] = range.split("-");
        return (
          low?.length === width &&
          high?.length === width &&
          extra === undefined &&
          /^[0-9A-F]+$/.test(low) &&
          /^[0-9A-F]+$/.test(high) &&
          low <= high
        );
      })
  );
}

/** Verify UPS timing in both clock and unit forms and compare the entire LoRa range list. */
export async function verifyIotRow(
  ctx: ToolContext,
  menu: keyof typeof paths,
  id: string,
  changes: Record<string, unknown>,
) {
  const path = paths[menu];
  const keys = Object.keys(changes).filter((k) => k !== "copy-from" && changes[k] !== undefined);
  const saved = await readRowValues(ctx, path, new Cmd(`${path} find where`).set(".id", id), keys);
  if (
    !saved ||
    !keys.every((key, i) => {
      const expected = String(changes[key]),
        actual = saved[i]!;
      if ((key === "min-runtime" || key === "offline-time") && expected !== "never") {
        const ns = routerOSDurationNanos(expected);
        return ns !== null && ns === routerOSDurationNanos(actual);
      }
      // UPS omits the documented yes default from get and export, even after an explicit set.
      if (key === "check-capabilities" && actual === "") return changes[key] === true;
      if (key === "netids" || key === "joineuis") return actual.replaceAll(";", ",") === expected;
      return actual === expected;
    })
  )
    return "Error: Saved settings unconfirmed. Inspect the selected row before retrying.";
}
