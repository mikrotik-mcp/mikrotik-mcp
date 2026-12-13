// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vite-plus/test";
import { LogsView } from "../../ui/observability/logs";

let push: (snapshot: unknown) => void;
vi.mock("../../ui/observability/api", () => ({
  api: async () => ({ routers: ["edge", "branch"], defaultRouter: "edge" }),
  withToken: (path: string) => path,
}));
vi.mock("../../ui/observability/logs-lib", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../ui/observability/logs-lib")>()),
  followLogs: (_connect: unknown, receive: (snapshot: unknown) => void) => {
    push = receive;
    receive({
      type: "snapshot",
      total: 1,
      rows: [
        { id: "*1", time: "12:00:00", timestamp: Date.now(), topics: ["info"], message: "Link up" },
      ],
    });
    return () => {};
  },
}));

test("messages, router traces and source choices have independent shadcn viewports", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(LogsView)));
    const viewport = (label: string) =>
      host.querySelector<HTMLElement>(
        `[data-slot="scroll-area"] > [data-slot="scroll-area-viewport"][aria-label="${label}"]`,
      );
    const messages = viewport("Router messages");
    expect(messages?.tabIndex).toBe(0);
    expect(messages?.querySelector(".monitor-thead")).toBeTruthy();
    expect(messages?.querySelector(".log-item")?.textContent).toContain("Link up");
    expect(viewport("Router traces")?.textContent).toContain("edge");
    expect(viewport("Available routers")?.textContent).toContain("branch");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test.each([true, false])(
  "arrival cues respect reduced motion (%s) and skip replays",
  async (reduced) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const targets: Element[] = [];
    const animate = vi.spyOn(Element.prototype, "animate").mockImplementation(function (
      this: Element,
    ) {
      targets.push(this);
      return new Animation();
    });
    const bounds = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        return this.classList.contains("log-item")
          ? new DOMRect(0, 40, 640, 40)
          : new DOMRect(0, 0, 640, 340);
      });
    vi.stubGlobal("matchMedia", () => ({
      matches: reduced,
      addEventListener() {},
      removeEventListener() {},
    }));
    try {
      await act(async () => root.render(createElement(LogsView)));
      const signals = () => targets.filter((el) => el.matches(".lt-arrival, .log-arrival"));
      expect(signals()).toHaveLength(0);
      const frame = {
        type: "append",
        total: 2,
        rows: [
          {
            id: "*2",
            topics: ["info"],
            timestamp: Date.now(),
            time: "12:00:02",
            message: "New link",
          },
        ],
      };
      await act(async () => push(frame));
      expect(signals()).toHaveLength(2);
      expect(host.querySelector(".lt-arrival")?.getAttribute("data-count")).toBe("+1");
      expect(targets.some((el) => el.matches(".lt-arrival i"))).toBe(!reduced);
      expect(targets.some((el) => el.matches(".log-arrival i"))).toBe(!reduced);
      targets.length = 0;
      await act(async () => push(frame));
      await act(async () => push({ ...frame, type: "snapshot" }));
      expect(signals()).toHaveLength(0);
    } finally {
      await act(async () => root.unmount());
      host.remove();
      animate.mockRestore();
      bounds.mockRestore();
      vi.unstubAllGlobals();
    }
  },
);
