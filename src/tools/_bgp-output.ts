import { z } from "zod";
import type { ToolContext } from "../core/context";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";

export const bgpOutputFile = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,56}\.pcap$/)
  .describe(
    "New local .pcap filename for BGP protocol diagnostics. May store sensitive routing data and consume disk space.",
  );

// A disabled connection can reserve a filename long before the first file appears.
export async function bgpFileError(ctx: ToolContext, file: string) {
  const checks = ["/file", "/routing bgp connection", "/routing bgp template"].map((path) => {
    const field = path === "/file" ? "name" : "save-to";
    const find = new Cmd(`${path} find where`).raw(`${field}=${quoted(file)}`).build();
    return `[:len [${find}]]`;
  });
  const result = await executeMikrotikCommand(
    new Cmd(`:put (${checks.join(" + ")})`).build(),
    ctx,
  ).catch(() => "");
  if (result.trim() !== "0")
    return "Error: Choose a new filename unused by files, BGP connections or templates.";
}

export async function checkBgpOutput(
  ctx: ToolContext,
  path: "/routing bgp connection" | "/routing bgp template",
  id: string,
  file?: string,
) {
  const cmd = new Cmd(`${path} print count-only where`)
    .set(".id", id)
    .raw(file ? `and save-to=${quoted(file)}` : "and !save-to");
  if ((await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: BGP save-to setting unconfirmed. Verify the row before retrying.";
}
