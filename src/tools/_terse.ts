import { z } from "zod";
import { containerColumns } from "./_container-safety";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { hasConsoleError } from "../core/routeros";
import { redactSecrets } from "../utils";
import { redactContainerText } from "../utils/container-redaction";

export const terse = z
  .boolean()
  .optional()
  .describe("Return redacted native terse layout for the first 100 matches, capped at 16 KiB.");
export async function tersePrint(
  menu: "/ip route" | "/ipv6 route" | "/interface" | "/container" | "/system health",
  where: string,
  ctx: ToolContext,
  showIds = false,
) {
  // Use the console so REST cannot normalize field names or quoting.
  const columns = menu === "/container" ? ` proplist=${containerColumns(ctx)}` : "";
  const cmd = `:do { :local ids [${menu} find${where}]; :if ([:len $ids]>0) do={ ${menu} print terse without-paging${showIds ? " show-ids" : ""} from=[:pick $ids 0 100]${columns} }; :if ([:len $ids]>100) do={:put "# more rows omitted"} }`;
  const raw = await executeMikrotikCommand(cmd, ctx, { maxMs: 10000 });
  if (hasConsoleError(raw)) return "Error: Terse inventory read failed.";
  const clean = redactSecrets(menu === "/container" ? redactContainerText(raw) : raw);
  const bytes = Buffer.from(clean);
  return bytes.length > 16384
    ? `${bytes.subarray(0, 16340).toString()}\n# truncated`
    : clean || "No matching items.";
}
