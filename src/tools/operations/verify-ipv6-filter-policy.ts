import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { v6Verification, verifyV6 } from "../../sim/verify";

const input = z.object({ ...v6Verification.shape });
export const verifyIpv6FilterPolicy = defineTool({
  name: "verify_ipv6_filter_policy",
  title: "Verify IPv6 filter policy",
  description:
    "Exhaustively partition static IPv6 source, destination and TCP/UDP port ranges at rule boundaries. ICMPv6 checks accept a type and code. Use IPv6 addresses, ranges or CIDRs and RouterOS export text. Unsupported matches or over 4096 cells return unknown. No routing or NAT inference.",
  annotations: READ,
  noDevice: true,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, _ctx) {
    return JSON.stringify(verifyV6(a));
  },
});
