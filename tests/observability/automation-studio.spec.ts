// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { AutomationStudio } from "../../ui/observability/pages/studio/studio";

vi.mock("../../ui/observability/services/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../ui/observability/services/api")>()),
  api: async (url: string) =>
    url === "/api/devices"
      ? { devices: [{ name: "lab" }], defaultDevice: "lab" }
      : {
          recorder: {
            device: "lab",
            enabled: true,
            intervalSeconds: 60,
            samples: [20, 90, 90, 90, 20].map((cpu, i) => ({
              at: i * 60000,
              finishedAt: i * 60000 + 2,
              cpu,
              reachable: true,
              interfaces: [],
              gaps: [],
            })),
            events: [0, 1, 200].map((s, i) => ({
              id: String(i),
              at: s * 1000,
              source: "router-log",
              title: i === 2 ? "Recovered" : "Link down",
              failed: i !== 2,
            })),
          },
        },
  postOperation: vi.fn(() => {
    throw new Error("Studio previews must stay local");
  }),
}));
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
function button(label: string) {
  const b = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (el) => el.textContent?.trim() === label || el.getAttribute("aria-label") === label,
  );
  if (!b) throw new Error(`Missing button ${label}`);
  return b;
}
async function click(label: string) {
  await act(async () => button(label).click());
  await act(async () => vi.advanceTimersByTimeAsync(1).then(() => {}));
}
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(AutomationStudio)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  host.remove();
  vi.unstubAllGlobals();
});

test("outage edits update the route, survive tab switches and never authorize CHR execution", async () => {
  const route = () => host.querySelector(".lab-hops")?.textContent;
  expect(route()).toContain("nl3");
  await act(async () => {
    host
      .querySelector('[aria-label="Toggle nl2 · down"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(route()).toContain("nl2");
  await click("Topology JSON");
  expect(host.querySelector(".studio-json pre span")).toBeTruthy();
  await click("Address space");
  expect(host.querySelectorAll('.address-matrix [data-used="true"]')).toHaveLength(65);
  await click("10.20.0.192/26");
  expect(host.querySelector(".address-matrix i:last-child")?.getAttribute("data-selected")).toBe(
    "true",
  );
  await click("Failure lab");
  expect(route()).toContain("nl2");
  expect(button("Run isolated lab").disabled).toBe(true);
});

test("replay inspects the triggering sample and correlates retained events", async () => {
  await click("Workflows");
  expect(host.querySelector(".loom-decision")?.getAttribute("data-result")).toBe("idle");
  await click("Next trigger →");
  expect(host.querySelector(".loom-decision")?.getAttribute("data-result")).toBe("fire");
  await click("Expectations");
  expect(host.querySelector(".expectation")?.getAttribute("data-state")).toBe("pass");
  await act(async () =>
    host
      .querySelector(".expectation")!
      .closest("section")!
      .querySelector<HTMLButtonElement>('[aria-label="Previous sample"]')!
      .click(),
  );
  expect(host.querySelector(".expectation")?.getAttribute("data-state")).toBe("violation");
  await click("Incident score");
  expect(host.querySelectorAll(".incident-bars button")).toHaveLength(2);
  await click("← Earlier");
  expect(host.querySelectorAll(".incident-list li")).toHaveLength(2);
});

test("the parser renders highlighted JSON and both filters have distinct code editors", async () => {
  await click("Parse output");
  await click("JSON");
  expect(host.querySelector(".studio-card pre span")).toBeTruthy();
  await click("Filter impact");
  const editors = [...host.querySelectorAll(".cm-content")];
  expect(editors.map((node) => node.getAttribute("aria-label"))).toEqual([
    "RouterOS text",
    "Current filter",
    "Proposed filter",
  ]);
  expect(new Set(editors.map((node) => node.id)).size).toBe(3);
  await click("Trace both filters →");
  expect(host.querySelector(".studio-verdicts")?.textContent).toContain("1 changed cell");
});

test("numbered print output keeps every character and highlights individual RouterOS tokens", async () => {
  const { loadHighlighter, staticSpans } =
    await import("../../ui/observability/pages/terminal/terminal-highlight");
  await loadHighlighter();
  const source =
    "0 R name=ether1 mtu=1500 type=ether\n  DAc dst-address=192.0.2.0/24 gateway=ether1\n/interface print detail";
  const lines = staticSpans(source);
  expect(lines.map((line) => line.map((t) => t.text).join("")).join("\n")).toBe(source);
  for (const [text, kind] of [
    ["R", "keyword"],
    ["name", "argument"],
    ["1500", "number"],
    ["ether1", "string"],
    ["DAc", "keyword"],
    ["/interface", "path"],
  ]) {
    expect(lines.flat().find((t) => t.text === text)?.color).toBe(`var(--term-syn-${kind})`);
  }
});
test("field map samples source rows and updates the query and preview together", async () => {
  await click("Parse output");
  expect(button("Include name").textContent).toContain("ether1");
  await click("Next input row");
  expect(button("Include name").textContent).toContain("ether2");
  await click("Include type");
  expect(host.querySelectorAll(".extract-wires [data-on=true]")).toHaveLength(3);
  const template = () =>
    JSON.parse(host.querySelector<HTMLTextAreaElement>(".extract textarea")!.value);
  expect(template().select).toEqual(["name", "mtu", "type"]);
  await click("Include name");
  await click("Include mtu");
  expect(button("Include type").disabled).toBe(true);
  await click("JSON");
  expect(host.querySelector(".extract-board pre")?.textContent).toContain("wireguard");
  await click("Load example");
  expect(template().select).toEqual(["name", "mtu"]);
  await click("Undo load example");
  expect(template().select).toEqual(["type"]);
});
