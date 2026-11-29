import { cn } from '@/lib/utils'
import { agentOrbAnimates, type AgentOrbState } from './agentOrbState'

// Colour tints the mark but never tells the states apart: every state has its own shape (#2061, FR-238).
const TONE: Record<AgentOrbState, string> = {
  idle: 'text-state-idle',
  thinking: 'text-state-working',
  working: 'text-state-working',
  waiting: 'text-state-needs-you',
  error: 'text-destructive'
}

const RING = { cx: 8, cy: 8, r: 6.25, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 } as const

const MARKS: Record<AgentOrbState, React.ReactNode> = {
  // A solid disc: nothing is running.
  idle: <circle cx={8} cy={8} r={5} fill="currentColor" />,
  // A dashed ring that turns while a turn runs, with a small core.
  thinking: (
    <>
      <circle {...RING} className="agent-orb-spin" strokeDasharray="3.2 3.3" />
      <circle cx={8} cy={8} r={1.75} fill="currentColor" />
    </>
  ),
  // A closed ring around a core that breathes while a turn runs.
  working: (
    <>
      <circle {...RING} />
      <circle className="agent-orb-pulse" cx={8} cy={8} r={3} fill="currentColor" />
    </>
  ),
  // A ring around an exclamation mark.
  waiting: (
    <>
      <circle {...RING} />
      <path d="M8 4.5v4" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" fill="none" />
      <circle cx={8} cy={11.25} r={1} fill="currentColor" />
    </>
  ),
  // A ring around a cross.
  error: (
    <>
      <circle {...RING} />
      <path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" fill="none" />
    </>
  )
}

/** The Personal Agent's decorative state mark (#2061, FR-234). `aria-hidden`: the state text lives in the existing accessible status text, so nothing is announced twice. */
export function AgentOrb({ state, className }: { state: AgentOrbState; className?: string }) {
  return (
    <svg
      aria-hidden
      focusable="false"
      viewBox="0 0 16 16"
      data-agent-orb={state}
      data-animated={agentOrbAnimates(state)}
      className={cn('agent-orb size-4 shrink-0 forced-colors:text-[CanvasText]', TONE[state], className)}
    >
      {MARKS[state]}
    </svg>
  )
}
