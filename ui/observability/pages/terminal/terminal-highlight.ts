/**
 * RouterOS syntax highlighting for the dashboard terminal.
 *
 * Two sources, both kept:
 *  - Shiki with a vendored RouterOS TextMate grammar: instant, works offline.
 *  - The router itself (`/console/inspect request=highlight`): one token class
 *    per character, the same classes the RouterOS console colours with, and it
 *    marks what that RouterOS version does not accept.
 */
import type { HighlighterCore, LanguageRegistration } from "shiki/core";
import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import ini from "shiki/langs/ini.mjs";
import grammar from "../../vendor/routeros.tmLanguage.json";

export interface Span {
  text: string;
  /** CSS colour, or undefined for the default ink. */
  color?: string;
  /** The router rejected this part of the input. */
  bad?: boolean;
}

/**
 * Syntax inks, defined in terminal.css (`--term-syn-*`): paths indigo, words
 * bright, `where` and strings amber, as on the Signal terminal boards.
 */
const ink = (name: string): string => `var(--term-syn-${name})`;
const INK = {
  path: ink("path"),
  command: ink("command"),
  argument: ink("argument"),
  value: ink("value"),
  string: ink("string"),
  number: ink("number"),
  variable: ink("variable"),
  keyword: ink("keyword"),
  operator: ink("operator"),
  comment: ink("comment"),
  punctuation: ink("punctuation"),
  bad: ink("bad"),
};

const theme = {
  name: "routeros-console",
  type: "dark" as const,
  colors: { "editor.foreground": INK.value, "editor.background": "transparent" },
  tokenColors: [
    { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: INK.comment } },
    {
      scope: ["entity.name.tag", "meta.prompt", "entity.name.section.group-title.ini"],
      settings: { foreground: INK.path },
    },
    {
      scope: ["support.function", "entity.name.function"],
      settings: { foreground: INK.command },
    },
    { scope: ["keyword.other.where"], settings: { foreground: INK.keyword } },
    {
      scope: ["support.type.property-name", "keyword.other.definition.ini"],
      settings: { foreground: INK.argument },
    },
    { scope: ["string", "punctuation.definition.string"], settings: { foreground: INK.string } },
    { scope: ["constant.numeric", "constant.language"], settings: { foreground: INK.number } },
    {
      scope: ["variable", "punctuation.definition.variable", "constant.other.placeholder"],
      settings: { foreground: INK.variable },
    },
    { scope: ["keyword.control", "storage.type"], settings: { foreground: INK.keyword } },
    { scope: ["keyword.operator"], settings: { foreground: INK.operator } },
    { scope: ["constant.character.escape"], settings: { foreground: INK.operator } },
    { scope: ["punctuation"], settings: { foreground: INK.punctuation } },
  ],
};

// Shiki's INI grammar leaves unquoted values plain. Consume the full value, including key padding.
const config = {
  ...ini[0],
  patterns: [
    { match: '(?<==)[ \\t]*[0-9][0-9.:/]*(?=[\\s,;#"]|$)', name: "constant.numeric.ini" },
    { match: "(?<==)[ \\t]*[^\\s;#\"']+", name: "string.unquoted.ini" },
    ...ini[0].patterns,
  ],
};

// Rosetta combines standalone WireGuard files and RouterOS commands in the Examples view.
const embedded = [{ include: "source.ini" }];
const routeros = {
  ...grammar,
  patterns: [
    {
      begin: "^\\[(?:Interface|Peer)\\][ \\t]*$",
      beginCaptures: { 0: { name: "entity.name.section.group-title.ini" } },
      end: "^(?![ \\t]*(?:[\\w.-]+[ \\t]*=|[#;]))",
      patterns: embedded,
    },
    ...grammar.patterns,
  ],
  repository: {
    ...grammar.repository,
    // The upstream grammar treats each numbered print row as one opaque token.
    "output-lines": {
      patterns: [
        {
          begin: "^[ \\t]*(?:(\\d+)[ \\t]+)?(?:([A-Z][A-Za-z]*\\+?)[ \\t]+)?(?=[.a-zA-Z][\\w.-]*=)",
          beginCaptures: {
            1: { name: "constant.numeric.routeros" },
            2: { name: "keyword.control.routeros" },
          },
          end: "$",
          patterns: [
            { match: "[.a-zA-Z][\\w.-]*(?==)", name: "support.type.property-name.routeros" },
            { match: "=", name: "punctuation.separator.routeros" },
            { include: "#value" },
          ],
        },
        ...grammar.repository["output-lines"].patterns,
      ],
    },
    value: {
      patterns: [
        { begin: '(?<=config-string=)"(?=[ \\t]*$)', end: '"', patterns: embedded },
        ...grammar.repository.value.patterns,
      ],
    },
  },
};

let highlighter: HighlighterCore | undefined;
let loading: Promise<HighlighterCore> | undefined;

/** Load the grammar once. Resolves when {@link staticSpans} can colour text. */
export function loadHighlighter(): Promise<HighlighterCore> {
  loading ??= createHighlighterCore({
    themes: [theme],
    langs: [config, routeros as LanguageRegistration],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  }).then((ready) => (highlighter = ready));
  return loading;
}

export type CodeLanguage = "routeros" | "ini";

/** Grammar-based colouring, one array per line. Plain text until the grammar loads. */
export function staticSpans(code: string, lang: CodeLanguage = "routeros"): Span[][] {
  if (!highlighter) return code.split("\n").map((text) => [{ text }]);
  try {
    return highlighter
      .codeToTokensBase(code, { lang, theme: "routeros-console" })
      .map((line) => line.map((token) => ({ text: token.content, color: token.color })));
  } catch {
    return code.split("\n").map((text) => [{ text }]);
  }
}

/** Colour of each RouterOS console token class. */
const CLASS_INK: Record<string, string | undefined> = {
  dir: INK.path,
  cmd: INK.command,
  arg: INK.argument,
  "arg-scope": INK.argument,
  "arg-dot": INK.argument,
  "syntax-meta": INK.punctuation,
  "syntax-val": INK.value,
  "syntax-noterm": INK.string,
  "syntax-obsolete": INK.comment,
  "syntax-old": INK.comment,
  varname: INK.variable,
  "varname-local": INK.variable,
  "varname-global": INK.variable,
  "varname-param": INK.variable,
  "variable-local": INK.variable,
  "variable-global": INK.variable,
  "variable-parameter": INK.variable,
  variable: INK.variable,
  escaped: INK.operator,
  comment: INK.comment,
  obj: INK.value,
  "obj-disabled": INK.comment,
  none: undefined,
};
const BAD = new Set(["error", "obj-inactive", "ambiguous"]);

/** True when the router marked part of the input as not acceptable. */
export const hasSyntaxError = (tokens: string[]): boolean => tokens.some((t) => BAD.has(t));

/**
 * Colouring from the router's own token classes. `tokens` has one class per
 * UTF-8 byte of `code`; returns `null` when the two do not line up.
 */
export function deviceSpans(code: string, tokens: string[]): Span[][] | null {
  // One class per byte: only trust the mapping for single-byte text.
  // eslint-disable-next-line no-control-regex -- the ASCII range starts at NUL
  if (tokens.length !== code.length || /[^\x00-\x7F]/.test(code)) return null;
  const lines: Span[][] = [[]];
  let run = "";
  let runClass = "";
  const flush = (): void => {
    if (!run) return;
    const bad = BAD.has(runClass);
    lines[lines.length - 1]!.push({ text: run, color: bad ? INK.bad : CLASS_INK[runClass], bad });
    run = "";
  };
  for (let i = 0; i < code.length; i++) {
    const char = code[i]!;
    if (char === "\n") {
      flush();
      lines.push([]);
      continue;
    }
    if (tokens[i] !== runClass) {
      flush();
      runClass = tokens[i] ?? "none";
    }
    run += char;
  }
  flush();
  return lines;
}
