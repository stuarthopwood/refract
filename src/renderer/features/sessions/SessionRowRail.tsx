// Line 2's branch slot with the metadata rail ahead of it (#2787). Without a rail it draws the branch alone, as before.
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import type { SessionRail } from './sessionRail'

export function BranchRailSlot({ rail, metaFg, linePad, children }: { rail: SessionRail | null; metaFg: string; linePad: string | undefined; children: ReactNode }) {
  const branch = children ? <span className={cn('truncate font-code', rail ? 'min-w-0' : cn(linePad, 'text-xs'), metaFg)}>{children}</span> : null
  if (!rail) return branch
  return (
    <span className={cn('flex min-w-0 items-baseline gap-1 text-xs', linePad)}>
      <span data-testid="session-rail" title={rail.label} className={cn('min-w-0 truncate tabular-nums', branch && 'max-w-[70%]', metaFg)}>
        {rail.label}
      </span>
      {branch && (
        <>
          <span aria-hidden className={cn('shrink-0', metaFg)}>
            ·
          </span>
          {branch}
        </>
      )}
    </span>
  )
}
