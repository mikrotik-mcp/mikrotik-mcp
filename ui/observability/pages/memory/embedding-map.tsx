import "./embedding-map.css";
import { memo, useId } from "react";
import { Boxes, Database } from "lucide-react";
import type { Snapshot } from "./memory-engine";
import { labels } from "./memory-setup";
import { externalProfile } from "../../../../src/embeddings/settings";

const VectorField = memo(() => {
  const id = useId();
  return (
    <svg viewBox="0 0 360 200" className="em-field" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id}>
          <stop stopColor="var(--sig)" stopOpacity="0" />
          <stop offset=".23" stopColor="var(--sig)" />
          <stop offset=".5" stopColor="var(--entity-1)" />
          <stop offset=".77" stopColor="var(--entity-3)" />
          <stop offset="1" stopColor="var(--entity-3)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${id})`}>
        {Array.from({ length: 31 }, (_, i) => {
          const t = (i - 15) / 15;
          return (
            <path
              key={i}
              d={`M0 ${100 + 50 * t} C85 ${92 - 162 * t} 108 ${106 + 195 * t} 180 ${100 + 26 * t} C252 ${94 - 195 * t} 275 ${108 + 162 * t} 360 ${100 - 50 * t}`}
              strokeWidth=".85"
              opacity={0.33 + 0.52 * Math.abs(t)}
            />
          );
        })}
        <circle cx="180" cy="100" r="85" strokeDasharray="1 5" strokeWidth="3" />
        <circle cx="180" cy="100" r="73" opacity=".38" />
      </g>
      <g transform="translate(180,100)">
        <path d="M0 -43 38 -21V21L0 43 -38 21V-21Z" fill="var(--card)" stroke={`url(#${id})`} />
        {Array.from({ length: 7 }, (_, i) => (
          <path
            key={i}
            transform={`translate(0 ${i * 5 - 15})`}
            d="M0 -18 31 0 0 18 -31 0Z"
            fill={`url(#${id})`}
            fillOpacity=".15"
            stroke={`url(#${id})`}
            strokeWidth="1.5"
          />
        ))}
        <circle r="4" fill="var(--foreground)" />
      </g>
    </svg>
  );
});

export function EmbeddingMap({ data }: { data: Snapshot }) {
  const { engine, index, toolSearch, tools } = data;
  const memoryStatus = !index
    ? "Disabled"
    : engine.mode !== "hybrid"
      ? "Keyword only"
      : index.paused
        ? "Paused"
        : index.busy
          ? "Processing"
          : index.serving
            ? "Serving"
            : "Not serving";
  const collections = [
    {
      label: "Memory",
      Icon: Database,
      profile: engine.profile,
      status: memoryStatus,
      serving: engine.mode === "hybrid" ? index?.serving : null,
    },
    {
      label: "Tool catalog",
      Icon: Boxes,
      profile: engine.toolProfile,
      status: toolSearch ? tools.status : "Disabled",
      serving: toolSearch ? tools.profile : null,
    },
  ];
  return (
    <section className="em-map" aria-label="Configured embedding models">
      <VectorField />
      {collections.map(({ label, Icon, profile, status, serving }) => {
        const provider = data.providers?.find((p) => p.verified.some((v) => v.profile === profile));
        const verified = provider?.verified.find((v) => v.profile === profile);
        const local = data.models.find((m) => m.key === profile);
        const dim = verified?.dim ?? local?.dim;
        return (
          <div key={label} className="em-endpoint">
            <h3>
              <Icon size={18} />
              {label}
            </h3>
            <span className="em-origin">
              {provider?.name ?? (externalProfile(profile) ? "External provider" : "Local")}
            </span>
            <strong dir="ltr">{verified?.model ?? labels[profile] ?? "Unavailable model"}</strong>
            <div className="em-meta">
              <span data-live={["serving", "ready"].includes(status.toLowerCase())}>{status}</span>
              {!!dim && <span>{dim.toLocaleString("en-US")} dimensions</span>}
            </div>
            {serving && serving !== profile && <small>Index uses a different profile</small>}
          </div>
        );
      })}
    </section>
  );
}
