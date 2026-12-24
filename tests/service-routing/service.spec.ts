import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  fetchCommand,
  startRoutingMonitor,
  stopRoutingMonitor,
  routingTick,
  createRouting,
  listRouting,
  previewRouting,
  applyRouting,
  armRouting,
  rollbackRouting,
  switchFromWorkflow,
  probeRouting,
  routingTraffic,
} from "../../src/service-routing/service";
import { operationsRoutes } from "../../src/observability/operations-routes";
import { parseRecords } from "../../src/core/routeros-parse";
import { ownerTag } from "../../src/service-routing/model";
import type { RoutingPolicy } from "../../src/service-routing/model";

const mock = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  readOnly: false,
  rules: [] as Record<string, string>[],
  addresses: [] as Record<string, string>[],
  dns: [] as Record<string, string>[],
  commands: [] as string[],
  retain: "",
  fail: false,
  backupVrf: false,
  probeCode: vi.fn(() => 200),
  commitOk: true,
  locks: new Set<string>(),
  enable: vi.fn(async () => "Safe mode ENABLED"),
  commit: vi.fn(async () => ({ ok: true })),
  rollback: vi.fn(async () => ({ ok: true })),
}));
vi.mock("../../src/core/registry", () => ({
  defineTool: (tool: unknown) => tool,
  READ: {},
  WRITE: {},
  DESTRUCTIVE: {},
}));
vi.mock("../../src/core/runtime", () => ({
  onConfigChanged: () => {},
  resolveDeviceName: (d: string) => {
    if (!["lab", "other"].includes(d)) throw new Error("Unknown router");
    return d;
  },
  getConfig: () => ({
    devices: { lab: {} },
    serviceProbes: {
      targets: {
        example: {
          kind: "https",
          host: "example.com",
          path: "/health",
          port: 443,
          addresses: ["203.0.113.5"],
        },
      },
    },
  }),
}));
vi.mock("../../src/core/scoped-access", () => ({
  assertDeviceAccess: (_d: string[], _t: string, risk: string) => {
    if (mock.readOnly && risk !== "READ") throw new Error("read-only");
  },
}));
vi.mock("../../src/operations/store", () => ({
  operationsStore: async () => ({
    get: (_k: string, id: string, device: string) => {
      const p = mock.records.get(id) as RoutingPolicy;
      return p?.device === device ? structuredClone(p) : undefined;
    },
    put: (_k: string, p: RoutingPolicy) => mock.records.set(p.id, structuredClone(p)),
    list: (_k: string, device: string) =>
      [...mock.records.values()]
        .filter((p) => (p as RoutingPolicy).device === device)
        .map((p) => structuredClone(p)),
    lock: (d: string) => {
      if (mock.locks.has(d)) throw new Error("locked");
      mock.locks.add(d);
    },
    unlock: (d: string) => mock.locks.delete(d),
  }),
}));
vi.mock("../../src/service-routing/read", () => ({
  readRoutingAddressPage: async () => ({
    rows: structuredClone(mock.addresses),
    total: mock.addresses.length,
  }),
  readRoutingRows: async (path: string) => {
    if (path === "/routing table")
      return [
        { name: "main", fib: "yes" },
        { name: "warp", fib: "yes" },
      ];
    if (path === "/ip route")
      return ["main", "warp"].map((t) => ({
        "routing-table": t,
        "dst-address": "0.0.0.0/0",
        active: "yes",
        gateway: "192.0.2.1",
      }));
    if (path.endsWith("mangle")) return structuredClone(mock.rules);
    if (path.endsWith("address-list")) return structuredClone(mock.addresses);
    if (path === "/ip vrf")
      return mock.backupVrf ? [{ name: "main" }, { name: "warp" }] : [{ name: "main" }];
    if (path === "/ip dns static") return structuredClone(mock.dns);
    return [];
  },
}));
vi.mock("../../src/home/read", () => ({
  checkedRead: async (command: string) => {
    mock.commands.push(command);
    if (command.includes("get version")) return "7.24.2 (stable)";
    if (command.includes("get allow-remote-requests")) return "true";
    if (command.includes("count-only")) return "0";
    if (command.includes(" remove ")) {
      const remaining = (r: Record<string, string>) => !r.comment || !command.includes(r.comment);
      if (command.includes("mangle") && mock.retain !== "mangle")
        mock.rules = mock.rules.filter(remaining);
      if (command.includes("address-list") && mock.retain !== "addresses")
        mock.addresses = mock.addresses.filter(remaining);
      if (command.includes("dns static") && mock.retain !== "dns")
        mock.dns = mock.dns.filter(remaining);
    }
    if (command.includes("mangle set ")) {
      const mark = mock.rules.find((r) => r.action === "mark-routing");
      if (mark) mark["new-routing-mark"] = command.split("new-routing-mark=")[1];
    }
    if (command.includes(" add ")) {
      if (mock.fail) throw new Error("Lost SSH response");
      if (command.includes("mangle")) mock.rules.push(parseRecords(`0 ${command}`).rows[0]);
      if (/^\/(ip|ipv6) firewall address-list/.test(command))
        mock.addresses.push(parseRecords(`0 ${command}`).rows[0]);
      if (command.startsWith("/ip dns static")) mock.dns.push(parseRecords(`0 ${command}`).rows[0]);
    }
    return "";
  },
}));
vi.mock("../../src/snapshots/capture", () => ({ captureSnapshot: async () => "backup-before" }));
vi.mock("../../src/ssh/safe-mode", () => ({
  getSafeModeManager: () => ({
    isActive: false,
    enable: mock.enable,
    commit: mock.commit,
    rollback: mock.rollback,
  }),
}));
vi.mock("../../src/service-contracts/probe", () => ({
  nativeProbeIO: { resolve: async () => ["203.0.113.5"] },
}));
vi.mock("../../src/core/connector", () => ({
  executeMikrotikCommand: async () =>
    JSON.stringify({ status: "finished", code: mock.probeCode() }),
}));
const ctx = { device: "lab", info: () => {}, error: () => {} };
const input = {
  name: "Example",
  target: "example",
  family: "ipv4",
  sources: ["10.1.0.0/24"],
  tables: ["main", "warp"],
  primary: "main",
};
beforeEach(() => {
  mock.records.clear();
  mock.locks.clear();
  mock.rules = [];
  mock.addresses = [];
  mock.dns = [];
  mock.commands = [];
  mock.readOnly = false;
  mock.fail = false;
  mock.backupVrf = false;
  mock.probeCode.mockReset().mockReturnValue(200);
  mock.retain = "";
  vi.clearAllMocks();
  mock.commit.mockResolvedValue({ ok: true });
});
describe("service routing lifecycle", () => {
  it("creates manual domain drafts without sending a probe and denies unapproved/mismatched probe hosts", async () => {
    const p = await createRouting({ ...input, target: undefined, domain: "API.Example.com" }, ctx);
    expect(p.host).toBe("api.example.com");
    expect(mock.commands).toHaveLength(0);
    await expect(probeRouting(p.id, ctx)).rejects.toThrow(/manual domain/);
    await expect(armRouting(p.id, 30, true, ctx)).rejects.toThrow(/probe/);
    await expect(createRouting({ ...input, domain: "other.com" }, ctx)).rejects.toThrow(
      /must match/,
    );
    await expect(
      createRouting({ ...input, domain: "*.example.com", dnsLearningConfirmed: true }, ctx),
    ).rejects.toThrow(/must match/);
  });
  it("leaves unprobed manual switches on the ordinary preview path", async () => {
    const p = await createRouting({ ...input, target: undefined, domain: "example.com" }, ctx);
    for (const table of ["main", "warp"]) {
      const plan = await previewRouting(p.id, table, false, ctx);
      const applied = await applyRouting(p.id, plan.plan!.id, true, ctx);
      expect(applied.activeTable).toBe(table);
      expect(applied.rollback).toBeUndefined();
    }
  });
  it("previews and verifies a wildcard DNS learner without broadening DNS settings", async () => {
    const p = await createRouting(
      { ...input, target: undefined, domain: "*.example.com", dnsLearningConfirmed: true },
      ctx,
    );
    const plan = await previewRouting(p.id, "main", false, ctx);
    expect(plan.plan?.warnings?.join(" ")).toContain("adlists");
    const applied = await applyRouting(p.id, plan.plan!.id, true, ctx);
    expect(applied.state).toBe("active");
    expect(mock.dns).toHaveLength(1);
    expect(mock.commands.some((c) => c.includes("/ip dns set"))).toBe(false);
  });
  it("serves scoped read-only traffic with no SSH for drafts and validates API IDs", async () => {
    const p = await createRouting({ ...input, domain: "example.com" }, ctx);
    mock.readOnly = true;
    expect((await routingTraffic(p.id, ctx)).state).toBe("inactive");
    await expect(routingTraffic(p.id, { ...ctx, device: "other" })).rejects.toThrow(/not found/);
    const url = new URL(`http://localhost/api/service-routing/traffic?device=lab&id=${p.id}`);
    expect((await operationsRoutes(new Request(url), url))?.status).toBe(200);
    url.searchParams.set("id", "bad");
    expect((await operationsRoutes(new Request(url), url))?.status).toBe(400);
    expect(mock.commands).toHaveLength(0);
  });
  it("exposes read-only address pages with explicit device and validated pagination", async () => {
    mock.readOnly = true;
    for (const [query, status] of [
      ["device=lab&family=ipv4&offset=0", 200],
      ["device=other&family=ipv6&offset=200", 200],
      ["device=unknown&family=ipv4", 400],
      ["family=ipv4", 400],
      ["device=lab&family=wrong", 400],
      ["device=lab&family=ipv4&offset=-1", 400],
      ["device=lab&family=ipv4&offset=NaN", 400],
    ] as const) {
      const url = new URL(`http://localhost/api/service-routing/addresses?${query}`);
      const response = await operationsRoutes(new Request(url), url);
      expect(response?.status).toBe(status);
      if (status === 200)
        expect(await response!.json()).toMatchObject({
          device: url.searchParams.get("device"),
          family: url.searchParams.get("family"),
          rows: [],
          total: 0,
        });
    }
    expect(mock.commands).toHaveLength(0);
  });
  it("creates only local drafts and keeps ownership isolated", async () => {
    const p = await createRouting(input, ctx);
    expect(mock.commands).toHaveLength(0);
    expect(p.state).toBe("draft");
    expect((await listRouting({ ...ctx, device: "other" })).policies).toHaveLength(0);
    await expect(previewRouting(p.id, "main", false, { ...ctx, device: "other" })).rejects.toThrow(
      /not found/,
    );
  });
  it("requires confirmation and exact unexpired preview, then verifies with Safe Mode", async () => {
    const p = await createRouting(input, ctx);
    const preview = await previewRouting(p.id, "main", false, ctx);
    await expect(applyRouting(p.id, preview.plan!.id, false, ctx)).rejects.toThrow(/confirmation/);
    await expect(applyRouting(p.id, "other", true, ctx)).rejects.toThrow(/Preview/);
    const applied = await applyRouting(p.id, preview.plan!.id, true, ctx);
    expect(applied.state).toBe("active");
    expect(applied.snapshot).toBe("backup-before");
    expect(mock.commit).toHaveBeenCalledOnce();
    expect(applied.plan).toBeUndefined();
  });
  it("binds preview to state and does not silently bypass foreign marks", async () => {
    const p = await createRouting(input, ctx);
    const preview = await previewRouting(p.id, "main", false, ctx);
    mock.rules.push({ action: "mark-routing", comment: "not-owned" });
    await expect(applyRouting(p.id, preview.plan!.id, true, ctx)).rejects.toThrow(/changed/);
    expect(mock.enable).not.toHaveBeenCalled();
  });
  it("records uncertainty on interrupted writes without replay", async () => {
    const p = await createRouting(input, ctx);
    const preview = await previewRouting(p.id, "main", false, ctx);
    mock.fail = true;
    await expect(applyRouting(p.id, preview.plan!.id, true, ctx)).rejects.toThrow(/Lost/);
    expect(mock.rollback).toHaveBeenCalledOnce();
    expect((await listRouting(ctx)).policies[0].state).toBe("uncertain");
    await expect(previewRouting(p.id, "main", false, ctx)).rejects.toThrow(/Reconcile/);
  });
  it("does not issue rollback after an ambiguous commit", async () => {
    const p = await createRouting(input, ctx);
    const preview = await previewRouting(p.id, "main", false, ctx);
    mock.commit.mockResolvedValue({ ok: false });
    await expect(applyRouting(p.id, preview.plan!.id, true, ctx)).rejects.toThrow(/uncertain/);
    expect(mock.rollback).not.toHaveBeenCalled();
  });
  it("keeps non-VRF exits unknown and rejects unproven automation", async () => {
    const p = await createRouting(input, ctx);
    const probed = await probeRouting(p.id, ctx);
    expect(probed.samples.map((s) => s.state)).toEqual(["pass", "unknown"]);
    mock.records.set(p.id, { ...probed, state: "active", activeTable: "main" });
    await expect(armRouting(p.id, 30, true, ctx)).rejects.toThrow(/fresh passing/);
  });
  it("denies writes in read-only mode and unapproved targets", async () => {
    await expect(createRouting({ ...input, target: "unknown" }, ctx)).rejects.toThrow(/approved/);
    mock.readOnly = true;
    await expect(createRouting(input, ctx)).rejects.toThrow(/read-only/);
  });
  it("blocks a forged browser origin and requires an explicit router", async () => {
    const url = new URL("http://localhost/api/service-routing?device=lab");
    const response = await operationsRoutes(
      new Request(url, {
        method: "POST",
        headers: { origin: "https://attacker.invalid" },
        body: JSON.stringify(input),
      }),
      url,
    );
    expect(response?.status).toBe(403);
    expect(mock.records.size).toBe(0);
    const missing = new URL("http://localhost/api/service-routing");
    expect((await operationsRoutes(new Request(missing), missing))?.status).toBe(400);
  });
  it("rejects tampered scope before switching an existing route", async () => {
    const p = await createRouting(input, ctx);
    const preview = await previewRouting(p.id, "main", false, ctx);
    await applyRouting(p.id, preview.plan!.id, true, ctx);
    mock.rules.find((r) => r.comment === ownerTag(p.id) && r.action === "jump")![
      "src-address-list"
    ] = "all";
    await expect(previewRouting(p.id, "warp", false, ctx)).rejects.toThrow(/scope/);
  });
});

it.each(["", "mangle", "addresses", "dns"])(
  "read-back catches residual owned records on wildcard removal (%s)",
  async (retain) => {
    const p = await createRouting(
      { ...input, target: undefined, domain: "*.example.com", dnsLearningConfirmed: true },
      ctx,
    );
    const first = await previewRouting(p.id, "main", false, ctx);
    await applyRouting(p.id, first.plan!.id, true, ctx);
    mock.retain = retain;
    mock.addresses.push({ comment: "external", list: "other" });
    mock.dns.push({ comment: "external", name: "other.example.test" });
    const plan = await previewRouting(p.id, "main", true, ctx);
    const result = applyRouting(p.id, plan.plan!.id, true, ctx);
    if (retain) {
      await expect(result).rejects.toThrow(/read-back|removal/);
      expect(mock.rollback).toHaveBeenCalled();
    } else {
      expect(await result).toMatchObject({ state: "removed", activeTable: undefined });
      expect(mock.addresses).toEqual([{ comment: "external", list: "other" }]);
      expect(mock.dns).toEqual([{ comment: "external", name: "other.example.test" }]);
    }
  },
);
it("arming requires consent, a matching live policy, fresh probes and exclusive ownership", async () => {
  const p = await createRouting(input, ctx);
  await expect(armRouting(p.id, 10, false, ctx)).rejects.toThrow("Confirm");
  await expect(armRouting(p.id, 61, true, ctx)).rejects.toThrow("minutes");
  await expect(armRouting(p.id, 5, true, ctx)).rejects.toThrow("Apply");
  const plan = await previewRouting(p.id, "main", false, ctx);
  const active = await applyRouting(p.id, plan.plan!.id, true, ctx);
  active.samples = input.tables.map((table) => ({
    table,
    at: Date.now(),
    state: "pass" as const,
    detail: "ok",
  }));
  mock.records.set(p.id, active);
  expect((await armRouting(p.id, 5, true, ctx, true)).optimizeLatency).toBe(true);
  const other = await createRouting({ ...input, name: "Other" }, ctx);
  await expect(armRouting(other.id, 5, true, ctx)).rejects.toThrow("Only one");
  try {
    startRoutingMonitor();
    startRoutingMonitor();
    await Promise.all([routingTick(), routingTick()]);
    expect(mock.locks.size).toBe(0);
  } finally {
    stopRoutingMonitor();
  }
  expect((await armRouting(p.id, 0, true, ctx)).armedUntil).toBeUndefined();
});
it("rejects malformed probe addresses, ports and source selection before constructing a command", () => {
  for (const [ip, port, source] of [
    ["bad", 443, "10.0.0.1"],
    ["10.0.0.1", 443, "bad"],
    ["10.0.0.1", 0, "10.0.0.2"],
    ["10.0.0.1", 65536, "10.0.0.2"],
  ] as const)
    expect(() => fetchCommand(ip, "main", "example.com", "/", port, source)).toThrow();
});
it("failed Safe Mode acquisition leaves existing configuration untouched", async () => {
  const p = await createRouting({ ...input, precedence: "before-existing" }, ctx);
  const plan = await previewRouting(p.id, "main", false, ctx);
  expect(plan.plan?.warnings?.join(" ")).toContain("precedence");
  mock.enable.mockResolvedValueOnce("busy");
  await expect(applyRouting(p.id, plan.plan!.id, true, ctx)).rejects.toThrow("acquire");
  expect(mock.rules).toEqual([]);
  expect(mock.rollback).not.toHaveBeenCalled();
  const saved = (await listRouting(ctx)).policies[0];
  expect(saved.state).toBe("draft");
  expect(saved.plan).toBeUndefined();
  await expect(applyRouting(p.id, plan.plan!.id, true, ctx)).rejects.toThrow("Preview expired");
  await expect(previewRouting(p.id, "main", false, ctx)).resolves.toHaveProperty("plan.id");
});

async function eventFixture() {
  mock.backupVrf = true;
  const p = await createRouting(input, ctx);
  const preview = await previewRouting(p.id, "main", false, ctx);
  const active = await applyRouting(p.id, preview.plan!.id, true, ctx);
  active.lastSwitchAt = Date.now() - 4000000;
  mock.records.set(p.id, active);
  await probeRouting(p.id, ctx);
  const workflow = { name: "primary degraded", revision: 5, table: "warp" };
  const f = {
    enabled: true,
    name: workflow.name,
    action: "switch route" as const,
    consecutive: 1,
    cooldown: 60,
    guards: [],
    trigger: { metric: "cpu" as const, limit: 80, name: "" },
    route: { table: "warp", policyId: p.id },
  };
  mock.records.set("lab", { device: "lab", enabled: true, revision: 5, flows: [f] });
  await armRouting(p.id, 5, true, ctx, false, workflow);
  return { id: p.id, f, workflow };
}
it("binds an automatic switch to one approved revision and guards rollback against stale confirmation", async () => {
  const { id, f } = await eventFixture();
  expect(await switchFromWorkflow(f, 4, ctx)).toMatch(/Inactive/);
  expect(await switchFromWorkflow(f, 5, ctx)).toMatch(/Switched/);
  const switched = mock.records.get(id) as RoutingPolicy;
  expect(switched.activeTable).toBe("warp");
  expect(switched.armedUntil).toBeUndefined();
  mock.locks.add("lab");
  try {
    expect(await switchFromWorkflow(f, 5, ctx)).toMatch(/Inactive/);
    expect(mock.locks.has("lab")).toBe(true);
  } finally {
    mock.locks.delete("lab");
  }
  const checkpoint = switched.rollback!.id;
  await expect(rollbackRouting(id, checkpoint, false, ctx)).rejects.toThrow("Confirm");
  await expect(rollbackRouting(id, crypto.randomUUID(), true, ctx)).rejects.toThrow("stale");
  mock.rules.push({ comment: "external" });
  await expect(rollbackRouting(id, checkpoint, true, ctx)).rejects.toThrow("changed");
  mock.rules.pop();
  const reverted = await rollbackRouting(id, checkpoint, true, ctx);
  expect(reverted.activeTable).toBe("main");
  expect(reverted.rollback).toBeUndefined();
  await expect(rollbackRouting(id, checkpoint, true, ctx)).rejects.toThrow("stale");
});
it("requests Safe Mode rollback on failed post-check and verifies the old exit before marking it active", async () => {
  const { id, f } = await eventFixture();
  const rules = structuredClone(mock.rules);
  mock.rollback.mockImplementationOnce(async () => {
    setTimeout(() => {
      mock.rules = rules;
    }, 25);
    return { ok: true };
  });
  mock.probeCode
    .mockReturnValueOnce(200)
    .mockReturnValueOnce(200)
    .mockReturnValueOnce(200)
    .mockReturnValueOnce(500);
  await expect(switchFromWorkflow(f, 5, ctx)).rejects.toThrow("Destination probe");
  expect(mock.rollback).toHaveBeenCalledOnce();
  expect(mock.records.get(id)).toMatchObject({
    state: "active",
    activeTable: "main",
    armedUntil: undefined,
  });
  expect(mock.commit).toHaveBeenCalledOnce();
});
it("blocks unhealthy destinations and refuses invalid workflow consent", async () => {
  const { id, f, workflow } = await eventFixture();
  await expect(armRouting(id, 5, true, ctx, false, { ...workflow, revision: 3 })).rejects.toThrow(
    "revision",
  );
  mock.probeCode.mockReturnValue(500);
  expect(await switchFromWorkflow(f, 5, ctx)).toMatch(/not verified/);
  await expect(armRouting(id, 5, true, ctx, false, workflow)).rejects.toThrow("fresh passing");
  expect(mock.enable).toHaveBeenCalledOnce();
});
