import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { describe, expect, it } from 'vitest'
import { findLockedBlocks, type LockedBlock } from './findLocked'
import { createDocState } from './serializeDoc'

function locked(text: string, budgetMs = 1000) {
  const state = createDocState(text, markdown({ base: markdownLanguage }))
  // `ensureSyntaxTree` returns null when its budget runs out (a loaded machine), so finish the parse with no budget. The
  // state keeps the tree it was made with: only the next state, from an update, carries the finished one.
  const tree = ensureSyntaxTree(state, state.doc.length, budgetMs) ?? ensureSyntaxTree(state, state.doc.length, Infinity)
  if (!tree) throw new Error('the markdown parser never finished')
  return findLockedBlocks(state.update({}).state)
}

const kinds = (text: string) => locked(text).map((block) => block.kind)

/** The only block of `text`; a missing one fails the test with the text, not with a type error. */
function onlyBlock(text: string): LockedBlock {
  const [block] = locked(text)
  if (!block) throw new Error(`no locked block in ${JSON.stringify(text)}`)
  return block
}

describe('findLockedBlocks', () => {
  describe('front matter', () => {
    it('locks the YAML block from the first line to its closing fence', () => {
      const text = '---\ntitle: x\n---\n\n# Heading'
      expect(locked(text)).toEqual([{ kind: 'front-matter', from: 0, to: 16, text: '' }])
    })

    it('accepts a BOM before the opening fence and `...` as the closing one', () => {
      expect(kinds('\uFEFF---\na: 1\n...\n\nBody')).toEqual(['front-matter'])
    })

    it('does not lock a leading rule that never closes', () => {
      expect(kinds('---\nno closing fence here')).toEqual([])
    })

    it('does not lock fences that are not on the first line', () => {
      expect(kinds('Intro\n\n---\ntitle: x\n---\n')).toEqual([])
    })
  })

  describe('mermaid', () => {
    it('locks a mermaid fence and carries the diagram source as its text', () => {
      const text = 'Before\n\n```mermaid\ngraph TD\n  A-->B\n```\n\nAfter'
      const block = onlyBlock(text)
      expect(block).toMatchObject({ kind: 'mermaid', text: 'graph TD\n  A-->B' })
    })

    it('covers the whole fence', () => {
      const text = 'Before\n\n```mermaid\ngraph TD\n  A-->B\n```\n\nAfter'
      const block = onlyBlock(text)
      expect(text.slice(block.from, block.to)).toBe('```mermaid\ngraph TD\n  A-->B\n```')
    })

    it('matches the language name case-insensitively', () => {
      expect(kinds('```Mermaid\nflowchart LR\n```')).toEqual(['mermaid'])
    })

    it("joins the diagram lines with the document's own line break", () => {
      expect(onlyBlock('```mermaid\r\ngraph TD\r\n  A-->B\r\n```\r\n').text).toBe('graph TD\r\n  A-->B')
    })

    it('keeps the source of an unclosed fence, without the closing-line cut', () => {
      expect(onlyBlock('```mermaid\ngraph TD')).toMatchObject({ kind: 'mermaid', text: '\ngraph TD' })
    })

    it('leaves other fenced code unlocked', () => {
      expect(kinds('```ts\nconst a = 1\n```\n\n```\nplain\n```')).toEqual([])
    })
  })

  describe('raw HTML', () => {
    it('locks an HTML block with empty card text', () => {
      const text = 'Intro\n\n<div>\n  hi\n</div>\n\nOutro'
      const block = onlyBlock(text)
      expect(block).toMatchObject({ kind: 'html', text: '' })
      expect(text.slice(block.from, block.to)).toBe('<div>\n  hi\n</div>')
    })

    it('locks an HTML comment', () => {
      expect(kinds('<!-- a note -->\n\nText')).toEqual(['html'])
    })

    it('does not lock inline HTML inside a paragraph', () => {
      expect(kinds('Some <b>bold</b> text')).toEqual([])
    })
  })

  describe('footnotes', () => {
    it('locks a definition and its indented continuation lines, not what follows', () => {
      const text = 'Text[^1]\n\n[^1]: First line\n    continued\n\nPara'
      const block = onlyBlock(text)
      expect(block).toMatchObject({ kind: 'footnote', text: '[^1]: First line' })
      expect(text.slice(block.from, block.to)).toBe('[^1]: First line\n    continued')
    })

    it('keeps blank lines between indented continuation lines', () => {
      const text = '[^a]: One\n\n    Two\n\nPara'
      const block = onlyBlock(text)
      expect(text.slice(block.from, block.to)).toBe('[^a]: One\n\n    Two')
    })

    it('does not treat a footnote-looking line inside a code fence as a definition', () => {
      expect(kinds('```\n[^1]: not a footnote\n```')).toEqual([])
    })

    it('locks each definition separately', () => {
      expect(kinds('[^1]: a\n[^2]: b')).toEqual(['footnote', 'footnote'])
    })
  })

  describe('what stays editable', () => {
    it('does not lock tables, headings, lists or ordinary paragraphs', () => {
      const text = '# Title\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- item\n- item\n\nPlain paragraph.'
      expect(kinds(text)).toEqual([])
    })
  })

  describe('ordering and overlap', () => {
    it('returns blocks in document order', () => {
      const text = '---\na: 1\n---\n\n<div>x</div>\n\n```mermaid\ng\n```\n\n[^1]: n'
      expect(kinds(text)).toEqual(['front-matter', 'html', 'mermaid', 'footnote'])
    })

    it('drops a block that starts inside an earlier one', () => {
      expect(kinds('<div>\n[^1]: inside html\n</div>')).toEqual(['html'])
    })
  })
})

describe('findLockedBlocks on a parse cut off by its time budget', () => {
  // A negative budget makes `ensureSyntaxTree` give up after one parse step, as a loaded machine does with a real one.
  const cutOff = `${'Filler paragraph.\n\n'.repeat(3000)}\`\`\`mermaid\ngraph TD\n  A-->B\n\`\`\`\n`

  it('really cuts the parse off before the fence', () => {
    const state = createDocState(cutOff, markdown({ base: markdownLanguage }))
    expect(ensureSyntaxTree(state, state.doc.length, -1)).toBeNull()
  })

  it('still finds a fence that lies beyond where the parse stopped', () => {
    expect(locked(cutOff, -1)).toMatchObject([{ kind: 'mermaid', text: 'graph TD\n  A-->B' }])
  })
})
