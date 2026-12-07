// The Personal Agent's chat header shows its Session name, so a rename reaches it with no extra wiring.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ sessions: [] as { id: string; kind: string; name: string; status: string }[] }))
vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions })
}))
vi.mock('@/state/chat-find-store', () => ({
  EMPTY_CHAT_FIND: { open: false },
  closeChatFind: () => undefined,
  openChatFind: () => undefined,
  useChatFindStore: (select: (state: object) => unknown) => select({ bySession: {} })
}))
vi.mock('./header/HeaderPrControls', () => ({ HeaderPrControls: () => null }))
vi.mock('./ConversationSwitcher', () => ({ ConversationSwitcher: () => null }))
vi.mock('./RemoteAccessButton', () => ({ RemoteAccessSlot: () => null }))
vi.mock('./header/ProjectConfigNotice', () => ({ ProjectConfigNotice: () => null }))
vi.mock('@/features/sessions/GoalMarker', () => ({ GoalMarker: () => null }))
vi.mock('@/features/sessions/sessionDisplay', () => ({ displayLabel: () => 'Idle', displayStatus: () => 'idle', StateIcon: () => null }))
vi.mock('./pauseActions', () => ({ canTogglePause: () => false, setSessionPaused: () => undefined }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatHeader } from './ChatHeader'

const render = (sessionId: string) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChatHeader, { sessionId, reservesWindowControls: false })))

describe('ChatHeader name', () => {
  it('Given the Personal Agent is renamed, Then its header shows the new name', () => {
    mocks.sessions = [{ id: 'p', kind: 'personal', name: 'My Agent', status: 'idle' }]
    expect(render('p')).toContain('>My Agent</span>')
    mocks.sessions = [{ id: 'p', kind: 'personal', name: 'Skippy', status: 'idle' }]
    const html = render('p')
    expect(html).toContain('>Skippy</span>')
    expect(html).not.toContain('My Agent')
  })
})
