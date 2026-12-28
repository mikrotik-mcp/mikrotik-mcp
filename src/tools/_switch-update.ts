import { z } from "zod";
import type { ToolContext } from "../core/context";
import { Cmd, isEmpty, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { resolveSingleRowId, rowId } from "./_row-operation";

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
type Requested = Record<string, number | boolean | undefined>;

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
  const checks: [string, string][] = [];
  for (const [key, value] of Object.entries(requested)) {
    if (value === undefined) continue;
    if (typeof value === "boolean") cmd.bool(key, value);
    else cmd.set(key, value);
    const get = new Cmd(`${path} get`).set("number", id).set("value-name", key);
    checks.push([`:put [${get.build()}]`, String(value)]);
  }
  // Hardware-specific fields can be absent even on the same RouterOS version.
  for (const [read] of checks) {
    const current = await executeMikrotikCommand(read, ctx).catch(() => "");
    if (!/^(?:true|false|[0-9]+)$/.test(current.trim()))
      return "Error: Requested switch setting unavailable on this row. No change sent.";
  }
  const result = await executeMikrotikCommand(cmd.set("numbers", id).build(), ctx);
  if (looksLikeError(result)) return "Error: RouterOS rejected the switch update.";
  for (const [read, expected] of checks) {
    const current = await executeMikrotikCommand(read, ctx).catch(() => "");
    if (current.trim() !== expected)
      return "Error: Switch readback differs or is unavailable. Inspect the row before retrying.";
  }
  const detail = new Cmd(`${path} print detail where`).set(".id", id);
  const data = await executeMikrotikCommand(detail.build(), ctx);
  if (isEmpty(data) || looksLikeError(data))
    return "Error: Switch update unconfirmed. Refresh before retrying.";
  return `${path.endsWith(" port") ? "Switch port" : "Switch"} updated successfully:\n\n${data}`;
}
