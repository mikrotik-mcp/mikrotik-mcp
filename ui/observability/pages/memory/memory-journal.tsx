import { displayDate, displayDateTime, displayDatesInText } from "../../lib/display-date";
import { useRef, useState } from "react";
import { Plus, RefreshCw, Search } from "lucide-react";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { MemorySelect, saveMemory } from "./memory-editors";
import { message, options, useSnapshot } from "./memory-engine";
import type { Snapshot } from "./memory-engine";
import { Field, TextInput } from "../../kit";
import {
  MonitorButton,
  MonitorNote,
  MonitorPanel,
  MonitorTabs,
} from "../../components/monitoring-ui";
import { toast } from "../../lib/toast-action";

type EventRow = {
  id: string;
  type: string;
  entity: string;
  ts: number;
  observationId: number;
  revision: number;
  content: string | null;
  goalRevision: number;
  status: string | null;
  parent: string | null;
  relation: string;
  tier: string;
  importance: number;
};
type Lesson = {
  id: number;
  entity: string;
  content: string;
  shown: number;
  followed: number;
  missed: number;
  unrelated: number;
};
type Pair = {
  entity: string;
  left: string;
  right: string;
  a: number;
  b: number;
  leftRevision: number;
  rightRevision: number;
  similarity: number;
};
type Journal = {
  events: EventRow[];
  lessons: Lesson[];
  pairs: Pair[];
  archive: { id: number; entity: string; content: string; revision: number }[];
};
type Hit = { id: number; content: string; similarity: number };
const percent = (value: number) => `${Math.round(value * 100)}%`;

/** Decode and crop locally. Only the normalized pixel grid goes to the MCP host. */
async function pixels(file: File) {
  if (file.size > 12000000) throw new Error("Choose an image smaller than 12 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 224;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable");
    const side = Math.min(bitmap.width, bitmap.height);
    ctx.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      224,
      224,
    );
    const { data } = ctx.getImageData(0, 0, 224, 224);
    let rgb = "";
    for (let i = 0; i < data.length; i += 4)
      rgb += String.fromCharCode(data[i], data[i + 1], data[i + 2]);
    return btoa(rgb);
  } finally {
    bitmap.close();
  }
}
export function MemoryJournal({ entity, onChange }: { entity: string; onChange: () => void }) {
  const { data, error, refresh } = useSnapshot<Journal>("journal", false);
  const { data: config } = useSnapshot<Snapshot>("engine", false);
  const [tab, setTab] = useState("timeline");
  const [busy, setBusy] = useState(false);
  const [type, setType] = useState("goal");
  const [content, setContent] = useState("");
  const [filter, setFilter] = useState("");
  const [parent, setParent] = useState("");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [undo, setUndo] = useState<{ id: number; revision: number }>();
  const target = useRef<EventRow | null>(null),
    file = useRef<HTMLInputElement>(null);
  async function send(path: string, body: unknown) {
    setBusy(true);
    try {
      const result = await saveMemory<{ archived?: number; revision: number }>(
        `/api/memory/${path}`,
        body,
      );
      if (path === "journal") {
        setContent("");
        setParent("");
      }
      if (path === "duplicates" && result.archived)
        setUndo({ id: result.archived, revision: result.revision });
      if (path === "facts/revise") setUndo(undefined);
      await refresh();
      onChange();
      toast.success("Memory updated");
    } catch (e) {
      toast.error(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (error || !data)
    return (
      <MonitorPanel
        title="Journal"
        extra={<MonitorButton onClick={() => void refresh()}>Retry</MonitorButton>}
      >
        {error || "Loading history…"}
      </MonitorPanel>
    );
  const matches = (e: string) => !entity || entity === e;
  const rows = data.events.filter((x) => matches(x.entity));
  const goals = rows.filter((x) => x.type === "goal" && x.status);
  const lessons = data.lessons.filter((x) => matches(x.entity));
  const pairs = data.pairs.filter((x) => matches(x.entity));
  const visible = (tab === "goals" ? goals : rows).filter((x) =>
    [x.entity, x.type, x.content, x.id, x.parent, displayDate(new Date(x.ts))]
      .join(" ")
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );
  const clip = config?.engine.images && config.models.some((m) => m.key === "clip" && m.installed);
  return (
    <section className="me-stack">
      <MonitorPanel
        title={entity || "All entities"}
        description="Choose an entity in the library to focus the journal or add an entry. Showing the most recent 100 events."
        extra={
          <MonitorButton icon={<RefreshCw />} onClick={() => void refresh()}>
            Refresh
          </MonitorButton>
        }
      >
        <MonitorTabs
          label="Journal sections"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "timeline", label: "Timeline", count: rows.length },
            { value: "goals", label: "Goals", count: goals.length },
            { value: "lessons", label: "Lessons", count: lessons.length },
            { value: "review", label: "Duplicates", count: pairs.length },
            { value: "archive", label: "Archive preview", count: data.archive.length },
          ]}
        />
      </MonitorPanel>
      {(tab === "timeline" || tab === "goals") && (
        <div className="me-columns">
          <MonitorPanel title={tab === "goals" ? "Goal progress" : "Event history"}>
            <div className="me-stack">
              <TextInput
                label="Search journal"
                placeholder="Find an event, date or thread…"
                value={filter}
                onChange={setFilter}
              />
              {!visible.length ? (
                <MonitorNote>No matching events in this view.</MonitorNote>
              ) : (
                <PanelScrollArea
                  className="h-[460px]"
                  orientation="vertical"
                  viewportProps={{ "aria-label": "Memory events", tabIndex: 0 }}
                >
                  <div className="me-feed">
                    {visible.map((x) => (
                      <article key={x.id} className="me-event">
                        <div className="me-line">
                          <b>
                            {x.type} · {x.entity}
                          </b>
                          <small>{displayDateTime(new Date(x.ts))}</small>
                        </div>
                        <p dir="auto">{displayDatesInText(x.content ?? "Superseded revision")}</p>
                        <small>
                          #{x.observationId} · v{x.revision} · {x.tier} · {percent(x.importance)}{" "}
                          importance {x.parent && ` · ${x.relation} ${x.parent.slice(0, 8)}`}
                        </small>
                        {x.status && (
                          <MemorySelect
                            label="Goal state"
                            value={x.status}
                            options={options([
                              "pending",
                              "in_progress",
                              "blocked",
                              "done",
                              "cancelled",
                            ])}
                            onChange={(status) => {
                              if (!busy)
                                void send("goals", {
                                  entityName: x.entity,
                                  id: x.id,
                                  status,
                                  expectedRevision: x.goalRevision,
                                });
                            }}
                          />
                        )}
                        <div className="me-actions">
                          {x.content && entity && (
                            <MonitorButton variant="ghost" onClick={() => setParent(x.id)}>
                              Link next entry
                            </MonitorButton>
                          )}
                          {x.parent && (
                            <MonitorButton
                              variant="ghost"
                              onClick={() => {
                                setFilter(x.parent!);
                                setTab("timeline");
                              }}
                            >
                              Thread
                            </MonitorButton>
                          )}
                          {x.content && clip && (
                            <MonitorButton
                              disabled={busy}
                              onClick={() => {
                                target.current = x;
                                file.current?.click();
                              }}
                            >
                              Attach image
                            </MonitorButton>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                </PanelScrollArea>
              )}
            </div>
          </MonitorPanel>
          {entity && (
            <div className="me-stack">
              <MonitorPanel
                title="New event"
                description={
                  parent ? `Derived from ${parent.slice(0, 8)}` : `Add a sourced entry to ${entity}`
                }
              >
                <form
                  className="me-stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send("journal", {
                      requestId: crypto.randomUUID(),
                      entityName: entity,
                      items: [
                        { type, content, source: "dashboard", ...(parent ? { parent } : {}) },
                      ],
                    });
                  }}
                >
                  <MemorySelect
                    label="Event type"
                    value={type}
                    options={options([
                      "goal",
                      "decision",
                      "lesson",
                      "failure",
                      "activity",
                      "milestone",
                      "fact",
                      "constraint",
                    ])}
                    onChange={setType}
                  />
                  <Field label="Entry">
                    <TextInput
                      label="Entry"
                      maxLength={4000}
                      value={content}
                      onChange={setContent}
                      placeholder="What changed or needs attention?"
                    />
                  </Field>
                  <div className="me-actions">
                    <MonitorButton
                      variant="primary"
                      icon={<Plus />}
                      type="submit"
                      disabled={busy || !content.trim()}
                    >
                      Record event
                    </MonitorButton>
                    {parent && (
                      <MonitorButton type="button" onClick={() => setParent("")}>
                        Unlink
                      </MonitorButton>
                    )}
                  </div>
                </form>
              </MonitorPanel>
              {clip && (
                <MonitorPanel
                  title="Image search"
                  description="Attach an image to an event to store its vector. Original files stay in the browser."
                >
                  <form
                    className="me-stack"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setBusy(true);
                      try {
                        setHits(
                          await saveMemory<Hit[]>("/api/memory/images", {
                            query,
                            entityName: entity,
                          }),
                        );
                      } catch (e) {
                        toast.error(message(e));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <TextInput
                      label="Find images"
                      value={query}
                      onChange={setQuery}
                      placeholder="Rack with switch…"
                    />
                    <MonitorButton icon={<Search />} type="submit" disabled={!query.trim() || busy}>
                      Find images
                    </MonitorButton>
                    {hits.map((x) => (
                      <div key={x.id}>
                        #{x.id} · {percent(x.similarity)} · {displayDatesInText(x.content)}
                      </div>
                    ))}
                  </form>
                </MonitorPanel>
              )}
            </div>
          )}
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={async (e) => {
              const selected = e.target.files?.[0],
                x = target.current;
              e.target.value = "";
              if (!selected || !x) return;
              try {
                await send("images", {
                  rgb: await pixels(selected),
                  id: x.observationId,
                  revision: x.revision,
                });
              } catch (e) {
                toast.error(message(e));
              }
            }}
          />
        </div>
      )}
      {tab === "lessons" && (
        <MonitorPanel
          title="Lesson adherence"
          description="Followed ÷ (followed + missed). Unrelated and unassessed appearances are excluded."
        >
          <div className="me-grid">
            {!lessons.length && "No active lessons."}
            {lessons.map((x) => (
              <article key={x.id} className="me-card">
                <div className="me-line">
                  <b>{x.entity}</b>
                  <strong>
                    {x.followed + x.missed
                      ? percent(x.followed / (x.followed + x.missed))
                      : "Unrated"}
                  </strong>
                </div>
                <p dir="auto">{displayDatesInText(x.content)}</p>
                <small>
                  {x.shown} shown · {x.followed} followed · {x.missed} missed · {x.unrelated}{" "}
                  unrelated · {x.shown - x.followed - x.missed - x.unrelated} unknown
                </small>
              </article>
            ))}
          </div>
        </MonitorPanel>
      )}
      {tab === "review" && (
        <MonitorPanel
          title="Compare possible duplicates"
          description="Keeping a record archives the other revision. Dismiss keeps both active."
        >
          <div className="me-stack">
            {undo && (
              <MonitorButton
                disabled={busy}
                onClick={() =>
                  void send("facts/revise", {
                    id: undo.id,
                    expectedRevision: undo.revision,
                    status: "active",
                  })
                }
              >
                Restore #{undo.id}
              </MonitorButton>
            )}
            {!pairs.length && "No pairs awaiting review."}
            {pairs.map(({ a, b, left, right, leftRevision, rightRevision, entity, similarity }) => (
              <article className="me-card" key={`${a}-${b}`}>
                <div className="me-line">
                  <strong>{entity}</strong>
                  {percent(similarity)} similarity
                </div>
                <div className="me-columns">
                  <p dir="auto">
                    #{a} · {left}
                  </p>
                  <p dir="auto">
                    #{b} · {right}
                  </p>
                </div>
                <div className="me-actions">
                  {["keepLeft", "keepRight", "dismiss"].map((action, i) => (
                    <MonitorButton
                      key={action}
                      disabled={busy}
                      onClick={() =>
                        void send("duplicates", { a, b, leftRevision, rightRevision, action })
                      }
                    >
                      {[`Keep #${a}`, `Keep #${b}`, "Dismiss"][i]}
                    </MonitorButton>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </MonitorPanel>
      )}
      {tab === "archive" && (
        <MonitorPanel
          title="Archive preview · All entities"
          description="Up to 100 stale activity or failure records. Restore archived records from the library."
        >
          <div className="me-stack">
            {!data.archive.length && "No eligible records."}
            {data.archive.map((x) => (
              <p key={x.id}>
                #{x.id} · {x.entity} · {displayDatesInText(x.content)}
              </p>
            ))}
            {!!data.archive.length && (
              <MonitorButton
                disabled={busy}
                onClick={() =>
                  void send("archive", {
                    preview: data.archive.map(({ id, revision }) => ({ id, revision })),
                  })
                }
              >
                Archive these {data.archive.length} records
              </MonitorButton>
            )}
          </div>
        </MonitorPanel>
      )}
    </section>
  );
}
