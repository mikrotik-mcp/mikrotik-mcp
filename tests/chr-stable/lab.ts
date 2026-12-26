import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../src/server";
import { loadConfig } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import { createContext } from "../../src/core/context";
import { executeMikrotikCommand, uploadFileToDevice } from "../../src/core/connector";
import { configureRecorder } from "../../src/observability/recorder";
import { openSqliteStore } from "../../src/observability/store";
import { configureGitMirror } from "../../src/snapshots/git-mirror";
import { AlertEngine, setAlertEngine } from "../../src/alerts/engine";

assert.equal(process.env.HOME, "/tmp/chr");
assert.equal(process.cwd(), "/app");
export const version = "7.25.3";
export const objects = (await globalThis.Bun.dns.lookup("objects", { family: 4 }))[0]!.address;
const configPath = "/tmp/chr/config.json";
mkdirSync("/tmp/chr", { recursive: true });
writeFileSync(
  configPath,
  JSON.stringify({
    devices: {
      ...(process.env.CHR_REHEARSAL
        ? Object.fromEntries(
            [2231, 2232].map((port) => [
              `lab${port}`,
              { host: "127.0.0.1", username: "admin", password: "", port },
            ]),
          )
        : {}),
      chr: {
        host: "127.0.0.1",
        port: process.env.CHR_LEGACY_DNS ? 2249 : process.env.CHR_PATHS ? 2240 : 2222,
        username: "admin",
        password: "",
        mtproxy: process.env.TELEMT_TEST_TOKEN
          ? { apiUrl: "http://127.0.0.1:9091", tokenFrom: "env:TELEMT_TEST_TOKEN" }
          : undefined,
        socks5: {
          publicHost: "192.0.2.1",
          publicPort: 1080,
          accessDirectory: "/pcie1/socks",
          containerName: "alpine",
        },
        whatsapp: {
          publicHost: "192.0.2.1",
          accessDirectory: "/pcie1/chat",
          containerName: "alpine",
        },
      },
    },
    defaultDevice: "chr",
    serviceProbes: {
      targets: { lab: { kind: "https", host: "10.0.2.2", addresses: ["10.0.2.2"], port: 8445 } },
    },
    disableUpdateCheck: true,
    mcp: { toolSurface: "full" },
    gitMirror: process.env.TELEMT_TEST_TOKEN ? undefined : { dir: "/tmp/chr/git" },
    atlas: { library: "/images/library.db" },
    alerts: { channels: { webhook: { url: "http://127.0.0.1:8899/alert" } } },
    s3: {
      endpoint: `http://${objects}:9000`,
      bucket: "chr",
      region: "us-east-1",
      accessKeyId: "labstorage",
      secretAccessKey: "disposable-storage",
    },
    veyr: process.env.TELEMT_TEST_TOKEN
      ? {
          enabled: true,
          sensors: [{ device: "chr", domain: "guest" }],
          watermarkMs: 3000,
          evidenceTtlMs: 60000,
        }
      : undefined,
    memory: { enabled: true },
  }),
);
const config = loadConfig(["--config", configPath]);
setConfig(config);
configureGitMirror(config.gitMirror);
configureRecorder({
  store: await openSqliteStore(config.dashboard.dbPath),
  capture: { captureBody: true, maxBodyBytes: 16384 },
  maxEvents: 1000,
});
setAlertEngine(
  new AlertEngine({
    rules: [],
    channels: config.alerts!.channels,
    historyDb: config.dashboard.dbPath,
  }),
);
const { server } = createServer();
const client = new Client({ name: "chr-stable", version: "1" });
const [ct, st] = InMemoryTransport.createLinkedPair();
await server.connect(st);
await client.connect(ct);

export async function call(name: string, args: Record<string, unknown>, expected: RegExp) {
  const result = await client.callTool({
    name,
    arguments: { reason: "Check disposable CHR lab", ...args },
  });
  const output = Array.isArray(result.content) ? result.content[0]?.text : "";
  assert.equal(typeof output, "string", name);
  assert(
    !result.isError && expected.test(output),
    `${name} unexpected response: ${output.slice(0, 320)}`,
  );
  appendFileSync("/tmp/chr/passed", `${name}\n`);
  process.stdout.write(`PASS ${name}\n`);
  return output as string;
}

export async function rejected(name: string, args: Record<string, unknown>, expected: RegExp) {
  const result = await client.callTool({
    name,
    arguments: { reason: "Check disposable CHR lab", ...args },
  });
  assert(
    result.isError && Array.isArray(result.content) && expected.test(result.content[0]?.text),
    `${name} should fail closed`,
  );
  process.stdout.write(`LIMIT ${name}\n`);
}

export async function q(command: string, device = "chr") {
  return (await executeMikrotikCommand(command, createContext(undefined, device))).trim();
}

export async function setup(...commands: string[]) {
  for (const command of commands) assert.equal(await q(command), "", command.split(" ")[0]);
}

export async function poll(read: () => Promise<string>, expected: RegExp, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  let last = "";
  do {
    try {
      last = await read();
      if (expected.test(last)) return last;
    } catch (e) {
      last = String(e);
    }
    await globalThis.Bun.sleep(1000);
  } while (Date.now() < end);
  assert.fail(`Timed out waiting for ${expected} (${last.slice(0, 120)})`);
}

export async function upload(name: string) {
  await uploadFileToDevice(
    "chr",
    name,
    Buffer.from(await globalThis.Bun.file(`/images/${name}`).arrayBuffer()),
  );
}

await poll(
  () => q(":put [/system resource get version]"),
  process.env.CHR_LEGACY_DNS
    ? /^6\.49\.18\b/
    : process.env.BOOT_VERSION === "7.25.2"
      ? /^7\.25\.2\b/
      : /^7\.25\.3\b/,
  150,
);
assert.match(
  await q(":put [/system resource get board-name]"),
  process.env.CHR_LEGACY_DNS ? /^CHR$/ : /^CHR QEMU/,
);
