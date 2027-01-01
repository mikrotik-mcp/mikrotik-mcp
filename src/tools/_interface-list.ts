import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { Cmd, looksLikeError } from "../core/routeros";
import { parseKeyValues } from "../core/routeros-parse";
import { routerOSDurationNanos } from "../core/routeros-time";
import { wholeUnitTimer } from "../core/schema";
import { resolveSingleRowId, rowId } from "./_row-operation";

export const detectInterval = wholeUnitTimer("s", 60, 86400);

export const listResets: Readonly<Record<string, { required: string[]; warning: string }>> = {
  "/interface/list": {
    required: ["name"],
    warning: "Supply name. Reset clears omitted include, exclude and comment values.",
  },
  "/interface/list/member": {
    required: ["list", "interface", "disabled"],
    warning:
      "Supply list, interface and disabled. Reset can enable the member and clear omitted references.",
  },
  "/interface/detect-internet": {
    required: [],
    warning:
      "Omitted interface lists revert to none. The request interval defaults to 2m where supported.",
  },
};

/** Pin each reference before RouterOS can expand a prefix to an unintended list or interface. */
export async function listField(ctx: ToolContext, cmd: Cmd, key: string, value: string) {
  if (key === "request-interval") {
    const parsed = detectInterval.safeParse(value);
    if (!parsed.success) return;
    cmd.set(key, parsed.data);
    return parsed.data;
  }
  const multiple = key === "include" || key === "exclude";
  const path = key === "interface" ? "/interface" : "/interface list";
  const ids: string[] = [],
    names: string[] = [];
  for (const entry of multiple ? (value ? value.split(",").map((s) => s.trim()) : []) : [value]) {
    const byId = rowId.safeParse(entry).success;
    const id = await resolveSingleRowId(
      path,
      "name",
      byId ? undefined : entry,
      byId ? entry : undefined,
      ctx,
    );
    if (!id) return;
    const name = byId
      ? (
          await executeMikrotikCommand(
            `:put [${new Cmd(`${path} get`).set("number", id).set("value-name", "name").build()}]`,
            ctx,
          )
        ).trim()
      : entry;
    if (!name || looksLikeError(name) || (multiple && name.includes(","))) return;
    ids.push(id);
    names.push(name);
  }
  cmd.set(key, ids.join(","));
  return names.join(",");
}

/** A reset restores omitted list assignments and, where supported, the two-minute timer. */
export function detectionMatches(
  raw: string,
  expected: Record<string, string | boolean | number>,
  reset = false,
) {
  if (looksLikeError(raw)) return false;
  const saved = parseKeyValues(raw);
  for (const kind of ["detect", "lan", "wan", "internet"]) {
    const key = `${kind}-interface-list`;
    if ((reset || expected[key] !== undefined) && saved[key] !== (expected[key] ?? "none"))
      return false;
  }
  const timer = expected["request-interval"] ?? (reset ? "2m" : undefined);
  return (
    timer === undefined ||
    routerOSDurationNanos(saved["request-interval"] ?? "") === routerOSDurationNanos(String(timer))
  );
}
