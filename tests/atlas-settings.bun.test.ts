import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import { prepareApprovalQueue, closeApprovals } from "../src/core/approvals";
import { libraryPath } from "../src/atlas/library";
import { rotationPlans, keepass } from "../src/atlas/credentials";
import { vaultPassword } from "../src/core/managed-credentials";
import { createConfigAdmin } from "../src/observability/config-admin";
import { atlasSettings } from "../src/observability/atlas-settings";

const original = getConfig();
const url = "http://localhost/api/atlas/settings";
const directories: string[] = [];
function directory() {
  const path = mkdtempSync(join(tmpdir(), "atlas-config-"));
  directories.push(path);
  return path;
}
afterEach(() => {
  closeApprovals();
  setConfig(original);
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(overrides: Record<string, unknown> = {}) {
  const device = {
    host: "edge.test",
    username: "provisioner",
    api: true,
    sshAgent: true,
    hostKeySha256: `SHA256:${"a".repeat(43)}`,
  };
  const source = {
    devices: { edge: device },
    dashboard: { host: "127.0.0.1", port: 9090 },
    ...overrides,
  };
  const disk = new Map([["demo.json", JSON.stringify(source)]]);
  setConfig(
    MikrotikConfigSchema.parse({
      ...source,
      dashboard: { ...source.dashboard, port: 9091 },
      defaultDevice: "edge",
    }),
  );
  const running = getConfig().mcp;
  const admin = createConfigAdmin({
    getConfig,
    setConfig,
    source: () => ({ fromFile: true, path: "demo.json" }),
    readFile: (p) => disk.get(p) ?? null,
    writeText: (p, v) => disk.set(p, v),
    now: Date.now,
    schedule: setTimeout,
    cancel: () => {},
  });
  function post(
    action: unknown,
    opts: { revision?: string; origin?: string; preview?: boolean; confirm?: string } = {},
  ) {
    return atlasSettings(
      new Request(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: opts.origin ?? "http://localhost" },
        body: JSON.stringify({
          action,
          revision: opts.revision ?? admin.revision(),
          preview: opts.preview ?? false,
          confirm: opts.confirm,
        }),
      }),
      admin,
      running,
    );
  }
  return {
    post,
    source,
    admin,
    disk,
    stored: () => JSON.parse(disk.get("demo.json")!),
    read: () => atlasSettings(new Request(url), admin, running),
  };
}

test("settings reject cross-origin, unknown or stale actions and preserve shared file overrides", async () => {
  const { post, stored, source, admin, disk } = fixture();
  const revision = admin.revision();
  const action = { kind: "module", enabled: false };
  expect((await post(action, { origin: "http://example.test" })).status).toBe(403);
  expect((await post({ ...action, devices: {} })).status).toBe(400);
  expect((await post(action, { preview: true })).status).toBe(200);
  expect(stored()).toEqual(source);
  expect((await post(action)).status).toBe(200);
  expect(stored().tools.disabledModules).toEqual(["atlas"]);
  expect(stored().dashboard).toEqual(source.dashboard);
  expect(getConfig().dashboard.port).toBe(9091);
  expect((await post({ kind: "module", enabled: true }, { revision })).status).toBe(409);
  disk.set("demo.json", JSON.stringify({ ...stored(), external: true }));
  expect((await post({ kind: "module", enabled: true })).status).toBe(200);
  expect(stored().external).toBe(true);
});

test("Rosetta is verified before switching, disconnect overrides the environment", async () => {
  const path = join(directory(), "sample.db");
  const { post, stored } = fixture();
  const db = new Database(path, { create: true });
  const action = { kind: "library", path };
  expect((await post(action)).status).toBe(400);
  db.exec(
    "CREATE TABLE schema_nodes(id);CREATE TABLE changelogs(id);CREATE TABLE ros_versions(version);CREATE TABLE command_versions(ros_version); INSERT INTO command_versions VALUES ('7.25.3')",
  );
  expect((await post(action, { preview: true })).status).toBe(400);
  db.exec("INSERT INTO ros_versions VALUES ('7.25.3')");
  db.close();
  const review = await post(action, { preview: true });
  expect(review.status).toBe(200);
  expect((await review.json()).message).toContain("7.25.3");
  expect(stored().atlas).toBeUndefined();
  expect((await post(action)).status).toBe(200);
  expect(libraryPath()).toBe(path);
  expect((await post({ ...action, path: null })).status).toBe(200);
  expect(libraryPath()).toBeNull();
});

test("independent review requires the running HTTP identity provider and hides its secret", async () => {
  const action = { kind: "approvals", policy: { enabled: true, fourEyes: true } };
  const first = fixture();
  expect((await first.post(action)).status).toBe(400);
  const auth = {
    enabled: true,
    issuer: "https://identity.test",
    audience: "router",
    hs256Secret: "fixture-key",
  };
  const { post, read, stored } = fixture({ mcp: { transport: "streamable-http", auth } });
  expect((await post(action)).status).toBe(200);
  expect(stored().approvals.fourEyes).toBe(true);
  expect(await (await read()).text()).not.toContain(auth.hs256Secret);
  const current = getConfig();
  setConfig({
    ...current,
    mcp: { ...current.mcp, auth: { ...current.mcp.auth!, issuer: "https://changed.test" } },
  });
  expect((await post(action)).status).toBe(400);
});

test("private approval key is durable and never silently replaced for an existing queue", async () => {
  const dir = directory(),
    file = join(dir, "approvals.key");
  (await prepareApprovalQueue(true, dir)).activate();
  closeApprovals();
  const key = readFileSync(file, "utf8");
  if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
  (await prepareApprovalQueue(true, dir)).discard();
  expect(readFileSync(file, "utf8")).toEqual(key);
  rmSync(file);
  await expect(prepareApprovalQueue(true, dir)).rejects.toThrow();
});

test("rotation is a port-bound startup plan with an explicit confirmation, no live writes", async () => {
  const { post, stored, read } = fixture();
  const action = { kind: "rotation", targets: [{ device: "edge", username: "restreader" }] };
  expect((await post({ ...action, targets: [...action.targets, ...action.targets] })).status).toBe(
    400,
  );
  expect((await post({ ...action, targets: [{ device: "edge", username: "admin" }] })).status).toBe(
    400,
  );
  expect((await post(action, { preview: true })).status).toBe(200);
  expect((await post(action)).status).toBe(400);
  expect(stored().atlas).toBeUndefined();
  expect((await post(action, { confirm: "ROTATE ON START" })).status).toBe(200);
  expect(stored().atlas.rotation.edge.host).toBe("edge.test");
  expect(rotationPlans(MikrotikConfigSchema.parse(stored()))).toEqual({});
  expect(rotationPlans(getConfig()).edge?.username).toBe("restreader");
  expect(await (await read()).text()).not.toContain("SHA256:");
  expect((await post({ kind: "approvals", policy: { enabled: true } })).status).toBe(400);
  expect((await post({ kind: "rotation", targets: [] })).status).toBe(200);
  expect(rotationPlans(getConfig())).toEqual({});
});

test("KeePass preview leaves inventory alone, saving binds credentials and disabling removes imported rows", async () => {
  const { post, stored, read } = fixture();
  const dir = directory(),
    path = join(dir, "devices.kdbx"),
    keyFile = join(dir, "master");
  const k = await keepass();
  const vault = k.Kdbx.create(
    new k.Credentials(k.ProtectedValue.fromString("test-key")),
    "Example",
  );
  const group = vault.createGroup(vault.getDefaultGroup(), "Branch");
  const entry = vault.createEntry(group);
  entry.fields.set("Title", "west");
  entry.fields.set("URL", "ssh://west.test");
  entry.fields.set("UserName", "operator");
  entry.fields.set("Password", k.ProtectedValue.fromString("test-password"));
  writeFileSync(path, new Uint8Array(await vault.save()));
  writeFileSync(keyFile, "test-key");
  const action = { kind: "vault", vault: { path, group: "Branch", secretRef: `file:${keyFile}` } };
  expect(
    (await post({ ...action, vault: { ...action.vault, secretRef: "raw-secret" } })).status,
  ).toBe(400);
  expect((await post(action, { preview: true })).status).toBe(200);
  expect(getConfig().devices.west).toBeUndefined();
  expect((await post(action)).status).toBe(200);
  const previous = getConfig().devices.west!;
  expect(vaultPassword(previous)).toBe("test-password");
  expect(stored().devices.west).toBeUndefined();
  expect(JSON.stringify(stored()) + (await (await read()).text())).not.toMatch(
    /test-password|test-key/,
  );
  expect((await post({ kind: "vault", vault: null })).status).toBe(200);
  expect(Object.keys(getConfig().devices)).toEqual(["edge"]);
  expect(() => vaultPassword(previous)).toThrow("binding");
});
