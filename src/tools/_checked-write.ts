import { routingChangeError } from "./_switch-update";
import type { ToolContext } from "../core/context";
import { Cmd, looksLikeError, yesno } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";

export async function inspectArguments(path: string, ctx: ToolContext) {
  const cmd = new Cmd("/console inspect")
    .set("request", "child")
    .set("path", path.slice(1).replaceAll("/", ","))
    .raw("without-paging");
  const reply = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
  if (looksLikeError(reply)) return;
  return new Set(Array.from(reply.matchAll(/^\s*child\s+(\S+)\s+arg\b/gm), (m) => m[1]!));
}

// These documented fields are missing on some builds. Check the actual operation,
// then verify the saved value even if RouterOS accepted the command silently.
export async function writeInterface(
  menu: "/interface/bridge" | "/interface/vlan",
  operation: "add" | "set",
  input: {
    name: string;
    new_name?: string;
    unset?: string[];
    hello_time?: string;
    l3_hw_offloading?: boolean;
    confirm_l3_offloading?: boolean;
  },
  command: string,
  ctx: ToolContext,
) {
  const key = menu === "/interface/bridge" ? "hello-time" : "l3-hw-offloading";
  if (menu === "/interface/vlan") {
    const error = routingChangeError(input);
    if (error) return error;
  } else if (input.unset?.some((k) => k.replaceAll("_", "-") === key))
    return `Error: Set ${key} explicitly instead of unsetting it.`;
  const value = menu === "/interface/bridge" ? input.hello_time : input.l3_hw_offloading;
  if (value === undefined) return executeMikrotikCommand(command, ctx);
  const args = await inspectArguments(`${menu}/${operation}`, ctx).catch(() => undefined);
  if (!args?.has(key)) return `Error: ${key} unavailable for ${operation}. No change sent.`;
  const result = await executeMikrotikCommand(command, ctx);
  if (looksLikeError(result)) return result;
  const count = new Cmd(
    `${menu === "/interface/bridge" ? "/interface bridge" : "/interface vlan"} print count-only where`,
  )
    .set("name", input.new_name ?? input.name)
    .raw("and")
    .set(key, typeof value === "boolean" ? yesno(value) : value);
  if ((await executeMikrotikCommand(count.build(), ctx).catch(() => "")).trim() !== "1")
    return `Error: ${key} readback unconfirmed. Inspect the interface before retrying.`;
  return result;
}
