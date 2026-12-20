import { useState } from "react";
import { BookOpen, ChevronRight, ExternalLink, Play, Radio } from "lucide-react";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { BlockMarkdown } from "../../components/markdown";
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

export function ResultList({
  data,
  chosen,
  setChosen,
}: {
  data: Results;
  chosen: number;
  setChosen: (index: number) => void;
}) {
  const { rows, section } = data;
  const video = section === "videos";
  return (
    <PanelScrollArea className="ax-shelf max-h-[440px]">
      {rows.map((entry, i) => (
        <button type="button" key={i} onClick={() => setChosen(i)} aria-pressed={i === chosen}>
          <span>{video ? time(entry.seconds) : String(i + 1 + data.offset).padStart(2, "0")}</span>
          <b>
            {entry.title ?? entry.name}
            {entry.menu && <small>{entry.menu}</small>}
          </b>
          <ChevronRight size={14} />
        </button>
      ))}
    </PanelScrollArea>
  );
}

export function Reader({ data, open }: { data: Results; open: (id: string) => void }) {
  const { section, rows } = data;
  const [chosen, setChosen] = useState(0);
  const row = rows[chosen] ?? rows[0];
  const video = section === "videos";
  const Icon = video ? Play : section === "dude" ? Radio : BookOpen;
  const listing = section !== "page";
  const text = String(row.excerpt ?? "");
  return (
    <section className="ax-reader" data-kind={section}>
      {listing && <ResultList data={data} chosen={chosen} setChosen={setChosen} />}
      <article>
        <div className="at-meta">
          <Icon size={16} />{" "}
          {video
            ? time(row.seconds)
            : (row.type ?? (section === "dude" ? "Archived manual" : "RouterOS manual"))}{" "}
          {row.menu ?? row.chapter}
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
        <BlockMarkdown text={text.replace(/^# [^\n]*\n+/, "")} />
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
