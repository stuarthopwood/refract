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

it('does_not_write_the_hidden_form_control_a_stored_value_the_picker_replaced_with_a_placeholder', () => {
  const secret = 'voicekey_secret123'
  const placeholder = '__invalid_voice__'
  const html = renderToStaticMarkup(
    createElement('form', null, createElement(OptionSelect, { label: 'Voice', value: placeholder, options: [placeholder, 'Kore'], optionLabel: (id: string) => (id === placeholder ? 'Invalid voice' : id), onChange: () => {} }))
  )
  expect(html).toContain('<select')
  expect(html).not.toContain(secret)
})
