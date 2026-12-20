// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { api, postJson } from "../../ui/observability/services/api";
import { Atlas, atlasRoutes } from "../../ui/observability/pages/atlas/atlas";
import { buildQuery } from "../../ui/observability/pages/atlas/fleet";
import { atlasPages } from "../../ui/observability/routing/atlas-pages";
import { parseViewHash, viewGroup } from "../../ui/observability/routing/navigation";

vi.mock("../../ui/observability/services/api", () => ({ api: vi.fn(), postJson: vi.fn() }));
vi.hoisted(() => Reflect.deleteProperty(Element.prototype, "animate"));
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const status = {
  library: true,
  enabled: true,
  devices: [{ name: "sample", requirements: [] }],
  tools: [{ name: "list_interfaces", title: "Interfaces" }],
};
const settings = {
  revision: "one",
  fromFile: true,
  path: "",
  files: [],
  policy: { enabled: false, notify: [], minRisk: "WRITE", ttlMinutes: 30 },
  targets: [],
  jwt: false,
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.mocked(api).mockImplementation(async (path) => (path.endsWith("status") ? status : settings));
  vi.mocked(postJson).mockResolvedValue({ section: "manual", rows: [], offset: 0, more: false });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
async function click(text: string) {
  const button = Array.from(host.querySelectorAll("button")).find(
    (el) => el.textContent?.trim() === text,
  );
  expect(button, text).toBeDefined();
  await act(async () => button!.click());
}
test("Atlas directory links every registered page, including disabled governance controls", async () => {
  await act(async () => root.render(h(Atlas, {})));
  const links = [...host.querySelectorAll(".ax-directory a")].map((a) => a.getAttribute("href"));
  expect(links).toHaveLength(14);
  for (const view of atlasPages) {
    expect(links).toContain(`#/${view.id}`);
    expect(parseViewHash(`#/${view.id}`)).toBe(view.id);
    expect(viewGroup(view.id).id).toBe(view.group);
    await act(async () => root.render(h(atlasRoutes[view.id])));
    expect(host.querySelector(".ax-title h2")?.textContent).toBe(view.label);
    if (view.group === "governance") expect(host.textContent).toContain("Review changes");
  }
  expect(vi.mocked(postJson).mock.calls.every(([path]) => path === "/api/atlas/library")).toBe(
    true,
  );
});

test("disconnected catalog shows the connection wizard without dispatching a search", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith("status") ? { ...status, library: false } : settings,
  );
  await act(async () => root.render(h(atlasRoutes["knowledge-base"])));
  expect(host.textContent).toContain("Rosetta database");
  expect(host.querySelector(".ax-settings")).toBeNull();
  expect(host.textContent).toContain("Open Connections");
  expect(host.querySelector<HTMLButtonElement>(".at-controls button[type=submit]")?.disabled).toBe(
    true,
  );
  await act(async () => host.querySelector<HTMLButtonElement>(".at-examples button")!.click());
  await click("Connections");
  expect(host.querySelector(".ax-settings")).not.toBeNull();
  await click("Close settings");
  expect(host.querySelector(".ax-settings")).toBeNull();
  expect(postJson).not.toHaveBeenCalled();
});
test("the path builder transfers a property to command history without executing a command", async () => {
  await act(async () => root.render(h(atlasRoutes["command-explorer"])));
  await click("/ip");
  await click("address/add");
  await click("Trace history");
  const calls = vi.mocked(postJson).mock.calls;
  expect(calls.at(-1)?.[1]).toMatchObject({ section: "history", query: "/ip/address/add/address" });
  expect(calls.every(([url]) => url === "/api/atlas/library")).toBe(true);
});

test("disabled Atlas still shows the query builder and blocks reads", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith("status") ? { ...status, enabled: false } : settings,
  );
  await act(async () => root.render(h(atlasRoutes["query-builder"])));
  const read = Array.from(host.querySelectorAll("button")).find(
    (el) => el.textContent?.trim() === "Read 1",
  );
  expect(read?.disabled).toBe(true);
  expect(postJson).not.toHaveBeenCalled();
});
test("policy changes require separate review and save actions on the same revision", async () => {
  vi.mocked(postJson).mockResolvedValue({ message: "Reviewed", fromFile: true });
  await act(async () => root.render(h(atlasRoutes["approval-center"])));
  await act(async () => host.querySelector<HTMLElement>('[role="switch"]')!.click());
  await click("Review changes");
  expect(postJson).toHaveBeenCalledTimes(1);
  expect(vi.mocked(postJson).mock.calls[0][1]).toMatchObject({
    revision: "one",
    preview: true,
    action: { kind: "approvals", policy: { enabled: true } },
  });
  await click("Save changes");
  expect(vi.mocked(postJson).mock.calls[1][1]).toMatchObject({ revision: "one", preview: false });
});

test("the visual builder emits the group and sum query for a fleet read", () => {
  const query = buildQuery({
    where: [{ field: "type", op: "eq", value: "ether" }],
    aggregate: "sum",
    field: "bytes",
    select: "group, sum",
    groupBy: "port",
    direction: "desc",
    orderBy: "sum",
    limit: "1",
  });
  expect(query).toEqual({
    where: [{ field: "type", op: "eq", value: "ether" }],
    aggregate: "sum",
    field: "bytes",
    select: ["group", "sum"],
    groupBy: "port",
    direction: "desc",
    orderBy: "sum",
    limit: 1,
  });
});
