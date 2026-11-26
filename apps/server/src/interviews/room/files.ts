import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { ShowFileAction } from '@thegrave/shared';
import { acceptContent, MAX_FILE_BYTES, shouldConsider } from '../filter.js';
import { REDACTED, redactSecrets } from '../redact.js';
import type { RepoMeta, RepoSource, TreeEntry } from '../source.js';
import type { ShowDirective } from './protocol.js';

/** The pinned repository a session reads: always `owner/repo@sha`, never anything the model wrote. */
export interface RoomRepo {
  repoOwner: string;
  repoName: string;
  commitSha: string;
}

export interface RoomFile {
  text: string;
  lines: string[];
  redactions: number;
}

export type ShowResult =
  { ok: true; action: ShowFileAction } | { ok: false; reason: 'unknown_path' | 'unreadable' };

const FILE_TTL_SECONDS = 24 * 60 * 60;
const FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_SPAN = 20;
const MAX_SPAN = 80;
const TOP_LINES = 30;
const TREE_MEMO = 16;

export const fileCacheKey = (r: RoomRepo, path: string) =>
  `interviews:room:file:${r.repoOwner.toLowerCase()}/${r.repoName.toLowerCase()}@${r.commitSha}:${createHash('sha1').update(path).digest('hex')}`;

/** "./a\\b.ts", "/a/b.ts" -> "a/b.ts". */
export function normalisePath(p: string): string {
  return p
    .trim()
    .replaceAll('\\', '/')
    .replace(/^(?:\.\/|\/)+/, '');
}

/** Whitespace-collapsed text for anchor matching; a copied "12| " line prefix and redaction markers are ignored. */
function norm(text: string): string {
  return text
    .replace(/^\s*\d+\|\s?/, '')
    .replaceAll(REDACTED, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Everything the room knows about the repository goes through here: the cached git tree of the pinned commit,
 * file contents (filtered and redacted, cached 24 h), and the one place a model-written `show` is turned into a
 * verified action (spec 2, "Validation").
 */
export class RoomFiles {
  private readonly trees = new Map<string, TreeEntry[]>();

  constructor(
    private readonly source: RepoSource,
    private readonly redis: Redis,
  ) {}

  /** The metadata the source needs, rebuilt from the stored sha (no `resolve` call per turn). */
  meta(r: RoomRepo): RepoMeta {
    return {
      owner: r.repoOwner,
      repo: r.repoName,
      displayName: `${r.repoOwner}/${r.repoName}`,
      description: null,
      defaultBranch: 'HEAD',
      sha: r.commitSha,
      sizeKb: 0,
      fork: false,
      archived: false,
      pushedAt: '',
    };
  }

  /** Every blob of the commit (the tree itself is cached in Redis by TreeCachedSource). */
  async rawTree(r: RoomRepo): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
    return this.source.tree(this.meta(r), AbortSignal.timeout(FETCH_TIMEOUT_MS));
  }

  /** Readable files only: what the sidebar lists and what `show` may open. */
  async tree(r: RoomRepo): Promise<TreeEntry[]> {
    const key = `${r.repoOwner}/${r.repoName}@${r.commitSha}`.toLowerCase();
    const hit = this.trees.get(key);
    if (hit) return hit;
    const entries = (await this.rawTree(r)).entries.filter(shouldConsider);
    this.trees.delete(key);
    this.trees.set(key, entries);
    if (this.trees.size > TREE_MEMO) this.trees.delete(this.trees.keys().next().value!);
    return entries;
  }

  /** The file as the model and the sidebar see it: accepted, redacted, null when unreadable. */
  async read(r: RoomRepo, path: string): Promise<RoomFile | null> {
    const key = fileCacheKey(r, path);
    try {
      const hit = await this.redis.get(key);
      if (hit) {
        const c = JSON.parse(hit) as { text: string; redactions: number };
        return { text: c.text, lines: c.text.split('\n'), redactions: c.redactions };
      }
    } catch {
      // a cache miss is fine
    }
    const buf = await this.source.readFile(
      this.meta(r),
      path,
      MAX_FILE_BYTES,
      AbortSignal.timeout(FETCH_TIMEOUT_MS),
    );
    if (!buf) return null;
    const verdict = acceptContent(buf);
    if (!verdict.ok) return null;
    const red = redactSecrets(verdict.text);
    await this.redis
      .set(
        key,
        JSON.stringify({ text: red.text, redactions: red.redactions }),
        'EX',
        FILE_TTL_SECONDS,
      )
      .catch(() => undefined);
    return { text: red.text, lines: red.text.split('\n'), redactions: red.redactions };
  }

  /** A path the model wrote -> a real tree path: exact, then case-insensitive, then a unique basename. */
  resolvePath(tree: TreeEntry[], requested: string): string | null {
    const p = normalisePath(requested);
    if (!p) return null;
    const exact = tree.find((e) => e.path === p);
    if (exact) return exact.path;
    const lower = p.toLowerCase();
    const ci = tree.filter((e) => e.path.toLowerCase() === lower);
    if (ci.length === 1) return ci[0]!.path;
    const base = lower.slice(lower.lastIndexOf('/') + 1);
    const byBase = tree.filter((e) => e.path.toLowerCase().split('/').pop() === base);
    return byBase.length === 1 ? byBase[0]!.path : null;
  }

  /**
   * Validate one `show`: the path must be a readable blob of the pinned tree, the file loadable, and the lines
   * come from the anchor, else the model's own range if it was shown this turn, else the top of the file.
   */
  async resolveShow(
    d: ShowDirective,
    r: RoomRepo,
    shownThisTurn: ReadonlySet<string>,
  ): Promise<ShowResult> {
    const path = this.resolvePath(await this.tree(r), d.path);
    if (!path) return { ok: false, reason: 'unknown_path' };
    const file = await this.read(r, path);
    if (!file) return { ok: false, reason: 'unreadable' };
    const total = file.lines.length;
    const reason = d.reason.replace(/\s+/g, ' ').trim().slice(0, 120);
    const spanOf = (lines: ShowDirective['lines']) =>
      Math.min(MAX_SPAN, lines ? lines.end - lines.start + 1 : DEFAULT_SPAN);

    const anchor = d.anchor ? norm(d.anchor) : '';
    if (anchor) {
      const at = file.lines.findIndex((l) => norm(l).includes(anchor));
      if (at !== -1) {
        const startLine = at + 1;
        const endLine = Math.min(total, startLine + spanOf(d.lines) - 1);
        return {
          ok: true,
          action: { type: 'show_file', path, startLine, endLine, reason, resolvedBy: 'anchor' },
        };
      }
    }
    const l = d.lines;
    if (l && shownThisTurn.has(path) && l.start >= 1 && l.start <= total) {
      const endLine = Math.min(total, l.end, l.start + MAX_SPAN - 1);
      return {
        ok: true,
        action: {
          type: 'show_file',
          path,
          startLine: l.start,
          endLine,
          reason,
          resolvedBy: 'lines',
        },
      };
    }
    return {
      ok: true,
      action: {
        type: 'show_file',
        path,
        startLine: 1,
        endLine: Math.min(TOP_LINES, total),
        reason,
        resolvedBy: 'top',
      },
    };
  }
}
