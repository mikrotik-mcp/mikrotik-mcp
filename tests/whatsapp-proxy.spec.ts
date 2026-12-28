import { isManagedWhatsAppImage } from "../src/whatsapp/images";
import { Readable } from "node:stream";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { DeviceConfigSchema, MikrotikConfigSchema } from "../src/config";
import { setConfig } from "../src/core/runtime";
import { readWhatsAppUsage } from "../src/whatsapp/usage";
import { whatsAppRoutes } from "../src/observability/whatsapp-routes";
import { whatsAppTools } from "../src/tools/whatsapp";

const { run, sftp, access, audit } = vi.hoisted(() => ({
  run: vi.fn(),
  sftp: vi.fn(),
  access: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: run, withDeviceSftp: sftp }));
vi.mock("../src/core/scoped-access", () => ({ assertDeviceAccess: access }));
vi.mock("../src/observability/recorder", () => ({ recordToolCall: audit }));
const config = {
  containerName: "wa-relay",
  publicHost: "relay.example",
  usageDirectory: "/disk/wa-usage",
};
const channel = {
  uploadBytes: 11,
  downloadBytes: 101,
  connections: 8,
  activeConnections: 1,
  backendUp: true,
};
const snapshot = () => ({
  version: 1,
  sampledAt: Date.now(),
  epoch: "a".repeat(32),
  chat: channel,
  media: { ...channel, backendUp: null },
});
function configure(settings: typeof config | undefined = config) {
  setConfig(
    MikrotikConfigSchema.parse({
      dashboard: { dbPath: ":memory:" },
      defaultDevice: "r",
      devices: { r: { whatsapp: settings } },
    }),
  );
}
function router(command: string) {
  if (command.startsWith(":local ids [/container find")) return "1\n*1";
  if (command.includes("/container print detail"))
    return "Flags: R - RUNNING\n0 R name=wa-relay interface=veth-wa comment=unrelated-information env-current=SECRET_TAG";
  if (command.includes("proplist=name,mountlists"))
    return JSON.stringify([{ name: config.containerName, mountlists: "wa" }]);
  if (command.includes("proplist=list,src,dst,mode"))
    return JSON.stringify([
      { list: "wa", src: "disk/wa-usage", dst: "/run/whatsapp-usage", mode: "rw" },
    ]);
  throw new Error("Unexpected command");
}
function files(data: unknown) {
  return {
    readdir: (p: string, cb: Function) => {
      const filename = (
        { "/": "disk", "/disk": "wa-usage", "/disk/wa-usage": "usage-v1.json" } as Record<
          string,
          string
        >
      )[p];
      cb(null, [
        {
          filename,
          attrs: {
            size: 640,
            isDirectory: () => filename !== "usage-v1.json",
            isFile: () => filename === "usage-v1.json",
          },
        },
      ]);
    },
    createReadStream: () => Readable.from([Buffer.from(JSON.stringify(data))]),
  };
}
async function request(
  path = "service",
  init?: RequestInit,
  store?: Parameters<typeof whatsAppRoutes>[2],
) {
  const url = new URL(
    `http://dashboard.local/api/whatsapp/${path}${path.includes("?") ? "&" : "?"}device=r`,
  );
  return (await whatsAppRoutes(new Request(url, init), url, store))!;
}
beforeEach(() => {
  vi.resetAllMocks();
  configure();
  run.mockImplementation(router);
  sftp.mockImplementation((_device, _mode, cb) => cb(files(snapshot())));
});

const probeLocation = () =>
  whatsAppTools
    .find((tool) => tool.name === "check_whatsapp_location_provider")!
    .handler({}, { device: "r" } as never);

function probeReply(reply: string) {
  run.mockImplementation((command: string) =>
    command.startsWith("/container/shell ") ? reply : router(command),
  );
}

test("checks IPU from the exact configured container with one fixed, bounded no-shell GET", async () => {
  probeReply(
    '{"ip":"8.8.8.8","country":"United States","city":"Mountain View","network":"PRIVATE_DATA"}__WA_IPU__200,0,0,0.004075,0.016153,0.093923,0.110715',
  );
  const result = await probeLocation();
  expect(result).toMatchObject({
    structuredContent: {
      status: "ok",
      matchedIp: "8.8.8.8",
      city: "Mountain View",
      country: "United States",
      httpStatus: 200,
      curlExitCode: 0,
      elapsedMs: { dnsLookup: 4.075, tcpConnect: 16.153, tlsHandshake: 93.923, total: 110.715 },
    },
  });
  expect(JSON.stringify(result)).not.toContain("PRIVATE_DATA");
  expect(run.mock.calls.map(([command]) => command)).toEqual([
    ":local ids [/container find where name=wa-relay]; :put [:len $ids]; :if ([:len $ids]=1) do={:put [:pick $ids 0]}",
    '/container/shell *1 no-sh cmd="/usr/bin/curl --disable -4 --silent --noproxy * --proto =https --max-time 8 --max-filesize 16384 --header Accept:application/json --header Accept-Language:en --write-out __WA_IPU__%{http_code},%{exitcode},%{ssl_verify_result},%{time_namelookup},%{time_connect},%{time_appconnect},%{time_total} https://ipu.revue.ir/8.8.8.8/json"',
  ]);
  expect(sftp).not.toHaveBeenCalled();
});

test.each([
  ["__WA_IPU__000,28,0", "transport-error"],
  ["__WA_IPU__000,60,20", "transport-error"],
  ["{PRIVATE_DATA}__WA_IPU__503,0,0", "http-error"],
  ["{PRIVATE_DATA}__WA_IPU__200,0,0", "invalid-response"],
  ['{"ip":"1.1.1.1","city":"PRIVATE_DATA"}__WA_IPU__200,0,0', "invalid-response"],
  [
    '{"ip":"8.8.8.8","city":"PRIVATE_DATA=token","country":"Unavailable"}__WA_IPU__200,0,0',
    "no-location",
  ],
])("reports sanitized transport, HTTP and provider failures (%s)", async (reply, status) => {
  probeReply(`${reply},0,0,0,0`);
  const result = await probeLocation();
  expect(result).toMatchObject({
    structuredContent: {
      status,
      elapsedMs: { dnsLookup: null, tcpConnect: null, tlsHandshake: null, total: 0 },
    },
  });
  expect(JSON.stringify(result)).not.toContain("PRIVATE_DATA");
});

test("keeps measured DNS and total time for a connection timeout before TCP and TLS", async () => {
  probeReply("__WA_IPU__000,28,0,0.004075,0.000000,0.000000,8.001826");
  expect(await probeLocation()).toMatchObject({
    structuredContent: {
      status: "transport-error",
      httpStatus: null,
      curlExitCode: 28,
      elapsedMs: { dnsLookup: 4.075, tcpConnect: null, tlsHandshake: null, total: 8001.826 },
    },
  });
});

test.each([
  "",
  "0,0,0",
  "0,0,0,0,0",
  "NaN,0,0,0",
  "0,-1,0,0",
  "0,0,1e2,0",
  "0,0,0,100",
  "0,0,0,1.1234567",
])("rejects malformed, unbounded and incomplete provider timing data (%s)", async (timing) => {
  probeReply(`PRIVATE_DATA__WA_IPU__200,0,0,${timing}`);
  await expect(probeLocation()).rejects.toThrow("no valid bounded curl result");
});

test("does not echo unsupported commands, oversized output or ambiguous container records", async () => {
  probeReply("bad command name shell: PRIVATE_DATA");
  await expect(probeLocation()).rejects.toThrow("Container command unavailable");
  probeReply("unexpected PRIVATE_DATA");
  await expect(probeLocation()).rejects.toThrow("no valid bounded curl result");
  probeReply(`${"x".repeat(17_000)}__WA_IPU__200,0,0,0,0,0,0`);
  await expect(probeLocation()).rejects.toThrow("no valid bounded curl result");
  run.mockClear().mockResolvedValue("2\nPRIVATE_DATA");
  await expect(probeLocation()).rejects.toThrow("Ambiguous or unreadable container selection");
  expect(run).toHaveBeenCalledTimes(1);
});

test("requires configured WhatsApp and container read access before probing", async () => {
  setConfig(
    MikrotikConfigSchema.parse({
      dashboard: { dbPath: ":memory:" },
      defaultDevice: "r",
      devices: { r: {} },
    }),
  );
  await expect(probeLocation()).rejects.toThrow("Configure a WhatsApp proxy container");
  configure();
  access.mockImplementation(() => {
    throw new Error("denied");
  });
  await expect(probeLocation()).rejects.toThrow("denied");
  expect(run).not.toHaveBeenCalled();
});
test("validates the private mount, advertised host and distinct ports", () => {
  expect(DeviceConfigSchema.parse({ whatsapp: config }).whatsapp).toMatchObject({
    chatPort: 443,
    mediaPort: 587,
  });
  for (const extras of [
    { usageDirectory: "/disk/../../escape" },
    { chatPort: 587 },
    { publicHost: "http://other" },
  ])
    expect(DeviceConfigSchema.safeParse({ whatsapp: { ...config, ...extras } }).success).toBe(
      false,
    );
});
test("projects configured client data and scopes the service before touching the router", async () => {
  const body = await (await request()).json();
  expect(body).toMatchObject({
    configured: true,
    endpoint: { host: "relay.example", chatPort: 443, mediaPort: 587 },
    container: { state: "running" },
  });
  expect(JSON.stringify(body)).not.toMatch(/SECRET_TAG|unrelated-information|disk\/wa/);
  run.mockClear();
  access.mockImplementation((_d, n) => {
    if (n === "get_whatsapp_proxy_service") throw new Error("denied");
  });
  expect((await request()).status).toBe(403);
  expect(run).not.toHaveBeenCalled();
});
test("rejects foreign writes, alternate containers, and unauthorized control", async () => {
  const post = (body: unknown, origin = "http://dashboard.local") => ({
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect((await request("service", post({ action: "stop" }, "https://other.example"))).status).toBe(
    403,
  );
  expect((await request("service", post({ action: "start", name: "other" }))).status).toBe(400);
  access.mockImplementation((_d, n) => {
    if (n === "stop_container") throw new Error("denied");
  });
  expect((await request("service", post({ action: "stop" }))).status).toBe(403);
  expect(run).not.toHaveBeenCalled();
});
test("reads only the configured accounting mount and exposes channel totals through the typed tool", async () => {
  const data = await readWhatsAppUsage("r");
  expect(data.live).toMatchObject({
    chat: { activeConnections: 1, backendUp: true },
    media: { backendUp: null },
  });
  const read = whatsAppTools.find((t) => t.name === "get_whatsapp_proxy_usage")!;
  const result = await read.handler({}, { device: "r" } as never);
  expect(result).toMatchObject({
    structuredContent: {
      channels: [
        { channel: "chat", connections: 8 },
        { channel: "media", connections: 8 },
      ],
    },
  });
  expect(JSON.stringify(result)).not.toMatch(/epoch|disk\/wa|SECRET_TAG/);
  run.mockImplementation((c) => (c.includes("proplist=list,src,dst,mode") ? "[]" : router(c)));
  sftp.mockClear();
  await expect(readWhatsAppUsage("r")).rejects.toThrow("mount");
  expect(sftp).not.toHaveBeenCalled();
});
test("rejects stale, invalid and oversized snapshots and forbids alternative paths", async () => {
  for (const bad of [
    { ...snapshot(), sampledAt: Date.now() - 96000 },
    { ...snapshot(), media: { ...channel, activeConnections: 99 } },
    { ...snapshot(), chat: { ...channel, uploadBytes: 2 ** 53 } },
    { ...snapshot(), extra: "x".repeat(9000) },
  ]) {
    sftp.mockImplementationOnce((_d, _m, cb) => cb(files(bad)));
    await expect(readWhatsAppUsage("r")).rejects.toThrow();
  }
  access.mockImplementation((_d, n) => {
    if (n === "download_file") throw new Error("restricted");
  });
  expect((await request("usage")).status).toBe(403);
});
test("channel endpoint validates period/channel and enforces storage availability", async () => {
  expect((await request("usage?channel=a")).status).toBe(400);
  expect((await request("usage?days=3")).status).toBe(400);
  expect((await request("usage")).status).toBe(503);
  const whatsAppReport = vi.fn(() => ({ status: "waiting" }));
  expect(
    await (await request("usage?days=30&channel=media", {}, { whatsAppReport } as never)).json(),
  ).toEqual({ status: "waiting" });
  expect(whatsAppReport).toHaveBeenCalledWith("r", 30, "media", true);
});

test("grants and revokes just the exact RADIUS username, with the WhatsApp policy defaulting to deny", async () => {
  const { createHash } = await import("node:crypto");
  const user = "علی";
  const policy = "/disk/wa-policy";
  const marker = `allow-${createHash("sha256").update(user, "utf8").digest("hex")}`;
  configure({ ...config, accessDirectory: policy } as typeof config);
  let entries = ["policy-v1"];
  const generations: string[] = [];
  let pending = "";
  let readyFiles = ["whatsapp-portal.ready", "whatsapp-chat.pem"];
  const readyTime = Math.floor(Date.now() / 1000) - 1;
  let missing = false;
  let stopped = false;
  let mode = "radius";
  let tag = "1.1.0";
  const trustedId = "sha256:784a447287a5e6c06d29254cac51b6c154071fbe5a1700a6b8611b8fe8b06bbc";
  let imageId = trustedId;
  let entrypoint = "";
  let privateMode = true;
  const path = (p: string) =>
    ({
      "/": ["disk"],
      "/disk": ["wa-policy", "wa-usage", "wa-root"],
      "/disk/wa-root": ["run"],
      "/disk/wa-root/run": readyFiles,
      [policy]: entries,
      "/disk/wa-usage": ["usage-v1.json"],
    })[p] ?? [];
  const regular = (p: string, f: string) =>
    p === policy || p === "/disk/wa-root/run" || f === "usage-v1.json";
  const filesystem = {
    readdir: (p: string, cb: Function) =>
      cb(
        null,
        path(p).map((f) => ({
          filename: f,
          attrs: {
            size: 640,
            mtime: readyTime,
            isDirectory: () => !regular(p, f),
            isFile: () => regular(p, f),
          },
        })),
      ),
    createReadStream: (p: string) =>
      p.endsWith("/whatsapp-portal.ready")
        ? Readable.from([Buffer.from("ready\n")])
        : Readable.from([
            Buffer.from(
              JSON.stringify({
                ...snapshot(),
                managedAccess: privateMode,
                leaseSeconds: privateMode ? 300 : null,
              }),
            ),
          ]),
    writeFile: (p: string, generation: string, opts: unknown, cb: Function) => {
      expect(generation).toMatch(/^[a-f0-9]{32}$/);
      expect(p).toBe(`${policy}/${marker}.pending-${generation}`);
      expect(opts).toEqual({ flag: "wx", mode: 0o600 });
      pending = p;
      generations.push(generation);
      cb(null);
    },
    rename: (from: string, to: string, cb: Function) => {
      expect(from).toBe(pending);
      expect(to).toBe(`${policy}/${marker}`);
      expect(entries).not.toContain(marker);
      pending = "";
      entries.push(marker);
      cb(null);
    },
    unlink: (p: string, cb: Function) => {
      expect(p).toBe(`${policy}/${marker}`);
      entries = entries.filter((e) => e !== marker);
      cb(null);
    },
  };
  sftp.mockImplementation((_d, _mode, cb) => cb(filesystem));
  run.mockImplementation((c: string) => {
    if (stopped && c.includes("/container print detail"))
      return "Flags: S - STOPPED\n0 S name=wa-relay interface=veth-wa";
    if (c.includes("proplist=name,envlists"))
      return JSON.stringify([
        {
          name: config.containerName,
          envlists: "wa",
          tag,
          "image-id": imageId,
          "root-dir": "disk/wa-root",
          entrypoint,
        },
      ]);
    if (c.includes("WA_ACCESS_MODE")) return JSON.stringify([{ list: "wa", value: mode }]);
    if (c.includes("proplist=list,src,dst,mode"))
      return JSON.stringify([
        { list: "wa", src: "disk/wa-usage", dst: "/run/whatsapp-usage", mode: "rw" },
        { list: "wa", src: "disk/wa-policy", dst: "/run/whatsapp-access", mode: "ro" },
      ]);
    if (c.includes("/user-manager user print"))
      return JSON.stringify(missing ? [] : [{ name: user, disabled: false }]);
    return router(c);
  });
  const post = (enabled: boolean) =>
    request("access", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: user, enabled }),
    });
  expect(await (await request("access")).json()).toEqual({
    configured: true,
    canEdit: true,
    users: [{ username: user, enabled: false, globalDisabled: false }],
  });
  expect(await (await post(true)).json()).toEqual({ ok: true, username: user, enabled: true });
  expect((await post(true)).status).toBe(200);
  expect(generations).toHaveLength(1);
  expect((await post(false)).status).toBe(200);
  expect((await post(true)).status).toBe(200);
  expect(new Set(generations).size).toBe(2);
  expect(entries).toEqual(["policy-v1", marker]);
  expect(await (await request()).json()).toMatchObject({
    accessConfigured: true,
    portalUrl: "https://relay.example:8443/",
    leaseSeconds: 300,
  });
  readyFiles = ["whatsapp-chat.pem"];
  expect((await (await request()).json()).accessConfigured).toBe(false);
  readyFiles = ["whatsapp-portal.ready", "whatsapp-chat.pem"];
  privateMode = false;
  expect(await (await request()).json()).toMatchObject({ accessConfigured: false });
  expect(await (await request()).json()).not.toHaveProperty("portalUrl");
  // A recent file left on the volume cannot attest a downgraded container.
  privateMode = true;
  tag = "1.0.0";
  expect((await (await request()).json()).accessConfigured).toBe(false);
  stopped = true;
  const startRequest = () =>
    request("service", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "start" }),
    });
  // A 1.0.0 image ignores WA_ACCESS_MODE even when its policy mount is present.
  expect((await (await request()).json()).capabilities.start).toBe(false);
  expect((await startRequest()).status).toBe(409);
  expect((await (await startRequest()).json()).error).toMatch(/verified WhatsApp image/);
  tag = "1.1.0";
  imageId = "f".repeat(64);
  expect((await startRequest()).status).toBe(409);
  imageId = trustedId;
  mode = "public";
  expect((await startRequest()).status).toBe(409);
  mode = "radius";
  entrypoint = "/usr/sbin/haproxy";
  expect((await startRequest()).status).toBe(409);
  entrypoint = "";
  expect((await (await request()).json()).capabilities.start).toBe(true);
  expect(run.mock.calls.some(([command]) => command.startsWith("/container start"))).toBe(false);
  missing = true;
  expect((await post(false)).status).toBe(200);
  expect(entries).toEqual(["policy-v1"]);
  expect((await post(true)).status).toBe(404);
  entries = [];
  expect((await request("access")).status).toBe(409);
  expect(run.mock.calls.map(([c]) => c).join(" ")).not.toMatch(
    /\/user-manager user (set|disable|enable|remove|add)/,
  );
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({ tool: "set_whatsapp_user_access", risk: "WRITE_IDEMPOTENT" }),
  );
});

test("trusts each released WhatsApp config digest only under its own version", () => {
  const sources = [
    ["1.1.0", "784a447287a5e6c06d29254cac51b6c154071fbe5a1700a6b8611b8fe8b06bbc"],
    ["1.1.0", "1577c9b88b772a8cb07c64f83c88951d7497beb8c5db4575f7349551bc20798d"],
    ["1.1.1", "b05e3a9e780c3038145cb9180c9e89aa9c95477cf915131d116a232be894e3cc"],
    ["1.1.1", "8cec00f6ab048962400d68ed8946fe5f1d7988bd46b2c1ee2ad36cf8a8044996"],
    ["1.1.4", "86f48e8e50954b340b5fbb49cfeee86741212a48a0cb16ed33d19378a7c141dc"],
    ["1.1.4", "ef51061fcf6225d3bd7dec81b797894fd1fe173ae3d952e7a5d3deda7c7c789d"],
    ["1.2.0", "b2adf5cab7a9266b1c5c129069919204b6e67c99d1be3cc0645c6b8d145356f2"],
    ["1.2.0", "3db781058cc31b8a03e1edf56930721ae2054d9d4efb3835dc5ddc9ce072ccc1"],
  ];
  for (const [version, digest] of sources) {
    expect(isManagedWhatsAppImage(version, digest)).toBe(true);
    expect(
      isManagedWhatsAppImage(
        `docker.io/alimaster/mikrotik-whatsapp-proxy:${version}`,
        `sha256:${digest}`,
      ),
    ).toBe(true);
    expect(isManagedWhatsAppImage(version === "1.1.1" ? "1.1.0" : "1.1.1", digest)).toBe(false);
  }
  expect(
    isManagedWhatsAppImage(
      "1.1.1",
      "sha256:51ac0e3bd42c5a8cf3396a5fbff44e116d5aa241c0347af4d7cb46af6cb4a309",
    ),
  ).toBe(false);
});

test("managed Portal Atlas starts require an official platform config digest", () => {
  const repository = "alimaster/mikrotik-portal-atlas";
  const configDigests = {
    "1.4.1": [
      "257fa56bc9f0a8cf37c42ae5df4373d93e0a1214287d0457508442ff84b30302",
      "32be431be115e835a660726778e826b52f8728f6115dee50d8597f752fc0aa6c",
    ],
    "1.5.0": [
      "bfbec254ebf906dd3a27c56a373e3add56282fd77b2c6cc796c089f2db1ea2e1",
      "55595f88b052f9a05f3250423c03f1b7377c4919f4eee3b34bfdc00d32b6730d",
    ],
    "1.5.1": [
      "2b57d200f1456cdb972a0527d640543200bcaa3ac9737650ffda3105787eed24",
      "c572e1c6b5e05e48a9cc766e8c7e0d620dfea4628b2ecb796c13cb98fad68616",
    ],
    "1.6.0": [
      "6fa36b235cfbb3073dc9c41054e0f65be0588c642262bd786f68323274d9960d",
      "73f4a6bb1f22061589b9fa81fe72eda27345c88a747105d0f4bebbf01ec714b7",
    ],
    "1.6.1": [
      "bd83dbb07727a36939242cdb5481619905be8761c78c333c9faaf7dc40841fd9",
      "11c09ed5c2b7224fab136d18dbf6518d68f6a781cbb9f27f52914a140485dc13",
    ],
    "1.7.0": [
      "dca113caa6301908925687ac7643309101cdc7b58e29948a3630025cbfab106e",
      "fc0040b8bf2f262e1373b89dde63df3618283539e6a5762991dca66755791f2e",
    ],
    "1.7.1": [
      "e1dacaa00f368186d0aa9162d5165cf1d30ad1d62fa65f039d08a64527ebb8a0",
      "44da0895a629c21cdf130b27c40b909cb54a6c09512d93256f85e5ff8ccca2da",
    ],
    "1.7.2": [
      "74819b71c40c3d0899feeb2f776b810325ec04333c6f40feac4dcc2b8709d7b2",
      "8a4b3fa13372af23df98ff0dc79d7b0651764f288aedf749af909dcd9f016166",
    ],
    "1.7.3": [
      "57a547a72624ccc901c2f86ab679dfb9dd89fed0104a61de712478f41c450cb8",
      "e8cc6fa58a9548f034ec16006392d8ef70334d1ad77e0bb164aad302715909ee",
    ],
  };
  for (const [version, digests] of Object.entries(configDigests)) {
    for (const digest of digests) {
      for (const tag of [version, "latest"]) {
        expect(isManagedWhatsAppImage(tag, digest)).toBe(true);
        expect(isManagedWhatsAppImage(`${repository}:${tag}`, digest)).toBe(true);
        expect(isManagedWhatsAppImage(`docker.io/${repository}:${tag}`, `sha256:${digest}`)).toBe(
          true,
        );
      }
      for (const tag of [
        `${repository}:1.4.0`,
        `${repository}:${version === "1.6.1" ? "1.6.0" : "1.6.1"}`,
        `alimaster/mikrotik-whatsapp-proxy:${version}`,
        `someone/mikrotik-portal-atlas:${version}`,
      ]) {
        expect(isManagedWhatsAppImage(tag, digest)).toBe(false);
      }
    }
  }
  const indexDigest = "0d0b0b2f417cd5f52715c39670f3b4d7ca293cf8342091a8706fbd29cd3b5788";
  const platformManifest = "e026e925c0ca01e61cbceea58436ffe41b7e4dcc3bdf0e50f902431395b25733";
  expect(isManagedWhatsAppImage(`${repository}:1.5.0`, platformManifest)).toBe(false);
  const legacyDigest = "b2adf5cab7a9266b1c5c129069919204b6e67c99d1be3cc0645c6b8d145356f2";
  expect(isManagedWhatsAppImage(`${repository}:latest`, indexDigest)).toBe(false);
  expect(isManagedWhatsAppImage(`${repository}:1.2.0`, legacyDigest)).toBe(false);
});

test("preserves health separately from process state", async () => {
  run.mockImplementation((c: string) =>
    router(c).replace("R - RUNNING\n0 R", "U - UNHEALTHY\n0 U"),
  );
  expect((await (await request()).json()).container.state).toBe("running, unhealthy");
});
