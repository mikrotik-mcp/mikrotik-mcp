import { beforeEach, expect, test, vi } from "vite-plus/test";
import { routerScriptRoutes } from "../../src/observability/router-scripts";
const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  config: { readOnly: false, dashboard: { terminal: true } },
}));
vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: mocks.run }));
vi.mock("../../src/core/runtime", () => ({
  getConfig: () => mocks.config,
  listDevices: () => ({ names: ["home"], default: "home" }),
}));
const url = new URL("http://localhost/api/router-scripts?device=home");
const post = (body: object) =>
  routerScriptRoutes(
    new Request(url, {
      method: "POST",
      headers: { origin: url.origin },
      body: JSON.stringify(body),
    }),
    url,
  );
beforeEach(() => {
  mocks.run.mockReset().mockResolvedValue("scripts-complete");
  mocks.config.readOnly = false;
});
test("rejects writes on read-only dashboards and invalid job identifiers before SSH", async () => {
  mocks.config.readOnly = true;
  expect((await post({ action: "stop", id: "*1" }))?.status).toBe(403);
  mocks.config.readOnly = false;
  expect((await post({ action: "stop", id: "*1; /quit" }))?.status).toBe(400);
  expect(mocks.run).not.toHaveBeenCalled();
});
test("round-trips multiline script source in a detail record", async () => {
  const row = { ".id": "*1", source: ":local a 2\n:put $a" };
  mocks.run.mockResolvedValue(`${JSON.stringify(row)}\nscripts-complete`);
  const detail = new URL(url);
  detail.searchParams.set("id", "*1");
  const response = await routerScriptRoutes(new Request(detail), detail);
  expect(await response?.json()).toEqual({ rows: [row] });
  expect(mocks.run.mock.calls[0]?.[0]).toContain(",source where .id=*1");
});
test.each(["scripts", "jobs", "environment"])(
  "requests supported print fields for %s",
  async (section) => {
    const request = new URL(url);
    request.searchParams.set("section", section);
    await routerScriptRoutes(new Request(request), request);
    const fields = String(mocks.run.mock.calls[0]?.[0])
      .match(/proplist=([^\]]+)/)?.[1]
      ?.split(",");
    expect(fields).toBeDefined();
    expect(fields).not.toContain(".id");
    if (section === "environment") expect(fields).toEqual(["name", "value"]);
  },
);
