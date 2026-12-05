import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { DeviceConfigSchema, MikrotikConfigSchema } from "../src/config";
import { setConfig } from "../src/core/runtime";
import { socksRoutes } from "../src/observability/socks-routes";
import { socksTools } from "../src/tools/socks";

const { command, sftp } = vi.hoisted(() => ({ command: vi.fn(), sftp: vi.fn() }));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command, withDeviceSftp: sftp }));
const dir = "/usb1/home-socks5-access";
const target = {
  containerName: "home-socks5",
  publicHost: "test.example",
  publicPort: 1080,
  accessDirectory: dir,
};
const alice = "ali@example.com";
const bob = "علی";
const hash = (name: string) => `deny-${createHash("sha256").update(name).digest("hex")}`;
const files = new Map<string, string>();
const ctx = { device: "home", info: () => {}, error: () => {} };
type Done = (e: Error | null, v?: unknown) => void;
const attrs = (mode: string) => ({
  isDirectory: () => mode === "dir",
  isFile: () => mode === "file",
});
const fake = {
  readdir: vi.fn((path: string, done: Done) => {
    const items = [...files].flatMap(([key, mode]) => {
      const i = key.lastIndexOf("/");
      return (key.slice(0, i) || "/") === path
        ? [{ filename: key.slice(i + 1), attrs: attrs(mode) }]
        : [];
    });
    done(null, items);
  }),
  open: vi.fn((path: string, mode: string, _perms: number, done: Done) => {
    if (files.has(path) || mode !== "wx") return done(new Error("Already exists"));
    files.set(path, "file");
    done(null, Buffer.from("h"));
  }),
  close: vi.fn((_fd: Buffer, done: Done) => done(null)),
  unlink: vi.fn((path: string, done: Done) => {
    if (!files.delete(path)) return done(new Error("missing"));
    done(null);
  }),
};
const users = [
  { name: alice, disabled: false },
  { name: bob, disabled: true },
];
const mount = { list: "access", src: dir, dst: "/run/socks-access", mode: "ro" };
let mountRows: unknown[] = [],
  containerRows: unknown[] = [],
  accountRows: unknown[] = [],
  suppressUnknown = false;
function cfg(extra: Record<string, unknown> = {}) {
  setConfig(
    MikrotikConfigSchema.parse({
      dashboard: { dbPath: ":memory:" },
      defaultDevice: "home",
      devices: { home: { socks5: target }, other: {} },
      ...extra,
    }),
  );
}
async function route(body?: unknown, device = "home", headers: Record<string, string> = {}) {
  const url = new URL(`https://dashboard.example.test/api/socks/access?device=${device}`);
  const req = new Request(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (await socksRoutes(req, url))!;
}
beforeEach(() => {
  vi.clearAllMocks();
  cfg();
  files.clear();
  for (const [p, t] of [
    ["/usb1", "dir"],
    [dir, "dir"],
    [`${dir}/policy-v1`, "file"],
    [`${dir}/notes.txt`, "file"],
  ])
    files.set(p, t);
  containerRows = [{ name: target.containerName, mountlists: "tls,access" }];
  mountRows = [mount];
  accountRows = users;
  suppressUnknown = false;
  command.mockImplementation(async (cmd: string) => {
    if (cmd.includes("/container mounts print")) return JSON.stringify(mountRows);
    if (cmd.includes("/container print")) return JSON.stringify(containerRows);
    if (cmd.includes("/user-manager user print")) {
      if (cmd.includes(" where name="))
        return JSON.stringify(suppressUnknown ? [] : accountRows.slice(0, 1));
      return JSON.stringify(accountRows);
    }
    throw new Error("Unexpected router command");
  });
  sftp.mockImplementation(
    async (_device: string, _mode: string, fn: (session: typeof fake) => Promise<unknown>) =>
      fn(fake),
  );
});
afterEach(() => setConfig(MikrotikConfigSchema.parse({})));

test("policy config is optional and rejects traversal, disk root, relative and ambiguous paths", () => {
  for (const path of [
    "/",
    "/usb1",
    "usb1/policy",
    "/usb1/../etc",
    "/usb1//keys",
    "/usb1/p/",
    "/usb1/foo\nbar",
  ])
    expect(
      DeviceConfigSchema.safeParse({ socks5: { ...target, accessDirectory: path } }).success,
    ).toBe(false);
  expect(DeviceConfigSchema.safeParse({ socks5: target }).success).toBe(true);
});

test("GET separates the SOCKS marker from disabled RADIUS state and hashes exact UTF-8 bytes", async () => {
  files.set(`${dir}/${hash(bob)}`, "file");
  const res = await route();
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toEqual({
    configured: true,
    canEdit: true,
    users: [
      { username: alice, enabled: true, globalDisabled: false },
      { username: bob, enabled: false, globalDisabled: true },
    ],
  });
  expect(await (await route(undefined, "other")).json()).toEqual({
    configured: false,
    canEdit: false,
    users: [],
  });
});

test("disable, retries and enable perform only one exclusive create and one unlink on the exact marker", async () => {
  for (const enabled of [false, false, true, true]) {
    const res = await route({ username: alice, enabled });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, username: alice, enabled });
  }
  expect(fake.open).toHaveBeenCalledTimes(1);
  expect(fake.open.mock.calls[0].slice(0, 3)).toEqual([`${dir}/${hash(alice)}`, "wx", 0o600]);
  expect(fake.unlink).toHaveBeenCalledTimes(1);
  expect(fake.unlink.mock.calls[0][0]).toBe(`${dir}/${hash(alice)}`);
  expect(files.has(`${dir}/notes.txt`)).toBe(true);
  expect(
    command.mock.calls.every(
      ([cmd]) => !cmd.includes("/user-manager user set") && !cmd.includes("remove"),
    ),
  ).toBe(true);
});

test.each([
  "source",
  "mode",
  "detached",
  "overlap",
  "ambiguous",
  "missing-sentinel",
  "symlink-directory",
  "symlink-marker",
])("mutation rejects %s without touching the policy", async (why) => {
  if (why === "source") mountRows = [{ ...mount, src: "/usb1/other" }];
  if (why === "mode") mountRows = [{ ...mount, mode: "rw" }];
  if (why === "detached") containerRows = [{ name: target.containerName, mountlists: ["other"] }];
  if (why === "overlap") mountRows = [mount, { ...mount, dst: "/run" }];
  if (why === "ambiguous") containerRows.push(containerRows[0]);
  if (why === "missing-sentinel") files.delete(`${dir}/policy-v1`);
  if (why === "symlink-directory") files.set(dir, "symlink");
  if (why === "symlink-marker") files.set(`${dir}/${hash(alice)}`, "symlink");
  expect((await route({ username: alice, enabled: false })).status).toBe(409);
  expect(fake.open).not.toHaveBeenCalled();
  expect(fake.unlink).not.toHaveBeenCalled();
});

test("duplicate or missing exact accounts and indeterminate global flags do not authorize a change", async () => {
  suppressUnknown = true;
  expect((await route({ username: alice, enabled: false })).status).toBe(404);
  suppressUnknown = false;
  accountRows = [{ name: "other", disabled: false }];
  expect((await route({ username: alice, enabled: false })).status).toBe(502);
  accountRows = [{ name: alice }];
  expect((await route()).status).toBe(502);
  accountRows = [users[0], users[0]];
  expect((await route()).status).toBe(502);
  expect(fake.open).not.toHaveBeenCalled();
});

test("lost write acknowledgement recovers by fresh readback; SFTP failures never imply presence or absence", async () => {
  fake.close.mockImplementationOnce((_fd, done) => done(new Error("channel lost")));
  expect((await route({ username: alice, enabled: false })).status).toBe(200);
  expect(fake.open).toHaveBeenCalledTimes(1);
  fake.unlink.mockImplementationOnce((_p, done) => done(new Error("channel lost")));
  expect((await route({ username: alice, enabled: true })).status).toBe(409);
  expect(fake.unlink).toHaveBeenCalledTimes(1);
  fake.readdir.mockImplementationOnce((_p, done) => done(new Error("unavailable")));
  expect((await route()).status).toBe(502);
});

test("separate user operations preserve one another; an opposite writer cannot receive a stale success", async () => {
  const raw = { ...users[1], disabled: false };
  const item = socksTools.find((t) => t.name === "set_socks5_user_access")!;
  command.mockImplementation(async (cmd: string) => {
    if (cmd.includes("/container mounts")) return JSON.stringify(mountRows);
    if (cmd.includes("/container print")) return JSON.stringify(containerRows);
    return JSON.stringify([cmd.includes(alice) ? users[0] : raw]);
  });
  await Promise.all(
    [alice, bob].map(async (username) => item.handler({ username, enabled: false }, ctx)),
  );
  expect(files.has(`${dir}/${hash(alice)}`)).toBe(true);
  expect(files.has(`${dir}/${hash(bob)}`)).toBe(true);
  let interrupted = false;
  sftp.mockImplementation(
    async (_device: string, mode: string, fn: (session: typeof fake) => Promise<unknown>) => {
      if (mode === "read" && !interrupted) {
        interrupted = true;
        files.set(`${dir}/${hash(alice)}`, "file");
      }
      return fn(fake);
    },
  );
  expect((await route({ username: alice, enabled: true })).status).toBe(409);
});

test("readonly, narrowed account scope, unknown device and browser CSRF fail before any SFTP mutation", async () => {
  cfg({ readOnly: true });
  expect((await route({ username: alice, enabled: false })).status).toBe(403);
  expect((await (await route()).json()).canEdit).toBe(false);
  cfg({ access: { enabled: true, denyTools: ["get_user_manager_user"] } });
  expect((await route({ username: alice, enabled: false })).status).toBe(403);
  cfg();
  expect((await route({ username: alice, enabled: false }, "unknown")).status).toBe(404);
  expect(
    (await route({ username: alice, enabled: false }, "home", { origin: "https://other.example" }))
      .status,
  ).toBe(403);
  expect((await route({ username: alice, enabled: false, path: "/usb1/blah" })).status).toBe(400);
  expect(fake.open).not.toHaveBeenCalled();
  expect(fake.unlink).not.toHaveBeenCalled();
});
