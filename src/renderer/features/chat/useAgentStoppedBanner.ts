// Issue #1205 (FR-105, FR-107): the quiet "Agent stopped" banner directly above the composer, shown
// while the shown Session's agent is stopped and no FR-034/FR-035 stop banner applies (that
// banner replaces it; `ChatPane.tsx` passes `allowed` false then, and while a start is running).
// Plain text, never colour alone, and `role="region"` rather than a live region, so opening a
// stopped Session announces nothing extra. **Start agent** is the explicit start (FR-104).
import { toast } from 'sonner'
import { focusSessionPane } from '@/lib/focus'
import { useSessionsStore, useSettingsStore, useSplitStore } from '@/state'
import type { ComposerBanner } from './composerBanners'

interface StoppedBannerState {
  allowed: boolean
  stopped: boolean
  enabled: boolean
  deleting: boolean
  sessionName: string
}

export function agentStoppedEntry(state: StoppedBannerState, onStart: () => void, onDontShowAgain: () => void): ComposerBanner | null {
  const { allowed, stopped, enabled, deleting, sessionName } = state
  if (!allowed || !stopped || !enabled || deleting) return null
  return {
    id: 'agent-stopped',
    severity: 'warning',
    title: 'Agent stopped',
    role: 'region',
    label: `Agent stopped: ${sessionName}`,
    slot: 'agent-stopped-bar',
    actions: [
      { label: 'Start agent', ariaLabel: `Start agent for ${sessionName}`, variant: 'ghost', onClick: onStart },
      {
        label: "Don't show again",
        ariaLabel: `Don't show again, ${sessionName}`,
        variant: 'text',
        className: 'text-muted-foreground underline underline-offset-2 hover:decoration-2',
        onClick: onDontShowAgain
      }
    ]
  }
}

export function useAgentStoppedBanner(sessionId: string, allowed: boolean): ComposerBanner | null {
  const stopped = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status === 'stopped')
  const enabled = useSettingsStore((s) => s.settings.showAgentStoppedBar !== false)
  const deleting = useSessionsStore((s) => s.deletingIds.has(sessionId))
  const setShowAgentStoppedBar = useSettingsStore((s) => s.setShowAgentStoppedBar)
  const sessionName = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.name ?? 'Session')

  async function handleDontShowAgain() {
    if (!(await setShowAgentStoppedBar(false))) return
    focusSessionPane(sessionId)
    toast.success('The Agent stopped bar is hidden. Turn it back on in Settings > Sessions.', {
      duration: 10000,
      action: { label: 'Undo', onClick: () => void setShowAgentStoppedBar(true) }
    })
  }

  // The banner unmounts as the start begins; focus moves to the composer rather than <body>.
  function handleStart() {
    useSplitStore.getState().markOpened(sessionId)
    void useSessionsStore.getState().open(sessionId, true)
    requestAnimationFrame(() => focusSessionPane(sessionId))
  }

  return agentStoppedEntry({ allowed, stopped, enabled, deleting, sessionName }, handleStart, () => void handleDontShowAgain())
}
