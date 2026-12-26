import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../src/server";
import { ipUpdateStatus } from "../../src/core/ip-location";
import { install } from "../../src/atlas/rosetta";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";

// The only online phase. No router is connected to this process.
const root = join(process.cwd(), ".cache/chr-test/stable");
const library = join(root, "library.db");
process.env.MIKROTIK_FIRMWARE_DIR = join(root, "firmware");
setConfig(
  MikrotikConfigSchema.parse({
    devices: { chr: { host: "127.0.0.1", port: 1 } },
    defaultDevice: "chr",
    memory: { enabled: false },
    disableUpdateCheck: true,
    mcp: { toolSurface: "full" },
  }),
);
const { server } = createServer();
const client = new Client({ name: "chr-assets", version: "1" });
const [ct, st] = InMemoryTransport.createLinkedPair();
await server.connect(st);
await client.connect(ct);
const answer = await client.callTool({
  name: "firmware_repo_fetch",
  arguments: {
    version: "7.25.3",
    architecture: "x86",
    packages: ["routeros"],
    reason: "Prepare isolated CHR upgrade",
  },
});
assert(
  !answer.isError &&
    Array.isArray(answer.content) &&
    /sha256|already in the repository/.test(answer.content[0]?.text),
  "Firmware fetch failed",
);
const file = globalThis.Bun.file(join(root, "firmware/routeros-7.25.3.npk"));
assert.equal(
  createHash("sha256")
    .update(await file.bytes())
    .digest("hex"),
  "6b7c3d80f5490e80cf3b7009c42a585a35db555affba35bed6a497400230b62d",
);
process.stdout.write("PASS firmware_repo_fetch\n");
const update = await client.callTool({
  name: "download_ip_databases",
  arguments: { target: "both" },
});
assert(
  !update.isError && Array.isArray(update.content) && /started.*true/.test(update.content[0]?.text),
);
const deadline = Date.now() + 180000;
while (ipUpdateStatus().running && Date.now() < deadline) await globalThis.Bun.sleep(200);
for (const file of Object.values(ipUpdateStatus().files))
  assert.match(file.phase, /^(Current|Updated)$/, JSON.stringify(file));
process.stdout.write("PASS download_ip_databases\n");
const lookup = await client.callTool({
  name: "lookup_ip_intelligence",
  arguments: { ip: "1.1.1.1" },
});
assert(!lookup.isError && Array.isArray(lookup.content));
assert.match(lookup.content[0].text, /city:\s+status: ready/);
assert.match(lookup.content[0].text, /autonomous_system_number: 13335/);
process.stdout.write("PASS lookup_ip_intelligence\n");
await client.close();
await server.close();
if (!(await globalThis.Bun.file(library).exists())) await install(library);
