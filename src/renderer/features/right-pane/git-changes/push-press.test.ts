import { describe, expect, it } from 'vitest'
import type { GitChangesHeader } from '../../../../shared/model'
import { pushIsInert, pushPressAction } from './push-press'

const header = (aheadBehind: GitChangesHeader['aheadBehind']): GitChangesHeader => ({ branch: 'feat/x', baseBranch: 'main', aheadBehind })

describe('pushIsInert', () => {
  it('Given a branch ahead of its upstream, When idle, Then Push is live', () => {
    expect(pushIsInert({ busy: false, forceOffered: false, header: header({ ahead: 2, behind: 0 }) })).toBe(false)
  })

  it('Given a branch with no upstream, When idle, Then Push is live', () => {
    expect(pushIsInert({ busy: false, forceOffered: false, header: header(null) })).toBe(false)
  })

  it('Given a branch level with its upstream, When idle, Then Push is inert', () => {
    expect(pushIsInert({ busy: false, forceOffered: false, header: header({ ahead: 0, behind: 0 }) })).toBe(true)
  })

  it('Given a branch only behind its upstream, When idle, Then Push is inert', () => {
    expect(pushIsInert({ busy: false, forceOffered: false, header: header({ ahead: 0, behind: 3 }) })).toBe(true)
  })

  it('Given a force push on offer, When the branch is level, Then the button is live', () => {
    expect(pushIsInert({ busy: false, forceOffered: true, header: header({ ahead: 0, behind: 0 }) })).toBe(false)
  })

  it('Given a push or pull request running, When the branch is ahead or a force is offered, Then the button is inert', () => {
    expect(pushIsInert({ busy: true, forceOffered: false, header: header({ ahead: 1, behind: 0 }) })).toBe(true)
    expect(pushIsInert({ busy: true, forceOffered: true, header: header({ ahead: 1, behind: 0 }) })).toBe(true)
  })
})

describe('pushPressAction', () => {
  it('Given a force push on offer, When pressed, Then the second confirmation opens instead of pushing', () => {
    expect(pushPressAction(true)).toBe('confirm-force')
  })

  it('Given no force on offer, When pressed, Then a plain push runs', () => {
    expect(pushPressAction(false)).toBe('push')
  })
})
