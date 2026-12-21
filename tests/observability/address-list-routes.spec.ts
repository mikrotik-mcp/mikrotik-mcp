import { expect, test, vi, beforeEach } from "vite-plus/test";
import { addressListRoutes } from "../../src/observability/address-list-routes";
import { Cmd } from "../../src/core/routeros";
const mocks = vi.hoisted(() => ({ run: vi.fn(), rows: vi.fn(), config: { readOnly: false } }));
vi.mock("../../src/core/runtime", () => ({
  getConfig: () => mocks.config,
  listDevices: () => ({ names: ["home", "office"], default: "home" }),
}));
vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: mocks.run }));
vi.mock("../../src/observability/site-address-lists", () => ({
  readAddressListRows: mocks.rows,
  invalidateAddressLists: vi.fn(),
}));
const url = new URL("http://localhost/api/address-lists?device=home&family=4");
function post(body: object, origin = url.origin) {
  return addressListRoutes(
    new Request(url, { method: "POST", headers: { origin }, body: JSON.stringify(body) }),
    url,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.readOnly = false;
  mocks.run.mockResolvedValue("entry-saved");
});
test("writes edited fields and escaped comment to the selected router", async () => {
  const comment = 'test "$field"; example';
  const response = await post({
    action: "edit",
    id: "*AB",
    list: "demo",
    address: "10.1.0.0/16",
    comment,
    disabled: false,
  });
  expect(response?.status).toBe(200);
  expect(mocks.run.mock.calls[0][0]).toContain(
    new Cmd("/ip firewall address-list set")
      .raw("*AB")
      .set("list", "demo")
      .set("address", "10.1.0.0/16")
      .set("comment", comment)
      .bool("disabled", false)
      .build(),
  );
  expect(mocks.run.mock.calls[0][1].device).toBe("home");
});
test("denies cross-origin and read-only writes", async () => {
  expect((await post({ action: "delete", id: "*1" }, "https://elsewhere.test"))?.status).toBe(403);
  mocks.config.readOnly = true;
  expect((await post({ action: "delete", id: "*1" }))?.status).toBe(403);
  expect(mocks.run).not.toHaveBeenCalled();
});
test("copies selected named lists with comments and skips dynamic and duplicate rows", async () => {
  const a = { list: "A", address: "1.1.1.1", comment: "cloud", disabled: "true" };
  const b = { list: "B", address: "2.2.2.2", comment: "another" };
  mocks.rows
    .mockResolvedValueOnce([a, b, { ...a, address: "3.3.3.3", dynamic: true }, { ...a, list: "C" }])
    .mockResolvedValueOnce([b]);
  mocks.run.mockResolvedValue("copy-complete");
  const r = await post({ action: "copy", target: "office", lists: ["A", "B"] });
  expect((await r?.json()).message).toContain("Copied 1 entries");
  expect(mocks.run.mock.calls[0][0]).toContain("comment=cloud disabled=yes");
  expect(mocks.run.mock.calls[0][1].device).toBe("office");
});

test.each(["enable", "disable", "delete"] as const)(
  "runs %s against the requested IPv6 entry",
  async (action) => {
    const endpoint = new URL(url);
    endpoint.searchParams.set("family", "6");
    const response = await addressListRoutes(
      new Request(endpoint, { method: "POST", body: JSON.stringify({ action, id: "*2" }) }),
      endpoint,
    );
    expect(response?.status).toBe(200);
    expect(mocks.run.mock.calls[0][0]).toContain(
      `/ipv6 firewall address-list ${action === "delete" ? "remove" : action} *2`,
    );
  },
);
test("reports router-side add failure rather than acknowledging an unsaved entry", async () => {
  mocks.run.mockResolvedValue("failure: already have such entry");
  const response = await post({
    action: "add",
    address: "192.0.2.3",
    list: "test",
    comment: "example",
    disabled: false,
  });
  expect(response?.status).toBe(502);
  expect((await response?.json()).error).toContain("already have such entry");
});
test("can explicitly copy dynamic addresses with remaining timeout", async () => {
  mocks.rows
    .mockResolvedValueOnce([
      { list: "leases", address: "10.0.0.2", dynamic: true, timeout: "3m", comment: "session" },
    ])
    .mockResolvedValueOnce([]);
  mocks.run.mockResolvedValue("copy-complete");
  const r = await post({
    action: "copy",
    target: "office",
    lists: ["leases"],
    includeDynamic: true,
  });
  expect((await r?.json()).message).toContain("Copied 1 entries");
  expect(mocks.run.mock.calls[0][0]).toContain("timeout=3m");
});
test("lists router choices and validates router, family, method and destination", async () => {
  const get = (search: string) => {
    const u = new URL(url);
    u.search = search;
    return addressListRoutes(new Request(u), u);
  };
  expect(await (await get(""))?.json()).toMatchObject({ names: ["home", "office"] });
  mocks.rows.mockResolvedValueOnce([]);
  expect(await (await get("?device=home"))?.json()).toEqual({ rows: [] });
  expect((await get("?device=home&family=7"))?.status).toBe(400);
  expect((await addressListRoutes(new Request(url, { method: "DELETE" }), url))?.status).toBe(405);
  expect((await post({ action: "copy", target: "home", lists: ["A"] }))?.status).toBe(400);
  expect((await post({ action: "unknown" }))?.status).toBe(400);
  expect(mocks.run).not.toHaveBeenCalled();
});
test("large lists are copied in confirmed batches only", async () => {
  const copy = { action: "copy", target: "office", lists: ["A"] };
  const rows = Array.from({ length: 120 }, (_, i) => ({ list: "A", address: `192.0.2.${i}` }));
  mocks.rows.mockResolvedValueOnce(rows).mockResolvedValueOnce([]);
  mocks.run.mockResolvedValue("copy-complete");
  expect((await post(copy))?.status).toBe(200);
  expect(mocks.run.mock.calls.length).toBeGreaterThan(1);
  mocks.rows.mockResolvedValueOnce(rows).mockResolvedValueOnce([]);
  mocks.run.mockResolvedValueOnce("partial");
  expect((await post(copy))?.status).toBe(502);
  mocks.rows.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  expect((await post(copy))?.status).toBe(200);
  mocks.rows.mockRejectedValueOnce("offline");
  expect((await post(copy))?.status).toBe(502);
});
