// Prints a one-line summary of the factory board, for a harness's status line.
//
//   node .claude/skills/factory/statusline.mjs [repo-root]
//
// Harness-neutral: it reads factory/board.json and factory/activity/ and prints text.
// The root comes from the argument, else the `workspace.current_dir` / `cwd` of a JSON
// object on stdin (what Claude Code's statusLine command is handed), else the cwd.
// Prints nothing when there's no board or nothing worth showing. Never fails loudly:
// a status line that errors is worse than an empty one.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ACTIVE = ['spec', 'build', 'review', 'approval'];
const ACTIVITY_STALE_MS = 60_000;
const MARK = { PASS: '✓', CHANGES: '✗', pending: '…', SKIPPED: '·' };

export function since(iso, now = Date.now()) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(s)) return '';
  return s >= 3600 ? `${Math.floor(s / 3600)}h${Math.round((s % 3600) / 60)}m` : s >= 60 ? `${Math.round(s / 60)}m` : `${s}s`;
}

/** The status line for a board; '' when nothing is active or waiting. */
export function statusLine(board, { activity = {}, now = Date.now() } = {}) {
  const jobs = Array.isArray(board?.jobs) ? board.jobs : [];
  const active = jobs.filter((j) => ACTIVE.includes(j.stage));
  const human = jobs.filter((j) => j.stage === 'needs-human');
  if (!active.length && !human.length) return '';

  const parts = active.map((job) => {
    let text = `${job.id} ${job.stage}`;
    if (job.round > 0) text += ` r${job.round}`;
    const verdicts = job.stage === 'review' ? job.rounds?.[job.round - 1] : null;
    if (verdicts) {
      const chips = Object.entries(verdicts).filter(([, v]) => v !== 'SKIPPED')
        .map(([name, v]) => `${name}${MARK[v] ?? '?'}`);
      if (chips.length) text += ` ${chips.join(' ')}`;
    }
    const a = activity[job.id];
    const step = a && now - (Date.parse(a.updatedAt) || 0) <= ACTIVITY_STALE_MS ? a.steps?.[0] : null;
    text += step ? ` · ${step.name} ${since(step.startedAt, now)}` : job.updatedAt ? ` · ${since(job.updatedAt, now)}` : '';
    return text;
  });
  if (human.length) parts.push(`${human.length} need${human.length === 1 ? 's' : ''} you (${human.map((j) => j.id).join(', ')})`);
  return `factory: ${parts.join(' │ ')}`;
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

function readActivity(root) {
  const dir = join(root, 'factory/activity');
  const out = {};
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const value = readJson(join(dir, name));
    if (value) out[name.slice(0, -5)] = value;
  }
  return out;
}

function readStdin() {
  if (process.stdin.isTTY) return null;
  try { return JSON.parse(readFileSync(0, 'utf8')); } catch { return null; }
}

/** Walks up from `dir` to the folder that holds factory/board.json, or null. */
export function findRoot(dir) {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, 'factory/board.json'))) return d;
    if (dirname(d) === d) return null;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const input = process.argv[2] ? null : readStdin();
    const start = process.argv[2] || input?.workspace?.current_dir || input?.cwd || process.cwd();
    const root = findRoot(start);
    const line = root ? statusLine(readJson(join(root, 'factory/board.json')), { activity: readActivity(root) }) : '';
    if (line) process.stdout.write(`${line}\n`);
  } catch { /* print nothing */ }
}
