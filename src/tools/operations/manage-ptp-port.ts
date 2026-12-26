import { z } from "zod";
import { defineTool, DANGEROUS } from "../../core/registry";
import { action, manage } from "./manage";
import { label, table, vlan } from "./read";
const interval = z.number().int().min(-128).max(127);
const input = z.object({
  ...action,
  ptp: label.optional(),
  interface: label.optional(),
  role: z.enum(["bmca", "master", "slave"]).optional(),
  vlan_id: vlan.optional(),
  sync_interval: interval.optional(),
  announce_interval: interval.optional(),
  delay_interval: interval.optional(),
  pdelay_interval: interval.optional(),
});
export const managePtpPort = defineTool({
  name: "manage_ptp_port",
  title: "Manage a PTP port",
  description:
    "Preview, add, edit or remove a PTP port by stable ID. A new port requires ptp and interface. Read the resulting port status separately from write acceptance. A missing status is not a synchronization failure.",
  annotations: DANGEROUS,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    if (a.action === "add" && (!a.ptp || !a.interface)) return "Error: Provide ptp and interface.";
    const result = await manage(
      ctx,
      "/system ptp port",
      a,
      {
        ptp: a.ptp,
        interface: a.interface,
        role: a.role,
        "vlan-id": a.vlan_id,
        "sync-interval": a.sync_interval,
        "announce-interval": a.announce_interval,
        "delay-interval": a.delay_interval,
        "pdelay-interval": a.pdelay_interval,
      },
      "ptp,interface,role,sync-interval,announce-interval,vlan-id,delay-interval,pdelay-interval",
      async () => {
        if (a.ptp && (await table(ctx, "/system ptp", "name", { name: a.ptp }))?.length !== 1)
          return "Verify the clock name.";
      },
    );
    if (!a.confirm || a.action === "remove" || !result.startsWith("{")) return result;
    const data = JSON.parse(result);
    const port = data.after?.interface;
    return JSON.stringify({
      ...data,
      status: port
        ? await table(ctx, "/system ptp status", "interface,state,delay,port-nr,as-capable", {
            interface: port,
          })
        : null,
    });
  },
});
