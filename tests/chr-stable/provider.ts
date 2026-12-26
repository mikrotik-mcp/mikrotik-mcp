import assert from "node:assert/strict";
import { uploadFileToDevice } from "../../src/core/connector";
import { poll, q, rejected, setup } from "./lab";

// Empty, status-only KME fixture. It never issues, stores or consumes keys.
await uploadFileToDevice(
  "chr",
  "root.crt",
  Buffer.from(await globalThis.Bun.file("/tmp/root.crt").arrayBuffer()),
);
assert.match(
  await q('/certificate import file-name=root.crt passphrase=""'),
  /certificates-imported:\s*1/,
);
await setup("/certificate add name=labca common-name=labca key-usage=key-cert-sign,crl-sign");
assert.match(await q("/certificate sign labca"), /done/);
// RouterOS can report "done" before the certificate is selectable as a CA.
await poll(
  () =>
    q(
      "/certificate print count-only where common-name=labca and private-key=yes and authority=yes",
    ),
  /^1$/,
);
await setup("/certificate add name=sae common-name=sae key-usage=tls-client");
assert.match(
  await q("/certificate sign sae ca=[/certificate find where common-name=labca]"),
  /done/,
);
await poll(
  () => q("/certificate print count-only where common-name=sae and private-key=yes"),
  /^1$/,
);
const requests: string[] = [];
const server = globalThis.Bun.serve({
  hostname: "127.0.0.1",
  port: 443,
  tls: { cert: globalThis.Bun.file("/tmp/root.crt"), key: globalThis.Bun.file("/tmp/priv") },
  fetch(req) {
    const path = new URL(req.url).pathname;
    requests.push(`${req.method} ${path}`);
    if (path !== "/api/v1/keys/peer/status" || req.method !== "GET")
      return new Response(null, { status: 404 });
    return Response.json({
      source_KME_ID: "lab.test",
      target_KME_ID: "peer",
      master_SAE_ID: "sae",
      slave_SAE_ID: "peer",
      key_size: 128,
      stored_key_count: 0,
      max_key_count: 1,
      max_key_per_request: 1,
      max_key_size: 128,
      min_key_size: 128,
      max_SAE_ID_count: 1,
    });
  },
});
await setup(
  "/system keymat-provider add type=qkd name=lab qkd-address=10.0.2.2 qkd-kme-id=lab.test qkd-peer-sae-id=peer qkd-certificate=[/certificate find where common-name=sae] qkd-cache-size=0 disabled=no",
);
const id = await q(":put [/system keymat-provider find name=lab]");
assert.match(id, /^\*[0-9A-F]+$/i);
// 7.25.3 makes the GET but returns nil to RouterOS scripts. Never turn nil into a zero.
await rejected(
  "check_qkd_provider",
  { id, action: "status", sae_id: "peer", confirm_target: `status ${id} peer` },
  /No verified QKD count/,
);
await setup("/system keymat-provider remove [find where name=lab]");
assert.deepEqual(requests, ["GET /api/v1/keys/peer/status"]);
await server.stop(true);
process.exit(0);
