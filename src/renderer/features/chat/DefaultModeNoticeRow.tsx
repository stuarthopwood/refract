import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useViewStore } from '@/state/view-store'
import { CollapsedLine } from './CollapsedLine'

interface DefaultModeNoticeRowProps {
  icon: ReactNode
  text: string
  toneClass: string
}

/** The one-time "new Sessions start in Director" notice, with a link to the picker it names. */
export function DefaultModeNoticeRow({ icon, text, toneClass }: DefaultModeNoticeRowProps) {
  return (
    <CollapsedLine
      icon={icon}
      summary={
        <>
          {text}{' '}
          <Button type="button" variant="link" size="xs" className="h-auto min-h-0 px-0 align-baseline" onClick={() => useViewStore.getState().openSettings('sessions')}>
            Open Default mode
          </Button>
        </>
      }
      summaryClassName={toneClass}
      summaryWrap
    />
  )
}
