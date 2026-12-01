import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PullRequestAcrossItem } from '../../shared/ipc-pull-requests'
import type { Repository } from '../../shared/model'
import { HOME_SECTION_LIMIT, useHomeStore } from './home-store'

const listAcross = vi.fn()
const issuesList = vi.fn()
const closedBranches = vi.fn()

const repo = { id: 'r1', remote: { kind: 'has', host: 'github.com' } } as unknown as Repository
const pr = (number: number): PullRequestAcrossItem => ({ repositoryId: 'r1', number, title: `PR ${number}` }) as PullRequestAcrossItem
const prPage = (numbers: number[], skipped: unknown[] = []) => ({ ok: true, value: { items: numbers.map(pr), hasMore: false, skipped, fetchedAt: 't' } })
const emptyIssues = { ok: true, value: { issues: [], skipped: [], fetchedAt: 't' } }
const numbers = (tab: 'authored' | 'review-requested'): number[] => useHomeStore.getState().prs[tab].items.map((item) => item.number)

beforeEach(() => {
  listAcross.mockReset()
  issuesList.mockReset().mockResolvedValue(emptyIssues)
  closedBranches.mockReset().mockResolvedValue({ ok: true, value: { items: [], skipped: [] } })
  vi.stubGlobal('window', { refract: { pullRequests: { listAcross }, issues: { list: issuesList }, home: { closedBranches } } })
  useHomeStore.setState({
    prs: { authored: { items: [], skipped: [], error: null }, 'review-requested': { items: [], skipped: [], error: null } },
    loading: false
  })
})

// A search cannot tell the two PR tabs apart from the rows: a row carries no review-request field,
// and no signed-in login to compare `author` with, so each tab keeps its own call.
describe('Home pull request tabs (one search per tab)', () => {
  it('asks once per tab, scoped to the added Projects', async () => {
    listAcross.mockResolvedValue(prPage([]))
    await useHomeStore.getState().refresh([repo])
    expect(listAcross.mock.calls.map((call) => call[0])).toEqual(['authored', 'review-requested'])
    expect(listAcross.mock.calls.every((call) => call[1] === 'open' && call[2][0] === 'r1')).toBe(true)
  })

  it('keeps rows and their order per tab, with a PR that is both authored and review-requested in both', async () => {
    listAcross.mockImplementation(async (tab: string) => (tab === 'authored' ? prPage([7, 3, 9]) : prPage([5, 3])))
    await useHomeStore.getState().refresh([repo])
    expect(numbers('authored')).toEqual([7, 3, 9])
    expect(numbers('review-requested')).toEqual([5, 3])
  })

  it('leaves an empty tab empty without an error', async () => {
    listAcross.mockImplementation(async (tab: string) => (tab === 'authored' ? prPage([]) : prPage([1])))
    await useHomeStore.getState().refresh([repo])
    expect(useHomeStore.getState().prs.authored).toEqual({ items: [], skipped: [], error: null })
    expect(numbers('review-requested')).toEqual([1])
  })

  it('cuts each tab at HOME_SECTION_LIMIT, newest first', async () => {
    const many = Array.from({ length: HOME_SECTION_LIMIT + 5 }, (_, index) => index + 1)
    listAcross.mockResolvedValue(prPage(many))
    await useHomeStore.getState().refresh([repo])
    expect(numbers('authored')).toEqual(many.slice(0, HOME_SECTION_LIMIT))
    expect(numbers('review-requested')).toEqual(many.slice(0, HOME_SECTION_LIMIT))
  })

  it('carries a skipped Project on the tab that reported it only', async () => {
    const skipped = [{ repositoryId: 'r2', repositoryName: 'two', code: 'no-github-remote', message: 'No remote' }]
    listAcross.mockImplementation(async (tab: string) => (tab === 'authored' ? prPage([1], skipped) : prPage([2])))
    await useHomeStore.getState().refresh([repo])
    expect(useHomeStore.getState().prs.authored.skipped).toEqual(skipped)
    expect(useHomeStore.getState().prs['review-requested'].skipped).toEqual([])
  })

  it('keeps the old rows and sets the error on the tab whose call failed or rejected, leaving the other tab current', async () => {
    listAcross.mockResolvedValue(prPage([1, 2]))
    await useHomeStore.getState().refresh([repo])
    listAcross.mockImplementation(async (tab: string) => {
      if (tab === 'authored') return { ok: false, error: { message: 'rate limited' } }
      throw new Error('boom')
    })
    await useHomeStore.getState().refresh([repo])
    expect(useHomeStore.getState().prs.authored).toMatchObject({ error: 'rate limited' })
    expect(useHomeStore.getState().prs['review-requested']).toMatchObject({ error: 'boom' })
    expect(numbers('authored')).toEqual([1, 2])
    expect(numbers('review-requested')).toEqual([1, 2])
  })

  it('makes no search at all with no GitHub Project', async () => {
    await useHomeStore.getState().refresh([])
    expect(listAcross).not.toHaveBeenCalled()
    expect(numbers('authored')).toEqual([])
  })
})
