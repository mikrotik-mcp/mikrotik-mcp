import { z } from "zod";
import ipaddr from "ipaddr.js";
import { wholeSecondTimer } from "../core/schema";
import { cliOptions } from "./_cli-options";

export const pppMtu = z.int().min(512).max(65535);
export const sstpServerMtu = pppMtu.max(18432);
export const pptpMtu = pppMtu.max(1500);
export const ovpnMtu = z.int().min(64).max(65535);
export const pppoeMtu = z.union([pppMtu.max(16384), z.literal("auto")]);
export const padoDelay = z.int().min(0).max(10000).describe("PADO delay in milliseconds.");
export const pppSessions = z.union([z.uint32(), z.literal("unlimited")]);

// RouterOS also accepts decimal strings. Large timeouts silently clamp to 2147483647.
const disabledOr = (range: z.ZodNumber) =>
  z.union([
    range,
    z.literal("disabled"),
    z
      .string()
      .regex(/^[0-9]+$/)
      .refine((v) => range.safeParse(Number(v)).success),
  ]);
export const pppMrru = disabledOr(z.int().min(1500).max(16384)).describe(
  "Multilink reconstructed size from 1500 to 16384, or disabled.",
);
export const pppKeepalive = disabledOr(z.int().min(0).max(2147483647)).describe(
  "Timeout in seconds, 0 to 2147483647, or disabled.",
);

export const peerDnsOptions = cliOptions({
  "use-peer-dns": z.union([z.boolean(), z.enum(["yes", "no", "exclusively"])]),
});

export const SstpPfs = z.enum(["yes", "no", "required"]);
export const DontFragment = z.enum(["inherit", "no"]);
export const Arp = z.enum(["disabled", "enabled", "local-proxy-arp", "proxy-arp", "reply-only"]);
export const TunnelDscp = z.union([
  z.number().int().min(0).max(63),
  z.string().regex(/^(inherit|[0-9]|[1-5][0-9]|6[0-3])$/),
]);
export const tunnelMtu = z
  .union([z.int().min(68).max(65536), z.literal("auto")])
  .describe("Tunnel MTU in bytes (68..65536) or auto.");
const keepalivePeriod = wholeSecondTimer("10s", 1);
const keepaliveHint =
  "Use 1..4294967295 whole seconds and optionally 1..2147483 retries, e.g. 10s,3. An edit without retries keeps the previous count.";
// RouterOS truncates fractional seconds and silently caps retries.
export const tunnelKeepalive = z
  .string()
  .refine((value) => {
    const [period, retries, ...extra] = value.split(",");
    return (
      !extra.length &&
      keepalivePeriod.safeParse(period).success &&
      (retries === undefined ||
        (/^[0-9]+$/.test(retries) && Number(retries) >= 1 && Number(retries) <= 2147483))
    );
  }, keepaliveHint)
  .describe(keepaliveHint);
export const vxlanFdbSize = z
  .int()
  .min(1)
  .max(65535)
  .describe("Maximum forwarding database size, 1..65535 entries.");
export const vxlanTtl = z
  .union([z.literal("auto"), z.int().min(0).max(255)])
  .describe(
    "0 or auto selects 64 for unicast and 1 for multicast. Use 1..255 for an explicit hop limit. Requires RouterOS 7.18+.",
  );
export const vxlanGroup = z
  .union([z.ipv4(), z.ipv6()])
  .refine((value) => ipaddr.parse(value).range() === "multicast")
  .describe("Multicast group on the underlay interface. Specify interface with group.");
export const vxlanSource = z
  .union([z.ipv4(), z.ipv6()])
  .describe("Local source IP. Sets the VTEP address family.");

/** Setting a source or multicast group selects the address family for the whole overlay. */
export function vxlanUnderlayError(
  local: unknown,
  group: unknown,
  iface: unknown,
  family: unknown,
  vrf: unknown,
  fresh: boolean,
) {
  if (fresh && (group !== undefined) !== (iface !== undefined))
    return "Error: Supply group and interface together for multicast VXLAN.";
  if ((group || iface) && vrf && vrf !== "main")
    return "Error: Multicast VXLAN requires the main routing table.";
  const families = new Set<string>(
    [local, group]
      .filter((value) => typeof value === "string")
      .map((value) => (value.includes(":") ? "ipv6" : "ipv4")),
  );
  if (families.size > 1 || (families.size && typeof family === "string" && !families.has(family)))
    return "Error: Use the same IP family for local-address, group and vteps-ip-version.";
}

export const interfaceTimers = {
  "arp-timeout": wholeSecondTimer("auto"),
  "loop-protect-disable-time": wholeSecondTimer("5m").describe(
    "Whole seconds from 0 to 4294967295. Zero keeps the interface disabled indefinitely after a loop.",
  ),
  "loop-protect-send-interval": wholeSecondTimer("5s", 1),
};
export const bridgePortFields = {
  "arp-accept": z.boolean(),
  "loop-protect": z.enum(["default", "off", "on"]),
  ...interfaceTimers,
};
export const eoipOptions = cliOptions(bridgePortFields);
