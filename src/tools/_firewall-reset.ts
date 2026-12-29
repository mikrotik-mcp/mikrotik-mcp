import { z } from "zod";
import ipaddr from "ipaddr.js";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, quoted, yesno } from "../core/routeros";
import { bridgeFirewallTools } from "./bridge-firewall";
import { firewallFilterTools } from "./firewall-filter";
import { firewallRawTools } from "./firewall-raw";
import { firewallMangleTools } from "./firewall-mangle";
import { firewallNatTools } from "./firewall-nat";
import { ipv6FirewallFilterTools } from "./ipv6-firewall-filter";
import { ipv6FirewallRawTools } from "./ipv6-firewall-raw";
import { ipv6FirewallMangleTools } from "./ipv6-firewall-mangle";
import { ipv6FirewallNatTools } from "./ipv6-firewall-nat";

type Values = Record<string, string | number | boolean>;

// Reuse the rule input types without invoking a creation handler.
const schemas = new Map(
  [
    ...bridgeFirewallTools,
    ...firewallFilterTools,
    ...firewallRawTools,
    ...firewallMangleTools,
    ...firewallNatTools,
    ...ipv6FirewallFilterTools,
    ...ipv6FirewallRawTools,
    ...ipv6FirewallMangleTools,
    ...ipv6FirewallNatTools,
  ]
    .filter((t) => t.name.startsWith("create_"))
    .map((t) => [t.name, z.strictObject(t.inputSchema!)] as const),
);

/** Keep replacement rules inactive until the operator has reviewed any cleared matchers. */
export async function firewallResetError(ctx: ToolContext, menu: string, values: Values) {
  const bridge = menu.startsWith("/interface/bridge/");
  const family = bridge ? "bridge_" : menu.startsWith("/ipv6/") ? "ipv6_" : "";
  const schema = schemas.get(`create_${family}${menu.split("/").at(-1)}_rule`);
  const { action, chain, disabled } = values;
  if (
    disabled !== true ||
    typeof chain !== "string" ||
    !chain.trim() ||
    chain !== chain.trim() ||
    typeof action !== "string" ||
    action.startsWith("sniff-")
  )
    return "Error: Supply chain, a supported non-capture action and disabled=true.";
  const input = Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k.replaceAll(/[.-]/g, "_"), v]),
  );
  const parsed = schema?.safeParse(input);
  if (!parsed?.success)
    return `Error: Invalid firewall reset field ${parsed?.error.issues[0]?.path.join(".") || menu}. Check the corresponding rule creation tool.`;
  if ((action === "jump") !== !!values["jump-target"])
    return "Error: Supply jump-target exactly when action=jump.";
  if (action.endsWith("-to-address-list") && !values["address-list"])
    return "Error: Supply address-list for the selected action.";
  if (values["same-not-by-dst"] !== undefined && action !== "same")
    return "Error: same-not-by-dst requires action=same.";
  if (
    values["randomise-ports"] !== undefined &&
    !["masquerade", "src-nat", "dst-nat", "redirect"].includes(action)
  )
    return "Error: randomise-ports requires port translation.";
  for (const [k, v] of Object.entries(values)) {
    if (typeof v !== "string") continue;
    if (!v.trim() && k !== "comment" && k !== "log-prefix")
      return `Error: Omit ${k} to restore its default.`;
    if (bridge && ["src-port", "dst-port"].includes(k) && v.includes(","))
      return "Error: Use one port or range per bridge matcher.";
    if (!/^(?:in|out)-(?:interface|bridge|bridge-port)(?:-list)?$/.test(k)) continue;
    const path = k.endsWith("-list") ? "/interface list" : "/interface";
    const find = new Cmd(`${path} find where`).raw(`name=${quoted(v.replace(/^!/, ""))}`);
    if ((await executeMikrotikCommand(`:put [:len [${find.build()}]]`, ctx)).trim() !== "1")
      return `Error: Supply an exact existing name for ${k}.`;
  }
}

/** Recheck the stable ID and inactive state in the same RouterOS statement as the reset. */
export function guardedFirewallReset(cmd: Cmd, path: string, id: string) {
  const find = new Cmd(`${path} find where`).set(".id", id).raw("and disabled=yes and !dynamic");
  return `:if ([:len [${find.build()}]]=1) do={ ${cmd.build()} } else={ :put "skipped" }`;
}

/** Bind approval to the complete rule, including matchers omitted from the requested replacement. */
export async function firewallSnapshot(ctx: ToolContext, path: string, id: string) {
  const read = new Cmd(`${path} print as-value where`)
    .set(".id", id)
    .raw("and disabled=yes and !dynamic");
  try {
    const rows: unknown = JSON.parse(await executeMikrotikCommand(read.jsonResult(true), ctx));
    if (!Array.isArray(rows) || rows.length !== 1) return;
    const [row] = rows;
    if (
      row?.[".id"] !== id.toUpperCase() ||
      row.dynamic !== false ||
      row.disabled !== true ||
      !row.chain ||
      !row.action
    )
      return;
    return JSON.stringify(row);
  } catch {
    // Unreadable state cannot authorize or verify a reset.
    return undefined;
  }
}

/** RouterOS renders IPv6 hosts with /128 and IPv4 hosts without /32. */
function address(value: string) {
  const [host, bits, ...rest] = value.replace(/^!/, "").split("/");
  if (!host || rest.length || !ipaddr.isValid(host)) return value;
  const ip = ipaddr.parse(host);
  return `${value.startsWith("!") ? "!" : ""}${ip.toString()}/${bits ?? (ip.kind() === "ipv4" ? 32 : 128)}`;
}

/** Compare every requested matcher and action field, including explicit false and cleared text. */
export function firewallMatches(saved: Record<string, unknown>, values: Values) {
  return (
    saved.invalid === false &&
    Object.entries(values).every(([key, want]) => {
      const got = saved[key];
      if (got === undefined) return key === "comment" && want === "";
      if (typeof want === "boolean") return got === want || got === yesno(want);
      const expected = String(want);
      if (typeof got !== "string" && typeof got !== "number") return false;
      const actual = String(got);
      if (actual === expected) return true;
      if (["src-address", "dst-address", "src-address6", "dst-address6"].includes(key))
        return address(actual) === address(expected);
      if (["connection-state", "connection-nat-state", "tcp-flags"].includes(key))
        return actual.split(",").sort().join(",") === expected.split(",").sort().join(",");
      return false;
    })
  );
}
