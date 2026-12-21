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
vi.mock("../../src/observability/script-versions", () => ({
  observeScript: (_path: string, _device: string, _key: string, row: object) => [
    { revision: 4, ...row },
  ],
}));
vi.mock("../../src/observability/recorder", () => ({ recordToolCall: vi.fn() }));
const script = {
  name: "audit",
  source: ":put 42",
  policy: "read",
  comment: "lab",
  skipPermissions: false,
};
const result = (row: object) => `${JSON.stringify(row)}\nscripts-complete`;
const read = async (search: string) => {
  const u = new URL(url);
  u.search = search;
  return routerScriptRoutes(new Request(u), u);
};
test("history needs a complete record and normalizes array policies", async () => {
  expect(await (await read(""))?.json()).toMatchObject({ names: ["home"] });
  expect((await read("?device=other"))?.status).toBe(400);
  expect((await routerScriptRoutes(new Request(url, { method: "PUT" }), url))?.status).toBe(405);
  const query = "?device=home&id=*a&history";
  for (const output of [
    "failure: denied",
    "failure: {",
    "partial",
    result({ source: "x" }),
    result({}),
  ]) {
    mocks.run.mockResolvedValueOnce(output);
    expect((await read(query))?.status).toBe(502);
  }
  mocks.run.mockResolvedValueOnce(result({ name: "x", source: "y", policy: ["read", "test"] }));
  expect(await (await read(query))?.json()).toMatchObject({
    versions: [{ revision: 4, policy: "read,test", comment: "" }],
  });
  mocks.config.dashboard.terminal = false;
  try {
    expect((await read(query))?.status).toBe(403);
  } finally {
    mocks.config.dashboard.terminal = true;
  }
});
test("creation and edits require both router confirmation and a readable revision", async () => {
  const edit = { action: "edit", id: "*a", ...script };
  expect((await post(edit))?.status).toBe(404);
  mocks.run.mockResolvedValueOnce(result(script));
  expect((await post({ ...edit, baseRevision: 1 }))?.status).toBe(409);
  mocks.run
    .mockResolvedValueOnce(result(script))
    .mockResolvedValueOnce("scripts-complete")
    .mockResolvedValueOnce(result(script));
  expect((await post({ ...edit, baseRevision: 4 }))?.status).toBe(200);
  for (const policy of ["", "read"]) {
    mocks.run
      .mockResolvedValueOnce("*a\nscripts-complete")
      .mockResolvedValueOnce(result({ name: "x", source: "y" }));
    expect((await post({ ...script, action: "create", policy }))?.status).toBe(200);
  }
  mocks.run.mockResolvedValueOnce("*a\nscripts-complete");
  expect((await post({ ...script, action: "create", preservePolicy: true }))?.status).toBe(502);
});
test.each([
  ["launch", ":execute"],
  ["run", "script run"],
  ["stop", "job remove"],
  ["delete", "script remove"],
  ["unset", "environment remove"],
  ["variable", ":global"],
  ["set-variable", "environment set"],
])("dispatches %s through the expected command", async (action, cmd) => {
  expect(await (await post({ action, id: "*a", name: "value", value: "abc" }))?.json()).toEqual({
    message: "Completed",
  });
  expect(mocks.run.mock.calls[0]?.[0]).toContain(cmd);
});
test("errors cannot be mistaken for a successful deletion", async () => {
  for (const output of ["failure: denied\nscripts-complete", "missing"]) {
    mocks.run.mockResolvedValueOnce(output);
    expect((await post({ action: "delete", id: "*1" }))?.status).toBe(502);
  }
  mocks.run.mockRejectedValueOnce("no response");
  expect(await (await post({ action: "run", id: "*2" }))?.json()).toEqual({
    error: "Router operation failed",
  });
});
