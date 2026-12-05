import type { UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { Unsubscribe } from '../shared/ipc'

// Tauri's own native drag-drop handler (`getCurrentWebview().onDragDropEvent`), filtered to the
// `drop` variant only (issue #793, spike section 2): `enter`/`over`/`leave` are left to the DOM
// `dragenter`/`dragover`/`dragleave` handlers already in place (`ChatPane.tsx`), which still fire
// normally in WebView2. Same pending/cancelled shape as `on()` in `index.ts`.
export function onFileDrop(handler: (event: { paths: string[]; position: { x: number; y: number } }) => void): Unsubscribe {
  let unlisten: UnlistenFn | undefined
  let cancelled = false
  void getCurrentWebview()
    .onDragDropEvent((event) => {
      if (event.payload.type !== 'drop') return
      handler({ paths: event.payload.paths, position: { x: event.payload.position.x, y: event.payload.position.y } })
    })
    .then((fn) => {
      if (cancelled) {
        fn()
      } else {
        unlisten = fn
      }
    })
  return () => {
    cancelled = true
    unlisten?.()
    unlisten = undefined
  }
}
