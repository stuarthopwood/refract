import { describe, expect, it } from 'vitest'
import { summarizeSubagentStatuses } from '../subagents/subagentStatus'
import { extractResultSummary, plainSummary, stripShellSetup, stripTaskResultWrapper, unsettledRollupText } from './stageMeta'

describe('extractResultSummary (#2242)', () => {
  const wrapped = '<task-result id="AwaySpecLane" agent="task" status="completed" duration="3m31s">\n## Fixed the **flaky** test\nMore detail\n</task-result>'

  it('drops the OMP <task-result> wrapper and the heading marker, keeping inline Markdown for the card to render', () => {
    expect(extractResultSummary(wrapped)).toBe('Fixed the **flaky** test')
  })

  it('returns undefined for a wrapper with nothing inside', () => {
    expect(extractResultSummary('<task-result id="A" status="completed"></task-result>')).toBeUndefined()
  })

  it('removes only the wrapper tags in stripTaskResultWrapper', () => {
    expect(stripTaskResultWrapper(wrapped)).toBe('## Fixed the **flaky** test\nMore detail')
  })

  it('flattens a summary to plain words for tooltips and accessible names', () => {
    expect(plainSummary('Fixed **two** `a.ts` bugs, see [the PR](https://x.test/1)')).toBe('Fixed two a.ts bugs, see the PR')
  })
})

describe('extractResultSummary truncation and block markers (#2242)', () => {
  it('keeps a 120-character line whole', () => {
    const line = 'a'.repeat(120)
    expect(extractResultSummary(line)).toBe(line)
  })

  it('cuts a 121-character line to 120 characters plus an ellipsis', () => {
    expect(extractResultSummary('a'.repeat(121))).toBe(`${'a'.repeat(120)}\u2026`)
  })

  it('drops a leading list marker', () => {
    expect(extractResultSummary('- Fixed the test')).toBe('Fixed the test')
  })

  it('drops a leading star list marker', () => {
    expect(extractResultSummary('* Fixed the test')).toBe('Fixed the test')
  })

  it('drops a leading quote marker', () => {
    expect(extractResultSummary('> Fixed the test')).toBe('Fixed the test')
  })

  it('skips a line that is only a marker and uses the next', () => {
    expect(extractResultSummary('-\n\nFixed the test')).toBe('Fixed the test')
  })
})

describe('stripTaskResultWrapper edges (#2242)', () => {
  it('strips an opening tag with no closing tag', () => {
    expect(stripTaskResultWrapper('<task-result id="A" status="completed">\nDone')).toBe('Done')
  })

  it('strips a closing tag with no opening tag', () => {
    expect(stripTaskResultWrapper('Done\n</task-result>')).toBe('Done')
  })

  it('strips an upper-case wrapper', () => {
    expect(stripTaskResultWrapper('<TASK-RESULT id="A">\nDone\n</TASK-RESULT>')).toBe('Done')
  })

  it('tolerates an opening tag cut off before its `>`', () => {
    expect(stripTaskResultWrapper('<task-result id="A" stat\nDone')).toBe('Done')
  })

  it('does not let a later quote marker widen a cut-off opening tag', () => {
    expect(stripTaskResultWrapper('<task-result id="A"\n> quoted line')).toBe('> quoted line')
  })

  it('keeps a task-result tag quoted inside a code fence', () => {
    const body = 'Use:\n```\n<task-result id="x">\nhi\n</task-result>\n```\nDone'
    expect(stripTaskResultWrapper(`<task-result id="A">\n${body}\n</task-result>`)).toBe(body)
  })

  it('does not touch a tag that merely starts with the same letters', () => {
    expect(stripTaskResultWrapper('<task-results>\nDone')).toBe('<task-results>\nDone')
  })
})

describe('plainSummary (#2242)', () => {
  it('keeps a lone asterisk used as a multiplication sign', () => {
    expect(plainSummary('Computed 2 * 3 and 4 * 5')).toBe('Computed 2 * 3 and 4 * 5')
  })

  it('keeps a lone double underscore', () => {
    expect(plainSummary('Renamed a __ b')).toBe('Renamed a __ b')
  })

  it('keeps underscores inside an identifier', () => {
    expect(plainSummary('Fixed snake_case_name and my_var')).toBe('Fixed snake_case_name and my_var')
  })

  it('strips paired single-asterisk and underscore emphasis', () => {
    expect(plainSummary('It was *really* _quite_ good')).toBe('It was really quite good')
  })

  it('strips paired bold, strikethrough and code markers', () => {
    expect(plainSummary('**bold** ~~gone~~ `code`')).toBe('bold gone code')
  })

  it('does not read emphasis inside a code span', () => {
    expect(plainSummary('Ran `a * b * c`')).toBe('Ran a * b * c')
  })

  it('keeps a link label when the URL contains a closing parenthesis', () => {
    expect(plainSummary('See [Foo](https://en.wikipedia.org/wiki/Foo_(bar)) now')).toBe('See Foo now')
  })

  it('keeps the alt text of an image', () => {
    expect(plainSummary('![diagram](https://x.test/a.png) done')).toBe('diagram done')
  })
})

describe('stripShellSetup (FR-177)', () => {
  it.each([
    ['cd C:/Repos/x && pnpm test', 'pnpm test'],
    ['cd "C:/My Repos/x" && export GIT_TERMINAL_PROMPT=0 && git status', 'git status'],
    ['export A=1; export B="two words"; node build.js', 'node build.js'],
    ['FOO=bar BAZ=1 pnpm ci:local', 'pnpm ci:local'],
    ['set -e; cargo build', 'cargo build'],
    ["$env:CI='1'; pnpm test", 'pnpm test']
  ])('strips the setup from %s', (input, expected) => {
    expect(stripShellSetup(input)).toBe(expected)
  })
  // Pinned behaviour: only `&&` and `;` chain setup, matching is case-insensitive, and a quoted `&&` is never a separator.
  it.each([
    ['cdk deploy', 'cdk deploy'],
    ['cd-hit -i x', 'cd-hit -i x'],
    ['cd a; cd b && cmd', 'cmd'],
    ['cd x || cmd', 'cd x || cmd'],
    ['git commit -m "a && b"', 'git commit -m "a && b"'],
    ['FOO="a b" cmd', 'cmd'],
    ['CD x && cmd', 'cmd'],
    ['Export X=1; cmd', 'cmd']
  ])('keeps %s as %s', (input, expected) => {
    expect(stripShellSetup(input)).toBe(expected)
  })

  it('leaves a plain command and a lone cd alone', () => {
    expect(stripShellSetup('pnpm test')).toBe('pnpm test')
    expect(stripShellSetup('cd C:/x')).toBe('cd C:/x')
  })

  it('returns the raw text when only setup is present', () => {
    expect(stripShellSetup('export A=1;')).toBe('export A=1;')
  })
})

describe('unsettledRollupText', () => {
  it('names exited agents', () => {
    expect(unsettledRollupText(summarizeSubagentStatuses(['exited', 'finished']))).toBe('1 exited')
  })

  it('names parked agents', () => {
    expect(unsettledRollupText(summarizeSubagentStatuses(['parked', 'parked']))).toBe('2 parked')
  })

  it('drops zero counts and is empty when everything finished', () => {
    expect(unsettledRollupText(summarizeSubagentStatuses(['finished']))).toBe('')
  })
})
