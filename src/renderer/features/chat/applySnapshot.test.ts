import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionSnapshot } from '../../../shared/ipc'
import { useRightPaneStore } from '@/state/right-pane-store'
import { useSubagentPanelStore } from '@/state/subagent-store'
import { firstMessageAnnouncer } from '@/state/first-message-announcer'
import { applySnapshot, applySnapshotExceptTranscript } from './applySnapshot'

vi.mock('@/state', () => {
  const stub = () => ({ getState: () => ({ reset: vi.fn(), apply: vi.fn(), setForSession: vi.fn() }) })
  return {
    useAdvisorStore: stub(),
    useQueueStore: stub(),
    usePendingRequestsStore: stub(),
    useReadoutStore: stub(),
    useTranscriptStore: stub()
  }
})

const snapshot = {
  runtime: { transcript: [], queue: { followUp: [], steering: [] }, pending: [] },
  readout: {},
  subagents: [],
  advisorOn: false
} as unknown as SessionSnapshot

describe('applySnapshot', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    vi.stubGlobal('window', { refract: { chat: { setVisibleSubagent: vi.fn().mockResolvedValue(undefined) } } })
    useSubagentPanelStore.setState({ sessionId: 's1', selectedId: 'a', selectedKey: 'c1:0', streams: {} })
    useRightPaneStore.setState({ open: true, openPanelIds: ['subagents'], activePanelId: 'subagents', chatCollapsed: false })
  })

  it('leaves the global Agents panel open and bound when a pane mounts for another Session', () => {
    applySnapshot('s2', snapshot)
    expect(useSubagentPanelStore.getState().sessionId).toBe('s1')
    expect(useSubagentPanelStore.getState().selectedId).toBe('a')
    expect(useRightPaneStore.getState().openPanelIds).toContain('subagents')
  })

  it('tells the first-message announcer the snapshot transcript, so a Conversation first heard here is announced', () => {
    const onSnapshot = vi.spyOn(firstMessageAnnouncer, 'onSnapshot').mockImplementation(() => undefined)
    const transcript = [{ kind: 'user', id: 'u1', text: 'hi', at: 0 }]
    applySnapshot('s2', { ...snapshot, runtime: { ...snapshot.runtime, transcript } } as unknown as SessionSnapshot)
    expect(onSnapshot).toHaveBeenCalledOnce()
    expect(onSnapshot.mock.calls[0]?.[0]).toBe('s2')
    expect(onSnapshot.mock.calls[0]?.[1]).toBe(transcript)
  })

  it('leaves the first-message announcer alone when the transcript is skipped, as live patches already fed it', () => {
    const onSnapshot = vi.spyOn(firstMessageAnnouncer, 'onSnapshot').mockImplementation(() => undefined)
    applySnapshotExceptTranscript('s2', snapshot)
    expect(onSnapshot).not.toHaveBeenCalled()
  })
})
