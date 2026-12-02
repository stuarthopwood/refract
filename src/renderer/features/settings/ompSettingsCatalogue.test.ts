import rustSource from '../../../../src-tauri/src/omp/curated/catalogue.rs?raw'
import { describe, expect, it } from 'vitest'
import { OMP_SETTINGS_CATALOGUE } from './ompSettingsCatalogue'

// The keys FINDINGS item 67 records as "Applies now"; hard-coded so a row cannot start claiming it
// without that item being updated first.
const PROVEN_LIVE = ['advisor.enabled', 'lsp.enabled', 'skills.enableSkillCommands', 'tui.reactions', 'ttsr.enabled']
// Ignored or inconclusive in item 67, so a row for any of them would promise an effect nobody saw.
const NOT_PROVEN = ['composer.predictions', 'composer.shape', 'composer.tokenRate', 'composer.providerIcon', 'goal.enabled', 'prewalk.enabled', 'prewalk.auto', 'async.widgets', 'recap.enabled', 'recap.idleSeconds']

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

  it('ships no key the probe found ignored or inconclusive', () => {
    const shipped = OMP_SETTINGS_CATALOGUE.map((info) => info.key)
    expect(shipped.filter((key) => NOT_PROVEN.includes(key))).toEqual([])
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
      expect(`${info.label} ${info.group} ${info.description}`, info.key).not.toMatch(/\bomp\b/i)
    }
  })
})
