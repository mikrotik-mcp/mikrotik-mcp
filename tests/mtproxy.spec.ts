import { telegramResourceName } from "../src/proxy-portal/telegram-accounting";
import {
  readMtproxyUsage,
  revokeInactiveCredential,
  readMtproxySessionAudit,
  retirePortalTelegram,
  accountMtproxyLinks,
  mtproxyDisconnectSupported,
  disconnectMtproxySessions,
} from "../src/mtproxy/service";
import { getDevice, setConfig } from "../src/core/runtime";
import { createContext } from "../src/core/context";
import { createHash } from "node:crypto";
import { z } from "zod";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { DeviceConfigSchema, MikrotikConfigSchema } from "../src/config";
import { MtproxyReconciler } from "../src/mtproxy/reconciliation";
import { mtproxyRoutes } from "../src/observability/mtproxy-routes";
import { mtproxyTools } from "../src/tools/mtproxy";
import { redact } from "../src/observability/event";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const request = vi.fn();
const token = "test-admin-token";
const secret = "1234567890abcdef1234567890abcdef";
const name = "test@example.com";
const prefix = `um-${createHash("sha256").update("home").digest("hex").slice(0, 12)}-`;
const id = prefix + Buffer.from(name).toString("base64url");
const revision = "b".repeat(64);
const now = new Date("2026-12-04T12:00:00Z");
const expiresAt = "2026-12-04T18:00:00Z";
const target = {
  apiUrl: "https://control.example.test:8443",
  tokenFrom: "env:TELEMT_FIXTURE_API_TOKEN",
};
const link = `tg://proxy?server=example.test&port=443&secret=dd${secret}`;
const user = {
  username: id,
  enabled: true,
  expiration_rfc3339: expiresAt,
  links: { secure: [link], classic: [], tls: [] },
};
const linkWithKey = (key: string) => link.replace(secret, key);
function storedUser(key: string, until = expiresAt) {
  return {
    ...user,
    expiration_rfc3339: until,
    links: { ...user.links, secure: [linkWithKey(key)] },
  };
}
function successfulWrite(status = 200) {
  return (_url: URL, opts: { body: string }) => {
    const body = JSON.parse(opts.body);
    return reply(
      { user: storedUser(body.secret, body.expiration_rfc3339), secret: body.secret },
      status,
    );
  };
}
function submittedKey() {
  const write = [...request.mock.calls].reverse().find(([, opts]) => opts.method === "POST");
  return JSON.parse(String(write?.[1].body)).secret as string;
}
function config(readOnly = false) {
  setConfig(
    MikrotikConfigSchema.parse({
      dashboard: { dbPath: ":memory:" },
      defaultDevice: "home",
      devices: { home: { mtproxy: target }, other: {}, shared: { mtproxy: target } },
      readOnly,
    }),
  );
}
function reply(data: unknown, status = 200) {
  return Response.json({ ok: true, data, revision }, { status });
}
async function route(
  action: string,
  body?: unknown,
  device = "home",
  headers: Record<string, string> = {},
) {
  const url = new URL(`https://dashboard.example.test/api/mtproxy/${action}?device=${device}`);
  const req = new Request(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (await mtproxyRoutes(req, url))!;
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.stubGlobal("fetch", request);
  vi.stubEnv("TELEMT_FIXTURE_API_TOKEN", token);
  request.mockReset();
  command.mockReset();
  config();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setConfig(MikrotikConfigSchema.parse({}));
});

test("retirement requires an explicit registered device before deriving a credential ID", async () => {
  await expect(retirePortalTelegram("", "legacy", name)).rejects.toThrow("unavailable");
  expect(request).not.toHaveBeenCalled();
});

test("session audit decodes only managed identities for this router and checks its private bearer", async () => {
  setConfig(
    MikrotikConfigSchema.parse({
      dashboard: { dbPath: ":memory:" },
      devices: { home: { mtproxy: { ...target, usageMetrics: true } } },
    }),
  );
  const instant = Date.now();
  const actor = "علی";
  const row = {
    id: "1".repeat(32),
    username: prefix + Buffer.from(actor).toString("base64url"),
    sourceIp: "2001:db8::17",
    startedAt: instant - 2000,
    lastSeenAt: instant,
    endedAt: instant,
    state: "closed",
    uploadBytes: 701,
    downloadBytes: 1907,
  };
  const foreign = `um-${createHash("sha256").update("other").digest("hex").slice(0, 12)}-${Buffer.from(actor).toString("base64url")}`;
  request.mockResolvedValueOnce(
    reply({
      version: 1,
      generation: "7".repeat(32),
      sampledAt: instant,
      sessions: [
        row,
        { ...row, id: "2".repeat(32), username: foreign },
        { ...row, id: "3".repeat(32), username: "manual" },
      ],
    }),
  );
  expect((await readMtproxySessionAudit("home"))?.sessions).toEqual([{ ...row, username: actor }]);
  expect(String(request.mock.calls[0][0])).toBe(`${target.apiUrl}/v1/mcp/session-audit`);
  expect(request.mock.calls[0][1]).toMatchObject({
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
  });
  request.mockResolvedValueOnce(new Response("", { status: 404 }));
  expect(await readMtproxySessionAudit("home")).toBeNull();
  request.mockResolvedValueOnce(new Response("", { status: 403 }));
  await expect(readMtproxySessionAudit("home")).rejects.toThrow("HTTP 403");
  request.mockResolvedValueOnce(new Response("x".repeat(8 * 1024 * 1024 + 1)));
  await expect(readMtproxySessionAudit("home")).rejects.toThrow("read limit");
});

test("origin and token reference must be configured by the operator; only loopback allows cleartext", () => {
  for (const apiUrl of [
    "http://10.0.0.1:8080",
    "https://u:p@a",
    "https://a/query?token=x",
    "https://a/v1",
    "file:///tmp/x",
  ])
    expect(DeviceConfigSchema.safeParse({ mtproxy: { ...target, apiUrl } }).success).toBe(false);
  for (const apiUrl of ["http://127.0.0.1:9091", "http://[::1]:9091", "https://telemt.example"])
    expect(DeviceConfigSchema.safeParse({ mtproxy: { ...target, apiUrl } }).success).toBe(true);
  expect(
    DeviceConfigSchema.safeParse({ mtproxy: { ...target, tokenFrom: "plaintext" } }).success,
  ).toBe(false);
  expect(JSON.stringify(redact({ devices: { home: { mtproxy: target } } }))).not.toContain(
    target.tokenFrom,
  );
});
test("list allows only same-device reserved users and never returns secrets or links", async () => {
  const disabled = await (await route("users", undefined, "other")).json();
  expect(disabled).toMatchObject({ configured: false, users: [], canIssue: false });
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(reply([user, { ...user, username: "unmanaged" }]));
  const list = await route("users");
  expect(list.headers.get("cache-control")).toBe("no-store");
  expect(await list.json()).toMatchObject({
    configured: true,
    users: [{ username: name, enabled: true, expiresAt }],
    canIssue: true,
  });
  request.mockResolvedValueOnce(reply([user]));
  expect((await (await route("users", undefined, "shared")).json()).users).toEqual([]);
  expect(command).not.toHaveBeenCalled();
});
test("only explicit enabled accounts receive a bounded credential for the chosen router", async () => {
  for (const result of ["0", "failure: unavailable", "2", ""]) {
    command.mockResolvedValueOnce(result);
    expect((await route("issue", { username: name, expiresAt })).status).toBeGreaterThanOrEqual(
      400,
    );
  }
  expect(request).not.toHaveBeenCalled();
  for (const until of ["2026-12-04T11:00:00Z", "2026-12-06T12:00:00Z"]) {
    expect((await route("issue", { username: name, expiresAt: until })).status).toBe(400);
  }
  command.mockResolvedValueOnce("1");
  request.mockImplementationOnce(successfulWrite(202));
  const result = await route("issue", { username: name, expiresAt });
  expect(result.status).toBe(202);
  expect(await result.json()).toEqual({
    ok: true,
    pending: true,
    links: [linkWithKey(submittedKey())],
  });
  expect(command.mock.lastCall?.[0]).toContain("and disabled=no");
  expect(command.mock.lastCall?.[1]).toMatchObject({ device: "home", risk: "READ" });
  const [url, opts] = request.mock.calls[0];
  expect(String(url)).toBe(`${target.apiUrl}/v1/users`);
  expect(opts).toMatchObject({
    redirect: "error",
    cache: "no-store",
    keepalive: false,
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
  expect(JSON.parse(opts.body)).toEqual({
    username: id,
    expiration_rfc3339: expiresAt,
    secret: expect.stringMatching(/^[a-f0-9]{32}$/),
  });
});
test("rotation uses the validated source revision, returns only matching credentials, and skips expired users", async () => {
  command.mockResolvedValue("1");
  request.mockResolvedValueOnce(reply({ ...user, expiration_rfc3339: "2026-12-04T00:00:00Z" }));
  expect((await route("rotate", { username: name })).status).toBe(409);
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce(reply(user)).mockImplementationOnce(successfulWrite());
  const rotated = await route("rotate", { username: name });
  expect(await rotated.json()).toEqual({
    ok: true,
    pending: false,
    links: [linkWithKey(submittedKey())],
  });
  expect(request.mock.lastCall?.[1].headers["if-match"]).toBe(revision);
  request.mockResolvedValueOnce(
    reply({
      user: { ...user, links: { ...user.links, secure: [`https://evil.test/${secret}`] } },
      secret,
    }),
  );
  const invalid = await route("issue", { username: name, expiresAt });
  expect(invalid.status).toBe(502);
  expect(await invalid.text()).not.toContain(secret);
});
test("revocation works even if User Manager is down; pending deletion is reported", async () => {
  command.mockRejectedValue(new Error("offline"));
  request.mockResolvedValueOnce(reply({ username: id, in_runtime: true }));
  expect(await (await route("revoke", { username: name })).json()).toEqual({
    ok: true,
    pending: true,
  });
  expect(request.mock.calls[0][1].method).toBe("DELETE");
  expect(command).not.toHaveBeenCalled();
});
test("scoped writes reject read-only, browser CSRF, unknown fields and an empty token before HTTP", async () => {
  config(true);
  expect((await route("issue", { username: name, expiresAt })).status).toBe(403);
  config();
  expect(
    (await route("issue", { username: name, expiresAt }, "home", { origin: "https://other" }))
      .status,
  ).toBe(403);
  expect(
    (
      await route("issue", { username: name, expiresAt }, "home", {
        "sec-fetch-site": "cross-site",
      })
    ).status,
  ).toBe(403);
  expect(
    (await route("issue", { username: name, expiresAt, apiUrl: "https://other" })).status,
  ).toBe(400);
  vi.stubEnv("TELEMT_FIXTURE_API_TOKEN", "");
  expect((await route("users")).status).toBe(502);
  expect(request).not.toHaveBeenCalled();
});
test("expiry sends a scoped PATCH after account verification and rejects an unconfirmed response", async () => {
  command.mockResolvedValue("1");
  request.mockResolvedValueOnce(reply(user));
  expect(await (await route("expiry", { username: name, expiresAt })).json()).toEqual({
    ok: true,
    pending: false,
  });
  expect(request.mock.lastCall?.[1]).toMatchObject({
    method: "PATCH",
    body: JSON.stringify({ expiration_rfc3339: expiresAt }),
  });
  request.mockResolvedValueOnce(reply({ ...user, expiration_rfc3339: null }));
  expect((await route("expiry", { username: name, expiresAt })).status).toBe(502);
});
test("MCP returns links only in structured content, keeping activity records secret-free", async () => {
  command.mockResolvedValueOnce("1");
  request.mockImplementationOnce(successfulWrite());
  const result = await mtproxyTools
    .find((t) => t.name === "issue_mtproxy_user")!
    .handler({ username: name, expiresAt }, { device: "home", info: () => {}, error: () => {} });
  expect(result).toMatchObject({ structuredContent: { links: [linkWithKey(submittedKey())] } });
  expect(typeof result === "object" && result.text).not.toContain(submittedKey());
});
test("malformed 200 and upstream errors never forward untrusted output or credentials", async () => {
  request
    .mockResolvedValueOnce(new Response("", { status: 200 }))
    .mockResolvedValueOnce(new Response(secret, { status: 401 }));
  for (let i = 0; i < 2; i++) {
    const result = await route("users");
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain(secret);
  }
});
test.each([
  ["1", "disabled"],
  ["0", "deleted"],
] as const)(
  "reconciliation classifies %s as %s and deletes with a fresh control-plane revision",
  async (disabledCount, accountStatus) => {
    setConfig(
      MikrotikConfigSchema.parse({
        dashboard: { dbPath: ":memory:" },
        defaultDevice: "home",
        devices: { home: { mtproxy: target } },
      }),
    );
    const sync = new MtproxyReconciler();
    request
      .mockResolvedValueOnce(reply([user]))
      .mockResolvedValueOnce(reply(user))
      .mockResolvedValueOnce(reply({ username: id, in_runtime: false }));
    command
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce(disabledCount)
      .mockResolvedValueOnce("0");
    await sync.poll();
    expect(sync.state("home")).toMatchObject({
      status: "ok",
      revoked: 1,
      [accountStatus]: 1,
      recentRevocations: [{ username: name, accountStatus, at: now.toISOString() }],
      intervalSeconds: 60,
      lastCheckedAt: now.toISOString(),
    });
    expect(request.mock.lastCall?.[1]).toMatchObject({
      method: "DELETE",
      headers: { "if-match": revision },
    });
    expect(command).toHaveBeenCalledTimes(3);
    expect(command.mock.calls[1][0]).toContain("and disabled=yes");
    expect(command.mock.invocationCallOrder[1]).toBeGreaterThan(
      request.mock.invocationCallOrder[1],
    );
    expect(command.mock.invocationCallOrder[2]).toBeLessThan(request.mock.invocationCallOrder[2]);
  },
);

test("reconciliation preserves credentials when User Manager fails or re-enables the account", async () => {
  setConfig(
    MikrotikConfigSchema.parse({
      dashboard: { dbPath: ":memory:" },
      defaultDevice: "home",
      devices: { home: { mtproxy: target } },
    }),
  );
  const sync = new MtproxyReconciler();
  request.mockResolvedValueOnce(reply([user])).mockResolvedValueOnce(reply(user));
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("0").mockResolvedValueOnce("1");
  await sync.poll();
  expect(sync.state("home").status).toBe("ok");
  request.mockResolvedValueOnce(reply([user]));
  command.mockRejectedValueOnce(new Error("offline"));
  await sync.poll();
  expect(sync.state("home").status).toBe("error");
  expect(request.mock.calls.some(([, opts]) => opts.method === "DELETE")).toBe(false);
  config(true);
  await sync.poll();
  expect(sync.state("home").status).toBe("restricted");
  expect(request).toHaveBeenCalledTimes(3);
});

test("a scope/config change while rechecking an inactive account prevents removal", async () => {
  setConfig(
    MikrotikConfigSchema.parse({
      dashboard: { dbPath: ":memory:" },
      defaultDevice: "home",
      devices: { home: { mtproxy: target } },
    }),
  );
  const sync = new MtproxyReconciler();
  request.mockResolvedValueOnce(reply([user])).mockResolvedValueOnce(reply(user));
  command.mockResolvedValueOnce("0").mockImplementationOnce(async () => {
    config(true);
    return "0";
  });
  await sync.poll();
  expect(sync.state("home").status).toBe("restricted");
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.some(([, opts]) => opts.method === "DELETE")).toBe(false);
});

test("an operator can configure a longer finite credential lifetime for one device", async () => {
  for (const invalid of [0, 1.5, 8761])
    expect(
      DeviceConfigSchema.safeParse({ mtproxy: { ...target, maxCredentialHours: invalid } }).success,
    ).toBe(false);
  expect(DeviceConfigSchema.safeParse({ mtproxy: target }).success).toBe(true);
  request.mockResolvedValueOnce(reply([]));
  expect(await (await route("users")).json()).toMatchObject({ maxCredentialHours: 24 });
  setConfig(
    MikrotikConfigSchema.parse({
      dashboard: { dbPath: ":memory:" },
      defaultDevice: "home",
      devices: { home: { mtproxy: { ...target, maxCredentialHours: 72 } } },
    }),
  );
  request.mockResolvedValueOnce(reply([]));
  expect(await (await route("users")).json()).toMatchObject({ maxCredentialHours: 72 });
  const longer = "2026-12-07T12:00:00Z";
  command.mockResolvedValueOnce("1");
  request.mockImplementationOnce(successfulWrite());
  expect((await route("issue", { username: name, expiresAt: longer })).status).toBe(200);
  expect((await route("issue", { username: name, expiresAt: "2026-12-07T12:00:01Z" })).status).toBe(
    400,
  );
});

test("the published JSON schema accepts a per-device MTProxy target without a lifetime override", () => {
  const schema = z.toJSONSchema(MikrotikConfigSchema, { target: "draft-2020-12" });
  const targetPath = "properties.devices.additionalProperties.properties.mtproxy";
  expect(schema).toHaveProperty(
    `${targetPath}.properties.maxCredentialHours`,
    expect.objectContaining({ minimum: 1, maximum: 8760 }),
  );
  expect(schema).toHaveProperty(
    `${targetPath}.required`,
    expect.arrayContaining(["apiUrl", "tokenFrom"]),
  );
  expect(schema).toHaveProperty(
    `${targetPath}.required`,
    expect.not.arrayContaining(["maxCredentialHours"]),
  );
});

test.each(["issue", "rotate"] as const)(
  "a lost %s receipt is recovered through one read only for the exact submitted key",
  async (action) => {
    command.mockResolvedValue("1");
    if (action === "rotate") request.mockResolvedValueOnce(reply(user));
    request.mockRejectedValueOnce(new Error("ECONNRESET after commit"));
    request.mockImplementationOnce(() => reply(storedUser(submittedKey())));
    const options = action === "issue" ? { username: name, expiresAt } : { username: name };
    const res = await route(action, options);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({
      ok: true,
      pending: true,
      links: [linkWithKey(submittedKey())],
    });
    expect(request.mock.calls.filter(([, opts]) => opts.method !== "GET")).toHaveLength(1);
    expect(request.mock.lastCall?.[1].method).toBe("GET");
    expect(command).toHaveBeenCalledTimes(2);
  },
);

test.each(["wrong-key", "wrong-user", "wrong-expiry", "disabled-account", "readback-down"])(
  "unconfirmed issue never releases another key or resubmits after %s",
  async (cause) => {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(cause === "disabled-account" ? "0" : "1");
    request.mockResolvedValueOnce(new Response("", { status: 504 }));
    request.mockImplementationOnce(() => {
      if (cause === "readback-down") throw new Error("transport failure");
      const fallback = storedUser(
        cause === "wrong-key" ? secret : submittedKey(),
        cause === "wrong-expiry" ? "2026-12-04T20:00:00Z" : expiresAt,
      );
      return reply({ ...fallback, username: cause === "wrong-user" ? "different" : id });
    });
    const result = await route("issue", { username: name, expiresAt });
    expect(result.status).toBe(502);
    const msg = await result.text();
    expect(msg).toContain("may have applied");
    expect(msg).not.toContain(secret);
    expect(msg).not.toContain(submittedKey());
    expect(request).toHaveBeenCalledTimes(2);
  },
);

test.each(["expiry", "revoke"] as const)(
  "an interrupted %s write confirms only the requested postcondition via a fresh authenticated GET",
  async (action) => {
    command.mockResolvedValue("1");
    request
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValueOnce(
        reply(action === "expiry" ? user : [{ ...user, username: "unrelated" }]),
      );
    const result = await route(
      action,
      action === "expiry" ? { username: name, expiresAt } : { username: name },
    );
    expect(result.status).toBe(202);
    expect(await result.json()).toEqual({ ok: true, pending: true });
    expect(request.mock.calls.map(([, opts]) => opts.method)).toEqual([
      action === "expiry" ? "PATCH" : "DELETE",
      "GET",
    ]);
    const [url, opts] = request.mock.calls[1];
    expect(String(url)).toBe(`${target.apiUrl}/v1/users${action === "expiry" ? `/${id}` : ""}`);
    expect(opts).toMatchObject({
      method: "GET",
      keepalive: false,
      cache: "no-store",
      headers: { authorization: `Bearer ${token}` },
    });
  },
);
test.each([
  ["expiry", "wrong-user"],
  ["expiry", "old-expiry"],
  ["revoke", "still-present"],
  ["revoke", "not-found"],
  ["revoke", "bad-entry"],
  ["revoke", "missing-revision"],
  ["expiry", "read-failure"],
  ["revoke", "read-failure"],
] as const)(
  "unconfirmed %s with %s preserves ambiguity and never replays the write",
  async (action, cause) => {
    command.mockResolvedValue("1");
    request.mockRejectedValueOnce(new Error("response lost"));
    const outcomes = {
      "wrong-user": () => reply({ ...user, username: "other" }),
      "old-expiry": () => reply({ ...user, expiration_rfc3339: "2026-12-05T00:00:00Z" }),
      "still-present": () => reply([user]),
      "not-found": () => new Response(null, { status: 404 }),
      "bad-entry": () => reply([{}]),
      "missing-revision": () => Response.json({ ok: true, data: [] }),
      "read-failure": () => {
        throw new Error("transport failure");
      },
    };
    request.mockImplementationOnce(outcomes[cause]);
    const result = await route(
      action,
      action === "expiry" ? { username: name, expiresAt } : { username: name },
    );
    expect((await result.json()).error).toMatch(/may have applied.*Refresh/);
    expect(result.status).toBe(502);
    expect(request.mock.calls.map(([, opts]) => opts.method)).toEqual([
      action === "expiry" ? "PATCH" : "DELETE",
      "GET",
    ]);
  },
);
test.each(["expiry", "revoke"] as const)(
  "an ambiguous %s never issues an evidence read denied by policy",
  async (action) => {
    setConfig(
      MikrotikConfigSchema.parse({
        dashboard: { dbPath: ":memory:" },
        defaultDevice: "home",
        access: { enabled: true, denyTools: ["list_mtproxy_users"] },
        devices: { home: { mtproxy: target } },
      }),
    );
    command.mockResolvedValue("1");
    request.mockRejectedValueOnce(new Error("response lost"));
    const result = await route(
      action,
      action === "expiry" ? { username: name, expiresAt } : { username: name },
    );
    expect((await result.json()).error).toMatch(/may have applied/);
    expect(request).toHaveBeenCalledTimes(1);
  },
);

test("session control targets the device-scoped native sessions without modifying the credential", async () => {
  request
    .mockResolvedValueOnce(reply({ version: 1, writable: true }))
    .mockResolvedValueOnce(reply({ username: id, signalled: 2 }));
  await disconnectMtproxySessions("home", name);
  expect(request.mock.calls.map(([url, opts]) => [String(url), opts.method])).toEqual([
    [`${target.apiUrl}/v1/mcp/session-control`, "GET"],
    [`${target.apiUrl}/v1/users/${id}/disconnect`, "POST"],
  ]);
});

test("older or read-only Telemt images never receive a disconnect mutation", async () => {
  request.mockResolvedValueOnce(new Response("", { status: 404 }));
  expect(await mtproxyDisconnectSupported("home")).toBe(false);
  request.mockResolvedValueOnce(reply({ version: 1, writable: false }));
  await expect(disconnectMtproxySessions("home", name)).rejects.toThrow("does not support");
  expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

test("portal downloads are scoped to one exact RADIUS identity and never rotate an existing key", async () => {
  command.mockResolvedValue("1");
  request.mockResolvedValueOnce(reply(user));
  expect(await accountMtproxyLinks("home", name)).toEqual([link]);
  expect(request.mock.calls[0][0].pathname).toBe(`/v1/users/${id}`);
  request.mockResolvedValueOnce(reply({ ...user, username: "somebody-else" }));
  await expect(accountMtproxyLinks("home", name)).rejects.toThrow();
  request.mockResolvedValueOnce(reply({ ...user, enabled: false }));
  await expect(accountMtproxyLinks("home", name)).rejects.toThrow();
  expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

test("first Telegram profile download issues a bounded credential on demand", async () => {
  command.mockResolvedValue("1");
  request.mockResolvedValueOnce(reply(null, 404)).mockImplementationOnce(successfulWrite());
  const links = await accountMtproxyLinks("home", name);
  expect(links).toEqual([linkWithKey(submittedKey())]);
  expect(request.mock.calls.map(([, opts]) => opts.method)).toEqual(["GET", "POST"]);
});

test("optional controls remain offline for a router without a target", async () => {
  expect(await mtproxyDisconnectSupported("other")).toBe(false);
  expect(await readMtproxySessionAudit("other")).toBeNull();
  await expect(readMtproxyUsage("other")).rejects.toThrow("not configured");
  await expect(accountMtproxyLinks("other", name)).rejects.toThrow("not configured");
  await expect(retirePortalTelegram("other", "legacy", name)).rejects.toThrow("not configured");
  await expect(readMtproxySessionAudit("missing")).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
test("disabled accounts and independently managed profiles are never created by an implicit download", async () => {
  const resource = "00000000-0000-4000-8000-000000000001";
  command.mockResolvedValueOnce("0").mockResolvedValue("1");
  await expect(accountMtproxyLinks("home", name)).rejects.toThrow("unavailable");
  request.mockResolvedValueOnce(reply(null, 404)).mockResolvedValueOnce(reply(null, 404));
  await expect(accountMtproxyLinks("home", name, resource)).rejects.toThrow();
  await expect(accountMtproxyLinks("home", name, undefined, false)).rejects.toThrow();
  expect(request.mock.calls[0][0].pathname).toContain(telegramResourceName("home", resource));
  expect(request.mock.calls.map(([, opts]) => opts.method)).toEqual(["GET", "GET"]);
});
test("downloads accept classic and padded links and discard invalid servers, keys and fragments", async () => {
  command.mockResolvedValue("1");
  const classic = link.replace(`dd${secret}`, secret);
  const tls = link.replace(`dd${secret}`, `ee${secret}abcd`);
  const invalid = [
    "broken",
    link.replace("server=example.test&", ""),
    `${link}#fragment`,
    `${tls}a`,
    link.replace(`dd${secret}`, ""),
    link.replace("dd", "ee"),
  ];
  request.mockResolvedValueOnce(
    reply({ ...user, links: { secure: invalid, classic: [classic], tls: [tls] } }),
  );
  expect(await accountMtproxyLinks("home", name)).toEqual([classic, tls]);
  request.mockResolvedValueOnce(
    reply({ ...user, links: { secure: invalid, classic: [], tls: [] } }),
  );
  await expect(accountMtproxyLinks("home", name)).rejects.toThrow("no client links");
});
test.each([true, false])(
  "retirement confirms both credential deletion and session closure (pending=%s)",
  async (pending) => {
    request
      .mockResolvedValueOnce(reply([user]))
      .mockResolvedValueOnce(reply(user))
      .mockResolvedValueOnce(reply({ version: 1, writable: true }))
      .mockResolvedValueOnce(reply({ username: id, signalled: 2 }))
      .mockResolvedValueOnce(reply({ username: id, in_runtime: pending }));
    const result = retirePortalTelegram("home", "legacy", name);
    if (pending) await expect(result).rejects.toThrow("revocation");
    else await result;
    expect(request.mock.calls.map(([, opts]) => opts.method)).toEqual([
      "GET",
      "GET",
      "GET",
      "POST",
      "DELETE",
    ]);
  },
);
test.each([true, false])(
  "removed credentials still require session audit (active=%s)",
  async (active) => {
    const native = telegramResourceName("home", "00000000-0000-4000-8000-000000000001");
    const session = {
      id: "1".repeat(32),
      username: native,
      sourceIp: "192.0.2.1",
      startedAt: Date.now() - 1000,
      lastSeenAt: Date.now(),
      endedAt: null,
      state: "active",
      uploadBytes: 1,
      downloadBytes: 2,
    };
    request.mockResolvedValueOnce(reply([])).mockResolvedValueOnce(
      reply({
        version: 1,
        generation: "7".repeat(32),
        sampledAt: Date.now(),
        sessions: active ? [session] : [],
      }),
    );
    const result = retirePortalTelegram("home", "00000000-0000-4000-8000-000000000001");
    if (active) await expect(result).rejects.toThrow("still closing");
    else await result;
    expect(request.mock.calls.at(-1)?.[0].pathname).toBe("/v1/mcp/session-audit");
  },
);
test.each([200, 408, 503])(
  "invalid disconnect acknowledgements surface uncertainty (%i)",
  async (status) => {
    request
      .mockResolvedValueOnce(reply({ version: 1, writable: true }))
      .mockResolvedValueOnce(reply({ username: "other" }, status));
    await expect(disconnectMtproxySessions("home", name)).rejects.toThrow("could not be confirmed");
  },
);
test("stopped reconciliation and enabled accounts cannot revoke credentials", async () => {
  const ctx = createContext(undefined, "home");
  const selected = getDevice("home").mtproxy!;
  await expect(revokeInactiveCredential(ctx, selected, name, () => false)).rejects.toThrow(
    "stopped",
  );
  command.mockResolvedValueOnce("1");
  expect(await revokeInactiveCredential(ctx, selected, name, () => true)).toBe("enabled");
  expect(request).not.toHaveBeenCalled();
});
test("authenticated metrics parse raw Prometheus responses, including an empty device sample", async () => {
  setConfig(
    MikrotikConfigSchema.parse({
      dashboard: { dbPath: ":memory:" },
      devices: { home: { mtproxy: { ...target, usageMetrics: true } } },
    }),
  );
  request.mockResolvedValueOnce(
    new Response(
      'telemt_uptime_seconds 100\ntelemt_telemetry_user_enabled 1\ntelemt_telemetry_user_series_users{family="stats",status="suppressed"} 0\ntelemt_telemetry_user_series_users{family="stats",status="emitted"} 0\n',
    ),
  );
  expect(await readMtproxyUsage("home")).toEqual({ uptimeMs: 100000, users: [] });
  request.mockResolvedValueOnce(new Response(null));
  await expect(readMtproxyUsage("home")).rejects.toThrow("empty");
});
