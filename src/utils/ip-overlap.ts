/** Shared IPv4/IPv6 address-overlap detection for the `add_*_address` guards. */
import { z } from "zod";
import { Cmd, hasConsoleError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { cidrContains } from "../core/firewall-audit";

type Ctx = Parameters<typeof executeMikrotikCommand>[1];

/** Bare addresses inherit the source prefix on copy. Pin it before checking subnet overlap. */
export async function copyAddressCidr(
  menu: "/ip address" | "/ipv6 address",
  source: string,
  address: string,
  ctx: Ctx,
) {
  const get = new Cmd(`${menu} get`).set("number", source).set("value-name", "address");
  const current = (
    await executeMikrotikCommand(`:put [${get.build()}]`, ctx).catch(() => "")
  ).trim();
  if (!(menu === "/ip address" ? z.cidrv4() : z.cidrv6()).safeParse(current).success) return;
  return `${address}/${current.split("/")[1]}`;
}

/** Two CIDRs overlap when either network contains the other. */
export function cidrsOverlap(a: string, b: string): boolean {
  return cidrContains(a, b) || cidrContains(b, a);
}

/**
 * Existing address entries under `basePath` (`/ip address` or `/ipv6 address`)
 * whose subnet overlaps `address`, one line per conflict (empty when none) — lets
 * the caller refuse a duplicate/overlapping assignment.
 */
export async function findAddressConflicts(
  basePath: string,
  address: string,
  ctx: Ctx,
): Promise<string[]> {
  const existing = await executeMikrotikCommand(`${basePath} print terse`, ctx);
  if (hasConsoleError(existing)) throw new Error("Could not check existing addresses for overlap.");
  const conflicts: string[] = [];
  for (const line of existing.split("\n")) {
    const addr = line.match(/address=([^\s]+)/)?.[1];
    if (!addr) continue;
    if (cidrsOverlap(address, addr)) {
      const iface = line.match(/interface=([^\s]+)/)?.[1] ?? "?";
      conflicts.push(`${addr} on ${iface}`);
    }
  }
  return conflicts;
}
