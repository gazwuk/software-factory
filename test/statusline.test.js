import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { statusLine } from '../template/.claude/skills/factory/statusline.mjs';

const SCRIPT = fileURLToPath(new URL('../template/.claude/skills/factory/statusline.mjs', import.meta.url));
const NOW = Date.parse('2026-11-29T10:00:00Z');
const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const job = (id, stage, extra = {}) => ({ id, stage, round: 0, rounds: [], updatedAt: '2026-11-29T09:54:00Z', ...extra });

test('statusLine is empty when nothing is active or waiting', () => {
  assert.equal(statusLine(null), '');
  assert.equal(statusLine({ jobs: [job('001-a', 'merged'), job('002-b', 'failed')] }, { now: NOW }), '');
});

test('statusLine shows the active job, its unskipped verdicts and the jobs that need you', () => {
  const board = { jobs: [
    job('003-rate', 'review', { round: 2, rounds: [{}, { security: 'PASS', ux: 'SKIPPED', code: 'pending', ui: 'CHANGES' }] }),
    job('004-health', 'needs-human'),
  ] };
  assert.equal(statusLine(board, { now: NOW }), 'factory: 003-rate review r2 security✓ code… ui✗ · 6m │ 1 needs you (004-health)');
});

test('statusLine prefers a fresh runner step over the board time, and ignores a stale one', () => {
  const board = { jobs: [job('005-x', 'build', { round: 1 })] };
  const step = { name: 'builder', startedAt: '2026-11-29T09:58:00Z' };
  const fresh = { '005-x': { updatedAt: '2026-11-29T09:59:50Z', steps: [step] } };
  const stale = { '005-x': { updatedAt: '2026-11-29T09:50:00Z', steps: [step] } };
  assert.equal(statusLine(board, { activity: fresh, now: NOW }), 'factory: 005-x build r1 · builder 2m');
  assert.equal(statusLine(board, { activity: stale, now: NOW }), 'factory: 005-x build r1 · 6m');
});

test('the script finds the board from the stdin JSON and prints nothing without one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-status-'));
  temps.push(dir);
  mkdirSync(join(dir, 'factory'), { recursive: true });
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'factory/board.json'), JSON.stringify({ jobs: [job('006-y', 'needs-human')] }));
  const run = (input, args = []) => spawnSync(process.execPath, [SCRIPT, ...args], { input, encoding: 'utf8' });

  const r = run(JSON.stringify({ workspace: { current_dir: join(dir, 'src') } }));
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'factory: 1 needs you (006-y)\n');
  assert.equal(run('', [join(tmpdir(), 'no-such-dir-xyz')]).stdout, '');
  assert.equal(run('not json', [dir]).stdout, 'factory: 1 needs you (006-y)\n');
});
