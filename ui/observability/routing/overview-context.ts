import { z } from "zod";
import { WINDOWS } from "../lib/format";
import type { Filter, TopoNode } from "../types";

/** Only serializable values belong in a history entry. Recheck topology on every visit. */
export interface OverviewSelection {
  id: string | null;
  windowMs: number;
}

export type OverviewPeriod = "5m" | "15m" | "1h" | "6h" | "24h";
export const periods = Object.fromEntries(WINDOWS) as Record<OverviewPeriod, number>;

export function overviewPeriod(ms: number): OverviewPeriod {
  return (Object.keys(periods) as OverviewPeriod[]).find((key) => periods[key] === ms) ?? "1h";
}

export interface OverviewCalls {
  period: OverviewPeriod;
  filter: Filter;
}

export function overviewCalls(
  { risk, device, error }: { risk?: string; device?: string; error?: boolean },
  windowMs: number,
): OverviewCalls {
  return {
    period: overviewPeriod(windowMs),
    filter: {
      risk: risk ?? "",
      device: device ?? "",
      status: error ? "error" : "",
      q: "",
      tool: "",
    },
  };
}

export interface FlowTarget {
  id: string;
  label: string;
  address: string | null;
}

const ipv4 = z.ipv4();
const ipv6 = z.ipv6();

/** Flow storage matches literal addresses. Use the same compressed IPv6 form. */
function addressOf(ip?: string): string | null {
  if (!ip) return null;
  if (ipv4.safeParse(ip).success) {
    const first = Number(ip.split(".")[0]);
    return first > 0 && first !== 127 && first < 224 ? ip : null;
  }
  if (!ipv6.safeParse(ip).success) return null;
  const address = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  return address === "::" || address === "::1" || /^ff[0-9a-f]{2}:/.test(address) ? null : address;
}

export function flowAddress(node: TopoNode, nodes: TopoNode[]): string | undefined {
  if (node.kind !== "neighbor") return;
  const address = addressOf(node.ip);
  if (!address || nodes.some((other) => other.id !== node.id && addressOf(other.ip) === address))
    return;
  return address;
}

export function flowTarget(id: string, nodes: TopoNode[]): FlowTarget {
  const node = nodes.find((item) => item.id === id);
  return {
    id,
    label: node?.label ?? "Selected node",
    address: node ? (flowAddress(node, nodes) ?? null) : null,
  };
}

/** Never silently switch to a new address, its new owner or the entire collector. */
export function checkedAddress(target: FlowTarget, nodes: TopoNode[]): string | null {
  const current = flowTarget(target.id, nodes);
  return current.address === target.address ? current.address : null;
}
