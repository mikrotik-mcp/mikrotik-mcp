import { crsPortControls, crsChipControls, switchNumber } from "../core/schema";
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
const chipNumber = /^(?:[0-9]+|0x[0-9a-f]+)$/i;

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
  const controls: Record<string, z.ZodType> = path.endsWith(" port")
    ? crsPortControls
    : crsChipControls;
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
  const idInput = selector.startsWith("*");
  if (idInput && !rowId.safeParse(selector).success) return "Error: Invalid switch row ID.";
  const id = await resolveSingleRowId(
    path,
    "name",
    idInput ? undefined : selector,
    idInput ? selector : undefined,
    ctx,
  );
  if (!id) return "Error: Expected a single accessible switch row.";
  const checks: [string, string, z.ZodType | undefined][] = [];
  for (const [key, value] of Object.entries(requested)) {
    if (value === undefined) continue;
    if (typeof value === "boolean") cmd.bool(key, value);
    else cmd.set(key, value);
    const get = new Cmd(`${path} get`).set("number", id).set("value-name", key);
    checks.push([`:put [${get.build()}]`, String(value), controls[key.replaceAll("-", "_")]]);
  }
  // Hardware-specific fields can be absent even on the same RouterOS version.
  for (const [read, expected, spec] of checks) {
    const current = (await executeMikrotikCommand(read, ctx).catch(() => "")).trim();
    const available =
      expected === "true" || expected === "false"
        ? current === "true" || current === "false"
        : spec
          ? spec.safeParse(current).success
          : chipNumber.test(current);
    if (!available)
      return "Error: Requested switch setting unavailable on this row. No change sent.";
  }
  const result = await executeMikrotikCommand(cmd.set("numbers", id).build(), ctx);
  if (looksLikeError(result)) return "Error: RouterOS rejected the switch update.";
  for (const [read, expected] of checks) {
    const current = await executeMikrotikCommand(read, ctx).catch(() => "");
    // Some chips print the decimal equivalent of a hexadecimal TPID.
    if (
      chipNumber.test(expected) &&
      chipNumber.test(current.trim()) &&
      Number(current) === Number(expected)
    )
      continue;
    if (current.trim() !== expected)
      return "Error: Switch readback differs or is unavailable. Inspect the row before retrying.";
  }
  const detail = new Cmd(`${path} print detail where`).set(".id", id);
  const data = await executeMikrotikCommand(detail.build(), ctx);
  if (isEmpty(data) || looksLikeError(data))
    return "Error: Switch update unconfirmed. Refresh before retrying.";
  return `${path.endsWith(" port") ? "Switch port" : "Switch"} updated successfully:\n\n${data}`;
}
