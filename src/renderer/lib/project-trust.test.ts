import { describe, expect, it } from 'vitest'
import { isProjectTrusted, startPromptFor } from './project-trust'

describe('isProjectTrusted', () => {
  it('reads absent and false as untrusted, so only an explicit decision trusts a Project', () => {
    expect(isProjectTrusted(undefined)).toBe(false)
    expect(isProjectTrusted(null)).toBe(false)
    expect(isProjectTrusted({})).toBe(false)
    expect(isProjectTrusted({ trusted: false })).toBe(false)
    expect(isProjectTrusted({ trusted: true })).toBe(true)
  })
})

describe('startPromptFor', () => {
  it('asks the fork question even for a trusted Project, because trust cannot lift a fork', () => {
    expect(startPromptFor({ isFork: true, projectTrusted: true })).toBe('fork')
    expect(startPromptFor({ isFork: true, projectTrusted: false })).toBe('fork')
  })

  it('offers trust on an untrusted Project and stays silent on a trusted one', () => {
    expect(startPromptFor({ isFork: false, projectTrusted: false })).toBe('untrusted-project')
    expect(startPromptFor({ isFork: false, projectTrusted: true })).toBe('none')
  })
})
