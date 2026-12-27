import { z } from "zod";
import { cliOptions } from "./_cli-options";

export const TlsVersion = z.enum(["any", "only-1.2", "only-1.3", "min-1.2", "min-1.3"]);
export const peerDnsOptions = cliOptions({
  "use-peer-dns": z.union([z.boolean(), z.enum(["yes", "no", "exclusively"])]),
});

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
