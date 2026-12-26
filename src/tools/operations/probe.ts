import { getConfig } from "../../core/runtime";
import { nativeProbeIO } from "../../service-contracts/probe";
import { addressAllowed } from "../../service-contracts/model";
import type { ProbeIO } from "../../service-contracts/probe";
export async function resolveAlias(alias: string, timeout: number, io: ProbeIO = nativeProbeIO) {
  const cfg = getConfig().serviceProbes;
  if (!cfg || !Object.hasOwn(cfg.targets, alias)) throw new Error("Unapproved service alias");
  const target = cfg.targets[alias]!,
    ms = Math.min(timeout, cfg.timeoutMs);
  const ips = await io.resolve(target.host, ms);
  if (!ips.length || ips.some((ip) => !addressAllowed(ip, target.addresses)))
    throw new Error("No approved DNS answer set");
  return { target, ips, ms };
}
export async function probeFamilies(
  alias: string,
  timeout: number,
  families: ("ipv4" | "ipv6")[],
  io: ProbeIO = nativeProbeIO,
) {
  const { target, ips, ms } = await resolveAlias(alias, timeout, io);
  const stages = ["tcp", "tls", "https"] as const;
  return Promise.all(
    [...new Set(families)].map(async (family) => {
      const address = ips.find((ip) => ip.includes(":") === (family === "ipv6"));
      const checks: { stage: string; ok: boolean; ms: number; http_status?: number }[] = [];
      if (!address) return { family, dns: "no answer", checks, first_failure: "dns" };
      for (const kind of stages.slice(
        0,
        stages.indexOf(target.kind as (typeof stages)[number]) + 1,
      )) {
        const start = Date.now();
        const result = await io.connect({ ...target, kind }, address, ms);
        const ok = result.ok && (result.httpStatus === undefined || result.httpStatus < 400);
        checks.push({ stage: kind, ok, ms: Date.now() - start, http_status: result.httpStatus });
        if (!ok) return { family, address, checks, first_failure: kind };
      }
      return { family, address, checks, first_failure: null };
    }),
  );
}
