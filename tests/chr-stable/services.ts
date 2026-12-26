import assert from "node:assert/strict";
import { downloadFileFromDevice, uploadFileToDevice } from "../../src/core/connector";
import { getS3Client } from "../../src/core/s3";
import { call, objects, poll, rejected, setup } from "./lab";

const bytes = Buffer.from([1, 0, 254, 123, 128, 255, 42]);
const key = "chr/tiny.bin";
await uploadFileToDevice("chr", "tiny.bin", bytes);
await call("s3_backup_status", {}, /ENABLED/);
await call("upload_backup_to_s3", { key, filename: "tiny.bin" }, /Uploaded/);
assert.deepEqual(Buffer.from(await getS3Client().file(key).arrayBuffer()), bytes);
await call("list_s3_backups", {}, /tiny.bin/);
await call("s3_backup_info", { key }, /7 bytes/);
await call("download_backup_from_s3", { key, filename: "returned.bin" }, /Downloaded/);
assert.deepEqual(await downloadFileFromDevice("chr", "returned.bin"), bytes);
await call("delete_s3_backup", { key }, /deleted successfully/);
assert.equal(await getS3Client().file(key).exists(), false);

await uploadFileToDevice("chr", "large.bin", Buffer.alloc(61441, 42));
await rejected("upload_backup_to_s3", { key, filename: "large.bin" }, /exceeds 60 KiB/);
assert.equal(await getS3Client().file(key).exists(), false);

await call("start_flow_collector", { port: 2055 }, /listening on UDP 2055/);
await setup(
  "/ip traffic-flow target add dst-address=10.0.2.2 port=2055 version=5",
  "/ip traffic-flow set enabled=yes active-flow-timeout=1s inactive-flow-timeout=1s",
);
await call(
  "fetch_from_router",
  { url: `http://${objects}:9000/minio/health/live` },
  /status:\s*finished/,
);
const mail = (await globalThis.Bun.dns.lookup("mail", { family: 4 }))[0]!.address;
await call(
  "send_router_email",
  {
    from: "router@chr.test",
    to: "guest@chr.test",
    server: mail,
    port: 1025,
    tls: "no",
    subject: "CHR probe",
    body: "probe payload",
  },
  /queued/,
);
await poll(async () => (await fetch("http://mail:8025/api/v2/messages")).text(), /probe payload/);
await globalThis.Bun.sleep(5000);
await call("flow_top_talkers", {}, /10\.0\.2\.15/);
await call("analyze_flows", {}, /\d+ flow\(s\).*packets/);
await call("stop_flow_collector", {}, /decoded [1-9]\d* flow/);
process.exit(0);
