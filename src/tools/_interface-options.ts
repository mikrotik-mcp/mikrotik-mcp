import { z } from "zod";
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
export const bridgePortFields = {
  "arp-accept": z.boolean(),
  "loop-protect": z.enum(["default", "off", "on"]),
  "loop-protect-send-interval": z.string().trim().min(1),
  "loop-protect-disable-time": z.string().trim().min(1),
};
export const eoipOptions = cliOptions(bridgePortFields);
