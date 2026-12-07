// One labelled Settings switch row (ADR 0003, reusable components): a label, a muted description
// wired to the switch through `aria-describedby`, and the switch itself on the right. Shared by
// the Settings sections instead of each repeating the same markup.
import type { ReactNode } from 'react'
import { SettingRow } from '@/components/settings/SettingRow'
import type { SettingIcon } from '@/components/settings/SettingRow'
import { Switch } from '@/components/ui/switch'

interface SettingSwitchRowProps {
  id: string
  label: string
  /** Text, or text with a small inline status (for example `GhStackNotice`). */
  description: ReactNode
  /** Why the switch is disabled. Shown at full strength (the description dims with the row) and described by the switch. */
  note?: ReactNode
  /** The id of a note another row shows, when this row's switch is disabled for the same reason. */
  describedBy?: string
  checked: boolean
  icon?: SettingIcon
  /** The switch cannot be changed; the row dims. Say why in `note`, which the switch points at. */
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
}

/** The id `SettingSwitchRow` gives its `note`, for a sibling switch's `describedBy`. */
export function switchNoteId(id: string): string {
  return `${id}-note`
}

export function SettingSwitchRow({ id, label, description, note, describedBy, checked, icon, disabled = false, onCheckedChange }: SettingSwitchRowProps) {
  const described = [`${id}-description`, note ? switchNoteId(id) : undefined, describedBy].filter(Boolean).join(' ')
  return (
    <SettingRow
      id={id}
      label={label}
      description={description}
      note={note ? <span id={switchNoteId(id)} className="text-xs text-muted-foreground">{note}</span> : undefined}
      icon={icon}
      disabled={disabled}
    >
      <Switch id={id} aria-describedby={described} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
    </SettingRow>
  )
}
