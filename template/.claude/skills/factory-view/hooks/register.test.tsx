import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  plugin: 'factory-view',
  component: 'Pane',
  requestId: 'factory',
  props: {
    title: 'Factory',
    isFocused: false,
    bodyColumns: 44,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const T0 = Date.parse('2026-11-29T10:00:00Z')

function job(stage: string, extra: Record<string, unknown> = {}) {
  return {
    id: '003-rate-limiting', title: 'Rate limiting on the public API', stage, round: 1, roundLimit: 2,
    reviewers: ['security', 'code'], rounds: [{ security: 'PASS', code: 'pending', ux: 'SKIPPED' }],
    updatedAt: '2026-11-29T09:54:00Z', ...extra,
  }
}

// A factory folder in memory, standing for the engine's fs; bump `at` to "save" a file.
function disk(on: On) {
  const files: Record<string, { text: string; at: number }> = {}
  // The engine hands hooks absolute paths: key the files by their factory/ part.
  const rel = (path: string) => path.slice(Math.max(0, path.lastIndexOf('/factory/') + 1))
  const write = (path: string, value: unknown) => {
    files[path] = { text: JSON.stringify(value), at: (files[path]?.at ?? 0) + 1 }
  }
  on('fs.stat', (_, e) => {
    const f = files[rel(e.path)]
    if (!f) throw new Error(`ENOENT ${e.path}`)
    return { value: { kind: 'file' as const, size: f.text.length, mtimeMs: f.at, isLink: false } }
  })
  on('fs.read', (_, e) => {
    const f = files[rel(e.path)]
    if (!f) throw new Error(`ENOENT ${e.path}`)
    return { value: f.text }
  })
  on('fs.list', (_, e) => {
    const prefix = `${rel(e.path)}/`
    const value = Object.entries(files).filter(([p]) => p.startsWith(prefix))
      .map(([p, f]) => ({ name: p.slice(prefix.length), kind: 'file' as const, size: f.text.length, mtimeMs: f.at, isLink: false }))
    if (!value.length) throw new Error(`ENOENT ${e.path}`)
    return { value }
  })
  return write
}

function engine(on: On) {
  const toasts: string[] = []
  const opened: string[] = []
  on('command.register', () => ({ value: { command: 'factory-view' } }))
  on('ui.open', (_, e) => (opened.push(e.id), { value: { isPlaced: true } }))
  on('ui.toast', (_, e) => (toasts.push(e.text), { value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return { toasts, opened }
}

test('the pane shows a running job with its reviewer chips, step and cost, on every surface', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const write = disk(on)
  const { opened } = engine(on)
  write('factory/board.json', { version: 1, jobs: [job('review')] })
  write('factory/usage.json', { version: 1, jobs: { '003-rate-limiting': { costUsd: 1.234 } } })
  write('factory/activity/003-rate-limiting.json', {
    updatedAt: '2026-11-29T09:59:50Z',
    steps: [{ name: 'review-code', startedAt: '2026-11-29T09:58:00Z', last: 'Read src/app.js' }],
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(opened).toEqual(['factory'])

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /running/ }))?.text).toBe('1 running')
    expect((await ui.find({ type: 'Text', text: /^\$/ }))?.text).toBe('$1.23')
    expect((await ui.find({ type: 'Text', text: /review · round/ }))?.text).toBe('● review · round 1/2')
    expect((await ui.find({ type: 'Text', text: /security/ }))?.text).toContain('✓ security')
    expect((await ui.find({ type: 'Text', text: /code/ }))?.text).toContain('… code')
    expect(await ui.find({ type: 'Text', text: /ux/ })).toBeUndefined()
    expect((await ui.find({ type: 'Text', text: /review-code/ }))?.text).toContain('Read src/app.js')
    await ui.unmount()
  }
})

test('a job that needs you or ships raises a toast, but not on the first look', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const write = disk(on)
  const { toasts } = engine(on)
  write('factory/board.json', { version: 1, jobs: [job('needs-human', { note: 'already waiting' })] })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(toasts).toEqual([])

  write('factory/board.json', { version: 1, jobs: [job('review')] })
  await clock.advance(2000)
  write('factory/board.json', { version: 1, jobs: [job('needs-human', { note: 'security asked twice' })] })
  await clock.advance(2000)
  write('factory/board.json', { version: 1, jobs: [job('merged')] })
  await clock.advance(2000)

  expect(toasts).toEqual([
    'Factory: 003-rate-limiting needs you (security asked twice). /factory approve or rework it.',
    'Factory: 003-rate-limiting merged.',
  ])
})

test('with no board the pane says so and opens nothing', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  disk(on)
  const { opened } = engine(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  expect(opened).toEqual([])

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('No factory/board.json in this folder.')
  await ui.unmount()
})
