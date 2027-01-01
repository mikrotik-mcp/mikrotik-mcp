import { routerOSVersion, isRouterOS7172 } from "../core/routeros-v6";
import { z } from "zod";
import ipaddr from "ipaddr.js";
import type { ToolContext } from "../core/context";
import { routingBgpTools, unnumberedBgpError, bgpReferenceError } from "./routing-bgp";
import { bgpFileError } from "./_bgp-output";

const schemas = new Map(
  routingBgpTools
    .filter((tool) => tool.name === "add_bgp_connection" || tool.name === "add_bgp_template")
    .map((tool) => [tool.name, z.strictObject(tool.inputSchema!)] as const),
);

/** Check local policy and peer selectors before replacing a disabled BGP row. */
export async function bgpResetError(
  ctx: ToolContext,
  menu: string,
  values: Record<string, string | number | boolean>,
) {
  const connection = menu.endsWith("/connection");
  if (
    connection &&
    ((!values.instance && !isRouterOS7172(await routerOSVersion(ctx.device))) ||
      !values["local.role"] ||
      (!values["remote.address"] && !values["local.address"]))
  )
    return "Error: Supply instance, local.role and either remote.address or a local interface for unnumbered BGP.";
  const input: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (typeof v === "string" && !v.trim() && k !== "comment")
      return `Error: Omit ${k} to restore its default.`;
    const field =
      k === "afi"
        ? "address_families"
        : k === "output.filter-chain"
          ? "output_filter"
          : k.replaceAll(/[.-]/g, "_");
    if (k === "hold-time" || k === "keepalive-time") input[field] = String(v);
    else if (
      /^(?:input\.(?:allow-as|limit-process-routes-ipv[46]|affinity)|output\.(?:affinity|default-prepend)|(?:remote|local)\.(?:port|ttl))$/.test(
        k,
      ) &&
      typeof v === "string" &&
      /^\d+$/.test(v)
    ) {
      if (v.length > 1 && v.startsWith("0"))
        return `Error: Supply decimal digits without leading zeros for ${k}.`;
      input[field] = Number(v);
    } else input[field] = v;
  }
  const parsed = schemas
    .get(connection ? "add_bgp_connection" : "add_bgp_template")!
    .safeParse(input);
  if (!parsed.success)
    return `Error: Invalid BGP field ${parsed.error.issues[0]?.path.join(".")}. Check the corresponding add tool.`;
  if (connection && values["remote.address"] === undefined) {
    const problem = await unnumberedBgpError(ctx, String(values["local.address"]));
    if (problem) return problem;
  }
  if (connection) {
    const error = await bgpReferenceError(ctx, values);
    if (error) return error;
  }
  if (typeof values["save-to"] === "string") return bgpFileError(ctx, values["save-to"]);
}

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

/** Preserve prefix lengths for listeners. A single host and a prefix are distinct RouterOS types. */
export function bgpAddressText(value: string) {
  const [addr, bits, ...rest] = value.split("/");
  if (!addr || rest.length || !ipaddr.isValid(addr)) return value;
  return ipaddr.parse(addr).toString() + (bits === undefined ? "" : `/${bits}`);
}
