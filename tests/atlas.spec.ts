import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { getConfig, setConfig } from "../src/core/runtime";
import { MikrotikConfigSchema } from "../src/config";
import { defineTool, READ, WRITE } from "../src/core/registry";
import { fleetInput, readFleet, processRows, filterJq, project } from "../src/atlas/fleet";
import { rotateApiPasswords, credentialStatus } from "../src/atlas/credentials";
import { rotatedAccount } from "../src/core/managed-credentials";
import {
  checkApproval,
  consumeElicited,
  decideApproval,
  listApprovals,
  resetApprovals,
} from "../src/core/approvals";
import { approvalRoutes } from "../src/observability/approval-routes";
import { createHmac } from "node:crypto";

const execute = vi.hoisted(() =>
  vi.fn(async (command: string, ctx: { transport?: string }): Promise<string> => {
    if (command === "/system resource print") {
      ctx.transport = "rest";
      return "uptime: 2h";
    }
    return "";
  }),
);
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: execute }));
const original = getConfig();
afterEach(() => {
  setConfig(original);
  resetApprovals();
  execute.mockClear();
});
const input = { tool: "list_sample", targets: "all" };
const sample = defineTool({
  name: input.tool,
  title: "Read",
  description: "Read",
  annotations: READ,
  inputSchema: { limit: z.number().max(20).default(5) },
  handler: () => "",
});
const tools = {
  shape: () => sample.inputSchema,
  run: vi.fn(async (_name: string, args: Record<string, unknown>) => {
    if (args.device === "west") throw new Error("offline");
    return {
      content: [{ type: "text" as const, text: "ok" }],
      structuredContent: { rows: [{ value: args.limit }] },
    };
  }),
  schema: () => undefined,
  direct: () => false,
};
test("fleet validates before dispatch, deduplicates aliases and preserves partial results", async () => {
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { east: { description: "HQ", tags: ["edge"] }, west: {}, dead: { disabled: true } },
    }),
  );
  const read = (args = {}) => readFleet(fleetInput.parse({ ...input, ...args }), tools, [sample]);
  await expect(read({ arguments: { device: "west" } })).rejects.toThrow("targets");
  await expect(read({ arguments: { unknown: 1 } })).rejects.toThrow();
  await expect(read({ arguments: { limit: 21 } })).rejects.toThrow();
  await expect(read({ targets: ["dead"] })).rejects.toThrow();
  await expect(
    readFleet(fleetInput.parse(input), tools, [{ ...sample, annotations: WRITE }]),
  ).rejects.toThrow("READ");
  expect(tools.run).not.toHaveBeenCalled();
  expect((await read()).results).toEqual([
    { device: "east", ok: true, value: [{ value: 5 }] },
    { device: "west", ok: false, error: "Error: offline" },
  ]);
  expect((await read({ targets: ["HQ", "east"] })).results).toHaveLength(1);
  expect((await read({ targets: { tags: ["edge"] } })).results).toHaveLength(1);
});
test("projection applies typed filters before grouping, numeric top N and selection", async () => {
  const data = [
    { site: "a", bytes: "3" },
    { site: "a", bytes: "11" },
    { site: "b", bytes: "9" },
  ];
  const query = (args: object) =>
    processRows(data, fleetInput.parse({ ...input, query: args }).query!);
  expect(
    query({ groupBy: "site", aggregate: "sum", field: "bytes", orderBy: "sum", limit: 1 }),
  ).toEqual({ matched: 2, rows: [{ group: "a", sum: 14 }] });
  expect(
    query({ where: [{ field: "bytes", op: "gt", value: "5" }], aggregate: "avg", field: "bytes" })
      .rows,
  ).toEqual([{ avg: 10 }]);
  expect(query({ aggregate: "count" }).rows).toEqual([{ count: 3 }]);
  expect(query({ select: ["bytes"], orderBy: "bytes", direction: "asc" }).rows).toEqual([
    { bytes: "3" },
    { bytes: "9" },
    { bytes: "11" },
  ]);
  expect(() => query({ aggregate: "sum", field: "site" })).toThrow("numeric");
  expect(
    await project(
      { content: [{ type: "text", text: JSON.stringify(data) }] },
      fleetInput.parse({ ...input, query: { aggregate: "count" } }),
    ),
  ).toEqual({ matched: 1, rows: [{ count: 3 }] });
  for (const expr of [
    "env",
    "..",
    "map(.a) | $ENV",
    "map(select(.x == 1)) | recurse",
    'include "x"; .',
  ])
    await expect(filterJq(data, expr)).rejects.toThrow("Unsupported");
});
test("rotation preflights every router and never exposes generated credentials in config or status", async () => {
  const hostKeySha256 = `SHA256:${"a".repeat(43)}`;
  const device = {
    api: true,
    host: "router.test",
    hostKeySha256,
    username: "bootstrap",
    sshAgent: true,
  };
  const cfg = MikrotikConfigSchema.parse({ devices: { lab: device } });
  setConfig(cfg);
  const plan = { username: "restonly", host: device.host, hostKeySha256 };
  const raw = JSON.stringify({ lab: plan });
  for (const blocked of [
    { readOnly: true },
    { approvals: { enabled: true } },
    { devices: { lab: { ...device, apiInsecureTls: true } } },
  ])
    await expect(
      rotateApiPasswords(MikrotikConfigSchema.parse({ ...cfg, ...blocked }), raw),
    ).rejects.toThrow("Unsafe");
  await expect(
    rotateApiPasswords(cfg, JSON.stringify({ lab: plan, other: plan })),
  ).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
  await rotateApiPasswords(cfg, raw);
  const saved = rotatedAccount(cfg.devices.lab!)!;
  expect(saved.username).toBe("restonly");
  expect(saved.password).toHaveLength(43);
  expect(JSON.stringify([cfg, credentialStatus(cfg)])).not.toContain(saved.password);
  expect(rotatedAccount({ ...cfg.devices.lab!, host: "other" })).toBeUndefined();
  expect(execute).toHaveBeenCalledWith(
    expect.stringContaining("/user set numbers=restonly password="),
    expect.objectContaining({ sshOnly: true, device: "lab" }),
  );
  execute.mockResolvedValueOnce("failure: no such item");
  await expect(rotateApiPasswords(cfg, raw)).rejects.toThrow("not confirmed");
});

test("independent approval requires a verified different admin and only the original caller can spend it", async () => {
  const secret = "synthetic-key-for-this-test-only-123";
  const policy = { enabled: true, fourEyes: true };
  setConfig(
    MikrotikConfigSchema.parse({
      approvals: policy,
      mcp: { auth: { enabled: true, hs256Secret: secret } },
    }),
  );
  const call = {
    title: "Remove",
    tool: "remove_x",
    device: "lab",
    args: { id: 1 },
    shownArgs: { id: 1 },
    risk: "DESTRUCTIVE" as const,
  };
  expect(checkApproval(policy, call).allowed).toBe(false);
  expect(listApprovals()).toHaveLength(0);
  const request = (requester: string) => checkApproval(policy, { ...call, requester });
  request("one");
  const id = listApprovals()[0]!.id;
  expect(consumeElicited(id)).toBe(false);
  expect(decideApproval(id, true, "", 1, Date.now(), "one")).toBeNull();
  const url = new URL("http://localhost/api/approvals/decide");
  const invalid = new Request(url, { method: "POST", body: "null" });
  expect((await approvalRoutes(invalid, url))?.status).toBe(400);
  const send = async (sub: string, role: string, exp = Math.floor(Date.now() / 1000) + 60) => {
    const encode = (payload: object) => Buffer.from(JSON.stringify(payload)).toString("base64url");
    const body = [encode({ alg: "HS256", typ: "JWT" }), encode({ sub, roles: [role], exp })].join(
      ".",
    );
    const jwt = [body, createHmac("sha256", secret).update(body).digest("base64url")].join(".");
    return (
      await approvalRoutes(
        new Request(url, {
          method: "POST",
          headers: { "x-approval-authorization": `Bearer ${jwt}` },
          body: JSON.stringify({ id, approve: true, reviewer: "fake" }),
        }),
        url,
      )
    )?.status;
  };
  expect(await send("two", "admin", 1)).toBe(403);
  expect(await send("one", "admin")).toBe(403);
  expect(await send("two", "viewer")).toBe(403);
  expect(await send("two", "admin")).toBe(200);
  expect(request("two").allowed).toBe(false);
  expect(request("one").allowed).toBe(true);
  expect(request("one").allowed).toBe(false);
  expect(listApprovals().find((r) => r.id === id)).toMatchObject({
    reviewer: "two",
    requester: "one",
    status: "used",
  });
});

test("the actual registry enforces device scope even when reads run in parallel", async () => {
  const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js");
  const { toolAccess } = await import("../src/core/registry");
  const server = new McpServer({ name: "atlas-test", version: "1" });
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { allowed: {}, blocked: {} },
      defaultDevice: "allowed",
      access: { enabled: true, denyDevices: ["blocked"] },
    }),
  );
  const touched: string[] = [];
  const tool = defineTool({
    name: "get_fixture_data",
    title: "Read fixture",
    description: "Read fixture",
    annotations: READ,
    inputSchema: {},
    handler: (_, ctx) => {
      touched.push(ctx.device!);
      return JSON.stringify([{ n: "2" }, { n: "12" }]);
    },
  });
  tool.register(server, { deviceNames: ["allowed", "blocked"], appViews: false });
  try {
    const result = await readFleet(
      fleetInput.parse({ ...input, tool: tool.name, query: { aggregate: "sum", field: "n" } }),
      toolAccess(server, "full"),
      [tool],
    );
    expect(touched).toEqual(["allowed"]);
    expect(result.results).toMatchObject([
      { ok: true, value: { rows: [{ sum: 14 }] } },
      { ok: false, error: expect.stringContaining("Access denied") },
    ]);
  } finally {
    await server.close();
  }
});

test("fleet concurrency stays bounded even if one of the first four reads fails", async () => {
  const devices = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`node-${i}`, {}]));
  setConfig(MikrotikConfigSchema.parse({ devices }));
  let live = 0,
    peak = 0;
  const run = async (_name: string, args: Record<string, unknown>) => {
    live++;
    peak = Math.max(peak, live);
    await Promise.resolve();
    live--;
    if (args.device === "node-1") throw new Error("offline");
    return { content: [{ type: "text" as const, text: "ok" }] };
  };
  const result = await readFleet(fleetInput.parse(input), { ...tools, run }, [sample]);
  expect(peak).toBe(4);
  expect(result.results.map((r) => r.device)).toEqual(Object.keys(devices));
  expect(result.results.filter((r) => !r.ok)).toHaveLength(1);
});
test("fleet stops before the next wave on a failed canary", async () => {
  const devices = { west: {}, east: {}, north: {} };
  setConfig(MikrotikConfigSchema.parse({ devices }));
  let called = 0;
  const result = await readFleet(
    fleetInput.parse({ ...input, batchSize: 1, stopOnFailure: true }),
    {
      ...tools,
      run: async () => {
        called++;
        throw new Error("offline");
      },
    },
    [sample],
  );
  expect(called).toBe(1);
  expect(result.results.slice(1)).toMatchObject([{ skipped: true }, { skipped: true }]);
});
