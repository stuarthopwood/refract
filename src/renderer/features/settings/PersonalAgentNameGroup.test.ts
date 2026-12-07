// No jsdom: the group renders to a string; the field and switch props the real components receive are captured to
// drive commit and toggle (the PersonalAgentSection.test.ts pattern). Enter, blur and Escape are covered by ValidatedTextField.interaction.test.ts.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingSwitchRow as SettingSwitchRowComponent } from '@/components/SettingSwitchRow'
import type { ValidatedTextField as ValidatedTextFieldComponent } from '@/components/ValidatedTextField'
import { PersonalAgentNameGroup, validateNameDraft } from './PersonalAgentNameGroup'

type FieldProps = Parameters<typeof ValidatedTextFieldComponent>[0]
type SwitchProps = Parameters<typeof SettingSwitchRowComponent>[0]

const mocks = vi.hoisted(() => ({
  sessions: [] as { id: string; kind: string; name: string }[],
  settings: {} as Record<string, unknown>,
  rename: vi.fn(),
  setPersonalAgentMessageable: vi.fn(),
  field: null as unknown,
  switchRow: null as unknown
}))

vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions, rename: mocks.rename }),
  useSettingsStore: (select: (state: object) => unknown) =>
    select({ settings: mocks.settings, setPersonalAgentMessageable: mocks.setPersonalAgentMessageable })
}))
vi.mock('@/components/ValidatedTextField', async (importOriginal) => {
  const actual = await importOriginal<{ ValidatedTextField: typeof ValidatedTextFieldComponent }>()
  return {
    ValidatedTextField: (props: FieldProps) => {
      mocks.field = props
      return actual.ValidatedTextField(props)
    }
  }
})
vi.mock('@/components/SettingSwitchRow', async (importOriginal) => {
  const actual = await importOriginal<{ SettingSwitchRow: typeof SettingSwitchRowComponent }>()
  return {
    SettingSwitchRow: (props: SwitchProps) => {
      mocks.switchRow = props
      return actual.SettingSwitchRow(props)
    }
  }
})

const personal = (name: string) => ({ id: 'p1', kind: 'personal', name })
const field = () => mocks.field as FieldProps
const switchRow = () => mocks.switchRow as SwitchProps

function render(sessions: typeof mocks.sessions, settings: Record<string, unknown> = {}): string {
  mocks.sessions = sessions
  mocks.settings = settings
  return renderToStaticMarkup(createElement(PersonalAgentNameGroup))
}

describe('Settings > Personal Agent > Name and messages (#2510, FR-003)', () => {
  beforeEach(() => {
    mocks.rename.mockReset()
    mocks.setPersonalAgentMessageable.mockReset()
  })

  it('shows_the_stored_name_in_a_labelled_field_described_by_the_row', () => {
    const html = render([personal('Skippy')])
    expect(html).toMatch(/<label[^>]*for="personal-agent-name"[^>]*>Name<\/label>/)
    expect(html).toMatch(/<input[^>]*id="personal-agent-name"[^>]*aria-describedby="personal-agent-name-description"[^>]*value="Skippy"/)
  })

  it('follows_a_rename_made_elsewhere_with_no_second_source_of_truth', () => {
    render([personal('Skippy')])
    expect(field().value).toBe('Skippy')
    render([personal('Pip')])
    expect(field().value).toBe('Pip')
  })

  it('commits_a_valid_name_through_sessions_rename_for_the_personal_session', async () => {
    mocks.rename.mockResolvedValue(true)
    render([{ id: 'x', kind: 'project', name: 'Docs' }, personal('Skippy')])
    await expect(field().onCommit('Pip')).resolves.toBe(true)
    expect(mocks.rename).toHaveBeenCalledExactlyOnceWith('p1', 'Pip')
  })

  it('reports_a_refused_rename_as_not_saved', async () => {
    mocks.rename.mockResolvedValue(false)
    render([personal('Skippy')])
    await expect(field().onCommit('Pip')).resolves.toBe(false)
  })

  it('disables_the_field_until_the_personal_session_exists_and_never_renames', async () => {
    const html = render([])
    expect(field().disabled).toBe(true)
    expect(html).toContain('<span id="personal-agent-name-note" class="text-xs text-muted-foreground">You can rename it once it has started.</span>')
    expect(html).toMatch(/<input[^>]*aria-describedby="personal-agent-name-description personal-agent-name-note"/)
    await expect(field().onCommit('Pip')).resolves.toBe(false)
    expect(mocks.rename).not.toHaveBeenCalled()
  })

  it.each([
    ['', 'Enter a name.'],
    ['   ', 'Enter a name.'],
    ['a'.repeat(41), 'Use 40 characters or fewer.'],
    ['Sk\nippy', "Use letters, numbers and punctuation only; line breaks and other control characters aren't allowed."]
  ])('rejects_%j_with_a_sentence_instead_of_a_value', (draft, message) => {
    expect(validateNameDraft(draft)).toEqual({ ok: false, message })
  })

  it('stores_the_trimmed_name_and_keeps_markup_characters', () => {
    expect(validateNameDraft(' Skippy ')).toEqual({ ok: true, value: 'Skippy' })
    expect(validateNameDraft('Sk"<&>ippy')).toEqual({ ok: true, value: 'Sk"<&>ippy' })
  })

  it('names_the_switch_after_the_current_name_and_reads_a_missing_setting_as_on', () => {
    const html = render([personal('Skippy')])
    expect(html).toMatch(/<label[^>]*for="personal-agent-messageable"[^>]*>Let other Sessions message Skippy<\/label>/)
    expect(switchRow().checked).toBe(true)
    render([personal('Pip')])
    expect(switchRow().label).toBe('Let other Sessions message Pip')
  })

  it('reads_an_explicit_false_as_off_and_writes_the_toggle', () => {
    render([personal('Skippy')], { personalAgentMessageable: false })
    expect(switchRow().checked).toBe(false)
    switchRow().onCheckedChange(true)
    expect(mocks.setPersonalAgentMessageable).toHaveBeenCalledExactlyOnceWith(true)
  })
})
