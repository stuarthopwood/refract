import * as React from 'react'
import { Toolbar as ToolbarPrimitive } from 'radix-ui'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export interface ToolbarIconButtonProps extends Omit<React.ComponentProps<typeof Button>, 'children' | 'onClick'> {
  label: string
  Icon: LucideIcon
  shortcut?: string
  /** Sentence under the label in the tooltip, for a hint the name cannot carry. */
  hint?: string
  /** `aria-pressed`: set for a toggle, left undefined for a plain action. */
  pressed?: boolean
  onPress: () => void
}

/** One icon button of a Markdown formatting toolbar, with its tooltip. It forwards its ref and props so a menu trigger can wrap it. */
export const ToolbarIconButton = React.forwardRef<HTMLButtonElement, ToolbarIconButtonProps>(function ToolbarIconButton(
  { label, Icon, shortcut, hint, pressed, onPress, ...props },
  ref
) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToolbarPrimitive.Button asChild>
          <Button
            {...props}
            ref={ref}
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            aria-keyshortcuts={shortcut}
            aria-pressed={pressed}
            // Keep the editor's selection: a mouse press on the button must not blur it.
            onMouseDown={(event) => event.preventDefault()}
            onClick={onPress}
          >
            <Icon aria-hidden="true" />
          </Button>
        </ToolbarPrimitive.Button>
      </TooltipTrigger>
      <TooltipContent>
        {label}
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
        {hint ? <span className="block text-xs opacity-80">{hint}</span> : null}
      </TooltipContent>
    </Tooltip>
  )
})
