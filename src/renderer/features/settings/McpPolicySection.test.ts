// No jsdom: the group is rendered to a string and each control is exercised through the props the real
// component receives (the PersonalAgentSection.test.ts pattern).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OptionSelect as OptionSelectComponent } from '@/components/OptionSelect'
import type { SettingSwitchRow as SettingSwitchRowComponent } from '@/components/SettingSwitchRow'
import type { Button as ButtonComponent } from '@/components/ui/button'
import type { McpPolicyView, McpServerRow } from '../../../shared/mcpPolicy'
import { APPLIES_LINE, McpPolicyGroup, hasProjectOverride, projectOverrides, toolCountText } from './McpPolicySection'
import type { McpPolicyLoad } from './useMcpPolicy'

type ButtonProps = Parameters<typeof ButtonComponent>[0]

const mocks = vi.hoisted(() => ({
  rows: [] as { id: string; label: string; checked: boolean; disabled?: boolean; onCheckedChange: (checked: boolean) => void }[],
  buttons: [] as ButtonProps[],
  selects: [] as { label: string; onChange(value: string | null): void }[]
}))

vi.mock('@/state', () => ({ useRepositoriesStore: () => [], useSettingsStore: { getState: () => ({}) }, notify: vi.fn() }))
vi.mock('@/components/SettingSwitchRow', async (importOriginal) => {
  const actual = await importOriginal<{ SettingSwitchRow: typeof SettingSwitchRowComponent }>()
  return {
    ...actual,
    SettingSwitchRow: (props: Parameters<typeof SettingSwitchRowComponent>[0]) => {
      mocks.rows.push(props)
      return actual.SettingSwitchRow(props)
    }
  }
})
vi.mock('@/components/OptionSelect', async (importOriginal) => {
  const actual = await importOriginal<{ OptionSelect: typeof OptionSelectComponent }>()
  return {
    OptionSelect: (props: Parameters<typeof OptionSelectComponent>[0]) => {
      mocks.selects.push(props)
      return actual.OptionSelect(props)
    }
  }
})
vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<{ Button: typeof ButtonComponent }>()
  return {
    Button: (props: ButtonProps) => {
      mocks.buttons.push(props)
      return actual.Button(props)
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
const overriddenProjects = [{ repositoryId: 'repo-1', policy: { github: { enabled: false } } }]

const setSwitch = vi.fn()
const reset = vi.fn()
const retry = vi.fn()
const onPick = vi.fn()

function render(load: McpPolicyLoad, repositoryId: string | null = null, retrying = false): string {
  mocks.rows.length = 0
  mocks.buttons.length = 0
  mocks.selects.length = 0
  return renderToStaticMarkup(
    createElement(McpPolicyGroup, {
      repositories: [{ id: 'repo-1', name: 'Alpha' }],
      repositoryId,
      onPick,
      controller: { load, retrying, retry, setSwitch, reset }
    })
  )
}

/** The opening tag of the first `<button>` whose content contains `text`. */
function buttonTag(html: string, text: string): string {
  const match = html.match(new RegExp(`<button[^>]*>(?:(?!</button>)[\\s\\S])*?${text}`))
  expect(match, `a button containing "${text}"`).not.toBeNull()
  return match![0].match(/<button[^>]*>/)![0]
}

const occurrences = (html: string, text: string): number => html.split(text).length - 1

describe('Settings > MCP servers (#2155, FR-250, SC-054)', () => {
  beforeEach(() => {
    setSwitch.mockClear()
    reset.mockReset()
    retry.mockClear()
    onPick.mockClear()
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

  it('disables_both_switches_and_describes_each_by_the_one_reason_shown_at_full_strength', () => {
    const html = render({ status: 'ready', view: view([server({ unavailableReason: 'Tracked in this repository' })]) })
    expect(mocks.rows.every((r) => r.disabled === true)).toBe(true)
    expect(occurrences(html, 'Tracked in this repository')).toBe(1)
    expect(html).toMatch(/<span id="mcp-server-0-enabled-note" class="text-xs text-muted-foreground">Tracked in this repository<\/span>/)
    expect(html).toContain('aria-describedby="mcp-server-0-enabled-description mcp-server-0-enabled-note"')
    expect(html).toContain('aria-describedby="mcp-server-0-instructions-description mcp-server-0-enabled-note"')
    expect(occurrences(html, 'data-slot="switch"')).toBe(2)
    // Radix also renders a hidden form input per switch, so count the switch buttons only.
    const switchTags = html.match(/<button[^>]*role="switch"[^>]*>/g) ?? []
    expect(switchTags).toHaveLength(2)
    expect(switchTags.every((tag) => / disabled=""/.test(tag))).toBe(true)
  })

  it('points_an_available_switch_only_at_its_own_description', () => {
    const html = render({ status: 'ready', view: view([server()]) })
    expect(html).toContain('aria-describedby="mcp-server-0-enabled-description"')
    expect(html).not.toContain('-note')
    expect(html).not.toContain('disabled=""')
  })

  it('shows_the_empty_state_when_there_are_no_servers', () => {
    expect(render({ status: 'ready', view: view([]) })).toContain('No MCP servers found')
  })

  it('shows_a_project_level_reason_above_the_list_when_the_reply_carries_one', () => {
    const withReason: McpPolicyView = { ...view([server()]), unavailableReason: 'This Project has no .omp folder yet' }
    const html = render({ status: 'ready', view: withReason }, 'repo-1')
    expect(html.indexOf('This Project has no .omp folder yet')).toBeGreaterThan(-1)
    expect(html.indexOf('This Project has no .omp folder yet')).toBeLessThan(html.indexOf('github enabled'))
    expect(render({ status: 'ready', view: view([server()]) }, 'repo-1')).not.toContain('.omp folder')
  })

  it('makes_the_group_heading_focusable_so_a_successful_retry_can_move_focus_to_it', () => {
    expect(render({ status: 'error', message: 'boom' })).toMatch(/<h3 tabindex="-1"[^>]*>Servers<\/h3>/)
  })

  it('names_the_scope_picker_the_same_as_its_visible_label_and_describes_the_group', () => {
    const html = render({ status: 'ready', view: view([server()]) })
    expect(html).toContain('<span id="mcp-policy-scope-label" class="text-sm">Policy for</span>')
    expect(html).toContain('role="group" aria-labelledby="mcp-policy-scope-label" aria-describedby="mcp-policy-scope-description"')
    expect(html).toContain('id="mcp-policy-scope-description"')
    expect(html).toContain('aria-label="Policy for"')
    expect(mocks.selects.map((s) => s.label)).toEqual(['Policy for'])
  })

  it('announces_the_chosen_scope_politely', () => {
    expect(render({ status: 'ready', view: view([server()]) })).toContain('role="status" aria-live="polite" class="sr-only">Showing the policy for Global default</div>')
    expect(render({ status: 'ready', view: view([server()]) }, 'repo-1')).toContain('Showing the policy for Alpha</div>')
  })

  it('passes_the_chosen_scope_to_onpick', () => {
    render({ status: 'ready', view: view([server()]) })
    mocks.selects[0]!.onChange('repo-1')
    mocks.selects[0]!.onChange(null)
    expect(onPick.mock.calls).toEqual([['repo-1'], [null]])
  })

  it('shows_the_load_error_and_a_retry_action_that_calls_retry', () => {
    const html = render({ status: 'error', message: 'boom' })
    expect(html).toContain('Could not load MCP servers: boom')
    expect(buttonTag(html, 'Retry')).not.toMatch(/ aria-disabled=/)
    mocks.buttons.find((b) => b.children === 'Retry')!.onClick!({} as never)
    expect(retry).toHaveBeenCalledOnce()
  })

  it('keeps_retry_mounted_and_aria_disabled_while_the_retry_runs', () => {
    const html = render({ status: 'error', message: 'boom' }, null, true)
    const tag = buttonTag(html, 'Retry')
    expect(tag).toContain('aria-disabled="true"')
    expect(tag).toContain('aria-busy="true"')
    expect(tag).not.toMatch(/\sdisabled(=|\s|>)/)
  })

  it('offers_the_global_default_action_only_for_a_project_scope', () => {
    const ready: McpPolicyLoad = { status: 'ready', view: view([server()]) }
    expect(render(ready, null)).not.toContain('Use the global default')
    expect(render(ready, 'repo-1')).toContain('Use the global default')
  })

  it('labels_the_inactive_reset_with_the_project_and_says_why_it_is_inactive', () => {
    const html = render({ status: 'ready', view: view([server()]) }, 'repo-1')
    const tag = buttonTag(html, 'Use the global default')
    expect(tag).toContain('aria-label="Use the global default for Alpha"')
    expect(tag).toContain('aria-disabled="true"')
    expect(tag).toContain('aria-describedby="mcp-policy-reset-hint"')
    expect(html).toContain('<span id="mcp-policy-reset-hint" class="sr-only">Alpha has no choices of its own, so it already follows the global default</span>')
    mocks.buttons.find((b) => b['aria-label'] === 'Use the global default for Alpha')!.onClick!({} as never)
    expect(reset).not.toHaveBeenCalled()
  })

  it('resets_an_overridden_project_through_an_active_button', () => {
    reset.mockResolvedValue(true)
    const html = render({ status: 'ready', view: view([server({ enabled: false })], overriddenProjects) }, 'repo-1')
    const tag = buttonTag(html, 'Use the global default')
    expect(tag).toContain('aria-disabled="false"')
    expect(tag).not.toContain('aria-describedby')
    expect(html).not.toContain('mcp-policy-reset-hint')
    mocks.buttons.find((b) => b['aria-label'] === 'Use the global default for Alpha')!.onClick!({} as never)
    expect(reset).toHaveBeenCalledOnce()
  })

  it('marks_a_project_override_and_a_default_followed_switch', () => {
    const loaded = view([server({ enabled: false })], overriddenProjects)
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
