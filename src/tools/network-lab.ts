import { z } from "zod";
import { resolveDeviceName } from "../core/runtime";
import { collect } from "../network-lab/live/collect";
import type { Channel } from "../network-lab/live/collect";
import { defineTool, READ } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { labs } from "../network-lab";
export const networkLabTools: ToolModule = labs.map((lab) =>
  defineTool({
    name: lab.id,
    title: lab.title,
    annotations: READ,
    noDevice: true,
    description: `${
      lab.description
    } Offline analysis of supplied evidence. No device I/O or changes. Omit credentials and sensitive content.`,
    inputSchema: lab.schema.shape,
    async handler(input) {
      return JSON.stringify(lab.run(input));
    },
  }),
);

networkLabTools.push(
  defineTool({
    name: "read_network_lab_evidence",
    title: "Read Network Lab evidence",
    annotations: READ,
    description:
      "Read current router evidence for Network Lab analyzers. Use frame for timestamped counters, inventory for dependencies, defaults for active and backup paths, peers to match managed point-to-point links, vpn for peer/session metadata, scripts for static findings without source, identity for public router addresses and local geolocation. No active probes or router writes. Peers reads up to seven additional accessible managed routers. Repeat frame reads to compute deltas. Interface traffic reflects demand, not link capacity.",
    inputSchema: {
      channel: z.enum([
        "frame",
        "inventory",
        "defaults",
        "peers",
        "vpn",
        "scripts",
        "identity",
      ] as const satisfies readonly Channel[]),
    },
    async handler({ channel }, ctx) {
      const evidence = await collect(channel, resolveDeviceName(ctx.device));
      return JSON.stringify(evidence);
    },
  }),
);
