import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { lookupIpLocation } from "./ip-location";
import { z } from "zod";
import { isPublicIpLiteral } from "../observability/geo";

export const IpIntelligenceInput = z.object({
  ip: z
    .string()
    .trim()
    .max(64)
    .refine(
      (ip) => isIP(ip) !== 0,
      "Enter an IPv4 or IPv6 literal, not a hostname, URL, port or CIDR",
    ),
});
export interface IpProviderResult {
  status: "ready" | "error" | "skipped";
  url?: string;
  receivedAt?: number;
  elapsedMs?: number;
  data?: Record<string, unknown>;
  error?: string;
}
export interface IpIntelligence {
  ip: string;
  version: number;
  public: boolean;
  lookedUpAt: number;
  expiresAt: number;
  cached: boolean;
  warning: string;
  providers: { city: IpProviderResult; asn: IpProviderResult };
}
const cache = new Map<string, { expires: number; promise: Promise<IpIntelligence> }>();
let active = 0;
const WARNING = "IP locations are approximate. ASN organization identifies the network operator.";

function record(data: object | null | undefined): IpProviderResult {
  return data
    ? { status: "ready", receivedAt: Date.now(), data: { ...data } }
    : {
        status: "error",
        error: data === undefined ? "Local database unavailable" : "Address not found in database",
      };
}

/** Host-only lookup. Full payloads are shared by the tool and dashboard, never router commands. */
export async function lookupIpIntelligence(input: unknown): Promise<IpIntelligence> {
  const { ip: literal } = IpIntelligenceInput.parse(input);
  const ip = ipaddr.parse(literal).toString();
  const base = {
    ip,
    version: isIP(ip),
    public: isPublicIpLiteral(ip),
    lookedUpAt: Date.now(),
    cached: false,
    warning: WARNING,
  };
  if (!base.public) {
    const skipped: IpProviderResult = {
      status: "skipped",
      error: "Private or non-public IP: not sent to external providers",
    };
    return { ...base, expiresAt: base.lookedUpAt, providers: { city: skipped, asn: skipped } };
  }
  const previous = cache.get(ip);
  if (previous && previous.expires > Date.now())
    return { ...(await previous.promise), cached: true };
  if (active >= 4)
    throw new Error("IP lookup capacity reached. Retry after the current lookups finish.");
  if (cache.size >= 256 && !previous) {
    const settled = [...cache].find(([, entry]) => entry.expires !== Infinity);
    if (settled) cache.delete(settled[0]);
  }
  active++;
  const entry = { expires: Infinity, promise: Promise.resolve(null as unknown as IpIntelligence) };
  entry.promise = (async () => {
    try {
      const result = await lookupIpLocation(ip);
      const city = record(result.city);
      const asn = record(result.asn);
      entry.expires =
        Date.now() + (city.status === "ready" && asn.status === "ready" ? 300000 : 30000);
      return { ...base, expiresAt: entry.expires, providers: { city, asn } };
    } catch (error) {
      cache.delete(ip);
      throw error;
    } finally {
      active--;
    }
  })();
  cache.set(ip, entry);
  return entry.promise;
}
