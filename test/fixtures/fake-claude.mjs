// Stands in for `claude -p --agent factory-<name>` in the runner tests: reads the
// prompt from stdin, writes the file that agent would write, and prints stream-json
// events (one tool call, then the result).
//
// Env: FAKE_LOG=<file> appends one JSON line per run ({ agent, model, effort, args }).
//      FAKE_BUILDER_HANG=<marker> makes the first builder run hang until killed.
//      FAKE_CHANGES_ONCE=<marker> makes the first code review ask for changes.
//      FAKE_REVIEWS=<dir> makes reviewer <name> write <dir>/review-<name>.md, if it exists.
//      FAKE_RETRO_SILENT=1 makes the retro agent write nothing.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('  --agent <agent>\n  --effort <level>\n  --allowedTools <tools...>\n  --output-format <format> "json" or "stream-json"\n  --permission-mode <mode> (choices: "default", "dontAsk")\n  --verbose');
  process.exit(0);
}
const flag = (name) => args[args.indexOf(name) + 1];
const agent = flag('--agent').replace(/^factory-/, '');
const prompt = readFileSync(0, 'utf8');
const line = (label) => new RegExp(`^- ${label}[^:]*: (\\S+)`, 'm').exec(prompt)?.[1];
const once = (marker) => marker && !existsSync(marker) && (writeFileSync(marker, ''), true);

if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ agent, model: flag('--model'), effort: args.includes('--effort') ? flag('--effort') : null, args })}\n`);

// One tool call, as stream-json reports it.
console.log(JSON.stringify({ type: 'assistant', parent_tool_use_id: null, message: { content: [
  { type: 'tool_use', name: 'Read', input: { file_path: line('Spec') || line('Request') || prompt.split('\n')[0] } },
] } }));

if (agent === 'spec-writer') {
  writeFileSync(line('Output'), '# Spec\n\n## Goal\nDo the thing.\n\n## Acceptance criteria\n1. The thing is done.\n');
} else if (agent === 'builder') {
  if (once(process.env.FAKE_BUILDER_HANG)) await new Promise(() => setInterval(() => {}, 1000));
  const worktree = line('Worktree');
  const build = line('Build notes');
  const id = basename(worktree);
  const git = (...a) => execFileSync('git', ['-C', worktree, ...a], { stdio: 'pipe' });
  appendFileSync(join(worktree, `${id}.txt`), `${prompt.split('\n').pop()}\n`);
  git('add', '.');
  git('commit', '-qm', `factory(${id}): work`);
  const round = /## Round (\d+) response/.exec(prompt)?.[1];
  if (round) appendFileSync(build, `\n## Round ${round} response\n- fixed\n`);
  else if (!existsSync(build)) writeFileSync(build, `# Build — ${id}\n`);
} else if (agent.startsWith('review-')) {
  const changes = agent === 'review-code' && once(process.env.FAKE_CHANGES_ONCE);
  const canned = process.env.FAKE_REVIEWS && join(process.env.FAKE_REVIEWS, `${agent}.md`);
  if (canned && existsSync(canned)) writeFileSync(line('Output'), readFileSync(canned));
  else writeFileSync(line('Output'), changes ? 'VERDICT: CHANGES\n\n1. Fix it.\n' : 'VERDICT: PASS\n');
} else if (agent === 'approver') {
  writeFileSync(line('Output'), 'APPROVE\nReason: all criteria met\n');
} else if (agent === 'retro' && !process.env.FAKE_RETRO_SILENT) {
  const facts = JSON.parse(readFileSync(line('Facts'), 'utf8'));
  writeFileSync(line('Output'), `# Retro — ${facts.job}\n\nShort.\n\n## Causes\n${facts.why.map((w) => `- \`build-miss\` — ${w}\n`).join('')}\n## Lessons\n- [project.md] Conventions: "Do the thing."\n`);
}

console.log(JSON.stringify({
  type: 'result', subtype: 'success', is_error: false, session_id: randomUUID(), result: 'done', duration_ms: 2000,
  modelUsage: { 'claude-sonnet-5-5': { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 100, cacheCreationInputTokens: 50 } },
}));
