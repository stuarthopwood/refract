// A Manager's side-question answer (FR-712): the latest side chat record shown as its own block between the
// transcript and the composer. It reads the side chat records and never touches the transcript, so a
// Manager's work is unchanged by the question.
import { useEffect } from 'react'
import { MessageCircleQuestionIcon, TriangleAlertIcon } from 'lucide-react'
import { SideChatAnswer } from '@/features/right-pane/side-chat/SideChatAnswer'
import { INSET_FOCUS_RING_CLASS } from '@/components/ui/focus-classes'
import { useSessionsStore, useSideChatStore } from '@/state'
import type { SideChatRecord } from '../../../shared/frames'
import { stripSteerInstruction } from '../../../shared/side-chat-inject'

const NOT_INJECTABLE = 'A Manager takes side questions only.'

function AnswerBody({ record }: { record: SideChatRecord }) {
  if (record.status === 'error') {
    return (
      <div className="flex items-start gap-2 text-sm text-destructive">
        <TriangleAlertIcon aria-hidden className="mt-1 size-4 shrink-0" />
        <span>{record.error ?? 'The side question failed.'}</span>
      </div>
    )
  }
  if (record.status === 'cancelled') return <p className="text-sm text-muted-foreground">Cancelled.</p>
  if (record.status === 'interrupted') return <p className="text-sm text-muted-foreground">Interrupted.</p>
  if (record.status === 'running' && !record.answer) return <p className="text-sm text-muted-foreground">Thinking…</p>
  return (
    <SideChatAnswer
      recordId={record.id}
      text={record.answer ?? ''}
      streaming={record.status === 'running'}
      sent={false}
      blockedReason={NOT_INJECTABLE}
      onInject={() => undefined}
    />
  )
}

// Only the status is announced; the streaming tokens stay outside the live region so they are not read out piecemeal.
function statusText(record: SideChatRecord): string {
  if (record.status === 'error') return record.error ?? 'The side question failed.'
  if (record.status === 'cancelled') return 'Side question cancelled.'
  if (record.status === 'interrupted') return 'Side question interrupted.'
  if (record.status === 'running') return record.answer ? 'Answering…' : 'Thinking…'
  return 'Answer ready.'
}

export function SideQuestionAnswer({ sessionId }: { sessionId: string }) {
  const record = useSideChatStore((s) => s.bySession[sessionId]?.records.at(-1))
  const loaded = useSideChatStore((s) => s.bySession[sessionId]?.loaded ?? false)
  const loadHistory = useSideChatStore((s) => s.loadHistory)
  const sessionStatus = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status)
  // The composer asks only once history has loaded, and the panel that normally loads it may be closed.
  // A load before the agent starts leaves `loaded` false, so a status change retries it.
  useEffect(() => {
    if (!loaded) void loadHistory(sessionId)
  }, [sessionId, loaded, sessionStatus, loadHistory])
  if (!record) return null
  return (
    <section aria-label="Side question answer" tabIndex={0} className={`flex max-h-48 shrink-0 flex-col gap-1 overflow-y-auto border-t border-divider px-4 py-2 ${INSET_FOCUS_RING_CLASS}`}>
      <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <MessageCircleQuestionIcon aria-hidden className="size-4 shrink-0" />
        <span className="sr-only">You asked: </span>
        <span className="min-w-0 truncate">{stripSteerInstruction(record.question)}</span>
      </p>
      <p role="status" className="sr-only">{statusText(record)}</p>
      <AnswerBody record={record} />
    </section>
  )
}
