import { z } from "zod";
import { defineTool, DANGEROUS } from "../../core/registry";
import { contains } from "./address";
import { addSelectors } from "../_create-rule";
import { action, manage } from "./manage";
import { label, ip, table } from "./read";

const input = z.object({
  ...action,
  copy_from: addSelectors.copy_from.describe(
    "Same-network source .id for add only. Supply disabled=true. Access and bridge privileges are not inherited.",
  ),
  network: label,
  zt_address: z.string().regex(/^[0-9a-fA-F]{10}$/),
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
    "Preview, add, edit or remove a local ZeroTier controller member. Supply the controller name as network. New members are unauthorized. Grant access separately with manage_zerotier_member. Edits and removal verify network, node and stable row ID.",
  annotations: DANGEROUS,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const path = "/zerotier controller member";
    if (a.copy_from && (a.action !== "add" || !a.disabled))
      return "Error: Copy only on add with disabled=true.";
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
          : {}),
        name: a.name,
        "ip-address": Array.isArray(a.ip_address) ? a.ip_address.join(",") : a.ip_address,
        bridge: a.bridge ?? (a.copy_from ? false : undefined),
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
              const requested = Array.isArray(a.ip_address) ? a.ip_address : [a.ip_address];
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
          const matches = await table(ctx, path, "network,zt-address", {
            network: a.network,
            "zt-address": a.zt_address,
          });
          if (!matches || matches.length) return "Member already present or membership unknown.";
        }
      },
    );
  },
});
