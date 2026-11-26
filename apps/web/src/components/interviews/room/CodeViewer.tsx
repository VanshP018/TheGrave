import { Component, lazy, Suspense, type ReactNode } from 'react';
import { btnSecondary } from '../../ui';
import type { ViewerRange } from './CodeViewerInner';

// Monaco is heavy: it loads when the first file is opened, not with the room.
const Inner = lazy(() => import('./CodeViewerInner'));

/**
 * A lazy chunk can fail to load (offline, or an old tab after a deploy). Without this the error would take the
 * whole interview down with it; here only the viewer says so, and the interview carries on.
 */
class ViewerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="space-y-3 p-4 text-sm text-ash-300">
        <p>The code viewer could not load. Your interview is not affected.</p>
        <button
          type="button"
          className={btnSecondary}
          onClick={() => this.setState({ failed: false })}
        >
          Try again
        </button>
      </div>
    );
  }
}

export function CodeViewer(props: {
  path: string;
  text: string;
  language: string;
  highlight: ViewerRange | null;
  onVisible: (r: ViewerRange) => void;
}) {
  return (
    <div className="h-full min-h-0" data-testid="code-viewer">
      <ViewerBoundary>
        <Suspense fallback={<div className="p-4 text-sm text-ash-400">Loading viewer…</div>}>
          <Inner {...props} />
        </Suspense>
      </ViewerBoundary>
    </div>
  );
}
