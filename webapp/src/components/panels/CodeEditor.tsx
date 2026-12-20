import React, { useEffect, useRef } from "react";
import type { JSX } from "react";
import { EditorState, Compartment, Prec } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";

function languageFor(fileName: string): Extension {
  const base = (fileName.split("/").pop() || fileName).toLowerCase();
  const ext = base.includes(".") ? base.split(".").pop() || "" : "";
  switch (ext) {
    case "ts":
    case "mts":
    case "cts":
      return javascript({ typescript: true });
    case "tsx":
      return javascript({ typescript: true, jsx: true });
    case "js":
    case "mjs":
    case "cjs":
      return javascript();
    case "jsx":
      return javascript({ jsx: true });
    case "json":
    case "jsonc":
    case "json5":
      return json();
    case "md":
    case "mdx":
    case "markdown":
      return markdown();
    case "py":
    case "pyw":
      return python();
    case "html":
    case "htm":
      return html();
    case "css":
    case "scss":
    case "less":
      return css();
    case "go":
      return go();
    case "rs":
      return rust();
    case "sql":
      return sql();
    case "xml":
    case "svg":
    case "plist":
    case "xhtml":
      return xml();
    case "yml":
    case "yaml":
      return yaml();
    default:
      return [];
  }
}

function editorTheme(mode: "dark" | "light"): Extension {
  const base = EditorView.theme(
    {
      "&": {
        height: "100%",
        backgroundColor: "transparent",
        color: "var(--text)",
        fontSize: "12.5px",
      },
      "&.cm-focused": {
        outline: "none",
      },
      ".cm-scroller": {
        fontFamily: "var(--font-mono)",
        fontVariantLigatures: "none",
        fontFeatureSettings: '"calt" 0',
        lineHeight: "1.62",
        overflow: "auto",
      },
      ".cm-content": {
        caretColor: "var(--accent)",
        padding: "10px 0",
      },
      ".cm-line": {
        padding: "0 12px 0 6px",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: "var(--accent)",
        borderLeftWidth: "2px",
      },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionLayer .cm-selectionBackground, .cm-content ::selection": {
        backgroundColor: "var(--selection)",
      },
      ".cm-activeLine": {
        backgroundColor: "var(--surface-hover)",
      },
      ".cm-gutters": {
        backgroundColor: "transparent",
        color: "var(--faint)",
        border: "none",
        borderRight: "1px solid var(--border-faint)",
        fontFamily: "var(--font-mono)",
        fontSize: "11px",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "transparent",
        color: "var(--text-2)",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        padding: "0 8px 0 10px",
        minWidth: "34px",
      },
      ".cm-foldGutter .cm-gutterElement": {
        color: "var(--faint)",
        padding: "0 4px",
        cursor: "pointer",
      },
      ".cm-selectionMatch": {
        backgroundColor: "var(--accent-soft)",
      },
      ".cm-searchMatch": {
        backgroundColor: "var(--amber-soft)",
        outline: "1px solid var(--amber-line)",
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: "var(--accent-soft)",
        outline: "1px solid var(--accent-line)",
      },
      ".cm-panels": {
        backgroundColor: "var(--panel-solid)",
        color: "var(--text)",
        borderColor: "var(--border)",
      },
      ".cm-panels.cm-panels-top": {
        borderBottom: "1px solid var(--border)",
      },
      ".cm-panels.cm-panels-bottom": {
        borderTop: "1px solid var(--border)",
      },
      ".cm-textfield": {
        backgroundColor: "var(--surface)",
        border: "1px solid var(--border)",
        color: "var(--text)",
        borderRadius: "6px",
      },
      ".cm-button": {
        backgroundImage: "none",
        backgroundColor: "var(--surface-2)",
        border: "1px solid var(--border)",
        color: "var(--text)",
        borderRadius: "6px",
      },
      ".cm-tooltip": {
        backgroundColor: "var(--panel-solid)",
        border: "1px solid var(--border-strong)",
        borderRadius: "8px",
        color: "var(--text)",
        boxShadow: "var(--shadow-md)",
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: "var(--accent-soft)",
        color: "var(--text)",
      },
      ".cm-matchingBracket": {
        backgroundColor: "var(--accent-soft)",
        color: "var(--accent-ink)",
        outline: "1px solid var(--accent-line)",
      },
      ".cm-nonmatchingBracket": {
        backgroundColor: "var(--red-soft)",
        color: "var(--red)",
      },
      ".cm-foldPlaceholder": {
        backgroundColor: "var(--surface-2)",
        border: "1px solid var(--border)",
        color: "var(--muted)",
        borderRadius: "4px",
      },
      ".cm-placeholder": {
        color: "var(--faint)",
      },
    },
    { dark: mode === "dark" },
  );
  const highlight: Extension = syntaxHighlighting(
    HighlightStyle.define([
      { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: "var(--syntax-keyword)" },
      { tag: [t.string, t.special(t.string), t.regexp, t.escape, t.character], color: "var(--syntax-string)" },
      { tag: [t.number, t.bool, t.null, t.atom, t.integer, t.float], color: "var(--syntax-number)" },
      { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--syntax-comment)", fontStyle: "italic" },
      { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: "var(--syntax-function)" },
      { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName), t.definition(t.typeName)], color: "var(--syntax-type)" },
      { tag: [t.propertyName, t.attributeName], color: "var(--syntax-property)" },
      { tag: [t.tagName, t.meta, t.annotation, t.macroName], color: "var(--syntax-meta)" },
      { tag: [t.operator, t.punctuation, t.bracket], color: "var(--syntax-operator)" },
      { tag: [t.variableName, t.definition(t.variableName), t.self], color: "var(--syntax-variable)" },
    ]),
    { fallback: true },
  );
  return [highlight, base];
}

export function CodeEditor({
  value,
  fileName,
  readOnly = false,
  theme,
  onChange,
  onSave,
  onSelectionChange,
  onSendSelection,
  onContextMenu,
}: {
  value: string;
  fileName: string;
  readOnly?: boolean;
  theme: "dark" | "light";
  onChange?: (value: string) => void;
  onSave?: () => void;
  onSelectionChange?: (selection: { text: string; fromLine: number; toLine: number } | null) => void;
  onSendSelection?: (selection: { text: string; fromLine: number; toLine: number }) => void;
  onContextMenu?: (pos: { x: number; y: number }, selection: { text: string; fromLine: number; toLine: number }) => void;
}): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onSelectionRef = useRef(onSelectionChange);
  const onSendSelectionRef = useRef(onSendSelection);
  const onContextMenuRef = useRef(onContextMenu);
  const applyingExternalRef = useRef(false);

  const languageCompartment = useRef(new Compartment()).current;
  const themeCompartment = useRef(new Compartment()).current;
  const readOnlyCompartment = useRef(new Compartment()).current;

  valueRef.current = value;
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onSelectionRef.current = onSelectionChange;
  onSendSelectionRef.current = onSendSelection;
  onContextMenuRef.current = onContextMenu;

  const readOnlyExtensions = (ro: boolean): Extension => [
    EditorState.readOnly.of(ro),
    EditorView.editable.of(!ro),
  ];

  // Create the EditorView once; dynamic pieces are reconfigured through compartments.
  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;
    const state = EditorState.create({
      doc: valueRef.current,
      extensions: [
        Prec.highest(
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                onSaveRef.current?.();
                return true;
              },
            },
            {
              key: "Mod-l",
              preventDefault: true,
              run: (view) => {
                if (!onSendSelectionRef.current) return false;
                const sel = view.state.selection.main;
                if (sel.empty) {
                  const line = view.state.doc.lineAt(sel.head);
                  if (!line.text.trim()) return false;
                  onSendSelectionRef.current({ text: line.text, fromLine: line.number, toLine: line.number });
                  return true;
                }
                const text = view.state.sliceDoc(sel.from, sel.to);
                const fromLine = view.state.doc.lineAt(sel.from).number;
                const toLine = view.state.doc.lineAt(sel.to).number;
                onSendSelectionRef.current({ text, fromLine, toLine });
                return true;
              },
            },
          ]),
        ),
        EditorView.domEventHandlers({
          contextmenu: (event, view) => {
            if (!onContextMenuRef.current) return false;
            const sel = view.state.selection.main;
            const payload = sel.empty
              ? (() => {
                  const line = view.state.doc.lineAt(sel.head);
                  return line.text.trim() ? { text: line.text, fromLine: line.number, toLine: line.number } : null;
                })()
              : {
                  text: view.state.sliceDoc(sel.from, sel.to),
                  fromLine: view.state.doc.lineAt(sel.from).number,
                  toLine: view.state.doc.lineAt(sel.to).number,
                };
            if (!payload) return false;
            event.preventDefault();
            onContextMenuRef.current({ x: event.clientX, y: event.clientY }, payload);
            return true;
          },
        }),
        basicSetup,
        EditorView.lineWrapping,
        languageCompartment.of(languageFor(fileName)),
        themeCompartment.of(editorTheme(theme)),
        readOnlyCompartment.of(readOnlyExtensions(readOnly)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !applyingExternalRef.current) {
            onChangeRef.current?.(update.state.doc.toString());
          }
          if (update.selectionSet || update.docChanged) {
            const sel = update.state.selection.main;
            if (sel.empty) {
              onSelectionRef.current?.(null);
            } else {
              const text = update.state.sliceDoc(sel.from, sel.to);
              const fromLine = update.state.doc.lineAt(sel.from).number;
              const toLine = update.state.doc.lineAt(sel.to).number;
              onSelectionRef.current?.({ text, fromLine, toLine });
            }
          }
        }),
      ],
    });
    const view = new EditorView({ state, parent });
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      view.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reconfigure language when the active file changes.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: languageCompartment.reconfigure(languageFor(fileName)) });
  }, [fileName, languageCompartment]);

  // Reconfigure the theme (colors + syntax highlighting) when the app theme changes.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: themeCompartment.reconfigure(editorTheme(theme)) });
  }, [theme, themeCompartment]);

  // Toggle read-only mode.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: readOnlyCompartment.reconfigure(readOnlyExtensions(readOnly)) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, readOnlyCompartment]);

  // Pull in external edits (reload, discard, tab switch, save refresh).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (value === current) return;
    applyingExternalRef.current = true;
    try {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    } finally {
      applyingExternalRef.current = false;
    }
  }, [value]);

  return <div ref={containerRef} className="editor-root" />;
}

export default CodeEditor;
