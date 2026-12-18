import type { ViewId } from "./navigation";

export interface NavigationSection {
  id: string;
  label: string;
  description: string;
  views: ViewId[];
}

/** Group by the operator's task, not by whether a page happens to contain a chart.
 * Route IDs stay stable: bookmarks, cross-page links and pinned-page preferences
 * do not need migration when the information architecture changes.
 */
export const NAVIGATION_SECTIONS: NavigationSection[] = [
  {
    id: "monitoring",
    label: "Monitoring",
    description: "Health, traffic, activity and scheduled alerts",
    views: [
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
  },
  {
    id: "network",
    label: "Network",
    description: "Routers, interfaces, Wi-Fi and routing",
    views: ["devices", "interfaces", "topology", "fabric", "capsman", "service-routing"],
  },
  {
    id: "users-vpn",
    label: "Users & VPN",
    description: "LAN clients, VPN connections and user accounting",
    views: [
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
  },
  {
    id: "diagnostics",
    label: "Diagnostics",
    description: "Troubleshoot paths, inspect packets and collect evidence",
    views: [
      "investigations",
      "ip-intelligence",
      "client-checks",
      "network-lab",
      "bandwidth",
      "round-trip",
      "simulator",
      "packets",
      "flight-recorder",
      "support-bundles",
    ],
  },
  {
    id: "security",
    label: "Security",
    description: "Attack detection, vulnerabilities and compliance",
    views: ["attacks", "vulns", "policies"],
  },
  {
    id: "configuration",
    label: "Router configuration",
    description: "Understand, plan and audit router changes",
    views: [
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
  },
  {
    id: "recovery",
    label: "Backup & recovery",
    description: "Snapshots, backup vaults and replacement routers",
    views: ["snapshots", "backups", "s3", "router-migration", "recovery-lab"],
  },
  {
    id: "workspace",
    label: "MCP workspace",
    description: "AI context, tool permissions and server settings",
    views: ["prompts", "memory", "feedback", "modules", "access", "config", "releases"],
  },
];

/** Common operator vocabulary for pages whose product names are less obvious. */
export const PAGE_SEARCH_TERMS: Partial<Record<ViewId, string>> = {
  logs: "routeros log messages syslog event log tail severity warning critical debug topics search multiple routers",
  files:
    "files file manager winbox upload download drag drop sftp backup rsc npk copy transfer search disk storage",
  terminal: "terminal console cli shell winbox command run ssh routeros script history favourites",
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
