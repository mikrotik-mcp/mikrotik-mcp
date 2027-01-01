import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, quoted } from "../core/routeros";
import { scaledValue } from "../core/routeros-parse";
import { routerOSVersion } from "../core/routeros-v6";
import { routerOSDurationNanos } from "../core/routeros-time";
import { wholeSecondTimer } from "../core/schema";
import { inspectFieldNames } from "./_checked-write";
import { readRowValues } from "./_row-operation";

export const loraChannels = "/iot/lora/channels";
export const loraRadios = "/iot/lora/radios";

/** Match frequency and rate units without rounding or treating a missing value as zero. */
function loraNumber(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return;
  return scaledValue(String(value));
}

/** Pin the gateway, modulation and current limits to the selected hardware row before writing. */
export async function prepareLoraWrite(
  ctx: ToolContext,
  menu: typeof loraChannels | typeof loraRadios,
  id: string,
  cmd: Cmd,
  changes: Record<string, unknown>,
  reset = false,
) {
  const channel = menu === loraChannels;
  const path = channel ? "/iot lora channels" : "/iot lora radios";
  const get = new Cmd(`${path} get`).set("number", id);
  const source = `:local item [${get.build()}];`;
  const plan = channel
    ? '[:len [/iot lora find where name=($item->"name") and channel-plan=custom]]=1'
    : "true";
  const serialized = "[:serialize to=json options=json.no-string-conversion value=$item]";
  const read = new Cmd(source).raw(`:if (${plan}) do={ :put ${serialized} }`).build();
  async function snapshot() {
    try {
      const raw = (await executeMikrotikCommand(read, ctx)).trim();
      const row: Record<string, unknown> = JSON.parse(raw);
      if (
        row?.[".id"] === id.toUpperCase() &&
        typeof row.name === "string" &&
        row.name &&
        typeof row.type === "string" &&
        row.type
      )
        return { row, raw };
    } catch {
      // A missing module, stale ID or unreadable channel cannot confirm the write.
    }
  }
  const before = await snapshot();
  if (!before)
    return channel
      ? "Error: Check the channel ID and set channel-plan=custom on its gateway first."
      : "Error: Cannot verify the LoRa radio ID and gateway.";
  if (changes.datarate !== undefined && before.row.type !== "FSK")
    return "Error: datarate requires an FSK channel.";
  if (changes["spread-factor"] !== undefined && before.row.type !== "LoRa")
    return "Error: spread-factor requires a single spreading factor LoRa channel.";
  const min = "tx-freq-min",
    max = "tx-freq-max";
  if (!channel && (changes[min] !== undefined || changes[max] !== undefined)) {
    const low = loraNumber(changes[min] ?? (reset ? undefined : before.row[min]));
    const high = loraNumber(changes[max] ?? (reset ? undefined : before.row[max]));
    if (!reset && (low === undefined || high === undefined))
      return "Error: Cannot read the other transmit limit. Supply both tx-freq-min and tx-freq-max.";
    if (low !== undefined && high !== undefined && low > high)
      return "Error: tx-freq-min must not exceed tx-freq-max.";
  }
  const command = new Cmd(source)
    .raw(`:if ((${plan}) and (${serialized}=${quoted(before.raw)})) do={`)
    .raw(cmd.build())
    .raw('} else={ :put "skipped" }')
    .build();
  return {
    command,
    state: before.raw,
    async verify(reply: string) {
      const saved = reply.trim() ? undefined : (await snapshot())?.row;
      if (
        saved &&
        saved.name === before.row.name &&
        saved.type === before.row.type &&
        Object.entries(changes).every(([key, expected]) => {
          const actual = saved[key];
          if (key === "freq-off") return String(actual) === String(Number(expected));
          if (["center-freq", min, max, "datarate"].includes(key)) {
            const n = loraNumber(expected);
            return n !== undefined && n === loraNumber(actual);
          }
          return actual === expected;
        })
      )
        return reset
          ? "LoRa reset verified. Review omitted settings before use."
          : "Edit accepted. LoRa settings verified.";
      return "Error: LoRa write skipped or unconfirmed. Verify the gateway and selected row before retrying.";
    },
  };
}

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
