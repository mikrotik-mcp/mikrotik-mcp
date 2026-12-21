/// <reference types="bun" />
import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionNote } from "../ui/observability/pages/sessions/session-conversation";
import { Conversation } from "../ui/observability/pages/sessions/session-conversation";

function render(entries: SessionNote[], request = "", summary = "") {
  return renderToStaticMarkup(
    createElement(Conversation, { entries, request, summary, created: 1, active: false }),
  );
}

test("renders Markdown throughout a session and preserves exact choice matching", () => {
  const choice = "**تهران**";
  const html = render([
    { kind: "start", text: "بررسی **روتر**", ts: 1 },
    { kind: "progress", text: "Reading `clock`", ts: 2 },
    { kind: "question", text: "کدام *سایت*؟", questionId: "q", options: [choice, "Other"], ts: 3 },
    { kind: "answer", text: choice, questionId: "q", ts: 4 },
    { kind: "resume", text: "~~skip~~", ts: 5 },
    {
      kind: "finished",
      text: "## Report\n\n| Device |\n| --- |\n| Main |\n\n```routeros\n/system clock print\n```",
      ts: 6,
    },
  ]);
  expect(html).toContain("<strong>روتر</strong>");
  expect(html).toContain("<code>clock</code>");
  expect(html).toContain("<em>سایت</em>");
  expect(html).toContain('data-picked="true"');
  expect(html.match(/<strong>تهران<\/strong>/g)).toHaveLength(2);
  expect(html).toContain("<del>skip</del>");
  expect(html).toContain("<h2>Report</h2>");
  expect(html).toMatch(/<table[^>]*dir="auto"/);
  expect(html).toMatch(
    /<pre dir="ltr"><code class="[^"]*\blanguage-routeros\b[^"]*">\/system clock print/,
  );
});

test("stored requests and summaries render without loading images, raw HTML or unsafe links", () => {
  const html = render(
    [],
    "**original**\n\n![tracker](https://example.org/pixel)",
    "**final**\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))",
  );
  expect(html).toContain("<strong>original</strong>");
  expect(html).toContain("<strong>final</strong>");
  expect(html).not.toMatch(/<img|<script|javascript:|example\.org/);
});
