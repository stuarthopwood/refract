import { describe, expect, it } from 'vitest'
import { isProjectTrusted, projectConfigNoticeFor } from './project-trust'

describe('isProjectTrusted', () => {
  it('reads absent and false as untrusted, so only an explicit decision trusts a Project', () => {
    expect(isProjectTrusted(undefined)).toBe(false)
    expect(isProjectTrusted(null)).toBe(false)
    expect(isProjectTrusted({})).toBe(false)
    expect(isProjectTrusted({ trusted: false })).toBe(false)
    expect(isProjectTrusted({ trusted: true })).toBe(true)
  })
})

describe('projectConfigNoticeFor', () => {
  const session = { kind: 'project' as const, branchUntrusted: false }

  it('offers Trust this Project on an untrusted Project and says nothing on a trusted one', () => {
    expect(projectConfigNoticeFor(session, { trusted: false })).toEqual({ canTrust: true })
    expect(projectConfigNoticeFor(session, { trusted: true })).toBeNull()
  })

  it('shows the notice without the control on a fork branch, because trust cannot lift it', () => {
    expect(projectConfigNoticeFor({ ...session, branchUntrusted: true }, { trusted: true })).toEqual({ canTrust: false })
  })

  it('stays silent for the Personal Agent', () => {
    expect(projectConfigNoticeFor({ kind: 'personal', branchUntrusted: undefined }, { trusted: false })).toBeNull()
  })
})
