import { useId, useState } from "react";
import {
  ArrowRight,
  Box,
  Braces,
  Cable,
  Check,
  Cloud,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Monitor,
  Search,
  Server,
} from "lucide-react";
import { TextInput } from "../kit";
import { MonitorButton, MonitorDialog, MonitorNote, MonitorSelect } from "./monitoring-ui";
import { saveMemory } from "../pages/memory/memory-editors";
import "./provider-connect.css";

function ConnectionArt() {
  const uid = useId();
  return (
    <svg className="pc-art" viewBox="0 0 342 156" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={uid} x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="var(--foreground)" />
          <stop offset=".48" stopColor="var(--primary)" />
          <stop offset="1" stopColor="var(--page-accent)" />
        </linearGradient>
        <radialGradient id={`${uid}halo`}>
          <stop stopColor="var(--entity-6)" stopOpacity=".32" />
          <stop offset="1" stopColor="var(--entity-1)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="187" cy="82" rx="151" ry="98" fill={`url(#${uid}halo)`} />
      {[-2, -1, 0, 1, 2].map((n, i) => (
        <g key={n} stroke={i < 3 ? "var(--primary)" : "var(--entity-3)"}>
          <path
            d={`M${18 + Math.abs(n) * 18} ${82 + n * 29} h30 Q${105} ${82 + n * 29} 119 ${82 + n * 10} H180 M191 ${82 + n * 10} H241 L${263 + Math.abs(n) * 9} ${82 + n * 26} H${330 - Math.abs(n) * 16}`}
            opacity=".55"
          />
          <circle cx={18 + Math.abs(n) * 18} cy={82 + n * 29} r="3" fill="var(--muted)" />
          <circle cx={330 - Math.abs(n) * 16} cy={82 + n * 26} r="2.6" fill="var(--muted)" />
          <path d={`M${60 + i * 6} ${82 + n * 29} h7`} strokeWidth="2" strokeLinecap="round" />
        </g>
      ))}
      {[2, 1, 0].map((n) => (
        <g
          key={n}
          transform={`translate(183 ${55 + n * 21})`}
          stroke={n === 2 ? "var(--entity-3)" : n === 1 ? "var(--entity-8)" : "var(--primary)"}
          strokeLinejoin="round"
        >
          <path
            d="M-54 0 L0 28 L54 0 V9 L0 37 L-54 9Z"
            fill="color-mix(in srgb,var(--popover) 79%,var(--entity-1))"
          />
          <path d="M0 28V37 M-45 8l13 7 M32 15l3-1.6 M40 11l3-1.6" />
          <path
            d="M-54 0 0-28 54 0 0 28Z"
            fill="color-mix(in srgb,var(--popover) 84%,var(--entity-1))"
          />
          <path d="M-54 0 0-28 54 0 0 28Z" fill={`url(#${uid})`} fillOpacity={n ? 0.18 : 0.48} />
        </g>
      ))}
      <g fill="var(--foreground)" transform="translate(183 55) scale(1 .52) rotate(45)">
        {Array.from({ length: 9 }, (_, i) => (
          <rect
            key={i}
            x={((i % 3) - 1) * 11 - 4}
            y={(Math.floor(i / 3) - 1) * 11 - 4}
            width="8"
            height="8"
            rx="2"
            opacity={i === 4 ? 1 : 0.8}
          />
        ))}
      </g>
    </svg>
  );
}
type Draft = { name: string; url: string; key: string };
export function ProviderConnect({
  busy,
  error,
  cancel,
  connect,
}: {
  busy: boolean;
  error: string;
  cancel: () => void;
  connect: (value: Draft, model?: string) => void;
}) {
  const [name, setName] = useState(""),
    [url, setUrl] = useState(""),
    [key, setKey] = useState("");
  const [visible, reveal] = useState(false),
    [loading, setLoading] = useState(false);
  const [models, setModels] = useState<string[]>(),
    [choice, choose] = useState(""),
    [failure, fail] = useState("");
  const locked = busy || loading;
  function reset() {
    setModels(undefined);
    choose("");
    fail("");
  }
  const endpoint = URL.canParse(url) ? new URL(url) : null;
  const local = endpoint && ["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname);
  const valid =
    endpoint &&
    !endpoint.username &&
    !endpoint.password &&
    !endpoint.search &&
    !endpoint.hash &&
    (endpoint.protocol === "https:" || (local && endpoint.protocol === "http:"));
  async function discover() {
    setLoading(true);
    reset();
    try {
      const result = await saveMemory<{ models: string[] }>("/api/memory/providers", {
        action: "discover",
        url,
        key,
      });
      setModels(result.models);
      choose(
        result.models.find(
          (x) => /embed|bge|e5-|gte-|nomic|arctic|voyage|jina/i.test(x) && !/rerank/i.test(x),
        ) ??
          result.models[0] ??
          "",
      );
    } catch {
      fail("Couldn’t load models. Check the endpoint and API key.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <MonitorDialog
      open
      width={790}
      closeDisabled={locked}
      dismissible={false}
      onOpenChange={(v) => {
        if (!v && !locked) cancel();
      }}
      eyebrow={
        <span className="pc-kicker">
          <Cable size={15} /> Embedding providers
        </span>
      }
      title={
        <>
          <span>Connect a provider</span>
          <ConnectionArt />
        </>
      }
      description="Link an OpenAI-compatible endpoint to your workspace."
      footer={
        <div className="pc-footer">
          <span>
            <LockKeyhole size={14} />
            Keys are stored on this server
          </span>
          <MonitorButton disabled={locked} onClick={cancel} variant="ghost">
            Cancel
          </MonitorButton>
          <MonitorButton
            type="submit"
            form="pc-connect"
            disabled={locked || !valid || !name.trim()}
            variant="primary"
          >
            {busy ? "Connecting…" : "Connect & load"}
            <ArrowRight size={16} />
          </MonitorButton>
        </div>
      }
    >
      <form
        className="monitor-dialog-body pc-connect"
        id="pc-connect"
        onSubmit={(e) => {
          e.preventDefault();
          if (!locked && valid && name.trim()) connect({ name, url, key }, choice || undefined);
        }}
      >
        <div className="pc-grid">
          <label>
            <span>
              Provider name <b>*</b>
            </span>
            <TextInput
              name="name"
              icon={<Server />}
              value={name}
              onChange={setName}
              placeholder="My provider"
              required
              maxLength={60}
              disabled={locked}
            />
          </label>
          <label>
            <span>
              Base URL <b>*</b>
            </span>
            <TextInput
              name="url"
              icon={<Link2 />}
              type="url"
              value={url}
              onChange={(v) => {
                setUrl(v);
                reset();
              }}
              placeholder="https://api.example.com/v1"
              required
              disabled={locked}
            />
          </label>
        </div>
        <label>
          <span>
            API key <small>Optional for local servers</small>
          </span>
          <TextInput
            name="key"
            icon={<KeyRound />}
            value={key}
            type={visible ? "text" : "password"}
            autoComplete="new-password"
            spellCheck={false}
            onChange={(v) => {
              setKey(v);
              reset();
            }}
            placeholder="Enter your API key"
            disabled={locked}
            end={
              <button
                type="button"
                className="pc-eye"
                aria-label={visible ? "Hide API key" : "Show API key"}
                onClick={() => reveal(!visible)}
              >
                {visible ? <EyeOff /> : <Eye />}
              </button>
            }
          />
        </label>
        <section className="pc-discover">
          <div className="pc-bar">
            <Box size={18} />
            <strong>Model discovery</strong>
            <MonitorButton
              size="sm"
              icon={loading ? <LoaderCircle className="animate-spin" /> : <Search />}
              disabled={locked || !valid}
              onClick={() => void discover()}
            >
              {loading ? "Finding…" : "Find models"}
            </MonitorButton>
          </div>
          <div className="pc-trace">
            <span>
              {local ? <Monitor /> : <Cloud />}
              {valid ? endpoint.host : "Endpoint"}
            </span>
            <i />
            <code>GET</code>
            <span>{valid ? endpoint.pathname.replace(/\/+$/, "") : "/v1"}/models</span>
            <i />
            <span>
              <Braces />
              {models ? `${models.length} models` : "Models"}
            </span>
          </div>
          {models?.length ? (
            <div className="pc-results">
              <Check size={16} />
              <MonitorSelect
                label="Model to preview after connecting"
                value={choice}
                onChange={choose}
                options={models.map((value) => ({ value, label: value }))}
              />
            </div>
          ) : (
            <p>
              {models
                ? "The provider returned no models."
                : url && !valid
                  ? "Use HTTPS or a local loopback URL without credentials, query or fragment."
                  : "Preview available models now or load them automatically when you connect."}
            </p>
          )}
        </section>
        {(failure || error) && <MonitorNote tone="bad">{failure || error}</MonitorNote>}
      </form>
    </MonitorDialog>
  );
}
