import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { Cmd } from "../core/routeros";

// A JSON envelope preserves leading/trailing whitespace even when the transport trims stdout.
export async function readScriptField(
  menu: "/system script" | "/ppp profile",
  name: string,
  field: "source" | "on-down",
  ctx: ToolContext,
) {
  const find = new Cmd(`${menu} find where`).set("name", name).build();
  const text = await executeMikrotikCommand(
    `:put [:serialize to=json options=json.no-string-conversion value={"text"=[:tostr [${menu} get [${find}] ${field}]]}]`,
    ctx,
  );
  try {
    const decoded = JSON.parse(text);
    if (typeof decoded?.text === "string") return decoded.text as string;
  } catch {
    /* Never echo malformed source into diagnostics. */
  }
  return { isError: true, text: "Could not read the exact script field." };
}
