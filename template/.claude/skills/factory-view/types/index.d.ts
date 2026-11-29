export type Step = { name: string; startedAt: string; last: string | null }

export type Job = {
  id: string
  title: string
  stage: string
  round: number
  roundLimit: number | null
  /** The current round's verdicts, reviewer → PASS | CHANGES | pending | SKIPPED. */
  verdicts: Record<string, string> | null
  note: string | null
  updatedAt: string | null
}

export type View = {
  hasBoard: boolean
  jobs: Job[]
  /** Job id → cost in USD, from factory/usage.json. */
  cost: Record<string, number>
  /** Job id → steps the headless runner is running now. */
  steps: Record<string, Step[]>
  /** When the view was last refreshed (ms since the epoch), for elapsed times. */
  now: number
}

declare module 'claude-code' {
  interface PluginState {
    'factory-view': { view: Shaped<View> }
  }
}
