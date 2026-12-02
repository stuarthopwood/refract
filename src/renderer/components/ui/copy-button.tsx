import * as React from "react"
import { CheckIcon, CopyIcon, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { COMPOSER_BUTTON_FOCUS_CLASS } from "@/components/ui/composerFocus"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useCopyToClipboard } from "@/lib/use-copy-to-clipboard"

export interface CopyButtonProps {
  getText?: () => string
  onCopy?: () => Promise<boolean>
  label: string
  announcement: string
  className?: string
  tabIndex?: number
  disabled?: boolean
  icon?: LucideIcon
  /** Shows `label` as visible text on a ghost button; the accessible name is then the visible text. */
  showLabel?: boolean
}

export function CopyButton({ getText, onCopy, label, announcement, className, tabIndex, disabled, icon: Icon = CopyIcon, showLabel = false }: CopyButtonProps) {
  const { copied, polite, assertive, copy } = useCopyToClipboard(announcement)

  function handleCopy(event: React.MouseEvent<HTMLButtonElement>): void {
    // stopPropagation keeps a click here from reaching the region this button copies from.
    event.stopPropagation()
    void copy({ getText, onCopy })
  }

  const name = copied ? "Copied" : label

  const icon = copied ? <CheckIcon aria-hidden /> : <Icon aria-hidden />

  return (
    <>
      {showLabel ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          tabIndex={tabIndex}
          disabled={disabled}
          onClick={handleCopy}
          className={cn("shrink-0", className)}
        >
          {icon}
          {name}
        </Button>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild aria-describedby={undefined}>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={name}
              tabIndex={tabIndex}
              disabled={disabled}
              onClick={handleCopy}
              className={cn("shrink-0", COMPOSER_BUTTON_FOCUS_CLASS, className)}
            >
              {icon}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{name}</TooltipContent>
        </Tooltip>
      )}
      <span aria-live="polite" aria-atomic="true" className="sr-only">
        {polite}
      </span>
      <span aria-live="assertive" aria-atomic="true" className="sr-only">
        {assertive}
      </span>
    </>
  )
}
