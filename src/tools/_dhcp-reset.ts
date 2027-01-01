import ipaddr from "ipaddr.js";
import { z } from "zod";
import type { ToolContext } from "../core/context";
import { Cmd, quoted } from "../core/routeros";
import { routerOSDurationNanos } from "../core/routeros-time";
import { dhcpNetworkPrefix, ipv4Netmask } from "../core/schema";
import { resolveSingleRowId, namedReferenceCondition, rowId } from "./_row-operation";
import { executeMikrotikCommand } from "../core/connector";

const network = "/ip/dhcp-server/network";
const lease = "/ip/dhcp-server/lease";
const binding = "/ipv6/dhcp-server/binding";
const identity = ["mac-address", "client-id", "agent-circuit-id", "agent-remote-id"];
type Fields = Record<string, string | number | boolean>;

/** Reset clears omitted addresses and can turn a scoped reservation into a shared one. */
export const dhcpAllocationRules: Readonly<
  Record<string, { required: string[]; warning: string }>
> = {
  [network]: {
    required: ["address"],
    warning:
      "Supply the network address. Omission resets it to 0.0.0.0/0. Repeat any gateway and DNS settings to keep.",
  },
  [lease]: {
    required: ["address", "server", "disabled"],
    warning:
      "Supply the address or pool, server, disabled and a client MAC, client ID or relay identifier. Omitted match criteria are cleared.",
  },
  [binding]: {
    required: ["duid", "iaid", "ia-type", "server", "disabled"],
    warning:
      "Supply the client identity and address or prefix-pool. Reset can make a binding dynamic. The command restores the same row to static immediately.",
  },
};

/** Pin the chosen server or IPv4 pool. DHCPv6 prefix-pool is stored as literal text. */
export async function prepareDhcpAllocation(
  ctx: ToolContext,
  menu: string,
  fields: Fields,
  legacy: boolean,
) {
  if (menu === network) return;
  if (typeof fields.server !== "string" || !fields.server.trim())
    return "Error: Supply the DHCP server name, its stable ID or all.";
  if (menu === lease) {
    if (
      !identity.some(
        (k) =>
          typeof fields[k] === "string" &&
          String(fields[k]).trim() &&
          fields[k] !== "00:00:00:00:00:00",
      )
    )
      return "Error: Supply a client MAC, client-id or relay identifier for the static lease.";
    if (typeof fields.address !== "string" || !fields.address.trim())
      return "Error: Supply the lease address or pool.";
    if (!z.ipv4().safeParse(fields.address).success) {
      const value = fields.address;
      const id = await exactId(ctx, "/ip pool", value);
      if (!id) return "Error: Use an IPv4 address or one existing address pool.";
      fields.address = id;
    }
  } else {
    const address = fields.address;
    if (
      !address &&
      (typeof fields["prefix-pool"] !== "string" ||
        !fields["prefix-pool"].trim() ||
        fields["prefix-pool"] === "static-only")
    )
      return "Error: Supply a binding address or a named prefix-pool.";
    if (legacy && address && fields["prefix-pool"] === undefined)
      fields["prefix-pool"] = "static-only";
  }
  const path = menu === lease ? "/ip dhcp-server" : "/ipv6 dhcp-server";
  const server = fields.server;
  if (server === "all") {
    const count = new Cmd(`${path} print count-only where`).set("name", "all");
    if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== "0")
      return "Error: Cannot verify server=all. Use the stable ID of a server named all.";
  } else {
    const id = await exactId(ctx, path, server);
    if (!id) return "Error: Use all or one exact DHCP server name or stable ID.";
    fields.server = id;
  }
}

function exactId(
  ctx: ToolContext,
  path: "/ip pool" | "/ip dhcp-server" | "/ipv6 dhcp-server",
  value: string,
) {
  const byId = rowId.safeParse(value).success;
  return resolveSingleRowId(path, "name", byId ? undefined : value, byId ? value : undefined, ctx);
}

/** CHR 7.17.2 through 7.26rc4 turn static DHCPv6 bindings dynamic on reset, even when disabled. */
export function allocationCommand(menu: string, id: string, cmd: Cmd) {
  const path = `/${menu.slice(1).replaceAll("/", " ")}`;
  const find = new Cmd(`${path} find where`).set(".id", id).build();
  const pin =
    menu === binding
      ? `; :if ([:len [${find} and dynamic=yes]]=1) do={ ${new Cmd(`${path} make-static`).set("numbers", id).build()} }`
      : "";
  return `:if ([:len [${find} and !dynamic]]=1) do={ ${cmd.build()}${pin} } else={ :put "skipped" }`;
}

/** Compare RouterOS display forms of explicit overrides without reading client data back over SSH. */
export function allocationCondition(menu: string, key: string, raw: Fields[string]) {
  const field = `$"${key}"`;
  if (typeof raw === "boolean") return raw ? `${key}=yes` : `!${key}`;
  let value = String(raw);
  if (key === "server") {
    if (value === "all") value = menu === lease ? "" : "all";
    else
      return namedReferenceCondition(
        menu === lease ? "/ip dhcp-server" : "/ipv6 dhcp-server",
        "server",
        value,
        true,
      );
  }
  if (key === "address") {
    if (menu === network) value = dhcpNetworkPrefix(value)!;
    else if (menu === binding) {
      const [host, bits = "128"] = value.split("/");
      value = `${ipaddr.IPv6.parse(host!).toRFC5952String()}/${bits}`;
    } else if (rowId.safeParse(value).success)
      return namedReferenceCondition("/ip pool", "address", value, true);
    else if (value === "0.0.0.0") value = "";
  }
  if (key === "netmask") {
    const bits = ipv4Netmask.safeParse(value).success
      ? ipaddr.IPv4.parse(value).prefixLengthFromSubnetMask()
      : Number(value);
    return bits ? `netmask=${bits}` : "(!netmask or netmask=0)";
  }
  if (key === "life-time" || key === "lease-time")
    return routerOSDurationNanos(value) === 0n ? `!${key}` : new Cmd("").set(key, value).build();
  if (
    [
      "gateway",
      "dns-server",
      "ntp-server",
      "wins-server",
      "caps-manager",
      "address-lists",
    ].includes(key)
  )
    return `([:tostr [:toarray ${field}]]=${quoted(value.replaceAll(",", ";"))})`;
  if (key === "duid") value = value.toLowerCase();
  if (key === "iaid") value = String(Number(value));
  if (key === "mac-address") value = value.toUpperCase();
  if (key === "agent-circuit-id" || key === "agent-remote-id")
    value = value.replace(/^0x/, "").toUpperCase();
  return `([:tostr ${field}]=${quoted(value)})`;
}
