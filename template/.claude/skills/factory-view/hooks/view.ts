// Pure helpers: turn the factory's files into what the pane draws. No `$` here.
import type { Job, Step } from '../types'

export const ACTIVE = ['spec', 'build', 'review', 'approval']
export const DONE = ['merged', 'pr-open']
const ACTIVITY_STALE_MS = 60_000
const RECENT_DONE = 4

export const MARK: Record<string, string> = { PASS: '✓', CHANGES: '✗', pending: '…', SKIPPED: '·' }
export const VERDICT_COLOR: Record<string, string> = { PASS: 'success', CHANGES: 'error', pending: 'warning' }
export const STAGE_COLOR: Record<string, string> = {
  'needs-human': 'warning', failed: 'error', merged: 'success', 'pr-open': 'success',
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** The board's jobs in the shape the pane keeps. Tolerates a half-written or odd board. */
export function toJobs(board: unknown): Job[] {
  const jobs = (board as { jobs?: unknown })?.jobs
  if (!Array.isArray(jobs)) return []
  return jobs.filter(j => j && typeof j.id === 'string').map((j): Job => {
    const round = num(j.round) ?? 0
    const r = Array.isArray(j.rounds) && round > 0 ? j.rounds[round - 1] : null
    return {
      id: j.id,
      title: str(j.title) ?? j.id,
      stage: str(j.stage) ?? 'spec',
      round,
      roundLimit: num(j.roundLimit),
      verdicts: r && typeof r === 'object' ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)])) : null,
      note: str(j.note),
      updatedAt: str(j.updatedAt),
    }
  })
}

/** Job id → cost, from factory/usage.json. */
export function toCosts(usage: unknown): Record<string, number> {
  const jobs = (usage as { jobs?: Record<string, { costUsd?: unknown }> })?.jobs
  const out: Record<string, number> = {}
  if (!jobs || typeof jobs !== 'object') return out
  for (const [id, j] of Object.entries(jobs)) {
    const c = num(j?.costUsd)
    if (c !== null) out[id] = c
  }
  return out
}

/** A runner activity file's steps, or none once it has gone stale. */
export function toSteps(activity: unknown, now: number): Step[] {
  const a = activity as { updatedAt?: unknown; steps?: unknown }
  if (!a || !Array.isArray(a.steps)) return []
  if (now - (Date.parse(str(a.updatedAt) ?? '') || 0) > ACTIVITY_STALE_MS) return []
  return a.steps
    .filter(s => s && typeof s.name === 'string')
    .map(s => ({ name: s.name, startedAt: str(s.startedAt) ?? '', last: str(s.last) }))
}

/** What the pane lists: active jobs, then ones waiting for you, then a few recent ones. */
export function ordered(jobs: Job[]): Job[] {
  const by = (stages: string[]) => jobs.filter(j => stages.includes(j.stage))
  const recent = jobs.filter(j => !ACTIVE.includes(j.stage) && j.stage !== 'needs-human')
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
    .slice(0, RECENT_DONE)
  return [...by(ACTIVE), ...by(['needs-human']), ...recent]
}

export function since(iso: string | null, now: number): string {
  if (!iso) return ''
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (!Number.isFinite(s)) return ''
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : s >= 60 ? `${Math.round(s / 60)}m` : `${s}s`
}

export const money = (usd: number | undefined) => (usd === undefined ? '' : `$${usd.toFixed(2)}`)

export function cut(text: string, width: number): string {
  return text.length <= width ? text : `${text.slice(0, Math.max(1, width - 1))}…`
}

/**
 * The toasts owed for stage changes since the last look. `seen` is null on the first
 * look (a fresh session or a reload), which only records the stages.
 */
export function transitions(seen: Map<string, string> | null, jobs: Job[]): string[] {
  if (!seen) return []
  const out: string[] = []
  for (const job of jobs) {
    const before = seen.get(job.id)
    if (before === job.stage) continue
    if (job.stage === 'needs-human') out.push(`Factory: ${job.id} needs you${job.note ? ` (${job.note})` : ''}. /factory approve or rework it.`)
    else if (job.stage === 'merged') out.push(`Factory: ${job.id} merged.`)
    else if (job.stage === 'pr-open') out.push(`Factory: ${job.id} opened a pull request.`)
    else if (job.stage === 'failed' && before) out.push(`Factory: ${job.id} failed${job.note ? `: ${job.note}` : ''}.`)
  }
  return out
}
