import type { ReactNode } from "react";
import { Globe2 } from "lucide-react";
import { atlasPages } from "../../routing/atlas-pages";
import type { AtlasId } from "../../routing/atlas-pages";
import { memoryPages } from "../../routing/memory-pages";
import { isMemoryView } from "../../routing/navigation";
import type { ViewId, RootViewId } from "../../routing/navigation";
/** Inline stroke icons for the sidebar — no icon-font dependency. */
export function NavIcon({ name }: { name: ViewId }): ReactNode {
  if (name === "site-activity") return <Globe2 aria-hidden="true" />;
  if (isMemoryView(name)) {
    const Icon = memoryPages.find((page) => page.id === name)!.icon;
    return <Icon aria-hidden="true" />;
  }
  const AtlasIcon = atlasPages.find((page) => page.id === name)?.icon;
  if (AtlasIcon) return <AtlasIcon aria-hidden="true" />;
  const paths: Record<Exclude<RootViewId, "memory" | AtlasId>, ReactNode> &
    Partial<Record<AtlasId, ReactNode>> = {
    "site-activity": null,
    "ip-intelligence": (
      <>
        <circle cx="10" cy="10" r="7" />
        <path d="M3 10h14M10 3c-4 4-4 10 0 14M10 3c4 4 4 10 0 14M16 16l5 5" />
      </>
    ),
    "client-checks": (
      <>
        <rect x="6" y="2" width="12" height="20" rx="3" />
        <path d="M9 7h6M9 11h2l2 3 2-5M11 19h2" />
      </>
    ),
    "router-migration": (
      <>
        <rect x="2" y="3" width="8" height="7" rx="1" />
        <rect x="14" y="14" width="8" height="7" rx="1" />
        <path d="M7 14v4h4M14 6h4v4m-2-2 2 2 2-2" />
      </>
    ),
    "support-bundles": (
      <>
        <path d="M5 3h10l4 4v14H5ZM15 3v5h4M9 13l2 2 4-4M9 18h6" />
      </>
    ),
    prompts: (
      <>
        <path d="M4 4h16v13H8l-4 4V4Z" />
        <path d="M8 8h8M8 12h5" />
      </>
    ),
    interfaces: (
      <>
        <rect x="3" y="5" width="18" height="12" rx="2" />
        <path d="M7 9v4M12 9v4M17 9v4M7 17v3M17 17v3" />
      </>
    ),
    "home-internet": (
      <>
        <path d="m3 11 9-8 9 8v10H3Z" />
        <path d="M9 21v-8h6v8" />
      </>
    ),
    overview: (
      <>
        <rect x="3" y="3" width="8" height="8" rx="1.6" />
        <rect x="13" y="3" width="8" height="5" rx="1.6" />
        <rect x="13" y="10" width="8" height="11" rx="1.6" />
        <rect x="3" y="13" width="8" height="8" rx="1.6" />
      </>
    ),
    devices: (
      <>
        <rect x="3" y="4" width="18" height="7" rx="2" />
        <rect x="3" y="13" width="18" height="7" rx="2" />
        <path d="M7 7.5h.01M7 16.5h.01" />
      </>
    ),
    clients: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
        <path d="M16 7.5a2.5 2.5 0 0 1 0 5M17.5 19a4.5 4.5 0 0 0-2-3.6" />
      </>
    ),
    investigations: (
      <>
        <circle cx="10" cy="10" r="6" />
        <path d="m15 15 6 6M7 10h6M10 7v6" />
      </>
    ),
    "service-routing": (
      <>
        <path d="M3 6h7l4 6h7M3 18h7l4-6M18 9l3 3-3 3" />
      </>
    ),
    "learning-lab": <path d="M2 9l10-5 10 5-10 5L2 9Zm4 2v6q6 5 12 0v-6m4-2v7" />,
    "network-lab": <path d="M9 3h6M10 3v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M8 14h8M11 17h1" />,
    bandwidth: <path d="M3 17h18M5 13l4-5 4 3 6-7M15 4h4v4" />,
    "automation-studio": <path d="M3 4h6v6H3zM15 14h6v6h-6zM9 7h9v7M6 10v7h9" />,
    "flight-recorder": (
      <>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M6 12h3l2-4 3 8 2-4h2" />
      </>
    ),
    atlas: <path d="M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zm6-2v16m6-14v16M5 10l2 2 5-4 5 5 2-1" />,
    "recovery-lab": (
      <>
        <path d="M8 3h8M10 3v6l-6 10a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2L14 9V3M7 15h10" />
      </>
    ),
    "service-contracts": (
      <>
        <path d="m12 3 8 3v5c0 5-5 8-8 10-3-2-8-5-8-10V6Z" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),
    "round-trip": (
      <>
        <path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4" />
      </>
    ),
    aaa: (
      <>
        <path d="M12 3 4 6v5c0 4.4 3.2 7.6 8 9 4.8-1.4 8-4.6 8-9V6l-8-3Z" />
        <path d="M9.5 11.5 11 13l3.5-3.5" />
      </>
    ),
    "whatsapp-proxy": (
      <>
        <path d="M21 11.6a8.6 8.6 0 0 1-12.8 7.5L3 20.5l1.5-5A8.6 8.6 0 1 1 21 11.6Z" />
        <path d="M8 9h8m-8 4h5" />
      </>
    ),
    "portal-atlas": (
      <path
        fill="currentColor"
        stroke="none"
        transform="scale(.5)"
        d="M6 4H42V33H36V10H12V33H6Z M21 16H27V44H21Z M4 44L18 30V36L10 44Z M30 30L44 44H38L30 36Z"
      />
    ),
    mtproxy: <path d="m21 3-4 18-6-5-3 3v-6l9-7-12 6-4-2Z" />,
    socks5: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="m7 9 3 3-3 3m6 0h4" />
      </>
    ),
    "http-proxy": (
      <>
        <rect x="3" y="5" width="18" height="14" rx="3" />
        <path d="M6 12h12m-4-3 3 3-3 3" />
      </>
    ),
    "wireguard-users": (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 19c0-3 2.7-5 6-5s6 2 6 5" />
        <path d="M17 8h4M19 6v4" />
      </>
    ),
    openvpn: (
      <>
        <path d="M12 3 4 6v5c0 4.4 3.2 7.6 8 9 4.8-1.4 8-4.6 8-9V6l-8-3Z" />
        <rect x="9" y="10" width="6" height="5" rx="1" />
        <path d="M10 10V8a2 2 0 0 1 4 0v2" />
      </>
    ),
    topology: (
      <>
        <circle cx="12" cy="5" r="2.4" />
        <circle cx="5" cy="19" r="2.4" />
        <circle cx="19" cy="19" r="2.4" />
        <path d="M12 7.4 6.4 16.6M12 7.4 17.6 16.6" />
      </>
    ),
    fabric: (
      <>
        <rect x="3" y="4" width="18" height="5" rx="1.4" />
        <path d="M7 9v4M12 9v4M17 9v4" />
        <rect x="4" y="13" width="6" height="4" rx="1" />
        <rect x="14" y="13" width="6" height="4" rx="1" />
      </>
    ),
    vulns: (
      <>
        <path d="M12 3 4 6v6c0 4.4 3.4 7.6 8 9 4.6-1.4 8-4.6 8-9V6z" />
        <path d="M12 9v4" />
        <circle cx="12" cy="16" r="0.6" />
      </>
    ),
    access: (
      <>
        <rect x="4" y="10" width="16" height="10" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
      </>
    ),
    packets: <path d="M3 12h4l2-7 4 14 2-7h6" />,
    flows: (
      <>
        <path d="M3 6h7a4 4 0 0 1 4 4v4a4 4 0 0 0 4 4h3" />
        <path d="M3 18h5" />
        <path d="m18 5 3 3-3 3" />
      </>
    ),
    snapshots: (
      <>
        <path d="M12 3 3 7.5 12 12 21 7.5 12 3Z" />
        <path d="M3 12 12 16.5 21 12" />
        <path d="M3 16.5 12 21 21 16.5" />
      </>
    ),
    scripts: <path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-15-2 20" />,
    "routeros-inventory": <path d="M3 4h18v16H3zM3 9h18M3 14h18M9 9v11" />,
    "routeros-operations": (
      <path d="M3 6h7m4 0h7M3 12h12m4 0h2M3 18h3m4 0h11M10 4h4v4h-4zM15 10h4v4h-4zM6 16h4v4H6z" />
    ),
    "address-lists": <path d="M4 6h16M4 12h16M4 18h16M8 4v16" />,
    logs: (
      <path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 8h1m3 0h6M7 12h1m3 0h6M7 16h1m3 0h4" />
    ),
    files: (
      <>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
        <path d="M12 16v-5" />
        <path d="m9.5 13 2.5-2.5 2.5 2.5" />
      </>
    ),
    terminal: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="m7 9 3 3-3 3" />
        <path d="M13 15h4" />
      </>
    ),
    drift: (
      <>
        <path d="M12 22c5.5 0 10-4.5 10-10S17.5 2 12 2 2 6.5 2 12s4.5 10 10 10Z" />
        <path d="M9 12l2 2 4-4" />
        <path d="M12 6v2M12 16v2M6 12h2M16 12h2" />
      </>
    ),
    simulator: (
      <>
        <path d="M4 6h6" />
        <path d="M4 12h10" />
        <path d="M4 18h4" />
        <path d="m14 15 3 3 5-6" />
      </>
    ),
    attacks: (
      <>
        <path d="M12 3 4 6v6c0 4.4 3.4 7.9 8 9 4.6-1.1 8-4.6 8-9V6Z" />
        <path d="m9.5 12 2 2 3.5-4" />
      </>
    ),
    explain: (
      <>
        <path d="M4 5h11a2 2 0 0 1 2 2v13" />
        <path d="M4 5v13a2 2 0 0 0 2 2h11" />
        <path d="M8 9h6" />
        <path d="M8 13h4" />
      </>
    ),
    schedules: (
      <>
        <circle cx="12" cy="13" r="8" />
        <path d="M12 9v4l2.5 2" />
        <path d="M5 3 2.5 5.5" />
        <path d="m19 3 2.5 2.5" />
      </>
    ),
    policies: (
      <>
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
        <path d="M14 3v5h5" />
        <path d="m9 14 2 2 4-4" />
      </>
    ),
    txn: (
      <>
        <rect x="3" y="4" width="7" height="6" rx="1.5" />
        <rect x="14" y="14" width="7" height="6" rx="1.5" />
        <path d="M10 7h4a3 3 0 0 1 3 3v4" />
        <path d="M14 17h-4a3 3 0 0 1-3-3v-4" />
      </>
    ),
    plan: (
      <>
        <circle cx="6" cy="6" r="2.3" />
        <circle cx="6" cy="18" r="2.3" />
        <circle cx="18" cy="8" r="2.3" />
        <path d="M6 8.3v7.4M8.3 6H13a3 3 0 0 1 3 3v0" />
      </>
    ),
    s3: (
      <>
        <ellipse cx="12" cy="6" rx="7" ry="2.6" />
        <path d="M5 6v12c0 1.5 3.1 2.6 7 2.6s7-1.1 7-2.6V6" />
        <path d="M5 12c0 1.5 3.1 2.6 7 2.6s7-1.1 7-2.6" />
      </>
    ),
    backups: (
      <>
        <path d="M3 6.5 5 3.5h14l2 3" />
        <rect x="3" y="6.5" width="18" height="14" rx="2" />
        <path d="M9.5 12h5" />
      </>
    ),
    modules: (
      <>
        <rect x="3" y="5" width="18" height="6" rx="3" />
        <circle cx="8" cy="8" r="1.5" />
        <rect x="3" y="13" width="18" height="6" rx="3" />
        <circle cx="16" cy="16" r="1.5" />
      </>
    ),
    config: (
      <>
        <path d="M4 7h8M16 7h4M4 17h4M12 17h8" />
        <circle cx="14" cy="7" r="2.2" />
        <circle cx="10" cy="17" r="2.2" />
      </>
    ),
    feedback: (
      <>
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        <path d="M12 7v4" />
        <circle cx="12" cy="14" r="0.8" fill="currentColor" stroke="none" />
      </>
    ),
    alerts: (
      <>
        <path d="M12 4a5 5 0 0 0-5 5v3.5L5.5 15h13L17 12.5V9a5 5 0 0 0-5-5z" />
        <path d="M10 18a2 2 0 0 0 4 0" />
      </>
    ),
    releases: (
      <>
        <path d="M12 3v12" />
        <path d="M8 11l4 4 4-4" />
        <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
      </>
    ),
    capsman: (
      <>
        <path d="M5 12a7 7 0 0 1 14 0" />
        <path d="M8.5 12a3.5 3.5 0 0 1 7 0" />
        <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
        <path d="M12 13.4V20" />
      </>
    ),
    sessions: <path d="M5 4h14v5H5zM5 15h14v5H5zM9 9v6m6-6v6" />,
    feed: <path d="M4 6h16M4 12h16M4 18h10" />,
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
