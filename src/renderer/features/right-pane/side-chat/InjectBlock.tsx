// The highlighted `<inject>` block in a Side chat answer; its button is the review step before the main session gets the text.
import { useId } from 'react'
import { CheckIcon, CornerUpLeftIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/ui/copy-button'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export const INJECT_SHORTCUT_LABEL = 'Alt+I'

interface InjectBlockProps {
  text: string
  /** False while the answer still streams: the block shows but cannot be sent half-written. */
  complete: boolean
  sent: boolean
  /** Why the block cannot be sent right now; shown as text, never only a disabled look. */
  blockedReason: string | undefined
  /** Undefined where the main session takes no injection (a Manager): the block stays readable and copyable, with no send action. */
  onInject: (() => void) | undefined
}

export function InjectBlock({ text, complete, sent, blockedReason, onInject }: InjectBlockProps) {
  const reasonId = useId()
  const blocked = blockedReason !== undefined
  return (
    <div role="group" aria-label="Steering prompt for the main session" className="flex flex-col gap-2 rounded-lg border border-primary bg-chat-card-bg p-2">
      <p className="whitespace-pre-wrap break-words text-sm">{text}</p>
      {complete && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <CopyButton getText={() => text} label="Copy steering prompt" announcement="Steering prompt copied" />
          {onInject !== undefined &&
            (sent ? (
              <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                <CheckIcon aria-hidden className="size-4" />
                Sent
              </span>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="sm"
                    aria-disabled={blocked}
                    aria-describedby={blocked ? reasonId : undefined}
                    aria-keyshortcuts={INJECT_SHORTCUT_LABEL}
                    className="aria-disabled:opacity-60 focus-visible:aria-disabled:opacity-100"
                    onClick={() => {
                      if (!blocked) onInject()
                    }}
                  >
                    <CornerUpLeftIcon aria-hidden />
                    Inject into main session
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <Kbd>{INJECT_SHORTCUT_LABEL}</Kbd>
                </TooltipContent>
              </Tooltip>
            ))}
        </div>
      )}
      {blocked && !sent && (
        <p id={reasonId} className="text-right text-xs text-muted-foreground">
          {blockedReason}
        </p>
      )}
    </div>
  )
}
