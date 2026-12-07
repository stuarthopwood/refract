import { forwardRef, useEffect, useRef } from 'react'
import type { ComponentProps } from 'react'
import { BotIcon, InfoIcon, MessageCircleQuestionIcon, MessageSquareIcon, UserIcon, WrenchIcon, type LucideIcon } from 'lucide-react'
import { Virtuoso, type ItemProps, type VirtuosoHandle } from 'react-virtuoso'
import { ActiveIndicatorBar } from '@/components/ActiveIndicatorBar'
import { Button } from '@/components/ui/button'
import { COMPOSER_BUTTON_FOCUS_CLASS } from '@/components/ui/composerFocus'
import { cn } from '@/lib/utils'
import { FIND_KIND_LABEL, type FindKind } from './findKind'
import { MATCH_CAP } from './findMatcher'
import type { FlatMatch } from './useChatFind'

const MIN_ROW_HEIGHT_PX = 48
const MAX_LIST_HEIGHT_PX = 192

// Tool is the kind glyph, not the glyph of the tool the row is about; Subagents uses the Bot icon the rest of the app uses for them.
export const FIND_KIND_ICON: Record<FindKind, LucideIcon> = {
  user: UserIcon,
  agent: MessageSquareIcon,
  tool: WrenchIcon,
  notice: InfoIcon,
  ask: MessageCircleQuestionIcon,
  subagents: BotIcon
}

const ResultsList = forwardRef<HTMLDivElement, ComponentProps<'div'>>(function ResultsList(props, ref) {
  return <div ref={ref} role="list" aria-label="Search results" {...props} />
})

function ResultsItem({ item: _item, ...rest }: ItemProps<FlatMatch>) {
  return <div role="listitem" {...rest} />
}

const LIST_COMPONENTS = { List: ResultsList, Item: ResultsItem }

/** One result: the kind label is text (the icon is decoration), so it is read with the snippet. */
export function FindResultRow({ match, current, onSelect }: { match: FlatMatch; current: boolean; onSelect(): void }) {
  const Icon = FIND_KIND_ICON[match.kind]
  return (
    <Button
      type="button"
      variant="ghost"
      aria-current={current ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'relative h-auto min-h-12 w-full flex-col items-start justify-center gap-1 rounded-none px-2 py-1 text-start text-compact font-normal hover:bg-row-hover-bg',
        current && 'bg-accent text-accent-foreground hover:bg-accent',
        COMPOSER_BUTTON_FOCUS_CLASS,
        'focus-visible:-outline-offset-2'
      )}
    >
      {current && <ActiveIndicatorBar />}
      <span className="flex flex-wrap items-center gap-x-1 text-muted-foreground">
        <Icon className="size-3" aria-hidden />
        <span>{FIND_KIND_LABEL[match.kind]}</span>
        <span aria-hidden>·</span>
        <span>Turn {match.turnIndex + 1}</span>
      </span>
      <span className="w-full truncate">
        {match.snippet.before}
        <mark className="bg-find-match rounded-sm text-inherit underline decoration-1 underline-offset-2">{match.snippet.match}</mark>
        {match.snippet.after}
      </span>
    </Button>
  )
}

export function FindResultsList({ matches, cursor, capped, onSelect }: { matches: readonly FlatMatch[]; cursor: number; capped: boolean; onSelect(index: number): void }) {
  const virtuoso = useRef<VirtuosoHandle>(null)
  // Keyed on the cursor alone: a streaming reply re-creates `matches` and must not snap the list back to the current row.
  useEffect(() => {
    if (cursor >= 0) virtuoso.current?.scrollIntoView({ index: cursor, behavior: 'auto' })
  }, [cursor])
  if (matches.length === 0) return null
  return (
    <div className="border-t">
      <Virtuoso
        ref={virtuoso}
        style={{ height: Math.min(matches.length * MIN_ROW_HEIGHT_PX, MAX_LIST_HEIGHT_PX) }}
        className="max-h-[max(3rem,calc(100dvh-32rem))]"
        data={matches as FlatMatch[]}
        components={LIST_COMPONENTS}
        computeItemKey={(index, match) => `${match.id}#${match.ordinal}`}
        itemContent={(index, match) => <FindResultRow match={match} current={index === cursor} onSelect={() => onSelect(index)} />}
      />
      {capped && (
        <p className="border-t px-2 py-1 text-compact text-muted-foreground">
          More than {MATCH_CAP} matches, narrow the search
        </p>
      )}
    </div>
  )
}
