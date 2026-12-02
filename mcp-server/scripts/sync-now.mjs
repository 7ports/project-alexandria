#!/usr/bin/env node
/**
 * sync-now.mjs — pull the shared knowledge base now, following an upstream history rewrite.
 *
 *   npm run sync-now          (from mcp-server/)
 *
 * The server does this by itself (shortly after boot, on stale reads, and before every push),
 * so this is for a manual nudge, or to check what happened. It fetches origin, and if the
 * upstream history was rewritten it moves this clone onto the new history in place, carrying
 * local docs across through the privacy guard (see lib/history-realign.js). Reindexing happens
 * on the next server start.
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { refreshFromRemote } = require('../lib/refresh.js');
const { realignState } = require('../lib/history-realign.js');

const res = await refreshFromRemote({});
console.log(`sync: ${res.ok ? 'ok' : 'FAILED'} (${res.reason || 'updated'})`);
if (res.reason === 'realigned') {
  console.log(`  upstream history was rewritten; this clone now follows it.`);
  console.log(`  re-applied: ${realignState.reapplied.join(', ') || 'none'}`);
  if (realignState.quarantined.length) {
    console.log(`  QUARANTINED (failed the privacy check, under .git/alexandria-quarantine/): ${realignState.quarantined.join(', ')}`);
  }
}
if (res.reason === 'realign-failed') {
  console.log('  could not move onto the rewritten history; re-clone this repository.');
}
process.exit(res.ok ? 0 : 1);
