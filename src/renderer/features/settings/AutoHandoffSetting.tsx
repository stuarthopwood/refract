// At 500 model calls the agent hands off to a fresh Conversation by itself; this switch turns that off.
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'

export function AutoHandoffSetting() {
  const autoHandoff = useSettingsStore((state) => state.settings.autoHandoff !== false)
  const setAutoHandoff = useSettingsStore((state) => state.setAutoHandoff)
  return (
    <SettingSwitchRow
      id="auto-handoff-toggle"
      label="Automatic handoff"
      description="At 500 model calls, the agent hands off to a fresh Conversation when it is idle and carries a summary. Running subagents are stopped. On applies from the next Conversation. Off applies at once."
      checked={autoHandoff}
      onCheckedChange={(checked) => void setAutoHandoff(checked)}
    />
  )
}
