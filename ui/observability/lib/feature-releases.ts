import { mapAtlasPages } from "../routing/atlas-pages";
import type { ViewId } from "../routing/navigation";

/** Release that introduced the page's newest capability, not its latest styling/fix.
 * Keep literal release versions: importing package.version here would promote a
 * feature forever. Update the entry when shipping a new capability on an old page.
 * Every new ViewId must explicitly declare its release (or null for legacy pages).
 */
export const FEATURE_RELEASES: Record<ViewId, string | null> = {
  terminal: "6.15.0",
  scripts: null,
  "routeros-inventory": null,
  "routeros-operations": null,
  "address-lists": null,
  files: "6.16.0",
  logs: null,
  "learning-lab": null,
  "network-lab": null,
  bandwidth: "6.10.0",
  "ip-intelligence": null,
  openvpn: null,
  "http-proxy": null,
  socks5: null,
  mtproxy: null,
  "whatsapp-proxy": null,
  "portal-atlas": null,
  "wireguard-users": "6.16.0",
  "service-routing": null,
  "automation-studio": null,
  "flight-recorder": null,
  atlas: "7.15.0",
  ...mapAtlasPages(() => "7.15.0"),
  "recovery-lab": null,
  "client-checks": "5.17.0",
  "router-migration": "5.17.0",
  "support-bundles": "5.17.0",
  prompts: "5.17.0",
  "home-internet": "5.12.0",
  overview: null,
  devices: null,
  interfaces: "5.16.0",
  clients: null,
  investigations: null,
  "service-contracts": null,
  "round-trip": null,
  aaa: null,
  topology: null,
  fabric: null,
  vulns: null,
  access: null,
  packets: null,
  flows: null,
  "site-activity": null,
  snapshots: null,
  drift: null,
  policies: null,
  simulator: null,
  schedules: null,
  explain: null,
  attacks: null,
  txn: null,
  plan: null,
  s3: null,
  backups: null,
  modules: null,
  config: null,
  memory: null,
  "memory/timeline": null,
  "memory/overview": null,
  "memory/entities": null,
  "memory/arcs": null,
  "memory/lessons": null,
  "memory/adherence": null,
  "memory/dedup": null,
  "memory/perf": null,
  "memory/ranking": null,
  "memory/errors": null,
  "memory/settings": null,
  "memory/library": null,
  "memory/journal": null,
  "memory/sharing": null,
  "memory/activity": null,
  "memory/models": null,
  feedback: "6.22.0",
  alerts: null,
  releases: null,
  capsman: null,
  sessions: "7.7.0",
  feed: null,
};

/** Build metadata is not a release upgrade; patch/prerelease changes are. */
export function releaseVersion(value?: string | null): string | null {
  const match = value
    ?.trim()
    .match(
      /^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?)(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/,
    );
  return match?.[1] ?? null;
}

/** No dismissal state: visiting a page must never consume its release badge. */
export function newFeatureRelease(view: ViewId, runningVersion?: string): string | null {
  const introduced = releaseVersion(FEATURE_RELEASES[view]);
  return introduced && introduced === releaseVersion(runningVersion) ? introduced : null;
}
