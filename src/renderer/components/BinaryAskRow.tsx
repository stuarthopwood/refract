import * as React from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { answeredText, focusInsideAfter, runOnce, shouldTakeFocus, type BinaryAnswer } from './binaryAskGuard'

export interface BinaryAskRowProps {
  question: string
  /** Shown before the question, e.g. role chips. */
  lead?: React.ReactNode
  yesLabel?: string
  noLabel?: string
  /** Either handler may be async; while one runs both buttons are blocked. */
  onYes: () => void | Promise<void>
  onNo: () => void | Promise<void>
  /** Why the buttons do nothing right now, shown as text; they stay focusable so it is read. */
  disabledReason?: string
  /** The caller keeps the answer; set, the buttons give way to "You chose ...". */
  answer?: BinaryAnswer
  className?: string
}

// One inline yes/no question. The caller owns every decision: the wording, what each choice does, when it is disabled and where the answer lives.
export function BinaryAskRow({ question, lead, yesLabel = 'Yes', noLabel = 'No', onYes, onNo, disabledReason, answer, className }: BinaryAskRowProps) {
  const questionId = React.useId()
  const reasonId = React.useId()
  const [busy, setBusy] = React.useState(false)
  const runningRef = React.useRef(false)
  const focusInsideRef = React.useRef(false)
  const answeredRef = React.useRef<HTMLSpanElement>(null)

  // The buttons unmount on answer, which would drop focus to the page; the answered text takes it instead.
  React.useEffect(() => {
    if (!answer) return
    const active = document.activeElement
    if (shouldTakeFocus(focusInsideRef.current, !active || active === document.body)) answeredRef.current?.focus()
    focusInsideRef.current = false
  }, [answer])

  const blocked = disabledReason !== undefined || busy
  const describedBy = disabledReason !== undefined ? reasonId : undefined
  const activate = (handler: () => void | Promise<void>) => {
    void runOnce(runningRef, disabledReason !== undefined, handler, setBusy)
  }

  return (
    <div
      role="group"
      aria-labelledby={questionId}
      onFocusCapture={() => {
        focusInsideRef.current = focusInsideAfter(focusInsideRef.current, { kind: 'focus' })
      }}
      onBlurCapture={(event) => {
        focusInsideRef.current = focusInsideAfter(focusInsideRef.current, {
          kind: 'blur',
          targetConnected: event.target.isConnected,
          movedWithin: event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
        })
      }}
      className={cn('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm', className)}
    >
      {lead}
      <span id={questionId} className="min-w-0 text-foreground [overflow-wrap:anywhere]">
        {question}
      </span>
      {answer ? (
        <span ref={answeredRef} role="status" tabIndex={-1} className="font-medium text-foreground outline-none">
          {answeredText(answer, yesLabel, noLabel)}
        </span>
      ) : (
        <span className="flex items-center gap-2">
          {([
            ['yes', yesLabel, onYes],
            ['no', noLabel, onNo]
          ] as const).map(([choice, label, handler]) => (
            <Button
              key={choice}
              type="button"
              size="xs"
              variant="outline"
              className="aria-disabled:opacity-50"
              aria-disabled={blocked || undefined}
              aria-describedby={describedBy}
              onClick={() => activate(handler)}
            >
              {label}
            </Button>
          ))}
        </span>
      )}
      {!answer && disabledReason !== undefined && (
        <span id={reasonId} className="w-full text-xs text-muted-foreground">
          {disabledReason}
        </span>
      )}
    </div>
  )
}
