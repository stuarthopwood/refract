import type { AvatarFrameKey } from '../../../shared/ipc-avatar'

/** Bundled frame URLs; Vite needs each `new URL` literal to rewrite it, so no loop or template here. */
export const AVATAR_FRAME_URLS: Record<AvatarFrameKey, string> = {
  idle: new URL('./assets/idle.png', import.meta.url).href,
  working: new URL('./assets/working.png', import.meta.url).href,
  thinking: new URL('./assets/thinking.png', import.meta.url).href,
  excited: new URL('./assets/excited.png', import.meta.url).href,
  surprised: new URL('./assets/surprised.png', import.meta.url).href,
  concerned: new URL('./assets/concerned.png', import.meta.url).href
}
