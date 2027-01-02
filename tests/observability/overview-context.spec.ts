import { expect, test } from "vite-plus/test";
import {
  checkedAddress,
  flowAddress,
  flowTarget,
  overviewCalls,
  overviewPeriod,
} from "../../ui/observability/routing/overview-context";
import { WINDOWS } from "../../ui/observability/lib/format";
import { callBuckets, feedWindowStart } from "../../ui/observability/pages/feed/feed-analysis";
import type { ToolEvent, TopoNode } from "../../ui/observability/types";

const studio: TopoNode = {
  kind: "neighbor",
  id: "nb:mac:000000000001",
  label: "Studio",
  ip: "192.0.2.1",
  configured: false,
  onboardable: true,
};

test("flow links require the same unique address and topology id, even with repeated labels", () => {
  const peer = { ...studio, id: "nb:mac:000000000002", ip: "192.0.2.2" };
  const target = flowTarget(studio.id, [peer, studio]);
  expect(target).toEqual({ id: studio.id, label: "Studio", address: "192.0.2.1" });
  expect(checkedAddress(target, [studio, peer])).toBe(studio.ip);
  expect(checkedAddress(target, [peer])).toBeNull();
  expect(checkedAddress(target, [{ ...studio, ip: "192.0.2.3" }])).toBeNull();
  expect(checkedAddress(target, [studio, { ...peer, ip: studio.ip }])).toBeNull();
  expect(checkedAddress(target, [{ ...peer, ip: studio.ip }])).toBeNull();
  expect(checkedAddress(flowTarget(studio.id, []), [studio])).toBeNull();
});

test("flow links reject hostnames and ambiguous IPv6 spellings", () => {
  for (const ip of [
    undefined,
    "",
    "Studio",
    "192.0.2.1/24",
    "192.0.2.1&address=x",
    "256.0.0.1",
    "0.0.0.0",
    "127.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "ff02::1",
  ])
    expect(flowAddress({ ...studio, ip }, [studio])).toBeUndefined();
  expect(flowAddress({ ...studio, kind: "device" }, [studio])).toBeUndefined();
  const v6 = { ...studio, ip: "2001:0DB8:0:0:0:0:0:1" };
  expect(flowAddress(v6, [v6])).toBe("2001:db8::1");
  expect(flowAddress(v6, [v6, { ...v6, id: "peer", ip: "2001:db8::1" }])).toBeUndefined();
});

test("call links use explicit filters, including errors and the Overview time window", () => {
  expect(overviewCalls({ device: "router", risk: "WRITE", error: true }, 900_000)).toEqual({
    period: "15m",
    filter: { device: "router", risk: "WRITE", status: "error", tool: "", q: "" },
  });
  expect(overviewCalls({}, 300_000).filter).toEqual({
    device: "",
    risk: "",
    status: "",
    tool: "",
    q: "",
  });
});

test.each(WINDOWS)("the %s feed chart and rows use the same rolling interval", (label, ms) => {
  const now = 1768200021870;
  const range = overviewPeriod(ms);
  expect(range).toBe(label);
  expect(feedWindowStart(range, now)).toBe(now - ms);
  const events = [now, now - ms, now - ms - 1].map((ts) => ({ ts, isError: false }) as ToolEvent);
  const { bins, start, end } = callBuckets(events, range, now);
  expect(end - start).toBe(ms);
  expect(bins[0]?.ok).toBe(1);
  expect(bins.at(-1)?.ok).toBe(1);
  expect(bins.reduce((sum, bin) => sum + bin.ok, 0)).toBe(2);
});
