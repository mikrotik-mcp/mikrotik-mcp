import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { scope, label, table, report, flag } from "./read";
import type { Row } from "./read";

const input = z.object({
  device_a: label,
  device_b: label,
  interface_a: label,
  interface_b: label,
  instance: label.optional().describe("Local OSPF instance name shared by both devices."),
  instance_a: label.optional().describe("Override the instance name on device A."),
  instance_b: label.optional().describe("Override the instance name on device B."),
});
export const diagnoseOspfAdjacency = defineTool({
  name: "diagnose_ospf_adjacency",
  title: "Diagnose OSPF adjacency",
  description:
    "Compare OSPF link and neighbor state on two authorized devices. Resolve each link through its local OSPF area. Compare area ID, instance ID, timers, network type, passive state, MTU and authentication method. Use instance_a and instance_b for different local names. Multiple candidates remain unknown.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const targets = scope([a.device_a, a.device_b], "diagnose_ospf_adjacency", ctx);
    const sides = await Promise.all(
      targets.map(async (c, i) => {
        const name = i ? a.interface_b : a.interface_a;
        const instance = (i ? a.instance_b : a.instance_a) ?? a.instance;
        const [links, neighbors, ether, areas] = await Promise.all([
          table(
            c,
            "/routing ospf interface",
            "interface,instance-id,area,hello-interval,dead-interval,type,passive,auth",
            { interface: name },
          ),
          table(
            c,
            "/routing ospf neighbor",
            "interface,state,router-id,address,adjacency,area,instance",
            {
              interface: name,
              ...(instance ? { instance } : {}),
            },
          ),
          table(c, "/interface", "name,actual-mtu", { name }),
          table(c, "/routing ospf area", "name,instance,area-id", instance ? { instance } : {}),
        ]);
        // The interface row has an area name and a numeric instance-id, not the instance name.
        const candidates = links
          ?.map((link) => {
            const matches = areas?.filter(
              (area) =>
                link.area && area.name === link.area && (!instance || area.instance === instance),
            );
            const area = matches?.length === 1 ? matches[0] : undefined;
            return { ...link, instance: area?.instance, "area-id": area?.["area-id"] };
          })
          .filter((link) => !instance || link.instance === instance);
        const link = candidates?.length === 1 ? candidates[0] : undefined;
        return {
          device: c.device,
          name,
          neighbors:
            instance && neighbors ? neighbors.filter((n) => n.instance === instance) : neighbors,
          settings: link
            ? { ...link, mtu: ether?.length === 1 ? ether[0]?.["actual-mtu"] : undefined }
            : null,
        };
      }),
    );
    const [left, right] = sides.map((x) => x.settings as Row | null);
    const mismatches = [],
      unknown = [];
    for (const field of [
      "area-id",
      "instance-id",
      "hello-interval",
      "dead-interval",
      "type",
      "auth",
      "mtu",
    ]) {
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
