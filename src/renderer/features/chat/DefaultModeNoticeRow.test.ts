// The repo has no jsdom, so the row is called as a plain function and its element tree walked,
// and the click handler is read off the Button element rather than dispatched.
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/button'
import { useViewStore } from '@/state/view-store'

// The real `@/state` wires stores to `window` at import time, which this node-environment suite lacks.
vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} })
}))
import { DefaultModeNoticeRow } from './DefaultModeNoticeRow'

const TEXT = 'New Sessions start in Director mode. Change it in Settings > Sessions.'

type Props = Record<string, unknown>

// The link sits in `CollapsedLine`'s `summary` prop, which is not `children`, so every prop is walked.
function findAll(node: ReactNode, match: (el: ReactElement<Props>) => boolean, out: ReactElement<Props>[] = []): ReactElement<Props>[] {
  if (Array.isArray(node)) node.forEach((child) => findAll(child as ReactNode, match, out))
  else if (isValidElement<Props>(node)) {
    if (match(node)) out.push(node)
    Object.values(node.props).forEach((value) => findAll(value as ReactNode, match, out))
  }
  return out
}

function linkButtons(): ReactElement<Props>[] {
  const row = DefaultModeNoticeRow({ icon: null, text: TEXT, toneClass: '' })
  return findAll(row, (el) => el.type === Button)
}

describe('DefaultModeNoticeRow', () => {
  beforeEach(() => {
    useViewStore.setState({ view: 'chat', settingsSection: 'appearance' })
  })

  it('offers exactly one link-styled button named for the Default mode setting', () => {
    const buttons = linkButtons()
    expect(buttons).toHaveLength(1)
    expect(buttons.map((button) => [button.props.variant, button.props.children])).toEqual([['link', 'Open Default mode']])
  })

  it('opens Settings > Sessions, where the Default mode picker lives, when the link is clicked', () => {
    const onClick = linkButtons().map((button) => button.props.onClick as () => void)[0]
    expect(onClick).toBeTypeOf('function')
    onClick?.()
    expect(useViewStore.getState().view).toBe('settings')
    expect(useViewStore.getState().settingsSection).toBe('sessions')
  })
})
