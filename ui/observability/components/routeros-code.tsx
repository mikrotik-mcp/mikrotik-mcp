import { memo, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { loadHighlighter, staticSpans } from "../pages/terminal/terminal-highlight";
import type { CodeLanguage, Span } from "../pages/terminal/terminal-highlight";
import "./routeros-code.css";

export function useRouterGrammar() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let mounted = true;
    void loadHighlighter()
      .then(() => {
        if (mounted) setReady(true);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);
  return ready;
}

export function Spans({ lines }: { lines: Span[][] }): ReactNode {
  return lines.map((line, row) => (
    // eslint-disable-next-line react/no-array-index-key -- lines have no identity
    <span key={row}>
      {row > 0 && "\n"}
      {line.map((span, i) => (
        <span
          // eslint-disable-next-line react/no-array-index-key
          key={i}
          className={span.bad ? "term-bad" : undefined}
          style={span.color ? { color: span.color } : undefined}
        >
          {span.text}
        </span>
      ))}
    </span>
  ));
}

/** Static examples use the offline grammar only, never the device inspector. */
export const RouterOSCode = memo(({ text, lang }: { text: string; lang?: CodeLanguage }) => {
  const ready = useRouterGrammar();
  return ready ? <Spans lines={staticSpans(text, lang)} /> : text;
});
