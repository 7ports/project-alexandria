import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { require } from './helpers.js';

const { syncCommitAndPush } = require('../lib/git-sync.js');
const { refreshFromRemote } = require('../lib/refresh.js');

// Real-git integration test: an upstream rewrites its whole history (new root) and force-pushes,
// while a stale clone holds local work. The clone must follow the rewrite in place, carry its
// own docs across, never push the old history back, and park anything the privacy guard rejects.

const cleanups = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()();
});

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();
}
function write(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}
function configure(dir) {
  git(['config', 'user.email', 'test@example.com'], dir);
  git(['config', 'user.name', 'Alexandria Test'], dir);
  git(['config', 'core.autocrlf', 'false'], dir);
}

function setup({ rewriteUnrelated = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-realign-'));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const origin = path.join(root, 'origin.git');
  const upstream = path.join(root, 'upstream');
  const stale = path.join(root, 'stale');

  git(['init', '--bare', '-b', 'main', origin], root);
  git(['init', '-b', 'main', upstream], root);
  configure(upstream);
  git(['remote', 'add', 'origin', origin], upstream);
  write(upstream, 'guides/shared.md', '# Shared\n\nold text with a detail to purge\n');
  write(upstream, 'unrelated.txt', 'original\n');
  git(['add', '.'], upstream);
  git(['commit', '-m', 'seed'], upstream);
  git(['push', '-u', 'origin', 'main'], upstream);

  git(['clone', '-q', '-c', 'core.autocrlf=false', origin, stale], root);
  configure(stale);
  const oldRoot = git(['rev-list', '--max-parents=0', 'HEAD'], stale);

  // The stale clone's own work, made before the rewrite:
  write(stale, 'guides/local.md', '# Local\n\nwritten here, committed, not yet pushed\n');
  git(['add', 'guides/local.md'], stale);
  git(['commit', '-m', 'local doc'], stale);
  write(stale, 'guides/leaky.md', '# Leaky\n\nclone into /home/' + 'zedq' + '/repos\n');
  git(['add', 'guides/leaky.md'], stale);
  git(['commit', '-m', 'leaky doc'], stale);
  write(stale, 'guides/draft.md', '# Draft\n\nuncommitted\n');
  write(stale, 'unrelated.txt', 'locally modified\n');

  // Upstream rewrites everything: brand-new root, scrubbed content, force-push.
  git(['checkout', '-q', '--orphan', 'rewritten'], upstream);
  write(upstream, 'guides/shared.md', '# Shared\n\nscrubbed text\n');
  if (rewriteUnrelated) write(upstream, 'unrelated.txt', 'rewritten too\n');
  git(['add', '.'], upstream);
  git(['commit', '-m', 'seed (rewritten)'], upstream);
  git(['push', '-q', '--force', 'origin', 'rewritten:main'], upstream);
  const newRoot = git(['rev-list', '--max-parents=0', 'rewritten'], upstream);

  return { root, origin, stale, oldRoot, newRoot };
}

function remoteFile(origin, rel) {
  try {
    return git(['show', `main:${rel}`], origin);
  } catch {
    return null;
  }
}

describe('history realign — upstream history rewritten under a stale clone', () => {
  it('a write follows the rewrite, carries local docs across and never pushes the old history', async () => {
    const { origin, stale, oldRoot, newRoot } = setup();

    write(stale, 'guides/new.md', '# New\n\nwritten after the rewrite\n');
    const r = await syncCommitAndPush('guides/new.md', 'docs(guide): create new', {
      cwd: stale,
      lockPath: path.join(stale, '.git', 'alexandria-sync.lock'),
      maxRetries: 2,
    });

    expect(r.pushed).toBe(true);
    // The remote is on the new history only.
    const remoteCommits = git(['rev-list', 'main'], origin).split('\n');
    expect(remoteCommits).not.toContain(oldRoot);
    expect(git(['rev-list', '--max-parents=0', 'main'], origin)).toBe(newRoot);
    // Committed local docs and the new write arrived; the scrubbed doc stayed scrubbed.
    expect(remoteFile(origin, 'guides/local.md')).toContain('committed, not yet pushed');
    expect(remoteFile(origin, 'guides/new.md')).toContain('written after the rewrite');
    expect(remoteFile(origin, 'guides/shared.md')).toContain('scrubbed text');
    // The doc that fails the privacy guard was quarantined, not published.
    expect(remoteFile(origin, 'guides/leaky.md')).toBeNull();
    const qRoot = path.join(stale, '.git', 'alexandria-quarantine');
    const stamps = fs.readdirSync(qRoot);
    expect(fs.existsSync(path.join(qRoot, stamps[0], 'guides', 'leaky.md'))).toBe(true);
    // Uncommitted work survives locally, uncommitted.
    expect(fs.readFileSync(path.join(stale, 'guides/draft.md'), 'utf-8')).toContain('uncommitted');
    expect(remoteFile(origin, 'guides/draft.md')).toBeNull();
    expect(fs.readFileSync(path.join(stale, 'unrelated.txt'), 'utf-8')).toBe('locally modified\n');
    // The clone's old local commits are recoverable from a bundle under .git/.
    expect(fs.readdirSync(path.join(stale, '.git')).some((f) => /^alexandria-pre-realign-.*\.bundle$/.test(f))).toBe(true);
  });

  it('the background refresh also follows the rewrite', async () => {
    const { stale, newRoot } = setup();
    const res = await refreshFromRemote({ cwd: stale, branch: 'main' });
    expect(res).toMatchObject({ ok: true, reason: 'realigned' });
    expect(git(['rev-list', '--max-parents=0', 'HEAD'], stale)).toBe(newRoot);
    expect(fs.readFileSync(path.join(stale, 'guides/local.md'), 'utf-8')).toContain('committed');
    expect(git(['log', '-1', '--format=%s'], stale)).toBe('docs: re-apply local docs after upstream history rewrite');
  });

  it('does nothing on an ordinary fast-forward', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-realign-ff-'));
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
    const origin = path.join(root, 'o.git');
    const a = path.join(root, 'a');
    git(['init', '--bare', '-b', 'main', origin], root);
    git(['init', '-q', '-b', 'main', a], root);
    configure(a);
    git(['remote', 'add', 'origin', origin], a);
    write(a, 'guides/x.md', '# X\n');
    git(['add', '.'], a);
    git(['commit', '-m', 'x'], a);
    git(['push', '-q', 'origin', 'main'], a);
    const b = path.join(root, 'b');
    git(['clone', '-q', '-c', 'core.autocrlf=false', origin, b], root);
    write(a, 'guides/y.md', '# Y\n');
    git(['add', '.'], a);
    git(['commit', '-m', 'y'], a);
    git(['push', '-q', 'origin', 'main'], a);

    const res = await refreshFromRemote({ cwd: b, branch: 'main' });
    expect(res.ok).toBe(true);
    expect(res.reason).not.toBe('realigned');
    expect(fs.existsSync(path.join(b, 'guides/y.md'))).toBe(true);
  });

  it('an uncommitted edit to a file the rewrite also changed is kept in a stash, and sync still works', async () => {
    const { origin, stale } = setup({ rewriteUnrelated: true });
    write(stale, 'guides/new.md', '# New\n');
    const r = await syncCommitAndPush('guides/new.md', 'docs(guide): create new', {
      cwd: stale,
      lockPath: path.join(stale, '.git', 'alexandria-sync.lock'),
      maxRetries: 2,
    });
    expect(r.pushed).toBe(true);
    expect(remoteFile(origin, 'guides/new.md')).toContain('# New');
    expect(git(['status', '--porcelain', '--', 'unrelated.txt'], stale)).toBe(''); // clean, no conflict markers
    expect(git(['stash', 'list'], stale)).toMatch(/alexandria-realign-/);
    expect(git(['stash', 'show', '-p', 'stash@{0}'], stale)).toContain('locally modified');
  });
});
