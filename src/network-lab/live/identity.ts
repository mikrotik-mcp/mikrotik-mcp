import { isPublicIpLiteral } from "../../observability/geo";
import { lookupIpLocation } from "../../core/ip-location";
import { parseKeyValues } from "../../core/routeros-parse";
import { Cmd } from "../../core/routeros";
import { checkedRead, rows } from "../../home/read";
import { enabled } from "../../home/model";
import type { ToolContext } from "../../core/context";
export async function identityEvidence(ctx: ToolContext) {
  const ips = new Map<string, string>();
  const add = (ip: string | undefined, label: string) => {
    const plain = ip?.split("/")[0];
    if (plain && isPublicIpLiteral(plain) && !ips.has(plain) && ips.size < 32)
      ips.set(plain, label);
  };
  const missing = [];
  try {
    const cloud = parseKeyValues(await checkedRead(new Cmd("/ip cloud print").build(), ctx));
    add(cloud["public-address"], "IP Cloud");
    add(cloud["public-address-ipv6"] ?? cloud["public-ipv6-address"], "IP Cloud");
  } catch {
    missing.push("IP Cloud");
  }
  for (const path of ["/ip address", "/ipv6 address"]) {
    try {
      for (const r of await rows(path, "address,interface,disabled", ctx)) {
        if (enabled(r)) add(r.address, `Assigned · ${r.interface || "router"}`.slice(0, 120));
      }
    } catch {
      missing.push(path);
    }
  }
  const observations = await Promise.all(
    [...ips].map(async ([ip, path]) => {
      const info = await lookupIpLocation(ip).catch(() => undefined);
      return {
        ip,
        path,
        provider: "RouterOS / local MMDB",
        at: Date.now(),
        database: info?.country_code,
        asn: info?.asnNumber ? String(info.asnNumber) : undefined,
      };
    }),
  );
  return { observations, missing };
}
