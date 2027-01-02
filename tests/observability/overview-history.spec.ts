// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { expect, test, vi } from "vite-plus/test";
import { createDashboardRouter } from "../../ui/observability/routing/router";

vi.mock("../../ui/observability/app/dashboard-layout", async () => ({
  DashboardLayout: (await import("@tanstack/react-router")).Outlet,
}));
vi.mock("../../ui/observability/hooks/use-dashboard", () => ({
  useDashboard: () => ({
    windowMs: 900_000,
    topology: { nodes: [{ id: "studio-id", kind: "neighbor", label: "Studio", ip: "192.0.2.1" }] },
  }),
}));
vi.mock("../../ui/observability/pages/flows/flows", () => ({
  FlowsView: () => "All flows",
  ScopedFlows: () => "Filtered flows",
}));
vi.mock("../../ui/observability/pages/feed/feed-page", () => ({
  FeedRoute: () => "Live Feed",
}));
vi.mock("../../ui/observability/pages/overview/overview", () => ({
  OverviewView: ({
    selectedId,
    onSelect,
    onShowFlows,
    onShowCalls,
  }: {
    selectedId: string | null;
    onSelect: (id: string | null) => void;
    onShowFlows: (id: string) => void;
    onShowCalls: (filter: { device?: string; error?: boolean }) => void;
  }) =>
    createElement(
      "div",
      {},
      createElement("span", {}, selectedId ?? "overview"),
      createElement("button", {
        id: "pick",
        onClick: () => onSelect(selectedId ? "studio-id" : "one"),
      }),
      createElement("button", { id: "flows", onClick: () => onShowFlows("studio-id") }),
      createElement("button", {
        id: "calls",
        onClick: () => onShowCalls({ device: "router", error: true }),
      }),
      createElement("button", { id: "clear", onClick: () => onSelect(null) }),
    ),
}));

test("Overview keeps one selection entry, preserves server query and returns to the selected node", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  history.replaceState(null, "", "/?token=sample#/overview");
  const router = createDashboardRouter();
  const host = document.createElement("div");
  const root = createRoot(host);
  const click = async (id: string) => {
    await act(async () => host.querySelector<HTMLButtonElement>(id)!.click());
    router.history.flush();
  };
  const back = async (run = () => history.back()) => {
    await act(async () => {
      const popped = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      run();
      await popped;
    });
  };
  try {
    await act(async () => {
      root.render(createElement(RouterProvider, { router }));
      await router.load();
    });
    const initial = history.length;
    await click("#pick");
    expect(history.length).toBe(initial + 1);
    await click("#pick");
    expect(history.length).toBe(initial + 1);
    expect(history.state.overview).toEqual({ id: "studio-id", windowMs: 900_000 });
    expect(location.hash).toBe("#/overview");
    await click("#flows");
    expect(location.hash).toBe("#/flows");
    expect(location.search).toBe("?token=sample");
    expect(history.state.flowTarget.address).toBe("192.0.2.1");
    expect(history.state.flowPeriod).toBe("15m");
    expect(host.textContent).toBe("Filtered flows");
    await back();
    expect(host.textContent).toBe("studio-id");
    await click("#calls");
    expect(location.hash).toBe("#/feed");
    expect(history.state.overviewCalls).toMatchObject({
      period: "15m",
      filter: { device: "router", status: "error" },
    });
    await back();
    expect(host.textContent).toBe("studio-id");
    await back(() => host.querySelector<HTMLButtonElement>("#clear")!.click());
    expect(host.textContent).toBe("overview");
    await act(async () => {
      await router.navigate({ to: "/flows" });
    });
    expect(host.textContent).toBe("All flows");
  } finally {
    await act(async () => root.unmount());
    router.history.destroy();
    vi.unstubAllGlobals();
  }
});
