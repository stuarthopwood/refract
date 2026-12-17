// The shared stat card (spec 060 S2-02, ADR 0003): a label, a big value, an optional trend, an
// optional caption and an optional chart, read by a screen reader as one unit (a labelled group,
// label then value then trend then caption).
import { ArrowDownIcon, ArrowUpIcon, MinusIcon } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { cn } from '@/lib/utils'

export interface StatCardTrend {
  direction: 'up' | 'down' | 'flat'
  /** Says the direction in words ("Up 12%"), so the arrow is never the only signal. */
  text: string
}

const TREND_ICONS = { up: ArrowUpIcon, down: ArrowDownIcon, flat: MinusIcon }

export interface StatCardProps {
  label: string
  /** A node lets a caller give a placeholder such as `-` an accessible name. */
  value: ReactNode
  /** One short muted line under the value. */
  caption?: string
  /** A second muted line under the caption, for a breakdown such as "Gemini 2 min · Local 3 min". */
  detail?: string
  /** How the value moved against the previous period; a muted arrow plus text, never colour alone. */
  trend?: StatCardTrend | null
  /** A small chart under the caption; it carries its own accessible name. */
  visual?: ReactNode
  className?: string
}

export function StatCard({ label, value, caption, detail, trend, visual, className }: StatCardProps) {
  const labelId = useId()
  const valueId = useId()
  const trendId = useId()
  const captionId = useId()
  const detailId = useId()
  const described = [valueId, trend ? trendId : null, caption ? captionId : null, detail ? detailId : null].filter(Boolean).join(' ')
  const TrendIcon = trend ? TREND_ICONS[trend.direction] : null
  return (
    <Card role="group" aria-labelledby={labelId} aria-describedby={described} className={cn('min-w-0', className)}>
      <CardContent className="flex flex-col gap-1">
        <p id={labelId} className="break-words text-xs text-muted-foreground">
          {label}
        </p>
        <p id={valueId} className="break-words text-xl font-semibold tabular-nums">
          {value}
        </p>
        {trend && TrendIcon && (
          <p id={trendId} className="flex items-center gap-1 text-xs text-muted-foreground">
            <TrendIcon aria-hidden className="size-3 shrink-0" />
            <span>{trend.text}</span>
          </p>
        )}
        {caption && (
          <p id={captionId} className="text-xs text-muted-foreground tabular-nums">
            {caption}
          </p>
        )}
        {detail && (
          <p id={detailId} className="text-xs text-muted-foreground tabular-nums">
            {detail}
          </p>
        )}
        {visual}
      </CardContent>
    </Card>
  )
}
