import { isRouterOS6 } from "../core/routeros-v6";
import type { ToolContext } from "../core/context";
import { Cmd, quoted, yesno } from "../core/routeros";
import { routerOSDurationNanos } from "../core/routeros-time";
import { scaledValue } from "../core/routeros-parse";
import { routeSources, rpkiSeconds } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { canonicalAddress } from "./_row-operation";

type Fields = Record<string, string | number | boolean | undefined>;

export const bgpWarnings: Record<string, string> = {
  "/routing/bgp/instance":
    "Reset clears omitted AS, router ID, cluster ID, routing table, VRF and path selection overrides. Check every dependent peer before confirming.",
  "/routing/bgp/evpn":
    "Repeat the name, VRF, VNI, RD and route targets to preserve them. Reset can assign an automatic name and clear the entire bundle.",
  "/routing/bgp/vpn":
    "Repeat the name, route targets, filters, export.redistribute and legacy import.router-id to preserve them. Reset can assign an automatic name.",
  "/routing/bgp/vpls":
    "Repeat the name, bridge settings, signaling ID, pseudowire settings and route targets to preserve them. An enabled row needs either site-id or cisco-id.",
  "/routing/rpki":
    "Reset clears omitted validation timers, preference and VRF. Verify the active validator and synchronization after changing the group.",
};

/** AS-Dot notation is independently normalized on each side of a confederation. */
export function bgpAsText(value: string) {
  return value
    .split("/")
    .map((part) => {
      const [hi, lo] = part.split(".");
      return lo === undefined ? hi : String(Number(hi) * 65536 + Number(lo));
    })
    .join("/");
}

/** Compare the saved RouterOS text, including explicit false, independently of CLI display formatting. */
function savedValue(key: string, value: string | number | boolean) {
  if (typeof value === "boolean") return yesno(value);
  const text = String(value);
  if (key === "as") return bgpAsText(text);
  if (key === "multipath") return String(scaledValue(text));
  if (key === "address") return canonicalAddress(text);
  if (key === "peer") {
    const [ip, vrf] = text.split("@");
    return canonicalAddress(ip!) + (vrf ? `@${vrf}` : "");
  }
  if (key === "mac-address") return text.toUpperCase();
  if (key === "bridge-horizon" && text === "0") return "none";
  if (key.endsWith("-interval")) return String(rpkiSeconds(value));
  if (key === "export.redistribute") {
    const sources = new Set(text.split(","));
    return routeSources.filter((source) => sources.has(source)).join(",");
  }
  if (key === "vni")
    return text
      .split(",")
      .map((part) => {
        const [lo, hi] = part.split("-").map(Number);
        return hi === undefined || lo === hi ? String(lo) : `${lo}-${hi}`;
      })
      .join(",");
  return text;
}

/** get as-string keeps a route target such as 65000:55 from being converted to a time. */
export async function verifyBgpRow(
  ctx: ToolContext,
  path: string,
  id: string,
  fields: Fields,
  unset: string[] = [],
) {
  const legacy = path === "/routing bgp instance" && (await isRouterOS6(ctx));
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  for (const key of new Set([...Object.keys(fields), ...unset])) {
    const value = fields[key];
    if (
      key === "copy-from" ||
      key === "place-before" ||
      key === "local-pref" ||
      (value === undefined && !unset.includes(key))
    )
      continue;
    if (legacy) {
      const expected =
        key === "routing-table" && value === "main"
          ? ""
          : value === undefined
            ? ""
            : typeof value === "boolean"
              ? String(value)
              : savedValue(key, value);
      check.raw(`and ([:tostr $${quoted(key)}]=${quoted(expected)})`);
      continue;
    }
    const saved = `[:tostr [${path} get number=$".id" value-name=${quoted(key)} as-string]]`;
    if (key === "arp-timeout" && value !== undefined) {
      const auto = value === "auto" || routerOSDurationNanos(String(value)) === 0n;
      check.raw(
        auto
          ? `and (${saved}="auto")`
          : `and ([:totime ${saved}]=[:totime ${quoted(String(value))}])`,
      );
      continue;
    }
    // VPN, EVPN and VPLS assign a generated name on reset.
    if (key === "name" && value === undefined) check.raw(`and ([:len ${saved}]>0)`);
    else check.raw(`and (${saved}=${quoted(value === undefined ? "" : savedValue(key, value))})`);
  }
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: Routing change unconfirmed. Inspect the selected row before retrying.";
}
