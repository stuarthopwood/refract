// The repo has no DOM, so the avatar renders to a string. The file is `.test.ts` because vitest only includes `src/**/*.test.ts`.
import { createElement, Fragment, type ComponentProps, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ItemOwner } from '../../../../shared/checklist'
import { OwnerAvatar, OWNER_LABEL } from './OwnerAvatar'
import type * as TooltipModule from '@/components/ui/tooltip'
import type * as UserAvatarModule from '@/components/UserAvatar'

type UserAvatarProps = ComponentProps<typeof UserAvatarModule.UserAvatar>

// Radix renders tooltip content in a portal that is empty on the server, so the content is inlined to read its text.
vi.mock('@/components/ui/tooltip', async (importActual) => ({
  ...(await importActual<typeof TooltipModule>()),
  TooltipContent: ({ children }: { children: ReactNode }) => createElement('span', { 'data-slot': 'tooltip-content' }, children)
}))
// The image only loads in a browser, so the human avatar is read through the `src` it is given.
vi.mock('@/components/UserAvatar', async (importActual) => {
  const actual = await importActual<typeof UserAvatarModule>()
  return { UserAvatar: (props: UserAvatarProps) => createElement(Fragment, null, createElement('i', { 'data-src': props.src }), createElement(actual.UserAvatar, props)) }
})
const render = (owner: ItemOwner, extra: { userName?: string; userAvatarUrl?: string; assigneeName?: string } = {}): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(OwnerAvatar, { owner, agentName: 'Refract', userName: 'Stuart Hopwood', ...extra })))

describe('OwnerAvatar', () => {
  it.each([
    ['human', 'Human'],
    ['agent', 'Agent'],
    ['either', 'Shared']
  ] as const)('%s_is_one_image_named_%s', (owner, name) => {
    const html = render(owner)
    expect(OWNER_LABEL[owner]).toBe(name)
    expect(html).toContain(`data-slot="tooltip-content">${name}<`)
    expect(html.match(/role="img"/g)).toHaveLength(1)
    expect(html).toContain(`aria-label="${name}"`)
  })

  it.each([
    ['human', 'Human'],
    ['agent', 'Agent'],
    ['either', 'Shared']
  ] as const)('%s_shows_the_word_%s_as_visible_text_beside_the_avatar', (owner, word) => {
    // The slice stops before the (inlined) tooltip content, so the word must be visible beside the avatar and not just in the tooltip.
    // Mutation: drop the visible word and leave the tooltip and aria-label alone.
    const html = render(owner)
    const wrapper = html.slice(html.indexOf('data-slot="owner-avatar"'), html.indexOf('data-slot="tooltip-content"'))
    expect(wrapper.replace(/<[^>]*>/g, ' ')).toContain(word)
  })

  it('no_owner_still_reads_the_old_wording', () => {
    for (const owner of ['human', 'agent', 'either'] as const) {
      const html = render(owner)
      expect(html).not.toContain('Yours')
      expect(html).not.toContain('Either of you')
      expect(html).not.toMatch(/Agent(?:'|&#x27;)s/)
    }
  })

  it('the_wrapper_is_not_a_tab_stop', () => {
    expect(render('human')).toContain('tabindex="-1"')
  })

  it('human_shows_the_users_initials_and_never_the_bot', () => {
    const html = render('human')
    expect(html).toContain('data-glyph="SH"')
    expect(html).not.toContain('lucide-bot')
  })

  it('human_avatar_gets_the_passed_image_url', () => {
    expect(render('human', { userAvatarUrl: 'data:image/png;base64,AAAA' })).toContain('data-src="data:image/png;base64,AAAA"')
  })

  it('agent_shows_a_bot_icon_not_a_letter_and_not_the_users_initials', () => {
    const html = render('agent')
    expect(html).toContain('lucide-bot')
    expect(html).not.toContain('data-glyph')
  })

  it('either_overlaps_both_in_one_avatar_group', () => {
    const html = render('either')
    expect(html).toContain('data-slot="avatar-group"')
    expect(html).toContain('data-glyph="SH"')
    expect(html).toContain('lucide-bot')
  })

  it('a_missing_user_name_still_names_the_wrapper_without_throwing', () => {
    expect(render('human', { userName: undefined })).toContain('aria-label="Human"')
  })

  it('an_assignee_shows_its_avatar_and_name_beside_the_owner_in_the_one_named_image', () => {
    const html = render('agent', { assigneeName: 'Priya Shah' })
    expect(html).toMatch(/data-slot="assignee-name"[^>]*>Priya Shah</)
    expect(html).toContain('data-glyph="PS"')
    expect(html).toContain('lucide-bot')
    expect(html.match(/role="img"/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Agent, assigned to Priya Shah"')
  })

  it('an_ended_manager_is_named_in_text', () => {
    expect(render('human', { assigneeName: 'Ended Manager' })).toMatch(/data-slot="assignee-name"[^>]*>Ended Manager</)
  })

  it('no_assignee_adds_no_name_or_second_avatar', () => {
    const html = render('agent')
    expect(html).not.toContain('assignee-name')
    expect(html).not.toContain('assigned to')
  })
})

// The class tokens of every element carrying `data-slot="<slot>"`, in document order.
const classesOf = (html: string, slot: string): string[][] =>
  [...html.matchAll(new RegExp(`<[^>]*data-slot="${slot}"[^>]*>`, 'g'))].map((m) => (/class="([^"]*)"/.exec(m[0])?.[1] ?? '').split(/\s+/).filter(Boolean))

describe('OwnerAvatar cluster in a narrow rail', () => {
  const LONG = 'frosty-stork-of-the-north-marsh'

  it('the_assignee_name_may_shrink_and_ellipsise_but_keeps_a_visible_floor_so_it_is_never_0px', () => {
    // Mutation: drop the min-w floor and the name collapses to 0px when the rail is narrow.
    const [name] = classesOf(render('either', { assigneeName: 'frosty-stork' }), 'assignee-name')
    expect(name).toEqual(expect.arrayContaining(['truncate', 'max-w-24']))
    expect(name?.some((c) => /^min-w-(?!0$)\S+$/.test(c))).toBe(true)
  })

  it('every_avatar_in_the_cluster_and_the_group_that_overlaps_two_of_them_refuse_to_shrink', () => {
    // A shrinking avatar is squeezed under the chip beside it, which is the overlap seen at 346px.
    const html = render('either', { assigneeName: 'frosty-stork' })
    const avatars = classesOf(html, 'avatar')
    expect(avatars).toHaveLength(3)
    for (const classes of avatars) expect(classes).toContain('shrink-0')
    expect(classesOf(html, 'avatar-group')[0]).toContain('shrink-0')
  })

  it('the_wrapper_may_not_shrink_below_its_min_content_so_the_avatars_and_name_floor_never_overflow_it', () => {
    // Mutation: put min-w-0 back on the wrapper and it shrinks under its shrink-0 children, which then overflow and overlap the chip beside it.
    const [wrapper] = classesOf(render('either', { assigneeName: 'frosty-stork' }), 'owner-avatar')
    expect(wrapper).toBeDefined()
    expect(wrapper).not.toContain('min-w-0')
  })

  it('a_truncated_assignee_name_stays_whole_in_the_accessible_name_and_the_tooltip', () => {
    const html = render('either', { assigneeName: LONG })
    expect(html).toContain(`aria-label="Shared, assigned to ${LONG}"`)
    expect(html).toContain(`data-slot="tooltip-content">Shared, assigned to ${LONG}<`)
    expect(html).toMatch(new RegExp(`data-slot="assignee-name"[^>]*>${LONG}<`))
  })

  it('the_wrapper_wraps_so_a_narrow_cell_drops_the_assignee_to_a_second_line_instead_of_overhanging_the_row', () => {
    // Mutation: drop flex-wrap and the summed min-content overhangs the 45% owner column, scrolling the pane sideways at 240px.
    const [wrapper] = classesOf(render('either', { assigneeName: 'frosty-stork' }), 'owner-avatar')
    expect(wrapper).toContain('flex-wrap')
  })

  it('the_assignee_avatar_and_name_wrap_as_one_unit_so_the_avatar_is_never_stranded_from_its_name', () => {
    // Mutation: flatten the group back into the wrapper and a wrap can leave the avatar alone on one line and the name on the next.
    const html = render('either', { assigneeName: 'Priya Shah' })
    expect(html).toMatch(/data-slot="owner-avatar-assignee"[^>]*>.*?data-glyph="PS".*?data-slot="assignee-name"[^>]*>Priya Shah<\/span><\/span><\/div>/)
    const [group] = classesOf(html, 'owner-avatar-assignee')
    expect(group).toContain('inline-flex')
    expect(group).toContain('items-center')
  })
})
