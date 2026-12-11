import { describe, expect, it, vi } from 'vitest'
import { CHAT_MODEL_ROLES, ROLE_CATALOG_KIND, isModelRoleId } from '../../../shared/model'
import { ROLE_ICON, ROLE_LABEL } from '../../lib/modelRoles'
import { CHAT_ROLE_DESCRIPTORS, ROLE_GROUPS, unsetLabelFor } from './ModelRolesSection'

// The shared state barrel touches `window` on import and the node test environment has none; hoisted so it runs first.
vi.hoisted(() => {
  const noop = () => {}
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }) })
})

const DIRECTOR_ROLES = ['director', 'manager', 'staff'] as const

describe('Director mode roles in Settings > Models (FR-689)', () => {
  it('Given the three roles, Then each is a chat role the IPC boundary accepts', () => {
    for (const role of DIRECTOR_ROLES) {
      expect(isModelRoleId(role)).toBe(true)
      expect(CHAT_MODEL_ROLES).toContain(role)
      expect(ROLE_CATALOG_KIND[role]).toBe('chat')
    }
  })

  it('shows them in one Director mode group, in Director, Manager, Staff order', () => {
    const group = ROLE_GROUPS.find((entry) => entry.title === 'Director mode')
    expect(group?.roles).toEqual(['director', 'manager', 'staff'])
  })

  it('lists every chat role in exactly one group', () => {
    const grouped = ROLE_GROUPS.flatMap((entry) => entry.roles).filter((role) => CHAT_MODEL_ROLES.includes(role))
    expect([...grouped].sort()).toEqual([...CHAT_MODEL_ROLES].sort())
  })

  it('describes each role with the spec wording and a label the composer chip shares', () => {
    const byRole = Object.fromEntries(CHAT_ROLE_DESCRIPTORS.map((entry) => [entry.role, entry]))
    expect(byRole.director?.description).toBe('The Session in Director mode: plans and delegates, never edits.')
    expect(byRole.manager?.description).toBe('Manager Sessions that own one goal or lane (used by Managers).')
    expect(byRole.staff?.description).toBe('Subagents the Director and Managers start; falls back to Task.')
    expect(DIRECTOR_ROLES.map((role) => ROLE_LABEL[role])).toEqual(['Director', 'Manager', 'Staff'])
    for (const role of DIRECTOR_ROLES) expect(ROLE_ICON[role]).toBeDefined()
  })

  it('points the Advisor help at where it is turned on', () => {
    const advisor = CHAT_ROLE_DESCRIPTORS.find((entry) => entry.role === 'advisor')
    expect(advisor?.description).toContain('Settings > Agent > Second opinion')
  })

  it('Given a blank Staff row, Then it says it follows Task', () => {
    expect(unsetLabelFor('staff')).toBe('Follows Task')
    expect(unsetLabelFor('director')).toBe('The agent picks one automatically')
    expect(unsetLabelFor('slow')).toBe('Inherit Default')
  })
})
