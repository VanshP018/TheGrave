import type { ShowFileAction } from '@thegrave/shared';
import { estimateTokens, renderFile, windowFile } from '../pack.js';
import type { AgendaItem } from './agenda.js';
import type { RoomFiles, RoomRepo } from './files.js';

export interface TurnFile {
  path: string;
  /** The rendered <repository_file> block. */
  text: string;
  tokens: number;
  /** Inclusive 1-based ranges the model sees. */
  ranges: [number, number][];
}

export interface Viewing {
  path: string;
  startLine: number;
  endLine: number;
}

export interface SelectInput {
  repo: RoomRepo;
  files: RoomFiles;
  /** Paths already in the stable brief (pinned): not repeated. */
  pinned: ReadonlySet<string>;
  openedLastTurn: ShowFileAction[];
  viewing: Viewing | null;
  agendaItem: AgendaItem | null;
  /** Token budget for all files of this turn. */
  tokens: number;
}

/** A window of `pad` lines around [start, end], cut down until it fits `cap` tokens. */
function around(
  path: string,
  lines: string[],
  start: number,
  end: number,
  pad: number,
  cap: number,
): [number, number][] | null {
  for (let p = pad; p >= 0; p = p === 0 ? -1 : Math.floor(p / 2)) {
    const a = Math.max(1, start - p);
    const b = Math.min(lines.length, end + p);
    const ranges: [number, number][] = [[a, b]];
    if (estimateTokens(renderFile(path, lines, ranges)) <= cap) return ranges;
  }
  return windowFile(path, lines, cap, 30);
}

/**
 * Phase 1 retrieval, in priority order: the file the interviewer opened last turn, the window the candidate is
 * viewing (+-30 lines), then the active agenda item's evidence (+-15). Each file is windowed to fit what is left of
 * the turn's token budget. Lexical retrieval over the candidate's words arrives with Phase 2.
 */
export async function selectTurnFiles(input: SelectInput): Promise<TurnFile[]> {
  const wanted: { path: string; start: number; end: number; pad: number }[] = [];
  for (const a of input.openedLastTurn)
    wanted.push({ path: a.path, start: a.startLine, end: a.endLine, pad: 30 });
  if (input.viewing)
    wanted.push({
      path: input.viewing.path,
      start: input.viewing.startLine,
      end: input.viewing.endLine,
      pad: 30,
    });
  for (const e of input.agendaItem?.evidence ?? [])
    wanted.push({ path: e.path, start: e.startLine, end: e.endLine, pad: 15 });

  const tree = await input.files.tree(input.repo);
  const out: TurnFile[] = [];
  let left = input.tokens;
  const seen = new Set<string>();
  for (const w of wanted) {
    if (left <= 200) break;
    const path = input.files.resolvePath(tree, w.path);
    if (!path || seen.has(path) || input.pinned.has(path)) continue;
    const file = await input.files.read(input.repo, path);
    if (!file) continue;
    const ranges = around(path, file.lines, w.start, w.end, w.pad, left);
    if (!ranges) continue;
    const text = renderFile(path, file.lines, ranges);
    const tokens = estimateTokens(text);
    seen.add(path);
    left -= tokens;
    out.push({ path, text, tokens, ranges });
  }
  return out;
}
