import { beginActivity } from "../../components/operations/activity";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  CircleCheck,
  CircleAlert,
  ChevronDown,
  Clock3,
  History,
  RefreshCw,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Tag,
  Database,
  ListTree,
  GitPullRequest,
  Wrench,
  Plus,
  Minus,
  ChevronsDownUp,
  ChevronsUpDown,
  Braces,
  Code2,
} from "lucide-react";
import type { KnowledgeUpdates } from "../../../../src/atlas/rosetta-sync";
import {
  MonitorButton,
  MonitorDialog,
  MonitorNote,
  MonitorTabs,
} from "../../components/monitoring-ui";
import { releaseNotes } from "./release-notes";
import { SyncOrbit } from "./sync-orbit";
import { BlockMarkdown, InlineMarkdown } from "../../components/markdown";
import { api } from "../../services/api";
import "./knowledge-updates.css";

type Managed = Extract<KnowledgeUpdates, { managed: true }>;
const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const date = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });
const time = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function ArticleChanges({ update }: { update: NonNullable<Managed["installed"]> }) {
  return (
    <section className="kb-delta">
      <strong>Manual changes since v{update.from}</strong>
      <p>
        {update.count} {update.count === 1 ? "release" : "releases"} installed ·{" "}
        {time.format(update.at)}
      </p>
      {(["added", "edited", "removed"] as const).map((kind) => {
        const { count, titles } = update[kind];
        if (!count) return null;
        return (
          <details key={kind} data-change={kind}>
            <summary>
              {count} {kind}
            </summary>
            <ul>
              {titles.map((title, i) => (
                <li key={i}>{title}</li>
              ))}
            </ul>
            {count > titles.length && <small>Showing the first {titles.length} titles</small>}
          </details>
        );
      })}
      {!update.added.count && !update.edited.count && !update.removed.count && (
        <p>No changes to manual pages.</p>
      )}
    </section>
  );
}

type Release = Managed["releases"][number];

function ReleaseRail({
  releases,
  index,
  select,
}: {
  releases: Release[];
  index: number;
  select: (version: string) => void;
}) {
  const start = (count: number) =>
    Math.max(0, Math.min(index - Math.floor(count / 2), releases.length - count));
  const first = start(5);
  const narrow = start(3);
  return (
    <nav className="kb-rail" aria-label="Release history">
      <MonitorButton
        aria-label="Newer release"
        disabled={index === 0}
        onClick={() => select(releases[index - 1].version)}
        size="sm"
        variant="ghost"
        icon={<ChevronLeft />}
      />
      {releases.slice(first, first + 5).map((release, i) => {
        const position = first + i;
        const published = new Date(release.publishedAt);
        return (
          <button
            key={release.version}
            type="button"
            className="kb-stop"
            data-wide={position < narrow || position >= narrow + 3}
            aria-label={`View v${release.version}, ${date.format(published)}`}
            aria-pressed={position === index}
            onClick={() => select(release.version)}
          >
            v{release.version}
            <i aria-hidden />
            <time dateTime={release.publishedAt}>{day.format(published)}</time>
          </button>
        );
      })}
      <MonitorButton
        aria-label="Older release"
        disabled={index === releases.length - 1}
        onClick={() => select(releases[index + 1].version)}
        size="sm"
        variant="ghost"
        icon={<ChevronRight />}
      />
    </nav>
  );
}

const sections = new Map([
  ["added", Plus],
  ["fixed", Wrench],
  ["removed", Minus],
  ["changed", GitPullRequest],
  ["database stats", Database],
  ["cli reference dataset", Code2],
  ["build info", Braces],
]);

function ReleaseBody({ notes }: { notes: string }) {
  const { changes, technical } = useMemo(() => releaseNotes(notes), [notes]);
  const [tab, change] = useState<"changes" | "technical">("changes");
  const groups = tab === "technical" || !changes.length ? technical : changes;
  const items = changes.flatMap((s) => s.entries);
  const expandable = items.filter((e) => e.title && e.text);
  const [opened, setOpened] = useState(() => new Set(expandable.slice(0, 1)));
  const all = expandable.every((e) => opened.has(e));
  if (!groups.length)
    return <p className="kb-log-empty">No notes were published for this release.</p>;
  return (
    <>
      <div className="kb-log-tools">
        {!!changes.length && !!technical.length && (
          <MonitorTabs
            label="Release content"
            value={tab}
            onChange={change}
            tabs={[
              { value: "changes", label: "Changes", count: items.length, icon: <ListTree /> },
              { value: "technical", label: "Data & build", icon: <Database /> },
            ]}
          />
        )}
        {groups === changes && expandable.length > 1 && (
          <MonitorButton
            size="sm"
            variant="ghost"
            icon={all ? <ChevronsDownUp /> : <ChevronsUpDown />}
            onClick={() => setOpened(new Set(all ? [] : expandable))}
          >
            {all ? "Collapse all" : "Expand all"}
          </MonitorButton>
        )}
      </div>
      {groups.map(({ title, entries, technical }, i) => {
        const kind = title.toLowerCase();
        const Icon = sections.get(kind) ?? ListTree;
        return (
          <section className="kb-log-group" key={title + i} data-kind={kind} data-meta={technical}>
            {title && (
              <h3>
                <span>
                  <Icon size={16} aria-hidden />
                </span>
                <InlineMarkdown text={title} />
                {!technical && entries.length > 0 && <small>{entries.length}</small>}
              </h3>
            )}
            {entries.map((entry, j) => {
              const expanded = opened.has(entry);
              return (
                <div key={j} className="kb-log-entry">
                  {entry.title && entry.text ? (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => {
                        const next = new Set(opened);
                        if (expanded) next.delete(entry);
                        else next.add(entry);
                        setOpened(next);
                      }}
                    >
                      <InlineMarkdown text={entry.title} />
                      <ChevronDown size={16} aria-hidden />
                    </button>
                  ) : null}
                  {(!entry.title || !entry.text || expanded) && (
                    <BlockMarkdown text={entry.text || entry.title} />
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </>
  );
}

function Changelog({ data }: { data: Managed }) {
  const [version, select] = useState<string>();
  const index = Math.max(
    0,
    data.releases.findIndex((r) => r.version === version),
  );
  const release = data.releases[index];
  const installed = release?.version === data.version;
  return (
    <div className="kb-changelog">
      {data.error && <MonitorNote role="alert">{data.error}</MonitorNote>}
      {data.installed && <ArticleChanges update={data.installed} />}
      {data.releases.length > 1 && (
        <ReleaseRail releases={data.releases} index={index} select={select} />
      )}
      {release ? (
        <article className="kb-releases" key={release.version}>
          <header>
            <Tag aria-hidden size={19} />
            <strong>v{release.version}</strong>
            {installed ? (
              <b>
                <CircleCheck size={13} aria-hidden />
                Installed
              </b>
            ) : (
              index < data.available && <b data-pending>Available</b>
            )}
            <time dateTime={release.publishedAt}>{date.format(new Date(release.publishedAt))}</time>
            <a
              title="Full release notes"
              target="_blank"
              rel="noopener noreferrer"
              href={`https://github.com/tikoci/rosetta/releases/tag/v${release.version}`}
            >
              <span className="max-[560px]:sr-only">Full release notes</span>
              <ArrowUpRight size={14} aria-hidden />
            </a>
          </header>
          <ReleaseBody notes={release.notes} />
        </article>
      ) : (
        <p className="kb-log-empty">Release notes will appear after the first successful check.</p>
      )}
    </div>
  );
}

export function KnowledgeSync({ reload, onUpdate }: { reload: number; onUpdate: () => void }) {
  const [data, setData] = useState<KnowledgeUpdates>();
  const syncing = data?.managed && data.syncing;
  useEffect(() => (syncing ? beginActivity("Sync") : undefined), [syncing]);
  const [offline, setOffline] = useState(false);
  const [open, setOpen] = useState(false);
  const previous = useRef("");
  const refresh = useEffectEvent(onUpdate);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      let delay = 60000;
      try {
        const next = await api<KnowledgeUpdates>("/api/atlas/updates", controller.signal);
        if (controller.signal.aborted) return;
        setOffline(false);
        setData(next);
        if (!next.managed) return;
        if (previous.current && previous.current !== next.version) refresh();
        previous.current = next.version;
        if (next.syncing) delay = 2500;
      } catch {
        if (controller.signal.aborted) return;
        setOffline(true);
      }
      timer = setTimeout(() => void poll(), delay);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [reload]);

  if (!data?.managed) {
    if (!data && !offline) return null;
    return (
      <div className="kb-sync">
        {offline ? "Sync status unavailable" : "Local file · Daily sync is off"}
      </div>
    );
  }
  const problem = offline || !!data.error;
  const Icon = problem
    ? CircleAlert
    : data.syncing
      ? RefreshCw
      : data.available
        ? History
        : CircleCheck;
  const last = data.installed;
  const pages = last && last.added.count + last.edited.count + last.removed.count;
  const summary = data.available
    ? data.available + (data.available === 1 ? " update available" : " updates available")
    : offline
      ? "Sync status unavailable"
      : data.error
        ? "Sync failed"
        : data.syncing || !data.checkedAt
          ? "Checking for updates…"
          : "Up to date";
  return (
    <div className="kb-sync" data-attention={problem || !!data.available}>
      <span role="status">
        <Icon size={15} aria-hidden /> {summary}
      </span>
      <strong>Rosetta v{data.version}</strong>
      <small>
        {data.error
          ? "Retry scheduled"
          : data.syncing && data.available
            ? "Installing…"
            : "Daily sync"}{" "}
        {data.checkedAt ? `· Checked ${time.format(data.checkedAt)}` : ""}
      </small>
      {last && !data.available && (
        <small>
          {last.count} {last.count === 1 ? "update" : "updates"} installed · {pages} page{" "}
          {pages === 1 ? "change" : "changes"}
        </small>
      )}
      <MonitorButton size="sm" icon={<History size={14} />} onClick={() => setOpen(true)}>
        Changelog
      </MonitorButton>
      <MonitorDialog
        variant="drawer"
        width={680}
        open={open}
        onOpenChange={setOpen}
        eyebrow={
          <span className="kb-log-brand">
            <BookOpen size={15} aria-hidden /> Rosetta <i /> Daily sync{" "}
            <SyncOrbit syncing={data.syncing} />
          </span>
        }
        title="Knowledge Base changelog"
        description={
          <span className="kb-log-state" data-attention={problem || !!data.available}>
            <span>
              <Icon size={15} aria-hidden />
              {summary}
            </span>
            {!!data.nextCheck && !data.syncing && (
              <time dateTime={new Date(data.nextCheck).toISOString()}>
                <Clock3 size={14} aria-hidden />
                {data.error ? "Retry" : "Next check"} · {time.format(data.nextCheck)}
              </time>
            )}
          </span>
        }
      >
        <Changelog data={data} />
      </MonitorDialog>
    </div>
  );
}
