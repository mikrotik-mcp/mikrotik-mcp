import { z } from "zod";
import { defineTool, DANGEROUS } from "../../core/registry";
import { rowId } from "../_row-operation";
import { manage } from "./manage";
import { label } from "./read";

const input = z.object({
  id: rowId,
  tx_manager: label,
  traffic_class: z.number().int().min(0).max(7),
  schedule: z.enum(["strict-priority", "low-priority-group", "high-priority-group"]).optional(),
  weight: z.number().int().positive().max(65535).optional(),
  queue_buffers: z.number().int().min(1536).max(2147483647).optional(),
  use_shared_buffers: z.boolean().optional(),
  ecn: z.boolean().optional(),
  wred: z.boolean().optional(),
  confirm: z.boolean().default(false),
});
export const manageSwitchTxQueue = defineTool({
  name: "manage_switch_tx_queue",
  title: "Manage a switch transmit queue",
  description:
    "Tune an existing hardware TX manager queue by stable ID. Check the manager and traffic class before writing. Review returned effective WRED and ECN, which depend on chip support. queue_buffers is an explicit byte count.",
  annotations: DANGEROUS,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    return manage(
      ctx,
      "/interface ethernet switch qos tx-manager queue",
      { action: "set", id: a.id, confirm: a.confirm },
      {
        schedule: a.schedule,
        weight: a.weight,
        "queue-buffers": a.queue_buffers,
        "use-shared-buffers": a.use_shared_buffers,
        ecn: a.ecn,
        wred: a.wred,
      },
      "tx-manager,traffic-class,schedule,weight,queue-buffers,use-shared-buffers,ecn,wred,ecn-actual,wred-actual",
      async (row) => {
        if (
          row?.["tx-manager"] !== a.tx_manager ||
          row?.["traffic-class"] !== String(a.traffic_class)
        )
          return "Queue manager or class changed.";
      },
    );
  },
});
