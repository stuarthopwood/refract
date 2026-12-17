import { isValidElement, type ReactElement, type ReactNode, type RefObject } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import { RetryButton } from '@/components/RetryButton'
import { Button } from '@/components/ui/button'
import { VoiceErrorAlert, VoiceMessageAlert } from './ListeningStatus'

function collect(node: ReactNode, found: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) node.forEach((child) => collect(child, found))
  else if (isValidElement(node)) {
    found.push(node)
    collect((node.props as { children?: ReactNode }).children, found)
  }
  return found
}

const handoffTo: RefObject<HTMLElement | null> = { current: null }
const buttons = (alert: ReactElement) => collect(alert).filter((element) => element.type === Button || element.type === RetryButton)

describe('VoiceMessageAlert useLocal action', () => {
  const onAction = vi.fn()
  const alert = VoiceMessageAlert({
    message: 'Google rejected the Gemini API key.',
    action: 'useLocal',
    actionLabel: 'Use local this time',
    actionAriaLabel: 'Use local this time for Dictation',
    onAction,
    handoffTo
  })

  test('Given the useLocal action, Then it is the only action and a small ghost button wired to the handler', () => {
    const [only, ...rest] = buttons(alert)
    expect(rest).toEqual([])
    expect(only?.type).toBe(Button)
    expect(only?.props).toMatchObject({ variant: 'ghost', size: 'sm', 'aria-label': 'Use local this time for Dictation', onClick: onAction })
  })

  test('Given the useLocal action, Then the visible text is Use local this time and the accessible name contains it', () => {
    const html = renderToStaticMarkup(alert)
    expect(html).toContain('>Use local this time</button>')
    expect(html).toContain('aria-label="Use local this time for Dictation"')
  })
})

describe('VoiceMessageAlert existing actions', () => {
  const base = { message: 'm', actionLabel: 'Download model', onAction: () => undefined, handoffTo }

  test('Given retry, Then the shared Retry button is the only action', () => {
    expect(buttons(VoiceMessageAlert({ ...base, action: 'retry' })).map((element) => element.type)).toEqual([RetryButton])
  })

  test('Given the plain button action, Then it is a ghost button with the given label and no aria-label override', () => {
    const [only] = buttons(VoiceMessageAlert({ ...base, action: 'button' }))
    expect(only?.props).toMatchObject({ variant: 'ghost', size: 'sm', children: 'Download model' })
    expect((only?.props as Record<string, unknown>)['aria-label']).toBeUndefined()
  })

  test('Given no action, Then no button renders', () => {
    expect(buttons(VoiceMessageAlert({ ...base, action: null }))).toEqual([])
  })
})

describe('VoiceErrorAlert', () => {
  const alertProps = (code: string, onAction = () => undefined) => VoiceErrorAlert({ code, onAction, handoffTo }).props as Parameters<typeof VoiceMessageAlert>[0]

  test('Given a Gemini code, Then the one action is Use local this time named for Dictation', () => {
    const onAction = vi.fn()
    expect(alertProps('gemini_invalid_key', onAction)).toMatchObject({
      action: 'useLocal',
      actionLabel: 'Use local this time',
      actionAriaLabel: 'Use local this time for Dictation',
      onAction
    })
  })

  test('Given a download code, Then it stays a plain button', () => {
    expect(alertProps('model_missing')).toMatchObject({ action: 'button', actionLabel: 'Download model' })
  })

  test('Given a retry code, Then it stays the shared Retry button', () => {
    expect(alertProps('mic_unavailable')).toMatchObject({ action: 'retry' })
  })
})

describe('VoiceMessageAlert detail line', () => {
  const render = (detail?: string | null) => renderToStaticMarkup(VoiceMessageAlert({ message: 'Could not reach Gemini.', ...(detail === undefined ? {} : { detail }), action: null, actionLabel: '', onAction: () => undefined, handoffTo, status: true }))

  test('Given a detail line, Then it renders as plain text after the message inside the same status region', () => {
    const html = render('Model gemini-2.5-flash, status 429. Google said: Quota exceeded.')
    expect(html).toMatch(/^<div[^>]*role="status"/)
    expect(html.indexOf('Could not reach Gemini.')).toBeLessThan(html.indexOf('Model gemini-2.5-flash, status 429. Google said: Quota exceeded.'))
    expect(html.match(/role="status"/g)).toHaveLength(1)
  })

  test.each([[undefined], [null], ['']])('Given the detail %j, Then only the message shows', (detail) => {
    expect(render(detail).match(/data-slot="alert-description"/g)).toHaveLength(1)
  })
})

describe('VoiceErrorAlert backend message', () => {
  // VoiceErrorAlert returns the VoiceMessageAlert element unrendered, so its props show what it chose to display.
  const text = (code: string, message: string | null): string => {
    const props: Parameters<typeof VoiceMessageAlert>[0] = VoiceErrorAlert({ code, message, onAction: () => undefined, handoffTo }).props
    return props.message
  }

  test('Given a Gemini code with the backend message, Then the message shows as given', () => {
    const message = 'Could not reach Gemini. Model gemini-2.5-flash, status 503. Google said: overloaded.'
    expect(text('gemini_offline', message)).toBe(message)
  })

  test('Given a Gemini code with no message, Then the table sentence shows', () => {
    expect(text('gemini_invalid_key', null)).not.toBe('')
  })

  test('Given a local code, Then the table sentence stands in for the backend message', () => {
    expect(text('mic_unavailable', 'raw device detail')).not.toContain('raw device detail')
  })
})

describe('VoiceErrorAlert detail line', () => {
  const props = (message: string | null, detail?: string | null): Parameters<typeof VoiceMessageAlert>[0] =>
    VoiceErrorAlert({ code: 'gemini_error', message, ...(detail === undefined ? {} : { detail }), onAction: () => undefined, handoffTo }).props

  test('Given a detail line, Then it shows under the table sentence and the backend message, which repeats it, does not', () => {
    const shown = props('Gemini returned an error. Model m, status 400.', 'Model m, status 400.')
    expect(shown.message).toBe('Gemini returned an error.')
    expect(shown.detail).toBe('Model m, status 400.')
  })

  test('Given no detail line, Then the backend message shows as before and there is no detail', () => {
    const shown = props('Gemini returned an error. Model m, status 400.')
    expect(shown.message).toBe('Gemini returned an error. Model m, status 400.')
    expect(shown.detail).toBeNull()
  })
})
