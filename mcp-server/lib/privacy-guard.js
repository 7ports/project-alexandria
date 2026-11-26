'use strict';
/**
 * privacy-guard.js — refuse to publish personal or private details into Alexandria.
 *
 * Alexandria is a PUBLIC repository and every write is committed and pushed. The content
 * contract ("record only general knowledge; genericise names, paths, hosts, secrets") used to
 * be advisory, and advisory was not enough: agents wrote the owner's name, OS username, home
 * paths, personal domain and private project names into guides, usually as provenance lines
 * ("Discovered in <project>", "Used in <project>"). This module makes the contract enforced.
 *
 * Two layers:
 *   1. Generic patterns, safe to run anywhere (CI included): home-directory paths carrying a
 *      real username, email addresses, public IPs in host context, credentials and tokens,
 *      AWS account IDs in ARNs, connection strings with passwords.
 *   2. Personal terms, derived on the machine that runs the server and NEVER written to the
 *      repo: OS username, hostname, git identity, names of sibling git repos (the user's other
 *      projects) and their parent folder, plus a human-maintained deny list in
 *      ~/.alexandria/deny-terms.txt and $ALEXANDRIA_DENY_TERMS.
 *
 * False positives are resolved by a HUMAN adding the term to ~/.alexandria/allow-terms.txt
 * (or $ALEXANDRIA_ALLOW_TERMS). There is deliberately no per-call override argument: an agent
 * that hits the guard must genericise, not bypass.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CONFIG_DIR = process.env.ALEXANDRIA_CONFIG_DIR || path.join(os.homedir(), '.alexandria');

// Names that stand in for "some user" in docs. A home path with one of these is a placeholder.
const PLACEHOLDER_USERS = new Set([
  'you', 'me', 'user', 'username', 'user-name', 'your-user', 'youruser', 'yourname', 'your-name',
  'your_username', 'yourusername', 'name', 'runner', 'ubuntu', 'ec2-user', 'node', 'root',
  'admin', 'administrator', 'default', 'public', 'all users', 'jdoe', 'john', 'jane', 'alice',
  'bob', 'example', 'dev', 'developer', 'app', 'vagrant', 'pi', 'docker', 'git', 'www-data',
  'nobody', 'someone', 'me.', 'x', 'foo', 'runneradmin', 'appveyor', 'travis', 'codespace',
  'vscode', 'agent', 'claude', 'voltron', 'linuxbrew', 'shared', 'local', 'library',
]);

// Folder names too generic to treat as private when they hold the clone.
const GENERIC_DIRS = new Set([
  'repos', 'repo', 'src', 'code', 'projects', 'project', 'dev', 'git', 'github', 'documents',
  'desktop', 'home', 'work', 'workspace', 'workspaces', 'sources', 'source', 'apps', 'tmp',
  'temp', 'opt', 'srv', 'users', 'downloads', 'onedrive', 'dropbox', 'gitlab', 'bitbucket',
]);

const ALLOWED_EMAIL_DOMAINS = [
  /(^|\.)example\.(com|org|net|local)$/i, /\.example$/i, /\.invalid$/i, /\.test$/i,
  /^localhost$/i, /^users\.noreply\.github\.com$/i, /^github\.com$/i, /^anthropic\.com$/i,
  /(your|example|domain|company|acme|placeholder)/i,
];

const SECRET_PATTERNS = [
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g],
  ['GitHub token', /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g],
  ['API key', /\bsk-(?:ant-|proj-|live-)?[A-Za-z0-9_-]{24,}\b/g],
  ['Stripe key', /\b[sr]k_live_[A-Za-z0-9]{16,}\b/g],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['private key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
];

function looksPlaceholder(s) {
  return /x{5,}|\*{3,}|your|example|placeholder|redacted|changeme|dummy|<|\$\{|\.\.\./i.test(s)
    || /^(.)\1+$/.test(s);
}

function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function isPublicIPv4(parts) {
  const [a, b, c] = parts;
  if (parts.some((p) => p > 255)) return false;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 192 && b === 0 && c === 2) return false; // TEST-NET-1
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if ((a === 1 && b === 1 && c === 1) || (a === 8 && b === 8)) return false; // well-known DNS
  return true;
}

// ---------------------------------------------------------------- personal terms (local only)

function readList(file) {
  try {
    return fs.readFileSync(file, 'utf-8').split(/\r?\n/).map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
  } catch {
    return [];
  }
}

function envList(name) {
  return String(process.env[name] || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function git(args, cwd) {
  try {
    return execFileSync(process.env.ALEXANDRIA_GIT_BIN || 'git', args, {
      cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000,
    }).trim();
  } catch {
    return '';
  }
}

/**
 * Collect personal terms for THIS machine. Returns [{ term, source, re? }].
 * Nothing here is ever written anywhere; it only lives in memory.
 */
function derivePersonalTerms({ repoRoot = REPO_ROOT, configDir = CONFIG_DIR } = {}) {
  const terms = [];
  const add = (term, source) => {
    const t = String(term || '').trim();
    if (t.length >= 3) terms.push({ term: t, source });
  };

  let username = '';
  try { username = os.userInfo().username; } catch { /* no passwd entry */ }
  if (username && !PLACEHOLDER_USERS.has(username.toLowerCase())) add(username, 'OS username');
  const host = os.hostname();
  if (host && !/^(localhost|runner|.*\.local)$/i.test(host) && !/^[0-9a-f]{12}$/i.test(host)) add(host, 'hostname');

  // The repo owner's handle is public by definition (it is in every URL to this repo), so it is
  // exempt; everything else in the git identity is personal.
  const origin = git(['config', '--get', 'remote.origin.url'], repoRoot);
  const owner = (origin.match(/github\.com[:/]([^/]+)\//i) || [])[1] || '';
  for (const scope of ['--global', '--local']) {
    const name = git(['config', scope, '--get', 'user.name'], repoRoot);
    const email = git(['config', scope, '--get', 'user.email'], repoRoot);
    for (const word of name.split(/\s+/)) {
      if (word.length >= 3 && word.toLowerCase() !== owner.toLowerCase()) add(word, 'git user.name');
    }
    if (email && !/users\.noreply\.github\.com$/i.test(email)) {
      add(email, 'git user.email');
      const local = email.split('@')[0];
      if (local.length >= 5) add(local, 'git user.email');
    }
  }

  // Sibling git repositories are the user's other projects; the folder holding them can be
  // personal too. Only repos (with .git) count, so plain folders like "scripts" don't.
  const parent = path.dirname(repoRoot);
  const self = path.basename(repoRoot).toLowerCase();
  try {
    for (const d of fs.readdirSync(parent, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.toLowerCase() === self || d.name.length < 5) continue;
      if (fs.existsSync(path.join(parent, d.name, '.git'))) add(d.name, 'sibling repository');
    }
  } catch { /* unreadable parent */ }
  const parentName = path.basename(parent);
  if (parentName && !GENERIC_DIRS.has(parentName.toLowerCase())) add(parentName, 'folder holding the clone');

  for (const t of readList(path.join(configDir, 'deny-terms.txt'))) add(t, 'deny list');
  for (const t of envList('ALEXANDRIA_DENY_TERMS')) add(t, 'deny list');

  const allow = new Set(
    [...readList(path.join(configDir, 'allow-terms.txt')), ...envList('ALEXANDRIA_ALLOW_TERMS')]
      .map((s) => s.toLowerCase())
  );
  if (owner) {
    allow.add(owner.toLowerCase());
    allow.add(`${owner.toLowerCase()}.github.io`);
  }
  const seen = new Set();
  return terms.filter(({ term }) => {
    const k = term.toLowerCase();
    if (allow.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function termRegex(term) {
  if (term.startsWith('re:')) return new RegExp(term.slice(3), 'gi');
  // "project-atlas" also matches "Project Atlas", "project_atlas" and "projectatlas".
  const body = term.split(/[-_ ]+/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[-_ ]?');
  return new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, 'gi');
}

let cachedTerms = null;
function personalTerms() {
  if (!cachedTerms) cachedTerms = derivePersonalTerms();
  return cachedTerms;
}

// ---------------------------------------------------------------- scan

/**
 * Scan text for personal or private details.
 * @param {string} text
 * @param {{ terms?: Array<{term: string, source: string}>, local?: boolean }} [opts]
 *   local=false skips machine-derived terms (use in CI, where the "user" is a runner).
 * @returns {Array<{ category: string, match: string, line: number, fix: string }>}
 */
function scanText(text, opts = {}) {
  const s = String(text == null ? '' : text);
  const out = [];
  const push = (category, match, index, fix) => out.push({ category, match, line: lineOf(s, index), fix });

  // Home directories with a real username.
  const home = /(?:[A-Za-z]:(?:\\\\|\\|\/)+Users(?:\\\\|\\|\/)+|\/home\/|\/Users\/)([^\\/\s"'`<>$%{}()[\]:;,*|?]+)/g;
  for (let m; (m = home.exec(s));) {
    const user = m[1].replace(/\.+$/, '');
    if (!user || PLACEHOLDER_USERS.has(user.toLowerCase()) || /^\.{2,}$|^<|^%|^\$/.test(user)) continue;
    push('home-directory path with a username', m[0], m.index, 'use ~/..., %USERPROFILE%\\..., or <path/to/...>');
  }

  // Email addresses on real domains.
  const email = /(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g;
  for (let m; (m = email.exec(s));) {
    const [all, local, domain] = m;
    if (/^(git|noreply|no-reply)$/i.test(local)) continue;
    if (ALLOWED_EMAIL_DOMAINS.some((re) => re.test(domain))) continue;
    if (/\.(js|ts|json|md|py|png|svg|css|html)$/i.test(domain)) continue; // pkg@1.2.3/file.js style
    push('email address', all, m.index, 'use you@example.com');
  }

  // Public IPv4 addresses, only in a host/address context so version numbers don't trip it.
  const ip = /(?<![\w.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\w.])/g;
  for (let m; (m = ip.exec(s));) {
    const parts = m.slice(1, 5).map(Number);
    if (!isPublicIPv4(parts)) continue;
    const before = s.slice(Math.max(0, m.index - 30), m.index);
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 4);
    const hostContext = /(:\/\/|@)$/.test(before) || /^(:\d|\/\d)/.test(after)
      || /\b(host(name)?|ip|address|server|ssh|connect|endpoint|instance|nameserver|ping|curl)\b[^\n]{0,25}$/i.test(before);
    if (hostContext) push('public IP address', m[0], m.index, 'use <host> or 203.0.113.10 (documentation range)');
  }

  for (const [label, re] of SECRET_PATTERNS) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(s));) {
      if (looksPlaceholder(m[0])) continue;
      push(`credential (${label})`, m[0].slice(0, 12) + '…', m.index, 'use <API_KEY> / <TOKEN>');
    }
  }
  const assign = /\b(api[_-]?key|secret|token|password|passwd|pwd|auth)["']?\s*[:=]\s*["']?([A-Za-z0-9/+_\-]{20,})/gi;
  for (let m; (m = assign.exec(s));) {
    const v = m[2];
    if (looksPlaceholder(v) || !/[A-Za-z]/.test(v) || !/\d/.test(v)) continue;
    push('credential value', `${m[1]}=${v.slice(0, 6)}…`, m.index, 'use <API_KEY> / <TOKEN>');
  }
  const conn = /\b[a-z][a-z0-9+.-]*:\/\/([^\s:/@'"]+):([^\s@/'"]{3,})@/gi;
  for (let m; (m = conn.exec(s));) {
    if (looksPlaceholder(m[2]) || /^(pass(word)?|secret|pwd|token)$/i.test(m[2])) continue;
    push('password in a connection string', m[0].replace(m[2], '***'), m.index, 'use <user>:<password>@<host>');
  }
  const arn = /arn:aws[\w-]*:[\w-]+:[\w-]*:(\d{12}):/g;
  for (let m; (m = arn.exec(s));) {
    if (/^(123456789012|000000000000|111122223333|111111111111)$/.test(m[1])) continue;
    push('AWS account ID', m[1], m.index, 'use 123456789012');
  }

  if (opts.local !== false) {
    for (const { term, source } of opts.terms || personalTerms()) {
      const re = termRegex(term);
      for (let m; (m = re.exec(s));) {
        push(`personal term (${source})`, m[0], m.index, 'remove it or use a placeholder such as <your-project> / Alice');
      }
    }
  }
  return out;
}

class PrivacyError extends Error {
  constructor(findings, label) {
    const shown = findings.slice(0, 12).map((f) => `  - line ${f.line}: ${f.category}: "${f.match}" → ${f.fix}`);
    if (findings.length > shown.length) shown.push(`  - …and ${findings.length - shown.length} more`);
    super(
      `REFUSED: ${label} contains personal or private details, and Alexandria is a public repository.\n`
      + `${shown.join('\n')}\n`
      + 'Nothing was written. Rewrite the content with generic placeholders and call again. '
      + 'Drop provenance lines entirely ("Discovered in <project>", "Used in <project>", "Last updated: … — <project>"). '
      + 'Do not disguise a term (spacing, spelling, homoglyphs) to get past this check. '
      + 'If the detail is essential it belongs in the project\'s own CLAUDE.md, not here. '
      + 'Only the human user may allow a term (~/.alexandria/allow-terms.txt); do not edit that file yourself.'
    );
    this.name = 'PrivacyError';
    this.findings = findings;
  }
}

/** Throw PrivacyError if `text` is not publishable. */
function assertPublishable(text, label = 'this content', opts = {}) {
  const findings = scanText(text, opts);
  if (findings.length) throw new PrivacyError(findings, label);
}

function _resetCache() { cachedTerms = null; }

module.exports = {
  scanText, assertPublishable, derivePersonalTerms, termRegex, PrivacyError,
  PLACEHOLDER_USERS, _resetCache,
};
