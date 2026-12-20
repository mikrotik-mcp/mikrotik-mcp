import { memo } from "react";
import Markdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUpRight } from "lucide-react";
import { RouterOSCode } from "./routeros-code";
import { Table } from "./ui/table";
import "./markdown.css";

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
  code: ({ className, children }) =>
    typeof children === "string" &&
    /^language-(ros|routeros|rsc|mikrotik|ini)$/i.test(className ?? "") ? (
      <code className={`routeros-syntax ${className}`}>
        <RouterOSCode
          text={children}
          lang={className?.toLowerCase() === "language-ini" ? "ini" : "routeros"}
        />
      </code>
    ) : (
      <code className={className}>{children}</code>
    ),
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

/** Cards can already be buttons. Keep link labels and image alt text without nested controls. */
export const InlineMarkdown = memo(({ text }: { text: string }) => (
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

/** Render dashboard text without executing HTML or fetching embedded resources. */
export const BlockMarkdown = memo(
  ({ text, source = false }: { text: string; source?: boolean }) => {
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
  },
);
