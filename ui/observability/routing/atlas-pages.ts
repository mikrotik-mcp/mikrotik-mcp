import {
  BookOpen,
  CircuitBoard,
  Clapperboard,
  ClipboardCheck,
  GitCompare,
  KeyRound,
  ListFilter,
  Network,
  Radar,
  ScanLine,
  TableProperties,
  TerminalSquare,
  UsersRound,
  Vault,
} from "lucide-react";

export const atlasPages = [
  {
    id: "knowledge-base",
    tip: "Select a result to read it. Switch to Examples or Warnings to keep searching the same topic.",
    label: "Knowledge Base",
    sub: "Search RouterOS manuals, worked examples and warnings.",
    icon: BookOpen,
    group: "intelligence",
    collections: ["manual", "examples", "warnings"],
  },
  {
    id: "command-explorer",
    tip: "Use a short field name in CLI properties or an exact slash-separated path in Command history.",
    label: "Command Explorer",
    sub: "Look up a CLI property or trace a command across RouterOS versions.",
    icon: TerminalSquare,
    group: "intelligence",
    collections: ["properties", "history"],
  },
  {
    id: "version-intelligence",
    tip: "Choose two distinct versions. An empty path diff can still have changelog entries.",
    label: "Version Intelligence",
    sub: "Compare command trees and read release notes by version.",
    icon: GitCompare,
    group: "intelligence",
    collections: ["diff", "changes"],
  },
  {
    id: "upgrade-analyzer",
    tip: "Take a fresh snapshot first. Check packages, hardware and values separately.",
    label: "Upgrade Analyzer",
    sub: "Check a saved router snapshot against a target release.",
    icon: ScanLine,
    group: "intelligence",
    collections: ["upgrade"],
  },
  {
    id: "hardware-explorer",
    tip: "Compare the same packet size and test profile. The reported rates are lab measurements.",
    label: "Hardware Explorer",
    sub: "Compare boards, inspect benchmarks and size your next router.",
    icon: CircuitBoard,
    group: "intelligence",
    collections: ["hardware", "benchmarks", "recommend"],
  },
  {
    id: "the-dude",
    tip: "These are archived documentation pages. Source opens the preserved copy.",
    label: "The Dude",
    sub: "Explore archived guides for maps, discovery and probes.",
    icon: Radar,
    group: "intelligence",
    collections: ["dude"],
  },
  {
    id: "video-library",
    tip: "Select a timestamp to play the video from the matching passage.",
    label: "Video Library",
    sub: "Search transcripts and jump to the matching moment.",
    icon: Clapperboard,
    group: "intelligence",
    collections: ["videos"],
  },
  {
    id: "parallel-execution",
    tip: "Arguments apply to every selected router. Failures are isolated per router.",
    label: "Parallel Execution",
    sub: "Run one read across selected routers, four at a time.",
    icon: Network,
    group: "fleet",
    collections: [],
  },
  {
    id: "query-builder",
    tip: "Start with a tabular read. Filtering happens before aggregation and projection.",
    label: "Query Builder",
    sub: "Filter, group, sort and project router records with a visual query or jq.",
    icon: ListFilter,
    group: "fleet",
    collections: [],
  },
  {
    id: "result-explorer",
    tip: "Only the last run in this tab is available. Clearing results or reloading removes it.",
    label: "Result Explorer",
    sub: "Compare the latest fleet response by device, status and content.",
    icon: TableProperties,
    group: "fleet",
    collections: [],
  },
  {
    id: "approval-center",
    tip: "One approval allows one retry with the same arguments before expiry.",
    label: "Approval Center",
    sub: "Set review thresholds and decide which requests may proceed.",
    icon: ClipboardCheck,
    group: "governance",
    collections: [],
  },
  {
    id: "four-eyes-review",
    tip: "A different administrator needs an expiring JWT and a distinct subject.",
    label: "Four-Eyes Review",
    sub: "Require a second administrator to review each protected change.",
    icon: UsersRound,
    group: "governance",
    collections: [],
  },
  {
    id: "credential-vault",
    tip: "Use the group path relative to the vault root. The master password stays on the server.",
    label: "Credential Vault",
    sub: "Connect KeePass and review the source of each router identity.",
    icon: Vault,
    group: "governance",
    collections: [],
  },
  {
    id: "password-rotation",
    tip: "Use an exclusive REST account. Passwords change on future service starts.",
    label: "Password Rotation",
    sub: "Plan startup password changes for dedicated REST accounts.",
    icon: KeyRound,
    group: "governance",
    collections: [],
  },
] as const;
export type AtlasPage = (typeof atlasPages)[number];
export type AtlasId = AtlasPage["id"];

export function mapAtlasPages<T>(map: (page: AtlasPage) => T) {
  return Object.fromEntries(atlasPages.map((page) => [page.id, map(page)])) as Record<AtlasId, T>;
}

export const atlasSections = [
  {
    id: "intelligence",
    label: "RouterOS Intelligence",
    description: "Documentation, release evidence and hardware",
    topics: [
      {
        label: "Knowledge",
        views: atlasPages.filter((page) => page.group === "intelligence").map((page) => page.id),
      },
    ],
  },
  {
    id: "fleet",
    label: "Fleet Operations",
    description: "Parallel reads, queries and results",
    topics: [
      {
        label: "Reads",
        views: atlasPages.filter((page) => page.group === "fleet").map((page) => page.id),
      },
    ],
  },
  {
    id: "governance",
    label: "Security & Governance",
    description: "Review policies and credential sources",
    topics: [
      {
        label: "Controls",
        views: atlasPages.filter((page) => page.group === "governance").map((page) => page.id),
      },
    ],
  },
];
