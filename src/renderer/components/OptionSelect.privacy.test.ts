import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { OptionSelect } from './OptionSelect'

it('does_not_write_a_stored_value_the_label_hides_into_the_markup', () => {
  const secret = 'voicekey_secret123'
  const html = renderToStaticMarkup(
    createElement(OptionSelect, { label: 'Voice', value: secret, options: [secret, 'Kore'], optionLabel: (id: string) => (id === secret ? 'Invalid voice' : id), onChange: () => {} })
  )
  expect(html).not.toContain(secret)
})
