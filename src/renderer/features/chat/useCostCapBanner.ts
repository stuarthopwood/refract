// #2523 (spec 001 FR-545 to FR-547): the banner shown after a prompt was refused because the
// Session's spend reached the global `session.maxCost`. Rust folds omp's `cost_cap` prompt error into
// `readout.costCap` (`session/readout_activity.rs`) and clears it on the next agent start, so the
// banner stays until the user raises the cap here or sends again. Raising writes the global key
// through the token guard store; omp reads it on its next request, with no restart.
import { createElement, useEffect, useRef, useState } from 'react'
import { EMPTY_READOUT_ENTRY, useReadoutStore } from '@/state'
import { focusSessionPane } from '@/lib/focus'
import { useChatAreaAnnouncer } from './chatAreaAnnouncer'
import { CostCapRaise } from './CostCapRaise'
import type { ComposerBanner } from './composerBanners'
import { formatUsd } from '../../../shared/tokenGuard'

export const COST_CAP_ANNOUNCEMENT = 'Spend cap reached. The prompt was not sent. Raise the cap in the banner above the composer to continue.'

/** The notice states what was refused and what was not; memory extraction is never counted or refused. */
export function costCapEntry(costCap: boolean | undefined, raised: boolean, onRaised: (amount: number) => void): ComposerBanner | null {
  if (!costCap || raised) return null
  return {
    id: 'cost-cap',
    severity: 'warning',
    title: 'Spend cap reached',
    detail: createElement(
      'div',
      null,
      'This Session has spent the global cap (Settings > Advanced > Spend limits), so the prompt was not sent. Memory extraction is neither counted nor refused. Raise the cap and send the prompt again; it applies to the next request, with no restart.',
      createElement(CostCapRaise, { onRaised })
    ),
    role: 'region',
    label: 'Spend cap reached',
    slot: 'cost-cap-banner',
    testId: 'cost-cap-banner'
  }
}

/** The line announced once the cap is raised, so the banner's disappearance is explained. */
export function raisedAnnouncement(amount: number): string {
  return `Spend cap raised to ${formatUsd(amount)}. Send the prompt again.`
}

export function useCostCapBanner(sessionId: string): ComposerBanner | null {
  const costCap = useReadoutStore((s) => (s.bySession[sessionId] ?? EMPTY_READOUT_ENTRY).readout.costCap)
  const announce = useChatAreaAnnouncer((s) => s.announce)
  // The readout flag clears only on the next agent start, so a raise hides the banner itself until a later refusal.
  const [raised, setRaised] = useState(false)
  const wasCapped = useRef(false)

  useEffect(() => {
    if (costCap && !wasCapped.current) announce(COST_CAP_ANNOUNCEMENT)
    if (!costCap) setRaised(false)
    wasCapped.current = !!costCap
  }, [costCap, announce])

  return costCapEntry(costCap, raised, (amount) => {
    setRaised(true)
    announce(raisedAnnouncement(amount))
    requestAnimationFrame(() => focusSessionPane(sessionId))
  })
}
