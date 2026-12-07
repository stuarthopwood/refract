import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useViewStore } from '@/state/view-store'

/** Opens Settings > Models, where the second-opinion model is picked as the Advisor role. */
export function AdvisorModelLink() {
  return (
    <Button type="button" variant="link" size="xs" onClick={() => useViewStore.getState().openSettings('models')}>
      Choose the second-opinion model
    </Button>
  )
}

/** The controls a catalogue entry's `adornmentId` names, rendered beside that row's value. */
export const AGENT_ADORNMENTS: Readonly<Record<string, ReactNode>> = {
  'advisor-model': <AdvisorModelLink />
}
