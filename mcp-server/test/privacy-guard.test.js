import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { require, rmFile } from './helpers.js';

const { scanText, derivePersonalTerms, PrivacyError } = require('../lib/privacy-guard.js');
const { writeKnowledge } = require('../lib/knowledge.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
// Fixtures are assembled from pieces so this file never contains a literal secret, address or
// path that other scanners (or GitHub push protection) would flag.
const BS = '\\';
const generic = (text) => scanText(text, { terms: [] });
const cats = (text, opts) => scanText(text, opts || { terms: [] }).map((f) => f.category);

const cleanup = [];
afterEach(() => {
  while (cleanup.length) {
    try { cleanup.pop()(); } catch { /* best-effort */ }
  }
});

describe('privacy guard: generic patterns', () => {
  it('passes ordinary technical writing', () => {
    const doc = [
      '# Node on Windows',
      'Run `npm install` in `~/project/mcp-server` or `%USERPROFILE%' + BS + 'project`.',
      'Paths like `C:' + BS + 'Users' + BS + '<you>' + BS + 'repo` and `/home/<user>/repo` are placeholders.',
      'R 4.2.8.1 and Node 22.11.0 are versions, not addresses. Bind to 0.0.0.0 or 127.0.0.1.',
      'Email you@example.com; clone git@github.com:owner/repo.git; see 203.0.113.10 for docs.',
      'Use arn:aws:iam::123456789012:role/x and sk-ant-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx as placeholders.',
      'postgres://user:<password>@db:5432/app',
    ].join('\n');
    expect(generic(doc)).toEqual([]);
  });

  it('flags home directories that carry a real username, in every OS form', () => {
    expect(cats('C:' + BS + 'Users' + BS + 'zedq' + BS + 'repo')).toContain('home-directory path with a username');
    expect(cats('C:/Users/zedq/repo')).toContain('home-directory path with a username');
    expect(cats('"C:' + BS + BS + 'Users' + BS + BS + 'zedq' + BS + BS + 'x"')).toContain('home-directory path with a username');
    expect(cats('/home/zedq/.ssh/key')).toContain('home-directory path with a username');
    expect(cats('/Users/zedq/Library')).toContain('home-directory path with a username');
    expect(cats('/home/ubuntu/app and /home/runner/work')).toEqual([]);
  });

  it('flags real email addresses but not placeholders or git remotes', () => {
    expect(cats('mail ' + 'zed.q' + '@' + 'gmail.com')).toEqual(['email address']);
    expect(cats('voltron@example.local, noreply@anthropic.com, 1+me@users.noreply.github.com')).toEqual([]);
  });

  it('flags public IPs only in a host context', () => {
    expect(cats('ssh ubuntu@' + '52.14.9.1')).toContain('public IP address');
    expect(cats('http://' + '52.14.9.1' + ':8080/')).toContain('public IP address');
    expect(cats('bumped from 52.14.9.1 to 52.14.9.2 of the library')).toEqual([]);
    expect(cats('host 10.0.0.5 and server 192.168.1.20')).toEqual([]);
  });

  it('flags credentials, passwords in URLs and AWS account IDs', () => {
    expect(cats('key ' + 'AKIA' + 'QW3RTY7UIOP2ASDF')).toContain('credential (AWS access key)');
    expect(cats('token ' + 'ghp_' + 'a1B2'.repeat(9))).toContain('credential (GitHub token)');
    expect(cats('-----BEGIN ' + 'RSA PRIVATE KEY-----')).toContain('credential (private key)');
    expect(cats('API_KEY=' + 'f3a9c1d27b'.repeat(3))).toContain('credential value');
    expect(cats('postgres://admin:' + 'hunter2pass' + '@db.internal/app')).toContain('password in a connection string');
    expect(cats('arn:aws:iam::' + '493817264051' + ':role/deploy')).toContain('AWS account ID');
  });

  it('reports line numbers', () => {
    const [f] = generic('one\ntwo\n/home/' + 'zedq' + '/x\n');
    expect(f.line).toBe(3);
  });
});

describe('privacy guard: personal terms', () => {
  const terms = [{ term: 'project-atlas', source: 'test' }, { term: 're:\\bwidget\\d{3}\\b', source: 'test' }];

  it('matches a term across hyphen, underscore, space and case variants', () => {
    for (const t of ['project-atlas', 'Project Atlas', 'PROJECT_ATLAS', 'projectatlas']) {
      expect(scanText(`see ${t} for more`, { terms }).length).toBe(1);
    }
  });

  it('respects word boundaries and supports regex terms', () => {
    expect(scanText('atlas alone, myproject-atlasx', { terms })).toEqual([]);
    expect(scanText('widget123 shipped', { terms }).length).toBe(1);
  });

  it('local:false skips personal terms (CI mode)', () => {
    expect(scanText('Project Atlas', { terms, local: false })).toEqual([]);
  });

  it('derives sibling repositories and honours the human allow list', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-pg-'));
    cleanup.push(() => fs.rmSync(base, { recursive: true, force: true }));
    const parent = path.join(base, 'secretstash');
    for (const d of ['knowledge-clone', 'project-atlas', 'project-orion', 'tiny', 'plainfolder']) {
      fs.mkdirSync(path.join(parent, d), { recursive: true });
    }
    for (const d of ['project-atlas', 'project-orion', 'tiny']) fs.mkdirSync(path.join(parent, d, '.git'));
    const configDir = path.join(base, 'cfg');
    fs.mkdirSync(configDir);
    fs.writeFileSync(path.join(configDir, 'allow-terms.txt'), '# comment\nProject-Orion\n');
    fs.writeFileSync(path.join(configDir, 'deny-terms.txt'), 'codename-zephyr\n');

    const got = derivePersonalTerms({ repoRoot: path.join(parent, 'knowledge-clone'), configDir });
    const by = (src) => got.filter((t) => t.source === src).map((t) => t.term);
    expect(by('sibling repository')).toEqual(['project-atlas']); // orion allowed, tiny too short, plain folder not a repo
    expect(by('folder holding the clone')).toEqual(['secretstash']);
    expect(by('deny list')).toEqual(['codename-zephyr']);
  });
});

describe('writeKnowledge refuses private content', () => {
  it('throws PrivacyError and writes nothing', async () => {
    const slug = `__vitest_privacy_${process.pid}`;
    const absPath = path.join(REPO_ROOT, 'guides', `${slug}.md`);
    cleanup.push(() => rmFile(absPath));

    const content = '# Setup\n\nDiscovered while building Project Atlas.\nClone into `/home/' + 'zedq' + '/repos`.\n';
    const err = await writeKnowledge(
      { name: slug, type: 'guide', content },
      { noGit: true, privacy: { terms: [{ term: 'project-atlas', source: 'test' }] } }
    ).catch((e) => e);

    expect(err).toBeInstanceOf(PrivacyError);
    expect(err.message).toMatch(/^REFUSED: guides\/__vitest_privacy_\d+\.md contains personal or private details/);
    expect(err.message).toContain('home-directory path with a username');
    expect(err.message).toContain('personal term (test)');
    expect(err.message).toMatch(/Do not disguise a term/);
    expect(fs.existsSync(absPath)).toBe(false);
  });

  it('scans frontmatter metadata, not just the body', async () => {
    const slug = `__vitest_privacy_meta_${process.pid}`;
    cleanup.push(() => rmFile(path.join(REPO_ROOT, 'guides', `${slug}.md`)));
    const err = await writeKnowledge(
      { name: slug, type: 'guide', content: '# Clean body', metadata: { summary: 'Used in Project Atlas' } },
      { noGit: true, privacy: { terms: [{ term: 'project-atlas', source: 'test' }] } }
    ).catch((e) => e);
    expect(err).toBeInstanceOf(PrivacyError);
  });

  it('allows clean content through', async () => {
    const slug = `__vitest_privacy_ok_${process.pid}`;
    const absPath = path.join(REPO_ROOT, 'guides', `${slug}.md`);
    cleanup.push(() => rmFile(absPath));
    const r = await writeKnowledge(
      { name: slug, type: 'guide', content: '# Clean\n\nRun `npm install` in `~/<your-project>`.' },
      { noGit: true, privacy: { terms: [] } }
    );
    expect(r.path).toContain(slug);
    expect(fs.existsSync(absPath)).toBe(true);
  });
});
