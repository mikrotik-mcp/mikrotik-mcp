// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vite-plus/test";
import { FlightRecorderView } from "../../ui/observability/pages/flight-recorder/flight-recorder";
import { blankFlight } from "../../src/flight-recorder/model";
import { api, postJson } from "../../ui/observability/services/api";
vi.mock("../../ui/observability/services/api", () => {
  const post = vi.fn();
  return { api: vi.fn(), postJson: post, postOperation: post };
});
test("empty capture stays paused and settings require an explicit enable action", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/api/devices"
      ? { devices: [{ name: "lab" }], defaultDevice: "lab" }
      : { recorder: blankFlight("lab", Date.now()), toolEventsAvailable: false },
  );
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(h(FlightRecorderView));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(host.textContent).toContain("No timeline yet");
    expect(host.textContent).toContain("Recording is paused");
    expect(postJson).not.toHaveBeenCalled();
    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent?.includes("Capture settings"))!
        .click();
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Raw log messages are not stored",
    );
    const labels = [...document.querySelectorAll<HTMLLabelElement>('[role="dialog"] label')];
    const inventory = labels.find((label) => label.textContent?.includes("Record IP"))!;
    const sampling = labels.find((label) => label.textContent?.includes("Adaptive sampling"))!;
    const checked = (label: HTMLLabelElement) =>
      label.querySelector('[role="switch"]')!.getAttribute("aria-checked") === "true";
    const before = [checked(inventory), checked(sampling)];
    await act(async () => sampling.click());
    expect([checked(inventory), checked(sampling)]).toEqual([before[0], !before[1]]);
    await act(async () => inventory.click());
    expect([checked(inventory), checked(sampling)]).toEqual([!before[0], !before[1]]);
    expect(postJson).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
