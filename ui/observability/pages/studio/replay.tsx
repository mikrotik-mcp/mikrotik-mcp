import { displayDateTime } from "../../lib/display-date";
import { Slider } from "../../kit";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function Replay({
  points,
  position,
  seek,
  label,
}: {
  points: { at: number; state: string }[];
  position: number;
  seek: (index: number) => void;
  label: string;
}) {
  const point = points[position];
  if (!point)
    return (
      <div className="studio-wire">
        No samples yet. <a href="#/flight-recorder">Open Flight Recorder →</a>
      </div>
    );
  return (
    <div className="sample-replay">
      <div className="studio-line">
        <span className="studio-mono">{displayDateTime(new Date(point.at))}</span>
        <div className="studio-actions">
          <button
            aria-label="Previous sample"
            disabled={position === 0}
            onClick={() => seek(position - 1)}
          >
            <ChevronLeft />
          </button>
          <button
            aria-label="Next sample"
            disabled={position === points.length - 1}
            onClick={() => seek(position + 1)}
          >
            <ChevronRight />
          </button>
          <button disabled={position === points.length - 1} onClick={() => seek(points.length - 1)}>
            Latest
          </button>
        </div>
      </div>
      <div className="studio-strip" aria-hidden="true">
        {points.map((v, i) => (
          <i
            key={i}
            data-state={v.state}
            data-selected={i === position}
            onClick={() => seek(i)}
            title={`${displayDateTime(new Date(v.at))} · ${v.state}`}
          />
        ))}
      </div>
      {points.length > 1 && (
        <Slider
          value={position}
          min={0}
          max={points.length - 1}
          step={1}
          label={label}
          format={(n) => `${n + 1} / ${points.length}`}
          onChange={(v) => seek(Number(v))}
        />
      )}
    </div>
  );
}
