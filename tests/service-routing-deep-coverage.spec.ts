import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { assertDeviceAccess } from "../src/core/scoped-access";
import {
  createRouting,
  probeRouterHttps,
  probeRouting,
  routingPolicy,
} from "../src/service-routing/service";

const mock = vi.hoisted(() => ({
  records: new Map<string, any>(),
  commands: [] as string[],
  addresses: ["203.0.113.5"] as string[],
  response: '{"status":"finished","code":200}',
  resolve: vi.fn(async () => mock.addresses),
  execute: vi.fn(async (command: string) => {
    mock.commands.push(command);
    return mock.response;
  }),
  locks: new Set<string>(),
}));
vi.mock("../src/core/runtime", () => ({
  onConfigChanged: vi.fn(),
  resolveDeviceName: (name: string) => name,
  getConfig: () => ({
    devices: { lab: {} },
    serviceProbes: {
      timeoutMs: 2500,
      targets: {
        approved: {
          kind: "https",
          host: "example.com",
          path: "/health",
          port: 443,
          addresses: ["203.0.113.5", "2001:db8::5"],
        },
        tcpOnly: { kind: "tcp", host: "example.com", port: 443, addresses: ["203.0.113.5"] },
      },
    },
  }),
}));
vi.mock("../src/core/scoped-access", () => ({ assertDeviceAccess: vi.fn() }));
vi.mock("../src/operations/store", () => ({
  operationsStore: async () => ({
    get: (_kind: string, id: string, device: string) => {
      const policy = mock.records.get(id);
      return policy?.device === device ? structuredClone(policy) : undefined;
    },
    put: (_kind: string, policy: { id: string }) =>
      mock.records.set(policy.id, structuredClone(policy)),
    list: (_kind: string, device: string) =>
      [...mock.records.values()]
        .filter((policy) => policy.device === device)
        .map((policy) => structuredClone(policy)),
    lock: (device: string) => {
      if (mock.locks.has(device)) throw new Error("locked");
      mock.locks.add(device);
    },
    unlock: (device: string) => mock.locks.delete(device),
  }),
}));
vi.mock("../src/service-routing/read", () => ({
  readRoutingRows: async (path: string) =>
    path === "/ip vrf" ? [{ name: "warp", disabled: "no" }] : [],
  readRoutingAddressPage: async () => ({ rows: [], total: 0 }),
}));
vi.mock("../src/service-contracts/probe", () => ({ nativeProbeIO: { resolve: mock.resolve } }));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: mock.execute }));
vi.mock("../src/service-routing/inventory", () => ({
  routerRoutingInventory: {
    read: async () => ({ sections: { tables: { rows: [] } } }),
    clear: vi.fn(),
  },
}));

const ctx = { device: "lab" } as Parameters<typeof createRouting>[1];
const input = {
  name: "Example",
  target: "approved",
  family: "ipv4",
  sources: ["10.1.0.0/24"],
  tables: ["main", "warp"],
  primary: "main",
};
beforeEach(() => {
  mock.records.clear();
  mock.commands = [];
  mock.addresses = ["203.0.113.5"];
  mock.response = '{"status":"finished","code":200}';
  mock.locks.clear();
  vi.clearAllMocks();
  mock.resolve.mockImplementation(async () => mock.addresses);
  mock.execute.mockImplementation(async (command: string) => {
    mock.commands.push(command);
    return mock.response;
  });
});

describe("standalone router HTTPS probe", () => {
  it("checks the selected router's read scope before DNS or device I/O", async () => {
    vi.mocked(assertDeviceAccess).mockImplementationOnce(() => {
      throw new Error("scope denied");
    });
    await expect(probeRouterHttps("approved", undefined, ctx)).rejects.toThrow("scope denied");
    expect(assertDeviceAccess).toHaveBeenCalledWith(["lab"], "probe_router_https", "READ");
    expect(mock.resolve).not.toHaveBeenCalled();
    expect(mock.execute).not.toHaveBeenCalled();
  });
  it("uses a single bounded TLS-verified HEAD to the pinned address, without a saved policy", async () => {
    const result = await probeRouterHttps("approved", undefined, ctx);
    expect(result).toMatchObject({
      target: "approved",
      address: "203.0.113.5",
      status: "finished",
      code: 200,
    });
    expect(mock.resolve).toHaveBeenCalledWith("example.com", 2500);
    expect(mock.execute).toHaveBeenCalledOnce();
    expect(mock.execute).toHaveBeenCalledWith(
      expect.stringContaining("address=203.0.113.5@main url=https://example.com:443/health"),
      expect.objectContaining({ device: "lab" }),
      { maxMs: 5500 },
    );
    const [command] = mock.commands;
    for (const option of [
      "http-method=head",
      "check-certificate=yes",
      "http-max-redirect-count=0",
      "duration=2500ms",
      "idle-timeout=2500ms",
      "output=none",
    ]) {
      expect(command).toContain(option);
    }
    expect(command).not.toContain("src-address=");
    expect(command).not.toContain("src-path=");
  });

  it.each(["unconfigured", "__proto__", "tcpOnly"])(
    "rejects unapproved HTTPS alias %s before DNS or device I/O",
    async (alias) => {
      await expect(probeRouterHttps(alias, undefined, ctx)).rejects.toThrow("HTTPS alias");
      expect(mock.resolve).not.toHaveBeenCalled();
      expect(mock.execute).not.toHaveBeenCalled();
    },
  );

  it("refuses a mixed approved/unapproved DNS result even with an explicit source address", async () => {
    mock.addresses = ["203.0.113.5", "127.0.0.1"];
    await expect(probeRouterHttps("approved", "192.0.2.1", ctx)).rejects.toThrow("approved");
    expect(mock.execute).not.toHaveBeenCalled();
  });

  it("binds the source address and chooses its family from the approved DNS answers", async () => {
    mock.addresses = ["203.0.113.5", "2001:db8::5"];
    const result = await probeRouterHttps("approved", "2001:db8::1", ctx);
    expect(result.address).toBe("2001:db8::5");
    expect(mock.commands[0]).toContain("address=2001:db8::5@main");
    expect(mock.commands[0]).toContain("src-address=2001:db8::1");
    mock.execute.mockClear();
    mock.addresses = ["203.0.113.5"];
    await expect(probeRouterHttps("approved", "2001:db8::1", ctx)).rejects.toThrow("family");
    expect(mock.execute).not.toHaveBeenCalled();
  });

  it.each([
    "failure: SSL: certificate verification failed",
    '{"status":"failed"}',
    "invalid output",
  ])("does not report a finished HTTPS probe after %s", async (response) => {
    mock.response = response;
    await expect(probeRouterHttps("approved", undefined, ctx)).rejects.toThrow();
    expect(mock.execute).toHaveBeenCalledOnce();
  });
});

describe("service routing probe evidence", () => {
  it("persists verified VRF success while leaving a table-only path unknown", async () => {
    const policy = await createRouting(input, ctx);
    const result = await probeRouting(policy.id, ctx);
    expect(result.samples).toMatchObject([
      { table: "main", state: "unknown", address: "203.0.113.5" },
      { table: "warp", state: "pass", address: "203.0.113.5" },
    ]);
    expect(mock.commands).toHaveLength(1);
    expect(mock.commands[0]).toContain("203.0.113.5@warp");
    expect((await routingPolicy(policy.id, "lab")).samples).toHaveLength(2);
    expect(mock.locks.size).toBe(0);
  });

  it("refuses unapproved DNS answers without sending a router fetch", async () => {
    const policy = await createRouting(input, ctx);
    mock.addresses = ["192.0.2.9"];
    const result = await probeRouting(policy.id, ctx);
    expect(result.samples.every((sample) => sample.state === "unknown")).toBe(true);
    expect(mock.execute).not.toHaveBeenCalled();
    expect(mock.locks.size).toBe(0);
  });

  it("distinguishes fetch failure from unsupported parser output", async () => {
    const policy = await createRouting(input, ctx);
    mock.response = "failure: SSL handshake failed";
    expect((await probeRouting(policy.id, ctx)).samples.at(-1)).toMatchObject({ state: "fail" });
    mock.response =
      "failure: Conflicting remote paths provided in URI and parameter (/tool/fetch; line 1)";
    expect((await probeRouting(policy.id, ctx)).samples.at(-1)).toMatchObject({ state: "unknown" });
    mock.response = "syntax error";
    expect((await probeRouting(policy.id, ctx)).samples.at(-1)).toMatchObject({ state: "unknown" });
    expect(mock.locks.size).toBe(0);
  });
});
