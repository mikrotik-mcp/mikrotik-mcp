import assert from "node:assert/strict";
import { closeDevice } from "../../src/core/connection-pool";
import { snapshots } from "../../src/tools/config-snapshot";
import { contentSha, countLines, normalizeExport } from "../../src/snapshots/format";
import { REQUIRED_CHECKS, sha256 } from "../../src/recovery-lab/model";
import { call, poll, q, version } from "./lab";

// Rehearse only this exact, reviewed bridge on two blank isolated QEMU guests.
const body = await q("/interface bridge export terse");
const command = "/interface bridge add name=inventory";
assert(body.split(/\r?\n/).includes(command));
const snapshotId = crypto.randomUUID();
(await snapshots()).insert({
  id: snapshotId,
  device: "chr",
  ts: Date.now(),
  label: "Bridge",
  rosVersion: version,
  body,
  bytes: Buffer.byteLength(body),
  lines: countLines(body),
  sha: contentSha(normalizeExport(body)),
});
const protocol = "mikrotik-recovery/v1",
  runnerId = "qemu-test";
const network = { isolated: true, productionNetworkAccess: false };
const token = crypto.randomUUID();
process.env.MIKROTIK_RECOVERY_RUNNER_TOKEN = token;
const versions = [
  {
    version,
    architecture: "x86_64",
    imageSha256: "26a99c0742a6a0e9d55a9c566ed17be3bca11e1c89920930abfcaa82e86d881a",
  },
];
const ids: string[] = [];
for (const port of [2231, 2232]) {
  const guest = `lab${port}`;
  const execute = (cmd: string) => q(cmd, guest);
  await poll(() => execute(":put [/system resource get version]"), /^7\.25\.3$/, 200);
  assert.equal(await execute("/interface bridge print count-only"), "0");
  assert.equal(await execute("/ip neighbor print count-only"), "0");
  const count = "/interface bridge print count-only where name=inventory";
  let id = "",
    digest = "",
    ready = false;
  const runner = globalThis.Bun.serve({
    hostname: "127.0.0.1",
    port: 8811,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (req.headers.get("authorization") !== `Bearer ${token}`)
        return new Response(null, { status: 403 });
      if (path === "/v1/capabilities" && req.method === "GET")
        return Response.json({
          protocol,
          runnerId,
          ...network,
          versions,
          disposable: true,
          enforcesTtl: true,
        });
      if (!id || path !== `/v1/runs/${id}`) return new Response(null, { status: 404 });
      const evidence = { protocol, runnerId, id, ...network, version };
      if (req.method === "PUT" && !digest) {
        const { requestSha256, ...input } = (await req.json()) as {
          requestSha256: string;
          [key: string]: unknown;
        };
        assert.equal(input.id, id);
        assert.equal(input.ttlSeconds, 900);
        assert.equal(input.version, version);
        assert.deepEqual(input.commands, [command]);
        assert.equal(input.commandSha256, sha256(command));
        assert.equal(requestSha256, sha256(JSON.stringify(input)));
        digest = requestSha256;
        assert.equal(await execute(command), "");
        assert.equal(await execute(count), "1");
        try {
          await execute("/system reboot");
        } catch {
          /* Require a new session below. */
        }
        closeDevice(guest);
        return Response.json({
          ...evidence,
          requestSha256: digest,
          state: "running",
          checks: [],
          cleanup: "pending",
        });
      }
      if (!ready) return new Response(null, { status: 409 });
      const checks = REQUIRED_CHECKS.map((name) => ({ name, state: "pass", detail: guest }));
      if (req.method === "GET") {
        assert.equal(await execute(count), "1");
        return Response.json({
          ...evidence,
          requestSha256: digest,
          state: "completed",
          checks,
          cleanup: "pending",
        });
      }
      if (req.method !== "DELETE") return new Response(null, { status: 405 });
      try {
        await execute("/system shutdown");
      } catch {
        /* QEMU exit must be observed. */
      }
      closeDevice(guest);
      await poll(
        async () =>
          (await globalThis.Bun.file(`/tmp/destroyed-${port}`).exists()) ? "gone" : "waiting",
        /^gone$/,
        8,
      );
      return Response.json({
        ...evidence,
        requestSha256: digest,
        state: "destroyed",
        checks,
        cleanup: "destroyed",
      });
    },
  });
  process.env.MIKROTIK_RECOVERY_RUNNER_URL = runner.url.origin;
  const result = await call("prepare_recovery_lab", { snapshotId, version }, /state: prepared/);
  id = result.match(/^id: ([0-9a-f-]+)/m)?.[1] ?? "";
  assert(id);
  ids.push(id);
  await call("start_recovery_lab", { id, confirm: true }, /state: running/);
  await poll(() => execute(count), /^1$/, 200);
  ready = true;
  await call("poll_recovery_lab", { id }, /state: passed/);
  await call("destroy_recovery_lab", { id, confirm: true }, /state: destroyed/);
  await runner.stop(true);
}
const compared = await call(
  "compare_lab_results",
  { before: ids[0], after: ids[1] },
  /sameCommands: true/,
);
assert.equal(compared.match(/pass,pass,false/g)?.length, 5);
process.exit(0);
