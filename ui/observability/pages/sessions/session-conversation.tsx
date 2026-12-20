import { memo, useState } from "react";
import Markdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Activity,
  ArrowDown,
  MessageCircleQuestion,
  Reply,
  Clock3,
  ArrowUpRight,
  Check,
  Code2,
  Copy,
  FileText,
  MessagesSquare,
  Pause,
  UserRound,
  Sparkles,
} from "lucide-react";
import { Table } from "../../components/ui/table";
import { toast } from "../../lib/toast-action";
import "./session-conversation.css";

export type SessionNote = {
  kind: string;
  ts: number;
  text: string;
  questionId?: string;
  options?: string[];
};
type Exchange = { number: number; question: SessionNote; answer?: SessionNote };

function isUser(note: SessionNote) {
  return ["start", "resume", "answer"].includes(note.kind);
}

/** Move within the dashboard scroll viewport without changing the hash route. */
function jumpTo(note: SessionNote) {
  const target = document.getElementById(`sc-${note.kind}-${note.questionId}`);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "center" });
}

const renderers: Components = {
  a: ({ href, children }) =>
    href && /^https?:\/\//i.test(href) ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <ArrowUpRight size={12} />
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt }) => <span>{alt}</span>,
  pre: ({ children }) => <pre dir="ltr">{children}</pre>,
  // Let the first strong header character set the column order across the scroll viewport.
  table: ({ children }) => (
    <Table dir="auto" scrollAreaProps={{ className: "sc-table" }}>
      {children}
    </Table>
  ),
  p: ({ children }) => <p dir="auto">{children}</p>,
  li: ({ children }) => <li dir="auto">{children}</li>,
  td: ({ children }) => <td dir="auto">{children}</td>,
};
const plugins = [remarkGfm];

const titleElements = ["strong", "em", "del", "code", "img"];
const titleRenderers: Components = { img: renderers.img };

/** Session cards are already buttons. Keep link labels and image alt text without nested controls. */
export const SessionTitle = memo(({ text }: { text: string }) => (
  <span className="sc-title-text">
    <Markdown
      skipHtml
      remarkPlugins={plugins}
      allowedElements={titleElements}
      unwrapDisallowed
      components={titleRenderers}
    >
      {text}
    </Markdown>
  </span>
));

/** Render public session text without executing HTML or fetching embedded resources. */
const SessionMarkdown = memo(({ text, source = false }: { text: string; source?: boolean }) => {
  if (source)
    return (
      <div className="sc-plain" dir="auto">
        {text}
      </div>
    );
  return (
    <div dir="auto" className="sc-markdown">
      <Markdown skipHtml remarkPlugins={plugins} components={renderers}>
        {text}
      </Markdown>
    </div>
  );
});

/** Avoid parsing a second copy of the message until the timeline row is expanded. */
export function TimelineMessage({ note }: { note: SessionNote }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="sc-note" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>View message</summary>
      {open && <SessionMarkdown text={note.text} />}
    </details>
  );
}

const roles = {
  start: ["You", UserRound],
  resume: ["You · Follow-up", UserRound],
  progress: ["Progress", Activity],
  question: ["Question", MessageCircleQuestion],
  answer: ["Your answer", Reply],
  paused: ["Handoff", Pause],
  finished: ["Final response", Sparkles],
  reply: ["Final response", Sparkles],
  summary: ["Saved summary", FileText],
} as const;

function Question({
  exchange,
  active,
  source,
}: {
  exchange: Exchange;
  active: boolean;
  source: boolean;
}) {
  const { question, answer } = exchange;
  const choices = question.options ?? [];
  const selected = choices.filter((choice) => choice === answer?.text);
  const seconds = answer && Math.max(0, Math.round((answer.ts - question.ts) / 1000));
  return (
    <div className="sc-question" data-answered={!!answer}>
      <SessionMarkdown text={question.text} source={source} />
      {choices.length > 0 && (
        <ol aria-label="Choices" dir="auto">
          {choices.map((choice, index) => {
            const picked =
              selected.length === 1 &&
              choice === selected[0] &&
              !/«redacted»|\[redacted\]/.test(choice);
            return (
              <li key={index} data-picked={picked} dir="auto">
                <span dir="ltr">
                  {picked ? (
                    <Check size={14} aria-label="Selected" />
                  ) : (
                    String.fromCharCode(65 + index)
                  )}
                </span>
                <SessionMarkdown text={choice} source={source} />
              </li>
            );
          })}
        </ol>
      )}
      <footer>
        {answer && seconds !== undefined ? (
          <button type="button" onClick={() => jumpTo(answer)}>
            <Check size={14} /> Answered in{" "}
            {seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`}{" "}
            <ArrowDown size={13} />
          </button>
        ) : (
          <>
            <Clock3 size={14} />
            {active ? "Waiting for your answer" : "No reply recorded"}
          </>
        )}
      </footer>
    </div>
  );
}

function Message({
  note,
  source,
  exchange,
  active,
}: {
  note: SessionNote;
  source: boolean;
  exchange?: Exchange;
  active: boolean;
}) {
  const [label, Icon] = roles[note.kind as keyof typeof roles] ?? ["Session note", FileText];
  const date = new Date(note.ts);
  const user = isUser(note);
  return (
    <article
      className="sc-message"
      data-role={user ? "user" : note.kind === "reply" ? "finished" : note.kind}
      id={exchange && `sc-${note.kind}-${note.questionId}`}
      tabIndex={exchange ? -1 : undefined}
    >
      <header>
        <span className="sc-icon">
          <Icon size={16} />
        </span>
        <strong>{label}</strong>
        {exchange && <span className="sc-qnum">Q{String(exchange.number).padStart(2, "0")}</span>}
        {note.kind !== "summary" && (
          <time dateTime={date.toISOString()} title={date.toLocaleString()}>
            {date.toLocaleTimeString("en-GB")}
          </time>
        )}
        <button
          type="button"
          aria-label={`Copy ${label}`}
          title="Copy original text"
          onClick={() =>
            void navigator.clipboard.writeText(note.text).then(
              () => toast.success("Text copied"),
              () => toast.error("Clipboard unavailable"),
            )
          }
        >
          <Copy size={14} />
        </button>
      </header>
      {exchange && note.kind === "answer" && (
        <button type="button" className="sc-back" onClick={() => jumpTo(exchange.question)}>
          <Reply size={13} />
          Back to question Q{String(exchange.number).padStart(2, "0")}
        </button>
      )}
      {exchange && note.kind === "question" ? (
        <Question exchange={exchange} active={active} source={source} />
      ) : (
        <SessionMarkdown text={note.text} source={source} />
      )}
    </article>
  );
}

export function Conversation({
  sessionId,
  entries,
  request,
  summary,
  created,
  active,
}: {
  sessionId?: string;
  entries: SessionNote[];
  request: string;
  summary: string;
  created: number;
  active: boolean;
}) {
  const [source, toggle] = useState(false);
  const notes = entries.filter((n) => n.text);
  // Older sessions can retain the original request or summary without matching journal entries.
  if (request && !notes.some((n) => n.kind === "start"))
    notes.unshift({ kind: "start", text: request, ts: created });
  if (
    summary &&
    !notes.some((n) => ["finished", "reply", "paused"].includes(n.kind) && n.text === summary)
  )
    notes.push({ kind: "summary", text: summary, ts: 0 });
  const exchanges = new Map<string, Exchange>();
  for (const note of notes) {
    if (!note.questionId) continue;
    if (note.kind === "question")
      exchanges.set(note.questionId, { number: exchanges.size + 1, question: note });
    const exchange = exchanges.get(note.questionId);
    if (note.kind === "answer" && exchange) exchange.answer = note;
  }
  const pending = [...exchanges.values()].filter((item) => !item.answer);
  const first = pending[0];
  const missingRequest = !notes.some((n) => n.kind === "start");
  return (
    <section className="sc-thread" aria-label="Conversation" data-empty={!notes.length}>
      <header className="sc-title">
        <MessagesSquare size={18} />
        <h2>Conversation</h2>
        <span>{notes.length}</span>
        {notes.length > 0 ? (
          <button
            type="button"
            aria-pressed={source}
            onClick={() => toggle(!source)}
            title="Show original Markdown"
          >
            {source ? <Check size={14} /> : <Code2 size={15} />}Source
          </button>
        ) : (
          <p role="status">
            {active
              ? "Waiting for messages from the MCP client."
              : "No chat messages were recorded. Check Codex capture or use task_session for new messages."}
          </p>
        )}
      </header>
      {active && sessionId && missingRequest && (
        <div className="sc-capture">
          <span>
            Waiting for Codex capture or a public message from <code>task_session</code>.
          </span>
          <button
            type="button"
            onClick={() =>
              void navigator.clipboard
                .writeText(
                  `For the next messages in this task, use task_session with id "${sessionId}". If task_session is missing from the list, use invoke_tool with name="task_session" and the same arguments. Call resume with each exact new user request, progress with each public Markdown update, question with each question and options, answer with the questionId and exact reply, then finish with the full final Markdown response as summary. Never include secrets or private reasoning.`,
                )
                .then(
                  () => toast.success("Paste into the current MCP chat"),
                  () => toast.error("Clipboard unavailable"),
                )
            }
          >
            <Copy size={13} />
            Copy recording prompt
          </button>
        </div>
      )}
      {exchanges.size > 0 && (
        <div className="sc-questions" role="status">
          <MessageCircleQuestion size={16} />
          <span>
            {exchanges.size - pending.length} of {exchanges.size} answered
          </span>
          {first && (
            <button type="button" onClick={() => jumpTo(first.question)}>
              {active ? "Awaiting reply" : "Unanswered"} <ArrowDown size={13} />
            </button>
          )}
        </div>
      )}
      {notes.length > 0 && (
        <div className="sc-stream">
          {missingRequest && (
            <p className="sc-empty">The client did not share the original request.</p>
          )}
          {notes.map((note, index) => (
            <Message
              key={`${note.ts}-${index}`}
              note={note}
              source={source}
              active={active}
              exchange={note.questionId ? exchanges.get(note.questionId) : undefined}
            />
          ))}
        </div>
      )}
    </section>
  );
}
