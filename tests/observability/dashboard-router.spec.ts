// @vitest-environment happy-dom
import { expect, test } from "vite-plus/test";
import { VIEWS } from "../../ui/observability/routing/navigation";
import { createDashboardRouter, dashboardPath } from "../../ui/observability/routing/router";
import { pages } from "../../ui/observability/routing/pages";

test("every sidebar entry resolves to its page with both hash formats", () => {
  history.replaceState(null, "", "/?token=sample#devices");
  const router = createDashboardRouter();
  try {
    expect(Object.keys(pages).sort()).toEqual(VIEWS.map((v) => v.id).sort());
    for (const { id } of VIEWS) {
      for (const hash of [`#${id}`, `#/${id}`]) {
        const path = dashboardPath(hash);
        expect(path).toBe(`/${id}`);
        expect(router.routesByPath[`/${id}`]?.options.component).toBe(pages[id]);
        expect(pages[id]).toBeDefined();
      }
    }
    expect(router.history.location.href).toBe("/devices");
    expect(router.history.createHref("/feed")).toBe("/?token=sample#/feed");
    const access = "/aaa/protocol-access?device=site+1&protocol=wireguard";
    expect(dashboardPath(`#${access}`)).toBe(access);
    expect(router.routesByPath["/aaa/protocol-access"]?.options.component).toBe(pages.aaa);
  } finally {
    router.history.destroy();
  }
});
test("invalid bookmarks fall back to a known stored page or overview", () => {
  localStorage.setItem("mt-view", "files");
  expect(dashboardPath("")).toBe("/files");
  expect(dashboardPath("#devices")).toBe("/devices");
  localStorage.setItem("mt-view", "unknown");
  expect(dashboardPath("#removed")).toBe("/overview");
  localStorage.removeItem("mt-view");
});
