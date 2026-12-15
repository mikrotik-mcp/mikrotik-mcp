import { z } from "zod";
import { getSafeModeManager } from "../../ssh/safe-mode";
import { createContext } from "../../core/context";
import type { ToolContext } from "../../core/context";
import { listDevices, resolveDeviceName } from "../../core/runtime";
import { assertDeviceAccess } from "../../core/scoped-access";
import { rows, checkedRead } from "../../home/read";
import { enabled, pingSample } from "../../home/model";
import { Cmd } from "../../core/routeros";

type Address = { device: string; link: string; ip: string; peer: string };
export function pairedAddress(cidr: string, network: string | undefined) {
  const [ip, bits] = cidr.split("/");
  if (!z.ipv4().safeParse(ip).success) return;
  if (bits === "32" && network && network !== ip && z.ipv4().safeParse(network).success)
    return network;
  if (bits !== "30" && bits !== "31") return;
  const octets = ip.split(".");
  const last = Number(octets.pop());
  if (bits === "30" && ![1, 2].includes(last % 4)) return;
  return [...octets, String(last ^ (bits === "31" ? 1 : 3))].join(".");
}
async function assignments(device: string): Promise<Address[]> {
  for (const tool of ["list_interfaces", "list_ip_addresses"])
    assertDeviceAccess([device], tool, "READ");
  if (getSafeModeManager(device).isActive) throw new Error("Safe Mode active");
  const ctx = createContext(undefined, device);
  const links = new Set(
    (await rows("/interface", "type,name,disabled", ctx))
      .filter(
        (r) =>
          enabled(r) &&
          /^(wg|wireguard|gre|gre-tunnel|ipip|ipip-tunnel|eoip|eoip-tunnel)$/.test(r.type),
      )
      .map((r) => r.name),
  );
  const result: Address[] = [];
  for (const a of await rows("/ip address", "address,interface,network,disabled", ctx)) {
    if (!enabled(a) || !links.has(a.interface) || !a.address) continue;
    const peer = pairedAddress(a.address, a.network);
    if (peer) result.push({ device, link: a.interface, ip: a.address.split("/")[0], peer });
  }
  return result;
}
export function confirmedPairs(local: Address[], remote: Address[]) {
  return local.flatMap((a) => {
    const matches = remote.filter(
      (b) => b.ip === a.peer && b.peer === a.ip && a.device !== b.device,
    );
    return matches.length === 1 ? [{ ...a, destination: matches[0].device }] : [];
  });
}
export async function managedPaths(ctx: ToolContext, probe = false) {
  const device = resolveDeviceName(ctx.device);
  const local = await assignments(device);
  const names = listDevices()
    .names.filter((n) => n !== device)
    .slice(0, 7);
  const peers = [];
  let missing = 0;
  for (const name of names) {
    try {
      peers.push(...(await assignments(name)));
    } catch {
      missing++;
    }
  }
  const paths = confirmedPairs(local, peers).slice(0, 4);
  const samples = [];
  for (let round = 0; round < (probe ? 3 : 1); round++)
    for (const p of paths) {
      const point = { path: p.link, service: p.destination };
      if (!probe) {
        samples.push({ ...point, at: Date.now(), health: "unknown" });
        continue;
      }
      assertDeviceAccess([device], "ping", "READ");
      if (getSafeModeManager(device).isActive) throw new Error("Safe Mode active");
      try {
        const cmd = new Cmd("/ping")
          .set("address", p.peer)
          .set("src-address", p.ip)
          .set("interface", p.link)
          .set("count", 1);
        const result = pingSample(p.link, await checkedRead(cmd.build(), ctx));
        samples.push({
          ...point,
          at: Date.now(),
          health: result.state === "unknown" ? "unknown" : result.loss === 0 ? "pass" : "fail",
          rtt: result.latency ?? undefined,
          loss: result.loss ?? undefined,
        });
      } catch {
        samples.push({ ...point, at: Date.now(), health: "unknown" });
      }
    }
  return { samples, missing };
}
