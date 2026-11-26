import Editor, { type OnMount } from '@monaco-editor/react';
import type { Language } from '@thegrave/shared';
import { useEffect, useRef } from 'react';
import { MONACO_THEME } from './monaco-setup';

const MONACO_LANGUAGE: Record<Language, string> = { python: 'python', cpp: 'cpp' };

export function CodeEditor(props: {
  language: Language;
  value: string;
  onChange: (v: string) => void;
  /** Ctrl/⌘ + Enter. */
  onRun?: () => void;
  /** Ctrl/⌘ + Shift + Enter. */
  onSubmit?: () => void;
  /** The interviewer has not opened the editor yet. */
  readOnly?: boolean;
  /** A line the interviewer pointed at; cleared by the caller when the code changes. */
  highlightLine?: number | null;
}) {
  // Monaco commands are bound once at mount; refs keep them calling the latest handlers.
  const handlers = useRef(props);
  handlers.current = props;

  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const decorations = useRef<ReturnType<Parameters<OnMount>[0]['createDecorationsCollection']> | null>(null);
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    decorations.current?.clear();
    decorations.current = null;
    const line = props.highlightLine;
    if (!line) return;
    decorations.current = ed.createDecorationsCollection([
      {
        range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
        options: { isWholeLine: true, className: 'interview-line-mark', linesDecorationsClassName: 'interview-line-bar' },
      },
    ]);
    ed.revealLineInCenterIfOutsideViewport(line);
  }, [props.highlightLine]);

  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    const { KeyMod, KeyCode } = monaco;
    editor.addCommand(KeyMod.CtrlCmd | KeyCode.Enter, () => handlers.current.onRun?.());
    editor.addCommand(KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Enter, () =>
      handlers.current.onSubmit?.(),
    );
  };

  return (
    <div className="h-full min-h-[320px] overflow-hidden" data-testid="code-editor">
      <Editor
        theme={MONACO_THEME}
        language={MONACO_LANGUAGE[props.language]}
        value={props.value}
        onChange={(v) => props.onChange(v ?? '')}
        onMount={onMount}
        options={{
          minimap: { enabled: false },
          fontSize: 14,
          lineHeight: 22,
          fontFamily: "ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace",
          fontLigatures: true,
          padding: { top: 14, bottom: 14 },
          scrollBeyondLastLine: false,
          automaticLayout: true,
          tabSize: 4,
          smoothScrolling: true,
          cursorBlinking: 'smooth',
          cursorSmoothCaretAnimation: 'on',
          renderLineHighlight: 'all',
          guides: { indentation: true, bracketPairs: false },
          scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
          overviewRulerLanes: 0,
          hideCursorInOverviewRuler: true,
          readOnly: props.readOnly ?? false,
        }}
      />
    </div>
  );
}
