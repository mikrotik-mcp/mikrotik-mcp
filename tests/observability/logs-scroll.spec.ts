// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vite-plus/test";
import { LogsView } from "../../ui/observability/logs";

vi.mock("../../ui/observability/api", () => ({
  api: async () => ({ routers: ["edge", "branch"], defaultRouter: "edge" }),
  withToken: (path: string) => path,
}));
vi.mock("../../ui/observability/logs-lib", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../ui/observability/logs-lib")>()),
  followLogs: (_connect: unknown, receive: (snapshot: unknown) => void) => {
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
