import { describe, expect, it } from 'vitest'
import type { ModelCatalogEntry } from '../../../shared/model'
import { describeRoleCurrent } from './modelRoleCurrent'

const catalog = [{ selector: 'anthropic/sonnet', name: 'Claude Sonnet', provider: 'anthropic' }] as ModelCatalogEntry[]

describe('describeRoleCurrent commit role', () => {
  it('Given commit is unset, When described, Then it shows the default model via Default', () => {
    const current = describeRoleCurrent('commit', undefined, { default: 'anthropic/sonnet' }, catalog)
    expect(current).toMatchObject({ status: 'model', name: 'Claude Sonnet', via: 'Default' })
  })

  it('Given commit is set, When described, Then its own value wins over default', () => {
    const current = describeRoleCurrent('commit', undefined, { default: 'anthropic/sonnet', commit: 'acme/tiny' }, catalog)
    expect(current).toMatchObject({ status: 'unknown', name: 'acme/tiny', via: null })
  })

  it('Given neither is set, When described, Then it is unset', () => {
    expect(describeRoleCurrent('commit', undefined, {}, catalog).status).toBe('unset')
  })
})
