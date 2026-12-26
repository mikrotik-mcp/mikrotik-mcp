import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { report } from "./read";
import { settings } from "./settings";

const input = z.object({});
export const getRouterboardUsbMode = defineTool({
  name: "get_routerboard_usb_mode",
  title: "Get RouterBOARD USB mode",
  description:
    "Inspect USB type, role and automatic selection on a supporting RouterBOARD. Unsupported commands give an explicit error. No power reset.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const usb = await settings(ctx, "/system routerboard usb print", [
      "type",
      "usb-mode",
      "auto-type",
      "bootstrap",
    ]);
    return usb ? report(ctx, { usb }) : "Error: USB mode unavailable on this board.";
  },
});
