import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { Cmd, looksLikeError } from "../core/routeros";
import { createContext } from "../core/context";
import type { ToolContext } from "../core/context";
import { getConfig, resolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { executeMikrotikCommand } from "../core/connector";
import { checkedRead } from "../home/read";
import { readRoutingRows as rows, readRoutingAddressPage } from "./read";
import { routerRoutingInventory } from "./inventory";
import { captureSnapshot } from "../snapshots/capture";
import { getSafeModeManager } from "../ssh/safe-mode";
import { addressAllowed } from "../service-contracts/model";
import { nativeProbeIO } from "../service-contracts/probe";
import { operationsStore } from "../operations/store";
import {
  routingInput,
  planCommands,
  fingerprint,
  ownerTag,
  routingPath,
  enabled,
  chooseExit,
} from "./model";
import type { RoutingPolicy, RoutingFacts, PathSample } from "./model";
import { domainMatches, isWildcard } from "./domain";
import { readPolicyTraffic } from "./traffic";

const kind = "service-routing";
function access(ctx: ToolContext, tool: string, write = false): string {
  const device = resolveDeviceName(ctx.device);
  assertDeviceAccess([device], tool, write ? "WRITE" : "READ");
  return device;
}
async function locked<T>(device: string, work: () => Promise<T>): Promise<T> {
  const store = await operationsStore(),
    owner = randomUUID();
  store.lock(device, owner);
  try {
    return await work();
  } finally {
    store.unlock(device, owner);
  }
}
export async function routingPolicy(id: string, device: string): Promise<RoutingPolicy> {
  const policy = (await operationsStore()).get<RoutingPolicy>(kind, id, device);
  if (!policy) throw new Error("Policy not found on the selected router.");
  return policy;
}
function save(policy: RoutingPolicy, message?: string): Promise<void> {
  policy.updatedAt = Date.now();
  if (message)
    policy.history = [{ at: policy.updatedAt, message }, ...policy.history].slice(0, 100);
  return operationsStore().then((store) => store.put(kind, policy));
}
export async function routingInventory(ctx: ToolContext) {
  const device = access(ctx, "service_routing_inventory");
  const snapshot = await routerRoutingInventory.read(device, ctx);
  const tables = snapshot.sections.tables.rows;
  return {
    ...snapshot,
    tables: tables.filter((r) => enabled(r) && ["yes", "true"].includes(r.fib)).map((r) => r.name),
    targets: Object.entries(getConfig().serviceProbes.targets)
      .filter(([, t]) => t.kind === "https")
      .map(([alias, t]) => ({ alias, host: t.host })),
  };
}
export async function listRouting(ctx: ToolContext) {
  const device = access(ctx, "list_service_routing");
  return { policies: (await operationsStore()).list<RoutingPolicy>(kind, device) };
}
export async function routingAddressPage(
  family: "ipv4" | "ipv6",
  offset: number,
  ctx: ToolContext,
) {
  const device = access(ctx, "service_routing_address_page");
  return {
    device,
    family,
    offset,
    ...(await readRoutingAddressPage(
      `${routingPath(family)} address-list`,
      { ...ctx, device },
      offset,
    )),
  };
}
export async function createRouting(input: unknown, ctx: ToolContext) {
  const device = access(ctx, "create_service_routing", true),
    a = routingInput.parse(input);
  const target = a.target ? getConfig().serviceProbes.targets[a.target] : undefined;
  if (a.target && (!target || target.kind !== "https"))
    throw new Error("Select an administrator-approved HTTPS probe alias first.");
  // Legacy approved targets may also use an IP literal; domain drafts use the stricter DNS schema.
  const host = a.domain ?? target?.host.toLowerCase();
  if (!host) throw new Error("Enter a domain or choose an approved service.");
  if (target && !domainMatches(host, target.host))
    throw new Error(
      "The approved probe hostname must match the exact domain or its wildcard subdomains.",
    );
  const store = await operationsStore();
  if (store.list(kind, device).length >= 100) throw new Error("Router policy limit reached (100).");
  const policy: RoutingPolicy = {
    ...a,
    id: randomUUID(),
    device,
    host,
    probeHost: target?.host,
    updatedAt: Date.now(),
    state: "draft",
    samples: [],
    history: [],
  };
  await save(policy, "Draft saved. No router changes or probes yet.");
  return policy;
}
export async function routingTraffic(id: string, ctx: ToolContext) {
  const device = access(ctx, "service_routing_traffic");
  return readPolicyTraffic(await routingPolicy(id, device), { ...ctx, device });
}
async function facts(policy: RoutingPolicy, ctx: ToolContext): Promise<RoutingFacts> {
  const base = routingPath(policy.family);
  // Sequential bounded reads avoid occupying the entire shared SSH pool.
  const tables = await rows("/routing table", "name,fib,disabled", ctx);
  const routes = await rows(
    policy.family === "ipv4" ? "/ip route" : "/ipv6 route",
    "routing-table,dst-address,gateway,active,disabled,blackhole,type",
    ctx,
  );
  const mangle = await rows(`${base} mangle`, undefined, ctx);
  const filters = await rows(`${base} filter`, "action,disabled", ctx);
  if (policy.family === "ipv4") {
    const active = (
      await checkedRead("/ip firewall connection print count-only where fasttrack=yes", ctx)
    ).trim();
    if (!/^\d+$/.test(active) || Number(active) > 0)
      throw new Error("Active FastTrack connections must drain before routing can be changed.");
  }
  const vrfs = await rows("/ip vrf", "name,interfaces,disabled", ctx);
  const addresses = await rows(
    `${base} address-list`,
    "list,address,comment,dynamic,disabled",
    ctx,
    [`${ownerTag(policy.id)}-src`, `${ownerTag(policy.id)}-dst`],
  );
  const result: RoutingFacts = { tables, routes, mangle, filters, vrfs, addresses };
  if (isWildcard(policy.host)) {
    result.dns = await rows(
      "/ip dns static",
      "name,regexp,type,address-list,match-subdomain,forward-to,disabled,comment",
      ctx,
    );
    result.version = (await checkedRead(":put [/system resource get version]", ctx)).trim();
    result.dnsRemoteRequests = ["yes", "true"].includes(
      (await checkedRead(":put [/ip dns get allow-remote-requests]", ctx)).trim(),
    );
  }
  return result;
}
export function fetchCommand(
  address: string,
  table: string,
  host: string,
  path: string,
  port: number,
  sourceAddress?: string,
  timeout = "5s",
): string {
  if (!isIP(address) || (sourceAddress !== undefined && !isIP(sourceAddress)))
    throw new Error("The HTTPS probe requires a numeric destination and source IP.");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("The HTTPS probe requires a valid TCP port.");
  // Keep the TLS name and path in the URL while pinning the approved address and VRF.
  return new Cmd("/tool fetch")
    .set("address", `${address}@${table}`)
    .set("url", `https://${host}:${port}${path}`)
    .opt("src-address", sourceAddress)
    .set("http-method", "head")
    .set("check-certificate", "yes")
    .set("http-max-redirect-count", 0)
    .set("idle-timeout", timeout)
    .set("duration", timeout)
    .set("output", "none")
    .raw("as-value")
    .jsonResult();
}

export async function probeRouterHttps(
  targetName: string,
  sourceAddress: string | undefined,
  ctx: ToolContext,
) {
  access(ctx, "probe_router_https");
  const { targets, timeoutMs } = getConfig().serviceProbes;
  const target = Object.hasOwn(targets, targetName) ? targets[targetName] : undefined;
  if (target?.kind !== "https")
    throw new Error("Select an HTTPS alias configured in serviceProbes.targets.");
  const answers = await nativeProbeIO.resolve(target.host, timeoutMs);
  if (!answers.length || answers.some((ip) => !addressAllowed(ip, target.addresses)))
    throw new Error("DNS did not return exclusively approved target addresses.");
  const address = answers.find((ip) => !sourceAddress || isIP(ip) === isIP(sourceAddress));
  if (!address) throw new Error("No approved target address matches the source address family.");
  const cmd = fetchCommand(
    address,
    "main",
    target.host,
    target.path,
    target.port,
    sourceAddress,
    `${timeoutMs}ms`,
  );
  const raw = await executeMikrotikCommand(cmd, ctx, { maxMs: timeoutMs + 3000 });
  if (looksLikeError(raw)) throw new Error(`Router HTTPS probe failed: ${raw.trim()}`);
  const result = JSON.parse(raw.trim()) as { status?: string; code?: number };
  if (result?.status !== "finished")
    throw new Error("RouterOS did not confirm a completed HTTPS request.");
  return {
    target: targetName,
    address,
    port: target.port,
    status: result.status,
    code: result.code,
  };
}
async function probe(policy: RoutingPolicy, ctx: ToolContext): Promise<void> {
  if (!policy.target)
    throw new Error(
      "This is a manual domain route. Add an approved HTTPS probe in a new policy to check exits or authorize failover.",
    );
  const target = getConfig().serviceProbes.targets[policy.target];
  if (!target || target.kind !== "https" || target.host !== (policy.probeHost ?? policy.host))
    throw new Error("Probe approval changed. Create a new policy.");
  const vrfs = await rows("/ip vrf", "name,disabled", ctx);
  let addresses: string[] = [];
  try {
    addresses = await nativeProbeIO.resolve(target.host, 3000);
    if (addresses.some((a) => !addressAllowed(a, target.addresses))) addresses = [];
  } catch {
    /* Explicit unknown below. */
  }
  const address = addresses.find((a) => isIP(a) === (policy.family === "ipv4" ? 4 : 6));
  for (const table of policy.tables) {
    const sample: PathSample = {
      table,
      at: Date.now(),
      state: "unknown",
      detail: "No approved DNS answer for this IP family.",
    };
    if (address) {
      sample.address = address;
      sample.detail =
        "This routing table is not a VRF. A table-only HTTPS path cannot be proved by fetch.";
      if (vrfs.some((v) => v.name === table && enabled(v))) {
        const start = Date.now();
        try {
          const raw = await executeMikrotikCommand(
            fetchCommand(address, table, target.host, target.path, target.port),
            ctx,
            { maxMs: 8000 },
          );
          sample.elapsedMs = Date.now() - start;
          if (looksLikeError(raw)) {
            // Parser/transport errors do not establish failure of the service itself.
            if (/failure:.*(?:fetch failed|SSL|connection|timeout|resolving|status)/i.test(raw)) {
              sample.state = "fail";
              sample.detail = "Router fetch reported an HTTP, TLS or connection failure.";
            } else
              sample.detail = "Router fetch was rejected or unsupported; path health is unknown.";
          } else {
            const result = JSON.parse(raw.trim()) as { status?: string; code?: number };
            if (
              result.status === "finished" &&
              (result.code === undefined ||
                (Number(result.code) >= 200 && Number(result.code) < 300))
            ) {
              sample.state = sample.elapsedMs <= policy.maxLatencyMs ? "pass" : "fail";
              sample.detail = `HTTPS HEAD completed via VRF ${table}; elapsed includes SSH overhead. Not a client-path or throughput test.`;
            }
          }
        } catch {
          sample.detail =
            "Router query did not produce verified fetch evidence. Connection or capability may be unavailable.";
        }
      }
    }
    policy.samples.push(sample);
  }
  policy.samples = policy.samples.slice(-180);
  await save(policy);
}
export async function probeRouting(id: string, ctx: ToolContext) {
  const device = access(ctx, "probe_service_routing");
  return locked(device, async () => {
    const policy = await routingPolicy(id, device);
    await probe(policy, ctx);
    return policy;
  });
}
async function preview(policy: RoutingPolicy, table: string, remove: boolean, ctx: ToolContext) {
  const snapshot = await facts(policy, ctx);
  policy.plan = {
    id: randomUUID(),
    table,
    remove,
    expiresAt: Date.now() + 120_000,
    fingerprint: fingerprint(snapshot),
    commands: planCommands(policy, table, snapshot, remove),
    warnings: [
      "IP-based matching includes other services sharing the resolved IPs. Counters measure client-to-service matched packets, not successful delivery or download totals.",
      ...(isWildcard(policy.host)
        ? [
            "Subdomains only; apex excluded. Clients must query this router DNS. External DNS, client DoH/DoT and previously cached answers can bypass learning. FWD uses existing upstream DNS and bypasses router adlists for matching names, for all DNS clients; no DNS interception or exposure is added.",
          ]
        : []),
      ...(policy.precedence === "before-existing"
        ? [
            "This scoped policy is inserted before existing routing rules. On shared IPs it takes precedence; other rules are not rewritten. Existing connections may be interrupted.",
          ]
        : []),
    ],
  };
  await save(policy, "Preview created. Review scope and commands; valid for two minutes.");
  return policy;
}
export async function previewRouting(id: string, table: string, remove: boolean, ctx: ToolContext) {
  const device = access(ctx, "preview_service_routing");
  return locked(device, async () => preview(await routingPolicy(id, device), table, remove, ctx));
}
function passing(policy: RoutingPolicy, table: string) {
  const latest = policy.samples.findLast((s) => s.table === table);
  const now = Date.now();
  return latest?.state === "pass" && latest.at <= now && now - latest.at < 120000;
}
async function apply(
  policy: RoutingPolicy,
  planId: string,
  ctx: ToolContext,
  guard?: { until: number; rollback?: boolean },
) {
  const priorState = policy.state;
  const previous = policy.activeTable;
  const checkDeadline = () => {
    if (guard && Date.now() >= guard.until) throw new Error("Switch authorization expired.");
  };
  const plan = policy.plan;
  if (!plan || plan.id !== planId || plan.expiresAt < Date.now())
    throw new Error("Preview expired or changed. Preview again before confirming.");
  access(ctx, "apply_service_routing", true);
  if (fingerprint(await facts(policy, ctx)) !== plan.fingerprint)
    throw new Error("Router configuration changed after preview.");
  const safe = getSafeModeManager(policy.device);
  if (safe.isActive) throw new Error("Finish the existing Safe Mode session first.");
  checkDeadline();
  policy.snapshot = await captureSnapshot(ctx, `Before service route ${policy.name}`, true);
  policy.state = "uncertain";
  policy.armedUntil = undefined;
  policy.workflow = undefined;
  await save(policy, "Apply started; outcome must be read back before being considered active.");
  let owned = false,
    writeStarted = false,
    commitAttempted = false;
  try {
    if (!(await safe.enable()).startsWith("Safe mode ENABLED"))
      throw new Error(
        "Could not acquire Safe Mode. Check the SSH account and interactive login, then preview again.",
      );
    owned = true;
    if (fingerprint(await facts(policy, ctx)) !== plan.fingerprint)
      throw new Error("Router changed while entering Safe Mode.");
    checkDeadline();
    writeStarted = true;
    for (const command of plan.commands) await checkedRead(command, ctx);
    const after = await facts(policy, ctx);
    const matched = after.mangle.filter((r) => r.comment === ownerTag(policy.id));
    if (
      plan.remove
        ? matched.length !== 0
        : matched.filter(
            (r) =>
              r.action === "mark-routing" && r["new-routing-mark"] === plan.table && enabled(r),
          ).length !== 1
    )
      throw new Error("Router read-back did not match this preview.");
    if (plan.remove) {
      if (after.addresses.some((r) => r.comment === ownerTag(policy.id)))
        throw new Error("Owned address-list removal not confirmed.");
      if (after.dns?.some((r) => r.comment === ownerTag(policy.id)))
        throw new Error("Owned DNS entry removal not confirmed.");
    } else {
      planCommands({ ...policy, state: "active", activeTable: plan.table }, plan.table, after);
    }
    await checkedRead("/system identity print", ctx);
    if (guard) {
      await probe(policy, ctx);
      if (!passing(policy, plan.table))
        throw new Error("Destination probe failed or was inconclusive after the change.");
      if (fingerprint(await facts(policy, ctx)) !== fingerprint(after))
        throw new Error("Routing changed during verification.");
      checkDeadline();
    }
    commitAttempted = true;
    if (!(await safe.commit()).ok)
      throw new Error("Commit outcome uncertain. Do not replay the change.");
    owned = false;
    policy.state = plan.remove ? "removed" : "active";
    policy.activeTable = plan.remove ? undefined : plan.table;
    policy.rollback =
      policy.target &&
      previous &&
      previous !== policy.activeTable &&
      policy.activeTable &&
      !guard?.rollback
        ? {
            id: randomUUID(),
            previous,
            current: policy.activeTable,
            fingerprint: fingerprint(after),
          }
        : undefined;
    policy.lastSwitchAt = Date.now();
    policy.plan = undefined;
    policy.error = undefined;
    await save(
      policy,
      plan.remove
        ? "Owned routing policy removed."
        : `Routing read-back verified: ${plan.table}. Client delivery still requires a client check.`,
    );
    routerRoutingInventory.clear();
  } catch (error) {
    routerRoutingInventory.clear();
    if (owned && !commitAttempted) await safe.rollback().catch(() => {});
    if (!writeStarted) {
      policy.state = priorState;
      policy.plan = undefined;
      await save(
        policy,
        "No routing commands sent. Automation paused. Review a new preview before retrying.",
      );
      throw error;
    }
    if (owned && !commitAttempted && guard && previous) {
      // CHR may still expose the new mark immediately after SSH disconnect.
      for (const delay of [0, 500, 1000]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (safe.isActive || safe.requiresRecovery) break;
        const restored = await facts(policy, ctx).catch(() => undefined);
        if (!restored || safe.isActive || safe.requiresRecovery) break;
        if (fingerprint(restored) !== plan.fingerprint) continue;
        policy.state = "active";
        policy.plan = undefined;
        policy.error = error instanceof Error ? error.message : "Verification failed";
        await save(
          policy,
          `Switch cancelled. Rollback verified on ${previous}. Automation paused.`,
        );
        throw error;
      }
    }
    policy.error = error instanceof Error ? error.message : "Apply failed";
    await save(
      policy,
      "Apply not confirmed; automation stopped. Inspect the saved backup and router state.",
    );
    throw error;
  }
  return policy;
}
export async function applyRouting(id: string, planId: string, confirm: boolean, ctx: ToolContext) {
  const device = access(ctx, "apply_service_routing", true);
  if (!confirm) throw new Error("Explicit confirmation of the exact preview is required.");
  return locked(device, async () => apply(await routingPolicy(id, device), planId, ctx));
}
export async function armRouting(
  id: string,
  minutes: number,
  confirm: boolean,
  ctx: ToolContext,
  optimizeLatency = false,
  workflow?: RoutingPolicy["workflow"],
) {
  const device = access(ctx, "arm_service_routing", true);
  if (!confirm) throw new Error("Confirm the time-limited automatic failover authorization.");
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 60)
    throw new Error("Authorization must be 0–60 minutes.");
  return locked(device, async () => {
    const policy = await routingPolicy(id, device);
    if (minutes) {
      if (!policy.target)
        throw new Error(
          "Automatic failover requires an approved HTTPS probe; this is a manual domain route.",
        );
      const other = (await operationsStore())
        .list<RoutingPolicy>(kind, device)
        .some((p) => p.id !== id && (p.armedUntil ?? 0) > Date.now());
      if (other)
        throw new Error("Only one automatic service policy per router can be armed at a time.");
      if (policy.state !== "active" || policy.tables.length < 2)
        throw new Error("Apply a policy with at least two exits first.");
      if (workflow) {
        access(ctx, "get_flight_recorder");
        const r = (await operationsStore()).get<import("../flight-recorder/model").FlightRecord>(
          "flight-recorder",
          device,
          device,
        );
        if (
          optimizeLatency ||
          !r?.enabled ||
          r.revision !== workflow.revision ||
          !policy.tables.includes(workflow.table) ||
          workflow.table === policy.activeTable ||
          !r.flows?.some(
            (f) =>
              f.enabled &&
              f.name === workflow.name &&
              f.action === "switch route" &&
              f.route?.policyId === id &&
              f.route.table === workflow.table,
          )
        )
          throw new Error(
            "Select an enabled saved workflow with a matching revision and alternative exit.",
          );
      }
      if (policy.tables.some((t) => !passing(policy, t)))
        throw new Error("Every authorized exit needs a fresh passing VRF probe before arming.");
    }
    policy.workflow = minutes ? workflow : undefined;
    policy.optimizeLatency = minutes > 0 && optimizeLatency;
    policy.armedUntil = minutes ? Date.now() + minutes * 60_000 : undefined;
    await save(
      policy,
      policy.workflow
        ? `Workflow ${policy.workflow.name} authorized once toward ${policy.workflow.table} for ${minutes} minutes.`
        : minutes
          ? `${policy.optimizeLatency ? "Adaptive latency switching and failover" : "Automatic failover"} authorized for ${minutes} minutes, only between the saved exits.`
          : "Automatic failover paused; the current route stays in place.",
    );
    return policy;
  });
}
let timer: ReturnType<typeof setInterval> | undefined;
let ticking = false;
export function startRoutingMonitor(): void {
  if (timer) return;
  timer = setInterval(() => {
    void routingTick().catch(() => {});
  }, 30_000);
  timer.unref();
}
export function stopRoutingMonitor(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
export async function routingTick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const store = await operationsStore();
    for (const [device, dc] of Object.entries(getConfig().devices)) {
      if (dc.disabled) continue;
      for (const saved of store
        .list<RoutingPolicy>(kind, device)
        .filter((p) => (p.armedUntil ?? 0) > Date.now())) {
        try {
          const ctx = createContext(undefined, device);
          access(ctx, "arm_service_routing", true);
          access(ctx, "probe_service_routing");
          access(ctx, "apply_service_routing", true);
          await locked(device, async () => {
            const policy = await routingPolicy(saved.id, device),
              until = policy.armedUntil;
            if (policy.workflow || !until || until <= Date.now()) return;
            await probe(policy, ctx);
            const next = chooseExit(policy, Date.now());
            if (!next) return;
            await preview(policy, next, false, ctx);
            if ((until ?? 0) <= Date.now()) return;
            await apply(policy, policy.plan!.id, ctx, { until });
            policy.armedUntil = until;
            await save(policy, "Automatic failover completed within the saved authorization.");
          });
        } catch {
          /* Recorded apply uncertainty stops automation; polling must not crash the host. */
        }
      }
    }
  } finally {
    ticking = false;
  }
}

export async function switchFromWorkflow(
  f: import("../automation/flows").Flow,
  revision: number,
  ctx: ToolContext,
) {
  const device = access(ctx, "arm_service_routing", true);
  access(ctx, "apply_service_routing", true);
  access(ctx, "probe_service_routing");
  const route = f.route;
  if (!f.enabled || f.action !== "switch route" || !route)
    throw new Error("Missing enabled routing workflow.");
  // Consumed workflows can fire again during manual rollback. Recheck all grants under the lock.
  if (!(await routingPolicy(route.policyId, device)).workflow)
    return "Inactive or expired route authorization.";
  return locked(device, async () => {
    const policy = await routingPolicy(route.policyId, device);
    const { workflow, armedUntil: until } = policy;
    if (
      !workflow ||
      workflow.revision !== revision ||
      workflow.name !== f.name ||
      workflow.table !== route.table ||
      !until ||
      Date.now() >= until
    )
      return "Inactive or expired route authorization.";
    if (
      policy.state !== "active" ||
      !policy.activeTable ||
      policy.activeTable === route.table ||
      !policy.tables.includes(route.table)
    )
      return "No eligible alternative exit.";
    if (Date.now() - (policy.lastSwitchAt ?? 0) < policy.cooldownSeconds * 1000)
      return "Service routing cooldown active.";
    await probe(policy, ctx);
    if (!passing(policy, route.table)) {
      await save(policy, "Workflow blocked: selected destination did not pass its HTTPS probe.");
      return "Destination health not verified.";
    }
    await preview(policy, route.table, false, ctx);
    await apply(policy, policy.plan!.id, ctx, { until });
    await save(policy, "Workflow switch verified. One-shot authorization consumed.");
    return `Switched to ${route.table}. Automation paused.`;
  });
}
export async function rollbackRouting(
  id: string,
  rollbackId: string,
  confirm: boolean,
  ctx: ToolContext,
) {
  const device = access(ctx, "rollback_service_routing", true);
  access(ctx, "probe_service_routing");
  access(ctx, "apply_service_routing", true);
  if (!confirm) throw new Error("Confirm restoration of the previous exit.");
  return locked(device, async () => {
    const p = await routingPolicy(id, device);
    const checkpoint = p.rollback;
    if (
      !checkpoint ||
      checkpoint.id !== rollbackId ||
      p.state !== "active" ||
      p.activeTable !== checkpoint.current
    )
      throw new Error("Rollback checkpoint is stale or unavailable.");
    if (fingerprint(await facts(p, ctx)) !== checkpoint.fingerprint)
      throw new Error("Routing changed since the switch. Review a new preview.");
    await probe(p, ctx);
    if (!passing(p, checkpoint.previous))
      throw new Error("Previous exit did not pass its HTTPS probe.");
    await preview(p, checkpoint.previous, false, ctx);
    if (p.plan!.fingerprint !== checkpoint.fingerprint)
      throw new Error("Routing changed while preparing rollback.");
    await apply(p, p.plan!.id, ctx, { until: p.plan!.expiresAt, rollback: true });
    await save(p, `Rollback verified on ${checkpoint.previous}. Automation paused.`);
    return p;
  });
}
