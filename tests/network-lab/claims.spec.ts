import { expect, test } from "vite-plus/test";
import { claims } from "../../src/network-lab/claims";
test("review memory conflicts and expiring evidence", () => {
  const run = claims.run;
  const r = run(claims.example);
  expect(r.rows.map((x) => x[4])).toEqual([
    "Conflicting",
    "Conflicting",
    "Recheck",
    "User policy",
    "Recheck",
  ]);
  expect(JSON.stringify(r)).not.toContain("offline");
});

test("expired and changed claims do not look current, and missing evidence propagates", () => {
  const asOf = 1_720_000_000_000;
  const base = {
    revision: 1,
    entity: "West",
    value: "online",
    kind: "fact",
    confidence: 0.9,
    verifiedAt: asOf,
    hasSource: true,
    expiresAt: null,
    supersededBy: null,
  };
  const input = [
    {},
    { observed: "different" },
    { expiresAt: asOf },
    { verifiedAt: null },
    { dependencies: [1, 3, 4, 99] },
    { verifiedAt: asOf + 1 },
    { dependencies: [1], expiresAt: asOf + 1000 },
  ];
  expect(
    claims
      .run({ asOf, facts: input.map((v, i) => ({ ...base, key: `claim${i}`, id: i + 1, ...v })) })
      .rows.map((r) => r[4]),
  ).toEqual(["Current", "Changed", "Expired", "Recheck", "Stale dependency", "Recheck", "Current"]);
});
