import { useEffect, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Layers3,
  SlidersHorizontal,
  CircleCheck,
  Play,
  ChevronDown,
  Lightbulb,
  Lock,
  RotateCcw,
  Route,
  Sparkles,
} from "lucide-react";
import type { StudyReport, sandbox } from "../../../../src/learning/lab";
import type { tutor } from "../../../../src/learning/tutor";
import { MonitorButton, MonitorSelect } from "../../components/monitoring-ui";
import { Field, TextInput } from "../../kit";
import { postOperation } from "../../services/api";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { Scene, scenarioIcons } from "./scene";
import "./style.css";

type Profile = StudyReport["profile"];
const docs = "https://mikrotik-mcp.usestrict.dev/docs/";
const api = "/api/learning-lab/";
const key = "mikrotik-learning-profile";
const message = (error: unknown) => (error instanceof Error ? error.message : "Try again.");

function preferences() {
  try {
    const { learner, routeros, mcp } = JSON.parse(localStorage.getItem(key) ?? "{}");
    return { learner, routeros, mcp };
  } catch {
    return {};
  }
}

function PacketBench({ lesson }: { lesson: StudyReport["lesson"] }) {
  const [side, setSide] = useState("WAN");
  const [port, setPort] = useState("22");
  const [policy, setPolicy] = useState("baseline");
  const [trace, setTrace] = useState<ReturnType<typeof sandbox>>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    setError("");
    setTrace(undefined);
    try {
      setTrace(
        await postOperation<ReturnType<typeof sandbox>>(`${api}packet`, {
          packet: { side, port: Number(port), policy },
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ll-bench">
      <Scene lesson={lesson} side={side} port={port} trace={trace} />
      <h3>
        <Route size={16} />
        Packet bench
      </h3>
      <div className="ll-row">
        <Field label="Source">
          <MonitorSelect
            label="Source"
            disabled={busy}
            value={side}
            onChange={(v) => {
              setSide(v);
              setTrace(undefined);
            }}
            options={["WAN", "LAN"].map((value) => ({ value, label: value }))}
          />
        </Field>
        <Field label="TCP port">
          <TextInput
            label="TCP port"
            value={port}
            onChange={(v) => {
              setPort(v);
              setTrace(undefined);
            }}
            disabled={busy}
            maxLength={5}
            inputMode="numeric"
            mono
          />
        </Field>
        <Field label="Policy">
          <MonitorSelect
            label="Policy"
            disabled={busy}
            value={policy}
            onChange={(v) => {
              setPolicy(v);
              setTrace(undefined);
            }}
            options={[
              { value: "baseline", label: "Baseline" },
              { value: "open-ssh", label: "Allow WAN SSH" },
              { value: "deny-web", label: "Block LAN web" },
            ]}
          />
        </Field>
        <MonitorButton
          disabled={busy || !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535}
          onClick={run}
        >
          Trace packet
        </MonitorButton>
      </div>
      {error && <p role="alert">{error}</p>}
      {trace && (
        <div aria-live="polite">
          <div className="ll-line ll-flow">
            <code>{trace.packet.srcAddress}</code>
            <ArrowRight size={14} />
            <strong>{trace.path}</strong>
            <ArrowRight size={14} />
            <code>
              {trace.packet.dstAddress}:{trace.packet.dstPort}
            </code>
            <b data-verdict={trace.verdict}>{trace.verdict}</b>
          </div>
          {trace.steps.map((s, i) => (
            <p key={i}>
              <code>{s.chain}</code> {s.note}
            </p>
          ))}
          <details>
            <summary>Inspect sample rules</summary>
            <pre>{trace.config}</pre>
          </details>
        </div>
      )}
    </section>
  );
}

function Tutor({ report, attempt }: { report: StudyReport; attempt?: string }) {
  const [question, ask] = useState("");
  const [model, setModel] = useState("");
  const [response, show] = useState<Awaited<ReturnType<typeof tutor>>>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    setError("");
    show(undefined);
    const { routeros, mcp } = report.profile;
    try {
      show(
        await postOperation<Awaited<ReturnType<typeof tutor>>>(`${api}tutor`, {
          routeros,
          mcp,
          lesson: report.lesson.id,
          step: report.step.id,
          question,
          attempt,
          model: model.trim() || undefined,
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ll-panel ll-tutor">
      <div className="ll-line">
        <h3>
          <Sparkles size={18} /> Learning tutor
        </h3>
        <span className="ll-tag">{model.trim() ? "Local AI" : "Offline reference"}</span>
      </div>
      <p>
        {attempt ? "Ask why your last answer needs work." : "Ask about this step or a tool."} Use
        sample data only.
      </p>
      <form
        className="ll-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && question.trim()) void send();
        }}
      >
        <TextInput
          label="Question"
          disabled={busy}
          value={question}
          onChange={ask}
          maxLength={600}
          placeholder={`How does ${report.step.tool} work?`}
        />
        <MonitorButton type="submit" disabled={!question.trim() || busy}>
          {busy ? "Looking up…" : "Ask tutor"}
        </MonitorButton>
      </form>
      <details>
        <summary>Optional local AI</summary>
        <p>
          Enter an installed Ollama model to send the question and references to Ollama on the MCP
          host. Clear the field for reference answers.
        </p>
        <TextInput
          label="Local model"
          disabled={busy}
          value={model}
          onChange={setModel}
          placeholder="Model name"
          mono
        />
      </details>
      {error && <p role="alert">{error}</p>}
      {response && (
        <div className="ll-response" aria-live="polite">
          <strong>
            {response.mode === "fallback"
              ? "Local model unavailable · showing references"
              : response.mode === "ollama"
                ? "AI suggestion · check the sources"
                : "Reference answer"}
          </strong>
          <p>{response.answer}</p>
          {response.fields.length > 0 && (
            <details>
              <summary>{response.tool} · installed parameters</summary>
              {response.fields.map((f) => (
                <p key={f.name}>
                  <code>
                    {f.name}
                    {f.required ? " *" : ""}
                  </code>{" "}
                  {f.type} · {f.description}
                </p>
              ))}
            </details>
          )}
          <div className="ll-line">
            {response.sources.map((s) => (
              <a target="_blank" rel="noreferrer" key={s.url} href={s.url}>
                {s.title} ↗
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function Track({
  report,
  apply,
  busy,
}: {
  report: StudyReport;
  apply: (track: Profile) => void;
  busy: boolean;
}) {
  const [p, set] = useState(report.profile);
  return (
    <div className="ll-row">
      <Field label="Learner">
        <TextInput
          label="Learner"
          value={p.learner}
          onChange={(learner) => set({ ...p, learner })}
          maxLength={32}
          mono
        />
      </Field>
      <Field label="RouterOS">
        <TextInput
          label="RouterOS"
          value={p.routeros}
          onChange={(routeros) => set({ ...p, routeros })}
          maxLength={8}
          mono
        />
      </Field>
      <Field label="MCP track">
        <MonitorSelect
          label="MCP track"
          value={p.mcp}
          onChange={(mcp) => set({ ...p, mcp: mcp as Profile["mcp"] })}
          options={[
            { value: "installed", label: `Installed · ${report.installedVersion}` },
            ...["7.19.0", "7.10.0"].map((value) => ({ value, label: value })),
          ]}
        />
      </Field>
      <MonitorButton
        disabled={busy || JSON.stringify(p) === JSON.stringify(report.profile)}
        onClick={() => apply(p)}
      >
        Switch track
      </MonitorButton>
    </div>
  );
}

export function LearningLab() {
  const [report, setReport] = useState<StudyReport>();
  const [settings, setSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState("");
  const [hint, setHint] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [changed, setChanged] = useState(false);
  async function load(body: object, action = "study") {
    setBusy(true);
    setError("");
    try {
      const data = await postOperation<StudyReport>(api + action, body);
      setReport(data);
      setSettings(false);
      setChanged(false);
      setConfirm(false);
      if (!data.feedback) {
        setAnswer("");
        setHint(false);
      }
      try {
        localStorage.setItem(key, JSON.stringify(data.profile));
      } catch {
        /* Preferences are optional. */
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let active = true;
    void postOperation<StudyReport>(`${api}study`, preferences()).then(
      (data) => {
        if (active) setReport(data);
      },
      (e) => {
        if (active) setError(message(e));
      },
    );
    return () => {
      active = false;
    };
  }, []);
  const problem = error && (
    <div role="alert" className="ll-line">
      {error}
      <MonitorButton size="sm" onClick={() => load(report?.profile ?? {})}>
        Reload track
      </MonitorButton>
    </div>
  );
  if (!report) return <div className="ll-page">{problem || "Loading lessons…"}</div>;
  const { catalog, profile, lesson, step, nextStep, nextLesson, canSave } = report;
  const feedback = changed ? undefined : report.feedback;
  const current = { ...profile, lesson: lesson.id, step: step.id };
  const save = canSave && step.id === nextStep;
  const active = catalog.filter((l) => !l.requires);
  const completed = active.reduce((a, l) => a + l.completed, 0);
  const total = active.reduce((a, l) => a + l.total, 0);
  const position = lesson.steps.findIndex((s) => s.id === step.id);
  const next = canSave ? nextStep : lesson.steps[position + 1]?.id;
  const select = (value: string) => {
    setAnswer(value);
    setChanged(true);
  };
  const demo = feedback?.demonstration;
  return (
    <div className="ll-page" aria-busy={busy}>
      <header className="ll-line ll-heading">
        <h2>
          <Layers3 size={24} />
          Interactive Learning Lab
        </h2>
        <button
          type="button"
          className="ll-profile"
          aria-label={`Learning settings for ${profile.learner}`}
          aria-expanded={settings}
          disabled={busy}
          onClick={() => setSettings(!settings)}
        >
          <SlidersHorizontal size={15} />
          <strong>{profile.learner}</strong>
          <span>RouterOS {profile.routeros}</span>
          <span>MCP {profile.mcp === "installed" ? report.installedVersion : profile.mcp}</span>
          <ChevronDown size={14} />
        </button>
      </header>
      {settings && (
        <div className="ll-panel ll-settings">
          <Track key={JSON.stringify(profile)} report={report} busy={busy} apply={(p) => load(p)} />
          <small>Use a shared workspace nickname. Each version track has separate progress.</small>
        </div>
      )}
      {problem}
      {!canSave && <p>Read-only practice. Explore any step without saving progress.</p>}
      <div className="ll-compact">
        <MonitorSelect
          label="Scenario"
          disabled={busy}
          value={lesson.id}
          onChange={(id) => load({ ...profile, lesson: id })}
          options={catalog.map((l) => ({
            value: l.id,
            label: l.title,
            description: l.requires ?? `${l.completed} / ${l.total} steps`,
            disabled: !!l.requires,
          }))}
        />
        <small>
          {completed} / {total} steps
        </small>
      </div>
      <div className="ll-grid">
        <aside className="ll-panel ll-path">
          <div className="ll-path-head">
            <svg viewBox="0 0 56 56" width="56" height="56" aria-hidden="true">
              {Array.from({ length: total }, (_, i) => (
                <circle
                  key={i}
                  cx="28"
                  cy="28"
                  r="23"
                  pathLength={total}
                  strokeWidth="5"
                  fill="none"
                  stroke={i < completed ? "var(--sig)" : "var(--chart-dot)"}
                  strokeDasharray={`0.75 ${total - 0.75}`}
                  transform={`rotate(${(i / total) * 360 - 90} 28 28)`}
                />
              ))}
              <text x="28" y="32" textAnchor="middle" fill="currentColor">
                {Math.round((100 * completed) / total)}%
              </text>
            </svg>
            <div>
              <h3>Learning path</h3>
              <small>
                {completed} / {total} steps
              </small>
            </div>
          </div>
          {catalog.map((l, i) => {
            const done = l.completed === l.total;
            const Icon = l.requires ? Lock : done ? Check : (scenarioIcons[l.id] ?? Layers3);
            return (
              <div key={l.id}>
                {catalog[i - 1]?.level !== l.level && <h4>{l.level}</h4>}
                <button
                  type="button"
                  className="ll-lesson"
                  aria-current={l.id === lesson.id ? "page" : undefined}
                  disabled={busy || !!l.requires}
                  onClick={() => load({ ...profile, lesson: l.id })}
                >
                  <span className="ll-pin" data-done={done}>
                    <Icon size={15} />
                  </span>
                  <span>{l.title}</span>
                  <small>
                    {l.completed}/{l.total}
                  </small>
                </button>
                {l.requires && <p>{l.requires}</p>}
              </div>
            );
          })}
        </aside>
        <div className="ll-work">
          <article className="ll-panel ll-practice">
            <div className="ll-stage" key={lesson.id}>
              <div className="ll-line">
                <span className="ll-label">
                  Scenario{" "}
                  {String(catalog.findIndex((l) => l.id === lesson.id) + 1).padStart(2, "0")} ·{" "}
                  {lesson.level}
                </span>
                <a href={docs + lesson.guide} target="_blank" rel="noreferrer">
                  <BookOpen size={14} /> Guide ↗
                </a>
              </div>
              <h3 className="ll-title">{lesson.title}</h3>
              <p>{lesson.context}</p>
              {lesson.id === "firewall" ? (
                <PacketBench lesson={lesson} />
              ) : (
                <Scene lesson={lesson} />
              )}
            </div>
            <div className="ll-exercise" key={step.id}>
              <div className="ll-line">
                <div className="ll-steps">
                  {lesson.steps.map((s, i) => (
                    <button
                      type="button"
                      key={s.id}
                      disabled={busy}
                      aria-current={step.id === s.id ? "step" : undefined}
                      onClick={() => load({ ...current, step: s.id })}
                    >
                      {i < lesson.completed ? <Check size={14} /> : <i />} Step {i + 1}
                    </button>
                  ))}
                </div>
                <code className="ll-tool">{step.tool}</code>
              </div>
              <h3 className="ll-prompt">{step.prompt}</h3>
              {step.options.map((o, i) => (
                <button
                  type="button"
                  key={o.value}
                  className="ll-option"
                  disabled={busy}
                  aria-pressed={answer === o.value}
                  onClick={() => select(o.value)}
                >
                  <code>{String.fromCharCode(65 + i)}</code>
                  <span>{o.label}</span>
                  {answer === o.value ? <CircleCheck size={17} /> : <i />}
                </button>
              ))}
              {step.placeholder && (
                <TextInput
                  placeholder={step.placeholder}
                  label={step.placeholder}
                  disabled={busy}
                  mono
                  value={answer}
                  maxLength={160}
                  onChange={select}
                />
              )}
              <div className="ll-line ll-actions">
                <MonitorButton
                  variant="primary"
                  disabled={busy || !answer.trim()}
                  onClick={() => load({ ...current, answer }, save ? "submit" : "study")}
                >
                  {save ? "Check & save" : "Check preview"}
                </MonitorButton>
                <MonitorButton
                  variant="ghost"
                  disabled={busy}
                  icon={<Lightbulb size={15} />}
                  onClick={() => setHint(!hint)}
                >
                  {hint ? "Hide hint" : "Hint"}
                </MonitorButton>
                <MonitorButton
                  variant="ghost"
                  icon={<Play size={14} />}
                  disabled={busy}
                  onClick={() => load({ ...current, demo: true })}
                >
                  Worked example
                </MonitorButton>
              </div>
              {hint && (
                <p className="ll-hint">
                  <Lightbulb size={16} />
                  {step.hint}
                </p>
              )}
              {feedback && (
                <div
                  className="ll-response"
                  data-result={demo ? "demo" : feedback.passed ? "pass" : "retry"}
                  role="status"
                >
                  <strong className={feedback.passed ? "" : "ll-miss"}>
                    {demo
                      ? `Example · ${step.options.find((o) => o.value === demo)?.label ?? demo}`
                      : feedback.passed
                        ? "Correct"
                        : "Try again"}
                  </strong>
                  <p>{feedback.explanation}</p>
                  {feedback.evidence != null && (
                    <details>
                      <summary>Inspect evidence</summary>
                      <PanelScrollArea className="ll-evidence">
                        <pre>{JSON.stringify(feedback.evidence, null, 2)}</pre>
                      </PanelScrollArea>
                    </details>
                  )}
                  <small>{feedback.saved ? "Attempt saved" : "Preview · progress unchanged"}</small>
                </div>
              )}
              <div className="ll-line ll-footer">
                <span>
                  {lesson.completed === lesson.total
                    ? "Lesson complete"
                    : `${lesson.completed} of ${lesson.total} complete`}{" "}
                  · {lesson.attempts} {lesson.attempts === 1 ? "attempt" : "attempts"}
                </span>
                {next && next !== step.id ? (
                  <MonitorButton
                    variant="primary"
                    disabled={busy}
                    onClick={() => load({ ...current, step: next })}
                  >
                    {position + 1 === lesson.completed || !canSave ? "Next step" : "Resume"}
                    <ChevronRight size={14} />
                  </MonitorButton>
                ) : !next && nextLesson ? (
                  <MonitorButton
                    disabled={busy}
                    onClick={() => load({ ...profile, lesson: nextLesson })}
                  >
                    Next lesson <ChevronRight size={14} />
                  </MonitorButton>
                ) : null}
                {canSave && lesson.attempts > 0 && (
                  <MonitorButton
                    disabled={busy}
                    variant="ghost"
                    size="sm"
                    icon={<RotateCcw size={14} />}
                    onClick={() => setConfirm(!confirm)}
                  >
                    {confirm ? "Cancel" : "Reset"}
                  </MonitorButton>
                )}
              </div>
              {confirm && (
                <div className="ll-line">
                  <p>Clear this lesson for {profile.learner} on the selected track?</p>
                  <MonitorButton
                    disabled={busy}
                    variant="danger"
                    onClick={() => load({ ...profile, lesson: lesson.id, confirm: true }, "reset")}
                  >
                    Clear progress
                  </MonitorButton>
                </div>
              )}
            </div>
          </article>
          <Tutor
            key={JSON.stringify(current)}
            report={report}
            attempt={feedback && !feedback.passed ? answer : undefined}
          />
        </div>
      </div>
    </div>
  );
}
