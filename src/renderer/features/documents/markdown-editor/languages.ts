// Code-fence languages for the editor: each parser loads on the first fence that names it, never with the editor chunk
// (FR-046). Adding a language is one entry here.
import { LanguageDescription } from '@codemirror/language'

export const codeLanguages: LanguageDescription[] = [
  LanguageDescription.of({
    name: 'TypeScript',
    alias: ['ts', 'tsx', 'typescript'],
    load: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true })
  }),
  LanguageDescription.of({
    name: 'JavaScript',
    alias: ['js', 'jsx', 'mjs', 'cjs', 'javascript', 'node'],
    load: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true })
  }),
  LanguageDescription.of({ name: 'CSS', alias: ['css'], load: async () => (await import('@codemirror/lang-css')).css() }),
  LanguageDescription.of({ name: 'HTML', alias: ['html', 'htm'], load: async () => (await import('@codemirror/lang-html')).html() })
]
