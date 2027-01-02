// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vite-plus/test";
import { DashboardMain } from "../../ui/observability/app/dashboard-scroll";

test("returning from a reloaded drill-down restores only the matching Overview visit", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = async (historyKey: string, control = "flow-page") => {
    await act(async () => {
      root.render(
        createElement(
          DashboardMain,
          { view: "overview", historyKey },
          createElement("button", { "data-restore": control }),
        ),
      );
    });
    return host.querySelector<HTMLElement>(".shell-page-viewport")!;
  };
  const leave = async () => {
    await act(async () => root.render(null));
  };
  try {
    const first = await render("selection");
    await act(async () => {
      host.querySelector("button")!.focus();
      first.scrollTop = 235;
      first.dispatchEvent(new Event("scroll"));
    });
    await leave();
    const fresh = await render("fresh", "node-private-address");
    expect(fresh.scrollTop).toBe(0);
    await act(async () => host.querySelector("button")!.focus());
    await leave();
    expect(sessionStorage.getItem("mt-obs-overview-visits")).not.toContain("private-address");
    expect((await render("selection")).scrollTop).toBe(235);
    expect(document.activeElement).toBe(host.querySelector("button"));
  } finally {
    await act(async () => root.unmount());
    sessionStorage.removeItem("mt-obs-overview-visits");
    host.remove();
    vi.unstubAllGlobals();
  }
});
