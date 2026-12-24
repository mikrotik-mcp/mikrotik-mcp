import { PanelScrollArea } from "../../app/dashboard-scroll";
import { useEffect, useId, useRef } from "react";
import { Code2 } from "lucide-react";
import { Compartment, EditorState, Prec, StateEffect } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  ViewPlugin,
} from "@codemirror/view";
import type { ViewUpdate } from "@codemirror/view";
import { autocompletion, completionKeymap, acceptCompletion } from "@codemirror/autocomplete";
import type { CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { loadHighlighter, staticSpans } from "../terminal/terminal-highlight";

const commands =
  ":local :global :set :if :foreach :for :while :do :return :put :log :len :pick :find :typeof :tostr :tonum :serialize :deserialize :error :delay /interface /system /ip /ipv6 /routing /tool /user /queue /log /file /ppp /interface/wireguard /ip/firewall/address-list /system/script print add set get find remove enable disable where as-value count-only".split(
    " ",
  );
function completions(context: CompletionContext) {
  const token = context.matchBefore(/[:/$\w-]*/);
  if (!token || (!context.explicit && !token.text)) return null;
  const variables = Array.from(
    context.state.doc.toString().matchAll(/:(?:local|global)\s+([\w-]+)/g),
    (m) => `$${m[1]}`,
  );
  return {
    from: token.from,
    options: Array.from(new Set([...commands, ...variables])).map((label) => ({
      label,
      type: label.startsWith("$") ? "variable" : "keyword",
    })),
    validFor: /^[:/$\w-]*$/,
  };
}
function syntax(view: EditorView) {
  const ranges = [];
  const doc = view.state.doc;
  for (const [index, line] of staticSpans(doc.toString()).entries()) {
    let offset = doc.line(index + 1).from;
    for (const token of line) {
      const end = offset + token.text.length;
      if (token.color && end > offset)
        ranges.push(
          Decoration.mark({ attributes: { style: `color:${token.color}` } }).range(offset, end),
        );
      offset = end;
    }
  }
  return Decoration.set(ranges);
}
const colors = ViewPlugin.fromClass(
  class {
    decorations;
    constructor(view: EditorView) {
      this.decorations = syntax(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged) this.decorations = syntax(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

export function SourceEditor({
  source,
  onChange,
  disabled,
  label = "RouterOS source",
  output = false,
  maxLength,
}: {
  label?: string;
  output?: boolean;
  maxLength?: number;
  source: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  const host = useRef<HTMLDivElement>(null),
    editor = useRef<EditorView | null>(null);
  const initial = useRef(source),
    change = useRef(onChange),
    permissions = useRef(new Compartment());
  useEffect(() => {
    change.current = onChange;
  }, [onChange]);
  useEffect(() => {
    if (!host.current) return;
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial.current,
        extensions: [
          lineNumbers(),
          ...(maxLength
            ? [
                EditorState.transactionFilter.of((tr) =>
                  tr.docChanged && tr.newDoc.length > maxLength ? [] : tr,
                ),
              ]
            : []),
          highlightActiveLineGutter(),
          history(),
          permissions.current.of([]),
          EditorView.contentAttributes.of({
            id,
            "aria-label": label,
            dir: "ltr",
            spellcheck: "false",
          }),
          EditorView.theme({}, { dark: true }),
          output
            ? EditorView.lineWrapping
            : [
                autocompletion({ override: [completions], defaultKeymap: false }),
                Prec.high(keymap.of([...completionKeymap, { key: "Tab", run: acceptCompletion }])),
              ],
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) change.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    editor.current = view;
    void loadHighlighter()
      .then(() => {
        if (editor.current === view)
          view.dispatch({ effects: StateEffect.appendConfig.of(colors) });
      })
      .catch(() => {});
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, [id, label, maxLength, output]);
  useEffect(() => {
    editor.current?.dispatch({
      effects: permissions.current.reconfigure([
        EditorState.readOnly.of(disabled),
        EditorView.editable.of(!disabled),
      ]),
    });
  }, [disabled]);
  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== source)
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: source } });
  }, [source]);
  return (
    <PanelScrollArea className="rsc-editor-scroll">
      <div className="rsc-editor routeros-syntax">
        <label htmlFor={id}>
          <Code2 size={15} /> {label} <small>{source.split("\n").length} lines</small>
        </label>
        <div ref={host} />
      </div>
    </PanelScrollArea>
  );
}
