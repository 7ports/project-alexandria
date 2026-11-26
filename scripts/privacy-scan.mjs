#!/usr/bin/env node
/**
 * privacy-scan.mjs — fail if any tracked file contains personal or private details.
 *
 * Alexandria is a public repo. The MCP server refuses such writes (mcp-server/lib/privacy-guard.js),
 * but files edited by hand bypass the server, so this scans the whole tracked tree with the same
 * rules. It's the backstop in CI and in scripts/sync-docs.sh.
 *
 *   node scripts/privacy-scan.mjs            # generic patterns + this machine's personal terms
 *   node scripts/privacy-scan.mjs --generic  # generic patterns only (CI: the runner's identity
 *                                            # is not the author's, so local terms are meaningless)
 *
 * Exits 1 when anything is found. Personal terms are derived in memory and never printed in
 * full to CI logs, because the generic mode never derives them.
 */

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { scanText } = require(path.join(ROOT, 'mcp-server/lib/privacy-guard.js'));

const generic = process.argv.includes('--generic');

// Generated or binary files are skipped: docs/data is derived from the content that IS scanned,
// and the published copies under docs/<type>/ are byte-copies of the scanned sources.
const SKIP = [
  /(^|\/)package-lock\.json$/, /\.(bin|png|jpg|jpeg|gif|ico|webp|woff2?|ttf|zip|pdf)$/i,
  /^docs\/data\//, /^docs\/(guides|concepts|articles|references)\/.+\.md$/,
  // The guard's own tests build fixtures that are meant to trip it.
  /^mcp-server\/test\/privacy-guard\.test\.js$/,
  // Local agent-runtime state (Voltron analyses, logs); not published content.
  /^\.voltron\//,
];

// Tracked files plus untracked-but-not-ignored ones: a new file is exactly what a pre-commit scan
// must see (the guard's own source once leaked through a scan that only read tracked files).
// --generic (CI) sees a fresh checkout, where the two sets are the same.
const lsArgs = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
const files = execFileSync('git', lsArgs, { cwd: ROOT, encoding: 'utf-8' })
  .split('\0').filter((f) => f && !SKIP.some((re) => re.test(f)));

let total = 0;
for (const f of files) {
  let text;
  try { text = fs.readFileSync(path.join(ROOT, f), 'utf-8'); } catch { continue; }
  if (text.includes('\u0000')) continue; // binary
  const findings = scanText(text, { local: !generic });
  for (const x of findings) {
    console.log(`${f}:${x.line}: ${x.category}: "${x.match}" -> ${x.fix}`);
    total++;
  }
}

if (total) {
  console.error(`\nprivacy-scan: ${total} finding(s) in tracked files. Alexandria is public: genericise before committing.`);
  process.exit(1);
}
console.log(`privacy-scan: ${files.length} files clean${generic ? ' (generic patterns only)' : ''}.`);
