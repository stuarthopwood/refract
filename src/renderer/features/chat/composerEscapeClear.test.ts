import { afterEach, describe, expect, it, vi } from 'vitest'
import { useDraftStore } from '@/state/draft-store'
import {
  clearDraftWithEscape,
  discardEscapeStashOnLeave,
  DRAFT_CLEARED_ANNOUNCEMENT,
  DRAFT_RESTORED_ANNOUNCEMENT,
  restoreDraftWithChord,
  type EscapeClearPorts
} from './composerEscapeClear'

const ctrlZ = { key: 'z', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }

function fakePorts(over: Partial<EscapeClearPorts> = {}) {
  const calls: string[] = []
  const ports: EscapeClearPorts = {
    clearForEscape: () => true,
    restoreEscapeCleared: () => 'draft',
    announce: (message) => calls.push(`announce:${message}`),
    showCue: () => calls.push('show'),
    hideCue: () => calls.push('hide'),
    ...over
  }
  return { ports, calls }
}

describe('clearDraftWithEscape (#71)', () => {
  it('announces the clear and shows the cue once the store cleared something', () => {
    const { ports, calls } = fakePorts()
    expect(clearDraftWithEscape(ports)).toBe(true)
    expect(calls).toEqual([`announce:${DRAFT_CLEARED_ANNOUNCEMENT}`, 'show'])
    expect(DRAFT_CLEARED_ANNOUNCEMENT).toBe('Draft cleared. Press Ctrl+Z to restore.')
  })

  it('stays silent and shows no cue when there was nothing to clear', () => {
    // Mutation: announce before checking the store, so Esc in an empty composer claims a draft was cleared.
    const { ports, calls } = fakePorts({ clearForEscape: () => false })
    expect(clearDraftWithEscape(ports)).toBe(false)
    expect(calls).toEqual([])
  })
})

describe('restoreDraftWithChord (#71)', () => {
  it('restores, prevents the browser undo, hides the cue and announces "Draft restored."', () => {
    const { ports, calls } = fakePorts()
    const preventDefault = vi.fn()
    expect(restoreDraftWithChord({ ...ctrlZ, preventDefault }, '', ports)).toBe('draft')
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(calls).toEqual(['hide', `announce:${DRAFT_RESTORED_ANNOUNCEMENT}`])
    expect(DRAFT_RESTORED_ANNOUNCEMENT).toBe('Draft restored.')
  })

  it('leaves Ctrl+Z to the browser when the store has nothing to restore', () => {
    // Mutation: preventDefault before the store answers, which would swallow ordinary undo.
    const { ports, calls } = fakePorts({ restoreEscapeCleared: () => null })
    const preventDefault = vi.fn()
    expect(restoreDraftWithChord({ ...ctrlZ, preventDefault }, '', ports)).toBeNull()
    expect(preventDefault).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })

  it('does not touch the store while the box holds text or the chord is not a restore', () => {
    const restoreEscapeCleared = vi.fn(() => 'draft')
    const { ports } = fakePorts({ restoreEscapeCleared })
    const preventDefault = vi.fn()
    expect(restoreDraftWithChord({ ...ctrlZ, preventDefault }, 'typing', ports)).toBeNull()
    expect(restoreDraftWithChord({ ...ctrlZ, shiftKey: true, preventDefault }, '', ports)).toBeNull()
    expect(restoreEscapeCleared).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
  })
})

describe('discardEscapeStashOnLeave (#71)', () => {
  afterEach(() => useDraftStore.setState({ bySession: {} }))

  function escapeCleared(sessionId: string, text: string) {
    useDraftStore.getState().setText(sessionId, text)
    useDraftStore.getState().clearForEscape(sessionId)
  }

  it('drops the previous Session stash when the composer moves to another Session, so Ctrl+Z on return restores nothing', () => {
    escapeCleared('s1', 'left behind')
    const leaveS1 = discardEscapeStashOnLeave('s1') // the effect for s1; React runs its cleanup on a sessionId change
    leaveS1()
    discardEscapeStashOnLeave('s2') // the effect for s2 mounts

    expect(useDraftStore.getState().restoreEscapeCleared('s1')).toBeNull()
  })

  it('drops the stash on unmount too', () => {
    escapeCleared('s1', 'left behind')
    discardEscapeStashOnLeave('s1')()
    expect(useDraftStore.getState().restoreEscapeCleared('s1')).toBeNull()
  })

  it('leaves another Session stash alone', () => {
    // Mutation: discard every Session, which would wreck a split pane's own Ctrl+Z.
    escapeCleared('s1', 'one')
    escapeCleared('s2', 'two')
    discardEscapeStashOnLeave('s1')()
    expect(useDraftStore.getState().restoreEscapeCleared('s2')).toBe('two')
  })

  it('keeps Ctrl+Z working while the composer stays on the Session', () => {
    escapeCleared('s1', 'still here')
    expect(useDraftStore.getState().restoreEscapeCleared('s1')).toBe('still here')
  })
})
