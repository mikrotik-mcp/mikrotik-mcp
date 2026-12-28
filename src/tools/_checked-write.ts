import { addVerifiedRow } from "./_create-rule";
import { routingChangeError } from "./_switch-update";
import type { ToolContext } from "../core/context";
import { Cmd, looksLikeError, yesno, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";

export async function inspectArguments(path: string, ctx: ToolContext, exact = false) {
  const cmd = new Cmd("/console inspect")
    .set("request", "child")
    .set("path", path.slice(1).replaceAll("/", ","))
    .raw("without-paging");
  const reply = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
  if (looksLikeError(reply)) return;
  if (exact && reply.match(/^\s*self\s+(\S+)\s+cmd\b/m)?.[1] !== path.split("/").at(-1)) return;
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
    copy_from?: string;
    unset?: string[];
    hello_time?: string;
    l3_hw_offloading?: boolean;
    confirm_l3_offloading?: boolean;
  },
  command: string | Cmd,
  ctx: ToolContext,
) {
  const key = menu === "/interface/bridge" ? "hello-time" : "l3-hw-offloading";
  if (menu === "/interface/vlan") {
    const error = routingChangeError(input);
    if (error) return error;
    if (input.copy_from && input.l3_hw_offloading === undefined && !input.confirm_l3_offloading) {
      const check = new Cmd("/interface vlan print count-only where")
        .set(".id", input.copy_from)
        .raw("and l3-hw-offloading=yes");
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
        return "Error: Review inherited hardware routing and set confirm_l3_offloading=true.";
    }
  } else if (input.unset?.some((k) => k.replaceAll("_", "-") === key))
    return `Error: Set ${key} explicitly instead of unsetting it.`;
  const value = menu === "/interface/bridge" ? input.hello_time : input.l3_hw_offloading;
  const write = () =>
    typeof command === "string"
      ? executeMikrotikCommand(command, ctx)
      : input.copy_from
        ? addVerifiedRow(menu.replace("/interface/", "/interface "), command, ctx, input)
        : executeMikrotikCommand(command.build(), ctx);
  if (value === undefined) return write();
  const args = await inspectArguments(`${menu}/${operation}`, ctx).catch(() => undefined);
  if (!args?.has(key)) return `Error: ${key} unavailable for ${operation}. No change sent.`;
  const result = await write();
  if (result.startsWith("Error:") || looksLikeError(result)) return result;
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

export async function eventScriptError(
  ctx: ToolContext,
  names: (string | undefined)[],
  confirmed: boolean | undefined,
  netwatch = false,
) {
  for (const name of new Set(names)) {
    if (name === undefined) continue;
    if (!confirmed) return "Error: Review the saved scripts and set confirm_scripts=true.";
    const find = new Cmd("/system script find where")
      .set("name", name)
      .raw("and")
      .bool("dont-require-permissions", false);
    const id = (
      await executeMikrotikCommand(new Cmd(":put").raw(`[${find.build()}]`).build(), ctx)
    ).trim();
    if (!/^\*[0-9a-fA-F]+$/.test(id))
      return "Error: Expected a single saved script with permission checks enabled.";
    if (netwatch) {
      const read = new Cmd("/system script get").set("number", id).set("value-name", "policy");
      const policies = (
        await executeMikrotikCommand(new Cmd(":put").raw(`[${read.build()}]`).build(), ctx)
      ).trim();
      if (
        !policies
          .split(/[;,]/)
          .every((key) => ["read", "write", "test", "reboot"].includes(key.trim()))
      )
        return "Error: Netwatch scripts are limited to read, write, test and reboot.";
    }
  }
}

// Check references on-device. A previous binding may contain an inline script.
export async function eventScriptsMatch(
  ctx: ToolContext,
  path: "/tool netwatch" | "/ip dhcp-server alert",
  id: string,
  expected: Partial<
    Record<"on-alert" | "up-script" | "down-script" | "test-script", string | undefined>
  >,
) {
  const match = new Cmd(`${path} find where`).set(".id", id);
  const checks = [`[:len [${match.build()}]]=1`];
  for (const [field, name] of Object.entries(expected)) {
    if (name === undefined) continue;
    const get = new Cmd(`${path} get`).set("number", id).set("value-name", field);
    checks.push(`[:tostr [${get.build()}]]=${quoted(name)}`);
  }
  if (checks.length === 1) return true;
  const cmd = new Cmd(":put").raw(`((${checks.join(") and (")}))`);
  return (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim() === "true";
}
