// No jsdom: the group is rendered to a string and each switch is exercised through the props the real
// switch row receives (the PersonalAgentSection.test.ts pattern).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingSwitchRow as SettingSwitchRowComponent } from '@/components/SettingSwitchRow'
import type { McpPolicyView, McpServerRow } from '../../../shared/model'
import { APPLIES_LINE, McpPolicyGroup, hasProjectOverride, projectOverrides, toolCountText } from './McpPolicySection'
import type { McpPolicyLoad } from './useMcpPolicy'

const mocks = vi.hoisted(() => ({
  rows: [] as { id: string; label: string; checked: boolean; disabled?: boolean; onCheckedChange: (checked: boolean) => void }[]
}))

vi.mock('@/state', () => ({ useRepositoriesStore: () => [], useSettingsStore: { getState: () => ({}) }, notify: vi.fn() }))
vi.mock('@/components/SettingSwitchRow', async (importOriginal) => {
  const actual = await importOriginal<{ SettingSwitchRow: typeof SettingSwitchRowComponent }>()
  return {
    SettingSwitchRow: (props: Parameters<typeof SettingSwitchRowComponent>[0]) => {
      mocks.rows.push(props)
      return actual.SettingSwitchRow(props)
    }
  }
})

const server = (over: Partial<McpServerRow> = {}): McpServerRow => ({
  name: 'github',
  fromNativeFiles: true,
  toolCount: 12,
  enabled: true,
  instructions: true,
  unavailableReason: null,
  ...over
})
const view = (servers: McpServerRow[], projects: McpPolicyView['projects'] = []): McpPolicyView => ({ global: {}, projects, servers })

const setSwitch = vi.fn()
const reset = vi.fn()
const retry = vi.fn()

function render(load: McpPolicyLoad, repositoryId: string | null = null): string {
  mocks.rows.length = 0
  return renderToStaticMarkup(
    createElement(McpPolicyGroup, {
      repositories: [{ id: 'repo-1', name: 'Alpha' }],
      repositoryId,
      onPick: vi.fn(),
      controller: { load, retry, setSwitch, reset }
    })
  )
}

describe('Settings > MCP servers (#2155, FR-250, SC-054)', () => {
  beforeEach(() => {
    setSwitch.mockClear()
    reset.mockClear()
  })

  it('lists_an_enabled_and_an_instructions_switch_per_server_with_the_tool_count_and_no_token_text', () => {
    const html = render({ status: 'ready', view: view([server()]) })
    expect(mocks.rows.map((r) => r.label)).toEqual(['github enabled', 'github instructions'])
    expect(html).toContain('12 tools')
    expect(html).toContain(APPLIES_LINE)
    expect(html.toLowerCase()).not.toContain('token')
  })

  it('writes_only_the_switch_that_was_changed', () => {
    render({ status: 'ready', view: view([server()]) })
    mocks.rows.find((r) => r.label === 'github instructions')!.onCheckedChange(false)
    expect(setSwitch).toHaveBeenCalledExactlyOnceWith('github', 'instructions', false)
  })

  it('offers_only_enabled_for_a_server_seen_only_in_a_session', () => {
    render({ status: 'ready', view: view([server({ fromNativeFiles: false, toolCount: null })]) })
    expect(mocks.rows.map((r) => r.label)).toEqual(['github enabled'])
  })

  it('disables_both_switches_and_shows_the_reason_when_a_server_is_unavailable', () => {
    const html = render({ status: 'ready', view: view([server({ unavailableReason: 'Tracked in this repository' })]) })
    expect(mocks.rows.every((r) => r.disabled === true)).toBe(true)
    expect(html).toContain('Tracked in this repository')
  })

  it('shows_the_empty_state_when_there_are_no_servers', () => {
    expect(render({ status: 'ready', view: view([]) })).toContain('No MCP servers found')
  })

  it('shows_the_load_error_and_a_retry_action', () => {
    const html = render({ status: 'error', message: 'boom' })
    expect(html).toContain('Could not load MCP servers: boom')
    expect(html).toContain('Retry')
  })

  it('shows_use_the_global_default_only_for_a_project_scope', () => {
    const ready: McpPolicyLoad = { status: 'ready', view: view([server()]) }
    expect(render(ready, null)).not.toContain('Use the global default')
    expect(render(ready, 'repo-1')).toContain('Use the global default')
  })

  it('marks_a_project_override_and_a_default_followed_switch', () => {
    const projects = [{ repositoryId: 'repo-1', policy: { github: { enabled: false } } }]
    const loaded = view([server({ enabled: false })], projects)
    expect(hasProjectOverride(loaded, 'repo-1')).toBe(true)
    expect(hasProjectOverride(loaded, null)).toBe(false)
    expect(projectOverrides(loaded, 'repo-1', 'github')).toEqual({ enabled: true, instructions: false })
    const html = render({ status: 'ready', view: loaded }, 'repo-1')
    expect(html).toContain('Project override')
    expect(html).toContain('Global default')
  })

  it('reads_the_tool_count_as_unknown_before_any_session_has_run', () => {
    expect(toolCountText(null)).toBe('Tools: unknown')
    expect(toolCountText(1)).toBe('1 tool')
  })
})
