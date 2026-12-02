import { PanelRightCloseIcon, PanelRightOpenIcon } from 'lucide-react'
import { RailIconButton } from '@/components/RailIconButton'
import { RailToggleTooltip } from './RailToggleTooltip'
import { RIGHT_PANE_TOGGLE_SHORTCUT } from './rail-toggle-shortcuts'

interface RightPaneToggleButtonProps {
  open: boolean
  onToggle: () => void
}

export function rightPaneToggleVerb(open: boolean): string {
  return open ? 'Hide right pane' : 'Show right pane'
}

/** Presentational half, so the markup is testable without stores. The glyph and tooltip name the action a click performs. */
export function RightPaneToggleButton({ open, onToggle }: RightPaneToggleButtonProps) {
  return (
    <RailIconButton
      // The name stays put: `aria-expanded` carries the state, so a verb here would announce it twice.
      label="Right pane"
      tooltip={<RailToggleTooltip verb={rightPaneToggleVerb(open)} shortcut={RIGHT_PANE_TOGGLE_SHORTCUT.text} />}
      data-rail-toggle
      aria-expanded={open}
      aria-keyshortcuts={RIGHT_PANE_TOGGLE_SHORTCUT.aria}
      onClick={onToggle}
    >
      {open ? <PanelRightCloseIcon aria-hidden /> : <PanelRightOpenIcon aria-hidden />}
    </RailIconButton>
  )
}
