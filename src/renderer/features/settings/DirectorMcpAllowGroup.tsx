// The MCP tools a Director launch still leaves callable (FR-687). Without an entry here the launch
// denies every MCP tool; the list is read at launch, so it never changes a Director already running.
import { StringListEditor } from '@/components/StringListEditor'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { useSettingsStore } from '@/state'
import { mcpToolNameError } from './DirectorMcpAllowGroup.model'

const NO_NAMES: string[] = []

export function DirectorMcpAllowGroup() {
  const names = useSettingsStore((state) => state.settings.directorMcpAllow ?? NO_NAMES)
  const setDirectorMcpAllow = useSettingsStore((state) => state.setDirectorMcpAllow)
  return (
    <SettingsGroup title="Director MCP tools">
      <SettingRow
        id="director-mcp-allow"
        label="Allowed MCP tools"
        description="A Director cannot use MCP tools unless you list the exact tool name here, for example mcp__server__tool. Staff are also limited by this list. Applies from the next Director launch."
        labelAsText
        layout="stacked"
      >
        <StringListEditor
          label="Allowed MCP tools"
          items={names}
          onChange={setDirectorMcpAllow}
          validate={mcpToolNameError}
          placeholder="mcp__server__tool"
          emptyText="No MCP tools allowed."
        />
      </SettingRow>
    </SettingsGroup>
  )
}
