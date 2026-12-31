import { routerOSDurationNanos } from "../core/routeros-time";
import {
  crsPortControls,
  crsChipControls,
  switchMirrorPorts,
  crsPortLists,
  crsChipLists,
  crsMapping,
  switchNumber,
} from "../core/schema";
import { z } from "zod";
import type { ToolContext } from "../core/context";
import { Cmd, isEmpty, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { resolveSingleRowId, rowId } from "./_row-operation";

const switchVlan = switchNumber(4095);
const priority = switchNumber(7);
const rateScale: Record<string, number> = { k: 1000, M: 1_000_000, G: 1_000_000_000 };
export const hostVlan = switchVlan
  .or(z.literal("auto"))
  .describe("Static host VLAN 0..4095 or auto on chips offering automatic selection.");
export const switchMatches = {
  "vlan-id": switchVlan,
  "new-vlan-id": switchVlan,
  "vlan-priority": priority,
  "new-vlan-priority": priority,
  "traffic-class": switchNumber(255),
  "flow-label": switchNumber(1048575),
  dscp: switchNumber(63),
  rate: switchNumber(4294967295)
    .or(
      z
        .string()
        .regex(/^\d+[kMG]$/)
        .refine((v) => Number(v.slice(0, -1)) * rateScale[v.slice(-1)]! <= 4294967295),
    )
    .describe("Rate limit in bits per second, 0..4294967295."),
};

/** An empty destination drops frames. A missing destination has no such effect. */
export async function switchDropVerified(ctx: ToolContext, id: string) {
  const read = new Cmd("/interface ethernet switch rule get")
    .set("number", id)
    .set("value-name", "new-dst-ports");
  const check = `:do { :local dest [${read.build()}]; :put (([:typeof $dest]!="nil") && ([:typeof $dest]!="nothing") && ([:len $dest]=0)) }`;
  return (await executeMikrotikCommand(check, ctx).catch(() => "")).trim() === "true";
}

export const switchRouting = {
  l3_hw_offloading: z
    .boolean()
    .optional()
    .describe(
      "Prestera hardware routing. Review firewall and NAT policy on both ingress and egress ports before enabling.",
    ),
  confirm_l3_offloading: z
    .boolean()
    .optional()
    .describe(
      "Set true only after reviewing the traffic path and CPU firewall policy when enabling hardware routing.",
    ),
};

export function routingChangeError(input: {
  l3_hw_offloading?: boolean;
  confirm_l3_offloading?: boolean;
  unset?: string[];
}) {
  if (input.unset?.some((key) => key.replaceAll("_", "-") === "l3-hw-offloading"))
    return "Error: Set l3-hw-offloading explicitly instead of unsetting it.";
  if (input.l3_hw_offloading && !input.confirm_l3_offloading)
    return "Error: Review the hardware routing path and firewall impact before setting confirm_l3_offloading=true.";
}

type SwitchPath = "/interface ethernet switch" | "/interface ethernet switch port";
type Requested = Record<string, number | boolean | string | undefined>;
const VlanMode = z.enum(["disabled", "fallback", "check", "secure"]);
const VlanHeader = z.enum(["leave-as-is", "always-strip", "add-if-missing"]);

export const legacyPortControls = {
  default_vlan_id: z
    .union([
      z.literal("auto"),
      z.number().int().min(0).max(4095),
      z
        .string()
        .regex(/^\d{1,4}$/)
        .refine((v) => Number(v) <= 4095),
    ])
    .optional()
    .describe("Switch PVID, auto or 0 to 4095"),
  vlan_mode: VlanMode.optional(),
  vlan_header: VlanHeader.optional(),
  force_vlan_id: z
    .boolean()
    .optional()
    .describe(
      "Legacy compatibility. Requires a readable boolean force-vlan-id on the selected port.",
    ),
};
const portControls = { ...legacyPortControls, ...crsPortControls };
const chipControls = { ...switchMirrorPorts, ...crsChipControls };
export const confirmMirroring = z
  .boolean()
  .optional()
  .describe(
    "Confirm authorization to copy traffic and review the local analyzer destination before enabling a direction or assigning a port.",
  );

function switchRow(ctx: ToolContext, path: SwitchPath, selector: string) {
  const idInput = selector.startsWith("*");
  if (idInput && !rowId.safeParse(selector).success) return;
  return resolveSingleRowId(
    path,
    "name",
    idInput ? undefined : selector,
    idInput ? selector : undefined,
    ctx,
  );
}

/** Inspect the same unique switch row an update would target. */
export async function getSwitchDetail(ctx: ToolContext, path: SwitchPath, selector: string) {
  const id = await switchRow(ctx, path, selector);
  if (!id) return "Error: Expected a single accessible switch row.";
  const detail = new Cmd(`${path} print detail where`).set(".id", id);
  const data = await executeMikrotikCommand(detail.build(), ctx);
  if (isEmpty(data) || looksLikeError(data))
    return "Error: Switch query failed. Refresh the listing.";
  return `${path.endsWith(" port") ? "SWITCH PORT" : "SWITCH"} DETAILS:\n\n${data}`;
}

const chipNumber = /^(?:[0-9]+|0x[0-9a-f]+)$/i;

/** Preserve the distinction between an empty switch list and an unavailable property. */
async function switchValue(ctx: ToolContext, read: string, list: boolean) {
  const script = list
    ? `:local saved [${read}]; :if (([:typeof $saved]!="nil") && ([:typeof $saved]!="nothing")) do={:put ("value=" . [:tostr $saved])}`
    : `:put [${read}]`;
  const raw = (await executeMikrotikCommand(script, ctx).catch(() => "")).trim();
  if (!list) return raw || undefined;
  return raw.startsWith("value=") ? raw.slice(6).replaceAll(";", ",") : undefined;
}

const switchTableLists = new Set([
  "ports",
  "forwarding-type",
  "traffic-type",
  "registration-status",
  "protocol-type",
]);

/** Counter flags and VLAN port memberships are sets. Queue schedules and QoS precedence are ordered. */
function switchMatchesValue(key: string, expected: string, actual: string) {
  if (expected === actual) return true;
  if (key.startsWith("mirror-")) return false;
  if (key === "unicast-fdb-timeout")
    return routerOSDurationNanos(actual) === routerOSDurationNanos(expected);
  if (
    key.endsWith("-counter-includes") ||
    key.endsWith("-counter0-includes") ||
    key.endsWith("-counter1-includes") ||
    key.endsWith("-on-ports") ||
    switchTableLists.has(key)
  )
    return expected.split(",").sort().join(",") === actual.split(",").sort().join(",");
  if (
    key === "priority-to-queue" ||
    (key.startsWith("pcp-based-qos-") && key.endsWith("-mapping"))
  ) {
    const target = key === "pcp-based-qos-drop-precedence-mapping" ? "color" : 63;
    return crsMapping(expected, target) === crsMapping(actual, target);
  }
  return (
    chipNumber.test(expected) && chipNumber.test(actual) && Number(actual) === Number(expected)
  );
}

/** Verify the saved membership or isolation rule, including explicitly empty traffic masks. */
export async function verifySwitchFields(
  path: string,
  fields: [string, unknown][],
  id: string,
  ctx: ToolContext,
) {
  for (const [key, value] of fields) {
    if (key === "copy-from") continue;
    if (key === "comment") {
      const check = new Cmd(`${path} print count-only where`)
        .set(".id", id)
        .raw("and")
        .set("comment", String(value));
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
        return false;
      continue;
    }
    const read = new Cmd(`${path} get`).set("number", id).set("value-name", key);
    const current = await switchValue(ctx, read.build(), switchTableLists.has(key));
    if (
      current === undefined ||
      (typeof value === "string" && !switchTableLists.has(key)
        ? current !== value
        : !switchMatchesValue(key, String(value), current))
    )
      return false;
  }
  return true;
}

export async function applySwitchUpdate(
  ctx: ToolContext,
  path: SwitchPath,
  selector: string,
  cmd: Cmd,
  requested: Requested,
  input: Record<string, unknown> & {
    unset?: string[];
    confirm_l3_offloading?: boolean;
    l3_hw_offloading?: boolean;
  },
) {
  if (input.unset?.some((key) => input[key.replaceAll("-", "_")] !== undefined))
    return "Error: Cannot set and unset the same switch property.";
  const controls: Record<string, z.ZodType> = path.endsWith(" port") ? portControls : chipControls;
  for (const field of Object.keys(controls)) {
    const value = input[field];
    if (typeof value === "boolean" || typeof value === "number" || typeof value === "string")
      requested[field.replaceAll("_", "-")] = value;
  }
  cmd.unset(input.unset);
  if (cmd.build() === `${path} set` && Object.values(requested).every((v) => v === undefined))
    return "No updates specified.";
  const error = routingChangeError(input);
  if (error) return error;
  const mirrors = Object.entries(requested).filter(
    ([key, value]) =>
      key.startsWith("mirror-") && value !== undefined && value !== false && value !== "none",
  );
  if (mirrors.length && input.confirm_mirroring !== true)
    return "Error: Check authorization and the analyzer destination before setting confirm_mirroring=true.";
  if (
    requested["mirror-source"] &&
    requested["mirror-source"] !== "none" &&
    requested["mirror-source"] === requested["mirror-target"]
  )
    return "Error: Select distinct mirror source and destination ports.";
  const id = await switchRow(ctx, path, selector);
  if (!id) return "Error: Expected a single accessible switch row.";
  const checks = [];
  for (const [key, value] of Object.entries(requested)) {
    if (value === undefined) continue;
    if (typeof value === "boolean") cmd.bool(key, value);
    else cmd.set(key, value);
    const get = new Cmd(`${path} get`).set("number", id).set("value-name", key);
    const field = key.replaceAll("-", "_");
    const list = Object.hasOwn(crsPortLists, field) || Object.hasOwn(crsChipLists, field);
    checks.push({ read: get.build(), key, expected: String(value), spec: controls[field], list });
  }
  // Hardware-specific fields can be absent even on the same RouterOS version.
  for (const { read, key, spec, list } of checks) {
    const current = await switchValue(ctx, read, list);
    if (current === undefined || (key.startsWith("mirror-") && looksLikeError(current)))
      return "Error: Requested switch setting unavailable on this row. No change sent.";
    if (list && current === "") continue;
    const available =
      typeof requested[key] === "boolean"
        ? current === "true" || current === "false"
        : spec
          ? spec.safeParse(current).success
          : chipNumber.test(current);
    if (!available)
      return "Error: Requested switch setting unavailable on this row. No change sent.";
  }
  const write = cmd.set("numbers", id).build();
  // A partial port name can resolve on another chip. Check membership in the write script.
  const guards: string[] = [];
  for (const [, value] of mirrors) {
    if (typeof value !== "string" || value === "cpu") continue;
    const port = path.endsWith(" port");
    const chip = new Cmd(`${path} get`)
      .set("number", id)
      .set("value-name", port ? "switch" : "name");
    const find = new Cmd("/interface ethernet switch port find where")
      .set("name", value)
      .raw(`and switch=[${chip.build()}]`);
    if (port) find.raw("and").raw(`.id!=${id}`);
    guards.push(`[:len [${find.build()}]]=1`);
  }
  const result = guards.length
    ? await executeMikrotikCommand(
        `:if (${guards.join(" and ")}) do={ ${write}; :put "accepted" }`,
        ctx,
      ).catch(() => "")
    : await executeMikrotikCommand(write, ctx);
  if (looksLikeError(result)) return "Error: RouterOS rejected the switch update.";
  if (guards.length && result.trim() !== "accepted")
    return "Error: Mirror assignment unconfirmed. Verify exact port names and chip membership before retrying.";
  for (const { read, key, expected, list } of checks) {
    const current = await switchValue(ctx, read, list);
    if (current === undefined || !switchMatchesValue(key, expected, current))
      return "Error: Switch readback differs or is unavailable. Inspect the row before retrying.";
  }
  const detail = new Cmd(`${path} print detail where`).set(".id", id);
  const data = await executeMikrotikCommand(detail.build(), ctx);
  if (isEmpty(data) || looksLikeError(data))
    return "Error: Switch update unconfirmed. Refresh before retrying.";
  return `${path.endsWith(" port") ? "Switch port" : "Switch"} updated successfully:\n\n${data}`;
}
