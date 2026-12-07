import rustSource from '../../../../src-tauri/src/omp/curated/catalogue.rs?raw'
import { describe, expect, it } from 'vitest'
import { OMP_SETTINGS_CATALOGUE } from './ompSettingsCatalogue'

// The keys FINDINGS item 67 records as "Applies now". The shipped set must equal this, so a new key
// (or a dropped one) needs a deliberate edit here that mirrors item 67, never a silent addition.
const PROVEN_LIVE = ['advisor.enabled', 'lsp.enabled', 'skills.enableSkillCommands', 'tui.reactions', 'ttsr.enabled']
// Shipped without a probe, so the row says "Applies to new Sessions" and never claims a live effect.
const NEW_SESSIONS_ONLY = ['bash.gitGuard']
const NEXT_MESSAGE = 'Takes effect on your next message.'

const RUST_KIND_TO_ROW_KIND: Record<string, string> = { Bool: 'toggle', Int: 'count', Enum: 'enum', Text: 'text' }

function rustCatalogue(): Map<string, string | undefined> {
  const start = rustSource.indexOf('pub const CURATED')
  const block = rustSource.slice(start, rustSource.indexOf('];', start))
  return new Map([...block.matchAll(/key:\s*"([^"]+)",\s*kind:\s*Kind::(\w+)/g)].map((m): [string, string | undefined] => [m[1] ?? '', RUST_KIND_TO_ROW_KIND[m[2] ?? '']]))
}

describe('the curated agent settings catalogue', () => {
  it('claims "applies now" for exactly the keys the probe recorded as live', () => {
    const claimed = OMP_SETTINGS_CATALOGUE.filter((info) => info.appliesNow === true).map((info) => info.key)
    expect([...claimed].sort()).toEqual([...PROVEN_LIVE].sort())
  })

  it('ships the proven-live keys plus the keys that apply to new Sessions only, no more and no fewer', () => {
    expect(OMP_SETTINGS_CATALOGUE.map((info) => info.key).sort()).toEqual([...PROVEN_LIVE, ...NEW_SESSIONS_ONLY].sort())
  })

  it('tells the user a live change takes effect on the next message, never on a new Session', () => {
    for (const info of OMP_SETTINGS_CATALOGUE.filter((row) => row.appliesNow === true)) {
      expect(info.description, info.key).toContain(NEXT_MESSAGE)
      expect(info.description, info.key).not.toMatch(/new session/i)
    }
  })

  it('lists the same keys, with the same kinds, as the Rust catalogue', () => {
    const rust = rustCatalogue()
    expect(rust.size).toBeGreaterThan(0)
    expect(new Map(OMP_SETTINGS_CATALOGUE.map((info) => [info.key, info.kind]))).toEqual(rust)
  })

  it('has one row per key, each labelled and described without the agent product name', () => {
    const keys = OMP_SETTINGS_CATALOGUE.map((info) => info.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const info of OMP_SETTINGS_CATALOGUE) {
      expect(info.label.trim(), info.key).not.toBe('')
      expect(info.description.trim(), info.key).not.toBe('')
      expect(`${info.label} ${info.group} ${info.description}`, info.key).not.toMatch(/\b(omp|oh[- ]my[- ]pi)\b/i)
    }
  })
})
