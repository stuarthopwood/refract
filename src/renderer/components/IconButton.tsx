import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

type IconButtonProps = Omit<React.ComponentProps<typeof Button>, 'aria-label' | 'children'> & {
  /** Names the control: the aria-label and the tooltip text are always the same string. */
  label: string
  /** Why the control is unavailable (or a longer hint): shown under the label in the tooltip and read as the accessible description. */
  description?: string
  /** Keys of the shortcut, shown as Kbd in the tooltip. */
  shortcut?: string[]
  side?: React.ComponentProps<typeof TooltipContent>['side']
  children: React.ReactNode
}

// Display key to its aria-keyshortcuts name.
const KEY_SHORTCUT_NAMES: Record<string, string> = { Ctrl: 'Control', Esc: 'Escape', Cmd: 'Meta', Del: 'Delete' }

/** The one icon-only button: ghost, 24px, with the Tooltip every icon-only control requires (#579). */
export function IconButton({ label, description, shortcut, side, variant = 'ghost', size = 'icon-sm', type, asChild, children, ...props }: IconButtonProps) {
  const descriptionId = React.useId()
  const keyShortcuts = shortcut?.map((key) => KEY_SHORTCUT_NAMES[key] ?? key).join('+')
  // A forwarded type="button" is invalid on the <a> an asChild child renders.
  const buttonType = asChild ? type : (type ?? 'button')
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type={buttonType}
            asChild={asChild}
            variant={variant}
            size={size}
            aria-keyshortcuts={keyShortcuts}
            aria-describedby={description ? descriptionId : undefined}
            {...props}
            aria-label={label}
          >
            {children}
          </Button>
        </TooltipTrigger>
        <TooltipContent side={side}>
          {label}
          {description && <span className="block text-xs opacity-80">{description}</span>}
          {shortcut && (
            <KbdGroup>
              {shortcut.map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
            </KbdGroup>
          )}
        </TooltipContent>
      </Tooltip>
      {description && (
        <span id={descriptionId} className="sr-only">
          {description}
        </span>
      )}
    </>
  )
}
