import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { expect, it, vi, afterEach } from "vite-plus/test";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import { recordToolCall } from "../src/observability/recorder";
import { veyrRoute } from "../src/veyr/http";
import { health, queueFor } from "../src/veyr/service";
import { manifest } from "../src/veyr/protocol";

vi.mock("node:os", { spy: true });
vi.mock("../src/observability/recorder", () => ({ recordToolCall: vi.fn() }));
vi.mock("../src/flows/collector", () => ({
  getFlowCollector: () => ({
    subscribe: () => () => {},
    stats: () => ({
      exporterHealth: [{ exporter: "192.0.2.1", version: 10, domain: 1, records: 9 }],
    }),
  }),
}));
const original = getConfig();
const config = {
  devices: { lab: { host: "192.0.2.1" }, other: { host: "192.0.2.2" } },
  defaultDevice: "lab",
};
let home: string | undefined;
afterEach(() => {
  setConfig(original);
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (home) rmSync(home, { recursive: true, force: true });
  home = undefined;
});
function request(path: string, query = "", reveal = false, expires = Infinity, init?: RequestInit) {
  const url = new URL(`http://localhost/api/veyr/${path}?device=lab&${query}`);
  return veyrRoute(new Request(url, init), url, reveal, expires);
}
it("rejects unknown devices and distinguishes disabled sensors from unknown routes", async () => {
  setConfig(MikrotikConfigSchema.parse(config));
  expect(request("health", "", false, Infinity, { method: "POST" }).status).toBe(405);
  expect(request("unknown").status).toBe(404);
  expect(await request("observations").json()).toEqual({ reason: "DISABLED" });
  expect(request("observations").status).toBe(503);
  const url = new URL("http://localhost/api/veyr/health?device=missing");
  expect(veyrRoute(new Request(url), url).status).toBe(403);
  expect(await request("devices").json()).toMatchObject([{ device: "lab" }, { device: "other" }]);
  expect(await request("schema").json()).toEqual(manifest);
  expect(await request("capabilities").json()).toHaveProperty("capabilities");
  expect(request("stats", "window_ms=0").status).toBe(400);
});
async function sensor() {
  home = mkdtempSync(join(os.tmpdir(), "veyr-test-"));
  vi.mocked(os.homedir).mockReturnValue(home);
  const dir = join(home, ".mikrotik-mcp", "veyr");
  mkdirSync(dir, { recursive: true });
  const now = Date.now() - 100;
  const lines = [now - 602000, now].map((ts) =>
    JSON.stringify({
      uid: String(ts),
      ts: ts / 1000,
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
  );
  writeFileSync(join(dir, "a.jsonl"), `${lines.join("\n")}\n`, { mode: 0o600 });
  setConfig(
    MikrotikConfigSchema.parse({
      ...config,
      veyr: {
        enabled: true,
        watermarkMs: 0,
        streamClients: 1,
        sensors: [{ device: "lab", domain: "a" }],
        exporters: [{ device: "lab", address: "192.0.2.1", version: 10, domain: 1 }],
      },
    }),
  );
  await vi.waitFor(() => expect(health("lab").reason).toBe("OBSERVATION_AVAILABLE"));
  return queueFor("lab")!.entries[0]!.cursor;
}
it("separates protocol data from short-lived IP evidence and redacts both audit outcomes", async () => {
  const id = await sensor();
  expect(health("other").reason).toBe("NO_SENSOR");
  expect(await request("health").json()).toMatchObject({
    depth: 1,
    exporters: [{ status: "PARTIAL_FLOW", unsupported: 9 }],
  });
  expect(await request("stats").json()).toMatchObject({ sample: { evidence_samples: 1 } });
  expect(request("observations", "limit=101").status).toBe(400);
  expect(request("observations", "feature_version=unknown").status).toBe(400);
  const rows = await request("observations").text();
  expect(rows).toContain(id);
  expect(rows).not.toContain("192.0.2.1");
  const path = `observations/${id}/evidence`;
  expect(request(path).status).toBe(403);
  expect(await request(path, "", true).json()).toMatchObject({
    event_id: id,
    source_ip: "192.0.2.1",
    destination_ip: "198.51.100.1",
  });
  expect(vi.mocked(recordToolCall).mock.calls.map(([r]) => [r.isError, r.output])).toEqual([
    [true, "[redacted]"],
    [false, "[redacted]"],
  ]);
  queueFor("lab")!.prune(Date.now() + 31000);
  expect(request(path, "", true).status).toBe(404);
});
it("resumes SSE after the last ID, releases expired clients and stops on reconfiguration", async () => {
  const id = await sensor();
  vi.useFakeTimers();
  const stream = request("stream", "", false, Date.now() + 100, {
    headers: { "Last-Event-ID": id },
  });
  const reader = stream.body!.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  expect(await read()).toContain("connected");
  expect(request("stream").status).toBe(429);
  await vi.advanceTimersByTimeAsync(110);
  expect((await reader.read()).done).toBe(true);
  const second = request("stream").body!.getReader();
  await second.read();
  await vi.advanceTimersByTimeAsync(10);
  expect(new TextDecoder().decode((await second.read()).value)).toContain(
    `id: ${id}\nevent: observation`,
  );
  setConfig(MikrotikConfigSchema.parse(config));
  await vi.advanceTimersByTimeAsync(10);
  expect((await second.read()).done).toBe(true);
});
