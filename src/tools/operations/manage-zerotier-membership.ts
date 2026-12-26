import { z } from "zod";
import { defineTool, DANGEROUS } from "../../core/registry";
import { action, manage } from "./manage";
import { label, ip, table } from "./read";

const input = z.object({
  ...action,
  action: z.enum(["add", "remove"]),
  network: label,
  zt_address: z.string().regex(/^[0-9a-fA-F]{10}$/),
  name: label.optional(),
  ip_address: ip.optional(),
});
export const manageZerotierMembership = defineTool({
  name: "manage_zerotier_membership",
  title: "Manage ZeroTier controller membership",
  description:
    "Preview, add or remove a member of the local ZeroTier controller. New members are always unauthorized. Grant access separately with manage_zerotier_member. Deletion verifies network, node and stable row ID.",
  annotations: DANGEROUS,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const path = "/zerotier controller member";
    if (a.action === "remove" && (a.name || a.ip_address))
      return "Error: Remove accepts identity only.";
    return manage(
      ctx,
      path,
      a,
      a.action === "add"
        ? {
            network: a.network,
            "zt-address": a.zt_address,
            authorized: false,
            name: a.name,
            "ip-address": a.ip_address,
          }
        : {},
      "network,zt-address,authorized,ip-address,name",
      async (row) => {
        if (a.action === "remove") {
          if (
            row?.network !== a.network ||
            row?.["zt-address"]?.toLowerCase() !== a.zt_address.toLowerCase()
          )
            return "Member identity changed.";
        } else {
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
