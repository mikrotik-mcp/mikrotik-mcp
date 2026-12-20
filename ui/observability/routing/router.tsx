import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { parseHref } from "@tanstack/history";
import { DashboardLayout } from "../app/dashboard-layout";
import { pages } from "./pages";
import { parseViewHash, VIEWS } from "./navigation";

function storedPage() {
  try {
    const stored = localStorage.getItem("mt-view");
    return VIEWS.find(({ id }) => id === stored)?.id ?? "overview";
  } catch {
    return "overview";
  }
}

// Keep server query parameters (including ?token) outside the hash route.
export function dashboardPath(hash: string) {
  return parseViewHash(hash) ? `/${hash.replace(/^#\/?/, "")}` : `/${storedPage()}`;
}

export function createDashboardRouter() {
  if (!parseViewHash(location.hash))
    history.replaceState(history.state, "", `#${dashboardPath(location.hash)}`);
  const historyAdapter = createBrowserHistory({
    parseLocation: () => parseHref(dashboardPath(location.hash), history.state),
    createHref: (href) => `${location.pathname}${location.search}#${href}`,
  });
  const root = createRootRoute({ component: DashboardLayout });
  const routes = VIEWS.map(({ id }) =>
    createRoute({ getParentRoute: () => root, path: id, component: pages[id] }),
  );
  const access = createRoute({
    getParentRoute: () => root,
    path: "aaa/protocol-access",
    component: pages.aaa,
  });
  return createRouter({
    history: historyAdapter,
    routeTree: root.addChildren([...routes, access]),
    scrollRestoration: false,
  });
}
