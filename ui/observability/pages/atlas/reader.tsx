import { useState } from "react";
import {
  BookOpen,
  ChevronRight,
  ExternalLink,
  FileCode,
  Play,
  Radio,
  TriangleAlert,
} from "lucide-react";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { BlockMarkdown } from "../../components/markdown";
import { CopyButton } from "../../kit";
import { MonitorButton } from "../../components/monitoring-ui";
import type { Results } from "./catalog";

export function SourceLink({ url, label }: { url: unknown; label: string }) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {label}
      <ExternalLink size={12} />
    </a>
  );
}

function time(seconds: unknown) {
  const n = Math.max(0, Math.floor(Number(seconds) || 0));
  return [Math.floor(n / 60), String(n % 60).padStart(2, "0")].join(":");
}

export function Reader({ data, open }: { data: Results; open: (id: string) => void }) {
  const { section, rows } = data;
  const [chosen, setChosen] = useState(0);
  const row = rows[chosen] ?? rows[0];
  const video = section === "videos";
  const example = section === "examples";
  const Icon = video
    ? Play
    : example
      ? FileCode
      : section === "warnings"
        ? TriangleAlert
        : section === "dude"
          ? Radio
          : BookOpen;
  const listing = section !== "page";
  const text = String(row.excerpt ?? "");
  return (
    <section className="ax-reader" data-kind={section}>
      {listing && (
        <PanelScrollArea className="ax-shelf max-h-[440px]">
          {rows.map((entry, i) => (
            <button type="button" key={i} onClick={() => setChosen(i)} aria-pressed={i === chosen}>
              <span>
                {video ? time(entry.seconds) : String(i + 1 + data.offset).padStart(2, "0")}
              </span>
              <b>
                {entry.title ?? entry.name}
                {entry.menu && <small>{entry.menu}</small>}
              </b>
              <ChevronRight size={14} />
            </button>
          ))}
        </PanelScrollArea>
      )}
      <article>
        <div className="at-meta">
          <Icon size={16} />{" "}
          {video
            ? time(row.seconds)
            : (row.type ??
              (section === "dude"
                ? "Archived manual"
                : example
                  ? "Configuration example"
                  : "RouterOS manual"))}{" "}
          {row.menu ?? row.chapter}
          {example && <CopyButton text={text} label="Copy example" />}
        </div>
        <h3>{row.title ?? row.name}</h3>
        {video && (
          <div className="ax-reel">
            <div className="ax-summary">
              <b>{row.chapter || "Transcript"}</b>
              <span>
                Match {chosen + 1} / {rows.length}
              </span>
            </div>
            <div>
              {rows.map((entry, i) => (
                <button
                  type="button"
                  key={i}
                  onClick={() => setChosen(i)}
                  aria-pressed={i === chosen}
                  aria-label={`Playhead ${i + 1} · ${time(entry.seconds)}`}
                  title={`${entry.title} · ${time(entry.seconds)}`}
                />
              ))}
            </div>
          </div>
        )}
        {example ? <pre>{text}</pre> : <BlockMarkdown text={text.replace(/^# [^\n]*\n+/, "")} />}
        <footer>
          {!!row.id && listing && (
            <MonitorButton size="sm" onClick={() => open(String(row.id))}>
              Read page
            </MonitorButton>
          )}
          <SourceLink url={row.url} label={video ? `Play at ${time(row.seconds)}` : "Source"} />
        </footer>
      </article>
    </section>
  );
}
