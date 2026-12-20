// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  OpenVpnHistory,
  historyTreemapPercent,
  historyTreemapRows,
} from "../../ui/observability/pages/openvpn/openvpn-history";
import { api } from "../../ui/observability/services/api";
vi.mock("../../ui/observability/services/api", () => ({
  api: vi.fn(),
  withToken: (s: string) => s,
}));
vi.mock("../../ui/observability/components/ui/chart", () => ({
  ChartContainer: ({ children }: { children: unknown }) => children,
  ChartTooltip: () => null,
  ChartTooltipContent: () => null,
}));
vi.mock("recharts", () => ({
  BarChart: () => null,
  Bar: () => null,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Treemap: () => null,
  Tooltip: () => null,
}));
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root?.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
test("history renders coverage and grouped metrics, drills into a user and never requests live sessions", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(api).mockResolvedValue({
    generatedAt: Date.now(),
    coverage: { first: Date.now() - 86400000, last: Date.now(), gaps: 2, failures: 3 },
    users: ["demo"],
    allTime: 7,
    totals: { connections: 1, users: 1, ips: 1, networks: 1, countries: 1, seconds: 3600 },
    timeline: [],
    people: [{ label: "demo", detail: "", count: 1 }],
    ips: [{ label: "1.1.1.1", detail: "Cloudflare", count: 1 }],
    networks: [{ label: "AS13335", detail: "Cloudflare", count: 1 }],
    countries: [{ label: "Australia", detail: "au", count: 1 }],
    sessions: [
      {
        id: "one",
        user: "demo",
        ip: "1.1.1.1",
        tunnel: "10.0.0.1",
        organization: "Cloudflare",
        started: Date.now() - 3600000,
        lastSeen: Date.now(),
        ended: null,
        uptime: 3600,
        uncertain: 1,
      },
    ],
    offset: 0,
    limit: 50,
  });
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(h(OpenVpnHistory, { device: "home" })));
  expect(host.textContent).toContain("2 collection gaps");
  expect(host.textContent).toContain("Timing uncertain");
  expect(host.textContent).toContain("AS13335");
  expect(host.textContent).toContain("Where connections come from");
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".ovpn-treemap-switch button:nth-child(3)")!.click(),
  );
  expect(
    host
      .querySelector<HTMLButtonElement>(".ovpn-treemap-switch button:nth-child(3)")!
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(host.querySelectorAll(".ovpn-breakdown-panel").length).toBe(3);
  await act(async () => host.querySelector<HTMLButtonElement>(".ovpn-history-user-link")!.click());
  expect(vi.mocked(api).mock.calls.some(([url]) => url.includes("user=demo"))).toBe(true);
  expect(vi.mocked(api).mock.calls.every(([url]) => url.startsWith("/api/openvpn/history?"))).toBe(
    true,
  );
});
test("treemap preserves full report total when the breakdown contains only top groups", () => {
  expect(historyTreemapRows([{ label: "demo", detail: "", count: 7 }], 10)).toEqual([
    { name: "demo", detail: "", value: 7 },
    { name: "Other", detail: "Beyond the top 20", value: 3 },
  ]);
});
test("network tiles show organization names and fall back to ASN identifiers", () => {
  expect(
    historyTreemapRows(
      [
        { label: "AS58224", detail: "TCI", count: 3 },
        { label: "AS64500", detail: "", count: 1 },
      ],
      4,
      true,
    ).map((row) => row.name),
  ).toEqual(["TCI", "AS64500"]);
});
test("treemap percentages use the full selected report total", () => {
  expect(historyTreemapPercent(232, 672)).toBe(35);
  expect(historyTreemapPercent(143, 672)).toBe(21);
  expect(historyTreemapPercent(0, 0)).toBe(0);
});
