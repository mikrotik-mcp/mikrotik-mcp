import { useRef, useState } from "react";
import { Clapperboard, ExternalLink, PictureInPicture2, Play } from "lucide-react";
import { MonitorButton } from "../../components/monitoring-ui";
import type { Results } from "./catalog";

type VideoRow = Results["rows"][number];
const positions = new Map<string, number>();

export function time(seconds: unknown) {
  const n = Math.max(0, Math.floor(Number(seconds) || 0));
  return [Math.floor(n / 60), String(n % 60).padStart(2, "0")].join(":");
}

/** Rosetta provides timed passages, not a complete manifest or playback permissions. */
export function videoSource(row: VideoRow) {
  if (typeof row.url !== "string" || !URL.canParse(row.url)) return;
  // The index appends &t= even for direct URLs with no existing query string.
  const url = new URL(row.url.includes("?") ? row.url : row.url.replace(/&t=(\d+s?)$/, "?t=$1"));
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return;
  const start = Math.max(0, Math.floor(Number(row.seconds) || 0));
  const id =
    url.hostname === "youtu.be"
      ? url.pathname.slice(1)
      : ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)
        ? url.searchParams.get("v")
        : null;
  if (id && /^[\w-]{11}$/.test(id)) {
    return {
      key: id,
      start,
      url: `https://www.youtube.com/watch?v=${id}&t=${start}s`,
      embed: `https://www.youtube-nocookie.com/embed/${id}?start=${start}&autoplay=1&mute=1`,
      poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    };
  }
  if (/\.(mp4|webm|ogv)$/i.test(url.pathname) && url.protocol === "https:") {
    url.searchParams.delete("t");
    url.hash = "";
    return {
      key: url.origin + url.pathname,
      start,
      native: url.href,
      url: `${url.href}#t=${start}`,
    };
  }
  if (!url.searchParams.has("t") && start) url.searchParams.set("t", `${start}s`);
  const original = url.href;
  url.searchParams.delete("t");
  return { key: url.href, start, url: original };
}

export function VideoPassage({
  data,
  chosen,
  choose,
}: {
  data: Results;
  chosen: number;
  choose: (index: number) => void;
}) {
  const row = data.rows[chosen];
  const source = videoSource(row);
  const player = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState<number>();
  const [floating, setFloating] = useState(false);
  const [failed, setFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [pipError, setPipError] = useState(false);
  const resume = source?.native && positions.get(source.key);
  const title = String(row.title || "Video");
  const chapters = data.rows
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => source && videoSource(entry)?.key === source.key && entry.chapter)
    .sort((a, b) => Number(a.entry.seconds) - Number(b.entry.seconds));
  if (!source)
    return (
      <p>
        Source unavailable. {row.excerpt ? "Use the indexed passage below." : "Try another match."}
      </p>
    );
  const playable = source.native || source.embed;
  return (
    <>
      {playable && !failed && (
        <div className="ax-screen" data-floating={floating || undefined}>
          {playing === undefined ? (
            <button
              type="button"
              className="ax-poster"
              onClick={() => setPlaying(source.start)}
              aria-label={`Preview ${title} muted at ${time(source.start)}`}
            >
              {source.poster && !posterFailed ? (
                <img
                  src={source.poster}
                  alt=""
                  width={480}
                  height={360}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() => setPosterFailed(true)}
                />
              ) : (
                <Clapperboard aria-hidden="true" size={52} />
              )}
              <span>
                <Play aria-hidden="true" size={16} /> Muted preview · {time(source.start)}
              </span>
            </button>
          ) : source.native ? (
            <video
              ref={player}
              src={source.native}
              aria-label={title}
              muted
              playsInline
              controls
              autoPlay
              onLoadedMetadata={({ currentTarget }) => {
                currentTarget.currentTime = playing;
              }}
              onError={() => {
                setFailed(true);
                setFloating(false);
              }}
              onTimeUpdate={({ currentTarget }) => {
                if (!currentTarget.paused && currentTarget.currentTime > 0) {
                  if (positions.size >= 50 && !positions.has(source.key))
                    positions.delete(positions.keys().next().value!);
                  positions.set(source.key, Math.floor(currentTarget.currentTime));
                }
              }}
              onEnded={() => positions.delete(source.key)}
            />
          ) : (
            <iframe
              src={source.embed}
              title={title}
              allow="autoplay; picture-in-picture; fullscreen"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          )}
          {playing !== undefined && (
            <div className="ax-playback">
              <MonitorButton size="sm" onClick={() => setFloating(!floating)}>
                {floating ? "Dock player" : "Float player"}
              </MonitorButton>
              {source.native && document.pictureInPictureEnabled && (
                <MonitorButton
                  size="sm"
                  icon={<PictureInPicture2 />}
                  onClick={async () => {
                    try {
                      if (document.pictureInPictureElement === player.current)
                        await document.exitPictureInPicture();
                      else await player.current?.requestPictureInPicture();
                    } catch {
                      setPipError(true);
                    }
                  }}
                >
                  Picture in picture
                </MonitorButton>
              )}
              <MonitorButton
                size="sm"
                onClick={() => {
                  setFloating(false);
                  setPlaying(undefined);
                }}
              >
                Close
              </MonitorButton>
            </div>
          )}
        </div>
      )}
      <div className="ax-sources">
        <a href={source.url} target="_blank" rel="noopener noreferrer">
          Open source · {time(source.start)} <ExternalLink size={14} aria-hidden="true" />
        </a>
        {playing === undefined && !failed && !!resume && (
          <MonitorButton size="sm" onClick={() => setPlaying(resume)}>
            Resume · {time(resume)}
          </MonitorButton>
        )}
        {(!playable || failed || source.embed || pipError) && (
          <small>
            {!playable || failed
              ? "Preview unavailable. Open the source to try playback."
              : "If playback is restricted, open the source."}
          </small>
        )}
      </div>
      {chapters.length > 0 && (
        <div className="ax-chapters" role="group" aria-label="Indexed chapters">
          {chapters.map(({ entry, index }) => (
            <button
              type="button"
              key={index}
              aria-pressed={index === chosen}
              onClick={() => choose(index)}
            >
              {time(entry.seconds)} · {entry.chapter}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
