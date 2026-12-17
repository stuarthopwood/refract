import * as React from 'react'
import { BookOpenIcon } from 'lucide-react'
import type { TranscriptItem } from '../../../shared/model'
import { CollapsedLine } from './CollapsedLine'
import { Markdown } from './Markdown'

type SkillPromptItem = Extract<TranscriptItem, { kind: 'skill-prompt' }>

interface SkillPromptRowProps {
  item: SkillPromptItem
}

// `/skill:<name>` custom message row: the injected skill text stays collapsed (a sample ran ~3,900 chars) and
// renders as sanitised Markdown (constitution V). No status icon: it is a message, not a tool call (#547).
export function SkillPromptRow({ item }: SkillPromptRowProps) {
  const lines = item.lineCount != null ? `${item.lineCount} line${item.lineCount === 1 ? '' : 's'}` : undefined
  return (
    <CollapsedLine
      icon={<BookOpenIcon className="size-4 shrink-0 text-muted-foreground" />}
      label="Skill invoked"
      iconTooltip={item.description}
      summary={
        <>
          {/* `name` is an untrusted `/skill:<name>` remainder (#543/#547 follow-up, code
           * review round 2): wrapped in `<bdi>` so an embedded bidi control character can't
           * reorder the summary parts after it, and kept out of `label` (which doesn't
           * truncate) so a long or no-space name truncates with the rest of the summary
           * instead of overflowing the row. */}
          <bdi data-find-text="">{item.name}</bdi>
          {item.args !== undefined && (
            <>
              {' \u00b7 '}
              <span data-find-text="">{item.args}</span>
            </>
          )}
          {lines !== undefined ? ` \u00b7 ${lines}` : null}
        </>
      }
    >
      <div data-search-skip="">
        <Markdown id={item.id} text={item.text} className="text-muted-foreground" chat />
      </div>
    </CollapsedLine>
  )
}
