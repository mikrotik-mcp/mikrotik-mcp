import { z } from "zod";
import ipaddr from "ipaddr.js";
import type { ToolContext } from "../core/context";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { routingBgpTools, unnumberedBgpError } from "./routing-bgp";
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
    (!values.instance ||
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
  const refs = {
    instance: "/routing bgp instance",
    templates: "/routing bgp template",
    "routing-table": "/routing table",
    vrf: "/ip vrf",
  };
  for (const [k, path] of Object.entries(refs)) {
    if (values[k] === undefined) continue;
    const names = k === "templates" ? String(values[k]).split(",") : [String(values[k])];
    if (
      new Set(names).size !== names.length ||
      (!connection && k === "templates" && names.includes(String(values.name)))
    )
      return "Error: Do not repeat templates or reference the template itself.";
    for (const name of names) {
      const query = new Cmd(`${path} print count-only where`).raw(`name=${quoted(name)}`);
      if (!name.trim() || (await executeMikrotikCommand(query.build(), ctx)).trim() !== "1")
        return `Error: Supply an exact existing name for ${k}.`;
    }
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
