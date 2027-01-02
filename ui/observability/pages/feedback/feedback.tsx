import { displayDateTime } from "../../lib/display-date";
import { BlockMarkdown, InlineMarkdown } from "../../components/markdown";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { LoadingState } from "../../components/loading-state";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, FormEvent, ReactElement, ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  CircleDotDashed,
  CircleCheck,
  CircleSlash,
  Radio,
  Files,
  TriangleAlert,
  Timer,
  GitPullRequest,
  Router,
  Copy,
  ExternalLink,
  Filter,
  Flame,
  GitMerge,
  GripVertical,
  History,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import type {
  FeedbackImpact,
  FeedbackIssue,
  FeedbackKind,
  FeedbackListResult,
  FeedbackOccurrence,
  FeedbackStatus,
  FeedbackSummary,
  SubmitFeedbackResult,
} from "../../../../src/feedback/types";
import { feedbackImpacts, feedbackKinds, feedbackStatuses } from "../../../../src/feedback/types";
import { api, deleteJson, postJson, withToken } from "../../services/api";
import type { DevicesPayload } from "../../types";
import { CopyButton } from "../../components/atoms";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { ScrollArea } from "../../components/ui/scroll-area";
import { Column } from "../../components/ui/kanban-board";
import { RollingNumber } from "../../components/ui/rolling-number";
import { CopyButton as CopyPrompt } from "../../components/ui/copy-button";
import {
  Checkbox,
  DetailBlock,
  DetailList,
  Field,
  RowDrawer,
  RowMenu,
  RowMore,
  Select,
  TextArea,
  TextInput,
} from "../../kit";
import {
  MonitorButton,
  MonitorDialog,
  MonitorEmpty,
  MonitorNote,
  MonitorSearch,
  MonitorSelect,
  Segmented,
  StatusBadge,
  StatusDot,
} from "../../components/monitoring-ui";
import type { Tone } from "../../components/monitoring-ui";
import { toast } from "../../lib/toast-action";
import "../../styles/monitoring.css";
import "./feedback.css";

const BOARD_PAGE_SIZE = 100;

type SwimlaneBy = "none" | "impact" | "kind" | "device";
type SortBy = "occurrences" | "recent" | "impact" | "first_seen";

const KIND_LABELS: Record<FeedbackKind, string> = {
  bug: "Bug",
  missing_tool: "Missing tool",
  missing_param: "Missing param",
  confusing_schema: "Confusing schema",
  unexpected_output: "Unexpected output",
  performance: "Performance",
  docs_gap: "Docs gap",
  feature_request: "Feature request",
};

const IMPACT_LABELS: Record<FeedbackImpact, string> = {
  blocker: "Blocker",
  degraded: "Degraded",
  friction: "Friction",
  suggestion: "Suggestion",
};

const IMPACT_HINTS: Record<FeedbackImpact, string> = {
  blocker: "Task failed completely",
  degraded: "Needed raw CLI fallback",
  friction: "Extra calls or retries",
  suggestion: "Polish or ergonomics",
};

const KIND_DESCRIPTIONS: Record<FeedbackKind, string> = {
  bug: "Tool threw an error or generated invalid RouterOS CLI",
  missing_tool: "No dedicated MCP tool exists for this RouterOS operation",
  missing_param: "Dedicated tool exists, but lacks a needed RouterOS flag",
  confusing_schema: "Parameter names, types, or descriptions misled the model",
  unexpected_output: "Tool succeeded, but output format was truncated or unclear",
  performance: "Slow response, timeout, or excessive token payload",
  docs_gap: "Missing guidance in tool description or knowledge resources",
  feature_request: "New workflow helper, composite tool, or safety guard",
};

const STATUS_LABELS: Record<FeedbackStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  resolved: "Resolved",
  wont_fix: "Won’t fix",
};

const LANE_ICONS = {
  open: CircleDashed,
  in_progress: CircleDotDashed,
  resolved: CircleCheck,
  wont_fix: CircleSlash,
};
const LANE_SUBTITLES: Record<FeedbackStatus, string> = {
  open: "New reports to triage",
  in_progress: "Fixes under investigation",
  resolved: "Verified fixes and workarounds",
  wont_fix: "Closed without changes",
};

const KIND_RISK: Record<FeedbackKind, string> = {
  bug: "destructive",
  missing_tool: "write",
  missing_param: "write",
  confusing_schema: "idem",
  unexpected_output: "idem",
  performance: "write",
  docs_gap: "read",
  feature_request: "read",
};

function impactTone(impact: FeedbackImpact): Tone {
  if (impact === "blocker") return "bad";
  if (impact === "degraded" || impact === "friction") return "warn";
  return "default";
}

function statusTone(status: FeedbackStatus): Tone {
  if (status === "resolved") return "good";
  if (status === "in_progress") return "brand";
  if (status === "open") return "warn";
  return "default";
}

function formatAgo(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

function formatDate(ts: number): string {
  try {
    return displayDateTime(new Date(ts));
  } catch {
    return String(ts);
  }
}

async function patchFeedback(
  id: number,
  body: Record<string, unknown>,
): Promise<{
  ok?: boolean;
  issue?: FeedbackIssue;
  memorySynced?: boolean;
  summary?: FeedbackSummary;
  error?: string;
}> {
  const res = await fetch(withToken(`/api/feedback/${id}`), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result?.ok)
    throw new Error(result?.error || "Could not save this feedback report.");
  return result;
}

function buildAiFixPrompt(issue: FeedbackIssue, occurrences: FeedbackOccurrence[] = []): string {
  const devices = [
    ...new Set(
      [issue.lastDevice, ...occurrences.map((o) => o.device)].filter((x): x is string =>
        Boolean(x),
      ),
    ),
  ];
  const rosVersions = [
    ...new Set(
      [issue.lastRouterosVersion, ...occurrences.map((o) => o.routerosVersion)].filter(
        (x): x is string => Boolean(x),
      ),
    ),
  ];
  const models = [
    ...new Set(
      [issue.lastAgentModel, ...occurrences.map((o) => o.agentModel)].filter((x): x is string =>
        Boolean(x),
      ),
    ),
  ];

  const lines = [
    "# Role",
    "You are a Staff TypeScript, MCP (Model Context Protocol), and MikroTik RouterOS Systems Engineer working on the `mikrotik-mcp` repository.",
    "You have deep expertise in RouterOS v6/v7 CLI command builders (`Cmd`), Zod strict input schemas, multi-router SSH execution, and MCP tool registration.",
    "",
    "# Objective",
    `Resolve LLM tool-feedback issue #${issue.id}: **${issue.title}**`,
    "",
    "# Telemetry & Environment Context",
    `- **Feedback ID:** #${issue.id} (fingerprint \`${issue.fingerprint}\`)`,
    `- **Category:** ${KIND_LABELS[issue.kind]} (\`${issue.kind}\`)`,
    `- **Impact Severity:** ${IMPACT_LABELS[issue.impact]} (\`${issue.impact}\`)`,
    `- **Status:** ${STATUS_LABELS[issue.status]} (\`${issue.status}\`)`,
    `- **Operation / Tool / CLI Path:** \`${issue.operation ?? "(general)"}\``,
    `- **Deduplicated Sightings:** ×${issue.occurrences}${issue.reopenedCount > 0 ? ` (reopened ${issue.reopenedCount}× after prior fix)` : ""}`,
    `- **First / Last Seen:** ${formatDate(issue.firstSeenAt)} → ${formatDate(issue.lastSeenAt)}`,
    `- **Devices Affected:** ${devices.length ? devices.join(", ") : "—"}`,
    `- **RouterOS Versions:** ${rosVersions.length ? rosVersions.map((v) => `v${v}`).join(", ") : "—"}`,
    `- **Reporting AI Models:** ${models.length ? models.join(", ") : "—"}`,
    ...(issue.tags.length ? [`- **Subsystem Tags:** ${issue.tags.join(", ")}`] : []),
    "",
    "# Problem Description",
    issue.detail,
  ];
  if (issue.actualError) {
    lines.push("", "# Actual Error / RouterOS Output", "```text", issue.actualError, "```");
  }
  if (issue.expected) {
    lines.push("", "# Expected Behavior", issue.expected);
  }
  if (issue.workaround) {
    lines.push("", "# Current Workaround Used by LLM", issue.workaround);
  }
  if (issue.suggestedFix) {
    lines.push("", "# Suggested Fix Proposal", issue.suggestedFix);
  }
  lines.push(
    "",
    "# Engineering Requirements & Constraints",
    "1. **Root-Cause Investigation:** Locate the relevant tool module in `src/tools/` (or create a dedicated tool if `kind` is `missing_tool`) and inspect how arguments are validated and compiled into RouterOS CLI commands.",
    "2. **Safe Command Building:** Use `Cmd` builders (`src/core/cmd.ts`) and strict Zod schemas so no unsanitized argument can ever reach RouterOS in command position.",
    "3. **Schema & Catalog Sync:** If you add or modify tool schemas, run `bun run gen` to regenerate `schemas/` and reference docs.",
    "4. **Verification Gate:** Add or update unit tests in `tests/` covering the exact failure or new capability, then run `bun run test:types && bun run test && bun run lint`.",
    `5. **Close the Feedback Loop:** Once verified, call \`update_feedback\` with \`id: ${issue.id}\`, \`status: "resolved"\`, \`resolution_note\`, \`replacement_tool\`, and \`fixed_in_version\` (using **bold** for important tool names and paths) so the fix is synced to MCP Memory (\`mcp-tool-feedback\`).`,
  );
  return lines.join("\n");
}

function buildBatchAiFixPrompt(issues: FeedbackIssue[]): string {
  if (issues.length === 0) return "";
  if (issues.length === 1) return buildAiFixPrompt(issues[0]!);

  const totalSightings = issues.reduce((sum, i) => sum + i.occurrences, 0);
  const devices = [
    ...new Set(issues.map((i) => i.lastDevice).filter((x): x is string => Boolean(x))),
  ];
  const rosVersions = [
    ...new Set(issues.map((i) => i.lastRouterosVersion).filter((x): x is string => Boolean(x))),
  ];
  const models = [
    ...new Set(issues.map((i) => i.lastAgentModel).filter((x): x is string => Boolean(x))),
  ];

  const lines: string[] = [
    "# Role",
    "You are a Staff TypeScript, MCP (Model Context Protocol), and MikroTik RouterOS Systems Engineer working on the `mikrotik-mcp` repository.",
    "You have deep expertise in RouterOS v6/v7 CLI command builders (`Cmd`), Zod strict input schemas, multi-router SSH execution, and MCP tool registration.",
    "",
    "# Objective",
    `Resolve a batch of **${issues.length} LLM tool-feedback issues** (totaling **×${totalSightings}** sightings):`,
    ...issues.map(
      (i) =>
        `- **#${i.id}** [${KIND_LABELS[i.kind]} · ${IMPACT_LABELS[i.impact]} · ×${i.occurrences}] \`${i.operation ?? "(general)"}\` — ${i.title}`,
    ),
    "",
    "# Aggregated Telemetry & Environment Context",
    `- **Selected Issue IDs:** ${issues.map((i) => `#${i.id}`).join(", ")}`,
    `- **Total Sightings:** ×${totalSightings}`,
    `- **Devices Affected:** ${devices.length ? devices.join(", ") : "—"}`,
    `- **RouterOS Versions:** ${rosVersions.length ? rosVersions.map((v) => `v${v}`).join(", ") : "—"}`,
    `- **Reporting AI Models:** ${models.length ? models.join(", ") : "—"}`,
  ];

  for (const issue of issues) {
    lines.push(
      "",
      "---",
      `## Issue #${issue.id}: ${issue.title}`,
      `- **Category:** ${KIND_LABELS[issue.kind]} (\`${issue.kind}\`) · **Impact:** ${IMPACT_LABELS[issue.impact]} (\`${issue.impact}\`) · **Status:** ${STATUS_LABELS[issue.status]} (\`${issue.status}\`)`,
      `- **Operation / Tool / CLI Path:** \`${issue.operation ?? "(general)"}\``,
      `- **Sightings:** ×${issue.occurrences}${issue.reopenedCount > 0 ? ` (reopened ${issue.reopenedCount}×)` : ""} · **Fingerprint:** \`${issue.fingerprint}\``,
      `- **Device / RouterOS / Agent:** ${issue.lastDevice ?? "—"} / ${issue.lastRouterosVersion ? `v${issue.lastRouterosVersion}` : "—"} / ${issue.lastAgentModel ?? "—"}`,
      "",
      "### Problem Description",
      issue.detail,
    );
    if (issue.actualError) {
      lines.push("", "### Actual Error / RouterOS Output", "```text", issue.actualError, "```");
    }
    if (issue.expected) {
      lines.push("", "### Expected Behavior", issue.expected);
    }
    if (issue.workaround) {
      lines.push("", "### Current Workaround", issue.workaround);
    }
    if (issue.suggestedFix) {
      lines.push("", "### Suggested Fix", issue.suggestedFix);
    }
  }

  lines.push(
    "",
    "---",
    "# Engineering Requirements & Constraints",
    "1. **Root-Cause Investigation:** Address each feedback item above in `src/tools/` (fixing existing tool schemas/builders or adding dedicated tools for `missing_tool` items).",
    "2. **Safe Command Building:** Use `Cmd` builders (`src/core/cmd.ts`) and strict Zod schemas so no unsanitized argument can ever reach RouterOS in command position.",
    "3. **Schema & Catalog Sync:** Run `bun run gen` after adding or modifying tool schemas.",
    "4. **Verification Gate:** Add or update unit tests in `tests/` covering every resolved item, then run `bun run test:types && bun run test && bun run lint`.",
    '5. **Close the Feedback Loop:** Call `update_feedback` for each resolved issue ID with `status: "resolved"`, `resolution_note`, `replacement_tool`, and `fixed_in_version` (using **bold** for key terms) so all fixes are synced to MCP Memory.',
  );

  return lines.join("\n");
}

function FeedbackTitle({ issue }: { issue: FeedbackIssue }) {
  return (
    <>
      #{issue.id} · <InlineMarkdown text={issue.title} />
    </>
  );
}

function FeedbackNote({
  label,
  help,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  help: string;
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
}) {
  const [editing, setEditing] = useState(false);
  const showInput = editing || !value.trim();
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <strong>{label}</strong>
        {value.trim() && (
          <MonitorButton
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`${editing ? "Preview" : "Edit"} ${label}`}
            onClick={() => setEditing(!editing)}
          >
            {editing ? "Preview" : "Edit"}
          </MonitorButton>
        )}
      </div>
      {showInput ? (
        <Field help={help}>
          <TextArea
            aria-label={label}
            rows={3}
            value={value}
            onChange={(text) => {
              setEditing(true);
              onChange(text);
            }}
            placeholder={placeholder}
          />
        </Field>
      ) : (
        <BlockMarkdown text={value} />
      )}
    </div>
  );
}

function KindBadge({ kind }: { kind: FeedbackKind }): ReactNode {
  return (
    <span className="monitor-risk" data-risk={KIND_RISK[kind] ?? "read"}>
      {KIND_LABELS[kind]}
    </span>
  );
}

function OccurrencePill({ count, reopened }: { count: number; reopened: number }): ReactNode {
  return (
    <span
      className="monitor-chip font-mono font-semibold tabular-nums"
      title={
        reopened > 0
          ? `Reported ${count} times (reopened ${reopened}× after resolution)`
          : `Reported ${count} time${count === 1 ? "" : "s"} (deduplicated)`
      }
    >
      ×{count}
      {reopened > 0 ? ` · ↺${reopened}` : ""}
    </span>
  );
}

interface ParsedSearch {
  plainQuery: string;
  tokens: { key: string; value: string; raw: string }[];
}

function parseSmartQuery(raw: string): ParsedSearch {
  const tokens: { key: string; value: string; raw: string }[] = [];
  const plainParts: string[] = [];
  const regex = /\b(kind|impact|status|tool|op|device|ros|tag|is|has):([^\s]+)|([^\s]+)/gi;
  for (const match of raw.matchAll(regex)) {
    if (match[1] && match[2]) {
      tokens.push({
        key: match[1].toLowerCase(),
        value: match[2].toLowerCase(),
        raw: match[0],
      });
    } else if (match[3]) {
      plainParts.push(match[3]);
    }
  }
  return {
    plainQuery: plainParts.join(" ").trim(),
    tokens,
  };
}

function matchesSmartTokens(
  item: FeedbackIssue,
  tokens: { key: string; value: string }[],
  deviceFilter: string,
  rosFilter: string,
  quickPresets: Set<string>,
): boolean {
  if (deviceFilter !== "all" && (item.lastDevice ?? "") !== deviceFilter) return false;
  if (rosFilter !== "all" && (item.lastRouterosVersion ?? "") !== rosFilter) return false;

  if (quickPresets.has("blockers") && item.impact !== "blocker") return false;
  if (quickPresets.has("hot") && item.occurrences < 3) return false;
  if (quickPresets.has("missing_tool") && item.kind !== "missing_tool") return false;
  if (quickPresets.has("reopened") && item.reopenedCount === 0) return false;
  if (
    quickPresets.has("has_fix") &&
    !item.resolutionNote &&
    !item.workaround &&
    !item.replacementTool
  )
    return false;
  if (quickPresets.has("memory_synced") && !item.memoryFactId) return false;
  if (quickPresets.has("github_linked") && !item.githubIssueUrl) return false;

  for (const { key, value } of tokens) {
    if (key === "kind" && !item.kind.toLowerCase().includes(value)) return false;
    if (key === "impact" && !item.impact.toLowerCase().includes(value)) return false;
    if (key === "status" && !item.status.toLowerCase().includes(value)) return false;
    if (
      (key === "tool" || key === "op") &&
      !(item.operation ?? "").toLowerCase().includes(value) &&
      !(item.replacementTool ?? "").toLowerCase().includes(value)
    )
      return false;
    if (key === "device" && !(item.lastDevice ?? "").toLowerCase().includes(value)) return false;
    if (key === "ros" && !(item.lastRouterosVersion ?? "").toLowerCase().includes(value))
      return false;
    if (key === "tag" && !item.tags.some((t) => t.toLowerCase().includes(value))) return false;
    if (key === "is" || key === "has") {
      if (value === "hot" && item.occurrences < 3) return false;
      if (value === "blocker" && item.impact !== "blocker") return false;
      if (value === "reopened" && item.reopenedCount === 0) return false;
      if (value === "memory" && !item.memoryFactId) return false;
      if (value === "github" && !item.githubIssueUrl) return false;
      if (value === "workaround" && !item.workaround) return false;
      if (value === "fix" && !item.resolutionNote && !item.replacementTool && !item.fixedInVersion)
        return false;
    }
  }
  return true;
}

function NewFeedbackDialog({
  open,
  onClose,
  onSaved,
  initialStatus = "open",
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (res: SubmitFeedbackResult, targetStatus: FeedbackStatus) => void;
  initialStatus?: FeedbackStatus;
}): ReactNode {
  const [targetStatus, setTargetStatus] = useState<FeedbackStatus>(initialStatus);
  const [kind, setKind] = useState<FeedbackKind>("missing_tool");
  const [impact, setImpact] = useState<FeedbackImpact>("degraded");
  const [operation, setOperation] = useState("");
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [expected, setExpected] = useState("");
  const [actualError, setActualError] = useState("");
  const [workaround, setWorkaround] = useState("");
  const [suggestedFix, setSuggestedFix] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) setTargetStatus(initialStatus);
  }, [open, initialStatus]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await postJson<SubmitFeedbackResult & { error?: string }>("/api/feedback", {
        kind,
        impact,
        operation: operation.trim() || undefined,
        title: title.trim(),
        detail: detail.trim(),
        expected: expected.trim() || undefined,
        actual_error: actualError.trim() || undefined,
        workaround: workaround.trim() || undefined,
        suggested_fix: suggestedFix.trim() || undefined,
      });
      if (res.error) throw new Error(res.error);
      onSaved(res, targetStatus);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit feedback");
    } finally {
      setBusy(false);
    }
  };

  const canSubmit = !busy && title.trim().length >= 3 && detail.trim().length >= 3;

  return (
    <MonitorDialog
      open={open}
      onOpenChange={(next) => {
        if (!busy && !next) onClose();
      }}
      eyebrow={`Tool feedback & telemetry · ${STATUS_LABELS[targetStatus]} column`}
      title="File tool feedback"
      description="Reports are automatically deduplicated by tool name, normalized error skeleton, and semantic similarity."
      width={680}
      dismissible={false}
      closeDisabled={busy}
      footer={
        <>
          <span className="flex-1 text-xs text-muted-foreground">
            Deduplication merges repeat reports into the existing issue automatically.
          </span>
          <MonitorButton variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </MonitorButton>
          <MonitorButton
            variant="primary"
            type="submit"
            form="feedback-new-form"
            disabled={!canSubmit}
            icon={<Check aria-hidden="true" />}
          >
            {busy ? "Submitting…" : "Submit feedback"}
          </MonitorButton>
        </>
      }
    >
      <form id="feedback-new-form" className="monitor-dialog-body fb-modal-form" onSubmit={submit}>
        {error && (
          <MonitorNote tone="bad" role="alert">
            {error}
          </MonitorNote>
        )}

        {/* Section 1: Classification & Workflow Target */}
        <div className="fb-modal-section">
          <div className="fb-modal-section-title">
            <span>1. Classification & Target Column</span>
            <StatusBadge tone={statusTone(targetStatus)} quiet>
              {STATUS_LABELS[targetStatus]}
            </StatusBadge>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Category" help={KIND_DESCRIPTIONS[kind]}>
              <Select
                label="Category"
                value={kind}
                onChange={(v) => setKind(v as FeedbackKind)}
                options={feedbackKinds.map((k) => ({
                  value: k,
                  label: KIND_LABELS[k],
                  description: KIND_DESCRIPTIONS[k],
                }))}
              />
            </Field>
            <Field
              label="Operation or tool name"
              optional="optional"
              help="MCP tool name or RouterOS CLI path"
            >
              <TextInput
                mono
                value={operation}
                onChange={setOperation}
                placeholder="e.g. create_wireguard_peer or /ip/dns/cache"
              />
            </Field>
          </div>

          <Field label="Impact severity">
            <div className="fb-impact-grid" role="radiogroup" aria-label="Impact severity">
              {feedbackImpacts.map((imp) => (
                <button
                  key={imp}
                  type="button"
                  role="radio"
                  aria-checked={impact === imp}
                  className="monitor-choice"
                  onClick={() => setImpact(imp)}
                >
                  <span className="flex items-center gap-1.5">
                    <StatusDot tone={impactTone(imp)} />
                    <b className="font-semibold">{IMPACT_LABELS[imp]}</b>
                  </span>
                  <small>{IMPACT_HINTS[imp]}</small>
                </button>
              ))}
            </div>
          </Field>

          <Field label="Initial board column">
            <Segmented
              label="Initial board column"
              value={targetStatus}
              onChange={(v) => setTargetStatus(v)}
              options={feedbackStatuses.map((s) => ({
                value: s,
                label: STATUS_LABELS[s],
              }))}
            />
          </Field>
        </div>

        {/* Section 2: Core Issue Summary & Details */}
        <div className="fb-modal-section">
          <div className="fb-modal-section-title">
            <span>2. Problem Summary & Details</span>
            <span>Required</span>
          </div>

          <Field
            label="Title"
            help="Concise one-line summary of the bug, missing capability, or schema issue"
          >
            <TextInput
              value={title}
              onChange={setTitle}
              placeholder="e.g. Missing dedicated tool to flush DNS cache without raw CLI"
              required
            />
          </Field>

          <Field
            label="What happened?"
            help="Describe what was attempted, what failed or was missing, and how it affected the task (never include secrets)"
          >
            <TextArea
              rows={3}
              value={detail}
              onChange={setDetail}
              placeholder="Detailed context of the tool call or missing RouterOS parameter…"
              required
            />
          </Field>
        </div>

        {/* Section 3: Diagnostics, Workaround & Fix Guidance */}
        <div className="fb-modal-section">
          <div className="fb-modal-section-title">
            <span>3. Diagnostics, Workaround & Guidance</span>
            <span>Optional · Shared with AI</span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Actual error output" optional="optional">
              <TextInput
                mono
                value={actualError}
                onChange={setActualError}
                placeholder="RouterOS or Zod validation error…"
              />
            </Field>
            <Field label="Expected behavior" optional="optional">
              <TextInput
                value={expected}
                onChange={setExpected}
                placeholder="What the tool should return or execute…"
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label="Workaround for future AI sessions"
              optional="optional"
              help="Returned automatically when an agent hits this issue"
            >
              <TextInput
                value={workaround}
                onChange={setWorkaround}
                placeholder="e.g. Use invoke_tool with flush_dns_cache"
              />
            </Field>
            <Field
              label="Suggested engineering fix"
              optional="optional"
              help="Included in Copy AI Prompt & GitHub Issue"
            >
              <TextInput
                value={suggestedFix}
                onChange={setSuggestedFix}
                placeholder="Concrete schema or command-builder change…"
              />
            </Field>
          </div>
        </div>
      </form>
    </MonitorDialog>
  );
}

type Breakdown = "category" | "impact";

// The summary covers all reports, even when the board is filtered or paginated.
function FeedbackStats({
  summary,
  category,
  impact,
  operation,
  onFilter,
}: {
  summary?: FeedbackSummary;
  category: string;
  impact: string;
  operation: string;
  onFilter: (field: Breakdown | "operation", value: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [dimension, setDimension] = useState<Breakdown>("category");
  const total = summary?.totalIssues ?? 0;
  const rate = summary && total ? (100 * summary.resolvedIssues) / total : null;
  const selected = dimension === "category" ? category : impact;
  const entries = (
    dimension === "category"
      ? feedbackKinds.map((key) => ({
          key,
          label: KIND_LABELS[key],
          count: summary?.byKind[key] ?? 0,
        }))
      : feedbackImpacts.map((key) => ({
          key,
          label: IMPACT_LABELS[key],
          count: summary?.byImpact[key] ?? 0,
        }))
  )
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);
  const leaders = summary?.topOperations.slice(0, 3) ?? [];
  const repeats = summary?.repeatOccurrencesSaved ?? 0;

  return (
    <section
      className="fb-stats"
      aria-label="All feedback statistics"
      data-expanded={expanded || undefined}
    >
      <div className="fb-outcomes">
        <div
          className="fb-dial"
          role="img"
          aria-label={
            rate == null ? "No resolution rate yet" : `Resolution rate ${Math.round(rate)}%`
          }
        >
          <svg viewBox="0 0 120 108" aria-hidden="true">
            <path
              d="M 22 98 A 54 54 0 1 1 98 98"
              fill="none"
              stroke="currentColor"
              strokeWidth="5"
              pathLength="120"
              strokeDasharray="1 1.5"
            />
            <g fill="none" strokeWidth="8" strokeLinecap="round">
              <path d="M 28 92 A 45.25 45.25 0 1 1 92 92" stroke="var(--line-2)" />
              <path
                className="fb-sweep"
                d="M 28 92 A 45.25 45.25 0 1 1 92 92"
                pathLength="100"
                stroke="var(--success)"
                strokeDasharray="100"
                strokeDashoffset={100 - (rate ?? 0)}
                opacity={rate ? 1 : 0}
              />
            </g>
          </svg>
          <strong>
            {rate == null ? (
              "—"
            ) : (
              <>
                <RollingNumber value={Math.round(rate)} />%
              </>
            )}
          </strong>
          <span>Resolved</span>
        </div>
        <dl>
          {(
            [
              ["Reports", summary?.totalIssues, Files],
              ["Resolved", summary?.resolvedIssues, CircleCheck],
              [
                "Awaiting resolution",
                summary && summary.openIssues + summary.inProgressIssues,
                Timer,
              ],
              ["Active blockers", summary?.blockersOpen, TriangleAlert],
            ] as const
          ).map(([label, count, Icon]) => (
            <div key={label} data-alert={(label === "Active blockers" && !!count) || undefined}>
              <dt>
                <Icon aria-hidden="true" />
                {label}
              </dt>
              <dd>{count == null ? "—" : <RollingNumber value={count} />}</dd>
            </div>
          ))}
        </dl>
      </div>
      <button
        type="button"
        className="fb-stats-toggle"
        aria-expanded={expanded}
        aria-controls="fb-breakdown fb-ranking"
        onClick={() => setExpanded(!expanded)}
      >
        <Radio aria-hidden="true" />
        <span>{summary?.totalOccurrences ?? "—"} sightings</span>
        {expanded ? "Hide breakdown" : "Show breakdown"} <ChevronDown aria-hidden="true" />
      </button>
      <div className="fb-breakdown" id="fb-breakdown">
        <div className="fb-stats-head">
          <h2>Report mix</h2>
          <Segmented
            label="Report breakdown"
            value={dimension}
            onChange={setDimension}
            options={[
              { label: "Category", value: "category" },
              { label: "Impact", value: "impact" },
            ]}
          />
        </div>
        <div className="fb-ribbon" aria-hidden="true">
          {entries.map(({ key, count }) => (
            <i key={key} data-group={key} style={{ flexGrow: count }} />
          ))}
        </div>
        <div className="fb-legend">
          {entries.map(({ key, label, count }) => (
            <button
              type="button"
              key={key}
              data-group={key}
              aria-pressed={selected === key}
              title={`Filter by ${label} · ${Math.round((100 * count) / total)}%`}
              onClick={() => onFilter(dimension, selected === key ? "all" : key)}
            >
              <i aria-hidden="true" />
              <span>{label}</span>
              <b>{count}</b>
            </button>
          ))}
        </div>
        {summary && !total && <p>No reports yet</p>}
      </div>
      <div className="fb-ranking" id="fb-ranking">
        <div className="fb-stats-head">
          <h2>
            <Radio aria-hidden="true" /> Sightings{" "}
            <b>{summary ? <RollingNumber value={summary.totalOccurrences} /> : "—"}</b>
          </h2>
          {summary && (
            <span>
              {repeats} {repeats === 1 ? "repeat" : "repeats"}
            </span>
          )}
        </div>
        {leaders.map((op) => (
          <button
            key={op.operation}
            type="button"
            aria-pressed={op.operation === operation}
            disabled={op.operation === "(general)"}
            title={`${op.operation} · ${op.issues} ${op.issues === 1 ? "report" : "reports"} · ${op.occurrences} ${op.occurrences === 1 ? "sighting" : "sightings"}`}
            onClick={() => onFilter("operation", op.operation === operation ? "" : op.operation)}
          >
            <span>{op.operation}</span>
            <i aria-hidden="true">
              <i style={{ width: `${(100 * op.occurrences) / leaders[0]!.occurrences}%` }} />
            </i>
            <b>{op.occurrences}</b>
          </button>
        ))}
        {summary && !leaders.length && <p>No tool sightings yet</p>}
      </div>
    </section>
  );
}

export function FeedbackView({ devices }: { devices?: DevicesPayload | null }): ReactNode {
  const [page, setPage] = useState<FeedbackListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [swimlaneBy, setSwimlaneBy] = useState<SwimlaneBy>("none");

  const [kindFilter, setKindFilter] = useState<string>("all");
  const [impactFilter, setImpactFilter] = useState<string>("all");
  const [operationFilter, setOperationFilter] = useState<string>("");
  const [deviceFilter, setDeviceFilter] = useState<string>("all");
  const [rosFilter, setRosFilter] = useState<string>("all");
  const [quickPresets, setQuickPresets] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortBy>("occurrences");
  const [offset, setOffset] = useState(0);
  const [version, setVersion] = useState(0);

  // Optimistic status map for instant board transitions
  const [optimisticStatuses, setOptimisticStatuses] = useState<Record<number, FeedbackStatus>>({});
  const [draggingIds, setDraggingIds] = useState<number[]>([]);

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const hasSelection = selectedIds.size > 0;
  useEffect(() => {
    if (!hasSelection) return;
    const clearOnEscape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector('[role="menu"], [role="dialog"], [role="listbox"]')
      ) {
        setSelectedIds(new Set());
      }
    };
    window.addEventListener("keydown", clearOnEscape);
    return () => window.removeEventListener("keydown", clearOnEscape);
  }, [hasSelection]);
  const lastClickedIdRef = useRef<number | null>(null);
  const shiftHeldRef = useRef(false);
  const [activeId, selectIssue] = useState<number | null>(null);
  const [drawerTab, setDrawerTab] = useState<string>("overview");
  const [detailData, setDetailData] = useState<{
    issue: FeedbackIssue;
    occurrences: FeedbackOccurrence[];
    similar: { issue: FeedbackIssue; similarity: number }[];
  } | null>(null);

  const [resolutionEdit, setResolutionDraft] = useState<string>();
  const [workaroundEdit, setWorkaroundDraft] = useState<string>();
  const setActiveId = (id: number | null) => {
    selectIssue(id);
    setResolutionDraft(undefined);
    setWorkaroundDraft(undefined);
  };
  const [fixedVersionDraft, setFixedVersionDraft] = useState("");
  const [replacementToolDraft, setReplacementToolDraft] = useState("");
  const [syncToMemory, setSyncToMemory] = useState(true);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [creating, setCreating] = useState(false);
  const [createInitialStatus, setCreateInitialStatus] = useState<FeedbackStatus>("open");

  const parsedSearch = useMemo(() => parseSmartQuery(query), [query]);

  const refresh = () => {
    setLoading(true);
    setError("");
    setVersion((v) => v + 1);
  };

  useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      const params = new URLSearchParams({
        status: "all",
        sort,
        limit: String(BOARD_PAGE_SIZE),
        offset: String(offset),
      });
      if (kindFilter !== "all") params.set("kind", kindFilter);
      if (impactFilter !== "all") params.set("impact", impactFilter);
      if (operationFilter) params.set("operation", operationFilter);
      if (parsedSearch.plainQuery) params.set("query", parsedSearch.plainQuery);

      try {
        const res = await api<FeedbackListResult>(
          `/api/feedback?${params.toString()}`,
          abort.signal,
        );
        if (!abort.signal.aborted) {
          setPage(res);
          setOptimisticStatuses({});
          setError("");
        }
      } catch (err) {
        if (!abort.signal.aborted) {
          setError(err instanceof Error ? err.message : "Failed to load tool feedback");
        }
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => abort.abort();
  }, [kindFilter, impactFilter, operationFilter, parsedSearch.plainQuery, sort, offset, version]);

  useEffect(() => {
    if (activeId === null) return;
    const abort = new AbortController();
    void api<{
      issue: FeedbackIssue;
      occurrences: FeedbackOccurrence[];
      similar: { issue: FeedbackIssue; similarity: number }[];
    }>(`/api/feedback/${activeId}`, abort.signal)
      .then((res) => {
        if (!abort.signal.aborted) {
          setDetailData(res);

          setFixedVersionDraft(res.issue.fixedInVersion ?? "");
          setReplacementToolDraft(res.issue.replacementTool ?? "");
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setDetailData(null);
      });
    return () => abort.abort();
  }, [activeId, version]);

  const summary = page?.summary;
  const rawItems = useMemo(
    () =>
      (page?.items ?? []).map((item) =>
        optimisticStatuses[item.id] ? { ...item, status: optimisticStatuses[item.id]! } : item,
      ),
    [page?.items, optimisticStatuses],
  );

  const availableDevices = useMemo(() => {
    const names = new Set(devices?.devices.filter((d) => !d.disabled).map((d) => d.name));
    for (const item of rawItems) if (item.lastDevice) names.add(item.lastDevice);
    if (deviceFilter !== "all") names.add(deviceFilter);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [devices, rawItems, deviceFilter]);

  const availableRosVersions = useMemo(
    () =>
      [
        ...new Set(
          rawItems.map((i) => i.lastRouterosVersion).filter((x): x is string => Boolean(x)),
        ),
      ].sort((a, b) => a.localeCompare(b)),
    [rawItems],
  );

  const items = useMemo(
    () =>
      rawItems.filter((item) =>
        matchesSmartTokens(item, parsedSearch.tokens, deviceFilter, rosFilter, quickPresets),
      ),
    [rawItems, parsedSearch.tokens, deviceFilter, rosFilter, quickPresets],
  );

  const activeIndex = activeId !== null ? items.findIndex((i) => i.id === activeId) : -1;
  const currentDetail = activeId !== null && detailData?.issue.id === activeId ? detailData : null;
  const activeIssueBase =
    currentDetail?.issue ?? (activeIndex >= 0 ? items[activeIndex] : null) ?? null;
  const activeIssue =
    activeIssueBase && optimisticStatuses[activeIssueBase.id]
      ? { ...activeIssueBase, status: optimisticStatuses[activeIssueBase.id]! }
      : activeIssueBase;

  const resolutionDraft = resolutionEdit ?? activeIssue?.resolutionNote ?? "";
  const workaroundDraft = workaroundEdit ?? activeIssue?.workaround ?? "";
  const filterCount =
    [
      query.trim(),
      kindFilter !== "all",
      impactFilter !== "all",
      operationFilter,
      deviceFilter !== "all",
      rosFilter !== "all",
    ].filter(Boolean).length + quickPresets.size;
  const hasAnyFilter = filterCount > 0;

  const clearAllFilters = () => {
    setQuery("");
    setKindFilter("all");
    setImpactFilter("all");
    setOperationFilter("");
    setDeviceFilter("all");
    setRosFilter("all");
    setQuickPresets(new Set());
    setOffset(0);
  };

  const togglePreset = (key: string) => {
    setQuickPresets((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setOffset(0);
  };

  const removeQueryToken = (rawToken: string) => {
    setQuery((prev) =>
      prev
        .replace(rawToken, "")
        .replace(/\s{2,}/g, " ")
        .trim(),
    );
  };

  const updateIssue = async (
    id: number,
    patch: Record<string, unknown>,
    successMsg = "Feedback updated",
  ) => {
    if (typeof patch.status === "string") {
      setOptimisticStatuses((prev) => ({ ...prev, [id]: patch.status as FeedbackStatus }));
    }
    setBusy(true);
    try {
      const res = await patchFeedback(id, patch);
      if (res.error) throw new Error(res.error);
      toast.success(res.memorySynced ? `${successMsg} · Synced to MCP Memory` : successMsg);
      refresh();
    } catch (err) {
      setOptimisticStatuses((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      toast.error(err instanceof Error ? err.message : "Could not update feedback");
    } finally {
      setBusy(false);
    }
  };

  const moveIssuesToStatus = async (ids: number[], targetStatus: FeedbackStatus) => {
    const moving = ids.filter((id) => {
      const found = rawItems.find((i) => i.id === id);
      return found && found.status !== targetStatus;
    });
    if (moving.length === 0) return;

    // Optimistic update for instant board responsiveness
    setOptimisticStatuses((prev) => {
      const next = { ...prev };
      for (const id of moving) next[id] = targetStatus;
      return next;
    });

    setBusy(true);
    try {
      if (moving.length === 1) {
        const id = moving[0]!;
        const res = await patchFeedback(id, {
          status: targetStatus,
          sync_to_memory: targetStatus === "resolved",
        });
        if (res.error) throw new Error(res.error);
        toast.success(
          `Moved #${id} → ${STATUS_LABELS[targetStatus]}${
            res.memorySynced ? " · Synced to MCP Memory" : ""
          }`,
        );
      } else {
        const res = await postJson<{
          ok?: boolean;
          updatedCount?: number;
          memorySyncedCount?: number;
          error?: string;
        }>("/api/feedback/batch", {
          ids: moving,
          action: "update",
          patch: { status: targetStatus, sync_to_memory: targetStatus === "resolved" },
        });
        if (!res.ok || res.error) throw new Error(res.error || "Could not save these reports.");
        toast.success(
          `Moved ${res.updatedCount ?? moving.length} issues → ${STATUS_LABELS[targetStatus]}${
            res.memorySyncedCount ? ` · ${res.memorySyncedCount} synced to MCP Memory` : ""
          }`,
        );
      }
      refresh();
    } catch (err) {
      setOptimisticStatuses((prev) => {
        const next = { ...prev };
        for (const id of moving) delete next[id];
        return next;
      });
      toast.error(err instanceof Error ? err.message : "Could not move feedback card");
    } finally {
      setBusy(false);
    }
  };

  const handleCardDragStart = (e: DragEvent<HTMLElement>, item: FeedbackIssue) => {
    const batch = selectedIds.has(item.id)
      ? items.filter((i) => selectedIds.has(i.id)).map((i) => i.id)
      : [item.id];
    setDraggingIds(batch);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-mikrotik-feedback-ids", JSON.stringify(batch));
    e.dataTransfer.setData("text/plain", batch.map((id) => `#${id}`).join(", "));
  };

  const handleLaneDrop = (ids: number[], status: FeedbackStatus) => {
    setDraggingIds([]);
    if (!busy) void moveIssuesToStatus(ids, status);
  };

  const syncIssueMemory = async (id: number) => {
    setBusy(true);
    try {
      const res = await postJson<{ ok?: boolean; memoryFactId?: number; error?: string }>(
        `/api/feedback/${id}/sync-memory`,
        {},
      );
      if (res.error) throw new Error(res.error);
      toast.success(`Synced #${id} to MCP Memory (fact #${res.memoryFactId ?? "?"})`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not sync to MCP Memory");
    } finally {
      setBusy(false);
    }
  };

  const submitGithubIssue = async (id: number) => {
    setBusy(true);
    try {
      const res = await postJson<{
        ok?: boolean;
        mode?: "api" | "web_url";
        url?: string;
        number?: number | null;
        fallbackUrl?: string;
        error?: string;
      }>(`/api/feedback/${id}/github-issue`, {});
      if (res.error) {
        if (res.fallbackUrl) {
          window.open(res.fallbackUrl, "_blank", "noopener,noreferrer");
          toast.success("Opened pre-filled GitHub Issue in browser");
          return;
        }
        throw new Error(res.error);
      }
      if (res.url) {
        window.open(res.url, "_blank", "noopener,noreferrer");
      }
      if (res.mode === "api") {
        toast.success(`Created GitHub Issue ${res.number ? `#${res.number}` : ""}`);
        refresh();
      } else {
        toast.success("Opened pre-filled GitHub Issue in browser");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not open GitHub issue");
    } finally {
      setBusy(false);
    }
  };

  const deleteIssues = async (ids: number[]) => {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const res = await deleteJson<{ removed?: number; error?: string }>("/api/feedback", { ids });
      if (res.error) throw new Error(res.error);
      toast.success(
        `Deleted ${res.removed ?? ids.length} feedback item${ids.length === 1 ? "" : "s"}`,
      );
      setSelectedIds(new Set());
      if (activeId !== null && ids.includes(activeId)) setActiveId(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete feedback");
    } finally {
      setBusy(false);
    }
  };

  const mergeInto = async (targetId: number, sourceId: number) => {
    setBusy(true);
    try {
      const res = await postJson<{ ok?: boolean; issue?: FeedbackIssue; error?: string }>(
        `/api/feedback/${targetId}/merge`,
        { sourceId },
      );
      if (res.error) throw new Error(res.error);
      toast.success(`Merged #${sourceId} into #${targetId} (×${res.issue?.occurrences ?? "?"})`);
      setActiveId(targetId);
      setMergeTargetId("");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Merge failed");
    } finally {
      setBusy(false);
    }
  };

  const toggleSelect = (id: number) => {
    const useShiftRange = shiftHeldRef.current && lastClickedIdRef.current !== null;
    shiftHeldRef.current = false;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (useShiftRange && lastClickedIdRef.current !== null) {
        const a = items.findIndex((i) => i.id === lastClickedIdRef.current);
        const b = items.findIndex((i) => i.id === id);
        if (a >= 0 && b >= 0) {
          const [start, end] = a <= b ? [a, b] : [b, a];
          for (let idx = start; idx <= end; idx++) {
            const row = items[idx];
            if (row) next.add(row.id);
          }
          lastClickedIdRef.current = id;
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      lastClickedIdRef.current = id;
      return next;
    });
  };

  const shownIds = items.map((i) => i.id);
  const shownSelectedCount = shownIds.filter((id) => selectedIds.has(id)).length;
  const allShownSelected = items.length > 0 && shownSelectedCount === items.length;
  const someShownSelected = shownSelectedCount > 0 && !allShownSelected;

  const toggleSelectAllShown = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allShownSelected) {
        for (const id of shownIds) next.delete(id);
      } else {
        for (const id of shownIds) next.add(id);
      }
      return next;
    });
  };

  const toggleSelectColumn = (columnItems: FeedbackIssue[]) => {
    const colIds = columnItems.map((i) => i.id);
    const allColSelected = colIds.length > 0 && colIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allColSelected) {
        for (const id of colIds) next.delete(id);
      } else {
        for (const id of colIds) next.add(id);
      }
      return next;
    });
  };

  const copySelectedPrompts = async (ids?: number[]) => {
    const targetIds = ids ?? [...selectedIds];
    const targetItems = rawItems.filter((i) => targetIds.includes(i.id));
    if (targetItems.length === 0) return;
    const text = buildBatchAiFixPrompt(targetItems);
    try {
      await navigator.clipboard?.writeText(text);
      toast.success(
        targetItems.length === 1
          ? `Copied AI Engineering Prompt for #${targetItems[0]!.id}`
          : `Copied combined AI Engineering Prompt for ${targetItems.length} issues`,
      );
    } catch {
      toast.error("Clipboard access failed");
    }
  };

  const batchUpdateStatus = async (status: FeedbackStatus) => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    await moveIssuesToStatus(ids, status);
    setSelectedIds(new Set());
  };

  const batchSyncMemory = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const res = await postJson<{
        ok?: boolean;
        memorySyncedCount?: number;
        error?: string;
      }>("/api/feedback/batch", {
        ids,
        action: "sync_memory",
      });
      if (res.error) throw new Error(res.error);
      toast.success(
        `Synced ${res.memorySyncedCount ?? 0} of ${ids.length} selected issue${
          ids.length === 1 ? "" : "s"
        } to MCP Memory`,
      );
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Batch MCP Memory sync failed");
    } finally {
      setBusy(false);
    }
  };

  const batchSubmitGithubIssue = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    if (ids.length === 1) {
      await submitGithubIssue(ids[0]!);
      return;
    }
    setBusy(true);
    try {
      const res = await postJson<{
        ok?: boolean;
        mode?: "api" | "web_url";
        url?: string;
        number?: number | null;
        count?: number;
        fallbackUrl?: string;
        error?: string;
      }>("/api/feedback/batch", {
        ids,
        action: "github_issue",
      });
      if (res.error) {
        if (res.fallbackUrl) {
          window.open(res.fallbackUrl, "_blank", "noopener,noreferrer");
          toast.success(`Opened combined GitHub Issue for ${ids.length} items in browser`);
          return;
        }
        throw new Error(res.error);
      }
      if (res.url) {
        window.open(res.url, "_blank", "noopener,noreferrer");
      }
      if (res.mode === "api") {
        toast.success(
          `Created combined GitHub Issue ${res.number ? `#${res.number}` : ""} for ${
            res.count ?? ids.length
          } items`,
        );
        refresh();
      } else {
        toast.success(`Opened combined GitHub Issue for ${ids.length} items in browser`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit batch GitHub issue");
    } finally {
      setBusy(false);
    }
  };

  const batchMergeSelected = async () => {
    const ids = [...selectedIds];
    if (ids.length < 2) return;
    setBusy(true);
    try {
      const res = await postJson<{
        ok?: boolean;
        targetId?: number;
        mergedCount?: number;
        issue?: FeedbackIssue;
        error?: string;
      }>("/api/feedback/batch", {
        ids,
        action: "merge",
        target_id: ids[0],
      });
      if (res.error) throw new Error(res.error);
      toast.success(
        `Merged ${res.mergedCount ?? ids.length - 1} issue${
          (res.mergedCount ?? 1) === 1 ? "" : "s"
        } into #${res.targetId ?? ids[0]} (×${res.issue?.occurrences ?? "?"})`,
      );
      setSelectedIds(new Set());
      if (res.targetId) setActiveId(res.targetId);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Batch merge failed");
    } finally {
      setBusy(false);
    }
  };

  const swimlaneGroups = useMemo(() => {
    if (swimlaneBy === "none") {
      return [{ id: "all", label: "All Feedback Issues", items }];
    }
    if (swimlaneBy === "impact") {
      return feedbackImpacts
        .map((imp) => ({
          id: imp,
          label: `${IMPACT_LABELS[imp]} Impact`,
          items: items.filter((i) => i.impact === imp),
        }))
        .filter((g) => g.items.length > 0);
    }
    if (swimlaneBy === "kind") {
      return feedbackKinds
        .map((k) => ({
          id: k,
          label: KIND_LABELS[k],
          items: items.filter((i) => i.kind === k),
        }))
        .filter((g) => g.items.length > 0);
    }
    // device swimlanes
    const byDevice = new Map<string, FeedbackIssue[]>();
    for (const item of items) {
      const dev = item.lastDevice ?? "Unspecified device";
      const list = byDevice.get(dev) ?? [];
      list.push(item);
      byDevice.set(dev, list);
    }
    return [...byDevice.entries()].map(([dev, list]) => ({
      id: dev,
      label: `Router: ${dev}`,
      items: list,
    }));
  }, [items, swimlaneBy]);

  const hasUnresolved = items.some((item) => item.status !== "resolved");
  const hasBlockers = items.some((item) => item.impact === "blocker");
  const selectUnresolved = () =>
    setSelectedIds(
      new Set(items.filter((item) => item.status !== "resolved").map((item) => item.id)),
    );
  const selectBlockers = () =>
    setSelectedIds(
      new Set(items.filter((item) => item.impact === "blocker").map((item) => item.id)),
    );
  const deleteSelected = () => void deleteIssues([...selectedIds]);
  const selectionActions = [
    {
      label: "Copy AI Prompt",
      icon: <Copy aria-hidden="true" />,
      onSelect: () => void copySelectedPrompts(),
    },
    {
      label: "Submit GitHub Issue",
      icon: <ExternalLink aria-hidden="true" />,
      disabled: busy,
      onSelect: () => void batchSubmitGithubIssue(),
    },
    {
      label: "Resolve & Sync Memory",
      icon: <Check aria-hidden="true" />,
      disabled: busy,
      onSelect: () => void batchUpdateStatus("resolved"),
    },
    {
      label: "In Progress",
      icon: <Wrench aria-hidden="true" />,
      disabled: busy,
      onSelect: () => void batchUpdateStatus("in_progress"),
    },
    {
      label: "Won’t Fix",
      icon: <XCircle aria-hidden="true" />,
      disabled: busy,
      onSelect: () => void batchUpdateStatus("wont_fix"),
    },
    {
      label: "Reopen",
      icon: <RotateCcw aria-hidden="true" />,
      disabled: busy,
      onSelect: () => void batchUpdateStatus("open"),
    },
    {
      label: "Sync Memory",
      icon: <Sparkles aria-hidden="true" />,
      disabled: busy,
      onSelect: () => void batchSyncMemory(),
    },
    ...(selectedIds.size >= 2
      ? [
          {
            label: "Merge",
            icon: <GitMerge aria-hidden="true" />,
            disabled: busy,
            onSelect: () => void batchMergeSelected(),
          },
        ]
      : []),
    {
      label: "Delete",
      icon: <Trash2 aria-hidden="true" />,
      danger: true,
      disabled: busy,
      onSelect: deleteSelected,
    },
  ];

  const renderIssueContextMenu = (item: FeedbackIssue, children: ReactElement) => {
    const isSelected = selectedIds.has(item.id);
    return (
      <RowMenu
        key={item.id}
        title={<FeedbackTitle issue={item} />}
        actionLabel={`Actions for feedback #${item.id}`}
        sub={`${KIND_LABELS[item.kind]} · ×${item.occurrences} sightings`}
        onOpen={() => setActiveId(item.id)}
        cells={{
          operation: item.operation
            ? {
                value: item.operation,
                kind: "tool",
                filter: () => {
                  setOperationFilter(item.operation!);
                  setOffset(0);
                },
                clearFilter: operationFilter
                  ? () => {
                      setOperationFilter("");
                      setOffset(0);
                    }
                  : undefined,
              }
            : { value: "" },
          kind: {
            value: KIND_LABELS[item.kind],
            filter: () => {
              setKindFilter(item.kind);
              setOffset(0);
            },
            clearFilter:
              kindFilter !== "all"
                ? () => {
                    setKindFilter("all");
                    setOffset(0);
                  }
                : undefined,
          },
          impact: {
            value: IMPACT_LABELS[item.impact],
            filter: () => {
              setImpactFilter(item.impact);
              setOffset(0);
            },
            clearFilter:
              impactFilter !== "all"
                ? () => {
                    setImpactFilter("all");
                    setOffset(0);
                  }
                : undefined,
          },
        }}
        copies={[
          { label: "AI Fix Prompt", value: () => buildAiFixPrompt(item) },
          { label: "Feedback ID", value: String(item.id) },
          { label: "Title", value: item.title },
          ...(item.operation ? [{ label: "Operation", value: item.operation }] : []),
        ]}
        row={item}
        select={{
          selected: isSelected,
          toggle: () => toggleSelect(item.id),
          similar: item.operation
            ? {
                label: `Select all for ${item.operation}`,
                run: () =>
                  setSelectedIds(
                    (prev) =>
                      new Set([
                        ...prev,
                        ...items.filter((x) => x.operation === item.operation).map((x) => x.id),
                      ]),
                  ),
              }
            : {
                label: `Select all ${KIND_LABELS[item.kind]}`,
                run: () =>
                  setSelectedIds(
                    (prev) =>
                      new Set([
                        ...prev,
                        ...items.filter((x) => x.kind === item.kind).map((x) => x.id),
                      ]),
                  ),
              },
        }}
        selection={{
          count: selectedIds.size,
          summary: "Batch prompt, GitHub issue, resolve, memory sync, merge or delete",
          actions: selectionActions,
          clear: () => setSelectedIds(new Set()),
        }}
        actions={[
          {
            label: "Submit GitHub Issue",
            icon: <ExternalLink aria-hidden="true" />,
            disabled: busy,
            onSelect: () => void submitGithubIssue(item.id),
          },
          ...(item.status !== "resolved"
            ? [
                {
                  label: "Move → Resolved & sync Memory",
                  icon: <Check aria-hidden="true" />,
                  disabled: busy,
                  onSelect: () => void moveIssuesToStatus([item.id], "resolved"),
                },
              ]
            : []),
          ...(item.status !== "in_progress"
            ? [
                {
                  label: "Move → In progress",
                  icon: <Wrench aria-hidden="true" />,
                  disabled: busy,
                  onSelect: () => void moveIssuesToStatus([item.id], "in_progress"),
                },
              ]
            : []),
          ...(item.status !== "open"
            ? [
                {
                  label: "Move → Open",
                  icon: <RotateCcw aria-hidden="true" />,
                  disabled: busy,
                  onSelect: () => void moveIssuesToStatus([item.id], "open"),
                },
              ]
            : []),
          ...(item.status !== "wont_fix"
            ? [
                {
                  label: "Move → Won’t fix",
                  icon: <XCircle aria-hidden="true" />,
                  disabled: busy,
                  onSelect: () => void moveIssuesToStatus([item.id], "wont_fix"),
                },
              ]
            : []),
          {
            label: "Sync to MCP Memory",
            icon: <Sparkles aria-hidden="true" />,
            disabled: busy,
            onSelect: () => void syncIssueMemory(item.id),
          },
          {
            label: "Delete issue",
            icon: <Trash2 aria-hidden="true" />,
            danger: true,
            disabled: busy,
            onSelect: () => void deleteIssues([item.id]),
          },
        ]}
      >
        {children}
      </RowMenu>
    );
  };

  const renderKanbanCard = (item: FeedbackIssue) => {
    const isSelected = selectedIds.has(item.id);
    const isOpenDrawer = activeId === item.id;
    const isDragging = draggingIds.includes(item.id);

    return renderIssueContextMenu(
      item,
      <article
        draggable={!busy}
        onDragStart={(e) => handleCardDragStart(e, item)}
        onDragEnd={() => setDraggingIds([])}
        className="fb-card"
        data-impact={item.impact}
        data-selected={isOpenDrawer || isSelected || undefined}
        data-dragging={isDragging || undefined}
      >
        <header className="flex items-center gap-1.5">
          <span
            className="monitor-check"
            onPointerDown={(ev) => {
              shiftHeldRef.current = ev.shiftKey;
            }}
            onClick={(ev) => ev.stopPropagation()}
          >
            <Checkbox
              checked={isSelected}
              onCheckedChange={() => toggleSelect(item.id)}
              aria-label={`Select feedback #${item.id} (Shift-click selects a range)`}
            />
          </span>
          <span
            className="inline-flex items-center gap-0.5 font-mono text-[11px] font-semibold text-muted-foreground"
            title="Drag card to another board column to change status"
          >
            <GripVertical className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />#{item.id}
          </span>
          <span data-col="kind" title={KIND_LABELS[item.kind]}>
            <KindBadge kind={item.kind} />
          </span>
          <span className="flex-1" />
          <OccurrencePill count={item.occurrences} reopened={item.reopenedCount} />
          <RowMore />
        </header>

        <button type="button" className="text-left" onClick={() => setActiveId(item.id)}>
          <strong className="line-clamp-2 block text-[13px] font-semibold leading-snug text-foreground">
            <InlineMarkdown text={item.title} />
          </strong>
          <span className="fb-excerpt">
            <InlineMarkdown text={item.detail} />
          </span>
        </button>

        {item.operation && (
          <button
            type="button"
            className="fb-operation"
            data-col="operation"
            title={`Filter by ${item.operation}`}
            onClick={() => {
              setOperationFilter(operationFilter === item.operation ? "" : item.operation!);
              setOffset(0);
            }}
          >
            {item.operation}
          </button>
        )}
        <div className="fb-signals">
          <span data-col="impact" className="fb-impact">
            {IMPACT_LABELS[item.impact]}
          </span>
          {item.fixedInVersion && (
            <span title="Fixed in version">
              <GitPullRequest />
              {item.fixedInVersion}
            </span>
          )}
          {item.memoryFactId && (
            <span title="Synced to MCP Memory">
              <Sparkles />#{item.memoryFactId}
            </span>
          )}
          {item.replacementTool && <span title="Replacement tool">→ {item.replacementTool}</span>}
        </div>
        {(item.resolutionNote || item.workaround || item.actualError) && (
          <div className="fb-answer" data-fix={!!item.resolutionNote}>
            <strong>
              {item.resolutionNote ? "Resolution" : item.workaround ? "Workaround" : "Error"}
            </strong>
            <span>
              <InlineMarkdown
                text={item.resolutionNote || item.workaround || item.actualError || ""}
              />
            </span>
          </div>
        )}
        <footer>
          {item.lastDevice && (
            <button
              type="button"
              title={`Filter by ${item.lastDevice}${item.lastRouterosVersion ? ` · RouterOS ${item.lastRouterosVersion}` : ""}`}
              onClick={() =>
                setDeviceFilter(deviceFilter === item.lastDevice ? "all" : item.lastDevice!)
              }
            >
              <Router />
              <span>{item.lastDevice}</span>
            </button>
          )}
          <time title={formatDate(item.lastSeenAt)}>{formatAgo(item.lastSeenAt)}</time>
          <CopyPrompt
            value={buildAiFixPrompt(item)}
            label={`Copy AI prompt for report #${item.id}`}
            title="Copy AI prompt"
            size="icon-sm"
          />
          <MonitorButton
            size="sm"
            variant="ghost"
            disabled={busy}
            icon={<ExternalLink aria-hidden="true" />}
            onClick={() => void submitGithubIssue(item.id)}
          >
            {item.githubIssueUrl ? "Issue" : "GitHub"}
          </MonitorButton>
        </footer>
      </article>,
    );
  };

  return (
    <div className="feedback-desk">
      <header className="feedback-heading">
        <div>
          <h1>Feedback</h1>
          <p>RouterOS tool reports, workarounds and resolutions.</p>
        </div>
        <div className="feedback-actions">
          <MonitorButton
            variant="ghost"
            disabled={loading}
            onClick={refresh}
            icon={<RefreshCw aria-hidden="true" />}
          >
            Refresh
          </MonitorButton>
          <MonitorButton
            variant="primary"
            icon={<Plus aria-hidden="true" />}
            onClick={() => {
              setCreateInitialStatus("open");
              setCreating(true);
            }}
          >
            File feedback
          </MonitorButton>
        </div>
      </header>

      <FeedbackStats
        summary={summary}
        category={kindFilter}
        impact={impactFilter}
        operation={operationFilter}
        onFilter={(field, value) => {
          if (field === "operation") setOperationFilter(value);
          else if (field === "category") setKindFilter(value);
          else setImpactFilter(value);
          setOffset(0);
        }}
      />

      {error && (
        <MonitorNote tone="bad" role="alert">
          <span className="flex flex-wrap items-center gap-2">
            {error}
            <MonitorButton size="sm" onClick={refresh}>
              Retry
            </MonitorButton>
          </span>
        </MonitorNote>
      )}

      <section className="feedback-tools" aria-label="Feedback controls">
        <div className="feedback-toolbar">
          <MonitorSearch
            className="feedback-search"
            label="Search reports or filter by token"
            placeholder="Search reports or tool:…"
            value={query}
            onChange={(v) => {
              setQuery(v.slice(0, 500));
              setOffset(0);
            }}
          />
          <button
            type="button"
            className="feedback-filter-toggle"
            aria-expanded={filtersOpen}
            aria-controls="feedback-filters"
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <Filter aria-hidden="true" /> Filters
            {hasAnyFilter && (
              <span className="feedback-filter-count">
                {filterCount}
                <span className="sr-only"> active</span>
              </span>
            )}
          </button>
        </div>
        {!filtersOpen && hasAnyFilter && (
          <div className="feedback-actions">
            {deviceFilter !== "all" && (
              <span className="fb-filter-pill truncate">{deviceFilter}</span>
            )}
            {rosFilter !== "all" && <span className="fb-filter-pill">RouterOS {rosFilter}</span>}
            {quickPresets.size > 0 && (
              <span className="fb-filter-pill">
                {quickPresets.size} quick {quickPresets.size === 1 ? "filter" : "filters"}
              </span>
            )}
            {kindFilter !== "all" && (
              <span className="fb-filter-pill">{KIND_LABELS[kindFilter as FeedbackKind]}</span>
            )}
            {impactFilter !== "all" && (
              <span className="fb-filter-pill">
                {IMPACT_LABELS[impactFilter as FeedbackImpact]}
              </span>
            )}
            {operationFilter && <span className="fb-filter-pill truncate">{operationFilter}</span>}
            {!loading && (
              <span className="monitor-hint" role="status">
                {items.length} {items.length === 1 ? "report" : "reports"} shown
              </span>
            )}
            <MonitorButton size="sm" variant="ghost" icon={<X />} onClick={clearAllFilters}>
              Clear filters
            </MonitorButton>
          </div>
        )}
        <div id="feedback-filters" hidden={!filtersOpen} className="feedback-filters">
          <div className="flex flex-wrap items-center gap-2">
            <MonitorSelect
              label="Category"
              value={kindFilter}
              onChange={(v) => {
                setKindFilter(v);
                setOffset(0);
              }}
              options={[
                { value: "all", label: "All categories" },
                ...feedbackKinds.map((k) => ({ value: k, label: KIND_LABELS[k] })),
              ]}
            />
            <MonitorSelect
              label="Impact"
              value={impactFilter}
              onChange={(v) => {
                setImpactFilter(v);
                setOffset(0);
              }}
              options={[
                { value: "all", label: "All impacts" },
                ...feedbackImpacts.map((i) => ({ value: i, label: IMPACT_LABELS[i] })),
              ]}
            />
            {availableDevices.length > 0 && (
              <MonitorSelect
                label="Router"
                value={deviceFilter}
                onChange={(v) => {
                  setDeviceFilter(v);
                  setOffset(0);
                }}
                options={[
                  { value: "all", label: "All routers" },
                  ...availableDevices.map((d) => ({ value: d, label: d })),
                ]}
              />
            )}
            {availableRosVersions.length > 0 && (
              <MonitorSelect
                label="RouterOS"
                value={rosFilter}
                onChange={(v) => {
                  setRosFilter(v);
                  setOffset(0);
                }}
                options={[
                  { value: "all", label: "All RouterOS" },
                  ...availableRosVersions.map((v) => ({ value: v, label: `v${v}` })),
                ]}
              />
            )}
            <MonitorSelect
              label="Swimlanes"
              value={swimlaneBy}
              onChange={(v) => setSwimlaneBy(v as SwimlaneBy)}
              options={[
                { value: "none", label: "Swimlanes: None" },
                { value: "impact", label: "Group by Impact" },
                { value: "kind", label: "Group by Category" },
                { value: "device", label: "Group by Router" },
              ]}
            />
            <Segmented
              label="Sort feedback"
              value={sort}
              onChange={(v) => {
                setSort(v);
                setOffset(0);
              }}
              options={[
                { value: "occurrences", label: "Most frequent" },
                { value: "impact", label: "Impact" },
                { value: "recent", label: "Latest" },
              ]}
            />
          </div>

          {/* Quick Jira-style Filter Pills + Active Smart Token Badges */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <Filter className="h-3 w-3" aria-hidden="true" />
                Quick filters:
              </span>
              <button
                type="button"
                className="fb-filter-pill"
                data-active={quickPresets.has("blockers") || undefined}
                aria-pressed={quickPresets.has("blockers")}
                onClick={() => togglePreset("blockers")}
              >
                <StatusDot tone="bad" />
                Blockers
              </button>
              <button
                type="button"
                className="fb-filter-pill"
                data-active={quickPresets.has("hot") || undefined}
                aria-pressed={quickPresets.has("hot")}
                onClick={() => togglePreset("hot")}
              >
                <Flame className="h-3.5 w-3.5 text-[var(--warning)]" aria-hidden="true" />
                Hot (×3+)
              </button>
              <button
                type="button"
                className="fb-filter-pill"
                data-active={quickPresets.has("missing_tool") || undefined}
                aria-pressed={quickPresets.has("missing_tool")}
                onClick={() => togglePreset("missing_tool")}
              >
                <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                Missing Tools
              </button>
              <button
                type="button"
                className="fb-filter-pill"
                data-active={quickPresets.has("reopened") || undefined}
                aria-pressed={quickPresets.has("reopened")}
                onClick={() => togglePreset("reopened")}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reopened (↺)
              </button>
              <button
                type="button"
                className="fb-filter-pill"
                data-active={quickPresets.has("has_fix") || undefined}
                aria-pressed={quickPresets.has("has_fix")}
                onClick={() => togglePreset("has_fix")}
              >
                <Check className="h-3.5 w-3.5 text-[var(--sig)]" aria-hidden="true" />
                Has Fix / Workaround
              </button>
              <button
                type="button"
                className="fb-filter-pill"
                data-active={quickPresets.has("memory_synced") || undefined}
                aria-pressed={quickPresets.has("memory_synced")}
                onClick={() => togglePreset("memory_synced")}
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--sig)]" aria-hidden="true" />
                Synced in Memory
              </button>
              <button
                type="button"
                className="fb-filter-pill"
                data-active={quickPresets.has("github_linked") || undefined}
                aria-pressed={quickPresets.has("github_linked")}
                onClick={() => togglePreset("github_linked")}
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Linked to GitHub
              </button>

              {operationFilter && (
                <button
                  type="button"
                  className="fb-filter-pill"
                  data-active="true"
                  onClick={() => setOperationFilter("")}
                >
                  <span className="font-mono">tool:{operationFilter}</span>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}

              {parsedSearch.tokens.map((tok) => (
                <button
                  key={tok.raw}
                  type="button"
                  className="fb-filter-pill font-mono"
                  data-active="true"
                  title="Click to remove search token"
                  onClick={() => removeQueryToken(tok.raw)}
                >
                  <span>
                    {tok.key}:{tok.value}
                  </span>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              ))}

              {hasAnyFilter && (
                <MonitorButton size="sm" variant="ghost" onClick={clearAllFilters}>
                  Reset all filters
                </MonitorButton>
              )}
            </div>

            {/* Hotspot quick-filter chips */}
            {summary && summary.topOperations.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">Hotspots:</span>
                {summary.topOperations.map((op) => {
                  if (op.operation === "(general)") return null;
                  const active = operationFilter === op.operation;
                  return (
                    <button
                      key={op.operation}
                      type="button"
                      className="fb-filter-pill font-mono"
                      data-active={active || undefined}
                      aria-pressed={active}
                      onClick={() => {
                        setOperationFilter(active ? "" : op.operation);
                        setOffset(0);
                      }}
                    >
                      <StatusDot tone={impactTone(op.highestImpact)} />
                      <span>{op.operation}</span>
                      <span className="text-muted-foreground">×{op.occurrences}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        {(items.length > 0 || selectedIds.size > 0) && (
          <div
            className="feedback-selection"
            data-selected={selectedIds.size > 0 || undefined}
            role="group"
            aria-label="Report selection"
          >
            <label className="feedback-selection-count">
              <Checkbox
                aria-label="Select all shown feedback issues"
                disabled={items.length === 0}
                checked={someShownSelected ? "indeterminate" : allShownSelected}
                onCheckedChange={toggleSelectAllShown}
              />
              <span aria-live="polite">
                {selectedIds.size
                  ? `${selectedIds.size} selected`
                  : `Select all (${items.length} shown)`}
              </span>
            </label>
            {selectedIds.size === 0 ? (
              <div className="feedback-selection-presets">
                {hasUnresolved && (
                  <button type="button" onClick={selectUnresolved}>
                    Select unresolved
                  </button>
                )}
                {hasBlockers && (
                  <button type="button" onClick={selectBlockers}>
                    Select blockers
                  </button>
                )}
              </div>
            ) : (
              <div className="feedback-selection-controls">
                <button
                  type="button"
                  className="feedback-selection-clear"
                  aria-label="Clear selection"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Clear
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="feedback-selection-actions">
                      Actions <ChevronDown aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    collisionPadding={12}
                    aria-label="Selected report actions"
                    className="feedback-action-menu"
                  >
                    <PanelScrollArea className="max-h-[calc(var(--radix-dropdown-menu-content-available-height)-12px)]">
                      {selectionActions.map((action) => (
                        <DropdownMenuItem
                          key={action.label}
                          variant={action.danger ? "destructive" : "default"}
                          disabled={action.disabled}
                          onSelect={action.onSelect}
                        >
                          {action.icon}
                          {action.label}
                        </DropdownMenuItem>
                      ))}
                      {items.some(
                        (item) => item.status !== "resolved" || item.impact === "blocker",
                      ) && (
                        <>
                          <DropdownMenuSeparator />
                          {hasUnresolved && (
                            <DropdownMenuItem onSelect={selectUnresolved}>
                              Select unresolved
                            </DropdownMenuItem>
                          )}
                          {hasBlockers && (
                            <DropdownMenuItem onSelect={selectBlockers}>
                              Select blockers
                            </DropdownMenuItem>
                          )}
                        </>
                      )}
                    </PanelScrollArea>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </div>
        )}
      </section>

      <div className="flex flex-col gap-4">
        {loading && !page ? (
          <LoadingState label="Loading feedback board" layout="cards" />
        ) : (
          swimlaneGroups.map((group) => (
            <div
              key={group.id}
              className={swimlaneBy !== "none" ? "fb-swimlane" : "flex flex-col gap-2"}
            >
              {swimlaneBy !== "none" && (
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <strong className="text-sm font-semibold">{group.label}</strong>
                    <span className="monitor-chip font-mono text-xs">
                      {group.items.length} {group.items.length === 1 ? "issue" : "issues"}
                    </span>
                  </div>
                </div>
              )}

              <ScrollArea className="fb-board-scroll" orientation="horizontal">
                <div
                  className="fb-board"
                  role="region"
                  aria-label="Feedback Kanban board"
                  data-focus={new Set(group.items.map((i) => i.status)).size === 1 || undefined}
                  data-grouped={swimlaneBy !== "none" || undefined}
                >
                  {feedbackStatuses.map((status) => {
                    const cards = group.items.filter((i) => i.status === status);
                    const selected = cards.filter((i) => selectedIds.has(i.id)).length;
                    const sightings = cards.reduce((sum, i) => sum + i.occurrences, 0);
                    const title = STATUS_LABELS[status];
                    const Icon = LANE_ICONS[status];
                    return (
                      <Column
                        key={status}
                        column={{ id: status, title, cards }}
                        renderCard={renderKanbanCard}
                        draggingIds={draggingIds}
                        onDrop={handleLaneDrop}
                        icon={<Icon className="fb-stage-icon" aria-hidden="true" />}
                        controls={
                          <>
                            {!!cards.length && (
                              <span className="fb-sightings" title="Total sightings">
                                <Radio />
                                {sightings}
                              </span>
                            )}
                            {!!cards.length && (
                              <Checkbox
                                checked={
                                  selected === 0
                                    ? false
                                    : selected === cards.length
                                      ? true
                                      : "indeterminate"
                                }
                                onCheckedChange={() => toggleSelectColumn(cards)}
                                aria-label={`Select all in ${title}`}
                              />
                            )}
                            <MonitorButton
                              variant="ghost"
                              size="sm"
                              aria-label={`File feedback in ${title}`}
                              title={`File feedback in ${title}`}
                              onClick={() => {
                                setCreateInitialStatus(status);
                                setCreating(true);
                              }}
                              icon={<Plus />}
                            />
                          </>
                        }
                        empty={
                          <div className="fb-vacant">
                            <Icon aria-hidden="true" />
                            <strong>No reports</strong>
                            <span>{LANE_SUBTITLES[status]}</span>
                          </div>
                        }
                        dropHint={
                          <>
                            Move{" "}
                            {draggingIds.length > 1
                              ? `${draggingIds.length} reports`
                              : `#${draggingIds[0]}`}{" "}
                            to {title}
                            {status === "resolved" ? " and sync Memory" : ""}
                          </>
                        }
                      />
                    );
                  })}
                </div>
              </ScrollArea>
            </div>
          ))
        )}
        {!swimlaneGroups.length && !loading && <MonitorEmpty title="No matching reports" />}
        {page && (page.total > BOARD_PAGE_SIZE || offset > 0) && (
          <div className="feedback-actions">
            <MonitorButton
              size="sm"
              disabled={loading || !offset}
              icon={<ChevronLeft />}
              onClick={() => setOffset(Math.max(0, offset - BOARD_PAGE_SIZE))}
            >
              Previous
            </MonitorButton>
            <span>
              {page.items.length ? `${offset + 1}–${offset + page.items.length}` : "0"} of{" "}
              {page.total}
            </span>
            <MonitorButton
              size="sm"
              disabled={loading || offset + page.items.length >= page.total}
              icon={<ChevronRight />}
              onClick={() => setOffset(offset + BOARD_PAGE_SIZE)}
            >
              Next
            </MonitorButton>
          </div>
        )}
      </div>

      <RowDrawer
        open={activeIssue !== null}
        onClose={() => setActiveId(null)}
        label={activeIssue ? `Feedback details: #${activeIssue.id}` : "Feedback details"}
        status={
          activeIssue
            ? {
                tone:
                  activeIssue.status === "resolved"
                    ? "ok"
                    : activeIssue.impact === "blocker"
                      ? "bad"
                      : activeIssue.status === "in_progress"
                        ? "acc"
                        : "warn",
                label: `${STATUS_LABELS[activeIssue.status]} · ×${activeIssue.occurrences} sightings`,
              }
            : undefined
        }
        title={activeIssue && <FeedbackTitle issue={activeIssue} />}
        meta={
          activeIssue
            ? `${KIND_LABELS[activeIssue.kind]} · ${IMPACT_LABELS[activeIssue.impact]} impact${
                activeIssue.operation ? ` · ${activeIssue.operation}` : ""
              }`
            : undefined
        }
        nav={
          activeIndex >= 0
            ? {
                index: activeIndex,
                total: items.length,
                onPrev: activeIndex > 0 ? () => setActiveId(items[activeIndex - 1]!.id) : undefined,
                onNext:
                  activeIndex < items.length - 1
                    ? () => setActiveId(items[activeIndex + 1]!.id)
                    : undefined,
              }
            : undefined
        }
        rowKey={activeIssue?.id}
        storageKey="tool-feedback"
        tab={drawerTab}
        onTab={setDrawerTab}
        actions={
          activeIssue && (
            <>
              <CopyButton
                text={buildAiFixPrompt(activeIssue, currentDetail?.occurrences ?? [])}
                label="Copy AI Prompt"
                title="Copy structured Prompt-Engineering prompt (Role, Context, Telemetry & Constraints)"
              />
              <MonitorButton
                size="sm"
                variant="glass"
                disabled={busy}
                icon={<ExternalLink aria-hidden="true" />}
                onClick={() => void submitGithubIssue(activeIssue.id)}
              >
                {activeIssue.githubIssueUrl ? "GitHub Issue" : "Submit GitHub Issue"}
              </MonitorButton>
            </>
          )
        }
        primary={
          activeIssue && (
            <>
              {activeIssue.status !== "resolved" ? (
                <MonitorButton
                  variant="primary"
                  disabled={busy}
                  icon={<Check aria-hidden="true" />}
                  onClick={() =>
                    void updateIssue(
                      activeIssue.id,
                      {
                        status: "resolved",
                        resolution_note: resolutionDraft.trim() || null,
                        workaround: workaroundDraft.trim() || null,
                        fixed_in_version: fixedVersionDraft.trim() || null,
                        replacement_tool: replacementToolDraft.trim() || null,
                        sync_to_memory: syncToMemory,
                      },
                      `Resolved #${activeIssue.id}`,
                    )
                  }
                >
                  Save & Resolve
                </MonitorButton>
              ) : (
                <MonitorButton
                  variant="glass"
                  disabled={busy}
                  icon={<RotateCcw aria-hidden="true" />}
                  onClick={() =>
                    void updateIssue(
                      activeIssue.id,
                      { status: "open" },
                      `Reopened #${activeIssue.id}`,
                    )
                  }
                >
                  Reopen
                </MonitorButton>
              )}
            </>
          )
        }
        tabs={
          activeIssue
            ? [
                {
                  id: "overview",
                  label: "Overview & Resolution",
                  content: (
                    <div className="flex flex-col gap-4">
                      <DetailBlock label="Problem description">
                        <div className="text-sm leading-relaxed">
                          <BlockMarkdown text={activeIssue.detail} />
                        </div>
                      </DetailBlock>

                      {activeIssue.actualError && (
                        <DetailBlock
                          label="Actual error"
                          aside={<CopyButton text={activeIssue.actualError} icon />}
                        >
                          <PanelScrollArea orientation="horizontal">
                            <pre className="rounded-lg border p-2.5 font-mono text-xs">
                              {activeIssue.actualError}
                            </pre>
                          </PanelScrollArea>
                        </DetailBlock>
                      )}

                      {activeIssue.expected && (
                        <DetailBlock label="Expected behavior">
                          <div className="text-xs text-muted-foreground">
                            <BlockMarkdown text={activeIssue.expected} />
                          </div>
                        </DetailBlock>
                      )}

                      {activeIssue.suggestedFix && (
                        <DetailBlock label="LLM suggested fix">
                          <div className="text-xs text-muted-foreground">
                            <BlockMarkdown text={activeIssue.suggestedFix} />
                          </div>
                        </DetailBlock>
                      )}

                      <DetailList
                        items={[
                          {
                            label: "Operation",
                            value: activeIssue.operation ?? "(general)",
                            mono: true,
                          },
                          {
                            label: "Occurrences",
                            value: `×${activeIssue.occurrences}${
                              activeIssue.reopenedCount > 0
                                ? ` (reopened ${activeIssue.reopenedCount}×)`
                                : ""
                            }`,
                            mono: true,
                          },
                          {
                            label: "First seen",
                            value: formatDate(activeIssue.firstSeenAt),
                            mono: true,
                          },
                          {
                            label: "Last seen",
                            value: formatDate(activeIssue.lastSeenAt),
                            mono: true,
                          },
                          {
                            label: "Last device",
                            value: activeIssue.lastDevice ?? "—",
                            mono: true,
                          },
                          {
                            label: "RouterOS",
                            value: activeIssue.lastRouterosVersion ?? "—",
                            mono: true,
                          },
                          {
                            label: "Agent model",
                            value: activeIssue.lastAgentModel ?? "—",
                            mono: true,
                          },
                          {
                            label: "MCP Memory Fact",
                            value: activeIssue.memoryFactId
                              ? `Synced (#${activeIssue.memoryFactId} in mcp-tool-feedback)`
                              : "Not synced yet",
                            mono: true,
                          },
                          ...(activeIssue.githubIssueUrl
                            ? [
                                {
                                  label: "GitHub Issue",
                                  value: activeIssue.githubIssueUrl,
                                  mono: true,
                                },
                              ]
                            : []),
                          {
                            label: "Fingerprint",
                            value: activeIssue.fingerprint,
                            mono: true,
                          },
                        ]}
                      />

                      <DetailBlock
                        label="Operator triage, fix registration & MCP Memory sync"
                        aside={
                          <span className="text-[11px] text-muted-foreground">
                            Returned on find_feedback / submit_feedback & synced to memory_recall
                          </span>
                        }
                      >
                        <div className="flex flex-col gap-3">
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <Field label="Status">
                              <Select
                                label="Status"
                                value={activeIssue.status}
                                onChange={(v) =>
                                  void updateIssue(
                                    activeIssue.id,
                                    {
                                      status: v as FeedbackStatus,
                                      sync_to_memory: syncToMemory,
                                    },
                                    `Status set to ${STATUS_LABELS[v as FeedbackStatus]}`,
                                  )
                                }
                                options={feedbackStatuses.map((s) => ({
                                  value: s,
                                  label: STATUS_LABELS[s],
                                }))}
                              />
                            </Field>
                            <Field label="Impact">
                              <Select
                                label="Impact"
                                value={activeIssue.impact}
                                onChange={(v) =>
                                  void updateIssue(
                                    activeIssue.id,
                                    { impact: v as FeedbackImpact },
                                    `Impact set to ${IMPACT_LABELS[v as FeedbackImpact]}`,
                                  )
                                }
                                options={feedbackImpacts.map((i) => ({
                                  value: i,
                                  label: IMPACT_LABELS[i],
                                }))}
                              />
                            </Field>
                          </div>

                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <Field
                              label="Fixed / added in version"
                              help="Version or commit where the bug was fixed or feature added"
                            >
                              <TextInput
                                value={fixedVersionDraft}
                                onChange={setFixedVersionDraft}
                                placeholder="e.g. v6.22.0"
                              />
                            </Field>
                            <Field
                              label="Implemented / replacement tool"
                              help="New or updated MCP tool name the LLM should call now"
                            >
                              <TextInput
                                value={replacementToolDraft}
                                onChange={setReplacementToolDraft}
                                placeholder="e.g. flush_dns_cache"
                              />
                            </Field>
                          </div>

                          <FeedbackNote
                            key={`workaround-${activeIssue.id}`}
                            label="Known workaround for AI sessions"
                            help="Tells the LLM how to accomplish the task with existing tools"
                            value={workaroundDraft}
                            onChange={setWorkaroundDraft}
                            placeholder="e.g. Call invoke_tool with list_dns_cache or pass allow_address_list…"
                          />
                          <FeedbackNote
                            key={`resolution-${activeIssue.id}`}
                            label="Operator resolution note"
                            help="Explains what was fixed/added, how the LLM should use it, or why it won't be fixed"
                            value={resolutionDraft}
                            onChange={setResolutionDraft}
                            placeholder="e.g. Fixed in v6.22.0 — added dedicated flush_dns_cache tool; use it instead of raw CLI."
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                              <Checkbox
                                checked={syncToMemory}
                                onCheckedChange={(c) => setSyncToMemory(Boolean(c))}
                              />
                              <span>
                                Sync resolution & tool guidance to MCP Memory (
                                <code className="font-mono">mcp-tool-feedback</code>)
                              </span>
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <MonitorButton
                                size="sm"
                                variant="glass"
                                disabled={busy}
                                icon={<Sparkles aria-hidden="true" />}
                                onClick={() => void syncIssueMemory(activeIssue.id)}
                              >
                                Sync to Memory now
                              </MonitorButton>
                              <MonitorButton
                                size="sm"
                                disabled={busy}
                                icon={<Check aria-hidden="true" />}
                                onClick={() =>
                                  void updateIssue(
                                    activeIssue.id,
                                    {
                                      workaround: workaroundDraft.trim() || null,
                                      resolution_note: resolutionDraft.trim() || null,
                                      fixed_in_version: fixedVersionDraft.trim() || null,
                                      replacement_tool: replacementToolDraft.trim() || null,
                                      sync_to_memory: syncToMemory,
                                    },
                                    "Saved resolution & guidance",
                                  )
                                }
                              >
                                Save guidance
                              </MonitorButton>
                            </div>
                          </div>
                        </div>
                      </DetailBlock>
                    </div>
                  ),
                },
                {
                  id: "occurrences",
                  label: "Sightings",
                  count: currentDetail?.occurrences.length ?? activeIssue.occurrences,
                  content: (
                    <div className="flex flex-col gap-3">
                      <p className="text-xs text-muted-foreground">
                        Each time an AI session submits a matching report, its context is appended
                        here instead of creating a duplicate issue.
                      </p>
                      {currentDetail?.occurrences.length ? (
                        <ul className="memory-timeline">
                          {currentDetail.occurrences.map((occ) => (
                            <li key={occ.id}>
                              <header>
                                <span className="font-mono">{formatDate(occ.ts)}</span>
                                <span>
                                  {occ.source.toUpperCase()}
                                  {occ.device ? ` · ${occ.device}` : ""}
                                  {occ.routerosVersion ? ` · v${occ.routerosVersion}` : ""}
                                  {occ.agentModel ? ` · ${occ.agentModel}` : ""}
                                </span>
                              </header>
                              {occ.detail && (
                                <div className="text-xs">
                                  <BlockMarkdown text={occ.detail} />
                                </div>
                              )}
                              {occ.actualError && (
                                <PanelScrollArea orientation="horizontal">
                                  <pre className="rounded border p-1.5 font-mono text-[11px] text-muted-foreground">
                                    {occ.actualError}
                                  </pre>
                                </PanelScrollArea>
                              )}
                              {occ.workaround && (
                                <div className="text-xs">
                                  Workaround used
                                  <BlockMarkdown text={occ.workaround} />
                                </div>
                              )}
                              {occ.callId && (
                                <small className="font-mono">Call ID: {occ.callId}</small>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <MonitorEmpty
                          compact
                          icon={<History aria-hidden="true" />}
                          title="No occurrence rows"
                        />
                      )}
                    </div>
                  ),
                },
                {
                  id: "dedup",
                  label: "Merge & Dedup",
                  count: currentDetail?.similar.length || undefined,
                  content: (
                    <div className="flex flex-col gap-4">
                      <DetailBlock label="Manual merge into another issue">
                        <p className="mb-2.5 text-xs text-muted-foreground">
                          Combine this issue’s occurrences and timeline into another feedback ID.
                          Issue #{activeIssue.id} will be removed after merging.
                        </p>
                        <div className="flex items-end gap-2">
                          <Field label="Target issue ID (#)">
                            <TextInput
                              value={mergeTargetId}
                              onChange={(v) => setMergeTargetId(v.replace(/\D+/g, ""))}
                              placeholder="e.g. 12"
                            />
                          </Field>
                          <MonitorButton
                            disabled={
                              busy ||
                              !mergeTargetId ||
                              Number(mergeTargetId) === activeIssue.id ||
                              Number(mergeTargetId) <= 0
                            }
                            icon={<GitMerge aria-hidden="true" />}
                            onClick={() => void mergeInto(Number(mergeTargetId), activeIssue.id)}
                          >
                            Merge #{activeIssue.id} → #{mergeTargetId || "?"}
                          </MonitorButton>
                        </div>
                      </DetailBlock>

                      <DetailBlock label="Similar issues detected by fuzzy engine">
                        {currentDetail?.similar.length ? (
                          <div className="flex flex-col gap-2">
                            {currentDetail.similar.map(({ issue: sim, similarity }) => (
                              <div
                                key={sim.id}
                                className="flex items-center justify-between gap-2 rounded-lg border p-2.5 text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-muted-foreground">
                                      #{sim.id}
                                    </span>
                                    <span className="monitor-chip font-mono">
                                      {Math.round(similarity * 100)}% match
                                    </span>
                                    <span className="monitor-chip font-mono">
                                      ×{sim.occurrences}
                                    </span>
                                  </div>
                                  <p className="mt-1 truncate font-medium">
                                    <InlineMarkdown text={sim.title} />
                                  </p>
                                </div>
                                <MonitorButton
                                  size="sm"
                                  disabled={busy}
                                  icon={<GitMerge aria-hidden="true" />}
                                  onClick={() => void mergeInto(activeIssue.id, sim.id)}
                                >
                                  Merge into #{activeIssue.id}
                                </MonitorButton>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            No other open issues scored above the similarity threshold.
                          </p>
                        )}
                      </DetailBlock>

                      <DetailBlock label="Danger zone">
                        <div className="flex flex-wrap items-center gap-2">
                          {activeIssue.status !== "wont_fix" && (
                            <MonitorButton
                              size="sm"
                              disabled={busy}
                              icon={<XCircle aria-hidden="true" />}
                              onClick={() =>
                                void updateIssue(
                                  activeIssue.id,
                                  { status: "wont_fix" },
                                  `Marked #${activeIssue.id} won’t fix`,
                                )
                              }
                            >
                              Mark won’t fix
                            </MonitorButton>
                          )}
                          <MonitorButton
                            size="sm"
                            variant="danger"
                            disabled={busy}
                            icon={<Trash2 aria-hidden="true" />}
                            onClick={() => void deleteIssues([activeIssue.id])}
                          >
                            Delete issue #{activeIssue.id}
                          </MonitorButton>
                        </div>
                      </DetailBlock>
                    </div>
                  ),
                },
              ]
            : undefined
        }
      />

      {creating && (
        <NewFeedbackDialog
          open={creating}
          initialStatus={createInitialStatus}
          onClose={() => setCreating(false)}
          onSaved={(res, targetStatus) => {
            if (res.deduplicated) {
              toast.success(
                `Deduplicated into #${res.issue.id} (now ×${res.issue.occurrences} occurrences)`,
              );
            } else {
              toast.success(`Created feedback #${res.issue.id}`);
            }
            if (targetStatus !== "open" && res.issue.status !== targetStatus) {
              void moveIssuesToStatus([res.issue.id], targetStatus);
            } else {
              refresh();
            }
            setActiveId(res.issue.id);
          }}
        />
      )}
    </div>
  );
}
