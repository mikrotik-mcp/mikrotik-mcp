// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { FeedbackView } from "../../ui/observability/feedback";
import { api, postJson } from "../../ui/observability/api";

vi.mock("../../ui/observability/api", () => ({
  api: vi.fn(),
  postJson: vi.fn(),
  deleteJson: vi.fn(),
  withToken: (url: string) => url,
}));
vi.mock("../../ui/observability/toast-action", () => ({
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
    topOperations: [],
    byImpact: {},
    byKind: {},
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
test("feedback starts on the adaptive board, keeps four drop targets and can switch to the queue", async () => {
  expect(host.querySelector(".fb-board")?.getAttribute("data-focus")).toBe("true");
  expect(host.querySelectorAll(".fb-lane")).toHaveLength(4);
  expect(lane("open").querySelectorAll(".fb-card")).toHaveLength(2);
  expect(host.querySelectorAll('[data-slot="copy-button"]')).toHaveLength(2);
  const queue = [...host.querySelectorAll("button")].find(
    (el) => el.textContent?.trim() === "Queue",
  )!;
  await act(async () => queue.click());
  expect(host.querySelector(".feedback-queue")).toBeTruthy();
  expect(host.querySelector(".fb-board")).toBeNull();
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
