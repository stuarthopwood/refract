// Settings > MCP servers (#2155, FR-242, FR-250): per server an Enabled switch and, for a server
// omp reads from its own files, an Instructions switch, for the global default or for one Project.
// Tool counts only: the spec forbids a token estimate (SC-054). Each switch writes only its own field.
import { useState } from 'react'
import type { ReactNode } from 'react'
import { SkeletonLines } from '@/components/LoadingSkeletons'
import { InlineStatus } from '@/components/InlineStatus'
import { OptionSelect } from '@/components/OptionSelect'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { Button } from '@/components/ui/button'
import { useRepositoriesStore } from '@/state'
import type { McpPolicyView, McpServerRow, Repository } from '../../../shared/model'
import { useMcpPolicy } from './useMcpPolicy'
import type { McpPolicyController } from './useMcpPolicy'

export const APPLIES_LINE = 'Applies to new and restarted Sessions'
const GLOBAL_SCOPE_LABEL = 'Global default'

/** The count a Session reported, or "unknown" before any Session has run. */
export function toolCountText(toolCount: number | null): string {
  if (toolCount === null) return 'Tools: unknown'
  return toolCount === 1 ? '1 tool' : `${toolCount} tools`
}

/** Which of a server's switches the Project sets itself; a switch it leaves unset follows the global default. */
export function projectOverrides(view: McpPolicyView, repositoryId: string | null, server: string): { enabled: boolean; instructions: boolean } {
  const policy = repositoryId === null ? undefined : view.projects.find((project) => project.repositoryId === repositoryId)?.policy[server]
  return { enabled: policy?.enabled !== undefined, instructions: policy?.instructions !== undefined }
}

export function hasProjectOverride(view: McpPolicyView, repositoryId: string | null): boolean {
  if (repositoryId === null) return false
  const policy = view.projects.find((project) => project.repositoryId === repositoryId)?.policy ?? {}
  return Object.values(policy).some((server) => server.enabled !== undefined || server.instructions !== undefined)
}

function describeRow(lead: string, source: string | null, reason: string | null): ReactNode {
  return (
    <>
      {source === null ? lead : `${lead} · ${source}`}
      {reason !== null && <span className="block">{reason}</span>}
    </>
  )
}

interface ServerRowsProps {
  server: McpServerRow
  index: number
  repositoryId: string | null
  view: McpPolicyView
  onSwitch(name: 'enabled' | 'instructions', value: boolean): void
}

function ServerRows({ server, index, repositoryId, view, onSwitch }: ServerRowsProps) {
  const overrides = projectOverrides(view, repositoryId, server.name)
  const source = (overridden: boolean): string | null => (repositoryId === null ? null : overridden ? 'Project override' : 'Global default')
  const blocked = server.unavailableReason !== null
  const lead = server.fromNativeFiles ? toolCountText(server.toolCount) : `${toolCountText(server.toolCount)} · Seen only in a Session, so only Enabled applies`
  return (
    <>
      <SettingSwitchRow
        id={`mcp-server-${index}-enabled`}
        label={`${server.name} enabled`}
        description={describeRow(lead, source(overrides.enabled), server.unavailableReason)}
        checked={server.enabled}
        disabled={blocked}
        onCheckedChange={(checked) => onSwitch('enabled', checked)}
      />
      {server.fromNativeFiles && (
        <SettingSwitchRow
          id={`mcp-server-${index}-instructions`}
          label={`${server.name} instructions`}
          description={describeRow("Sends this server's instructions to the model", source(overrides.instructions), server.unavailableReason)}
          checked={server.instructions}
          disabled={blocked}
          onCheckedChange={(checked) => onSwitch('instructions', checked)}
        />
      )}
    </>
  )
}

export function McpPolicySection() {
  const repositories = useRepositoriesStore((state) => state.repositories)
  const [picked, setPicked] = useState<string | null>(null)
  // A Project removed while picked falls back to the global default rather than writing to a stale id.
  const repositoryId = picked !== null && repositories.some((repository) => repository.id === picked) ? picked : null
  const controller = useMcpPolicy(repositoryId)
  return (
    <SettingsPage title="MCP servers" intro="Choose which MCP servers each Session mounts, and whether each sends its instructions to the model.">
      <McpPolicyGroup repositories={repositories} repositoryId={repositoryId} onPick={setPicked} controller={controller} />
    </SettingsPage>
  )
}

interface McpPolicyGroupProps {
  repositories: Pick<Repository, 'id' | 'name'>[]
  repositoryId: string | null
  onPick(repositoryId: string | null): void
  controller: McpPolicyController
}

export function McpPolicyGroup({ repositories, repositoryId, onPick, controller }: McpPolicyGroupProps) {
  const { load, retry, setSwitch, reset } = controller
  const names = new Map(repositories.map((repository) => [repository.id, repository.name]))
  const overridden = load.status === 'ready' && hasProjectOverride(load.view, repositoryId)

  return (
    <SettingsGroup title="Servers" description={APPLIES_LINE}>
      <SettingRow id="mcp-policy-scope" label="Policy for" description="The global default, or one Project's own choices." labelAsText>
        <div role="group" aria-labelledby="mcp-policy-scope-label" className="flex min-w-0 items-center gap-2">
          <OptionSelect
            label="Policy scope"
            anyLabel={GLOBAL_SCOPE_LABEL}
            value={repositoryId}
            options={repositories.map((repository) => repository.id)}
            optionLabel={(id) => names.get(id) ?? ''}
            onChange={onPick}
          />
          {repositoryId !== null && (
            // Stays mounted, aria-disabled, so activating it never strands focus on <body>.
            <Button type="button" variant="ghost" size="sm" aria-disabled={!overridden} className="aria-disabled:opacity-50" onClick={() => overridden && void reset()}>
              Use the global default
            </Button>
          )}
        </div>
      </SettingRow>
      {load.status === 'loading' && <SkeletonLines announce label="Loading MCP servers…" widths={['w-48', 'w-40']} className="py-4" />}
      {load.status === 'error' && (
        <div className="flex items-center gap-2 py-4">
          <InlineStatus tone="error" density="compact">
            Could not load MCP servers: {load.message}
          </InlineStatus>
          <Button type="button" variant="ghost" size="sm" onClick={retry}>
            Retry
          </Button>
        </div>
      )}
      {load.status === 'ready' && load.view.servers.length === 0 && (
        <InlineStatus density="compact" className="py-4">
          No MCP servers found in your omp config or in a running Session.
        </InlineStatus>
      )}
      {load.status === 'ready' &&
        load.view.servers.map((server, index) => (
          <ServerRows
            key={server.name}
            server={server}
            index={index}
            repositoryId={repositoryId}
            view={load.view}
            onSwitch={(name, value) => void setSwitch(server.name, name, value)}
          />
        ))}
    </SettingsGroup>
  )
}
