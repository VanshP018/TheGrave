import { useMemo, useState } from 'react';
import { focusRing } from '../../ui';

interface Node {
  name: string;
  path: string;
  children: Map<string, Node>;
  file: boolean;
}

function build(paths: string[]): Node {
  const root: Node = { name: '', path: '', children: new Map(), file: false };
  for (const p of paths) {
    let at = root;
    const parts = p.split('/');
    parts.forEach((name, i) => {
      const path = parts.slice(0, i + 1).join('/');
      let next = at.children.get(name);
      if (!next) {
        next = { name, path, children: new Map(), file: i === parts.length - 1 };
        at.children.set(name, next);
      }
      at = next;
    });
  }
  return root;
}

const sorted = (n: Node) =>
  [...n.children.values()].sort(
    (a, b) => Number(a.file) - Number(b.file) || a.name.localeCompare(b.name),
  );

const MAX_FILTER_RESULTS = 200;

/** A filterable, keyboard-friendly tree of the repository. Folders start collapsed; the active file's are open. */
export function FileTree({
  paths,
  active,
  marked,
  onOpen,
}: {
  paths: string[];
  active: string | null;
  /** Files the interviewer has opened: they get a dot, so they are easy to find again. */
  marked: ReadonlySet<string>;
  onOpen: (path: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const root = useMemo(() => build(paths), [paths]);

  const activeParents = useMemo(() => {
    const out = new Set<string>();
    const parts = (active ?? '').split('/').slice(0, -1);
    parts.forEach((_, i) => out.add(parts.slice(0, i + 1).join('/')));
    return out;
  }, [active]);

  const toggle = (path: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const q = filter.trim().toLowerCase();
  const matches = q
    ? paths.filter((p) => p.toLowerCase().includes(q)).slice(0, MAX_FILTER_RESULTS)
    : [];

  const fileRow = (path: string, label: string, depth: number) => (
    <li key={path}>
      <button
        type="button"
        onClick={() => onOpen(path)}
        aria-current={path === active ? 'true' : undefined}
        title={path}
        style={{ paddingLeft: 8 + depth * 14 }}
        className={`flex w-full cursor-pointer items-center gap-2 rounded-sm py-1 pr-2 text-left text-[13px] ${focusRing} ${
          path === active
            ? 'bg-azure/15 text-azure-light'
            : 'text-ash-300 hover:bg-white/[0.05] hover:text-ink'
        }`}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {marked.has(path) && (
          <>
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-azure" />
            <span className="sr-only">opened by the interviewer</span>
          </>
        )}
      </button>
    </li>
  );

  const folder = (n: Node, depth: number): React.ReactNode => {
    const isOpen = open.has(n.path) || activeParents.has(n.path);
    return (
      <li key={n.path}>
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => toggle(n.path)}
          style={{ paddingLeft: 8 + depth * 14 }}
          className={`flex w-full cursor-pointer items-center gap-1.5 rounded-sm py-1 pr-2 text-left text-[13px] text-ash-300 hover:bg-white/[0.05] hover:text-ink ${focusRing}`}
        >
          <span aria-hidden className="w-3 text-[10px] text-ash-400">
            {isOpen ? '▾' : '▸'}
          </span>
          <span className="truncate">{n.name}</span>
        </button>
        {isOpen && (
          <ul>
            {sorted(n).map((c) =>
              c.file ? fileRow(c.path, c.name, depth + 1) : folder(c, depth + 1),
            )}
          </ul>
        )}
      </li>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="p-2">
        <label htmlFor="file-filter" className="sr-only">
          Filter files
        </label>
        <input
          id="file-filter"
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter files"
          autoComplete="off"
          className="w-full rounded-sm border border-ash-600 bg-ash-900 px-2.5 py-1.5 text-[13px] text-ink outline-none placeholder:text-ash-400 focus:border-azure"
        />
      </div>
      <nav aria-label="Repository files" className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        {q ? (
          matches.length ? (
            <ul>{matches.map((p) => fileRow(p, p, 0))}</ul>
          ) : (
            <p className="px-2 py-3 text-sm text-ash-400">No file matches “{filter}”.</p>
          )
        ) : (
          <ul>{sorted(root).map((c) => (c.file ? fileRow(c.path, c.name, 0) : folder(c, 0)))}</ul>
        )}
      </nav>
    </div>
  );
}
