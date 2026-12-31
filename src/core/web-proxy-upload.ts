import { isIP } from "node:net";
import { executeMikrotikCommand } from "./connector";
import type { ToolContext } from "./context";
import { parseAccountingUptimeSeconds } from "./openvpn-analytics";
import { assertDeviceAccess } from "./scoped-access";

// The monitor's received and sent counters are both on the download path.
const UPLOAD_COMMAND =
  ':put [/ip proxy get src-address]; :foreach rule in=[/ip firewall mangle find where chain=output and action=mark-routing and comment~"[Pp]roxy"] do={:put ($rule . " " . [/ip firewall mangle get $rule src-address] . " " . [/ip firewall mangle get $rule bytes] . " " . [/ip firewall mangle get $rule protocol] . " " . [/ip firewall mangle get $rule passthrough] . " " . [/ip firewall mangle get $rule disabled] . " " . [/ip firewall mangle get $rule invalid])}; :put [/system resource get uptime]';

export function canReadProxyUpload(device: string, tools?: ToolContext["tools"]) {
  try {
    for (const name of [
      "get_web_proxy",
      "get_firewall_rule_counters",
      "list_mangle_rules",
      "get_system_resources",
    ]) {
      if (tools && !tools.shape(name)) return false;
      assertDeviceAccess([device], name, "READ");
    }
    return true;
  } catch {
    return false;
  }
}

/** Keep decimal byte strings lossless, even when history cannot safely compute a delta. */
export function parseProxyUpload(output: string) {
  const [srcAddress, ...rows] = output.trim().split(/\r?\n/);
  const routerUptimeSeconds = parseAccountingUptimeSeconds(rows.pop());
  const family = isIP(srcAddress);
  if (!family || routerUptimeSeconds === null) return;
  const rules = [];
  for (const row of rows) {
    // RouterOS can omit the source or protocol, leaving an empty column.
    const match = /^(\*[\da-f]+) (\S*) (\d+) (\S*) (true|false) (true|false) (true|false)$/i.exec(
      row,
    );
    if (!match) return;
    const [, id, source, bytes, protocol, pass, disabled, invalid] = match;
    const rule = {
      id,
      srcAddress: source,
      bytes,
      protocol,
      passthrough: pass.toLowerCase() === "true",
      disabled: disabled.toLowerCase() === "true",
      invalid: invalid.toLowerCase() === "true",
    };
    const matched =
      family === 4 &&
      srcAddress !== "0.0.0.0" &&
      source.replace(/\/32$/, "") === srcAddress &&
      protocol.toLowerCase() === "tcp" &&
      !rule.passthrough &&
      !rule.disabled &&
      !rule.invalid &&
      Number.isSafeInteger(Number(bytes));
    rules.push({ ...rule, matched });
  }
  return { srcAddress, routerUptimeSeconds, rules };
}

export async function readProxyUpload(ctx: ToolContext) {
  return parseProxyUpload(await executeMikrotikCommand(UPLOAD_COMMAND, ctx));
}
