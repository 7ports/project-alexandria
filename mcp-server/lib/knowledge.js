'use strict';

/**
 * knowledge.js — generalized read/write/list for Alexandria knowledge docs of
 * any type (guide | concept | article | reference). Markdown on disk is the
 * source-of-record; the sqlite-vec index is a derived cache kept correct on
 * every write (embed-on-write).
 *
 * Write ordering (per alexandria-sync-and-boundary-addendum.md → "Write Path"):
 *   1. compose frontmatter+body → write .md to dir(type)     (source-of-record)
 *   2. chunk → embed → upsert into the local index           (read surface now correct)
 *   3. enqueue syncCommitAndPush(relPath, ...)               (async git sync)
 * Step 2 precedes step 3 deliberately: a failed push never costs the local read
 * surface — the doc is visible/queryable locally and propagates on the next sync.
 *
 * CommonJS (see lib/package.json "type":"commonjs"); loaded from the ESM
 * index.js via createRequire.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { parseFrontmatter } = require('./frontmatter');
const { chunk } = require('./chunker');
const { embedPassage } = require('./embedder');
const { upsertDoc } = require('./index-store');
const { syncCommitAndPush } = require('./git-sync');
const { assertPublishable } = require('./privacy-guard');
const {
  REPO_ROOT,
  TYPE_DIRS,
  CONTENT_DIRS,
  dirForType,
  listContentFiles,
} = require('./content');

// Kept in sync with reindex.js / the frontmatter `embedding_version` default.
const EMBEDDING_VERSION = 1;

function sha256(text) {
  return crypto.createHash('sha256').update(String(text == null ? '' : text)).digest('hex');
}

/** Render a single YAML scalar, quoting only when the minimal parser needs it. */
function yamlScalar(v) {
  if (typeof v === 'number') return String(v);
  const s = String(v == null ? '' : v);
  if (s === '') return '""';
  // Quote when the value could be mis-parsed (colons, brackets, commas, quotes,
  // leading/trailing whitespace, or YAML null-ish tokens). JSON quoting is a
  // safe superset that the frontmatter parser's stripQuotes() reverses.
  if (/[:#[\]{}",]|^\s|\s$/.test(s) || /^(null|~|true|false)$/i.test(s)) {
    return JSON.stringify(s);
  }
  return s;
}

/**
 * Compose YAML frontmatter (flat meta) + body into a markdown file string.
 * Emits keys in the canonical schema order, then any extra keys.
 */
function composeFrontmatter(meta, body) {
  const lines = ['---'];
  const emit = (k, v) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) {
      if (v.length === 0) {
        lines.push(`${k}: []`);
        return;
      }
      lines.push(`${k}:`);
      for (const item of v) lines.push(`  - ${yamlScalar(item)}`);
    } else {
      lines.push(`${k}: ${yamlScalar(v)}`);
    }
  };

  const order = [
    'id', 'type', 'title', 'summary', 'tags', 'status',
    'created', 'updated', 'source_urls', 'supersedes', 'embedding_version',
  ];
  const seen = new Set();
  for (const k of order) {
    if (Object.prototype.hasOwnProperty.call(meta, k)) {
      emit(k, meta[k]);
      seen.add(k);
    }
  }
  for (const k of Object.keys(meta)) {
    if (!seen.has(k)) emit(k, meta[k]);
  }
  lines.push('---');

  const b = String(body == null ? '' : body).replace(/^\n+/, '');
  return `${lines.join('\n')}\n\n${b}${b.endsWith('\n') ? '' : '\n'}`;
}

/**
 * Create/update a knowledge doc: compose+write markdown, embed-on-write into the
 * index, then enqueue an async git sync (unless noGit).
 *
 * @param {{ name: string, type?: string, content: string, metadata?: object }} input
 * @param {{ store?: object, noGit?: boolean, embedPassage?: (text: string) => Promise<number[]> }} [opts]
 * @returns {Promise<{ path: string, chunks: number, indexed: (boolean|null),
 *   embed_error?: string, committed: boolean, pushed: boolean, branch?: string,
 *   remote?: string, reason?: string, sync_conflict: boolean, error?: string }>}
 *   `indexed`: true when embed-on-write completed, false when it threw (doc is on
 *   disk but ABSENT from the index), null when indexing was not attempted (no
 *   store). `embed_error` carries the original throw message on failure so the
 *   caller can report the doc is saved-but-not-searchable — never a silent 0.
 */
async function writeKnowledge(input, opts = {}) {
  const { name, content, metadata } = input || {};
  const type = (input && input.type) || 'guide';
  const { store = null, noGit = false } = opts;
  // Injectable embed fn (defaults to the real pipeline) — lets tests exercise the
  // environment-specific throw the desktop host hits without a live model load.
  const embed = opts.embedPassage || embedPassage;

  if (!name) throw new Error('writeKnowledge: name (slug) is required');

  const dir = dirForType(type);
  const absDir = path.resolve(REPO_ROOT, dir);
  const relPath = `${dir}/${name}.md`;
  const absPath = path.join(absDir, `${name}.md`);

  // Build frontmatter meta from EXISTING frontmatter + caller metadata + enforced id/type.
  //
  // Merging with what is already on disk is load-bearing, not a nicety. This is the single write
  // path for every tool, and `update_guide` supplies no metadata at all — composing from scratch
  // therefore destroyed title/summary/tags on every edit, and `title` silently became the slug.
  // The damage is invisible until someone runs list_guides and finds `coplay-unity-mcp` where a
  // real title used to be. Caller metadata still wins field-by-field, so partial updates work.
  let existingMeta = {};
  if (fs.existsSync(absPath)) {
    try {
      const parsed = parseFrontmatter(fs.readFileSync(absPath, 'utf-8'), `${name}.md`);
      existingMeta = (parsed && parsed.meta) || {};
    } catch {
      // Unparseable frontmatter: fall back to caller metadata rather than fail the write.
    }
  }

  const meta = Object.assign({}, existingMeta, metadata || {});
  meta.id = name;
  meta.type = type;
  if (!meta.title) meta.title = name;
  if (meta.embedding_version == null) meta.embedding_version = EMBEDDING_VERSION;

  const body = String(content == null ? '' : content);
  const existed = fs.existsSync(absPath);

  // 0. Privacy gate. Alexandria is a public repo and every write is committed and pushed, so
  //    the content contract is ENFORCED here, on the one write path every tool uses: the slug,
  //    frontmatter and body are scanned for personal or private details before anything touches
  //    disk. Throws PrivacyError (nothing written) listing each finding and how to genericise it.
  const composed = composeFrontmatter(meta, body);
  assertPublishable(name + '\n' + composed, relPath, opts.privacy);

  // 1. Source-of-record on disk.
  fs.mkdirSync(absDir, { recursive: true });
  fs.writeFileSync(absPath, composed, 'utf-8');

  // 2. Embed-on-write: keep the local read surface correct immediately.
  //    `indexed` is the honesty flag: null = not attempted (no store), true =
  //    completed, false = threw. On failure we do NOT block the write (the
  //    markdown is the source-of-record and git sync below still runs) but we DO
  //    keep the error so the caller learns the doc is on disk yet unsearchable —
  //    the same silent-durability class fixed on the git path in 4ecdd84. A
  //    swallowed embed throw previously returned chunks:0 as an unqualified
  //    success, dropping ~19% of the corpus out of search while reporting OK.
  let chunksCount = 0;
  let indexed = null;
  let embedError;
  if (store) {
    indexed = false;
    try {
      const contentHash = sha256(body);
      const chunks = chunk({ meta, body });
      const embeddings = [];
      for (const c of chunks) {
        embeddings.push(await embed(c.text));
      }
      const upsertChunks = chunks.map((c) => ({
        heading_path: c.heading_path,
        chunk_index: c.chunk_index,
        text: c.text,
        content_hash: sha256(c.text),
      }));
      upsertDoc(store, {
        meta: {
          id: meta.id,
          type: meta.type,
          title: meta.title,
          updated: meta.updated != null ? meta.updated : null,
          path: relPath,
          content_hash: contentHash,
          embedding_version: meta.embedding_version,
        },
        chunks: upsertChunks,
        embeddings,
      });
      chunksCount = upsertChunks.length;
      indexed = true;
    } catch (err) {
      // Do NOT downgrade to a stderr line and return success: the index cache is
      // now stale for this doc. Keep the ORIGINAL message and let the caller
      // report saved-but-not-searchable. A reindex/self-heal reconciles later.
      embedError = err && err.message ? err.message : String(err);
      console.error(`[alexandria] embed-on-write failed for ${relPath}: ${embedError}`);
    }
  }

  // 3. Git sync (stage → commit → rebase-onto-remote → push, under the per-tree
  //    lock). We AWAIT so the returned value reflects what ACTUALLY reached the
  //    remote. The previous fire-and-forget path reported committed:true before
  //    the sync had even been attempted and swallowed every failure into a
  //    console.error the caller never saw — the single point where durability
  //    truth was lost. Latency is bounded by git-sync.js's retry/backoff budget,
  //    which is acceptable for a write tool that must not lie about durability.
  let sync = { committed: false, pushed: false, reason: 'skipped-no-git' };
  if (!noGit) {
    const verb = existed ? 'update' : 'create';
    const message = `docs(${type}): ${verb} ${name}`;
    try {
      sync = await syncCommitAndPush(relPath, message, {});
    } catch (err) {
      console.error(`[alexandria] syncCommitAndPush error: ${err.message}`);
      sync = { committed: false, pushed: false, reason: 'sync-threw', error: err.message };
    }
  }

  return {
    path: relPath,
    chunks: chunksCount,
    indexed,
    embed_error: embedError,
    committed: !!sync.committed,
    pushed: !!sync.pushed,
    branch: sync.branch,
    remote: sync.remote,
    reason: sync.reason,
    sync_conflict: !!sync.sync_conflict,
    error: sync.error,
  };
}

/**
 * Read the full markdown of a doc directly from disk (the rare full-text
 * fallback). `raw:true` strips frontmatter. Returns null if not found.
 *
 * @param {{ id?: string, name?: string, type?: string, raw?: boolean }} input
 * @returns {Promise<string|null>}
 */
async function readKnowledge(input = {}) {
  const slug = input.id || input.name;
  const { type, raw = false } = input;
  if (!slug) throw new Error('readKnowledge: id or name is required');

  const dirs = type ? [dirForType(type)] : CONTENT_DIRS;
  for (const dir of dirs) {
    const absPath = path.resolve(REPO_ROOT, dir, `${slug}.md`);
    if (fs.existsSync(absPath)) {
      const text = fs.readFileSync(absPath, 'utf-8');
      if (raw) {
        return parseFrontmatter(text, `${slug}.md`).body;
      }
      return text;
    }
  }
  return null;
}

/**
 * List docs across content dirs (or one type). Returns one formatted line per
 * doc: `slug — title [type]`.
 *
 * @param {{ type?: string }} [input]
 * @returns {string[]}
 */
function listKnowledge(input = {}) {
  const { type } = input;
  const dirs = type ? [dirForType(type)] : CONTENT_DIRS;
  const out = [];
  for (const f of listContentFiles({ contentDirs: dirs })) {
    let title = f.slug;
    try {
      const { meta } = parseFrontmatter(fs.readFileSync(f.absPath, 'utf-8'), f.filename);
      title = meta.title || f.slug;
    } catch {
      /* fall back to the slug */
    }
    // Directory placement wins over frontmatter `type` (see content.js).
    out.push(`${f.slug} — ${title} [${f.type}]`);
  }
  return out;
}

module.exports = {
  writeKnowledge,
  readKnowledge,
  listKnowledge,
  composeFrontmatter,
  CONTENT_DIRS,
  TYPE_DIRS,
};
