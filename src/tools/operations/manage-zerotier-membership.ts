import { z } from "zod";
import { defineTool, DANGEROUS } from "../../core/registry";
import { action, manage } from "./manage";
import { label, ip, table } from "./read";

const input = z.object({
  ...action,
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
    return manage(
      ctx,
      path,
      a,
      {
        ...(a.action === "add"
          ? { network: a.network, "zt-address": a.zt_address, authorized: false }
          : {}),
        name: a.name,
        "ip-address": Array.isArray(a.ip_address) ? a.ip_address.join(",") : a.ip_address,
        bridge: a.bridge,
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
