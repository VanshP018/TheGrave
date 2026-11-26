import { MAX_ANSWER_CHARS } from '@thegrave/shared';
import { useEffect, useRef, useState } from 'react';
import { btnPrimary, focusRing } from '../../ui';

/** Typed answers: Enter sends, Shift+Enter breaks the line. Takes focus when it is the candidate's turn. */
export function TypeAnswer({
  enabled,
  onSubmit,
}: {
  enabled: boolean;
  onSubmit: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (enabled) ref.current?.focus();
  }, [enabled]);

  const send = () => {
    const t = text.trim();
    if (!t || !enabled) return;
    onSubmit(t);
    setText('');
  };

  return (
    <form
      className="mx-auto flex w-full max-w-2xl items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <label htmlFor="type-answer" className="sr-only">
        Type your answer
      </label>
      <textarea
        id="type-answer"
        ref={ref}
        rows={2}
        value={text}
        maxLength={MAX_ANSWER_CHARS}
        disabled={!enabled}
        placeholder={
          enabled
            ? 'Type your answer. Enter to send, Shift+Enter for a new line.'
            : 'Wait for the interviewer…'
        }
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        className="min-h-14 flex-1 resize-none rounded-sm border border-ash-600 bg-ash-900 px-3 py-2.5 text-ink outline-none transition-colors placeholder:text-ash-400 focus:border-azure focus:ring-2 focus:ring-azure/20 disabled:opacity-50"
      />
      <button
        type="submit"
        disabled={!enabled || !text.trim()}
        className={`${btnPrimary} ${focusRing}`}
      >
        Send
      </button>
    </form>
  );
}
