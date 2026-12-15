import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readSourceFiles } from '../../../../scripts/source-files.mjs'

const RENDERER_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SPINNER_FILE = join('components', 'ui', 'spinner.tsx')

describe('one spinner (#1848)', () => {
  it('keeps_animate_spin_inside_the_shared_spinner_component', async () => {
    const offenders = (await readSourceFiles(RENDERER_ROOT))
      .filter(([file, text]) => relative(RENDERER_ROOT, file) !== SPINNER_FILE && text.includes('animate-spin'))
      .map(([file]) => relative(RENDERER_ROOT, file))
    expect(offenders, 'render <Spinner /> from components/ui/spinner instead of a raw animate-spin').toEqual([])
  })
})
