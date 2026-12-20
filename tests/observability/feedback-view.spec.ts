// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { FeedbackView } from "../../ui/observability/pages/feedback/feedback";
import { api, postJson } from "../../ui/observability/services/api";

vi.mock("../../ui/observability/services/api", () => ({
  api: vi.fn(),
  postJson: vi.fn(),
  deleteJson: vi.fn(),
  withToken: (url: string) => url,
}));
vi.mock("../../ui/observability/lib/toast-action", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.hoisted(() => Reflect.deleteProperty(Element.prototype, "animate"));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
function issue(id: number) {
  return {
    id,
    status: "open",
    title: `Report ${id}`,
    detail: "An issue with the test tool",
    operation: "get_system_clock",
    kind: "bug",
    impact: "friction",
    tags: [],
    occurrences: 1,
    reopenedCount: 0,
    firstSeenAt: 1,
    lastSeenAt: 1,
  };
}
const page = {
  items: [issue(1), issue(2)],
  total: 2,
  limit: 100,
  offset: 0,
  summary: {
    openIssues: 2,
    inProgressIssues: 0,
    wontFixIssues: 0,
    resolvedIssues: 0,
    blockersOpen: 0,
    totalOccurrences: 2,
    totalIssues: 2,
    topOperations: [{ operation: "get_system_clock", issues: 2, occurrences: 2 }],
    byImpact: { friction: 2 },
    byKind: { bug: 2 },
    repeatOccurrencesSaved: 0,
  },
};
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(api).mockResolvedValue(page);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(h(FeedbackView)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const lane = (status: string) =>
  host.querySelector<HTMLElement>(`.fb-lane[data-status="${status}"]`)!;
async function drag(card: Element, target: Element) {
  const dataTransfer = new DataTransfer();
  for (const [name, node] of [
    ["dragstart", card],
    ["dragover", target],
    ["drop", target],
  ] as const) {
    const ev = Object.assign(new Event(name, { bubbles: true, cancelable: true }), {
      dataTransfer,
    });
    await act(async () => {
      node.dispatchEvent(ev);
    });
  }
}
test("feedback only offers the adaptive board with four drop targets", async () => {
  expect(host.querySelector(".fb-board")?.getAttribute("data-focus")).toBe("true");
  expect(host.querySelectorAll(".fb-lane")).toHaveLength(4);
  expect(lane("open").querySelectorAll(".fb-card")).toHaveLength(2);
  expect(host.querySelectorAll('[data-slot="copy-button"]')).toHaveLength(2);
  expect(host.querySelector(".feedback-queue")).toBeNull();
  expect(host.textContent).not.toContain("Queue");
  expect(host.querySelector('[aria-label="View mode"]')).toBeNull();
  expect(vi.mocked(api).mock.calls[0]?.[0]).toContain("status=all");
});
test("report mix filters the board without changing the global totals", async () => {
  const bug = host.querySelector<HTMLButtonElement>(".fb-legend [data-group=bug]")!;
  vi.mocked(api).mockResolvedValue({ ...page, items: [], total: 0 });
  await act(async () => bug.click());
  expect(vi.mocked(api).mock.calls.at(-1)?.[0]).toContain("kind=bug");
  expect(bug.getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector(".fb-outcomes dd")?.textContent).toBe("2");
  await act(async () => bug.click());
  expect(vi.mocked(api).mock.calls.at(-1)?.[0]).not.toContain("kind=");
  expect(bug.getAttribute("aria-pressed")).toBe("false");
});
test("the breakdown toggles on mobile and supports impact and operation filters", async () => {
  const toggle = host.querySelector<HTMLButtonElement>(".fb-stats-toggle")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  await act(async () =>
    host.querySelectorAll<HTMLButtonElement>('.fb-breakdown [role="radio"]')[1]!.click(),
  );
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".fb-legend [data-group=friction]")!.click(),
  );
  await act(async () => host.querySelector<HTMLButtonElement>(".fb-ranking button")!.click());
  const url = vi.mocked(api).mock.calls.at(-1)?.[0];
  expect(url).toContain("impact=friction");
  expect(url).toContain("operation=get_system_clock");
  const clear = [...host.querySelectorAll("button")].find(
    (el) => el.textContent?.trim() === "Clear filters",
  )!;
  await act(async () => clear.click());
  expect(vi.mocked(api).mock.calls.at(-1)?.[0]).not.toMatch(/impact=|operation=/);
});
test("dropping a selection in Resolved requests a single batch with memory sync", async () => {
  vi.mocked(postJson).mockResolvedValue({ ok: true, updatedCount: 2 });
  await act(async () =>
    lane("open").querySelector<HTMLElement>('[aria-label="Select all in Open"]')!.click(),
  );
  await drag(lane("open").querySelector(".fb-card")!, lane("resolved"));
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/feedback/batch", {
    ids: [1, 2],
    action: "update",
    patch: { status: "resolved", sync_to_memory: true },
  });
});
test("same-column and external drops do nothing, and a rejected move leaves the original reports", async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response("Unavailable", { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
  const card = lane("open").querySelector(".fb-card")!;
  await drag(card, lane("open"));
  await act(async () => {
    lane("resolved").dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
  });
  expect(fetcher).not.toHaveBeenCalled();
  await drag(card, lane("in_progress"));
  expect(fetcher).toHaveBeenCalledWith(
    "/api/feedback/1",
    expect.objectContaining({ method: "PATCH" }),
  );
  expect(lane("open").querySelectorAll(".fb-card")).toHaveLength(2);
  expect(lane("in_progress").querySelector(".fb-card")).toBeNull();
});

test("router filter remains available on a page of unscoped reports", async () => {
  const devices = {
    server: "test",
    defaultDevice: "edge",
    devices: [{ name: "edge" }, { name: "retired", disabled: true }],
  } as import("../../ui/observability/types").DevicesPayload;
  await act(async () => root.render(h(FeedbackView, { devices })));
  await act(async () => host.querySelector<HTMLButtonElement>(".feedback-filter-toggle")!.click());
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Router"]')!.click(),
  );
  expect(document.body.textContent).toContain("edge");
  expect(document.body.textContent).not.toContain("retired");
});

test("feedback renders inline cards and rich details while preserving editable Markdown", async () => {
  const report = {
    ...issue(25),
    title: "**update_ovpn_server** lacks `IPv6` flags",
    detail:
      "- **First**\n- [Docs](https://example.org) ![alt](https://example.org/pixel)\n\n<script>unsafe()</script>",
    expected: "*Enabled*",
    suggestedFix: "```sh\nprint\n```",
    resolutionNote: "Use **both** flags",
    workaround: "~~old~~",
    actualError: "**raw**",
  };
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/api/feedback/25"
      ? {
          issue: report,
          occurrences: [
            { id: 1, ts: 1, source: "mcp", detail: "**Found**", workaround: "`fallback`" },
          ],
          similar: [],
        }
      : { ...page, items: [report] },
  );
  await act(async () => root.render(h(FeedbackView, { key: "markdown" })));
  const card = host.querySelector(".fb-card")!;
  const open = card.querySelector<HTMLButtonElement>("button.text-left")!;
  expect(open.querySelector("strong strong")?.textContent).toBe("update_ovpn_server");
  expect(open.querySelector("code")?.textContent).toBe("IPv6");
  expect(open.querySelector("a,img,script,p,ul")).toBeNull();
  expect(card.querySelector(".fb-answer span strong")?.textContent).toBe("both");
  await act(async () => open.click());
  const drawer = document.querySelector('[aria-label="Feedback details: #25"]')!;
  expect(drawer.querySelector("h2 strong")?.textContent).toBe("update_ovpn_server");
  expect(drawer.querySelectorAll(".sc-markdown li")).toHaveLength(2);
  expect(drawer.querySelector(".sc-markdown a")?.getAttribute("rel")).toContain("noopener");
  expect(drawer.querySelector(".sc-markdown img, .sc-markdown script")).toBeNull();
  expect(drawer.querySelector("em")?.textContent).toBe("Enabled");
  expect(drawer.querySelector("pre code")?.textContent?.trim()).toBe("print");
  expect(drawer.querySelector("del")?.textContent).toBe("old");
  expect(drawer.textContent).toContain("**raw**");
  await act(async () =>
    drawer
      .querySelector<HTMLButtonElement>('[aria-label="Edit Operator resolution note"]')!
      .click(),
  );
  expect(
    drawer.querySelector<HTMLTextAreaElement>('textarea[aria-label="Operator resolution note"]')
      ?.value,
  ).toBe(report.resolutionNote);
  await act(async () =>
    Array.from(drawer.querySelectorAll<HTMLElement>('[role="tab"]'))
      .find((el) => el.textContent?.includes("Sightings"))!
      .click(),
  );
  expect(drawer.querySelector(".sc-markdown strong")?.textContent).toBe("Found");
  expect(drawer.querySelector(".sc-markdown code")?.textContent).toBe("fallback");
  expect(postJson).not.toHaveBeenCalled();
});
