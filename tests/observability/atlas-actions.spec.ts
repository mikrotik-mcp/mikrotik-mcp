import { test, expect, vi } from "vite-plus/test";
import { atlasRoutes } from "../../src/observability/atlas-routes";
const fixture = vi.hoisted(() => ({ run: vi.fn(), enabled: true }));
vi.mock("../../src/atlas/rosetta", () => ({ libraryStatus: () => ({ online: false }) }));
vi.mock("../../src/atlas/credentials", () => ({ credentialStatus: () => [] }));
vi.mock("../../src/atlas/rosetta-sync", () => ({ knowledgeUpdates: () => [] }));
vi.mock("../../src/atlas/fleet", () => ({ fleetEligible: () => true }));
vi.mock("../../src/observability/atlas-settings", () => ({
  atlasSettings: () => Response.json({ settings: true }),
}));
vi.mock("../../src/observability/routeros-routes", () => ({
  dashboardInspection: () => false,
  bindDashboardTools: () => ({ shape: () => (fixture.enabled ? {} : undefined), run: fixture.run }),
}));
vi.mock("../../src/tools", () => ({
  selectToolModules: () =>
    fixture.enabled ? [[{ name: "search_routeros_library" }, { name: "get_system_identity" }]] : [],
}));
vi.mock("../../src/core/runtime", () => ({
  getConfig: () => ({ mcp: {}, dashboard: {} }),
  listDevices: () => ({ names: ["lab"] }),
  resolveDeviceName: (name: string) => name,
}));
const send = (path: string, data?: object) => {
  const url = new URL(`http://localhost/api/atlas/${path}`);
  return atlasRoutes(
    new Request(url, { method: data ? "POST" : "GET", body: JSON.stringify(data) }),
    url,
  );
};
test("Atlas rejects unavailable actions, requires a selected device for upgrade checks and validates the result", async () => {
  fixture.enabled = false;
  expect((await send("updates"))?.status).toBe(403);
  expect((await send("library", {}))?.status).toBe(403);
  fixture.enabled = true;
  expect(await (await send("status"))?.json()).toMatchObject({
    enabled: true,
    tools: [{ name: "get_system_identity" }],
  });
  expect(await (await send("settings"))?.json()).toMatchObject({ settings: true });
  expect((await send("fleet", { tool: "unavailable" }))?.status).toBe(403);
  expect((await send("upgrade", {}))?.status).toBe(400);
  expect((await send("missing"))?.status).toBe(405);
  expect((await send("upgrade", { device: "lab" }))?.status).toBe(400);
  fixture.run.mockResolvedValueOnce({
    isError: true,
    content: [{ type: "text", text: "invalid" }],
  });
  expect(await (await send("library", {}))?.json()).toEqual({ error: "invalid" });
});
