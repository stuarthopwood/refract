// Issue #1205 (FR-107): Settings > Sessions. "Show the Agent stopped bar" only hides the bar
// above the composer (`useAgentStoppedBanner.ts`); a stopped Session still always opens history-only.
import { useEffect } from 'react'
import { GhStackNotice } from '@/components/GhStackNotice'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'
import { useGhStackStore } from '@/state/gh-stack-store'
import { AutoHandoffSetting } from './AutoHandoffSetting'
import { ConversationCleanupGroup } from './ConversationCleanupGroup'
import { DirectorMcpAllowGroup } from './DirectorMcpAllowGroup'
import { DirectorStrictGroup } from './DirectorStrictGroup'
import { DefaultWorkingModeGroup } from './DefaultWorkingModeGroup'
import { AgentPersonasGroup } from './AgentPersonasGroup'
import { IdleStopGroup } from './IdleStopGroup'
import { LeftoverWorktreesGroup } from './LeftoverWorktreesGroup'
import { SessionCleanupGroup } from './SessionCleanupGroup'
import { UseManagersGroup } from './UseManagersGroup'

export function SessionsSection() {
  const showAgentStoppedBar = useSettingsStore((state) => state.settings.showAgentStoppedBar !== false)
  const setShowAgentStoppedBar = useSettingsStore((state) => state.setShowAgentStoppedBar)
  const summariseAgentCards = useSettingsStore((state) => state.settings.summariseAgentCards !== false)
  const setSummariseAgentCards = useSettingsStore((state) => state.setSummariseAgentCards)
  const aiCommitMessage = useSettingsStore((state) => state.settings.aiCommitMessage === true)
  const setAiCommitMessage = useSettingsStore((state) => state.setAiCommitMessage)
  const stackedPullRequests = useSettingsStore((state) => state.settings.stackedPullRequests !== false)
  const setStackedPullRequests = useSettingsStore((state) => state.setStackedPullRequests)
  // Re-probed each time Settings opens, so an extension installed outside Refract shows as ready.
  useEffect(() => {
    void useGhStackStore.getState().load()
  }, [])

  return (
    <SettingsPage title="Sessions" intro="Opening a stopped Session shows its saved history without starting the agent. A Session stopped for being idle starts again when you open it or send a message.">
      <SettingsGroup title="Agent stopped bar">
        <SettingSwitchRow
          id="show-agent-stopped-bar-toggle"
          label="Show the Agent stopped bar"
          description="A bar above the message box with Start agent. Off hides it; sending a message still starts the agent."
          checked={showAgentStoppedBar}
          onCheckedChange={(checked) => void setShowAgentStoppedBar(checked)}
        />
      </SettingsGroup>
      <SettingsGroup title="Subagents card">
        <SettingSwitchRow
          id="summarise-agent-cards-toggle"
          label="Summarise agent cards with the tiny model"
          description="Short agent summaries from your tiny model, including each agent's result. Off uses a plain excerpt and sends nothing."
          checked={summariseAgentCards}
          onCheckedChange={(checked) => void setSummariseAgentCards(checked)}
        />
      </SettingsGroup>
      <SettingsGroup title="Commit messages">
        <SettingSwitchRow
          id="ai-commit-message-toggle"
          label="AI commit message"
          description="Adds a Generate button to the commit box. It sends your staged diff (or all changes when nothing is staged) to your commit model's provider; secret-looking files are left out. Off sends nothing."
          checked={aiCommitMessage}
          onCheckedChange={(checked) => void setAiCommitMessage(checked)}
        />
      </SettingsGroup>
      <SettingsGroup title="Stacked pull requests">
        <SettingSwitchRow
          id="stacked-pull-requests-toggle"
          label="Use stacked pull requests"
          description={
            <span className="flex flex-col gap-1">
              <span>Sessions open pull requests with gh stack, and Merge merges a stack together. Needs the gh-stack extension.</span>
              <GhStackNotice layout="inline" onInstalled={() => document.getElementById('stacked-pull-requests-toggle')?.focus()} />
            </span>
          }
          checked={stackedPullRequests}
          onCheckedChange={(checked) => void setStackedPullRequests(checked)}
        />
      </SettingsGroup>
      <SettingsGroup title="Long Conversations">
        <AutoHandoffSetting />
      </SettingsGroup>
      <DefaultWorkingModeGroup />
      <UseManagersGroup />
      <AgentPersonasGroup />
      <DirectorStrictGroup />
      <DirectorMcpAllowGroup />
      <IdleStopGroup />
      <SessionCleanupGroup />
      <ConversationCleanupGroup />
      <LeftoverWorktreesGroup />
    </SettingsPage>
  )
}
