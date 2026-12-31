/** Wake-on-LAN — `/tool wol`. */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, Cmd, quoted } from "../core/routeros";
import { adapterMac, unicastMac, inventoryItemName } from "../core/schema";
import { rowId } from "./_row-operation";

export const wolTools: ToolModule = [
  defineTool({
    name: "wake_on_lan",
    title: "Send Wake-on-LAN Magic Packet",
    annotations: WRITE,
    description:
      "Request Wake-on-LAN for one device by MAC address. Specify its LAN bridge or port to broadcast an Ethernet magic packet. " +
      "Omitting interface uses UDP to 255.255.255.255 port 9 via the default route, often the WAN. " +
      "Command acceptance does not verify delivery or power-on.",
    inputSchema: {
      mac: adapterMac
        .refine(unicastMac, "Use a nonzero unicast MAC address.")
        .describe("Target adapter MAC, e.g. 02:00:00:00:00:05."),
      interface: z
        .union([inventoryItemName, rowId])
        .optional()
        .describe(
          "Exact running interface name or stable .id. Omit only for UDP via the main default route.",
        ),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Use RouterOS as-value and return the empty result array as JSON. This still sends a wake request.",
        ),
    },
    async handler(a, ctx) {
      const wake = new Cmd("/tool wol").set("mac", a.mac.toUpperCase());
      let guard: string;
      if (a.interface) {
        // RouterOS accepts unique prefixes and silently succeeds on disabled ports.
        const find = new Cmd("/interface find where");
        if (rowId.safeParse(a.interface).success) find.set(".id", a.interface);
        else find.raw(`name=${quoted(a.interface)}`);
        find.raw("and running and !disabled");
        guard = `:local ports [${find.build()}]; :if ([:len $ports]!=1)`;
        wake.raw("interface=[:pick $ports 0]");
      } else {
        // v6 marks policy routes with routing-mark and discard routes with type. v7 uses tables and flags.
        const route = new Cmd("/ip route find where dst-address=0.0.0.0/0 and active")
          .raw("and routing-table=main and !routing-mark")
          .raw("and !type and !blackhole and !prohibit and !unreachable");
        guard = `:if ([:len [${route.build()}]]=0)`;
      }
      const write = new Cmd(guard).raw('do={ :put "missing" } else={');
      if (a.as_value)
        write.raw(
          `:local receipt [${wake.build()} as-value]; :put ([:typeof $receipt].":".[:len $receipt])`,
        );
      else write.raw(`${wake.build()}; :put "accepted"`);
      const result = (await executeMikrotikCommand(write.raw("}").build(), ctx)).trim();
      if (looksLikeError(result)) return "Error: RouterOS rejected the Wake-on-LAN request.";
      if (result === "missing")
        return a.interface
          ? "Error: Select one exact, enabled and running interface."
          : "Error: No active IPv4 default route in main. Specify the target LAN interface.";
      if (result !== (a.as_value ? "array:0" : "accepted"))
        return "Error: Wake-on-LAN result unconfirmed. Check the target before retrying.";
      return a.as_value
        ? "[]"
        : `RouterOS accepted Wake-on-LAN for ${a.mac} via ${a.interface ? "Ethernet" : "UDP port 9 on the default route"}. Delivery and power-on are unverified.`;
    },
  }),
];
