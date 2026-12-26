import { z } from "zod";
import { defineTool, DANGEROUS } from "../../core/registry";
import { action, manage } from "./manage";
import { label, table, parts } from "./read";

const input = z.object({
  ...action,
  kind: z.enum(["ip", "vlan"]),
  map: label.optional(),
  profile: label.optional(),
  dscp: z.number().int().min(0).max(63).optional(),
  pcp: z.number().int().min(0).max(7).optional(),
  dei_only: z.boolean().optional(),
});
export const manageSwitchQosMap = defineTool({
  name: "manage_switch_qos_map",
  title: "Manage switch QoS mapping",
  description:
    "Preview or change a hardware IP DSCP or VLAN PCP mapping. Creation needs map, profile and a code point. Verify the profile and check for overlapping code points before changing a map. Use only on supported switch chips.",
  annotations: DANGEROUS,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const ip = a.kind === "ip",
      field = ip ? "dscp" : "pcp",
      value = ip ? a.dscp : a.pcp;
    if (ip ? a.pcp !== undefined || a.dei_only !== undefined : a.dscp !== undefined)
      return "Error: Selector does not match map type.";
    if (a.action === "add" && (!a.map || !a.profile || value === undefined))
      return "Error: Map, profile and code point required.";
    const root = "/interface ethernet switch qos",
      path = ip ? `${root} map ip` : `${root} map vlan`;
    return manage(
      ctx,
      path,
      a,
      { map: a.map, profile: a.profile, [field]: value, "dei-only": a.dei_only },
      `map,profile,${field}${ip ? "" : ",dei-only"}`,
      async (row) => {
        if (a.action === "remove") return;
        const map = a.map ?? row?.map,
          point = value ?? Number(row?.[field]);
        if (!map || !Number.isInteger(point)) return "Select one code point.";
        if (
          a.profile &&
          (await table(ctx, `${root} profile`, "name", { name: a.profile }))?.length !== 1
        )
          return "Unknown profile.";
        const others = await table(ctx, path, `map,${field}`, { map });
        if (
          !others ||
          others.some((r) =>
            r[".id"]?.toUpperCase() !== a.id?.toUpperCase() || !a.id
              ? !r[field] ||
                parts(r[field]).some((v) => {
                  const [lo, hi] = v.split("-");
                  return (
                    !/^[0-9]+(-[0-9]+)?$/.test(v) ||
                    (point >= Number(lo) && point <= Number(hi ?? lo))
                  );
                })
              : false,
          )
        )
          return "Conflict or incomplete map evidence.";
      },
    );
  },
});
