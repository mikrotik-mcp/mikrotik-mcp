import * as Bun from "bun";
/** Run only against an isolated test sidecar with an empty HOME. */
import assert from "node:assert/strict";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import { operationsRoutes } from "../../src/observability/operations-routes";
import type { LabReport } from "../../src/automation/chr";
setConfig(
  MikrotikConfigSchema.parse({
    devices: { lab: { host: "127.0.0.1" }, other: { host: "127.0.0.1" } },
  }),
);
async function call(action: string, input: unknown, device = "lab", status = 200) {
  const url = new URL(`http://localhost/api/recovery-lab/multi/${action}?device=${device}`);
  const res = await operationsRoutes(
    new Request(url, {
      method: "POST",
      body: JSON.stringify(input),
      headers: { "content-type": "application/json" },
    }),
    url,
  );
  assert(res);
  const data = (await res.json()) as LabReport;
  assert.equal(res.status, status, JSON.stringify(data));
  return data;
}
const graph = {
  nodes: ["home", "nl2", "nl3"],
  links: [
    { from: "home", to: "nl2" },
    { from: "home", to: "nl3" },
  ],
  exit: "nl2",
  failed: ["nl2"],
};
await call("start", { graph, confirm: false }, "lab", 400);
for (const stop of [true, false]) {
  let r = await call("start", { graph, confirm: true });
  process.stdout.write(`Started ${r.id}\n`);
  const { id } = r;
  await call("status", { id }, "other", 400);
  if (stop) await call("stop", { id, confirm: true });
  for (let i = 0; i < 220 && !r.cleaned; i++) {
    await Bun.sleep(3000);
    r = await call("status", { id });
  }
  process.stdout.write(`${JSON.stringify(r)}\n`);
  assert(r.cleaned);
  assert.equal(r.state, stop ? "stopped" : "passed");
}
