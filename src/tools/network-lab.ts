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
