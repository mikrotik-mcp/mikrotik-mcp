import { test, vi, expect, afterEach } from "vite-plus/test";
import { veyrTools } from "../src/tools/veyr";
import { Sensor, Queue } from "../src/veyr/pipeline";
import { settings } from "../src/veyr/settings";
import { connection } from "../src/veyr/protocol";
import { createContext } from "../src/core/context";
const service = vi.hoisted(() => ({ queue: vi.fn(), config: vi.fn() }));
vi.mock("../src/veyr/service", () => ({
  queueFor: service.queue,
  health: () => ({ reason: "idle" }),
}));
vi.mock("../src/core/runtime", async (original) => {
  const actual = await original<typeof import("../src/core/runtime")>();
  return {
    ...actual,
    tryResolveDeviceName: () => "lab",
    getConfig: () => service.config() ?? actual.getConfig(),
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});
async function run(name: string, args: Record<string, unknown> = {}, device = "lab") {
  const output = await veyrTools
    .find((t) => t.name === `veyr_${name}`)!
    .handler(args as never, createContext(undefined, device));
  return JSON.parse(typeof output === "string" ? output : output.text);
}
test("requires an exact device and a local or authenticated endpoint", async () => {
  await expect(run("get_health", {}, "alias")).rejects.toThrow("EXACT_DEVICE");
  service.config.mockReturnValueOnce({ mcp: { transport: "streamable-http", host: "0.0.0.0" } });
  await expect(run("get_health")).rejects.toThrow("AUTHENTICATED");
  service.config.mockReturnValue({ mcp: { transport: "streamable-http", host: "localhost" } });
  expect(await run("get_health")).toEqual({ reason: "idle" });
  expect(await run("get_observations")).toMatchObject({ observations: [] });
  await expect(run("next_observation")).rejects.toThrow("NO_OBSERVATION");
  await expect(run("get_observation_evidence")).rejects.toThrow("EVIDENCE_UNAVAILABLE");
  expect(await run("get_stats")).toHaveProperty("sample");
  expect(await run("get_capabilities")).toHaveProperty("capabilities");
  expect(await run("get_feature_schema")).toBeTypeOf("object");
  expect(await run("validate_observation", { request: {} })).toMatchObject({
    valid: false,
    issues: expect.any(Array),
  });
});
test("queue consumers see validated observations and redacted evidence without raw identifiers", async () => {
  const now = 1700000000000;
  vi.useFakeTimers().setSystemTime(now);
  const queue = new Queue(settings.parse({ watermarkMs: 0 }));
  const sensor = new Sensor("lab", "test", queue);
  for (const ms of [-601000, 0])
    sensor.ingest(
      connection.parse({
        uid: String(ms),
        ts: (now + ms) / 1000,
        duration: 0,
        "id.orig_h": "192.0.2.1",
        "id.resp_h": "198.51.100.1",
        "id.orig_p": 1234,
        "id.resp_p": 443,
        proto: "tcp",
        conn_state: "S0",
        orig_pkts: 1,
        orig_ip_bytes: 40,
        resp_pkts: 0,
        resp_ip_bytes: 0,
        missed_bytes: 0,
      }),
      now,
    );
  sensor.flush(now);
  service.queue.mockReturnValue(queue);
  const request = await run("next_observation", { consumer_id: "one" });
  expect(await run("validate_observation", { request })).toEqual({ valid: true });
  const event_id = request.observation.event_id;
  expect(await run("get_observations", { consumer_id: "one" })).toMatchObject({ observations: [] });
  const evidence = await run("get_observation_evidence", { event_id });
  expect(evidence).toMatchObject({ redacted: true, destination_port: 443 });
  expect(evidence).not.toHaveProperty("uid");
});
