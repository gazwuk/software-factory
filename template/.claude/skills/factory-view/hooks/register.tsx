// factory-view: the software factory's board in a pane beside the chat.
//
// The Claude Code side of the factory's live view. It only reads the factory's files
// (factory/board.json, factory/usage.json, factory/activity/), the same ones the
// browser dashboard reads, so the factory itself stays harness-neutral.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Job, View } from '../types'
import {
  ACTIVE, MARK, STAGE_COLOR, VERDICT_COLOR, cut, money, ordered, since, toCosts, toJobs, toSteps, transitions,
} from './view'

const PANE = 'factory'
const TITLE = 'Factory'
const POLL_MS = 2000
const BOARD = 'factory/board.json'
const USAGE = 'factory/usage.json'
const ACTIVITY = 'factory/activity'

const EMPTY: View = { hasBoard: false, jobs: [], cost: {}, steps: {}, now: 0 }
// Change the tag when View's fields change: it declines what an earlier version stored.
const view = atom({ plugin: 'factory-view', key: 'view' } as const, EMPTY, { shape: 'view-1' })

async function readJson($: EngineInterface, path: string): Promise<unknown> {
  try {
    return JSON.parse(await $.fs.read(path))
  } catch {
    return null // missing, or caught mid-write: the next tick tries again
  }
}

async function mtime($: EngineInterface, path: string): Promise<number> {
  try {
    return (await $.fs.stat(path)).mtimeMs
  } catch {
    return -1
  }
}

// Module state: starts over at a reload, which only costs one silent look.
let seen: Map<string, string> | null = null
let marks = ''
let wasActive = false

async function refresh($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  const [boardAt, usageAt] = await Promise.all([mtime($, BOARD), mtime($, USAGE)])
  const files = await $.fs.list(ACTIVITY).catch(() => [])
  const activity = files.filter(f => f.name.endsWith('.json'))
  const nextMarks = JSON.stringify([boardAt, usageAt, activity.map(f => [f.name, f.mtimeMs])])
  const current = await read($, view)
  const anyActive = current.jobs.some(j => ACTIVE.includes(j.stage))

  if (nextMarks === marks) {
    // Nothing changed on disk: move the clock on so elapsed times tick while work runs.
    if (anyActive && now - current.now >= 5000) await update($, view, v => ({ ...v, now }))
    return
  }
  marks = nextMarks

  if (boardAt < 0) {
    await update($, view, () => ({ ...EMPTY, now }))
    return
  }
  const board = await readJson($, BOARD)
  if (board === null) {
    marks = '' // mid-write: look again next tick
    return
  }
  const jobs = toJobs(board)
  const steps: View['steps'] = {}
  await Promise.all(activity.map(async f => {
    const id = f.name.slice(0, -'.json'.length)
    const list = toSteps(await readJson($, `${ACTIVITY}/${f.name}`), now)
    if (list.length) steps[id] = list
  }))
  const cost = toCosts(await readJson($, USAGE))
  await update($, view, () => ({ hasBoard: true, jobs, cost, steps, now }))

  for (const text of transitions(seen, jobs)) $.ui.toast(text)
  seen = new Map(jobs.map(j => [j.id, j.stage]))

  // Open the pane when work starts (the surface seats it if there's room).
  const isActive = jobs.some(j => ACTIVE.includes(j.stage))
  if (isActive && !wasActive) void $.ui.open({ id: PANE, title: TITLE }).catch(() => {})
  wasActive = isActive
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'factory-view',
      description: 'Show the software factory board in a pane',
    })
    await refresh($).catch(() => {})
    $.clock.every(POLL_MS, () => refresh($).catch(() => {}))
    return next(e)
  })

  on('command.run', { command: 'factory-view' }, async $ => {
    await refresh($).catch(() => {})
    const opened = await $.ui.open({ id: PANE, title: TITLE })
    const { hasBoard } = await read($, view)
    if (!hasBoard) return { text: `No ${BOARD} here. Install the factory first: npx github:gazwuk/software-factory init` }
    return { text: opened.isPlaced ? 'Factory board opened.' : `Factory board waiting for room: ${opened.reason ?? ''}` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const v = await read($, view)
    const width = Math.max(20, e.props.bodyColumns ?? 40)

    if (!v.hasBoard) return <Text dimColor>No {BOARD} in this folder.</Text>

    const list = ordered(v.jobs)
    const active = v.jobs.filter(j => ACTIVE.includes(j.stage)).length
    const waiting = v.jobs.filter(j => j.stage === 'needs-human').length
    const summary = [
      active ? `${active} running` : 'idle',
      waiting ? `${waiting} need${waiting === 1 ? 's' : ''} you` : '',
    ].filter(Boolean).join(' · ')

    const card = (job: Job) => {
      const isActive = ACTIVE.includes(job.stage)
      const cost = money(v.cost[job.id])
      const round = job.round > 0 ? ` · round ${job.round}${job.roundLimit ? `/${job.roundLimit}` : ''}` : ''
      const steps = v.steps[job.id] ?? []
      const chips = job.stage === 'review' || job.stage === 'approval'
        ? Object.entries(job.verdicts ?? {}).filter(([, verdict]) => verdict !== 'SKIPPED')
        : []
      return (
        <Box flexDirection="column" marginBottom={1}>
          <Box justifyContent="space-between">
            <Text weight="semibold">{cut(job.id, width - cost.length - 1)}</Text>
            <Text dimColor>{cost}</Text>
          </Box>
          {job.title !== job.id && <Text dimColor>{cut(job.title, width)}</Text>}
          <Text color={STAGE_COLOR[job.stage] ?? (isActive ? 'suggestion' : undefined)}>
            {isActive ? '● ' : ''}{job.stage}{round}
            {isActive && !steps.length && job.updatedAt ? ` · ${since(job.updatedAt, v.now)}` : ''}
          </Text>
          {chips.length > 0 && (
            <Box flexWrap="wrap">
              {chips.map(([name, verdict]) => (
                <Text color={VERDICT_COLOR[verdict]}>{MARK[verdict] ?? '?'} {name}  </Text>
              ))}
            </Box>
          )}
          {steps.map(s => (
            <Text dimColor>
              {cut(`  ${s.name}: ${s.last ?? 'running'}`, width - 6)} {since(s.startedAt, v.now)}
            </Text>
          ))}
          {job.stage === 'needs-human' && (
            <Text color="warning">{cut(job.note ?? 'Waiting for you', width)}</Text>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        <Text dimColor>{summary}</Text>
        <Text> </Text>
        {list.length === 0 && <Text dimColor>No jobs yet. Try /factory &lt;feature&gt;.</Text>}
        {list.map(card)}
      </Box>
    )
  })
}
