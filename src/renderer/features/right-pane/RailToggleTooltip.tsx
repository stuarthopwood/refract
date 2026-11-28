import { Kbd } from '@/components/ui/kbd'

interface RailToggleTooltipProps {
  /** The action a click performs now ("Hide chat", "Show right pane"), not the control's name. */
  verb: string
  shortcut: string
  /** Why the toggle is inert; the line appears only when there is one. */
  disabledReason?: string | null
}

/** Tooltip body shared by the two fixed rail toggles: the action, its shortcut and, when inert, the reason. */
export function RailToggleTooltip({ verb, shortcut, disabledReason }: RailToggleTooltipProps) {
  return (
    <>
      {verb} <Kbd>{shortcut}</Kbd>
      {disabledReason ? <span className="block">{disabledReason}</span> : null}
    </>
  )
}
