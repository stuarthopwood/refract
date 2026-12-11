// At 500 model calls Refract hands off to a fresh Conversation by itself; this switch turns that off.
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'

export function AutoHandoffSetting() {
  const autoHandoff = useSettingsStore((state) => state.settings.autoHandoff !== false)
  const setAutoHandoff = useSettingsStore((state) => state.setAutoHandoff)
  return (
    <SettingSwitchRow
      id="auto-handoff-toggle"
      label="Automatic handoff"
      description="At 500 model calls, Refract hands off to a fresh Conversation when the Session is idle, carrying a summary, and stops running subagents. Turning it on takes effect in the next Conversation; turning it off takes effect straight away."
      checked={autoHandoff}
      onCheckedChange={(checked) => void setAutoHandoff(checked)}
    />
  )
}
