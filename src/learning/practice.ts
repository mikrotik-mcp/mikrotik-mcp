import { z } from "zod";
import { buildModel } from "../sim/model";
import { tracePacket } from "../sim/trace";
import { budget } from "../network-lab/budget";
import { decision } from "../network-lab/decision";

export const packetInput = z
  .object({
    side: z.enum(["LAN", "WAN"]),
    port: z.number().int().min(1).max(65535),
    policy: z.enum(["baseline", "open-ssh", "deny-web"]),
  })
  .strict();

const lan = "add chain=forward in-interface=bridge protocol=tcp dst-port=443 action=accept";
const wan = "add chain=input in-interface=ether1 protocol=tcp dst-port=22 action=accept";

/** Only predefined changes can enter the sandbox. Never fall back to a live export. */
export function practicePacket({ side, port, policy }: z.infer<typeof packetInput>) {
  const config = [
    "/ip address",
    "add address=192.0.2.1/24 interface=bridge",
    "add address=198.51.100.1/24 interface=ether1",
    "/ip firewall filter",
    ...(policy === "open-ssh" ? [wan] : []),
    "add chain=input action=drop",
    ...(policy === "deny-web" ? [] : [lan]),
    "add chain=forward action=drop",
  ].join("\n");
  const outbound = side === "LAN";
  const packet = {
    srcAddress: outbound ? "192.0.2.20" : "198.51.100.9",
    dstAddress: outbound ? "198.51.100.50" : "198.51.100.1",
    inInterface: outbound ? "bridge" : "ether1",
    protocol: "tcp",
    connectionState: "new" as const,
    dstPort: port,
  };
  const { verdict, path, steps, summary, confidence } = tracePacket({
    model: buildModel(config),
    packet,
  });
  return { config, packet, verdict, path, steps, summary, confidence };
}

/** Run the same offline admission check as Network Lab on a fixed branch. */
export function bandwidth(mbps: number) {
  return budget.run({
    limitMbps: 100,
    slots: 2,
    cpuLimit: 80,
    jobs: [
      { name: "Backup", router: "West", mbps: 60, cpu: 20, active: true },
      { name: "Probe", router: "West", mbps, cpu: 15 },
    ],
  });
}

/** Replay decision-time evidence without treating a later arrival as prior knowledge. */
export function replayEvidence(late: boolean) {
  const at = Date.UTC(2026, 0, 1, 12);
  return decision.run({
    reasoning: [
      {
        name: "use_backup",
        kind: "Decision",
        requires: ["return_path"],
        summary: "Switch VPN",
        state: "supported",
        at,
      },
      {
        name: "return_path",
        kind: "Check",
        requires: [],
        summary: "Branch can reach HQ",
        state: "supported",
        at: at - 1000,
        availableAt: at + (late ? 1000 : 0),
      },
    ],
  });
}
