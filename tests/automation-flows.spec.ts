import { blankFlight, runWorkflows, freezeFlight, trimFlight } from "../src/flight-recorder/model";
import { it, expect } from "vite-plus/test";
import { flow, replayFlow, workflowInput } from "../src/automation/flows";
const rule = flow.parse({
  name: "pressure",
  enabled: true,
  trigger: { metric: "cpu", limit: 75 },
  guards: [{ metric: "management", limit: 1 }],
  cooldown: 120,
  consecutive: 2,
  action: "freeze",
});
it("rehearses cooling, missing data and guards chronologically", () => {
  const series = [1, 2, 3, 4, 5, 6, 12].map((i) => ({
    at: i * 60000,
    finishedAt: i * 60000 + 10,
    reachable: i !== 5,
    cpu: i === 6 ? undefined : 90,
    interfaces: [],
    gaps: [],
  }));
  expect(replayFlow(rule, series, 60).map((r) => r.state)).toEqual([
    "pending",
    "fire",
    "cooldown",
    "fire",
    "guarded",
    "unknown",
    "gap",
  ]);
  expect(workflowInput.safeParse({ revision: 0, flows: [rule, rule] }).success).toBe(false);
});
it("fires on new classified events but never on unknown initial history", () => {
  const f = flow.parse({
    ...rule,
    consecutive: 1,
    trigger: { metric: "login failures", limit: 0 },
  });
  const sample = { at: 1, finishedAt: 5, interfaces: [], gaps: [], reachable: true };
  expect(
    replayFlow(
      f,
      [
        sample,
        {
          ...sample,
          at: 60001,
          finishedAt: 60005,
          signals: { "login failures": 1, "link interruptions": 0, "configuration events": 0 },
        },
      ],
      60,
    ).map((r) => r.state),
  ).toEqual(["unknown", "fire"]);
});

it("coalesces freezes and carries cooldowns across samples", () => {
  const r = blankFlight("lab", 0);
  r.enabled = true;
  r.flows = [rule, { ...rule, name: "second" }, { ...rule, enabled: false, name: "off" }];
  const sample = {
    at: 60000,
    finishedAt: 60001,
    cpu: 95,
    interfaces: [],
    gaps: [],
    reachable: true,
  };
  r.samples = [{ ...sample, at: 0, finishedAt: 1 }, sample];
  runWorkflows(r, sample);
  expect(r.events).toHaveLength(2);
  expect(r.incidents).toHaveLength(1);
  expect(r.incidents[0].events).toHaveLength(2);
  runWorkflows(r, sample);
  expect(r.events).toHaveLength(2);
});
it("caps incident inventory independently and reports the gap", () => {
  const r = blankFlight("lab", 0);
  r.samples = [
    {
      at: 0,
      finishedAt: 1,
      cpu: 95,
      interfaces: [],
      gaps: [],
      reachable: true,
      inventory: { data: [{ value: "x".repeat(501000) }] },
    },
  ];
  freezeFlight(r, "test", "manual", 1);
  trimFlight(r, 2);
  expect(r.samples[0].inventory).toBeDefined();
  expect(r.incidents[0].samples[0].inventory).toBeUndefined();
  expect(r.incidents[0].samples[0].gaps).toHaveLength(1);
});
