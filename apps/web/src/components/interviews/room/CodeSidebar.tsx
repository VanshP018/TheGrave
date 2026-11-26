import type { TurnView } from '@thegrave/shared';
import { useMemo } from 'react';
import { ApiRequestError } from '../../../lib/api';
import { useRepoFile, useSessionTree } from '../../../lib/interviewRoom';
import { useInterviewRoom } from '../../../stores/interviewRoom';
import type { SidebarState } from '../../../stores/interviewRoomReducer';
import { focusRing } from '../../ui';
import { CodeViewer } from './CodeViewer';
import { FileTree } from './FileTree';

const tabClass = (on: boolean) =>
  `h-9 flex-1 cursor-pointer text-sm transition-colors ${focusRing} ${
    on
      ? 'border-b-2 border-azure text-ink'
      : 'border-b-2 border-transparent text-ash-400 hover:text-ink'
  }`;

const lines = (r: { startLine: number; endLine: number }) =>
  r.startLine === r.endLine ? `L${r.startLine}` : `L${r.startLine}–${r.endLine}`;

/** The code beside the conversation: the repository tree and a read-only viewer, plus the transcript. */
export function CodeSidebar({
  sessionId,
  sidebar,
  turns,
}: {
  sessionId: string;
  sidebar: SidebarState;
  turns: TurnView[];
}) {
  const dispatch = useInterviewRoom((s) => s.dispatch);
  const setViewing = useInterviewRoom((s) => s.setViewing);
  const tree = useSessionTree(sessionId, true);
  const file = useRepoFile(sessionId, sidebar.path);
  const paths = useMemo(() => tree.data?.entries.map((e) => e.path) ?? [], [tree.data]);
  const opened = useMemo(
    () => new Set(turns.flatMap((t) => t.actions.map((a) => a.path))),
    [turns],
  );
  const fileError =
    file.error instanceof ApiRequestError
      ? file.error.status === 413
        ? 'This file is too large to show.'
        : file.error.status === 415
          ? 'This file cannot be shown (it is not text).'
          : 'This file is not available.'
      : file.isError
        ? 'Could not load this file.'
        : null;

  return (
    <aside
      aria-label="Code"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-ash-700 bg-ash-900"
    >
      <div role="tablist" aria-label="Sidebar" className="flex border-b border-ash-700 px-2">
        {(['code', 'transcript'] as const).map((t) => (
          <button
            key={t}
            role="tab"
            id={`tab-${t}`}
            aria-selected={sidebar.tab === t}
            aria-controls={`panel-${t}`}
            onClick={() => dispatch({ type: 'sidebar', patch: { tab: t } })}
            className={tabClass(sidebar.tab === t)}
          >
            {t === 'code' ? 'Code' : 'Transcript'}
          </button>
        ))}
      </div>

      {sidebar.tab === 'code' ? (
        <div
          role="tabpanel"
          id="panel-code"
          aria-labelledby="tab-code"
          className="flex min-h-0 flex-1 flex-col"
        >
          {sidebar.openedBy === 'interviewer' && sidebar.path && (
            <div
              data-testid="opened-banner"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-azure/30 bg-azure/10 px-3 py-2 text-[13px]"
            >
              <span className="min-w-0 flex-1 text-azure-light">
                Interviewer opened <code className="font-mono">{sidebar.path}</code>
                {sidebar.range && <> · {lines(sidebar.range)}</>}
                {sidebar.reason && (
                  <>
                    {' '}
                    · <em>{sidebar.reason}</em>
                  </>
                )}
              </span>
              {sidebar.ownPath && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'backToOwnFile' })}
                  className={`cursor-pointer rounded-sm px-2 py-1 text-ash-300 underline hover:text-ink ${focusRing}`}
                >
                  Back to your file
                </button>
              )}
            </div>
          )}
          <div className="grid min-h-0 flex-1 grid-rows-[minmax(120px,38%)_minmax(0,1fr)] border-ash-700">
            <div className="min-h-0 border-b border-ash-700">
              {tree.isPending ? (
                <p className="p-3 text-sm text-ash-400">Loading files…</p>
              ) : tree.isError ? (
                <p role="alert" className="p-3 text-sm text-ash-300">
                  Could not load the file list.
                </p>
              ) : (
                <FileTree
                  paths={paths}
                  active={sidebar.path}
                  marked={opened}
                  onOpen={(path) =>
                    dispatch({ type: 'openFile', path, range: null, by: 'candidate' })
                  }
                />
              )}
            </div>
            <div className="min-h-0">
              {!sidebar.path ? (
                <p className="p-4 text-sm text-ash-400">
                  Pick a file to read along. When the interviewer opens one, it appears here.
                </p>
              ) : file.isPending ? (
                <p className="p-4 text-sm text-ash-400">Loading {sidebar.path}…</p>
              ) : fileError ? (
                <p role="alert" className="p-4 text-sm text-ash-300">
                  {fileError}
                </p>
              ) : (
                file.data && (
                  <CodeViewer
                    path={file.data.path}
                    text={file.data.text}
                    language={file.data.language}
                    highlight={sidebar.openedBy === 'interviewer' ? sidebar.range : null}
                    onVisible={(r) => setViewing({ path: file.data.path, ...r })}
                  />
                )
              )}
            </div>
          </div>
        </div>
      ) : (
        <div
          role="tabpanel"
          id="panel-transcript"
          aria-labelledby="tab-transcript"
          data-testid="transcript"
          className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
        >
          {turns.length === 0 && <p className="text-sm text-ash-400">Nothing said yet.</p>}
          {turns.map((t) => (
            <div key={`${t.role}-${t.position}`} data-testid={`turn-${t.role.toLowerCase()}`}>
              <p className="text-[11px] font-medium uppercase tracking-widest text-ash-400">
                {t.role === 'INTERVIEWER' ? 'Grave' : 'You'}
              </p>
              <p className="mt-0.5 text-sm leading-relaxed text-ink">{t.text}</p>
              {t.actions.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {t.actions.map((a, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() =>
                        dispatch({
                          type: 'openFile',
                          path: a.path,
                          range: { startLine: a.startLine, endLine: a.endLine },
                          by: 'interviewer',
                          reason: a.reason,
                        })
                      }
                      className={`cursor-pointer rounded-full bg-azure/10 px-2.5 py-0.5 font-mono text-[11px] text-azure-light hover:bg-azure/20 ${focusRing}`}
                    >
                      {a.path} {lines(a)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
