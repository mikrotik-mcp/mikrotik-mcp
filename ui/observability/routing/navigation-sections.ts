import { atlasSections } from "./atlas-pages";
import type { ViewId } from "./navigation";

interface Topic {
  label: string;
  views: ViewId[];
}

export interface NavigationSection {
  id: string;
  label: string;
  description: string;
  topics: Topic[];
  views: ViewId[];
}

/** One ordered tree drives the browser, palette, rail and existing page bookmarks. */
const sections: Omit<NavigationSection, "views">[] = [
  {
    id: "monitoring",
    label: "Monitoring",
    description: "Health, traffic, activity and scheduled alerts",
    topics: [
      { label: "Health", views: ["overview", "home-internet", "service-contracts"] },
      { label: "Traffic", views: ["flows", "site-activity"] },
      { label: "Activity", views: ["feed", "sessions"] },
      { label: "Automation", views: ["alerts", "schedules"] },
    ],
  },
  {
    id: "network",
    label: "Network",
    description: "Routers, interfaces, Wi-Fi and routing",
    topics: [
      { label: "Infrastructure", views: ["devices", "interfaces", "topology", "atlas"] },
      { label: "Connectivity", views: ["fabric", "capsman", "service-routing"] },
    ],
  },
  ...atlasSections,
  {
    id: "users-vpn",
    label: "Users & VPN",
    description: "LAN clients, VPN connections and user accounting",
    topics: [
      { label: "Client access", views: ["clients", "portal-atlas"] },
      { label: "VPN tunnels", views: ["openvpn", "wireguard-users"] },
      { label: "Proxy services", views: ["socks5", "mtproxy", "whatsapp-proxy", "http-proxy"] },
      { label: "Accounting", views: ["aaa"] },
    ],
  },
  {
    id: "diagnostics",
    label: "Diagnostics",
    description: "Troubleshoot paths, inspect packets and collect evidence",
    topics: [
      { label: "Investigate", views: ["investigations", "ip-intelligence", "client-checks"] },
      {
        label: "Performance lab",
        views: ["automation-studio", "network-lab", "bandwidth", "round-trip", "simulator"],
      },
      { label: "Guided practice", views: ["learning-lab"] },
      { label: "Capture & evidence", views: ["packets", "flight-recorder", "support-bundles"] },
    ],
  },
  {
    id: "security",
    label: "Security",
    description: "Attack detection, vulnerabilities and compliance",
    topics: [{ label: "Security", views: ["attacks", "vulns", "policies"] }],
  },
  {
    id: "configuration",
    label: "Router configuration",
    description: "Understand, plan and audit router changes",
    topics: [
      { label: "Router tools", views: ["terminal", "files", "logs", "scripts"] },
      { label: "RouterOS", views: ["routeros-inventory", "routeros-operations", "address-lists"] },
      { label: "Change control", views: ["explain", "plan", "txn", "drift"] },
    ],
  },
  {
    id: "recovery",
    label: "Backup & recovery",
    description: "Snapshots, backup vaults and replacement routers",
    topics: [
      { label: "Backup storage", views: ["snapshots", "backups", "s3"] },
      { label: "Restore & migrate", views: ["router-migration", "recovery-lab"] },
    ],
  },
  {
    id: "memory",
    label: "Memory",
    description: "Explore knowledge, lessons and retrieval",
    topics: [
      {
        label: "Explore",
        views: ["memory", "memory/timeline", "memory/overview", "memory/entities", "memory/arcs"],
      },
      { label: "Learning", views: ["memory/lessons", "memory/adherence", "memory/dedup"] },
      {
        label: "Knowledge",
        views: ["memory/library", "memory/journal", "memory/sharing", "memory/activity"],
      },
      { label: "Diagnostics", views: ["memory/perf", "memory/ranking", "memory/errors"] },
      { label: "Configuration", views: ["memory/settings", "memory/models"] },
    ],
  },
  {
    id: "workspace",
    label: "MCP workspace",
    description: "AI context, tool permissions and server settings",
    topics: [
      { label: "AI context", views: ["prompts", "feedback"] },
      { label: "Tools & access", views: ["modules", "access"] },
      { label: "Server", views: ["config", "releases"] },
    ],
  },
];

export const NAVIGATION_SECTIONS: NavigationSection[] = sections.map((section) => ({
  ...section,
  views: section.topics.flatMap((topic) => topic.views),
}));

/** Common operator vocabulary for pages whose product names are less obvious. */
export const PAGE_SEARCH_TERMS: Partial<Record<ViewId, string>> = {
  logs: "routeros log messages syslog event log tail severity warning critical debug topics search multiple routers",
  files:
    "files file manager winbox upload download drag drop sftp backup rsc npk copy transfer search disk storage",
  terminal: "terminal console cli shell winbox command run ssh routeros script history favourites",
  "learning-lab":
    "interactive training lessons tutorials tutor practice sandbox scenarios learning lab",
  "network-lab": "intelligence analytics experiments network lab replay twin",
  bandwidth: "tunnel speed throughput bandwidth test tcp udp transmit receive",
  "ip-intelligence":
    "ip lookup mmdb maxmind geo asn organization isp location vpn proxy tor reputation",
  capsman: "wifi wireless access points roaming",
  socks5: "socks dante proxy telegram throughput usage traffic history users split routing",
  "whatsapp-proxy": "whatsapp chat media proxy qr connection ports messaging relay traffic history",
  "portal-atlas":
    "central gateway bridge radius vpn proxy setup install prompt aggregate analytics traffic policy quota access",
  mtproxy: "telegram mtproto mtproxy usage history traffic accounting connections",
  aaa: "radius user manager authentication accounting profiles protocol access socks5 whatsapp telegram mtproxy personal link secret issue rotate revoke expiry QR",
  fabric: "bridge switch ports layer2",
  access: "mcp permissions allow deny scope",
  config: "mcp settings configuration server service probes targets",
  simulator: "simulate packet trace firewall routing",
  schedules: "scheduled audits cron automation",
  explain: "explain configuration architecture documentation",
  s3: "cloud backup storage bucket",
  feedback:
    "feedback bug report missing tool param schema confusion occurrences dedup workaround telemetry",
};
