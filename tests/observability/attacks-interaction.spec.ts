// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { AttacksView } from "../../ui/observability/pages/security/attacks";
import { incidentLocation } from "../../ui/observability/pages/security/incident-trace";
import { api, postJson } from "../../ui/observability/services/api";
import type { AttacksPayload } from "../../ui/observability/types";

vi.hoisted(() => Reflect.deleteProperty(Element.prototype, "animate"));
vi.mock("../../ui/observability/services/api", () => ({ api: vi.fn(), postJson: vi.fn() }));

const observed = Date.now();
const payload: AttacksPayload = {
  posture: { enabled: true, mode: "detect", autoRespondTo: [], minConfidence: "confirmed" },
  incidents: [
    {
      id: "incident-1",
      source: "198.51.100.7",
      devices: ["edge"],
      stage: "attempt",
      confidence: "confirmed",
      severity: "critical",
      firstTs: observed - 60_000,
      lastTs: observed,
      detectors: ["login-failures"],
      narrative: "Repeated SSH failures",
      recommendations: ["Check authorized operators"],
      evidence: [
        { ts: observed, device: "edge", message: "login failure", detector: "login-failures" },
      ],
      spoofableOnly: false,
      signalCount: 3,
    },
  ],
  responses: [],
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
// The block confirm is a dialog in a portal, so look through the whole document.
const button = (label: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === label,
  );
const click = async (target: HTMLButtonElement | undefined) => {
  expect(target).toBeTruthy();
  await act(async () => target!.click());
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/api/attacks?hours=168") return structuredClone(payload);
    if (path === "/api/attacks/sources") return { sources: [] };
    if (path === "/api/attacks/devices") return { devices: [{ name: "edge", reachable: true }] };
    if (path === "/api/schedules") return { jobs: [], schedulable: [] };
    throw new Error(`Unexpected dashboard read: ${path}`);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

test("shows detect-only posture and incident evidence before a response is offered", async () => {
  await act(async () => root.render(createElement(AttacksView)));
  expect(host.textContent).toContain("Detect-only");
  expect(host.textContent).toContain("Repeated SSH failures");
  expect(host.textContent).not.toContain("login failure");
  await click(
    [...host.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find((b) =>
      b.getAttribute("aria-label")?.includes("Repeated SSH failures"),
    ),
  );
  // The details open in the row drawer (a portal): advice first, then the raw log lines.
  const drawer = document.body.querySelector(
    '[role="dialog"][aria-label="Incident details: Repeated SSH failures"]',
  );
  expect(drawer?.textContent).toContain("Check authorized operators");
  await click(
    [...drawer!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.startsWith("Evidence"),
    ),
  );
  expect(drawer?.textContent).toContain("login failure");
  expect(postJson).not.toHaveBeenCalled();
});

test("the incident map rejects missing or invalid coordinates without guessing from a country", () => {
  expect(incidentLocation({ countryCode: "gb" })).toBeNull();
  expect(incidentLocation({ latitude: 92, longitude: 10 })).toBeNull();
  expect(incidentLocation({ latitude: 12, longitude: Number.NaN })).toBeNull();
  expect(incidentLocation({ latitude: 0, longitude: 10 })).toEqual([0, 10]);
});

test("replay passes only the selected evidence time and router without a write", async () => {
  await act(async () => root.render(createElement(AttacksView)));
  const replay = vi.fn();
  window.addEventListener("dashboard-replay", replay, { once: true });
  await click(
    [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Replay ")),
  );
  expect(replay).toHaveBeenCalledOnce();
  expect(replay.mock.calls[0][0].detail).toEqual({ device: "edge", at: observed });
  expect(postJson).not.toHaveBeenCalled();
  expect(host.querySelector(".trace-map")).toBeNull();
});

test("block uses a dry-run plan and requires a second explicit confirmation", async () => {
  vi.mocked(postJson)
    .mockResolvedValueOnce({
      dryRun: true,
      plan: { source: "198.51.100.7", devices: ["edge"], timeout: "1h" },
    })
    .mockResolvedValueOnce({ ok: true });
  await act(async () => root.render(createElement(AttacksView)));
  await click(button("Block…"));
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/attacks/incident-1/respond", {
    confirm: false,
  });
  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("Block this address?");
  expect(dialog?.textContent).toContain("198.51.100.7");
  expect(dialog?.textContent).toContain("after 1 hour");
  await click(button("Block it"));
  expect(postJson).toHaveBeenNthCalledWith(2, "/api/attacks/incident-1/respond", {
    confirm: true,
  });
  expect(button("Block it")).toBeUndefined();
});

test("cancelling a dry-run never sends the confirmation request", async () => {
  vi.mocked(postJson).mockResolvedValueOnce({
    dryRun: true,
    plan: { source: "198.51.100.7", devices: ["edge"], timeout: "1h" },
  });
  await act(async () => root.render(createElement(AttacksView)));
  await click(button("Block…"));
  await click(button("Cancel"));
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  expect(button("Block it")).toBeUndefined();
  expect(postJson).toHaveBeenCalledTimes(1);
});
