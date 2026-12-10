// Settings > MCP servers (#2155, FR-242, FR-250): per server an Enabled switch and, for a server
// omp reads from its own files, an Instructions switch, for the global default or for one Project.
// Tool counts only: the spec forbids a token estimate (SC-054). Each switch writes only its own field.
import { useEffect, useRef, useState } from 'react'
import { SkeletonLines } from '@/components/LoadingSkeletons'
import { InlineStatus } from '@/components/InlineStatus'
import { OptionSelect } from '@/components/OptionSelect'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { SettingSwitchRow, switchNoteId } from '@/components/SettingSwitchRow'
import { Button } from '@/components/ui/button'
import { useRepositoriesStore } from '@/state'
import type { Repository } from '../../../shared/model'
import type { McpPolicyView, McpServerRow } from '../../../shared/mcpPolicy'
import { useMcpPolicy } from './useMcpPolicy'
import type { McpPolicyController } from './useMcpPolicy'

export const APPLIES_LINE = 'Applies to new and restarted Sessions'
const GLOBAL_SCOPE_LABEL = 'Global default'
const RESET_HINT_ID = 'mcp-policy-reset-hint'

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

interface ServerRowsProps {
  server: McpServerRow
  index: number
  repositoryId: string | null
  view: McpPolicyView
  onSwitch(name: 'enabled' | 'instructions', value: boolean): void
}

function ServerRows({ server, index, repositoryId, view, onSwitch }: ServerRowsProps) {
  const overrides = projectOverrides(view, repositoryId, server.name)
  // The " · <where the value comes from>" suffix; the global scope has no override to name.
  const source = (overridden: boolean): string => (repositoryId === null ? '' : overridden ? ' · Project override' : ' · Global default')
  const blocked = server.unavailableReason !== null
  const lead = server.fromNativeFiles ? toolCountText(server.toolCount) : `${toolCountText(server.toolCount)} · Seen only in a Session, so only Enabled applies`
  const enabledId = `mcp-server-${index}-enabled`
  return (
    <>
      {/* The reason shows once, on the first switch; the Instructions switch points at it. */}
      <SettingSwitchRow
        id={enabledId}
        label={`${server.name} enabled`}
        description={`${lead}${source(overrides.enabled)}`}
        note={server.unavailableReason}
        checked={server.enabled}
        disabled={blocked}
        onCheckedChange={(checked) => onSwitch('enabled', checked)}
      />
      {server.fromNativeFiles && (
        <SettingSwitchRow
          id={`mcp-server-${index}-instructions`}
          label={`${server.name} instructions`}
          description={`Sends this server's instructions to the model${source(overrides.instructions)}`}
          describedBy={blocked ? switchNoteId(enabledId) : undefined}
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
  const { load, retrying, retry, setSwitch, reset } = controller
  const [announced, setAnnounced] = useState<{ repositoryId: string | null; text: string } | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const wasRetrying = useRef(false)
  const names = new Map(repositories.map((repository) => [repository.id, repository.name]))
  const overridden = load.status === 'ready' && hasProjectOverride(load.view, repositoryId)
  const scopeName = repositoryId === null ? GLOBAL_SCOPE_LABEL : (names.get(repositoryId) ?? 'this Project')
  // The live region always holds the current scope, so choosing another scope is announced as a text change; a reset result replaces it until the next switch.
  const liveText = announced?.repositoryId === repositoryId ? announced.text : `Showing the policy for ${scopeName}`
  const projectReason = load.status === 'ready' && load.view.unavailableReason ? load.view.unavailableReason : null

  // A successful Retry unmounts the Retry button, which would drop focus to <body>; the group heading takes it instead.
  useEffect(() => {
    if (wasRetrying.current && !retrying && load.status === 'ready') headingRef.current?.focus()
    wasRetrying.current = retrying
  }, [retrying, load.status])

  const resetToGlobal = async (): Promise<void> => {
    if (await reset()) setAnnounced({ repositoryId, text: `Reset ${scopeName} to the global default` })
  }

  return (
    <SettingsGroup title="Servers" description={APPLIES_LINE} headingRef={headingRef}>
      <SettingRow id="mcp-policy-scope" label="Policy for" description="The global default, or one Project's own choices." labelAsText>
        <div role="group" aria-labelledby="mcp-policy-scope-label" aria-describedby="mcp-policy-scope-description" className="flex min-w-0 items-center gap-2">
          <OptionSelect
            label="Policy for"
            anyLabel={GLOBAL_SCOPE_LABEL}
            value={repositoryId}
            options={repositories.map((repository) => repository.id)}
            optionLabel={(id) => names.get(id) ?? ''}
            onChange={onPick}
          />
          {repositoryId !== null && (
            <>
              {/* Stays mounted, aria-disabled, so activating it never strands focus on <body>; the hint says why it is inactive. */}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Use the global default for ${scopeName}`}
                aria-disabled={!overridden}
                aria-describedby={overridden ? undefined : RESET_HINT_ID}
                className="aria-disabled:opacity-50"
                onClick={() => overridden && void resetToGlobal()}
              >
                Use the global default
              </Button>
              {!overridden && (
                <span id={RESET_HINT_ID} className="sr-only">
                  {load.status === 'ready' ? `${scopeName} has no choices of its own, so it already follows the global default` : 'Available once the servers have loaded'}
                </span>
              )}
            </>
          )}
          <div role="status" aria-live="polite" className="sr-only">
            {liveText}
          </div>
        </div>
      </SettingRow>
      {load.status === 'loading' && <SkeletonLines announce label="Loading MCP servers…" widths={['w-48', 'w-40']} className="py-4" />}
      {load.status === 'error' && (
        <div className="flex items-center gap-2 py-4">
          <InlineStatus tone="error" density="compact">
            Could not load MCP servers: {load.message}
          </InlineStatus>
          {/* `loading` keeps the button mounted and focusable (aria-disabled, no `disabled`) while the retry runs. */}
          <Button type="button" variant="ghost" size="sm" loading={retrying} onClick={retry}>
            Retry
          </Button>
        </div>
      )}
      {projectReason !== null && (
        <InlineStatus density="compact" className="py-4">
          {projectReason}
        </InlineStatus>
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
            onSwitch={(name, value) => {
              setAnnounced(null)
              void setSwitch(server.name, name, value)
            }}
          />
        ))}
    </SettingsGroup>
  )
}
