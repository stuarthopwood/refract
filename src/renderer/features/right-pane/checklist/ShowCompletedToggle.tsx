import { EyeIcon, EyeOffIcon } from 'lucide-react'
import { Toggle } from '@/components/ui/toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { TOOLBAR_BUTTON_CLASS } from '@/components/toolbarButtonClass'

interface ShowCompletedToggleProps {
  pressed: boolean
  onPressedChange: (pressed: boolean) => void
}

/** The tab bar's icon-only Show completed toggle for Mine and All, sized like the Session list's Show hidden toggle so it fits beside the tabs in a narrow pane. */
export function ShowCompletedToggle({ pressed, onPressedChange }: ShowCompletedToggleProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle variant="subtle" size="icon-xs" pressed={pressed} onPressedChange={onPressedChange} aria-label="Show completed" className={`shrink-0 ${TOOLBAR_BUTTON_CLASS}`}>
          {pressed ? <EyeIcon aria-hidden /> : <EyeOffIcon aria-hidden />}
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>Show completed steps</TooltipContent>
    </Tooltip>
  )
}
