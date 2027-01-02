import { displayDateTime } from "../../lib/display-date";
import type { Defaults } from "../../../../src/network-lab/live/routes";
import { historicTrials } from "./history-trials";
import { fleet, fresh } from "./health";
import type { inventory } from "../../../../src/network-lab/live/inventory";
import { read, sample, recording, observe } from "./evidence";
import { liveDefaults } from "./defaults";
import { linkTraffic } from "./traffic";
import { progressWindow } from "../../../../src/bandwidth/windows";
import type { BandwidthState } from "../../../../src/bandwidth/types";
import { api } from "../../services/api";
import type { FlightRecord } from "../../../../src/flight-recorder/model";
import type { ToolEvent } from "../../types";
import type { PublicCheckSession } from "../../../../src/client-check/model";
import type { MemoryPage, MemoryRevision } from "../../../../src/memory/knowledge";
import type { ContractRun, ServiceContract } from "../../../../src/service-contracts/model";
import type { RoutingPolicy } from "../../../../src/service-routing/model";
export type Source = {
  label: string;
  load: (signal: AbortSignal, device: string) => Promise<Record<string, unknown>>;
  router?: boolean;
  probe?: (signal: AbortSignal, device: string) => Promise<Record<string, unknown>>;
};
export const sources: Record<string, Source> = {
  analyze_tunnel_performance: {
    label: "Refresh tunnels",
    router: true,
    async load(signal, device) {
      const { runs } = await api<BandwidthState>("/api/bandwidth", signal);
      const paths = runs
        .filter(
          (r) =>
            r.job.source === device &&
            r.status === "ok" &&
            r.samples?.length &&
            Date.now() - r.startedAt < 3600000,
        )
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, 12)
        .map((r) => {
          const job = r.job,
            intervalSeconds = progressWindow(job);
          const samples = r.samples!;
          const values = (key: "txBps" | "rxBps") => {
            const seq: (number | null)[] = Array.from(
              { length: Math.min(240, Math.ceil(job.durationSeconds / intervalSeconds)) },
              () => null,
            );
            for (const point of samples) {
              const i = Math.round(point.seconds / intervalSeconds) - 1;
              if (i >= 0 && i < seq.length && point[key] !== null) seq[i] = point[key]! / 1e6;
            }
            return seq;
          };
          return {
            name: `${job.name} · ${displayDateTime(new Date(r.startedAt))}`.slice(0, 120),
            connections: job.connectionCount,
            protocol: job.protocol,
            intervalSeconds,
            rxMbps: values("rxBps"),
            txMbps: values("txBps"),
            capMbps: job.remoteTxBps / 1e6,
          };
        });
      if (!paths.length) return linkTraffic(await sample(device, signal, 6));
      return { paths, direction: paths[0].rxMbps.some((x) => x !== null) ? "Download" : "Upload" };
    },
  },
};

export const flight: Source = {
  label: "Load flight recorder",
  router: true,
  async load(signal, device) {
    const recorder = await getRecorder(signal, device);
    if (!recorder.samples.length) throw new Error("No saved samples.");
    return flightInput(recorder);
  },
};
async function getRecorder(signal: AbortSignal, device: string) {
  const { recorder } = await api<{ recorder: FlightRecord }>(
    `/api/flight-recorder?device=${encodeURIComponent(device)}`,
    signal,
  );
  return recorder;
}
function flightInput(recorder: FlightRecord) {
  return {
    samples: recorder.samples.map(({ at, cpu, memory, interfaces, reachable, gaps }) => ({
      at,
      cpu,
      memory,
      reachable,
      gaps,
      links: interfaces,
    })),
    events: recorder.events.map(({ at, source, title }) => ({ at, source, title })),
  };
}
function fromRecorder(minimum: number) {
  return {
    ...flight,
    label: "Refresh recording",
    async load(signal: AbortSignal, device: string) {
      const recorder = await getRecorder(signal, device);
      if (recorder.samples.length < minimum)
        return recording(await sample(device, signal, minimum));
      return flightInput(recorder);
    },
  };
}
sources.compare_network_states = fromRecorder(2);
sources.replay_network_incident = fromRecorder(4);

export async function savedCalls(signal: AbortSignal, device?: string) {
  const { events } = await api<{ events: ToolEvent[] }>(
    device
      ? `/api/lab-events?device=${encodeURIComponent(device)}`
      : "/api/events?summary=1&limit=250",
    signal,
  );
  return events.map((e) => ({
    agent: e.transport ?? "MCP",
    tool: e.tool,
    device: e.device ?? "Host",
    at: e.ts,
    durationMs: Math.round(e.durationMs),
    phase: e.isError ? "failed" : "completed",
    write: e.risk !== "READ",
  }));
}
sources.analyze_agent_operations = {
  label: "Refresh calls",
  router: true,
  async load(signal, device) {
    const [active, past] = await Promise.all([
      api<{ device: string }[]>("/api/lab-activity", signal),
      savedCalls(signal, device),
    ]);
    return observe(
      { calls: [...active.filter((c) => c.device === device), ...past].slice(0, 500) },
      "Active + history",
    );
  },
};

sources.plan_resource_budget = {
  label: "Load saved tests",
  async load(signal) {
    const { jobs, concurrency, runs, budgetMbps } = await api<BandwidthState>(
      "/api/bandwidth",
      signal,
    );
    const running = runs.filter((r) => r.status === "running").map((r) => r.job);
    const planned = [...running, ...jobs.filter((j) => !running.some((r) => r.id === j.id))];
    if (!planned.length) throw new Error("No saved bandwidth tests.");
    const cpus = new Map(
      (await fleet(signal))
        .filter((d) => fresh(d.status.checkedAt!) && d.status.reachable)
        .map((d) => [d.name, d.status.cpuLoad]),
    );
    return observe(
      {
        slots: concurrency,
        limitMbps: budgetMbps ?? null,
        cpuLimit: 80,
        jobs: planned.slice(0, 100).map((j, i) => ({
          active: i < running.length,
          observedCpu: cpus.get(j.source),
          name: j.name,
          router: j.source,
          mbps:
            ((j.direction === "receive" ? 0 : j.localTxBps) +
              (j.direction === "transmit" ? 0 : j.remoteTxBps)) /
            1e6,
        })),
      },
      "Jobs + router CPU",
    );
  },
};
sources.preview_adaptive_sampling = {
  ...flight,
  label: "Read sampling conditions",
  async load(signal, device) {
    const recorder = await getRecorder(signal, device);
    const baseline = recorder.intervalSeconds;
    const current = await sample(device, signal, recorder.samples.length ? 1 : 2);
    const previous = flightInput(recorder);
    const live = recording(current);
    return observe(
      {
        baseline,
        events: previous.events,
        samples: [...previous.samples, ...live.samples].slice(-720),
      },
      recorder.enabled ? "Recorder + live" : "Live · recorder off",
    );
  },
};
sources.group_network_alerts = {
  label: "Refresh alerts",
  async load(signal) {
    const { active } = await api<{
      active: { id: string; subject: string; severity: string; since: number }[];
    }>("/api/alerts", signal);
    const routers = (await fleet(signal)).filter((d) => fresh(d.status.checkedAt!));
    const alerts = active.map((a) => ({
      target: a.subject.slice(0, 120),
      at: a.since,
      severity: a.severity,
      rule: a.id.slice(0, 120),
    }));
    for (const { name, status } of routers) {
      const emit = (rule: string, severity: string) =>
        alerts.push({ target: name, at: status.checkedAt!, rule, severity });
      if (status.reachable === false) emit("Management read failed", "critical");
      if (status.reachable === true) {
        if ((status.cpuLoad ?? 0) >= 90) emit("CPU ≥ 90%", "warning");
        if ((status.memUsedPct ?? 0) >= 90) emit("Memory ≥ 90%", "warning");
        if ((status.hddUsedPct ?? 0) >= 95) emit("Disk ≥ 95%", "warning");
      }
    }
    return observe(
      { alerts: alerts.slice(0, 2000) },
      `Firing + ${routers.length} recent health checks`,
    );
  },
};
sources.compare_vpn_experience = {
  label: "Refresh peers and checks",
  router: true,
  async load(signal, device) {
    const sessions = await api<PublicCheckSession[]>(
      `/api/client-checks?device=${encodeURIComponent(device)}`,
      signal,
    );
    const checks = sessions.flatMap((s) =>
      s.runs.map((r) => ({
        user: s.label,
        at: r.receivedAt,
        path: r.path,
        idle: r.idleMs,
        loaded: r.loadedMs,
        family: r.family,
        downloadMbps: r.download ? (8 * r.download.bytes) / r.download.ms / 1000 : undefined,
        uploadMbps: r.upload ? (8 * r.upload.bytes) / r.upload.ms / 1000 : undefined,
        failures: r.errors.length,
      })),
    );
    const live = await read<{ sessions: unknown[]; missing: string[] }>(
      "vpn",
      device,
      signal,
    ).catch((e) => {
      if (!checks.length || signal.aborted) throw e;
      return undefined;
    });
    return observe(
      {
        checks: checks.sort((a, b) => b.at - a.at).slice(0, 600),
        includeOtherPaths: true,
        sessions: live?.sessions ?? [],
      },
      !live
        ? "Client checks only"
        : live.missing.length
          ? "Partial VPN data"
          : "Router + client checks",
    );
  },
};
sources.audit_memory_claims = {
  label: "Review router facts",
  router: true,
  async load(signal, device) {
    const { items } = await api<MemoryPage>(
      `/api/memory/facts?state=active&limit=100&offset=0&entityName=${encodeURIComponent(device)}`,
      signal,
    );
    return {
      asOf: Date.now(),
      facts: items.map((f) => ({
        entity: f.entityName,
        id: f.id,
        key: f.key,
        revision: f.revision,
        value: f.content,
        kind: f.kind,
        hasSource: !!f.source && f.source !== "unspecified",
        confidence: f.confidence,
        verifiedAt: f.verifiedAt,
        expiresAt: f.expiresAt,
        supersededBy: f.supersededBy,
      })),
    };
  },
};
export async function contractChecks(signal: AbortSignal, device: string) {
  const query = `?device=${encodeURIComponent(device)}`;
  const { contracts } = await api<{ contracts: ServiceContract[] }>(
    `/api/service-contracts${query}`,
    signal,
  );
  const checks = [];
  for (const c of contracts.slice(0, 10)) {
    const { runs } = await api<{ runs: ContractRun[] }>(
      `/api/service-contracts/history${query}&id=${encodeURIComponent(c.id)}`,
      signal,
    );
    for (const run of runs.slice(0, 20))
      for (const check of run.checks)
        checks.push({
          target: check.target,
          at: run.startedAt,
          status: check.status,
          ms: check.durationMs,
        });
  }

  return checks.slice(0, 2500);
}
sources.score_service_experience = {
  label: "Refresh services",
  router: true,
  async load(signal, device) {
    const checks = await contractChecks(signal, device);
    if (checks.length) return { checks };
    const router = (await fleet(signal)).find((r) => r.name === device);
    if (!router) throw new Error("No service checks or management measurements for this router.");
    const target = `MCP management · ${router.name}`;
    const history = (router.history ?? []).flatMap((s) =>
      s.latencyMs === null ? [] : [{ target, at: s.ts, status: "pass", ms: s.latencyMs }],
    );
    const { checkedAt, latencyMs, reachable } = router.status;
    if (checkedAt && !history.some((r) => r.at === checkedAt))
      history.push({
        target,
        at: checkedAt,
        status: reachable === false ? "fail" : reachable && latencyMs !== null ? "pass" : "unknown",
        ms: latencyMs ?? 0,
      });
    return observe(
      { checks: history.slice(-2500) },
      `Management only · ${new Date(checkedAt!).toLocaleTimeString()}`,
    );
  },
};
sources.network_connectivity_matrix = {
  label: "Refresh connectivity",
  async load(signal) {
    const { devices, runs } = await api<BandwidthState>("/api/bandwidth", signal);
    if (!devices.length) throw new Error("No routers available.");
    const host = devices.includes("MCP host") ? "MCP collector" : "MCP host";
    const nodes = [host, ...devices.slice(0, 39)];
    const edges = runs
      .filter(
        (r) =>
          r.finishedAt !== null &&
          nodes.includes(r.job.source) &&
          nodes.includes(r.job.destination),
      )
      .slice(0, 1900)
      .map((r) => ({
        from: r.job.source,
        to: r.job.destination,
        at: r.finishedAt!,
        state: r.status === "ok" ? "pass" : "unknown",
      }));
    const management = (await fleet(signal))
      .filter((r) => nodes.includes(r.name))
      .map(({ name, status: s }) => ({
        from: host,
        to: name,
        at: s.checkedAt!,
        state:
          !fresh(s.checkedAt!) || s.reachable === null ? "unknown" : s.reachable ? "pass" : "fail",
        rttMs: s.latencyMs ?? undefined,
      }));
    return observe(
      { nodes, edges: [...management, ...edges], asOf: Date.now(), maxAgeMinutes: 1440 },
      "Management + tests",
    );
  },
};

sources.explain_memory_decision = {
  label: "Read router revisions",
  router: true,
  async load(signal, device) {
    const { items } = await api<MemoryPage>(
      `/api/memory/facts?state=all&limit=100&offset=0&entityName=${encodeURIComponent(device)}`,
      signal,
    );
    const recent = items.sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!recent) throw new Error("No saved memories to inspect.");
    const revisions = await api<MemoryRevision[]>(`/api/memory/facts/${recent.id}/history`, signal);
    const history = revisions
      .filter((r) => r.fact.entityName === device)
      .sort((a, b) => b.changedAt - a.changedAt);
    if (history[0]?.fact.revision !== recent.revision)
      history.unshift({
        id: recent.id,
        action: "Current record",
        fact: recent,
        changedAt: recent.updatedAt,
      });
    history.splice(200);
    const name = (i: number) =>
      `#${recent.id} · r${history[i].fact.revision} · ${history.length - i}`;
    return {
      reasoning: history.map((r, i) => ({
        name: name(i),
        kind: r.action,
        summary: r.fact.content.slice(0, 500),
        state: "unverified",
        at: r.changedAt,
        requires: i + 1 < history.length ? [name(i + 1)] : [],
      })),
    };
  },
};
sources.evaluate_tool_quality = {
  label: "Analyze router calls",
  router: true,
  async load(signal, device) {
    return {
      calls: (await savedCalls(signal, device)).map((c) => ({
        tool: c.tool,
        ms: c.durationMs,
        failed: c.phase === "failed",
      })),
    };
  },
};
sources.estimate_network_cost = {
  router: true,
  label: "Refresh counters",
  async load(signal, device) {
    const recorder = await getRecorder(signal, device);
    const live =
      recorder.samples.filter((s) =>
        s.interfaces.some((i) => i.rx !== undefined || i.tx !== undefined),
      ).length < 2;
    const seq = live ? await sample(device, signal, 3) : recorder.samples;
    const maps = seq.map((s) => new Map(s.interfaces.map((l) => [l.name, l])));
    const accounts = [...new Set(seq.flatMap((s) => s.interfaces.map((l) => l.name)))]
      .slice(0, 256)
      .map((name) => {
        let gaps = 0;
        function total(key: "rx" | "tx") {
          let bytes = 0,
            seen = false;
          for (let i = 1; i < maps.length; i++) {
            const a = maps[i - 1].get(name)?.[key],
              b = maps[i].get(name)?.[key];
            if (a === undefined || b === undefined || b < a) {
              gaps++;
              continue;
            }
            bytes += b - a;
            seen = true;
          }
          return seen ? bytes / 1e9 : null;
        }
        return { name, rxGB: total("rx"), txGB: total("tx"), gaps };
      });
    return observe(
      {
        accounts,
        hours: (seq.at(-1)!.at - seq[0].at) / 3600000,
        billing: "Outbound",
        periodDays: 30,
        currency: "USD",
      },
      live ? "Live · short window" : "Saved",
    );
  },
};
sources.review_network_playbook = {
  label: "Draft from router calls",
  router: true,
  async load(signal, device) {
    const calls = (await savedCalls(signal, device))
      .filter((c) => c.tool !== "review_network_playbook" && c.phase === "completed")
      .slice(0, 20)
      .reverse();
    if (!calls.length) throw new Error("No successful calls recorded for this router.");
    return {
      name: `Successful calls · ${device}`.slice(0, 120),
      prerequisites: ["Review scope and verify target devices"],
      ready: false,
      steps: calls.map((c) => ({
        task: c.tool,
        verify: `Verify on ${c.device}`.slice(0, 120),
        changesState: c.write,
        result: "pending",
      })),
    };
  },
};
async function savedPolicies(signal: AbortSignal, device: string) {
  const { policies } = await api<{ policies: RoutingPolicy[] }>(
    `/api/service-routing?device=${encodeURIComponent(device)}`,
    signal,
  );
  const usable = policies.filter((p) => p.state !== "removed");

  return usable;
}
sources.simulate_network_twin = {
  label: "Refresh routing model",
  router: true,
  async load(signal, device) {
    const policies = await savedPolicies(signal, device);
    if (!policies.length) return liveDefaults(device, signal);
    return {
      paths: policies.flatMap((p) =>
        p.tables.map((table) => {
          const s = p.samples.filter((s) => s.table === table).at(-1);
          return {
            client: device,
            family: p.family,
            service: `${p.host} · ${p.id}`.slice(-120),
            hops: [table],
            priority: table === p.primary ? 1 : 2,
            weight: 1,
            state:
              !s || Date.now() - s.at > 300000
                ? "unknown"
                : s.state === "pass"
                  ? "ready"
                  : s.state === "fail"
                    ? "unavailable"
                    : "unknown",
          };
        }),
      ),
    };
  },
};
type Probes = {
  samples: { service: string; path: string; at: number; health: string; rtt?: number }[];
  missing: number;
};
const previousProbes = new Map<string, Probes>();
async function managedProbes(signal: AbortSignal, device: string, probe = false) {
  const result = await read<Probes>(probe ? "probe" : "peers", device, signal);
  if (!result.samples.length) {
    const { routes } = await read<Defaults>("defaults", device, signal);
    const asOf = Date.now();
    const samples = routes
      .filter((r) => !r.blocked)
      .map((r) => ({
        service: `${r.family} · ${r.table}`.slice(0, 120),
        path: r.gateway.slice(0, 120),
        at: asOf,
        health: "unknown",
      }));
    if (!samples.length) throw new Error("No matched links or usable default routes.");
    return observe({ workload: "Browsing", samples, asOf }, "Route inventory · no matched peers");
  }
  if (probe) previousProbes.set(device, result);
  const previous = previousProbes.get(device)?.samples ?? [];
  const samples = probe
    ? result.samples
    : result.samples.flatMap((p) => {
        const recent = previous.filter(
          (s) => s.service === p.service && s.path === p.path && Date.now() - s.at < 300000,
        );
        return recent.length ? recent : [p];
      });
  const origin = samples.some((s) => s.health !== "unknown")
    ? "Managed ICMP"
    : "Managed links · unmeasured";
  return observe(
    { workload: "Browsing", samples, windowMinutes: 5, asOf: Date.now() },
    origin + (result.missing ? " · partial" : ""),
  );
}
sources.rank_traffic_paths = {
  label: "Read path evidence",
  probe: (signal, device) => managedProbes(signal, device, true),
  router: true,
  async load(signal, device) {
    const policies = await savedPolicies(signal, device);
    const samples = policies.flatMap((p) =>
      p.samples.map((s) => ({
        service: `${p.name} · ${p.family}`,
        path: s.table,
        at: s.at,
        health: s.state,
        rtt: s.elapsedMs,
      })),
    );
    if (!samples.some((s) => Date.now() - s.at < 3600000)) return managedProbes(signal, device);
    return observe(
      { workload: "Browsing", samples: samples.slice(-2000), asOf: Date.now() },
      "Saved HTTPS",
    );
  },
};

async function loadGraph(device: string, signal: AbortSignal) {
  const { nodes, skipped } = await read<Awaited<ReturnType<typeof inventory>>>(
    "inventory",
    device,
    signal,
  );
  return { nodes, label: `Live · scoped${skipped ? ` · ${skipped} omissions` : ""}` };
}
sources.trace_config_dependencies = {
  router: true,
  label: "Read dependencies",
  async load(signal, device) {
    const { nodes, label } = await loadGraph(device, signal);
    return observe({ nodes }, label);
  },
};
sources.assess_change_impact = {
  router: true,
  label: "Read affected objects",
  async load(signal, device) {
    const { nodes, label } = await loadGraph(device, signal);
    const count = (name: string) =>
      nodes.reduce((n, r) => n + Number(r.requires.includes(name)), 0);
    const first = [...nodes].sort((a, b) => count(b.name) - count(a.name))[0];
    return observe(
      {
        nodes,
        changes: [first.name],
        checks: [
          { name: "Management after change", result: "unknown" },
          { name: "Client connectivity", result: "unknown" },
        ],
      },
      label,
    );
  },
};

sources.compare_network_experiments = {
  label: "Refresh run history",
  async load(signal) {
    const { runs } = await api<BandwidthState>("/api/bandwidth", signal);
    return historicTrials(runs);
  },
};

sources.review_router_script = {
  router: true,
  label: "Inspect stored scripts",
  async load(signal, device) {
    return observe(
      await read<{ inspections: unknown[] }>("scripts", device, signal),
      "Live · metadata only",
    );
  },
};

sources.compare_internet_identity = {
  label: "Read public addresses",
  router: true,
  async load(signal, device) {
    const { observations, missing } = await read<{ observations: unknown[]; missing: string[] }>(
      "identity",
      device,
      signal,
    );
    if (!observations.length)
      throw new Error(
        "No public address visible on this router. Enter an observed client address below.",
      );
    return observe(
      { target: "NL", observations },
      `Router addresses${missing.length ? " · partial" : ""}`,
    );
  },
};
