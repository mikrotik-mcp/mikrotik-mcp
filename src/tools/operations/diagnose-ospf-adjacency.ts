import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { scope, label, table, report, flag } from "./read";
import type { Row } from "./read";

const input = z.object({
  device_a: label,
  device_b: label,
  interface_a: label,
  interface_b: label,
  instance: label.optional(),
});
export const diagnoseOspfAdjacency = defineTool({
  name: "diagnose_ospf_adjacency",
  title: "Diagnose OSPF adjacency",
  description:
    "Compare v7 OSPF link and neighbor state on two authorized devices. Pass the interfaces and optional instance. Compare timers, network type, passive state, MTU and authentication method only. Multiple candidates remain unknown.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const targets = scope([a.device_a, a.device_b], "diagnose_ospf_adjacency", ctx);
    const sides = await Promise.all(
      targets.map(async (c, i) => {
        const name = i ? a.interface_b : a.interface_a;
        const [links, neighbors, ether] = await Promise.all([
          table(
            c,
            "/routing ospf interface",
            "interface,instance,area,area-id,hello-interval,dead-interval,type,passive,auth",
            { interface: name },
          ),
          table(c, "/routing ospf neighbor", "interface,state,router-id,adjacency,instance", {
            interface: name,
          }),
          table(c, "/interface", "name,actual-mtu", { name }),
        ]);
        const link = links?.filter((l) => !a.instance || l.instance === a.instance);
        return {
          device: c.device,
          name,
          neighbors,
          settings: link?.length === 1 ? { ...link[0], mtu: ether?.[0]?.["actual-mtu"] } : null,
        };
      }),
    );
    const [left, right] = sides.map((x) => x.settings as Row | null);
    const mismatches = [],
      unknown = [];
    for (const field of ["area-id", "hello-interval", "dead-interval", "type", "auth", "mtu"]) {
      if (!left?.[field] || !right?.[field]) unknown.push(field);
      else if (left[field] !== right[field]) mismatches.push(field);
    }
    return report(ctx, {
      sides,
      mismatches,
      unknown,
      passive: sides.filter((s) => flag((s.settings as Row | null)?.passive)).map((s) => s.device),
    });
  },
});
