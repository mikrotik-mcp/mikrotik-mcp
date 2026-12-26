import { z } from "zod";
import { defineTool, DANGEROUS } from "../../core/registry";
import { action, manage } from "./manage";
import { label, table } from "./read";
const priority = z.union([z.literal("auto"), z.number().int().min(0).max(255)]);
const input = z.object({
  ...action,
  name: label.optional(),
  domain: priority.optional(),
  profile: z.enum(["default", "802.1as", "g8275.1", "aes67", "smpte-2059"]).optional(),
  priority1: priority.optional(),
  priority2: priority.optional(),
  delay_mode: z.enum(["auto", "e2e", "p2p"]).optional(),
  transport: z.enum(["auto", "ipv4", "l2-non-forwardable", "l2-forwardable"]).optional(),
  ptp_mode: z.enum(["ordinary-clock", "transparent-clock"]).optional(),
});
export const managePtpClock = defineTool({
  name: "manage_ptp_clock",
  title: "Manage a PTP clock",
  description:
    "Preview or change a hardware PTP clock. Add requires a name. Removal requires an empty port list. Supply stable IDs from read_routeros_table. Verify the returned settings and synchronization separately.",
  annotations: DANGEROUS,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    if (a.action === "add" && !a.name) return "Error: Name required.";
    return manage(
      ctx,
      "/system ptp",
      a,
      {
        name: a.name,
        domain: a.domain,
        priority1: a.priority1,
        priority2: a.priority2,
        profile: a.profile,
        "delay-mode": a.delay_mode,
        "ptp-mode": a.ptp_mode,
        transport: a.transport,
      },
      "name,domain,priority1,priority2,profile,delay-mode,ptp-mode,transport",
      async (row) => {
        if (a.action !== "remove") return;
        if (!row?.name) return "Clock name unknown.";
        const ports = await table(ctx, "/system ptp port", "ptp,interface", { ptp: row.name });
        if (!ports || ports.length) return "Verify and detach clock ports first.";
      },
    );
  },
});
