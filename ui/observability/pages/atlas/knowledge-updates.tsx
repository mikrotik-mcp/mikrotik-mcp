import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  ArrowUpRight,
  CircleCheck,
  CircleAlert,
  ChevronDown,
  Clock3,
  History,
  RefreshCw,
  GitCommitHorizontal,
} from "lucide-react";
import type { KnowledgeUpdates } from "../../../../src/atlas/rosetta-sync";
import { MonitorButton, MonitorDialog, MonitorNote } from "../../components/monitoring-ui";
import { BlockMarkdown } from "../../components/markdown";
import { api } from "../../services/api";

type Managed = Extract<KnowledgeUpdates, { managed: true }>;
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

function Changelog({ data }: { data: Managed }) {
  return (
    <div className="kb-changelog">
      {data.error && <MonitorNote role="alert">{data.error}</MonitorNote>}
      {!!data.nextCheck && !data.syncing && (
        <p className="kb-next">
          <Clock3 size={14} aria-hidden />
          {data.error ? "Retry" : "Next check"} · {time.format(data.nextCheck)}
        </p>
      )}
      {data.installed && <ArticleChanges update={data.installed} />}
      <div className="kb-releases">
        {data.releases.map((release, i) => {
          const active = release.version === data.version;
          return (
            <details key={release.version} open={i === 0}>
              <summary>
                <GitCommitHorizontal aria-hidden size={22} />
                <strong>v{release.version}</strong>
                {active ? <b>Installed</b> : i < data.available && <b>Available</b>}
                <time dateTime={release.publishedAt}>
                  {date.format(new Date(release.publishedAt))}
                </time>
                <ChevronDown size={16} aria-hidden />
              </summary>
              <BlockMarkdown
                text={
                  release.notes.replace(/^## Changes in [^\n]+\n+/i, "") ||
                  "No notes were published for this release."
                }
              />
              <a
                target="_blank"
                rel="noopener noreferrer"
                href={`https://github.com/tikoci/rosetta/releases/tag/v${release.version}`}
              >
                Full release notes <ArrowUpRight size={14} />
              </a>
            </details>
          );
        })}
      </div>
      {!data.releases.length && <p>Release notes will appear after the first successful check.</p>}
    </div>
  );
}

export function KnowledgeSync({ reload, onUpdate }: { reload: number; onUpdate: () => void }) {
  const [data, setData] = useState<KnowledgeUpdates>();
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
        width={620}
        open={open}
        onOpenChange={setOpen}
        eyebrow="Rosetta · Daily sync"
        title="Knowledge Base changelog"
        description={summary}
      >
        <Changelog data={data} />
      </MonitorDialog>
    </div>
  );
}
