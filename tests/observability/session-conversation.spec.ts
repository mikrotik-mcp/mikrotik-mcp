import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import {
  Conversation,
  SessionTitle,
} from "../../ui/observability/pages/sessions/session-conversation";
import type { SessionNote } from "../../ui/observability/pages/sessions/session-conversation";

function transcript(entries: SessionNote[], request = "", summary = "", active = false) {
  return renderToStaticMarkup(
    createElement(Conversation, { entries, request, summary, created: 1, active }),
  );
}

test("automatic sessions keep a visible conversation panel even before receiving messages", () => {
  const idle = transcript([{ kind: "idle", text: "", ts: 2 }]);
  expect(idle).toContain('aria-label="Conversation"');
  expect(idle).toContain("No chat messages were recorded");
  expect(idle).not.toContain("Show original Markdown");
  expect(transcript([], "", "", true)).toContain("Waiting for messages");
});

test("stored prompts and Markdown summaries remain visible without transcript rows", () => {
  const html = transcript([], "  بررسی **روتر**  ", "**نتیجه**");
  expect(html).toContain("بررسی <strong>روتر</strong>");
  expect(html).toContain("Show original Markdown");
  expect(html).toContain("<strong>نتیجه</strong>");
  expect(html).toContain("Saved summary");
  expect(html).not.toContain("1970-01-01T00:00:00.000Z");
  expect(transcript([], "", "**result**")).toContain("<strong>result</strong>");
});

test("a reply received after idle closure renders once as the final response", () => {
  const html = transcript(
    [
      { kind: "idle", text: "", ts: 2 },
      { kind: "reply", text: "**پایان**", ts: 3 },
    ],
    "Prompt",
    "**پایان**",
  );
  expect(html).toContain("Final response");
  expect(html.match(/<strong>پایان<\/strong>/g)).toHaveLength(1);
  expect(html).not.toContain("Saved summary");
});

test("the conversation shows original messages once, including progress and questions", () => {
  const html = transcript(
    [
      { kind: "start", text: "Prompt", ts: 1 },
      { kind: "progress", text: "**Checking**", ts: 2 },
      { kind: "question", text: "Which router?", questionId: "a", ts: 3 },
      { kind: "answer", text: "Office", questionId: "a", ts: 4 },
      { kind: "finished", text: "Complete", ts: 5 },
    ],
    "Prompt",
    "Complete",
  );
  expect(html.match(/Prompt/g)).toHaveLength(1);
  expect(html.match(/Complete/g)).toHaveLength(1);
  expect(html).toContain("<strong>Checking</strong>");
  expect(html).toContain("Which router?");
  expect(html).toContain("Office");
  expect(html).not.toContain("Saved summary");
  expect(transcript([{ kind: "paused", text: "Pending", ts: 3 }], "", "Pending")).not.toContain(
    "Saved summary",
  );
});

test("an active automatic session offers public message recording instructions without inventing a prompt", () => {
  const html = renderToStaticMarkup(
    createElement(Conversation, {
      entries: [],
      request: "",
      summary: "",
      created: 1,
      active: true,
      sessionId: "automatic",
    }),
  );
  expect(html).toContain("Copy recording prompt");
  expect(html).toContain("task_session");
  expect(html).not.toContain('data-role="user"');
  expect(transcript([])).not.toContain("Copy recording prompt");
});

test("conversation keeps early and repeated messages across multiple tool pages", () => {
  const entries = Array.from({ length: 110 }, (_, ts) => ({
    ts,
    kind: "progress",
    text: "Checking",
  }));
  const html = transcript(
    [
      ...entries,
      { ts: 111, kind: "resume", text: "پیگیری" },
      { ts: 112, kind: "finished", text: "**Done**" },
    ],
    "Original",
    "**Done**",
  );
  expect(html.match(/Checking/g)).toHaveLength(110);
  expect(html).toContain("پیگیری");
  expect(html.match(/<strong>Done<\/strong>/g)).toHaveLength(1);
});

test("history titles render inline Markdown without nesting interactive elements in the card", () => {
  const title = renderToStaticMarkup(
    createElement(SessionTitle, {
      text: "برای تست **Conversation**، ساعت روتر `home-ax3` را بخوان.",
    }),
  );
  expect(title).toContain("<strong>Conversation</strong>");
  expect(title).toContain("<code>home-ax3</code>");
  expect(title).not.toMatch(/\*\*|`|<p>/);
  const links = renderToStaticMarkup(
    createElement(SessionTitle, {
      text: "## [*Open*](https://example.org) ![Router](https://example.org/pixel) ~~old~~",
    }),
  );
  expect(links).toContain("<em>Open</em>");
  expect(links).toContain("Router");
  expect(links).toContain("<del>old</del>");
  expect(links).not.toMatch(/<a |<img|<h2|example\.org/);
});
