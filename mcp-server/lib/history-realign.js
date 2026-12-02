'use strict';
/**
 * history-realign.js — follow an upstream history rewrite automatically.
 *
 * When the shared repository's history is rewritten and force-pushed (for example to purge
 * personal data), every existing clone is left on the old history. Left alone, the next sync
 * would try to rebase hundreds of old commits onto the new history: at best a conflict that
 * stops all syncing, at worst a push that puts the purged content back. Re-cloning by hand on
 * every machine and container is easy to forget.
 *
 * This module makes a clone follow the rewrite in place, with no re-clone, keeping
 * node_modules, the embedding model and the vector index:
 *
 *   detect   after a fetch, HEAD and origin/<branch> share no commit (the root was rewritten)
 *   save     content docs this clone changed that the old upstream never had (committed or
 *            not), read into memory, plus a bundle of those local commits under .git/
 *   move     the branch to origin/<branch>, keeping unrelated uncommitted edits
 *   reapply  each saved doc that still differs, but ONLY if the privacy guard passes it;
 *            anything it flags is parked under .git/alexandria-quarantine/ (never committed)
 *
 * Callers (git-sync, refresh) run this inside the per-tree sync lock, right after fetching.
 */

const fs = require('fs');
const path = require('path');
const { scanText } = require('./privacy-guard');

const CONTENT_DIRS = ['guides', 'concepts', 'articles', 'references'];

const realignState = {
  realigned_at: null,
  reapplied: [],
  quarantined: [],
  error: null,
};

async function tryGit(gitExec, args, cwd) {
  try {
    return (await gitExec(args, cwd)).stdout.trim();
  } catch {
    return null;
  }
}

/** True when HEAD and origin/<branch> have no common ancestor (history was rewritten). */
async function historyDiverged(gitExec, cwd, branch) {
  const remote = await tryGit(gitExec, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}`], cwd);
  const head = await tryGit(gitExec, ['rev-parse', '--verify', '-q', 'HEAD'], cwd);
  if (!remote || !head || remote === head) return false;
  // A shallow clone can lack the common ancestor without any rewrite having happened.
  if ((await tryGit(gitExec, ['rev-parse', '--is-shallow-repository'], cwd)) === 'true') return false;
  // `merge-base` exits 1 with no output when the two share no commit.
  const base = await tryGit(gitExec, ['merge-base', 'HEAD', `refs/remotes/origin/${branch}`], cwd);
  return !base;
}

/**
 * If the upstream history was rewritten, move this clone onto it, carrying local docs across.
 * @returns {Promise<{ realigned: boolean, reason?: string, reapplied?: string[],
 *   quarantined?: string[], before?: string, after?: string }>}
 */
async function realignIfRewritten({ gitExec, cwd, branch, oldUpstream = null }) {
  if (!(await historyDiverged(gitExec, cwd, branch))) return { realigned: false };

  const remoteRef = `refs/remotes/origin/${branch}`;
  const before = await tryGit(gitExec, ['rev-parse', 'HEAD'], cwd);
  console.error(`[alexandria] upstream history was rewritten (no common commit with origin/${branch}); realigning this clone…`);

  // 1. What did THIS clone add on top of the old upstream? The old upstream is the remote-
  //    tracking ref's previous value (its reflog), or what the caller saw before fetching.
  const old = oldUpstream || (await tryGit(gitExec, ['rev-parse', '--verify', '-q', `${remoteRef}@{1}`], cwd));
  const changed = new Set();
  const committed = new Set(); // docs this clone COMMITTED (on their way to publication)
  if (old) {
    const base = await tryGit(gitExec, ['merge-base', 'HEAD', old], cwd);
    if (base) {
      const out = await tryGit(gitExec, ['diff', '--name-only', '--diff-filter=AM', base, 'HEAD', '--', ...CONTENT_DIRS], cwd);
      for (const p of (out || '').split('\n').map((s) => s.trim()).filter(Boolean)) {
        changed.add(p);
        committed.add(p);
      }
    }
  }
  const status = await tryGit(gitExec, ['status', '--porcelain', '-uall', '--', ...CONTENT_DIRS], cwd);
  for (const line of (status || '').split('\n')) {
    const p = line.slice(3).trim().replace(/^"|"$/g, '');
    if (p && /^(\?\?| M|M |MM|A |AM)/.test(line)) changed.add(p);
  }
  const saved = [];
  for (const rel of changed) {
    if (!/\.md$/i.test(rel) || /(^|\/)README\.md$/i.test(rel)) continue;
    const abs = path.join(cwd, rel);
    if (fs.existsSync(abs)) saved.push({ rel, text: fs.readFileSync(abs, 'utf-8') });
  }

  // 2. Keep the local-only commits recoverable, inside .git (never pushed).
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (old) {
    const ahead = await tryGit(gitExec, ['rev-list', '--count', `${old}..HEAD`], cwd);
    if (ahead && ahead !== '0') {
      await tryGit(gitExec, ['bundle', 'create', path.join('.git', `alexandria-pre-realign-${stamp}.bundle`), `${old}..HEAD`], cwd);
    }
  }

  // 3. Saved docs go back to their committed state so they can't block the move; then move.
  for (const { rel } of saved) {
    const tracked = await tryGit(gitExec, ['ls-files', '--error-unmatch', '--', rel], cwd);
    if (tracked !== null) await tryGit(gitExec, ['checkout', 'HEAD', '--', rel], cwd);
    else fs.rmSync(path.join(cwd, rel), { force: true });
  }
  let moved = (await tryGit(gitExec, ['reset', '--keep', remoteRef], cwd)) !== null;
  if (!moved) {
    // An unrelated uncommitted edit touches a file the rewrite changed. Stash everything,
    // move, and restore; if the restore conflicts the stash is kept, so nothing is lost.
    const stashed = (await tryGit(gitExec, ['stash', 'push', '--include-untracked', '-m', `alexandria-realign-${stamp}`], cwd)) !== null;
    moved = (await tryGit(gitExec, ['reset', '--hard', remoteRef], cwd)) !== null;
    if (stashed && moved && (await tryGit(gitExec, ['stash', 'pop'], cwd)) === null) {
      // A conflicting pop leaves markers and unmerged index entries behind, which would block
      // every later commit. The stash still holds all of it, so return to a clean tree.
      await tryGit(gitExec, ['reset', '-q', '--hard', 'HEAD'], cwd);
      console.error(`[alexandria] realign: some uncommitted edits conflicted with the rewritten files; they are kept in \`git stash\` (alexandria-realign-${stamp}).`);
    }
  }
  if (!moved) {
    realignState.error = 'could not move the branch onto the rewritten history';
    for (const { rel, text } of saved) { // put the user's work back before giving up
      fs.mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true });
      fs.writeFileSync(path.join(cwd, rel), text, 'utf-8');
    }
    console.error('[alexandria] ⚠️  realign FAILED: this clone is still on the old history. Re-clone it. Syncing is paused so the old history is never pushed.');
    return { realigned: false, reason: 'realign-failed', before };
  }

  // 4. Re-apply local docs that the new history doesn't already have, through the privacy guard.
  const reapplied = [];
  const quarantined = [];
  for (const { rel, text } of saved) {
    const abs = path.join(cwd, rel);
    if (fs.existsSync(abs) && fs.readFileSync(abs, 'utf-8') === text) continue;
    if (scanText(`${path.basename(rel, '.md')}\n${text}`).length) {
      const q = path.join(cwd, '.git', 'alexandria-quarantine', stamp, rel);
      fs.mkdirSync(path.dirname(q), { recursive: true });
      fs.writeFileSync(q, text, 'utf-8');
      quarantined.push(rel);
      continue;
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text, 'utf-8');
    reapplied.push(rel);
  }
  // Committed docs are committed again (and pushed by the caller's sync); uncommitted drafts
  // are only restored to disk, exactly as the user left them.
  const toCommit = reapplied.filter((rel) => committed.has(rel));
  if (toCommit.length) {
    await tryGit(gitExec, ['add', '--', ...toCommit], cwd);
    await tryGit(gitExec, ['commit', '-m', 'docs: re-apply local docs after upstream history rewrite', '--', ...toCommit], cwd);
  }

  const after = await tryGit(gitExec, ['rev-parse', 'HEAD'], cwd);
  Object.assign(realignState, { realigned_at: Date.now(), reapplied, quarantined, error: null });
  console.error(
    `[alexandria] realigned onto the rewritten history (${before.slice(0, 7)} → ${after.slice(0, 7)}); `
    + `re-applied ${reapplied.length} local doc(s)`
    + (quarantined.length ? `; QUARANTINED ${quarantined.length} that failed the privacy check (see .git/alexandria-quarantine/${stamp}/)` : '')
    + '.'
  );
  return { realigned: true, reapplied, quarantined, before, after };
}

module.exports = { realignIfRewritten, historyDiverged, realignState };
