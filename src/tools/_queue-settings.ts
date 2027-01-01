import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, quoted, looksLikeError } from "../core/routeros";
import { scaledValue } from "../core/routeros-parse";
import { routerOSDurationNanos } from "../core/routeros-time";
import { wholeUnitTimer, hostOrNetwork } from "../core/schema";
import { canonicalAddress, resolveSingleRowId, rowId, referenceCondition } from "./_row-operation";

type QueuePath = "/queue tree" | "/queue simple" | "/queue interface";
const clock = wholeUnitTimer("s");
function schedule(value: string) {
  const [range, ...days] = value.split(",");
  const limits = range!.split("-");
  if (
    limits.length !== 2 ||
    !days.length ||
    days.some((day) => !/^(sun|mon|tue|wed|thu|fri|sat)$/.test(day))
  )
    return;
  if (
    limits.some(
      (part) =>
        !clock.safeParse(part).success ||
        (part.includes(":") && !/^\d+:[0-5]?\d(?::[0-5]?\d(?:\.0+)?)?$/.test(part)),
    )
  )
    return;
  return [
    ...limits.map((v) => routerOSDurationNanos(v.trim())),
    ...[...new Set(days)].sort((a, b) => a.localeCompare(b)),
  ].join(",");
}
export const queueTime = z
  .string()
  .trim()
  .refine((v) => schedule(v) !== undefined, "Include whole seconds and weekdays.")
  .describe("Start-end and weekdays, e.g. 08:00-17:30,mon,tue. Use whole seconds.");

const address = z.union([hostOrNetwork(4), hostOrNetwork(6)]);
async function reference(
  ctx: ToolContext,
  path: "/queue simple" | "/queue tree" | "/interface" | "/queue type",
  value: string,
) {
  const byId = rowId.safeParse(value).success;
  if (path === "/queue tree" && !byId) {
    const tree = new Cmd("/queue tree find where").set("name", value);
    const iface = new Cmd("/interface find where").set("name", value);
    const id = (
      await executeMikrotikCommand(`:put ([${tree.build()}],[${iface.build()}])`, ctx)
    ).trim();
    if (rowId.safeParse(id).success) return { id, name: value };
    return;
  }
  const id = await resolveSingleRowId(
    path,
    "name",
    byId ? undefined : value,
    byId ? value : undefined,
    ctx,
  );
  if (!id) return;
  if (!byId) return { id, name: value };
  const get = new Cmd(`${path} get`).set("number", id).set("value-name", "name");
  const name = (await executeMikrotikCommand(`:put [${get.build()}]`, ctx)).trim();
  if (name && !looksLikeError(name)) return { id, name };
}

/** RouterOS expands partial names on write. Bind references by ID and check the names on readback. */
export async function queueField(
  ctx: ToolContext,
  path: QueuePath,
  cmd: Cmd,
  key: string,
  value: string,
) {
  const simple = path === "/queue simple";
  if (key === "time") {
    const time = queueTime.safeParse(value);
    if (!time.success) return;
    cmd.set(key, time.data);
    return time.data;
  }
  if (key === "parent") {
    if (value === (simple ? "none" : "global")) {
      cmd.set(key, value);
      return value;
    }
    const ref =
      (await reference(ctx, simple ? "/queue simple" : "/queue tree", value)) ??
      (!simple && rowId.safeParse(value).success
        ? await reference(ctx, "/interface", value)
        : undefined);
    if (!ref) return;
    cmd.set(key, ref.id);
    return ref.name;
  }
  if (key === "target" || key === "dst") {
    const ids: string[] = [],
      names: string[] = [];
    for (const part of value.split(",")) {
      const item = part.trim();
      if (!item) return;
      if (address.safeParse(item).success) {
        const host = canonicalAddress(item);
        // Setting dst to a /0 leaves the previous restriction in place. Only !dst clears it.
        if (host.endsWith("/0") && (key === "dst" || value.includes(","))) return;
        ids.push(item);
        names.push(host.includes("/") ? host : host + (host.includes(":") ? "/128" : "/32"));
      } else {
        const ref = await reference(ctx, "/interface", item);
        if (!ref) return;
        ids.push(ref.id);
        names.push(ref.name);
      }
    }
    if (key === "dst" && ids.length !== 1) return;
    cmd.set(key, ids.join(","));
    return names.join(",");
  }
  if (path === "/queue interface" && value === "no-queue") {
    cmd.set(key, value);
    return value;
  }
  const pair = simple && key === "queue";
  const ids: string[] = [],
    names: string[] = [];
  const items = pair ? value.split("/") : [value];
  if (items.length > 2 || items.some((v) => !v.trim())) return;
  for (const item of items) {
    const ref = await reference(ctx, "/queue type", item);
    if (!ref) return;
    ids.push(ref.id);
    names.push(ref.name);
  }
  if (pair && ids.length === 1) {
    ids.push(ids[0]!);
    names.push(names[0]!);
  }
  cmd.set(key, ids.join("/"));
  return names.join("/");
}

export const queueReferences = new Set(["queue", "total-queue", "parent", "target", "dst", "time"]);
export function queueFieldError(key: string) {
  if (key === "dst")
    return "Error: Use one exact destination or unset dst. RouterOS ignores /0 on an existing destination.";
  if (key === "target")
    return "Error: Supply exact target hosts, networks or interfaces. Use /0 alone.";
  if (key === "time") return "Error: Include whole seconds and weekdays, e.g. 08:00-17:30,mon,tue.";
  return `Error: Supply a complete ${key} name or a stable ID.`;
}

const sparse: Record<string, string> = {
  "total-queue": "default-small",
  "total-priority": "8",
  "total-bucket-size": "100",
  "total-max-limit": "0",
  "total-limit-at": "0",
  "total-burst-limit": "0",
  "total-burst-threshold": "0",
  "total-burst-time": "0s",
};
function matches(key: string, value: string, actual: string) {
  if (value === "") return actual === "";
  if (key === "time") return schedule(value) !== undefined && schedule(value) === schedule(actual);
  if (key === "target" && value.endsWith("/0")) return actual === "";
  if (key === "target" || key === "packet-marks" || key === "packet-mark")
    return value.replaceAll(",", ";") === actual;
  const saved = actual || sparse[key] || "";
  if (key === "bucket-size" || key === "total-bucket-size")
    return scaledValue(value, 1000n)?.toString() === saved;
  if (key.endsWith("burst-time"))
    return (
      routerOSDurationNanos(value) !== null &&
      routerOSDurationNanos(value) === routerOSDurationNanos(saved)
    );
  if (/(?:limit-at|max-limit|burst-limit|burst-threshold)$/.test(key))
    return scaledValue(value) !== undefined && scaledValue(value) === scaledValue(saved);
  return value === saved;
}

/** Read the requested queue fields on one row, preserving paired values and raw bucket thousandths. */
export async function verifyQueue(
  ctx: ToolContext,
  path: QueuePath,
  id: string,
  fields: Record<string, string | number | boolean>,
) {
  const find = new Cmd(`${path} find where`).set(".id", id);
  if (fields.name !== undefined) find.raw("and").set("name", String(fields.name));
  if (fields.comment !== undefined)
    find.raw("and").raw(referenceCondition("comment", String(fields.comment)));
  const keys = Object.keys(fields).filter((k) => k !== "name" && k !== "comment");
  if (path === "/queue interface" && !keys.length) keys.push("queue", "default-queue");
  const read = new Cmd(`:local ids [${find.build()}]; :if ([:len $ids]=1) do={ :put "found";`);
  if (keys.length)
    read.raw(
      `:local saved [${path} get [:pick $ids 0]]; :foreach key in={${keys.map(quoted).join(";")}} do={ :put ("v=" . [:tostr ($saved->$key)]) }`,
    );
  const raw = await executeMikrotikCommand(read.raw("}").build(), ctx).catch(() => "");
  const [status, ...rows] = raw.trim().split(/\r?\n/);
  const error = "Error: Queue settings unconfirmed. Verify the selected row before retrying.";
  if (status !== "found" || rows.length !== keys.length || rows.some((v) => !v.startsWith("v=")))
    return error;
  if (keys.includes("default-queue"))
    return rows[0] === rows[1] && rows[0] !== "v=" ? undefined : error;
  for (const [i, key] of keys.entries()) {
    const value = String(fields[key] ?? "");
    const saved = rows[i]!.slice(2);
    if (
      path === "/queue simple" &&
      [
        "max-limit",
        "limit-at",
        "burst-limit",
        "burst-threshold",
        "burst-time",
        "bucket-size",
      ].includes(key)
    ) {
      const pair = value.split("/"),
        stored = saved.split("/");
      if (
        pair.length !== 2 ||
        stored.length !== 2 ||
        stored.some((s, j) => {
          if (key !== "bucket-size") return !matches(key, pair[j]!, s);
          const units = scaledValue(pair[j]!, 1000n);
          return units === undefined || units !== scaledValue(s, 1000n);
        })
      )
        return error;
    } else if (!matches(key, value, saved)) return error;
  }
}
