import { z } from "zod";
import { Cmd, consoleCommand } from "./routeros";
import { adapterMac, portNumber, unicastMac, validScopedIPv6 } from "./schema";

// A PTY interprets help and editing keys even before the CLI parses a command.
const consoleName = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[^\p{Cc}?]+$/u)
  .refine((v) => v.trim() === v);
const address = consoleName.refine(
  (v) =>
    z.ipv4().safeParse(v).success ||
    (validScopedIPv6(v) && (!/^fe[89ab][0-9a-f]:/i.test(v) || v.includes("%"))),
  "Expected an IP address. Include %interface for link-local IPv6.",
);

const target = z.strictObject({
  address: address
    .optional()
    .describe("Telnet destination IP. Use %interface with link-local IPv6."),
  port: portNumber("Telnet TCP port, default 23.").optional(),
  vrf: consoleName.optional().describe("Telnet routing instance on the source router."),
  host: adapterMac
    .refine(unicastMac)
    .optional()
    .describe("MAC Telnet destination, one nonzero unicast MAC."),
  interface: consoleName
    .optional()
    .describe(
      "MAC Telnet outgoing interface or interface list on RouterOS 7.22+. Omitting it uses every interface.",
    ),
});

export const shellActionFields = {
  command: z.enum(["/task next", "/quit", "/system telnet", "/tool mac-telnet"]),
  ...target.shape,
};

/** Bind the operator grant and the MCP request to exactly the same terminal input. */
export function shellActionCommand(command: string, input: unknown): string | undefined {
  const parsed = target.safeParse(input);
  if (!parsed.success) return;
  const { address, port, vrf, host, interface: via } = parsed.data;
  if (command === "/system telnet" && address && !host && !via)
    return consoleCommand(
      new Cmd(command).set("address", address).opt("port", port).opt("vrf", vrf).build(),
    );
  if (command === "/tool mac-telnet" && host && !address && !port && !vrf)
    return consoleCommand(
      new Cmd(command).set("host", host.toUpperCase()).opt("interface", via).build(),
    );
  if ((command === "/task next" || command === "/quit") && !Object.keys(parsed.data).length)
    return command;
}
