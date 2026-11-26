import Editor, { type OnMount } from '@monaco-editor/react';
import { useEffect, useRef } from 'react';
import { MONACO_THEME } from '../../battle/monaco-setup';
import './monaco-languages-extra';

export interface ViewerRange {
  startLine: number;
  endLine: number;
}

/** Languages the server names that Monaco registers under another id (or only as a close relative). */
const LANGUAGE_ALIAS: Record<string, string> = {
  json: 'javascript',
  sql: 'mysql',
  c: 'cpp',
  toml: 'ini',
};

type Monaco = Parameters<OnMount>[1];
type Editor = Parameters<OnMount>[0];

/**
 * A read-only Monaco showing one file. `highlight` gets a tinted band and a gutter bar and is scrolled to the
 * middle; `onVisible` reports the lines the candidate is looking at (for the next turn's `viewing`).
 */
export default function CodeViewerInner({
  path,
  text,
  language,
  highlight,
  onVisible,
}: {
  path: string;
  text: string;
  language: string;
  highlight: ViewerRange | null;
  onVisible: (r: ViewerRange) => void;
}) {
  const editorRef = useRef<Editor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const decorations = useRef<string[]>([]);
  const onVisibleRef = useRef(onVisible);
  onVisibleRef.current = onVisible;
  const highlightRef = useRef(highlight);
  highlightRef.current = highlight;

  const apply = () => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    const h = highlightRef.current;
    const model = editor.getModel();
    if (!h || !model) {
      decorations.current = editor.deltaDecorations(decorations.current, []);
      return;
    }
    const start = Math.min(Math.max(1, h.startLine), model.getLineCount());
    const end = Math.min(Math.max(start, h.endLine), model.getLineCount());
    decorations.current = editor.deltaDecorations(decorations.current, [
      {
        range: new monaco.Range(start, 1, end, 1),
        options: {
          isWholeLine: true,
          className: 'room-hl-line',
          linesDecorationsClassName: 'room-hl-gutter',
        },
      },
    ]);
    editor.revealLinesInCenter(start, end);
  };

  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const report = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const r = editor.getVisibleRanges()[0];
        if (r) onVisibleRef.current({ startLine: r.startLineNumber, endLine: r.endLineNumber });
      }, 300);
    };
    editor.onDidScrollChange(report);
    report();
    apply();
  };

  // The model swaps when `path` changes; re-apply the highlight once it has.
  useEffect(() => {
    apply();
  }, [path, text, highlight?.startLine, highlight?.endLine]);

  return (
    <Editor
      theme={MONACO_THEME}
      path={path}
      language={LANGUAGE_ALIAS[language] ?? language}
      value={text}
      onMount={onMount}
      loading={<div className="p-4 text-sm text-ash-400">Loading viewer…</div>}
      options={{
        readOnly: true,
        domReadOnly: true,
        minimap: { enabled: false },
        fontSize: 13,
        lineHeight: 20,
        fontFamily: "ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace",
        padding: { top: 10, bottom: 10 },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        renderLineHighlight: 'none',
        guides: { indentation: true, bracketPairs: false },
        scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
        overviewRulerLanes: 0,
        wordWrap: 'off',
        ariaLabel: `Read-only code: ${path}`,
      }}
    />
  );
}
