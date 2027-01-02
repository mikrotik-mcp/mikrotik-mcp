// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vite-plus/test";
import { ScopedFlows } from "../../ui/observability/pages/flows/flows";
import { flowTarget } from "../../ui/observability/routing/overview-context";
import { api } from "../../ui/observability/services/api";
import type { TopoNode } from "../../ui/observability/types";

vi.mock("../../ui/observability/services/api", () => ({ api: vi.fn() }));

test("flow reports wait for topology, keep address filters and cancel obsolete work", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const studio: TopoNode = {
    id: "nb:mac:000000000001",
    label: "Studio",
    ip: "192.0.2.1",
    kind: "neighbor",
    configured: false,
    onboardable: true,
  };
  const clear = vi.fn();
  const props = {
    target: flowTarget(studio.id, [studio]),
    nodes: [studio],
    period: "15m" as const,
    loading: false,
    onClear: clear,
    onPeriodChange: vi.fn(),
  };
  vi.mocked(api).mockImplementation(() => new Promise(() => {}));
  try {
    await act(async () => root.render(createElement(ScopedFlows, { ...props, loading: true })));
    expect(api).not.toHaveBeenCalled();
    await act(async () => root.render(createElement(ScopedFlows, props)));
    expect(host.textContent).toContain("Studio");
    expect(host.textContent).toContain("192.0.2.1");
    const calls = vi.mocked(api).mock.calls;
    expect(calls.map(([path]) => path)).toEqual([
      "/api/flows/top?window=15m&address=192.0.2.1&dimension=source",
      "/api/flows/conversations?window=15m&address=192.0.2.1",
      "/api/flows/timeline?window=15m&address=192.0.2.1&dimension=source",
      "/api/flows/health",
    ]);
    await act(async () => root.render(createElement(ScopedFlows, { ...props, period: "6h" })));
    expect(calls.slice(0, 4).every(([, signal]) => signal?.aborted)).toBe(true);
    expect(calls[4]?.[0]).toContain("window=6h&address=192.0.2.1");
    await act(async () =>
      root.render(
        createElement(ScopedFlows, { ...props, nodes: [{ ...studio, ip: "192.0.2.3" }] }),
      ),
    );
    expect(calls.every(([, signal]) => signal?.aborted)).toBe(true);
    expect(api).toHaveBeenCalledTimes(8);
    expect(host.textContent).toContain("cannot be verified");
    await act(async () => host.querySelector("button")?.click());
    expect(clear).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.resetAllMocks();
    vi.unstubAllGlobals();
  }
});
