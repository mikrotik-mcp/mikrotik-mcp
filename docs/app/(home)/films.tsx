"use client";
import Link from "next/link";
import { useState } from "react";
import s from "./home.module.css";

const chapters = [
  [0, "Start with a frozen call", "/docs/guides/client-investigations"],
  [12, "Inspect the live evidence", "/docs/dashboard/feed"],
  [24, "Compare two routes", "/docs/dashboard/plan"],
  [32, "Apply a reversible change", "/docs/guides/safe-mode"],
  [40, "Keep the incident record", "/docs/dashboard/flight-recorder"],
] as const;

export function playAt(seconds: number) {
  const film = document.getElementById("overview") as HTMLVideoElement;
  film.currentTime = seconds;
  film.focus({ preventScroll: true });
  if (
    film.getBoundingClientRect().bottom > window.innerHeight ||
    film.getBoundingClientRect().top < 70
  )
    film.scrollIntoView({ block: "center" });
  void film.play().catch(() => film.focus());
}

export function Watch() {
  return (
    <button onClick={() => playAt(0)}>
      <span aria-hidden>▶</span> Watch overview <small>0:52</small>
    </button>
  );
}

export function Film({
  id,
  title,
  onTime,
}: {
  id: string;
  title: string;
  onTime?: (time: number) => void;
}) {
  return (
    <video
      id={id}
      aria-label={title}
      controls
      playsInline
      preload="none"
      poster={`/films/${id}.jpg`}
      src={`/films/${id}.mp4`}
      onTimeUpdate={onTime ? (e) => onTime(e.currentTarget.currentTime) : undefined}
      onPlay={(e) => {
        for (const video of document.querySelectorAll("video"))
          if (video !== e.currentTarget) video.pause();
      }}
    >
      <track kind="captions" srcLang="en" label="English" src={`/films/${id}.vtt`} />
    </video>
  );
}

export function Overview() {
  const [time, setTime] = useState(0);
  const chapter = chapters.findLastIndex(([start]) => time >= start);
  const elapsed = `0:${String(Math.floor(time)).padStart(2, "0")}`;
  return (
    <section className={s.overview} aria-labelledby="film-title">
      <div>
        <Film id="overview" title="MikroTik MCP overview" onTime={setTime} />
        <div className={s.wave}>
          <small>{elapsed}</small>
          <div>
            <div
              className={s.bars}
              style={{
                background: `linear-gradient(to right, var(--accent) ${(time / 52) * 100}%, var(--color-fd-muted-foreground) 0)`,
              }}
            />
            <input
              type="range"
              min="0"
              max="52"
              step="0.25"
              value={time}
              aria-label="Seek through the overview"
              aria-valuetext={elapsed}
              onChange={(event) => {
                const film = document.getElementById("overview") as HTMLVideoElement;
                film.currentTime = event.currentTarget.valueAsNumber;
                setTime(film.currentTime);
                if (film.readyState === 0) void film.play().catch(() => film.focus());
              }}
            />
          </div>
          <small>0:52</small>
        </div>
      </div>
      <div>
        <p className={s.label}>Project tour / 00:52 / English</p>
        <h2 id="film-title">One call. Two routes.</h2>
        <ol>
          {chapters.map(([start, title, href], i) => (
            <li key={start} data-active={chapter === i}>
              <button
                onClick={() => playAt(start)}
                aria-current={chapter === i ? "step" : undefined}
              >
                <small>0:{String(start).padStart(2, "0")}</small>
                {title}
              </button>
              <Link href={href} aria-label={`Read the guide for “${title}”`} title="Read guide">
                ↗
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
