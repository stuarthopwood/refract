import { describe, expect, it } from 'vitest'
import { countsAsText, type TextAncestor } from './findDom'

const el = (tag: string, attrs: Record<string, string> = {}): TextAncestor => ({ tag, attr: (name) => attrs[name] ?? null })

describe('countsAsText', () => {
  const cases: Array<[string, TextAncestor[], boolean]> = [
    ['plain_paragraph_text', [el('p'), el('div')], true],
    ['aria_hidden_subtree', [el('span'), el('div', { 'aria-hidden': 'true' })], false],
    ['aria_hidden_false_is_visible', [el('span', { 'aria-hidden': 'false' })], true],
    ['sr_only_text', [el('span', { class: 'foo sr-only' })], false],
    ['class_that_only_contains_the_name', [el('span', { class: 'sr-only-not' })], true],
    ['svg_title', [el('title'), el('svg')], false],
    ['data_search_skip', [el('span', { 'data-search-skip': '' })], false],
    ['data_search_skip_beats_data_find_text', [el('span', { 'data-search-skip': '' }), el('button', { 'data-find-text': '' })], false],
    ['data_search_skip_above_an_opted_in_button', [el('span', { 'data-find-text': '' }), el('button'), el('div', { 'data-search-skip': '' })], false],
    ['message_header_slot', [el('span'), el('div', { 'data-slot': 'message-header' })], false],
    ['message_footer_slot', [el('span'), el('div', { 'data-slot': 'message-footer' })], false],
    ['message_content_slot', [el('span'), el('div', { 'data-slot': 'message-content' })], true],
    ['attached_files_group', [el('span'), el('div', { role: 'group', 'aria-label': 'Attached files' })], false],
    ['other_group', [el('span'), el('div', { role: 'group', 'aria-label': 'Options' })], true],
    ['button_without_opt_in', [el('span'), el('button')], false],
    ['button_with_opt_in_on_the_text_element', [el('span', { 'data-find-text': '' }), el('button')], true],
    ['button_with_opt_in_above_the_button', [el('span'), el('button'), el('div', { 'data-find-text': '' })], true],
    ['opt_in_without_a_button', [el('span', { 'data-find-text': '' })], true]
  ]

  it.each(cases)('%s', (_name, ancestors, expected) => {
    expect(countsAsText(ancestors)).toBe(expected)
  })
})
