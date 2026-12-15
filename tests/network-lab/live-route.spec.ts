import { test, expect, vi } from "vite-plus/test";
import { networkLabRead } from "../../src/observability/network-lab-routes";
import { collect } from "../../src/network-lab/live/collect";
vi.mock("../../src/network-lab/live/collect", () => ({ collect: vi.fn() }));
function send(input: unknown, origin = "http://localhost") {
  return networkLabRead(
    new Request("http://localhost/api/network-lab/read", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}
test("rejects foreign origins, arbitrary commands and missing targets before collection", async () => {
  const input = { device: "test", channel: "frame" };
  expect((await send(input, "https://other.invalid")).status).toBe(403);
  expect((await send({ ...input, command: "unexpected" })).status).toBe(400);
  expect((await send({ channel: "frame" })).status).toBe(400);
  expect(collect).not.toHaveBeenCalled();
});
test("device exceptions never reach the dashboard", async () => {
  vi.mocked(collect).mockRejectedValueOnce(new Error("private diagnostic detail"));
  const r = await send({ device: "test", channel: "frame" });
  expect(r.status).toBe(400);
  expect(await r.text()).not.toContain("private diagnostic detail");
});
