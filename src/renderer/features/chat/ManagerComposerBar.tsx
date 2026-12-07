// The strip above a Manager's composer: the mode's visible name (never colour alone, FR-713) and the
// Tell the Director button, the only way to give a Manager's Director an instruction (FR-715).
import { useState } from 'react'
import { MessageCircleQuestionIcon, SendIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDraftStore, useSessionsStore } from '@/state'
import { SIDE_QUESTION_LABEL, TELL_DIRECTOR_LABEL } from './composer-mode'
import { tellDirector } from './tellDirector'

export function ManagerComposerBar({ sessionId }: { sessionId: string }) {
  const draft = useDraftStore((s) => s.bySession[sessionId]?.text ?? '')
  const directorId = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.parentSessionId)
  const [telling, setTelling] = useState(false)
  const blocked = telling || draft.trim() === ''

  async function handleTell() {
    if (blocked) return
    setTelling(true)
    try {
      await tellDirector(sessionId, directorId, draft)
    } finally {
      setTelling(false)
    }
  }

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-foreground">
        <MessageCircleQuestionIcon aria-hidden="true" className="size-4 shrink-0" />
        <span className="truncate">{SIDE_QUESTION_LABEL}</span>
      </span>
      <Button type="button" variant="outline" size="sm" aria-disabled={blocked} aria-busy={telling} className="aria-disabled:opacity-50" onClick={() => void handleTell()}>
        <SendIcon aria-hidden="true" />
        {TELL_DIRECTOR_LABEL}
      </Button>
    </div>
  )
}
