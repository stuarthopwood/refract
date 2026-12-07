import { describe, expect, it, vi } from 'vitest'
import { currentRenderedOrdinal, findStatusText, revealAnnouncements } from './findStatus'

const base = { settled: true, total: 3, cursor: 1, capped: false, kind: 'tool' as const }

describe('findStatusText', () => {
  it('is_empty_until_the_search_has_settled', () => {
    expect(findStatusText({ ...base, settled: false })).toEqual({ status: '', liveStatus: '' })
  })

  it('reads_no_matches_for_an_empty_result', () => {
    expect(findStatusText({ ...base, total: 0, cursor: -1, kind: undefined })).toEqual({ status: 'No matches', liveStatus: 'No matches' })
  })

  it('counts_matches_before_one_is_stepped_to', () => {
    expect(findStatusText({ ...base, cursor: -1, kind: undefined }).status).toBe('3 matches')
    expect(findStatusText({ ...base, total: 1, cursor: -1, kind: undefined }).status).toBe('1 match')
  })

  it('marks_a_capped_count_with_a_plus_and_keeps_it_plural', () => {
    expect(findStatusText({ ...base, total: 1, cursor: -1, capped: true, kind: undefined }).status).toBe('1+ matches')
    expect(findStatusText({ ...base, cursor: 0, capped: true }).status).toBe('1 of 3+')
  })

  it('names_the_current_matchs_kind_in_the_live_text_only', () => {
    expect(findStatusText(base)).toEqual({ status: '2 of 3', liveStatus: '2 of 3, Tool' })
    expect(findStatusText({ ...base, kind: 'subagents' }).liveStatus).toBe('2 of 3, Subagents')
  })

  it('clamps_a_stale_cursor_to_the_last_match', () => {
    expect(findStatusText({ ...base, cursor: 9 }).status).toBe('3 of 3')
  })
})

describe('currentRenderedOrdinal', () => {
  it('clamps_to_the_last_rendered_match_when_the_row_shows_fewer_than_the_index', () => {
    expect(currentRenderedOrdinal(true, 4, 2)).toBe(1)
  })

  it('keeps_the_ordinal_when_the_row_renders_enough_matches', () => {
    expect(currentRenderedOrdinal(true, 1, 3)).toBe(1)
  })

  it('marks_nothing_current_in_other_rows', () => {
    expect(currentRenderedOrdinal(false, 1, 3)).toBe(-1)
  })
})

describe('revealAnnouncements', () => {
  it('announces_hidden_text_on_give_up_and_the_nearest_match_on_clamp', () => {
    const announce = vi.fn()
    const { onGiveUp, onClamp } = revealAnnouncements(announce)
    onGiveUp()
    expect(announce).toHaveBeenLastCalledWith('Match is in hidden text')
    onClamp()
    expect(announce).toHaveBeenLastCalledWith('Showing the nearest match')
    expect(announce).toHaveBeenCalledTimes(2)
  })
})
