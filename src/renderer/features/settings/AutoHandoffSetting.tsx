// #2670: at 500 model calls the agent hands off to a fresh Conversation by itself; this switch turns that off.
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'

export function AutoHandoffSetting() {
  const autoHandoff = useSettingsStore((state) => state.settings.autoHandoff !== false)
  const setAutoHandoff = useSettingsStore((state) => state.setAutoHandoff)
  return (
    <SettingSwitchRow
      id="auto-handoff-toggle"
      label="Automatic handoff"
      description="At 500 model calls the agent hands off to a fresh conversation when it is safe, carrying a summary. On applies from the next conversation; off applies at once."
      checked={autoHandoff}
      onCheckedChange={(checked) => void setAutoHandoff(checked)}
    />
  )
}
