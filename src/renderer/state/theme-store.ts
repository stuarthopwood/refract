import { useMemo } from 'react'
import { create } from 'zustand'
import { toast } from 'sonner'
import { CSS_VARIABLES_SYNTAX_THEME, THEMES, isLightTheme, isThemeId } from '../../shared/themes'
import type { ThemeId } from '../../shared/themes'
import type { CustomTheme, RejectedTheme } from '../../shared/ipc-themes'
import { applyTokens, clearTokens } from '../lib/themeTokens'
import { notify } from './notify'

interface ThemeState {
  theme: ThemeId
  customId: string | null
  customThemes: CustomTheme[]
  rejected: RejectedTheme[]
  save(id: ThemeId): Promise<boolean>
  saveCustom(id: string | null): Promise<boolean>
  refreshCustomThemes(): Promise<boolean>
  resetToDark(): Promise<boolean>
  setTheme(theme: ThemeId, customId?: string | null): void
}

let latestSaveId = 0
// Optimistic picks clear customId before the save lands, so the persisted custom theme is tracked separately.
let confirmedCustomId: string | null = null

// Does not bump latestSaveId: a bump would make an in-flight built-in save look stale and drop its result.
async function clearStaleCustom(quiet = false): Promise<boolean> {
  try {
    const result = await window.refract.themes.setCustom(null)
    if (result.ok) {
      confirmedCustomId = result.value.customTheme ?? null
      return true
    }
    if (!quiet) notify(result.error)
  } catch (err: unknown) {
    console.error('themes.setCustom threw', err)
    if (!quiet) notify({ code: 'unsupported', message: 'Could not save custom theme.' })
  }
  return false
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: 'dark',
  customId: null,
  customThemes: [],
  rejected: [],

  save: async (id) => {
    const requestId = ++latestSaveId
    const previous = { theme: get().theme, customId: confirmedCustomId }
    // Optimistic so a fast A -> B -> A arrow sequence always lands on the last choice.
    set({ theme: id, customId: null })
    const rollback = () => {
      if (requestId === latestSaveId) set(previous)
    }
    try {
      const result = await window.refract.theme.set(id)
      if (result.ok) {
        // A newer choice is in flight; applying this older result would flip the picker back.
        if (requestId !== latestSaveId) return true
        set({ theme: result.value.theme })
        // Picking a built-in preset leaves any custom theme.
        if (confirmedCustomId !== null && !(await clearStaleCustom(true))) {
          // The built-in preset saved, so this still counts as applied; the custom theme keeps winning until it clears.
          if (requestId === latestSaveId) set({ customId: confirmedCustomId })
          toast.warning('Theme saved, but your custom theme could not be cleared and is still in use.')
        }
        return true
      }
      rollback()
      notify(result.error)
      return false
    } catch (err: unknown) {
      rollback()
      console.error('theme.set threw', err)
      notify({ code: 'unsupported', message: 'Could not save theme.' })
      return false
    }
  },

  saveCustom: async (id) => {
    const requestId = ++latestSaveId
    const previousCustomId = confirmedCustomId
    set({ customId: id })
    let result: Awaited<ReturnType<typeof window.refract.themes.setCustom>>
    try {
      result = await window.refract.themes.setCustom(id)
    } catch (err: unknown) {
      // The IPC may have applied before it threw, so the persisted id is unknown; fall back to no custom theme.
      confirmedCustomId = null
      if (requestId === latestSaveId) set({ customId: null })
      console.error('themes.setCustom threw', err)
      notify({ code: 'unsupported', message: 'Could not save custom theme.' })
      return false
    }
    if (result.ok) {
      confirmedCustomId = result.value.customTheme ?? null
      if (requestId !== latestSaveId) {
        // A later built-in pick saw no custom theme saved yet and skipped clearing it.
        if (confirmedCustomId !== null && get().customId === null) return clearStaleCustom()
        return true
      }
      set({ customId: confirmedCustomId })
      if (id !== null) toast.info('Custom theme applied. If it is hard to read, press Ctrl+Shift+0 to reset to Dark.', { id: 'custom-theme-applied' })
      return true
    }
    if (requestId === latestSaveId) set({ customId: previousCustomId })
    notify(result.error)
    return false
  },

  refreshCustomThemes: async () => {
    let result: Awaited<ReturnType<typeof window.refract.themes.list>>
    try {
      result = await window.refract.themes.list()
    } catch (err: unknown) {
      console.error('themes.list threw', err)
      notify({ code: 'unsupported', message: 'Could not load custom themes.' })
      return false
    }
    if (!result.ok) {
      notify(result.error)
      return false
    }
    const { themes, rejected } = result.value
    const known = new Set(get().rejected.map((r) => r.file))
    const fresh = rejected.filter((r) => !known.has(r.file))
    if (fresh.length > 0 && listedOnce) {
      toast.error(`Couldn't load ${fresh.length === 1 ? fresh[0]?.file : `${fresh.length} theme files`}. See Settings > Appearance.`, { id: 'theme-rejected' })
    }
    listedOnce = true
    set({ customThemes: themes, rejected })
    return true
  },

  setTheme: (theme, customId) => {
    if (customId !== undefined) confirmedCustomId = customId
    set(customId === undefined ? { theme } : { theme, customId })
  },

  resetToDark: async () => {
    const ok = await get().save('dark')
    if (ok) toast.success('Theme reset to Dark.', { id: 'theme-reset' })
    return ok
  }
}))

let listedOnce = false

/** The custom theme the user has active, or null when a built-in is showing. */
export function activeCustomTheme(state: Pick<ThemeState, 'customId' | 'customThemes'>): CustomTheme | null {
  return state.customThemes.find((t) => t.id === state.customId) ?? null
}

/** A custom theme follows its base preset for Mermaid and Shiki (#1474 derives them from tokens). */
export function activeThemeId(state: Pick<ThemeState, 'theme' | 'customId' | 'customThemes'>): ThemeId {
  const custom = activeCustomTheme({ customId: state.customId, customThemes: state.customThemes })
  if (custom) return custom.base
  return isThemeId(state.theme) ? state.theme : 'dark'
}

/** `document.documentElement`'s class is always exactly this, replacing the old hardcoded */
export function themeClassName(id: ThemeId): string {
  return `theme-${id}`
}

let appliedProps: string[] = []

function applyTheme(state: Pick<ThemeState, 'theme' | 'customId' | 'customThemes'>): void {
  const id = activeThemeId(state)
  const next = themeClassName(id)
  const root = document.documentElement
  for (const cls of Array.from(root.classList)) {
    if (cls.startsWith('theme-') && cls !== next) root.classList.remove(cls)
  }
  // Light presets drop `dark` so the Tailwind `dark:` twins stay off; `color-scheme` follows in globals.css.
  root.classList.toggle('dark', !isLightTheme(id))
  root.classList.add(next)
  clearTokens(root, appliedProps)
  const custom = activeCustomTheme(state)
  appliedProps = custom ? applyTokens(root, custom.tokens) : []
}

function sameCustom(a: CustomTheme | null, b: CustomTheme | null): boolean {
  return a === b || (a !== null && b !== null && a.id === b.id && a.base === b.base && JSON.stringify(a.tokens) === JSON.stringify(b.tokens))
}

useThemeStore.subscribe((state, prev) => {
  if (state.theme === prev.theme && state.customId === prev.customId && sameCustom(activeCustomTheme(state), activeCustomTheme(prev))) return
  applyTheme(state)
})

/** Seeds this store from the synchronous bootstrap and applies the matching class and tokens. */
export function initThemeStore(theme: ThemeId, custom?: CustomTheme | null): void {
  confirmedCustomId = custom?.id ?? null
  useThemeStore.setState({ theme, customId: custom?.id ?? null, customThemes: custom ? [custom] : [] })
  applyTheme(useThemeStore.getState())
}

/** Convenience hook for a component that only needs to know what to render/highlight right now */
export function useActiveThemeId(): ThemeId {
  return useThemeStore(activeThemeId)
}

/** Changes whenever the applied theme's colours change (preset, custom pick, or custom token edit). */
export function useThemeKey(): string {
  const theme = useThemeStore((s) => s.theme)
  const customId = useThemeStore((s) => s.customId)
  const tokens = useThemeStore((s) => activeCustomTheme(s)?.tokens)
  // Stringify only when the token object itself changes, not on every unrelated store update.
  return useMemo(() => `${theme}|${customId ?? ''}|${JSON.stringify(tokens ?? {})}`, [theme, customId, tokens])
}

/** Shiki theme for code blocks: a custom theme that overrides any syntax token needs the CSS-variables theme. */
export function useSyntaxTheme(): string {
  return useThemeStore((s) => {
    const tokens = activeCustomTheme(s)?.tokens ?? {}
    const overridden = Object.keys(tokens).some((k) => k === 'code-block-fg' || k.startsWith('syntax-'))
    return overridden ? CSS_VARIABLES_SYNTAX_THEME : THEMES[activeThemeId(s)].syntaxTheme
  })
}
