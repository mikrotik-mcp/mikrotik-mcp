import { expect, test } from "vite-plus/test";
import {
  NAV_GROUPS,
  VIEWS,
  navigationGroups,
  parseViewHash,
  viewGroup,
} from "../../ui/observability/routing/navigation";
import type { ViewId } from "../../ui/observability/routing/navigation";

test("grouped navigation preserves every page exactly once", () => {
  const ids = NAV_GROUPS.flatMap((group) => group.views);
  expect(new Set(ids).size).toBe(ids.length);
  expect([...ids].sort()).toEqual(VIEWS.map((view) => view.id).sort());
  expect(VIEWS).toHaveLength(93);
  expect(NAV_GROUPS).toHaveLength(12);
  expect(new Set(NAV_GROUPS.map((group) => group.id)).size).toBe(NAV_GROUPS.length);
  for (const group of NAV_GROUPS) {
    expect(group.views.length).toBeGreaterThan(0);
    expect(group.description.length).toBeGreaterThan(0);
  }
  for (const view of VIEWS) expect(viewGroup(view.id).views).toContain(view.id);
});

const expectedSections: [string, ViewId[]][] = [
  [
    "monitoring",
    [
      "overview",
      "home-internet",
      "service-contracts",
      "flows",
      "site-activity",
      "feed",
      "sessions",
      "alerts",
      "schedules",
    ],
  ],
  [
    "network",
    ["devices", "interfaces", "topology", "atlas", "fabric", "capsman", "service-routing"],
  ],
  [
    "users-vpn",
    [
      "clients",
      "portal-atlas",
      "openvpn",
      "wireguard-users",
      "socks5",
      "mtproxy",
      "whatsapp-proxy",
      "http-proxy",
      "aaa",
    ],
  ],
  [
    "diagnostics",
    [
      "investigations",
      "ip-intelligence",
      "client-checks",
      "automation-studio",
      "network-lab",
      "bandwidth",
      "round-trip",
      "simulator",
      "learning-lab",
      "packets",
      "flight-recorder",
      "support-bundles",
    ],
  ],
  [
    "intelligence",
    [
      "knowledge-base",
      "command-explorer",
      "version-intelligence",
      "upgrade-analyzer",
      "hardware-explorer",
      "the-dude",
      "video-library",
    ],
  ],
  ["fleet", ["parallel-execution", "query-builder", "result-explorer"]],
  ["governance", ["approval-center", "four-eyes-review", "credential-vault", "password-rotation"]],
  ["security", ["attacks", "vulns", "policies"]],
  [
    "configuration",
    [
      "terminal",
      "files",
      "logs",
      "scripts",
      "routeros-inventory",
      "routeros-operations",
      "address-lists",
      "explain",
      "plan",
      "txn",
      "drift",
    ],
  ],
  ["recovery", ["snapshots", "backups", "s3", "router-migration", "recovery-lab"]],
  [
    "memory",
    [
      "memory",
      "memory/timeline",
      "memory/overview",
      "memory/entities",
      "memory/arcs",
      "memory/lessons",
      "memory/adherence",
      "memory/dedup",
      "memory/library",
      "memory/journal",
      "memory/sharing",
      "memory/activity",
      "memory/perf",
      "memory/ranking",
      "memory/errors",
      "memory/settings",
      "memory/models",
    ],
  ],
  ["workspace", ["prompts", "feedback", "modules", "access", "config", "releases"]],
];
test.each(expectedSections)("%s groups pages by the operator's task", (section, pages) => {
  expect(NAV_GROUPS.find((group) => group.id === section)?.views).toEqual(pages);
  for (const page of pages) {
    expect(viewGroup(page).id).toBe(section);
    expect(parseViewHash(`#${page}`)).toBe(page);
    expect(parseViewHash(`#/${page}`)).toBe(page);
  }
});

test("navigation search finds labels, descriptions and groups without changing route ids", () => {
  expect(navigationGroups("  ROUND-TRIP  ")[0].items.map((view) => view.id)).toEqual([
    "round-trip",
  ]);
  expect(navigationGroups("netflow")[0].items[0].id).toBe("flows");
  expect(navigationGroups("workspace")[0].items.map((view) => view.id)).toContain("config");
  expect(navigationGroups("forward snapshots")[0].items[0].id).toBe("round-trip");
  expect(navigationGroups("not-a-page")).toEqual([]);
  expect(navigationGroups(" ").flatMap((group) => group.items)).toHaveLength(VIEWS.length);
});

test.each([
  ["maxmind", "ip-intelligence"],
  ["whatsapp", "whatsapp-proxy"],
  ["wifi", "capsman"],
  ["wireless", "capsman"],
  ["user manager", "aaa"],
  ["mcp permissions", "access"],
  ["service probes", "config"],
  ["cloud bucket", "s3"],
  ["cron", "schedules"],
])("navigation understands %s without changing page names", (query, page) => {
  expect(navigationGroups(query).flatMap((group) => group.items.map((item) => item.id))).toContain(
    page,
  );
});

test("category search returns exactly that category in its configured order", () => {
  for (const label of [
    "Monitoring",
    "Users & VPN",
    "Diagnostics",
    "Backup & recovery",
    "MCP workspace",
  ]) {
    const section = NAV_GROUPS.find((group) => group.label === label)!;
    expect(navigationGroups(label).flatMap((group) => group.items.map((item) => item.id))).toEqual(
      section.views,
    );
  }
});
