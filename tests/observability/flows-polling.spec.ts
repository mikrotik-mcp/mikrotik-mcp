// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vite-plus/test";
import { FlowsView } from "../../ui/observability/pages/flows/flows";
import { api } from "../../ui/observability/services/api";

vi.mock("../../ui/observability/services/api", () => ({ api: vi.fn() }));

test.each([
  [401, 1],
  [403, 1],
  [503, 2],
])("Veyr polling after HTTP %i", async (status, attempts) => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const veyr = "/api/veyr/devices";
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === veyr) throw Object.assign(new Error("Unavailable"), { status });
    throw new Error("Collector offline");
  });
  try {
    await act(async () => root.render(createElement(FlowsView)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(vi.mocked(api).mock.calls.filter(([path]) => path === veyr)).toHaveLength(attempts);
  } finally {
    await act(async () => root.unmount());
    vi.resetAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
