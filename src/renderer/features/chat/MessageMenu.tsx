import * as React from 'react'
import { CopyIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { InlineStatus } from '@/components/InlineStatus'
import { CopyButton } from '@/components/ui/copy-button'
import { actionMenuItem, menuSeparator, type MenuKind } from '@/features/palette/menuItems'
import { cn } from '@/lib/utils'
import { useChatNavStore } from '@/state/chat-nav-store'
import { jumpToMessage } from '../chat-nav/jumpToMessage'
import { precedingUserMessageId } from '../chat-nav/messageIndex'
import { copyLinkText } from './linkClipboard'
import { markdownToPlainText } from './markdownPlainText'
import { EntryActionButtons, entryActionItems, type EntryActionSet } from './MessageEntryActions'
import { useMessageActions } from './MessageActions'
import { TranscriptKebab, TranscriptMenu } from './TranscriptMenu'

const NOTHING = 'Nothing to copy: this message only contains hidden characters'

// Distinguishes one row's kebab from the next by the message's opening words.
const SNIPPET_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function messageSnippet(text: string): string {
  // 256 UTF-16 units cover 32 graphemes of real text; segmenting the whole message is wasted work.
  const source = text.trimStart()
  const cut = source.length > 256 && source.slice(256).trim() !== ''
  const flat = source.slice(0, 256).replace(/\s+/g, ' ').trim()
  const graphemes: string[] = []
  for (const { segment } of SNIPPET_SEGMENTER.segment(flat)) {
    graphemes.push(segment)
    if (graphemes.length > 32) break
  }
  // A cut slice may end mid-cluster, so its last grapheme is dropped before the ellipsis.
  if (graphemes.length > 32) return `${graphemes.slice(0, 32).join('').trimEnd()}…`
  const kept = graphemes.slice(0, -1).join('').trimEnd()
  return cut && kept ? `${kept}…` : flat
}

function ScrollToPromptItem({ sessionId, messageId, kind }: { sessionId: string; messageId: string; kind: MenuKind }) {
  const promptId = precedingUserMessageId(useChatNavStore.getState().bySession[sessionId]?.index ?? [], messageId)
  if (!promptId) return null
  return (
    <>
      {menuSeparator(kind)}
      {actionMenuItem('transcript.scroll-to-prompt', { kind, onSelect: () => void jumpToMessage(sessionId, promptId) })}
    </>
  )
}

interface MessageMenuProps {
  id: string
  /** The message's Markdown source, exactly what Copy puts on the clipboard. */
  text: string
  streaming?: boolean
  /** Set on agent replies: adds Scroll to your message. */
  sessionId?: string | null
  align?: 'start' | 'end'
  /** Which of Rewind, Fork and Edit and resend this message offers; absent offers none. They appear once the Conversation tree matches the row. */
  entryActions?: EntryActionSet
  children: React.ReactNode
}

const REVEAL_CLASS =
  'text-muted-foreground opacity-0 transition-opacity motion-reduce:transition-none focus-visible:opacity-100 group-focus-within/transcript-menu:opacity-100 group-hover/transcript-menu:opacity-100 group-data-[state=open]/transcript-menu:opacity-100'

// A finished message's context menu plus the ghost Copy and More actions buttons in a row whose
// height is reserved while streaming too, so the transcript never jumps when a reply finishes. The
// buttons mount on first pointer or focus entry; until then one native placeholder is the Tab stop
// (a bubble cannot take focus), and it hands focus to the real Copy button once that mounts (#471).
export function MessageMenu({ id, text, streaming = false, sessionId, align = 'start', entryActions, children }: MessageMenuProps) {
  const { actions: matched, arm } = useMessageActions(id)
  const entry = entryActions ? matched : null
  const canCopy = !streaming && text.trim() !== ''
  const [armed, setArmed] = React.useState(false)
  const focusOnArmRef = React.useRef(false)
  const rowRef = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    if (armed && focusOnArmRef.current) {
      focusOnArmRef.current = false
      rowRef.current?.querySelector('button')?.focus()
    }
  }, [armed])

  const snippet = messageSnippet(text)
  const copyLabel = snippet ? `Copy message: ${snippet}` : 'Copy message'
  const menuOpener = () => rowRef.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]') ?? null
  const items = (kind: MenuKind) => (
    <>
      {actionMenuItem('transcript.copy-message', { kind, onSelect: () => void copyLinkText(text, 'Message copied', NOTHING) })}
      {actionMenuItem('transcript.copy-message-plain', { kind, onSelect: () => void copyLinkText(markdownToPlainText(text), 'Message copied as plain text', NOTHING) })}
      {entry && entryActions && (
        <>
          {menuSeparator(kind)}
          {entryActionItems(kind, entry, entryActions, menuOpener)}
        </>
      )}
      {sessionId ? <ScrollToPromptItem sessionId={sessionId} messageId={id} kind={kind} /> : null}
    </>
  )

  return (
    <TranscriptMenu
      disabled={streaming}
      items={items}
      onArm={() => {
        setArmed(true)
        if (entryActions) arm()
      }}
    >
      {children}
      <div ref={rowRef} className={cn('mt-1 flex h-6 items-center gap-1', align === 'end' ? 'justify-end pr-10' : 'justify-start')}>
        {canCopy &&
          (armed ? (
            <>
              <CopyButton getText={() => text} label={copyLabel} announcement="Message copied" className={REVEAL_CLASS} />
              {entry && entryActions && <EntryActionButtons actions={entry} set={entryActions} snippet={snippet} className={REVEAL_CLASS} />}
              <TranscriptKebab items={items} align={align} label={snippet ? `More actions for ${snippet}` : 'More actions'} className={REVEAL_CLASS} />
            </>
          ) : (
            <IconButton
              label={copyLabel}
              size="icon-xs"
              className={cn('shrink-0', REVEAL_CLASS)}
              onClick={() => void copyLinkText(text, 'Message copied', NOTHING)}
              onFocus={() => {
                focusOnArmRef.current = true
                setArmed(true)
                if (entryActions) arm()
              }}
            >
              <CopyIcon aria-hidden />
            </IconButton>
          ))}
      </div>
      {entry?.error && (
        <InlineStatus tone="error" density="compact" className={cn('p-0', align === 'end' && 'pr-10 text-right')}>
          {entry.error}
        </InlineStatus>
      )}
    </TranscriptMenu>
  )
}