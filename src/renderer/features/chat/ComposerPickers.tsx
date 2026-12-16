// The composer's Attach button; the Reasoning levels live in the merged mode pill (#2982).
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { PaperclipIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { attachResolvedPaths, remainingAttachmentSlots } from './attachDroppedPaths'
import { notify } from '@/state'
import { COMPOSER_DISABLED_CLASS, GHOST_FOCUS_CLASS } from './pickerShared'

// Picks OS paths via the native dialog (Tauri's `File` exposes no path) and attaches them through the shared drag-and-drop core. (#926)
export function AttachButton({ sessionId, disabled }: { sessionId: string; disabled: boolean }) {
  async function handlePickFiles() {
    if (disabled) return
    const result = await window.refract.attachments.pickFiles(sessionId)
    if (!result.ok) {
      notify(result.error)
      return
    }
    const paths = result.value
    if (paths.length === 0) return // dialog cancelled
    const remainingSlots = remainingAttachmentSlots(sessionId)
    const capped = paths.slice(0, remainingSlots)
    const resolved = capped.map((filePath) => ({ name: filePath.split(/[\\/]/).pop() ?? filePath, filePath }))
    await attachResolvedPaths(sessionId, resolved, [], paths.length, remainingSlots, false, 'picker')
  }

  const disabledReason = disabled ? 'Start the agent to attach files.' : null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={`Attach files${disabledReason ? `. ${disabledReason}` : ''}`}
          aria-disabled={disabled}
          // The Tooltip would repeat the accessible name via described-by; suppress it.
          aria-describedby={undefined}
          // Dark variant needed so the disabled hover reset beats `ghost`'s `dark:hover:bg-row-hover-bg`; border/cursor match the sibling pickers.
          className={cn(
            'cursor-pointer border-composer-control-border',
            COMPOSER_DISABLED_CLASS,
            'dark:aria-disabled:hover:bg-transparent',
            GHOST_FOCUS_CLASS
          )}
          onClick={() => void handlePickFiles()}
        >
          <PaperclipIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{disabledReason ?? 'Attach files'}</TooltipContent>
    </Tooltip>
  )
}
