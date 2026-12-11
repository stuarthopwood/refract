import { createElement } from 'react'
import { toast, type ExternalToast } from 'sonner'
import type { IpcError } from '../../shared/ipc'

// A fresh id per refusal stops sonner conflating it with a toast mid-exit; dismiss callbacks clear
// the tracked entry only if it still matches this toast's id.
let refusalCounter = 0
let openRefusal: { id: string; sessionId: string } | null = null

const SLASH_COMMAND_REFUSAL_CODES: Partial<Record<IpcError['code'], true>> = {
  'unknown-command': true,
  'unsupported-arguments': true
}

export function notify(error: IpcError, sessionId?: string): void {
  if (SLASH_COMMAND_REFUSAL_CODES[error.code]) {
    if (openRefusal) toast.dismiss(openRefusal.id)
    const id = `slash-command-refusal-${++refusalCounter}`
    openRefusal = sessionId !== undefined ? { id, sessionId } : null
    toast.warning(error.message, {
      id,
      duration: Infinity,
      closeButton: true,
      onDismiss: () => {
        if (openRefusal?.id === id) openRefusal = null
      }
    })
    return
  }
  notifyPersistentError(error.message)
}

/**
 * A composer-side refusal (e.g. `/new` with a slash-command prompt): persistent like any send failure, but
 * tracked per Session so the next successful send dismisses it instead of leaving it over the new Conversation (#1827).
 */
export function notifyComposerRefusal(text: string, sessionId: string): void {
  if (openRefusal) toast.dismiss(openRefusal.id)
  const id = `composer-refusal-${++refusalCounter}`
  openRefusal = { id, sessionId }
  notifyPersistentError(text, {
    id,
    onDismiss: () => {
      if (openRefusal?.id === id) openRefusal = null
    }
  })
}

/** Dismisses the open slash-command or composer refusal toast, but ONLY when one is tracked for THIS Session. */
export function dismissSlashCommandRefusalToast(sessionId: string): void {
  if (openRefusal !== null && openRefusal.sessionId === sessionId) {
    toast.dismiss(openRefusal.id)
    openRefusal = null
  }
}

let alertRegion: HTMLElement | null = null
let fillTimer: ReturnType<typeof setTimeout> | undefined
let clearTimer: ReturnType<typeof setTimeout> | undefined

/** How long an assertive announcement stays in the region, so a reader tabbing past it later does not hear a stale error. */
export const ASSERTIVE_CLEAR_MS = 6000

function announceAssertive(text: string): void {
  if (typeof document === 'undefined') return
  if (!alertRegion || !alertRegion.isConnected) {
    alertRegion = document.createElement('div')
    alertRegion.setAttribute('role', 'alert')
    alertRegion.setAttribute('aria-live', 'assertive')
    alertRegion.setAttribute('aria-atomic', 'true')
    alertRegion.className = 'sr-only'
    document.body.appendChild(alertRegion)
  }
  const region = alertRegion
  // Emptying first makes a repeated message a real DOM change; a pending fill/clear from the previous one must not land on this one.
  clearTimeout(fillTimer)
  clearTimeout(clearTimer)
  region.textContent = ''
  fillTimer = setTimeout(() => {
    region.textContent = text
    clearTimer = setTimeout(() => {
      region.textContent = ''
    }, ASSERTIVE_CLEAR_MS)
  }, 0)
}

export type PersistentErrorOptions = Omit<ExternalToast, 'duration' | 'closeButton' | 'description'> & { description?: string }

// The assertive region below is the one announcer, so sonner's polite region must not read the same words again.
const hiddenFromAssistiveTech = (text: string) => createElement('span', { 'aria-hidden': true }, text)

/**
 * The one persistent error toast (no auto-dismiss, close button), announced assertively. The id comes
 * from the text, so a repeat replaces the open toast in place and is announced again. The visible text is
 * `aria-hidden`; the close button and severity label stay readable.
 */
export function notifyPersistentError(text: string, options: PersistentErrorOptions = {}): void {
  const { description, ...rest } = options
  toast.error(hiddenFromAssistiveTech(text), {
    duration: Infinity,
    closeButton: true,
    ...rest,
    ...(description ? { description: hiddenFromAssistiveTech(description) } : {}),
    id: options.id ?? `persistent-error:${text}`
  })
  announceAssertive(description ? `${text}. ${description}` : text)
}

/** An informational toast that times out normally but is also announced assertively, for news a user must not miss. */
export function notifyInfo(text: string): void {
  toast.info(hiddenFromAssistiveTech(text), { id: `info:${text}`, closeButton: true })
  announceAssertive(text)
}

/** A neutral toast read out by sonner's own polite region and never by the assertive one: news that is welcome but must not interrupt (FR-275). `id` keeps same-worded toasts about different subjects apart. */
export function notifyQuiet(text: string, id: string = text): void {
  toast(text, { id: `quiet:${id}`, closeButton: true })
}

let alarmListOpen = false
const firedAlarmToastIds = new Set<string>()
let alarmToastCounter = 0

/** The Alarms popover lists the fired row itself, so a toast over it would only hide that row; opening it also clears earlier fired toasts. */
export function setAlarmListOpen(open: boolean): void {
  alarmListOpen = open
  if (!open) return
  for (const id of firedAlarmToastIds) toast.dismiss(id)
  firedAlarmToastIds.clear()
}

/** A fired Alarm while the window is focused; the toast stays until dismissed so a glance away cannot miss it. */
export function notifyAlarm(label: string): void {
  const text = label ? `Alarm: ${label}` : 'Alarm'
  if (alarmListOpen) {
    announceAssertive(text)
    return
  }
  // sonner's own live region announces the toast, so no second announcement here.
  const id = `alarm-fired-${++alarmToastCounter}`
  firedAlarmToastIds.add(id)
  const forget = () => firedAlarmToastIds.delete(id)
  toast.info(text, { id, duration: Infinity, closeButton: true, onDismiss: forget, onAutoClose: forget })
}

/** A deleted Alarm can be restored from its toast; it stays until dismissed so keyboard users can reach Undo. */
export function notifyAlarmDeleted(onUndo: () => void): void {
  toast('Alarm deleted', { duration: Infinity, closeButton: true, action: { label: 'Undo', onClick: onUndo } })
}

export interface ProgressToast {
  update(text: string): void
  succeed(text: string, action?: { label: string; onClick(): void }): void
  fail(text: string): void
  info(text: string): void
}

/** One non-dismissible loading toast for a background operation. */
export function notifyProgress(id: string, text: string, onCancel?: () => void): ProgressToast {
  const toastId = `progress-${id}`
  let cancelling = false
  const loadingOptions = () => ({
    id: toastId,
    duration: Infinity,
    dismissible: false,
    action: onCancel && !cancelling
      ? {
          label: 'Cancel',
          onClick: (event: { preventDefault(): void }) => {
            // Sonner deletes the toast after an action click unless it is prevented.
            event.preventDefault()
            cancelling = true
            toast.loading('Cancelling…', loadingOptions())
            onCancel()
          }
        }
      : undefined
  })
  toast.loading(text, loadingOptions())
  return {
    update: (next) => toast.loading(cancelling ? 'Cancelling…' : next, loadingOptions()),
    succeed: (next, action) =>
      toast.success(next, {
        id: toastId,
        duration: Infinity,
        dismissible: true,
        closeButton: true,
        action: action ?? undefined
      }),
    fail: (next) => notifyPersistentError(next, { id: toastId, dismissible: true, action: undefined }),
    info: (next) => toast.message(next, { id: toastId, duration: 5000, dismissible: true, closeButton: true, action: undefined })
  }
}
