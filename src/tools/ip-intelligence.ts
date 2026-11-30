import { defineTool, READ } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { IpIntelligenceInput, lookupIpIntelligence } from "../core/ip-intelligence";

export const ipIntelligenceTools: ToolModule = [
  defineTool({
    name: "lookup_ip_intelligence",
    title: "Look Up Full IP Intelligence",
    noDevice: true,
    annotations: { ...READ, openWorldHint: false },
    description:
      "Look up a public IPv4 or IPv6 address locally using the City and ASN MMDB databases. Returns country, city, ASN organization and the available fields from each database. Private and non-public addresses are skipped.",
    inputSchema: IpIntelligenceInput.shape,
    async handler(args) {
      return JSON.stringify(await lookupIpIntelligence(args), null, 2);
    },
  }),
];
