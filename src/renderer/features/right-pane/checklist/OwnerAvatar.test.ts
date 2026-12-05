// The repo has no DOM, so the avatar renders to a string. The file is `.test.ts` because vitest only includes `src/**/*.test.ts`.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ItemOwner } from '../../../../shared/checklist'
import { OwnerAvatar, OWNER_LABEL } from './OwnerAvatar'

const render = (owner: ItemOwner, extra: { userName?: string; userAvatarUrl?: string } = {}): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(OwnerAvatar, { owner, agentName: 'Refract', userName: 'Stuart Hopwood', ...extra })))

describe('OwnerAvatar', () => {
  it.each([
    ['human', 'Yours'],
    ['agent', "Agent's"],
    ['either', 'Either of you']
  ] as const)('%s_is_one_image_named_%s', (owner, name) => {
    const html = render(owner)
    expect(OWNER_LABEL[owner]).toBe(name)
    expect(html.match(/role="img"/g)).toHaveLength(1)
    expect(html).toContain(`aria-label="${name.replace("'", '&#x27;')}"`)
  })

  it('the_wrapper_is_not_a_tab_stop', () => {
    expect(render('human')).toContain('tabindex="-1"')
  })

  it('human_shows_the_users_initials_and_never_the_bot', () => {
    const html = render('human')
    expect(html).toContain('data-glyph="SH"')
    expect(html).not.toContain('lucide-bot')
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
    expect(render('human', { userName: undefined })).toContain('aria-label="Yours"')
  })
})
