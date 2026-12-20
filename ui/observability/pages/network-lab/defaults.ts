import { read, observe } from "./evidence";
import type { Defaults } from "../../../../src/network-lab/live/routes";
export function routePaths({ routes, missing }: Defaults, device: string) {
  if (!routes.length) throw new Error("No default route or saved service policy is available.");
  const paths = routes.slice(0, 195).map((r) => ({
    client: device,
    family: r.family,
    service: r.table,
    hops: [`Via · ${r.gateway}`.slice(0, 120)],
    priority: r.distance,
    weight: 1,
    state: r.blocked ? "unavailable" : r.active ? "ready" : "unknown",
  }));
  return observe(
    { paths },
    `Live defaults${
      missing.length ? ` · missing ${missing.join(", ")}` : ""
    }${routes.length > 195 ? " · first 195" : ""}`,
  );
}
export async function liveDefaults(device: string, signal: AbortSignal) {
  return routePaths(await read<Defaults>("defaults", device, signal), device);
}
