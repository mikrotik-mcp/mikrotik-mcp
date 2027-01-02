import { displayDate } from "../../lib/display-date";
import type { BandwidthRun } from "../../../../src/bandwidth/types";
import { observe } from "./evidence";

export function historicTrials(runs: BandwidthRun[]) {
  const ordered = runs
    .filter((r) => r.status !== "running" && r.finishedAt !== null)
    .sort((a, b) => b.startedAt - a.startedAt);
  if (!ordered.length) throw new Error("No saved results. Load two jobs to plan an experiment.");
  const variants: { name: string; samples: (number | null)[]; conditions: string }[] = [];
  const groups = new Map<string, (typeof variants)[number]>();
  for (const run of ordered) {
    const j = run.job;
    for (const direction of ["rx", "tx"] as const) {
      if (direction === "rx" ? j.direction === "transmit" : j.direction === "receive") continue;
      const key = JSON.stringify([
        j.id,
        j.source,
        j.destination,
        j.sourceInterface,
        j.sourceAddress,
        j.destinationAddress,
        j.protocol,
        j.direction,
        j.connectionCount,
        j.localTxBps,
        j.remoteTxBps,
        j.localUdpTxSize,
        j.remoteUdpTxSize,
        j.randomData,
        j.durationSeconds,
        direction,
      ]);
      let v = groups.get(key);
      if (!v) {
        if (groups.size >= 12) continue;
        const conditions = [
          j.protocol,
          j.direction,
          `${j.connectionCount} streams`,
          `${j.durationSeconds}s`,
        ].join(" · ");
        v = {
          name: `${String(groups.size + 1)} · ${direction.toUpperCase()} · ${j.name.slice(
            0,
            35,
          )} · ${conditions}`.slice(0, 120),
          samples: [],
          conditions,
        };
        groups.set(key, v);
        variants.push(v);
      }
      const rate = direction === "rx" ? run.rxBps : run.txBps;
      if (v.samples.length < 10)
        v.samples.unshift(
          run.status === "ok" && typeof rate === "number" && Number.isFinite(rate)
            ? rate / 1e6
            : null,
        );
    }
  }
  return observe(
    {
      variants,
      repetitions: Math.max(2, ...variants.map((v) => v.samples.length)),
      metric: "History",
    },
    `History · latest ${displayDate(new Date(ordered[0].startedAt))}`,
  );
}
