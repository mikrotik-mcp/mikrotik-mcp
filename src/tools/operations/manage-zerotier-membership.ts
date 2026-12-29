import { z } from "zod";
import { defineTool, DANGEROUS } from "../../core/registry";
import { contains } from "./address";
import { addSelectors } from "../_create-rule";
import { action, manage } from "./manage";
import { label, ip, table, flag } from "./read";
import { quoteValue, quoted } from "../../core/routeros";

export const nodeAddress = z.string().regex(/^[0-9a-fA-F]{10}$/);
// RouterOS preserves case and compares addresses as strings. Match all hex spellings.
function addressPattern(address: string) {
  return nodeAddress
    .parse(address)
    .toLowerCase()
    .replace(/[a-f]/g, (c) => `[${c}${c.toUpperCase()}]`);
}
export function instanceAddressFilter(identity: string) {
  return `identity.public~${quoted(`^${addressPattern(identity.slice(0, 10))}:`)}`;
}
export function memberAddressFilter(address: string) {
  const lower = nodeAddress.parse(address).toLowerCase();
  const pattern = addressPattern(lower);
  return pattern === lower
    ? `zt-address=${quoteValue(lower)}`
    : `zt-address~${quoted(`^${pattern}$`)}`;
}

const input = z.object({
  ...action,
  copy_from: addSelectors.copy_from.describe(
    "Same-network source .id for add only. Supply disabled=true. Access and bridge privileges are not inherited.",
  ),
  network: label,
  zt_address: nodeAddress,
  new_network: label
    .optional()
    .describe("Replacement controller name. Only for set on disabled, unauthorized members."),
  new_zt_address: nodeAddress
    .optional()
    .describe("Replacement ZeroTier node address. Only for set on disabled, unauthorized members."),
  clear_ip_address: z
    .boolean()
    .optional()
    .describe("Clear all assigned addresses on set. Do not combine with ip_address."),
  name: label.optional(),
  ip_address: z.union([ip, z.array(ip).min(1)]).optional(),
  bridge: z.boolean().optional(),
  disabled: z.boolean().optional(),
  comment: z.string().optional(),
});
export const manageZerotierMembership = defineTool({
  name: "manage_zerotier_membership",
  title: "Manage ZeroTier controller membership",
  description:
    "Preview, add, edit or remove a local ZeroTier controller member. Supply the controller name as network. New members are unauthorized. Grant access separately with manage_zerotier_member. Edits and removal verify the current network, node and stable row ID. To change network or node, supply disabled=true and replace or explicitly clear any assigned IPs. The member must already be disabled and unauthorized. Bridge access is reset.",
  annotations: DANGEROUS,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const path = "/zerotier controller member";
    if (a.copy_from && (a.action !== "add" || !a.disabled))
      return "Error: Copy only on add with disabled=true.";
    const ips = Array.isArray(a.ip_address)
      ? a.ip_address
      : a.ip_address
        ? [a.ip_address]
        : undefined;
    const replace = a.new_network !== undefined || a.new_zt_address !== undefined;
    const network = a.new_network ?? a.network;
    const address = a.new_zt_address ?? a.zt_address;
    if (a.clear_ip_address && (a.ip_address || a.action !== "set"))
      return "Error: Clear IP assignments separately from ip_address on set only.";
    if (replace) {
      if (a.action !== "set" || !a.disabled || a.bridge)
        return "Error: Change member identity only with action=set, disabled=true and bridge off.";
      if (network === a.network && address.toLowerCase() === a.zt_address.toLowerCase())
        return "Error: Supply a different network or node address.";
    }
    return manage(
      ctx,
      path,
      a,
      {
        ...(a.action === "add"
          ? {
              "copy-from": a.copy_from,
              network: a.network,
              "zt-address": a.zt_address,
              authorized: false,
            }
          : replace
            ? { network: a.new_network, "zt-address": a.new_zt_address, authorized: false }
            : {}),
        name: a.name,
        "ip-address": a.clear_ip_address ? "" : ips?.join(","),
        bridge: a.bridge ?? (a.copy_from || replace ? false : undefined),
        disabled: a.disabled,
        comment: a.comment,
      },
      "network,zt-address,authorized,ip-address,name,bridge,disabled,comment",
      async (row) => {
        if (a.action !== "add") {
          if (
            row?.network !== a.network ||
            row?.["zt-address"]?.toLowerCase() !== a.zt_address.toLowerCase()
          )
            return "Member identity changed.";
          if (!replace) return;
          if (!flag(row.disabled) || !["false", "no"].includes(row.authorized ?? ""))
            return "Expected a disabled, unauthorized member.";
          if (row["ip-address"] && !a.ip_address && !a.clear_ip_address)
            return "Supply replacement ip_address or clear_ip_address=true before changing member identity.";
        } else {
          if (a.copy_from) {
            const rows = await table(ctx, path, "network,ip-address", { ".id": a.copy_from }, 1);
            const source = rows?.[0];
            if (
              !source ||
              source[".id"]?.toUpperCase() !== a.copy_from.toUpperCase() ||
              source.network !== a.network
            )
              return "Expected a source member in the same network.";
            if (source["ip-address"]) {
              const assigned = source["ip-address"].split(",").map((value) => value.trim());
              const requested = ips ?? [undefined];
              if (
                assigned.some(
                  (address) =>
                    !ip.safeParse(address).success ||
                    requested.some((value) => !value || contains(address, value)),
                )
              )
                return "Supply different member IP addresses to avoid copying the source assignments.";
            }
          }
        }
        const matches = await table(
          ctx,
          path,
          "network,zt-address",
          { network },
          1,
          memberAddressFilter(address),
        );
        if (!matches || matches.length) return "Member already present or membership unknown.";
      },
      replace || a.clear_ip_address
        ? (row) =>
            row.network === network &&
            row["zt-address"]?.toLowerCase() === address.toLowerCase() &&
            (!a.clear_ip_address || !row["ip-address"]) &&
            (!ips ||
              ips.every((address) =>
                row["ip-address"]?.split(",").some((saved) => contains(saved.trim(), address)),
              )) &&
            (!replace ||
              (flag(row.disabled) &&
                ["false", "no"].includes(row.authorized ?? "") &&
                ["false", "no"].includes(row.bridge ?? "")))
        : undefined,
    );
  },
});
