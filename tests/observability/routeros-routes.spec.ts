import { beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import { routerosRoutes } from "../../src/observability/routeros-routes";

const command = vi.hoisted(() => vi.fn());
vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: command }));
function configure(settings: Record<string, unknown> = {}) {
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { lab: {}, other: {}, off: { disabled: true } },
      defaultDevice: "other",
      ...settings,
    }),
  );
}
beforeEach(() => {
  command.mockReset();
  configure();
});
const menu = "/interface/dot1x/server/active";
const read = { device: "lab", tool: "read_routeros_table", args: { menu } };
async function call(body?: unknown, origin = "https://lab.invalid") {
  const url = new URL(body ? "/api/routeros/run" : "/api/routeros/catalog", "https://lab.invalid");
  const request = new Request(
    url,
    body
      ? {
          method: "POST",
          body: JSON.stringify(body),
          headers: { "content-type": "application/json", origin },
        }
      : {},
  );
  const res = await routerosRoutes(request, url);
  return { status: res.status, ...(await res.json()) };
}
test("a registered snapshot targets the selected router, projects fields and supplies its audit ID", async () => {
  configure({ readOnly: true });
  const catalog = await call();
  expect(catalog.routers).toEqual(["lab", "other"]);
  expect(catalog.tables).toContain("/ip/proxy/cache-contents");
  command.mockResolvedValue(
    JSON.stringify({ total: 1, rows: [{ ".id": "*8", interface: "ether1", password: "secret" }] }),
  );
  const result = await call(read);
  expect(result).toMatchObject({ status: 200, callId: expect.any(String) });
  expect(JSON.parse(result.text).rows).toEqual([{ ".id": "*8", interface: "ether1" }]);
  expect(command.mock.calls[0]?.[1].device).toBe("lab");
});
test("singleton snapshots omit unrelated properties", async () => {
  command.mockResolvedValue(JSON.stringify({ "time-zone": "+03:30", private: "secret" }));
  const result = await call({
    ...read,
    tool: "read_routeros_settings",
    args: { menu: "/system/clock/manual" },
  });
  expect(JSON.parse(result.text).values).toEqual({ "time-zone": "+03:30" });
});
test("reject disabled modules, unlisted tools, invalid targets, oversized input and unsafe origins before I/O", async () => {
  for (const patch of [
    { device: "off" },
    { device: "missing" },
    { tool: "run_routeros_command" },
    { tool: "invoke_tool" },
    { args: { menu, device: "other" } },
    { args: { menu, limit: 101 } },
    { args: { menu: "/system/script" } },
  ]) {
    expect((await call({ ...read, ...patch })).status).toBeGreaterThanOrEqual(400);
  }
  expect((await call(read, "https://other.invalid")).status).toBe(403);
  expect((await call({ ...read, args: { menu: "a".repeat(66000) } })).status).toBe(413);
  configure({ tools: { disabledModules: ["routeros-inventory"] } });
  expect((await call()).tables).toEqual([]);
  expect((await call(read)).status).toBe(403);
  expect(command).not.toHaveBeenCalled();
});

test("exposes enabled inspection forms and keeps file previews under dashboard.files", async () => {
  configure({ dashboard: { files: false }, readOnly: true });
  const catalog = await call();
  expect(catalog.operations).toHaveLength(15);
  expect(catalog.operations.every((item: { risk: string }) => item.risk === "READ")).toBe(true);
  expect(
    (await call({ ...read, tool: "preview_router_file", args: { mode: "tree" } })).status,
  ).toBe(403);
  const url = new URL("https://lab.invalid/api/routeros/schema?tool=inspect_routeros_command");
  const response = await routerosRoutes(new Request(url), url);
  expect((await response.json()).properties.path.type).toBe("string");
  command.mockResolvedValue("dns");
  const result = await call({ ...read, tool: "inspect_routeros_command", args: { path: "/ip" } });
  expect(result.text).toContain("dns");
  expect(command.mock.calls[0]?.[0]).toContain("request=child");
});
