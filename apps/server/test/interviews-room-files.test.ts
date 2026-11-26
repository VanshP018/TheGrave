import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  RoomFiles,
  fileCacheKey,
  normalisePath,
  type RoomRepo,
} from '../src/interviews/room/files.js';
import { MemoryRepoSource } from '../src/interviews/source.js';
import { redis } from '../src/lib/redis.js';
import { AWS_EXAMPLE_KEY, expressApi } from './fixtures/interview-repos.js';

const repo: RoomRepo = { repoOwner: 'acme', repoName: 'files-test', commitSha: 'b'.repeat(40) };
const source = new MemoryRepoSource({
  ...expressApi,
  'src/other/worker.js': 'export const other = 1;\nexport const two = 2;\n',
  'Docs/Guide.md': '# guide\n'.repeat(5),
  'src/long.js': Array.from({ length: 200 }, (_, i) => `export const row${i} = ${i};`).join('\n'),
  'src/secret.js': `export const apiKey = "${AWS_EXAMPLE_KEY}";\n`,
});
const files = new RoomFiles(source, redis);

beforeEach(async () => {
  const keys = await redis.keys('interviews:room:file:acme/files-test@*');
  if (keys.length) await redis.del(...keys);
});
afterAll(async () => {
  await redis.quit();
});

const show = (over: Partial<Parameters<RoomFiles['resolveShow']>[0]> = {}) => ({
  path: 'src/queue/worker.js',
  anchor: null,
  lines: null,
  reason: 'the worker',
  ...over,
});
const none: ReadonlySet<string> = new Set();

describe('RoomFiles.resolveShow', () => {
  it('opens an exact path at the line its anchor is on', async () => {
    const r = await files.resolveShow(show({ anchor: 'ack(job);' }), repo, none);
    expect(r).toEqual({
      ok: true,
      action: {
        type: 'show_file',
        path: 'src/queue/worker.js',
        startLine: 13,
        endLine: 23,
        reason: 'the worker',
        resolvedBy: 'anchor',
      },
    });
  });

  it('matches the anchor ignoring whitespace and a copied line number prefix', async () => {
    const r = await files.resolveShow(show({ anchor: '13|   ack(job);' }), repo, none);
    expect(r).toMatchObject({ ok: true, action: { startLine: 13, resolvedBy: 'anchor' } });
  });

  it('uses the lines span with an anchor, capped at 80', async () => {
    const r = await files.resolveShow(
      show({ anchor: 'ack(job);', lines: { start: 1, end: 300 } }),
      repo,
      none,
    );
    expect(r).toMatchObject({ ok: true, action: { startLine: 13, endLine: 23 } });
    const big = await files.resolveShow(
      show({ path: 'src/long.js', anchor: 'row3 =', lines: { start: 1, end: 500 } }),
      repo,
      none,
    );
    expect(big).toMatchObject({ ok: true, action: { startLine: 4, endLine: 83 } });
  });

  it('finds the path case-insensitively and by a unique basename', async () => {
    const ci = await files.resolveShow(show({ path: 'DOCS/guide.MD' }), repo, none);
    expect(ci).toMatchObject({ ok: true, action: { path: 'Docs/Guide.md' } });
    const base = await files.resolveShow(show({ path: 'orders.js' }), repo, none);
    expect(base).toMatchObject({ ok: true, action: { path: 'src/routes/orders.js' } });
    // worker.js exists twice: ambiguous, so no guess
    expect(await files.resolveShow(show({ path: 'worker.js' }), repo, none)).toEqual({
      ok: false,
      reason: 'unknown_path',
    });
  });

  it('normalises ./, leading slash and backslashes', async () => {
    expect(normalisePath('./src\\queue/worker.js')).toBe('src/queue/worker.js');
    const r = await files.resolveShow(show({ path: '/src/queue/worker.js' }), repo, none);
    expect(r).toMatchObject({ ok: true, action: { path: 'src/queue/worker.js' } });
  });

  it.each([
    ['a missing file', 'src/nope.ts'],
    ['a secret file', '.env'],
    ['a binary file', 'logo.png'],
    ['a lockfile', 'package-lock.json'],
    ['a path outside the repo', '../../etc/passwd'],
    ['a minified file', 'dist/app.min.js'],
  ])('rejects %s', async (_n, path) => {
    expect(await files.resolveShow(show({ path }), repo, none)).toEqual({
      ok: false,
      reason: 'unknown_path',
    });
  });

  it("honours the model's lines only for a file it was shown this turn, otherwise the top", async () => {
    const lines = { start: 9, end: 12 };
    const shown = await files.resolveShow(show({ lines }), repo, new Set(['src/queue/worker.js']));
    expect(shown).toMatchObject({
      ok: true,
      action: { startLine: 9, endLine: 12, resolvedBy: 'lines' },
    });
    const unseen = await files.resolveShow(show({ lines }), repo, none);
    expect(unseen).toMatchObject({ ok: true, action: { startLine: 1, resolvedBy: 'top' } });
    const outside = await files.resolveShow(
      show({ lines: { start: 900, end: 910 } }),
      repo,
      new Set(['src/queue/worker.js']),
    );
    expect(outside).toMatchObject({ ok: true, action: { startLine: 1, resolvedBy: 'top' } });
  });

  it('falls back to the top 30 lines when the anchor is not in the file', async () => {
    const r = await files.resolveShow(
      show({ path: 'src/long.js', anchor: 'definitely not there' }),
      repo,
      none,
    );
    expect(r).toMatchObject({ ok: true, action: { startLine: 1, endLine: 30, resolvedBy: 'top' } });
  });

  it('cleans the reason', async () => {
    const r = await files.resolveShow(show({ reason: `  a\n b ${'x'.repeat(200)}` }), repo, none);
    expect(r.ok && r.action.reason.length).toBeLessThanOrEqual(120);
    expect(r.ok && r.action.reason).not.toContain('\n');
  });
});

describe('RoomFiles.read', () => {
  it('redacts secrets and caches only the redacted text', async () => {
    const f = await files.read(repo, 'src/secret.js');
    expect(f?.text).toContain('[REDACTED]');
    expect(f?.text).not.toContain(AWS_EXAMPLE_KEY);
    expect(f?.redactions).toBe(1);
    const cached = await redis.get(fileCacheKey(repo, 'src/secret.js'));
    expect(cached).not.toContain(AWS_EXAMPLE_KEY);
  });

  it('returns null for a missing or binary file', async () => {
    expect(await files.read(repo, 'nope.ts')).toBeNull();
    expect(await files.read(repo, 'logo.png')).toBeNull();
  });
});

describe('RoomFiles.tree', () => {
  it('lists readable files only', async () => {
    const paths = (await files.tree(repo)).map((e) => e.path);
    expect(paths).toContain('src/server.js');
    expect(paths).not.toContain('.env');
    expect(paths).not.toContain('logo.png');
    expect(paths).not.toContain('package-lock.json');
  });
});
